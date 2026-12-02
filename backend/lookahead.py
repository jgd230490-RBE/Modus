"""
Look-ahead v2, slices 3–6 (2026-09-09) — the page's read model, in one call.

    GET /api/lookahead?bucket=commit|next

returns everything the three views need:

    commit    the chosen bucket's lines, day by day, with slice 2's context / derived /
              totals — and the clash rail for it
    account   the bucket BEFORE the commit bucket: per line planned, actual, actual €,
              variance, hold (98 % band), what calibrate has carried, and the action
              state the Account view renders (held · spread · applied · waiting)
    horizon   the week rows of the commit month and the month after, with a ROLE on
              each bucket relative to the commit bucket (account / commit / make-ready /
              early-warning), so the Horizon view can label its columns
    stock     the destination stockpiles' forecast balance at the end of the commit week
    clashes   the rail

Visibility: the caller's IPT scope filters every line list. Cross-IPT clash sums are
computed on the unfiltered lines and only the caller's flags come back (see
clashes.py). Nothing is written by a read except the lazy day materialisation slice 1
already does.
"""
import datetime
import json

import access
import db
import clashes
import days
import derived
import restrictions
import weeks

ROLES = ("account", "commit", "make-ready", "early-warning")


def _role_of(bucket, commit, prev, following, after):
    b = (int(bucket[0]), int(bucket[1]))
    if b == commit:
        return "commit"
    if b == prev:
        return "account"
    if b == following:
        return "make-ready"
    if b == after:
        return "early-warning"
    return None


def prev_week(month_index, week_index):
    return weeks.prev_week(month_index, week_index)


def account_rows(commit_mi, commit_wi, route_id=None):
    """The bucket before the commit bucket, one row per Approved line, with the hold test."""
    pm, pw = prev_week(commit_mi, commit_wi)
    if pm < 1:
        return {"week": None, "rows": []}
    rows = []
    for w in weeks.list_weeks(pm, pm, route_id=route_id):
        if int(w["week_index"]) != int(pw) or w.get("parent_status") != "Approved":
            continue
        planned = float(w.get("planned_qty") or 0)
        actual = w.get("actual_qty")
        held = (actual is not None and planned > 0 and float(actual) >= clashes.HOLD_BAND * planned)
        variance = w.get("variance")
        carried = float(w.get("calibrated_qty") or 0)
        # a line inside the band HOLDS — its small variance is not a shortage to spread
        remaining_short = (round(variance - carried, 6)
                           if variance is not None and variance > 0 and not held else 0.0)
        if actual is None:
            action = "waiting"
        elif held or (variance is not None and variance <= 0):
            action = "held"
        elif remaining_short > 1e-6:
            action = "spread"
        else:
            action = "applied"
        w["held"] = held
        w["carried"] = carried
        w["remaining_short"] = remaining_short
        w["action"] = action
        rows.append(w)
    dates = days.bucket_dates(pm, pw)
    n_actual = sum(1 for r in rows if r.get("actual_qty") is not None)
    return {
        "week": {"month_index": pm, "week_index": pw,
                 "from": dates[0].isoformat(), "to": dates[-1].isoformat()},
        "rows": rows,
        "delivered": sum(1 for r in rows if r["held"]),
        "lines": len(rows),
        "reported": n_actual,
        "actual_t": None,                  # filled by page() once units are known
        "shortfall": round(sum(r["remaining_short"] for r in rows), 3),
        "open_to_calibrate": sum(1 for r in rows if r["action"] == "spread"),
        "hold_band": clashes.HOLD_BAND,
    }


def account_stock(pm, pw):
    """
    10 Sep: the stockpiles for the ACCOUNT week — one row per stockpile: opening (the
    balance at the end of the week before), in, out (the typed consumption of this week,
    None until typed), closing, and remaining against capacity. This is where "what came
    out" is typed. Everything is stockpiles.balances()'s arithmetic — nothing is
    recomputed here. Not IPT-scoped (C10): a stockpile has no IPT.

    27 Oct 2026 (stockpile forecast): a pile with a capacity or a planned use runs forward
    from the plan. `inbound` is what the balance used (the record, or the plan where a line
    was not recorded: D2), `inbound_recorded` what was typed, `plan_in` / `plan_out` the plan
    the page shows in grey and as the Out box's hint, and `next` what the next 8 weeks hold
    ("over" / "empty" with the week, else the fullest it gets). A place with neither keeps
    the records-only row (`forecast` False).
    """
    import stockpiles
    if pm is None or int(pm) < 1:
        return []
    cur = weeks.editable_week()
    bal = stockpiles.balances(1, max(int(pm), int(cur[0]) + 3))
    qm, qw = prev_week(pm, pw)
    typed = {(r["location_id"], int(r["month_index"]), int(r["week_index"])): r for r in db.query(
        "SELECT location_id, month_index, week_index, consumed_qty, unit, note "
        "FROM stockpile_weeks WHERE tenant_id = ? AND month_index = ? AND week_index = ?",
        (db.current_tenant(), int(pm), int(pw)))}
    out = []
    for sp in bal["stockpiles"]:
        wk = {(int(w["month_index"]), int(w["week_index"])): w for w in sp["weeks"]}
        this = wk.get((int(pm), int(pw)))
        before = wk.get((qm, qw))
        opening = float(before["balance_end"]) if before else float(sp.get("opening_qty") or 0)
        t = typed.get((sp["location_id"], int(pm), int(pw)))
        cap = sp.get("capacity_qty")
        closing = float(this["balance_end"]) if this else opening
        fc = bool(sp.get("forecast"))
        nxt = None
        if fc:
            so, se = sp.get("soon_over"), sp.get("soon_empty")
            first = min([x for x in (so, se) if x], key=lambda x: (x["month_index"], x["week_index"]), default=None)
            if first is not None:
                nxt = {"kind": "over" if first is so else "empty",
                       "month_index": first["month_index"], "week_index": first["week_index"],
                       "week_from": weeks.week_span(first["month_index"], first["week_index"])[0].isoformat()}
            else:
                nxt = {"kind": "fine", "peak_pct": sp.get("near_peak_pct")}
        out.append({
            "location_id": sp["location_id"], "name": sp["name"], "loc_type": sp.get("loc_type"),
            "unit": sp.get("capacity_unit"), "capacity_qty": cap,
            "forecast": fc, "use_planned": bool(sp.get("use_planned")),
            "opening": round(opening, 3),
            "inbound": round(float(this["inbound"]), 3) if this else 0.0,
            "inbound_recorded": (this.get("in_recorded") if this and fc else
                                 (round(float(this["inbound"]), 3) if this else 0.0)),
            "plan_in": (this.get("plan_in") if this and fc else None),
            "plan_out": (this.get("plan_out") if this and fc else None),
            "basis": (this.get("basis") if this else None),
            "not_recorded": (this.get("not_recorded") if this and fc else 0),
            # None = not typed. 0 is a typed zero. On a forecast pile an untyped Out is the plan.
            "consumed": (float(t["consumed_qty"]) if t and t.get("consumed_qty") is not None else None),
            "consumed_unit": (t.get("unit") if t else None),
            "note": (t.get("note") if t else None),
            "closing": round(closing, 3),
            "remaining": (round(float(cap) - closing, 3) if cap is not None else None),
            "over": bool(cap is not None and closing > float(cap)),
            "next": nxt,
            "unconvertible_movements": sp.get("unconvertible_movements") or 0,
        })
    return out


def week_geometry(route_ids, vehicles=None, days=None, way_round=False, way_back=False, on_day=None):
    """
    10 Sep — the Commit view's map and the PDF's map read this. For each route id (in the
    order given): the LOADED alt-0 geometry baked for that line's vehicle, else any baked
    profile (named), plus both ends with their coordinates. A route with no baked
    geometry is returned with `geometry: null` — drawn as nothing, never as a straight
    line pretending to be a road. Not a page read: three small queries, whatever the
    number of lines.

    29 Oct 2026 (task 0c, PR B): with `days` (the week's dates), a route a dated zone diverts on most of them is drawn
    on that diversion (route_choice.majority_alt) and its distance is the diversion's.

    8 Nov 2026 (v2.1 task 2.1-13): each route also carries `return_geometry` (the empty way back, same vehicle profile,
    the week's majority option for that leg; null when not worked out) and each end its active `gates`
    ([{id, name, lat, lon}]), for the Dashboard's Today map and the week map's key. Readers that do not draw them
    (the PDFs) ignore them.

    28 Nov 2026 (S3, claude/lines-language-small; John's "Yes, as recommended", Q2): a route drawn on another option
    than its main line (a diversion that week) also carries `way_round` / `return_way_round`: the stretches where that
    option leaves its main line, by the server's one rule (route_pieces.pieces, its own thresholds), as a list of
    [[lon, lat], ...] lines along the option; [] when the option is the main line or its main line is not stored.
    The week map draws them as thin amber rails; only its read asks for them (`way_round=True`), so the PDFs, which
    ignore them, do not work them out; a fault in working them out gives [] and never fails the read.
    30 Nov 2026 (review of the build): `return_way_round` is worked out only with `way_back` (the Dashboard's Today map,
    the one reader that draws the way back); and the rails are given only where the drawn option is a CLOSURE's way
    round in force (a route_choice row of a zone of kind "closure", status in_use, on that option) on `on_day` (the
    Dashboard's today) or, with no `on_day`, on one of the week's working days: the key's words are "Way round a
    closure", so a diversion for another kind of zone, or one not in force today, draws its line and no rails.
    """
    ids = [r for r in dict.fromkeys(route_ids or []) if r]
    if not ids:
        return []
    vehicles = vehicles or {}
    marks = ",".join("?" * len(ids))
    routes = {r["id"]: r for r in db.query(
        f"SELECT * FROM routes WHERE tenant_id = ? AND id IN ({marks})", (db.current_tenant(), *ids))}
    loc_ids = list({x for r in routes.values() for x in (r.get("origin_id"), r.get("dest_id")) if x})
    locs = {}
    if loc_ids:
        lm = ",".join("?" * len(loc_ids))
        locs = {l["id"]: l for l in db.query(
            f"SELECT id, name, loc_type, lat, lon FROM locations WHERE tenant_id = ? AND id IN ({lm})",
            (db.current_tenant(), *loc_ids))}
    geo, alts = {}, {}
    for g in db.query(
            f"SELECT route_id, vehicle_profile, alt_index, geometry, distance_km FROM route_geometry "
            f"WHERE tenant_id = ? AND leg = 'loaded' AND geometry IS NOT NULL "
            f"AND route_id IN ({marks})", (db.current_tenant(), *ids)):
        if int(g.get("alt_index") or 0):
            alts[(g["route_id"], g["vehicle_profile"], int(g["alt_index"]))] = g
        else:
            geo.setdefault(g["route_id"], {})[g["vehicle_profile"]] = g
    # 8 Nov 2026 (2.1-13): the empty way back, same shape as the loaded read
    rgeo, ralts = {}, {}
    for g in db.query(
            f"SELECT route_id, vehicle_profile, alt_index, geometry FROM route_geometry "
            f"WHERE tenant_id = ? AND leg = 'return' AND geometry IS NOT NULL "
            f"AND route_id IN ({marks})", (db.current_tenant(), *ids)):
        if int(g.get("alt_index") or 0):
            ralts[(g["route_id"], g["vehicle_profile"], int(g["alt_index"]))] = g
        else:
            rgeo.setdefault(g["route_id"], {})[g["vehicle_profile"]] = g
    gates = {}
    if loc_ids:
        gm = ",".join("?" * len(loc_ids))
        for g in db.query(
                f"SELECT id, location_id, name, lat, lon, active FROM location_gates WHERE tenant_id = ? "
                f"AND location_id IN ({gm}) ORDER BY id", (db.current_tenant(), *loc_ids)):
            if not g.get("active") or g.get("lat") is None or g.get("lon") is None:     # BOOLEAN on Postgres: in Python
                continue
            gates.setdefault(g["location_id"], []).append(
                {"id": g["id"], "name": g.get("name") or g["id"], "lat": float(g["lat"]), "lon": float(g["lon"])})
    # 28 Nov 2026 (S3): each leg's main line (option 0) kept before a week's diversion takes its place, for the way round
    main0 = {("loaded", rid, prof): g for rid, per in geo.items() for prof, g in per.items()}
    main0.update({("return", rid, prof): g for rid, per in rgeo.items() for prof, g in per.items()})
    drawn_alt = {}      # 30 Nov 2026: (leg, route, profile) -> the option drawn, for the rails' closure test
    if days and alts:
        import route_choice
        wd = route_choice.working_days(days)
        for rid, per in geo.items():
            for prof in list(per):
                a = route_choice.majority_alt(rid, prof, "loaded", wd)
                if a and (rid, prof, a) in alts:
                    per[prof] = alts[(rid, prof, a)]
                    drawn_alt[("loaded", rid, prof)] = a
    if days and ralts:
        import route_choice
        wd = route_choice.working_days(days)
        for rid, per in rgeo.items():
            for prof in list(per):
                a = route_choice.majority_alt(rid, prof, "return", wd)
                if a and (rid, prof, a) in ralts:
                    per[prof] = ralts[(rid, prof, a)]
                    drawn_alt[("return", rid, prof)] = a
    rail_ok = _closure_in_force(drawn_alt, [on_day] if on_day else days) if (way_round and drawn_alt) else (lambda *k: False)

    def end(loc_id):
        l = locs.get(loc_id) or {}
        return {"id": loc_id, "name": l.get("name") or loc_id, "loc_type": l.get("loc_type"),
                "lat": (float(l["lat"]) if l.get("lat") is not None else None),
                "lon": (float(l["lon"]) if l.get("lon") is not None else None),
                "gates": gates.get(loc_id, [])}

    out = []
    for rid in ids:
        r = routes.get(rid)
        if not r:
            continue
        per = geo.get(rid, {})
        want = vehicles.get(rid)
        used = want if want in per else (sorted(per)[0] if per else None)
        coords = None
        if used:
            try:
                coords = [[float(p[0]), float(p[1])] for p in json.loads(per[used]["geometry"])]
            except Exception:
                coords = None
        back = None
        rper = rgeo.get(rid, {})
        if used and used in rper:
            try:
                back = [[float(p[0]), float(p[1])] for p in json.loads(rper[used]["geometry"])]
            except Exception:
                back = None
        out.append({"route_id": rid, "ipt": r.get("ipt"),
                    "origin": end(r.get("origin_id")), "dest": end(r.get("dest_id")),
                    "vehicle_profile": used, "vehicle_as_planned": (used == want) if used else None,
                    "distance_km": (float(per[used]["distance_km"]) if used and per[used].get("distance_km") is not None else None),
                    "geometry": coords, "return_geometry": back,
                    "way_round": (_way_round(coords, per.get(used) if used else None, main0.get(("loaded", rid, used)))
                                  if rail_ok("loaded", rid, used) else []),
                    "return_way_round": (_way_round(back, rper.get(used) if used else None, main0.get(("return", rid, used)))
                                         if way_back and rail_ok("return", rid, used) else [])})
    return out


def _closure_in_force(drawn_alt, days):
    """30 Nov 2026: a test (leg, route, profile) -> True when the drawn option is a closure's way round in force on one of
    `days` (one route_choice row, status in_use, of a zone of kind "closure", choosing that option). One read of the zones."""
    import route_choice
    try:
        closures = {z["id"] for z in db.query("SELECT id, kind FROM zones WHERE tenant_id = ?", (db.current_tenant(),))
                    if z.get("kind") == "closure"}
        rows = route_choice._rows_by_route()
        wd = route_choice.working_days(days) if days else []
    except Exception as e:
        print(f"lookahead: way round's closures not read: {e!r}")
        return lambda *k: False

    def ok(leg, rid, prof):
        a = drawn_alt.get((leg, rid, prof))
        if not a:
            return False
        for d in wd:
            r = route_choice.choice_on(rid, prof, leg, d, rows=rows)
            if (r and r.get("status") == "in_use" and r.get("reason_kind") == "zone" and int(r.get("alt_index") or 0) == a
                    and any(z.strip() in closures for z in str(r.get("reason_ref") or "").split(","))):
                return True
        return False
    return ok


def _way_round(coords, row, main_row):
    """28 Nov 2026 (S3): the stretches of a drawn option off its main line (route_pieces' one rule): [[lon, lat]...] each,
    [] when the drawn line IS the main line, either is missing, or the main line cannot be read."""
    if not coords or len(coords) < 2 or not row or not main_row or row is main_row:
        return []
    try:
        base = [[float(p[0]), float(p[1])] for p in json.loads(main_row["geometry"])]
    except Exception:
        return []
    if len(base) < 2:
        return []
    import chainage
    import route_pieces
    try:
        proj = chainage.Proj.around([coords, base])
        out = []
        for pc in route_pieces.pieces(proj, coords, base):
            for a, b in pc["option"]["off"]:
                seg = chainage.line_between(proj, coords, a, b)
                if len(seg) >= 2:
                    out.append([[round(x, 6), round(y, 6)] for x, y in seg])
        return out
    except Exception as e:      # the rails are a picture's detail: never fail the week's read for them
        print(f"lookahead: way round not worked out: {e!r}")
        return []


def horizon_rows(commit_mi, commit_wi, route_id=None):
    """Week rows for the commit month and the next, each carrying its role."""
    prev = prev_week(commit_mi, commit_wi)
    following = weeks.next_week(commit_mi, commit_wi)
    after = weeks.next_week(*following)
    commit = (int(commit_mi), int(commit_wi))
    rows = weeks.list_weeks(commit_mi, commit_mi + 1, route_id=route_id)
    for r in rows:
        r["role"] = _role_of((r["month_index"], r["week_index"]), commit, prev, following, after)
    # 10 Sep: calendar weeks — a month has four or five, so the grid asks rather than
    # assuming four. Each week carries its Monday–Sunday span for the column header.
    spans = {}
    for m in (int(commit_mi), int(commit_mi) + 1):
        for w in range(1, weeks.weeks_in_month(m) + 1):
            mon, sun = weeks.week_span(m, w)
            spans[f"{m}|{w}"] = {"from": mon.isoformat(), "to": sun.isoformat()}
    return {"from_month": int(commit_mi), "to_month": int(commit_mi) + 1, "rows": rows,
            "weeks_in_month": {str(m): weeks.weeks_in_month(m) for m in (int(commit_mi), int(commit_mi) + 1)},
            "week_spans": spans,
            "roles": {"account": list(prev), "commit": list(commit),
                      "make-ready": list(following), "early-warning": list(after)}}


def horizon_stock(commit_mi):
    """
    27 Oct 2026 (stockpile forecast, card 4): one strip under the Horizon's week rows — each pile with a capacity and a
    forecast, how full it is at the end of each week of the commit month and the next (`pct`, amber from 90, red over).
    Not IPT-scoped: a stockpile has no IPT. The same forward balance as everywhere (stockpiles.balances).
    """
    import stockpiles
    out = []
    bal = stockpiles.balances(int(commit_mi), int(commit_mi) + 1)
    for sp in bal["stockpiles"]:
        cap = sp.get("capacity_qty")
        if not sp.get("forecast") or not cap:
            continue
        out.append({"name": sp["name"], "capacity_qty": cap, "unit": sp.get("capacity_unit"),
                    "use_planned": bool(sp.get("use_planned")),
                    "weeks": {f"{w['month_index']}|{w['week_index']}": {
                        "pct": round(w["balance_end"] * 100 / cap, 1), "balance_end": w["balance_end"],
                        "over": w["over"], "empty": bool(w.get("empty")), "basis": w.get("basis")}
                        for w in sp["weeks"]}})
    return out


def restriction_status(bucket="commit", route_id=None, acc=None, today=None):
    """
    The stored RESTRICTION flags for the caller's lines (in this bucket's week), plus how current they are and
    whether a refresh is running — the page polls this while a refresh runs.
    """
    acc = acc if acc is not None else access.current()
    full = days.list_days(route_id=route_id, bucket=bucket, today=today)
    derived.decorate(full)
    visible = access.filter_lines(list(full["lines"]), acc)
    vis_keys = {clashes.line_key(l) for l in visible}
    cw = full.get("commit_week") or {}
    flags, source = clashes.restriction(full["lines"], cw.get("month_index"), cw.get("week_index"))
    vis = [f for f in flags
           if (f["route_id"], int(f["month_index"]), f["discipline"], f["section_id"]) in vis_keys]
    return {"flags": vis, "count": len(vis), "status": source["status"],
            "checked_at": source["checked_at"], "unchecked": source["unchecked"],
            "routes": source["routes"], "refresh": restrictions.refresh_state(),
            "provider": source.get("provider"), "flag_label": source.get("flag_label"),
            "ui_label": (restrictions.provider() or {}).get("ui_label"),
            "week": source.get("week"), "commit_week": full.get("commit_week")}


def _team_only(acc):
    """A team login's own team, in its words ("North Team"), as the Lorry plan says it; None for everyone else."""
    if not (acc and acc.get("ipt")):
        return None
    try:
        import export
        return export._team_namer()(acc["ipt"]) or None
    except Exception:                                    # noqa: BLE001
        return None


def page(bucket="commit", route_id=None, acc=None, with_restrictions=True, today=None):
    acc = acc if acc is not None else access.current()
    factors = None
    # the commit bucket's days, for EVERY line (clash sums), then filtered
    full = days.list_days(route_id=route_id, bucket=bucket, today=today)
    # 13 Oct 2026 (speed): one set of routes, costing context and cycle cache for the whole page
    # (two decorate passes and the Account pricing below used to build three)
    routes, cost, cache = derived._routes_and_names(), derived.costing_context(), {}
    derived.decorate(full, cache=cache, routes=routes, cost=cost)
    all_lines = full["lines"]
    visible = access.filter_lines(list(all_lines), acc)
    vis_keys = {clashes.line_key(l) for l in visible}
    cw = full.get("commit_week") or {}
    mi, wi = cw.get("month_index"), cw.get("week_index")

    commit = {k: v for k, v in full.items() if k != "lines"}
    commit["lines"] = visible
    # totals for what the caller can see — decorate() ran on the full set above
    derived.decorate(commit, cache=cache, routes=routes, cost=cost)
    commit["statuses"] = list(days.DAY_STATUSES)
    # 25 Nov 2026 (the Look-ahead rethink, task A): every line's SITE by one rule (la_sites.site_of) and the week added
    # up by site, in the order of Data → Locations, for the caller's own lines only; a team login says so once
    import la_sites
    where = la_sites.places()
    la_sites.stamp(visible, routes, where)
    commit["sites"] = la_sites.roll_up(visible, where)
    commit["team_only"] = _team_only(acc)

    out = {"bucket": commit.get("bucket"), "commit_week": cw, "today_week": full.get("today_week"),
           "today": (today or datetime.date.today()).isoformat(),
           "commit": commit,
           # 25 Nov 2026 (task C2): the order of Data → Locations (la_sites.places()), for Last week's and the weeks ahead's
           # site headings, which list sites the commit week may not have
           "site_order": list(where.keys())}
    if mi is None:
        out.update({"account": {"week": None, "rows": [], "stock": []}, "horizon": {"rows": []},
                    "clashes": {"flags": [], "count": 0, "sources": {}}, "stock": []})
        return out

    # account: previous bucket, filtered — and its actual tonnes via the same payloads
    acct_all = account_rows(mi, wi, route_id=route_id)
    acct = dict(acct_all)
    acct["rows"] = access.filter_lines(acct_all["rows"], acc)
    la_sites.stamp(acct["rows"], routes, where)          # 25 Nov 2026 (task A): the site on every Account row
    import conversions
    factors = conversions.load_factors()
    t = 0.0
    short_t = 0.0
    pct = clashes.short_flag_pct(factors)
    # routes, cache and cost: the page's own, read once above (13 Oct 2026, speed)
    for r in acct["rows"]:
        ctx_t = {"unit": r.get("unit"), "material_type": r.get("material_type"),
                 "vehicle_type": r.get("vehicle_type"),
                 "payload_t": derived.payload_for(r.get("vehicle_type"), factors)[0]}
        if r.get("actual_qty") is not None:
            t += derived.tonnes_of(r["actual_qty"], ctx_t, factors)
        # 10 Nov 2026 (UI critique finding 5): what is still to carry, in tonnes too (a concrete line's m³ at its
        # material's density, as the Tonnes grid does), and whether it passes the organisation's share (the amber
        # "Short" and the rail's SHORTAGE: clashes.short_is_flagged, the same rule)
        rem = float(r.get("remaining_short") or 0)
        r["remaining_short_t"] = round(derived.tonnes_of(rem, ctx_t, factors), 3) if rem > 1e-6 else 0.0
        r["short_flag"] = clashes.short_is_flagged(rem, float(r.get("planned_qty") or 0), pct)
        short_t += r["remaining_short_t"]
        # planned € for the account week, from the route's rates — or, since 10 Sep
        # evening, the tenant's target rates where the route has none — so € variance
        # exists. `rate_source` says which; the row prints "target" when it is.
        # the week's planned € and (once typed) actual € against it, through the same
        # formulas the Commit view uses for a day — a week is just a bigger quantity
        ctx = derived.line_context({"route_id": r["route_id"], "unit": r.get("unit"),
                                    "month_index": r.get("month_index"),
                                    "material_type": r.get("material_type"),
                                    "vehicle_type": r.get("vehicle_type"), "ipt": r.get("ipt"),
                                    "discipline": r.get("discipline"), "section_id": r.get("section_id"),
                                    "week_index": r.get("week_index"),   # 28 Oct 2026 (task 0c)
                                    "week": r}, factors, routes=routes, cache=cache, cost=cost)
        pf = derived.day_figures(r.get("planned_qty"), ctx, factors)
        r["rate_set"] = bool(ctx.get("rate_set"))
        r["rate_source"] = ctx.get("rate_source")
        r["planned_eur"] = pf.get("eur")
        r["planned_eur_partial"] = pf.get("eur_partial")
        r["planned_eur_adj"] = pf.get("eur_adj")
        r["planned_fair_eur"] = pf.get("fair_eur")
        r["fair_flags"] = list(((ctx.get("fair") or {}).get("flags")) or [])
        # 11 Sep: the same figures per tonne / trip / km, for like-for-like comparison
        _bk = (float(ctx.get("basis_km") or 0) * pf["trips"]) if ctx.get("baked") else None
        r["planned_units"] = derived.unit_prices(pf.get("eur"), pf.get("tonnes"), pf["trips"], _bk)
        r["fair_units"] = derived.unit_prices(pf.get("fair_eur"), pf.get("tonnes"), pf["trips"], _bk)
        r["planned_trips"] = pf["trips"]
        r["planned_t"] = pf.get("tonnes")
        r["eur_variance"] = (round(float(pf["eur"]) - float(r["actual_cost_eur"]), 2)
                             if pf.get("eur") is not None and r.get("actual_cost_eur") is not None
                             else None)
    acct["actual_t"] = round(t, 3)
    acct["delivered"] = sum(1 for r in acct["rows"] if r.get("held"))
    acct["lines"] = len(acct["rows"])
    acct["reported"] = sum(1 for r in acct["rows"] if r.get("actual_qty") is not None)
    acct["shortfall"] = round(sum(r.get("remaining_short") or 0 for r in acct["rows"]), 3)
    # 10 Nov 2026 (finding 5): `shortfall` adds each line in its OWN unit (t and m³ together, as it always has); the
    # page reads `shortfall_t`, every line in tonnes. `short_flag_pct` is the share the amber "Short" starts at.
    acct["shortfall_t"] = round(short_t, 3)
    acct["short_flagged"] = sum(1 for r in acct["rows"] if r.get("short_flag"))
    acct["short_flag_pct"] = pct
    acct["open_to_calibrate"] = sum(1 for r in acct["rows"] if r.get("action") == "spread")
    aw = acct.get("week") or {}
    acct["stock"] = account_stock(aw.get("month_index"), aw.get("week_index")) if aw else []
    acct["eur_target_lines"] = sum(1 for r in acct["rows"] if r.get("rate_source") == "target")
    acct["fair_lines"] = sum(1 for r in acct["rows"] if r.get("planned_fair_eur") is not None)
    out["account"] = acct
    # the settings and index behind every € on the page (also on commit.costing)
    out["costing"] = cost

    # horizon, filtered
    hz = horizon_rows(mi, wi, route_id=route_id)
    hz["rows"] = access.filter_lines(hz["rows"], acc)
    la_sites.stamp(hz["rows"], routes, where)            # 25 Nov 2026 (task A): the site on every Horizon row
    # 25 Nov 2026 (task C2): each week's plan in TONNES too (a concrete line's m³ at its material's density, as the commit
    # week's Tonnes do), so a site heading can add its lines' weeks up whatever their unit
    for r in hz["rows"]:
        ctx_t = {"unit": r.get("unit"), "material_type": r.get("material_type"), "vehicle_type": r.get("vehicle_type"),
                 "payload_t": derived.payload_for(r.get("vehicle_type"), factors)[0]}
        r["planned_t"] = (round(derived.tonnes_of(r["planned_qty"], ctx_t, factors), 3)
                          if r.get("planned_qty") is not None else None)
        # 30 Nov 2026 (the L4 critique, G1 card A1): a finished week with an actual is "short" by This week's own rule
        # (past the organisation's share, clashes.short_is_flagged; was every miss over 2 %, in red); the running week
        # is never marked ("so far")
        var = r.get("variance")
        r["short_flag"] = bool(r.get("actual_qty") is not None and var is not None and r.get("role") != "commit"
                               and clashes.short_is_flagged(float(var), float(r.get("planned_qty") or 0), pct))
    hz["stock"] = horizon_stock(mi)
    out["horizon"] = hz

    # the rail, on the unfiltered lines, returned for the visible ones
    cl = clashes.compute(all_lines, vis_keys, acct_all["rows"], mi, wi,
                         with_restrictions=with_restrictions)
    out["stock"] = cl.pop("stock")
    # 14 Oct 2026 (bundle G, W17): the committed week at each gate (the rail's GATE_OVER / GATE_NEAR come from it)
    out["gates_week"] = cl.pop("gates_week", None)
    out["clashes"] = cl
    # 29 Oct 2026 (task 3a): the week's concrete pours on the lines the caller can see (the grid's POUR mark)
    try:
        import pours as _pours
        ds = days.bucket_dates(mi, wi)
        out["pours"] = [{k: p[k] for k in ("id", "route_id", "month_index", "discipline", "section_id", "pour_date",
                                            "start", "m3", "rate_m3h", "place", "status")}
                        for p in _pours.list_pours(ds[0].isoformat(), ds[-1].isoformat(), include_cancelled=False)
                        if (p["route_id"], p["month_index"], p["discipline"] or "", p["section_id"] or "") in vis_keys]
    except Exception as e:                       # noqa: BLE001
        out["pours"] = []
        print("⚠️  look-ahead pours:", str(e)[:120])
    # 22 Oct 2026 (abnormal loads, phase 2): the movements whose window touches the committed week — a block of their
    # own under the gates' week, never a line and never in the week's figures (D70). A database without the table
    # (an old scratch file) must not take the page down.
    try:
        import abnormal as _abnormal
        out["abnormal"] = _abnormal.week(days.bucket_dates(mi, wi), acc, today=today)
    except Exception as e:                       # noqa: BLE001
        out["abnormal"] = {"movements": [], "count": 0, "error": str(e)[:120]}
    return out
