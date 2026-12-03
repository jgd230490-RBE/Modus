"""
8 Nov 2026 (v2.1 task 2.1-9, mockup notes/drivers-day-fill-mockup-1108 v2 + addendum; John: "YES, AS RECOMMENDED",
Q1–Q14, drag and drop as a later PR).

THE LORRY PLAN: each day-hired lorry's day used to the full. Today every line books its own whole lorries
(derived.day_figures: ceil(loads ÷ trips a lorry a day)), so a line with 7 loads on a route where one lorry makes 6
trips books 2 lorries and the second does 1 trip. This module takes all of ONE day's loads leaving ONE yard (a route's
origin) in ONE kind of lorry and chains them into as few lorry-days as the UK drivers' hours rule allows
(drivers_hours: the shift less the required break, driving at most 9 h), each lorry's round trips listed in the order
the driver does them (runs to the same place kept together, the break placed). Three views:

  booked      each line's own whole lorries, as the grid, the CLP, the gate figures and the cost lines count them;
  chained     each day's loads chained by yard — the same loads on the same days, fewer lorries (Q1–Q3; the default);
  compressed  the week's loads of a yard pooled and chained, then laid over the weekdays round-robin, so a yard's
              part-used last lorry each day becomes one full lorry on fewer days. A SUGGESTION until Apply (Q12):
              apply() writes the moved day quantities into an unconfirmed week's cells through days.set_day (audited),
              a load only ever within its own line and week (Q13; never another line, week or month).

Rules (README "The chaining rule"): one yard and one lorry type per lorry-day (no empty run between yards, no washout
question: the cross-yard case is Pairings, v3/v4); first fit, longest cycle first; the break by drivers_hours; a mixer
line with a planned pour that day is left out of the chaining and its booked lorries kept (Q6: the pour plans them);
a route where not one round trip fits a driver's day is one lorry a trip, never chained; a line typed in vehicles
chains like any other. Flags a compressed move would raise: CAP (a line's own most-a-day) and GATE (a gate's check-in
capacity, from the page's gates_week) are said beside the move; road limits are not re-checked (the words say so).

Money (Q4): lorry-days saved × a DAY-HIRE rate per lorry type typed on Config → Costing · fuel (`day_hire`, blank by
default, never seeded — no public UK rate exists; labelled an estimate). Blank = lorry-days only.

Words (Q8): "Lorry plan", "chained", "free", "room for N more trips", "lorry-days saved", "an estimate". Never
"utilisation", "fill rate", "compliant" (NOT_MODELLED_WORDS say what the figure leaves out) or "movements".
Scope (Q10): the page this is built from is already the caller's (a team its lines only); the sheet says whose it is.
Pure over the page it is given, plus the tenant's locations, routes and gates for the sheets. Wayscope sends nothing.

PR 2 (9 Nov 2026, v2.1 task 2.1-9b, mockup card 9 + Q14; John: "Yes, build it"): A PLANNER'S OWN ARRANGEMENT. A trip
block can be dragged to another lorry of the same yard (chained and compressed) or, in the compressed view, to another
day. move() checks the drop against the same rule (_fits) and refuses in words ("Would pass the 10 h shift by 13 min");
a move that fits is saved per yard and week in the tenanted table `lorry_plan_moves` as the yard's whole arrangement
(each lorry a list of trip references {lk, d}) with a fingerprint of the trips it was made from, and plan() uses it in
place of pack() while that fingerprint still matches (chained: a day at a time; compressed: the yard's week). Once the
loads change the arrangement is simply not used (the words say so); reset() deletes it. Planners and admins only: a
team sees Wayscope's plan of its own lines.
"""
import datetime
import hashlib
import io
import json
import math
import re

import drivers_hours as dh

VIEWS = ("booked", "chained", "compressed")
DEFAULT_VIEW = "chained"
#: the panel's and the sheet's one-sentence rule
# 25 Nov 2026 (the Look-ahead rethink, card 4): "load point", not "yard", in every sentence a person reads
RULE_WORDS = ("Each lorry's day: its trips as routed, the break the UK drivers' hours rules require, driving at most "
              "9 h, inside the shift. Chained only for lorries of one type leaving one load point.")
PLANNING_WORDS = ("A planning figure: the loads, their routes and the week's plan do not change; a haulier may fill "
                  "the spare with other work.")
COMPRESS_WORDS = ("A suggestion until Apply: a load moves only within its own line and this week; a pour's mixers stay "
                  "on the pour's day; road limits are not checked again.")
SENDS_NOTHING = "Wayscope sends nothing: download the sheets and hand them to the haulier."
#: Q2: never chained across yards or lorry types
ONE_YARD_WORDS = "One load point and one kind of lorry a lorry-day."
#: PR 2 (card 9): the panel's words when a saved arrangement is in use, and the refusals
ARRANGED_WORDS = ("Your arrangement, kept for this week until its loads change; Reset puts Wayscope's plan back. "
                  "A dropped trip is checked against the same rule first.")
CHANGED_WORDS = "The plan has changed since the page was read: reload and try again."
SAME_DAY_WORDS = "In Chained by yard a trip stays on its day: use Week compressed to move it to another day."
EPS = 1e-6
TABLE = "lorry_plan_moves"


class PlanError(Exception):
    pass


# ----------------------------------------------------------------------------------------------- small helpers
def _f(v, default=0.0):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return default
    return x if x == x else default


def _trips(d):
    return int(_f((d.get("derived") or {}).get("trips")))


def _booked(d):
    return int(_f((d.get("derived") or {}).get("vehicles")))


def line_key(l):
    return f"{l.get('route_id')}|{l.get('month_index')}|{l.get('discipline') or ''}|{l.get('section_id') or ''}"


def _weekdays(cw):
    try:
        a = datetime.date.fromisoformat(cw["from"])
    except (KeyError, TypeError, ValueError):
        return []
    return [(a + datetime.timedelta(days=i)).isoformat() for i in range(5)]


def _hm(m):
    m = int(round(m))
    return f"{m // 60:02d}:{m % 60:02d}"


def _minutes_of(hhmm):
    m = re.match(r"^\s*(\d{1,2}):(\d{2})\s*$", str(hhmm or ""))
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2))
    return h * 60 + mi if 0 <= h < 24 and 0 <= mi < 60 else None


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", str(s or "").lower()).strip("-") or "yard"


def short_name(n):
    return str(n or "").replace(" (fictional)", "")


# ----------------------------------------------------------------------------------------------- day-hire rate
def day_hire_rates(factors):
    """{vehicle type: rate} from Config's `day_hire` block (typed, never seeded). Only positive numbers count."""
    out = {}
    for k, v in (((factors or {}).get("day_hire") or {}).items()):
        if str(k).startswith("_"):
            continue
        x = _f(v, None)
        if x is not None and x > 0:
            out[k] = x
    return out


def day_hire_problem(v, vehicles):
    """None, or the sentence for Config → Costing when `day_hire` is not an object of vehicle type → positive number."""
    if v is None:
        return None
    if not isinstance(v, dict):
        return "Day hire must be an object of vehicle type → a rate a day"
    for k, x in v.items():
        if str(k).startswith("_"):
            continue
        if isinstance(vehicles, dict) and k not in vehicles:
            return f"Day hire names vehicle '{k}', which does not exist"
        if x is None or x == "":
            continue
        if isinstance(x, bool) or not isinstance(x, (int, float)) or x <= 0:
            return f"Day hire for '{k}' must be a positive number (a rate a day), or left blank"
    return None


# ----------------------------------------------------------------------------------------------- the chaining
def _fits(drive, work, add_drive, add_other, shift_min):
    dr, wk = drive + add_drive, work + add_drive + add_other
    if dr > dh.DRIVING_MAX_MIN + EPS:
        return False
    return wk + dh.break_minutes(dr, wk) <= shift_min + EPS


def pack(trips, shift_min):
    """First fit, longest cycle first: trips ({drive, other, cyc, …}) into lorries [{trips, drive, work}]."""
    lorries = []
    for t in sorted(trips, key=lambda x: (-_f(x["cyc"]), str(x.get("route_id")))):
        for L in lorries:
            if _fits(L["drive"], L["work"], _f(t["drive"]), _f(t["other"]), shift_min):
                L["trips"].append(t)
                L["drive"] += _f(t["drive"])
                L["work"] += _f(t["drive"]) + _f(t["other"])
                break
        else:
            lorries.append({"trips": [t], "drive": _f(t["drive"]), "work": _f(t["drive"]) + _f(t["other"])})
    return lorries


def _lorry_rows(lorries, shift_min, start_min):
    """Each packed lorry as the panel's row: trips in the driver's order (same destination together), the break
    placed BEFORE the trip that would pass 4½ h of driving or 6 h of work (drivers_hours' own limits; 10 Nov 2026, F7:
    it used to fall after the trip that had passed them), times from `start_min`, free minutes and the room. One round
    trip that alone passes a limit cannot have the break before it: it falls after that trip, "about here" (Q1). Only
    the order and the times move: the lorries, their trips, start, end, free time and room are the same."""
    rows = []
    for i, L in enumerate(lorries, 1):
        trips = sorted(L["trips"], key=lambda t: (str(t.get("dest_name")), str(t.get("route_id"))))
        br = dh.break_minutes(L["drive"], L["work"])
        t0, dr, wk, placed, blocks = start_min, 0.0, 0.0, False, []
        for t in trips:
            n_dr, n_wk = dr + _f(t["drive"]), wk + _f(t["drive"]) + _f(t["other"])
            if not placed and br and blocks and (n_dr > dh.DRIVING_BEFORE_BREAK_MIN + EPS or n_wk > dh.WORK_SHORT_BREAK_AFTER_MIN + EPS):
                blocks.append({"kind": "break", "start": _hm(t0), "minutes": br})
                t0 += br
                placed = True
            blocks.append({"kind": "trip", "route_id": t["route_id"], "dest_id": t.get("dest_id"),
                           "dest_name": t.get("dest_name"), "line_key": t["line_key"], "start": _hm(t0),
                           "minutes": round(_f(t["cyc"]), 1), "qty": t.get("qty"), "unit": t.get("unit"),
                           "material": t.get("material"),
                           # PR 2: the day the trip is booked on and its own driving / other minutes, so a drop can
                           # be checked on the page before the server's answer (the same rule, drivers_hours)
                           "day": t.get("day"), "drive": round(_f(t["drive"]), 1), "other": round(_f(t["other"]), 1)})
            t0 += _f(t["cyc"])
            dr += _f(t["drive"])
            wk += _f(t["drive"]) + _f(t["other"])
        if br and not placed:
            blocks.append({"kind": "break", "start": _hm(t0), "minutes": br})
            t0 += br
        free = max(0.0, shift_min - L["work"] - br)
        shortest = min([_f(t["cyc"]) for t in trips] or [0.0])
        room = int(free // shortest) if shortest > 0 else 0
        places = []
        for t in trips:
            if t.get("dest_name") not in places:
                places.append(t.get("dest_name"))
        rows.append({"n": i, "trips": len(trips), "places": places, "blocks": blocks, "start": _hm(start_min),
                     "end": _hm(t0), "driving_minutes": round(L["drive"], 1), "work_minutes": round(L["work"], 1),
                     "break_minutes": br, "free_minutes": int(round(free)), "room_for": room,
                     "used_pct": int(round(100.0 * (L["work"] + br) / shift_min)) if shift_min > 0 else 0,
                     "free_words": free_words(free, room)})
    return rows


def free_words(free_min, room):
    free_min = int(round(free_min))
    if free_min < 15:
        return "Full day"
    w = f"{free_min // 60} h {free_min % 60:02d} free" if free_min >= 60 else f"{free_min} min free"
    if room > 0:
        w += f" · room for {room} more trip{'' if room == 1 else 's'}"
    return w


# ----------------------------------------------------------------------------------------------- the gate-hours rule
# 2 Dec 2026 (T23 · 3, "the hold", plan C; mockup notes/lorry-plan-gate-hours-mockup-1128, John: "Yes, as recommended"
# to G1-G7, order "start the gate-hours hold"). THE RULE, the mockup's own (how/sim.py, "THE MOCKUP RULE"), built here
# once and read by the plan, the moves, the sheets and the spreadsheet; never worked out a second way:
#   * a lorry's trips are laid in time order, longest round trip first (pack()'s order); a trip leaves at the lorry's
#     clock unless its gate time (gate_time.gate_at) would fall when the gate is shut or in a no-delivery time
#     (gate_time.word_at): then it leaves at the first minute whose gate time the gate takes. The minutes between are a
#     WAIT, before loading, at the yard: counted in the lorry's day, never the driver's break (G3);
#   * a lorry's day starts when its first trip leaves (never before the yard's own gate opens), so its first load reaches
#     its gate as the gate opens (G2: it bends 8 Nov's "all of a yard's lorries leave at its gate's opening");
#   * a trip goes on the first lorry it fits: driving at most 9 h, the work, the waits and the break inside the shift
#     from the lorry's own start, and a gate time the gate takes before it shuts; else a new lorry. A trip with no minute
#     its gate takes that day (a closed day) is laid as before on a lorry of its own and keeps Q7's warning (G6);
#   * the break is drivers_hours' own, placed before the trip that would pass 4½ h of driving or 6 h of work (10 Nov, F7);
#     where a longer break falls due later in the day the break is placed once at its full length where it falls, if the
#     day still holds (else the rest at the day's end, as the mockup drew it);
#   * a lorry's loads run in the order the gates allow (G4: it bends F7's "same destination together"), and "room for
#     n more" adds the lorry's shortest trip by the same rule. Move trips and Week compressed follow it (G5).
WAIT_SHOWN_MIN = 5                   # a wait under five minutes is a gap on the bar, not a row (the mockup's own cut)
_PLACED = ("leave", "at", "wait", "brk", "why")


def _order(t):
    """pack()'s order: longest round trip first, then the route."""
    return (-_f(t.get("cyc")), str(t.get("route_id")))


class GateClock:
    """One yard's day under the gate rule: the gate reads, the lorry type, the day and its weekday, the earliest a
    lorry may leave (the yard's own gate opening) and the shift. With no stored line a trip has no gate time and leaves
    at once (nothing is guessed), so a bare page packs by the drivers' hours alone."""

    def __init__(self, reads, profile, day, yard_open, shift_min):
        self.reads, self.profile, self.day = reads, profile, day
        self.yard_open, self.shift_min = float(yard_open), float(shift_min)
        try:
            self.wd = datetime.date.fromisoformat(day).weekday()
        except (TypeError, ValueError):
            self.wd = None
        cache = getattr(reads, "_gate_cache", None) if reads is not None else None
        if reads is not None and cache is None:
            cache = {}
            try:
                reads._gate_cache = cache
            except AttributeError:
                cache = {}
        self._cache = cache if cache is not None else {}

    def at(self, route_id, leave):
        """The gate time of a trip leaving at minute `leave`, or None (no stored line)."""
        if self.reads is None or leave is None:
            return None
        k = (route_id, self.profile, self.day, int(round(leave)))
        if k not in self._cache:
            import gate_time
            self._cache[k] = gate_time.gate_at(self.reads, route_id, self.profile, self.day, int(round(leave)))
        return self._cache[k]

    def word(self, route_id, at):
        if at is None or self.reads is None:
            return None
        g = self.reads.gate(route_id)
        k = ("w", (g or {}).get("id"), route_id if g is None else None, self.wd, int(round(at)))
        if k not in self._cache:                   # gate_time.word_at, once a gate, weekday and minute
            import gate_time
            self._cache[k] = gate_time.word_at(at, g, self.reads.factors, self.wd)
        return self._cache[k]

    def first_ok(self, route_id, leave):
        """(leave, gate time): the first leaving minute at or after `leave` whose gate time the gate takes; (None, None)
        when the gate takes no minute of the day after it."""
        m = int(math.ceil(leave - EPS))
        while m < 1440:
            t = self.at(route_id, m)
            if t is None:
                return m, None
            if t >= 1440:
                return None, None
            if self.word(route_id, t) is None:
                return m, t
            m += 1
        return None, None


def _new_lorry(clk):
    return {"trips": [], "start": None, "clock": clk.yard_open, "drive": 0.0, "work": 0.0, "wait": 0.0, "brk": 0.0,
            "forced": 0}


def _add(clk, L, t, force=False, brk_len=None, check_shift=True):
    """Trip `t` laid at the end of lorry `L` (None = a new lorry) by the rule: the new lorry state, or None when it does
    not fit. `force` lays it anyway (a planner's arrangement saved before the rule, a closed day): at the clock, no wait,
    Q7's warning says the rest. `brk_len` places the break at that length (the day's full break, once)."""
    L = L or _new_lorry(clk)
    d, o, cyc = _f(t.get("drive")), _f(t.get("other")), _f(t.get("cyc"))
    n_dr, n_wk = L["drive"] + d, L["work"] + d + o
    if not force and n_dr > dh.DRIVING_MAX_MIN + EPS:
        return None
    brk = 0.0
    clock = math.ceil(L["clock"] - EPS)
    if not L["brk"] and L["trips"] and (n_dr > dh.DRIVING_BEFORE_BREAK_MIN + EPS or n_wk > dh.WORK_SHORT_BREAK_AFTER_MIN + EPS):
        brk = dh.break_minutes(n_dr, n_wk)          # before the trip that would pass the limit (F7)
        if brk_len:
            brk = max(brk, float(brk_len))
    leave0 = clock + brk
    leave, at = clk.first_ok(t.get("route_id"), leave0)
    if leave is None:
        if not force:
            return None
        leave, at = leave0, clk.at(t.get("route_id"), leave0)
    wait = (leave - leave0) if L["trips"] else 0.0  # a lorry's first trip: its day starts later, no wait
    why = clk.word(t.get("route_id"), clk.at(t.get("route_id"), leave0)) if wait > EPS else None
    start = L["start"] if L["start"] is not None else leave
    need = dh.break_minutes(n_dr, n_wk)
    extra = max(0.0, need - (L["brk"] or brk))     # a longer break than the one placed: at the day's end
    end = leave + cyc
    if not force and check_shift and end + extra - start > clk.shift_min + EPS:
        return None
    base = {k: v for k, v in t.items() if k not in _PLACED}
    return {"trips": L["trips"] + [dict(base, leave=leave, at=at, wait=wait, brk=brk, why=why)], "start": start,
            "clock": end, "drive": n_dr, "work": n_wk, "wait": L["wait"] + wait, "brk": (L["brk"] or brk),
            "forced": L.get("forced", 0) + (1 if force else 0)}


def _time(clk, trips, strict=True, brk_len=None):
    """A lorry's trips timed by the rule in the order the gates allow (longest round trip first). strict: None when one
    does not fit; else a trip that does not fit is laid anyway (`force`) and the lorry counts it in `forced`."""
    L = None
    for t in sorted(trips, key=_order):
        S = _add(clk, L, t, brk_len=brk_len)
        if S is None:
            if strict:
                return None
            S = _add(clk, L, t, force=True, brk_len=brk_len)
        L = S
    return L


def _room(clk, L):
    """"Room for n more": the lorry's shortest trip added again by the same rule (the mockup's count, at most 12)."""
    if not L or not L["trips"]:
        return 0
    short = {k: v for k, v in min(L["trips"], key=lambda x: _f(x.get("cyc"))).items() if k not in _PLACED}
    k, S = 0, L
    while k < 12:
        S2 = _add(clk, S, short)
        if S2 is None:
            break
        S, k = S2, k + 1
    return k


def _finish(clk, L):
    """The day's break placed once at its full length where it falls, if the day still holds; the end, the free
    minutes and the room."""
    need = dh.break_minutes(L["drive"], L["work"])
    if L["brk"] and need > L["brk"] + EPS and not L.get("forced"):
        S = _time(clk, L["trips"], strict=True, brk_len=need)
        if S is not None and S["brk"] >= need - EPS:
            L = S
    L["break"] = max(need, L["brk"])
    L["tail"] = max(0.0, need - L["brk"])           # the rest of a longer break, at the day's end (it did not fit once)
    L["end"] = L["clock"] + L["tail"]
    L["room"] = 0 if L.get("forced") else _room(clk, L)
    return L


def pack_gates(trips, clk):
    """First fit, longest round trip first, by the gate rule: the lorries, each timed (see the section's head)."""
    lorries = []
    for t in sorted(trips, key=_order):
        for i, L in enumerate(lorries):
            S = _add(clk, L, t)
            if S is not None:
                lorries[i] = S
                break
        else:
            S = _add(clk, None, t)
            if S is None:                               # no minute its gate takes that day: laid as before (G6)
                S = _add(clk, None, t, force=True)
            lorries.append(S)
    return [_finish(clk, L) for L in lorries]


def wait_words(minutes, until, why):
    """The wait's row on the sheet (card 3): "Wait before loading, 48 min. No deliveries until 09:00." """
    m = int(round(_f(minutes)))
    import gate_time
    if why == gate_time.NO_DELIVERIES:
        return f"Wait before loading, {m} min. No deliveries until {until}."
    return f"Wait before loading, {m} min. The gate opens at {until}."


def _gate_rows(lorries, clk):
    """Each timed lorry as the panel's row: its trips in the order the gates allow, the break before the trip that
    passes the limit, a wait before loading (WAIT_SHOWN_MIN or more) before the trip it holds; times from the lorry's
    own start. The same keys as _lorry_rows, and `wait_minutes`."""
    rows = []
    shift_min = clk.shift_min
    for i, L in enumerate(lorries, 1):
        blocks = []
        for p in L["trips"]:
            lv = p["leave"]
            if p["brk"]:
                blocks.append({"kind": "break", "start": _hm(lv - p["wait"] - p["brk"]), "minutes": p["brk"]})
            if p["wait"] >= WAIT_SHOWN_MIN - EPS:
                until = _hm(p["at"]) if p.get("at") is not None else _hm(lv)
                blocks.append({"kind": "wait", "start": _hm(lv - p["wait"]), "minutes": int(round(p["wait"])),
                               "until": until, "why": p.get("why"), "text": wait_words(p["wait"], until, p.get("why"))})
            blocks.append({"kind": "trip", "route_id": p["route_id"], "dest_id": p.get("dest_id"),
                           "dest_name": p.get("dest_name"), "line_key": p["line_key"], "start": _hm(lv),
                           "minutes": round(_f(p["cyc"]), 1), "qty": p.get("qty"), "unit": p.get("unit"),
                           "material": p.get("material"), "day": p.get("day"),
                           "drive": round(_f(p["drive"]), 1), "other": round(_f(p["other"]), 1)})
        if L.get("tail"):
            blocks.append({"kind": "break", "start": _hm(L["clock"]), "minutes": L["tail"]})
        span = L["end"] - L["start"]
        free = max(0.0, shift_min - span)
        places = []
        for p in L["trips"]:
            if p.get("dest_name") not in places:
                places.append(p.get("dest_name"))
        rows.append({"n": i, "trips": len(L["trips"]), "places": places, "blocks": blocks, "start": _hm(L["start"]),
                     "end": _hm(L["end"]), "driving_minutes": round(L["drive"], 1), "work_minutes": round(L["work"], 1),
                     "break_minutes": L["break"], "wait_minutes": int(round(L["wait"])), "free_minutes": int(round(free)),
                     "room_for": L["room"], "used_pct": int(round(100.0 * span / shift_min)) if shift_min > 0 else 0,
                     "free_words": free_words(free, L["room"])})
    return rows


def _gate_refusal(clk, trips, t):
    """Why `t` does not go on a lorry already holding `trips`, in the page's words ("would pass the 10 h shift by 14
    min", the waits counted); "" when it fits."""
    if _time(clk, list(trips) + [t], strict=True) is not None:
        return ""
    L = None
    for x in sorted(list(trips) + [t], key=_order):
        S = _add(clk, L, x, check_shift=False)
        if S is None:
            S = _add(clk, L, x, force=True)
            if S["drive"] <= dh.DRIVING_MAX_MIN + EPS:
                return "its gate takes no load that late in the day"
        L = S
    if L["drive"] > dh.DRIVING_MAX_MIN + EPS:
        return f"would pass 9 h of driving by {int(round(L['drive'] - dh.DRIVING_MAX_MIN))} min"
    need = dh.break_minutes(L["drive"], L["work"])
    over = L["clock"] + max(0.0, need - L["brk"]) - L["start"] - clk.shift_min
    return f"would pass the {clk.shift_min / 60.0:g} h shift by {max(1, int(round(over)))} min"


# ----------------------------------------------------------------------------------------------- the plan
def _yard_start(oid, origin_gate_id, locs, gbl, factors):
    """Minutes after midnight the yard's lorries leave: its exit gate's opening time, else the default gate hours."""
    try:
        import route_sheet
        import gate_hours
        g = route_sheet._gate_words(locs.get(oid) or {}, "exit", origin_gate_id, gbl.get(oid), factors)
        hrs = g.get("hours")
        if hrs and "–" in hrs:
            m = _minutes_of(hrs.split("–")[0])
            if m is not None:
                return m, g.get("name")
        return _minutes_of(gate_hours.default_hours(factors)["from"]) or 8 * 60, g.get("name")
    except Exception:                                            # noqa: BLE001 — no network tables (a bare page)
        return 8 * 60, None


def _pour_line_days(page):
    """{(line_key, day)} of a planned pour: those mixers are the pour's, not chained (Q6)."""
    out = set()
    for p in page.get("pours") or []:
        if p.get("pour_date"):
            out.add((line_key(p), p["pour_date"]))
    return out


def _collect(page, factors):
    """The week's trips by yard: {(origin_id, vehicle_type): {"name", "vehicle", "days": {d: [trip…]}, "booked": {d: n},
    "kept": {d: n (a pour's mixers, booked as is)}, lines: {line_key: {...}}}} and the lines' own figures."""
    lines = (page.get("commit") or {}).get("lines") or []
    pours = _pour_line_days(page)
    yards, line_info = {}, {}
    for l in lines:
        c = l.get("context") or {}
        if not c.get("baked"):
            continue                                             # no route: one lorry a trip stays the grid's "—"
        cyc_day = int(_f(c.get("cycles_per_vehicle_day")))
        lk = line_key(l)
        oid, vt = c.get("origin_id") or c.get("origin_name") or "?", c.get("vehicle_type") or "?"
        y = yards.setdefault((oid, vt), {"origin_id": c.get("origin_id"), "name": c.get("origin_name") or oid,
                                         "vehicle": vt, "vehicle_short": c.get("vehicle_short") or vt,
                                         "origin_gate_id": None, "days": {}, "booked": {}, "kept": {}, "lines": {}})
        li = line_info.setdefault(lk, {"line_key": lk, "route_id": l.get("route_id"), "month_index": l.get("month_index"),
                                       "discipline": l.get("discipline") or "", "section_id": l.get("section_id") or "",
                                       "unit": l.get("unit") or c.get("unit") or "t", "dest_id": c.get("dest_id"),
                                       "dest_name": c.get("dest_name"), "material": c.get("material_type"),
                                       "yard": (oid, vt), "status": (l.get("week") or {}).get("status"),
                                       "max_per_day": c.get("max_vehicles_per_day"), "cyc_day": cyc_day,
                                       "days": {}, "week_qty": 0.0, "week_trips": 0})
        y["lines"][lk] = li
        for d in l.get("days") or []:
            dd = d.get("day_date")
            if not dd:
                continue
            n, bk, q = _trips(d), _booked(d), _f(d.get("planned_qty"))
            li["days"][dd] = {"trips": n, "booked": bk, "qty": q}
            li["week_qty"] += q
            li["week_trips"] += n
            if n <= 0:
                continue
            y["booked"][dd] = y["booked"].get(dd, 0) + bk
            if (lk, dd) in pours or cyc_day <= 0:
                # a pour's mixers (Q6) and a route whose round trip does not fit a driver's day: kept as booked
                y["kept"][dd] = y["kept"].get(dd, 0) + bk
                continue
            per = q / n if n else 0.0
            trip = {"route_id": l.get("route_id"), "line_key": lk, "dest_id": c.get("dest_id"), "dest_name": c.get("dest_name"),
                    "drive": _f(c.get("drive_min")), "other": _f(c.get("other_work_min")), "cyc": _f(c.get("cycle_min")),
                    "qty": round(per, 2), "unit": li["unit"], "material": c.get("material_type"), "day": dd}
            if trip["cyc"] <= 0:
                trip["cyc"] = trip["drive"] + trip["other"]
            y["days"].setdefault(dd, []).extend([dict(trip) for _ in range(n)])
    return yards, line_info


def _yard_block(y, lorries, shift_min, start_min, gate_name, day, key=None, arranged=None, clk=None):
    # 2 Dec 2026 (T23 · 3): with a GateClock the lorries are timed by the gate rule (each its own start, waits)
    rows = _gate_rows(lorries, clk) if clk is not None else _lorry_rows(lorries, shift_min, start_min)
    loads = sum(r["trips"] for r in rows)
    return {"origin_id": y["origin_id"], "yard_id": (key or (y["origin_id"], y["vehicle"]))[0],
            "name": y["name"], "vehicle": y["vehicle"], "vehicle_short": y["vehicle_short"],
            "gate": gate_name, "day": day, "loads": loads, "booked": y["booked"].get(day, 0),
            "kept": y["kept"].get(day, 0), "lorries": rows, "count": len(rows) + y["kept"].get(day, 0),
            "places": sorted({p for r in rows for p in r["places"] if p}),
            # PR 2: True when this day's lorries are a planner's saved arrangement, not pack()'s
            "arranged": bool(arranged), "moved_by": (arranged or {}).get("moved_by"),
            "moved_at": (arranged or {}).get("moved_at")}


# ----------------------------------------------------------------------------------------------- the arrangement (PR 2)
def pool_fp(trips):
    """A fingerprint of a set of trips: how many of each (line, booked day). The saved arrangement is used only while
    the trips it was made from are exactly these — a typed cell, an Apply or a re-route changes it and the arrangement
    quietly gives way to Wayscope's plan (the words on the panel say so)."""
    counts = {}
    for t in trips:
        k = f"{t['line_key']}|{t.get('day')}"
        counts[k] = counts.get(k, 0) + 1
    raw = "\n".join(f"{k}={counts[k]}" for k in sorted(counts))
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:20]


def _row_id(week_from, view, key):
    return f"{week_from}|{view}|{key[0]}|{key[1]}"


def _saved_rows(week_from):
    """{(view, yard_id, vehicle): {pool_fp, days: {d: {fp, lorries: [[{lk, d}…]…]}}, moved_by, moved_at}} for the week."""
    if not week_from:
        return {}
    try:
        import db
        rows = db.query(f"SELECT view, origin_id, vehicle, pool_fp, lorries_json, moved_by, moved_at FROM {TABLE} "
                        "WHERE tenant_id = ? AND week_from = ?", (db.current_tenant(), week_from))
    except Exception:                                            # noqa: BLE001 — a bare page with no tables
        return {}
    out = {}
    for r in rows:
        try:
            days = json.loads(r.get("lorries_json") or "{}")
        except ValueError:
            continue
        out[(r["view"], r["origin_id"], r["vehicle"])] = {"pool_fp": r.get("pool_fp"), "days": days,
                                                            "moved_by": r.get("moved_by"), "moved_at": r.get("moved_at")}
    return out


def _rebuild(trips, refs_by_lorry):
    """The lorries [[{lk, d}…]…] rebuilt from `trips`: None unless every reference finds a trip and every trip is placed."""
    buckets = {}
    for t in trips:
        buckets.setdefault((t["line_key"], t.get("day")), []).append(t)
    lorries = []
    for refs in refs_by_lorry or []:
        L = {"trips": [], "drive": 0.0, "work": 0.0}
        for ref in refs or []:
            b = buckets.get((ref.get("lk"), ref.get("d")))
            if not b:
                return None
            t = b.pop()
            L["trips"].append(t)
            L["drive"] += _f(t["drive"])
            L["work"] += _f(t["drive"]) + _f(t["other"])
        if L["trips"]:
            lorries.append(L)
    if any(buckets.values()):
        return None
    return lorries


def _yard_lorries(y, view, shift_min, days_, saved=None, clock_for=None):
    """
    {day: [lorry…]} for one yard in one view, and which days are the saved arrangement's.
    Chained packs each day on its own; a saved day is used in place of pack() while its own fingerprint matches.
    Compressed packs the week's pool and lays the lorries over the weekdays round-robin, busiest first; the saved
    arrangement is used while the week's fingerprint matches. Returns (per_day, {day: True} of the days arranged).
    2 Dec 2026 (T23 · 3): with `clock_for` (day -> GateClock) every lorry is packed and timed by the gate rule
    (pack_gates); Week compressed packs the pool on the week's first day, as the mockup did, then times each lorry
    again on the day it is laid (kept as packed if that day does not hold it); a planner's arrangement is timed by
    the same rule, a trip that no longer fits laid anyway with Q7's warning (G6).
    """
    if clock_for is not None:
        return _yard_lorries_gates(y, view, days_, saved, clock_for)
    per_day, arranged = {d: [] for d in days_}, {}
    if view == "compressed":
        pool = [t for d in days_ for t in (y["days"].get(d) or [])]
        if saved and saved.get("pool_fp") == pool_fp(pool) and set((saved.get("days") or {}).keys()) <= set(days_):
            refs = {d: (saved["days"].get(d) or {}).get("lorries") or [] for d in days_}
            flat = [L for d in days_ for L in refs[d]]
            built = _rebuild(pool, flat)
            if built is not None:
                # _rebuild leaves an empty lorry out, so walk the two lists together by the non-empty ones
                j = 0
                for d in days_:
                    for lorry_refs in refs[d]:
                        if lorry_refs:
                            per_day[d].append(built[j])
                            j += 1
                for d in days_:
                    if per_day[d]:
                        arranged[d] = True
                return per_day, arranged
        packed = sorted(pack(pool, shift_min), key=lambda L: -L["work"]) if pool else []
        for i, L in enumerate(packed):
            per_day[days_[i % len(days_)]].append(L)
        return per_day, arranged
    for d in days_:
        trips = y["days"].get(d) or []
        sd = ((saved or {}).get("days") or {}).get(d)
        if trips and sd and sd.get("fp") == pool_fp(trips):
            built = _rebuild(trips, sd.get("lorries") or [])
            if built is not None:
                per_day[d] = built
                arranged[d] = True
                continue
        per_day[d] = pack(trips, shift_min) if trips else []
    return per_day, arranged


def _yard_lorries_gates(y, view, days_, saved, clock_for):
    per_day, arranged = {d: [] for d in days_}, {}

    def timed(d, lorries):
        clk = clock_for(d)
        return [_finish(clk, _time(clk, L["trips"], strict=False)) for L in lorries if L["trips"]]
    if view == "compressed":
        pool = [t for d in days_ for t in (y["days"].get(d) or [])]
        if saved and saved.get("pool_fp") == pool_fp(pool) and set((saved.get("days") or {}).keys()) <= set(days_):
            refs = {d: (saved["days"].get(d) or {}).get("lorries") or [] for d in days_}
            built = _rebuild(pool, [L for d in days_ for L in refs[d]])
            if built is not None:
                j = 0
                for d in days_:
                    got = []
                    for lorry_refs in refs[d]:
                        if lorry_refs:
                            got.append(built[j])
                            j += 1
                    per_day[d] = timed(d, got)
                    if per_day[d]:
                        arranged[d] = True
                return per_day, arranged
        packed = sorted(pack_gates(pool, clock_for(days_[0])), key=lambda L: -L["work"]) if pool and days_ else []
        for i, L in enumerate(packed):
            d = days_[i % len(days_)]
            clk = clock_for(d)
            S = _time(clk, L["trips"], strict=True) if d != days_[0] else None
            per_day[d].append(_finish(clk, S) if S is not None else L)
        return per_day, arranged
    for d in days_:
        trips = y["days"].get(d) or []
        sd = ((saved or {}).get("days") or {}).get(d)
        if trips and sd and sd.get("fp") == pool_fp(trips):
            built = _rebuild(trips, sd.get("lorries") or [])
            if built is not None:
                per_day[d] = timed(d, built)
                arranged[d] = True
                continue
        per_day[d] = pack_gates(trips, clock_for(d)) if trips else []
    return per_day, arranged


def _takes(per_day, y, view, days_, clock_for):
    """G5: each lorry's answer to a dropped trip of each of the yard's lines, written on its row (`takes`: line key ->
    "" when it fits, else the reason in the page's words): the page does not hold the roads' stored minutes, so the plan's
    read carries the answers. Chained: the lines with trips that day; compressed: the yard's week."""
    tmpl = {}
    for d in days_:
        for t in y["days"].get(d) or []:
            tmpl.setdefault(t["line_key"], {}).setdefault(d, t)
    out = {}
    for d in days_:
        clk = clock_for(d)
        rows = []
        for L in per_day.get(d) or []:
            ans = {}
            for lk, by_day in tmpl.items():
                if view == "chained" and d not in by_day:
                    continue
                t = by_day.get(d) or next(iter(by_day.values()))
                ans[lk] = _gate_refusal(clk, L["trips"], t)
            rows.append(ans)
        out[d] = rows
    return out


def _refs(per_day, days_, view, y, only=None):
    """The arrangement as saved: {day: {fp (chained), lorries: [[{lk, d}…]…]}}. In the chained view only the days a
    planner has touched are saved (`only`), so the other days stay Wayscope's plan and carry no badge; the compressed
    view is the yard's whole week."""
    out = {}
    for d in days_:
        if only is not None and d not in only:
            continue
        entry = {"lorries": [[{"lk": t["line_key"], "d": t.get("day")} for t in L["trips"]] for L in per_day.get(d) or []]}
        if view == "chained":
            entry["fp"] = pool_fp(y["days"].get(d) or [])
        out[d] = entry
    return out


def _refusal(L, t, shift_min):
    dr = L["drive"] + _f(t["drive"])
    wk = L["work"] + _f(t["drive"]) + _f(t["other"])
    if dr > dh.DRIVING_MAX_MIN + EPS:
        return f"Would pass 9 h of driving by {int(round(dr - dh.DRIVING_MAX_MIN))} min."
    over = wk + dh.break_minutes(dr, wk) - shift_min
    return f"Would pass the {shift_min / 60.0:g} h shift by {int(round(over))} min."


def move(page, body, by=None, now=None, factors=None):
    """
    PR 2 (card 9): one trip of one lorry to another lorry of the same yard (`to_lorry` 1-based), or to another day in
    the compressed view (`to_lorry` 0 = the first lorry of that day that takes it, else a new one). Checked against the
    rule first; a drop that does not fit raises PlanError with the reason. A move that fits saves the yard's whole
    arrangement for the week (replacing the last) and returns where the trip landed.
    body: {view, yard_id, vehicle, line_key, from_day, from_lorry, to_day, to_lorry}.
    """
    import conversions
    factors = factors or conversions.load_factors()
    view = (body or {}).get("view")
    if view not in ("chained", "compressed"):
        raise PlanError("Moves are for the chained or compressed view.")
    cw = page.get("commit_week") or {}
    days_ = _weekdays(cw)
    week_from = cw.get("from")
    shift_h, _capped = dh.shift_hours(factors)
    shift_min = shift_h * 60.0
    yards, _line_info = _collect(page, factors)
    key = (body.get("yard_id"), body.get("vehicle"))
    y = yards.get(key)
    if y is None:
        raise PlanError("That load point is not in this week's plan.")
    fd, td = body.get("from_day"), body.get("to_day")
    if fd not in days_ or td not in days_:
        raise PlanError("That day is not in this week.")
    if view == "chained" and td != fd:
        raise PlanError(SAME_DAY_WORDS)
    saved = _saved_rows(week_from)
    # 2 Dec 2026 (T23 · 3, G5): a moved load is timed by the gate rule, as the plan's read times it
    clock_for = _clocks_for(y, shift_min, factors)
    per_day, _arr = _yard_lorries(y, view, shift_min, days_, saved.get((view,) + key), clock_for)
    try:
        src = per_day[fd][int(body.get("from_lorry")) - 1] if int(body.get("from_lorry")) >= 1 else None
    except (TypeError, ValueError, IndexError):
        src = None
    if src is None:
        raise PlanError(CHANGED_WORDS)
    lk = body.get("line_key")
    t = next((x for x in src["trips"] if x["line_key"] == lk), None)
    if t is None:
        raise PlanError(CHANGED_WORDS)
    try:
        to_l = int(body.get("to_lorry") or 0)
    except (TypeError, ValueError):
        to_l = 0
    if to_l > 0:
        if to_l > len(per_day[td]):
            raise PlanError(CHANGED_WORDS)
        tgt = per_day[td][to_l - 1]
        if tgt is src:
            raise PlanError("The trip is already on that lorry.")
        why = _gate_refusal(clock_for(td), tgt["trips"], t)
        if why:
            raise PlanError(why[0].upper() + why[1:] + ".")
    else:
        tgt = next((L for L in per_day[td] if L is not src and not _gate_refusal(clock_for(td), L["trips"], t)), None)
        if tgt is None:
            why = _gate_refusal(clock_for(td), [], t)
            if why:
                raise PlanError(why[0].upper() + why[1:] + ".")
            tgt = {"trips": [], "drive": 0.0, "work": 0.0}
            per_day[td].append(tgt)
    src["trips"].remove(t)
    src["drive"] -= _f(t["drive"])
    src["work"] -= _f(t["drive"]) + _f(t["other"])
    if not src["trips"]:
        per_day[fd].remove(src)
    tgt["trips"].append(t)
    tgt["drive"] += _f(t["drive"])
    tgt["work"] += _f(t["drive"]) + _f(t["other"])
    _save(week_from, view, key, y, per_day, days_, by, now, only=(set(_arr) | {fd, td}) if view == "chained" else None)
    return {"ok": True, "view": view, "day": td, "lorry": per_day[td].index(tgt) + 1,
            "lorries": {d: len(per_day[d]) for d in days_}}


def _clocks_for(y, shift_min, factors):
    """day -> GateClock for one yard, as plan() makes them (the gate reads once)."""
    import gate_time
    try:
        import db
        import gates
        tenant = db.current_tenant()
        locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?", (tenant,))}
        routes = {r["id"]: r for r in db.query("SELECT id, origin_gate_id FROM routes WHERE tenant_id = ?", (tenant,))}
        gbl = gates.gates_by_location(include_inactive=True)
    except Exception:                                            # noqa: BLE001 — a bare page with no tables
        locs, routes, gbl = {}, {}, {}
    og = None
    for li in y["lines"].values():
        og = og or (routes.get(li["route_id"]) or {}).get("origin_gate_id")
    start_min, _g = _yard_start(y["origin_id"], og, locs, gbl, factors)
    reads = gate_time.Reads(locs=locs, gbl=gbl, factors=factors)
    clocks = {}

    def clock_for(d):
        if d not in clocks:
            clocks[d] = GateClock(reads, y["vehicle"], d, start_min, shift_min)
        return clocks[d]
    return clock_for


def _save(week_from, view, key, y, per_day, days_, by, now, only=None):
    import db
    import supplier_orders
    tenant = db.current_tenant()
    pool = [t for d in days_ for t in (y["days"].get(d) or [])]
    rid = _row_id(week_from, view, key)
    db.execute_atomic([
        (f"DELETE FROM {TABLE} WHERE tenant_id = ? AND id = ?", (tenant, rid)),
        (f"INSERT INTO {TABLE} (tenant_id, id, week_from, view, origin_id, vehicle, pool_fp, lorries_json, moved_by, moved_at) "
         "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
         (tenant, rid, week_from, view, key[0], key[1], pool_fp(pool), json.dumps(_refs(per_day, days_, view, y, only), separators=(",", ":")),
          by, (now or supplier_orders._now()).strftime("%Y-%m-%dT%H:%M"))),
    ])


def reset(week_from, view=None):
    """Delete the week's saved arrangements (one view, or both). Returns {"deleted": n}."""
    import db
    tenant = db.current_tenant()
    if not week_from:
        return {"deleted": 0}
    where, params = f"tenant_id = ? AND week_from = ?", [tenant, week_from]
    if view in ("chained", "compressed"):
        where += " AND view = ?"
        params.append(view)
    n = len(db.query(f"SELECT id FROM {TABLE} WHERE {where}", tuple(params)))
    if n:
        db.execute(f"DELETE FROM {TABLE} WHERE {where}", tuple(params))
    return {"deleted": n}


def plan(page, factors=None, acc=None, now=None):
    """
    The three views for the page's commit week:
      {"week": {from, to, bucket}, "days": [Mon..Fri], "view_default", "shift_hours", "team_only", "made_by",
       "booked": {"by_day": {d: n}, "week": n},
       "chained": {"by_day": {d: n}, "week": n, "days": {d: [yard block…]}, "saved_week": n},
       "compressed": {"by_day": {d: n}, "week": n, "days": {d: [yard block…]}, "saved_week": n, "moves": [...],
                      "lines": {line_key: {route_id, days: {d: {qty_from, qty_to, trips_from, trips_to}}}}, "flags": [...]},
       "day_hire": {"rates": {vehicle: £}, "typed": bool, "chained_eur_week", "compressed_eur_week"},
       "words": {...}}
    Figures are read from the page (derived's trips, vehicles and each line's drive / other-work minutes).
    """
    import conversions
    factors = factors or conversions.load_factors()
    cw = page.get("commit_week") or {}
    days_ = _weekdays(cw)
    shift_h, _capped = dh.shift_hours(factors)
    shift_min = shift_h * 60.0
    yards, line_info = _collect(page, factors)
    try:
        import db
        import gates
        tenant = db.current_tenant()
        locs = {l["id"]: l for l in db.query("SELECT * FROM locations WHERE tenant_id = ?", (tenant,))}
        routes = {r["id"]: r for r in db.query("SELECT id, origin_gate_id FROM routes WHERE tenant_id = ?", (tenant,))}
        gbl = gates.gates_by_location(include_inactive=True)
    except Exception:                                            # noqa: BLE001 — a bare page with no tables
        locs, routes, gbl = {}, {}, {}

    booked_by_day = {d: 0 for d in days_}
    chained = {"by_day": {d: 0 for d in days_}, "days": {d: [] for d in days_}}
    compressed = {"by_day": {d: 0 for d in days_}, "days": {d: [] for d in days_}, "moves": [], "lines": {}, "flags": []}
    saved_by_vehicle = {"chained": {}, "compressed": {}}
    saved = _saved_rows(cw.get("from"))                          # PR 2: the planners' own arrangements for the week
    arranged_yards = {"chained": [], "compressed": []}
    # 2 Dec 2026 (T23 · 3): the gate reads once for the whole plan; each yard's lorries packed and timed by the gate rule
    import gate_time
    reads = gate_time.Reads(locs=locs, gbl=gbl, factors=factors)
    for key, y in sorted(yards.items(), key=lambda kv: (-sum(len(v) for v in kv[1]["days"].values()), kv[1]["name"])):
        og = None
        for li in y["lines"].values():
            og = og or (routes.get(li["route_id"]) or {}).get("origin_gate_id")
        start_min, gate_name = _yard_start(y["origin_id"], og, locs, gbl, factors)
        week_booked = 0
        week_chained = 0
        clocks = {}

        def clock_for(d, _y=y, _s=start_min, _c=clocks):
            # the yard's opening is now the EARLIEST a lorry may leave (G2); each lorry's own start is its first trip's
            if d not in _c:
                _c[d] = GateClock(reads, _y["vehicle"], d, _s, shift_min)
            return _c[d]
        # chained: day by day (a saved day in place of pack() while its trips are unchanged)
        per_c, arr_c = _yard_lorries(y, "chained", shift_min, days_, saved.get(("chained",) + key), clock_for)
        takes_c = _takes(per_c, y, "chained", days_, clock_for)
        if arr_c:
            arranged_yards["chained"].append(y["name"])
        for d in days_:
            booked_by_day[d] += y["booked"].get(d, 0)
            week_booked += y["booked"].get(d, 0)
            if not per_c[d] and not y["kept"].get(d):
                continue
            blk = _yard_block(y, per_c[d], shift_min, start_min, gate_name, d, key,
                              saved.get(("chained",) + key) if arr_c.get(d) else None, clk=clock_for(d))
            for r, tk in zip(blk["lorries"], takes_c.get(d) or []):
                r["takes"] = tk
            chained["days"][d].append(blk)
            chained["by_day"][d] += blk["count"]
            week_chained += blk["count"]
        saved_by_vehicle["chained"][y["vehicle"]] = saved_by_vehicle["chained"].get(y["vehicle"], 0) + week_booked - week_chained
        # compressed: the week's trips pooled, packed, then laid over the weekdays round-robin (busiest lorries first);
        # or the saved arrangement of the week while its trips are unchanged
        per_day, arr_x = _yard_lorries(y, "compressed", shift_min, days_, saved.get(("compressed",) + key), clock_for)
        takes_x = _takes(per_day, y, "compressed", days_, clock_for)
        if arr_x:
            arranged_yards["compressed"].append(y["name"])
        week_comp = 0
        for d in days_:
            if not per_day[d] and not y["kept"].get(d):
                continue
            blk = _yard_block(y, per_day[d], shift_min, start_min, gate_name, d, key,
                              saved.get(("compressed",) + key) if arr_x.get(d) else None, clk=clock_for(d))
            for r, tk in zip(blk["lorries"], takes_x.get(d) or []):
                r["takes"] = tk
            compressed["days"][d].append(blk)
            compressed["by_day"][d] += blk["count"]
            week_comp += blk["count"]
        saved_by_vehicle["compressed"][y["vehicle"]] = saved_by_vehicle["compressed"].get(y["vehicle"], 0) + week_booked - week_comp
        # the moves each line would need, with the quantity each day (the week's total kept exactly)
        for lk, li in y["lines"].items():
            new_trips = {d: 0 for d in days_}
            for d in days_:
                for L in per_day[d]:
                    new_trips[d] += sum(1 for t in L["trips"] if t["line_key"] == lk)
            kept_days = {d for d in days_ if (lk, d) in _pour_line_days(page) or li["cyc_day"] <= 0}
            old_trips = {d: li["days"].get(d, {}).get("trips", 0) for d in days_}
            if all(new_trips[d] == old_trips[d] for d in days_ if d not in kept_days):
                continue
            per = (li["week_qty"] / li["week_trips"]) if li["week_trips"] else 0.0
            new_qty, run = {}, 0.0
            movable = [d for d in days_ if d not in kept_days]
            week_movable = sum(li["days"].get(d, {}).get("qty", 0.0) for d in movable)
            last = None
            for d in movable:
                if new_trips[d] > 0:
                    last = d
            for d in movable:
                q = round(new_trips[d] * per, 1) if new_trips[d] else 0.0
                new_qty[d] = q
                run += q
            if last is not None:
                new_qty[last] = round(new_qty[last] + (week_movable - run), 1)
            entry = {"route_id": li["route_id"], "month_index": li["month_index"], "discipline": li["discipline"],
                     "section_id": li["section_id"], "unit": li["unit"], "dest_name": li["dest_name"],
                     "origin_name": y["name"], "status": li["status"], "days": {}}
            for d in movable:
                entry["days"][d] = {"trips_from": old_trips[d], "trips_to": new_trips[d],
                                    "qty_from": round(li["days"].get(d, {}).get("qty", 0.0), 1), "qty_to": new_qty[d]}
                if new_trips[d] != old_trips[d]:
                    flags = []
                    mx = li.get("max_per_day")
                    if mx is not None and new_trips[d] > int(_f(mx)):
                        flags.append(f"CAP: {new_trips[d]} loads, the route's most a day is {int(_f(mx))}")
                    compressed["moves"].append({"line_key": lk, "route_id": li["route_id"], "origin_name": y["name"],
                                                "dest_name": li["dest_name"], "day": d, "trips_from": old_trips[d],
                                                "trips_to": new_trips[d], "qty_from": entry["days"][d]["qty_from"],
                                                "qty_to": new_qty[d], "unit": li["unit"], "flags": flags})
            compressed["lines"][lk] = entry
    # the gate check on the compressed days (the page's gates_week: capacity a day per gate, by destination)
    compressed["flags"] = _gate_flags(page, compressed, line_info, days_)
    for m in compressed["moves"]:
        for f in compressed["flags"]:
            if f["day"] == m["day"] and m["dest_name"] == f.get("location_name"):
                m["flags"].append(f["words"])
    # 27 Nov 2026 (Q7 / Q8, gate_time.py): each trip's gate time, its word and whether it is confirmed; each lorry's stamp
    gate_time.annotate(chained, line_info, reads, "chained")
    gate_time.annotate(compressed, line_info, reads, "compressed")

    booked_week = sum(booked_by_day.values())
    chained["week"] = sum(chained["by_day"].values())
    compressed["week"] = sum(compressed["by_day"].values())
    chained["saved_week"] = booked_week - chained["week"]
    compressed["saved_week"] = booked_week - compressed["week"]
    rates = day_hire_rates(factors)

    def money(kind):
        if not rates:
            return None
        tot, missing = 0.0, []
        for v, n in saved_by_vehicle[kind].items():
            if v in rates:
                tot += n * rates[v]
            elif n:
                missing.append(v)
        return {"eur": round(tot, 2), "missing": missing}

    team = None
    if acc and acc.get("ipt"):
        try:
            import export
            team = export._team_namer()(acc["ipt"]) or None
        except Exception:                                        # noqa: BLE001
            team = None
    confirmed = [li for li in line_info.values() if li.get("status") == "confirmed"]
    import supplier_orders
    return {
        "week": {"from": cw.get("from"), "to": cw.get("to"), "bucket": page.get("bucket")},
        "days": days_, "view_default": DEFAULT_VIEW, "views": list(VIEWS), "shift_hours": shift_h,
        "shift_minutes": shift_min,                               # PR 2: the page checks a drop against the rule first
        "arranged": arranged_yards,                              # PR 2: the yards shown as a planner arranged them
        "team_only": team, "made_by": supplier_orders.made_by(acc),
        "made_at": (now or supplier_orders._now()).strftime("%d %b %Y %H:%M").lstrip("0"),
        "week_confirmed": bool(line_info) and len(confirmed) == len(line_info),
        "any_confirmed": bool(confirmed),
        "booked": {"by_day": booked_by_day, "week": booked_week},
        "chained": chained, "compressed": compressed,
        "day_hire": {"rates": rates, "typed": bool(rates), "chained": money("chained"), "compressed": money("compressed")},
        "words": {"rule": RULE_WORDS, "planning": PLANNING_WORDS, "compress": COMPRESS_WORDS, "one_yard": ONE_YARD_WORDS,
                  "not_modelled": dh.NOT_MODELLED_WORDS, "sends_nothing": SENDS_NOTHING, "arranged": ARRANGED_WORDS,
                  "estimate": "An estimate at the day-hire rate typed on Config → Costing · fuel."},
    }


def _gate_flags(page, compressed, line_info, days_):
    """GATE: a compressed day's loads into one place would pass a gate's check-in capacity (the page's gates_week)."""
    gw = (page.get("gates_week") or {})
    caps = {}
    for g in gw.get("gates") or []:
        cap = g.get("capacity_per_day")
        if cap is None or not g.get("location_name"):
            continue
        caps[g["location_name"]] = caps.get(g["location_name"], 0.0) + _f(cap)
    if not caps:
        return []
    out = []
    for d in days_:
        into = {}
        for blk in compressed["days"].get(d) or []:
            for r in blk["lorries"]:
                for b in r["blocks"]:
                    if b["kind"] == "trip" and b.get("dest_name"):
                        into[b["dest_name"]] = into.get(b["dest_name"], 0) + 1
        for place, n in into.items():
            if place in caps and n > caps[place] + EPS:
                out.append({"day": d, "location_name": place, "loads": n, "capacity": caps[place],
                            "words": f"GATE: {n} loads into {place}, its gates can check in {int(caps[place])} a day"})
    return out


# ----------------------------------------------------------------------------------------------- apply (Q12)
def apply(page, data, by=None):
    """Write the compressed view's day quantities into the week's cells (days.set_day, one write a changed day).
    Refuses a confirmed week and a week with nothing to move. Returns {"written": n, "lines": n}."""
    import days as _days
    comp = (data or {}).get("compressed") or {}
    lines = comp.get("lines") or {}
    if not lines:
        raise PlanError("Nothing to move: the week is already as full as the chaining allows.")
    for e in lines.values():
        if e.get("status") == "confirmed":
            raise PlanError("This week is confirmed: re-open it to move its loads.")
    written = 0
    for e in lines.values():
        for d, x in sorted(e["days"].items()):
            if abs(_f(x["qty_to"]) - _f(x["qty_from"])) < 0.05:
                continue
            res = _days.set_day(e["route_id"], e["month_index"], e["discipline"], e["section_id"], d, x["qty_to"], by=by)
            if res.get("error"):
                raise PlanError(res["error"])
            written += 1
    return {"written": written, "lines": len(lines)}


# ----------------------------------------------------------------------------------------------- the sheets
def day_view(data, view, day):
    if view not in ("chained", "compressed"):
        raise PlanError("The sheets are for the chained or compressed view.")
    if day not in (data.get("days") or []):
        raise PlanError(f"{day} is not a weekday of the week {data['week'].get('from')} to {data['week'].get('to')}.")
    blocks = (data.get(view) or {}).get("days", {}).get(day) or []
    if not any(b["lorries"] for b in blocks):
        raise PlanError("No lorry to print on that day.")
    return blocks


def _day_words(day):
    d = datetime.date.fromisoformat(day)
    return d.strftime("%A %d %B %Y").replace(" 0", " ")


def _veh(key):
    """10 Nov 2026 (C2): the lorry's NAME on the sheets, as the panel's vehLabel prints it, never the stored key."""
    import conversions
    return conversions.vehicle_label(conversions.load_factors(), key) or key


#: 25 Nov 2026 (the Look-ahead rethink, card 4): the Driver sheet's words. The list of what the hours figure leaves out
#: (dh.NOT_MODELLED_WORDS) and "Wayscope sends nothing" left the sheet (they stay in data["words"] for the screen).
SHEET_SUB = "A planning sheet for the fleet operator and the driver · not a delivery note · planning payloads, not plated weights"
SHEET_TIMES = "Planning times: a planning figure, not a check of anyone's hours."


def break_words(minutes):
    """The break's row on the sheet (card 4): "Break, 45 min, about here. It may be taken as 15 + 30." The split is the
    rules' own and is said only for the 45-minute break."""
    m = int(round(_f(minutes)))
    return f"Break, {m} min, about here." + (" It may be taken as 15 + 30." if m == 45 else "")


def small_print(routes):
    """The sheet's first line of small print: the route sheets to follow, then the planning-times line."""
    rs = ", ".join(routes)
    return (f"Roads and turns: route sheet{'s' if len(routes) != 1 else ''} {rs}. Follow {'it' if len(routes) == 1 else 'them'}, "
            f"not a sat-nav. {SHEET_TIMES}")


def driver_pages(data, view, day, yard=None, vehicle=None, lorry=None, ctx=None):
    """
    25 Nov 2026 (the Look-ahead rethink, card 4): the Driver sheet as data, one page a lorry, the SAME words the PDF
    prints (build_pdf draws this and nothing else; GET /api/forecast-weeks/lorry-plan/sheet returns it). `yard` (a load
    point's id, the plan's yard_id), `vehicle` (its lorry type key) and `lorry` (n) narrow it to one load point, one
    type, one lorry; a filter that leaves nothing is refused in words. Each page carries, after its trips, a "Take care on
    this route" block a route of the lorry's day (route_points: stored data only, the line in use that day, cut to three
    places each way), a point two of its routes share printed once under the first.
    """
    import route_points as rp
    import export
    import gate_time
    blocks = day_view(data, view, day)
    sel = [b for b in blocks if (yard in (None, "") or str(b.get("yard_id")) == str(yard))
           and (vehicle in (None, "") or b.get("vehicle") == vehicle)]
    if not sel:
        raise PlanError("No lorry from that load point on that day." if yard not in (None, "") else
                        "No lorry of that type on that day.")
    ctx = ctx or rp.Context(day)
    pages, routes_all = [], []
    for blk in sel:
        lorries = [r for r in blk["lorries"] if lorry in (None, "") or str(r["n"]) == str(lorry)]
        for r in lorries:
            routes, rows = [], []
            n_trips = sum(1 for b in r["blocks"] if b["kind"] == "trip")
            ok = r.get("trips_ok", 0)
            mixed = 0 < ok < n_trips
            for b in r["blocks"]:
                if b["kind"] == "break":
                    rows.append({"kind": "break", "about": b["start"], "text": break_words(b["minutes"])})
                    continue
                if b["kind"] == "wait":                  # 2 Dec 2026 (T23 · 3, card 3): a muted row like the break's
                    rows.append({"kind": "wait", "about": b["start"], "text": b.get("text") or
                                 wait_words(b["minutes"], b.get("until"), b.get("why"))})
                    continue
                rows.append({"kind": "trip", "about": b["start"], "route_id": b["route_id"],
                             "from": short_name(blk["name"]), "to": short_name(b.get("dest_name")),
                             "material": b.get("material") or None,
                             "load": (f"{round(b['qty'], 1):g} {supplier_orders_unit(b.get('unit'))}" if b.get("qty") is not None else "—"),
                             "round_trip": f"{int(round(b['minutes']))} min",
                             # 27 Nov 2026 (Q7, gate_time.py): when it reaches the delivery gate and the gate's word;
                             # (Q8) "Not confirmed" only on a mixed lorry's unconfirmed trips (an all-draft lorry's
                             # stamp says it once)
                             "gate_at": b.get("gate_at"), "gate_word": b.get("gate_word"),
                             "confirmed": bool(b.get("confirmed")),
                             "not_confirmed": bool(mixed and not b.get("confirmed"))})
                if b["route_id"] not in routes:
                    routes.append(b["route_id"])
            take = []
            for rid in routes:
                try:
                    take.append(rp.points(rid, blk["vehicle"], day, ctx=ctx))
                except LookupError:
                    continue
            rp.drop_shared(take)
            take = [rp.cut(P) for P in take]
            gates_seen = set()
            for P in take:                     # a destination's gate line once a page
                if P.get("gate") in gates_seen:
                    P["gate"] = None
                elif P.get("gate"):
                    gates_seen.add(P["gate"])
                for L in P["legs"]:
                    L["shared_words"] = rp.shared_words(L["shared"], L.get("shared_from")) if L["shared"] else ""
                    L["more_words"] = rp.more_words(L["more"]) if L["more"] else ""
            routes_all += [x for x in routes if x not in routes_all]
            pages.append({
                "yard_id": blk.get("yard_id"), "load_point": short_name(blk["name"]), "vehicle": blk["vehicle"],
                "vehicle_text": _veh(blk["vehicle"]), "lorry": r["n"], "of": len(blk["lorries"]),
                "head": f"{short_name(blk['name'])} · {_veh(blk['vehicle'])} · lorry {r['n']} of {len(blk['lorries'])}",
                "day_words": _day_words(day),
                "line": (f"{r['trips']} round trip{'' if r['trips'] == 1 else 's'} · leave about {r['start']} · "
                         f"back about {r['end']} · {r['free_words'].lower()}"),
                "team": (f"{data['team_only']}'s lines only" if data.get("team_only") else None),
                "gate": (f"Load at {short_name(blk['name'])}, leave by {blk['gate']}." if blk.get("gate") else None),
                "rows": rows, "routes": routes, "take_care": take,
                # 27 Nov 2026 (Q8): the lorry's OWN stamp (its trips' lines), and the screen's words for it (Q7: the
                # trips that reach a shut gate or a no-delivery time)
                "stamp": r.get("stamp") or gate_time.stamp(ok, n_trips),
                "status": r.get("status") or gate_time.status(ok, n_trips),
                "trips_ok": ok, "trips": n_trips, "outside": r.get("outside", 0),
                "small": [small_print(routes) if routes else SHEET_TIMES,
                          " ".join(x for x in [f"Made {data['made_at']} by {data['made_by']}.", rp.credit(ctx),
                                               _limits_credit(routes)] if x)],
            })
    if not pages:
        raise PlanError("No such lorry on that day.")
    # 27 Nov 2026 (Q8): each page prints its own lorry's stamp; the sheet's own is the pages' trips together (one page:
    # its lorry's). It was the whole week's ("DRAFT" while 4 of 22 lines were not confirmed).
    return {"title": f"Driver sheets · {_day_words(day)}", "day": day, "view": view,
            "stamp": gate_time.stamp(sum(p["trips_ok"] for p in pages), sum(p["trips"] for p in pages)),
            "sub": SHEET_SUB, "pages": pages, "routes": routes_all}


def _limits_credit(routes):
    try:
        import limits
        return limits.credit_for(routes)
    except Exception:                                                # noqa: BLE001 — a credit that fails claims nothing
        return None


def build_pdf(data, view, day, yard=None, vehicle=None, lorry=None, sheet=None):
    """Driver sheets: one A4 page a lorry for the day, in the driver's order (export.page_frame), drawn from
    driver_pages() (25 Nov 2026: the same data the sheet read returns)."""
    import export
    from export import (rl_canvas, A4, mm, colors, ParagraphStyle, Paragraph, Spacer, LongTable, TableStyle,
                        NAVY_RGB, RED_RGB, GREY, DEMO_FG_RGB, MISSING)
    if rl_canvas is None:
        raise RuntimeError("reportlab is not installed: " + MISSING.get("pdf", ""))
    from reportlab.platypus import PageBreak, KeepTogether, Table
    import gate_time
    S = sheet or driver_pages(data, view, day, yard=yard, vehicle=vehicle, lorry=lorry)
    safe = export._pdf_safe
    buf = io.BytesIO()
    W, H = A4
    lm = rm = 12 * mm
    tenant = export._tenant_name() or "Wayscope"
    notice = export._demo_notice() or None
    top, bottom = (27 if notice else 22) * mm, 14 * mm
    on_page = export.page_frame(
        W, H, lm, rm, safe(S["title"]), rule_y=H - 9 * mm, title_font=("Helvetica-Bold", 13), title_y=H - 15 * mm,
        # 27 Nov 2026 (Q8): no fixed stamp: each page draws its own lorry's (StampMark + stamp_end below)
        right=None,
        sub=(S["sub"], "Helvetica", 8, GREY, H - 19.5 * mm),
        notice=((safe(notice), "Helvetica-Bold", 8.5, DEMO_FG_RGB, H - 24.5 * mm) if notice else None),
        foot=("Wayscope · " + safe(tenant), "Helvetica", 7, GREY))
    doc = export.frame_doc(buf, W, H, lm, rm, top, bottom, S["title"], on_page)
    cur = {"stamp": S["stamp"]}

    def stamp_end(c, _doc):
        """27 Nov 2026 (Q8): the stamp of the lorry this page belongs to, where page_frame drew the file's one stamp
        (on the title's line, right). Drawn at the page's END, after the lorry's StampMark has set it; a lorry that runs
        onto a second page keeps its stamp there."""
        c.saveState()
        c.setFont("Helvetica-Bold", 9)
        # 30 Nov 2026 (Q-P7, John's "Yes, as recommended"): a draft lorry's stamp in red, as the other papers'; it was ink
        c.setFillColorRGB(*(NAVY_RGB if cur["stamp"] == "CONFIRMED" else RED_RGB))
        c.drawRightString(W - rm, H - 15 * mm, safe(cur["stamp"]))
        c.restoreState()

    for pt in doc.pageTemplates:
        pt.onPageEnd = stamp_end
    st = ParagraphStyle("b", fontName="Helvetica", fontSize=8.5, leading=10.5)
    st_h = ParagraphStyle("h", parent=st, fontName="Helvetica-Bold", fontSize=7.5, leading=9, textColor=colors.Color(*NAVY_RGB))
    st_g = ParagraphStyle("g", parent=st, fontSize=7.5, leading=9.5, textColor=colors.Color(*GREY))
    st_big = ParagraphStyle("d", parent=st, fontName="Helvetica-Bold", fontSize=15, leading=18, textColor=colors.Color(*NAVY_RGB))
    st_f = ParagraphStyle("f", parent=st, fontSize=10, leading=13)
    st_tk = ParagraphStyle("tk", parent=st, fontName="Helvetica-Bold", fontSize=10.5, leading=13)
    st_s = ParagraphStyle("s", parent=st, fontSize=8, leading=10)
    st_sb = ParagraphStyle("sb", parent=st_s, fontName="Helvetica-Bold")
    ink = colors.Color(0.09, 0.10, 0.12)
    rule = colors.Color(0.78, 0.78, 0.80)
    from reportlab.platypus import Flowable
    import route_points as _rpr

    class Ringed(Flowable):
        """26 Nov 2026 (card 4 as drawn): a limit's figure with the red ring before it, as the limit's sign has."""
        def __init__(self, para):
            Flowable.__init__(self)
            self.para, self.r = para, para.style.fontSize * 0.34
            self.off = 2 * self.r + para.style.fontSize * 0.45

        def wrap(self, aw, ah):
            w, h = self.para.wrap(max(aw - self.off, 1), ah)
            self.width, self.height = w + self.off, h
            return self.width, h

        def draw(self):
            c, fs = self.canv, self.para.style.fontSize
            lw = fs * 0.15
            c.saveState()
            c.setStrokeColor(colors.HexColor(_rpr.LIMIT_RING))
            c.setLineWidth(lw)
            c.circle(self.r + lw / 2, self.height - fs * 0.6, self.r, stroke=1, fill=0)
            c.restoreState()
            self.para.drawOn(c, self.off, 0)

    class StampMark(Flowable):
        """27 Nov 2026 (Q8): no size, nothing drawn; sets the stamp for the page it lands on (a lorry's first)."""
        def __init__(self, text):
            Flowable.__init__(self)
            self.text, self.width, self.height = text, 0, 0

        def wrap(self, aw, ah):
            return 0, 0

        def draw(self):
            cur["stamp"] = self.text

    class Diamond(Flowable):
        """27 Nov 2026 (Q7): a gate time outside the delivery hours with the warning diamond before it, drawn as a
        shape (the status shape of the 23 Nov look: a diamond in the warning colour), as the limit's ring is."""
        def __init__(self, para):
            Flowable.__init__(self)
            self.para, self.r = para, para.style.fontSize * 0.36
            self.off = 2 * self.r + para.style.fontSize * 0.4

        def wrap(self, aw, ah):
            w, h = self.para.wrap(max(aw - self.off, 1), ah)
            self.width, self.height = w + self.off, h
            return self.width, h

        def draw(self):
            c, fs, r = self.canv, self.para.style.fontSize, self.r
            cy = self.height - fs * 0.62
            c.saveState()
            c.setFillColor(colors.HexColor(gate_time.WARN_SHAPE))
            p = c.beginPath()
            p.moveTo(r, cy + r)
            p.lineTo(2 * r, cy)
            p.lineTo(r, cy - r)
            p.lineTo(0, cy)
            p.close()
            c.drawPath(p, stroke=0, fill=1)
            c.restoreState()
            self.para.drawOn(c, self.off, 0)

    def E(v):
        return safe(v).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    def Pp(t, style=st):
        return Paragraph(str(t), style)

    usable = W - lm - rm

    def take_care(P):
        """One route's block: the heading and the route, its sentences and closures, the two ways side by side, the
        holding area, the gate and the foot. Ruled, no box (the 23 Nov look: a section is a 1 px line and its title)."""
        head = (f"{E(P['head'])} <font size=8 color='#62656B'>&nbsp;&nbsp;{E(P['route_id'])} · "
                f"{E(short_name(P['origin']))} – {E(short_name(P['dest']))}</font>")
        out = [Pp(head, st_tk)]
        for i, x in enumerate(P.get("sentences") or []):
            out.append(Pp(E(x), st_sb if i == 0 else st_s))
        for c in P.get("closures") or []:
            out.append(Pp(E(c["text"]), st_sb))
        if P.get("nothing"):
            out.append(Pp(E(P["nothing"]), st_s))
        cols = []
        import route_points as rp
        for L in rp.legs_shown(P):
            if not (L["limits"] or L["places"] or L.get("more_words") or L.get("shared_words")):
                cols.append([Pp(E(f"{L['title']} · {L['length'] or ''}".rstrip(" ·")), st_h),
                             Pp(E("Nothing held this way."), st_g)])
                continue
            rows_ = [[Pp(E(f"{L['title']} · {L['length'] or ''}".rstrip(" ·")), st_h), ""]]
            for it in L["limits"]:
                rows_.append([Ringed(Pp(f"<b>{E(it['w'])}</b>", st_s)), Pp(E(it["text"]), st_s)])
            for it in L["places"]:
                rows_.append([Pp(E(it["w"]), st_s), Pp(f"<b>{E(it['text'])}</b>", st_s)])
            for extra in (L.get("more_words"), L.get("shared_words")):
                if extra:
                    rows_.append([Pp(""), Pp(E(extra), st_g)])
            cw = (usable - 6 * mm) / 2.0
            t = Table(rows_, colWidths=[17 * mm, cw - 17 * mm])
            t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("SPAN", (0, 0), (1, 0)),
                                   ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 3),
                                   ("TOPPADDING", (0, 0), (-1, -1), 1.2), ("BOTTOMPADDING", (0, 0), (-1, -1), 1.2)]))
            cols.append([t])
        if cols:
            two = Table([cols], colWidths=[(usable - 6 * mm) / 2.0 + 6 * mm, (usable - 6 * mm) / 2.0])
            two.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                                     ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 2)]))
            out.append(two)
        if P.get("holding"):
            out.append(Pp(E(P["holding"]), st_s))
        if P.get("gate"):
            g = P["gate"]
            name, _, rest = g.partition(":")
            out.append(Pp(f"<b>{E(name)}:</b>{E(rest)}" if rest else E(g), st_s))
        out.append(Pp(E(P["foot"]), st_g))
        box = Table([[x] for x in out], colWidths=[usable])
        box.setStyle(TableStyle([("LINEABOVE", (0, 0), (-1, 0), 1.0, ink), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                                 ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 1.5),
                                 ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5),
                                 ("LINEBELOW", (0, len(out) - 2), (-1, len(out) - 2), 0.4, rule)]))
        return box

    st_gw = ParagraphStyle("gw", parent=st, textColor=colors.Color(*export.WARN_TEXT_RGB))
    st_gws = ParagraphStyle("gws", parent=st_gw, fontSize=7, leading=8.5)
    st_gt = ParagraphStyle("gt", parent=st, textColor=colors.Color(*GREY))

    def leave_cell(b):
        """27 Nov 2026 (Q7): "Leave / at the gate": the leaving time, then the gate time; outside the delivery hours
        the time in the warning colour with the diamond and the gate's word under it."""
        out = [Pp(E(b["about"]))]
        if b.get("gate_at"):
            if b.get("gate_word"):
                out += [Diamond(Pp(f"<b>{E(b['gate_at'])}</b>", st_gw)), Pp(E(b["gate_word"]), st_gws)]
            else:
                out.append(Pp(E(b["gate_at"]), st_gt))
        return out

    story = []
    for i, pg in enumerate(S["pages"]):
        if i:
            story.append(PageBreak())
        story.append(StampMark(pg.get("stamp") or S["stamp"]))
        story.append(Pp(E(pg["head"]), st_big))
        story.append(Pp(f"<b>{E(pg['day_words'])}</b> · {E(pg['line'])}", st_f))
        if pg.get("team"):
            story.append(Pp(E(pg["team"]), st_g))
        if pg.get("gate"):
            story.append(Pp(E(pg["gate"]), st))
        story.append(Spacer(1, 2 * mm))
        # 27 Nov 2026 (Q7): "About" became "Leave / at the gate", two times in one cell
        rows = [[Pp("Leave<br/>at the gate", st_h), Pp("Trip", st_h), Pp("Load, average", st_h), Pp("Round trip", st_h)]]
        for b in pg["rows"]:
            if b["kind"] in ("break", "wait"):          # 2 Dec 2026 (T23 · 3): a wait is the break's muted row
                rows.append([Pp(b["about"]), Pp(f"<i>{E(b['text'])}</i>", st_g), Pp(""), Pp("")])
            else:
                sub = " · ".join(x for x in [E(b["material"]) if b.get("material") else "",
                                             "not confirmed" if b.get("not_confirmed") else ""] if x)
                if sub and b.get("not_confirmed") and not b.get("material"):
                    sub = "Not confirmed"
                rows.append([leave_cell(b),
                             Pp(f"<b>{E(b['route_id'])}</b> {E(b['from'])} → {E(b['to'])}"
                                + (f"<br/><font size=7 color='#64748B'>{sub}</font>" if sub else "")),
                             Pp(E(b["load"])), Pp(E(b["round_trip"]))])
        t = LongTable(rows, colWidths=[19 * mm, usable - 19 * mm - 26 * mm - 20 * mm, 26 * mm, 20 * mm], repeatRows=1)
        t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LINEBELOW", (0, 0), (-1, 0), 0.8, colors.Color(*NAVY_RGB)),
                               ("LINEBELOW", (0, 1), (-1, -1), 0.3, colors.Color(0.89, 0.91, 0.94)),
                               ("BACKGROUND", (0, 0), (-1, 0), colors.Color(0.945, 0.961, 0.976)),
                               ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]))
        story.append(t)
        for P in pg["take_care"]:
            story.append(Spacer(1, 3 * mm))
            story.append(KeepTogether([take_care(P)]))
        story.append(Spacer(1, 3 * mm))
        for line in pg["small"]:
            story.append(Pp(E(line), st_g))
    doc.build(story)
    return buf.getvalue()


def supplier_orders_unit(u):
    return {"m3": "m³", "t": "t", "vehicles": "loads"}.get(u or "", u or "")


def _pick(blocks, yard=None, vehicle=None, lorry=None):
    """25 Nov 2026 (card 4): the day's blocks narrowed to one load point, one lorry type and one lorry (driver_pages's
    filter, for the XLSX); a filter that leaves nothing is refused in words."""
    if yard in (None, "") and vehicle in (None, "") and lorry in (None, ""):
        return blocks
    out = []
    for b in blocks:
        if (yard not in (None, "") and str(b.get("yard_id")) != str(yard)) or (vehicle not in (None, "") and b.get("vehicle") != vehicle):
            continue
        ls = [r for r in b["lorries"] if lorry in (None, "") or str(r["n"]) == str(lorry)]
        if ls:
            out.append(dict(b, lorries=ls))
    if not out:
        raise PlanError("No such lorry on that day.")
    return out


def build_xlsx(data, view, day, yard=None, vehicle=None, lorry=None):
    """The day's lorries as one sheet: one row a trip (lorry, order, time, route, from, to, load, minutes). 25 Nov 2026:
    `yard`, `vehicle` and `lorry` narrow it as the Driver sheet's download does."""
    from export import openpyxl, Font, PatternFill, Alignment, get_column_letter, NAVY, MISSING
    if openpyxl is None:
        raise RuntimeError("openpyxl is not installed: " + MISSING.get("xlsx", ""))
    import export
    blocks = _pick(day_view(data, view, day), yard, vehicle, lorry)
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Lorry plan"
    head, fill = Font(bold=True, color="FFFFFF"), PatternFill("solid", fgColor=NAVY)
    tenant = export._tenant_name() or "Wayscope"
    # 27 Nov 2026 (Q8): the title says the day's own trips ("DRAFT · 57 of 70 trips confirmed"), not the whole week's.
    # 30 Nov 2026 (Q-P7, John's "Yes, as recommended"): the drivers' sheets' own words (gate_time.stamp, a middle dot,
    # it was a comma), the stamp in red when it is a draft, the rest of the title as before
    import gate_time
    ok, n = gate_time.day_count(blocks)
    word = gate_time.stamp(ok, n)
    head_words = f"{tenant} · lorry plan · {_day_words(day)} · {view} · "
    title_cell = ws.cell(row=1, column=1)
    title_cell.font = Font(bold=True, size=13)
    if word == "CONFIRMED":
        title_cell.value = head_words + word
    else:
        from openpyxl.cell.rich_text import CellRichText, TextBlock
        from openpyxl.cell.text import InlineFont
        title_cell.value = CellRichText([TextBlock(InlineFont(b=True, sz=13), head_words),
                                         TextBlock(InlineFont(b=True, sz=13, color="DC2626"), word)])
    ws.cell(row=2, column=1, value=(f"DEMO · {export._demo_notice()}. " if export._demo_notice() else "") + RULE_WORDS + " " + PLANNING_WORDS)
    ws.cell(row=3, column=1, value=f"Made {data['made_at']} by {data['made_by']}" + (f" · {data['team_only']}'s lines only" if data.get("team_only") else ""))
    # 27 Nov 2026 (Q7 / Q8): "About" became "Leave"; "At the gate", "Gate" (gate shut / no deliveries) and "Confirmed"
    cols = ["Yard", "Lorry type", "Lorry", "Order", "Leave", "At the gate", "Gate", "Route", "To", "Load", "Unit",
            "Round trip (min)", "Free (min)", "Confirmed"]
    r0 = 5
    for j, c in enumerate(cols, 1):
        x = ws.cell(row=r0, column=j, value=c)
        x.font, x.fill = head, fill
        x.alignment = Alignment(horizontal="center", wrap_text=True)
    i = r0
    for blk in blocks:
        for r in blk["lorries"]:
            k = 0
            for b in r["blocks"]:
                i += 1
                if b["kind"] in ("break", "wait"):      # 2 Dec 2026 (T23 · 3): a wait before loading, its own row
                    vals = [short_name(blk["name"]), _veh(blk["vehicle"]), r["n"], None, b["start"], None, None,
                            "Break" if b["kind"] == "break" else "Wait before loading", None, None,
                            None, int(b["minutes"]), None, None]
                else:
                    k += 1
                    vals = [short_name(blk["name"]), _veh(blk["vehicle"]), r["n"], k, b["start"], b.get("gate_at"),
                            b.get("gate_word"), b["route_id"], short_name(b.get("dest_name")), b.get("qty"),
                            supplier_orders_unit(b.get("unit")), round(b["minutes"], 1), r["free_minutes"] if k == 1 else None,
                            "yes" if b.get("confirmed") else "no"]
                for j, v in enumerate(vals, 1):
                    ws.cell(row=i, column=j, value=v)
    for j, w in enumerate([26, 22, 7, 7, 8, 10, 13, 9, 28, 9, 7, 14, 10, 10], 1):
        ws.column_dimensions[get_column_letter(j)].width = w
    ws.freeze_panes = ws.cell(row=r0 + 1, column=1)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def file_stem(data, view, day, yard=None, lorry=None):
    """25 Nov 2026: a narrowed download names its load point and lorry."""
    out = f"lorry-plan-{day}-{view}"
    if yard not in (None, ""):
        out += f"-{slug(yard)}"
    if lorry not in (None, ""):
        out += f"-lorry-{lorry}"
    return out
