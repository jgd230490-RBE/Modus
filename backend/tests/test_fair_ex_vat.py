"""
T38 (L4 G6, 1 Dec 2026): the fair price's fuel part is worked from the diesel price WITHOUT VAT (John's yes to Q-F3).

What is asserted, with the database stubbed out (costing.settings, fuel.get_index, conversions.load_factors):
  * fuel.ex_vat_of takes the row's own VAT % (else the provider's default for an automatic row); a typed row with no
    VAT % and the EU bulletin (no VAT % given) give None, and the fair price then keeps the stored price;
  * costing.summary keeps `index_eur_per_l` (the published price, inc. VAT) and adds `fair_index_per_l` + `fair_index_ex_vat`;
    the BAF is worked from the published price, so its ratio to the locked base does not move;
  * fairprice.fair_index reads the ex-VAT price, and falls back to the stored price for a summary without it;
  * derived.costing_context hands the ex-VAT price to the fair price's summary, says so (`index_ex_vat`), and a trip
    priced through it costs what a trip at the ex-VAT price costs;
  * every fair-price caller goes through fairprice.fair_index (source), and the screens say "ex. VAT" / "inc. VAT".

WHAT THIS DOES NOT PROVE: no database, no HTTP; live's figures move at the merge (the list: notes, T38).
Run:  python backend/tests/test_fair_ex_vat.py
"""
import os
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
ROOT = os.path.dirname(BACKEND)
sys.path.insert(0, BACKEND)
_fp = types.ModuleType("flexpolyline")
_fp.decode = lambda s: []
_fp.encode = lambda pts: ""
sys.modules.setdefault("flexpolyline", _fp)

P = F = 0


def ok(label, cond):
    global P, F
    if cond:
        P += 1
    else:
        F += 1
        print("FAIL:", label)


import costing  # noqa: E402
import fairprice  # noqa: E402
import fuel  # noqa: E402

GB = {"country": "GB", "eur_per_l": 1.933, "vat_pct": 20.0, "source": "desnz_weekly_road_fuel_ulsd_pump",
      "bulletin_date": "2026-11-23", "provider": "desnz"}
SET = {"target": {"rate_eur_per_load": None, "rate_eur_per_t": None, "rate_eur_per_km": None},
       "fuel": {"country": "GB", "share_pct": 30.0, "baf_base_eur_per_l": 1.800, "baf_base_bulletin_date": "2026-10-05",
                "yard_eur_per_l": None}}
costing.settings = lambda use_cache=True: SET

# ---- 1. the ex-VAT price ---------------------------------------------------------------------------------------------
ex, vat = fuel.ex_vat_of(GB)
ok("⭐ ex_vat_of: £1.933 with 20 % VAT is £1.611 without it", ex == 1.611 and vat == 20.0)
ok("ex_vat_of: the GB provider's 20 % stands in when an automatic row carries no VAT %",
   fuel.ex_vat_of({**GB, "vat_pct": None})[0] == 1.611)
ok("ex_vat_of: a typed row with no VAT % gives no ex-VAT price (nothing invented)",
   fuel.ex_vat_of({**GB, "vat_pct": None, "source": fuel.SOURCE_MANUAL})[0] is None)
ok("ex_vat_of: the EU bulletin gives no VAT %, so no ex-VAT price",
   fuel.ex_vat_of({"country": "EE", "eur_per_l": 1.922, "vat_pct": None, "source": "eu_bulletin"})[0] is None)
ok("ex_vat_of: no price, no figure", fuel.ex_vat_of({"country": "GB", "eur_per_l": None, "vat_pct": 20})[0] is None)
ok("fuel.state still derives its ex-VAT figure through the same helper",
   "ex_vat, vat = ex_vat_of(row, country)" in open(os.path.join(BACKEND, "fuel.py"), encoding="utf-8").read())

# ---- 2. the costing summary ------------------------------------------------------------------------------------------
s = costing.summary(GB)
ok("⭐ summary: the published price stays the index (£1.933, inc. VAT)", s["index_eur_per_l"] == 1.933)
ok("⭐ summary: the fair price's price is £1.611, flagged ex-VAT", s["fair_index_per_l"] == 1.611 and s["fair_index_ex_vat"] is True)
ok("⭐ summary: the BAF is still worked from the published price (ratio to the locked base unchanged)",
   s["baf_pct"] == costing.baf_pct(1.933, SET["fuel"]) and s["baf_pct"] == round((1.933 / 1.800 - 1) * 0.30, 6))
s_eu = costing.summary({"country": "EE", "eur_per_l": 1.922, "vat_pct": None, "source": "eu_bulletin"})
ok("summary: with no VAT % the fair price keeps the stored price, not flagged",
   s_eu["fair_index_per_l"] == 1.922 and s_eu["fair_index_ex_vat"] is False)
s0 = costing.summary(None)
ok("summary: no index row, no fair price index", s0["fair_index_per_l"] is None and s0["fair_index_ex_vat"] is False)

# ---- 3. fair_index and the context -----------------------------------------------------------------------------------
ok("⭐ fair_index reads the ex-VAT price", fairprice.fair_index(s) == 1.611)
ok("fair_index falls back to the stored price for a summary without it",
   fairprice.fair_index({"index_eur_per_l": 1.933}) == 1.933 and fairprice.fair_index(None) is None)

import conversions  # noqa: E402
import derived  # noqa: E402
FACT = conversions.load_factors() if hasattr(conversions, "load_factors") else {}
P_FAIR = fairprice.params(FACT)
derived.fuel.get_index = lambda c: dict(GB)
conversions.load_factors = lambda *a, **k: FACT
ctx = derived.costing_context()
ok("⭐ costing_context: the fair summary prints the ex-VAT price and says so",
   ctx["fair"]["index_eur_per_l"] == 1.611 and ctx["fair"]["index_ex_vat"] is True)
ok("costing_context: the published index is untouched beside it", ctx["index_eur_per_l"] == 1.933)
CTX = {"baked": True, "distance_km": 20.0, "return_km": 20.0, "cycle_min": 90, "payload_t": 20.0, "vehicle_class": "artic"}
t_ex = fairprice.trip_cost(CTX, 9, fairprice.fair_index(ctx), ctx["fair_params"])
t_inc = fairprice.trip_cost(CTX, 9, 1.933, ctx["fair_params"])
if t_ex and t_inc:
    ok("⭐ a trip priced through the context costs less than at the inc-VAT price, by the fuel's VAT only",
       t_ex["fuel_eur"] < t_inc["fuel_eur"] and t_ex["time_eur"] == t_inc["time_eur"] and t_ex["running_eur"] == t_inc["running_eur"]
       and abs(t_inc["fuel_eur"] / t_ex["fuel_eur"] - 1.933 / 1.611) < 0.002)
else:
    ok("the seeded fair-price coefficients price a trip", False)

# ---- 4. every caller goes through fair_index; the screens say which price ---------------------------------------------
def _src(n):
    return open(os.path.join(BACKEND, n), encoding="utf-8").read()
for n in ("derived.py", "busy_savings.py", "route_record.py"):
    s_ = _src(n)
    ok(f"source: {n} prices a trip from fairprice.fair_index(cost), never the published index",
       "fairprice.fair_index(cost)" in s_ and 'cal_month, cost.get("index_eur_per_l")' not in s_ and 'cal, cost.get("index_eur_per_l")' not in s_)
ok("source: the cost preview returns the price its fair figures used", '"fair_index_per_l": fairprice.fair_index(cost)' in _src("costlines.py"))
html = open(os.path.join(ROOT, "frontend", "index.html"), encoding="utf-8").read()
ok("⭐ screen: Config's big diesel figure carries its VAT word", 'data-fuel-vat="inc">inc. VAT</span>' in html)
ok("screen: the fair price's working says ex. VAT (Costing summary, the cost preview, a Look-ahead row)",
   'summary.index_ex_vat ? " ex. VAT" : ""' in html and 'cost.fair_index_ex_vat ? " ex. VAT" : ""' in html
   and 'c.fair.index_ex_vat ? " ex. VAT" : ""' in html)

print(f"\n{P} passed, {F} failed")
sys.exit(1 if F else 0)
