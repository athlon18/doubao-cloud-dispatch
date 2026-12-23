#!/usr/bin/env python3
"""DCD 客户端签到 runner (macOS).

把 tututashu/doubao-auto-checkin (checkin.py + 活动页参数补丁, 见 patch_checkin.py) 包成
只监听局域网的 HTTP 小服务, 供 DCD (doubao-cloud-dispatch) auto-checkin 调度调用:

  GET  /health                       -> {"ok": true, "service": "...", "auth": true}
  POST /checkin  {"profile": "..."}  -> 单 profile 跑 checkin.py run, 返回
                                        {"ok": true, "state": "signed|already|auth_invalid|no_activity|unknown", ...}

鉴权: 若 data/runner-token 存在, 请求需带 X-Runner-Token 头。
部署: 见 docs/checkin-client-runner.md (LaunchAgent com.dcd.checkin-runner, 用 /usr/bin/python3 跑 HTTP 层)。
"""
import datetime
import json
import os
import pathlib
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = pathlib.Path(__file__).resolve().parent
DATA_DIR = HERE / "data"
TOKEN_FILE = DATA_DIR / "runner-token"
LOG_FILE = DATA_DIR / "runner.log"
STATE_FILE = DATA_DIR / "runner-state.json"
VENV_PY = HERE / ".venv" / "bin" / "python"
CHECKIN_PY = HERE / "checkin.py"
UA_VERSION = os.environ.get("DOUBAO_CLIENT_UA_VERSION", "2.41.16")
HOST = os.environ.get("DCD_RUNNER_HOST", "0.0.0.0")
PORT = int(os.environ.get("DCD_RUNNER_PORT", "18991"))
LOCK = threading.Lock()


def log(msg: str) -> None:
    line = f"[{datetime.datetime.now():%Y-%m-%d %H:%M:%S}] {msg}"
    print(line, flush=True)
    try:
        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


def read_token() -> str:
    try:
        return TOKEN_FILE.read_text(encoding="utf-8").strip()
    except Exception:
        return ""


def map_state(result: str) -> str:
    r = (result or "").lower()
    if r == "success":
        return "signed"
    if r == "already":
        return "already"
    if r == "auth_error":
        return "auth_invalid"
    if r == "client_only":
        return "client_only"
    return r or "unknown"


def run_profile(profile: str, timeout_s: int = 240) -> dict:
    """单 profile 跑 checkin.py run, 返回标准结构 (给 DCD 用)。"""
    if not profile:
        return {"ok": False, "state": "failed", "error": "missing profile"}
    env = dict(os.environ)
    env["DOUBAO_PROFILE"] = profile
    env["DOUBAO_CLIENT_UA_VERSION"] = UA_VERSION
    env["PYTHONUNBUFFERED"] = "1"
    started = datetime.datetime.now()
    try:
        proc = subprocess.run(
            [str(VENV_PY) if VENV_PY.exists() else sys.executable, str(CHECKIN_PY), "run"],
            cwd=str(HERE), env=env, capture_output=True, text=True, timeout=timeout_s,
        )
    except subprocess.TimeoutExpired:
        log(f"profile={profile} checkin timeout {timeout_s}s")
        return {"ok": False, "state": "failed", "error": "checkin timed out", "profile": profile}
    out_line = ""
    for line in reversed((proc.stdout or "").splitlines()):
        line = line.strip()
        if line.startswith("{") and line.endswith("}"):
            out_line = line
            break
    payload = {}
    if out_line:
        try:
            payload = json.loads(out_line)
        except Exception:
            payload = {}
    result = str(payload.get("result") or "unknown")
    state = map_state(result)
    ok = state in ("signed", "already")
    rec = {
        "ok": ok,
        "state": state,
        "result": result,
        "report": payload.get("report", ""),
        "profile": profile,
        "screenshot": payload.get("screenshot", ""),
        "seconds": round((datetime.datetime.now() - started).total_seconds(), 1),
        "exitCode": proc.returncode,
    }
    if not ok:
        rec["error"] = str(payload.get("report") or proc.stderr[-200:] or "checkin failed")[:200]
    log(f"profile={profile} state={state} ok={ok} exit={proc.returncode} {rec['seconds']}s")
    try:
        hist = {}
        if STATE_FILE.exists():
            hist = json.loads(STATE_FILE.read_text(encoding="utf-8"))
        hist[profile] = rec
        STATE_FILE.write_text(json.dumps(hist, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass
    return rec


class Handler(BaseHTTPRequestHandler):
    server_version = "dcd-runner/1.0"

    def _json(self, code: int, obj: dict) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _authed(self) -> bool:
        tok = read_token()
        if not tok:
            return True
        got = (self.headers.get("X-Runner-Token") or "").strip()
        return got == tok

    def log_message(self, fmt, *args):  # silence default access log
        return

    def do_GET(self):
        if self.path.split("?")[0] == "/health":
            self._json(200, {"ok": True, "service": "doubao-auto-checkin-runner",
                             "ua": UA_VERSION, "auth": bool(read_token())})
            return
        self._json(404, {"ok": False, "error": "not found"})

    def do_POST(self):
        if self.path.split("?")[0] != "/checkin":
            self._json(404, {"ok": False, "error": "not found"})
            return
        if not self._authed():
            self._json(401, {"ok": False, "error": "bad token"})
            return
        try:
            n = int(self.headers.get("Content-Length") or "0")
            raw = self.rfile.read(min(n, 4096)) if n else b"{}"
            data = json.loads(raw.decode("utf-8") or "{}")
        except Exception:
            data = {}
        profile = str(data.get("profile") or "").strip()
        if not profile:
            self._json(400, {"ok": False, "state": "failed", "error": "missing profile"})
            return
        if not LOCK.acquire(blocking=False):
            self._json(429, {"ok": False, "state": "busy", "error": "another checkin is running"})
            return
        try:
            rec = run_profile(profile)
        finally:
            LOCK.release()
        self._json(200, rec)


def main():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    log(f"runner starting on {HOST}:{PORT} ua={UA_VERSION}")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()