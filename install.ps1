#!/usr/bin/env pwsh
<#
.SYNOPSIS
  Install or update agy-codex-foreman into Antigravity's global plugins directory.
#>
$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$Target = Join-Path $env:USERPROFILE ".gemini\config\plugins\codex-orchestrator"

Write-Host "Installing agy-codex-foreman -> $Target"
New-Item -ItemType Directory -Force -Path $Target | Out-Null

$Items = @(
  "plugin.json",
  "mcp_config.json",
  "LICENSE",
  "THIRD_PARTY_LICENSES.md",
  "rules",
  "skills",
  "schemas",
  "scripts",
  "ui"
)

foreach ($item in $Items) {
  $srcPath = Join-Path $RepoRoot $item
  $dstPath = Join-Path $Target $item
  if (Test-Path $dstPath) {
    Remove-Item -Recurse -Force $dstPath
  }
  Copy-Item -Recurse -Force $srcPath $dstPath
}

# Remove any accidental build caches if copied
Remove-Item -Recurse -Force (Join-Path $Target "ui\src\node_modules") -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force (Join-Path $Target "scripts\__pycache__") -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "Installed! Running probe check..."
$env:PYTHONUTF8 = "1"
python (Join-Path $Target "scripts\codex_runner.py") probe
Write-Host ""
Write-Host "Done. Reload MCP Servers in Antigravity (or start a new chat) to open 'Codex 指挥台'."
