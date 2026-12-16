$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$NodeCmd = Get-Command node -ErrorAction SilentlyContinue

if ($NodeCmd -and (Test-Path (Join-Path $ScriptDir "scripts\install.mjs"))) {
  & $NodeCmd.Source (Join-Path $ScriptDir "scripts\install.mjs") @args
  exit $LASTEXITCODE
}

$PluginId = "agy-powertools-mods-sticky-board"
$TargetDir = Join-Path $env:USERPROFILE ".gemini\config\plugins\$PluginId"

New-Item -ItemType Directory -Force -Path (Join-Path $TargetDir "lib") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $TargetDir "docs") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $TargetDir "scripts") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $TargetDir "sidecars\sticky-board") | Out-Null

$Files = @(
  "plugin.json",
  "package.json",
  "LICENSE",
  "README.md",
  "README_EN.md",
  "install.sh",
  "uninstall.sh",
  "install.ps1",
  "uninstall.ps1",
  "docs\INSTALL_AGENT.md",
  "lib\store.mjs",
  "lib\cdp-host.mjs",
  "lib\renderer.js",
  "scripts\install.mjs",
  "scripts\uninstall.mjs",
  "sidecars\sticky-board\sidecar.json",
  "sidecars\sticky-board\main.mjs"
)

foreach ($Rel in $Files) {
  $Src = Join-Path $ScriptDir $Rel
  $Dst = Join-Path $TargetDir $Rel
  if (Test-Path $Src) {
    Copy-Item -Force $Src $Dst
  }
}

Write-Host "Installed $PluginId to $TargetDir"
Write-Host "Board data file: $(Join-Path $env:USERPROFILE ".gemini\antigravity\plugin_data\$PluginId\board.json")"
