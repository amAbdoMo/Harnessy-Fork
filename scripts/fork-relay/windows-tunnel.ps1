[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidatePattern('^[a-z_][a-z0-9_-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*$')][string]$SshTarget,
  [Parameter(Mandatory)][string]$IdentityFile,
  [Parameter(Mandatory)][uri]$RelayOrigin,
  [ValidateRange(1, 65535)][int]$SshPort = 22,
  [string]$StateDirectory = (Join-Path $env:APPDATA 'T3 Workbench/data/userdata')
)

$ErrorActionPreference = 'Stop'
if (!$RelayOrigin.IsAbsoluteUri -or $RelayOrigin.Scheme -ne 'https' -or
    $RelayOrigin.UserInfo -or $RelayOrigin.PathAndQuery -ne '/' -or $RelayOrigin.Fragment) {
  throw 'RelayOrigin must be an absolute HTTPS origin.'
}
$identity = (Resolve-Path -LiteralPath $IdentityFile).Path
$state = (Resolve-Path -LiteralPath $StateDirectory).Path
$environmentId = [IO.File]::ReadAllText((Join-Path $state 'environment-id')).Trim()
if (!$environmentId) { throw 'The local environment ID is empty.' }
$origin = $RelayOrigin.GetLeftPart([UriPartial]::Authority)
$ssh = (Get-Command ssh.exe).Source
$client = $null
$minimumVersion = [version]'0.1.15'
$descriptorPath = '/.well-known/t3/environment'
$stderrPath = $null
$localMisses = 0
$retryAt = $null
$statusPath = Join-Path $state 'fork-relay-status.json'
$logDirectory = [IO.Directory]::CreateDirectory((Join-Path $state 'logs'))
$logPath = Join-Path $logDirectory.FullName 'fork-relay-tunnel.log'
$status = [ordered]@{
  state = 'waiting-local'; relayOrigin = $origin; sshTarget = $SshTarget; sshPort = $SshPort; localPort = $null
  pid = $null; lastPublicVerifiedAt = $null; lastPublicStatus = 'unchecked'; lastError = $null
  consecutiveFailures = 0; nextRetryAt = $null; updatedAt = $null
}

function Get-UtcTime { (Get-Date).ToUniversalTime() }

function Write-TunnelStatus([switch]$Refresh) {
  $snapshot = $status | ConvertTo-Json -Compress
  if (!$Refresh -and $snapshot -eq $script:lastSnapshot) { return }
  $status.updatedAt = (Get-UtcTime).ToString('o')
  $temporary = "$statusPath.$PID.tmp"
  try {
    $json = $status | ConvertTo-Json -Compress
    [IO.File]::WriteAllText($temporary, $json)
    if ([IO.File]::Exists($statusPath)) {
      [IO.File]::Replace($temporary, $statusPath, [System.Management.Automation.Language.NullString]::Value)
    } else {
      [IO.File]::Move($temporary, $statusPath)
    }
    $transition = "$($status.state) pid=$($status.pid) port=$($status.localPort) public=$($status.lastPublicStatus) failures=$($status.consecutiveFailures) $($status.lastError)".TrimEnd()
    if ($transition -ne $script:lastTransition) {
      if ([IO.File]::Exists($logPath) -and (Get-Item -LiteralPath $logPath).Length -ge 256KB) {
        Move-Item -LiteralPath $logPath -Destination "$logPath.1" -Force
      }
      [IO.File]::AppendAllText($logPath, "$($status.updatedAt) $transition`r`n")
      $script:lastTransition = $transition
    }
    $script:lastSnapshot = $json
  } catch {
    Write-Warning 'Could not update the fork relay diagnostics.'
  } finally {
    [IO.File]::Delete($temporary)
  }
}

function Get-LocalReadiness {
  try {
    $originFile = Join-Path $state 'fork-relay-origin.txt'
    if (![IO.File]::Exists($originFile) -or [IO.File]::ReadAllText($originFile).Trim().TrimEnd('/') -ne $origin) {
      return @{ mismatch = 'Configured relay origin changed.' }
    }
    $runtime = [IO.File]::ReadAllText((Join-Path $state 'server-runtime.json')) | ConvertFrom-Json
    $hostUrl = [uri]$runtime.origin
    if ([version]$runtime.serverVersion -lt $minimumVersion -or $hostUrl.Scheme -ne 'http' -or $hostUrl.Host -ne '127.0.0.1') {
      return @{ mismatch = 'Unexpected local server origin or version.' }
    }
    $descriptor = Invoke-RestMethod -Uri ([uri]::new($hostUrl, $descriptorPath)) -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 3
    if (!$descriptor.environmentId -or !$descriptor.serverVersion) { return }
    if ($descriptor.environmentId -cne $environmentId -or [version]$descriptor.serverVersion -lt $minimumVersion) {
      return @{ mismatch = 'Unexpected local environment ID or version.' }
    }
    return @{ port = $hostUrl.Port }
  } catch {
    return
  }
}

function Get-PublicStatus {
  try {
    $descriptor = Invoke-RestMethod -Uri "$origin$descriptorPath" -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 3
    if ($descriptor.environmentId -ceq $environmentId) { return 'verified' }
    return 'unexpected environment'
  } catch {
    if ($_.Exception.Response.StatusCode) { return "HTTP $([int]$_.Exception.Response.StatusCode)" }
    return 'unreachable'
  }
}

function Close-SshChild {
  if ($client) {
    if (!$client.HasExited) {
      try { $client.Kill() } catch [InvalidOperationException] { if (!$client.HasExited) { throw } }
    }
    $client.WaitForExit()
    $client.Dispose()
    $script:client = $null
  }
  if ($stderrPath) {
    [IO.File]::Delete($stderrPath)
    $script:stderrPath = $null
  }
  $status.pid = $null
  $status.localPort = $null
}

function Get-SshExitDetail {
  # SSH diagnostics can quote paths, credentials, and banners supplied by the peer.
  $safePhrases = 'connection timed out|connection refused|connection reset|connection closed|broken pipe|permission denied|host key verification failed|remote host identification has changed|could not resolve hostname|network is unreachable|remote port forwarding failed|bad permissions|invalid format|error in libcrypto'
  $summary = if ($null -ne $client.ExitCode) { "SSH exited with code $($client.ExitCode)." } else { 'SSH exited.' }
  try {
    $reader = [IO.File]::OpenText($stderrPath)
    $null = $reader.BaseStream.Seek([Math]::Max(0L, $reader.BaseStream.Length - 4KB), [IO.SeekOrigin]::Begin)
    $tail = $reader.ReadToEnd().TrimEnd() -split '\r?\n' | Select-Object -Last 8 | ForEach-Object {
      if ($_ -match $safePhrases) { $Matches[0] } elseif (![string]::IsNullOrWhiteSpace($_)) { '[redacted]' }
    }
    return ("$summary " + ($tail -join ' / ')).TrimEnd()
  } catch [IO.IOException] {
    return $summary
  } finally {
    if ($reader) { $reader.Dispose() }
  }
}

function Set-SshRetry([string]$reason) {
  $status.consecutiveFailures++
  $base = [Math]::Min(59000, 5000 * [Math]::Pow(2, [Math]::Min(4, $status.consecutiveFailures - 1)))
  $delay = $base + (Get-Random -Minimum 0 -Maximum 1001)
  $script:retryAt = (Get-UtcTime).AddMilliseconds($delay)
  $status.nextRetryAt = $retryAt.ToString('o')
  $status.state = 'retrying'
  $status.lastError = $reason
}

try {
  while ($true) {
    $checkedPublic = $false
    $ready = Get-LocalReadiness
    if ($client -and $client.HasExited) {
      $client.WaitForExit()
      if ($client.ExitTime -and ($client.ExitTime.ToUniversalTime() - $startedAt).TotalSeconds -ge 30) {
        $status.consecutiveFailures = 0
      }
      $detail = Get-SshExitDetail
      Close-SshChild
      Set-SshRetry $detail
      Write-TunnelStatus
    }
    if ($client) {
      if ($ready.port) { $localMisses = 0 } else { $localMisses++ }
      if ($ready.mismatch -or $localMisses -ge 3 -or ($ready.port -and $ready.port -ne $status.localPort)) {
        Close-SshChild
      }
    }
    if (!$ready.port -and !$client) {
      $status.state = 'waiting-local'
      $status.lastError = if ($ready.mismatch) { $ready.mismatch } else { 'Local environment is unavailable.' }
    } elseif (!$client -and (!$retryAt -or (Get-UtcTime) -ge $retryAt)) {
      $port = $ready.port
      $arguments = @(
        '-N', '-T', '-p', "$SshPort", '-i', ('"' + $identity + '"'), '-o', 'IdentitiesOnly=yes',
        '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=8',
        '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
        '-R', "127.0.0.1:18773:127.0.0.1:${port}", $SshTarget
      )
      try {
        $stderrPath = [IO.Path]::GetTempFileName()
        $client = Start-Process -FilePath $ssh -ArgumentList $arguments -WindowStyle Hidden -PassThru -RedirectStandardError $stderrPath
        $startedAt = Get-UtcTime
        $checkPublicAt = $startedAt.AddSeconds(5)
        $localMisses = 0
        $retryAt = $null
        $status.nextRetryAt = $null
        $status.localPort = $port
        $status.pid = $client.Id
        $status.state = 'connecting'
        $status.lastError = $null
        $status.lastPublicStatus = 'unchecked'
      } catch {
        Close-SshChild
        Set-SshRetry 'Could not start SSH.'
      }
    } elseif ($client) {
      if ((Get-UtcTime) -ge $checkPublicAt) {
        $status.lastPublicStatus = Get-PublicStatus
        $checkedPublic = $true
        if ($status.lastPublicStatus -eq 'verified') {
          $status.lastPublicVerifiedAt = (Get-UtcTime).ToString('o')
        }
        $checkPublicAt = (Get-UtcTime).AddSeconds(60)
      }
      if ($status.lastPublicStatus -eq 'verified' -or ((Get-UtcTime) - $startedAt).TotalSeconds -ge 30) {
        $status.consecutiveFailures = 0
        $status.state = 'running'
      }
      $status.lastError = if ($localMisses) { "Local readiness probe missed ($localMisses/3)." }
    } else {
      $status.state = 'retrying'
    }
    Write-TunnelStatus -Refresh:$checkedPublic
    if ($retryAt -and $ready.port -and !$client) {
      Start-Sleep -Milliseconds ([int][Math]::Max(1, ($retryAt - (Get-UtcTime)).TotalMilliseconds))
    } else {
      Start-Sleep -Seconds 5
    }
  }
} finally {
  Close-SshChild
  $status.state = 'stopped'
  $status.nextRetryAt = $null
  Write-TunnelStatus
}
