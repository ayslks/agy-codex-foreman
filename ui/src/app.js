import {
  App,
  applyDocumentTheme,
} from '@modelcontextprotocol/ext-apps';
import AVATARS from './avatars.json';

const USER_SVG = `<svg viewBox="0 0 40 40" width="40" height="40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect width="40" height="40" fill="currentColor" opacity="0.06"/>
  <circle cx="20" cy="15.2" r="6" stroke="currentColor" stroke-width="1.8" fill="currentColor" fill-opacity="0.14"/>
  <path d="M9.5 33.5c1.8-6 6-9 10.5-9s8.7 3 10.5 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="currentColor" fill-opacity="0.10"/>
</svg>`;

const byId = (id) => document.getElementById(id);
const els = {
  jobSelect: byId('jobSelect'),
  timerText: byId('timerText'),
  diffBtn: byId('diffBtn'),
  cancelBtn: byId('cancelBtn'),
  moreBtn: byId('moreBtn'),
  moreMenu: byId('moreMenu'),
  demoBtn: byId('demoBtn'),
  themeBtn: byId('themeBtn'),
  refreshBtn: byId('refreshBtn'),
  detailSandbox: byId('detailSandbox'),
  detailTokens: byId('detailTokens'),
  detailThread: byId('detailThread'),
  detailCwd: byId('detailCwd'),
  rail: byId('rail'),
  railRound: byId('railRound'),
  railAlert: byId('railAlert'),
  timeline: byId('timeline'),
  tlHead: byId('tlHead'),
  filterSelect: byId('filterSelect'),
  feed: byId('timelineFeed'),
  jumpBtn: byId('jumpBtn'),
  prefsBtn: byId('prefsBtn'),
  prefsBtnText: byId('prefsBtnText'),
  prefsHint: byId('prefsHint'),
  prefsPopover: byId('prefsPopover'),
  modelGroup: byId('modelGroup'),
  effortGroup: byId('effortGroup'),
  composerRow: byId('composerRow'),
  steerInput: byId('steerInput'),
  sendBtn: byId('sendBtn'),
  diffDrawer: byId('diffDrawer'),
  diffMeta: byId('diffMeta'),
  diffBody: byId('diffBody'),
  diffRefreshBtn: byId('diffRefreshBtn'),
  diffCloseBtn: byId('diffCloseBtn'),
  toast: byId('toast'),
};

const STEP_MAP = {
  starting: [0, '--ag', ''],
  running: [1, '--cx', ''],
  reworking: [1, '--cx', '返修中'],
  awaiting_review: [2, '--ag', '待验收'],
  needs_user: [2, '--vf', '等你拍板'],
  passed: [3, '--ok', '已通过'],
  failed: [1, '--err', '异常退出'],
  timeout: [1, '--err', '已超时'],
  cancelled: [1, '--err', '已急停'],
};

const ROUND_TITLES = {
  1: '施工与自测',
  2: '定向返修',
  3: '终轮收敛',
};

const ROLE_LABELS = {
  antigravity: '哈基米',
  codex: '小龙娘',
  verifier: '哈基米 · 验收',
  user: '你',
  system: '系统',
};

const EFFORT_HINTS = {
  '': '继承本机默认',
  minimal: '极速最少思考',
  low: '轻度思考 · 最快省额度',
  medium: '均衡思考 · 常规任务',
  high: '深度思考 · 复杂逻辑',
  xhigh: '极深思考 · 疑难排错',
  max: '极限思考 · 重构与架构',
  ultra: '超深思考 · 最高推理预算',
  persistent: '持久推理 · 超长链路',
};

const RUNNING_STATUSES = new Set(['running', 'starting', 'reworking']);
const TERMINAL_STATUSES = new Set(['passed', 'failed', 'cancelled', 'timeout']);
const ACTION_KINDS = new Set(['command', 'file_change', 'reasoning']);

const isStandalone =
  typeof window !== 'undefined' &&
  window.parent === window &&
  window.location.protocol.startsWith('http');

let mcpApp = null;
let canSendMessage = false;
let demoMode = false;
let jobs = [];
let activeJobId = '';
let activeMeta = null;
let prefsInfo = null;
let savingPrefs = false;
let events = [];
let upsertIndex = new Map();
let lastSeq = 0;
let activeFilter = 'all';
let pollTimer = null;
let listTimer = null;
let sseSource = null;
let cancelArmedUntil = 0;
let toastTimer = null;
let themeOverride = null;
let allowEnterAnim = false;

// Incremental DOM patch cache: key -> { sig, node }
const blockCache = new Map();

// Pure in-memory demo showcase (never persisted to disk)
const DEMO_META = {
  job_id: 'fix-pagination',
  title: '修复 paginate() 边界并补齐单元测试',
  status: 'running',
  phase: '正在运行 python -m unittest test_pagination.py',
  round: 2,
  max_rounds: 3,
  model: 'gpt-6.3-astra',
  reasoning_effort: 'high',
  sandbox: 'workspace-write',
  worktree: true,
  worktree_branch: 'detached@4e9a1c2',
  effective_cwd: '~/worktrees/demo/pagination-app',
  thread_id: '00000000-0000-4000-8000-000000000001',
  usage: { input_tokens: 6840, output_tokens: 1580 },
  elapsed_sec: 102,
};

const DEMO_EVENTS = [
  {
    seq: 1,
    ts: '2026-12-23T01:15:02+08:00',
    round: 1,
    speaker: 'antigravity',
    kind: 'spec',
    title: '修复 paginate() 边界行为',
    body: '# 目标\n完善 src/pagination.py 的页码边界处理并补全 unittest。\n\n# 禁止修改范围\napi/auth.py、项目依赖与外部配置。\n\n# 自测要求\n运行 pytest -q 并确保全部通过。',
  },
  {
    seq: 2,
    ts: '2026-12-23T01:15:03+08:00',
    round: 1,
    speaker: 'system',
    kind: 'status',
    title: 'Codex 会话已建立 · 00000000',
  },
  {
    seq: 3,
    ts: '2026-12-23T01:15:08+08:00',
    round: 1,
    speaker: 'codex',
    kind: 'reasoning',
    title: '检查 pagination.py 现有实现',
    body: '先检查 src/pagination.py 当前实现和对应单测，确认 page_size <= 0 与 page < 1 的契约。',
  },
  {
    seq: 4,
    ts: '2026-12-23T01:15:18+08:00',
    round: 1,
    speaker: 'codex',
    kind: 'command',
    title: '命令：pytest -q (exit 1)',
    body: '$ pytest -q\n\nFAILED tests/test_pagination.py::test_zero_page\nValueError: page must be >= 1',
    meta: { exit_code: 1, status: 'completed' },
  },
  {
    seq: 5,
    ts: '2026-12-23T01:15:31+08:00',
    round: 1,
    speaker: 'codex',
    kind: 'file_change',
    title: '文件变更（1 个）：pagination.py',
    body: '[update] src/pagination.py',
    meta: { status: 'completed' },
  },
  {
    seq: 6,
    ts: '2026-12-23T01:15:49+08:00',
    round: 1,
    speaker: 'codex',
    kind: 'report',
    title: '第 1 轮回执',
    body: '',
    meta: {
      report: {
        status: 'completed',
        summary: '已更新 src/pagination.py 处理 page=0 与 page_size<=0，并补齐基础用例。',
        changed_files: ['src/pagination.py'],
        commands_run: [
          { command: 'pytest -q', exit_code: 0, summary: '4 passed' },
        ],
        verification_notes: '本地单元测试全部通过。',
        open_risks: [],
      },
    },
  },
  {
    seq: 7,
    ts: '2026-12-23T01:15:52+08:00',
    round: 1,
    speaker: 'verifier',
    kind: 'diff_check',
    title: 'Diff 核查无越界改动',
    body: '仅改动 src/pagination.py (+12 / -4)，未触碰 api/auth.py。',
  },
  {
    seq: 8,
    ts: '2026-12-23T01:15:54+08:00',
    round: 1,
    speaker: 'verifier',
    kind: 'verdict',
    title: '第 1 轮验收打回',
    body: '独立实跑边界用例发现 page=-2 仍抛出 ValueError，请统一按 page < 1 返回空列表 []。',
    meta: { verdict: 'rework' },
  },
  {
    seq: 9,
    ts: '2026-12-23T01:15:55+08:00',
    round: 2,
    speaker: 'antigravity',
    kind: 'feedback',
    title: '返修指令 #2',
    body: '请把 page == 0 判断放宽为 page < 1 返回 []，并在 tests/test_pagination.py 中补齐负数页码测试。',
  },
  {
    seq: 10,
    ts: '2026-12-23T01:16:00+08:00',
    round: 2,
    speaker: 'user',
    kind: 'note',
    title: '补充要求',
    body: '顺便给 paginate() 加上简短 docstring 说明返回值语义。',
  },
  {
    seq: 11,
    ts: '2026-12-23T01:16:08+08:00',
    round: 2,
    speaker: 'codex',
    kind: 'file_change',
    title: '文件变更（2 个）：pagination.py, test_pagination.py',
    body: '[update] src/pagination.py\n[update] tests/test_pagination.py',
    meta: { status: 'completed' },
  },
  {
    seq: 12,
    ts: '2026-12-23T01:16:15+08:00',
    round: 2,
    speaker: 'codex',
    kind: 'command',
    title: '命令：python -m unittest test_pagination.py (exit 0)',
    body: '$ python -m unittest test_pagination.py\nRan 6 tests in 0.002s\nOK',
    meta: { exit_code: 0, status: 'completed' },
  },
  {
    seq: 13,
    ts: '2026-12-23T01:16:28+08:00',
    round: 2,
    speaker: 'verifier',
    kind: 'verdict',
    title: '验收通过',
    body: '上一轮打回的问题已修复，全部绿灯；docstring 已补齐且无越界修改。',
    meta: { verdict: 'pass' },
  },
];

const DEMO_DIFF = {
  pack: {
    effective_cwd: '~/worktrees/demo/pagination-app',
    worktree: true,
    worktree_branch: 'detached@4e9a1c2',
    changed_files: ['src/pagination.py', 'tests/test_pagination.py'],
    diff_bytes: 586,
  },
  diff_text: [
    'diff --git a/src/pagination.py b/src/pagination.py',
    '--- a/src/pagination.py',
    '+++ b/src/pagination.py',
    '@@ -3,7 +3,10 @@ def paginate(items: list, page: int, page_size: int) -> list:',
    '+    """Return slice for 1-based page; return [] when page < 1."""',
    '     if page_size <= 0:',
    '         raise ValueError("page_size must be positive")',
    '-    if page == 0:',
    '-        raise ValueError("page must be >= 1")',
    '+    if page < 1:',
    '+        return []',
    '     start = (page - 1) * page_size',
    '     return items[start : start + page_size]',
    'diff --git a/tests/test_pagination.py b/tests/test_pagination.py',
    '--- a/tests/test_pagination.py',
    '+++ b/tests/test_pagination.py',
    '@@ -14,3 +14,7 @@ class TestPagination(unittest.TestCase):',
    '     def test_zero_page(self):',
    '         self.assertEqual(paginate([1, 2, 3], 0, 2), [])',
    '+',
    '+    def test_negative_page(self):',
    '+        self.assertEqual(paginate([1, 2, 3], -2, 2), [])',
  ].join('\n'),
  truncated: false,
};

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2200);
}

function fmtDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(11, 19);
  return d.toTimeString().slice(0, 8);
}

function fmtTokens(usage) {
  if (!usage) return '0';
  const total = (Number(usage.input_tokens) || 0) + (Number(usage.output_tokens) || 0);
  if (total >= 1000) return `${(total / 1000).toFixed(1)}k`;
  return String(total);
}

function el(tag, attrs = {}, text = '') {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else node.setAttribute(k, String(v));
  }
  if (text) node.textContent = text;
  return node;
}

function applyTheme(theme) {
  const t = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', t);
  els.themeBtn.textContent = t === 'dark' ? '切换浅色' : '切换深色';
  if (!themeOverride && mcpApp) applyDocumentTheme(t);
}

// --- Explicit visual mapping (zero regex guessing for verdict!) ---
function pickVisual(ev) {
  const sp = ev.speaker || 'system';
  const kind = ev.kind || 'note';

  if (kind === 'error') {
    return { roleCls: 'role-error', avatarKey: 'cx_error', tag: '异常', tagCls: 'tag-err', align: 'left' };
  }
  if (sp === 'user') {
    return { roleCls: 'role-user', avatarKey: '__user__', tag: '补充', tagCls: '', align: 'left' };
  }
  if (sp === 'antigravity') {
    const label = kind === 'spec' ? '施工单' : kind === 'feedback' ? '返修' : '备注';
    return { roleCls: 'role-antigravity', avatarKey: 'ag_spec', tag: label, tagCls: 'tag-ag', align: 'left' };
  }
  if (sp === 'verifier') {
    if (kind === 'verdict') {
      const verdict = ev.meta?.verdict || '';
      if (verdict === 'pass') {
        return { roleCls: 'role-pass', avatarKey: 'ag_pass', tag: '通过', tagCls: 'tag-ok', align: 'left', verdict: 'pass' };
      }
      if (verdict === 'rework') {
        return { roleCls: 'role-error', avatarKey: 'ag_reject', tag: '打回', tagCls: 'tag-err', align: 'left', verdict: 'rework' };
      }
      if (verdict === 'needs_user') {
        return { roleCls: 'role-verifier', avatarKey: 'ag_review', tag: '待拍板', tagCls: 'tag-vf', align: 'left', verdict: 'needs_user' };
      }
      return { roleCls: 'role-verifier', avatarKey: 'ag_review', tag: '验收结论', tagCls: 'tag-vf', align: 'left', verdict: '' };
    }
    const label = kind === 'diff_check' ? 'Diff 核查' : kind === 'test_run' ? '测试' : '审核';
    return { roleCls: 'role-verifier', avatarKey: 'ag_review', tag: label, tagCls: 'tag-vf', align: 'left' };
  }
  // Codex
  if (kind === 'report') {
    return { roleCls: 'role-codex', avatarKey: 'cx_report', tag: '回执', tagCls: 'tag-cx', align: 'right' };
  }
  if (kind === 'reasoning') {
    return { roleCls: 'role-codex', avatarKey: 'cx_think', tag: '思考', tagCls: 'tag-cx', align: 'right' };
  }
  const cLabel = kind === 'command' ? '命令' : kind === 'file_change' ? '改文件' : '回复';
  return { roleCls: 'role-codex', avatarKey: 'cx_code', tag: cLabel, tagCls: 'tag-cx', align: 'right' };
}

function makeAvatar(key, roleCls, ghost = false) {
  if (ghost) return el('div', { class: 'avatar ghost', 'aria-hidden': 'true' });
  const box = el('div', { class: `avatar ${roleCls}` });
  if (key === '__user__') {
    box.innerHTML = USER_SVG;
    return box;
  }
  const img = document.createElement('img');
  img.src = AVATARS[key] || AVATARS.ag_spec;
  img.alt = '';
  img.decoding = 'async';
  box.append(img);
  return box;
}

// --- Transport ---
async function apiListJobs() {
  if (isStandalone) {
    const r = await fetch('/api/jobs', { cache: 'no-store' });
    if (!r.ok) throw new Error('拉取任务列表失败');
    return r.json();
  }
  const r = await mcpApp.callServerTool({ name: 'monitor_list_jobs', arguments: {} });
  if (r.isError) throw new Error(r.content?.[0]?.text || '拉取任务列表失败');
  return r.structuredContent ?? JSON.parse(r.content[0].text);
}

async function apiPoll(jobId, afterSeq) {
  if (isStandalone) {
    const r = await fetch(`/api/poll?job_id=${encodeURIComponent(jobId)}&after_seq=${afterSeq}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('读取进度失败');
    return r.json();
  }
  const r = await mcpApp.callServerTool({ name: 'monitor_poll', arguments: { job_id: jobId, after_seq: afterSeq } });
  if (r.isError) throw new Error(r.content?.[0]?.text || '读取进度失败');
  return r.structuredContent ?? JSON.parse(r.content[0].text);
}

async function apiGetDiff(jobId) {
  if (demoMode) return DEMO_DIFF;
  if (isStandalone) {
    const r = await fetch(`/api/diff?job_id=${encodeURIComponent(jobId)}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('读取 Diff 失败');
    return r.json();
  }
  const r = await mcpApp.callServerTool({ name: 'monitor_get_diff', arguments: { job_id: jobId } });
  if (r.isError) throw new Error(r.content?.[0]?.text || '读取 Diff 失败');
  return r.structuredContent ?? JSON.parse(r.content[0].text);
}

async function apiCancel(jobId) {
  if (demoMode) {
    activeMeta = { ...activeMeta, status: 'cancelled' };
    renderChrome();
    renderTimeline();
    return { ok: true, message: '演示模式已模拟急停' };
  }
  if (isStandalone) {
    const r = await fetch('/api/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Codex-Orch': '1' },
      body: JSON.stringify({ job_id: jobId }),
    });
    return r.json();
  }
  const r = await mcpApp.callServerTool({ name: 'monitor_cancel_job', arguments: { job_id: jobId } });
  if (r.isError) throw new Error(r.content?.[0]?.text || '急停失败');
  return r.structuredContent ?? JSON.parse(r.content[0].text);
}

async function apiGetPrefs() {
  if (isStandalone) {
    const r = await fetch('/api/prefs', { cache: 'no-store' });
    if (!r.ok) throw new Error('读取模型配置失败');
    return r.json();
  }
  const r = await mcpApp.callServerTool({ name: 'monitor_get_prefs', arguments: {} });
  if (r.isError) throw new Error(r.content?.[0]?.text || '读取模型配置失败');
  return r.structuredContent ?? JSON.parse(r.content[0].text);
}

async function apiSetPrefs(patch) {
  if (isStandalone) {
    const r = await fetch('/api/prefs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Codex-Orch': '1' },
      body: JSON.stringify(patch),
    });
    if (!r.ok) throw new Error('保存模型配置失败');
    return r.json();
  }
  const r = await mcpApp.callServerTool({ name: 'monitor_set_prefs', arguments: patch });
  if (r.isError) throw new Error(r.content?.[0]?.text || '保存模型配置失败');
  return r.structuredContent ?? JSON.parse(r.content[0].text);
}

// --- Chrome: Topbar + Hero Flow Rail + Overflow Menu ---
function renderJobSelect() {
  els.jobSelect.replaceChildren();
  if (demoMode) {
    els.jobSelect.append(el('option', { value: DEMO_META.job_id, selected: true }, '示例 · fix-pagination'));
    return;
  }
  if (!jobs.length) {
    els.jobSelect.append(el('option', { value: '' }, 'Codex 指挥台'));
    return;
  }
  for (const j of jobs) {
    els.jobSelect.append(el('option', { value: j.job_id, selected: j.job_id === activeJobId }, j.job_id));
  }
}

function renderRail(status, meta) {
  const [step, colorVar, label] = STEP_MAP[status] || [0, '--ink-2', ''];
  els.rail.style.setProperty('--step', String(step));
  els.rail.style.setProperty('--rail-color', `var(${colorVar})`);
  [...els.rail.children].forEach((li, i) => {
    if (meta && i === step) li.setAttribute('aria-current', 'step');
    else li.removeAttribute('aria-current');
  });

  if (!meta) {
    els.railRound.textContent = '空闲';
    els.railAlert.className = 'rail-alert';
    els.railAlert.textContent = '';
    return;
  }
  els.railRound.textContent = `第 ${meta.round || 1}/${meta.max_rounds || 3} 轮${demoMode ? ' · 示例' : ''}`;
  let alertCls = 'rail-alert';
  if (['failed', 'timeout', 'cancelled'].includes(status)) alertCls += ' err';
  else if (status === 'needs_user') alertCls += ' warn';
  else if (status === 'passed') alertCls += ' ok';
  els.railAlert.className = alertCls;
  els.railAlert.textContent = label;
}

function renderChrome() {
  const m = activeMeta;
  els.demoBtn.textContent = demoMode ? '退出演示' : '看示例';
  els.tlHead.hidden = !m;

  if (!m) {
    els.timerText.textContent = '00:00';
    els.cancelBtn.hidden = true;
    els.detailSandbox.textContent = '—';
    els.detailTokens.textContent = '0';
    els.detailThread.textContent = '—';
    els.detailThread.dataset.full = '';
    els.detailCwd.textContent = '—';
    renderRail('', null);
    return;
  }

  const st = m.status || 'starting';
  const isRun = RUNNING_STATUSES.has(st);
  els.timerText.textContent = fmtDuration(m.elapsed_sec);
  els.cancelBtn.hidden = !isRun;
  if (!isRun) {
    cancelArmedUntil = 0;
    els.cancelBtn.classList.remove('armed');
    els.cancelBtn.textContent = '急停';
  }
  renderRail(st, m);

  els.detailSandbox.textContent = `${m.sandbox || 'workspace-write'}${m.worktree ? ' · worktree' : ''}`;
  els.detailTokens.textContent = fmtTokens(m.usage);
  els.detailThread.textContent = m.thread_id ? `${m.thread_id.slice(0, 12)}…` : '—';
  els.detailThread.dataset.full = m.thread_id || '';
  els.detailCwd.textContent = m.effective_cwd || m.cwd || '—';
  els.detailCwd.title = m.effective_cwd || m.cwd || '';
}

// --- Footer Model & Effort Upward Popover ---
function getActiveModelRecord() {
  const models = prefsInfo?.models || [];
  const effSlug = prefsInfo?.effective?.model || prefsInfo?.defaults?.model || '';
  return models.find((m) => m.slug === effSlug) || models[0] || null;
}

function renderPrefsControls() {
  const info = prefsInfo;
  if (!info) return;
  const selModel = info.prefs?.model || '';
  const selEffort = info.prefs?.reasoning_effort || '';
  const defModel = info.defaults?.model || 'gpt-6.3-astra';
  const defEffort = info.defaults?.model_default_effort || info.defaults?.reasoning_effort || '';
  const models = info.models || [];
  const activeModel = getActiveModelRecord();
  const displayModel = activeModel?.display_name || info.effective?.model || defModel;
  const displayEffort = selEffort || defEffort || '默认';

  els.prefsBtnText.textContent = `${displayModel} · ${displayEffort}`;
  els.prefsHint.textContent = selModel || selEffort ? '已自定义' : '本机默认';

  // Model buttons
  els.modelGroup.replaceChildren();
  const defBtn = el(
    'button',
    { type: 'button', class: `opt-btn model-opt${!selModel ? ' active' : ''}`, disabled: savingPrefs },
    `默认 (${defModel})`
  );
  defBtn.addEventListener('click', () => updatePrefSelection({ model: '' }));
  els.modelGroup.append(defBtn);

  for (const m of models) {
    const b = el(
      'button',
      {
        type: 'button',
        class: `opt-btn model-opt${selModel === m.slug ? ' active' : ''}`,
        title: `${m.display_name} (${m.slug})\n支持思考强度：${(m.efforts || []).join(' / ')}`,
        disabled: savingPrefs,
      },
      m.display_name || m.slug
    );
    b.addEventListener('click', () => updatePrefSelection({ model: m.slug }));
    els.modelGroup.append(b);
  }

  // Effort buttons dynamically matched to model
  const supported = activeModel?.efforts?.length ? activeModel.efforts : ['low', 'medium', 'high', 'xhigh', 'max'];
  els.effortGroup.replaceChildren();
  const items = [
    { value: '', label: defEffort ? `默认(${defEffort})` : '默认' },
    ...supported.map((lv) => ({ value: lv, label: lv })),
  ];
  for (const item of items) {
    const isAct = selEffort === item.value;
    const btn = el(
      'button',
      {
        type: 'button',
        role: 'radio',
        'aria-checked': String(isAct),
        class: `opt-btn${isAct ? ' active' : ''}`,
        title: EFFORT_HINTS[item.value] || item.value,
        disabled: savingPrefs,
      },
      item.label
    );
    btn.addEventListener('click', () => updatePrefSelection({ reasoning_effort: item.value }));
    els.effortGroup.append(btn);
  }
}

async function updatePrefSelection(patch) {
  if (savingPrefs) return;
  savingPrefs = true;
  renderPrefsControls();
  try {
    const updated = await apiSetPrefs(patch);
    prefsInfo = updated;
    if (demoMode && activeMeta) {
      activeMeta = {
        ...activeMeta,
        model: updated.effective?.model || activeMeta.model,
        reasoning_effort: updated.effective?.reasoning_effort || '',
      };
      renderChrome();
    }
    showToast(`已设为 ${updated.effective?.model || '默认'} · ${updated.effective?.reasoning_effort || '默认'}`);
  } catch (err) {
    showToast(err.message || '保存失败');
  } finally {
    savingPrefs = false;
    renderPrefsControls();
  }
}

async function loadPrefs() {
  try {
    prefsInfo = await apiGetPrefs();
    renderPrefsControls();
  } catch { /* ignore */ }
}

// --- Specialized Card Builders ---
function parseSpecSections(body) {
  const lines = body.split(/\r?\n/);
  const sections = [];
  let cur = null;
  const pushCur = () => {
    if (cur && cur.lines.join('\n').trim()) {
      sections.push({ label: cur.label, text: cur.lines.join('\n').trim() });
    }
  };
  for (const raw of lines) {
    const hMatch = raw.match(/^#{1,3}\s+(.+)$/);
    const kvMatch = !hMatch && raw.match(/^(目标|允许修改范围|禁止修改范围|禁改范围|实现契约|自测要求|验收清单)[：:]\s*(.*)$/);
    if (hMatch) {
      pushCur();
      cur = { label: hMatch[1].trim(), lines: [] };
    } else if (kvMatch) {
      pushCur();
      cur = { label: kvMatch[1].trim(), lines: kvMatch[2] ? [kvMatch[2]] : [] };
    } else {
      if (!cur) cur = { label: '说明', lines: [] };
      cur.lines.push(raw);
    }
  }
  pushCur();
  return sections;
}

function populateSpecBubble(bubble, ev) {
  bubble.classList.add('wide');
  bubble.append(el('div', { class: 'bubble-title' }, ev.title || '施工单'));
  const body = (ev.body || '').trim();
  if (!body) return;
  const sections = parseSpecSections(body);
  if (sections.length >= 2) {
    const wrap = el('div', { class: 'spec-sections' });
    const priority = sections.slice(0, 3);
    const extra = sections.slice(3);
    for (const s of priority) {
      const sec = el('div', { class: 'spec-sec' });
      const isWarn = /禁/.test(s.label);
      sec.append(el('div', { class: `spec-sec-label${isWarn ? ' warn' : ''}` }, s.label));
      if (s.text.length > 220) {
        const det = el('details', { class: 'fold' });
        det.append(el('summary', {}, `${s.text.slice(0, 72)}…（展开全文）`));
        det.append(el('div', { class: 'spec-sec-text' }, s.text));
        sec.append(det);
      } else {
        sec.append(el('div', { class: 'spec-sec-text' }, s.text));
      }
      wrap.append(sec);
    }
    if (extra.length) {
      const det = el('details', { class: 'fold' });
      det.append(el('summary', {}, `其余 ${extra.length} 项要求`));
      const more = el('div', { class: 'spec-sections' });
      for (const s of extra) {
        const sec = el('div', { class: 'spec-sec' });
        sec.append(el('div', { class: 'spec-sec-label' }, s.label));
        sec.append(el('div', { class: 'spec-sec-text' }, s.text));
        more.append(sec);
      }
      det.append(more);
      wrap.append(det);
    }
    bubble.append(wrap);
  } else if (body.length > 260) {
    const det = el('details', { class: 'fold' });
    det.append(el('summary', {}, `展开全文（${body.length} 字）`));
    det.append(el('div', { class: 'bubble-body' }, body));
    bubble.append(det);
  } else {
    bubble.append(el('div', { class: 'bubble-body' }, body));
  }
}

function populateReportBubble(bubble, ev) {
  const rep = ev.meta?.report;
  if (!rep || typeof rep !== 'object') {
    if (ev.title) bubble.append(el('div', { class: 'bubble-title' }, ev.title));
    if (ev.body) bubble.append(el('div', { class: 'bubble-body' }, ev.body));
    return;
  }
  bubble.classList.add('wide');
  const statusMap = { completed: '已完工', partial: '部分完成', blocked: '受阻' };
  bubble.append(el('div', { class: 'bubble-title' }, `${ev.title || '执行回执'} · ${statusMap[rep.status] || rep.status}`));

  const grid = el('div', { class: 'report-grid' });
  if (rep.summary) grid.append(el('div', { class: 'report-summary' }, rep.summary));

  const files = Array.isArray(rep.changed_files) ? rep.changed_files : [];
  if (files.length) {
    const sec = el('div');
    sec.append(el('div', { class: 'report-subhead' }, `改动文件（${files.length}）`));
    const chips = el('div', { class: 'file-chips' });
    for (const f of files) chips.append(el('span', { class: 'file-chip' }, f));
    sec.append(chips);
    grid.append(sec);
  }

  const cmds = Array.isArray(rep.commands_run) ? rep.commands_run : [];
  if (cmds.length) {
    const sec = el('div');
    sec.append(el('div', { class: 'report-subhead' }, '自测命令'));
    const list = el('div', { class: 'cmd-list' });
    for (const c of cmds) {
      const ok = Number(c.exit_code) === 0;
      const row = el('div', { class: 'cmd-row' });
      row.append(el('span', { class: `cmd-mark ${ok ? 'ok' : 'fail'}` }, ok ? '✓' : '✗'));
      row.append(el('span', { class: 'cmd-code' }, c.command || ''));
      if (c.summary) row.append(el('span', { class: 'cmd-note' }, c.summary));
      list.append(row);
    }
    sec.append(list);
    grid.append(sec);
  }

  const risks = Array.isArray(rep.open_risks) ? rep.open_risks.filter(Boolean) : [];
  if (risks.length) {
    const sec = el('div');
    sec.append(el('div', { class: 'report-subhead' }, '遗留风险'));
    const ul = el('ul', { class: 'risk-list' });
    for (const r of risks) ul.append(el('li', {}, r));
    sec.append(ul);
    grid.append(sec);
  }

  bubble.append(grid);
}

function populateVerdictBubble(bubble, ev, verdict, isNew) {
  bubble.classList.add('verdict-card');
  if (verdict) bubble.classList.add(`verdict-${verdict}`);
  const top = el('div', { class: 'verdict-top' });
  top.append(el('div', { class: 'bubble-title' }, ev.title || '验收结论'));

  if (verdict) {
    const stampText = verdict === 'pass' ? '通过' : verdict === 'rework' ? '打回' : '待拍板';
    const stamp = el('span', { class: `stamp ${verdict}${isNew && allowEnterAnim ? ' enter' : ''}` }, stampText);
    top.append(stamp);
  }
  bubble.append(top);
  const body = (ev.body || '').trim();
  if (body) bubble.append(el('div', { class: 'bubble-body' }, body));
}

function buildMessageRow(ev, compact, isNew) {
  const v = pickVisual(ev);
  const row = el('article', {
    class: `msg-row ${v.roleCls}${v.align === 'right' ? ' align-right' : ''}${compact ? ' compact' : ''}${isNew && allowEnterAnim ? ' enter' : ''}`,
    'data-seq': ev.seq,
  });
  row.append(makeAvatar(v.avatarKey, v.roleCls, compact));

  const col = el('div', { class: 'msg-col' });
  if (!compact) {
    const meta = el('div', { class: 'msg-meta' });
    meta.append(el('span', { class: 'msg-role' }, ROLE_LABELS[ev.speaker] || ev.speaker));
    meta.append(el('span', { class: `kind-tag ${v.tagCls}` }, v.tag));
    meta.append(el('span', { class: 'ts' }, fmtTime(ev.ts)));
    col.append(meta);
  }

  const bubble = el('div', { class: 'bubble' });
  if (ev.kind === 'spec') {
    populateSpecBubble(bubble, ev);
  } else if (ev.kind === 'report') {
    populateReportBubble(bubble, ev);
  } else if (ev.speaker === 'verifier' && ev.kind === 'verdict') {
    populateVerdictBubble(bubble, ev, v.verdict || '', isNew);
  } else {
    if (ev.title) bubble.append(el('div', { class: 'bubble-title' }, ev.title));
    const bodyText = (ev.body || '').trim();
    if (bodyText) {
      const isMono = ev.kind === 'command' || ev.kind === 'file_change' || ev.kind === 'diff_check';
      if (bodyText.length > 360 || (ev.kind === 'command' && bodyText.length > 140)) {
        const det = el('details', { class: 'fold' });
        det.append(el('summary', {}, `展开详情（${bodyText.length} 字）`));
        det.append(el('div', { class: `bubble-body${isMono ? ' mono' : ''}` }, bodyText));
        bubble.append(det);
      } else {
        bubble.append(el('div', { class: `bubble-body${isMono ? ' mono' : ''}` }, bodyText));
      }
    }
  }
  col.append(bubble);
  row.append(col);
  return row;
}

function buildActionGroup(items) {
  const cmds = items.filter((i) => i.kind === 'command').length;
  const files = items.filter((i) => i.kind === 'file_change').length;
  const thinks = items.filter((i) => i.kind === 'reasoning').length;
  const parts = [];
  if (cmds) parts.push(`跑了 ${cmds} 条命令`);
  if (files) parts.push(`改了 ${files} 个文件`);
  if (thinks && !cmds && !files) parts.push(`${thinks} 条思考`);
  else if (thinks) parts.push(`${thinks} 条思考`);
  const hasFail = items.some((i) => typeof i.meta?.exit_code === 'number' && i.meta.exit_code !== 0);
  const summaryText = (parts.join('，') || `${items.length} 个动作`) + (hasFail ? '（有失败）' : '');

  const det = el('details', { class: `action-strip${hasFail ? ' has-fail' : ''}` });
  if (hasFail) det.open = true;
  det.append(el('summary', {}, summaryText));

  const list = el('div', { class: 'action-list' });
  for (const it of items) {
    const row = el('div', { class: 'action-item' });
    const head = el('div', { class: 'action-head' });
    const verb = it.kind === 'reasoning' ? '思考' : it.kind === 'file_change' ? '修改' : '命令';
    head.append(el('span', { class: 'act-label' }, verb));
    head.append(
      el('span', { class: 'act-title', title: it.title || '' }, (it.title || '').replace(/^命令(执行中)?：/, ''))
    );
    const ec = it.meta?.exit_code;
    if (typeof ec === 'number') {
      head.append(el('span', { class: `act-exit ${ec === 0 ? 'ok' : 'fail'}` }, ec === 0 ? '✓ 0' : `✗ ${ec}`));
    } else if (it.meta?.status === 'in_progress') {
      head.append(el('span', { class: 'act-exit run' }, '运行中'));
    }
    row.append(head);

    const body = (it.body || '').trim();
    if (body) {
      const f = el('details', { class: 'fold' });
      f.append(el('summary', {}, '查看输出'));
      f.append(el('div', { class: 'bubble-body mono' }, body));
      row.append(f);
    }
    list.append(row);
  }
  det.append(list);

  const wrap = el('div', { class: 'action-strip-row' });
  wrap.append(det);
  return wrap;
}

function buildTypingRow(meta, isNew) {
  const isThink = /think|思考/i.test(meta.phase || '');
  const row = el('div', {
    class: `msg-row role-codex align-right${isNew && allowEnterAnim ? ' enter' : ''}`,
  });
  row.append(makeAvatar(isThink ? 'cx_think' : 'cx_code', 'role-codex'));
  const col = el('div', { class: 'msg-col' });
  const m = el('div', { class: 'msg-meta' });
  m.append(el('span', { class: 'msg-role' }, ROLE_LABELS.codex));
  m.append(el('span', { class: 'kind-tag tag-cx' }, isThink ? '思考中' : '施工中'));
  col.append(m);
  const bubble = el('div', { class: 'bubble' });
  const wrap = el('div', { class: 'typing-wrap' });
  const dots = el('span', { class: 'typing-dots', 'aria-hidden': 'true' });
  dots.append(el('i'), el('i'), el('i'));
  wrap.append(dots);
  const phase = meta.phase && !['starting_codex', 'running', 'thinking'].includes(meta.phase) ? meta.phase : '正在处理中…';
  wrap.append(el('span', { class: 'typing-phase' }, phase.slice(0, 72)));
  bubble.append(wrap);
  col.append(bubble);
  row.append(col);
  return row;
}

function buildEmptyState() {
  const box = el('div', { class: 'empty' });
  const cast = el('div', { class: 'empty-cast' });
  for (const key of ['ag_spec', 'cx_code']) {
    const im = document.createElement('img');
    im.src = AVATARS[key];
    im.alt = '';
    cast.append(im);
  }
  box.append(cast);
  box.append(el('p', {}, '在聊天里说“让 Codex 做……”就开始'));
  const btn = el('button', { class: 'primary', type: 'button' }, '看示例');
  btn.addEventListener('click', toggleDemoMode);
  box.append(btn);
  return box;
}

// --- Incremental DOM Patcher (preserves open <details> & scroll position) ---
function keepOpenState(oldNode, newNode) {
  const next = newNode.querySelectorAll('details');
  oldNode.querySelectorAll('details').forEach((d, i) => {
    if (next[i]) next[i].open = d.open;
  });
}

function patchTimeline(items) {
  let cursor = els.feed.firstChild;
  const alive = new Set();
  for (const { key, sig, build } of items) {
    let hit = blockCache.get(key);
    if (!hit || hit.sig !== sig) {
      const node = build(!hit);
      if (hit) {
        keepOpenState(hit.node, node);
        if (cursor === hit.node) cursor = node;
        hit.node.replaceWith(node);
      }
      hit = { sig, node };
      blockCache.set(key, hit);
    }
    alive.add(key);
    if (hit.node === cursor) cursor = cursor.nextSibling;
    else els.feed.insertBefore(hit.node, cursor);
  }
  while (cursor) {
    const next = cursor.nextSibling;
    cursor.remove();
    cursor = next;
  }
  for (const key of blockCache.keys()) {
    if (!alive.has(key)) blockCache.delete(key);
  }
}

function matchesFilter(ev) {
  if (activeFilter === 'all') return true;
  if (activeFilter === 'talk') {
    return ['spec', 'feedback', 'message', 'report', 'note'].includes(ev.kind) || ev.speaker === 'user';
  }
  if (activeFilter === 'work') return ACTION_KINDS.has(ev.kind);
  if (activeFilter === 'review') return ['diff_check', 'test_run', 'verdict', 'error'].includes(ev.kind);
  return true;
}

function nearBottom() {
  return els.timeline.scrollHeight - els.timeline.scrollTop - els.timeline.clientHeight < 72;
}

function scrollToBottom() {
  els.timeline.scrollTop = els.timeline.scrollHeight;
  els.jumpBtn.classList.remove('show');
}

function renderTimeline({ forceScroll = false } = {}) {
  const stick = forceScroll || nearBottom();
  const visible = events.filter(matchesFilter);

  if (!activeJobId && !demoMode) {
    patchTimeline([{ key: 'empty', sig: 'empty', build: () => buildEmptyState() }]);
    return;
  }
  if (!visible.length) {
    patchTimeline([{ key: 'empty-filter', sig: activeFilter, build: () => el('div', { class: 'empty' }, '当前筛选条件下暂无内容。') }]);
    return;
  }

  const items = [];
  const currentRound = Number(activeMeta?.round) || 0;
  const isRun = RUNNING_STATUSES.has(activeMeta?.status || '');
  let curRound = null;
  let lastSpeaker = null;
  let actionBuf = null;

  const flushActions = () => {
    if (actionBuf && actionBuf.length) {
      const snapshot = actionBuf;
      items.push({
        key: `act:${snapshot[0].seq}`,
        sig: JSON.stringify(snapshot),
        build: () => buildActionGroup(snapshot),
      });
      lastSpeaker = null;
    }
    actionBuf = null;
  };

  for (const ev of visible) {
    const r = Number(ev.round) || 0;
    if (r > 0 && r !== curRound) {
      flushActions();
      curRound = r;
      lastSpeaker = null;
      const activeRound = isRun && r === currentRound;
      items.push({
        key: `round:${r}`,
        sig: `${r}:${activeRound}`,
        build: () => {
          const d = el('div', { class: 'round-divider' });
          d.append(el('span', {}, `第 ${r} 轮 · ${ROUND_TITLES[r] || '协作轮次'}`));
          if (activeRound) d.append(el('span', { class: 'round-state' }, '进行中'));
          return d;
        },
      });
    }
    if (activeFilter !== 'work' && ev.speaker === 'codex' && ACTION_KINDS.has(ev.kind)) {
      if (!actionBuf) actionBuf = [];
      actionBuf.push(ev);
      continue;
    }
    flushActions();

    if (ev.kind === 'status' && ev.speaker === 'system') {
      lastSpeaker = null;
      items.push({
        key: `sys:${ev.seq}`,
        sig: `${ev.seq}:${ev.title}`,
        build: () => {
          const n = el('div', { class: 'sys-note' });
          n.append(el('span', {}, ev.title || ''));
          return n;
        },
      });
      continue;
    }

    const spKey = `${ev.speaker}:${ev.kind === 'error' ? 'err' : ev.kind === 'verdict' ? 'verdict' : 'norm'}`;
    const compact = Boolean(lastSpeaker && lastSpeaker === spKey && ev.kind !== 'verdict' && ev.kind !== 'spec');
    lastSpeaker = spKey;
    const msgKey = `msg:${ev.upsert_key || ev.seq}`;
    items.push({
      key: msgKey,
      sig: JSON.stringify({ ev, compact }),
      build: (isNew) => buildMessageRow(ev, compact, isNew),
    });
  }
  flushActions();

  if (isRun && activeMeta && activeFilter !== 'review') {
    const snapMeta = { phase: activeMeta.phase || '', status: activeMeta.status };
    items.push({
      key: 'typing',
      sig: JSON.stringify(snapMeta),
      build: (isNew) => buildTypingRow(snapMeta, isNew),
    });
  }

  patchTimeline(items);
  if (stick) scrollToBottom();
  else els.jumpBtn.classList.add('show');
}

function ingestEvents(newItems) {
  if (!Array.isArray(newItems) || !newItems.length) return false;
  let changed = false;
  for (const ev of newItems) {
    const seq = Number(ev.seq) || 0;
    if (seq > lastSeq) lastSeq = seq;
    if (ev.upsert_key && upsertIndex.has(ev.upsert_key)) {
      events[upsertIndex.get(ev.upsert_key)] = ev;
      changed = true;
    } else {
      if (ev.upsert_key) upsertIndex.set(ev.upsert_key, events.length);
      events.push(ev);
      changed = true;
    }
  }
  return changed;
}

function clearFeedCache() {
  blockCache.clear();
  els.feed.replaceChildren();
}

function resetJobState(jobId, initialMeta = null, initialEvents = []) {
  activeJobId = jobId || '';
  activeMeta = initialMeta;
  events = [];
  upsertIndex = new Map();
  lastSeq = 0;
  clearFeedCache();
  if (initialEvents.length) ingestEvents(initialEvents);
  renderJobSelect();
  renderChrome();
  allowEnterAnim = false;
  renderTimeline({ forceScroll: true });
  allowEnterAnim = true;
  if (!demoMode) restartStreamOrPolling();
}

function toggleDemoMode() {
  closePopovers();
  demoMode = !demoMode;
  stopStreamOrPolling();
  if (demoMode) {
    els.composerRow.hidden = false;
    resetJobState(DEMO_META.job_id, { ...DEMO_META }, DEMO_EVENTS.map((e) => ({ ...e })));
    showToast('已进入示例预览');
  } else {
    els.composerRow.hidden = !canSendMessage;
    activeJobId = jobs[0]?.job_id || '';
    activeMeta = null;
    events = [];
    clearFeedCache();
    if (activeJobId) refreshJobsAndCurrent({ forceReload: true });
    else {
      renderJobSelect();
      renderChrome();
      renderTimeline({ forceScroll: true });
    }
  }
}

function stopStreamOrPolling() {
  if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
  if (sseSource) { sseSource.close(); sseSource = null; }
}

function scheduleNextPoll() {
  if (demoMode || isStandalone || !activeJobId) return;
  if (document.hidden) { pollTimer = setTimeout(scheduleNextPoll, 4000); return; }
  const st = activeMeta?.status || '';
  const delay = RUNNING_STATUSES.has(st) ? 1000 : TERMINAL_STATUSES.has(st) ? 0 : 4000;
  if (delay === 0) return;
  pollTimer = setTimeout(async () => {
    try {
      const data = await apiPoll(activeJobId, lastSeq);
      activeMeta = data.meta || activeMeta;
      const changed = ingestEvents(data.events || []);
      renderChrome();
      if (changed) renderTimeline();
    } catch { /* retry next tick */ }
    scheduleNextPoll();
  }, delay);
}

function restartStreamOrPolling() {
  stopStreamOrPolling();
  if (demoMode || !activeJobId) return;
  if (isStandalone && typeof EventSource !== 'undefined') {
    sseSource = new EventSource(`/api/stream?job_id=${encodeURIComponent(activeJobId)}&after_seq=${lastSeq}`);
    sseSource.onmessage = (msg) => {
      try {
        const data = JSON.parse(msg.data);
        activeMeta = data.meta || activeMeta;
        const changed = ingestEvents(data.events || []);
        renderChrome();
        if (changed) renderTimeline();
      } catch { /* ignore */ }
    };
    return;
  }
  scheduleNextPoll();
}

async function refreshJobsAndCurrent({ forceReload = false } = {}) {
  if (demoMode) return;
  try {
    const res = await apiListJobs();
    jobs = res.jobs || [];
    if (!activeJobId && jobs.length) {
      activeJobId = jobs[0].job_id;
      forceReload = true;
    }
    renderJobSelect();
    if (activeJobId) {
      const data = await apiPoll(activeJobId, forceReload ? 0 : lastSeq);
      if (forceReload) {
        events = [];
        upsertIndex = new Map();
        lastSeq = 0;
        clearFeedCache();
        allowEnterAnim = false;
      }
      activeMeta = data.meta || activeMeta;
      const changed = ingestEvents(data.events || []);
      renderChrome();
      if (changed || forceReload) renderTimeline({ forceScroll: forceReload });
      allowEnterAnim = true;
      restartStreamOrPolling();
    } else {
      renderChrome();
      renderTimeline({ forceScroll: true });
    }
  } catch (err) {
    showToast(err.message || '刷新失败');
  }
}

// --- Structured Diff Parser & Drawer ---
function parseUnifiedDiff(diffText) {
  const files = [];
  let cur = null;
  let oldLn = 0;
  let newLn = 0;
  for (const ln of (diffText || '').split(/\r?\n/)) {
    if (ln.startsWith('diff --git ')) {
      const m = ln.match(/^diff --git a\/(.+?) b\/(.+)$/);
      cur = { name: m ? m[2] : ln.slice(11), adds: 0, dels: 0, rows: [] };
      files.push(cur);
      continue;
    }
    if (!cur) {
      if (!ln.trim()) continue;
      cur = { name: 'changes.patch', adds: 0, dels: 0, rows: [] };
      files.push(cur);
    }
    if (ln.startsWith('--- ') || ln.startsWith('+++ ') || ln.startsWith('index ') || ln.startsWith('new file mode ')) {
      continue;
    }
    const hunk = ln.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (hunk) {
      oldLn = Number(hunk[1]);
      newLn = Number(hunk[2]);
      cur.rows.push({ type: 'hunk', oldN: '', newN: '', sig: '', code: ln });
      continue;
    }
    if (ln.startsWith('+')) {
      cur.adds += 1;
      cur.rows.push({ type: 'add', oldN: '', newN: String(newLn++), sig: '+', code: ln.slice(1) });
    } else if (ln.startsWith('-')) {
      cur.dels += 1;
      cur.rows.push({ type: 'del', oldN: String(oldLn++), newN: '', sig: '-', code: ln.slice(1) });
    } else if (ln.startsWith(' ') || ln === '') {
      const code = ln.startsWith(' ') ? ln.slice(1) : '';
      cur.rows.push({ type: 'ctx', oldN: oldLn ? String(oldLn++) : '', newN: newLn ? String(newLn++) : '', sig: ' ', code });
    }
  }
  return files;
}

async function openDiffDrawer() {
  closePopovers();
  if (!activeJobId && !demoMode) {
    showToast('暂无任务可查看');
    return;
  }
  els.diffDrawer.hidden = false;
  els.diffBody.replaceChildren(el('div', { class: 'empty' }, '正在读取最新 Diff…'));
  try {
    const res = await apiGetDiff(activeJobId);
    const pack = res.pack || {};
    const parsed = parseUnifiedDiff(res.diff_text || '');
    els.diffMeta.textContent = `${pack.changed_files?.length || parsed.length} 个文件 · ${pack.diff_bytes || 0} B${res.truncated ? ' (截断)' : ''}`;

    const frag = document.createDocumentFragment();
    const summary = el('div', { class: 'diff-summary' });
    summary.append(
      el(
        'div',
        { class: 'diff-summary-meta' },
        `${pack.effective_cwd || '—'}${pack.worktree ? ` (${pack.worktree_branch || 'worktree'})` : ''}`
      )
    );
    if (parsed.length) {
      const nav = el('div', { class: 'diff-file-nav' });
      parsed.forEach((f, idx) => {
        const pill = el('button', { type: 'button', class: 'diff-file-pill' }, f.name);
        pill.addEventListener('click', () => {
          const target = byId(`diff-file-${idx}`);
          if (target) {
            target.open = true;
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        });
        nav.append(pill);
      });
      summary.append(nav);
    }
    frag.append(summary);

    if (!parsed.length) {
      frag.append(el('div', { class: 'empty' }, '暂无代码差异。'));
    } else {
      parsed.forEach((f, idx) => {
        const det = el('details', { class: 'diff-file', id: `diff-file-${idx}` });
        det.open = true;
        const sum = el('summary');
        sum.append(el('span', {}, f.name));
        const stat = el('span', { class: 'diff-file-stat' });
        if (f.adds) stat.append(el('span', { class: 'add' }, `+${f.adds}`));
        if (f.dels) stat.append(el('span', { class: 'del' }, `-${f.dels}`));
        sum.append(stat);
        det.append(sum);

        const scroll = el('div', { class: 'diff-scroll' });
        const linesBox = el('div', { class: 'diff-lines' });
        for (const r of f.rows) {
          const row = el('div', { class: `diff-row ${r.type}` });
          row.append(el('span', { class: 'diff-ln' }, r.oldN));
          row.append(el('span', { class: 'diff-ln' }, r.newN));
          row.append(el('span', { class: 'diff-sig' }, r.sig));
          row.append(el('span', { class: 'diff-code' }, r.code || ' '));
          linesBox.append(row);
        }
        scroll.append(linesBox);
        det.append(scroll);
        frag.append(det);
      });
    }
    els.diffBody.replaceChildren(frag);
  } catch (err) {
    els.diffBody.replaceChildren(el('div', { class: 'empty' }, `读取失败：${err.message}`));
  }
}

async function handleCancelClick() {
  if (!activeJobId) return;
  const now = Date.now();
  if (now > cancelArmedUntil) {
    cancelArmedUntil = now + 4000;
    els.cancelBtn.classList.remove('armed');
    void els.cancelBtn.offsetWidth; // restart 4s countdown bar cleanly
    els.cancelBtn.classList.add('armed');
    els.cancelBtn.textContent = '确认急停';
    setTimeout(() => {
      if (Date.now() >= cancelArmedUntil) {
        els.cancelBtn.classList.remove('armed');
        els.cancelBtn.textContent = '急停';
      }
    }, 4100);
    return;
  }
  cancelArmedUntil = 0;
  els.cancelBtn.classList.remove('armed');
  els.cancelBtn.disabled = true;
  try {
    const res = await apiCancel(activeJobId);
    showToast(res.ok ? (res.message || '已发送急停指令') : res.message || '急停失败');
    if (!demoMode) await refreshJobsAndCurrent({ forceReload: false });
  } catch (err) {
    showToast(err.message || '急停失败');
  } finally {
    els.cancelBtn.disabled = false;
    els.cancelBtn.textContent = '急停';
  }
}

async function handleSendSteer() {
  const text = els.steerInput.value.trim();
  if (!text) return;
  if (demoMode) {
    const nextSeq = lastSeq + 1;
    lastSeq = nextSeq;
    events.push({
      seq: nextSeq,
      ts: new Date().toISOString(),
      round: activeMeta?.round || 2,
      speaker: 'user',
      kind: 'note',
      title: '补充要求',
      body: text,
    });
    els.steerInput.value = '';
    renderTimeline({ forceScroll: true });
    return;
  }
  if (!canSendMessage || !mcpApp) return;
  const msg = activeJobId ? `[Codex 指挥台插话 | job_id=${activeJobId}] ${text}` : text;
  els.sendBtn.disabled = true;
  try {
    await mcpApp.sendMessage({ role: 'user', content: [{ type: 'text', text: msg }] });
    els.steerInput.value = '';
    showToast('已发给哈基米处理');
  } catch (err) {
    showToast(`发送失败：${err.message}`);
  } finally {
    els.sendBtn.disabled = false;
  }
}

// --- Popovers & Global Wiring ---
function closePopovers() {
  els.moreMenu.hidden = true;
  els.moreBtn.setAttribute('aria-expanded', 'false');
  els.prefsPopover.hidden = true;
  els.prefsBtn.setAttribute('aria-expanded', 'false');
}

els.moreBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const willOpen = els.moreMenu.hidden;
  closePopovers();
  els.moreMenu.hidden = !willOpen;
  els.moreBtn.setAttribute('aria-expanded', String(willOpen));
});

els.prefsBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const willOpen = els.prefsPopover.hidden;
  closePopovers();
  els.prefsPopover.hidden = !willOpen;
  els.prefsBtn.setAttribute('aria-expanded', String(willOpen));
});

document.addEventListener('click', (e) => {
  if (!els.moreMenu.hidden && !els.moreMenu.contains(e.target) && e.target !== els.moreBtn) {
    els.moreMenu.hidden = true;
    els.moreBtn.setAttribute('aria-expanded', 'false');
  }
  if (!els.prefsPopover.hidden && !els.prefsPopover.contains(e.target) && !els.prefsBtn.contains(e.target)) {
    els.prefsPopover.hidden = true;
    els.prefsBtn.setAttribute('aria-expanded', 'false');
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closePopovers();
    if (!els.diffDrawer.hidden) els.diffDrawer.hidden = true;
  }
});

els.jobSelect.addEventListener('change', async () => {
  const next = els.jobSelect.value;
  if (!next || demoMode) return;
  activeJobId = next;
  await refreshJobsAndCurrent({ forceReload: true });
});

els.filterSelect.addEventListener('change', () => {
  activeFilter = els.filterSelect.value || 'all';
  clearFeedCache();
  allowEnterAnim = false;
  renderTimeline({ forceScroll: true });
  allowEnterAnim = true;
});

els.demoBtn.addEventListener('click', toggleDemoMode);
els.themeBtn.addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme') || 'light';
  const next = cur === 'dark' ? 'light' : 'dark';
  themeOverride = next;
  applyTheme(next);
  closePopovers();
});
els.refreshBtn.addEventListener('click', () => {
  closePopovers();
  refreshJobsAndCurrent({ forceReload: false });
  loadPrefs();
});
els.detailThread.addEventListener('click', async () => {
  const tid = els.detailThread.dataset.full || '';
  if (!tid) return;
  try {
    await navigator.clipboard.writeText(tid);
    showToast('已复制会话 ID');
  } catch {
    showToast(tid);
  }
});
els.diffBtn.addEventListener('click', openDiffDrawer);
els.diffRefreshBtn.addEventListener('click', openDiffDrawer);
els.diffCloseBtn.addEventListener('click', () => { els.diffDrawer.hidden = true; });
els.cancelBtn.addEventListener('click', handleCancelClick);
els.jumpBtn.addEventListener('click', scrollToBottom);
els.timeline.addEventListener('scroll', () => { if (nearBottom()) els.jumpBtn.classList.remove('show'); });
els.sendBtn.addEventListener('click', handleSendSteer);
els.steerInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    handleSendSteer();
  }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && activeJobId && !isStandalone && !demoMode) restartStreamOrPolling();
});

function startJobListWatcher() {
  clearInterval(listTimer);
  listTimer = setInterval(async () => {
    if (document.hidden || demoMode) return;
    try {
      const res = await apiListJobs();
      const nextJobs = res.jobs || [];
      const had = activeJobId;
      jobs = nextJobs;
      renderJobSelect();
      if (!had && jobs.length) {
        activeJobId = jobs[0].job_id;
        await refreshJobsAndCurrent({ forceReload: true });
      }
    } catch { /* ignore */ }
  }, 5000);
}

async function boot() {
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(prefersDark ? 'dark' : 'light');

  if (isStandalone) {
    els.composerRow.hidden = false;
    await Promise.all([loadPrefs(), refreshJobsAndCurrent({ forceReload: true })]);
    if (!activeJobId) toggleDemoMode();
    startJobListWatcher();
    return;
  }

  mcpApp = new App({ name: 'Codex 指挥台', version: '2.0.0' }, {});
  mcpApp.ontoolinput = () => {};
  mcpApp.ontoolresult = (result) => {
    const sc = result?.structuredContent;
    if (!sc) return;
    if (sc.prefs_info) {
      prefsInfo = sc.prefs_info;
      renderPrefsControls();
    }
    if (Array.isArray(sc.jobs)) jobs = sc.jobs;
    demoMode = false;
    els.composerRow.hidden = !canSendMessage;
    if (sc.active_job_id) resetJobState(sc.active_job_id, sc.meta || null, sc.events || []);
    else {
      renderJobSelect();
      renderChrome();
      renderTimeline({ forceScroll: true });
    }
  };
  mcpApp.onhostcontextchanged = (ctx) => {
    if (!themeOverride && ctx?.theme) applyTheme(ctx.theme);
  };

  await mcpApp.connect();
  const ctx = mcpApp.getHostContext();
  if (ctx?.theme) applyTheme(ctx.theme);
  const caps = mcpApp.getHostCapabilities();
  canSendMessage = Boolean(caps?.message);
  els.composerRow.hidden = !canSendMessage;

  if (!prefsInfo) await loadPrefs();
  if (!activeJobId) await refreshJobsAndCurrent({ forceReload: true });
  startJobListWatcher();
}

boot().catch((err) => showToast(`初始化失败：${err.message || err}`));
