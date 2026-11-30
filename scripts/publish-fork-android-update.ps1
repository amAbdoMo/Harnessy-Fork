<#
.SYNOPSIS
Registers a signed Harnessy fork APK for paired Android devices.
.PARAMETER Apk
A signed, single-architecture Harnessy preview APK.
.PARAMETER StateDirectory
The Windows fork's userdata directory, or an isolated test server's userdata directory.
.PARAMETER NodeExecutable
Node used to build a delta from the previous release.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Apk,
  [Parameter(Mandatory)][string]$StateDirectory,
  [string]$BuildTools = (Join-Path $PSScriptRoot '../.local-tools/android-build-sdk/build-tools/37.0.0'),
  [string]$NodeExecutable = (Join-Path $PSScriptRoot '../.local-tools/node-v26.13.1-win-x64/node.exe')
)

$ErrorActionPreference = 'Stop'
$signedApk = Get-Item -LiteralPath $Apk
$state = (Resolve-Path -LiteralPath $StateDirectory).Path
if ($signedApk.PSIsContainer -or $signedApk.Length -lt 1 -or $signedApk.Length -gt 300MB) {
  throw 'Expected a Harnessy APK no larger than 300 MB.'
}
if (-not (Test-Path -LiteralPath (Join-Path $state 'environment-id') -PathType Leaf)) {
  throw 'Select the userdata directory of the Windows fork or an isolated test environment.'
}
$badging = & (Join-Path $BuildTools 'aapt.exe') dump badging $signedApk.FullName
if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the APK manifest.' }
$package = $badging | Where-Object { $_ -match '^package:' } | Select-Object -First 1
if ($package -notmatch "^package: name='io\.github\.t3workbench\.preview' versionCode='([1-9]\d*)'") {
  throw 'The APK does not belong to the Harnessy fork.'
}
$version = [int]$Matches[1]
if ($version -gt 2100000000) { throw 'The APK version code is too large.' }
$nativeCode = $badging | Where-Object { $_ -match '^native-code:' } | Select-Object -First 1
if ($nativeCode -notmatch "^native-code: '(arm64-v8a|x86_64)'\s*$") {
  throw 'Expected a single supported Android architecture.'
}
$abi = $Matches[1]
$verify = & (Join-Path $BuildTools 'apksigner.bat') verify --print-certs $signedApk.FullName
$expected = '00d47122bcf744dd3e79d919e53830d3c6a0c64a110c1fb21cd7490e74d29116'
if ($LASTEXITCODE -ne 0 -or @($verify | Where-Object { $_ -match "certificate SHA-256 digest:\s*$expected$" }).Count -ne 1) {
  throw 'The APK is missing a valid Harnessy fork signature.'
}
$directory = Join-Path $state "android-fork-updates/$abi"
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$lock = [IO.File]::Open((Join-Path $directory '.publish.lock'), 'OpenOrCreate', 'Write', 'None')
$id = [guid]::NewGuid().ToString('N')
$manifest = Join-Path $directory 'latest.json'
$stagedApk = Join-Path $directory "$id.apk.tmp"
$stagedDelta = Join-Path $directory "$id.hyd.tmp"
$stagedManifest = Join-Path $directory "$id.json.tmp"
$published = $null
try {
  [IO.File]::Copy($signedApk.FullName, $stagedApk)
  $hash = (Get-FileHash -LiteralPath $stagedApk -Algorithm SHA256).Hash.ToLowerInvariant()
  if ((Get-FileHash -LiteralPath $signedApk.FullName -Algorithm SHA256).Hash -ne $hash) {
    throw 'The APK changed during publication.'
  }
  if (Test-Path -LiteralPath $manifest) {
    $published = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
    if ($published.versionCode -eq $version -and $published.sha256 -eq $hash) {
      "Harnessy Android Build $version ($abi) is already available."
      return
    }
    if ($published.versionCode -ge $version) { throw 'Publish a higher Android build number.' }
  }
  $size = (Get-Item -LiteralPath $stagedApk).Length
  $release = @{versionCode = $version; bytes = $size; sha256 = $hash}
  if ($published -and $published.sha256 -cmatch '^[a-f0-9]{64}$') {
    $baseApk = Join-Path $directory ($published.sha256 + '.apk')
    if (Test-Path -LiteralPath $baseApk -PathType Leaf) {
      if (-not (Test-Path -LiteralPath $NodeExecutable -PathType Leaf)) {
        $NodeExecutable = (Get-Command node -ErrorAction Stop).Source
      }
      $metadata = & $NodeExecutable (Join-Path $PSScriptRoot 'build-fork-apk-delta.mjs') $baseApk $stagedApk $stagedDelta
      if ($LASTEXITCODE) { throw 'Could not build the Android delta.' }
      $delta = $metadata | ConvertFrom-Json
      if ($delta) {
        $deltaFile = Get-Item -LiteralPath $stagedDelta
        if ($delta.baseSha256 -ne $published.sha256 -or $delta.targetSha256 -ne $hash -or
            $delta.sha256 -cnotmatch '^[a-f0-9]{64}$' -or $delta.bytes -ne $deltaFile.Length -or
            $delta.bytes -ge $size -or (Get-FileHash -LiteralPath $stagedDelta).Hash -ne $delta.sha256) {
          throw 'The Android delta did not match the release files.'
        }
        $release.delta = @{baseSha256 = $delta.baseSha256; sha256 = $delta.sha256; bytes = $delta.bytes}
        [IO.File]::Move($stagedDelta, (Join-Path $directory ($delta.sha256 + '.hyd')), $true)
        "Delta is $($delta.bytes) of $size APK bytes."
      }
    }
  }
  [IO.File]::WriteAllText($stagedManifest, ($release | ConvertTo-Json -Compress))
  [IO.File]::Move($stagedApk, (Join-Path $directory "$hash.apk"), $true)
  [IO.File]::Move($stagedManifest, $manifest, $true)
  "Harnessy Android Build $version ($abi) is available to paired devices."
} finally {
  $lock.Dispose()
  foreach ($file in @($stagedApk, $stagedDelta, $stagedManifest)) {
    Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue
  }
}
