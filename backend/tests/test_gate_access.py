"""
Gate access roads (16 Oct 2026). The user: "gates are usually right by the public road with a suitable bellmouth,
maybe enough to fit one or two vehicles before the gate. Please ensure there is a haul road drawn to every gate."
Chosen: the GATE owns its road (location_gates.access_zone_id -> a haul-road zone). A leg leaving by a gate starts
along its access road and a leg arriving ends along it (haul.leg_steps, network._bake_leg); the demo draws one to
every gate, 35 m in from the nearest lorry road.

WHAT IS ASSERTED
----------------
  * the column (DDL + ALTER), the gate read, create / update with the road checked (a haul road, or nothing);
  * the orientation (out of the gate when leaving, into it when arriving, however the line was drawn), and the
    roads that do not count (inactive, out of their dates, not routing);
  * the order on a leg: the leaving gate's road, the route's own haul roads, the arriving gate's road; a road that is
    both is run once;
  * the splice sends HERE nothing from a point to itself (a gate and its own road), so a leg between two gate roads is
    ONE HERE call, and the stored line starts and ends AT the gates; a one-way site goes in by one gate and out by the
    other (through the real _bake_leg, HERE stubbed);
  * the HERE-call estimate counts the same; a change to an access road clears every route at the gate's location; a
    deleted haul road is nobody's access road any more;
  * a gate's access road does NOT drop the gate's gate-to-face minutes (it runs road -> gate, not gate -> face); a
    route's own haul road still does (B5c);
  * the screens (source) and the demo package: every gate has its road, 35 m long, ending at the gate.

WHAT THIS DOES NOT PROVE
------------------------
HERE is never called. Whether HERE routes sensibly to a road point 35 m outside each demo gate is seen only after the
demo package is re-imported and worked out on Render. The road points come from OpenStreetMap (one Overpass query,
16 Oct 2026), not from HERE's own map.

Run:  python3 backend/tests/test_gate_access.py
"""
import json
import math
import os
import re
import sys
import tempfile
import types

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
ROOT = os.path.dirname(BACKEND)
sys.path.insert(0, BACKEND)

# ---- stubs, verbatim from test_route_sheet.py ---------------------------------
_fp = types.ModuleType("flexpolyline")
_fp.decode = lambda s: []
_fp.encode = lambda pts: ""
sys.modules.setdefault("flexpolyline", _fp)


def _passthrough_decorator(*a, **k):
    def wrap(fn):
        return fn
    return wrap


class _App:
    def __init__(self, *a, **k):
        pass

    def get(self, *a, **k):
        return _passthrough_decorator()

    post = put = delete = patch = get

    def add_middleware(self, *a, **k):
        pass

    def mount(self, *a, **k):
        pass


class _HTTPException(Exception):
    def __init__(self, status_code, detail=""):
        super().__init__(f"{status_code}: {detail}")
        self.status_code = status_code
        self.detail = detail


_fa = types.ModuleType("fastapi")
_fa.FastAPI = _App
_fa.HTTPException = _HTTPException
_fa.Query = lambda default=None, **k: default


class _Request:
    def __init__(self, headers=None):
        self.headers = {k.lower(): v for k, v in (headers or {}).items()}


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
_resp.Response = object
sys.modules.setdefault("fastapi.responses", _resp)
_static = types.ModuleType("fastapi.staticfiles")


class _StaticFiles:
    def __init__(self, *a, **k):
        pass


_static.StaticFiles = _StaticFiles
sys.modules.setdefault("fastapi.staticfiles", _static)

TMP = tempfile.mkdtemp(prefix="rbe_ga_")
from portable import remove_scratch_db   # noqa: E402
os.environ.pop("DATABASE_URL", None)
os.environ.pop("ADMIN_TOKEN", None)

import db  # noqa: E402
db._SQLITE_PATH = os.path.join(TMP, "scratch.db")
import conversions  # noqa: E402
import network  # noqa: E402
import main  # noqa: E402
import config  # noqa: E402
import costing  # noqa: E402
import gates  # noqa: E402
import haul  # noqa: E402
import zones  # noqa: E402
import here_routing  # noqa: E402

PASS = 0
FAIL = []


def ok(label, cond, extra=""):
    global PASS
    if cond:
        PASS += 1
    else:
        FAIL.append(f"{label} {extra}".strip())


def read(rel):
    return open(os.path.join(ROOT, rel), encoding="utf-8").read()


def hav(a, b):
    lon1, lat1, lon2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371008.8 * math.asin(math.sqrt(h))


def east(p, m):
    return [round(p[0] + m / (111320.0 * math.cos(math.radians(p[1]))), 7), p[1]]


def north(p, m):
    return [p[0], round(p[1] + m / 111320.0, 7)]


remove_scratch_db(db, TMP)
db.init_db(); db.init_network_db(); db.init_taxonomy_db(); db.init_zones_db(); db.init_gates_db()
db.init_weeks_db(); db.init_lookahead_db(); db.init_config_db(); db.init_costing_db()
db.init_tenant()
config.invalidate(); config.seed_from_file(conversions); config.invalidate(); costing.invalidate()

# =========================================================================== #
#  Fixture: a quarry (one gate both ways) and a one-way site (in by the north, #
#  out by the south), each gate 35 m in from its road                          #
# =========================================================================== #
ART = "Artic Tipper (44t)"
LAT = 52.5
db.execute("INSERT INTO locations (id, name, lat, lon, loc_type) VALUES ('L1', 'Kelsey Quarry', ?, -1.0, 'Quarry')", (LAT,))
db.execute("INSERT INTO locations (id, name, lat, lon, loc_type) VALUES ('L2', 'Mill Compound', ?, -0.9, 'Compound')", (LAT,))
db.execute("INSERT INTO routes (id, origin_id, dest_id, material_category, ipt) VALUES ('R1', 'L1', 'L2', 'Small aggregate', 'IPT1')")
RQ = [-1.0, LAT + 0.002]                 # the quarry's road point
GQ = north(RQ, -35)                      # its gate, 35 m in (south)
RIN = [-0.9, LAT + 0.002]                # the site's in-road
GIN = north(RIN, -35)
ROUT = [-0.9, LAT - 0.002]               # the site's out-road
GOUT = north(ROUT, 35)


def haul_zone(name, coords, **kw):
    z = zones.create_zone(name, {"type": "LineString", "coordinates": coords}, kind=zones.HAUL_KIND, affects_routing=True,
                          speed_kph=kw.pop("speed", 10), haul_mode="splice", **kw)
    assert "error" not in z, z
    return z["id"]


ZQ = haul_zone("Quarry access road", [RQ, GQ])                 # drawn road -> gate
ZIN = haul_zone("Site in access road", [GIN, RIN])             # drawn gate -> road (the other way round on purpose)
ZOUT = haul_zone("Site out access road", [ROUT, GOUT])
CLOSURE = zones.create_zone("A closure", {"type": "Polygon", "coordinates": [[[0, 0], [0, 1], [1, 1], [0, 0]]]}, kind="closure")["id"]

# =========================================================================== #
#  1. The column and the gate                                                  #
# =========================================================================== #
ok("⭐ the column is in the DDL (the SQLite rebuild keeps only those) AND ALTERed on an existing database",
   "access_zone_id          TEXT" in db._TENANT_DDL["location_gates"]
   and '("location_gates", "access_zone_id", "TEXT")' in read("backend/db.py"))
ok("⭐ 17 Oct 2026: the gate's shut windows column too — in the DDL AND ALTERed (or the SQLite rebuild drops it)",
   "shut_windows            TEXT" in db._TENANT_DDL["location_gates"]
   and '("location_gates", "shut_windows", "TEXT")' in read("backend/db.py"))
gq = gates.create_gate("L1", "Quarry gate", GQ[1], GQ[0], direction="both", is_default=True, access_zone_id=ZQ, internal_travel_minutes=6)
gin = gates.create_gate("L2", "North gate (in)", GIN[1], GIN[0], direction="access", is_default=True, access_zone_id=ZIN,
                        internal_travel_minutes=3, safety_minutes=4)
gout = gates.create_gate("L2", "South gate (out)", GOUT[1], GOUT[0], direction="egress", is_default=True)
ok("⭐ a gate is created with its access road and reads it back", gq.get("access_zone_id") == ZQ and gin.get("access_zone_id") == ZIN
   and gout.get("access_zone_id") is None, str(gq))
ok("🔴 a zone that is not a haul road, or no zone at all, is refused in words (nothing written)",
   gates.update_gate(gout["id"], access_zone_id=CLOSURE)["error"] == f"{CLOSURE} is not a haul road: a gate's access road is drawn as a haul road"
   and gates.update_gate(gout["id"], access_zone_id="Z999")["error"] == "no zone Z999"
   and gates.create_gate("L2", "x", LAT, -0.9, access_zone_id=CLOSURE).get("error", "").endswith("is drawn as a haul road")
   and gates.get_gate(gout["id"])["access_zone_id"] is None)
ok("...set later by update; blank clears; a PATCH without the field leaves it alone",
   gates.update_gate(gout["id"], access_zone_id=ZOUT)["access_zone_id"] == ZOUT
   and gates.update_gate(gout["id"], note="hello")["access_zone_id"] == ZOUT
   and gates.update_gate(gout["id"], access_zone_id="")["access_zone_id"] is None
   and gates.update_gate(gout["id"], access_zone_id=ZOUT)["access_zone_id"] == ZOUT)
gout = gates.get_gate(gout["id"])

# =========================================================================== #
#  2. Orientation and the leg's order                                          #
# =========================================================================== #
s_out = haul.gate_access_step(gq, "exit")
s_in = haul.gate_access_step(gin, "entry")
ok("⭐ LEAVING by a gate: the step starts AT the gate and runs out to the road (the quarry's was drawn road -> gate)",
   s_out["line"][0] == GQ and s_out["line"][-1] == RQ and s_out["reversed"] is True and s_out["mode"] == "splice"
   and s_out["entry"] == (GQ[1], GQ[0]) and s_out["gate_role"] == "exit", str(s_out["line"]))
ok("⭐ ARRIVING by a gate: the step runs in from the road and ends AT the gate (the in-road was drawn gate -> road)",
   s_in["line"][0] == RIN and s_in["line"][-1] == GIN and s_in["reversed"] is True and s_in["exit"] == (GIN[1], GIN[0]))
ok("...and drawn the other way round it is not reversed",
   haul.gate_access_step(gq, "entry")["reversed"] is False and haul.gate_access_step(gin, "exit")["reversed"] is False)
ok("...35 m long, its speed carried", abs(s_out["length_km"] - 0.035) < 0.0011 and s_out["speed_kph"] == 10)
ok("🔴 no road for a gate without one, a None gate, an inactive road, a road out of its dates, a road set not to route",
   haul.gate_access_step({"id": "x", "lat": 0, "lon": 0}, "exit") is None and haul.gate_access_step(None, "entry") is None
   and (zones.update_zone(ZQ, active=False) or True) and haul.gate_access_step(gq, "exit") is None
   and (zones.update_zone(ZQ, active=True, starts_on="2099-01-01") or True) and haul.gate_access_step(gq, "exit") is None
   and (zones.update_zone(ZQ, starts_on=None, affects_routing=False) or True) and haul.gate_access_step(gq, "exit") is None
   and (zones.update_zone(ZQ, affects_routing=True) or True) and haul.gate_access_step(gq, "exit") is not None)

ZMID = haul_zone("Langton haul road", [[-0.96, LAT], [-0.94, LAT]], speed=20)
haul.attach("R1", ZMID)
# 28 Oct 2026 (task 0a): the public map's haul features say which roads are a gate's own access road (Labels "Few" leaves
# their names off); a haul road no gate owns says false
_HF = {f["properties"]["zone_id"]: f["properties"] for f in network.public_map_data()["features"]
       if f["properties"].get("type") == "Temp Haul Track"}
ok("0a: the map data flags each gate's access road (access_road true) and not a route's own haul road",
   _HF.get(ZQ, {}).get("access_road") is True and _HF.get(ZIN, {}).get("access_road") is True
   and _HF.get(ZOUT, {}).get("access_road") is True and _HF.get(ZMID, {}).get("access_road") is False,
   str({k: v.get("access_road") for k, v in _HF.items()}))
ST = haul.leg_steps("R1", [GQ[0], GQ[1]], [GIN[0], GIN[1]], "loaded", gq, gin)
ok("⭐ THE ORDER on a leg: the leaving gate's road, the route's own haul road, the arriving gate's road",
   [s["zone_id"] for s in ST] == [ZQ, ZMID, ZIN], str([s["zone_id"] for s in ST]))
haul.attach("R1", ZIN)
ok("🔴 a road that is BOTH a gate's access road and attached to the route is run once, as the gate's",
   [s["zone_id"] for s in haul.leg_steps("R1", [GQ[0], GQ[1]], [GIN[0], GIN[1]], "loaded", gq, gin)] == [ZQ, ZMID, ZIN])
haul.detach("R1", ZIN)
ok("...without gates the leg is the route's own roads, exactly as before",
   [s["zone_id"] for s in haul.leg_steps("R1", [GQ[0], GQ[1]], [GIN[0], GIN[1]], "loaded")] == [ZMID])
haul.detach("R1", ZMID)

# =========================================================================== #
#  3. The splice and the bake (HERE stubbed)                                   #
# =========================================================================== #
CALLS = []


def _fake_routes(o_lat, o_lon, d_lat, d_lon, profile, factors=None, avoid_areas=None, alternatives=1, laden=True,
                 via=None, pass_through=False, departure_time=None):   # 29 Oct (D94): the bake now pins a time
    CALLS.append(((o_lat, o_lon), (d_lat, d_lon)))
    return [{"geometry": [[o_lon, o_lat], [d_lon, d_lat]], "distance_km": 10.0, "duration_hr": 0.25, "sections": []}]


_real_routes, _real_conf = here_routing.routes, here_routing.configured
here_routing.routes = _fake_routes
here_routing.configured = lambda: True
try:
    CALLS.clear()
    res = haul.route_with_haul(GQ[1], GQ[0], GIN[1], GIN[0], ART,
                               haul.leg_steps("R1", [GQ[0], GQ[1]], [GIN[0], GIN[1]], "loaded", gq, gin))[0]
    ok("⭐ a leg between two gate roads is ONE HERE call: road end to road end (none from a gate to itself)",
       len(CALLS) == 1 and CALLS[0] == ((RQ[1], RQ[0]), (RIN[1], RIN[0])) and res["haul_calls"] == 1, str(CALLS))
    ok("⭐ ...the line starts AT the leaving gate and ends AT the arriving gate; both roads in its distance and time",
       res["geometry"][0] == GQ and res["geometry"][-1] == GIN and abs(res["distance_km"] - 10.07) < 0.003
       and abs(res["duration_hr"] - (0.25 + 0.07 / 10)) < 0.0006 and res["duration_hr_here"] == 0.25
       and res["haul_zones"] == [ZQ, ZIN], f"{res['geometry'][:2]} {res['distance_km']} {res['duration_hr']}")
    CALLS.clear()
    res2 = haul.route_with_haul(LAT, -1.0, GIN[1], GIN[0], ART, [haul.gate_access_step(gin, "entry")])[0]
    ok("🔴 ...a leg that does NOT start at the road's end still asks HERE for that stretch (the rule is distance, not role)",
       len(CALLS) == 1 and CALLS[0] == ((LAT, -1.0), (RIN[1], RIN[0])) and res2["geometry"][-1] == GIN)
    ok("the same-place distance is 15 m", haul.SAME_POINT_M == 15.0)

    # one-way site through the REAL bake
    CALLS.clear()
    R = db.query("SELECT * FROM routes WHERE id = 'R1'")[0]
    L = {l["id"]: l for l in db.query("SELECT * FROM locations")}
    n1, e1 = network._bake_leg(R, L["L1"], L["L2"], ART, "loaded", conversions.load_factors(), alternatives=1, avoid=[], zone_tag="")
    n2, e2 = network._bake_leg(R, L["L1"], L["L2"], ART, "return", conversions.load_factors(), alternatives=1, avoid=[], zone_tag="")
    G = {g["leg"]: g for g in db.query("SELECT * FROM route_geometry WHERE route_id = 'R1' AND vehicle_profile = ?", (ART,))}
    lo, re_ = json.loads(G["loaded"]["geometry"]), json.loads(G["return"]["geometry"])
    ok("⭐ THE BAKE, loaded: out of the quarry gate along its road, in by the site's NORTH gate along ITS road; tagged with both",
       (n1, e1) == (1, None) and lo[0] == GQ and lo[-1] == GIN and G["loaded"]["haul_zones"] == f"{ZQ},{ZIN}", str(G["loaded"]["haul_zones"]))
    ok("⭐ ...return: out by the site's SOUTH gate along its road, back in by the quarry gate (one-way site, each leg its own road)",
       (n2, e2) == (1, None) and re_[0] == GOUT and re_[-1] == GQ
       and G["return"]["haul_zones"] == f"{ZOUT},{ZQ}", str(G["return"]["haul_zones"]))
    ok("...two HERE calls for the two legs", len(CALLS) == 2)
    ok("⭐ the HERE-call estimate counts the same (one a leg here, not three)",
       haul._here_calls_for([("R1", ART, "loaded"), ("R1", ART, "return")]) == 2)

    # ---- 17 Oct 2026 (D109): a leg whose only drawn roads are its two gate access roads keeps HERE's alternatives ----
    def _fake_alts(o_lat, o_lon, d_lat, d_lon, profile, factors=None, avoid_areas=None, alternatives=1, laden=True,
                   via=None, pass_through=False, departure_time=None):
        CALLS.append(((o_lat, o_lon), (d_lat, d_lon), alternatives))
        return [{"geometry": [[o_lon, o_lat], [(o_lon + d_lon) / 2, (o_lat + d_lat) / 2 + 0.01 * i], [d_lon, d_lat]],
                 "distance_km": 10.0 + i, "duration_hr": 0.25 + 0.05 * i, "sections": []}
                for i in range(max(1, int(alternatives or 1)))]
    here_routing.routes = _fake_alts
    S_OUT, S_IN = haul.gate_access_step(gq, "exit"), haul.gate_access_step(gin, "entry")
    ok("D109: access_roads_only — the leaving gate's road and / or the arriving gate's road, and nothing else",
       haul.access_roads_only([S_OUT, S_IN]) and haul.access_roads_only([S_OUT]) and haul.access_roads_only([S_IN])
       and not haul.access_roads_only([]) and not haul.access_roads_only([S_IN, S_OUT])
       and not haul.access_roads_only([S_OUT, {"zone_id": ZMID, "mode": "splice"}, S_IN])
       and not haul.access_roads_only([{"zone_id": ZMID, "mode": "splice"}]))
    CALLS.clear()
    OPTS = haul.route_with_haul(GQ[1], GQ[0], GIN[1], GIN[0], ART,
                                haul.leg_steps("R1", [GQ[0], GQ[1]], [GIN[0], GIN[1]], "loaded", gq, gin), alternatives=3)
    ok("⭐ D109: a leg between two gate access roads returns HERE's THREE options from ONE call (road end to road end, asked for 3)",
       len(OPTS) == 3 and len(CALLS) == 1 and CALLS[0] == ((RQ[1], RQ[0]), (RIN[1], RIN[0]), 3)
       and all(o["haul_calls"] == 1 for o in OPTS), str(CALLS))
    ok("⭐ D109: ...EACH option is spliced with both access roads: it starts AT the leaving gate, ends AT the arriving gate, "
       "carries both roads' 70 m in its distance and their time, and is tagged with both",
       all(o["geometry"][0] == GQ and o["geometry"][-1] == GIN and o["haul_zones"] == [ZQ, ZIN]
           and abs(o["haul_km"] - 0.07) < 0.002 and len(o["haul_detail"]) == 2 for o in OPTS)
       and [round(o["distance_km"], 2) for o in OPTS] == [10.07, 11.07, 12.07]
       and all(abs(o["duration_hr"] - (o["duration_hr_here"] + 0.07 / 10)) < 0.0006 for o in OPTS),
       str([(o["distance_km"], o["duration_hr"], o["geometry"][:1], o["geometry"][-1:]) for o in OPTS]))
    ok("...in HERE's order, and each option's middle is its own (not three copies of the first)",
       [o["duration_hr_here"] for o in OPTS] == [0.25, 0.3, 0.35]
       and len({json.dumps(o["geometry"]) for o in OPTS}) == 3)
    CALLS.clear()
    _one = haul.route_with_haul(GQ[1], GQ[0], GIN[1], GIN[0], ART,
                                haul.leg_steps("R1", [GQ[0], GQ[1]], [GIN[0], GIN[1]], "loaded", gq, gin), alternatives=1)
    ok("...asked for one option it is the old splice exactly: one option, one call for one",
       len(_one) == 1 and CALLS == [((RQ[1], RQ[0]), (RIN[1], RIN[0]), 1)] and _one[0]["distance_km"] == 10.07)
    haul.attach("R1", ZMID)
    CALLS.clear()
    _mid = haul.route_with_haul(GQ[1], GQ[0], GIN[1], GIN[0], ART,
                                haul.leg_steps("R1", [GQ[0], GQ[1]], [GIN[0], GIN[1]], "loaded", gq, gin), alternatives=3)
    ok("🔴 D109: a leg with a REAL haul road between the gates still returns ONE option, every sub-call asked for one "
       "(the cross product of sub-call alternatives is not comparable: the rule stands)",
       len(_mid) == 1 and _mid[0]["haul_zones"] == [ZQ, ZMID, ZIN] and CALLS and all(c[2] == 1 for c in CALLS), str(CALLS))
    haul.detach("R1", ZMID)
    # through the REAL bake: three rows stored, and a spliced alternative can be made primary
    CALLS.clear()
    db.execute("DELETE FROM route_geometry WHERE route_id = 'R1'")
    n3, e3 = network._bake_leg(R, L["L1"], L["L2"], ART, "loaded", conversions.load_factors(), alternatives=3, avoid=[], zone_tag="")
    _rows = db.query("SELECT alt_index, geometry, distance_km, haul_zones FROM route_geometry WHERE route_id = 'R1' AND "
                     "vehicle_profile = ? AND leg = 'loaded' ORDER BY alt_index", (ART,))
    ok("⭐ D109: THE BAKE stores the three options (alt_index 0, 1, 2), each from gate to gate, each tagged with both roads",
       (n3, e3) == (3, None) and [r_["alt_index"] for r_ in _rows] == [0, 1, 2]
       and all(json.loads(r_["geometry"])[0] == GQ and json.loads(r_["geometry"])[-1] == GIN
               and r_["haul_zones"] == f"{ZQ},{ZIN}" for r_ in _rows), str([(r_["alt_index"], r_["haul_zones"]) for r_ in _rows]))
    _pr = network.promote_alternative("R1", ART, 2, leg="loaded")
    _after = {r_["alt_index"]: r_["distance_km"] for r_ in db.query(
        "SELECT alt_index, distance_km FROM route_geometry WHERE route_id = 'R1' AND vehicle_profile = ? AND leg = 'loaded'", (ART,))}
    ok("⭐ D109: promote_alternative works on a spliced alternative: option 2 becomes primary, the old primary is kept as 2",
       _pr.get("promoted") == 2 and _after == {0: 12.07, 1: 11.07, 2: 10.07}, str(_pr) + str(_after))
    db.execute("DELETE FROM route_geometry WHERE route_id = 'R1'")
    network._bake_leg(R, L["L1"], L["L2"], ART, "loaded", conversions.load_factors(), alternatives=1, avoid=[], zone_tag="")
    _miss = network.promote_alternative("R1", ART, 1, leg="loaded")
    ok("🔴 D109: on an access-road-only leg with one option stored, the miss is a plain one — never \"this leg runs through "
       "haul road(s) … detach the haul road\" (an access road is not to be detached)",
       "error" in _miss and "haul road" not in _miss["error"] and "haul_zones" not in _miss, str(_miss))
    haul.attach("R1", ZMID)
    db.execute("DELETE FROM route_geometry WHERE route_id = 'R1'")
    network._bake_leg(R, L["L1"], L["L2"], ART, "loaded", conversions.load_factors(), alternatives=3, avoid=[], zone_tag="")
    _hm = network.promote_alternative("R1", ART, 1, leg="loaded")
    ok("...while a leg through a REAL haul road still says so, naming only that road (not the gates' access roads)",
       _hm.get("haul_zones") == [ZMID] and "single option" in _hm.get("error", ""), str(_hm))
    haul.detach("R1", ZMID)
    # the sections below read R1 as the first bake left it: both legs, one option each
    db.execute("DELETE FROM route_geometry WHERE route_id = 'R1'")
    here_routing.routes = _fake_routes
    network._bake_leg(R, L["L1"], L["L2"], ART, "loaded", conversions.load_factors(), alternatives=1, avoid=[], zone_tag="")
    network._bake_leg(R, L["L1"], L["L2"], ART, "return", conversions.load_factors(), alternatives=1, avoid=[], zone_tag="")
    ok("D109: the HERE-call estimate is unchanged: alternatives ride on the one middle call",
       haul._here_calls_for([("R1", ART, "loaded"), ("R1", ART, "return")]) == 2)
    _hsrc = read("backend/haul.py")
    ok("D109: the docstring says the one-option rule is for a haul road MID-LEG, and names the exception",
       "Only ONE option is returned whenever a haul road applies MID-LEG" in _hsrc and "def access_roads_only(steps):" in _hsrc
       and "_route_access_alternatives" in _hsrc)
finally:
    here_routing.routes = _real_routes
    here_routing.configured = _real_conf

# ---- the gate-to-face minutes (B5c) ----
ids = network.gate_access_zone_ids()
ok("the gates' access roads, one query", ids == {ZQ, ZIN, ZOUT}, str(ids))
ok("⭐ a leg along gate access roads only does NOT count as 'a drawn road carries the gate-to-face minutes'",
   network.drawn_road_on(({"haul_zones": f"{ZQ},{ZIN}"}, {"haul_zones": f"{ZOUT},{ZQ}"}), ids) is False)
ok("🔴 ...a route's own haul road still does (B5c unchanged), and None rows are skipped",
   network.drawn_road_on(({"haul_zones": f"{ZQ},{ZMID},{ZIN}"}, None), ids) is True
   and network.drawn_road_on(({"haul_zones": ""}, None), ids) is False)
RA = network.route_analysis("R1")
_parts = []


def _walk(x):
    if isinstance(x, dict):
        if "turnaround_parts" in x:
            _parts.append(x["turnaround_parts"])
        for v in x.values():
            _walk(v)
    elif isinstance(x, list):
        for v in x:
            _walk(v)


_walk(RA)
ok("⭐ route_analysis on the baked route: the arriving gate's flat 3 min gate-to-face is CHARGED (source 'flat'), not dropped "
   "because the leg ends along an access road", bool(_parts) and all(p["internal_travel_source"] == "flat"
                                                                      and p["internal_travel_minutes"] == 9.0 for p in _parts), str(_parts)[:300])
_src = read("backend/network.py")
ok("...both readers of the rule use it (route_analysis and the public map), from gate rows already read (no extra query)",
   _src.count("drawn_road_on((lg, rg), access_ids)") == 1 and _src.count("drawn_road_on((loaded, ret), access_ids)") == 1
   and _src.count('access_ids = {g["access_zone_id"] for gl in') == 2)

ok("⭐ 'used by' counts an access road's routes: every route at its gate's site (R1 at both), so the Zones table and the map's "
   "popup never call a gate's road 'on no route'", {k: v for k, v in haul.link_counts().items() if k in (ZQ, ZIN, ZOUT)}
   == {ZQ: 1, ZIN: 1, ZOUT: 1}, str(haul.link_counts()))
haul.attach("R1", ZQ)
ok("...a route that is also attached to it is counted once", haul.link_counts()[ZQ] == 1)
haul.detach("R1", ZQ)

# ---- clearing ----
inv = haul.invalidate_for_zone(ZOUT, dry_run=True)
ok("⭐ a change to the site's out-road clears every leg of every route at the site (here R1's two), dry run first",
   inv["route_ids"] == ["R1"] and inv["leg_count"] == 2 and inv["dry_run"] is True, str(inv)[:200])
ok("...gates.routes_at_location lists the routes starting or ending there", gates.routes_at_location("L2") == ["R1"]
   and gates.routes_at_location("L9") == [])
ok("⭐ a deleted haul road is nobody's access road: clear_access_for_zone returns the gates and blanks them",
   gates.clear_access_for_zone(ZOUT) == [gout["id"]] and gates.get_gate(gout["id"])["access_zone_id"] is None)
_mn = read("backend/main.py")
ok("...the zone DELETE does it (after working out what to clear, before deleting); the gate PATCH reports a re-route",
   "gates_cleared = gates.clear_access_for_zone(zone_id)" in _mn and 'out["access_road_of_gates"] = gates_cleared' in _mn
   # NARROWED 17 Oct 2026 (the review): a CHANGED access road (not merely sent) asks for the re-route
   and 'out["rebake_needed"] = moved or road' in _mn and 'road = changed("access_zone_id")' in _mn
   and "set(gates.routes_at_location(out[\"location_id\"]))" in _mn
   and "access_zone_id: Optional[str] = None" in _mn and "access_zone_id=body.access_zone_id" in _mn)

# =========================================================================== #
#  4. The screens (source)                                                     #
# =========================================================================== #
_fe = read("frontend/index.html")
ok("⭐ the gate form: 'Access road from the public road', a choice of the drawn haul roads or 'None drawn', sent as null when blank",
   "Access road from the public road" in _fe and '<option value="">None drawn</option>' in _fe
   and "(haulRoadList || []).map(z => <option key={z.id} value={z.id}>{z.name}</option>)" in _fe
   and "access_zone_id: gateForm.access_zone_id || null," in _fe and 'access_zone_id: g.access_zone_id || "", shut_windows:' in _fe)
ok("⭐ the gate list says each gate's access road, or 'no access road drawn' in amber",
   "access road: {roadPlates(((haulRoadList || []).find(z => z.id === g.access_zone_id) || {}).name) || zoneName({ kind: HAUL_KIND })}" in _fe   # 24 Nov 2026: road plates (own_look_plates.js); NARROWED 3 Dec 2026 (L4 T42): a nameless road reads its kind, never the zone id
   # NARROWED 22 Oct 2026 (UI fix 7): the gate row's words take the row's 12 px (no 10 px class)
   and '<span className="text-amber-700" data-gate-access-missing={g.id}' in _fe and "no access road drawn" in _fe)
ok("🔴 the word rule on the new text: no bake / geometry / server / endpoint / token",
   not re.search(r"\b(bake[sd]?|geometry|server|endpoint|token)\b",
                 _fe[_fe.index("Access road from the public road"):_fe.index("Access road from the public road") + 900], re.I))

# =========================================================================== #
#  5. The demo package: an access road to every gate                           #
# =========================================================================== #
PKG = json.load(open(os.path.join(ROOT, "demo", "uk-corridor.package.json"), encoding="utf-8"))
T = PKG["tables"]
ZB = {z["id"]: z for z in T["zones"]}
bad = []
for g in T["location_gates"]:
    z = ZB.get(g.get("access_zone_id"))
    if not z or z["kind"] != "haul_road" or not z["affects_routing"] or z["haul_mode"] != "splice":
        bad.append((g["id"], "no haul road"))
        continue
    geo = json.loads(z["geometry"]) if isinstance(z["geometry"], str) else z["geometry"]
    c = geo["coordinates"]
    if len(c) != 2 or abs(hav(c[0], c[1]) - 35) > 0.6 or hav(c[1], (g["lon"], g["lat"])) > 0.5:
        bad.append((g["id"], round(hav(c[0], c[1]), 1), round(hav(c[1], (g["lon"], g["lat"])), 1)))
# RE-PINNED 17 Oct 2026 (demo redesign R2, §3a): 19 gates (the asphalt plant's weighbridge and Welland Ready-Mix's gate);
# their access roads Z023 and Z024; the seven advisory zones of the programme come after them (Z025–Z031)
# RE-PINNED 22 Oct 2026 (abnormal loads, phase 3, D75): 21 gates (the precast works' Works gate and the crane depot's Depot
# gate); their access roads Z025 and Z026; the advisory zones now Z027–Z033
# RE-PINNED 28 Oct 2026 (simulation v2, the Tilton Viaduct site L019: two gates G020 / G021 with access roads Z027 / Z028, four internal roads Z029–Z032, seven routes R044–R050, 942 approved line-months)
# RE-PINNED 29 Oct 2026 (task 3c): 24 — the holding area's entrance (its road is the last zone, Z040, so no id moved)
ok("⭐ THE DEMO: every one of the 24 gates has an access road — a spliced haul road from the road point to the gate, 35 m",
   len(T["location_gates"]) == 24 and not bad, str(bad))
ok("...the old zones keep their ids (Z001-Z005: the two haul roads and three geofences); the access roads are Z006-Z028, "
   "the viaduct site's four internal roads Z029-Z032, the dated zones after them (all advisory but Christmas trading 2027, "
   "which re-routes in its dates since 28 Oct)",
   # NARROWED 12 Nov 2026 (John: "Meant, keep it gone"): Z004 (the Burrough 7.5 t limit) retired, its id burnt; no other id moved
   [z["id"] for z in T["zones"]][:4] == ["Z001", "Z002", "Z003", "Z005"] and "Z004" not in {z["id"] for z in T["zones"]}
   and [ZB[i]["name"] for i in ("Z001", "Z002")] == ["Langton haul road", "Stockpile North haul road"]
   and sorted(g["access_zone_id"] for g in T["location_gates"]) == [f"Z{n:03d}" for n in range(6, 29)] + ["Z040"]
   and all(z["kind"] == "haul_road" and z["haul_mode"] == "internal" and z["location_id"] == "L019" for z in T["zones"] if 29 <= int(z["id"][1:]) <= 32)
   # NARROWED 28 Oct 2026 (the demo narrative's F4): the one exception is Christmas trading 2027, a dated diversion
   and all(z["kind"] != "haul_road" and (not z["affects_routing"]) == (z["name"] != "Market Harborough town centre: Christmas trading 2027")
           for z in T["zones"] if 32 < int(z["id"][1:]) < 40)
   and ZB["Z040"]["name"] == "Billesdon Lane holding area: Lane entrance access road" and ZB["Z040"]["kind"] == "haul_road")
ok("...named for the site and gate, the road named in the note, 10 km/h, no end date",
   all(re.match(r"^.+: .+ access road$", ZB[g["access_zone_id"]]["name"]) for g in T["location_gates"])
   and all(ZB[g["access_zone_id"]]["note"].startswith("Bellmouth off ") for g in T["location_gates"])
   and all(ZB[g["access_zone_id"]]["speed_kph"] == 10 and ZB[g["access_zone_id"]]["ends_on"] is None for g in T["location_gates"]))
_gen = read("backend/tools/make_demo_tenant.py")
ok("the generator's road points cover every gate by (site, gate) and leave residential streets out on purpose",
   _gen.count('): ([-') == 24 and "BELLMOUTH_M = 35.0" in _gen and "residential streets left out on purpose" in _gen)

print()
for f_ in FAIL:
    print("  FAIL:", f_)
print(f"\n{PASS} passed, {len(FAIL)} failed")
import shutil  # noqa: E402
shutil.rmtree(TMP, ignore_errors=True)
sys.exit(1 if FAIL else 0)
