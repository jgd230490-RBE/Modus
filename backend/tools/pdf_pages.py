"""
pdf_pages.py — every page of the downloadable PDFs as a picture, so a change to them is LOOKED AT.  10 Nov 2026.

WHY
---
The harnesses read a PDF's text and figures. A page can pass all of them and still be wrong to the eye: a
title printed over the date beside it, a table that pushes its chart to the next page, a last page with
three lines on it. This tool makes the pages you can look at, and the checks a ruler could do.

WHAT IT DOES
------------
Boots the REAL app (FastAPI's TestClient, a scratch SQLite database, no key of any kind), imports a tenant
package (the shipped demo unless --package), signs in as a planner, downloads each document through its own
endpoint, and writes under --out:

    <doc>.pdf                 the document as a person would download it
    <doc>/page-01.png …       every page (--dpi, default 110)
    <doc>-sheet.png           all its pages on one sheet (the first thing to open)
    report.txt                the checks below, page by page

The documents (--only picks some): clp-pack, bulletin, leaflet, route-analysis, clp-document.

clp-document is the outline CLP, a WORD file (/api/clp/document.docx). It is saved as clp-document.docx and turned
into a PDF to be pictured: by LibreOffice (`soffice`) where that is installed, else by Microsoft Word itself
(PowerShell COM, Windows), else it is reported as NOT PICTURED and the others still run. The report says which one laid
the pages out. --locations picks its sites (default: the two sites with the most approved loads in --month).

THE CHECKS (pure functions, asserted in backend/tests/test_pdf_pages.py)
-----------------------------------------------------------------------------
    OVERPRINT   two pieces of text drawn over each other (their boxes share more than 2 pt each way)
    EDGE        text nearer than 6.4 mm (¼ inch) to the paper's edge: a common office laser will not print it.
                (The DESIGN margin is wider, 10 mm, and is a rule in the skill, not a check here.)
    MIXED       portrait and landscape pages in one file
    SCALE       more than 6 different type sizes on one page (sizes rounded to 0.5 pt)
    WORDY       more than 350 words on one page (a word = a run of text with a letter in it; figures do not count).
                The report line also gives the words on every page, so a change can be seen to have cut them.
    SMALL       text under 6.5 pt, counted (7 pt is the floor in .claude/skills/pdf-design)
    THIN        a page under 35 % filled that is not the only page (an orphan: the content ran on by a few lines)
A check that finds something is a QUESTION for whoever is looking, not a failure: the exit code is 0
unless a document could not be made (--strict: 1 when OVERPRINT or EDGE finds anything).

WHAT THIS DOES NOT SHOW (say so in the delivery note)
-----------------------------------------------------
  * NO BASEMAP. Mapbox is never called (the same stub as backend/tests/portable.offline), so every map is
    the schematic fallback. --maps lets Mapbox be called where MAPBOX_TOKEN is set and it can be reached.
  * STAND-IN ROUTES. The shipped demo package carries no routed geometry (HERE makes it on the server).
    Without it the bulletin is its empty state, so this tool adds a STAND-IN line per route and lorry: gate
    to gate with one bend, 1.3 × the straight distance, 45 km/h. Distances, times, carbon and costs on
    these pages are therefore NOT the demo's real figures; the layout is what is being looked at.
    --package <a tenant export from the live demo> carries the real geometry and adds none.
  * The council tables stay empty with stand-in routes (the distance by council is built from the
    stored road sections, which only a real bake writes).
  * THE CLP DOCUMENT IS PICTURED BY WHICHEVER PROGRAM LAID IT OUT (the report says which). LibreOffice is not Word:
    line breaks, page breaks and table widths can differ from what a planner sees in Word, so where only LibreOffice
    was here open the .docx in Word before saying a page break or a column width is right. Where Word itself made
    the PDF the pictures are Word's own; Word on a Mac, Word for the web and a printed page can still differ.
  * One month and one set of routes. A layout that breaks at 40 rows is only found with --month / --routes
    pointed at the busy case.

RUN (a Python with backend/requirements.txt and httpx: the same one http_smoke.py uses)
----------------------------------------------------------------------------------------
    python backend/tools/pdf_pages.py --out pdf-pages
    python backend/tools/pdf_pages.py --out pdf-pages --only clp-pack --month 14
    python backend/tools/pdf_pages.py --out pdf-pages --package modus-tenant-demo.json
"""
import argparse
import io
import json
import math
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
ROOT = os.path.dirname(BACKEND)

EDGE_MM = 6.4            # ¼ inch: the strip a common office laser printer cannot print; text inside it is flagged
SMALL_PT = 6.5           # text under this many points is counted
THIN_SHARE = 0.35        # a page filled less than this (and not the only page) is flagged
OVERLAP_PT = 2.0         # two text boxes sharing more than this each way are an overprint
WORDY = 350              # more words than this on one page is flagged (the owner, 11 Nov 2026: "far too wordy"); a question, as all flags
MAX_SIZES = 6            # more distinct type sizes than this on one page is flagged (a page reads as one voice at 4–5)
STANDIN_FACTOR = 1.3     # stand-in road distance = straight distance × this
STANDIN_KPH = 45.0       # stand-in speed (the product's own fallback cycle speed)
DOCS = ("clp-pack", "bulletin", "leaflet", "route-analysis", "clp-document")
WORD_DOCS = ("clp-document",)      # downloaded as .docx; pictured through LibreOffice or Word (see word_to_pdf)


# ---------------------------------------------------------------------------------------------- pure
def haversine_km(lat1, lon1, lat2, lon2):
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def standin_line(o, d, bend=0.18):
    """[[lon, lat], …] from o to d (each (lat, lon)) with ONE bend to the left of travel, so a route and its return
    do not draw on top of each other. Five points; the ends are exactly o and d."""
    (la1, lo1), (la2, lo2) = o, d
    dx, dy = lo2 - lo1, la2 - la1
    pts = []
    for t in (0.0, 0.25, 0.5, 0.75, 1.0):
        k = bend * math.sin(math.pi * t)
        pts.append([round(lo1 + dx * t - dy * k, 6), round(la1 + dy * t + dx * k, 6)])
    return pts


def standin_rows(package):
    """One stand-in geometry row per (route, lorry, leg) the package's APPROVED forecasts use, when the package has
    no route_geometry of its own. [] when it has, or when it has no routes. Rows are dicts in route_geometry's columns."""
    t = package.get("tables", {})
    if t.get("route_geometry"):
        return []
    loc = {l["id"]: l for l in t.get("locations", [])}
    gate = {g["id"]: g for g in t.get("location_gates", [])}
    route = {r["id"]: r for r in t.get("routes", [])}

    def point(route_row, end):
        g = gate.get(route_row.get(end + "_gate_id") or "")
        l = loc.get(route_row.get(end + "_id") or "")
        for src in (g, l):
            if src and src.get("lat") is not None and src.get("lon") is not None:
                return float(src["lat"]), float(src["lon"])
        return None

    pairs = sorted({(f["route_id"], f["vehicle_type"]) for f in t.get("forecasts", [])
                    if f.get("status") == "Approved" and f.get("route_id") in route and f.get("vehicle_type")})
    out = []
    for rid, veh in pairs:
        o, d = point(route[rid], "origin"), point(route[rid], "dest")
        if not o or not d:
            continue
        km = round(max(0.1, haversine_km(o[0], o[1], d[0], d[1]) * STANDIN_FACTOR), 2)
        hr = round(km / STANDIN_KPH, 3)
        for leg, a, b in (("loaded", o, d), ("return", d, o)):
            out.append({"route_id": rid, "vehicle_profile": veh, "leg": leg, "alt_index": 0,
                        "geometry": json.dumps(standin_line(a, b)), "distance_km": km, "duration_hr": hr})
    return out


def overprints(boxes, tol=OVERLAP_PT):
    """Pairs of text boxes drawn over each other. boxes = [(left, bottom, right, top, text)], PDF points.
    Two boxes overprint when they share more than `tol` points BOTH across and up. A box inside itself (the
    same rectangle twice, how some bold is faked) is not reported."""
    hits = []
    bs = sorted(boxes, key=lambda b: (b[0], b[1]))
    for i, a in enumerate(bs):
        for b in bs[i + 1:]:
            if b[0] >= a[2] - tol:
                break
            across = min(a[2], b[2]) - max(a[0], b[0])
            up = min(a[3], b[3]) - max(a[1], b[1])
            same = all(abs(a[k] - b[k]) < 0.5 for k in range(4))
            if across > tol and up > tol and not same:
                hits.append((a, b))
    return hits


def near_edge(boxes, page_w, page_h, mm=EDGE_MM):
    """The text boxes that reach nearer than `mm` to any edge of the paper."""
    m = mm * 72 / 25.4
    return [b for b in boxes if b[0] < m or b[1] < m or b[2] > page_w - m or b[3] > page_h - m]


def filled_share(rows_with_ink, height):
    """How far down the page the ink goes, 0..1: the last row with anything on it ÷ the page's height, with the
    bottom 9 % (the footer) left out so a page number alone does not make a page look full."""
    body = [r for r in rows_with_ink if r < height * 0.91]
    return 0.0 if not body else round((max(body) + 1) / (height * 0.91), 3)


def body_size(pages):
    """The type size most of the file's characters are set in (rounded to 0.5 pt), or None for a file with no text."""
    tot = {}
    for p in pages:
        for k, v in (p.get("sizes") or {}).items():
            tot[k] = tot.get(k, 0) + v
    return max(sorted(tot), key=lambda k: tot[k]) if tot else None


def count_words(text):
    """Words on a page: runs of non-space text with at least one letter in them. "1,386" and "78 %" are not words;
    "CO₂e", "m³" and "R011" are."""
    return sum(1 for w in (text or "").split() if any(ch.isalpha() for ch in w))


def thin_pages(shares, floor=THIN_SHARE):
    """1-based page numbers filled less than `floor`. A one-page document is never thin."""
    return [] if len(shares) < 2 else [i + 1 for i, s in enumerate(shares) if s < floor]


# ------------------------------------------------------------------------------------- reading a PDF
def read_pdf(pdf_bytes, dpi=110):
    """[{w, h, boxes, small, sizes, words, share, image}] a page: text boxes in points, the count of characters under
    SMALL_PT, {type size rounded to 0.5 pt: characters}, the filled share, and the page as a PIL image."""
    import ctypes
    import pypdfium2 as pdfium
    import pypdfium2.raw as raw
    pdf = pdfium.PdfDocument(pdf_bytes)
    pages = []
    for page in pdf:
        w, h = page.get_size()
        tp = page.get_textpage()
        boxes = []
        for i in range(tp.count_rects()):
            l, b, r, t = tp.get_rect(i)
            txt = (tp.get_text_bounded(l, b, r, t) or "").strip()
            if txt:
                boxes.append((l, b, r, t, txt))
        small = 0
        sizes = {}
        for i in range(tp.count_chars()):
            ch = raw.FPDFText_GetUnicode(tp, i)
            if ch in (32, 10, 13, 0xFFFE, 0):
                continue
            # the size the glyph is DRAWN at: the box's height is the honest one when a font is scaled by the matrix
            size = raw.FPDFText_GetFontSize(tp, i)
            if size > 0:
                sizes[round(size * 2) / 2] = sizes.get(round(size * 2) / 2, 0) + 1
            if 0 < size < SMALL_PT:
                small += 1
        img = page.render(scale=dpi / 72).to_pil().convert("RGB")
        g = img.convert("L")
        gw, gh = g.size
        px = g.load()
        ink = [y for y in range(gh) if any(px[x, y] < 200 for x in range(0, gw, 3))]
        pages.append({"w": w, "h": h, "boxes": boxes, "small": small, "sizes": sizes, "words": count_words(tp.get_text_range()), "share": filled_share(ink, gh), "image": img})
    return pages


def check(pages):
    """The checks over read_pdf()'s pages → [(page_no, kind, words)]."""
    out = []
    for n, p in enumerate(pages, 1):
        for a, b in overprints(p["boxes"]):
            out.append((n, "OVERPRINT", f"“{a[4][:40]}” and “{b[4][:40]}”"))
        for b in near_edge(p["boxes"], p["w"], p["h"]):
            out.append((n, "EDGE", f"“{b[4][:50]}”"))
        if p["small"]:
            out.append((n, "SMALL", f"{p['small']} characters under {SMALL_PT} pt"))
        if p.get("words", 0) > WORDY:
            out.append((n, "WORDY", f"{p['words']} words"))
        if len(p.get("sizes") or {}) > MAX_SIZES:
            out.append((n, "SCALE", f"{len(p['sizes'])} type sizes: " + " ".join(f"{k:g}" for k in sorted(p["sizes"]))))
    for n in thin_pages([p["share"] for p in pages]):
        out.append((n, "THIN", f"{round(pages[n - 1]['share'] * 100)} % filled"))
    if mixed_sizes(pages):
        turned = [n for n, p in enumerate(pages, 1) if (p["w"] > p["h"]) != (pages[0]["w"] > pages[0]["h"])]
        out.append((turned[0] if turned else 1, "MIXED", f"{len(turned)} page(s) the other way up from page 1"))
    return sorted(out)


def contact_sheet(images, gap=14):
    from PIL import Image
    # a file can mix portrait and landscape pages (the route analysis does): every cell is the largest page's size
    w, h = max(im.size[0] for im in images), max(im.size[1] for im in images)
    cols = 3 if images[0].size[0] < images[0].size[1] else 2
    rows = -(-len(images) // cols)
    sheet = Image.new("RGB", (cols * (w + gap) + gap, rows * (h + gap) + gap), (110, 110, 110))
    for i, im in enumerate(images):
        sheet.paste(im, (gap + (i % cols) * (w + gap), gap + (i // cols) * (h + gap)))
    return sheet


def mixed_sizes(pages):
    """True when a file's pages are not all one size and way up (a reader on a screen has to turn their head)."""
    return len({(round(p["w"]), round(p["h"])) for p in pages}) > 1


def soffice_path():
    import shutil
    return shutil.which("soffice") or shutil.which("libreoffice")


def powershell_path():
    import shutil
    return shutil.which("powershell") or shutil.which("pwsh")


def word_installed():
    """True when Microsoft Word can be driven here: Windows, PowerShell, and Word registered for COM."""
    if not sys.platform.startswith("win") or not powershell_path():
        return False
    try:
        import winreg
        winreg.CloseKey(winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, r"Word.Application\CLSID"))
        return True
    except OSError:
        return False


def pick_engine(has_soffice, has_word):
    """Which program lays the Word file out as a PDF: LibreOffice first, else Word, else None (NOT PICTURED)."""
    if has_soffice:
        return "libreoffice"
    if has_word:
        return "word"
    return None


ENGINE_NAMES = {"libreoffice": "LIBREOFFICE", "word": "WORD"}
LAYOUT_NOTE = {
    "libreoffice": "pictured as LIBREOFFICE lays the Word file out, not as Word does: check page breaks and column widths in Word.",
    "word": "pictured as WORD lays the file out (Word's own PDF, fields and the contents page updated first); "
            "Word on a Mac, Word for the web and a printed page can still differ.",
}

# The PowerShell that makes Word write the PDF. Opened read-only; fields and every contents table updated first so the
# page numbers in the contents are real; 17 is wdExportFormatPDF; a Word this script did not start is never quit.
WORD_SCRIPT = r"""param([string]$Src, [string]$Out)
$ErrorActionPreference = 'Stop'
$started = $false
$word = $null
try {
  try { $word = [Runtime.InteropServices.Marshal]::GetActiveObject('Word.Application') } catch { $word = $null }
  if ($null -eq $word) { $word = New-Object -ComObject Word.Application; $started = $true; $word.Visible = $false }
  $word.DisplayAlerts = 0
  $doc = $word.Documents.Open($Src, $false, $true)
  try {
    $doc.Fields.Update() | Out-Null
    foreach ($toc in $doc.TablesOfContents) { $toc.Update() }
    $doc.ExportAsFixedFormat($Out, 17)
  } finally { $doc.Close($false) }
} finally {
  if ($started -and $null -ne $word) { $word.Quit($false) }
}
"""


def _soffice_pdf(exe, docx_bytes, tmp, timeout):
    import subprocess
    src = os.path.join(tmp, "document.docx")
    open(src, "wb").write(docx_bytes)
    r = subprocess.run([exe, "-env:UserInstallation=file://" + os.path.join(tmp, "profile"), "--headless",
                        "--convert-to", "pdf", "--outdir", tmp, src], capture_output=True, timeout=timeout)
    out = os.path.join(tmp, "document.pdf")
    if not os.path.exists(out):
        raise RuntimeError("LibreOffice made no PDF: " + (r.stderr or r.stdout or b"").decode("utf-8", "replace")[:200])
    return open(out, "rb").read()


def _word_pdf(docx_bytes, tmp, timeout):
    import subprocess
    src = os.path.join(tmp, "document.docx")
    out = os.path.join(tmp, "document.pdf")
    script = os.path.join(tmp, "word_to_pdf.ps1")
    open(src, "wb").write(docx_bytes)
    open(script, "w", encoding="utf-8-sig").write(WORD_SCRIPT)
    r = subprocess.run([powershell_path(), "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script,
                        "-Src", src, "-Out", out], capture_output=True, timeout=timeout)
    if not os.path.exists(out):
        raise RuntimeError("Word made no PDF: " + (r.stderr or r.stdout or b"").decode("utf-8", "replace")[:200])
    return open(out, "rb").read()


def word_to_pdf(docx_bytes, timeout=240):
    """The .docx as a PDF: (pdf bytes, "libreoffice" | "word"), or (None, None) when neither program is here.
    Raises RuntimeError in words when one is installed and the conversion fails. Its own folder for each run, so two
    runs never share a LibreOffice profile lock."""
    engine = pick_engine(bool(soffice_path()), word_installed())
    if engine is None:
        return None, None
    tmp = tempfile.mkdtemp(prefix="wayscope_docx_")
    if engine == "libreoffice":
        return _soffice_pdf(soffice_path(), docx_bytes, tmp, timeout), engine
    return _word_pdf(docx_bytes, tmp, timeout), engine


def busiest_sites(package, month, n=2):
    """The n locations with the most approved quantity on routes that END or START there in `month` (ties by id)."""
    t = package.get("tables", {})
    route = {r["id"]: r for r in t.get("routes", [])}
    tot = {}
    for f in t.get("forecasts", []):
        r = route.get(f.get("route_id"))
        if r and f.get("status") == "Approved" and f.get("month_index") == month:
            for end in ("origin_id", "dest_id"):
                if r.get(end):
                    tot[r[end]] = tot.get(r[end], 0.0) + float(f.get("quantity") or 0)
    return [k for k, _ in sorted(tot.items(), key=lambda kv: (-kv[1], kv[0]))[:n]]


# ------------------------------------------------------------------------------------ making the PDFs
def fetch_documents(package, only, month, routes, maps, locations=""):
    """{doc: pdf bytes or an error in words} through the real endpoints. Needs FastAPI and httpx."""
    from fastapi.testclient import TestClient
    tmp = tempfile.mkdtemp(prefix="wayscope_pdf_pages_")
    drop = ["DATABASE_URL", "TENANT_ID", "ALLOW_DEMO_CODES", "HERE_API_KEY", "MAP_GATE", "GOOGLE_MAPS_API_KEY",
            "GOOGLE_STREETVIEW_KEY", "SMTP_USER", "SMTP_PASSWORD"] + ([] if maps else ["MAPBOX_TOKEN", "MAPBOX_PUBLIC_TOKEN"])
    for v in drop:
        os.environ.pop(v, None)
    os.environ.update({"ADMIN_TOKEN": "pdf-pages-admin", "PLANNER_CODE": "pdf-pages-planner", "ADMIN_CODE": "pdf-pages-adm",
                       "IPT1_CODE": "pdf-pages-team", "MAP_PASSWORD": "pdf-pages-map",
                       "GATE_SECRET": "pdf-pages-gate-secret-not-a-secret", "WAYSCOPE_WARM_CACHE": "0"})
    sys.path.insert(0, BACKEND)
    sys.path.insert(0, os.path.join(BACKEND, "tests"))
    import db
    db._SQLITE_PATH = os.path.join(tmp, "pages.db")
    import main
    import export
    import portable
    if package.get("_shipped_demo"):
        portable.pin_today(portable.DEMO_AS_OF)          # the demo's own "today", as http_smoke.py pins it
    if not maps:
        portable.offline(export)
    got = {}
    with TestClient(main.app, base_url="https://testserver") as c:
        body = {k: v for k, v in package.items() if not k.startswith("_")}
        r = c.post("/api/admin/tenant/import", params={"token": "pdf-pages-admin"}, json=body)
        if r.status_code != 200:
            raise SystemExit(f"the package did not import: {r.status_code} {r.text[:300]}")
        rows = standin_rows(package)
        for g in rows:
            db.execute("INSERT INTO route_geometry (tenant_id, route_id, vehicle_profile, leg, alt_index, geometry, "
                       "distance_km, duration_hr) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                       ("default", g["route_id"], g["vehicle_profile"], g["leg"], g["alt_index"], g["geometry"],
                        g["distance_km"], g["duration_hr"]))
        head = {"X-Access-Code": "pdf-pages-planner"}
        c.post("/api/auth", json={"code": "pdf-pages-planner"})
        urls = {"clp-pack": f"/api/clp/pack.pdf?month={month}", "bulletin": f"/api/bulletin/month.pdf?month={month}",
                "leaflet": f"/api/bulletin/leaflet.pdf?month={month}", "route-analysis": f"/api/routes/analysis.pdf?routes={routes}",
                "clp-document": f"/api/clp/document.docx?locations={locations}"}
        for doc in only:
            r = c.get(urls[doc], headers=head)
            magic = b"PK\x03\x04" if doc in WORD_DOCS else b"%PDF"
            got[doc] = r.content if r.status_code == 200 and r.content[:4] == magic else f"{r.status_code} {r.text[:200]}"
    return got, len(rows)


def busiest_routes(package, month, n=2):
    """The n routes with the most approved quantity in `month` (ties by id), so the route analysis has figures in it."""
    tot = {}
    for f in package.get("tables", {}).get("forecasts", []):
        if f.get("status") == "Approved" and f.get("month_index") == month and f.get("route_id"):
            tot[f["route_id"]] = tot.get(f["route_id"], 0.0) + float(f.get("quantity") or 0)
    return [r for r, _ in sorted(tot.items(), key=lambda kv: (-kv[1], kv[0]))[:n]]


def main_cli(argv=None):
    ap = argparse.ArgumentParser(description="Every page of the downloadable PDFs as a picture, with the ruler checks.")
    ap.add_argument("--out", default="pdf-pages")
    ap.add_argument("--package", default=None, help="a tenant package (default: demo/uk-corridor.package.json)")
    ap.add_argument("--month", type=int, default=11, help="month index (default 11 = Nov 2026, the demo's as-of month)")
    ap.add_argument("--routes", default=None, help="route ids for the route analysis, comma-separated (default: the month's two busiest)")
    ap.add_argument("--locations", default=None, help="location ids for the CLP document, comma-separated (default: the month's two busiest sites)")
    ap.add_argument("--only", default=",".join(DOCS))
    ap.add_argument("--dpi", type=int, default=110)
    ap.add_argument("--maps", action="store_true", help="let Mapbox be called (needs MAPBOX_TOKEN and a route to it)")
    ap.add_argument("--strict", action="store_true", help="exit 1 when OVERPRINT or EDGE finds anything")
    a = ap.parse_args(argv)
    only = [d.strip() for d in a.only.split(",") if d.strip()]
    bad = [d for d in only if d not in DOCS]
    if bad:
        print(f"unknown document {bad}; the documents are {', '.join(DOCS)}")
        return 2
    try:
        import fastapi  # noqa: F401
        import httpx  # noqa: F401
    except Exception:
        print("pdf_pages.py needs the app's own Python: pip install -r backend/requirements.txt httpx (the http_smoke.py one)")
        return 3
    path = a.package or os.path.join(ROOT, "demo", "uk-corridor.package.json")
    package = json.load(open(path, encoding="utf-8"))
    package["_shipped_demo"] = a.package is None
    routes = a.routes or ",".join(busiest_routes(package, a.month)) or "R001"
    locations = a.locations or ",".join(busiest_sites(package, a.month))
    got, standins = fetch_documents(package, only, a.month, routes, a.maps, locations)
    os.makedirs(a.out, exist_ok=True)
    lines = [f"pdf_pages.py · package {os.path.basename(path)} · month {a.month} · routes {routes} · sites {locations}",
             f"maps: {'Mapbox allowed' if a.maps else 'NO BASEMAP (schematic fallback)'} · "
             + (f"STAND-IN ROUTES: {standins} lines added, figures are not the demo's real ones" if standins
                else "routes: the package's own geometry"), ""]
    failed = strict_hits = 0
    engines = set()
    for doc in only:
        v = got.get(doc)
        if not isinstance(v, (bytes, bytearray)):
            failed += 1
            lines.append(f"{doc}: NOT MADE — {v}")
            continue
        if doc in WORD_DOCS:
            open(os.path.join(a.out, doc + ".docx"), "wb").write(v)
            try:
                v, engine = word_to_pdf(v)
            except Exception as e:  # noqa: BLE001
                failed += 1
                lines.append(f"{doc}: the .docx was made; NOT PICTURED — {e}")
                continue
            if v is None:
                lines.append(f"{doc}: the .docx was made; NOT PICTURED — neither LibreOffice (soffice) nor Microsoft Word is installed here")
                continue
            engines.add(engine)
        open(os.path.join(a.out, doc + ".pdf"), "wb").write(v)
        pages = read_pdf(v, a.dpi)
        os.makedirs(os.path.join(a.out, doc), exist_ok=True)
        for n, p in enumerate(pages, 1):
            p["image"].save(os.path.join(a.out, doc, f"page-{n:02d}.png"))
        contact_sheet([p["image"] for p in pages]).save(os.path.join(a.out, doc + "-sheet.png"))
        found = check(pages)
        strict_hits += sum(1 for f in found if f[1] in ("OVERPRINT", "EDGE"))
        lines.append(f"{doc}: {len(pages)} page(s), most text at {body_size(pages):g} pt, filled "
                     + " ".join(f"{round(p['share'] * 100)}%" for p in pages)
                     + f", words {sum(p['words'] for p in pages)} (" + " ".join(str(p["words"]) for p in pages) + ")"
                     + (f" — {len(found)} to look at" if found else " — nothing flagged"))
        lines += [f"    page {n}  {kind:<9} {words}" for n, kind, words in found]
    for engine in sorted(engines):
        lines += ["", f"NOTE on clp-document (sites {locations}): " + LAYOUT_NOTE[engine]]
    lines += ["", "A flag is a question for whoever is looking, not a failure. Open each <doc>-sheet.png, then the pages."]
    report = "\n".join(lines)
    open(os.path.join(a.out, "report.txt"), "w", encoding="utf-8").write(report + "\n")
    print(report)
    return 1 if failed or (a.strict and strict_hits) else 0


if __name__ == "__main__":
    sys.exit(main_cli())
