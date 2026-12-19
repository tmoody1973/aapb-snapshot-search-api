"""Merge extra fields from the raw MODS harvest into the normalized records.

harvest_raw.py stores each record's full <mods:mods> document. This script
reads that file and the normalized records.jsonl and writes
records.enriched.jsonl with four extra fields:

  genres      - <genre> values (AAPB genre vocabulary: News, Interview, ...)
  series      - <relatedItem type="series"> titles
  collections - <relatedItem type="collection"> titles
  programs    - <relatedItem type="program"> titles

plus any <topic> elements folded into "subjects" (deduplicated).

The raw file is being appended to while this may run, so the reader tolerates a
truncated last gzip member.

Usage: python3 enrich_mods.py [records.jsonl] [raw/mods.jsonl.gz] [out.jsonl]
"""
import os
import json, os, re, sys, zlib

DIR = os.environ.get("AAPB_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)), "data"))
P = r"<(?:[a-z0-9]+:)?"
GENRE = re.compile(P + r"genre[^>]*>([^<]+)</(?:[a-z0-9]+:)?genre>")
RELATED = re.compile(
    P + r'relatedItem type="(series|collection|program)"[^>]*>\s*'
    + P + r"titleInfo[^>]*>\s*" + P + r"title>([^<]+)"
)
TOPIC = re.compile(P + r"topic[^>]*>([^<]+)</(?:[a-z0-9]+:)?topic>")


def read_raw(path):
    data = open(path, "rb").read()
    out, offset = b"", 0
    while offset < len(data):
        d = zlib.decompressobj(31)  # gzip, concatenated members
        try:
            out += d.decompress(data[offset:])
        except zlib.error:
            break
        if not d.eof:
            break  # last member still being written
        offset = len(data) - len(d.unused_data)
    for line in out.decode("utf-8", "ignore").splitlines():
        try:
            yield json.loads(line)
        except Exception:
            continue


def clean(values):
    seen = []
    for v in values:
        v = re.sub(r"\s+", " ", v).strip()
        if v and v not in seen:
            seen.append(v)
    return seen


def main(src, raw, dest):
    extra = {}
    for row in read_raw(raw):
        xml = row["mods"]
        items = RELATED.findall(xml)
        extra[row["identifier"]] = {
            "genres": clean(GENRE.findall(xml)),
            "series": clean(t for k, t in items if k == "series"),
            "collections": clean(t for k, t in items if k == "collection"),
            "programs": clean(t for k, t in items if k == "program"),
            "topics": clean(TOPIC.findall(xml)),
        }
    print(f"raw records with extras: {len(extra)}")

    n = enriched = 0
    with open(dest, "w") as out:
        for line in open(src):
            try:
                r = json.loads(line)
            except Exception:
                continue
            n += 1
            e = extra.get(r["identifier"])
            if e:
                enriched += 1
                subs = clean(r.get("subjects", []) + e["topics"])
                r["subjects"] = subs
                for k in ("genres", "series", "collections", "programs"):
                    if e[k]:
                        r[k] = e[k]
            out.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"records {n}, enriched {enriched} ({enriched / max(n, 1):.1%}), wrote {dest}")


if __name__ == "__main__":
    args = sys.argv[1:]
    main(
        args[0] if len(args) > 0 else f"{DIR}/records.jsonl",
        args[1] if len(args) > 1 else f"{DIR}/raw/mods.jsonl.gz",
        args[2] if len(args) > 2 else f"{DIR}/records.enriched.jsonl",
    )
