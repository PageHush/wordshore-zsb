#!/usr/bin/env python3
"""Validate 词岸's word data, page security posture, and referenced assets.

Exit code 0 means all hard checks pass. Coverage thresholds are reported as
warnings so a partially enriched word list cannot silently lose a word.
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_PATH = ROOT / "assets" / "js" / "data.js"
OFFICIAL_PATH = ROOT / "sources" / "official-3000.json"
INDEX_PATH = ROOT / "index.html"
MANIFEST_PATH = ROOT / "manifest.webmanifest"
REPORT_PATH = ROOT / "sources" / "validation-report.json"

EXPECTED_STAGES = {"entry": 2100, "core": 500, "extend": 400}


def normalize_label(value: str) -> str:
    return re.sub(r"\s+", "", (value or "").replace("’", "'"))


def canonical_payload(words: list[dict]) -> str:
    rows = []
    for word in words:
        senses = "|".join(f"{sense.get('pos', '')}:{sense.get('cn', '')}" for sense in word.get("senses", []))
        example = word.get("example") or {}
        rows.append("\x1f".join([
            word.get("id", ""), word.get("word", ""), word.get("label", ""),
            word.get("stage", ""), word.get("phonetic", ""), senses, example.get("en", "")
        ]))
    return "\n".join(rows)


def main() -> int:
    errors: list[str] = []
    warnings: list[str] = []
    checks: list[dict] = []

    def record(name: str, ok: bool, detail: str, hard: bool = True):
        checks.append({"name": name, "ok": ok, "detail": detail, "hard": hard})
        if not ok:
            (errors if hard else warnings).append(f"{name}: {detail}")

    if not DATA_PATH.exists():
        print("Missing data.js")
        return 1
    raw = DATA_PATH.read_text(encoding="utf-8")
    match = re.search(r"window\.WS_DATA\s*=\s*(\{.*\});\s*$", raw, re.S)
    if not match:
        print("Cannot parse data.js envelope")
        return 1
    bundle = json.loads(match.group(1))
    words = bundle.get("words", [])
    meta = bundle.get("meta", {})
    official = json.loads(OFFICIAL_PATH.read_text(encoding="utf-8"))

    record("词条总数", len(words) == 3000 and meta.get("count") == 3000, f"{len(words)} words / meta {meta.get('count')}")
    stage_counts = Counter(word.get("stage") for word in words)
    record("官方三层数量", dict(stage_counts) == EXPECTED_STAGES, json.dumps(dict(stage_counts), ensure_ascii=False))
    official_stage_counts = Counter({"entry": 2100, "core": 500, "extend": 400})
    official_stars = Counter({"": 2100, "*": 500, "**": 400})
    actual_stars = Counter(item.get("star", "") for item in official)
    record("官方来源三层标记", actual_stars == official_stars and dict(official_stage_counts) == EXPECTED_STAGES, json.dumps({k: actual_stars[k] for k in ("", "*", "**")}, ensure_ascii=False))

    ids = [word.get("id") for word in words]
    expected_ids = [f"w{i:04d}" for i in range(1, 3001)]
    record("词条 ID 连续且唯一", ids == expected_ids, f"{len(set(ids))} unique IDs")
    orders = [word.get("order") for word in words]
    record("官方顺序完整", orders == list(range(1, 3001)), f"{orders[:2]}…{orders[-2:] if orders else ''}")

    official_labels = {normalize_label(item["display"]) for item in official}
    data_labels = {normalize_label(word.get("label", "")) for word in words}
    record("与 3,000 官方词表逐条对应", official_labels == data_labels, f"official {len(official_labels)} / data {len(data_labels)} / overlap {len(official_labels & data_labels)}")

    missing_senses = []
    missing_phonetics = []
    missing_examples = []
    bad_senses = []
    bad_phonetics = []
    bad_examples = []
    bad_phrases = []
    for word in words:
        senses = word.get("senses") or []
        if not senses:
            missing_senses.append(word.get("word"))
        for sense in senses:
            cn = (sense.get("cn") or "").strip()
            if not cn or not re.search(r"[\u3400-\u9fff]", cn) or len(cn) > 90 or re.search(r"<[^>]+>", cn):
                bad_senses.append((word.get("word"), cn))
                break
        phonetic = (word.get("phonetic") or "").strip()
        if not phonetic:
            missing_phonetics.append(word.get("word"))
        elif any(mark in phonetic for mark in ("*", "?", "<", ">")) or len(phonetic) > 70:
            bad_phonetics.append((word.get("word"), phonetic))
        example = word.get("example")
        if not example:
            missing_examples.append(word.get("word"))
        else:
            en = (example.get("en") or "").strip()
            zh = (example.get("zh") or "").strip()
            if not en or not zh or re.search(r"<[^>]+>", en + zh) or len(en) > 240 or len(zh) > 200:
                bad_examples.append((word.get("word"), en[:40], zh[:40]))
        for phrase in word.get("phrases") or []:
            en = (phrase.get("en") or "").strip()
            zh = (phrase.get("zh") or "").strip()
            if not en or not zh or len(en) > 70:
                bad_phrases.append((word.get("word"), en, zh))
                break

    record("全部词条有中文释义", not missing_senses and not bad_senses, f"missing={len(missing_senses)} bad={len(bad_senses)}")
    record("全部词条有音标", not missing_phonetics and not bad_phonetics, f"missing={len(missing_phonetics)} bad={len(bad_phonetics)}")
    record("全部词条有合法短语", not bad_phrases, f"bad={len(bad_phrases)}")
    example_ratio = (len(words) - len(missing_examples) - len(bad_examples)) / max(1, len(words))
    record("例句覆盖率 ≥ 85%", example_ratio >= 0.85, f"{example_ratio:.1%} ({len(missing_examples)} missing, {len(bad_examples)} bad)", hard=False)

    canonical = canonical_payload(words)
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    record("数据 SHA-256 指纹", digest == meta.get("integrity"), f"{digest[:16]}… / meta {str(meta.get('integrity'))[:16]}…")

    # No user-facing content should carry network payloads or executable markup.
    unsafe_pattern = re.compile(r"(?:javascript:|data:text/html|<script\b|<iframe\b)", re.I)
    unsafe = []
    for word in words:
        payloads = [word.get("word", ""), word.get("label", ""), word.get("phonetic", ""), word.get("memory", "")]
        payloads.extend(sense.get("cn", "") for sense in word.get("senses", []))
        if word.get("example"):
            payloads.extend([word["example"].get("en", ""), word["example"].get("zh", "")])
        payloads.extend(phrase.get("en", "") + phrase.get("zh", "") for phrase in word.get("phrases", []))
        if any(unsafe_pattern.search(str(payload)) for payload in payloads):
            unsafe.append(word.get("word"))
    record("词库内容无可执行/外链载荷", not unsafe, f"unsafe={len(unsafe)}")
    record("词库体积 < 4 MB", DATA_PATH.stat().st_size < 4 * 1024 * 1024, f"{DATA_PATH.stat().st_size / 1024 / 1024:.2f} MB")

    # HTML / CSP / PWA checks
    index = INDEX_PATH.read_text(encoding="utf-8")
    csp_match = re.search(r'<meta http-equiv="Content-Security-Policy" content="([^"]+)">', index)
    csp = csp_match.group(1) if csp_match else ""
    required = ["default-src 'self'", "script-src 'self'", "style-src 'self'", "object-src 'none'", "connect-src 'none'", "base-uri 'none'"]
    missing_csp = [item for item in required if item not in csp]
    record("严格 CSP 指令完整", bool(csp_match) and not missing_csp, f"missing={missing_csp}")
    inline_handlers = re.findall(r"\son[a-z]+\s*=", index, re.I)
    record("页面无内联事件处理器", not inline_handlers, f"found={len(inline_handlers)}")
    inline_scripts = re.findall(r"<script(?![^>]*\bsrc=)[^>]*>", index, re.I)
    record("页面无内联脚本", not inline_scripts, f"found={len(inline_scripts)}")
    external_assets = re.findall(r'<(?:script|link|img|iframe)[^>]+(?:src|href)="(https?://[^"]+)"', index, re.I)
    record("页面无外部运行资源", not external_assets, f"external_assets={external_assets}")
    local_scripts = re.findall(r'<script[^>]+src="([^"]+)"', index)
    missing_scripts = [src for src in local_scripts if not (ROOT / src).exists()]
    record("所有脚本文件存在", not missing_scripts, f"missing={missing_scripts}")
    record("页面语言与移动视口", 'lang="zh-CN"' in index and 'name="viewport"' in index and "width=device-width" in index, "zh-CN / device-width")

    css = (ROOT / "assets" / "styles.css").read_text(encoding="utf-8")
    app_js = (ROOT / "assets" / "js" / "app.js").read_text(encoding="utf-8")
    core_js = (ROOT / "assets" / "js" / "core.js").read_text(encoding="utf-8")
    record("动态渲染不使用 innerHTML", "innerHTML" not in app_js and "outerHTML" not in app_js, "app.js textContent-first")
    record("无动态代码执行", not re.search(r"\beval\s*\(|new\s+Function\s*\(", app_js + core_js), "no eval / Function")
    record("样式无外部字体或图片", "url(http" not in css and "@import" not in css, "local-only CSS assets")

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    record("PWA manifest 完整", manifest.get("display") == "standalone" and manifest.get("start_url") and len(manifest.get("icons", [])) >= 2, manifest.get("short_name", ""))
    icon_missing = [entry["src"] for entry in manifest.get("icons", []) if not (ROOT / entry["src"]).exists()]
    record("PWA 图标存在", not icon_missing, f"missing={icon_missing}")

    server = (ROOT / "server.py").read_text(encoding="utf-8")
    record("服务器仅绑定回环地址", 'HOST = "127.0.0.1"' in server and "frame-ancestors 'none'" in server, "127.0.0.1 only")
    record("导入不信任任意 JSON", "sanitizeState" in core_js and "sanitizeCard" in core_js and "checksum" in app_js, "schema + checksum path present")

    # Placeholder source checks
    source_notes = "\n".join(path.read_text(encoding="utf-8") for path in [ROOT / "README.md", ROOT / "docs" / "DATA_SOURCES.md"] if path.exists())
    record("数据来源文档存在", bool(source_notes), "README + DATA_SOURCES.md")

    warnings_list = warnings
    report = {
        "ok": not errors,
        "checkedAt": __import__("datetime").datetime.now().isoformat(timespec="seconds"),
        "summary": {
            "words": len(words),
            "stages": dict(stage_counts),
            "senses": sum(len(word.get("senses", [])) for word in words),
            "examples": len(words) - len(missing_examples) - len(bad_examples),
            "exampleCoverage": round(example_ratio, 4),
            "phrases": sum(1 for word in words if word.get("phrases")),
            "phonetics": len(words) - len(missing_phonetics),
            "integrity": meta.get("integrity"),
        },
        "checks": checks,
        "errors": errors,
        "warnings": warnings_list,
    }
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    for item in checks:
        print(("PASS" if item["ok"] else ("WARN" if not item["hard"] else "FAIL")).ljust(5), item["name"], "—", item["detail"])
    if warnings:
        print("\nWarnings:")
        for warning in warnings:
            print(" -", warning)
    if errors:
        print("\nErrors:")
        for error in errors:
            print(" -", error)
        return 1
    print(f"\nValidation passed: {len(words)} words, {report['summary']['exampleCoverage']:.1%} example coverage.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
