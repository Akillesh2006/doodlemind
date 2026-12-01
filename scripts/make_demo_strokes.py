"""Stream 3 recognized human drawings (<= 8 strokes) per class from Quick, Draw! simplified ndjson."""

import json
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CLASSES_PATH = ROOT / "web" / "data" / "classes.json"
OUT_PATH = ROOT / "web" / "data" / "demo_strokes.json"
BASE_URL = "https://storage.googleapis.com/quickdraw_dataset/full/simplified/"

TARGET_PER_CLASS = 3
MAX_STROKES = 8


def fetch_samples_for_class(class_name: str) -> list:
    url = f"{BASE_URL}{urllib.parse.quote(class_name)}.ndjson"
    collected = []
    req = urllib.request.Request(url, headers={"User-Agent": "DoodleMind/2.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        for raw_line in resp:
            if not raw_line:
                continue
            record = json.loads(raw_line.decode("utf-8"))
            if not record.get("recognized"):
                continue
            drawing = record.get("drawing", [])
            if 1 <= len(drawing) <= MAX_STROKES:
                # Keep only [xs, ys] per stroke
                collected.append([[stroke[0], stroke[1]] for stroke in drawing])
                if len(collected) >= TARGET_PER_CLASS:
                    break
    return collected


def main():
    classes = json.loads(CLASSES_PATH.read_text(encoding="utf-8"))
    result = {}
    for idx, item in enumerate(classes, 1):
        name = item["name"]
        drawings = fetch_samples_for_class(name)
        result[name] = drawings
        print(f"[{idx:02d}/{len(classes)}] {name}: {len(drawings)} drawings")

    OUT_PATH.write_text(json.dumps(result, separators=(",", ":")), encoding="utf-8")
    size_kb = OUT_PATH.stat().st_size / 1024
    print(f"\nSaved {OUT_PATH} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
