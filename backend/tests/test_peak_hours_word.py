"""
"Busy hours" became "Peak hours" (26 Nov 2026, claude/peak-hours-word, John's Q1 to Q6 of
notes/peak-hours-words-mockup-1125): a source-level "gone" check.

WHAT IS ASSERTED
----------------
  * no string a person reads (the staff app, the public map, both guides, the Tools page, the landing page, every
    sentence the back end writes) still says "busy hours", "busy-hour(s)" or "busy band"; comments and docstrings
    are not read, and addresses, ids, data keys and layer names (busy-hours as a path, t1-busy-hours, busy_hours,
    'busy-hours-at') are allowed;
  * the check fails on the old code: the same rewriting rules that built the change find nothing left to change;
  * the new words are where John decided: Peak hours / Peak-hour times / peak-hour road, "peak-hour window" (Q2),
    the Simulation's column "Busiest hour" (Q4), the one guide sentence on the two fixed windows (Q5), and
    "Busiest hour" at a gate stays (Q3).

WHAT THIS DOES NOT PROVE
------------------------
No screen is looked at; a word inside a comment or a docstring is not read; a string built from pieces ("busy" + " hours")
is not found.

Run:  python3 backend/tests/test_peak_hours_word.py
"""
import glob
import io
import os
import re
import sys
import tokenize

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PASS, FAIL = 0, []


def ok(name, cond, detail=""):
    global PASS
    if cond:
        PASS += 1
    else:
        FAIL.append(name + (" :: " + str(detail)[:300] if detail else ""))
        print("  FAIL", name, str(detail)[:300])


# ---- the rewriting rules (the same ones that made the change); a file they would still change has an old word ----
import re as _re

NB = r"(?<![\w/#.-])"                 # not part of an address / id / key
RULES = [
    (re.compile(r"\bBusy band(s?)\b"), r"Peak-hour window\1"),
    (re.compile(r"\bbusy band(s?)\b"), r"peak-hour window\1"),
    # capital B: always text
    (re.compile(NB + r"Busy-hours( road| roads| choice| offer)"), r"Peak-hour\1"),
    (re.compile(NB + r"Busy-hours?(?![\w-])"), "Peak-hour"),
    # lower b: text only when not directly after a quote / backtick (those are keys)
    (re.compile(NB + r"(?<![\"'`])busy-hours( road| roads| choice| offer)"), r"peak-hour\1"),
    (re.compile(NB + r"(?<![\"'`])busy-hours?(?![\w-])(?![\"'`])"), "peak-hour"),
    (re.compile(r"\b([Bb])usy hours?\b"),
     lambda m: ("Peak" if m.group(1) == "B" else "peak") + m.group(0)[4:]),
]

def conv(s):
    for rx, rep in RULES:
        s = rx.sub(rep, s)
    return s

TRAIL = re.compile(r"\s//\s")

def conv_web(text):
    """JS / HTML files: convert outside comments (line, block, trailing)."""
    lines = text.split("\n")
    out = []
    inblock = False
    for ln in lines:
        s = ln.lstrip()
        if inblock:
            if "*/" in ln:
                i = ln.index("*/") + 2
                inblock = False
                out.append(ln[:i] + conv_tail(ln[i:]))
            else:
                out.append(ln)
            continue
        if s.startswith(("//", "<!--")):
            out.append(ln); continue
        if s.startswith(("/*", "{/*")) or ("{/*" in ln and "*/}" not in ln):
            # a block comment starting on this line
            k = ln.index("/*")
            head, rest = ln[:k], ln[k:]
            if "*/" in rest:
                j = rest.index("*/") + 2
                out.append(conv_tail(head) + rest[:j] + conv_tail(rest[j:]))
            else:
                out.append(conv_tail(head) + rest); inblock = True
            continue
        out.append(conv_tail(ln))
    return "\n".join(out)

def conv_tail(ln):
    # drop a trailing "  // comment" and inline {/* ... */} blocks from conversion
    ln = re.sub(r"\{/\*.*?\*/\}", lambda m: "\0" + m.group(0).replace("\n", "") + "\0", ln)
    parts = re.split(r"(\0.*?\0)", ln)
    res = []
    for p in parts:
        if p.startswith("\0"):
            res.append(p.strip("\0")); continue
        m = TRAIL.search(p)
        if m:
            res.append(conv(p[:m.start()]) + p[m.start():])
        else:
            res.append(conv(p))
    return "".join(res)

def conv_py(text):
    toks = list(tokenize.generate_tokens(io.StringIO(text).readline))
    lines = text.split("\n")
    edits = []
    prev = None
    for t in toks:
        if t.type == tokenize.FSTRING_MIDDLE:
            new = conv(t.string)
            if new != t.string:
                edits.append((t.start, t.end, new))
        if t.type == tokenize.STRING:
            doc = prev is None or prev.type in (tokenize.NEWLINE, tokenize.INDENT, tokenize.DEDENT, tokenize.NL, tokenize.ENCODING) \
                  or (prev.type == tokenize.OP and prev.string == ":" and False)
            if not doc:
                new = conv(t.string)
                if new != t.string:
                    edits.append((t.start, t.end, new))
        if t.type not in (tokenize.COMMENT,):
            prev = t if t.type != tokenize.NL else prev
    # apply from the end
    for (sr, sc), (er, ec), new in reversed(edits):
        if sr == er:
            l = lines[sr - 1]; lines[sr - 1] = l[:sc] + new + l[ec:]
        else:
            first = lines[sr - 1][:sc]; last = lines[er - 1][ec:]
            lines[sr - 1:er] = (first + new + last).split("\n")
    return "\n".join(lines)



def read(p):
    with open(os.path.join(ROOT, p), encoding="utf8", newline="") as f:
        return f.read()


def left(p):
    """The lines of a file the rename rules would still change (strings and text a person reads only)."""
    text = read(p)
    new = conv_py(text) if p.endswith(".py") else conv_web(text)
    if new == text:
        return []
    a, b = text.split(chr(10)), new.split(chr(10))
    return [f"{p}:{i + 1}: {x.strip()[:120]}" for i, (x, y) in enumerate(zip(a, b)) if x != y]


def files():
    pats = ["frontend/index.html", "map/index.html", "map/config.js", "frontend/help/**/*.html", "frontend/tools/*.html",
            "frontend/tools/*.js", "landing/*.html", "backend/*.py"]
    out = []
    for pat in pats:
        out += [os.path.relpath(x, ROOT).replace(os.sep, "/") for x in glob.glob(os.path.join(ROOT, pat), recursive=True)]
    return sorted(set(out))


FILES = files()
ok("the scan reaches the app, the map, both guides, the Tools page and the back end",
   all(x in FILES for x in ("frontend/index.html", "map/index.html", "frontend/help/index.html",
                            "frontend/help/technical/index.html", "frontend/tools/route-check.html",
                            "backend/route_best.py", "backend/working.py")) and len(FILES) > 60, len(FILES))
LEFT = []
for _f in FILES:
    LEFT += left(_f)
ok("GONE: no string a person reads says busy hours / busy-hour(s) / busy band any more (0 left)", not LEFT, chr(10).join(LEFT[:12]))
# the rules do catch the old words (so the check above would fail on the old code)
_py = 'x = "Busy-hours road in use (weekdays)"' + chr(10)
_old = ['title = "Busy-hour times"', "'Used in busy hours only'", "<li>Time, busy hours and carbon</li>",
        'x = f"Busy hours: Alt {n}"', "in two fixed busy bands", "<strong>busy-hours road</strong>"]
ok("the rules find every old form (hyphenated, plural, capital, band)",
   all(conv_web(s) != s for s in _old) and conv_py(_py) != _py)
ok("...and leave names alone (paths, anchors, keys, layer names, a comment)",
   all(conv_web(s) == s for s in ["fetch(`${API}/busy-hours`)", '<a href="#t1-busy-hours">x</a>', "map.getLayer('busy-hours-at')",
                                  "const k = c.busy_hours;", "// busy hours in a comment"]))

# ---- the new words, where John decided ----
FE, MAP, UG, TG = read("frontend/index.html"), read("map/index.html"), read("frontend/help/index.html"), read("frontend/help/technical/index.html")
BR, RAR, WK = read("backend/route_best.py"), read("backend/route_analysis_render.py"), read("backend/working.py")
ok("Q1: the app says Peak hours / Peak-hour times / Peak-hour road",
   "Peak hours: Alt" in FE and "Peak-hour times" in FE and "Peak-hour road" in FE and "the peak-hour times for" in FE)
ok("Q1: the rule, the file and the Working list say it too",
   '"Peak hours"' in BR and 'LINE_BUSY = "peak hours"' in BR and "Peak-hour times" in RAR and '"name": "Peak-hour times"' in WK)
# NARROWED 3 Dec 2026 (main 239869d, the lines language S1, PR #368): the key's row now reads 'Lorries at set hours only',
# John's words for it; the check keeps that no old word is in the key
ok("the public map's key says 'Lorries at set hours only' and never 'Used in busy hours only'",
   "'Lorries at set hours only'" in MAP and "Used in busy hours only" not in MAP)
ok("Q2: the two windows are the peak-hour window, in the guide and the technical guide",
   "peak-hour window" in TG and "busy band" not in TG)
ok("Q3: 'Busiest hour' at a gate stays (Dashboard, Simulation fold, guide)",
   FE.count("Busiest hour") >= 6 and "Busiest hour at each gate" in UG)
ok("Q4: the Simulation's gate table column is 'Busiest hour', no 'Peak hour' column left",
   'className="num">Busiest hour</th><th scope="col">Queue from' in FE and 'className="num">Peak hour</th>' not in FE
   and "Gate, Lorries, Busiest hour, Queue from" in UG and "Gate, Lorries, Peak hour" not in UG)
ok("Q5: the guide says once that the two windows are fixed and the no-delivery peak bands are the scheme's",
   UG.count("these two windows are fixed; the no-delivery peak bands in Configuration are typed by your scheme") == 1)
ok("the anchors and the addresses stay", 'id="ug-busy-hours"' in UG and 'id="t1-busy-hours"' in TG and "/api/busy-hours" in TG
   and "'busy-hours-at'" in MAP)

print()
for f in FAIL:
    print("  FAIL", f)
print(f"{chr(10)}{PASS} passed, {len(FAIL)} failed")
sys.exit(1 if FAIL else 0)
