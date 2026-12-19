"""AAPB OAI-PMH harvester.

AAPB currently serves only ListRecords (no Identify, ListIdentifiers, ListSets,
GetRecord or from/until filters; those return HTTP 500). Paging is done with the
<resumptionToken> returned in each page. Each page holds 100 records.

Usage: python3 harvest.py [max_pages]
Set AAPB_DATA_DIR to change where files are written (default: ./data).
Outputs:
  records.jsonl  - one normalized MemoryCard-like record per line
  stations.json  - station -> record count
  summary.json   - totals for the run
"""
import requests, re, time, json, sys, os
import xml.etree.ElementTree as ET

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36"
BASE = "https://americanarchive.org/oai.xml"
DIR = os.environ.get("AAPB_DATA_DIR", "data")
os.makedirs(DIR, exist_ok=True)
OUT = f"{DIR}/records.jsonl"
LOG = f"{DIR}/harvest.log"
NS = {"oai": "http://www.openarchives.org/OAI/2.0/", "mods": "http://www.loc.gov/mods/v3"}


def log(msg):
    line = f"{time.strftime('%H:%M:%S')} {msg}"
    print(line, flush=True)
    with open(LOG, "a") as f:
        f.write(line + "\n")


def text(el):
    return re.sub(r"\s+", " ", el.text or "").strip() if el is not None else None


def parse_record(rec):
    hdr = rec.find("oai:header", NS)
    out = {
        "identifier": text(hdr.find("oai:identifier", NS)),
        "datestamp": text(hdr.find("oai:datestamp", NS)),
        "deleted": hdr.get("status") == "deleted",
    }
    mods = rec.find(".//mods:mods", NS)
    if mods is None:
        return out
    out["title"] = text(mods.find(".//mods:titleInfo[@usage='primary']/mods:title", NS)) \
        or text(mods.find(".//mods:titleInfo/mods:title", NS))
    out["date"] = text(mods.find(".//mods:originInfo/mods:dateCreated", NS)) \
        or text(mods.find(".//mods:originInfo/mods:dateIssued", NS))
    out["media_type"] = text(mods.find("mods:typeOfResource", NS))
    out["description"] = text(mods.find("mods:abstract", NS))
    subs = []
    for x in mods.findall("mods:subject", NS):
        t = text(x)
        if t:
            subs.extend(p.strip() for p in t.split(";") if p.strip())
    out["subjects"] = subs
    people, orgs = [], []
    for n in mods.findall("mods:name", NS):
        name = text(n.find("mods:namePart", NS))
        if not name:
            continue
        role = (text(n.find("mods:role/mods:roleTerm", NS)) or "").lower()
        if n.get("type") == "corporate" or "station" in role or "organization" in role:
            orgs.append(name)
        else:
            people.append(name)
    out["stations"] = orgs
    out["people"] = people
    out["holding_institution"] = text(mods.find("mods:location/mods:physicalLocation", NS))
    for u in mods.findall("mods:location/mods:url", NS):
        if u.get("access") == "object in context":
            out["catalog_url"] = text(u)
        elif u.get("access") == "preview":
            out["thumbnail_url"] = text(u)
    return out


def main(max_pages=3000):
    os.makedirs(DIR, exist_ok=True)
    done = set()
    if os.path.exists(OUT):
        with open(OUT) as f:
            for line in f:
                try:
                    done.add(json.loads(line)["identifier"])
                except Exception:
                    pass
        log(f"resume: {len(done)} records already saved")
    params = {"verb": "ListRecords"}
    page = total = errors = mke = wuwm = 0
    stations = {}
    t0 = time.time()
    out = open(OUT, "a")
    while page < max_pages:
        try:
            resp = requests.get(BASE, params=params, headers={"User-Agent": UA}, timeout=90)
            if resp.status_code != 200:
                errors += 1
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
            r = parse_record(rec)
            total += 1
            blob = json.dumps(r).lower()
            mke += "milwaukee" in blob
            wuwm += "wuwm" in blob
            for s in r.get("stations", []):
                stations[s] = stations.get(s, 0) + 1
            if r["identifier"] not in done:
                out.write(json.dumps(r) + "\n")
                done.add(r["identifier"])
        out.flush()
        page += 1
        tok = root.find(".//oai:resumptionToken", NS)
        if tok is None or not (tok.text or "").strip():
            log(f"END OF FEED at page {page}; total seen {total}, saved {len(done)}")
            break
        params = {"verb": "ListRecords", "resumptionToken": tok.text.strip()}
        if page % 25 == 0:
            el = (time.time() - t0) / 60
            log(f"page {page} | seen {total} | saved {len(done)} | milwaukee {mke} | wuwm {wuwm} | {el:.1f} min")
            json.dump(stations, open(f"{DIR}/stations.json", "w"), indent=0)
        time.sleep(0.5)
    out.close()
    json.dump(stations, open(f"{DIR}/stations.json", "w"), indent=0)
    json.dump({"pages": page, "records_seen": total, "records_saved": len(done),
               "milwaukee_mentions": mke, "wuwm_mentions": wuwm,
               "minutes": round((time.time() - t0) / 60, 1)},
              open(f"{DIR}/summary.json", "w"), indent=2)
    log("DONE")


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 3000)
