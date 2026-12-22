import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVER = join(HERE, 'monitor_server.py');

function findPython() {
  const candidates = [];
  if (process.env.CODEX_ORCH_PYTHON) {
    candidates.push([process.env.CODEX_ORCH_PYTHON, []]);
  }
  if (process.platform === 'win32') {
    candidates.push(['python', []], ['py', ['-3']], ['python3', []]);
  } else {
    candidates.push(['python3', []], ['python', []]);
  }

  for (const [cmd, prefix] of candidates) {
    if ((cmd.includes('\\') || cmd.includes('/')) && !existsSync(cmd)) {
      continue;
    }
    const probe = spawnSync(cmd, [...prefix, '-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)'], {
      windowsHide: true,
      stdio: 'ignore',
    });
    if (probe.status === 0) return { cmd, prefix };
  }
  throw new Error('未找到可用的 Python 3.11+ 解释器（可设置环境变量 CODEX_ORCH_PYTHON）。');
}

const { cmd: py, prefix } = findPython();
const child = spawn(py, [...prefix, '-u', SERVER], {
  stdio: 'inherit',
  windowsHide: true,
  env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
});

child.on('exit', (code) => process.exit(code ?? 0));
child.on('error', (err) => {
  console.error(err.message);
  process.exit(1);
});
