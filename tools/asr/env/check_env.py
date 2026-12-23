"""Environment check for the Tarazu ASR worker. Prints versions and machine facts as JSON; makes no network connection, loads no model.

    python -I tools/asr/env/check_env.py [--strict]

--strict exits 1 if any pinned package is missing or differs from tools/asr/env/requirements-desktop.txt.
"""
import importlib.metadata as md
import json
import os
import platform
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def pins():
    out = {}
    for line in open(os.path.join(HERE, "requirements-desktop.txt"), encoding="utf8"):
        m = re.match(r"^([A-Za-z0-9_.-]+)==([0-9][^\s#]*)", line.strip())
        if m:
            out[m.group(1).lower().replace("_", "-")] = m.group(2)
    return out


def main():
    want, found, problems = pins(), {}, []
    for name, ver in want.items():
        try:
            have = md.version(name)
        except md.PackageNotFoundError:
            have = None
        found[name] = {"pinned": ver, "installed": have}
        if have != ver:
            problems.append(f"{name}: pinned {ver}, installed {have}")
    info = {"python": platform.python_version(), "platform": platform.platform(), "machine": platform.machine(), "cpuCount": os.cpu_count(),
            "venv": sys.prefix != getattr(sys, "base_prefix", sys.prefix), "packages": found,
            "offlineEnv": {k: os.environ.get(k) for k in ("HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE", "HTTPS_PROXY", "HF_TOKEN")}, "problems": problems}
    try:
        import onnxruntime as ort
        info["onnxruntimeProviders"] = ort.get_available_providers()
    except Exception as e:  # noqa: BLE001
        info["onnxruntimeProviders"] = f"unavailable: {e}"
    try:
        import ctranslate2 as ct
        info["ctranslate2"] = {"version": ct.__version__, "cpuTypes": sorted(ct.get_supported_compute_types("cpu"))}
    except Exception as e:  # noqa: BLE001
        info["ctranslate2"] = f"unavailable: {e}"
    print(json.dumps(info, indent=2))
    if "--strict" in sys.argv and problems:
        sys.exit(1)


main()
