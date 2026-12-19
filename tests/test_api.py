"""Tests for the AAPB Snapshot Search API.

Run from the project directory:  .venv/bin/pytest -q
"""

from __future__ import annotations

import json
import os
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import store  # noqa: E402

FIXTURES = [
    {
        "identifier": "cpb-aacip_513-milwaukee01",
        "datestamp": "2021-01-01T00:00:00Z",
        "title": "Milwaukee Waterfront Plan",
        "date": "1985-06-01",
        "media_type": "sound recording",
        "description": "A call-in about the Milwaukee harbor redevelopment plan.",
        "subjects": ["Milwaukee, Wisconsin", "Urban planning", "Harbors"],
        "stations": ["WUWM (Radio station : Milwaukee, Wis.)"],
        "people": ["Tom Luljak"],
        "holding_institution": "UW-Milwaukee",
        "catalog_url": "https://americanarchive.org/catalog/cpb-aacip-513-milwaukee01",
        "thumbnail_url": "",
    },
    {
        "identifier": "cpb-aacip_513-milwaukee02",
        "datestamp": "2021-01-01T00:00:00Z",
        "title": "Reception for Levi Eshkol",
        "date": "1968-01-11",
        "media_type": "moving image",
        "description": "A delegation visits Milwaukee before the guest arrives.",
        "subjects": ["Milwaukee"],
        "stations": ["KUHT-TV (Television station : Houston, Tex.)"],
        "people": [],
        "holding_institution": "University of Houston",
        "catalog_url": "https://americanarchive.org/catalog/cpb-aacip-513-milwaukee02",
        "thumbnail_url": "",
    },
    {
        "identifier": "cpb-aacip_513-houston01",
        "datestamp": "2021-01-01T00:00:00Z",
        "title": "UH-Baylor Football",
        "date": "1977-10-01",
        "media_type": "moving image",
        "description": "Silent footage of the current football season in the Astrodome.",
        "subjects": ["Houston, Texas", "Football"],
        "stations": ["KUHT-TV (Television station : Houston, Tex.)"],
        "people": [],
        "holding_institution": "University of Houston",
        "catalog_url": "https://americanarchive.org/catalog/cpb-aacip-513-houston01",
        "thumbnail_url": "",
    },
    {
        "identifier": "cpb-aacip_513-rent01",
        "datestamp": "2021-01-01T00:00:00Z",
        "title": "Rent Control Debate",
        "date": "1979-03-02",
        "media_type": "sound recording",
        "description": "Landlords and tenants argue about rent control.",
        "subjects": ["Rent control", "New York, New York"],
        "stations": ["KPFA (Radio station : Berkeley, Calif.)"],
        "people": ["Ruth Hagopian"],
        "holding_institution": "Pacifica Radio Archives",
        "catalog_url": "",
        "thumbnail_url": "",
    },
    {
        "identifier": "cpb-aacip_513-rent02",
        "datestamp": "2021-01-01T00:00:00Z",
        "title": "NewsHour Full Episode, March 1, 2012",
        "date": "2012-03-01",
        "media_type": "moving image",
        "description": "Segment on tenants organizing against rent hikes in Cleveland.",
        "subjects": ["Housing", "Cleveland, Ohio"],
        "stations": ["NewsHour Productions"],
        "people": [],
        "holding_institution": "WGBH",
        "catalog_url": "",
        "thumbnail_url": "",
    },
    {
        "identifier": "cpb-aacip_513-texas74",
        "datestamp": "2021-01-01T00:00:00Z",
        "title": "El Paso Water Hearing",
        "date": "1974-05-05",
        "media_type": "sound recording",
        "description": "Residents question the water utility.",
        "subjects": ["El Paso, Texas", "Water-supply"],
        "stations": ["KUHT-TV (Television station : Houston, Tex.)"],
        "people": [],
        "holding_institution": "University of Houston",
        "catalog_url": "",
        "thumbnail_url": "",
    },
    {
        "identifier": "cpb-aacip_513-texas76",
        "datestamp": "2021-01-01T00:00:00Z",
        "title": "Dallas Transit Forum",
        "date": "1976",
        "media_type": "sound recording",
        "description": "Transit planning forum.",
        "subjects": ["Dallas, TX", "Local transit"],
        "stations": ["KERA (Television station : Dallas, Tex.)"],
        "people": [],
        "holding_institution": "KERA",
        "catalog_url": "",
        "thumbnail_url": "",
    },
    {
        "identifier": "cpb-aacip_513-undated",
        "datestamp": "2021-01-01T00:00:00Z",
        "title": "Untitled Reel",
        "date": "",
        "media_type": "sound recording",
        "description": "",
        "subjects": [],
        "stations": [],
        "people": [],
        "holding_institution": "",
        "catalog_url": "",
        "thumbnail_url": "",
    },
    # Same identifier as rent01, newer datestamp: the loader must keep this one.
    {
        "identifier": "cpb-aacip_513-rent01",
        "datestamp": "2022-06-01T00:00:00Z",
        "title": "Rent Control Debate (revised)",
        "date": "1979-03-02",
        "media_type": "sound recording",
        "description": "Landlords and tenants argue about rent control in San Francisco.",
        "subjects": ["Rent control", "San Francisco, California"],
        "stations": ["KPFA (Radio station : Berkeley, Calif.)"],
        "people": [],
        "holding_institution": "Pacifica Radio Archives",
        "catalog_url": "",
        "thumbnail_url": "",
    },
]


@pytest.fixture(scope="session")
def db_path(tmp_path_factory):
    path = tmp_path_factory.mktemp("data")
    records = path / "fixtures.jsonl"
    records.write_text("\n".join(json.dumps(r) for r in FIXTURES), encoding="utf-8")
    db = str(path / "snapshot.db")
    store.load(str(records), db, log_every=1000)
    return db


@pytest.fixture(scope="session")
def client(db_path):
    os.environ["AAPB_DB"] = db_path
    import app as app_module  # imported after AAPB_DB is set

    app_module.DB_PATH = db_path
    from fastapi.testclient import TestClient

    with TestClient(app_module.app) as c:
        yield c


def titles(payload):
    return [d["title"] for d in payload["results"]]


# ---------------------------------------------------------------- basics

def test_health_counts_deduplicated_records(client):
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["records"] == 8  # 9 fixtures, 1 duplicate id


def test_index_lists_endpoints(client):
    body = client.get("/").json()
    assert "/api.json" in body["endpoints"]
    assert "states" in body["filter_fields"]


# ---------------------------------------------------------------- search

def test_keyword_search_milwaukee(client):
    body = client.get("/search", params={"q": "Milwaukee"}).json()
    assert body["total"] == 2
    assert set(titles(body)) == {"Milwaukee Waterfront Plan", "Reception for Levi Eshkol"}


def test_title_match_ranks_first(client):
    body = client.get("/search", params={"q": "Milwaukee"}).json()
    assert titles(body)[0] == "Milwaukee Waterfront Plan"


def test_prefix_match_falls_back_when_no_exact_match(client):
    body = client.get("/search", params={"q": "milw"}).json()
    assert body["total"] == 2


def test_prefix_does_not_match_substrings_of_words(client):
    # "current" contains "rent"; it must not count as a rent match.
    body = client.get("/search", params={"q": "rent"}).json()
    assert body["total"] == 2
    assert "UH-Baylor Football" not in titles(body)


def test_stemming(client):
    body = client.get("/search", params={"q": "harbor"}).json()
    assert "Milwaukee Waterfront Plan" in titles(body)


def test_people_are_searchable(client):
    body = client.get("/search", params={"q": "Luljak"}).json()
    assert titles(body) == ["Milwaukee Waterfront Plan"]


def test_loader_keeps_newest_datestamp(client):
    body = client.get(f"/api/{'cpb-aacip-513-rent01'}").json()
    assert body["title"] == "Rent Control Debate (revised)"


def test_query_with_special_characters_is_safe(client):
    r = client.get("/search", params={"q": '" OR 1=1 --'})
    assert r.status_code == 200
    # Treated as plain words; it must not act as an OR or return the whole collection.
    assert r.json()["total"] < 8


# ---------------------------------------------------------------- filters

def test_state_filter(client):
    assert client.get("/search", params={"state": "Wisconsin"}).json()["total"] == 1
    # postal code "TX" in the fixture data is normalized to "Texas"
    assert client.get("/search", params={"state": "Texas"}).json()["total"] == 3


def test_year_range(client):
    body = client.get("/search", params={"year_from": 1974, "year_to": 1976}).json()
    assert body["total"] == 2
    assert set(titles(body)) == {"El Paso Water Hearing", "Dallas Transit Forum"}


def test_media_type_filter(client):
    body = client.get("/search", params={"media_type": "Sound"}).json()
    assert body["total"] == 5


def test_filters_combine_with_query(client):
    body = client.get("/search", params={"q": "water", "state": "Texas"}).json()
    assert titles(body) == ["El Paso Water Hearing"]


def test_filter_values_are_case_insensitive(client):
    body = client.get("/search", params={"station": "kuhT-TV (television station : houston, tex.)"}).json()
    assert body["total"] == 3


def test_facet_counts_respect_query(client):
    body = client.get("/search", params={"q": "rent", "facet": ["states"]}).json()
    facet = {f["value"]: f["count"] for f in body["facets"]["states"]}
    assert facet["California"] == 1 and facet["Ohio"] == 1


def test_facet_ignores_its_own_filter(client):
    # With state=Texas, the states facet still shows every state for the query.
    body = client.get("/search", params={"q": "", "state": "Texas", "facet": ["states"]}).json()
    facet = {f["value"] for f in body["facets"]["states"]}
    assert {"Texas", "Wisconsin"} <= facet


def test_pagination(client):
    page1 = client.get("/search", params={"rows": 3, "start": 0}).json()
    page2 = client.get("/search", params={"rows": 3, "start": 3}).json()
    assert page1["total"] == page2["total"] == 8
    assert len(page1["results"]) == 3 and len(page2["results"]) == 3
    assert {d["id"] for d in page1["results"]}.isdisjoint({d["id"] for d in page2["results"]})


def test_rows_capped_at_100(client):
    body = client.get("/search", params={"rows": 5000}).json()
    assert len(body["results"]) == 8


# ---------------------------------------------------------------- Solr compatibility

def test_solr_compat_basic(client):
    r = client.get("/api.json", params={"q": "Milwaukee"})
    body = r.json()
    assert r.status_code == 200
    assert body["responseHeader"]["status"] == 0
    assert body["response"]["numFound"] == 2
    doc = body["response"]["docs"][0]
    for field in ("id", "title", "year", "media_type", "topics",
                  "producing_organizations", "states", "access_types"):
        assert field in doc
    assert doc["access_types"] == ["online"]


def test_solr_compat_facets_and_filters(client):
    url = ("/api.json?q=rent&f%5Baccess_types%5D%5B%5D=online&facet=true"
           "&facet.field%5B%5D=states&facet.field%5B%5D=year")
    body = client.get(url).json()
    assert body["response"]["numFound"] == 2
    states = dict(zip(body["facet_counts"]["facet_fields"]["states"][0::2],
                      body["facet_counts"]["facet_fields"]["states"][1::2]))
    assert states == {"California": 1, "Ohio": 1}


def test_solr_compat_state_filter(client):
    body = client.get("/api.json?q=&f%5Bstates%5D%5B%5D=Wisconsin").json()
    assert body["response"]["numFound"] == 1


def test_solr_compat_fl(client):
    body = client.get("/api.json?q=Milwaukee&fl=id,title").json()
    assert set(body["response"]["docs"][0]) == {"id", "title"}


def test_solr_compat_rows_and_start(client):
    body = client.get("/api.json?q=&rows=2&start=6").json()
    assert body["response"]["numFound"] == 8
    assert len(body["response"]["docs"]) == 2


# ---------------------------------------------------------------- records

def test_record_lookup(client):
    body = client.get("/api/cpb-aacip_513-houston01").json()
    assert body["title"] == "UH-Baylor Football"
    assert body["states"] == ["Texas"]


def test_record_lookup_accepts_hyphen_or_underscore(client):
    a = client.get("/api/cpb-aacip-513-houston01").json()
    b = client.get("/api/cpb-aacip_513-houston01").json()
    assert a["id"] == b["id"] == "cpb-aacip-513-houston01"


def test_record_404_matches_aapb_shape(client):
    r = client.get("/api/cpb-aacip-513-nope")
    assert r.status_code == 404
    body = r.json()
    assert body["code"] == "404"
    assert "not found" in body["message"]


def test_cors_header_present(client):
    r = client.get("/health", headers={"Origin": "https://example.org"})
    assert r.headers.get("access-control-allow-origin") == "*"
