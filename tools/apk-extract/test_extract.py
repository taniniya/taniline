import json
import struct
import tempfile
import unittest
import zipfile
from pathlib import Path

import extract


def make_dex(strings):
    # Minimal DEX-shaped file: header, string_id table, then encoded strings.
    header_size = 0x70
    ids_off = header_size
    data_off = ids_off + len(strings) * 4
    data = bytearray(b"\0" * data_off)
    data[:8] = b"dex\n035\0"
    struct.pack_into("<I", data, 0x20, data_off)  # file_size
    struct.pack_into("<I", data, 0x24, header_size)
    struct.pack_into("<I", data, 0x38, len(strings))
    struct.pack_into("<I", data, 0x3C, ids_off)
    offsets = []
    for value in strings:
        offsets.append(len(data))
        encoded = value.encode("utf-8")
        data.append(len(value) & 0x7F)
        data.extend(encoded + b"\0")
    for index, offset in enumerate(offsets):
        struct.pack_into("<I", data, ids_off + index * 4, offset)
    struct.pack_into("<I", data, 0x20, len(data))
    return bytes(data)


class ExtractTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.apk = self.root / "sample.apk"
        self.planted = [
            "Lcom/example/ThriftClient;",
            "Lcom/example/ChatService;",
            "Lcom/example/AndromedaCall;",
            "https://api.line.example/v1",
            "https://legy.line-apps.com/",
            "getProfile",
            "sendMessage",
        ]
        with zipfile.ZipFile(self.apk, "w") as archive:
            archive.writestr("classes.dex", make_dex(self.planted))
            archive.writestr("lib/arm64-v8a/libvoice.so", b"fake native bytes")

    def tearDown(self):
        self.temp.cleanup()

    def test_extract_candidates_and_apk_metadata(self):
        result = extract.extract(self.apk)
        self.assertEqual(len(result["dex"]), 1)
        self.assertEqual(result["dex"][0]["name"], "classes.dex")
        self.assertEqual(result["native_libs"], [{"name": "lib/arm64-v8a/libvoice.so", "size": len(b"fake native bytes")}])
        self.assertEqual(result["string_count"], len(set(self.planted)))
        self.assertIn(self.planted[0], result["buckets"]["thrift_classes"])
        self.assertIn(self.planted[1], result["buckets"]["service_classes"])
        self.assertIn(self.planted[2], result["buckets"]["talk_square_call_classes"])
        self.assertIn(self.planted[4], result["buckets"]["endpoints"])
        self.assertIn("getProfile", result["buckets"]["method_like"])
        self.assertEqual(result["apk"]["size"], self.apk.stat().st_size)
        self.assertEqual(len(result["apk"]["sha256"]), 64)

    def test_diff_reports_added_string(self):
        old = extract.extract(self.apk)
        old["buckets"]["method_like"].remove("sendMessage")
        report = extract.diff_report(old, extract.extract(self.apk))
        self.assertIn("sendMessage", report)
        self.assertIn("Added: 1", report)


if __name__ == "__main__":
    unittest.main()
