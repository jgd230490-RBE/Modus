"""
smoke_clp_files.py — the REAL app: the signed copy kept beside a CLP issue. Wayscope, 3 Dec 2026 (CLP builder plan task
T2, branch claude/clp-signed-copy; mockup notes/clp-signed-copy-mockup-1202, John: "Yes, as recommended" to Q1 to Q7).

    pip install -r backend/requirements.txt httpx      # .venv-smoke, or CI
    python backend/tests/smoke_clp_files.py

It boots `main.app` with FastAPI's TestClient on a scratch SQLite database, imports the demo package, approves one CLP as
Issue 1 and sends it to the demo's client group, approves Issue 2 (not sent), and signs a reviewer in as the page does.
Then:
  1. the checks on a file, by what it IS (clp_files.kind_of): a PDF, a plain .docx, a .docx with a chart's embedded .xlsx
     and an ordinary web link (both kept); refused: empty, a picture named .pdf, a zip that is no Word file, a macro
     (vbaProject.bin, a macro-enabled main part, a .docm inside), an outside template, an OLE object, a sub-document,
     an outside link of another kind, an over-size file;
  2. who: nobody 401, a team code 404 on the all-teams CLP (as its history), a planner and an admin through;
  3. Issue 2 (not sent): add, history shows it with the organisation's files, download named by Wayscope with the stored
     bytes and the safe headers, replace (no ask) marks it replaced, remove, then "no signed copy";
  4. Issue 1 (sent, Q2): adding is allowed and the copy is at once fixed; replace and remove refused (409);
  5. an upload over 10 MB refused (413) by the streamed read; the organisation's 200 MB (made small here) refused;
  6. audit: one row for each add and remove, with the size and never the file; the data version does not move;
  7. the reviewer (Q1): their CLP read names the signed copy's type; the download through the wall equals the staff one
     and writes a review-download row; Issue 2 (never sent to the group) 404, a CLP not sent 404;
  8. a team's history carries no "signed" key, and every signed-copy route answers a team 404, its own CLP included (D2);
  9. the review's fixes (3 Dec 2026): the XML read by a real parser (single quotes, character references, a namespace
     prefix and UTF-16 all caught; a DOCTYPE or entity refused), the time and size caps (a zip of 4,900 relationship
     parts and one that unpacks past 24 MB refused in seconds; the largest allowed one checked in seconds), Word's printer
     settings allowed by their relationship type and any other .bin refused, an embedded Office file opened once (a
     macro content type or project inside refused); the unique index and the one-statement upsert (a duplicate row
     refused by the database; a send between the check and the write keeps the copy for an add and a remove);
 10. D1: the organisation file carries the rows with no bytes, an import blanks any it is given, and a row with no
     bytes counts as no copy (the next add is an add, even on a sent issue).

NOT covered: PostgreSQL (SQLite only: the unique index and the upsert's ON CONFLICT ... WHERE are run here on SQLite),
two real requests at the same instant (the race is shown by the index and by a send forced between the check and the
write), the page (`frontend/index.html`), a real Word file made by Word (the files here
are built by hand to the Office Open XML layout), a browser.
run_suite.py runs every backend/tests/smoke_*.py with --smoke-py.
"""
import io
import json
import os
import sys
import tempfile
import time
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
ROOT = os.path.dirname(BACKEND)
sys.path.insert(0, BACKEND)

try:
    import fastapi  # noqa: F401
    from fastapi.testclient import TestClient
    import httpx  # noqa: F401
except Exception as e:  # the stubbed sandbox
    print(f"smoke_clp_files.py: SKIPPED — real FastAPI/httpx not importable ({e.__class__.__name__})")
    print("0 passed, 0 failed")
    sys.exit(0)

TMP = tempfile.mkdtemp(prefix="modus_clpfiles_")
for v in ("DATABASE_URL", "TENANT_ID", "ALLOW_DEMO_CODES", "HERE_API_KEY", "MAPBOX_TOKEN", "MAPBOX_PUBLIC_TOKEN",
          "GOOGLE_MAPS_API_KEY", "GOOGLE_STREETVIEW_KEY", "MAP_GATE", "SMTP_USER", "SMTP_PASSWORD", "DEMO_LEADS",
          "OS_MAPS_KEY", "IPT2_CODE", "IPT3_CODE", "IPT4_CODE", "IPT5_CODE", "IPT6_CODE"):
    os.environ.pop(v, None)
os.environ.update({
    "ADMIN_TOKEN": "adm-token-clpfiles",
    "PLANNER_CODE": "plan-code-clpfiles",
    "IPT1_CODE": "north-code-clpfiles",
    "MAP_PASSWORD": "map-pass-clpfiles",
    "GATE_SECRET": "gate-secret-for-tests-only",
    "WAYSCOPE_WARM_CACHE": "0",
})

import db  # noqa: E402
db._SQLITE_PATH = os.path.join(TMP, "files.db")
import main  # noqa: E402
import clp_files  # noqa: E402
import users as _users  # noqa: E402
sys.path.insert(0, HERE)
from portable import pin_today, DEMO_AS_OF  # noqa: E402
_PINNED = pin_today(DEMO_AS_OF)

PASS = 0
FAIL = []


def ok(label, cond, extra=""):
    global PASS
    if cond:
        PASS += 1
    else:
        FAIL.append(f"{label} {extra}".strip())


# --------------------------------------------------------------------------- #
#  Files made by hand to the Office Open XML layout                            #
# --------------------------------------------------------------------------- #
DOCX_MAIN = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
DOCM_MAIN = "application/vnd.ms-word.document.macroEnabled.main+xml"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def ctypes(main_type=DOCX_MAIN, extra=""):
    return ('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/'
            'content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.'
            'relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/'
            f'document.xml" ContentType="{main_type}"/>{extra}</Types>')


def rels(*items):
    body = "".join(f'<Relationship Id="rId{i}" Type="{R}/{t}" Target="{tg}"{(" TargetMode=" + chr(34) + m + chr(34)) if m else ""}/>'
                   for i, (t, tg, m) in enumerate(items, 1))
    return f'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{body}</Relationships>'


def docx(parts=None, main_type=DOCX_MAIN, doc_rels=(), settings_rels=None, ct_extra=""):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", ctypes(main_type, ct_extra))
        z.writestr("_rels/.rels", rels(("officeDocument", "word/document.xml", None)))
        z.writestr("word/document.xml", '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.'
                   'openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Signed copy</w:t></w:r>'
                   '</w:p></w:body></w:document>')
        z.writestr("word/_rels/document.xml.rels", rels(*doc_rels))
        if settings_rels is not None:
            z.writestr("word/settings.xml", "<w:settings xmlns:w=\"x\"/>")
            z.writestr("word/_rels/settings.xml.rels", rels(*settings_rels))
        for name, data in (parts or {}).items():
            z.writestr(name, data)
    return buf.getvalue()


def plain_xlsx():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("xl/workbook.xml", "<workbook/>")
    return buf.getvalue()


PDF = b"%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n" + b" " * 2000
PDF2 = b"%PDF-1.7\n% a second, different signed copy\n%%EOF\n" + b"x" * 3000
DOCX_OK = docx()
DOCX_CHART = docx(parts={"word/embeddings/Microsoft_Excel_Worksheet.xlsx": plain_xlsx(),
                         "word/charts/chart1.xml": "<c:chartSpace xmlns:c=\"x\"/>",
                         "word/charts/_rels/chart1.xml.rels": rels(("package", "../embeddings/Microsoft_Excel_Worksheet.xlsx", None))},
                  doc_rels=(("chart", "charts/chart1.xml", None), ("hyperlink", "https://example.org/", "External")))
BAD = {
    "a macro project (vbaProject.bin)": docx(parts={"word/vbaProject.bin": b"\xd0\xcf\x11\xe0 macro"},
                                             doc_rels=(("vbaProject", "vbaProject.bin", None),)),
    "a macro-enabled main part (a .docm renamed)": docx(main_type=DOCM_MAIN),
    "an outside template": docx(settings_rels=(("attachedTemplate", "file:///C:/Templates/Evil.dotm", "External"),)),
    "an OLE object": docx(parts={"word/embeddings/oleObject1.bin": b"\xd0\xcf\x11\xe0 ole"},
                          doc_rels=(("oleObject", "embeddings/oleObject1.bin", None),)),
    "a linked sub-document": docx(doc_rels=(("subDocument", "file:///C:/other.docx", "External"),)),
    "an outside picture link": docx(doc_rels=(("image", "http://example.org/track.png", "External"),)),
    "a macro-enabled Word file inside": docx(parts={"word/embeddings/Doc1.docm": b"PK\x03\x04 inner"}),
}
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 100
NOT_WORD = (lambda b: (zipfile.ZipFile(b, "w").writestr("hello.txt", "hi"), b)[1])(io.BytesIO())

# ---- 1. the checks on a file, by what it is --------------------------------------------------------------------- #


def refused(data):
    try:
        clp_files.kind_of(data)
        return None
    except clp_files.Problem as e:
        return e.why, e.status


ok("1. ⭐ a PDF is a PDF by its bytes", clp_files.kind_of(PDF) == "pdf")
ok("1. ⭐ a plain .docx is a Word file", clp_files.kind_of(DOCX_OK) == "docx")
ok("1. ⭐ a chart's embedded .xlsx and an ordinary web link are kept (not a linked object)",
   clp_files.kind_of(DOCX_CHART) == "docx", str(refused(DOCX_CHART)))
for what, data in BAD.items():
    ok(f"1. 🔴 refused as a macro or link: {what}", refused(data) == ("macro", 422), str(refused(data)))
ok("1. 🔴 an empty file", refused(b"") == ("empty", 422))
ok("1. 🔴 a picture named .pdf is refused by what it is", refused(PNG) == ("type", 422))
ok("1. 🔴 a zip that is no Word file", refused(NOT_WORD.getvalue()) == ("type", 422), str(refused(NOT_WORD.getvalue())))
ok("1. 🔴 over 10 MB", refused(b"%PDF-" + b"0" * clp_files.MAX_BYTES) == ("size", 413))
ok("1. a refusal is one plain sentence, no status number",
   all(not any(c.isdigit() for c in clp_files.WORDS[k]) for k in ("type", "macro", "empty", "who", "issue")))
ok("1. the limits are in ONE place: 10 MB a file, 200 MB an organisation",
   clp_files.LIMITS == {"file_bytes": 10 * 1024 * 1024, "org_bytes": 200 * 1024 * 1024}
   and clp_files.MAX_BYTES == clp_files.LIMITS["file_bytes"])
ok("1. the download is named by Wayscope after the issue's own file (Q3)",
   clp_files.download_name("Wolds Link CLP Issue 2.docx", "pdf") == "Wolds Link CLP Issue 2 signed.pdf"
   and clp_files.download_name(None, "docx").endswith(" signed.docx"))
_d = clp_files.disposition("CLP – Hallaton \"Issue\" 2 signed.pdf")
ok("1. 🔴 the download header is safe: an ASCII name with no quote or line break, and the full name encoded",
   _d.startswith('attachment; filename="') and "\n" not in _d and _d.count('"') == 2 and "filename*=UTF-8''" in _d, _d)
ok("1. 🔴 a typed name loses its path and control characters", clp_files.clean_name("..\\..\\x/evil\r\n.pdf") == "evil.pdf",
   clp_files.clean_name("..\\..\\x/evil\r\n.pdf"))

# ---- 9. the review's fixes: the XML parser, the caps, printer settings, embedded files ------------------------------ #
RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
TEMPLATE = f"{R}/attachedTemplate"


def with_rels(raw):
    """A plain .docx plus one more relationship part written exactly as given (bytes or text)."""
    return docx(parts={"word/_rels/settings.xml.rels": raw, "word/settings.xml": "<w:settings xmlns:w=\"x\"/>"})


XML_FORMS = {
    "single quotes": with_rels(f"<?xml version='1.0'?><Relationships xmlns='{RELS_NS}'><Relationship Id='rId1' "
                               f"Type='{TEMPLATE}' Target='file:///C:/T/Evil.dotm' TargetMode='External'/></Relationships>"),
    "character references": with_rels(f'<Relationships xmlns="{RELS_NS}"><Relationship Id="rId1" Type="{R}/&#x61;ttached'
                                      f'&#84;emplate" Target="file:///C:/T/Evil.dotm" TargetMode="&#69;xternal"/></Relationships>'),
    "a namespace prefix": with_rels(f'<pr:Relationships xmlns:pr="{RELS_NS}"><pr:Relationship Id="rId1" Type="{TEMPLATE}" '
                                    f'Target="file:///C:/T/Evil.dotm" TargetMode="External"/></pr:Relationships>'),
    "UTF-16": with_rels(f'<?xml version="1.0" encoding="UTF-16"?><Relationships xmlns="{RELS_NS}"><Relationship Id="rId1" '
                        f'Type="{TEMPLATE}" Target="file:///C:/T/Evil.dotm" TargetMode="External"/></Relationships>'
                        .encode("utf-16")),
}
for what, data in XML_FORMS.items():
    ok(f"9. 🔴 F1: an outside template written with {what} is still refused", refused(data) == ("macro", 422), str(refused(data)))
ok("9. 🔴 F1: a part with a DOCTYPE and an entity is refused, never expanded",
   refused(with_rels(f'<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;">]>'
                     f'<Relationships xmlns="{RELS_NS}">&b;</Relationships>')) == ("type", 422))
ok("9. 🔴 F1: an outside entity is refused",
   refused(with_rels(f'<?xml version="1.0"?><!DOCTYPE r SYSTEM "file:///C:/Windows/win.ini">'
                     f'<Relationships xmlns="{RELS_NS}"/>')) == ("type", 422))
ok("9. ⭐ F1: a plain Word file with a namespace prefix on its relationships is still a Word file",
   clp_files.kind_of(with_rels(f'<pr:Relationships xmlns:pr="{RELS_NS}"><pr:Relationship Id="rId1" Type="{R}/hyperlink" '
                               f'Target="https://example.org/" TargetMode="External"/></pr:Relationships>')) == "docx")


def many_rels(n, each):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", ctypes())
        z.writestr("word/document.xml", "<w:document xmlns:w=\"x\"/>")
        for k in range(n):
            z.writestr(f"word/_rels/p{k}.xml.rels", each)
    return buf.getvalue()


ONE_REL = rels(*[("image", f"media/i{k}.png", None) for k in range(12)])
BIG_REL = (f'<Relationships xmlns="{RELS_NS}">' + " " * (1900 * 1024) + "</Relationships>")
WIDE_REL = rels(*[("image", f"media/i{k}.png", None) for k in range(900)])
for label, data, want in (
        ("F2: a zip of 4,900 relationship parts (the review's 97 s file) is refused", many_rels(4900, ONE_REL), ("type", 422)),
        ("F2: relationship parts that unpack past 24 MB in all are refused", many_rels(13, BIG_REL), ("type", 422)),
        ("F2: 200 relationship parts of 900 each (180,000 in all) are refused", many_rels(200, WIDE_REL), ("type", 422)),
        ("F2: the largest allowed shape (200 parts of 25, 5,000 relationships) is checked", many_rels(200, rels(
            *[("image", f"media/i{k}.png", None) for k in range(25)])), None),
        ("F2: 11 relationship parts of 1.9 MB of blank space (21 MB, within the 24 MB) are checked", many_rels(11, BIG_REL),
         None)):
    t0 = time.perf_counter()
    got = refused(data)
    took = time.perf_counter() - t0
    ok(f"9. 🔴 {label}, in under 5 s", got == want and took < 5, f"{got} {took:.1f} s, {len(data)} bytes")
ok("9. 🔴 F2: the caps are named in one place (24 MB unpacked, 200 relationship parts, 5,000 relationships)",
   clp_files._UNPACK_MAX == 24 * 1024 * 1024 and clp_files._RELS_MAX == 200 and clp_files._REL_ITEMS_MAX == 5000)
ok("9. 🔴 F2: the add runs in the thread pool, never on the event loop",
   "await asyncio.to_thread(clp_files.add_signed," in open(os.path.join(BACKEND, "main.py"), encoding="utf-8").read())

PRINTER = docx(parts={"word/printerSettings/printerSettings1.bin": b"\x00\x01 printer"},
               doc_rels=(("printerSettings", "printerSettings/printerSettings1.bin", None),))
ok("9. ⭐ N3: Word's printer settings (.bin, by its relationship type) are allowed", clp_files.kind_of(PRINTER) == "docx",
   str(refused(PRINTER)))
ok("9. 🔴 N3: a .bin part nothing points at is refused",
   refused(docx(parts={"word/media/stray.bin": b"\xd0\xcf"})) == ("macro", 422))
ok("9. 🔴 N3: a .bin part named as printer settings AND as something else is refused",
   refused(docx(parts={"word/printerSettings/p.bin": b"x"},
                doc_rels=(("printerSettings", "printerSettings/p.bin", None), ("image", "printerSettings/p.bin", None))))
   == ("macro", 422))


def xlsx(ct_main="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml", extra=None):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   f'<Override PartName="/xl/workbook.xml" ContentType="{ct_main}"/></Types>')
        z.writestr("xl/workbook.xml", "<workbook/>")
        for k, v in (extra or {}).items():
            z.writestr(k, v)
    return buf.getvalue()


def chart_with(inner):
    return docx(parts={"word/embeddings/Microsoft_Excel_Worksheet.xlsx": inner})


ok("9. ⭐ N3: a chart's plain .xlsx with its content types is allowed", clp_files.kind_of(chart_with(xlsx())) == "docx",
   str(refused(chart_with(xlsx()))))
ok("9. 🔴 N3: an embedded .xlsx whose content type is macro-enabled is refused",
   refused(chart_with(xlsx("application/vnd.ms-excel.sheet.macroEnabled.main+xml"))) == ("macro", 422))
ok("9. 🔴 N3: an embedded .xlsx holding a macro project is refused",
   refused(chart_with(xlsx(extra={"xl/vbaProject.bin": b"\xd0\xcf"}))) == ("macro", 422))
ok("9. 🔴 N3: an embedded file named .xlsx that is no zip is refused", refused(chart_with(b"not a zip")) == ("macro", 422))


# --------------------------------------------------------------------------- #
#  The real app                                                                #
# --------------------------------------------------------------------------- #
TOKEN = {"token": "adm-token-clpfiles"}
PLAN = {"X-Access-Code": "plan-code-clpfiles"}
TEAM = {"X-Access-Code": "north-code-clpfiles"}
W = {"X-Wayscope": "1"}
DEMO = json.load(open(os.path.join(ROOT, "demo", "uk-corridor.package.json"), encoding="utf-8"))
BASE = "https://testserver"


def audit_rows():
    return db.query("SELECT method, path, detail, kind FROM audit_log WHERE tenant_id = ? AND path LIKE ? ORDER BY at",
                    (db.current_tenant(), "%/signed"))


with TestClient(main.app, base_url=BASE, raise_server_exceptions=False) as app:
    r = app.post("/api/admin/tenant/import", params=TOKEN, json=DEMO)
    ok("0. the demo package imports", r.status_code == 200, r.text[:200])
    clps = app.get("/api/clp/documents", headers=PLAN).json()["clps"]
    CLP = next(c["id"] for c in clps if c["id"].startswith("auto-") and c["id"].endswith("-all"))
    OTHER = next(c["id"] for c in clps if c["id"] != CLP)
    r = app.post(f"/api/clp/documents/{CLP}/approve", json={"note": "For the client"}, headers=PLAN)
    ok("0. Issue 1 approved", r.status_code == 200 and r.json()["last_issue"]["no"] == 1, r.text[:200])
    GID = app.get("/api/admin/reviewers", params=TOKEN).json()["groups"][0]["id"]
    r = app.post("/api/admin/reviewers", params=TOKEN,
                 json={"email": "rita.reviewer@example.org", "name": "Rita Reviewer", "group_id": GID})
    INV = r.json()["link"].split("#invite=", 1)[1]
    r = app.post(f"/api/clp/documents/{CLP}/review-send", json={"groups": [GID], "issue_no": 1}, headers=PLAN)
    ok("0. Issue 1 sent to the client group", r.status_code == 200 and r.json()["sent"], r.text[:200])
    r = app.post(f"/api/clp/documents/{CLP}/approve", json={"note": "Second"}, headers=PLAN)
    ok("0. Issue 2 approved (not sent)", r.status_code == 200 and r.json()["last_issue"]["no"] == 2, r.text[:200])

    U = f"/api/clp/documents/{CLP}/issues"

    def put(no, data, name="signed.pdf", h=PLAN):
        return app.post(f"{U}/{no}/signed", params={"name": name}, content=data,
                        headers=dict(W, **h, **{"Content-Type": "application/octet-stream"}))

    # ---- 2. who --------------------------------------------------------------------------------------------- #
    nobody = TestClient(main.app, base_url=BASE, raise_server_exceptions=False)
    ok("2. 🔴 nobody signed in: refused", nobody.post(f"{U}/2/signed", content=PDF, headers=W).status_code in (401, 403))
    ok("2. 🔴 nobody: no download", nobody.get(f"{U}/2/signed").status_code in (401, 403))
    ok("2. 🔴 a team cannot add to the all-teams CLP it cannot see (404, as its history)",
       put(2, PDF, h=TEAM).status_code == 404 and app.get(f"/api/clp/documents/{CLP}/history", headers=TEAM).status_code == 404)
    nobody.close()

    # ---- 3. Issue 2, not sent -------------------------------------------------------------------------------- #
    v0 = db.data_version()
    r = put(2, PDF, name="C:\\Users\\pat\\Signed CLP.pdf")
    ok("3. ⭐ a planner adds Issue 2's signed copy", r.status_code == 200 and r.json()["signed"]["type"] == "pdf"
       and r.json()["signed"]["size"] == len(PDF) and r.json()["signed"]["fixed"] is False
       and r.json()["signed"]["replaced"] is False and r.json()["files_used"] == len(PDF)
       and r.json()["files_max"] == 200 * 1024 * 1024, r.text[:300])
    ok("3. the name it came with is kept for staff, without its path", r.json()["signed"]["name"] == "Signed CLP.pdf")
    ok("3. 🔴 the data version does not move (NO_DATA_TABLES and the path rule)", db.data_version() == v0)
    h = app.get(f"/api/clp/documents/{CLP}/history", headers=PLAN).json()
    ok("3. ⭐ the history names it under Issue 2, and the organisation's files against 200 MB (Q5)",
       h["signed"]["2"]["type_word"] == "PDF" and "1" not in h["signed"] and h["files_used"] == len(PDF)
       and h["files_max"] == 200 * 1024 * 1024 and h["sent"]["1"] == ["Highways client"] and "2" not in h["sent"],
       json.dumps({k: h.get(k) for k in ("signed", "sent", "files_used")})[:400])
    d = app.get(f"{U}/2/signed", headers=PLAN)
    iss2 = next(i for i in h["issues"] if i["no"] == 2)
    ok("3. ⭐ the download is the stored bytes, a PDF", d.status_code == 200 and d.content == PDF
       and d.headers["content-type"].startswith("application/pdf"), str(d.status_code))
    ok("3. ⭐ named by Wayscope after the issue's own file (Q3)",
       iss2["file_name"].rsplit(".", 1)[0] + " signed.pdf" in d.headers.get("content-disposition", ""),
       d.headers.get("content-disposition"))
    ok("3. 🔴 the download carries nosniff and is not kept by a browser cache",
       d.headers.get("x-content-type-options") == "nosniff" and "no-store" in d.headers.get("cache-control", ""))
    r = put(2, DOCX_OK, name="Signed.docx")
    ok("3. ⭐ Replace (no ask, Q4): the Word file takes its place, marked replaced", r.status_code == 200
       and r.json()["signed"]["type"] == "docx" and r.json()["signed"]["replaced"] is True
       and r.json()["files_used"] == len(DOCX_OK), r.text[:300])
    ok("3. ...and the download is now the Word file", app.get(f"{U}/2/signed", headers=PLAN).content == DOCX_OK)
    for what, data in BAD.items():
        r = put(2, data, name="x.docx")
        ok(f"3. 🔴 refused through the page's call: {what}", r.status_code == 422
           and r.json()["detail"] == clp_files.WORDS["macro"], r.text[:200])
    r = put(2, PNG, name="photo.pdf")
    ok("3. 🔴 a picture named .pdf: the sentence, nothing kept", r.status_code == 422
       and r.json()["detail"] == clp_files.WORDS["type"] and app.get(f"{U}/2/signed", headers=PLAN).content == DOCX_OK)
    ok("3. 🔴 an empty body", put(2, b"").status_code == 422)
    ok("3. 🔴 an issue that does not exist", put(9, PDF).status_code == 404 and put("x", PDF).status_code == 422)
    r = app.delete(f"{U}/2/signed", headers=dict(W, **PLAN))
    ok("3. ⭐ Remove", r.status_code == 200 and r.json() == {"removed": 2}, r.text[:200])
    ok("3. ...gone, and the organisation's files back to 0",
       app.get(f"{U}/2/signed", headers=PLAN).status_code == 404
       and app.get(f"/api/clp/documents/{CLP}/history", headers=PLAN).json()["files_used"] == 0)
    r = app.delete(f"{U}/2/signed", headers=dict(W, **PLAN))
    ok("3. 🔴 removing it again: no signed copy", r.status_code == 404 and r.json()["detail"] == "Issue 2 has no signed copy.")

    # ---- 4. Issue 1, sent (Q2) ------------------------------------------------------------------------------- #
    r = put(1, PDF, name="issue1.pdf")
    ok("4. ⭐ adding after the issue went to a group is allowed (Q2), and the copy is fixed at once",
       r.status_code == 200 and r.json()["signed"]["fixed"] is True and r.json()["signed"]["sent_to"] == ["Highways client"],
       r.text[:300])
    r = put(1, PDF2)
    ok("4. 🔴 then Replace is refused with the sentence", r.status_code == 409
       and r.json()["detail"] == "Issue 1 has gone to a client group, so its signed copy stays. A correction is a new issue.")
    r = app.delete(f"{U}/1/signed", headers=dict(W, **PLAN))
    ok("4. 🔴 and Remove too", r.status_code == 409)
    ok("4. the kept copy is the first one", app.get(f"{U}/1/signed", headers=PLAN).content == PDF)

    # ---- 5. sizes -------------------------------------------------------------------------------------------- #
    r = put(2, b"%PDF-" + b"0" * (clp_files.MAX_BYTES + 10))
    ok("5. 🔴 over 10 MB: 413 and the sentence", r.status_code == 413 and r.json()["detail"] == "It is over 10 MB.", r.text[:200])
    _keep = clp_files.LIMITS["org_bytes"]
    clp_files.LIMITS["org_bytes"] = len(PDF) + 100
    r = put(2, PDF2)
    clp_files.LIMITS["org_bytes"] = _keep
    ok("5. 🔴 the organisation's limit: 413 and the sentence", r.status_code == 413
       and r.json()["detail"] == clp_files.WORDS["full"], r.text[:200])

    # ---- 6. audit -------------------------------------------------------------------------------------------- #
    rows = audit_rows()
    posts = [x for x in rows if x["method"] == "POST"]
    dels = [x for x in rows if x["method"] == "DELETE"]
    ok("6. ⭐ one audit row a kept add (3: Issue 2 twice, Issue 1 once) and one a remove",
       len(posts) == 3 and len(dels) == 1, str([(x["method"], x["path"]) for x in rows]))
    ok("6. 🔴 the row holds the size and the name, never the file",
       all("body_bytes" in (x["detail"] or "") and "JVBER" not in (x["detail"] or "") and "%PDF" not in (x["detail"] or "")
           for x in posts), str([x["detail"] for x in posts])[:300])

    # ---- 7. the reviewer (Q1) -------------------------------------------------------------------------------- #
    rev = TestClient(main.app, base_url=BASE, raise_server_exceptions=False)
    r = rev.post("/api/auth/reset", json={"token": INV, "password": "a long reviewer passphrase"}, headers=W)
    key = r.json()["key"].replace(" ", "")
    r = rev.post("/api/auth/setup", json={"ticket": r.json()["ticket"], "code": _users.totp_at(key, _users.totp_step())},
                 headers=W)
    ok("7. the reviewer is signed in", r.status_code == 200 and r.json().get("via") == "reviewer", r.text[:200])
    r = rev.get(f"/api/review/clps/{CLP}")
    one = next((i for i in r.json().get("issues", []) if i["no"] == 1), {})
    ok("7. ⭐ their CLP read names Issue 1's signed copy by its type only",
       r.status_code == 200 and one.get("signed") == {"type": "pdf", "type_word": "PDF"}, json.dumps(one)[:300])
    d = rev.get(f"/api/review/clps/{CLP}/issues/1/signed")
    ok("7. ⭐ the download through the wall equals the staff one", d.status_code == 200 and d.content == PDF
       and d.headers.get("content-disposition") == app.get(f"{U}/1/signed", headers=PLAN).headers.get("content-disposition"))
    ok("7. ⭐ ...and writes a review-download row",
       any(x["kind"] == "review-download" and x["path"].endswith("/issues/1/signed") for x in audit_rows()))
    put(2, PDF2)
    ok("7. 🔴 Issue 2 (never sent to the group) is a 404 even with a signed copy",
       rev.get(f"/api/review/clps/{CLP}/issues/2/signed").status_code == 404)
    ok("7. 🔴 a CLP not sent is a 404", rev.get(f"/api/review/clps/{OTHER}/issues/1/signed").status_code == 404)
    ok("7. 🔴 the reviewer cannot reach the staff routes", rev.get(f"{U}/1/signed").status_code in (401, 403)
       and rev.post(f"{U}/2/signed", content=PDF, headers=W).status_code in (401, 403)
       and rev.delete(f"{U}/2/signed", headers=W).status_code in (401, 403))
    rev.close()

    # ---- 8. a team ------------------------------------------------------------------------------------------- #
    own = next((c["id"] for c in app.get("/api/clp/documents", headers=TEAM).json()["clps"]), None)
    hh = app.get(f"/api/clp/documents/{own}/history", headers=TEAM) if own else None
    ok("8. 🔴 a team's own history carries no signed copy and no file count",
       hh is not None and hh.status_code == 200 and "signed" not in hh.json() and "files_used" not in hh.json(),
       hh.text[:200] if hh is not None else "no team CLP")
    if own:   # its own CLP with an issue, so the 404 is the rule's and not "no such issue"
        app.post(f"/api/clp/documents/{own}/approve", json={"note": "team"}, headers=PLAN)
        put_own = app.post(f"/api/clp/documents/{own}/issues/1/signed", params={"name": "s.pdf"}, content=PDF,
                           headers=dict(W, **PLAN, **{"Content-Type": "application/octet-stream"}))
    OU = f"/api/clp/documents/{own}/issues/1/signed"
    ok("8. 🔴 D2: a team gets 404 on every signed-copy route of its OWN CLP (add, download, remove), with a copy there",
       own is not None and put_own.status_code == 200
       and app.post(OU, content=PDF, headers=dict(W, **TEAM)).status_code == 404
       and app.get(OU, headers=TEAM).status_code == 404
       and app.delete(OU, headers=dict(W, **TEAM)).status_code == 404
       and app.get(OU, headers=PLAN).content == PDF,
       f"{own} {put_own.status_code if own else ''}")
    ok("8. 🔴 D2: ...and the same 404 words as a CLP it cannot see",
       app.get(OU, headers=TEAM).json() == app.get(f"{U}/1/signed", headers=TEAM).json())

    # ---- 9. the race: the unique index and the one-statement rule ------------------------------------------- #
    T = db.current_tenant()
    dup_refused = False
    try:
        db.execute("INSERT INTO clp_files (tenant_id, id, clp_id, issue_no, kind, file_type, file_size, file_b64, added_at) "
                   "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", (T, "cf-dup", CLP, 1, "signed", "pdf", 3, "QUJD", "2026-12-03"))
    except Exception:
        dup_refused = True
    ok("9. 🔴 F3: the database refuses a second signed row for one issue (unique index ux_clp_files_one)", dup_refused)
    ok("9. 🔴 F3: one row a signed issue after every add above",
       all(n == 1 for n in [len(db.query("SELECT id FROM clp_files WHERE tenant_id = ? AND clp_id = ? AND issue_no = ? "
                                         "AND kind = ?", (T, CLP, k, "signed"))) for k in (1, 2)]))
    _sent = clp_files.sent_issues
    clp_files.sent_issues = lambda cid: {}      # a send lands between the page's check and the write
    try:
        r1 = put(1, PDF2)
        r2 = app.delete(f"{U}/1/signed", headers=dict(W, **PLAN))
    finally:
        clp_files.sent_issues = _sent
    ok("9. 🔴 F3: with the send unseen by the first check, the write's own test still keeps Issue 1's copy (409 add)",
       r1.status_code == 409 and app.get(f"{U}/1/signed", headers=PLAN).content == PDF, r1.text[:200])
    ok("9. 🔴 F3: ...and the remove (409), the copy still there",
       r2.status_code == 409 and app.get(f"{U}/1/signed", headers=PLAN).content == PDF, r2.text[:200])

    # ---- 10. D1: the bytes stay out of the organisation file ------------------------------------------------- #
    pkg = app.get("/api/admin/tenant/export", params=TOKEN).json()
    out_rows = pkg["tables"].get("clp_files") or []
    ok("10. 🔴 D1: the export carries the signed-copy rows with no bytes",
       len(out_rows) >= 2 and all(r.get("file_b64") == "" for r in out_rows)
       and "JVBER" not in json.dumps(pkg["tables"]), str(len(out_rows)))
    for r in out_rows:     # a file someone edited by hand: the import must not take the bytes either
        r["file_b64"] = "JVBERi0xLjQK"
    r = app.post("/api/admin/tenant/import", params=dict(TOKEN, replace=1), json=pkg)
    ok("10. the organisation file imports again (replace)", r.status_code == 200, r.text[:200])
    back = db.query("SELECT issue_no, file_b64 FROM clp_files WHERE tenant_id = ? AND clp_id = ?", (T, CLP))
    ok("10. 🔴 D1: the import keeps the rows and blanks any bytes it is given",
       len(back) >= 2 and all(x["file_b64"] == "" for x in back), str(back)[:200])
    h = app.get(f"/api/clp/documents/{CLP}/history", headers=PLAN).json()
    ok("10. 🔴 D1: a row with no bytes counts as no copy: no signed copy shown, nothing counted",
       not (h.get("signed") or {}).get("1") and not (h.get("signed") or {}).get("2") and h.get("files_used") == 0,
       json.dumps({k: h.get(k) for k in ("signed", "files_used")})[:300])
    ok("10. 🔴 D1: no download from a row with no bytes", app.get(f"{U}/1/signed", headers=PLAN).status_code == 404)
    r = put(1, PDF2)
    ok("10. ⭐ D1: the next add on a sent issue is an add (not replaced), fixed at once",
       r.status_code == 200 and r.json()["signed"]["replaced"] is False and r.json()["signed"]["fixed"] is True, r.text[:200])
    ok("10. ...still one row for the issue", len(db.query("SELECT id FROM clp_files WHERE tenant_id = ? AND clp_id = ? AND "
                                                          "issue_no = ?", (T, CLP, 1))) == 1)
    import tenant_package  # noqa: E402
    ok("10. 🔴 D1: the rule is ONE map in tenant_package, read by both the export and the import",
       tenant_package.BYTES_LEFT_OUT == {"clp_files": "file_b64"}
       and open(os.path.join(BACKEND, "tenant_package.py"), encoding="utf-8").read().count("BYTES_LEFT_OUT[t]") == 2)

for f in FAIL:
    print("FAIL:", f)
print(f"{PASS} passed, {len(FAIL)} failed")
sys.exit(1 if FAIL else 0)
