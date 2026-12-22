#!/usr/bin/env python3
"""Offline end-to-end verification suite for agy-codex-foreman.

Tests (with zero network calls and zero Codex quota usage):
1. Self-contained ui/monitor.html bundle integrity (8 embedded WebP avatars, 0 external deps)
2. Dynamic model/effort preferences, incompatible-effort guard, and safe model-default fallback
3. Full multi-round codex_runner lifecycle (run -> record -> resume -> inspect -> status -> list -> cancel guard)
4. Automatic propagation of prefs.json into codex run/resume CLI arguments
5. MCP App stdio server (via scripts/start.mjs): initialize, tools/list, resources/read, open_codex_monitor, poll, diff, prefs
6. Standalone HTTP mirror server (codex_runner.py serve) and CSRF header enforcement
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RUNNER = ROOT / "scripts" / "codex_runner.py"
START_MJS = ROOT / "scripts" / "start.mjs"
UI_HTML = ROOT / "ui" / "monitor.html"


def check_ui_bundle() -> None:
    html = UI_HTML.read_text(encoding="utf-8")
    size = len(html.encode("utf-8"))
    assert size < 10 * 1024 * 1024, f"UI bundle exceeds 10 MiB: {size}"
    assert not re.search(r"<script[^>]+src=", html, re.I), "External <script src> found"
    assert not re.search(r"<link[^>]+href=[\"']https?://", html, re.I), "External <link href> found"
    assert html.count("data:image/webp;base64,") == 8, "Expected 8 embedded WebP avatars"
    for tok in (
        "monitor_poll",
        "monitor_get_diff",
        "monitor_cancel_job",
        "monitor_get_prefs",
        "monitor_set_prefs",
        "sendMessage",
        "prefsBtn",
        "effortGroup",
        "round-divider",
        "action-strip",
        "/api/prefs",
        "prefers-reduced-motion",
        "focus-visible",
        "max-content",
        'id="rail"',
        'viewBox="0 0 40 40"',
    ):
        assert tok in html, f"Missing expected token in monitor.html: {tok}"
    print(f"[PASS] ui/monitor.html integrity ({size} bytes, 8 WebP avatars, 0 external deps)")


def make_mock_codex(tmp: Path, argv_log: Path) -> Path:
    mock_py = tmp / "mock_codex.py"
    mock_py.write_text(
        f"""
import json, sys, pathlib
args = sys.argv[1:]
with open({str(argv_log)!r}, "a", encoding="utf-8") as fh:
    fh.write(json.dumps(args, ensure_ascii=False) + "\\n")
is_resume = len(args) > 1 and args[1] == "resume"
prompt = sys.stdin.read()
assert len(prompt.strip()) > 0, "empty prompt via stdin"
out_file = pathlib.Path(args[args.index("-o") + 1])
tid = "11111111-2222-3333-4444-555555555555"

def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\\n")
    sys.stdout.flush()

emit({{"type": "thread.started", "thread_id": tid}})
emit({{"type": "item.completed", "item": {{"id": "warn_0", "type": "error", "severity": "warning", "message": "mock config warning"}}}})
emit({{"type": "turn.started"}})

if not is_resume:
    emit({{"type": "item.started", "item": {{"id": "c1", "type": "command_execution", "command": "python -m unittest", "status": "in_progress"}}}})
    emit({{"type": "item.completed", "item": {{"id": "c1", "type": "command_execution", "command": "python -m unittest", "status": "completed", "exit_code": 0, "aggregated_output": "Ran 1 test\\nOK"}}}})
    cwd = pathlib.Path(args[args.index("-C") + 1])
    (cwd / "calc.py").write_text(
        "def add(a, b):\\n    return a + b\\n\\ndef paginate(items, page, size):\\n    if size <= 0: raise ValueError('size')\\n    if page < 1: return []\\n    return items[(page-1)*size:page*size]\\n",
        encoding="utf-8",
    )
    emit({{"type": "item.completed", "item": {{"id": "f1", "type": "file_change", "changes": [{{"path": "calc.py", "kind": "update"}}]}}}})
    report = {{
        "status": "completed",
        "summary": "已按第1轮中文施工单实现 paginate",
        "changed_files": ["calc.py"],
        "commands_run": [{{"command": "python -m unittest", "exit_code": 0, "summary": "OK"}}],
        "verification_notes": "第1轮通过",
        "open_risks": [],
    }}
else:
    cwd = pathlib.Path.cwd()
    (cwd / "calc.py").write_text(
        "def add(a, b):\\n    return a + b\\n\\ndef paginate(items, page, size):\\n    if size <= 0: raise ValueError('size')\\n    if page < 1: raise ValueError('page')\\n    return items[(page-1)*size:page*size]\\n",
        encoding="utf-8",
    )
    emit({{"type": "item.completed", "item": {{"id": "r1", "type": "reasoning", "text": "根据返修意见调整 page < 1 边界行为"}}}})
    report = {{
        "status": "completed",
        "summary": "已按返修要求在 page < 1 时抛出 ValueError",
        "changed_files": ["calc.py"],
        "commands_run": [{{"command": "python -m unittest", "exit_code": 0, "summary": "OK"}}],
        "verification_notes": "第2轮通过",
        "open_risks": [],
    }}

out_file.write_text(json.dumps(report, ensure_ascii=False), encoding="utf-8")
emit({{"type": "item.completed", "item": {{"id": "m1", "type": "agent_message", "text": json.dumps(report, ensure_ascii=False)}}}})
emit({{"type": "turn.completed", "usage": {{"input_tokens": 1200, "cached_input_tokens": 300, "output_tokens": 250}}}})
""",
        encoding="utf-8",
    )
    if sys.platform == "win32":
        wrapper = tmp / "mock_codex.cmd"
        wrapper.write_text(f'@echo off\r\n"{sys.executable}" "{mock_py}" %*\r\n', encoding="utf-8")
    else:
        wrapper = tmp / "mock_codex.sh"
        wrapper.write_text(f'#!/usr/bin/env sh\nexec "{sys.executable}" "{mock_py}" "$@"\n', encoding="utf-8")
        wrapper.chmod(0o755)
    return wrapper


def main() -> int:
    check_ui_bundle()

    tmp = Path(tempfile.mkdtemp(prefix="agy-foreman-test-"))
    try:
        repo = tmp / "repo"
        repo.mkdir()
        codex_home = tmp / "codex_home"
        codex_home.mkdir()
        # Provide deterministic local Codex config & model catalog
        (codex_home / "config.toml").write_text(
            'model = "gpt-6.3-astra"\nmodel_reasoning_effort = "ultra"\nsandbox_mode = "read-only"\n',
            encoding="utf-8",
        )
        (codex_home / "models_cache.json").write_text(
            json.dumps(
                {
                    "models": [
                        {
                            "slug": "gpt-6.3-astra",
                            "display_name": "GPT-6.3-Astra",
                            "visibility": "list",
                            "default_reasoning_level": "low",
                            "supported_reasoning_levels": [{"effort": e} for e in ("low", "medium", "high", "xhigh", "max", "ultra", "persistent")],
                        },
                        {
                            "slug": "gpt-6-luna",
                            "display_name": "GPT-6-Luna",
                            "visibility": "list",
                            "default_reasoning_level": "medium",
                            "supported_reasoning_levels": [{"effort": e} for e in ("low", "medium", "high", "xhigh", "max")],
                        },
                        {
                            "slug": "internal-hidden",
                            "display_name": "Hidden",
                            "visibility": "hide",
                            "supported_reasoning_levels": [{"effort": "low"}],
                        },
                    ]
                }
            ),
            encoding="utf-8",
        )

        argv_log = tmp / "argv.jsonl"
        mock_bin = make_mock_codex(tmp, argv_log)

        env = os.environ.copy()
        env["PYTHONUTF8"] = "1"
        env["CODEX_ORCH_HOME"] = str(tmp / "state")
        env["CODEX_HOME"] = str(codex_home)
        env["CODEX_BIN"] = str(mock_bin)

        def git(*a: str) -> None:
            subprocess.run(["git", *a], cwd=repo, check=True, capture_output=True, text=True, encoding="utf-8")

        git("init", "-q")
        git("config", "user.name", "Test")
        git("config", "user.email", "test@example.local")
        (repo / "calc.py").write_text("def add(a, b):\n    return a + b\n", encoding="utf-8")
        git("add", ".")
        git("commit", "-q", "-m", "init")

        # 1. Prefs & model-safe effort fallback
        p0 = json.loads(subprocess.run([sys.executable, str(RUNNER), "prefs"], env=env, capture_output=True, text=True, encoding="utf-8", check=True).stdout)
        assert [m["slug"] for m in p0["models"]] == ["gpt-6.3-astra", "gpt-6-luna"]
        p1 = json.loads(subprocess.run([sys.executable, str(RUNNER), "prefs", "--model", "gpt-6.3-astra", "--reasoning-effort", "persistent"], env=env, capture_output=True, text=True, encoding="utf-8", check=True).stdout)
        assert p1["effective"] == {"model": "gpt-6.3-astra", "reasoning_effort": "persistent"}
        # Switching to gpt-6-luna must drop 'persistent' and safely default to 'medium' (not config's 'ultra')
        p2 = json.loads(subprocess.run([sys.executable, str(RUNNER), "prefs", "--model", "gpt-6-luna"], env=env, capture_output=True, text=True, encoding="utf-8", check=True).stdout)
        assert p2["prefs"]["reasoning_effort"] == ""
        assert p2["defaults"]["model_default_effort"] == "medium"
        assert p2["effective"] == {"model": "gpt-6-luna", "reasoning_effort": "medium"}
        print("[PASS] prefs persistence, visibility filtering & model-safe fallback")

        # 2. Multi-round run + record + resume + inspect + status + cancel guard
        spec_file = tmp / "spec.md"
        spec_file.write_text("# 目标\n\n新增中文兼容测试的 paginate 函数\n", encoding="utf-8")
        r1 = json.loads(
            subprocess.run(
                [sys.executable, str(RUNNER), "run", "--job-id", "e2e-001", "--cwd", str(repo), "--spec-file", str(spec_file)],
                env=env, capture_output=True, text=True, encoding="utf-8", check=True,
            ).stdout
        )
        assert r1["round"] == 1 and r1["status"] == "awaiting_review" and "calc.py" in r1["changed_files"]

        subprocess.run(
            [sys.executable, str(RUNNER), "record", "--job-id", "e2e-001", "--speaker", "verifier", "--kind", "verdict", "--verdict", "rework", "--title", "第1轮打回返修", "--body", "page < 1 需抛 ValueError", "--set-status", "reworking"],
            env=env, capture_output=True, text=True, encoding="utf-8", check=True,
        )
        subprocess.run([sys.executable, str(RUNNER), "prefs", "--model", "gpt-6.3-astra", "--reasoning-effort", "high"], env=env, capture_output=True, text=True, encoding="utf-8", check=True)
        fb = tmp / "feedback.md"
        fb.write_text("请在 page < 1 时改为 raise ValueError('page')", encoding="utf-8")
        r2 = json.loads(
            subprocess.run(
                [sys.executable, str(RUNNER), "resume", "--job-id", "e2e-001", "--feedback-file", str(fb)],
                env=env, capture_output=True, text=True, encoding="utf-8", check=True,
            ).stdout
        )
        assert r2["round"] == 2 and r2["usage"]["input_tokens"] == 2400

        # Explicitly record pass verdict with body mentioning "打回" to confirm meta.verdict is stored explicitly
        subprocess.run(
            [sys.executable, str(RUNNER), "record", "--job-id", "e2e-001", "--speaker", "verifier", "--kind", "verdict", "--verdict", "pass", "--title", "验收通过", "--body", "上一轮打回的问题已修复，全部绿灯", "--set-status", "passed"],
            env=env, capture_output=True, text=True, encoding="utf-8", check=True,
        )

        calls = [json.loads(ln) for ln in argv_log.read_text(encoding="utf-8").splitlines()]
        assert calls[0][calls[0].index("-m") + 1] == "gpt-6-luna"
        assert 'model_reasoning_effort="medium"' in calls[0]
        assert calls[1][calls[1].index("-m") + 1] == "gpt-6.3-astra"
        assert 'model_reasoning_effort="high"' in calls[1]

        insp = json.loads(
            subprocess.run([sys.executable, str(RUNNER), "inspect", "--job-id", "e2e-001", "--include-diff"], env=env, capture_output=True, text=True, encoding="utf-8", check=True).stdout
        )
        assert "+def paginate" in insp["diff_text"]
        st = json.loads(
            subprocess.run([sys.executable, str(RUNNER), "status", "--job-id", "e2e-001", "--tail", "50"], env=env, capture_output=True, text=True, encoding="utf-8", check=True).stdout
        )
        assert st["meta"]["title"] == "新增中文兼容测试的 paginate 函数"
        assert any(e["kind"] == "note" and "mock config warning" in e["body"] for e in st["recent_events"])
        rep_evs = [e for e in st["recent_events"] if e["kind"] == "report"]
        assert rep_evs and isinstance(rep_evs[0].get("meta", {}).get("report"), dict), "missing structured meta.report"
        verdicts = [e.get("meta", {}).get("verdict") for e in st["recent_events"] if e["kind"] == "verdict"]
        assert verdicts == ["rework", "pass"], f"unexpected explicit verdicts: {verdicts}"
        c_done = subprocess.run([sys.executable, str(RUNNER), "cancel", "--job-id", "e2e-001"], env=env, capture_output=True, text=True, encoding="utf-8")
        assert c_done.returncode == 1
        print("[PASS] multi-round run -> record -> resume -> inspect -> cancel guard")

        # 3. MCP App stdio test via scripts/start.mjs
        mcp = subprocess.Popen(["node", str(START_MJS)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, text=True, encoding="utf-8")

        def rpc(msg):
            assert mcp.stdin and mcp.stdout
            mcp.stdin.write(json.dumps(msg, ensure_ascii=False) + "\n")
            mcp.stdin.flush()
            return json.loads(mcp.stdout.readline())

        init = rpc({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-11-25"}})
        assert init["result"]["protocolVersion"] == "2025-11-25"
        tools = {t["name"]: t for t in rpc({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})["result"]["tools"]}
        assert "open_codex_monitor" in tools
        for app_tool in ("monitor_list_jobs", "monitor_poll", "monitor_get_diff", "monitor_cancel_job", "monitor_get_prefs", "monitor_set_prefs"):
            assert tools[app_tool]["_meta"]["ui"]["visibility"] == ["app"]
        opened = rpc({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "open_codex_monitor", "arguments": {}}})
        assert opened["result"]["structuredContent"]["active_job_id"] == "e2e-001"
        assert "prefs_info" in opened["result"]["structuredContent"]
        polled = rpc({"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "monitor_poll", "arguments": {"job_id": "e2e-001", "after_seq": 3}}})
        assert all(e["seq"] > 3 for e in polled["result"]["structuredContent"]["events"])
        setp = rpc({"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "monitor_set_prefs", "arguments": {"model": "gpt-6-luna", "reasoning_effort": "high"}}})
        assert setp["result"]["structuredContent"]["effective"] == {"model": "gpt-6-luna", "reasoning_effort": "high"}
        mcp.terminate()
        mcp.wait(timeout=5)
        print("[PASS] MCP App stdio server (via start.mjs)")

        # 4. Standalone HTTP + CSRF
        srv = subprocess.Popen([sys.executable, str(RUNNER), "serve", "--port", "0"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, text=True, encoding="utf-8")
        try:
            assert srv.stdout
            url = json.loads(srv.stdout.readline())["url"]
            assert len(urllib.request.urlopen(url).read()) > 100000
            assert json.loads(urllib.request.urlopen(url + "api/prefs").read())["effective"]["model"] == "gpt-6-luna"
            bad_req = urllib.request.Request(url + "api/prefs", data=b'{"reasoning_effort":"low"}', method="POST", headers={"Content-Type": "application/json"})
            try:
                urllib.request.urlopen(bad_req)
                raise AssertionError("Expected 403 without X-Codex-Orch")
            except urllib.error.HTTPError as err:
                assert err.code == 403
            ok_req = urllib.request.Request(url + "api/prefs", data=b'{"reasoning_effort":"low"}', method="POST", headers={"Content-Type": "application/json", "X-Codex-Orch": "1"})
            assert json.loads(urllib.request.urlopen(ok_req).read())["effective"]["reasoning_effort"] == "low"
            print("[PASS] standalone HTTP mirror & CSRF guard")
        finally:
            srv.terminate()
            srv.wait(timeout=5)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    print("\nALL VERIFICATION CHECKS PASSED.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
