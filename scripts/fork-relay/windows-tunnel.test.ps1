$ErrorActionPreference = 'Stop'
$supervisor = Join-Path $PSScriptRoot 'windows-tunnel.ps1'
$parseErrors = $null
$null = [System.Management.Automation.Language.Parser]::ParseFile($supervisor, [ref]$null, [ref]$parseErrors)
if ($parseErrors) { throw ($parseErrors -join [Environment]::NewLine) }

$fixture = [IO.Directory]::CreateDirectory((Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid())))
$originFile = Join-Path $fixture.FullName 'fork-relay-origin.txt'
$runtimeFile = Join-Path $fixture.FullName 'server-runtime.json'
$fakeKey = Join-Path $fixture.FullName 'fixture identity'
$relay = 'https://fork-relay.example.test'
$scenario = @{ tick = 0; now = [datetime]::UtcNow; id = 'expected'; miss = $false; children = @(); stderr = @() }

function Get-Date { $scenario.now }

function Invoke-RestMethod($Uri) {
  if (([uri]$Uri).Scheme -eq 'https') {
    if ($scenario.publicOffline) { throw 'Public endpoint unreachable' }
    return @{ environmentId = 'expected' }
  }
  if ($scenario.miss) { throw 'Simulated local timeout' }
  return @{ environmentId = $scenario.id; serverVersion = '0.1.15' }
}

function Start-Process($FilePath, $ArgumentList, $WindowStyle, [switch]$PassThru, $RedirectStandardError) {
  $scenario.args = $ArgumentList
  $scenario.stderr += $RedirectStandardError
  $command = if ($scenario.failSsh) {
    '[Console]::Error.WriteLine("Connection refused: fixture-secret"); exit 23'
  } else {
    'Start-Sleep -Seconds 90'
  }
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
  $child = Microsoft.PowerShell.Management\Start-Process -FilePath powershell.exe -WindowStyle Hidden -PassThru `
    -ArgumentList '-NoProfile', '-EncodedCommand', $encoded -RedirectStandardError $RedirectStandardError
  $scenario.children += $child.Id
  return $child
}

function Start-Sleep($Milliseconds, $Seconds) {
  $scenario.now = $scenario.now.AddMilliseconds($Milliseconds + 1000 * $Seconds)
  $snapshot = [IO.File]::ReadAllText((Join-Path $fixture.FullName 'fork-relay-status.json')) | ConvertFrom-Json
  switch (++$scenario.tick) {
    1 {
      if (!$snapshot.pid) { throw 'SSH child did not start' }
      if ($snapshot.sshPort -ne 2222 -or ($scenario.args -join ' ') -notmatch '(^| )-p 2222( |$)') { throw 'SSH port parameter was not forwarded' }
      $scenario.miss = $true
    }
    2 {
      if ($snapshot.pid -ne $scenario.children[0] -or !$snapshot.lastPublicVerifiedAt) { throw 'First miss lost the verified tunnel' }
    }
    3 { if ($snapshot.pid -ne $scenario.children[0]) { throw 'Second miss lost the tunnel' } }
    4 {
      if ($snapshot.pid -or $snapshot.state -ne 'waiting-local') { throw 'Third miss kept the tunnel' }
      $scenario.miss = $false
    }
    5 {
      if (!$snapshot.pid) { throw 'Local recovery did not restart SSH' }
      $scenario.id = 'different'
    }
    6 {
      if ($snapshot.pid) { throw 'Environment identity change kept the tunnel' }
      $scenario.id = 'expected'
    }
    7 {
      if (!$snapshot.pid) { throw 'Expected an active SSH child before changing ports' }
      [IO.File]::WriteAllText($runtimeFile, '{"origin":"http://127.0.0.1:18501","serverVersion":"0.1.15"}')
    }
    8 {
      if ($snapshot.localPort -ne 18501 -or $snapshot.pid -eq $scenario.children[2]) { throw 'Port change did not replace the SSH child' }
      $scenario.publicOffline = $true
    }
    9 {
      if ($snapshot.pid -ne $scenario.children[3] -or $snapshot.lastPublicStatus -ne 'unreachable') { throw 'Public check failure lost the tunnel' }
      [IO.File]::WriteAllText($originFile, 'https://different.example.test')
    }
    10 {
      if ($snapshot.pid) { throw 'Configured origin change kept the tunnel' }
      [IO.File]::WriteAllText($originFile, $relay)
      $scenario.failSsh = $true
    }
    { $_ -in 11, 13 } { Wait-Process -Id $snapshot.pid -Timeout 10 -ErrorAction SilentlyContinue }
    12 {
      if ($snapshot.state -ne 'retrying' -or $snapshot.consecutiveFailures -ne 1 -or !$snapshot.nextRetryAt) { throw 'Expected first SSH retry' }
      if ($Milliseconds -lt 5000 -or $Milliseconds -gt 6000) { throw 'Incorrect initial backoff' }
      if ($snapshot.lastError -notmatch 'Connection refused' -or $snapshot.lastError -match 'fixture-secret') { throw 'Incorrect stderr redaction' }
    }
    14 {
      if ($snapshot.consecutiveFailures -ne 2 -or $Milliseconds -lt 10000 -or $Milliseconds -gt 11000) { throw 'Expected exponential backoff' }
      $scenario.failSsh = $false
      $scenario.publicOffline = $false
    }
    16 {
      if ($snapshot.state -ne 'running' -or $snapshot.lastPublicStatus -ne 'verified' -or $snapshot.consecutiveFailures -ne 0) { throw 'Public verification did not reset SSH backoff' }
      throw 'Fixture complete'
    }
  }
}

try {
  [IO.File]::WriteAllText($fakeKey, '')
  [IO.File]::WriteAllText($originFile, $relay)
  [IO.File]::WriteAllText((Join-Path $fixture.FullName 'environment-id'), 'expected')
  [IO.File]::WriteAllText($runtimeFile, '{"origin":"http://127.0.0.1:18500","serverVersion":"0.1.15"}')
  $logDirectory = [IO.Directory]::CreateDirectory((Join-Path $fixture.FullName 'logs'))
  $fixtureLog = Join-Path $logDirectory.FullName 'fork-relay-tunnel.log'
  [IO.File]::WriteAllText($fixtureLog, ('x' * 256KB))
  try {
    & $supervisor -SshTarget 'fixture@unused' -SshPort 2222 -IdentityFile $fakeKey -StateDirectory $fixture.FullName -RelayOrigin $relay
  } catch {
    if ($_.Exception.Message -ne 'Fixture complete') { throw }
  }
  foreach ($path in $scenario.stderr) {
    if ([IO.File]::Exists($path)) { throw 'SSH stderr file leaked' }
  }
  if (!(Test-Path -LiteralPath "$fixtureLog.1")) { throw 'Expected rotated log' }
  $log = [IO.File]::ReadAllText($fixtureLog)
  if ($log -notmatch 'Connection refused' -or $log -match 'fixture-secret') { throw 'Incorrect transition log' }
  Write-Output 'Windows tunnel supervisor checks passed.'
} finally {
  $fixturePath = (Resolve-Path -LiteralPath $fixture.FullName).Path
  if ([IO.Path]::GetDirectoryName($fixturePath) -eq [IO.Path]::GetTempPath().TrimEnd('\')) {
    Remove-Item -LiteralPath $fixturePath -Recurse -Force
  }
}
