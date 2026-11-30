"""
clp.py — CLP monitoring: the Construction Logistics Plan charts from the data Wayscope holds.
Wayscope, 14 Oct 2026 (bundle G: W7, read by the W10 pack). Design note: notes/clp-design.md (not in git).

WHY
---
TfL / CLOCS guidance expects a Detailed CLP to be monitored against its estimate and the results shared
with a working group. Wayscope holds the PLAN, not the gate log (D42, the user 13 Oct: no DMS data), so
these charts are the planned side only, each from the module that already owns its figure. ONE read
builds them for a month and the months around it; the Dashboard's "CLP monitoring" section and the CLP
pack export (PDF and XLSX) both call monitoring(), so a screen and a printed pack cannot disagree.

THE CHARTS (numbers as in the outside brief's item 5 table)
-----------------------------------------------------------
  1   route_caps     lorry visits a day per route (one load = one visit; loads ÷ working days)
                     against the route's typed planning cap — bulletin.route_cap_rows, the Conditions
                     panel's rule (the Look-ahead's ROUTE_CAP counts lorries needed on a day: the user
                     kept both, 14 Oct). Routes with volume and no cap are listed, never compared.
  1b  site_caps      lorry visits a day per location against its CLP cap (locations.clp_cap_per_day) —
                     gate_arrivals.location_visits, the Gate arrivals trips rule.
  4   vehicle_types  approved loads per month by vehicle type, with each month's shares
  5   euro_class     the same loads by the Euro class typed for each vehicle type; untyped is its own
                     "Not typed" group, never guessed (the user, 14 Oct: field + chart)
  6   councils       per district for the month: movements a day, laden and empty lorry-miles (or km) —
                     areas.area_load, W13's read (the bulletin's), with its double-count sentence
  10  carbon_rate    ALL-IN kg CO2e per load and per tonne each month, as planned and with the agreed
                     decisions, against the carbon target shared out (target ÷ the plan's loads, ÷ its
                     tonnes) — carbon.scenario + carbon_target.status (the user, 14 Oct: all-in)
  16  trips_avoided  loads per month as planned and with the agreed decisions; the difference, and the
                     lorry-miles it saves — the same scenario
  R   recorded_tonnes  11 Nov 2026 (card 4 of the CLP-before-Friday mockup, John's yes; drawn FIRST): each
                     month's planned tonnes beside the tonnes typed on Look-ahead → Last week (a week's actual), the months of the
                     window up to and including the chosen one — costlines.lines, the Dashboard's "Delivered against
                     plan" read, so the two cannot disagree. A month with nothing typed is None ("not recorded"),
                     never 0. The only recorded figure in the pack: tonnes typed by a person, never a lorry count.

RULES
-----
* Every chart carries `state` "set" or "empty"; an empty one names what is missing in `missing`, in
  words. A missing figure is None, never 0 (a zero is only printed when it is a computed zero).
* Scope: R, 4, 5, 10, 16 are the lines the caller may see (the Carbon planner's and the Dashboard's rule);
  1, 1b, 6 are the scheme's (the bulletin's and the public map's figures). `scope_line` says so.
* Team NAMES only; no team id in this file (test_modus scans shipped .py files).
* No database write; every SQL literal carries the tenant predicate.
"""
import access
import areas
import bulletin
import calendar
import carbon
import carbon_target
import config
import conversions
import costlines
import counting
import datetime
import days
import db
import gate_arrivals
import gate_hours

MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
MAX_MONTHS = 24          # the over-time charts show at most two years around the chosen month
NOT_TYPED = "Not typed"
# 11 Nov 2026 (card 4, John's yes "First"): the planned and recorded tonnes lead the section and the pack
ORDER = ("recorded_tonnes", "route_caps", "site_caps", "holding_areas", "vehicle_types", "euro_class", "councils", "carbon_rate", "trips_avoided")

#: Each chart's number in the outside brief's table, its title and the CLP item it serves.
CHARTS = {
    "recorded_tonnes": {"number": "R", "title": "Planned and recorded tonnes",
                        "serves": "CLOCS quarterly report: delivery activity against the plan"},
    "route_caps": {"number": "1", "title": "Routes against their planning cap",
                   "serves": "TfL CLP guidance: estimated vehicle movements, kept within what was agreed"},
    "site_caps": {"number": "1", "title": "Sites against their CLP cap",
                  "serves": "TfL CLP guidance: the peak number of vehicles a site can take"},
    # 29 Oct 2026 (task 3c): the CLP reports the size of any vehicle holding area
    "holding_areas": {"number": "1", "title": "Holding areas",
                      "serves": "TfL CLP guidance: the size of any vehicle holding areas"},
    "vehicle_types": {"number": "4", "title": "Lorry visits by vehicle type",
                      "serves": "TfL CLP guidance: vehicle movements by type and size"},
    "euro_class": {"number": "5", "title": "Lorry visits by Euro class",
                   "serves": "TfL CLP guidance: vehicle age and emissions standard"},
    "councils": {"number": "6", "title": "Movements and lorry distance by council",
                 "serves": "TfL CLP guidance: routes and the roads the scheme's lorries use"},
    "carbon_rate": {"number": "10", "title": "Carbon per delivery and per tonne against the target",
                    "serves": "The scheme's carbon target"},
    "trips_avoided": {"number": "16", "title": "Lorry trips avoided by the agreed decisions",
                      "serves": "TfL CLP guidance: measures that reduce vehicle trips"},
}

CAP_DIFF = ("The Look-ahead's ROUTE CAP flag compares the same cap with the lorries needed on a day; this chart, "
            "like the bulletin, compares it with lorry visits a day.")
SPREAD = "Planned figures, not observed: Wayscope holds no gate log or arrival times."
# 11 Nov 2026 (D-F3, John's yes): Account takes a week's tonnes with no day, so the words name the latest typed week
# (its Monday), never a day ("to 11 Nov" read as counted up to that day)
RECORDED_LINE = "Recorded tonnes as typed on Look-ahead → Last week, weeks to {date}."
PART_MONTH = "(part)"


def month_label(mi):
    return gate_arrivals.month_label(mi)


def _r1(x):
    return None if x is None else round(float(x) + 0.0, 1)


def _r3(x):
    return None if x is None else round(float(x) + 0.0, 3)


def _unit():
    try:
        return "mi" if (config.tenant_settings(conversions).get("distance_unit") or "km") == "mi" else "km"
    except Exception:
        return "km"


def _dist(km, unit):
    if km is None:
        return None
    return float(km) / config.KM_PER_MILE if unit == "mi" else float(km)


def _chart(key, state, missing=None, **body):
    c = dict(CHARTS[key])
    c.update({"key": key, "state": state, "missing": missing})
    c.update(body)
    return c


def _veh_label(v, factors):
    vs = (factors or {}).get("vehicles") or {}
    lab = ((vs.get(v) or {}).get("labels") or {}).get("en")
    return lab or v or "Unknown vehicle"


def _window(month_index, months_with):
    """The months the over-time charts show: every month with approved lines, at most MAX_MONTHS around the chosen one."""
    if not months_with:
        return []
    lo, hi = min(months_with), max(months_with)
    if hi - lo + 1 <= MAX_MONTHS:
        return list(range(lo, hi + 1))
    start = max(lo, min(int(month_index) - MAX_MONTHS // 2, hi - MAX_MONTHS + 1))
    return list(range(start, start + MAX_MONTHS))


# --------------------------------------------------------------------------- #
#  Chart 1 and 1b — caps                                                       #
# --------------------------------------------------------------------------- #
def _names():
    locs = {l["id"]: l for l in db.query("SELECT id, name, clp_cap_per_day FROM locations WHERE tenant_id = ?",
                                        (db.current_tenant(),))}
    routes = {r["id"]: r for r in db.query("SELECT id, origin_id, dest_id FROM routes WHERE tenant_id = ?",
                                          (db.current_tenant(),))}
    return locs, routes


def _route_words(rid, routes, locs):
    r = routes.get(rid) or {}
    o = (locs.get(r.get("origin_id")) or {}).get("name") or r.get("origin_id") or rid
    d = (locs.get(r.get("dest_id")) or {}).get("name") or r.get("dest_id") or ""
    return f"{o} → {d}" if d else str(o)


def route_caps(mi, wd, payload, locs, routes):
    loads = bulletin.loads_by_route_of(payload)
    label = month_label(mi)
    if not loads:
        return _chart("route_caps", "empty", f"No approved lines in {label}.")
    capped = {r["route_id"]: r for r in bulletin.route_cap_rows(loads, wd)}
    rows = []
    for rid, ld in loads.items():
        c = capped.get(rid)
        rows.append({"route_id": rid, "route": _route_words(rid, routes, locs),
                     "movements_per_day": (c["two_way_a_day"] if c else _r3(ld / wd)),
                     "cap": (c["cap"] if c else None), "pct": (c["pct"] if c else None),
                     "over": bool(c and c["over"]), "over_by": (c["over_by"] if c else None)})
    rows.sort(key=lambda x: ((x["pct"] is None), -(x["pct"] or 0), -(x["movements_per_day"] or 0), x["route_id"]))
    n_cap = sum(1 for x in rows if x["cap"] is not None)
    if not n_cap:
        return _chart("route_caps", "empty",
                      "No planning cap typed on any route with volume this month (Data → Routes → a route's "
                      "planning block: Max vehicles / day).", rows=rows, routes_without_cap=len(rows))
    n_over = sum(1 for x in rows if x["over"])
    return _chart("route_caps", "set", rows=rows, routes_with_cap=n_cap, routes_without_cap=len(rows) - n_cap,
                  over=n_over,
                  headline=(f"{n_over} route{'' if n_over == 1 else 's'} over {'its' if n_over == 1 else 'their'} cap"
                            if n_over else f"Every capped route within its cap ({n_cap} of {len(rows)} capped)"),
                  # REVERSED 9 Nov 2026 (2.1-11b Q4 / G): a cap is typed in lorry visits a day, whatever the count
                  subtitle=f"lorry visits a day, {label}",
                  basis=("Lorry visits a day: one load = one visit; the month's approved loads ÷ "
                         f"{wd:g} working days, against the cap typed on the route. A flag, never a block. "
                         + CAP_DIFF),
                  source="Wayscope: the approved plan and each route's typed cap")


def site_caps(mi, wd, factors, locs):
    label = month_label(mi)
    visits = gate_arrivals.location_visits(mi, factors=factors, working_days=wd)
    if not visits:
        return _chart("site_caps", "empty", f"No approved lines in {label}.")
    rows = []
    for lid, v in visits.items():
        loc = locs.get(lid) or {}
        cap = loc.get("clp_cap_per_day")
        cap = float(cap) if cap is not None else None
        over = cap is not None and v["visits_raw"] > cap + 1e-9
        rows.append({"location_id": lid, "site": loc.get("name") or lid,
                     "visits_per_day": v["visits_per_day"], "laden_per_day": v["laden_per_day"],
                     "empty_per_day": v["empty_per_day"], "cap": cap,
                     "pct": (round(v["visits_raw"] * 100.0 / cap) if cap else None), "over": over,
                     "over_by": (_r1(v["visits_raw"] - cap) if over else None)})
    rows.sort(key=lambda x: ((x["pct"] is None), -(x["pct"] or 0), -(x["visits_per_day"] or 0), x["location_id"]))
    n_cap = sum(1 for x in rows if x["cap"] is not None)
    if not n_cap:
        return _chart("site_caps", "empty",
                      "No CLP cap typed on any site with lorries this month (Data → Locations → a location: CLP cap, "
                      "lorry visits a day).", rows=rows)
    n_over = sum(1 for x in rows if x["over"])
    return _chart("site_caps", "set", rows=rows, sites_with_cap=n_cap, over=n_over,
                  headline=(f"{n_over} site{'' if n_over == 1 else 's'} over {'its' if n_over == 1 else 'their'} CLP cap"
                            if n_over else f"Every capped site within its CLP cap ({n_cap} of {len(rows)} capped)"),
                  subtitle=f"lorry visits a day, {label}",
                  basis=("A visit is one lorry in and out: a delivery where the site is the destination, or a lorry "
                         f"coming to load where it is the origin; the month's approved trips ÷ {wd:g} working days, "
                         "every team together, against the CLP cap typed on the location. A flag, never a block."),
                  source="Wayscope: the approved plan and each site's typed CLP cap")


# --------------------------------------------------------------------------- #
#  Holding areas (29 Oct 2026, task 3c) — one row a holding area               #
# --------------------------------------------------------------------------- #
def holding_areas(mi, wd, factors, acc, locs):
    """Each holding area: its spaces, hours, the sites it serves, the lorry types that go straight to the gate, the
    month's lorries a day that call off there (the approved lines whose leg arrives at a served site, for a lorry type
    that is not exempt, on a route not ticked — holding.stops), and the most held at once on the Simulation's average
    day (sim.day, or "—" when it cannot run)."""
    import holding
    import gates
    import gate_hours
    label = month_label(mi)
    try:
        ctx = holding.context(factors)
    except Exception:
        ctx = {"holding": {}, "routes": {}, "gates_by_loc": {}}
    if not ctx["holding"]:
        return _chart("holding_areas", "empty", "No holding area typed (Data → Locations: a location of type Holding area).")
    per_day = {hid: 0.0 for hid in ctx["holding"]}
    rows_f = db.query("SELECT route_id, vehicle_type, quantity, unit, material_type FROM forecasts WHERE tenant_id = ? "
                      "AND month_index = ? AND status = 'Approved'", (db.current_tenant(), mi))
    for f in rows_f:
        route = ctx["routes"].get(f.get("route_id"))
        if not route:
            continue
        t = gate_arrivals.trips_for(f, factors)
        for leg in ("loaded", "return"):
            h = holding.stops(route, leg, ctx, f.get("vehicle_type"))
            if h is not None:
                per_day[h["id"]] += t / float(wd)
    most = {}
    try:
        import sim
        d = sim.day(mi, acc, factors=factors, working_days=wd, with_lines=False)
        for h in d.get("holding") or []:
            most[h["id"]] = (h.get("most"), h.get("most_at"))
    except Exception:
        most = {}
    rows = []
    for hid in sorted(ctx["holding"]):
        h = ctx["holding"][hid]
        g = next((x for x in (ctx["gates_by_loc"].get(hid) or []) if x["id"] == (h["gate"] or {}).get("gate_id")), None)
        w = gate_hours.window_of(g) if g else None
        hours = (f"{g['open_from'].strip()}–{g['open_to'].strip()}" + (f", {gate_hours.closed_days_words(g)}" if gate_hours.closed_days_words(g) else "")
                 if w else "not typed")
        m = most.get(hid)
        rows.append({"holding_id": hid, "holding_area": h.get("name") or hid,
                     "spaces": h.get("spaces"), "open": hours,
                     "serves": ", ".join((locs.get(s) or {}).get("name") or s for s in h["served"]) or "no site yet",
                     "straight": ", ".join(sorted({conversions.vehicle_label(factors, k) for k in h["exempt"]}) + ["abnormal loads"]),
                     "per_day": _r1(per_day.get(hid, 0.0)),
                     "most": (m[0] if m else None), "most_at": (sim_hhmm(m[1]) if (m and m[1] is not None) else None)})
    n_served = sum(1 for r in rows if r["serves"] != "no site yet")
    return _chart("holding_areas", "set", rows=rows,
                  headline=(f"{len(rows)} holding area{'' if len(rows) == 1 else 's'}, "
                            f"{sum(r['per_day'] or 0 for r in rows):g} lorries a day call off there" if n_served
                            else f"{len(rows)} holding area{'' if len(rows) == 1 else 's'}, no site calls off through one yet"),
                  subtitle=f"lorries a day, {label}",
                  basis=("The month's approved lines whose lorries call off at the holding area — a delivery to a site it "
                         "serves, or a lorry coming back to such a site to load — for the lorry types that do not go "
                         f"straight to the gate, ÷ {wd:g} working days; the most held at once is the Simulation's average "
                         "day, called forward as typed on the holding area."),
                  source="Wayscope: the approved plan, each holding area as typed, and the Simulation's day")


def sim_hhmm(m):
    try:
        m = int(round(float(m)))
    except (TypeError, ValueError):
        return None
    return f"{m // 60:02d}:{m % 60:02d}"


# --------------------------------------------------------------------------- #
#  Charts 4 and 5 — by vehicle type and by Euro class                         #
# --------------------------------------------------------------------------- #
def _grouped(key, lines, months, group_of, label_of, title_missing, label):
    if not lines:
        return _chart(key, "empty", f"No approved lines in the months around {label}.")
    idx = {m: i for i, m in enumerate(months)}
    groups = {}
    tot = [0] * len(months)
    for l in lines:
        i = idx.get(int(l["month_index"]))
        if i is None:
            continue
        g = group_of(l)
        arr = groups.setdefault(g, [0] * len(months))
        arr[i] += int(l.get("trips") or 0)
        tot[i] += int(l.get("trips") or 0)
    order = sorted(groups, key=lambda g: (g == NOT_TYPED, -sum(groups[g]), str(g)))
    series = [{"group": g, "label": label_of(g), "loads": groups[g],
               "pct": [(round(groups[g][i] * 100.0 / tot[i], 1) if tot[i] else None) for i in range(len(months))],
               "total": sum(groups[g])} for g in order]
    return series, tot


def vehicle_types(lines, months, factors, label):
    r = _grouped("vehicle_types", lines, months, lambda l: l.get("vehicle") or "Unknown vehicle",
                 lambda g: _veh_label(g, factors), None, label)
    if isinstance(r, dict):
        return r
    series, tot = r
    if not sum(tot):
        return _chart("vehicle_types", "empty", f"No approved loads in the months around {label}.")
    top = series[0]
    share = round(top["total"] * 100.0 / sum(tot)) if sum(tot) else None
    return _chart("vehicle_types", "set", months=_month_rows(months), series=series, totals=tot,
                  headline=f"{top['label']} carries {share} % of the loads",
                  subtitle="share of approved loads each month (one load = one lorry visit)",
                  basis="Approved loads (trips, rounded up per forecast month) by the vehicle each line plans to use.",
                  source="Wayscope: the approved plan; vehicle types from Config → Vehicles")


def euro_class(lines, months, factors, label):
    vs = (factors or {}).get("vehicles") or {}
    used = sorted({l.get("vehicle") for l in lines if l.get("vehicle")})
    if not lines:
        return _chart("euro_class", "empty", f"No approved lines in the months around {label}.")
    if not any((vs.get(v) or {}).get("euro_class") for v in used):
        return _chart("euro_class", "empty",
                      "No Euro class typed for the vehicles the plan uses (Config → Vehicles → Euro class).",
                      vehicles_untyped=[_veh_label(v, factors) for v in used])
    r = _grouped("euro_class", lines, months, lambda l: (vs.get(l.get("vehicle")) or {}).get("euro_class") or NOT_TYPED,
                 lambda g: g, None, label)
    if isinstance(r, dict):
        return r
    series, tot = r
    untyped = [_veh_label(v, factors) for v in used if not (vs.get(v) or {}).get("euro_class")]
    typed = [s for s in series if s["group"] != NOT_TYPED]
    top = typed[0] if typed else None
    share = round(top["total"] * 100.0 / sum(tot)) if (top and sum(tot)) else None
    return _chart("euro_class", "set", months=_month_rows(months), series=series, totals=tot,
                  vehicles_untyped=untyped,
                  headline=(f"{top['group']}: {share} % of the loads" if top else "No Euro class typed"),
                  subtitle="share of approved loads each month, by the Euro class typed for each vehicle type",
                  basis=("The Euro class the plan assumes for each vehicle type (Config → Vehicles), not a check of "
                         "any haulier's fleet. A vehicle type with none typed is counted as Not typed, never guessed."),
                  source="Wayscope: the approved plan; Euro classes typed on Config → Vehicles")


def _month_rows(months):
    return [{"month_index": m, "label": month_label(m)} for m in months]


# --------------------------------------------------------------------------- #
#  Chart 6 — councils                                                         #
# --------------------------------------------------------------------------- #
def councils(mi, wd, unit):
    label = month_label(mi)
    try:
        al = areas.area_load(mi, working_days=wd, geometry=False)
    except Exception as e:
        return _chart("councils", "empty", f"The council figures could not be read ({str(e)[:80]}).")
    rows_all = al.get("areas") or []
    if not rows_all:
        return _chart("councils", "empty", "No council boundaries are loaded for this scheme (an admin imports them).")
    tier = "district" if any(a["tier"] == "district" for a in rows_all) else "county"
    rows = []
    for a in rows_all:
        if a["tier"] != tier:
            continue
        laden = _dist(a.get("laden_lorry_km"), unit)
        total = _dist(a.get("lorry_km"), unit)
        if not (a.get("movements_per_day") or total):
            continue
        rows.append({"area_id": a["area_id"], "council": a["name"],
                     "movements_per_day": _r1(a.get("movements_per_day")),
                     "laden_distance": _r1(laden), "empty_distance": _r1((total or 0.0) - (laden or 0.0)),
                     "distance": _r1(total), "routes": a.get("routes_count")})
    if not rows:
        return _chart("councils", "empty", f"No approved lorry movements in any council area in {label}.")
    rows.sort(key=lambda x: (-(x["distance"] or 0), x["council"]))
    word = "lorry-miles" if unit == "mi" else "lorry-km"
    top = rows[0]          # 10 Nov 2026 (finding 19): the headline names the top bar, by the measure the bars are drawn in
    return _chart("councils", "set", rows=rows, tier=tier, unit=unit, distance_word=word,
                  scheme_movements_per_day=_r1((al.get("totals") or {}).get("movements_per_day")),
                  # 9 Nov 2026 (2.1-11b): the council figure is in the organisation's count (areas.py)
                  headline=f"{top['council']} has the most {word}: {top['distance']:g}",
                  subtitle=f"{word} in {label}, laden and empty, and {counting.words()['lower']}",
                  basis=(al.get("basis") or "") + " " + ("Distance: every lorry-mile driven inside the area, laden and "
                                                         "empty." if unit == "mi" else
                                                         "Distance: every lorry-km driven inside the area, laden and empty."),
                  double_count=areas.DOUBLE_COUNT,
                  attribution=al.get("attribution") or [],
                  source="Wayscope: the approved plan on the stored road routes; council boundaries as the map prints them")


# --------------------------------------------------------------------------- #
#  Charts 10 and 16 — carbon and trips, from one scenario                      #
# --------------------------------------------------------------------------- #
def _scenario(acc, factors):
    """(scenario, target row, target status, invalid sentence). The decisions are the stored target's."""
    t = carbon_target.get()
    invalid = None
    if t is not None:
        try:
            sc = carbon.scenario(acc, alternatives=[{"name": "Agreed decisions", "levers": t.get("levers") or []}],
                                 status="Approved", factors=factors)
        except carbon.CarbonError as e:
            invalid = (f"The agreed decisions no longer fit the plan ({e}). A planner needs to set the target again "
                       f"on the Carbon planner.")
            sc = carbon.scenario(acc, status="Approved", factors=factors)
        st = carbon_target.status(acc, t, factors=factors)
    else:
        sc = carbon.scenario(acc, status="Approved", factors=factors)
        st = None
    return sc, t, st, invalid


def _by_month(lines, months):
    idx = {m: i for i, m in enumerate(months)}
    trips, tonnes, total = [0] * len(months), [0.0] * len(months), [0.0] * len(months)
    for l in lines:
        i = idx.get(int(l["month_index"]))
        if i is None:
            continue
        trips[i] += int(l.get("trips") or 0)
        tonnes[i] += float(l.get("tonnes") or 0.0)
        total[i] += float(l.get("total_t") or 0.0)
    return trips, tonnes, total


def carbon_rate(sc, t, st, invalid, months, label):
    lines = sc.get("lines") or []
    if not lines:
        return _chart("carbon_rate", "empty", f"No approved lines in the months around {label}.")
    trips, tonnes, total = _by_month(lines, months)
    alt = (sc.get("alternatives") or [None])[0]
    alt_m = {m["month_index"]: m for m in (alt or {}).get("by_month") or []}
    rows = []
    for i, m in enumerate(months):
        am = alt_m.get(m)
        rows.append({"month_index": m, "label": month_label(m), "loads": trips[i], "tonnes": _r3(tonnes[i]),
                     "kg_per_load": (_r1(total[i] * 1000.0 / trips[i]) if trips[i] else None),
                     "kg_per_tonne": (round(total[i] * 1000.0 / tonnes[i], 2) if tonnes[i] else None),
                     "kg_per_load_decisions": (_r1(am["total_t"] * 1000.0 / am["trips"]) if (am and am.get("trips")) else None),
                     "kg_per_tonne_decisions": (round(am["total_t"] * 1000.0 / tonnes[i], 2) if (am and tonnes[i]) else None)})
    tot = sc["baseline"]["totals"]
    plan_trips, plan_t, plan_total = tot.get("trips") or 0, tot.get("tonnes") or 0.0, tot.get("total_t") or 0.0
    target_t = (st or {}).get("target_t")
    # 14 Oct 2026 (found building it): the target is shared out PER TONNE only. A decision that puts the load on a
    # bigger lorry makes fewer, heavier loads, so the carbon a LOAD can rise while the total falls — a per-load
    # target line would flag a good decision. Per load is drawn as planned and with the decisions, with no target.
    tgt_tonne = round(target_t * 1000.0 / plan_t, 2) if (target_t is not None and plan_t) else None
    plan_load = _r1(plan_total * 1000.0 / plan_trips) if plan_trips else None
    plan_tonne = round(plan_total * 1000.0 / plan_t, 2) if plan_t else None
    if t is None:
        target_note, headline = carbon_target_none(), (f"{plan_tonne:g} kg CO₂e a tonne as planned" if plan_tonne is not None else None)
    else:
        target_note = None
        headline = (f"{plan_tonne:g} kg CO₂e a tonne planned; the target allows {tgt_tonne:g}"
                    if (plan_tonne is not None and tgt_tonne is not None) else None)
    unbaked = int((tot.get("lines") or 0) - (tot.get("baked_lines") or 0))
    return _chart("carbon_rate", "set", months=rows, unit_note="All-in", headline=headline,
                  plan_kg_per_load=plan_load, plan_kg_per_tonne=plan_tonne,
                  target_kg_per_tonne=tgt_tonne, target_t=_r3(target_t), per_load_note=PER_LOAD_NOTE,
                  target_scope=(st or {}).get("scope"), target_note=target_note, invalid=invalid or (st or {}).get("invalid"),
                  lines_unrouted=unbaked,
                  subtitle="kg CO₂e per load and per tonne, all-in (making the material, transport and waste disposal)",
                  basis=("All-in carbon of the approved plan each month ÷ its loads and ÷ its tonnes; with the agreed "
                         "decisions where a target is set. The target line is the carbon target shared out evenly "
                         "over the tonnes: the target ÷ the whole plan's tonnes. " + PER_LOAD_NOTE
                         + (f" {unbaked} forecast month{'' if unbaked == 1 else 's'} with no road route yet "
                            f"carr{'ies' if unbaked == 1 else 'y'} no transport carbon here." if unbaked else "")),
                  source="Wayscope Carbon planner: DESNZ 2026 conversion factors and the factors it names; the target set on the Carbon planner")


PER_LOAD_NOTE = ("Per load has no target line: a decision that moves material to a bigger lorry makes fewer, heavier "
                 "loads, so the carbon a load can rise while the total falls.")


def carbon_target_none():
    return "No carbon target set yet. A planner sets it in the Carbon planner."


def trips_avoided(sc, t, invalid, months, label, unit):
    lines = sc.get("lines") or []
    if not lines:
        return _chart("trips_avoided", "empty", f"No approved lines in the months around {label}.")
    if t is None:
        return _chart("trips_avoided", "empty",
                      "No decisions agreed yet: a planner sets them with the carbon target in the Carbon planner.")
    if invalid:
        return _chart("trips_avoided", "empty", invalid)
    alt = (sc.get("alternatives") or [None])[0] or {}
    trips, _tonnes, _total = _by_month(lines, months)
    alt_m = {m["month_index"]: m for m in alt.get("by_month") or []}
    rows = []
    for i, m in enumerate(months):
        a = alt_m.get(m)
        a_trips = int(a["trips"]) if a else trips[i]
        rows.append({"month_index": m, "label": month_label(m), "loads_planned": trips[i],
                     "loads_with_decisions": a_trips, "avoided": trips[i] - a_trips})
    avoided = -int(alt.get("delta_trips") or 0)
    dist_saved = _dist(-(alt.get("delta_vkm_km") or 0.0), unit)
    word = "lorry-miles" if unit == "mi" else "lorry-km"
    if avoided > 0:
        headline = f"{avoided:,} lorry trips avoided"   # D-F1 (11 Nov 2026): a comma for thousands
    elif avoided < 0:
        headline = f"{-avoided:,} more lorry trips with the decisions"
    else:
        headline = "The agreed decisions change no lorry trips"
    return _chart("trips_avoided", "set", months=rows, avoided=avoided, distance_saved=_r1(dist_saved),
                  distance_word=word, decisions=list(t.get("lever_words") or []),
                  headline=headline,
                  subtitle="approved loads each month, as planned and with the agreed decisions",
                  basis=("Loads as planned against the same plan with the decisions agreed with the carbon target "
                         "(a bigger lorry, a nearer supplier, another route). A decision that changes only the "
                         "material changes no trips. Planned, not observed."),
                  source="Wayscope Carbon planner: the decisions stored with the carbon target")


# --------------------------------------------------------------------------- #
#  Chart R — planned and recorded tonnes (11 Nov 2026, card 4)                 #
# --------------------------------------------------------------------------- #
def _day_words(d, year=False):
    return f"{d.day} {MONTHS[d.month - 1]}" + (f" {d.year}" if year else "")


def _recorded_to(cl_lines, months, week_start=False, as_week=False):
    """The Sunday of the latest week, in the months shown, with an actual typed on one of the caller's visible lines
    (capped at today). With week_start=True: that week's Monday (D-F3, the words), also never after today.
    With as_week=True: that week's (month_index, week_index), or None (D-I4: the plan to the same week)."""
    keys = {(l["route_id"], int(l["month_index"]), l.get("discipline") or "", l.get("section_id") or "")
            for l in cl_lines if l.get("actual_tonnes") is not None}
    if not keys or not months:
        return None
    last, last_key = None, None
    for w in db.query("SELECT route_id, month_index, discipline, section_id, week_index FROM forecast_weeks "
                      "WHERE tenant_id = ? AND actual_qty IS NOT NULL AND month_index >= ? AND month_index <= ?",
                      (db.current_tenant(), int(months[0]), int(months[-1]))):
        if (w["route_id"], int(w["month_index"]), w.get("discipline") or "", w.get("section_id") or "") not in keys:
            continue
        try:
            span = days.bucket_dates(int(w["month_index"]), int(w["week_index"]))
        except (TypeError, ValueError):
            continue
        end = span[0] if week_start else span[-1]
        if last is None or end > last:
            last, last_key = end, (int(w["month_index"]), int(w["week_index"]))
    if as_week:
        return last_key
    # 11 Nov 2026: a week typed part-way through (Mon-Wed of this week) ends on a Sunday still to come; never say a
    # date after today
    return min(last, _today_date()) if last is not None else None


def _planned_to_week(cl_lines, mi, last_week):
    """11 Nov 2026 (D-I4, John's yes, option a): the planned tonnes of month mi's weeks 1..last_week, so a part month is
    compared with the plan of the same weeks, not the whole month's. Each Approved line's tonnes are shared out as its
    weeks on the Look-ahead share its planned quantity (what Account compares each week's actual with); a line with no
    weeks yet is shared out evenly over the month's weeks."""
    import weeks as _weeks
    by = {}
    for w in db.query("SELECT route_id, discipline, section_id, week_index, planned_qty FROM forecast_weeks "
                      "WHERE tenant_id = ? AND month_index = ?", (db.current_tenant(), int(mi))):
        k = (w["route_id"], w.get("discipline") or "", w.get("section_id") or "")
        q = float(w.get("planned_qty") or 0.0)
        tot, upto = by.get(k, (0.0, 0.0))
        by[k] = (tot + q, upto + (q if int(w["week_index"]) <= int(last_week) else 0.0))
    n = max(1, int(_weeks.weeks_in_month(int(mi))))
    even = min(1.0, int(last_week) / float(n))
    out = 0.0
    for l in cl_lines:
        if int(l["month_index"]) != int(mi):
            continue
        tot, upto = by.get((l["route_id"], l.get("discipline") or "", l.get("section_id") or ""), (0.0, 0.0))
        out += float(l.get("tonnes") or 0.0) * ((upto / tot) if tot > 0 else even)
    return out


def _today_date():
    return datetime.date.today()


def _month_end(mi):
    y, m = days.month_of(int(mi))
    return datetime.date(y, m, calendar.monthrange(y, m)[1])


def _t_words(x):
    return f"{int(round(float(x))):,}"   # D-F1 (11 Nov 2026, John's yes): "32,174 t", the app's rule since PR #246


def recorded_tonnes(acc, months, mi, factors, label):
    """(chart, recorded_to date or None): planned and recorded tonnes a month, from costlines.lines (the Dashboard's
    Delivered against plan), for the months of the window up to and including the chosen one."""
    shown = [m for m in months if m <= mi]
    if not shown:
        return _chart("recorded_tonnes", "empty", f"No approved lines up to {label}."), None
    cl = costlines.lines(acc, from_month=shown[0], to_month=shown[-1], status="Approved", factors=factors)["lines"]
    idx = {m: i for i, m in enumerate(shown)}
    planned, recorded, reported = [0.0] * len(shown), [None] * len(shown), [0] * len(shown)
    for l in cl:
        i = idx.get(int(l["month_index"]))
        if i is None:
            continue
        planned[i] += float(l.get("tonnes") or 0.0)
        if l.get("actual_tonnes") is not None:
            recorded[i] = (recorded[i] or 0.0) + float(l["actual_tonnes"])
            reported[i] += 1
    if all(r is None for r in recorded):
        return _chart("recorded_tonnes", "empty", f"No tonnes typed on Look-ahead → Last week up to {label}."), None
    rows = [{"month_index": m, "label": month_label(m), "planned_t": _r3(planned[i]), "recorded_t": _r3(recorded[i]),
             "recorded_pct": (round(recorded[i] * 100.0 / planned[i]) if (recorded[i] is not None and planned[i] > 0) else None),
             "lines_reported": reported[i]} for i, m in enumerate(shown)]
    to = _recorded_to(cl, shown)
    wk = _recorded_to(cl, shown, week_start=True)     # D-F3: the latest typed week's Monday, for the words
    # 11 Nov 2026 (John: yes, 7a as recommended): a month whose recorded weeks stop before its end is labelled
    # "<month> (to <date>)" (its bar and its row stay); the headline names the last COMPLETE month, as drawn on the
    # approved mockup, so a part month never reads as a shortfall. Only when no month is complete does it name the part one
    lw = _recorded_to(cl, shown, as_week=True)        # D-I4: the latest typed week, (month_index, week_index)
    for r in rows:
        r["part_to"] = (to.isoformat() if (r["recorded_t"] is not None and to is not None and to < _month_end(r["month_index"]))
                        else None)
        r["planned_month_t"] = r["planned_t"]
        r["planned_to_week"] = None
        if r["part_to"]:
            r["label"] = f"{r['label']} {PART_MONTH}"     # D-F3: "Nov 2026 (part)", never a day
            # D-I4: the planned bar and the share are the plan of the same weeks (the month's weeks up to the latest typed one)
            if lw is not None and lw[0] == r["month_index"] and wk is not None:
                r["planned_t"] = _r3(_planned_to_week(cl, r["month_index"], lw[1]))
                r["planned_to_week"] = wk.isoformat()
                r["recorded_pct"] = (round(r["recorded_t"] * 100.0 / r["planned_t"]) if r["planned_t"] > 0 else None)
    typed = [r for r in rows if r["recorded_t"] is not None]
    last = ([r for r in typed if not r["part_to"]] or typed)[-1]
    lab = month_label(last["month_index"])
    headline = (f"{lab}: {_t_words(last['recorded_t'])} t recorded, {last['recorded_pct']} % of the "
                f"{_t_words(last['planned_t'])} t planned" if last["recorded_pct"] is not None else
                f"{lab}: {_t_words(last['recorded_t'])} t recorded, none planned")
    if wk is not None:
        headline += f" · recorded to the week of {_day_words(wk)}"
    return _chart("recorded_tonnes", "set", months=rows, recorded_to=(to.isoformat() if to else None),
                  recorded_week=(wk.isoformat() if wk else None),
                  headline=headline, subtitle="tonnes a month",
                  basis=("Planned: the approved plan's tonnes. Recorded: tonnes typed on Look-ahead → Last week (a week's actual), as the "
                         "Dashboard's Delivered against plan. A month with nothing typed is not recorded, not zero. "
                         "A part month is set against the plan of the same weeks. "
                         "The months up to the one picked."),
                  source="Wayscope: the approved plan; the tonnes typed on Look-ahead → Last week"), wk   # D-F3: the line names the week


# --------------------------------------------------------------------------- #
#  The read                                                                    #
# --------------------------------------------------------------------------- #
def monitoring(month_index, acc=None, factors=None, working_days=None):
    """What GET /api/clp/monitoring?month=N returns, and what the CLP pack prints."""
    acc = acc if acc is not None else access.current()
    factors = factors or conversions.load_factors()
    mi = int(month_index)
    wd = gate_arrivals._positive(working_days, gate_arrivals._working_days(factors))
    unit = _unit()
    label = month_label(mi)
    locs, routes = _names()
    payload = bulletin.month_payload(mi)
    sc, t, st, invalid = _scenario(acc, factors)
    lines = sc.get("lines") or []
    months = _window(mi, sorted({int(l["month_index"]) for l in lines}))
    rec, rec_to = recorded_tonnes(acc, months, mi, factors, label)   # rec_to: the latest typed week's Monday (D-F3)
    charts = {
        "recorded_tonnes": rec,
        "route_caps": route_caps(mi, wd, payload, locs, routes),
        "site_caps": site_caps(mi, wd, factors, locs),
        "holding_areas": holding_areas(mi, wd, factors, acc, locs),
        "vehicle_types": vehicle_types(lines, months, factors, label),
        "euro_class": euro_class(lines, months, factors, label),
        "councils": councils(mi, wd, unit),
        "carbon_rate": carbon_rate(sc, t, st, invalid, months, label),
        "trips_avoided": trips_avoided(sc, t, invalid, months, label, unit),
    }
    bands = gate_hours.peak_bands(factors)
    team = bool((acc or {}).get("ipt"))
    return {
        "month": mi, "label": label, "working_days": wd, "distance_unit": unit,
        "months": _month_rows(months),
        "order": list(ORDER),
        "charts": charts,
        "with_data": [k for k in ORDER if charts[k]["state"] == "set"],
        "peak_bands": bands,
        # 17 Oct 2026: every gate has clock hours now (typed, or the default gate hours), so the bands come off every gate
        "peak_words": (f"No deliveries {gate_hours.peak_words(bands)} (the CLP's peak bands, taken off each gate's "
                       f"open hours: {gate_hours.default_words(factors)} where none are typed)." if bands else None),
        "scope": "team" if team else "scheme",
        # NARROWED 11 Nov 2026 (card 4): the tonnes chart is the caller's lines too
        "scope_line": (("Your team's lines for the tonnes, vehicle, carbon and trip charts; the whole scheme for the caps and "
                        "councils, as the public map shows them.") if team else
                       "Every team's approved lines."),
        "limit": SPREAD,
        # 11 Nov 2026 (card 4): said after the limit (which stays word for word), only when something is recorded
        "recorded_line": (RECORDED_LINE.format(date=_day_words(rec_to, year=True)) if rec_to is not None else None),
        "demo_notice": (config.tenant_settings(conversions).get("demo_notice") or None),
    }
