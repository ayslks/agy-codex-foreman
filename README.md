# agy-codex-foreman · Antigravity 实时指挥 Codex 闭环插件

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)
![Python 3.11+ Stdlib](https://img.shields.io/badge/Python-3.11%2B%20stdlib-blue.svg)
![Node 20+](https://img.shields.io/badge/Node-20%2B-green.svg)
![Antigravity Plugin](https://img.shields.io/badge/Antigravity-MCP%20App%20Plugin-4A5BB0.svg)

让 **Antigravity** 担任「架构师 / 项目经理 / 独立验收官」，实时指挥本机已登录的 **OpenAI Codex（`codex-cli 0.179+`）** 执行开发任务，并在 Antigravity 右侧边栏内置一块 **瑞士排版 × Q 版双角色对话流「Codex 指挥台」**，全程 0 额外模型 Token 实时直播双方沟通、命令动作条、代码 Diff 与多轮返修验收。

---

## 实机演示

| 暖白纸感 · 双方沟通与折叠动作条 | 炭墨暗色 · 动态模型与思考强度选择器 | 炭墨暗色 · 独立验收 Diff 抽屉 |
| :---: | :---: | :---: |
| <img src="docs/images/demo-light.png" alt="暖白纸感对话流" width="280" /> | <img src="docs/images/demo-dark-selector.png" alt="炭墨暗色模型与思考强度选择器" width="280" /> | <img src="docs/images/demo-dark-diff.png" alt="炭墨暗色 Diff 抽屉" width="280" /> |

> 面板右上角自带 **`示例`** 与 **`◐`** 按钮，安装完成后无需消耗任何 Codex 额度即可直接预览完整对话流、动态表情切换与 Diff 抽屉。

---

## 核心特性

- **零轮询自动唤醒闭环**：长任务通过 `codex_runner.py` 走 Antigravity 后台命令托管，执行完成自动唤醒进入验收，彻底避开 MCP 超时与死循环轮询 Token 浪费。
- **0 模型 Token 实时指挥台（MCP App）**：右侧边栏（`aux_pane`）与左侧全局栏（`global`）原生渲染；所有增量拉取、Diff 查看、模型切换与急停均走 `visibility: ["app"]` 工具，对模型完全隐藏，刷新一千次也不消耗 1 个 Token。
- **动态模型与思考强度选项按钮**：自动读取本机 `~/.codex/models_cache.json` 中的全部可见模型与各模型支持的思考档位（如 `low` / `medium` / `high` / `xhigh` / `max` / `ultra` / `persistent`），切模型自动适配可用档位并安全回落默认值；选择持久化到 `%LOCALAPPDATA%\codex-orchestrator\prefs.json`（绝不篡改 `~/.codex/config.toml`），下次派单与返修自动生效。
- **零信任独立验收 + 多轮定向返修**：每次派单强制要求 Codex 输出结构化 JSON 回执（`--output-schema`），默认启用 `-s workspace-write` 与 Git `--worktree` 隔离；验收不通过时沿用原 `thread_id` 调用 `codex exec resume` 保留上下文定向返修（上限 3 轮）。
- **瑞士排版 × Q 版动态表情对话流**：随 Antigravity 明暗主题自动切换暖白纸感与炭墨暗色；内嵌 8 张高清压缩 WebP 场景头像（指挥派单 / 放大镜审核 / 鼓腮打回 / 开心通过 / 敲代码 / 思考 / 捧卷交卷 / 汗颜报错），连续命令与文件变更自动归拢为紧凑折叠动作条。
- **跨平台零外部 Python 依赖**：核心引擎与 MCP 服务端仅使用 Python 3.11+ 标准库；Windows 下自动动态定位 Microsoft Store 版 Codex Desktop 内置最新版 `codex.exe`（规避商店自动更新目录变动及旧版 `.sandbox-bin` 副本）。
- **可选副屏浏览器看板**：运行 `codex_runner.py serve` 即可在 `127.0.0.1` 通过 SSE 实时推送到副屏浏览器，复用同一份单文件前端并带 CSRF 头校验。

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

1. **在指挥台挑好模型与思考强度（可选）**：打开右侧边栏「Codex 指挥台」，点顶部 **模型** / **思考** 选项按钮（默认沿用 `~/.codex/config.toml`）。
2. **在聊天中派单给 Codex**：直接对 Antigravity 说：
   > 「让 Codex 帮我在 `<项目路径>` 实现 XXX，你出方案、监工并验收」
3. **实时围观与干预**：
   - Antigravity 会自动打开「Codex 指挥台」、下发结构化施工单并后台派单。
   - 右侧边栏实时滚动双方沟通、折叠动作条与 Token/耗时统计。
   - 点 **`Diff`** 查看红绿代码改动；发现跑偏点 **`急停`**（二次点击确认，安全终止进程树并保留 `thread_id`）；或在底部输入框直接发补充要求插话。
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
| `record` | 向 `transcript.jsonl` 写入 Antigravity / 独立验收官 / 用户事件与状态更新 |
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
