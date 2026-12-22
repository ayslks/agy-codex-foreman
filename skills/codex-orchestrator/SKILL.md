---
name: codex-orchestrator
description: >-
  让 Antigravity 担任架构师与独立验收官，实时指挥本机 Codex（codex-cli 0.179+）执行开发任务、
  监控进度、自动唤醒验收、多轮打回返修，并通过右侧边栏「Codex 指挥台」实时展示双方沟通与执行过程。
  当用户说“让 Codex 做”“派给 Codex”“指挥 Codex”“你出方案发给 Codex 执行并验收”时使用。
---

# Codex 实时指挥闭环 SOP

核心原则：**Antigravity 出方案并独立验收，Codex 执行施工，全程零轮询自动唤醒，所有双方沟通写入 `transcript.jsonl` 实时呈现在右侧边栏「Codex 指挥台」。**

脚本路径（始终加 `PYTHONUTF8=1`）：
- Windows PowerShell: `python "$env:USERPROFILE\.gemini\config\plugins\codex-orchestrator\scripts\codex_runner.py"`
- macOS / Linux: `python3 "$HOME/.gemini/config/plugins/codex-orchestrator/scripts/codex_runner.py"`

## 第 1 步：体检与需求转施工单（Spec）

1. 若本对话尚未确认 Codex 可用或路径异常，先运行 `probe`：
   ```powershell
   $env:PYTHONUTF8 = "1"
   python "$env:USERPROFILE\.gemini\config\plugins\codex-orchestrator\scripts\codex_runner.py" probe
   ```
   确认 `auth_ok: true` 且版本为 `OpenAI.Codex` 桌面版内置 CLI（非 `.sandbox-bin` 旧版）。
2. 将用户需求澄清后写成 UTF-8 文件 `spec.md`（放在当前会话 `scratch/` 目录，勿污染业务仓库），必须包含：
   - **目标**：一句话说清要完成什么。
   - **允许修改范围**：明确文件或模块清单。
   - **禁止修改范围**：严禁触碰的接口、配置或无关文件。
   - **实现契约**：关键函数签名、数据结构、错误处理与边界条件。
   - **自测要求**：Codex 完工前必须实跑的命令。
   - **验收清单**：Antigravity 验收时逐条核验的标准。
3. 若需求存在关键歧义，先向用户提问对齐，**不要带着模糊需求派单**。

## 第 2 步：打开实时指挥台并异步派单

1. 预先生成或确定一个简短可读的 `job_id`（例如 `20261223-fix-pagination`）。
2. 用 `run_command`（`WaitMsBeforeAsync: 5000`, `NotificationTimeoutSeconds: 180`）异步启动派单，**退出即自动唤醒，禁止死循环轮询**：
   - Git 仓库默认加 `--worktree` 隔离在独立工作树，防止污染用户主分支（除非用户明确要求原位修改）。
   - 非 Git 目录必须加 `--skip-git-repo-check`，并在派单简报里提醒用户没有 Git 回滚保护。
   - 默认 `-s workspace-write`（本机 `config.toml` 默认 `read-only`，**不可省略**）；**禁止**未经批准使用 `--dangerously-bypass-approvals-and-sandbox` 或 `--trust`。
   - **模型与思考强度**：若用户已在「Codex 指挥台」界面点选了模型或思考强度，已持久化到 `%LOCALAPPDATA%\codex-orchestrator\prefs.json`，`run` 与 `resume` **会自动沿用**，无需重复传参；仅在用户本次口头明确指定临时覆盖时才传 `--model` 或 `--reasoning-effort`（支持 `minimal`/`low`/`medium`/`high`/`xhigh`/`max`/`ultra`/`persistent`）。
   ```powershell
   $env:PYTHONUTF8 = "1"
   python "$env:USERPROFILE\.gemini\config\plugins\codex-orchestrator\scripts\codex_runner.py" run `
     --job-id "<job_id>" `
     --cwd "<工作区绝对路径>" `
     --spec-file "<spec.md路径>" `
     --sandbox workspace-write `
     --worktree
   ```
3. 调用 MCP 工具 `open_codex_monitor(job_id="<job_id>")` 打开/刷新右侧边栏「Codex 指挥台」（如果工具已可用）。
4. 在聊天里发 1~2 行精炼派单简报（`job_id`、施工目标、是否 worktree 隔离、看板已打开），随即停止调用工具，等待后台任务完成或超时提醒自动唤醒。

## 第 3 步：运行中监工与插话纠偏（按需）

- 收到 `NotificationTimeoutSeconds` 提醒、用户询问进度，或用户在看板底部输入框发来补充/纠偏消息时：
  1. 调 `status --job-id "<job_id>" --tail 20` 查看最近事件、耗时与 Token。
  2. 若 Codex 正常推进，向用户简述当前步骤并继续等待完成唤醒。
  3. 若发现跑偏、越界修改、死循环或收到用户新需求转向：
     - 调 `cancel --job-id "<job_id>"` 急停进程树（保留 `thread_id`）。
     - 调 `record --job-id "<job_id>" --speaker user --kind note --title "用户插话" --body-file ...` 记录。
     - 写出新 `feedback.md`，调 `resume --job-id "<job_id>" --feedback-file ...` 在原会话内纠偏续跑。

## 第 4 步：独立验收（零信任原则）

后台任务完成唤醒后，**严禁只看 Codex 报告就宣布完成**：

1. 执行 `inspect --job-id "<job_id>"`，核查：
   - 实际工作目录（注意 `--worktree` 场景下代码位于返回的 `effective_cwd`）。
   - `changed_files` 与 `diff.patch`：是否越界改动？是否混入调试日志、死代码、无关格式化或硬编码密钥？
   - 使用 `record --speaker verifier --kind diff_check --title "Diff 核查" --body-file ...` 写入看板。
2. 由 Antigravity **亲自实跑**验证命令（单元测试、构建、类型检查、lint；涉及前端 UI 则配合 `browser` 子代理打开验证）。
   - 使用 `record --speaker verifier --kind test_run --title "独立测试验证" --body-file ...` 写入看板。
3. 判定分支（`kind=verdict` 时**务必显式传递 `--verdict`**，指挥台只认显式字段，不靠猜正文）：
   - **未通过且当前轮次 < 3**：整理精确到文件/行号/报错栈的 `feedback.md`，调 `record --speaker verifier --kind verdict --verdict rework --set-status reworking --title "打回返修" --body-file ...`，再通过 `run_command` 异步执行 `resume --job-id "<job_id>" --feedback-file "<feedback.md路径>"`（同一 `thread_id` 保留完整上下文定向返修）。
   - **已达返修上限（3 轮）或存在架构/需求歧义**：停止自动返修，调 `record --speaker verifier --kind verdict --verdict needs_user --set-status needs_user --title "需要你拍板" --body-file ...`，将卡点、已尝试修复与可选方案清晰汇报给用户。
   - **全部通过**：调 `record --speaker verifier --kind verdict --verdict pass --set-status passed --title "验收通过" --body-file ...`。

## 第 5 步：交付汇报

向用户简明汇报：
- 最终改动文件列表与核心变更摘要
- 实际执行的验证命令与通过结果
- 总轮次、耗时、Token 消耗与 `thread_id`（方便日后 `codex resume` 接管）
- 剩余风险或未覆盖项
- 若使用 `--worktree`，列出 worktree 路径与分支名，询问用户确认是否合并回主分支或清理
