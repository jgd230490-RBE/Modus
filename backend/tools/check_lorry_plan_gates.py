"""
check_lorry_plan_gates.py — the Lorry plan made round the gate hours (2 Dec 2026, T23 · 3, plan C) read on a COPY of a
deployment's database, its figures checked against the ones John saw on the mockup (notes/lorry-plan-gate-hours-mockup-1128).

The mockup's figures came from a local copy of live's 24 Nov 2026 data (the Wolds Link demo, week of Mon 23 Nov, read
as on Thu 26 Nov). That copy holds the routed lines and the gates the rule reads; the demo package in git carries no
routed line, so CI cannot reproduce these figures (test_lorry_plan §10 pins the rule on made-up trips instead). This
script is run by hand, from the smoke interpreter, on such a copy:

    .venv-smoke\\Scripts\\python backend/tools/check_lorry_plan_gates.py <copy of the database> [--as-of 2026-11-26]

It reads only (a planner's access, no write), prints the figures beside the mockup's, and exits 1 on any difference.
"""
import argparse
import datetime
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)

#: the mockup's figures (card 1, plan C), on the 24 Nov copy
EXPECTED = {"week": 103, "week_before": 94, "busiest": 21, "shut": 0, "no_deliveries": 0, "wait": "13 h 11",
            "lorries_waiting": 15, "first_leave": "06:28", "last_back": "17:23", "compressed": 90}


def figures(data):
    import gate_time as gt
    ch = data["chained"]
    shut = nod = wait = lw = 0
    starts, ends = [], []
    for blks in ch["days"].values():
        for b in blks:
            for r in b["lorries"]:
                starts.append(r["start"])
                ends.append(r["end"])
                wait += r.get("wait_minutes", 0)
                lw += 1 if r.get("wait_minutes", 0) > 0 else 0
                for x in r["blocks"]:
                    if x["kind"] == "trip":
                        shut += x.get("gate_word") == gt.SHUT
                        nod += x.get("gate_word") == gt.NO_DELIVERIES
    return {"week": ch["week"], "busiest": max(ch["by_day"].values() or [0]), "shut": shut, "no_deliveries": nod,
            "wait": f"{wait // 60} h {wait % 60:02d}", "lorries_waiting": lw, "first_leave": min(starts or [""]),
            "last_back": max(ends or [""]), "compressed": data["compressed"]["week"]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("db")
    ap.add_argument("--as-of", default="2026-11-26")
    ap.add_argument("--tenant", default="wolds-link-demo")
    a = ap.parse_args()
    a.db = os.path.abspath(a.db)                   # before the chdir below
    sys.path.insert(0, BACKEND)
    sys.path.insert(1, os.path.join(BACKEND, "tests"))
    os.chdir(BACKEND)
    os.environ.setdefault("TENANT_ID", a.tenant)
    os.environ["ALLOW_DEMO_CODES"] = "1"
    os.environ["WAYSCOPE_WARM_CACHE"] = "0"
    os.environ.pop("DATABASE_URL", None)
    import db
    db._SQLITE_PATH = a.db
    import portable
    portable.pin_today(datetime.date.fromisoformat(a.as_of))
    import access
    access.set_current("planner123")
    acc = access.current()
    import lookahead
    import lorry_plan as lp
    pg = dict(lookahead.page(bucket="commit", route_id=None, acc=acc, with_restrictions=False), bucket="commit")
    got = figures(lp.plan(pg, acc=acc))
    bad = 0
    for k, want in EXPECTED.items():
        if k == "week_before":
            continue
        mark = "ok " if got.get(k) == want else "DIFF"
        bad += got.get(k) != want
        print(f"{mark} {k:16} built {got.get(k)!s:10} mockup {want}")
    print(json.dumps({"passed": len(EXPECTED) - 1 - bad, "failed": bad}))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
