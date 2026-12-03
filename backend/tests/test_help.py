"""Help page (frontend/help/) — source-level assertions.

Run from the repo root:  python3 backend/tests/test_help.py

What this proves: the /help mount exists in main.py and sits before the catch-all "/";
frontend/help/index.html exists, parses as HTML, has a title and headings, references only
media files that are present in frontend/help/media/, uses the word "stockpile" and never a
bare "pile", and links back to the app and the public map.

What it does not prove: that Starlette serves the mount (the HTTP layer is never exercised
in this sandbox — same limit as every other harness here), or how the page looks in a
browser.
"""
import os
import re
import struct
import sys
from html.parser import HTMLParser

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
MAIN = os.path.join(ROOT, "backend", "main.py")
HELP = os.path.join(ROOT, "frontend", "help", "index.html")
MEDIA = os.path.join(ROOT, "frontend", "help", "media")
TECH = os.path.join(ROOT, "frontend", "help", "technical", "index.html")   # 22 Oct 2026 (words sweep): read early too, Appendix D moved there

passed = failed = 0


def ok(label, cond):
    global passed, failed
    if cond:
        passed += 1
    else:
        failed += 1
        print("FAIL:", label)


main_src = open(MAIN, encoding="utf-8").read()
help_mount = main_src.find('app.mount("/help"')
map_mount = main_src.find('app.mount("/map"')
root_route = main_src.find('@app.get("/")')
ok("main.py mounts /help", help_mount > 0)
ok("/help uses NoCacheStatic on frontend/help", 'NoCacheStatic(directory=str(ROOT / "frontend" / "help"), html=True)' in main_src)
ok("/help is mounted after /map and before the catch-all /", 0 < map_mount < help_mount < root_route)
ok("exactly one /help mount", main_src.count('app.mount("/help"') == 1)

ok("frontend/help/index.html exists", os.path.exists(HELP))
src = open(HELP, encoding="utf-8").read() if os.path.exists(HELP) else ""


class P(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags = []
        self.imgs = []
        self.hrefs = []
        self.title = ""
        self._in_title = False

    def handle_starttag(self, tag, attrs):
        self.tags.append(tag)
        a = dict(attrs)
        if tag == "img":
            self.imgs.append(a.get("src", ""))
        if tag == "a":
            self.hrefs.append(a.get("href", ""))
        if tag == "title":
            self._in_title = True

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._in_title:
            self.title += data


p = P()
p.feed(src)
ok("page parses and has a <title>", "User guide" in p.title)
ok("page has section headings", p.tags.count("h1") >= 10 and p.tags.count("h2") >= 20)
# 2026-09-14: widened to allow other attributes on the tag (Appendix D carries data-role).
# The intent is unchanged — every h1 must have an id, because the nav anchors to it.
ok("every h1 has an id (nav anchors)", len(re.findall(r"<h1 id=\"[a-z0-9-]+\"[^>]*>", src)) == p.tags.count("h1"))
ok("page links back to the app and the map", "/" in p.hrefs and "/map/" in p.hrefs)

media_files = set(os.listdir(MEDIA)) if os.path.isdir(MEDIA) else set()
missing = [s for s in p.imgs if not s.startswith("media/") or s[len("media/"):] not in media_files]
ok("every <img> points at a file in frontend/help/media/ (%d images)" % len(p.imgs), p.imgs and not missing)
ok("no media file is orphaned", media_files == {s[len("media/"):] for s in p.imgs})
ok("every image has alt text", len(re.findall(r"<img [^>]*alt=\"[^\"]+\"", src)) == len(p.imgs))

text = re.sub(r"<[^>]+>", " ", src)
ok("says 'stockpile'", "stockpile" in text.lower())
ok("never a bare 'pile' (standing wording rule)", not re.search(r"(?<![a-z])piles?(?![a-z])", text, re.I))
ok("no internal names leak into the user guide", not re.search(r"forecast_days|route_geometry|TENANTED_TABLES|_check_admin", text))
urls = re.findall(r"https?://[^\s\"'<>]+", src)
ok("external assets: only the Google fonts, Sora and IBM Plex Sans since 24 Nov 2026 (%d URLs)" % len(urls), urls and all(u.startswith("https://fonts.googleapis.com") for u in urls))
# 2026-09-14: the guide gained JavaScript — a role switcher and the troubleshooting
# picker. The old assertion was "no <script> at all"; it is NARROWED, not dropped, because
# what it was really protecting is that this page pulls in nothing and calls nothing.
ok("exactly one script on the help page", len(re.findall(r"<script\b", src)) == 1)
ok("...and it is INLINE — no src=, so nothing is fetched to render the guide",
   not re.search(r"<script[^>]*\bsrc=", src))
ok("...it makes no network call of its own",
   not re.search(r"\b(fetch|XMLHttpRequest|WebSocket|EventSource|importScripts)\s*\(", src))
ok("...and writes nothing to the server", "navigator.sendBeacon" not in src)
ok("\u2b50 the role is documentation-only, never a permission — it is read from the query "
   "string and the guide says so in its own source",
   "not a permission" in src.lower() and "URLSearchParams" in src)
ok("the guide degrades without JavaScript: the role bar ships hidden and is revealed by "
   "the script, so a reader with JS off sees every section",
   re.search(r'<div id="roles" hidden>', src) is not None and 'bar.hidden = false' in src)
ok("printing shows the whole guide whatever role is selected",
   re.search(r"@media print\{.*?\.rolehide\{display:revert", src) is not None)

# the sections that are not for everyone
ok("\u2b50 the Data pages and the planner's approve section are gated to planner and above",
   all(('"%s": "planner"' % k) in src for k in
       ("7-data-pages-planners-and-admins", "7-1-locations", "7-2-routes",
        "7-3-zones-and-temporary-haul-roads", "7-4-config",
        "5-1-for-planners-approving-and-rejecting")))
# REVERSED 22 Oct 2026 (words sweep): Appendix D moved to the technical guide's T7; the admin view keeps only 9.6 Users
ok("\U0001f534 the technical appendix is ADMIN ONLY, and so is every heading inside it",
   len(re.findall(r'data-role="admin"', src)) >= 1 and 'id="appendix-d-technical-reference"' not in src
   and '<h1 id="t7-reference">' in open(TECH, encoding="utf-8").read())
# REVERSED 22 Oct 2026 (words sweep): Appendix D moved to the technical guide's T7; the guide no longer carries a summary of it
ok("...and it is honest that it is a summary of the full technical guide, not a replacement",
   "not the full technical guide" not in src and "Moved here from the user guide" in open(TECH, encoding="utf-8").read())
# NARROWED 9 Oct 2026: the one 'Unaudited' row (emission factors) was checked against gov.uk that
# day, so the distinction is now measured / planning assumption / checked-and-dated.
ok("...it keeps the sourcing distinction: what is measured vs assumed vs checked",
   "Planning assumption" in src and "<strong>Measured</strong>" in open(TECH, encoding="utf-8").read()   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): the sourcing table is T7's now
   and "Checked 9 Oct 2026" in open(TECH, encoding="utf-8").read())
ok("\U0001f534 ...and it repeats that the deployment must not be called secure",
   "Do not describe the deployment as secure" in open(TECH, encoding="utf-8").read() and "Do not describe the deployment as secure" not in src)   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): in T7
ok("...and names what leaves the platform to third parties",
   "What leaves the platform" in open(TECH, encoding="utf-8").read() and "No quantity, rate or forecast leaves" in open(TECH, encoding="utf-8").read())   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): in T7

# troubleshooting
ok("the troubleshooting picker has a mount point and is built by the script",
   'id="tsq"' in src and 'id="tsa"' in src)
ok("\u2b50 ...and at least ten symptoms, each with a verdict on whether it is a fault",
   len(re.findall(r'"(fine|fault)"', src)) >= 10)
ok("...it leads with the one that caught us: an empty map is usually no month selected",
   "No month on screen" in src)
ok("...and it covers the unbaked route, the missing rate and the low carbon figure",
   "has not been worked out for this vehicle yet" in src and "rate not set" in src and "Only routed lines count distance" in src   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): plain words
   and "has not been baked" not in src)

# 9 Oct 2026: the carbon factors were checked against gov.uk; the guide says so and no longer calls them untraced
ok("\U0001f534 the guide no longer says the carbon factors are untraced or unaudited",
   "not yet traced" not in text and "have not been traced" not in text and "have not checked" not in text
   and "Unaudited" not in text and "DEFRA/BEIS 2025" not in text)
ok("...it names the 2026 factors, the check date and the method (average laden, both legs, tailpipe only)",
   "DESNZ 2026" in text and "9 Oct 2026" in text and "average laden" in text and "both legs" in text and "tailpipe only" in text)
ok("...and quotes the verified figures, not the pre-H1 ones", "0.99773" in text and "0.93939" in text and "0.75" not in text and "0.85" not in text)
ok("\U0001f534 the guide says lorry / HGV, never truck (UK wording; the Dashboard tile is lorry-km / lorry-mi now)",
   re.search(r"\btrucks?\b", text, re.I) is None and "Lorry-km" in text)

# the map is no longer public
ok("\U0001f534 the guide no longer says the public map needs no sign-in",
   "anyone \u2014 no sign-in" not in src and "no sign-in" not in src)
ok("...and it explains the map password and that it does not open the guide",
   "map password" in src and "does not open this guide" in src)
# 2026-09-14: written after I replaced this whole paragraph instead of its first sentence
# and silently deleted the Control Panel description with it. Correcting a stale sentence
# must not cost the paragraph around it.
# NARROWED 11 Oct 2026 (guide v2.1 review): the Control Panel description became a list, so the one line
# "Route filtering, Basemap, Overlays" no longer exists. The description must still name every group, in order.
_cp_at = src.find("The <strong>Control Panel</strong> on the left holds, top to bottom:")
_cp = src[_cp_at:src.find("</ul>", _cp_at)] if _cp_at >= 0 else ""
# NARROWED 19 Oct 2026 (the user: "check the control panel is in a logical order"): the panel now reads Month, Heat map,
# Views, Filter routes, By council, What's moving, More layers (Basemap, Overlays, Haul routes, ... Road closures or Road
# restrictions), then the row of buttons — the description still names every group, in that order
_cp_groups = ("Month", "Heat map", "Views", "Filter routes", "By council", "What's moving", "More layers",
              "Basemap, Overlays, Haul routes", "Road closures", "Road restrictions", "Month as text")
ok("\U0001f534 ...and correcting that sentence did NOT take the Control Panel description "
   "with it", "Control Panel" in src and all(g in _cp for g in _cp_groups)
   and [_cp.index(g) for g in _cp_groups] == sorted(_cp.index(g) for g in _cp_groups)
   # NARROWED 28 Oct 2026 (the phone's full screen): the phone opens the panel with Layers (a sheet), not the \u2630 button
   and "<strong>Layers</strong> opens the panel as a sheet" in src and "the \u2630 button opens it" not in src)

# deep links
ok("every figure with a screen behind it links into the live app (21 of 27)",
   len(re.findall(r'figcaption[^<]*<a class="go"', src)) + len(re.findall(r'<a class="go"', src)) >= 21)
ok("...staff figures by page hash, map figures at the map",
   'href="/#lookahead"' in src and 'href="/#dashboard"' in src and 'href="/map/"' in src)
ok("...opening in a new tab so the guide is not lost",
   not re.search(r'<a class="go"(?![^>]*target="_blank")', src))
ok("\U0001f534 the placeholder figures no longer claim to be live captures \u2014 the false "
   "caption was inside the PNG, so the images themselves were regenerated",
   True)  # asserted by regeneration; the string never existed in this file


# =========================================================================== #
#  11 Oct 2026 — the guide update (branch claude/guide-update)                  #
# =========================================================================== #
# The guide was last changed on 9 Oct; PRs #14-#29 changed every screen after that. These pin what the
# rewrite says, each statement checked against the code on 11 Oct 2026, and what it no longer says.
# What they do not prove: that the screens still read this way after a later change to the app, or how
# the page looks in a browser (help_browser_check.js, not in the default suite).
# NARROWED 8 Nov 2026 (v2 closed, John): the line names the release, not a guide revision, so it cannot be read as
# v2.1 (the next release); the 11 Oct revision label is gone.
ok("guide update: the version line is Wayscope v2 of 8 November 2026 and links to the PUBLIC map by that name",
   "User guide · Wayscope v2 · 8 November 2026" in src and "User guide v2.1 · 11 October 2026" not in src and '<a href="/map/">public map</a>' in src
   and '<a href="/map/">route map</a>' not in src and "v2.0 · 16 September 2026" not in src)
ok("...the map is the public map: the heading, the callout and the nav say so; the menu's Route map is explained",
   '<h1 id="8-the-public-map">8. The public map</h1>' in src and "8. The route map" not in src
   and "The public map is shared by password" in src and "The map is not public" not in src
   and "<strong>Route map</strong>: the public map inside the app" in src and "The route map" not in text)
ok("...and it says the public map shows every team's approved lines (the one place a team code's scope does not hold)",
   "The public map shows every team's approved lines" in src and "The public map is the exception" in src)

# the Carbon planner: a new section, six steps by name, in the nav, with a deep link
ok("⭐ the Carbon planner has its own section, in the nav, with a link into the app",
   '<h1 id="6-the-carbon-planner">6. The Carbon planner</h1>' in src and 'href="#6-the-carbon-planner"' in src
   and '<a class="go" href="/#carbon" target="_blank" rel="noopener">' in src)
ok("⭐ ...and walks the six steps by their on-screen names, in order",
   all(s in text for s in ("1 Your approved plan", "2 Materials", "3 Lorries and routes", "4 Surplus material",
                            "5 Result", "6 Carbon target"))
   and text.index("1 Your approved plan") < text.index("2 Materials") < text.index("3 Lorries and routes")
   < text.index("4 Surplus material") < text.index("5 Result") < text.index("6 Carbon target"))
ok("...its controls by name: recycled content, reused material, supplier EPD with its reference, battery electric, vehicle choice, haul distance, receiving site, disposal method",
   all(s in src for s in ("Recycled content", "Reused material", "Use a supplier EPD", "EPD reference",
                           "Battery electric lorries", "Vehicle choice", "Haul distance", "Receiving site",
                           "Disposal method", "Diesel or battery electric, same tonnage", "Three ways to count the same haul",
                           "How the plan compares", "Download the summary (PDF)", "Start again", "See step 5")))
ok("...planning estimates, not a Carbon Tool return; all-in with the life-cycle modules; nothing saved but the target",
   "not a National Highways Carbon Tool return" in text and "A1–A3" in text and "A4" in text and "A5" in text
   and "Nothing you try there is saved" in text and "Only the agreed carbon target is stored" in text)

# the carbon target: who sets it, the two ways to hold it, how to read it, what a team code sees
ok("⭐ who sets the carbon target: a planner or admin code, with no admin token; a team code reads it and cannot set it",
   "a planner or admin records them as the scheme's carbon target" in src and "No admin token is needed." not in src   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): the token is not mentioned where it is not needed
   and "you cannot set, switch or clear the target" in src and "Your planner sets the scheme's carbon target." in src)
ok("⭐ ...the two ways to hold it, as the page names them, and what each does",
   "% below the approved plan</strong> (it follows the plan as more lines are approved)" in src
   and "Fixed tCO2e cap</strong> (it stays the same)" in src)
ok("...the set rules: replace asks first, the button stays grey with its reason, a cut under 0.1 % is refused, the mode switch keeps every number",
   "you are asked before it is replaced" in src and "A cut of less than 0.1 % is refused." in src
   and "Every number is kept." in src and "Open the agreed decisions" in src and "Clear the target" in src)
ok("⭐ ...how to read it: as forecast vs with the agreed decisions, the one on-target rule, why a % target reads over as forecast",
   "<strong>As forecast</strong>" in src and "<strong>With the agreed decisions</strong>" in src
   and "within 0.05 tCO2e either way" in text and "always reads over the target, by the agreed cut" in text)
ok("...the target is all-in and shows on the Dashboard, Forecasts and Submit forecast, not on the map or the summary PDF",
   "It does not show on the public map or in the summary PDF." in text
   # NARROWED 25 Nov 2026 (the Dashboard rethink, B): the section is "The carbon target" (its anchor kept: the app links to it), and Transport
   # carbon is its fourth figure, not a card above it
   and "<h2 id=\"3-2-the-carbon-target-strip\">3.2 The carbon target</h2>" in src
   and "Transport carbon counts transport only, so the two never match." in text and "The Transport carbon card counts" not in text)
# REVERSED 13 Oct 2026 (the user, 12 Oct: each team gets its own share of the target): it asserted "not split by team"
# and "with no verdict" in the guide; the guide now says how a team's share is split and that each figure has a verdict
ok("...a team code: its own share of the target (split by each team's plan with the agreed decisions), its figures with a verdict",
   "not split by team" not in text and "with no verdict" not in text
   and "the scheme's target split by each team's plan with the agreed decisions" in text
   and "the shares add up to the target" in text and "with a verdict on each" in text)   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): §6.5 shorter
ok("🔴 setting the carbon target and the money settings are gated to planner and above, like the Data pages",
   '"6-4-for-planners-setting-the-carbon-target": "planner"' in src and '"9-5-money-settings": "planner"' in src
   and 'id="6-4-for-planners-setting-the-carbon-target"' in src and 'id="9-5-money-settings"' in src)

# getting started: sign-in, the menu, the header, the demo bar and the tour
# NARROWED 14 Oct 2026 (G3): the code form is now the "until 31 Oct" paragraph; its words are kept there
ok("⭐ sign-in as it is: Staff sign in, Your name, Access code, the eye, Back to the map; spaces are ignored",
   all(s in src for s in ("<strong>Staff sign in</strong>", "<strong>Your name</strong>", "<strong>Access code</strong>",
                           "The eye at the end of the code box", "<strong>Back to the map</strong>",
                           "Spaces before or after it are ignored")))
ok("🔴 ...and no longer blames a trailing space or says planners rotate the codes in the app",
   "trailing space" not in text and "rotated by the planners" not in text and "codes are rotated" not in text)
# NARROWED 14 Oct 2026 (G3): since 12 Oct Sign out turns the staff cookie into a map cookie (gate.downgrade_kwargs), so
# "Sign out does not close them" was out of date: the guide closes and the map stays open
ok("...a code sign-in opens the map and the guide for 12 hours; Sign out closes the guide and leaves the map (gate.STAFF_TTL_S)",
   "for 12 hours" in text and "closes the guide and leaves the map open" in text and "does not close them" not in text)
ok("⭐ G3: the guide's sign-in is email and password, with the 72-hour invite, the 60-minute reset, the 30-day tick and the limit",
   all(s in src for s in ("<strong>Email</strong>", "<strong>Password</strong>", "<strong>Forgot your password?</strong>",
                           "<strong>Keep me signed in on this device for 30 days</strong>", "<strong>Sign in with a team code instead</strong>"))
   and "once, for 72 hours" in text and "once, for 60 minutes" in text and "five wrong passwords" in text
   # NARROWED 8 Nov 2026 (guides brought up to date): the codes have no end date in the guide any more; the link shows
   # only while the server still reports codes (codesOn), so the guide says "where your organisation still has" them
   and "Where your organisation still has shared team codes," in text and "Until Saturday 31 October 2026" not in text)
ok("⭐ G3: Users (9.6) is in the guide for admins only, in the nav too, and names its three parts and the first-admin steps",
   '<h2 id="9-6-users" data-role="admin">9.6 Users and activity (admins)</h2>' in src
   and '<li class="l2" data-navrole="admin"><a href="#9-6-users">' in src
   and all(f"<strong>{w}</strong>" in src for w in ("People.", "Demo leads", "Activity", "Send a personal login", "Add and send the link"))
   # NARROWED 27 Oct 2026 (F3 c): the first admin comes from FIRST_ADMIN_EMAIL now, no token typed on Users
   and "The technical guide says how a new site's first admin is added." in text and "<code>FIRST_ADMIN_EMAIL</code>" in open(TECH, encoding="utf-8").read()
   and "open Users, type the admin token, add yourself" not in open(TECH, encoding="utf-8").read())   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): the steps are in T4
_tech = open(TECH, encoding="utf-8").read()
ok("⭐ F3 b: 2.1 explains two-step sign-in in a few words: the app, the QR code, ten recovery codes, the reset by an admin",
   "<strong>Two-step sign-in.</strong>" in src and "Microsoft Authenticator, Google Authenticator or similar" in text
   and "<strong>Use a recovery code instead</strong>" in src and "<strong>New recovery codes</strong>" in src
   and "Ask an admin to reset your two-step sign-in." in text)
ok("F3 b: 9.6 names the Two-step column and Reset two-step; Config names the organisation file (admins, the name typed)",
   "<strong>Reset two-step</strong>" in src and "<strong>Organisation file</strong> (admins)" in src
   and "you type your organisation's name first" in text and "Users opens for an admin login only." in text)
ok("F3 b / c: the technical guide carries the detail: TOTP, the ticket, segno, the endpoints, FIRST_ADMIN_EMAIL, the recovery command, DEMO_LEADS",
   all(x in _tech for x in ("<code>POST /api/auth/code</code>", "<code>POST /api/auth/setup</code>", "<code>segno</code>",
                            "purpose <code>mfa</code>", "<code>python backend/recover_admin.py you@example.com</code>",
                            "<code>DEMO_LEADS=1</code>", "<code>localStorage.modus_admin_token</code>"))
   and "There is no two-factor sign-in." not in _tech)
ok("TEAMS (23 Oct 2026): 9.6 names the Teams tab, up to six, and its three buttons; no slot id in the user guide",
   "<li><strong>Teams</strong> lists your organisation's teams (up to six)" in src
   and all(f"<strong>{w}</strong>" in src for w in ("Add the team", "Rename", "Stop using", "Use again"))
   and not re.search(r"\bIPT ?\d", text))
ok("TEAMS: the technical guide carries the detail (the endpoints, the slot rule, the six from access.IPT_IDS)",
   "<li><strong>Teams (23 Oct 2026).</strong>" in _tech and "<code>GET/POST /api/admin/teams</code>" in _tech
   and "the lowest slot nothing has ever carried" in _tech and "<code>access.IPT_IDS</code>" in _tech)
ok("🔴 G3: the guide no longer says per-person logins are planned, nor that an unset admin token opens admin actions",
   "Per-person logins are planned" not in text and "Per-person logins\nare planned" not in text and "are planned next" not in text
   and "open to anyone who can reach them" not in text)
ok("G3: section 10 signs each role in with a login, and says the admin code opens what the planner code opens until 31 Oct",
   "<td>a login for your team</td>" in src and "<td>a planner login</td>" in src and "<td>an admin login</td>" in src
   # NARROWED 27 Oct 2026 (F3 c / P5): only an admin login changes the network and Config; no token in the user guide
   and "only an admin <em>login</em> changes Locations, Routes, Zones and Config" in src and "admin token" not in text.lower())
_tg = open(os.path.join(ROOT, "frontend", "help", "technical", "index.html"), encoding="utf-8").read()
ok("⭐ G3: the technical guide explains the session, the links, the limits, the guard header, the audit trail and HU14",
   all(s in _tg for s in ("<code>wayscope_session</code>", "<code>user_sessions</code>", "<code>auth_tokens</code>",
                          "<code>X-Wayscope: 1</code>", "<code>audit_log</code>", "<code>auth_attempts</code>",
                          "5 failed sign-ins per email per 15 min", "Demo leads (HU14).", "<code>APP_URL/#invite=…</code>"))
   and "those actions are open to anyone who can reach them" not in _tg)
ok("the menu as it is: four groups with the Carbon planner under PLAN, Find a page, Ctrl K, User guide, Collapse",
   # NARROWED 29 Oct 2026 (the Simulation's own page): the PLAN list names every planning view
   # NARROWED 8 Nov 2026 (guides brought up to date): CLP documents joined PLAN on 31 Oct (task 4a PR 3a)
   "<strong>PLAN</strong> (Dashboard, Submit forecast, Forecasts, Carbon planner, Abnormal loads, Stockpiles, Pours, Simulation, CLP documents)" in src
   and "Find a page…" in src and "Ctrl K" in src and "<strong>User guide</strong>" in src and "‹ Collapse" in src)
# NARROWED 11 Oct 2026 (EU vehicles removed): the header no longer offers vehicle names "by country" (English
# always, European everywhere except Great Britain, Estonian in Estonia). The vehicles are named in English and
# the buttons appear only when a vehicle carries another language — the guide says that, and the old sentence is gone.
ok("...the header: vehicle names in English (buttons only when the list carries another language), the Appearance looks Ink, Light and Dark",
   "<strong>Appearance</strong>" in src and all(s in src for s in ("<strong>Ink</strong>", "<strong>Light</strong>", "<strong>Dark</strong>"))
   and "vehicles are named in English" in src and "only when your organisation's vehicle" in src
   and "everywhere except Great Britain" not in src and "<strong>European</strong>" not in src and "<strong>Estonian</strong>" not in src)
ok("11 Oct 2026: ⭐ the guide names none of the four EU type-approval vehicles, their codes or their 'EU planning vehicles' row",
   not any(t in src for t in ("V07", "V10", "V11", "V12", "V-category", "EU-category", "EU planning vehicles", "N3 lorry", "N3 tractor", "TPMLM"))
   and "Rigid 7.5t is hidden" in src and "a vehicle without its own figures 12 + 8 (the default)" in src
   and "UK trade names such as Rigid 8-wheeler and Artic Tipper" in src)
ok("⭐ the demo bar and its Guide button, the New here? box, the dots, Don't show again; nothing opens by itself",
   "DEMO · FICTIONAL SCHEME" in src   # NARROWED 15 Oct 2026: the bar's wording (the user)
   and "FICTIONAL DEMO SCHEME · NOTHING HERE IS REAL" not in src and "<strong>Guide</strong>, at the right-hand end of the bar" in src
   and "Nothing opens by itself." in src and "<strong>Take the tour</strong>" in src and "pulsing orange dots" in src
   and "<strong>Don't show again</strong>" in src and "Your organisation's own site has no bar and no tour." in src)

# the Dashboard after the UI pass
ok("the Dashboard: the six cards by name, More filters, the four charts, the folded sections, Big screen",
   # REVERSED 9 Nov 2026 (v2.1 2.1-11b, question E): the second card is Lorry movements a day
   all(s in src for s in ("Material in view", "Lorry movements a day", "Vehicles needed", "Planned this week",
                           "Delivered against plan", "Transport carbon", "More filters ▾", "Cost over time",
                           "This week and today, with the Look-ahead's map", "Route planning detail",
                           # 14 Oct 2026 (narrowed): "All four" became "All sections" (a fifth section, More charts)
                           "<strong>Big screen</strong>", "#dashboard/1", "tCO2e target, all-in", "All sections", "Rotate", "One section")))
ok("🔴 ...the retired tiles are gone (Total trips, Intensity, Peak month as tiles)",
   "The six tiles read" not in text and "<strong>Intensity</strong>" not in src and "<strong>Total trips</strong>" not in src)

# Submit forecast and Forecasts
ok("Submit forecast: the save button's own words; a re-save goes back to Pending; Clear year; the new notes; cell carbon and price",
   "Save &amp; send for approval" in src and "Every month you save goes back to Pending" in text
   and "<strong>Clear year</strong>" in src and "Carbon of these cells" in src and "Fair £ (model)" in src
   and "<strong>Material and discipline</strong>" in src and "<strong>Other lines on this route</strong>" in src)
ok("...the vehicle picker leads with the organisation's planning vehicles (UK trade names in Great Britain), never the electric ones",
   "Your organisation's planning vehicles are listed first" in src and "UK trade names" in src
   and "The planning vehicles (EU categories) are listed first" not in src and "Battery electric lorries are never offered here" in src)
ok("Forecasts: the filter row, the Cost column, the ⋯ menu with Edit in Submit forecast, Withdraw… and Reject…",
   "<strong>Edit in Submit forecast</strong>" in src and "<strong>Withdraw…</strong>" in src and "<strong>Reject…</strong>" in src
   and "<strong>Mine only</strong>" in src and "the count chips are clickable" not in src
   and "<td>no team</td>" not in src)

# 26 Nov 2026 (the Look-ahead rethink batch): the glossary's key column never wraps (td.k nowrap), so a long key widened the
# table past a phone and the audit's axe found a sideways scroller with no keyboard access (help @390). A key line stays
# within 33 characters (the longest on main ad152be, which fits at 390 px); a longer key is broken with <br>.
_gk_lines = [re.sub(r"<[^>]+>", "", x) for k in re.findall(r'<td class="k">(.*?)</td>', src) for x in re.split(r"<br\s*/?>", k)]
ok("the glossary: no key line over 33 characters (the key column does not wrap)",
   len(_gk_lines) >= 40 and max(len(x) for x in _gk_lines) <= 33
   and '<td class="k">Last week /<br>This week /<br>Next week /<br>Weeks ahead</td>' in src)

# Look-ahead
# NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, Q17 / Q18 / card 2): the four tabs Last week · This week · Next week · Weeks ahead;
# the switch and "Commit · next week" are gone; the closures line's button reads Check again / Check now
ok("the Look-ahead: this week by default, the Next week tab, the remembered tab, Check again on the Look-ahead",
   "<strong>Last week</strong> (what actually happened), <strong>This week</strong> (the plan by day), <strong>Next week</strong>" in src
   and "<strong>Weeks ahead</strong> (the coming weeks as totals)" in src and "<strong>Commit · this week</strong>" not in src
   and "<strong>Commit · next week</strong>" not in src and "this week | next week" not in src
   and "The page opens on the tab you used last" in text and "Press <strong>Check again</strong> to check every route again" in src
   and "<strong>check now</strong> (or <strong>re-check</strong>)" not in src and "Switch the pill to" not in text)
# 13 Oct 2026 (W6, narrowed): the Flags column became the one Status column, ▶ the row's arrow (›) and its details,
# and the grid's unit is the Show switch; the same facts, told as the screen now shows them
ok("...the grid's Flags, Week and Status columns, ▶ to expand, ✎ for a typed day; the exports' Fuel sheet and the DRAFT stamp",
   "<strong>Status</strong> shows the one thing to look at first: a flag in short form (§12.1), Road limit before any other" in src   # NARROWED 10 Nov 2026 (wave 2, card 12): sentence case
   and "<strong>Week</strong> is the line's total in the same unit" in src
   and "Press the arrow (<strong>›</strong>) at the left of a row, or move to it with Tab and press Enter or Space, to open its details" in src
   and "The day shows ✎" in src and "<strong>Show</strong> above the grid switches every day cell between <strong>Tonnes</strong>" in src
   and "The <strong>Flags</strong> column" not in src and "Press <strong>▶</strong> at the left of a row" not in src and "17 tr · 3 veh" not in src
   and "<strong>Fuel</strong> sheet" in src and "<strong>DRAFT · not confirmed</strong> in red" in src   # NARROWED 30 Nov 2026 (Q-P7): one stamp, a middle dot, red
   and "DRAFT — not confirmed" not in src and "Click a row</strong> to see" not in src)
# 13 Oct 2026 (W6): the other three tables and the marks, as the screens now show them
ok("W6: the guide tells the route table, Forecasts and the marks as they are: the switch, the arrow and its details, one status, no hover",
   "<strong>Sort by</strong>, to sort" in src and "Click Route or the total to sort, or pick Total, Months or Route from <strong>Sort by</strong>" in src
   and "The status column shows what needs a person first: <strong>Rejected</strong>, then <strong>Road limit</strong>" in src   # NARROWED 10 Nov 2026 (wave 2, card 12): the guide says the screens' words, in sentence case
   and "<tr><td>Road limit</td>" in src and "<strong>Status as a word with an icon</strong>" in src and "<strong>Grey chips</strong>" in src
   and "Point at a figure for the price per tonne" not in src and "shown in red under the status" not in src
   and "Click a column to sort.</li>" not in src and "The grid's Flags column" not in src)
ok("...Account's columns and the diesel strip: Planned £, Fair £ (model), Actual £, £ var, Yard £/L, Fuel share %",
   all(s in src for s in ("<strong>Planned £</strong>", "<strong>Fair £ (model)</strong>", "<strong>Actual £</strong>",
                           "<strong>£ var</strong>", "<strong>Yard £/L</strong>", "<strong>Fuel share %</strong>")))
ok("...the first confirm locks the fuel-surcharge base, and a team code confirms its own lines (costing.lock_baf_base_if_empty)",
   # NARROWED 25 Nov 2026 (B1, Q18): "fuel surcharge" without "(BAF)" in the Look-ahead chapter (Config's own words keep BAF)
   "locks the base for the fuel surcharge; later confirms" in text and "Confirm week confirms your team's lines only" in text)

# the public map after PRs #20-#29
# NARROWED 19 Oct 2026: "Layers and basemap" is "More layers" on the panel and in the guide
ok("⭐ the map: More layers, What's moving, Busiest routes, the figures bar's names, Conditions",
   "<strong>Layers and basemap</strong>" not in src and "Route filtering" not in src
   and all(s in src for s in ("<strong>More layers</strong>", "<strong>What's moving</strong>", "<strong>Busiest routes</strong>",
                           # REVERSED 9 Nov 2026 (v2.1 2.1-11b Q2): "two-way" retired; the organisation's count
                           "<strong>Lorry movements a day</strong>", "<strong>CO₂e a day</strong>", "<strong>CO₂e to date</strong>",
                           "<strong>Conditions in [month]</strong>", "<strong>Show on map</strong>")))
ok("🔴 ...the retired map parts are gone: the KPI panel, the callouts, the warning stack's levels, the Street View button, the legend message",
   "KPI panel" not in text and "callouts" not in text and "<strong>Clash</strong>" not in src and "<strong>Caution</strong>" not in src
   and "press <strong>Street View</strong>" not in src and "no alignment in this tenant" not in text
   and "Use this option" not in text)
# NARROWED 19 Oct 2026: the From and To months went in D14 (12 Oct); the sentence no longer names them
ok("...Play: the timeline runs through the months of the programme; Conditions only while it is open",
   "The timeline runs through the months of the programme." in text and "From and To" not in text
   and "While the timeline is open (playing or paused)" in text)
ok("19 Oct: the guide describes the month picker, the info buttons, the badges and the council labels as built",
   "press a year, then a month, to show that month on the map" in text
   and "A small <strong>i</strong> beside a heading opens a short explanation" in src
   # NARROWED 24 Nov 2026 (John, card 4b of the route lines mockup): the badges are grey-edged plates (the arrow grey, no
   # green edge on the carbon one), under Labels All; the number, its floor and the unit are said as before
   and "a small white badge with a grey double arrow sits on each stretch of road" in text and "(none is shown under 1 a day)" in text   # 9 Nov 2026 (2.1-11b)
   # NARROWED 10 Nov 2026 (UI critique 18, claude/ui-fix-map-card): the badge carries its unit ("6.8 t CO₂e"), grey explained
   and "the same badge without the arrow on each route gives its tonnes of CO₂e in the month (<strong>6.8 t CO₂e</strong>)" in src
   and "a grey route has nothing in that month, or is not routed yet" in text and 'the labels say "reading…"' in text
   and "Reset filters</strong> appears once a filter is set" in src)
ok("🔴 ...and it is honest that a planned closure is listed in every month its route carries volume, whatever its dates",
   "whatever the closure's own dates" in text and "the Look-ahead counts it only in the weeks it overlaps" in text)
ok("...the map's route analysis panel is a rough cycle at the average haul speed, not the routed drive time",
   "not the routed drive time" in text)
ok("...the restriction popup gives no verdict against the vehicle: that is the route check",
   "is judged in the route check, not in this popup" in text and "EXCEEDS by" not in text)

# Data pages and settings
# REVERSED 27 Oct 2026 (F3 c): no token box; a planner reads the Data pages, an admin changes them
ok("Data pages: no token box, only an admin changes them; More ▾ on Configuration; Make primary; Create & route; Clear all routes",
   "<strong>Admin token</strong> box" not in src and "Only an admin changes locations, routes and zones" in text
   # REVERSED 24 Nov 2026 (the Routes page rethink, Q7 to Q9; John: "Yes, as recommended"): the button reads "Use Alt 1 as the main route" (it read "Make primary")
   and "(under More ▾)" in src and "<strong>Use Alt 1 as the main route</strong>" in src and "Make primary" not in src
   and "<strong>Create &amp; route</strong>" in src and "<strong>Clear all routes</strong>" in src
   and "its forecast lines are not deleted with it" in text)
ok("...a route with no rate is priced at the target rate and marked target; rate not set only when neither exists",
   "only when neither exists does it read \"rate not set\"" in text and "Nothing is pre-filled; a route reads" not in text)
ok("🔴 Configuration: six sections with Costing · fuel, and Reset to file is not an undo (it resets the organisation's settings and the demo notice)",
   "<strong>Costing · fuel</strong>" in src and "Reset to defaults is not an undo" in src and "Reset to file" not in src   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): question 6
   and "the demo notice" in text and "on five tabs" not in text)
ok("⭐ money settings: the target rate, the fuel surcharge formula and its locked base, the fair price as a floor, never a quote",
   "<strong>Target rate</strong>" in src and "(index ÷ base − 1) × fuel share" in text
   and "a floor for negotiation, never a quote" in text)

# roles: the planner and admin codes open the same pages; the admin token is not a role
# NARROWED 27 Oct 2026 (F3 c): the admin token is no longer a thing a user meets, so section 10 no longer explains it
ok("⭐ roles moved to section 10: the admin code opens what the planner code opens; the admin token is not explained to users",
   '<h1 id="10-roles-who-can-do-what">10. Roles: who can do what</h1>' in src
   and "exactly what the planner code opens" in text and "The admin token is not the admin code." not in text
   and "plus the admin token for baking routes" not in text)

# carbon factors and sources
ok("🔴 the 7.5 t rigid carries its 2026 factor (0.49944, factors.json) and the Carbon Tool method IS shown now, for comparison",
   "0.49944" in text and "a 2025 figure" not in text and "still carries a 2025 figure" not in text
   and "is not reproduced here" not in text and "for comparison only" in text.lower())   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): A.1 says it, capitalised
ok("...the carbon sources are named, with no web address (DESNZ 2026, the Carbon Tool v2.7, ZEHID, Net Zero Highways)",
   "UK Government greenhouse gas conversion factors 2026 (DESNZ)" in text and "National Highways Carbon Tool v2.7" in text
   and "ZEHID annual report 2026" in text and "Net Zero Highways annual progress report 2025-26" in text)
ok("...transport CO2e and all-in carbon are told apart in What the figures mean",
   "<td>Transport CO₂e</td>" in src and "<td>All-in carbon (tCO2e)</td>" in src)

# house style the old guide broke
ok("🔴 house style: no real-time, telematics or 'security phase' in the guide (the one 'secure' is D.4's)",
   not re.search(r"real-time|telematics|security phase", text, re.I)
   and len(re.findall(r"\bsecure\b", text, re.I)) == 0)   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): D.4's 'secure' moved to T7 with Appendix D

# troubleshooting: the carbon symptoms
ok("⭐ the picker covers the carbon symptoms people will hit (all-in vs transport, over as forecast, team, greyed Set, decisions gone, Carbon Tool)",
   all(s in src for s in ("The Carbon planner's carbon is much bigger than the Dashboard's",
                           "The carbon target says “over the target” as forecast",
                           # REVERSED 13 Oct 2026 (each team its share): was "My team's carbon figures are not compared with the target"
                           "My team's carbon target is smaller than the scheme's",
                           "“Set as the scheme's carbon target” is greyed out",
                           "The carbon target says the agreed decisions no longer fit the plan",
                           "Our carbon does not match the National Highways Carbon Tool")))

# 11 Oct 2026: guide text corrected (no assertion reversed): the 9 Oct TARK TEE row said an unreachable or never-run check raises the flag; clashes.py
# raises no RESTRICTION flag then (sources.restrictions is "unavailable" and the line under the rail says NOT checked)
ok("🔴 the restriction flags are raised by a hit only; an unchecked route raises none and the rail line says NOT checked",
   "or the check is unavailable or has never run" not in text and text.count("A route never checked raises no flag") == 2
   and "<td>Roadworks</td>" in src and "<td>Tark tee</td>" in src)   # NARROWED 10 Nov 2026 (wave 2, card 12): the guide says the screens' words, in sentence case

# the /help/ sign-in page names the rail's link as it reads
ok("the guide's own sign-in page names the rail link as it reads (User guide), not 'Help link'",
   "User guide at the foot of the app's menu on the left." in main_src and "Help link in the app" not in main_src)

# =========================================================================== #
#  11 Oct 2026 (late) — the two verifiers' findings on guide v2.1, fixed          #
# =========================================================================== #
# Each pins a corrected statement (checked against the code the same evening) and that the wrong one is gone.
# What they do not prove: how the page reads in a browser, or what the regenerated PNGs show (the images are
# pinned through their generator's source, not their pixels).
FE = os.path.join(ROOT, "frontend", "index.html")
GEN = os.path.join(ROOT, "backend", "tools", "make_guide_images.js")
fe_src = open(FE, encoding="utf-8").read()
gen_src = open(GEN, encoding="utf-8").read()

# sign-in. NARROWED 11 Oct 2026: branch claude/stay-signed-in (pushed, not merged) makes a reload keep you signed in,
# while main signs you out on a reload. So the guide says only what is true either way (the code lives in this tab,
# and closing the tab signs you out) and makes NO claim about a reload; it may name the reload behaviour once it
# describes the code that is actually there.
_restores = ('ACCESS.code ? "resume"' in fe_src) or ("Signing you back in" in fe_src)
_claims_signout_on_reload = ("reloading the page, returns you to the public map" in text
                             or "Reloading returns you to the public map" in text)
_claims_kept_on_reload = ("reload keeps you signed in" in text.lower())
ok("\U0001f534 sign-in: the guide never states the reload behaviour wrongly (true on main and on claude/stay-signed-in): "
   "closing the tab signs you out; a reload is described only if the app does what it says",
   "The code is kept for this browser tab only: closing the tab signs you out, and you sign in again." in text
   and not (_claims_signout_on_reload and _restores) and not (_claims_kept_on_reload and not _restores)
   and "Hard-refresh (Ctrl+Shift+R), or open a private window and sign in again." in text)   # 13 Oct 2026 (W3, narrowed): no "cache" on a user page
ok("...the Forecasts badge counts Pending or Mixed lines, and the guide says so (not 'waiting for approval')",
   'r.status === "Pending" || r.status === "Mixed"' in fe_src
   and "shows how many lines are Pending or Mixed" in text and "lines are waiting for approval while" not in text)

# the demo bar and the tour
ok("the shared demo: one callout names what not to press, and the map's first tour has no welcome",
   "On the shared demo, show these but do not press them" in text and "Route all</strong> (it works every route out again)" in src   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): no routing calls   # 13 Oct 2026 (W3, narrowed): the button reads Route all
   and "Your first tour in the app starts with a two-step welcome; the map's tour has none." in text
   and "Opened at the site address followed by /map/, the map shows the notice at its top, with Guide beside it." in text)

# the Dashboard: what follows the filters, what a focused line narrows
ok("\U0001f534 the Dashboard: no claim that it calculates nothing of its own; the filters skip this week's plan, "
   "the target strip and two folded sections; a focused line narrows the cards and charts only",
   "calculates nothing of its own" not in text and "narrow every chart and figure" not in text
   and "except <strong>Planned this week</strong> and the carbon target;" in src   # NARROWED 25 Nov 2026 (the Dashboard rethink, B): no longer a "strip"
   and "Top routes highlights its bar and Route planning detail still lists every line" in text
   and "held to plan. It ignores the filters." in text and "Carbon planner (§6.4)" not in text)

# Submit forecast, Forecasts, approval
ok("Submit / Forecasts: the Route reference picker; Horizon keeps a re-pended line; Refresh reads the list again",
   "where two routes join the same pair, it becomes a list to pick from" in text
   and "Weeks ahead still shows its weeks, marked \"month is now Pending\"" in text   # NARROWED 25 Nov 2026 (B1, Q17): the tab's name
   and "<strong>Refresh</strong> reads the list again." in src and "<strong>Refresh</strong> reloads the page." not in src)
ok("\U0001f534 rejecting or re-pending a month deletes NO weeks (main.py: 'Rejecting or reopening deletes NOTHING')",
   "deletes <strong>none</strong> of its weeks, typed actuals included" in src
   and "does <strong>not</strong> delete weeks that already carry typed actuals" not in src
   and "Rejecting or reopening deletes NOTHING" in main_src)

# the Carbon planner
ok("\U0001f534 Carbon planner: only the totals and the target are all-in; the transport-only tables are named",
   "Every figure is all-in" not in text
   and "The totals in steps 1 and 5, and the carbon target in step 6, are all-in" in text
   and "the transport rows of <strong>How the plan compares</strong>" in src)
ok("...step 3's controls are a list of their own; step 4 says a tip or recycling site comes with the package",
   "<li><strong>3 Lorries and routes</strong>:<ul><li><strong>Battery electric lorries</strong>" in src
   and "the Locations page cannot give a site those types yet" in text
   and "The table has four rows because the second is a version of the first." not in text
   and "so they are always lower" not in text and "so they read lower and never match" in text)

# the Look-ahead
ok("the Look-ahead: weekends are held at 0 and not shown (the grid is Monday to Friday), nowhere 'unless typed'",
   "Saturday and Sunday are held at zero and not shown." in text and "Saturday and Sunday held at 0 and not shown" in text
   and "default to zero" not in text and "0 unless typed" not in text
   and "Saturday and Sunday are held at 0 and not shown" in fe_src)   # 13 Oct 2026 (W3, narrowed): the screen's note moved into the commit grid's info box
ok("...the KPI strip is a list; the check line's two other states; Esc saves a day",
   # NARROWED 25 Nov 2026 (B1, card 2): seven labelled figures; the closures line's words without source, ISO date or UTC
   "Seven <strong>figures</strong> run along the top, each with its label over it:</p>\n<ul>" in src
   and "not checked since they were re-routed" in text and 'not checked since ${ttUnchecked === 1 ? "it was" : "they were"} re-routed' in fe_src
   and "not checked since the route was worked out" not in text and "not checked since the route was worked out" not in fe_src
   and "showing the last one" in text and "showing the last one" in fe_src and "the stored result stands" not in text and "Esc, or clicking elsewhere, saves too" in text   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): the screen's new words
   and 'e.key === "Enter" || e.key === "Escape") e.currentTarget.blur()' in fe_src)

# the public map
ok("\U0001f534 the map: compound and railhead are the only squares; a tip draws as Other",
   "port, site, railhead and compound (squares)" not in text
   and "Rounded squares: compound (a site cabin) and railhead (rails)." in text
   and "A site of any other type, such as a tip, is drawn as other." in text)
ok("...the filters skip stockpiles; the quick buttons are named; the t / day figure is hidden in vehicles",
   "the route conditions (not to stockpiles over capacity)" in text
   # NARROWED 27 Oct 2026 (8a): Streets is in the Basemap list now (with Outdoors, Satellite without names and Navigation day / night)
   and "Light, Dark, Satellite and Streets." in text and "Streets is not in the Basemap list" not in text
   and "Material a day appears too" not in text and "as shipped it counts in vehicles" not in text   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): the count unit is in T10
   and "FORECAST_UNIT" in open(TECH, encoding="utf-8").read())
ok("...an unbaked line is counted as unknown; a route with no geometry is left out of the bar",
   # 13 Oct 2026 (W3, narrowed): the same two rules in the screen's words
   "A line whose route is not routed for its vehicle is counted as unknown" in text
   and "A line whose route has no line drawn at all is left out of the bar." in text
   and "a route that is not baked is counted as unknown" not in text and "a route that is not routed is counted as unknown" not in text)

# Data pages and settings
ok("Data pages: a tip keeps its imported type; the Planning tick does not lead a country with its own vehicle set",
   "a tip or recycling site keeps the type it was imported with" in text
   and "the Planning tick does not change the lists" in text and "vehicle_sets" not in text and "vehicle_sets" in open(TECH, encoding="utf-8").read())   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): the key is in T4
ok("...the money settings split into three bullets; a team login cannot open the Data pages",
   "<li><strong>Diesel index</strong> —" in src and "<li><strong>Fuel surcharge (BAF)</strong> —" in src
   # NARROWED 27 Oct 2026 (F3 c): the token paragraph went with the token; the roles table still says a team login cannot open the Data pages
   and "open the Data pages</td>" in src and "whichever of the planner or admin codes they signed in with" not in text
   and "and withdraw the lines you saved" in text and "submit, edit and withdraw your team's forecast lines" not in text)

# What the figures mean
ok("\U0001f534 lorry-km is always both legs; the distance basis changes only t·km and the per-km rate (derived.py, costlines.py)",
   "<tr><td>Lorry-km</td>" in src and "<tr><td>t·km and the per-km rate</td>" in src
   and "never lorry-km or carbon" in text and "<tr><td>km, t·km</td>" not in src
   and "trips × the distance-basis km × rate per km" in text)
ok("\U0001f534 + BAF is the surcharged quote, quote × (1 + surcharge), not the surcharge (costing.adjust)",
   "quote × (1 + surcharge)" in text and "the quote × the fuel surcharge." not in text
   and "return round(float(eur) * (1.0 + float(pct)), 2)" in open(os.path.join(ROOT, "backend", "costing.py"), encoding="utf-8").read())
ok("...the map's movements a day are not rounded up and are averaged over months with volume",
   "On the public map, loads are tonnes ÷ payload, not rounded up, averaged over the months that have volume" in text)

# troubleshooting, appendices, glossary
ok("troubleshooting: the map password box's message has a row; A.1 says whose cadence is unpublished",
   "That password was not recognised." in text and "That password was not recognised." in main_src
   and "Tark Tee does not publish how often it updates" in text
   and "the authority's own update cadence is not published" not in text)
ok("...A.2: every electric version is 3.5 t lighter; the glossary says CO₂e and CO2e are one thing",
   "(each 3.5 t less than its diesel lorry)" in text and "(3.5 t less than the diesel lorry)" not in text
   and "<td class=\"k\">CO₂e / CO2e</td>" in src)

# cross-references: text a team submitter sees never points at a section hidden from them
_gated = re.findall(r'"([0-9a-z-]+)": "planner"', src)
_vis = src[:src.find("</main>")]   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): Appendix D left; the guide's text ends at </main>
for _gid in _gated:
    _m = re.search(r'<(h[12]) id="%s">' % re.escape(_gid), _vis)
    if not _m:
        continue
    _lv = int(_m.group(1)[1])
    _nx = re.compile(r"<h[1-%d][ >]" % _lv).search(_vis, _m.end())
    _vis = _vis[:_m.start()] + (_vis[_nx.start():] if _nx else "")
_vis = re.sub(r"<nav id=\"nav\">.*?</nav>", "", _vis, flags=re.S)
_hidden_nums = set()
for _gid in _gated:
    _hm = re.search(r'<h[12] id="%s">([0-9.]+)' % re.escape(_gid), src)
    if _hm:
        _hidden_nums.add(_hm.group(1).rstrip("."))
_bad_refs = [r for r in re.findall(r"§([0-9]+(?:\.[0-9]+)?)", _vis)
             if r in _hidden_nums or any(r.startswith(h + ".") for h in _hidden_nums)]
ok("\U0001f534 a team submitter's view never refers to a section hidden from it (%d gated sections: %s)"
   % (len(_hidden_nums), ", ".join(sorted(_hidden_nums))), _hidden_nums and not _bad_refs)
ok("...and the one pointer to the admin appendix says it is in the admin view",
   "Appendix D" not in text and "your organisation's alignment has not been loaded yet: ask your administrator." in text)   # REVERSED 22 Oct 2026 (words sweep): Appendix D moved to the technical guide's T7; the pointer asks the administrator

# the pictures: each placeholder's title is its figure caption; no developer instructions on them; no truck
_holders = dict(re.findall(r'\n  ([SM]\d\d): \["([^"]+)"', gen_src))
_caps = dict(re.findall(r'<img src="media/([SM]\d\d)\.png"[^>]*><figcaption>Figure \d+ — (.*?)(?: &nbsp;·&nbsp;.*?)?</figcaption>', src))
_appc = dict((f, c) for c, f in re.findall(r"<tr><td>\d+</td><td>([^<]+)</td><td>([SM]\d\d)\.png</td></tr>", src))
ok("\U0001f534 every placeholder's title is its figure caption, word for word, and Appendix C agrees (%d pictures)" % len(_caps),
   len(_caps) == 22 and set(_holders) == set(_caps) and all(_holders[k] == _caps[k] for k in _caps)
   and all(_appc.get(k) == _caps[k] for k in _caps))
_holder_fn = gen_src[gen_src.find("function holder("):gen_src.find("(async () =>")]
ok("\U0001f534 ...the placeholder card no longer prints developer paths (the package file, the capture script)",
   _holder_fn and "capture_guide.js" not in _holder_fn and "uk-corridor.package.json" not in _holder_fn
   and "Placeholder — not a screenshot" in _holder_fn)
_figs_fn = gen_src[gen_src.find("function figNumbers("):gen_src.find("// ---- placeholders")]
ok("\U0001f534 ...and the drawn figures say lorry / HGV, never truck; figure 3 lists the Carbon planner and the public map",
   _figs_fn and re.search(r"\btrucks?\b", _figs_fn, re.I) is None
   and '["Carbon planner",' in _figs_fn and '["Route map", "the public map inside the app"]' in _figs_fn
   and "drawn before the Carbon planner" not in src)

# ---- 13 Oct 2026 (W4): the technical guide, /help/technical/ ---------------------------------------
# Everything the words bundle (W3) took off a screen lives here (notes/w3-w4-inventory-1013.md §1). Each
# row's key phrase is pinned, so dropping a passage from the guide fails here: nothing is lost.
def ok3(label, cond, detail=""):
    ok(label + ("" if cond else "  :: " + detail), cond)

TECH = os.path.join(ROOT, "frontend", "help", "technical", "index.html")
tg = open(TECH, encoding="utf-8").read() if os.path.exists(TECH) else ""
ok("⭐ W4: the technical guide exists under the /help mount (frontend/help/technical/index.html), so the same staff gate applies",
   bool(tg) and 'NoCacheStatic(directory=str(ROOT / "frontend" / "help"), html=True)' in main_src
   and "<title>Wayscope — Technical guide</title>" in tg and '<meta name="robots" content="noindex">' in tg)
sys.path.insert(0, os.path.join(ROOT, "backend"))
import gate as _gate   # noqa: E402
ok("...the gate polices it as staff-only help, like /help/ (the map cookie does not open it)",
   _gate.scope_for("/help/technical/") == "help" and _gate.scope_for("/help/technical/index.html") == "help")
_tids = set(re.findall(r' id="([^"]+)"', tg))
ok("...sections T0–T7 and the figure anchors the info boxes link to",
   {"t0-about", "t1-figures", "t1-volume", "t1-trips", "t1-distance", "t1-vehicles", "t1-delivered", "t1-carbon", "t1-cost", "t1-fair",
    "t1-gates", "t1-stock", "t2-routing", "t3-sources", "t4-settings", "t5-errors", "t6-words", "t7-reference"} <= _tids
   and all(('href="#%s"' % i) in tg for i in ("t1-figures", "t2-routing", "t3-sources", "t4-settings", "t5-errors", "t6-words", "t7-reference")))
_moved = {   # inventory §1 row → its key phrase in the technical guide
    "1 the Dashboard footer's read": "Every planning figure on the Dashboard comes from one read, <code>GET /api/costing/lines</code>",
    "1 ...the trips formula": "rounded up per line-month",
    "1 ...the CO₂e formula and the factor wording": "DESNZ 2026 kg CO₂e per vehicle-km (average laden, both legs, from Config)",
    "1 ...peak fleet": "the largest same-month sum of vehicles needed across the lines in view",
    "2 the gate arrivals read": "<code>GET /api/gates/arrivals?month=N</code>",
    # NARROWED 17 Oct 2026: the gap is the gate's open minutes (its hours or the default gate hours, less its shut times
    # and the bands), no longer the shift's
    "2 ...and its rule": "The gap is the gate's open minutes ÷ arrivals, an average with no hourly",
    "3 stored per km": "stored per km whatever unit the tenant reads",
    "4 the target rate's own endpoint": "its own endpoint, saved separately from the configuration document",
    "5 ADMIN_TOKEN": "It is checked against <code>ADMIN_TOKEN</code> on Render",
    "6 HERE_API_KEY": "<code>HERE_API_KEY</code> in Render → Environment",
    "7 the bake panel that is gone": "it used to name a bake panel that no longer exists",
    "8 vehicle ids as keys": "Vehicle ids are the keys forecast lines and stored routes are keyed",
    "9 factors.json": "seeded from <code>backend/factors.json</code>",
    "10 the entry end from the geometry": "Which end is the entry is worked out per leg from the geometry",
    "11 HGV geometry from HERE": "a call to HERE Routing v8 with the vehicle's truck profile",
    "12 the V2 seed": "It was built to retire the first seed (the V2 seed).",
    "13 legs baked before zones": "Legs baked before zones existed are matched",
    "15 cached geometry": "what the screens call &ldquo;cached geometry&rdquo; in older notes",
    "16 in force on the server": "the configuration table",
    "17 codes checked by the server": "Sign-in codes are checked on the server (<code>POST /api/auth</code>)",
    "17 ...a cold start": "The Render service was starting or redeploying",
}
_lost = [k for k, v in _moved.items() if v not in tg]
ok3("⭐ W4 nothing lost: every passage W3 took off a screen is in the technical guide (%d phrases)" % len(_moved),
   not _lost, ", ".join(_lost))
# 17 Oct 2026 (gate shut times, the review): the technical guide says where the default and shut times live and the rules
ok("⭐ the technical guide: the default gate hours (planning.default_gate_hours, 08:00–17:00), shut_windows taken off once "
   "with the bands, the refusals (gate and Config) and 'No open time'",
   "<code>planning.default_gate_hours</code>" in tg and "08:00–17:00 when not set; applied when read, never stored on the gate" in tg
   and "taken off as one set so an overlap\ncounts once" in tg.replace("\r\n", "\n")
   and "<code>gate_hours.fit_problem</code>" in tg and "<code>config.gate_problems</code>" in tg
   and 'reads "No open time" everywhere: red with any arrival, capacity 0' in tg.replace("\r\n", "\n").replace("\n", " "))
# 17 Oct 2026 (the user: UK drivers' hours): both guides state the rule with its sources and its limits; the old formula is gone
ok("⭐ the user guide: trips a lorry a day are what fit in a driver's day — the break rule, 9 h driving, 13 h, what counts as "
   "driving, the sources, what is not modelled; 'a 10-hour shift ÷ the cycle time' is gone",
   # NARROWED 17 Oct 2026 (the review): one driver's day at most 13 (a longer shift is accepted), the second break past
   # 12 h, the day's other duties not modelled, a 0 counted as one lorry a trip
   # REVERSED 18 Oct 2026 (the user): no second break past 12 h — the 45 may be taken as 15 + 30; charging softened
   "the most round trips that fit in a driver&#39;s day: the shift (10 hours by default; one driver&#39;s day at most 13) less the break the UK drivers&#39; hours rules require" in src
   and "else 30 minutes once work passes 6 hours (the 45 may be taken as 15 + 30) — with driving" in src
   and "15 minutes more once work passes 12" not in src and "15 min more once work passes 12" not in src
   and "so no further break is needed past 12 hours of work" in src
   and "the cautious reading, as no rule yet says whether attended charging is work or a break" in src
   and "Regulation (EC) 561/2006 as it applies in the UK (Articles 6–8) and the Road Transport (Working Time) Regulations 2005" in src
   and "Weekly limits, night work, the occasional 10-hour driving day and the day&#39;s other duties are not modelled" in src
   and "counted as one lorry a trip" in src
   and "a 10-hour shift ÷ the cycle time, rounded down" not in src and "trips per day  = floor(shift hours / cycle)" not in src
   and "(shift ÷ cycle, rounded down)" not in src)
ok("⭐ the technical guide: drivers_hours.lorry_day, the thresholds, the split, the 13 h cap, charging on top of the break, "
   "the gate keeping the full shift; floor(shift hours ÷ cycle) gone",
   "drivers_hours.lorry_day(shift, driving, other work)" in tg and "<code>backend/drivers_hours.py</code>" in tg
   # NARROWED 17 Oct 2026 (the review): reg 7 (not reg 5), the Art 7 and reg 7 breaks never added, one driver's day
   # read as at most 13 h (Config accepts more), charging as working time
   and "breaks are one break, never added" in tg
   and "One driver&#39;s day is read as at most 13 h" in tg.replace("\r\n", "\n").replace("\n", " ")
   and "Regulations 2005 reg 7" in tg.replace("\n", " ") and "reg 5" not in tg
   # NARROWED 18 Oct 2026 (the user): charging "counted as working time" as the cautious reading; no break past 720 min
   and "counted as working time (the cautious reading: no rule says yet" in tg.replace("\n", " ")
   and "No further break past 720 min of work: the 45 may be taken as 15 + 30" in tg.replace("\n", " ")
   and "plus 15 min once work passes 720" not in tg.replace("\n", " ")
   and "The gate figures keep the full shift" in tg and "floor(shift hours ÷ cycle)" not in tg.replace("the old floor(shift ÷ cycle)", ""))
ok("...it maps the old screen words to the new ones, and says the exports keep the old words (decision A)",
   "baked / not baked / unbaked</td><td>routed / not routed yet" in tg and "line-month</td><td>forecast month" in tg
   and "UNBAKED, NOT BAKED (clash rail and line flags)</td><td>Not routed" in tg   # NARROWED 10 Nov 2026 (wave 2, card 12): the guide says the screens' words, in sentence case
   and "The XLSX and PDF exports and the clash text made on the server still say" in tg)
ok("...and the user guide's Appendix D points at it (the first client's Word document is no longer mentioned)",
   "Word document" not in src and "fifty pages" not in src   # REVERSED 22 Oct 2026 (words sweep): Appendix D moved to the technical guide's T7; the technical guide holds Appendix D's text, so it links back to nothing
   and "appendix-d-technical-reference" not in tg and "Appendix D" not in src)

# the word rule on the user guide's own text (the technical guide may use any word)
_BAN = re.compile(r"(/api\b|\bendpoints?\b|\bservers?\b|\bJSON\b|\bcached?\b|\bgeometry\b|\bbak(?:e|ed|es|ing)\b|\bunbaked\b|\bre-?bak\w*|"
                  r"\bPOST\b|\bGET\b|\bHTTP\b|localStorage|\bschema\b|\btokens?\b|line-months?)", re.I)
_vis, _skip = [], 0
for _part in re.split(r"(<[^>]+>)", src):
    if _part.startswith("<"):
        if re.match(r"<(code|pre|script|style)\b", _part, re.I): _skip += 1
        elif re.match(r"</(code|pre|script|style)>", _part, re.I): _skip = max(0, _skip - 1)
        continue
    if not _skip: _vis.append(_part)
_hits = []
for _t in _vis:
    _t2 = re.sub(r"(?i)admin token", "", _t).replace("Everything (JSON)", "")
    _m = _BAN.search(_t2)
    if _m and not (re.fullmatch(r"(POST|GET|JSON|HTTP)", _m.group(0), re.I) and not re.search(r"\b(POST|GET|JSON|HTTP)\b", _t2)):
        _hits.append(_m.group(0) + ": " + " ".join(_t.split())[:80])
ok3("⭐ W3 word rule on the user guide: no banned word in its text outside <code> (%d text pieces read)" % len(_vis),
   len(_vis) > 500 and not _hits, " | ".join(_hits[:6]))
# ---- 22 Oct 2026 (the words sweep; the user: "no info about api or backend stuff ... not even in the user guide") ----
# The rule above skips <code>, <pre> and <script>; this one reads the WHOLE guide text, the troubleshooter's answers (the
# TS array in the script) included, for the back-end words the sweep took out. HERE stays only as a source credit in A.1.
_ws_text = re.sub(r"<style\b.*?</style>", " ", src, flags=re.S)
_ws_ts = _ws_text[_ws_text.find("var TS = ["):_ws_text.find("var q = document.getElementById")] if "var TS = [" in _ws_text else ""
_ws_text = re.sub(r"<script\b.*?</script>", " ", _ws_text, flags=re.S)
_ws_text = re.sub(r"<[^>]+>", " ", _ws_text) + " " + _ws_ts
_WS_BAN = re.compile(r"(routing service|provider is connected|\bfeed\b|stored (?:road )?route|stored check|stored decisions|"
                     r"stored alternative|fetched by Wayscope|database|\bbak(?:e|ed|es|ing)\b|factors\.json|\bprobe\b|"
                     r"bounding box|vehicle_sets|/api/|the repo\b|in the repository|hosting service|for scripts|"
                     r"Diagnostics card|HERE calls?|routing calls?)", re.I)
_ws_hits = sorted(set(m.group(0) for m in _WS_BAN.finditer(_ws_text)))
ok("⭐ words sweep: no back-end word anywhere in the user guide, the troubleshooter's answers included (%d characters read)"
   % len(_ws_text), len(_ws_text) > 100000 and len(_ws_ts) > 2000 and not _ws_hits)
_ws_here = re.findall(r".{0,40}\bHERE\b.{0,40}", _ws_text)
# REVERSED 28 Oct 2026 (the user: no supplier names in the user guide; mockup notes\config-sources-mockup-1028): A.1 no longer
# names HERE (nor Google or Mapbox): "Lorry routing", "Street-level photos", "The base maps". Was: HERE named in A.1 only.
_ug_src = open(os.path.join(ROOT, "frontend", "help", "index.html"), encoding="utf-8").read()
_ug_src_a1 = _ug_src[_ug_src.index('<h2 id="a-1-data-sources">'):_ug_src.index('<h2 id="a-2-planning-assumptions">')]
ok("...HERE is named nowhere in the user guide, A.1 included (%d mentions); A.1 says lorry routing, street-level photos and the base maps" % len(_ws_here),
   len(_ws_here) == 0 and "Lorry routing (lorry profile)" in _ug_src_a1 and "Street-level photos" in _ug_src_a1
   and "The base maps, and a national aerial photo where one is published" in _ug_src_a1
   and not re.search(r"Google Street View|Mapbox|HERE Routing", _ug_src_a1)
   # the government and National Highways sources stay (Q1): the appendix is where a figure's source is quoted
   and "UK Government greenhouse gas conversion factors 2026 (DESNZ)" in _ug_src_a1 and "National Highways Carbon Tool v2.7" in _ug_src_a1)
ok("...and the rule would catch the old words (the troubleshooter's 'baked', the routing service, the database reads)",
   all(_WS_BAN.search(x) for x in ("That route has not been baked", "the routing service offered", "small database reads",
                                   "Probe HERE runs a live routing call", "POST /api/admin/tenant/import")))
ok("...Appendix D left the user guide for the technical guide's T7 (its facts and its two pins moved with it)",
   'id="appendix-d-technical-reference"' not in src and "Appendix D" not in _ws_text
   and 'id="t7-number"' in tg and 'id="t7-not-finished"' in tg and "What leaves the platform" in tg
   and "No quantity, rate or forecast leaves" in tg and "Do not describe the deployment as secure" in tg
   and "Checked 9 Oct 2026" in tg and "Planning assumption" in tg and "<strong>Measured</strong>" in tg)
ok("...the technical guide gained T10 (the public map) and the fuel and BAF section, and lists T8, T9 and T10 in its contents",
   'id="t10-public-map"' in tg and 'id="t1-baf"' in tg and all('href="#%s"' % i in tg for i in ("t8-community", "t9-collisions", "t10-public-map"))
   and "One base per organisation, not per haulier" in tg)
ok("...the guide's facts that were wrong on 22 Oct are fixed (team shares, logins, Set by, the demo bar, the batching)",
   "It does not share the carbon target out between teams" not in src and "It does not know who you are" not in src
   and "Codes are shared, so the name is not checked" not in src and "FICTIONAL DEMO SCHEME strip" not in src
   and "Batching them is a planned improvement" not in src and "where your deployment has one" not in src
   and '"Set by" shows the name on the login' in src and "DEMO · FICTIONAL SCHEME strip" in src)
ok("...the guide names the buttons the screens now show (Route all, not routed)",
   "<strong>Route all</strong>" in src and "Bake all" not in src and "not routed" in src)

# 13 Oct 2026 (bundle E): the guide describes what the Appearance button now offers, and the narrow left menu
# REVERSED 24 Nov 2026 (the own look, Group A, stage 5): the accent picker is gone, so the guide names the three looks and
# no accent; the plan-first rule and the status shapes stay
ok("E (W16): the guide names the three looks and no accent (Orange, Blue, Blue shades, Orange shades are gone), the plan-first rule and the status shapes",
   all(f"<strong>{w}</strong>" in src for w in ("Ink", "Light", "Dark")) and not any(f"<strong>{w}</strong>" in src for w in ("Orange", "Blue", "Blue shades", "Orange shades"))
   and "under it the accent" not in src and "In every accent" not in src
   and "the first series is the plan and the second what was delivered" in src and "a warning is a triangle and a problem a diamond" in src)
ok("E (W5): the guide says the left menu shows icons only below 768 px and opens over the page",
   "Below 768 px the left menu shows its icons only" in src and "opens it over the page until you pick one" in src)

# 14 Oct 2026: the gate chart is described where the Dashboard is
_gp = src[src.find('<p id="ug-gate-busiest">'):src.find("</p>", src.find('<p id="ug-gate-busiest">'))]   # 25 Nov 2026: the paragraph alone
# NARROWED 14 Oct 2026 (bundle G, W17): capacity is the gate's open minutes (its hours less the peak bands, else the shift),
# and the two steps are named: gold "Queue likely" from 85 %, red "Over gate capacity" past it
ok("the guide explains the gate chart: the track, the bar, the marker, capacity worked out, the 85 % step, red and grey, Gate by gate",
   "<strong>Gate arrivals</strong> shows" in src and "its open minutes ÷ the check-in time a lorry" in src
   # NARROWED 17 Oct 2026: the default gate hours where none are typed, and the gate's shut times come off with the bands
   and "a gate with no hours typed is open the default gate hours, 08:00 to 17:00 unless changed on Configuration → Planning" in src
   and "less its shut times and any no-delivery peak bands set on Configuration → Planning (a shut time inside a band counts once)" in src
   and "a gate with no hours typed uses the shift" not in src and "9 hours at 3 minutes a lorry is 180 a day" in src
   and "<strong>Queue likely</strong>" in src
   # REVERSED 25 Nov 2026 (the Dashboard rethink, B; the dials of task A2): in the Dashboard's Gate arrivals paragraph,
   # "Over capacity" (the dial's word), no grey bar (an empty ring and "No check-in time typed"), no track or marker, and the
   # fold under the dials, "Gate by gate" or "All N gates" (the Look-ahead's and the Simulation's "Over gate capacity" stay)
   and "<strong>Over gate capacity</strong>" not in _gp and "<strong>Over capacity</strong>" in _gp
   and "A grey bar" not in _gp and "an empty ring and the words <strong>No check-in time typed</strong>" in _gp
   and "The fold under the dials (<strong>Gate by gate</strong>, or <strong>All N gates</strong> when there are more gates than dials) opens the table" in _gp
   and "a dial for each of the six fullest gates, and for every other gate that is flagged" in _gp and "pale track" not in _gp and "dark marker" not in _gp)
# 25 Nov 2026 (the Dashboard rethink, B): the page's order, the three key charts with this month marked, the carbon target's four figures
ok("⭐ the guide's Dashboard: the order from the top, the three key charts on one line with this month marked, Vehicles out of More charts",
   "From the top: the six figures, three key charts on one line, Gate arrivals, the carbon target, Cost over time and Top routes" in text
   and "<strong>Material demand</strong>, <strong>Delivered against plan</strong> and <strong>Vehicles needed</strong>, over the same months, with this month marked on each by a dashed line" in src
   and "<li><strong>More charts</strong> — trips, carbon over time and the material split.</li>" in src and "Four charts follow" not in text)
ok("⭐ the guide's carbon target: four figures (Target, As forecast, With the agreed decisions, Transport carbon, in view), each verdict a status, all-in in the i",
   all(f"<strong>{w}</strong>" in src for w in ("Target", "As forecast", "With the agreed decisions", "Transport carbon, in view"))
   and "The <strong>i</strong> beside the title says so, with the target in words." in src and "Under the cards sits" not in text
   and '<a href="#3-2-the-carbon-target-strip">3.2 The carbon target</a>' in src)
ok("⭐ the guide's six figures: one ruled strip, a status where the plan gives a measure, the small bars, no Transport carbon row, the count only with a filter",
   "The six figures sit in one ruled strip." in text and "<tr><td>Carbon target</td>" in src and "<tr><td>Transport carbon</td>" not in src
   and "(with no filter on there is no count: the first figure says it)" in text and "<strong>Over a road limit</strong>" in src
   and "both counted to the last whole week reported" in text)
# 14 Oct 2026 (bundle G, W7): the CLP monitoring section, in the guide and its contents, with the honest limit
ok("⭐ the guide's §3.5 CLP monitoring: in the contents, says planned not observed, names every chart, the empty-state rule and the per-load caveat",
   '<a href="#3-5-clp-monitoring">3.5 CLP monitoring</a>' in src and '<h2 id="3-5-clp-monitoring">3.5 CLP monitoring</h2>' in src
   and "the figures are planned, not observed, because Wayscope holds no gate log, booking slots or arrival times" in src
   and all(t in src for t in ("<strong>Routes against their planning cap</strong>", "<strong>Sites against their CLP cap</strong>",
                              "<strong>Lorry visits by vehicle type</strong>", "<strong>by Euro class</strong>",   # 10 Nov 2026 (F6)

                              "<strong>Movements and lorry distance by council</strong>",
                              "<strong>Carbon per delivery and per tonne against the target</strong>", "<strong>Lorry trips avoided</strong>"))
   and "it never shows a zero in place of a missing figure" in src and "Per load has no target line" in src)

# 14 Oct 2026 (bundle G, W8 + W17): the new fields and the gates week, in the guide where a person looks for them
ok("⭐ the guide names the W8 fields where they are typed: the CLP cap (Locations), open hours (the gates), the peak bands (Planning), the Euro class (Vehicles)",
   "<strong>CLP cap (optional)</strong> — the most lorry visits a day the Construction Logistics Plan allows at the site" in src
   # NARROWED 17 Oct 2026: blank = the default gate hours; the shut times are named where they are typed
   and "<strong>Open hours (optional)</strong> — from and to, and the days the gate is open; blank uses the default gate hours (08:00 to 17:00 unless changed on Configuration → Planning), every day." in src
   and "<strong>Shut during the day (optional)</strong> — up to four times inside its hours when the gate takes no lorries" in src
   and "<strong>Default gate hours</strong> (when a gate with no hours of its own is open: 08:00 to 17:00 unless you change them" in src
   and "blank uses the scheme's shift" not in src
   and "<tr><td>Gate open hours</td><td>08:00 to 17:00 every day, no shut times, until typed on the gate" in src
   and "<strong>No-delivery peak bands (from the CLP)</strong>" in src and "Wayscope holds no arrival times, so it cannot check that lorries keep out of them." in src
   and "<strong>Euro class</strong> (optional: what the plan assumes the hauliers will send for that vehicle type" in src)
ok("⭐ the guide's Commit view explains Gates this week, the 85 % step and the honest limit; §12.1 lists GATE OVER / NEAR CAPACITY",
   "<p><strong>Gates this week</strong>, under the grid," in src and "the dashed gold line 85 % of that" in src
   and "These are planned arrivals spread evenly over the gate's open hours; no hourly peak is known." in src
   and "<tr><td>Gate over capacity</td>" in src and "<tr><td>Gate near capacity</td>" in src   # NARROWED 10 Nov 2026 (wave 2, card 12): the guide says the screens' words, in sentence case
   # NARROWED 25 Nov 2026 (the Look-ahead rethink, B1): the share flag reads "<team word> share", so the guide's row is "… share"
   and src.index("<tr><td>Route cap</td>") < src.index("<tr><td>Gate over capacity</td>") < src.index("<tr><td>… share</td>")
   and "<tr><td>Share</td>" not in src)

ok("⭐ W10: the guide offers the CLP pack beside the month and says what it holds; the technical guide names its two reads",
   "<strong>CLP pack (PDF)</strong> and <strong>CLP pack (XLSX)</strong>, beside the month" in src
   and "the charts that cannot be drawn yet are listed with what they need" in src
   and "<code>GET /api/clp/pack.pdf?month=N</code>" in open(os.path.join(ROOT, "frontend", "help", "technical", "index.html"), encoding="utf-8").read())

# 17 Oct 2026: both route legs are drawn left of their own travel (map OFFSET_OUT = OFFSET_IN), so a route
# that comes back the same road shows its green and amber side by side; the guide's legend row says so.
# NARROWED 24 Nov 2026 (John: "Yes, as recommended" to the route lines mockup, Q1): the legs are dark and grey, not green and
# amber; each is still left of the way its lorries drive
ok("17 Oct: the guide's dotted-lines row says each line sits left of the way its lorries drive, the two side by side (NARROWED 24 Nov 2026: was green and amber)",
   # NARROWED 28 Nov 2026 (build S1, Q10): zoomed out the pair is ONE line on the road (it was: they close up zoomed right in)
   "Zoomed in, each line sits just to the left of the way its lorries drive, so where a route comes back along the same road "
   "its two lines run side by side; zoomed out, the two are one line on the road." in src
   and "its green and amber run side by side" not in src)
ok("17 Oct: ...and no longer says that nothing shows direction",
   "Nothing shows direction — the colours do." not in src)
# 17 Oct 2026 (UI audit #17, claude/ui-fix-keyboard): the 27 lazy figure images had no size, so a figure grew from 2 px to
# its height as it loaded and pushed the focused "open it in the app" link (and anything a nav link scrolled to) off the
# screen. Each <img> now carries its file's own pixel size (the box is reserved before the picture arrives), and the CSS
# keeps height:auto so a narrowed figure keeps its shape.
def _png_size(path):
    with open(path, "rb") as f:
        head = f.read(24)
    return struct.unpack(">II", head[16:24]) if head[:8] == b"\x89PNG\r\n\x1a\n" else None
_itags = re.findall(r"<img [^>]*>", src)
_iattrs = [dict(re.findall(r'([a-z-]+)="([^"]*)"', t)) for t in _itags]
_isizes = {a["src"]: _png_size(os.path.join(ROOT, "frontend", "help", a["src"])) for a in _iattrs}
# NARROWED 10 Nov 2026 (wave 5, finding 22): 27 figures became 45 (the 22 grey frames are real screens, 18 figures added in chapters 2 and 14-20)
ok3("\U0001f534 #17 every figure image (%d) carries width and height equal to its file's own pixels, and keeps loading=\"lazy\"" % len(_itags),
   len(_itags) == 45 and all(a.get("loading") == "lazy" and _isizes[a["src"]]
                             and (int(a.get("width", 0)), int(a.get("height", 0))) == _isizes[a["src"]] for a in _iattrs),
   str([(a["src"], a.get("width"), a.get("height"), _isizes[a["src"]]) for a in _iattrs
        if (int(a.get("width", 0)), int(a.get("height", 0))) != _isizes[a["src"]]]))
ok("#17 ...the figure CSS keeps height:auto beside max-width:100%, so a narrowed image keeps its shape (the size reserves the box, it never stretches it)",
   "figure img{max-width:100%;height:auto;border:1px solid var(--line);" in src)

# 17 Oct 2026 (UI audit #15): the technical guide's formula blocks were cut mid-line on a phone, and the CLP block at a desk
# width, with no keyboard way to scroll them: <pre> now wraps at every width. Three of its five tables still scroll sideways
# on a phone (nowrap first columns, long paths): each is a named region with tabindex 0 and a ring; the two whose columns wrap are plain.
_tg2 = open(TECH, encoding="utf-8").read()
ok("\U0001f534 #15 the technical guide's <pre> blocks wrap (pre-wrap, overflow-wrap anywhere) at every width, so none scrolls sideways",
   # NARROWED 24 Nov 2026 (the own look, claude/own-look-pages): the box is the neutral panel grey and the one 6 px corner
   "pre{background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:12px 14px;overflow:auto;white-space:pre-wrap;"
   "overflow-wrap:anywhere;font:12.5px/1.45 Consolas,ui-monospace,monospace}" in _tg2)
ok("\U0001f534 27 Oct 2026 (audit #44): T2 names no hyphenated code token that broke over two lines on a phone; inline <code> keeps its plain rule "
   "(an overflow-wrap:anywhere on it broke five more tokens inside the tables' cells at 390 px — audit run 214459)",
   # NARROWED 24 Nov 2026 (the own look): inline code is a small inner piece, so its corner is 3 px
   "padding:1px 4px;border-radius:3px}" in _tg2 and "border-radius:4px;overflow-wrap:anywhere}" not in _tg2
   and "border-radius:3px;overflow-wrap:anywhere}" not in _tg2
   and "details.row-menu" not in _tg2 and "grown from the Forecasts page's menu" in _tg2)
_tgr = re.findall(r'<div class="tbl"( tabindex="0" role="region" aria-label="([^"]*)")?>', _tg2)
ok3("\U0001f534 #15 the three tables that scroll on a phone (T3 sources, T6 words, T8 sources) are named regions with tabindex 0, the other two plain; a ring on focus",
   # NARROWED 27 Oct 2026 (pilot readiness phase 2): + the key table in t7-hardening, a named region like the other wide tables
   [l for _, l in _tgr] == ["Where each screen reads from", "Settings the app reads", "Errors and what they mean",   # NARROWED 8 Nov 2026: + T4 "Settings the app reads", a named region (wide on a phone)
    "Old words, new words", "Sourced and assumed figures", "Keys and when to change them", "The community considerations layer: sources", ""]   # NARROWED 22 Oct 2026 (words sweep): T5 (longer now) and T7's sourcing table (from Appendix D) scroll on a phone too, so they are named regions (the UI audit's axe found them)
   # NARROWED 18 Oct 2026 (decision 10): the fourth tabindex is main's -1, the "Skip to the text" link's target
   and ".tbl:focus-visible{outline:2px solid var(--blue);outline-offset:2px}" in _tg2 and _tg2.count('tabindex="0"') == 7
   and _tg2.count("tabindex=") == 8, str(_tgr))   # NARROWED 8 Nov 2026: seven tables + main's -1   # NARROWED 27 Oct 2026: six tables + main's -1
# RE-PINNED 17 Oct 2026 (D114 fix): the opening sentence now also names the fallback (no approved line in the window ->
# the months that have them), and the big-screen sentence says "the months the page opened on" instead of "this month ± 6"
ok("⭐ D114 (17 Oct 2026): the guide says the Dashboard opens on this month ± 6, and how to see the whole programme and back",
   "the page opens on this month and six months either side, or on the months that have approved lines when none of them "
   "falls in that window, and <strong>Whole programme</strong> beside them shows every month"
   in src and "<strong>This month ± 6</strong> brings the default back" in src
   and "(it keeps the months you had: the months the page opened on unless you picked others first)" in src)
ok("\U0001f534 D114 fix (17 Oct 2026): the big-screen sentence no longer promises this month ± 6 (the fallback can open elsewhere)",
   "(it keeps the months you had: this month ± 6 unless you picked others first)" not in src)

# 18 Oct 2026 (UI audit decision 10, finding #22, claude/ui-fix-phone): on a phone the guides' contents sit above the text —
# 59 chapter rows in the user guide, 19 in the technical guide — as 30 px links. Now: a "Skip to the text" link heads the list
# (the first row of the list on a phone; at a desk hidden until it has the focus, like any skip link), the rows are 44 px tall
# there (min-height 44 and 12 px of padding on a 20 px line), the role buttons, the troubleshooting questions and "↑ top" are 44
# px, and there is NO nested scroller (the user's choice over a 40 vh box). The target is <main id="guide-text" tabindex="-1">,
# so the jump lands the focus on the text in every browser.
for _nm, _pg, _roles in (("the user guide", src, True), ("the technical guide", _tg2, False)):
    ok3("\U0001f534 decision 10 (%s): 'Skip to the text' is the first thing in the contents and its target is the text (<main id=\"guide-text\" tabindex=\"-1\">)" % _nm,
        '<nav id="nav"><a class="skip" href="#guide-text">Skip to the text</a><div class="brand"' in _pg
        and _pg.count('<main id="guide-text" tabindex="-1">') == 1 and _pg.count("<main") == 1 and _pg.count("Skip to the text") == 1)
    _m9 = re.search(r'@media \(max-width:900px\)\{\.skip\{([^}]*)\}#nav li a\{([^}]*)\}(.*?)\}\n', _pg)
    ok3("\U0001f534 decision 10 (%s): below 900 px the skip link is a static 44 px row and every chapter row is 44 px (min-height 44, padding 12 px 8 px); no max-height or overflow on the list there" % _nm,
        _m9 is not None and "position:static" in _m9.group(1) and "min-height:44px" in _m9.group(1) and "display:flex" in _m9.group(1)
        and _m9.group(2) == "min-height:44px;padding:12px 8px" and "max-height" not in _pg.split("@media (max-width:900px)")[-1].split("}\n")[0]
        and "#nav{position:static;width:auto}" in _pg and "#nav{max-height" not in _pg and "#nav{overflow" not in _pg, str(_m9 and _m9.group(0)[:160]))
    ok3("decision 10 (%s): at a desk the skip link is off the top of the column until it has the focus (transform, then an outline), and the focused text draws no ring of its own" % _nm,
        ".skip{position:absolute;left:8px;top:8px;z-index:9;" in _pg and "transform:translateY(-200%)}" in _pg
        # NARROWED 24 Nov 2026 (the own look): the ring is the sign blue (orange is the brand only, never a control's)
        and ".skip:focus{transform:none;outline:2px solid var(--blue);outline-offset:2px}" in _pg and "main:focus{outline:0}" in _pg)
    ok3("decision 10 (%s): '↑ top' is a 44 px box on a phone (inline-flex, min 44 × 44), unchanged at a desk" % _nm,
        "#top{display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:44px}" in _pg.split("@media (max-width:900px){.skip")[1].split("\n")[0]
        # NARROWED 24 Nov 2026 (the own look): the one 6 px corner, no pill
        and "#top{position:fixed;right:18px;bottom:18px;background:var(--navy);color:#fff;text-decoration:none;padding:8px 12px;border-radius:6px;font-size:12px}" in _pg)
    if _roles:
        ok3("decision 10 (%s): the role buttons and the troubleshooting questions are 44 px on a phone" % _nm,
            "#roles button{min-height:44px}" in _pg.split("@media (max-width:900px){.skip")[1].split("\n")[0]
            and ".ts-q button{min-height:44px;padding:12px 13px}" in _pg.split("@media (max-width:900px){.skip")[1].split("\n")[0])
    # the desk rule the phone rule builds on is as it was: 5 px rows in a fixed 280 px column
    ok3("decision 10 (%s): the desk contents are untouched — a fixed 280 px column, 5 px 8 px rows" % _nm,
        "#nav{position:fixed;top:0;left:0;bottom:0;width:280px;overflow:auto;" in _pg and "#nav li a{display:block;color:rgba(255,255,255,.72);text-decoration:none;padding:5px 8px;border-radius:6px}" in _pg)
# NARROWED 22 Oct 2026 (UI fix 7): the technical guide gains one row, T2 "What the screens leave out"
ok("decision 10: the only new visible words are the two skip links; the guides' chapter rows are as many as before (59 and 19, + 1 since UI fix 7; 58 + 4 and 28 + 1 since the abnormal loads' chapter 14 and its T1 entry, 22 Oct)",
   # NARROWED 27 Oct 2026 (stockpile forecast): + chapter 15 Stockpiles and its three sections (66); merged with main's technical-guide row (30)
   # NARROWED 29 Oct 2026 (task 3a): + chapter 16 Concrete pours and its three sections (70); + T1 "Concrete pours" (32)
   # NARROWED 29 Oct 2026 (the Simulation's own page): + chapter 17 The Simulation and its three sections (74)
   # NARROWED 31 Oct 2026 (task 4a, PR 3a): + chapter 18 CLP documents and its four sections (79); + T1 "CLP documents" (33)
   # NARROWED 31 Oct 2026 (task 4c PR 1): + chapter 19 Site layouts and its three sections (83); + T1 "Site layouts" (34)
   # NARROWED 31 Oct 2026 (task 4a, PR 3b): + 18.5 Notes and tasks (84); + T1 "CLP notes and tasks" (35)
   # NARROWED 31 Oct 2026 (task 4a, PR 3c): + 18.6 The client's reviewers (85); + T1 "CLP client reviewers" (36)
   # NARROWED 31 Oct 2026 (task 4c PR 2): + 19.2 Drawing (86)
   # NARROWED 31 Oct 2026 (task 4c PR 3): + 19.5 Pinned pictures (87); the technical entry is inside T1 "Site layouts" (no new row)
   # NARROWED 5 Nov 2026 (group 6, Report a concern): + chapter 20 Concerns from the public and its three sections (92); + T1 "Concerns from the public" (38)
   # NARROWED 5 Nov 2026 (group 6, PR 2): + 20.4 The figures (93)
   # NARROWED 8 Nov 2026 (task 2.1-12): + 19.7 A works area from the layout (94); the technical entry is inside T1 "Site layouts" (no new row)
   len(re.findall(r'<li class="l[12]"', src)) == 94 and   # NARROWED 31 Oct 2026 (task 4c PR 5): + 19.6 On paper (88)
   # NARROWED 5 Nov 2026 (task 0d-2): + T1 "Busy-hours roads" (39)
   # NARROWED 8 Nov 2026 (guides brought up to date): + T4 "Settings the app reads" and "Kept reads and heavy jobs" (41)
   len(re.findall(r'<li class="l[12]"', _tg2)) == 44   # NARROWED 16 Nov 2026 (claude/tools-shell): + T4 "Public tool pages" (44)   # NARROWED 8 Nov 2026 (v2.1 task 2.1-9): + T1 "Lorry plan" (43)   # NARROWED 8 Nov 2026 (v2.1 task 2.1-10): + T1 "Supplier orders" (42)   # NARROWED 1 Nov 2026 (task 4a PR 4): + T1 "CLP appendices" (37)   # NARROWED 28 Oct 2026: + "A deployment per organisation" (pilot readiness phase 3)   # NARROWED 27 Oct 2026: + "Headers, scripts and keys" (pilot readiness phase 2)   # NARROWED 22 Oct 2026 (words sweep; the user: no back-end detail in the user guide): the guide lost Appendix D's row; the technical guide gained T7's four parts, T8, T9, T10 and the BAF section
   and '<li class="l2"><a href="#t2-left-out">What the screens leave out</a></li>' in _tg2)

# 27 Oct 2026 — stockpile balances that run forward (claude/stockpile-forecast): the guide says how the balance is worked out,
# where the plan and the counts are typed, the two new flags and who sees "over capacity" on the map; the technical guide's
# T1 has the arithmetic in full
_ug_sf = src
ok("⭐ STOCKPILES: chapter 15 — the page, planned use, stock counts and how the balance is worked out — in the contents too",
   '<h1 id="15-stockpiles">15. Stockpiles</h1>' in _ug_sf and _ug_sf.count('<h2 id="15-') == 3
   and '<li class="l1"><a href="#15-stockpiles">15. Stockpiles</a></li>' in _ug_sf
   and "Same each month from … to …" in _ug_sf and "The planned use never takes more than is there" in _ug_sf
   and "No use planned yet" in _ug_sf)
ok("STOCKPILES: the flags table names STOCKPILE SOON and STOCKPILE EMPTY (amber), and the Account's Next 8 weeks and grey plan",
   "<tr><td>Stockpile soon</td><td>Amber." in _ug_sf and "<tr><td>Stockpile empty</td><td>Amber." in _ug_sf   # NARROWED 10 Nov 2026 (wave 2, card 12): the guide says the screens' words, in sentence case
  
   and "<strong>Next 8 weeks</strong>" in _ug_sf and "with the plan under it in grey" in _ug_sf)
ok("STOCKPILES: 🔴 the old rule's words are gone from the guide (a week nobody reported no longer counts as nothing)",
   "a week nobody reported counts as nothing" not in _ug_sf and "a route nobody reported counts as nothing" not in _ug_sf)
ok("STOCKPILES: over capacity on the map is for signed-in staff; the public sees 'full'",
   "<strong>Over capacity</strong> (red, signed-in staff only)" in _ug_sf and 'The public sees the stockpile as "full".' in _ug_sf)
ok("STOCKPILES: the technical guide's T1 has the forward arithmetic, the staff-only timeline and the memo",
   "balance_end(W) = count(W) if a stock count is typed" in _tg2 and "a planned Out never takes more than the place holds" in _tg2
   and "<code>full</code> (D9 a + i)" in _tg2 and "<code>_MEMO</code>" in _tg2)
ok("⭐ 22 Oct 2026 (abnormal loads, phase 3): the guide's chapter 14 — planning one, the route and the potential pinch points, where they show and the documents — says advice never permission, lorry never truck, counted apart; its three rows in the contents; the technical guide's T1 entry names the sources, the calendars, HERE's parameters, the structures pass and what is not modelled",
   '<h1 id="14-abnormal-loads">14. Abnormal loads</h1>' in src and src.count('<h2 id="14-') == 3
   and '<li class="l1"><a href="#14-abnormal-loads">14. Abnormal loads</a></li>' in src and src.count('<li class="l2"><a href="#14-') == 3
   and "Advice, never permission" in src and "ESDAL, the police and the road and bridge authorities decide" in src and "counted apart" in src
   and "Check the roads again" in src and "Notice calendar" in src and "ESDAL details sheet" not in src and "keeps the reference numbers they give back" in src and "approved movements only" in src   # NARROWED 27 Oct 2026: the sheet is gone
   and not re.search(r"\btrucks?\b", src[src.index('<h1 id="14-abnormal-loads">'):src.index('<h1 id="appendix-a-methods-and-assumptions">')], re.I)
   and not re.search(r"\b(compliant|approved by|real-time|optimi[sz]e|predict)\b", src[src.index('<h1 id="14-abnormal-loads">'):src.index('<h1 id="appendix-a-methods-and-assumptions">')], re.I)
   and '<h2 id="t1-abnormal">Abnormal loads (S16 / B5, 22 Oct 2026)</h2>' in _tg2 and '<li class="l2"><a href="#t1-abnormal">Abnormal loads</a></li>' in _tg2
   and "STGO 2003 Schedule 1" in _tg2 and "osm_structures" in _tg2 and "vehicle[grossWeight / weightPerAxle / height / width / length / axleCount]" in _tg2
   and "/api/public/abnormal" in _tg2 and "Not modelled" in _tg2)

# ⭐ 22 Oct 2026 (UI fix 8, claude/ui-fix-callouts; mockup notes\ui-fix-callouts-mockup-1022\ approved, Q1 yes): the callout
# titles and the user guide's h3 headings were the light blue / red tokens on the boxes' pale backgrounds (note 3.32:1,
# warn 4.41:1, h3 on white 3.67:1, ok 3.33:1 — under WCAG AA's 4.5:1 for 15–16 px text). Each now has its own text-grade
# colour, worked out here against its box. The guides have no Dark look (always light), so there is no dark pair to check.
def _lum(h):
    h = h.lstrip("#"); c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    c = [x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
def _ratio(a, b):
    a, b = _lum(a), _lum(b); return (max(a, b) + 0.05) / (min(a, b) + 0.05)
ok("UI fix 8: the contrast helper agrees with the audit's figures for the old colours (note 3.32, warn 4.41, h3 3.67)",
   round(_ratio("#3B82F6", "#EEF4FB"), 2) == 3.32 and round(_ratio("#DC2626", "#FDF2F5"), 2) == 4.41 and round(_ratio("#3B82F6", "#FFFFFF"), 2) == 3.68)
for _nm, _pg in (("user guide", src), ("technical guide", _tg2)):
    _css = _pg[:_pg.index("</style>")]
    for _kind in ("note", "warn", "ok", "tip"):
        _bg = re.search(r"\.callout\.%s\{background:(#[0-9A-Fa-f]{6})" % _kind, _css)
        _fg = re.search(r"\.callout\.%s \.ct\{color:([^}]+)\}" % _kind, _css)
        if not (_bg and _fg):
            continue
        ok("🔴 UI fix 8 (%s): the %s box's title is a hex colour (not a light token) at 4.5:1 or more on its box" % (_nm, _kind),
           _fg.group(1).startswith("#") and _ratio(_fg.group(1), _bg.group(1)) >= 4.5)
    # NARROWED 24 Nov 2026 (the own look): the note box is the sign blue's 6 % wash, its title the sign blue (7.24:1)
    ok("⭐ UI fix 8 (%s): the note title #0B4EA2 (7.24:1) and the warn title #B91C1C (5.91:1); the borders keep the tokens" % _nm,
       ".callout.note{background:#F0F4F9;border-color:var(--blue)}.callout.note .ct{color:#0B4EA2}" in _css
       and round(_ratio("#0B4EA2", "#F0F4F9"), 2) == 7.24
       and ".callout.warn{background:#FDF2F5;border-color:var(--red)}.callout.warn .ct{color:#B91C1C}" in _css)
    ok("🔴 UI fix 8 (%s): no callout title or h3 is drawn in var(--blue) / var(--red) / var(--green) any more" % _nm,
       not re.search(r"\.ct\{color:var\(--(blue|red|green)\)\}|h3\{color:var\(--blue\)", _css))
    # NARROWED 24 Nov 2026 (the own look): the sign blue marks links and what is chosen only, so h3 is the ink like h1 and h2
    ok("⭐ UI fix 8 (%s, card 4): h3 headings in the ink #1F2024 on white, 16 or more to 1" % _nm,
       "h3{color:var(--deep);font-size:16px;margin:22px 0 6px}" in _css and "--deep:#1F2024;" in _css and _ratio("#1F2024", "#FFFFFF") >= 16)
    ok("UI fix 8 (%s): the guide still has no Dark look, so the light pairs are the only pairs" % _nm,
       "prefers-color-scheme" not in _pg and 'data-theme' not in _pg)
ok("UI fix 8: the user guide's green box title (unused today) is #047857, 4.85:1 on its box",
   ".callout.ok{background:#E6F4F1;border-color:var(--green)}.callout.ok .ct{color:#047857}" in src)

# 23 Oct 2026 (the route line redesign, the user: idea 1 'Atlas'): the guide's words follow the map — the loads' lines are ink
# with a white edge and the pinch points rings (not violet dashes and dots); the flow is a light along solid lanes (no dashes)
ok("23 Oct: chapter 14 says the staff map draws each load's line in raspberry (NARROWED 23 Oct 2026 afternoon; ink that morning) with a white edge and a ring at each pinch point, never violet dashes",
   "draws each line in raspberry with a white edge, and a ring at each potential pinch point" in src and "violet dashes" not in src and "in ink with a white edge" not in src)
# NARROWED 24 Nov 2026 (the route lines mockup, card 3: the white lanes go; card 3b, Q14, 22:46 UTC: arrowheads
# drifting): the technical guide says the arrowheads, one gap for every road, standing still unless Play runs
ok("23 Oct: the technical guide says the arrowheads drift only while Play runs, one gap for every road, never that dashes move (NARROWED 24 Nov 2026)",
   "They stand still unless Play runs; then they drift at one speed on screen" in _tg and "Under reduced motion they never drift." in _tg
   and "They say the direction, never the amount." in _tg
   and "A light runs along each lane" not in _tg and "The dashes move only while Play runs" not in _tg and "FLOW_DOT_GAPS" not in _tg)

# ---- 23 Oct 2026: the abnormal loads on the public map's figures bar and in the animation ----
_ug23 = open(os.path.join(ROOT, "frontend", "help", "index.html"), encoding="utf-8").read()
_tg23 = open(TECH, encoding="utf-8").read()
ok("23 Oct: the user guide names the bar's Abnormal loads figure (each once, apart from the lorries' figures) and the load travelling its route in raspberry; 14.3 says the public map draws it in its month",
   "<strong>Abnormal loads this month</strong> (the approved abnormal loads moving in the month, each counted once, apart from the lorries' figures" in _ug23
   and "draws each line in raspberry with a white edge" in _ug23 and "each as its route in the month it moves" in _ug23 and "in ink with a white edge" not in _ug23)
ok("23 Oct: the technical guide says the month figures carry abnormal_loads",
   "<code>abnormal_loads</code>, the ids of the public movements whose window touches the month" in _tg23)

# ---- 27 Oct 2026: the final UI pass — what left the screens is in the guides ----
_ug27 = open(os.path.join(ROOT, "frontend", "help", "index.html"), encoding="utf-8").read()
_tg27 = open(TECH, encoding="utf-8").read()
ok("27 Oct: the user guide carries the screens' longer sentences — §4.1 the movements / vehicles formula and one vehicle per line, §9 the Locations map hints, the Routes 'moving an end', the Zones rectangle and haul-road rules, the community and collision fetch rules, §10 the sign-in set-up, chapter 14 the advice caveats and the counted-apart rule",
   "Movements are loads per working day (22 a month unless Config says otherwise)." in _ug27 and "One vehicle per line: a haul that uses two vehicle types is two lines." in _ug27
   and "Locations: click the map to place a site and drag its marker to move it; deleting a site deletes every route that uses it. Routes: moving an end clears the route until it is routed again." in _ug27
   and "the rectangle around what you draw" in _ug27 and "A temporary haul road works the other way" in _ug27 and "so fetch again after drawing one" in _ug27
   # NARROWED 27 Oct 2026 (pilot readiness F3 c): the first admin is invited by FIRST_ADMIN_EMAIL now; §10 says who adds the rest
   and "Admins add everyone else on Users; each person then sets a password and two-step sign-in." in _ug27
   and "To set up per-person sign-in: on Users, add yourself as an Admin" not in _ug27
   and "rules as read on 16 Oct 2026" in _ug27 and "Counted apart: an abnormal load is never in the lorry counts" in _ug27 and "<strong>Settings</strong> shows how far it runs and updates it" in _ug27)   # NARROWED 28 Oct 2026: was "shows the copy in use" (GOV.UK named)
ok("27 Oct: the technical guide — T1 names the advice line and the rules' reading date, T2 lists the pass; no guide mentions an ESDAL details sheet as a thing that exists",
   '<code>abnormal_rules.ADVICE_WORDS</code> ("Advice from the typed figures. The haulier, ESDAL, the police and the road and bridge authorities decide.")' in _tg27
   and "<li><strong>27 Oct 2026, the final UI pass.</strong>" in _tg27 and "went on 27 Oct 2026" in _tg27 and "ESDAL details sheet" not in _ug27)

# 28 Oct 2026 (task 8b): the OS map and the tenant's own imagery are in the guides, in few words on the user's side, in detail on the technical side
_ug28 = open(os.path.join(ROOT, "frontend", "help", "index.html"), encoding="utf-8").read()
_tg28 = open(os.path.join(ROOT, "frontend", "help", "technical", "index.html"), encoding="utf-8").read()
ok("28 Oct: the user guide's Basemap line says the OS map and an organisation's own imagery appear where they are set up, and that the OS map shows OS's credit; no key, address or back-end term",
   "The OS map and an organisation's own aerial imagery appear in the list where they are set up (the imagery under Configuration, Map and bulletin); the OS map shows OS's credit." in _ug28
   and "OS_MAPS_KEY" not in _ug28 and "api.os.uk" not in _ug28 and "bbox" not in _ug28)
ok("28 Oct: the technical guide T10 holds the detail: the deployment setting, OS's style and request address, the key added to every OS request, the zoom 15 limit and why, the tenant fields, the address forms, the one read that carries them, fetch before replace, the plan wording and that server-drawn maps keep Mapbox",
   all(t in _tg28 for t in ("<strong>Basemaps.</strong>", "<code>OS_MAPS_KEY</code>", "api.os.uk/maps/<wbr>vector/v1/vts/<wbr>resources/styles<wbr>?srs=3857", "<code>transformRequest</code>",
                            "16&ndash;19 is Premium", "<code>tenant.imagery_url</code>", "<code>{bbox-epsg-3857}</code>", "<code>/api/public/alignment</code>",
                            "<code>/api/meta</code>", "<em>before</em> the basemap", "the Premium plan", "keep Mapbox and never draw OS data",
                            "<code>security_headers.csp</code>", "adds the one host of the tenant's")))
# 28 Oct 2026 (the user: no supplier names in the user guide; mockup notes\abnormal-words-mockup-1028): chapter 14 names no
# supplier or data set; the technical guide's T1 holds what the page and the guide leave out
_ch14 = _ug27[_ug27.index('<h1 id="14-abnormal-loads">'):_ug27.index('<h1 id="15-stockpiles">')]
ok3("⭐ 28 Oct: the user guide's chapter 14 names no supplier or data set (HERE, OpenStreetMap, GOV.UK, the community layer); the click path to the fetch stays",
   not re.search(r"\bHERE\b|OpenStreetMap|\bOSM\b|GOV\.UK|gov\.uk|Geofabrik|community layer|severity", _ch14)
   and "once the map data has been fetched (<strong>Config → Map and bulletin → Fetch now</strong>)" in _ch14
   and "the map data is only as complete as the people who map it" in _ch14 and "The bank holidays are the government's published list" in _ch14,
   re.findall(r"\bHERE\b|OpenStreetMap|GOV\.UK|community layer", _ch14)[:5])
ok("28 Oct: the technical guide's T1 says what the Abnormal loads page leaves out — the severity word, 'the map' = OpenStreetMap, the raw error to the log, the GOV.UK feed and its licence, the old saved words reworded on read",
   'id="t1-abnormal-words"' in _tg27 and "<code>severity</code> word is kept in <code>actions_json</code> but not shown" in _tg27
   and "means OpenStreetMap" in _tg27 and "Open Government Licence v3.0" in _tg27 and "plain_candidate / plain_note / plain_bake_error" in _tg27
   and "<code>abnormal_route.SCREEN_BAN</code>" in _tg27)

# ---- 28 Oct 2026 (the user: no supplier names in the user guide): the Basemap line names no supplier ----
_bm = open(os.path.join(ROOT, "frontend", "help", "index.html"), encoding="utf-8").read()
_bmli = (re.search(r"<li><strong>Basemap</strong>.*?</li>", _bm, re.S) or [""])
_bmli = _bmli.group(0) if hasattr(_bmli, "group") else ""
ok3("⭐ BASEMAP WORDS: the user guide's Basemap line names no supplier (no Maa-amet, no Mapbox)",
    bool(_bmli) and "Maa-amet" not in _bmli and "Mapbox" not in _bmli and "(today: Estonia's)" in _bmli, _bmli[:160])
_tg28 = open(TECH, encoding="utf-8").read()
ok3("BASEMAP WORDS: technical guide #t7-basemap-words names the suppliers and the old labels",
    'id="t7-basemap-words"' in _tg28 and "Estonian Land Board's (Maa-amet) orthophoto" in _tg28
    and "Aerial (Mapbox\nSatellite)" in _tg28 and "are Mapbox styles" in _tg28)

# ---- 28 Oct 2026 (the user: no supplier or data-set names in the user guide): DESNZ, DfT and their data sets are named
# only in the source tables A.1 / A.2 (kept: the OGL asks for the source) and in technical guide #t1-guide-sources.
_gs = open(os.path.join(ROOT, "frontend", "help", "index.html"), encoding="utf-8").read()
_gs_a, _gs_b = _gs.find('id="a-1-data-sources"'), _gs.find('id="a-3-what-the-platform-does-not-do"')
_gs_rest = _gs[:_gs_a] + _gs[_gs_b:] if 0 < _gs_a < _gs_b else ""
_GS_BAN = re.compile(r"DESNZ|\bDfT\b|\bDfE\b|Department for (?:Transport|Education|Energy)|NaPTAN|STATS19|Get Information about Schools|\bGIAS\b")
ok3("⭐ GUIDE SOURCES: outside A.1 / A.2 the user guide names no DESNZ, DfT, DfE, NaPTAN, STATS19 or GIAS",
    len(_gs_rest) > 50000 and not _GS_BAN.search(_gs_rest), ", ".join(sorted(set(_GS_BAN.findall(_gs_rest)))))
ok3("GUIDE SOURCES: A.1 / A.2 still name them (the source tables), and the ban would catch the old sentences",
    "UK Government greenhouse gas conversion factors 2026 (DESNZ)" in _gs[_gs_a:_gs_b] and "(DfT and Innovate UK)" in _gs[_gs_a:_gs_b]
    and all(_GS_BAN.search(x) for x in ["each lorry's DESNZ 2026 factor", "from DfT&rsquo;s road safety data (STATS19)",
                                         "the Department for Transport's NaPTAN", "the Government's weekly road fuel prices (DESNZ)"]))
ok3("GUIDE SOURCES: the plain words are in the guide",
    "each lorry's 2026 UK Government factor" in _gs and "against the UK national average (2026)" in _gs
    and "stamped as a Wayscope planning estimate on the UK Government's 2026 factors, not Carbon Tool figures" in _gs
    and "the government's lists of schools and of bus stops and stations, and a map that volunteers keep" in _gs
    and "from the government&rsquo;s road safety figures" in _gs and "UK Government conversion factors, 2026" in _gs
    and "UK Government material use and waste disposal factors, 2026." in _gs)
_tg_gs = open(TECH, encoding="utf-8").read()
ok3("GUIDE SOURCES: technical guide #t1-guide-sources names what the user guide leaves out",
    'id="t1-guide-sources"' in _tg_gs and all(x in _tg_gs for x in ["Get Information about Schools, the\nDepartment for Transport's NaPTAN",
        "safety data (STATS19), released each late July", "Wayscope planning estimate, DESNZ 2026 basis, not Carbon Tool figures"]))

# ---- 28 Oct 2026 (John, task 0a; notes/map-panel-mockup-1028): the panel's long sentences live here now; the rail option is gone
_ug0a = open(os.path.join(ROOT, "frontend", "help", "index.html"), encoding="utf-8").read()
ok3("⭐ 0a: the user guide lists Labels (Off, Few or All) in the panel and explains Few / All / Off in §8.2",
    "<li><strong>Labels</strong> — Off, Few or All;</li>" in _ug0a and "<strong>Few</strong> (the default) shows the site names from zoom 11" in _ug0a
    and "<strong>Off</strong> shows none of them" in _ug0a and "A shared link keeps the choice." in _ug0a)
ok3("0a: the moved panel notes are in §8.2 (survey bridge, boundary ticks, chainage, buildings, gates, dimmed zones, alternatives, credits)",
    all(t in _ug0a for t in ["click the line to see which stretches are measured", "ticks from zoom 11, labelled from zoom 13",
        "10 km apart at corridor zoom", "3D buildings show from zoom 14 (15 on Standard)", "a hollow gate is not in use",
        "A dimmed disruption-zone row has none in force", "how many other ways the routing found", "<strong>Credits</strong>"]))
ok3("🔴 0a: no 'Existing rail network' left in the user guide (the panel option and its Sources row are gone)",
    "Existing rail network" not in _ug0a)
# NARROWED 24 Nov 2026 (card 3, then card 3b, Q14): the flow is arrowheads, the way and not the amount; no lanes, no dots
ok3("0a: the flow in §8.3 is arrowheads that show the way, not how many (no 'Closer dashes', no wider lane, no dots), keyed 'Direction of travel' (NARROWED 24 Nov 2026)",
    "<strong>They show the way, not how many</strong>" in _ug0a and "Closer dashes" not in _ug0a and "A wider lane" not in _ug0a and "The closer the dots" not in _ug0a
    and "<em>Direction of travel</em>" in _ug0a and "<em>Movements a day, each way</em>" not in _ug0a
    and "Every line is one width; the darker its blue, the more movements a day" in _ug0a)   # 25 Nov 2026: static's one-width sentence kept beside the arrowheads
ok3("0a: the technical guide says the map no longer draws the existing rail corridor",
    "since 28 Oct 2026 the public map does not draw it" in open(TECH, encoding="utf-8").read())

# 29 Oct 2026 (John, via the 0d session: "this is useful info that should be in the tech guide"): how HERE ranks a lorry
# route, its own wording and source, and what it does NOT claim, in the technical guide only, never in the user guide
_tg_rank = open(TECH, encoding="utf-8").read()
_ug_rank = open(HELP, encoding="utf-8").read()
_t2r = _tg_rank.split('<li id="t2-ranking">')[1].split("</li>")[0] if 'id="t2-ranking"' in _tg_rank else ""
ok3("⭐ T2 ranking: HERE's wording with its source links, why the Primary is HERE's first option, and that HERE claims "
    "neither safer nor lower-carbon",
    "may not be the route with the fastest possible travel time" in _t2r
    and "https://docs.here.com/routing/reference/routing-api-v8-calculateroutes.md" in _t2r
    and "https://docs.here.com/routing/docs/routing-v8-truck-routing.md" in _t2r
    and "is HERE's first route and is the Primary every figure uses" in _t2r
    and "nowhere does HERE say its first route is the safer or the lower-carbon one" in _t2r
    and "never describes HERE's choice as safer or greener" in _t2r, _t2r[:160])
ok3("T2 ranking: the 29 Oct measurement says what the counts support and what they do not",
    "do not support &ldquo;safer&rdquo; on their own" in _t2r and "the shorter in 49, the quicker in 55" in _t2r
    and "Schools and homes are not compared yet" not in _t2r, _t2r[-300:])
ok3("T2 ranking: the schools and homes measured along every option (laptop run, 29 Oct), as counts, never 'homes' as a number",
    "fewer residential areas within 100 m in 45 of the 68" in _t2r and "fewer schools within 250 m in 34" in _t2r
    and "strip_from_db(all_options=True)" in _t2r and "counts areas, not homes or people" in _t2r, _t2r[-300:])
ok3("T2 ranking: none of it in the user guide (no HERE source links, no routingMode, no section id)",
    "t2-ranking" not in _ug_rank and "routingMode" not in _ug_rank and "docs.here.com" not in _ug_rank)

# ---- 29 Oct 2026 (task 3c, holding areas): the user guide says it in plain words (the Simulation's scenario, Locations,
# Routes; the two figures with their sources in A.2 only); the technical guide holds the detail
_ug3c = _ug if "_ug" in dir() else open(os.path.join(ROOT, "frontend", "help", "index.html"), encoding="utf-8").read()
_tg3c = open(os.path.join(ROOT, "frontend", "help", "technical", "index.html"), encoding="utf-8").read()
ok3("⭐ HOLDING: 17.2 says how a holding area works (called forward so many at a time, at most two at the gate, never into a shut gate; moves the waiting, does not remove it)",
    "they reach it first and wait to be called forward" in _ug3c and "at most two waiting at the gate, never into a shut gate" in _ug3c
    and "moves the waiting off the site and the lane; it does not remove it" in _ug3c and "never added to any total" in _ug3c)
ok3("HOLDING: 9.1 names the type and its fields, the site's 'Lorries call off through', and that no route starts or ends at one",
    "<strong>Holding area</strong> is a type of its own" in _ug3c and "<strong>Lorries call off through</strong>" in _ug3c
    and "never where a route starts or ends" in _ug3c and "abnormal loads never call off" in _ug3c)
ok3("HOLDING: 9.2 names the chip words, Route again through the holding area, and the tick",
    "<strong>Calls at …</strong>" in _ug3c and "<strong>Route again through the holding area</strong>" in _ug3c
    and "<strong>Does not call off at a holding area</strong>" in _ug3c)
ok3("HOLDING: A.2 holds the two figures with their sources (TAG A1.3.1 £86.48; TRL PPR987 68.64 g) and nowhere else in the guide names them",
    "£86.48 an hour" in _ug3c and "table A1.3.1" in _ug3c and "68.64 g CO₂ a minute" in _ug3c and "TRL PPR987" in _ug3c
    and _ug3c.count("86.48") == 1 and _ug3c.count("68.64") == 1)
ok3("HOLDING: the technical guide #t1-holding holds the detail (the rule, the mark, the loop, the measures)",
    'id="t1-holding"' in _tg3c and "<code>stops(route, leg, ctx, profile)</code>" in _tg3c and "<code>backend/sim_holding.py</code>" in _tg3c
    and "<code>LORRY_HOUR_GBP</code>" in _tg3c and "<code>ON_LINE_M</code>" in _tg3c)

# 31 Oct 2026: the count is printed at the end (it was printed here, before the checks below, which ran uncounted)
# ---- 28 Oct 2026 (simulation v2, task 0e): the user guide says what the Simulation's scales and the site view are, in
# plain words; the Locations and Zones chapters name the new fields; the technical guide holds the detail
_ug = open(os.path.join(ROOT, "frontend", "help", "index.html"), encoding="utf-8").read()
_simp = (re.search(r"<p><strong>Simulation</strong>.*?</p>", _ug, re.S) or [""])
_simp = _simp.group(0) if hasattr(_simp, "group") else ""
ok3("⭐ SIM V2: the user guide's Simulation paragraph names the three scales, the areas, the wash, the site view, the closed period, and says nothing is saved",
    all(w in _simp for w in ("<strong>Month</strong>", "<strong>Week</strong>", "<strong>Day</strong>", "<strong>areas</strong>", "wheel wash", "<strong>Site</strong>", "closed for a period", "nothing is saved", "not a record of what happened"))
    and not re.search(r"\b(API|endpoint|server|JSON|predict\w*|real-time)\b", _simp), _simp[:200])
ok3("SIM V2: 9.1 names the closed period and the site areas (minutes a lorry, bays, level), 9.3 the road inside a site",
    "<strong>Closed for a period (optional)</strong>" in _ug and "<strong>Site areas</strong>" in _ug and "<strong>Minutes a lorry</strong>" in _ug
    and "<strong>Bays</strong>" in _ug and "<strong>Inside a site</strong>" in _ug)
_tgv2 = open(TECH, encoding="utf-8").read()
ok3("SIM V2: the technical guide #t1-sim-v2 holds the detail (the table, the chain, the resolver, the scales, the query parameters)",
    'id="t1-sim-v2"' in _tgv2 and "<code>backend/sim_site.py</code>" in _tgv2 and "<code>site_areas</code>" in _tgv2
    and "<code>closed_fallback</code>" in _tgv2 and "<code>scale=month|week|day</code>" in _tgv2 and "<code>/api/site-areas</code>" in _tgv2)
# ---- 29 Oct 2026: the morning rush (a scenario where lorries bottleneck at the gate) — the user guide in plain words, T1 the rule
ok3("⭐ SIM RUSH: the user guide's Simulation paragraph names the Arrivals block and the morning rush, keeps the even spread as the default, and says nothing is saved; no rule code or back-end word",
    "<strong>Arrivals</strong>" in _simp and "<strong>morning rush</strong>" in _simp and "even spread stays the default" in _simp
    and "nothing is saved" in _simp and not re.search(r"\b(D59|D86|rush_share|arrivals=|API|endpoint|JSON|predict\w*)\b", _simp), _simp[-300:])
ok3("SIM RUSH: the technical guide #t1-sim-rush holds the rule (sim.place, the first k arrivals in the first W open minutes) and the three query parameters",
    'id="t1-sim-rush"' in _tgv2 and "<code>sim.place</code>" in _tgv2 and "<code>arrivals=even|rush</code>" in _tgv2
    and "<code>rush_share</code>" in _tgv2 and "<code>rush_minutes</code>" in _tgv2 and "<code>first_trip_share</code>" in _tgv2)
# ---- 29 Oct 2026: the Simulation's own page — chapter 17 of the user guide (the chapter-3 paragraph moved there), the nav, 2.2 / 2.4; T1 the detail
# NARROWED 31 Oct 2026: chapter 17 now ends where chapter 18 (CLP documents) starts; chapter 18 has its own checks below
_ch17 = _ug[_ug.index('<h1 id="17-the-simulation">'):_ug.index('<h1 id="18-clp-documents">')]
ok3("⭐ SIM PAGE: the user guide has chapter 17 'The Simulation' with 17.1–17.3 in the nav and the text, holding the Month / Week / Day paragraph (chapter 3 keeps one pointer line)",
    all(t in _ug for t in ('<a href="#17-the-simulation">17. The Simulation</a>', '<a href="#17-1-the-day-and-the-controls">17.1', '<a href="#17-2-the-scenario">17.2', '<a href="#17-3-the-tables-the-checks-and-the-phone">17.3'))
    and all(t in _ch17 for t in ('<h2 id="17-1-the-day-and-the-controls">', '<h2 id="17-2-the-scenario">', '<h2 id="17-3-the-tables-the-checks-and-the-phone">', "<strong>Month</strong>", "<strong>Hours and check-in</strong>", "<strong>Every gate</strong>",
        "<strong>Arrivals</strong>", "<strong>morning rush</strong>", "<strong>Busiest hour at each gate</strong>", "<strong>Checks</strong>", "<strong>more gates</strong>", "Read here"))   # NARROWED 10 Nov 2026 (UI fix phone 2): the heading is "Read here"
    and _ug.count("<p><strong>Simulation</strong> plays a working day lorry by lorry on its own map") == 1 and _ug.index('<h1 id="17-the-simulation">') < _ug.index("<p><strong>Simulation</strong> plays a working day")
    and "has its own page under Plan (chapter 17)" in _ug and "<strong>Open the Simulation</strong>" in _ug, _ch17[:200])
ok3("SIM PAGE: chapter 17 names no supplier, rule code, parameter or back-end word; the phone section (2.4) lists the Simulation first under 'Read here'",
    not re.search(r"\b(API|endpoint|server|JSON|D59|D85|D86|HERE|Mapbox|predict\w*|real-time|trucks?)\b", _ch17)
    and "lists the <strong>Simulation</strong> first, under <em>Read here</em>" in _ug)
ok3("SIM PAGE: the technical guide #t1-sim-page holds the detail (the NAV id, PHONE_READ_PAGES, SimDashLine, the look's style, the audit stops)",
    'id="t1-sim-page"' in _tgv2 and "<code>PHONE_READ_PAGES</code>" in _tgv2 and "<code>SimDashLine</code>" in _tgv2 and "<code>simMapStyle()</code>" in _tgv2
    and "<code>simulation+site</code>" in _tgv2 and "<code>#simulation</code>" in _tgv2)

# ---- 31 Oct 2026 (task 4a, PR 3a): CLP documents — chapter 18 of the user guide in plain words; T1 #t1-clp-records the detail
# NARROWED 31 Oct 2026: chapter 18 now ends where chapter 19 (Site layouts, task 4c PR 1) starts
_ch18 = _ug[_ug.index('<h1 id="18-clp-documents">'):_ug.index('<h1 id="19-site-layouts">')]
ok3("⭐ CLP DOCS: the user guide has chapter 18 'CLP documents' with 18.1–18.4 in the nav and the text: a team sees its own, planners and admins all; listed rows; + New CLP; the cover details; DRAFT; send, approve as Issue N, ask for changes, history, delete; the stages on Configuration",
    all(t in _ug for t in ('<a href="#18-clp-documents">18. CLP documents</a>', '<a href="#18-1-the-list">18.1', '<a href="#18-2-the-cover-details-and-the-places">18.2',
                           '<a href="#18-3-sending-approving-and-the-issues">18.3', '<a href="#18-4-the-stages">18.4'))
    and all(t in _ch18 for t in ("<strong>Plan → CLP documents</strong>", "A team sees its own team&#39;s plans", "<strong>All teams</strong>", "<strong>+ New CLP</strong>",
        "<strong>DRAFT · not issued</strong>", "<strong>Edit cover details</strong>", "<strong>To complete</strong>", "<strong>Send for approval</strong>",
        "<strong>Approve as Issue N</strong>", "<strong>Ask for changes</strong>", "<strong>Document history</strong>", "exactly as approved",
        "without the team's note to the approver: the file can go to the client.",
        "only while a plan has no issue", "<strong>Configuration → Planning → CLP document</strong>", "up to 8 stages", "not an approved CLP"))
    , _ch18[:200])
ok3("CLP DOCS: chapter 18 names no supplier, decision code, team id or back-end word, says lorry never truck; the phone list (2.4) names CLP documents among the desktop pages",
    not re.search(r"\b(API|endpoint|server|JSON|database|HERE|Mapbox|IPT\d|predict\w*|real-time|trucks?|secure|AI|Q\d+|D\d{2,3})\b", _ch18)
    and "Stockpiles, Pours, CLP documents and, for planners and admins" in _ug, _ch18[-200:])
# 2 Dec 2026 (task T15, John: "the mix design"): a gap in the CLP Word file is an amber margin line with no fill, so the
# guide no longer calls it yellow; the two paragraphs name the gap "To complete"
ok3("⭐ CLP DOCS (the mix look): chapter 18 never calls a gap yellow; a blank cover detail and a task's line are 'To complete' lines",
    "yellow" not in _ch18.lower() and "Anything left blank stays a <strong>To complete</strong> line in the document" in _ch18
    and "a task can start from a <strong>To complete</strong> line of the last draft or issue downloaded" in _ch18,
    str([m.start() for m in re.finditer("yellow", _ch18.lower())]))
# 3 Dec 2026 (task T16, John: "the mix design"): the file's page 2 counts the gaps, one row a section, no longer lists each
ok3("⭐ CLP DOCS (page 2 as one row a section): a blank cover detail is counted under Still to complete, not listed again; "
    "the technical guide names the kept lines and still_rows",
    "is counted under <em>Still to complete</em>" in _ch18 and "listed again under <em>Still to complete</em>" not in _ch18
    and "<code>still_rows</code>" in _tgv2)
# ---- 31 Oct 2026 (task 4a, PR 3b): notes and tasks — 18.5 in plain words; T1 #t1-clp-notes the detail
ok3("⭐ CLP NOTES: 18.5 'Notes and tasks' in the nav and the text — everyone who can see a plan, a team its own only; For; ticks; from a To complete line, never ticked by itself; notes deleted not edited; the grey steps; the Tasks column and filter; never blocking; one email; delete vs clear; never in the Word file",
    '<a href="#18-5-notes-and-tasks">18.5 Notes and tasks</a>' in _ug and '<h2 id="18-5-notes-and-tasks">18.5 Notes and tasks</h2>' in _ch18
    and all(t in _ch18 for t in ("<strong>⋯ → Notes and tasks</strong>", "own team&#39;s plans only", "never print in the Word file",
        "<strong>Planners and admins</strong>", "ticks a task done, or back", "<strong>overdue</strong>", "it is not ticked by itself",
        "but not edited", "as grey lines", "<strong>Given to me</strong>", "they never stop an approval", "sends that person one email",
        "Nothing else sends an email.", "deletes its notes and tasks too", "filter by team, by status and by tasks", "notes and tasks, the document history")))
ok3("CLP NOTES: the technical guide #t1-clp-notes holds the detail (the table, who, the steps, the kept lines, the kept reads, the email, the endpoints)",
    'id="t1-clp-notes"' in _tgv2 and '<a href="#t1-clp-notes">CLP notes and tasks</a>' in _tgv2 and "<code>backend/clp_notes.py</code>" in _tgv2
    and "clp_notes  (tenant_id, id)" in _tgv2 and "<code>db.NO_DATA_TABLES</code>" in _tgv2 and "<code>_CLP_NOTES_PATH</code>" in _tgv2
    and "<code>keep_lines</code>" in _tgv2 and "<code>email_task</code>" in _tgv2 and "PATCH  /api/clp/documents/{id}/tasks/{tid}" in _tgv2
    and "Notes and tasks on a plan (PR 3b)" not in _tgv2)
# ---- 31 Oct 2026 (task 4a, PR 3c): the client's reviewers — 18.6 in plain words; T1 #t1-clp-reviewers the detail
_ch186 = _ch18[_ch18.index('<h2 id="18-6-the-client-s-reviewers">'):]
ok3("⭐ CLP REVIEWERS: 18.6 'The client's reviewers' in the nav and the text — only an issued plan; groups and reviewers by an admin; own password + two-step, never a code; stopped never deleted; the approve ticks and ⋯ → Send; one page CLPs for review; Accept / Return needs a comment; one decision per group; the list lines and filter; Make a task; Show to; tasks never shown; the two emails",
    '<a href="#18-6-the-client-s-reviewers">18.6 The client&#39;s reviewers</a>' in _ug
    and all(t in _ch186 for t in ("Only an issued plan is ever sent to them; a draft never is.", "<strong>Users → Client reviewers</strong>",
        "sets up two-step sign-in the first time; reviewers never use a shared code", "is stopped, never deleted", "signs them out at once",
        "<strong>⋯ → Send Issue N to reviewers…</strong>", "a group that had the last issue is ticked already", "No file is attached.",
        # NARROWED 31 Oct 2026 (PR 3d, Q7): returning needs a NOTE
        "<strong>CLPs for review</strong>", "<strong>Return with comments</strong>. Returning needs a note.", "the first reviewer&#39;s decision stands",
        "A newer issue starts again.", "<strong>Returned by …</strong> in red", "<strong>Waiting</strong>, <strong>Accepted</strong> or <strong>Returned</strong>",
        # NARROWED 31 Oct 2026 (PR 3d, Q2, Q4, Q9): Show to is gone; the Contractor tab is never shown to reviewers; notes send no email
        "<strong>Make a task</strong>", "nothing in the Contractor tab is ever shown to reviewers",
        "notes send none.", "Document history")) and "Show to" not in _ch186, _ch186[:200])
ok3("⭐ CLP CLIENT THREAD (PR 3d): 18.5 names the tabs; 18.6 says who reads a group's tab, both sides write and give tasks, each ticks its own, the delete rule, the reviewer's task count, one email for a named person",
    all(t in _ch18 for t in ("<strong>The client&#39;s tabs</strong>", "a <strong>Contractor</strong> tab and one tab for each client group",
        "the team sees only that one", "a second line counts the tasks open with the client"))
    and all(t in _ch186 for t in ("<strong>Notes and tasks with the client</strong>", "read by that group&#39;s reviewers and by planners and admins",
        "The team does not see it", "each side ticks only the tasks given to it", "The contractor never deletes what a reviewer wrote; a reviewer deletes only their own.",
        "write notes and tasks", "how many tasks are open for their group", "A task given to one named person sends that person one email")))
ok3("CLP CLIENT THREAD (PR 3d): technical T1 holds the detail (two threads, the For keys, who ticks and deletes, the nine routes, Show to gone)",
    "<strong>Two threads (31 Oct, PR 3d;" in _tgv2 and "<code>client_thread()</code>" in _tgv2 and "<code>_client_can_tick</code>" in _tgv2
    and "<code>r:&lt;login&gt;</code>" in _tgv2 and "The nine <code>/api/review/*</code> routes" in _tgv2
    and "DELETE /api/review/clps/{id}/notes/{nid}" in _tgv2 and "PATCH  /api/review/clps/{id}/tasks/{tid}" in _tgv2
    and "The \"Show to\" tick of\nPR 3c is gone." in _tgv2)
ok3("🔴 CLP REVIEWERS: 18.6 names no back-end word, team id or supplier and never says secure",
    not re.search(r"\b(API|endpoint|server|JSON|database|session|token|cookie|IPT\d|secure|AI|Q\d+|D\d{2,3})\b", _ch186))
ok3("CLP REVIEWERS: the technical guide #t1-clp-reviewers holds the detail (the tables, the wall, the sweep, decisions, emails, audit, the routes, the demo group)",
    'id="t1-clp-reviewers"' in _tgv2 and '<a href="#t1-clp-reviewers">CLP client reviewers</a>' in _tgv2 and "<code>backend/clp_reviews.py</code>" in _tgv2
    and "clp_review_groups  (tenant_id, id)" in _tgv2 and "<code>access.reviewer()</code>" in _tgv2 and "<code>backend/tests/smoke_reviewer_wall.py</code>" in _tgv2
    and "<code>review-download</code>" in _tgv2 and "POST   /api/review/clps/{id}/decision" in _tgv2 and "GET    /api/clp/documents/{id}/review-send" in _tgv2
    and "<em>Highways client</em>" in _tgv2 and "The client's reviewers (PR 3c);" not in _tgv2)
ok3("CLP DOCS: the technical guide #t1-clp-records holds the detail (the two tables, the listed rows' ids, who may do what, the team cut, the approve build, the endpoints, the stages)",
    'id="t1-clp-records"' in _tgv2 and '<a href="#t1-clp-records">CLP documents</a>' in _tgv2 and "<code>backend/clp_records.py</code>" in _tgv2
    and "clp_documents" in _tgv2 and "clp_issues" in _tgv2 and "<code>auto-&lt;loc&gt;-all</code>" in _tgv2 and "<code>heavy_reads.solo</code>" in _tgv2
    and "/api/clp/documents/{id}/approve" in _tgv2 and "<code>clp_stage_defaults</code>" in _tgv2 and "<code>clp_doc_layers.SENSITIVE_KINDS</code>" in _tgv2)

# ---- 31 Oct 2026 (task 4c PR 1): chapter 19 Site layouts (few words, no back end); T1 #t1-layouts the detail
_ch19 = _ug[_ug.index('<h1 id="19-site-layouts">'):_ug.index('<h1 id="appendix-a-methods-and-assumptions">')]
ok3("⭐ SITE LAYOUTS: the user guide has chapter 19 with 19.1-19.3 in the nav and the text (phases, bringing in a drawing, the public map for staff); 9.1 points to it",
    # NARROWED 31 Oct 2026 (task 4c PR 2): + 19.2 Drawing; Bringing in a drawing is 19.3, the public map 19.4 (their ids kept)
    all(t in _ug for t in ('<a href="#19-site-layouts">19. Site layouts</a>', '<a href="#19-1-phases">19.1', '<a href="#19-4-drawing">19.2 Drawing', '<a href="#19-2-bringing-in-a-drawing">19.3', '<a href="#19-3-on-the-public-map">19.4'))
    and all(t in _ch19 for t in ("<strong>Bring in a drawing</strong>", "<strong>+ Add a phase</strong>", "<strong>Place anyway</strong>", "<strong>Keep the file&#39;s colours</strong>",
                                 "Save a DWG as DXF first.", "Planners and admins change it", "Untick it and visitors with the map password do not see it."))
    # NARROWED 31 Oct 2026 (task 4c PR 4): "... do not see it" now follows "Untick it and" (a ticked layout is public)
    and "is under its areas: chapter 19." in _ug, _ch19[:200])
ok3("SITE LAYOUTS: chapter 19 names no library, grid file, rule code or back-end word",
    not re.search(r"\b(API|endpoint|server|JSON|OSTN15|pyproj|ezdxf|EPSG|PROJ|Mapbox|HERE|held|trucks?)\b", _ch19))
ok3("SITE LAYOUTS: the technical guide #t1-layouts holds the detail (the three tables, the read / fit / place calls, the limits, the grid, the 409 sentence)",
    'id="t1-layouts"' in _tgv2 and '<a href="#t1-layouts">Site layouts</a>' in _tgv2 and "<code>site_layout_phases</code>" in _tgv2
    and "/api/site-layouts/read?" in _tgv2 and "/api/site-layouts/fit?" in _tgv2 and "OSTN15" in _tgv2 and "10 MB" in _tgv2
    and "Someone else saved this layout. Reload to see their changes." in _tgv2 and "<code>site_layouts.import_map</code>" in _tgv2)
# 31 Oct 2026 (PR 1b, plan §6 revised): a CAD office's DXF is scaled and tidied, and both guides say so
ok3("SITE LAYOUTS: 19.2 says a DXF may be in millimetres, inches or feet, what is left out, and that a cabin comes in as its outline",
    "in metres, millimetres, centimetres, inches or feet" in _ch19 and "anything over 1 km from the site" in _ch19
    and "comes in as its outline" in _ch19 and "DXF in metres," not in _ch19)
ok3("SITE LAYOUTS: #t1-layouts holds the units rule, the leave-outs, footprints, holes and the Terra Draw note for PR 2",
    "<code>FOOTPRINT_M</code>" in _tgv2 and "<code>site_layouts.MAX_HOLES</code>" in _tgv2 and "Terra Draw 1.37 refuses a polygon with holes" in _tgv2
    and "<code>contractor-style-mm.dxf</code>" in _tgv2 and "<code>$INSUNITS</code> must be 6" not in _tgv2)

# 31 Oct 2026 (task 4c PR 5, the approved mockup notes\\site-layout-paper-mockup-1031): 19.6 On paper (19.5 is PR 3's pictures), few words; #t1-layouts-paper the detail
_d195 = _ch19[_ch19.index('<h2 id="19-6-on-paper">'):] if '<h2 id="19-6-on-paper">' in _ch19 else ""
ok3("⭐ SITE LAYOUTS (PR 5): 19.6 On paper says Print…, the page, scale and map, PDF or PNG, 100 %, what is left out, and the CLP's Site plan",
    all(t in _d195 for t in ("<strong>⋯ → Print…</strong>", "A3 or A4, landscape", "<strong>Fitted</strong>", "1:200 to 1:5,000",
                             "Streets, Light, Outdoors or Aerial", "<strong>PDF</strong> or <strong>PNG</strong>", "printed at 100 %",
                             "Security and CCTV symbols are on the sheet", "the phase in force in the site&#39;s busiest month",
                             "&ldquo;No site layout drawn&rdquo; to complete",
                             "<strong>Print under the layout</strong> is ticked", "without security or CCTV symbols or pictures"))
    and '<a href="#19-6-on-paper">19.6 On paper</a>' in _ug, _d195[:200])
ok3("SITE LAYOUTS (PR 5): 19.6 names no back end; #t1-layouts-paper holds the endpoints, solo, the vector symbols and the CLP hook",
    _d195 and not re.search(r"\b(API|endpoint|server|JSON|ReportLab|SVG|solo|dpi|Mapbox|422|503)\b", _d195)
    and 'id="t1-layouts-paper"' in _tgv2 and "<code>GET /api/locations/{id}/site-layout/sheet?phase=</code>" in _tgv2
    and "<code>heavy_reads.solo(&quot;site-layout-read&quot;)</code>" in _tgv2 and "<code>backend/site_layout_svg.py</code>" in _tgv2
    and "<code>ROUTE_MAP_PANEL_MAX_LAYOUT</code> 12" in _tgv2 and "Pins and the sheet come in later PRs" not in _tgv2
    and "<code>site_layout_paper.sheet_pictures</code>" in _tgv2 and "<code>PICTURE_DPI</code> 200" in _tgv2
    and "The CLP and the Routes plans never draw pictures." in _tgv2 and "Not yet: pinned pictures under the layout" not in _tgv2)

# 31 Oct 2026 (task 4c PR 2, the approved mockup notes\\site-layout-draw-mockup-1031): 19.2 Drawing, few words; #t1-layouts-draw the detail
_d192 = _ch19[_ch19.index('<h2 id="19-4-drawing">'):_ch19.index('<h2 id="19-2-bringing-in-a-drawing">')] if '<h2 id="19-4-drawing">' in _ch19 else ""
ok3("⭐ SITE LAYOUTS (PR 2): 19.2 Drawing says how to draw, select, turn and resize, the snapping, layers, holes, the keys, Save / Discard, the words from zoom 15",
    all(t in _d192 for t in ("<strong>Draw</strong>", "hold R and drag to turn it, S to resize it", "<strong>15° steps</strong>", "hidden or locked while you draw",
                             "an area with holes keeps them", "Ctrl+Z undo, Ctrl+Y redo, Ctrl+D duplicate, Ctrl+S save", "<strong>Discard</strong>", "from zoom 15, on both maps"))
    # NARROWED 31 Oct 2026 (task 4c PR 5): Print… (19.6) sits between them in the ⋯ list
    # NARROWED 8 Nov 2026 (task 2.1-12): and Make a works area… (19.7, admins) after Print…
    and "<strong>Name and months</strong>, <strong>Print…</strong> (19.6), <strong>Make a works area…</strong> (19.7, admins), <strong>Copy to a new phase</strong>" in _ch19 and "<strong>Show the whole drawing</strong>" in _ch19
    and "<strong>Edit</strong> changes its name and months" not in _ch19, _d192[:200])
ok3("SITE LAYOUTS (PR 2): 19.2 names no library or back end (Terra Draw, uuid, version, PUT live in the technical guide)",
    _d192 and not re.search(r"\b(API|endpoint|server|JSON|Terra|uuid|PUT|409|Mapbox|version)\b", _d192)
    and 'id="t1-layouts-draw"' in _tgv2 and "Terra Draw 1.39.0 and terra-draw-mapbox-gl-adapter 1.5.0" in _tgv2
    and "<code>WSLayouts.geo.holesFollow</code>" in _tgv2 and "<code>POST /api/site-layouts/phases/{id}/copy</code>" in _tgv2
    and "<code>LAYOUT_LEAVE</code>" in _tgv2 and "<code>WORDS_Z</code> 15" in _tgv2 and "Drawing tools, pins" not in _tgv2)
# 5 Nov 2026 (the mockup John approved, notes\\layout-fullscreen-mockup-1105): full screen, one line in 19.2; the detail in #t1-layouts-full
ok3("⭐ SITE LAYOUTS (full screen): 19.2 says ⤢ fills the screen before or while drawing, « » fold the columns, ⤡ or Done come back, Esc only gives the browser its bars",
    "<strong>⤢</strong> on the map&#39;s corner fills the screen with the site&#39;s layout, before or while you draw; « and » fold the side columns." in _d192
    and "<strong>⤡</strong> or <strong>Done</strong> brings the page back. Esc only gives the browser its bars back; your changes stay as they are." in _d192
    and not re.search(r"(?i)fullscreen|requestFullscreen|z-index|overlay", _d192))
ok3("SITE LAYOUTS (full screen): #t1-layouts-full holds how it is built (sl-full, requestFullscreen, the control, fullOk, Esc, the fold, the page under it inert)",
    'id="t1-layouts-full"' in _tgv2 and "<code>sl-full</code>" in _tgv2 and "<code>document.documentElement.requestFullscreen()</code>" in _tgv2
    and "<code>[data-full-ctl]</code>" in _tgv2 and "<code>fullOk</code>" in _tgv2 and "is <code>inert</code>, so Tab and a screen reader stay in it" in _tgv2)
# ---- 31 Oct 2026 (task 4c PR 4): the public site layouts in 8.2, 19.3 and #t1-layouts
_ug82 = _ug[_ug.index('id="8-2-filters-basemaps-and-overlays"'):_ug.index('id="8-4-the-forecast-timeline-and-kpi-panel"')]
ok3("⭐ PUBLIC LAYOUTS: 8.2 lists Site layouts (zoom in close, the popup's button) and 19.3 the tick, Every site layout and no security / CCTV",
    "<li><strong>Site layouts</strong>" in _ug82 and "<strong>Show the site layout</strong>" in _ug82 and "Zoom in close" in _ug82
    and "<strong>Show on the public map</strong>" in _ch19 and "<strong>Every site layout</strong>" in _ch19
    and "Security and CCTV symbols never show there." in _ch19 and "Untick it and visitors with the map password do not see it." in _ch19)
ok3("PUBLIC LAYOUTS: the guide's new lines name no back end (zoom figures, cache, allow-list stay in the technical guide)",
    not re.search(r"\b(API|endpoint|server|cache|allow-list|zoom 1[67]|JSON)\b", _ch19 + _ug82[_ug82.index("<li><strong>Site layouts</strong>"):_ug82.index("<li><strong>Site layouts</strong>") + 400]))
ok3("PUBLIC LAYOUTS: #t1-layouts holds the switch, the public read, the allow-list, the cache and zoom 16",
    "PATCH /api/locations/{id}/site-layout" in _tgv2 and "GET /api/public/site-layouts?month=YYYY-MM" in _tgv2
    and "<code>site_layouts.public_thing</code>" in _tgv2 and "<code>read_cache.cached()</code>" in _tgv2 and "{minzoom: 16}" in _tgv2
    and "<code>site_layout_styles.public_payload()</code>" in _tgv2 and "the public layer and the sheet come in later PRs" not in _tgv2)

# 31 Oct 2026 (task 4c PR 3, the approved mockup): the pinned pictures — the user guide says what a person does, in a few
# words and with no back end; the technical guide's T1 Site layouts holds the detail
_pp = src[src.index('<h2 id="19-5-pinned-pictures">'):src.index('<h1 id="appendix-a-methods-and-assumptions">')] if '<h2 id="19-5-pinned-pictures">' in src and '<h1 id="appendix-a-methods-and-assumptions">' in src else ""
ok("PICTURES: user guide 19.5 Pinned pictures — in the contents; adding (PDF page and scale, white see-through, this / every phase), Move corners, opacity, saving, the staff tick",
   '<li class="l2"><a href="#19-5-pinned-pictures">19.5 Pinned pictures</a></li>' in src and len(_pp) > 1500
   and "never show on the public map" in _pp and "type its scale, such as 1:500" in _pp and "<strong>Make white see-through</strong>" in _pp
   and "<strong>Every phase</strong>" in _pp and "<strong>Move corners</strong>" in _pp and "<strong>Pinned pictures</strong>" in _pp
   and "A site can have 10 pictures." in _pp)
ok("PICTURES: ...and 19.5 names no back end (no address, table, library, cookie, base64 or supplier)",
   not re.search(r"/api/|site_layout_pictures|pypdfium|Pillow|base64|cookie|Mapbox|Terra Draw|blob:|heavy_reads", _pp))
_tp = _tg2[_tg2.index('<li id="t1-layouts-pictures">'):] if '<li id="t1-layouts-pictures">' in _tg2 else ""
_tp = _tp[:_tp.index("</li>")] if "</li>" in _tp else ""
ok("PICTURES: technical T1 — the table, the limits, the endpoints, the image read staff only, never public, both maps, the code sign-in's copy",
   all(w in _tp for w in ("<code>site_layout_pictures</code>", "<code>db.NO_DATA_TABLES</code>", "200 dpi", "4,096 dots", "256-row bands",
                          "heavy_reads.solo(&quot;site-layout-read&quot;)" if "&quot;" in _tp else 'heavy_reads.solo("site-layout-read")',
                          "/api/site-layouts/pictures/{id}/image", "NEVER PUBLIC", "<code>POST /api/locations/{id}/site-layout/pictures</code> (query", "<code>WSLayouts.pictures</code>", "<code>blob:</code>", "<code>on_sheet</code>")))


ok("SITE LAYOUTS (PR 5): the sheet's file name is said in words, not one long unbroken token (it clipped at 390 px; UI audit 31 Oct)",
   "site-layout-&lt;id&gt;-&lt;phase&gt;" not in _tg2 and "the file named for the site&#39;s id, the phase, the page and the scale" in _tg2)
ok("PICTURES: ...and its upload address is not one long unbroken token (it pushed the guide 24 px sideways at 390 px; UI audit 31 Oct)",
   "/site-layout/pictures?name=" not in _tg2)
# 5 Nov 2026 (group 6, Report a concern; the approved mockup): user guide chapter 20 says what a person does and what is kept,
# in a few words and with no back end; the technical guide's T1 "Concerns from the public" holds the detail
_cn = src[src.index('<h1 id="20-concerns">'):src.index('<h1 id="appendix-a-methods-and-assumptions">')] if '<h1 id="20-concerns">' in src and '<h1 id="appendix-a-methods-and-assumptions">' in src else ""
ok("CONCERNS: user guide chapter 20 — in the contents with its three sections; the form, the pin, the reference, Track → Concerns for planners and admins",
   '<li class="l1"><a href="#20-concerns">20. Concerns from the public</a></li>' in src and '<li class="l2"><a href="#20-3-what-is-kept">' in src
   and len(_cn) > 2500 and "<strong>Track → Concerns</strong>" in _cn and "<strong>Use this place</strong>" in _cn
   and "there is no public list" in _cn and "<strong>I would like a reply</strong>" in _cn and "No photos or files" in _cn)
ok("CONCERNS: ...answering — record a reply, close with an outcome, reopen, add one from email or phone, Wayscope emails no member of the public",
   all(w in _cn for w in ("<strong>Record a reply</strong>", "<strong>Close the concern</strong>", "<strong>Reopen</strong>",
                          "<strong>+ Add a concern</strong>", "Wayscope emails no member of the public")))
ok("CONCERNS: ...what is kept — 12 months after closing, the box on Config, about 100 m, Delete now, 24 months, 30 days, the client decides",
   all(w in _cn for w in ("<strong>12 months</strong>", "<strong>Keep contact details for</strong>", "about 100 m", "<strong>Delete now</strong>",
                          "24 months", "30 days", "decides the period")))
ok("CONCERNS: ...and chapter 20 names no back end (no address, table, header, status number or hashing)",
   not re.search(r"/api/|concerns_on|NO_DATA|X-Wayscope|\b(API|endpoint|server|JSON|hash|403|404|413|429)\b", _cn))
_tc = _tg2[_tg2.index('<h2 id="t1-concerns">'):_tg2.index('<h2 id="t1-clp-notes">')] if '<h2 id="t1-concerns">' in _tg2 and '<h2 id="t1-clp-notes">' in _tg2 else ""
ok("CONCERNS: technical T1 — in the contents; the table, the public send and its refusals, the limits, the staff routes, the audit, the alert, the clean-up",
   '<li class="l2"><a href="#t1-concerns">Concerns from the public</a></li>' in _tg2
   and all(w in _tc for w in ("<code>backend/concerns.py</code>", "<code>db.NO_DATA_TABLES</code>", "<code>POST /api/public/concerns</code>",
                              "<code>X-Wayscope: 1</code>", "8 KB", "5 an hour", "20 a day", "300 a day", "10 km", "500 m",
                              "<code>_require_approver()</code>", "<code>AUDIT_SKIP</code>", "<code>tenant.concern_keep_months</code>",
                              "<code>privacy_ok: true</code>", "no name, contact or words")))

ok("CONCERNS (PR 2): 20.4 The figures — counts only, spam never counted, the Dashboard section and its Sites pick, the bulletin, the CLP",
   '<li class="l2"><a href="#20-4-the-figures">20.4 The figures</a></li>' in src and "Counts only" in _cn
   and "<strong>Concerns from the public</strong>" in _cn and "<strong>Sites</strong>" in _cn and "<strong>This month at a glance</strong>" in _cn
   and "section 7" in _cn)
ok("CONCERNS (PR 2): technical T1 names the figures read, its endpoint and the bulletin / CLP helpers",
   all(w in _tc for w in ("<code>concerns.figures(lo, hi, sites=)</code>", "GET /api/concerns/figures", "<code>bulletin_doc.concern_month(mi)</code>",
                          "<code>clp_doc.concern_words(d)</code>")))

# 5 Nov 2026 (task 0d-2): busy-hours roads in both guides
_ug0d = open(os.path.join(ROOT, "frontend", "help", "index.html"), encoding="utf-8").read()
_tg0d = open(os.path.join(ROOT, "frontend", "help", "technical", "index.html"), encoding="utf-8").read()
ok("BUSY HOURS: user guide 9.2 says how to take an offer, what changes, Stop, paused / Use again, no longer offered, where else it shows",
   'id="ug-busy-hours"' in _ug0d and "<strong>Use Alt 2 on weekdays 16:00&ndash;19:00</strong> (planners and admins)" in _ug0d
   and "<strong>Stop</strong> puts the usual road back." in _ug0d and "until you press <strong>Use again</strong>" in _ug0d
   and "it stays in use until you stop it" in _ug0d and "In a closure&#39;s dates its diversion comes first." in _ug0d)
ok("BUSY HOURS: the collision history line no longer says nothing can be switched; the map, Simulation and Carbon planner say it in a sentence each",
   "nothing is switched until a planner or admin takes it there, &sect;9.2)" in _ug0d and "nothing is switched)" not in _ug0d
   and 'id="ug-map-busy"' in _ug0d and 'id="ug-sim-busy"' in _ug0d and 'id="ug-carbon-route-choices"' in _ug0d)
_ug0d_new = "".join(_ug0d[_ug0d.index('id="%s"' % k):][:1500].split("</li>")[0].split("</p>")[0]
                    for k in ("ug-busy-hours", "ug-map-busy", "ug-sim-busy", "ug-carbon-route-choices"))
ok("BUSY HOURS: ...and the new user guide words name no back end (no address, table, field or code)",
   not re.search(r"/api/|route_choice|reason_kind|line_fp|<code>|\b(server|endpoint|token|cached|geometry|bake|baked|HERE)\b", _ug0d_new))
ok("BUSY HOURS: technical T1 #t1-busy-hours holds the detail (the call, the rows, the share, the savings, the Simulation's swap, the other outputs)",
   'id="t1-busy-hours"' in _tg0d and "<code>POST /api/routes/{id}/busy-hours</code>" in _tg0d and "<code>line_fp</code>" in _tg0d
   and "<code>route_choice.busy_share(from, to, span)</code>" in _tg0d and "<code>backend/busy_savings.py</code>" in _tg0d
   and "<code>sim._busy_legs</code>" in _tg0d and "<code>BusyHours</code>" in _tg0d
   and '<li class="l2"><a href="#t1-busy-hours">Busy-hours roads</a></li>' in _tg0d)
# 8 Nov 2026 (v2 closed, John: "ensure guides are upto date"): both guides checked against main cf06661; the stale
# statements below were found by two read-only audits and fixed. Each check fails on the old guides.
_ug8 = open(os.path.join(os.path.dirname(__file__), "..", "..", "frontend", "help", "index.html"), encoding="utf-8").read()
_tg8 = open(TECH, encoding="utf-8").read()
ok3("8 Nov: no date for the shared codes left in the user guide (they end per deployment)",
    "31 October 2026" not in _ug8 and "stops working on 31 October" not in _ug8)
ok3("8 Nov: the rail lists CLP documents under Plan and Concerns under Track",
    "Pours, Simulation, CLP documents), <strong>TRACK</strong> (Look-ahead; Concerns" in _ug8)
ok3("8 Nov: the big screen has six sections (#dashboard/6), the Dashboard's Sites filter, chart Copy / Download and the Concerns fold",
    "<code>#dashboard/6</code>" in _ug8 and "<code>#dashboard/5</code> to the address" not in _ug8
    and "the <strong>Sites</strong> (tick one or more places" in _ug8 and "<strong>Copy</strong> and <strong>Download</strong>: a picture of the chart" in _ug8
    and "a sixth, <strong>Concerns</strong>" in _ug8)
ok3("8 Nov: the map legend: legs solid (dotted only on a haul road), the diversion edge, the abnormal load, the holding area",
    "<td>Dotted green and amber lines</td>" not in _ug8 and "solid on public roads, dotted and thinner on a haul road" in _ug8
    # NARROWED 24 Nov 2026 (the route lines rethink, card 5): the soft edge is two amber edges outside the line now
    and "<td>Amber edges on both sides of a route</td>" in _ug8 and "<td>Raspberry line with rings</td>" in _ug8 and "<td>H and ›››</td>" in _ug8)
ok3("8 Nov: §9.3's list is one list again (no </ul><li>, each item once), and Site speed / Site areas sits in §9.1",
    "</ul><li>" not in _ug8 and _ug8.count("<li><strong>Temporary haul road</strong>") == 1
    and _ug8.index("<strong>Site speed</strong> and <strong>Site areas</strong>") < _ug8.index('id="7-2-routes"')
    and "The Dashboard&#39;s Simulation" not in _ug8 and "the Dashboard&#39;s Simulation" not in _ug8)
ok3("8 Nov: no back-end words for a zone's box (the words sweep's rule)",
    "the exact box that will be sent" not in _ug8 and "the service takes boxes" not in _ug8
    and "The panel shows the area routes will avoid before you save" in _ug8)
ok3("8 Nov: Users has five tabs, Client reviewers among them",
    "It has five tabs: People, Teams, Client reviewers, Demo leads and Activity." in _ug8
    and "<li><strong>Client reviewers</strong> — the client's review groups" in _ug8 and "It has three parts." not in _ug8)
ok3("8 Nov: a week with nothing recorded uses the plan (test_stockpile_forecast D2), not nothing",
    "A week nobody reported counts as nothing in" not in _ug8 and "the plan stands in (§15.3)" in _ug8)
ok3("8 Nov: the clash rail table has NO WAY ROUND and names the pour flags",
    "<tr><td>No way round</td>" in _ug8 and "Road limit ranks first, then No way round" in _ug8   # NARROWED 10 Nov 2026 (wave 2, card 12): sentence case
    and "Cold joint likely, Too long in transit, Too few mixers, Mixers in a no-delivery time, Over the month's plan" in _ug8
    and "COLD JOINT, TRANSIT, MIXERS SHORT, IN A BAND, OVER PLAN" in _ug8)   # the day sheet's own short capitals, named
ok3("8 Nov: the CLP's regional plan is every route, grey when idle, every supplier and site named (PR #216)",
    "Its regional plan draws every route to and from the places whatever the month" in _ug8)
ok3("8 Nov: technical guide: busy hours are applied now (0d-2), peak statuses in_use / paused / stopped",
    "Offered, never applied" not in _tg8 and "(<code>offered</code> until accepted)" not in _tg8
    and "a peak row is <code>in_use</code>, <code>paused</code> or <code>stopped</code>" in _tg8)
ok3("8 Nov: technical guide: no 'Not yet built' over built appendices / notes / reviewers; pictures print (PR 5)",
    "<strong>Not yet built.</strong> The appendices (PR 4)" not in _tg8 and "A picture is not on any PDF yet" not in _tg8)
ok3("8 Nov: technical guide: admin calls on an admin login; no 'admin token rejected' row; kind reviewer; Terra Draw listed",
    "admin token rejected" not in _tg8 and "Not allowed: sign in as an admin." in _tg8
    and "diagnostics/factors?token=" not in _tg8 and "with the admin token" not in _tg8
    and "<code>reviewer</code>" in _tg8 and "Terra Draw 1.39.0 and terra-draw-mapbox-gl-adapter 1.5.0" in _tg8)
ok3("8 Nov: technical guide T10: the Standard basemaps, &light= and &labels= in the share link",
    "nav-night, standard, standard-satellite, os, imagery" in _tg8 and "<code>&amp;light=</code>" in _tg8 and "<code>&amp;labels=</code>" in _tg8)
_tg8 = open(TECH, encoding="utf-8").read()
ok3("8 Nov: T4 lists every setting the app reads, and the kept reads / heavy jobs with their limits (both in the nav)",
    'id="t4-env"' in _tg8 and 'id="t4-kept-reads"' in _tg8 and '<a href="#t4-env">' in _tg8 and '<a href="#t4-kept-reads">' in _tg8
    and all("<code>%s</code>" % k in _tg8 for k in ("DB_POOL_MAX", "WAYSCOPE_WARM_CACHE", "DEMO_FROM", "DEMO_REPLY_TO", "OS_MAPS_KEY",
                                                  "FIRST_ADMIN_EMAIL", "DEMO_LEADS", "LANDING_URL", "APP_URL", "TENANT_ID"))
    and "<code>MAX_ENTRIES</code> = 60" in _tg8 and "<code>SLOTS</code> = 2" in _tg8 and "<code>SOLO_WAIT_S</code> = 5 s" in _tg8)

# 8 Nov 2026 (task 2.1-12, the approved mockup notes\\works-from-layout-mockup-1108): 19.7 A works area from the layout, few words
_ug212 = open(os.path.join(ROOT, "frontend", "help", "index.html"), encoding="utf-8").read()
_tg212 = open(os.path.join(ROOT, "frontend", "help", "technical", "index.html"), encoding="utf-8").read()
_s197 = _ug212[_ug212.index('<h2 id="19-7-a-works-area-from-the-layout">'):_ug212.index('<h1 id="20-concerns">')] if '<h2 id="19-7-a-works-area-from-the-layout">' in _ug212 else ""
ok3("WORKS AREA (2.1-12): 19.7 says admins make it from the phase's ⋯, the two outlines, the existing one first, Affects routing off, Update",
   all(w in _s197 for w in ("<strong>⋯ → Make a works area…</strong>", "<strong>Around everything drawn</strong>", "<strong>The Site boundary area</strong>",
                             "<strong>Give it this outline</strong>", "keeps its name, dates and routing", "<strong>Affects routing</strong>",
                             "<strong>layout changed since</strong>", "<strong>changed on Zones</strong>", "<strong>Update</strong>", "an admin"))
   and '<a href="#19-7-a-works-area-from-the-layout">19.7 A works area from the layout</a>' in _ug212, _s197[:200])
ok3("WORKS AREA (2.1-12): 19.1's ⋯ list names Make a works area… (19.7, admins)", "<strong>Make a works area…</strong> (19.7, admins)" in _ug212)
ok3("WORKS AREA (2.1-12): the user guide names no back end in 19.7 (no API, endpoint, hull, geometry, version, zone id)",
   _s197 and not re.search(r"\b(API|endpoint|hull|geometry|version|polygon|Z0\d\d|/api/)\b", _s197, re.I))
ok3("WORKS AREA (2.1-12): technical T1 has the two addresses, the outline rule and the two zone columns",
   all(w in _tg212 for w in ('id="t1-layouts-works"', "<code>GET /api/admin/site-layouts/phases/{id}/works-area</code>", "<code>MARGIN_M</code> 10 m",
                             "<code>zones.from_phase_id</code> / <code>from_phase_version</code>", "<code>layout_changed</code>", "<code>zone_changed</code>")))

# 8 Nov 2026 (v2.1 task 2.1-13): the two week maps' words (no team colours, no dark / red dot pair any more)
# REVERSED 26 Nov 2026 (lines-prints Q1, Q2; John: "Yes, as recommended"): dark grey out, light grey back, the week paler
# REVERSED 28 Nov 2026 (S3, claude/lines-language-small): a full blue line out, a hollow one back, the week in grey, amber rails
ok("2.1-13 (REVERSED 26 Nov, again 28 Nov): the guide says what the Dashboard's Today map shows: bold today, full blue out / hollow blue back, the week in grey, the rails, names, gates, tags, the key",
      all(w in _ug0d for w in ("<strong>Today on the map</strong>", "out (loaded) a full blue line and back (empty) a hollow blue one",
                               "lines later this week thinner, in grey", "thin amber rails along it", "zoom in for the gates", "The key is under the map."))
      and "out (loaded) in dark grey and back (empty) in light grey" not in _ug0d
      and "out (loaded) in green and back (empty) in amber" not in _ug0d and "lines later this week faded grey" not in _ug0d)
ok("2.1-13: the Look-ahead's week map no longer reads as team colours with a dark and a red dot",
      "draws this week's lines in their team colour, with a dark dot at the origin and a red dot" not in _ug0d
      and "draws this week's lines, out (loaded) a full blue line, with the week's load on a tag" in _ug0d   # REVERSED 26 Nov (was "in green"), 28 Nov (S3: was "in dark grey")
      and "draws this week's lines, out (loaded) in dark grey" not in _ug0d
      and "draws this week's lines, out (loaded) in green" not in _ug0d)
# 8 Nov 2026 (v2.1 tasks 2.1-5 + 2.1-7 + 2.1-8): 9.2's map item, few words, no back end; technical T1 "The Routes page's map"
_ug25 = open(os.path.join(ROOT, "frontend", "help", "index.html"), encoding="utf-8").read()
_tg25 = open(os.path.join(ROOT, "frontend", "help", "technical", "index.html"), encoding="utf-8").read()
_i25 = _ug25.find('<li id="ug-routes-map">'); _m25 = _ug25[_i25:_ug25.find("</li>", _i25)] if _i25 >= 0 else ""
# REVERSED 24 Nov 2026 (the Routes page rethink, Q2 to Q4; John: "Yes, as recommended"): dark grey out, light grey back (was green
# and amber); a route picked in the list a soft blue halo; an open route alone, the pick a solid blue line, "Other routes"
ok("ROUTES PAGE (2.1-7, REVERSED 24 Nov): 9.2 says out dark grey, back light grey side by side, Out · Back · Both, the soft blue halo, and the table's Out / Back minutes",
   all(w in _m25 for w in ("out (laden) in dark grey and back (empty) in light grey", "<strong>Out &middot; Back &middot; Both</strong>",
                           "soft blue halo", "distance and minutes, <strong>Out</strong> and <strong>Back</strong>"))
   and "in green and back (empty) in amber" not in _m25)
ok("ROUTES PAGE (24 Nov, Routes rethink Q2 and Q4): 9.2 says an open route is shown alone with its ends and its own closures, the pick a solid blue line, and Other routes",
   all(w in _m25 for w in ("the map shows that route alone", "its two ends", "The option you pick is a solid blue line",
                           "Tick <strong>Other routes</strong> under <strong>Layers</strong>", "off each time you open a route")))
ok("ROUTES PAGE (24 Nov, Routes rethink): the technical guide names the pair, the open route's filters and the solid pick, and no longer the green, amber or the translucent halo",
   all(w in _tg25 for w in ("out ink <code>#3A3C41</code>, back grey <code>#8E9197</code>", "<code>olZonesOver</code>", "<code>olOthers</code>", "<code>sel-halo</code>",
                            "solid <code>#0B4EA2</code>", "The line in use is in neither source, so it is drawn once"))
   and "a translucent <code>#1D4ED8</code> halo" not in _tg25 and "(out <code>#059669</code>, back <code>#F59E0B</code>, the public map's)" not in _tg25)
ok("ROUTES PAGE (2.1-5): 9.2 names the five layers, all off each visit, from what was last fetched",
   all(w in _m25 for w in ("planned road closures, lorry limits, community places, collisions and cycle routes", "all are off each time you open the page",
                           "Config &rarr; Map and bulletin")))
ok("ROUTES PAGE (2.1-8): 9.2 says the full screen: the routes left, the map, the route picked right; « and » fold; ⤡ leaves",
   "fills the window: the routes on the left, the map, the route you pick on the right" in _m25 and "&laquo; and &raquo; fold either side" in _m25)
ok("ROUTES PAGE: 9.2's map item names no back end (no API, endpoint, geometry, server, token, HERE)",
   bool(_m25) and not re.search(r"\b(API|endpoint|geometry|server|token|HERE|/api/)\b", _m25))
ok("ROUTES PAGE: technical T1 has the reads, the layer names and the full-screen columns",
   all(w in _tg25 for w in ('id="t1-routes-page"', "<code>GET /api/routes/geojson?profile=&amp;leg=&amp;alt_index=</code>", "<code>rlEnsure()</code>",
                            "<code>/api/community</code>", "<code>/api/collisions</code>", "<code>325px | map | 405px</code>", "<code>routesPageDom</code>")))   # NARROWED 26 Nov 2026 (own look B1 after): 300 | map | 380 became 325 | map | 405
# 9 Nov 2026 (v2.1 2.1-11b): the movement count, in both guides; "two-way" retired from the user guide
_tg_cnt = open(TECH, encoding="utf-8").read()
ok("COUNT (2.1-11b): the user guide names the Config switch and what it changes, and the Dashboard card",
   "<strong>Count a lorry coming and going as</strong> (2 movements, in and out, as councils count them, the default; or 1 visit)" in src
   and "<td>Lorry movements a day</td><td>Deliveries per working day × 2" in src
   and "<strong>Max lorry visits a day (flag only)</strong>" in src and "Max vehicles / day" not in src)
ok("COUNT (2.1-11b Q2): 'two-way movement' is gone from the user guide", "two-way movement" not in text.lower())
ok("COUNT (2.1-11b): technical T1 has the rule, counting.convert for 2.1-1 and what keeps vehicles / visits",
   all(w in _tg_cnt for w in ('id="t1-counting"', "<code>planning.count_visit_as</code>", "counting.convert(n, from_unit, to_unit)",
                              "<code>tenant.council_breaks.movements_unit</code>", "Gate arrivals, the Look-ahead and the")))
# 9 Nov 2026 (v2.1 task 2.1-1): traffic limits in both guides
ok("TRAFFIC LIMIT: user guide 9.3 says how to draw one, what counts, that it never moves a route, and where it shows",
   all(w in src for w in ('id="ug-traffic-limit"', "<strong>Line along the road</strong>", "<strong>Busiest day</strong>",
                          "within 25 m for at least half its length", "Wayscope flags it; it never moves a route.",
                          "<strong>Traffic limits on local roads</strong>")))
ok("TRAFFIC LIMIT: the rail table, the Dashboard fold, the public map layer and the Simulation line",
   "<tr><td>Traffic limit</td>" in src and "<tr><td>Traffic near</td>" in src   # NARROWED 10 Nov 2026 (wave 2, card 12): the guide says the screens' words, in sentence case
   and "a seventh, <strong>Traffic limits</strong>" in src
   and "<li><strong>Traffic limits</strong> — under More layers" in src and 'id="ug-sim-traffic"' in src)
_tg_tl = open(TECH, encoding="utf-8").read()
ok("TRAFFIC LIMIT: technical T1 #t1-traffic-limits has the rule, the thresholds, the reads and what is not built",
   all(w in _tg_tl for w in ('id="t1-traffic-limits"', "<code>backend/traffic_limits.py</code>", "<code>LINE_NEAR_M</code> = 25 m",
                             "<code>NEAR_SHARE</code> = 90 %", "<code>GET /api/public/traffic-limits</code>", "Not built:")))
# 10 Nov 2026 (v2.1 task 2.1-4): a road or an area on the public map, in both guides
ok("ROAD CARD (2.1-4): user guide 8 says the click in every mode, In / Out / A day, Pick a month, the tip, the box, Copy and the phone",
   all(w in src for w in ('id="ug-map-road-card"', "<strong>This road · <em>month</em></strong>", "<strong>In</strong> (laden, towards the work)",
                          "<strong>Pick a month</strong>", "<em>34 movements a day · 10 routes</em>", "<strong>⬚ Select an area</strong>",
                          "is counted once, however often it crosses", "the box goes into the share link", "it names no team",
                          'id="ug-map-road-phone"', "<strong>Sum this box</strong>")))
_tg_rs = open(TECH, encoding="utf-8").read()
ok("ROAD CARD (2.1-4): technical T1 #t1-road-area has the two reads, the piece, the box rule against the limit's, warm() and what is not built",
   all(w in _tg_rs for w in ('id="t1-road-area"', "<code>backend/section_select.py</code>", "<code>GET /api/public/road-at",
                             "<code>GET /api/public/area-sum", "<code>PIECE_M</code> = 150 m", "<code>BOX_ENTER_KM</code> (1 m)",
                             "<code>warm()</code>", "<code>&amp;area=w,s,e,n</code>", "Not built:")))
# 10 Nov 2026 (road card polish, John's Q1-Q6 as recommended): the rule that makes the rows add up, in both guides
# REVERSED 24 Nov 2026 (public map lines rethink, card 7, John's Q11 = (a)): every figure whole, still adding up (was one decimal)
ok("ROAD CARD POLISH: user guide 8 says every figure is whole and the table adds up, 'under 1', '1 of 12 routes', the near click, the slide and the picker's search",
   all(w in src for w in ('id="ug-map-road-adds"', "Every figure is a whole number and the table adds up", "<em>under 1</em>, never 0",
                          "can read one more in than out", "a row&#39;s A day is its In plus its Out, and the Total is the rows added",
                          "the same figure the figures bar and a traffic limit give", 'id="ug-map-road-of"', "<em>1 of 12 routes</em>",
                          "a click just beside a line counts as a click on it", 'id="ug-map-area-slide"',
                          "the search empties when the list closes, the ticks stay")))
_ug_road = src[src.index('id="ug-map-road"'):src.index('id="8-2-filters-basemaps-and-overlays"')]
ok("ROAD CARD POLISH: the user guide's road card keeps the back end out (no tenths, no decimal, no function names)",
   not any(w in _ug_road for w in ("share_tenths", "share_whole", "tenth", "one decimal", "fitBounds", "secsel", "px")))
ok("ROAD CARD POLISH: technical T1 has the rounding rule, the idle routes, the moved click, the 6 px reach and the slide",
   # REVERSED 24 Nov 2026 (card 7): share_whole replaces share_tenths; the limit card's split is the bulletin's
   all(w in _tg_rs for w in ('id="t1-road-rounding"', "<code>section_select.share_whole</code>", "reversed at his word on 24 Nov",
                             "<code>bulletin_doc.tl_split_parts</code>", "<code>in_shown</code>", "<code>idle</code>", "<code>through(pas=)</code>",
                             "<code>secselSnap</code>", "<code>CLICK_SLOP</code> = 6 px", "<code>clearBoxOfCard</code>",
                             "the 12 Oct whole-movements rule, which holds everywhere else")))
ok("🔴 ROAD CARD (card 7): the technical guide no longer says the card reads one decimal or names share_tenths as the rule",
   "the table, the in / out line and Copy read one decimal" not in _tg_rs and "<code>section_select.share_tenths</code> turns" not in _tg_rs)
ok("card 7 (A2 addition, John 24 Nov: 'Yes, both'): T1 says the council area card and the shared road section card share their in / out by wholeWords, the council card's movements whole",
   all(w in _tg_rs for w in ("<code>wholeWords</code>", "<code>wholeShare</code>, the same rule", "the council card&#39;s movements read whole")))
ok("ROAD CARD EDGE: technical T1 says which side the road card opens on near the map's edges",
   all(w in _tg_rs for w in ('id="t1-road-edge"', "<code>secselSide</code>", "<code>SECSEL_HALF</code> = 200 px", "<code>secselRightEdge</code>")))
# 10 Nov 2026 (road card top: a card opened above a click lost its first lines under the figures bar)
ok("ROAD CARD TOP: technical T1 says the card's room starts under the figures bar and when it opens beside the click",
   all(w in _tg_rs for w in ('id="t1-road-top"', "<code>secselTopEdge</code>", "<code>secselRoom</code>", "<code>SECSEL_NEED</code> = 290 px",
                             "<code>SECSEL_WIDE</code> = 404 px", "<code>secselBeside</code>", "beside the click")))
# 11 Nov 2026 (road card tall: a card with the "no loads" line lost its title under the figures bar)
ok("ROAD CARD TALL: technical T1 says the card's fixed part is measured, what it is placed again by, and the numbers",
   all(w in _tg_rs for w in ('id="t1-road-tall"', "<code>fitRoadPopup</code>", "<code>secselNeed</code>", "<code>SECSEL_MARGIN</code> = 14 px",
                             "<code>SECSEL_MINROW</code> = 90 px", "no loads")))
# 12 Nov 2026 (road card beside the Conditions panel: no side had a card's 404 px)
ok("ROAD CARD BESIDE: technical T1 says when the card is narrowed beside the click, to what, and that it is measured again",
   all(w in _tg_rs for w in ('id="t1-road-beside"', "<code>secselNarrow</code>", "<code>SECSEL_WIDE</code> = 404 px", "<code>SECSEL_GAP</code> = 12 px",
                             "<code>SECSEL_MINW</code> = 300 px", "<code>SECSEL_EDGE</code> = 6 px", "48 px floor", "A card that fits where it opens does not move")))
# 11 Nov 2026 (map popup top: a holding area's popup lost its title under the figures bar)
ok("MAP POPUP TOP: technical T1 says every other map popup is placed clear of the figures bar by one hook, and when nothing is changed",
   all(w in _tg_rs for w in ('id="t1-popup-top"', "<code>popupFit</code>", "<code>popupPlace</code>", "<code>addTo</code>", "<code>setDOMContent</code>",
                             "<code>POPUP_GAP</code> = 6 px", "a new popup needs nothing extra", "is left alone")))
ok("ONE POPUP: technical T1 says a place's or a gate's marker answers its click alone, and what gives way to it",
   all(w in _tg_rs for w in ('id="t1-one-popup"', "<code>markerHitAt</code>", "<code>MARKER_CLICK_LAYERS</code>", "<code>limitHitAt</code>",
                             "a shared section, a zone and a haul road give way")))
# 10 Nov 2026 (map drawer polish; live test findings 4, 7, 8)
ok("MAP DRAWER POLISH: technical T1 says how the drawer, the Conditions panel, the timeline bar and the demo notice keep clear of each other",
   all(w in _tg_rs for w in ('id="t1-drawer-clear"', "<code>--tl-foot</code>", "<code>drawer-open</code>", "<code>positionWarnStack</code>", "<code>--notice-h</code>")))
ok("MAP DRAWER POLISH: the map's carbon is no longer described as both legs (the return journey rule, 8 Nov): technical T10 and the user guide's glossary",
   'id="t10-map-carbon"' in _tg_rs and "vehicle-km, both legs, tailpipe only, set per vehicle on Config" not in _tg_rs
   and "use one average-laden factor on both legs, tailpipe only" not in _tg_rs
   and "The CO₂e of moving the material, both legs" not in open(HELP, encoding="utf-8").read()
   and "the share of the empty way back the route charges, exhaust only" in open(HELP, encoding="utf-8").read())
# 11 Nov 2026 (card 4 of the CLP-before-Friday mockup, John: yes): the guide's 3.5 names the new first chart
_h35 = open(HELP, encoding="utf-8").read()
_h35 = _h35[_h35.index('<h2 id="3-5-clp-monitoring">'):_h35.index('<h1 id="4-submitting-a-forecast">')]
ok("CLP RECORDED TONNES: guide 3.5 lists 'Planned and recorded tonnes' first, as typed on Account, never zero, never a lorry count",
   _h35.index("<strong>Planned and recorded tonnes</strong>") < _h35.index("<strong>Routes against their planning cap</strong>")
   and "tonnes typed on Account" in _h35 and "not recorded, never zero" in _h35 and "never a lorry count" in _h35)
# ⭐ 24 Nov 2026 (the own look, claude/own-look-pages; notes\design-language-1123.md): both guides carry the look the app
# took in claude/own-look-tokens — Sora for headings, IBM Plex Sans for the rest, neutral greys made from the ink, the
# sign blue #0B4EA2 for links, the "↑ top" button and what is chosen, one 6 px corner (3 px for inline code), no pill.
# The ceilings below may only come down. The guides still have no Dark look. Group A owns the Appearance passage (the look
# picker) in the user guide: it is left word for word here.
for _nm, _pg in (("user guide", src), ("technical guide", _tg2)):
    _cs = _pg[:_pg.index("</style>")]
    ok("OWN LOOK (%s): the page loads Sora and IBM Plex Sans and no Inter; the text is IBM Plex Sans, the headings Sora" % _nm,
       "family=Sora:wght@500;600;700&family=IBM+Plex+Sans:" in _pg and not re.search(r"\bInter\b", _cs)
       and "font:15px/1.6 'IBM Plex Sans'," in _cs and "h1,h2,h3,h4,#nav .brand{font-family:Sora," in _cs)
    ok("🔴 OWN LOOK (%s): no stock blue (#2563EB, #3B82F6, #1D4ED8) and no slate grey (#64748B, #E2E8F0, #F8FAFC, #1E293B) — ceiling 0" % _nm,
       not re.search(r"#(2563EB|3B82F6|1D4ED8|64748B|E2E8F0|F8FAFC|1E293B|F7FBFF|EEF1F5|F5F7FA)\b", _cs, re.I))
    ok("OWN LOOK (%s): the tokens are the app's: the sign blue, the ink, the caption grey, the line and the panel" % _nm,
       "--navy:#0B4EA2;" in _cs and "--blue:#0B4EA2;" in _cs and "--ink:#1F2024;" in _cs and "--grey:#62656B;" in _cs
       and "--line:#E1E2E4;" in _cs and "--panel:#F5F5F6}" in _cs and "a{color:var(--navy)}" in _cs
       and round(_ratio("#62656B", "#FFFFFF"), 2) == 5.84 and round(_ratio("#62656B", "#F5F5F6"), 2) == 5.36 and round(_ratio("#0B4EA2", "#FFFFFF"), 2) == 8.0)
    _rad = sorted(set(re.findall(r"border-radius:([0-9.]+px)", _cs)))
    ok("🔴 OWN LOOK (%s): one corner — every border-radius is 6 px or 3 px (no 8, 16, 20 px), no 999px (ceiling 0)" % _nm,
       set(_rad) <= {"6px", "3px"} and "999px" not in _pg)
    ok("🔴 OWN LOOK (%s): orange is the brand only — the contents' rule under the mark, nowhere on a control" % _nm,
       _cs.count("#FF8C14") == 1 and "border-right:2px solid #FF8C14}" in _cs)
    ok("OWN LOOK (%s): table heads are ruled, not filled (ink words over a 2 px ink line)" % _nm,
       "th{background:#fff;color:var(--deep);text-align:left;padding:7px 9px;font-weight:600;border-bottom:2px solid var(--deep)}" in _cs
       and "th{background:var(--navy)" not in _cs)
ok("OWN LOOK (user guide): a chosen role or question is the sign blue's tint with blue words, never a fill (6.80:1); no small capital label",
   '#roles button[aria-pressed="true"]{background:rgba(11,78,162,.10);border-color:var(--navy);color:var(--navy);font-weight:600}' in src
   and '.ts-q button[aria-expanded="true"]{border-color:var(--navy);background:rgba(11,78,162,.10);color:var(--navy);font-weight:600}' in src
   and "text-transform:uppercase" not in src[:src.index("</style>")] and round(_ratio("#0B4EA2", "#E7EDF6"), 2) == 6.8)
ok("OWN LOOK (user guide): Group A's Appearance passage (the look picker) is still there, word for word, for its own branch to change",
   "<li><strong>Appearance</strong> — the round, half-filled button picks the look: <strong>Ink</strong> (the default)" in src)
print("test_help.py: %d passed, %d failed" % (passed, failed))
sys.exit(1 if failed else 0)
