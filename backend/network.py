"""
Dynamic routing network for Wayscope (Phase 0).

Seeds the V2 master (locations + route pairs) into the DB, bakes truck-legal
geometry for a vehicle profile via HERE (cached, route-on-change), and serves
the cached geometry as GeoJSON for the map.
"""
import os
import json
import time
import functools
from datetime import datetime, timezone

import db
import conversions
import here_routing
import stockpiles   # Week 1, Task D2 — the stockpile balance read model
import zones          # Phase 3 — supplies the avoid[areas] the bake path sends to HERE
import route_choice   # 28 Oct 2026 (task 0c) — which stored option a route uses on a day
import haul           # Phase 4 — threads temporary haul roads into the bake path
import road_sections  # 12 Oct 2026 (§2.2d) — the shared-section index, rebuilt when a primary geometry changes
import gates          # Phase 5a — resolves which gate each leg enters and leaves by
import return_journey # 8 Nov 2026 — the charged share of the empty way back (the one carbon rule)
import drivers_hours  # 17 Oct 2026 — trips a lorry a day under the UK drivers' hours (the one rule)

DEFAULT_PROFILE = "Artic Tipper (44t)"
# G2, 16 Sep 2026: the product ships NO network. seed_network(path) loads one from an
# explicit file (a test fixture, a migration tool); with no path it is a no-op, so a
# fresh tenant boots empty. Tenants are populated by tenant_package.import_tenant().
_SEED = None

# map V2 raw materials -> our categories (locations carry raw V2 strings on first seed)
_V2_TO_CAT = {
    "sand": "Small aggregate", "gravel": "Small aggregate",
    "limestone - rockfill": "Large aggregate / ballast",
    "limestone (shale aggregate)": "Small aggregate",
    "imported goods": "General / imported",
}


def _cat(raw):
    return _V2_TO_CAT.get((raw or "").strip().lower())


_known_cats = None


def invalidate_categories():
    """Forget the cached category names. config.save() and config.invalidate() call it, so a
    category added (or removed) on the Config page is known to route validation at once."""
    global _known_cats
    _known_cats = None


def _categories():
    """Our material category names, from the live factors document (cached until the next
    Config save). 14 Oct 2026 (civils materials): until then the cache lived for the whole
    process, so a category added on the Config page stayed unknown here until a restart."""
    global _known_cats
    if _known_cats is None:
        try:
            _known_cats = set(conversions.material_names(conversions.load_factors()))
        except Exception:
            _known_cats = set()
    return _known_cats


def _to_cat(raw):
    """
    Normalise a material string to one of our categories. Accepts either a raw V2
    string ('Limestone - rockfill') or an already-correct category name, so it works
    on both seeded routes and routes authored in the UI. Returns None if neither.
    """
    s = (raw or "").strip()
    if not s:
        return None
    return _cat(s) or (s if s in _categories() else None)


_cols_ensured = False


def _ensure_location_columns():
    """
    Belt-and-braces: make sure the newer location columns exist before we write
    them. The canonical migration is in db.init_network_db() (runs on startup),
    but this guards against a live DB whose 'locations' table predates it, so the
    admin endpoints can't hard-500 on a missing column. Idempotent, runs once.
    """
    global _cols_ensured
    if _cols_ensured:
        return
    for col, typ in (("role", "TEXT"), ("materials", "TEXT"), ("supplies", "TEXT"),
                     ("receives", "TEXT"), ("gate_lat", "REAL"), ("gate_lon", "REAL"),
                     # Week 1, Task D2 - storage on a location. Written only through
                     # stockpiles.set_capacity(); listed here so a live database whose
                     # `locations` predates that migration cannot 500 an admin write.
                     ("capacity_qty", "REAL"), ("capacity_unit", "TEXT"),
                     ("opening_qty", "REAL"),
                     # 14 Oct 2026 (bundle G, W8): the site's CLP cap — set_clp_cap()
                     ("clp_cap_per_day", "REAL"),
                     # 16 Oct 2026 (CLOCS v5 C3): the site's rules for drivers — set_site_rules()
                     ("site_rules", "TEXT"),
                     # 28 Oct 2026 (simulation v2): the speed on the site's internal roads — set_site_speed()
                     ("site_speed_kph", "REAL"),
                     # 29 Oct 2026 (task 3c): the holding area's fields and a site's choice — holding.py
                     ("holding_spaces", "INTEGER"), ("holding_call", "INTEGER"),
                     ("holding_exempt", "TEXT"), ("holding_id", "TEXT")):
        try:
            if db.IS_PG:
                db.execute(f"ALTER TABLE locations ADD COLUMN IF NOT EXISTS {col} {typ}")
            else:
                db.execute(f"ALTER TABLE locations ADD COLUMN {col} {typ}")
        except Exception:
            pass  # already present (or table not created yet — init_network_db handles that)
    _cols_ensured = True


def _coord_or_none(v):
    """Parse an optional gate coordinate. Blank/absent means 'no gate recorded'."""
    if v is None or v == "":
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if -180.0 <= f <= 180.0 else None


# Week 1, Task E/D2. Two new types.
#
#   Railhead   an ORIGIN, exactly like a quarry or a port — material arrives by rail
#               and leaves by road. map/index.html's filterByNode() has the matching
#               rule, and the two must agree or the public map's origin filter and the
#               route authoring disagree about the same location.
#   Stockpile   a DESTINATION by default. It can be switched to 'both' in the form —
#               a stockpile that feeds onward hauls is an origin too — but a stockpile nobody
#               has thought about is somewhere material lands.
#
# This is a DEFAULT for a newly created location, not a constraint: role is a column
# and the form always wins.
# 2026-09-02: 'Rail head' became 'Railhead' (one word, everywhere). Rows written before
# that carry the old spelling until init_weeks_db()'s UPDATE has run against them, and a
# client can still POST the old string. Both are read as the new one; only the new one is
# ever written. Old rows must not vanish from the map or the storage panel in between.
LEGACY_LOC_TYPES = {"Rail head": "Railhead", "rail head": "Railhead"}


def canonical_loc_type(loc_type):
    if loc_type is None:
        return None
    return LEGACY_LOC_TYPES.get(loc_type, LEGACY_LOC_TYPES.get(loc_type.strip(), loc_type))


def _role_for(loc_type):
    t = (canonical_loc_type(loc_type) or "").strip().lower()
    if t in ("quarry", "port", "railhead"):
        return "origin"
    if t in ("compound", "site", "stockpile"):
        return "destination"
    if t == "holding area":              # 29 Oct 2026 (task 3c): never a route's start or end
        return "holding"
    return "both"


def seed_network(path=None):
    """Load a network file (locations + routes) into an EMPTY tenant. No path: no-op."""
    if path is None:
        return False
    if db.count_locations() > 0:
        return False
    net = json.load(open(path, encoding="utf-8"))
    for l in net["locations"]:
        role = _role_for(l.get("loc_type"))
        mats = [_cat(l.get("material"))] if (role in ("origin", "both") and _cat(l.get("material"))) else []
        db.execute(
            # ON CONFLICT names (tenant_id, id) because that is the primary key since
            # Phase 4.5 — 'C01' is only unique within a tenant, and naming (id) alone
            # would no longer match any constraint.
            "INSERT INTO locations (tenant_id, id, name, loc_type, role, materials, lat, lon, material) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (tenant_id, id) DO NOTHING",
            (db.current_tenant(), l["id"], l["name"], l.get("loc_type"), role, json.dumps(mats),
             l["lat"], l["lon"], l.get("material")),
        )
    for r in net["routes"]:
        db.execute(
            # same reasoning as locations above: the key is (tenant_id, id)
            "INSERT INTO routes (tenant_id, id, origin_id, dest_id, long_route_id, material_category, ipt, origin_temp_km) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (tenant_id, id) DO NOTHING",
            (db.current_tenant(), r["id"], r["origin_id"], r["dest_id"], r.get("long_route_id"),
             r.get("material_category"), r.get("ipt"), r.get("origin_temp_km", 0)),
        )
    return True


def backfill_location_roles():
    """Give any location still missing a role one derived from its type/material."""
    for l in db.query("SELECT * FROM locations WHERE tenant_id = ?", (db.current_tenant(),)):
        if l.get("role"):
            continue
        role = _role_for(l.get("loc_type"))
        mats = [_cat(l.get("material"))] if (role in ("origin", "both") and _cat(l.get("material"))) else []
        db.execute("UPDATE locations SET role = ?, materials = ? WHERE tenant_id = ? AND id = ?",
                   (role, json.dumps(mats), db.current_tenant(), l["id"]))


def backfill_supplies_receives():
    """
    Populate locations.supplies / locations.receives for rows that have never had
    them set.

    The V2 seed only ever wrote 'materials' (and only for origins), which left
    'receives' NULL on every location. Since route validity is
    origin.supplies n dest.receives, an empty 'receives' meant no origin/destination
    pair was ever valid and no route could be authored in the UI.

    We derive the missing values from the route network that already exists: a
    location supplies whatever leaves it (plus its own seeded material) and
    receives whatever arrives at it. Fill-only-if-NULL, so anything edited in the
    Locations panel is never clobbered — including a deliberate empty list.
    """
    _ensure_location_columns()
    locs = db.query("SELECT * FROM locations WHERE tenant_id = ?", (db.current_tenant(),))
    if not locs:
        return {"filled": 0}

    sup, rec = {}, {}
    for l in locs:
        c = _to_cat(l.get("material"))
        if c:
            sup.setdefault(l["id"], set()).add(c)
    for r in db.query("SELECT origin_id, dest_id, material_category FROM routes "
                      "WHERE tenant_id = ?", (db.current_tenant(),)):
        c = _to_cat(r.get("material_category"))
        if not c:
            continue
        if r.get("origin_id"):
            sup.setdefault(r["origin_id"], set()).add(c)
        if r.get("dest_id"):
            rec.setdefault(r["dest_id"], set()).add(c)

    filled = 0
    for l in locs:
        lid = l["id"]
        need_s = l.get("supplies") is None
        need_r = l.get("receives") is None
        if not (need_s or need_r):
            continue
        # 'materials' mirrors 'supplies', matching create_location/update_location
        new_s = sorted(sup.get(lid, set()) | set(_loc_list(l, "materials"))) if need_s else None
        new_r = sorted(rec.get(lid, set())) if need_r else None
        db.execute(
            "UPDATE locations SET supplies = ?, receives = ?, materials = ? "
            "WHERE tenant_id = ? AND id = ?",
            (json.dumps(new_s) if need_s else l.get("supplies"),
             json.dumps(new_r) if need_r else l.get("receives"),
             json.dumps(new_s) if need_s else l.get("materials"),
             db.current_tenant(), lid),
        )
        filled += 1
    return {"filled": filled}


_NODE_META = None   # G2: no shipped metadata; apply_node_meta(path) takes an explicit file


def backfill_forecast_ipt():
    """
    Task F, one-off and idempotent. A forecast line written before `ipt` existed gets
    its route's team — but ONLY where the route names exactly one ("IPT5"). A shared
    route reads "IPT3 / IPT6", and nothing on the line says which of the two it is,
    so those stay NULL for a planner to set. Reading data is not guessing; picking one
    half of a shared route would be.
    """
    import access
    filled, left = 0, 0
    routes = {r["id"]: r.get("ipt") for r in db.query(
        "SELECT id, ipt FROM routes WHERE tenant_id = ?", (db.current_tenant(),))}
    for f in db.query("SELECT id, route_id FROM forecasts WHERE tenant_id = ? AND ipt IS NULL",
                      (db.current_tenant(),)):
        one = access.canonical_ipt(routes.get(f["route_id"]))
        if one:
            db.execute("UPDATE forecasts SET ipt = ? WHERE tenant_id = ? AND id = ?",
                       (one, db.current_tenant(), f["id"]))
            filled += 1
        else:
            left += 1
    return {"filled": filled, "left": left}


def apply_node_meta(path=None):
    """
    Write vendor / material detail from a metadata file onto locations that lack it.
    Additive only: a row whose vendor is already set is left alone. No path: no-op.
    (Historically a boot-time salvage of one project's quarry operators; since G2 the
    product ships no such file and this is a tool for an explicit one.)
    """
    if path is None:
        return {"applied": 0, "skipped": 0, "note": "no metadata file given"}
    try:
        with open(path, encoding="utf-8") as f:
            payload = json.load(f)
    except Exception:
        return {"applied": 0, "skipped": 0, "note": "metadata file not present"}

    current = {r["id"]: r for r in db.query(
        "SELECT id, vendor, detail FROM locations WHERE tenant_id = ?", (db.current_tenant(),))}
    applied = skipped = 0
    for row in payload.get("matched", []):
        lid = row.get("location_id")
        cur = current.get(lid)
        if not cur:
            skipped += 1
            continue
        if cur.get("vendor") or cur.get("detail"):
            skipped += 1
            continue
        db.execute("UPDATE locations SET vendor = ?, detail = ? WHERE tenant_id = ? AND id = ?",
                   (row.get("vendor"), row.get("detail"), db.current_tenant(), lid))
        applied += 1
    return {"applied": applied, "skipped": skipped,
            "unmatched": len(payload.get("unmatched", []))}


# --------------------------------------------------------------------------- #
#  Baking (Phase 1-tail Step B: directed legs x HERE alternatives)              #
# --------------------------------------------------------------------------- #
# A route is now baked as two directed legs. 'loaded' runs origin -> destination at
# laden gross weight; 'return' runs destination -> origin at tare weight, which can
# legally use roads the laden truck may not. Each leg keeps up to ALTERNATIVES options
# from HERE, ranked best-first (alt_index 0 is the one the map draws).
LEGS = ("loaded", "return")
ALTERNATIVES = 3

#: 17 Oct 2026 (Route all 502s): seconds one bake batch may spend before it stops starting new
#: legs. The page loops on `remaining`, so a short batch only means one more request; a batch that
#: ran for minutes was cut off by Render with a 502 and the page stopped. The leg in progress always
#: finishes, and every batch does at least one leg, so a slow HERE answer still makes progress.
BAKE_BUDGET_S = 20.0


def _limits_once(fn):
    """17 Oct 2026: run a bake inside limits.checks_batched() — each route it stores is checked
    against the stored lorry limits once, at the end, instead of after every leg. Imported late,
    as _upsert_geom has always done."""
    @functools.wraps(fn)
    def inner(*a, **k):
        import limits as _limits
        with _limits.checks_batched():
            return fn(*a, **k)
    return inner


def _waypoint_full(loc, role="entry", gate_id=None, gate_list=None):
    """
    Which gate answers for this location in one DIRECTION, and why.

    Phase 5a made the access point per-leg and asymmetric. Before it a location had one
    access point used both ways; now it may have several with a direction on each, so
    the question is no longer "where is this site" but "where does a truck ARRIVE here
    (role='entry') / LEAVE here (role='exit')".

    ⚠️ This is the change `_bake_leg` had to absorb. It builds the return leg by
    swapping the endpoints, which is right for one symmetric point per location and
    wrong the moment a gate is one-way: the swap on its own sends the empty truck back
    out through the entry gate. The swap still happens — what flips with it is which
    ROLE each end is asked for.

    The resolution order lives in gates.resolve(), and its last two steps are the legacy
    (gate_lat, gate_lon) pair and the node's own lat/lon. A database with no gate rows
    therefore resolves to exactly the coordinate this returned before 5a, which is what
    keeps every already-baked leg valid on the day this ships.

    `gate_list` is the pre-fetched gate list for this location. The batch bake resolves
    two ends for up to 107 routes; passing it in keeps that one query rather than 214.
    """
    return gates.resolve(loc, role, gate_id, gates=gate_list)


def _waypoint(loc, role="entry", gate_id=None, gate_list=None):
    """The coordinate only. Most call sites want the pair and nothing else."""
    r = _waypoint_full(loc, role, gate_id, gate_list)
    return r["lat"], r["lon"]


def _upsert_geom(route_id, profile, geometry, dist, dur, error, leg="loaded", alt_index=0,
                 zones_applied=None, haul_zones=None, haul_km=None, duration_hr_here=None, avoids=None):
    """
    Cache one baked geometry.

    zones_applied records which zone ids were sent to HERE as avoid[areas] for this
    bake — '' when none were in force, NULL when the row predates Phase 3. That
    distinction is what lets zones.invalidate() be exact about "this leg was routed
    around zone Z" instead of guessing from proximity. Written on every upsert,
    including the error rows, so a failed bake does not leave a stale attribution
    behind from the run before it.

    Phase 4 adds the same idea for haul roads: haul_zones names the roads threaded into
    this leg, and duration_hr_here keeps HERE's own timing next to the adjusted figure in
    duration_hr. Without the raw column an assigned speed would be indistinguishable from
    a road that is genuinely quick, which is exactly the kind of number this codebase has
    been burned by before.
    """
    now = datetime.now(timezone.utc).isoformat()
    # The ON CONFLICT target below has to name the whole primary key, which since
    # Phase 4.5 leads with tenant_id. The DO UPDATE SET deliberately does not touch
    # tenant_id: an upsert re-caches a row, it never moves one between tenants.
    db.execute(
        """
        INSERT INTO route_geometry
            (tenant_id, route_id, vehicle_profile, leg, alt_index, geometry, distance_km,
             duration_hr, computed_at, error, zones_applied, haul_zones, haul_km,
             duration_hr_here, avoids)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (tenant_id, route_id, vehicle_profile, leg, alt_index) DO UPDATE SET
            geometry = EXCLUDED.geometry,
            distance_km = EXCLUDED.distance_km,
            duration_hr = EXCLUDED.duration_hr,
            computed_at = EXCLUDED.computed_at,
            error = EXCLUDED.error,
            zones_applied = EXCLUDED.zones_applied,
            haul_zones = EXCLUDED.haul_zones,
            haul_km = EXCLUDED.haul_km,
            duration_hr_here = EXCLUDED.duration_hr_here,
            avoids = EXCLUDED.avoids
        """,
        (db.current_tenant(), route_id, profile, leg, alt_index, geometry, dist, dur,
         now, error, zones_applied, haul_zones, haul_km, duration_hr_here, avoids),
    )
    # 2026-09-10: new geometry ⇒ the stored Tark Tee check no longer describes this
    # route. Cleared, not recomputed — the check is slow and runs on demand.
    db.execute(
        "UPDATE routes SET restrictions_hits = NULL, restrictions_checked_at = NULL, "
        "restrictions_status = NULL WHERE tenant_id = ? AND id = ?",
        (db.current_tenant(), route_id))
    # 12 Oct 2026 (§2.2d): a new PRIMARY geometry changes which roads are shared, so the
    # section index is rebuilt here. Alternatives are not indexed and do not trigger it.
    if int(alt_index or 0) == 0:
        road_sections._rebuild_quietly("geometry upsert")
        # 13 Oct 2026: the lorry-limits check is a DB read against stored limits (no
        # external call), so it is recomputed for this route straight away.
        # 17 Oct 2026: straight away, or once at the end of the bake that stored it (_limits_once)
        try:
            import limits as _limits
            _limits.check_soon(route_id)
        except Exception as e:
            print("limits: route check not stored:", str(e)[:120])


def clear_geometry(profile=None, leg=None, route_id=None):
    """
    Delete cached geometry so it can be recomputed. All profiles if profile is None.

    2026-09-09: `route_id` scopes the delete to ONE route. Until it existed a vehicle
    profile could be baked onto a single route but never dropped from one, because the
    only delete was network-wide -- so correcting a profile baked onto the wrong route
    meant clearing it from every route that had it and re-baking them all. That is the
    backend half of the Route Management vehicle gap; the other half is that nothing in
    the UI ever offered the choice.

    ⚠️ Deleting a (route, profile) pair deletes BOTH legs and EVERY alternative for it,
    because neither is named in the filter. That is deliberate -- a laden leg with no
    return gives no cycle time, so half a pair is not a state worth being able to reach
    from here -- but it means the caller is spending HERE calls to undo a mistake, and
    route_edit_impact() is what lets it say so first.
    """
    clauses, params = [], []
    if profile:
        clauses.append("vehicle_profile = ?"); params.append(profile)
    if leg:
        clauses.append("leg = ?"); params.append(leg)
    if route_id:
        clauses.append("route_id = ?"); params.append(route_id)
    # tenant_id is baked into the base statement rather than appended as one more
    # optional clause, so the branch where none of the three is given cannot produce an
    # unfiltered DELETE. Its param leads the tuple for the same reason.
    sql = "DELETE FROM route_geometry WHERE tenant_id = ?"
    if clauses:
        sql += " AND " + " AND ".join(clauses)
    db.execute(sql, (db.current_tenant(),) + tuple(params))
    road_sections._rebuild_quietly("geometry clear")     # 12 Oct 2026 (§2.2d)
    return True


def active_avoid():
    """
    (avoid_area_strings, zone_id_tag) for the UNDATED routing zones (28 Oct 2026: dated ones go through route_choice).

    Resolved once per bake run rather than per leg: it costs two queries, and a run that
    re-read it mid-batch could apply different avoid areas to different routes in the
    same batch and leave the network internally inconsistent.

    Returns '' rather than None for the tag when no zones apply — that is a positive
    record of "baked with nothing avoided", which is not the same as the NULL a
    pre-Phase-3 row carries.
    """
    try:
        zs = zones.routing_zones()
    except Exception:
        return [], ""      # zones table may not exist yet on a cold database
    # 28 Oct 2026 (task 0c, the user's Q4): the MAIN line avoids only a routing zone with NO dates (permanent). A dated
    # zone acts in its own dates only, through route_choice (the stored option that misses it, or a way round): before
    # this, the zones in force on the day of the bake shaped the line for every month, before and after the zone.
    zs = [z for z in zs if not (zones._clean_date(z.get("starts_on")) or zones._clean_date(z.get("ends_on")))]
    areas, ids = [], []
    for z in zs:
        bb = zones.bbox_of(z["geometry"])
        if bb:
            areas.append(zones._avoid_str(bb))
            ids.append(z["id"])
    return areas, ",".join(sorted(ids))


def leg_request(r, o, d, leg, gates_by_loc=None, holding_for=None):
    """
    The two ends and the drawn roads of one leg, exactly as the bake asks HERE for them: {"a", "b"} (the resolved
    waypoints, _waypoint_full), "steps" (haul.leg_steps) and "haul_tag". Shared by _bake_leg and
    departure_diagnostics (29 Oct 2026, task 0f-1a), so the departure check replays the bake's own request: it had kept
    routing gate point to gate point with one option after the gate access roads (16 Oct) moved the bake's call.

    ⚠️ Phase 5a: the endpoint swap below is not sufficient on its own. Each end is asked for a different ROLE and a
    different route-selected gate, so a one-way gate system routes out of the exit and into the entry in both directions.
    """
    o_gate, d_gate = r.get("origin_gate_id"), r.get("dest_gate_id")
    if leg == "loaded":
        a, a_role, a_gate = o, "exit", o_gate      # leaves the origin
        b, b_role, b_gate = d, "entry", d_gate     # arrives at the destination
    else:
        a, a_role, a_gate = d, "exit", d_gate      # leaves the destination
        b, b_role, b_gate = o, "entry", o_gate     # arrives back at the origin
    if gates_by_loc is None:
        # 16 Oct 2026: the gates' access roads need the gate ROWS, so a single-route bake fetches them too
        try:
            gates_by_loc = gates.gates_by_location()
        except Exception:
            gates_by_loc = {}
    gbl = gates_by_loc
    a_res = _waypoint_full(a, a_role, a_gate, gbl.get(a.get("id")))
    b_res = _waypoint_full(b, b_role, b_gate, gbl.get(b.get("id")))
    a_row = next((g for g in gbl.get(a.get("id")) or [] if g["id"] == a_res.get("gate_id")), None)
    b_row = next((g for g in gbl.get(b.get("id")) or [] if g["id"] == b_res.get("gate_id")), None)

    # Phase 4: which haul roads this leg runs through, in traversal order. Empty for
    # every route nobody has attached one to, and route_with_haul() then reduces to the
    # plain here_routing.routes() call this used to be — so a network with no haul roads
    # behaves exactly as it did before, same call, same cost.
    # 16 Oct 2026: plus the access road of the gate the leg leaves by (first) and arrives by (last)
    try:
        steps = haul.leg_steps(r["id"], [a_res["lon"], a_res["lat"]], [b_res["lon"], b_res["lat"]], leg, a_row, b_row)
    except Exception:
        steps = []          # route_haul_roads may not exist yet on a cold database
    # 29 Oct 2026 (task 3c): a leg routed THROUGH its holding area — its entrance as a stop before the arrival gate's
    # access road (holding.with_step); only when the caller asks (via_holding), never on a plain bake
    if holding_for:
        import holding as _holding
        steps = _holding.with_step(steps, holding_for)
    return {"a": a_res, "b": b_res, "steps": steps, "haul_tag": ",".join([s["zone_id"] for s in steps])}


def _bake_leg(r, o, d, profile, leg, factors, alternatives=ALTERNATIVES,
              avoid=None, zone_tag=None, gates_by_loc=None, way_round=None, depart_at=None, via_holding=False):
    """
    Route one direction of one route and cache every alternative HERE offers.

    Returns (n_stored, error_or_None). One HTTP call covers all alternatives. Stale
    higher alt_index rows are cleared first, so a re-bake that comes back with fewer
    options doesn't leave orphans behind from the previous run.

    `avoid` is the Phase 3 zone list as HERE 'bbox:w,s,e,n' strings, and `zone_tag` the
    matching zone ids stamped onto every row written. Callers that pass neither get
    today's zones resolved for them — but a batch should resolve once and pass them in,
    so every leg in the run is baked against the same set.

    ⚠️ Phase 5a: the endpoint swap below is no longer sufficient on its own. `a` and `b`
    still swap for the return leg, but each end is now asked for a different ROLE and a
    different route-selected gate, so a one-way gate system routes out of the exit and
    into the entry in both directions. Getting this wrong is invisible in the numbers —
    the route still bakes, it just uses the wrong side of the site.
    """
    if avoid is None and zone_tag is None:
        avoid, zone_tag = active_avoid()
    # 29 Oct 2026 (D94): every bake asks HERE for the same typical weekday hour, never "now" (a batch resolves it once
    # and passes it in, like the zones, so every leg of one run is asked for the same time)
    if depart_at is None:
        depart_at = here_routing.bake_departure_time()
    # 29 Oct 2026 (task 3c): asked to route this leg through its holding area (the Routes page's "Route again")
    import holding as _holding
    hold = None
    if via_holding:
        try:
            hold = _holding.stops(r, leg, _holding.context(factors), profile)
        except Exception:
            hold = None
    req = leg_request(r, o, d, leg, gates_by_loc) if hold is None else leg_request(r, o, d, leg, gates_by_loc, holding_for=hold)
    a_lat, a_lon = req["a"]["lat"], req["a"]["lon"]
    b_lat, b_lon = req["b"]["lat"], req["b"]["lon"]
    steps, haul_tag = req["steps"], req["haul_tag"]

    if way_round is not None:
        # 28 Oct 2026 (task 0c): a WAY ROUND for dated zones — one option, the zones' areas added to the permanent ones,
        # stored at route_choice.WAY_ROUND_BASE with the zone ids in `avoids`. A failure writes NOTHING: an error row
        # at alt 0 would wipe the main line, which every other day of the programme still uses.
        try:
            opts = haul.route_with_haul(a_lat, a_lon, b_lat, b_lon, profile, steps,
                                        factors=factors, avoid_areas=((avoid or []) + way_round["areas"]) or None,
                                        laden=(leg == "loaded"), alternatives=1, departure_time=depart_at)
        except Exception as e:
            return 0, str(e)
        db.execute("DELETE FROM route_geometry WHERE tenant_id = ? AND route_id = ? AND vehicle_profile = ? "
                   "AND leg = ? AND alt_index >= ?",
                   (db.current_tenant(), r["id"], profile, leg, route_choice.WAY_ROUND_BASE))
        res = opts[0]
        _upsert_geom(r["id"], profile, json.dumps(res["geometry"]), res["distance_km"], res["duration_hr"], None,
                     leg=leg, alt_index=route_choice.WAY_ROUND_BASE, zones_applied=zone_tag, haul_zones=haul_tag,
                     haul_km=res.get("haul_km"), duration_hr_here=res.get("duration_hr_here"),
                     avoids=",".join(way_round["ids"]))
        _mark_leg_quietly(r["id"], profile, leg)
        return 1, None
    try:
        opts = haul.route_with_haul(a_lat, a_lon, b_lat, b_lon, profile, steps,
                                    factors=factors, avoid_areas=(avoid or None),
                                    laden=(leg == "loaded"), alternatives=alternatives,
                                    departure_time=depart_at)
    except Exception as e:
        _upsert_geom(r["id"], profile, None, None, None, str(e)[:300], leg=leg, alt_index=0,
                     zones_applied=zone_tag, haul_zones=haul_tag)
        return 0, str(e)
    # 28 Oct 2026 (task 0c): a way round baked for a dated zone (alt_index >= route_choice.WAY_ROUND_BASE) is not
    # HERE's ranking and survives a plain re-route; only HERE's own options past what came back are dropped
    db.execute(
        "DELETE FROM route_geometry WHERE tenant_id = ? AND route_id = ? "
        "AND vehicle_profile = ? AND leg = ? AND alt_index >= ? AND alt_index < ?",
        (db.current_tenant(), r["id"], profile, leg, len(opts), route_choice.WAY_ROUND_BASE),
    )
    for i, res in enumerate(opts):
        _upsert_geom(r["id"], profile, json.dumps(res["geometry"]),
                     res["distance_km"], res["duration_hr"], None, leg=leg, alt_index=i,
                     zones_applied=zone_tag, haul_zones=haul_tag,
                     haul_km=res.get("haul_km"),
                     # None on a leg with no haul road: there was no substitution, so
                     # there is no separate 'before' figure and duration_hr is HERE's own
                     duration_hr_here=res.get("duration_hr_here"))
    _mark_leg_quietly(r["id"], profile, leg)
    return len(opts), None


def _mark_leg_quietly(route_id, profile, leg):
    """29 Oct 2026 (task 3c): after a leg is stored, mark where it stops at a holding area (holding.mark_leg). Pure
    geometry over the stored rows; never fails a bake."""
    try:
        import holding as _holding
        _holding.mark_leg(route_id, profile, leg)
    except Exception as e:
        print(f"holding: {route_id} {profile} {leg} not marked: {e}")


def bake_todo(profile=DEFAULT_PROFILE, legs=LEGS):
    """23 Nov 2026 (the "Working" list): how many (route, leg) pairs a run of bake_batch would work through for this
    lorry type: the same two reads bake_batch makes its list from, and no router call. Route all's line reads
    "62 of 188 legs" from it."""
    all_routes = db.query("SELECT id FROM routes WHERE tenant_id = ? ORDER BY id", (db.current_tenant(),))
    attempted = {(g["route_id"], g["leg"]) for g in db.query(
        "SELECT route_id, leg FROM route_geometry WHERE tenant_id = ? AND vehicle_profile = ?",
        (db.current_tenant(), profile))}
    return sum(1 for r in all_routes for leg in legs if (r["id"], leg) not in attempted)


# 12 Oct 2026 (the review and fix pass): every leg the batch upserts marks the shared-section
# index dirty and it is rebuilt ONCE when the batch ends — it used to be rebuilt after every
# primary upsert, about 25 full rebuilds a batch
@_limits_once                                  # 17 Oct 2026: one lorry-limits check a route
@road_sections.rebuild_once("bake batch")
def bake_batch(profile=DEFAULT_PROFILE, limit=25, legs=LEGS, alternatives=ALTERNATIVES,
               budget_s=None):
    """
    Route up to `limit` not-yet-attempted (route, leg) pairs for a profile and cache
    the geometry. Idempotent — call repeatedly until 'remaining' is 0. To recompute
    existing routes, clear_geometry() first.

    17 Oct 2026: `budget_s` (the endpoint passes BAKE_BUDGET_S) stops the batch starting
    another leg once that many seconds have gone, so one request never runs long enough
    for Render to cut it off. `remaining` counts what was not reached either way, and
    `stopped_for_time` says the budget, not `limit`, ended it.

    `limit` counts legs, not routes. A full network of 107 routes over both legs is 214
    legs. ⚠️ Since Phase 4 a leg is no longer necessarily ONE HERE call: a leg spliced
    through N haul roads costs N+1, because each drawn stretch breaks the HERE request in
    two. The batch reports `here_calls` alongside `baked` for that reason — on a network
    with no haul roads the two still match, as they always did.

    Every leg in one call is baked against the same set of zone avoid-areas, resolved
    once at the top. Across repeated calls it can change — someone can draw a zone
    halfway through a bake — so the applied set is stamped on each row and reported back
    as `zones_applied`, rather than assumed uniform across the network.
    """
    if not here_routing.configured():
        return {"error": "HERE_API_KEY not set on the server", "baked": 0, "remaining": None}

    all_routes = db.query("SELECT * FROM routes WHERE tenant_id = ? ORDER BY id",
                          (db.current_tenant(),))
    attempted = {(g["route_id"], g["leg"]) for g in db.query(
        "SELECT route_id, leg FROM route_geometry WHERE tenant_id = ? AND vehicle_profile = ?",
        (db.current_tenant(), profile))}
    todo = [(r, leg) for r in all_routes for leg in legs
            if (r["id"], leg) not in attempted]

    locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?",
                                        (db.current_tenant(),))}
    factors = conversions.load_factors()
    avoid, zone_tag = active_avoid()
    depart = here_routing.bake_departure_time()   # D94: one pinned time for the whole run
    # Phase 5a: one query for every gate in the tenant, resolved per leg below. Asking
    # per route would be 214 queries a run for data that fits in one.
    try:
        gates_by_loc = gates.gates_by_location()
    except Exception:
        gates_by_loc = {}   # location_gates may not exist yet on a cold database
    baked = errors = 0
    haul_legs = here_calls = refused = 0
    samples = []
    blocked_routes = []
    t0 = time.monotonic()
    done = 0
    stopped_for_time = False
    for r, leg in todo[:limit]:
        if budget_s is not None and done and time.monotonic() - t0 >= budget_s:
            stopped_for_time = True
            break
        done += 1
        o = locs.get(r["origin_id"]); d = locs.get(r["dest_id"])
        if not o or not d:
            _upsert_geom(r["id"], profile, None, None, None,
                         "missing origin/destination coordinates", leg=leg, alt_index=0,
                         zones_applied=zone_tag)
            errors += 1
            continue
        # B2: a route whose selected gate has been deactivated is refused, and the
        # refusal names the gate. Written into route_geometry.error rather than merely
        # skipped, so the route list shows it as unbakeable with a reason instead of
        # looking like it was simply never reached in the batch.
        blockers = gates.bake_blockers(r, o, d, gates_by_loc)
        if blockers:
            msg = "gate unavailable: " + "; ".join(blockers)
            _upsert_geom(r["id"], profile, None, None, None, msg[:300], leg=leg,
                         alt_index=0, zones_applied=zone_tag)
            refused += 1
            if r["id"] not in blocked_routes:
                blocked_routes.append(r["id"])
            if len(samples) < 5:
                samples.append(f"{r['id']}/{leg}: {msg[:100]}")
            continue
        here_calls += haul._here_calls_for([(r["id"], profile, leg)])
        n, err = _bake_leg(r, o, d, profile, leg, factors, alternatives,
                           avoid=avoid, zone_tag=zone_tag, gates_by_loc=gates_by_loc, depart_at=depart)
        if err:
            errors += 1
            if len(samples) < 5:
                samples.append(f"{r['id']}/{leg}: {err[:100]}")
        else:
            baked += 1
            row = db.query("SELECT haul_zones FROM route_geometry WHERE tenant_id = ? AND "
                           "route_id = ? AND vehicle_profile = ? AND leg = ? AND alt_index = 0",
                           (db.current_tenant(), r["id"], profile, leg))
            if row and (row[0].get("haul_zones") or ""):
                haul_legs += 1
    remaining = max(0, len(todo) - done)
    if not remaining and done:
        route_choice.refresh_quietly("Route all")        # 28 Oct 2026 (task 0c): the options may have changed
    return {"profile": profile, "baked": baked, "errors": errors,
            "remaining": remaining, "legs": list(legs), "error_samples": samples,
            # 17 Oct 2026: legs this batch reached (baked + errors + refused), and whether
            # the time budget ended it before `limit` did
            "attempted": done, "stopped_for_time": stopped_for_time,
            "seconds": round(time.monotonic() - t0, 1),
            "zones_applied": [z for z in zone_tag.split(",") if z],
            "departure_time": depart,
            "avoid_areas": avoid,
            # Phase 5a (B2): legs not attempted because a selected gate is deactivated
            # or gone. Counted apart from `errors` — a refusal is a state someone can
            # fix in the UI, a HERE failure is not, and lumping them together loses that.
            "gate_refused": refused,
            "gate_blocked_routes": blocked_routes,
            # Phase 4: `limit` still counts LEGS, but a leg is no longer one HERE call.
            # A spliced haul road costs one extra call per road on that leg, so this
            # batch may have spent more requests than it baked legs. Reported rather
            # than left for someone to discover in the HERE bill.
            "haul_legs": haul_legs,
            "here_calls": here_calls}


def routes_geojson(profile=DEFAULT_PROFILE, leg="loaded", alt_index=0):
    """
    Cached routes for a profile as a GeoJSON FeatureCollection (map source).

    A route now holds up to six geometries per profile (2 legs x 3 alternatives), so the
    map has to be told which one to draw or it would stack them all on top of each
    other. Default is the laden first-choice route, which is the one the network is
    planned around.
    """
    locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?",
                                        (db.current_tenant(),))}
    geoms = {g["route_id"]: g for g in db.query(
        "SELECT * FROM route_geometry WHERE tenant_id = ? AND vehicle_profile = ? AND leg = ? "
        "AND alt_index = ?", (db.current_tenant(), profile, leg, alt_index))}
    feats = []
    for r in db.query("SELECT * FROM routes WHERE tenant_id = ? ORDER BY id",
                      (db.current_tenant(),)):
        g = geoms.get(r["id"])
        o = locs.get(r["origin_id"], {}); d = locs.get(r["dest_id"], {})
        props = {
            "route_id": r["id"], "long_route_id": r["long_route_id"],
            "origin": o.get("name"), "dest": d.get("name"),
            "origin_id": r["origin_id"], "dest_id": r["dest_id"],
            "material_category": r["material_category"], "ipt": r["ipt"],
            "vehicle_profile": profile, "leg": leg, "alt_index": alt_index,
        }
        if g and g["geometry"]:
            props.update({"distance_km": g["distance_km"], "duration_hr": g["duration_hr"],
                          "failed": False})
            feats.append({"type": "Feature", "properties": props,
                          "geometry": {"type": "LineString",
                                       "coordinates": json.loads(g["geometry"])}})
        elif g and g["error"] and o and d:
            # HERE couldn't route this pair. Previously the route simply vanished from
            # the map, which looks exactly like 'not baked yet' — so a genuinely
            # impossible haul was invisible. Emit a straight origin-to-destination line
            # flagged failed, for the frontend to draw dashed.
            props.update({"distance_km": None, "duration_hr": None,
                          "failed": True, "error": g["error"]})
            # drawn in this leg's own direction, so the failed line starts and ends at
            # the gates the bake would actually have used rather than at a symmetric
            # pair that may be on the wrong side of both sites
            if leg == "loaded":
                a_lat, a_lon = _waypoint(o, "exit", r.get("origin_gate_id"))
                b_lat, b_lon = _waypoint(d, "entry", r.get("dest_gate_id"))
            else:
                a_lat, a_lon = _waypoint(d, "exit", r.get("dest_gate_id"))
                b_lat, b_lon = _waypoint(o, "entry", r.get("origin_gate_id"))
            feats.append({"type": "Feature", "properties": props,
                          "geometry": {"type": "LineString",
                                       "coordinates": [[a_lon, a_lat], [b_lon, b_lat]]}})
    return {"type": "FeatureCollection", "features": feats}


#: what the public map calls each direction. Its layer ids and toggles predate the
#: network's loaded/return vocabulary, so the mapping is done here rather than renaming
#: half the map's controls.
_PUBLIC_LEG_TYPE = {"loaded": "Inbound Highway", "return": "Outbound Highway"}


def public_map_data(profile=None):
    """
    One FeatureCollection for the public map: route lines plus location markers.

    This replaces map/data/a1_data.js, a 4 MB static file keyed to the 69 legacy route
    ids. Measured overlap between those ids and the routing network was 0, so once
    forecasts were re-authored against network routes the map would have painted nothing.

    Vehicle choice is "whichever is baked, labelled": the default profile where it has
    geometry, otherwise any profile that does, with the vehicle named in vehicle_profile
    and in the popup. Different vehicles genuinely route differently, so a map that
    silently mixed them without saying so would be misleading; naming it is the honest
    version of showing as much of the network as possible mid-bake.

    Both legs are emitted. The map's layer ids and toggles are older than the network's
    loaded/return naming, so they are mapped to 'Inbound Highway' / 'Outbound Highway'.

    Temp Haul Track output returned in Phase 4 and is a real drawn polyline: the haul
    road as somebody clicked it onto the map, not a straight line of origin_temp_km
    length. It is emitted as type 'Temp Haul Track' features carrying the assigned speed,
    the drawn length and the routes attached, which is what re-enables the map sidebar
    toggle that has been disabled and labelled '(Phase 4)' since Phase 2 step 2.

    The 97 legacy haul segments went with a1_data.js and are not recoverable — these are
    only the roads drawn since.
    """
    factors = conversions.load_factors()
    # 17 Oct 2026 (the user): trips a lorry a day under the UK drivers' hours — drivers_hours.lorry_day, the one rule
    shift_hr, _capped = drivers_hours.shift_hours(factors)

    locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?",
                                        (db.current_tenant(),))}
    try:
        map_gates = gates.gates_by_location()
    except Exception:
        map_gates = {}   # location_gates may not exist yet on a cold database
    # 16 Oct 2026: the gates' access roads (no extra query) — they do not carry gate-to-face minutes
    access_ids = {g["access_zone_id"] for gl in map_gates.values() for g in gl if g.get("access_zone_id")}

    # every primary-option geometry, in one query rather than per route
    geo = {}
    for g in db.query("SELECT * FROM route_geometry WHERE tenant_id = ? AND alt_index = 0",
                      (db.current_tenant(),)):
        geo.setdefault(g["route_id"], {}).setdefault(g["vehicle_profile"], {})[g["leg"]] = g

    # disciplines actually forecast on each route, for the map's discipline filter.
    # A route can carry several -- that is the point of the widened key -- so this is a
    # list per route and the map filters with an `in` expression, not an equality.
    disc = {}
    try:
        for r in db.query("SELECT DISTINCT route_id, discipline FROM forecasts "
                          "WHERE tenant_id = ? AND status = 'Approved' AND discipline <> ''",
                          (db.current_tenant(),)):
            disc.setdefault(r["route_id"], []).append(r["discipline"])
    except Exception:
        pass   # forecasts table may not exist yet on a cold database

    feats = []
    for r in db.query("SELECT * FROM routes WHERE tenant_id = ? ORDER BY id",
                      (db.current_tenant(),)):
        per_profile = geo.get(r["id"], {})
        if not per_profile:
            continue                      # not baked: nothing honest to draw
        want = profile or DEFAULT_PROFILE
        used = want if want in per_profile else sorted(per_profile)[0]
        legs = per_profile[used]

        o = locs.get(r["origin_id"], {}) or {}
        d = locs.get(r["dest_id"], {}) or {}

        loaded, ret = legs.get("loaded"), legs.get("return")
        load_m, unload_m = _turnaround_minutes(used, factors)
        cycle_hr = trips = None
        if loaded and loaded["duration_hr"]:
            out_hr = loaded["duration_hr"]
            back_hr = (ret["duration_hr"] if ret and ret["duration_hr"] else out_hr)
            # the public map's cycle must be the SAME total route_analysis() computes,
            # from the same function. Two places adding up the same components is the
            # exact shape of the 125% disagreement recorded at main.py:588.
            has_drawn_road = drawn_road_on((loaded, ret), access_ids)
            _parts = _turnaround_parts(
                used, factors, origin=o, dest=d, route=r,
                has_drawn_road=has_drawn_road,
                gates_by_loc=map_gates)
            cycle_hr = out_hr + back_hr + _parts["turnaround_hr"]
            # 17 Oct 2026: route_analysis's own rule and split (drivers_hours), so the map and the Routes page agree
            trips = drivers_hours.lorry_day(shift_hr, *drivers_hours.split_cycle(out_hr, back_hr, _parts))["trips"]

        for leg_name, g in (("loaded", loaded), ("return", ret)):
            if not g or not g["geometry"]:
                continue
            feats.append({
                "type": "Feature",
                "properties": {
                    "route_id": r["id"],
                    "type": _PUBLIC_LEG_TYPE[leg_name],
                    "leg": leg_name,
                    "origin": o.get("name"), "dest": d.get("name"),
                    "origin_id": r["origin_id"], "dest_id": r["dest_id"],
                    "ipt": r["ipt"] or "",
                    "material_category": r["material_category"] or "",
                    "vehicle_profile": used,
                    "profile_is_fallback": used != want,
                    "baked_profiles": sorted(per_profile),
                    "distance_km": g["distance_km"],
                    "duration_hr": g["duration_hr"],
                    "cycle_hr": round(cycle_hr, 2) if cycle_hr else None,
                    "trips_per_day": trips,
                    "disciplines": sorted(disc.get(r["id"], [])),
                    # 12 Oct 2026 (map review §2.5 row 2): the route's typed daily cap, so
                    # the public map can show a plan against it as a planning flag. On BOTH
                    # legs (a filter on either must find it); None when nobody typed one.
                    "max_vehicles_per_day": r.get("max_vehicles_per_day"),
                    # 16 Oct 2026 (CLOCS v5 C2, §5.6f): why this route and the permitted diversions, as
                    # typed, for the route card; None when nobody typed them. On both legs, like the cap.
                    "route_reason": r.get("route_reason"),
                    "permitted_deviations": r.get("permitted_deviations"),
                    # 29 Oct 2026 (task 3c): where this leg stops at a holding area (holding.mark_leg): the holding
                    # area, its name, the km along the line (None = the line does not pass it: drawn straight), the
                    # stored time from the stop to the gate. None on a leg that does not stop.
                    "holding_id": g.get("holding_id"),
                    "holding_name": ((locs.get(g.get("holding_id")) or {}).get("name") if g.get("holding_id") else None),
                    "holding_at_km": g.get("holding_at_km"),
                    "holding_tail_hr": g.get("holding_tail_hr"),
                    "holding_straight": bool(g.get("holding_id") and g.get("holding_at_km") is None),
                },
                "geometry": {"type": "LineString",
                             "coordinates": json.loads(g["geometry"])},
            })

    # 28 Oct 2026 (task 0c): a dated zone's DIVERSIONS, one feature per (route, leg, stored option) in use on the
    # profile the map draws, with the months it is used in (any working day) and its dates. The map swaps the
    # route's leg for this line in those months only. Type 'Diversion', and no origin / dest keys: populateFilters()
    # sweeps those, and the layers draw by type, so a diversion is never drawn as a route of its own.
    try:
        feats.extend(_diversion_features(geo, profile))
    except Exception as e:
        print("map data: diversions left out:", str(e)[:160])
    # 5 Nov 2026 (task 0d-2, Q15 = P2): the busy-hours roads in use, type 'BusyHours' (no origin / dest keys, no layer
    # draws the type by itself): the map draws one only while its route is picked, with its hours, and the route card
    # says it in one line. Flow lanes and the busiest-roads view stay on the main road (Q16).
    try:
        feats.extend(_busy_features(geo, profile))
    except Exception as e:
        print("map data: peak-hour roads left out:", str(e)[:160])

    # Phase 4: temporary haul roads, drawn as themselves. Only those in force and
    # affecting routing — a haul road that is inactive, out of date range or flagged
    # advisory is not carrying trucks, and a public map that drew it anyway would say a
    # road is open when it is not.
    try:
        counts = haul.link_counts()
        # 28 Oct 2026 (task 0a): a gate's own access road is flagged, so the public map's Labels "Few" leaves its name off
        access = {g["access_zone_id"] for g in db.query(
            "SELECT access_zone_id FROM location_gates WHERE tenant_id = ? AND access_zone_id IS NOT NULL",
            (db.current_tenant(),)) if g.get("access_zone_id")}
        for z in zones.haul_roads():
            line = zones.as_line(z["geometry"])
            if not line:
                continue
            feats.append({
                "type": "Feature",
                "properties": {
                    "type": "Temp Haul Track",
                    "zone_id": z["id"], "name": z["name"],
                    "speed_kph": z["speed_kph"],
                    "length_km": z["length_km"],
                    "routes_attached": counts.get(z["id"], 0),
                    "access_road": z["id"] in access,
                    "starts_on": z["starts_on"], "ends_on": z["ends_on"],
                    "note": z["note"] or "",
                },
                "geometry": {"type": "LineString", "coordinates": line},
            })
    except Exception:
        pass   # zones/route_haul_roads may not exist yet on a cold database

    # Week 1, Task D2 — the stock figure the public map's popup shows.
    #
    # ONE balances() call for the current month, mapped by location, rather than one per
    # marker: popup_summary() re-reads every table each time it is called and 27 of those
    # on a page load is 27 passes over forecast_weeks for a two-number string.
    #
    # ⚠️ Both numbers or neither. The popup prints 'Stock 1 240 t / 3 000 t' only when a
    # capacity has been recorded — half that sentence reads as a stockpile with no limit.
    stock = {}
    try:
        import datetime as _dt
        _mi = ((_dt.date.today().year - stockpiles.START_YEAR) * 12
               + _dt.date.today().month)
        if _mi >= 1:
            for sp in stockpiles.balances(_mi, _mi)["stockpiles"]:
                if sp["capacity_qty"] is None or not sp["weeks"]:
                    continue
                last = sp["weeks"][-1]
                # 27 Oct 2026 (stockpile forecast, D9 a + i): this layer is PUBLIC, so the gauge
                # reads the forecast capped at the capacity ("full"), never a pile over it — a pile
                # over capacity is a site matter. Staff read the real figure from the timeline.
                stock[sp["location_id"]] = {
                    "capacity_qty": sp["capacity_qty"],
                    "capacity_unit": sp["capacity_unit"],
                    "stock_balance": min(last["balance_end"], sp["capacity_qty"]),
                    "stock_over": False,
                    "stock_full": bool(last["balance_end"] >= sp["capacity_qty"]),
                    "stock_basis": "forecast" if sp.get("forecast") else "recorded",
                }
    except Exception:
        pass   # forecast_weeks / stockpile_weeks may not exist yet on a cold database

    # location markers. aux_info keeps the shape the map's popup already expects, and is
    # now built from the vendor/detail salvaged out of a1_data.js before it was retired.
    for l in db.query("SELECT * FROM locations WHERE tenant_id = ? ORDER BY id",
                      (db.current_tenant(),)):
        aux = ""
        if l.get("vendor"):
            aux += f"<p style='margin:4px 0;'><b>Vendor:</b> {l['vendor']}</p>"
        if l.get("detail"):
            aux += f"<p style='margin:4px 0;'><b>Detail:</b> {l['detail']}</p>"
        # 🔴 The marker is the SITE, at the site's own coordinate — never a gate.
        #
        # This used to call _waypoint(), which resolves to the access point. That was
        # invisible while almost no location had a gate recorded, and wrong the moment
        # one did: creating a gate visibly moved the quarry on the public map. A site
        # marker that walks to wherever someone last clicked a gate is not a site
        # marker. Gates are their own features below, drawn as their own layer.
        #
        # Consequence, and it is correct rather than a defect: a route line now starts
        # at the gate dot and not at the site marker, because that is where the truck
        # actually joins the road. The two being in different places is the information.
        lat, lon = float(l["lat"]), float(l["lon"])
        feats.append({
            "type": "Feature",
            "properties": {
                "type": "Node",
                "id": l["id"],
                # the map disambiguates nothing itself, and C01/C02 are both called
                # two sites with one name, so the id rides along in the label
                "name": l["name"],
                "node_type": canonical_loc_type(l.get("loc_type")) or "Other",
                "material": l.get("material") or "",   # popup calls .toLowerCase() on this
                "ipt": "",
                "vendor": l.get("vendor") or "",
                "aux_info": aux,
                # 29 Oct 2026 (task 3c): a holding area names the sites whose lorries call off through it; its spaces
                "holding_served": (" and ".join(sorted(x["name"] for x in locs.values() if x.get("holding_id") == l["id"]))
                                   if canonical_loc_type(l.get("loc_type")) == "Holding area" else None),
                "holding_spaces": (l.get("holding_spaces") if canonical_loc_type(l.get("loc_type")) == "Holding area" else None),
                # absent unless a capacity is recorded — see the note above
                **stock.get(l["id"], {}),
            },
            "geometry": {"type": "Point", "coordinates": [lon, lat]},
        })

    # Phase 5a — gates as their own features, so the map can draw the access points
    # separately from the sites they belong to. Reference geometry: nothing here
    # changes routing, and a map with the gate layer switched off is the map as it was.
    #
    # Deactivated gates are emitted too, flagged rather than dropped. A gate that has
    # been turned off is why a route refuses to bake, and a planner looking at the map
    # to work out why needs to see it — an absent dot explains nothing.
    try:
        for g in gates.list_gates():
            loc = locs.get(g["location_id"], {}) or {}
            feats.append({
                "type": "Feature",
                "properties": {
                    "type": "Gate",
                    "gate_id": g["id"],
                    "name": g["name"] or g["id"],
                    "location_id": g["location_id"],
                    # NOT called 'origin' or 'dest': populateFilters() on the map sweeps
                    # every feature for those two keys to build its dropdowns, and a gate
                    # is not a routable endpoint
                    "location_name": loc.get("name") or g["location_id"],
                    "direction": g["direction"],
                    "active": bool(g["active"]),
                    "is_default": bool(g["is_default"]),
                    "safety_minutes": g.get("safety_minutes"),
                    "internal_travel_minutes": g.get("internal_travel_minutes"),
                },
                "geometry": {"type": "Point",
                             "coordinates": [float(g["lon"]), float(g["lat"])]},
            })
    except Exception:
        pass   # location_gates may not exist yet on a cold database

    return {"type": "FeatureCollection", "features": feats}


def _diversion_features(geo_primary, profile=None):
    """public_map_data's diversion features (see there). `geo_primary` = its alt-0 rows, for the profile choice."""
    rows = [r for rs in route_choice._rows_by_route().values() for r in rs
            if r.get("reason_kind") == "zone" and r.get("status") == "in_use" and int(r.get("alt_index") or 0)]
    if not rows:
        return []
    want = profile or DEFAULT_PROFILE
    names = {z["id"]: z.get("name") for z in zones.list_zones()}
    groups = {}
    for r in rows:
        per = geo_primary.get(r["route_id"]) or {}
        if not per:
            continue
        used = want if want in per else sorted(per)[0]
        if r.get("vehicle_profile") not in (None, "", used):
            continue
        k = (r["route_id"], r["leg"], int(r["alt_index"]), used)
        groups.setdefault(k, []).append(r)
    out = []
    for (rid, leg, alt, used), rs in sorted(groups.items()):
        g = db.query("SELECT geometry, distance_km, duration_hr FROM route_geometry WHERE tenant_id = ? AND route_id = ? "
                     "AND vehicle_profile = ? AND leg = ? AND alt_index = ? AND geometry IS NOT NULL",
                     (db.current_tenant(), rid, used, leg, alt))
        if not g:
            continue
        months = sorted({m for r in rs for m in route_choice.months_of(r.get("starts_on"), r.get("ends_on"))})
        zids = sorted({z for r in rs for z in (r.get("reason_ref") or "").split(",") if z})
        out.append({
            "type": "Feature",
            "properties": {
                "type": "Diversion", "route_id": rid, "leg": leg, "alt_index": alt, "vehicle_profile": used,
                "months": months,
                "periods": [{"from": r.get("starts_on"), "to": r.get("ends_on")} for r in rs],
                "zones": zids, "because": [names.get(z) or z for z in zids],
                "distance_km": g[0]["distance_km"], "duration_hr": g[0]["duration_hr"],
                "main_km": ((geo_primary.get(rid) or {}).get(used, {}).get(leg) or {}).get("distance_km"),
            },
            "geometry": {"type": "LineString", "coordinates": json.loads(g[0]["geometry"])},
        })
    return out


def _busy_features(geo_primary, profile=None):
    """public_map_data's busy-hours features: one per (route, leg, hours) in use on the profile the map draws."""
    rows = [r for rs in route_choice._rows_by_route().values() for r in rs
            if r.get("reason_kind") == "peak" and r.get("status") == "in_use" and int(r.get("alt_index") or 0)]
    out = []
    want = profile or DEFAULT_PROFILE
    for r in sorted(rows, key=lambda r: (r["route_id"], r.get("hours_from") or "", r["leg"])):
        per = geo_primary.get(r["route_id"]) or {}
        if not per:
            continue
        used = want if want in per else sorted(per)[0]
        if r.get("vehicle_profile") not in (None, "", used):
            continue
        g = db.query("SELECT geometry, distance_km FROM route_geometry WHERE tenant_id = ? AND route_id = ? AND "
                     "vehicle_profile = ? AND leg = ? AND alt_index = ? AND geometry IS NOT NULL",
                     (db.current_tenant(), r["route_id"], used, r["leg"], int(r["alt_index"])))
        if not g:
            continue
        out.append({
            "type": "Feature",
            "properties": {
                "type": "BusyHours", "route_id": r["route_id"], "leg": r["leg"], "alt_index": int(r["alt_index"]),
                "from": r.get("hours_from"), "to": r.get("hours_to"), "distance_km": g[0]["distance_km"],
                "main_km": ((geo_primary.get(r["route_id"]) or {}).get(used, {}).get(r["leg"]) or {}).get("distance_km"),
            },
            "geometry": {"type": "LineString", "coordinates": json.loads(g[0]["geometry"])},
        })
    return out


def route_alternatives_geojson(profile=None):
    """
    Every NON-primary baked option, as its own FeatureCollection.

    ⚠️ DELIBERATELY NOT PART OF public_map_data(). That endpoint's FeatureCollection
    is walked per-feature by five separate things on the map — the KPI count, the
    route filters, buildRouteInfo(), the forecast timeline's is_forecast stamping,
    and the route-highlight lookup — and every one of them matches on
    "LineString with a route_id". Adding alternatives to it would make a route's
    distance jump to whichever option happened to be longest, double-count the
    forecast volumes, and paint alternatives as forecast routes.
    Zones were kept out of that endpoint for exactly this reason in Phase 3; the
    same reasoning applies here.

    So this is a second endpoint and a second source, and nothing that reads the
    main one can see it.

    Both legs, every alt_index >= 1. Routes with a haul road attached have no
    alternatives at all — a known Phase 4 consequence, not a gap here.
    """
    locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?",
                                        (db.current_tenant(),))}
    routes = {r["id"]: r for r in db.query("SELECT * FROM routes WHERE tenant_id = ?",
                                           (db.current_tenant(),))}
    rows = db.query(
        "SELECT * FROM route_geometry WHERE tenant_id = ? AND alt_index > 0 "
        "ORDER BY route_id, vehicle_profile, leg, alt_index",
        (db.current_tenant(),))

    feats = []
    for g in rows:
        if profile and g["vehicle_profile"] != profile:
            continue
        if not g["geometry"]:
            continue
        r = routes.get(g["route_id"])
        if not r:
            continue
        o = locs.get(r["origin_id"], {}) or {}
        d = locs.get(r["dest_id"], {}) or {}
        feats.append({
            "type": "Feature",
            "properties": {
                # NOT 'Inbound Highway' / 'Outbound Highway'. Those two strings are
                # what the KPI count and the leg toggles match on, and this must not
                # answer to either.
                "type": "Route Alternative",
                "route_id": g["route_id"],
                "leg": g["leg"],
                "alt_index": g["alt_index"],
                "vehicle_profile": g["vehicle_profile"],
                "origin": o.get("name"), "dest": d.get("name"),
                "distance_km": g["distance_km"],
                "duration_hr": g["duration_hr"],
            },
            "geometry": {"type": "LineString",
                         "coordinates": json.loads(g["geometry"])},
        })
    return {"type": "FeatureCollection", "features": feats}


def locations_geojson():
    def _parse(s):
        try:
            return json.loads(s or "[]")
        except Exception:
            return []

    feats = []
    for l in db.query("SELECT * FROM locations WHERE tenant_id = ? ORDER BY id",
                      (db.current_tenant(),)):
        mats = _parse(l.get("materials"))
        supplies = _parse(l.get("supplies")) or mats     # older rows only have materials
        receives = _parse(l.get("receives"))
        feats.append({
            "type": "Feature",
            "properties": {"id": l["id"], "name": l["name"],
                           "loc_type": canonical_loc_type(l["loc_type"]),
                           "role": l.get("role") or "both", "materials": mats,
                           "supplies": supplies, "receives": receives,
                           "lat": l["lat"], "lon": l["lon"],
                           # null until an access gate is surveyed; routing falls back
                           # to lat/lon and the panel shows the field empty
                           "gate_lat": l.get("gate_lat"), "gate_lon": l.get("gate_lon"),
                           # Week 1, Task D2. Null capacity is "not recorded", which is
                           # NOT zero — the admin form shows an empty box and the
                           # balance reports remaining as unknown.
                           "capacity_qty": l.get("capacity_qty"),
                           "capacity_unit": l.get("capacity_unit"),
                           "opening_qty": l.get("opening_qty"),
                           # 14 Oct 2026 (bundle G, W8): lorry visits a day agreed in the CLP; null = none
                           "clp_cap_per_day": l.get("clp_cap_per_day"),
                           # 28 Oct 2026 (simulation v2): the speed on the site's roads, km/h
                           "site_speed_kph": l.get("site_speed_kph"),
                           # 29 Oct 2026 (task 3c): a holding area's fields; a site's holding area
                           "holding_spaces": l.get("holding_spaces"), "holding_call": l.get("holding_call"),
                           "holding_exempt": _holding_exempt_list(l.get("holding_exempt")),
                           "holding_id": l.get("holding_id"),
                           # 16 Oct 2026 (CLOCS v5 C3): printed on the route sheet; null = none typed
                           "site_rules": l.get("site_rules")},
            "geometry": {"type": "Point", "coordinates": [l["lon"], l["lat"]]},
        })
    return {"type": "FeatureCollection", "features": feats}


def _holding_exempt_list(raw):
    """The stored JSON list, or None (= the default: the mixers, holding.default_exempt)."""
    if raw in (None, ""):
        return None
    try:
        return [str(x) for x in json.loads(raw)]
    except Exception:
        return None


CLP_CAP_WORDS = "lorry visits a day agreed in the CLP (one visit = one lorry in and out)"


def clp_cap_problem(v):
    """14 Oct 2026 (W8): None for a blank (no cap) or a number above 0; else the problem in words."""
    if v is None or v == "":
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return "the CLP cap must be a number of lorry visits a day"
    if f != f or f <= 0:
        return "the CLP cap must be above 0 (clear it to mean no cap)"
    return None


SITE_SPEED_MAX_KPH = 60.0


def site_speed_problem(value):
    """None for blank or a speed above 0 and at most SITE_SPEED_MAX_KPH km/h; else the problem in words."""
    if value in (None, ""):
        return None
    try:
        v = float(value)
    except (TypeError, ValueError):
        return "the site speed must be a number"
    if not (0 < v <= SITE_SPEED_MAX_KPH):
        return f"the site speed must be above 0 and at most {SITE_SPEED_MAX_KPH:g} km/h"
    return None


def set_site_speed(location_id, value):
    """
    28 Oct 2026 (simulation v2). The speed on the site's internal roads, km/h, for the simulation's drive between
    the gate, the areas and the wheel wash. Blank clears it (the simulation then stands in a speed and says so).
    Routes are untouched: no re-bake.
    """
    _ensure_location_columns()
    p = site_speed_problem(value)
    if p:
        return {"error": p}
    if not db.query("SELECT id FROM locations WHERE tenant_id = ? AND id = ?", (db.current_tenant(), location_id)):
        return {"error": "not found"}
    v = None if value in (None, "") else float(value)
    db.execute("UPDATE locations SET site_speed_kph = ? WHERE tenant_id = ? AND id = ?",
               (v, db.current_tenant(), location_id))
    return {"ok": True, "id": location_id, "site_speed_kph": v}


def set_clp_cap(location_id, value):
    """
    14 Oct 2026 (bundle G, W8). The site's CLP cap: lorry visits a day agreed in the
    Construction Logistics Plan, compared with the planned visits by the CLP section (chart 1b).
    A flag, never a block. Blank clears it (None, never 0). Routes are untouched: no re-bake.
    """
    _ensure_location_columns()
    p = clp_cap_problem(value)
    if p:
        return {"error": p}
    if not db.query("SELECT id FROM locations WHERE tenant_id = ? AND id = ?", (db.current_tenant(), location_id)):
        return {"error": "not found"}
    v = None if value in (None, "") else float(value)
    db.execute("UPDATE locations SET clp_cap_per_day = ? WHERE tenant_id = ? AND id = ?",
               (v, db.current_tenant(), location_id))
    return {"id": location_id, "clp_cap_per_day": v}


# 16 Oct 2026 (CLOCS v5 C2 / C3): the route sheet's typed words. Plain text, trimmed; blank clears (None).
# A cap on length keeps one route sheet to one A4 page: each block has room for about this many characters.
SHEET_TEXT_MAX = 400


def sheet_text_problem(v, what="the text"):
    """None for a blank or a string up to SHEET_TEXT_MAX characters once trimmed; else the problem in words."""
    if v is None:
        return None
    if not isinstance(v, str):
        return f"{what} must be text"
    if len(v.strip()) > SHEET_TEXT_MAX:
        return f"{what} is {len(v.strip())} characters: at most {SHEET_TEXT_MAX} fit on the route sheet"
    return None


def _sheet_text(v):
    """Trimmed text, or None for a blank (never an empty string in the database)."""
    return (str(v).strip() or None) if v is not None else None


def set_site_rules(location_id, value):
    """
    16 Oct 2026 (CLOCS v5 C3, §5.5a.v "communicates routes and site rules to the operator"). The site's rules for
    drivers as typed (speed limit, wheel wash, PPE, where to wait), printed on every route sheet that loads or delivers
    here. Blank clears it. Nothing else changes: no re-bake.
    """
    _ensure_location_columns()
    p = sheet_text_problem(value, "the site rules")
    if p:
        return {"error": p}
    if not db.query("SELECT id FROM locations WHERE tenant_id = ? AND id = ?", (db.current_tenant(), location_id)):
        return {"error": "not found"}
    v = _sheet_text(value)
    db.execute("UPDATE locations SET site_rules = ? WHERE tenant_id = ? AND id = ?",
               (v, db.current_tenant(), location_id))
    return {"id": location_id, "site_rules": v}


def routes_touching(location_id):
    # the OR is parenthesised so the tenant filter binds to both halves rather than
    # only to the origin_id branch
    return [r["id"] for r in db.query(
        "SELECT id FROM routes WHERE tenant_id = ? AND (origin_id = ? OR dest_id = ?)",
        (db.current_tenant(), location_id, location_id))]


def profiles_for_route(route_id):
    """Vehicle profiles this route currently has cached geometry for."""
    return sorted({g["vehicle_profile"] for g in db.query(
        "SELECT DISTINCT vehicle_profile FROM route_geometry WHERE tenant_id = ? AND route_id = ?",
        (db.current_tenant(), route_id))})


def _next_location_id():
    existing = {l["id"] for l in db.query("SELECT id FROM locations WHERE tenant_id = ?",
                                         (db.current_tenant(),))}
    i = 1
    while f"L{i:03d}" in existing:
        i += 1
    return f"L{i:03d}"


def create_location(name, role, materials=None, lat=None, lon=None, loc_type=None,
                    supplies=None, receives=None, gate_lat=None, gate_lon=None,
                    vendor=None, detail=None):
    _ensure_location_columns()
    lid = _next_location_id()
    supplies = supplies if supplies is not None else (materials or [])
    receives = receives or []
    # 29 Oct 2026 (task 3c): a holding area is role 'holding' and supplies / receives nothing
    if canonical_loc_type(loc_type) == "Holding area":
        role, supplies, receives = "holding", [], []
    g_lat, g_lon = _coord_or_none(gate_lat), _coord_or_none(gate_lon)
    if g_lat is None or g_lon is None:      # a gate needs both halves to mean anything
        g_lat = g_lon = None
    # 'materials' mirrors 'supplies' so the existing map popup keeps working.
    db.execute(
        "INSERT INTO locations (tenant_id, id, name, loc_type, role, materials, supplies, receives, "
        "lat, lon, gate_lat, gate_lon, vendor, detail, material) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (db.current_tenant(), lid, name, canonical_loc_type(loc_type) or role, role,
         json.dumps(supplies),
         json.dumps(supplies),
         json.dumps(receives), float(lat), float(lon), g_lat, g_lon,
         (vendor or None), (detail or None), None),
    )
    return {"id": lid}


def update_location(location_id, name=None, role=None, materials=None, lat=None, lon=None,
                    loc_type=None, supplies=None, receives=None,
                    gate_lat=None, gate_lon=None, gate_given=False,
                    vendor=None, detail=None, meta_given=False):
    """
    Update a location. Moving it — or moving/clearing its gate — invalidates the cached
    geometry of every route that touches it, because the coordinate HERE routed to has
    changed.

    `gate_given` distinguishes "the caller didn't mention the gate" (keep whatever is
    stored) from "the caller cleared the gate" (both halves blank). Without it there is
    no way to remove a gate once set. `meta_given` does the same job for the operator
    and detail fields — an older client that does not send them must not blank them.
    """
    _ensure_location_columns()
    cur = db.query("SELECT * FROM locations WHERE tenant_id = ? AND id = ?",
                   (db.current_tenant(), location_id))
    if not cur:
        return {"error": "not found"}
    cur = cur[0]
    moved = (lat is not None and float(lat) != cur["lat"]) or (lon is not None and float(lon) != cur["lon"])
    # 29 Oct 2026 (task 3c): a holding area keeps role 'holding' and supplies / receives nothing; a location that
    # stops being one loses the sites that called off through it and its marks (holding.on_location_deleted)
    new_type = canonical_loc_type(loc_type) if loc_type is not None else canonical_loc_type(cur.get("loc_type"))
    if new_type == "Holding area":
        role, supplies, receives, materials = "holding", [], [], []
    elif canonical_loc_type(cur.get("loc_type")) == "Holding area":
        import holding as _holding
        _holding.on_location_deleted(location_id)
        if role == "holding":
            role = _role_for(new_type)

    if gate_given:
        g_lat, g_lon = _coord_or_none(gate_lat), _coord_or_none(gate_lon)
        if g_lat is None or g_lon is None:
            g_lat = g_lon = None
        gate_moved = (g_lat != cur.get("gate_lat")) or (g_lon != cur.get("gate_lon"))
    else:
        g_lat, g_lon = cur.get("gate_lat"), cur.get("gate_lon")
        gate_moved = False

    # when supplies is given, mirror it into materials so the map popup stays in sync
    if supplies is not None:
        supplies_json = json.dumps(supplies)
        materials_json = json.dumps(supplies)
    else:
        supplies_json = cur.get("supplies")
        materials_json = json.dumps(materials) if materials is not None else cur.get("materials")
    receives_json = json.dumps(receives) if receives is not None else cur.get("receives")
    new_vendor = vendor if meta_given else cur.get("vendor")
    new_detail = detail if meta_given else cur.get("detail")
    db.execute(
        "UPDATE locations SET name = ?, loc_type = ?, role = ?, materials = ?, supplies = ?, "
        "receives = ?, lat = ?, lon = ?, gate_lat = ?, gate_lon = ?, vendor = ?, detail = ? "
        "WHERE tenant_id = ? AND id = ?",
        (name if name is not None else cur["name"],
         canonical_loc_type(loc_type) if loc_type is not None else cur["loc_type"],
         role if role is not None else cur["role"],
         materials_json, supplies_json, receives_json,
         float(lat) if lat is not None else cur["lat"],
         float(lon) if lon is not None else cur["lon"],
         g_lat, g_lon, new_vendor, new_detail,
         db.current_tenant(), location_id),
    )
    affected = []
    # a gate move changes the routed coordinate just as surely as moving the node does
    if moved or gate_moved:
        affected = routes_touching(location_id)
        # Capture which profiles each route was baked for BEFORE clearing it, so the
        # caller can restore exactly what was there. Without this the profiles are gone
        # with the geometry and a re-bake has to guess.
        affected = [{"id": rid, "profiles": profiles_for_route(rid)} for rid in affected]
        for a in affected:
            db.execute("DELETE FROM route_geometry WHERE tenant_id = ? AND route_id = ?",
                       (db.current_tenant(), a["id"]))
    return {"id": location_id, "moved": moved, "gate_moved": gate_moved,
            "affected_routes": affected}


def delete_location(location_id):
    routes = routes_touching(location_id)
    import holding as _holding              # 29 Oct 2026 (task 3c): the sites that called off through it
    _holding.on_location_deleted(location_id)
    for rid in routes:
        db.execute("DELETE FROM route_geometry WHERE tenant_id = ? AND route_id = ?",
                   (db.current_tenant(), rid))
        db.execute("DELETE FROM routes WHERE tenant_id = ? AND id = ?",
                   (db.current_tenant(), rid))
    db.execute("DELETE FROM locations WHERE tenant_id = ? AND id = ?",
               (db.current_tenant(), location_id))
    return {"id": location_id, "deleted_routes": routes}


# --------------------------------------------------------------------------- #
#  Route authoring (Phase 1)                                                    #
# --------------------------------------------------------------------------- #
def _loc_list(loc, key):
    try:
        return json.loads(loc.get(key) or "[]")
    except Exception:
        return []


def _next_route_id():
    existing = {r["id"] for r in db.query("SELECT id FROM routes WHERE tenant_id = ?",
                                         (db.current_tenant(),))}
    i = 1
    while f"R{i:03d}" in existing:
        i += 1
    return f"R{i:03d}"


def create_route(origin_id, dest_id, material_category=None, route_id=None, ipt=None):
    """
    Manually pair an origin -> destination for a material category. Validates that
    the origin supplies the category and the destination receives it (server-side
    guard mirroring the UI). Geometry is baked separately (bake_route).
    """
    if not origin_id or not dest_id:
        return {"error": "origin and destination are required"}
    if origin_id == dest_id:
        return {"error": "origin and destination must be different"}
    o = db.query("SELECT * FROM locations WHERE tenant_id = ? AND id = ?",
                 (db.current_tenant(), origin_id))
    d = db.query("SELECT * FROM locations WHERE tenant_id = ? AND id = ?",
                 (db.current_tenant(), dest_id))
    if not o or not d:
        return {"error": "origin or destination not found"}
    o, d = o[0], d[0]
    # 29 Oct 2026 (task 3c): lorries call off AT a holding area on the way to a site; no route starts or ends there
    if canonical_loc_type(o.get("loc_type")) == "Holding area" or canonical_loc_type(d.get("loc_type")) == "Holding area":
        return {"error": "a holding area is never where a route starts or ends"}

    supplies = _loc_list(o, "supplies") or _loc_list(o, "materials")
    receives = _loc_list(d, "receives")
    shared = [m for m in supplies if m in receives]

    if material_category:
        if supplies and material_category not in supplies:
            return {"error": f"{o['name']} does not supply {material_category}"}
        if receives and material_category not in receives:
            return {"error": f"{d['name']} does not receive {material_category}"}
    elif not shared:
        # Routes no longer carry a material, so validity is the whole intersection.
        # Guard here too, so the API can't be laxer than the UI.
        return {"error": f"{o['name']} and {d['name']} share no material — set what "
                         f"each one supplies/receives on the Locations tab first"}

    rid = (route_id or "").strip() or _next_route_id()
    # scoped to this tenant: 'R001' colliding in another tenant is not a collision here
    if db.query("SELECT id FROM routes WHERE tenant_id = ? AND id = ?",
                (db.current_tenant(), rid)):
        return {"error": f"route id '{rid}' already exists"}

    db.execute(
        "INSERT INTO routes (tenant_id, id, origin_id, dest_id, long_route_id, material_category, ipt, origin_temp_km) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (db.current_tenant(), rid, origin_id, dest_id, None, material_category,
         (ipt or None), 0),
    )
    return {"id": rid, "origin_id": origin_id, "dest_id": dest_id,
            "material_category": material_category, "shared_materials": shared}


def route_edit_impact(route_id):
    """
    What editing this route's endpoints would touch. Read BEFORE the edit so the UI can
    say it — a route id survives an edit, so every forecast line on it silently starts
    meaning a different haul.
    """
    tenant = db.current_tenant()
    lines = db.query("SELECT COUNT(*) AS n, COUNT(DISTINCT discipline || '|' || section_id) AS lines "
                     "FROM forecasts WHERE tenant_id = ? AND route_id = ?", (tenant, route_id))[0]
    # 2026-09-09: which VEHICLE each forecast row on this route names, so dropping a
    # profile can say what it costs before it is dropped. forecasts.vehicle_type holds
    # the same string as route_geometry.vehicle_profile -- the Forecasts page indexes
    # route analysis by it -- so a row whose vehicle has no geometry left reads
    # "not baked" where its km, cycle and vehicle count were. Approved is counted
    # separately because Approved lines are what the dashboard, the map KPIs and the
    # look-ahead read; a Pending line losing its figures is recoverable by re-baking
    # before anyone approves it.
    by_veh = {}
    for row in db.query(
            "SELECT vehicle_type, COUNT(*) AS n, "
            "SUM(CASE WHEN status = 'Approved' THEN 1 ELSE 0 END) AS approved "
            "FROM forecasts WHERE tenant_id = ? AND route_id = ? GROUP BY vehicle_type",
            (tenant, route_id)):
        # a line with no vehicle named is real and is not attributable to any profile,
        # so it is keyed separately rather than dropped or blamed on one
        key = row["vehicle_type"] or ""
        by_veh[key] = {"lines": int(row["n"] or 0), "approved": int(row["approved"] or 0)}
    return {
        "route_id": route_id,
        "forecast_rows": lines["n"], "forecast_lines": lines["lines"],
        "forecast_vehicles": by_veh,
        "baked_profiles": profiles_for_route(route_id),
        "haul_roads": [r["zone_id"] for r in db.query(
            "SELECT zone_id FROM route_haul_roads WHERE tenant_id = ? AND route_id = ? ORDER BY seq",
            (tenant, route_id))],
        "week_rows": db.query("SELECT COUNT(*) AS n FROM forecast_weeks WHERE tenant_id = ? "
                              "AND route_id = ?", (tenant, route_id))[0]["n"],
    }


def update_route(route_id, origin_id=None, dest_id=None, material_category=None,
                 ipt=None, given=()):
    """
    2.5b: edit a route in place instead of delete-and-recreate — which threw away its
    forecasts, its weeks and its gate selections, and minted a new id.

    Only the fields in `given` are written. Changing an ENDPOINT:
      * clears every baked geometry for the route (the coordinate HERE routed to moved),
        returning the profiles so the caller can re-bake exactly what was there;
      * clears that end's gate selection — a gate belongs to a location, and the old
        one's gate cannot serve the new location;
      * leaves forecast lines, weeks and haul-road links ALONE. They are records; the
        caller was shown route_edit_impact() first and chose to proceed.
    Changing material or IPT changes nothing routed.
    """
    given = set(given or ())
    tenant = db.current_tenant()
    cur = db.query("SELECT * FROM routes WHERE tenant_id = ? AND id = ?", (tenant, route_id))
    if not cur:
        return {"error": "route not found"}
    cur = cur[0]
    new_o = origin_id if "origin_id" in given else cur["origin_id"]
    new_d = dest_id if "dest_id" in given else cur["dest_id"]
    if not new_o or not new_d:
        return {"error": "origin and destination are required"}
    if new_o == new_d:
        return {"error": "origin and destination must be different"}
    for lid in (new_o, new_d):
        _l = db.query("SELECT id, loc_type FROM locations WHERE tenant_id = ? AND id = ?", (tenant, lid))
        if not _l:
            return {"error": f"location {lid} not found"}
        if canonical_loc_type(_l[0].get("loc_type")) == "Holding area":     # 29 Oct 2026 (task 3c)
            return {"error": "a holding area is never where a route starts or ends"}
    # the same supply/receive guard create_route applies — the API must not be laxer
    if "material_category" in given and material_category:
        o = db.query("SELECT * FROM locations WHERE tenant_id = ? AND id = ?", (tenant, new_o))[0]
        d = db.query("SELECT * FROM locations WHERE tenant_id = ? AND id = ?", (tenant, new_d))[0]
        supplies = _loc_list(o, "supplies") or _loc_list(o, "materials")
        receives = _loc_list(d, "receives")
        if supplies and material_category not in supplies:
            return {"error": f"{o['name']} does not supply {material_category}"}
        if receives and material_category not in receives:
            return {"error": f"{d['name']} does not receive {material_category}"}

    origin_moved = new_o != cur["origin_id"]
    dest_moved = new_d != cur["dest_id"]
    new_mat = material_category if "material_category" in given else cur.get("material_category")
    new_ipt = (ipt or None) if "ipt" in given else cur.get("ipt")
    db.execute(
        "UPDATE routes SET origin_id = ?, dest_id = ?, material_category = ?, ipt = ?, "
        "origin_gate_id = ?, dest_gate_id = ? WHERE tenant_id = ? AND id = ?",
        (new_o, new_d, new_mat, new_ipt,
         None if origin_moved else cur.get("origin_gate_id"),
         None if dest_moved else cur.get("dest_gate_id"),
         tenant, route_id))
    affected = []
    if origin_moved or dest_moved:
        affected = [{"id": route_id, "profiles": profiles_for_route(route_id)}]
        db.execute("DELETE FROM route_geometry WHERE tenant_id = ? AND route_id = ?", (tenant, route_id))
    return {"id": route_id, "origin_id": new_o, "dest_id": new_d,
            "material_category": new_mat, "ipt": new_ipt,
            "origin_moved": origin_moved, "dest_moved": dest_moved,
            "gates_cleared": [k for k, m in (("origin", origin_moved), ("dest", dest_moved)) if m],
            "affected_routes": affected}


def delete_route(route_id):
    db.execute("DELETE FROM route_geometry WHERE tenant_id = ? AND route_id = ?",
               (db.current_tenant(), route_id))
    db.execute("DELETE FROM routes WHERE tenant_id = ? AND id = ?",
               (db.current_tenant(), route_id))
    road_sections._rebuild_quietly("route delete")       # 12 Oct 2026 (§2.2d)
    return {"id": route_id}


def clear_routes():
    """Drop every route + its geometry, keeping locations. For retiring the V2 seed."""
    n = len(db.query("SELECT id FROM routes WHERE tenant_id = ?", (db.current_tenant(),)))
    db.execute("DELETE FROM route_geometry WHERE tenant_id = ?", (db.current_tenant(),))
    db.execute("DELETE FROM routes WHERE tenant_id = ?", (db.current_tenant(),))
    road_sections._rebuild_quietly("routes clear")       # 12 Oct 2026 (§2.2d)
    return {"cleared": n}


@_limits_once                                  # 17 Oct 2026: one lorry-limits check
@road_sections.rebuild_once("route bake")      # 12 Oct 2026: both legs, one index rebuild
def bake_route(route_id, profile=DEFAULT_PROFILE, legs=None, alternatives=ALTERNATIVES, via_holding=False):
    """
    Route + cache geometry for a single route (used to bake a freshly authored route).

    Bakes both legs by default. Pass legs=("loaded",) to route only the outbound —
    useful when a caller wants a distance quickly and doesn't need the return.
    """
    legs = tuple(legs or LEGS)
    if not here_routing.configured():
        return {"error": "HERE_API_KEY not set on the server", "route_id": route_id}
    r = db.query("SELECT * FROM routes WHERE tenant_id = ? AND id = ?",
                 (db.current_tenant(), route_id))
    if not r:
        return {"error": "route not found", "route_id": route_id}
    r = r[0]
    locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?",
                                        (db.current_tenant(),))}
    o = locs.get(r["origin_id"]); d = locs.get(r["dest_id"])
    avoid, zone_tag = active_avoid()
    depart = here_routing.bake_departure_time()   # D94: one pinned time for the whole run
    if not o or not d:
        for leg in legs:
            _upsert_geom(route_id, profile, None, None, None,
                         "missing origin/destination coordinates", leg=leg, alt_index=0,
                         zones_applied=zone_tag)
        return {"error": "missing origin/destination", "route_id": route_id}

    # B2: refuse the whole route rather than half of it. A gate deactivated at one end
    # breaks one leg's arrival and the other's departure, so baking the leg that still
    # resolves would leave a route with one fresh and one stale direction — which reads
    # on the map as a working route.
    try:
        gates_by_loc = gates.gates_by_location()
    except Exception:
        gates_by_loc = {}   # location_gates may not exist yet on a cold database
    blockers = gates.bake_blockers(r, o, d, gates_by_loc)
    if blockers:
        msg = "gate unavailable: " + "; ".join(blockers)
        for leg in legs:
            _upsert_geom(route_id, profile, None, None, None, msg[:300], leg=leg,
                         alt_index=0, zones_applied=zone_tag)
        return {"error": msg, "route_id": route_id, "gate_blocked": True,
                "blockers": blockers}

    factors = conversions.load_factors()
    out = {"route_id": route_id, "profile": profile, "legs": {},
           "zones_applied": [z for z in zone_tag.split(",") if z], "departure_time": depart}
    errs = []
    for leg in legs:
        # 29 Oct 2026 (task 3c): a plain bake calls _bake_leg exactly as before (harnesses stand in for it)
        _via = {"via_holding": True} if via_holding else {}
        n, err = _bake_leg(r, o, d, profile, leg, factors, alternatives,
                           avoid=avoid, zone_tag=zone_tag, gates_by_loc=gates_by_loc, **_via, depart_at=depart)
        if err:
            errs.append(f"{leg}: {err[:120]}")
            out["legs"][leg] = {"baked": False, "error": err[:200]}
        else:
            best = db.query(
                "SELECT distance_km, duration_hr FROM route_geometry WHERE tenant_id = ? "
                "AND route_id = ? AND vehicle_profile = ? AND leg = ? AND alt_index = 0",
                (db.current_tenant(), route_id, profile, leg))
            out["legs"][leg] = {
                "baked": True, "alternatives": n,
                "distance_km": best[0]["distance_km"] if best else None,
                "duration_hr": best[0]["duration_hr"] if best else None,
            }
    loaded = out["legs"].get("loaded", {})
    out["baked"] = not errs
    out["distance_km"] = loaded.get("distance_km")   # back-compat with the old shape
    if errs:
        out["error"] = " · ".join(errs)
    route_choice.refresh_quietly("route bake")           # 28 Oct 2026 (task 0c)
    return out


@_limits_once
def bake_way_rounds(route_id=None, limit=30, budget_s=None):
    """
    28 Oct 2026 (task 0c, "Find a way round"): for each (route, lorry type, leg) whose main line crosses a dated zone
    in force and has no stored option that misses it (route_choice status needs_route), ask HERE for ONE route with
    those zones avoided and store it as the leg's way round. One HERE call a leg (+1 per haul road spliced on it,
    as a plain bake). Then route_choice.refresh_zones(): a way round that still crosses its zone becomes
    no_way_round, and the main line stays in use those days. Loop on `remaining` like Route all.
    """
    if not here_routing.configured():
        return {"error": "HERE_API_KEY not set on the server", "baked": 0, "remaining": None}
    todo = route_choice.needs_route(route_id)
    routes = {x["id"]: x for x in db.query("SELECT * FROM routes WHERE tenant_id = ?", (db.current_tenant(),))}
    locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?", (db.current_tenant(),))}
    try:
        gates_by_loc = gates.gates_by_location()
    except Exception:
        gates_by_loc = {}
    zs = {z["id"]: z for z in zones.list_zones()}
    factors = conversions.load_factors()
    avoid, zone_tag = active_avoid()
    depart = here_routing.bake_departure_time()   # D94: one pinned time for the whole run
    t0 = time.monotonic()
    done = baked = errors = here_calls = 0
    samples = []
    for rid, prof, leg, ids in todo[:limit]:
        if budget_s is not None and done and time.monotonic() - t0 >= budget_s:
            break
        done += 1
        r = routes.get(rid)
        o = locs.get((r or {}).get("origin_id")); d = locs.get((r or {}).get("dest_id"))
        if not r or not o or not d:
            errors += 1
            continue
        areas = [a for zid in ids if zid in zs for a in zones.avoid_strings(zs[zid])]
        here_calls += haul._here_calls_for([(rid, prof, leg)])
        n, err = _bake_leg(r, o, d, prof, leg, factors, avoid=avoid, zone_tag=zone_tag,
                           gates_by_loc=gates_by_loc, way_round={"areas": areas, "ids": ids}, depart_at=depart)
        if err:
            errors += 1
            if len(samples) < 5:
                samples.append(f"{rid}/{leg}: {err[:100]}")
        else:
            baked += 1
    route_choice.refresh_quietly("way round")
    remaining = len(route_choice.needs_route(route_id))
    # a leg HERE failed on stays needs_route; stop the page's loop rather than asking again for the same legs
    return {"baked": baked, "errors": errors, "attempted": done, "remaining": remaining if baked else 0, "departure_time": depart,
            "still_needed": remaining, "here_calls": here_calls, "error_samples": samples,
            "seconds": round(time.monotonic() - t0, 1)}


def way_round_calls(route_id=None):
    """How many HERE calls "Find a way round" would make now — shown BEFORE anything is sent."""
    todo = route_choice.needs_route(route_id)
    return {"legs": len(todo), "here_calls": haul._here_calls_for([(r, p, l) for r, p, l, _ids in todo]) if todo else 0,
            "routes": sorted({r for r, _p, _l, _i in todo})}


def routes_status():
    """
    Per-route metadata + which profiles are baked (for the admin table).

    Each profile entry keeps the flat pre-Step-B fields — 'baked', 'distance_km',
    'duration_hr', 'error', all describing the laden first-choice route — so anything
    reading the old shape still works. Step B's detail hangs off 'legs'.
    """
    locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?",
                                        (db.current_tenant(),))}
    _rs_factors = conversions.load_factors()      # 8 Nov 2026: the return journeys' defaults (planning.return_journeys)
    geoms = {}
    for g in db.query("SELECT * FROM route_geometry WHERE tenant_id = ? "
                      "ORDER BY route_id, vehicle_profile, leg, alt_index",
                      (db.current_tenant(),)):
        prof = geoms.setdefault(g["route_id"], {}).setdefault(
            g["vehicle_profile"], {"baked": False, "distance_km": None, "duration_hr": None,
                                   "error": None, "legs": {}})
        prof["legs"].setdefault(g["leg"], []).append({
            "alt_index": g["alt_index"], "baked": bool(g["geometry"]),
            "distance_km": g["distance_km"], "duration_hr": g["duration_hr"],
            "error": g["error"],
            # Phase 4. haul_zones is '' for a leg baked with no haul road and NULL for
            # one baked before Phase 4 existed; the UI needs to tell those apart to know
            # whether "no haul road" is a fact or an absence of record.
            "haul_zones": [z for z in (g.get("haul_zones") or "").split(",") if z],
            "haul_recorded": g.get("haul_zones") is not None,
            "haul_km": g.get("haul_km"),
            "duration_hr_here": g.get("duration_hr_here"),
        })
        if g["leg"] == "loaded" and g["alt_index"] == 0:
            prof["baked"] = bool(g["geometry"])
            prof["distance_km"] = g["distance_km"]
            prof["duration_hr"] = g["duration_hr"]
            prof["error"] = g["error"]
            prof["haul_km"] = g.get("haul_km")
            prof["duration_hr_here"] = g.get("duration_hr_here")

    # one query for every route's haul-road links rather than one per route
    haul_links = {}
    try:
        for l in db.query("SELECT * FROM route_haul_roads WHERE tenant_id = ? "
                          "ORDER BY route_id, seq, zone_id", (db.current_tenant(),)):
            haul_links.setdefault(l["route_id"], []).append(l)
    except Exception:
        pass          # table not created yet on a database that predates Phase 4

    try:
        gates_by_loc = gates.gates_by_location()
    except Exception:
        gates_by_loc = {}     # location_gates may not exist yet on a cold database

    out = []
    for r in db.query("SELECT * FROM routes WHERE tenant_id = ? ORDER BY id",
                      (db.current_tenant(),)):
        o = locs.get(r["origin_id"], {}); d = locs.get(r["dest_id"], {})
        profs = geoms.get(r["id"], {})
        for p in profs.values():
            legs = p["legs"]
            p["return_baked"] = any(a["baked"] for a in legs.get("return", []))
            p["alt_count"] = max([len(v) for v in legs.values()] or [0])
        out.append({
            "id": r["id"], "origin": o.get("name"), "dest": d.get("name"),
            # ids as well as names, so the Locations table can count routes per
            # location without matching on (non-unique) names
            "origin_id": r["origin_id"], "dest_id": r["dest_id"],
            "material_category": r["material_category"], "ipt": r["ipt"],
            # Phase 4 made this derived. It was seeded from V2 and computed with nowhere;
            # it now means "km of this route's loaded leg on drawn temporary haul road",
            # refreshed by haul.refresh_origin_temp_km() whenever the links or the
            # drawings change. On a route with no haul road attached it is 0.
            "origin_temp_km": r["origin_temp_km"],
            "haul_roads": [l["zone_id"] for l in haul_links.get(r["id"], [])],
            # Phase 5a. B2 says a route whose gate has been deactivated refuses to bake
            # AND is flagged by name — a refusal nobody can see is a silent failure with
            # extra steps, which is what promote_alternative() was fixed for in Phase 4.
            # `gate_blockers` is a list of sentences naming the gate, empty on a healthy
            # route, and it is what makes the route table able to show the reason.
            "origin_gate_id": r.get("origin_gate_id"),
            "dest_gate_id": r.get("dest_gate_id"),
            # Look-ahead v2 slices 3-5: the planning cap and contract rates, as typed
            "max_vehicles_per_day": r.get("max_vehicles_per_day"),
            "rate_eur_per_load": r.get("rate_eur_per_load"),
            "rate_eur_per_t": r.get("rate_eur_per_t"),
            "rate_eur_per_km": r.get("rate_eur_per_km"),
            "km_basis": (r.get("km_basis") or "round_trip"),
            # 8 Nov 2026 (v2.1): the return journey as typed (None = guessed) and the guess for this route's start
            # (a concrete mixer's rows guess 'empty' whatever this says: the Routes table's rows carry their own)
            "return_mode": (r.get("return_mode") if r.get("return_mode") in return_journey.MODES else None),
            "return_default": return_journey.default_mode((o or {}).get("loc_type"), None, _rs_factors),
            "return_part_pct": return_journey.settings(_rs_factors)["part_share_pct"],
            # 16 Oct 2026 (CLOCS v5 C2): the route sheet's words, as typed; None = not typed
            "route_reason": r.get("route_reason"),
            "permitted_deviations": r.get("permitted_deviations"),
            "gate_blockers": gates.bake_blockers(r, o, d, gates_by_loc),
            "profiles": profs,
        })
    return out


PLANNING_FIELDS = ("max_vehicles_per_day", "rate_eur_per_load", "rate_eur_per_t",
                   "rate_eur_per_km", "km_basis", "skip_holding", "return_mode")


def set_route_planning(route_id, given, **vals):
    """
    Look-ahead v2 slices 3-5 (2026-09-09): the typed planning cap and contract rates on
    ONE route. Only the fields in `given` are written; a blank clears. Nothing here is
    seeded and nothing here touches geometry, gates, forecasts or weeks — these are
    planning inputs, and the cap is a FLAG on the Look-ahead, never a block.
    """
    given = set(given or ())
    tenant = db.current_tenant()
    cur = db.query("SELECT * FROM routes WHERE tenant_id = ? AND id = ?", (tenant, route_id))
    if not cur:
        return {"error": "route not found"}
    cur = cur[0]
    new = {}
    for f in PLANNING_FIELDS:
        if f not in given:
            new[f] = cur.get(f)
            continue
        v = vals.get(f)
        if v is None or v == "":
            new[f] = None
        elif f == "km_basis":
            if v not in ("round_trip", "loaded"):
                return {"error": "km_basis must be round_trip or loaded"}
            new[f] = v
        elif f == "return_mode":             # 8 Nov 2026 (v2.1): the return journey; blank = guessed from the route
            if v not in return_journey.MODES:
                return {"error": "The return journey must be " + ", ".join(return_journey.WORDS[m] for m in return_journey.MODES)}
            new[f] = v
        elif f == "max_vehicles_per_day":
            try:
                iv = int(v)
            except (TypeError, ValueError):
                return {"error": "max_vehicles_per_day must be a whole number"}
            if iv < 0:
                return {"error": "max_vehicles_per_day cannot be negative"}
            new[f] = iv
        elif f == "skip_holding":            # 29 Oct 2026 (task 3c): the route's "does not call off" tick
            new[f] = 1 if gates._truthy(v) else 0
        else:
            try:
                fv = float(v)
            except (TypeError, ValueError):
                return {"error": f"{f} must be a number"}
            if fv < 0:
                return {"error": f"{f} cannot be negative"}
            new[f] = fv
    db.execute(
        "UPDATE routes SET max_vehicles_per_day = ?, rate_eur_per_load = ?, rate_eur_per_t = ?, "
        "rate_eur_per_km = ?, km_basis = ?, skip_holding = ?, return_mode = ? WHERE tenant_id = ? AND id = ?",
        (new["max_vehicles_per_day"], new["rate_eur_per_load"], new["rate_eur_per_t"],
         new["rate_eur_per_km"], new["km_basis"], (new["skip_holding"] or 0), new["return_mode"], tenant, route_id))
    if "skip_holding" in given:
        try:
            import holding as _holding
            _holding.mark_route(route_id)
        except Exception as e:
            print(f"holding: {route_id} not marked after the tick: {e}")
    out = {"id": route_id}
    out.update(new)
    out["km_basis"] = new["km_basis"] or "round_trip"
    return out


SHEET_TEXT_FIELDS = ("route_reason", "permitted_deviations")
SHEET_TEXT_WORDS = {"route_reason": "why this route", "permitted_deviations": "the permitted diversions"}


def set_route_sheet_text(route_id, given, **vals):
    """
    16 Oct 2026 (CLOCS v5 C2: §5.2b.iii "identified acceptable reasons for deviation", §5.6d "clearly communicate
    permitted deviations", §5.6f "the reasons behind adopting a specific vehicle route"). Why this route was chosen and
    the diversions a driver may take, as typed on ONE route. Only the fields in `given` are written; a blank clears.
    Words, never figures: nothing here touches geometry, gates, forecasts or the checks.
    """
    given = set(given or ())
    tenant = db.current_tenant()
    cur = db.query("SELECT * FROM routes WHERE tenant_id = ? AND id = ?", (tenant, route_id))
    if not cur:
        return {"error": "route not found"}
    cur = cur[0]
    new = {}
    for f in SHEET_TEXT_FIELDS:
        if f not in given:
            new[f] = cur.get(f)
            continue
        p = sheet_text_problem(vals.get(f), SHEET_TEXT_WORDS[f])
        if p:
            return {"error": p}
        new[f] = _sheet_text(vals.get(f))
    db.execute("UPDATE routes SET route_reason = ?, permitted_deviations = ? WHERE tenant_id = ? AND id = ?",
               (new["route_reason"], new["permitted_deviations"], tenant, route_id))
    out = {"id": route_id}
    out.update(new)
    return out


def meta_routes(profile=None):
    """
    The route list /api/meta hands the submission matrix and the dashboard.

    This used to be `json.load(seed_data/routes.json)` -- 69 legacy routes that carry no
    distance_km key at all, so every km, truck-km, CO2 and intensity figure on the
    dashboard read zero and every cycle time was a flat 0.33 h. That is fixed here by
    reading the live network instead.

    Three things the raw `routes` table cannot give the UI, all handled here:

      names       the table stores origin_id / dest_id, not names -- joined from locations
      distance    the table has no distance -- taken from cached geometry, leg 'loaded',
                  alt_index 0, per the decision that a forecast's distance follows the
                  primary route. Which vehicle's geometry is reported is named in
                  distance_profile, because different vehicles legitimately route
                  differently and an unlabelled number would hide that.
      duplicates  two locations may share a name (the first network had a pair). The
                  matrix builds its dropdowns from NAMES, so without this those two
                  collapse into one unselectable entry. A name shared by more than one
                  location gets its id appended.

    A route with no baked geometry returns distance_km None -- not 0. Zero is a real
    distance and would quietly pass through every downstream sum; None shows up.
    """
    want = profile or DEFAULT_PROFILE

    locs = db.query("SELECT id, name FROM locations WHERE tenant_id = ?", (db.current_tenant(),))
    name_counts = {}
    for l in locs:
        name_counts[l["name"]] = name_counts.get(l["name"], 0) + 1
    label = {l["id"]: (f"{l['name']} ({l['id']})" if name_counts.get(l["name"], 0) > 1
                       else l["name"]) for l in locs}

    # loaded leg, primary option only -- one row per (route, vehicle)
    dist = {}
    for g in db.query(
        "SELECT route_id, vehicle_profile, distance_km FROM route_geometry "
        "WHERE tenant_id = ? AND leg = 'loaded' AND alt_index = 0 AND distance_km IS NOT NULL",
        (db.current_tenant(),)
    ):
        dist.setdefault(g["route_id"], {})[g["vehicle_profile"]] = g["distance_km"]

    out = []
    for r in db.query("SELECT * FROM routes WHERE tenant_id = ? ORDER BY id",
                      (db.current_tenant(),)):
        per_profile = dist.get(r["id"], {})
        if want in per_profile:
            km, used = per_profile[want], want
        elif per_profile:
            used = sorted(per_profile)[0]
            km = per_profile[used]
        else:
            km, used = None, None
        out.append({
            "route_id": r["id"],
            "origin_id": r["origin_id"], "dest_id": r["dest_id"],
            "origin": label.get(r["origin_id"], r["origin_id"]),
            "dest": label.get(r["dest_id"], r["dest_id"]),
            "ipt": r["ipt"],
            # normalised to a factors.json category, so the UI no longer needs its own
            # free-text guess map
            "material_guess": _to_cat(r["material_category"]) or r["material_category"],
            "distance_km": round(km, 2) if km is not None else None,
            "distance_profile": used,
            "baked_profiles": sorted(per_profile),
            # 12 Oct 2026 (map review §2.5 row 2): the typed daily cap; None when untyped
            "max_vehicles_per_day": r.get("max_vehicles_per_day"),
        })
    return out


def summary():
    """
    Network totals. 'baked' counts routes whose laden first-choice leg is cached — not
    rows, which after Step B run up to six per route per profile and would read as a
    wildly inflated total against a route count.
    """
    total = len(db.query("SELECT id FROM routes WHERE tenant_id = ?", (db.current_tenant(),)))
    profiles = {}
    for g in db.query("SELECT vehicle_profile, leg, alt_index, geometry, error "
                      "FROM route_geometry WHERE tenant_id = ?", (db.current_tenant(),)):
        p = profiles.setdefault(g["vehicle_profile"],
                                {"baked": 0, "errors": 0, "return_baked": 0, "rows": 0})
        p["rows"] += 1
        if g["alt_index"] != 0:
            continue
        if g["leg"] == "return":
            if g["geometry"]:
                p["return_baked"] += 1
            continue
        if g["geometry"]:
            p["baked"] += 1
        elif g["error"]:
            p["errors"] += 1
    return {"locations": db.count_locations(), "routes": total,
            "here_configured": here_routing.configured(), "profiles": profiles,
            "legs": list(LEGS), "alternatives": ALTERNATIVES}


def route_geometries(route_id, profile=None, leg=None):
    """
    Every cached geometry for one route as a GeoJSON FeatureCollection — each
    (profile, leg, alt_index) its own feature.

    The map's main source carries one geometry per route so the network reads clearly.
    When a single route is selected we want the opposite: all of its options at once,
    so the alternatives can be drawn alongside the chosen line. Scoped to one route,
    so the payload stays small.
    """
    clauses, params = ["route_id = ?", "geometry IS NOT NULL"], [route_id]
    if profile:
        clauses.append("vehicle_profile = ?"); params.append(profile)
    if leg:
        clauses.append("leg = ?"); params.append(leg)
    feats = []
    # tenant_id sits in the fixed head of the statement rather than in `clauses`, so no
    # branch of the optional filters can omit it; its param therefore leads the tuple.
    for g in db.query(
        "SELECT * FROM route_geometry WHERE tenant_id = ? AND " + " AND ".join(clauses) +
        " ORDER BY vehicle_profile, leg, alt_index", (db.current_tenant(),) + tuple(params)
    ):
        try:
            coords = json.loads(g["geometry"])
        except Exception:
            continue
        feats.append({
            "type": "Feature",
            "properties": {
                "route_id": g["route_id"], "vehicle_profile": g["vehicle_profile"],
                "leg": g["leg"], "alt_index": g["alt_index"],
                "distance_km": g["distance_km"], "duration_hr": g["duration_hr"],
                "is_primary": g["alt_index"] == 0,
            },
            "geometry": {"type": "LineString", "coordinates": coords},
        })
    return {"type": "FeatureCollection", "features": feats}


def promote_alternative(route_id, profile, alt_index, leg="loaded", who=None, legs=None):
    """
    Make one of HERE's alternatives the primary route for a (route, profile, leg).

    HERE ranks the options; this records a human overruling that ranking — the planner
    knows something the router doesn't (a haulier's preference, a residential street to
    avoid, local knowledge of a junction). Implemented as a swap of alt_index with 0,
    so the displaced route stays available rather than being discarded.

    The swap goes via a temporary index because (tenant_id, route_id, vehicle_profile,
    leg, alt_index) is the primary key — two rows cannot briefly share index 0.

    Note this is not durable against a re-bake: routing the pair again re-imports
    HERE's own ordering. Callers should say so.

    17 Nov 2026 (best option step 3, Q1a): the route choices record (route_record.py) reads a trip on the main line
    BEFORE the swap and on the new main line after it, and keeps both (`who` = the person, main._by()). The swap
    leaves no other trace. A record that cannot be written never stops the swap.

    17 Nov 2026 (the live check, finding 2; John: "Yes, as recommended"): `legs` = the legs ONE press swaps (the Best
    option card's press moves an option with its own way back on both). It was a request a leg, each reading the rule
    for the record and rebuilding the road sections, and a third read of the rule for the card: on live the message came
    35 to 69 s after the press and the card read again at 107 to 142 s. Now every leg is checked BEFORE any is swapped
    (a leg without the option refuses the whole press; a request a leg could leave one leg moved), the record is read
    once before and written once after, the road sections and the route choices are rebuilt once, and the reply carries
    `best`: the route's new best-option answer, from the same read of the rule (route_best.card_answer on the record's
    own Context, read again after the swap), so the card does not ask for the whole table.
    """
    alt_index = int(alt_index)
    legs = [leg] if not legs else list(dict.fromkeys(legs))
    if alt_index == 0:
        return {"route_id": route_id, "profile": profile, "leg": legs[0],
                "promoted": 0, "note": "already the primary route"}
    for leg in legs:
        refused = _promote_refusal(route_id, profile, alt_index, leg)
        if refused:
            return refused

    try:
        import route_record as _record
        _rec = _record.before_promote(route_id, profile, legs, alt_index)
    except Exception as e:
        _record, _rec = None, None
        print(f"route record: {route_id} not read before promote: {e}")
    TMP = -1
    # tenant_id is a WHERE condition on all three legs of the swap and never appears in
    # a SET clause: the rows are being re-indexed within one tenant, not moved between.
    for leg in legs:
        db.execute(
            "UPDATE route_geometry SET alt_index = ? WHERE tenant_id = ? AND route_id = ? "
            "AND vehicle_profile = ? AND leg = ? AND alt_index = 0",
            (TMP, db.current_tenant(), route_id, profile, leg))
        db.execute(
            "UPDATE route_geometry SET alt_index = 0 WHERE tenant_id = ? AND route_id = ? "
            "AND vehicle_profile = ? AND leg = ? AND alt_index = ?",
            (db.current_tenant(), route_id, profile, leg, alt_index))
        db.execute(
            "UPDATE route_geometry SET alt_index = ? WHERE tenant_id = ? AND route_id = ? "
            "AND vehicle_profile = ? AND leg = ? AND alt_index = ?",
            (alt_index, db.current_tenant(), route_id, profile, leg, TMP))
    if _record is not None:                                  # 17 Nov 2026: written before refresh_zones' sync reads it
        _record.after_promote(_rec, who=who)
    road_sections._rebuild_quietly("alternative promoted")   # 12 Oct 2026: a new primary
    route_choice.refresh_quietly("alternative promoted")     # 28 Oct 2026 (task 0c): the main line changed
    try:                                                     # 29 Oct 2026 (task 3c): the marks follow the rows
        import holding as _holding
        _holding.mark_route(route_id)
    except Exception as e:
        print(f"holding: {route_id} not marked after promote: {e}")
    best = None
    try:                                                     # 17 Nov 2026: the card's new answer, the rule read once
        import route_best as _best
        ctx = _rec["ctx"].get() if _rec else None
        if ctx is None:
            ctx = _best.Context()
        else:
            ctx.reread()
        best = _best.card_answer(route_id, ctx)
    except Exception as e:
        print(f"best option: {route_id} not worked out after promote: {str(e)[:160]}")
    return {"route_id": route_id, "profile": profile, "leg": legs[0], "legs": legs,
            "promoted": alt_index, "swapped_with": 0, "best": best,
            "note": "Re-baking this route will restore HERE's own ranking."}


def _promote_refusal(route_id, profile, alt_index, leg):
    """None when this leg holds the option; else the reply that says why not (nothing is swapped)."""
    rows = db.query(
        "SELECT alt_index FROM route_geometry WHERE tenant_id = ? AND route_id = ? "
        "AND vehicle_profile = ? AND leg = ?", (db.current_tenant(), route_id, profile, leg))
    have = {r["alt_index"] for r in rows}
    if alt_index not in have:
        # Phase 4 regression, and worth naming rather than reporting as a bare miss: a
        # leg routed through a haul road comes back with ONE option, so there is never
        # an alternative 1 or 2 to promote on it. The generic message would read as a
        # cache miss and send someone re-baking to fix something that is working as
        # designed. See haul.route_with_haul().
        primary = db.query(
            "SELECT haul_zones FROM route_geometry WHERE tenant_id = ? AND route_id = ? AND "
            "vehicle_profile = ? AND leg = ? AND alt_index = 0",
            (db.current_tenant(), route_id, profile, leg))
        tag = (primary[0].get("haul_zones") if primary else None) or ""
        # 17 Oct 2026 (D109): a gate's access road is not "a haul road on this leg" here — a leg with only access
        # roads keeps HERE's alternatives (haul.route_with_haul), so a missing index there is a plain cache miss
        _access = gate_access_zone_ids()
        on_haul = [z.strip() for z in tag.split(",") if z.strip() and z.strip() not in _access]
        if on_haul:
            return {"error": f"no alternative {alt_index}: this leg runs through haul "
                             f"road(s) {', '.join(on_haul)}, and a leg with a haul road "
                             f"is routed as a single option. Detach the haul road to get "
                             f"alternatives back.",
                    "haul_zones": on_haul, "alternatives_available": sorted(have)}
        return {"error": f"no alternative {alt_index} cached for {conversions.vehicle_label(conversions.load_factors(), profile)} / {leg}"}
    return None


# --------------------------------------------------------------------------- #
#  Diagnostics                                                                 #
# --------------------------------------------------------------------------- #
def factors_diagnostics():
    """
    Show how each vehicle profile actually resolves against factors.json.

    Several distinct faults present identically in the UI — a profile string in the
    database that no longer matches a key in factors.json, a deployed factors.json
    older than the repo's, or vehicles that genuinely share an emissions figure — and
    all three make the analysis table look like it is ignoring the vehicle. This
    prints the resolved numbers next to the raw keys so they can be told apart.

    'matched' false is the alarm: it means the lookup fell through to _default and
    every such profile will report identical payload and CO2 no matter what.
    """
    factors = conversions.load_factors()
    veh = factors.get("vehicles", {}) or {}
    known = {k for k in veh if not k.startswith("_")}
    default = veh.get("_default", {}) or {}
    plan = factors.get("planning", {}) or {}

    # every profile string that actually appears in cached geometry
    used = sorted({g["vehicle_profile"] for g in
                   db.query("SELECT DISTINCT vehicle_profile FROM route_geometry "
                            "WHERE tenant_id = ?", (db.current_tenant(),))})

    rows = []
    for prof in sorted(known | set(used)):
        v = veh.get(prof)
        matched = v is not None
        v = v or default
        load_m, unload_m = _turnaround_minutes(prof, factors)
        rows.append({
            "profile": prof,
            "in_factors": matched,
            "in_database": prof in used,
            "payload_t": v.get("payload_t", default.get("payload_t")),
            # the RESOLVED figure (12 Oct 2026, B2): what route_analysis and costlines will
            # use for this profile, fallback included — never a raw null
            "emissions_kg_co2e_per_km": conversions._emissions(factors, prof),
            "gross_weight_kg": (v.get("routing", {}) or {}).get("gross_weight_kg"),
            "tare_weight_kg": here_routing.tare_weight_kg(prof, factors) if matched else None,
            "load_minutes": load_m, "unload_minutes": unload_m,
            # ⚠️ the UNLOADING component only. This diagnostic catalogues vehicles, and
            # a vehicle has no route, so it has no gates and therefore no induction or
            # internal-travel time. Naming it turnaround_hr here would invite exactly
            # the comparison that must never be made — this figure and a route's
            # turnaround are different quantities from Phase 5a onward.
            "unloading_hr": round((load_m + unload_m) / 60.0, 3),
            "truck_params_laden": here_routing._truck_params(prof, factors, laden=True),
            "truck_params_unladen": here_routing._truck_params(prof, factors, laden=False),
        })

    unmatched = [r["profile"] for r in rows if r["in_database"] and not r["in_factors"]]
    emis = [r["emissions_kg_co2e_per_km"] for r in rows if r["in_factors"]]
    pay = [r["payload_t"] for r in rows if r["in_factors"]]
    return {
        "factors_path": conversions._FACTORS_PATH,
        "planning": plan,
        "vehicles": rows,
        "warnings": (
            ([f"{p!r} is stored in route_geometry but is not a key in factors.json — "
              f"it falls back to _default, so its payload and CO2 will match every other "
              f"unmatched profile. Re-bake after fixing the name." for p in unmatched])
            + ([] if len(set(emis)) > 1 else
               ["Every vehicle in factors.json carries the same emissions figure, so CO2 "
                "will be identical across vehicles by definition. Check factors.json is "
                "the version you think it is."])
            + ([] if len(set(pay)) > 1 else
               ["Every vehicle in factors.json carries the same payload."])
            # 12 Oct 2026 (the review and fix pass): a tenant's stored config is read before the
            # file, so a config saved before the one-fallback rule keeps its own _default figure
            + ([] if conversions._stored_factor(default) in (None, conversions.FALLBACK_KG_CO2E_PER_KM) else
               [f"_default carries {conversions._stored_factor(default)} kg CO2e/km, not the published "
                f"fallback {conversions.FALLBACK_KG_CO2E_PER_KM} (DESNZ 2026, all HGVs, average laden). "
                "This tenant's stored factors predate 12 Oct 2026: reset the Config page to file, or "
                "re-import the package, to use the published figure."])
        ),
    }


def route_diagnostics(route_id, profile=DEFAULT_PROFILE, probe=False):
    """
    Everything known about one route for one profile: the coordinates actually routed
    to (gate or marker), what is cached, and — with probe=True — a live HERE call
    showing exactly what was sent and what came back.

    probe=True costs two HERE requests (one per leg). It is the only way to see
    whether HERE declined an alternatives request or whether truck parameters reached
    it at all.
    """
    r = db.query("SELECT * FROM routes WHERE tenant_id = ? AND id = ?",
                 (db.current_tenant(), route_id))
    if not r:
        return {"error": "route not found", "route_id": route_id}
    r = r[0]
    locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?",
                                        (db.current_tenant(),))}
    o, d = locs.get(r["origin_id"]), locs.get(r["dest_id"])
    if not o or not d:
        return {"error": "missing origin/destination", "route_id": route_id}

    # Phase 5a: four resolutions, not two. Each end is entered and left, and with
    # one-way gates those are different points — which is exactly what this diagnostic
    # exists to show, because nothing else in the system makes it visible.
    o_exit = _waypoint_full(o, "exit", r.get("origin_gate_id"))
    o_entry = _waypoint_full(o, "entry", r.get("origin_gate_id"))
    d_entry = _waypoint_full(d, "entry", r.get("dest_gate_id"))
    d_exit = _waypoint_full(d, "exit", r.get("dest_gate_id"))
    o_lat, o_lon = o_exit["lat"], o_exit["lon"]      # the loaded leg starts here
    d_lat, d_lon = d_entry["lat"], d_entry["lon"]    # and ends here

    def _end(loc, sel, leave, arrive):
        return {
            "id": loc["id"], "name": loc["name"],
            "marker": [loc["lat"], loc["lon"]],
            # the pre-5a pair, kept so a mismatch between it and the migrated gate is
            # visible rather than inferred
            "gate": [loc.get("gate_lat"), loc.get("gate_lon")],
            "selected_gate_id": sel,
            "leaves_by": {"gate_id": leave["gate_id"], "name": leave["gate_name"],
                          "point": [leave["lat"], leave["lon"]],
                          "source": leave["source"], "blocked": leave["blocked"]},
            "arrives_by": {"gate_id": arrive["gate_id"], "name": arrive["gate_name"],
                           "point": [arrive["lat"], arrive["lon"]],
                           "source": arrive["source"], "blocked": arrive["blocked"]},
            "asymmetric": (leave["lat"], leave["lon"]) != (arrive["lat"], arrive["lon"]),
            "using_gate": leave["source"] in ("selected", "default")
                          or arrive["source"] in ("selected", "default"),
        }

    out = {
        "route_id": route_id, "profile": profile,
        "origin": dict(_end(o, r.get("origin_gate_id"), o_exit, o_entry),
                       routed_to=[o_lat, o_lon]),
        "destination": dict(_end(d, r.get("dest_gate_id"), d_exit, d_entry),
                            routed_to=[d_lat, d_lon]),
        "gate_blockers": gates.bake_blockers(r, o, d),
        "cached": [
            {"leg": g["leg"], "alt_index": g["alt_index"], "distance_km": g["distance_km"],
             "duration_hr": g["duration_hr"], "has_geometry": bool(g["geometry"]),
             "error": g["error"], "computed_at": g["computed_at"]}
            for g in db.query(
                "SELECT * FROM route_geometry WHERE tenant_id = ? AND route_id = ? "
                "AND vehicle_profile = ? ORDER BY leg, alt_index",
                (db.current_tenant(), route_id, profile))
        ],
        "here_configured": here_routing.configured(),
    }
    _probe_avoid, _zone_tag = active_avoid()
    out["zones_in_force"] = [z for z in _zone_tag.split(",") if z]
    out["avoid_areas"] = _probe_avoid
    if probe:
        factors = conversions.load_factors()
        out["probe"] = {
            # the probe must send the same avoid[areas] a real bake would, or it
            # answers a different question from the one being diagnosed
            "loaded": here_routing.probe(o_lat, o_lon, d_lat, d_lon, profile, factors,
                                         avoid_areas=(_probe_avoid or None), laden=True),
            # the return leg leaves the destination and arrives at the origin, so it is
            # d_exit -> o_entry and NOT the loaded pair reversed. Probing the reversed
            # pair would compare two routes that no bake will ever produce.
            "return": here_routing.probe(d_exit["lat"], d_exit["lon"],
                                         o_entry["lat"], o_entry["lon"], profile, factors,
                                         avoid_areas=(_probe_avoid or None), laden=False),
        }
        L, R = out["probe"]["loaded"], out["probe"]["return"]
        ld = (L.get("summaries") or [{}])[0].get("distance_km")
        rd = (R.get("summaries") or [{}])[0].get("distance_km")
        out["probe"]["legs_differ"] = (ld is not None and rd is not None and ld != rd)
        # ⚠️ with asymmetric gates the legs differ for TWO reasons at once — different
        # roads and different endpoints. Said here so a distance gap is not read as a
        # routing finding when it is a gate placement.
        out["probe"]["endpoints_differ"] = (
            (o_exit["lat"], o_exit["lon"]) != (o_entry["lat"], o_entry["lon"])
            or (d_entry["lat"], d_entry["lon"]) != (d_exit["lat"], d_exit["lon"]))
    return out


def road_class_diagnostics(route_id, profile=DEFAULT_PROFILE, leg="loaded"):
    """
    13 Oct 2026 (bundle C, decision 2a): what does HERE return when asked for road attributes
    (functional class, road numbers) on this leg? The endpoints resolve exactly as the bake's
    (departure_diagnostics' rule). One HERE request; writes nothing; nothing reads the answer.
    """
    if leg not in LEGS:
        return {"error": f"leg must be one of {LEGS}", "leg": leg}
    r = db.query("SELECT * FROM routes WHERE tenant_id = ? AND id = ?", (db.current_tenant(), route_id))
    if not r:
        return {"error": "route not found", "route_id": route_id}
    r = r[0]
    locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?", (db.current_tenant(),))}
    o, d = locs.get(r["origin_id"]), locs.get(r["dest_id"])
    if not o or not d:
        return {"error": "missing origin/destination", "route_id": route_id}
    if leg == "loaded":
        a = _waypoint_full(o, "exit", r.get("origin_gate_id"))
        b = _waypoint_full(d, "entry", r.get("dest_gate_id"))
    else:
        a = _waypoint_full(d, "exit", r.get("dest_gate_id"))
        b = _waypoint_full(o, "entry", r.get("origin_gate_id"))
    out = {"route_id": route_id, "profile": profile, "leg": leg, "from": [a["lat"], a["lon"]], "to": [b["lat"], b["lon"]],
           "here_configured": here_routing.configured()}
    if not out["here_configured"]:
        out["error"] = "HERE_API_KEY is not set on the server"
        return out
    out["probe"] = here_routing.road_class_probe(a["lat"], a["lon"], b["lat"], b["lon"], profile,
                                                 conversions.load_factors(), laden=(leg == "loaded"))
    return out


def _via_point(via):
    """`via` as typed on the address ("lat,lon") -> (lat, lon), or None when it is not one point on the globe."""
    try:
        lat, lon = [float(x) for x in str(via).split(",")]
    except Exception:
        return None
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return None
    return (lat, lon)


def no_through_diagnostics(route_id, profile=DEFAULT_PROFILE, leg="loaded", via=None):
    """
    12 Nov 2026 (notes/session-1112-here-limits-why.md): what does the router hold about lorry restrictions along this
    leg, loading-only ("no-through") ones included? A bake's answer cannot say: it asks for the line and its summary
    only, and HERE reports a loading-only restriction as no notice at all.

    The leg resolves exactly as the bake's (leg_request: the gate each end is left by / arrived at, the laden flag
    flipped for the return leg, the return leg d_exit -> o_entry). Where a gate has an access road the bake's router
    call runs between the access roads' ROAD ends, not the gates (haul._route_access_alternatives), and so does this
    one. It sends the bake's permanent avoid areas (active_avoid) and the bake's pinned departure time. `via`
    ("lat,lon") adds ONE pass-through point, to force the line along a road the router no longer picks.

    ⚠️ A leg with a haul road part way along it is baked as several router calls; this makes one, road end to road
    end, and says so (`mid_leg_roads`). One HERE request; writes nothing; nothing reads the answer.
    """
    if leg not in LEGS:
        return {"error": f"leg must be one of {LEGS}", "leg": leg}
    via_pt = None
    if via not in (None, ""):
        via_pt = _via_point(via)
        if via_pt is None:
            return {"error": "via must be one point as lat,lon (for example 52.7240,-0.8436)", "via": str(via)[:80]}
    r = db.query("SELECT * FROM routes WHERE tenant_id = ? AND id = ?", (db.current_tenant(), route_id))
    if not r:
        return {"error": "route not found", "route_id": route_id}
    r = r[0]
    locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?", (db.current_tenant(),))}
    o, d = locs.get(r["origin_id"]), locs.get(r["dest_id"])
    if not o or not d:
        return {"error": "missing origin/destination", "route_id": route_id}
    req = leg_request(r, o, d, leg)
    a, b, steps = req["a"], req["b"], req["steps"]
    # the bake's router call: from the road end of the access road it leaves by to the road end of the one it arrives by
    dep = steps[0] if steps and steps[0].get("gate_role") == "exit" else None
    arr = steps[-1] if steps and steps[-1].get("gate_role") == "entry" else None
    frm = tuple(dep["exit"]) if dep else (a["lat"], a["lon"])
    to = tuple(arr["entry"]) if arr else (b["lat"], b["lon"])
    mid = [s for s in steps if s is not dep and s is not arr]
    avoid, zone_tag = active_avoid()
    factors = conversions.load_factors()
    bake_at = here_routing.bake_departure_time()
    out = {
        "route_id": route_id, "profile": profile, "leg": leg,
        "profile_in_factors": profile in (factors.get("vehicles", {}) or {}),
        "gate_points": {"from": [a["lat"], a["lon"]], "to": [b["lat"], b["lon"]]},
        "gate_sources": {"from": a["source"], "to": b["source"]},
        "from": list(frm), "to": list(to),
        "steps": [{"zone_id": s["zone_id"], "gate_role": s.get("gate_role"), "mode": s.get("mode")} for s in steps],
        "mid_leg_roads": [s["zone_id"] for s in mid],
        "same_request_as_bake": not mid and via_pt is None,
        "zones_in_force": [z for z in zone_tag.split(",") if z],
        "avoid_areas": avoid,
        "bake_time": bake_at,
        "via": (list(via_pt) if via_pt else None),
        "here_configured": here_routing.configured(),
    }
    if mid:
        out["note"] = ("The bake splits this leg at the drawn roads in mid_leg_roads (several router calls); this is "
                       "one call from road end to road end, so its line is not the bake's.")
    if frm[0] is None or frm[1] is None or to[0] is None or to[1] is None:
        out["error"] = "an end of this leg has no coordinates"
        return out
    if not out["here_configured"]:
        out["error"] = "HERE_API_KEY is not set on the server"
        return out
    out["probe"] = here_routing.no_through_probe(frm[0], frm[1], to[0], to[1], profile, factors,
                                                 laden=(leg == "loaded"), via=via_pt,
                                                 avoid_areas=(avoid or None), departure_time=bake_at)
    return out


def departure_diagnostics(route_id, profile=DEFAULT_PROFILE, leg="loaded", times=None,
                          alternatives=ALTERNATIVES, plan=False):
    """
    Is a baked route reproducible, or is it a snapshot of the minute it was baked? And (29 Oct 2026, task 0f-1a) how
    do the leg's options' drive times move with the hour, and are they the options the bake stored?

    2026-09-09. R001's laden leg was baked at 06:29 as 16.15 km and answered 15.11 km when
    the identical request was replayed ~90 minutes later — while its return leg reproduced
    to the metre. Nothing in the request pins a departure time, so this replays the SAME
    leg across several departureTime values and a control with none at all.

    29 Oct 2026 (task 0f-1a): it replays the BAKE's own request. Since 16 Oct every gate has an access road and the bake
    routes each leg through haul.route_with_haul (one HERE call between the two access roads' road ends, HERE's
    alternatives spliced between them, D109), while this kept asking plain here_routing.routes() from the gate points
    for one option. It now takes the ends and the drawn roads from leg_request() (the bake's own resolution), the
    permanent zones from active_avoid() (the bake's), asks for `alternatives` options (the bake's 3 by default), and
    names each option it gets back by the STORED option with the same line (`stored_alt`; None = a road not stored).

    ⚠️ The return leg is d_exit -> o_entry, NOT the loaded pair reversed (leg_request), and the laden flag flips with
    the leg: HERE picks roads partly on gross weight.

    `plan=True` makes NO HERE call: it answers the times it would try, the stored options and an estimate of the calls.
    Otherwise it costs one request per time tried plus `any` and two controls (more on a leg with a haul road part
    way along it: each row says how many it took, `here_calls`). Writes nothing.
    """
    if leg not in LEGS:
        return {"error": f"leg must be one of {LEGS}", "leg": leg}
    alternatives = max(1, min(int(alternatives or 1), ALTERNATIVES))
    r = db.query("SELECT * FROM routes WHERE tenant_id = ? AND id = ?",
                 (db.current_tenant(), route_id))
    if not r:
        return {"error": "route not found", "route_id": route_id}
    r = r[0]
    locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?",
                                        (db.current_tenant(),))}
    o, d = locs.get(r["origin_id"]), locs.get(r["dest_id"])
    if not o or not d:
        return {"error": "missing origin/destination", "route_id": route_id}
    req = leg_request(r, o, d, leg)
    a, b, steps = req["a"], req["b"], req["steps"]
    avoid, zone_tag = active_avoid()
    # what is stored now: every option of this leg, so each answer can be named by the stored line it matches
    stored = db.query(
        "SELECT alt_index, geometry, distance_km, duration_hr, computed_at FROM route_geometry "
        "WHERE tenant_id = ? AND route_id = ? AND vehicle_profile = ? AND leg = ? AND geometry IS NOT NULL "
        "ORDER BY alt_index",
        (db.current_tenant(), route_id, profile, leg))
    stored_rows, by_print = [], {}
    for s in stored:
        try:
            fp = here_routing._fingerprint(json.loads(s["geometry"]))
        except Exception:
            fp = None
        stored_rows.append({"alt_index": s["alt_index"], "distance_km": s["distance_km"],
                            "duration_hr": s["duration_hr"], "computed_at": s["computed_at"], "fingerprint": fp})
        if fp and fp not in by_print:
            by_print[fp] = s["alt_index"]
    primary = next((s for s in stored_rows if s["alt_index"] == 0), None)
    if times is None:
        times, tz_note = here_routing.default_departure_times()
    else:
        tz_note = None
    times = list(times)
    # 29 Oct 2026 (D94): the bake now asks for a pinned weekday hour, so the stored line is compared with THAT hour's
    # answer (added to the hours tried when it is not one of them), not with HERE's "now"
    bake_at = here_routing.bake_departure_time()
    if bake_at not in times:
        times = [bake_at] + times
    access_only = haul.access_roads_only(steps)
    try:
        per_request = haul._here_calls_for([(route_id, profile, leg)])   # the bake's own count of one leg's calls
    except Exception:
        per_request = None
    out = {
        "route_id": route_id, "profile": profile, "leg": leg, "alternatives": alternatives,
        "from": [a["lat"], a["lon"]], "to": [b["lat"], b["lon"]],
        "gate_sources": {"from": a["source"], "to": b["source"]},
        "steps": [{"zone_id": s["zone_id"], "gate_role": s.get("gate_role"), "mode": s.get("mode")} for s in steps],
        "access_roads_only": access_only,
        "zones_in_force": [z for z in zone_tag.split(",") if z],
        "cached": ({k: primary[k] for k in ("distance_km", "duration_hr", "computed_at")} if primary else None),
        "stored": stored_rows,
        "times": times,
        "bake_time": bake_at,
        # before the run: the requests (each time, `any`, two controls) x the calls one leg costs (haul._here_calls_for,
        # the count the zone screens quote: one between two gate access roads, one more per haul road part way along)
        "here_calls_estimate": ((len(times) + 3) * per_request if per_request else None),
        "here_configured": here_routing.configured(),
    }
    if plan:
        out["plan_only"] = True
        return out
    if not out["here_configured"]:
        out["error"] = "HERE_API_KEY is not set on the server"
        return out
    factors = conversions.load_factors()

    def replay(dep):
        return haul.route_with_haul(a["lat"], a["lon"], b["lat"], b["lon"], profile, steps,
                                    factors=factors, avoid_areas=(avoid or None),
                                    laden=(leg == "loaded"), alternatives=alternatives,
                                    departure_time=dep)

    out["experiment"] = here_routing.departure_probe(
        a["lat"], a["lon"], b["lat"], b["lon"], profile, factors,
        avoid_areas=(avoid or None), laden=(leg == "loaded"), times=times,
        alternatives=alternatives, route_fn=replay)
    if tz_note:
        out["experiment"]["timezone_note"] = tz_note
    for row in out["experiment"]["rows"]:
        for opt in row.get("option_list") or []:
            opt["stored_alt"] = by_print.get(opt.get("fingerprint"))
    out["here_calls"] = sum(row.get("here_calls") or 0 for row in out["experiment"]["rows"])
    # does the answer at the bake's own pinned hour still match the stored row? (before D94 the bake sent no time, and
    # this compared the no-time control)
    ctl = next((x for x in out["experiment"]["rows"] if x["label"] == bake_at), {})
    if primary and ctl.get("distance_km") is not None:
        gap = round(ctl["distance_km"] - (primary["distance_km"] or 0), 2)
        out["cached_vs_live_km"] = gap
        out["cached_reproduces"] = (abs(gap) < 0.01)
        out["bake_time_is_stored_primary"] = (ctl.get("fingerprint") is not None
                                              and ctl.get("fingerprint") == primary.get("fingerprint"))
    return out


def compare_profiles(route_id, profiles=None, probe=False):
    """
    Route the same pair for several vehicles and show whether anything differs.

    Answers the question the UI can't: when every vehicle draws the same line, is that
    because the road network offers no alternative, or because the vehicle's
    dimensions never reached HERE?
    """
    factors = conversions.load_factors()
    profiles = profiles or [p for p in conversions.vehicle_names(factors)]
    r = db.query("SELECT * FROM routes WHERE tenant_id = ? AND id = ?",
                 (db.current_tenant(), route_id))
    if not r:
        return {"error": "route not found", "route_id": route_id}
    r = r[0]
    locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?",
                                        (db.current_tenant(),))}
    o, d = locs.get(r["origin_id"]), locs.get(r["dest_id"])
    if not o or not d:
        return {"error": "missing origin/destination", "route_id": route_id}
    # the loaded leg's real endpoints: out of the origin, into the destination
    o_lat, o_lon = _waypoint(o, "exit", r.get("origin_gate_id"))
    d_lat, d_lon = _waypoint(d, "entry", r.get("dest_gate_id"))

    _probe_avoid, _zone_tag = active_avoid()
    rows = []
    for p in profiles:
        cached = db.query(
            "SELECT distance_km, duration_hr FROM route_geometry WHERE tenant_id = ? "
            "AND route_id = ? AND vehicle_profile = ? AND leg = 'loaded' AND alt_index = 0",
            (db.current_tenant(), route_id, p))
        entry = {"profile": p,
                 "cached_km": cached[0]["distance_km"] if cached else None,
                 "gross_weight_kg": here_routing._truck_params(p, factors, laden=True)
                                        .get("vehicle[grossWeight]")}
        if probe:
            pr = here_routing.probe(o_lat, o_lon, d_lat, d_lon, p, factors,
                                    avoid_areas=(_probe_avoid or None), laden=True)
            entry["live_km"] = (pr.get("summaries") or [{}])[0].get("distance_km")
            entry["routes_returned"] = pr.get("routes_returned")
            entry["truck_params_present"] = pr.get("truck_params_present")
            entry["error"] = pr.get("error")
        rows.append(entry)

    key = "live_km" if probe else "cached_km"
    vals = [r0[key] for r0 in rows if r0.get(key) is not None]
    return {
        "route_id": route_id, "rows": rows,
        "all_identical": len(set(vals)) <= 1 and len(vals) > 1,
        "note": ("Every vehicle produced the same distance. That is plausible on a sparse "
                 "network with no weight-restricted roads on this pair — check "
                 "truck_params_present is true and gross weights differ before treating "
                 "it as a fault." if len(set(vals)) <= 1 and len(vals) > 1
                 else "Vehicles produced differing distances, so truck parameters are "
                      "reaching HERE."),
        "zones_in_force": [z for z in _zone_tag.split(",") if z],
    }


def zones_diagnostics(route_id=None, profile=DEFAULT_PROFILE, probe=False):
    """
    What the zone layer would actually send to HERE, and — with probe=true — what HERE
    actually does with it.

    This exists because the number of avoid[areas] HERE will accept, and what it does
    when handed a box that encloses a route's own endpoint, are questions this codebase
    has never verified against the live API. Rather than encode a guessed limit, the
    diagnostic sends the current set on a real route and hands back the raw request and
    response, with and without the zones, so a difference is attributable rather than
    inferred from a single number. probe=true spends two HERE requests.

    With no route_id it reports the zone set only and spends nothing.
    """
    avoid, tag = active_avoid()
    try:
        zs = zones.routing_zones()
    except Exception as e:
        return {"error": f"zones unavailable: {e}", "avoid_areas": avoid}

    out = {
        "zones_in_force": [{"id": z["id"], "name": z["name"], "kind": z["kind"],
                            "starts_on": z["starts_on"], "ends_on": z["ends_on"],
                            "bbox": z["bbox"], "avoid_area": z["avoid_area"]} for z in zs],
        "count": len(zs),
        "avoid_areas": avoid,
        "zones_applied_tag": tag,
        "here_configured": here_routing.configured(),
        # how many baked legs carry each provenance, so "is the network baked against the
        # zones I think it is" is answerable without opening the database
        "baked_legs_by_tag": {},
        "note": ("HERE's own limit on the number of avoid[areas] is NOT enforced here and "
                 "has never been verified against the live API. If a bake starts failing "
                 "once several zones exist, run this with probe=true and read the error "
                 "HERE actually returns."),
    }
    try:
        for row in db.query("SELECT zones_applied, COUNT(*) AS n FROM route_geometry "
                            "WHERE tenant_id = ? GROUP BY zones_applied",
                            (db.current_tenant(),)):
            k = row["zones_applied"]
            out["baked_legs_by_tag"]["(pre-Phase-3)" if k is None else (k or "(none)")] = row["n"]
    except Exception:
        pass   # column added by the Phase 3 migration; absent on a database that skipped it

    if route_id and probe:
        r = db.query("SELECT * FROM routes WHERE tenant_id = ? AND id = ?",
                     (db.current_tenant(), route_id))
        if not r:
            out["probe_error"] = f"route {route_id} not found"
            return out
        r = r[0]
        locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?",
                                            (db.current_tenant(),))}
        o, d = locs.get(r["origin_id"]), locs.get(r["dest_id"])
        if not o or not d:
            out["probe_error"] = "missing origin/destination"
            return out
        o_lat, o_lon = _waypoint(o, "exit", r.get("origin_gate_id"))
        d_lat, d_lon = _waypoint(d, "entry", r.get("dest_gate_id"))
        factors = conversions.load_factors()
        out["probe"] = {
            "route_id": route_id, "profile": profile,
            "with_zones": here_routing.probe(o_lat, o_lon, d_lat, d_lon, profile, factors,
                                             avoid_areas=(avoid or None), laden=True),
            "without_zones": here_routing.probe(o_lat, o_lon, d_lat, d_lon, profile,
                                                factors, laden=True),
        }
    return out


# --------------------------------------------------------------------------- #
#  Route analysis (Phase 1-tail Step C)                                        #
# --------------------------------------------------------------------------- #
def _turnaround_minutes(profile, factors):
    """
    Load and unload minutes for a vehicle.

    These were a single pair of global constants, which made every vehicle's haul cycle
    identical whenever HERE returned the same drive time — a 3.5t rigid and a 29t artic
    do not turn round in the same twenty minutes. Per-vehicle values in factors.json
    take precedence; the global planning figures remain the fallback so an incomplete
    factors.json still works.
    """
    plan = factors.get("planning", {}) or {}
    v = (factors.get("vehicles", {}) or {}).get(profile) or {}
    default = (factors.get("vehicles", {}) or {}).get("_default", {}) or {}
    load = v.get("load_minutes", default.get("load_minutes", plan.get("load_minutes", 0)))
    unload = v.get("unload_minutes", default.get("unload_minutes", plan.get("unload_minutes", 0)))
    return float(load or 0), float(unload or 0)


#: B5, answered 2026-08-30: **(c) — both, drawn road wins.**
#:
#: Internal travel had two homes and they overlap. Phase 4 substitutes a drawn haul
#: road's assigned speed into route_geometry.duration_hr, and route_analysis() reads
#: duration_hr for cycle time — so a route with a drawn internal road ALREADY carries
#: its internal minutes. B4 then asked for an internal-travel component inside
#: turnaround_hr. Adding both counts the same minutes twice, and a cycle time that is
#: too long makes every fleet-size number too big — wrong in the direction that looks
#: cautious, which is the hardest kind to notice.
#:
#: The rule, and it is a rule rather than a default:
#:   * a route with any attached haul road takes its internal travel from the geometry
#:     and gets NO flat figure;
#:   * a route with none takes the flat per-gate figure;
#:   * `internal_travel_source` says which happened, on every row.
#:
#: ⚠️ The precedence is per ROUTE, not per end, because in 5a nothing says which end a
#: haul road belongs to — route_haul_roads records the route and the traversal order,
#: not the site. A route with a drawn road at the origin and a flat figure owed at the
#: destination therefore under-counts. 5b's gate<->area links are what make this
#: per-end, and this note is the reason they have to.
INTERNAL_TRAVEL_SOURCES = ("drawn_road", "flat", "none")


def gate_access_zone_ids():
    """16 Oct 2026: the haul roads that are some gate's ACCESS ROAD (public road -> gate). One query."""
    try:
        return {g["access_zone_id"] for g in db.query(
            "SELECT access_zone_id FROM location_gates WHERE tenant_id = ? AND access_zone_id IS NOT NULL",
            (db.current_tenant(),)) if g.get("access_zone_id")}
    except Exception:
        return set()     # location_gates may not have the column yet on a cold database


def drawn_road_on(rows, access_ids=None):
    """
    B5(c): does a drawn haul road on these geometry rows already carry the gate-to-face minutes?

    16 Oct 2026: a gate's ACCESS ROAD does not count. It runs from the public road to the gate (the bellmouth), not
    from the gate to the face, so a route along one still pays the gate's flat gate-to-face minutes. Without this,
    drawing an access road to every gate (the user, 16 Oct) would have quietly dropped every gate's internal travel.
    """
    access_ids = gate_access_zone_ids() if access_ids is None else access_ids
    for g in rows:
        if not g:
            continue
        for z in (g.get("haul_zones") or "").split(","):
            if z.strip() and z.strip() not in access_ids:
                return True
    return False


def _turnaround_parts(profile, factors, origin=None, dest=None, route=None,
                      has_drawn_road=False, gates_by_loc=None, locs=None):
    """
    B4: turnaround as three named components instead of one number.

      unloading       load_minutes + unload_minutes, per vehicle, from factors.json.
                      Unchanged from pre-5a — this IS the old turnaround.
      safety          B3 induction, per GATE, applied to whatever arrives. Charged at
                      the gate the truck ARRIVES by at each end, once per cycle each.
      internal travel the flat per-gate figure, or nothing when a drawn road already
                      carries it. See INTERNAL_TRAVEL_SOURCES above.

    🔴 THE INVARIANT THIS FUNCTION MUST KEEP. On a database with no gate rows — or with
    gates whose two new minute fields are NULL, which is exactly what the legacy
    migration creates — safety and internal travel are both 0.0 and `total_minutes`
    equals load + unload to the digit. That is what makes the split observably not a
    change to anybody's numbers on the day it ships. test_phase5a.py asserts it across
    every vehicle profile in factors.json, and it is the assertion the kickoff note
    demanded before any number moves.
    """
    load_m, unload_m = _turnaround_minutes(profile, factors)
    safety_m = 0.0
    flat_internal_m = 0.0
    gbl = gates_by_loc or {}
    route = route or {}
    for loc, gate_id in ((origin, route.get("origin_gate_id")),
                         (dest, route.get("dest_gate_id"))):
        if not loc:
            continue
        # the ARRIVAL gate at each end: induction happens on the way in, and the flat
        # internal-travel figure is the run from that gate to the working face
        try:
            r = gates.resolve(loc, "entry", gate_id, gates=gbl.get(loc.get("id")))
        except Exception:
            continue     # location_gates may not exist yet on a cold database
        safety_m += float(r.get("safety_minutes") or 0.0)
        flat_internal_m += float(r.get("internal_travel_minutes") or 0.0)

    if has_drawn_road:
        internal_m, source = 0.0, "drawn_road"
    elif flat_internal_m > 0:
        internal_m, source = flat_internal_m, "flat"
    else:
        internal_m, source = 0.0, "none"

    # 29 Oct 2026 (task 3c): the holding area's own check minutes, where this lorry calls off (0.0 with none)
    try:
        import holding as _holding
        # 11 Nov 2026 (X-F1 part 2): `locs` = the location rows route_analysis already read, so the holding area's row
        # is not read again for every row
        holding_m = _holding.cycle_minutes(route, origin, dest, profile, gates_by_loc=gbl, factors=factors,
                                           locs=locs)
    except Exception:
        holding_m = 0.0

    total = load_m + unload_m + safety_m + internal_m + holding_m
    return {
        "holding_minutes": holding_m,
        "load_minutes": load_m,
        "unload_minutes": unload_m,
        "unloading_minutes": load_m + unload_m,
        "safety_minutes": safety_m,
        "internal_travel_minutes": internal_m,
        "internal_travel_source": source,
        # what the flat figure WOULD have been, kept even when the drawn road won. A
        # number that vanished silently is how someone later concludes the gate field
        # was never wired up.
        "internal_travel_flat_available": flat_internal_m,
        "total_minutes": total,
        "turnaround_hr": total / 60.0,
    }



#: 21 Oct 2026 (live OOM kills, notes live-502-1021.md): route_analysis() reads every column of route_geometry but the
#: polyline. It only tested the polyline for emptiness, and `SELECT *` brought the whole HERE geometry text of every leg
#: and alternative of the route into Python (hundreds of kB a route on live) once per call, which month-kpis made per
#: (route, vehicle) per month. `geometry` is now 1 where the stored polyline is non-empty and NULL where it is NULL or
#: '' — the same truth value the code tested — so every figure is unchanged (test_month_kpis_bulk.py holds them equal
#: to a SELECT * read). drawn_road_on() reads haul_zones only. The comparison with '' needs no detoast on Postgres
#: (texteq compares the lengths first).
ANALYSIS_GEOMETRY_SQL = (
    "SELECT tenant_id, route_id, vehicle_profile, leg, alt_index, "
    "CASE WHEN geometry IS NULL OR geometry = '' THEN NULL ELSE 1 END AS geometry, "
    "distance_km, duration_hr, computed_at, error, zones_applied, haul_zones, haul_km, duration_hr_here, avoids, "
    # 29 Oct 2026 (task 3c): the holding-area mark (the Routes page reads it with the row)
    "holding_id, holding_at_km, holding_tail_hr "
    "FROM route_geometry WHERE tenant_id = ? AND route_id = ?")


#: 11 Nov 2026 (X-F1 part 2): the same columns for every route of the tenant in one statement
ANALYSIS_GEOMETRY_ALL_SQL = ANALYSIS_GEOMETRY_SQL.replace(" AND route_id = ?", "")


def prefetch_analysis_geometry(pre):
    """
    Fill a route_analysis `pre` dict for EVERY route at once: the routes (the read route_analysis makes with `pre`)
    and every route's geometry rows from ONE statement, filed by route id (a route with no rows gets an empty list, as
    its own read would give). A route already in pre["geom"] keeps its rows. Row order within a route does not matter:
    route_analysis files the rows by (profile, leg, alternative), which is route_geometry's key. Runs once per `pre`.
    """
    if pre is None or pre.get("geom_all"):
        return
    if "routes" not in pre:
        pre["routes"] = {x["id"]: x for x in db.query("SELECT * FROM routes WHERE tenant_id = ?",
                                                      (db.current_tenant(),))}
    by_route = {}
    for g in db.query(ANALYSIS_GEOMETRY_ALL_SQL, (db.current_tenant(),)):
        by_route.setdefault(g["route_id"], []).append(g)
    geo = pre.setdefault("geom", {})
    for rid in pre["routes"]:
        geo.setdefault(rid, by_route.get(rid, []))
    pre["geom_all"] = True


def route_analysis(route_id, profiles=None, pre=None, pairs=None):
    """
    Haul-cycle figures for one route, per vehicle profile x alternative.

    A cycle is: drive out laden, unload, drive back empty, load again. Step B gives us
    a separately-routed return leg, so the cycle uses that real duration rather than
    assuming the way home mirrors the way out — they differ whenever the empty truck
    can use a road the laden one can't.

    Where a return leg hasn't been baked, the outbound duration stands in and the row
    is flagged 'return_estimated' rather than silently pretending to be measured.

    13 Oct 2026 (speed): `pre` is an optional dict that lives for ONE request (derived.cycle_for
    passes it). The routes, every location and every gate are read into it once, and each route's
    geometry rows once, however many (route, vehicle) pairs the request asks about. The Look-ahead
    read asked 57 pairs and re-read all locations and gates 57 times: 228 queries, each a network
    round trip on Render. Same rows, same answer; without `pre` nothing changes.

    28 Oct 2026 (task 0c): `pairs` = [(loaded_alt, return_alt), …] asks for those combinations instead of one row per
    stored laden option paired with the same return option. A dated zone can divert the laden and the empty leg onto
    different options (route_choice), so derived.cycle_for asks for exactly the pairs a month or a week uses. Each
    row then carries `return_alt_index`. Without `pairs` nothing changes.
    """
    if pre is not None:
        if "routes" not in pre:
            pre["routes"] = {x["id"]: x for x in db.query("SELECT * FROM routes WHERE tenant_id = ?",
                                                          (db.current_tenant(),))}
        r = [pre["routes"][route_id]] if route_id in pre["routes"] else []
    else:
        r = db.query("SELECT * FROM routes WHERE tenant_id = ? AND id = ?",
                     (db.current_tenant(), route_id))
    if not r:
        return {"error": "route not found", "route_id": route_id}

    factors = conversions.load_factors()
    plan = factors.get("planning", {}) or {}
    # 17 Oct 2026 (the user: "please use uk rules"): the lorry's day is the shift (at most 13 h) less the breaks the UK
    # drivers' hours rules require, driving at most 9 h — drivers_hours.lorry_day, the one rule every surface reads
    shift_hr, shift_capped = drivers_hours.shift_hours(factors)
    typed_shift_hr = drivers_hours.typed_shift_hours(factors)
    work_days = float(plan.get("working_days_per_month") or 22)
    veh = factors.get("vehicles", {}) or {}
    default_veh = veh.get("_default", {}) or {}

    # Phase 5a: the two ends and their gates, for the turnaround split. Resolved once
    # per route rather than per (profile x alternative) row — the gates do not vary
    # with the vehicle, and B3 says induction does not either.
    route_row = r[0]
    if pre is not None and "locs" in pre:
        locs = pre["locs"]
    else:
        locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?",
                                            (db.current_tenant(),))}
        if pre is not None:
            pre["locs"] = locs
    o_loc = locs.get(route_row.get("origin_id"))
    d_loc = locs.get(route_row.get("dest_id"))
    if pre is not None and "gates" in pre:
        gates_by_loc = pre["gates"]
    else:
        try:
            gates_by_loc = gates.gates_by_location()
        except Exception:
            gates_by_loc = {}   # location_gates may not exist yet on a cold database
        if pre is not None:
            pre["gates"] = gates_by_loc
    # 16 Oct 2026: the gates' access roads, from the rows already read (no extra query): they do not carry gate-to-face
    access_ids = {g["access_zone_id"] for gl in gates_by_loc.values() for g in gl if g.get("access_zone_id")}

    rows_by = {}
    geo_by = pre.setdefault("geom", {}) if pre is not None else {}
    if route_id not in geo_by:
        geo_by[route_id] = db.query(ANALYSIS_GEOMETRY_SQL, (db.current_tenant(), route_id))
    for g in geo_by[route_id]:
        if profiles and g["vehicle_profile"] not in profiles:
            continue
        rows_by.setdefault(g["vehicle_profile"], {}).setdefault(g["leg"], {})[g["alt_index"]] = g

    out = []
    for prof in sorted(rows_by):
        legs = rows_by[prof]
        loaded, ret = legs.get("loaded", {}), legs.get("return", {})
        v = veh.get(prof, {}) or {}
        payload_t = float(v.get("payload_t") or default_veh.get("payload_t") or 0)
        # 12 Oct 2026 (B2): the one lookup for every caller — own figure, derived electric,
        # the document's _default, else conversions.FALLBACK_KG_CO2E_PER_KM; a stored 0 stays 0
        # (the `or` chain here used to send it to _default while costlines read 0)
        co2_per_km = conversions._emissions(factors, prof)
        # turnaround varies by vehicle — a flatbed strapping a load is not a tipper
        load_m, unload_m = _turnaround_minutes(prof, factors)
        wanted = ([(int(la), int(ra)) for la, ra in pairs] if pairs is not None
                  else [(alt, None) for alt in sorted(loaded)])
        for alt, ralt in wanted:
            lg = loaded.get(alt)
            if not lg or not lg["geometry"]:
                continue
            # pair like-for-like where we can; otherwise fall back to the best return
            rg = (ret.get(ralt) if ralt is not None else None) or ret.get(alt if ralt is None else -1) or ret.get(0)
            if rg is not None and not rg["geometry"]:
                rg = None
            l_km = lg["distance_km"] or 0.0
            l_hr = lg["duration_hr"] or 0.0
            r_km = (rg["distance_km"] if rg else l_km) or 0.0
            r_hr = (rg["duration_hr"] if rg else l_hr) or 0.0
            # B5(c): the drawn road wins. `has_drawn_road` is read off the geometry
            # rows actually being costed, not off route_haul_roads — an attachment that
            # has not been baked yet contributes nothing to duration_hr, so charging it
            # as "already counted" would drop the flat figure for minutes nobody has.
            has_drawn_road = drawn_road_on((lg, rg), access_ids)
            parts = _turnaround_parts(prof, factors, origin=o_loc, dest=d_loc,
                                      route=route_row, has_drawn_road=has_drawn_road,
                                      gates_by_loc=gates_by_loc, locs=locs)
            turnaround_hr = parts["turnaround_hr"]
            cycle_hr = l_hr + r_hr + turnaround_hr
            # driving = both legs + gate-to-face travel; other work = loading, unloading, the gate check-in
            drive_min, other_min = drivers_hours.split_cycle(l_hr, r_hr, parts)
            day = drivers_hours.lorry_day(shift_hr, drive_min, other_min, typed_shift_h=typed_shift_hr)
            trips = day["trips"]
            total_km = round(l_km + r_km, 2)
            # 8 Nov 2026 (v2.1, the return journey): the loaded leg at the vehicle's laden figure, the empty way back at
            # its empty figure × the share this route charges (return_journey.py, the one rule every carbon figure reads)
            rj_mode, rj_source = return_journey.mode_for(route_row, (o_loc or {}).get("loc_type"), prof, factors)
            rj_share = return_journey.share(rj_mode, factors)
            rj = return_journey.trip_kg(factors, prof, l_km, r_km, rj_share)
            row = {
                "profile": prof, "alt_index": alt,
                "loaded_km": round(l_km, 2), "return_km": round(r_km, 2),
                "total_km": total_km,
                "loaded_hr": round(l_hr, 3), "return_hr": round(r_hr, 3),
                "cycle_hr": round(cycle_hr, 3),
                "trips_per_day": trips,
                "tonnes_per_day": round(trips * payload_t, 1),
                "tonnes_per_month": round(trips * payload_t * work_days, 1),
                "co2_kg_per_trip": round(rj["kg"], 1),
                "co2_kg_per_day": round(rj["kg"] * trips, 1),
                # the two legs apart, and what this route charges of the way back (Data → Routes; NULL = guessed)
                "co2_loaded_kg_per_trip": round(rj["loaded_kg"], 1),
                "co2_empty_kg_per_trip": round(rj["empty_kg"], 1),
                "return_mode": rj_mode, "return_mode_source": rj_source, "return_share": rj_share,
                "payload_t": payload_t,
                "co2_kg_per_km": co2_per_km,
                "load_minutes": load_m, "unload_minutes": unload_m,
                # B4: the total AND its three parts. The total is what every surface
                # must display — the dashboard once computed its own and disagreed with
                # this one by 125% (main.py:588). The parts are here so the total can be
                # explained, not so anyone can re-add them.
                "turnaround_hr": round(turnaround_hr, 3),
                "turnaround_parts": {
                    "unloading_minutes": round(parts["unloading_minutes"], 3),
                    "internal_travel_minutes": round(parts["internal_travel_minutes"], 3),
                    "safety_minutes": round(parts["safety_minutes"], 3),
                    "internal_travel_source": parts["internal_travel_source"],
                    "internal_travel_flat_available":
                        round(parts["internal_travel_flat_available"], 3),
                    "total_minutes": round(parts["total_minutes"], 3),
                    # 29 Oct 2026 (task 3c): the holding area's check minutes, where this lorry calls off
                    "holding_minutes": round(parts.get("holding_minutes", 0.0), 3),
                },
                "return_estimated": rg is None,
                # 17 Oct 2026: the lorry's day under the UK drivers' hours — what the trips a day rest on, in parts and
                # words; trips_without_rules is the old floor(shift ÷ cycle), so a figure that moved can say why
                "drive_min": round(drive_min, 2), "other_work_min": round(other_min, 2),
                "lorry_day": {"limited_by": day["limited_by"], "break_minutes": day["break_minutes"],
                              "driving_minutes": round(day["driving_minutes"], 1),
                              "work_minutes": round(day["work_minutes"], 1),
                              "trips_without_rules": day["trips_without_rules"],
                              "words": drivers_hours.words(day)},
                # Phase 4: how much of this cycle is drawn haul road, and what the cycle
                # would have been on HERE's own timing. Surfaced rather than folded in
                # silently — an assigned speed is a planning assumption, and a cycle time
                # that moved because someone typed 25 km/h into a form should say so.
                "haul_km": round((lg.get("haul_km") or 0)
                                 + ((rg.get("haul_km") or 0) if rg else 0), 3),
                "haul_zones": sorted(set(
                    [z for z in (lg.get("haul_zones") or "").split(",") if z]
                    + ([z for z in (rg.get("haul_zones") or "").split(",") if z] if rg else []))),
                "cycle_hr_here": (
                    round((lg.get("duration_hr_here") or l_hr)
                          + ((rg.get("duration_hr_here") or r_hr) if rg else
                             (lg.get("duration_hr_here") or l_hr))
                          + turnaround_hr, 3)),
                "haul_speed_applied": bool(lg.get("duration_hr_here") is not None
                                           or (rg is not None
                                               and rg.get("duration_hr_here") is not None)),
            }
            if pairs is not None:
                row["return_alt_index"] = ralt
            # 29 Oct 2026 (task 0f-2): the return option this row was costed on (the pairing above), so the busy-hour
            # times (hour_times.attach) pair the same two legs
            row["return_alt_used"] = (rg["alt_index"] if rg is not None else None)
            out.append(row)
    return {
        "route_id": route_id,
        "planning": {"shift_hours_per_day": shift_hr,
                     "working_days_per_month": work_days,
                     # 17 Oct 2026: the rule the trips a day rest on, in words, and whether the typed shift was capped
                     "drivers_hours": drivers_hours.RULE_WORDS, "shift_capped": shift_capped,
                     "shift_note": drivers_hours.shift_note(factors), "not_modelled": drivers_hours.NOT_MODELLED_WORDS},
        "rows": out,
    }
