"""
Look-ahead v2, slice 2 (2026-09-09) — context and derived figures, computed on READ.

WHAT THIS IS
------------
The columns the Commit view prints beside a day's quantity — trips, vehicles, km/trip,
km/day, km/vehicle, loaded t·km — and the context chips beside the line — origin→dest,
IPT, work section, material, vehicle, payload, baked state, cycle. Nothing here is
stored. `decorate()` takes the response of days.list_days() and returns it with a
`context` and `week_derived` block per line, a `derived` block per day, and one `totals`
block for the KPI strip. Delete this module and the day layer is exactly slice 1.

THE RULES THAT MATTER
---------------------
1. **One source for the haul cycle: network.route_analysis(), alt 0, THIS line's
   vehicle profile.** That is the path /api/routes/analysis-batch and
   /api/public/month-kpis already read, so the Look-ahead, the dashboard and the public
   map cannot disagree about how many movements one vehicle makes in a day. That row's
   `trips_per_day` is READ, never recomputed here: since 17 Oct 2026 it is the UK drivers'
   hours rule (drivers_hours.lorry_day — the shift less the required break, driving at most
   9 h; it was the brief's floor(shift_min / cycle_min)).

2. **The formulas are the brief's §4, verbatim**, per day:
        trips          = ceil(qty / payload)           -- or qty itself if unit is vehicles
        cycles_per_veh = route_analysis().trips_per_day  -- drivers_hours.lorry_day (17 Oct 2026)
        vehicles_need  = ceil(trips / max(cycles_per_veh, 1))
        km_trip        = distance_km + (return_km if return_baked else 0)
        km_day         = trips * km_trip
        km_per_vehicle = km_day / vehicles_need
        tonne_km       = tonnes(qty) * distance_km     -- loaded leg only
   € (slice 5, 2026-09-09 evening) is the SUM of the three route rates where filled —
   not the brief's "first non-null", because the commonest haulage quote is a base
   charge per load PLUS a per-km rate and an exclusive rule cannot hold it:
        eur = trips × rate_eur_per_load + tonnes × rate_eur_per_t
              + trips × basis_km × rate_eur_per_km
   `basis_km` follows the route's km_basis: 'round_trip' (loaded + baked return —
   the default, because a haulier charges the empty leg too) or 'loaded'. The human
   chose per-route on 09 Sep (C20), and the same basis is used for t·km.
   ⭐ 10 Sep evening — WHICH rates: the route's own where any is typed; otherwise the
   tenant's TARGET rates from Config (costing.py), and the line says so
   (`rate_source` = 'route' | 'target' | None). All-or-nothing per route, never a
   mix. And a fuel surcharge on top, as a SECOND figure (never a replacement):
        baf_pct = (index_now / index_base − 1) × share      -- None unless all three exist
        eur_adj = eur × (1 + baf_pct)
   The index is the EU Weekly Oil Bulletin's EE diesel (fuel.py); the base is locked by
   the first Confirm week; the share is typed. `costing` on the response carries them.

3. **A route that is not baked for the line's vehicle gets trips and tonnes only.**
   Decided by the human on 09 Sep: "the route has to be baked — if not, show a
   notification." No distance is invented, so no vehicle count, no km and no t·km:
   those read None and the line carries the `UNBAKED` flag (brief §6). The brief's
   "45 km/h + 12 + 8 ‡" fallback cycle needs a distance to apply the speed to, and an
   unbaked route has none — so it is NOT used anywhere in this module. The only ‡ the
   figures carry is the one route_analysis() already makes: a return leg that is not
   baked, where the outbound duration stands in (`return_estimated`). Then the cycle is
   marked ‡ and km_trip excludes the return, per the brief's `if return_baked`.

4. **Payload is the planning figure, and the fallback is month-kpis' fallback.** A
   vehicle factors.json does not know falls back to the first PLANNING vehicle — a named
   vehicle (in the seed since 11 Oct 2026, Rigid 8-wheeler (32t), 20 t; until then an EU
   type-approval 8x4 tipper at 18 t), never the anonymous _default — and says so in
   `payload_fallback`. /api/public/month-kpis calls payload_for() itself, so the two
   cannot drift (and the tests assert them equal). Tonnes for a line typed in vehicles
   are qty × that same payload, so trips and tonnes never disagree.

5. **Totals are computed AFTER the access filter**, on whatever lines the caller may
   see. `vehicles_peak` is the largest same-day SUM of vehicles across lines — the
   "vehicles / day peak" KPI — not the sum of per-line peaks, which would overstate a
   fleet that two lines use on different days.

WHAT IS NOT DONE (deliberately)
-------------------------------
No € (slice 5). No carrier / supplier (brief item 7, omitted by the human for now). No
clash rail beyond the single UNBAKED flag (slice 3). No figures on the week rows for the
Horizon view. No UI — slice 6.
"""
import math

import conversions
import drivers_hours
import costing
import db
import fairprice
import fuel
import network
import route_choice       # 28 Oct 2026 (task 0c): a dated zone diverts a route for some days
import return_journey     # 8 Nov 2026 (v2.1): the two legs' carbon apart, the empty way back as the route charges it

#: The one flag this slice raises. The full set is slice 3's.
FLAG_UNBAKED = "UNBAKED"


def _ceil(x):
    """ceil() that does not turn 3.0000000000000004 into 4."""
    return int(math.ceil(round(float(x), 9)))


# --------------------------------------------------------------------------- #
#  Per-line context                                                            #
# --------------------------------------------------------------------------- #
def payload_for(vehicle, factors):
    """
    (payload_t, fallback_vehicle_or_None) — the /api/public/month-kpis rule, verbatim.

    A vehicle factors.json knows: its own payload, no fallback. Anything else — an
    unknown name, a vehicle without a payload, a blank — the first planning vehicle's
    payload, and its name, so the caller can say so. payload_for(None, factors) is the
    fallback pair itself; /api/public/month-kpis reads it that way.

    11 Oct 2026: planning_vehicle_names() no longer comes back empty while the document
    has a usable vehicle, so the name is only None for a document with none. The last
    resort was a literal 18.0 — the payload of the EU 8x4 tipper that led the seed until
    then, a figure that no longer belongs to any vehicle. It is now the document's own
    `_default` payload (20 t in the seed), then 20.0.
    """
    vs = factors.get("vehicles", {}) or {}
    known = bool(vehicle and vs.get(vehicle) and (vs.get(vehicle) or {}).get("payload_t"))
    if known:
        return float(vs[vehicle]["payload_t"]), None
    planning = conversions.planning_vehicle_names(factors)
    fb_name = planning[0] if planning else None
    fb_payload = float((vs.get(fb_name) or {}).get("payload_t")
                       or (vs.get("_default") or {}).get("payload_t") or 20.0)
    return fb_payload, fb_name


def vehicle_short(vehicle, factors):
    """
    The short label the chips print: the vehicle's own short `code` when its entry
    carries one, otherwise the name without its Artic/Rigid prefix — the same rule the
    Routes table's chips already use (`vehShort` in frontend/index.html). 11 Oct 2026: no
    vehicle in the seed carries a code any more (only the four EU type-approval entries
    did, until they were removed), so the seed's chips print "8-wheeler (32t)" and so on;
    the code branch stays for a tenant package whose vehicles carry one.
    14 Oct 2026 (civils materials): from the vehicle's NAME (conversions.vehicle_label: its
    labels.en, else the key through the word rule), not from the key, as `vehShort` does in the
    app — the key "Truck mixer 8 m³ (32t)" printed itself on every chip, PDF and XLSX row.
    """
    if not vehicle:
        return None
    v = (factors.get("vehicles", {}) or {}).get(vehicle) or {}
    code = (v.get("code") or "").strip()
    if code:
        return code
    name = conversions.vehicle_label(factors, vehicle)
    for pre in ("Artic ", "Rigid "):
        if name.startswith(pre):
            return name[len(pre):]
    return name


KM_BASES = ("round_trip", "loaded")


def km_basis_of(route):
    """The route's km basis, defaulting to round_trip — what a haulier charges."""
    b = (route or {}).get("km_basis")
    return b if b in KM_BASES else "round_trip"


def _num(v):
    try:
        return float(v) if v is not None and v != "" else None
    except (TypeError, ValueError):
        return None


def _routes_and_names():
    """{route_id: {origin_id, dest_id, ipt, names, rates, cap, km_basis}} for the tenant."""
    names = {r["id"]: r["name"] for r in db.query(
        "SELECT id, name FROM locations WHERE tenant_id = ?", (db.current_tenant(),))}
    out = {}
    for r in db.query("SELECT * FROM routes WHERE tenant_id = ?", (db.current_tenant(),)):
        out[r["id"]] = {
            "origin_id": r.get("origin_id"), "dest_id": r.get("dest_id"),
            "route_ipt": r.get("ipt"),
            "origin_name": names.get(r.get("origin_id")),
            "dest_name": names.get(r.get("dest_id")),
            "max_vehicles_per_day": (int(r["max_vehicles_per_day"])
                                     if r.get("max_vehicles_per_day") is not None else None),
            "rate_eur_per_load": _num(r.get("rate_eur_per_load")),
            "rate_eur_per_t": _num(r.get("rate_eur_per_t")),
            "rate_eur_per_km": _num(r.get("rate_eur_per_km")),
            "km_basis": km_basis_of(r),
        }
    return out


def unit_prices(eur, tonnes, trips, km):
    """{eur, per_t, per_trip, per_km} — None where the divisor is 0 or missing."""
    e = _num(eur)
    if e is None:
        return {"eur": None, "per_t": None, "per_trip": None, "per_km": None}
    t, n, k = _num(tonnes) or 0.0, _num(trips) or 0.0, _num(km) or 0.0
    return {"eur": round(e, 2),
            "per_t": (round(e / t, 2) if t > 0 else None),
            "per_trip": (round(e / n, 2) if n > 0 else None),
            "per_km": (round(e / k, 3) if k > 0 else None)}


def costing_context():
    """
    The tenant's costing settings, the stored fuel index and the BAF they give — read
    ONCE per request (two queries) and handed to every line_context() call. Never a
    fetch: the index is whatever fuel.py last stored.
    """
    s = costing.settings()
    out = costing.summary(fuel.get_index(fuel.norm_country(s["fuel"].get("country"))))
    # 10 Sep night: the fair-price model's coefficients, from the live factors document
    # (falling back to factors.json's seeded block key by key)
    p = fairprice.params(conversions.load_factors())
    out["fair_params"] = p
    out["fair"] = fairprice.summary(p, fairprice.fair_index(out), ex_vat=out.get("fair_index_ex_vat"))
    return out


#: 28 Oct 2026 (task 0c): the figures of a diverted period are each option's weighted by its share of the working days
_BLEND = ("loaded_km", "return_km", "total_km", "loaded_hr", "return_hr", "cycle_hr", "co2_kg_per_trip", "haul_km",
          "drive_min", "other_work_min", "turnaround_hr",
          "co2_loaded_kg_per_trip", "co2_empty_kg_per_trip")    # 8 Nov 2026: the two legs' carbon blend too


def _period_days(month_index=None, week_index=None):
    """The working days a line's figures cover: its week when it has one (the Look-ahead), else its month."""
    try:
        if month_index is not None and week_index is not None:
            return route_choice.week_days(int(month_index), int(week_index))
        if month_index is not None:
            return route_choice.month_days(int(month_index))
    except Exception:
        return None
    return None


def cycle_for(route_id, vehicle, cache=None, month_index=None, week_index=None):
    """
    The alt-0 route_analysis() row for (route, vehicle), or None when the route is not
    baked for that vehicle. One call per pair per request, exactly as month-kpis.

    28 Oct 2026 (task 0c): with `month_index` (and `week_index`, a Look-ahead week) the row is the one for THOSE
    working days: where a dated zone diverts the route on some of them (route_choice), the distances, times and
    carbon are each option's weighted by its share of the days, and the trips a lorry a day are the FEWEST of the
    options used (a fleet is sized for its longest week; the user's Q2 answer). The row then carries `diversion`
    ({"share", "zones"}) and, where a zone in force crosses the line used, `diversion_problems`. A route no dated
    zone touches gets the alt-0 row, as before.
    """
    days = _period_days(month_index, week_index)
    m = route_choice.mix(route_id, vehicle, days) if days else None
    if m is not None and m["pairs"] == [((0, 0), 1.0)] and not m["problems"]:
        m = None
    if m is not None:
        key = (route_id, vehicle, "mix", tuple(m["pairs"]), tuple(sorted((p["zone"], p["status"]) for p in m["problems"])))
        if cache is not None and key in cache:
            return cache[key]
        row = _blended_row(route_id, vehicle, m, cache)
        if cache is not None:
            cache[key] = row
        return row
    key = (route_id, vehicle)
    if cache is not None and key in cache:
        return cache[key]
    row = None
    try:
        # 13 Oct 2026 (speed): the request's shared preloads ride in the same cache (one key that is
        # not a (route, vehicle) pair); see network.route_analysis(pre=)
        pre = cache.setdefault("__route_analysis_pre__", {}) if cache is not None else None
        network.prefetch_analysis_geometry(pre)   # 11 Nov 2026 (X-F1 part 2): every route's rows in one read
        res = network.route_analysis(route_id, profiles=[vehicle] if vehicle else None, pre=pre)
        for r in res.get("rows", []) or []:
            if r.get("alt_index") == 0 and (not vehicle or r.get("profile") == vehicle):
                row = r
                break
    except Exception:
        row = None
    if cache is not None:
        cache[key] = row
    return row


def _blended_row(route_id, vehicle, m, cache):
    """One cycle row for a mix of options (route_choice.mix): see cycle_for."""
    pre = cache.setdefault("__route_analysis_pre__", {}) if cache is not None else None
    try:
        network.prefetch_analysis_geometry(pre)
        res = network.route_analysis(route_id, profiles=[vehicle] if vehicle else None, pre=pre,
                                     pairs=[p for p, _w in m["pairs"]])
    except Exception:
        return None
    rows = {(r.get("alt_index"), r.get("return_alt_index")): r for r in res.get("rows", []) or []
            if not vehicle or r.get("profile") == vehicle}
    got = [(rows[p], w) for p, w in m["pairs"] if p in rows]
    if not got:
        # an option the mix names is gone (a re-route since the refresh): the main line, as a reader always fell back
        base = rows.get((0, 0))
        return dict(base) if base else None
    tot = sum(w for _r, w in got) or 1.0
    out = dict(got[0][0])
    for k in _BLEND:
        vals = [(r.get(k), w) for r, w in got if r.get(k) is not None]
        if vals:
            out[k] = round(sum(float(v) * w for v, w in vals) / tot, 3)
    worst = min(got, key=lambda rw: (int(rw[0].get("trips_per_day") or 0), -float(rw[0].get("cycle_hr") or 0)))[0]
    for k in ("trips_per_day", "tonnes_per_day", "tonnes_per_month", "lorry_day"):
        out[k] = worst.get(k)
    out["co2_kg_per_day"] = round(float(out.get("co2_kg_per_trip") or 0) * int(out.get("trips_per_day") or 0), 1)
    out["return_estimated"] = any(r.get("return_estimated") for r, _w in got)
    out["alt_index"] = 0                     # the row stands for the period, not for one option
    out["diversion"] = {"share": m["diverted"], "zones": m["zones"],
                        "options": [{"loaded": p[0], "return": p[1], "share": round(w, 4)} for p, w in m["pairs"]]}
    if m["problems"]:
        out["diversion_problems"] = m["problems"]
    if m.get("busy"):
        # 5 Nov 2026 (task 0d-2): the share of the trips that set off in a busy-hours use's hours and take its road
        out["busy_hours"] = m["busy"]
    return out


def line_context(line, factors, routes=None, cache=None, cost=None):
    """
    Everything a line's chips and expanded strip need, none of it per-day.

    `line` is one entry of days.list_days()["lines"] (route_id, unit, material_type,
    vehicle_type, ipt, discipline, section_id, week). Returns a dict; see the module
    docstring for what `baked`, `cycle_mark` and `flags` mean.
    """
    routes = routes if routes is not None else _routes_and_names()
    cost = cost if cost is not None else costing_context()
    # 17 Oct 2026: the shift as the drivers' hours rule reads it (at most 13 h) — drivers_hours.shift_hours
    shift_hr = drivers_hours.shift_hours(factors)[0]
    rid, veh = line.get("route_id"), line.get("vehicle_type")
    payload, fb = payload_for(veh, factors)
    rt = routes.get(rid) or {}
    # 28 Oct 2026 (task 0c): the line's own month (and week, on the Look-ahead) — a dated zone may divert it
    row = cycle_for(rid, veh, cache, month_index=line.get("month_index"), week_index=line.get("week_index"))
    baked = row is not None
    return_baked = bool(baked and not row.get("return_estimated"))
    dist = float(row.get("loaded_km") or 0) if baked else None
    ret = float(row.get("return_km") or 0) if return_baked else None
    km_trip = (dist + (ret if return_baked else 0.0)) if baked else None
    cycle_min = round(float(row.get("cycle_hr") or 0) * 60.0, 1) if baked else None
    # 8 Nov 2026 (v2.1, the return journey): one trip's carbon with the two legs apart — the loaded leg at the
    # vehicle's laden figure, the way back at its empty figure × the share this route charges (the row carries the
    # route's share from route_analysis; return_journey.py is the one rule). A return leg not routed yet charges the
    # loaded leg only, as km_trip does. costlines turns this into each line-month's co2_t: every surface one figure.
    rj = None
    if baked:
        rj_share = row.get("return_share")
        if rj_share is None:
            rj_share = return_journey.share(return_journey.mode_for(rt, None, veh, factors)[0], factors)
        rj = return_journey.trip_kg(factors, veh, dist, (ret if return_baked else 0.0), rj_share)
    week_qty = float((line.get("week") or {}).get("planned_qty") or 0)
    flags = []
    if not baked and week_qty > 0:
        flags.append(FLAG_UNBAKED)
    basis = rt.get("km_basis") or "round_trip"
    basis_km = (dist if basis == "loaded" else km_trip) if baked else None
    route_rates = {"per_load": rt.get("rate_eur_per_load"), "per_t": rt.get("rate_eur_per_t"),
                   "per_km": rt.get("rate_eur_per_km")}
    # the route's own rates where any is typed, else the tenant's target rates, else none
    rates, rate_source = costing.resolve_rates(route_rates, cost.get("target"))
    rate_set = rate_source is not None
    # 10 Sep night: the fair-price model, per trip, from the line's own month. A route
    # that is not baked has no distance and therefore no fair price — nothing invented.
    mi = line.get("month_index")
    cal_month = ((int(mi) - 1) % 12) + 1 if mi is not None else None
    vclass = fairprice.vehicle_class(veh, factors)
    fair = None
    if baked and cal_month is not None:
        fair = fairprice.trip_cost({"baked": True, "distance_km": dist, "return_km": ret,
                                    "cycle_min": cycle_min, "payload_t": payload,
                                    "vehicle_class": vclass},
                                   cal_month, fairprice.fair_index(cost), cost.get("fair_params") or {})
        if fair is not None:
            fair["index_ex_vat"] = bool(cost.get("fair_index_ex_vat"))   # T38: a page says "ex. VAT" beside the price
    return {
        "origin_id": rt.get("origin_id"), "origin_name": rt.get("origin_name"),
        "dest_id": rt.get("dest_id"), "dest_name": rt.get("dest_name"),
        "route_ipt": rt.get("route_ipt"),
        "ipt": line.get("ipt"), "discipline": line.get("discipline"),
        "section_id": line.get("section_id"),
        "material_type": line.get("material_type"),
        "vehicle_type": veh, "vehicle_short": vehicle_short(veh, factors),
        # 14 Oct 2026: the full NAME a person reads (vehicle_type stays the stored key)
        "vehicle_name": conversions.vehicle_label(factors, veh) if veh else None,
        "unit": line.get("unit"),
        "payload_t": payload, "payload_fallback": fb,
        "payload_fallback_name": conversions.vehicle_label(factors, fb) if fb else None,
        "baked": baked, "return_baked": return_baked,
        "distance_km": round(dist, 2) if dist is not None else None,
        "return_km": round(ret, 2) if ret is not None else None,
        "km_trip": round(km_trip, 2) if km_trip is not None else None,
        # 8 Nov 2026: one trip's kg CO2e and its two legs; what this route charges of the empty way back (0–1)
        "co2_kg_trip": (round(rj["kg"], 4) if rj else None),
        "co2_loaded_kg_trip": (round(rj["loaded_kg"], 4) if rj else None),
        "co2_empty_kg_trip": (round(rj["empty_kg"], 4) if rj else None),
        "return_share": (row.get("return_share") if baked else None),
        "return_mode": (row.get("return_mode") if baked else None),
        "cycle_min": cycle_min,
        # 'here' = both legs baked · 'here_return_estimated' = the return stood in for by
        # the outbound and the cycle is marked ‡ · None = not baked, no cycle at all
        "cycle_source": (None if not baked
                         else ("here" if return_baked else "here_return_estimated")),
        "cycle_mark": ("‡" if (baked and not return_baked) else None),
        "shift_hours": shift_hr,
        # route_analysis() holds the trips a lorry a day as trips_per_day (17 Oct 2026: the UK drivers' hours rule,
        # drivers_hours.lorry_day); reading it is what keeps every surface equal
        "cycles_per_vehicle_day": (int(row.get("trips_per_day") or 0) if baked else None),
        # 17 Oct 2026: the driving minutes of one cycle and the lorry's day in words, for the details and the Carbon page
        "drive_min": (row.get("drive_min") if baked else None),
        "other_work_min": (row.get("other_work_min") if baked else None),
        "lorry_day": (row.get("lorry_day") if baked else None),
        # slices 3-5: the route's planning cap and contract rates, as typed (never seeded)
        "max_vehicles_per_day": rt.get("max_vehicles_per_day"),
        "rates": rates, "rate_set": rate_set,
        # 10 Sep evening: where the rates came from, and the typed ones for the form
        "rate_source": rate_source, "route_rates": route_rates,
        "baf_pct": cost.get("baf_pct"),
        "vehicle_class": vclass, "month": cal_month,
        # per-trip fair cost and its breakdown, or None (unbaked / no index / blank coefficient)
        "fair": fair,
        "km_basis": basis,
        "basis_km": (round(basis_km, 2) if basis_km is not None else None),
        "flags": flags,
        # 28 Oct 2026 (task 0c): the share of the line's days on a diversion and the zones that cause it, and the days a
        # zone in force crosses the line used (no way round / kept) — None / [] on a route no dated zone touches
        "diversion": (row.get("diversion") if baked else None),
        "busy_hours": (row.get("busy_hours") if baked else None),   # 5 Nov 2026 (0d-2): the Look-ahead's chip
        "diversion_problems": ((row.get("diversion_problems") or []) if baked else []),
    }


# --------------------------------------------------------------------------- #
#  Per-day figures                                                             #
# --------------------------------------------------------------------------- #
def tonnes_of(qty, ctx, factors):
    """Tonnes for a quantity in the line's unit. vehicles × the SAME payload trips use."""
    q = float(qty or 0)
    if ctx.get("unit") == "vehicles":
        return q * float(ctx.get("payload_t") or 0)
    return float(conversions.to_tonnes(q, ctx.get("unit"), ctx.get("material_type"),
                                       ctx.get("vehicle_type"), factors))


def day_figures(qty, ctx, factors):
    """
    Brief §4 for one day's planned quantity. Unbaked ⇒ trips and tonnes only; every
    distance-based figure is None, never 0 — a zero would read as "nothing moves".
    """
    q = float(qty or 0)
    t = tonnes_of(q, ctx, factors)
    payload = float(ctx.get("payload_t") or 0)
    if ctx.get("unit") == "vehicles":
        trips = _ceil(q)
    else:
        trips = _ceil(t / payload) if payload > 0 else 0
    out = {"tonnes": round(t, 3), "trips": trips,
           "vehicles": None, "km_day": None, "km_per_vehicle": None, "tonne_km": None,
           "eur": None, "eur_partial": False, "eur_adj": None, "fair_eur": None}
    rates = ctx.get("rates") or {}
    per_load, per_t, per_km = rates.get("per_load"), rates.get("per_t"), rates.get("per_km")
    if not ctx.get("baked"):
        # no distance ⇒ the per-km term cannot be priced; the other two still can, and
        # the result says it is partial rather than pretending to be the whole cost
        if per_load is not None or per_t is not None:
            out["eur"] = round(trips * (per_load or 0) + t * (per_t or 0), 2)
            out["eur_partial"] = per_km is not None
            out["eur_adj"] = costing.adjust(out["eur"], ctx.get("baf_pct"))
        return out
    cycles = max(int(ctx.get("cycles_per_vehicle_day") or 0), 1)
    vehicles = _ceil(trips / cycles) if trips > 0 else 0
    km_trip = float(ctx.get("km_trip") or 0)
    basis_km = float(ctx.get("basis_km") if ctx.get("basis_km") is not None else km_trip)
    km_day = trips * km_trip
    out.update({
        "vehicles": vehicles,
        "km_day": round(km_day, 2),
        "km_per_vehicle": round(km_day / vehicles, 2) if vehicles > 0 else 0.0,
        # t·km on the route's chosen basis (C20, decided per route on 09 Sep)
        "tonne_km": round(t * basis_km, 1),
    })
    if ctx.get("rate_set"):
        out["eur"] = round(trips * (per_load or 0) + t * (per_t or 0)
                           + trips * basis_km * (per_km or 0), 2)
        # Quote + BAF beside the quote — None until an index, a base and a share exist
        out["eur_adj"] = costing.adjust(out["eur"], ctx.get("baf_pct"))
    # the fair price is a THIRD figure, present whenever the model can run — a line with
    # no quote and no target still gets one, marked fair (model) wherever it is shown
    fair = ctx.get("fair")
    if fair and fair.get("eur_trip") is not None:
        out["fair_eur"] = round(trips * float(fair["eur_trip"]), 2)
    return out


# --------------------------------------------------------------------------- #
#  The read                                                                    #
# --------------------------------------------------------------------------- #
def decorate(res, factors=None, cache=None, routes=None, cost=None):
    """
    Add `context`, per-day `derived`, `week_derived` to every line of a
    days.list_days() response, and a `totals` block to the response. Mutates and returns
    `res`. Call it AFTER the access filter — totals are for what the caller can see.

    13 Oct 2026 (speed): a caller that decorates more than once in one request (the Look-ahead
    page does it twice, then prices the Account week) passes the same `cache`, `routes` and `cost`,
    so the routes, the costing context and each route's cycle are read once per request.
    """
    factors = factors or conversions.load_factors()
    routes = routes if routes is not None else _routes_and_names()
    cost = cost if cost is not None else costing_context()
    cache = cache if cache is not None else {}
    by_day = {}                                  # date -> summed vehicles across lines
    tot = {"planned_t": 0.0, "trips": 0, "tonne_km": 0.0, "km": 0.0,
           "lines": 0, "unbaked_lines": 0, "eur": 0.0, "eur_lines": 0, "eur_partial": False,
           "eur_target_lines": 0, "eur_adj": 0.0, "eur_adj_lines": 0,
           "fair_eur": 0.0, "fair_lines": 0}
    for line in res.get("lines", []) or []:
        ctx = line_context(line, factors, routes=routes, cache=cache, cost=cost)
        line["context"] = ctx
        wk = {"tonnes": 0.0, "trips": 0, "vehicles_peak": (0 if ctx["baked"] else None),
              "km": (0.0 if ctx["baked"] else None),
              "tonne_km": (0.0 if ctx["baked"] else None),
              "eur": None, "eur_partial": False, "eur_adj": None, "fair_eur": None,
              "rate_source": ctx.get("rate_source"), "basis_km_total": (0.0 if ctx["baked"] else None)}
        for d in line.get("days", []) or []:
            f = day_figures(d.get("planned_qty"), ctx, factors)
            d["derived"] = f
            wk["tonnes"] += f["tonnes"]
            wk["trips"] += f["trips"]
            if f["eur"] is not None:
                wk["eur"] = (wk["eur"] or 0.0) + f["eur"]
                wk["eur_partial"] = wk["eur_partial"] or f["eur_partial"]
            if f.get("eur_adj") is not None:
                wk["eur_adj"] = (wk["eur_adj"] or 0.0) + f["eur_adj"]
            if f.get("fair_eur") is not None:
                wk["fair_eur"] = (wk["fair_eur"] or 0.0) + f["fair_eur"]
            if ctx["baked"]:
                wk["vehicles_peak"] = max(wk["vehicles_peak"], f["vehicles"] or 0)
                wk["km"] += f["km_day"] or 0.0
                wk["tonne_km"] += f["tonne_km"] or 0.0
                wk["basis_km_total"] += float(ctx.get("basis_km") or 0) * f["trips"]
                by_day[d["day_date"]] = by_day.get(d["day_date"], 0) + (f["vehicles"] or 0)
        wk["tonnes"] = round(wk["tonnes"], 3)
        if wk["eur"] is not None:
            wk["eur"] = round(wk["eur"], 2)
        if wk["eur_adj"] is not None:
            wk["eur_adj"] = round(wk["eur_adj"], 2)
        if wk["fair_eur"] is not None:
            wk["fair_eur"] = round(wk["fair_eur"], 2)
        if ctx["baked"]:
            wk["km"] = round(wk["km"], 2)
            wk["tonne_km"] = round(wk["tonne_km"], 1)
            wk["basis_km_total"] = round(wk["basis_km_total"], 2)
        # 11 Sep: every € also as €/t · €/trip · €/km, so Quote, Target and Fair compare
        # in whatever unit the other side quotes in. per_km is over the km the trips run
        # on the route's basis (round trip unless the route says loaded).
        wk["eur_units"] = unit_prices(wk["eur"], wk["tonnes"], wk["trips"], wk["basis_km_total"])
        wk["fair_units"] = unit_prices(wk["fair_eur"], wk["tonnes"], wk["trips"], wk["basis_km_total"])
        line["week_derived"] = wk
        tot["planned_t"] += wk["tonnes"]
        tot["trips"] += wk["trips"]
        tot["tonne_km"] += wk["tonne_km"] or 0.0
        tot["km"] += wk["km"] or 0.0
        tot["lines"] += 1
        if FLAG_UNBAKED in ctx["flags"]:
            tot["unbaked_lines"] += 1
        if wk["eur"] is not None:
            tot["eur"] += wk["eur"]
            tot["eur_lines"] += 1
            tot["eur_partial"] = tot["eur_partial"] or wk["eur_partial"]
            if ctx.get("rate_source") == "target":
                tot["eur_target_lines"] += 1
        if wk["eur_adj"] is not None:
            tot["eur_adj"] += wk["eur_adj"]
            tot["eur_adj_lines"] += 1
        if wk["fair_eur"] is not None:
            tot["fair_eur"] += wk["fair_eur"]
            tot["fair_lines"] += 1
    peak_date = max(by_day, key=lambda k: by_day[k]) if by_day else None
    res["totals"] = {
        "planned_t": round(tot["planned_t"], 3),
        "trips": tot["trips"],
        # the largest same-day fleet across every visible line — NOT a sum of line peaks
        "vehicles_peak": (by_day[peak_date] if peak_date else 0),
        "vehicles_peak_date": peak_date,
        "vehicles_by_day": by_day,
        "tonne_km": round(tot["tonne_km"], 1),
        "km": round(tot["km"], 2),
        "lines": tot["lines"],
        "unbaked_lines": tot["unbaked_lines"],
        # every distance figure above omits unbaked lines; say so where the KPI is read
        "excludes_unbaked": tot["unbaked_lines"] > 0,
        # € only where a rate is typed: None when no line has one, so a KPI can say
        # "rate not set" instead of printing €0
        "eur": (round(tot["eur"], 2) if tot["eur_lines"] else None),
        "eur_lines": tot["eur_lines"],
        "eur_partial": tot["eur_partial"],
        # 10 Sep evening: how many of the priced lines fell back to the target rates,
        # and the surcharged total — None unless every priced line could be adjusted,
        # which is the same condition (one tenant-wide BAF) as baf_pct being set
        "eur_target_lines": tot["eur_target_lines"],
        "eur_adj": (round(tot["eur_adj"], 2) if tot["eur_adj_lines"] else None),
        "baf_pct": cost.get("baf_pct"),
        # 10 Sep night: the model's total over the lines it can price (baked, with an index)
        "fair_eur": (round(tot["fair_eur"], 2) if tot["fair_lines"] else None),
        "fair_lines": tot["fair_lines"],
    }
    # the settings, index and BAF behind the figures — once per response, not per line
    res["costing"] = cost
    return res
