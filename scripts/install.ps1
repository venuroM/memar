# Memar installer for Windows (PowerShell).
# Downloads the prebuilt standalone binary from GitHub Releases, verifies SHA-256,
# installs it to $env:MEMAR_HOME\bin\memar.exe (default: $HOME\.memar\bin\memar.exe),
# and adds the folder to the User PATH environment variable.

$ErrorActionPreference = "Stop"

$Repo = if ($env:MEMAR_REPO) { $env:MEMAR_REPO } else { "VenuroM/memar" }
$Version = if ($env:MEMAR_VERSION) { $env:MEMAR_VERSION } else { "latest" }
$MemarHome = if ($env:MEMAR_HOME) { $env:MEMAR_HOME } else { Join-Path $HOME ".memar" }
$InstallDir = Join-Path $MemarHome "bin"
$BinPath = Join-Path $InstallDir "memar.exe"
if ($env:PROCESSOR_ARCHITEW6432 -eq "ARM64" -or $env:PROCESSOR_ARCHITECTURE -eq "ARM64") {
  Write-Host "  Installing the x64 build (requires Windows x64 emulation)."
} elseif ($env:PROCESSOR_ARCHITEW6432 -ne "AMD64" -and $env:PROCESSOR_ARCHITECTURE -ne "AMD64") {
  throw "Memar requires 64-bit Windows."
}
$Asset = "memar-windows-x64.zip"

$BaseUrl = if ($Version -eq "latest") {
  "https://github.com/$Repo/releases/latest/download"
} else {
  "https://github.com/$Repo/releases/download/$Version"
}

$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("memar-install-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $TempDir -Force | Out-Null

try {
  $TempBin = Join-Path $TempDir $Asset
  $TempSums = Join-Path $TempDir "SHA256SUMS.txt"

  Write-Host "  Downloading $Asset from $Repo ($Version)..."
  if ($env:MEMAR_ASSET_DIR) {
    Copy-Item -LiteralPath (Join-Path $env:MEMAR_ASSET_DIR $Asset) -Destination $TempBin
    Copy-Item -LiteralPath (Join-Path $env:MEMAR_ASSET_DIR "SHA256SUMS.txt") -Destination $TempSums
  } else {
    Invoke-WebRequest -Uri "$BaseUrl/$Asset" -OutFile $TempBin -UseBasicParsing
    Invoke-WebRequest -Uri "$BaseUrl/SHA256SUMS.txt" -OutFile $TempSums -UseBasicParsing
  }

  Write-Host "  Verifying SHA-256 checksum..."
  $Line = Get-Content $TempSums | Where-Object { $_ -match "\s+\*?$([regex]::Escape($Asset))$" } | Select-Object -First 1
  if (-not $Line) {
    throw "No checksum entry found for $Asset in SHA256SUMS.txt."
  }
  $Expected = ($Line -split "\s+")[0].Trim().ToLowerInvariant()
  $Actual = (Get-FileHash -Path $TempBin -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($Actual -ne $Expected) {
    throw "Checksum mismatch for $Asset (expected $Expected, got $Actual)."
  }

  New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
  $Extracted = Join-Path $TempDir "extracted"
  Expand-Archive -LiteralPath $TempBin -DestinationPath $Extracted
  $Exe = Join-Path $Extracted "memar.exe"
  $InstalledVersion = (& $Exe --version | Select-Object -First 1)
  if ($LASTEXITCODE -ne 0) { throw "Downloaded executable failed." }
  $InstalledVersion = "$InstalledVersion".Trim()
  $Staged = Join-Path $InstallDir (".memar-" + [Guid]::NewGuid().ToString("N") + ".exe")
  try {
    Copy-Item -LiteralPath $Exe -Destination $Staged
    if (Test-Path -LiteralPath $BinPath) {
      $Backup = "$Staged.backup"
      [System.IO.File]::Replace($Staged, $BinPath, $Backup)
      Remove-Item -LiteralPath $Backup -Force
    } else {
      Move-Item -LiteralPath $Staged -Destination $BinPath
    }
  } finally {
    if (Test-Path -LiteralPath $Staged) { Remove-Item -LiteralPath $Staged -Force }
  }
  Write-Host "  Installed binary to $BinPath"

  if ($env:MEMAR_NO_PATH -eq "1") {
    Write-Host "  PATH unchanged. Run $BinPath --version"
    return
  }

  # Add InstallDir to User PATH idempotently.
  $NormalizedTarget = $InstallDir.TrimEnd('\', '/').ToLowerInvariant()
  $UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $AlreadyInUserPath = $UserPath -split ";" | Where-Object { $_.Trim().TrimEnd('\', '/').ToLowerInvariant() -eq $NormalizedTarget }
  if (-not $AlreadyInUserPath) {
    # Preserve unrelated PATH entries, including existing empty fields and spaces.
    $NewUserPath = if ($UserPath) { "$UserPath;$InstallDir" } else { $InstallDir }
    [Environment]::SetEnvironmentVariable("Path", $NewUserPath, "User")
    Write-Host "  Added $InstallDir to your User PATH."
  } else {
    Write-Host "  $InstallDir is already in your User PATH."
  }

  # Also expose memar in the current terminal session immediately.
  $AlreadyInSession = $env:Path -split ";" | Where-Object { $_.Trim().TrimEnd('\', '/').ToLowerInvariant() -eq $NormalizedTarget }
  if (-not $AlreadyInSession) {
    $env:Path = if ($env:Path) { "$env:Path;$InstallDir" } else { $InstallDir }
  }

  Write-Host ""
  Write-Host "  Memar v$InstalledVersion installed successfully!" -ForegroundColor Green
  Write-Host "  Run 'memar' in this or any new terminal."
} finally {
  if (Test-Path $TempDir) {
    Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
