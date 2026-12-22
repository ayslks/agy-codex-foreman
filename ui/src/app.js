import {
  App,
  applyDocumentTheme,
} from '@modelcontextprotocol/ext-apps';
import AVATARS from './avatars.json';

const USER_SVG = `<svg viewBox="0 0 40 40" width="40" height="40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect width="40" height="40" fill="currentColor" opacity="0.05"/>
  <circle cx="20" cy="15.2" r="6.1" stroke="currentColor" stroke-width="1.8" fill="currentColor" fill-opacity="0.14"/>
  <path d="M9.5 33.5c1.8-6 6-9 10.5-9s8.7 3 10.5 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="currentColor" fill-opacity="0.09"/>
</svg>`;

const byId = (id) => document.getElementById(id);
const els = {
  brandDot: byId('brandDot'),
  jobSelect: byId('jobSelect'),
  statusBadge: byId('statusBadge'),
  timerText: byId('timerText'),
  demoBtn: byId('demoBtn'),
  themeBtn: byId('themeBtn'),
  refreshBtn: byId('refreshBtn'),
  diffBtn: byId('diffBtn'),
  cancelBtn: byId('cancelBtn'),
  modelTrigger: byId('modelTrigger'),
  modelTriggerText: byId('modelTriggerText'),
  modelGrid: byId('modelGrid'),
  effortGroup: byId('effortGroup'),
  prefsScopeHint: byId('prefsScopeHint'),
  roundTag: byId('roundTag'),
  modelTag: byId('modelTag'),
  sandboxTag: byId('sandboxTag'),
  tokenTag: byId('tokenTag'),
  threadTag: byId('threadTag'),
  progressTrack: byId('progressTrack'),
  timeline: byId('timeline'),
  jumpBtn: byId('jumpBtn'),
  composer: byId('composer'),
  steerInput: byId('steerInput'),
  sendBtn: byId('sendBtn'),
  diffDrawer: byId('diffDrawer'),
  diffMeta: byId('diffMeta'),
  diffBody: byId('diffBody'),
  diffRefreshBtn: byId('diffRefreshBtn'),
  diffCloseBtn: byId('diffCloseBtn'),
  toast: byId('toast'),
};

const STATUS_LABELS = {
  starting: '启动中',
  running: '执行中',
  awaiting_review: '待验收',
  reworking: '返修中',
  passed: '已通过',
  needs_user: '待拍板',
  failed: '异常退出',
  cancelled: '已急停',
  timeout: '已超时',
};

const ROUND_TITLES = {
  1: '施工与自测',
  2: '定向返修',
  3: '终轮收敛',
};

const ROLE_LABELS = {
  antigravity: '哈基米 · Antigravity',
  codex: '小龙娘 · Codex',
  verifier: '哈基米 · 验收',
  user: '你',
  system: '系统',
};

const RUNNING_STATUSES = new Set(['running', 'starting', 'reworking']);
const TERMINAL_STATUSES = new Set(['passed', 'failed', 'cancelled', 'timeout']);
const ACTION_KINDS = new Set(['command', 'file_change', 'reasoning']);

const isStandalone =
  typeof window !== 'undefined' &&
  window.parent === window &&
  window.location.protocol.startsWith('http');

const EFFORT_HINTS = {
  '': '继承 config.toml 默认',
  minimal: '极速最少思考',
  low: '轻度思考 · 最快省额度',
  medium: '均衡思考 · 常规任务',
  high: '深度思考 · 复杂逻辑',
  xhigh: '极深思考 · 疑难排错',
  max: '极限思考 · 重构与架构',
  ultra: '超深思考 · 最高推理预算',
  persistent: '持久推理 · 超长链路任务',
};

const HEAVY_EFFORTS = new Set(['max', 'ultra', 'persistent']);

let mcpApp = null;
let canSendMessage = false;
let demoMode = false;
let jobs = [];
let activeJobId = '';
let activeMeta = null;
let prefsInfo = null;
let modelGridOpen = false;
let savingPrefs = false;
let events = [];
let upsertIndex = new Map();
let seenEventKeys = new Set();
let openGroupKeys = new Set();
let lastSeq = 0;
let activeFilter = 'all';
let pollTimer = null;
let listTimer = null;
let sseSource = null;
let cancelArmedUntil = 0;
let toastTimer = null;
let themeOverride = null;

// Pure in-memory demo showcase (never persisted to disk)
const DEMO_META = {
  job_id: 'demo-paginate-boundary',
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
  thread_id: '00000000-0000-4000-8000-000000000001',
  usage: { input_tokens: 6840, output_tokens: 1580 },
  elapsed_sec: 102,
};

const DEMO_EVENTS = [
  { seq: 1, ts: '2026-12-23T01:15:02+08:00', round: 1, speaker: 'antigravity', kind: 'spec', title: '施工单 #1：修复 paginate() 边界行为', body: '目标：完善 src/pagination.py 的页码边界处理并补全 unittest。\n禁改范围：api/auth.py、配置与依赖清单。\n自测要求：运行 pytest -q 并确保全部通过。' },
  { seq: 2, ts: '2026-12-23T01:15:03+08:00', round: 1, speaker: 'system', kind: 'status', title: 'Codex 会话已建立 · 00000000' },
  { seq: 3, ts: '2026-12-23T01:15:08+08:00', round: 1, speaker: 'codex', kind: 'reasoning', title: 'Codex 思考摘要', body: '先检查 src/pagination.py 当前实现和对应单测，确认 page_size <= 0 与 page < 1 的契约。' },
  { seq: 4, ts: '2026-12-23T01:15:18+08:00', round: 1, speaker: 'codex', kind: 'command', title: '命令：pytest -q (exit 1)', body: '$ pytest -q\n\nFAILED tests/test_pagination.py::test_zero_page\nValueError: page must be >= 1', meta: { exit_code: 1, status: 'completed' } },
  { seq: 5, ts: '2026-12-23T01:15:31+08:00', round: 1, speaker: 'codex', kind: 'file_change', title: '文件变更（1 个）：pagination.py', body: '[update] src/pagination.py', meta: { status: 'completed' } },
  { seq: 6, ts: '2026-12-23T01:15:49+08:00', round: 1, speaker: 'codex', kind: 'report', title: '回执报告 (completed)', body: '状态：completed\n摘要：已修改 src/pagination.py 处理 page=0 与 page_size<=0。\n改动文件：\n- src/pagination.py\n自测命令：\n- pytest -q (exit 0): 全部通过' },
  { seq: 7, ts: '2026-12-23T01:15:52+08:00', round: 1, speaker: 'verifier', kind: 'diff_check', title: 'Diff 核查通过，无越界改动', body: '仅修改 src/pagination.py (+12 / -4)，未触碰 api/auth.py。' },
  { seq: 8, ts: '2026-12-23T01:15:54+08:00', round: 1, speaker: 'verifier', kind: 'verdict', title: '打回返修 → 第 2 轮', body: '独立实跑边界用例发现 page=-2 仍抛出 ValueError，请统一按 page < 1 返回空列表 []。' },
  { seq: 9, ts: '2026-12-23T01:15:55+08:00', round: 2, speaker: 'antigravity', kind: 'feedback', title: '返修指令 #2', body: '请把 page == 0 判断放宽为 page < 1 返回 []，并在 tests/test_pagination.py 中补齐负数页码测试。' },
  { seq: 10, ts: '2026-12-23T01:16:00+08:00', round: 2, speaker: 'user', kind: 'note', title: '补充要求', body: '顺便给 paginate() 加上简短 docstring 说明返回值语义。' },
  { seq: 11, ts: '2026-12-23T01:16:08+08:00', round: 2, speaker: 'codex', kind: 'file_change', title: '文件变更（2 个）：pagination.py, test_pagination.py', body: '[update] src/pagination.py\n[update] tests/test_pagination.py', meta: { status: 'completed' } },
  { seq: 12, ts: '2026-12-23T01:16:15+08:00', round: 2, speaker: 'codex', kind: 'command', title: '命令执行中：python -m unittest test_pagination.py', body: '$ python -m unittest test_pagination.py\n...', meta: { status: 'in_progress' } },
  { seq: 13, ts: '2026-12-23T01:16:28+08:00', round: 2, speaker: 'verifier', kind: 'verdict', title: '验收通过（演示）', body: '独立实跑 unittest 全部绿灯，docstring 已补齐且无越界修改。' },
];

const DEMO_DIFF = {
  pack: {
    effective_cwd: '~/worktrees/demo/pagination-app',
    worktree: true,
    worktree_branch: 'detached@4e9a1c2',
    changed_files: ['src/pagination.py', 'tests/test_pagination.py'],
    diff_bytes: 428,
    diff_stat: ' src/pagination.py        | 8 ++++++--\n tests/test_pagination.py | 6 ++++++\n 2 files changed, 12 insertions(+), 2 deletions(-)',
  },
  diff_text: [
    'diff --git a/src/pagination.py b/src/pagination.py',
    '@@ -3,6 +3,10 @@ def paginate(items: list, page: int, page_size: int) -> list:',
    '+    """Return slice for 1-based page; return [] when page < 1."""',
    '     if page_size <= 0:',
    '         raise ValueError("page_size must be positive")',
    '-    if page == 0:',
    '-        raise ValueError("page must be >= 1")',
    '+    if page < 1:',
    '+        return []',
    '     start = (page - 1) * page_size',
    '     return items[start : start + page_size]',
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
  if (!usage) return '0 TOK';
  const total = (Number(usage.input_tokens) || 0) + (Number(usage.output_tokens) || 0);
  if (total >= 1000) return `${(total / 1000).toFixed(1)}k TOK`;
  return `${total} TOK`;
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
  if (!themeOverride && mcpApp) applyDocumentTheme(t);
}

// Dynamic expression avatar & role pigment per event
function pickVisual(ev) {
  const sp = ev.speaker || 'system';
  const kind = ev.kind || 'note';
  const txt = `${ev.title || ''} ${ev.body || ''}`.toLowerCase();

  if (kind === 'error') {
    return { roleCls: 'role-error', avatarKey: 'cx_error', tag: 'ERROR', tagCls: 'verdict-reject', align: 'left' };
  }
  if (sp === 'user') {
    return { roleCls: 'role-user', avatarKey: '__user__', tag: 'USER', tagCls: '', align: 'left' };
  }
  if (sp === 'antigravity') {
    return {
      roleCls: 'role-antigravity',
      avatarKey: 'ag_spec',
      tag: kind === 'spec' ? 'SPEC' : kind === 'feedback' ? 'FEEDBACK' : 'NOTE',
      tagCls: '',
      align: 'left',
    };
  }
  if (sp === 'verifier') {
    if (kind === 'verdict') {
      const isPass = /通过|approved|passed|已完成验收/.test(txt) && !/打回|未通过|失败|reject/.test(txt);
      const isReject = /打回|未通过|返修|reject|fail|缺陷/.test(txt);
      if (isPass) return { roleCls: 'role-pass', avatarKey: 'ag_pass', tag: 'PASSED', tagCls: 'verdict-pass', align: 'left' };
      if (isReject) return { roleCls: 'role-verifier', avatarKey: 'ag_reject', tag: 'REWORK', tagCls: 'verdict-reject', align: 'left' };
    }
    return {
      roleCls: 'role-verifier',
      avatarKey: 'ag_review',
      tag: kind === 'diff_check' ? 'DIFF CHECK' : kind === 'test_run' ? 'TEST RUN' : 'REVIEW',
      tagCls: '',
      align: 'left',
    };
  }
  if (kind === 'report') {
    return { roleCls: 'role-codex', avatarKey: 'cx_report', tag: 'REPORT', tagCls: 'report', align: 'right' };
  }
  if (kind === 'reasoning') {
    return { roleCls: 'role-codex', avatarKey: 'cx_think', tag: 'THINK', tagCls: '', align: 'right' };
  }
  return { roleCls: 'role-codex', avatarKey: 'cx_code', tag: kind === 'message' ? 'REPLY' : kind.toUpperCase(), tagCls: '', align: 'right' };
}

function makeAvatar(key, roleCls) {
  const box = el('div', { class: `avatar ${roleCls}` });
  if (key === '__user__') {
    box.innerHTML = USER_SVG;
    return box;
  }
  const src = AVATARS[key] || AVATARS.ag_spec;
  const img = document.createElement('img');
  img.src = src;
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
    renderMeta();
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

// --- Model & Reasoning Effort Option Buttons ---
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

  // Model trigger button label
  if (!selModel) {
    const defRec = models.find((m) => m.slug === defModel);
    els.modelTriggerText.textContent = `默认 (${defRec?.display_name || defModel})`;
  } else {
    const curRec = models.find((m) => m.slug === selModel);
    els.modelTriggerText.textContent = curRec?.display_name || selModel;
  }
  els.modelTrigger.classList.toggle('open', modelGridOpen);
  els.modelTrigger.setAttribute('aria-expanded', String(modelGridOpen));
  els.modelGrid.hidden = !modelGridOpen;

  // Model option buttons grid
  els.modelGrid.replaceChildren();
  const defBtn = el(
    'button',
    {
      type: 'button',
      class: `opt-btn model-opt${!selModel ? ' active' : ''}`,
      title: `继承 ~/.codex/config.toml 默认模型 (${defModel})`,
      disabled: savingPrefs,
    },
    '默认'
  );
  defBtn.append(el('span', { class: 'sub' }, defModel));
  defBtn.addEventListener('click', () => updatePrefSelection({ model: '' }, true));
  els.modelGrid.append(defBtn);

  for (const m of models) {
    const isAct = selModel === m.slug;
    const b = el(
      'button',
      {
        type: 'button',
        class: `opt-btn model-opt${isAct ? ' active' : ''}`,
        title: `${m.display_name} (${m.slug})\n支持思考强度：${(m.efforts || []).join(' / ')}`,
        disabled: savingPrefs,
      },
      m.display_name || m.slug
    );
    b.addEventListener('click', () => updatePrefSelection({ model: m.slug }, true));
    els.modelGrid.append(b);
  }

  // Reasoning effort option buttons (dynamically adapted to active model)
  const supported = activeModel?.efforts?.length
    ? activeModel.efforts
    : ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
  els.effortGroup.replaceChildren();

  const effortItems = [
    { value: '', label: defEffort ? `默认(${defEffort})` : '默认' },
    ...supported.map((lv) => ({ value: lv, label: lv })),
  ];
  for (const item of effortItems) {
    const isAct = selEffort === item.value;
    const isHeavy = HEAVY_EFFORTS.has(item.value);
    const btn = el(
      'button',
      {
        type: 'button',
        role: 'radio',
        'aria-checked': String(isAct),
        class: `opt-btn${isAct ? ' active' : ''}${isHeavy ? ' effort-heavy' : ''}`,
        title: EFFORT_HINTS[item.value] || item.value,
        disabled: savingPrefs,
      },
      item.label
    );
    btn.addEventListener('click', () => updatePrefSelection({ reasoning_effort: item.value }, false));
    els.effortGroup.append(btn);
  }

  els.prefsScopeHint.textContent = selModel || selEffort ? '已自定义 · 下次派单生效' : '沿用本机默认';
}

async function updatePrefSelection(patch, closeGrid) {
  if (savingPrefs) return;
  savingPrefs = true;
  renderPrefsControls();
  try {
    const updated = await apiSetPrefs(patch);
    prefsInfo = updated;
    if (closeGrid) modelGridOpen = false;
    if (demoMode && activeMeta) {
      activeMeta = {
        ...activeMeta,
        model: updated.effective?.model || activeMeta.model,
        reasoning_effort: updated.effective?.reasoning_effort || '',
      };
      renderMeta();
    }
    const effM = updated.effective?.model || '默认';
    const effE = updated.effective?.reasoning_effort || '默认';
    showToast(`已设为 ${effM} · ${effE}（下次派单/返修生效）`);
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
  } catch {
    // keep bar gracefully silent if prefs endpoint unavailable
  }
}

// --- Filtering & Grouping ---
function matchesFilter(ev) {
  if (activeFilter === 'all') return true;
  if (activeFilter === 'talk') {
    return ['spec', 'feedback', 'message', 'report', 'note'].includes(ev.kind) || ev.speaker === 'user';
  }
  if (activeFilter === 'work') return ACTION_KINDS.has(ev.kind);
  if (activeFilter === 'review') return ['diff_check', 'test_run', 'verdict', 'error'].includes(ev.kind);
  return true;
}

function buildRenderBlocks(visible) {
  const blocks = [];
  let currentRound = null;
  let actionBuf = null;
  const flushActions = () => {
    if (actionBuf && actionBuf.length) {
      blocks.push({ type: 'actions', round: actionBuf[0].round || 0, items: actionBuf });
    }
    actionBuf = null;
  };
  for (const ev of visible) {
    const r = Number(ev.round) || 0;
    if (r > 0 && r !== currentRound) {
      flushActions();
      currentRound = r;
      blocks.push({ type: 'round', round: r });
    }
    if (activeFilter !== 'work' && ev.speaker === 'codex' && ACTION_KINDS.has(ev.kind)) {
      if (!actionBuf) actionBuf = [];
      actionBuf.push(ev);
      continue;
    }
    flushActions();
    blocks.push({ type: ev.kind === 'status' && ev.speaker === 'system' ? 'sys' : 'msg', ev });
  }
  flushActions();
  return blocks;
}

// --- Renderers ---
function renderJobSelect() {
  els.jobSelect.replaceChildren();
  if (demoMode) {
    els.jobSelect.append(el('option', { value: DEMO_META.job_id, selected: true }, '[演示] fix-pagination'));
    return;
  }
  if (!jobs.length) {
    els.jobSelect.append(el('option', { value: '' }, '暂无任务'));
    return;
  }
  for (const j of jobs) {
    const label = `[${STATUS_LABELS[j.status] || j.status}] ${j.job_id}`;
    els.jobSelect.append(el('option', { value: j.job_id, selected: j.job_id === activeJobId }, label));
  }
}

function renderMeta() {
  const m = activeMeta;
  els.demoBtn.textContent = demoMode ? '退出演示' : '示例';
  if (!m) {
    els.brandDot.className = 'brand-dot';
    els.statusBadge.className = 'status-pill';
    els.statusBadge.textContent = '空闲';
    els.timerText.textContent = '00:00';
    els.roundTag.textContent = 'ROUND —';
    els.modelTag.textContent = 'MODEL —';
    els.sandboxTag.textContent = 'SANDBOX —';
    els.tokenTag.textContent = '0 TOK';
    els.threadTag.hidden = true;
    els.cancelBtn.hidden = true;
    els.progressTrack.classList.remove('active');
    return;
  }
  const st = m.status || 'unknown';
  const isRun = RUNNING_STATUSES.has(st);
  els.brandDot.className = isRun ? 'brand-dot live' : 'brand-dot';
  els.statusBadge.className = `status-pill ${demoMode ? 'demo' : st}`;
  els.statusBadge.textContent = demoMode ? `演示 · ${STATUS_LABELS[st] || st}` : (STATUS_LABELS[st] || st);
  els.timerText.textContent = fmtDuration(m.elapsed_sec);
  els.roundTag.textContent = `ROUND ${String(m.round || 1).padStart(2, '0')} / ${String(m.max_rounds || 3).padStart(2, '0')}`;
  els.modelTag.textContent = `MODEL ${m.model || 'default'}${m.reasoning_effort ? ' · ' + m.reasoning_effort : ''}`;
  els.sandboxTag.textContent = `${m.sandbox || 'workspace-write'}${m.worktree ? ' · WT' : ''}`;
  els.tokenTag.textContent = fmtTokens(m.usage);
  if (m.thread_id) {
    els.threadTag.hidden = false;
    els.threadTag.textContent = `TID ${m.thread_id.slice(0, 8)}…`;
    els.threadTag.dataset.full = m.thread_id;
  } else {
    els.threadTag.hidden = true;
  }
  els.progressTrack.classList.toggle('active', isRun);
  els.cancelBtn.hidden = !isRun;
  if (!isRun) {
    cancelArmedUntil = 0;
    els.cancelBtn.classList.remove('armed');
    els.cancelBtn.textContent = '急停';
  }
}

function renderMessageRow(ev, isNew) {
  const v = pickVisual(ev);
  const row = el('article', {
    class: `msg-row ${v.roleCls} ${v.align === 'right' ? 'align-right' : ''}${isNew ? ' enter' : ''}`,
    'data-seq': ev.seq,
  });
  row.append(makeAvatar(v.avatarKey, v.roleCls));

  const col = el('div', { class: 'msg-col' });
  const meta = el('div', { class: 'msg-meta' });
  meta.append(el('span', { class: 'msg-role' }, ROLE_LABELS[ev.speaker] || ev.speaker));
  meta.append(el('span', { class: `kind-tag ${v.tagCls}` }, v.tag));
  meta.append(el('span', {}, fmtTime(ev.ts)));
  col.append(meta);

  const bubble = el('div', { class: 'bubble' });
  if (ev.title) bubble.append(el('div', { class: 'bubble-title' }, ev.title));
  const bodyText = (ev.body || '').trim();
  if (bodyText) {
    const isMono = ev.kind === 'command' || ev.kind === 'file_change' || ev.kind === 'diff_check';
    const shouldFold =
      (ev.kind === 'spec' && bodyText.length > 260) ||
      (ev.kind === 'command' && bodyText.length > 140) ||
      bodyText.length > 420;
    if (shouldFold) {
      const det = el('details', { class: 'fold' });
      det.append(el('summary', {}, `展开详情（${bodyText.length} 字）`));
      det.append(el('div', { class: `bubble-body${isMono ? ' mono' : ''}` }, bodyText));
      bubble.append(det);
    } else {
      bubble.append(el('div', { class: `bubble-body${isMono ? ' mono' : ''}` }, bodyText));
    }
  }
  col.append(bubble);
  row.append(col);
  return row;
}

function renderActionGroup(group) {
  const items = group.items;
  const gkey = `g:${items[0].seq}`;
  const cmds = items.filter((i) => i.kind === 'command').length;
  const files = items.filter((i) => i.kind === 'file_change').length;
  const thinks = items.filter((i) => i.kind === 'reasoning').length;
  const parts = [];
  if (cmds) parts.push(`${cmds} 命令`);
  if (files) parts.push(`${files} 文件`);
  if (thinks) parts.push(`${thinks} 思考`);
  const last = items[items.length - 1];
  const hasRunning = items.some((i) => i.meta?.status === 'in_progress');
  const hasFail = items.some((i) => typeof i.meta?.exit_code === 'number' && i.meta.exit_code !== 0);

  const det = el('details', { class: 'action-strip' });
  if (openGroupKeys.has(gkey) || hasFail) det.open = true;
  det.addEventListener('toggle', () => {
    if (det.open) openGroupKeys.add(gkey);
    else openGroupKeys.delete(gkey);
  });

  const sum = el('summary');
  sum.append(el('span', { class: 'action-count' }, parts.join(' · ') || `${items.length} 动作`));
  sum.append(el('span', { class: 'action-summary-tail' }, last.title || ''));
  if (hasRunning) sum.append(el('span', { class: 'act-exit run' }, '●'));
  else if (hasFail) sum.append(el('span', { class: 'act-exit fail' }, '有失败'));
  det.append(sum);

  const list = el('div', { class: 'action-list' });
  for (const it of items) {
    const itemEl = el('div', { class: 'action-item' });
    const head = el('div', { class: 'action-head' });
    const verbCls = it.kind === 'reasoning' ? 'think' : it.kind === 'file_change' ? 'edit' : '';
    const verbText = it.kind === 'reasoning' ? 'THINK' : it.kind === 'file_change' ? 'EDIT' : 'CMD';
    head.append(el('span', { class: `act-verb ${verbCls}` }, verbText));
    head.append(el('span', { class: 'act-title', title: it.title || '' }, (it.title || '').replace(/^命令(执行中)?：/, '')));
    const ec = it.meta?.exit_code;
    if (typeof ec === 'number') head.append(el('span', { class: `act-exit ${ec === 0 ? 'ok' : 'fail'}` }, `exit ${ec}`));
    else if (it.meta?.status === 'in_progress') head.append(el('span', { class: 'act-exit run' }, '运行中'));
    itemEl.append(head);

    const body = (it.body || '').trim();
    if (body) {
      const f = el('details', { class: 'fold' });
      f.append(el('summary', {}, '输出'));
      f.append(el('div', { class: 'bubble-body mono' }, body));
      itemEl.append(f);
    }
    list.append(itemEl);
  }
  det.append(list);

  const wrap = el('div', { class: 'action-strip-row' });
  wrap.append(det);
  return wrap;
}

function renderTypingRow() {
  const m = activeMeta;
  if (!m || !RUNNING_STATUSES.has(m.status)) return null;
  const isThink = /think|思考/i.test(m.phase || '');
  const row = el('div', { class: 'msg-row role-codex align-right enter' });
  row.append(makeAvatar(isThink ? 'cx_think' : 'cx_code', 'role-codex'));
  const col = el('div', { class: 'msg-col' });
  const meta = el('div', { class: 'msg-meta' });
  meta.append(el('span', { class: 'msg-role' }, ROLE_LABELS.codex));
  meta.append(el('span', { class: 'kind-tag' }, isThink ? 'THINKING' : 'WORKING'));
  col.append(meta);
  const bubble = el('div', { class: 'bubble' });
  const dots = el('div', { class: 'typing-dots' });
  dots.append(el('i'), el('i'), el('i'));
  if (m.phase && !['starting_codex', 'running', 'thinking'].includes(m.phase)) {
    dots.append(el('span', { class: 'mono-num', style: 'margin-left:6px' }, m.phase.slice(0, 64)));
  }
  bubble.append(dots);
  col.append(bubble);
  row.append(col);
  return row;
}

function renderEmptyState() {
  const box = el('div', { class: 'empty' });
  const cast = el('div', { class: 'empty-cast' });
  for (const key of ['ag_spec', 'cx_code']) {
    const im = document.createElement('img');
    im.src = AVATARS[key];
    im.alt = '';
    cast.append(im);
  }
  box.append(cast);
  box.append(el('h2', {}, '等待派单协作'));
  box.append(el('p', {}, '在聊天中说「让 Codex 做 …」后，哈基米与小龙娘的施工单、命令动作条、改动 Diff 与验收结论会在这里实时滚动。'));
  const btn = el('button', { class: 'primary' }, '预览示例对话');
  btn.addEventListener('click', toggleDemoMode);
  box.append(btn);
  return box;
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
  els.timeline.replaceChildren();

  if (!activeJobId && !demoMode) {
    els.timeline.append(renderEmptyState());
    return;
  }
  if (!visible.length) {
    els.timeline.append(el('div', { class: 'empty' }, '当前筛选条件下暂无事件。'));
    return;
  }

  const frag = document.createDocumentFragment();
  const blocks = buildRenderBlocks(visible);
  const currentRound = Number(activeMeta?.round) || 0;
  const isRun = RUNNING_STATUSES.has(activeMeta?.status || '');

  for (const b of blocks) {
    if (b.type === 'round') {
      const div = el('div', { class: 'round-divider' });
      div.append(el('span', { class: 'round-num' }, String(b.round).padStart(2, '0')));
      div.append(el('span', { class: 'round-label' }, `ROUND ${String(b.round).padStart(2, '0')} — ${ROUND_TITLES[b.round] || '协作轮次'}`));
      if (isRun && b.round === currentRound) div.append(el('span', { class: 'round-live' }, 'RUNNING'));
      frag.append(div);
    } else if (b.type === 'sys') {
      const n = el('div', { class: 'sys-note' });
      n.append(el('span', {}, b.ev.title || ''));
      frag.append(n);
    } else if (b.type === 'actions') {
      frag.append(renderActionGroup(b));
    } else {
      const key = b.ev.upsert_key || `s:${b.ev.seq}`;
      const isNew = !seenEventKeys.has(key);
      seenEventKeys.add(key);
      frag.append(renderMessageRow(b.ev, isNew));
    }
  }

  const typing = renderTypingRow();
  if (typing && activeFilter !== 'review') frag.append(typing);

  els.timeline.append(frag);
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

function resetJobState(jobId, initialMeta = null, initialEvents = []) {
  activeJobId = jobId || '';
  activeMeta = initialMeta;
  events = [];
  upsertIndex = new Map();
  seenEventKeys = new Set();
  openGroupKeys = new Set();
  lastSeq = 0;
  if (initialEvents.length) ingestEvents(initialEvents);
  renderJobSelect();
  renderMeta();
  renderTimeline({ forceScroll: true });
  if (!demoMode) restartStreamOrPolling();
}

function toggleDemoMode() {
  demoMode = !demoMode;
  stopStreamOrPolling();
  if (demoMode) {
    resetJobState(DEMO_META.job_id, DEMO_META, DEMO_EVENTS);
    showToast('已进入示例对话预览（纯前端演示）');
  } else {
    activeJobId = jobs[0]?.job_id || '';
    activeMeta = null;
    events = [];
    seenEventKeys = new Set();
    if (activeJobId) refreshJobsAndCurrent({ forceReload: true });
    else {
      renderJobSelect();
      renderMeta();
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
      renderMeta();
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
        renderMeta();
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
        seenEventKeys = new Set();
        lastSeq = 0;
      }
      activeMeta = data.meta || activeMeta;
      const changed = ingestEvents(data.events || []);
      renderMeta();
      if (changed || forceReload) renderTimeline({ forceScroll: forceReload });
      restartStreamOrPolling();
    } else {
      renderMeta();
      renderTimeline({ forceScroll: true });
    }
  } catch (err) {
    showToast(err.message || '刷新失败');
  }
}

async function openDiffDrawer() {
  if (!activeJobId && !demoMode) {
    showToast('暂无任务可查看');
    return;
  }
  els.diffDrawer.hidden = false;
  els.diffBody.replaceChildren(el('div', { class: 'empty' }, '正在读取最新 Diff...'));
  try {
    const res = await apiGetDiff(activeJobId);
    const pack = res.pack || {};
    els.diffMeta.textContent = `${pack.changed_files?.length || 0} 文件 · ${pack.diff_bytes || 0} B${res.truncated ? ' (截断)' : ''}`;
    const frag = document.createDocumentFragment();
    const summaryLines = [
      `工作目录：${pack.effective_cwd || '-'}`,
      pack.worktree ? `Worktree：${pack.worktree_branch || 'detached'}` : '模式：工作区原位',
      `改动文件：${(pack.changed_files || []).join(', ') || '无'}`,
    ];
    if (pack.diff_stat) summaryLines.push(`\n${pack.diff_stat}`);
    frag.append(el('div', { class: 'diff-summary' }, summaryLines.join('\n')));

    const diffText = res.diff_text || '';
    if (!diffText.trim()) {
      frag.append(el('div', { class: 'empty' }, '暂无代码差异。'));
    } else {
      for (const ln of diffText.split(/\r?\n/)) {
        let cls = 'diff-line';
        if (ln.startsWith('diff --git ')) cls += ' diff-hdr';
        else if (ln.startsWith('@@')) cls += ' diff-hunk';
        else if (ln.startsWith('+') && !ln.startsWith('+++')) cls += ' diff-add';
        else if (ln.startsWith('-') && !ln.startsWith('---')) cls += ' diff-del';
        frag.append(el('div', { class: cls }, ln || ' '));
      }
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
    events.push({ seq: nextSeq, ts: new Date().toISOString(), round: activeMeta?.round || 2, speaker: 'user', kind: 'note', title: '补充要求（演示）', body: text });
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

// --- Event Wiring ---
els.jobSelect.addEventListener('change', async () => {
  const next = els.jobSelect.value;
  if (!next || demoMode) return;
  activeJobId = next;
  await refreshJobsAndCurrent({ forceReload: true });
});
els.demoBtn.addEventListener('click', toggleDemoMode);
els.themeBtn.addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme') || 'light';
  const next = cur === 'dark' ? 'light' : 'dark';
  themeOverride = next;
  document.documentElement.setAttribute('data-theme', next);
  showToast(next === 'dark' ? '预览：炭墨暗色' : '预览：暖白纸感');
});
els.refreshBtn.addEventListener('click', () => {
  refreshJobsAndCurrent({ forceReload: false });
  loadPrefs();
});
els.modelTrigger.addEventListener('click', () => {
  modelGridOpen = !modelGridOpen;
  renderPrefsControls();
});
els.diffBtn.addEventListener('click', openDiffDrawer);
els.diffRefreshBtn.addEventListener('click', openDiffDrawer);
els.diffCloseBtn.addEventListener('click', () => { els.diffDrawer.hidden = true; });
els.cancelBtn.addEventListener('click', handleCancelClick);
els.jumpBtn.addEventListener('click', scrollToBottom);
els.timeline.addEventListener('scroll', () => { if (nearBottom()) els.jumpBtn.classList.remove('show'); });
els.threadTag.addEventListener('click', async () => {
  const tid = els.threadTag.dataset.full || '';
  if (!tid) return;
  try {
    await navigator.clipboard.writeText(tid);
    showToast('已复制 thread_id');
  } catch {
    showToast(tid);
  }
});
for (const btn of document.querySelectorAll('.filters .chip')) {
  btn.addEventListener('click', () => {
    for (const b of document.querySelectorAll('.filters .chip')) b.classList.remove('active');
    btn.classList.add('active');
    activeFilter = btn.dataset.filter || 'all';
    renderTimeline({ forceScroll: true });
  });
}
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
  document.documentElement.setAttribute('data-theme', prefersDark ? 'dark' : 'light');

  if (isStandalone) {
    els.composer.hidden = false;
    await Promise.all([loadPrefs(), refreshJobsAndCurrent({ forceReload: true })]);
    if (!activeJobId) toggleDemoMode();
    startJobListWatcher();
    return;
  }

  mcpApp = new App({ name: 'Codex 指挥台', version: '1.2.0' }, {});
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
    if (sc.active_job_id) resetJobState(sc.active_job_id, sc.meta || null, sc.events || []);
    else {
      renderJobSelect();
      renderMeta();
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
  els.composer.hidden = !canSendMessage;

  if (!prefsInfo) await loadPrefs();
  if (!activeJobId) await refreshJobsAndCurrent({ forceReload: true });
  startJobListWatcher();
}

boot().catch((err) => showToast(`初始化失败：${err.message || err}`));
