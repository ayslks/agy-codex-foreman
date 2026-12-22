#!/usr/bin/env python3
"""Zero-dependency stdio MCP App server for the Codex live monitor side pane.

Exposes:
- `open_codex_monitor` (aux_pane + global entrypoint)
- App-only tools (`visibility: ["app"]`) hidden from the model so 1-second UI
  polling consumes zero model tokens:
    - `monitor_list_jobs`
    - `monitor_poll`
    - `monitor_get_diff`
    - `monitor_cancel_job`
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import codex_runner as cr  # noqa: E402

UI_URI = "ui://codex-orchestrator/monitor.html"
UI_MIME = "text/html;profile=mcp-app"
SUPPORTED_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")


def _tool(
    name: str,
    description: str,
    props: dict[str, Any] | None = None,
    required: list[str] | None = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    spec: dict[str, Any] = {
        "name": name,
        "description": description,
        "inputSchema": {
            "type": "object",
            "properties": props or {},
            "required": required or [],
            "additionalProperties": False,
        },
    }
    if meta:
        spec["_meta"] = meta
    return spec


APP_ONLY = {"ui": {"visibility": ["app"]}}

TOOLS = [
    _tool(
        "open_codex_monitor",
        "打开或刷新右侧边栏「Codex 指挥台」，实时展示 Antigravity 与 Codex 的沟通内容、命令流、改动 diff、验收进度与急停控制。",
        {"job_id": {"type": "string", "description": "可选。指定要聚焦的任务 ID；留空时默认打开最近活跃或最新任务。"}},
        [],
        meta={
            "ui": {"resourceUri": UI_URI},
            "com.google.antigravity/ui": {
                "entrypoints": [
                    {"type": "aux_pane", "title": "Codex 指挥台", "hideFloatingComposer": True},
                    {"type": "global", "title": "Codex 指挥台"},
                ]
            },
        },
    ),
    _tool("monitor_list_jobs", "列出近期 Codex 协作任务", {}, [], meta=APP_ONLY),
    _tool(
        "monitor_poll",
        "增量拉取指定任务的 meta 与新对话事件",
        {
            "job_id": {"type": "string"},
            "after_seq": {"type": "integer", "minimum": 0},
        },
        ["job_id"],
        meta=APP_ONLY,
    ),
    _tool(
        "monitor_get_diff",
        "按需读取指定任务的最新 diff 与验收摘要",
        {"job_id": {"type": "string"}},
        ["job_id"],
        meta=APP_ONLY,
    ),
    _tool(
        "monitor_cancel_job",
        "急停正在运行的 Codex 任务进程树",
        {"job_id": {"type": "string"}},
        ["job_id"],
        meta=APP_ONLY,
    ),
    _tool(
        "monitor_get_prefs",
        "读取当前可用的 Codex 模型列表、默认配置与用户在指挥台选定的模型/思考强度",
        {},
        [],
        meta=APP_ONLY,
    ),
    _tool(
        "monitor_set_prefs",
        "保存用户在指挥台选定的 Codex 模型与思考强度（空字符串表示继承 config.toml 默认值）",
        {
            "model": {"type": "string"},
            "reasoning_effort": {"type": "string"},
        },
        [],
        meta=APP_ONLY,
    ),
]


def _pick_default_job(jobs: list[dict[str, Any]], requested: str = "") -> str:
    if requested:
        return requested
    for j in jobs:
        if j.get("status") in ("running", "starting", "reworking", "awaiting_review"):
            return j["job_id"]
    return jobs[0]["job_id"] if jobs else ""


def _invoke(name: str, args: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    if name == "open_codex_monitor":
        jobs = cr.list_jobs(40)
        requested = str(args.get("job_id") or "").strip()
        active_id = _pick_default_job(jobs, requested)
        events: list[dict[str, Any]] = []
        meta: dict[str, Any] | None = None
        if active_id:
            try:
                jdir = cr.job_dir_for(active_id)
                meta = cr.read_meta(jdir)
                meta["elapsed_sec"] = cr._elapsed_sec(meta)
                events = cr.read_transcript(jdir, after_seq=0, limit=200)
            except Exception:
                meta = None
                events = []
        text = (
            f"已打开「Codex 指挥台」，当前聚焦任务：{active_id}（共 {len(jobs)} 条历史记录）。"
            if active_id
            else "已打开「Codex 指挥台」，当前暂无派单记录。"
        )
        prefs_info = cr.get_prefs_bundle()
        return text, {
            "active_job_id": active_id,
            "jobs": jobs,
            "meta": meta,
            "events": events,
            "prefs_info": prefs_info,
        }

    if name == "monitor_list_jobs":
        jobs = cr.list_jobs(40)
        return f"共 {len(jobs)} 条任务", {"jobs": jobs}

    if name == "monitor_poll":
        jid = str(args.get("job_id") or "").strip()
        after = int(args.get("after_seq") or 0)
        jdir = cr.job_dir_for(jid)
        meta = cr.read_meta(jdir)
        meta["elapsed_sec"] = cr._elapsed_sec(meta)
        events = cr.read_transcript(jdir, after_seq=after, limit=300)
        return f"{jid} +{len(events)}", {"meta": meta, "events": events}

    if name == "monitor_get_diff":
        jid = str(args.get("job_id") or "").strip()
        jdir = cr.job_dir_for(jid)
        pack = cr.build_diff_pack(jdir)
        diff_text = ""
        truncated = False
        diff_path = pack.get("diff_patch_path") or ""
        if diff_path and Path(diff_path).is_file():
            raw = Path(diff_path).read_bytes()
            diff_text = raw[: cr.MAX_UI_DIFF_BYTES].decode("utf-8", errors="replace")
            truncated = len(raw) > cr.MAX_UI_DIFF_BYTES
        return f"{jid} diff ({pack.get('diff_bytes', 0)} bytes)", {
            "pack": pack,
            "diff_text": diff_text,
            "truncated": truncated,
        }

    if name == "monitor_cancel_job":
        jid = str(args.get("job_id") or "").strip()
        res = cr.cancel_job(jid)
        return res.get("message") or ("已发送急停指令" if res.get("ok") else "急停失败"), res

    if name == "monitor_get_prefs":
        info = cr.get_prefs_bundle()
        eff = info["effective"]
        return f"当前生效：{eff['model']} / {eff['reasoning_effort'] or '默认'}", info

    if name == "monitor_set_prefs":
        info = cr.save_prefs(
            model=args["model"] if "model" in args else None,
            reasoning_effort=args["reasoning_effort"] if "reasoning_effort" in args else None,
        )
        eff = info["effective"]
        return f"已保存：{eff['model']} / {eff['reasoning_effort'] or '默认'}", info

    raise ValueError(f"未知工具: {name}")


def _read_ui_html() -> str:
    if not cr.UI_HTML_PATH.is_file():
        return (
            "<!doctype html><html lang='zh-CN'><meta charset='utf-8'>"
            "<body><p>ui/monitor.html 尚未构建。</p></body></html>"
        )
    return cr.UI_HTML_PATH.read_text(encoding="utf-8")


def dispatch(req: dict[str, Any]) -> dict[str, Any]:
    method = req.get("method", "")
    params = req.get("params") or {}

    if method == "initialize":
        ver = params.get("protocolVersion")
        return {
            "protocolVersion": ver if ver in SUPPORTED_VERSIONS else SUPPORTED_VERSIONS[0],
            "capabilities": {"tools": {}, "resources": {}},
            "serverInfo": {"name": "codex-orchestrator-monitor", "version": "1.0.0"},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": TOOLS}
    if method == "resources/list":
        return {
            "resources": [
                {
                    "uri": UI_URI,
                    "name": "Codex 指挥台",
                    "description": "实时查看 Antigravity 与 Codex 的沟通时间轴、diff 与急停控制。",
                    "mimeType": UI_MIME,
                    "_meta": {"ui": {"prefersBorder": False}},
                }
            ]
        }
    if method == "resources/templates/list":
        return {"resourceTemplates": []}
    if method == "resources/read":
        uri = params.get("uri")
        if uri != UI_URI:
            raise KeyError(f"未知资源: {uri}")
        return {
            "contents": [
                {
                    "uri": UI_URI,
                    "mimeType": UI_MIME,
                    "text": _read_ui_html(),
                    "_meta": {"ui": {"prefersBorder": False}},
                }
            ]
        }
    if method == "tools/call":
        try:
            text, data = _invoke(str(params.get("name") or ""), params.get("arguments") or {})
            return {
                "content": [{"type": "text", "text": text}],
                "structuredContent": data,
            }
        except Exception as exc:
            return {"isError": True, "content": [{"type": "text", "text": str(exc)}]}

    raise KeyError(f"Unsupported method: {method}")


def main() -> None:
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    for line in sys.stdin:
        stripped = line.strip()
        if not stripped:
            continue
        req: dict[str, Any] = {}
        try:
            req = json.loads(stripped)
            if "id" not in req:
                continue
            reply: dict[str, Any] = {"result": dispatch(req)}
        except KeyError as exc:
            reply = {"error": {"code": -32601, "message": str(exc)}}
        except Exception as exc:
            reply = {"error": {"code": -32603, "message": str(exc)}}
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": req.get("id"), **reply}, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
