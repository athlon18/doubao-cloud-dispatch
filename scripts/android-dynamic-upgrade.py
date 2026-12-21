#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Android dynamic signer upgrade planner (private, local-only helper).

This tool does NOT sign requests and does NOT mark a version verified.  It turns a
new Doubao APK into an auditable upgrade bundle for the next version:

  inspect  compare APK metadata, libmetasec_ml.so digest, and dex placement with
           the current private manifest;
  prepare  additionally extract the selected native library/dex files and write a
           *candidate* `dcd.android-dynamic-profile/v1` manifest.

Version-specific anchors that cannot be derived from the APK (signer helper
offset, fresh bootstrap profile/init config, and optional device-scope metadata)
must be supplied by the operator.  Real APKs, libs, dex files, manifests and
reports are private: keep the output directory at 0700 and files at 0600.  Never
commit generated output to the public repository or print request/session data.

Usage:
  python scripts/android-dynamic-upgrade.py inspect \
      --apk /private/doubao_16.2.1.apk \
      --base-manifest /private/profile_16.2.0.json \
      --report /private/16.2.1/upgrade_report.json

  python scripts/android-dynamic-upgrade.py prepare \
      --apk /private/doubao_16.2.1.apk \
      --base-manifest /private/profile_16.2.0.json \
      --out-dir /private/profiles/16.2.1 \
      --signer-offset 0x000000 \
      --bootstrap-profile /private/16.2.1/msb_profile.json \
      --bootstrap-init-config /private/16.2.1/msb_init_config.json

Exit codes: 0 report/manifest produced; 1 validation or I/O error.
stdout is a single JSON summary object; it never contains cookie/token/header data.
"""
import argparse
import hashlib
import io
import json
import os
import struct
import sys
import zipfile

SCHEMA = "dcd.android-dynamic-profile/v1"
DEFAULT_ABI = "armeabi-v7a"
TOOL_VERSION = "1"


class UpgradeError(Exception):
    def __init__(self, code, **extra):
        super().__init__(code)
        self.code = code
        self.extra = extra


def fail(code, **extra):
    payload = {"ok": False, "error": code}
    payload.update(extra)
    print(json.dumps(payload, ensure_ascii=False))
    return 1


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_json(path, label):
    if not path or not os.path.isfile(path):
        raise UpgradeError(label + "_missing")
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        raise UpgradeError(label + "_invalid")


def resolve_from(base_dir, value):
    if not isinstance(value, str) or not value.strip():
        return ""
    p = value.strip()
    return os.path.abspath(p if os.path.isabs(p) else os.path.join(base_dir, p))


def uleb128(data, offset):
    result = 0
    shift = 0
    while offset < len(data):
        b = data[offset]
        offset += 1
        result |= (b & 0x7F) << shift
        if not (b & 0x80):
            return result, offset
        shift += 7
        if shift > 35:
            break
    raise ValueError("bad uleb128")


def parse_dex_classes(data):
    """Return {descriptor: {"super": str|None, "interfaces": [str], "dex": name?}}.

    Pure-stdlib reader for the DEX header/string/type/class_def tables; it only
    reads class metadata and never executes bytecode.
    """
    if len(data) < 112 or data[:4] != b"dex\n":
        return {}
    string_ids_size, string_ids_off, type_ids_size, type_ids_off = struct.unpack_from("<IIII", data, 56)
    class_defs_size, class_defs_off = struct.unpack_from("<II", data, 96)
    if string_ids_size > 2_000_000 or type_ids_size > 2_000_000 or class_defs_size > 2_000_000:
        raise ValueError("dex_table_too_large")

    strings = []
    for i in range(string_ids_size):
        str_data_off = struct.unpack_from("<I", data, string_ids_off + 4 * i)[0]
        _, p = uleb128(data, str_data_off)
        end = data.find(b"\x00", p)
        if end < 0:
            raise ValueError("dex_string_unterminated")
        strings.append(data[p:end].decode("utf-8", "replace"))

    types = []
    for i in range(type_ids_size):
        idx = struct.unpack_from("<I", data, type_ids_off + 4 * i)[0]
        if idx >= len(strings):
            raise ValueError("dex_type_out_of_range")
        types.append(strings[idx])

    out = {}
    for i in range(class_defs_size):
        class_idx, _access, super_idx, interfaces_off = struct.unpack_from("<IIII", data, class_defs_off + 32 * i)
        if class_idx >= len(types):
            continue
        descriptor = types[class_idx]
        superclass = types[super_idx] if super_idx != 0xFFFFFFFF and super_idx < len(types) else None
        interfaces = []
        if interfaces_off:
            count = struct.unpack_from("<I", data, interfaces_off)[0]
            if count < 10000:
                for j in range(count):
                    tidx = struct.unpack_from("<H", data, interfaces_off + 4 + 2 * j)[0]
                    if tidx < len(types):
                        interfaces.append(types[tidx])
        out[descriptor] = {"super": superclass, "interfaces": interfaces}
    return out


def dex_sort_key(name):
    base = os.path.basename(name)
    if base == "classes.dex":
        return (1, base)
    if base.startswith("classes") and base.endswith(".dex"):
        suffix = base[len("classes"):-len(".dex")]
        if suffix.isdigit():
            return (int(suffix), base)
    return (10**9, base)


def normalize_class_name(value):
    text = str(value or "").strip().replace(".", "/")
    if text.startswith("L"):
        text = text[1:]
    if text.endswith(";"):
        text = text[:-1]
    return text.strip("/")


def class_descriptor(value):
    name = normalize_class_name(value)
    return "L" + name + ";" if name else ""


def abi_candidates(zf):
    out = []
    for name in zf.namelist():
        if name.startswith("lib/") and name.endswith("/libmetasec_ml.so"):
            parts = name.split("/")
            if len(parts) == 3 and parts[1] not in out:
                out.append(parts[1])
    return sorted(out)


def read_apk_metadata(apk_path, args, base_manifest):
    base_app = base_manifest.get("app") or {}
    overrides = {
        "package": args.package,
        "versionName": args.version_name,
        "versionCode": args.version_code,
    }
    if all(v is not None and str(v).strip() != "" for v in overrides.values()):
        try:
            version_code = int(overrides["versionCode"])
        except (TypeError, ValueError):
            raise UpgradeError("versionCode_invalid")
        return {
            "package": str(overrides["package"]).strip(),
            "versionName": str(overrides["versionName"]).strip(),
            "versionCode": version_code,
            "source": "cli",
        }

    try:
        try:
            from loguru import logger  # type: ignore
            logger.remove()
        except Exception:
            pass
        from androguard.core.apk import APK  # type: ignore
    except Exception:
        raise UpgradeError("apk_metadata_requires_androguard")

    try:
        _stderr = io.StringIO()
        old_stderr = sys.stderr
        sys.stderr = _stderr
        try:
            apk = APK(apk_path)
            package = apk.get_package()
            version_name = apk.get_androidversion_name()
            version_code = apk.get_androidversion_code()
        finally:
            sys.stderr = old_stderr
    except Exception:
        raise UpgradeError("apk_metadata_failed")

    if overrides["package"]:
        package = overrides["package"]
    if overrides["versionName"]:
        version_name = overrides["versionName"]
    if overrides["versionCode"] is not None:
        version_code = overrides["versionCode"]
    try:
        version_code = int(version_code)
    except (TypeError, ValueError):
        raise UpgradeError("versionCode_invalid")
    if not package or not str(version_name):
        raise UpgradeError("apk_metadata_incomplete")
    return {
        "package": str(package),
        "versionName": str(version_name),
        "versionCode": version_code,
        "source": "androguard",
        "_basePackage": base_app.get("package"),
    }


def analyze_apk(apk_path, base_manifest, args):
    if not os.path.isfile(apk_path):
        raise UpgradeError("apk_missing")
    abi = args.abi or (base_manifest.get("app") or {}).get("abi") or DEFAULT_ABI
    meta = read_apk_metadata(apk_path, args, base_manifest)

    try:
        zf = zipfile.ZipFile(apk_path)
    except (OSError, zipfile.BadZipFile):
        raise UpgradeError("apk_invalid")

    with zf:
        names = zf.namelist()
        lib_entry = f"lib/{abi}/libmetasec_ml.so"
        if lib_entry not in names:
            raise UpgradeError("library_missing", abi=abi, availableAbis=abi_candidates(zf))
        lib_bytes = zf.read(lib_entry)
        lib_sha = sha256_bytes(lib_bytes)
        base_lib = base_manifest.get("library") or {}
        base_sha = str(base_lib.get("sha256") or "").lower()

        dex_entries = [n for n in names if n.startswith("classes") and n.endswith(".dex") and "/" not in n]
        dex_entries.sort(key=dex_sort_key)
        class_map = {}
        dex_classes = {}
        for entry in dex_entries:
            try:
                classes = parse_dex_classes(zf.read(entry))
            except (ValueError, struct.error):
                raise UpgradeError("dex_invalid", dex=entry)
            dex_classes[entry] = classes
            for descriptor, info in classes.items():
                class_map[descriptor] = dict(info, dex=entry)

        native = base_manifest.get("native") or {}
        native_class = normalize_class_name(args.native_class or native.get("class"))
        native_method = str(args.native_method or native.get("method") or "")
        native_signature = str(args.native_signature or native.get("signature") or "")
        if not native_class or not native_method or not native_signature:
            raise UpgradeError("native_method_required")

        descriptor = class_descriptor(native_class)
        closure = []
        owner_dexes = []
        pending = [descriptor]
        seen = set()
        while pending:
            cur = pending.pop(0)
            if not cur or cur in seen:
                continue
            seen.add(cur)
            info = class_map.get(cur)
            if not info:
                continue
            closure.append(cur)
            if info["dex"] not in owner_dexes:
                owner_dexes.append(info["dex"])
            for parent in [info.get("super")] + list(info.get("interfaces") or []):
                if parent and parent not in seen:
                    pending.append(parent)

        base_dex_names = []
        for item in base_manifest.get("dex") or []:
            base = os.path.basename(str(item).replace("\\", "/"))
            if base and base not in base_dex_names:
                base_dex_names.append(base)
        present_set = set(dex_entries)
        selected = []
        for base in base_dex_names:
            if base in present_set:
                selected.append({"entry": base, "role": "base"})
        for owner in owner_dexes:
            if owner not in [s["entry"] for s in selected]:
                selected.append({"entry": owner, "role": "native-class-closure"})
        if not selected:
            # No base dex and native class absent: keep the largest dex as a safe placeholder is wrong;
            # fail explicitly so the operator resolves the native class name for this version.
            raise UpgradeError("dex_selection_empty")

        dex_info = []
        for item in selected:
            entry = item["entry"]
            raw = zf.read(entry)
            dex_info.append({
                "entry": entry,
                "role": item["role"],
                "bytes": len(raw),
                "sha256": sha256_bytes(raw),
            })

        warnings = []
        base_package = str((base_manifest.get("app") or {}).get("package") or "")
        if base_package and meta["package"] != base_package:
            warnings.append("app_package_changed")
        base_dex_missing = [b for b in base_dex_names if b not in present_set]
        if base_dex_missing:
            warnings.append("base_dex_missing")
        if descriptor not in class_map:
            warnings.append("native_class_not_found_in_dex")
        if base_sha and base_sha != lib_sha:
            warnings.append("library_hash_changed")
        elif base_sha:
            warnings.append("library_hash_unchanged")

        return {
            "abi": abi,
            "meta": meta,
            "libEntry": lib_entry,
            "libBytes": lib_bytes,
            "libSha256": lib_sha,
            "libraryChanged": bool(base_sha) and base_sha != lib_sha,
            "dexEntries": dex_entries,
            "selectedDex": dex_info,
            "baseDexMissing": base_dex_missing,
            "native": {
                "class": native_class,
                "method": native_method,
                "signature": native_signature,
            },
            "nativeClassFound": descriptor in class_map,
            "nativeClosure": closure,
            "warnings": warnings,
            "apkBytes": os.path.getsize(apk_path),
            "apkSha256": sha256_file(apk_path),
        }


def inspect_report(apk_path, base_manifest_path, base_manifest, analysis):
    base_lib = base_manifest.get("library") or {}
    base_app = base_manifest.get("app") or {}
    base_native = base_manifest.get("native") or {}
    report = {
        "tool": "android-dynamic-upgrade",
        "toolVersion": TOOL_VERSION,
        "mode": "inspect",
        "status": "candidate_unverified",
        "source": {
            "apk": os.path.abspath(apk_path),
            "bytes": analysis["apkBytes"],
            "sha256": analysis["apkSha256"],
            "abi": analysis["abi"],
        },
        "baseManifest": os.path.abspath(base_manifest_path),
        "app": {
            "package": analysis["meta"]["package"],
            "versionName": analysis["meta"]["versionName"],
            "versionCode": analysis["meta"]["versionCode"],
            "abi": analysis["abi"],
            "basePackage": base_app.get("package"),
            "baseVersionName": base_app.get("versionName"),
            "baseVersionCode": base_app.get("versionCode"),
            "metadataSource": analysis["meta"]["source"],
        },
        "library": {
            "entry": analysis["libEntry"],
            "bytes": len(analysis["libBytes"]),
            "sha256": analysis["libSha256"],
            "baseSha256": str(base_lib.get("sha256") or "").lower() or None,
            "changed": analysis["libraryChanged"],
        },
        "dex": {
            "available": analysis["dexEntries"],
            "baseMissing": analysis["baseDexMissing"],
            "selected": analysis["selectedDex"],
            "nativeClosure": analysis["nativeClosure"],
        },
        "native": {
            "base": {
                "class": base_native.get("class"),
                "method": base_native.get("method"),
                "signature": base_native.get("signature"),
            },
            "proposed": analysis["native"],
            "nativeClassFound": analysis["nativeClassFound"],
        },
        "warnings": analysis["warnings"],
        "requiresManualReview": [
            "signer.offset",
            "bootstrap.profile",
            "bootstrap.initConfig",
            "bootstrap.reportHost",
            "bootstrap.deviceId",
            "bootstrap.installId",
            "bootstrap.activity",
        ],
        "nextSteps": [
            "Re-locate the version-specific HTTP signer helper offset and verify it with golem -test-offset / -stdin-request.",
            "Capture fresh bootstrap profile/init config and refresh ee.info/session bundle from the logged-in target device.",
            "Run prepare with explicit manual anchors, then complete L0-L3 validation before changing the version matrix.",
        ],
    }
    return report


def write_private_file(path, text):
    parent = os.path.dirname(os.path.abspath(path))
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def parse_scene(value, default=1):
    try:
        out = int(value if value is not None else default)
    except (TypeError, ValueError):
        raise UpgradeError("scene_invalid")
    if out < 0 or out > 2_147_483_647:
        raise UpgradeError("scene_invalid")
    return out


def parse_offset(value):
    text = str(value or "").strip()
    if not text:
        raise UpgradeError("signer_offset_required")
    try:
        if text.lower().startswith("0x"):
            parsed = int(text, 16)
        else:
            parsed = int(text, 10)
    except ValueError:
        raise UpgradeError("signer_offset_invalid")
    if parsed < 0:
        raise UpgradeError("signer_offset_invalid")
    return text


def prepare_bundle(args, base_manifest_path, base_manifest, analysis):
    if not args.out_dir:
        raise UpgradeError("out_dir_required")
    out_dir = os.path.abspath(args.out_dir)
    if os.path.exists(out_dir) and os.listdir(out_dir):
        raise UpgradeError("out_dir_not_empty")
    os.makedirs(out_dir, exist_ok=True)
    try:
        os.chmod(out_dir, 0o700)
    except OSError:
        pass

    offset = parse_offset(args.signer_offset)
    scene = parse_scene(args.scene, (base_manifest.get("signer") or {}).get("scene", 1))
    if not args.bootstrap_profile or not os.path.isfile(args.bootstrap_profile):
        raise UpgradeError("bootstrap_profile_missing")
    if not args.bootstrap_init_config or not os.path.isfile(args.bootstrap_init_config):
        raise UpgradeError("bootstrap_init_config_missing")

    with zipfile.ZipFile(args.apk) as zf:
        lib_out = os.path.join(out_dir, "libmetasec_ml.so")
        with open(lib_out, "wb") as fh:
            fh.write(analysis["libBytes"])
        try:
            os.chmod(lib_out, 0o600)
        except OSError:
            pass

        dex_out_dir = os.path.join(out_dir, "dex")
        os.makedirs(dex_out_dir, exist_ok=True)
        dex_rel = []
        for item in analysis["selectedDex"]:
            out = os.path.join(dex_out_dir, item["entry"])
            with open(out, "wb") as fh:
                fh.write(zf.read(item["entry"]))
            try:
                os.chmod(out, 0o600)
            except OSError:
                pass
            dex_rel.append("dex/" + item["entry"])

    base_dir = os.path.dirname(os.path.abspath(base_manifest_path))
    base_golem = base_manifest.get("golem") or {}
    base_bootstrap = base_manifest.get("bootstrap") or {}
    base_native = base_manifest.get("native") or {}

    golem = {}
    exe = resolve_from(base_dir, base_golem.get("executable"))
    if not exe:
        raise UpgradeError("golem_executable_missing")
    golem["executable"] = exe
    cwd = resolve_from(base_dir, base_golem.get("cwd") or ".")
    if not cwd:
        raise UpgradeError("golem_cwd_missing")
    golem["cwd"] = cwd
    if base_golem.get("unicorn"):
        golem["unicorn"] = resolve_from(base_dir, base_golem.get("unicorn"))
    if isinstance(base_golem.get("args"), list) and base_golem["args"]:
        golem["args"] = [str(x) for x in base_golem["args"]]

    bootstrap = {
        "profile": os.path.abspath(args.bootstrap_profile),
        "initConfig": os.path.abspath(args.bootstrap_init_config),
    }
    for key, override in [
        ("reportHost", args.report_host),
        ("deviceId", args.device_id),
        ("installId", args.install_id),
        ("activity", args.activity),
    ]:
        if override is not None and str(override).strip() != "":
            bootstrap[key] = str(override).strip()
        elif base_bootstrap.get(key):
            bootstrap[key] = base_bootstrap.get(key)

    lib_unchanged = not analysis["libraryChanged"] and bool((base_manifest.get("library") or {}).get("sha256"))
    native_unchanged = (
        normalize_class_name(base_native.get("class")) == analysis["native"]["class"]
        and str(base_native.get("method") or "") == analysis["native"]["method"]
        and str(base_native.get("signature") or "") == analysis["native"]["signature"]
    )
    native = dict(analysis["native"])
    entry_override = args.native_entry
    if entry_override is not None and str(entry_override).strip() != "":
        native["entry"] = str(entry_override).strip()
    elif lib_unchanged and native_unchanged and base_native.get("entry"):
        native["entry"] = base_native.get("entry")

    manifest = {
        "schema": SCHEMA,
        "app": {
            "package": analysis["meta"]["package"],
            "versionName": analysis["meta"]["versionName"],
            "versionCode": analysis["meta"]["versionCode"],
            "abi": analysis["abi"],
        },
        "library": {
            "path": "libmetasec_ml.so",
            "sha256": analysis["libSha256"],
        },
        "golem": golem,
        "dex": dex_rel,
        "native": native,
        "signer": {
            "offset": offset,
            "scene": scene,
        },
        "bootstrap": bootstrap,
    }
    if base_manifest.get("timeoutMs") is not None:
        manifest["timeoutMs"] = base_manifest.get("timeoutMs")

    manifest_path = os.path.join(out_dir, "profile.candidate.json")
    report_path = os.path.join(out_dir, "upgrade_report.json")
    report = inspect_report(args.apk, base_manifest_path, base_manifest, analysis)
    report["mode"] = "prepare"
    report["outputs"] = {
        "manifest": manifest_path,
        "report": report_path,
        "library": lib_out,
        "dex": [os.path.join(out_dir, p) for p in dex_rel],
    }
    report["candidate"] = {
        "schema": SCHEMA,
        "app": manifest["app"],
        "signer": manifest["signer"],
        "nativeEntry": manifest["native"].get("entry"),
        "bootstrapKeys": sorted(bootstrap.keys()),
        "profile": manifest_path,
    }
    if not analysis["nativeClassFound"]:
        report["warnings"].append("candidate_needs_native_class_review")
    report["warnings"].append("candidate_not_verified_live")
    report["nextSteps"] = [
        "Verify native registration with golem -dump-natives on the extracted lib/dex.",
        "Run the sidecar smoke test with the candidate manifest; verify seven dynamic headers.",
        "Refresh ee.info/session bundle, run new-session + follow-up live acceptance, and record evidence privately.",
        "Only after L3 acceptance, update docs/mobile-offline-overview.md matrix and CHANGELOG.md with the new verified version.",
    ]

    write_private_file(manifest_path, json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    write_private_file(report_path, json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    return manifest_path, report_path, report


def build_parser():
    parser = argparse.ArgumentParser(description="DCD Android dynamic signer upgrade planner")
    sub = parser.add_subparsers(dest="command", required=True)

    def common(p):
        p.add_argument("--apk", required=True, help="target version APK (private)")
        p.add_argument("--base-manifest", required=True, help="previous private manifest JSON")
        p.add_argument("--abi", default=None, help="ABI to inspect (default: base manifest abi or armeabi-v7a)")
        p.add_argument("--package", default=None, help="optional metadata override (skips androguard when all three set)")
        p.add_argument("--version-name", default=None)
        p.add_argument("--version-code", default=None)
        p.add_argument("--report", default=None, help="write JSON report to this private path")
        p.add_argument("--native-class", default=None)
        p.add_argument("--native-method", default=None)
        p.add_argument("--native-signature", default=None)

    p_inspect = sub.add_parser("inspect", help="compare APK metadata/library/dex against the base manifest")
    common(p_inspect)

    p_prepare = sub.add_parser("prepare", help="inspect plus extract files and write a candidate private manifest")
    common(p_prepare)
    p_prepare.add_argument("--out-dir", required=True, help="new empty private directory (0700 recommended)")
    p_prepare.add_argument("--signer-offset", required=True, help="manually verified signer helper offset (e.g. 0x19fd95)")
    p_prepare.add_argument("--scene", default=None, help="golem scene (default: base manifest or 1)")
    p_prepare.add_argument("--bootstrap-profile", required=True, help="fresh private msb_profile.json")
    p_prepare.add_argument("--bootstrap-init-config", required=True, help="fresh private msb_init_config.json")
    p_prepare.add_argument("--native-entry", default=None, help="optional native entry audit offset")
    p_prepare.add_argument("--report-host", default=None)
    p_prepare.add_argument("--device-id", default=None)
    p_prepare.add_argument("--install-id", default=None)
    p_prepare.add_argument("--activity", default=None)
    return parser


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        base_manifest = load_json(args.base_manifest, "manifest")
        if base_manifest.get("schema") != SCHEMA:
            raise UpgradeError("manifest_schema_mismatch")
        analysis = analyze_apk(args.apk, base_manifest, args)

        if args.command == "inspect":
            report = inspect_report(args.apk, args.base_manifest, base_manifest, analysis)
            if args.report:
                write_private_file(args.report, json.dumps(report, ensure_ascii=False, indent=2) + "\n")
                out = {
                    "ok": True,
                    "mode": "inspect",
                    "status": report["status"],
                    "app": report["app"],
                    "libraryChanged": report["library"]["changed"],
                    "nativeClassFound": report["native"]["nativeClassFound"],
                    "selectedDex": [d["entry"] for d in report["dex"]["selected"]],
                    "warnings": report["warnings"],
                    "report": os.path.abspath(args.report),
                }
            else:
                out = report
            print(json.dumps(out, ensure_ascii=False))
            return 0

        manifest_path, report_path, report = prepare_bundle(args, args.base_manifest, base_manifest, analysis)
        print(json.dumps({
            "ok": True,
            "mode": "prepare",
            "status": report["status"],
            "app": report["app"],
            "libraryChanged": report["library"]["changed"],
            "nativeClassFound": report["native"]["nativeClassFound"],
            "selectedDex": [d["entry"] for d in report["dex"]["selected"]],
            "manifest": manifest_path,
            "report": report_path,
            "warnings": report["warnings"],
        }, ensure_ascii=False))
        return 0
    except UpgradeError as exc:
        return fail(exc.code, **exc.extra)
    except Exception:
        return fail("upgrade_internal_error")


if __name__ == "__main__":
    sys.exit(main())