param(
  [switch]$PurgeData
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$NodeCmd = Get-Command node -ErrorAction SilentlyContinue

if ($NodeCmd -and (Test-Path (Join-Path $ScriptDir "scripts\uninstall.mjs"))) {
  $NodeArgs = @()
  if ($PurgeData) { $NodeArgs += "--purge-data" }
  & $NodeCmd.Source (Join-Path $ScriptDir "scripts\uninstall.mjs") @NodeArgs
  exit $LASTEXITCODE
}

$PluginId = "agy-powertools-mods-sticky-board"
$TargetDir = Join-Path $env:USERPROFILE ".gemini\config\plugins\$PluginId"
$DataDir = Join-Path $env:USERPROFILE ".gemini\antigravity\plugin_data\$PluginId"

if (Test-Path $TargetDir) {
  Remove-Item -Recurse -Force $TargetDir
  Write-Host "Removed plugin directory: $TargetDir"
} else {
  Write-Host "Plugin directory not found: $TargetDir"
}

if ($PurgeData -and (Test-Path $DataDir)) {
  Remove-Item -Recurse -Force $DataDir
  Write-Host "Removed plugin data directory: $DataDir"
} else {
  Write-Host "Kept board data at $DataDir (pass -PurgeData to delete it too)."
}
