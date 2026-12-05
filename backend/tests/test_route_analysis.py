"""
The Route analysis, 9 Nov 2026 (v2.1 task 2.1-6; mockup notes/route-analysis-mockup-1108/, John's yes to Q1-Q13).

WHAT IS ASSERTED
----------------
  1. The asks: sections (blank = all, in the file's order; an unknown one or only the assessor page refused in words),
     routes (1 to 12, in the order asked, no repeats), the file names (Q1).
  2. gather(): one lorry for the whole file (Q3: the first route's busiest Approved lorry when none is asked); section A
     from the STORED limit checks only — the picked lorry's, numbered A to B, the other lorries "the same" or listed
     (Q7), a diversion's limits apart; the closures said "not held" in words when none are held (Q8); section B the
     stored community places within the Routes page's distances, schools / hospitals / health NAMED and the rest counted
     (Q9); C the route collision evidence itself; D its cycle and left-turn figures; E the stored busy-hour times (Q11);
     F dated diversions only (Q12), a period with no way round said.
  3. A team login reads its own team's routes only (another team's = no such route).
  4. The PDF: the first page (routes side by side, the page list), each ticked section and only those, route by route
     (Q6), C as the evidence's own pages (its cycle block and assessor page left to D and the analysis's own page), the
     page for the assessor pointing at the sections, "not in this file" for an unticked one; no rate, no score, no
     "movements", no collision's hour.
  5. The XLSX: a sheet per ticked section only, the route in the first column, C the evidence workbook merged.
  6. export.build_collision_evidence_pdf: unchanged with no canvas (bytes, its own assessor page); into a canvas it returns
     the next page number and leaves out what it is told to (Q10, Q13).
  7. The endpoints: staff only (401), an unknown lorry 422, no route 404, another team's 404, one at a time (a second
     press answered busy, 503 in words), named and never cached; the old evidence addresses still there (Q13).
  8. Source level: stored data only (nothing fetched: no refresh / fetch / urlopen in the two modules), the build inside
     heavy_reads.solo("route-analysis"); the Routes page's menu replaces the two evidence buttons in both places, its
     sections the server's, the ticks remembered in try / catch, the 12 cap; the guides.

WHAT THIS DOES NOT PROVE
------------------------
  * Mapbox is never called (portable.offline): the maps are drawn on a grey ground here. The pictures were looked at
    by eye on a local copy (notes/session-1108-route-analysis.md).
  * The busy-hour times are given to hour_times.times_for() here, not stored from HERE.
  * Nothing renders in a browser; Postgres is not used.
"""
import io
import json
import os
import re
import sys
import tempfile
import threading
import types
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
ROOT = os.path.dirname(BACKEND)
sys.path.insert(0, BACKEND)

_fp = types.ModuleType("flexpolyline")
_fp.decode = lambda s: []
_fp.encode = lambda pts: ""
sys.modules.setdefault("flexpolyline", _fp)


class _HTTPException(Exception):
    def __init__(self, status_code, detail=None, headers=None):
        super().__init__(detail)
        self.status_code, self.detail, self.headers = status_code, detail, headers


class _App:
    def __init__(self, *a, **k):
        pass

    def _deco(self, *a, **k):
        return lambda f: f
    get = post = put = delete = patch = _deco

    def add_middleware(self, *a, **k):
        pass

    def mount(self, *a, **k):
        pass


def _Query(default=None, **k):
    return default


class _Request:
    def __init__(self, headers=None, cookies=None):
        self.headers = {k.lower(): v for k, v in (headers or {}).items()}
        self.cookies = dict(cookies or {})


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

TMP = tempfile.mkdtemp(prefix="wayscope_route_analysis_")
from portable import remove_scratch_db, offline, pdf_text   # noqa: E402
os.environ.pop("DATABASE_URL", None)
os.environ.pop("TENANT_ID", None)
for _v in ("IPT1_CODE", "IPT2_CODE", "IPT3_CODE", "IPT4_CODE", "IPT5_CODE", "IPT6_CODE",
           "PLANNER_CODE", "ADMIN_CODE", "ADMIN_TOKEN", "MAP_PASSWORD"):
    os.environ.pop(_v, None)
os.environ["ALLOW_DEMO_CODES"] = "1"

import db  # noqa: E402
db._SQLITE_PATH = os.path.join(TMP, "scratch.db")
import conversions  # noqa: E402
import config  # noqa: E402
import taxonomy  # noqa: E402
import network  # noqa: E402
import collisions as cl  # noqa: E402
import export  # noqa: E402
import hour_times  # noqa: E402
import heavy_reads  # noqa: E402
import main  # noqa: E402
import access  # noqa: E402
import route_analysis_doc as RA  # noqa: E402
import route_analysis_render as RR  # noqa: E402
offline(export)

PASS = 0
FAIL = []


def ok(label, cond, extra=""):
    global PASS
    if cond:
        PASS += 1
    else:
        FAIL.append(f"{label} {extra}".strip())


def read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read().replace("\r\n", "\n")


def raises(fn):
    try:
        fn()
    except Exception as e:      # noqa: BLE001
        return e
    return None


def text(pdf):
    return " ".join(pdf_text(pdf, "").split())


# --------------------------------------------------------------------------- #
#  The scheme: two sites, R1 (team 1) A to B with an alternative, R2 (team 2) #
# --------------------------------------------------------------------------- #
remove_scratch_db(db, TMP)
db.init_db(); db.init_network_db(); db.init_taxonomy_db(); db.init_zones_db()
db.init_gates_db(); db.init_weeks_db(); db.init_lookahead_db(); db.init_config_db()
db.init_costing_db(); db.init_tenant()
taxonomy.seed_taxonomy()
config.seed_from_file(conversions)
config.invalidate()
T = db.current_tenant()
LAT0 = 52.60
DLAT = 1 / 110574.0
DLON = 1 / (111320.0 * 0.6074)
ROUTE = [[-0.95, LAT0], [-0.925, LAT0], [-0.90, LAT0]]
ALT = [[-0.95, LAT0 + 553 * DLAT], [-0.90, LAT0 + 553 * DLAT]]
BENT = [[-0.95, LAT0], [-0.925, LAT0 + 2000 * DLAT], [-0.90, LAT0]]
PROF = network.DEFAULT_PROFILE
OTHER = next(k for k in (conversions.load_factors().get("vehicles") or {}) if k != PROF)


def P(lon_m, lat_m, lon0=-0.925):
    return round(lon0 + lon_m * DLON, 6), round(LAT0 + lat_m * DLAT, 6)


for lid, name, lon in (("LA", "Quarry A", -0.95), ("LB", "Site B", -0.90)):
    db.execute("INSERT INTO locations (tenant_id, id, name, role, lat, lon) VALUES (?, ?, ?, ?, ?, ?)",
               (T, lid, name, "destination", LAT0, lon))
db.execute("INSERT INTO routes (tenant_id, id, origin_id, dest_id, ipt) VALUES (?, ?, ?, ?, ?)", (T, "R1", "LA", "LB", "IPT1"))
db.execute("INSERT INTO routes (tenant_id, id, origin_id, dest_id, ipt) VALUES (?, ?, ?, ?, ?)", (T, "R2", "LB", "LA", "IPT2"))
for rid, line in (("R1", ROUTE), ("R2", list(reversed(ROUTE)))):
    for prof in (PROF, OTHER):
        network._upsert_geom(rid, prof, json.dumps(line), 3.4, 0.1, None, leg="loaded", alt_index=0)
        network._upsert_geom(rid, prof, json.dumps(list(reversed(line))), 3.4, 0.1, None, leg="return", alt_index=0)
network._upsert_geom("R1", PROF, json.dumps(ALT), 3.6, 0.1, None, leg="loaded", alt_index=1)
# the plan: R1's busiest Approved lorry is OTHER (two lines), PROF one line
for fid, rid, mi, veh in (("F1", "R1", 10, OTHER), ("F2", "R1", 11, OTHER), ("F3", "R1", 11, PROF), ("F4", "R2", 11, PROF)):
    db.execute("INSERT INTO forecasts (tenant_id, id, route_id, month_index, discipline, section_id, quantity, unit, "
               "material_type, vehicle_type, status, ipt) VALUES (?, ?, ?, ?, '', ?, ?, 't', ?, ?, 'Approved', 'IPT1')",
               (T, fid, rid, mi, fid, 2900.0, "General / imported", veh))
# section A: R1's stored limit check — a weight limit below both lorries (out and back), a height limit above PROF only,
# and one on the stored alternative (a diversion's)
HITS = []
for prof in (PROF, OTHER):
    for leg in ("loaded", "return"):
        HITS.append({"vehicle_profile": prof, "leg": leg, "source": "osm", "ext_id": "w1", "kind": "maxweight", "limit": 7.5, "vehicle_value": 44,
                     "unit": "t", "headline": "Weight limit 7.5 t", "name": "Station Road", "ref": None,
                     "exceptions": "Except for access", "point": False, "verdict": "exceeds", "anchor": list(P(-600, 0)),
                     "alt_index": 0})
HITS.append({"vehicle_profile": PROF, "leg": "loaded", "source": "osm", "ext_id": "h1", "kind": "maxheight", "limit": 4.4, "vehicle_value": 4.0,
             "unit": "m", "headline": "Height limit 4.4 m", "name": "Mill Lane", "ref": None, "exceptions": None,
             "point": True, "verdict": "within", "anchor": list(P(800, 12)), "alt_index": 0})
HITS.append({"vehicle_profile": PROF, "leg": "loaded", "source": "osm", "ext_id": "w9", "kind": "maxweight", "limit": 18, "vehicle_value": 44,
             "unit": "t", "headline": "Weight limit 18 t", "name": "Gartree Road", "ref": None, "exceptions": None,
             "point": False, "verdict": "exceeds", "anchor": list(P(0, 553)), "alt_index": 1})
db.execute("UPDATE routes SET limits_hits = ?, limits_checked_at = ?, limits_status = 'ok' WHERE tenant_id = ? AND id = ?",
           (json.dumps(HITS), "2026-11-02T10:00:00Z", T, "R1"))
# section B: a school and a health centre within 250 m, a bus stop within 100 m, a school 400 m away (out)
for fid, kind, name, ll in (("gias:1", "schools", "Test Primary", P(10, 100)), ("osm:2", "health", "Brook Surgery", P(900, -60)),
                            ("naptan:3", "bus_stops", "Mill Lane stop", P(300, 40)), ("gias:4", "schools", "Far School", P(0, -400))):
    db.execute("INSERT INTO community_features (tenant_id, feature_id, kind, source, source_ref, name, detail, geometry_json, "
               "dist_m, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
               (T, fid, kind, fid.split(":")[0], fid.split(":")[1], name, None,
                json.dumps({"type": "Point", "coordinates": list(ll)}), 0.0, "2026-11-01"))
db.execute("INSERT INTO community_meta (tenant_id, meta_id, state, fetched_at, detail_json) VALUES (?, ?, ?, ?, ?)",
           (T, __import__("community").META_ID, "done", "2026-11-01T09:00:00Z",
            json.dumps({"sources": {"gias": {"fetched_at": "2026-11-01"}, "osm": {"fetched_at": "2026-11-01"}}})))
# section C: the collision history fetched (DfT's files stubbed; three collisions on R1, one near it, one far)
C_HEAD = ("collision_index,collision_year,collision_ref_no,location_easting_osgr,location_northing_osgr,longitude,latitude,"
          "police_force,collision_severity,number_of_vehicles,number_of_casualties,date,day_of_week,time,"
          "local_authority_highway_current,first_road_class,first_road_number,road_type,speed_limit,junction_detail,"
          "second_road_class,second_road_number,light_conditions")
V_HEAD = "collision_index,collision_year,collision_ref_no,vehicle_reference,vehicle_type"
K_HEAD = ("collision_index,collision_year,collision_ref_no,vehicle_reference,casualty_reference,casualty_class,"
          "casualty_severity,casualty_type,escooter_flag")


def _files(table, y):
    if y != 2025:
        return {"collision": C_HEAD, "vehicle": V_HEAD, "casualty": K_HEAD}[table] + "\n"
    if table == "collision":
        pts = {"C1": (*P(0, 10), 2, "14/03/2025", "08:15"), "C2": (*P(30, 15), 3, "02/04/2025", "17:40"),
               "C3": (*P(-1000, 200), 1, "20/06/2025", "16:00"), "C8": (*P(1000, -5), 2, "30/12/2025", "23:05"),
               "C5": (-0.5, 52.0, 2, "01/07/2025", "08:15")}
        return "\n".join([C_HEAD] + [f"2025{k},2025,{k},0,0,{lon},{lat},33,{sev},2,1,{d},3,{t},E10000018,3,6,6,30,3,-1,0,1"
                                      for k, (lon, lat, sev, d, t) in pts.items()]) + "\n"
    if table == "vehicle":
        return "\n".join([V_HEAD, "2025C1,2025,C1,1,21", "2025C2,2025,C2,1,9"]) + "\n"
    return "\n".join([K_HEAD, "2025C1,2025,C1,1,1,3,2,0,0", "2025C2,2025,C2,1,1,1,3,1,0"]) + "\n"


def _dl(url, dest):
    m = re.search(r"-(collision|vehicle|casualty)-(\d{4})\.csv$", url.rsplit("/", 1)[-1])
    t = _files(m.group(1), int(m.group(2)))
    with open(dest, "w", encoding="utf-8", newline="") as f:
        f.write(t)
    return url, len(t)


_cst = cl.refresh(fetchers={"download": _dl}, today=date(2026, 10, 16))
ok("0: the fixture's collision history fetched (stubbed)", _cst["state"] == "done", str(_cst)[:300])
# section E: busy-hour times as stored (given here; see the docstring)
_HRS = {h: 0.40 + (0.08 if h in ("08:00", "17:00") else 0) for h in hour_times.HOURS}
hour_times.times_for = lambda rid: ({PROF: {"loaded": {0: dict(_HRS), 1: {h: v + 0.05 for h, v in _HRS.items()}},
                                            "return": {0: dict(_HRS), 1: dict(_HRS)}}} if rid == "R1" else {})

# --------------------------------------------------------------------------- #
#  1. The asks                                                                 #
# --------------------------------------------------------------------------- #
ok("1: the sections in the file's order, A to F then the assessor's page (Q6)",
   RA.SECTION_KEYS == ["limits", "community", "collisions", "cycle", "hours", "diversions", "assessor"]
   and [RA.LETTER[k] for k in RA.SECTION_KEYS] == ["A", "B", "C", "D", "E", "F", None])
ok("1: blank sections = all; asked ones come back in the file's order", RA.parse_sections(None) == RA.SECTION_KEYS
   and RA.parse_sections("hours,limits") == ["limits", "hours"])
_e = raises(lambda: RA.parse_sections("limits,weather"))
ok("1: an unknown section is refused in words", isinstance(_e, RA.AskError) and "Pick the sections" in str(_e))
_e = raises(lambda: RA.gather(["R1"], sections="assessor"))
ok("1: only the assessor's page is refused: a section first", isinstance(_e, RA.AskError) and "at least one section" in str(_e))
ok("1: routes in the order asked, no repeats", RA.parse_routes("R2, R1,R2") == ["R2", "R1"])
_e = raises(lambda: RA.parse_routes(""))
ok("1: no route refused in words", isinstance(_e, RA.AskError) and "at least one route" in str(_e))
_e = raises(lambda: RA.parse_routes(",".join(f"R{i}" for i in range(13))))
ok("1: 13 routes refused: up to 12 (Q2)", RA.MAX_ROUTES == 12 and isinstance(_e, RA.AskError) and "up to 12" in str(_e))
ok("1: the file names (Q1)", RA.file_name({"routes": [{"id": "R001"}]}) == "route-analysis-R001.pdf"
   and RA.file_name({"routes": [{"id": "R1"}, {"id": "R2"}, {"id": "R3"}]}, "xlsx") == "route-analysis-3-routes.xlsx")

# --------------------------------------------------------------------------- #
#  2. gather()                                                                 #
# --------------------------------------------------------------------------- #
ok("2: no lorry asked: the first route's busiest Approved lorry (Q3)", RA.default_lorry("R1") == OTHER
   and RA.default_lorry("R2") == PROF)
D = RA.gather(["R1"], lorry=PROF, now=date(2026, 11, 9))
R = D["routes"][0]
ok("2: one lorry for the whole file, its name", D["lorry"] == PROF and D["lorry_text"] == conversions.vehicle_label(
    conversions.load_factors(), PROF) and R["vehicle"] == PROF)
L = R["limits"]
ok("2 A: the stored check, its date, the picked lorry's limits on the route numbered A to B",
   L["checked"] == "2 Nov 2026" and [g["no"] for g in L["items"]] == [1, 2]
   and [g["road"] for g in L["items"]] == ["Station Road", "Mill Lane"], str([(g.get("no"), g["road"]) for g in L["items"]]))
_w, _h = L["items"]
ok("2 A: below this lorry, out and back, 'except for access' kept; above it, a point beside the route said as such",
   _w["verdict_words"] == "Below this lorry" and _w["legs_words"] == "out and back" and _w["exceptions"] == "Except for access"
   and _h["verdict_words"] == "Above this lorry" and _h["legs_words"] == "out" and _h["where"] and "from the route" in _h["where"])
ok("2 A: a limit on a stored alternative is a diversion's, apart", [g["road"] for g in L["diversion_items"]] == ["Gartree Road"])
ok("2 A: the other lorry differs (it has no height limit stored) and is listed (Q7)",
   L["others"]["n"] == 1 and L["others"]["different"] == [OTHER] and not L["others"]["same"])
ok("2 A: no closures held: said in words, never fetched for the file (Q8)", R["closures"]["held"] is False and R["closures"]["why"])
C = R["community"]
ok("2 B: within the Routes page's distances: the school and the health centre named, the bus stop counted, the far school out",
   [p["name"] for p in C["named"]] == ["Test Primary", "Brook Surgery"] and [p["name"] for p in C["others"]] == ["Mill Lane stop"]
   and C["counts"]["schools"] == 1 and C["counts"]["health"] == 1 and C["counts"]["bus_stops"] == 1 and C["fetched"] == "1 Nov 2026",
   str((C["named"], C["others"], C["counts"])))
ok("2 B: named A to B, numbered; their distance from the route in metres",
   [p["no"] for p in C["named"]] == [1, 2] and 80 <= C["named"][0]["m"] <= 120)
ok("2 C: the route collision evidence itself, fetched", R["evidence"]["route_id"] == "R1" and R["evidence"]["fetched"]
   and R["evidence"]["headline"][0]["on"] == 3, str(R["evidence"].get("headline", [{}])[0]))
ok("2 D: the cycle and left-turn figures from the evidence's own pass", R["cycle"]["turn_min"] == cl.TURN_MIN_DEG
   and R["cycle"]["columns"] == R["evidence"]["headline"])
E = R["hours"]
ok("2 E: the stored peak-hour times per option, at 08:00 and 12:00 (Q11)",
   E["worked_out"] and [r_["alt"] for r_ in E["rows"]] == [0, 1] and E["rows"][0]["at"]["08:00"] is not None
   and E["rows"][0]["at"]["08:00"] > E["rows"][0]["at"]["12:00"], str(E["rows"]))
ok("2 (B-F7): out_m / back_m are the stored leg distances (3.4 km each), as the screens show; the line's own length only "
   "where none is stored", R["out_m"] == 3400.0 and R["back_m"] == 3400.0, (R["out_m"], R["back_m"]))
ok("2 F: no diversion planned: an empty list, nothing invented", R["diversions"]["items"] == [] and R["diversions"]["no_way"] == [])
_base = {"loaded": ROUTE, "return": list(reversed(ROUTE)),
         "diversions": [{"kind": "busy", "when": "Weekdays 16:00–19:00", "loaded": ALT, "return": ALT},
                        {"kind": "zone", "when": "Sat 19 Dec 2027 – Sun 3 Jan 2028", "because": ["Christmas trading"],
                         "loaded": BENT, "return": list(reversed(ROUTE)), "loaded_words": "by Gartree Road"}]}
_F = RA._diversions("R1", _base, cl.index_from_db())
ok("2 F: a dated diversion is listed, the peak-hour road is not (it is E's, Q12); further by its length",
   len(_F["items"]) == 1 and _F["items"][0]["because"] == ["Christmas trading"] and _F["items"][0]["out_diverted"]
   and not _F["items"][0]["back_diverted"] and _F["items"][0]["out_more_m"] is not None and _F["items"][0]["out_more_m"] > 0)
ok("2: the first page's row: out / back, limits below '1 out · 1 back', closures not held, schools · health '1 · 1'",
   R["summary"]["limits_below"] == "1 out · 1 back" and R["summary"]["closures"] == "not held"
   and R["summary"]["schools_health"] == "1 · 1" and R["summary"]["out_back"], str(R["summary"]))
D2 = RA.gather(["R2", "R1"], sections="limits,community", now=date(2026, 11, 9))
ok("2: several routes in the order asked; an unticked section is not gathered",
   [x["id"] for x in D2["routes"]] == ["R2", "R1"] and "evidence" not in D2["routes"][0] and "hours" not in D2["routes"][0]
   and D2["lorry"] == PROF)

# --------------------------------------------------------------------------- #
#  3. A team login                                                             #
# --------------------------------------------------------------------------- #
_team1 = {"role": "ipt", "label": "North Team", "ipt": "IPT1"}
_e = raises(lambda: RA.gather(["R2"], acc=_team1))
ok("3: a team login asking for another team's route: no such route", isinstance(_e, RA.AnalysisError))
ok("3: ...its own team's route: gathered", RA.gather(["R1"], acc=_team1, sections="limits")["routes"][0]["id"] == "R1")
_e = raises(lambda: RA.gather(["NOPE"]))
ok("3: no such route: AnalysisError", isinstance(_e, RA.AnalysisError))

# --------------------------------------------------------------------------- #
#  4. The PDF                                                                  #
# --------------------------------------------------------------------------- #
PDF = RR.build_pdf(D)
ok("4: a PDF, its page count kept (first, A, B, C's pages, D, E, the assessor's; F said there)",
   PDF[:5] == b"%PDF-" and D["pages"] >= 8, str(D.get("pages")))
TX = text(PDF)
if TX:
    ok("4: the first page: the title, the lorry, what the file is and is not, the page list",
       "Route analysis" in TX and "In this file" in TX and "not the assessment" in TX
       and "The route at a glance" in TX and "nothing was fetched for this file" in TX, TX[:600])
    ok("4: every ticked section's heading", all(h in TX for h in ("Restrictions and lorry limits", "Community places",
       "C · Collisions", "Cycle routes and left-hand turns", "Peak-hour times", "For the route risk assessment")), TX[:2000])
    ok("4 A: the limits by name and the lorry's position against them", "Station Road" in TX and "Below this lorry" in TX
       and "Above this lorry" in TX and "Except for access" in TX.replace("except for access", "Except for access"))
    ok("4 A: the closures not held, in words; the other lorry's limits differ", "No road closures are set up" in TX
       or "No planned road closures are held" in TX)
    ok("4 B: the named places, the counts, when fetched", "Test Primary" in TX and "Brook Surgery" in TX
       and "As fetched 1 Nov 2026" in TX)
    ok("4 C: the evidence's own pages, its assessor page left to the analysis", "This route and its alternatives" in TX
       and len(re.findall(r"For the route risk assessment\s+\(CLOCS Standard v5, 5\.1a\)", TX)) <= 1
       and "For the CLOCS route risk assessment" not in TX)   # NARROWED 12 Nov 2026 (B-X2): the box title may be two lines
    ok("4 E: the peak-hour table", "Round trip by the hour it sets off" in TX and "08:00" in TX)
    # 11 Nov 2026 (CLOCS card B-F7): the header's length is the stored (routed) distance, as on the Routes screen and the
    # Route sheet (3.4 km stored for R1's legs = 2.1 mi); section C's page head says "Made", as every other page does
    ok("4 (B-F7): the route's length in the header is the stored distance: 2.1 mi out and back (3.4 km), not the drawn line's",
       "2.1 mi out, 2.1 mi back" in TX or "2.1 km out" not in TX and "3.4 km out, 3.4 km back" in TX, TX[:900])
    ok("4 (B-F7): section C's page head says 'Made', no page says 'Issued'", "Issued" not in TX and "Made 9 Nov 2026" in TX)
    ok("4: the assessor's page points at the sections, F 'not in this file' when unticked does not arise here",
       "Evidence: C · Collisions" in TX and "Evidence: A · Restrictions and lorry limits" in TX)
    ok("4: no collision's hour on any page (the hours' chart counts only)", not re.search(r"\b(08:15|17:40|23:05)\b", TX))
    # the analysis's own pages (C is the route collision evidence as it was, its words unchanged)
    _own_t = text(RR.build_pdf(RA.gather(["R1"], lorry=PROF, sections="limits,community,cycle,hours,diversions,assessor",
                                         now=date(2026, 11, 9))))
    ok("4: no verdict, rate or 'movements' word on the analysis's own pages",
       _own_t and not re.search(r"high[- ]risk|safest|risk score|\brating\b|per million|movements", _own_t, re.I)
       and not re.search(r"high[- ]risk|safest|risk score", TX, re.I), str(re.findall(r"high[- ]risk|safest|movements", _own_t, re.I)))
    _P2 = RR.build_pdf(RA.gather(["R2", "R1"], sections="limits,assessor", now=date(2026, 11, 9)))
    _t2 = text(_P2)
    ok("4: two routes: route by route (R2 then R1), only the ticked sections, the others said 'section not in this file'",
       "The routes side by side" in _t2 and _t2.index("R2 ·") < _t2.rindex("R1 ·") and "Community places" not in _t2.split("Not in this file")[0][-400:]
       and "Peak-hour times: section not in this file" in _t2 and "Round trip by the hour" not in _t2, _t2[:800])
else:
    ok("4: pdftotext missing: the PDF is at least as long as a page per section", len(PDF) > 20000)
_Dd = RA.gather(["R1"], sections="cycle,hours,collisions", now=date(2026, 11, 9))
_Dd["routes"][0]["diversions"] = {"items": [], "no_way": [{"when": "Mar 2027", "because": ["Bridge works"], "kept": False}]}
ok("4 F: no diversion: one line for the assessor's page, a period with no way round said",
   RR.diversions_line(_Dd["routes"][0]["diversions"]).startswith("No diversion is planned")
   and "No way round yet in Mar 2027 (Bridge works)" in RR.diversions_line(_Dd["routes"][0]["diversions"]))

# --------------------------------------------------------------------------- #
#  5. The XLSX                                                                 #
# --------------------------------------------------------------------------- #
import openpyxl  # noqa: E402
WB = openpyxl.load_workbook(io.BytesIO(RR.build_xlsx(D)))
_names = WB.sheetnames
# REVERSED 16 Nov 2026 (step 1c, John: "Yes, as recommended"): the Summary sheet is first, the contents second
ok("5: a sheet per section, the Summary first, the contents second and About last", _names[0] == "Summary"
   and _names[1] == "Contents" and _names[-1] == "About"
   and {"Routes side by side", "A Limits", "A Closures and zones", "B Community places", "D Cycle and left-hand turns",
        "E Peak-hour times", "F Diversions"} <= set(_names) and any(n.startswith("C ") for n in _names), str(_names))
ok("5: C is the evidence workbook merged, its cycle sheet left to D when D is ticked",
   "C Collisions" in _names and not any(n.startswith("C Cycle") for n in _names), str(_names))
ok("5: every section sheet has the route first", all(WB[n].cell(row=1, column=1).value == "Route"
                                                      for n in _names if n[:2] in ("A ", "B ", "C ", "D ", "E ", "F ")))
_b = [[c.value for c in r] for r in WB["B Community places"].iter_rows(min_row=2)]
ok("5: B lists every place, named and counted", sorted(r[3] for r in _b) == ["Brook Surgery", "Mill Lane stop", "Test Primary"])
_W2 = openpyxl.load_workbook(io.BytesIO(RR.build_xlsx(D2)))
ok("5: unticked sections get no sheet", not any(n[:2] in ("C ", "D ", "E ", "F ") for n in _W2.sheetnames), str(_W2.sheetnames))
_c = [[c.value for c in r] for r in WB["C Collisions"].iter_rows()]
ok("5: the merged collisions sheet never carries an hour or a day column",
   not any(re.search(r"\b(hour|time|day)\b", str(h or ""), re.I) for h in _c[0]), str(_c[0]))

# --------------------------------------------------------------------------- #
#  6. The evidence PDF's own builder                                          #
# --------------------------------------------------------------------------- #
EV = cl.evidence("R1", now=date(2026, 11, 9))
_own = export.build_collision_evidence_pdf(dict(EV))
ok("6: with no canvas: the evidence PDF as before (bytes, its own assessor page)", _own[:5] == b"%PDF-"
   and (not TX or "For the route risk assessment" in text(_own)))
from reportlab.pdfgen import canvas as _rc  # noqa: E402
from reportlab.lib.pagesizes import A4  # noqa: E402
_buf = io.BytesIO()
_cv = _rc.Canvas(_buf, pagesize=A4)
_n = export.build_collision_evidence_pdf(dict(EV), canvas=_cv, page_start=5, skip={"assessor", "cycle", "cycle_by_hour"})
_cv.save()
ok("6: into a canvas: the next page number back, nothing saved by it", isinstance(_n, int) and _n > 5)
if TX:
    _t6 = text(_buf.getvalue())
    _t6r = " ".join(pdf_text(_buf.getvalue(), "", raw=True).split())   # the order drawn: the box's two title lines stay together
    # NARROWED 12 Nov 2026 (B-X2, batch 4 CI): read with -raw, and the assessor page's own sentence must be absent too.
    # Under poppler's -layout (CI) a table row level with the two-line box title ran between its lines.
    # NARROWED 10 Nov 2026 (F12): section C's box says "(CLOCS Standard v5, 5.1a)"
    ok("6: ...its assessor page and cycle block left out when told", re.search(r"For the route risk assessment(?!\s+\(CLOCS)", _t6r) is None
       and "Questions drawn from CLOCS Standard v5 clauses" not in _t6r
       and "Cycle routes and left-hand turns" not in _t6 and "Page 5" in _t6, _t6[-400:])

# --------------------------------------------------------------------------- #
#  7. The endpoints                                                            #
# --------------------------------------------------------------------------- #
access.current = lambda: None
_e = raises(lambda: main.route_analysis_pdf(routes="R1", request=_Request()))
ok("7: no credential: 401", getattr(_e, "status_code", None) == 401)
_e = raises(lambda: main.route_analysis_xlsx(routes="R1", request=_Request()))
ok("7: ...the XLSX too", getattr(_e, "status_code", None) == 401)
access.current = lambda: {"role": "planner", "label": "Planner"}
main._staff_request = lambda request=None: True
_r = main.route_analysis_pdf(routes="R1", lorry=PROF, sections="limits,assessor", request=_Request())
ok("7: a planner: the PDF, named, never cached", _r.body[:5] == b"%PDF-" and _r.media_type == "application/pdf"
   and 'filename="route-analysis-R1.pdf"' in _r.headers["Content-Disposition"] and _r.headers["Cache-Control"] == "no-store")
_rx = main.route_analysis_xlsx(routes="R1,R2", request=_Request())
ok("7: the XLSX, two routes", _rx.body[:2] == b"PK" and 'filename="route-analysis-2-routes.xlsx"' in _rx.headers["Content-Disposition"])
_e = raises(lambda: main.route_analysis_pdf(routes="R1", lorry="Hovercraft", request=_Request()))
ok("7: an unknown lorry: 422 in words", getattr(_e, "status_code", None) == 422 and "lorry" in str(_e.detail))
_e = raises(lambda: main.route_analysis_pdf(routes="NOPE", request=_Request()))
ok("7: no such route: 404", getattr(_e, "status_code", None) == 404)
_e = raises(lambda: main.route_analysis_pdf(routes="R1", sections="weather", request=_Request()))
ok("7: an unknown section: 422", getattr(_e, "status_code", None) == 422)
access.current = lambda: _team1
_e = raises(lambda: main.route_analysis_pdf(routes="R2", request=_Request()))
ok("7: a team login asking for another team's route: 404", getattr(_e, "status_code", None) == 404)
access.current = lambda: {"role": "planner", "label": "Planner"}
_hold, _go = threading.Event(), threading.Event()


def _holder():
    with heavy_reads.solo("route-analysis"):
        _hold.set()
        _go.wait(10)


heavy_reads.SOLO_WAIT_S = 0.2
_th = threading.Thread(target=_holder)
_th.start()
_hold.wait(5)
_e = raises(lambda: main.route_analysis_pdf(routes="R1", sections="limits", request=_Request()))
_go.set()
_th.join(5)
ok("7: one at a time: a second press while one is being made is busy, 503 in words",
   getattr(_e, "status_code", None) == 503 and "Another route analysis is being made" in str(getattr(_e, "detail", "")))

# --------------------------------------------------------------------------- #
#  7b. Kept until the next write (11 Nov 2026, CLOCS card B-F1)                #
# --------------------------------------------------------------------------- #
import read_cache  # noqa: E402
import basemap  # noqa: E402
heavy_reads.SOLO_WAIT_S = 5
read_cache.clear()
_real_fetch = basemap.fetch
basemap.fetch = lambda *a, **k: None     # as with no Mapbox key: no picture, and no miss counted
access.current = lambda: {"role": "planner", "label": "Planner"}


def _ra(sections="limits,diversions", routes="R1", lorry=PROF):
    b0 = read_cache.STATS["builds"]
    r = main.route_analysis_pdf(routes=routes, lorry=lorry, sections=sections, request=_Request())
    return r, read_cache.STATS["builds"] - b0


_a, _na = _ra()
_b, _nb = _ra()
ok("7b: the same file twice: made once, the second press served the kept file (the same bytes)",
   _na == 1 and _nb == 0 and _a.body == _b.body and _b.headers["Cache-Control"] == "no-store"
   and 'filename="route-analysis-R1.pdf"' in _b.headers["Content-Disposition"], (_na, _nb))
_c, _nc = _ra(routes=" R1 , R1")
ok("7b: the same routes written another way (spaces, twice): the same kept file", _nc == 0 and _c.body == _a.body, _nc)
_d, _nd = _ra(sections="limits")
ok("7b: other ticks: a file of its own", _nd == 1, _nd)
_e7, _ne = _ra(lorry=None)
ok("7b: another lorry choice: a file of its own", _ne == 1, _ne)
_xa = main.route_analysis_xlsx(routes="R1", sections="limits,diversions", request=_Request())
_b0 = read_cache.STATS["builds"]
_xb = main.route_analysis_xlsx(routes="R1", sections="limits,diversions", request=_Request())
ok("7b: the XLSX kept too, apart from the PDF", _xb.body == _xa.body and read_cache.STATS["builds"] == _b0
   and _xb.body[:2] == b"PK")
db.bump_data_version()
_f7, _nf = _ra()
ok("7b: after a write: made again", _nf == 1, _nf)
access.current = lambda: _team1
_g, _ng = _ra()
ok("7b: a team login never gets the planner's kept file: made for the team", _ng == 1, _ng)
access.current = lambda: {"role": "planner", "label": "Planner"}
_old_stamp = RA.held_stamp
RA.held_stamp = lambda: "nh_closures:another-fetch"
_h, _nh = _ra()
ok("7b: the closures feed taken in again (no data version moves): made again", _nh == 1, _nh)
_h2, _nh2 = _ra(sections="diversions")
_h3, _nh3 = _ra(sections="diversions")
RA.held_stamp = _old_stamp
ok("7b: ...the stamp is only read when section A (limits) is ticked", _nh3 == 0, (_nh2, _nh3))
import route_analysis_render as _rar  # noqa: E402
_real_build = _rar.build_pdf


def _missing_map(D):
    basemap.MISSES[0] += 1
    return _real_build(D)


_rar.build_pdf = _missing_map
_i1, _ni1 = _ra(sections="limits,community")
_rar.build_pdf = _real_build
_i2, _ni2 = _ra(sections="limits,community")
ok("7b: a file whose map picture was missed is served, never kept (the next press makes it again)",
   _ni1 == 1 and _ni2 == 1, (_ni1, _ni2))
_cap = main.ANALYSIS_KEEP_MAX
main.ANALYSIS_KEEP_MAX = 100
_j1, _nj1 = _ra(sections="limits,hours")
_j2, _nj2 = _ra(sections="limits,hours")
main.ANALYSIS_KEEP_MAX = _cap
ok("7b: a file over ANALYSIS_KEEP_MAX is served, not kept", _nj1 == 1 and _nj2 == 1 and _cap == 6 * 1024 * 1024,
   (_nj1, _nj2, _cap))
_e = raises(lambda: main.route_analysis_pdf(routes="NOPE", request=_Request()))
_e2 = raises(lambda: main.route_analysis_pdf(routes="NOPE", request=_Request()))
ok("7b: a refusal is never kept (404 both times)", getattr(_e, "status_code", None) == 404
   and getattr(_e2, "status_code", None) == 404)
_e = raises(lambda: main.route_analysis_pdf(routes="", request=_Request()))
ok("7b: no route: 422 before anything is made", getattr(_e, "status_code", None) == 422 and "route" in str(_e.detail))
ok("7b: the file name from the parsed ids, as before", RA.file_name_for(["R1"], "xlsx") == "route-analysis-R1.xlsx"
   and RA.file_name_for(["R1", "R2"]) == "route-analysis-2-routes.pdf"
   and RA.file_name({"routes": [{"id": "R1"}, {"id": "R2"}]}, "xlsx") == "route-analysis-2-routes.xlsx")
_st = RA.held_stamp()
ok("7b: held_stamp: a string that repeats while the feed does not change", isinstance(_st, str) and _st == RA.held_stamp(), _st)
basemap.fetch = _real_fetch

_src_main = read("backend/main.py")
_f = _src_main.split("def _route_analysis(")[1].split("\n@app.")[0]
ok("7: staff checked first; built inside heavy_reads.solo('route-analysis')",
   _f.index("if not _staff_request(request):") < _f.index('heavy_reads.solo("route-analysis"'))
ok("7b: kept through _staff_bytes (per role and team, per day, until the next write), only when no map was missed",
   '_staff_bytes("routes/analysis", params, build, acc,' in _f and "basemap.MISSES[0] == misses" in _f
   and _f.index("def build():") < _f.index('heavy_reads.solo("route-analysis"') < _f.index("_staff_bytes(")
   and '"held": route_analysis_doc.held_stamp() if "limits" in secs else None' in _f)
ok("7: the old evidence addresses still answer (Q13)", '@app.get("/api/routes/{route_id}/collision-evidence.pdf")' in _src_main
   and '@app.get("/api/routes/{route_id}/collision-evidence.xlsx")' in _src_main
   and '@app.get("/api/routes/analysis.pdf")' in _src_main and '@app.get("/api/routes/analysis.xlsx")' in _src_main)

# --------------------------------------------------------------------------- #
#  8. Source level                                                             #
# --------------------------------------------------------------------------- #
_doc, _ren = read("backend/route_analysis_doc.py"), read("backend/route_analysis_render.py")
ok("8: stored data only: nothing fetched for the file", not re.search(
   r"\.refresh\(|start_refresh|fetch_all|check_all\(|urlopen|requests\.|httpx|route_with_haul|bake_", _doc + _ren))
ok("8: no 'movements' in the new modules' words; no collision hour printed",
   "movement" not in (_doc + _ren).lower().replace("# ", "").split('"""')[0] or not re.search(r'"[^"\n]*movements[^"\n]*"', _doc + _ren))
APP = read("frontend/index.html")
_m = APP.split("function RouteAnalysisMenu(")[1].split("\nfunction ")[0]
ok("8: app: the Route analysis menu in the Routes header and the full-screen column, the evidence buttons gone",
   "<RouteAnalysisMenu routes={status || []} picked={selected} vehicles={vehicles} />" in APP
   and "<RouteAnalysisMenu routes={routes} picked={r.id} vehicles={vehicles} />" in APP
   and "CollisionEvidenceButton" not in APP and "Collision evidence (PDF)" not in APP)
_secs = re.findall(r'\["(\w+)", "[A-F]?", "', APP.split("const RA_SECTIONS = ")[1].split(";")[0])
ok("8: app: the sections are the server's, in its order", _secs == RA.SECTION_KEYS, str(_secs))
ok("8: app: one route's PDF says how long it takes while it is made (CLOCS card B-F1); several say how many",
   '"Making the file… about 30 s"' in _m and "`Making the file (${chosen.length} routes)…`" in _m)
ok("8: app: the ticks remembered in this browser in try / catch; up to 12 routes; PDF and XLSX; errors in words",
   "localStorage.setItem(RA_KEY" in _m and "try { localStorage.setItem" in _m and "const RA_MAX = 12;" in APP
   and 'download("pdf")' in _m and 'download("xlsx")' in _m and 'errSay("The route analysis could not be made.", e)' in _m)
GUIDE, TECH = read("frontend/help/index.html"), read("frontend/help/technical/index.html")
ok("8: the user guide names the Route analysis and its sections, no back-end words",
   "Route analysis" in GUIDE and "page for the assessor" in GUIDE
   and not re.search(r"route-analysis|/api/|heavy_reads|endpoint", GUIDE.split("Route analysis")[1][:2500]))
ok("8: the technical guide: the addresses, the solo build, stored data only", "/api/routes/analysis.pdf" in TECH
   and "route_analysis_doc" in TECH and "solo" in TECH)

# --------------------------------------------------------------------------- #
#  9. The summary (16 Nov 2026, step 1c; notes\route-best-summary-mockup-1116, #
#     John: "Yes, as recommended" to S1 to S7)                                 #
# --------------------------------------------------------------------------- #
import route_best  # noqa: E402
_b9 = R.get("best") or {}
ok("9: gather: the rule's answer on every route, from route_best.evaluate", isinstance(_b9, dict)
   and _b9.get("error") is None and _b9.get("answer") in ("Suggested", "A trade-off", "Keep the route in use")
   and isinstance(_b9.get("cols"), list) and _b9["cols"] and _b9["cols"][0]["in_use"], str(_b9)[:400])
ok("9: the rule's lorry (most approved loads: OTHER), not the file's (PROF picked), said as a name",
   _b9.get("lorry") == OTHER and _b9.get("lorry_text") == conversions.vehicle_label(conversions.load_factors(), OTHER)
   and D["lorry"] == PROF, (str(_b9.get("lorry")), D.get("lorry")))
ok("9: the other lorries by name, never a key", conversions.vehicle_label(conversions.load_factors(), PROF)
   in _b9.get("others_text", []) and PROF not in _b9.get("others_text", [PROF]) or
   conversions.vehicle_label(conversions.load_factors(), PROF) == PROF, str(_b9.get("others_text")))
_real_eval = route_best.evaluate
route_best.evaluate = lambda rid, ctx: (_ for _ in ()).throw(RuntimeError("boom"))
_Bx = RA.best("R1", route_best.Context(day=date(2026, 11, 9)), conversions.load_factors())
route_best.evaluate = _real_eval
ok("9: the rule failing on a route: one plain sentence, never the error", _Bx == {"error": RA.SUMMARY_UNAVAILABLE}
   and "boom" not in str(_Bx), str(_Bx))
ok("9: no context (the rule not read): the same sentence", RA.best("R1", None, {}) == {"error": RA.SUMMARY_UNAVAILABLE})


def _col(label, counts, pct=None, in_use=False, chosen=False, traded=False, ruled_out=None, head=None):
    return {"label": label, "in_use": in_use, "chosen": chosen, "traded": traded, "ruled_out": ruled_out or [],
            "counts": counts, "pct": pct or {}, "head_words": head or {}}


def _cnt(col, goods, left, meets, km, places, mins, co2, busy=None):
    return {"collisions": col, "goods": goods, "left_turns": left, "cycle_meets": meets, "cycle_beside_km": km,
            "places": places, "shown": {"bus_stops": 3, "care_homes": 1}, "cycle_min": mins, "trips": 4,
            "co2_kg": co2, "km": 40.0, "busy_min": busy or {"08:00": None, "17:00": None}}


def _best(answer, option=None, why="", history="current", counted=True, cols=None, busy=False, held_back=None):
    return {"error": None, "answer": answer, "option": option, "why": why, "held_back": held_back,
            "lorry": OTHER, "lorry_text": "Rule Lorry", "lorry_basis": "approved loads", "others_text": ["Other Lorry"],
            "history": history, "counted": counted, "period": "2021–2025", "in_use_words": "the main route, both legs",
            "cols": cols, "busy_held": busy, "cycle_held": True}


def _rows(use, opt, label, marks, history="current", counted=True, period="2021–2025"):
    """Typed schedule rows in route_best.option_rows' shape (25 Nov 2026): `marks` {key: (mark, words)}."""
    def r(key, lab, u, a, dp=0, bars="ink", sub=False, none=None):
        m, w = marks.get(key, ("none", "the same"))
        if not counted and key in ("left_turns", "cycle_meets", "cycle_beside_km", "places"):
            m, w = "off", route_best.ROW_NOT_COUNTED
        return {"key": key, "label": lab, "sub": sub, "unit": None, "in_use": u, "option": a,
                "in_use_text": RR._n(u, dp) if u is not None else "", "option_text": RR._n(a, dp) if a is not None else "",
                "mark": m, "words": w, "bars": None if none else bars, "none": none}
    out = []
    if history == "current":
        out.append(dict(r("collisions", f"Collisions on the road, {period}", use["collisions"], opt["collisions"],
                          bars="grey"), mark="plain", words=marks.get("collisions", ("plain", ""))[1]))
        out.append(dict(r("goods", "involving an HGV", use["goods"], opt["goods"], bars="grey", sub=True), mark="plain",
                        words=""))
    else:
        out.append(r("collisions", "Collisions on the road", None, None, none=(
            route_best.ROW_STALE if history == "out_of_date" else route_best.NO_HISTORY_WORDS)))
    out += [r("left_turns", "Left-hand turns", use["left_turns"], opt["left_turns"]),
            r("cycle_meets", "Cycle routes met", use["cycle_meets"], opt["cycle_meets"]),
            r("cycle_beside_km", "km beside a cycle route", use["cycle_beside_km"], opt["cycle_beside_km"], 2),
            r("places", "Community: schools, hospitals, health centres", use["places"], opt["places"]),
            r("round_trip", "Round trip, min", use["cycle_min"], opt["cycle_min"], 1),
            r("trips", "Trips a lorry fits a day", use["trips"], opt["trips"])]
    held = [h for h in ("08:00", "17:00") if (opt.get("busy_min") or {}).get(h) is not None
            and (use.get("busy_min") or {}).get(h) is not None]
    out += [r(f"busy_{h}", f"Setting off at {h}", use["busy_min"][h], opt["busy_min"][h], 1) for h in held]
    if not held:
        out.append(r("busy", "Peak hours", None, None, none=f"Not compared: no peak-hour times held for {label}."))
    out += [r("carbon", "Carbon, kg CO₂e a trip", use["co2_kg"], opt["co2_kg"], 1),
            r("limits", "Limits added", None, None, none="None")]
    return out


_USE = _col("In use", _cnt(26, 3, 17, 5, 1.2, 9, 120.0, 40.0), in_use=True)
SUGG = _best("Suggested", "Alt 1", "Alt 1 passes fewer schools, hospitals and health centres and takes no longer.",
             cols=[_USE, _col("Alt 1", _cnt(31, 4, 12, 3, 0.8, 4, 118.0, 39.0),
                              {"left_turns": -29, "cycle_meets": -40, "cycle_beside_km": -33, "places": -56},
                              chosen=True, head={"time": "the same"})])
SUGG["cols"][1]["rows"] = _rows(_USE["counts"], SUGG["cols"][1]["counts"], "Alt 1",
                                {"collisions": ("plain", "more"), "left_turns": ("ok", "29 % fewer"),
                                 "cycle_meets": ("ok", "40 % fewer"), "cycle_beside_km": ("ok", "33 % less"),
                                 "places": ("ok", "56 % fewer"), "carbon": ("ok", "1 kg less")})
TRADE = _best("A trade-off", None, "Alt 1 passes fewer places (6 against 9), but its round trip is 9 min longer.",
              cols=[_USE, _col("Alt 1", _cnt(23, 2, 4, 5, 1.2, 6, 129.0, 44.0), {"places": -33}, traded=True)])
TRADE["cols"][1]["rows"] = _rows(_USE["counts"], TRADE["cols"][1]["counts"], "Alt 1",
                                 {"collisions": ("plain", "fewer"), "left_turns": ("ok", "13 fewer"),
                                  "places": ("ok", "33 % fewer"), "round_trip": ("warn", "9 min longer"),
                                  "carbon": ("warn", "4 kg more")})
KEEP = _best("Keep the route in use", None, "Every other option is ruled out: each adds a limit below this lorry.",
             cols=[_USE, _col("Alt 1", _cnt(8, 0, 2, 0, 0.0, 1, 90.0, 30.0), ruled_out=["Weight limit 7.5 t, both legs"]),
                   _col("Alt 2", _cnt(9, 0, 3, 0, 0.0, 1, 95.0, 31.0), ruled_out=["Weight limit 7.5 t, both legs"])])


def _page(B, routes=1):
    """The summary page alone for a typed answer: (its text, the PDF)."""
    D9 = dict(D)
    D9["routes"] = [dict(R, best=B, id=f"R{9 + i}") for i in range(routes)]
    doc = RR.Doc(D9)
    for i, R9 in enumerate(D9["routes"], 1):
        RR.page_summary(doc, R9, i, routes, {(R9["id"], "_start"): 7})
    doc.c.save()
    pdf = doc.buf.getvalue()
    return (" ".join(pdf_text(pdf, "", raw=True).split()) if TX else pdf.decode("latin-1")), pdf   # the order drawn


_pages = (pdf_text(PDF, "") or "").split("\f")
if TX:
    ok("9: the summary is the FIRST page of the file, the contents page second (S2)",
       "Route analysis · Summary" in _pages[0] and "In this file" not in _pages[0]
       and "In this file" in _pages[1] and "Route analysis · Summary" not in _pages[1], _pages[0][:300])
    _p0 = " ".join(_pages[0].split())
    ok("9: page 1 says the rule's lorry, the file's lorry for A to F, the route in use, and who decides",
       "For the " + _b9["lorry_text"] in _p0 and "Sections A to F are drawn for the" in _p0
       and "Route in use on" in _p0 and "The planner decides; nothing here changes the plan." in _p0
       and "Made from what Wayscope holds; nothing was fetched for this file." in _p0, _p0[:700])
    _praw = " ".join((pdf_text(PDF, "", raw=True) or "").split("\f")[1].split())
    ok("9: the contents page lists the summary at page 1", re.search(r"Summary · one page a route\s+1\b", _praw)
       is not None, _praw[:500])
    _ts, _ = _page(SUGG)
    ok("9 answer: Suggested: the option, the rule's one sentence, the percentages beside the parts",
       "Suggested: Alt 1" in _ts and "takes no longer" in _ts and "56 % fewer" in _ts and "29 % fewer" in _ts
       and "33 % less" in _ts and "The suggested option" in _ts, _ts[:900])
    _tt, _ = _page(TRADE)
    ok("9 answer: A trade-off: no pick, no option named in the box, the rule's sentence",
       "A trade-off" in _tt and "A trade-off:" not in _tt and "but its round trip is 9 min longer" in _tt
       and "The suggested option" not in _tt and "(suggested)" not in _tt, _tt[:900])
    _tk, _ = _page(KEEP)
    ok("9 answer: Keep: both options ruled out, said once by the rule (no list repeating it), marked in the figures",
       "Keep the route in use" in _tk and "Every other option is ruled out" in _tk and "ruled out: Weight limit" not in _tk
       and _tk.count("ruled out") >= 2, _tk[:900])
    _KEEP1 = dict(KEEP, why="Not suggested: Alt 1 adds a limit.", cols=KEEP["cols"][:2])
    _tk1, _ = _page(_KEEP1)
    ok("9 answer: Keep with one option ruled out and the rule not saying which limit: the limit listed",
       "Alt 1 ruled out: Weight limit 7.5 t, both legs." in _tk1, _tk1[:900])
    _te, _ = _page({"error": RA.SUMMARY_UNAVAILABLE})
    ok("9: no answer for a route: the page says so in one sentence, no figures",
       RA.SUMMARY_UNAVAILABLE in _te and "The figures" not in _te and "At a glance" not in _te, _te[:400])
    # each part not counted: said in words, never drawn as a bar or a zero
    def _sugg(**k):
        """SUGG with its Alt 1 rows written again for another state (history, counted, busy minutes)."""
        use = k.pop("use", _USE)
        o = dict(SUGG["cols"][1], counts=dict(SUGG["cols"][1]["counts"], **k.pop("opt_counts", {})))
        o["rows"] = _rows(use["counts"], o["counts"], "Alt 1", {"left_turns": ("ok", "29 % fewer")},
                          history=k.get("history", "current"), counted=k.get("counted", True))
        return dict(SUGG, cols=[use, o], **k)
    _to, _ = _page(_sugg(history="out_of_date"))
    _tn, _ = _page(_sugg(history="not_fetched"))
    # REVERSED 25 Nov 2026 (the Routes page rethink, Q11; John: "Yes, as recommended"): the panel's own sentence went with
    # the panels; the schedule's collision row says it in the rule's own words (route_best.ROW_STALE / NO_HISTORY_WORDS),
    # across the row, with no figure ("The figures" is gone, so the table is read after the schedule's title)
    ok("9 not counted: collision history out of date / not fetched: said in the rule's words, no collision figure",
       RR._sum_safe(route_best.ROW_STALE) in _to and route_best.NO_HISTORY_WORDS in _tn
       and "With a goods vehicle over 3.5 t" not in _to and "involving an HGV" not in _to
       and " 26 " not in f" {_to} ".split(RR.SUM_SCHED)[1][:400], _to[:900])
    _tc, _ = _page(_sugg(counted=False))
    # REVERSED 25 Nov 2026 (Q11): the starred figures and "Not counted yet: not fetched along every option." went with
    # "The figures" and the panels; the rows say the rule's "Not counted yet" and the note above the schedule stays
    ok("9 not counted: cycle routes and places not fetched along every option: said in the rows and the note, no star",
       route_best.ROW_NOT_COUNTED in _tc and "shown, not counted" in _tc and "17*" not in _tc and "(*)" not in _tc,
       _tc[:900])
    # NARROWED 25 Nov 2026 (Q11): busy hours not compared are said in the rule's own words for the option
    ok("9 not counted: peak hours not held for the option: said in the rule's words",
       "Not compared: no peak-hour times held for Alt 1." in _ts, _ts[:900])
    _USEb = _col("In use", _cnt(26, 3, 17, 5, 1.2, 9, 120.0, 40.0, {"08:00": 131.0, "17:00": 135.5}), in_use=True)
    _tb, _ = _page(_sugg(use=_USEb))
    # REVERSED 25 Nov 2026 (Q11): "held for the route in use only" was the panel's; the rule says it for the option
    ok("9 not counted: ...held for the route in use only: the option's cells say so, no busy figure for it",
       "Not compared: no peak-hour times held for Alt 1." in _tb and "Setting off at 08:00" not in _tb, _tb[:900])
    _th, _ = _page(_sugg(use=_USEb, busy_held=True, opt_counts={"busy_min": {"08:00": 128.0, "17:00": 130.0}}))
    ok("9: peak hours held for every option: drawn by the hour it sets off", "Setting off at 08:00" in _th
       and "135.5" in _th and "130" in _th and "Not compared: busy-hour" not in _th, _th[-1500:])
    _tm, _ = _page(SUGG, routes=3)
    ok("9: a file of several routes: 'Summary i of n' and where each route's sections start",
       "Summary 1 of 3." in _tm and "Summary 3 of 3." in _tm and "R9's sections start on page 7" in _tm, _tm[-600:])
    # no "Better", "safer" or a percentage beside a collision count: every collision line on every typed page
    # NARROWED 25 Nov 2026 (Q11): the schedule is one table, so a collision row's window ends at the next row's label
    # ("Left-hand turns"), and the how-line (pinned word for word in 9c, its "Clearly better" the rule's test) is read
    # out first
    for _lab, _t in (("Suggested", _ts), ("trade-off", _tt), ("Keep", _tk), ("held", _th)):
        _t = _t.replace(" ".join(RR._sum_safe(RR._sum_how_line()).split()), "")
        _near = [m.group(0).split("Left-hand turns")[0] for m in re.finditer(r"[Cc]ollisions?[^.]{0,90}", _t)]
        ok(f"9 collisions ({_lab}): counts only: no 'better', 'safer', 'worse', rate or % beside a collision count",
           _near and not any(re.search(r"better|safer|worse|%|per |rate\b", s, re.I)
                             and "never a percentage or a rate" not in s for s in _near), str(_near)[:600])
else:
    ok("9: pdftotext missing: the file starts with more pages than before (a summary a route)", D["pages"] >= 9)
# at source: the collision rows and panel take no percentage, and the words never say "safer" / "better"
_sumsrc = _ren.split("#  The summary (16 Nov 2026")[1].split("def page_assessor(")[0] if "#  The summary (16 Nov 2026" in _ren else ""
# REVERSED 24 Nov 2026 (the Routes page rethink, Q7 to Q9; John: "Yes, as recommended"): NARROWED: step 3 of "How the answer was reached" says "Clearly better on one measure and worse on none" (the
# rule's test, card 4 / 5 words); no other string in the summary says safer or better, and none sits by a collision
_sumsrc_nostep = _sumsrc.replace('"Clearly better on one measure and worse on none: suggested. Mixed: the planner decides. "', '')
# NARROWED 25 Nov 2026 (Q11): the panels' `dict(key="collisions", grey_all=True)` went with them; the collision rows'
# bars are the rule's "grey" (route_best.option_rows), the route in use's grey, a row's own percentage is never read
ok("9 source: the summary's code exists, collisions drawn grey with no percentage, no 'safer' / 'better' word",
   _sumsrc and 'bar="grey")' in _sumsrc and 'pct_key="collisions"' not in _sumsrc
   and 'kind = "hatch" if c["out"] else "grey" if key in ("collisions", "goods") else "ink"' in _sumsrc
   and _sumsrc_nostep != _sumsrc
   and not re.search(r'"[^"\n]*\b(safer|better|safest)\b[^"\n]*"', _sumsrc_nostep, re.I)
   and 'p.get("collisions")' not in _sumsrc, str(len(_sumsrc)))
# 24 Nov 2026 (the Routes page rethink, Q7 to Q9): the summary page's words follow the card's; the old ones are GONE
_sumcode = "\n".join(l.split("#")[0] for l in _sumsrc.splitlines())
ok("⭐ 9 source: the summary page's step 3 reads as card 6 draws it, 'Involving an HGV' and 'Left-hand turns', and none "
   "of 'trade-off', 'Ahead on', 'People', 'With a goods vehicle' or 'Left turns' is left in its code",
   '("3 · Answer", "Clearly better on one measure and worse on none: suggested. Mixed: the planner decides. "' in _sumsrc
   and 'SUM_HGV = "Involving an HGV"' in _sumsrc and '"Left-hand turns"' in _sumsrc
   and not re.search(r"trade-off|Ahead on|behind on|people, time|With a goods vehicle|\"Left turns", _sumcode),
   re.findall(r"trade-off|Ahead on|behind on|people, time|With a goods vehicle|\"Left turns", _sumcode))
_rend = chr(10).join(l.split("#")[0] for l in open("backend/route_analysis_render.py", encoding="utf-8").read().splitlines())
ok("⭐ 9b C3 (Q9): every row, title, note and sheet of the Route analysis says 'left-hand turns'; 'Left turns' and 'Cycle, places' are gone from its code (the assessor question is a standard's wording and stays)",
   "Left-hand turns of" in _rend and "D Cycle and left-hand turns" in _rend and "Cycle, community" in _rend
   and not re.search(r"Left turns|Cycle and left turns|Cycle routes and left turns|Cycle, places|· left turns\"", _rend),
   re.findall(r"Left turns|Cycle and left turns|Cycle routes and left turns|Cycle, places|· left turns\"", _rend))
# REVERSED 25 Nov 2026 (Q11): "The figures" table is gone; the HGV row's words are the rule's own (route_best.HGV_WORDS,
# "involving an HGV", in capitals), the page lowers nothing
ok("9 source: the HGV row keeps HGV in capitals: the rule's label, never lowered by the page",
   'label, sub = route_best.HGV_WORDS, True' in _sumsrc and route_best.HGV_WORDS == "involving an HGV"
   and "SUM_HGV.lower()" not in _sumsrc and "SUM_HGV[0].lower()" not in _sumsrc)
ok("9 source: an answer kept in older words is read in the new ones before the page draws it (route_best.answer_words)",
   '"answer": route_best.answer_words(r["answer"])' in _doc)
ok("9 source: stored data only: the summary is gathered through route_best (no fetch), inside gather",
   "R[\"best\"] = best(rid, best_ctx, factors)" in _doc and "route_best.Context(day=day)" in _doc
   and not re.search(r"urlopen|requests\.|httpx|\.refresh\(|fetch_all", _sumsrc))
ok("9 source: the 'Counts only' sentences REVERSED where the summary appears, the old words gone",
   "Counts side by side: nothing is divided by anything else and no route is ranked" not in _ren
   and "Sections A to F are counts side by side" in _ren and "The summary compares each option by fixed rules" in _ren
   and "THE SUMMARY REVERSES THAT" in _doc and "Counts only; made from what Wayscope holds" not in _ren)
_S = [[c.value for c in r] for r in WB["Summary"].iter_rows()]
ok("9 XLSX: the Summary sheet: says collisions are never a percentage; a row for the route in use and each option",
   "Collisions are counts, never a percentage" in str(_S[0][0]) and _S[3][:3] == ["Route", "Option", "Answer"]
   and _S[4][0] == "R1" and str(_S[4][1]).startswith("In use") and len(_S) - 4 == len(_b9["cols"]), str(_S[:6])[:600])
ok("9 XLSX: no percentage column beside the collision columns", not any(
   "%" in str(h) and "ollision" in str(h) for h in _S[3]) and _S[3][5] == "Collisions on the road"
   and "%" not in str(_S[3][6]) and "%" not in str(_S[3][7]), str(_S[3]))
_rs = RR.summary_rows(dict(R, best=dict(SUGG, history="not_fetched")))
ok("9 XLSX: collisions not compared said in the cells; the suggested option marked", _rs[0][5] == "not compared"
   and _rs[1][1] == "Alt 1 (suggested)" and _rs[1][2] == "Suggested: Alt 1" and _rs[1][8] == -29, str(_rs)[:500])
ok("9 XLSX: a route with no answer: one row saying so", RR.summary_rows(dict(R, best={"error": RA.SUMMARY_UNAVAILABLE}))[0][3]
   == RA.SUMMARY_UNAVAILABLE)
_A = [c.value for c in WB["About"]["A"]]
ok("9 XLSX: Contents and About say sections A to F are counts only and the Summary compares by fixed rules",
   "Sections A to F: counts only" in str(WB["Contents"]["A5"].value) and "The Summary sheet compares by fixed rules"
   in str(WB["Contents"]["A5"].value) and any("The Summary sheet gives one suggestion a route" in str(a) for a in _A), str(_A))
ok("9 guide: one sentence on the summary page (S7)", "The file opens on a summary page a route" in GUIDE)

# --------------------------------------------------------------------------- #
#  9b. Two lines added at John's yes in this branch's chat (17 Nov 2026,       #
#      "Yes, both"): the in-use line's own limits, the card's sentence; and    #
#      why the summary's collision count can differ from section C's           #
# --------------------------------------------------------------------------- #
_L75 = {"words": "Weight limit 7.5 t", "short": "7.5 t limit", "legs": "both"}
FRONT = open(os.path.join(os.path.dirname(BACKEND), "frontend", "index.html"), encoding="utf-8").read()
ok("9b: the in-use limit in the card's sentence word for word (frontend boInUseLimit, from `short`)",
   RR.in_use_limit_words(_L75, True) == "The diversion in use meets a 7.5 t limit below this lorry."
   and RR.in_use_limit_words(dict(_L75, legs="loaded"), False) == "The route in use meets a 7.5 t limit below this lorry (loaded leg)."
   and RR.in_use_limit_words(dict(_L75, short=None, legs="return"), False)
   == "The route in use meets a limit below this lorry: Weight limit 7.5 t (return leg).")
ok("9b: the card says the same sentence (so the two agree)", "in use meets a`;" in FRONT
   and "${what} ${L.short} below this lorry${leg}." in FRONT and "${what} limit below this lorry: ${L.words}${leg}." in FRONT)
_r9b = {"answer": "Keep the route in use", "why": "x", "checks": {}, "options": [], "counts_in_use": None,
        "in_use": {"pair": [2, 2], "loaded": {"alt": 2, "label": "Alt 2", "until": "2027-12-17"},
                   "return": {"alt": 2, "label": "Alt 2", "until": "2027-12-17"}},
        "in_use_limits": [dict(_L75, kind="weight", except_for_access=False)]}
route_best.evaluate = lambda rid, ctx: _r9b
_B9b = RA.best("R1", route_best.Context(day=date(2026, 11, 9)), conversions.load_factors())
route_best.evaluate = _real_eval
ok("9b: best() carries the rule's in_use_limits (words, short, legs) and whether the line in use is a diversion",
   _B9b.get("in_use_limits") == [_L75] and _B9b.get("in_use_diversion") is True, str(_B9b)[:400])
ok("9b: gather on the scratch DB: a list (none held here) and the main route is no diversion",
   _b9.get("in_use_limits") == [] and _b9.get("in_use_diversion") is False, str(_b9.get("in_use_limits")))
_doc9b = RR.Doc(D)
_doc9b.landscape_page([])
_ok_w = RR._w(RR.SUM_COUNT_NOTE, _doc9b.R, 6.4) <= _doc9b.cw - 74
ok("9b: the collision-count line: one line on the page, under 30 words, the words John saw",
   RR.SUM_COUNT_NOTE == ("Collisions here are counted on this lorry's own lines, out and back. Section C counts each "
                         "option's lines for every lorry type, as at the last fetch.")
   and len(RR.SUM_COUNT_NOTE.split()) <= 30 and _ok_w)
ok("9b source: the line is TRUE of both counts: the rule counts the lorry's own lines now, section C the option "
   "number's stored distances (change either and this pin asks for the sentence again)",
   "col = count_on_lines(ctx.records.get(rid, ()), legs)" in open(os.path.join(BACKEND, "route_best.py"), encoding="utf-8").read()
   and 'legs = [lines.get((lorry, "loaded", la))]' in open(os.path.join(BACKEND, "route_best.py"), encoding="utf-8").read()
   and 'on = [c for c in near if c["routes"][key] <= ON_ROUTE_M]' in open(os.path.join(BACKEND, "collisions.py"), encoding="utf-8").read())
if TX:
    _tl, _ = _page(dict(KEEP, in_use_limits=[_L75], in_use_diversion=True))
    ok("9b page: the in-use limit line prints (Keep, a diversion in use)",
       "The diversion in use meets a 7.5 t limit below this lorry." in _tl, _tl[:700])
    ok("9b page: no line where the rule holds none", "in use meets a" not in _tk, _tk[:500])
    for _lab, _t in (("Suggested", _ts), ("trade-off", _tt), ("Keep", _tk), ("error", _te)):
        if _lab == "error":
            ok("9b page: no count line on a page with no figures", RR.SUM_COUNT_NOTE[:40] not in _t)
        else:
            ok(f"9b page ({_lab}): the count line prints under How to read, the summary's label still 'on the road'",
               RR.SUM_COUNT_NOTE in _t and _t.index("How to read this page") < _t.index(RR.SUM_COUNT_NOTE)
               and "Collisions on the road" in _t, _t[-700:])
    _full = " ".join((pdf_text(PDF, "") or "").split())
    ok("9b: section C's own label still reads 'on the route' in the same file", "collisions on the route" in _full.lower())
ok("9b XLSX: the Summary sheet says it too (A3), its column still 'Collisions on the road'",
   WB["Summary"]["A3"].value == RR.SUM_COUNT_NOTE and _S[3][5] == "Collisions on the road")

# --------------------------------------------------------------------------- #
#  9c. One schedule (25 Nov 2026, the Routes page rethink, Q11 Direction 1;    #
#      John: "Yes, as recommended"; notes\routes-rethink-mockup-1124 card 5)   #
# --------------------------------------------------------------------------- #
import inspect  # noqa: E402
_ren2 = open(os.path.join(BACKEND, "route_analysis_render.py"), encoding="utf-8").read()
_code2 = "\n".join(l.split("#")[0] for l in _ren2.splitlines())
ok("⭐ 9c GONE: the six panels and 'The figures' table: no 'At a glance', no 'The figures', no panel or table code",
   '"At a glance"' not in _code2 and '"The figures"' not in _code2 and "each panel has its own scale" not in _code2
   and not re.search(r"def _sum_(panels|table|draw_panel|bars|none)\b", _ren2) and "SUM_NOT_COUNTED" not in _code2)
ok("9c: the schedule's title and scale line as card 5 draws them",
   RR.SUM_SCHED == "The options, measure by measure" and RR.SUM_SCALE == "Every bar starts at zero; each row has its own scale."
   and RR.SUM_DIFF == "Against the route in use" and RR.SUM_HEAD == "A round trip")
_S1 = RR.schedule(SUGG)
_k1 = [r["key"] for r in _S1["rows"]]
ok("9c schedule: one option: the difference has its own last column; rows in the card's order, the page's two rows "
   "(shown, length) where the old table had them",
   _S1["diff_col"] is True and _k1 == ["collisions", "goods", "left_turns", "cycle_meets", "cycle_beside_km", "places",
                                       "shown", "round_trip", "trips", "busy", "carbon", "km", "limits"], str(_k1))
_c1 = {r["key"]: r for r in _S1["rows"]}
ok("9c schedule: the rule's figures, marks and words printed as they are; in use grey, the option ink",
   _c1["left_turns"]["cells"][0]["text"] == "17" and _c1["left_turns"]["cells"][1]["text"] == "12"
   and _c1["left_turns"]["cells"][1]["mark"] == "ok" and _c1["left_turns"]["cells"][1]["words"] == "29 % fewer"
   and _c1["left_turns"]["cells"][0]["bar"] == "grey" and _c1["left_turns"]["cells"][1]["bar"] == "ink"
   and _c1["places"]["cells"][1]["words"] == "56 % fewer", str(_c1["left_turns"]))
ok("9c collisions: both counts with grey bars, the rule's plain word only: no mark, no percentage, no ok / warn",
   all(cl["bar"] == "grey" for k in ("collisions", "goods") for cl in _c1[k]["cells"])
   and _c1["collisions"]["cells"][1]["mark"] == "plain" and _c1["collisions"]["cells"][1]["words"] == "more"
   and not any("%" in cl["words"] or cl["mark"] in ("ok", "warn") for k in ("collisions", "goods")
               for cl in _c1[k]["cells"]), str(_c1["collisions"]))
# NARROWED 3 Dec 2026 (L4 T21 · 4): a row's figures at the row's own precision, so the length reads "40.0" (it was "40")
ok("9c page rows: shown and length are figures only, never marked or worded",
   all(not cl["mark"] and not cl["words"] for k in ("shown", "km") for cl in _c1[k]["cells"])
   and _c1["km"]["cells"][0]["text"] == "40.0" and _c1["shown"]["label"] == RR.SUM_SHOWN_ROW)
ok("9c a measure no column has: said once across the row (as card 5 draws 'Not compared …', 'None')",
   _c1["busy"]["span"] == "Not compared: no peak-hour times held for Alt 1." and _c1["limits"]["span"] == "None")
_SK = RR.schedule(KEEP)
_ck = {r["key"]: r for r in _SK["rows"]}
ok("9c ruled out: no rows from the rule, so each ruled-out column keeps its figures from its counts, hatched, never "
   "marked; no difference column",
   _SK["diff_col"] is False and [c["out"] for c in _SK["cols"]] == [False, True, True]
   and _ck["left_turns"]["cells"][1]["text"] == "2" and _ck["left_turns"]["cells"][1]["bar"] == "hatch"
   and not any(cl["mark"] or cl["words"] for r in _SK["rows"] for cl in r["cells"])
   and "limits" not in _ck and _ck["busy"]["span"] == RR.SUM_NO_BUSY, str(list(_ck)))
_src_rows = inspect.getsource(route_best.option_rows)
ok("9c labels: where the rule wrote no rows the page uses the rule's own labels (each found in option_rows)",
   # NARROWED 3 Dec 2026 (L4 T21 · 2): the cycle route's distance label comes from route_best.beside_label (its unit)
   all(f'"{v}"' in _src_rows or v == f"Carbon, kg {route_best.CO2E} a trip" or v.startswith("Setting off at ")
       or (v == route_best.beside_label("km") and "beside_label(du)" in _src_rows)
       for v in RR.SUM_LABELS.values()) and 'f"Setting off at {h}"' in _src_rows
   and 'f"Carbon, kg {CO2E} a trip"' in _src_rows and _ck["collisions"]["label"] == "Collisions on the road, 2021–2025"
   and _ck["goods"]["label"] == route_best.HGV_WORDS, str(RR.SUM_LABELS))
# two options: the difference under each option's figure; the suggested column marked
_T2 = dict(SUGG, cols=SUGG["cols"] + [dict(TRADE["cols"][1], label="Alt 2", traded=False, rows=_rows(
    _USE["counts"], TRADE["cols"][1]["counts"], "Alt 2", {"round_trip": ("warn", "9 min longer")}))])
_S2 = RR.schedule(_T2)
_c2 = {r["key"]: r for r in _S2["rows"]}
ok("9c two options: the difference sits under each option's figure, the suggested column marked",
   _S2["diff_col"] is False and [c["chosen"] for c in _S2["cols"]] == [False, True, False]
   and _c2["round_trip"]["cells"][2]["words"] == "9 min longer" and _c2["round_trip"]["cells"][2]["mark"] == "warn"
   and _c2["busy"]["span"] is None and _c2["busy"]["cells"][1]["none"] == "Not compared: no peak-hour times held for Alt 1."
   and _c2["busy"]["cells"][2]["none"] == "Not compared: no peak-hour times held for Alt 2.")
# an option whose roads were not searched while another's were: its own words in its own cell
_O3 = dict(TRADE["cols"][1], label="Alt 2", traded=False,
           rows=[dict(r) for r in TRADE["cols"][1]["rows"] if r["key"] not in ("collisions", "goods")])
_O3["rows"].insert(0, {"key": "collisions", "label": "Collisions on the road", "sub": False, "unit": None,
                       "in_use": None, "option": None, "in_use_text": "", "option_text": "", "mark": "off", "words": "",
                       "bars": None, "none": route_best.ROW_NOT_SEARCHED})
_c3 = {r["key"]: r for r in RR.schedule(dict(SUGG, cols=SUGG["cols"] + [_O3]))["rows"]}
ok("9c an option not searched: its collision cell says the rule's words, the other option keeps its counts",
   _c3["collisions"]["cells"][2]["none"] == route_best.ROW_NOT_SEARCHED and _c3["collisions"]["cells"][1]["text"] == "31"
   and _c3["collisions"]["cells"][0]["text"] == "26" and _c3["goods"]["cells"][2]["text"] == "")
ok("9c how the answer was reached: ONE line in the steps' own words (card 5)",
   RR._sum_how_line() == "1 Rule out an option that adds a lorry limit below this lorry, or crosses a road closed on the "
   "day → 2 Compare each option left against the route in use: collisions, cycle routes, community, time, busy "
   "hours, carbon → 3 Clearly better on one measure and worse on none: suggested. Mixed: the planner decides. "
   "Otherwise: keep.", RR._sum_how_line())
ok("9c how to read this page: the collision note and the counting note word for word",
   RR.SUM_READ[0] == ("Collisions", "Injury collisions the police recorded on the road. Counts only: never a percentage "
                                     "or a rate. A count beside a road is not a risk.")
   and RR.SUM_COUNT_NOTE.startswith("Collisions here are counted on this lorry's own lines, out and back."))


def _lowest(B, routes=1):
    """The lowest text drawn above each page's foot, and the foot's top (Doc.bottom), for typed answers."""
    D9 = dict(D)
    D9["routes"] = [dict(R, best=B, id=f"R{9 + i}") for i in range(routes)]
    doc = RR.Doc(D9)
    low, page, bot = {}, {"n": 0}, {}
    for name in ("drawString", "drawRightString", "drawCentredString"):
        f = getattr(doc.c, name)

        def w(x, y, *a, _f=f, **k):
            if page["n"]:
                low[page["n"]] = min(low.get(page["n"], 1e9), y)
            return _f(x, y, *a, **k)
        setattr(doc.c, name, w)
    end = doc.end_page

    def ep():
        bot[page["n"]] = doc.bottom()
        page["n"] = None
        return end()
    doc.end_page = ep
    for i, R9 in enumerate(D9["routes"], 1):
        page["n"] = i
        RR.page_summary(doc, R9, i, routes, {})
    return [(low[i], bot[i]) for i in sorted(low)]


# the tallest page the rule can give: three options left in, busy hours held for each, nothing counted for cycle and
# places, a long reason and a held-back line, a file of several routes (two foot lines)
_USEx = _col("In use", _cnt(26, 3, 17, 5, 1.2, 9, 120.0, 40.0, {"08:00": 131.0, "17:00": 135.5}), in_use=True)
_ox = []
for _j in (1, 2, 3):
    _cx = _cnt(30 + _j, 4, 12, 3, 0.8, 4, 118.0, 39.0, {"08:00": 128.0, "17:00": 130.0})
    _ox.append(_col(f"Alt {_j}", _cx, chosen=_j == 1))
    _ox[-1]["rows"] = _rows(_USEx["counts"], _cx, f"Alt {_j}", {k: ("warn", "123.5 min longer") for k in (
        "left_turns", "cycle_meets", "cycle_beside_km", "places", "round_trip", "trips", "busy_08:00", "busy_17:00",
        "carbon")}, counted=False)
_TALL = _best("Suggested", "Alt 1", "Alt 1 " + "passes fewer schools, hospitals and health centres; " * 30, counted=False,
              cols=[_USEx] + _ox, busy=True, held_back="a long held-back line " * 20)
_lw = _lowest(_TALL, routes=2) + _lowest(SUGG) + _lowest(KEEP) + _lowest(TRADE)
ok("⭐ 9c the page fits: on the tallest typed page (three options, every row two lines, long notes) and on each "
   "answer, the lowest text sits above the foot (R011's lesson, 17 Nov)",
   all(lo - 2 >= b for lo, b in _lw), str(_lw))
# the rows the rule writes are the figures the page prints. The scratch DB's route has no option left in, so the rule's
# own option_rows is run on a typed option (its counts, parts and detail in the rule's shape)
_use_r = {"collisions": 26, "goods": 3, "left_turns": 17, "cycle_meets": 5, "cycle_beside_km": 1.2, "places": 9,
          "cycle_min": 120.0, "trips": 4, "co2_kg": 40.0, "busy_at": {"08:00": 131.0, "17:00": 135.5}}
_o_r = {"label": "Alt 1", "ruled_out": [], "searched": True,
        "counts": {"collisions": 31, "goods": 4, "left_turns": 12, "cycle_meets": 3, "cycle_beside_km": 0.8, "places": 4,
                   "cycle_min": 118.0, "trips": 4, "co2_kg": 39.0, "km": 40.0,
                   "busy_min": {"08:00": 128.0, "17:00": 130.0}},
        "parts": {"collisions": -1, "goods": 0, "cycle": 1, "community": 1},
        "detail": {"cycle_measures": {"left_turns": 1, "cycle_meets": 1, "cycle_beside_km": 1}, "community_part": 1,
                   "time_rows": {"round_trip": 0, "trips": 0}, "busy_hours": {"08:00": 0, "17:00": 0}},
        "heads": {"carbon": 0}, "pct": {"left_turns": -29, "cycle_meets": -40, "cycle_beside_km": -33, "places": -56}}
_rows_r = route_best.option_rows(_o_r, _use_r, types.SimpleNamespace(period="2021–2025", lims=[1]), "current")
ok("9c the counts the page reads for a ruled-out column are the figures the rule's own rows give (option_rows on a "
   "typed option: every key, the peak hours included)",
   len([r for r in _rows_r if r["key"] in RR.SUM_COUNT_OF]) == 11
   and all(RR._sum_count(_o_r, r["key"]) == r["option"] for r in _rows_r if r["key"] in RR.SUM_COUNT_OF)
   and all(RR.SUM_LABELS.get(r["key"], r["label"]) == r["label"] for r in _rows_r),
   str([(r["key"], r["option"], r["label"]) for r in _rows_r])[:600])
_r_b = {"answer": "Planner to decide", "why": "x", "checks": {"collision_history": "current"}, "counts_in_use": dict(
    _use_r, km=40.0), "in_use": None, "options": [dict(_o_r, rows=_rows_r, chosen=False, traded=True, head_words={})]}
route_best.evaluate = lambda rid, ctx: _r_b
_B_r = RA.best("R1", route_best.Context(day=date(2026, 11, 9)), conversions.load_factors())
route_best.evaluate = _real_eval
_c_r = {r["key"]: r for r in RR.schedule(_B_r)["rows"]}
ok("9c gather: best() hands each option left in the rule's rows as they are, and the schedule prints them",
   _B_r["cols"][1]["rows"] == _rows_r and _B_r["cols"][0].get("rows") is None
   # NARROWED 3 Dec 2026 (L4 T21 · 4): one precision a row ("131.0" beside "128.0"; it read "131")
   and _c_r["left_turns"]["cells"][1]["words"] == "29 % fewer" and _c_r["busy_08:00"]["cells"][0]["text"] == "131.0"
   and _c_r["collisions"]["label"] == "Collisions on the road, 2021–2025", str(_B_r["cols"][1].get("rows"))[:300])
ok("9c gather on the scratch DB: a ruled-out option carries no rows",
   all(c.get("rows") is None for c in _b9.get("cols", []) if c["ruled_out"]))
if TX:
    _tx1, _ = _page(SUGG)
    ok("9c page: the schedule prints its title, scale line, the difference column and the rule's words",
       RR.SUM_SCHED in _tx1 and RR.SUM_SCALE in _tx1 and "Against the route in use" in _tx1 and "29 % fewer" in _tx1
       and "Length, km a round trip" in _tx1 and "At a glance" not in _tx1 and "The figures" not in _tx1
       and "How the answer was reached" in _tx1 and "Rule out an option that adds" in _tx1, _tx1[:1200])
    _tx2, _ = _page(_T2)
    ok("9c page: two options: no difference column, the words under the figures", "Against the route in use" not in _tx2
       and "9 min longer" in _tx2 and "29 % fewer" in _tx2, _tx2[:1200])
_Sx = RR.summary_rows(dict(R, best=SUGG))
ok("9c XLSX: the Summary sheet keeps its rows and gains the differences in the rule's words as its last column",
   RR.SUMMARY_SHEET_HEAD[-1] == "Against the route in use" and len(_Sx) == 2 and len(_Sx[0]) == len(RR.SUMMARY_SHEET_HEAD)
   and _Sx[0][-1] is None and _Sx[1][-1].startswith("Collisions on the road, 2021–2025: more; Left-hand turns: 29 % fewer")
   and "involving an HGV" not in _Sx[1][-1] and "Peak hours" not in _Sx[1][-1]
   and RR.summary_rows(dict(R, best=KEEP))[1][-1] is None and _S[3][-1] == "Against the route in use", str(_Sx[1][-1]))

# T21 (3 Dec 2026, L4 group G3, card #g3-routes-2; John: "Yes, as recommended"): the Route analysis file gives the distance
# beside a cycle route in the organisation's unit, on the summary page's schedule and on the Summary sheet; and (card 4) a
# schedule row's figures at one precision
_SKmi = {r["key"]: r for r in RR.schedule(KEEP, "mi")["rows"]}
_SKkm = {r["key"]: r for r in RR.schedule(KEEP)["rows"]}
_km_of = lambda col: (col.get("counts") or {}).get("cycle_beside_km")
ok("⭐ T21 2. the schedule at miles: the row reads 'mi beside a cycle route' and every column's figure in miles "
   "(a ruled-out option's from its counts)",
   _SKmi["cycle_beside_km"]["label"] == "mi beside a cycle route"
   and [cl["text"] for cl in _SKmi["cycle_beside_km"]["cells"]]
   == [f"{_km_of(c) / 1.609344:,.2f}" for c in KEEP["cols"]], str(_SKmi["cycle_beside_km"]))
ok("T21 2. ...and at km as before (the default), the label the rule's own",
   _SKkm["cycle_beside_km"]["label"] == "km beside a cycle route"
   and [cl["text"] for cl in _SKkm["cycle_beside_km"]["cells"]] == [f"{_km_of(c):,.2f}" for c in KEEP["cols"]])
ok("⭐ T21 2. the PDF's schedule reads the file's own unit (doc.D['unit'])",
   'schedule(B, doc.D.get("unit", "km"))' in inspect.getsource(RR._sum_schedule))
_Hmi, _Rmi = RR.summary_sheet_head("mi"), RR.summary_rows(dict(R, best=SUGG), "mi")
_i_b = _Hmi.index("mi beside a cycle route")
ok("⭐ T21 2. the Summary sheet at miles: 'mi beside a cycle route' and 'mi beside, %', the figure in miles to 2 decimals; "
   "the headings otherwise as SUMMARY_SHEET_HEAD",
   _Hmi[_i_b + 1] == "mi beside, %" and "km beside a cycle route" not in _Hmi and len(_Hmi) == len(RR.SUMMARY_SHEET_HEAD)
   and RR.summary_sheet_head() == RR.SUMMARY_SHEET_HEAD
   and [r[_i_b] for r in _Rmi] == [round(_km_of(c) / 1.609344, 2) for c in SUGG["cols"]]
   and [r[_i_b] for r in RR.summary_rows(dict(R, best=SUGG))] == [_km_of(c) for c in SUGG["cols"]], str([r[_i_b] for r in _Rmi]))
ok("⭐ T21 4. a count the schedule prints keeps its row's precision ('40.0', '1.20'; never a whole '40' beside '39.5')",
   RR._sum_text(40.0, "km") == "40.0" and RR._sum_text(1.2, "cycle_beside_km") == "1.20" and RR._sum_text(1234, "collisions") == "1,234"
   and RR._sum_text(None, "km") == "")

remove_scratch_db(db, TMP)
print(f"\n{PASS} passed, {len(FAIL)} failed")
for f in FAIL:
    print("  FAIL:", f)
sys.exit(1 if FAIL else 0)
