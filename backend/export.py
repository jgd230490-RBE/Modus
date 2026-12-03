"""
Look-ahead v2, slice 4 (2026-09-09) — the commit-week export. Browser download, no
email, no upload.

Both builders take the page dict from lookahead.page() and return bytes. They read the
same numbers the screen shows; nothing is recomputed here.

    build_xlsx(page)   sheet 1  day × line (the export mock's columns + € where set)
                       sheet 2  stock at week end
                       sheet 3  clashes
    build_pdf(page)    LANDSCAPE, as many pages as it takes (10 Sep, the human): the
                       week's routes on a map, then ONE ROW PER LINE with Mon…Fri as
                       five separate columns (no collapse rule any more), origin and
                       destination with their coordinates, a week total, flags (not a
                       stop) and the honest-gap footer lines. Header row repeats on
                       every page. Payloads are planning figures; km from HERE unless
                       marked ‡.

2026-09-10, on the human's feedback: **Mon–Fri only** (weekend rows are dropped from
both files — the days still exist at 0 in the database), **no stockpile section** (the
sheet is for the supplier; stock belongs on a look-ahead dashboard, not built), and a
**route map** on the PDF in the stock section's place. The map is Mapbox's Static
Images API when MAPBOX_TOKEN is set and the fetch succeeds (never tested from the
sandbox, which is offline), otherwise a schematic drawn from the baked geometry —
the PDF says which it is. Road-restriction flags come from the STORED per-route check, so the
export is as fast as the page.

openpyxl and reportlab are runtime dependencies of these two functions ONLY — added to
requirements.txt; the app boots without them and the export endpoints say so if they
are missing.
"""
import datetime
import io
import threading
import json
import os
import urllib.parse
import urllib.request

import conversions
import db

MISSING = {}
try:
    import openpyxl
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    from openpyxl.utils import get_column_letter
except Exception as e:                                   # pragma: no cover
    openpyxl = None
    MISSING["xlsx"] = str(e)
try:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas as rl_canvas
    from reportlab.platypus import (BaseDocTemplate, Flowable, Frame, KeepTogether, LongTable,
                                    PageTemplate, Paragraph, Spacer, TableStyle)
except Exception as e:                                   # pragma: no cover
    rl_canvas = None
    MISSING["pdf"] = str(e)

import basemap
import config
import gate_hours

# Wayscope theme (29 Sep): ink #1F2024 for headings, the accent red for over/short, grey for notes.
NAVY = "1F2024"
NAVY_RGB = (0x1F / 255, 0x20 / 255, 0x24 / 255)
import route_line_styles as _RLS     # 27 Nov 2026 (claude/route-line-spec): every route line's colour and width
_WEEK = _RLS.spec("week_route", "week_sheet")


def _week_path_head():
    """The week sheet's path overlay for the supplier's picture: width, ink and opacity from the table
    ("path-3+1F2024-0.9(")."""
    return f"path-{_WEEK['width']}+{_WEEK['color'].lstrip('#')}-{_WEEK['opacity']}("


RED_RGB = (0xDC / 255, 0x26 / 255, 0x26 / 255)
BLUE_RGB = (0x25 / 255, 0x63 / 255, 0xEB / 255)
GREY = (0x64 / 255, 0x74 / 255, 0x8B / 255)
# 13 Oct 2026 (D45, Option A): the demo notice as the app's demo bar: light grey band, red text, a red rule and a
# red DEMO tag with white text (5.91:1 and 6.47:1). The same on every PDF and in the XLSX.
DEMO_BG_RGB = (0xF1 / 255, 0xF5 / 255, 0xF9 / 255)
DEMO_FG_RGB = (0xB9 / 255, 0x1C / 255, 0x1C / 255)
DEMO_RULE_RGB = (0xDC / 255, 0x26 / 255, 0x26 / 255)
DEMO_FG_HEX, DEMO_BG_HEX = "B91C1C", "F1F5F9"
BAND_GREY_RGB = (0xC9 / 255, 0xCE / 255, 0xD6 / 255)      # 13 Oct 2026 (W15): text on the bulletin's ink band, 10:1 on #1F2024
BAND = (0xEF / 255, 0xF6 / 255, 0xFF / 255)


def _tenant():
    """The tenant block — name, team label, currency symbol — for titles and headers."""
    try:
        import conversions as _conversions
        return config.tenant_settings(_conversions)
    except Exception:
        return dict(config.TENANT_DEFAULTS, currency_symbol="€")


def _tenant_name():
    return _tenant().get("name") or "Wayscope"


def _demo_notice():
    """The tenant's notice ("Fictional demo scheme …"), or None — H2, 5 Oct 2026. Printed
    on both exports whenever it is set, so no demo sheet leaves the stand unlabelled."""
    return _tenant().get("demo_notice") or None


def _cur():
    """The tenant's currency SYMBOL. Every figure on a sheet is in the tenant's own
    currency; the symbol is presentation, never a conversion."""
    return _tenant().get("currency_symbol") or "€"


# H1 (29 Sep 2026, HU5): the distance unit the tenant READS on its sheets. Everything the
# page hands over is in km; these convert at the sheet boundary and nowhere else.
KM_PER_MI = 1.609344


def _du():
    """'km' or 'mi'."""
    return "mi" if (_tenant().get("distance_unit") or "km") == "mi" else "km"


def _dist(km):
    """A km figure in the tenant's unit (None stays None)."""
    if km is None:
        return None
    try:
        v = float(km)
    except (TypeError, ValueError):
        return km
    return v / KM_PER_MI if _du() == "mi" else v


def _dist_rate(per_km):
    """A per-km rate in the tenant's unit (currency per mile = per km × 1.609)."""
    if per_km is None:
        return None
    try:
        v = float(per_km)
    except (TypeError, ValueError):
        return per_km
    return v * KM_PER_MI if _du() == "mi" else v


# 10 Nov 2026 (John: "mpg"): fuel use reads mpg (UK gallons, 4.54609 L) for a miles tenant and
# L/100 km for a km one; stored and summed as L/100 km. mpg = L100_MPG / (L/100 km), and back.
L100_MPG = 454.609 / KM_PER_MI


def _fuel_use(l_per_100km):
    """A litres-per-100-km figure as the tenant reads fuel use (mpg for miles), rounded."""
    if l_per_100km is None:
        return None
    try:
        v = float(l_per_100km)
    except (TypeError, ValueError):
        return l_per_100km
    if v <= 0 or _du() != "mi":
        return v
    return round(L100_MPG / v, 1)


def _fuel_word():
    return "mpg" if _du() == "mi" else "L/100 km"


def _tkm():
    return "t·mi" if _du() == "mi" else "t·km"


def footer_lines():
    cur = _cur()
    return (f"{cur} from the contract rate typed on the route, or the target rate on Config where the "
            f"route has none (marked 'target'); not printed where neither exists. {cur} + BAF applies the "
            "fuel surcharge (the diesel index vs the locked base × fuel share) and never "
            "replaces the quote.",
            "Road-user charges are not on this sheet. Payloads are planning "
            f"figures, not plated. {'Miles' if _du() == 'mi' else 'Km'} from the baked HERE route unless marked ‡.",
          "Mon–Fri only, one row per line; each day cell is qty / trips · vehicles; † = a typed day "
          "that no longer follows the week ÷ 5. Coordinates are "
          "the location's own (WGS84). Road restrictions are the road authority's stored check as of its own "
          "date, not re-read for this sheet.",
           )


def _n(v, nd=0):
    if v is None:
        return "—"
    try:
        f = float(v)
    except (TypeError, ValueError):
        return str(v)
    if nd == 0:
        return f"{int(round(f)):,}".replace(",", " ")
    return f"{f:,.{nd}f}".replace(",", " ")


def _day_label(iso):
    d = datetime.date.fromisoformat(iso)
    return f"{d:%a} {d.day}" if hasattr(d, "strftime") else iso


def _day_month(d):
    """'MON 7 SEP' — no %-d: that strftime flag is glibc-only and raises on Windows."""
    return f"{d:%a} {d.day} {d:%b}".upper()


def _week_title(page):
    cw = page.get("commit_week") or {}
    if not cw.get("from"):
        return "no commit week"
    d = datetime.date.fromisoformat(cw["from"])
    return f"week of {d.day} {d.strftime('%b %Y')}"


def _vehicle_name(c):
    """11 Nov 2026 (CLOCS card C-F2, the mother session's word): the lorry's NAME on every sheet and file this module
    prints ("Artic Tipper (44t)", conversions.vehicle_label), as the Day sheet, the Driver sheet and the Lorry plan do;
    the chips' short form ("Tipper (44t)") dropped the Artic. A line with no key keeps its short form."""
    if c.get("vehicle_type"):
        return conversions.vehicle_label(conversions.load_factors(), c.get("vehicle_type"))
    return c.get("vehicle_short") or ""


def _is_weekday(iso):
    return datetime.date.fromisoformat(iso).weekday() <= 4


def _line_rows(page, weekdays_only=True):
    """Flatten commit lines into (line, day) rows in the export mock's column order.
    Mon–Fri only by default (10 Sep): the weekend days exist at 0 and are not printed."""
    rows = []
    _team = _team_namer()
    for l in page.get("commit", {}).get("lines", []):
        c = l.get("context") or {}
        for d in l.get("days", []):
            if weekdays_only and not _is_weekday(d["day_date"]):
                continue
            f = d.get("derived") or {}
            rows.append({
                "date": d["day_date"], "origin": c.get("origin_name") or c.get("origin_id"),
                "dest": c.get("dest_name") or c.get("dest_id"), "ipt": _team(c.get("ipt")) or "",
                "ws": c.get("section_id") or "", "discipline": c.get("discipline") or "",
                "material": c.get("material_type") or "", "vehicle": _vehicle_name(c),
                "qty": d.get("planned_qty"), "unit": c.get("unit"),
                "tonnes": f.get("tonnes"), "trips": f.get("trips"), "veh": f.get("vehicles"),
                "km_trip": _dist(c.get("km_trip")), "km_day": _dist(f.get("km_day")), "tonne_km": _dist(f.get("tonne_km")),
                "eur": f.get("eur"), "rate_source": c.get("rate_source") or "",
                "eur_adj": f.get("eur_adj"), "fair_eur": f.get("fair_eur"),
                "fair_eur_per_t": ((c.get("fair") or {}).get("eur_per_t")),
                "fair_flags": " ".join(((c.get("fair") or {}).get("flags")) or []),
                "cycle_min": c.get("cycle_min"),
                "cycle_mark": c.get("cycle_mark") or ("" if c.get("baked") else "—"),
                "baked": c.get("baked"), "status": d.get("status"),
                "days_ne_week": l.get("days_ne_week"), "week_qty": (l.get("week") or {}).get("planned_qty"),
                "route_id": l.get("route_id"), "line": l, "day": d,
            })
    return rows


# --------------------------------------------------------------------------- #
#  XLSX                                                                        #
# --------------------------------------------------------------------------- #
XLSX_COLS_EUR = [("Date", "date"), ("Route", "route_id"), ("Origin", "origin"), ("Destination", "dest"),
             ("IPT", "ipt"), ("WS", "ws"), ("Discipline", "discipline"), ("Material", "material"),
             ("Vehicle", "vehicle"), ("Qty", "qty"), ("Unit", "unit"), ("Tonnes", "tonnes"),
             ("Trips", "trips"), ("Vehicles", "veh"), ("km/trip", "km_trip"), ("km/day", "km_day"),
             ("t·km", "tonne_km"), ("€", "eur"), ("€ source", "rate_source"), ("€ + BAF", "eur_adj"),
             ("€ fair (model)", "fair_eur"), ("fair €/t", "fair_eur_per_t"), ("fair flags", "fair_flags"),
             ("Cycle min", "cycle_min"), ("Cycle source", "cycle_mark"),
             ("Day status", "status"), ("Week qty", "week_qty"), ("Days ≠ week", "days_ne_week")]


def _team_namer():
    """team_text() bound to ONE read of the tenant's team names — call once per sheet,
    not once per row (the export is read by people; ids never reach them)."""
    try:
        import taxonomy
        labels, word = taxonomy.team_labels(), taxonomy._team_word()
        return lambda v: taxonomy.team_text(v, labels, word)
    except Exception:
        return lambda v: v


# What a person reads for each clash code — the same names the user guide's §10.1 uses.
FLAG_LABEL = {"SHORTAGE": "SHORTAGE", "DAYS_NE_WEEK": "DAYS ≠ WEEK", "STOCKPILE_OVER": "STOCKPILE OVER",
              # 27 Oct 2026 (stockpile forecast, D7): the two amber stockpile warnings
              "STOCKPILE_SOON": "STOCKPILE SOON", "STOCKPILE_EMPTY": "STOCKPILE EMPTY",
              "ROUTE_CAP": "ROUTE CAP", "IPT_SHARE": "SHARE",
              # H1: the restriction flag reads the provider's word (TARK TEE / ROADWORKS);
              # see _flag_label(), which reads it off the flag itself
              "RESTRICTION": "RESTRICTION",
              "UNBAKED": "UNBAKED", "PARENT_CHANGED": "PARENT CHANGED",
              # 14 Oct 2026 (bundle G, W17): a gate's planned arrivals on a day against what it can check in
              "GATE_OVER": "GATE OVER CAPACITY", "GATE_NEAR": "GATE NEAR CAPACITY",
              # 28 Oct 2026 (task 0c): a dated zone in force crosses the route this week and it is not diverted
              "NO_WAY_ROUND": "NO WAY ROUND",
              # 29 Oct 2026 (task 3a): the concrete pours (pours.WORDS)
              "POUR_COLD_JOINT": "COLD JOINT", "POUR_TRANSIT": "TRANSIT", "POUR_SHORT": "MIXERS SHORT",
              "POUR_BAND": "IN A BAND", "POUR_OVER_PLAN": "OVER PLAN",
              # 9 Nov 2026 (v2.1 task 2.1-1): a road or an area's traffic limit (traffic_limits.FLAG_WORDS)
              "TRAFFIC_LIMIT": "TRAFFIC LIMIT", "TRAFFIC_NEAR": "TRAFFIC NEAR"}

#: 14 Oct 2026 (W17): printed wherever a gate flag is — the figures are planned, not observed
#: 17 Oct 2026: built from gate_hours.LIMIT_WORDS (it now names the shut times and bands), so the two cannot drift
GATE_LIMIT = "Gate capacity: " + gate_hours.LIMIT_WORDS[0].lower() + gate_hours.LIMIT_WORDS[1:]


def _has_gate_flag(page):
    return any((f or {}).get("code") in ("GATE_OVER", "GATE_NEAR") for f in ((page.get("clashes") or {}).get("flags") or []))


def _flag_label(f):
    """The word a person reads for a flag: the provider's own for RESTRICTION (the flag
    carries `label` — "TARK TEE" for Tark Tee, "ROADWORKS" for National Highways)."""
    code = (f or {}).get("code")
    if code == "RESTRICTION" and (f or {}).get("label"):
        return str(f["label"])
    return FLAG_LABEL.get(code, code)


def _src_word(page):
    """The provider's short name for the sheet's source rows ("Tark Tee", "National
    Highways"), or a neutral word when the page names none."""
    src = ((page.get("clashes") or {}).get("sources") or {})
    ui = src.get("restrictions_ui_label")
    if ui and "(" in ui and ui.endswith(")"):
        return ui[ui.index("(") + 1:-1]
    return "Road restrictions"


def xlsx_cols():
    """XLSX_COLS_EUR with the tenant's currency symbol, team label and distance unit in
    the headers (km/trip → mi/trip, t·km → t·mi for a tenant that reads miles)."""
    cur, team, du = _cur(), _tenant().get("team_label") or "Team", _du()
    def hd(h):
        if h == "IPT":
            return team
        h = h.replace("€", cur)
        if du == "mi":
            h = {"km/trip": "mi/trip", "km/day": "mi/day", "t·km": "t·mi"}.get(h, h)
        return h
    return [(hd(h), k) for h, k in XLSX_COLS_EUR]


XLSX_COLS = XLSX_COLS_EUR   # the EUR-labelled reference set (tests read it); sheets use xlsx_cols()

SITE_SUB_HEX = "F3F4F6"        # 25 Nov 2026 (task C2): a site's sub-total row in the XLSX, a neutral grey


BY_SITE_COLS = [("Site / line", "label"), ("Route", "route_id"), ("Origin", "origin"), ("Destination", "dest"),
                ("IPT", "ipt"), ("WS", "ws"), ("Material", "material"), ("Vehicle", "vehicle"), ("Qty", "qty"),
                ("Unit", "unit"), ("Tonnes", "tonnes"), ("Trips", "trips"), ("Vehicles on the busiest day", "veh"),
                ("t·km", "tonne_km"), ("€", "eur"), ("€ + BAF", "eur_adj")]
SUM_KEYS = (("tonnes", 3), ("trips", 0), ("tonne_km", 3), ("eur", 2), ("eur_adj", 2))


def by_site_cols():
    """BY_SITE_COLS with the tenant's currency, team label and distance unit, as xlsx_cols()."""
    cur, team, du = _cur(), _tenant().get("team_label") or "Team", _du()
    def hd(h):
        if h == "IPT":
            return team
        h = h.replace("€", cur)
        return "t·mi" if (du == "mi" and h == "t·km") else h
    return [(hd(h), k) for h, k in BY_SITE_COLS]


def _sums(rows):
    """Tonnes, trips, t·km and money added over day rows, None where no row has the figure; vehicles = the busiest
    day's (routed rows only), never a sum of days."""
    out = {}
    for k, nd in SUM_KEYS:
        vals = [r.get(k) for r in rows if r.get(k) is not None]
        if not vals:
            out[k] = None
        elif nd == 0:
            out[k] = int(sum(int(v) for v in vals))
        else:
            out[k] = round(sum(float(v) for v in vals), nd)
    by_day = {}
    for r in rows:
        if r.get("baked"):
            by_day[r["date"]] = by_day.get(r["date"], 0) + int(r.get("veh") or 0)
    out["veh"] = max(by_day.values()) if by_day else None
    return out


def xlsx_site_rows(rows):
    """
    25 Nov 2026 (the Look-ahead rethink, task C2, Q6; the mother session's word on the XLSX, 26 Nov): the "By site"
    sheet. Under each SITE in the order of Data → Locations: a heading row ("Melton Compound · Compound · 3 lines"), ONE
    row a line with its WEEK figures added from its day rows ("From <origin>", an out line "Out, to <destination>",
    last), and a sub-total row ("N t out" in its first cell when the site sends some out); at the foot a Total row. The
    Total's tonnes, trips, t·km and money are the "Commit week" sheet's column sums to the last digit (added from the
    same day rows); Vehicles is the busiest day's, never a sum of days. An older page with no sites: None.
    """
    groups = site_groups(rows, line_of=lambda r: r["line"])
    if groups is None:
        return None
    team = _team_namer()
    out = []
    for site, srows in groups:
        lines = []
        for r in srows:
            if not any(x is r["line"] for x in lines):
                lines.append(r["line"])
        out.append({"_kind": "site", "label": f"{site_name(site)} · {site_heading_words(site, lines, team)}"})
        for ln in lines:
            lr = [r for r in srows if r["line"] is ln]
            f = lr[0]
            is_out = site_is_out(ln)
            qty = [r.get("qty") for r in lr if r.get("qty") is not None]
            out.append({"_kind": "line",
                        "label": ("Out, to " + str(f.get("dest") or "")) if is_out else ("From " + str(f.get("origin") or "")),
                        **{k: f.get(k) for k in ("route_id", "origin", "dest", "ipt", "ws", "material", "vehicle", "unit")},
                        "qty": round(sum(float(q) for q in qty), 3) if qty else None, **_sums(lr)})
        out_t = sum(float(r.get("tonnes") or 0) for r in srows if site_is_out(r["line"]))
        n = len(lines)
        out.append({"_kind": "sub", "label": f"Sub-total · {site_name(site)} · {n} line{'' if n == 1 else 's'}"
                                             + (f" · {_n(out_t)} t out" if out_t > 0 else ""), **_sums(srows)})
    out.append({"_kind": "total", "label": f"Total · {len(groups)} site{'' if len(groups) == 1 else 's'}", **_sums(rows)})
    return out


def build_xlsx(page):
    if openpyxl is None:
        raise RuntimeError("openpyxl is not installed: " + MISSING.get("xlsx", ""))
    wb = openpyxl.Workbook()
    head = Font(bold=True, color="FFFFFF")
    fill = PatternFill("solid", fgColor=NAVY)

    def sheet(ws, cols, rows):
        for j, (title, _) in enumerate(cols, 1):
            c = ws.cell(row=1, column=j, value=title)
            c.font, c.fill = head, fill
            c.alignment = Alignment(horizontal="center")
        for i, r in enumerate(rows, 2):
            # 25 Nov 2026 (task C2): on the "By site" sheet a site's heading (bold, its words in the first cell, an ink rule
            # over the row), its sub-total (bold on a grey fill) and the foot's Total (bold, ruled) are rows of their own
            kind = r.get("_kind")
            for j, (_, key) in enumerate(cols, 1):
                v = r.get(key)
                if isinstance(v, bool):
                    v = "yes" if v else ""
                c = ws.cell(row=i, column=j, value=v)
                if kind == "site":
                    c.border = Border(top=Side(style="medium", color=NAVY))
                    if j == 1:
                        c.font = Font(bold=True, size=12)
                elif kind == "sub":
                    c.font, c.fill = Font(bold=True), PatternFill("solid", fgColor=SITE_SUB_HEX)
                elif kind == "total":
                    c.font, c.border = Font(bold=True), Border(top=Side(style="medium", color=NAVY))
        for j, (title, _) in enumerate(cols, 1):
            ws.column_dimensions[get_column_letter(j)].width = max(10, min(28, len(title) + 6))
        ws.freeze_panes = "A2"

    ws = wb.active
    ws.title = "Commit week"
    rows = _line_rows(page)
    # 25 Nov 2026 (the Look-ahead rethink, task C2): the supplier's sheet stays one row a weekday a line, nothing added
    # among them (a column's sum and an import still read lines only), the lines in site order; the sites' headings and
    # sub-totals are the next sheet, "By site"
    groups = site_groups(rows, line_of=lambda r: r["line"])
    sheet(ws, xlsx_cols(), [r for _, rs in groups for r in rs] if groups else rows)
    by_site = xlsx_site_rows(rows)
    if by_site is not None:
        ws_s = wb.create_sheet("By site", 1)
        sheet(ws_s, by_site_cols(), by_site)
        ws_s.column_dimensions["A"].width = 46
    # no Stock sheet (10 Sep): the sheet is for the supplier; stock is the planner's
    # 10 Sep evening: the fuel index and settings every € + BAF above was computed from
    ws_f = wb.create_sheet("Fuel")
    cost = page.get("costing") or {}
    fu = cost.get("fuel") or {}
    for i, (k, v) in enumerate((
            (f"Diesel index {_cur()}/L", cost.get("index_eur_per_l")),
            (_index_date_label(cost), cost.get("index_bulletin_date")),
            ("Index source", cost.get("index_source")),
            ("Attribution", _index_attribution(cost)),
            (f"BAF base {_cur()}/L", fu.get("baf_base_eur_per_l")),
            (f"BAF base {_index_date_label(cost).lower()}", fu.get("baf_base_bulletin_date")),
            ("Fuel share %", fu.get("share_pct")),
            ("BAF %", (round(cost["baf_pct"] * 100, 2) if cost.get("baf_pct") is not None else None)),
            ("BAF not applied because", cost.get("baf_reason") or ""),
            # the yard price and the target rates are the planner's own numbers and are
            # NOT on the supplier's sheet — only the public index and the BAF terms
            ("Lines priced at the target rate", (page.get("commit", {}).get("totals") or {}).get("eur_target_lines")),
            ("Fair price (model) — total this week", (page.get("commit", {}).get("totals") or {}).get("fair_eur")),
            (f"Fair price: driver {_cur()}/h", (cost.get("fair") or {}).get("driver_eur_per_h")),
            (f"Fair price: vehicle standing {_cur()}/h", (cost.get("fair") or {}).get("vehicle_standing_eur_per_h")),
            (f"Fair price: running {_cur()}/{_du()}", _dist_rate((cost.get("fair") or {}).get("running_eur_per_km"))),
            ("Fair price: margin %", (cost.get("fair") or {}).get("margin_pct")),
            (f"Fair price: L/100 {'miles' if _du() == 'mi' else 'km'} per tonne · rigid / artic empty, {_fuel_word()}",
             " · ".join(str(x) for x in (
                 (lambda r: round(r, 3) if isinstance(r, float) else r)(_dist_rate((cost.get("fair") or {}).get("l_per_100km_per_tonne"))),
                 _fuel_use((cost.get("fair") or {}).get("rigid_l_per_100km_empty")),
                 _fuel_use((cost.get("fair") or {}).get("artic_l_per_100km_empty"))))),
            ("Fair price: winter months / uplift % / thaw months",
             f"{(cost.get('fair') or {}).get('winter_months')} / {(cost.get('fair') or {}).get('winter_consumption_uplift_pct')} / {(cost.get('fair') or {}).get('thaw_months')}")), 1):
        ws_f.cell(row=i, column=1, value=k).font = Font(bold=True)
        ws_f.cell(row=i, column=2, value=v)
    ws_f.column_dimensions["A"].width = 34
    ws_f.column_dimensions["B"].width = 40
    ws3 = wb.create_sheet("Clashes")
    _nm = _team_namer()
    sheet(ws3, [("Code", "code"), ("Route", "route_id"), (_tenant().get("team_label") or "Team", "ipt"),
                ("WS", "section_id"), ("Day", "day_date"), ("Detail", "text")],
          [dict(f, code=_flag_label(f), ipt=_nm(f.get("ipt")), text=_nm(f.get("text")))
           for f in ((page.get("clashes") or {}).get("flags") or [])])
    if _has_gate_flag(page):           # 14 Oct 2026 (W17): the honest limit beside the gate flags
        ws3.cell(row=ws3.max_row + 2, column=1, value=GATE_LIMIT)
    ws4 = wb.create_sheet("About")
    about = [
        ("Sheet", f"{_tenant_name()} · {_week_title(page)} · commit week"),
        ("Notice", _demo_notice() or ""),
        ("Generated", datetime.datetime.utcnow().isoformat(timespec="seconds") + "Z"),
        ("Bucket", page.get("bucket")),
        ("Lines", (page.get("commit", {}).get("totals") or {}).get("lines")),
        ("Unbaked lines", (page.get("commit", {}).get("totals") or {}).get("unbaked_lines")),
        (_src_word(page), ((page.get("clashes") or {}).get("sources") or {}).get("restrictions")),
        (_src_word(page) + " checked", ((page.get("clashes") or {}).get("sources") or {}).get("restrictions_checked_at")),
        ("Days", "Mon–Fri only; Sat/Sun are 0 and not listed"),
    ] + ([("Gate capacity", GATE_LIMIT)] if _has_gate_flag(page) else []) + [("Note", f) for f in footer_lines()]
    for i, (k, v) in enumerate(about, 1):
        ws4.cell(row=i, column=1, value=k).font = Font(bold=True)
        cv = ws4.cell(row=i, column=2, value=v)
        if k == "Notice" and v:   # 13 Oct 2026 (D45): the demo bar's colours
            cv.font = Font(bold=True, color=DEMO_FG_HEX)
            cv.fill = PatternFill("solid", fgColor=DEMO_BG_HEX)
    ws4.column_dimensions["A"].width = 16
    ws4.column_dimensions["B"].width = 100
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# --------------------------------------------------------------------------- #
#  The route map (2026-09-10)                                                  #
# --------------------------------------------------------------------------- #
def _encode_polyline(coords, precision=5):
    """Google encoded polyline of [(lon, lat), …] — what Mapbox's static path takes."""
    out, last_lat, last_lon, f = [], 0, 0, 10 ** precision
    for lon, lat in coords:
        ilat, ilon = int(round(lat * f)), int(round(lon * f))
        for v in (ilat - last_lat, ilon - last_lon):
            v = ~(v << 1) if v < 0 else (v << 1)
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1f)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        last_lat, last_lon = ilat, ilon
    return "".join(out)


def _thin(coords, n=120):
    if len(coords) <= n:
        return coords
    step = (len(coords) - 1) / (n - 1)
    return [coords[int(round(i * step))] for i in range(n)]


def _page_week_days(page):
    """29 Oct 2026 (task 0c, PR B): the dates of the page's commit week, for week_geometry's diversions; None when the
    page names no week."""
    try:
        import days as _days
        cw = page.get("commit_week") or (page.get("commit") or {}).get("commit_week") or {}
        if cw.get("month_index") is None:
            return None
        return _days.bucket_dates(int(cw["month_index"]), int(cw["week_index"]))
    except Exception:
        return None


def route_geometries(page):
    """[(route_id, origin_name, dest_name, [(lon, lat), …])] for the lines on the page —
    the loaded alt-0 geometry for the line's own vehicle, else any baked profile. Since
    10 Sep this is lookahead.week_geometry(), the same read the Commit view's map makes
    (three queries for the whole page, not two per route). Unbaked routes are absent."""
    import lookahead
    lines = page.get("commit", {}).get("lines", [])
    out = []
    for g in lookahead.week_geometry([l.get("route_id") for l in lines],
                                     {l.get("route_id"): (l.get("context") or {}).get("vehicle_type") for l in lines},
                                     days=_page_week_days(page)):    # 29 Oct 2026 (task 0c, PR B)
        if g.get("geometry") and len(g["geometry"]) >= 2:
            out.append((g["route_id"], g["origin"]["name"], g["dest"]["name"],
                        [(float(p[0]), float(p[1])) for p in g["geometry"]]))
    return out


def mapbox_static_png(routes, size="1200x600", timeout=12, token=None):
    """
    A PNG of the routes over Mapbox's light style, or None. Uses config.mapbox_token()
    — MAPBOX_TOKEN on Render when set, else the same public token the browser map
    uses (until 10 Sep this read only the env var, which Render never had, so every
    PDF fell back to the schematic). Needs a network path to api.mapbox.com; the build
    sandbox has none, so the fetch itself is exercised only through a stub.
    """
    token = config.mapbox_token() if token is None else token
    if not token or not routes:
        return None
    overlays = []
    path_head = _week_path_head()
    for i, (rid, o, d, coords) in enumerate(routes):
        thin = _thin(coords)
        overlays.append(path_head + urllib.parse.quote(_encode_polyline(thin), safe="") + ")")
        overlays.append(f"pin-s-{chr(97 + (i % 26))}+1F2024({thin[0][0]:.5f},{thin[0][1]:.5f})")
        overlays.append(f"pin-s-{chr(97 + (i % 26))}+DC2626({thin[-1][0]:.5f},{thin[-1][1]:.5f})")
    # 23 Oct 2026 (the route line redesign): the lines go UNDER the road names (basemap.LABELS_LAYER), as on the map
    import basemap
    q = f"padding=40&before_layer={basemap.LABELS_LAYER}&access_token=" + urllib.parse.quote(token)   # the bulletin's map: always Light
    url = ("https://api.mapbox.com/styles/v1/mapbox/light-v11/static/" + ",".join(overlays) + f"/auto/{size}@2x?" + q)
    if len(url) > 8000:                       # the API's URL limit; drop pins, thin harder
        overlays = [path_head + urllib.parse.quote(_encode_polyline(_thin(c, 60)), safe="") + ")"
                    for (_, _, _, c) in routes]
        url = ("https://api.mapbox.com/styles/v1/mapbox/light-v11/static/" + ",".join(overlays) + f"/auto/{size}@2x?" + q)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Wayscope/1.0"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = resp.read()
        return data if data[:8] == b"\x89PNG\r\n\x1a\n" else None
    except Exception:
        return None


def _draw_schematic(c, routes, x, y, w, h):
    """The fallback: every route as a line scaled into the box, ends labelled."""
    c.setStrokeColorRGB(0.85, 0.85, 0.85)
    c.setLineWidth(0.5)
    c.rect(x, y, w, h, stroke=1, fill=0)
    pts = [p for (_, _, _, cs) in routes for p in cs]
    if not pts:
        c.setFont("Helvetica", 8); c.setFillColorRGB(*GREY)
        c.drawString(x + 3 * mm, y + h / 2, "no baked route to draw")
        return
    lons, lats = [p[0] for p in pts], [p[1] for p in pts]
    lo_x, hi_x, lo_y, hi_y = min(lons), max(lons), min(lats), max(lats)
    import math
    kx = math.cos(math.radians((lo_y + hi_y) / 2)) or 1.0    # lon degrees are shorter than lat degrees
    span_x, span_y = max((hi_x - lo_x) * kx, 1e-6), max(hi_y - lo_y, 1e-6)
    pad = 6 * mm
    scale = min((w - 2 * pad) / span_x, (h - 2 * pad) / span_y)
    ox = x + (w - span_x * scale) / 2
    oy = y + (h - span_y * scale) / 2
    def P(p):
        return ox + (p[0] - lo_x) * kx * scale, oy + (p[1] - lo_y) * scale
    for i, (rid, o, d, cs) in enumerate(routes):
        c.setStrokeColorRGB(*_hex_rgb(_WEEK["color"])); c.setLineWidth(_WEEK["schematic_width"])
        path = c.beginPath()
        path.moveTo(*P(cs[0]))
        for p in cs[1:]:
            path.lineTo(*P(p))
        c.drawPath(path, stroke=1, fill=0)
        sx, sy = P(cs[0]); ex, ey = P(cs[-1])
        c.setFillColorRGB(*NAVY_RGB); c.circle(sx, sy, 1.6, stroke=0, fill=1)
        c.setFillColorRGB(*RED_RGB); c.circle(ex, ey, 1.6, stroke=0, fill=1)
        c.setFont("Helvetica", 6.5); c.setFillColorRGB(*NAVY_RGB)
        c.drawString(sx + 2, sy + 2, f"{o}"[:24])
        c.setFillColorRGB(*RED_RGB)
        c.drawString(ex + 2, ey - 6, f"{d} ({rid})"[:30])


def draw_route_map(c, page, x, y, w, h, routes=None):
    """The map block: Mapbox static when it can be had, else the schematic. Returns
    which one was drawn, so the caption can say so. `routes` may be passed in when the
    caller has already read them (one DB read, not two)."""
    routes = route_geometries(page) if routes is None else routes
    png = mapbox_static_png(routes)
    if png:
        try:
            c.drawImage(ImageReader(io.BytesIO(png)), x, y, width=w, height=h,
                        preserveAspectRatio=True, anchor="c")
            return "mapbox"
        except Exception:
            pass
    _draw_schematic(c, routes, x, y, w, h)
    return "schematic"


# --------------------------------------------------------------------------- #
#  The page frame (12 Oct 2026) — one helper for the week sheet, the carbon     #
#  summary and the monthly bulletin                                             #
# --------------------------------------------------------------------------- #
def page_frame(W, H, lm, rm, title, *, rule_y, title_font, title_y, right=None, sub=None,
               notice=None, foot=None, page_y=None, band=None):
    """
    The frame every PDF here draws on each page, as an onPage(canvas, doc) for a PageTemplate.
    Extracted from the Carbon planner summary's portrait frame (review §2.6) so the bulletin
    does not grow a third copy. Drawn in one fixed order, each part only when it is given:

        rule      a 2 pt ink rule across the page at rule_y
        title     ink, title_font = (font, size), at title_y
        right     (text, font, size, rgb) right-aligned on the title's baseline: the stamp
        sub       (text, font, size, rgb, y) the sub-line under the title
        notice    (text, font, size, rgb, y) the tenant's demo notice — on EVERY page, so no
                  sheet that leaves the stand is unlabelled. 13 Oct 2026 (D45): drawn as the app's demo
                  bar, a light grey band across the page with a red DEMO tag, red text and a red rule
                  under it; rgb is ignored (the bar's colours are fixed)
        foot      (left text or None, font or None, size, rgb) at the foot; font None keeps the
                  sub-line's font for the page number (the week sheet's order)
        page N    right-aligned at the foot, always
        band      13 Oct 2026 (W15, the bulletin's newsletter and leaflet only): {"height", "title",
                  "sub", "right", "fonts"} — an ink band across the top of the page with the logo
                  drawn as vector (brand_pdf.draw_logo), the title in white, the sub-line and the
                  right-hand stamp in the band's grey, a 3 pt orange gradient rule under it
                  (#FF8312 → #FFA10A, the brand's), and the brand mark beside the foot. With a band
                  the plain rule and title are not drawn; the notice and the page number are.
                  14 Oct 2026 (the publishing check): with "running" (a height) pages after the first
                  draw a slim running head instead (logo, title, "right_later"), and the notice sits
                  under whichever head the page has; with "pages" the foot says "1 of 4".

    The two sheets that had their own frame draw exactly what they drew before (the pinned PDF
    texts in test_lookahead, test_carbon, test_h1_uk, test_costing, test_fairprice and
    http_smoke are unchanged). Text in Helvetica's WinAnsi set: callers pass _pdf_safe() text.
    """
    page_y = 7 * mm if page_y is None else page_y

    def on_page(c, doc):
        c.saveState()
        notice_y = None
        if band:
            import brand_pdf
            bf = band["fonts"]
            # 14 Oct 2026 (the publishing check): the full band on page 1 only; later pages a slim running head
            later = doc.page > 1 and band.get("running")
            bh = band["running"] if later else band["height"]
            c.setFillColorRGB(*NAVY_RGB)
            c.rect(0, H - bh, W, bh, stroke=0, fill=1)
            if later:
                lw = brand_pdf.draw_logo(c, lm, H - bh + bh * 0.28, bh * 0.44)
                c.setFillColorRGB(1, 1, 1); c.setFont(bf["bold"], 9)
                c.drawString(lm + lw + 5 * mm, H - bh + bh * 0.36, band["title"])
                c.setFillColorRGB(*BAND_GREY_RGB); c.setFont(bf["regular"], 8)
                if band.get("right_later"):
                    c.drawRightString(W - rm, H - bh + bh * 0.36, band["right_later"])
            else:
                brand_pdf.draw_logo(c, lm, H - bh + bh * 0.52, bh * 0.30)
                c.setFillColorRGB(1, 1, 1); c.setFont(bf["bold"], 14)
                c.drawString(lm, H - bh + bh * 0.28, band["title"])
                c.setFillColorRGB(*BAND_GREY_RGB); c.setFont(bf["regular"], 8.5)
                c.drawString(lm, H - bh + bh * 0.11, band["sub"])
                if band.get("right"):
                    c.drawRightString(W - rm, H - bh + bh * 0.58, band["right"])
            # the brand's orange gradient as the rule under the band
            c.saveState()
            rp = c.beginPath(); rp.rect(0, H - bh - 3, W, 3)
            c.clipPath(rp, stroke=0, fill=0)
            c.linearGradient(0, 0, W, 0, (colors.HexColor("#FF8312"), colors.HexColor("#FFA10A")), extend=True)
            c.restoreState()
            notice_y = H - bh - 8.5 * mm
        else:
            c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(2)
            c.line(lm, rule_y, W - rm, rule_y)
            c.setFont(*title_font); c.setFillColorRGB(*NAVY_RGB)
            c.drawString(lm, title_y, title)
            if right:
                text, font, size, rgb = right
                c.setFont(font, size); c.setFillColorRGB(*rgb)
                c.drawRightString(W - rm, title_y, text)
            if sub:
                text, font, size, rgb, y = sub
                c.setFont(font, size); c.setFillColorRGB(*rgb)
                c.drawString(lm, y, text)
        if notice:
            text, font, size, rgb, y = notice
            y = notice_y if notice_y is not None else y      # under whichever head this page has
            c.setFillColorRGB(*DEMO_BG_RGB)
            c.rect(lm, y - 3, W - lm - rm, size + 4, stroke=0, fill=1)
            c.setStrokeColorRGB(*DEMO_RULE_RGB); c.setLineWidth(1.5)
            c.line(lm, y - 3, W - rm, y - 3)
            tag_w = c.stringWidth("DEMO", font, size) + 6
            c.setFillColorRGB(*DEMO_FG_RGB)
            c.rect(lm + 4, y - 1.5, tag_w, size + 1.5, stroke=0, fill=1)
            c.setFont(font, size); c.setFillColorRGB(1, 1, 1)
            c.drawString(lm + 7, y, "DEMO")
            c.setFillColorRGB(*DEMO_FG_RGB)
            c.drawString(lm + 4 + tag_w + 6, y, text)
        if foot:
            left, font, size, rgb = foot
            if font:
                c.setFont(font, size); c.setFillColorRGB(*rgb)
            fx = lm
            if band:                               # the brand mark beside the foot (vector)
                import brand_pdf
                fx += brand_pdf.draw_logo(c, lm, page_y - 1.2, 3.6 * mm, "mark") + 2 * mm
                c.setFont(font or band["fonts"]["regular"], size); c.setFillColorRGB(*rgb)
            if left:
                c.drawString(fx, page_y, left)
        # 14 Oct 2026: "1 of 4" where the builder knows the total (the bulletin), "page N" elsewhere
        c.drawRightString(W - rm, page_y, f"{doc.page} of {band['pages']}" if band and band.get("pages") else f"page {doc.page}")
        c.restoreState()
    return on_page


def frame_doc(buf, W, H, lm, rm, top, bottom, title, on_page, top_later=None):
    """One page template, one full-width frame inside the margins, the frame drawn on every page. With `top_later`
    (14 Oct 2026, the bulletin's slim running head) page 1 keeps `top` and every later page uses `top_later`."""
    doc = BaseDocTemplate(buf, pagesize=(W, H), leftMargin=lm, rightMargin=rm, topMargin=top,
                          bottomMargin=bottom, title=title, pageCompression=0)
    fr = lambda t, i: Frame(lm, bottom, W - lm - rm, H - t - bottom, id=i, leftPadding=0, rightPadding=0, topPadding=0,
                            bottomPadding=0)
    if top_later is None:
        doc.addPageTemplates([PageTemplate(id="p", frames=[fr(top, "f")], onPage=on_page)])
    else:
        doc.addPageTemplates([PageTemplate(id="first", frames=[fr(top, "f1")], onPage=on_page, autoNextPageTemplate="later"),
                              PageTemplate(id="later", frames=[fr(top_later, "f2")], onPage=on_page)])
    return doc


# --------------------------------------------------------------------------- #
#  PDF — landscape, one row per line, Mon…Fri as columns, as many pages as needed #
# --------------------------------------------------------------------------- #
class _MapFlowable(Flowable):
    """The route map as a platypus flowable: Mapbox static when it can be had, else the
    schematic. Records which one it drew in `kind` for the caption that follows it."""
    def __init__(self, page, width, height):
        Flowable.__init__(self)
        self.page, self.width, self.height, self.kind = page, width, height, None

    def wrap(self, aw, ah):
        return self.width, self.height

    def draw(self):
        # 29 Sep 2026 first look: with nothing baked the caption blamed Mapbox. Remember
        # whether there was anything to draw, so the caption can tell the two apart.
        routes = route_geometries(self.page)
        self.n_drawn = len(routes)
        self.kind = draw_route_map(self.canv, self.page, 0, 0, self.width, self.height, routes=routes)


# ------------------------------------------------------------------ the week's papers by SITE (25 Nov 2026)
# The Look-ahead rethink, task C2 (John's "Yes, as recommended" to Q6): the week's PDF, the week's XLSX and the Day sheet
# list the lines under their SITE, as the Look-ahead does: in the order of Data → Locations, a ruled heading a site, its
# lines under it ("From <origin>", an out line "Out, to <destination>" and last), a sub-total a site. The site is task A's
# ONE rule (`la_sites.site_of`, already on every line as `line["site"]`); the order is `la_sites.places()`'s. Nothing here
# works a site out a second way. A page whose lines carry no `site` (an older read) prints as it did, one list.
SITE_OTHER = "Other lines"      # the name of the group of lines whose two ends are no longer places (task A's word)
SITE_SUB_RGB = (0.955, 0.96, 0.965)     # a site's sub-total row: a neutral grey a step under the BAND of the grand total


def _site_order():
    """{location id: its place in Data → Locations} (la_sites.places(): ORDER BY id), {} when it cannot be read."""
    try:
        import la_sites
        return {pid: p.get("order", 0) for pid, p in la_sites.places().items()}
    except Exception:
        return {}


def site_groups(items, line_of=None):
    """
    `items` grouped by their forecast line's `site`, in the order of Data → Locations: [(site or None, [items])], each
    site's lines INTO it first in the order given and its out lines last. None when no line carries a `site` key (an
    older page: the caller prints its one list as before). A line with no site goes in a last group, site None.
    """
    line_of = line_of or (lambda x: x)
    if not any("site" in (line_of(x) or {}) for x in items or []):
        return None
    order = _site_order()
    groups = {}
    for x in items:
        s = (line_of(x) or {}).get("site")
        g = groups.setdefault(s["id"] if s else None, {"site": s, "in": [], "out": []})
        (g["out"] if s and s.get("dir") == "out" else g["in"]).append(x)
    ranked = sorted(groups.values(), key=lambda g: (g["site"] is None,
                                                    order.get((g["site"] or {}).get("id"), 10 ** 6),
                                                    (g["site"] or {}).get("name") or ""))
    return [(g["site"], g["in"] + g["out"]) for g in ranked]


def site_is_out(line):
    return bool(((line or {}).get("site") or {}).get("dir") == "out")


def site_heading_words(site, lines, team_of):
    """The words under a site's name: its type, "n lines" and its team when every line is one team's (as the screen)."""
    teams = {((l or {}).get("context") or {}).get("ipt") or (l or {}).get("ipt") or "" for l in lines}
    team = team_of(next(iter(teams))) if len(teams) == 1 and next(iter(teams)) else None
    n = len(lines)
    return " · ".join(x for x in ((site or {}).get("type") or "", f"{n} line{'' if n == 1 else 's'}", team or "") if x)


def site_name(site):
    return (site or {}).get("name") or SITE_OTHER


def _coord(lat, lon):
    return f"{lat:.5f}, {lon:.5f}" if lat is not None and lon is not None else "no coordinates"


def _pdf_rows(page):
    """One entry per line: the context, the five weekday cells (Mon..Fri in order), and
    the week's totals. Sorted by origin, then route, then WS — the supplier reads by
    where the material leaves from. 25 Nov 2026 (task C2): build_pdf then puts them under their site (site_groups),
    keeping this order within each site."""
    import lookahead
    lines = page.get("commit", {}).get("lines", [])
    ends = {g["route_id"]: g for g in lookahead.week_geometry(
        [l.get("route_id") for l in lines],
        {l.get("route_id"): (l.get("context") or {}).get("vehicle_type") for l in lines},
        days=_page_week_days(page))}
    out = []
    for l in lines:
        c = l.get("context") or {}
        wd = sorted([d for d in l.get("days", []) if _is_weekday(d["day_date"])], key=lambda d: d["day_date"])
        g = ends.get(l.get("route_id")) or {}
        out.append({"line": l, "ctx": c, "days": wd, "geo": g,
                    "origin": c.get("origin_name") or c.get("origin_id") or "—",
                    "dest": c.get("dest_name") or c.get("dest_id") or "—",
                    "wk": l.get("week_derived") or {}})
    out.sort(key=lambda r: (r["origin"], r["line"].get("route_id") or "", r["ctx"].get("section_id") or ""))
    return out


def build_pdf(page):
    if rl_canvas is None:
        raise RuntimeError("reportlab is not installed: " + MISSING.get("pdf", ""))
    buf = io.BytesIO()
    W, H = landscape(A4)
    lm = rm = 10 * mm
    top, bottom = (25 if _demo_notice() else 20) * mm, 12 * mm   # 13 Oct 2026 (D45): room for the demo bar
    usable = W - lm - rm
    lines = page.get("commit", {}).get("lines", [])
    confirmed_all = bool(lines) and all(((l.get("week") or {}).get("status") == "confirmed") for l in lines)
    title = f"{_tenant_name()} · {_week_title(page)}"

    # 12 Oct 2026 (the bulletin, review §2.6): the frame is page_frame(), shared with the carbon
    # summary and the bulletin; this sheet's values, drawn in the same order as before
    on_page = page_frame(W, H, lm, rm, title, rule_y=H - 8 * mm, title_font=("Helvetica-Bold", 14),
                         title_y=H - 14 * mm,
                         # 30 Nov 2026 (Q-P7, John's "Yes, as recommended"): one stamp on the four papers, "DRAFT · …" in red
                         right=("CONFIRMED" if confirmed_all else "DRAFT · not confirmed", "Helvetica-Bold", 9,
                                NAVY_RGB if confirmed_all else RED_RGB),
                         sub=("Commitment sheet · not a delivery note · planning payloads, not plated · Mon–Fri only",
                              "Helvetica", 7.5, GREY, H - 18 * mm),
                         notice=((_pdf_safe(_demo_notice()), "Helvetica-Bold", 8.5, DEMO_FG_RGB, H - 22.5 * mm)
                                 if _demo_notice() else None))
    doc = frame_doc(buf, W, H, lm, rm, top, bottom, title, on_page)

    st = ParagraphStyle("b", fontName="Helvetica", fontSize=7.5, leading=9)
    st_sm = ParagraphStyle("s", parent=st, fontSize=6.5, leading=7.5, textColor=colors.Color(*GREY))
    st_h = ParagraphStyle("h", parent=st, fontName="Helvetica-Bold", fontSize=7, leading=8.5, textColor=colors.white)
    st_hc = ParagraphStyle("hc", parent=st_h, alignment=1)
    st_r = ParagraphStyle("r", parent=st, alignment=2)
    st_c = ParagraphStyle("c", parent=st, alignment=1)
    st_grey = ParagraphStyle("g", parent=st, fontSize=8, leading=10, textColor=colors.Color(*GREY))
    st_navy = ParagraphStyle("n", parent=st, fontName="Helvetica-Bold", fontSize=10, leading=12, textColor=colors.Color(*NAVY_RGB))
    st_red = ParagraphStyle("rd", parent=st, fontSize=8, leading=10, textColor=colors.Color(*RED_RGB))

    def P(txt, style=st):
        return Paragraph(str(txt), style)

    def E(v):
        """Data into markup: escape it. The markup itself (<b>, <br/>, <font>) is ours."""
        return str(v if v is not None else "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    story = []
    # 1. the map, full width
    map_h = 92 * mm
    mp = _MapFlowable(page, usable, map_h)
    story.append(mp)
    story.append(_Caption(page, mp, st_grey))
    story.append(Spacer(1, 3 * mm))

    # 2. the table
    rows = _pdf_rows(page)
    dates = sorted({d["day_date"] for r in rows for d in r["days"]})[:5]
    priced = (page.get("commit", {}).get("totals") or {}).get("eur") is not None
    today = page.get("today")
    head = [P("ROUTE", st_h), P("ORIGIN<br/><font size=6>name · lat, lon</font>", st_h),
            P("DESTINATION<br/><font size=6>name · lat, lon</font>", st_h), P(f"{E((_tenant().get('team_label') or 'Team').upper())} / WS", st_h),
            P("MATERIAL", st_h), P("VEHICLE", st_h)]
    for iso in dates:
        d = datetime.date.fromisoformat(iso)
        head.append(P(f"{_day_month(d)}{' · TODAY' if iso == today else ''}"
                      f"<br/><font size=6>qty / trips · veh</font>", st_hc))
    head += [P(f"WEEK<br/><font size=6>qty · trips · {_tkm()}</font>", st_hc), P(f"{_du().upper()}/TRIP", st_hc)]
    if priced:
        head.append(P(f"{_cur()} WEEK", st_hc))
    data = [head]
    tot = {"t": 0.0, "trips": 0, "tkm": 0.0, "eur": 0.0, "eur_any": False}
    _nm_rows = _team_namer()
    # 25 Nov 2026 (task C2, Q6): the lines under their site (site_groups), a ruled heading and a sub-total a site; None on
    # an older page, which prints its one list by origin as before
    groups = site_groups(rows, line_of=lambda r: r["line"])
    site_rows, sub_rows = [], []        # the table's row numbers of the headings and the sub-totals, for the style

    def line_row(r):
        c, g, wk, l = r["ctx"], r["geo"], r["wk"], r["line"]
        o, d = g.get("origin") or {}, g.get("dest") or {}
        by_date = {x["day_date"]: x for x in r["days"]}
        # under a site a line says where it comes from, an out line where it goes (the screen's words)
        fw = ("<font color='#64748B'>From</font> " if groups is not None and not site_is_out(l) else "")
        tw = ("<font color='#64748B'>Out, to</font> " if groups is not None and site_is_out(l) else "")
        row = [P(f"<b>{E(l.get('route_id'))}</b>", st),
               P(f"{fw}<b>{E(r['origin'])}</b><br/><font size=6.5 color='#64748B'>{_coord(o.get('lat'), o.get('lon'))}</font>", st),
               P(f"{tw}<b>{E(r['dest'])}</b><br/><font size=6.5 color='#64748B'>{_coord(d.get('lat'), d.get('lon'))}</font>", st),
               P(f"{E(_nm_rows(c.get('ipt')) or '—')}<br/>{E(c.get('section_id') or '')}", st),
               P(E(c.get("material_type") or "—"), st),
               P(f"{E(_vehicle_name(c) or '—')}"
                 + ("" if c.get("baked") else "<br/><font size=6 color='#B45309'>not baked</font>"), st)]
        for iso in dates:
            x = by_date.get(iso)
            if not x:
                row.append(P("—", st_c)); continue
            f = x.get("derived") or {}
            qty = f"{_n(x.get('planned_qty'))} {c.get('unit') or ''}".strip()
            sub = (f"{_n(f.get('trips'))} tr · {_n(f.get('vehicles')) if c.get('baked') else '—'} veh"
                   if x.get("planned_qty") else "0")
            mark = " †" if x.get("status") == "edited" else ""       # Helvetica has no ✎
            row.append(P(f"<b>{qty}</b>{mark}<br/><font size=6.5 color='#64748B'>{sub}</font>", st_c))
        wq = (l.get("week") or {}).get("planned_qty")
        row.append(P(f"<b>{_n(wq)} {c.get('unit') or ''}</b><br/><font size=6.5 color='#64748B'>{_n(wk.get('trips'))} tr · "
                     f"{_n(_dist(wk.get('tonne_km'))) if c.get('baked') else '—'} {_tkm()}</font>", st_c))
        row.append(P((_n(_dist(c.get("km_trip"))) + (c.get("cycle_mark") or "")) if c.get("baked") else "—", st_c))
        if priced:
            if wk.get("eur") is None:
                row.append(P("—", st_c))
            else:
                tail = ("<br/><font size=6 color='#64748B'>target</font>" if c.get("rate_source") == "target" else "")
                if wk.get("eur_adj") is not None:
                    tail += f"<br/><font size=6.5 color='#64748B'>+BAF {_n(wk['eur_adj'])}</font>"
                row.append(P(_n(wk.get("eur")) + tail, st_c))
        return row

    def site_sub(site, srows):
        """A site's sub-total row: its tonnes, loads and lorries a day and for the week (lorries: its busiest day, as the
        screen's), its tonne-miles and money, and the part going out. Added from the very rows printed above it."""
        n = len(srows)
        cells = [P(f"<b>{E(site_name(site))}</b> · {n} line{'' if n == 1 else 's'}", st), "", "", "", "", ""]
        day_lor = []
        for iso in dates:
            t = tr = v = 0.0
            for r in srows:
                x = next((y for y in r["days"] if y["day_date"] == iso), None)
                f = (x or {}).get("derived") or {}
                t += float(f.get("tonnes") or 0)
                tr += int(f.get("trips") or 0)
                v += int(f.get("vehicles") or 0) if r["ctx"].get("baked") else 0
            day_lor.append(v)
            cells.append(P(f"<b>{_n(t)} t</b><br/><font size=6.5 color='#64748B'>{_n(tr)} tr · {_n(v)} veh</font>", st_c))
        wt = sum(float(r["wk"].get("tonnes") or 0) for r in srows)
        wtr = sum(int(r["wk"].get("trips") or 0) for r in srows)
        wtk = sum(float(_dist(r["wk"].get("tonne_km")) or 0) for r in srows)
        out_t = sum(float(r["wk"].get("tonnes") or 0) for r in srows if site_is_out(r["line"]))
        cells.append(P(f"<b>{_n(wt)} t</b><br/><font size=6.5 color='#64748B'>{_n(wtr)} tr · {_n(wtk)} {_tkm()}<br/>"
                       f"{_n(max(day_lor or [0]))} veh on the busiest day</font>"
                       + (f"<br/><font size=6.5 color='#64748B'>{_n(out_t)} t out</font>" if out_t > 0 else ""), st_c))
        cells.append("")
        if priced:
            eur = [float(r["wk"]["eur"]) for r in srows if r["wk"].get("eur") is not None]
            adj = [float(r["wk"]["eur_adj"]) for r in srows if r["wk"].get("eur_adj") is not None]
            cells.append(P((f"<b>{_n(sum(eur))}</b>" + (f"<br/><font size=6.5 color='#64748B'>+BAF {_n(sum(adj))}</font>"
                                                       if adj else "")) if eur else "—", st_c))
        return cells

    if groups is None:
        data += [line_row(r) for r in rows]
    else:
        for site, srows in groups:
            site_rows.append(len(data))
            data.append([P(f"<b><font size=9>{E(site_name(site))}</font></b>   "
                           f"<font color='#64748B'>{E(site_heading_words(site, [r['line'] for r in srows], _nm_rows))}</font>", st)]
                        + [""] * (len(head) - 1))
            data += [line_row(r) for r in srows]
            sub_rows.append(len(data))
            data.append(site_sub(site, srows))
    # the grand total, added over the lines in the same order as before the sites: unchanged to the last digit
    for r in rows:
        wk = r["wk"]
        tot["t"] += float(wk.get("tonnes") or 0)
        tot["trips"] += int(wk.get("trips") or 0)
        tot["tkm"] += float(_dist(wk.get("tonne_km")) or 0)
        if wk.get("eur") is not None:
            tot["eur"] += float(wk["eur"]); tot["eur_any"] = True
        if wk.get("eur_adj") is not None:
            tot["eur_adj"] = tot.get("eur_adj", 0.0) + float(wk["eur_adj"])

    if rows:
        n_fixed = 6
        ndays = len(dates)
        day_w = 19 * mm
        widths = [13 * mm, 33 * mm, 33 * mm, 15 * mm, 22 * mm, 18 * mm] + [day_w] * ndays + [27 * mm, 13 * mm]
        if priced:
            # wider when a + BAF line sits under the quote, so "+BAF 9 896" does not wrap
            widths.append(20 * mm if (page.get("costing") or {}).get("baf_pct") is not None else 14 * mm)
        # whatever is left after the fixed columns goes to origin / destination
        spare = usable - sum(widths)
        widths[1] += spare / 2; widths[2] += spare / 2
        total_row = [P("<b>TOTAL</b>", st), P(f"{len(rows)} line(s)", st), "", "", "", ""] + [""] * ndays + [
            P(f"<b>{_n(tot['t'])} t</b><br/><font size=6.5 color='#64748B'>{_n(tot['trips'])} tr · {_n(tot['tkm'])} {_tkm()}</font>", st_c), ""]
        if priced:
            adj = (f"<br/><font size=6.5 color='#64748B'>+BAF {_n(tot['eur_adj'])}</font>"
                   if tot.get("eur_adj") is not None else "")
            total_row.append(P((f"<b>{_n(tot['eur'])}</b>" + adj) if tot["eur_any"] else "—", st_c))
        data.append(total_row)
        t = LongTable(data, colWidths=widths, repeatRows=1)
        style = [("BACKGROUND", (0, 0), (-1, 0), colors.Color(*NAVY_RGB)),
                 ("VALIGN", (0, 0), (-1, -1), "TOP"),
                 ("LINEBELOW", (0, 0), (-1, -1), 0.4, colors.Color(0.85, 0.87, 0.9)),
                 ("LINEAFTER", (0, 0), (-2, -1), 0.3, colors.Color(0.9, 0.92, 0.95)),
                 ("BOX", (0, 0), (-1, -1), 0.6, colors.Color(0.75, 0.78, 0.83)),
                 ("TOPPADDING", (0, 0), (-1, -1), 2.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5),
                 ("LEFTPADDING", (0, 0), (-1, -1), 3), ("RIGHTPADDING", (0, 0), (-1, -1), 3),
                 ("ROWBACKGROUNDS", (0, 1), (-1, -2), [colors.white, colors.Color(0.97, 0.98, 0.99)]),
                 ("BACKGROUND", (0, -1), (-1, -1), colors.Color(*BAND)),
                 ("LINEABOVE", (0, -1), (-1, -1), 0.8, colors.Color(*NAVY_RGB))]
        if today in dates:
            ci = n_fixed + dates.index(today)
            style.append(("BACKGROUND", (ci, 1), (ci, -2), colors.Color(0.94, 0.97, 1.0)))
        # 25 Nov 2026 (task C2): a site's heading is one ruled row across the table (the ink rule, no fill), kept with its
        # first line; its sub-total a quiet grey row, its name over the six fixed columns
        for i in site_rows:
            style += [("SPAN", (0, i), (-1, i)), ("BACKGROUND", (0, i), (-1, i), colors.white),
                      ("LINEABOVE", (0, i), (-1, i), 0.8, colors.Color(*NAVY_RGB)),
                      ("TOPPADDING", (0, i), (-1, i), 5), ("NOSPLIT", (0, i), (-1, i + 1))]
        for i in sub_rows:
            style += [("SPAN", (0, i), (n_fixed - 1, i)), ("BACKGROUND", (0, i), (-1, i), colors.Color(*SITE_SUB_RGB))]
        t.setStyle(TableStyle(style))
        story.append(t)
    else:
        story.append(P("No approved forecast line in this commit week.", st_grey))
    story.append(Spacer(1, 4 * mm))

    # 3. flags
    _nm = _team_namer()
    flags = (page.get("clashes") or {}).get("flags") or []
    fl = [P("Flags (not a stop)", st_navy)]
    if flags:
        for f in flags[:12]:
            fl.append(P(E(f"{_flag_label(f)}: {_nm(f['text'])}"[:160]), st_red))
        if len(flags) > 12:
            fl.append(P(f"+{len(flags) - 12} more on the XLSX", st_red))
        if _has_gate_flag(page):
            fl.append(P(E(GATE_LIMIT), st_grey))
    else:
        tt = ((page.get("clashes") or {}).get("sources") or {}).get("restrictions")
        fl.append(P("none" + (f" · {_src_word(page)} unavailable, restrictions not checked" if tt == "unavailable" else ""), st_grey))
    story.append(KeepTogether(fl))
    story.append(Spacer(1, 3 * mm))

    # 4. footer lines + the confirmation stamp
    stamp = None
    for l in lines:
        if (l.get("week") or {}).get("confirmed_at"):
            stamp = l["week"]["confirmed_at"]
    ft = [P(E(f), st_grey) for f in footer_lines()]
    if _demo_notice():                       # H2: the demo label is on the PDF too
        ft.insert(0, P(f'<font color="#{DEMO_FG_HEX}"><b>' + E(_demo_notice()) + "</b></font>", st_grey))
    ft.append(P(E(_fuel_line(page)), st_grey))
    ft.append(P((f"Confirmed {stamp}. " if stamp else "Not yet confirmed. ") + "Re-open the week in Look-ahead to change the plan.", st_grey))
    story.append(KeepTogether(ft))
    doc.build(story)
    return buf.getvalue()


# ------------------------------------------------------------------ the Day sheet (14 Oct 2026, D9; mockup 10)
#: the Look-ahead's order of seriousness (frontend LA_FLAG_RANK): a lorry over a road limit first.
#: 17 Oct 2026: + the gate flags where the grid ranks them (GATE_OVER 3.5 beside the route cap, GATE_NEAR 7.5 with the
#: warnings); they had no rank and sorted after NOT ROUTED, so a gate over capacity hid behind SHARE
#: 29 Oct 2026 (task 3a): a pour's COLD JOINT and TRANSIT after NO WAY ROUND (the red group); MIXERS SHORT, IN A BAND and
#: OVER PLAN, the pour's warnings, last
DAY_FLAG_RANK = ("LIMIT", "NO_WAY_ROUND", "POUR_COLD_JOINT", "POUR_TRANSIT", "RESTRICTION", "SHORTAGE", "ROUTE_CAP",
                 "GATE_OVER", "TRAFFIC_LIMIT", "STOCKPILE_OVER", "IPT_SHARE", "DAYS_NE_WEEK", "PARENT_CHANGED", "GATE_NEAR", "STOCKPILE_EMPTY",
                 "STOCKPILE_SOON", "UNBAKED", "POUR_SHORT", "POUR_BAND", "POUR_OVER_PLAN",
                 # 9 Nov 2026 (v2.1 task 2.1-1): TRAFFIC LIMIT after GATE OVER (above), TRAFFIC NEAR the last warning
                 "TRAFFIC_NEAR")
#: the words a person reads on the sheet (the grid's LINE_FLAG_LABEL, with the restriction's own word from the flag).
#: 17 Oct 2026: + GATE OVER / GATE NEAR, the grid's and the phone day card's words (the sheet printed "GATE_OVER"); the
#: rail's longer GATE OVER CAPACITY (FLAG_LABEL) would wrap the FLAG column, and the sentence under it names the capacity
DAY_FLAG_WORD = {"LIMIT": "ROAD LIMIT", "RESTRICTION": "RESTRICTION", "SHORTAGE": "SHORT", "ROUTE_CAP": "CAP",
                 "STOCKPILE_OVER": "STOCKPILE OVER", "IPT_SHARE": "SHARE", "DAYS_NE_WEEK": "DAYS NOT = WEEK",
                 "PARENT_CHANGED": "MONTH CHANGED", "UNBAKED": "NOT ROUTED",
                 "GATE_OVER": "GATE OVER", "GATE_NEAR": "GATE NEAR",
                 # 27 Oct 2026 (stockpile forecast): 15 characters at most, the FLAG column's width
                 "STOCKPILE_SOON": "STOCKPILE SOON", "STOCKPILE_EMPTY": "STOCKPILE EMPTY",
                 "NO_WAY_ROUND": "NO WAY ROUND",    # 28 Oct 2026 (task 0c)
                 # 29 Oct 2026 (task 3a): the concrete pours (pours.WORDS), 15 characters at most
                 "POUR_COLD_JOINT": "COLD JOINT", "POUR_TRANSIT": "TRANSIT", "POUR_SHORT": "MIXERS SHORT",
                 "POUR_BAND": "IN A BAND", "POUR_OVER_PLAN": "OVER PLAN",
                 "TRAFFIC_LIMIT": "TRAFFIC LIMIT", "TRAFFIC_NEAR": "TRAFFIC NEAR"}   # 9 Nov 2026 (2.1-1)


#: flag sentences printed in full under the counts; the rest are counted (every one is in the Look-ahead)
DAY_FLAGS_SHOWN = 5


def _line_key(r):
    """The Look-ahead's line key (frontend lineKeyOf): route | discipline | section | month."""
    return f"{r.get('route_id')}|{r.get('discipline') or ''}|{r.get('section_id') or ''}|{r.get('month_index')}"


def _day_flag_word(f):
    if f.get("code") == "RESTRICTION" and f.get("label"):
        return str(f["label"])
    return DAY_FLAG_WORD.get(f.get("code"), str(f.get("code") or ""))


def day_sheet_rows(page, day):
    """
    The Day sheet's rows for ONE weekday of the open week: every line with something planned that day (a planned
    quantity or a load), heaviest first. Each row carries the server's own figures for that day (derived tonnes,
    trips, vehicles), the line's flags most serious first, and the places, team NAME, material and vehicle a person
    reads. The phone's day card (PhoneLookAhead) lists the same lines in the same order.

    17 Oct 2026: a flag dated to one day (`day_date`: a gate over capacity, a route cap, a share) belongs on that
    day's sheet only — the flags were joined by line key alone, so Wednesday's gate printed on Monday's sheet too.
    A flag with no date (a road limit, a restriction, not routed…) is the line's all week and stays on every day.
    """
    name = _team_namer()
    by_line = {}
    for f in ((page.get("clashes") or {}).get("flags") or []):
        if f.get("day_date") and f["day_date"] != day:
            continue
        by_line.setdefault(_line_key(f), []).append(f)
    out = []
    for l in (page.get("commit") or {}).get("lines", []):
        d = next((x for x in (l.get("days") or []) if x.get("day_date") == day), None)
        if not d:
            continue
        f = d.get("derived") or {}
        if not ((d.get("planned_qty") or 0) > 0 or (f.get("trips") or 0) > 0):
            continue
        c = l.get("context") or {}
        flags = sorted(by_line.get(_line_key(l), []),
                       key=lambda x: DAY_FLAG_RANK.index(x.get("code")) if x.get("code") in DAY_FLAG_RANK else 99)
        out.append({
            "key": _line_key(l), "route_id": l.get("route_id"),
            "origin": c.get("origin_name") or c.get("origin_id") or "—",
            "dest": c.get("dest_name") or c.get("dest_id") or "—",
            "team": name(c.get("ipt")) or "No team", "section": c.get("section_id") or "",
            "material": c.get("material_type") or "—",
            # 11 Nov 2026 (CLOCS card C-F2): the vehicle's NAME, as the Driver sheet, the Lorry plan and the Look-ahead's
            # flags print it ("Artic Tipper (44t)"); the chips' short form ("Tipper (44t)") dropped the Artic
            "vehicle": _vehicle_name(c) or "—",
            "qty": d.get("planned_qty"), "unit": l.get("unit") or c.get("unit") or "",
            "typed": d.get("status") == "edited",
            "tonnes": f.get("tonnes"), "loads": f.get("trips") or 0,
            "lorries": f.get("vehicles") if c.get("baked") else None, "routed": bool(c.get("baked")),
            "week_status": (l.get("week") or {}).get("status"),
            "flag": _day_flag_word(flags[0]) if flags else None, "more": len({x.get("code") for x in flags}) - 1 if flags else 0,
            "codes": [x.get("code") for x in flags],
            # the flag's own sentence already names the route's places, so it is printed as it is (team ids in words)
            "flag_texts": [f"{_day_flag_word(x)}: {name(x.get('text') or '')}" for x in flags],
            # 5 Nov 2026 (task 0d-2): the busy-hours road the line's lorries take, setting off in those hours
            "busy": day_sheet_busy(c),
        })
        if "site" in l:          # 25 Nov 2026 (task C2): the line's site (task A's rule), for the sheet's grouping
            out[-1].update(site=l.get("site"), ipt=c.get("ipt"))
    out.sort(key=lambda r: (-(r["tonnes"] or 0), str(r["route_id"])))
    return out


def day_sheet_busy(ctx):
    """5 Nov 2026 (task 0d-2): "Busy hours: Alt 2, weekdays 16:00–19:00" for a line whose route has a busy-hours road
    in use (the line context's busy_hours, derived.line_context), else None."""
    opts = ((ctx or {}).get("busy_hours") or {}).get("options") or []
    if not opts:
        return None
    return "; ".join(f"Peak hours: Alt {o['alt']}, weekdays {o['from']}–{o['to']}" for o in opts)


def day_sheet_pours(page, day):
    """
    29 Oct 2026 (task 3a): the day's pours for the Day sheet's "Pours today" block — the page's own pours (the lines the
    caller can see) on `day`, decorated (pours.decorate: the figures and the flags), earliest first.
    """
    ids = [p["id"] for p in (page.get("pours") or []) if p.get("pour_date") == day]
    if not ids:
        return []
    import pours as _pours
    rows = [r for r in (_pours.get_pour(i) for i in ids) if r]
    return sorted(_pours.decorate(rows), key=lambda p: (p["start"], p["id"]))


def day_sheet_totals(rows):
    routed = [r for r in rows if r["routed"]]
    return {"lines": len(rows), "tonnes": sum(r["tonnes"] or 0 for r in rows), "loads": sum(r["loads"] for r in rows),
            "lorries": sum(r["lorries"] or 0 for r in routed) if routed else None, "routed": len(routed),
            "flagged": sum(1 for r in rows if r["flag"]),
            "confirmed": bool(rows) and all(r["week_status"] == "confirmed" for r in rows),
            # 11 Nov 2026 (CLOCS card C-F2): how many of the day's lines are confirmed, for "18 of 22 lines confirmed"
            "n_confirmed": sum(1 for r in rows if r["week_status"] == "confirmed")}


#: 11 Nov 2026 (CLOCS card C-F2): the Day sheet's corner for a part-confirmed day, in the screens' amber text grade
WARN_TEXT_RGB = (0xB4 / 255, 0x53 / 255, 0x09 / 255)


def day_sheet_stamp(tot):
    """11 Nov 2026 (CLOCS card C-F2, John's yes): the Day sheet's top-right word and its colour. "CONFIRMED" (navy) when
    every line of the day is, "DRAFT · not confirmed" (red) when none is, else "DRAFT · 18 of 22 lines confirmed" (red):
    the sheet printed DRAFT while 18 of its 22 lines were confirmed. 30 Nov 2026 (Q-P7, John's "Yes, as recommended"): one
    stamp on the four Look-ahead papers, "DRAFT · …" with a middle dot in red; a part-confirmed day is still a draft (it
    was "18 of 22 lines confirmed" in amber, and "DRAFT - not confirmed" with a hyphen)."""
    n, k = tot.get("lines") or 0, tot.get("n_confirmed") or 0
    if tot.get("confirmed"):
        return "CONFIRMED", NAVY_RGB
    if k <= 0:
        return "DRAFT · not confirmed", RED_RGB
    return f"DRAFT · {k} of {n} lines confirmed", RED_RGB


def day_sheet_not_confirmed_words(tot):
    """The closing sentence's part about confirmation (C-F2): the whole week, none, or how many lines can still change."""
    n, k = tot.get("lines") or 0, tot.get("n_confirmed") or 0
    if tot.get("confirmed"):
        return "This week is confirmed. "
    if k <= 0:
        return "This week is not confirmed yet: the plan can still change. "
    left = n - k
    return f"{left} line{' is' if left == 1 else 's are'} not confirmed yet: {'it' if left == 1 else 'they'} can still change. "


def build_day_sheet_pdf(page, day):
    """
    One weekday of the open Look-ahead week on one A4 portrait page (D9: "Day sheet yes"; mockup 10): the day's lines
    with places, team, material, vehicle, the plan, tonnes, loads and lorries, each line's most serious flag (a flag,
    never a stop), the totals, and the flags spelt out. Built from the same read the page shows (lookahead.page), on
    the shared page_frame: the tenant's demo notice is on the page whenever the tenant carries one. Long days run on
    to a second page rather than shrink the type below 7 pt.
    """
    if rl_canvas is None:
        raise RuntimeError("reportlab is not installed: " + MISSING.get("pdf", ""))
    buf = io.BytesIO()
    W, H = A4
    lm = rm = 12 * mm
    top, bottom = (27 if _demo_notice() else 22) * mm, 14 * mm
    usable = W - lm - rm
    rows = day_sheet_rows(page, day)
    tot = day_sheet_totals(rows)
    d = datetime.date.fromisoformat(day)
    day_words = f"{d:%A} {d.day} {d:%B %Y}"
    title = f"{_tenant_name()} · day sheet · {d:%a} {d.day} {d:%b %Y}"
    on_page = page_frame(W, H, lm, rm, _pdf_safe(title), rule_y=H - 9 * mm, title_font=("Helvetica-Bold", 13),
                         title_y=H - 15 * mm,
                         right=(day_sheet_stamp(tot)[0], "Helvetica-Bold", 9, day_sheet_stamp(tot)[1]),
                         sub=("Day sheet · not a delivery note · planning payloads, not plated", "Helvetica", 8, GREY,
                              H - 19.5 * mm),
                         notice=((_pdf_safe(_demo_notice()), "Helvetica-Bold", 8.5, DEMO_FG_RGB, H - 24.5 * mm)
                                 if _demo_notice() else None),
                         foot=("Wayscope · " + _pdf_safe(_tenant_name()), "Helvetica", 7, GREY))
    doc = frame_doc(buf, W, H, lm, rm, top, bottom, title, on_page)

    st = ParagraphStyle("b", fontName="Helvetica", fontSize=8, leading=9.6)
    st_h = ParagraphStyle("h", parent=st, fontName="Helvetica-Bold", fontSize=7.5, leading=9, textColor=colors.Color(*NAVY_RGB))
    st_hr = ParagraphStyle("hr", parent=st_h, alignment=2)
    st_r = ParagraphStyle("r", parent=st, alignment=2)
    st_grey = ParagraphStyle("g", parent=st, fontSize=7.5, leading=9.5, textColor=colors.Color(*GREY))
    st_day = ParagraphStyle("d", parent=st, fontName="Helvetica-Bold", fontSize=15, leading=18, textColor=colors.Color(*NAVY_RGB))
    st_figs = ParagraphStyle("f", parent=st, fontSize=10, leading=13)
    st_navy = ParagraphStyle("n", parent=st, fontName="Helvetica-Bold", fontSize=10, leading=12, textColor=colors.Color(*NAVY_RGB))
    st_red = ParagraphStyle("rd", parent=st, fontSize=8, leading=10, textColor=colors.Color(*RED_RGB))

    def P(txt, style=st):
        return Paragraph(str(txt), style)

    def E(v):
        return _pdf_safe(v).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    story = [P(E(day_words) + (" · today" if day == page.get("today") else ""), st_day), Spacer(1, 1.5 * mm)]
    lor = ("—" if tot["lorries"] is None else _n(tot["lorries"]))
    lor_note = (f" (the {tot['routed']} routed lines)" if tot["lorries"] is not None and tot["routed"] < tot["lines"] else "")
    story.append(P(f"<b>{tot['lines']}</b> line{'' if tot['lines'] == 1 else 's'} · <b>{_n(tot['tonnes'])} t</b> · "
                   f"<b>{_n(tot['loads'])}</b> loads, each a delivery there and back · <b>{lor}</b> lorries{lor_note}"
                   + (f" · {tot['flagged']} flagged" if tot["flagged"] else ""), st_figs))
    story.append(Spacer(1, 3 * mm))

    # 29 Oct 2026 (task 3a): the day's concrete pours, above the lines — the gate and the pour supervisor read one block
    pl = day_sheet_pours(page, day)
    if pl:
        import pours as _pours
        ph = [P(x, st_h) for x in ("POUR", "SITE / GATE", "START TO END", "M3 / RATE", "MIXERS", "GAP", "FIRST LOADS",
                                   "FLAG")]
        pdata = [ph]
        for p in pl:
            f = p.get("figures") or {}
            word = DAY_FLAG_WORD.get(_pours.worst_flag(p.get("flags"))) if p.get("flags") else None
            mix = "—" if not f else (f"{f['booked']} of {f['needed']}" if f.get("booked") and f["booked"] < f["needed"]
                                     else f"{f['needed']} needed")
            pdata.append([P(E(p.get("place") or p["id"])),
                          P(E(p.get("dest_name") or "—") + (f"<br/><font size=6.5 color='#64748B'>{E(p['gate_name'])}</font>"
                                                            if p.get("gate_name") else "")),
                          P(f"{E(p['start'])} to {E(f.get('ends') or '—')}"),
                          P(f"{_n(p['m3'])} m3<br/><font size=6.5 color='#64748B'>{_n(p['rate_m3h'])} an hour</font>"),
                          P(E(mix)), P("—" if not f else f"{int(round(f['real_gap']))} min"),
                          P("—" if not f else f"{E(f['first_loads'])} at the plant"),
                          P(("<font color='#DC2626'><b>" + E(word) + "</b></font>") if word else "—")])
        pw = [30 * mm, 30 * mm, 24 * mm, 20 * mm, 17 * mm, 13 * mm, 26 * mm]
        pw.append(usable - sum(pw))
        pt = LongTable(pdata, colWidths=pw, repeatRows=1)
        pt.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F1F5F9")),
            ("LINEBELOW", (0, 0), (-1, 0), 0.8, colors.Color(*NAVY_RGB)),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LINEBELOW", (0, 1), (-1, -1), 0.4, colors.Color(0.85, 0.87, 0.9)),
            ("TOPPADDING", (0, 0), (-1, -1), 2.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5),
            ("LEFTPADDING", (0, 0), (-1, -1), 3), ("RIGHTPADDING", (0, 0), (-1, -1), 3),
        ]))
        story.append(KeepTogether([P("Pours today", st_navy), Spacer(1, 1 * mm), pt]))
        texts = [f"{p.get('place') or p['id']}: {x['text']}" for p in pl for x in (p.get("flags") or [])]
        story += [P(E(t), st_red) for t in texts[:DAY_FLAGS_SHOWN]]
        story.append(Spacer(1, 3 * mm))

    team_word = E((_tenant().get("team_label") or "Team"))
    # the PLAN column only when a line is planned in another unit than tonnes (in tonnes it repeats TONNES)
    plan_col = any(r["unit"] not in ("t", "") or r["typed"] for r in rows)
    if rows:
        head = [P("FROM / TO", st_h), P(team_word.upper(), st_h), P("MATERIAL / VEHICLE", st_h)]
        head += [P("PLAN", st_hr)] if plan_col else []
        head += [P("TONNES", st_hr), P("LOADS", st_hr), P("LORRIES", st_hr), P("FLAG", st_h)]
        data = [head]
        # 25 Nov 2026 (task C2, Q6): the day's lines under their site, heaviest first within it, the out lines last; a
        # ruled heading and a sub-total a site, so a gatehouse reads its own block. An older page: one list as before.
        groups = site_groups(rows)
        name_of = _team_namer()
        site_rows, sub_rows = [], []
        ncol = len(head)

        def ends(r):
            if groups is None:
                return f"<b>{E(r['origin'])}</b> to <b>{E(r['dest'])}</b>"
            if site_is_out(r):
                return f"<font color='#64748B'>Out, to</font> <b>{E(r['dest'])}</b>"
            return f"<font color='#64748B'>From</font> <b>{E(r['origin'])}</b>"

        def site_sub(site, srows):
            n = len(srows)
            routed = [r for r in srows if r["routed"]]
            out_t = sum(r["tonnes"] or 0 for r in srows if site_is_out(r))
            return ([P(f"<b>{E(site_name(site))}</b> · {n} line{'' if n == 1 else 's'}"
                       + (f" · {_n(out_t)} t out" if out_t > 0 else "")), "", ""]
                    + ([""] if plan_col else [])
                    + [P(f"<b>{_n(sum(r['tonnes'] or 0 for r in srows))}</b>", st_r),
                       P(f"<b>{_n(sum(r['loads'] for r in srows))}</b>", st_r),
                       P(f"<b>{_n(sum(r['lorries'] or 0 for r in routed)) if routed else '—'}</b>", st_r), ""])

        ordered = []
        for site, srows in (groups or [(None, rows)]):
            if groups is not None:
                site_rows.append(len(data) + len(ordered))
                ordered.append(("site", site, srows))
            ordered += [("line", None, r) for r in srows]
            if groups is not None:
                sub_rows.append(len(data) + len(ordered))
                ordered.append(("sub", site, srows))
        for kind, site, r in ordered:
            if kind == "site":
                data.append([P(f"<b><font size=10>{E(site_name(site))}</font></b>   <font color='#64748B'>"
                               f"{E(site_heading_words(site, r, name_of))}</font>")] + [""] * (ncol - 1))
                continue
            if kind == "sub":
                data.append(site_sub(site, r))
                continue
            plan = f"{_n(r['qty'], 1 if r['unit'] != 't' else 0)} {E(r['unit'])}".strip()
            sub = " · ".join(x for x in (r["route_id"], r["section"]) if x)
            row = [P(ends(r)
                     + (f"<br/><font size=6.5 color='#1D4ED8'>{E(r['busy'])}</font>" if r.get("busy") else "")),
                   P(E(r["team"]) + (f"<br/><font size=6.5 color='#64748B'>{E(sub)}</font>" if sub else "")),
                   P(E(r["material"]) + f"<br/><font size=6.5 color='#64748B'>{E(r['vehicle'])}</font>")]
            row += [P(plan + (" †" if r["typed"] else ""), st_r)] if plan_col else []
            row += [P("—" if r["tonnes"] is None else _n(r["tonnes"]), st_r),
                    P(_n(r["loads"]), st_r),
                    P("—" if r["lorries"] is None else _n(r["lorries"]), st_r),
                    P(("<font color='#DC2626'><b>" + E(r["flag"]) + "</b></font>" + (f" +{r['more']}" if r["more"] > 0 else ""))
                      if r["flag"] else "—")]
            data.append(row)
        data.append([P(f"<b>Total</b> · {tot['lines']} line{'' if tot['lines'] == 1 else 's'}"), "", ""]
                    + ([""] if plan_col else [])
                    + [P(f"<b>{_n(tot['tonnes'])}</b>", st_r), P(f"<b>{_n(tot['loads'])}</b>", st_r), P(f"<b>{lor}</b>", st_r), ""])
        # FLAG keeps at least ~27 mm ("ROAD LIMIT +1" on one line): the places and the material give way to PLAN
        widths = ([48 * mm, 22 * mm, 34 * mm, 15 * mm] if plan_col else [55 * mm, 22 * mm, 37 * mm]) + [14 * mm, 12 * mm, 14 * mm]
        widths.append(usable - sum(widths))
        t = LongTable(data, colWidths=widths, repeatRows=1)
        t.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F1F5F9")),
            ("LINEBELOW", (0, 0), (-1, 0), 0.8, colors.Color(*NAVY_RGB)),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LINEBELOW", (0, 1), (-1, -2), 0.4, colors.Color(0.85, 0.87, 0.9)),
            ("TOPPADDING", (0, 0), (-1, -1), 2.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5),
            ("LEFTPADDING", (0, 0), (-1, -1), 3), ("RIGHTPADDING", (0, 0), (-1, -1), 3),
            ("BACKGROUND", (0, -1), (-1, -1), colors.Color(*BAND)),
            ("LINEABOVE", (0, -1), (-1, -1), 0.8, colors.Color(*NAVY_RGB)),
        ]
            # 25 Nov 2026 (task C2): a site's heading one ruled row across the sheet, kept with its first line; its
            # sub-total a quiet grey row
            + [x for i in site_rows for x in (("SPAN", (0, i), (-1, i)), ("LINEABOVE", (0, i), (-1, i), 0.8, colors.Color(*NAVY_RGB)),
                                               ("TOPPADDING", (0, i), (-1, i), 5), ("NOSPLIT", (0, i), (-1, i + 1)))]
            + [x for i in sub_rows for x in (("SPAN", (0, i), (2, i)), ("BACKGROUND", (0, i), (-1, i), colors.Color(*SITE_SUB_RGB)))]))
        story.append(t)
    else:
        story.append(P("Nothing is planned on this day: no approved line has a quantity or a load on it.", st_grey))
    story.append(Spacer(1, 4 * mm))

    # NOT ROUTED is counted, not spelt out: its sentence is the server's working note, and the LORRIES column already
    # shows "—" for those lines
    texts = []
    for r in rows:
        for x in r["flag_texts"]:
            if x not in texts and not x.startswith(DAY_FLAG_WORD["UNBAKED"] + ":"):
                texts.append(x)
    # one count per kind of flag (lines carrying it), then the first sentences: a busy day keeps to one page
    kinds = {}
    for r in rows:
        for w in {x.split(":", 1)[0] for x in r["flag_texts"]}:
            kinds[w] = kinds.get(w, 0) + 1
    fl = [P("Flags (a flag, never a stop)", st_navy)]
    if kinds:
        fl.append(P(" · ".join(f"<b>{E(w)}</b> on {n} line{'' if n == 1 else 's'}"
                               for w, n in sorted(kinds.items(), key=lambda kv: (-kv[1], kv[0]))), st))
    fl += [P(E(x), st_red) for x in texts[:DAY_FLAGS_SHOWN]] or [P("none on these lines", st_grey)]
    if len(texts) > DAY_FLAGS_SHOWN:
        fl.append(P(f"+{len(texts) - DAY_FLAGS_SHOWN} more: every flag is in the Look-ahead and its week sheet", st_grey))
    # 17 Oct 2026: the gate figures are planned, not observed — the limit under the flags, as the week's PDF and XLSX
    if any(c in ("GATE_OVER", "GATE_NEAR") for r in rows for c in r["codes"]):
        fl.append(P(E(GATE_LIMIT), st_grey))
    story.append(KeepTogether(fl))
    story.append(Spacer(1, 2 * mm))
    # 11 Nov 2026 (CLOCS card C-F1): the limit sentences name no supplier now; the credit goes at the sheet's foot
    import limits as _limits
    _lim_credit = _limits.credit_for(sorted({r["route_id"] for r in rows if "LIMIT" in r["codes"]}))

    story.append(P("Loads are loaded trips: each is one delivery, there and back. Lorries are the vehicles the day "
                   "needs from each route's worked-out cycle (none where the route is not worked out yet). † = typed by hand. "
                   "Planning figures, not plated weights. Road restrictions are the stored check, not re-read for this sheet. "
                   + day_sheet_not_confirmed_words(tot)
                   + "Made from the Look-ahead on " + datetime.date.today().isoformat() + "."
                   + (" " + E(_lim_credit) if _lim_credit else ""), st_grey))
    doc.build(story)
    return buf.getvalue()


# ------------------------------------------------------------------ carbon summary (11 Oct 2026)
def _pdf_safe(s):
    """Helvetica's WinAnsi set has no arrow: route words read "A to B" on paper."""
    return str(s if s is not None else "").replace("→", "to")


def build_carbon_pdf(sc, commentary=None, generated=None):
    """
    After the show (notes/carbon-ui-1011 item 11): the Carbon page's one-page summary for the file —
    the approved plan beside the alternative, the decisions in words and ranked, what the figures
    count, and a Commentary box. Every figure is the scenario's own (carbon.scenario, the read the
    page shows); this draws, it never computes. Stamped on the page: a Wayscope planning estimate on
    the DESNZ 2026 basis, not Carbon Tool figures; the tenant's demo notice when it is set.
    """
    if rl_canvas is None:
        raise RuntimeError("reportlab is not installed: " + MISSING.get("pdf", ""))
    import carbon as _carbon
    buf = io.BytesIO()
    W, H = A4
    lm = rm = 14 * mm
    top, bottom = 30 * mm, 14 * mm
    usable = W - lm - rm
    when = generated or datetime.datetime.now(datetime.timezone.utc).strftime("%d %b %Y")
    title = f"{_tenant_name()} · Carbon planner summary"
    stamp = _carbon.SUMMARY_STAMP
    notice = _demo_notice()

    # 12 Oct 2026 (the bulletin, review §2.6): the portrait frame, now page_frame() — the bulletin
    # draws the same one with its own words
    on_page = page_frame(W, H, lm, rm, _pdf_safe(title), rule_y=H - 9 * mm, title_font=("Helvetica-Bold", 13),
                         title_y=H - 15 * mm, right=(f"Generated {when}", "Helvetica", 8, GREY),
                         sub=(stamp, "Helvetica-Bold", 9, RED_RGB, H - 20.5 * mm),
                         notice=((_pdf_safe(notice), "Helvetica-Bold", 8.5, DEMO_FG_RGB, H - 25 * mm) if notice else None),
                         foot=(stamp, "Helvetica", 7, GREY))
    doc = frame_doc(buf, W, H, lm, rm, top, bottom, title, on_page)
    st = ParagraphStyle("b", fontName="Helvetica", fontSize=8.5, leading=10.5)
    st_r = ParagraphStyle("r", parent=st, alignment=2)
    st_h = ParagraphStyle("h", parent=st, fontName="Helvetica-Bold", fontSize=8, leading=10, textColor=colors.white)
    st_hr = ParagraphStyle("hr", parent=st_h, alignment=2)
    st_sec = ParagraphStyle("sec", parent=st, fontName="Helvetica-Bold", fontSize=10, leading=13, spaceBefore=4,
                            textColor=colors.Color(*NAVY_RGB))
    st_grey = ParagraphStyle("g", parent=st, fontSize=7.5, leading=9.5, textColor=colors.Color(*GREY))

    def E(v):
        return _pdf_safe(v).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    def P(txt, style=st):
        return Paragraph(str(txt), style)

    def t1(v):
        return "no data" if v is None else _n(v, 1)

    def moved(v):
        if v is None:
            return "no data"
        return (f"{_n(-v, 1)} tCO2e lower" if v < -0.0005 else f"{_n(v, 1)} tCO2e higher" if v > 0.0005 else "no change")

    def loads(n):
        return "" if not n else (f"{_n(-n)} fewer lorry loads" if n < 0 else f"{_n(n)} more lorry loads")

    def lkm(km):
        if km is None or abs(km) < 0.5:
            return ""
        return f"{_n(abs(_dist(km)))} {'fewer' if km < 0 else 'more'} lorry-{_du()}"

    def grid(data, widths, right_from=1):
        t = LongTable(data, colWidths=widths, repeatRows=1)
        t.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.Color(*NAVY_RGB)),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LINEBELOW", (0, 0), (-1, -1), 0.4, colors.Color(0.85, 0.87, 0.9)),
            ("BOX", (0, 0), (-1, -1), 0.6, colors.Color(0.75, 0.78, 0.83)),
            ("TOPPADDING", (0, 0), (-1, -1), 2.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5),
            ("LEFTPADDING", (0, 0), (-1, -1), 4), ("RIGHTPADDING", (0, 0), (-1, -1), 4)]))
        return t

    B = sc.get("baseline") or {}
    A = (sc.get("alternatives") or [None])[0]
    bt, at = B.get("totals") or {}, (A or {}).get("totals") or {}
    bs, as_ = B.get("stages") or {}, (A or {}).get("stages") or {}
    bf, af = B.get("fleet") or {}, (A or {}).get("fleet") or {}

    def alt(v):
        return v if A else "no alternative"

    story = []
    # 1. the approved plan and the alternative
    story.append(P("The approved plan and the alternative", st_sec))
    stage = lambda s: f"{t1(s.get('A1-A3'))} · {t1(s.get('A4'))} · {t1(s.get('A5'))}"
    rows = [[P("tCO2e", st_h), P("Approved plan", st_hr), P("Alternative", st_hr)],
            [P("<b>Total</b>"), P(f"<b>{t1(bt.get('total_t'))}</b>", st_r), P(f"<b>{alt(t1(at.get('total_t')))}</b>", st_r)],
            [P("Material"), P(t1(bt.get("material_t")), st_r), P(alt(t1(at.get("material_t"))), st_r)],
            [P("Transport"), P(t1(bt.get("transport_t")), st_r), P(alt(t1(at.get("transport_t"))), st_r)],
            [P("Waste disposal"), P(t1(bt.get("disposal_t")), st_r), P(alt(t1(at.get("disposal_t"))), st_r)],
            [P("By life-cycle module: A1–A3 · A4 · A5"), P(stage(bs), st_r), P(alt(stage(as_)), st_r)],
            [P("Transport well-to-wheel (adds producing the fuel or electricity; not in the total)"),
             P(t1(bt.get("transport_wtw_t")), st_r), P(alt(t1(at.get("transport_wtw_t"))), st_r)],
            [P("Lorry loads (deliveries)"), P(_n(bf.get("trips")), st_r), P(alt(_n(af.get("trips"))), st_r)],
            [P("Lorries needed in the busiest month"), P(_n(bf.get("lorries_peak")), st_r), P(alt(_n(af.get("lorries_peak"))), st_r)]]
    story.append(grid(rows, [usable * 0.52, usable * 0.24, usable * 0.24]))
    if A:                                    # full width, so the change reads as one line, not a wrapped cell
        ch = [moved(A.get("delta_t")) + (f" ({abs(A['delta_pct']):.1f}%)" if A.get("delta_pct") is not None and abs(A.get("delta_t") or 0) > 0.0005 else "")]
        ch += [x for x in (loads(A.get("delta_trips")), lkm(A.get("delta_vkm_km"))) if x]
        story.append(Spacer(1, 1.5 * mm))
        story.append(P("<b>Change against the approved plan: " + E(" · ".join(ch)) + "</b>"))

    # 2. the decisions, in words and ranked
    story.append(P("The decisions in the alternative", st_sec))
    words = (A or {}).get("lever_words") or []
    if words:
        for w in words:
            story.append(P("• " + E(w)))
    else:
        story.append(P("No alternative chosen: this summary shows the approved plan only.", st_grey))
    drivers = (A or {}).get("drivers") or []
    if drivers:
        story.append(P("Which decisions change carbon most, each on its own", st_sec))
        dr = [[P("Decision", st_h), P("tCO2e", st_hr), P("Lorry loads", st_hr), P(f"Lorry-{_du()}", st_hr)]]
        for d in drivers:
            dr.append([P(E(d.get("label"))), P(E(moved(d.get("delta_t"))) + (f" ({abs(d['delta_pct']):.1f}%)" if d.get("delta_pct") is not None else ""), st_r),
                       P(E(loads(d.get("delta_trips")) or "no change"), st_r), P(E(lkm(d.get("delta_vkm_km")) or "no change"), st_r)])
        story.append(grid(dr, [usable * 0.34, usable * 0.24, usable * 0.21, usable * 0.21]))
        it = A.get("interaction_t") or 0
        story.append(P("The decisions do not affect each other here: together they come to the sum of each on its own."
                       if abs(it) < 0.0005 else
                       f"Together, the result is {_n(abs(it), 1)} tCO2e {'lower' if it < 0 else 'higher'} than adding up each decision on its own.",
                       st_grey))

    # 3. what the figures count
    sw = sc.get("scope_words") or {}
    fl = bt.get("flags") or {}
    unrouted = (bt.get("lines") or 0) - (bt.get("baked_lines") or 0)
    out = [x for x in (
        f"{unrouted} plan line{'s have' if unrouted != 1 else ' has'} no route distance yet: transport not counted" if unrouted > 0 else "",
        f"{_n(bt.get('material_excluded_tonnes'))} t has no Government production factor: making it is not counted" if (bt.get("material_excluded_tonnes") or 0) > 0 else "",
        f"{fl.get('RETURN_NOT_BAKED')} plan lines have no return route distance: loaded leg only" if fl.get("RETURN_NOT_BAKED") else "",
        f"{fl.get('NO_DISPOSAL_FACTOR')} plan lines have no Government disposal factor: disposal not counted" if fl.get("NO_DISPOSAL_FACTOR") else "",
        f"{bt.get('wtw_lines_out')} plan lines' lorries have no published well-to-tank row" if bt.get("wtw_lines_out") else "",
    ) if x]
    story.append(P("What these figures count", st_sec))
    for k, lab in (("counts", "Counts"), ("not_counted", "Does not count"), ("factors", "Factors")):
        story.append(P(f"<b>{lab}:</b> " + E(sw.get(k) or "")))
    story.append(P("<b>Left out here:</b> " + (E("; ".join(out)) if out else "nothing: every plan line is counted in full.")))

    # 4. the commentary, as typed (escaped), or a box to write in
    story.append(P("Commentary", st_sec))
    txt = (commentary or "").strip()
    body = P(E(txt).replace(chr(10), "<br/>")) if txt else P("", st)
    box = LongTable([[body]], colWidths=[usable], rowHeights=[None if txt else 28 * mm])
    box.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), 0.6, colors.Color(0.75, 0.78, 0.83)),
                             ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                             ("LEFTPADDING", (0, 0), (-1, -1), 5), ("RIGHTPADDING", (0, 0), (-1, -1), 5)]))
    story.append(box)
    story.append(Spacer(1, 3 * mm))

    # 5. the footer lines
    ft = [P("<b>Planning estimates. Not a National Highways Carbon Tool return.</b> Figures are rounded, so the parts may "
            "not add exactly to the total.", st_grey),
          P(f"Computed on request from the {E((sc.get('status') or 'Approved').lower())} forecast; nothing is stored. The "
            "commentary is printed as typed and is not saved. Each factor's source, year and status is on the Carbon page.", st_grey)]
    if notice:
        ft.insert(0, P(f'<font color="#{DEMO_FG_HEX}"><b>' + E(notice) + "</b></font>", st_grey))
    story.append(KeepTogether(ft))
    doc.build(story)
    return buf.getvalue()


def _index_date_label(cost):
    """The word for the index's date: "Bulletin date" only where the series IS a bulletin
    (the EU Weekly Oil Bulletin); "Published" for DESNZ; "Index date" for a typed figure
    or an unknown provider. 29 Sep 2026 first look: the GB XLSX said "Bulletin date"."""
    country = (cost.get("fuel") or {}).get("country") or ""
    try:
        import fuel as _fuel
        prov = _fuel.provider_public(country)
    except Exception:
        prov = None
    key = (prov or {}).get("key") or ""
    if key == "eu_bulletin":
        return "Bulletin date"
    if key == "desnz":
        return "Published (week ending)"
    return "Index date"


def _index_attribution(cost):
    """What the diesel index IS: the country's provider series (typed or fetched) — the EU
    bulletin for EU-27, DESNZ weekly road fuel prices for GB — or a typed national figure
    for a country with no series (and for a tenant with no country)."""
    if not cost.get("index_source"):
        return ""
    country = (cost.get("fuel") or {}).get("country") or ""
    typed = cost.get("index_source") == "manual"
    try:
        import fuel as _fuel
        prov = _fuel.provider_public(country)
    except Exception:
        prov = None
    if prov:
        return prov["label"] + (" — typed" if typed else "")
    return "typed — no automatic diesel series for this country"


def _fuel_line(page):
    """One footer line naming the diesel index the sheet's € + BAF used — or that none did."""
    cost = page.get("costing") or {}
    fu = cost.get("fuel") or {}
    if cost.get("index_eur_per_l") is None:
        return "Diesel index: not available (no index row for this country and nothing typed)."
    cur = _cur()
    _c = cost.get('fuel', {}).get('country') or '—'
    s = (f"Diesel {'(no country)' if _c == '--' else _c} {cur}{cost['index_eur_per_l']:.3f}/L, "
         f"dated {cost.get('index_bulletin_date') or '—'} ({_index_attribution(cost)}).")
    if cost.get("baf_pct") is not None:
        s += (f" BAF {cost['baf_pct'] * 100:+.2f} % = (index / base {cur}{fu.get('baf_base_eur_per_l'):.3f} of "
              f"{fu.get('baf_base_bulletin_date') or '—'} − 1) × {fu.get('share_pct'):g} % fuel share.")
    else:
        s += f" No BAF applied ({cost.get('baf_reason') or 'not set up'})."
    return s


class _Caption(Flowable):
    """The line under the map — written AFTER the map has drawn, so it can say which
    map it was (Mapbox tiles or the schematic)."""
    def __init__(self, page, map_flowable, style):
        Flowable.__init__(self)
        self.page, self.mp, self.style = page, map_flowable, style
        self.height = 4.5 * mm

    def wrap(self, aw, ah):
        self.width = aw
        return aw, self.height

    def draw(self):
        n_routes = len({l.get("route_id") for l in self.page.get("commit", {}).get("lines", [])})
        kind = self.mp.kind
        if kind == "schematic" and not getattr(self.mp, "n_drawn", 1):
            tail = " · no baked route to draw — bake the network for the map"
        elif kind == "schematic":
            tail = " · schematic from the baked geometry (no map tiles — Mapbox could not be reached)"
        else:
            tail = " · map " + basemap.credit()
        txt = f"Routes this week: {n_routes}" + tail
        self.canv.setFont("Helvetica", 7.5)
        self.canv.setFillColorRGB(*GREY)
        self.canv.drawString(0, 1 * mm, txt)


# ------------------------------------------------------------------ the monthly bulletin (C4, 12 Oct 2026)
# Review §2.6 / mockup 9. The view model is bulletin_doc.sheet() — the SAME one the HTML page
# renders — so every figure here is already formatted; this draws, it never computes.
# The print treatment (colour-system-1010.md): routes and bars in the plan blue as a solid edge
# with its light tint inside, labels in ink; a planning flag dashed in the cap red with its word;
# local controls amber.
def _BF(kind):
    """13 Oct 2026 (W15): the bulletin's fonts — Inter (brand_pdf.fonts), Helvetica only if the files are missing."""
    import brand_pdf
    return brand_pdf.fonts()[kind]


def _co2_pdf(s):
    """
    14 Oct 2026 (the user took the recommendation): the bulletin PDFs print CO₂e with the subscript, as the page does.
    Inter has U+2082 (all three files); Helvetica's WinAnsi set does not, so the fallback keeps CO2e rather than a box.
    """
    import brand_pdf
    s = str(s if s is not None else "")
    return s.replace("CO₂e", "CO2e") if brand_pdf.fonts()["fallback"] else s.replace("CO2e", "CO₂e")


PLAN_BLUE_HEX = "4A72C9"
PLAN_BLUE_RGB = (0x4A / 255, 0x72 / 255, 0xC9 / 255)
PLAN_TINT_RGB = (0xD7 / 255, 0xE0 / 255, 0xF3 / 255)
AMBER_HEX = "D97706"
AMBER_RGB = (0xD9 / 255, 0x77 / 255, 0x06 / 255)


_SIZING = threading.local()             # a sizing pass: page fit only, no basemap fetched


class _sizing:
    """`with _sizing():` builds without fetching a basemap. The map's box is the same size either way, so the page fit is
    found on schematic passes and the basemap is fetched ONCE, for the final build."""
    def __enter__(self):
        _SIZING.on = True

    def __exit__(self, *a):
        _SIZING.on = False


def _basemap_box(points, w_pt, h_pt, pad_px=40, reserve_right_pt=0, style=None):
    """14 Oct 2026: the view and basemap PNG for a box of w_pt × h_pt (basemap.py), and the box projection (y up, points).
    (None, None, None) when there is no basemap — the caller draws its schematic — and on a sizing pass."""
    if getattr(_SIZING, "on", False):
        return None, None, None
    import basemap
    w_px = basemap.MAX_PX
    h_px = max(200, int(round(w_px * h_pt / w_pt)))
    v = basemap.view(points, w_px, h_px, pad_px, reserve_right_px=int(reserve_right_pt * w_px / w_pt))
    png = basemap.fetch(v, style=style)
    if not png:
        return None, None, None
    k = w_pt / v["w"]

    def P(lon, lat):
        x, y = basemap.project(v, lon, lat)
        return x * k, h_pt - y * k
    return v, png, P


BULLETIN_LINE_PX, BULLETIN_CASING_PX = 4, 6       # one width for every route (W11); the casing 2 px wider


def bulletin_doc_status(ok):
    """The status word's colour (bulletin_doc.STATUS_OK / STATUS_OVER), as reportlab's <font color> takes it."""
    import bulletin_doc
    return bulletin_doc.STATUS_OK if ok else bulletin_doc.STATUS_OVER


def _route_color(r):
    """A map route's Volume colour: the view model's `color`, else worked out from its lorry visits a day (`visits`),
    else from `a_day` in the organisation's count on the stops in that count (9 Nov 2026, 2.1-11b)."""
    import bulletin_doc
    if r.get("color"):
        return r["color"]
    if r.get("visits") is not None:
        return bulletin_doc.VOLUME_RAMP[bulletin_doc.volume_class(r["visits"])]
    return bulletin_doc.VOLUME_RAMP[bulletin_doc.volume_class(r.get("a_day"), bulletin_doc.volume_stops())]


def bulletin_doc_casing():
    import bulletin_doc
    return bulletin_doc.ROUTE_CASING.lstrip("#")


# 8 Nov 2026 (v2.1 item 2.1-2; John: "the same as whats on the map, green and orange … and if they use alternatives"):
# the no-month route map draws each leg as the public map does. Widths in page points.
# 27 Nov 2026 (claude/route-line-spec): the widths are the route-line table's (route_line_styles, surface "plan")
PLAN_LEG_W, PLAN_LEG_EDGE = _RLS.get("loaded_leg", "plan", "width"), _RLS.get("loaded_leg", "plan", "casing_extra")   # a leg and how much wider its white edge is
PLAN_LEG_OFFSET = _RLS.get("loaded_leg", "plan", "offset")    # each leg this far left of its own travel (both directions show)
PLAN_BUSY_W, PLAN_BUSY_EDGE = _RLS.get("peak_hours_road", "plan", "width"), _RLS.get("peak_hours_road", "plan", "casing_extra")   # the busy-hours road: thinner, a white edge
PLAN_DIV_HALO_W, PLAN_DIV_HALO_ALPHA = _RLS.get("way_round", "plan", "width"), _RLS.get("way_round", "plan", "opacity")   # the soft amber edge under a way round a closure
PLAN_CASING = _RLS.get("loaded_leg", "plan", "casing")       # the white edge under a leg
PLAN_KEYLINE, PLAN_KEYLINE_EXTRA = _RLS.get("loaded_leg", "plan", "keyline"), _RLS.get("loaded_leg", "plan", "keyline_extra")


def _plan_leg_colour(kind):
    import route_map_export as rme
    return {"laden": rme.LEG_LADEN, "empty": rme.LEG_EMPTY, "busy": rme.BUSY_ROAD}.get(
        kind.replace("diversion-", ""), rme.LEG_LADEN)


def _draw_plan_legs(c, legs, P):
    """The no-month plan's legs, bottom to top: the soft amber edge under each way round a closure, every white edge,
    the laden (dark blue) and empty (light blue) legs and the diversions' legs, each left of its own travel, then the busy-hours
    roads (thin plan blue with a white edge) on top."""
    import route_map_export as rme

    def path(pts):
        p = c.beginPath()
        p.moveTo(*pts[0])
        for q in pts[1:]:
            p.lineTo(*q)
        return p
    drawn = [(lg, path(_rs_offset([P(*q) for q in lg["coords"]], PLAN_LEG_OFFSET)))
             for lg in legs if len(lg.get("coords") or []) >= 2]
    c.saveState()
    c.setLineCap(1); c.setLineJoin(1)
    c.setStrokeColorRGB(*_hex_rgb(rme.DIVERSION_EDGE)); c.setStrokeAlpha(PLAN_DIV_HALO_ALPHA)
    c.setLineWidth(PLAN_DIV_HALO_W)
    for lg, p in drawn:
        if lg["kind"].startswith("diversion-"):
            c.drawPath(p, stroke=1, fill=0)
    c.setStrokeAlpha(1)
    road = [(lg, p) for lg, p in drawn if lg["kind"] != "busy"]
    busy = [(lg, p) for lg, p in drawn if lg["kind"] == "busy"]
    c.setStrokeColorRGB(*_hex_rgb(PLAN_CASING)); c.setLineWidth(PLAN_LEG_W + PLAN_LEG_EDGE)
    for _, p in road:
        c.drawPath(p, stroke=1, fill=0)
    c.setLineWidth(PLAN_LEG_W)
    for lg, p in road:
        c.setStrokeColorRGB(*_hex_rgb(_plan_leg_colour(lg["kind"])))
        c.drawPath(p, stroke=1, fill=0)
    for _, p in busy:
        c.setStrokeColorRGB(*_hex_rgb(PLAN_CASING)); c.setLineWidth(PLAN_BUSY_W + PLAN_BUSY_EDGE)
        c.drawPath(p, stroke=1, fill=0)
        c.setStrokeColorRGB(*_hex_rgb(rme.BUSY_ROAD)); c.setLineWidth(PLAN_BUSY_W)
        c.drawPath(p, stroke=1, fill=0)
    c.restoreState()


def _plan_leg_swatch(c, kind, x, y):
    """A key swatch for a leg kind: a short line as the map draws it, 16 pt wide."""
    import route_map_export as rme
    yy = y - 4.6
    c.saveState()
    c.setLineCap(1)
    if kind == "diversion":
        c.setStrokeColorRGB(*_hex_rgb(rme.DIVERSION_EDGE)); c.setStrokeAlpha(PLAN_DIV_HALO_ALPHA)
        c.setLineWidth(PLAN_DIV_HALO_W); c.line(x + 2, yy, x + 14, yy); c.setStrokeAlpha(1)
    w = PLAN_BUSY_W if kind == "busy" else PLAN_LEG_W
    c.setStrokeColorRGB(*_hex_rgb(PLAN_KEYLINE)); c.setLineWidth(w + PLAN_LEG_EDGE + PLAN_KEYLINE_EXTRA)    # a keyline so white reads
    c.line(x + 1, yy, x + 15, yy)
    c.setStrokeColorRGB(*_hex_rgb(PLAN_CASING)); c.setLineWidth(w + PLAN_LEG_EDGE)
    c.line(x + 1, yy, x + 15, yy)
    c.setStrokeColorRGB(*_hex_rgb(_plan_leg_colour("laden" if kind == "diversion" else kind))); c.setLineWidth(w)
    c.line(x + 1, yy, x + 15, yy)
    c.restoreState()


def _draw_bulletin_schematic(c, S, x, y, w, h, P=None):
    """The routes, shared sections, sites and controls in the box: over the basemap with its projection `P`, or — with
    no basemap — scaled into a framed box (bulletin_doc.projector), the schematic."""
    import bulletin_doc
    if P is None:
        c.setStrokeColorRGB(0.85, 0.85, 0.85); c.setLineWidth(0.5)
        c.rect(x, y, w, h, stroke=1, fill=0)
        proj = bulletin_doc.projector(bulletin_doc.map_points(S), w, h, 6 * mm)
        if proj is None:
            c.setFont(_BF("regular"), 8); c.setFillColorRGB(*GREY)
            c.drawString(x + 3 * mm, y + h / 2, "no route with a stored road route to draw this month")
            return
        P = lambda lon, lat: tuple(a + b for a, b in zip((x, y), proj(lon, lat)))
    c.setLineCap(1); c.setLineJoin(1)

    def line(r):
        path = c.beginPath()
        path.moveTo(*P(*r["coords"][0]))
        for p in r["coords"][1:]:
            path.lineTo(*P(*p))
        return path
    if S.get("legs") is not None:
        # 8 Nov 2026 (v2.1 item 2.1-2, "Approved routes, no month"): the legs as the public map draws them
        _draw_plan_legs(c, S["legs"], P)
    else:
        # W11: the casing under every route, then each route in its Volume colour at one width, quietest first
        c.setStrokeColorRGB(*_hex_rgb(bulletin_doc.ROUTE_CASING)); c.setLineWidth(_RLS.get("month_line", "bulletin", "casing_width"))
        for r in S["map_routes"]:
            c.drawPath(line(r), stroke=1, fill=0)
        c.setLineWidth(_RLS.get("month_line", "bulletin", "width"))
        for r in S["map_routes"]:
            c.setStrokeColorRGB(*_hex_rgb(r["color"]))
            c.drawPath(line(r), stroke=1, fill=0)
    # the shared sections on top, each casing then its summed colour (the map's road-load layer)
    for sct in S.get("map_sections") or []:
        c.setStrokeColorRGB(*_hex_rgb(_RLS.get("shared_section", "bulletin", "casing"))); c.setLineWidth(_RLS.get("shared_section", "bulletin", "casing_width"))
        c.drawPath(line(sct), stroke=1, fill=0)
        c.setStrokeColorRGB(*_hex_rgb(sct["color"])); c.setLineWidth(_RLS.get("shared_section", "bulletin", "width"))
        c.drawPath(line(sct), stroke=1, fill=0)
    pins = []
    for p in S["places"]:
        if p.get("at") and p.get("letter"):
            px, py = P(*p["at"])
            pins.append((px, py))
            c.setStrokeColorRGB(1, 1, 1); c.setLineWidth(0.8)
            c.setFillColorRGB(*NAVY_RGB); c.circle(px, py, 4.6, stroke=1, fill=1)
            c.setFillColorRGB(1, 1, 1); c.setFont(_BF("bold"), 7)
            c.drawCentredString(px, py - 2.5, p["letter"])
    if S.get("pin_names"):
        # 2 Nov 2026 (John, the CLP's regional plan): every place's NAME beside its letter, so the map reads without
        # the key. White halo so it reads on the basemap; to the right of the pin, or to the left near the right-hand
        # edge or the panel; a name that would sit on an earlier one steps below, then above.
        import route_map_export as rme
        right_edge = x + w - (rme.PANEL_W_MM * mm + 10 if P is not None else 0)
        taken = []
        c.setFont(_BF("bold"), 6.8)
        for p in S["places"]:
            if not (p.get("at") and p.get("letter") and (p.get("name") or "").strip()):
                continue
            px, py = P(*p["at"])
            label = _pdf_safe(p["name"].strip())[:40]
            tw = c.stringWidth(label, _BF("bold"), 6.8)
            lx = px + 7 if px + 7 + tw <= right_edge else px - 7 - tw
            lx = max(x + 2, min(lx, x + w - tw - 2))
            for ly in (py - 2.4, py - 11.6, py + 6.8):
                box = (lx - 1, ly - 1.5, lx + tw + 1, ly + 7)
                if not any(box[0] < t[2] and box[2] > t[0] and box[1] < t[3] and box[3] > t[1] for t in taken):
                    break
            taken.append(box)
            # the halo: the same string stroked in white (text render mode 1), then filled in navy over it — two
            # copies in the PDF's text, never nine shifted ones (pdftotext read those as "YYaarrdd")
            c.saveState()
            c.setStrokeColorRGB(1, 1, 1); c.setLineWidth(1.5); c.setLineJoin(1)
            t = c.beginText(lx, ly); t.setFont(_BF("bold"), 6.8); t.setTextRenderMode(1); t.textOut(label)
            c.drawText(t)
            c.restoreState()
            c.setFillColorRGB(*NAVY_RGB); c.setFont(_BF("bold"), 6.8)
            c.drawString(lx, ly, label)
    # 14 Oct 2026 (the publishing check): a control on a site covered its letter; it now steps off (up, then round
    # the clock) to the first clear spot, with a thin leader back to where it is
    for z in S["controls"]:
        if z.get("at"):
            ax, ay = P(*z["at"])
            # 11 Nov 2026 (card A-X3): a square 8.8 pt wide beside a 4.6 pt pin touched it at 11 pt apart (E on 2,
            # J on 4); the printed map keeps PDF_MARKER_CLEAR between centres, a clear gap
            px, py = bulletin_doc.control_spot(ax, ay, pins, clear=bulletin_doc.PDF_MARKER_CLEAR,
                                               step=bulletin_doc.PDF_MARKER_STEP, rings=2)
            if (px, py) != (ax, ay):
                c.setStrokeColorRGB(*AMBER_RGB); c.setLineWidth(0.8)
                c.line(ax, ay, px, py)
                c.setFillColorRGB(*AMBER_RGB); c.circle(ax, ay, 1.4, stroke=0, fill=1)
            pins.append((px, py))
            c.setStrokeColorRGB(1, 1, 1); c.setLineWidth(0.8)
            c.setFillColorRGB(*AMBER_RGB); c.rect(px - 4.4, py - 4.4, 8.8, 8.8, stroke=1, fill=1)
            c.setFillColorRGB(1, 1, 1); c.setFont(_BF("bold"), 7)
            c.drawCentredString(px, py - 2.5, str(z["n"]))


def _scale_bar(c, v, w_pt, h_pt):
    """14 Oct 2026: a scale bar, bottom right, on a basemap only (the schematic is not to scale): a round km length near
    24 mm (basemap.scale), clear of the basemap's own credit."""
    import basemap
    k = w_pt / v["w"]
    du = _du()                       # 10 Nov 2026 (finding 20): the organisation's unit
    km, px = basemap.scale(v, 24 * mm / k, unit=du)
    bar = px * k
    x1, y1 = w_pt - 6, 17
    x0 = x1 - bar
    c.saveState()
    c.setFillColorRGB(1, 1, 1); c.setFillAlpha(0.85)
    c.rect(x0 - 4, y1 - 4, bar + 8, 14, stroke=0, fill=1)
    c.restoreState()
    c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(1)
    c.line(x0, y1, x1, y1); c.line(x0, y1 - 1.5, x0, y1 + 2.5); c.line(x1, y1 - 1.5, x1, y1 + 2.5)
    c.setFillColorRGB(*NAVY_RGB); c.setFont(_BF("regular"), 7)
    c.drawCentredString((x0 + x1) / 2, y1 + 2.2, f"{km:g} " + ((("mile" if km == 1 else "miles") if du == "mi" else "km")))


class _BulletinMap(Flowable):
    """The bulletin's map: Mapbox static when it can be had, else the schematic; `kind` says which."""
    def __init__(self, S, width, height):
        Flowable.__init__(self)
        self.S, self.width, self.height, self.kind = S, width, height, None

    def wrap(self, aw, ah):
        return self.width, self.height

    def draw(self):
        # 14 Oct 2026: the basemap alone from Mapbox (a short URL that always fits), the routes drawn on it in vector
        import bulletin_doc
        v, png, P = _basemap_box(bulletin_doc.map_points(self.S), self.width, self.height,
                                 reserve_right_pt=getattr(self, "reserve_right", 0), style="light")   # the bulletin stays Light (8e)
        if png:
            try:
                self.canv.drawImage(ImageReader(io.BytesIO(png)), 0, 0, width=self.width, height=self.height)
                _draw_bulletin_schematic(self.canv, self.S, 0, 0, self.width, self.height, P=P)
                _scale_bar(self.canv, v, self.width, self.height)
                self.canv.setStrokeColorRGB(0.85, 0.85, 0.85); self.canv.setLineWidth(0.5)
                self.canv.rect(0, 0, self.width, self.height, stroke=1, fill=0)
                self.kind = "mapbox"
                _map_tag(self.canv, self.S.get("map_demo_tag"), self.width, self.height)
                return
            except Exception:
                pass
        _draw_bulletin_schematic(self.canv, self.S, 0, 0, self.width, self.height)
        self.kind = "schematic"
        _map_tag(self.canv, self.S.get("map_demo_tag"), self.width, self.height)


class _BulletinMapCaption(Flowable):
    """The line under the map, written after it has drawn so it says which map it was."""
    def __init__(self, mp, n_routes):
        Flowable.__init__(self)
        self.mp, self.n_routes, self.height = mp, n_routes, 4.6 * mm

    def wrap(self, aw, ah):
        self.width = aw
        return aw, self.height

    def draw(self):
        # NARROWED 14 Oct 2026 (the publishing check: legends too wordy): one line, the credit or "not to scale"
        tail = (basemap.credit("light") if self.mp.kind == "mapbox"
                else "Schematic from the stored road routes, not to scale.")
        self.canv.setFont(_BF("regular"), 7.5); self.canv.setFillColorRGB(*GREY)
        self.canv.drawRightString(self.width, 1.4 * mm, tail)


def _volume_legend(S, width):
    """W11: the route map's five swatches in one row, the public map's Volume legend (stepRanges wording)."""
    from reportlab.graphics.shapes import Drawing, Rect, String
    items = S["volume_legend"]
    d = Drawing(width, 12)
    lab = _pdf_safe(S["map_legend_title"] + ":")
    d.add(String(0, 2.5, lab, fontName=_BF("bold"), fontSize=7.5, fillColor=colors.Color(*NAVY_RGB)))
    x = rl_pdfmetrics_width(lab, _BF("bold"), 7.5) + 3 * mm
    # 14 Oct 2026: each slot its swatch, its label and a gap (equal slots left wide holes), 7.5 pt
    for g in items:
        d.add(Rect(x, 1.5, 14, 7, fillColor=colors.Color(*_hex_rgb(g["fill"])), strokeColor=colors.Color(*_hex_rgb("#1F2024")),
                   strokeWidth=0.6))
        t = _pdf_safe(g["label"])
        d.add(String(x + 17, 2.5, t, fontName=_BF("regular"), fontSize=7.5, fillColor=colors.Color(*NAVY_RGB)))
        x += 17 + rl_pdfmetrics_width(t, _BF("regular"), 7.5) + 4 * mm
    return d


def _swatch(fill, hatch=False):
    """A table cell's 8 pt colour square (the district's band); "no figure" hatched, as on the maps."""
    from reportlab.graphics.shapes import Drawing, Line, Rect
    import bulletin_doc
    d = Drawing(8, 8)
    if hatch:
        d.add(Rect(0, 0, 8, 8, fillColor=colors.Color(*_hex_rgb(bulletin_doc.HATCH_PAPER)), strokeColor=None))
        for k in (0, 3, 6):
            d.add(Line(k, 0, min(8, k + 8), min(8, 8 - k), strokeColor=colors.Color(*_hex_rgb(bulletin_doc.HATCH_INK)),
                       strokeWidth=0.8))
    else:
        d.add(Rect(0, 0, 8, 8, fillColor=colors.Color(*_hex_rgb(fill)), strokeColor=colors.Color(0.8, 0.8, 0.8),
                   strokeWidth=0.3))
    return d


def rl_pdfmetrics_width(text, font, size):
    from reportlab.pdfbase.pdfmetrics import stringWidth
    return stringWidth(text, font, size)


def _map_tag(c, text, w, h):
    """D41 (13 Oct 2026): "Fictional demo scheme" ON the map itself — a white tag with a red edge, top left."""
    if not text:
        return
    t = _pdf_safe(text)
    tw = c.stringWidth(t, _BF("bold"), 7.5) + 8
    c.saveState()
    c.setFillColorRGB(1, 1, 1); c.setStrokeColorRGB(*DEMO_FG_RGB); c.setLineWidth(0.8)
    c.rect(4, h - 14, tw, 10, stroke=1, fill=1)
    c.setFillColorRGB(*DEMO_FG_RGB); c.setFont(_BF("bold"), 7.5)
    c.drawString(8, h - 11.4, t)
    c.restoreState()


def _hex_rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def _draw_council_map(c, C, x, y, w, h, P=None, alpha=1.0):
    """
    13 Oct 2026: the districts alone, each in the council layer's orange ramp (bulletin_doc.COUNCIL_RAMP, the
    public map's), drawn from the stored boundary polygons — no routes, no roads, no Mapbox. Holes kept (even-odd
    fill); "no figure" hatched; a white border between districts; one label per district at its label point.
    """
    import bulletin_doc
    if P is None:
        proj = bulletin_doc.projector(bulletin_doc.council_points(C), w, h, 3 * mm)
        if proj is None:
            c.setFont(_BF("regular"), 8); c.setFillColorRGB(*GREY)
            c.drawString(x + 3 * mm, y + h / 2, "no district boundary to draw")
            return
        P = lambda lon, lat: tuple(a + b for a, b in zip((x, y), proj(lon, lat)))
    even_odd = getattr(rl_canvas, "FILL_EVEN_ODD", 0)
    c.saveState()
    c.setFillAlpha(alpha)               # over the basemap: the public map's 0.8, so towns read through

    def outline(d):
        path = c.beginPath()
        for ring in d["rings"]:
            path.moveTo(*P(*ring[0]))
            for pt in ring[1:]:
                path.lineTo(*P(*pt))
            path.close()
        return path

    for d in C["districts"]:
        if d["cls"] == "nofig":
            c.saveState()
            c.setFillColorRGB(*_hex_rgb(bulletin_doc.HATCH_PAPER))
            c.drawPath(outline(d), stroke=0, fill=1, fillMode=even_odd)
            c.clipPath(outline(d), stroke=0, fill=0, fillMode=even_odd)
            c.setStrokeColorRGB(*_hex_rgb(bulletin_doc.HATCH_INK)); c.setLineWidth(0.8)
            k = -h
            while k < w:
                c.line(x + k, y, x + k + h, y + h)
                k += 2.4 * mm
            c.restoreState()
        else:
            c.setFillColorRGB(*_hex_rgb(d["fill"]))
            c.drawPath(outline(d), stroke=0, fill=1, fillMode=even_odd)
    c.restoreState()                    # the borders and labels opaque
    c.setStrokeColorRGB(1, 1, 1); c.setLineWidth(1.3); c.setLineJoin(1)
    for d in C["districts"]:
        c.drawPath(outline(d), stroke=1, fill=0)
    # 14 Oct 2026 (the publishing check): small districts' labels sat on each other; each label box is placed in turn and
    # stepped down (then up) until it clears the ones already placed
    spots = council_label_spots(c, C, P, x, y, w, h)
    c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(0.5)
    for d, px, py, ax, ay in spots:
        if abs(py - ay) > 10 or abs(px - ax) > 10:
            c.line(ax, ay, px, py + (-9.5 if py > ay else 9))
            c.setFillColorRGB(*NAVY_RGB); c.circle(ax, ay, 1.2, stroke=0, fill=1)
    for d, px, py, ax, ay in spots:
        for txt, font, size, dy in ((_pdf_safe(d["name"]), _BF("bold"), 7.5, 1.2), (_pdf_safe(d["text"]), _BF("regular"), 7.5, -7.4)):
            tw = c.stringWidth(txt, font, size)
            # a white halo (the glyphs stroked), then the ink filled on top: the map's ink-on-white-halo labels. The
            # stroke mode is graphics state and outlives ET (reportlab does not re-emit "0 Tr"), so the halo has its own q/Q
            c.saveState()
            c.setLineWidth(1.6); c.setLineJoin(1)
            t = c.beginText(px - tw / 2, py + dy)
            t.setFont(font, size); t.setStrokeColorRGB(1, 1, 1); t.setTextRenderMode(1)
            t.textOut(txt)
            c.drawText(t)
            c.restoreState()
            c.setFillColorRGB(*NAVY_RGB); c.setFont(font, size)
            c.drawString(px - tw / 2, py + dy, txt)


def council_label_spots(c, C, P, x0=None, y0=None, w=None, h=None):
    """[(district, x, y, ax, ay)] — each district's label (name over figure), biggest figure first, at its label point
    (ax, ay) or the nearest clear spot inside the map (bulletin_doc.place_labels, shared with the HTML page)."""
    import bulletin_doc
    ds = sorted((d for d in C["districts"] if d.get("label_at")), key=lambda d: -(d.get("co2_t") or d.get("a_day") or 0))
    pts = [P(*d["label_at"]) for d in ds]
    ent = [(ax, ay, max(c.stringWidth(_pdf_safe(d["name"]), _BF("bold"), 7.5),
                        c.stringWidth(_pdf_safe(d["text"]), _BF("regular"), 7.5)) + 4) for d, (ax, ay) in zip(ds, pts)]
    bounds = (x0 + 2, y0 + 2, x0 + w - 2, y0 + h - 16) if w is not None else None
    spots = bulletin_doc.place_labels(ent, -9.5, 9, bounds)
    return [(d, x, y, ax, ay) for d, (x, y), (ax, ay) in zip(ds, spots, pts)]


class _CouncilMap(Flowable):
    def __init__(self, C, width, height):
        Flowable.__init__(self)
        self.C, self.width, self.height = C, width, height

    def wrap(self, aw, ah):
        return self.width, self.height

    def draw(self):
        # 14 Oct 2026 (the user: no map behind): the districts at the public map's 0.8 over the basemap, so the towns
        # and roads read through; the schematic districts when no basemap can be had
        import bulletin_doc
        v, png, P = _basemap_box(bulletin_doc.council_points(self.C), self.width, self.height, 20, style="light")
        self.kind = "schematic"
        if png:
            try:
                self.canv.drawImage(ImageReader(io.BytesIO(png)), 0, 0, width=self.width, height=self.height)
                _draw_council_map(self.canv, self.C, 0, 0, self.width, self.height, P=P, alpha=COUNCIL_FILL_ALPHA)
                _scale_bar(self.canv, v, self.width, self.height)
                self.canv.setStrokeColorRGB(0.85, 0.85, 0.85); self.canv.setLineWidth(0.5)
                self.canv.rect(0, 0, self.width, self.height, stroke=1, fill=0)
                self.kind = "mapbox"
            except Exception:
                png = None
        if not png:
            _draw_council_map(self.canv, self.C, 0, 0, self.width, self.height)
        _map_tag(self.canv, self.C.get("demo_tag"), self.width, self.height)


COUNCIL_FILL_ALPHA = 0.8                 # map/index.html AREA_FILL_OPACITY


def _council_legend(C, width, title="t CO2e in the month:"):
    """The six swatches in one row: the four steps (orange for carbon, blue for movements), the neutral grey, the
    hatched "no figure"."""
    from reportlab.graphics.shapes import Drawing, Line, Rect, String, Group
    import bulletin_doc
    items = C["legend"]
    title = _co2_pdf(title)   # 14 Oct 2026: before it is measured
    d = Drawing(width, 12)
    d.add(String(0, 2.5, title, fontName=_BF("bold"), fontSize=7.5, fillColor=colors.Color(*NAVY_RGB)))
    # 13 Oct 2026 (the rendered PDF): equal slots let "no approved route" run into the next swatch and the
    # swatches cut the title; each slot is now its swatch + its label + a gap, after the measured title
    # NARROWED 14 Oct 2026 (the publishing check: nothing under 7.5 pt): it shrank to 5.5 pt; now 7.5, down to 7 at most
    x0 = rl_pdfmetrics_width(title, _BF("bold"), 7.5) + 3 * mm
    fs = 7.5
    while fs > 7.05 and x0 + sum(10.5 + rl_pdfmetrics_width(_pdf_safe(g["label"]), _BF("regular"), fs) + 8 for g in items) > width:
        fs = round(fs - 0.1, 1)
    # 14 Oct 2026: when even 7 pt does not fit one row, the items run on to a second row (never under 7 pt, never past
    # the page); the drawing grows to hold it
    xs, x, row = [], x0, 0
    for g in items:
        wd = 10.5 + rl_pdfmetrics_width(_pdf_safe(g["label"]), _BF("regular"), fs)
        if x + wd > width and x > x0:
            x, row = x0, row + 1
        xs.append((x, row))
        x += wd + 8
    if row:
        d.height = 12 + 12 * row
        for el in d.contents:
            el.y += 12 * row
    for i, g in enumerate(items):
        x, r_ = xs[i]
        yo = -12 * r_ + 12 * row
        if g["hatch"]:
            grp = Group()
            grp.add(Rect(x, 1 + yo, 8, 8, fillColor=colors.Color(*_hex_rgb(bulletin_doc.HATCH_PAPER)), strokeColor=None))
            for k in (0, 3, 6):
                grp.add(Line(x + k, 1 + yo, x + min(8, k + 8), 1 + yo + min(8, 8 - k), strokeColor=colors.Color(*_hex_rgb(bulletin_doc.HATCH_INK)), strokeWidth=0.8))
            d.add(grp)
            d.add(Rect(x, 1 + yo, 8, 8, fillColor=None, strokeColor=colors.Color(0.8, 0.8, 0.8), strokeWidth=0.3))
        else:
            d.add(Rect(x, 1 + yo, 8, 8, fillColor=colors.Color(*_hex_rgb(g["fill"])), strokeColor=colors.Color(0.8, 0.8, 0.8), strokeWidth=0.3))
        d.add(String(x + 10.5, 2.5 + yo, _pdf_safe(g["label"]), fontName=_BF("regular"), fontSize=fs, fillColor=colors.Color(*NAVY_RGB)))
    return d


def _last_month_cell(text):
    """11 Nov 2026 (card A-F2): the route table's narrow last-month column. "none planned" broke mid-word over two lines
    ("none p / lanned"); the column reads "none", and "no earlier month in the programme" a dash. The web page keeps
    the whole words."""
    t = (text or "").replace(" a day", "")
    return {"none planned": "none", "no earlier month in the programme": "—"}.get(t, t)


def _route_bar(r, width, vmax):
    """14 Oct 2026 (the publishing check): the route table's cell — the figure, then a bar in the route's map colour,
    the planning flag a dashed red tick. It replaces the separate chart that repeated the table."""
    from reportlab.graphics.shapes import Drawing, Line, Rect, String
    import bulletin_doc     # 11 Nov 2026 (card A-F2b): a bar with no colour takes the second band's, from the one list
    d = Drawing(width, 10)
    # 11 Nov 2026 (card A-F2): "under 1" is wider than a figure: the number's room grows to fit it
    num_w = max(26, rl_pdfmetrics_width(r["a_day_text"], _BF("bold"), 8) + 4)
    d.add(String(num_w - 2, 2.2, r["a_day_text"], fontName=_BF("bold"), fontSize=8, textAnchor="end",
                 fillColor=colors.Color(*NAVY_RGB)))
    bw = width - num_w - 4
    lw = bw * (r["a_day"] or 0) / (vmax or 1)
    d.add(Rect(num_w + 2, 1.5, max(lw, 0.5), 6.5, fillColor=colors.Color(*_hex_rgb(r.get("color") or bulletin_doc.VOLUME_RAMP[1])),
               strokeColor=None))
    if r.get("cap") is not None:
        cx = num_w + 2 + bw * (r.get("cap_at") or r["cap"]) / (vmax or 1)     # cap_at: the cap in the bar's count
        d.add(Line(cx, 0, cx, 9.5, strokeColor=colors.Color(*RED_RGB), strokeWidth=1.2, strokeDashArray=[2, 1.5]))
    return d


HEAD_TINT = colors.HexColor("#F1F5F9")
REPORT_TINT = colors.HexColor("#FFF4E8")
# 14 Oct 2026 (the publishing check): one table look — a pale head band in ink, a rule under it, hairlines between rows,
# no box (the ink head bands and boxes made every page heavy)
TABLE_LOOK = [ ("BACKGROUND", (0, 0), (-1, 0), HEAD_TINT),
              ("VALIGN", (0, 0), (-1, -1), "TOP"),
              ("LINEBELOW", (0, 0), (-1, 0), 0.9, colors.Color(*NAVY_RGB)),
              ("LINEBELOW", (0, 1), (-1, -1), 0.3, colors.Color(0.85, 0.87, 0.9))]


#: 12 Nov 2026 (BUILD.md rule 13; the newsletter ran to five pages on live once a public traffic limit was drawn, which adds
#: a row on page 2's works table and two to page 4): when a section cannot fit its own page, the newsletter is set tighter,
#: one step at a time, until each section fits again (D43: four pages). Nothing is left out and nothing moves: the gaps
#: between rows and sections close, the council carbon map gives some height, and at the last steps the small print
#: (grey notes, sources, terms) steps down to 7 pt. Step 0 is the look of 14 Oct; the leaflet always uses step 0.
#: 12 Nov 2026 (A-F8, decided under John's one-hour rule, not by his explicit yes): a LAST step for page 2 only, its tables
#: half a point smaller (route rows 8 to 7.5 pt, the "what is moved" and works rows 8.5 to 8 pt) and the route bars 0.20 of
#: the width (0.25), the room going to the route names. No step below it (a 7 pt step was measured and left out). A month
#: that fits at an earlier step keeps that step's look. Where page 2 still cannot fit, it runs on to a page headed "Routes
#: and roads (continued)" (`_newsletter`): five pages, which bends D43 in that case only.
NEWSLETTER_FIT = (
    {"pad": 2.2, "small_pad": 1.3, "lot_pad": 2.5, "sec_before": 7, "council_map": 70, "small": 7.5, "terms": 8},
    {"pad": 1.6, "small_pad": 1.0, "lot_pad": 1.8, "sec_before": 5.5, "council_map": 60, "small": 7.5, "terms": 8},
    {"pad": 1.2, "small_pad": 0.8, "lot_pad": 1.4, "sec_before": 4.5, "council_map": 52, "small": 7.2, "terms": 7.5},
    {"pad": 1.0, "small_pad": 0.6, "lot_pad": 1.0, "sec_before": 4, "council_map": 46, "small": 7.0, "terms": 7.2},
    {"pad": 1.0, "small_pad": 0.6, "lot_pad": 1.0, "sec_before": 4, "council_map": 46, "small": 7.0, "terms": 7.2,
     "table": -0.5, "bar": 0.20},
)


class _Kit:
    """The bulletin's styles and builders, shared by the newsletter and the leaflet (one look, one view model)."""

    def __init__(self, usable, fit=None):
        self.usable = usable
        self.fit = fit = fit or NEWSLETTER_FIT[0]
        r, b, it = _BF("regular"), _BF("bold"), _BF("italic")
        st = ParagraphStyle("b", fontName=r, fontSize=8.5, leading=10.8)
        self.st = st
        self.st_r = ParagraphStyle("r", parent=st, alignment=2)
        # 12 Nov 2026 (A-F8): page 2's table rows; the body size until the ladder's last step takes half a point off
        t = fit.get("table", 0)
        self.st_t = ParagraphStyle("t", parent=st, fontSize=8.5 + t, leading=round(10.8 * (8.5 + t) / 8.5, 2))
        self.st_tr = ParagraphStyle("tr", parent=self.st_t, alignment=2)
        # 14 Oct 2026 (the publishing check): light table heads (ink on a pale band), not white on ink
        self.st_h = ParagraphStyle("h", parent=st, fontName=b, fontSize=7.5, leading=9.5, textColor=colors.Color(*NAVY_RGB))
        self.st_hr = ParagraphStyle("hr", parent=self.st_h, alignment=2)
        self.st_sec = ParagraphStyle("sec", parent=st, fontName=b, fontSize=11, leading=13.5, spaceBefore=fit["sec_before"],
                                     spaceAfter=2.5, textColor=colors.Color(*NAVY_RGB))
        self.st_kick = ParagraphStyle("kick", parent=st, fontName=b, fontSize=7.5, leading=9, spaceBefore=0, spaceAfter=1,
                                      textColor=colors.HexColor("#C2410C"))
        self.st_grey = ParagraphStyle("g", parent=st, fontSize=fit["small"], leading=round(fit["small"] * 1.253, 2),
                                      textColor=colors.Color(*GREY))
        self.st_def = ParagraphStyle("def", parent=self.st_grey, fontSize=8, leading=10, spaceBefore=2)
        self.st_big = ParagraphStyle("big", parent=st, fontName=b, fontSize=17, leading=20, textColor=colors.Color(*NAVY_RGB))
        self.st_lab = ParagraphStyle("lab", parent=st, fontSize=8, leading=9.6, textColor=colors.Color(*GREY))
        self.st_red = ParagraphStyle("red", parent=self.st_r, textColor=colors.Color(*RED_RGB), fontName=b)
        self.st_lede = ParagraphStyle("lede", parent=st, fontSize=10.5, leading=13.5)
        self.st_nr = ParagraphStyle("nr", parent=st, textColor=colors.Color(*GREY), fontName=it)
        self.st_bul = ParagraphStyle("bul", parent=st, fontSize=9, leading=11.8, leftIndent=9, bulletIndent=0, spaceAfter=1.5,
                                     bulletFontName=r)   # the bullet in Inter (its default is Times-Roman)

    @staticmethod
    def E(v):
        return _pdf_safe(v).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    def P(self, txt, style=None):
        return Paragraph(_co2_pdf(txt), style or self.st)   # 14 Oct 2026: CO₂e where the font has it

    def grid(self, data, widths, total_row=False):
        t = LongTable(data, colWidths=widths, repeatRows=1)
        pad = self.fit["pad"]
        style = [("FONTNAME", (0, 0), (-1, -1), _BF("regular"))] + TABLE_LOOK + [("TOPPADDING", (0, 0), (-1, -1), pad), ("BOTTOMPADDING", (0, 0), (-1, -1), pad),
                              ("LEFTPADDING", (0, 0), (-1, -1), 4), ("RIGHTPADDING", (0, 0), (-1, -1), 4)]
        if total_row:
            style += [("BACKGROUND", (0, -1), (-1, -1), colors.Color(*BAND)),
                      ("LINEABOVE", (0, -1), (-1, -1), 0.8, colors.Color(*NAVY_RGB))]
        t.setStyle(TableStyle(style))
        return t

    def figures(self, S):
        E, P = self.E, self.P
        figs = [[P(E(f["value"]), self.st_big) for f in S["headline"]], [P(E(f["label"]), self.st_lab) for f in S["headline"]]]
        ft = LongTable(figs, colWidths=[self.usable / 4] * 4)
        ft.setStyle(TableStyle([("FONTNAME", (0, 0), (-1, -1), _BF("regular")), ("VALIGN", (0, 0), (-1, -1), "TOP"),
                                ("LINEBEFORE", (1, 0), (-1, -1), 0.6, colors.Color(0.85, 0.87, 0.9)),
                                ("LEFTPADDING", (0, 0), (-1, -1), 6), ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                                ("TOPPADDING", (0, 0), (-1, -1), 1), ("BOTTOMPADDING", (0, 0), (-1, -1), 1)]))
        return ft

    def map_block(self, S, height):
        E, P = self.E, self.P
        mp = _BulletinMap(S, self.usable, height)
        out = [P(E(S["map_title"]), self.st_sec), mp, _BulletinMapCaption(mp, len(S["map_routes"])), _volume_legend(S, self.usable),
               P(E(S["map_note"] + ((" " + S["sections_note"]) if S.get("sections_note") else "")), self.st_grey)]
        key = self.map_key(S)
        if key:
            out += [Spacer(1, 1.5 * mm), key]
        return out

    def map_key(self, S):
        """14 Oct 2026 (the publishing check): the map's key in two columns — the sites by letter, the road works and
        limits by number — not one run-on grey line."""
        E, P = self.E, self.P
        sk = ParagraphStyle("key", parent=self.st, fontSize=7.8, leading=9.8)
        skh = ParagraphStyle("keyh", parent=sk, fontName=_BF("bold"), textColor=colors.Color(*GREY))
        sites = [P(f"<b>{E(p['letter'])}</b>  {E(p['name'])}", sk) for p in S["places"] if p["letter"]]
        lims = [P(f"<font color='#{AMBER_HEX}'><b>{z['n']}</b></font>  {E(z['name'])}", sk) for z in S["controls"]]
        if not sites and not lims:
            return None
        sites = sites or [P("none", sk)]
        k = (len(sites) + 1) // 2
        cols = [[P("SITES", skh)] + sites[:k], [P("", skh)] + sites[k:],
                [P("ROAD WORKS AND LIMITS", skh)] + (lims or [P("none this month", sk)])]
        # 11 Nov 2026 (card A-X3): each column flows on its own. As one grid, a works line that wrapped made its whole row
        # two lines tall and left an empty line in the sites' columns ("A Wolds Link Batching Plant", a gap, "B ...").
        # Each column is now one cell holding its own lines: the header row keeps the rule under it.
        u = self.usable
        t = LongTable([[x[0] for x in cols], [x[1:] or P("", sk) for x in cols]], colWidths=[u * 0.31, u * 0.31, u * 0.38])
        t.setStyle(TableStyle([("FONTNAME", (0, 0), (-1, -1), _BF("regular")), ("VALIGN", (0, 0), (-1, -1), "TOP"),
                               ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                               ("TOPPADDING", (0, 0), (-1, -1), 0.6), ("BOTTOMPADDING", (0, 0), (-1, -1), 0.6),
                               ("LINEBELOW", (0, 0), (-1, 0), 0.3, colors.Color(0.85, 0.87, 0.9))]))
        return t

    def routes_table(self, S):
        """14 Oct 2026 (the publishing check): EVERY route in one table with its bar — it replaces "The busiest routes"
        table and the chart below it, which printed the same figures twice."""
        E, P, st_h, st_r = self.E, self.P, self.st_h, self.st_r
        st_hr = self.st_hr
        bar_w = self.usable * self.fit.get("bar", ROUTE_BAR)
        vmax = max([r["a_day"] or 0 for r in S["routes"]] + [r.get("cap_at") or r["cap"] or 0 for r in S["routes"]] + [1])
        t = self.fit.get("table", 0)
        sm = ParagraphStyle("rt", parent=self.st, fontSize=8 + t, leading=round(9.8 * (8 + t) / 8, 2))
        smr = ParagraphStyle("rtr", parent=sm, alignment=2)
        prev = (S["prev_long"] or "Last month")[:3] if S.get("prev_long") else "Last month"
        smg = ParagraphStyle("rtg", parent=sm, textColor=colors.Color(*GREY))
        rows = [[P("Map", st_h), P("Route", st_h), P(E(S.get("map_legend_title") or "Lorry movements a day"), st_h),
                 P("In the month", st_hr),
                 P(E(prev), st_hr), P("Planning flag", st_hr)]]
        for r in S["routes"]:
            rows.append([P(E(r["letters"].replace(" to ", "–").replace(" → ", "–")), smg), P(E(r["label"]), sm),
                         _route_bar(r, bar_w - 8, vmax), P(E(r["in_month_text"]), smr),
                         P(E(_last_month_cell(r["last_month_text"])), smr),
                         P(E(r["flag_short"]), ParagraphStyle("rtf", parent=smr, textColor=colors.Color(*RED_RGB), fontName=_BF("bold"))
                           if r["over_flag"] else smr)])
        if not S["routes"]:
            rows.append(["", P("No route with a stored road route carries approved lorries this month.", self.st_grey), "", "", "", ""])
        u = self.usable
        # 12 Nov 2026 (A-F8 (a), John's yes): the route column takes what the Map and "In the month" columns do not use
        # (two letters and a dash, a four-figure count, "month" whole in the header), so most names fit on one line: 14 of 23 wrapped in Apr
        # 2027 on a local copy and page 2 ran over (it was 0.06 / 0.42 / 0.10)
        # 12 Nov 2026 (A-F8): a shorter bar gives its room to the route name
        return self.grid(rows, [u * ROUTE_COLS[0], u * (ROUTE_COLS[1] + ROUTE_BAR) - bar_w, bar_w, u * ROUTE_COLS[2],
                                u * 0.07, u * 0.10])

    def brief(self, S, title="Key points"):
        E, P = self.E, self.P
        return [P(E(title), self.st_sec)] + [P(E(b), self.st_bul, ) if False else Paragraph(_co2_pdf(E(b)), self.st_bul, bulletText="•")
                                              for b in S["brief"]]

    def report_box(self, S, lines=("lorry", "hours", "formats")):
        E, P = self.E, self.P
        rep = LongTable([[P(("<b>" + E(S["report"][k]) + "</b>") if k == "lorry" else E(S["report"][k]))]
                         for k in lines if S["report"].get(k)],
                        colWidths=[self.usable])
        # 14 Oct 2026 (the publishing check): a warm strip with an orange edge, so "report a lorry" is found at a glance
        rep.setStyle(TableStyle([("FONTNAME", (0, 0), (-1, -1), _BF("regular")), ("BACKGROUND", (0, 0), (-1, -1), REPORT_TINT),
                                 ("LINEBEFORE", (0, 0), (0, -1), 3, colors.HexColor("#FF8312")),
                                 ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                                 ("LEFTPADDING", (0, 0), (-1, -1), 8), ("RIGHTPADDING", (0, 0), (-1, -1), 6)]))
        return KeepTogether([rep])

    def sources(self, S):
        """14 Oct 2026 (the publishing check): every source and method note once, numbered (the panel's rows carry the
        numbers), at 7.5 pt."""
        E, P = self.E, self.P
        sm = ParagraphStyle("src", parent=self.st_grey, leftIndent=11, bulletIndent=0, bulletFontName=_BF("regular"),
                            bulletFontSize=self.fit["small"], spaceAfter=1.5)
        items = [(i, _co2_pdf(E(t))) for i, t in enumerate(S.get("sources") or [], 1)]   # 14 Oct 2026: was CO2e always
        if not items:
            return []
        # two columns, split where the running length is half the total, read down the left then the right
        tot, run, cut_at = sum(len(t) + 60 for _, t in items), 0, len(items)
        for k, (_, t) in enumerate(items):
            run += len(t) + 60
            if run >= tot / 2:
                cut_at = k + 1
                break
        # 14 Oct 2026 (found by the civils harness): an EMPTY column was [""] — a list holding a bare string, which
        # reportlab cannot lay out, so every bulletin whose sources all fell in the left column (a tenant with no council
        # areas: the shipped demo package) failed to build. An empty column is now a zero-height spacer.
        col = lambda part: [Paragraph(t, sm, bulletText=f"{i}") for i, t in part] or [Spacer(1, 0)]
        g = self.usable * 0.07              # a wide gutter, so text readers keep the two columns apart
        tb = LongTable([[col(items[:cut_at]), "", col(items[cut_at:])]],
                       colWidths=[(self.usable - g) / 2, g, (self.usable - g) / 2])
        tb.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                                ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0),
                                ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
        return [P("Sources", self.st_sec), tb]


def _band(S, kind):
    """The band for the newsletter ('monthly newsletter') or the leaflet ('leaflet'), the brand's words."""
    import brand_pdf
    return {"height": 26 * mm, "fonts": brand_pdf.fonts(),
            "title": _pdf_safe(S["brand_title"]),
            # 10 Nov 2026 (UI critique 25b): the bulletin's band names no kind (its title says "bulletin"); the one-page version says so
            "sub": _pdf_safe(f"{S['tenant']} · " + (f"{kind} · " if kind else "") + "counts are " + __import__("counting").words()["many"]),
            "right": _pdf_safe(f"{S['as_at']} · {S['issued']}"),
            # 14 Oct 2026 (the publishing check): pages 2 on carry a slim running head, not the full band again
            "running": 10.5 * mm, "right_later": _pdf_safe(f"{S['tenant']} · {kind or 'bulletin'}")}


def _bulletin_doc(S, kind, buf, pages=None):
    W, H = A4
    lm = rm = 15 * mm
    notice = S.get("demo_notice")
    band = dict(_band(S, kind), pages=pages)
    top = band["height"] + (13 * mm if notice else 7 * mm)
    top_later = band["running"] + (13 * mm if notice else 7 * mm)
    on_page = page_frame(W, H, lm, rm, _pdf_safe(S["title"]), rule_y=H - 9 * mm, title_font=(_BF("bold"), 13),
                         title_y=H - 15 * mm,
                         notice=((_pdf_safe(notice), _BF("bold"), 8.5, DEMO_FG_RGB, H - band["height"] - 8.5 * mm)
                                 if notice else None),
                         foot=(_pdf_safe(S["foot"] + " · wayscope.co.uk"), _BF("regular"), 7, GREY), band=band)
    doc = frame_doc(buf, W, H, lm, rm, top, 14 * mm, _pdf_safe(f"{S['title']} · {S['tenant']} · {kind or 'bulletin'}"), on_page,
                    top_later=top_later)
    return doc, W - lm - rm


def build_bulletin_pdf(S):
    """
    13 Oct 2026 (W15, D43): the monthly bulletin as the 4-page NEWSLETTER, A4 portrait, from bulletin_doc.sheet(month)
    — the SAME view model the HTML page and the leaflet render. Each page is one section, numbered:
        01  The month in brief: the lede, the four figures, the route map, "This month in brief", the counting rule
            and how to report a lorry — page 1 reads on its own;
        02  Routes and roads: the busiest routes, every route charted, what is being moved, the works of the month;
        03  Councils: movements by council and carbon by council (a scheme with no council areas: the carbon panel);
        04  Carbon and the small print: "Is it a lot?", this month at a glance, what changed, terms, caveats, report.
    The frame is page_frame() with the brand band (ink, vector logo, orange rule), the demo bar on every page of a
    demo tenant, and the mark at the foot. Inter throughout (brand_pdf). A section that cannot fit its page runs on;
    the harness holds the fixture and a full demo-sized month to four pages.
    """
    if rl_canvas is None:
        raise RuntimeError("reportlab is not installed: " + MISSING.get("pdf", ""))
    # page 1 must read on its own and stay on its page: the map gives way first (the http_smoke demo month pushed the
    # report box onto a page of its own at 64 mm), then the newsletter is as long as its content needs
    # REVERSED 14 Oct 2026: the map is the biggest that keeps page 1 on its own page (it shrank until the WHOLE
    # newsletter was four pages, so a long route table made the front-page map small)
    # 12 Nov 2026 (BUILD.md rule 13): then, while a section still runs over its page (more than four pages), the next
    # step of NEWSLETTER_FIT; page 1's map height is found again from where the last step left it (a tighter step
    # never needs a smaller map)
    with _sizing():
        start = 0
        for fit in NEWSLETTER_FIT:
            for k in range(start, len(NEWSLETTER_MAP_HEIGHTS)):
                map_h = NEWSLETTER_MAP_HEIGHTS[k]
                data, pages, page2 = _newsletter(S, map_h, fit=fit)
                if page2 == 2:
                    start = k
                    break
            if pages <= NEWSLETTER_PAGES:
                break
    # 14 Oct 2026: built once more with the page total known, so each foot says "2 of 4", and with the basemap
    return _newsletter(S, map_h, pages, fit=fit)[0]


NEWSLETTER_PAGES = 4               # D43: one section a page
NEWSLETTER_MAP_HEIGHTS = (100 * mm, 92 * mm, 84 * mm, 76 * mm, 68 * mm, 60 * mm, 52 * mm, 44 * mm, 36 * mm)


#: 12 Nov 2026 (A-F8 (a)): page 2's route table, the Map, Route and "In the month" columns (with the bar 0.25, the last
#: month 0.07 and the planning flag 0.10 they make the whole width)
ROUTE_COLS = (0.05, 0.465, 0.065)
ROUTE_BAR = 0.25                   # the route bar's share of the width (the ladder's last step: NEWSLETTER_FIT "bar")
CONTINUED = "Routes and roads (continued)"   # the head of page 2's run-on page (A-F8, 12 Nov 2026)


class _PageMark(Flowable):
    """Draws nothing; remembers the page it landed on (the newsletter's page-1 fit check)."""
    def __init__(self):
        Flowable.__init__(self)
        self.page = None

    def wrap(self, aw, ah):
        return 0, 0

    def draw(self):
        self.page = self.canv.getPageNumber()


def _newsletter(S, map_h, pages=None, fit=None):
    """One build of the newsletter with the page-1 map at `map_h`: (bytes, pages). REVERSED 14 Oct 2026 (the publishing
    check): page 1 is the front page (lede, figures, the definition once, the map with its key, key points, report);
    page 2 one table of every route with its bar (it was a busiest table AND a chart of the same figures), what is moved,
    the works; page 3 the councils; page 4 the carbon panel with numbered references, the glance, what changed, the four
    terms, caveats and one numbered Sources list (sources were printed beside every row and on every page)."""
    from reportlab.platypus import PageBreak, CondPageBreak
    from reportlab.platypus.flowables import SetTopFlowables
    buf = io.BytesIO()
    doc, usable = _bulletin_doc(S, "", buf, pages)   # 10 Nov 2026 (25b): was "monthly newsletter" — one name, the bulletin
    K = _Kit(usable, fit)
    E, P, grid = K.E, K.P, K.grid
    st, st_r, st_h, st_hr, st_sec, st_grey = K.st, K.st_r, K.st_h, K.st_hr, K.st_sec, K.st_grey

    # REVERSED 10 Nov 2026 (UI critique 25c, John's yes): the sections are not numbered (the web page had no 01; a scheme
    # with no council areas read 01, 02, 03 Carbon, 04); `n` is kept so the four calls still say which page they open
    def kicker(n, words):
        return P(E(words.upper()), K.st_kick)

    story = []
    # ---- 01 the month in brief (page 1 reads on its own)
    story.append(kicker("01", "The month in brief"))
    story.append(P(E(S["lede"]), K.st_lede))
    story.append(Spacer(1, 3 * mm))
    story.append(K.figures(S))
    story.append(P(E(S["definition"]), K.st_def))
    if S["empty"] and S.get("empty_note"):
        story.append(Spacer(1, 1.5 * mm))
        story.append(P(E(S["empty_note"]), st_grey))
    story += K.map_block(S, map_h)
    story += K.brief(S)
    story.append(Spacer(1, 2.5 * mm))
    # 14 Oct 2026 (the publishing check): how to report a lorry, the working hours and other formats on the FRONT page,
    # once (the last page repeated them and spilled onto a fifth page)
    story.append(K.report_box(S))

    # ---- 02 routes and roads
    story.append(PageBreak())
    mark = _PageMark()
    story.append(mark)
    story.append(kicker("02", "Routes and roads"))
    # 12 Nov 2026 (A-F8): where page 2 cannot fit even at the ladder's last step, the page it runs on to is headed
    # CONTINUED (SetTopFlowables heads every new page until it is cleared before the councils' page); page 2's rows take
    # the table style (`K.st_t`, the body size until that step)
    story.append(SetTopFlowables([kicker("02", CONTINUED)]))
    P = lambda t, style=None: K.P(t, style or K.st_t)   # noqa: E731
    st_r = K.st_tr
    story.append(P("Every route this month", st_sec))
    story.append(K.routes_table(S))
    story.append(P(E(f"Bars in each route's map colour. Planning flag: the scheme's own daily limit, the dashed red mark "
                     f"({S['flagged_routes']} of {len(S['routes'])} routes have one)."), st_grey))
    story.append(P("What is being moved", st_sec))
    mv = [[P("Discipline", st_h), P(E(S.get("count_col") or "Movements a day"), st_hr), P("Lorries", st_hr), P("Tonnes a day", st_hr)]]
    for m in S["moved"]:
        mv.append([P(E(m["name"])), P(E(m["a_day"]), st_r), P(E(m["vehicles"]), st_r), P(E(m["t_day"]), st_r)])
    mt = S["moved_total"]
    mv.append([P("<b>All routes</b>"), P(f"<b>{E(mt['a_day'])}</b>", st_r), P(f"<b>{E(mt['vehicles'])}</b>", st_r),
               P(f"<b>{E(mt['t_day'])}</b>", st_r)])
    story.append(grid(mv, [usable * 0.46, usable * 0.18, usable * 0.18, usable * 0.18], total_row=True))
    story.append(CondPageBreak(30 * mm))
    story.append(P(E(f"Road works and limits, {S['month_long']}"), st_sec))
    wk = [[P("Where", st_h), P("What", st_h), P("When and who", st_h)]]
    for w in S["works"]:
        wk.append([P(E(w["where"])), P(E(w["line"]) + f"<br/><font size=7.5 color='#64748B'>{E(w['routes_text'])}</font>"),
                   P(E(w["when"]) + f"<br/><font size=7.5 color='#64748B'>{E(w['who'])}</font>")])
    # 12 Nov 2026 (A-F8 (a), John's yes): each public traffic limit is printed ONCE, here, with this month's figure, the
    # limit and the plan word (the web table's words); page 4 keeps its glance row. It printed a table there as well and
    # took the newsletter past four pages (D43).
    lim_by = (S.get("traffic") or {}).get("by_zone") or {}
    for z in S["controls"]:
        lim = lim_by.get(z.get("id"))
        wk.append([P(f"<font color='#{AMBER_HEX}'><b>{z['n']}</b></font> " + E(z["name"])),
                   P(E(z["kind"] + (f": {z['note']}" if z["note"] else "")) + (_limit_line(E, lim) if lim else "")),
                   P(E(z["when"]) + "<br/><font size=7.5 color='#64748B'>set by the scheme</font>")])
    if len(wk) == 1:
        wk.append([P("Nothing listed for this month.", st_grey), "", ""])
    story.append(grid(wk, [usable * 0.26, usable * 0.46, usable * 0.28]))
    if lim_by:
        story.append(P(E(S["traffic"]["note"]), st_grey))
    for line in S["checks"]:
        story.append(P(E(line), st_grey))
    for o in S["others"]:
        story.append(P(f"<b>{E(o['kind'])}.</b> " + E(o["text"]), st_grey))
    story.append(KeepTogether([P("What changed since last month", st_sec),
                               P(E(S["change_text"]) + " <font color='#64748B'>Each month's approved plan as it stands today.</font>")]))
    story.append(SetTopFlowables([]))   # the councils' page and after: no continued head
    P, st_r = K.P, K.st_r

    # ---- 03 councils (no council areas: the carbon panel takes the page)
    story.append(PageBreak())
    M, C, L = S.get("council_mv"), S.get("council"), S.get("lot")
    story.append(kicker("03", "Councils" if (M or C) else "Carbon"))
    if M:
        if M.get("error"):
            story += [P(E(M["title"]), st_sec), P(E(M["error"]), st_grey)]
        else:
            mvc = [["", P("District", st_h), P(E(S.get("count_col") or "Movements a day"), st_hr), P("Routes", st_hr),
                    P(E(M["distance_head"]), st_hr), P(E(M["change_head"]), st_h)]]
            for d in M["districts"]:
                mvc.append([_swatch(d["fill"], d["cls"] == "nofig"), P(E(d["name"])), P(E(d["text"]), st_r),
                            P(str(d["routes"]), st_r), P(E(d["distance_text"]), st_r), P(E(d["change"]))])
            story.append(KeepTogether([P(E(M["title"]), st_sec), P(E(M["lede"])), Spacer(1, 1.5 * mm),
                                       grid(mvc, [6 * mm, usable * 0.28, usable * 0.15, usable * 0.09, usable * 0.17,
                                                  usable * 0.31 - 6 * mm]),
                                       Spacer(1, 1 * mm), _council_legend(M, usable, (M.get("col") or "Lorry movements a day") + ":")]))
            story.append(P(E(" ".join([M["scheme_line"]] + M["county_lines"])), st_grey))
            for line in M["notes"]:
                story.append(P(E(line), st_grey))
            story.append(P(E(M["footnote"]), st_grey))
    if C:
        if C.get("error"):
            story += [P(E(C["title"]), st_sec), P(E(C["error"]), st_grey)]
        else:
            cc = [[P("District", st_h), P("Highway authority", st_h), P("t CO2e", st_hr),
                   P("Share of scheme", st_hr), P("Of the district's road CO2e, a month (2024)", st_hr)]]
            for d in C["districts"]:
                cc.append([P(E(d["name"])), P(E(d["highway_authority"])), P(E(d["text"]), st_r), P(E(d["share"]), st_r),
                           P(E(d.get("la_share") or "—"), st_r)])
            story.append(KeepTogether([P(E(C["title"]), st_sec), P(E(C["lede"])), Spacer(1, 1.5 * mm),
                                       _CouncilMap(C, usable, K.fit["council_map"] * mm), Spacer(1, 1 * mm), _council_legend(C, usable)]))
            story.append(Spacer(1, 1.5 * mm))
            story.append(grid(cc, [usable * 0.24, usable * 0.28, usable * 0.13, usable * 0.14, usable * 0.21]))
            story.append(P(E(" ".join([C["tally"]] + C["county_lines"]) + (" † A and minor roads only: no motorway in the "
                                            "district." if any("†" in (d.get("la_share") or "") for d in C["districts"]) else "")), st_grey))
            story.append(P(E(C["basis"]), st_grey))
            for line in C["notes"]:
                story.append(P(E(line), st_grey))
    if not (M or C):
        story += _lot_flow(K, L)

    # ---- 04 carbon and the small print
    story.append(PageBreak())
    story.append(kicker("04", "Carbon and the small print"))
    if M or C:
        story += _lot_flow(K, L)
    story += _glance_flow(K, S)
    story.append(P("Terms", st_sec))
    tf = K.fit["terms"]
    tt = LongTable([[P(f"<b>{E(k)}</b>", ParagraphStyle("tk", parent=st, fontSize=tf, leading=tf * 1.25)),
                     P(E(v[0].upper() + v[1:]), ParagraphStyle("tv", parent=st, fontSize=tf, leading=tf * 1.25))] for k, v in S["terms"]],
                   colWidths=[usable * 0.2, usable * 0.8])
    tt.setStyle(TableStyle([("FONTNAME", (0, 0), (-1, -1), _BF("regular")), ("VALIGN", (0, 0), (-1, -1), "TOP"),
                            ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                            ("TOPPADDING", (0, 0), (-1, -1), 1), ("BOTTOMPADDING", (0, 0), (-1, -1), 1)]))
    story.append(tt)
    story.append(P("Caveats", st_sec))
    for cv in S["caveats"]:
        story.append(Paragraph(_co2_pdf(E(cv)), ParagraphStyle("cv", parent=st_grey, leftIndent=9, bulletIndent=0,
                                                     bulletFontName=_BF("regular")), bulletText="•"))
    story += K.sources(S)
    doc.build(story)
    return buf.getvalue(), doc.page, mark.page


def _glance_flow(K, S):
    """13 Oct 2026: the Sizewell C tracker — item, this month, the kind of data; observed items Not reported. Compact, so
    it sits on page 1 of the newsletter (the summary)."""
    E, P = K.E, K.P
    sm = ParagraphStyle("gls", parent=K.st, fontSize=7.8, leading=9.4)
    smr = ParagraphStyle("glr", parent=sm, alignment=2)
    smg = ParagraphStyle("glg", parent=sm, textColor=colors.Color(*GREY))
    smn = ParagraphStyle("gln", parent=smr, textColor=colors.Color(*GREY), fontName=_BF("italic"))
    hd = ParagraphStyle("glh", parent=K.st_h, fontSize=7.5, leading=9)
    gl = [[P("Item", hd), P("This month", ParagraphStyle("glhr", parent=hd, alignment=2)), P("Data", hd)]]
    for g in S["glance"]:
        gl.append([P(E(g["item"]), smg if g["not_reported"] else sm), P(E(g["figure"]), smn if g["not_reported"] else smr),
                   P(E(g["data"]), smg if g["not_reported"] else sm)])
    # the item column holds the longest item on one line (286 pt in Inter 7.4 with padding): a wrapped first column reads
    # back out of order when the PDF is read as text; the Data column may wrap (it is the last)
    t = LongTable(gl, colWidths=[K.usable * 0.57, K.usable * 0.14, K.usable * 0.29], repeatRows=1)
    t.setStyle(TableStyle([("FONTNAME", (0, 0), (-1, -1), _BF("regular"))] + TABLE_LOOK + [
                           ("TOPPADDING", (0, 0), (-1, -1), K.fit["small_pad"]), ("BOTTOMPADDING", (0, 0), (-1, -1), K.fit["small_pad"]),
                           ("LEFTPADDING", (0, 0), (-1, -1), 4), ("RIGHTPADDING", (0, 0), (-1, -1), 4)]))
    # NARROWED 14 Oct 2026 (the publishing check): one short line under the table, at 7.5 pt
    out = [P("This month at a glance", K.st_sec), t,
           P("Not reported: needs observed records (counts, gate or camera records). A forecast has none, so the line "
             "is left empty, never estimated.", K.st_grey)]
    # 5 Nov 2026 (group 6, PR 2; card 7): on paper the month's concerns are the glance row only (received · closed). The page
    # holding this table has no room: a table of kinds, then even one grey line of them, took the newsletter to five pages
    # (D43 keeps it at four). The kinds and the median first reply are on the web bulletin, under the same table.
    return out


TRAFFIC_WORD_COLOUR = {"over": "#B91C1C", "near": "#B45309"}       # text-grade red and amber (5:1 or more on white)


def _limit_line(E, r):
    """12 Nov 2026 (A-F8 (a), John's yes): a public traffic limit's second line in "Road works and limits": this month's
    figure, the limit and the plan word, in the web table's words (This month, a day / Limit / Plan); the over word red
    and the near word amber. REPLACES the newsletter's "Traffic limits on local roads" table (9 Nov, v2.1 task 2.1-1),
    which printed every limit a second time on page 4."""
    w = E(r["state"])
    if r["state_key"] in TRAFFIC_WORD_COLOUR:
        w = f"<font color='{TRAFFIC_WORD_COLOUR[r['state_key']]}'><b>{w}</b></font>"
    return (f"<br/><font size=7.5><font color='#64748B'>This month, a day:</font> {E(r['figure'])}"
            f" <font color='#64748B'>· Limit:</font> {E(r['limit'])} <font color='#64748B'>· Plan:</font> {w}</font>")


def _lot_flow(K, L):
    """13 Oct 2026 (W14, D40): "Is <n> t CO2e a lot?" — each row its label, sentence, status word and source."""
    if not L:
        return []
    E, P = K.E, K.P
    st_lab2 = ParagraphStyle("lotl", parent=K.st, fontName=_BF("bold"), fontSize=7.5, leading=9.4, textColor=colors.Color(*GREY))
    rows = []
    for r in L["rows"]:
        stw = ""
        if r.get("status"):
            stw = f" <font color='{bulletin_doc_status(r.get('status_ok'))}'><b>{E(r['status'])}</b></font>"
        # REVERSED 14 Oct 2026 (the publishing check): the row's source is a reference number into Sources (end of page)
        ref = f"<super><font color='#64748B'>{r['ref']}</font></super>" if r.get("ref") else ""
        rows.append([P(E(r["label"].upper()), st_lab2), P(E(r["text"]) + ref + stw)])
    lt = LongTable(rows, colWidths=[K.usable * 0.25, K.usable * 0.75])
    lt.setStyle(TableStyle([("FONTNAME", (0, 0), (-1, -1), _BF("regular")), ("VALIGN", (0, 0), (-1, -1), "TOP"),
                            ("LINEBELOW", (0, 0), (-1, -1), 0.3, colors.Color(0.85, 0.87, 0.9)),
                            ("LINEABOVE", (0, 0), (-1, 0), 0.9, colors.Color(*NAVY_RGB)),
                            ("TOPPADDING", (0, 0), (-1, -1), K.fit["lot_pad"]), ("BOTTOMPADDING", (0, 0), (-1, -1), K.fit["lot_pad"]),
                            ("LEFTPADDING", (0, 0), (-1, -1), 5), ("RIGHTPADDING", (0, 0), (-1, -1), 5)]))
    out = [KeepTogether([P(E(L["title"]), K.st_sec), P(E(L["lede"])), Spacer(1, 1.2 * mm), lt])]
    # 14 Oct 2026: the demo note and the factor check on one line
    out.append(P((f"<font color='#{DEMO_FG_HEX}'><b>{E(L['demo_note'])}</b></font> " if L.get("demo_note") else "")
                 + E(L["checked"]), K.st_grey))
    return out


def build_bulletin_leaflet_pdf(S):
    """
    13 Oct 2026 (D43): the one-page LEAFLET for residents and the working group, from the same view model as the
    newsletter: the brand band, the lede, the four figures, the route map, "This month in brief", how to report a
    lorry, the working hours and other formats, and where to read the full newsletter. One A4 page, always (the
    harness holds it): the map's height gives way before anything spills. 14 Oct 2026: the fit is found on sizing
    passes (no basemap) and the final build fetches the basemap once.
    """
    if rl_canvas is None:
        raise RuntimeError("reportlab is not installed: " + MISSING.get("pdf", ""))
    with _sizing():
        for map_h in LEAFLET_MAP_HEIGHTS:
            if _leaflet(S, map_h)[1] <= 1:
                break
    return _leaflet(S, map_h)[0]       # the final build, with the basemap


LEAFLET_MAP_HEIGHTS = (100 * mm, 90 * mm, 80 * mm, 70 * mm, 60 * mm, 50 * mm)


def _leaflet(S, map_h):
    """One build of the leaflet with the map at `map_h`: (bytes, pages)."""
    buf = io.BytesIO()
    doc, usable = _bulletin_doc(S, "one-page version", buf)   # 10 Nov 2026 (25b): was "leaflet"
    K = _Kit(usable)
    E, P = K.E, K.P
    # 14 Oct 2026 (the publishing check): a heading a resident reads first (it says what the lede said), the four
    # figures and the definition once, the map and its key, the key points and the report strip
    st_head = ParagraphStyle("lh", parent=K.st, fontName=_BF("bold"), fontSize=17, leading=20.5,
                             textColor=colors.Color(*NAVY_RGB))
    story = [P(E(f"Lorries on your roads in {S['month_long']}"), st_head), Spacer(1, 3 * mm), K.figures(S),
             P(E(S["definition"]), K.st_def)]
    story += K.map_block(S, map_h)
    story += K.brief(S)
    story.append(Spacer(1, 2.5 * mm))
    story.append(K.report_box(S))
    story.append(Spacer(1, 1.5 * mm))
    if S.get("newsletter_url"):          # 30 Oct 2026 (task 4b): no typed link, no line
        story.append(P(E(f"Every route, the councils and the carbon are in the full bulletin: {S['newsletter_url']}"), K.st))
    story.append(P(E(S.get("carbon_stamp") or ""), K.st_grey))
    doc.build(story)
    return buf.getvalue(), doc.page


def bulletin_charted(S):
    """How many routes the PDF's route table shows (14 Oct 2026: every route; it was the chart's first 24)."""
    return len(S["routes"])


# ------------------------------------------------------------------ the route map export (14 Oct 2026, backlog item 2)
# 14 Oct 2026, evening (the user: "the only map export to be just the map so it can be added into documents … add certain
# scales as in the CLP template"): ONE A4 landscape page, the map filling it inside a 6 mm margin, drawn at the stated
# scale of one of the CLOCS outline CLP template's three plans (route_map_export.PLANS). The basemap (basemap.py) with the
# chosen routes drawn on it by the bulletin's own drawing (_draw_bulletin_schematic: Volume colours, casings, letter pins),
# clipped to the frame; INSIDE the map a panel top right (the plan, scheme, month, scale, north arrow, legend, the sites
# in frame, what it is, the credit), the scale bar bottom right, the demo tag top left. The PNG for a Word document is
# this page rasterised (route_map_png), so the two never differ. Staff only. Never a screenshot of the browser map.
ROUTE_MAP_PANEL_MAX_PLACES = 16          # sites listed in the panel; more say "+N more sites"
ROUTE_MAP_PANEL_MAX_LAYOUT = 12          # 31 Oct 2026 (4c PR 5): a site layout's styles listed; more say "+N more"
ROUTE_MAP_PNG_DPI = 228                  # the frame (285 mm) comes out ≈ 2,560 px wide: the basemap's own @2x pixels


def _wrap(text, font, size, width):
    from reportlab.lib.utils import simpleSplit
    return simpleSplit(_pdf_safe(text), font, size, width)


def _north_arrow(c, x, y, h=16):
    """A north arrow, the map being north up: a split triangle (left half filled), 'N' above. (x, y) is its foot."""
    w = h * 0.55
    c.saveState()
    c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(0.7); c.setLineJoin(1)
    for fill, sx in ((NAVY_RGB, -1), ((1, 1, 1), 1)):
        p = c.beginPath(); p.moveTo(x, y + h); p.lineTo(x + sx * w / 2, y); p.lineTo(x, y + h * 0.28); p.close()
        c.setFillColorRGB(*fill); c.drawPath(p, stroke=1, fill=1)
    c.setFillColorRGB(*NAVY_RGB); c.setFont(_BF("bold"), 8)
    c.drawCentredString(x, y + h + 2.5, "N")
    c.restoreState()


def _plan_panel(c, S, fw, fh, basemap_ok):
    """The panel inside the map, top right. Returns (x0, y0, w, h)."""
    import route_map_export as rme
    PL = S["plan"]
    pw, pad = rme.PANEL_W_MM * mm, 6
    tw = pw - 2 * pad
    R, B = _BF("regular"), _BF("bold")
    items = []                                              # (height, draw(x, y_top)) top to bottom

    def text(s, font=R, size=7.4, lead=9.2, rgb=NAVY_RGB, width=tw):
        for ln in _wrap(s, font, size, width):
            items.append((lead, lambda x, y, ln=ln: (c.setFillColorRGB(*rgb), c.setFont(font, size),
                                                      c.drawString(x, y - size, ln))))

    def gap(h):
        items.append((h, lambda x, y: None))
    text(PL["name"], B, 12, 15, width=tw - 16)
    text(S["tenant"], B, 8, 10)
    if PL.get("scale_words"):
        text(f"Scale {PL['scale_words']} at A4" + (" (fitted to the routes)" if PL.get("fitted") else ""), B, 8.6, 11)
    if PL.get("centre"):
        text(f"Centred on {PL['centre']}", R, 7.4, 9.2)
    text(S["filter_words"], R, 7.2, 9, GREY)
    gap(4)
    text(S["map_legend_title"], B, 7.8, 10)
    if S.get("leg_legend"):
        # 8 Nov 2026 (v2.1 item 2.1-2): the no-month plan's key — the kinds drawn, then the alternatives in use
        kinds = {lg["kind"].replace("diversion-", "") if not lg["kind"].startswith("diversion-") else "diversion"
                 for lg in S.get("legs") or []}
        for row in S["leg_legend"]:
            if row["kind"] in ("laden", "empty") or row["kind"] in kinds:
                items.append((9.6, lambda x, y, row=row: (_plan_leg_swatch(c, row["kind"], x, y),
                                                          c.setFillColorRGB(*NAVY_RGB), c.setFont(R, 7.4),
                                                          c.drawString(x + 21, y - 7.0, _pdf_safe(row["label"])))))
        alts = S.get("alternatives") or []
        if alts:
            gap(4)
            text("Alternatives in use", B, 7.8, 10)
            for a in alts[:rme.ALTERNATIVES_MAX]:
                text(a["words"], R, 7.2, 9)
            if len(alts) > rme.ALTERNATIVES_MAX:
                text(f"and {len(alts) - rme.ALTERNATIVES_MAX} more", R, 7.2, 9, GREY)
    for g in S["volume_legend"]:
        def sw(x, y, g=g):
            c.setFillColorRGB(*_hex_rgb(g["fill"])); c.setStrokeColorRGB(*_hex_rgb("#1F2024")); c.setLineWidth(0.6)
            c.rect(x, y - 8, 16, 6.5, stroke=1, fill=1)
            c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 7.4)
            c.drawString(x + 21, y - 7.6, _pdf_safe(g["label"]))
        items.append((9.6, sw))
    places = [p for p in PL.get("places") or [] if p.get("letter")]
    # 2 Nov 2026 (John, the CLP's regional plan): every supplier and site listed, never "+N more sites"
    shown = places if S.get("panel_all_places") else places[:ROUTE_MAP_PANEL_MAX_PLACES]
    if shown:
        gap(4)
        text("Sites", B, 7.8, 10)
        for p in shown:
            def site(x, y, p=p):
                c.setFillColorRGB(*NAVY_RGB); c.circle(x + 4, y - 4.6, 4, stroke=0, fill=1)
                c.setFillColorRGB(1, 1, 1); c.setFont(B, 6.5)
                c.drawCentredString(x + 4, y - 6.9, p["letter"])
                c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 7.4)
                c.drawString(x + 12, y - 7.4, _pdf_safe(p["name"])[:44])
            items.append((10, site))
        if len(places) > len(shown):
            text(f"+{len(places) - len(shown)} more sites", R, 7.4, 9.2, GREY)
    # 31 Oct 2026 (task 4c PR 5): the site's layout in the frame — its phase, then only the styles in view
    LY = PL.get("layout")
    if LY and LY.get("legend") is not None:
        import site_layout_paper
        gap(4)
        text(f"Site layout · {LY['phase']}", B, 7.8, 10)
        rows = LY["legend"]
        for kd, key, label, sample in rows[:ROUTE_MAP_PANEL_MAX_LAYOUT]:
            items.append((9.6, lambda x, y, kd=kd, key=key, label=label, sample=sample: (
                site_layout_paper.draw_legend_swatch(c, kd, key, sample, x, y - 8.4, 14, 7),
                c.setFillColorRGB(*NAVY_RGB), c.setFont(R, 7.4), c.drawString(x + 19, y - 7.4, _pdf_safe(label)[:40]))))
        if len(rows) > ROUTE_MAP_PANEL_MAX_LAYOUT:
            text(f"+{len(rows) - ROUTE_MAP_PANEL_MAX_LAYOUT} more on the site layout sheet", R, 7.2, 9, GREY)
        if not rows:
            text("Nothing of it inside this frame.", R, 7.2, 9, GREY)
    # 14 Oct 2026: the community considerations in the frame — only the kinds in view, each with its symbol
    CM = PL.get("community") or {}
    if CM.get("kinds") or CM.get("left_out"):
        gap(4)
        text("Community considerations", B, 7.8, 10)
        for kd in CM["kinds"]:
            lines = _wrap(_pdf_safe(kd["label"]), R, 7.4, tw - 17) or [""]
            for i, ln in enumerate(lines):          # a long label (the cycle routes) wraps inside the panel
                def ck(x, y, kd=kd, ln=ln, first=(i == 0)):
                    if first:
                        _comm_legend_swatch(c, kd, x, y)
                    c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 7.4)
                    c.drawString(x + 17, y - 7.2, ln)
                items.append((9.6 if i == len(lines) - 1 else 8.8, ck))
        # 15 Oct 2026: a kind this plan leaves out (bus stops on the regional plan) is named, not dropped silently
        if CM.get("left_out"):
            text(" and ".join(CM["left_out"]) + " are on the local and site plans.", R, 6.8, 8.4, GREY)
    # 16 Oct 2026 (CLOCS v5 C1): the collision history, when the card added it
    CO = PL.get("collisions")
    if CO is not None:
        gap(4)
        if not CO.get("fetched"):
            text("Collision history: not fetched yet (Config, Map and bulletin).", R, 7.2, 9, GREY)
        else:
            text(f"Police-reported injury collisions, {CO['period']} (DfT)", B, 7.8, 10)
            sev = CO.get("severities") or []
            for s_, word in ((1, "Fatal"), (2, "Serious"), (3, "Slight")):
                if s_ in sev:
                    items.append((9.6, lambda x, y, s_=s_, word=word: (_ce_dot(c, x + 5, y - 4.4, s_),
                                                                       c.setFillColorRGB(*NAVY_RGB), c.setFont(R, 7.4),
                                                                       c.drawString(x + 17, y - 7.2, word))))
            if not sev:
                text("None in this frame.", R, 7.2, 9, GREY)
            if CO.get("ksi_only"):
                text("Killed or seriously injured only; the slight ones are on the local and site plans.", R, 6.8, 8.4, GREY)
            text("Evidence for a route risk assessment, not the assessment.", R, 6.8, 8.4, GREY)
    gap(4)
    if PL.get("view") and not basemap_ok:
        text("No basemap could be had: the routes alone, still to scale.", B, 7, 8.8, DEMO_FG_RGB)
    text(f"{S['as_at']}. Approved lines only. A planning document, not an approved CLP.", R, 6.8, 8.4, GREY)
    if basemap_ok:
        text("Map " + basemap.credit() + ".", R, 6.8, 8.4, GREY)
    if CM.get("credit"):
        text(CM["credit"], R, 6.6, 8.2, GREY)
    if (CO or {}).get("credit") and (CO or {}).get("records"):
        text(CO["credit"], R, 6.6, 8.2, GREY)
    ph = sum(h for h, _ in items) + 2 * pad
    x0, y0 = fw - pw - 6, fh - ph - 6
    c.saveState()
    c.setFillColorRGB(1, 1, 1); c.setFillAlpha(0.93)
    c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(0.6)
    c.rect(x0, y0, pw, ph, stroke=1, fill=1)
    c.restoreState()
    y = y0 + ph - pad
    for h, draw in items:
        draw(x0 + pad, y)
        y -= h
    if PL.get("view"):
        _north_arrow(c, x0 + pw - pad - 6, y0 + ph - pad - 26)
    return x0, y0, pw, ph


def _comm_alpha():
    import community
    return community.FILL_ALPHA     # the colour system's print rule (community.FILL_ALPHA)


COMM_FILL_ALPHA = None          # read through _comm_alpha(); kept as a name for the harnesses' history


def _comm_symbol(c, symbol, colour, x, y, r=3.2):
    """One community considerations symbol centred on (x, y), r points across half its width, with a white edge so it
    reads on the basemap — the same shapes the map draws (map/index.html commSymbolPath)."""
    rgb = _hex_rgb(colour)
    c.saveState()

    def path():
        p = c.beginPath()
        if symbol == "triangle":
            p.moveTo(x, y + r); p.lineTo(x + r, y - r * 0.8); p.lineTo(x - r, y - r * 0.8); p.close()
        elif symbol == "diamond":
            p.moveTo(x, y + r); p.lineTo(x + r, y); p.lineTo(x, y - r); p.lineTo(x - r, y); p.close()
        elif symbol in ("square", "square-h"):
            p.rect(x - r * 0.85, y - r * 0.85, r * 1.7, r * 1.7)
        elif symbol == "cross":
            w = r * 0.42
            p.moveTo(x - w, y + r); p.lineTo(x + w, y + r); p.lineTo(x + w, y + w); p.lineTo(x + r, y + w)
            p.lineTo(x + r, y - w); p.lineTo(x + w, y - w); p.lineTo(x + w, y - r); p.lineTo(x - w, y - r)
            p.lineTo(x - w, y - w); p.lineTo(x - r, y - w); p.lineTo(x - r, y + w); p.lineTo(x - w, y + w); p.close()
        elif symbol == "dot":
            p.circle(x, y, r * 0.62)
        else:
            p.circle(x, y, r * 0.85)
        return p
    c.setStrokeColorRGB(1, 1, 1); c.setLineWidth(1.1); c.setLineJoin(1)
    c.drawPath(path(), stroke=1, fill=0)
    c.setFillColorRGB(*rgb)
    c.drawPath(path(), stroke=0, fill=1)
    if symbol == "square-h":
        c.setFillColorRGB(1, 1, 1); c.setFont(_BF("bold"), r * 1.5)
        c.drawCentredString(x, y - r * 0.5, "H")
    c.restoreState()


def _comm_legend_swatch(c, k, x, y):
    """The panel's swatch for a kind: its symbol, a dashed stroke (cycle) or a tinted box (outlines)."""
    rgb = _hex_rgb(k["colour"])
    if k["symbol"] == "dash":
        c.saveState(); c.setStrokeColorRGB(*rgb); c.setLineWidth(1.6); c.setDash(3, 2)
        c.line(x, y - 4.2, x + 12, y - 4.2); c.restoreState()
    elif k["symbol"] == "fill":
        c.saveState(); c.setFillColorRGB(*rgb); c.setFillAlpha(_comm_alpha()); c.setStrokeColorRGB(*rgb); c.setLineWidth(0.8)
        c.rect(x, y - 7.5, 12, 6.5, stroke=1, fill=1); c.restoreState()
    else:
        _comm_symbol(c, k["symbol"], k["colour"], x + 6, y - 4.2, 3.6)


def _draw_community(c, PL, P, layer):
    """The plan's community considerations: layer 'under' = outlines (light fills, 22 %) and cycle routes (dashed),
    drawn before the routes; layer 'over' = the point symbols, drawn after them."""
    CM = PL.get("community") or {}
    feats = CM.get("features") or []
    if not feats:
        return
    import community
    from community_sources import polygons_of
    kinds = {k["key"]: k for k in community.KINDS}
    c.saveState()
    for f in feats:
        g, kind = f["geometry"], kinds.get(f["properties"]["kind"])
        if not kind:
            continue
        rgb = _hex_rgb(kind["colour"])
        t = g.get("type")
        if layer == "under" and t in ("Polygon", "MultiPolygon"):
            for poly in polygons_of(g):
                p = c.beginPath()
                for ring in poly:
                    pts = [P(x, y) for x, y in ring]
                    p.moveTo(*pts[0])
                    for q in pts[1:]:
                        p.lineTo(*q)
                    p.close()
                c.setFillColorRGB(*rgb); c.setFillAlpha(_comm_alpha())
                c.setStrokeColorRGB(*rgb); c.setStrokeAlpha(1); c.setLineWidth(0.5)
                c.drawPath(p, stroke=1, fill=1, fillMode=0)
        elif layer == "under" and t == "LineString":
            pts = [P(x, y) for x, y in g["coordinates"]]
            p = c.beginPath(); p.moveTo(*pts[0])
            for q in pts[1:]:
                p.lineTo(*q)
            c.setStrokeColorRGB(*rgb); c.setStrokeAlpha(1); c.setLineWidth(1.3); c.setDash(3, 2)
            c.drawPath(p, stroke=1, fill=0)
            c.setDash()
        elif layer == "over" and t == "Point":
            x, y = P(*g["coordinates"][:2])
            _comm_symbol(c, kind["symbol"], kind["colour"], x, y)
    c.restoreState()


def _plan_scale_bar(c, v, fw):
    """The scale bar, bottom right: 1, 2 or 5 × 10^k metres near 50 mm, in four segments, 0 / half / whole labelled.
    11 Nov 2026 (card A-F3): in the organisation's unit, as the bulletin's maps are: a miles organisation reads a road-scale
    plan in miles ("0 2.5 5 miles"); a bar under 1 km (a site plan) stays in metres, as site drawings are. Returns the
    bar's length in metres."""
    import basemap
    k = fw / v["w"]
    metres, px = basemap.bar_metres(v, 50 * mm / k)
    half, whole = basemap.length_words(metres / 2).replace(" km", "").replace(" m", ""), basemap.length_words(metres)
    if _du() == "mi" and metres >= 1000:
        mi, px = basemap.bar_miles(v, 50 * mm / k)
        metres = mi * 1609.344
        half, whole = f"{mi / 2:g}", f"{mi:g} " + ("mile" if mi == 1 else "miles")
    bar = px * k
    x1, y = fw - 16, 24
    x0 = x1 - bar
    c.saveState()
    c.setFillColorRGB(1, 1, 1); c.setFillAlpha(0.9)
    c.rect(x0 - 10, y - 6, bar + 22, 20, stroke=0, fill=1)
    c.restoreState()
    c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(0.6)
    for i in range(4):
        c.setFillColorRGB(*(NAVY_RGB if i % 2 == 0 else (1, 1, 1)))
        c.rect(x0 + i * bar / 4, y - 1.5, bar / 4, 3.5, stroke=1, fill=1)
    c.setFillColorRGB(*NAVY_RGB); c.setFont(_BF("regular"), 6.8)
    c.drawCentredString(x0, y + 4.5, "0")
    c.drawCentredString(x0 + bar / 2, y + 4.5, half)
    c.drawCentredString(x1, y + 4.5, whole)
    return metres


def build_route_map_pdf(S):
    """The plan as ONE A4 landscape page: exactly at its stated scale (route_map_export.plan) when printed at 100 %."""
    if rl_canvas is None:
        raise RuntimeError("reportlab is not installed: " + MISSING.get("pdf", ""))
    import basemap
    import route_map_export as rme
    if not S.get("plan"):
        rme.plan(S)
    PL = S["plan"]
    buf = io.BytesIO()
    W, H = landscape(A4)
    m = rme.MARGIN_MM * mm
    fw, fh = W - 2 * m, H - 2 * m
    c = rl_canvas.Canvas(buf, pagesize=(W, H))
    c.setTitle(_pdf_safe(f"{S['tenant']} · {PL['name']} · {S['month_long']}"))
    c.setAuthor("Wayscope")
    c.translate(m, m)
    v = PL.get("view")
    png = basemap.fetch(v) if (v and not getattr(_SIZING, "on", False)) else None
    c.saveState()
    clip = c.beginPath(); clip.rect(0, 0, fw, fh); c.clipPath(clip, stroke=0, fill=0)
    if png:
        c.drawImage(ImageReader(io.BytesIO(png)), 0, 0, width=fw, height=fh)
    else:
        c.setFillColorRGB(0.965, 0.969, 0.973); c.rect(0, 0, fw, fh, stroke=0, fill=1)
    if v:
        k = fw / v["w"]

        def P(lon, lat):
            x, y = basemap.project(v, lon, lat)
            return x * k, fh - y * k
        _draw_community(c, PL, P, "under")       # 14 Oct 2026: outlines and cycle routes under the routes
        LY = PL.get("layout")
        if LY and LY.get("things"):               # 31 Oct 2026 (task 4c PR 5): the site's layout, under the routes
            import site_layout_paper
            T = site_layout_paper.draw(c, LY["things"], P, k / basemap.m_per_px(v["lat"], v["zoom"]))
            LY["legend"] = site_layout_paper.legend_rows(T, lambda x, y: 0 <= x <= fw and 0 <= y <= fh)
        _draw_bulletin_schematic(c, S, 0, 0, fw, fh, P=P)
        _draw_community(c, PL, P, "over")        # the symbols over them
        for sev in (3, 2, 1):                     # 16 Oct 2026 (CLOCS v5 C1): the collision history, KSI on top
            for r in (PL.get("collisions") or {}).get("records") or []:
                if r["severity"] == sev:
                    _ce_dot(c, *P(r["lon"], r["lat"]), sev)
    else:
        c.setFillColorRGB(*GREY); c.setFont(_BF("regular"), 10)
        c.drawCentredString((fw - rme.PANEL_W_MM * mm) / 2, fh / 2,
                            "No approved route for these filters." if S.get("no_month")
                            else "No approved line on the chosen routes in this month.")
    c.restoreState()
    PL["drawn"] = "mapbox" if png else ("routes only" if v else "empty")
    _map_tag(c, S.get("map_demo_tag"), fw, fh)
    _plan_panel(c, S, fw, fh, bool(png))
    if v:
        _plan_scale_bar(c, v, fw)
    c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(0.6)
    c.rect(0, 0, fw, fh, stroke=1, fill=0)
    c.showPage()
    c.save()
    return buf.getvalue()


def route_map_png(pdf_bytes, dpi=ROUTE_MAP_PNG_DPI):
    """The plan's PDF page as a PNG for a Word document: rasterised (pypdfium2), the white margin cut off, the DPI written
    into the file so Word places it at its printed width (285 mm; Word shrinks it to the page's margins)."""
    try:
        import pypdfium2 as pdfium
    except ImportError:
        raise RuntimeError("the PNG needs pypdfium2, which is not installed here (backend/requirements.txt)")
    import route_map_export as rme
    pdf = pdfium.PdfDocument(pdf_bytes)
    try:
        page = pdf[0]
        img = page.render(scale=dpi / 72.0).to_pil()
        page.close()
    finally:
        pdf.close()
    cut = max(0, int(round(rme.MARGIN_MM / 25.4 * dpi)) - 1)      # keep the frame's keyline
    img = img.crop((cut, cut, img.width - cut, img.height - cut)).convert("RGB")
    out = io.BytesIO()
    img.save(out, "PNG", dpi=(dpi, dpi))
    return out.getvalue()


# =====================================================================================================================
# 16 Oct 2026 (CLOCS v5 C3; notes/clocs-v5-gap-1016.md) — the ROUTE SHEET for drivers: one A4 portrait page per route
# (route_sheet.py gathers it). Top to bottom: the heading; the whole route (the loaded leg green, the empty return amber,
# both solid with a white edge and each left of its own travel, a stretch on a haul road dotted and thinner — the public
# map's look since 23 Oct 2026; until then loaded blue and the return dashed slate; A = load point, B = site); the last
# mile beside "Arriving" / "Leaving" / "Lorry limits"; then the typed words (why this route,
# the permitted diversions, the site rules at B and A) in two columns; the footer. The body text steps down a size
# until the page fits, so the longest typed words (network.SHEET_TEXT_MAX each) still make ONE page.
# 27 Nov 2026 (claude/route-line-spec): the Route sheet's lines are the route-line table's (route_line_styles, "route_sheet")
RS_LOADED = _RLS.get("loaded_leg", "route_sheet", "color")    # 26 Nov 2026 (Q10, John: "Go with blue"): dark blue out (green #059669 since 23 Oct)
RS_RETURN = _RLS.get("empty_leg", "route_sheet", "color")     # …and light blue back, solid (amber #f59e0b since 23 Oct; slate, dashed, before)
RS_CASING = _RLS.get("loaded_leg", "route_sheet", "casing")   # the white edge under each leg
RS_W, RS_CASING_EXTRA = _RLS.get("loaded_leg", "route_sheet", "width"), _RLS.get("loaded_leg", "route_sheet", "casing_extra")  # pt: the leg and how much wider its edge is
RS_HAUL_W, RS_HAUL_GAP = _RLS.get("haul_stretch", "route_sheet", "width"), _RLS.get("haul_stretch", "route_sheet", "gap")  # pt: a haul-road stretch is dots (zero-length dashes, round caps), thinner
RS_OFFSET = _RLS.get("loaded_leg", "route_sheet", "offset")   # pt: each leg sits this far left of its own travel, so a road used both ways shows both
RS_IN, RS_OUT = "#15803D", "#B91C1C"      # the gate a lorry comes in by / leaves by (squares on the last mile)
RS_BOTH = "#1F2024"              # one gate both ways (navy)
RS_BODY_SIZES = (8.4, 7.8, 7.2)
#: 25 Nov 2026 (card 4): the "Take care on this route" block's own sizes when it is too long at the body's smallest
RS_TK_SIZES = (6.8, 6.4)


def _rs_offset(pts, d):
    """A polyline (page points) moved `d` points to the left of its direction of travel: each vertex along the mean of
    its two segments' normals. The return leg is drawn beside the loaded one, so on a road both use both still show."""
    if not d or len(pts) < 2:
        return pts
    import math as _m
    normals = []
    for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
        L = _m.hypot(x2 - x1, y2 - y1) or 1.0
        normals.append((-(y2 - y1) / L, (x2 - x1) / L))
    out = []
    for i, (x, y) in enumerate(pts):
        a = normals[max(0, i - 1)]
        b = normals[min(len(normals) - 1, i)]
        nx, ny = a[0] + b[0], a[1] + b[1]
        L = _m.hypot(nx, ny)
        nx, ny = (nx / L, ny / L) if L > 1e-9 else a
        out.append((x + nx * d, y + ny * d))
    return out


def _rs_line(c, P, coords, colour, width, dots=False, offset=0.0, edge=None):
    """A leg (solid, in its colour, a white edge under it) or, with `dots`, a haul-road stretch: thinner dots over a white
    cut-out the leg's full width (so the leg in the picture beneath does not show through). `offset` points left of travel."""
    if len(coords) < 2:
        return
    pts = _rs_offset([P(*q) for q in coords], offset)
    p = c.beginPath()
    p.moveTo(*pts[0])
    for q in pts[1:]:
        p.lineTo(*q)
    c.saveState()
    c.setLineCap(1); c.setLineJoin(1)
    c.setStrokeColorRGB(*_hex_rgb(RS_CASING)); c.setLineWidth(width + (RS_CASING_EXTRA if edge is None else edge))
    c.drawPath(p, stroke=1, fill=0)
    c.setStrokeColorRGB(*_hex_rgb(colour)); c.setLineWidth(width)
    if dots:
        c.setDash([0, RS_HAUL_GAP], 0)
    c.drawPath(p, stroke=1, fill=0)
    c.restoreState()


def _rs_overlays(v, w, legs):
    """The legs as Static Images path overlays — every leg's white edge first, then every leg's colour, each left of its
    travel and simplified to the picture's pixels — or None when even the thinnest form would overflow the API's URL
    (basemap.URL_MAX): then _rs_map draws them over the picture, as it did before 23 Oct 2026."""
    import basemap
    ppt = v["w"] / w                      # picture pixels per page point
    for tol, with_edge in ((0.8, True), (0.8, False), (2.0, False)):
        lines = [(basemap.offset_lonlat(v, basemap.simplify_px(v, coords, tol), offset * ppt), colour)
                 for coords, colour, offset in legs if len(coords) >= 2]
        if not lines:
            return None
        out = ([basemap.path_overlay(line, (RS_W + RS_CASING_EXTRA) * ppt, RS_CASING) for line, _ in lines] if with_edge else []) \
            + [basemap.path_overlay(line, RS_W * ppt, colour) for line, colour in lines]
        if len(basemap.url(v, "", overlays=out, before_layer=basemap.labels_layer())) <= basemap.URL_MAX:
            return out
    return None


def _rs_pin(c, x, y, letter, rgb=NAVY_RGB, r=5.2):
    c.setStrokeColorRGB(1, 1, 1); c.setLineWidth(0.9)
    c.setFillColorRGB(*rgb); c.circle(x, y, r, stroke=1, fill=1)
    c.setFillColorRGB(1, 1, 1); c.setFont(_BF("bold"), 7.4)
    c.drawCentredString(x, y - 2.6, letter)


def _rs_gate(c, x, y, colour):
    c.setStrokeColorRGB(1, 1, 1); c.setLineWidth(0.9)
    c.setFillColorRGB(*_hex_rgb(colour)); c.rect(x - 3.6, y - 3.6, 7.2, 7.2, stroke=1, fill=1)


# 29 Oct 2026 (task 3c): the holding area's mark — a blue square with a white H (the lorry-park sign's look), and the
# chevrons along the run from it to the gate ("called forward"); one ink, a white halo, no dots, no violet
RS_HOLD = "#1D4ED8"
RS_CHEVRON_EVERY_PT = _RLS.get("holding_chevrons", "route_sheet", "every")
_RS_CHEV = _RLS.spec("holding_chevrons", "route_sheet")


def _rs_hmark(c, x, y, s=5.2):
    c.saveState()
    c.setStrokeColorRGB(1, 1, 1); c.setLineWidth(0.9)
    c.setFillColorRGB(*_hex_rgb(RS_HOLD)); c.rect(x - s, y - s, 2 * s, 2 * s, stroke=1, fill=1)
    c.setFillColorRGB(1, 1, 1); c.setFont(_BF("bold"), 7.4)
    c.drawCentredString(x, y - 2.6, "H")
    c.restoreState()


def _rs_chevrons(c, P, coords, every=RS_CHEVRON_EVERY_PT):
    """Small chevrons along a polyline (page points), each pointing the way of travel, a white halo under each."""
    pts = [P(*q) for q in coords]
    if len(pts) < 2:
        return
    import math as _m
    c.saveState()
    c.setLineCap(1); c.setLineJoin(1)
    run, nxt = 0.0, every / 2
    for (ax, ay), (bx, by) in zip(pts, pts[1:]):
        seg = _m.hypot(bx - ax, by - ay)
        if seg <= 0:
            continue
        ux, uy = (bx - ax) / seg, (by - ay) / seg
        while nxt <= run + seg:
            t = nxt - run
            px, py = ax + ux * t, ay + uy * t
            for colour, wd in ((_RS_CHEV["casing"], _RS_CHEV["casing_width"]), (_RS_CHEV["color"], _RS_CHEV["width"])):
                c.setStrokeColorRGB(*_hex_rgb(colour)); c.setLineWidth(wd)
                p = c.beginPath()
                p.moveTo(px - ux * 2.4 - uy * 2.2, py - uy * 2.4 + ux * 2.2)
                p.lineTo(px, py)
                p.lineTo(px - ux * 2.4 + uy * 2.2, py - uy * 2.4 - ux * 2.2)
                c.drawPath(p, stroke=1, fill=0)
            nxt += every
        run += seg
    c.restoreState()


def _rs_map(c, S, v, x, y, w, h, legs, *, pins=(), gates=(), community=None, empty_words="", haul=(), marks=(), chevrons=()):
    """One map box at (x, y), w x h points: the basemap, the legs, the haul-road stretches, the pins, the scale bar, the
    north arrow. 23 Oct 2026 (the route line redesign): the legs go INTO the basemap request as path overlays under the
    road names (basemap.labels_layer(), the chosen style's) whenever the URL fits — the names print over the lines as on the public map; else
    they are drawn here over the picture, as before. The haul-road stretches (`haul`: dots over a cut-out), the community
    layer, the gates and the pins are always drawn here. Returns True when a basemap was drawn."""
    import basemap
    c.saveState()
    c.translate(x, y)
    clip = c.beginPath(); clip.rect(0, 0, w, h); c.clipPath(clip, stroke=0, fill=0)
    sizing = getattr(_SIZING, "on", False)
    overlays = _rs_overlays(v, w, legs) if (v and legs and not sizing) else None
    png = None
    if v and not sizing:
        png = basemap.fetch(v, overlays=overlays, before_layer=basemap.labels_layer() if overlays else None)
        if png is None and overlays:          # the request with the legs was refused: the plain picture, the legs drawn over it
            overlays = None
            png = basemap.fetch(v)
    in_picture = bool(png and overlays)
    S["map_legs_in_basemap"] = in_picture
    if png:
        c.drawImage(ImageReader(io.BytesIO(png)), 0, 0, width=w, height=h)
    else:
        c.setFillColorRGB(0.965, 0.969, 0.973); c.rect(0, 0, w, h, stroke=0, fill=1)
    k = w / v["w"] if v else 1

    def P(lon, lat):
        px, py = basemap.project(v, lon, lat)
        return px * k, h - py * k
    if v:
        if community:
            _draw_community(c, {"community": community}, P, "under")
        if not in_picture:
            for coords, colour, offset in legs:
                _rs_line(c, P, coords, colour, RS_W, offset=offset)
        for coords, colour, offset in haul:
            _rs_line(c, P, coords, colour, RS_HAUL_W, dots=True, offset=offset, edge=RS_W + RS_CASING_EXTRA - RS_HAUL_W)
        for coords in chevrons:                   # 29 Oct 2026 (task 3c): the run from the holding area to the gate
            _rs_chevrons(c, P, coords)
        if community:
            _draw_community(c, {"community": community}, P, "over")
    else:
        c.setFillColorRGB(*GREY); c.setFont(_BF("regular"), 9)
        c.drawCentredString(w / 2, h / 2, _pdf_safe(empty_words))
    c.restoreState()
    c.saveState()
    c.translate(x, y)
    _map_tag(c, S.get("map_demo_tag"), w, h)
    if v:
        _plan_scale_bar(c, v, w)
        _north_arrow(c, w - 14, h - 30)
        # the gates and the pins last, so the scale bar's box can never cover B (clipped to the frame like the lines)
        clip = c.beginPath(); clip.rect(0, 0, w, h); c.clipPath(clip, stroke=0, fill=0)
        for at, colour in gates:
            if at:
                _rs_gate(c, *P(*at), colour)
        for at, letter in pins:
            if at:
                _rs_pin(c, *P(*at), letter)
        for at in marks:                          # 29 Oct 2026 (task 3c): the H badge, last like the pins
            if at:
                _rs_hmark(c, *P(*at))
    c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(0.6)
    c.rect(0, 0, w, h, stroke=1, fill=0)
    c.restoreState()
    return bool(png)


def _rs_block(c, x, y, w, head, body, size, draw=True, grey_body=False):
    """A heading and its wrapped lines; body is a string or a list of strings. Returns the height used."""
    R, B = _BF("regular"), _BF("bold")
    lead = size * 1.28
    used = 0.0
    if head:
        for ln in _wrap(head, B, size + 0.8, w) or [""]:
            if draw:
                c.setFillColorRGB(*NAVY_RGB); c.setFont(B, size + 0.8)
                c.drawString(x, y - used - (size + 0.8), ln)
            used += (size + 0.8) * 1.3
        used += 2
    paras = body if isinstance(body, list) else [body]
    for para in paras:
        for ln in _wrap(para or "", R, size, w) or [""]:
            if draw:
                c.setFillColorRGB(*(GREY if grey_body else NAVY_RGB)); c.setFont(R, size)
                c.drawString(x, y - used - size, ln)
            used += lead
        used += 1.5
    return used + 4


def _rs_take_care(c, x, y, w, P, size, draw=True, cols=1, holding=False):
    """
    25 Nov 2026 (the Look-ahead rethink, card 4): the "Take care on this route" block (route_points.points) drawn at
    (x, y) in width w; cols=1 stacks the two ways (the right-hand column), cols=2 sets them side by side (full width, a
    diversion's page). A 1 pt ink rule over its title, no box. Returns the height used. Never draws a map.
    """
    R, B = _BF("regular"), _BF("bold")
    lead = size * 1.28
    INK = (0.09, 0.10, 0.12)

    def para(t, font, sz, colour, xx, ww, top):
        h = 0.0
        for ln in _wrap(_pdf_safe(t), font, sz, ww) or [""]:
            if draw:
                c.setFillColorRGB(*colour); c.setFont(font, sz); c.drawString(xx, top - h - sz, ln)
            h += sz * 1.28
        return h

    used = 0.0
    if draw:
        c.saveState(); c.setStrokeColorRGB(*INK); c.setLineWidth(1.0); c.line(x, y, x + w, y); c.restoreState()
    used += 3
    used += para(P["head"], B, size + 1.6, INK, x, w, y - used) + 2
    for i, t in enumerate(P.get("sentences") or []):
        used += para(t, B if i == 0 else R, size, NAVY_RGB, x, w, y - used) + 1.5
    for cl in P.get("closures") or []:
        used += para(cl["text"], B, size, NAVY_RGB, x, w, y - used) + 1.5
    if P.get("nothing"):
        used += para(P["nothing"], R, size, NAVY_RGB, x, w, y - used) + 1.5
    import route_points as _rpl
    legs = _rpl.legs_shown(P)             # 26 Nov 2026: nothing stored = the one sentence, no way columns (card 4)
    gap = 6 * mm
    colw = (w - gap) / 2 if cols == 2 else w
    meas = c if c is not None else None
    ring_r = size * 0.34                  # 26 Nov 2026 (card 4 as drawn): the red ring before a limit's figure
    ring_w = 2 * ring_r + size * 0.45
    ws = [(i["w"], True) for L in legs for i in L["limits"]] + [(i["w"], False) for L in legs for i in L["places"]]
    wc = (max([(meas.stringWidth(_pdf_safe(t), B, size) if meas else len(t) * size * 0.55) + (ring_w if lim else 0)
               for t, lim in ws] or [0]) + 6)
    wc = min(max(wc, 12 * mm), 26 * mm)

    def leg_block(L, xx, top):
        h = para(f"{L['title']} · {L['length']}" if L.get("length") else L["title"], B, size, NAVY_RGB, xx, colw, top) + 1
        rows = [(i["w"], i["text"], True) for i in L["limits"]] + [(i["w"], i["text"], False) for i in L["places"]]
        if not rows and not L.get("more") and not L.get("shared"):
            h += para("Nothing held this way.", R, size, GREY, xx, colw, top - h) + 1
        for wtxt, txt, is_lim in rows:
            if draw:
                fx = xx
                if is_lim:
                    lw = size * 0.15
                    c.saveState(); c.setStrokeColor(colors.HexColor(_rpl.LIMIT_RING)); c.setLineWidth(lw)
                    c.circle(xx + ring_r + lw / 2, top - h - size * 0.66, ring_r, stroke=1, fill=0); c.restoreState()
                    fx = xx + ring_w
                c.setFillColorRGB(*NAVY_RGB); c.setFont(B if is_lim else R, size); c.drawString(fx, top - h - size, _pdf_safe(wtxt))
            h += para(txt, R if is_lim else B, size, NAVY_RGB, xx + wc, colw - wc, top - h) + 1
        return h

    if cols == 2 and len(legs) == 2:
        top = y - used - 2
        used += 2 + max(leg_block(legs[0], x, top), leg_block(legs[1], x + colw + gap, top))
    else:
        for L in legs:
            used += 2 + leg_block(L, x, y - used - 2)
    if holding and P.get("holding"):
        used += para(P["holding"], R, size, NAVY_RGB, x, w, y - used - 2) + 3.5
    used += 2
    if draw:
        c.saveState(); c.setStrokeColorRGB(0.78, 0.78, 0.80); c.setLineWidth(0.4); c.line(x, y - used, x + w, y - used)
        c.restoreState()
    used += 2
    import route_points as _rp
    foot = P["foot"] + ((" " + _rp.checked_words(P)) if _rp.checked_words(P) else "")   # "Limits checked 24 Nov 2026."
    used += para(foot, R, size - 0.6, GREY, x, w, y - used)
    return used + 6


def route_sheet_lines(S):
    """The words of the Arriving and Leaving blocks (route_sheet.sheet's gates, hours and no-delivery windows)."""
    e, x_, lo, li = S["entry"], S["exit"], S["load_exit"], S.get("load_entry") or {}
    # 17 Oct 2026: a gate with no hours typed says so and names the default the planning rests on (never printed as if
    # the gate's own); the gate's shut windows, when typed, on their own line
    arriving = [f"Gate in: {e['name'] or 'the site (no gate typed)'}",
                ("Open " + e["hours"] if e.get("hours")
                 else (f"Open hours: none typed for this gate (planned on {e['default_hours']}, the default)"
                       if e.get("default_hours") else "Open hours: not typed"))
                + (f", {e['closed']}" if e.get("closed") else "")]
    if e.get("shut"):
        arriving.append(f"Gate shut {e['shut']}")
    # 29 Oct 2026 (task 3c): the holding area first — three steps before the gate, then its rules as typed
    H = S.get("holding")
    if H and H.get("leg") == "loaded":
        arriving = _holding_steps(H, "the gate") + ["3. Then drive to the gate:"] + arriving
    elif H and H.get("leg") == "return":
        arriving.append(f"On the way back to A, this lorry calls off at {H['name']} (see Leaving B).")
    arriving += [
                ("No deliveries " + S["peak_words"] + " (the scheme's no-delivery windows)") if S.get("peak_words")
                else "No-delivery windows: none typed for the scheme"]
    leaving = [f"Gate out: {x_['name'] or 'the site (no gate typed)'}"
               + (f" (shut {x_['shut']})" if x_.get("shut") and x_.get("at") != e.get("at") else ""),
               "Then follow the light blue route back to A" + (f": {S['return_words']}." if S.get("return_words") else ".")]
    if li.get("name"):
        # 17 Oct 2026 (review): A's gate in, with its hours or the default (said so), closed days and shut times
        hw = ("open " + li["hours"]) if li.get("hours") else (
            f"open hours none typed (planned on {li['default_hours']}, the default)" if li.get("default_hours")
            else "open hours not typed")
        leaving.append(f"At A, come in by {li['name']}: {hw}" + (f", {li['closed']}" if li.get("closed") else "")
                       + (f", shut {li['shut']}" if li.get("shut") else "") + ".")
    if lo.get("name"):
        leaving.append(f"At A, leave loaded by {lo['name']}.")
    if H and H.get("leg") == "return":
        leaving = leaving[:1] + _holding_steps(H, "A's gate") + ["3. Then drive to A's gate:"] + leaving[1:]
    return arriving, leaving


def _holding_steps(H, gate_word):
    """29 Oct 2026 (task 3c): the first two of the three numbered steps for a lorry that calls off at a holding area."""
    g = H.get("gate") or {}
    where = []
    if H.get("before_words"):
        where.append(("on this route, " if not H.get("straight") else "") + H["before_words"])
    hours = ("open " + g["hours"]) if g.get("hours") else (
        f"open hours none typed (planned on {g['default_hours']}, the default)" if g.get("default_hours") else None)
    if hours:
        where.append(hours + (f", {g['closed']}" if g.get("closed") else ""))
    if H.get("spaces"):
        where.append(f"{H['spaces']} spaces")
    line1 = f"1. Go to {H['name']} first" + (": " + "; ".join(where) if where else "") + "."
    if H.get("straight"):
        line1 += " (This route's line does not pass it: the run from it to the gate is drawn straight.)"
    # 25 Nov 2026 (card 4): the Driver sheet's words, "until called to site"
    return [line1, "2. Wait there until called to site."]


def route_sheet_blocks(S):
    """The typed words in the order printed: (heading, text, not_typed). REVERSED 11 Nov 2026 (CLOCS card B-F2, John's
    yes): a part with nothing typed is left out (it printed "Not typed", which tells a driver nothing); the Routes
    screen tells the planner which words are missing instead. not_typed stays in the tuple (always False now)."""
    out = []
    heads = [("Why this route", S.get("route_reason")),
             # 25 Nov 2026 (card 4): the field's own name; "diversion" is a dated closure's way round on this sheet
             ("Permitted deviations", S.get("permitted_deviations")),
             (f"Site rules at B, {S['dest']}", S.get("site_rules_dest")),
             (f"Site rules at A, {S['origin']}", S.get("site_rules_origin"))]
    H = S.get("holding")
    if H:          # 29 Oct 2026 (task 3c): the holding area's own rules, as typed on it
        heads.insert(2, (f"Site rules at H, {H['name']}", H.get("site_rules")))
    for head, v in heads:
        if v and str(v).strip():
            out.append((head, v, False))
    return out


def build_route_sheet_pdf(S):
    """The route sheet as ONE A4 portrait page (route_sheet.sheet + route_sheet.views)."""
    if rl_canvas is None:
        raise RuntimeError("reportlab is not installed: " + MISSING.get("pdf", ""))
    import route_sheet as rs
    if "view1" not in S:
        rs.views(S)
    W, H = A4
    m = rs.MARGIN_MM * mm
    cw = W - 2 * m
    R, B = _BF("regular"), _BF("bold")
    words_blocks = route_sheet_blocks(S)
    arriving, leaving = route_sheet_lines(S)
    e, x_ = S["entry"], S["exit"]
    if "take_care" not in S:               # 25 Nov 2026 (card 4): the block in place of the limit lines
        S["take_care"] = rs.take_care(S)
    TK = S.get("take_care")

    def layout(size, draw, c=None, place="side", tk=None):
        """Lays the page out top down at body size `size`; returns the lowest y used (points from the bottom)."""
        y = H - m
        if draw:
            c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 18); c.drawString(m, y - 18, "Route sheet")
            c.setFont(B, 9); c.drawRightString(W - m, y - 9, _pdf_safe(S["tenant"]))
            c.setFillColorRGB(*GREY); c.setFont(R, 8); c.drawRightString(W - m, y - 20, f"Issued {S['issued']}")
            if S.get("demo_notice"):
                c.setFillColorRGB(*DEMO_FG_RGB); c.setFont(B, 8)
                c.drawRightString(W - m, y - 31, _pdf_safe("DEMO · " + S["demo_notice"]))
        y -= 26
        for ln in _wrap(f"{S['origin']}  →  {S['dest']}", B, 13, cw * 0.72):
            if draw:
                c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 13); c.drawString(m, y - 13, ln)
            y -= 16
        sub = " · ".join(w for w in (S["route_id"], S.get("team"), S.get("material"),
                                     (f"drawn for the {S['vehicle_text']}" if S.get("vehicle_text") else None),
                                     (f"calls at {S['holding']['name']}" if S.get("holding") else None)) if w)
        for ln in _wrap(sub, R, 8.4, cw):
            if draw:
                c.setFillColorRGB(*GREY); c.setFont(R, 8.4); c.drawString(m, y - 8.4, ln)
            y -= 11
        y -= 4
        # the whole route
        h1 = rs.MAP1_H_MM * mm
        if draw:
            S["basemap"] = _rs_map(c, S, S.get("view1"), m, y - h1, cw, h1,
                                   [(S["loaded"], RS_LOADED, RS_OFFSET), (S["return"], RS_RETURN, RS_OFFSET)],
                                   haul=[(p, RS_LOADED, RS_OFFSET) for p in S.get("haul_loaded") or []]
                                        + [(p, RS_RETURN, RS_OFFSET) for p in S.get("haul_return") or []],
                                   pins=((S["loaded"][0] if S["loaded"] else None, "A"),
                                         (S["loaded"][-1] if S["loaded"] else None, "B")),
                                   marks=((S["holding"]["point"],) if S.get("holding") else ()),
                                   chevrons=((S["holding"]["run"],) if (S.get("holding") and S["holding"].get("run")) else ()),
                                   empty_words="No road route has been worked out for this route yet.")
        y -= h1 + 4
        if draw:                                   # the legend under it
            lx = m
            HOLD = S.get("holding")                  # not H: the page height is H in this function
            if HOLD and HOLD.get("leg") == "loaded":    # 29 Oct 2026 (task 3c): A to H, H to B when called, back with no stop
                swatches = [(RS_LOADED, False, "Loaded, A to H" + (f": {HOLD['to_h_words']}" if HOLD.get("to_h_words") else "")),
                            (RS_LOADED, False, "H to B when called" + (f": {HOLD['h_to_gate_words']}" if HOLD.get("h_to_gate_words") else "")),
                            (RS_RETURN, False, "Empty, back to A (no stop at H)")]
            elif HOLD and HOLD.get("leg") == "return":
                swatches = [(RS_LOADED, False, "Loaded, A to B" + (f": {S['loaded_words']}" if S.get("loaded_words") else "")),
                            (RS_RETURN, False, "Empty, back to H" + (f": {HOLD['to_h_words']}" if HOLD.get("to_h_words") else "")),
                            (RS_RETURN, False, "H to A when called" + (f": {HOLD['h_to_gate_words']}" if HOLD.get("h_to_gate_words") else ""))]
            else:
                swatches = [(RS_LOADED, False, "Loaded, A to B" + (f": {S['loaded_words']}" if S.get("loaded_words") else "")),
                            (RS_RETURN, False, "Empty, back to A")]
            if S.get("haul_loaded") or S.get("haul_return"):
                swatches.append((RS_LOADED, True, "On a haul road"))
            for colour, dots, words in swatches:
                c.saveState(); c.setLineCap(1); c.setStrokeColorRGB(*_hex_rgb(colour)); c.setLineWidth(RS_HAUL_W if dots else RS_W)
                if dots:
                    c.setDash([0, RS_HAUL_GAP], 0)
                c.line(lx, y - 4, lx + 18, y - 4); c.restoreState()
                t = _pdf_safe(words)
                c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 7.8); c.drawString(lx + 22, y - 6.6, t)
                lx += 22 + c.stringWidth(t, R, 7.8) + 14
            for letter, words in (("A", "load point"), ("B", "site")):
                _rs_pin(c, lx + 5, y - 4, letter, r=4.6)
                c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 7.8); c.drawString(lx + 13, y - 6.6, words)
                lx += 13 + c.stringWidth(words, R, 7.8) + 12
            if S.get("holding"):
                _rs_hmark(c, lx + 5, y - 4, s=4.6)
                words = "holding area"
                c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 7.8); c.drawString(lx + 13, y - 6.6, words)
                lx += 13 + c.stringWidth(words, R, 7.8) + 12
        y -= 16
        # the last mile, and beside it arriving / leaving / limits
        w2, h2 = rs.MAP2_W_MM * mm, rs.MAP2_H_MM * mm
        hrun = bool(S.get("holding_run_view") and S.get("holding"))
        if draw:
            c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 9.2)
            c.drawString(m, y - 9.2, "From the holding area to the gate" if hrun
                         else f"The last mile: about {rs.LAST_MILE_M / 1000:g} km in and out of B")
        top2 = y - 14
        if draw:
            _rs_map(c, S, S.get("view2"), m, top2 - h2, w2, h2,
                    [((S["holding"]["run"] if hrun else S["last_mile_in"]), RS_LOADED, RS_OFFSET), (S["last_mile_out"], RS_RETURN, RS_OFFSET)],
                    haul=[(p, RS_LOADED, RS_OFFSET) for p in S.get("haul_last_in") or []]
                         + [(p, RS_RETURN, RS_OFFSET) for p in S.get("haul_last_out") or []],
                    pins=((S["loaded"][-1] if S["loaded"] else None, "B"),),
                    marks=((S["holding"]["point"],) if S.get("holding") else ()),
                    chevrons=((S["holding"]["run"],) if (S.get("holding") and S["holding"].get("run")) else ()),
                    gates=(((e.get("at"), RS_BOTH),) if S.get("same_gate") else ((e.get("at"), RS_IN), (x_.get("at"), RS_OUT)))
                          if S.get("drawn") else (),
                    community=S.get("community"), empty_words="No road route to draw.")
        yl = top2 - h2 - 3
        CM = S.get("community") or {}
        gates_drawn = [(cl, wd) for at, cl, wd in (((e.get("at"), RS_BOTH, "Gate in and out"),) if S.get("same_gate") else
                                                   ((e.get("at"), RS_IN, "Gate in"), (x_.get("at"), RS_OUT, "Gate out")))
                       if at and S.get("drawn")]
        if draw:                                   # the last mile's legend: the gates drawn, the community kinds in view
            lx = m
            for colour, words in gates_drawn:
                _rs_gate(c, lx + 4, yl - 4, colour)
                c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 7.4); c.drawString(lx + 11, yl - 6.4, words)
                lx += 11 + c.stringWidth(words, R, 7.4) + 10
        yl -= 11 if gates_drawn else 0
        for note in S.get("gate_notes") or []:     # a leg that ends far from its gate, in metres
            for ln in _wrap(note, R, 7.2, w2):
                if draw:
                    c.setFillColorRGB(*DEMO_FG_RGB); c.setFont(R, 7.2); c.drawString(m, yl - 6.4, ln)
                yl -= 9
            yl -= 2
        kinds = CM.get("kinds") or []
        if kinds:
            row_x = m
            for kd in kinds:
                t = _pdf_safe(kd["label"])
                tw = c.stringWidth(t, R, 7.0) if c else len(t) * 3.6
                if row_x + 15 + tw > m + w2:
                    row_x, yl = m, yl - 10
                if draw:
                    _comm_legend_swatch(c, kd, row_x, yl)
                    c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 7.0); c.drawString(row_x + 15, yl - 6.4, t)
                row_x += 15 + tw + 8
            yl -= 11
        rx, rw = m + w2 + 5 * mm, cw - w2 - 5 * mm
        yr = top2
        yr -= _rs_block(c, rx, yr, rw, f"Arriving at B, {S['dest']}", arriving, size, draw)
        yr -= _rs_block(c, rx, yr, rw, "Leaving B", leaving, size, draw)
        if TK and place == "side":
            yr -= 2
            yr -= _rs_take_care(c, rx, yr, rw, TK, tk or size, draw, cols=1)
        elif not TK:
            lim_head = {"over": "Lorry limits: this lorry is over", "look": "Lorry limits to look at"}.get(
                S["limits_status"], "Lorry limits")
            yr -= _rs_block(c, rx, yr, rw, lim_head, S["limits_lines"], size, draw)
        if TK and place == "full2":       # the longest routes: the typed words stacked beside the last mile instead
            for head, body, grey in words_blocks:
                yr -= _rs_block(c, rx, yr, rw, head, body, size, draw, grey_body=grey)
        y = min(yl, yr) - 4
        if TK and place in ("full", "full2"):   # too long for the right-hand column: full width, the two ways side by side
            y -= 2
            y -= _rs_take_care(c, m, y, cw, TK, tk or size, draw, cols=2)
        if TK and place == "full2":
            return y
        # the typed words, two columns
        colw = (cw - 6 * mm) / 2
        for i in range(0, len(words_blocks), 2):
            hs = [_rs_block(c, m + j * (colw + 6 * mm), y, colw, head, body, size, draw, grey_body=grey)
                  for j, (head, body, grey) in enumerate(words_blocks[i:i + 2])]
            y -= max(hs)
        return y

    footer_h = 26
    buf = io.BytesIO()
    c = rl_canvas.Canvas(buf, pagesize=A4)
    # the sizing pass: the largest body size that leaves room for the footer (measured on this canvas, nothing drawn)
    # 25 Nov 2026 (card 4): the block beside the last mile at every size first, then full width under it
    # and, last, the block alone at RS_TK_SIZES under a body at the smallest size (the longest routes)
    tries = [(s, "side", None) for s in RS_BODY_SIZES]
    if TK:
        tries += [(s, "full", None) for s in RS_BODY_SIZES] + [(RS_BODY_SIZES[-1], "full", t) for t in RS_TK_SIZES]
        # then the typed words beside the last mile, the block full width under both (10 of live's 200 sheets)
        tries += [(s, "full2", None) for s in RS_BODY_SIZES] + [(RS_BODY_SIZES[-1], "full2", t) for t in RS_TK_SIZES]
    size, place, tk = tries[-1]
    for s, pl, t in tries:
        if layout(s, False, c, pl, t) >= m + footer_h:
            size, place, tk = s, pl, t
            break
    S["body_size"], S["take_care_place"], S["take_care_size"] = size, (place if TK else None), (tk or size)
    c.setTitle(_pdf_safe(f"{S['tenant']} · Route sheet · {S['route_id']}"))
    c.setAuthor("Wayscope")
    S["lowest_y"] = layout(size, True, c, place, tk)
    S["footer_top"] = m + footer_h
    foot = [f"From the scheme's routes as stored in Wayscope on {S['issued']}. A planning document: the site team's "
            "instructions and the road signs come first."]
    if S.get("basemap"):
        foot.append("Map " + basemap.credit() + ".")
    # 25 Nov 2026 (card 4): ONE community credit line for the last mile's features and the places the block names
    _cs = set((S.get("community") or {}).get("sources") or []) | set((TK or {}).get("credit_sources") or [])
    if _cs:
        import community as _community
        foot.append(_community.credit_line(sorted(_cs)))
    elif (S.get("community") or {}).get("credit"):
        foot.append(S["community"]["credit"])
    # 11 Nov 2026 (CLOCS card C-F1): the limit lines name no supplier now; their credit goes here
    if S.get("limits_lines") or TK:
        import limits as _limits
        _lc = _limits.credit_for([S.get("route_id")])
        if _lc:
            foot.append(_lc)
    fy = m + footer_h - 8
    for ln in _wrap(" ".join(foot), R, 6.8, cw)[:3]:
        c.setFillColorRGB(*GREY); c.setFont(R, 6.8); c.drawString(m, fy, ln)
        fy -= 8.4
    c.showPage()
    # 28 Oct 2026 (task 0c, the user's Q6): one more page per diversion of this route, in date order
    for dv in S.get("diversions") or []:
        _route_sheet_diversion_page(c, S, dv, m, cw, W, H, R, B, size)
        c.showPage()
    c.save()
    return buf.getvalue()


def _route_sheet_diversion_page(c, S, dv, m, cw, W, H, R, B, size):
    """One diversion of the route sheet: the heading with its dates, the way it takes (green out, amber back, under the
    road names as on page 1), why, the distances, the lorry limits on it, and the day it goes back to page 1's route."""
    import basemap
    import route_sheet as rs
    y = H - m
    # 5 Nov 2026 (task 0d-2): a busy-hours road's page carries its own heading
    c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 18); c.drawString(m, y - 18, _pdf_safe(dv.get("title") or f"Diversion: {dv['when']}"))
    if S.get("demo_notice"):
        c.setFillColorRGB(*DEMO_FG_RGB); c.setFont(B, 8)
        c.drawRightString(W - m, y - 9, _pdf_safe("DEMO · " + S["demo_notice"]))
    y -= 26
    for ln in _wrap(f"{S['origin']}  →  {S['dest']} · {S['route_id']}", B, 13, cw):
        c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 13); c.drawString(m, y - 13, ln)
        y -= 16
    y -= 4
    h1 = rs.MAP1_H_MM * mm
    w1, hpx = int(round(rs.MAP1_W_MM * rs.PX_PER_MM)), int(round(rs.MAP1_H_MM * rs.PX_PER_MM))
    v = basemap.view(list(dv["loaded"]) + list(dv["return"]), w1, hpx, pad_px=80, max_zoom=15.0)
    _rs_map(c, S, v, m, y - h1, cw, h1, [(dv["loaded"], RS_LOADED, RS_OFFSET), (dv["return"], RS_RETURN, RS_OFFSET)],
            pins=((dv["loaded"][0] if dv["loaded"] else None, "A"), (dv["loaded"][-1] if dv["loaded"] else None, "B")),
            empty_words="No road route to draw.")
    y -= h1 + 6
    blocks = [("Why", [dv["why"] if dv.get("why") else ", ".join(dv["because"]) + ". In these dates this route goes the way above."]),
              ("Loaded, A to B", [dv.get("loaded_words") or "—"]),
              ("Empty, back to A", [dv.get("return_words") or "—"])]
    if not dv.get("take_care"):             # 25 Nov 2026 (card 4): the page's own block replaces its limit lines
        lim_head = {"over": "Lorry limits: this lorry is over", "look": "Lorry limits to look at"}.get(dv["limits_status"], "Lorry limits")
        blocks.append((lim_head, dv["limits_lines"]))
    colw = (cw - 6 * mm) / 2
    for i in range(0, len(blocks), 2):
        hs = [_rs_block(c, m + j * (colw + 6 * mm), y, colw, head, body, size, True)
              for j, (head, body) in enumerate(blocks[i:i + 2])]
        y -= max(hs)
    if dv.get("take_care"):
        y -= 2
        y -= _rs_take_care(c, m, y, cw, dv["take_care"], size, True, cols=2)
    if dv.get("back_on") or dv.get("other_times"):
        c.setFillColorRGB(*GREY); c.setFont(R, 8.4)
        c.drawString(m, y - 10, _pdf_safe(dv.get("other_times") or f"Back to page 1's route from {dv['back_on']}."))


# --------------------------------------------------------------------------- #
# 10 Nov 2026 (F4): the evidence sheet says once whose distances these are
SEARCH_WORDS_EVIDENCE = "250 m and 100 m are Wayscope's search distances, not a CLOCS figure."

#  16 Oct 2026 (CLOCS v5 C1) — the ROUTE COLLISION EVIDENCE (collisions.evidence)
# --------------------------------------------------------------------------- #
# A4 portrait, as many pages as the places need. Top to bottom: the heading; the route with the collisions within
# 250 m on a basemap (size by severity, slight as a hollow ring; the numbered places); the counts table, the route and
# each stored alternative in adjacent columns, on the route (25 m) and within 250 m; the places with more than one
# collision in order along the route, with the community considerations near each; on every page DfT's caveats, "not
# the assessment" and the credit line. Counts only: no score, no rate, no ranking, no colour status (R5).
CE_INK = "#27272A"               # the collision symbol: one ink, size by severity (a hue would claim a meaning)
# 22 Oct 2026 (evidence v3, the user: "highlight where a hgv was involved"): a collision with a goods vehicle over 3.5 t
# is drawn as a square in its own ink — an identifying colour, not a status colour (no red / amber / green)
CE_LORRY = "#6D28D9"
CE_ALT = _RLS.get("alternative", "collision_map", "color")   # an alternative route: grey under the route (solid since 23 Oct 2026, as on the map)
# 26 Nov 2026 (notes/map-lines-prints-mockup-1125, Q7 and Q8): the collision map draws the route itself in two light
# greys under the ink marks (its OWN pair, not RS_*: the marks are what the page is about), and the two charts keep the
# route's green bars and line through their own constant, so a change to the route sheet's legs moves neither.
CE_ROUTE_OUT = _RLS.get("collision_route", "collision_map", "color")        # the route out on the collision map (the public map's quiet grey)
CE_ROUTE_BACK = _RLS.get("collision_route", "collision_map", "color_back")  # …and back, lighter
CE_ROUTE_CHART = _RLS.get("collision_route", "collision_map", "chart")     # the route's own series on the time-of-day and cycle-by-hour charts
CE_BUSY = CE_INK                  # 28 Oct 2026 (0d): the busy hours' mark under the hour axis (no hue claims a meaning)
CE_RADIUS = {1: 4.4, 2: 3.2, 3: 2.2}
CE_MAP_H_MM = 92.0


def _ce_dot(c, x, y, severity):
    r = CE_RADIUS.get(severity, 2.2)
    c.saveState()
    if severity == 3:                  # slight: a hollow ring, so it recedes behind the KSI
        c.setStrokeColorRGB(1, 1, 1); c.setLineWidth(2.0); c.circle(x, y, r, stroke=1, fill=0)
        c.setStrokeColorRGB(*_hex_rgb(CE_INK)); c.setLineWidth(0.9); c.circle(x, y, r, stroke=1, fill=0)
    else:
        c.setStrokeColorRGB(1, 1, 1); c.setLineWidth(0.9)
        c.setFillColorRGB(*_hex_rgb(CE_INK)); c.circle(x, y, r, stroke=1, fill=1)
    c.restoreState()


def _ce_tag(c, x, y, n):
    t = str(n)
    R = _BF("bold")
    w = c.stringWidth(t, R, 6.6) + 5
    c.saveState()
    c.setFillColorRGB(1, 1, 1); c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(0.6)
    c.roundRect(x + 4, y + 2, w, 9, 2, stroke=1, fill=1)
    c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 6.6); c.drawString(x + 6.5, y + 4.6, t)
    c.restoreState()


def collision_evidence_view(S, w_mm, h_mm):
    import basemap
    import route_sheet as rs
    pts = list(S["loaded"]) + list(S["return"]) + [p for _, l in S.get("alt_lines") or [] for p in l]
    if not pts:
        return None
    return basemap.view(pts, int(round(w_mm * rs.PX_PER_MM)), int(round(h_mm * rs.PX_PER_MM)), pad_px=60, max_zoom=15.0)


def collision_count_cells(S):
    """The counts table as rows of strings: [label, on, near, on, near, ...] (one pair per column)."""
    out = []
    for key, label in S["rows"]:
        out.append([label] + [str(col[b][key]) for col in S["columns"] for b in ("on", "near")])
    return out


def collision_location_cells(L, pdf=False):
    """One place as strings. pdf=True (22 Oct 2026, v2): the appendix row — "8.6 mi: …" under its stretch's heading and
    Nearby cut to schools and health within 250 m and bus stops within 100 m; the XLSX keeps "8.6 mi from A: …" and
    every kind's nearest within 250 m."""
    where = " / ".join(L["roads"]) or "Road not recorded"
    if L["junction"]:
        where += ", " + " and ".join(j[0].lower() + j[1:] if not j.startswith("T ") else j for j in L["junction"])
    near = "; ".join((f"{x['kind']}: {x['name']} {x['m']} m" if x["name"] != x["kind"] else f"{x['kind']} {x['m']} m")
                     for x in (L.get("nearby_pdf") if pdf else L.get("community")) or []) or "—"
    yrs = L["years"]
    along = L.get("along_short") if pdf else L.get("along_words")
    return [str(L["no"]), (along + ": " if along else "") + where,
            str(L["fatal"]), str(L["serious"]), str(L["slight"]),
            ", ".join(L["vru_words"]) or "—", str(L["goods"]) if L["goods"] else "—",
            (f"{yrs[0]}–{yrs[-1]}" if len(yrs) > 1 else (str(yrs[0]) if yrs else "")), near]


def _ce_mark(c, x, y, sev, vru=False, goods=False, s=1.0):
    """22 Oct 2026 (v2): one collision on the strip and the inset — size and fill by severity (the map's), a SQUARE when
    a goods vehicle over 3.5 t was involved, a RING round it when a vulnerable road user was hurt. One ink."""
    r = {1: 2.7, 2: 2.15, 3: 1.75}.get(sev, 1.75) * s
    ink = _hex_rgb(CE_LORRY if goods else CE_INK)
    c.saveState()
    c.setStrokeColorRGB(*ink); c.setLineWidth(0.7 * s)
    if sev in (1, 2):
        c.setFillColorRGB(*ink)
    else:
        c.setFillColorRGB(1, 1, 1)
    if goods:
        side = r * 1.8
        c.rect(x - side / 2, y - side / 2, side, side, stroke=1, fill=1)
    else:
        c.circle(x, y, r, stroke=1, fill=1)
    if vru:
        c.setLineWidth(0.5 * s); c.circle(x, y, r + 1.35 * s, stroke=1, fill=0)
    c.restoreState()


def _ce_nice(step_min, choices=(0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100)):
    return next((s for s in choices if s >= step_min), choices[-1])


def collision_strip_layout(S, w):
    """The strip's geometry for a width w (points): the bin in the tenant's unit, each collision's bin, the tallest stack."""
    unit_m = 1609.344 if S.get("unit") == "mi" else 1000.0
    L = S.get("length_m") or 0.0
    pw = w - 28
    lu = L / unit_m if L else 0
    bin_u = _ce_nice(lu * 6.5 / pw) if lu and pw > 0 else 0.25
    bins = {}
    for r in sorted(S.get("on") or [], key=lambda r: (r["severity"], not r["goods"], r["collision_id"])):
        b = int(min(max(r["along_m"], 0.0), max(L - 1e-6, 0.0)) // (bin_u * unit_m))
        bins.setdefault(b, []).append(r)
    return {"unit_m": unit_m, "length_m": L, "bin": bin_u, "bins": bins,
            "top": max((len(v) for v in bins.values()), default=0), "pw": pw}


def _ce_strip(c, x0, ytop, w, S):
    """The strip from A to B (v2): one mark per collision on the route, stacked by its distance from A, the stretches
    as shaded bands with their numbers and names below. Returns the height used."""
    R, B = _BF("regular"), _BF("bold")
    lay = collision_strip_layout(S, w)
    L = lay["length_m"]
    if L <= 0:
        return 0
    pw = lay["pw"]

    def X(m):
        return x0 + 14 + pw * min(max(m, 0.0), L) / L
    top = max(lay["top"], 1)
    step = min(5.0, 62.0 / top)
    s = step / 5.0
    base = ytop - 6 - top * step - 2
    for st in S.get("stretches") or []:
        a, b = X(st["from_m"]), X(st["to_m"])
        if st["no"] % 2 == 0:
            c.setFillColorRGB(0.955, 0.955, 0.96); c.rect(a, base, b - a, ytop - base, stroke=0, fill=1)
        c.saveState(); c.setStrokeColorRGB(0.63, 0.63, 0.67); c.setLineWidth(0.4); c.setDash(2, 2)
        c.line(a, ytop, a, base - 30); c.restoreState()
        mid, room = (a + b) / 2, b - a - 3
        lines = [(f"{st['no']}  {st['road']}" if st.get("road") else f"{st['no']}", B), ((st.get("speed") or ""), R),
                 (f"{st['n']} on the route", R)]
        if c.stringWidth(lines[0][0], B, 6.6) > room or c.stringWidth(lines[2][0], R, 6.2) > room:
            lines = [(str(st["no"]), B)]                    # too narrow: the number only; the table names it
        for i, (t, f) in enumerate(lines):
            if t:
                c.setFillColorRGB(*(NAVY_RGB if f == B else GREY)); c.setFont(f, 6.6 if f == B else 6.2)
                c.drawCentredString(mid, base - 17 - i * 7.4, _pdf_safe(t))
    c.setStrokeColorRGB(*_hex_rgb(CE_INK)); c.setLineWidth(1.1); c.line(x0 + 14, base, x0 + 14 + pw, base)
    lu = L / lay["unit_m"]
    tick = _ce_nice(lu / 10, (1, 2, 5, 10, 20, 50, 100))
    t = 0
    while t <= lu + 1e-9:
        xt = X(t * lay["unit_m"])
        c.setLineWidth(0.5); c.line(xt, base, xt, base - 2.5)
        c.setFillColorRGB(*GREY); c.setFont(R, 6.0); c.drawCentredString(xt, base - 8.5, f"{t:g}")
        t += tick
    c.setFont(R, 6.0); c.drawString(x0 + 14 + pw + 3, base - 8.5, S.get("unit") or "km")
    _rs_pin(c, x0 + 6, base, "A", r=4.6)
    _rs_pin(c, x0 + 14 + pw + 8, base, "B", r=4.6)
    bw = pw * lay["bin"] * lay["unit_m"] / L
    for b, recs in lay["bins"].items():
        cx = min(X((b + 0.5) * lay["bin"] * lay["unit_m"]), x0 + 14 + pw - 1)
        for i, r in enumerate(recs):
            _ce_mark(c, cx, base + 3.6 * s + i * step, r["severity"], bool(r["vru"]), r["goods"], s)
    S["strip"] = {"bin": lay["bin"], "top": lay["top"], "bin_pt": bw}
    return ytop - base + 34


def collision_stretch_cells(S):
    """The stretch table as rows of strings, the whole-route total last (v2; shared by the PDF and the XLSX)."""
    du = S.get("unit") or "km"
    rows = []
    for st in S.get("stretches") or []:
        lo_hi = st.get("lorries")
        lorries = "—" if not lo_hi else (str(lo_hi[0]) if lo_hi[0] == lo_hi[1] else f"{lo_hi[0]}–{lo_hi[1]}")
        rows.append([str(st["no"]), st["name"], f"{st['from_words']}–{st['to_words']} ({st['length_words']} {du})",
                     str(st["n"]), str(st["ksi"]) + (f" ({st['fatal']} fatal)" if st["fatal"] else ""), str(st["vru_ksi"]),
                     f"{st.get('cyclist', 0)} ({st.get('cyclist_ksi', 0)})", str(st["goods"]),
                     (f"{st['places']} (nos {st['place_nos'][0]}–{st['place_nos'][1]})" if st["places"] > 1
                      else (f"1 (no {st['place_nos'][0]})" if st["places"] == 1 else "0")),
                     (f"{st['beside']} {du} · {st['meets']}" if st.get("beside") is not None else "—"),
                     lorries, f"{st['schools']} · {st['health']}"])
    sts = S.get("stretches") or []
    if sts:
        tot = lambda k: sum(st[k] for st in sts)       # noqa: E731
        fatal = tot("fatal")
        hl = (S.get("headline") or [{}])[0]
        rows.append(["", "The whole route", f"{sts[0]['from_words']}–{sts[-1]['to_words']}", str(tot("n")),
                     str(tot("ksi")) + (f" ({fatal} fatal)" if fatal else ""), str(tot("vru_ksi")),
                     f"{sum(st.get('cyclist', 0) for st in sts)} ({sum(st.get('cyclist_ksi', 0) for st in sts)})", str(tot("goods")),
                     str(tot("places")), (f"{hl.get('beside')} {du} · {hl.get('meets')}" if hl.get("beside") is not None else "—"),
                     "", f"{tot('schools')} · {tot('health')}"])
    return rows


def _exp_cell(h):
    """The headline's 'expected for roads like these' cell (22 Oct 2026, v3 part 2): a count and a range, or why not."""
    e = h.get("expected")
    if not e:
        return "—"
    if "expected" not in e:
        return f"for {e['covers']}"
    return f"{e['expected']:.0f} ({e['range'][0]}–{e['range'][1]})"


def collision_expected_rows(S):
    """22 Oct 2026 (v3 part 2): per stretch, the collisions beside what a typical road of its type would see with its
    traffic, as rows of strings; a stretch it cannot be worked out for says why."""
    rows = []
    for st in S.get("stretches") or []:
        e = st.get("expected") or {}
        if "expected" not in e:
            rows.append([str(st["no"]), st["name"], "—", "—", str(st["n"]), e.get("why", "—"), "", "", "", ""])
            continue
        aadf = e.get("aadf")
        traffic_w = (f"{aadf[0]:,.0f}" if aadf and aadf[0] == aadf[1] else (f"{aadf[0]:,.0f}–{aadf[1]:,.0f}" if aadf else "—"))
        rows.append([str(st["no"]), st["name"], traffic_w, e["class_words"], str(st["n"]),
                     f"{e['expected']:.0f} ({e['range'][0]}–{e['range'][1]})", e["reading"],
                     (f"{e['obs_fsc']:.0f}" if e["fsc_basis"] == "adjusted" else f"{e['obs_fsc']}"),
                     f"{e['expected_fsc']:.0f} ({e['range_fsc'][0]}–{e['range_fsc'][1]})", e["reading_fsc"]])
    return rows


def collision_headline_rows(S):
    """22 Oct 2026 (v3): this route beside each alternative, as rows of strings [label, route, alt 1, ...]."""
    du = S.get("unit") or "km"
    H = S.get("headline") or []

    def cells(f):
        return [f(h) for h in H]
    rows = [
        ["Length"] + cells(lambda h: h.get("length") or "—"),
        [f"Collisions on the route ({S['on_route_m']} m), {S['period']}"] + cells(lambda h: str(h["on"])),
        ["…killed or seriously injured (KSI)"] + cells(lambda h: f"{h['ksi']}" + (f" ({h['fatal']} fatal)" if h["fatal"] else "")),
        # 28 Oct 2026 (0d): the weekday busy bands, once every collision carries its hour
        *([[f"…on weekdays {b['from']}–{b['to']}"] + cells(lambda h, i=i: str(h["busy"][i]))
           for i, b in enumerate((S.get("time_of_day") or {}).get("bands") or [])]
          if (S.get("time_of_day") or {}).get("shown") and all(h.get("busy") is not None for h in H) else []),
        ["…a vulnerable road user KSI"] + cells(lambda h: str(h["vru_ksi"])),
        ["…a cyclist hurt (KSI)"] + cells(lambda h: f"{h['cyclist']} ({h['cyclist_ksi']})"),
        ["…a goods vehicle over 3.5 t involved"] + cells(lambda h: str(h["goods"])),
        ["Expected for roads like these (typical range)"] + cells(_exp_cell),
        [f"Beside a cycle route ({du})"] + cells(lambda h: h["beside"] if h.get("beside") is not None else "—"),
        ["Places where a cycle route meets it"] + cells(lambda h: str(h["meets"]) if h.get("meets") is not None else "—"),
        ["Left turns · near a cycle route"] + cells(lambda h: f"{h['turns']} · {h['turns_cycle']}" if h.get("turns_cycle") is not None else str(h["turns"])),
        ["Lorry visits a day planned" + (f" ({S['plan']['month_words']})" if S.get("plan") else "")]
        + cells(lambda h: (str(int(h["lorries"] + 0.5)) if h["lorries"] >= 1 else f"{h['lorries']:.1f}") if h.get("lorries") is not None
                else ("—" if h is H[0] else "not planned")),
    ]
    return rows


# 22 Oct 2026 (v3): which CLOCS Standard v5 clause each part of the sheet supports — clause numbers with neutral words;
# CLOCS's own "safest routes" and "high-risk roads" stay off the sheet (notes, collision-evidence-v3-mockup-1022)
CLOCS_MAP = [
    ("This route beside its alternatives (page 1)", "5.6a assess and select routes · 5.6f reasons for the route"),
    ("Collisions by severity, five years, the stretches", "4.1a and 5.1a historical crash data"),
    ("Roads, junctions, places with more than one", "5.1a roads, junctions and routes from crash data"),
    ("Vulnerable road users; cycle routes; left turns", "5.6a conflict with vulnerable road users · §2.7"),
    ("Goods vehicles over 3.5 t involved", "§2.4 scope · 4.1a, 5.1a type of vehicle movements"),
    ("The plan's lorry visits beside the counts", "4.1a, 5.1a volume, frequency and type of movements"),
    ("Schools, health, community considerations", "§2.7 · CLP template §2.2, §2.4"),
    ("The last page, for the assessor", "5.6a preliminary route assessment · 5.2c review"),
]
CLOCS_NOTE = ("Police-reported collisions only: the project's own incidents (5.1a) are not in this data.")
CLOCS_BOX_TITLE = "For the route risk assessment (CLOCS Standard v5, 5.1a)"


def _box_title_lines(text, font, size, room):
    """12 Nov 2026 (card B-X2): a box title that fits stays one line; one that does not breaks before its bracket
    ("For the route risk assessment" / "(CLOCS Standard v5, 5.1a)"), and any line still too wide wraps by words."""
    from reportlab.pdfbase.pdfmetrics import stringWidth
    text = _pdf_safe(text)
    if stringWidth(text, font, size) <= room:
        return [text]
    head, sep, tail = text.partition(" (")
    parts = [head, "(" + tail] if sep else [text]
    out = []
    for p in parts:
        out.extend(_wrap(p, font, size, room) if stringWidth(p, font, size) > room else [p])
    return out

# 22 Oct 2026 (v3): the last page — questions drawn from the clauses (no CLOCS document gives a question list or a
# form); each points at the evidence; the boxes are the assessor's
ASSESSOR_QUESTIONS = [
    ("Which vehicles use this route, how many lorry visits a day at the peak, and at what hours?", "page 1; the stretch table · 4.1a, 5.1a, 5.5a iii", "Finding", "Measures / action"),
    ("What does the police-reported collision record along the route show: where, how severe, who was hurt?", "the map, the strip, the counts · 4.1a, 5.1a", "Finding", "Measures / action"),
    ("Which roads, junctions or lengths carry a recorded collision history, and what is your finding for each?", "the stretches; the appendix · 5.1a", "Finding", "Measures / action"),
    ("Where could the lorries meet vulnerable road users: cycle routes, crossings, left turns, busy footways?", "cycle routes and left turns; the vulnerable road user rows · 5.6a, §2.7", "Finding", "Measures / action"),
    ("Were goods vehicles over 3.5 t involved in collisions on the route, and with whom?", "the lorry table · §2.4, 4.1a, 5.1a", "Finding", "Measures / action"),
    ("Which schools, health sites and other community considerations lie along the route; do they call for timing or other measures?", "the stretch table; the appendix · §2.7, CLP template §2.4", "Finding", "Measures / action"),
    ("How does this route compare with the alternatives, and why is it the route proposed?", "page 1 · 5.6a, 5.6f", "Finding", "Reasons for the route"),
    ("What are the acceptable reasons for leaving the route, and which diversions are permitted?", "not on this sheet: the driver route sheet · 5.2b iii, 5.6d", "Finding", "Measures / action"),
    ("What other road user demand is there (traffic, walking and cycling flows), and from what source?", "not on this sheet · 4.1a, 5.1a", "Finding", "Source"),
    ("What measures are proposed, what are the project's own incidents so far, and when is this next reviewed?", "not on this sheet · 5.1a, 5.2c", "Measures (committed / proposed)", "Next review (before phase …)"),
]


def collision_count_fold(S):
    """(rows to print, sentences): a counts row that is 0 in EVERY column (each route and alternative, on and within
    250 m) is folded into a sentence under the table (v2); the first row, all collisions, always prints. The XLSX keeps
    every row."""
    import collisions as cl
    cells = collision_count_cells(S)
    keys = [k for k, _ in S["rows"]]
    keep, zero = [], []
    for k, row in zip(keys, cells):
        if k != "all" and all(v == "0" for v in row[1:]):
            zero.append(k)
        else:
            keep.append(row)
    out = []
    vru = [cl.VRU_LABEL[k[8:]] for k in zero if k.startswith("vru_ksi:")]
    if vru:
        words = [vru[0][0].lower() + vru[0][1:]] + [v[0].lower() + v[1:] for v in vru[1:]]
        who = words[0] if len(words) == 1 else ", ".join(words[:-1]) + " or " + words[-1]
        where = {1: "the route", 2: "either route"}.get(len(S["columns"]), "any of these routes")
        out.append(f"No {who} was killed or seriously injured on {where} or within {S['near_route_m']} m, {S['period']}.")
    other = [lab for k, lab in S["rows"] if k in zero and not k.startswith("vru_ksi:")]
    if other:
        out.append("Every column is 0 for: " + "; ".join(o[0].lower() + o[1:] for o in other) + ".")
    return keep, out


def _ce_time_of_day(c, S, m, y, cw, R, B, para, new_page, footer_h):
    """The evidence sheet's "By time of day" block (0d, 28 Oct 2026); returns the new y."""
    T = S.get("time_of_day") or {}
    if y - 40 < m + footer_h:
        y = new_page()
    c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 10.5); c.drawString(m, y - 10.5, "By time of day")
    y -= 14
    if not T.get("shown"):
        return para("The hour of each collision comes with the next fetch of the collision history (Config, Map and bulletin, "
                    "Fetch now).", y, 7.4, NAVY_RGB) - 8
    if not any(sum(col["weekday"]) + col["weekend"] + (col.get("unknown") or 0) for col in T["columns"]):
        return para(f"No collisions on this route{' or its alternatives' if len(T['columns']) > 1 else ''} "
                    f"(within {S['on_route_m']} m), {S['period']}.", y, 7.4, NAVY_RGB) - 8
    cols = T["columns"][:3]
    ch = 72                                     # the bars' height
    need = ch + 60
    if y - need < m + footer_h:
        y = new_page()
    gap = 14
    w1 = (cw - gap * (len(cols) - 1)) / len(cols)
    top = max([1] + [max(col["weekday"]) for col in cols])
    gates = T.get("gates")
    g0 = int(gates["from"][:2]) + int(gates["from"][3:]) / 60 if gates else None
    g1 = int(gates["to"][:2]) + int(gates["to"][3:]) / 60 if gates else None
    nod = [(int(b["from"][:2]) + int(b["from"][3:]) / 60, int(b["to"][:2]) + int(b["to"][3:]) / 60) for b in T.get("no_delivery") or []]
    busy = [(int(b["from"][:2]), int(b["to"][:2])) for b in T["bands"]]
    for k_, col in enumerate(cols):
        x0 = m + k_ * (w1 + gap)
        c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 7.4)
        c.drawString(x0, y - 7.4, _pdf_safe(col["label"] + (f" ({S['route_id']})" if not col["alt"] else "")))
        base = y - 12 - ch
        bw = w1 / 24
        if gates:                                          # the hours the route's gates are open, shaded
            c.setFillColorRGB(0.91, 0.94, 0.995); c.rect(x0 + g0 * bw, base, (g1 - g0) * bw, ch, stroke=0, fill=1)
        for h_, n_ in enumerate(col["weekday"]):
            if n_:
                bh_ = n_ / top * (ch - 9)
                c.setFillColorRGB(*(_hex_rgb(CE_ROUTE_CHART) if not col["alt"] else _hex_rgb(CE_ALT)))
                c.rect(x0 + h_ * bw + 0.6, base, bw - 1.2, bh_, stroke=0, fill=1)
                c.setFillColorRGB(*GREY); c.setFont(R, 5.2); c.drawCentredString(x0 + (h_ + 0.5) * bw, base + bh_ + 1.4, str(n_))
        for a_, b_ in nod:                                 # the scheme's no-delivery bands, hatched over the bars
            c.saveState()
            p_ = c.beginPath(); p_.rect(x0 + a_ * bw, base, (b_ - a_) * bw, ch - 9); c.clipPath(p_, stroke=0, fill=0)
            c.setStrokeColorRGB(0.86, 0.15, 0.15); c.setStrokeAlpha(0.55); c.setLineWidth(0.5)
            for t_ in range(-int(ch), int((b_ - a_) * bw) + 4, 3):
                c.line(x0 + a_ * bw + t_, base, x0 + a_ * bw + t_ + ch, base + ch)
            c.restoreState()
        c.setStrokeColorRGB(*GREY); c.setLineWidth(0.5); c.line(x0, base, x0 + w1, base)
        c.setFillColorRGB(*_hex_rgb(CE_BUSY))
        for a_, b_ in busy:                                # the busy bands, under the axis
            c.rect(x0 + a_ * bw, base - 3.4, (b_ - a_) * bw, 2.2, stroke=0, fill=1)
        c.setFillColorRGB(*GREY); c.setFont(R, 6)
        for h_ in (0, 6, 12, 18, 24):
            c.drawCentredString(min(max(x0 + h_ * bw, x0 + 4), x0 + w1 - 4), base - 10.5, f"{h_:02d}")
    y -= 12 + ch + 16
    key = []
    if gates:
        key.append(f"shaded: the route's gates open ({gates['from']}–{gates['to']})")
    if nod:
        key.append("hatched: no deliveries (the scheme's bands, " + ", ".join(f"{b['from']}–{b['to']}" for b in T["no_delivery"]) + ")")
    key.append("under the axis: the peak hours " + " and ".join(f"{b['from']}–{b['to']}" for b in T["bands"]))
    y = para("Weekday collisions on the route by the hour they happened, " + S["period"] + ". " + "; ".join(key) + ".", y, 6.8)
    for o in T.get("offers") or []:
        y = para(o["words"] + (f" {o['label']} is {o['extra']}." if o.get("extra") else ""), y - 2, 7.6, NAVY_RGB)
    if not T.get("offers") and len(T["columns"]) > 1:
        y = para("No alternative had clearly fewer in the peak hours.", y - 2, 7.6, NAVY_RGB)
    we = "; ".join(f"{col['weekend']} on {('this route' if not col['alt'] else col['label'])}" for col in T["columns"])
    unk = sum(col.get("unknown") or 0 for col in T["columns"])
    y = para(f"Weekends: {we}." + (f" {unk} had no hour or day recorded." if unk else "") + " Counts only, never divided by "
             f"traffic or length. A sentence appears only where this route had at least {T['offer_min']} in those hours and the "
             "gap is too big to be chance (technical guide T9). Nothing is switched.", y - 1, 6.6) - 8
    return y


CE_QUICK_FILL = (0xDC / 255, 0xFC / 255, 0xE7 / 255)   # 29 Oct 2026 (0f-2, card 4): the quicker option's cell, with bold text
CE_QUICK_TEXT = (0x06 / 255, 0x5F / 255, 0x46 / 255)
_CE_ROUTE = _RLS.spec("collision_route", "collision_map")
_CE_ALT_W = _RLS.get("alternative", "collision_map", "width")
CE_HOUR_ALT2 = _RLS.get("collision_route", "collision_map", "chart_alt2")   # a second alternative's line: violet, dotted (named on the chart)


def _ce_cycle_by_hour(c, S, m, y, cw, R, B, para, new_page, footer_h):
    """
    29 Oct 2026 (task 0f-2, card 4 of notes/busy-hours-0f-mockup-1028, John: "a line chart comparing each route's cycle
    times hour by hour … highlighting which route is quicker"): the Artic Tipper's cycle at each hour tried, this route and
    each alternative, the busy hours shaded; at each hour the quicker option has a filled dot and a green, bold cell.
    Nothing when the times are not worked out. Returns the new y.
    """
    Q = S.get("cycle_by_hour")
    if not Q:
        return y
    hrs, series, quick = Q["hours"], Q["series"], Q["quicker"]
    ch, rows_h = 92, 11 * (len(series) + 1)
    if y - (ch + rows_h + 70) < m + footer_h:
        y = new_page()
    c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 10.5); c.drawString(m, y - 10.5, "Cycle by hour, minutes")
    y -= 20
    vals = [v for s_ in series for v in s_["minutes"] if v is not None]
    lo, hi = (min(vals) // 10) * 10, (max(vals) // 10 + 1) * 10
    w = cw * 0.72
    x0, base = m + 26, y - ch
    X = lambda hh: x0 + (int(hh[:2]) + int(hh[3:]) / 60 - 5.5) / 13.0 * (w - 26)
    Y = lambda v: base + (v - lo) / ((hi - lo) or 1) * (ch - 8)
    c.setFillColorRGB(0.937, 0.965, 1.0)                    # the busy hours, shaded (07:00-10:00, 16:00-19:00)
    for a_, b_ in ((7, 10), (16, 18.5)):
        xa, xb = x0 + (a_ - 5.5) / 13.0 * (w - 26), x0 + (b_ - 5.5) / 13.0 * (w - 26)
        c.rect(xa, base, xb - xa, ch, stroke=0, fill=1)
    c.setStrokeColorRGB(*BAND_GREY_RGB); c.setLineWidth(0.4); c.setFont(R, 6); c.setFillColorRGB(*GREY)
    step = 10 if hi - lo <= 60 else 20
    v = lo
    while v <= hi:
        c.line(x0, Y(v), x0 + w - 26, Y(v)); c.drawRightString(x0 - 3, Y(v) - 2, str(int(v)))
        v += step
    for hh in hrs:
        c.drawCentredString(X(hh), base - 9, hh)
    cols = [_hex_rgb(CE_ROUTE_CHART), _hex_rgb(CE_ALT), _hex_rgb(CE_HOUR_ALT2)]
    dashes = [[], [3, 2], [1, 1.6]]
    ends = []
    for i, s_ in enumerate(series):
        col = cols[min(i, 2)]
        c.setStrokeColorRGB(*col); c.setLineWidth(1.6)
        if dashes[min(i, 2)]:
            c.setDash(dashes[min(i, 2)], 0)
        else:
            c.setDash()
        pts = [(X(hh), Y(v_)) for hh, v_ in zip(hrs, s_["minutes"]) if v_ is not None]
        for (xa, ya), (xb, yb) in zip(pts, pts[1:]):
            c.line(xa, ya, xb, yb)
        c.setDash()
        for k, (hh, v_) in enumerate(zip(hrs, s_["minutes"])):
            if v_ is None:
                continue
            c.setStrokeColorRGB(*col); c.setLineWidth(1.2)
            if quick[k] == i:
                c.setFillColorRGB(*col); c.circle(X(hh), Y(v_), 2.6, stroke=1, fill=1)
            else:
                c.setFillColorRGB(1, 1, 1); c.circle(X(hh), Y(v_), 1.9, stroke=1, fill=1)
        if pts:
            ends.append([pts[-1][1], s_["label"] + (f" ({S['route_id']})" if not s_["alt"] else "")])
    ends.sort()
    for j in range(1, len(ends)):                            # the line names, never on top of each other
        if ends[j][0] - ends[j - 1][0] < 8:
            ends[j][0] = ends[j - 1][0] + 8
    c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 6.6)
    for ey, name in ends:
        c.drawString(x0 + w - 20, ey - 2, _pdf_safe(name))
    y = base - 20
    # the table: the same minutes, the quicker option's cell green and bold
    cw0, cwh = 120, (cw - 120) / len(hrs)
    c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 6.6)
    c.drawString(m, y - 7, "Cycle, minutes")
    for k, hh in enumerate(hrs):
        c.drawCentredString(m + cw0 + (k + 0.5) * cwh, y - 7, hh)
    y -= 11
    for i, s_ in enumerate(series):
        c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 6.8)
        c.drawString(m, y - 7, _pdf_safe(s_["label"] + (f" ({S['route_id']})" if not s_["alt"] else "")))
        for k, v_ in enumerate(s_["minutes"]):
            cx = m + cw0 + k * cwh
            if quick[k] == i and v_ is not None:
                c.setFillColorRGB(*CE_QUICK_FILL); c.rect(cx + 1, y - 9.5, cwh - 2, 10, stroke=0, fill=1)
                c.setFillColorRGB(*CE_QUICK_TEXT); c.setFont(B, 6.8)
            else:
                c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 6.8)
            c.drawCentredString(cx + cwh / 2, y - 7, "—" if v_ is None else str(v_))
        y -= 11
    y = para(ce_cycle_words(Q), y - 3, 7.6, NAVY_RGB)
    wo = (Q.get("worked_out") or {}).get("computed_at") or ""
    y = para("A lorry setting off at that hour on a weekday, Artic Tipper; the turnaround as in the plan. Filled dot and green, "
             "bold cell: the quicker option at that hour. Shaded: the peak hours."
             + (f" Worked out on {_ce_date(wo)}." if wo else "") + " Beside the plan's figures, never in them.", y - 1, 6.6) - 8
    return y


def _ce_date(iso):
    try:
        d = datetime.date.fromisoformat(str(iso)[:10])
        return f"{d.day} {d.strftime('%b %Y')}"
    except Exception:
        return str(iso)[:10]


def ce_cycle_words(Q):
    """One sentence: which option is quicker at which hours, and the gap at 08:00 (card 4)."""
    hrs, series, quick = Q["hours"], Q["series"], Q["quicker"]
    named = [k for k in quick if k is not None]
    if not named:
        return "No option has a time at these hours."
    if len(series) == 1:
        return "Only this route has times at these hours."
    if all(k == named[0] for k in named):
        who = "This route" if series[named[0]]["alt"] == 0 else series[named[0]]["label"]
        at = [hh for hh, k in zip(hrs, quick) if k is not None]
        lead = (f"{who} is quicker at every hour tried." if len(at) == len(hrs) else
                f"{who} is quicker at {', '.join(at[:-1]) + ' and ' + at[-1] if len(at) > 1 else at[0]}, "
                "the hours another option has a time.")
    else:
        parts = []
        for i, s_ in enumerate(series):
            at = [hh for hh, k in zip(hrs, quick) if k == i]
            if at:
                parts.append(f"{s_['label'] if s_['alt'] else 'this route'} at {', '.join(at)}")
        lead = "The quicker option changes with the hour: " + "; ".join(parts) + "."
    k8 = hrs.index("08:00") if "08:00" in hrs else None
    gaps = []
    if k8 is not None and series[0]["alt"] == 0 and series[0]["minutes"][k8] is not None:
        for s_ in series[1:]:
            v_ = s_["minutes"][k8]
            if v_ is not None:
                d_ = v_ - series[0]["minutes"][k8]
                if d_:
                    gaps.append(f"{s_['label']} takes {abs(d_)} min {'longer' if d_ > 0 else 'less'} at 08:00")
    return lead + (" " + "; ".join(gaps) + "." if gaps else "")


def build_collision_evidence_pdf(S, canvas=None, page_start=1, skip=()):
    """
    The Route collision evidence (collisions.evidence) as A4 portrait pages. 22 Oct 2026, v2 (the user's yes to
    notes\\collision-evidence-v2-mockup-1022): page 1 is the route — the map (collisions ON the route only, the
    stretches labelled, an inset where they bunch), the strip from A to B and the route stretch by stretch with the
    plan's lorries beside the counts (never divided into them); then the counts table (rows 0 in every column folded
    into a sentence); then the appendix, every place with more than one collision, under its stretch.

    9 Nov 2026 (v2.1 task 2.1-6, the Route analysis): with `canvas` the pages are drawn into that file (section C of a
    route analysis) from page `page_start`, and the next page number is returned instead of bytes; `skip` leaves
    out "cycle" (cycle routes and left turns, then in section D), "cycle_by_hour" (then in section E) and
    "assessor" (the analysis has its own last page). With no canvas and no skip the file is exactly as before.
    """
    if rl_canvas is None:
        raise RuntimeError("reportlab is not installed: " + MISSING.get("pdf", ""))
    import collisions as cl
    import basemap
    W, H = A4
    m = 12 * mm
    cw = W - 2 * m
    R, B = _BF("regular"), _BF("bold")
    buf = io.BytesIO()
    own = canvas is None
    c = rl_canvas.Canvas(buf, pagesize=A4) if own else canvas
    if own:
        c.setTitle(_pdf_safe(f"{S['tenant']} · {S['title']} · {S['route_id']}"))
        c.setAuthor("Wayscope")
    else:
        c.setPageSize(A4)
    footer_h = 64
    page = [page_start]
    S["pages"] = page_start
    du = S.get("unit") or "km"

    def footer():
        foot = [S["caveat"], S["not_a_verdict"], S["credit"]]
        if S.get("community_credit"):        # 22 Oct 2026 (v3): schools, health, bus stops and cycle routes are credited
            foot.append(S["community_credit"])
        if S.get("traffic_credit"):          # ...and the traffic counts and the national rates
            foot.append(S["traffic_credit"])
        if S.get("basemap"):
            foot.append("Map " + basemap.credit() + ".")
        fy = m + footer_h - 8
        c.setStrokeColorRGB(*BAND_GREY_RGB); c.setLineWidth(0.5); c.line(m, m + footer_h - 2, W - m, m + footer_h - 2)
        for ln in _wrap(" ".join(foot), R, 6.6, cw - 40)[:7]:
            c.setFillColorRGB(*GREY); c.setFont(R, 6.6); c.drawString(m, fy, ln)
            fy -= 8.2
        c.setFillColorRGB(*GREY); c.setFont(R, 6.6); c.drawRightString(W - m, m + footer_h - 10, f"Page {page[0]}")

    def new_page():
        footer()
        c.showPage()
        page[0] += 1
        S["pages"] = page[0]
        c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 10)
        c.drawString(m, H - m - 10, _pdf_safe(f"{S['title']} · {S['route_id']} · {S['origin']} → {S['dest']}"))
        return H - m - 22

    def para(text, y, size=7.2, colour=None, width=None):
        for ln in _wrap(text, R, size, width or cw):
            if y - size - 2 < m + footer_h:       # 22 Oct 2026 (v3): a note never runs into the footer
                y = new_page()
            c.setFillColorRGB(*(colour or GREY)); c.setFont(R, size); c.drawString(m, y - size, ln)
            y -= size + 1.8
        return y

    # the heading
    y = H - m
    c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 18); c.drawString(m, y - 18, S["title"])
    c.setFont(B, 9); c.drawRightString(W - m, y - 9, _pdf_safe(S["tenant"]))
    c.setFillColorRGB(*GREY); c.setFont(R, 8)
    c.drawRightString(W - m, y - 20, f"{S.get('head_word') or 'Issued'} {S['issued']}")   # "Made" inside the route analysis
    if S.get("demo_notice"):
        c.setFillColorRGB(*DEMO_FG_RGB); c.setFont(B, 8)
        c.drawRightString(W - m, y - 31, _pdf_safe("DEMO · " + S["demo_notice"]))
    y -= 26
    for ln in _wrap(f"{S['origin']}  →  {S['dest']}", B, 13, cw * 0.72):
        c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 13); c.drawString(m, y - 13, ln)
        y -= 16
    period = (f"{cl.WHAT}, {S['period']} (DfT, final data)" if S.get("period")
              else "The collision history has not been fetched yet")
    sub = " · ".join(w for w in (S["route_id"], (f"drawn for the {S['vehicle_text']}" if S.get("vehicle_text") else None),
                                 period) if w)
    for ln in _wrap(sub, R, 8.4, cw):
        c.setFillColorRGB(*GREY); c.setFont(R, 8.4); c.drawString(m, y - 8.4, ln)
        y -= 11
    y -= 4

    # page 1 opens with this route beside its alternatives (left) and the CLOCS box (right) — 22 Oct 2026 (v3)
    if S["fetched"] and S.get("headline"):
        top = y
        hw = cw * 0.58
        hrows = collision_headline_rows(S)
        ncol = len(S["headline"])
        lab_w = hw - ncol * 46
        c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 10.5); c.drawString(m, y - 10.5, "This route and its alternatives" if ncol > 1 else "This route")
        y -= 14
        c.setFillColorRGB(*BAND); c.rect(m, y - 11, hw, 11, stroke=0, fill=1)
        for j, h in enumerate(S["headline"]):
            c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 6.8)
            c.drawRightString(m + lab_w + (j + 1) * 46 - 3, y - 8, _pdf_safe(h["label"]))
        y -= 12
        for i, row in enumerate(hrows):
            if i % 2 == 1:
                c.setFillColorRGB(0.975, 0.977, 0.98); c.rect(m, y - 9.6, hw, 10, stroke=0, fill=1)
            c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 6.9); c.drawString(m + 2, y - 7.2, _pdf_safe(row[0]))
            for j, val in enumerate(row[1:]):
                c.setFont(B if j == 0 else R, 6.9)
                if row[0].startswith("…a goods vehicle"):      # by its words: the busy-hour rows (0d) move it down
                    c.setFillColorRGB(*_hex_rgb(CE_LORRY))
                else:
                    c.setFillColorRGB(*NAVY_RGB)
                c.drawRightString(m + lab_w + (j + 1) * 46 - 3, y - 7.2, _pdf_safe(val))
            y -= 10
        y = para("Side by side, counts only. Evidence for the assessor, not a verdict on either route.", y - 1, 6.4)
        bx = m + hw + 10
        bw = cw - hw - 10
        yy = top
        lines = []
        for part, clause in CLOCS_MAP:
            lines.append((_wrap(part, B, 6.4, bw - 10), _wrap(clause, R, 6.2, bw - 10)))
        # 12 Nov 2026 (card B-X2, the dry run): the title ran 221 pt into a 201 pt room and its "5.1a)" touched the box's edge;
        # it now breaks before the Standard's reference when it does not fit, and the box grows by the extra line
        title_lines = _box_title_lines(CLOCS_BOX_TITLE, B, 8, bw - 10)
        S["clocs_box_title"] = title_lines
        extra = (len(title_lines) - 1) * 9.6
        bh = 18 + extra + sum(len(a) * 7.2 + len(b_) * 7.0 + 3 for a, b_ in lines) + len(_wrap(CLOCS_NOTE, R, 6.0, bw - 10)) * 7 + 4
        c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(0.9); c.setFillColorRGB(1, 1, 1); c.rect(bx, yy - bh, bw, bh, stroke=1, fill=1)
        c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 8)
        for i, ln in enumerate(title_lines):
            c.drawString(bx + 5, yy - 11 - i * 9.6, ln)
        yy -= 17 + extra
        for a, b_ in lines:
            for ln in a:
                c.setFont(B, 6.4); c.setFillColorRGB(*NAVY_RGB); c.drawString(bx + 5, yy - 6.4, ln); yy -= 7.2
            for ln in b_:
                c.setFont(R, 6.2); c.setFillColorRGB(*GREY); c.drawString(bx + 5, yy - 6.2, ln); yy -= 7.0
            yy -= 3
        for ln in _wrap(CLOCS_NOTE, R, 6.0, bw - 10):
            c.setFont(R, 6.0); c.setFillColorRGB(*GREY); c.drawString(bx + 5, yy - 6, ln); yy -= 7
        S["clocs_box"] = True
        y = min(y, top - bh) - 8

    # the map: the collisions ON the route (v2), the stretches labelled, an inset where they bunch
    h1 = CE_MAP_H_MM * mm
    v = collision_evidence_view(S, cw / mm, CE_MAP_H_MM)
    S["view"] = v
    key = cl.route_key(S["route_id"])
    near = [r for r in S["records"] if key in r["routes"]]
    drawn = list(S.get("on") or [])
    S["drawn_count"] = len(drawn) if v else 0
    k = (cw / v["w"]) if v else 1

    def P(lon, lat):
        px, py = basemap.project(v, lon, lat)
        return px * k, h1 - py * k
    c.saveState()
    c.translate(m, y - h1)
    clip = c.beginPath(); clip.rect(0, 0, cw, h1); c.clipPath(clip, stroke=0, fill=0)
    png = basemap.fetch(v) if (v and not getattr(_SIZING, "on", False)) else None
    S["basemap"] = bool(png)
    if png:
        c.drawImage(ImageReader(io.BytesIO(png)), 0, 0, width=cw, height=h1)
    else:
        c.setFillColorRGB(0.965, 0.969, 0.973); c.rect(0, 0, cw, h1, stroke=0, fill=1)
    if v:
        import community as _cm
        cyc_rgb = _hex_rgb(_cm.KIND_BY_KEY["cycle"]["colour"])
        for _n, cl_line in S.get("cycle_lines") or []:      # 22 Oct 2026 (v3): cycle routes, thin, under everything
            _rs_line(c, P, cl_line, _cm.KIND_BY_KEY["cycle"]["colour"], 1.1)
        for _lab, al in S.get("alt_lines") or []:            # ...the alternatives, grey (solid since 23 Oct 2026)
            _rs_line(c, P, al, CE_ALT, _CE_ALT_W)
        _rs_line(c, P, S["loaded"], CE_ROUTE_OUT, _CE_ROUTE["width"])
        _rs_line(c, P, S["return"], CE_ROUTE_BACK, _CE_ROUTE["width_back"], offset=_CE_ROUTE["offset_back"])  # light grey, solid, beside the out leg (26 Nov 2026)
        for sev in (3, 2, 1):            # slight first, so the KSI sit on top
            for r in drawn:
                if r["severity"] == sev and not r["goods"]:
                    _ce_dot(c, *P(r["lon"], r["lat"]), sev)
        for r in drawn:                  # lorry-involved last, as squares in their own ink
            if r["goods"]:
                _ce_mark(c, *P(r["lon"], r["lat"]), r["severity"], False, True, 1.2)
    else:
        c.setFillColorRGB(*GREY); c.setFont(R, 9)
        c.drawCentredString(cw / 2, h1 / 2, "No road route has been worked out for this route yet.")
    c.restoreState()
    S["inset"] = None
    S["stretch_labels"] = []
    c.saveState()
    c.translate(m, y - h1)
    _map_tag(c, S.get("map_demo_tag"), cw, h1)
    if v:
        _plan_scale_bar(c, v, cw)
        _north_arrow(c, cw - 14, h1 - 30)
        clip = c.beginPath(); clip.rect(0, 0, cw, h1); c.clipPath(clip, stroke=0, fill=0)
        busy = [P(*q) for q in (S["loaded"][:: max(1, len(S["loaded"]) // 200)] + S["return"][:: max(1, len(S["return"]) // 200)])]
        busy += [P(r["lon"], r["lat"]) for r in drawn]
        for _lab, al in S.get("alt_lines") or []:      # 22 Oct 2026 (v3): an inset must not hide an alternative
            busy += [P(*q) for q in al[:: max(1, len(al) // 200)]]
        taken = [(0, h1 - 24, 130, h1), (cw - 30, h1 - 40, cw, h1), (cw - 64 * mm, 0, cw, 40)]   # tag, arrow, scale

        def free(x0, y0, x1, y1, pts=True):
            if x0 < 2 or y0 < 2 or x1 > cw - 2 or y1 > h1 - 2:
                return False
            if any(not (x1 < a or x0 > b_ or y1 < c_ or y0 > d) for a, c_, b_, d in taken):
                return False
            return not pts or not any(x0 <= px <= x1 and y0 <= py <= y1 for px, py in busy)
        # the inset (v2): the 1-unit window with the most collisions on the route, at least twice the map's scale, in a
        # corner the route does not cross; none when no corner is free
        win = S.get("inset_window")
        if win:
            in_on = [r for r in drawn if win[0] <= r["along_m"] <= win[1]]
            ipts = [(r["lon"], r["lat"]) for r in in_on] + [tuple(p) for p in S.get("inset_line") or []]
            fr = [P(*q) for q in ipts]
            fx0, fy0 = min(p[0] for p in fr) - 6, min(p[1] for p in fr) - 6
            fx1, fy1 = max(p[0] for p in fr) + 6, max(p[1] for p in fr) + 6
            import route_sheet as rs
            taken.append((fx0, fy0, fx1, fy1 + 10))
            spot, vi, mag = None, None, 0
            # 22 Oct 2026 (v3): a smaller inset when no corner is free at the full size (the alternatives take room)
            for iw, ih in ((cw * 0.40, h1 * 0.48), (cw * 0.32, h1 * 0.40), (cw * 0.26, h1 * 0.36)):
                vi = basemap.view(ipts, int(round(iw / mm * rs.PX_PER_MM)), int(round((ih - 12) / mm * rs.PX_PER_MM)),
                                  pad_px=50, max_zoom=16.5)
                mag = ((iw / vi["w"]) * 2 ** vi["zoom"]) / (k * 2 ** v["zoom"]) if vi else 0
                if mag < 2:
                    continue
                # bottom left first: clear of the map's Mapbox logo, else over it whole (the inset carries its own logo and credit)
                # ...then anywhere clear on the map, bottom first (22 Oct 2026, v3: the alternatives can fill every corner)
                corners = [(6, 22), (2, 2), (6, h1 - ih - 26), (cw - iw - 34, h1 - ih - 6), (cw - iw - 6, 44)]
                scan = [(x_, y_) for y_ in range(22, int(h1 - ih), 8) for x_ in range(6, int(cw - iw), 8)]
                for x_, y_ in corners + scan:
                    if free(x_, y_, x_ + iw, y_ + ih):
                        spot = (x_, y_)
                        break
                if spot:
                    break
            if spot:
                ix, iy = spot
                c.saveState(); c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(0.6); c.setDash(3, 2)
                c.rect(fx0, fy0, fx1 - fx0, fy1 - fy0, stroke=1, fill=0); c.restoreState()
                c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 6.6); c.drawRightString(fx0 - 2, fy0 + 2, "Inset")
                ki = iw / vi["w"]
                ihm = ih - 12

                def Q(lon, lat):
                    px, py = basemap.project(vi, lon, lat)
                    return ix + px * ki, iy + ihm - py * (ihm / vi["h"])
                c.saveState()
                cl_ = c.beginPath(); cl_.rect(ix, iy, iw, ihm); c.clipPath(cl_, stroke=0, fill=0)
                ipng = basemap.fetch(vi) if not getattr(_SIZING, "on", False) else None
                if ipng:
                    c.drawImage(ImageReader(io.BytesIO(ipng)), ix, iy, width=iw, height=ihm)
                else:
                    c.setFillColorRGB(0.975, 0.977, 0.98); c.rect(ix, iy, iw, ihm, stroke=0, fill=1)
                _rs_line(c, Q, S["loaded"], CE_ROUTE_OUT, _CE_ROUTE["inset_width"])
                _rs_line(c, Q, S["return"], CE_ROUTE_BACK, _CE_ROUTE["inset_width_back"], offset=_CE_ROUTE["inset_offset_back"])
                for sev in (3, 2, 1):
                    for r in in_on:
                        if r["severity"] == sev:
                            _ce_mark(c, *Q(r["lon"], r["lat"]), sev, bool(r["vru"]), r["goods"], 1.35)
                c.restoreState()
                c.setFillColorRGB(1, 1, 1); c.rect(ix, iy + ihm, iw, 12, stroke=0, fill=1)
                words = f"Inset: {win[0] / (1609.344 if du == 'mi' else 1000):.1f}–{win[1] / (1609.344 if du == 'mi' else 1000):.1f} {du} from A, {mag:.0f}× the scale of the map"
                if c.stringWidth(_pdf_safe(words), B, 6.8) > iw - 8:      # the smaller inset: the short form
                    words = words.replace(" the scale of the map", " scale")
                c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 6.8); c.drawString(ix + 4, iy + ihm + 3.6, _pdf_safe(words))
                c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(0.7); c.rect(ix, iy, iw, ih, stroke=1, fill=0)
                taken.append((ix, iy, ix + iw, iy + ih))
                S["inset"] = {"mag": mag, "corner": spot, "count": len(in_on), "words": words}
        # the stretches labelled on the map (v2) where the places were numbered: a box beside each stretch's middle
        for st in S.get("stretches") or []:
            if not st.get("mid"):
                continue
            px, py = P(*st["mid"])
            t = _pdf_safe(f"{st['no']}  {st['road']}" if st.get("road") else str(st["no"]))
            tw = c.stringWidth(t, B, 7.2) + 7
            for dx, dy in ((14, 12), (14, -24), (-14 - tw, 12), (-14 - tw, -24), (24, 30), (-24 - tw, 30),
                           (24, -40), (-24 - tw, -40)):
                bx, by = px + dx, py + dy
                if free(bx, by, bx + tw, by + 12, pts=False):
                    break
            else:
                dx, bx, by = 14, px + 14, py + 12
            c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(0.6)
            c.line(px, py, bx + (0 if dx > 0 else tw), by + 6)
            c.setFillColorRGB(1, 1, 1); c.roundRect(bx, by, tw, 12, 2, stroke=1, fill=1)
            c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 7.2); c.drawString(bx + 3.5, by + 3.4, t)
            taken.append((bx, by, bx + tw, by + 12))
            S["stretch_labels"].append(t)
        if S["loaded"]:
            _rs_pin(c, *P(*S["loaded"][0]), "A")
            _rs_pin(c, *P(*S["loaded"][-1]), "B")
    c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(0.6); c.rect(0, 0, cw, h1, stroke=1, fill=0)
    c.restoreState()
    y -= h1 + 5
    # its legend
    lx = m
    for sev, word in ((1, "Fatal"), (2, "Serious"), (3, "Slight")):
        _ce_dot(c, lx + 5, y - 4, sev)
        c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 7.6); c.drawString(lx + 12, y - 6.6, word)
        lx += 12 + c.stringWidth(word, R, 7.6) + 12
    for colour, words in ((CE_ROUTE_OUT, "Loaded, A to B"), (CE_ROUTE_BACK, "Empty, back to A")):
        c.saveState(); c.setLineCap(1); c.setStrokeColorRGB(*_hex_rgb(colour)); c.setLineWidth(_CE_ROUTE["key_width"])
        c.line(lx, y - 4, lx + 16, y - 4); c.restoreState()
        c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 7.6); c.drawString(lx + 20, y - 6.6, words)
        lx += 20 + c.stringWidth(words, R, 7.6) + 12
    y -= 12
    lx = m
    _ce_mark(c, lx + 5, y - 4, 2, False, True, 1.2)
    c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 7.6); c.drawString(lx + 12, y - 6.6, "A goods vehicle over 3.5 t involved")
    lx += 12 + c.stringWidth("A goods vehicle over 3.5 t involved", R, 7.6) + 12
    if S.get("alt_lines"):
        c.saveState(); c.setStrokeColorRGB(*_hex_rgb(CE_ALT)); c.setLineWidth(_CE_ALT_W); c.line(lx, y - 4, lx + 16, y - 4); c.restoreState()
        c.setFillColorRGB(*NAVY_RGB); c.drawString(lx + 20, y - 6.6, "Alternative route")
        lx += 20 + c.stringWidth("Alternative route", R, 7.6) + 12
    if S.get("cycle_lines"):
        import community as _cm
        c.saveState(); c.setStrokeColorRGB(*_hex_rgb(_cm.KIND_BY_KEY["cycle"]["colour"])); c.setLineWidth(1.4); c.line(lx, y - 4, lx + 16, y - 4); c.restoreState()
        c.setFillColorRGB(*NAVY_RGB); c.drawString(lx + 20, y - 6.6, "Cycle route (OpenStreetMap)")
        lx += 20 + c.stringWidth("Cycle route (OpenStreetMap)", R, 7.6) + 12
    if S.get("stretches") and S["stretches"][0].get("road"):
        c.setFillColorRGB(1, 1, 1); c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(0.6)
        c.roundRect(lx, y - 9, 12, 10, 2, stroke=1, fill=1)
        c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 6.6); c.drawCentredString(lx + 6, y - 6.6, "1")
        c.setFont(R, 7.6); c.drawString(lx + 16, y - 6.6, "a stretch in the table below")
    y -= 14
    if S["fetched"]:
        off = len(near) - len(drawn)
        t = (f"Drawn: the {len(drawn)} collisions on this route's road route (within {S['on_route_m']} m), both directions."
             + (f" {off} more within {S['near_route_m']} m, on side and parallel roads, are counted in the table, not drawn."
                if off else ""))
    else:
        t = "Not fetched yet: a planner fetches the collision history on the Config page, Map and bulletin."
    y = para(t, y, 7.6) - 6

    if not S["fetched"]:
        footer(); c.showPage()
        if not own:
            return page[0] + 1
        c.save()
        return buf.getvalue()

    # the strip, A to B (v2)
    c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 10.5); c.drawString(m, y - 10.5, "Along the route, A to B")
    y -= 14
    y -= _ce_strip(c, m, y, cw, S)
    lx = m
    for (sev, vru, goods), word in (((1, 0, 0), "Fatal"), ((2, 0, 0), "Serious"), ((3, 0, 0), "Slight"),
                                    ((2, 1, 0), "ring: a vulnerable road user hurt"),
                                    ((3, 0, 1), "square: a goods vehicle over 3.5 t involved")):
        _ce_mark(c, lx + 4, y - 4, sev, vru, goods)
        c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 7.2); c.drawString(lx + 11, y - 6.4, word)
        lx += 11 + c.stringWidth(word, R, 7.2) + 11
    y -= 12
    if S.get("strip"):
        y = para(f"Each mark is one police-reported injury collision within {S['on_route_m']} m of the route, {S['period']}, "
                 f"placed by its distance from A and stacked in {S['strip']['bin']:g} {du} steps so none hides another. "
                 "The shaded bands are the stretches in the table below, nothing more.", y, 6.8) - 6

    # the route stretch by stretch (v2)
    plan = S.get("plan")
    if y - 110 < m + footer_h:
        y = new_page()
    c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 10.5); c.drawString(m, y - 10.5, "Along the route, stretch by stretch")
    y -= 14
    lead = f"{cl.WHAT} on the route (within {S['on_route_m']} m), {S['period']}, from A to B."
    if plan:
        pd = plan["per_day"]
        pdw = str(int(pd + 0.5)) if pd >= 1 else f"{pd:.1f}"
        veh = ", ".join(plan.get("vehicles") or [])
        lead += (f" {S['route_id']} plans {pdw} lorry visits a day in its busiest month ({plan['month_words']}"
                 + (f", {veh}" if veh else "") + ").")
    elif S.get("plan_error"):
        lead += f" No lorry figures: {S['plan_error']}."
    else:
        lead += " No Approved lines for this route yet, so no lorry figures."
    y = para(lead, y, 7.6, NAVY_RGB) - 3
    heads = ["", "Stretch", ("Miles from A" if du == "mi" else "Kilometres from A") + " (length)", "Collisions on the route",
             "Killed or seriously injured (KSI)", "A vulnerable road user KSI", "A cyclist hurt (KSI)",
             "A goods vehicle over 3.5 t involved", "Places with more than one (appendix)",
             f"Beside a cycle route ({du}) · places one meets it",
             "Scheme lorry visits a day here" + (f", all routes, {plan['month_words']}" if plan else ""),
             "Schools · health within 250 m"]
    widths = [5, 24, 22, 13, 16, 13, 13, 13, 18, 17, 17, 0]
    widths[-1] = cw / mm - sum(widths)
    widths = [w_ * mm for w_ in widths]
    num = {3, 4, 5, 6, 7, 8, 9, 10, 11}

    wrapped = [_wrap(h_, B, 6.6, w_ - 4) or [""] for h_, w_ in zip(heads, widths)]
    hh = max(len(w_) for w_ in wrapped) * 7.6 + 4
    c.setFillColorRGB(*BAND); c.rect(m, y - hh, cw, hh, stroke=0, fill=1)
    x = m
    for i, (lines_, w_) in enumerate(zip(wrapped, widths)):
        for j, ln in enumerate(lines_):
            c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 6.6)
            yy = y - hh + 3 + (len(lines_) - 1 - j) * 7.6
            if i in num:
                c.drawRightString(x + w_ - 3, yy, ln)
            else:
                c.drawString(x + 2, yy, ln)
        x += w_
    y -= hh + 1
    rows = collision_stretch_cells(S)
    for n, row in enumerate(rows):
        total = n == len(rows) - 1 and len(rows) > 1
        wr = [_wrap(t_, B if (j == 1 or total or j == 3) else R, 7.0, w_ - 4) or [""] for j, (t_, w_) in enumerate(zip(row, widths))]
        hgt = max(len(w_) for w_ in wr) * 8.2 + 3
        if y - hgt < m + footer_h:
            y = new_page()
        if total:
            c.setStrokeColorRGB(*NAVY_RGB); c.setLineWidth(0.8); c.line(m, y, W - m, y)
        x = m
        for j, (lines_, w_) in enumerate(zip(wr, widths)):
            yy = y - 7.6
            for ln in lines_:
                c.setFillColorRGB(*(_hex_rgb(CE_LORRY) if j == 7 else NAVY_RGB)); c.setFont(B if (j == 1 or total or j == 3) else R, 7.0)
                if j in num:
                    c.drawRightString(x + w_ - 3, yy, ln)
                else:
                    c.drawString(x + 2, yy, ln)
                yy -= 8.2
            x += w_
        if not total:
            c.setStrokeColorRGB(*BAND_GREY_RGB); c.setLineWidth(0.4); c.line(m, y - hgt, W - m, y - hgt)
        y -= hgt + 1
    split_words = f"{5 if du == 'mi' else 8} {du}"
    y = para("The collision counts and the lorry figures sit side by side; neither is divided by the other. A stretch starts "
             "where the road DfT records for the collisions on it changes, and one road longer than "
             f"{split_words} is split where its recorded speed limits change between 20–40 and 50–70 mph: the boundaries "
             f"come from the collisions, to the nearest 0.1 {du}, not from a road map. Lorry visits: the Approved lines "
             "of every route on that stretch in the month named, one visit being one load there and back; two figures "
             "are the lowest and the highest along the stretch. A cycle route is beside the route within "
             f"{cl.CYCLE_BESIDE_M} m and meets it within {cl.CYCLE_MEETS_M} m. " + SEARCH_WORDS_EVIDENCE, y - 2, 6.8) - 8

    # by time of day — 28 Oct 2026 (0d, John's yes to notes\collision-time-mockup-1028): weekday collisions on each road
    # route by the hour they happened, the same scale side by side; the hours its gates are open shaded, the scheme's
    # no-delivery bands hatched, the busy bands marked under the axis; one sentence only where the gap is clear
    y = _ce_time_of_day(c, S, m, y, cw, R, B, para, new_page, footer_h)
    # 29 Oct 2026 (task 0f-2, card 4): the cycle hour by hour, the quicker option marked; only when the times are worked out
    if "cycle_by_hour" not in skip:
        y = _ce_cycle_by_hour(c, S, m, y, cw, R, B, para, new_page, footer_h)

    # compared with roads like these — 22 Oct 2026 (v3 part 2; the user: "nothing to compare it to"; R5 reversed for this
    # one comparison, at the user's word): a count and the range a typical road would show, never a ratio or a verdict
    erows = collision_expected_rows(S) if S.get("traffic_shown") else []
    if S.get("stretches") and not erows:
        why = {(st.get("expected") or {}).get("why") for st in S["stretches"]} - {None}
        y = para("Compared with roads like these: " + ("DfT's traffic counts have not been fetched yet (Config, Map and bulletin, "
                 "Fetch now)." if why == {"traffic counts not fetched yet"} else "no stretch of this route has a DfT traffic count "
                 "and a road type to compare with.") , y, 7.2, NAVY_RGB) - 6
    if erows:
        if y - 90 < m + footer_h:
            y = new_page()
        c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 10.5); c.drawString(m, y - 10.5, "Compared with roads like these")
        y -= 14
        y = para(f"The collisions on each stretch, {S['period']}, beside what a typical road of the same type in Great Britain "
                 "would see with the same traffic, and the range its count would fall in 95 times in 100.", y, 7.4, NAVY_RGB) - 3
        eh = ["", "Stretch", "Traffic, vehicles a day (latest year)", "Compared with", "Collisions on the route",
              "Expected (typical range)", "", "Fatal or serious", "Expected (typical range)", ""]
        ew = [5, 24, 22, 24, 14, 20, 18, 12, 20, 0]
        ew[-1] = cw / mm - sum(ew)
        ew = [w_ * mm for w_ in ew]
        enum_ = {2, 4, 5, 7, 8}
        hw_ = [_wrap(h_, B, 6.6, w_ - 4) or [""] for h_, w_ in zip(eh, ew)]
        hh_ = max(len(x_) for x_ in hw_) * 7.6 + 4
        c.setFillColorRGB(*BAND); c.rect(m, y - hh_, cw, hh_, stroke=0, fill=1)
        x = m
        for i_, (lines_, w_) in enumerate(zip(hw_, ew)):
            for j_, ln in enumerate(lines_):
                c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 6.6)
                yy = y - hh_ + 3 + (len(lines_) - 1 - j_) * 7.6
                if i_ in enum_:
                    c.drawRightString(x + w_ - 3, yy, ln)
                else:
                    c.drawString(x + 2, yy, ln)
            x += w_
        y -= hh_ + 1
        for row in erows:
            wr = [_wrap(t_, R, 7.0, w_ - 4) or [""] for t_, w_ in zip(row, ew)]
            hgt = max(len(w_) for w_ in wr) * 8.2 + 3
            if y - hgt < m + footer_h:
                y = new_page()
            x = m
            for j_, (lines_, w_) in enumerate(zip(wr, ew)):
                yy = y - 7.6
                for ln in lines_:
                    c.setFillColorRGB(*NAVY_RGB); c.setFont(B if j_ in (1, 4) else R, 7.0)
                    if j_ in enum_:
                        c.drawRightString(x + w_ - 3, yy, ln)
                    else:
                        c.drawString(x + 2, yy, ln)
                    yy -= 8.2
                x += w_
            c.setStrokeColorRGB(*BAND_GREY_RGB); c.setLineWidth(0.4); c.line(m, y - hgt, W - m, y - hgt)
            y -= hgt + 1
        notes_ = ["Expected = DfT's traffic counts at the count points on the stretch (annual average daily flow, weighted by "
                  "link length, most of them estimated from a count every few years) × the stretch's length × DfT's national "
                  "collision rate for that type of road that year (Reported road casualties GB, table RAS0302), over the years "
                  "shown. Urban or rural is DfT's own flag on the stretch's collisions. Fatal or serious uses DfT's adjusted "
                  "severity, as the rates do."]
        if any((st.get("expected") or {}).get("class", "").startswith("urban") for st in S.get("stretches") or []):
            notes_.append("The national urban figures include city-centre roads, so a ring road or a dual carriageway will "
                          "often sit below the range: that says as much about the yardstick as about the road.")
        notes_.append("Small numbers: over five years only a large difference falls outside the range. This is evidence for the "
                      "assessor, not a verdict on the road.")
        y = para(" ".join(notes_), y - 2, 6.6) - 8

    if "cycle" not in skip:
        # cycle routes and the route's own left turns — 22 Oct 2026 (v3; the user asked for cycle routes and the turns where
        # a lorry could cut across a cyclist: said as a fact, never as a verdict on the turn)
        if y - 70 < m + footer_h:
            y = new_page()
        c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 10.5); c.drawString(m, y - 10.5, "Cycle routes and the route's left turns")
        y -= 14
        turns = S.get("turns") or []
        if S.get("cycle_shown"):
            meets = (S.get("cycle") or {}).get("meets") or []
            y = para(f"{(S.get('cycle') or {}).get('beside')} {du} of this route run beside a cycle route (within {cl.CYCLE_BESIDE_M} m); "
                     f"a cycle route meets it (within {cl.CYCLE_MEETS_M} m) at {len(meets)} place{'' if len(meets) == 1 else 's'}"
                     + (": at " + ", ".join(x["words"] for x in meets[:24]) + (" …" if len(meets) > 24 else "") if meets else "") + ".",
                     y, 7.4, NAVY_RGB)
        else:
            y = para("No cycle routes: the community considerations have not been fetched (Config, Map and bulletin).", y, 7.4, NAVY_RGB)
        tw = ", ".join(x["words"] + (f" ({x['cycle']} {x['cycle_m']} m)" if x.get("cycle") else "") for x in turns)
        near_n = sum(1 for x in turns if x.get("cycle"))
        y = para(f"The route makes {len(turns)} left turn{'' if len(turns) == 1 else 's'} of {cl.TURN_MIN_DEG}° or more"
                 + (f": at {tw}" if turns else "") + "."
                 + (f" {near_n} of them {'is' if near_n == 1 else 'are'} within {cl.TURN_CYCLE_M} m of a cycle route, where a lorry "
                    "turning left crosses the cyclist's path." if S.get("cycle_shown") else ""), y, 7.4, NAVY_RGB)
        if S.get("details"):
            n_cl = (S["columns"][0]["on"] or {}).get("cyclist_left", 0)
            y = para(f"In {n_cl} of the collisions on the route a cyclist was hurt while a vehicle was turning or waiting to turn left.",
                     y, 7.4, NAVY_RGB)
        y = para(f"Left turns are worked out from the stored road route (the heading over the next {cl.TURN_WINDOW_M} m against the last), "
                 "so a roundabout's gentle entry may not count. Cycle routes are OpenStreetMap's National Cycle Network and cycle paths "
                 "(the community layer), mapped by volunteers: one can be missing.", y - 1, 6.6) - 8

    # the collisions on the route involving a goods vehicle over 3.5 t, listed — 22 Oct 2026 (v3)
    ll = S.get("lorry_list") or []
    if y - 60 < m + footer_h:
        y = new_page()
    c.setFillColorRGB(*_hex_rgb(CE_LORRY)); c.setFont(B, 10.5)
    c.drawString(m, y - 10.5, "Collisions on the route involving a goods vehicle over 3.5 t")
    y -= 15
    if not ll:
        y = para(f"None on the route in {S['period']}.", y, 7.4, NAVY_RGB) - 6
    else:
        lheads = ["From A", "Road", "Severity", "Goods vehicle", "Turning left", "On a work journey", "Vulnerable road user hurt", "Year"]
        lw = [15, 50, 15, 34, 15, 17, 26, 0]
        lw[-1] = cw / mm - sum(lw)
        lw = [w_ * mm for w_ in lw]
        hw_ = [_wrap(h_, B, 6.6, w_ - 4) or [""] for h_, w_ in zip(lheads, lw)]
        hh_ = max(len(x_) for x_ in hw_) * 7.6 + 4
        c.setFillColorRGB(*BAND); c.rect(m, y - hh_, cw, hh_, stroke=0, fill=1)
        x = m
        for lines_, w_ in zip(hw_, lw):
            for j_, ln in enumerate(lines_):
                c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 6.6); c.drawString(x + 2, y - 8 - j_ * 7.6, ln)
            x += w_
        y -= hh_ + 1
        for L_ in ll:
            cells = [L_["words"], L_["road"] + (", " + L_["junction"][0].lower() + L_["junction"][1:] if L_.get("junction") else ""),
                     L_["severity"],
                     ((L_["goods_words"] or "") + (", articulated" if L_["artic"] else "")) if S.get("details") else "—",
                     ("yes" if L_["left"] else "—") if S.get("details") else "—",
                     ("yes" if L_["work"] else "—") if S.get("details") else "—",
                     ", ".join(L_["vru_words"]) or "—", str(L_["year"])]
            wr = [_wrap(t_, R, 7.0, w_ - 4) or [""] for t_, w_ in zip(cells, lw)]
            hgt = max(len(w_) for w_ in wr) * 8.2 + 3
            if y - hgt < m + footer_h:
                y = new_page()
            x = m
            for j, (lines_, w_) in enumerate(zip(wr, lw)):
                yy = y - 7.4
                for ln in lines_:
                    c.setFillColorRGB(*(_hex_rgb(CE_LORRY) if j == 3 else NAVY_RGB)); c.setFont(R, 7.0); c.drawString(x + 2, yy, ln)
                    yy -= 8.2
                x += w_
            c.setStrokeColorRGB(*BAND_GREY_RGB); c.setLineWidth(0.4); c.line(m, y - hgt, W - m, y - hgt)
            y -= hgt + 1
        y = para(("Month and year only. \"Weight not recorded\" is DfT's goods vehicle whose weight the police did not record, "
                  "counted as over 3.5 t as DfT counts it. DfT has no construction vehicle category." if S.get("details") else
                  "The weight, articulation and manoeuvre are read from the next fetch of the collision history "
                  "(Config, Map and bulletin, Fetch now)."), y - 2, 6.6) - 8

    # the counts table: rows 0 in every column folded into a sentence (v2)
    cols = S["columns"]
    keep, folded = collision_count_fold(S)
    need = 26 + len(keep) * 11 + 40
    if y - need < m + footer_h:
        y = new_page()
    lab_w = max(cw - len(cols) * 2 * 22 * mm, 62 * mm)
    cell_w = (cw - lab_w) / (2 * len(cols))
    c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 10.5); c.drawString(m, y - 10.5, "How many, and where")
    y -= 15
    for i, col in enumerate(cols):      # two header rows: the route / alternative and its length, over on / within
        x0 = m + lab_w + i * 2 * cell_w
        head = col["label"] + (f", {col['length']}" if col.get("length") else "")
        c.setFillColorRGB(*BAND); c.rect(x0 + 1, y - 12, 2 * cell_w - 2, 12, stroke=0, fill=1)
        c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 7.4)
        c.drawCentredString(x0 + cell_w, y - 8.6, _pdf_safe(head)[:40])
        for j, words in enumerate((f"On the route ({S['on_route_m']} m)", f"Within {S['near_route_m']} m")):
            c.setFont(R, 6.8); c.setFillColorRGB(*GREY)
            c.drawCentredString(x0 + j * cell_w + cell_w / 2, y - 20.5, words)
    y -= 26
    for n, row in enumerate(keep):
        if n % 2 == 0:
            c.setFillColorRGB(0.975, 0.977, 0.98); c.rect(m, y - 10.5, cw, 11, stroke=0, fill=1)
        c.setFillColorRGB(*NAVY_RGB); c.setFont(B if n == 0 else R, 7.6)
        c.drawString(m + 2, y - 7.8, _pdf_safe(row[0]))
        for j, val in enumerate(row[1:]):
            c.drawCentredString(m + lab_w + j * cell_w + cell_w / 2, y - 7.8, val)
        y -= 11
    y -= 4
    for sentence in folded:
        y = para(sentence, y, 7.2, NAVY_RGB)
    ny = len(S['years'])
    y = para(f"{ny} year{'s' if ny != 1 else ''} of final data ({S['period']}). Counts only, each collision once in each "
             f"column it is near. On the route means within {S['on_route_m']} m of the road route; within "
             f"{S['near_route_m']} m includes side and parallel roads.", y, 7.2) - 8

    # the appendix: every place with more than one collision, under its stretch (v2)
    heads = ["", "Where (along the route from A)", "Fatal", "Serious", "Slight", "Vulnerable road users hurt",
             "Goods vehicle over 3.5 t", "Years", "Nearby: schools and health (250 m), bus stops (100 m)"]
    widths = [7, 48, 10, 12, 10, 28, 15, 15, 0]
    widths[-1] = cw / mm - sum(widths)
    widths = [w_ * mm for w_ in widths]

    def heads_row(y):
        wrapped = [_wrap(h_, B, 6.8, w_ - 4) or [""] for h_, w_ in zip(heads, widths)]
        hh = max(len(w_) for w_ in wrapped) * 8.0 + 4
        c.setFillColorRGB(*BAND); c.rect(m, y - hh, cw, hh, stroke=0, fill=1)
        x = m
        for lines_, w_ in zip(wrapped, widths):
            for i, ln in enumerate(lines_):
                c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 6.8); c.drawString(x + 2, y - 8.4 - i * 8.0, ln)
            x += w_
        return y - hh - 2

    if y - 130 < m + footer_h:        # the appendix follows the counts table, or starts the next page
        y = new_page()
    c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 10.5)
    c.drawString(m, y - 10.5, f"Appendix: places with more than one collision ({S['cluster_m']} m apart or less), along the route")
    y -= 15
    if not S["locations"]:
        y = para(f"None: no two collisions within {S['near_route_m']} m of this route are within {S['cluster_m']} m "
                 f"of each other in {S['period']}.", y, 8)
    else:
        y = para("Every place within the route's 250 m where two or more collisions lie within "
                 f"{S['cluster_m']} m of each other, numbered from A. The XLSX lists every nearby feature of every kind.",
                 y, 7.0) - 2
        y = heads_row(y)
        names = {st["no"]: st["name"] for st in S.get("stretches") or []}
        last = object()
        for L in S["locations"]:
            cells = collision_location_cells(L, pdf=True)
            wrapped = [_wrap(t_, R, 7.0, w_ - 4) or [""] for t_, w_ in zip(cells, widths)]
            hgt = max(len(w_) for w_ in wrapped) * 8.6 + 3
            sno = L.get("stretch")
            head = sno != last and sno in names
            if y - hgt - (12 if head else 0) < m + footer_h:
                y = heads_row(new_page())
            if head:
                c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 7.4)
                c.drawString(m + 2, y - 8.6, _pdf_safe(f"Stretch {sno} · {names[sno]}"))
                y -= 12
            last = sno
            x = m
            for lines_, w_ in zip(wrapped, widths):
                yy = y - 7.4
                for ln in lines_:
                    c.setFillColorRGB(*NAVY_RGB); c.setFont(R, 7.0); c.drawString(x + 2, yy, ln)
                    yy -= 8.6
                x += w_
            c.setStrokeColorRGB(*BAND_GREY_RGB); c.setLineWidth(0.4); c.line(m, y - hgt, W - m, y - hgt)
            y -= hgt + 1

    if "assessor" not in skip:
        # the last page: for the route risk assessment — 22 Oct 2026 (v3)
        y = new_page()
        c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 13); c.drawString(m, y - 13, "For the route risk assessment")
        y -= 18
        y = para("Questions drawn from CLOCS Standard v5 clauses 4.1a, 5.1a, 5.2c and 5.6a; not a CLOCS form. "
                 f"{S['not_a_verdict']} The boxes are the assessor's.", y, 7.4, NAVY_RGB) - 4
        for i, (q, ev, b1, b2) in enumerate(ASSESSOR_QUESTIONS, 1):
            ql = _wrap(f"{i}. {q}", B, 7.6, cw)
            el = _wrap("Evidence: " + ev, R, 6.6, cw)
            need = len(ql) * 9 + len(el) * 8 + 36
            if y - need < m + footer_h:
                y = new_page()
            for ln in ql:
                c.setFillColorRGB(*NAVY_RGB); c.setFont(B, 7.6); c.drawString(m, y - 7.6, ln); y -= 9
            for ln in el:
                c.setFillColorRGB(*GREY); c.setFont(R, 6.6); c.drawString(m, y - 6.6, ln); y -= 8
            bw2 = (cw - 8) / 2
            for k, lab in enumerate((b1, b2)):
                bx2 = m + k * (bw2 + 8)
                c.saveState(); c.setStrokeColorRGB(0.63, 0.63, 0.67); c.setLineWidth(0.6); c.setDash(2, 2)
                c.rect(bx2, y - 30, bw2, 28, stroke=1, fill=0); c.restoreState()
                c.setFillColorRGB(*GREY); c.setFont(R, 6.2); c.drawString(bx2 + 3, y - 9, lab)
            y -= 36
        if y - 30 < m + footer_h:
            y = new_page()
        y -= 6
        for k, lab in enumerate(("Assessed by", "Role", "Date", "Review before phase")):
            bx2 = m + k * (cw / 4)
            c.setStrokeColorRGB(0.63, 0.63, 0.67); c.setLineWidth(0.6); c.line(bx2, y - 18, bx2 + cw / 4 - 10, y - 18)
            c.setFillColorRGB(*GREY); c.setFont(R, 6.4); c.drawString(bx2, y - 26, lab)
        S["assessor_page"] = page[0]
    footer()
    c.showPage()
    if not own:
        return page[0] + 1
    c.save()
    return buf.getvalue()


def build_collision_evidence_xlsx(S):
    """The same evidence as a workbook: Summary (the counts), Places, Collisions (one row each), About."""
    if openpyxl is None:
        raise RuntimeError("openpyxl is not installed: " + MISSING.get("xlsx", ""))
    import collisions as cl
    wb = openpyxl.Workbook()
    head = Font(bold=True, color="FFFFFF")
    fill = PatternFill("solid", fgColor=NAVY)

    def header(ws, titles, row=1):
        for j, t in enumerate(titles, 1):
            cell = ws.cell(row=row, column=j, value=t)
            cell.font, cell.fill = head, fill
            ws.column_dimensions[get_column_letter(j)].width = max(10, min(44, len(str(t)) + 6))

    ws = wb.active
    ws.title = "Summary"
    ws.cell(row=1, column=1, value=f"{S['title']} · {S['route_id']} · {S['origin']} to {S['dest']}").font = Font(bold=True)
    ws.cell(row=2, column=1, value=(f"{cl.WHAT}, {S['period']} (DfT, final data)" if S.get("period")
                                    else "The collision history has not been fetched yet."))
    if S.get("demo_notice"):
        ws.cell(row=3, column=1, value="DEMO · " + S["demo_notice"]).font = Font(bold=True, color=DEMO_FG_HEX)
    titles = ["What"] + [f"{col['label']}: {w}" for col in S["columns"]
                         for w in (f"on the route ({S['on_route_m']} m)", f"within {S['near_route_m']} m")]
    header(ws, titles, row=5)
    ws.column_dimensions["A"].width = 52
    for i, row in enumerate(collision_count_cells(S), 6):
        for j, v in enumerate(row, 1):
            ws.cell(row=i, column=j, value=int(v) if j > 1 else v)
    ws.freeze_panes = "A6"

    # 22 Oct 2026 (v2): the route stretch by stretch, as the PDF's table, every figure a number
    du = S.get("unit") or "km"
    plan = S.get("plan")
    wt = wb.create_sheet("Stretches")
    if plan:
        wt.cell(row=1, column=1, value=(f"{S['route_id']} plans {plan['per_day']:.1f} lorry visits a day in its busiest "
                                        f"month, {plan['month_words']}" + (f" ({', '.join(plan['vehicles'])})" if plan.get("vehicles") else "")
                                        + ". The lorry figures sit beside the collision counts; neither is divided by the other."))
    else:
        wt.cell(row=1, column=1, value=(f"No lorry figures: {S['plan_error']}." if S.get("plan_error")
                                        else "No Approved lines for this route yet, so no lorry figures."))
    sh = ["No", "Stretch", "Road", "Speed limits", f"From ({du} from A)", f"To ({du} from A)", f"Length ({du})",
          f"Collisions on the route ({S['on_route_m']} m)", "Fatal", "Killed or seriously injured (KSI)",
          "A vulnerable road user KSI", "A goods vehicle over 3.5 t involved", "Places with more than one", "Place numbers",
          "Scheme lorry visits a day, lowest" + (f" ({plan['month_words']})" if plan else ""),
          "Scheme lorry visits a day, highest" + (f" ({plan['month_words']})" if plan else ""),
          "Schools within 250 m", "Health within 250 m"]
    header(wt, sh, row=3)
    wt.column_dimensions["B"].width = 26
    for i, st in enumerate(S.get("stretches") or [], 4):
        lo_hi = st.get("lorries") or (None, None)
        vals = [st["no"], st["name"], st.get("road"), st.get("speed"), float(st["from_words"]), float(st["to_words"]),
                float(st["length_words"]), st["n"], st["fatal"], st["ksi"], st["vru_ksi"], st["goods"], st["places"],
                (f"{st['place_nos'][0]}–{st['place_nos'][1]}" if st.get("place_nos") else None), lo_hi[0], lo_hi[1],
                st["schools"], st["health"]]
        for j, v in enumerate(vals, 1):
            wt.cell(row=i, column=j, value=v)
    wt.freeze_panes = "A4"

    # 22 Oct 2026 (v3): the routes compared, the lorry-involved collisions, the cycle routes and left turns
    wr_ = wb.create_sheet("Routes compared")
    hrows = collision_headline_rows(S) if S.get("headline") else []
    header(wr_, ["What"] + [h["label"] for h in S.get("headline") or []])
    wr_.column_dimensions["A"].width = 48
    for i, row in enumerate(hrows, 2):
        for j, v in enumerate(row, 1):
            wr_.cell(row=i, column=j, value=v)
    # 28 Oct 2026 (0d): by time of day — weekday collisions on each road route by hour, the bands, the weekends; counts
    # only (no collision's own hour anywhere in the workbook)
    T = S.get("time_of_day") or {}
    wh = wb.create_sheet("By time of day")
    if not T.get("shown"):
        wh.cell(row=1, column=1, value="The hour of each collision comes with the next fetch of the collision history "
                                       "(Config, Map and bulletin, Fetch now).")
    else:
        wh.cell(row=1, column=1, value=(f"Weekday collisions on the route ({S['on_route_m']} m) by the hour they happened, "
                                        f"{S['period']}. Counts only."))
        header(wh, ["Hour"] + [f"{col['label']}, weekdays" for col in T["columns"]], row=3)
        wh.column_dimensions["A"].width = 26
        for h_ in range(24):
            wh.cell(row=4 + h_, column=1, value=f"{h_:02d}:00–{(h_ + 1) % 24:02d}:00" if h_ < 23 else "23:00–24:00")
            for j, col in enumerate(T["columns"], 2):
                wh.cell(row=4 + h_, column=j, value=col["weekday"][h_])
        r_ = 28
        for lab, band in ([(f"Weekdays {b['from']}–{b['to']}", b) for b in T["bands"][:1]]
                          + [(f"Weekdays {T['midday']['from']}–{T['midday']['to']}", T["midday"])]
                          + [(f"Weekdays {b['from']}–{b['to']}", b) for b in T["bands"][1:]]):
            wh.cell(row=r_, column=1, value=lab).font = Font(bold=True)
            for j, col in enumerate(T["columns"], 2):
                wh.cell(row=r_, column=j, value=cl.band_sum(col["weekday"], (band["from"], band["to"])))
            r_ += 1
        wh.cell(row=r_, column=1, value="Weekends, all hours").font = Font(bold=True)
        for j, col in enumerate(T["columns"], 2):
            wh.cell(row=r_, column=j, value=col["weekend"])
        r_ += 1
        if any(col.get("unknown") for col in T["columns"]):
            wh.cell(row=r_, column=1, value="No hour or day recorded")
            for j, col in enumerate(T["columns"], 2):
                wh.cell(row=r_, column=j, value=col.get("unknown") or 0)
            r_ += 1
        r_ += 1
        for o in T.get("offers") or []:
            wh.cell(row=r_, column=1, value=o["words"] + (f" {o['label']} is {o['extra']}." if o.get("extra") else ""))
            r_ += 1
        if T.get("gates"):
            wh.cell(row=r_, column=1, value=f"The route's gates are open {T['gates']['from']}–{T['gates']['to']}.")
            r_ += 1
        if T.get("no_delivery"):
            wh.cell(row=r_, column=1, value="No deliveries (the scheme's bands): "
                                            + ", ".join(f"{b['from']}–{b['to']}" for b in T["no_delivery"]) + ".")
        wh.freeze_panes = "A4"
    # 29 Oct 2026 (task 0f-2, card 4): the cycle by hour, the quicker option's cell green and bold, as on the PDF
    Q = S.get("cycle_by_hour")
    if Q:
        r0 = wh.max_row + 2
        wh.cell(row=r0, column=1, value="Cycle by hour, minutes (a lorry setting off at that hour on a weekday, Artic Tipper)"
                ).font = Font(bold=True)
        for k, hh in enumerate(Q["hours"], 2):
            wh.cell(row=r0 + 1, column=k, value=hh).font = Font(bold=True)
        for i, s_ in enumerate(Q["series"]):
            wh.cell(row=r0 + 2 + i, column=1, value=s_["label"] + (f" ({S['route_id']})" if not s_["alt"] else ""))
            for k, v_ in enumerate(s_["minutes"]):
                cell = wh.cell(row=r0 + 2 + i, column=k + 2, value=v_)
                if Q["quicker"][k] == i and v_ is not None:
                    cell.font = Font(bold=True, color="065F46")
                    cell.fill = PatternFill("solid", fgColor="DCFCE7")
        wh.cell(row=r0 + 3 + len(Q["series"]), column=1, value=ce_cycle_words(Q))
    wl = wb.create_sheet("Lorries")
    header(wl, [f"Distance from A ({du})", "Road", "Junction", "Severity", "Goods vehicle", "Articulated", "Turning or waiting to turn left",
                "On a journey for work", "Vulnerable road users hurt", "Year", "DfT collision reference"])
    for i, L_ in enumerate(S.get("lorry_list") or [], 2):
        known = bool(S.get("details"))
        vals = [round(L_["mi"] / (1609.344 if du == "mi" else 1000.0), 2) if L_.get("mi") is not None else None, L_["road"],
                L_.get("junction"), L_["severity"], L_["goods_words"] if known else "not read yet",
                ("yes" if L_["artic"] else "") if known else None, ("yes" if L_["left"] else "") if known else None,
                ("yes" if L_["work"] else "") if known else None, ", ".join(L_["vru_words"]), L_["year"], L_["collision_id"]]
        for j, v in enumerate(vals, 1):
            wl.cell(row=i, column=j, value=v)
    # 22 Oct 2026 (v3 part 2): compared with roads like these, per stretch, as numbers
    we_ = wb.create_sheet("Compared with roads like these")
    header(we_, ["No", "Stretch", "Road type compared with", "Traffic, vehicles a day (latest year, lowest)",
                 "Traffic, vehicles a day (latest year, highest)", "Years counted (not estimated)", "DfT count points",
                 "Collisions on the route", "Expected", "Typical range, lowest", "Typical range, highest", "Where it sits",
                 "Fatal or serious (observed)", "Severity basis", "Fatal or serious, expected", "Typical range, lowest",
                 "Typical range, highest", "Where it sits", "Why not worked out"])
    for i, st in enumerate(S.get("stretches") or [], 2):
        e = st.get("expected") or {}
        has = "expected" in e
        vals = [st["no"], st["name"], e.get("class_words"), (e.get("aadf") or (None, None))[0] if has else None,
                (e.get("aadf") or (None, None))[1] if has else None, ", ".join(str(y) for y in e.get("counted") or []) if has else None,
                ", ".join(e.get("points") or []) if has else None, st["n"],
                round(e["expected"], 1) if has else None, e["range"][0] if has else None, e["range"][1] if has else None,
                e.get("reading"), round(e["obs_fsc"], 1) if has else None, e.get("fsc_basis"),
                round(e["expected_fsc"], 1) if has else None, e["range_fsc"][0] if has else None,
                e["range_fsc"][1] if has else None, e.get("reading_fsc"), None if has else e.get("why")]
        for j, v in enumerate(vals, 1):
            we_.cell(row=i, column=j, value=v)

    wt2 = wb.create_sheet("Cycle and left turns")
    header(wt2, ["What", f"Distance from A ({du})", "Detail"])
    r_ = 2
    for x_ in S.get("turns") or []:
        for j, v in enumerate(["The route's left turn", float(x_["words"].split()[0]),
                               f"{x_['deg']}°" + (f"; {x_['cycle']} {x_['cycle_m']} m away" if x_.get("cycle") else "")], 1):
            wt2.cell(row=r_, column=j, value=v)
        r_ += 1
    for x_ in (S.get("cycle") or {}).get("meets") or []:
        for j, v in enumerate(["A cycle route meets the route", float(x_["words"].split()[0]), x_.get("name")], 1):
            wt2.cell(row=r_, column=j, value=v)
        r_ += 1

    wp = wb.create_sheet("Places")
    pt = ["No", "Where (along the route from A)", "Fatal", "Serious", "Slight", "Vulnerable road users hurt",
          "Goods vehicle over 3.5 t", "Years", "Nearby (within 250 m)", "DfT collision references", "Stretch"]
    header(wp, pt)
    for i, L in enumerate(S["locations"], 2):
        cells = collision_location_cells(L) + [", ".join(L["ids"]), L.get("stretch")]
        for j, v in enumerate(cells, 1):
            wp.cell(row=i, column=j, value=int(v) if j in (1, 3, 4, 5) else v)
    wp.freeze_panes = "A2"

    wc = wb.create_sheet("Collisions")
    key = cl.route_key(S["route_id"])
    ct = ["DfT collision reference", "Year", "Month", "Severity", "Road", "Second road", "Junction", "Road type",
          "Speed limit (mph)", "Light", "Vulnerable road users hurt", "Of them killed or seriously injured",
          "Goods vehicle over 3.5 t", "Metres from this route", f"On the route ({S['on_route_m']} m)",
          "Longitude", "Latitude", "Highway authority (ONS code)", f"Distance from A ({du})", "Stretch",
          "Goods vehicle weight", "Articulated goods vehicle", "Goods vehicle turning left", "Goods vehicle on a work journey",
          "A vehicle turning or waiting to turn left", "Urban or rural (DfT)"]
    header(wc, ct)
    to_du = 1609.344 if du == "mi" else 1000.0
    rows = sorted((r for r in S["records"] if key in r["routes"]), key=lambda r: (r["routes"][key], r["collision_id"]))
    for i, r in enumerate(rows, 2):
        vals = [r["collision_id"], r["year"], r["month"], cl.SEVERITY[r["severity"]], r["road"], r["road2"], r["junction"],
                r["road_type"], r["speed_limit"], r["light"], ", ".join(cl.VRU_LABEL[k] for k in r["vru"]),
                ", ".join(cl.VRU_LABEL[k] for k in r["vru_ksi"]), "yes" if r["goods"] else "",
                round(r["routes"][key]), "yes" if r["routes"][key] <= S["on_route_m"] else "",
                r["lon"], r["lat"], r["authority"],
                (round(r["along_m"] / to_du, 2) if r.get("along_m") is not None else None), r.get("stretch")]
        d_ = r.get("detail") or {}
        known = "goods_types" in d_
        vals += [", ".join(cl.GOODS_WORDS[g] for g in d_.get("goods_types") or []) if known else None,
                 ("yes" if d_.get("goods_artic") else "") if known else None, ("yes" if d_.get("goods_left") else "") if known else None,
                 ("yes" if d_.get("goods_work") else "") if known else None, ("yes" if d_.get("left_turn") else "") if known else None,
                 {1: "urban", 2: "rural"}.get(d_.get("urban"))]
        for j, v in enumerate(vals, 1):
            wc.cell(row=i, column=j, value=v)
    wc.freeze_panes = "A2"

    wa = wb.create_sheet("About")
    for i, t in enumerate([S["caveat"], S["not_a_verdict"], S["credit"],
                           f"Source: {cl.SOURCE['name']}, {cl.SOURCE['url']}", f"Issued {S['issued']}."], 1):
        wa.cell(row=i, column=1, value=t)
    wa.column_dimensions["A"].width = 120
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
