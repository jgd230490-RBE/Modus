"""
T56 (2 Dec 2026): the "page not found" page. An unmatched PAGE address, asked for by a browser, answers status 404 with the
page built from the gate pages' own parts and exactly three texts; /api keeps its JSON; /help and /map keep their gates;
the tools pages' own 404 and a missing picture keep the short JSON answer.
NOT proved here: how it looks (pictures: notes/l4-group-g7-mockup-1201/built/T56/).
Named smoke_*: it imports the real app. Run:  .venv-smoke/Scripts/python backend/tests/smoke_not_found_page.py
"""
import os
import re
import sys
import tempfile

os.environ["WAYSCOPE_WARM_CACHE"] = "0"
os.environ.setdefault("DATABASE_PATH", os.path.join(tempfile.mkdtemp(), "nf.db"))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import main  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

PASS = 0
FAIL = []


def ok(label, cond):
    global PASS
    if cond:
        PASS += 1
    else:
        FAIL.append(label)
        print("  FAIL:", label)


def vis(h):
    h = re.sub(r"(?s)<(style|script)\b.*?</\1>", "", h)
    h = re.sub(r"<[^>]+>", " ", h)
    return re.sub(r"\s+", " ", h).strip()


c = TestClient(main.app)
H = {"accept": "text/html,application/xhtml+xml"}
for path in ("/no-such-page", "/a/b/c", "/bulletin-old"):
    r = c.get(path, headers=H)
    ok(path + " status 404", r.status_code == 404)
    ok(path + " is html", "text/html" in r.headers.get("content-type", ""))
    ok(path + " three texts only", vis(r.text) == "Wayscope — page not found This page is not here The address may be old, or typed wrong. Go to the main page")
    ok(path + " link to /", 'href="/">Go to the main page<' in r.text)
    ok(path + " built from the gate parts", main._GATE_CSS in r.text and main._GATE_LOGO in r.text)
    ok(path + " kept out of caches", r.headers.get("cache-control") == "no-cache")
ok("HEAD answers 404", c.head("/no-such-page", headers=H).status_code == 404)
# what keeps its short answer
r = c.get("/api/no-such", headers=H)
ok("/api keeps its JSON", r.status_code == 404 and r.json() == {"detail": "Not Found"})
r = c.get("/api/no-such")
ok("/api with no Accept keeps its JSON", r.status_code == 404 and r.json() == {"detail": "Not Found"})
r = c.get("/no-such-page")
ok("no Accept: html: JSON as before", r.status_code == 404 and r.json() == {"detail": "Not Found"})
r = c.get("/tools/no-such-tool", headers=H)
ok("tools page's own 404 as before", r.status_code == 404 and r.json() == {"detail": "not found"})
r = c.get("/brand/no-such.svg", headers={"accept": "image/avif,image/*"})
ok("a missing picture stays JSON", r.status_code == 404 and "application/json" in r.headers.get("content-type", ""))
# the gates
for path, word in (("/help/", "The user guide is for signed-in staff"), ("/map/", "map")):
    r = c.get(path, headers=H)
    ok(path + " keeps its gate (not the 404 page)", "This page is not here" not in r.text and r.status_code in (200, 401, 403, 503))
r = c.get("/help/", headers=H)
ok("/help/ signed out shows the sign-in page", "The user guide is for signed-in staff" in r.text)
r = c.get("/map/no-such-file", headers=H)
ok("/map/<unknown> signed out is not the 404 page", "This page is not here" not in r.text)
print("not_found_page: %d passed, %d failed" % (PASS, len(FAIL)))
sys.exit(1 if FAIL else 0)
