#!/usr/bin/env python3
"""
Fetch AAPB transcripts from the public S3 bucket the catalog itself reads.

The AAPB2 catalog code (app/models/transcript_file.rb, pb_core_presenter.rb)
looks for transcripts at
    https://s3.amazonaws.com/americanarchive.org/transcripts/{id}/{id}-transcript.{json,txt}
with a plain HTTP HEAD, and the ones that exist are world-readable (HTTP 200).
The same text is what the catalog's Solr `text` field indexes, so this is how
the catalog finds "Milwaukee" in broadcasts where the word is only spoken.

The credentialed /api/{id}/transcript endpoint (Transcripts Research Access)
is NOT used here; we only read files the public catalog already uses.

Output: transcripts.jsonl.gz  {"id", "source": "s3-json"|"s3-txt", "chars", "text"}
State:  transcripts_done.txt (ids already fetched or known missing) for resume.

Usage: python3 fetch_transcripts.py [records.jsonl] [workers]
"""
import concurrent.futures as cf
import gzip
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request

DIR = os.path.dirname(os.path.abspath(__file__))
RECORDS = sys.argv[1] if len(sys.argv) > 1 else f"{DIR}/records.jsonl"
WORKERS = int(sys.argv[2]) if len(sys.argv) > 2 else 24
OUT = f"{DIR}/transcripts.jsonl.gz"
DONE = f"{DIR}/transcripts_done.txt"
BASE = "https://s3.amazonaws.com/americanarchive.org/transcripts"
UA = {"User-Agent": "Station-Historian-research/1.0 (AAPB metadata mirror; contact: tarik)"}

lock = threading.Lock()
stats = {"found": 0, "missing": 0, "bytes": 0}


def norm_id(i):
    return i.replace("_", "-")


def request(url, method, tries=5):
    """Returns (status, body). Retries throttling/transient errors; 404/403 mean missing."""
    delay = 1.0
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA, method=method)
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status, (r.read() if method == "GET" else b"")
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                return e.code, b""
            time.sleep(delay + (attempt * 0.5))
            delay *= 2
        except Exception:
            time.sleep(delay)
            delay *= 2
    return 0, b""


def fetch(i):
    for ext in ("json", "txt"):
        url = f"{BASE}/{i}/{i}-transcript.{ext}"
        status, _ = request(url, "HEAD")
        if status != 200:
            continue
        status, raw = request(url, "GET")
        if status != 200 or not raw:
            continue
        try:
            body = raw.decode("utf-8", errors="replace")
            if ext == "json":
                data = json.loads(body)
                parts = data.get("parts") or []
                text = " ".join(str(p.get("text", "")).strip() for p in parts if p.get("text")).strip()
                # Speakers change -> paragraph breaks make snippets readable.
                chunks, last = [], None
                for p in parts:
                    t = str(p.get("text", "")).strip()
                    if not t:
                        continue
                    if last is not None and p.get("speaker_id") != last:
                        chunks[-1] += "\n"
                    if not chunks or chunks[-1].endswith("\n"):
                        chunks.append(t)
                    else:
                        chunks[-1] += " " + t
                    last = p.get("speaker_id")
                text = "".join(chunks)
            else:
                text = body
        except Exception:
            continue
        text = text.replace("\r\n", "\n").strip()
        if len(text) < 40:
            continue
        return {"id": i, "source": f"s3-{ext}", "chars": len(text), "text": text}
    return None


def main():
    done = set()
    if os.path.exists(DONE):
        done = set(open(DONE).read().split())
    ids = []
    seen = set()
    for line in open(RECORDS):
        r = json.loads(line)
        i = norm_id(r["identifier"])
        if i not in done and i not in seen:
            seen.add(i)
            ids.append(i)
    print(f"{len(ids)} records to check ({len(done)} already done)", flush=True)
    t0 = time.time()
    n = 0
    with gzip.open(OUT, "at") as out, open(DONE, "a") as dlog, cf.ThreadPoolExecutor(WORKERS) as ex:
        for res in ex.map(fetch, ids):
            n += 1
            i = ids[n - 1]
            if res:
                out.write(json.dumps(res) + "\n")
                stats["found"] += 1
                stats["bytes"] += res["chars"]
            else:
                stats["missing"] += 1
            dlog.write(i + "\n")
            if n % 500 == 0:
                out.flush()
                dlog.flush()
                mins = (time.time() - t0) / 60
                print(
                    f"{time.strftime('%H:%M:%S')} checked {n}/{len(ids)} | transcripts {stats['found']} | "
                    f"{stats['bytes'] / 1e6:.1f} Mchars | {mins:.1f} min",
                    flush=True,
                )
    print(f"DONE checked {n} found {stats['found']} missing {stats['missing']} in {(time.time() - t0) / 60:.1f} min", flush=True)


if __name__ == "__main__":
    main()
