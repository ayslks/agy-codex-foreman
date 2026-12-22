#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${HOME}/.gemini/config/plugins/codex-orchestrator"

echo "Installing agy-codex-foreman -> ${TARGET}"
mkdir -p "${TARGET}"

for item in plugin.json mcp_config.json LICENSE THIRD_PARTY_LICENSES.md rules skills schemas scripts ui; do
  rm -rf "${TARGET:?}/${item}"
  cp -R "${REPO_ROOT}/${item}" "${TARGET}/${item}"
done

rm -rf "${TARGET}/ui/src/node_modules" "${TARGET}/scripts/__pycache__"

echo ""
echo "Installed! Running probe check..."
PYTHONUTF8=1 python3 "${TARGET}/scripts/codex_runner.py" probe || true
echo ""
echo "Done. Reload MCP Servers in Antigravity (or start a new chat) to open 'Codex 指挥台'."
