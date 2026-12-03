"""
The page-picture tool and the PDF design skill, 10 Nov 2026, updated 29 Nov (the CLP Word document, the word count) — backend/tools/pdf_pages.py, .claude/skills/pdf-design/.

WHAT IS ASSERTED
----------------
  1. standin_rows(): no stand-in when the package carries its own geometry; one loaded and one return line per
     (route, lorry) an APPROVED forecast uses; the gate's coordinates before the location's; ends exact; the return is the
     loaded line's ends swapped; 1.3 × the straight distance at 45 km/h; a route with no coordinates is left out.
  2. The ruler checks as pure functions: overprints (found; side by side is not one; the same box twice is not one),
     near_edge (¼ inch), filled_share / thin_pages (a one-page file is never thin), body_size, mixed_sizes.
  3. The same checks on PDFs drawn here with reportlab: a title over a date is an OVERPRINT, a clean page flags nothing,
     5 pt text is SMALL, a near-empty second page is THIN, a landscape page in a portrait file is MIXED, eight type
     sizes on a page is SCALE, text 3 mm from the edge is EDGE.
  4. contact_sheet(): one cell per page, each the largest page's size.
  5. Source level: the tool calls no external service unless asked (HERE's key always dropped, Mapbox's unless --maps,
     the offline stub), an unknown document is refused, and the tool's header says what it does not show.
  6. The skill: SKILL.md has a name and a description, is under 500 lines, names the tool by a path that exists, and
     every file it points to is there; the house look is marked as not chosen yet (no invented art direction).

WHAT THIS DOES NOT PROVE
------------------------
  * The real documents are never made here (no FastAPI): backend/tests/smoke_pdf_pages.py does that in the smoke Python.
  * Nothing here judges whether a page LOOKS right. That is what the pictures are for.

Run:  python backend/tests/test_pdf_pages.py
"""
import io
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
ROOT = os.path.dirname(BACKEND)
sys.path.insert(0, os.path.join(BACKEND, "tools"))

import pdf_pages as P  # noqa: E402

PASS = FAIL = 0


def ok(label, cond, extra=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print("  ok   ", label)
    else:
        FAIL += 1
        print("  FAIL ", label, extra)


def read(rel):
    return open(os.path.join(ROOT, rel), encoding="utf-8").read()


# ------------------------------------------------------------------------------------------------ 1
PKG = {"tables": {
    "locations": [{"id": "L1", "lat": 52.50, "lon": -1.20}, {"id": "L2", "lat": 52.60, "lon": -1.00},
                  {"id": "L3", "lat": None, "lon": None}],
    "location_gates": [{"id": "G1", "location_id": "L1", "lat": 52.51, "lon": -1.21}],
    "routes": [{"id": "R1", "origin_id": "L1", "dest_id": "L2", "origin_gate_id": "G1", "dest_gate_id": None},
               {"id": "R2", "origin_id": "L2", "dest_id": "L3", "origin_gate_id": None, "dest_gate_id": None}],
    "forecasts": [
        {"route_id": "R1", "vehicle_type": "Artic Tipper (44t)", "status": "Approved", "month_index": 11, "quantity": 100},
        {"route_id": "R1", "vehicle_type": "Artic Tipper (44t)", "status": "Approved", "month_index": 12, "quantity": 50},
        {"route_id": "R1", "vehicle_type": "Artic Flatbed (44t)", "status": "Pending", "month_index": 11, "quantity": 9},
        {"route_id": "R2", "vehicle_type": "Artic Tipper (44t)", "status": "Approved", "month_index": 11, "quantity": 400},
        {"route_id": "R9", "vehicle_type": "Artic Tipper (44t)", "status": "Approved", "month_index": 11, "quantity": 1}],
    "route_geometry": []}}
rows = P.standin_rows(PKG)
ok("1. one loaded and one return line for the one (route, lorry) an approved forecast uses, and nothing else",
   [(r["route_id"], r["vehicle_profile"], r["leg"]) for r in rows]
   == [("R1", "Artic Tipper (44t)", "loaded"), ("R1", "Artic Tipper (44t)", "return")], str(rows)[:200])
ok("1. a pending line's lorry gets no stand-in", not any(r["vehicle_profile"] == "Artic Flatbed (44t)" for r in rows))
ok("1. a route whose destination has no coordinates is left out, and so is a forecast on a route that is not there",
   not any(r["route_id"] in ("R2", "R9") for r in rows))
g_out, g_back = json.loads(rows[0]["geometry"]), json.loads(rows[1]["geometry"])
ok("1. the loaded line starts at the GATE (not the location) and ends at the destination, as [lon, lat]",
   g_out[0] == [-1.21, 52.51] and g_out[-1] == [-1.0, 52.6], str(g_out))
ok("1. the return line is the same two ends swapped, and bends the other side (the two do not draw on each other)",
   g_back[0] == g_out[-1] and g_back[-1] == g_out[0] and g_back[2] != g_out[2])
straight = P.haversine_km(52.51, -1.21, 52.6, -1.0)
ok("1. distance = 1.3 × the straight line, time = distance at 45 km/h, both legs alike",
   abs(rows[0]["distance_km"] - round(straight * 1.3, 2)) < 0.011 and abs(rows[0]["duration_hr"] - rows[0]["distance_km"] / 45) < 0.001
   and rows[0]["distance_km"] == rows[1]["distance_km"], str(rows[0]))
with_geom = {"tables": dict(PKG["tables"], route_geometry=[{"route_id": "R1"}])}
ok("1. 🔴 a package that carries its own geometry gets NO stand-in", P.standin_rows(with_geom) == [])
ok("1. an empty package gets none", P.standin_rows({"tables": {}}) == [] and P.standin_rows({}) == [])
ok("1. busiest_routes: the month's approved quantity, most first, ties by id, other months and statuses left out",
   P.busiest_routes(PKG, 11) == ["R2", "R1"] and P.busiest_routes(PKG, 12) == ["R1"] and P.busiest_routes(PKG, 3) == [])
ok("1. haversine: a degree of latitude is 111.2 km", abs(P.haversine_km(52, 0, 53, 0) - 111.19) < 0.05)

# ------------------------------------------------------------------------------------------------ 2
A = (40, 796, 486, 809, "the title")
B = (465, 799, 555, 805, "the date")
C = (500, 700, 555, 710, "elsewhere")
ok("2. overprints: a title running into the date beside it is found, once", len(P.overprints([A, B, C])) == 1
   and {P.overprints([A, B, C])[0][0][4], P.overprints([A, B, C])[0][1][4]} == {"the title", "the date"})
ok("2. two boxes side by side on a line (touching, 1 pt shared) are not an overprint",
   P.overprints([(40, 100, 200, 110, "a"), (199, 100, 300, 110, "b")]) == [])
ok("2. two lines of a paragraph (1.5 pt shared up) are not an overprint",
   P.overprints([(40, 100, 300, 110, "a"), (40, 108.5, 300, 118.5, "b")]) == [])
ok("2. the same box twice (how some bold is faked) is not an overprint",
   P.overprints([(40, 100, 200, 110, "a"), (40.2, 100.1, 200.1, 110, "a")]) == [])
W, H = 595.28, 841.89
quarter = 6.4 * 72 / 25.4
ok("2. near_edge: inside ¼ inch of any of the four edges, and not just outside it",
   len(P.near_edge([(quarter - 1, 400, 100, 410, "l"), (300, quarter - 1, 400, 30, "b"), (500, 400, W - quarter + 1, 410, "r"),
                    (300, 800, 400, H - quarter + 1, "t")], W, H)) == 4
   and P.near_edge([(quarter + 1, quarter + 1, W - quarter - 1, H - quarter - 1, "in")], W, H) == [])
ok("2. filled_share: how far down the ink goes, the footer's 9 % left out", P.filled_share([0, 10, 455], 1000) == 0.501
   and P.filled_share([0, 10, 455, 960], 1000) == 0.501 and P.filled_share([], 1000) == 0.0 and P.filled_share([909], 1000) == 1.0)
ok("2. thin_pages: under 35 %, 1-based; a one-page file is never thin",
   P.thin_pages([1.0, 0.34, 0.35, 0.1]) == [2, 4] and P.thin_pages([0.1]) == [] and P.thin_pages([]) == [])
ok("2. body_size: the size most characters are set in; None without text",
   P.body_size([{"sizes": {7.0: 100, 9.0: 20}}, {"sizes": {9.0: 90}}]) == 9.0 and P.body_size([{"sizes": {}}]) is None)
ok("2. count_words: a word has a letter in it; bare figures, percentages and dashes are not words",
   P.count_words("1,386 loads · 78 % of 8 — CO₂e a tonne (R011)") == 6 and P.count_words("") == 0 and P.count_words(None) == 0
   and P.count_words("12 34.5 — 100 %") == 0)
ok("2. busiest_sites: approved quantity at BOTH ends of a route in the month, most first, ties by id",
   P.busiest_sites(PKG, 11) == ["L2", "L3", "L1"][:2] and P.busiest_sites(PKG, 11, 3) == ["L2", "L3", "L1"]
   and P.busiest_sites(PKG, 12) == ["L1", "L2"] and P.busiest_sites(PKG, 3) == [])
ok("2. mixed_sizes: portrait and landscape in one file", P.mixed_sizes([{"w": 595, "h": 842}, {"w": 842, "h": 595}])
   and not P.mixed_sizes([{"w": 595.2, "h": 841.9}, {"w": 595.3, "h": 842.1}]))

# ------------------------------------------------------------------------------------------------ 3
try:
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.pdfgen import canvas
    import pypdfium2  # noqa: F401
    HAVE = True
except Exception as e:  # noqa: BLE001
    HAVE = False
    print("  (reportlab / pypdfium2 not importable here:", e.__class__.__name__, "— section 3 and 4 need them)")
ok("3. reportlab and pypdfium2 are importable (both are in backend/requirements.txt)", HAVE)


def make(draw_pages):
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    for size, draw in draw_pages:
        c.setPageSize(size)
        draw(c)
        c.showPage()
    c.save()
    return buf.getvalue()


def kinds(pdf):
    return [(n, k) for n, k, _ in P.check(P.read_pdf(pdf, 40))]


if HAVE:
    def clean(c):
        c.setFont("Helvetica-Bold", 16); c.drawString(60, 780, "A heading that says the finding")
        c.setFont("Helvetica", 9)
        for i in range(40):
            c.drawString(60, 750 - i * 16, f"Line {i} of ordinary text, well inside the margins.")

    def collide(c):
        clean(c)
        c.setFont("Helvetica-Bold", 16); c.drawString(60, 810, "Scheme name · CLP monitoring pack · November 2026 and more")
        c.setFont("Helvetica", 8); c.drawRightString(535, 812, "Generated 26 Nov 2026")

    def small(c):
        clean(c)
        c.setFont("Helvetica", 5); c.drawString(60, 90, "Twenty characters xx")

    def nearly_empty(c):
        c.setFont("Helvetica", 9); c.drawString(60, 780, "Three lines ran on to here.")

    def edge(c):
        clean(c)
        c.setFont("Helvetica", 8); c.drawString(60, 3 * 72 / 25.4, "page 1")

    def many_sizes(c):
        for i, s in enumerate((7, 8, 9, 10, 12, 14, 18, 24)):
            c.setFont("Helvetica", s); c.drawString(60, 780 - i * 40, f"type at {s} points")
        c.setFont("Helvetica", 9)
        for i in range(25):
            c.drawString(60, 440 - i * 14, "filler so the page is not thin")

    def wide(c):
        c.setFont("Helvetica", 9)
        for i in range(30):
            c.drawString(60, 540 - i * 16, "a landscape page with enough on it")

    ok("3. a clean page flags nothing", kinds(make([(A4, clean)])) == [], str(kinds(make([(A4, clean)]))))
    k = kinds(make([(A4, collide)]))
    ok("3. ⭐ a title printed over the date beside it is an OVERPRINT on that page", (1, "OVERPRINT") in k, str(k))
    k = P.check(P.read_pdf(make([(A4, small)]), 40))
    ok("3. 5 pt text is counted as SMALL (18 characters without the spaces)", [(n, kd) for n, kd, _ in k] == [(1, "SMALL")]
       and k[0][2].startswith("18 characters"), str(k))
    k = kinds(make([(A4, clean), (A4, nearly_empty)]))
    ok("3. a second page with one line on it is THIN; the full first page is not", k == [(2, "THIN")], str(k))
    ok("3. …and the same near-empty page alone is not flagged (a one-page file)", kinds(make([(A4, nearly_empty)])) == [])
    k = kinds(make([(A4, edge)]))
    ok("3. a page number 3 mm from the bottom edge is EDGE", k == [(1, "EDGE")], str(k))
    k = P.check(P.read_pdf(make([(A4, many_sizes)]), 40))
    ok("3. eight type sizes on one page is SCALE, and the sizes are listed", [(n, kd) for n, kd, _ in k] == [(1, "SCALE")]
       and "7 8 9 10 12 14 18 24" in k[0][2], str(k))
    def wordy(c):
        c.setFont("Helvetica", 7)
        for i in range(60):
            c.drawString(60, 800 - i * 12, "seven plain words on each of these lines")

    pw = P.read_pdf(make([(A4, wordy)]), 40)
    k = P.check(pw)
    ok("3. ⭐ a page of 480 words is WORDY and the count is given; the clean page (326 words) is not",
       pw[0]["words"] == 480 and [(n, kd, w) for n, kd, w in k] == [(1, "WORDY", "480 words")]
       and P.read_pdf(make([(A4, clean)]), 40)[0]["words"] == 326, f"{pw[0]['words']} {k}")
    k = kinds(make([(A4, clean), (landscape(A4), wide)]))
    ok("3. a landscape page in a portrait file is MIXED, reported at the page that turns", (2, "MIXED") in k, str(k))
    pages = P.read_pdf(make([(A4, clean), (landscape(A4), wide)]), 40)
    ok("3. read_pdf: the page's size in points, its text boxes, its filled share and a picture",
       round(pages[0]["w"]) == 595 and round(pages[1]["w"]) == 842 and len(pages[0]["boxes"]) >= 41
       and 0.8 < pages[0]["share"] <= 1.0 and pages[0]["image"].size == (331, 468), f"{pages[0]['share']} {pages[0]['image'].size}")
    # -------------------------------------------------------------------------------------------- 4
    sheet = P.contact_sheet([p["image"] for p in pages], gap=10)
    ok("4. the contact sheet gives every page a cell the size of the largest page (mixed files are not cut off)",
       sheet.size == (3 * (468 + 10) + 10, 1 * (468 + 10) + 10), str(sheet.size))

# ------------------------------------------------------------------------------------------------ 5
src = read("backend/tools/pdf_pages.py")
ok("5. 🔴 HERE's key is always dropped; Mapbox's only stays with --maps",
   '"HERE_API_KEY"' in src.split("drop = [")[1].split("]")[0]
   and '([] if maps else ["MAPBOX_TOKEN", "MAPBOX_PUBLIC_TOKEN"])' in src)
ok("5. 🔴 without --maps the harnesses' offline stub is put on export (no Mapbox call can be made)",
   "if not maps:\n        portable.offline(export)" in src)
ok("5. the tenant comes in through the real import endpoint and the documents through their own endpoints",
   '"/api/admin/tenant/import"' in src and all(u in src for u in ("/api/clp/pack.pdf", "/api/bulletin/month.pdf",
                                                                   "/api/bulletin/leaflet.pdf", "/api/routes/analysis.pdf")))
ok("5. the header says what the pictures do not show: no basemap, stand-in routes, empty council tables",
   all(w in src for w in ("NO BASEMAP", "STAND-IN ROUTES", "NOT the demo's real figures", "council tables stay empty")))
ok("5. …and the report's second line carries the same two warnings on every run",
   "NO BASEMAP (schematic fallback)" in src and "figures are not the demo's real ones" in src)
ok("5. a finding is a question: exit 0 unless a document was not made, or --strict with an OVERPRINT or EDGE",
   "return 1 if failed or (a.strict and strict_hits) else 0" in src)
import contextlib  # noqa: E402
_out = io.StringIO()
with contextlib.redirect_stdout(_out):
    _code = P.main_cli(["--only", "clp-pack,poster"])
ok("5. an unknown document is refused in words before anything is booted (exit 2, with or without FastAPI)",
   _code == 2 and "unknown document ['poster']" in _out.getvalue() and "clp-pack, bulletin, leaflet, route-analysis" in _out.getvalue(),
   f"{_code} {_out.getvalue()[:120]}")
ok("5. without FastAPI the tool says which Python it needs and exits 3 (it never pretends to have run)",
   'return 3' in src.split("needs the app's own Python")[1][:140])
ok("5. the documents are the five named in the header; the CLP document is the one Word file",
   P.DOCS == ("clp-pack", "bulletin", "leaflet", "route-analysis", "clp-document") and P.WORD_DOCS == ("clp-document",))
ok("5. the thresholds the skill quotes", (P.EDGE_MM, P.SMALL_PT, P.THIN_SHARE, P.MAX_SIZES, P.WORDY) == (6.4, 6.5, 0.35, 6, 350))
ok("5. the CLP document comes through its own endpoint, is checked as a zip (PK) not a PDF, and is saved as .docx",
   '"/api/clp/document.docx?locations=' in src and 'b"PK\\x03\\x04" if doc in WORD_DOCS else b"%PDF"' in src
   and 'doc + ".docx"' in src)
ok("5. 🔴 with neither LibreOffice nor Word the Word file is reported NOT PICTURED and the run goes on (never a silent skip)",
   "NOT PICTURED — neither LibreOffice (soffice) nor Microsoft Word is installed here" in src and "if v is None:" in src)
ok("5. the header says which program laid the Word file out and the report's note names it",
   "PICTURED BY WHICHEVER PROGRAM LAID IT OUT" in src and "LAYOUT_NOTE[engine]" in src.split("for engine in sorted(engines):")[0] + src.split("for engine in sorted(engines):")[1][:200]
   and "LibreOffice is not Word" in src)

# ------------------------------------------------------------------------------------------------ 5b: which program lays the Word file out
ok("5b. LibreOffice first, even when Word is here too", P.pick_engine(True, True) == "libreoffice")
ok("5b. LibreOffice alone", P.pick_engine(True, False) == "libreoffice")
ok("5b. Word when LibreOffice is not installed", P.pick_engine(False, True) == "word")
ok("5b. 🔴 neither: no engine (NOT PICTURED), not an error", P.pick_engine(False, False) is None)
ok("5b. every engine has a name and a report note, and the Word note says the picture is Word's own",
   set(P.LAYOUT_NOTE) == set(P.ENGINE_NAMES) == {"libreoffice", "word"}
   and "Word's own PDF" in P.LAYOUT_NOTE["word"] and "not as Word does" in P.LAYOUT_NOTE["libreoffice"])
_save = (P.soffice_path, P.word_installed)
try:
    P.soffice_path, P.word_installed = (lambda: None), (lambda: False)
    ok("5b. 🔴 word_to_pdf with neither program returns (None, None), never raises (CI has neither)",
       P.word_to_pdf(b"PK") == (None, None))
finally:
    P.soffice_path, P.word_installed = _save
ok("5b. the Word script opens the file read-only, updates fields and every contents table, exports as PDF (17), "
   "and quits only a Word it started",
   "$word.Documents.Open($Src, $false, $true)" in P.WORD_SCRIPT and "$doc.Fields.Update()" in P.WORD_SCRIPT
   and "TablesOfContents" in P.WORD_SCRIPT and "$toc.Update()" in P.WORD_SCRIPT and "ExportAsFixedFormat($Out, 17)" in P.WORD_SCRIPT
   and "$started = $true" in P.WORD_SCRIPT and "if ($started" in P.WORD_SCRIPT and "$doc.Close($false)" in P.WORD_SCRIPT)
ok("5b. a machine that is not Windows is never taken for one with Word", (not sys.platform.startswith("win")) <= (not P.word_installed()))

# ------------------------------------------------------------------------------------------------ 6
SK = ".claude/skills/pdf-design"
skill = read(SK + "/SKILL.md")
front = re.match(r"---\n(.*?)\n---\n", skill, re.S)
ok("6. SKILL.md opens with front matter: name pdf-design (the folder's name) and a description",
   bool(front) and re.search(r"^name: pdf-design$", front.group(1), re.M) is not None
   and re.search(r"^description: .{60,}$", front.group(1), re.M) is not None)
ok("6. SKILL.md is under 500 lines (the Claude Code docs' advice)", skill.count("\n") < 500, str(skill.count("\n")))
ok("6. it names the tool by a path that exists", "backend/tools/pdf_pages.py" in skill
   and os.path.exists(os.path.join(ROOT, "backend", "tools", "pdf_pages.py")))
linked = re.findall(r"\]\(([^)#]+\.md)\)", skill)
ok("6. every file SKILL.md points to is in the skill's folder", len(linked) >= 2
   and all(os.path.exists(os.path.join(ROOT, SK, f)) for f in linked), str(linked))
ok("6. the look loop is a MUST, with the three steps in order: run the tool, open the sheet, look at each changed page",
   skill.index("pdf_pages.py --out") < skill.index("-sheet.png") < skill.index("page-NN.png"))
ok("6. 🔴 the house look is marked as not chosen yet: no art direction is invented here",
   "NOT CHOSEN YET" in skill and "NOT CHOSEN YET" in read(SK + "/references.md")
   and "picked none" in read(SK + "/references.md"))
ok("6. the skill quotes the tool's own thresholds", "6.4 mm" in skill and "6.5 pt" in skill and "35 %" in skill
   and "350 words" in skill)
ok("6. ⭐ concise first: the owner's verdict is quoted, and the page recipe says one finding, one chart or table, no paragraphs",
   "far too wordy" in skill and "ONE finding" in skill and "ONE chart or ONE short table" in skill and "NO paragraphs" in skill)
ok("6. the CLP document has its own section: the CLOCS numbering stays, and Word's layout is named as unseen",
   "## 4. The CLP document" in skill and "Do not renumber, merge or drop a section" in skill and "LibreOffice" in skill)
ok("6. a concise change has to show the word total falling, before and after",
   "must make that total fall" in skill and "BEFORE you change anything" in skill)
ok("6. the standing rules are carried: fictional demo scheme, never a zero for a missing figure, never a team id",
   "fictional demo scheme" in skill and "never a zero" in skill and "team id" in skill)
chk = read(SK + "/checklist.md")
ok("6. the checklist is questions for the eye, and ends with what to say was NOT seen",
   chk.count("?") >= 15 and "What you could not see" in chk)
ok("6. the skill says the CLP Word file's look is chosen and the PDFs' is not; the picture is Word's where Word made it",
   "The CLP Word file's look is chosen (2 Dec 2026" in skill and "house look for the PDFs is NOT CHOSEN YET" in skill
   and "Word's own picture is the better one" in skill)
ok("6. no first name and no link to a shared document in the skill, the tool or its harnesses (the repository is public)",
   not any(re.search(r"\bJohn\b|claude\.ai/|artifact", read(f)) for f in
           (SK + "/SKILL.md", SK + "/checklist.md", SK + "/references.md", "backend/tools/pdf_pages.py")))

print(f"\n{PASS} passed, {FAIL} failed")
sys.exit(1 if FAIL else 0)
