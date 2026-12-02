"""
2 Dec 2026 (found in passing in L4 T38, branch claude/config-fair-saved-line): two faults.
  1. Config -> Costing . fuel's "In use now (saved)" line reads `summary.fair` from GET /api/costing, which never carried
     it, so the line never showed. The read now carries the fair price's summary: the saved coefficients and the price
     the fair price is worked from (without VAT where the VAT % is known, T38).
  2. The Dashboard's diesel figure is the published price, VAT included, and said nothing of it: it now says "inc. VAT"
     where the VAT % is known (the same rule as Config's big figure), and its "i" no longer says the fair cost uses it.

What is asserted: the real app (named smoke_*), GET /api/costing on a signed-in code, with the stored index stubbed to a GB
row (£1.933, 20 % VAT) and then to none; the page's source for the two screens.
NOT proved here: how it looks (pictures: notes/l4-group-g6-1130/built/T38-fairline/); Postgres.
Run:  .venv-smoke/Scripts/python backend/tests/smoke_config_fair_saved_line.py
"""
import os
import sys
import tempfile

os.environ["WAYSCOPE_WARM_CACHE"] = "0"
os.environ.setdefault("DATABASE_PATH", os.path.join(tempfile.mkdtemp(), "fairline.db"))
os.environ.setdefault("PLANNER_CODE", "fairline-planner")
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.dirname(HERE))
import main  # noqa: E402
import fairprice  # noqa: E402
import conversions  # noqa: E402

PASS = 0
FAIL = []


def ok(label, cond, extra=""):
    global PASS
    if cond:
        PASS += 1
    else:
        FAIL.append(label)
        print("  FAIL:", label, extra)


GB = {"country": "GB", "eur_per_l": 1.933, "vat_pct": 20.0, "source": "desnz_weekly_road_fuel_ulsd_pump",
      "bulletin_date": "2026-11-23", "provider": "desnz"}
_real_get = main.fuel.get_index
main.fuel.get_index = lambda c=None: dict(GB)

# ---- 1. the read carries the fair price's summary --------------------------------------------------------------------
main._require_access = lambda *a, **k: None          # any signed-in code may read it; the sign-in itself is not this test
pay = main.get_costing()
fair = (pay.get("summary") or {}).get("fair")
ok("⭐ 1: GET /api/costing's summary carries `fair` (Config's saved line reads it; it never came)", isinstance(fair, dict), str(pay.get("summary"))[:300])
fair = fair or {}
p = fairprice.params(conversions.load_factors())
ok("⭐ 1: the saved line's figures are the coefficients in force", fair.get("driver_eur_per_h") == p.get("driver_eur_per_h")
   and fair.get("vehicle_standing_eur_per_h") == p.get("vehicle_standing_eur_per_h") and fair.get("margin_pct") == p.get("margin_pct"),
   str(fair)[:300])
ok("⭐ 1: its price is the one the fair price is worked from: £1.611, without VAT, and it says so",
   fair.get("index_eur_per_l") == 1.611 and fair.get("index_ex_vat") is True, str(fair)[:200])
ok("1: the published index beside it is untouched (£1.933, the BAF's price)", pay["summary"].get("index_eur_per_l") == 1.933)
ok("1: the read is the same for the writes that return it (one builder)", main._costing_payload()["summary"].get("fair") == fair)

# no VAT % (a typed price): the stored price, not flagged
main.fuel.get_index = lambda c=None: {**GB, "vat_pct": None, "source": "manual"}
f2 = main.get_costing()["summary"]["fair"]
ok("1: a typed price with no VAT %: the saved line shows the price as stored, with no ex-VAT word",
   f2.get("index_eur_per_l") == 1.933 and f2.get("index_ex_vat") is False, str(f2)[:200])
main.fuel.get_index = lambda c=None: None
f3 = main.get_costing()["summary"]["fair"]
ok("1: no price at all: the line's index is empty (the page says no fair price)", f3.get("index_eur_per_l") is None)
main.fuel.get_index = _real_get

# ---- 2. the screens --------------------------------------------------------------------------------------------------
html = open(os.path.join(ROOT, "frontend", "index.html"), encoding="utf-8").read()
ok("1: Config still renders the line from summary.fair (the section is handed data.summary.fair)",
   "summary={data && data.summary && data.summary.fair}" in html and "In use now (saved):" in html)
_i = html.index("In use now (saved):")
_line = html[_i:html.index("</p>", _i)]
ok("1: the saved line keeps to R1 (G6, 2 Dec: the four costs and the diesel price; the consumption figures sit in the boxes above)",
   "per t · rigid" not in _line and "L/100" not in _line and " · diesel {summary.index_eur_per_l == null" in _line, _line[:200])
ok("⭐ 2: the Dashboard's diesel figure says inc. VAT where the VAT is known",
   '{cost.fair_index_ex_vat ? <span data-dash-vat="inc"> inc. VAT</span> : null}' in html)
ok("⭐ 2: the Dashboard's diesel \"i\" no longer says the fair cost uses that price",
   "The diesel price the fair cost uses:" not in html and "The fair cost takes the VAT off where it is known." in html)

print(f"\nsmoke_config_fair_saved_line: {PASS} passed, {len(FAIL)} failed")
sys.exit(1 if FAIL else 0)
