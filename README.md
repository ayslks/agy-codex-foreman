# agy-codex-foreman · Antigravity 实时指挥 Codex 闭环插件

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)
![Python 3.11+ Stdlib](https://img.shields.io/badge/Python-3.11%2B%20stdlib-blue.svg)
![Node 20+](https://img.shields.io/badge/Node-20%2B-green.svg)
![Antigravity Plugin](https://img.shields.io/badge/Antigravity-MCP%20App%20Plugin-4A5BB0.svg)

让 **Antigravity** 担任「架构师 / 项目经理 / 独立验收官」，实时指挥本机已登录的 **OpenAI Codex（`codex-cli 0.179+`）** 执行开发任务，并在 Antigravity 右侧边栏内置一块高可读、低噪点的 **「Codex 施工进度台」**，打开一眼就知道**到哪一步、球在谁手里、过没过**。

---

## 实机演示

| 浅色模式 · 四段流程轨 + 工单/回执卡 | 深色模式 · 打回印章 + 底部上弹模型/思考面板 | 深色模式 · 分文件折叠与双列行号 Diff 抽屉 |
| :---: | :---: | :---: |
| <img src="docs/images/demo-light.png" alt="浅色模式流程轨与结构化工单卡" width="280" /> | <img src="docs/images/demo-dark-selector.png" alt="深色模式验收印章与模型思考选择器" width="280" /> | <img src="docs/images/demo-dark-diff.png" alt="深色模式分文件双列行号 Diff 抽屉" width="280" /> |

> 点右上角 **`⋯` → `看示例`**（空状态可直接点 **`看示例`**），无需消耗任何 Codex 额度即可体验完整流程轨、结构化工单/回执/验收印章、模型与思考强度面板和 Diff 抽屉。

---

## 核心特性

- **一眼看清的「四段流程轨」**：顶部单行精简控制栏 + **派单 → 施工 → 验收 → 通过** 流程轨（`360×720` 极窄侧栏下顶部高度仅 ~95px）；返修时指示条自动从「验收」平滑回退至「施工」，超时/急停/异常退出/待拍板同时给出明确文字标注。
- **零轮询自动唤醒闭环**：长任务通过 `codex_runner.py` 走 Antigravity 后台命令托管，执行完成自动唤醒进入验收，彻底避开 MCP 超时与死循环轮询 Token 浪费。
- **0 模型 Token 实时指挥台 + 增量渲染**：右侧边栏（`aux_pane`）与左侧全局栏（`global`）原生渲染，所有拉取、Diff 查看、模型切换与急停均走 `visibility: ["app"]` 工具（0 模型 Token）；增量 DOM 补丁渲染保证新消息到达时**已展开详情不收起、滚动条不跳动**。
- **显式验收结论与结构化卡片**：`codex_runner.py record --verdict {pass,rework,needs_user}` 显式写入验收结论（彻底杜绝正则误判），配一枚一次性落章动效的「通过 / 打回 / 待拍板」印章；施工单按目标/禁改/自测分段展示，Codex 回执直接解析 `meta.report` 展示改动文件与带 `✓`/`✗` 标记的自测命令；连续动作静默合并为无边框单行动作条，仅在失败时标红展开。
- **底部上弹动态模型与思考强度面板**：自动读取 `~/.codex/models_cache.json` 全部可见模型与各自支持的思考档位（`low` / `medium` / `high` / `xhigh` / `max` / `ultra` / `persistent`），切换模型自动适配档位并安全回落默认值；持久化至 `%LOCALAPPDATA%\codex-orchestrator\prefs.json`（不篡改 `~/.codex/config.toml`），下次派单与返修自动生效。
- **高对比度配色、克制动效与无障碍**：冷混凝土灰白（`#F3F5F7`）与深炭（`#14171C`）双主题，全界面文字对比度 ≥ 4.8；执行中仅保留打字点 1 处循环动画，急停二次确认带 4 秒底边倒计时条，完整支持 `:focus-visible` 与 `prefers-reduced-motion`。
- **分文件双列行号 Diff 抽屉**：右侧滑入滑出，顶部文件快跳芯片 + 按文件折叠 + 双列等宽行号 + `max-content` 连续高亮（横向滚动不截断增删底色）。
- **零外部 Python 依赖 + 副屏模式**：核心引擎与 MCP 服务端仅依赖 Python 3.11+ 标准库；Windows 动态寻址 Store 版 Codex Desktop 最新 `codex.exe`；支持 `codex_runner.py serve` 启动 `127.0.0.1` SSE 副屏网页。

---

## 整体架构

```mermaid
flowchart LR
    U["用户"] -->|"需求 / 面板插话"| A["Antigravity (架构师与验收官)"]
    A -->|"1. 写施工单 / 验收结论 (record)"| T[("transcript.jsonl & meta.json")]
    A -->|"2. 后台异步派单 / resume 返修"| R["codex_runner.py"]
    R -->|"UTF-8 stdin + --output-schema"| C["codex.exe 0.179+"]
    C -->|"3. JSONL 实时事件流"| R
    R -->|"实时落盘命令/文件/思考/回执"| T
    R -->|"4. 退出自动唤醒验收"| A
    A -->|"5. 独立 diff 核查 + 实跑测试"| W["目标工作区 / Git Worktree"]
    C --> W
    T -->|"6. app-only 增量拉取 (0 模型 Token)"| M["monitor_server.py (MCP App)"]
    M -->|"瑞士排版双角色对话流 + 模型/思考按钮 + 急停"| P["Antigravity 右侧边栏 · Codex 指挥台"]
    P --> U
```

---

## 环境要求

- **Antigravity**（支持原生插件与 MCP Apps）
- **Codex CLI `0.179+`**（Windows 下已安装并登录 Codex Desktop 即可自动动态寻址，无需手动加 `PATH`；macOS/Linux 确保 `codex` 在 `PATH` 或设置环境变量 `CODEX_BIN`）
- **Python 3.11+**（仅用标准库，无需 `pip install`）
- **Node.js 20+**（用于启动器 `scripts/start.mjs`；仅二次开发重建前端时才需安装 npm 依赖）
- **Git**（推荐，用于基线快照、`--worktree` 隔离与 `diff.patch`）

---

## 快速安装

仓库根目录本身即标准 Antigravity 插件结构，**开箱即用，无需编译前端**。

### 方式一：直接克隆到 Antigravity 插件目录（推荐）

**Windows (PowerShell):**
```powershell
git clone https://github.com/ayslks/agy-codex-foreman.git "$env:USERPROFILE\.gemini\config\plugins\codex-orchestrator"
```

**macOS / Linux:**
```bash
git clone https://github.com/ayslks/agy-codex-foreman.git "$HOME/.gemini/config/plugins/codex-orchestrator"
```

### 方式二：克隆到任意目录后运行安装脚本

```powershell
git clone https://github.com/ayslks/agy-codex-foreman.git
cd agy-codex-foreman
.\install.ps1   # macOS / Linux 运行 ./install.sh
```

安装完成后，在 Antigravity 的 **MCP Servers** 设置中刷新/重载 `codex-orchestrator_monitor`（或新开一轮对话），即可在右侧边栏 `+` 菜单看到 **「Codex 指挥台」**。

---

## 使用方式

1. **在指挥台挑好模型与思考强度（可选）**：打开右侧边栏「Codex 指挥台」，点底部输入框上方的 **模型 · 思考 ▴** 按钮弹出选项面板（默认沿用 `~/.codex/config.toml`）。
2. **在聊天中派单给 Codex**：直接对 Antigravity 说：
   > 「让 Codex 帮我在 `<项目路径>` 实现 XXX，你出方案、监工并验收」
3. **实时围观与干预**：
   - Antigravity 会自动打开「Codex 指挥台」、下发结构化工单并后台派单，顶部流程轨随进度实时滑动。
   - 右侧边栏实时滚动双方沟通、静默动作条与验收印章；沙箱、Token、会话 ID 等次要信息收纳在右上角 **`⋯`** 菜单中。
   - 点 **`Diff`** 打开右侧滑入抽屉按文件核对双列行号改动；发现跑偏点 **`急停`**（4 秒底条倒计时二次确认，安全终止进程树并保留 `thread_id`）；或在底部输入框直接插话。
4. **副屏浏览器盯盘（可选）**：
   ```powershell
   $env:PYTHONUTF8 = "1"
   python "$env:USERPROFILE\.gemini\config\plugins\codex-orchestrator\scripts\codex_runner.py" serve --port 8765
   ```

---

## CLI 子命令一览

核心脚本：`scripts/codex_runner.py`（建议配合 `PYTHONUTF8=1`）：

| 子命令 | 说明 |
| :--- | :--- |
| `probe` | 动态探测 `codex` 路径、版本、登录状态、`config.toml` 摘要与当前生效偏好 |
| `prefs` | 查看或更新持久化模型与思考强度（`--model` / `--reasoning-effort` / `--reset`） |
| `run` | 采集 Git 基线快照、启动 `codex exec --json --output-schema` 并实时写 `transcript.jsonl` |
| `resume` | 沿用原 `thread_id` 调用 `codex exec resume` 发送打回返修或纠偏指令 |
| `record` | 向 `transcript.jsonl` 写入 Antigravity / 验收官 / 用户事件（支持 `--verdict {pass,rework,needs_user}` 与 `--set-status`） |
| `status` | 查看指定 `job_id` 的实时元数据与最近 N 条时间轴事件 |
| `inspect` | 生成独立验收包（`effective_cwd`、`changed_files`、`diff_stat`、`diff.patch`、结构化报告） |
| `cancel` | 校验 PID 为 `codex.exe` 后终止进程树并保留 `thread_id` |
| `review` | 调用 `codex review --uncommitted` 执行二次交叉代码审查 |
| `list` | 列出近期派单任务记录 |
| `serve` | 启动仅监听 `127.0.0.1` 的副屏 HTTP + SSE 实时看板 |

---

## 二次开发、自定义头像与测试

### 运行全链路离线自动化测试

不消耗任何 Codex 额度、不联网、不污染真实仓库：

```powershell
$env:PYTHONUTF8 = "1"
python tests/verify.py
```

### 自定义头像与重新打包 `ui/monitor.html`

1. 替换 `ui/src/avatars/` 下的 8 张 `160×160` WebP（`ag_spec` / `ag_review` / `ag_reject` / `ag_pass` / `cx_code` / `cx_think` / `cx_report` / `cx_error`），并重新生成 `ui/src/avatars.json`（Base64 Data URI 映射）。
2. 在 `ui/src/` 下构建自包含单文件 HTML：
   ```powershell
   cd ui/src
   npm install
   npm run build
   ```
   产物自动输出到 `ui/monitor.html`，`monitor_server.py` 每次打开面板实时读取，无需重启 MCP。

---

## 安全与默认边界

- 默认强制传递 `-s workspace-write`（规避本机 `config.toml` 为 `read-only` 导致无法编辑），Git 仓库默认使用 `--worktree` 隔离。
- 未经用户明确批准，绝不使用 `--dangerously-bypass-approvals-and-sandbox` 或 `--trust`。
- 所有任务状态、事件流与偏好均存在 `%LOCALAPPDATA%\codex-orchestrator`（可通过 `CODEX_ORCH_HOME` 自定义），不污染业务代码仓库与 `~/.codex/config.toml`。

---

## 目录结构

```text
agy-codex-foreman/
├── plugin.json                        # Antigravity 插件清单
├── mcp_config.json                    # MCP App 看板服务注册
├── install.ps1 / install.sh           # 一键安装/更新脚本
├── rules/AGENTS.md                    # 按需触发协作规则
├── skills/codex-orchestrator/SKILL.md # 五步闭环 SOP
├── schemas/codex_report.schema.json   # Codex 结构化回执 JSON Schema
├── scripts/
│   ├── codex_runner.py                # 零依赖 Python 编排核心与副屏服务
│   ├── monitor_server.py              # 零依赖 Python MCP App 看板服务端
│   └── start.mjs                      # 跨平台 Python 启动器
├── ui/
│   ├── monitor.html                   # 预打包单文件自包含实时看板
│   └── src/                           # 前端源码、打包脚本与 8 张 WebP 头像
├── docs/images/                       # 实机演示截图
├── tests/verify.py                    # 离线全链路自动化测试
├── LICENSE                            # MITNC-1.0 协议全文
└── THIRD_PARTY_LICENSES.md            # 第三方依赖协议声明
```

---

## 协议与声明

- 本项目原创代码与文档采用 **`MITNC-1.0`**（MIT + NO CLAUDE License，SPDX 自定义标识 `LicenseRef-MITNC-1.0`），详情见 [`LICENSE`](./LICENSE)。该协议不是 OSI 认证开源协议。
- 预打包产物 `ui/monitor.html` 中包含的第三方依赖（如 `@modelcontextprotocol/ext-apps`）继续保留其原有上游开源协议，详见 [`THIRD_PARTY_LICENSES.md`](./THIRD_PARTY_LICENSES.md)。
