"""
G2, 2026-09-16 — Wayscope (Modus until 29 Sep 2026): a product with no project data in it,
and a tenant package.

WHAT IS ASSERTED
----------------
  1. The tree ships NOTHING of the first project's: no seed data, no static alignment,
     no project names in any shipped file (source-level, every file outside tests/).
  2. A fresh tenant boots EMPTY — generic disciplines and the factors row only.
  3. /api/meta carries the tenant block; the defaults are Wayscope / Team / EUR / no country.
  4. The tenant package: export → import into an empty tenant round-trips every row;
     a non-empty tenant refuses without replace; a bad package is refused; an unknown
     column is dropped and reported; the boot seeds are superseded by the package's.
  5. The demo package (demo/uk-corridor.package.json) validates, imports, and is what
     it says: GBP, GB, invented names, 18 routes, four approved months, an overlay
     whose bands are contiguous and whose boundaries sit on band edges.
  6. Country gating (REVERSED for GB by H1, 29 Sep 2026): a GB tenant has National
     Highways' planned closures and the DESNZ diesel index; an EE tenant has Tark Tee and
     the EU bulletin; a tenant with NO country has neither. The map's restriction panel
     is provider-driven.
  7. The overlay endpoint: a tenant with no overlay gets {} + tenant; one with an
     overlay gets it back with an ETag, and a matching If-None-Match gets 304.
  8. Theme tokens: the shipped pages carry the Wayscope palette (ink #1F2024, blue
     #2563EB) and none of the old RBE palette, nor the retired G2 ink #0F172A.
  9. Rebrand (29 Sep 2026): the word "Modus" appears in NO shipped file; the brand files
     the pages reference exist under frontend/brand/; the favicon set is served at the
     root; the header carries the lockup and no longer the old caption.

WHAT THIS DOES NOT PROVE
------------------------
  * HTTP is stubbed; the endpoints are called as functions.
  * Nothing renders. The map's overlay loader is asserted at source level only.
  * The demo package's routes are UNBAKED — HERE is never called from here.

Run:  python3 backend/tests/test_modus.py
"""
import json
import os
import re
import sys
import tempfile
import types

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
ROOT = os.path.dirname(BACKEND)
sys.path.insert(0, BACKEND)

# --------------------------------------------------------------------------- #
#  Stubs (the same shape every other harness uses)                             #
# --------------------------------------------------------------------------- #
_fp = types.ModuleType("flexpolyline")
_fp.decode = lambda s: []
_fp.encode = lambda pts: ""
sys.modules.setdefault("flexpolyline", _fp)


class _HTTPException(Exception):
    def __init__(self, status_code, detail=None):
        super().__init__(detail)
        self.status_code, self.detail = status_code, detail


class _App:
    def __init__(self, *a, **k):
        pass

    def _deco(self, *a, **k):
        return lambda f: f
    get = post = put = delete = patch = _deco      # no `middleware`: main.py skips the gate wiring

    def add_middleware(self, *a, **k):
        pass

    def mount(self, *a, **k):
        pass


def _Query(default=None, **k):
    return default


class _Request:
    def __init__(self, headers=None):
        self.headers = {k.lower(): v for k, v in (headers or {}).items()}


class _Response:
    def __init__(self, content=None, status_code=200, headers=None, media_type=None):
        self.body = content
        self.status_code = status_code
        self.headers = dict(headers or {})
        self.media_type = media_type


_fa = types.ModuleType("fastapi")
_fa.FastAPI = _App
_fa.HTTPException = _HTTPException
_fa.Query = _Query
_fa.Request = _Request
sys.modules.setdefault("fastapi", _fa)
_mw = types.ModuleType("fastapi.middleware")
_cors = types.ModuleType("fastapi.middleware.cors")
_cors.CORSMiddleware = object
_mw.cors = _cors
sys.modules.setdefault("fastapi.middleware", _mw)
sys.modules.setdefault("fastapi.middleware.cors", _cors)
_resp = types.ModuleType("fastapi.responses")
_resp.FileResponse = lambda *a, **k: None
_resp.Response = _Response
sys.modules.setdefault("fastapi.responses", _resp)
_static = types.ModuleType("fastapi.staticfiles")


class _StaticFiles:
    def __init__(self, *a, **k):
        pass

    async def get_response(self, path, scope):
        return None


_static.StaticFiles = _StaticFiles
sys.modules.setdefault("fastapi.staticfiles", _static)

TMP = tempfile.mkdtemp(prefix="modus_g2_")
from portable import remove_scratch_db   # tests/portable.py: Windows cannot unlink an open SQLite file
os.environ.pop("DATABASE_URL", None)
os.environ.pop("TENANT_ID", None)
for _v in ("IPT1_CODE", "IPT2_CODE", "IPT3_CODE", "IPT4_CODE", "IPT5_CODE", "IPT6_CODE",
           "PLANNER_CODE", "ADMIN_CODE", "ADMIN_TOKEN"):
    os.environ.pop(_v, None)
os.environ["ALLOW_DEMO_CODES"] = "1"
# 12 Oct 2026 (C11 closed): the tenant endpoints REFUSE when ADMIN_TOKEN is unset, so the harness sets one
os.environ["ADMIN_TOKEN"] = "modus-admin-token"

import db  # noqa: E402
db._SQLITE_PATH = os.path.join(TMP, "scratch.db")
import conversions  # noqa: E402
import config  # noqa: E402
import taxonomy  # noqa: E402
import network  # noqa: E402
import restrictions  # noqa: E402
import fuel  # noqa: E402
import tenant_package  # noqa: E402
import main  # noqa: E402
import access  # noqa: E402
access.set_current("planner123")

PASS = 0
FAIL = []


def ok(label, cond, extra=""):
    global PASS
    if cond:
        PASS += 1
    else:
        FAIL.append(f"{label} {extra}".strip())


def reset_db():
    remove_scratch_db(db, TMP)
    db.init_db(); db.init_network_db(); db.init_taxonomy_db(); db.init_zones_db()
    db.init_gates_db(); db.init_weeks_db(); db.init_lookahead_db(); db.init_config_db()
    db.init_costing_db(); db.init_tenant()
    config.invalidate()


def boot():
    """What main.lifespan does after the schema: the generic seeds only."""
    reset_db()
    taxonomy.seed_taxonomy()
    config.seed_from_file(conversions)
    config.invalidate()


def read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read()


# =========================================================================== #
#  1. Nothing of the first project's ships                                     #
# =========================================================================== #
ok("no seed_data directory", not os.path.exists(os.path.join(BACKEND, "seed_data")))
ok("no seed.py", not os.path.exists(os.path.join(BACKEND, "seed.py")))
ok("no static map data directory", not os.path.exists(os.path.join(ROOT, "map", "data")))
ok("no ipt_segments.js", not os.path.exists(os.path.join(ROOT, "map", "ipt_segments.js")))
ok("overlay.js is the product module", os.path.exists(os.path.join(ROOT, "map", "overlay.js")))
ok("no artifacts/ mockups", not os.path.exists(os.path.join(ROOT, "artifacts")))
for stale in ("main.py", "db.py", "network.py", "config.py", "conversions.py",
              "README-DIAGNOSTICS.txt", "README-STEP-B-C.txt"):
    ok(f"no stale root-level {stale}", not os.path.exists(os.path.join(ROOT, stale)))
# NARROWED: README.txt is the delivery note a session checks HEAD against (project
# instructions), so one may exist — but only a Wayscope delivery note, never an older one
# (the prefix changed from "MODUS — " to "WAYSCOPE — " with the 29 Sep rebrand).
_rt = os.path.join(ROOT, "README.txt")
ok("no stale root-level README.txt — if present it is a Wayscope delivery note",
   not os.path.exists(_rt) or open(_rt, encoding="utf-8").read().startswith("WAYSCOPE — "))
ok("the guide's placeholder.pl orphan is gone",
   not os.path.exists(os.path.join(ROOT, "frontend", "help", "media", "placeholder.pl")))

# Source-level: the names that identified the first project must not appear in any
# SHIPPED file. Test fixtures are the deliberate exception (see fixtures/taxonomy_rbe.json).
PROJECT_TERMS = [r"\bRBE\b", r"Rail\s?Baltic", r"\bAlliance\s?1\b", r"OnEST", r"\bNGE\b", r"\bMerko\b",
                 r"\bGRK\b", r"\bSweco\b", r"Muuga", r"Soodevahe", r"[ÜU]lemiste", r"P[äa]rnu",
                 r"Tootsi", r"Timmermanni", r"Papiniidu", r"Rääma", r"Orasselja", r"\bLelle\b",
                 r"\bRapla\b", r"Kivimae", r"Appendix E", r"\bWP3\b", r"\bIPT [1-6]\b", r"\bIPT[1-6]\b"]
SHIPPED_EXT = (".py", ".html", ".js", ".json", ".yaml", ".yml", ".md", ".txt", ".example")
hits = {}
for dirpath, dirs, files in os.walk(ROOT):
    # ui-audit/ (16 Oct 2026): the UI audit's runs, ignored in git; their reports quote the pages' own markup
    dirs[:] = [d for d in dirs if d not in (".git", "__pycache__", "tests", "node_modules", "ui-audit")]
    for fn in files:
        if not fn.endswith(SHIPPED_EXT):
            continue
        p = os.path.join(dirpath, fn)
        rel = os.path.relpath(p, ROOT).replace(os.sep, "/")   # the allow-lists below are written with /
        try:
            txt = open(p, encoding="utf-8", errors="ignore").read()
        except Exception:
            continue
        for term in PROJECT_TERMS:
            n = len(re.findall(term, txt))
            if n:
                hits.setdefault(rel, []).append(f"{term}×{n}")
# NARROWED (G2 label-only decision): team SLOT ids — IPT1…IPT6 — are internal identifiers.
# The access codes (IPT1_CODE…), forecasts.ipt and canonical_ipt() are built on them, so
# the id form may appear where that plumbing lives and in the demo data that uses it.
# What a person READS goes through taxonomy.team_text() / teamText(), asserted in §4b
# below. The human form "IPT 3" is still refused everywhere except access.py's docstring.
ID_FORM_ALLOWED = {"backend/access.py", "backend/taxonomy.py", "backend/db.py", "backend/network.py",
                   "backend/main.py", "frontend/index.html", "map/index.html",
                   "backend/tools/make_demo_tenant.py", "demo/uk-corridor.package.json",
                   "README.md", "README.txt", "env.example",   # these name the IPTn_CODE variables
                   "backend/users.py"}   # 14 Oct 2026 (G3): a login's team SLOT, the id behind the tenant's team name
HUMAN_FORM_ALLOWED = {"backend/access.py"}
for rel in list(hits):
    keep = []
    for h in hits[rel]:
        if h.startswith(r"\bIPT[1-6]\b") and rel in ID_FORM_ALLOWED:
            continue
        if h.startswith(r"\bIPT [1-6]\b") and rel in HUMAN_FORM_ALLOWED:
            continue
        keep.append(h)
    if keep:
        hits[rel] = keep
    else:
        hits.pop(rel)
ok("⭐ no shipped file names the first project or its places",
   not hits, json.dumps(hits, ensure_ascii=False)[:1500])

# =========================================================================== #
#  2. A fresh tenant boots empty                                               #
# =========================================================================== #
boot()
ok("no locations after boot", db.count_locations() == 0)
ok("no routes after boot", not db.query("SELECT id FROM routes"))
ok("no teams after boot", taxonomy.list_ipts() == [])
ok("no work sections after boot", taxonomy.list_work_sections() == [])
ok("the generic disciplines are seeded", len(taxonomy.list_disciplines(include_out_of_scope=True)) == 10)
ok("the factors row is seeded", config.get_row() is not None)
ok("tenant_package.is_empty() agrees", tenant_package.is_empty() is True)
main_src = read("backend/main.py")
main_code = "\n".join(l.split("#", 1)[0] for l in main_src.splitlines())
ok("main.py seeds no network at boot", "seed_network(" not in main_code)
ok("main.py imports no seed module", "import seed" not in main_code)

# =========================================================================== #
#  3. The tenant block on /api/meta                                            #
# =========================================================================== #
meta = main.meta()
t = meta.get("tenant") or {}
ok("meta carries the tenant block", bool(t))
ok("defaults: Wayscope / Team / EUR / no country",
   t.get("name") == "Wayscope" and t.get("team_label") == "Team" and t.get("currency") == "EUR"
   and t.get("country") is None, str(t))
ok("the currency symbol is derived", t.get("currency_symbol") == "€")
ok("no country → no restriction provider, no automatic fuel index",
   t.get("restrictions_provider") is False and t.get("fuel_index_auto") is False)
doc = json.loads(json.dumps(config.load(conversions, use_cache=False)))
doc["tenant"] = {"name": "Test Co", "team_label": "Package", "currency": "GBP", "country": "gb"}
r = config.save(doc, by="test")
ok("a tenant block saves through validate()", r["ok"], str(r))
config.invalidate()
t2 = main.meta()["tenant"]
ok("…and reads back with the symbol and an upper-cased country",
   t2["team_label"] == "Package" and t2["currency_symbol"] == "£" and t2["country"] == "GB", str(t2))
doc["tenant"] = {"currency": "XXX"}
ok("an unknown currency is refused", not config.save(doc, by="test")["ok"])
doc["tenant"] = {"country": "Great Britain"}
ok("a non-ISO country is refused", not config.save(doc, by="test")["ok"])
doc["tenant"] = {"team_label": ""}
ok("an empty team label is refused", not config.save(doc, by="test")["ok"])

# =========================================================================== #
#  4. The package round trip                                                   #
# =========================================================================== #
ok("every tenanted table is in the package ORDER exactly once",
   sorted(tenant_package.ORDER) == sorted(db.TENANTED_TABLES) and len(tenant_package.ORDER) == len(set(tenant_package.ORDER)),
   str(set(db.TENANTED_TABLES) ^ set(tenant_package.ORDER)))

boot()
BAL, SMALL = "Large aggregate / ballast", "Small aggregate"
q = network.create_location("Pit A", "origin", lat=52.5, lon=-1.2, loc_type="Quarry", supplies=[BAL])
c = network.create_location("Yard B", "destination", lat=52.6, lon=-0.9, loc_type="Compound", receives=[BAL, SMALL])
rr = network.create_route(q["id"], c["id"], material_category=BAL, ipt="IPT 1")
rid = rr["id"]
db.execute("INSERT INTO forecasts (tenant_id, id, route_id, month_index, discipline, section_id, quantity, unit, "
           "material_type, material_description, vehicle_type, submitted_by, status, reject_reason, ipt) "
           "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
           (db.current_tenant(), "F1", rid, 10, "superstructure", "", 1200.0, "t", BAL, "ballast",
            "Artic Tipper (44t)", "t", "Approved", None, "IPT1"))
# a fake baked leg, so geometry round-trips too
db.execute("INSERT INTO route_geometry (tenant_id, route_id, vehicle_profile, leg, alt_index, geometry, distance_km, "
           "duration_hr, computed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
           (db.current_tenant(), rid, "Artic Tipper (44t)", "loaded", 0,
            json.dumps({"type": "LineString", "coordinates": [[-1.2, 52.5], [-0.9, 52.6]]}), 24.5, 0.6, "2026-09-16T00:00:00Z"))
tenant_package.import_rows("ipts", [{"id": "IPT1", "label": "Team One", "manager": None, "active": True, "merged_into": None}])
res = tenant_package.set_overlay({"version": "t1", "alignment": None, "chainage": None,
                                  "bands": [{"ipt": "Team One", "ws": [], "label": "all", "chain_from": 0, "chain_to": 1000, "colour": "#123456"}],
                                  "view": {"center": [-1.0, 52.55], "zoom": 9}}, by="test")
ok("an overlay stores", res["ok"], str(res))
ok("the tenant is no longer empty", tenant_package.is_empty() is False)

pkg = tenant_package.export_tenant(app_version="test")
ok("export has the format marker", pkg["modus_package"] == tenant_package.FORMAT)
cnt = tenant_package.counts(pkg)
ok("export carries the rows written", cnt["locations"] == 2 and cnt["routes"] == 1 and cnt["forecasts"] == 1
   and cnt["route_geometry"] == 1 and cnt["ipts"] == 1 and cnt["config"] == 2, str(cnt))
ok("no row in the export carries tenant_id",
   all("tenant_id" not in r for rows in pkg["tables"].values() for r in rows))
ok("validate() passes the export", tenant_package.validate(pkg) == [], str(tenant_package.validate(pkg)))

try:
    tenant_package.import_tenant(pkg)
    ok("🔴 a non-empty tenant refuses an import without replace", False)
except ValueError as e:
    ok("🔴 a non-empty tenant refuses an import without replace", "replace" in str(e), str(e))

boot()                                   # a fresh, empty tenant with the boot seeds in it
before_disc = len(taxonomy.list_disciplines(include_out_of_scope=True))
pkg2 = json.loads(json.dumps(pkg))
pkg2["tables"]["locations"][0]["not_a_column"] = 1     # an older/newer schema mismatch
out = tenant_package.import_tenant(pkg2)
ok("import into an empty tenant succeeds", out["ok"], str(out))
ok("…and reports the dropped column", out["dropped_columns"].get("locations") == ["not_a_column"], str(out["dropped_columns"]))
ok("locations round-trip", db.count_locations() == 2)
ok("routes round-trip with their rate fields",
   db.query("SELECT * FROM routes")[0]["id"] == rid)
ok("forecasts round-trip", db.query("SELECT quantity FROM forecasts")[0]["quantity"] == 1200.0)
g = db.query("SELECT * FROM route_geometry")
ok("⭐ baked geometry round-trips — no re-bake after a move",
   len(g) == 1 and g[0]["distance_km"] == 24.5 and json.loads(g[0]["geometry"])["type"] == "LineString")
ok("the team round-trips", [i["id"] for i in taxonomy.list_ipts()] == ["IPT1"])
ok("the boot-seeded disciplines are superseded by the package's, not doubled",
   len(taxonomy.list_disciplines(include_out_of_scope=True)) == before_disc)
ov = tenant_package.get_overlay_row()
ok("the overlay config row round-trips", ov is not None and json.loads(ov["value"])["version"] == "t1")
ok("every row is stamped with the CURRENT tenant, not the package's",
   {r["tenant_id"] for r in db.query("SELECT tenant_id FROM locations")} == {db.current_tenant()})

bad = json.loads(json.dumps(pkg))
bad["modus_package"] = 99
ok("a wrong format version is refused", tenant_package.validate(bad) != [])
bad = json.loads(json.dumps(pkg))
bad["tables"]["forecasts_legacy"] = []
ok("an unknown table is refused", any("unknown table" in p for p in tenant_package.validate(bad)))
bad = json.loads(json.dumps(pkg))
for row in bad["tables"]["config"]:
    if row["key"] == "factors":
        row["value"] = json.dumps({"material_categories": {}, "vehicles": {}, "planning": {}})
ok("a factors row that fails config.validate() is refused",
   any("config.factors" in p for p in tenant_package.validate(bad)))

# replace=True over a populated tenant
out2 = tenant_package.import_tenant(pkg, replace=True)
ok("replace=True re-imports over a populated tenant", out2["ok"] and out2["replaced"] and db.count_locations() == 2)

# the endpoints, as functions. 12 Oct 2026 (C11 closed): each needs the admin token now — token=None is a 403.
_TOK = os.environ["ADMIN_TOKEN"]
for _fn, _label in ((lambda: main.tenant_status(token=None), "status"), (lambda: main.tenant_export(token=None), "export"),
                    (lambda: main.tenant_import(pkg, replace=0, token=None), "import")):
    try:
        _fn()
        ok(f"C11: 🔴 /api/admin/tenant/{_label} without the admin token is refused", False)
    except _HTTPException as e:
        ok(f"C11: 🔴 /api/admin/tenant/{_label} without the admin token is refused (403)", e.status_code == 403)
_saved_tok = os.environ.pop("ADMIN_TOKEN")
try:
    main.tenant_export(token=_saved_tok)
    ok("C11: 🔴 with ADMIN_TOKEN unset the export is refused even with the right token — the tenant never leaves an unconfigured deployment", False)
except _HTTPException as e:
    ok("C11: 🔴 with ADMIN_TOKEN unset the export is refused even with the right token — the tenant never leaves an unconfigured deployment",
       e.status_code == 403)
os.environ["ADMIN_TOKEN"] = _saved_tok
st = main.tenant_status(token=_TOK)
ok("GET /api/admin/tenant/status reports counts and emptiness", st["empty"] is False and st["counts"]["locations"] == 2)
ex = main.tenant_export(token=_TOK)
ok("GET /api/admin/tenant/export is a JSON attachment",
   ex.media_type == "application/json" and "attachment" in ex.headers.get("Content-Disposition", ""))
ok("…whose body is a valid package", tenant_package.validate(json.loads(ex.body)) == [])
try:
    main.tenant_import(pkg, replace=0, token=_TOK)
    ok("POST /api/admin/tenant/import refuses a non-empty tenant with 400", False)
except _HTTPException as e:
    ok("POST /api/admin/tenant/import refuses a non-empty tenant with 400", e.status_code == 400)

# =========================================================================== #
#  5. The demo package                                                         #
# =========================================================================== #
DEMO = os.path.join(ROOT, "demo", "uk-corridor.package.json")
ok("the demo package exists", os.path.exists(DEMO))
demo = json.load(open(DEMO, encoding="utf-8"))
ok("the demo package validates", tenant_package.validate(demo) == [], str(tenant_package.validate(demo))[:300])
dc = tenant_package.counts(demo)
# NARROWED 5 Oct 2026 (demo v2, H2): 74 lines — 72 Approved plus one Pending and one Rejected
# so the approval step can be shown live; 14 gates, 5 zones, 6 haul-road links are new.
# NARROWED (11 Oct 2026, carbon planner phase 4): + a fictional landfill and a fictional soil-recycling
# hub (2 locations, 2 gates), a muck-away route to each (2 routes), four approved months of surplus cut
# to the landfill (4 forecasts). Every row that was there before is unchanged (diffed when regenerated).
# NARROWED 14 Oct 2026 (civils materials, D13): the demo gained a batching plant (1 location, 1 gate), 2 mixer routes and
# 10 m³ lines (3 of them in October, two on one route)
# NARROWED 16 Oct 2026 (an access road to every gate, the user): + 17 zones, one haul road per gate (Z006-Z022)
# RE-PINNED 17 Oct 2026 (demo redesign R2, notes/demo-redesign-1016.md §3a): the four-year programme — + the asphalt plant
# and Welland Ready-Mix (2 locations, 2 gates, 2 access roads), routes R023–R043, 905 approved line-months, 7 advisory
# zones after the access roads, the Langton haul road on all nine routes into Langton Compound. Teams 3 and sections 8 stay.
# NARROWED 22 Oct 2026 (abnormal loads, phase 3, D75): + the precast works and the crane depot (2 locations, 2 gates, 2 access
# roads) and the three abnormal loads, which are rows of their own, never forecasts
# RE-PINNED 28 Oct 2026 (simulation v2, the Tilton Viaduct site L019: two gates G020 / G021 with access roads Z027 / Z028, four internal roads Z029–Z032, seven routes R044–R050, 942 approved line-months)
# RE-PINNED 29 Oct 2026 (task 3c): + the Billesdon Lane holding area, its entrance gate and the gate's access road (Z040)
# RE-PINNED 11 Nov 2026 (card M-F1): + the B6047 traffic limit drawn on live, the last zone (Z041), so 41 zones
# RE-PINNED 12 Nov 2026 (John, 15:34 UTC: "Meant, keep it gone"): Z004, the Burrough village 7.5 t limit, retired, so 40 zones
# RE-PINNED 1 Dec 2026 (L4 G2 T10; John's X9 (b), 30 Nov): + Z042, the Little Dalby routing zone saved on live, last, so 41 zones
ok("demo: 20 locations, 50 routes, 3 teams, 8 sections, 944 forecasts (942 approved + 1 pending + 1 rejected), 24 gates, 41 zones "
   "(4 + 24 gate access roads + 4 roads inside the viaduct site + 7 advisory + 1 traffic limit + 1 routing weight limit), 11 haul links, 3 abnormal loads, 4 site areas",
   dc["locations"] == 20 and dc["routes"] == 50 and dc["ipts"] == 3 and dc["work_sections"] == 8 and dc["forecasts"] == 944
   and dc["location_gates"] == 24 and dc["zones"] == 41 and dc["route_haul_roads"] == 11 and dc["abnormal_loads"] == 3
   and dc["site_areas"] == 4, str(dc))
_locs = {l["id"]: l for l in demo["tables"]["locations"]}
_rts = {r["id"]: r for r in demo["tables"]["routes"]}
# RE-PINNED 17 Oct 2026 (R2, §3a): R019 carries the Langton cutting's surplus Apr 2027 – Sep 2028 (months 16–33) and the
# compound platform stone lifted Jan–May 2030 (49–53), read once from the regenerated package
ok("⭐ demo (carbon): a landfill-vs-reuse choice — R019 Langton Compound → a fictional inert Landfill carries the surplus cut "
   "(Apr 2027 – Sep 2028) and the lifted platform stone (Jan–May 2030); R020 to a fictional Soil recycling hub has a route and no forecast",
   _locs[_rts["R019"]["dest_id"]]["loc_type"] == "Landfill" and _locs[_rts["R020"]["dest_id"]]["loc_type"] == "Soil recycling"
   and _rts["R019"]["origin_id"] == _rts["R020"]["origin_id"]
   and sorted(f["month_index"] for f in demo["tables"]["forecasts"] if f["route_id"] == "R019" and f["status"] == "Approved")
   == list(range(16, 34)) + list(range(49, 54))
   and not [f for f in demo["tables"]["forecasts"] if f["route_id"] == "R020"])
_dfac = json.loads([r for r in demo["tables"]["config"] if r["key"] == "factors"][0]["value"])
# NARROWED 17 Oct 2026 (R2; D112, not in §3a): every category carries a carbon_material EXCEPT the asphalt plant's feed,
# whose class is null ON PURPOSE (the asphalt's own factor already covers its aggregate) — present and null, never absent
ok("⭐ demo (carbon): the package carries the carbon block, carbon_material on every category but the asphalt plant's feed "
   "(null on purpose, D112) and the three scenario-only electric profiles",
   "carbon" in _dfac and all(c.get("carbon_material") for k, c in _dfac["material_categories"].items()
                             if not k.startswith("_") and k not in ("Aggregate for the asphalt plant", "Abnormal loads"))
   and _dfac["material_categories"]["Abnormal loads"]["carbon_material"] is None      # NARROWED 22 Oct 2026: D71, counted apart
   and "carbon_material" in _dfac["material_categories"]["Aggregate for the asphalt plant"]
   and _dfac["material_categories"]["Aggregate for the asphalt plant"]["carbon_material"] is None
   and sorted(k for k, v in _dfac["vehicles"].items() if isinstance(v, dict) and v.get("fuel") == "electric")
   == ["Artic Flatbed (44t) — electric", "Artic Tipper (44t) — electric", "Rigid 8-wheeler (32t) — electric"]
   and all(v.get("scenario_only") for v in _dfac["vehicles"].values() if isinstance(v, dict) and v.get("fuel") == "electric"))
_st = {s_: sum(1 for r in demo["tables"]["forecasts"] if r["status"] == s_) for s_ in ("Approved", "Pending", "Rejected")}
# NARROWED 14 Oct 2026 (civils materials, D13): the demo gained a batching plant (1 location, 1 gate), 2 mixer routes and
# 10 m³ lines (3 of them in October, two on one route)
# RE-PINNED 17 Oct 2026 (R2, §3a): the programme's 905 approved line-months; Pending 1 and Rejected 1 kept
ok("demo: 942 Approved (the four-year programme, 17 Oct; the viaduct site, 28 Oct), exactly one Pending and one Rejected (with a reason)",
   _st == {"Approved": 942, "Pending": 1, "Rejected": 1}
   and all(r["reject_reason"] for r in demo["tables"]["forecasts"] if r["status"] == "Rejected"), str(_st))
ok("demo: weeks are materialised and some actuals typed",
   dc["forecast_weeks"] > 0 and any(r.get("actual_qty") for r in demo["tables"]["forecast_weeks"]))
ok("demo: the commit week is confirmed for every September line",
   any(r.get("status") == "confirmed" for r in demo["tables"]["forecast_weeks"]))
ok("demo: no geometry — routes are UNBAKED until baked on a deployment", dc["route_geometry"] == 0)
fac = json.loads([r for r in demo["tables"]["config"] if r["key"] == "factors"][0]["value"])
ok("demo: GBP and GB", fac["tenant"]["currency"] == "GBP" and fac["tenant"]["country"] == "GB", str(fac["tenant"]))
ok("demo: no thaw season, no seasonal restrictions",
   fac["fair_price"]["season"]["thaw_months"] == [] and fac["seasonal_restrictions"] == [])
# 11 Oct 2026: the user removed the four EU type-approval vehicles from the product. Gone from the seed every new
# organisation gets (backend/factors.json), from the demo package, and from the source a person reads. The
# tests themselves may still name them (a test rebuilds an old document on purpose), and so may a LIVE document
# saved before then — the code keeps working with it (test_week1 A3), so no validator rule refuses the names.
# NARROWED 11 Oct 2026 (review): the committed test FIXTURES may not name them any more — cost_lines.json was
# the last copy (render_frontend / dom_frontend drew a 'V12' chip from it on a fresh clone); it was regenerated.
_EU4 = ("N3 lorry (BA) 4-axle TPMLM 32 t tipper", "N3 lorry (BA) 4-axle mixer 32 t",
        "N3 tractor (BC) + O4 semi (DA) GCW 40 t", "N3 tractor (BC) + O4 tipping semi (DA) GCW 40/44 t")
_EU_TOKENS = ("N3 lorry", "N3 tractor", "TPMLM", "O4 semi", "O4 tipping")
_seed_txt = read("backend/factors.json")
_seed = json.loads(_seed_txt)
_demo_txt = read("demo/uk-corridor.package.json")
ok("11 Oct 2026: ⭐ factors.json (the seed) and the demo package name none of the four EU vehicles, in any form",
   not any(t in _seed_txt or t in _demo_txt for t in _EU4 + _EU_TOKENS)
   and not any(f'"{c}"' in _seed_txt or f'"{c}"' in _demo_txt for c in ("V07", "V10", "V11", "V12")))
ok("11 Oct 2026: ...nor does any vehicle in either carry a code, an alias or an 'eu' / 'ee' label (only the four did)",
   not any(isinstance(v, dict) and (v.get("code") or v.get("aliases") or {"eu", "ee"} & set(v.get("labels") or {}))
           for doc in (_seed, fac) for v in doc["vehicles"].values()))
_src_files = ["frontend/index.html", "frontend/help/index.html", "map/index.html", "README.md", "env.example"] + \
    sorted("backend/" + f for f in os.listdir(os.path.join(ROOT, "backend")) if f.endswith(".py")) + \
    sorted("backend/tools/" + f for f in os.listdir(os.path.join(ROOT, "backend", "tools")) if f.endswith((".py", ".js")))
_hits = [f for f in _src_files if any(t in read(f) for t in _EU_TOKENS + ("V07", "V10", "V11", "V12"))]
ok("11 Oct 2026: ⭐ no product source (the app, the guide, the map, the backend, the tools, README, env.example) names them or their codes",
   not _hits, str(_hits))
_fix_files = sorted("backend/tests/fixtures/" + f for f in os.listdir(os.path.join(ROOT, "backend", "tests", "fixtures"))
                    if f.endswith(".json"))
_fix_hits = [f for f in _fix_files if any(t in read(f) for t in _EU_TOKENS + ("V07", "V10", "V11", "V12"))]
ok("11 Oct 2026 (review): ⭐ no test fixture the render harnesses read names them or their codes (cost_lines.json regenerated)",
   len(_fix_files) >= 10 and "backend/tests/fixtures/cost_lines.json" in _fix_files and not _fix_hits, str(_fix_hits))
_lead = conversions.planning_vehicle_names(_seed)
ok("11 Oct 2026: ⭐ the seed's lead list (every new organisation, every country without a vehicle set) is NOT empty, "
   "holds no scenario-only or hidden profile, and every name in it is listed by a material category",
   len(_lead) == 6 and _lead[0] == "Rigid 8-wheeler (32t)"
   and not any(_seed["vehicles"][n].get("scenario_only") for n in _lead)
   and set(_lead) <= {v for k, c in _seed["material_categories"].items() if not k.startswith("_") for v in c["vehicles"]}
   and conversions.planning_vehicle_names(_seed, "EE") == _lead and conversions.planning_vehicle_names(_seed, "NO") == _lead, str(_lead))
ok("11 Oct 2026: ...the language switch offers only languages a vehicle uses — English alone, for the seed and the demo",
   conversions.vehicle_labels(_seed)["langs"] == ["en"] and conversions.vehicle_labels(fac)["langs"] == ["en"]
   and all(any((v.get("labels") or {}).get(l) for v in d["vehicles"].values() if isinstance(v, dict))
           for d in (_seed, fac) for l in conversions.vehicle_labels(d)["langs"]))
cst = json.loads([r for r in demo["tables"]["config"] if r["key"] == "costing"][0]["value"])
ok("demo: the fuel country is GB and a share is typed", cst["fuel"]["country"] == "GB" and cst["fuel"]["share_pct"] == 30.0, str(cst["fuel"]))
ovl = json.loads([r for r in demo["tables"]["config"] if r["key"] == "overlay"][0]["value"])
ok("demo: the overlay validates", tenant_package.validate_overlay(ovl) == [], str(tenant_package.validate_overlay(ovl)))
bands = ovl["bands"]
ok("demo: bands are contiguous", all(bands[i]["chain_to"] == bands[i + 1]["chain_from"] for i in range(len(bands) - 1)))
edges = {b["chain_from"] for b in bands} | {b["chain_to"] for b in bands}
ok("demo: every boundary sits on a band edge", all(b["chain_m"] in edges for b in ovl["boundaries"]))
ok("demo: the alignment is one Main Track LineString across the corridor",
   len(ovl["alignment"]["features"]) == 1 and ovl["alignment"]["features"][0]["properties"]["align_type"] == "Main Track"
   and len(ovl["alignment"]["features"][0]["geometry"]["coordinates"]) > 200)
ok("demo: chainage markers every ~100 m", len(ovl["chainage"]["features"]) > 250)
chains = [f["properties"]["chain"] for f in ovl["chainage"]["features"]]
ok("demo: ⭐ markers sit on EXACT 100 m chainages, so the map's 10/5/1 km ladder has ticks to draw",
   all(float(c) % 100 == 0 for c in chains) and sum(1 for c in chains if float(c) % 10000 == 0) >= 3,
   str(chains[:5]))
ok("demo: every band runs forwards, and the last one ends at the corridor's end",
   all(b["chain_to"] > b["chain_from"] for b in bands)
   and abs(bands[-1]["chain_to"] - max(float(c) for c in chains)) < 100, str(bands[-1]))
ok("demo: every placed location lies on the corridor (chainage in range)",
   all(int(re.search(r"(\d+)\+(\d{3})", r["detail"]).group(1)) * 1000 < max(float(c) for c in chains)
       for r in demo["tables"]["locations"] if "chainage" in (r.get("detail") or "")))
prov = [b for b in ovl["boundaries"] if b.get("provisional")]
ok("demo: exactly one provisional boundary, at the design-section interface, and it is listed in provisional_bounds",
   len(prov) == 1 and prov[0]["chain_m"] == 16500 and ovl["provisional_bounds"] == ["WS3/WS4 @ 16500"]
   and prov[0].get("note"), str(prov))
ds = {r["id"]: r for r in demo["tables"]["design_sections"]}
ok("demo: the design-section split is the provisional edge", ds["DS1"]["km_to"] == 16.5 and ds["DS2"]["km_from"] == 16.5)

# the validator catches the defects a hand-edited overlay actually has
_bad = json.loads(json.dumps(ovl)); _bad["bands"][-1]["chain_to"] = 100
ok("validate_overlay: a band that runs backwards is refused",
   any("runs backwards" in x for x in tenant_package.validate_overlay(_bad)))
_bad = json.loads(json.dumps(ovl)); _bad["boundaries"][0]["chain_m"] = _bad["boundaries"][0]["chain_m"] + 1
ok("validate_overlay: ⭐ a boundary off every band edge is refused — a tick must sit on its colour change",
   any("not a band edge" in x for x in tenant_package.validate_overlay(_bad)))
_bad = json.loads(json.dumps(ovl)); _bad["bands"][0]["colour"] = "teal"
ok("validate_overlay: a colour that is not #RRGGBB is refused",
   any("#RRGGBB" in x for x in tenant_package.validate_overlay(_bad)))
_bad = json.loads(json.dumps(ovl)); _bad["bands"][0]["chain_from"] = "0"
ok("validate_overlay: chainage given as text is refused (metres are numbers)",
   any("must be numbers" in x for x in tenant_package.validate_overlay(_bad)))
_bad = json.loads(json.dumps(ovl)); _bad["boundaries"] = [{"from_ws": "WS1"}]
ok("validate_overlay: a boundary with no chain_m is refused",
   any("numeric chain_m" in x for x in tenant_package.validate_overlay(_bad)))
ok("validate_overlay: an empty overlay (a tenant with no alignment) is fine",
   tenant_package.validate_overlay({}) == [])
lons = [c[0] for c in ovl["alignment"]["features"][0]["geometry"]["coordinates"]]
lats = [c[1] for c in ovl["alignment"]["features"][0]["geometry"]["coordinates"]]
ok("demo: the corridor is in the East Midlands, not Estonia",
   -1.5 < min(lons) and max(lons) < -0.5 and 52.3 < min(lats) and max(lats) < 52.9)
ok("demo: the view opens on the corridor", -1.2 < ovl["view"]["center"][0] < -0.6 and 52.4 < ovl["view"]["center"][1] < 52.8)
names = " ".join(r["name"] for r in demo["tables"]["locations"])
ok("demo: every location name is invented", "(fictional)" in json.dumps(demo["tables"]["locations"]) or "Wolds" in json.dumps(demo))
demo_txt = json.dumps(demo, ensure_ascii=False)
ok("demo: nothing of the first project's in it",
   not any(re.search(t_, demo_txt) for t_ in PROJECT_TERMS if "IPT" not in t_))

boot()
out3 = tenant_package.import_tenant(demo)
ok("demo: imports into an empty tenant", out3["ok"], str(out3)[:200])
ok("demo: the suggested GB fuel index is applied where none existed", out3["fuel_index_applied"] == ["GB"], str(out3["fuel_index_applied"]))
config.invalidate()
m3 = main.meta()
ok("demo: /api/meta reads the tenant back — £, Team, GB",
   m3["tenant"]["currency_symbol"] == "£" and m3["tenant"]["country"] == "GB" and m3["tenant"]["team_label"] == "Team", str(m3["tenant"]))
ok("demo: the pickers see three teams and eight sections",
   len(m3["ipts"]) == 3 and len(m3["work_sections"]) == 8)
ok("demo: the routes reach /api/meta with no distance (unbaked)",
   # NARROWED 14 Oct 2026: 22 routes (the two concrete-pour routes). RE-PINNED 17 Oct 2026 (R2): 43 (R001–R043); 28 Oct: 50
   len(m3["routes"]) == 50 and all(not r.get("distance_km") for r in m3["routes"]))

# --- 5a-bis. Postgres booleans (29 Sep 2026: the first demo import on Render) ---------
# `psycopg2.errors.DatatypeMismatch: column "in_scope" is of type boolean but expression
# is of type integer`. SQLite hands BOOLEAN columns back as 0/1 and accepts them again,
# so every harness passed while Postgres refused the package. The importer now binds by
# the LIVE column type; these pin that, on the shipped demo package itself.
_cur = db.get_conn().cursor()
_types = db._column_types_of(_cur, "disciplines")
ok("🔴 db._column_types_of reads the declared types (BOOLEAN on SQLite)",
   _types.get("in_scope", "").startswith("BOOL") and _types.get("active", "").startswith("BOOL")
   and _types.get("sort_order", "").startswith("INT") and _types.get("label", "") == "TEXT", str(_types))
ok("🔴 the demo package still carries its booleans as 0/1 — the regression fixture",
   all(isinstance(r["in_scope"], int) and not isinstance(r["in_scope"], bool) for r in demo["tables"]["disciplines"]))
_bool_cols = {"disciplines": ("in_scope", "active"), "ipts": ("active",), "work_sections": ("in_scope", "active"),
              "zones": ("affects_routing", "active"), "location_gates": ("is_default", "active")}
_bad = []
for _t, _cols in _bool_cols.items():
    _tt = db._column_types_of(_cur, _t)
    for _c in _cols:
        if not _tt.get(_c, "").startswith("BOOL"):
            _bad.append(f"{_t}.{_c}={_tt.get(_c)}")
ok("🔴 every boolean column the schema declares is seen as BOOLEAN", not _bad, str(_bad))
_bound = []
for _t, _cols in _bool_cols.items():
    _tt = db._column_types_of(_cur, _t)
    for _r in demo["tables"].get(_t) or []:
        _cs = [c for c in _r.keys() if c in _tt and c != "tenant_id"]
        _vals = dict(zip(_cs, tenant_package._bind(_r, _cs, _tt)))
        _bound += [(_t, _c, _vals[_c]) for _c in _cols if _c in _vals and not (_vals[_c] is None or isinstance(_vals[_c], bool))]
ok("🔴 every 0/1 in the demo's boolean columns is bound as a Python bool", not _bound, str(_bound[:5]))
_cur.connection.close()  # release the scratch file (Windows cannot unlink an open SQLite db)
ok("_coerce: ints, floats, words and bools all read as bool; None stays None",
   tenant_package._coerce(1, "BOOLEAN") is True and tenant_package._coerce(0, "BOOLEAN") is False
   and tenant_package._coerce(1.0, "boolean".upper()) is True and tenant_package._coerce("false", "BOOLEAN") is False
   and tenant_package._coerce("t", "BOOLEAN") is True and tenant_package._coerce(True, "BOOLEAN") is True
   and tenant_package._coerce(None, "BOOLEAN") is None)
ok("_coerce: a non-boolean column is untouched (1 stays an int, a dict becomes JSON text)",
   tenant_package._coerce(1, "INTEGER") == 1 and not isinstance(tenant_package._coerce(1, "INTEGER"), bool)
   and tenant_package._coerce({"a": 1}, "TEXT") == '{"a": 1}' and tenant_package._coerce("x", "") == "x")
try:
    tenant_package._coerce("maybe", "BOOLEAN")
    ok("_coerce: a word that is not a boolean is refused, not guessed", False)
except ValueError as e:
    ok("_coerce: a word that is not a boolean is refused, not guessed", "not a boolean" in str(e), str(e))
_pkg_bad = json.loads(json.dumps(demo))
_pkg_bad["tables"]["disciplines"][0]["in_scope"] = "maybe"
try:
    boot(); tenant_package.import_tenant(_pkg_bad)
    ok("import_tenant: a bad boolean names the table, row and column", False)
except ValueError as e:
    ok("import_tenant: a bad boolean names the table, row and column",
       "table disciplines, row 1: column in_scope" in str(e), str(e))
_after = db.query("SELECT COUNT(*) AS n FROM locations WHERE tenant_id = ?", (db.current_tenant(),))[0]["n"]
ok("import_tenant: …and the refused import wrote nothing (rolled back whole)", _after == 0, str(_after))
_src_main = read("backend/main.py")
ok("🔴 POST /api/admin/tenant/import turns a database error into a 500 WITH the reason, not a bare Internal Server Error",
   "import failed and was rolled back" in _src_main
   and _src_main.index("except Exception as e:\n        # 29 Sep 2026: the first import on Render") > _src_main.index("def tenant_import("))
boot()
out3 = tenant_package.import_tenant(demo)
ok("demo: imports again after the refused package (the tenant was left clean)", out3["ok"], str(out3)[:200])
config.invalidate()
m3 = main.meta()

# --- 5b. Team ids never reach a person (G2 label-only decision) --------------------
import clashes  # noqa: E402
import export  # noqa: E402
labels = taxonomy.team_labels()
ok("teams: the demo names its three slots",
   labels == {"IPT1": "North Team", "IPT2": "Central Team", "IPT3": "South Team"}, str(labels))
ok("teams: team_name() gives the tenant's label for any spelling of the id",
   taxonomy.team_name("IPT1") == "North Team" and taxonomy.team_name("ipt 2") == "Central Team"
   and taxonomy.team_name("IPT-3") == "South Team")
ok("teams: an unnamed slot reads '<team word> <n>', never the id", taxonomy.team_name("IPT6") == "Team 6")
ok("teams: team_text() names every id inside a shared value",
   taxonomy.team_text("IPT1 / IPT 6") == "North Team / Team 6", taxonomy.team_text("IPT1 / IPT 6"))
ok("teams: free text, look-alikes and empties are left alone",
   taxonomy.team_text("Contractor A") == "Contractor A" and taxonomy.team_text("receipt 3") == "receipt 3"
   and taxonomy.team_text(None) is None and taxonomy.team_text("") == "" and taxonomy.team_name("Contractor A") == "Contractor A")
_doc = json.loads(json.dumps(config.load(conversions, use_cache=False)))
_doc["tenant"]["team_label"] = "Crew"
config.save(_doc, by="test", network=network); config.invalidate()
ok("teams: the tenant's word is used for an unnamed slot", taxonomy.team_name("IPT6") == "Crew 6", taxonomy.team_name("IPT6"))
_doc["tenant"]["team_label"] = "Team"
config.save(_doc, by="test", network=network); config.invalidate()
ok("access: describe() offers the tenant's own three slots, not all six",
   access.describe({"role": "planner", "label": "Planner", "ipt": None})["ipts"] == ["IPT1", "IPT2", "IPT3"])
os.environ["IPT1_CODE"] = "north-secret"
ok("access: a team code's label is the team's name",
   access.resolve("north-secret") == {"role": "ipt", "ipt": "IPT1", "label": "North Team"}, str(access.resolve("north-secret")))
os.environ.pop("IPT1_CODE", None)
_lines = [{"route_id": "R9", "month_index": 9, "ipt": i, "discipline": "", "section_id": "", "context": {},
           "days": [{"day_date": "2026-09-14", "planned_qty": 10}]} for i in ("IPT1", "IPT2")]
_share = clashes.ipt_share(_lines)
ok("clashes: the shared-route flag keeps the ids (text and `ipts`) — naming them would cost a read on the page path",
   _share and all(f["text"].startswith("IPT1 + IPT2 ") for f in _share)
   and all(f["ipts"] == ["IPT1", "IPT2"] for f in _share), str(_share)[:200])
_nm = export._team_namer()
ok("export: one bound read names the ids in a flag's text for the sheets",
   _nm(_share[0]["text"]).startswith("North Team + Central Team ") and _nm(None) is None, _nm(_share[0]["text"]))
# NARROWED (H1, 29 Sep): the code word comes from _flag_label(f), which reads the
# provider's word off a RESTRICTION flag (TARK TEE / ROADWORKS) and FLAG_LABEL otherwise.
ok("export: the Clashes sheet and the PDF name the codes and the teams",
   "code=_flag_label(f), ipt=_nm(f.get(\"ipt\")), text=_nm(f.get(\"text\"))" in read("backend/export.py")
   and "{_flag_label(f)}: {_nm(f['text'])}" in read("backend/export.py")
   and export.FLAG_LABEL["IPT_SHARE"] == "SHARE"
   and export._flag_label({"code": "RESTRICTION", "label": "ROADWORKS"}) == "ROADWORKS"
   and export._flag_label({"code": "RESTRICTION", "label": "TARK TEE"}) == "TARK TEE"
   and export._flag_label({"code": "IPT_SHARE"}) == "SHARE" and "TARK_TEE" not in export.FLAG_LABEL)
# NARROWED 14 Oct 2026 (D9): + the Day sheet's rows (export.day_sheet_rows builds its namer once, before its loop)
ok("export: the team namer is built once per sheet, not per row",
   # NARROWED 25 Nov 2026 (the Look-ahead rethink, task C2): 5 -> 7, the "By site" sheet's headings and the Day sheet's
   # site headings (each once, before its loop)
   read("backend/export.py").count("= _team_namer()") == 7   # day rows, Clashes sheet, PDF rows, PDF flags, Day sheet rows, By site, Day sheet sites
   and "    name = _team_namer()\n    by_line = {}" in read("backend/export.py"))
_page = {"commit": {"lines": [{"route_id": "R9", "context": {"ipt": "IPT3", "origin_name": "A", "dest_name": "B"},
                               "days": [{"day_date": "2026-09-14", "derived": {}}]}]}}
_rows = export._line_rows(_page)
ok("export: the Team column carries the team's name", _rows and _rows[0]["ipt"] == "South Team", str(_rows[:1])[:200])
ok("export: the Team column header is the tenant's word", dict((k, h) for h, k in export.xlsx_cols())["ipt"] == "Team")
_exp_src = read("backend/export.py")
ok("export: the PDF's team column is headed with the tenant's word, not 'IPT / WS'",
   '"IPT / WS"' not in _exp_src and "(_tenant().get('team_label') or 'Team').upper())} / WS" in _exp_src)
ok("export: the Clashes sheet heads its team column with the tenant's word",
   '("IPT", "ipt"), ("WS", "section_id")' not in _exp_src and '(_tenant().get("team_label") or "Team", "ipt")' in _exp_src)
_ra = json.loads(main.public_alignment(_Request()).body)
ok("map: the overlay response carries the team names the map shows",
   {t["id"]: t["label"] for t in _ra["teams"]} == labels, str(_ra.get("teams")))
fe_src = read("frontend/index.html")
# REVERSED 23 Oct 2026 (claude/team-words): the tooltip showed the raw slot id to a person; the pill is the name only
ok("frontend: the team pill shows the name, and no tooltip with the id",
   # NARROWED 23 Nov 2026 (the own look, Group A): the unnamed team's fallback grey is the neutral caption grey, was slate #64748B
   # NARROWED 24 Nov 2026 (own look, B1 stage 3): the team is a plain word (.tg-plain), no team colour behind it
   '<span className="tg tg-plain text-xs font-semibold">{teamName(k)}</span>' in fe_src and "title={k}>{teamName(k)}</span>" not in fe_src)
ok("frontend: the submit picker has no hard-coded six-team fallback",
   '["IPT1","IPT2","IPT3","IPT4","IPT5","IPT6"]' not in fe_src and "Object.keys(TEAM_LABELS)" in fe_src)
# NARROWED 14 Oct 2026 (D9): + the phone's More sheet (the header, the rail's foot, and More)
ok("frontend: signed-in role text shows the team's name",
   fe_src.count("{role.ipt ? teamName(role.ipt) : role.label}") == 3 and "` · ${role.ipt}`" not in fe_src)
# NARROWED (H1, 29 Sep): the word comes from flagWord(f) — RAIL_LABEL, or the provider's own
# word off a RESTRICTION flag ("TARK TEE" / "ROADWORKS")
# NARROWED (10 Oct, the UI pass): the rail is a card of words with dots; the word and the team text are
# still flagWord(f) and teamText(f.text), now separated by a non-breaking space inside the chip
ok("frontend: the clash rail shows the code's name (the provider's for a restriction) and the teams' names",
   # NARROWED 10 Nov 2026 (wave 2, card 12): the word is the one status chip (RowStatus), in sentence case; a provider's own
   # word in capitals ("ROADWORKS") reads in sentence case through capsWord
   # NARROWED 25 Nov 2026 (the Look-ahead rethink, task A): the rail became the flags line, a kind of flag with its site(s);
   # a flag's own sentence, with the teams' names (teamText), is in the line's details (laFlagGroups)
   "k = { code: f.code, word: flagWord(f), tone: laTone(f.code), days: new Set(), undated: false, sites: [] };" in fe_src
   and "<RowStatus word={flagWord(f)} tone={laTone(f.code)} />&nbsp;{teamText(f.text)}" not in fe_src
   # NARROWED 25 Nov 2026 (the Look-ahead rethink, B1): "<team word> share", through TEAM()
   and 'const t = teamText(f.text || "")' in fe_src and 'get IPT_SHARE(){ return TEAM() + " share"; }' in fe_src and 'IPT_SHARE: "Share"' not in fe_src
   # NARROWED 3 Dec 2026 (L4 Q-F19): a pour's band flag names its place ("At the plant" / "At the gate") through pourFlagWord
   and 'const flagWord = (f, table) => (f && f.code === "RESTRICTION" && f.label) ? capsWord(f.label) : ((typeof pourFlagWord === "function" && pourFlagWord(f)) || (table || RAIL_LABEL)[f.code] || f.code);' in fe_src
   and "{f.code}</span> {f.text}" not in fe_src and 'TARK_TEE: "TARK TEE"' not in fe_src)
ok("frontend: the map entry is not called public — the map is behind the gate",
   '{ id: "map", label: "Route map"' in fe_src and "Back to public map" not in fe_src and 'label: "Public route map"' not in fe_src)
ok("frontend: a long KPI value steps its size down rather than being cut off, and says itself on hover",
   # NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, card 2): steps down from 8 characters, the label over the figure
   '(len > 12 ? "text-base" : len > 9 ? "text-lg" : len > 7 ? "text-xl" : "text-2xl")' in fe_src
   and 'data-fuel-widget="compact" data-la-fig="Diesel, per litre" title={hasIndex ? String(price) : ""}' in fe_src)
# NARROWED (H1): "published" rather than "bulletin" — the GB series is not a bulletin
ok("frontend: a typed diesel price is dated as typed, a fetched one as published",
   '${autoIdx && idx.source !== "manual" ? "published" : "typed"} ${fuelDate(idx.bulletin_date)}' in fe_src)
ok("frontend: no team value is rendered raw in a cell or an option",
   "{r.ipt}</td>" not in fe_src and "{r.ipt || \"—\"}</td>" not in fe_src
   and "value={i}>{i}</option>" not in fe_src and "{route.ipt || \"—\"}" not in fe_src
   and "chip(g.ipt)" not in fe_src and "g.yearLabel, g.ipt," not in fe_src)

# =========================================================================== #
#  6. Country gating                                                           #
# =========================================================================== #
restrictions.COUNTRY_OVERRIDE = None
# REVERSED (H1, 29 Sep 2026): under G2 a GB tenant had NO restriction provider and NO
# automatic diesel index. H1 gives GB National Highways' planned closures and the DESNZ
# weekly price. The no-country case keeps the G2 behaviour (asserted in §3 above).
ok("GB (H1): the restriction provider is National Highways, flag word ROADWORKS, 100 m match",
   restrictions.enabled() is True and restrictions.provider()["key"] == "nh_closures"
   and restrictions.provider()["short"] == "National Highways" and restrictions.provider()["flag_label"] == "ROADWORKS"
   and restrictions.match_m() == 100.0 and restrictions.provider()["dated"] is True)
lay = main.restriction_layers()
ok("GB (H1): /api/restrictions/layers names the provider and ONE layer, planned road closures",
   lay["provider"]["key"] == "nh_closures" and [l["key"] for l in lay["layers"]] == ["nh_closures"]
   and lay["match_m"] == 100.0 and "Open Government Licence" in lay["attribution"], str(lay)[:200])
ok("GB (H1): the tenant block on /api/meta carries the provider block and the distance unit",
   m3["tenant"]["restrictions_provider"] is True and m3["tenant"]["restrictions"]["key"] == "nh_closures"
   and m3["tenant"]["distance_unit"] in ("km", "mi"))
# the NH feed, stubbed: two pages, an ended closure, a live one and a future one
_nh_calls = []
def _fake_nh_page(offset, count=restrictions.NH_PAGE, timeout=None):
    _nh_calls.append(offset)
    import time as _t
    day = 86400000
    now_ms = int(_t.time() * 1000)
    feats = []
    if offset == 0:
        feats = [
            {"type": "Feature", "geometry": {"type": "LineString", "coordinates": [[-0.9, 52.5], [-0.89, 52.51]]},
             "properties": {"OBJECTID": 1, "description": "Carriageway closure for resurfacing", "road_number": "A46",
                            "eventtype": "Carriageway closure", "natureofworks": "Resurfacing", "formattedeventnumber": "NH-0001",
                            "scheduledplannedstartdate": now_ms - 40 * day, "scheduledplannedenddate": now_ms - 30 * day}},
            {"type": "Feature", "geometry": {"type": "LineString", "coordinates": [[-0.9, 52.5], [-0.89, 52.51]]},
             "properties": {"OBJECTID": 2, "description": "Lane closure", "road_number": "A46",
                            "eventtype": "Lane closure", "natureofworks": "Barrier works", "formattedeventnumber": "NH-0002",
                            "scheduledplannedstartdate": now_ms - 2 * day, "scheduledplannedenddate": now_ms + 5 * day}},
        ]
        return {"type": "FeatureCollection", "features": feats, "exceededTransferLimit": True}
    feats = [
        {"type": "Feature", "geometry": {"type": "MultiLineString", "coordinates": [[[-1.2, 52.7], [-1.19, 52.71]]]},
         "properties": {"OBJECTID": 3, "description": "Full closure", "road_number": "M1",
                        "eventtype": "Full closure", "natureofworks": "Bridge works", "formattedeventnumber": "NH-0003",
                        "scheduledplannedstartdate": now_ms + 20 * day, "scheduledplannedenddate": now_ms + 22 * day}},
    ]
    return {"type": "FeatureCollection", "features": feats}
_orig_nh_page = restrictions._nh_page
restrictions._nh_page = _fake_nh_page
restrictions.clear_cache()
try:
    fa = restrictions.fetch_all()
    ok("GB (H1): fetch_all() pages the FeatureServer (offset 0, then 2) and reads exceededTransferLimit",
       _nh_calls == [0, 2] and fa.get("pages") == 2 and fa["provider"] == "nh_closures", str(_nh_calls))
    ok("GB (H1): an ENDED closure is dropped, a live and a FUTURE one are kept (the look-ahead needs the future)",
       fa["total_records"] == 3 and len(fa["features"]) == 2 and fa["expired_or_future"] == 1
       and {f["properties"]["event_number"] for f in fa["features"]} == {"NH-0002", "NH-0003"})
    _p2 = next(f["properties"] for f in fa["features"] if f["properties"]["event_number"] == "NH-0002")
    ok("GB (H1): the published field names map to this module's (dates as ISO, road number, kind nh_closures)",
       _p2["_kind"] == "nh_closures" and _p2["road_nr"] == "A46" and _p2["_from"] and _p2["_to"]
       and _p2["_from"] < _p2["_to"] and _p2["_label"] == "Planned road closures" and _p2["_colour"] == "#DC2626"
       and _p2["_in_force"] is True and "_raw" not in _p2)     # the raw record is the probe's, not the map's
    ok("GB (H1): the headline leads with 'Planned closure', the road and the dates",
       _p2["_headline"].startswith("Planned closure · A46") and _p2["_from"] in _p2["_headline"])
    ok("GB (H1): a closure is never judged as a dimension limit — verdict unknown with the closure note",
       restrictions.assess(_p2, "Rigid 8-wheeler (32t)")["verdict"] == "unknown"
       and "planned closure" in restrictions.assess(_p2, "Rigid 8-wheeler (32t)")["note"])
    # a baked route along the A46 closure (within 100 m) and one far away
    db.execute("DELETE FROM route_geometry WHERE tenant_id = ?", (db.current_tenant(),))
    _rid = db.query("SELECT id FROM routes WHERE tenant_id = ? ORDER BY id", (db.current_tenant(),))
    _r1, _r2 = _rid[0]["id"], _rid[1]["id"]
    network._upsert_geom(_r1, "Rigid 8-wheeler (32t)", "[[-0.905,52.499],[-0.8955,52.5052],[-0.885,52.515]]", 2.0, 0.1, None, leg="loaded", alt_index=0)
    network._upsert_geom(_r2, "Rigid 8-wheeler (32t)", "[[-1.5,52.9],[-1.45,52.95]]", 5.0, 0.2, None, leg="loaded", alt_index=0)
    cr = restrictions.check_route(_r1, _fc=fa)
    ok("GB (H1): a route running along the closure gets the hit within 100 m, with its dates and event number",
       cr["baked"] and len(cr["hits"]) == 1 and cr["hits"][0]["event_number"] == "NH-0002"
       and cr["hits"][0]["from"] and cr["hits"][0]["to"] and cr["hits"][0]["distance_m"] <= 100
       and cr["match_m"] == 100.0 and cr["flag_label"] == "ROADWORKS" and cr["hits"][0]["severity"] == "warn", str(cr["hits"])[:300])
    ok("GB (H1): a route far from every closure has no hit", restrictions.check_route(_r2, _fc=fa)["hits"] == [])
    sc = restrictions.store_checks()
    ok("GB (H1): store_checks() runs against National Highways and stores ONE hit",
       sc["status"] == "ok" and sc["hits"] == 1 and sc["features_checked"] == 2, str(sc))
    ok("GB (H1): the stored hit keeps its from/to for the rail's week test",
       restrictions.stored_checks([_r1])[_r1]["hits"][0].get("from") is not None)
    dg = restrictions.diagnostics(probe=True)
    ok("GB (H1): the probe shows the raw property names, the mapped dates and the paging flag",
       dg["provider"]["key"] == "nh_closures" and dg["probe"]["records_returned"] == 2
       and "scheduledplannedstartdate" in dg["probe"]["sample_property_names"] and dg["probe"]["sample_dates"]["from"]
       and dg["probe"]["reading"].startswith("field map found") and dg["field_map"]["scheduledplannedenddate"] == "date_to")
finally:
    restrictions._nh_page = _orig_nh_page
    restrictions.clear_cache()
ok("GB (H1): the automatic diesel index is DESNZ", fuel.auto_available("GB") is True and m3["tenant"]["fuel_index_auto"] is True
   and m3["tenant"]["fuel_provider"]["key"] == "desnz")
_orig_desnz = fuel.fetch_desnz
fuel.fetch_desnz = lambda timeout=None: (_ for _ in ()).throw(OSError("gov.uk unreachable from the sandbox"))
rs = fuel.refresh("GB", sync=True)
fuel.fetch_desnz = _orig_desnz
ok("GB (H1): a failed DESNZ fetch keeps the typed row and says why (never a 500, never a zero)",
   rs["status"] == "unavailable" and "unreachable" in (rs.get("error") or "")
   and (fuel.get_index("GB") or {}).get("last_error"), str(rs))
ok("GB: the typed index from the package is readable", (fuel.get_index("GB") or {}).get("source") == fuel.SOURCE_MANUAL)
ok("EE: the provider exists and the bulletin covers it",
   fuel.auto_available("EE") is True and restrictions.PROVIDER["country"] == "EE")
doc = json.loads(json.dumps(config.load(conversions, use_cache=False)))
doc["tenant"]["country"] = "EE"
config.save(doc, by="test"); config.invalidate()
ok("EE tenant: the provider switches on", restrictions.enabled() is True and main.restriction_layers()["provider"]["short"] == "Tark Tee")
map_src = read("map/index.html")
ok("the map hides the restriction panel until the API names a provider",
   'id="restrictions-group" hidden' in map_src and "cat.provider" in map_src)
ok("the map no longer hard-codes the Estonian authority in its panel",
   "Estonian Transport Administration" not in map_src.split("<script>")[0])
ok("...nor in the restriction popup — the attribution is the provider the API named",
   "Estonian Transport Administration" not in map_src and "RESTR.provider = cat.provider;" in map_src
   and "const pvd = RESTR.provider || {};" in map_src)

# =========================================================================== #
#  7. The overlay endpoint                                                     #
# =========================================================================== #
boot()
r0 = main.public_alignment(_Request())
b0 = json.loads(r0.body)
ok("no overlay → {} plus the tenant block and its (empty) team names",
   set(b0.keys()) == {"tenant", "teams"} and b0["teams"] == [] and r0.headers.get("ETag"))
tenant_package.set_overlay(ovl, by="test")
r1 = main.public_alignment(_Request())
b1 = json.loads(r1.body)
ok("with an overlay → bands, alignment, view and the tenant", b1["version"] == ovl["version"] and "tenant" in b1 and b1["view"] == ovl["view"])
r2 = main.public_alignment(_Request({"If-None-Match": r1.headers["ETag"]}))
ok("a matching If-None-Match gets 304", r2.status_code == 304)
ok("the map fetches the overlay once and waits for it in style.load",
   "OVERLAY_READY = (async () =>" in map_src and "await OVERLAY_READY;" in map_src
   and "/public/alignment" in map_src and "applyOverlayPackage(o)" in map_src)
ok("the map loads overlay.js, not the old data files",
   'src="overlay.js' in map_src and "data/alignment.js" not in map_src and "ipt_segments.js?v" not in map_src)
ov_src = read("map/overlay.js")
ok("overlay.js ships empty defaults and reads the globals at call time",
   "window.IPT_SEGMENTS = window.IPT_SEGMENTS || [];" in ov_src and "window.applyOverlayPackage = function" in ov_src)
ok("overlay.js computes the grid scale from the data's latitude, not a constant",
   "LON_SCALE = Math.max(0.2, Math.cos(" in ov_src)

# =========================================================================== #
#  8. Theme tokens                                                             #
# =========================================================================== #
# 29 Sep 2026: the G2 ink #0F172A is RETIRED with the rebrand (ink is #1F2024 now) — it
# joins the old list because a grep showed it gone from every shipped file.
OLD = ("#003787", "#0A1446", "#3398DB", "#BF2E55", "#039E86", "#FFC101", "#0F172A")
# REVERSED 25 Nov 2026 (the public map's route lines rethink, John's yes 24 Nov; the design language bans the stock blue):
# map/config.js's accent is the sign blue now too, so its pair is the same as the three pages'
NEW = ("#1F2024", "#0B4EA2")
# 24 Nov 2026 (the own look): NARROWED, not removed. On the three pages a person reads (the app, the map page, the user
# guide) the accent is the sign blue #0B4EA2; the stock blue is on the design language's banned list for a control and
# the guide no longer carries it at all. map/config.js still holds the 29 Sep blue for the map's own colours, so its
# pair is the old one.
NEW_LOOK = ("#1F2024", "#0B4EA2")
for rel in ("frontend/index.html", "map/index.html", "map/config.js", "frontend/help/index.html"):
    src = read(rel)
    ok(f"{rel}: none of the old palette", not any(h.lower() in src.lower() for h in OLD),
       str([h for h in OLD if h.lower() in src.lower()]))
    want = NEW if rel == "map/config.js" else NEW_LOOK
    ok(f"{rel}: the Wayscope ink and accent", all(h.lower() in src.lower() for h in want),
       str([h for h in want if h.lower() not in src.lower()]))
for rel in ("backend/export.py",):
    src = read(rel)
    ok(f"{rel}: none of the old palette", not any(h.lower() in src.lower() for h in OLD))

# =========================================================================== #
#  9. The rebrand (29 Sep 2026): Modus → Wayscope, everywhere a person can read it  #
# =========================================================================== #
# The "references are gone" assertion, same shape as PROJECT_TERMS: the old product name
# must not appear in ANY shipped file — code, comments and docstrings included — so that
# `grep -rn Modus` on the tree returns nothing. Test files are excluded by the walker
# (they may quote the history), and so is the root README.txt: it is the delivery note,
# which has to SAY what was renamed. Its own rule (the WAYSCOPE — prefix) is asserted above.
# The Render service names `modus-web` / `modus-db` and the `modus_*` cookie/storage
# keys are lower-case identifiers, kept on purpose, and do not match \bModus\b.
_modus_hits = {}
for dirpath, dirs, files in os.walk(ROOT):
    # ui-audit/ (16 Oct 2026): the UI audit's runs, ignored in git; their reports quote the pages' own markup
    dirs[:] = [d for d in dirs if d not in (".git", "__pycache__", "tests", "node_modules", "ui-audit")]
    for fn in files:
        if not fn.endswith(SHIPPED_EXT + (".css", ".webmanifest", ".svg")):
            continue
        p = os.path.join(dirpath, fn)
        if os.path.relpath(p, ROOT) == "README.txt":
            continue
        try:
            txt = open(p, encoding="utf-8", errors="ignore").read()
        except Exception:
            continue
        n = len(re.findall(r"\bModus\b", txt))
        if n:
            _modus_hits[os.path.relpath(p, ROOT)] = n
ok("🔴 REBRAND: the word \"Modus\" appears in no shipped file (code, comments, docstrings)",
   not _modus_hits, str(_modus_hits))

# the brand files the pages and main.py reference must ship
BRAND = os.path.join(ROOT, "frontend", "brand")
BRAND_REFERENCED = ("logo-header-on-dark.svg", "logo-stacked-on-dark.svg", "theme-tokens.css",
                    "favicon.ico", "favicon.svg", "apple-touch-icon.png", "site.webmanifest",
                    "icon-192.png", "icon-512.png", "icon-512-maskable.png")
_missing_brand = [f for f in BRAND_REFERENCED if not os.path.isfile(os.path.join(BRAND, f))]
ok("frontend/brand/ ships every file the pages reference (%d)" % len(BRAND_REFERENCED),
   os.path.isdir(BRAND) and not _missing_brand, str(_missing_brand))
if os.path.isfile(os.path.join(BRAND, "site.webmanifest")):
    _man = json.load(open(os.path.join(BRAND, "site.webmanifest"), encoding="utf-8"))
    _icon_srcs = [i.get("src", "") for i in _man.get("icons", [])]
    ok("the web manifest's icon paths are root-relative and every one has a root route in main.py",
       _icon_srcs and all(s.startswith("/") and s.lstrip("/") in main.ROOT_BRAND_FILES for s in _icon_srcs),
       str(_icon_srcs))
    ok("...and the manifest names Wayscope with the ink theme colour",
       "Wayscope" in (_man.get("name") or "") and (_man.get("theme_color") or "").upper() == "#1F2024", str(_man))

# main.py: the mount and the root routes
ok("main.py mounts /brand with the no-cache static class, before the \"/\" route",
   'app.mount("/brand", NoCacheStatic(directory=str(BRAND_DIR), check_dir=False)' in main_code
   and main_code.index('app.mount("/brand"') < main_code.index('@app.get("/")\ndef frontend_index'))
ok("main.py serves the favicon set and the manifest at the ROOT (browsers and iOS ask there)",
   set(main.ROOT_BRAND_FILES) == {"favicon.ico", "favicon.svg", "apple-touch-icon.png", "site.webmanifest",
                                   "icon-192.png", "icon-512.png", "icon-512-maskable.png"}
   and 'for _name in list(ROOT_BRAND_FILES):' in main_code and 'app.get("/" + _name' in main_code)
try:
    main._brand_file("../factors.json"); _esc = False
except Exception as e:
    _esc = getattr(e, "status_code", None) == 404
ok("a root brand route refuses a name outside the set with 404 ('../factors.json' cannot escape)", _esc)
import gate as _gate
ok("the gate does not police /brand/ or the root favicon paths (a refused visitor still sees the logo)",
   all(_gate.scope_for(p) is None for p in ("/brand/logo-header-on-dark.svg", "/favicon.ico", "/favicon.svg",
                                             "/site.webmanifest", "/apple-touch-icon.png")))
ok("the three gate pages are titled Wayscope, carry the stacked logo, and no RBE-era wording",
   all(("<title>Wayscope — " in pg and 'src="/brand/logo-stacked-on-dark.svg"' in pg
        and "alliance" not in pg.lower() and "Modus" not in pg)
       for pg in (main._MAP_PASSWORD_PAGE, main._HELP_SIGNIN_PAGE, main._MAP_UNCONFIGURED_PAGE)))
ok("...and the gate pages use the Wayscope ink, not the RBE navy",
   "background:#1F2024" in main._GATE_CSS and not any(h.lower() in main._GATE_CSS.lower() for h in OLD))
ok("FastAPI's app title is Wayscope", 'FastAPI(title="Wayscope"' in main_code)
# 11 Oct 2026 (the user): the login boxes match the finalised theme, carry a show-password eye, and the
# map is called the public map.
# 26 Nov 2026 (the own look; John "Yes, as recommended"): REVERSES the 11 Oct pin above (orange button, warm neutrals).
ok("the gate pages use the own look: sign-blue action button and focus ring, neutral greys; no orange button, no stock blue",
   "background:#0B4EA2" in main._GATE_CSS and "outline:2px solid #0B4EA2" in main._GATE_CSS
   and "border:1px solid #C6C8CC" in main._GATE_CSS and "background:#2563EB" not in main._GATE_CSS
   and "#C2410C" not in main._GATE_CSS and "color:#64748B" not in main._GATE_CSS)
ok("the map password page is titled 'Public map', says it is shared by password, and has a show / hide eye",
   "<h1>Public map</h1>" in main._MAP_PASSWORD_PAGE and "Corridor map" not in main._MAP_PASSWORD_PAGE
   and "This map is not public" not in main._MAP_PASSWORD_PAGE
   and 'class="pw-eye" id="eye" aria-label="Show password" aria-pressed="false"' in main._MAP_PASSWORD_PAGE
   and "p.type = show ? 'text' : 'password';" in main._MAP_PASSWORD_PAGE
   and "this.setAttribute('aria-label', show ? 'Hide password' : 'Show password');" in main._MAP_PASSWORD_PAGE)

# 11 Oct 2026: the map password page carries the tenant's demo notice (a visitor without the
# password saw no "fictional demo scheme" anywhere after PR #20 hid the header badge on the map).
_ts = main.config.tenant_settings
try:
    main.config.tenant_settings = lambda *a, **k: {"demo_notice": "Fictional demo scheme · <nothing> here is real"}
    _demo_pg = main._map_password_page()
    _emb_pg = main._map_password_page(embedded=True)   # 11 Oct 2026 (the demo bar): the app's iframe
    main.config.tenant_settings = lambda *a, **k: {"demo_notice": None}
    _real_pg = main._map_password_page()
    def _boom(*a, **k): raise RuntimeError("no database")
    main.config.tenant_settings = _boom
    _err_pg = main._map_password_page()
finally:
    main.config.tenant_settings = _ts
ok("⭐ the map password page shows the demo tenant's notice, escaped, above the logo",
   '<div class="demo-notice">Fictional demo scheme · &lt;nothing&gt; here is real</div>' in _demo_pg
   and _demo_pg.index('class="demo-notice"') < _demo_pg.index('class="logo"'))
# 22 Oct 2026 (UI fix 6, card 8; finding #12): the password page's notice pill is 14 px, the app's demo bar size (was 11 px)
_dn_rule = (re.search(r"\.demo-notice \{([^}]*)\}", _demo_pg) or [None, ""])[1]
ok("⭐ UI fix 6, card 8: the map password page's notice pill is 14 px (was 11 px), bold red capitals on the pale grey as before",
   "font-size:14px; font-weight:700; letter-spacing:.06em; text-transform:uppercase;" in _dn_rule
   and "font-size:11px" not in _dn_rule and "background:#F1F5F9; color:#B91C1C; border:1px solid #DC2626;" in _dn_rule, _dn_rule)
ok("...a real tenant (no notice) gets no notice box and no leftover marker",
   'class="demo-notice"' not in _real_pg and "<!--demo-notice-->" not in _real_pg
   and _real_pg.replace("\n", "") == main._MAP_PASSWORD_PAGE.replace("<!--demo-notice-->", "").replace("\n", ""))
ok("...and a tenant read that fails still serves the password page, without a notice",
   'id="p" name="p" type="password"' in _err_pg and 'class="demo-notice"' not in _err_pg)
# NARROWED 11 Oct 2026 (the demo bar): the gate now passes whether the request is the app's iframe, so the
# call reads _map_password_page(embedded); it still never serves the bare constant
ok("🔴 the gate serves the page through _map_password_page(embedded), not the bare constant",
   "_HTML(_map_password_page(embedded), status_code=401)" in main_code
   and "_HTML(_MAP_PASSWORD_PAGE, status_code=401)" not in main_code)
# 11 Oct 2026 (the demo bar, review): inside the app the bar above the iframe carries the notice, so the password
# page in the iframe (/map/?embed=1) leaves its pill out — one notice on screen, not two. /map/ on its own keeps it.
ok("⭐ embedded (the app's iframe), the demo tenant's password page has no notice pill and no leftover marker",
   'class="demo-notice"' not in _emb_pg and "<!--demo-notice-->" not in _emb_pg
   and "Fictional demo scheme" not in _emb_pg)
# NARROWED 5 Dec 2026 (L4 T74, card 74a; John "Yes, as recommended" to Q-G9a): inside the app the page also leaves out
# its own logo and its staff line (the app's bar above carries the logo, the scheme and "Staff sign in"); the rest is whole.
ok("...but it is still the password page: the form, the eye, the posting script; no logo and no staff line of its own (L4 T74)",
   'id="p" name="p" type="password"' in _emb_pg and 'class="pw-eye"' in _emb_pg and 'class="logo"' not in _emb_pg
   and "'/api/map-auth'" in _emb_pg and "<h1>Public map</h1>" in _emb_pg and "Staff: sign in" not in _emb_pg
   and 'class="foot"' not in _emb_pg and '<button type="submit">Open the map</button>' in _emb_pg
   and _emb_pg.replace("\n", "") == main._MAP_PASSWORD_PAGE.replace("<!--demo-notice-->", "").replace(main._GATE_LOGO, "")
       .replace(main._GATE_STAFF_LINE, "").replace("\n", ""))
ok("⭐ L4 T74: the map page on its own keeps its logo and staff line, and the staff link opens the app in the whole window",
   'class="logo"' in _real_pg and "Staff: sign in" in _real_pg and 'class="logo"' in _demo_pg and "Staff: sign in" in _demo_pg
   and '<a href="/" target="_top">the main page</a>' in main._MAP_PASSWORD_PAGE and '<a href="/">the main page</a>' not in main._MAP_PASSWORD_PAGE)
ok("L4 T74: the staff line left out inside the app is the page's own line, word for word, once",
   main._MAP_PASSWORD_PAGE.count(main._GATE_STAFF_LINE) == 1 and main._MAP_PASSWORD_PAGE.count(main._GATE_LOGO) == 1)
ok("...and the default (no flag) is the standalone page, pill kept: _map_password_page() is unchanged",
   "def _map_password_page(embedded=False):" in main_code
   and "if (dn and not embedded) else \"\"" in main_code)
ok("🔴 the middleware decides 'embedded' from the request: the embed=1 flag the app's MAP_URL carries, and not a top-level page",
   "return _gate_refusal(decision, path, embedded=_embedded_request(request))" in main_code
   and 'request.query_params.get("embed") == "1"' in main_code
   and '(request.headers.get("sec-fetch-dest") or "").lower() != "document"' in main_code
   and "def _gate_refusal(decision, path, embedded=False):" in main_code)
class _FakeReq:
    def __init__(self, q, h):
        self.query_params, self.headers = q, h
ok("⭐ _embedded_request: the app's iframe (embed=1, Sec-Fetch-Dest iframe or absent) → embedded; typed into the tab, no flag, embed=0 → not",
   main._embedded_request(_FakeReq({"embed": "1", "v": "1"}, {"sec-fetch-dest": "iframe"})) is True
   and main._embedded_request(_FakeReq({"embed": "1"}, {})) is True
   and main._embedded_request(_FakeReq({"embed": "1"}, {"sec-fetch-dest": "document"})) is False
   and main._embedded_request(_FakeReq({"embed": "1"}, {"sec-fetch-dest": "Document"})) is False
   and main._embedded_request(_FakeReq({"v": "1"}, {"sec-fetch-dest": "iframe"})) is False
   and main._embedded_request(_FakeReq({"embed": "0"}, {"sec-fetch-dest": "iframe"})) is False)

# the staff app: head links, tokens, the header
_ICON_LINKS = ('<link rel="icon" href="/favicon.ico" sizes="32x32">',
               '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
               '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
               '<link rel="manifest" href="/site.webmanifest">')
for rel in ("frontend/index.html", "map/index.html", "frontend/help/index.html"):
    src = read(rel)
    ok(f"{rel}: <head> carries the favicon links and the ink theme-color",
       all(l in src for l in _ICON_LINKS) and '<meta name="theme-color" content="#1F2024">' in src)
ok("the staff app's :root carries the ink and the brand orange tokens (orange = brand accent only)",
   "--navy-deep:#1F2024" in fe_src and "--brand-orange:#FF8C14" in fe_src and "--brand-gold:#D2931F" in fe_src)
ok("...amber is still the warning colour (--gold #D97706 untouched)", "--gold:#D97706" in fe_src)
ok("the header carries the lockup image and the 2 px orange rule, and the old gold bar + caption are gone",
   'src="/brand/logo-header-on-dark.svg"' in fe_src and "border-bottom:2px solid var(--brand-orange)" in fe_src
   and "Forecasting &amp; Route Map" not in fe_src and 'style={{background:"var(--gold)"}}' not in fe_src)
ok("the header shows the tenant's name beside the rule only when it is not the default",
   'TENANT.name && TENANT.name !== "Wayscope" && (' in fe_src and 'className="brand-rule hidden sm:block"' in fe_src)
ok("document.title: the tenant's name · Wayscope, plain Wayscope for the default tenant",
   'document.title = (TENANT.name && TENANT.name !== "Wayscope") ? TENANT.name + " · Wayscope" : "Wayscope";' in fe_src)
ok("the map's brand ink is #1F2024 and overlay.js reserves it (no band may reuse it)",
   'brandDark:         "#1F2024"' in read("map/config.js") and "'#1F2024'," in ov_src and "#0F172A" not in ov_src)
# NARROWED 25 Nov 2026 (the route lines rethink): still blue, now the sign blue and the five band blues, never orange
ok("the map's forecast routes stay BLUE (decision 29 Sep: orange would blur with amber warnings; the sign blue and the five band blues since 25 Nov)",
   # NARROWED 27 Nov 2026 (claude/route-line-spec): the forecast colour and the ramp left the config and the page for the
   # route-line table (month_line, public_map), which the page reads from its generated copy
   'brand:             "#0B4EA2"' in read("map/config.js") and "forecast:" not in read("map/config.js")
   and "const CARBON_RAMP = RLSP.month_line.bands;" in read("map/index.html")
   # NARROWED 28 Nov 2026 (build S1, Q2): the heat map Off is the route blue #0051C4, the third band blue; still blue
   and __import__("route_line_styles").get("month_line", "public_map", "color") == "#0051C4"
   and __import__("route_line_styles").get("month_line", "public_map", "bands") == ['#72A7FF', '#006AFD', '#0051C4', '#00388E', '#00215B']
   and "#FF8C14" not in read("map/config.js") and "#2563EB" not in read("map/config.js").upper())
_help = read("frontend/help/index.html")
# NARROWED (29 Sep): the nav names the product as TEXT until the brand SVG is in the repo
# (frontend/brand/logo-header-on-dark.svg — delivered separately, not yet applied); then it
# is inlined (data-brand="svg"), never fetched, so the guide keeps pulling in nothing.
_navb = _help.split('<div class="brand"', 1)[1][:6000] if '<div class="brand"' in _help else ""
ok("the guide's nav names Wayscope — the inline lockup (no new fetch) or, until the SVG ships, the word — and the intro says Wayscope",
   '<div class="brand"' in _help and ("<svg" in _navb or _navb.startswith(' data-brand="text">Wayscope'))
   and "Wayscope is a shared planning platform" in _help and "Modus" not in _help)
ok("exports: the default tenant name and the User-Agent are Wayscope, the PDF ink is #1F2024",
   'or "Wayscope"' in _exp_src and '"User-Agent": "Wayscope/1.0"' in _exp_src and 'NAVY = "1F2024"' in _exp_src)
ok("restrictions: the User-Agent is Wayscope", '"User-Agent": "Wayscope/1.0"' in read("backend/restrictions.py"))
ok("the seed's tenant name and config.TENANT_DEFAULTS are Wayscope",
   json.load(open(os.path.join(ROOT, "backend", "factors.json"), encoding="utf-8"))["tenant"]["name"] == "Wayscope"
   and config.TENANT_DEFAULTS["name"] == "Wayscope")

# 16 Oct 2026 (the UI audit, backend/tests/ui_audit.js): a harness that drives a REAL browser is never in the default
# suite — CI has no browser, and run_suite.py fails a harness that prints no count. So every backend/tests/*.js that
# requires Playwright must be named in run_suite.BROWSER_ONLY, the audit's runs (hundreds of screenshots) must be
# ignored in git, and the audit must say what it measures and what it does not prove, like every other harness.
import glob as _glob
_suite = read("backend/tests/run_suite.py")
_browser_only = set(re.findall(r'"([a-z_]+\.js)"', _suite.split("BROWSER_ONLY = {", 1)[1].split("}", 1)[0]))
_needs_browser = {os.path.basename(f) for f in _glob.glob(os.path.join(ROOT, "backend", "tests", "*.js"))
                  if 'playwright")' in open(f, encoding="utf-8").read()}
ok("every JS harness that requires Playwright is in run_suite.BROWSER_ONLY, so CI never runs it",
   _needs_browser and _needs_browser <= _browser_only, str(_needs_browser - _browser_only))
ok("ui_audit.js is one of them, and its output folder ui-audit/ is ignored in git",
   "ui_audit.js" in _browser_only and "ui_audit.js" in _needs_browser and "\nui-audit/\n" in read(".gitignore"))
_audit = read("backend/tests/ui_audit.js")
ok("ui_audit.js says it is not in the default suite, what it measures (sideways scroll, axe WCAG AA, 24 px targets, "
   "a visible focus) and what it does not prove",
   "NOT PART OF THE DEFAULT SUITE" in _audit and "WHAT IT DOES NOT PROVE" in _audit
   and all(s in _audit for s in ("no-sideways-scroll", "axe-wcag", "targets-24px", "targets-44px", "focus-visible", "wcag22aa", "2.5.8", "2.4.7"))
   and 'exclude: [[".mapboxgl-ctrl-attrib"]]' in _audit and "passed, ${FAIL.length} failed" in _audit)
# 17 Oct 2026 (the capture fixes, claude/ui-audit-capture): a stop must picture what it claims. The error and offline
# stops go back to the app before they are taken and assert the app's title and header (they had been pictures of the
# landing page's error page); a grown phone shot counts the tab bar under the scroller (every phone shot had lost its
# last ~57 px); a grown viewport is measured again and grown again (the chart boxes are sized in vh, so the content
# grows with the viewport — so what is sized in vh is pinned at its fold height first); the dead link is loaded afresh
# after the public view's map has settled (a goto that changes only the hash is no load, and the app reads an email link
# once, as the page loads); and a stop whose premise is a request the harness cut does not fail on the browser's own
# "Failed to load resource" line for it.
ok("ui_audit.js captures what its stops claim: the app comes back before the error stops, the tab bar is in a grown "
   "phone shot, vh-sized elements are pinned and a grown viewport is measured again, the dead link is a fresh load, "
   "a request the harness cut is not a defect",
   all(s in _audit for s in ("function contentHeight()", "innerHeight - r.bottom", "page.evaluate(contentHeight)",
                             "function pinViewportUnits()", "page.evaluate(pinViewportUnits)", "unpinViewportUnits",
                             "the stop is the app's ${want} page", "shows the failure it is named for",
                             'page.goto("about:blank")', "embeddedMap(page)", "const cut = meta.cut || null",
                             "cut: /./", "const gone = meta.expectGone || null")))
ok("ui_audit.js drives the installed Google Chrome (the user, 17 Oct 2026), the bundled Chromium only when asked or when Chrome "
   "is missing, and the report says which ran",
   'channel: "chrome"' in _audit and 'browser: "chrome" }' in _audit and "--browser" in _audit and "REPORT.browser = {" in _audit)
# 17 Oct 2026 (decisions 14 and 15 of notes/ui-audit-findings-1016.md §D, claude/ui-audit-rules): the quick run also measures
# the Dark look with the Blue accent at the desk width (the pair where white figures on --navy #5B8FF0 fail; the extra
# accents run in Ink only) — as part of the run's RECORDED shape, so --compare latest pairs like with like and a run from
# before it does not pair; and the 44 px rule on a phone fails (the check targets-44px) a control that is neither inline nor
# set apart — behind --strict-44, OFF by default until the phone branch (decisions 8, 9, 10) merged, the header saying
# so; the set-apart rows (spaced: true) stay a warning in either mode; the flag is a grading, not a shape. The guides stay
# exempt from h1-many (decision 7), now recorded in the header.
# RE-PINNED 18 Oct 2026 (claude/ui-fix-phone, decisions 8, 9, 10 built): the 44 px rule FAILS by default now; --no-strict-44
# is the old grading. The header says since when, and why.
ok("ui_audit.js (27 Oct 2026, finding #43) leaves screen-reader-only boxes (1 px, overflow hidden, absolute) out of text-clipped",
   'if (cs.position === "absolute" && parseFloat(cs.width) <= 1 && parseFloat(cs.height) <= 1 && cs.overflow === "hidden") continue;' in _audit
   and "screen-reader-only text (.sr-only: a 1 px box, overflow hidden, by design) is not a cut label" in _audit)
# REVERSED 24 Nov 2026 (the own look, Group A, stage 5): the accents are gone from the app, so the Dark + Blue pass and the
# extra accents are gone from the audit; the shape still reads both keys (as empty), so a run from before does not pair
ok("ui_audit.js no longer runs the Dark + Blue pass or the extra accents (the accents are gone); the shape reads both keys as empty, so an older run does not pair",
   not any(s in _audit for s in ('{ look: "dark", accent: "blue", widths: [DESK_W] }', "extraPasses: EXTRA_PASSES", "EXTRA_ACCENTS", "--accents", "modus_accent"))
   and "o.extraAccents || [], o.extraPasses || []" in _audit)
ok("ui_audit.js grades the 44 px rule as a failure BY DEFAULT since the phone branch (decision 14), keeps --strict-44 and adds "
   "--no-strict-44 for the old grading, says since when in its header, keeps the set-apart rows as warnings and the flag out of the shape",
   all(s in _audit for s in ('else if (a === "--strict-44") o.strict44 = true', 'else if (a === "--no-strict-44") o.strict44 = false',
                             "strict44: true, browser:", "strict44: OPT.strict44",
                             'checks.push({ id: "targets-44px", ok: strict44.length === 0, detail: strict44 })',
                             "small44.filter(r => !r.spaced)", "small44.filter(r => r.spaced)",
                             "--strict-44 was OFF by default until the phone branch merged (claude/ui-fix-phone, 18 Oct",
                             "since then it is ON by default", "decisions 8, 9 and 10", "a grading, not a shape",
                             "crowded(a, 22) ? row : { ...row, spaced: true }", 'el.closest(".mapboxgl-ctrl-attrib, .mapboxgl-ctrl-logo")',
                             "FAIL without --no-strict-44"))
   and "strict44: false" not in _audit and "OFF by default; it turns on by default" not in _audit
   and "o.strict44" not in _audit.split("function sameShape")[1].split("\n")[0])
# 31 Oct 2026 (task 4c PR 1): the Locations stop opens the demo's Tilton Viaduct site, brings in the KML sample by the
# drawing chooser (on the run's DB copy) and places it, so the import table and the placed phase are measured
ok("ui_audit.js measures the Site layout card: locations+layout-import (the table) and locations+site-layout (the phase)",
   all(s in _audit for s in ('meta("locations+layout-import", w)', 'meta("locations+site-layout", w)',
                             '"fixtures", "site_layouts", "tilton-logistics.kml"', 'input[aria-label="Drawing to bring in"]')))
# 18 Oct 2026 (the 44 px rule, claude/ui-fix-phone): the map's password page's 38 px eye taps at 44 through a halo, like the app's
ok("the map password page's show / hide eye keeps its 38 px drawing and taps at 44 px (a ::after halo, inset -3 px)",
   "width:38px; height:38px;" in main._MAP_PASSWORD_PAGE
   and '.pw-eye::after { content:""; position:absolute; inset:-3px; }' in main._MAP_PASSWORD_PAGE)
ok("ui_audit.js: a PLAYING map counts as ready once its tiles are in and it is still (the timeline keeps style.loaded() false: measured "
   "27 Oct 2026), a timeout records why, and every other stop still needs map.loaded()",
   "async function waitForMap(target, playing = false)" in _audit
   and "(map.loaded() || (playing && map.areTilesLoaded() && !map.isMoving()))" in _audit
   and 'return "timeout " + why;' in _audit
   and "waitForMap(page, /playing/.test(meta.name))" in _audit)
ok("ui_audit.js records that the guides are exempt from h1-many (decision 7) and still exempts them",
   "exempt from h1-many" in _audit and "decision 7" in _audit
   and 'else if (dom.h1 > 1 && !/^help/.test(meta.name)) warnings.push({ id: "h1-many", detail: dom.h1 });' in _audit)
# 17 Oct 2026 (findings #32–#34 of notes/ui-audit-findings-1016.md §I, claude/ui-audit-guide-stop): the audit measures the
# map's tour dots and the demo bar's Guide pill, so --strict-44 can verify decisions 8 and 9 once the phone branch has built
# them. The first-visitor context of map-page+guide carries the signed-in context's cookies (it had none, so the stop was the
# map's PASSWORD page in every run) and the stop asserts the tour strip and at least one dot; dashboard+guide, on the phone in
# the first look, asserts the pill; both put the counts on the record (guideDots, guideStrip, guidePill). The hit-area test
# credits the control itself or its label, never an ancestor (the pill, 21 px in a 45 px bar, had passed 44 × 44 on the bar's
# area and was never a row). The harness's server origin is stripped from the compare keys (the port is picked per run).
ok("ui_audit.js measures the guide hints: the first-visitor context carries the signed-in cookies, the two guide stops assert "
   "what they are for (guide-shown) and put the counts on the record",
   # NARROWED 18 Oct 2026 (claude/ui-fix-phone, decision 8): the wait is for a dot OR the strip — the map draws no dot on a phone
   # NARROWED 24 Nov 2026 (own look, stage 5): no accent argument
   all(s in _audit for s in ("async function guideContext(browser, ctx, base, look, w)", "g.addCookies(await ctx.cookies(base))",
                             'waitForSelector(".guide-dot, .guide-strip"', 'id: "guide-shown"', 'guide: "map"', 'guide: "portal"',
                             '"map-page+guide"', '"dashboard+guide"', "stop.guideDots = dom.guide.dots",
                             'stop.guidePill = dom.guide.pill ? "button.demo-bar-guide" : null',
                             'document.querySelectorAll(".guide-dot")', 'document.querySelectorAll("button.demo-bar-guide")')))
# 18 Oct 2026 (claude/ui-fix-phone, decision 8 built): the map's guide stop wants the strip and, below 768 px, NO dot — a dot on
# the phone is the failure now; at a desk width it still wants at least one. The portal's stop is unchanged (the pill).
ok("ui_audit.js's guide-shown wants the map's strip with no dot on a phone and with its dots at a desk (decision 8), the pill on the portal",
   "const mapGuideOk = dom.guide.strip > 0 && (meta.width < 768 ? dom.guide.dots === 0 : dom.guide.dots > 0);" in _audit
   and 'ok: meta.guide === "map" ? mapGuideOk : dom.guide.pill > 0' in _audit
   and "dom.guide.strip > 0 && dom.guide.dots > 0 :" not in _audit)
ok("ui_audit.js credits a control's hit area to the control itself or its label, never to an ancestor (finding #33: the demo "
   "bar's 21 px pill had passed 44 × 44 on the bar's area)",
   "const lands = (h) => !!h && (h === el || el.contains(h) || (!!labEl && (h === labEl || labEl.contains(h))))" in _audit
   and "const reach = (d) => lands(hit(cx - d, cy)) && lands(hit(cx + d, cy)) && lands(hit(cx, cy - d)) && lands(hit(cx, cy + d))" in _audit
   and "owns(el, hit(cx" not in _audit)
# 28 Oct 2026: Plan > Stockpiles (PR #144) is a page of the audit: the planner's walk, the team's (read-only) and a deep
# stop on the stockpile that goes over; an older run whose pages are a subset still pairs in --compare
ok("ui_audit.js audits Plan > Stockpiles: in the portal and team pages, its header named, a deep stop on Stockpile North, "
   "and --compare pairs a run that only adds pages",
   re.search(r'const PORTAL_PAGES = [^\n]*"abnormal", "stockpiles"', _audit) is not None
   and re.search(r'const TEAM_PAGES = \[[^\n]*"stockpiles"', _audit) is not None
   and 'stockpiles: "Stockpiles"' in _audit and 'meta("stockpiles+north", w)' in _audit
   and 'pa.every(p => pb.includes(p))' in _audit and 'o.pages, o.browser' not in _audit)
# 29 Oct 2026: Plan > Simulation (its own page) is a page of the audit too, with a deep stop on the site view
ok("ui_audit.js audits Plan > Simulation: in the portal and team pages, its header named, a deep stop on the site view that waits for the day",
   re.search(r'const PORTAL_PAGES = [^\n]*"pours", "simulation"', _audit) is not None
   and re.search(r'const TEAM_PAGES = \[[^\n]*"simulation"', _audit) is not None
   and 'simulation: "Simulation"' in _audit and 'meta("simulation+site", w)' in _audit and "[data-sim-state=\"set\"]" in _audit)
# 31 Oct 2026 (task 4a, PR 3a): the audit walks Plan > CLP documents for every role and opens the first CLP's editor
ok("UI AUDIT: Plan > CLP documents is a portal and team page with its title, and its deep stop opens the first CLP's editor (clp+edit)",
   re.search(r'const PORTAL_PAGES = [^\n]*"simulation", "clp"', _audit) is not None and re.search(r'const TEAM_PAGES = \[[^\n]*"clp"', _audit) is not None and 'clp: "CLP documents"' in _audit
   and 'meta("clp+edit", w)' in _audit and "'[data-clp-table] .row-open'" in _audit)
ok("ui_audit.js strips the harness's server origin from the compare keys (finding #34: the port is picked per run)",
   'const noOrigin = (s) => String(s).replace(/^https?:\\/\\/(127\\.0\\.0\\.1|localhost|\\[::1\\])(:\\d+)?/, "")' in _audit
   and "(x.url ? noOrigin(x.url) : null)" in _audit and "noOrigin(x).slice(0, 80)" in _audit)
# 29 Nov 2026 (the L4 critique): three deep stops had pressed a button by words the page no longer says ("Account",
# "Horizon", a "Save" in the page header) and so did nothing, with no note, from PR #343 on; and Track > Concerns
# (on main since 5 Nov) had no stop at all. The stops now press the page's own attributes, the Concerns page is
# walked, a stop that cannot be taken is a NOTE, and the attributes they press are pinned in the page HERE, in CI,
# so that a rename fails the suite and not, silently, the next audit.
ok("UI AUDIT: Track > Concerns is a portal page with its title (it had no stop: no picture, no axe, no keyboard pass)",
   re.search(r'const PORTAL_PAGES = [^\n]*"lookahead", "concerns", "locations"', _audit) is not None and 'concerns: "Concerns"' in _audit
   and '{ id: "concerns", label: "Concerns"' in fe_src and '<PageHeader title="Concerns"' in fe_src)
ok("UI AUDIT: the Look-ahead's stops press the week tabs by data-la-tab-id (Last week, Next week, Weeks ahead), go back to This week, "
   "and picture the week by lorry; the words 'Account' / 'Horizon' / 'Commit' are no longer what they look for",
   'for (const k of ["account", "next", "horizon"])' in _audit and '`[data-la-tab-id="${k}"]`' in _audit
   and '\'[data-la-tab-id="commit"]\'' in _audit and 'meta("lookahead-" + k, w)' in _audit
   and '\'[data-la-by-btn="lorry"]\'' in _audit and 'meta("lookahead+bylorry", w)' in _audit
   and '["account", "Account"]' not in _audit and '"Horizon"]' not in _audit and 'button\', "Commit")' not in _audit)
ok("UI AUDIT: what those stops press exists in the app page (the week tabs' and the view switch's attributes, the Lorry plan, "
   "Config's save bar), so a rename fails here first",
   "data-la-tab-id={id}" in fe_src and "data-la-by-btn={k}" in fe_src and 'data-lorry-plan="1"' in fe_src
   and 'data-cfg-savebar="1"' in fe_src and '"[data-cfg-savebar] button", "Save"' in _audit
   and all(('%s: "' % k) in fe_src for k in ("account", "commit", "next", "horizon")))
ok("UI AUDIT: a deep stop that cannot be taken says so in the report's notes (it was silent)",
   _audit.count("deep stop NOT taken: ") >= 3 and "the Look-ahead was not put back on This week" in _audit)

print(f"\n{PASS} passed, {len(FAIL)} failed")
for f in FAIL:
    print("  FAIL:", f)
sys.exit(1 if FAIL else 0)
