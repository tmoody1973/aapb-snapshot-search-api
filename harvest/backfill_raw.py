"""Backfill raw MODS for records the sequential pass missed.

The OAI resumption token is a plain offset ("105100" -> next page "105200"), so any
page can be fetched directly. This fetches every page 0..TOTAL in parallel and keeps
the full <mods> document for records not already in raw/mods.jsonl.gz.

Output: raw/mods_backfill.jsonl.gz  {"identifier", "datestamp", "mods"}
Run: python3 backfill_raw.py
"""
import gzip, json, os, re, sys, time, threading
from concurrent.futures import ThreadPoolExecutor
import requests
import xml.etree.ElementTree as ET

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36"
BASE = "https://americanarchive.org/oai.xml"
DIR = "/home/ubuntu/aapb_harvest"
OUT = f"{DIR}/raw/mods_backfill.jsonl.gz"
LOG = f"{DIR}/backfill.log"
NS = {"oai": "http://www.openarchives.org/OAI/2.0/"}
TOTAL = 195764
WORKERS = 6


def log(msg):
    line = f"{time.strftime('%H:%M:%S')} {msg}"
    print(line, flush=True)
    with open(LOG, "a") as f:
        f.write(line + "\n")


def existing():
    ids = set()
    for path in [f"{DIR}/raw/mods.jsonl.gz", OUT]:
        if not os.path.exists(path):
            continue
        f = gzip.open(path, "rt", errors="replace")
        while True:
            try:
                line = f.readline()
            except Exception:
                break
            if not line:
                break
            try:
                ids.add(json.loads(line)["identifier"])
            except Exception:
                pass
    return ids


def fetch_page(offset, tries=6):
    for i in range(tries):
        try:
            r = requests.get(BASE, params={"verb": "ListRecords", "resumptionToken": str(offset)},
                             headers={"User-Agent": UA}, timeout=120)
            if r.status_code != 200:
                raise RuntimeError(f"HTTP {r.status_code}")
            root = ET.fromstring(r.content)
            out = []
            for rec in root.findall(".//oai:record", NS):
                ident = rec.findtext("oai:header/oai:identifier", default="", namespaces=NS).strip()
                ds = rec.findtext("oai:header/oai:datestamp", default="", namespaces=NS).strip()
                mods = rec.find("oai:metadata/*", NS)
                if ident and mods is not None:
                    out.append({"identifier": ident, "datestamp": ds,
                                "mods": ET.tostring(mods, encoding="unicode")})
            return out
        except Exception as e:
            time.sleep(min(10 * (i + 1), 60))
    return None


def main():
    done = existing()
    log(f"already have raw MODS for {len(done)} records")
    offsets = [o for o in range(0, TOTAL, 100)]
    lock = threading.Lock()
    stats = {"pages": 0, "saved": 0, "failed": 0, "with_subject": 0}
    out = gzip.open(OUT, "at")
    t0 = time.time()

    def job(off):
        recs = fetch_page(off)
        with lock:
            stats["pages"] += 1
            if recs is None:
                stats["failed"] += 1
                log(f"offset {off} FAILED")
            else:
                for rec in recs:
                    if rec["identifier"] in done:
                        continue
                    done.add(rec["identifier"])
                    out.write(json.dumps(rec, ensure_ascii=False) + "\n")
                    stats["saved"] += 1
                    if "<subject" in rec["mods"]:
                        stats["with_subject"] += 1
            if stats["pages"] % 50 == 0:
                out.flush()
                log(f"pages {stats['pages']}/{len(offsets)} | raw now {len(done)} | saved {stats['saved']} "
                    f"(with subject {stats['with_subject']}) | failed {stats['failed']} | {(time.time()-t0)/60:.1f} min")

    with ThreadPoolExecutor(WORKERS) as ex:
        list(ex.map(job, offsets))
    out.close()
    log(f"DONE raw {len(done)}/195764 | saved {stats['saved']} | with subject {stats['with_subject']} | failed {stats['failed']}")


if __name__ == "__main__":
    main()
