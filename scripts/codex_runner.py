#!/usr/bin/env python3
"""Zero-dependency Codex orchestrator engine for Antigravity.

Wraps OpenAI Codex CLI (`codex exec --json` / `codex exec resume` / `codex review`)
with dynamic WindowsAppx binary discovery, baseline git snapshots, unified live
bidirectional `transcript.jsonl` logging, safe process-tree cancellation, and an
optional localhost HTTP/SSE mirror server for secondary displays.
"""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import tomllib
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, urlparse

if sys.platform == "win32":
    import msvcrt

    CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
else:
    import fcntl

    CREATE_NO_WINDOW = 0

PLUGIN_ROOT = Path(__file__).resolve().parent.parent
SCHEMA_PATH = PLUGIN_ROOT / "schemas" / "codex_report.schema.json"
UI_HTML_PATH = PLUGIN_ROOT / "ui" / "monitor.html"
STATE_ROOT = Path(
    os.environ.get("CODEX_ORCH_HOME")
    or (Path(os.environ.get("LOCALAPPDATA") or (Path.home() / ".local" / "share")) / "codex-orchestrator")
)
JOBS_DIR = STATE_ROOT / "jobs"
PREFS_PATH = STATE_ROOT / "prefs.json"
CODEX_HOME_DIR = Path(os.environ.get("CODEX_HOME") or (Path.home() / ".codex"))
CODEX_CONFIG_PATH = CODEX_HOME_DIR / "config.toml"
CODEX_MODELS_CACHE_PATH = CODEX_HOME_DIR / "models_cache.json"

EFFORT_CHOICES = ["minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"]
SLUG_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,80}$")

JOB_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$")
MAX_DIFF_FILE_BYTES = 2 * 1024 * 1024
MAX_UI_DIFF_BYTES = 220 * 1024
MAX_BODY_CHARS = 6000


def now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="milliseconds")


def ensure_jobs_dir() -> Path:
    JOBS_DIR.mkdir(parents=True, exist_ok=True)
    return JOBS_DIR


def validate_job_id(job_id: str) -> str:
    if not job_id or not JOB_ID_RE.match(job_id):
        raise ValueError(f"非法 job_id: {job_id!r}（仅允许字母、数字、点、下划线和连字符）")
    return job_id


def default_job_id(label: str = "task") -> str:
    ts = datetime.now().strftime("%Y%m%d-%H%M%S")
    slug = re.sub(r"[^A-Za-z0-9]+", "-", label).strip("-").lower()[:24] or "task"
    return f"{ts}-{slug}"


def job_dir_for(job_id: str) -> Path:
    validate_job_id(job_id)
    return ensure_jobs_dir() / job_id


def _truncate(text: str, limit: int = MAX_BODY_CHARS) -> str:
    if len(text) <= limit:
        return text
    return text[:limit] + f"\n... [已截断，总计 {len(text)} 字符]"


@contextlib.contextmanager
def file_lock(lock_path: Path, timeout_sec: float = 5.0):
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    fh = open(lock_path, "a+b")
    try:
        fh.seek(0)
        if fh.tell() == 0 and lock_path.stat().st_size == 0:
            fh.write(b"0")
            fh.flush()
        deadline = time.monotonic() + timeout_sec
        while True:
            try:
                if sys.platform == "win32":
                    fh.seek(0)
                    msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise TimeoutError(f"无法获取文件锁: {lock_path}")
                time.sleep(0.02)
        yield
    finally:
        try:
            if sys.platform == "win32":
                fh.seek(0)
                msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
        except OSError:
            pass
        fh.close()


def _atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def read_meta(job_dir: Path) -> dict[str, Any]:
    meta_path = job_dir / "meta.json"
    if not meta_path.exists():
        raise FileNotFoundError(f"未找到任务元数据: {meta_path}")
    return json.loads(meta_path.read_text(encoding="utf-8"))


def save_meta(job_dir: Path, data: dict[str, Any]) -> None:
    data["updated_at"] = now_iso()
    with file_lock(job_dir / ".state.lock"):
        _atomic_write_json(job_dir / "meta.json", data)


def update_meta(job_dir: Path, updater: Callable[[dict[str, Any]], None]) -> dict[str, Any]:
    with file_lock(job_dir / ".state.lock"):
        meta_path = job_dir / "meta.json"
        data = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
        updater(data)
        data["updated_at"] = now_iso()
        _atomic_write_json(meta_path, data)
        return data


def append_event(
    job_dir: Path,
    *,
    speaker: str,
    kind: str,
    title: str,
    body: str = "",
    round_num: int | None = None,
    upsert_key: str | None = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    job_dir.mkdir(parents=True, exist_ok=True)
    seq_path = job_dir / ".seq"
    transcript_path = job_dir / "transcript.jsonl"
    with file_lock(job_dir / ".transcript.lock"):
        seq = 0
        if seq_path.exists():
            try:
                seq = int(seq_path.read_text(encoding="utf-8").strip() or "0")
            except ValueError:
                seq = 0
        seq += 1
        entry = {
            "seq": seq,
            "ts": now_iso(),
            "round": round_num if round_num is not None else 0,
            "speaker": speaker,
            "kind": kind,
            "title": title,
            "body": _truncate(body),
            "upsert_key": upsert_key,
            "meta": meta or {},
        }
        line = json.dumps(entry, ensure_ascii=False) + "\n"
        with open(transcript_path, "a", encoding="utf-8", newline="\n") as fh:
            fh.write(line)
            fh.flush()
        seq_path.write_text(str(seq), encoding="utf-8")
        return entry


def read_transcript(job_dir: Path, after_seq: int = 0, limit: int = 500) -> list[dict[str, Any]]:
    transcript_path = job_dir / "transcript.jsonl"
    if not transcript_path.exists():
        return []
    out: list[dict[str, Any]] = []
    with open(transcript_path, "r", encoding="utf-8", errors="replace") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                item = json.loads(line)
            except json.JSONDecodeError:
                continue
            if int(item.get("seq", 0)) > after_seq:
                out.append(item)
                if len(out) >= limit:
                    break
    return out


def list_jobs(limit: int = 30) -> list[dict[str, Any]]:
    ensure_jobs_dir()
    items: list[dict[str, Any]] = []
    for p in JOBS_DIR.iterdir():
        if not p.is_dir():
            continue
        meta_file = p / "meta.json"
        if not meta_file.exists():
            continue
        try:
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
        except Exception:
            continue
        seq = 0
        seq_file = p / ".seq"
        if seq_file.exists():
            try:
                seq = int(seq_file.read_text(encoding="utf-8").strip() or "0")
            except ValueError:
                seq = 0
        items.append(
            {
                "job_id": meta.get("job_id", p.name),
                "title": meta.get("title") or p.name,
                "status": meta.get("status", "unknown"),
                "phase": meta.get("phase", ""),
                "round": meta.get("round", 0),
                "max_rounds": meta.get("max_rounds", 3),
                "cwd": meta.get("cwd", ""),
                "effective_cwd": meta.get("effective_cwd") or meta.get("cwd", ""),
                "worktree": bool(meta.get("worktree")),
                "worktree_branch": meta.get("worktree_branch", ""),
                "thread_id": meta.get("thread_id", ""),
                "sandbox": meta.get("sandbox", ""),
                "model": meta.get("model", ""),
                "reasoning_effort": meta.get("reasoning_effort", ""),
                "usage": meta.get("usage", {}),
                "elapsed_sec": _elapsed_sec(meta),
                "created_at": meta.get("created_at", ""),
                "updated_at": meta.get("updated_at", ""),
                "last_seq": seq,
                "exit_code": meta.get("exit_code"),
            }
        )
    items.sort(key=lambda x: x.get("updated_at") or x.get("created_at") or "", reverse=True)
    return items[:limit]


def _elapsed_sec(meta: dict[str, Any]) -> float:
    started = meta.get("started_epoch")
    if not started:
        return float(meta.get("elapsed_sec") or 0)
    if meta.get("status") in ("running", "starting"):
        return round(max(0.0, time.time() - float(started)), 1)
    return float(meta.get("elapsed_sec") or 0)


def _run_text(cmd: list[str], *, cwd: str | None = None, timeout: float = 15.0) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        cmd,
        cwd=cwd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        creationflags=CREATE_NO_WINDOW,
    )


def _is_sandbox_bin(path: str) -> bool:
    return ".sandbox-bin" in path.lower().replace("/", "\\")


def resolve_codex_bin() -> dict[str, str]:
    env_bin = os.environ.get("CODEX_BIN", "").strip()
    if env_bin and Path(env_bin).is_file():
        return {"bin": env_bin, "source": "env"}

    which_bin = shutil.which("codex")
    if which_bin and not _is_sandbox_bin(which_bin):
        return {"bin": which_bin, "source": "path"}

    if sys.platform == "win32":
        ps = shutil.which("pwsh") or shutil.which("powershell")
        if ps:
            script = (
                "$p = Get-AppxPackage OpenAI.Codex -ErrorAction SilentlyContinue "
                "| Sort-Object Version -Descending | Select-Object -First 1; "
                "if ($p -and $p.InstallLocation) { "
                "$c = Join-Path $p.InstallLocation 'app\\resources\\codex.exe'; "
                "if (Test-Path $c) { Write-Output $c } }"
            )
            res = _run_text([ps, "-NoProfile", "-Command", script], timeout=15)
            candidate = res.stdout.strip().splitlines()
            if candidate and Path(candidate[-1].strip()).is_file():
                return {"bin": candidate[-1].strip(), "source": "appx"}

    raise FileNotFoundError(
        "未找到可用的 codex.exe（已排除旧版 .sandbox-bin）。请确认已安装 Codex Desktop 或设置 CODEX_BIN。"
    )


def read_codex_config_summary() -> dict[str, Any]:
    if not CODEX_CONFIG_PATH.exists():
        return {}
    try:
        raw = tomllib.loads(CODEX_CONFIG_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {}
    return {
        "model": raw.get("model"),
        "model_reasoning_effort": raw.get("model_reasoning_effort"),
        "sandbox_mode": raw.get("sandbox_mode"),
        "web_search": raw.get("web_search"),
        "has_node_repl_mcp": "node_repl" in (raw.get("mcp_servers") or {}),
        "has_notify_hook": bool(raw.get("notify")),
    }


def load_available_models() -> list[dict[str, Any]]:
    models: list[dict[str, Any]] = []
    if CODEX_MODELS_CACHE_PATH.is_file():
        try:
            raw = json.loads(CODEX_MODELS_CACHE_PATH.read_text(encoding="utf-8"))
            items = raw.get("models") if isinstance(raw, dict) else raw
            if isinstance(items, list):
                for m in items:
                    if not isinstance(m, dict):
                        continue
                    if m.get("visibility") not in (None, "list", "visible"):
                        continue
                    slug = str(m.get("slug") or "").strip()
                    if not slug:
                        continue
                    levels = []
                    for lv in m.get("supported_reasoning_levels") or []:
                        eff = lv.get("effort") if isinstance(lv, dict) else lv
                        if isinstance(eff, str) and eff.strip() and eff.strip() not in levels:
                            levels.append(eff.strip())
                    models.append(
                        {
                            "slug": slug,
                            "display_name": str(m.get("display_name") or slug),
                            "default_effort": str(m.get("default_reasoning_level") or ""),
                            "efforts": levels or ["low", "medium", "high", "xhigh", "max"],
                        }
                    )
        except Exception:
            pass
    if not models:
        cfg = read_codex_config_summary()
        fallback = str(cfg.get("model") or "gpt-6.3-astra")
        models.append(
            {
                "slug": fallback,
                "display_name": fallback,
                "default_effort": str(cfg.get("model_reasoning_effort") or "high"),
                "efforts": ["low", "medium", "high", "xhigh", "max", "ultra"],
            }
        )
    return models


def read_prefs() -> dict[str, Any]:
    if not PREFS_PATH.is_file():
        return {"model": "", "reasoning_effort": "", "updated_at": ""}
    try:
        raw = json.loads(PREFS_PATH.read_text(encoding="utf-8"))
        return {
            "model": str(raw.get("model") or "").strip(),
            "reasoning_effort": str(raw.get("reasoning_effort") or "").strip(),
            "updated_at": str(raw.get("updated_at") or ""),
        }
    except Exception:
        return {"model": "", "reasoning_effort": "", "updated_at": ""}


def save_prefs(model: str | None = None, reasoning_effort: str | None = None) -> dict[str, Any]:
    cur = read_prefs()
    next_model = cur["model"] if model is None else str(model).strip()
    next_effort = cur["reasoning_effort"] if reasoning_effort is None else str(reasoning_effort).strip()

    if next_model and not SLUG_RE.match(next_model):
        raise ValueError(f"非法模型标识: {next_model!r}")
    if next_effort and next_effort not in EFFORT_CHOICES:
        raise ValueError(f"不支持的思考强度: {next_effort!r}（可选：{', '.join(EFFORT_CHOICES)}）")

    # Auto-validate effort against the effective model's supported list if known
    models = load_available_models()
    cfg = read_codex_config_summary()
    eff_model_slug = next_model or str(cfg.get("model") or "")
    matched = next((m for m in models if m["slug"] == eff_model_slug), None)
    if matched and next_effort and matched.get("efforts") and next_effort not in matched["efforts"]:
        next_effort = ""

    data = {
        "model": next_model,
        "reasoning_effort": next_effort,
        "updated_at": now_iso(),
    }
    STATE_ROOT.mkdir(parents=True, exist_ok=True)
    with file_lock(STATE_ROOT / ".prefs.lock"):
        _atomic_write_json(PREFS_PATH, data)
    return get_prefs_bundle()


def resolve_effective_effort(model_slug: str, pref_effort: str, cfg_effort: str, models: list[dict[str, Any]]) -> tuple[str, bool]:
    """Return (effective_effort, must_pass_explicitly).

    If the user picked a model that does not support config.toml's default
    reasoning effort (e.g., gpt-6-luna vs config.toml's ultra), fall back to the
    model's own default_effort and pass it explicitly to Codex CLI.
    """
    matched = next((m for m in models if m["slug"] == model_slug), None)
    supported = (matched or {}).get("efforts") or []
    if pref_effort:
        if not supported or pref_effort in supported:
            return pref_effort, True
    if cfg_effort:
        if not supported or cfg_effort in supported:
            return cfg_effort, False
        fallback = str((matched or {}).get("default_effort") or (supported[-1] if supported else ""))
        return fallback, bool(fallback)
    fallback = str((matched or {}).get("default_effort") or "")
    return fallback, False


def get_prefs_bundle() -> dict[str, Any]:
    prefs = read_prefs()
    cfg = read_codex_config_summary()
    models = load_available_models()
    def_model = str(cfg.get("model") or (models[0]["slug"] if models else ""))
    def_effort = str(cfg.get("model_reasoning_effort") or "")
    eff_model = prefs["model"] or def_model
    eff_effort, _ = resolve_effective_effort(eff_model, prefs["reasoning_effort"], def_effort, models)
    model_def_effort, _ = resolve_effective_effort(eff_model, "", def_effort, models)
    return {
        "prefs": prefs,
        "defaults": {
            "model": def_model,
            "reasoning_effort": def_effort,
            "model_default_effort": model_def_effort,
            "sandbox_mode": str(cfg.get("sandbox_mode") or ""),
        },
        "effective": {
            "model": eff_model,
            "reasoning_effort": eff_effort,
        },
        "models": models,
    }


def probe_codex() -> dict[str, Any]:
    resolved = resolve_codex_bin()
    codex_bin = resolved["bin"]
    ver_res = _run_text([codex_bin, "--version"], timeout=15)
    auth_res = _run_text([codex_bin, "login", "status"], timeout=15)
    auth_text = (auth_res.stdout + "\n" + auth_res.stderr).strip()
    auth_ok = auth_res.returncode == 0 and "not logged in" not in auth_text.lower()
    prefs_bundle = get_prefs_bundle()
    return {
        "bin": codex_bin,
        "source": resolved["source"],
        "version": ver_res.stdout.strip() or ver_res.stderr.strip(),
        "auth_ok": auth_ok,
        "auth_status": auth_text,
        "config": read_codex_config_summary(),
        "prefs": prefs_bundle["prefs"],
        "effective_prefs": prefs_bundle["effective"],
        "available_models_count": len(prefs_bundle["models"]),
        "state_root": str(STATE_ROOT),
        "schema_exists": SCHEMA_PATH.is_file(),
        "ui_html_exists": UI_HTML_PATH.is_file(),
    }


def _parse_worktree_list(text: str) -> list[dict[str, str]]:
    entries: list[dict[str, str]] = []
    cur: dict[str, str] = {}
    for line in text.splitlines():
        line = line.strip()
        if not line:
            if cur:
                entries.append(cur)
                cur = {}
            continue
        if " " in line:
            k, v = line.split(" ", 1)
            cur[k] = v
        else:
            cur[line] = "true"
    if cur:
        entries.append(cur)
    return entries


def _norm_path(p: str) -> str:
    try:
        return os.path.normcase(os.path.abspath(p))
    except Exception:
        return p.lower()


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def capture_baseline(cwd: str) -> dict[str, Any]:
    res = _run_text(["git", "rev-parse", "--show-toplevel"], cwd=cwd, timeout=10)
    if res.returncode != 0:
        return {"is_git": False, "cwd": str(Path(cwd).resolve()), "captured_at": now_iso()}
    toplevel = res.stdout.strip()
    branch = _run_text(["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=toplevel).stdout.strip()
    head = _run_text(["git", "rev-parse", "HEAD"], cwd=toplevel).stdout.strip()
    status_out = _run_text(["git", "status", "--porcelain=v1", "-uall"], cwd=toplevel).stdout
    wt_out = _run_text(["git", "worktree", "list", "--porcelain"], cwd=toplevel).stdout

    dirty_files: dict[str, dict[str, Any]] = {}
    for line in status_out.splitlines()[:200]:
        if len(line) < 4:
            continue
        code = line[:2]
        rel = line[3:].split(" -> ")[-1].strip('"')
        full = Path(toplevel) / rel
        info: dict[str, Any] = {"code": code}
        if full.is_file() and full.stat().st_size < 1024 * 1024:
            with contextlib.suppress(OSError):
                info["sha256"] = _sha256_file(full)
        dirty_files[rel] = info

    return {
        "is_git": True,
        "toplevel": toplevel,
        "branch": branch,
        "head": head,
        "dirty_files": dirty_files,
        "worktrees": _parse_worktree_list(wt_out),
        "captured_at": now_iso(),
    }


def detect_worktree_if_created(baseline: dict[str, Any], events_path: Path | None = None) -> dict[str, str] | None:
    if not baseline.get("is_git"):
        return None
    toplevel = baseline["toplevel"]
    before = {_norm_path(w["worktree"]) for w in baseline.get("worktrees", []) if "worktree" in w}
    wt_out = _run_text(["git", "worktree", "list", "--porcelain"], cwd=toplevel).stdout
    after_list = _parse_worktree_list(wt_out)
    new_wts = [w for w in after_list if w.get("worktree") and _norm_path(w["worktree"]) not in before]
    if not new_wts:
        return None
    if len(new_wts) == 1:
        return new_wts[0]
    if events_path and events_path.exists():
        raw = events_path.read_text(encoding="utf-8", errors="replace").lower()
        for w in new_wts:
            if w["worktree"].lower() in raw or w["worktree"].replace("\\", "/").lower() in raw:
                return w
    new_wts.sort(key=lambda w: Path(w["worktree"]).stat().st_mtime if Path(w["worktree"]).exists() else 0, reverse=True)
    return new_wts[0]


def _make_untracked_patch(root: Path, rel: str) -> str:
    full = root / rel
    if not full.is_file():
        return ""
    size = full.stat().st_size
    if size > 64 * 1024:
        return f"diff --git a/{rel} b/{rel}\nnew file mode 100644\n--- /dev/null\n+++ b/{rel}\n@@ [新文件过大跳过预览: {size} 字节]\n"
    raw = full.read_bytes()
    if b"\x00" in raw[:4096]:
        return f"diff --git a/{rel} b/{rel}\nnew file mode 100644\nBinary file ({size} bytes)\n"
    text = raw.decode("utf-8", errors="replace").splitlines()
    added = "\n".join("+" + ln for ln in text)
    return (
        f"diff --git a/{rel} b/{rel}\n"
        f"new file mode 100644\n"
        f"--- /dev/null\n"
        f"+++ b/{rel}\n"
        f"@@ -0,0 +1,{len(text)} @@\n"
        f"{added}\n"
    )


def build_diff_pack(job_dir: Path) -> dict[str, Any]:
    meta = read_meta(job_dir)
    baseline_path = job_dir / "baseline.json"
    baseline = json.loads(baseline_path.read_text(encoding="utf-8")) if baseline_path.exists() else {"is_git": False}

    effective_cwd = meta.get("effective_cwd") or meta["cwd"]
    round_num = int(meta.get("round") or 0)
    report_path = job_dir / f"round_{round_num}.report.json"
    report = None
    if report_path.exists():
        raw_report = report_path.read_text(encoding="utf-8", errors="replace").strip()
        if raw_report:
            try:
                report = json.loads(raw_report)
            except json.JSONDecodeError:
                report = {"raw": raw_report}

    pack: dict[str, Any] = {
        "job_id": meta["job_id"],
        "status": meta.get("status"),
        "phase": meta.get("phase"),
        "round": round_num,
        "thread_id": meta.get("thread_id", ""),
        "cwd": meta.get("cwd", ""),
        "effective_cwd": effective_cwd,
        "worktree": bool(meta.get("worktree")),
        "worktree_branch": meta.get("worktree_branch", ""),
        "exit_code": meta.get("exit_code"),
        "elapsed_sec": _elapsed_sec(meta),
        "usage": meta.get("usage", {}),
        "report": report,
        "is_git": bool(baseline.get("is_git")),
        "changed_files": [],
        "baseline_dirty_overlap": [],
        "status_short": "",
        "diff_stat": "",
        "diff_patch_path": "",
        "diff_bytes": 0,
    }

    if not baseline.get("is_git"):
        return pack

    if not Path(effective_cwd).exists():
        pack["status_short"] = f"工作目录不存在: {effective_cwd}"
        return pack

    base_ref = "HEAD"
    if not meta.get("worktree") and baseline.get("head"):
        base_ref = baseline["head"]

    status_res = _run_text(["git", "status", "--short", "-uall"], cwd=effective_cwd, timeout=15)
    diff_stat_res = _run_text(["git", "diff", "--stat", base_ref], cwd=effective_cwd, timeout=15)
    diff_res = _run_text(["git", "diff", base_ref], cwd=effective_cwd, timeout=20)
    untracked_res = _run_text(["git", "ls-files", "--others", "--exclude-standard"], cwd=effective_cwd, timeout=15)

    patch_parts = [diff_res.stdout]
    untracked_files = [ln.strip() for ln in untracked_res.stdout.splitlines() if ln.strip()]
    baseline_dirty = baseline.get("dirty_files") or {}
    root = Path(effective_cwd)

    new_untracked: list[str] = []
    for rel in untracked_files:
        norm_rel = rel.replace("\\", "/")
        if not meta.get("worktree") and norm_rel in baseline_dirty:
            prev_sha = baseline_dirty[norm_rel].get("sha256")
            full = root / rel
            if prev_sha and full.is_file() and full.stat().st_size < 1024 * 1024:
                if _sha256_file(full) == prev_sha:
                    continue
        new_untracked.append(norm_rel)
        patch_parts.append(_make_untracked_patch(root, rel))

    full_patch = "\n".join(p for p in patch_parts if p)
    patch_bytes = full_patch.encode("utf-8", errors="replace")
    if len(patch_bytes) > MAX_DIFF_FILE_BYTES:
        full_patch = patch_bytes[:MAX_DIFF_FILE_BYTES].decode("utf-8", errors="ignore") + "\n... [diff 已截断至 2MB]\n"
        patch_bytes = full_patch.encode("utf-8")

    diff_file = job_dir / "diff.patch"
    diff_file.write_bytes(patch_bytes)

    changed_names_res = _run_text(["git", "diff", "--name-only", base_ref], cwd=effective_cwd, timeout=15)
    changed_files = sorted({ln.strip().replace("\\", "/") for ln in changed_names_res.stdout.splitlines() if ln.strip()} | set(new_untracked))
    overlap = sorted(f for f in changed_files if not meta.get("worktree") and f in baseline_dirty)

    pack.update(
        {
            "status_short": status_res.stdout.strip(),
            "diff_stat": diff_stat_res.stdout.strip(),
            "changed_files": changed_files,
            "new_untracked": new_untracked,
            "baseline_dirty_overlap": overlap,
            "diff_patch_path": str(diff_file),
            "diff_bytes": len(patch_bytes),
        }
    )
    return pack


def _extract_command_info(item: dict[str, Any]) -> tuple[str, str]:
    cmd = item.get("command") or item.get("cmd") or ""
    if isinstance(cmd, list):
        cmd = " ".join(str(x) for x in cmd)
    exit_code = item.get("exit_code")
    status = item.get("status", "")
    output = item.get("aggregated_output") or item.get("output") or ""
    if isinstance(output, dict):
        output = json.dumps(output, ensure_ascii=False, indent=2)
    head = cmd.strip().replace("\n", " ")
    if len(head) > 90:
        head = head[:90] + "..."
    if exit_code is not None:
        title = f"命令：{head} (exit {exit_code})"
    elif status == "in_progress":
        title = f"命令执行中：{head}"
    else:
        title = f"命令：{head}"
    body = f"$ {cmd}\n\n{output}".strip() if cmd else str(output)
    return title, body


def _extract_file_change_info(item: dict[str, Any]) -> tuple[str, str]:
    changes = item.get("changes") or item.get("files") or []
    lines: list[str] = []
    for ch in changes:
        if isinstance(ch, dict):
            path = ch.get("path") or ch.get("file") or ""
            kind = ch.get("kind") or ch.get("type") or "modify"
            lines.append(f"[{kind}] {path}")
        else:
            lines.append(str(ch))
    summary = f"文件变更（{len(lines)} 个）" if lines else "文件变更"
    if lines:
        summary += "：" + ", ".join(Path(ln.split("] ", 1)[-1]).name for ln in lines[:3])
        if len(lines) > 3:
            summary += f" 等"
    return summary, "\n".join(lines)


def _parse_report_obj(text: str) -> tuple[str, str, dict[str, Any]] | None:
    stripped = text.strip()
    if not (stripped.startswith("{") and stripped.endswith("}")):
        return None
    try:
        obj = json.loads(stripped)
    except json.JSONDecodeError:
        return None
    if not isinstance(obj, dict) or "summary" not in obj or "status" not in obj:
        return None
    lines = [f"状态：{obj.get('status')}", f"摘要：{obj.get('summary')}"]
    files = obj.get("changed_files") or []
    if files:
        lines.append("\n改动文件：\n" + "\n".join(f"- {f}" for f in files))
    cmds = obj.get("commands_run") or []
    if cmds:
        lines.append("\n自测命令：\n" + "\n".join(f"- `{c.get('command')}` (exit {c.get('exit_code')}): {c.get('summary')}" for c in cmds))
    notes = obj.get("verification_notes")
    if notes:
        lines.append(f"\n验证说明：{notes}")
    risks = obj.get("open_risks") or []
    if risks:
        lines.append("\n遗留风险：\n" + "\n".join(f"- {r}" for r in risks))
    return f"回执报告 ({obj.get('status')})", "\n".join(lines), obj


def _handle_codex_event(job_dir: Path, round_num: int, ev: dict[str, Any], meta_ref: dict[str, Any]) -> None:
    etype = ev.get("type", "")

    if etype == "thread.started":
        tid = ev.get("thread_id") or ev.get("session_id") or ""
        if tid:
            def _set_tid(m: dict[str, Any]) -> None:
                m["thread_id"] = tid
                m["phase"] = "running"
            update_meta(job_dir, _set_tid)
            meta_ref["thread_id"] = tid
            append_event(
                job_dir,
                speaker="system",
                kind="status",
                title=f"Codex 会话已建立：{tid}",
                body=f"第 {round_num} 轮开始执行（后续返修将沿用此 thread_id）。",
                round_num=round_num,
                meta={"thread_id": tid},
            )
        return

    if etype == "turn.started":
        update_meta(job_dir, lambda m: m.__setitem__("phase", "thinking"))
        return

    if etype == "turn.completed":
        usage = ev.get("usage") or {}
        if usage:
            def _add_usage(m: dict[str, Any]) -> None:
                u = m.setdefault("usage", {"input_tokens": 0, "cached_input_tokens": 0, "output_tokens": 0})
                for k in ("input_tokens", "cached_input_tokens", "output_tokens"):
                    if isinstance(usage.get(k), (int, float)):
                        u[k] = int(u.get(k, 0)) + int(usage[k])
                m["phase"] = "turn_completed"
            update_meta(job_dir, _add_usage)
            append_event(
                job_dir,
                speaker="system",
                kind="status",
                title=f"第 {round_num} 轮执行完成（本轮输入 {usage.get('input_tokens', 0)} / 输出 {usage.get('output_tokens', 0)} tokens）",
                body="",
                round_num=round_num,
                meta={"usage": usage},
            )
        return

    if etype in ("turn.failed", "error"):
        err = ev.get("error") or ev.get("message") or json.dumps(ev, ensure_ascii=False)
        if isinstance(err, dict):
            err = err.get("message") or json.dumps(err, ensure_ascii=False)
        err_str = str(err)
        # Deduplicate turn.failed repeating the exact same preceding error event.
        if etype == "turn.failed" and meta_ref.get("last_error") == err_str:
            return
        meta_ref["last_error"] = err_str
        append_event(
            job_dir,
            speaker="system",
            kind="error",
            title=f"Codex 报错：{err_str[:100]}",
            body=err_str,
            round_num=round_num,
        )
        return

    if etype in ("item.started", "item.updated", "item.completed"):
        item = ev.get("item") or {}
        itype = item.get("type", "")
        item_id = item.get("id") or f"{itype}-{time.monotonic_ns()}"
        ukey = f"r{round_num}:{item_id}"
        is_done = etype == "item.completed"

        if itype == "command_execution":
            title, body = _extract_command_info(item)
            update_meta(job_dir, lambda m: m.__setitem__("phase", title[:120]))
            append_event(
                job_dir,
                speaker="codex",
                kind="command",
                title=title,
                body=body,
                round_num=round_num,
                upsert_key=ukey,
                meta={"status": item.get("status", "completed" if is_done else "in_progress"), "exit_code": item.get("exit_code")},
            )
        elif itype == "file_change":
            title, body = _extract_file_change_info(item)
            update_meta(job_dir, lambda m: m.__setitem__("phase", title[:120]))
            append_event(
                job_dir,
                speaker="codex",
                kind="file_change",
                title=title,
                body=body,
                round_num=round_num,
                upsert_key=ukey,
                meta={"status": item.get("status", "completed" if is_done else "in_progress")},
            )
        elif itype == "reasoning":
            text = (item.get("text") or "").strip()
            if text:
                append_event(
                    job_dir,
                    speaker="codex",
                    kind="reasoning",
                    title="Codex 思考摘要",
                    body=text,
                    round_num=round_num,
                    upsert_key=ukey,
                )
        elif itype == "agent_message":
            text = (item.get("text") or "").strip()
            if text:
                parsed = _parse_report_obj(text)
                if parsed:
                    title, body, report_obj = parsed
                    append_event(
                        job_dir,
                        speaker="codex",
                        kind="report",
                        title=title,
                        body=body,
                        round_num=round_num,
                        upsert_key=ukey,
                        meta={"report": report_obj},
                    )
                else:
                    append_event(
                        job_dir,
                        speaker="codex",
                        kind="message",
                        title="Codex 消息",
                        body=text,
                        round_num=round_num,
                        upsert_key=ukey,
                    )
        elif itype == "mcp_tool_call":
            srv = item.get("server", "")
            tool = item.get("tool", "")
            status = item.get("status", "completed" if is_done else "in_progress")
            append_event(
                job_dir,
                speaker="codex",
                kind="command",
                title=f"MCP 工具：{srv}.{tool} ({status})",
                body=json.dumps(item.get("arguments") or {}, ensure_ascii=False, indent=2),
                round_num=round_num,
                upsert_key=ukey,
            )
        elif itype == "web_search":
            q = item.get("query", "")
            append_event(
                job_dir,
                speaker="codex",
                kind="message",
                title=f"网页检索：{q[:80]}",
                body=q,
                round_num=round_num,
                upsert_key=ukey,
            )
        elif itype == "todo_list":
            todos = item.get("items") or []
            lines = [f"{'[x]' if t.get('completed') else '[ ]'} {t.get('text', '')}" for t in todos if isinstance(t, dict)]
            append_event(
                job_dir,
                speaker="codex",
                kind="message",
                title=f"Codex 内部清单（{sum(1 for t in todos if isinstance(t, dict) and t.get('completed'))}/{len(todos)}）",
                body="\n".join(lines),
                round_num=round_num,
                upsert_key=ukey,
            )
        elif itype == "error":
            msg = item.get("message") or json.dumps(item, ensure_ascii=False)
            sev = str(item.get("severity") or "error").lower()
            is_warn = sev == "warning"
            append_event(
                job_dir,
                speaker="system",
                kind="note" if is_warn else "error",
                title=(f"配置提示：{str(msg)[:80]}" if is_warn else f"事件告警：{str(msg)[:80]}"),
                body=str(msg),
                round_num=round_num,
                upsert_key=ukey,
                meta={"severity": sev},
            )
        elif is_done:
            append_event(
                job_dir,
                speaker="codex",
                kind="message",
                title=f"Codex 事件：{itype or etype}",
                body=json.dumps(item, ensure_ascii=False, indent=2),
                round_num=round_num,
                upsert_key=ukey,
            )


def _kill_pid_tree(pid: int, *, verify_codex: bool = True) -> bool:
    if pid <= 0:
        return False
    if sys.platform == "win32":
        if verify_codex:
            chk = _run_text(["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"], timeout=5)
            low = chk.stdout.lower()
            if "codex" not in low:
                return False
        res = _run_text(["taskkill", "/T", "/F", "/PID", str(pid)], timeout=10)
        return res.returncode == 0
    import signal

    try:
        os.kill(pid, signal.SIGTERM)
        return True
    except OSError:
        return False


def cancel_job(job_id: str) -> dict[str, Any]:
    job_dir = job_dir_for(job_id)
    meta = read_meta(job_dir)
    if meta.get("status") not in ("running", "starting"):
        return {"ok": False, "job_id": job_id, "status": meta.get("status"), "message": "任务当前未在运行中。"}
    (job_dir / "cancel.flag").write_text(now_iso(), encoding="utf-8")
    codex_pid = int(meta.get("codex_pid") or 0)
    killed = _kill_pid_tree(codex_pid, verify_codex=True) if codex_pid else False
    append_event(
        job_dir,
        speaker="system",
        kind="status",
        title="收到急停指令" if killed else "已标记急停（进程可能已退出）",
        body=f"已尝试终止 Codex 进程树 PID={codex_pid}，保留 thread_id={meta.get('thread_id') or '无'} 以便随时纠偏续跑。",
        round_num=int(meta.get("round") or 0),
        meta={"killed": killed, "codex_pid": codex_pid},
    )
    if not killed:
        update_meta(job_dir, lambda m: (m.__setitem__("status", "cancelled"), m.__setitem__("phase", "cancelled")))
    return {"ok": True, "job_id": job_id, "killed": killed, "codex_pid": codex_pid, "thread_id": meta.get("thread_id", "")}


def _stream_codex_turn(
    *,
    job_dir: Path,
    argv: list[str],
    prompt_text: str,
    proc_cwd: str,
    round_num: int,
    timeout_sec: int,
    is_worktree_run: bool,
) -> int:
    events_path = job_dir / f"round_{round_num}.events.jsonl"
    stderr_path = job_dir / f"round_{round_num}.stderr.log"
    cancel_flag = job_dir / "cancel.flag"
    if cancel_flag.exists():
        cancel_flag.unlink(missing_ok=True)

    started = time.time()
    update_meta(
        job_dir,
        lambda m: m.update(
            {
                "status": "running",
                "phase": "starting_codex",
                "round": round_num,
                "runner_pid": os.getpid(),
                "started_epoch": started,
            }
        ),
    )

    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"

    proc = subprocess.Popen(
        argv,
        cwd=proc_cwd,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=env,
        creationflags=CREATE_NO_WINDOW,
    )
    update_meta(job_dir, lambda m: m.__setitem__("codex_pid", proc.pid))

    stderr_chunks: list[str] = []

    def _drain_stderr() -> None:
        assert proc.stderr is not None
        with open(stderr_path, "wb") as sfh:
            while True:
                chunk = proc.stderr.read(4096)
                if not chunk:
                    break
                sfh.write(chunk)
                sfh.flush()
                if len(stderr_chunks) < 20:
                    stderr_chunks.append(chunk.decode("utf-8", errors="replace"))

    stderr_thread = threading.Thread(target=_drain_stderr, daemon=True)
    stderr_thread.start()

    timed_out = threading.Event()

    def _on_timeout() -> None:
        timed_out.set()
        _kill_pid_tree(proc.pid, verify_codex=True)

    timer = threading.Timer(timeout_sec, _on_timeout)
    timer.daemon = True
    timer.start()

    meta_ref: dict[str, Any] = {}
    try:
        assert proc.stdin is not None
        proc.stdin.write(prompt_text.encode("utf-8"))
        proc.stdin.close()

        assert proc.stdout is not None
        with open(events_path, "w", encoding="utf-8", newline="\n") as efh:
            for raw_line in iter(proc.stdout.readline, b""):
                text = raw_line.decode("utf-8", errors="replace")
                efh.write(text)
                efh.flush()
                stripped = text.strip()
                if not stripped:
                    continue
                try:
                    ev = json.loads(stripped)
                except json.JSONDecodeError:
                    continue
                if isinstance(ev, dict):
                    _handle_codex_event(job_dir, round_num, ev, meta_ref)
        rc = proc.wait()
    finally:
        timer.cancel()
        stderr_thread.join(timeout=3.0)

    elapsed = round(max(0.0, time.time() - started), 1)
    was_cancelled = cancel_flag.exists()
    was_timeout = timed_out.is_set()
    if was_cancelled:
        final_status = "cancelled"
    elif was_timeout:
        final_status = "timeout"
    elif rc == 0:
        final_status = "awaiting_review"
    else:
        final_status = "failed"

    baseline_path = job_dir / "baseline.json"
    baseline = json.loads(baseline_path.read_text(encoding="utf-8")) if baseline_path.exists() else {}
    wt_info = detect_worktree_if_created(baseline, events_path) if is_worktree_run else None

    def _finalize(m: dict[str, Any]) -> None:
        m["status"] = final_status
        m["phase"] = final_status
        m["exit_code"] = rc
        m["elapsed_sec"] = round(float(m.get("elapsed_sec") or 0) + elapsed, 1)
        m["codex_pid"] = 0
        m["runner_pid"] = 0
        if wt_info:
            m["effective_cwd"] = wt_info.get("worktree", m.get("effective_cwd"))
            branch = wt_info.get("branch", "")
            if not branch and wt_info.get("HEAD"):
                branch = f"detached@{wt_info['HEAD'][:8]}"
            m["worktree_branch"] = branch

    update_meta(job_dir, _finalize)

    if was_timeout:
        append_event(
            job_dir,
            speaker="system",
            kind="error",
            title=f"第 {round_num} 轮执行超时（>{timeout_sec}s），已终止进程树",
            body="如需继续，可检查 status 后使用 resume 续聊或拆分更小施工单。",
            round_num=round_num,
        )
    elif final_status == "failed":
        err_text = "".join(stderr_chunks).strip()
        append_event(
            job_dir,
            speaker="system",
            kind="error",
            title=f"第 {round_num} 轮异常退出（exit {rc}）",
            body=err_text or "无 stderr 输出，请查看 events.jsonl。",
            round_num=round_num,
        )

    with contextlib.suppress(Exception):
        build_diff_pack(job_dir)

    return rc


def _read_prompt_file(path: str) -> str:
    p = Path(path)
    if not p.is_file():
        raise FileNotFoundError(f"未找到提示词文件: {path}")
    return p.read_text(encoding="utf-8")


def cmd_probe(_args: argparse.Namespace) -> int:
    print(json.dumps(probe_codex(), ensure_ascii=False, indent=2))
    return 0


def cmd_run(args: argparse.Namespace) -> int:
    cwd = str(Path(args.cwd).resolve())
    if not Path(cwd).is_dir():
        raise FileNotFoundError(f"工作目录不存在: {cwd}")
    spec_text = _read_prompt_file(args.spec_file)
    resolved = resolve_codex_bin()
    codex_bin = resolved["bin"]

    job_id = validate_job_id(args.job_id) if args.job_id else default_job_id(Path(cwd).name)
    job_dir = job_dir_for(job_id)
    if (job_dir / "meta.json").exists():
        raise FileExistsError(f"job_id 已存在: {job_id}（续聊请用 resume，或换一个新的 job_id）")
    job_dir.mkdir(parents=True, exist_ok=True)

    baseline = capture_baseline(cwd)
    _atomic_write_json(job_dir / "baseline.json", baseline)
    (job_dir / "spec.md").write_text(spec_text, encoding="utf-8")

    use_worktree = bool(args.worktree and baseline.get("is_git"))
    saved_prefs = read_prefs()
    cfg_summary = read_codex_config_summary()
    avail_models = load_available_models()
    chosen_model = args.model or saved_prefs.get("model") or ""
    eff_model_slug = chosen_model or str(cfg_summary.get("model") or "")
    explicit_effort_req = args.reasoning_effort or saved_prefs.get("reasoning_effort") or ""
    resolved_effort, pass_effort = resolve_effective_effort(
        eff_model_slug,
        explicit_effort_req,
        str(cfg_summary.get("model_reasoning_effort") or ""),
        avail_models,
    )
    chosen_effort = resolved_effort if pass_effort else ""

    def _pick_title(text: str) -> str:
        skip = {"目标", "背景", "任务", "概述", "要求", "summary", "goal"}
        for ln in text.splitlines():
            clean = ln.lstrip("# ").strip()
            if clean and clean.lower() not in skip:
                return clean[:80]
        return job_id
    title = args.title or _pick_title(spec_text)

    meta = {
        "job_id": job_id,
        "title": title,
        "status": "starting",
        "phase": "initializing",
        "round": 1,
        "max_rounds": int(args.max_rounds),
        "cwd": cwd,
        "effective_cwd": cwd,
        "worktree": use_worktree,
        "worktree_branch": "",
        "sandbox": args.sandbox,
        "model": chosen_model,
        "reasoning_effort": chosen_effort,
        "profile": args.profile or "",
        "thread_id": "",
        "usage": {"input_tokens": 0, "cached_input_tokens": 0, "output_tokens": 0},
        "elapsed_sec": 0.0,
        "exit_code": None,
        "codex_bin": codex_bin,
        "created_at": now_iso(),
        "updated_at": now_iso(),
    }
    save_meta(job_dir, meta)

    append_event(
        job_dir,
        speaker="antigravity",
        kind="spec",
        title=f"施工单 #1：{title}",
        body=spec_text,
        round_num=1,
        meta={
            "sandbox": args.sandbox,
            "worktree": use_worktree,
            "cwd": cwd,
            "model": chosen_model,
            "reasoning_effort": chosen_effort,
        },
    )

    report_path = job_dir / "round_1.report.json"
    argv = [
        codex_bin,
        "exec",
        "--json",
        "--output-schema",
        str(SCHEMA_PATH),
        "-o",
        str(report_path),
        "-C",
        cwd,
        "-s",
        args.sandbox,
    ]
    if use_worktree:
        argv.append("--worktree")
    if args.skip_git_repo_check or not baseline.get("is_git"):
        argv.append("--skip-git-repo-check")
    if chosen_model:
        argv.extend(["-m", chosen_model])
    if args.profile:
        argv.extend(["-p", args.profile])
    if chosen_effort:
        argv.extend(["-c", f'model_reasoning_effort="{chosen_effort}"'])
    if args.approval_policy:
        argv.extend(["-c", f'approval_policy="{args.approval_policy}"'])
    if args.ignore_user_config:
        argv.append("--ignore-user-config")
    for img in args.image or []:
        argv.extend(["-i", str(Path(img).resolve())])
    argv.append("-")

    rc = _stream_codex_turn(
        job_dir=job_dir,
        argv=argv,
        prompt_text=spec_text,
        proc_cwd=cwd,
        round_num=1,
        timeout_sec=int(args.timeout),
        is_worktree_run=use_worktree,
    )
    print(json.dumps(build_diff_pack(job_dir), ensure_ascii=False, indent=2))
    return 0 if rc == 0 else rc


def cmd_resume(args: argparse.Namespace) -> int:
    job_dir = job_dir_for(args.job_id)
    meta = read_meta(job_dir)
    thread_id = meta.get("thread_id", "")
    if not thread_id:
        raise RuntimeError(f"任务 {args.job_id} 尚未记录 thread_id，无法续聊。")
    feedback_text = _read_prompt_file(args.feedback_file)
    resolved = resolve_codex_bin()
    codex_bin = resolved["bin"]
    round_num = int(meta.get("round") or 0) + 1
    (job_dir / f"round_{round_num}.feedback.md").write_text(feedback_text, encoding="utf-8")

    append_event(
        job_dir,
        speaker="antigravity",
        kind="feedback",
        title=f"返修/纠偏指令 #{round_num}",
        body=feedback_text,
        round_num=round_num,
        meta={"thread_id": thread_id},
    )

    report_path = job_dir / f"round_{round_num}.report.json"
    effective_cwd = meta.get("effective_cwd") or meta["cwd"]
    argv = [
        codex_bin,
        "exec",
        "resume",
        thread_id,
        "--json",
        "--output-schema",
        str(SCHEMA_PATH),
        "-o",
        str(report_path),
    ]
    baseline_path = job_dir / "baseline.json"
    baseline = json.loads(baseline_path.read_text(encoding="utf-8")) if baseline_path.exists() else {}
    if not baseline.get("is_git"):
        argv.append("--skip-git-repo-check")
    saved_prefs = read_prefs()
    cfg_summary = read_codex_config_summary()
    avail_models = load_available_models()
    model = args.model or saved_prefs.get("model") or meta.get("model") or ""
    profile = args.profile or meta.get("profile") or ""
    eff_model_slug = model or str(cfg_summary.get("model") or "")
    raw_effort = args.reasoning_effort or saved_prefs.get("reasoning_effort") or meta.get("reasoning_effort") or ""
    resolved_effort, pass_effort = resolve_effective_effort(
        eff_model_slug,
        raw_effort,
        str(cfg_summary.get("model_reasoning_effort") or ""),
        avail_models,
    )
    effort = resolved_effort if pass_effort else ""
    if model or effort:
        update_meta(job_dir, lambda m: (m.__setitem__("model", model), m.__setitem__("reasoning_effort", effort)))
    if model:
        argv.extend(["-m", model])
    if profile:
        argv.extend(["-p", profile])
    if effort:
        argv.extend(["-c", f'model_reasoning_effort="{effort}"'])
    if args.approval_policy:
        argv.extend(["-c", f'approval_policy="{args.approval_policy}"'])
    if args.ignore_user_config:
        argv.append("--ignore-user-config")
    for img in args.image or []:
        argv.extend(["-i", str(Path(img).resolve())])
    argv.append("-")

    rc = _stream_codex_turn(
        job_dir=job_dir,
        argv=argv,
        prompt_text=feedback_text,
        proc_cwd=effective_cwd,
        round_num=round_num,
        timeout_sec=int(args.timeout),
        is_worktree_run=False,
    )
    print(json.dumps(build_diff_pack(job_dir), ensure_ascii=False, indent=2))
    return 0 if rc == 0 else rc


def cmd_record(args: argparse.Namespace) -> int:
    job_dir = job_dir_for(args.job_id)
    meta = read_meta(job_dir)
    body = _read_prompt_file(args.body_file) if args.body_file else (args.body or "")
    extra: dict[str, Any] = {}
    if args.set_status:
        extra["status_override"] = args.set_status
    if args.verdict:
        extra["verdict"] = args.verdict
    entry = append_event(
        job_dir,
        speaker=args.speaker,
        kind=args.kind,
        title=args.title,
        body=body,
        round_num=int(meta.get("round") or 0),
        meta=extra,
    )
    if args.set_status:
        update_meta(job_dir, lambda m: (m.__setitem__("status", args.set_status), m.__setitem__("phase", args.title[:100])))
    print(json.dumps(entry, ensure_ascii=False, indent=2))
    return 0


def cmd_status(args: argparse.Namespace) -> int:
    job_dir = job_dir_for(args.job_id)
    meta = read_meta(job_dir)
    meta["elapsed_sec"] = _elapsed_sec(meta)
    events = read_transcript(job_dir, after_seq=0, limit=10000)
    tail = events[-int(args.tail) :] if args.tail > 0 else events
    print(json.dumps({"meta": meta, "total_events": len(events), "recent_events": tail}, ensure_ascii=False, indent=2))
    return 0


def cmd_cancel(args: argparse.Namespace) -> int:
    res = cancel_job(args.job_id)
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0 if res.get("ok") else 1


def cmd_inspect(args: argparse.Namespace) -> int:
    job_dir = job_dir_for(args.job_id)
    pack = build_diff_pack(job_dir)
    if args.include_diff and pack.get("diff_patch_path"):
        raw = Path(pack["diff_patch_path"]).read_bytes()
        pack["diff_text"] = raw[:MAX_UI_DIFF_BYTES].decode("utf-8", errors="replace")
        pack["diff_truncated"] = len(raw) > MAX_UI_DIFF_BYTES
    print(json.dumps(pack, ensure_ascii=False, indent=2))
    return 0


def cmd_review(args: argparse.Namespace) -> int:
    job_dir = job_dir_for(args.job_id)
    meta = read_meta(job_dir)
    effective_cwd = meta.get("effective_cwd") or meta["cwd"]
    resolved = resolve_codex_bin()
    res = _run_text([resolved["bin"], "review", "--uncommitted"], cwd=effective_cwd, timeout=float(args.timeout))
    body = (res.stdout + "\n" + res.stderr).strip()
    append_event(
        job_dir,
        speaker="verifier",
        kind="diff_check",
        title=f"Codex 二次交叉审查 (exit {res.returncode})",
        body=body,
        round_num=int(meta.get("round") or 0),
    )
    print(json.dumps({"exit_code": res.returncode, "output": body}, ensure_ascii=False, indent=2))
    return res.returncode


def cmd_list(args: argparse.Namespace) -> int:
    print(json.dumps({"jobs": list_jobs(int(args.limit))}, ensure_ascii=False, indent=2))
    return 0


def cmd_prefs(args: argparse.Namespace) -> int:
    if args.model is None and args.reasoning_effort is None and not args.reset:
        print(json.dumps(get_prefs_bundle(), ensure_ascii=False, indent=2))
        return 0
    if args.reset:
        res = save_prefs(model="", reasoning_effort="")
    else:
        res = save_prefs(model=args.model, reasoning_effort=args.reasoning_effort)
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


def cmd_serve(args: argparse.Namespace) -> int:
    host = "127.0.0.1"
    port = int(args.port)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *a: Any) -> None:
            return

        def _check_host(self) -> bool:
            h = (self.headers.get("Host") or "").split(":")[0]
            return h in ("127.0.0.1", "localhost", "")

        def _send_json(self, code: int, obj: Any) -> None:
            raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:
            if not self._check_host():
                self._send_json(403, {"error": "forbidden host"})
                return
            parsed = urlparse(self.path)
            qs = parse_qs(parsed.query)
            if parsed.path in ("/", "/index.html", "/monitor.html"):
                if not UI_HTML_PATH.is_file():
                    self._send_json(404, {"error": "ui/monitor.html not found"})
                    return
                html = UI_HTML_PATH.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(html)))
                self.end_headers()
                self.wfile.write(html)
                return
            if parsed.path == "/api/jobs":
                self._send_json(200, {"jobs": list_jobs(50)})
                return
            if parsed.path == "/api/prefs":
                self._send_json(200, get_prefs_bundle())
                return
            if parsed.path == "/api/poll":
                jid = (qs.get("job_id") or [""])[0]
                after = int((qs.get("after_seq") or ["0"])[0] or 0)
                try:
                    jdir = job_dir_for(jid)
                    meta = read_meta(jdir)
                    meta["elapsed_sec"] = _elapsed_sec(meta)
                    events = read_transcript(jdir, after_seq=after, limit=300)
                    self._send_json(200, {"meta": meta, "events": events})
                except Exception as e:
                    self._send_json(404, {"error": str(e)})
                return
            if parsed.path == "/api/diff":
                jid = (qs.get("job_id") or [""])[0]
                try:
                    jdir = job_dir_for(jid)
                    pack = build_diff_pack(jdir)
                    diff_text = ""
                    truncated = False
                    if pack.get("diff_patch_path") and Path(pack["diff_patch_path"]).is_file():
                        raw = Path(pack["diff_patch_path"]).read_bytes()
                        diff_text = raw[:MAX_UI_DIFF_BYTES].decode("utf-8", errors="replace")
                        truncated = len(raw) > MAX_UI_DIFF_BYTES
                    self._send_json(200, {"pack": pack, "diff_text": diff_text, "truncated": truncated})
                except Exception as e:
                    self._send_json(404, {"error": str(e)})
                return
            if parsed.path == "/api/stream":
                jid = (qs.get("job_id") or [""])[0]
                after = int((qs.get("after_seq") or ["0"])[0] or 0)
                try:
                    jdir = job_dir_for(jid)
                except Exception as e:
                    self._send_json(400, {"error": str(e)})
                    return
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Connection", "keep-alive")
                self.end_headers()
                try:
                    while True:
                        if not (jdir / "meta.json").exists():
                            break
                        meta = read_meta(jdir)
                        meta["elapsed_sec"] = _elapsed_sec(meta)
                        events = read_transcript(jdir, after_seq=after, limit=200)
                        if events:
                            after = int(events[-1]["seq"])
                        payload = json.dumps({"meta": meta, "events": events}, ensure_ascii=False)
                        self.wfile.write(f"data: {payload}\n\n".encode("utf-8"))
                        self.wfile.flush()
                        time.sleep(1.0)
                except (BrokenPipeError, ConnectionResetError, OSError):
                    return
                return
            self._send_json(404, {"error": "not found"})

        def do_POST(self) -> None:
            if not self._check_host() or self.headers.get("X-Codex-Orch") != "1":
                self._send_json(403, {"error": "forbidden"})
                return
            parsed = urlparse(self.path)
            if parsed.path == "/api/cancel":
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
                try:
                    self._send_json(200, cancel_job(body.get("job_id", "")))
                except Exception as e:
                    self._send_json(400, {"error": str(e)})
                return
            if parsed.path == "/api/prefs":
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
                try:
                    self._send_json(
                        200,
                        save_prefs(
                            model=body.get("model") if "model" in body else None,
                            reasoning_effort=body.get("reasoning_effort") if "reasoning_effort" in body else None,
                        ),
                    )
                except Exception as e:
                    self._send_json(400, {"error": str(e)})
                return
            self._send_json(404, {"error": "not found"})

    srv = ThreadingHTTPServer((host, port), Handler)
    actual_port = srv.server_address[1]
    url = f"http://{host}:{actual_port}/"
    print(json.dumps({"url": url, "state_root": str(STATE_ROOT)}, ensure_ascii=False), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Codex orchestrator CLI for Antigravity")
    sub = p.add_subparsers(dest="cmd", required=True)

    sp = sub.add_parser("probe", help="Detect codex binary, version, login status, and config summary")
    sp.set_defaults(func=cmd_probe)

    sr = sub.add_parser("run", help="Start a new Codex execution job")
    sr.add_argument("--cwd", required=True)
    sr.add_argument("--spec-file", required=True)
    sr.add_argument("--job-id")
    sr.add_argument("--title")
    sr.add_argument("--sandbox", choices=["read-only", "workspace-write"], default="workspace-write")
    sr.add_argument("--worktree", action="store_true")
    sr.add_argument("--skip-git-repo-check", action="store_true")
    sr.add_argument("--model")
    sr.add_argument("--reasoning-effort", choices=EFFORT_CHOICES)
    sr.add_argument("--approval-policy", choices=["never", "on-request", "untrusted"], default="never")
    sr.add_argument("--profile")
    sr.add_argument("--image", action="append")
    sr.add_argument("--ignore-user-config", action="store_true")
    sr.add_argument("--timeout", type=int, default=900)
    sr.add_argument("--max-rounds", type=int, default=3)
    sr.set_defaults(func=cmd_run)

    sre = sub.add_parser("resume", help="Resume an existing Codex job thread with rework/steering instructions")
    sre.add_argument("--job-id", required=True)
    sre.add_argument("--feedback-file", required=True)
    sre.add_argument("--model")
    sre.add_argument("--reasoning-effort", choices=EFFORT_CHOICES)
    sre.add_argument("--approval-policy", choices=["never", "on-request", "untrusted"], default="never")
    sre.add_argument("--profile")
    sre.add_argument("--image", action="append")
    sre.add_argument("--ignore-user-config", action="store_true")
    sre.add_argument("--timeout", type=int, default=900)
    sre.set_defaults(func=cmd_resume)

    srec = sub.add_parser("record", help="Append an Antigravity/verifier/user event to transcript.jsonl")
    srec.add_argument("--job-id", required=True)
    srec.add_argument("--speaker", choices=["antigravity", "verifier", "user", "system"], required=True)
    srec.add_argument("--kind", choices=["spec", "diff_check", "test_run", "verdict", "feedback", "note", "status", "error"], required=True)
    srec.add_argument("--title", required=True)
    srec.add_argument("--body", default="")
    srec.add_argument("--body-file")
    srec.add_argument("--verdict", choices=["pass", "rework", "needs_user"], help="Explicit acceptance verdict for kind=verdict")
    srec.add_argument("--set-status", choices=["running", "awaiting_review", "reworking", "passed", "needs_user", "failed", "cancelled", "timeout"])
    srec.set_defaults(func=cmd_record)

    ss = sub.add_parser("status", help="Inspect live job metadata and recent transcript events")
    ss.add_argument("--job-id", required=True)
    ss.add_argument("--tail", type=int, default=20)
    ss.set_defaults(func=cmd_status)

    sc = sub.add_parser("cancel", help="Terminate active Codex process tree for a job")
    sc.add_argument("--job-id", required=True)
    sc.set_defaults(func=cmd_cancel)

    si = sub.add_parser("inspect", help="Build verification bundle (diff, changed files, report)")
    si.add_argument("--job-id", required=True)
    si.add_argument("--include-diff", action="store_true")
    si.set_defaults(func=cmd_inspect)

    srv = sub.add_parser("review", help="Run codex review --uncommitted on job workspace")
    srv.add_argument("--job-id", required=True)
    srv.add_argument("--timeout", type=int, default=300)
    srv.set_defaults(func=cmd_review)

    sl = sub.add_parser("list", help="List recent orchestrator jobs")
    sl.add_argument("--limit", type=int, default=30)
    sl.set_defaults(func=cmd_list)

    spf = sub.add_parser("prefs", help="Get or update persisted model and reasoning effort preferences")
    spf.add_argument("--model", help="Codex model slug (empty string '' inherits config.toml)")
    spf.add_argument("--reasoning-effort", help="Reasoning effort (empty string '' inherits config.toml)")
    spf.add_argument("--reset", action="store_true", help="Reset both model and reasoning effort to config.toml defaults")
    spf.set_defaults(func=cmd_prefs)

    ssv = sub.add_parser("serve", help="Serve standalone localhost monitor UI with SSE")
    ssv.add_argument("--port", type=int, default=8765)
    ssv.set_defaults(func=cmd_serve)

    return p


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except Exception as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
