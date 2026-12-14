param(
    [switch]$Symlink
)

$ErrorActionPreference = "Stop"

$RepoDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PluginName = "agy-prompt-enhancer"
$TargetRoot = if ($env:AGY_PLUGINS_DIR) { $env:AGY_PLUGINS_DIR } else { Join-Path $HOME ".gemini\config\plugins" }
$TargetDir = Join-Path $TargetRoot $PluginName

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Write-Error "Node.js 22.5+ is required (node:sqlite / global WebSocket). Please install Node.js first."
    exit 1
}
$nodeVer = (& $node.Source -p "process.versions.node").Trim()
if ([version]$nodeVer -lt [version]"22.5.0") {
    Write-Error "Node.js $nodeVer detected; 22.5+ is required."
    exit 1
}

New-Item -ItemType Directory -Force -Path $TargetRoot | Out-Null

if (Test-Path $TargetDir) {
    Write-Host "Updating existing installation at $TargetDir ..."
    try {
        Remove-Item -Recurse -Force $TargetDir -ErrorAction Stop
    } catch {
        # Antivirus / file watchers / the running host often hold handles in the plugin
        # directory. Fall through to an in-place overwrite instead of failing the install.
        Write-Warning "无法删除旧目录（可能被宿主或杀软占用），改为就地覆盖更新。"
    }
}

if ($Symlink) {
    New-Item -ItemType SymbolicLink -Path $TargetDir -Target $RepoDir | Out-Null
    Write-Host "Installed (symlink): $TargetDir -> $RepoDir"
} else {
    New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
    foreach ($item in @("plugin.json", "README.md", "CHANGELOG.md", "LICENSE", "assets", "skills", "sidecars")) {
        $src = Join-Path $RepoDir $item
        $dst = Join-Path $TargetDir $item
        if (Test-Path $src -PathType Container) {
            New-Item -ItemType Directory -Force -Path $dst | Out-Null
            Copy-Item -Path (Join-Path $src "*") -Destination $dst -Recurse -Force
        } else {
            Copy-Item -Path $src -Destination $dst -Force
        }
    }
    # Strip test files from the installed copy (pipeline binding of FileInfo is not
    # reliable under $ErrorActionPreference = "Stop" in Windows PowerShell 5.1)
    Get-ChildItem -Path $TargetDir -Recurse -Filter "*.test.mjs" -File -ErrorAction SilentlyContinue |
        ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force }

    # Pin sidecar.json to the resolved node executable so the sidecar starts even when PATH differs
    $SidecarJsonPath = Join-Path $TargetDir "sidecars\prompt-enhancer\sidecar.json"
    $SidecarConfig = Get-Content -Raw -Encoding UTF8 $SidecarJsonPath | ConvertFrom-Json
    $SidecarConfig.command = $node.Source
    $JsonOut = $SidecarConfig | ConvertTo-Json -Depth 10
    [System.IO.File]::WriteAllText($SidecarJsonPath, $JsonOut + "`n", [System.Text.UTF8Encoding]::new($false))
    Write-Host "Installed: $TargetDir (Node: $($node.Source) v$nodeVer)"
}

Write-Host ""
Write-Host "Next steps:"
Write-Host "  1. Antigravity -> Customizations: make sure 'AGY Prompt Enhancer' (and its Sidecar) is enabled."
Write-Host "  2. A '[sparkle] Enhance' button appears next to the send button of the chat composer (Alt+E)."
Write-Host "  3. Type '/enhance <idea>' in chat for the agent-side workspace-aware enhancement."
Write-Host "  Note: the composer button needs the desktop app's remote debugging port (DevToolsActivePort)."
