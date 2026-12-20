"""Merge extra fields from the raw MODS harvest into the normalized records.

harvest_raw.py stores each record's full <mods:mods> document. This script
reads that file and the normalized records.jsonl and writes
records.enriched.jsonl with four extra fields:

  genres      - <genre> values (AAPB genre vocabulary: News, Interview, ...)
  series      - <relatedItem type="series"> titles
  collections - <relatedItem type="collection"> titles
  programs    - <relatedItem type="program"> titles

plus any <topic> elements folded into "subjects" (deduplicated), and named
people (<name>/<namePart> whose role is not an institution) merged into "people".

The raw file is being appended to while this may run, so the reader tolerates a
truncated last gzip member.

Usage: python3 enrich_mods.py [records.jsonl] [raw/mods.jsonl.gz] [out.jsonl]
"""
import json, os, re, sys, zlib

DIR = "/home/ubuntu/aapb_harvest"
P = r"<(?:[a-z0-9]+:)?"
GENRE = re.compile(P + r"genre[^>]*>([^<]+)</(?:[a-z0-9]+:)?genre>")
RELATED = re.compile(
    P + r'relatedItem type="(series|collection|program|episode)"[^>]*>\s*'
    + P + r"titleInfo[^>]*>\s*" + P + r"title>([^<]+)"
)
TITLEINFO = re.compile(P + r"titleInfo([^>]*)>(.*?)</(?:[a-z0-9]+:)?titleInfo>", re.S)
TITLE_EL = re.compile(P + r"(nonSort|title|subTitle|partNumber|partName)[^>]*>([^<]*)<")


def title_text(attrs, body):
    """Join the pieces of one MODS titleInfo: 'The inner city : Education in Milwaukee'."""
    parts = [(m.group(1), m.group(2).strip()) for m in TITLE_EL.finditer(body) if m.group(2).strip()]
    if not parts:
        return ""
    out = ""
    for tag, val in parts:
        if tag == "nonSort":
            out = val + (" " if val else "")
        elif tag == "subTitle":
            out = out.rstrip() + " : " + val
        else:
            out = (out + " " + val) if out and not out.endswith(" ") else out + val
    return re.sub(r"\s+", " ", out).strip()


def titles(xml):
    """(primary, [series...], [episode/part...], [every title string]) like the catalog's display title."""
    primary, series, episodes, every = "", [], [], []
    for m in TITLEINFO.finditer(xml):
        t = title_text(m.group(1), m.group(2))
        if not t:
            continue
        every.append(t)
        if "usage=\"primary\"" in m.group(1) or not primary:
            primary = primary or t
    for k, t in RELATED.findall(xml):
        if k == "series":
            series.append(t)
        elif k in ("episode", "program"):
            episodes.append(t)
    return primary, series, episodes, every


def display_title(primary, series, episodes):
    parts = clean([*series, *episodes, primary])
    return "; ".join(parts) if len(parts) > 1 else (parts[0] if parts else "")
TOPIC = re.compile(P + r"topic[^>]*>([^<]+)</(?:[a-z0-9]+:)?topic>")
# AAPB MODS usually writes subjects as one element: <subject>A; B; C</subject>.
SUBJECT_EL = re.compile(P + r"subject(?:\s[^>]*)?>(.*?)</(?:[a-z0-9]+:)?subject>", re.S)
TAG = re.compile(r"<[^>]+>")
NAME_EL = re.compile(P + r"name(?:\s[^>]*)?>(.*?)</(?:[a-z0-9]+:)?name>", re.S)
NAME_PART = re.compile(P + r'namePart(\s[^>]*)?>([^<]*)<')
ROLE_TERM = re.compile(P + r"roleTerm(?:\s[^>]*)?>([^<]*)<")
# Roles held by institutions, not people.
ORG_ROLES = {"producing organization", "publisher", "copyright holder", "production unit",
             "organization", "corporate", "broadcaster", "station"}
ORG_SUFFIX = re.compile(
    r"\((Organization|Television station|Radio station|Firm|Corporate name)\)\s*$", re.I)


def people(xml):
    """Named people with roles like Guest, Host, Interviewee, Producer (not stations/publishers)."""
    out = []
    for block in NAME_EL.findall(xml):
        role = " ".join(ROLE_TERM.findall(block)).strip().lower()
        if role in ORG_ROLES:
            continue
        # Join given/family parts ('Jane' + 'Smith'); drop attribute parts (type="termsOfAddress").
        parts = [val.strip() for attrs, val in NAME_PART.findall(block)
                 if not (attrs or "").strip() and val.strip()]
        name = re.sub(r"\s+", " ", " ".join(parts)).strip()
        if name and not ORG_SUFFIX.search(name):
            out.append(name)
    return out


def subject_terms(xml):
    terms = []
    for block in SUBJECT_EL.findall(xml):
        text = TAG.sub(";", block)  # <name>...</name> children become separate terms
        terms += [t.strip(" ;,") for t in text.split(";")]
    return terms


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
        primary, series, episodes, every = titles(xml)
        extra[row["identifier"]] = {
            "displayTitle": display_title(primary, series, episodes),
            "titleParts": clean(every),
            "genres": clean(GENRE.findall(xml)),
            "series": clean([*series, *(t for k, t in items if k == "series")]),
            "collections": clean(t for k, t in items if k == "collection"),
            "programs": clean(t for k, t in items if k == "program"),
            "topics": clean([*TOPIC.findall(xml), *subject_terms(xml)]),
            "people": clean(people(xml)),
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
                if e["displayTitle"] and e["displayTitle"] != r.get("title"):
                    r["displayTitle"] = e["displayTitle"]
                if e["titleParts"]:
                    r["titleParts"] = e["titleParts"]
                for k in ("genres", "series", "collections", "programs"):
                    if e[k]:
                        r[k] = e[k]
                if e["people"]:
                    r["people"] = clean(r.get("people", []) + e["people"])
            out.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"records {n}, enriched {enriched} ({enriched / max(n, 1):.1%}), wrote {dest}")


if __name__ == "__main__":
    args = sys.argv[1:]
    main(
        args[0] if len(args) > 0 else f"{DIR}/records.jsonl",
        args[1] if len(args) > 1 else f"{DIR}/raw/mods_all.jsonl.gz",
        args[2] if len(args) > 2 else f"{DIR}/records.enriched.jsonl",
    )
