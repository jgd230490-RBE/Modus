"""
smoke_pdf_pages.py — the REAL app: the page-picture tool makes the five documents. Wayscope, 10 Nov 2026.

    pip install -r backend/requirements.txt httpx      # .venv-smoke, or CI
    python backend/tests/smoke_pdf_pages.py

backend/tools/pdf_pages.py boots `main.app` on a scratch SQLite database, imports the shipped demo package, adds its
stand-in routes and downloads the CLP pack, the bulletin, the leaflet, the route analysis and the CLP Word document through their own
endpoints (the Word file is pictured only where LibreOffice is installed; the harness passes either way).
This harness runs it once into a temp folder and checks what it wrote. Mapbox and HERE are never called.

It does NOT pin what the checks find on today's pages: a finding is a question for a person, and an assertion that the
CLP pack's title overprint is reported would fail on the day it is fixed.

Without FastAPI it prints SKIPPED and "0 passed, 0 failed" (the suite runner counts that as a failure, as for http_smoke.py).
"""
import contextlib
import glob
import io
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(BACKEND, "tools"))

try:
    import fastapi  # noqa: F401
    import httpx  # noqa: F401
except Exception as e:
    print(f"smoke_pdf_pages.py: SKIPPED — real FastAPI/httpx not importable ({e.__class__.__name__})")
    print("0 passed, 0 failed")
    sys.exit(0)

import pdf_pages as P  # noqa: E402

PASS = 0
FAIL = []


def ok(label, cond, extra=""):
    global PASS
    if cond:
        PASS += 1
    else:
        FAIL.append(f"{label} {extra}".strip())


OUT = tempfile.mkdtemp(prefix="wayscope_pdf_pages_out_")
buf = io.StringIO()
with contextlib.redirect_stdout(buf):
    code = P.main_cli(["--out", OUT, "--dpi", "50"])
said = buf.getvalue()
report = open(os.path.join(OUT, "report.txt"), encoding="utf-8").read() if os.path.exists(os.path.join(OUT, "report.txt")) else ""

ok("the tool ran to the end: exit 0 (a finding is a question, not a failure)", code == 0, f"{code} {said[-300:]}")
ok("report.txt is what was printed", report.strip() and report.strip() in said, report[:120])
ok("🔴 the report's second line warns: no basemap, stand-in routes, not the demo's real figures",
   "NO BASEMAP (schematic fallback)" in report and "STAND-IN ROUTES:" in report and "figures are not the demo's real ones" in report)
ENGINE = P.pick_engine(bool(P.soffice_path()), P.word_installed())
HAVE_OFFICE = ENGINE is not None
docx = os.path.join(OUT, "clp-document.docx")
ok("⭐ the CLP document came back through its endpoint as a real Word file (a zip with word/document.xml)",
   os.path.exists(docx) and open(docx, "rb").read(4) == b"PK\x03\x04" and b"word/document.xml" in open(docx, "rb").read(), report[:300])
if not HAVE_OFFICE:
    ok("with neither LibreOffice nor Word the report says NOT PICTURED for the CLP document, in words",
       "clp-document: the .docx was made; NOT PICTURED" in report, report[-400:])
else:
    ok(f"with {ENGINE} the report says whose layout the CLP document's pictures are",
       P.LAYOUT_NOTE[ENGINE] in report, report[-400:])
for doc in P.DOCS:
    if doc in P.WORD_DOCS and not HAVE_OFFICE:
        continue
    pdf = os.path.join(OUT, doc + ".pdf")
    made = os.path.exists(pdf) and open(pdf, "rb").read(5) == b"%PDF-"
    ok(f"{doc}: a real PDF came back through its endpoint", made, report[:400])
    if not made:
        continue
    pages = P.read_pdf(open(pdf, "rb").read(), 30)
    pngs = sorted(glob.glob(os.path.join(OUT, doc, "page-*.png")))
    ok(f"{doc}: one picture a page ({len(pages)}), named page-01.png on, and a contact sheet",
       len(pngs) == len(pages) >= 1 and os.path.basename(pngs[0]) == "page-01.png"
       and os.path.exists(os.path.join(OUT, doc + "-sheet.png")), f"{len(pngs)} pictures, {len(pages)} pages")
    line = [l for l in report.splitlines() if l.startswith(doc + ":")]
    ok(f"{doc}: its report line gives the page count, the size most text is set at, and a filled share a page",
       len(line) == 1 and f"{len(pages)} page(s)" in line[0] and "most text at" in line[0] and line[0].split(", words ")[0].count("%") == len(pages)
       and f", words {sum(p['words'] for p in pages)} (" in line[0],
       str(line))
    ok(f"{doc}: every page has text on it (the document is not blank pages)", all(p["boxes"] for p in pages))
ok("the leaflet is one page; the bulletin and the CLP pack are several",
   "leaflet: 1 page(s)" in report and "bulletin: 1 page(s)" not in report and "clp-pack: 1 page(s)" not in report, report[:500])
ok("⭐ with stand-in routes the bulletin is NOT its empty state: it reports routes in use",
   os.path.exists(os.path.join(OUT, "bulletin.pdf")) and "0 routes in use" not in " ".join(
       " ".join(b[4] for b in p["boxes"]) for p in P.read_pdf(open(os.path.join(OUT, "bulletin.pdf"), "rb").read(), 30)[:1]))

print(f"smoke_pdf_pages: {PASS} passed, {len(FAIL)} failed")
for f in FAIL:
    print("  FAIL:", f)
sys.exit(1 if FAIL else 0)
