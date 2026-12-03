"""
The best option for a route (16 Nov 2026, step 1a of the "best option" idea). John, 13 Nov: "a comparison of the complete
analysis … to give an overall best decision and why". His decisions of 16 Nov (notes: session-1116-best-option-check.md
§4b to §4h) are the spec; this module is the RULE only: no screen, no export, nothing a person reads yet. The card on the
Routes page and the summary page of the Route analysis file are later branches.

For one route, one lorry type and one day, evaluate() returns ONE answer:

  "Suggested"               one stored option is clearly ahead on at least one head and behind on none;
  "A trade-off"             heads pull apart: the trade in one line, NO pick (Q3; the planner decides);
  "Keep the route in use"   nothing else is clearly ahead, every other option is ruled out, or a check the answer needs
                            is missing (then `held_back` says which);

with the heads, every count behind them and fixed sentences. The rule decides and fixed sentences write (Q2): no model
decides or words anything here.

How each decision of John's is held (section numbers of the 16 Nov note):
  * The route in use (4, point 4) is worked out per lorry type, leg and DAY: route_choice.choice_on, so on a dated zone's
    days a leg's line in use is the diversion's option (a HERE alternative or a way round), not option 0. Every option is
    compared against THAT pair of lines; an option that crosses a routing zone in force on the day is ruled out (it would
    put lorries back through the closure). A busy-hours road in use (route_choice.busy_alt_at) is the line in use at the
    busy hour it covers, and is used for the Busy hours head only (the plan's own 10:00 figures stay on the zone rows).
  * The lorry (N2): the one the route's Approved loads mostly use (whole loads per forecast line, derived's rule); with no
    Approved load, route_compare.PROFILE where the route holds it, else the first stored lorry type, said in lorry_basis.
  * Limits first (N1): an option is ruled out only by a lorry limit below the lorry that it ADDS over the line in use on
    the same leg (route_choice._below_keys on each, the one matching rule of limits_added). A limit both lines meet is not
    new. "Except for access" is a limit below the lorry like any other (route_choice's rule) and keeps its note. With NO
    limits held at all nothing is suggested (SUGGEST_NEEDS_LIMITS): no option could have been checked.
  * Collisions (4c, 4e): on-the-road counts per option, all and goods-vehicle, measured at read from each stored record's
    position to the option's OWN two lines (its loaded line and the return line it is costed with), within
    collisions.ON_ROUTE_M, on the fetch's own thinned lines and projection (collisions.RouteIndex); a collision near both
    lines counts once. The route in use is counted the same way on its own pair. (16 Nov evening, the mother session's
    first live read: the stored distances are keyed by option NUMBER with both legs pooled, so an option costed with the
    main line's way back counted every collision of the main line too and could never read "fewer"; R003's Alt 1 and
    Alt 2 read 29 against 23 on live. Counting on the lines retires that, and Make primary no longer moves a count.)
    "Clearly fewer" by the app's own exact test (OFFER_MIN, OFFER_P). Never in a percentage, never a rate or a ratio,
    said in plain words with the two counts.
  * What the collision history still guards (finding 4, narrowed): the fetch keeps only the collisions within
    collisions.NEAR_ROUTE_M (250 m) of the lines it searched. A line routed after the fetch can run on a road the fetch
    never searched, so its count could be short. history_state() compares the route's set of lines now with the set the
    fetch searched (fingerprints, kept by the fetch since 16 Nov), whatever option number each sits under (a Make primary
    swap changes no line, so it reads current); for a fetch made before that, a line routed after the fetch. Out of
    date: no collision part is counted, the answer says so, and nothing is suggested (SUGGEST_NEEDS_COLLISIONS).
  * Both legs (N3): left turns, cycle routes met and distance beside a cycle route are a ROUND trip's (the loaded leg plus
    the return leg route_analysis costs).
  * Community places (4d): schools, hospitals and health centres within 250 m decide; the other kinds are returned as
    shown only.
  * Percentages (4f): one for each measure of the cycle part and one for community places, each beside its two counts;
    NO blended exposure figure, and no average of the cycle measures either. A count alone where the base is under
    PCT_BASE_MIN or is 0; a part moves on the DIFFERENCE of counts, so a rise from 0 still shows.
  * The gate (finding 7, step 2): the cycle and community parts move the answer only once the community layer was fetched
    along every option (community.status()["all_options"], added by claude/community-all-options; a missing key = False).
    While closed they are returned, marked counted: False, and move nothing.
  * Time (round trip, trips a day), Busy hours (08:00 and 17:00 where held) and Carbon are heads beside People.
  * N5: an option shorter in km whose driving takes longer is never "Suggested"; "A trade-off" at most.
  * The card's two extra fields (John's yes to the third draft, 16 Nov evening): `trade_short`, the trade in one line
    naming the heads only in the card's words ("Alt 2 is ahead on cycle routes and carbon, behind on places and time.";
    collisions said first as a fact; a mixed head last), at most SHORT_MAX (25) words, the long `trade` kept for "All
    figures" and the file; and
    `in_use_limits`, the lorry limits below the lorry that the line in use itself meets (site-allowed ones left out;
    each with `words` and `short`, "7.5 t limit", for use inside a sentence),
    reported only: the answer does not change for them.

  * 17 Nov 2026 (the live check and UI / UX review, notes ux-best-option-1117; John: "Yes, as recommended", Q1 to Q7).
    The rule decides as before; only its SENTENCES changed, and one field was added:
      - an added lorry limit is said ROAD BY ROAD, not stretch by stretch (added_words: "it adds 7.5 t limits, except for
        access, on Syston Road, Cossington Lane, Valley Road and unnamed roads"; at most ROADS_NAMED roads named, then
        "N more"; the legs once, where every road shares them; never over SHORT_MAX words). It bends the 16 Nov sentence
        ("it meets 1 road limit below this lorry that the route in use does not: ..."), at John's yes. Every stretch
        stays in `added_limits` (each now with its `road` and `short`) and in the file's section A;
      - "head" is the rule's own word and is in no sentence a person reads ("No other option is clearly better.");
      - a suggestion's why opens with what it GAINS when the round trip is longer ("5 fewer left turns and 8.2 kg CO₂e
        less a trip, for 2 min longer a round trip."); when it is quicker, time stays first;
      - a difference in minutes is said to the nearest HALF everywhere (half_min; the record of route choices says it
        with the same function, so the card, the file and the record agree);
      - `trade_also`: the labels of the OTHER options that are trade-offs too (the card: "Alt 2 trades too: All
        figures."); the answer and the option named are unchanged.

  * 24 Nov 2026 (the Routes page rethink, notes routes-rethink-mockup-1124 card 6; John: "Yes, as recommended", Q7 to
    Q9). The rule decides as before; only its WORDS changed, checked against the CLOCS Standard v5 and the TfL and
    CLOCS CLP guidance v1.2 (neither says "trade-off"): the answer "A trade-off" reads "Planner to decide" (TRADE_OFF
    keeps its name); `trade_short` is said as facts ("Alt 1: fewer collisions; more places and carbon; slower; cycle
    routes mixed."); the long `trade` joins gains and losses with ";" ("Alt 1: …; …", it read "Alt 1 has …, but …");
    a goods vehicle over 3.5 t is "an HGV" ("involving an HGV"); "left-hand turns"; a line baked round a closure is
    "Diversion" (it read "Way round"). The words above that say "ahead", "behind" or "A trade-off" describe the rule's
    working, never a sentence.

  * 25 Nov 2026 (the Routes page rethink, cards 4, 5 and 7; John: "Yes, as recommended", Q11 to Q13). Each option left
    in carries `rows` (option_rows): the schedule the card and the Route analysis summary page print, one row a measure
    with its two figures, a mark (ok / warn / none / plain / off) and the difference in words. Every mark is the rule's
    own step for that measure (`_heads` adds the time head's two halves, `detail["time_rows"]`); a collision row is
    "plain": its two counts and the rule's "fewer" / "more", never ok or warn, never a percentage or a ratio. Nothing
    is decided again: the answers are the same (test_route_best §16 and §17).

Every threshold is a named constant below: STARTING VALUES that John has not set (he sets them on the all-50 table, Q9).

WHAT IS NOT VERIFIED: run on stubbed and local lines only; never on live's figures (local worktree databases hold stand-in
lines and no limits). Collisions are counted on the chosen lorry's own lines; the RECORDS a route is measured against are
those the fetch kept near any of the route's searched lines (every lorry type), so a lorry type whose line was never
searched is caught by history_state only through its fingerprint. A count beside a road is not a risk.
"""
import datetime
import math

import collisions
import community
import conversions
import db
import derived
import network
import route_choice
import route_compare
import zones

# --------------------------------------------------------------------------- #
#  Thresholds: STARTING VALUES. John has not set any of them (Q9: he sets      #
#  them on the all-50 table this module's admin read gives).                   #
# --------------------------------------------------------------------------- #
TIME_MIN = 2.0          # minutes a round trip: a gap under max(TIME_MIN, TIME_PCT of the in-use driving) is "the same"
TIME_PCT = 0.03
CARBON_PCT = 0.05       # a carbon gap under 5 % of the in-use trip's kg CO2e is "the same"
LEFT_TURNS = 2          # left turns a round trip: a gap of this many or more counts
CYCLE_MEETS = 2         # cycle routes met a round trip: a gap of this many or more counts
BESIDE_KM = 1.0         # km beside a cycle route a round trip: a gap of this much or more counts
PLACES = 2              # schools, hospitals and health centres passed a round trip: a gap of this many or more counts
SLOWER_MIN = 0.0        # N5: shorter in km AND more than this many minutes' more driving a round trip = never "Suggested"
PCT_BASE_MIN = 5        # 4f: a percentage only where the in-use count is at least this (else the counts alone)
PCT_BASE_KM = 1.0       # ...and for km beside a cycle route, where the in-use distance is at least this
COLLISIONS_MIN = collisions.OFFER_MIN   # "clearly": at least this many on the side with more (the busy-hours offer's test)…
COLLISIONS_P = collisions.OFFER_P       # …and a gap this big comes by chance less than this often (an exact test)
SUGGEST_NEEDS_LIMITS = True             # no "Suggested" while no lorry limit is held at all (nothing could be checked)
SUGGEST_NEEDS_COLLISIONS = True         # no "Suggested" while the route's collision history is missing or out of date

# --------------------------------------------------------------------------- #
#  Fixed by John's decisions, not thresholds                                   #
# --------------------------------------------------------------------------- #
DECIDING_KINDS = ("schools", "hospitals", "health")    # 4d; = route_analysis_doc.NAMED_KINDS (asserted)
SHOWN_KINDS = tuple(k for k in route_compare.KINDS if k not in DECIDING_KINDS)
PLACES_M = 250                                          # = route_compare.NEAR_M for the three (asserted)
BUSY_HOURS = ("08:00", "17:00")
MAX_HERE_ALT = route_compare.MAX_HERE_ALT
#: 24 Nov 2026 (the Routes page rethink, Q7; John: "Yes, as recommended"): the second answer reads "Planner to decide"
#: (it read "A trade-off", a word in neither the CLOCS Standard v5 nor the TfL and CLOCS CLP guidance). The NAME
#: TRADE_OFF stays (the table's keys, `traded`, `trade`, `trade_short`, `trade_also` are internal); no word a person
#: reads says "trade". The decision is unchanged: only the words.
SUGGESTED, TRADE_OFF, KEEP = "Suggested", "Planner to decide", "Keep the route in use"
ANSWERS = (SUGGESTED, TRADE_OFF, KEEP)
#: the answers' older words, for anything that holds one (nothing stores the rule's answer today: every read works it
#: out again; kept so a reader can reword an older copy, `answer_words`)
OLD_ANSWERS = {"A trade-off": TRADE_OFF}


def answer_words(a):
    """An answer in today's words: an older copy's "A trade-off" reads "Planner to decide"."""
    return OLD_ANSWERS.get(a, a)
NOT_FETCHED_WORDS = ("Cycle routes and community places are shown, not counted: they have not been fetched along every "
                     "option yet.")
STALE_WORDS = ("Collision history out of date: this route was routed again after the last collision fetch, so a road "
               "on it may not have been searched; collisions are not compared until it is fetched again.")
NO_HISTORY_WORDS = "Collisions are not compared: the collision history has not been fetched."
NO_LIMITS_WORDS = "No road limits are held, so no other option could be checked against them."
#: 17 Nov 2026 (Q4): it read "No other option is clearly ahead on any head." ("head" is this module's own word)
NONE_BETTER_WORDS = "No other option is clearly better."

#: a head's or a part's value: +1 the option is ahead, -1 behind, 0 the same, MIXED both, None not counted
MIXED = 2
_PART_WORDS = {1: "fewer", 0: "same", -1: "more", MIXED: "mixed"}
_HEAD_WORDS = {"people": _PART_WORDS, "time": {1: "quicker", 0: "same", -1: "slower", MIXED: "mixed"},
               "busy": {1: "quicker", 0: "same", -1: "slower", MIXED: "mixed"},
               "carbon": {1: "less", 0: "same", -1: "more", MIXED: "mixed"}}


def thresholds():
    """Every threshold and fixed value the rule used, for the table's head (so a figure can be read against its rule)."""
    return {"time_min": TIME_MIN, "time_pct": TIME_PCT, "carbon_pct": CARBON_PCT, "left_turns": LEFT_TURNS,
            "cycle_meets": CYCLE_MEETS, "beside_km": BESIDE_KM, "places": PLACES, "slower_min": SLOWER_MIN,
            "pct_base_min": PCT_BASE_MIN, "pct_base_km": PCT_BASE_KM, "collisions_min": COLLISIONS_MIN,
            "collisions_p": COLLISIONS_P, "suggest_needs_limits": SUGGEST_NEEDS_LIMITS,
            "suggest_needs_collisions": SUGGEST_NEEDS_COLLISIONS, "places_m": PLACES_M,
            "on_route_m": collisions.ON_ROUTE_M, "deciding_kinds": list(DECIDING_KINDS), "busy_hours": list(BUSY_HOURS),
            "set_by_john": False}


# --------------------------------------------------------------------------- #
#  Small pure helpers (the rule itself)                                        #
# --------------------------------------------------------------------------- #
def clearly(use_n, opt_n):
    """+1 the option had clearly fewer than the line in use, -1 clearly more, 0 no clear gap (collisions.chance_of_fewer,
    at least COLLISIONS_MIN on the side with more, chance under COLLISIONS_P)."""
    if use_n >= COLLISIONS_MIN and collisions.chance_of_fewer(use_n, opt_n) < COLLISIONS_P:
        return 1
    if opt_n >= COLLISIONS_MIN and collisions.chance_of_fewer(opt_n, use_n) < COLLISIONS_P:
        return -1
    return 0


def step(diff, t):
    """+1 when the option has `t` or more fewer (diff = option - in use), -1 when `t` or more more, else 0."""
    if diff is None:
        return None
    return 1 if diff <= -t else -1 if diff >= t else 0


def mix(vals):
    """Several parts into one: MIXED when one is ahead and another behind (or mixed), else the one way, else 0. Parts not
    counted (None) are left out; None when none is counted."""
    vals = [v for v in vals if v is not None]
    if not vals:
        return None
    ahead, behind = any(v == 1 for v in vals), any(v in (-1, MIXED) for v in vals)
    return MIXED if (ahead and behind) else 1 if ahead else -1 if behind else 0


def pct(opt, use, base_min):
    """The change from the in-use figure as a whole percentage, or None where the base is under base_min or 0 (4f: the
    counts are then given alone)."""
    if opt is None or use is None or use == 0 or use < base_min:
        return None
    return int(round((opt - use) / use * 100))


#: a line baked round a closed road (24 Nov 2026, Q9: it read "Way round"; CLOCS's and the road authorities' word is
#: "diversion")
DIVERSION_LABEL = "Diversion"


def label(alt):
    """'The main route' (option 0), 'Alt 2', 'Diversion' (a line baked round a closed zone; 'Diversion 2' the next)."""
    a = int(alt or 0)
    if not a:
        return "The main route"
    if a >= route_choice.WAY_ROUND_BASE:
        n = a - route_choice.WAY_ROUND_BASE + 1
        return DIVERSION_LABEL + (f" {n}" if n > 1 else "")
    return f"Alt {a}"


def _join(xs):
    xs = [x for x in xs if x]
    return "" if not xs else xs[0] if len(xs) == 1 else ", ".join(xs[:-1]) + " and " + xs[-1]


_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def date_words(v):
    """'2027-12-17' -> '17 Dec 2027': the app's date words (clp_doc._date_words' rule, asserted equal; that module is not
    imported here, it brings the whole document build). No sentence of the rule carries an ISO date (pinned)."""
    try:
        d = datetime.date.fromisoformat(str(v)[:10])
    except (TypeError, ValueError):
        return str(v or "")
    return f"{d.day} {_MONTHS[d.month - 1]} {d.year}"


def _legs_words(legs):
    """' (both legs)' or ' (loaded leg)': a thing an option meets on both legs is said once."""
    legs = sorted(set(legs))
    return " (both legs)" if len(legs) > 1 else f" ({legs[0]} leg)"


def _n(x, d=1):
    """A figure as words: whole where it is whole."""
    if x is None:
        return "–"
    x = round(float(x), d)
    return str(int(x)) if x == int(x) else f"{x:.{d}f}"


def _fixed(x, d=1):
    """A figure at exactly d decimals (3 Dec 2026, L4 T21 · 4): a schedule row's two figures side by side keep one precision
    ("83.7 | 82.0", never "83.7 | 82", which _n gives by dropping a whole figure's ".0")."""
    if x is None:
        return "–"
    return f"{round(float(x), d):.{d}f}" if d else str(int(round(float(x))))


def unit_of(ctx):
    """The organisation's distance unit as the rule writes it: "mi" or "km" (a stand-in context with none reads km)."""
    return "mi" if getattr(ctx, "unit", "km") == "mi" else "km"


def in_unit(km, unit):
    """A distance held in km, in the organisation's unit (3 Dec 2026, L4 T21 · 2: the distance beside a cycle route read
    "km" on an organisation that counts in miles). The rule's own steps stay in km (BESIDE_KM, PCT_BASE_KM)."""
    if km is None:
        return None
    return float(km) / KM_PER_MILE if unit == "mi" else float(km)


def half_min(use_min, opt_min):
    """The difference option less in-use, in minutes, to the nearest HALF, signed (17 Nov 2026, Q7: one rounding for a
    time difference wherever it is said: the why, the trade line, the file's summary page and the record of route
    choices, which calls this). Both sides are taken to a tenth first, as the rule's own counts are held, and the
    halves are worked in whole tenths, so 104 against 100.5 is -3.5 whatever the floats do."""
    t = int(round((round(float(opt_min), 1) - round(float(use_min), 1)) * 10))
    h = ((2 * abs(t) + 5) // 10) * 0.5
    return -h if t < 0 else h


#: carbon's unit as every sentence of the rule writes it (17 Nov 2026: the card's rows already said CO₂e)
CO2E = "CO\u2082e"


def _parse_ts(v):
    if not v:
        return None
    try:
        t = datetime.datetime.fromisoformat(str(v).strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=datetime.timezone.utc)


# --------------------------------------------------------------------------- #
#  The context: what every route's answer reads, read once                    #
# --------------------------------------------------------------------------- #
class Context:
    """One read of everything the rule needs that is not per route: the routes and their analysis rows (one `pre`,
    network.prefetch_analysis_geometry), the route-choice rows, the zones in force, the lorry limits, the collision
    records and the fetch's searched lines, the community features and cycle routes, the Approved loads. A route's own
    lines are read when the route is evaluated and dropped after (they are the heavy part)."""

    def __init__(self, day=None, pre=None):
        self.day = day or datetime.date.today()
        # the busy hours are weekday hours (route_choice.BUSY_DAYS): a weekend day reads the next Monday's
        bd = self.day
        while bd.weekday() >= 5:
            bd += datetime.timedelta(days=1)
        self.busy_day = bd
        self.tenant = db.current_tenant()
        self.factors = conversions.load_factors()
        self.pre = pre if pre is not None else {}
        network.prefetch_analysis_geometry(self.pre)
        self.routes = self.pre["routes"]
        self.locs = {l["id"]: l for l in db.query("SELECT id, name, lat, lon FROM locations WHERE tenant_id = ?",
                                                  (self.tenant,))}
        self.choice_rows = route_choice._rows_by_route()
        self.zones_on = [z for z in route_choice.dated_zones() if zones.applies_on(z, self.day.isoformat())]
        self._closures_read()
        self.lims = route_choice._load_limits()
        # collisions
        self.col_status = collisions.status() or {}
        self.col_meta = collisions._detail(collisions._meta_row()) or {}
        self.fetched_at = _parse_ts(self.col_status.get("fetched_at"))
        self.fetched = bool(self.fetched_at) and bool(self.col_status.get("years"))
        self.searched = collisions.searched_keys()
        prints = self.col_meta.get("searched_prints")
        self.searched_prints = ({k: set(v) for k, v in prints.items()} if isinstance(prints, dict) else None)
        self.records = {}
        if self.fetched:
            for c in collisions.records():
                for rid in {route_choice.base_of(k) for k in (c.get("routes") or {})}:
                    self.records.setdefault(rid, []).append(c)
        self.period = self.col_status.get("period") or ""
        # community: the gate, the features (once), the cycle routes on one projection
        self.community_all = bool((community.status() or {}).get("all_options"))
        self.features = []
        for f in community.features(list(route_compare.KINDS)):
            pts = route_compare._points(f.get("geometry"))
            if pts:
                self.features.append((f["properties"]["kind"], pts, (min(p[0] for p in pts), min(p[1] for p in pts),
                                                                      max(p[0] for p in pts), max(p[1] for p in pts))))
        sites = [(lid, l.get("name") or lid, float(l["lon"]), float(l["lat"])) for lid, l in self.locs.items()
                 if l.get("lat") is not None and l.get("lon") is not None]
        self.proj = collisions.RouteIndex([], sites)
        cl = collisions.cycle_lines()
        self.grid = collisions._SegGrid(self.proj, cl) if cl else None
        self.loads = approved_loads(self.factors)

    def reread(self):
        """After a Make primary (17 Nov 2026, Q2): read again what the swap changed, the routes' analysis rows and the
        route-choice rows, and keep everything else (the collision records, the community features, the cycle routes,
        the limits, the loads: a swap moves none of them). The one Context the record of route choices measured the
        press with then gives the card's new answer, so the press reads the rule once."""
        self.pre = {}
        network.prefetch_analysis_geometry(self.pre)
        self.routes = self.pre["routes"]
        self.choice_rows = route_choice._rows_by_route()
        self.zones_on = [z for z in route_choice.dated_zones() if zones.applies_on(z, self.day.isoformat())]
        self._closures_read()

    def _closures_read(self):
        """25 Nov 2026 (closures): the routing closures in force on the day or starting after it (route_choice's own
        dated zones, so the same set _ruled_out reads; an ended one is left out), the organisation's distance unit, and
        an empty cache for the Diversions table's periods (read per route, only where a line needs its figures)."""
        day = self.day.isoformat()
        self.zones_ahead = [z for z in route_choice.dated_zones()
                            if zones.applies_on(z, day) or str(z.get("starts_on") or "")[:10] > day]
        try:
            import config
            du = (config.tenant_settings(conversions).get("distance_unit") or "km")
        except Exception:
            du = "km"
        self.unit = "mi" if du == "mi" else "km"
        self._periods = {}

    def periods_of(self, rid):
        """The Diversions table's rows for one route: route_choice.periods, the SAME function GET /api/routes/diversions
        fills the panel's table from, so the closure line and the table cannot disagree."""
        if rid not in self._periods:
            try:
                self._periods[rid] = route_choice.periods(rid)
            except Exception:
                self._periods[rid] = []
        return self._periods[rid]

    def searched_lines(self, rid):
        """{fingerprint} of every line of this route the last fetch searched (any option number), or None when the fetch
        kept no fingerprints (a fetch made before 16 Nov)."""
        if self.searched_prints is None:
            return None
        return {p for k, v in self.searched_prints.items() if route_choice.base_of(k) == rid for p in v}

    def route_lines(self, rid):
        """{(profile, leg, alt): coords}, {route_key: {fingerprint}} and the lines' computed_at, for one route."""
        import here_routing
        lines, prints, computed = {}, {}, []
        for g in db.query("SELECT vehicle_profile, leg, alt_index, geometry, computed_at FROM route_geometry "
                          "WHERE tenant_id = ? AND route_id = ? AND geometry IS NOT NULL", (self.tenant, rid)):
            coords = collisions._coords(g["geometry"])
            if len(coords) < 2:
                continue
            alt = int(g.get("alt_index") or 0)
            lines[(g["vehicle_profile"], g["leg"], alt)] = coords
            prints.setdefault(collisions.route_key(rid, alt), set()).add(here_routing._fingerprint(coords))
            computed.append(_parse_ts(g.get("computed_at")))
        return lines, prints, computed


def approved_loads(factors):
    """{route_id: {lorry type: whole loads}} over the Approved forecast lines: a line in vehicles is its count, any other
    unit its tonnes over the lorry's payload, rounded up per line (derived.day_figures' rule)."""
    out = {}
    try:
        rows = db.query("SELECT route_id, quantity, unit, material_type, vehicle_type FROM forecasts WHERE tenant_id = ? "
                        "AND status = 'Approved'", (db.current_tenant(),))
    except Exception:
        return out
    for r in rows:
        veh = r.get("vehicle_type")
        if not veh:
            continue
        q = float(r.get("quantity") or 0)
        if q <= 0:
            continue
        payload = float(derived.payload_for(veh, factors)[0] or 0)
        if r.get("unit") == "vehicles":
            n = derived._ceil(q)
        else:
            try:
                t = derived.tonnes_of(q, {"unit": r.get("unit"), "material_type": r.get("material_type"),
                                          "vehicle_type": veh, "payload_t": payload}, factors)
            except Exception:
                continue
            n = derived._ceil(t / payload) if payload > 0 else 0
        d = out.setdefault(r["route_id"], {})
        d[veh] = d.get(veh, 0) + n
    return out


def pick_lorry(rid, ctx, profiles):
    """(lorry, basis): N2, the lorry type the route's Approved loads mostly use (ties: the lower name), among the types
    with a stored line; else route_compare.PROFILE where stored; else the first stored type."""
    loads = {v: n for v, n in (ctx.loads.get(rid) or {}).items() if v in profiles and n > 0}
    if loads:
        best = sorted(loads, key=lambda v: (-loads[v], v))[0]
        return best, "approved loads"
    if not profiles:
        return None, "no stored line"
    if route_compare.PROFILE in profiles:
        return route_compare.PROFILE, "no approved loads"
    return sorted(profiles)[0], "no approved loads"


def history_state(rid, prints, computed, ctx):
    """'current', 'out_of_date' or 'not_fetched' for this route's collision counts. The counts are measured on the lines
    themselves, so what can go stale is only WHICH collisions the fetch kept: those within 250 m of the lines it searched.
    With the fetch's own fingerprints: out of date when the route now holds a line the fetch did not search, under any
    option number (a Make primary swaps numbers, not lines: current). For a fetch made before 16 Nov (no fingerprints
    kept): out of date when a line of the route was routed after the fetch. A line the fetch searched that has since
    gone does not matter (its collisions are kept, just not read)."""
    if not ctx.fetched:
        return "not_fetched"
    searched = ctx.searched_lines(rid)
    if searched is not None:
        now = {p for v in prints.values() for p in v}
        return "current" if now <= searched else "out_of_date"
    if any(t is not None and t > ctx.fetched_at for t in computed):
        return "out_of_date"
    return "current"


# --------------------------------------------------------------------------- #
#  One option's counts                                                         #
# --------------------------------------------------------------------------- #
def _places(legs, ctx):
    """{kind: how many} of the community features within route_compare.NEAR_M[kind] of a round trip's lines (each place
    once). The rule of route_compare.near_counts, on these lines only."""
    out = {k: 0 for k in route_compare.KINDS}
    pts = [p for l in legs for p in l]
    if not pts:
        return out
    pad = 0.005
    box = (min(p[0] for p in pts) - pad, min(p[1] for p in pts) - pad, max(p[0] for p in pts) + pad,
           max(p[1] for p in pts) + pad)
    idx = collisions.RouteIndex([("o", community._thin(l)) for l in legs], [])
    for kind, fpts, fb in ctx.features:
        if fb[2] < box[0] or fb[0] > box[2] or fb[3] < box[1] or fb[1] > box[3]:
            continue
        best = None
        for p in fpts:
            d = idx.near(p[0], p[1])[0].get("o")
            if d is not None and (best is None or d < best):
                best = d
        if best is not None and best <= route_compare.NEAR_M[kind]:
            out[kind] += 1
    return out


def count_on_lines(recs, legs):
    """{"all", "goods"}: the collisions of `recs` within collisions.ON_ROUTE_M of any of these lines, each collision once.
    Measured from the record's own position to the lines thinned as the fetch thins them (community._thin) on the
    fetch's index (collisions.RouteIndex), so a distance here is the one the fetch would have stored for that line."""
    n = {"all": 0, "goods": 0}
    legs = [community._thin(l) for l in legs if l and len(l) >= 2]
    if not legs:
        return n
    idx = collisions.RouteIndex([(str(i), l) for i, l in enumerate(legs)], [], route_m=collisions.ON_ROUTE_M, site_m=0)
    for c in recs:
        lon, lat = c.get("lon"), c.get("lat")
        if lon is None or lat is None or not idx.in_box(float(lon), float(lat)):
            continue
        if idx.near(float(lon), float(lat))[0]:
            n["all"] += 1
            n["goods"] += 1 if c.get("goods") else 0
    return n


def measures(rid, row, lines, lorry, ctx):
    """The counts of one costed pair (a route_analysis row): both legs' lines, km, minutes, trips, carbon, busy-hour
    cycles, collisions on the road, left turns, cycle routes, places."""
    la, ra = int(row["alt_index"]), row.get("return_alt_used")
    legs = [lines.get((lorry, "loaded", la))]
    if ra is not None:
        legs.append(lines.get((lorry, "return", int(ra))))
    legs = [l for l in legs if l and len(l) >= 2]
    left = sum(len(collisions.left_turns(ctx.proj, l, ctx.grid)) for l in legs)
    meets = beside = None
    if ctx.grid is not None:
        meets, beside_m = 0, 0
        for l in legs:
            cy = collisions.cycle_along(ctx.proj, l, ctx.grid)
            meets += len(cy["meets"])
            beside_m += len(cy["beside_m"]) * 10
        beside = round(beside_m / 1000.0, 2)
    places = _places(legs, ctx)
    # the option numbers the pair is stored under (an older fetch's "searched" list is by number) and its lines' prints
    keys = {collisions.route_key(rid, la)} | ({collisions.route_key(rid, int(ra))} if ra is not None else set())
    import here_routing
    col = count_on_lines(ctx.records.get(rid, ()), legs)
    hrs = row.get("hours") or {}
    return {"loaded_alt": la, "return_alt": (int(ra) if ra is not None else None), "keys": sorted(keys),
            "prints": sorted({here_routing._fingerprint(l) for l in legs}),
            "km": round(float(row.get("total_km") or 0), 2),
            "drive_min": round((float(row.get("loaded_hr") or 0) + float(row.get("return_hr") or 0)) * 60, 1),
            "cycle_min": round(float(row.get("cycle_hr") or 0) * 60, 1),
            "trips": int(row.get("trips_per_day") or 0), "co2_kg": float(row.get("co2_kg_per_trip") or 0),
            "busy_min": {h: (round(hrs[h] * 60, 1) if hrs.get(h) is not None else None) for h in BUSY_HOURS},
            "collisions": col["all"], "goods": col["goods"],
            "left_turns": left, "cycle_meets": meets, "cycle_beside_km": beside,
            "places": sum(places[k] for k in DECIDING_KINDS), "by_kind": places,
            "shown": {k: places[k] for k in SHOWN_KINDS}}


# --------------------------------------------------------------------------- #
#  One route                                                                   #
# --------------------------------------------------------------------------- #
def _limit_words(L):
    try:
        import limits
        w = limits.headline(L)
    except Exception:
        w = f"{L.get('kind')} {L.get('value')}"
    if L.get("exceptions"):
        w += f" ({str(L['exceptions']).lower()}: a lorry may use it to reach premises on it)"
    return w


#: a limit as a person names it inside a sentence, no leading capital: "7.5 t limit", "4.2 m height limit" (17 Nov: the
#: card's third draft reads "The diversion in use meets a 7.5 t limit below this lorry.")
_SHORT_NOUN = {"weight": "", "height": "height", "width": "width", "axle": "axle"}


def limit_short(L):
    """'7.5 t limit', '4.2 m height limit', '2.5 m width limit', '10 t axle limit' (limits.fmt_value's figures)."""
    kind, value = L.get("kind"), L.get("value")
    noun = _SHORT_NOUN.get(kind, str(kind or "").lower())
    if value is None:
        return f"{noun or 'weight'} limit"
    try:
        import limits
        fig = limits.fmt_value(kind, value)
    except Exception:
        fig = f"{value:g}" if isinstance(value, (int, float)) else str(value)
    return f"{fig} {noun} limit".replace("  ", " ")


#: 17 Nov 2026 (Q1): an added limit's sentence names at most this many roads, then "N more"
ROADS_NAMED = 3


def _article(fig):
    """'a' or 'an' before a limit's figure as it is read aloud: an 8 t, an 11 t, an 18 t limit."""
    whole = str(fig).strip().split(" ")[0].split(".")[0]
    return "an" if whole[:1] == "8" or whole in ("11", "18") else "a"


def _road_of(L):
    """The road a stored limit is on as a person names it (limits.headline's rule: its name, else its number), or None."""
    w = " ".join(str(L.get("name") or L.get("ref") or "").split())
    return w or None


def _roads_words(named, unnamed, k):
    """'Syston Road, Cossington Lane, Valley Road and unnamed roads': the first k named roads (most stretches first),
    then 'N more', then the unnamed ones; with k = 0, '6 named roads and unnamed roads'."""
    parts = [n for n, _c in named[:k]]
    rest = len(named) - len(parts)
    if rest and parts:
        parts.append(f"{rest} more")
    elif rest:
        parts.append(f"{rest} named road{'s' if rest != 1 else ''}")
    if unnamed:
        parts.append("an unnamed road" if unnamed == 1 else "unnamed roads")
    return _join(parts)


def added_words(added, max_words=None):
    """The one reason for the lorry limits an option ADDS, road by road (17 Nov 2026, Q1; John: "Yes, as recommended"):

      it adds 7.5 t limits, except for access, on Syston Road, Cossington Lane, Valley Road and unnamed roads
      it adds a 7.5 t limit, except for access, on Narborough Road South (return leg)
      it adds a 7.5 t limit, except for access, on Mill Lane and a 4.2 m height limit on Station Road

    `added`: the option's added_limits ({"leg", "source", "ext_id", "kind", "short", "road", "except_for_access"}).
    Each road once however many stored stretches of it the option runs; a road is one limit, so "limits" only where
    there is more than one road. At most ROADS_NAMED roads named, then "N more"; unnamed roads last. The legs are said
    once, at the end, where every road is met on the same leg or legs, and left out where they differ (each stretch's
    leg stays in added_limits and in the file's section A). Several kinds or figures of limit: a clause each. Never over
    max_words (SHORT_MAX): the first of these that fits: the roads named 3, 2, 1, then counted; for several kinds,
    the kinds listed with the roads pooled; last, "it adds limits below this lorry on N named roads". A fragment
    (no capital, no full stop), as the reason for a closed area is: the card and the file end it."""
    max_words = SHORT_MAX if max_words is None else max_words
    if not added:
        return ""
    groups, order = {}, []
    for a in added:
        key = (a.get("short") or limit_short({"kind": a.get("kind"), "value": None}), bool(a.get("except_for_access")))
        if key not in groups:
            groups[key] = {"stretches": {}, "roads": {}}
            order.append(key)
        g = groups[key]
        ident = (a.get("source"), a.get("ext_id"), a.get("kind"))
        g["stretches"].setdefault(ident, set()).add(a.get("leg"))
        road = a.get("road")
        r = g["roads"].setdefault((road or "").lower(), {"name": road, "ids": set(), "legs": set()})
        r["ids"].add(ident)
        r["legs"].add(a.get("leg"))
    order.sort(key=lambda k: (-len(groups[k]["stretches"]), k[0], k[1]))
    G = []
    for key in order:
        g = groups[key]
        named = sorted(((r["name"], len(r["ids"])) for k, r in g["roads"].items() if k),
                       key=lambda x: (-x[1], x[0].lower()))
        unnamed = len(g["roads"][""]["ids"]) if "" in g["roads"] else 0
        G.append({"short": key[0], "exc": key[1], "named": named, "unnamed": unnamed,
                  "plural": (len(named) + unnamed) > 1})
    # the legs, once: only where every road is met on the same leg or legs
    leg_sets = {frozenset(r["legs"]) for g in groups.values() for r in g["roads"].values()}
    legs = _legs_words(next(iter(leg_sets))) if len(leg_sets) == 1 and None not in next(iter(leg_sets)) else ""

    def clause(g, k):
        what = (g["short"] + "s") if g["plural"] else f"{_article(g['short'])} {g['short']}"
        return what + (", except for access," if g["exc"] else "") + " on " + _roads_words(g["named"], g["unnamed"], k)

    def fits(line):
        return len(line.split()) <= max_words

    for k in (ROADS_NAMED, 2, 1, 0):
        cs = [clause(g, k) for g in G]
        body = cs[0] if len(cs) == 1 else " and ".join(cs) if len(cs) == 2 else "; ".join(cs[:-1]) + "; and " + cs[-1]
        line = "it adds " + body + legs
        if fits(line):
            return line
    # several kinds that do not fit a clause each: the kinds listed, the roads pooled
    pooled = {}
    for g in groups.values():
        for k, r in g["roads"].items():
            p = pooled.setdefault(k, {"name": r["name"], "ids": set()})
            p["ids"] |= r["ids"]
    named = sorted(((p["name"], len(p["ids"])) for k, p in pooled.items() if k), key=lambda x: (-x[1], x[0].lower()))
    unnamed = len(pooled[""]["ids"]) if "" in pooled else 0
    figs = _join([g["short"][:-len(" limit")] + (" (except for access)" if g["exc"] else "") for g in G])
    for k in (ROADS_NAMED, 2, 1, 0):
        line = f"it adds {figs} limits on " + _roads_words(named, unnamed, k) + legs
        if fits(line):
            return line
    return "it adds limits below this lorry on " + _roads_words(named, unnamed, 0) + legs


def _ruled_out(opt_legs, use_legs, lorry, ctx):
    """[reason words] and [added limits] for one option: a routing zone in force it crosses; a lorry limit below the lorry
    it ADDS over the line in use on the same leg (N1), said road by road (added_words)."""
    reasons, added = [], []
    crossed = {}                     # each zone named once, with the legs that cross it (16 Nov: it was said a leg)
    for leg, line in opt_legs.items():
        if not line:
            continue
        for i, z in enumerate(ctx.zones_on):
            try:
                hit = zones.line_hits_geometry(line, z["geometry"])
            except Exception:
                hit = False
            if hit:
                crossed.setdefault(z.get("id") or i, [z, []])[1].append(leg)
    for z, legs in crossed.values():
        until = z.get("ends_on")
        reasons.append(f"it crosses {z.get('name') or 'a closed area'}, closed"
                       + (f" until {date_words(until)}" if until else "") + _legs_words(legs))
    if ctx.lims:
        by_key = {(L.get("source"), L.get("ext_id"), L.get("kind")): L for L in ctx.lims}
        for leg, line in opt_legs.items():
            if not line:
                continue
            new = route_choice._below_keys(line, lorry, leg, ctx.lims) - route_choice._below_keys(
                use_legs.get(leg), lorry, leg, ctx.lims)
            for k in sorted(new, key=lambda x: tuple(str(v) for v in x)):
                L = by_key.get(k) or {"kind": k[2], "value": None}
                added.append({"leg": leg, "source": k[0], "ext_id": k[1], "kind": k[2], "words": _limit_words(L),
                              "except_for_access": bool(L.get("exceptions")), "short": limit_short(L),
                              "road": _road_of(L)})
        if added:
            # 17 Nov 2026 (Q1): one reason, road by road. It was a clause a stored stretch, each with the 13-word
            # "except for access" note: 361 words for the 16 stretches R011's Alt 2 adds on four roads
            reasons.append(added_words(added))
    return reasons, added


def in_use_limits(use_legs, lorry, ctx):
    """[{"words", "legs"}]: each stored lorry limit BELOW the lorry that the line in use ITSELF meets (16 Nov evening,
    John's yes to the third draft: R027's diversion runs a 7.5 t road), by the one matching rule (route_choice._below_keys,
    so a limit limits.site_allowed allows, the site being on that road, is not listed). "legs": "loaded", "return" or
    "both". Reported only: the rule still compares every option against the line in use and its answer does not change."""
    if not ctx.lims:
        return []
    by_key = {(L.get("source"), L.get("ext_id"), L.get("kind")): L for L in ctx.lims}
    legs_of = {}
    for leg in ("loaded", "return"):
        line = use_legs.get(leg)
        if not line:
            continue
        for k in route_choice._below_keys(line, lorry, leg, ctx.lims):
            legs_of.setdefault(k, []).append(leg)
    out = []
    for k in sorted(legs_of, key=lambda x: tuple(str(v) for v in x)):
        L = by_key.get(k) or {"kind": k[2], "value": None}
        ls = legs_of[k]
        out.append({"words": _limit_words(L), "short": limit_short(L), "legs": "both" if len(set(ls)) > 1 else ls[0],
                    "kind": k[2], "except_for_access": bool(L.get("exceptions"))})
    return out


#: trade_short: the "Planner to decide" answer's reason in one line, said as FACTS (24 Nov 2026, the Routes page rethink,
#: Q8; John: "Yes, as recommended"): "Alt 1: fewer collisions; more places and carbon; slower; cycle routes mixed." The
#: option's name, a colon, then the parts joined by "; " in this order: collisions (the rule's own "fewer collisions" /
#: "more collisions", "involving an HGV" where it is the HGV count that is clear), what is fewer or less, what is more,
#: "quicker" or "slower" (and the busy hours where they go another way), the measures that are mixed, then the N5 words.
#: It bends the 16 Nov third draft's "Alt 2 is ahead on cycle routes and carbon, behind on places and time." ("ahead on",
#: "behind on" and "trades" are in no line now). Collisions keep John's plain-words decision (R5, 16 Oct): a fact, never
#: better or worse. The long `trade` (with its counts) stays for "All figures" and the file. No counts, no "but". Levels,
#: the first that keeps the line within SHORT_MAX words: 0 everything; 1 the HGV collisions left out where all
#: collisions are said; 2 as 1, and the mixed measures left out (they are in the long line). The busy hours are said
#: only where they go another way from time (the 16 Nov level 1, now always: "slower; slower in the busy hours" said it
#: twice).
SHORT_MAX = 25
#: the plain measure names, in the order they are listed
SHORT_HEADS = (("cycle", "cycle routes"), ("community", "places"), ("time", "time"), ("busy", "peak hours"),
               ("carbon", "carbon"))
#: the measures that go both ways are said last, "; cycle routes mixed" (John's yes to Q8, 24 Nov): change the word
#: here, or set "" to leave mixed measures out
SHORT_MIXED = "mixed"
#: the HGV words of a collision count (24 Nov 2026, Q9: it read "goods-vehicle"; CLOCS's "collision involving an HGV")
HGV_WORDS = "involving an HGV"


def _short_line(o, level):
    pt, hd = o["parts"], o["heads"]
    v_of = {"cycle": pt.get("cycle"), "community": pt.get("community"), "time": hd.get("time"),
            "busy": hd.get("busy"), "carbon": hd.get("carbon")}
    fewer, more, mixed = [], [], []
    less_carbon = False
    for key, name in SHORT_HEADS:
        v = v_of[key]
        if key in ("time", "busy"):
            if v == MIXED and not (key == "busy" and v_of["time"] == MIXED):
                mixed.append(name)
            continue
        if v == 1:
            if key == "carbon":
                less_carbon = True
            else:
                fewer.append(name)
        elif v == -1:
            more.append(name)
        elif v == MIXED:
            mixed.append(name)
    parts = []
    c, g = pt.get("collisions"), pt.get("goods")
    coll = []
    if c in (1, -1):
        coll.append("fewer collisions" if c == 1 else "more collisions")
    if g in (1, -1) and g != c and not (level >= 1 and c in (1, -1)):
        word = "fewer" if g == 1 else "more"
        coll.append(f"{word} {HGV_WORDS}" if coll else f"{word} collisions {HGV_WORDS}")
    if coll:
        parts.append(_join(coll))
    less = ", ".join(x for x in (("fewer " + _join(fewer)) if fewer else "", "less carbon" if less_carbon else "") if x)
    if less:
        parts.append(less)
    if more:
        parts.append("more " + _join(more))
    t, b = v_of["time"], v_of["busy"]
    tw = {1: "quicker", -1: "slower"}
    time_words = [tw[t]] if t in tw else []
    if b in tw and b != t:
        time_words.append(f"{tw[b]} in the peak hours")
    if time_words:
        parts.append(", ".join(time_words))
    if mixed and SHORT_MIXED and level < 2:
        parts.append(f"{_join(mixed)} {SHORT_MIXED}")
    if o.get("n5") and hd.get("time") not in (-1, MIXED):
        parts.append(N5_WORDS)
    name = o["label"]
    # nothing clearly better or worse (a "Planner to decide" option always has both; kept so the line is never empty)
    return f"{name}: " + ("; ".join(parts) if parts else "the same on every measure") + "."


def trade_short(o):
    """'Alt 1: fewer collisions; more places and carbon; slower; cycle routes mixed.' Facts only, no counts, no "but",
    at most SHORT_MAX words: the first of the levels that fits (the last is returned whatever its length; the harness
    pins it)."""
    for level in (0, 1, 2):
        line = _short_line(o, level)
        if len(line.split()) <= SHORT_MAX:
            return line
    return line


def _heads(use, opt, ctx, hist, searched_ok):
    """The parts of People and the four heads for one option against the line in use."""
    counted = hist == "current" and searched_ok
    parts = {"collisions": clearly(use["collisions"], opt["collisions"]) if counted else None,
             "goods": clearly(use["goods"], opt["goods"]) if counted else None}
    cyc = {"left_turns": step(opt["left_turns"] - use["left_turns"], LEFT_TURNS),
           "cycle_meets": (step(opt["cycle_meets"] - use["cycle_meets"], CYCLE_MEETS)
                           if opt["cycle_meets"] is not None and use["cycle_meets"] is not None else None),
           "cycle_beside_km": (step(round(opt["cycle_beside_km"] - use["cycle_beside_km"], 2), BESIDE_KM)
                               if opt["cycle_beside_km"] is not None and use["cycle_beside_km"] is not None else None)}
    cycle_part = mix(cyc.values())
    place_part = step(opt["places"] - use["places"], PLACES)
    parts["cycle"] = cycle_part if ctx.community_all else None
    parts["community"] = place_part if ctx.community_all else None
    tol = max(TIME_MIN, TIME_PCT * use["drive_min"])
    dt, dtrips = opt["cycle_min"] - use["cycle_min"], opt["trips"] - use["trips"]
    t_ahead, t_behind = (dt <= -tol or dtrips > 0), (dt >= tol or dtrips < 0)
    time = MIXED if (t_ahead and t_behind) else 1 if t_ahead else -1 if t_behind else 0
    busy_steps = {}
    for h in BUSY_HOURS:
        a, u = opt["busy_min"].get(h), use["busy_at"].get(h)
        busy_steps[h] = step(round(a - u, 1), tol) if (a is not None and u is not None) else None
    carbon = None
    if use["co2_kg"] > 0:
        c = (opt["co2_kg"] - use["co2_kg"]) / use["co2_kg"]
        carbon = 1 if c <= -CARBON_PCT else -1 if c >= CARBON_PCT else 0
    heads = {"people": mix(parts.values()), "time": time, "busy": mix(busy_steps.values()), "carbon": carbon}
    return heads, parts, {"cycle_measures": cyc, "cycle_part": cycle_part, "community_part": place_part,
                          "busy_hours": busy_steps, "time_tolerance_min": round(tol, 1), "time_gap_min": round(dt, 1),
                          # 25 Nov 2026 (the schedule): the two halves of the time head, as the rule tested them
                          "time_rows": {"round_trip": 1 if dt <= -tol else -1 if dt >= tol else 0,
                                        "trips": (dtrips > 0) - (dtrips < 0)}}


def _pcts(use, opt):
    return {"left_turns": pct(opt["left_turns"], use["left_turns"], PCT_BASE_MIN),
            "cycle_meets": pct(opt["cycle_meets"], use["cycle_meets"], PCT_BASE_MIN),
            "cycle_beside_km": pct(opt["cycle_beside_km"], use["cycle_beside_km"], PCT_BASE_KM),
            "places": pct(opt["places"], use["places"], PCT_BASE_MIN)}


def _pct_words(p, fewer="fewer", more="more"):
    return "" if p is None else f" ({abs(p)} % {fewer if p < 0 else more})" if p else " (the same)"


def sentences(o, use, ctx, hist):
    """The fixed sentences for one option against the line in use (Q2: the rule writes, fixed words)."""
    name, p, out = o["label"], o["pct"], []
    if hist == "current" and o["searched"]:
        for key, tail in (("collisions", ""), ("goods", " " + HGV_WORDS)):
            v = o["parts"].get(key)
            a, u = o["counts"][key], use[key]
            if v == 1:
                out.append(f"{name} had fewer collisions{tail} on it: {a} against {u} on the route in use, {ctx.period}.")
            elif v == -1:
                out.append(f"{name} had more collisions{tail} on it: {a} against {u} on the route in use, {ctx.period}.")
            else:
                out.append(f"{name} had {a} collision{'' if a == 1 else 's'}{tail} on it against {u} on the route in use, "
                           f"{ctx.period}.")
    elif hist == "out_of_date":
        out.append(STALE_WORDS)
    elif hist == "not_fetched":
        out.append(NO_HISTORY_WORDS)
    c = o["counts"]
    cyc = [f"makes {c['left_turns']} left-hand turns against {use['left_turns']}{_pct_words(p['left_turns'])}"]
    if c["cycle_meets"] is not None:
        cyc.append(f"meets a cycle route {c['cycle_meets']} times against {use['cycle_meets']}"
                   f"{_pct_words(p['cycle_meets'])}")
        du = unit_of(ctx)
        cyc.append(f"runs {_n(in_unit(c['cycle_beside_km'], du), 2)} {du} beside one against "
                   f"{_n(in_unit(use['cycle_beside_km'], du), 2)} {du}{_pct_words(p['cycle_beside_km'], 'less', 'more')}")
    out.append("A round trip " + _join(cyc) + ".")
    out.append(f"It passes {c['places']} schools, hospitals and health centres within {PLACES_M} m against "
               f"{use['places']}{_pct_words(p['places'])}.")
    if not ctx.community_all:
        out.append(NOT_FETCHED_WORDS)
    out.append(f"A round trip takes {_n(c['cycle_min'])} min against {_n(use['cycle_min'])} min, and a lorry fits "
               f"{c['trips']} trips a day against {use['trips']}.")
    busy = [f"at {h}, {_n(c['busy_min'][h])} min against {_n(use['busy_at'][h])}" for h in BUSY_HOURS
            if c["busy_min"].get(h) is not None and use["busy_at"].get(h) is not None]
    if busy:
        out.append("Setting off " + "; ".join(busy) + ".")
    out.append(f"Carbon is {_n(c['co2_kg'])} kg {CO2E} a trip against {_n(use['co2_kg'])} kg.")
    if o["n5"]:
        du = unit_of(ctx)
        out.append(f"{name} is {N5_WORDS} ({_n(in_unit(use['km'] - c['km'], du), 2)} {du} less, "
                   f"{_n(abs(half_min(use['drive_min'], c['drive_min'])))} min more driving a round trip), so it is "
                   f"never suggested.")
    return out


#: N5 in words, once: never "shorter but slower" (a trade line already carries its own "but")
N5_WORDS = "a shorter road that takes longer"


def _gains_losses(o, use, with_time=True, unit="km"):
    """([what the option gains], [what it gives up]) in words, for the why and the trade line. with_time=False leaves the
    round-trip time out (the why says it first, so it is said once). `unit`: the organisation's distance unit (unit_of)."""
    c, gains, losses = o["counts"], [], []
    pt = o["parts"]
    for key, what in (("collisions", "collisions"), ("goods", "collisions " + HGV_WORDS)):
        if pt.get(key) == 1:
            gains.append(f"fewer {what} on it ({c[key]} against {use[key]})")
        elif pt.get(key) == -1:
            losses.append(f"more {what} on it ({c[key]} against {use[key]})")
    for key, what in (("left_turns", "left-hand turns"), ("cycle_meets", "cycle routes met")):
        v = o["detail"]["cycle_measures"].get(key)
        if pt.get("cycle") is None or v is None:
            continue
        d = c[key] - use[key]
        if v == 1:
            gains.append(f"{-d} fewer {what}")
        elif v == -1:
            losses.append(f"{d} more {what}")
    v = o["detail"]["cycle_measures"].get("cycle_beside_km")
    if pt.get("cycle") is not None and v in (1, -1):
        d = in_unit(round(c["cycle_beside_km"] - use["cycle_beside_km"], 2), unit)
        (gains if v == 1 else losses).append(f"{_n(abs(d), 2)} {unit} {'less' if v == 1 else 'more'} beside a cycle route")
    if pt.get("community") in (1, -1):
        d = c["places"] - use["places"]
        (gains if d < 0 else losses).append(f"{abs(d)} {'fewer' if d < 0 else 'more'} schools, hospitals and health "
                                            f"centres passed")
    dt = half_min(use["cycle_min"], c["cycle_min"])         # 17 Nov 2026 (Q7): halves, as everywhere
    time_loss = with_time and o["heads"]["time"] in (-1, MIXED) and dt > 0
    if with_time and o["heads"]["time"] in (1, MIXED) and dt < 0:
        gains.append(f"{_n(-dt)} min quicker a round trip")
    if time_loss:
        losses.append(f"{_n(dt)} min more a round trip")
    if c["trips"] > use["trips"]:
        gains.append(f"{c['trips']} trips a day, not {use['trips']}")
    elif c["trips"] < use["trips"]:
        losses.append(f"a lorry fits {c['trips']} trips a day, not {use['trips']}")
    busy = {1: [], -1: []}
    for h, v in o["detail"]["busy_hours"].items():
        if v in (1, -1):
            busy[v].append((h, _n(abs(half_min(use["busy_at"][h], c["busy_min"][h])))))
    for v, hs in busy.items():
        word = "quicker" if v == 1 else "more"
        if len(hs) == 1:
            (gains if v == 1 else losses).append(f"{hs[0][1]} min {word} setting off at {hs[0][0]}")
        elif hs:
            # both busy hours in ONE phrase, so "min quicker setting off at" is not said twice
            (gains if v == 1 else losses).append(f"{word} setting off at " + _join([f"{h} ({d} min)" for h, d in hs]))
    if o["heads"]["carbon"] in (1, -1):
        d = round(c["co2_kg"] - use["co2_kg"], 1)
        (gains if d < 0 else losses).append(f"{_n(abs(d))} kg {CO2E} {'less' if d < 0 else 'more'} a trip")
    if o["n5"] and not time_loss:
        # said once: where the longer round trip is already a loss above, the N5 words would say it again
        losses.append(f"it is {N5_WORDS}")
    return gains, losses


def _why_suggested(o, use, unit="km"):
    """'4 min quicker a round trip, with 5 fewer left turns.' Time first when the option is quicker or the same. When
    its round trip is LONGER (17 Nov 2026, Q5; John: "Yes, as recommended") the why opens with what it gains: '5 fewer
    left turns and 8.2 kg CO₂e less a trip, for 2 min longer a round trip.' (a suggestion that opened on its cost read
    as a warning). The minutes to the nearest half (Q7)."""
    gains, _ = _gains_losses(o, use, with_time=False, unit=unit)
    dt = half_min(use["cycle_min"], o["counts"]["cycle_min"])
    if dt == 0:
        first = "About the same time a round trip"
    else:
        first = f"{_n(abs(dt))} min " + ("longer" if dt > 0 else "quicker") + " a round trip"
    if dt > 0 and gains:
        said = _join(gains)
        return said[:1].upper() + said[1:] + ", for " + first[:1].lower() + first[1:] + "."
    return first + (", with " + _join(gains) if gains else "") + "."


def evaluate(rid, ctx):
    """The answer for one route on ctx.day (see the module's docstring). Read only; no outside call."""
    route = ctx.routes.get(rid)
    if not route:
        return None
    lines, prints, computed = ctx.route_lines(rid)
    profiles = sorted({k[0] for k in lines})
    lorry, basis = pick_lorry(rid, ctx, profiles)
    loc = lambda i: (ctx.locs.get(i) or {}).get("name") or i
    out = {"route": rid, "from": loc(route.get("origin_id")), "to": loc(route.get("dest_id")), "day": ctx.day.isoformat(),
           "lorry": lorry, "lorry_name": (conversions.vehicle_label(ctx.factors, lorry) if lorry else None),
           "lorry_basis": basis, "other_lorries": [p for p in profiles if p != lorry],
           "answer": KEEP, "option": None, "alt": None, "why": None, "trade": None, "trade_short": None,
           "trade_also": [], "held_back": None, "in_use_limits": [], "closures": [], "closures_more": None,
           "sentences": [], "options": [], "in_use": None, "busy_roads": [], "lines": [],
           "checks": {"limits_held": bool(ctx.lims), "community_all_options": ctx.community_all}}
    # finding 5: do the lorry types' lines differ on any (leg, option)? Every count here is on the chosen lorry's own
    # lines (16 Nov evening); route_compare's table still pools collisions by option number, so this says where they part
    by_lo = {}
    for (p, leg, alt), l in lines.items():
        by_lo.setdefault((leg, alt), set()).add((len(l), tuple(l[0][:2]), tuple(l[-1][:2]), tuple(l[len(l) // 2][:2])))
    out["lines_differ_by_lorry"] = any(len(v) > 1 for v in by_lo.values())
    hist = history_state(rid, prints, computed, ctx)
    out["checks"]["collision_history"] = hist
    if not lorry:
        out["why"] = "No line of this route is worked out yet."
        return out
    # the route in use on this day, per leg (4, point 4)
    in_use = {}
    for leg in ("loaded", "return"):
        ch = route_choice.choice_on(rid, lorry, leg, ctx.day, rows=ctx.choice_rows)
        alt = int(ch["alt_index"]) if ch and ch.get("status") == "in_use" else 0
        if (lorry, leg, alt) not in lines:
            alt = 0
        in_use[leg] = {"alt": alt, "label": label(alt), "why": ("diversion" if alt else "main route"),
                       "zones": [z for z in ((ch or {}).get("reason_ref") or "").split(",") if z] if ch else [],
                       "status": (ch or {}).get("status"), "until": (ch or {}).get("ends_on")}
    use_pair = (in_use["loaded"]["alt"], in_use["return"]["alt"])
    out["in_use"] = dict(in_use, pair=list(use_pair))
    busy_pair = {}
    for h in BUSY_HOURS:
        m = int(h[:2]) * 60 + int(h[3:])
        busy_pair[h] = (route_choice.busy_alt_at(rid, lorry, "loaded", ctx.busy_day, m, rows=ctx.choice_rows),
                        route_choice.busy_alt_at(rid, lorry, "return", ctx.busy_day, m, rows=ctx.choice_rows))
        if busy_pair[h] != use_pair:
            out["busy_roads"].append({"hour": h, "pair": list(busy_pair[h]), "label": label(busy_pair[h][0] or busy_pair[h][1])})
    here_alts = sorted(a for (p, leg, a) in lines if p == lorry and leg == "loaded" and a <= MAX_HERE_ALT)
    cands = [a for a in here_alts if (a, a) != use_pair]
    pairs = []
    for pr in [use_pair] + [(a, a) for a in cands] + list(busy_pair.values()):
        if pr not in pairs:
            pairs.append(pr)
    ana = network.route_analysis(rid, profiles=[lorry], pre=ctx.pre, pairs=pairs)
    try:
        import hour_times
        ana = hour_times.attach(ana)
    except Exception:
        pass
    rows = {(r["alt_index"], r.get("return_alt_index")): r for r in (ana.get("rows") or []) if r.get("profile") == lorry}
    if use_pair not in rows:
        out["why"] = "The route in use has no costed line for this lorry."
        return out
    memo = {}

    def meas(pr):
        if pr not in memo:
            memo[pr] = measures(rid, rows[pr], lines, lorry, ctx)
        return memo[pr]
    use = dict(meas(use_pair))
    use["busy_at"] = {h: (meas(busy_pair[h])["busy_min"].get(h) if busy_pair[h] in rows else None) for h in BUSY_HOURS}
    out["counts_in_use"] = {k: use[k] for k in ("km", "drive_min", "cycle_min", "trips", "co2_kg", "collisions", "goods",
                                                "left_turns", "cycle_meets", "cycle_beside_km", "places", "shown")}
    out["counts_in_use"]["busy_min"] = use["busy_at"]
    use_legs = {"loaded": lines.get((lorry, "loaded", use_pair[0])), "return": lines.get((lorry, "return", use_pair[1]))}
    out["in_use_limits"] = in_use_limits(use_legs, lorry, ctx)
    searched_lines = ctx.searched_lines(rid)

    def was_searched(m):
        # were this pair's lines searched by the last fetch? By line where it kept fingerprints, else by option number
        if searched_lines is not None:
            return set(m["prints"]) <= searched_lines
        return ctx.searched is None or set(m["keys"]) <= ctx.searched
    use_searched = was_searched(use)
    for a in cands:
        if (a, a) not in rows:
            continue
        m = meas((a, a))
        opt_legs = {"loaded": lines.get((lorry, "loaded", m["loaded_alt"]))}
        if m["return_alt"] is not None:
            opt_legs["return"] = lines.get((lorry, "return", m["return_alt"]))
        reasons, added = _ruled_out(opt_legs, use_legs, lorry, ctx)
        searched = use_searched and was_searched(m)
        out["options"].append(option_entry(a, m, use, ctx, hist, reasons, added, searched))
    _answer(out, use, ctx, hist)
    out["lines"] = line_labels(out, lines, lorry, use, use_pair)
    # 25 Nov 2026 (closures, Q5 / Q6): REPORTED after the answer is made; nothing above reads it
    out["closures"] = closures(rid, lorry, lines, use_pair, in_use, out["options"], ctx)
    out["closures_more"] = closures_more(out["closures"])
    return out


# --------------------------------------------------------------------------- #
#  The closures over a route's lines (25 Nov 2026)                             #
# --------------------------------------------------------------------------- #
#: 25 Nov 2026 (the Routes page rethink, card 3; John: "Yes, as recommended" to Q5 and Q6). REPORTED only, as
#: `in_use_limits` is: every routing closure (a dated zone that affects routing, route_choice.dated_zones(), the same set
#: _ruled_out reads) that a line of the route runs through and that is in force on the rule's day or starts after it; an
#: ended one is left out. The rule writes both halves a person reads: the head ("Closure in force", "Closure planned",
#: "Closure planned on Alt 1") and the line ("A47 at the new Tilton junction · until 17 Dec 2027 · the diversion is in
#: use"). Q6: a closure planned later changes nothing in the answer (the harness compares every route's answer, option
#: and reasons with this off and on). An advisory zone (a works area, a closure "for information") gets no entry: it
#: changes no route.
CLOSURE_IN_FORCE = "Closure in force"
CLOSURE_PLANNED = "Closure planned"
CLOSURE_PLANNED_ON = "Closure planned on "
CLOSURE_DIVERSION_IN_USE = "the diversion is in use"
CLOSURE_DIVERTS = "diverts"
#: what the line says for the line in use when its diversion row has no way round (route_choice.PROBLEM; the Routes
#: page's DIV_PROBLEM in the rule's own lower case)
CLOSURE_PROBLEM = {"needs_route": "no diversion yet", "no_way_round": "no road round it",
                   "declined": "kept on the main route"}
#: the card prints at most this many, soonest first, then the rule's "and N more closures"
CLOSURES_SHOWN = 2
#: the harness turns this off to prove the field moves nothing else (Q6)
CLOSURES_ON = True
#: config.KM_PER_MILE (asserted equal; config is not imported at module level here)
KM_PER_MILE = 1.609344


def closure_name(name):
    """A closure's name as the card and the map read it: cut at its first colon ("A47 at the new Tilton junction: HGV
    diversion while the junction is built" -> "A47 at the new Tilton junction"; the mother session's reading, for John)."""
    s = str(name or "").strip()
    i = s.find(":")
    return (s[:i].strip() if i > 0 else s) or "A closure"


def closure_dates(starts_on, ends_on, in_force):
    """The closure's dates in words: in force "until 17 Dec 2027" (nothing with no end); planned "1–31 Dec 2027",
    "5 Oct – 17 Dec 2027", "5 Oct 2026 – 17 Dec 2027" or "from 1 Dec 2027" (the Routes page's divWhen rule)."""
    s, e = route_choice._d(starts_on), route_choice._d(ends_on)
    if in_force or not s:
        return f"until {date_words(e)}" if e else ""
    if not e:
        return f"from {date_words(s)}"
    m = _MONTHS
    if s.year == e.year and s.month == e.month:
        return f"{s.day}–{e.day} {m[e.month - 1]} {e.year}"
    if s.year == e.year:
        return f"{s.day} {m[s.month - 1]} – {e.day} {m[e.month - 1]} {e.year}"
    return f"{date_words(s)} – {date_words(e)}"


def _js_round(x):
    """Math.round's rule (half up), so a figure here reads as the Diversions table's beside it."""
    return math.floor(x + 0.5)


def _div_leg(period, lorry):
    """The leg the Diversions table reads its figures from (its divLeg): the lorry's loaded leg, else any loaded leg,
    else the first."""
    legs = (period or {}).get("legs") or []
    return (next((l for l in legs if l.get("leg") == "loaded" and l.get("vehicle_profile") == lorry), None)
            or next((l for l in legs if l.get("leg") == "loaded"), None) or (legs[0] if legs else None))


def diversion_words(period, lorry, unit):
    """The Diversions table's own figures for one period, in its own form: "diverts, +2.7 mi · −3 min" (divSigned and
    divMins: the distance to a tenth in the organisation's unit, the minutes whole, the time only where both lines carry
    one); a period with no way round says so (CLOSURE_PROBLEM)."""
    if not period:
        return None
    st = period.get("status")
    if st != "in_use":
        return CLOSURE_PROBLEM.get(st)
    leg = _div_leg(period, lorry) or {}
    km = leg.get("km_delta")
    if km is None:
        return CLOSURE_DIVERTS
    d = float(km) / (KM_PER_MILE if unit == "mi" else 1.0)
    dist = f"{'−' if d < 0 else '+'}{abs(d):.1f} {unit}"
    hr = leg.get("hr_delta")
    if hr is None:
        return f"{CLOSURE_DIVERTS}, {dist}"
    mins = f"{'−' if hr < -1 / 120 else '+'}{_js_round(abs(float(hr)) * 60)} min"
    return f"{CLOSURE_DIVERTS}, {dist} · {mins}"


def _hits(line, z):
    try:
        return bool(line) and zones.line_hits_geometry(line, z["geometry"])
    except Exception:
        return False


def _legs_word(legs):
    legs = sorted(set(legs))
    return "both" if len(legs) > 1 else legs[0]


def closures(rid, lorry, lines, use_pair, in_use, options, ctx):
    """route["closures"]: one entry a routing closure over this route, soonest first (in force, then by its start).
    Each: {"zone", "name" (closure_name), "state" "in_force" | "planned", "whose" "in_use" | "option", "alts" and
    "labels" (the options it lies over; empty for the line in use), "legs" "loaded" | "return" | "both", "starts_on",
    "ends_on", "dates" (closure_dates), "does" (for the line in use: what its diversion does, diversion_words, or
    "the diversion is in use"; None for an option), "head", "line" (name · dates · does, the line as one string for
    a file)}.
    The line in use: a closure over its own lines, or over option 0's while a diversion is in use (the closure the
    diversion goes round). An option: a PLANNED closure over its own lines that the line in use does not meet (one in
    force already rules the option out, and says so in its reason); one entry a closure, naming every option it lies
    over."""
    if not CLOSURES_ON or not lorry:
        return []
    zs = ctx.zones_ahead
    if not zs:
        return []
    legs = ("loaded", "return")
    use = {leg: lines.get((lorry, leg, use_pair[i])) for i, leg in enumerate(legs)}
    main = {leg: lines.get((lorry, leg, 0)) for leg in legs}
    periods = ctx.periods_of(rid)
    unit = ctx.unit
    out, taken = [], set()
    for z in zs:
        zid = z.get("id")
        force = zones.applies_on(z, ctx.day.isoformat())
        on_use = [leg for leg in legs if _hits(use[leg], z)]
        # the closure a diversion in use goes round: it lies over option 0's line, not over the diversion's
        on_main = [leg for leg in legs if use_pair[legs.index(leg)] != 0 and _hits(main[leg], z)]
        if not (on_use or on_main):
            continue
        taken.add(zid)
        dates = closure_dates(z.get("starts_on"), z.get("ends_on"), force)
        rounds = [leg for leg in on_main if (in_use.get(leg) or {}).get("status") == "in_use"
                  and zid in ((in_use.get(leg) or {}).get("zones") or [])]
        if force and rounds and not on_use:
            does = CLOSURE_DIVERSION_IN_USE
        else:
            per = next((p for p in periods if zid in (p.get("zones") or [])), None)
            does = diversion_words(per, lorry, unit)
        name = closure_name(z.get("name"))
        out.append({"zone": zid, "name": name, "state": "in_force" if force else "planned", "whose": "in_use",
                    "alts": [], "labels": [], "legs": _legs_word(on_use + on_main),
                    "starts_on": z.get("starts_on"), "ends_on": z.get("ends_on"), "dates": dates, "does": does,
                    "head": CLOSURE_IN_FORCE if force else CLOSURE_PLANNED,
                    "line": " \u00b7 ".join(x for x in (name, dates, does) if x)})
    for z in zs:
        zid = z.get("id")
        if zid in taken or zones.applies_on(z, ctx.day.isoformat()):
            continue
        alts, labels, olegs = [], [], []
        for o in sorted(options, key=lambda x: x["alt"]):
            ol = {"loaded": lines.get((lorry, "loaded", o["alt"]))}
            if o.get("return_alt") is not None:
                ol["return"] = lines.get((lorry, "return", o["return_alt"]))
            hit = [leg for leg, line in ol.items() if _hits(line, z)]
            if hit:
                alts.append(o["alt"]); labels.append(o["label"]); olegs += hit
        if not alts:
            continue
        name = closure_name(z.get("name"))
        dates = closure_dates(z.get("starts_on"), z.get("ends_on"), False)
        out.append({"zone": zid, "name": name, "state": "planned", "whose": "option", "alts": alts, "labels": labels,
                    "legs": _legs_word(olegs), "starts_on": z.get("starts_on"), "ends_on": z.get("ends_on"),
                    "dates": dates, "does": None, "head": CLOSURE_PLANNED_ON + _join(labels),
                    "line": " \u00b7 ".join(x for x in (name, dates) if x)})
    out.sort(key=lambda c: (c["state"] != "in_force", str(c.get("starts_on") or ""), c["whose"] != "in_use",
                            c["alts"][:1] or [-1]))
    return out


def closures_more(cl):
    """The card's last line when there are more than CLOSURES_SHOWN: "and 1 more closure", "and 2 more closures"."""
    n = len(cl or []) - CLOSURES_SHOWN
    return f"and {n} more closure{'' if n == 1 else 's'}" if n > 0 else None


# --------------------------------------------------------------------------- #
#  The words on each line of the Routes map                                    #
# --------------------------------------------------------------------------- #
#: 17 Nov 2026 (route option labels; John's "Yes, as recommended" to notes route-option-labels-mockup-1117, Q1 to Q8):
#: while a route is open the Routes map prints one short label on each stored line of the card's lorry, "<name> ·
#: <words>", 4 words at most with the name as one. The RULE writes both halves here, beside its sentences, so the map
#: and the card cannot disagree and the page works nothing out: the time difference is half_min's, "similar" is the
#: time head's "same" (inside the rule's own allowance), "ruled out" is _ruled_out's.
LINE_IN_USE = "In use"
LINE_MAIN = "Main route"            # option 0 while a diversion is the line in use (label() says "The main route")
LINE_SIMILAR = "similar"
LINE_RULED_OUT = "ruled out"
LINE_BUSY = "peak hours"            # Q4: a road in use in the weekday busy hours says that, not its time
LINE_NOT_COMPARED = "not compared"  # a stored line the rule does not judge (a way round that is not in use)


def line_name(alt):
    """An option's name on its line: label()'s, the main route without its article."""
    return label(alt) if int(alt or 0) else LINE_MAIN


def line_words(o, use, busy=False):
    """(words, state) for one option's line against the line in use. In this order: a busy-hours road in use; ruled
    out; the time head "same" = "similar" (Q3: also where the why prints a small half-minute difference); else the
    round-trip difference to the nearest half minute ("3.5 min quicker", "3 min longer"); where that rounds to nothing
    but a lorry fits a different number of trips a day, the trips ("1 trip fewer")."""
    if busy:
        return LINE_BUSY, "busy"
    if o["ruled_out"]:
        return LINE_RULED_OUT, "ruled_out"
    if o["heads"]["time"] == 0:
        return LINE_SIMILAR, "similar"
    dt = half_min(use["cycle_min"], o["counts"]["cycle_min"])
    if dt:
        return f"{_n(abs(dt))} min " + ("longer" if dt > 0 else "quicker"), ("longer" if dt > 0 else "quicker")
    d = int(o["counts"]["trips"]) - int(use["trips"])
    if d:
        return f"{abs(d)} trip{'' if abs(d) == 1 else 's'} " + ("more" if d > 0 else "fewer"), ("quicker" if d > 0 else "longer")
    return LINE_SIMILAR, "similar"


def line_labels(out, lines, lorry, use, use_pair):
    """route["lines"]: one entry for every stored line of the card's lorry, the line in use first, then by option
    number: {"alt" (the loaded leg's option number, None for a line stored on the return leg only), "return_alt",
    "name", "words", "state"}. state: in_use, quicker, longer, similar, ruled_out, busy, not_compared."""
    busy_alts = {a for b in (out.get("busy_roads") or []) for a in (b.get("pair") or []) if a is not None}
    res = [{"alt": use_pair[0], "return_alt": use_pair[1], "name": LINE_IN_USE,
            "words": f"{_n(use['cycle_min'])} min", "state": "in_use"}]
    seen_loaded, seen_return = {use_pair[0]}, {use_pair[1]}
    for o in sorted(out["options"], key=lambda x: x["alt"]):
        words, state = line_words(o, use, busy=(o["alt"] in busy_alts and o["alt"] != use_pair[0]))
        res.append({"alt": o["alt"], "return_alt": o.get("return_alt"), "name": line_name(o["alt"]),
                    "words": words, "state": state})
        seen_loaded.add(o["alt"])
        if o.get("return_alt") is not None:
            seen_return.add(o["return_alt"])
    loaded = sorted({a for (p, leg, a) in lines if p == lorry and leg == "loaded"} - seen_loaded)
    for a in loaded:
        back = a if (lorry, "return", a) in lines else None
        res.append({"alt": a, "return_alt": back, "name": line_name(a), "words": LINE_NOT_COMPARED, "state": "not_compared"})
        if back is not None:
            seen_return.add(back)
    for a in sorted({a for (p, leg, a) in lines if p == lorry and leg == "return"} - seen_return):
        res.append({"alt": None, "return_alt": a, "name": line_name(a), "words": LINE_NOT_COMPARED, "state": "not_compared"})
    return res


def option_entry(alt, m, use, ctx, hist, reasons=(), added=(), searched=True):
    """One option against the line in use: its heads, parts, counts, percentages, N5 and fixed sentences. `m` and `use`
    are measures() dicts (use with `busy_at`); pure given those, so a set of typed figures can be run through it too."""
    heads, parts, detail = _heads(use, m, ctx, hist, searched)
    n5 = m["km"] < use["km"] and (m["drive_min"] - use["drive_min"]) > SLOWER_MIN
    o = {"alt": alt, "label": label(alt), "return_alt": m.get("return_alt"), "ruled_out": list(reasons),
         "added_limits": list(added), "searched": searched, "heads": heads, "parts": parts, "detail": detail, "n5": n5,
         "counts": {k: m.get(k) for k in ("km", "drive_min", "cycle_min", "trips", "co2_kg", "busy_min", "collisions",
                                          "goods", "left_turns", "cycle_meets", "cycle_beside_km", "places", "shown")},
         "pct": _pcts(use, m)}
    o["head_words"] = {k: (_HEAD_WORDS[k].get(v) if v is not None else "not counted") for k, v in heads.items()}
    o["part_words"] = {k: (_PART_WORDS.get(v) if v is not None else "not counted") for k, v in parts.items()}
    o["sentences"] = sentences(o, use, ctx, hist)
    o["rows"] = option_rows(o, use, ctx, hist)      # 25 Nov 2026: the schedule the card and the file print
    return o


# --------------------------------------------------------------------------- #
#  The schedule: one row a measure (25 Nov 2026)                               #
# --------------------------------------------------------------------------- #
#: 25 Nov 2026 (the Routes page rethink, cards 4, 5 and 7; John: "Yes, as recommended", Q11 to Q13). The card's rows
#: and the summary page's schedule print THESE rows, so the screen and the file read the same and neither works anything
#: out. Each row: {key, label, sub, unit, in_use, option, in_use_text, option_text, mark, words, bars, none}. `mark`:
#: "ok" the option is on the better side by this rule's own threshold, "warn" the worse side, "none" the rule calls it
#: the same, "plain" a collision count (never ok or warn, never a percentage or a ratio: 4c, 4e), "off" not counted.
#: Every mark is read from the option's parts, heads and detail as `_heads` set them; nothing here decides anything.
#: A row with no figures carries `none`, the words that stand in for them. A ruled-out option has no rows (None).
ROW_MARKS = ("ok", "warn", "none", "plain", "off")
ROW_SAME = "the same"
ROW_NOT_COUNTED = "Not counted yet"           # the card's word for a cycle or community row before the wide fetch
ROW_COLLISIONS = "Collisions on the road"
ROW_STALE = "Collision history out of date. Fetch it again on Config → Map and bulletin."
ROW_NOT_SEARCHED = "Not compared: its roads were not searched at the last collision fetch."
ROW_NO_LIMITS = "Not checked: no road limits are held."
ROW_NO_LIMIT_ADDED = "None"
#: what the rule's step values mean on a row
_ROW_MARK = {1: "ok", -1: "warn", 0: "none"}


def _row_mark(v):
    return _ROW_MARK.get(v, "off")


def _row_diff(a, u, unit, dp, p=None, fewer="fewer", more="more"):
    """The difference in words: the rule's percentage where it gives one ('31 % fewer'), else in the row's unit
    ('13 more', '1.55 km less')."""
    if p:
        return f"{abs(p)} % {fewer if p < 0 else more}"
    d = round(float(a) - float(u), dp)
    return f"{_n(abs(d), dp)}{' ' + unit if unit in ('km', 'mi', 'kg') else ''} {fewer if d < 0 else more}"


def beside_label(unit="km"):
    """The schedule's row label for the distance beside a cycle route, in the organisation's unit."""
    return f"{'mi' if unit == 'mi' else 'km'} beside a cycle route"


def option_rows(o, use, ctx, hist):
    """The schedule rows of one option against the line in use (see ROW_MARKS). None for a ruled-out option."""
    if o.get("ruled_out"):
        return None
    c, pt, det, hd, p = o["counts"], o["parts"], o["detail"], o["heads"], o["pct"]
    rows = []

    def add(key, label, unit, u, a, mark, words, dp=0, bars="ink", sub=False, none=None):
        rows.append({"key": key, "label": label, "sub": sub, "unit": unit, "in_use": u, "option": a,
                     "in_use_text": ("" if u is None else _fixed(u, dp)), "option_text": ("" if a is None else _fixed(a, dp)),
                     "mark": mark, "words": words, "bars": (None if none is not None else bars), "none": none})

    def stepped(key, label, unit, u, a, v, dp=0, p_=None, fewer="fewer", more="more", counted=True, sub=False):
        if not counted:
            return add(key, label, unit, u, a, "off", ROW_NOT_COUNTED, dp, sub=sub)
        m = _row_mark(v)
        words = ROW_SAME if m == "none" else _row_diff(a, u, unit, dp, p_, fewer, more) if m in ("ok", "warn") else ""
        add(key, label, unit, u, a, m, words, dp, sub=sub)

    # collisions (4c, 4e): the two counts with grey bars and the rule's own "fewer" / "more" where its test says clearly
    head = f"{ROW_COLLISIONS}, {ctx.period}" if getattr(ctx, "period", "") else ROW_COLLISIONS
    if hist == "current" and o.get("searched"):
        for key, label, sub in (("collisions", head, False), ("goods", HGV_WORDS, True)):
            v = pt.get(key)
            add(key, label, "count", use[key], c[key], "plain", {1: "fewer", -1: "more"}.get(v, ""), bars="grey", sub=sub)
    else:
        add("collisions", head, None, None, None, "off", "",
            none=(ROW_STALE if hist == "out_of_date" else NO_HISTORY_WORDS if hist == "not_fetched" else ROW_NOT_SEARCHED))
    # the cycle measures and community places (4d, 4f: a percentage for each part where its base allows, no blend)
    cyc, counted = det["cycle_measures"], pt.get("cycle") is not None
    stepped("left_turns", "Left-hand turns", "count", use["left_turns"], c["left_turns"], cyc.get("left_turns"),
            p_=p.get("left_turns"), counted=counted)
    if c.get("cycle_meets") is not None and use.get("cycle_meets") is not None:
        stepped("cycle_meets", "Cycle routes met", "count", use["cycle_meets"], c["cycle_meets"], cyc.get("cycle_meets"),
                p_=p.get("cycle_meets"), counted=counted)
    if c.get("cycle_beside_km") is not None and use.get("cycle_beside_km") is not None:
        du = unit_of(ctx)
        stepped("cycle_beside_km", beside_label(du), du, in_unit(use["cycle_beside_km"], du),
                in_unit(c["cycle_beside_km"], du), cyc.get("cycle_beside_km"), dp=2, p_=p.get("cycle_beside_km"),
                fewer="less", counted=counted)
    stepped("places", "Community: schools, hospitals, health centres", "count", use["places"], c["places"],
            det.get("community_part"), p_=p.get("places"), counted=pt.get("community") is not None)
    # time: the round trip and the trips a day, the two halves of the time head
    tr = det["time_rows"]
    m = _row_mark(tr["round_trip"])
    dt = half_min(use["cycle_min"], c["cycle_min"])
    add("round_trip", "Round trip, min", "min", use["cycle_min"], c["cycle_min"], m,
        ROW_SAME if m == "none" or not dt else f"{_n(abs(dt))} min " + ("longer" if dt > 0 else "quicker"), 1)
    m = _row_mark(tr["trips"])
    d = int(c["trips"]) - int(use["trips"])
    add("trips", "Trips a lorry fits a day", "trips", use["trips"], c["trips"], m,
        ROW_SAME if m == "none" else f"{abs(d)} " + ("more" if d > 0 else "fewer"))
    # the busy hours: a row an hour held on both sides, else one row that says why they are not compared
    held = [h for h in BUSY_HOURS if det["busy_hours"].get(h) is not None]
    for h in held:
        m = _row_mark(det["busy_hours"][h])
        dh = half_min(use["busy_at"][h], c["busy_min"][h])
        add(f"busy_{h}", f"Setting off at {h}", "min", use["busy_at"][h], c["busy_min"][h], m,
            ROW_SAME if m == "none" or not dh else f"{_n(abs(dh))} min " + ("longer" if dh > 0 else "quicker"), 1)
    if not held:
        add("busy", "Peak hours", None, None, None, "off", "",
            none=f"Not compared: no peak-hour times held for {o['label']}.")
    # carbon
    v = hd.get("carbon")
    m = _row_mark(v)
    dk = round(float(c["co2_kg"]) - float(use["co2_kg"]), 1)
    add("carbon", f"Carbon, kg {CO2E} a trip", "kg", use["co2_kg"], c["co2_kg"], m,
        ROW_SAME if m == "none" else (f"{_n(abs(dk))} kg " + ("less" if dk < 0 else "more")) if m != "off" else "", 1)
    # limits: an option left in is one that adds none below the lorry (N1); with none held nothing was checked
    if getattr(ctx, "lims", None):
        add("limits", "Limits added", None, None, None, "none", "", none=ROW_NO_LIMIT_ADDED)
    else:
        add("limits", "Limits added", None, None, None, "off", "", none=ROW_NO_LIMITS)
    return rows


def _answer(out, use, ctx, hist):
    """Suggested / A trade-off / Keep the route in use, the option, the why and the trade line (Q3, N5).
      clean   ahead on at least one counted head and behind on none;
      apart   ahead (or mixed) on one head and behind (or mixed) on another: the heads pull apart.
    Suggested: the clean option (most heads ahead, then the least carbon, then the lower number) that is not shorter but
    slower (N5) and whose collisions were searched, while no check the answer needs is missing (`held`). A trade-off: an
    apart option, or a clean one N5 holds to a trade-off; the trade in one line and NO pick (Q3). Otherwise Keep, with
    held_back saying what kept a clean option from being suggested."""
    opts = out["options"]
    live = [o for o in opts if not o["ruled_out"]]
    counted = lambda o: [v for v in o["heads"].values() if v is not None]
    ahead = lambda o: sum(1 for v in counted(o) if v == 1)
    behind = lambda o: sum(1 for v in counted(o) if v in (-1, MIXED))
    clean = [o for o in live if ahead(o) and not behind(o)]
    apart = [o for o in live if any(v in (1, MIXED) for v in counted(o)) and behind(o)]
    held = None
    if SUGGEST_NEEDS_LIMITS and not ctx.lims:
        held = NO_LIMITS_WORDS
    elif SUGGEST_NEEDS_COLLISIONS and hist != "current":
        held = STALE_WORDS if hist == "out_of_date" else NO_HISTORY_WORDS
    out["held_back"] = None
    suggest = [o for o in clean if not o["n5"] and o["searched"]]
    if suggest and not held:
        o = sorted(suggest, key=lambda x: (-ahead(x), x["counts"]["co2_kg"], x["alt"]))[0]
        o["chosen"] = True
        out.update(answer=SUGGESTED, option=o["label"], alt=o["alt"], why=_why_suggested(o, use, unit_of(ctx)),
                   sentences=o["sentences"])
        return
    if suggest:
        # an option the rule would suggest, held back by a missing check: said before any trade-off, so the table shows
        # what the check would open
        o = sorted(suggest, key=lambda x: (-ahead(x), x["counts"]["co2_kg"], x["alt"]))[0]
        out.update(answer=KEEP, held_back=held, why=f"Not suggested yet: {held}", sentences=o["sentences"])
        return
    trade = apart + [o for o in clean if o["n5"]]
    if trade:
        o = sorted(trade, key=lambda x: (-ahead(x), behind(x), x["alt"]))[0]
        o["traded"] = True
        gains, losses = _gains_losses(o, use, unit=unit_of(ctx))
        # 24 Nov 2026 (Q8): said as facts, the gains and the losses joined by ";" (it read "Alt 1 has …, but …")
        line = f"{o['label']}: " + (_join(gains) or "nothing clearly better") + ("; " + _join(losses) if losses else "")
        # 17 Nov 2026 (Q6): the other options that are trade-offs too, by number. The card names the first and says
        # the rest trade too (on R013 the card named Alt 1 while an older line under it advised Alt 2)
        also = [x["label"] for x in sorted(trade, key=lambda x: x["alt"]) if x is not o]
        out.update(answer=TRADE_OFF, why=line + ".", trade=line + ".", trade_short=trade_short(o),
                   trade_also=also, sentences=o["sentences"], held_back=held)
        return
    if clean:
        o = sorted(clean, key=lambda x: (-ahead(x), x["alt"]))[0]
        why = held or (f"Collisions on {o['label']} were not searched at the last collision fetch, so it cannot be "
                       f"compared yet.")
        out.update(answer=KEEP, held_back=why, why=f"Not suggested yet: {why}", sentences=o["sentences"])
        return
    # nothing would be suggested: a missing limits check holds nothing back; a missing collision history still might
    missing = bool(live) and SUGGEST_NEEDS_COLLISIONS and hist != "current"
    out["held_back"] = (STALE_WORDS if hist == "out_of_date" else NO_HISTORY_WORDS) if missing else None
    if not opts:
        out["why"] = "No other option is stored for this lorry."
    elif not live:
        out["why"] = "Every other option is ruled out: " + "; ".join(f"{o['label']}: {o['ruled_out'][0]}" for o in opts) + "."
    else:
        out["why"] = NONE_BETTER_WORDS


# --------------------------------------------------------------------------- #
#  The all-routes table (the admin read)                                       #
# --------------------------------------------------------------------------- #
def table_checks(ctx):
    """The checks the table's head and the card's read carry, from one Context."""
    return {"limits_held": bool(ctx.lims), "community_all_options": ctx.community_all,
            "collisions_fetched_at": ctx.col_status.get("fetched_at"), "collisions_period": ctx.period,
            "collision_fingerprints_kept": ctx.searched_prints is not None,
            "community_fetched_at": (community.status() or {}).get("fetched_at")}


def card_answer(rid, ctx):
    """One route's answer in the shape the card's read gives ({day, checks, thresholds, route}), from a Context already
    made: after a Make primary the press's own Context (reread) answers, so the card does not wait for the whole table."""
    r = evaluate(rid, ctx)
    if r is None:
        return None
    return {"day": ctx.day.isoformat(), "checks": table_checks(ctx), "thresholds": thresholds(), "route": r}


def table(day=None, route_ids=None):
    """The rule over every route (or those asked): {"day", "thresholds", "checks", "totals", "rows", "routes"}. One row a
    (route, option) John can set thresholds on: the route's answer, the option, each head, the counts on both sides, the
    percentages, the why, what ruled the option out. Read only; no outside call."""
    ctx = Context(day=day)
    ids = sorted(route_ids or ctx.routes)
    routes, rows = [], []
    totals = {SUGGESTED: 0, TRADE_OFF: 0, KEEP: 0, "no_alternative": 0}
    for rid in ids:
        r = evaluate(rid, ctx)
        if r is None:
            continue
        routes.append(r)
        totals[r["answer"]] += 1
        if not r["options"]:
            totals["no_alternative"] += 1
        base = {"route": rid, "from": r["from"], "to": r["to"], "lorry": r["lorry_name"] or r["lorry"],
                "in_use": ("/".join(sorted({r["in_use"]["loaded"]["label"], r["in_use"]["return"]["label"]}))
                           if r.get("in_use") else None),
                "answer": r["answer"], "why": r["why"], "held_back": r["held_back"],
                "collision_history": r["checks"]["collision_history"], "trade_short": r.get("trade_short"),
                "trade_also": r.get("trade_also") or [], "in_use_limits": r.get("in_use_limits") or []}
        if not r["options"]:
            rows.append(dict(base, option=None, chosen=False))
        for o in r["options"]:
            rows.append(dict(base, option=o["label"], chosen=bool(o.get("chosen")), traded=bool(o.get("traded")),
                             ruled_out="; ".join(o["ruled_out"]) or None, heads=o["head_words"], parts=o["part_words"],
                             counts=o["counts"], counts_in_use=r.get("counts_in_use"), pct=o["pct"],
                             shorter_but_slower=o["n5"], collisions_searched=o["searched"]))
    return {"day": ctx.day.isoformat(), "thresholds": thresholds(), "checks": table_checks(ctx),
            "totals": totals, "rows": rows, "routes": routes}
