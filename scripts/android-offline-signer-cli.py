#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""DCD Android 16.2.0 offline signer sidecar (stdio JSON contract).

This public bridge contains no secrets and no emulator snapshot. It imports a
private `emu_signer_snap.py` + private snapshot directory from `--emulator-dir`
and exposes the stable contract consumed by `src/cloud/android-offline.mjs`:

  stdin : {"url": str, "headerBlob": str, "nowMs": int}
  stdout: {"ok": true, "headers": {"X-Perseus": "...", ...}, "meta": {...}}

Usage:
  python scripts/android-offline-signer-cli.py \
    --emulator-dir /private/path/android-work \
    --snapshot /private/path/snap_chat_slots16

The private emulator directory and snapshot must remain local (0700/0600);
never commit them. Errors are reported without echoing URL/header values.
"""
import argparse
import contextlib
import io
import json
import os
import sys
import time


def parse_headers(out_bytes):
    parts = out_bytes.split(b"\r\n")
    out = {}
    for i in range(0, len(parts) - 1, 2):
        key = parts[i].decode("latin1")
        val = parts[i + 1].decode("latin1")
        if key:
            out[key] = val
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--emulator-dir", default=os.environ.get("DCD_ANDROID_SIGNER_DIR", ""))
    ap.add_argument("--snapshot", default=os.environ.get("DCD_ANDROID_SIGNER_SNAPSHOT", ""))
    args = ap.parse_args()
    if not args.emulator_dir:
        print(json.dumps({"ok": False, "error": "emulator_dir_required"}, ensure_ascii=False))
        return 2
    emulator_dir = os.path.abspath(args.emulator_dir)
    snapshot = args.snapshot or os.path.join(emulator_dir, "snap_chat_slots16")
    if emulator_dir not in sys.path:
        sys.path.insert(0, emulator_dir)
    try:
        import emu_signer_snap as E
    except Exception as exc:
        print(json.dumps({"ok": False, "error": "emulator_import_failed", "detail": repr(exc)}, ensure_ascii=False))
        return 2
    try:
        req = json.loads(sys.stdin.read() or "{}")
    except Exception:
        print(json.dumps({"ok": False, "error": "invalid_json_input"}, ensure_ascii=False))
        return 2
    url = req.get("url")
    hdr = req.get("headerBlob")
    if not isinstance(url, str) or not isinstance(hdr, str):
        print(json.dumps({"ok": False, "error": "url_and_headerBlob_required"}, ensure_ascii=False))
        return 2
    now_ms = req.get("nowMs")
    if now_ms is None:
        now_ms = int(time.time() * 1000)
    try:
        ft = int(now_ms) // 1000
    except Exception:
        print(json.dumps({"ok": False, "error": "invalid_nowMs"}, ensure_ascii=False))
        return 2
    try:
        E.SNAP = snapshot
        with open(os.path.join(snapshot, "module_meta.json"), encoding="utf-8") as fh:
            E.META = json.load(fh)
        with open(os.path.join(snapshot, "capture.json"), encoding="utf-8") as fh:
            E.CAP = json.load(fh)
    except Exception as exc:
        print(json.dumps({"ok": False, "error": "snapshot_load_failed", "detail": repr(exc)}, ensure_ascii=False))
        return 2
    buf = io.StringIO()
    t0 = time.time()
    try:
        with contextlib.redirect_stdout(buf):
            emu = E.Emu(stop_on_unknown=True, offline=True)
            emu.fixed_time = ft
            emu.stop_on_missing = True
            out, _ret = emu.run(url, hdr)
    except Exception as exc:
        print(json.dumps({"ok": False, "error": "signer_exception", "detail": repr(exc)}, ensure_ascii=False))
        return 1
    if getattr(emu, "reason", None) != "returned" or not out:
        reason = getattr(emu, "reason", "")
        print(json.dumps({"ok": False, "error": "signer_failed", "reason": reason}, ensure_ascii=False))
        return 1
    headers = parse_headers(out if isinstance(out, (bytes, bytearray)) else bytes(out))
    print(json.dumps({
        "ok": True,
        "headers": headers,
        "meta": {
            "fixed_time": ft,
            "slot": ft & 15,
            "reason": emu.reason,
            "blocks": getattr(emu, "block_count", 0),
            "dt_s": round(time.time() - t0, 2),
            "out_len": len(out),
        },
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())