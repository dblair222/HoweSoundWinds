#!/usr/bin/env python3
"""Fetch Environment Canada data and write the static dashboard snapshot."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from server import load_wind_data


def main():
    output = ROOT / "data" / "wind.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_name(".wind.json.tmp")
    try:
        with temporary.open("w", encoding="utf-8") as snapshot_file:
            data = load_wind_data()
            json.dump(data, snapshot_file, ensure_ascii=False, separators=(",", ":"))
            snapshot_file.write("\n")
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"Wind snapshot updated: {data['checkedAt']}")


if __name__ == "__main__":
    main()
