"""AAPB OAI-PMH harvester that keeps the raw MODS XML.

harvest.py keeps only a few normalized fields. Genre, series and collection live
in MODS elements that harvester skipped, so this pass stores each record's full
<mods:mods> document (gzipped) for later enrichment without another re-harvest.

Resumable: the current <resumptionToken> is written to raw/state.json after
every page. On restart the saved token is tried first; if AAPB rejects it
(HTTP 500), the pass starts over from the first page and skips records already
saved.

Output:
  raw/mods.jsonl.gz  - {"identifier", "datestamp", "mods": "<xml>"} per line
  raw/state.json     - {"token": "...", "pages": N, "saved": N}
"""
import os
import gzip, json, os, re, sys, time
import requests
import xml.etree.ElementTree as ET

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36"
BASE = "https://americanarchive.org/oai.xml"
DIR = os.environ.get("AAPB_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)), "data"))
RAW_DIR = f"{DIR}/raw"
OUT = f"{RAW_DIR}/mods.jsonl.gz"
STATE = f"{RAW_DIR}/state.json"
LOG = f"{DIR}/harvest_raw.log"
NS = {"oai": "http://www.openarchives.org/OAI/2.0/", "mods": "http://www.loc.gov/mods/v3"}


def log(msg):
    line = f"{time.strftime('%H:%M:%S')} {msg}"
    print(line, flush=True)
    with open(LOG, "a") as f:
        f.write(line + "\n")


def load_done():
    done = set()
    if os.path.exists(OUT):
        with gzip.open(OUT, "rt") as f:
            for line in f:
                try:
                    done.add(json.loads(line)["identifier"])
                except Exception:
                    pass
    return done


def main(max_pages=3000):
    os.makedirs(RAW_DIR, exist_ok=True)
    done = load_done()
    if done:
        log(f"resume: {len(done)} raw records already saved")
    params = {"verb": "ListRecords"}
    if os.path.exists(STATE) and done:
        try:
            st = json.load(open(STATE))
            if st.get("token"):
                params = {"verb": "ListRecords", "resumptionToken": st["token"]}
                log(f"resuming at saved token after page {st.get('pages')}")
        except Exception:
            pass
    page = total = errors = genres = 0
    t0 = time.time()
    with gzip.open(OUT, "at") as out:
        while page < max_pages:
            try:
                resp = requests.get(BASE, params=params, headers={"User-Agent": UA}, timeout=120)
                if resp.status_code != 200:
                    errors += 1
                    if params.get("resumptionToken") and errors == 1:
                        log(f"HTTP {resp.status_code} with saved token; restarting from first page")
                        params = {"verb": "ListRecords"}
                        continue
                    log(f"HTTP {resp.status_code} at page {page}; retry {errors}")
                    time.sleep(min(15 * errors, 120))
                    continue
                errors = 0
                root = ET.fromstring(resp.content)
            except Exception as e:
                errors += 1
                log(f"error {type(e).__name__}: {e}; retry {errors}")
                time.sleep(min(15 * errors, 120))
                continue
            for rec in root.findall(".//oai:record", NS):
                hdr = rec.find("oai:header", NS)
                ident = (hdr.findtext("oai:identifier", namespaces=NS) or "").strip()
                mods = rec.find(".//mods:mods", NS)
                total += 1
                if not ident or mods is None or ident in done:
                    continue
                xml = ET.tostring(mods, encoding="unicode")
                if "<genre" in xml:
                    genres += 1
                out.write(json.dumps({"identifier": ident,
                                      "datestamp": hdr.findtext("oai:datestamp", namespaces=NS),
                                      "mods": xml}) + "\n")
                done.add(ident)
            out.flush()
            page += 1
            tok = root.find(".//oai:resumptionToken", NS)
            token = (tok.text or "").strip() if tok is not None else ""
            json.dump({"token": token, "pages": page, "saved": len(done)}, open(STATE, "w"))
            if not token:
                log(f"END OF FEED at page {page}; seen {total}, saved {len(done)} raw records")
                break
            params = {"verb": "ListRecords", "resumptionToken": token}
            if page % 10 == 0:
                el = (time.time() - t0) / 60
                log(f"page {page} | seen {total} | saved {len(done)} | with genre {genres} | {el:.1f} min")
            time.sleep(0.5)
    log("DONE")


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 3000)
