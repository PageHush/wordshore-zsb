#!/usr/bin/env python3
"""Build the bundled 3,000-word vocabulary for 词岸.

Data provenance
---------------
* Official word list: Ministry of Education, *English Curriculum Standard for
  Higher Vocational Colleges (2021)*, Appendix: Vocabulary (3,000 entries).
  Extracted from the official PDF and stored as `sources/official-3000.json`.
* Chinese senses and examples: open dictionary data from ECDICT (MIT) and
  KyleBing/dict's CET4 / high-school word books. The latter is used only to
  enrich the study card fields; every official headword is retained.
* Curated overrides: `sources/curated-overrides.json` fixes specialist senses,
  abbreviations, and a small set of missing examples.

This script keeps the official list as the source of truth and never allows a
dictionary miss to drop a word. Run `python scripts/validate_data.py` after it.
"""
from __future__ import annotations

import argparse
import csv
import glob
import hashlib
import json
import os
import re
import sys
import unicodedata
from collections import Counter
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OFFICIAL_PATH = ROOT / "sources" / "official-3000.json"
OVERRIDES_PATH = ROOT / "sources" / "curated-overrides.json"
EXTRA_EXAMPLES_PATH = ROOT / "sources" / "extra-examples.json"
OUTPUT_PATH = ROOT / "assets" / "js" / "data.js"
REPORT_PATH = ROOT / "sources" / "build-report.json"

STAGE_BY_STAR = {"": "entry", "*": "core", "**": "extend"}
STAGE_LABELS = {"entry": "入门层", "core": "核心层", "extend": "拓展层"}
POS_MAP = {
    "n": "n.", "noun": "n.", "pl": "n.", "v": "v.", "vt": "v.", "vi": "v.",
    "verb": "v.", "a": "adj.", "adj": "adj.", "adjective": "adj.",
    "ad": "adv.", "adv": "adv.", "adverb": "adv.", "prep": "prep.",
    "pron": "pron.", "conj": "conj.", "art": "art.", "aux": "aux.",
    "num": "num.", "int": "int.", "interj": "int.", "abbr": "abbr.",
    "modal": "aux.", "phr": "phr.", "phrase": "phr.",
}
POS_ORDER = ["n.", "v.", "adj.", "adv.", "prep.", "pron.", "conj.", "art.", "aux.", "num.", "int.", "abbr.", "phr."]


def ascii_key(value: str) -> str:
    """Case/diacritic-insensitive lookup key; keeps acronym matching explicit."""
    value = unicodedata.normalize("NFKD", value or "")
    value = "".join(ch for ch in value if not unicodedata.combining(ch))
    value = (
        value.replace("’", "'").replace("‘", "'")
        .replace("–", "-").replace("—", "-").replace("−", "-")
    )
    return re.sub(r"\s+", " ", value.strip()).lower()


def clean_text(value: str | None, limit: int = 300) -> str:
    if not value:
        return ""
    value = re.sub(r"<[^>]+>", "", str(value))
    value = value.replace("\u00a0", " ").replace("\u200b", "")
    value = value.replace("\\n", " ").replace("\\r", " ").replace("\\t", " ")
    value = re.sub(r"\s+", " ", value).strip()
    if len(value) > limit:
        value = value[:limit].rstrip("，,；; ")
    return value


def normalize_pos(value: str | None) -> str:
    raw = (value or "").strip().lower().replace("&", " ").replace("/", " ")
    first = raw.split()[0] if raw else ""
    return POS_MAP.get(first, "")


def has_chinese(value: str) -> bool:
    return bool(re.search(r"[\u3400-\u9fff]", value or ""))


def clean_cn(value: str | None, limit: int = 76) -> str:
    value = clean_text(value, 300)
    if not value:
        return ""
    # Strip a leading part-of-speech fragment such as "v&vi" or "aux. ".
    value = re.sub(r"^(?:[a-zA-Z]+(?:&[a-zA-Z]+)?(?:\.[a-zA-Z.]+)?)(?=[\u3400-\u9fff])", "", value).strip()
    value = re.sub(r"\[[A-Za-z][^\]]*\]", "", value)
    value = re.sub(r"\[[^\]]{1,8}\]", "", value)
    value = re.sub(r"（[^）]{0,20}(?:英释|计|医|化|法|经|电|机|建|商)[^）]{0,20}）", "", value)
    value = re.sub(r"\.{3,}", "……", value)
    value = re.sub(r"…+", "……", value)
    value = re.sub(r"\s*[,，]\s*", "；", value)
    value = re.sub(r"；{2,}", "；", value)
    value = value.strip("；，, ")
    # Keep the most useful handful of senses, not a dictionary dump.
    chunks = [chunk.strip() for chunk in value.split("；") if chunk.strip()]
    chunks = [chunk for chunk in chunks if has_chinese(chunk)][:5]
    value = "；".join(chunks)[:limit].rstrip("；，, ")
    return value


def source_blocks(cet4: dict[str, list[dict]], high_school: dict[str, list[dict]], key: str):
    """Yield the exam-focused CET4 material first, then high-school material."""
    for block in cet4.get(key, []):
        yield "CET4", block
    for block in high_school.get(key, []):
        yield "高中词库", block


def pick_senses(cet4, high_school, key: str) -> tuple[list[dict], str]:
    """Merge source senses in reliability order, deduplicated and bounded."""
    candidates: list[tuple[int, str, dict]] = []
    for priority, (source, content) in enumerate(source_blocks(cet4, high_school, key)):
        for entry in content.get("trans") or []:
            if not isinstance(entry, dict):
                continue
            cn = clean_cn(entry.get("tranCn"))
            if not cn:
                continue
            pos = normalize_pos(entry.get("pos"))
            # Prefer senses that carry a useful part of speech; the source
            # sometimes emits a bare "v." with no meaning.
            candidates.append((priority, source, {"pos": pos, "cn": cn}))
    if candidates:
        candidates.sort(key=lambda item: item[0])
        senses: list[dict] = []
        seen: set[str] = set()
        for _, source, sense in candidates:
            fingerprint = f"{sense['pos']}|{sense['cn']}"
            if fingerprint in seen:
                continue
            if not sense["cn"] or len(sense["cn"]) < 1:
                continue
            if any(existing["pos"] == sense["pos"] and existing["cn"][:2] == sense["cn"][:2] for existing in senses):
                continue
            seen.add(fingerprint)
            senses.append(sense)
            if len(senses) >= 3:
                break
        return merge_senses(senses), "exam-dictionary"

    # ECDICT fallback -------------------------------------------------------
    row = pick_ecdict_row(key)
    if row:
        senses = clean_ecdict_senses(row.get("translation") or "")
        if senses:
            return senses, "ecdict"
    return [], "missing"


def listen_ecdict(path: Path) -> dict[str, list[dict]]:
    data: dict[str, list[dict]] = {}
    if not path.exists():
        return data
    with path.open("r", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            word = (row.get("word") or "").strip()
            if not word:
                continue
            data.setdefault(ascii_key(word), []).append(row)
    return data


def pick_ecdict_row(key: str, ecdict: dict[str, list[dict]] | None = None) -> dict | None:
    if ecdict is None:
        ecdict = ECDICT
    rows = ecdict.get(key) or []
    if not rows:
        return None
    # Prefer a row whose display word is exactly the key, otherwise the first
    # general-purpose row. This avoids e.g. the pronoun "it" hiding acronym IT.
    exact = [row for row in rows if ascii_key(row.get("word", "")) == key and row.get("word", "").isupper()]
    if exact:
        return exact[0]
    return rows[0]


def merge_senses(senses: list[dict]) -> list[dict]:
    """Merge repeated parts of speech into one readable definition line."""
    if not senses:
        return []
    has_pos = any(sense.get("pos") for sense in senses)
    grouped: dict[str, list[str]] = {}
    order: list[str] = []
    for sense in senses:
        pos = sense.get("pos") or ""
        if has_pos and not pos:
            continue
        if pos not in grouped:
            grouped[pos] = []
            order.append(pos)
        chunks = [chunk.strip() for chunk in (sense.get("cn") or "").split("；") if chunk.strip()]
        for chunk in chunks:
            if chunk not in grouped[pos]:
                grouped[pos].append(chunk)
    merged = []
    for pos in order:
        chunks = grouped[pos][:5]
        cn = "；".join(chunks)[:76].rstrip("；，, ")
        if cn:
            merged.append({"pos": pos, "cn": cn})
    return merged[:3]


def clean_ecdict_senses(translation: str) -> list[dict]:
    senses: list[dict] = []
    seen: set[str] = set()
    translation = (translation or "").replace("\\n", "\n").replace("\\r", "\n")
    for line in re.split(r"[\r\n]+", translation):
        line = clean_text(line, 180)
        if not line or line.startswith("["):
            continue
        line = re.sub(r"^\[[^\]]+\]\s*", "", line)
        if not has_chinese(line):
            continue
        match = re.match(r"^([a-zA-Z]+(?:\.[a-zA-Z]+)?)\.\s*(.+)$", line)
        if match:
            pos = normalize_pos(match.group(1))
            cn = clean_cn(match.group(2))
        else:
            pos = ""
            cn = clean_cn(line)
        if not cn:
            continue
        fingerprint = f"{pos}|{cn}"
        if fingerprint in seen:
            continue
        seen.add(fingerprint)
        senses.append({"pos": pos, "cn": cn})
        if len(senses) >= 3:
            break
    # Sort stable by conventional dictionary order when no source ordering.
    senses.sort(key=lambda sense: POS_ORDER.index(sense["pos"]) if sense["pos"] in POS_ORDER else 99)
    return senses


def normalize_phonetic(value: str | None) -> str:
    value = clean_text(value, 80)
    if not value:
        return ""
    value = value.strip("/[] ")
    value = value.split(";")[0].strip()
    replacements = {
        "ә": "ə", "є": "e", "ɛ": "e", "ɔ": "ɔ", "ɒ": "ɒ", "ɡ": "g",
        "^": "g", "`": "ˈ", "'": "ˈ", ",": "ˌ", "ˈˈ": "ˈ",
    }
    for old, new in replacements.items():
        value = value.replace(old, new)
    value = (value.replace("i:", "iː").replace("u:", "uː")
             .replace("ɑ:", "ɑː").replace("ɔ:", "ɔː").replace("ə:", "əː")
             .replace("ɒ:", "ɔː").replace("e:", "eː"))
    value = re.sub(r"\s+", " ", value).strip(" .·")
    return value


def phonetic_for(cet4, high_school, key: str, row: dict | None) -> str:
    for _, content in source_blocks(cet4, high_school, key):
        value = normalize_phonetic(content.get("usphone") or content.get("ukphone"))
        if value:
            return value
    if row:
        return normalize_phonetic(row.get("phonetic"))
    return ""


def clean_example_block(sentences: list[dict]) -> list[tuple[str, str]]:
    examples: list[tuple[str, str]] = []
    for sentence in sentences or []:
        if not isinstance(sentence, dict):
            continue
        en = clean_text(sentence.get("sContent"), 220)
        zh = clean_text(sentence.get("sCn"), 180)
        if not en or not zh or not has_chinese(zh):
            continue
        if "..." in en or "…" in en or "<b>" in en:
            continue
        if len(en) < 12 or len(en) > 180 or len(zh) < 3:
            continue
        if not re.search(r"[.!?]$", en):
            continue
        if not en[0].isupper() and not en[0].isdigit() and en[0] not in "‘“\"'":
            continue
        examples.append((en, zh))
    return examples


def choose_example(cet4, high_school, key: str, curated_key: str, curated: dict, primary: str) -> dict | None:
    if curated_key in curated.get("examples", {}):
        en, zh = curated["examples"][curated_key]
        return {"en": clean_text(en, 200), "zh": clean_text(zh, 160)}
    # Acronyms can collide with ordinary lowercase words in the source index
    # (IT vs. it). Never borrow an example for an acronym unless curated.
    if primary.isupper() and len(primary) > 1:
        return None

    candidates: list[tuple[int, str, str]] = []
    for source_priority, (_, content) in enumerate(source_blocks(cet4, high_school, key)):
        for en, zh in clean_example_block(((content.get("sentence") or {}).get("sentences") or [])):
            score = 0
            if 30 <= len(en) <= 105:
                score += 4
            if 12 <= len(zh) <= 70:
                score += 2
            if re.search(re.escape(primary[:max(3, min(6, len(primary)))]), en, re.I):
                score += 2
            score -= source_priority
            candidates.append((score, en, zh))
    if not candidates:
        return None
    candidates.sort(key=lambda item: (-item[0], len(item[1])))
    _, en, zh = candidates[0]
    zh = re.sub(r"\?。", "？", zh).replace("！。", "！")
    return {"en": en, "zh": zh}


GENERIC_PHRASE_TAILS = {"the", "a", "an", "some", "to be", "be", "to", "of", "in", "on", "at"}
PHRASE_BLACKLIST = {"a", "an", "the", "some", "to be", "be"}


PHRASE_SKIP_HEADS = {"with", "have", "as", "do", "be", "to", "of", "for", "in", "on", "at", "by", "will", "can"}


def choose_phrases(cet4, high_school, key: str, primary: str, curated_key: str, curated: dict) -> list[dict]:
    override = curated.get("phrases", {}).get(curated_key)
    if override:
        return [{"en": clean_text(en, 70), "zh": clean_text(zh, 80)} for en, zh in override][:2]
    if primary.isupper() and len(primary) > 1:
        return []
    if ascii_key(primary) in PHRASE_SKIP_HEADS:
        return []
    phrases: list[dict] = []
    seen: set[str] = set()
    head = ascii_key(primary)
    for _, content in source_blocks(cet4, high_school, key):
        for item in ((content.get("phrase") or {}).get("phrases") or []):
            if not isinstance(item, dict):
                continue
            en = clean_text(item.get("pContent"), 70)
            zh = clean_text(item.get("pCn"), 80)
            if not en or not zh or not has_chinese(zh):
                continue
            if zh.startswith("[") or len(re.findall(r"[\u4e00-\u9fff]", zh)) < 2:
                continue
            if len(en) > 60 or any(mark in en for mark in ("http", "<", ">")):
                continue
            words = en.lower().split()
            if not words or ascii_key(words[0]) != head:
                continue
            if len(words) < 2 or len(words) > 5:
                continue
            tail = " ".join(words[1:])
            if tail in GENERIC_PHRASE_TAILS or en.lower() in PHRASE_BLACKLIST:
                continue
            fingerprint = en.lower()
            if fingerprint in seen:
                continue
            seen.add(fingerprint)
            phrases.append({"en": en, "zh": zh})
            if len(phrases) >= 2:
                return phrases
    return phrases


def choose_memory(cet4, high_school, key: str) -> str:
    for _, content in source_blocks(cet4, high_school, key):
        value = clean_text((content.get("remMethod") or {}).get("val"), 150)
        if value and has_chinese(value) and 8 <= len(value) <= 140:
            return value
    return ""


def parse_forms(row: dict | None) -> list[dict]:
    if not row:
        return []
    exchange = row.get("exchange") or ""
    labels = {"p": "过去式", "d": "过去分词", "i": "现在分词", "3": "第三人称单数", "s": "复数", "r": "比较级", "t": "最高级"}
    forms: list[dict] = []
    for part in exchange.split("/"):
        if ":" not in part:
            continue
        code, value = part.split(":", 1)
        value = clean_text(value, 40)
        if code in labels and value and re.fullmatch(r"[A-Za-z][A-Za-z' -]*", value):
            forms.append({"label": labels[code], "value": value})
        if len(forms) >= 4:
            break
    return forms


def frequency_for(row: dict | None) -> int:
    if not row:
        return 999999
    candidates = []
    for key in ("bnc", "frq"):
        try:
            value = int(row.get(key) or 0)
        except (TypeError, ValueError):
            value = 0
        if value > 0:
            candidates.append(value)
    return min(candidates) if candidates else 999999


def format_label(official_display: str) -> str:
    # Slash variants read better with spaces; parentheses stay attached to the
    # headword and are rendered as a secondary note by the UI.
    return re.sub(r"\s*/\s*", " / ", official_display).strip()


def load_ipa_module(path: Path):
    """Load the optional CMUdict-backed converter at build time only.

    The generated IPA strings are stored in data.js, so the runtime has no
    dependency on Python or CMUdict.
    """
    if not path.exists():
        return None
    try:
        sys.path.insert(0, str(path))
        import eng_to_ipa  # type: ignore
        return eng_to_ipa
    except Exception:
        return None


def ipa_for_word(converter, primary: str) -> str:
    if converter is None:
        return ""
    if primary.isupper() and len(primary) > 1:
        return ""
    if not re.fullmatch(r"[A-Za-z][A-Za-z' -]*", primary or ""):
        return ""
    try:
        value = converter.convert(primary)
    except Exception:
        return ""
    value = clean_text(value, 60)
    if not value or "*" in value or value.lower() == primary.lower():
        return ""
    return normalize_phonetic(value)


def canonical_payload(words: list[dict]) -> str:
    rows = []
    for word in words:
        senses = "|".join(f"{sense['pos']}:{sense['cn']}" for sense in word["senses"])
        rows.append("\x1f".join([
            word["id"], word["word"], word["label"], word["stage"],
            word["phonetic"], senses, (word.get("example") or {}).get("en", ""),
        ]))
    return "\n".join(rows)


def load_full(path: Path) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {}
    if not path.exists():
        return out
    with path.open("r", encoding="utf-8") as handle:
        data = json.load(handle)
    for entry in data:
        content = ((entry.get("content") or {}).get("word") or {}).get("content") or {}
        head = entry.get("headWord") or ((entry.get("content") or {}).get("word") or {}).get("wordHead")
        if not head:
            continue
        out.setdefault(ascii_key(head), []).append(content)
    return out


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-dir", default=os.environ.get("WORD_BANK_SOURCE_DIR", "D:/DS"),
                        help="Directory containing CET4_2.json, highschool/, and ecdict.csv")
    parser.add_argument("--ipa-src", default=os.environ.get("WORD_BANK_IPA_SRC", "D:/DS/ipa_pkg"),
                        help="Optional folder containing the eng_to_ipa package (CMUdict-based IPA)")
    args = parser.parse_args()
    source_dir = Path(args.source_dir)

    global ECDICT
    official = json.loads(OFFICIAL_PATH.read_text(encoding="utf-8"))
    curated = json.loads(OVERRIDES_PATH.read_text(encoding="utf-8"))
    if EXTRA_EXAMPLES_PATH.exists():
        extra_examples = json.loads(EXTRA_EXAMPLES_PATH.read_text(encoding="utf-8"))
        examples = curated.setdefault("examples", {})
        for word, pair in extra_examples.items():
            if word.startswith("_"):
                continue
            # Curated overrides win; the extra file only fills gaps.
            examples.setdefault(word, pair)
    cet4 = load_full(source_dir / "book-json-full-formatted_CET4_2.json")
    high_school: dict[str, list[dict]] = {}
    for path in sorted(glob.glob(str(source_dir / "highschool" / "*.json"))):
        for key, blocks in load_full(Path(path)).items():
            high_school.setdefault(key, []).extend(blocks)
    ECDICT = listen_ecdict(source_dir / "ecdict.csv")
    ipa_module = load_ipa_module(Path(args.ipa_src))

    if len(official) != 3000:
        raise SystemExit(f"Official list must contain exactly 3000 entries, got {len(official)}")
    stage_counts = Counter(STAGE_BY_STAR.get(item["star"], "entry") for item in official)
    expected = {"entry": 2100, "core": 500, "extend": 400}
    if dict(stage_counts) != expected:
        raise SystemExit(f"Unexpected stage counts: {dict(stage_counts)}")

    words: list[dict] = []
    missing_senses: list[str] = []
    missing_examples: list[str] = []
    missing_phonetics: list[str] = []
    source_stats = Counter()

    for item in official:
        display = item["display"].strip()
        primary = item["primary"].strip()
        key = ascii_key(primary)
        stage = STAGE_BY_STAR[item["star"]]
        row = pick_ecdict_row(key) if key else None

        # Exact acronym matching: ECDICT can contain both "it" and "IT".
        if primary.isupper() and row is None:
            row = next((candidate for candidate in (ECDICT.get(key) or []) if candidate.get("word", "").isupper()), None)

        curated_key = display
        override_senses = curated.get("senses", {}).get(curated_key)
        if override_senses:
            senses = [{"pos": pos.strip(), "cn": clean_cn(cn)} for pos, cn in override_senses]
            senses = [sense for sense in senses if sense["cn"]]
            source_label = "curated"
        else:
            senses, source_label = pick_senses(cet4, high_school, key)
        source_stats[source_label] += 1
        if not senses:
            missing_senses.append(display)

        phonetic = normalize_phonetic(curated.get("phonetic", {}).get(curated_key))
        if not phonetic:
            phonetic = ipa_for_word(ipa_module, primary) or phonetic_for(cet4, high_school, key, row)
        if not phonetic:
            missing_phonetics.append(display)

        example = choose_example(cet4, high_school, key, curated_key, curated, primary)
        if not example:
            missing_examples.append(display)

        label = format_label(display)
        word = {
            "id": f"w{len(words) + 1:04d}",
            "word": primary,
            "label": label,
            "stage": stage,
            "order": len(words) + 1,
            "phonetic": phonetic,
            "senses": senses,
            "example": example,
            "phrases": choose_phrases(cet4, high_school, key, primary, curated_key, curated),
            "memory": choose_memory(cet4, high_school, key),
            "forms": parse_forms(row),
            "freq": frequency_for(row),
        }
        words.append(word)

    # Alphabetical official order is preserved in `order`; `freq` only drives
    # the learning queue, never the authoritative library ordering.
    words.sort(key=lambda w: w["order"])

    integrity = hashlib.sha256(canonical_payload(words).encode("utf-8")).hexdigest()
    meta = {
        "name": "词岸 · 山东专升本英语官方词表",
        "version": "1.0.0",
        "builtAt": date.today().isoformat(),
        "count": len(words),
        "stageCounts": expected,
        "integrity": integrity,
        "integrityAlgorithm": "SHA-256",
        "defaultTargetDate": "2028-03-25",
        "officialSource": "教育部《高等职业教育专科英语课程标准（2021年版）》附录词汇表",
        "examBasis": "山东省2026年普通高等教育专科升本科招生考试英语（公共课）考试要求（2025-11-29发布）",
        "examBasisUrl": "https://www.sdzk.cn/NewsInfo.aspx?NewsID=7081",
        "standardUrl": "http://www.moe.gov.cn/srcsite/A07/moe_737/s3876_qt/202104/t20210409_525482.html",
    }
    data_js = (
        "/* Generated by scripts/build_vocab.py. Do not edit by hand.\n"
        "   Official 3,000-word list + open dictionary enrichments. */\n"
        "window.WS_DATA = "
        + json.dumps({"meta": meta, "words": words}, ensure_ascii=False, separators=(",", ":"))
        + ";\n"
    )
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(data_js, encoding="utf-8")

    report = {
        "generatedAt": meta["builtAt"],
        "count": len(words),
        "stageCounts": expected,
        "integrity": integrity,
        "sourceCounts": dict(source_stats),
        "coverage": {
            "senses": len(words) - len(missing_senses),
            "phonetics": len(words) - len(missing_phonetics),
            "examples": len(words) - len(missing_examples),
            "phrases": sum(1 for word in words if word["phrases"]),
            "memory": sum(1 for word in words if word["memory"]),
        },
        "missingSenses": missing_senses,
        "missingPhonetics": missing_phonetics,
        "missingExamples": missing_examples,
    }
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {OUTPUT_PATH} ({OUTPUT_PATH.stat().st_size:,} bytes)")
    print(f"Words: {len(words)} | stages: {dict(stage_counts)}")
    print(f"Integrity: {integrity}")
    print(f"Coverage: {report['coverage']}")
    print(f"Missing senses: {len(missing_senses)} | phonetics: {len(missing_phonetics)} | examples: {len(missing_examples)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
