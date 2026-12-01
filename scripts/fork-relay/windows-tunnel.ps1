[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidatePattern('^[a-z_][a-z0-9_-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*$')][string]$SshTarget,
  [Parameter(Mandatory)][string]$IdentityFile,
  [Parameter(Mandatory)][uri]$RelayOrigin,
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
$origin = $RelayOrigin.GetLeftPart([UriPartial]::Authority)
$ssh = (Get-Command ssh.exe).Source
$client = $null
$forwardedPort = $null
$minimumVersion = [version]'0.1.15'

function Get-ReadyForkPort {
  try {
    $savedOrigin = [IO.File]::ReadAllText((Join-Path $state 'fork-relay-origin.txt')).Trim()
    if ($savedOrigin.TrimEnd('/') -ne $origin) { return }
    $runtime = [IO.File]::ReadAllText((Join-Path $state 'server-runtime.json')) | ConvertFrom-Json
    if ([version]$runtime.serverVersion -lt $minimumVersion) { return }
    $hostUrl = [uri]$runtime.origin
    if ($hostUrl.Scheme -ne 'http' -or $hostUrl.Host -ne '127.0.0.1') { return }
    $descriptor = Invoke-RestMethod -Uri ([uri]::new($hostUrl, '/.well-known/t3/environment')) -UseBasicParsing -TimeoutSec 3
    if ($descriptor.environmentId -eq $environmentId -and [version]$descriptor.serverVersion -ge $minimumVersion) {
      return $hostUrl.Port
    }
  } catch {
    # The fork can be between launches or still starting.
  }
}

try {
  while ($true) {
    $port = Get-ReadyForkPort
    if ($client -and ($client.HasExited -or $port -ne $forwardedPort)) {
      if (!$client.HasExited) { $client.Kill() }
      $client.Dispose()
      $client = $null
    }
    if ($port -and !$client) {
      $arguments = @(
        '-N', '-T', '-i', ('"' + $identity + '"'), '-o', 'IdentitiesOnly=yes',
        '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=8',
        '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
        '-R', "127.0.0.1:18773:127.0.0.1:${port}", $SshTarget
      )
      $client = Start-Process -FilePath $ssh -ArgumentList $arguments -WindowStyle Hidden -PassThru
      $forwardedPort = $port
    }
    Start-Sleep -Seconds 5
  }
} finally {
  if ($client) {
    if (!$client.HasExited) { $client.Kill() }
    $client.Dispose()
  }
}
