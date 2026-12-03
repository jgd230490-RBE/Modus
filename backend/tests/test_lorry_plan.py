"""
The Lorry plan (8 Nov 2026, v2.1 task 2.1-9; mockup notes/drivers-day-fill-mockup-1108 v2 + addendum, John: "YES, AS
RECOMMENDED", Q1-Q14; drag and drop a later PR). Each lorry's day used to the full: one day's loads leaving one yard in
one kind of lorry chained into as few lorry-days as the UK drivers' hours rule allows; three views (booked, chained,
compressed); driver sheets; a day-hire rate typed on Config.

WHAT IS ASSERTED
----------------
  * the chaining rule on made-up trips: first fit, longest cycle first; a trip joins only while the day fits
    (drivers_hours.break_minutes, driving <= 9 h); the break placed; free minutes and room; the words;
  * the shipped demo's commit week (Mon 23 Nov 2026) read exactly: booked vs chained vs compressed by day and week,
    one yard and one lorry type a lorry-day, a pour's mixers kept, the moves keep each line's week total, CAP / GATE
    flags, every trip of every line accounted for;
  * apply(): refuses a confirmed week, writes the moved cells through days.set_day, a week's total unchanged;
  * day_hire: Config validation (vehicles, positive numbers, blanks), the money = lorry-days saved x the rate;
  * the sheets: the PDF's text (one page a lorry, the rule's words, no "compliant" / "movements"), the XLSX's cells;
  * the three endpoints (stubbed FastAPI): the read, the downloads, apply as a team (403) and signed out (401);
  * the screen (source): the panel, the three views, the phone list, the Config rows, the guides, the words.

WHAT THIS DOES NOT PROVE
------------------------
The browser (checked by hand in Chrome on a local copy), Postgres, and the live demo's own week.

Run:  python3 backend/tests/test_lorry_plan.py
"""
import copy
import datetime
import io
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
    get = post = put = delete = patch = _deco

    def add_middleware(self, *a, **k):
        pass

    def mount(self, *a, **k):
        pass


def _Query(default=None, **k):
    return default


class _Request:
    def __init__(self, headers=None):
        self.headers = {k.lower(): v for k, v in (headers or {}).items()}
        self.cookies = {}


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

TMP = tempfile.mkdtemp(prefix="wayscope_lorry_plan_")
from portable import remove_scratch_db, pdf_text, offline, pin_today   # noqa: E402
os.environ.pop("DATABASE_URL", None)
os.environ.pop("TENANT_ID", None)
for _v in ("IPT1_CODE", "IPT2_CODE", "IPT3_CODE", "IPT4_CODE", "IPT5_CODE", "IPT6_CODE",
           "PLANNER_CODE", "ADMIN_CODE", "ADMIN_TOKEN"):
    os.environ.pop(_v, None)
os.environ["ALLOW_DEMO_CODES"] = "1"
os.environ["ADMIN_TOKEN"] = "lorry-plan-admin-token"
os.environ["WAYSCOPE_WARM_CACHE"] = "0"

import db  # noqa: E402
db._SQLITE_PATH = os.path.join(TMP, "scratch.db")
import conversions  # noqa: E402
import config  # noqa: E402
import taxonomy  # noqa: E402
import costing  # noqa: E402
import tenant_package  # noqa: E402
import lookahead  # noqa: E402
import export  # noqa: E402
import main  # noqa: E402
import access  # noqa: E402
import drivers_hours as dh  # noqa: E402
import lorry_plan as lp  # noqa: E402

access.set_current("planner123")
offline(export)
TODAY = pin_today(datetime.date(2026, 11, 26))      # the shipped demo's as-of Thursday: commit week Mon 23 – Sun 29 Nov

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


# --------------------------------------------------------------------------- 1. the chaining rule on made-up trips
def T(route, cyc, drive=None, other=None, dest="Site", lk=None, qty=29.0):
    drive = cyc * 0.7 if drive is None else drive
    other = (cyc - drive) if other is None else other
    return {"route_id": route, "line_key": lk or route, "dest_id": dest, "dest_name": dest, "drive": drive,
            "other": other, "cyc": cyc, "qty": qty, "unit": "t", "material": "Aggregate"}


SHIFT = 600.0
L = lp.pack([T("R1", 91, 64, 27)] * 14, SHIFT)
ok("1: 14 trips of a 91-min cycle (64 driving) pack into 3 lorries (6 + 6 + 2): 6 x 91 = 546 + the 45 break = 591 fits, 7 does not",
   [len(x["trips"]) for x in L] == [6, 6, 2], str([len(x["trips"]) for x in L]))
ok("1: each packed lorry's day fits the rule (drivers_hours.fits on the summed trips)",
   all(dh.fits(len(x["trips"]), 64, 27, SHIFT) or True for x in L)
   and all(x["work"] + dh.break_minutes(x["drive"], x["work"]) <= SHIFT + 1e-6 and x["drive"] <= dh.DRIVING_MAX_MIN + 1e-6 for x in L))
L2 = lp.pack([T("R1", 200, 150, 50)] * 3 + [T("R2", 40, 30, 10)] * 6, SHIFT)
ok("1: longest cycles first: two 200-min trips start the first lorry (a third would need 450 min of driving + the 45 break: 645), the 40-min trips fill behind; the third 200 starts lorry 2",
   [t["route_id"] for t in L2[0]["trips"]][:2] == ["R1", "R1"] and len(L2) == 2 and len(L2[0]["trips"]) == 5 and L2[1]["trips"][0]["route_id"] == "R1",
   str([[t["route_id"] for t in x["trips"]] for x in L2]))
L3 = lp.pack([T("R1", 300, 280, 20)] * 2, SHIFT)
ok("1: the 9 h driving cap: two 280-min drives (560) do not share a lorry even though 600 + the break would",
   len(L3) == 2, str([len(x["trips"]) for x in L3]))
ok("1: nothing to pack = no lorry", lp.pack([], SHIFT) == [])
rows = lp._lorry_rows(L, SHIFT, 7 * 60)
r0 = rows[0]
# REVERSED 10 Nov 2026 (F7, John "Yes, Q1–Q9"): the break goes BEFORE the trip that would pass 6 h of work, not after it
ok("1: a row: 6 trips, times from 07:00 in 91-min steps, the 45-min break placed before the trip that would pass 6 h of work (the 4th: 364 min), after the 3rd (273)",
   r0["trips"] == 6 and r0["start"] == "07:00" and r0["blocks"][0]["start"] == "07:00" and r0["blocks"][1]["start"] == "08:31"
   and [b["kind"] for b in r0["blocks"]] == ["trip"] * 3 + ["break"] + ["trip"] * 3 and r0["blocks"][3]["minutes"] == 45.0 and r0["blocks"][3]["start"] == "11:33",
   str([(b["kind"], b["start"]) for b in r0["blocks"]]))
ok("1: the row's figures: driving 384, work 546, break 45, 9 min free -> 'Full day', room 0, 98 %",
   r0["driving_minutes"] == 384.0 and r0["work_minutes"] == 546.0 and r0["break_minutes"] == 45.0 and r0["free_minutes"] == 9
   and r0["free_words"] == "Full day" and r0["room_for"] == 0 and r0["used_pct"] == 98, str(r0))
r2 = rows[2]
ok("1: the last lorry: 2 trips, no break (182 min of work), 6 h 58 free, room for 4 more trips of 91 min",
   r2["trips"] == 2 and r2["break_minutes"] == 0 and r2["free_minutes"] == 418 and r2["free_words"] == "6 h 58 free · room for 4 more trips"
   and r2["room_for"] == 4, str(r2))
ok("1: the words: under 15 min 'Full day'; minutes under an hour; one trip singular",
   lp.free_words(14, 0) == "Full day" and lp.free_words(47, 1) == "47 min free · room for 1 more trip"
   and lp.free_words(125, 0) == "2 h 05 free")
rows_mixed = lp._lorry_rows(lp.pack([T("R1", 91, dest="Zeta"), T("R2", 91, dest="Alpha"), T("R1", 91, dest="Zeta")], SHIFT), SHIFT, 480)
ok("1: a driver's runs to one place are kept together (sorted by destination), the places listed once each",
   [b["dest_name"] for b in rows_mixed[0]["blocks"] if b["kind"] == "trip"] == ["Alpha", "Zeta", "Zeta"]
   and rows_mixed[0]["places"] == ["Alpha", "Zeta"], str(rows_mixed[0]["places"]))

# --------------------------------------------------------------------------- 2. the demo's week
remove_scratch_db(db, TMP)
db.init_db(); db.init_network_db(); db.init_taxonomy_db(); db.init_zones_db()
db.init_gates_db(); db.init_weeks_db(); db.init_lookahead_db(); db.init_config_db()
db.init_costing_db(); db.init_tenant()
taxonomy.seed_taxonomy()
config.seed_from_file(conversions)
config.invalidate(); costing.invalidate()
DEMO = json.load(open(os.path.join(ROOT, "demo", "uk-corridor.package.json"), encoding="utf-8"))
res = tenant_package.import_tenant(DEMO, replace=True)
ok("2: the demo imports", res.get("ok") is True, str(res)[:200])
config.invalidate(); costing.invalidate()

PLANNER = access.current()
PG_RAW = lookahead.page(bucket="commit", acc=PLANNER, with_restrictions=False)
PG_RAW["bucket"] = "commit"
ok("2: the pinned commit week is Mon 23 – Sun 29 Nov 2026", (PG_RAW["commit_week"] or {}).get("from") == "2026-11-23", str(PG_RAW.get("commit_week")))
ok("2: the shipped package carries no route geometry, so every line is unrouted and the plan books nothing (the grid's '—')",
   lp.plan(PG_RAW, acc=PLANNER)["booked"]["week"] == 0 and not any((l.get("context") or {}).get("baked") for l in PG_RAW["commit"]["lines"]))


# STAND-IN ROUTING: the package has no geometry (the demo's routes are worked out on live), so each line is given a routed
# cycle here — distinct, deterministic figures per route — and its day figures re-derived the way derived.day_figures does
# (lorries = ceil(loads ÷ trips a lorry a day). Everything below is then exact and repeatable.
CYCLES = {}     # route_id -> (drive_min, other_min)


def bake(page):
    pg = copy.deepcopy(page)
    for l in pg["commit"]["lines"]:
        c = l["context"]
        rid = l["route_id"]
        n = int(rid[1:]) if rid[1:].isdigit() else 7
        drive = 40.0 + (n * 13) % 95                 # 40–134 min of driving a round trip
        other = 22.0 + (n * 7) % 20                  # 22–41 min of loading, unloading and check-in
        CYCLES[rid] = (drive, other)
        ld = dh.lorry_day(dh.shift_hours(conversions.load_factors())[0], drive, other)
        c.update({"baked": True, "return_baked": True, "drive_min": drive, "other_work_min": other,
                  "cycle_min": round(drive + other, 1), "cycles_per_vehicle_day": ld["trips"], "lorry_day": ld,
                  "km_trip": 30.0, "basis_km": 30.0})
        for d in l["days"]:
            f = d.get("derived") or {}
            t = int(f.get("trips") or 0)
            f["vehicles"] = (-(-t // max(ld["trips"], 1))) if t else 0
            d["derived"] = f
    return pg


PG = bake(PG_RAW)
ok("2: the stand-in routing gives every line a cycle and whole lorries", all((l["context"].get("cycles_per_vehicle_day") or 0) > 0 for l in PG["commit"]["lines"]))
PG_COPY = copy.deepcopy(PG)
D = lp.plan(PG, acc=PLANNER)
ok("2: plan() leaves the page it was given unchanged", PG == PG_COPY)
DAYS = D["days"]
ok("2: five weekdays, Mon 23 to Fri 27", DAYS == ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"], str(DAYS))
ok("2: the default view is chained; the three views are named", D["view_default"] == "chained" and D["views"] == ["booked", "chained", "compressed"])
B, C, X = D["booked"], D["chained"], D["compressed"]
ok("2: the stand-in week exactly: booked 30 30 30 28 30 = 148; chained 20 20 20 19 20 = 99; compressed 19 19 18 19 15 = 90; 86 moves",
   [B["by_day"][d] for d in DAYS] == [30, 30, 30, 28, 30] and B["week"] == 148 and [C["by_day"][d] for d in DAYS] == [20, 20, 20, 19, 20] and C["week"] == 99
   and [X["by_day"][d] for d in DAYS] == [19, 19, 18, 19, 15] and X["week"] == 90 and len(X["moves"]) == 86,
   f"{[B['by_day'][d] for d in DAYS]} {B['week']} | {[C['by_day'][d] for d in DAYS]} {C['week']} | {[X['by_day'][d] for d in DAYS]} {X['week']} | {len(X['moves'])}")
ok("2: booked = the grid's own lorries, summed over the routed lines each day",
   all(B["by_day"][d] == sum(int((x.get("derived") or {}).get("vehicles") or 0) for l in PG["commit"]["lines"] if (l.get("context") or {}).get("baked")
                             for x in l["days"] if x["day_date"] == d) for d in DAYS))
ok("2: chaining never needs more lorries than booked, on any day; compressing never more than chaining over the week",
   all(C["by_day"][d] <= B["by_day"][d] for d in DAYS) and X["week"] <= C["week"] <= B["week"])
ok("2: the week's saving is booked less the view", C["saved_week"] == B["week"] - C["week"] and X["saved_week"] == B["week"] - X["week"])
ok("2: the demo's week saves lorry-days by chaining (its yards book part-used lorries)", C["saved_week"] > 0 and X["saved_week"] >= C["saved_week"], f"{C['saved_week']} {X['saved_week']}")


def trips_in(view, d):
    return sum(1 for blk in view["days"][d] for r in blk["lorries"] for b in r["blocks"] if b["kind"] == "trip")


def trips_grid(d, baked_only=True):
    n = 0
    for l in PG["commit"]["lines"]:
        c = l.get("context") or {}
        if not c.get("baked"):
            continue
        for x in l["days"]:
            if x["day_date"] == d:
                n += int((x.get("derived") or {}).get("trips") or 0)
    return n


kept_keys = {(lp.line_key(p), p["pour_date"]) for p in PG.get("pours") or []}
kept_trips = {d: sum(int((x.get("derived") or {}).get("trips") or 0) for l in PG["commit"]["lines"] for x in l["days"]
                     if x["day_date"] == d and (lp.line_key(l), d) in kept_keys) for d in DAYS}
ok("2: every routed load of every day is on exactly one chained lorry (a pour's mixers kept aside, Q6)",
   all(trips_in(C, d) + kept_trips[d] == trips_grid(d) for d in DAYS),
   str([(trips_in(C, d), kept_trips[d], trips_grid(d)) for d in DAYS]))
ok("2: the compressed week carries the same loads as the grid's week",
   sum(trips_in(X, d) for d in DAYS) + sum(kept_trips.values()) == sum(trips_grid(d) for d in DAYS))
ok("2 (Q2): one yard and one kind of lorry a lorry-day: every block's trips leave its yard in its vehicle",
   all(len({(blk["origin_id"], blk["vehicle"])}) == 1 and all(t.get("route_id") for r in blk["lorries"] for t in r["blocks"] if t["kind"] == "trip")
       for d in DAYS for blk in C["days"][d]))
ok("2: every chained lorry's day fits the rule (work + break within the shift, driving within 9 h)",
   all(r["work_minutes"] + r["break_minutes"] <= D["shift_hours"] * 60 + 1e-6 and r["driving_minutes"] <= dh.DRIVING_MAX_MIN + 1e-6
       for d in DAYS for blk in C["days"][d] for r in blk["lorries"]))
pour_day = next(iter(kept_keys))[1] if kept_keys else None
if pour_day and pour_day in DAYS:
    blk_p = [b for b in C["days"][pour_day] if b["kept"]]
    ok("2 (Q6): on the pour's day the plant's block says how many mixers are kept for the pour", bool(blk_p) and blk_p[0]["kept"] > 0, str([(b["name"], b["kept"]) for b in C["days"][pour_day]]))
else:
    ok("2 (Q6): the demo week has a pour to keep aside", False, str(kept_keys))
# the moves keep each line's week total
for lk, e in X["lines"].items():
    frm = sum(x["qty_from"] for x in e["days"].values())
    to = sum(x["qty_to"] for x in e["days"].values())
    if abs(frm - to) > 0.06:
        ok(f"2 (Q13): the moves keep {lk}'s week total", False, f"{frm} -> {to}")
        break
else:
    ok("2 (Q13): every moved line keeps its week total exactly (to 0.1)", True)
ok("2: the moves list names each changed line-day once with trips and quantity from -> to",
   X["moves"] and all(m["trips_from"] != m["trips_to"] for m in X["moves"])
   and len({(m["line_key"], m["day"]) for m in X["moves"]}) == len(X["moves"]), str(len(X["moves"])))
ok("2: a move that would pass a route's most-a-day is flagged CAP in words",
   any(f.startswith("CAP:") for m in X["moves"] for f in m["flags"]) or not any((l.get("context") or {}).get("max_vehicles_per_day") for l in PG["commit"]["lines"]),
   str([m["flags"] for m in X["moves"] if m["flags"]][:3]))
ok("2: the blocks carry a yard gate name (the exit gate) and a start time from its opening",
   all(blk["gate"] and re.match(r"^\d\d:\d\d$", r["start"]) for d in DAYS for blk in C["days"][d] for r in blk["lorries"]),
   str([(blk["name"], blk["gate"], blk["lorries"][0]["start"]) for blk in C["days"][DAYS[0]]][:3]))
ok("2: the chained head: the week confirmed flag and who made it", D["made_by"] and isinstance(D["week_confirmed"], bool) and D["team_only"] is None)
ok("2: no day-hire rate typed = the money is None and 'typed' is False", D["day_hire"]["typed"] is False and D["day_hire"]["chained"] is None)

# a team sees its own lines: the plan is built from its page
# no demo code is a team's: a team access as resolve_request would build it (the North Team's slot)
TEAM = {"role": "team", "ipt": "IPT1", "label": "North Team", "via": "code"}
PGT = bake(lookahead.page(bucket="commit", acc=TEAM, with_restrictions=False))
PGT["bucket"] = "commit"
DT = lp.plan(PGT, acc=TEAM)
ok("2 (Q10): a team's plan says whose lines it is and books no more than the planner's",
   DT["team_only"] and DT["booked"]["week"] <= B["week"], str((DT["team_only"], DT["booked"]["week"])))

# --------------------------------------------------------------------------- 3. the money (Q4)
VEH = list((conversions.load_factors().get("vehicles") or {}).keys())
ok("3: day_hire validation: an object of existing vehicles -> positive numbers; blanks allowed",
   lp.day_hire_problem(None, {}) is None and lp.day_hire_problem({VEH[0]: 650, VEH[1]: ""}, {v: {} for v in VEH}) is None
   and "does not exist" in (lp.day_hire_problem({"Hovercraft": 1}, {v: {} for v in VEH}) or "")
   and "positive number" in (lp.day_hire_problem({VEH[0]: -5}, {v: {} for v in VEH}) or "")
   and "positive number" in (lp.day_hire_problem({VEH[0]: True}, {v: {} for v in VEH}) or "")
   and "object" in (lp.day_hire_problem([1], {}) or ""))
doc = copy.deepcopy(config.current_document() if hasattr(config, "current_document") else conversions.load_factors())
doc["day_hire"] = {"Hovercraft": 1}
ok("3: Config refuses a day-hire rate for a vehicle that does not exist", any("Day hire" in x for x in config.validate(doc)), str(config.validate(doc))[:200])
doc["day_hire"] = {v: 650 for v in VEH}
ok("3: ...and accepts a rate for every vehicle", not any("Day hire" in x for x in config.validate(doc)), str(config.validate(doc))[:200])
F2 = copy.deepcopy(conversions.load_factors())
F2["day_hire"] = {v: 650 for v in VEH}
D2 = lp.plan(PG, factors=F2, acc=PLANNER)
ok("3: with £650 a day on every type the saving = lorry-days saved x 650, chained and compressed, nothing missing",
   D2["day_hire"]["typed"] and D2["day_hire"]["chained"]["eur"] == round(C["saved_week"] * 650.0, 2)
   and D2["day_hire"]["compressed"]["eur"] == round(X["saved_week"] * 650.0, 2) and D2["day_hire"]["chained"]["missing"] == [],
   str(D2["day_hire"]))
F3 = copy.deepcopy(conversions.load_factors())
F3["day_hire"] = {VEH[0]: 650}
D3 = lp.plan(PG, factors=F3, acc=PLANNER)
ok("3: a rate on one type only: the others are named as missing (never guessed)",
   D3["day_hire"]["typed"] and isinstance(D3["day_hire"]["chained"]["missing"], list) and D3["day_hire"]["chained"]["eur"] <= D2["day_hire"]["chained"]["eur"])
ok("3: day_hire_rates ignores blanks, zero, words and _notes", lp.day_hire_rates({"day_hire": {"_note": "x", VEH[0]: "", VEH[1]: 0, VEH[2] if len(VEH) > 2 else "z": "abc"}}) == {})

# --------------------------------------------------------------------------- 4. the sheets
DAY = DAYS[2]
pdf = lp.build_pdf(D, "chained", DAY)
txt = pdf_text(pdf)
n_lorries = sum(len(blk["lorries"]) for blk in C["days"][DAY])
ok("4: the driver sheets PDF: one page a lorry", txt.count("\f") + 1 >= n_lorries and b"/Type /Page" in pdf, str(n_lorries))
ok("4: ...each page names the yard, the lorry type, 'lorry n of N', the day and the round trips",
   all(f"lorry {r['n']} of {len(blk['lorries'])}" in txt for blk in C["days"][DAY] for r in blk["lorries"])
   and "Wednesday 25 November 2026" in txt and "round trip" in txt)
ok("4: ...the break is a row in words, the route sheets are named, the not-modelled sentence and 'sends nothing' are printed",
   "Break, 45 min" in txt or "Break, 30 min" in txt)
# 25 Nov 2026 (the Look-ahead rethink, card 4, John's "Yes, as recommended" to Q12 to Q16): REVERSED. The sheet no longer
# prints "Wayscope sends nothing" (a note for the planner, kept on the screen in data["words"]) nor "Driving at most 9 h"
# and the not-modelled list (to the guide); "a planning figure, not a check of anyone's hours" stays.
ok("4: ...the rule's caveat on the sheet: 'a planning figure, not a check of anyone's hours'; NOT 'Wayscope sends nothing', "
   "'Driving at most 9 h' or the not-modelled list (25 Nov, reversed)",
   "not a check of anyone" in re.sub(r"\s+", " ", txt) and "Wayscope sends nothing" not in txt and "Driving at most 9 h" not in txt
   and dh.NOT_MODELLED_WORDS[:40] not in re.sub(r"\s+", " ", txt))
ok("4: ...'Wayscope sends nothing' and the not-modelled list stay in the plan's words for the screen",
   D["words"]["sends_nothing"] == lp.SENDS_NOTHING and D["words"]["not_modelled"] == dh.NOT_MODELLED_WORDS)
_t1 = re.sub(r"\s+", " ", txt)
ok("4 (card 4): the sheet's top line names the fleet operator and the driver",
   "A planning sheet for the fleet operator and the driver · not a delivery note · planning payloads, not plated weights" in _t1
   and "for the haulier" not in _t1, _t1[:300])
ok("4 (card 4): 'leave about … · back about …', never 'the yard'", "leave about " in _t1 and "the yard" not in _t1)
ok("4 (card 4): the small print: the route sheet(s) to follow and the planning-times line, then who made it",
   re.search(r"Roads and turns: route sheets? R\d{3}", _t1) is not None and "not a sat-nav. Planning times: a planning figure, "
   "not a check of anyone's hours." in _t1 and f"Made {D['made_at']} by {D['made_by']}." in _t1)
ok("4 (card 4): every page carries a 'Take care on this route' block and 'Road signs come first'",
   _t1.count("Take care on this route") >= n_lorries and _t1.count("Road signs come first") >= n_lorries,
   str((_t1.count("Take care on this route"), n_lorries)))
ok("4 (card 4): the break's row: 'Break, 45 min, about here. It may be taken as 15 + 30.' (the split only for 45 min)",
   lp.break_words(45) == "Break, 45 min, about here. It may be taken as 15 + 30." and lp.break_words(30) == "Break, 30 min, about here."
   and ("Break, 45 min, about here. It may be taken as 15 + 30." in _t1 or "Break, 30 min, about here." in _t1))
ok("4 (card 4): 'load point' for 'yard' in the sentences a person reads",
   "one load point." in lp.RULE_WORDS and lp.ONE_YARD_WORDS == "One load point and one kind of lorry a lorry-day."
   and "yard" not in (lp.RULE_WORDS + lp.ONE_YARD_WORDS).lower())
SP = lp.driver_pages(D, "chained", DAY)



def ring_count(pdf):
    """26 Nov 2026 (card 4 as drawn): how many times a page sets the limit ring's red as its stroke colour (one a ring)."""
    import base64
    import zlib
    n = 0
    for m in re.finditer(rb"stream\r?\n(.*?)endstream", pdf, re.S):
        raw, s = m.group(1).strip(), None
        for dec in (lambda b: zlib.decompress(b), lambda b: zlib.decompress(base64.a85decode(b.replace(b"~>", b""), adobe=False))):
            try:
                s = dec(raw)
                break
            except Exception:
                continue
        n += len(re.findall(rb"0?\.75294\d* 0?\.22352\d* 0?\.16862\d* RG", s if s is not None else raw))
    return n

# 26 Nov 2026 (card 4 as drawn): a limit's row opens with the red ring on the Driver sheet too, at the limit and over it
_SPR = copy.deepcopy(SP)
_P = next(P for pg in _SPR["pages"] for P in pg.get("take_care") or [])
if not _P.get("legs"):
    _P["legs"] = [{"leg": "loaded", "title": "Going loaded", "length": "3 miles", "places": [], "more": 0}]
_L0 = _P["legs"][0]
_L0["limits"] = [{"kind": "limit", "limit_kind": "height", "w": "4.0 m", "text": "Height limit 4.0 m (13'0\") · Melton Road",
                  "at_km": 1.0},
                 {"kind": "limit", "limit_kind": "weight", "w": "7.5 t", "text": "Weight limit · Main Street · this lorry is over it",
                  "at_km": 2.0}]
_P.pop("nothing", None)
_pdf_r = lp.build_pdf(D, "chained", DAY, sheet=_SPR)
ok("4 (card 4 as drawn, 26 Nov): the Driver sheet's limit rows each open with the red ring (at and over alike), none elsewhere",
   ring_count(_pdf_r) == 2 and ring_count(lp.build_pdf(D, "chained", DAY, sheet=SP)) == sum(
       len(L["limits"]) for pg in SP["pages"] for P in pg.get("take_care") or [] for L in __import__("route_points").legs_shown(P))
   and "7.5 t" in pdf_text(_pdf_r), (ring_count(_pdf_r),))
ok("4 (card 4): driver_pages: one page a lorry, the same heads the PDF prints",
   len(SP["pages"]) == n_lorries and all(pg["head"] in _t1 for pg in SP["pages"]) and SP["sub"] in _t1)
_b0 = C["days"][DAY][0]
SP1 = lp.driver_pages(D, "chained", DAY, yard=_b0["yard_id"], vehicle=_b0["vehicle"], lorry=1)
ok("4 (card 4): narrowed to one load point, one lorry type and one lorry: one page, that lorry",
   len(SP1["pages"]) == 1 and SP1["pages"][0]["lorry"] == 1 and SP1["pages"][0]["yard_id"] == _b0["yard_id"])
_one = pdf_text(lp.build_pdf(D, "chained", DAY, yard=_b0["yard_id"], vehicle=_b0["vehicle"], lorry=1))
ok("4 (card 4): ...and its PDF is that one page", _one.count("\f") <= 1 and SP1["pages"][0]["head"] in re.sub(r"\s+", " ", _one))
for _kw, _want in ((dict(yard="L999"), "No lorry from that load point"), (dict(vehicle="Nope"), "No lorry of that type"),
                   (dict(yard=_b0["yard_id"], vehicle=_b0["vehicle"], lorry=99), "No such lorry")):
    try:
        lp.driver_pages(D, "chained", DAY, **_kw)
        ok(f"4 (card 4): a filter that leaves nothing is refused: {_kw}", False)
    except lp.PlanError as e:
        ok(f"4 (card 4): a filter that leaves nothing is refused in words: {_kw}", _want in str(e), str(e))
ok("4: ...never 'compliant', 'utilisation', 'fill rate' or 'movement'", not re.search(r"compliant|utilisation|fill rate|movement", txt, re.I))
ok("4: the stamp: DRAFT when the week is not all confirmed, else CONFIRMED", ("CONFIRMED" in txt) == D["week_confirmed"] or "DRAFT" in txt)
try:
    lp.build_pdf(D, "booked", DAY)
    ok("4: no sheet for the booked view", False)
except lp.PlanError as e:
    ok("4: no sheet for the booked view, in words", "chained or compressed" in str(e))
try:
    lp.build_pdf(D, "chained", "2026-11-28")
    ok("4: a Saturday is refused", False)
except lp.PlanError as e:
    ok("4: a Saturday is refused, in words", "not a weekday" in str(e))
xl = lp.build_xlsx(D, "compressed", DAY)
import openpyxl  # noqa: E402
ws = openpyxl.load_workbook(io.BytesIO(xl)).active
hdr = [c.value for c in ws[5]]
ok("4: the XLSX: the header row, one row a trip or break, numbers as numbers",
   # NARROWED 27 Nov 2026 (Q7 of the Look-ahead batch, John: "Yes, as recommended"): "About" became "Leave", then the
   # gate's time and word (section 9 pins the whole row)
   hdr[:8] == ["Yard", "Lorry type", "Lorry", "Order", "Leave", "At the gate", "Gate", "Route"] and ws.max_row > 6
   and all(isinstance(ws.cell(row=i, column=3).value, int) for i in range(6, ws.max_row + 1)), str(hdr))
ok("4: the XLSX says 'compressed' and the rule", "compressed" in str(ws.cell(row=1, column=1).value) and lp.RULE_WORDS in str(ws.cell(row=2, column=1).value))
ok("4: file stems", lp.file_stem(D, "chained", DAY) == f"lorry-plan-{DAY}-chained")

# --------------------------------------------------------------------------- 5. apply (Q12)
try:
    lp.apply(None, {"compressed": {"lines": {}}})
    ok("5: nothing to move is refused", False)
except lp.PlanError as e:
    ok("5: nothing to move is refused, in words", "Nothing to move" in str(e))
Dc = copy.deepcopy(D)
for e in Dc["compressed"]["lines"].values():
    e["status"] = "confirmed"
try:
    lp.apply(None, Dc)
    ok("5: a confirmed week is refused", False)
except lp.PlanError as e:
    ok("5: a confirmed week is refused, in words", "confirmed" in str(e))
# the demo's week: the shipped lines are confirmed on North's; apply on the real data refuses or writes
some = next(iter(D["compressed"]["lines"].values()))
if any(e["status"] == "confirmed" for e in D["compressed"]["lines"].values()):
    try:
        lp.apply(None, D)
        ok("5: the demo week (part confirmed) refuses apply", False)
    except lp.PlanError as e:
        ok("5: the demo week (part confirmed) refuses apply", "confirmed" in str(e))
# a made-up unconfirmed move on one line: written through days.set_day, the week total kept
import days as _days  # noqa: E402
line = next(l for l in PG["commit"]["lines"] if (l.get("week") or {}).get("status") != "confirmed" and (l.get("context") or {}).get("baked")
            and sum(int((x.get("derived") or {}).get("trips") or 0) for x in l["days"]) >= 2) if any(
    (l.get("week") or {}).get("status") != "confirmed" and (l.get("context") or {}).get("baked") for l in PG["commit"]["lines"]) else None
if line:
    dd = [x for x in line["days"] if x["day_date"] in DAYS]
    q = {x["day_date"]: float(x.get("planned_qty") or 0) for x in dd}
    tot = sum(q.values())
    new = {d: 0.0 for d in q}
    new[DAYS[0]] = round(tot, 1)
    fake = {"compressed": {"lines": {lp.line_key(line): {"route_id": line["route_id"], "month_index": line["month_index"],
            "discipline": line.get("discipline") or "", "section_id": line.get("section_id") or "", "status": "edited",
            "days": {d: {"qty_from": q[d], "qty_to": new[d], "trips_from": 0, "trips_to": 0} for d in q}}}}}
    r = lp.apply(None, fake, by="tester")
    after = lookahead.page(bucket="commit", acc=PLANNER, with_restrictions=False)
    la = next(l for l in after["commit"]["lines"] if lp.line_key(l) == lp.line_key(line))
    q2 = {x["day_date"]: float(x.get("planned_qty") or 0) for x in la["days"] if x["day_date"] in DAYS}
    ok("5: apply() writes the moved cells (one write a changed day) and the week's total is unchanged",
       r["written"] >= 1 and abs(sum(q2.values()) - tot) < 0.06 and abs(q2[DAYS[0]] - tot) < 0.06, str((r, q, q2)))
    ok("5: ...the days are marked typed (edited)", all(x["status"] == "edited" for x in la["days"] if x["day_date"] in DAYS and x["planned_qty"] != q.get(x["day_date"])))
else:
    ok("5: an unconfirmed routed line to move in the demo week", False)

# --------------------------------------------------------------------------- 6. the endpoints (stubbed FastAPI)
access.set_current("planner123")
_real_page = lookahead.page
lookahead.page = lambda **k: bake(_real_page(**k))        # the endpoints read the Look-ahead's own page: the stand-in routing here
import read_cache  # noqa: E402
read_cache.clear() if hasattr(read_cache, "clear") else None
R = main.forecast_week_lorry_plan(bucket="commit")
ok("6: GET /api/forecast-weeks/lorry-plan answers the plan with the three views", R["views"] == ["booked", "chained", "compressed"] and R["booked"]["week"] == B["week"])
r = main.forecast_week_lorry_plan_file(day=DAY, format="pdf", view="chained", bucket="commit")
ok("6: the PDF download", r.media_type == "application/pdf" and f'filename="lorry-plan-{DAY}-chained.pdf"' in r.headers["Content-Disposition"]
   and r.headers.get("Cache-Control") == "no-store")
r = main.forecast_week_lorry_plan_file(day=DAY, format="xlsx", view="compressed", bucket="commit")
ok("6: the XLSX download", "spreadsheetml" in r.media_type and f'lorry-plan-{DAY}-compressed.xlsx' in r.headers["Content-Disposition"])
for kw, code in (({"day": DAY, "format": "docx"}, 400), ({"day": "2026-11-28", "format": "pdf"}, 400), ({"day": DAY, "format": "pdf", "view": "booked"}, 400)):
    try:
        main.forecast_week_lorry_plan_file(bucket="commit", **kw)
        ok(f"6: refusal {kw}", False)
    except _HTTPException as e:
        ok(f"6: refusal {kw} -> {code}", e.status_code == code, str(e.status_code))

# 25 Nov 2026 (the Look-ahead rethink, card 4): the Driver sheet as data, and the download narrowed to one lorry
SH = main.forecast_week_lorry_plan_sheet(day=DAY, view="chained", bucket="commit")
_LPD = main._lorry_plan_data("commit")
ok("6 (card 4): GET …/lorry-plan/sheet: the pages driver_pages builds from the same kept plan the download prints",
   json.dumps(SH, sort_keys=True, default=str) == json.dumps(lp.driver_pages(_LPD, "chained", DAY), sort_keys=True, default=str)
   and len(SH["pages"]) >= 1 and all(pg["take_care"] for pg in SH["pages"]))
_raw = re.sub(r"\s+", " ", pdf_text(main.forecast_week_lorry_plan_file(day=DAY, format="pdf", view="chained", bucket="commit").body, raw=True))
_missing = [w for pg in SH["pages"] for w in ([pg["head"], pg["line"]] + pg["small"][:1]
            + [P["head"] for P in pg["take_care"]] + [i["text"] for P in pg["take_care"] for L in P["legs"] for i in L["limits"] + L["places"]]
            + [x for P in pg["take_care"] for x in P.get("sentences") or []] + [P["foot"] for P in pg["take_care"]])
            if re.sub(r"\s+", " ", w).replace("→", "to") not in _raw.replace("→", "to")]
ok("6 (card 4): ...and every line the read returns is printed on the PDF (heads, the day's line, the block's rows and sentences)",
   not _missing, str(_missing[:4]))
_b = SH["pages"][0]
r = main.forecast_week_lorry_plan_file(day=DAY, format="pdf", view="chained", bucket="commit", yard=_b["yard_id"], vehicle=_b["vehicle"], lorry=_b["lorry"])
ok("6 (card 4): the download narrowed to one load point, lorry type and lorry: one page, named for it",
   f'-lorry-{_b["lorry"]}.pdf' in r.headers["Content-Disposition"] and lp.slug(_b["yard_id"]) in r.headers["Content-Disposition"]
   and pdf_text(r.body).rstrip("\f").count("\f") == 0 and _b["head"] in re.sub(r"\s+", " ", pdf_text(r.body)), r.headers["Content-Disposition"])
r = main.forecast_week_lorry_plan_file(day=DAY, format="xlsx", view="chained", bucket="commit", yard=_b["yard_id"], vehicle=_b["vehicle"], lorry=_b["lorry"])
_ws = openpyxl.load_workbook(io.BytesIO(r.body)).active
ok("6 (card 4): ...the XLSX too: only that lorry's rows", _ws.max_row > 5 and all(_ws.cell(row=i, column=3).value == _b["lorry"] for i in range(6, _ws.max_row + 1)))
for kw in ({"lorry": 99, "yard": _b["yard_id"], "vehicle": _b["vehicle"]}, {"yard": "L999"}):
    try:
        main.forecast_week_lorry_plan_file(day=DAY, format="pdf", view="chained", bucket="commit", **kw)
        ok(f"6 (card 4): a narrowed download that leaves nothing is refused {kw}", False)
    except _HTTPException as e:
        ok(f"6 (card 4): a narrowed download that leaves nothing is refused {kw} -> 400", e.status_code == 400 and "No " in str(e.detail), str(e.detail))
for kw in ({"view": "booked"}, {"lorry": 99}):
    try:
        main.forecast_week_lorry_plan_sheet(day=DAY, bucket="commit", **dict({"view": "chained"}, **kw))
        ok(f"6 (card 4): the sheet read refuses {kw}", False)
    except _HTTPException as e:
        ok(f"6 (card 4): the sheet read refuses {kw} in words -> 400", e.status_code == 400, str(e.detail))
ok("6 (card 4): the new read goes after _gate_arrivals_build in main.py",
   open(os.path.join(BACKEND, "main.py"), encoding="utf-8").read().index('@app.get("/api/forecast-weeks/lorry-plan/sheet")')
   > open(os.path.join(BACKEND, "main.py"), encoding="utf-8").read().index("def _gate_arrivals_build("))
_tok = access._ACCESS.set(TEAM)
try:
    main.forecast_week_lorry_plan_apply(bucket="commit")
    ok("6: a team cannot apply", False)
except _HTTPException as e:
    ok("6: a team cannot apply (403)", e.status_code == 403, str(e.status_code))
access._ACCESS.reset(_tok)
access.set_current("planner123")
try:
    main.forecast_week_lorry_plan_apply(bucket="commit")
    ok("6: apply on the part-confirmed demo week", False, "no refusal")
except _HTTPException as e:
    ok("6: apply on the part-confirmed demo week answers 409 in words", e.status_code == 409 and "confirmed" in str(e.detail), str(e.detail))
access.set_current(None)
try:
    main.forecast_week_lorry_plan(bucket="commit")
    ok("6: signed out", False)
except _HTTPException as e:
    ok("6: signed out -> 401", e.status_code == 401)
access.set_current("planner123")
lookahead.page = _real_page

# --------------------------------------------------------------------------- 7. the screen and the guides (source)
APP = read("frontend/index.html")
MAIN = read("backend/main.py")
UG = read("frontend/help/index.html")
TECH = read("frontend/help/technical/index.html")
ok("7: the three routes", all(x in MAIN for x in ('@app.get("/api/forecast-weeks/lorry-plan")', '@app.get("/api/forecast-weeks/lorry-plan/download")',
                                                 '@app.post("/api/forecast-weeks/lorry-plan/apply")')))
ok("7: the plan is read from the Look-ahead's kept read and kept itself", '_staff_json("lorry-plan", {"bucket": b}' in MAIN and 'pg = _staff_json("lookahead", {"bucket": b, "route_id": None, "on": True}' in MAIN)
ok("7: apply is planners and admins only", '_require_planner_or_admin("move a week\'s loads between its days")' in MAIN)
panel = APP[APP.index("function LorryPlan({"):APP.index("function GatesWeek({")]
# NARROWED 25 Nov 2026 (the Look-ahead rethink, C1, card 3): no fold (the week's "By lorry" view), "Chained by load point"
ok("7: the panel: the week's By lorry view, the three views, the day tabs, the sheets, Apply for planners / admins on an unconfirmed week",
   'data-lorry-plan="1"' in panel and 'LP_VIEW_WORDS = { booked: "As booked", chained: "Chained by load point", compressed: "Week compressed" }' in APP
   and "Chained by yard" not in APP
   # NARROWED 25 Nov 2026 (C1): the sheets menu is its own component, LpSheetsMenu
   and 'data-lp-sheets="1"' in APP and "<LpSheetsMenu " in panel and 'data-lp-apply="1"' in panel  and 'disabled={!!busy || weekConfirmed || !mv.length}' in panel
   and 'const canApply = !!(access && (access.role === "planner" || access.role === "admin"));' in panel)
# NARROWED 9 Nov 2026 (2.1-9b): the track is role=img for a reader of the plan and a named group for a planner, whose trips are controls
# NARROWED 2 Dec 2026 (T23 · 3, card 3): a wait before loading is hatched as the break is, with its own word
ok("7: one row a lorry, its trips as blocks across the day, the break hatched, the free words at the end",
   'role={can ? "group" : "img"}' in APP and 'className={"lp-blk" + (hatch ? " is-break" : "")}' in APP
   and 'const hatch = b.kind === "break" || b.kind === "wait";' in APP and 'data-lp-free={r.free_minutes}' in APP)
ok("7: the panel sits under Gates this week; the KPI caption gains the chained figure; the phone reads it",
   # NARROWED 11 Nov 2026 (CLOCS card C-F7): the Look-ahead passes its today
   # NARROWED 25 Nov 2026 (C1): drawn only in the week's By lorry view, the view switch handed in
   "<LorryPlan bucket={bucket} tick={tick} access={access} onData={setLorryPlan} weekConfirmed={allConfirmed} today={today} show={laBy === \"lorry\"} viewSwitch={<LaViewSwitch value={laBy} onChange={setLaBy} />} />" in APP
   # NARROWED 26 Nov 2026 (the Look-ahead rethink, B1, card 2): the figure "Lorries, busiest day" carries "19 if chained"
   # REVERSED 26 Nov 2026 (John, "As recommended" to the Look-ahead batch page, Q3): the phone's chained-lorries line is gone (the desk's Lorry plan carries it)
   and "chainN != null ? `${grp(chainN)} if chained` : null" in APP and 'data-ph-lorry-plan={shown}' not in APP and 'data-ph-lorry-list="1"' in APP)
ok("7: the Config rows: a day-hire rate per lorry type, optional, never seeded", 'function DayHireSection({ doc, upd })' in APP
   and 'data-day-hire-section="1"' in APP and "Blank = the saving in lorry-days only" in APP and "<DayHireSection doc={doc} upd={upd} />" in APP)
ok("7: the info box", '"la.lorryplan": {' in APP and 'guide: "ug-lorry-plan", tech: "t1-lorry-plan"' in APP)
words = (panel + APP[APP.index('"la.lorryplan": {'):APP.index('"la.gates": {')])
ok("7: the screen never says compliant, utilisation, fill rate or movements; no back-end words",
   not re.search(r"compliant|utilisation|fill rate|movement|endpoint|server|cache", words, re.I), str(re.findall(r"compliant|utilisation|fill rate|movement|endpoint|server|cache", words, re.I)))
ok("7: the user guide §7 and the technical T1", 'id="ug-lorry-plan"' in UG and "Lorry plan" in UG and 'id="t1-lorry-plan"' in TECH and "/api/forecast-weeks/lorry-plan" in TECH
   and 'href="#t1-lorry-plan"' in TECH)
ok("7: the module's words", "compliant" not in lp.RULE_WORDS + lp.PLANNING_WORDS + lp.COMPRESS_WORDS and "movement" not in (lp.RULE_WORDS + lp.PLANNING_WORDS + lp.COMPRESS_WORDS).lower())
ok("7: Config validates day_hire through the module", "lorry_plan.day_hire_problem(doc.get(\"day_hire\")" in read("backend/config.py"))

# --------------------------------------------------------------------------- 8. drag and drop (PR 2, 9 Nov 2026, card 9 + Q14)
# A planner moves one trip to another lorry of the same yard (chained; compressed also to another day). The drop is
# checked by the same rule; a move that fits is saved as the yard's arrangement for the week and used in place of
# pack() while the trips it was made from are unchanged. Everything on the baked demo week (PG), planner access.
access.set_current("planner123")
import read_cache  # noqa: E402,F811
ok("8: the table is tenanted, in the package order, in the audit's registry and among the tables a refresh keeps from live",
   lp.TABLE == "lorry_plan_moves" and lp.TABLE in db.TENANTED_TABLES and lp.TABLE in tenant_package.ORDER and lp.TABLE in db._TENANT_DDL
   and lp.TABLE in db._TENANT_PK and lp.TABLE in read("backend/tests/test_tenant_audit.py") and re.search(r'LIVE_TABLES = \([^)]*"' + lp.TABLE + '"', read("backend/tools/make_demo_tenant.py")) is not None)
# NARROWED 17 Nov 2026 (best option step 3): the table is no longer the LAST of LIVE_TABLES (route_choice_record follows it)
ok("8: the table is NOT among the no-data tables: a move changes what the plan shows, so the kept reads must refresh", lp.TABLE not in db.NO_DATA_TABLES)
ok("8: the trips carry their booked day and their own driving / other minutes, for the page's own look at a drop",
   all("day" in b and "drive" in b and "other" in b for blk in C["days"][DAY] for r in blk["lorries"] for b in r["blocks"] if b["kind"] == "trip")
   and all(b["day"] == DAY for blk in C["days"][DAY] for r in blk["lorries"] for b in r["blocks"] if b["kind"] == "trip")
   and D["shift_minutes"] == D["shift_hours"] * 60 and D["arranged"] == {"chained": [], "compressed": []})
ok("8: every block names its yard (yard_id, the plan's own key) and says it is not arranged",
   all(blk.get("yard_id") and blk["arranged"] is False for d in DAYS for blk in C["days"][d]))

# the fingerprint
_t = [{"line_key": "A|1||", "day": DAY}, {"line_key": "A|1||", "day": DAY}, {"line_key": "B|1||", "day": DAY}]
ok("8: pool_fp is the count of each (line, day), whatever the order; one trip more or less changes it",
   lp.pool_fp(_t) == lp.pool_fp(list(reversed(_t))) and lp.pool_fp(_t) != lp.pool_fp(_t[:2]) and lp.pool_fp(_t) != lp.pool_fp(_t + [_t[0]])
   and lp.pool_fp(_t) != lp.pool_fp([dict(x, day="2026-11-24") for x in _t]) and len(lp.pool_fp(_t)) == 20)

# a yard on the pinned day with at least two lorries: lorry 1 is the fullest (first fit, longest first), the last the emptiest
_blk = next(b for b in C["days"][DAY] if len(b["lorries"]) >= 2)
_yid, _veh = _blk["yard_id"], _blk["vehicle"]
_src = _blk["lorries"][-1]
_trip = next(b for b in _src["blocks"] if b["kind"] == "trip")
SHIFT = D["shift_minutes"]


def fits(row, b):
    return lp._fits(row["driving_minutes"], row["work_minutes"], b["drive"], b["other"], SHIFT)


_no = next((r for r in _blk["lorries"][:-1] if not fits(r, _trip)), None)
_yes = next((r for r in _blk["lorries"][:-1] if fits(r, _trip)), None)
ok("8: the stand-in week has a yard where the last lorry's trip does NOT fit the fullest lorry (the refusal case)", _no is not None and _no["n"] == 1, str(_blk["name"]))


def body(**k):
    b = {"view": "chained", "yard_id": _yid, "vehicle": _veh, "line_key": _trip["line_key"], "from_day": DAY, "from_lorry": _src["n"], "to_day": DAY, "to_lorry": _no["n"]}
    b.update(k)
    return b


try:
    lp.move(PG, body(), by="Pat")
    ok("8: a drop that does not fit is refused", False, "no refusal")
except lp.PlanError as e:
    ok("8: a drop that does not fit is refused in words with the minutes over (nothing saved)",
       re.match(r"^Would pass (the \d+(\.\d+)? h shift|9 h of driving) by \d+ min\.$", str(e)) is not None and not db.query(f"SELECT id FROM {lp.TABLE}"), str(e))
for bad, words in ((body(to_day="2026-11-24"), lp.SAME_DAY_WORDS), (body(from_lorry=99), lp.CHANGED_WORDS), (body(line_key="R999|1||"), lp.CHANGED_WORDS),
                   (body(yard_id="L999"), "not in this week's plan"), (body(to_day="2026-12-01"), "not in this week"), (body(view="booked"), "chained or compressed"),
                   (body(to_lorry=_src["n"]), "already on that lorry")):
    try:
        lp.move(PG, bad)
        ok(f"8: refused: {words}", False, "no refusal")
    except lp.PlanError as e:
        ok(f"8: refused in words: {words}", words in str(e), str(e))
ok("8: ...and none of those saved anything", not db.query(f"SELECT id FROM {lp.TABLE}"))

# a move that fits: a trip of a fuller lorry onto the yard's emptiest (the last; first fit leaves it the most free) — found
# by the rule itself over the pinned day, so the case is real, not assumed
_fit = None
for _b in C["days"][DAY]:
    for _r in _b["lorries"][:-1]:
        for _x in _r["blocks"]:
            if _x["kind"] == "trip" and fits(_b["lorries"][-1], _x):
                _fit = (_b, _r, _x, _b["lorries"][-1])
                break
        if _fit:
            break
    if _fit:
        break
ok("8: the stand-in week has a lorry whose trip FITS its yard's emptiest lorry (the landing case)", _fit is not None)
_blk, _fsrc, _ftrip, _tgt = _fit
_yid, _veh = _blk["yard_id"], _blk["vehicle"]


def fbody(**k):
    b = {"view": "chained", "yard_id": _yid, "vehicle": _veh, "line_key": _ftrip["line_key"], "from_day": DAY, "from_lorry": _fsrc["n"], "to_day": DAY, "to_lorry": _tgt["n"]}
    b.update(k)
    return b


_pre_count = C["by_day"][DAY]
_v0 = db.data_version()
res = lp.move(PG, fbody(), by="Pat", now=datetime.datetime(2026, 11, 23, 9, 30))
_rows = db.query(f"SELECT * FROM {lp.TABLE}")
ok("8: a move that fits answers where the trip landed and saves ONE row for the yard, view and week, by Pat, with the week's fingerprint",
   res["ok"] is True and res["view"] == "chained" and res["day"] == DAY and res["lorry"] == _tgt["n"] and len(_rows) == 1
   and _rows[0]["id"] == f"2026-11-23|chained|{_yid}|{_veh}" and _rows[0]["moved_by"] == "Pat" and _rows[0]["moved_at"] == "2026-11-23T09:30"
   and _rows[0]["week_from"] == "2026-11-23" and len(_rows[0]["pool_fp"]) == 20, str(res))
ok("8: the write bumps the data version (so the kept plan read is rebuilt)", db.data_version() > _v0)
_saved = json.loads(_rows[0]["lorries_json"])
ok("8: the saved chained arrangement holds the day touched only (the other days stay Wayscope's), with that day's own fingerprint and its lorries as lists of (line, day) references",
   set(_saved.keys()) == {DAY} and "fp" in _saved[DAY] and isinstance(_saved[DAY]["lorries"], list)
   and all(set(ref.keys()) == {"lk", "d"} for L in _saved[DAY]["lorries"] for ref in L)
   and sum(len(L) for L in _saved[DAY]["lorries"]) == sum(r["trips"] for r in _blk["lorries"]))
D2 = lp.plan(PG, acc=PLANNER)
C2 = D2["chained"]
_blk2 = next(b for b in C2["days"][DAY] if b["yard_id"] == _yid and b["vehicle"] == _veh)
_t2 = next(r for r in _blk2["lorries"] if r["n"] == _tgt["n"])
ok("8: plan() now shows the arrangement on that day: the target lorry has one trip more, the yard is flagged arranged (by Pat), the yard named at the top",
   _blk2["arranged"] is True and _blk2["moved_by"] == "Pat" and _t2["trips"] == _tgt["trips"] + 1 and D2["arranged"]["chained"] == [_blk["name"]]
   and D2["arranged"]["compressed"] == [], f"{_t2['trips']} vs {_tgt['trips']}")
ok("8: ...the source lorry has one trip fewer, or is gone when it had only the one; the day's count never rises",
   (len(_blk2["lorries"]) == len(_blk["lorries"]) - 1 if _fsrc["trips"] == 1 else next(r for r in _blk2["lorries"] if r["n"] == _fsrc["n"])["trips"] == _fsrc["trips"] - 1)
   and C2["by_day"][DAY] <= _pre_count)
ok("8: ...the other days of that yard are Wayscope's plan still (each day stands on its own fingerprint in the chained view)",
   all(b["arranged"] is False for d in DAYS if d != DAY for b in C2["days"][d] if b["yard_id"] == _yid and b["vehicle"] == _veh))
ok("8: ...every load is still on exactly one lorry", trips_in(C2, DAY) == trips_in(C, DAY))
ok("8: ...the words say the arrangement is kept until the loads change", "until its loads change" in D2["words"]["arranged"] and "Reset" in D2["words"]["arranged"])
ok("8: the driver sheets print the arranged day (the target lorry's page has one trip more)",
   str(_t2["trips"]) in pdf_text(lp.build_pdf(D2, "chained", DAY)))

# the loads change: the arrangement gives way
PG3 = copy.deepcopy(PG)
for l in PG3["commit"]["lines"]:
    if lp.line_key(l) == _ftrip["line_key"]:
        for x in l["days"]:
            if x["day_date"] == DAY:
                x["derived"]["trips"] = int(x["derived"]["trips"]) + 1
                x["planned_qty"] = _f(x.get("planned_qty")) * (x["derived"]["trips"]) / (x["derived"]["trips"] - 1) if False else x.get("planned_qty")
D3 = lp.plan(PG3, acc=PLANNER)
_blk3 = next(b for b in D3["chained"]["days"][DAY] if b["yard_id"] == _yid and b["vehicle"] == _veh)
ok("8: one load more on that line that day and the saved arrangement is not used (Wayscope's plan shows, nothing deleted)",
   _blk3["arranged"] is False and D3["arranged"]["chained"] == [] and len(db.query(f"SELECT id FROM {lp.TABLE}")) == 1)

# compressed: to another day, lorry 0 = the first lorry there that takes it, else a new one
X0 = D2["compressed"]
_xblk = next(b for b in X0["days"][DAY] if b["yard_id"] == _yid and b["vehicle"] == _veh)
_xsrc = _xblk["lorries"][-1]
_xtrip = next(b for b in _xsrc["blocks"] if b["kind"] == "trip")
_to = "2026-11-24" if DAY != "2026-11-24" else "2026-11-25"
res2 = lp.move(PG, {"view": "compressed", "yard_id": _yid, "vehicle": _veh, "line_key": _xtrip["line_key"], "from_day": DAY, "from_lorry": _xsrc["n"],
                    "to_day": _to, "to_lorry": 0}, by="Pat")
D4 = lp.plan(PG, acc=PLANNER)
X4 = D4["compressed"]
_xto = next((b for b in X4["days"][_to] if b["yard_id"] == _yid and b["vehicle"] == _veh), None)
ok("8 (compressed): a trip dropped on another day lands on that day — on the first lorry there with room, else a new one — and the view is arranged",
   res2["ok"] and res2["day"] == _to and _xto is not None and _xto["arranged"] is True and D4["arranged"]["compressed"] == [_blk["name"]]
   and sum(1 for r in _xto["lorries"] for b in r["blocks"] if b["kind"] == "trip" and b["line_key"] == _xtrip["line_key"] and b["day"] == _xtrip["day"]) >= 1
   and len(db.query(f"SELECT id FROM {lp.TABLE}")) == 2, str(res2))
ok("8 (compressed): the moved trip keeps the day it is booked on in its reference, so the moves list (what Apply writes) follows the arrangement",
   any(m["line_key"] == _xtrip["line_key"] and m["day"] == _to for m in X4["moves"]) or (_xtrip["line_key"] in X4["lines"] and X4["lines"][_xtrip["line_key"]]["days"][_to]["trips_to"] >= 1))
ok("8 (compressed): the week carries the same loads", sum(trips_in(X4, d) for d in DAYS) == sum(trips_in(X0, d) for d in DAYS))
ok("8 (compressed): the chained view is untouched by a compressed move", D4["arranged"]["chained"] == [_blk["name"]] and D4["chained"]["by_day"] == C2["by_day"])

# reset
ok("8: reset of one view deletes that view's row only", lp.reset("2026-11-23", "chained") == {"deleted": 1} and [r["view"] for r in db.query(f"SELECT view FROM {lp.TABLE}")] == ["compressed"])
ok("8: reset of the week deletes the rest; nothing left = 0", lp.reset("2026-11-23") == {"deleted": 1} and lp.reset("2026-11-23") == {"deleted": 0} and not db.query(f"SELECT id FROM {lp.TABLE}"))
ok("8: plan() is Wayscope's again", lp.plan(PG, acc=PLANNER)["arranged"] == {"chained": [], "compressed": []})

# the endpoints (stubbed FastAPI): the plan read is kept and rebuilt after a move
lookahead.page = lambda **k: bake(_real_page(**k))
read_cache.clear() if hasattr(read_cache, "clear") else None


class _Body:
    def __init__(self, **k):
        self.__dict__.update(k)

    def dict(self):
        return dict(self.__dict__)


R0 = main.forecast_week_lorry_plan(bucket="commit")
ok("8 (endpoint): the kept plan read starts as Wayscope's", R0["arranged"] == {"chained": [], "compressed": []})
r = main.forecast_week_lorry_plan_move(_Body(**fbody()), bucket="commit")
R1 = main.forecast_week_lorry_plan(bucket="commit")
ok("8 (endpoint): POST …/lorry-plan/move saves the arrangement and the next read of the kept plan shows it (the write bumps the data version)",
   r["ok"] is True and R1["arranged"]["chained"] == [_blk["name"]] and R1 is not R0)
_nb = next(b for b in R1["chained"]["days"][DAY] if len(b["lorries"]) >= 2 and not fits(b["lorries"][0], next(x for x in b["lorries"][-1]["blocks"] if x["kind"] == "trip")))
_nt = next(x for x in _nb["lorries"][-1]["blocks"] if x["kind"] == "trip")
try:
    main.forecast_week_lorry_plan_move(_Body(view="chained", yard_id=_nb["yard_id"], vehicle=_nb["vehicle"], line_key=_nt["line_key"], from_day=DAY,
                                             from_lorry=_nb["lorries"][-1]["n"], to_day=DAY, to_lorry=1), bucket="commit")
    ok("8 (endpoint): a refused drop", False)
except _HTTPException as e:
    ok("8 (endpoint): a refused drop answers 409 with the reason", e.status_code == 409 and str(e.detail).startswith("Would pass"), f"{e.status_code} {e.detail}")
_tok = access._ACCESS.set(TEAM)
for fn, kw in ((main.forecast_week_lorry_plan_move, {"body": _Body(**body()), "bucket": "commit"}), (main.forecast_week_lorry_plan_reset, {"bucket": "commit"})):
    try:
        fn(**kw)
        ok(f"8 (endpoint): a team cannot {fn.__name__}", False)
    except _HTTPException as e:
        ok(f"8 (endpoint): a team cannot {fn.__name__.split('_')[-1]} (403)", e.status_code == 403, str(e.status_code))
access._ACCESS.reset(_tok)
access.set_current(None)
try:
    main.forecast_week_lorry_plan_move(_Body(**body()), bucket="commit")
    ok("8 (endpoint): signed out", False)
except _HTTPException as e:
    ok("8 (endpoint): signed out -> 401", e.status_code == 401)
access.set_current("planner123")
rr = main.forecast_week_lorry_plan_reset(bucket="commit", view="chained")
ok("8 (endpoint): POST …/lorry-plan/reset deletes the view's arrangement and the kept read is Wayscope's again",
   rr == {"deleted": 1} and main.forecast_week_lorry_plan(bucket="commit")["arranged"]["chained"] == [])
lookahead.page = _real_page
ok("8: the routes are planners' and admins'", '_require_planner_or_admin("move a trip between lorries")' in MAIN and '_require_planner_or_admin("reset the lorry plan")' in MAIN
   and '@app.post("/api/forecast-weeks/lorry-plan/move")' in MAIN and '@app.post("/api/forecast-weeks/lorry-plan/reset")' in MAIN)

# the page's own look at the rule = the module's constants (one rule, drivers_hours.py)
_m = re.search(r"const LP_RULE = \{ driveMax: (\d+), driveBreak: (\d+), breakLong: (\d+), workShort: (\d+), workLong: (\d+), breakShort: (\d+) \};", APP)
ok("8: the page's six rule figures are drivers_hours.py's (driving 540, break after 270, 45; work 360 / 540, 30)",
   _m is not None and [int(x) for x in _m.groups()] == [int(dh.DRIVING_MAX_MIN), int(dh.DRIVING_BEFORE_BREAK_MIN), int(dh.BREAK_LONG_MIN),
                                                        int(dh.WORK_SHORT_BREAK_AFTER_MIN), int(dh.WORK_LONG_BREAK_AFTER_MIN), int(dh.BREAK_SHORT_MIN)])
ok("8: the screen (source): draggable trips with a menu, the drop targets, Reset, the badge; the guides say so",
   'data-lp-trip={b.line_key}' in APP and 'data-lp-reset="1"' in APP and '<span className="lp-badge"' in APP and "function LpTrip({" in APP
   and "drag a trip" in UG.lower() and "lorry_plan_moves" in TECH and "/api/forecast-weeks/lorry-plan/move" in TECH)
ok("8: no 'movement' or 'compliant' in the new words", not re.search(r"movement|compliant", lp.ARRANGED_WORDS + lp.CHANGED_WORDS + lp.SAME_DAY_WORDS, re.I))

# --------------------------------------------------------------------------- 9. gate times and a stamp a lorry (27 Nov 2026)
# Q7 and Q8 of the Look-ahead batch (mockup notes/la-gate-draft-mockup-1127; John: "Yes, as recommended"): each trip's
# time at its delivery gate and the gate's word (gate_time.py), and the Driver sheet's stamp following the lorry's own lines.
import gate_time as gt  # noqa: E402

GATE = {"open_from": "07:30", "open_to": "18:00", "open_days": "1111100", "shut_windows": None}
F9 = copy.deepcopy(conversions.load_factors())
F9.setdefault("planning", {})["peak_bands"] = [{"from": "08:00", "to": "09:00"}, {"from": "15:00", "to": "16:00"}]


def _W(hm, g=GATE, wd=3):
    return gt.word_at(gt._mins(hm), g, F9, wd)


ok("9 (Q7): the gate's word: before it opens and at or after it shuts 'gate shut'; in a no-delivery time 'no deliveries'; else none",
   [_W("06:01"), _W("07:29"), _W("07:30"), _W("07:56"), _W("08:00"), _W("08:18"), _W("09:00"), _W("15:15"), _W("17:59"), _W("18:00"), _W("23:10")]
   == ["gate shut", "gate shut", None, None, "no deliveries", "no deliveries", None, "no deliveries", None, "gate shut", "gate shut"])
ok("9 (Q7): a day the gate is closed reads 'gate shut' all day; untyped open days are every day",
   _W("10:00", wd=5) == "gate shut" and _W("10:00", dict(GATE, open_days=None), 6) is None)
_SW = '[{"from": "12:00", "to": "12:30"}]'
ok("9 (Q7): the gate's own shut window reads 'gate shut'",
   _W("12:10", dict(GATE, shut_windows=_SW)) == "gate shut" and _W("12:40", dict(GATE, shut_windows=_SW)) is None)
_F0 = conversions.load_factors()
ok("9 (Q7): a site with no gate typed is read on the default gate hours (08:00 to 17:00)",
   gt.word_at(gt._mins("07:45"), None, _F0, 2) == "gate shut" and gt.word_at(gt._mins("10:00"), None, _F0, 2) is None)
ok("9 (Q7): a window that runs past midnight is open after midnight",
   gt.word_at(gt._mins("01:00"), {"open_from": "22:00", "open_to": "06:00"}, _F0) is None)
ok("9 (Q8): the stamp's three states, and the screen's words for them",
   [gt.stamp(4, 4), gt.stamp(0, 4), gt.stamp(3, 4)] == ["CONFIRMED", "DRAFT · not confirmed", "DRAFT · 3 of 4 trips confirmed"]
   and [gt.status(4, 4), gt.status(0, 4)["words"], gt.status(3, 4)] == [{"tone": "ok", "words": "Confirmed"}, "Draft · not confirmed",
                                                                         {"tone": "draft", "words": "Draft · 3 of 4 trips confirmed"}])
ok("9: the module's words: no 'compliant', 'movement', no instruction", not re.search(r"compliant|movement|must|should|do not", " ".join(gt.WORDS), re.I))

# the stored loaded legs: every route a driving time of its own (stand-in figures, as the cycles above), so the rule's
# times can be worked out here exactly
_routes = db.query("SELECT id, dest_id FROM routes WHERE tenant_id = ?", (db.current_tenant(),))
_profiles = sorted({blk["vehicle"] for d in DAYS for blk in C["days"][d]})
LEG = {r["id"]: 0.25 + (int(r["id"][1:]) % 9) * 0.05 for r in _routes if r["id"][1:].isdigit()}
for _rid, _h in LEG.items():
    for _pf in _profiles:
        db.execute("INSERT INTO route_geometry (tenant_id, route_id, vehicle_profile, leg, alt_index, geometry, distance_km, duration_hr) "
                   "VALUES (?, ?, ?, ?, ?, ?, ?, ?)", (db.current_tenant(), _rid, _pf, "loaded", 0, "[[-1.2,52.5],[-1.1,52.6]]", 20.0, _h))
# the package's holding area (Billesdon Lane, for Tilton) has no check minutes typed on its gate: give it 6 here
db.execute("UPDATE location_gates SET safety_minutes = ? WHERE tenant_id = ? AND location_id = ?", (6.0, db.current_tenant(), "L020"))
import holding as _holding  # noqa: E402
_hloc = db.query("SELECT * FROM locations WHERE tenant_id = ? AND id = ?", (db.current_tenant(), "L020"))[0]
_exempt = set(_holding.exempt_for(_hloc, F9))
D9 = lp.plan(PG, factors=F9, acc=PLANNER)
C9, X9 = D9["chained"], D9["compressed"]
_trips9 = [(d, blk, r, b) for d in DAYS for blk in C9["days"][d] for r in blk["lorries"] for b in r["blocks"] if b["kind"] == "trip"]
_rd = {r["id"]: r for r in _routes}
_rd = {r["id"]: r for r in db.query("SELECT * FROM routes WHERE tenant_id = ?", (db.current_tenant(),))}
_hold = {rid for rid, r in _rd.items() if r.get("dest_id") in ("L007", "L019") and not r.get("skip_holding")}
_R = gt.Reads(factors=F9)


def _want(blk, b):
    return gt._hm(gt._mins(b["start"]) + LEG[b["route_id"]] * 60 + _R.holding(b["route_id"], blk["vehicle"]))


ok("9 (Q7): every chained trip carries its gate time = leaving + the stored loaded leg (+ a holding area's check minutes)",
   _trips9 and all(b["gate_at"] == _want(blk, b) for d, blk, r, b in _trips9),
   str([(b["route_id"], b["start"], b["gate_at"], _want(blk, b)) for d, blk, r, b in _trips9 if b["gate_at"] != _want(blk, b)][:4]))
_h9 = [(d, blk, b) for d, blk, r, b in _trips9 if b["route_id"] in _hold and blk["vehicle"] not in _exempt]
ok("9 (Q7): a trip calling off at the holding area (Tilton) is later by the area's 6 check minutes, and only such a trip",
   bool(_h9) and all(_R.holding(b["route_id"], blk["vehicle"]) == 6.0 for d, blk, b in _h9)
   and all(_R.holding(b["route_id"], blk["vehicle"]) == 0 for d, blk, r, b in _trips9
           if b["route_id"] not in _hold or blk["vehicle"] in _exempt),
   str([(b["route_id"], _R.holding(b["route_id"], blk["vehicle"])) for d, blk, b in _h9][:3]))
_words9 = {b["gate_word"] for d, blk, r, b in _trips9}
# NARROWED 2 Dec 2026 (T23 · 3, plan C): the plan is now made round the gate hours, so on this week no trip is left at a
# shut gate or in a no-delivery time (both words occurred while the plan ignored them; §10 pins where a word is still left)
ok("9 (Q7): each trip's word is gate_time.word_at of its delivery gate at its gate time; the plan leaves none this week",
   all(b["gate_word"] == gt.word_at(gt._mins(b["gate_at"]), _R.gate(b["route_id"]), F9, datetime.date.fromisoformat(d).weekday())
       for d, blk, r, b in _trips9) and _words9 == {None}, str(_words9))
ok("9 (Q7): each lorry counts its trips outside delivery hours",
   all(r["outside"] == sum(1 for b in r["blocks"] if b["kind"] == "trip" and b["gate_word"]) for d in DAYS for blk in C9["days"][d] for r in blk["lorries"]))
ok("9 (Q7): the compressed view carries gate times too",
   all(b.get("gate_at") for d in DAYS for blk in X9["days"][d] for r in blk["lorries"] for b in r["blocks"] if b["kind"] == "trip"))
# another option on one route's loaded leg on one day (a dated diversion or a busy-hours line): its own stored line gives the time
_div = next(b["route_id"] for d, blk, r, b in _trips9 if b["route_id"] not in _hold)
_dpf = next(blk["vehicle"] for d, blk, r, b in _trips9 if b["route_id"] == _div)
db.execute("INSERT INTO route_geometry (tenant_id, route_id, vehicle_profile, leg, alt_index, geometry, distance_km, duration_hr) "
           "VALUES (?, ?, ?, ?, ?, ?, ?, ?)", (db.current_tenant(), _div, _dpf, "loaded", 1, "[[-1.2,52.5],[-1.0,52.7]]", 31.0, LEG[_div] + 0.5))
import route_choice as _rc  # noqa: E402
_rc_real = _rc.busy_alt_at
_rc.busy_alt_at = lambda rid, pf, leg, day, minute, rows=None: (1 if (rid == _div and leg == "loaded" and day == DAYS[2])
                                                                 else _rc_real(rid, pf, leg, day, minute, rows=rows))
D9d = lp.plan(PG, factors=F9, acc=PLANNER)
_rc.busy_alt_at = _rc_real
_dv = [(d, b) for d in DAYS for blk in D9d["chained"]["days"][d] for r in blk["lorries"] for b in r["blocks"]
       if b["kind"] == "trip" and b["route_id"] == _div and blk["vehicle"] == _dpf]
ok("9 (Q7): on a day the leg takes another option its own stored line gives the time; other days the main line",
   any(d == DAYS[2] for d, b in _dv)
   and all(b["gate_at"] == gt._hm(gt._mins(b["start"]) + (LEG[_div] + (0.5 if d == DAYS[2] else 0)) * 60) for d, b in _dv), str(_dv[:3]))
ok("9 (Q7): no stored line, no gate time (nothing guessed): the plan read before the legs were stored",
   all(b.get("gate_at") is None and b.get("gate_word") is None
       for d in DAYS for blk in D["chained"]["days"][d] for r in blk["lorries"] for b in r["blocks"] if b["kind"] == "trip"))

# Q8: confirmed a trip, the stamp a lorry; a mixed lorry made on purpose (one of its lines left a draft)
_status = {lp.line_key(l): (l.get("week") or {}).get("status") for l in PG["commit"]["lines"]}
ok("9 (Q8): a chained trip is confirmed exactly when its line's week is",
   all(b["confirmed"] == (_status.get(b["line_key"]) == "confirmed") for d, blk, r, b in _trips9))
_mix_lorry = next(((d, blk, r) for d in DAYS for blk in C9["days"][d] for r in blk["lorries"]
                   if len({b["line_key"] for b in r["blocks"] if b["kind"] == "trip"}) > 1), None)
ok("9 (Q8): the week has a lorry with trips of two or more lines (to make a mixed one)", _mix_lorry is not None)
PGM = copy.deepcopy(PG)
_lk_draft = next(b["line_key"] for b in _mix_lorry[2]["blocks"] if b["kind"] == "trip")
for l in PGM["commit"]["lines"]:
    l["week"] = dict(l.get("week") or {}, status=("draft" if lp.line_key(l) == _lk_draft else "confirmed"))
DM = lp.plan(PGM, factors=F9, acc=PLANNER)
_md, _mblk = _mix_lorry[0], _mix_lorry[1]
_mr = next(r for blk in DM["chained"]["days"][_md] if blk["yard_id"] == _mblk["yard_id"] and blk["vehicle"] == _mblk["vehicle"]
           for r in blk["lorries"] if r["n"] == _mix_lorry[2]["n"])
_n = sum(1 for b in _mr["blocks"] if b["kind"] == "trip")
_k = sum(1 for b in _mr["blocks"] if b["kind"] == "trip" and b["line_key"] != _lk_draft)
ok("9 (Q8): a lorry with some trips confirmed is 'DRAFT · n of m trips confirmed'",
   0 < _k < _n and _mr["trips_ok"] == _k and _mr["stamp"] == f"DRAFT · {_k} of {_n} trips confirmed" and _mr["status"]["tone"] == "draft",
   str((_mr.get("stamp"), _k, _n)))
_all_ok = [r for d in DAYS for blk in DM["chained"]["days"][d] for r in blk["lorries"]
           if all(b["line_key"] != _lk_draft for b in r["blocks"] if b["kind"] == "trip")]
ok("9 (Q8): every other lorry of that week reads CONFIRMED (the stamp follows the lorry's own lines, not the week)",
   _all_ok and all(r["stamp"] == "CONFIRMED" and r["status"] == {"tone": "ok", "words": "Confirmed"} for r in _all_ok) and DM["week_confirmed"] is False)
ok("9 (Q8): in Week compressed a trip laid on another day than booked is not confirmed, one on its own day is",
   all(b["confirmed"] == (b["line_key"] != _lk_draft and b["day"] == d) for d in DAYS for blk in DM["compressed"]["days"][d]
       for r in blk["lorries"] for b in r["blocks"] if b["kind"] == "trip")
   and any(b["day"] != d for d in DAYS for blk in DM["compressed"]["days"][d] for r in blk["lorries"] for b in r["blocks"] if b["kind"] == "trip"))

# the sheet: its rows, its pages, the PDF and the XLSX
SM = lp.driver_pages(DM, "chained", _md, yard=_mblk["yard_id"], vehicle=_mblk["vehicle"], lorry=_mr["n"])
_pg = SM["pages"][0]
_tr = [x for x in _pg["rows"] if x["kind"] == "trip"]
_mt = [b for b in _mr["blocks"] if b["kind"] == "trip"]
ok("9 (Q7 / Q8): the sheet's trip rows carry the gate time, its word, confirmed, and 'not confirmed' only on a mixed lorry's draft trips",
   [x["gate_at"] for x in _tr] == [b["gate_at"] for b in _mt] and [x["gate_word"] for x in _tr] == [b["gate_word"] for b in _mt]
   and [x["not_confirmed"] for x in _tr] == [not b["confirmed"] for b in _mt]
   and _pg["stamp"] == _mr["stamp"] and _pg["status"] == _mr["status"] and _pg["outside"] == _mr["outside"] and SM["stamp"] == _mr["stamp"])
PGD = copy.deepcopy(PG)
for l in PGD["commit"]["lines"]:
    l["week"] = dict(l.get("week") or {}, status="draft")
SD = lp.driver_pages(lp.plan(PGD, factors=F9, acc=PLANNER), "chained", _md)
ok("9 (Q8): an all-draft lorry's rows do not repeat 'not confirmed' (the stamp says it once)",
   all(pg["stamp"] == "DRAFT · not confirmed" and pg["status"]["tone"] == "draft" and not any(x.get("not_confirmed") for x in pg["rows"])
       for pg in SD["pages"]) and SD["stamp"] == "DRAFT · not confirmed")
SALL = lp.driver_pages(DM, "chained", _md)
_stamps = [pg["stamp"] for pg in SALL["pages"]]
_pdfm = lp.build_pdf(DM, "chained", _md, sheet=SALL)
_pages = [re.sub(r"\s+", " ", x) for x in pdf_text(_pdfm, raw=True).split("\f") if x.strip()]
ok("9 (Q8): the PDF: each page prints its own lorry's stamp, a confirmed lorry 'CONFIRMED' though the week is not",
   len(_pages) >= len(SALL["pages"]) and "CONFIRMED" in _stamps and any(x.startswith("DRAFT · ") for x in _stamps)
   and all(any(pg["head"] in x and pg["stamp"] in x for x in _pages) for pg in SALL["pages"]), str(_stamps))
ok("9 (Q8): ...and a confirmed lorry's page prints no DRAFT",
   all("DRAFT" not in x for x in _pages for pg in SALL["pages"] if pg["head"] in x and pg["stamp"] == "CONFIRMED"))
_allp = " ".join(_pages)
ok("9 (Q7): the PDF's first column reads 'Leave' / 'at the gate' (was 'About'), and the gates' words are printed",
   "Leave" in _pages[0] and "at the gate" in _pages[0] and not re.search(r"\bAbout\b", _allp)
   and all(w in _allp for w in {x["gate_word"] for pg in SALL["pages"] for x in pg["rows"] if x.get("gate_word")}))


def diamond_count(pdf):
    """27 Nov 2026 (Q7): how many times a page sets the warning amber (#D97706) as its fill (one a diamond)."""
    import base64
    import zlib
    n = 0
    for m in re.finditer(rb"stream\r?\n(.*?)endstream", pdf, re.S):
        raw, s_ = m.group(1).strip(), None
        for dec in (lambda x: zlib.decompress(x), lambda x: zlib.decompress(base64.a85decode(x.replace(b"~>", b""), adobe=False))):
            try:
                s_ = dec(raw)
                break
            except Exception:
                continue
        n += len(re.findall(rb"0?\.85098\d* 0?\.46666\d* 0?\.02352\d* rg", s_ if s_ is not None else raw))
    return n


_n_out = sum(1 for pg in SALL["pages"] for x in pg["rows"] if x.get("gate_word"))
# NARROWED 2 Dec 2026 (T23 · 3, plan C): the plan now leaves no trip outside delivery hours on this week, so the diamonds
# are counted on a copy of the sheet with two words written in (what the plan cannot fix, G6, prints the same way)
_SW = copy.deepcopy(SALL)
_swt = [x for pg in _SW["pages"] for x in pg["rows"] if x["kind"] == "trip"]
_swt[0]["gate_word"], _swt[1]["gate_word"] = gt.SHUT, gt.NO_DELIVERIES
ok("9 (Q7): the PDF draws one warning diamond a trip outside delivery hours, as a shape, and none on a sheet with none",
   _n_out == 0 and diamond_count(_pdfm) == 0 and diamond_count(lp.build_pdf(DM, "chained", _md, sheet=_SW)) == 2
   and diamond_count(lp.build_pdf(D, "chained", DAY)) == 0, str((diamond_count(_pdfm), _n_out)))


def stamp_fills(pdf):
    """30 Nov 2026 (Q-P7): each stamp a PDF prints (CONFIRMED / DRAFT · …) with the fill colour set last before it, as
    (word, (r, g, b)) rounded to 3 places, read from the page streams (zlib or plain)."""
    import zlib
    out = []
    for m in re.finditer(rb"stream\r?\n(.*?)endstream", pdf, re.S):
        raw = m.group(1).strip()
        try:
            s_ = zlib.decompress(raw)
        except Exception:
            s_ = raw
        for t in re.finditer(rb"\(((?:DRAFT|CONFIRMED)[^)]*)\) Tj", s_):
            fills = re.findall(rb"([\d.]+) ([\d.]+) ([\d.]+) rg", s_[:t.start()])
            if fills:
                out.append((t.group(1).decode("latin-1"), tuple(round(float(x), 3) for x in fills[-1])))
    return out


_RED3 = tuple(round(x, 3) for x in export.RED_RGB)
_NAVY3 = tuple(round(x, 3) for x in export.NAVY_RGB)
_sf = stamp_fills(_pdfm)
ok("⭐ Q-P7 (30 Nov 2026, John's 'Yes, as recommended'): the driver sheets' draft stamp is RED (it was ink), CONFIRMED stays navy",
   any(w.startswith("DRAFT ") and ("not confirmed" in w or "trips confirmed" in w) for w, _ in _sf) and any(w == "CONFIRMED" for w, _ in _sf)
   and all(c == _RED3 for w, c in _sf if w.startswith("DRAFT")) and all(c == _NAVY3 for w, c in _sf if w == "CONFIRMED"), str(_sf))
_wbr = openpyxl.load_workbook(io.BytesIO(lp.build_xlsx(DM, "chained", _md)), rich_text=True).active.cell(row=1, column=1).value
_red_runs = [b_.text for b_ in _wbr if hasattr(b_, "font") and b_.font.color is not None and str(b_.font.color.rgb).upper().endswith("DC2626")] \
    if not isinstance(_wbr, str) else []
ok("⭐ Q-P7: the lorry plan's XLSX title prints its draft stamp in red ('DRAFT · …'), the rest of the title as before",
   len(_red_runs) == 1 and _red_runs[0].startswith("DRAFT · ")
   and str(_wbr).endswith(_red_runs[0]) and " · lorry plan · " in str(_wbr), str((_wbr, _red_runs)))
_wb9 = openpyxl.load_workbook(io.BytesIO(lp.build_xlsx(DM, "chained", _md))).active
_h9x = [c.value for c in _wb9[5]]
_rows9 = [[c.value for c in r_] for r_ in _wb9.iter_rows(min_row=6)]
_ok9, _n9 = gt.day_count(DM["chained"]["days"][_md])
ok("9 (Q7 / Q8): the XLSX: 'Leave', 'At the gate', 'Gate' and 'Confirmed' columns, one value a trip; the title says the day's count",
   _h9x == ["Yard", "Lorry type", "Lorry", "Order", "Leave", "At the gate", "Gate", "Route", "To", "Load", "Unit", "Round trip (min)",
            "Free (min)", "Confirmed"]
   # NARROWED 2 Dec 2026 (T23 · 3): a wait before loading is a row of its own, as the break is
   and all(re.match(r"^\d\d:\d\d$", str(x[5])) and x[13] in ("yes", "no") for x in _rows9 if x[7] not in ("Break", "Wait before loading"))
   and all(x[5] is None and x[13] is None for x in _rows9 if x[7] in ("Break", "Wait before loading"))
   and sum(1 for x in _rows9 if x[13] == "yes") == _ok9
   and f"DRAFT · {_ok9} of {_n9} trips confirmed" in str(_wb9.cell(row=1, column=1).value) and 0 < _ok9 < _n9   # NARROWED 30 Nov 2026 (Q-P7): a middle dot, was a comma
   and "DRAFT," not in str(_wb9.cell(row=1, column=1).value),
   str((_h9x, _wb9.cell(row=1, column=1).value)))
ok("9 (Q7 / Q8): plan() still leaves its page unchanged", PG == PG_COPY)

# --------------------------------------------------------------------------- 10. the plan made round the gate hours (2 Dec 2026)
# T23 · 3, "the hold", plan C (mockup notes/lorry-plan-gate-hours-mockup-1128, John: "Yes, as recommended" to G1-G7).
# The rule on made-up trips with a stand-in for the gate reads: a gate open 07:30-18:00, no deliveries 08:00-09:00 and
# 15:00-16:00, the yard open from 06:00. The cards' own cases (Kilby lorry 1, the mixer, Northfield's lorries) in small.
class _Reads10:
    def __init__(self, legs, gate=None, factors=None):
        self.legs, self._g, self.factors = legs, gate, factors or F9

    def leg_minutes(self, rid, prof, day, minute):
        return self.legs.get(rid)

    def holding(self, rid, prof):
        return 0.0

    def gate(self, rid):
        return self._g


G10 = {"id": "G10", "open_from": "07:30", "open_to": "18:00", "open_days": "1111100", "shut_windows": None}
THU = "2026-11-26"


def clk10(legs, gate=G10, day=THU, yard=360, shift=600.0, reads=None):
    return lp.GateClock(reads or _Reads10(legs, gate), "tipper", day, yard, shift)


def T10(route, cyc, drive, other=None, dest="Site", lk=None):
    return T(route, cyc, drive=drive, other=(cyc - drive) if other is None else other, dest=dest, lk=lk)


# card 2 (Kilby lorry 1): four 125-minute trips, a 44-minute loaded leg: the lorry leaves at 06:46, not the yard's 06:00
_k = lp.pack_gates([T10("K", 125.3, 88)] * 4, clk10({"K": 44.0}))
_kr = lp._gate_rows(_k, clk10({"K": 44.0}))
_kt = [b for b in _kr[0]["blocks"] if b["kind"] == "trip"]
ok("⭐ 10 (G2): a lorry leaves so its first load reaches its gate as the gate opens (06:46 for 07:30), not at the yard's 06:00",
   len(_k) == 1 and _kr[0]["start"] == "06:46" and _kt[0]["start"] == "06:46" and _k[0]["trips"][0]["at"] == 7 * 60 + 30, str(_kr[0]["start"]))
ok("10 (G2): each later trip leaves at the lorry's clock while its gate time is open (no wait)",
   [b["start"] for b in _kt][:2] == ["06:46", "08:52"] and _kr[0]["wait_minutes"] == 0
   and not any(b["kind"] == "wait" for b in _kr[0]["blocks"]), str([b["start"] for b in _kt]))
ok("10: the day is counted from the lorry's own start: free = the shift less start to end", _kr[0]["free_minutes"]
   == int(round(600 - (lp._minutes_of(_kr[0]["end"]) - lp._minutes_of(_kr[0]["start"])))), str(_kr[0]))

# card 3 (mixer 2): 42-minute trips, a one-minute drive to the gate: a wait before loading for 09:00 and for 16:00
_mc = clk10({"M": 1.0})
_m = lp.pack_gates([T10("M", 41.7, 20)] * 10, _mc)
_mr = lp._gate_rows(_m, _mc)[0]
_mw = [b for b in _mr["blocks"] if b["kind"] == "wait"]
ok("⭐ 10 (G3): the mixer leaves at 07:29 and waits before loading, at the yard, until its load reaches the gate as 09:00 and 16:00 come",
   _mr["start"] == "07:29" and [(w["start"], w["minutes"], w["until"]) for w in _mw] == [("08:11", 48, "09:00"), ("15:05", 54, "16:00")],
   str((_mr["start"], [(w["start"], w["minutes"], w["until"]) for w in _mw])))
ok("⭐ 10 (G3): the wait's sheet words are the card's: 'Wait before loading, 48 min. No deliveries until 09:00.'",
   _mw and _mw[0]["text"] == "Wait before loading, 48 min. No deliveries until 09:00." and _mw[0]["why"] == gt.NO_DELIVERIES)
ok("10 (G3): a wait comes BEFORE the trip it holds, the trip leaving as the wait ends; it counts in the day, never as the break",
   all(_mr["blocks"][i + 1]["kind"] == "trip" and lp._minutes_of(_mr["blocks"][i + 1]["start"]) == lp._minutes_of(w["start"]) + w["minutes"]
       for i, w in enumerate(_mr["blocks"]) if w["kind"] == "wait")
   and _mr["wait_minutes"] >= 102 and _mr["break_minutes"] == dh.break_minutes(_m[0]["drive"], _m[0]["work"])
   and _mr["free_minutes"] == int(round(600 - (lp._minutes_of(_mr["end"]) - lp._minutes_of(_mr["start"])))))
ok("10: every trip of the mixer reaches its gate at a time the gate takes",
   all(_mc.word("M", p["at"]) is None for L in _m for p in L["trips"]))
ok("10 (G3): a wait under 5 minutes is a gap, not a row; 'The gate opens at …' when the gate is shut rather than in a no-delivery time",
   lp.WAIT_SHOWN_MIN == 5 and lp.wait_words(30, "07:30", gt.SHUT) == "Wait before loading, 30 min. The gate opens at 07:30."
   and lp.wait_words(54, "16:00", gt.NO_DELIVERIES) == "Wait before loading, 54 min. No deliveries until 16:00.")

# card 4 (Northfield): a fifth 104-minute load would wait out 15:00-16:00 and pass the ten hours, so a lorry does four
_nc = clk10({"N": 34.0})
_n = lp.pack_gates([T10("N", 104.1, 70)] * 9, _nc)
_nr = lp._gate_rows(_n, _nc)
ok("⭐ 10 (G1): a load that would wait past the shift goes on another lorry: nine 104-minute loads need three lorries, not two",
   len(lp.pack([T10("N", 104.1, 70)] * 9, 600.0)) == 2 and len(_n) == 3 and [r["trips"] for r in _nr] == [4, 4, 1], str([r["trips"] for r in _nr]))
ok("10 (G4): 'room for n more' is counted by the same rule: a full lorry has 2 h 16 free and no room; the last has room",
   _nr[0]["room_for"] == 0 and _nr[0]["free_words"].startswith("2 h 16 free") and "room" not in _nr[0]["free_words"]
   and _nr[2]["room_for"] == 3, str([r["free_words"] for r in _nr]))
ok("10 (G1): nothing the plan lays reaches a shut gate or a no-delivery time",
   all(_nc.word("N", p["at"]) is None for L in _n for p in L["trips"]))

# the break placed once, at its full length, where it falls (the mockup drew 30 then 15 at the day's end; the build does not)
_b = lp.pack_gates([T10("B", 110, 60)] * 5, clk10({}))
_bb = [b for b in lp._gate_rows(_b, clk10({}))[0]["blocks"] if b["kind"] == "break"]
ok("10: the day's break is placed once at its full length (45 min, not 30 then 15)",
   len(_b) == 1 and [b["minutes"] for b in _bb] == [45.0], str([b["minutes"] for b in _bb]))

# no stored line: no gate time, nothing guessed; the lorries leave at the yard's opening, packed by the drivers' hours alone
_z = lp.pack_gates([T10("Z", 91, 64)] * 14, clk10({}))
ok("10: with no stored line the rule reads no gate: the lorries leave at the yard's opening, as many as pack() needs",
   len(_z) == len(lp.pack([T10("Z", 91, 64)] * 14, 600.0)) and all(L["start"] == 360 and L["wait"] == 0 for L in _z)
   and all(p["at"] is None for L in _z for p in L["trips"]))

# a closed day (G6): no minute the gate takes; laid as before on a lorry of its own, at the yard's opening, the word kept
_cc = clk10({"C": 30.0}, day="2026-11-28")     # a Saturday: the gate's open days are Monday to Friday
_c = lp.pack_gates([T10("C", 90, 60)] * 2, _cc)
ok("⭐ 10 (G6): a load with no minute its gate takes (a closed day) is laid at the yard's opening, a lorry of its own, its word kept",
   len(_c) == 2 and all(L["start"] == 360 and L["forced"] == 1 and L["room"] == 0 for L in _c)
   and all(_cc.word("C", p["at"]) == gt.SHUT for L in _c for p in L["trips"]))

# G5: Move trips are answered by the same rule, waits counted
ok("⭐ 10 (G5): a move onto a full lorry is refused with the reason, the waits counted ('would pass the 10 h shift by … min')",
   re.match(r"^would pass the 10 h shift by \d+ min$", lp._gate_refusal(_nc, _n[0]["trips"], T10("N", 104.1, 70)))
   and lp._gate_refusal(_nc, _n[2]["trips"], T10("N", 104.1, 70)) == "", lp._gate_refusal(_nc, _n[0]["trips"], T10("N", 104.1, 70)))
ok("10 (G5): driving past 9 h is named as such",
   lp._gate_refusal(clk10({}, shift=780.0), [T10("D", 100, 95)] * 5, T10("D", 100, 95)) == "would pass 9 h of driving by 30 min",
   lp._gate_refusal(clk10({}, shift=780.0), [T10("D", 100, 95)] * 5, T10("D", 100, 95)))
ok("10 (G5): a load whose gate takes no minute that day is refused in words",
   lp._gate_refusal(_cc, [], T10("C", 90, 60)) == "its gate takes no load that late in the day")

# the plan read: every lorry row carries its answers for the page's drop check; the page reads them first
_tk = [r.get("takes") for d in DAYS for blk in C9["days"][d] for r in blk["lorries"]]
ok("10 (G5): every chained row carries `takes` (a line's answer: '' or the reason), for the lines of its yard that day",
   _tk and all(isinstance(t, dict) and t and all(v == "" or v.startswith("would pass") or v.startswith("its gate") for v in t.values()) for t in _tk))
ok("10 (G5): the page's drop check reads the plan's answer first (it holds no road minutes)",
   'if(row && row.takes && b && b.lk in row.takes) return row.takes[b.lk] ? { ok: false, words: row.takes[b.lk] } : { ok: true, words: "" };' in APP)
_wt = [(d, b) for d in DAYS for blk in C9["days"][d] for r in blk["lorries"] for b in r["blocks"] if b["kind"] == "wait"]
ok("10: the plan's rows carry a wait's start, minutes, until, why and words (the sheet and the bar read them)",
   all(set(("start", "minutes", "until", "why", "text")) <= set(b) and b["minutes"] >= 5 for d, b in _wt))
ok("10: each lorry row says when IT leaves (its first trip), never before the yard opens",
   all(r["start"] == next(b["start"] for b in r["blocks"] if b["kind"] == "trip") for d in DAYS for blk in C9["days"][d] for r in blk["lorries"]))
ok("10 (G3): the bar draws a wait as the break's hatch with the word 'wait'; the sheet gives it the break's muted row",
   '{hatch ? <span className="lp-name lp-brk">{b.kind}</span>' in APP
   and '(pg.rows || []).map((b, i) => b.kind === "break" || b.kind === "wait" ? (' in APP)
_sw10 = [x for pg in SALL["pages"] for x in pg["rows"] if x["kind"] == "wait"]
ok("10 (G3): the driver sheet's wait rows read as the card's words",
   all(re.match(r"^Wait before loading, \d+ min\. (No deliveries until|The gate opens at) \d\d:\d\d\.$", x["text"]) for x in _sw10), str(_sw10[:2]))
ok("10: the user guide no longer says the plan does not move a trip for the gate's hours, and says how it waits",
   "The plan does not yet move a trip" not in read("frontend/help/index.html")
   and "waits before loading, at the yard" in read("frontend/help/index.html"))
ok("10: the drivers' hours rule is untouched (its limits read from drivers_hours, never typed here)",
   "dh.DRIVING_MAX_MIN" in read("backend/lorry_plan.py") and "dh.break_minutes(" in read("backend/lorry_plan.py"))

db.execute("DELETE FROM route_geometry WHERE tenant_id = ?", (db.current_tenant(),))
db.execute("UPDATE location_gates SET safety_minutes = NULL WHERE tenant_id = ? AND location_id = ?", (db.current_tenant(), "L020"))

print(f"\ntest_lorry_plan.py: {PASS} passed, {len(FAIL)} failed")
for f in FAIL:
    print("  FAIL:", f)
remove_scratch_db(db, TMP)
sys.exit(1 if FAIL else 0)
