"""
test_l4_abnormal_faults.py: 1 Dec 2026, branch claude/l4-submit-forecasts-abnormal (the first L4, group G6, task T39).
The server's half of two Abnormal loads faults; the page's half is ui_fix_l4_submit_forecasts_abnormal.js.

  1. One height limit was printed three ways on an open load: the found row "maxheight 3.96 m: the load's height 3.9 m is
     within 0.3 m of it" (the raw tag; the exact conversion of 13'0"; the near-threshold as if it were the gap), the list
     "Height limit 4.0 m (13'0") · Melton Road: the load's 3.9 m is within it". Now ONE reading of a height or width tag
     (limits.parse_length / signed_metric) for both modules, the sign as headline() prints it, and the gap said one way
     in the row, the list and the limits' own rows: "6 cm under 13'0"". John's choice under the one-hour rule (1 Dec
     2026): the gap is measured from 13'0" exactly (3.96 m), the stricter, for an abnormal load; a LORRY's check keeps the
     signed metric (13 Oct 2026). Rows saved in the older words are reworded as the page reads them.
  2. The rules block printed ISO dates ("receive by 2027-03-03") beside the row's "3 Mar 2027", and the calendar's
     words in a bracket round their own "(… art 3(3))", so the line ended "(3)))."

What this does NOT prove: the page (the JS harness), Postgres, live's stored rows (a "Check the roads again" re-stores
them; until then they are reworded on read, a guess of feet and inches for an old exact conversion, see
abnormal_route._old_limit_part).

Run (PowerShell):  $env:PYTHONUTF8 = "1"; .venv-tests\\Scripts\\python backend/tests/test_l4_abnormal_faults.py
"""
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

_fp = types.ModuleType("flexpolyline")
_fp.decode = lambda s: []
_fp.encode = lambda pts: ""
sys.modules.setdefault("flexpolyline", _fp)

TMP = tempfile.mkdtemp(prefix="rbe_l4abn_")
from portable import remove_scratch_db   # noqa: E402
os.environ.pop("DATABASE_URL", None)
import db  # noqa: E402
db._SQLITE_PATH = os.path.join(TMP, "scratch.db")
import limits as L  # noqa: E402
import abnormal_route as AR  # noqa: E402
import abnormal_rules as R  # noqa: E402
import abnormal as A  # noqa: E402

PASS, FAIL = 0, []


def ok(label, cond, detail=""):
    global PASS
    if cond:
        PASS += 1
    else:
        FAIL.append(f"{label} {detail}".strip())


FT = "13'0\""
RAW_TAG = re.compile(r"\bmax(height|width|weight|axleload|length)\b")

# =========================================================================== #
#  1. One height limit, one reading, one gap                                    #
# =========================================================================== #
ok("🔴 the gap from a 13'0\" sign is measured from 13'0\" exactly (3.96 m): a 3.9 m load is 6 cm under it",
   L.gap_words("height", 3.9, 4.0, FT) == "6 cm under 13'0\"", L.gap_words("height", 3.9, 4.0, FT))
ok("...over, exactly at, a metric sign, a weight, a gap of a metre or more",
   L.gap_words("height", 4.2, 4.0, FT) == "24 cm over 13'0\"" and L.gap_words("height", 3.96, 4.0, FT) == "exactly at 13'0\""
   and L.gap_words("height", 4.2, 4.4) == "20 cm under 4.4 m" and L.gap_words("weight", 78, 80) == "2 t under 80 t"
   and L.gap_words("height", 4.2, 3.0) == "1.2 m over 3.0 m" and L.gap_words(None, 36, 38, unit="m") == "2 m under 38 m",
   str([L.gap_words("height", 4.2, 3.0), L.gap_words(None, 36, 38, unit="m")]))
ok("🔴 an abnormal load's verdict follows the same figure: 3.98 m under a 13'0\" sign is OVER it (3.96 m), not within 4.0 m",
   L.assess_dims({"kind": "height", "value": 4.0, "signed": FT}, {"height_m": 3.98})["verdict"] == "exceeds"
   and L.assess_dims({"kind": "height", "value": 4.0, "signed": FT}, {"height_m": 3.96})["verdict"] == "at_limit"
   and L.assess_dims({"kind": "height", "value": 4.0, "signed": FT}, {"height_m": 3.9})["margin"] == 0.06)
ok("...a metric sign and a weight are judged as before",
   L.assess_dims({"kind": "height", "value": 4.0, "signed": None}, {"height_m": 3.98})["verdict"] == "within"
   and L.assess_dims({"kind": "height", "value": 4.0, "signed": "4.0 m"}, {"height_m": 4.0})["verdict"] == "at_limit"
   and L.assess_dims({"kind": "weight", "value": 7.5}, {"mass_t": 72})["verdict"] == "exceeds")
ok("a LORRY's limit keeps the signed metric (13 Oct 2026): a stored 13'0\" row is still 4.0 m and its headline unchanged",
   L.signed_metric(FT) == 4.0 and L.headline({"kind": "height", "value": 4.0, "signed": FT, "name": "Melton Road"}) == "Height limit 4.0 m (13'0\") · Melton Road"
   and L.sign_text("height", 4.0, FT) == "4.0 m (13'0\")" and L.sign_text("weight", 7.5) == "7.5 t")

_row = AR._limit_words({"maxheight": FT}, {"maxheight": 3.9})
ok("🔴 the found row prints the sign as the list does and states the gap, no raw tag: "
   "'height 4.0 m (13'0\"): the load's 3.9 m is 6 cm under 13'0\"'",
   _row == "height 4.0 m (13'0\"): the load's 3.9 m is 6 cm under 13'0\"" and not RAW_TAG.search(_row), _row)
ok("...the near-threshold still decides which limits are listed (0.3 m), but is never printed as the gap",
   AR._limit_words({"maxheight": FT}, {"maxheight": 3.5}) == "" and "within 0.3" not in _row and "of it" not in _row)
ok("...feet and inches read one way in both modules ('14 ft 6 in' is 4.42 m, not 14 ft)",
   AR._limit_words({"maxheight": "14 ft 6 in"}, {"maxheight": 4.3}) == "height 4.4 m (14 ft 6 in): the load's 4.3 m is 12 cm under 14 ft 6 in",
   AR._limit_words({"maxheight": "14 ft 6 in"}, {"maxheight": 4.3}))

# the list: a hit from check_line, and an older stored hit read again
_old_hit = {"kind": "height", "limit": 4.0, "unit": "m", "signed": FT, "headline": "Height limit 4.0 m (13'0\") · Melton Road",
            "verdict": "within", "vehicle_value": 3.9, "margin": 0.1, "note": None}
_h = L.load_gap(_old_hit)
ok("🔴 a hit stored before today is read again: its gap in words and its margin from 13'0\"; the saved row untouched",
   _h["gap"] == "6 cm under 13'0\"" and _h["margin"] == 0.06 and _h["verdict"] == "within" and "gap" not in _old_hit and _old_hit["margin"] == 0.1)
_h2 = L.load_gap(dict(_old_hit, vehicle_value=4.0, verdict="at_limit", margin=0.0,
                      note="exactly at the signed limit: legal, but check the load's real figure and the sign"))
ok("...a 4.0 m load once 'exactly at' a 13'0\" sign is now over it, flagged, and the 'exactly at' note goes",
   _h2["verdict"] == "exceeds" and _h2["gap"] == "4 cm over 13'0\"" and not _h2.get("note"), str(_h2))
_line = [[-0.875, 52.50], [-0.872, 52.50]]
_lim = [{"source": "osm", "ext_id": "w170", "kind": "height", "value": 4.0, "unit": "m", "signed": FT, "name": "Melton Road", "ref": None,
         "exceptions": None, "geom_type": "LineString", "geometry": _line, "length_m": 204.0, "anchor_lon": -0.8735, "anchor_lat": 52.5}]
_hits = L.check_line(_line, {"height_m": 3.9}, _limits=_lim)
ok("🔴 check_line's hit carries the same gap words as the found row",
   len(_hits) == 1 and _hits[0]["gap"] == "6 cm under 13'0\"" and _row.endswith(_hits[0]["gap"]), str(_hits)[:300])
_lc = AR.limit_candidates([dict(_old_hit, verdict="exceeds", vehicle_value=4.2, gap=None)])
ok("the limits' own pinch rows say the gap the same way ('is 24 cm over 13'0\"', not 'is over it')",
   _lc and _lc[0]["words"] == "Height limit 4.0 m (13'0\") · Melton Road: the load's 4.2 m is 24 cm over 13'0\"", str(_lc))

# rows SAVED in the older words, reworded as the page reads them
_old_row = {"source": "osm", "kind": "limit", "words": "Signed limit on Melton Road: maxheight 3.96 m: the load's height 3.9 m is within 0.3 m of it"}
_new = AR.plain_candidate(_old_row)
ok("🔴 an older saved row reads in today's words: the sign as it reads, the gap, no 'maxheight'; the saved row untouched",
   _new["words"] == "Signed limit on Melton Road: " + _row and "maxheight" in _old_row["words"], _new["words"])
_old_lim = {"source": "limits", "kind": "limit", "words": "Height limit 4.0 m (13'0\") · Melton Road: the load's 4.2 m is over it"}
ok("...and an older limits row: 'is 24 cm over 13'0\"'",
   AR.plain_candidate(_old_lim)["words"] == "Height limit 4.0 m (13'0\") · Melton Road: the load's 4.2 m is 24 cm over 13'0\"",
   AR.plain_candidate(_old_lim)["words"])
ok("...a bare older tag and a bridge's detail too; a metric figure that is no whole inch is not taken for feet and inches",
   AR.plain_candidate({"kind": "limit", "words": "Height restrictor: maxheight 3 m"})["words"] == "Height restrictor: height 3.0 m (9'10\")"
   and AR.plain_candidate({"kind": "bridge", "words": "B", "detail": "x; signed maxweight 44 t: the load's gross weight 78 t is over it"})["detail"]
   == "x; signed gross weight 44 t: the load's 78 t is 34 t over 44 t"
   and AR.plain_candidate({"kind": "limit", "words": "Signed limit: maxheight 4.6 m: the load's height 4.5 m is within 0.3 m of it"})["words"]
   == "Signed limit: height 4.6 m (15'1\"): the load's 4.5 m is 10 cm under 4.6 m",
   AR.plain_candidate({"kind": "limit", "words": "Signed limit: maxheight 4.6 m: the load's height 4.5 m is within 0.3 m of it"})["words"])
_all = [_row, _new["words"], _hits[0]["gap"], _lc[0]["words"], AR.plain_candidate(_old_lim)["words"]]
ok("no new word is banned on a screen (abnormal_route.SCREEN_BAN) and none prints a raw tag",
   not any(AR.SCREEN_BAN.search(t) for t in _all) and not any(RAW_TAG.search(t) for t in _all))
src = open(os.path.join(BACKEND, "abnormal.py"), encoding="utf-8").read()
ok("the page's read passes every stored hit through limits.load_gap before the flags count them",
   src.index("load_gap(h)") < src.index('d["limit_exceeds"] = [h for h in'))

# =========================================================================== #
#  2. The rules block's dates                                                   #
# =========================================================================== #
FEED = A.seed_feed()
_a = R.advice({"width_m": 3.5, "height_m": 4.0, "length_m": 16.5, "gross_t": 90.0, "max_axle_t": 11.0, "axle_count": 6, "indivisible": True},
              date_from="2027-03-15", holidays_feed=FEED)
_lines = " | ".join(_a["lines"])
ok("🔴 the rules block's dates read as the row's ('receive by 8 Mar 2027'), never ISO",
   re.search(r"receive by \d{1,2} [A-Z][a-z]{2} 20\d\d", _lines) is not None and not re.search(r"20\d\d-\d\d-\d\d", _lines), _lines[:400])
_nb = [l for l in _a["lines"] if l.startswith("Notify by")]
ok("🔴 'Notify by' takes the same form, and the calendar's words follow a comma: no '(3)))'",
   len(_nb) == 1 and re.match(r"^Notify by \d{1,2} [A-Z][a-z]{2} 20\d\d, counted in STGO clear working days", _nb[0])
   and "(3)))" not in _nb[0] and _nb[0].endswith("(STGO 2003 art 3(3)).") and _nb[0].count("(") == _nb[0].count(")"), str(_nb))
ok("...the dates the page and the files read stay ISO (notify_by, police_by, apply_by)",
   re.match(r"^20\d\d-\d\d-\d\d$", _a["notify_by"] or "") and re.match(r"^20\d\d-\d\d-\d\d$", _a["notices"]["police_by"] or ""))
ok("R.day_words is the page's form: 3 Mar 2027", R.day_words(__import__("datetime").date(2027, 3, 3)) == "3 Mar 2027")

try:
    remove_scratch_db(db, TMP)
except Exception:
    pass

print()
for f in FAIL:
    print("  FAIL:", f)
print(f"\n{PASS} passed, {len(FAIL)} failed")
sys.exit(1 if FAIL else 0)
