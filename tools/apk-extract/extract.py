#!/usr/bin/env python3
"""Extract candidate strings and native library inventory from an Android APK."""

import argparse
import hashlib
import json
import re
import struct
import sys
import zipfile
from pathlib import Path

BUCKET_NAMES = (
    "thrift_classes",
    "service_classes",
    "talk_square_call_classes",
    "endpoints",
    "method_like",
)
CLASS_RELATED = re.compile(r"^L.*;$")
METHOD_RE = re.compile(r"^[a-z][a-zA-Z0-9]{3,60}$")
METHOD_TOKENS = ("get", "send", "create", "acquire", "join", "login", "sync", "fetch")


def read_uleb128(data, offset):
    value = 0
    shift = 0
    for _ in range(5):
        if offset >= len(data):
            raise ValueError("truncated uleb128")
        byte = data[offset]
        offset += 1
        value |= (byte & 0x7F) << shift
        if not byte & 0x80:
            return value, offset
        shift += 7
    raise ValueError("oversized uleb128")


def dex_strings(data):
    """Return valid strings from the DEX string_ids table, skipping bad entries."""
    if len(data) < 0x40 or data[:4] != b"dex\n":
        return []
    try:
        count, ids_off = struct.unpack_from("<II", data, 0x38)
    except struct.error:
        return []
    # Avoid pathological allocations/loops and reject tables outside the file.
    if count > (len(data) // 4) or ids_off > len(data) or count * 4 > len(data) - ids_off:
        return []
    found = []
    for index in range(count):
        try:
            (item_off,) = struct.unpack_from("<I", data, ids_off + index * 4)
            if item_off >= len(data):
                continue
            _utf16_length, start = read_uleb128(data, item_off)
            end = data.find(b"\0", start)
            if end < 0:
                continue
            found.append(data[start:end].decode("utf-8", errors="replace"))
        except (ValueError, struct.error):
            continue
    return found


def classify(strings):
    buckets = {name: set() for name in BUCKET_NAMES}
    for value in strings:
        is_class = bool(CLASS_RELATED.match(value))
        lowered = value.lower()
        if is_class and "thrift" in lowered:
            buckets["thrift_classes"].add(value)
        if is_class and "service" in lowered:
            buckets["service_classes"].add(value)
        if is_class and any(term in lowered for term in ("talk", "square", "call", "andromeda", "e2ee", "letter")):
            buckets["talk_square_call_classes"].add(value)
        if any(term in lowered for term in ("line-apps.com", "naver.jp", "legy")) or (
            value.startswith("https://") and "line" in lowered
        ):
            buckets["endpoints"].add(value)
        if METHOD_RE.fullmatch(value) and any(token in value for token in METHOD_TOKENS):
            buckets["method_like"].add(value)
    result = {name: sorted(values) for name, values in buckets.items()}
    result["method_like"] = result["method_like"][:5000]
    return result


def extract(apk_path):
    apk_path = Path(apk_path)
    digest = hashlib.sha256()
    with apk_path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    all_strings = set()
    dex_rows = []
    native = []
    with zipfile.ZipFile(apk_path) as archive:
        for info in archive.infolist():
            if re.fullmatch(r"classes(?:\d+)?\.dex", Path(info.filename).name):
                strings = dex_strings(archive.read(info))
                all_strings.update(strings)
                dex_rows.append({"name": info.filename, "size": info.file_size, "string_count": len(set(strings))})
            elif info.filename.startswith("lib/") and info.filename.endswith(".so"):
                native.append({"name": info.filename, "size": info.file_size})
    dex_rows.sort(key=lambda row: row["name"])
    native.sort(key=lambda row: row["name"])
    return {
        "apk": {"name": apk_path.name, "sha256": digest.hexdigest(), "size": apk_path.stat().st_size},
        "dex": dex_rows,
        "native_libs": native,
        "string_count": len(all_strings),
        "buckets": classify(all_strings),
    }


def diff_report(old, new):
    lines = ["# APK Extraction Diff", "", "## String buckets", ""]
    old_buckets = old.get("buckets", {})
    new_buckets = new.get("buckets", {})
    for name in BUCKET_NAMES:
        before = set(old_buckets.get(name, []))
        after = set(new_buckets.get(name, []))
        added, removed = sorted(after - before), sorted(before - after)
        lines.extend((f"### {name}", "", f"- Added: {len(added)}", f"- Removed: {len(removed)}"))
        if added:
            lines.append("- Added examples: " + ", ".join(f"`{v}`" for v in added[:50]))
        if removed:
            lines.append("- Removed examples: " + ", ".join(f"`{v}`" for v in removed[:50]))
        lines.append("")
    lines.extend(("## Native libraries", ""))
    before = {row["name"]: row["size"] for row in old.get("native_libs", [])}
    after = {row["name"]: row["size"] for row in new.get("native_libs", [])}
    added_names = sorted(after.keys() - before.keys())
    removed_names = sorted(before.keys() - after.keys())
    changed = sorted(name for name in before.keys() & after.keys() if before[name] != after[name])
    lines.append(f"- Added ({len(added_names)}): " + (", ".join(f"`{n}` ({after[n]} bytes)" for n in added_names) or "none"))
    lines.append(f"- Removed ({len(removed_names)}): " + (", ".join(f"`{n}` ({before[n]} bytes)" for n in removed_names) or "none"))
    lines.append(f"- Size changes ({len(changed)}): " + (", ".join(f"`{n}` {before[n]} → {after[n]} bytes" for n in changed) or "none"))
    return "\n".join(lines) + "\n"


def summary(data):
    print(f"APK: {data['apk']['name']}")
    print(f"DEX files: {len(data['dex'])}")
    print(f"Native libraries: {len(data['native_libs'])}")
    print(f"Unique strings: {data['string_count']}")
    print("Bucket sizes:")
    for name in BUCKET_NAMES:
        print(f"  {name}: {len(data['buckets'][name])}")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk")
    parser.add_argument("--out", help="write extraction JSON to this path")
    parser.add_argument("--diff", help="compare with a previous extraction JSON")
    args = parser.parse_args(argv)
    try:
        result = extract(args.apk)
        if args.out:
            out_path = Path(args.out)
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        if args.diff:
            old = json.loads(Path(args.diff).read_text(encoding="utf-8"))
            print(diff_report(old, result), end="")
        elif not args.out:
            summary(result)
    except (OSError, zipfile.BadZipFile, json.JSONDecodeError, KeyError) as exc:
        print(f"extract.py: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
