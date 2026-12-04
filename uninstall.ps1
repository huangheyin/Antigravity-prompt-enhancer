param(
    [switch]$Purge
)
$ErrorActionPreference = "Stop"
$TargetRoot = if ($env:AGY_PLUGINS_DIR) { $env:AGY_PLUGINS_DIR } else { Join-Path $HOME ".gemini\config\plugins" }
$TargetDir = Join-Path $TargetRoot "agy-prompt-enhancer"
if (Test-Path $TargetDir) {
    Remove-Item -Recurse -Force $TargetDir
    Write-Host "Removed $TargetDir"
} else {
    Write-Host "Not installed: $TargetDir"
}
if ($Purge) {
    $DataDir = Join-Path $HOME ".gemini\config\plugin-data\agy-prompt-enhancer"
    if (Test-Path $DataDir) { Remove-Item -Recurse -Force $DataDir; Write-Host "Removed settings/history: $DataDir" }
}
Write-Host "Reload Antigravity (or toggle Customizations) to drop the composer button."
