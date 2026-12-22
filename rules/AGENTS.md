# Codex 实时指挥协作规则

- 仅当用户明确要求「让 Codex 做」「派给 Codex」「指挥 Codex」「你出方案给 Codex 写并验收」「双 Agent 闭环」等分工协作时，读取并严格执行 `codex-orchestrator` 技能（普通问答与直接开发不要主动派单）。
- 派单时默认使用 `-s workspace-write`（Git 仓库优先加 `--worktree`）；未经用户明确批准，严禁传递 `--dangerously-bypass-approvals-and-sandbox` 或 `--trust`。
- 派单前调用 `open_codex_monitor` 打开右侧边栏「Codex 指挥台」，并通过 `codex_runner.py record` 同步施工单摘要、验收动作、打回理由与最终判定，确保用户实时看到双方完整沟通进度。
- 严禁把 Codex 的自述当成验收证据；必须基于 `inspect` 的真实 diff 与 Antigravity 实跑验证结果下结论。
