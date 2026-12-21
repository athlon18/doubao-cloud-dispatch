#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""DCD Android dynamic signer sidecar (stdio JSON contract).

Unlike the legacy snapshot sidecar, this bridge never loads a captured memory
image.  For every request it boots a fresh Unicorn/Golem process, loads the
version's real `libmetasec_ml.so`, runs the native SDK bootstrap commands
(`w3.a` init ctx -> report host -> init config -> get handle -> observed
post-init commands), asks the native library for its frame signature, and
invokes the version's HTTP signer helper to derive the seven `X-*` headers.

All version-specific anchors (library SHA-256, dex paths, native method/class,
signer helper offset, private bootstrap profile) live in a local 0600 manifest;
no version values or secrets are bundled in this file.

Manifest schema: `dcd.android-dynamic-profile/v1` (see
`scripts/android-dynamic-manifest.example.json` and docs/android-dynamic-signer.md).

stdin : {"url": str, "headerBlob": str, "nowMs": int}
stdout: {"ok": true, "headers": {...}, "meta": {...}}

Usage:
  python scripts/android-dynamic-signer-cli.py --manifest /private/profile.json
  DCD_ANDROID_DYNAMIC_MANIFEST=/private/profile.json \
    python scripts/android-dynamic-signer-cli.py

The sidecar passes URL/header material only through stdin/stdout pipes; it does
not write request material to disk and never echoes URL or header values in
errors.
"""
import argparse
import hashlib
import json
import os
import subprocess
import sys
import time

SCHEMA = "dcd.android-dynamic-profile/v1"
REQUIRED_HEADERS = (
    "X-Perseus", "X-Medusa", "X-Gorgon", "X-Helios", "X-Ladon", "X-Argus", "X-Khronos",
)
MAX_CAPTURE_OUTPUT = 4 * 1024 * 1024


def fail(code, **extra):
    payload = {"ok": False, "error": code}
    payload.update(extra)
    print(json.dumps(payload, ensure_ascii=False))
    return 1


def resolve(base, value):
    if not isinstance(value, str) or not value.strip():
        return ""
    p = value.strip()
    return os.path.abspath(p if os.path.isabs(p) else os.path.join(base, p))


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while True:
            chunk = fh.read(1 << 20)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def load_manifest(path):
    manifest_path = os.path.abspath(path)
    base = os.path.dirname(manifest_path)
    with open(manifest_path, "r", encoding="utf-8") as fh:
        manifest = json.load(fh)
    if manifest.get("schema") != SCHEMA:
        raise ValueError("manifest_schema_mismatch")

    library = manifest.get("library") or {}
    lib_path = resolve(base, library.get("path"))
    if not lib_path or not os.path.isfile(lib_path):
        raise ValueError("library_path_missing")
    expected_sha = str(library.get("sha256") or "").strip().lower()
    if expected_sha and sha256_file(lib_path).lower() != expected_sha:
        raise ValueError("library_hash_mismatch")

    golem = manifest.get("golem") or {}
    golem_exe = resolve(base, golem.get("executable"))
    if not golem_exe or not os.path.isfile(golem_exe):
        raise ValueError("golem_executable_missing")
    golem_cwd = resolve(base, golem.get("cwd") or ".")
    if not os.path.isdir(golem_cwd):
        raise ValueError("golem_cwd_missing")
    unicorn = resolve(base, golem.get("unicorn"))
    if unicorn and not os.path.isfile(unicorn):
        raise ValueError("unicorn_library_missing")

    dex_paths = []
    for item in manifest.get("dex") or []:
        p = resolve(base, item)
        if not p or not os.path.isfile(p):
            raise ValueError("dex_path_missing")
        dex_paths.append(p)
    if not dex_paths:
        raise ValueError("dex_paths_required")

    native = manifest.get("native") or {}
    if not native.get("class") or not native.get("method") or not native.get("signature"):
        raise ValueError("native_method_required")

    signer = manifest.get("signer") or {}
    offset = str(signer.get("offset") or "").strip()
    if not offset:
        raise ValueError("signer_offset_required")
    try:
        if offset.lower().startswith("0x"):
            int(offset, 16)
        else:
            int(offset, 10)
    except ValueError:
        raise ValueError("signer_offset_invalid")

    bootstrap = manifest.get("bootstrap") or {}
    profile = resolve(base, bootstrap.get("profile"))
    init_config = resolve(base, bootstrap.get("initConfig"))
    if not profile or not os.path.isfile(profile):
        raise ValueError("bootstrap_profile_missing")
    if not init_config or not os.path.isfile(init_config):
        raise ValueError("bootstrap_init_config_missing")

    timeout_ms = manifest.get("timeoutMs", 30000)
    try:
        timeout_ms = int(timeout_ms)
    except (TypeError, ValueError):
        raise ValueError("timeoutMs_invalid")
    if timeout_ms < 1000 or timeout_ms > 300000:
        raise ValueError("timeoutMs_out_of_range")

    app = manifest.get("app") or {}
    return {
        "manifestDir": base,
        "app": {
            "package": str(app.get("package") or ""),
            "versionName": str(app.get("versionName") or ""),
            "versionCode": app.get("versionCode"),
            "abi": str(app.get("abi") or ""),
        },
        "libraryPath": lib_path,
        "librarySha256": expected_sha,
        "golemExe": golem_exe,
        "golemCwd": golem_cwd,
        "unicorn": unicorn,
        "extraGolemArgs": [str(a) for a in (golem.get("args") or [])],
        "dexPaths": dex_paths,
        "native": {
            "class": str(native.get("class")),
            "method": str(native.get("method")),
            "signature": str(native.get("signature")),
        },
        "offset": offset,
        "scene": int(signer.get("scene", 1)),
        "bootstrap": {
            "profile": profile,
            "initConfig": init_config,
            "reportHost": str(bootstrap.get("reportHost") or ""),
            "deviceId": str(bootstrap.get("deviceId") or ""),
            "installId": str(bootstrap.get("installId") or ""),
            "activity": str(bootstrap.get("activity") or ""),
        },
        "timeoutMs": timeout_ms,
    }


def parse_headers_blob(text):
    text = str(text or "")
    parts = text.split("\r\n")
    out = {}
    for i in range(0, len(parts) - 1, 2):
        if parts[i]:
            out[parts[i]] = parts[i + 1]
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--manifest", default=os.environ.get("DCD_ANDROID_DYNAMIC_MANIFEST", ""))
    ap.add_argument("--timeout-ms", type=int, default=None)
    args = ap.parse_args()
    if not args.manifest:
        return fail("manifest_required")
    try:
        cfg = load_manifest(args.manifest)
    except FileNotFoundError:
        return fail("manifest_missing")
    except ValueError as exc:
        return fail(str(exc))
    except Exception:
        return fail("manifest_invalid")

    try:
        req = json.loads(sys.stdin.read() or "{}")
    except Exception:
        return fail("invalid_json_input")
    url = req.get("url")
    header_blob = req.get("headerBlob")
    if not isinstance(url, str) or not url:
        return fail("url_required")
    if not isinstance(header_blob, str) or not header_blob:
        return fail("headerBlob_required")
    now_ms = req.get("nowMs")
    if now_ms is None:
        now_ms = int(time.time() * 1000)
    try:
        now_ms = int(now_ms)
    except (TypeError, ValueError):
        return fail("invalid_nowMs")

    timeout_ms = args.timeout_ms if args.timeout_ms is not None else cfg["timeoutMs"]
    cmd = [
        cfg["golemExe"],
        "-so", cfg["libraryPath"],
        "-profile", cfg["bootstrap"]["profile"],
        "-init-config", cfg["bootstrap"]["initConfig"],
        "-dex", ",".join(cfg["dexPaths"]),
        "-offset", cfg["offset"],
        "-scene", str(cfg["scene"]),
        "-stdin-request",
        "-json-out",
        "-native=true",
        "-test-offset=true",
        "-extra-init=true",
    ]
    if cfg["bootstrap"]["reportHost"]:
        cmd += ["-report-host", cfg["bootstrap"]["reportHost"]]
    if cfg["bootstrap"]["deviceId"]:
        cmd += ["-device-id", cfg["bootstrap"]["deviceId"]]
    if cfg["bootstrap"]["installId"]:
        cmd += ["-install-id", cfg["bootstrap"]["installId"]]
    if cfg["bootstrap"]["activity"]:
        cmd += ["-activity", cfg["bootstrap"]["activity"]]
    cmd += cfg["extraGolemArgs"]

    env = os.environ.copy()
    if cfg["unicorn"]:
        env["GOLEM_UNICORN"] = cfg["unicorn"]
    try:
        proc = subprocess.run(
            cmd,
            input=json.dumps({"url": url, "headerBlob": header_blob, "nowMs": now_ms}).encode("utf-8"),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=cfg["golemCwd"],
            env=env,
            timeout=timeout_ms / 1000.0,
        )
    except subprocess.TimeoutExpired:
        return fail("signer_timeout")
    except OSError:
        return fail("signer_spawn_failed")

    stdout = proc.stdout.decode("utf-8", "replace").strip()
    if proc.returncode != 0:
        # Never echo stderr: the emulator logs profile callback values which can
        # contain device/session material.
        return fail("signer_failed", exit=proc.returncode)
    try:
        parsed = json.loads(stdout)
    except Exception:
        return fail("signer_output_invalid")
    if not isinstance(parsed, dict) or not parsed.get("ok"):
        return fail("signer_failed", exit=proc.returncode)

    raw_headers = parsed.get("headers")
    if isinstance(raw_headers, str):
        raw_headers = parse_headers_blob(raw_headers)
    if not isinstance(raw_headers, dict):
        return fail("signer_headers_invalid")
    by_lower = {str(k).lower(): str(v) for k, v in raw_headers.items() if str(k)}
    headers = {}
    missing = []
    for name in REQUIRED_HEADERS:
        value = by_lower.get(name.lower(), "")
        if not value:
            missing.append(name)
        else:
            headers[name] = value
    if missing:
        return fail("signer_headers_missing", missing=missing)
    if not headers["X-Khronos"].isdigit():
        return fail("signer_khronos_invalid")

    meta = {
        "backend": "dynamic-native",
        "appVersion": cfg["app"]["versionName"],
        "appVersionCode": cfg["app"]["versionCode"],
        "librarySha256": cfg["librarySha256"],
        "offset": cfg["offset"],
    }
    upstream_meta = parsed.get("meta") if isinstance(parsed.get("meta"), dict) else {}
    if isinstance(upstream_meta.get("elapsedMs"), (int, float)):
        meta["golemElapsedMs"] = upstream_meta["elapsedMs"]
    if upstream_meta.get("frameSign") is not None:
        meta["frameSign"] = bool(upstream_meta.get("frameSign"))
    print(json.dumps({"ok": True, "headers": headers, "meta": meta}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())