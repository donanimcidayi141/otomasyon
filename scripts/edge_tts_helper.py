#!/usr/bin/env python3
import argparse
import asyncio
import json
import sys


def parse_args():
    parser = argparse.ArgumentParser()
    parser.add_argument("--text-file", required=True)
    parser.add_argument("--voice", required=True)
    parser.add_argument("--media", required=True)
    parser.add_argument("--timings", required=True)
    parser.add_argument("--rate", default="+0%")
    parser.add_argument("--volume", default="+0%")
    parser.add_argument("--pitch", default="+0Hz")
    return parser.parse_args()


async def run(args):
    import edge_tts

    with open(args.text_file, "r", encoding="utf-8") as handle:
        text = handle.read()

    communicate = edge_tts.Communicate(
        text,
        args.voice,
        rate=args.rate,
        volume=args.volume,
        pitch=args.pitch,
    )
    audio = bytearray()
    words = []
    async for chunk in communicate.stream():
        if chunk["type"] == "audio":
            audio.extend(chunk["data"])
        elif chunk["type"] in ("WordBoundary", "SentenceBoundary"):
            offset = chunk["offset"] / 1e7
            words.append(
                {
                    "word": chunk["text"],
                    "start": round(offset, 3),
                    "end": round(offset + chunk["duration"] / 1e7, 3),
                    "kind": chunk["type"],
                }
            )

    with open(args.media, "wb") as handle:
        handle.write(bytes(audio))
    with open(args.timings, "w", encoding="utf-8") as handle:
        json.dump({"words": words}, handle, ensure_ascii=False)

    last = words[-1]["end"] if words else 0.0
    sys.stdout.write(json.dumps({"words": len(words), "durationSec": last}))
    return 0


def main():
    args = parse_args()
    try:
        return asyncio.run(run(args))
    except Exception as error:
        sys.stderr.write(f"edge_tts_helper hata: {error}\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
