"""
gate_time.py — when each trip of the Lorry plan reaches its delivery gate, whether the gate takes it then, and whether
the trip is confirmed; each lorry's own stamp. Wayscope, 27 Nov 2026 (Q7 and Q8 of the Look-ahead batch, mockup
notes/la-gate-draft-mockup-1127; John: "Yes, as recommended").

THE RULES, IN ONE PLACE (the Lorry plan's panel, the Driver sheet on the screen, its PDF and the day's spreadsheet all
read what annotate() writes on the plan; nothing is worked out a second time, on the page or in a file)
------------------------------------------------------------------------------------------------------------------
* GATE TIME (Q7) = the trip's leaving time + the stored driving time of its LOADED leg (`route_geometry.duration_hr`)
  on the option that leg takes setting off then (route_choice.busy_alt_at: a dated zone row first, then a busy-hours
  row whose hours hold the minute, else the main line; a missing option falls back to the main line) + the check
  minutes of the holding area the lorry calls off at on the way in (holding.cycle_minutes, the loaded end only). A
  planning figure said to the minute, as the leaving time is. No stored line = no gate time (nothing is guessed).
* GATE WORD: the delivery gate is the route's arriving gate (gates.resolve, the bake's own rule, as the sheet's gate
  line names it). "gate shut" when the time falls on a day the gate is closed, before it opens, at or after it shuts
  (its typed hours, else the default gate hours) or inside one of its own shut windows; else "no deliveries" inside one
  of the scheme's no-delivery times (planning.peak_bands); else none. A stored fact beside a stored time: it tells
  nobody what to do (the Route sheet's rule of 16 Oct is untouched).
* CONFIRMED (Q8): a trip is confirmed when its line's week is confirmed and it runs on the day its line booked it. In
  Week compressed a trip laid on another day is a suggestion until Apply, so it is not.
* THE STAMP a lorry: every trip confirmed "CONFIRMED", none "DRAFT · not confirmed", some "DRAFT · n of m trips
  confirmed" (the Day sheet's three states, said of trips). The screen says the same in sentence case.

Plan Q9 (2 Dec 2026, T23 · 3): the Lorry plan itself is now made round these words (lorry_plan.GateClock, pack_gates): a
lorry leaves so its first load arrives as its gate opens and a load waits at the yard for a time its gate takes; this
module still only says what the plan does, and a word left on a trip is what the plan could not fix (a closed day).
"""
import gate_hours

SHUT = "gate shut"
NO_DELIVERIES = "no deliveries"
WORDS = (SHUT, NO_DELIVERIES)


def _hm(m):
    m = int(round(m))
    return f"{m // 60:02d}:{m % 60:02d}"


def _mins(hhmm):
    try:
        h, m = str(hhmm).split(":")
        return int(h) * 60 + int(m)
    except (TypeError, ValueError):
        return None


def _inside(m, ivs):
    return any(a <= m < b for a, b in ivs)


def word_at(minute, gate, factors, weekday=None):
    """'gate shut', 'no deliveries' or None for a lorry reaching `gate` (a location_gates row, or None for a site with
    no gate typed: the default hours) at `minute` after midnight on a day whose weekday (Monday 0) is `weekday`."""
    if minute is None:
        return None
    g = gate or {}
    if weekday is not None:
        d = gate_hours.clean_days(g.get("open_days"))
        if d is not None and d[int(weekday)] != "1":
            return SHUT
    m = int(round(minute)) % 1440
    w, _basis = gate_hours.effective_window(g, factors)
    if not _inside(m, gate_hours._intervals(*w)):
        return SHUT
    if _inside(m, gate_hours._shut_iv(gate_hours.shut_windows(g))):
        return SHUT
    bands = [x for b in gate_hours.peak_bands(factors)
             for x in gate_hours._intervals(gate_hours.minutes_of(b["from"]), gate_hours.minutes_of(b["to"]))]
    if _inside(m, bands):
        return NO_DELIVERIES
    return None


def stamp(n_ok, n):
    """The paper's stamp for a lorry of `n` trips, `n_ok` of them confirmed."""
    if n and n_ok >= n:
        return "CONFIRMED"
    if not n_ok:
        return "DRAFT · not confirmed"
    return f"DRAFT · {n_ok} of {n} trips confirmed"


def status(n_ok, n):
    """The screen's words and shape for the same: {"tone": "ok" | "draft", "words"}."""
    if n and n_ok >= n:
        return {"tone": "ok", "words": "Confirmed"}
    if not n_ok:
        return {"tone": "draft", "words": "Draft · not confirmed"}
    return {"tone": "draft", "words": f"Draft · {n_ok} of {n} trips confirmed"}


def day_count(blocks):
    """(confirmed trips, trips) over a day's yard blocks, for the spreadsheet's title."""
    ok = n = 0
    for blk in blocks or []:
        for r in blk.get("lorries") or []:
            for b in r.get("blocks") or []:
                if b.get("kind") == "trip":
                    n += 1
                    ok += 1 if b.get("confirmed") else 0
    return ok, n


class Reads:
    """The tables the rule reads, once for a whole plan: routes, locations, gates, the stored loaded legs' driving
    times and the route-choice rows. A bare page with no tables reads nothing and gives no gate times."""

    def __init__(self, locs=None, gbl=None, factors=None):
        import conversions
        self.factors = factors or conversions.load_factors()
        self.routes, self.dur, self.locs, self.gbl, self.choice = {}, {}, dict(locs or {}), gbl, None
        try:
            import db
            import gates
            import route_choice
            tenant = db.current_tenant()
            self.routes = {r["id"]: r for r in db.query("SELECT * FROM routes WHERE tenant_id = ?", (tenant,))}
            for g in db.query("SELECT route_id, vehicle_profile, alt_index, duration_hr FROM route_geometry "
                              "WHERE tenant_id = ? AND leg = ?", (tenant, "loaded")):
                if g.get("duration_hr") is not None:
                    self.dur[(g["route_id"], g["vehicle_profile"], int(g.get("alt_index") or 0))] = float(g["duration_hr"])
            if not self.locs:
                self.locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?", (tenant,))}
            if self.gbl is None:
                self.gbl = gates.gates_by_location(include_inactive=True)
            self.choice = route_choice._rows_by_route()
        except Exception:                                        # noqa: BLE001 — a bare page with no tables
            self.gbl = self.gbl or {}
        self._gate, self._hold = {}, {}

    def gate(self, route_id):
        """The arriving gate's row (None for a site with no gate typed), as the sheet's gate line names it."""
        if route_id not in self._gate:
            g = None
            r = self.routes.get(route_id)
            if r and r.get("dest_id"):
                try:
                    import gates
                    lst = (self.gbl or {}).get(r["dest_id"])
                    res = gates.resolve(self.locs.get(r["dest_id"]) or {"id": r["dest_id"]}, "entry",
                                        r.get("dest_gate_id"), gates=lst)
                    g = next((x for x in lst or [] if x["id"] == res.get("gate_id")), None)
                except Exception:                                # noqa: BLE001
                    g = None
            self._gate[route_id] = g
        return self._gate[route_id]

    def holding(self, route_id, profile):
        k = (route_id, profile)
        if k not in self._hold:
            m = 0.0
            r = self.routes.get(route_id)
            if r:
                try:
                    import holding
                    m = float(holding.cycle_minutes(r, None, self.locs.get(r.get("dest_id")) or {}, profile,
                                                    gates_by_loc=self.gbl, factors=self.factors, locs=self.locs) or 0.0)
                except Exception:                                # noqa: BLE001
                    m = 0.0
            self._hold[k] = m
        return self._hold[k]

    def leg_minutes(self, route_id, profile, day, minute):
        """The loaded leg's stored driving minutes on the option it takes setting off at `minute` on `day`."""
        alt = 0
        if self.choice is not None:
            try:
                import route_choice
                alt = int(route_choice.busy_alt_at(route_id, profile, "loaded", day, minute, rows=self.choice) or 0)
            except Exception:                                    # noqa: BLE001
                alt = 0
        h = self.dur.get((route_id, profile, alt))
        if h is None:
            h = self.dur.get((route_id, profile, 0))
        return None if h is None else h * 60.0


def gate_at(reads, route_id, profile, day, start_min):
    """Minutes after midnight the trip reaches its delivery gate, or None with no stored line."""
    if start_min is None:
        return None
    leg = reads.leg_minutes(route_id, profile, day, start_min)
    if leg is None:
        return None
    return start_min + leg + reads.holding(route_id, profile)


def annotate(view, line_info, reads, view_name):
    """Writes the rule's answers on one view's days ({"days": {day: [yard block…]}}): each trip block `gate_at`
    ("HH:MM" or None), `gate_word` and `confirmed`; each lorry `trips_ok`, `outside`, `stamp`, `status`."""
    import datetime
    for day, blocks in ((view or {}).get("days") or {}).items():
        try:
            wd = datetime.date.fromisoformat(day).weekday()
        except (TypeError, ValueError):
            wd = None
        for blk in blocks or []:
            profile = blk.get("vehicle")
            for r in blk.get("lorries") or []:
                n = ok = out = 0
                for b in r.get("blocks") or []:
                    if b.get("kind") != "trip":
                        continue
                    n += 1
                    t = gate_at(reads, b.get("route_id"), profile, day, _mins(b.get("start")))
                    b["gate_at"] = _hm(t) if t is not None else None
                    b["gate_word"] = (word_at(t, reads.gate(b.get("route_id")), reads.factors, wd)
                                      if t is not None else None)
                    li = (line_info or {}).get(b.get("line_key")) or {}
                    b["confirmed"] = bool(li.get("status") == "confirmed"
                                          and (view_name != "compressed" or not b.get("day") or b.get("day") == day))
                    ok += 1 if b["confirmed"] else 0
                    out += 1 if b["gate_word"] else 0
                r["trips_ok"], r["outside"] = ok, out
                r["stamp"], r["status"] = stamp(ok, n), status(ok, n)
    return view


#: the warning shape's colour on paper (the 23 Nov look's warning amber; its words in the text-grade amber)
WARN_SHAPE = "#D97706"
