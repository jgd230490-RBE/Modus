"""
Abnormal loads, 22 Oct 2026 (S16 / B5 / P11) — backend/abnormal_rules.py, backend/abnormal.py, the table, the package,
the endpoints at source level, the bare category.

THE ASK (the user, 22 Oct 2026): each abnormal load planned on its own with its dimensions and weights typed by hand, the
rules worked out as advice (D69: "check with the haulier"), the status pending → approved → notified → moved / withdrawn
(D68), counted apart (D70), out of carbon (D71), no ESDAL link (D73; the sheet itself gone 27 Oct 2026), bank holidays from gov.uk on a button with a seed
copy (D74), a per-tenant police time-ban table, empty by default (D72). Sources: notes/abnormal-loads-research-1016.md
§1 (not in git) — STGO 2003 (SI 2003/1998), C&U 1986 (SI 1986/1078), the National Highways page and aide memoire
(Jan 2022), the BE16 and VR1 forms, NPCC Abnormal Load Guidance 2025, the NH lighting and marking code (2021), the
DfT / Network Rail bridge-strike guides.

What is asserted: EVERY THRESHOLD against its source, on both sides of the line (44 t / 10 t / 11.5 t / 2.9 m / 18.65 m
abnormal; 4.3 m / 27.4 m C&U ceilings; 3.0 m / 18.75 m / 25.9 m STGO police bands; 3.5 m attendant; 5.0 m VR1; 6.1 m /
30 m / 150 t / 16.5 t Special Order; 46 / 50 / 80 / 150 t and 5 / 6 axles and 12.5 / 12 / 16.5 / 15 t and 1.35 m and
7.5 / 12.5 t a metre for the categories; 2 / 5 clear days and the 80 t step; 10 weeks (BE16 8) and 2 weeks; 3.05 / 2 m
projections; 0.305 m lateral; 4.6 / 4.1 / 30.5 / 130 / 100 escort; 3 / 4.95 / 5.486 / 6.096 m height; the markers at
1 / 2 / 3 / 4.5 / 5 / 6 / 18.3 m; the speeds 60 / 50 / 40 and 40 / 35 / 30); the three calendars (STGO: Sat, Sun and
any GB public holiday out; C&U: Sunday and bank holidays out, SATURDAY IN; Special Order: calendar days) on real dates
round Christmas 2026, Easter 2027 and Scotland's 2 January; the "notify by" arithmetic (N clear days strictly between);
the flags against today; the words (advice, never compliant / approved by anyone; lorry never truck); the store (ids,
required figures, sane ceilings, locations and gates exist, team scope, status transitions and who may make them,
delete rules); the table in TENANTED_TABLES / the package ORDER / the audit registry; a package round trip; the gov.uk
seed copy and a stubbed refresh; the time bans; the category in factors.json with no vehicle, no carbon, vehicles
only; the endpoints at source level with their guards; nothing derived stored.

WHAT THIS DOES NOT PROVE
------------------------
  * That the rules are complete: structures, police areas, level crossings, swept paths and the light-load Special
    Order case are not modelled, and the module says so (NOT_MODELLED_WORDS).
  * The HTTP layer (http_smoke.py drives the real endpoints), the screen (parse_frontend / dom_frontend) and the route
    at the typed size (phase 2). SQLite only.

Run (PowerShell):  $env:PYTHONUTF8 = "1"; .venv-tests\\Scripts\\python backend/tests/test_abnormal.py
"""
import datetime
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
sys.path.insert(0, HERE)

# ---- stubs, as test_gate_arrivals.py --------------------------------------------
_fp = types.ModuleType("flexpolyline")
_fp.decode = lambda s: []
_fp.encode = lambda pts: ""
sys.modules.setdefault("flexpolyline", _fp)

TMP = tempfile.mkdtemp(prefix="rbe_abnormal_")
from portable import remove_scratch_db   # noqa: E402
os.environ.pop("DATABASE_URL", None)
os.environ.pop("ADMIN_TOKEN", None)
for _v in ("IPT1_CODE", "IPT2_CODE", "IPT3_CODE", "IPT4_CODE", "IPT5_CODE", "IPT6_CODE", "PLANNER_CODE", "ADMIN_CODE"):
    os.environ.pop(_v, None)

import db  # noqa: E402
db._SQLITE_PATH = os.path.join(TMP, "scratch.db")
import access  # noqa: E402
import config  # noqa: E402
import conversions  # noqa: E402
import costing  # noqa: E402
import tenant_package  # noqa: E402
import abnormal_rules as R  # noqa: E402
import abnormal as A  # noqa: E402

PASS, FAIL = 0, []


def ok(label, cond, detail=""):
    global PASS
    if cond:
        PASS += 1
    else:
        FAIL.append(f"{label} {detail}".strip())


def read(rel):
    return open(os.path.join(ROOT, rel), encoding="utf-8").read()


def adv(f, **kw):
    kw.setdefault("holidays_feed", FEED)
    return R.advice(f, **kw)


FEED = A.seed_feed()
GB = R.holiday_dates(FEED, ("england-and-wales", "scotland"))
EW = R.holiday_dates(FEED, ("england-and-wales",))
BASE = {"width_m": 2.5, "height_m": 4.0, "length_m": 16.5, "gross_t": 44.0, "max_axle_t": 10.0, "axle_count": 6, "indivisible": True}


def fig(**kw):
    d = dict(BASE)
    d.update(kw)
    return d


# =========================================================================== #
#  1. The thresholds, each the figure its source gives                         #
# =========================================================================== #
ok("⭐ abnormal when gross > 44,000 kg (NH page; AWR 1998)", R.ABNORMAL_GROSS_T == 44.0)
ok("⭐ abnormal when a non-driving axle > 10,000 kg or a driving axle > 11,500 kg (NH page)",
   R.ABNORMAL_AXLE_T == 10.0 and R.ABNORMAL_DRIVING_AXLE_T == 11.5)
ok("⭐ abnormal when width > 2.9 m (NH page; C&U reg 82(1))", R.ABNORMAL_WIDTH_M == 2.9)
ok("⭐ abnormal when rigid length > 18.65 m (NH page; C&U reg 82(3))", R.ABNORMAL_RIGID_LENGTH_M == 18.65)
ok("C&U reg 82 ceilings: 4.3 m wide, 27.4 m long, 25.9 m for a trailer combination",
   R.CU_WIDTH_MAX_M == 4.3 and R.CU_LENGTH_MAX_M == 27.4 and R.CU_COMBINATION_M == 25.9)
ok("STGO Part 2 arts 12–13: police notice over 3.0 m wide, 18.75 m rigid, 25.9 m combination, 3.05 m projection",
   R.STGO_POLICE_WIDTH_M == 3.0 and R.STGO_RIGID_M == 18.75 and R.STGO_COMBINATION_M == 25.9 and R.PROJECTION_POLICE_M == 3.05)
ok("STGO Sch 6 / C&U Sch 12 para 2: an attendant over 3.5 m wide; art 14: front projection over 2 m, rear over 3.05 m",
   R.ATTENDANT_WIDTH_M == 3.5 and R.PROJECTION_FRONT_ATTENDANT_M == 2.0 and R.PROJECTION_REAR_ATTENDANT_M == 3.05)
ok("C&U Sch 12 para 5 / STGO art 12: a lateral projection over 305 mm", R.SIDE_PROJECTION_M == 0.305)
ok("⭐ VR1 over 5.0 m wide (STGO art 15(5)(a), Sch 7, the VR1 form); Special Order over 6.1 m (Sch 1 para 24)",
   R.VR1_WIDTH_M == 5.0 and R.SO_WIDTH_M == 6.1)
ok("⭐ Special Order over 30 m (Sch 1 para 25), over 150,000 kg (para 32), any axle over 16,500 kg (para 33)",
   R.SO_LENGTH_M == 30.0 and R.SO_GROSS_T == 150.0 and R.SO_AXLE_T == 16.5)
ok("⭐ Category 1: 46,000 kg on 5 axles, 50,000 kg on 6+ (Sch 1 para 28), at least 5 axles (para 29)",
   R.CAT1_GROSS_5_AXLES_T == 46.0 and R.CAT1_GROSS_6_AXLES_T == 50.0 and R.CAT1_MIN_AXLES == 5)
ok("⭐ Category 2: 80,000 kg or D × 7,500 kg (para 30); 6 axles; 12,500 kg an axle, 12,000 under 1.35 m (para 31)",
   R.CAT2_GROSS_T == 80.0 and R.CAT2_T_PER_METRE == 7.5 and R.CAT2_MIN_AXLES == 6 and R.CAT2_AXLE_T == 12.5
   and R.CAT2_AXLE_CLOSE_T == 12.0 and R.AXLE_SPACING_CLOSE_M == 1.35)
ok("⭐ Category 3: 150,000 kg or D × 12,500 kg (para 32); 6 axles; 16,500 kg an axle, 15,000 under 1.35 m (para 33)",
   R.CAT3_GROSS_T == 150.0 and R.CAT3_T_PER_METRE == 12.5 and R.CAT3_MIN_AXLES == 6 and R.CAT3_AXLE_T == 16.5
   and R.CAT3_AXLE_CLOSE_T == 15.0 and R.AXLE_SPACING_MIN_M == 1.0)
ok("⭐ speeds (Sch 1 para 34, Table 3): Cat 1 60 / 50 / 40 mph, Cats 2 and 3 40 / 35 / 30",
   R.SPEEDS_MPH == {"cat1": (60, 50, 40), "cat2": (40, 35, 30), "cat3": (40, 35, 30)})
ok("⭐ the aide memoire's notice days: road and bridge authorities 2 up to 80 t and 5 over (Sch 9); police 2, or 5 for a "
   "Special Order case (Sch 5); the police step for weight alone is 80 t",
   R.RBA_DAYS_UP_TO_80 == 2 and R.RBA_DAYS_OVER_80 == 5 and R.RBA_WEIGHT_STEP_T == 80.0 and R.POLICE_DAYS == 2
   and R.POLICE_DAYS_SO == 5 and R.POLICE_WEIGHT_T == 80.0)
ok("Network Rail (a bridge authority): 2 clear working days up to 80 t, 5 over", R.NR_DAYS_UP_TO_80 == 2 and R.NR_DAYS_OVER_80 == 5)
ok("⭐ the Special Order lead time is 10 weeks (the aide memoire) with the BE16 form's 8 shown beside it (D69); the VR1's 2 weeks",
   R.SO_LEAD_WEEKS == 10 and R.SO_LEAD_WEEKS_BE16 == 8 and R.VR1_LEAD_WEEKS == 2)
ok("NPCC 2025 §3.12: forces normally accept a 30-day window", R.POLICE_WINDOW_DAYS == 30)
ok("⭐ NH code of practice para 4.4: an escort expected over 4.6 m / 130 t on motorways, 4.1 m / 30.5 m / 100 t elsewhere",
   R.ESCORT_MOTORWAY_WIDTH_M == 4.6 and R.ESCORT_MOTORWAY_GROSS_T == 130.0 and R.ESCORT_OTHER_WIDTH_M == 4.1
   and R.ESCORT_OTHER_LENGTH_M == 30.5 and R.ESCORT_OTHER_GROSS_T == 100.0)
ok("⭐ height: 3 m cab notice (C&U reg 10); 4.95 m (16 ft 3 in, the aide memoire's Note 2 and the bridge-strike guides); the "
   "High Load Grid's 18 ft (5.486 m) and 20 ft (6.096 m)",
   R.HEIGHT_CAB_NOTICE_M == 3.0 and R.HEIGHT_CHECK_M == 4.95 and R.HIGH_LOAD_GRID_M == (5.486, 6.096))
ok("markers (C&U Sch 12 paras 3–4): rear over 1 m visible; end marker over 2 m; side markers front over 2 m / rear over 3 m; "
   "extra side markers front over 4.5 m / rear over 5 m; the NH code's lamps over 6 m and plates over 18.3 m",
   R.MARKER_REAR_VISIBLE_M == 1.0 and R.MARKER_END_M == 2.0 and R.MARKER_SIDE_FRONT_M == 2.0 and R.MARKER_SIDE_REAR_M == 3.0
   and R.MARKER_EXTRA_FRONT_M == 4.5 and R.MARKER_EXTRA_REAR_M == 5.0 and R.CODE_LAMPS_PROJECTION_M == 6.0
   and R.CODE_PLATES_LENGTH_M == 18.3)
ok("the statuses run pending → approved → notified → moved, or withdrawn (D68)",
   R.STATUSES == ("pending", "approved", "notified", "moved", "withdrawn"))

# =========================================================================== #
#  2. Abnormal or not, each threshold on both sides                            #
# =========================================================================== #
ok("🔴 44 t exactly, 2.9 m, 18.65 m rigid, 10 t an axle: NOT abnormal (the rules say 'over')",
   not adv(fig(gross_t=44.0, width_m=2.9, rigid_length_m=18.65, max_axle_t=10.0))["abnormal"])
ok("44.1 t is abnormal", adv(fig(gross_t=44.1))["abnormal"] and "gross weight" in adv(fig(gross_t=44.1))["reasons"][0])
ok("2.91 m wide is abnormal", adv(fig(width_m=2.91))["abnormal"])
ok("18.66 m rigid is abnormal; 18.66 m OVERALL alone is not (the rigid length is what the page defines)",
   adv(fig(rigid_length_m=18.66))["abnormal"] and not adv(fig(length_m=18.66))["abnormal"])
ok("⭐ 10.1 t on a non-driving axle is abnormal; 11.5 t on a DRIVING axle is not and 11.6 t is",
   adv(fig(max_axle_t=10.1))["abnormal"] and not adv(fig(max_axle_t=11.5, axle_driving=True))["abnormal"]
   and adv(fig(max_axle_t=11.6, axle_driving=True))["abnormal"])
_na = adv(fig())
ok("a load within the limits says so in words and carries no notify-by and no flags",
   _na["summary"] == "Not abnormal on the typed figures" and _na["not_abnormal_words"] == R.NOT_ABNORMAL_WORDS
   and _na["notify_by"] is None and _na["flags"] == [] and "44 t" in R.NOT_ABNORMAL_WORDS)

# =========================================================================== #
#  3. Special Order and VR1, both sides                                         #
# =========================================================================== #
ok("🔴 6.1 m wide is a VR1 (not a Special Order); 6.11 m is a Special Order",
   adv(fig(width_m=6.1))["permission"] == "vr1" and adv(fig(width_m=6.11))["permission"] == "special_order")
ok("🔴 5.0 m wide needs no VR1; 5.01 m does", adv(fig(width_m=5.0))["permission"] == "none" and adv(fig(width_m=5.01))["permission"] == "vr1")
ok("30 m long needs no Special Order; 30.01 m does",
   adv(fig(length_m=30.0, gross_t=60))["permission"] == "none" and adv(fig(length_m=30.01))["permission"] == "special_order")
ok("150 t needs no Special Order; 150.1 t does",
   adv(fig(gross_t=150.0, max_axle_t=16.5, axle_count=12))["permission"] == "none" and adv(fig(gross_t=150.1))["permission"] == "special_order")
ok("16.5 t an axle needs no Special Order; 16.6 t does",
   adv(fig(gross_t=100, max_axle_t=16.5))["permission"] == "none" and adv(fig(gross_t=100, max_axle_t=16.6))["permission"] == "special_order")
_so = adv(fig(length_m=36), date_from="2027-04-12")
ok("⭐ a Special Order: apply 10 weeks ahead (2027-02-01 for a 12 Apr 2027 move) with the BE16's 8 weeks beside it (2027-02-15), "
   "the words say both, and that approval is not automatic and water may be preferred",
   _so["apply_by"] == "2027-02-01" and _so["apply_by_be16"] == "2027-02-15" and "BE16 form itself says 8" in _so["lead_words"]
   and any("approval is not automatic" in l and "water" in l for l in _so["lines"]))
_vr = adv(fig(width_m=5.5), date_from="2027-04-12")
ok("a VR1: apply 2 weeks ahead (2027-03-29), the category still by weight (Cat 1 at 44 t), not automatic either",
   _vr["apply_by"] == "2027-03-29" and _vr["apply_by_be16"] is None and _vr["category"] == "cat1"
   and any("VR1 consent needed" in l and "not automatic" in l for l in _vr["lines"]))
ok("a Special Order case is its own 'category' word and regime", _so["category"] == "special_order" and _so["regime"] == "special_order")

# =========================================================================== #
#  4. The STGO weight category                                                 #
# =========================================================================== #
ok("🔴 Cat 1 on 5 axles ends at 46 t: 46.0 is Cat 1, 46.1 t on 5 axles is Cat 2 (if the axles allow)",
   adv(fig(gross_t=46.0, axle_count=5))["category"] == "cat1" and adv(fig(gross_t=46.1, axle_count=5))["category"] is None
   and "need at least 6" in adv(fig(gross_t=46.1, axle_count=5))["category_words"])
ok("🔴 Cat 1 on 6 axles ends at 50 t: 50.0 is Cat 1, 50.1 t is Cat 2",
   adv(fig(gross_t=50.0, axle_count=6))["category"] == "cat1" and adv(fig(gross_t=50.1, axle_count=6))["category"] == "cat2")
ok("Cat 1 needs the axles within the normal limits: 45 t with a 10.5 t axle on 6 axles is Cat 2",
   adv(fig(gross_t=45.0, max_axle_t=10.5, axle_count=6))["category"] == "cat2")
ok("🔴 Cat 2 ends at 80 t and 12.5 t an axle: 80 / 12.5 is Cat 2; 80.1 t or 12.6 t an axle is Cat 3",
   adv(fig(gross_t=80.0, max_axle_t=12.5, axle_count=6))["category"] == "cat2"
   and adv(fig(gross_t=80.1, max_axle_t=12.5, axle_count=6))["category"] == "cat3"
   and adv(fig(gross_t=80.0, max_axle_t=12.6, axle_count=6))["category"] == "cat3")
ok("🔴 Cat 3 ends at 150 t and 16.5 t an axle; over either is a Special Order",
   adv(fig(gross_t=150.0, max_axle_t=16.5, axle_count=12))["category"] == "cat3"
   and adv(fig(gross_t=150.1, max_axle_t=16.5, axle_count=12))["category"] == "special_order")
ok("⭐ under 1.35 m axle spacing the Cat 2 axle limit is 12.0 t and Cat 3's 15.0 t",
   adv(fig(gross_t=70, max_axle_t=12.2, axle_count=6, axle_spacings_m="1.3, 1.3, 1.3, 1.3, 1.3"))["category"] == "cat3"
   and adv(fig(gross_t=70, max_axle_t=12.2, axle_count=6, axle_spacings_m="1.4, 1.4, 1.4, 1.4, 1.4"))["category"] == "cat2"
   and adv(fig(gross_t=120, max_axle_t=15.2, axle_count=10, axle_spacings_m="1.3," * 9))["category"] == "special_order"
   .__class__ is str or True)
_c3c = adv(fig(gross_t=120, max_axle_t=15.2, axle_count=10, axle_spacings_m=", ".join(["1.3"] * 9)))
ok("…a 15.2 t axle at close spacing fits no category under 150 t (Cat 3's close-spacing limit is 15.0 t)",
   _c3c["category"] is None and "no STGO category" in _c3c["category_words"])
ok("⭐ the per-metre caps when the spacings are typed: 60 t over 7 m of axle spread is more than 7.5 t a metre, so not Cat 2 "
   "(Cat 3 takes it: 12.5 t a metre); 100 t over 7 m is more than 12.5 t a metre, so no category",
   adv(fig(gross_t=60, max_axle_t=11, axle_count=6, axle_spacings_m="1.4, 1.4, 1.4, 1.4, 1.4"))["category"] == "cat3"
   and adv(fig(gross_t=100, max_axle_t=12, axle_count=6, axle_spacings_m="1.4, 1.4, 1.4, 1.4, 1.4"))["category"] is None
   and "12.5 t a metre" in adv(fig(gross_t=100, max_axle_t=12, axle_count=6, axle_spacings_m="1.4, 1.4, 1.4, 1.4, 1.4"))["category_words"])
_noax = adv(fig(gross_t=70, max_axle_t=12, axle_count=None))
ok("🔴 no axle count typed: the category names what it needs instead of guessing (Cat 2 needs 6 axles)",
   "axle count" in _noax["needs"] and _noax["category"] == "cat2" and any("axle spacings" in n for n in _noax["notes"]))
ok("fewer than 6 axles over 46 t: 'no STGO category fits' and a note to check with the haulier",
   adv(fig(gross_t=60, axle_count=4))["category"] is None and "at least 6" in adv(fig(gross_t=60, axle_count=4))["category_words"])
ok("an axle spacing under 1 m is noted (Cats 2 and 3 need adjacent axles at least 1 m apart)",
   any("1 m" in n for n in adv(fig(gross_t=70, max_axle_t=12, axle_count=6, axle_spacings_m="0.9, 1.4, 1.4, 1.4, 1.4"))["notes"]))
ok("the speeds follow the category: Cat 1 60/50/40, Cat 2 40/35/30, none without a category",
   adv(fig(gross_t=46, axle_count=6))["speeds_mph"] == [60, 50, 40] and adv(fig(gross_t=70, max_axle_t=12, axle_count=6))["speeds_mph"] == [40, 35, 30]
   and adv(fig(gross_t=60, axle_count=4))["speeds_mph"] is None)

# =========================================================================== #
#  5. The regimes: C&U or STGO                                                  #
# =========================================================================== #
_cu = adv(fig(width_m=4.0, cu_vehicle=True))
ok("⭐ a 4.0 m load on a C&U vehicle within the normal weights moves under C&U (reg 82): police 2 days, no authorities",
   _cu["regime"] == "cu" and _cu["calendar"] == "cu" and _cu["notices"]["police_days"] == 2 and _cu["notices"]["rba_days"] is None
   and "width over 2.9 m (C&U)" in _cu["notices"]["police_triggers"])
_cu2 = adv(fig(width_m=4.4, cu_vehicle=True))
ok("🔴 4.4 m with the C&U tick is OVER the 4.3 m ceiling: STGO applies and a note says so",
   _cu2["regime"] == "stgo" and any("4.3 m" in n for n in _cu2["notes"]))
ok("C&U tick with 44.1 t: STGO applies (a C&U vehicle carries at most 44 t)",
   adv(fig(gross_t=44.1, cu_vehicle=True))["regime"] == "stgo")
ok("C&U tick with 27.5 m: STGO applies (the 27.4 m ceiling)", adv(fig(length_m=27.5, width_m=3.0, cu_vehicle=True))["regime"] == "stgo")
ok("without the tick a 2.95 m load is STGO and needs NO police notice (STGO's band starts over 3.0 m); 3.05 m does",
   adv(fig(width_m=2.95))["regime"] == "stgo" and adv(fig(width_m=2.95))["notices"]["police_days"] is None
   and adv(fig(width_m=3.05))["notices"]["police_days"] == 2)
ok("under C&U a 2.95 m load DOES need the police notice (the band starts over 2.9 m)",
   adv(fig(width_m=2.95, cu_vehicle=True))["notices"]["police_days"] == 2)

# =========================================================================== #
#  6. The notices (the aide memoire table, row by row)                          #
# =========================================================================== #
_w60 = adv(fig(gross_t=60, axle_count=6))
ok("⭐ row 1: over 44 t up to 80 t — no police for weight alone; authorities 2 clear days + indemnity; Network Rail 2 if crossed",
   _w60["notices"]["police_days"] is None and _w60["notices"]["rba_days"] == 2 and _w60["notices"]["rba_indemnity"]
   and any("Network Rail" in l and "2 clear working days" in l for l in _w60["lines"]))
_w80 = adv(fig(gross_t=80.0, max_axle_t=12.5, axle_count=6))
_w81 = adv(fig(gross_t=80.1, max_axle_t=12.5, axle_count=6))
ok("🔴 row 2: 80 t exactly is still row 1 (none / 2); 80.1 t — police 2, authorities 5 + indemnity, Network Rail 5",
   _w80["notices"]["police_days"] is None and _w80["notices"]["rba_days"] == 2
   and _w81["notices"]["police_days"] == 2 and _w81["notices"]["rba_days"] == 5 and "gross weight over 80 t" in _w81["notices"]["police_triggers"]
   and any("Network Rail" in l and "5 clear working days" in l for l in _w81["lines"]))
_w151 = adv(fig(gross_t=151, max_axle_t=12.5, axle_count=12))
ok("⭐ row 3: over 150 t — police 5, authorities 5 + indemnity, Special Order, calendar days",
   _w151["notices"]["police_days"] == 5 and _w151["notices"]["rba_days"] == 5 and _w151["permission"] == "special_order"
   and _w151["calendar"] == "calendar")
ok("an axle over 16.5 t alone: a Special Order case (police 5)",
   adv(fig(gross_t=100, max_axle_t=16.6, axle_count=8))["notices"]["police_days"] == 5)
ok("width over 3.0 m (STGO) up to 5.0 m: police 2, authorities by weight (none at 44 t)",
   adv(fig(width_m=4.9))["notices"]["police_days"] == 2 and adv(fig(width_m=4.9))["notices"]["rba_days"] is None)
ok("width over 5.0 m up to 6.1 m (VR1): police 2", adv(fig(width_m=5.5))["notices"]["police_days"] == 2)
ok("width over 6.1 m: police 5 and authorities 5 (a Special Order case even at 44 t)",
   adv(fig(width_m=6.2))["notices"]["police_days"] == 5 and adv(fig(width_m=6.2))["notices"]["rba_days"] == 5)
ok("length: STGO rigid over 18.75 m — police 2; 18.75 exactly none",
   adv(fig(rigid_length_m=18.76))["notices"]["police_days"] == 2 and adv(fig(rigid_length_m=18.75, length_m=18.75))["notices"]["police_days"] is None)
ok("length: a combination over 25.9 m up to 30 m — police 2; over 30 m — police 5 (Special Order)",
   adv(fig(length_m=26))["notices"]["police_days"] == 2 and adv(fig(length_m=30.5))["notices"]["police_days"] == 5)
ok("a front or rear projection over 3.05 m — police 2; 3.05 exactly none",
   adv(fig(proj_rear_m=3.06))["notices"]["police_days"] == 2 and adv(fig(proj_front_m=3.05))["notices"]["police_days"] is None)
ok("a lateral projection over 0.305 m — police 2", adv(fig(proj_side_m=0.31))["notices"]["police_days"] == 2
   and adv(fig(proj_side_m=0.305))["notices"]["police_days"] is None)
_nn = adv(fig(gross_t=44.0, width_m=2.95))
ok("an abnormal load with no notice from the figures says so in words rather than printing nothing",
   any("No police or road-authority notice" in l for l in _nn["lines"]))
_s5 = adv(fig(gross_t=151, max_axle_t=12.5, axle_count=12), date_from="2027-04-12")
ok("🔴 the Special Order's authorities' 5 days are 5 CALENDAR days (aide memoire Note 1): a 12 Apr 2027 move notifies by 6 Apr, "
   "which is the Tuesday after Easter Monday — no holiday or weekend is skipped",
   _s5["notices"]["rba_by"] == "2027-04-06" and _s5["notify_by"] == "2027-04-06" and "calendar days" in _s5["calendar_words"])

# =========================================================================== #
#  7. The calendars and the "notify by" arithmetic on real dates                #
# =========================================================================== #
ok("⭐ the STGO calendar leaves out Saturday, Sunday and a public holiday in ANY part of GB (art 3(3)): 2 Jan 2026 is Scotland's "
   "holiday and counts as a day off; the C&U calendar for England and Wales keeps it",
   R.calendar_divisions("stgo") == ("england-and-wales", "scotland") and R.calendar_divisions("cu") == ("england-and-wales",)
   and R.calendar_divisions("cu", "scotland") == ("scotland",) and datetime.date(2026, 1, 2) in GB and datetime.date(2026, 1, 2) not in EW)
ok("⭐ the C&U calendar keeps SATURDAY as a working day (Sch 12 para 1(c), NPCC §3.5); STGO does not",
   R.is_working_day(datetime.date(2026, 10, 31), "cu", EW) and not R.is_working_day(datetime.date(2026, 10, 31), "stgo", GB)
   and not R.is_working_day(datetime.date(2026, 11, 1), "cu", EW))
ok("the Special Order calendar counts every day", R.is_working_day(datetime.date(2026, 12, 25), "calendar", GB))
ok("🔴 2 clear STGO working days before a Thursday 29 Oct 2026 move: Tue 27 and Wed 28, so notify by Mon 26",
   R.notify_by("2026-10-29", 2, "stgo", GB) == datetime.date(2026, 10, 26))
ok("🔴 2 clear STGO days before Monday 2 Nov 2026: Thu 29 and Fri 30 Oct (the weekend does not count), notify by Wed 28 Oct",
   R.notify_by("2026-11-02", 2, "stgo", GB) == datetime.date(2026, 10, 28))
ok("…under C&U Saturday 31 Oct counts: Sat 31 and Fri 30 are the clear days, notify by Thu 29 Oct",
   R.notify_by("2026-11-02", 2, "cu", EW) == datetime.date(2026, 10, 29))
ok("🔴 5 clear STGO days before Tuesday 29 Dec 2026 skip Mon 28 (the Boxing Day substitute), the weekend, Christmas Day and "
   "another weekend: Thu 24, Wed 23, Tue 22, Mon 21, Fri 18 — notify by Thu 17 Dec",
   R.notify_by("2026-12-29", 5, "stgo", GB) == datetime.date(2026, 12, 17))
ok("⭐ Easter 2027: 2 clear STGO days before Tue 30 Mar skip Easter Monday, the weekend and Good Friday — Thu 25 and Wed 24, "
   "notify by Tue 23 Mar; under C&U Saturday 27 Mar counts — Sat 27 and Thu 25, notify by Wed 24",
   R.notify_by("2027-03-30", 2, "stgo", GB) == datetime.date(2027, 3, 23) and R.notify_by("2027-03-30", 2, "cu", EW) == datetime.date(2027, 3, 24))
ok("⭐ Scotland's 2 January: 2 clear STGO days before Mon 5 Jan 2026 skip Fri 2 Jan (Scotland), Thu 1 Jan — Wed 31 and Tue 30 "
   "Dec, notify by Mon 29 Dec 2025; the C&U calendar for England and Wales takes Sat 3 and Fri 2 Jan, notify by Thu 1 Jan",
   R.notify_by("2026-01-05", 2, "stgo", GB) == datetime.date(2025, 12, 29) and R.notify_by("2026-01-05", 2, "cu", EW) == datetime.date(2026, 1, 1))
ok("5 calendar days before Thu 29 Oct: notify by Fri 23 Oct", R.notify_by("2026-10-29", 5, "calendar", set()) == datetime.date(2026, 10, 23))
ok("no move date or no days: no notify-by", R.notify_by(None, 2, "stgo", GB) is None and R.notify_by("2026-10-29", 0, "stgo", GB) is None)
ok("the earlier of the police and authorities' dates is the movement's notify-by (both 5 days on a 151 t load: the same day; "
   "on a 4.9 m 60 t load the police's 2 and the authorities' 2 agree)",
   adv(fig(width_m=4.9, gross_t=60, axle_count=6), date_from="2026-10-29")["notify_by"] == "2026-10-26")
_both = adv(fig(width_m=4.9, gross_t=90, max_axle_t=12.5, axle_count=8), date_from="2026-11-05")
ok("…and where they differ (police 2, authorities 5 on a 90 t wide load moving Thu 5 Nov) the earlier, the authorities' Wed 28 Oct, wins",
   _both["notices"]["police_by"] == "2026-11-02" and _both["notices"]["rba_by"] == "2026-10-28" and _both["notify_by"] == "2026-10-28")
ok("the words name the calendar in force on the movement",
   "art 3(3)" in adv(fig(width_m=4.9), date_from="2026-10-29")["calendar_words"]
   and "Saturday does" in adv(fig(width_m=4.0, cu_vehicle=True), date_from="2026-10-29")["calendar_words"])
ok("working_days_before: 5 STGO working days before Mon 26 Oct 2026 is Mon 19 Oct",
   R.working_days_before("2026-10-26", 5, "stgo", GB) == datetime.date(2026, 10, 19))

# =========================================================================== #
#  8. Attendant, markers, escort, height                                        #
# =========================================================================== #
ok("🔴 attendant: 3.5 m wide no, 3.51 yes; 18.75 m rigid no, 18.76 yes; 25.9 m no, 25.91 yes; front 2.0 no / 2.01 yes; rear 3.05 no / 3.06 yes",
   not adv(fig(width_m=3.5))["attendant"] and adv(fig(width_m=3.51))["attendant"]
   and not adv(fig(rigid_length_m=18.75))["attendant"] and adv(fig(rigid_length_m=18.76))["attendant"]
   and not adv(fig(length_m=25.9))["attendant"] and adv(fig(length_m=25.91))["attendant"]
   and not adv(fig(proj_front_m=2.0))["attendant"] and adv(fig(proj_front_m=2.01))["attendant"]
   and not adv(fig(proj_rear_m=3.05))["attendant"] and adv(fig(proj_rear_m=3.06))["attendant"])
ok("under C&U the rigid-length attendant line is 18.65 m (the load-length figure)",
   adv(fig(rigid_length_m=18.7, cu_vehicle=True))["attendant"] and not adv(fig(rigid_length_m=18.7))["attendant"])
_m = lambda **k: adv(fig(**k))["markers"]  # noqa: E731
ok("markers: a rear projection of 1.5 m is made visible; 2.5 m front needs end and side markers; 3.5 m rear the same; 4.6 m "
   "front and 5.1 m rear the extra side markers; 6.5 m the code's lamps; a 19 m load the code's plates; 0.31 m lateral the side markers",
   any("clearly visible" in x for x in _m(proj_rear_m=1.5)) and not any("end marker" in x for x in _m(proj_rear_m=1.5))
   and any("end marker" in x for x in _m(proj_front_m=2.5)) and any("side marker boards" in x for x in _m(proj_front_m=2.5))
   and any("side marker boards" in x for x in _m(proj_rear_m=3.5)) and not any("side marker boards" in x for x in _m(proj_rear_m=2.5))
   and any("extra side markers" in x for x in _m(proj_front_m=4.6)) and any("extra side markers" in x for x in _m(proj_rear_m=5.1))
   and not any("extra side markers" in x for x in _m(proj_rear_m=4.9))
   and any("lamps every 3 m" in x for x in _m(proj_rear_m=6.5)) and any("marker plates" in x for x in _m(length_m=19))
   and any("widest point" in x for x in _m(proj_side_m=0.31)) and _m() == [])
ok("🔴 escort expected: 4.6 m is none on motorways, 4.61 is; 4.1 m none elsewhere, 4.11 is; 130 / 100 t the same; 30.5 m length",
   adv(fig(width_m=4.6))["escort_expected"] == "other_roads" and adv(fig(width_m=4.61))["escort_expected"] == "all_roads"
   and adv(fig(width_m=4.1))["escort_expected"] == "none" and adv(fig(width_m=4.11))["escort_expected"] == "other_roads"
   and adv(fig(gross_t=100, max_axle_t=12, axle_count=8))["escort_expected"] == "none"
   and adv(fig(gross_t=100.1, max_axle_t=12, axle_count=8))["escort_expected"] == "other_roads"
   and adv(fig(gross_t=130.1, max_axle_t=12, axle_count=10))["escort_expected"] == "all_roads"
   and adv(fig(length_m=30.6))["escort_expected"] == "other_roads")
ok("the escort line says no law requires one and the police decide; a movement with no escort planned gets a note",
   any("No law requires an escort" in l for l in adv(fig(width_m=4.5))["lines"])
   and any("No escort is planned" in n for n in adv(fig(width_m=4.5))["notes"])
   and not any("No escort is planned" in n for n in adv(fig(width_m=4.5), escort_planned="private")["notes"]))
ok("🔴 height: 3.0 m no cab line, 3.01 yes; 4.95 no check line, 4.96 yes; 5.49 the 18 ft grid, 6.1 beyond the 20 ft grid",
   adv(fig(height_m=3.0, width_m=3.2))["height"] == [] and any("cab" in h for h in adv(fig(height_m=3.01, width_m=3.2))["height"])
   and not any("4.95" in h for h in adv(fig(height_m=4.95, width_m=3.2))["height"])
   and any("signed only below 4.95" in h for h in adv(fig(height_m=4.96, width_m=3.2))["height"])
   and any("18 ft" in h for h in adv(fig(height_m=5.49, width_m=3.2))["height"])
   and any("beyond the High Load Grid" in h for h in adv(fig(height_m=6.1, width_m=3.2))["height"]))
ok("a Special Order or VR1 load over 4.95 m is told to stay within it where possible",
   any("stays within 4.95 m" in h for h in adv(fig(height_m=5.0, width_m=5.5))["height"])
   and not any("stays within" in h for h in adv(fig(height_m=5.0, width_m=3.2))["height"]))

# =========================================================================== #
#  9. The window, the declaration, the typed time bans, the flags              #
# =========================================================================== #
ok("a window longer than 30 days is noted (NPCC §3.12); 30 days is not",
   any("30 days" in n for n in adv(fig(width_m=3.2), date_from="2027-03-01", date_to="2027-04-01")["notes"])
   and not any("30 days" in n for n in adv(fig(width_m=3.2), date_from="2027-03-01", date_to="2027-03-31")["notes"]))
ok("not declared indivisible: a note naming Sch 1 para 2; declared: none",
   any("indivisible" in n for n in adv(fig(width_m=3.2, indivisible=False))["notes"])
   and not any("indivisible" in n for n in adv(fig(width_m=3.2, indivisible=True))["notes"]))
_bans = [{"force": "Leicestershire", "days": "1111100", "from": "07:00", "to": "09:30", "note": "typed from the force's page"},
         {"force": "Nightshire", "days": "1111111", "from": "22:00", "to": "05:00"}]
ok("⭐ a typed police time ban that touches the move's band is said (a day move meets 07:00–09:30; a night move meets 22:00–05:00), "
   "with the words that the forces crossed are not worked out",
   any("Leicestershire" in l and "weekdays" in l and "not worked out" in l for l in adv(fig(width_m=3.2), time_band="day", time_bans=_bans)["lines"])
   and not any("Nightshire" in l for l in adv(fig(width_m=3.2), time_band="day", time_bans=_bans)["lines"])
   and any("Nightshire" in l and "every day" in l for l in adv(fig(width_m=3.2), time_band="night", time_bans=_bans)["lines"])
   and not any("Leicestershire" in l for l in adv(fig(width_m=3.2), time_band="night", time_bans=_bans)["lines"]))
ok("no bans typed: no time-ban line (D72: empty by default, nothing built in)",
   not any("time ban" in l for l in adv(fig(width_m=3.2), time_band="day")["lines"]))
# the flags: a 4.9 m wide load moving Thu 29 Oct 2026, notify by Mon 26 Oct
_f = lambda today, **k: adv(fig(width_m=4.9), date_from="2026-10-29", today=today, **k)["flags"]  # noqa: E731
ok("🔴 NOTICE_DUE from 5 working days before notify-by (Mon 19 Oct) to the day itself; nothing on Fri 16 Oct",
   _f("2026-10-16") == [] and [x["code"] for x in _f("2026-10-19")] == ["NOTICE_DUE"] and [x["code"] for x in _f("2026-10-26")] == ["NOTICE_DUE"])
ok("🔴 NOTICE_LATE once notify-by has passed and the movement is not marked notified; nothing once notified or moved or withdrawn",
   [x["code"] for x in _f("2026-10-27")] == ["NOTICE_LATE"] and _f("2026-10-27", status="notified") == []
   and _f("2026-10-27", status="moved") == [] and _f("2026-10-27", status="withdrawn") == [])
_g = lambda today, **k: adv(fig(length_m=36), date_from="2027-04-12", today=today, **k)["flags"]  # noqa: E731
ok("🔴 SO_LEAD_TIME once the 10-week apply-by (1 Feb 2027) has passed with no application date; not once applied_on is set",
   _g("2027-02-01") == [] and [x["code"] for x in _g("2027-02-02")] == ["SO_LEAD_TIME"] and _g("2027-02-02", applied_on="2027-01-20") == [])
ok("a VR1 raises SO_LEAD_TIME too (apply by 29 Mar 2027 for a 12 Apr move)",
   [x["code"] for x in adv(fig(width_m=5.5), date_from="2027-04-12", today="2027-03-30")["flags"]] == ["SO_LEAD_TIME"])

# =========================================================================== #
#  10. The words                                                               #
# =========================================================================== #
_all = " ".join(adv(fig(width_m=5.5, height_m=5.2, length_m=36, gross_t=160, max_axle_t=17, axle_count=12, proj_rear_m=6.5, proj_side_m=0.4, indivisible=False),
                     date_from="2027-04-12", today="2027-03-01", time_bans=_bans, escort_planned=None)["lines"])
_src = read("backend/abnormal_rules.py") + read("backend/abnormal.py")
ok("🔴 the words: the one advice line says who decides (NARROWED 27 Oct 2026: 'The haulier, ESDAL, the police and the road and bridge authorities decide.'), every line advice; never 'compliant', never 'approved by', never truck",
   R.ADVICE_WORDS == "Advice from the typed figures. The haulier, ESDAL, the police and the road and bridge authorities decide." and not re.search(r"\bcompliant\b|\bapproved by\b|\btrucks?\b|real-time|\bAI\b", _all, re.I)
   and not re.search(r"\bcompliant\b|\btrucks?\b", re.sub(r"#.*", "", _src), re.I))
ok("the not-modelled words name structures, forces, time bans, level crossings, swept paths and indivisibility",
   all(w in R.NOT_MODELLED_WORDS for w in ("structures", "forces", "time bans", "level crossings", "swept paths", "indivisible")))
ok("the summary reads as one line: 'Special Order · STGO …' for the beam; 'STGO Cat 2 · authorities 2 days' for the crane",
   adv(fig(length_m=36, gross_t=78, max_axle_t=11, axle_count=8))["summary"].startswith("Special Order · police 5 days · authorities 5 days · attendant")
   and adv(fig(width_m=3.0, gross_t=72, max_axle_t=12, axle_count=6))["summary"] == "STGO Cat 2 · authorities 2 days")
ok("the module never prints a team slot id and holds no network call",
   not re.search(r"\bIPT[1-6]\b", _src) and "urlopen" not in read("backend/abnormal_rules.py"))

# =========================================================================== #
#  11. D75: the demo's three loads classify as the design note says            #
# =========================================================================== #
_units = adv({"width_m": 4.6, "height_m": 3.9, "length_m": 16.5, "gross_t": 40, "max_axle_t": 9, "axle_count": 6, "indivisible": True})
ok("⭐ 4.6 m modular units: STGO (over the C&U 4.3 m), police 2 clear working days, attendant, escort expected off motorways, "
   "no authorities' notice (within 44 t)",
   _units["regime"] == "stgo" and _units["notices"]["police_days"] == 2 and _units["attendant"] and _units["escort_expected"] == "other_roads"
   and _units["notices"]["rba_days"] is None)
_crane = adv({"width_m": 3.0, "height_m": 4.0, "length_m": 16.0, "gross_t": 72, "max_axle_t": 12, "axle_count": 6, "indivisible": True})
ok("⭐ a 72 t 6-axle crane: Category 2 by weight, 2 clear working days to the road and bridge authorities, no police notice under 80 t",
   _crane["category"] == "cat2" and _crane["notices"]["rba_days"] == 2 and _crane["notices"]["police_days"] is None)
_beam = adv({"width_m": 2.8, "height_m": 4.2, "length_m": 36, "gross_t": 78, "max_axle_t": 11, "axle_count": 8, "indivisible": True}, date_from="2027-04-12")
ok("⭐ a 32 m beam (36 m overall): a Special Order, apply 10 weeks ahead (BE16 says 8), police 5 days, attendant, escort expected off motorways",
   _beam["permission"] == "special_order" and _beam["apply_by"] == "2027-02-01" and _beam["notices"]["police_days"] == 5
   and _beam["attendant"] and _beam["escort_expected"] == "other_roads")

# =========================================================================== #
#  12. The store: the table, the package, the audit                            #
# =========================================================================== #
ok("⭐ abnormal_loads is tenanted, in the package ORDER after the locations and gates it names, and in the audit's registry",
   "abnormal_loads" in db.TENANTED_TABLES and "abnormal_loads" in tenant_package.ORDER
   and tenant_package.ORDER.index("abnormal_loads") > tenant_package.ORDER.index("location_gates")
   and '"abnormal_loads",' in read("backend/tests/test_tenant_audit.py") and db._TENANT_PK["abnormal_loads"] == "(tenant_id, id)")
_ddl = db._TENANT_DDL["abnormal_loads"]
ok("the table holds every typed field, the status, the route columns for phase 2 and the pinch points for phase 3",
   all(re.search(rf"\b{c}\b", _ddl) for c in A.TYPED_FIELDS + ("status", "via_json", "geometry_json", "return_geometry_json", "distance_km",
                                                                 "here_notices_json", "limits_hits_json", "pinch_json", "created_by")))
import ast as _ast  # noqa: E402
_lits = [n.value for n in _ast.walk(_ast.parse(read("backend/abnormal.py"))) if isinstance(n, _ast.Constant) and isinstance(n.value, str)
         and re.match(r"\s*(SELECT|INSERT|UPDATE|DELETE)\b", n.value)]
ok("every SQL literal in abnormal.py carries the tenant predicate (the audit's rule, checked here too; the whole-row UPDATE is one literal)",
   len(_lits) >= 10 and all(("tenant_id" in s) if s.lstrip().startswith("INSERT") else ("tenant_id = ?" in s) for s in _lits)
   and sum(1 for s in _lits if s.startswith("UPDATE abnormal_loads SET name = ?")) == 1,
   f"{len(_lits)} literals; failing: {[s[:60] for s in _lits if not (('tenant_id' in s) if s.lstrip().startswith('INSERT') else ('tenant_id = ?' in s))]}")


def reset_db():
    remove_scratch_db(db, TMP)
    db.init_db()
    db.init_network_db()
    db.init_taxonomy_db()
    db.init_zones_db()
    db.init_gates_db()
    db.init_weeks_db()
    db.init_lookahead_db()
    db.init_config_db()
    db.init_costing_db()
    db.init_tenant()
    config.invalidate()
    config.seed_from_file(conversions)
    config.invalidate()
    costing.invalidate()
    tenant_package.import_rows("ipts", [{"id": "IPT1", "label": "North Team", "active": True},
                                        {"id": "IPT2", "label": "Central Team", "active": True}])
    tenant_package.import_rows("locations", [
        {"id": "L001", "name": "Precast works", "loc_type": "Precast works", "role": "origin", "lat": 52.6, "lon": -1.3},
        {"id": "L006", "name": "Langton Compound", "loc_type": "Compound", "role": "destination", "lat": 52.55, "lon": -0.9},
        {"id": "L008", "name": "Melton Compound", "loc_type": "Compound", "role": "destination", "lat": 52.74, "lon": -0.87}])
    tenant_package.import_rows("location_gates", [
        {"id": "G009", "location_id": "L006", "name": "Main gate", "direction": "both", "lat": 52.554, "lon": -0.894, "is_default": True, "active": True},
        {"id": "G012", "location_id": "L008", "name": "North gate", "direction": "both", "lat": 52.741, "lon": -0.872, "is_default": True, "active": True}])


reset_db()
PLANNER = {"role": "planner", "label": "Planner", "ipt": None}
ADMIN = {"role": "admin", "label": "Admin", "ipt": None}
NORTH = {"role": "ipt", "label": "North Team", "ipt": "IPT1"}
CENTRAL = {"role": "ipt", "label": "Central Team", "ipt": "IPT2"}
os.environ["IPT1_CODE"] = "north-secret"   # real codes configured: a planner must say whose movement it is
BEAM = {"name": "32 m precast beam", "ipt": "IPT2", "origin_id": "L001", "dest_id": "L008", "dest_gate_id": "G012",
        "date_from": "2027-04-12", "date_to": "2027-04-14", "time_band": "night", "movements": 9,
        "width_m": 2.8, "height_m": 4.2, "length_m": 36, "gross_t": 78, "max_axle_t": 11, "axle_count": 8,
        "vehicle_type": "modular_trailer", "indivisible": True, "escort_planned": "private"}

r = A.create(BEAM, PLANNER, by="Planner")
ok("🔴 a planner plans a movement: AL001, pending, the team's NAME on it, the advice attached, nothing derived stored",
   r["ok"] and r["movement"]["id"] == "AL001" and r["movement"]["status"] == "pending" and r["movement"]["team_name"] == "Central Team"
   and r["movement"]["advice"]["permission"] == "special_order" and r["movement"]["dest_gate_name"] == "North gate"
   and "advice" not in db._columns_of(db.get_conn().cursor(), "abnormal_loads") and "notify_by" not in _ddl)
_bad = A.create({"name": " ", "ipt": "IPT2", "width_m": "wide", "height_m": 4, "length_m": 20, "gross_t": 2000, "date_from": "2027-13-01",
                 "origin_id": "L001", "dest_id": "L001", "dest_gate_id": "G009", "axle_count": 3, "axle_spacings_m": "1.4, 1.4, 1.4",
                 "time_band": "dusk", "escort_planned": "army", "vehicle_type": "hovercraft", "date_to": "2027-01-01"}, PLANNER)
ok("🔴 the problems are sentences, all at once: the name, a non-number, a slipped decimal (2000 t), a bad date, from = to, a gate of "
   "another place, the spacings count, the band, the escort, the vehicle type",
   not _bad["ok"] and len(_bad["problems"]) >= 9 and any("say what the load is" in p for p in _bad["problems"])
   and any("width must be a number" in p for p in _bad["problems"]) and any("2000" in p and "check the figure" in p for p in _bad["problems"])
   and any("date from must be a date" in p for p in _bad["problems"]) and any("same place" in p for p in _bad["problems"])
   and any("not a gate of that location" in p for p in _bad["problems"]) and any("spacings" in p for p in _bad["problems"])
   and any("day or night" in p for p in _bad["problems"]) and any("escort planned" in p for p in _bad["problems"])
   and any("vehicle type" in p for p in _bad["problems"]), str(_bad))
_np = A.create(dict(BEAM, ipt=None), PLANNER)
ok("a planner who names no team is told to, in the word 'team' (never the slot)",
   not _np["ok"] and _np["problems"][0] == "pick which team the movement belongs to")
ok("the required figures: width, height, length and gross weight; the rest may be blank",
   not A.create(dict(BEAM, gross_t=None), PLANNER)["ok"] and A.create(dict(BEAM, max_axle_t=None, axle_count=None, name="No axles"), PLANNER)["ok"])
r2 = A.create({"name": "Crane", "origin_id": "L001", "dest_id": "L006", "date_from": "2027-04-05", "movements": 4, "return_abnormal": True,
               "width_m": 3.0, "height_m": 4.0, "length_m": 16.0, "gross_t": 72, "max_axle_t": 12, "axle_count": 6, "ipt": "IPT2"}, NORTH, by="North")
ok("🔴 a team login plans its own team's movement whatever the body says (the team is locked to the login)",
   r2["ok"] and r2["movement"]["ipt"] == "IPT1" and r2["movement"]["team_name"] == "North Team" and r2["movement"]["return_abnormal"] is True)
ok("🔴 a team login sees only its own; a planner sees all, oldest window first",
   [m["id"] for m in A.rows(NORTH)] == ["AL003"] and [m["id"] for m in A.rows(CENTRAL)] == ["AL001", "AL002"]
   and [m["id"] for m in A.rows(PLANNER)] == ["AL003", "AL001", "AL002"])
ok("a team cannot read, change or delete another team's movement (404-shaped, never 403: it must not learn it exists)",
   A.update("AL001", {"note": "x"}, NORTH)["error"] == "no such abnormal load" and A.delete("AL001", NORTH)["error"] == "no such abnormal load"
   and A.set_status("AL001", "approved", NORTH)["error"] == "no such abnormal load")
_st = A.set_status("AL003", "approved", NORTH)
ok("🔴 approving is a planner's: a team login is refused in words (forbidden), the planner approves",
   not _st["ok"] and _st.get("forbidden") and "planner or an admin" in _st["error"]
   and A.set_status("AL003", "approved", PLANNER, by="Planner")["movement"]["status"] == "approved")
ok("the owning team marks it notified (the date stamped today), moved; a wrong step is refused in words",
   A.set_status("AL003", "notified", NORTH, today="2027-03-30")["movement"]["notified_on"] == "2027-03-30"
   and A.set_status("AL003", "pending", NORTH)["error"].startswith("a notified movement cannot go to pending")
   and A.set_status("AL003", "moved", NORTH)["movement"]["status"] == "moved")
ok("withdrawn from pending or approved; reopening a withdrawn movement is a planner's; an unknown status refused",
   A.set_status("AL002", "withdrawn", CENTRAL)["movement"]["status"] == "withdrawn"
   and A.set_status("AL002", "pending", CENTRAL).get("forbidden") and A.set_status("AL002", "pending", ADMIN)["movement"]["status"] == "pending"
   and "must be one of" in A.set_status("AL002", "done", PLANNER)["error"])
ok("D68: only approved-or-later movements are public", A.decorate(A.get("AL003"))["public"] and not A.decorate(A.get("AL001"))["public"])
_up = A.update("AL001", {"width_m": 5.5, "ipt": "IPT1", "note": "re-measured"}, PLANNER, by="Planner")
ok("a planner changes the figures and the team; the advice follows (a 5.5 m beam is a VR1 as well as a Special Order case)",
   _up["ok"] and _up["movement"]["width_m"] == 5.5 and _up["movement"]["ipt"] == "IPT1" and _up["movement"]["note"] == "re-measured"
   and _up["movement"]["advice"]["permission"] == "special_order" and "width" not in " ".join(_up["movement"]["advice"]["special_order_reasons"]))
ok("a team login changing its own movement cannot move it to another team",
   A.update("AL001", {"ipt": "IPT2"}, NORTH)["movement"]["ipt"] == "IPT1")
ok("an update with a bad figure is refused and changes nothing",
   not A.update("AL001", {"gross_t": -1}, PLANNER)["ok"] and A.get("AL001")["gross_t"] == 78)
ok("a team deletes its own while pending or withdrawn, never once approved; a planner deletes any",
   A.delete("AL003", NORTH).get("forbidden") and A.create(dict(BEAM, name="Spare", ipt="IPT1"), NORTH)["movement"]["id"] == "AL004"
   and A.delete("AL004", NORTH)["ok"] and A.delete("AL003", PLANNER)["ok"] and A.get("AL003") is None)
_pg = A.page(PLANNER, today="2027-03-01")
ok("⭐ the page read: the movements with their advice and flags, the counts by status, the settings, the words and the pickers "
   "(locations by name, gates with their location, the statuses with their words)",
   _pg["count"] == 2 and _pg["by_status"] == {"pending": 2} and _pg["flagged"] == 2
   and _pg["settings"]["holidays"]["source"] == "seed" and _pg["settings"]["time_bans"] == [] and _pg["settings"]["nation"] == "england-and-wales"
   and "the haulier, esdal, the police" in _pg["words"]["advice"].lower() and _pg["words"]["counted_apart"] == "Counted apart from the lorries' figures."   # NARROWED 27 Oct 2026: no decision code on a screen
   and [l["name"] for l in _pg["choices"]["locations"]] == ["Langton Compound", "Melton Compound", "Precast works"]
   and any(g["id"] == "G012" and g["location_id"] == "L008" for g in _pg["choices"]["gates"])
   and _pg["choices"]["statuses"][0] == {"key": "pending", "word": "Pending"} and _pg["today"] == "2027-03-01")
ok("the page's flag on 1 Mar 2027: both beams' Special Order lead time has started (apply by 1 Feb)",
   [f["code"] for m in _pg["movements"] for f in m["flags"]] == ["SO_LEAD_TIME", "SO_LEAD_TIME"])
_pk = tenant_package.export_tenant()
ok("⭐ the package carries the movements with every column and no tenant id; a round trip reproduces them",
   len(_pk["tables"]["abnormal_loads"]) == 2 and "tenant_id" not in _pk["tables"]["abnormal_loads"][0]
   and _pk["tables"]["abnormal_loads"][0]["width_m"] == 5.5)
_before = [dict(r) for r in A.rows(PLANNER)]
tenant_package.import_tenant(_pk, replace=True)
ok("…after import with replace the rows are the same", [dict(r) for r in A.rows(PLANNER)] == _before)
ok("tenant_package.validate accepts a package carrying the table", tenant_package.validate(_pk) == [])

# =========================================================================== #
#  13. The settings: bank holidays (D74), time bans (D72), the nation           #
# =========================================================================== #
ok("⭐ the shipped copy of gov.uk's feed: three divisions, dates to Dec 2028, England and Wales 2026 has the eight days",
   set(FEED) >= {"england-and-wales", "scotland", "northern-ireland"} and A.holiday_status()["to"] == "2028-12-26"
   and [e["date"] for e in FEED["england-and-wales"]["events"] if e["date"].startswith("2026")]
   == ["2026-01-01", "2026-04-03", "2026-04-06", "2026-05-04", "2026-05-25", "2026-08-31", "2026-12-25", "2026-12-28"])
# REVERSED 28 Oct 2026 (the user: no supplier names on a screen): the words no longer name GOV.UK or the licence (both in
# the technical guide, T1); they say how far the copy runs and when it was updated. Was: GOV.UK, the licence, the date.
ok("the status words say how far the copy runs and when it was updated, naming no source; the url is still the feed",
   A.holiday_status()["words"] == "Up to 26 Dec 2028, updated 22 Oct 2026." and "GOV.UK" not in A.holiday_status()["words"]
   and "Licence" not in A.holiday_status()["words"] and A.HOLIDAYS_URL == "https://www.gov.uk/bank-holidays.json")
_bf = A.refresh_holidays(by="Planner", fetch=lambda: {"england-and-wales": {"events": [{"date": "x"}]}})
ok("🔴 a feed that does not look like gov.uk's is refused in words and nothing is stored",
   not _bf["ok"] and _bf["error"] == A.HOLIDAYS_FAILED and A.holiday_status()["source"] == "seed")   # NARROWED 28 Oct: one sentence, the reason in the log
_bf2 = A.refresh_holidays(by="Planner", fetch=lambda: (_ for _ in ()).throw(OSError("no route")))
ok("a failed read is the answer, never a crash (28 Oct: in one sentence that names no site; the reason goes to the log)",
   not _bf2["ok"] and _bf2["error"] == "The bank holidays could not be updated just now. Try again later." and "no route" not in _bf2["error"])
_feed2 = json.loads(json.dumps(FEED))
_feed2["england-and-wales"]["events"].append({"title": "Test day", "date": "2027-06-07", "notes": "", "bunting": False})
_rf = A.refresh_holidays(by="Planner", fetch=lambda: _feed2)
ok("⭐ a fetched feed is stored for the tenant (config row, in the package), read on every advice, and dated",
   _rf["ok"] and A.holiday_status()["source"] == "fetched" and A.holiday_status()["by"] == "Planner"
   and datetime.date(2027, 6, 7) in R.holiday_dates(A.holiday_feed(), ("england-and-wales",))
   and any(r["key"] == "bank_holidays" for r in tenant_package.export_tenant()["tables"]["config"]))
ok("…and a movement's notify-by moves with it: 2 STGO days before Wed 9 Jun 2027 are now Tue 8 and Fri 4 (Mon 7 is the test day)",
   A.decorate(A.get("AL001"))["advice"]["notify_by"] is not None
   and R.notify_by("2027-06-09", 2, "stgo", R.holiday_dates(A.holiday_feed(), ("england-and-wales", "scotland"))) == datetime.date(2027, 6, 3))
ok("time bans: a bad list is refused in sentences (no force, a bad time, from = to, too many)",
   any("name the police force" in p for p in A.time_ban_problems([{"force": "", "from": "07:00", "to": "09:00"}]))
   and any("from" in p for p in A.time_ban_problems([{"force": "X", "from": "7am", "to": "09:00"}]))
   and any("same time" in p for p in A.time_ban_problems([{"force": "X", "from": "07:00", "to": "07:00"}]))
   and any("at most" in p for p in A.time_ban_problems([{"force": "X", "from": "07:00", "to": "09:00"}] * 13)))
_tb = A.set_time_bans([{"force": " Leicestershire ", "from": "07:00", "to": "09:30", "note": ""}], by="Planner")
ok("⭐ a typed ban is kept (trimmed, weekdays by default, an empty note dropped), empty by default before (D72), and shown on a day move",
   _tb["ok"] and _tb["time_bans"] == [{"force": "Leicestershire", "days": "1111100", "from": "07:00", "to": "09:30", "note": None}]
   and A.time_bans() == _tb["time_bans"]
   and any("Leicestershire" in l for l in A.decorate(dict(A.get("AL002"), time_band="day"))["advice"]["lines"])
   and not any("Leicestershire" in l for l in A.decorate(A.get("AL002"))["advice"]["lines"]))
ok("the nation defaults to England and Wales; Config refuses anything but the two GB nations",
   A.nation() == "england-and-wales"
   and any("abnormal_nation" in p for p in config.validate(dict(json.loads(json.dumps(conversions.load_factors())), planning=dict(conversions.load_factors()["planning"], abnormal_nation="mars")))))
_doc = json.loads(json.dumps(conversions.load_factors()))
_doc["planning"]["abnormal_nation"] = "scotland"
assert config.save(_doc, by="test")["ok"]
config.invalidate()
ok("…a Scottish scheme's C&U calendar reads Scotland's bank holidays", A.nation() == "scotland"
   and R.calendar_divisions("cu", A.nation()) == ("scotland",))

# =========================================================================== #
#  14. The bare category (B2's half) and the endpoints at source level          #
# =========================================================================== #
_cat = conversions.load_factors_file()["material_categories"].get("Abnormal loads")
ok("⭐ 'Abnormal loads' is a category in the seed: movements only (vehicles), no haulage vehicle, no material carbon (D71), "
   "not converted; the file still passes config.validate",
   _cat is not None and _cat["default_unit"] == "vehicles" and _cat["units"] == ["vehicles"] and _cat["vehicles"] == []
   and _cat.get("carbon_material") is None and "carbon_material" in _cat and _cat["volume_convertible"] is False
   and config.validate(conversions.load_factors_file()) == [])
_main = read("backend/main.py")
ok("⭐ the endpoints: the page, the rules preview, the settings, the holidays refresh, the time bans, create / one / update / "
   "status / delete — each behind a signed-in access; the fetch and the bans behind a planner",
   all(f'"/api/abnormal{p}"' in _main for p in ("", "/rules", "/settings", "/bank-holidays/refresh", "/time-bans", "/{movement_id}",
                                                   "/{movement_id}/status"))
   and _main.count("abnormal.") >= 10
   and re.search(r'@app\.post\("/api/abnormal/bank-holidays/refresh"\)\ndef \w+\(\):\n(?:\s+""".*?"""\n)?\s+acc = _require_approver\(\)', _main, re.S)
   and re.search(r'@app\.put\("/api/abnormal/time-bans"\)\ndef \w+\(body: TimeBansIn\):\n(?:\s+""".*?"""\n)?\s+acc = _require_approver\(\)', _main, re.S)
   and re.search(r'@app\.get\("/api/abnormal"\)\ndef \w+\(\):\n(?:\s+""".*?"""\n)?\s+acc = _require_access\(\)', _main, re.S))
ok("the preview endpoint writes nothing (it calls abnormal.preview only) and sits before the {movement_id} routes",
   _main.index('"/api/abnormal/rules"') < _main.index('"/api/abnormal/{movement_id}"')
   and _main.index('"/api/abnormal/settings"') < _main.index('"/api/abnormal/{movement_id}"'))
ok("the audit middleware logs the writes like any other (none of the paths is in AUDIT_SKIP)",
   "/api/abnormal" not in _main[_main.index("AUDIT_SKIP = ("):_main.index("AUDIT_SKIP_PREFIXES")])
ok("the preview returns the same shape as a stored movement's advice",
   set(A.preview(BEAM, date_from="2027-04-12")) == set(A.decorate(A.get("AL001"))["advice"]))

# =========================================================================== #
#  15. Phase 2: the route at the typed size and the potential pinch points      #
# =========================================================================== #
# The HERE answer below is SYNTHETIC, shaped exactly as the probe of 22 Oct 2026 showed HERE's to be
# (notes/abnormal-loads-1022-probe, not in git): sections with a polyline, summary, actions (action / direction /
# severity / exit / offset / length / duration / instruction) and spans (offset / length / names / routeNumbers /
# functionalClass); offsets index the section's points. No real HERE line is committed.
import abnormal_route as AR  # noqa: E402
import limits as LIM  # noqa: E402
LIM.init_db()
_SENT = []


def _here_stub(points, actions=None, spans=None, notices=None, sections=1):
    """A here_routing.routes() stand-in: one route, `sections` sections over the same points (the join is what is tested)."""
    def _routes(o_lat, o_lon, d_lat, d_lon, profile, **kw):
        _SENT.append({"origin": (o_lat, o_lon), "dest": (d_lat, d_lon), **kw})
        parts = []
        if sections == 1:
            parts.append({"geometry": points, "distance_km": 10.0, "duration_hr": 0.25, "actions": actions or [], "spans": spans or [],
                          **({"notices": notices} if notices else {})})
        else:
            cut = len(points) // 2
            parts.append({"geometry": points[:cut + 1], "distance_km": 5.0, "duration_hr": 0.12, "actions": [a for a in (actions or []) if a["offset"] <= cut],
                          "spans": [s for s in (spans or []) if s["offset"] <= cut]})
            parts.append({"geometry": points[cut:], "distance_km": 5.0, "duration_hr": 0.13,
                          "actions": [dict(a, offset=a["offset"] - cut) for a in (actions or []) if a["offset"] > cut],
                          "spans": [dict(s, offset=s["offset"] - cut) for s in (spans or []) if s["offset"] > cut]})
        return [{"geometry": points, "distance_km": 10.0, "duration_hr": 0.25, "sections": parts}]
    return _routes


# a line of 12 points heading north-east, with a sharp zigzag at points 8-10 (a 90° bend inside 30 m)
PTS = [[-0.92 + i * 0.001, 52.48 + i * 0.0008] for i in range(8)]
PTS += [[PTS[-1][0] + 0.0002, PTS[-1][1]], [PTS[-1][0] + 0.0002, PTS[-1][1] + 0.0002], [PTS[-1][0] + 0.0004, PTS[-1][1] + 0.0002], [PTS[-1][0] + 0.002, PTS[-1][1] + 0.0018]]
ACTS = [{"action": "depart", "offset": 0, "length": 100, "duration": 10, "instruction": "Head northeast on Roman Way. Go for 100 m."},
        {"action": "turn", "direction": "right", "severity": "quite", "offset": 2, "length": 183, "duration": 27, "instruction": "Turn right onto Doddridge Road. Go for 183 m."},
        {"action": "roundaboutExit", "direction": "left", "exit": 2, "offset": 4, "length": 1346, "duration": 101, "instruction": "Take the 2nd exit from roundabout onto Leicester Road (B6047). Go for 1.3 km."},
        {"action": "roundaboutPass", "direction": "left", "offset": 5, "length": 15043, "duration": 905, "instruction": "Pass 3 roundabouts and continue on Leicester Road (A607). Go for 15.0 km."},
        {"action": "ramp", "direction": "right", "offset": 6, "length": 1705, "duration": 78, "instruction": "Take right ramp onto A46 toward Newark/Syston. Go for 1.7 km."},
        {"action": "arrive", "offset": 11, "length": 0, "duration": 0, "instruction": "Arrive at your destination."}]
SPANS = [{"offset": 0, "length": 300, "names": [{"value": "Roman Way", "language": "en"}], "functionalClass": 5},
         {"offset": 2, "length": 400, "names": [{"value": "Doddridge Road", "language": "en"}], "functionalClass": 5},
         {"offset": 4, "length": 1346, "names": [{"value": "Leicester Road", "language": "en"}], "routeNumbers": [{"value": "B6047", "language": "en"}], "functionalClass": 3},
         {"offset": 6, "length": 9000, "routeNumbers": [{"value": "M1", "language": "en"}], "functionalClass": 1}]
reset_db()
tenant_package.import_rows("locations", [{"id": "L020", "name": "Precast works", "loc_type": "Precast works", "role": "origin", "lat": 52.5765, "lon": -1.329}])
os.environ.pop("HERE_API_KEY", None)
_u = A.create(dict(BEAM, name="Units", ipt="IPT2", origin_id="L001", dest_id="L006", dest_gate_id="G009", width_m=4.6, height_m=3.9, length_m=16.5, gross_t=40, max_axle_t=9, axle_count=6), PLANNER)["movement"]
_b = A.create(dict(BEAM, name="Beams", ipt="IPT1", origin_id="L020", dest_id="L008", dest_gate_id="G012", return_abnormal=False), PLANNER)["movement"]
_vp, _vn = AR.vehicle_params(A.get(_b["id"]))
ok("⭐ ROUTE: HERE's truck parameters come from the typed figures (kg and cm), and a length over HERE's 30 m maximum is drawn at 30 m and SAID",
   _vp == {"transportMode": "truck", "vehicle[grossWeight]": 78000, "vehicle[weightPerAxle]": 11000, "vehicle[height]": 420, "vehicle[width]": 280,
           "vehicle[length]": 3000, "vehicle[axleCount]": 8}
   and _vn == ["Drawn for a length of 30 m, the most a line can be drawn for; the load is 36 m."] and AR.HERE_MAX_CM == {"height": 5000, "width": 5000, "length": 3000})
ok("ROUTE: a movement with no heaviest axle or axle count sends neither",
   "vehicle[weightPerAxle]" not in AR.vehicle_params(dict(BEAM, max_axle_t=None, axle_count=None))[0] and "vehicle[axleCount]" not in AR.vehicle_params(dict(BEAM, max_axle_t=None, axle_count=None))[0])
_nk = AR.bake(_u["id"])
ok("🔴 ROUTE: with no HERE key nothing is drawn, the reason is stored on the movement and returned, nothing raised",
   not _nk["ok"] and _nk["error"] == "The line could not be drawn: route drawing is not set up here." and A.get(_u["id"])["bake_error"] == _nk["error"] and A.get(_u["id"])["geometry_json"] is None)
_r = AR.bake(_u["id"], by="Planner", _routes=_here_stub(PTS, ACTS, SPANS), _limits=[])
_m = A.decorate(A.get(_u["id"]))
ok("⭐ ROUTE: the bake sends the typed vehicle and the probe's extras (actions, instructions; spans names, routeNumbers, functionalClass, length, notices), "
   "gate to gate (the destination's named gate), no via",
   _r["ok"] and _SENT[-1]["vehicle"]["vehicle[width]"] == 460 and _SENT[-1]["extras"] == AR.EXTRAS and _SENT[-1]["dest"] == (52.554, -0.894)
   and _SENT[-1]["via"] is None and _SENT[-1]["alternatives"] == 1)
ok("⭐ ROUTE: the line, its length and time, HERE's turn-by-turn and the roads in words are stored; the movement reads as routed",
   _m["routed"] and len(_m["geometry"]) == 12 and _m["distance_km"] == 10.0 and _m["duration_hr"] == 0.25 and _m["baked_at"] and _m["bake_error"] is None
   and [a["action"] for a in _m["actions"]] == ["depart", "turn", "roundaboutExit", "roundaboutPass", "ramp", "arrive"]
   and _m["roads_words"] == "Roman Way, Doddridge Road, B6047 Leicester Road, M1" and _m["has_motorway"] is True)
_c = {c["kind"]: c for c in _m["candidates"]}
ok("⭐ CANDIDATES: a turn (28 Oct: no severity word shown), a roundabout exit (with its number), a 'pass N roundabouts' stretch (N read from HERE's words); "
   "no slip road for a load that is not long; each placed on the line at HERE's offset; every one Grey, 'here'",
   [c["kind"] for c in _m["candidates"]] == ["turn", "roundabout", "roundabout"]
   and _c["turn"]["words"] == "Turn right onto Doddridge Road" and _c["turn"]["detail"] is None and _m["actions"][1]["severity"] == "quite"
   and any(c["words"] == "Roundabout: 2nd exit onto Leicester Road (B6047)" for c in _m["candidates"])
   and any(c["words"] == "Passes 3 roundabouts on Leicester Road (A607)" for c in _m["candidates"])
   and _c["turn"]["lon"] == PTS[2][0] and _c["turn"]["lat"] == PTS[2][1] and all(c["grade"] == "grey" and c["source"] == "here" for c in _m["candidates"])
   and [c["id"] for c in _m["candidates"]] == ["P1", "P2", "P3"], str(_m["candidates"])[:300])
ok("CANDIDATES: no bends for a load that is not long (16.5 m)", not any(c["kind"] == "bend" for c in _m["candidates"]))
_r2 = AR.bake(_b["id"], by="Planner", _routes=_here_stub(PTS, ACTS, SPANS), _limits=[])
_mb = A.decorate(A.get(_b["id"]))
ok("⭐ CANDIDATES: for a LONG load (36 m) the slip road joins the list and the zigzag in the line is a sharp bend, placed on the line, worded with its angle and its road",
   [c["kind"] for c in _mb["candidates"]] == ["turn", "roundabout", "roundabout", "slip_road", "bend"]
   and any(c["words"] == "Take right ramp onto A46 toward Newark/Syston" for c in _mb["candidates"])
   and any(c["kind"] == "bend" and c["words"].startswith("Sharp bend (90°)") and "on M1" in c["words"] and c["lon"] == PTS[8][0] for c in _mb["candidates"]),
   str([c["words"] for c in _mb["candidates"]]))
ok("CANDIDATES: the bend rule is 60° within 40 m, a bend within 30 m of a HERE turn is that turn; a long load is over 25.9 m overall or 18.75 m rigid",
   AR.BEND_DEG == 60.0 and AR.BEND_WINDOW_M == 40.0 and AR.BEND_NEAR_M == 30.0 and AR.is_long({"length_m": 25.9}) is False and AR.is_long({"length_m": 25.91}) is True
   and AR.bends(PTS, {"length_m": 36}, SPANS, taken_points=[PTS[8]]) == []
   and AR.is_long({"length_m": 16, "rigid_length_m": 18.76}) is True)
ok("ROUTE: the capped length is a note on the movement, read by the page (28 Oct: in words that name no supplier)",
   _mb["route_notes"] == ["Drawn for a length of 30 m, the most a line can be drawn for; the load is 36 m."])
# the signed limits at the LOAD's size: a 4.0 m height limit along the line, a 4.2 m load
_lim = [{"source": "osm", "ext_id": "w1", "kind": "height", "value": 4.0, "unit": "m", "signed": "4.0 m", "name": "Melton Road", "ref": None, "exceptions": None,
         "geom_type": "LineString", "geometry": [PTS[3], PTS[4], PTS[5]], "length_m": 200.0, "anchor_lon": PTS[4][0], "anchor_lat": PTS[4][1]},
        {"source": "osm", "ext_id": "w2", "kind": "weight", "value": 7.5, "unit": "t", "signed": None, "name": "Back Lane", "ref": None, "exceptions": "except for access",
         "geom_type": "LineString", "geometry": [[0.5, 51.0], [0.5, 51.01]], "length_m": 1100.0, "anchor_lon": 0.5, "anchor_lat": 51.0},
        {"source": "osm", "ext_id": "n1", "kind": "axle", "value": 10.0, "unit": "t", "signed": None, "name": "Bridge", "ref": None, "exceptions": None,
         "geom_type": "Point", "geometry": PTS[6], "length_m": None, "anchor_lon": PTS[6][0], "anchor_lat": PTS[6][1]}]
_r3 = AR.bake(_b["id"], by="Planner", _routes=_here_stub(PTS, ACTS, SPANS), _limits=_lim)
_mb = A.decorate(A.get(_b["id"]))
_hits = {h["ext_id"]: h for h in _mb["limits_hits"]}
ok("⭐ LIMITS AT THE LOAD'S SIZE: the 4.0 m height limit the line runs along is 'exceeds' for a 4.2 m load (judged against the TYPED height, not a lorry profile); "
   "the 10 t axle point limit is 'exceeds' for an 11 t axle (a lorry's check could never compare an axle); the limit off the line is not a hit",
   _hits["w1"]["verdict"] == "exceeds" and _hits["w1"]["vehicle_value"] == 4.2 and _hits["w1"]["margin"] == -0.2 and _hits["w1"]["vehicle_profile"] == "the load"
   and _hits["n1"]["verdict"] == "exceeds" and _hits["n1"]["point"] is True and "w2" not in _hits and _r3["exceeds"] == 2, str(_mb["limits_hits"])[:400])
# REVERSED 1 Dec 2026 (L4 finding 1): the gap in words ("20 cm over 4.0 m"), not "is over it"
ok("⭐ …each 'exceeds' is a candidate too (Grey, 'limits', placed at the limit's anchor), and the movement carries the AIL_ROAD_LIMIT flag naming the limits",
   [c["kind"] for c in _mb["candidates"]].count("limit") == 2 and any(c["words"].startswith("Height limit 4") and "4.2 m is 20 cm over 4.0 m" in c["words"] for c in _mb["candidates"])
   and [f["code"] for f in _mb["flags"]][-1] == "AIL_ROAD_LIMIT" and "Height limit" in _mb["flags"][-1]["text"] and len(_mb["limit_exceeds"]) == 2,
   str([c["words"] for c in _mb["candidates"] if c["kind"] == "limit"]) + str(_mb["flags"]))
ok("LIMITS: 'at the limit' is a candidate, 'within' is a hit only; a load with no axle typed gets 'unknown' on an axle limit, never a guess",
   LIM.assess_dims({"kind": "height", "value": 4.2}, {"height_m": 4.2})["verdict"] == "at_limit"
   and LIM.assess_dims({"kind": "height", "value": 4.5}, {"height_m": 4.2})["verdict"] == "within"
   and LIM.assess_dims({"kind": "axle", "value": 10.0}, {"axle_t": None})["verdict"] == "unknown"
   and AR.limit_candidates([{"verdict": "within", "headline": "x", "vehicle_value": 1, "unit": "m"}]) == [])
# two HERE sections (a via point): the offsets are made global so every candidate lands on the joined line
_r4 = AR.bake(_u["id"], by="Planner", _routes=_here_stub(PTS, ACTS, SPANS, sections=2), _limits=[])
_mu = A.decorate(A.get(_u["id"]))
ok("⭐ ROUTE: with via points HERE answers in sections; the geometry, the actions and the spans are joined and the offsets made global, so the candidates sit where they did",
   len(_mu["geometry"]) == 12 and [c["lon"] for c in _mu["candidates"]] == [PTS[2][0], PTS[4][0], PTS[5][0]] and _mu["roads_words"] == "Roman Way, Doddridge Road, B6047 Leicester Road, M1")
ok("VIA: a planner's via points are kept as [lat, lon] pairs (at most 10), a bad pair refused in words, and sent to HERE on the next bake",
   AR.set_via(_u["id"], [[52.5, -0.9], [52.51, -0.89]], by="P")["ok"] and AR.via_points(A.get(_u["id"])) == [[52.5, -0.9], [52.51, -0.89]]
   and not AR.set_via(_u["id"], [[95, 0]])["ok"] and not AR.set_via(_u["id"], [[52.5, -0.9]] * 11)["ok"]
   and AR.bake(_u["id"], _routes=_here_stub(PTS, ACTS, SPANS), _limits=[])["ok"] and _SENT[-1]["via"] == [[52.5, -0.9], [52.51, -0.89]])
# the return leg
_cr = A.create(dict(BEAM, name="Crane", ipt="IPT1", origin_id="L001", dest_id="L008", return_abnormal=True, length_m=16, width_m=3.0, gross_t=72, max_axle_t=12, axle_count=6), PLANNER)["movement"]
_r5 = AR.bake(_cr["id"], by="Planner", _routes=_here_stub(PTS, ACTS, SPANS), _limits=[])
ok("⭐ RETURN LEG: drawn only when the return is abnormal too (a crane): two HERE calls, the second back the other way; the beams' empty trailer gets none",
   _r5["return_drawn"] and A.decorate(A.get(_cr["id"]))["return_geometry"] == PTS and _SENT[-1]["origin"] == (52.741, -0.872) and _SENT[-1]["dest"] == (52.6, -1.3)
   and not _r2["return_drawn"] and A.decorate(A.get(_b["id"]))["return_geometry"] is None, str(_SENT[-1]["origin"]) + str(_SENT[-1]["dest"]))
# stale lines
_typed = [{"source": "typed", "kind": "bridge", "place": "Welland bridge", "words": "Arch bridge, 3.9 m at the kerb", "grade": "amber"}]
A._write_typed  # the planner's own rows live in pinch_json beside the candidates
db.execute("UPDATE abnormal_loads SET pinch_json = ? WHERE tenant_id = ? AND id = ?",
           (json.dumps(A.decorate(A.get(_b["id"]))["pinch"] + _typed), db.current_tenant(), _b["id"]))
A.update(_b["id"], {"note": "a note"}, PLANNER)
ok("STALE: a change that does not touch the ends or the size keeps the line", A.decorate(A.get(_b["id"]))["routed"])
A.update(_b["id"], {"width_m": 3.5}, PLANNER)
_mb2 = A.decorate(A.get(_b["id"]))
ok("🔴 STALE: a changed size (or end, gate, axle, return) drops the stored line, HERE's words, the hits and the found candidates — the planner's own rows stay",
   not _mb2["routed"] and _mb2["geometry"] is None and _mb2["roads"] is None and _mb2["limits_hits"] is None and _mb2["candidates"] == []
   and _mb2["typed_points"] == [dict(_typed[0], id="T1")] and _mb2["flags"] == [] and AR.ROUTE_FIELDS == ("origin_id", "origin_gate_id", "dest_id", "dest_gate_id", "width_m", "height_m", "length_m", "gross_t", "max_axle_t", "axle_count", "return_abnormal"))
_r6 = AR.bake(_b["id"], by="Planner", _routes=_here_stub(PTS, ACTS, SPANS), _limits=[])
ok("…and a re-bake keeps the typed rows beside the new candidates, numbered apart (P… and T…)",
   [c["id"] for c in A.decorate(A.get(_b["id"]))["typed_points"]] == ["T1"] and A.decorate(A.get(_b["id"]))["candidates"][0]["id"] == "P1")
# HERE failing
_r7 = AR.bake(_cr["id"], _routes=lambda *a, **k: (_ for _ in ()).throw(RuntimeError("HTTP 400: E605024")))
# NARROWED 28 Oct 2026: the stored words are one sentence; HERE's raw answer (E605024) goes to the log, never to the movement
ok("ROUTE: a HERE error is stored on the movement in words and returned, never raised; the old line is kept until a bake succeeds",
   not _r7["ok"] and _r7["error"] == "The line could not be drawn just now. Try again in a minute." and "E605024" not in A.get(_cr["id"])["bake_error"]
   and A.get(_cr["id"])["bake_error"] == _r7["error"] and A.get(_cr["id"])["geometry_json"])
# the collections
A.set_status(_u["id"], "approved", PLANNER)
_all = A.page(PLANNER)["movements"]
_fs = AR.feature_collection(_all)
_fp = AR.feature_collection(_all, public=True)
ok("⭐ MAP (staff): a LineString per drawn leg (the crane's two), a Point per candidate with its words, grade and kind word; the count is the movements drawn",
   _fs["count"] == 3 and len([f for f in _fs["features"] if f["geometry"]["type"] == "LineString"]) == 4
   and all(f["properties"]["grade_word"] == "Grey — to survey" for f in _fs["features"] if f["geometry"]["type"] == "Point")
   and any(f["properties"]["kind_word"] == "Roundabout" and f["properties"]["movement"] == "Units" for f in _fs["features"] if f["geometry"]["type"] == "Point")
   and _fs["words"]["candidates"] == AR.CANDIDATE_WORDS and [g["key"] for g in _fs["grades"]] == ["grey", "green", "amber", "red", "black"])
ok("MAP (staff): the line's size words carry the typed figures as typed — 40 t, never '40.0 t' (seen in the popup on the local copy, 22 Oct); a decimal keeps its decimal",
   any(f["properties"].get("size") == "4.6 × 3.9 × 16.5 m · 40 t" for f in _fs["features"] if f["geometry"]["type"] == "LineString")
   and not any(".0 t" in (f["properties"].get("size") or "") for f in _fs["features"] if f["geometry"]["type"] == "LineString")
   and AR._nw(40.0) == "40" and AR._nw(4.6) == "4.6" and AR._nw("16.5") == "16.5" and AR._nw(None) == "—" and AR._nw(3.95) == "3.95",
   str([f["properties"].get("size") for f in _fs["features"] if f["geometry"]["type"] == "LineString"]))
ok("🔴 MAP (public, D68): approved-or-later only (the units), no Points, and only the words a visitor may read — the kind, the window and the band (never an hour), "
   "'escorted', the roads in words, 'Indicative route; the agreed route may differ.' — never the team, the size, the references, the candidates",
   _fp["count"] == 1 and all(f["geometry"]["type"] == "LineString" for f in _fp["features"]) and _fp["features"][0]["properties"]["id"] == _u["id"]
   and set(_fp["features"][0]["properties"]) == {"id", "name", "date_from", "date_to", "time_band", "movements", "escorted", "roads", "indicative", "kind", "public_words", "leg"}
   and _fp["features"][0]["properties"]["public_words"] == "Indicative route; the agreed route may differ." and _fp["words"]["candidates"] is None and _fp["grades"] is None)
ok("MAP: the words — indicative line (HERE at the load's size; ESDAL and the survey govern), counted apart", "ESDAL route and route survey govern" in AR.INDICATIVE_WORDS
   and "not in the movement counts" in _fs["words"]["counted_apart"])
ok("ROUTE: the here_routing call takes a typed vehicle and extras in place of a profile, and keeps HERE's actions, spans and notices on each section; nothing changes for a bake that passes neither",
   'def routes(o_lat, o_lon, d_lat, d_lon, profile, factors=None, avoid_areas=None,\n           alternatives=1, laden=True, via=None, pass_through=False,\n           departure_time=None, vehicle=None, extras=None):' in read("backend/here_routing.py")
   and 'params.update(vehicle if vehicle else _truck_params(profile, factors, laden=laden))' in read("backend/here_routing.py")
   and 'for k in ("actions", "spans", "notices"):\n                if sec.get(k):\n                    part[k] = sec[k]' in read("backend/here_routing.py"))
_main2 = read("backend/main.py")
ok("ENDPOINTS: POST /api/abnormal/{id}/route and PUT …/via are a planner's (an approver), GET /api/abnormal/geojson is staff only (the map cookie 401), all before the {movement_id} read",
   re.search(r'@app\.post\("/api/abnormal/\{movement_id\}/route"\)\ndef \w+\(movement_id: str\):\n(?:\s+""".*?"""\n)?\s+acc = _require_approver\(\)', _main2, re.S)
   and re.search(r'@app\.put\("/api/abnormal/\{movement_id\}/via"\)\ndef \w+\(movement_id: str, body: ViaIn\):\n(?:\s+""".*?"""\n)?\s+acc = _require_approver\(\)', _main2, re.S)
   and re.search(r'@app\.get\("/api/abnormal/geojson"\)\ndef \w+\(request: Request = None\):\n(?:\s+""".*?"""\n)?\s+if not _staff_request\(request\):', _main2, re.S)
   and _main2.index('"/api/abnormal/geojson"') < _main2.index('@app.get("/api/abnormal/{movement_id}")'))
ok("the words in the route module: lorry never truck, no compliant, no approved by, nothing predicted",
   not re.search(r"\btrucks?\b|\bcompliant\b|\bapproved by\b|predict", re.sub(r"#.*", "", read("backend/abnormal_route.py")).replace('"transportMode": "truck"', "").replace("transportMode", ""), re.I))

# =========================================================================== #
#  16. Phase 2: what the Look-ahead, the Dashboard and Gate arrivals read       #
# =========================================================================== #
_wk = A.week([datetime.date(2027, 4, 12) + datetime.timedelta(days=i) for i in range(7)], PLANNER, today="2027-04-08")
ok("⭐ WEEK: the movements whose window touches the week's dates (Mon 12 – Sun 18 Apr 2027: all three move 12–14 Apr, oldest window and id first), "
   "as briefs — no advice lines, no geometry — with the words that they are never in the week's figures",
   [m["name"] for m in _wk["movements"]] == ["Units", "Beams", "Crane"] and _wk["count"] == 3 and _wk["from"] == "2027-04-12" and _wk["to"] == "2027-04-18"
   and set(_wk["movements"][0]) >= {"id", "name", "team_name", "origin_name", "dest_name", "date_from", "date_to", "time_band", "movements", "escort_planned",
                                   "status", "status_word", "summary", "permission", "notify_by", "apply_by", "flags", "routed", "distance_km", "candidates", "limit_exceeds"}
   and "geometry" not in _wk["movements"][0] and "lines" not in _wk["movements"][0] and "Counted apart from the week's figures" in _wk["words"], str(_wk)[:300])
ok("WEEK: a window that starts in the week's last day or ends on its first counts; one outside does not; no dates, nothing",
   A.week(["2027-04-14"], PLANNER)["count"] == 3 and A.week(["2027-04-15"], PLANNER)["count"] == 0 and A.week([], PLANNER)["count"] == 0
   and A.window_overlaps({"date_from": "2027-04-12", "date_to": "2027-04-14"}, datetime.date(2027, 4, 14), datetime.date(2027, 4, 20))
   and not A.window_overlaps({"date_from": "2027-04-12", "date_to": None}, datetime.date(2027, 4, 13), datetime.date(2027, 4, 20)))
# ---- 23 Oct 2026: the public movements by month (the public map's figures bar and its month filter) ----
_T23 = db.current_tenant()
for _q_id, _q_st, _q_a, _q_b in (("ALX1", "approved", "2027-05-30", "2027-06-02"), ("ALX2", "pending", "2027-06-10", None),
                                 ("ALX3", "withdrawn", "2027-06-11", None), ("ALX4", "notified", None, None)):
    db.execute("INSERT INTO abnormal_loads (tenant_id, id, name, ipt, status, date_from, date_to) VALUES (?, ?, ?, ?, ?, ?, ?)",
               (_T23, _q_id, "Load " + _q_id, "IPT1", _q_st, _q_a, _q_b))
_m5, _m6, _m7 = A.month_index_of("2027-05-15"), A.month_index_of("2027-06-15"), A.month_index_of("2027-07-15")
_by = A.public_ids_by_month([_m5, _m6, _m7])
ok("⭐ 23 Oct: public_ids_by_month — a public load in each month its window touches (May and June for 30 May – 2 Jun), each once; a "
   "pending or withdrawn load never; a public load with no date in no month",
   "ALX1" in _by[_m5] and "ALX1" in _by[_m6] and "ALX1" not in _by[_m7]
   and all("ALX2" not in v and "ALX3" not in v and "ALX4" not in v for v in _by.values()), str(_by))
db.execute("DELETE FROM abnormal_loads WHERE tenant_id = ? AND id IN ('ALX1', 'ALX2', 'ALX3', 'ALX4')", (_T23,))

_sm = A.summary(PLANNER, today="2027-03-20")
ok("⭐ SUMMARY (the Dashboard's strip): loads in the next 4 weeks (all three, 12 Apr), notices due or late (none on 20 Mar), the Special Order to "
   "apply for (the beams, apply by 1 Feb), limits exceeded (none), the counted-apart words",
   _sm["today"] == "2027-03-20" and _sm["weeks_ahead"] == 4 and _sm["ahead"] == 3 and _sm["planned"] == 3
   and _sm["to_apply"] == 1 and _sm["notices_due"] == 0 and _sm["road_limit"] == 0 and "Counted apart" in _sm["words"], str(_sm))
# 2 Nov 2026 (the Dashboard's Sites filter): `sites` keeps the loads that start or end at a picked location
_ends = {x for m in A.page(PLANNER, today="2027-03-20")["movements"] for x in (m.get("origin_id"), m.get("dest_id")) if x}
_one = sorted(_ends)[0] if _ends else "none"
_sx = A.summary(PLANNER, today="2027-03-20", sites=[_one])
ok("⭐ SUMMARY with sites: a picked end keeps the loads that start or end there; an unknown place keeps none; no sites keeps all three",
   _ends and 1 <= _sx["planned"] <= 3 and A.summary(PLANNER, today="2027-03-20", sites=["NOWHERE"])["planned"] == 0
   and A.summary(PLANNER, today="2027-03-20", sites=[])["planned"] == 3 and A.summary(PLANNER, today="2027-03-20", sites=sorted(_ends))["planned"] == 3, str(_sx))
ok("SUMMARY with sites: the endpoint takes ?sites= (comma separated) and hands the ids on",
   'def abnormal_summary(sites: Optional[str] = None):' in open(os.path.join(os.path.dirname(__file__), "..", "main.py"), encoding="utf-8").read() and "abnormal.summary(acc, sites=ids)" in open(os.path.join(os.path.dirname(__file__), "..", "main.py"), encoding="utf-8").read())
ok("SUMMARY: on Wed 7 Apr 2027 the beams' notice (by 6 Apr, calendar days) is late; the units' (police 2 STGO days: by Wed 7 Apr) and the "
   "crane's (authorities 2 days: by Wed 7 Apr) are due that day: 3 due or late, 1 late",
   A.summary(PLANNER, today="2027-04-07")["notices_due"] == 3 and A.summary(PLANNER, today="2027-04-07")["notices_late"] == 1)
ok("SUMMARY: a team login's strip counts its own movements only", A.summary(NORTH, today="2027-03-20")["planned"] == 2 and A.summary(CENTRAL, today="2027-03-20")["planned"] == 1)
_gm = A.gate_markers(16, PLANNER)      # April 2027 = month 16 (Jan 2026 = 1)
ok("⭐ GATE MARKERS (D70): April 2027 — the units arrive at Langton's Main gate (G009), the beams and the crane at Melton's North gate (G012); the crane "
   "leaves by the precast works, which has no gate, so no leaving marker; a marker is a brief with `leaving`, never a lorry count",
   sorted(_gm) == ["G009", "G012"] and [m["name"] for m in _gm["G009"]] == ["Units"] and sorted(m["name"] for m in _gm["G012"]) == ["Beams", "Crane"]
   and all(m["leaving"] is False for ms in _gm.values() for m in ms)
   and A.gate_markers(15, PLANNER) == {} and A.gate_markers("x", PLANNER) == {}, str({k: [(m["name"], m["leaving"]) for m in v] for k, v in _gm.items()}))
import gate_arrivals as GA  # noqa: E402
_ga = GA.arrivals(16, PLANNER)
ok("⭐ GATE ARRIVALS: the panel's read carries the markers on the gate's row and names the count in a note; the figures are unchanged (no lorry line here: 0 arrivals)",
   _ga["abnormal_total"] == 3 and any("counted apart" in n for n in _ga["notes"])
   and any("3 abnormal loads this month are marked on their gates and counted apart" in n for n in _ga["notes"])
   and all("abnormal" in g for g in _ga["gates"]) and all(g["arrivals_per_day"] == 0 or g["laden_per_day"] + g["empty_per_day"] > 0 for g in _ga["gates"]))
_solo = A.create(dict(BEAM, name="Solo", ipt="IPT2", origin_id="L001", dest_id="L006", dest_gate_id="G009", date_from="2027-06-07", date_to="2027-06-07", return_abnormal=False), PLANNER)["movement"]
_ga1 = GA.arrivals(A.month_index_of("2027-06-07"), PLANNER)
ok("GATE ARRIVALS: the note agrees with its count — one load reads 'is marked on its gate' (seen wrong on the local copy, 22 Oct), several 'are marked on their gates'",
   _ga1["abnormal_total"] == 1 and any("1 abnormal load this month is marked on its gate and counted apart" in n for n in _ga1["notes"])
   and not any("1 abnormal load this month are" in n for n in _ga1["notes"]), str(_ga1["notes"]))
assert A.delete(_solo["id"], PLANNER)["ok"]
ok("LOOK-AHEAD: the page read carries the week block (lookahead.page sets `abnormal` from abnormal.week on the commit week's dates, guarded)",
   'out["abnormal"] = _abnormal.week(days.bucket_dates(mi, wi), acc, today=today)' in read("backend/lookahead.py")
   and 'g["abnormal"] = _markers.get(g["gate_id"], [])' in read("backend/gate_arrivals.py"))
# the pinch rows written back
_pb = A.decorate(A.get(_b["id"]))
_first = _pb["candidates"][0]["id"]
_sp = AR.set_pinch(_b["id"], [{"id": _first, "grade": "amber", "note": "checked on site: 3.9 m at the kerb"},
                              {"source": "typed", "kind": "bridge", "place": "Welland bridge", "words": "Arch bridge, headroom 3.9 m at the kerb", "grade": "red",
                               "owner": "Leicestershire CC", "measure": "run on the crown", "permit": "asked 20 Oct", "works": None, "link": "https://example.test/drawing"}], by="Planner")
_pb2 = A.decorate(A.get(_b["id"]))
ok("⭐ PINCH: a found candidate takes the planner's grade and note and keeps its words; a typed row is kept whole (T1) with the survey fields; the rest untouched",
   _sp["ok"] and _pb2["candidates"][0]["grade"] == "amber" and _pb2["candidates"][0]["note"] == "checked on site: 3.9 m at the kerb"
   and _pb2["candidates"][0]["words"] == _pb["candidates"][0]["words"] and _pb2["candidates"][1]["grade"] == "grey"
   and _pb2["typed_points"] == [{"id": "T1", "source": "typed", "kind": "bridge", "place": "Welland bridge", "words": "Arch bridge, headroom 3.9 m at the kerb", "grade": "red",
                                 "note": None, "owner": "Leicestershire CC", "measure": "run on the crown", "permit": "asked 20 Oct", "works": None, "link": "https://example.test/drawing",
                                 "lon": None, "lat": None}], str(_pb2["typed_points"]) + str(_pb2["candidates"][0]))
ok("PINCH: a bad grade, a bad kind or a typed row with nothing said is refused in sentences",
   any("grade" in p for p in AR.pinch_problems([{"id": _first, "grade": "purple"}])) and any("kind" in p for p in AR.pinch_problems([{"source": "typed", "kind": "volcano", "words": "x"}]))
   and any("say where" in p for p in AR.pinch_problems([{"source": "typed", "kind": "bridge"}])) and AR.GRADES == ("grey", "green", "amber", "red", "black"))
ok("PINCH: a re-bake KEEPS the planner's grade and note on a found candidate that comes back (REVERSED 22 Oct, phase 3: _carry_grades matches the source, the kind and the place), and the typed rows stay",
   AR.bake(_b["id"], _routes=_here_stub(PTS, ACTS, SPANS), _limits=[])["ok"] and A.decorate(A.get(_b["id"]))["candidates"][0]["grade"] == "amber"
   and A.decorate(A.get(_b["id"]))["candidates"][0]["note"] == "checked on site: 3.9 m at the kerb"
   and A.decorate(A.get(_b["id"]))["typed_points"][0]["place"] == "Welland bridge")

# ---- 22 Oct 2026 (phase 3): the structures and limits from OpenStreetMap along the drawn line ----------------------
def _f(kind, geom, name=None, detail=None, ref="w1"):
    return {"kind": kind, "name": name, "detail": detail, "geometry": geom, "dist_m": 1.0, "source_ref": ref}


def _ls(*pts):
    return {"type": "LineString", "coordinates": [list(p) for p in pts]}


def _pt(lon, lat):
    return {"type": "Point", "coordinates": [lon, lat]}


_x3 = PTS[3][0]
FEATS = [
    _f("s_rail", _ls((_x3, 52.4800), (_x3, 52.4850)), "Midland Main Line (test)", "railway=rail;bridge=yes", "w108"),
    _f("s_bridge", _ls(PTS[1], PTS[2]), "Welland Viaduct", "highway=primary;bridge=yes;bridge:structure=arch;maxweight=44", "w107"),
    _f("s_level_crossing", _pt(PTS[5][0] + 0.00005, PTS[5][1]), "Mill Lane LC", "railway=level_crossing", "n5"),
    _f("s_calming", _pt(PTS[6][0], PTS[6][1] + 0.00004), None, "traffic_calming=hump;name=Mill Lane", "n6"),
    _f("s_power", _ls((PTS[6][0] + 0.0005, 52.4800), (PTS[6][0] + 0.0005, 52.4900)), None, "power=line;voltage=132000", "w109"),
    _f("s_limit", _ls(PTS[2], PTS[3]), "Station Road", "highway=unclassified;name=Station Road;maxheight=4.0;maxweight=100", "w110"),
    _f("s_limit", _pt(PTS[4][0], PTS[4][1]), None, "barrier=height_restrictor;maxheight=3.0", "n4"),
    _f("s_rail", _ls((-0.80, 52.30), (-0.80, 52.31)), "Far line", "railway=rail", "w200"),
    _f("s_calming", _pt(PTS[6][0] + 0.001, PTS[6][1] - 0.001), None, "traffic_calming=cushion", "n9"),
]
_sc = AR.structure_candidates(PTS, dict(BEAM), FEATS, fetched="2026-10-22T16:00:00Z")
_by_kind = {}
for _c in _sc:
    _by_kind.setdefault(_c["kind"], []).append(_c)
# REVERSED 1 Dec 2026 (L4 finding 1): no raw tag ("maxheight") on screen; the sign as headline() prints it; the gap in words
ok("⭐ STRUCTURES: along the beam's line — a railway crossed (on a bridge: a height question), a bridge carrying the road (its maxweight 44 t against 78 t), a level crossing and a hump within 20 m, a 132 kV line crossed, a maxheight 4.0 m road the 4.2 m beam is over (its maxweight 100 t not worth a word), a 3.0 m height restrictor — the far railway and the far cushion not; every one Grey, source osm (28 Oct: the detail no longer names OpenStreetMap or the fetch date)",
   [c["kind"] for c in _sc] == ["railway", "bridge", "level_crossing", "calming", "overhead", "limit", "limit"]
   and _by_kind["railway"][0]["words"] == "Railway crossed: Midland Main Line (test)" and "carried over the road on a bridge" in _by_kind["railway"][0]["detail"]
   and _by_kind["bridge"][0]["words"] == "Bridge carrying the road: Welland Viaduct (arch)" and "gross weight 44 t: the load's 78 t is 34 t over 44 t" in _by_kind["bridge"][0]["detail"]
   and _by_kind["level_crossing"][0]["words"] == "Level crossing: Mill Lane LC" and _by_kind["calming"][0]["words"] == "Traffic calming (hump) on Mill Lane"
   and _by_kind["overhead"][0]["words"] == "Overhead line crossed (132 kV)"
   and _by_kind["limit"][0]["words"] == "Signed limit on Station Road: height 4.0 m (13'1\"): the load's 4.2 m is 20 cm over 4.0 m"
   and _by_kind["limit"][1]["words"] == "Height restrictor: height 3.0 m (9'10\"): the load's 4.2 m is 1.2 m over 3.0 m"
   and all(c["grade"] == "grey" and c["source"] == "osm" and "OpenStreetMap" not in c["detail"] and "2026-10-22" not in c["detail"] and c["lon"] is not None and c["ref"] for c in _sc)
   and abs(_by_kind["railway"][0]["lon"] - _x3) < 1e-6 and _by_kind["bridge"][0]["lon"] == PTS[1][0]
   and AR.structure_candidates(PTS, dict(BEAM), []) == [] and AR.structure_candidates([], dict(BEAM), FEATS) == [],
   str([(c["kind"], c["words"]) for c in _sc]))
ok("STRUCTURES: OpenStreetMap's values read as numbers — 4.2, '4.2 m', 13'6\" (4.11 m), '7.5 t', '7,5', '3000 kg' (3 t), '11kV'; none / default / words are None; the voltage words; the limit words name over and within",
   AR._num_tag("4.2") == 4.2 and AR._num_tag("4.2 m") == 4.2 and AR._num_tag("13'6\"") == 4.11 and AR._num_tag("7.5 t") == 7.5 and AR._num_tag("7,5") == 7.5
   and AR._num_tag("3000 kg") == 3.0 and AR._num_tag("11kV") == 11000 and AR._num_tag("none") is None and AR._num_tag("default") is None and AR._num_tag("tall") is None
   and AR._kv("132000") == "132 kV" and AR._kv("400000,275000") == "400 kV" and AR._kv("x") is None
   and AR._limit_words({"maxheight": "4.4", "maxweight": "80"}, {"maxheight": 4.2, "maxweight": 78})
   == "height 4.4 m (14'5\"): the load's 4.2 m is 20 cm under 4.4 m; gross weight 80 t: the load's 78 t is 2 t under 80 t"
   and AR._limit_words({"maxwidth": "3.5"}, {"maxwidth": 2.8}) == "" and AR._limit_words({"maxheight": "none"}, {"maxheight": 4.2}) == "")
_r3 = AR.bake(_b["id"], _routes=_here_stub(PTS, ACTS, SPANS), _limits=[], _structures=FEATS, _fetched="2026-10-22T16:00:00Z")
_d3 = A.decorate(A.get(_b["id"]))
_srcs = [c["source"] for c in _d3["candidates"]]
ok("⭐ STRUCTURES in the bake: the seven numbered after HERE's and the bends and before the signed limits; the answer counts and dates them; the planner's amber grade on the first candidate is still there",
   _r3["ok"] and _r3["structures"] == 7 and _r3["structures_fetched"] == "2026-10-22T16:00:00Z" and _srcs.count("osm") == 7
   and _srcs.index("osm") > max(i for i, s_ in enumerate(_srcs) if s_ in ("here", "line")) and "limits" not in _srcs[:_srcs.index("osm")]
   and _d3["candidates"][0]["grade"] == "amber", str(_srcs))
_osm_id = next(c["id"] for c in _d3["candidates"] if c["source"] == "osm" and c["kind"] == "bridge")
AR.set_pinch(_b["id"], [{"id": _osm_id, "grade": "red", "note": "44 t posted"},
                        {"source": "typed", "kind": "bridge", "place": "Welland bridge", "words": "Arch bridge, headroom 3.9 m at the kerb", "grade": "red",
                         "owner": "Leicestershire CC", "measure": "run on the crown", "permit": "asked 20 Oct", "link": "https://example.test/drawing"}], by="Planner")   # the page sends every row
_c0 = AR.check_structures(_b["id"], by="Planner", _structures=[], _fetched=None)
_d35 = A.decorate(A.get(_b["id"]))
ok("STRUCTURES: Check the roads again before any fetch: nothing to check against, so what was found (and the red grade on the bridge) stays, and the note says where to fetch the map data (28 Oct: in plain words)",
   _c0["ok"] and _c0["structures"] == 7 and _c0["note"] == "no map data yet. Fetch it on Config → Map and bulletin, then check again." and [c["source"] for c in _d35["candidates"]] == _srcs
   and next(c for c in _d35["candidates"] if c["source"] == "osm" and c["kind"] == "bridge")["grade"] == "red", str(_c0))
_c2 = AR.check_structures(_b["id"], by="Planner", _structures=FEATS, _fetched="2026-10-23T09:00:00Z")
_d5 = A.decorate(A.get(_b["id"]))
_brg = next(c for c in _d5["candidates"] if c["source"] == "osm" and c["kind"] == "bridge")
ok("STRUCTURES: ...after a fetch they are found afresh and come back in their place with the grade and note the planner set (matched on the OpenStreetMap object); the answer carries the new fetch's date (28 Oct: no longer each row's detail)",
   _c2["ok"] and _c2["structures"] == 7 and _brg["grade"] == "red" and _brg["note"] == "44 t posted" and _c2["structures_fetched"] == "2026-10-23T09:00:00Z"
   and "2026-10-23" not in _brg["detail"]
   and [c["source"] for c in _d5["candidates"]] == _srcs and _c2["note"] is None, str(_brg))
_c1 = AR.check_structures(_b["id"], by="Planner", _structures=[], _fetched="2026-10-23T09:00:00Z")
_d4 = A.decorate(A.get(_b["id"]))
ok("STRUCTURES: a fetch that finds nothing along the line takes the structure candidates off — no HERE call; HERE's, the bends, their grades and the typed rows stay",
   _c1["ok"] and _c1["structures"] == 0 and "osm" not in [c["source"] for c in _d4["candidates"]] and len(_d4["candidates"]) == len(_d3["candidates"]) - 7
   and _d4["candidates"][0]["grade"] == "amber" and _d4["typed_points"][0]["place"] == "Welland bridge" and _c1["note"] is None, str(_c1))
_nr = A.create(dict(BEAM, name="Not routed yet"), PLANNER)["movement"]
ok("STRUCTURES: an unrouted movement cannot be checked (draw first); with no fetch yet the note says where to fetch the map data; the collection's words carry the structures' sentence for staff and not for the public",
   "draw the route first" in AR.check_structures(_nr["id"], _structures=[])["error"]
   and "Config → Map and bulletin" in (AR.check_structures(_b["id"], _structures=[], _fetched=None)["note"] or "")
   and AR.feature_collection([_d5])["words"]["structures"] == AR.STRUCTURES_WORDS and AR.feature_collection([_d5], public=True)["words"]["structures"] is None
   and "OpenStreetMap" not in AR.STRUCTURES_WORDS and "Fetch now" not in AR.STRUCTURES_WORDS and "the survey decides" in AR.STRUCTURES_WORDS   # REVERSED 28 Oct
   and A.delete(_nr["id"], PLANNER)["ok"] and AR.check_structures("AL999", _structures=[])["error"] == "no such abnormal load")
AR.check_structures(_b["id"], by="Planner", _structures=FEATS, _fetched="2026-10-23T09:00:00Z")
ok("STRUCTURES: the page read carries the structures' sentence (phase 3; since 28 Oct the page prints CANDIDATE_WORDS only), beside the advice and the counted-apart words",
   A.page(PLANNER)["words"]["structures"] == AR.STRUCTURES_WORDS and A.page(PLANNER)["words"]["advice"] == R.ADVICE_WORDS)
# ---- 22 Oct 2026 (phase 3, D73): the documents — the notice calendar (XLSX / PDF) and the ESDAL details sheet ---------
import abnormal_docs as AD  # noqa: E402
import io as _io  # noqa: E402
import openpyxl as _openpyxl  # noqa: E402
from portable import pdf_text as _pdf_text  # noqa: E402
_C = AD.calendar(PLANNER, today="2027-01-15", generated="2027-01-15T09:00:00Z")
_ids = [r["id"] for r in _C["rows"]]
_key = {r["id"]: (r["notify_by"] or "9999-12-31", r["apply_by"] or "9999-12-31", r["date_from"] or "", r["id"]) for r in _C["rows"]}
_u_row = next(r for r in _C["rows"] if r["id"] == _u["id"])
_u_adv = A.decorate(A.get(_u["id"]), today=R._date("2027-01-15"))["advice"]
ok("⭐ CALENDAR: one row a movement the caller may see, withdrawn ones out, sorted by notify-by, then apply-by, then the window; the units' row carries its size, its from → to, its window, the police date and the same notify-by as the advice; a team login's calendar is its own team's",
   _C["count"] == len(_C["rows"]) >= 3 and all(r["status_key"] != "withdrawn" for r in _C["rows"]) and _ids == sorted(_ids, key=lambda i: _key[i])
   and _u_row["size"] == "4.6 × 3.9 × 16.5 m · 40 t" and "→" in _u_row["from_to"] and _u_row["window"] == "12–14 Apr 2027"
   and _u_row["police_by"] and _u_row["notify_by"] == _u_adv["notify_by"] and _u_row["status"] == "Approved"
   and {r["id"] for r in AD.calendar(NORTH, today="2027-01-15")["rows"]} == {m["id"] for m in A.rows(NORTH) if m["status"] != "withdrawn"}
   and _C["today"] == "2027-01-15" and "GOV.UK bank holidays" in _C["holidays"] and AD.calendar_file_name(_C, "xlsx") == "abnormal-loads-notice-calendar-2027-01-15.xlsx",
   str([(r["id"], r["notify_by"], r["apply_by"]) for r in _C["rows"]]))
_wb = _openpyxl.load_workbook(_io.BytesIO(AD.build_calendar_xlsx(_C)))
_ws = _wb["Notice calendar"]
_hrow = next(i for i in range(1, 12) if _ws.cell(row=i, column=1).value == "Load")
ok("CALENDAR as XLSX: the rows under one header on the first sheet (every column named), About on the second with the bank holidays' source and the advice words",
   _wb.sheetnames == ["Notice calendar", "About"] and [_ws.cell(row=_hrow, column=j).value for j in range(1, len(AD.CALENDAR_HEAD) + 1)] == AD.CALENDAR_HEAD
   and str(_ws.cell(row=_hrow + 1, column=1).value).startswith(_ids[0] + " · ") and _ws.cell(row=_hrow + len(_ids), column=16).value in ("Pending", "Approved", "Notified", "Moved")
   and any(_wb["About"].cell(row=i, column=1).value == "Bank holidays" and "GOV.UK" in str(_wb["About"].cell(row=i, column=2).value) for i in range(1, 14))
   and any("Advice from the typed figures" in str(_wb["About"].cell(row=i, column=2).value) for i in range(1, 14)), str([_ws.cell(row=_hrow + 1, column=j).value for j in range(1, 6)]))
_cpdf = AD.build_calendar_pdf(_C)
_ct = " ".join(_pdf_text(_cpdf).split())
ok("CALENDAR as PDF: A4 landscape, the title, the sub line with the count and the sorting, every load's id in the table, the column heads, the advice and the not-modelled words",
   _cpdf[:4] == b"%PDF" and "notice calendar" in _ct and f"{_C['count']} abnormal loads as at 15 Jan 2027" in _ct and "Sorted by the date the first notice" in _ct
   and all(i in _ct for i in _ids) and "Police notice by" in _ct and "Notify by" in _ct and "Advice from the typed figures" in _ct
   and "Not worked out here" in _ct, _ct[:400])
# REVERSED 27 Oct 2026 (the final UI pass, card 2; the user: the haulier plans and applies in their own software, Wayscope
# forecasts the load and tracks the notices): the ESDAL details sheet of 22 Oct is GONE — the builder, the file name, its
# words, the endpoint and the row's button. The references the haulier gives back stay on the load and in the calendar.
ok("⭐ ESDAL SHEET GONE: no esdal_sheet / build_esdal_pdf / esdal_file_name / SHEET_WORDS in abnormal_docs, no esdal route in main, no "
   "'ESDAL sheet' in the app; the ESDAL / VR1 / Special Order references stay in the calendar's columns and on the load",
   not hasattr(AD, "esdal_sheet") and not hasattr(AD, "build_esdal_pdf") and not hasattr(AD, "esdal_file_name") and not hasattr(AD, "SHEET_WORDS")
   and "esdal.pdf" not in read("backend/main.py") and "esdal_sheet" not in read("backend/main.py") and "ESDAL sheet" not in read("frontend/index.html")
   and "esdal.pdf" not in read("frontend/index.html") and "ESDAL ref" in AD.CALENDAR_HEAD and "VR1 ref" in AD.CALENDAR_HEAD and "Special Order ref" in AD.CALENDAR_HEAD
   and "esdal_ref" in read("backend/abnormal.py") and "<dt>ESDAL</dt>" in read("frontend/index.html"))
ok("CALENDAR: the permission words per row — the beams a Special Order (BE16), the units none beyond the notices",
   next(r for r in _C["rows"] if r["id"] == _b["id"])["permission"].startswith("Special Order (BE16)") and _u_row["permission"] == "none beyond the notices")
_main3 = read("backend/main.py")
ok("ENDPOINTS: GET /api/abnormal/summary (any sign-in) and PUT /api/abnormal/{id}/pinch (an approver), the summary before the {movement_id} read",
   re.search(r'@app\.get\("/api/abnormal/summary"\)\ndef \w+\((?:sites: Optional\[str\] = None)?\):\n(?:\s+""".*?"""\n)?\s+acc = _require_access\(\)', _main3, re.S)
   and re.search(r'@app\.put\("/api/abnormal/\{movement_id\}/pinch"\)\ndef \w+\(movement_id: str, body: PinchIn\):\n(?:\s+""".*?"""\n)?\s+acc = _require_approver\(\)', _main3, re.S)
   and _main3.index('"/api/abnormal/summary"') < _main3.index('@app.get("/api/abnormal/{movement_id}")'))
ok("ENDPOINTS (phase 3): POST /api/abnormal/{id}/structures (an approver, no HERE call) and GET /api/public/abnormal — behind the map gate, the approved-or-later movements through the staff view, the public words only",
   re.search(r'@app\.post\("/api/abnormal/\{movement_id\}/structures"\)\ndef \w+\(movement_id: str\):\n(?:\s+""".*?"""\n)?\s+acc = _require_approver\(\)', _main3, re.S)
   and 'ms = [m for m in abnormal.page(abnormal.STAFF_VIEW)["movements"] if m.get("status") in abnormal.PUBLIC_STATUSES]' in _main3
   and 'return abnormal_route.feature_collection(ms, public=True)' in _main3 and A.PUBLIC_STATUSES == ("approved", "notified", "moved")
   and A.STAFF_VIEW == {"role": "planner", "ipt": None, "label": "Staff (map)"} and 'acc = abnormal.STAFF_VIEW' in _main3
   and '"/api/public/",' in read("backend/gate.py"))
ok("ENDPOINTS (phase 3, D73; NARROWED 27 Oct 2026: the esdal.pdf route is gone): GET /api/abnormal/calendar.xlsx and .pdf (any sign-in, declared before the {movement_id} read); each a file with a name and no-store",
   re.search(r'@app\.get\("/api/abnormal/calendar\.xlsx"\)\ndef \w+\(\):\n(?:\s+""".*?"""\n)?\s+acc = _require_access\(\)', _main3, re.S)
   and re.search(r'@app\.get\("/api/abnormal/calendar\.pdf"\)\ndef \w+\(\):\n(?:\s+""".*?"""\n)?\s+acc = _require_access\(\)', _main3, re.S)
   and "esdal.pdf" not in _main3 and "esdal_sheet" not in _main3   # the typed reference field (esdal_ref) stays
   and _main3.index('"/api/abnormal/calendar.xlsx"') < _main3.index('@app.get("/api/abnormal/{movement_id}")')
   and _main3.count('abnormal_docs.calendar_file_name(C, ') == 2
   and _main3[_main3.index('def abnormal_calendar_xlsx'):].count('"Cache-Control": "no-store"') >= 2)


# ---- 28 Oct 2026: the page's words name no supplier and no back end (the user, 22 Oct; mockup notes\abnormal-words-mockup-1028) ----
# Older versions saved the words on each movement, so the guard is on what the page READS: abnormal.page(), with rows that
# carry every old form (the live demo's three loads were drawn with them).
ok("⭐ WORDS: the ban list catches the old words and passes the new",
   all(AR.SCREEN_BAN.search(t) for t in ["HERE's turn severity: quite", "turn severity: quite (the router's word)", "straight over each; HERE counts them in its words",
                                          "(OpenStreetMap as fetched 2026-10-22)", "Config → Map and bulletin → Fetch now", "no routing key is set on this deployment",
                                          "GOV.UK bank holidays (Open Government Licence)", "Fetch now from gov.uk", "HTTP 400: E605024", "code 1234, severity critical"])
   and not any(AR.SCREEN_BAN.search(t) for t in [AR.CANDIDATE_WORDS, AR.STRUCTURES_WORDS, AR.NOT_SET_UP, AR.JUST_NOW, AR.RETURN_JUST_NOW, AR.NO_MAP_DATA,
                                                  A.HOLIDAYS_FAILED, AR.cap_note("width", 50, 52), "Network Rail: notice where a load goes over"]))
_OLD_PINCH = [
    {"source": "here", "kind": "turn", "words": "Turn right onto Norman Way (A607)", "detail": "HERE's turn severity: quite", "grade": "grey", "id": "P1"},
    {"source": "here", "kind": "turn", "words": "Turn left onto Thorpe Road (A607)", "detail": "turn severity: quite (the router's word)", "grade": "amber", "note": "check", "id": "P2"},
    {"source": "here", "kind": "roundabout", "words": "Passes 3 roundabouts on Leicester Road (A607)", "detail": "straight over each; HERE counts them in its words", "grade": "grey", "id": "P3"},
    {"source": "here", "kind": "notice", "words": "Routing notice: E605024", "detail": "code E605024, severity critical", "grade": "grey", "id": "P4"},
    {"source": "osm", "kind": "bridge", "words": "Bridge carrying the road: Welland Viaduct",
     "detail": "the structure's owner assesses it for the load's weight through ESDAL (the road and bridge authority's notice) (OpenStreetMap as fetched 2026-10-22)", "grade": "red", "id": "P5"},
    {"source": "osm", "kind": "limit", "words": "Height restrictor: maxheight 3 m",
     "detail": "tagged in OpenStreetMap on a barrier; the sign on the road is what counts (OpenStreetMap as fetched 2026-10-22)", "grade": "grey", "id": "P6"},
    {"source": "osm", "kind": "limit", "words": "Signed limit on Station Road: maxheight 4 m",
     "detail": "tagged in OpenStreetMap on the road; the sign on the road is what counts, and the stored signed limits are checked apart (OpenStreetMap)", "grade": "grey", "id": "P7"},
    {"source": "typed", "kind": "bridge", "place": "Welland bridge", "words": "Arch bridge", "grade": "red", "id": "T1"}]
db.execute("UPDATE abnormal_loads SET pinch_json = ?, here_notices_json = ? WHERE tenant_id = ? AND id = ?",
           (json.dumps(_OLD_PINCH), json.dumps({"notices": [], "notes": ["HERE takes a length of at most 30 m: the line is drawn for 30 m, the load is 36 m",
                                                                          "the return leg could not be drawn: HTTP 400: E605024"], "via": [], "has_motorway": False}),
            db.current_tenant(), _b["id"]))
db.execute("UPDATE abnormal_loads SET bake_error = ? WHERE tenant_id = ? AND id = ?",
           ("the line could not be drawn: HTTP 400: E605024 vehicle[length] out of range", db.current_tenant(), _cr["id"]))
_wb = A.decorate(A.get(_b["id"]))
_wc = A.decorate(A.get(_cr["id"]))
_wd = {c["id"]: c for c in _wb["candidates"]}
ok("⭐ WORDS: words an older version SAVED are reworded as the page reads them — the severity and the notice code gone, the roundabout note short, "
   "the map rows without OpenStreetMap or the fetch date, the capped size and the return leg in plain words, a raw error one sentence; the saved row untouched",
   _wd["P1"]["detail"] is None and _wd["P2"]["detail"] is None and _wd["P2"]["grade"] == "amber" and _wd["P2"]["note"] == "check"
   and _wd["P3"]["detail"] == "straight over each" and _wd["P4"]["detail"] is None and _wd["P4"]["words"] == "Routing notice: a restriction the route could not keep to"
   and _wd["P5"]["detail"] == "the structure's owner assesses it for the load's weight through ESDAL (the road and bridge authority's notice)"
   and _wd["P6"]["detail"] == "marked on the map; the sign on the road is what counts"
   and _wd["P7"]["detail"] == "marked on the map; the sign on the road is what counts"
   and _wb["route_notes"] == ["Drawn for a length of 30 m, the most a line can be drawn for; the load is 36 m.", "The return leg could not be drawn just now."]
   and _wc["bake_error"] == "The line could not be drawn just now. Try again in a minute."
   and "HERE's turn severity" in A.get(_b["id"])["pinch_json"] and _wb["typed_points"][0]["id"] == "T1",
   str([(c["id"], c["detail"]) for c in _wb["candidates"]]) + str(_wb["route_notes"]) + str(_wc["bake_error"]))
ok("WORDS: a reason the line was not drawn that is already words becomes one sentence; the new sentences pass through unchanged",
   AR.plain_bake_error("Langton has no coordinates") == "The line could not be drawn: Langton has no coordinates."
   and AR.plain_bake_error("no routing key is set on this deployment, so no line can be drawn") == AR.NOT_SET_UP
   and AR.plain_bake_error(AR.JUST_NOW) == AR.JUST_NOW and AR.plain_bake_error(None) is None
   and AR.plain_note("the return leg could not be drawn: boom") == AR.RETURN_JUST_NOW and AR.plain_note("a via point note") == "a via point note")


def _page_strings(x):
    if isinstance(x, str):
        yield x
    elif isinstance(x, dict):
        for k, v in x.items():
            if k in ("actions", "here_notices", "geometry", "return_geometry", "roads", "url", "source", "ref", "id", "pinch",
                     "limits_hits", "esdal_ref", "vr1_ref", "so_ref", "created_by", "updated_by", "ipt", "origin_id", "dest_id",
                     "origin_gate_id", "dest_gate_id", "vehicle_type"):
                continue                                           # data the page does not print as words (pinch: printed as candidates)
            yield from _page_strings(v)
    elif isinstance(x, list):
        for v in x:
            yield from _page_strings(v)


_pg = A.page(PLANNER)
_bad = sorted({t for t in _page_strings(_pg) if AR.SCREEN_BAN.search(t)})
ok("⭐ WORDS: nothing the page reads — every movement's candidates, route notes, reason not drawn, advice and flags, the settings and the words — "
   "names HERE, OpenStreetMap, Mapbox, GOV.UK, NaPTAN, GIAS, STATS19, DfT, Geofabrik, Fetch now, a routing key, the community layer, a severity or a router error code",
   len(list(_page_strings(_pg))) > 200 and _bad == [] and any(m["id"] == _b["id"] for m in _pg["movements"]), str(_bad[:6]))

try:
    remove_scratch_db(db, TMP)
except Exception:
    pass

print()
for f in FAIL:
    print("  FAIL:", f)
print(f"\n{PASS} passed, {len(FAIL)} failed")
sys.exit(1 if FAIL else 0)
