"""
Wayscope — backend.

Serves three things from one process:
  1. The forecasting API under /api/*
  2. The React forecasting app at /
  3. The Mapbox route map at /map/

The Public Route Map reads /api/public/route-forecasts, so the map and the
forecasting app are always in sync — no CSV files to keep up to date.
"""
import asyncio
import hashlib
import hmac
import json
import os
from html import escape as _html_escape
from contextlib import asynccontextmanager
from pathlib import Path
from typing import List, Optional, Union

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import conversions
import fairprice   # 2 Dec 2026: /api/costing's summary.fair
import counting    # 9 Nov 2026 (v2.1 2.1-11b): the organisation's movement count
import db
import route_compare  # 29 Oct 2026: the route options compared (a study read, admin)
import hour_times   # 29 Oct 2026 (task 0f-2): drive times by departure hour
import network
import here_routing
import taxonomy
import teams
import zones
import traffic_limits
import section_select
import haul          # Phase 4 — temporary haul roads
import restrictions  # Phase 2.5a Tark Tee; H1 (29 Sep) a provider per country (NH closures for GB)
import streetview    # Phase 2.5a — Google Street View proxy (key stays server-side)
import gates         # Phase 5a — multiple gates per location, with a direction on each
import weeks         # Week 1 — the 4-week look-ahead and typed actuals (Tasks C, D)
import days         # Look-ahead v2 slice 1 (2026-09-09) — the commit week by day
import derived      # Look-ahead v2 slice 2 (2026-09-09) — trips / vehicles / km / t·km on read
import lookahead    # Look-ahead v2 slices 3-6 — the page's read model, clashes, account, horizon
import basemap      # 28 Oct 2026 (8e): the style of the server-drawn maps
import export       # Look-ahead v2 slice 4 — XLSX + PDF of the commit week
import stockpiles    # Week 1 — stockpile capacity and typed consumption (Task D2)
import access        # 2026-09-02 — IPT access codes (Task F)
import gate          # 2026-09-14 — the /map/ password and the /help/ staff gate
import config        # 2.5b — the editable copy of factors.json; G2 — the tenant settings block
import plan_stamp    # 10 Nov 2026 (claude/map-first-view): when the forecast last changed, for the map
import tenant_package  # G2, 16 Sep — a tenant as one JSON document; the map overlay
import costing       # 10 Sep evening — target rates + fuel settings (config key 'costing'), BAF
import fuel          # 10 Sep evening — the EU Weekly Oil Bulletin diesel index, fetched server-side
import costlines     # 11 Sep — one read of every forecast line's volume, haul and cost figures (Dashboard, Forecasts)
import security_headers  # 27 Oct 2026 (pilot readiness phase 2): the headers on every answer
import demo_request  # H9, 8 Oct — the landing page's demo-request form: store, email or show the access details
import concerns  # 5 Nov 2026 (group 6): concerns from the public, stored per scheme, answered and counted by staff
import users         # G3, 14 Oct 2026 — per-person logins, sessions, reset links, the audit trail
import carbon        # 10 Oct 2026 — the carbon planner: baseline vs alternatives, drivers ranked by tCO2e moved
import carbon_target  # 11 Oct 2026 — the programme's carbon target (config key 'carbon_target'), all-in tCO2e
import road_sections  # 12 Oct 2026 — shared road sections (public map review §2.2d): the index and the month read
import areas         # 12 Oct 2026 — movements and carbon per council (public map review §2.2b, D27)
import limits        # 13 Oct 2026 — lorry limits (weight / height / width) from OpenStreetMap and HERE
import bulletin      # 12 Oct 2026 — the monthly bulletin's server half: the map bar's month roll-up + the conditions of the month
import route_sheet  # 16 Oct 2026 — the route sheet for drivers (CLOCS v5 C3)
import route_map_export  # 14 Oct 2026 — the route map export (backlog item 2): the map as filtered, as a PDF
import forecast_plan  # 12 Nov 2026 — the approved plan by route and month as a CSV (the public map's "All routes", staff Download)
import community     # 14 Oct 2026 — the community considerations layer (staff map and the CLP plans)
import collisions    # 16 Oct 2026 — the collision history along the routes (CLOCS v5 C1; staff only)
import working       # 23 Nov 2026 — the "Working" list: the record of the long job running, one at a time
import bulletin_doc  # 12 Oct 2026 (C4) — the bulletin as people read it: one view model, the HTML page and the PDF
import gate_arrivals  # 11 Oct 2026 — the staff Dashboard's "Gate arrivals" panel: lorries a day per gate, every team summed
import clp  # 14 Oct 2026 (bundle G) — the Dashboard's "CLP monitoring" section and the CLP pack, from one read
import clp_pack  # 14 Oct 2026 (bundle G, W10) — the CLP pack: the same charts as a PDF and an XLSX for a month
import clp_doc  # 30 Oct 2026 (task 4a) — the outline Construction Logistics Plan as a Word file, for a site or a set
import clp_records  # 31 Oct 2026 (task 4a, PR 3a) — the CLPs as records: each team's own, the approval step, the issues
import clp_notes  # 31 Oct 2026 (task 4a, PR 3b) — notes and tasks on each CLP
import clp_reviews  # 31 Oct 2026 (task 4a, PR 3c) — the client's reviewers: groups, the issues sent, accept / return
import clp_files  # 3 Dec 2026 (CLP builder T2) — the signed copy kept beside a CLP issue; the organisation's file store
import re
import site_areas  # 28 Oct 2026 (simulation v2): the areas inside a site
import pours  # 29 Oct 2026 (task 3a): concrete pours
import holding  # 29 Oct 2026 (task 3c): vehicle holding areas
import site_layouts  # 31 Oct 2026 (task 4c PR 1): a site's logistics layout, its phases and the drawings brought in
import works_from_layout  # 8 Nov 2026 (task 2.1-12): a works area zone made from a site layout
import site_layout_import  # 31 Oct 2026 (task 4c PR 1): DXF / KML / KMZ / GeoJSON / shapefile zip read into map things
import site_layout_styles  # 31 Oct 2026 (task 4c PR 1): the one style table (11 lines, 10 areas, 31 symbols, 8 layers)
import site_layout_paper  # 31 Oct 2026 (task 4c PR 5): a site layout phase as an A3 / A4 sheet, PDF or PNG
import site_layout_pictures  # 31 Oct 2026 (task 4c PR 3): pictures / PDF pages pinned on a layout by four corners (staff)
import sim  # 16 Oct 2026 (S3) — the haulage simulation: an average day lorry by lorry at every gate (staff only, D86)
import heavy_reads  # 21 Oct 2026 — the public map's heavy reads a few at a time, one memory line each (live OOM kills)
import abnormal  # 22 Oct 2026 (S16 / B5) — the abnormal loads: each one its own planned movement, with the rules' advice
import route_choice  # 28 Oct 2026 (task 0c) — which stored option a route uses on a day: a dated zone's diversion
import read_cache  # 22 Oct 2026 — whole reads kept until the next write (the first council view on live)
import deployment  # 28 Oct 2026 — which settings this deployment has (names only) and what an organisation's must fix

ROOT = Path(__file__).resolve().parent.parent          # repo root
HERE = Path(__file__).resolve().parent                 # backend/

START_YEAR = 2026          # month_index 1 == Jan 2026
MONTH_COUNT = 60           # 5-year horizon

# One definition of the epoch, not two. stockpiles.py needs it for the public-map
# popup and cannot import main (circular), so it carries a default that this
# overwrites at import time — and test_week1.py asserts the two agree.
stockpiles.START_YEAR = START_YEAR
days.START_YEAR = START_YEAR        # Look-ahead v2 slice 1: the day layer reads the same origin
weeks.START_YEAR = START_YEAR       # 10 Sep: calendar weeks need the month's year to count them


# ------------------------------------------------------------------ startup
@asynccontextmanager
async def lifespan(app: FastAPI):
    db.init_db()
    # NOTE: forecast seeding is gone, and since G2 (16 Sep) so is every other seed of
    # project data — the product boots an EMPTY tenant and a tenant arrives as a package
    # (tenant_package.py). Only the generic disciplines and the factors row are seeded.
    try:
        db.init_network_db()
        db.init_taxonomy_db()
        db.init_zones_db()          # Phase 3. No seed — zones are drawn, never shipped.
        db.init_gates_db()          # Phase 5a. Table + the two gate columns on routes.
        # Week 1. forecast_weeks + stockpile_weeks, and the three capacity columns on
        # locations. Must sit HERE — after init_network_db(), which creates the table
        # those columns are ALTERed onto, and before init_tenant(), which rebuilds it.
        db.init_weeks_db()
        db.init_lookahead_db()      # Look-ahead v2 slices 3-5. ALTERs only; after weeks, before tenant.
        db.init_config_db()         # 2.5b. No ALTERs, so its position only needs to precede the seed.
        db.init_costing_db()        # 10 Sep evening. The GLOBAL fuel_index table (untenanted, by design).
        db.init_demo_requests_db()  # H9, 8 Oct. The GLOBAL demo_requests table (untenanted, by design).
        db.init_tool_leads_db()     # 16 Nov. The GLOBAL tool_leads table (the public tools' details; untenanted, by design).
        db.init_working_db()        # 23 Nov. The "Working" list's record (working.py): scoped by tenant, not package data.
        db.init_users_db()          # G3, 14 Oct. Logins, sessions, links, audit, attempts: account data, not package data.
        limits.init_db()            # 13 Oct. The GLOBAL road_limits table (untenanted, by design: public road facts).
        # Phase 4.5. Must sit exactly here: init_tenant() migrates a pre-4.5 database by
        # rebuilding each table, copying the columns the table actually has — several of
        # which the init_* calls above add by ALTER. Run it before them and those columns
        # are silently dropped; run it after the seeds below and the seeds write rows into
        # a table that has not got its tenant key yet.
        db.init_tenant()
        # Phase 5a. AFTER init_tenant(), because it inserts rows and every insert
        # filters on the tenant key the migration has just put in place. Idempotent:
        # a location that already has a gate row is skipped, so a restart cannot mint
        # a second 'Main gate'.
        try:
            gates.migrate_legacy_gates()
        except Exception as e:
            print("⚠️  Phase 5a: legacy gate migration failed:", e)
        # G2, 16 Sep: the product boots to an EMPTY tenant. No network, no teams, no
        # sections are seeded here — a tenant package is imported instead
        # (POST /api/admin/tenant/import). The backfills below are idempotent and
        # touch only rows that exist, so on an empty tenant they do nothing.
        network.backfill_location_roles()
        filled = network.backfill_supplies_receives().get("filled", 0)
        if filled:
            print(f"Backfilled supplies/receives on {filled} location(s) from the route network.")
        counts = taxonomy.seed_taxonomy()
        if any(counts.values()):
            print("Seeded taxonomy:", counts)
        # 2.5b: factors.json becomes the seed of the config row. From this boot on, the
        # ROW is what every payload, density and cycle time reads.
        if config.seed_from_file(conversions).get("seeded"):
            print("2.5b: config.factors seeded from backend/factors.json — the file is now the "
                  "seed, not the live copy. Edit on the Config page.")
        # Task F: lines written before `ipt` existed. Filled ONLY where the route names
        # exactly one team ("IPT5"); a shared route ("IPT3 / IPT6") tells us nothing
        # about which of the two a line belongs to, and those stay NULL for a planner
        # to set. Idempotent — touches only NULLs.
        back = network.backfill_forecast_ipt()
        if back.get("filled"):
            print(f"Task F: ipt filled on {back['filled']} line(s) from single-IPT routes; "
                  f"{back.get('left', 0)} left NULL (shared or unknown route IPT).")
    except Exception as e:
        print("Network seed skipped:", e)
    # 27 Oct 2026 (pilot readiness F3 c): a new deployment's first admin comes from FIRST_ADMIN_EMAIL, not the
    # admin token. Does nothing once any admin login exists.
    try:
        users.ensure_first_admin()
    except Exception as e:  # noqa: BLE001
        print("first admin: skipped:", e.__class__.__name__, str(e)[:200])
    # 28 Oct 2026 (pilot readiness phase 3): one "deployment:" line in the service log — which settings are set (names
    # only) and what an organisation's deployment must still fix. backend/check_deployment.py prints the same in the Shell.
    try:
        for line in deployment.report_lines(admins=users.count_admins()):
            print(line)
    except Exception as e:  # noqa: BLE001
        print("deployment: check skipped:", e.__class__.__name__, str(e)[:200])
    # 5 Nov 2026 (group 6): the concerns' clean-up once at start-up (then at most hourly, from a send or a staff read)
    concerns.maybe_sweep()
    # 22 Oct 2026: the start-up migrations above commit on their own connections; nothing is cached yet, but say so.
    db.bump_data_version()
    # ... and build the map's council figures in the background, so the first viewer after a deploy does not wait
    # (read_cache.start_warmer; again after writes go quiet). WAYSCOPE_WARM_CACHE=0 turns it off (http_smoke does).
    if os.environ.get("WAYSCOPE_WARM_CACHE", "1").strip() != "0":
        read_cache.start_warmer(db.current_tenant())
        restrictions.start_refresher(db.current_tenant())   # 27 Oct 2026: the closures feed, before it runs out
    yield


app = FastAPI(title="Wayscope", lifespan=lifespan)
# G3 (14 Oct 2026): no other origin may call the API. Until today every origin was allowed
# with credentials, and Starlette answers such a request with the caller's own origin echoed
# back — harmless while the only credential was a header code no other site holds, NOT
# harmless once a session cookie signs people in. Every caller is same-origin: the app and
# the map fetch "/api", and the landing page's form is a plain form POST, which CORS does not
# touch. The middleware stays registered with nothing allowed, so a cross-origin request gets
# no CORS headers and the browser keeps the answer from the calling page.
app.add_middleware(
    CORSMiddleware, allow_origins=[], allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"], allow_headers=[],
)


# ------------------------------------------------------------------ gate pages (2026-09-14)
# Served when the gate refuses. They are string constants rather than files under map/
# or frontend/help/ ON PURPOSE: anything inside those directories is itself behind the
# gate, so a password page living there could never be shown to the person who needs it.
# Wayscope theme (29 Sep 2026): ink background, white box, blue for the control, the
# stacked logo above the box. Orange appears only in the logo itself.
_GATE_CSS = """
  /* 26 Nov 2026 — the own look (notes/design-language-1123.md): ink page, white box (one look, whatever the reader's theme),
     Sora heading + IBM Plex Sans, neutral greys, the sign blue on the button, the link and the focus ring, one 6 px corner. */
  :root { color-scheme: light; }
  body { margin:0; min-height:100vh; display:flex; flex-direction:column; align-items:center;
         justify-content:center; gap:22px; background:#1F2024; color:#fff;
         font:15px/1.5 'IBM Plex Sans',system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; }
  .logo { width:min(60vw,150px); height:auto; display:block; }
  .box { width:min(92vw,380px); box-sizing:border-box; background:#fff; color:#1F2024; border-radius:6px;
         padding:28px 26px; box-shadow:0 10px 40px rgba(0,0,0,.45); }
  h1 { margin:0 0 4px; font-family:Sora,'IBM Plex Sans',system-ui,sans-serif; font-size:20px; font-weight:600; color:#1F2024; }
  p  { margin:0 0 20px; font-size:14px; color:#62656B; }
  label { display:block; font-size:14px; font-weight:500; color:#1F2024; margin-bottom:6px; }
  input { width:100%; box-sizing:border-box; padding:10px 12px; font:inherit; font-size:15px; color:#1F2024;
          background:#fff; border:1px solid #C6C8CC; border-radius:6px; }
  input:focus { outline:2px solid #0B4EA2; outline-offset:1px; border-color:#0B4EA2; }
  button { margin-top:16px; width:100%; padding:11px; font:inherit; font-size:15px; font-weight:600;
           color:#fff; background:#0B4EA2; border:0; border-radius:6px; cursor:pointer; }
  button:hover { background:#083C7D; }
  button:focus-visible { outline:2px solid #0B4EA2; outline-offset:2px; }
  .pw-wrap { position:relative; }
  .pw-wrap input { padding-right:46px; }
  .pw-eye { position:absolute; right:4px; top:50%; transform:translateY(-50%); width:38px; height:38px;
            margin:0; padding:0; display:grid; place-items:center; color:#62656B; background:none; border-radius:6px; }
  .pw-eye:hover { background:#F5F5F6; color:#1F2024; }
  .pw-eye::after { content:""; position:absolute; inset:-3px; }   /* 18 Oct 2026 (UI audit, the 44 px rule): the 38 px eye taps at 44 */
  .err { display:none; margin-top:12px; font-size:13px; color:#DC2626; }
  .foot { margin-top:18px; font-size:13px; color:#62656B; }
  a { color:#0B4EA2; }
  .demo-notice { max-width:92vw; box-sizing:border-box; padding:5px 12px; border-radius:6px;
                 background:#F1F5F9; color:#B91C1C; border:1px solid #DC2626; text-align:center;
                 font-size:14px; font-weight:700; letter-spacing:.06em; text-transform:uppercase; }
  /* 22 Oct 2026 (UI fix 6, card 8): the notice pill at 14 px, the size of the app's demo bar (was 11 px) */
  /* 13 Oct 2026 (D45, Option A): the app's demo bar colours, with the red DEMO tag */
  .demo-notice::before { content:"DEMO"; content:"DEMO" / ""; display:inline-block; margin-right:8px; padding:0 6px;
                         border-radius:3px; background:#B91C1C; color:#FFFFFF; letter-spacing:.08em; }
"""
_GATE_HEAD = """<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Sora:wght@600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="theme-color" content="#1F2024">"""
_GATE_LOGO = """<img class="logo" src="/brand/logo-stacked-on-dark.svg" alt="Wayscope" draggable="false">"""

_MAP_PASSWORD_PAGE = """<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Wayscope — map access</title>%s<style>%s</style>
<!--demo-notice-->
%s
<div class="box">
  <h1>Public map</h1>
  <p>This map is shared by password. Enter the one you were given.</p>
  <form id="f" autocomplete="off">
    <label for="p">Password</label>
    <div class="pw-wrap">
      <input id="p" name="p" type="password" autofocus>
      <button type="button" class="pw-eye" id="eye" aria-label="Show password" aria-pressed="false" title="Show password"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg></button>
    </div>
    <button type="submit">Open the map</button>
    <div class="err" id="e">That password was not recognised.</div>
  </form>
  <div class="foot">Staff: sign in to the app at <a href="/">the main page</a> and
  the map opens with it.</div>
</div>
<script>
// 11 Oct 2026: show / hide the password (the eye in the box)
var EYE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>', EYE_OFF = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2"/><path d="M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
document.getElementById('eye').addEventListener('click', function () {
  var p = document.getElementById('p'), show = p.type === 'password';
  p.type = show ? 'text' : 'password';
  this.innerHTML = show ? EYE_OFF : EYE;
  this.setAttribute('aria-pressed', show ? 'true' : 'false');
  this.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  this.title = show ? 'Hide password' : 'Show password';
  p.focus();
});
document.getElementById('f').addEventListener('submit', async function (ev) {
  ev.preventDefault();
  var e = document.getElementById('e'); e.style.display = 'none';
  var r = await fetch('/api/map-auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: document.getElementById('p').value })
  });
  if (r.ok) { location.reload(); } else { e.style.display = 'block'; }
});
</script></html>""" % (_GATE_HEAD, _GATE_CSS, _GATE_LOGO)


def _map_password_page(embedded=False):
    """The password page with the tenant's demo notice above the logo, when it has one.

    11 Oct 2026: a visitor without the map password saw no "fictional demo scheme" anywhere,
    because the app's header badge hides while the embedded map is on screen (PR #20) and the
    map's own strip sits behind this page. A real tenant has no notice, so the slot is empty.

    11 Oct 2026 (the demo bar): inside the app (the iframe asks for /map/?embed=1) the app's demo
    bar above the iframe carries the notice, so it is not repeated here (the user: "not needed
    twice"). /map/ opened on its own has no bar above it and keeps the notice."""
    try:
        dn = config.tenant_settings(conversions).get("demo_notice")
    except Exception:
        dn = None
    note = '<div class="demo-notice">%s</div>' % _html_escape(dn) if (dn and not embedded) else ""
    return _MAP_PASSWORD_PAGE.replace("<!--demo-notice-->", note, 1)


def _embedded_request(request):
    """True when the request is the app's iframe asking for the map: the embed=1 flag the app's MAP_URL
    carries (map/index.html reads the same flag), and NOT a top-level page load. A browser sends
    Sec-Fetch-Dest: document for an address typed or followed in the tab, iframe for a frame; so
    /map/?embed=1 typed into the address bar keeps the notice, like the map's own EMBED check
    (the flag AND a frame). 11 Oct 2026 (the demo bar)."""
    return (request.query_params.get("embed") == "1"
            and (request.headers.get("sec-fetch-dest") or "").lower() != "document")

_HELP_SIGNIN_PAGE = """<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Wayscope — user guide</title>%s<style>%s</style>
%s
<div class="box">
  <h1>The user guide is for signed-in staff</h1>
  <p>It documents every staff screen, so it sits behind the same sign-in.</p>
  <button onclick="location.href='/'">Go to the app and sign in</button>
  <div class="foot">Once you are signed in, come back to <code>/help/</code> — or use
  User guide at the foot of the app's menu on the left.</div>
</div></html>""" % (_GATE_HEAD, _GATE_CSS, _GATE_LOGO)

# 12 Oct 2026 (C4): the monthly bulletin at /bulletin/ is staff-only like the guide (D10); its refusal
# says what it guards and where to come back to.
_BULLETIN_SIGNIN_PAGE = """<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Wayscope — monthly bulletin</title>%s<style>%s</style>
%s
<div class="box">
  <h1>The monthly bulletin is for signed-in staff</h1>
  <p>It is issued by the scheme's staff, so it sits behind the same sign-in.</p>
  <button onclick="location.href='/'">Go to the app and sign in</button>
  <div class="foot">Once you are signed in, open it from Monthly bulletin on the Dashboard, or come back
  to <code>/bulletin/</code>.</div>
</div></html>""" % (_GATE_HEAD, _GATE_CSS, _GATE_LOGO)

_MAP_UNCONFIGURED_PAGE = """<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Wayscope — map closed</title>%s<style>%s</style>
%s
<div class="box">
  <h1>The map is closed</h1>
  <p>No map password has been configured on this deployment, so the map cannot be opened
  to anyone without a staff sign-in. This is the safe state, not a fault.</p>
  <div class="foot">Set <code>MAP_PASSWORD</code> in the environment to open it. Staff can
  still see the map by signing in at <a href="/">the main page</a>.</div>
</div></html>""" % (_GATE_HEAD, _GATE_CSS, _GATE_LOGO)


# 2 Dec 2026 (T56, John's yes to T30 card 6): the "page not found" page, made from the gate pages' own parts, with the
# markup of the "map closed" page. Three texts only. It answers an unmatched PAGE address (a browser asking for HTML);
# /api, /tools' own 404 and a missing picture or script keep their short JSON answer.
_NOT_FOUND_PAGE = """<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Wayscope — page not found</title>%s<style>%s</style>
%s
<div class="box">
  <h1>This page is not here</h1>
  <p>The address may be old, or typed wrong.</p>
  <div class="foot"><a href="/">Go to the main page</a></div>
</div></html>""" % (_GATE_HEAD, _GATE_CSS, _GATE_LOGO)


# ------------------------------------------------------------------ access (Task F)
# The X-Access-Code header is resolved ONCE per request into a contextvar, the same
# shape the tenant uses, so no endpoint takes a code argument — each one asks
# access.current(). Registered only when the real FastAPI is present: the test
# harnesses stub the app class, run endpoint bodies directly, and set the contextvar
# themselves. That is the "HTTP layer is stubbed" caveat every test file carries, and
# it now covers this too — nothing here proves the header is actually read.
try:
    from fastapi import Request as _Request
except Exception:      # stubbed fastapi in the sandbox harnesses
    _Request = None

if _Request is not None and hasattr(app, "middleware"):
    from fastapi.responses import HTMLResponse as _HTML, JSONResponse as _JSON

    # 2026-09-14 — the gate for /map/ and /help/. The policy lives in gate.decide(),
    # which is pure and fully asserted in the sandbox; everything here is the wiring
    # that turns a decision into a response, and the wiring is what the harness cannot
    # run. Registered on the SAME middleware as the access contextvar so the gate can
    # see whether the X-Access-Code resolved.
    def _gate_refusal(decision, path, embedded=False):
        doc = gate.is_document(path)
        if decision == gate.NEED_MAP_PASSWORD:
            return _HTML(_map_password_page(embedded), status_code=401) if doc else _JSON(
                {"detail": "the map is password protected"}, status_code=401)
        if decision == gate.NEED_STAFF:
            if gate.scope_for(path) == "bulletin":
                return _HTML(_BULLETIN_SIGNIN_PAGE, status_code=401) if doc else _JSON(
                    {"detail": "sign in to the app to read the bulletin"}, status_code=401)
            return _HTML(_HELP_SIGNIN_PAGE, status_code=401) if doc else _JSON(
                {"detail": "sign in to the app to read the guide"}, status_code=401)
        # UNCONFIGURED — nobody set MAP_PASSWORD. Closed, and says why. Staff are
        # unaffected: a valid code or a staff cookie never reaches this branch.
        return _HTML(_MAP_UNCONFIGURED_PAGE, status_code=503) if doc else _JSON(
            {"detail": "map access is not configured"}, status_code=503)

    @app.middleware("http")
    async def _access_middleware(request, call_next):
        # G3 (14 Oct 2026): the session cookie resolves too (access.resolve_request), so a
        # signed-in person passes the gate, the line filters and /api/meta's staff shape
        # exactly as a code did.
        token = access.set_current(request.headers.get(access.HEADER),
                                   request.cookies.get(users.SESSION_COOKIE))
        try:
            path = request.url.path
            decision = gate.decide(
                path,
                has_valid_code=bool(access.current()),
                cookie=request.cookies.get(gate.COOKIE),
            )
            if decision != gate.ALLOW:
                return _gate_refusal(decision, path, embedded=_embedded_request(request))

            method = request.method.upper()
            write = method not in ("GET", "HEAD", "OPTIONS") and path.startswith("/api/")
            # G3 (plan §4.6): a write that a session COOKIE authenticates must carry the app's own
            # header. A form on another site cannot add a header, and a script on another site
            # cannot send one without a CORS preflight, which now fails. A code (a header) and the
            # admin token (a query value) are not sent by the browser on its own, so they need
            # nothing more. The new /api/auth/* calls always need it (no signing a person in or
            # out from another page).
            acc_now = access.current()
            # 31 Oct 2026 (PR 3c): a client reviewer's session is a cookie too
            if write and request.headers.get(GUARD_HEADER) != "1" and (
                    (acc_now and acc_now.get("via") == "login") or access.reviewer() is not None
                    or path.startswith("/api/auth/")):
                return _JSON({"detail": "refused: this request did not come from the Wayscope app"},
                             status_code=403)

            body = None
            if write and _audited(path):
                try:
                    body = await request.body()
                except Exception:
                    body = None

            try:
                response = await call_next(request)
            finally:
                # 22 Oct 2026 (read_cache): every write that reached an endpoint, worked or not, ends every cached
                # read. db.note_write already bumps on each committed statement; this is the second net for a path
                # that writes some other way. The skipped paths (sign-in, page opens, previews) change no figure.
                if (write and _audited(path) and not _CLP_NOTES_PATH.match(path) and not _REVIEW_PATH.match(path)
                        and not _PICTURE_PATH.match(path)):
                    db.bump_data_version()

            # G3 (D55): every write that worked, with who did it and what was sent (secrets removed).
            # One place, so a new endpoint cannot forget it.
            if write and _audited(path) and 200 <= getattr(response, "status_code", 0) < 300:
                _audit_write(request, path, method, response.status_code, body)

            # The cookie is set HERE rather than in the endpoint so that auth() and
            # map_auth() stay plain functions the harness can call directly. A staff
            # sign-in opens the map as well, which is what keeps the iframe on the
            # staff dashboard working without a second credential.
            if getattr(response, "status_code", None) == 200:
                if path == "/api/auth":
                    response.set_cookie(**gate.cookie_kwargs(gate.LEVEL_STAFF))
                elif path == "/api/map-auth":
                    response.set_cookie(**gate.cookie_kwargs(gate.LEVEL_MAP))
            return response
        finally:
            access.reset_current(token)

    # 27 Oct 2026 (pilot readiness phase 2, F3 e): the security headers on EVERY answer — pages, the map, the guides,
    # the bulletin, the API and the gate's refusals. Declared after the access middleware, so it wraps it and sees
    # those refusals too. The policy and its limit: backend/security_headers.py.
    @app.middleware("http")
    async def _security_headers_middleware(request, call_next):
        response = await call_next(request)
        path = request.url.path
        extra = ()
        if path == "/map" or path.startswith("/map/"):
            # 28 Oct 2026 (8b): the map page may load a tenant's OWN imagery from the host typed on Config
            try:
                origin = config.imagery_connect_origin(conversions)
                extra = (origin,) if origin else ()
            except Exception:
                extra = ()
        security_headers.apply(path, response.headers, extra)
        return response


#: G3 (plan §4.6): the header the app's fetch wrapper adds to every API call. A session-cookie
#: write without it is refused by the middleware.
GUARD_HEADER = "X-Wayscope"

#: POSTs that change nothing (they compute an answer or a file from the body), and the paths that
#: write their own audit rows (sign-in, the lead form, page opens). Everything else that writes is
#: logged by the middleware.
AUDIT_SKIP = ("/api/costing/preview", "/api/carbon/scenario", "/api/carbon/summary.pdf",
              "/api/public/demo-request", "/api/map-auth", "/api/gate-signout", "/api/auth",
              "/api/activity",
              # 31 Oct 2026 (task 4c): reading a drawing saves nothing (it is held for the place step, which is audited);
              # skipped so the middleware does not keep a 10 MB upload in memory a second time
              "/api/site-layouts/read",
              # 5 Nov 2026 (group 6): a concern's body is a member of the public's words and contact; the endpoint writes
              # its own audit row (the reference and the step), so the log never keeps them past the clean-up
              "/api/public/concerns", "/api/concerns")
AUDIT_SKIP_PREFIXES = ("/api/auth/", "/api/concerns/",
                       # 16 Nov 2026 (claude/tools-shell): the public tools' open calls work something out from typed
                       # figures; they write no audit row and must not empty the kept reads (tools_public, rule 6)
                       "/api/tools/",
                       # 23 Nov 2026 (claude/working-list): the "Working" list's own writes (a job's row started,
                       # ended, closed) change no figure: no audit row and no kept read emptied. The jobs themselves
                       # (a batch, a fetch, an import) are audited by their own paths as before.
                       "/api/working/")
#: 31 Oct 2026 (task 4c PR 3): adding a pinned picture (a file of up to 10 MB as the body) writes its OWN audit row, so
#: the middleware does not keep the upload in memory a second time (as /api/site-layouts/read)
_PICTURE_UPLOAD_PATH = re.compile(r"^/api/locations/[^/]+/site-layout/pictures$")
#: ... and a picture's writes (add, move, delete) end no kept read: nothing is built from a picture (NO_DATA_TABLES)
_PICTURE_PATH = re.compile(r"^/api/(site-layouts/pictures/[^/]+|locations/[^/]+/site-layout/pictures)$")


#: 3 Dec 2026 (CLP builder T2): adding a CLP issue's signed copy (a file of up to 10 MB as the body) writes its OWN audit
#: row, as a pinned picture does; and the signed copy's writes (add, remove) end no kept read (clp_files is NO_DATA_TABLES)
_CLP_FILE_UPLOAD_PATH = re.compile(r"^/api/clp/documents/[^/]+/issues/[^/]+/signed$")


def _audited(path):
    return (path not in AUDIT_SKIP and not path.startswith(AUDIT_SKIP_PREFIXES) and not _PICTURE_UPLOAD_PATH.match(path)
            and not _CLP_FILE_UPLOAD_PATH.match(path))


def _client_ip(request):
    try:
        # 16 Nov 2026: the edge's own header first (demo_request.visitor_ip), not the forwarded-for chain's first entry
        return demo_request.visitor_ip(request.headers, request.client.host if request.client else "")
    except Exception:
        return ""


def _audit_write(request, path, method, status, body):
    """One audit row for a write that worked. The query string and the JSON body go in the
    detail with every secret removed (users.scrub); a body that is not JSON is recorded by its
    size only. Never raises."""
    try:
        detail = {}
        q = dict(request.query_params)
        if q:
            detail["query"] = q
        if body:
            ctype = (request.headers.get("content-type") or "").lower()
            if "json" in ctype and len(body) <= 1_000_000:
                try:
                    detail["body"] = json.loads(body.decode("utf-8"))
                except Exception:
                    detail["body_bytes"] = len(body)
            else:
                detail["body_bytes"] = len(body)
        acc = access.current() or access.reviewer()     # PR 3c: a reviewer's write names them and their group
        # the token counts only where a LOGIN did not already pass _check_admin
        token_used = bool(q.get("token")) and not (acc and acc.get("via") in ("login", "reviewer"))
        users.audit("write", acc=acc, method=method, path=path, status=status,
                    detail=detail or None, ip=_client_ip(request), token_used=token_used)
    except Exception as e:  # noqa: BLE001
        print(f"audit: {method} {path} not recorded: {e.__class__.__name__}: {str(e)[:200]}")


def _by(supplied=None):
    """
    G3 (14 Oct 2026): the name every "by" column records. A signed-in person is recorded by the
    name on their login, whatever the browser sent; on a shared code the typed name is all there
    is, as before (and the audit row says it came from a code).
    """
    acc = access.current()
    if acc and acc.get("via") == "login":
        return acc.get("name")
    return supplied


def _require_access():
    """Any valid code or a signed-in login. 401 otherwise."""
    acc = access.current()
    if not acc:
        raise HTTPException(401, "sign in — a valid access code is required")
    return acc


# 28 Oct 2026 (the demo narrative's F1): the staff screens' heavy reads kept in memory until the next write
# (read_cache: never stale, one build at a time). Live took 4-21 s for the Dashboard's reads, 25 s for the Carbon
# planner's, 47 s for the CLP pack and 95 s for the bulletin when the server was busy; the same reads take 0.1-2.5 s on
# a laptop copy, so it is the server's time, not the queries. The key is the read, its parameters, the caller's ROLE and
# TEAM (what access.line_visible and can_approve read: a team login never gets another team's answer) and today's date
# (a week or a "this month" turns over at midnight). STAFF_WARM: the admin's Dashboard set is built after start-up and
# after writes go quiet, so the first visit after a deploy does not wait either.
STAFF_CACHE = "staff:"


def _staff_scope(acc):
    acc = acc or {}
    return f"{acc.get('role') or '-'}|{access.canonical_ipt(acc.get('ipt')) or '-'}"


def _staff_name(name, params, acc):
    return f"{STAFF_CACHE}{name}|{_staff_scope(acc)}|{json.dumps(params, sort_keys=True, default=str)}"


def _staff_json(name, params, build, acc=None):
    """build()'s reply for this caller, kept until the next write (see above). The value itself is kept and returned
    (FastAPI encodes it as before; nothing downstream changes it), so every caller of these endpoints is unchanged."""
    import datetime as _dt
    acc = acc if acc is not None else access.current()
    return read_cache.cached(_staff_name(name, params, acc), _dt.date.today().isoformat(), build)


def _staff_bytes(name, params, build, acc=None, keep=None):
    """build()'s bytes (a PDF) for this caller, kept until the next write unless keep() says no."""
    import datetime as _dt
    acc = acc if acc is not None else access.current()
    return read_cache.cached(_staff_name(name, params, acc), _dt.date.today().isoformat(), build, keep=keep)


def _require_approver():
    acc = _require_access()
    if not access.can_approve(acc):
        raise HTTPException(403, f"{acc['label']} cannot approve or reject")
    return acc


def _require_line(route_id, month_index, discipline, section_id):
    """The line must exist AND be visible to this code. 404 either way — an IPT code
    must not learn that another IPT's line exists."""
    acc = _require_access()
    row = {"ipt": access.line_ipt(route_id, month_index, discipline, section_id)}
    if not access.line_visible(row, acc):
        raise HTTPException(404, "no such forecast line")
    return acc


class AuthIn(BaseModel):
    code: str


@app.post("/api/auth")
def auth(body: AuthIn):
    """
    Turn a code into a role. The frontend keeps the code and sends it on every
    request; this only tells it what it got. Nothing is stored server-side.
    """
    acc = access.resolve(body.code)
    if not acc:
        raise HTTPException(401, "unknown access code")
    acc["via"] = "code"
    # G3 (D49): a sign-in with a shared code is recorded, as the code — there is nobody else to name
    users.audit("signin-code", actor=users.actor_of(acc))
    return access.describe(acc)


class MapAuthIn(BaseModel):
    password: str


@app.post("/api/map-auth")
def map_auth(body: MapAuthIn):
    """
    The shared password for the public map. On 200 the middleware attaches the `map`
    cookie; this returns nothing but the fact that it worked.

    Deliberately says the same thing on a wrong password as on an unset one — an
    unconfigured map is not a map whose password is empty.
    """
    if not gate.password_ok(body.password):
        raise HTTPException(401, "wrong password")
    return {"ok": True, "opens": "/map/"}


@app.post("/api/gate-signout")
def gate_signout(request: Request = None, keep: Optional[str] = None):
    """
    Drop the gate cookie — for testing the gate, and for a shared machine.

    12 Oct 2026 (the review and fix pass): `keep=map` is what the app's Sign out sends. A
    STAFF cookie is replaced by a MAP cookie that expires no later than the staff one did
    (gate.downgrade_kwargs), so the public map still opens on that machine and the staff
    surface (the full /api/meta, the network reads, /help/) does not. Any other cookie is
    left as it is under keep=map; without `keep` the cookie is dropped, as before.
    """
    from fastapi.responses import JSONResponse as _J
    r = _J({"ok": True})
    if keep == "map":
        cookies = getattr(request, "cookies", None) or {}
        kw = gate.downgrade_kwargs(cookies.get(gate.COOKIE))
        if kw:
            r.set_cookie(**kw)
        return r
    r.delete_cookie(gate.COOKIE, path="/")
    return r


# ------------------------------------------------------------------ G3: per-person logins (14 Oct 2026)
# The plan and the decisions D46–D57: notes\g3-plan.md. The logic is in users.py, where the
# stubbed harness (test_users.py) drives every branch; these are the HTTP shells, which
# http_smoke.py drives through the real app. Every /api/auth/* POST needs the app's header
# (the middleware refuses one without it).
class SignInIn(BaseModel):
    email: str
    password: str
    remember: bool = False


class EmailIn(BaseModel):
    email: str


class TokenIn(BaseModel):
    token: str


class ResetIn(BaseModel):
    token: str
    password: str
    remember: bool = False


class PasswordIn(BaseModel):
    current: str
    new: str


class CodeIn(BaseModel):
    ticket: str
    code: str
    remember: bool = False


class OwnCodeIn(BaseModel):
    code: str


class ActivityIn(BaseModel):
    page: str


#: what every refusal of a link says — never which of used, expired or unknown it was
LINK_REFUSED = "This link has expired or has already been used. Ask for a new one."


def _ua(request):
    return ((getattr(request, "headers", None) or {}).get("user-agent") or "")[:120]


def _session_answer(user, request, remember=False, payload_extra=None):
    """A JSONResponse carrying the new session cookie and what the person can do (access.describe)."""
    from fastapi.responses import JSONResponse as _J
    raw, ttl = users.create_session(user["id"], remember=remember, ip=_client_ip(request), ua=_ua(request))
    if users.is_reviewer(user):
        # 31 Oct 2026 (PR 3c): a client reviewer gets the review page only; never an access dict
        rev, _u = users.resolve_reviewer(raw)
        payload = users.describe_reviewer(rev) or {}
    else:
        acc, _u = users.resolve_session(raw)
        payload = access.describe(acc)
    if payload_extra:
        payload.update(payload_extra)
    r = _J(payload)
    r.set_cookie(**users.cookie_kwargs(raw, ttl))
    return r


@app.post("/api/auth/signin")
def auth_signin(body: SignInIn, request: Request = None):
    """Email and password → a session cookie. One refusal message for every reason (users.sign_in);
    429 after five failures for an address in 15 minutes, or 30 tries from one address."""
    user, err, status = users.sign_in(body.email, body.password, ip=_client_ip(request))
    if not user:
        raise HTTPException(status, err)
    if users.needs_two_step(user):
        # 27 Oct 2026 (F3 b): a staff login is not signed in yet. The answer is a 10-minute ticket for the
        # code step (or the set-up step), never a session cookie.
        return users.start_two_step(user)
    return _session_answer(user, request, remember=bool(body.remember))


@app.post("/api/auth/code")
def auth_code(body: CodeIn, request: Request = None):
    """The second step: the ticket from /api/auth/signin (or /api/auth/reset) and a 6-digit code from the
    authenticator app, or a recovery code → a session cookie. A wrong code counts towards the sign-in limit."""
    user, err, status = users.finish_code(body.ticket, body.code, ip=_client_ip(request))
    if not user:
        raise HTTPException(status, err)
    return _session_answer(user, request, remember=bool(body.remember))


@app.post("/api/auth/setup")
def auth_setup(body: CodeIn, request: Request = None):
    """Turn two-step sign-in on: the ticket and the first code from the newly added key → a session cookie
    and the ten recovery codes, shown once."""
    user, codes, err, status = users.finish_setup(body.ticket, body.code, ip=_client_ip(request))
    if not user:
        raise HTTPException(status, err)
    return _session_answer(user, request, remember=bool(body.remember), payload_extra={"recovery_codes": codes})


@app.post("/api/auth/recovery-codes")
def auth_recovery_codes(body: OwnCodeIn, request: Request = None):
    """New recovery codes for the signed-in person (the old ones stop working); a code from the app first."""
    user = _own_login()
    codes, err, status = users.renew_recovery_codes(user, body.code, ip=_client_ip(request))
    if not codes:
        raise HTTPException(status, err)
    return {"recovery_codes": codes}


def _own_login():
    """The signed-in person's own login (staff or a client reviewer, PR 3c), for their account menu. 401 otherwise."""
    acc = access.current()
    if acc and acc.get("via") == "login":
        return users.get_user(acc["user_id"])
    rev = access.reviewer()
    if rev:
        return users.get_user(rev["user_id"])
    raise HTTPException(401, "Sign in with your email first.")


@app.get("/api/auth/me")
def auth_me():
    """Who this browser is signed in as, and whether the shared codes are still on (D49) — the
    sign-in screen offers the code form only while they work. A client reviewer (PR 3c): `reviewer`, no access."""
    acc = access.current()
    rev = None if acc else access.reviewer()
    return {"signed_in": bool(acc or rev), "access": access.describe(acc) if acc else None,
            "reviewer": users.describe_reviewer(rev) if rev else None,
            "codes": users.codes_enabled()}


@app.post("/api/auth/signout")
def auth_signout(request: Request = None):
    """
    End this browser's session (the row is deleted, so the cookie is dead everywhere it was
    copied) and drop the cookie. The public map stays open on this machine until the session
    would have ended, never longer than the map password's month — the rule gate_signout(keep=map)
    applies to a code's staff cookie, which is downgraded here too.
    """
    from fastapi.responses import JSONResponse as _J
    cookies = getattr(request, "cookies", None) or {}
    raw = cookies.get(users.SESSION_COOKIE)
    r = _J({"ok": True})
    map_kw = gate.downgrade_kwargs(cookies.get(gate.COOKIE))
    if raw:
        acc = access.current()
        rev = None if acc else access.reviewer()
        exp = users.session_expiry(raw)
        users.end_session(raw)
        if acc and acc.get("via") == "login":
            users.audit_event("signout", user=users.get_user(acc["user_id"]), ip=_client_ip(request))
        if rev:
            # PR 3c: a reviewer signs out with nothing else opened (never the public map's cookie)
            users.audit_event("signout", user=users.get_user(rev["user_id"]), ip=_client_ip(request))
            exp = None
        if exp and not map_kw:
            ttl = min(max(1, int((exp - users._now()).total_seconds())), gate.MAP_TTL_S)
            value = gate.sign(gate.LEVEL_MAP, ttl_s=ttl)
            if value:
                map_kw = {"key": gate.COOKIE, "value": value, "max_age": ttl, "path": "/", "httponly": True,
                          "samesite": "lax", "secure": True}
    r.delete_cookie(users.SESSION_COOKIE, path="/", secure=True, httponly=True, samesite="lax")
    if map_kw:
        r.set_cookie(**map_kw)
    return r


def _send_reset(email, ip):
    """The background half of /api/auth/forgot: only an enabled, unexpired STAFF login with an
    address gets a link. A demo login gets a fresh personal link instead (they have no password)."""
    user = users.find_by_email(email)
    if not users.usable(user):
        return "nobody"
    if user.get("kind") == "demo":
        raw = users.issue_token(user["id"], "demo", expires_at=user["expires_at"])
        c = {"status": "renewed", "link": users.link("demo", raw), "expires_on": users.nice_date(user["expires_at"]),
             "sign_in": users.app_url() + "/"}
        s = demo_request.smtp_settings()
        if s is None:
            return "unsent"
        try:
            demo_request.send(demo_request.build_message(user["email"], user["name"], c, s), s)
        except Exception as e:  # noqa: BLE001
            print(f"forgot: demo link email FAILED {e.__class__.__name__}")
            return "failed"
        users.audit_event("reset-asked", user=user, ip=ip, detail={"sent": "demo link"})
        return "sent"
    purpose = "reset" if user.get("password_hash") else "invite"
    raw = users.issue_token(user["id"], purpose)
    sent = users.send_account_email(purpose, user, users.link(purpose, raw))
    users.audit_event("reset-asked", user=user, ip=ip, detail={"email": sent})
    return sent


@app.post("/api/auth/forgot")
def auth_forgot(body: EmailIn, request: Request = None):
    """
    Always the same answer, whether or not the address has a login, and the email is sent in the
    background so the answer takes the same time either way. 429 after three requests for one
    address in an hour, or ten from one IP.
    """
    from fastapi.responses import JSONResponse as _J
    from starlette.background import BackgroundTask as _BT
    ip = _client_ip(request)
    email = users.norm_email(body.email)
    if users.reset_blocked(email, ip):
        raise HTTPException(429, "Too many requests. Try again in an hour.")
    users.note_reset_request(email, ip)
    answer = {"ok": True, "message": "If that address has a Wayscope login, we have sent it a link. "
                                     "It works once and for 60 minutes."}
    if not users.email_ok(email):
        return answer
    return _J(answer, background=_BT(_send_reset, email, ip))


@app.post("/api/auth/check")
def auth_check(body: TokenIn):
    """What a set-password or reset link is for, without using it up: the screen greets the person
    by name. Refused links all read the same."""
    t, user = users.peek_token(body.token, ("invite", "reset"))
    if not t:
        raise HTTPException(410, LINK_REFUSED)
    return {"purpose": t["purpose"], "name": user["name"], "email": user["email"]}


@app.post("/api/auth/reset")
def auth_reset(body: ResetIn, request: Request = None):
    """Set a password from an invite or reset link and sign in. The password is checked BEFORE the
    link is used, so a too-short password does not burn the link. Every other session of the person
    ends (users.set_password)."""
    t, user = users.peek_token(body.token, ("invite", "reset"))
    if not t:
        raise HTTPException(410, LINK_REFUSED)
    problem = users.password_problem(body.password, user["email"])
    if problem:
        raise HTTPException(400, problem)
    t, user = users.use_token(body.token, ("invite", "reset"))
    if not t:
        raise HTTPException(410, LINK_REFUSED)
    ok_, err = users.set_password(user["id"], body.password)
    if not ok_:
        raise HTTPException(400, err)
    users.audit_event("password-set", user=user, ip=_client_ip(request), detail={"via": t["purpose"]})
    user = users.get_user(user["id"])
    if users.needs_two_step(user):
        # 27 Oct 2026 (F3 b): a reset link never skips the code; an invite goes on to the set-up step
        return users.start_two_step(user)
    return _session_answer(user, request, remember=bool(body.remember))


@app.post("/api/auth/link")
def auth_link(body: TokenIn, request: Request = None):
    """HU14 / D50: a lead's personal link signs them in. It stays live until their login expires
    (each use is counted); the session never outlives the login."""
    t, user = users.use_token(body.token, ("demo",))
    if not t:
        raise HTTPException(410, "This demo link has expired. Ask for the demo again at wayscope.co.uk "
                                 "and we will send you a new one.")
    users.audit_event("demo-link", user=user, ip=_client_ip(request))
    return _session_answer(user, request, remember=True)


@app.post("/api/auth/password")
def auth_password(body: PasswordIn, request: Request = None):
    """Change your own password. A wrong current password counts towards the sign-in limit. Every
    other browser is signed out; this one gets a fresh session."""
    user = _own_login()
    ip = _client_ip(request)
    if users.signin_blocked(user["email"], ip):
        raise HTTPException(429, users.SIGNIN_LOCKED)
    if not users.verify_password(body.current, user.get("password_hash")):
        users.record_attempt("signin-email", users._attempt_key("signin-email", user["email"]), False)
        raise HTTPException(400, "Your current password isn't right.")
    ok_, err = users.set_password(user["id"], body.new)
    if not ok_:
        raise HTTPException(400, err)
    users.audit_event("password-changed", user=user, ip=ip)
    return _session_answer(users.get_user(user["id"]), request)


@app.post("/api/activity")
def activity(body: ActivityIn):
    """D51: a demo login's page open (HU14, the leads CSV's `pages`). Anyone else: nothing recorded."""
    return {"ok": True, "recorded": users.record_page(access.current(), body.page)}


# ---- Config → Users (admins: an admin login, or the admin token for the first admin, D47/D57)
class UserIn(BaseModel):
    email: str
    name: str
    role: str
    team: Optional[str] = None


class UserPatch(BaseModel):
    name: Optional[str] = None
    role: Optional[str] = None
    team: Optional[str] = None
    disabled: Optional[bool] = None
    extend_days: Optional[int] = None


class TeamIn(BaseModel):
    label: str


class TeamPatch(BaseModel):
    label: Optional[str] = None
    active: Optional[bool] = None


def _team_ok(role, team):
    """23 Oct 2026: a login goes into one of the organisation's ACTIVE teams only (a stopped team, or a slot it has no
    team for, is refused). Only the admin endpoints check this; a lead's demo login keeps its own slot rule."""
    if (role or "").strip().lower() != "team":
        return
    slot = access.canonical_ipt(team)
    if slot and slot not in access.tenant_team_ids():
        raise HTTPException(400, "Pick the team this person belongs to.")


def _admin_actor():
    acc = access.current()
    if acc and acc.get("via") == "login":
        return users.actor_of(acc)
    return users.actor_of(None, token_used=True)


def _me_id():
    acc = access.current()
    return acc.get("user_id") if acc and acc.get("via") == "login" else None


def _invite_or_reset(user):
    """Send a staff login its link: an invite (no password yet) or a reset. When there is no sender,
    or the send fails, the link comes back so the admin can pass it on — nobody is locked out by a
    mail problem (plan §6)."""
    purpose = "reset" if user.get("password_hash") else "invite"
    raw = users.issue_token(user["id"], purpose)
    url = users.link(purpose, raw)
    sent = users.send_account_email(purpose, user, url)
    out = {"email": sent, "purpose": purpose}
    if sent != "sent":
        out["link"] = url
    return out


def _send_demo_link(user):
    """A demo login's personal link, emailed (or returned when it cannot be)."""
    raw = users.issue_token(user["id"], "demo", expires_at=user["expires_at"])
    url = users.link("demo", raw)
    c = {"status": "renewed", "link": url, "expires_on": users.nice_date(user["expires_at"]),
         "sign_in": users.app_url() + "/"}
    s = demo_request.smtp_settings()
    sent = "unsent"
    if s is not None:
        try:
            demo_request.send(demo_request.build_message(user["email"], user["name"], c, s), s)
            sent = "sent"
        except Exception as e:  # noqa: BLE001
            sent = "failed: " + e.__class__.__name__
    out = {"email": sent, "purpose": "demo"}
    if sent != "sent":
        out["link"] = url
    return out


def _teams():
    return [{"id": i, "label": users.team_label(i)} for i in access.tenant_team_ids()]


@app.get("/api/admin/users")
def admin_users(token: Optional[str] = None):
    """Every login of this tenant (no password hashes), the teams by NAME, whether the shared codes
    are still on and whether email can be sent."""
    _check_admin(token)
    return {"users": [users.public(u) for u in users.list_users() if not users.is_reviewer(u)], "teams": _teams(),
            "codes": users.codes_enabled(), "mail": users.mail_settings() is not None, "me": _me_id()}


@app.post("/api/admin/users")
def admin_user_add(body: UserIn, token: Optional[str] = None):
    """Add a staff login and send its invite (a set-your-password link, 72 hours, single use). An address
    that holds a lead's DEMO login is turned into a staff login (users.promote_demo): a lead who becomes
    a customer keeps their history in the activity log."""
    _check_admin(token)
    _team_ok(body.role, body.team)
    label = _admin_actor()[2]
    existing = users.find_by_email(body.email)
    if existing and existing.get("kind") == "demo":
        user, err = users.promote_demo(existing["id"], body.name, body.role, body.team)
        converted = True
    else:
        user, err = users.create_user(body.email, body.name, body.role, body.team, created_by=label)
        converted = False
    if err:
        raise HTTPException(400, err)
    return {"user": users.public(user), "converted": converted, **_invite_or_reset(user)}


@app.patch("/api/admin/users/{user_id}")
def admin_user_change(user_id: str, body: UserPatch, token: Optional[str] = None):
    """Change a login's name, team or role, disable or enable it, or give a demo login more days."""
    _check_admin(token)
    fields = {k: getattr(body, k) for k in ("name", "role", "team", "disabled") if getattr(body, k) is not None}
    if body.team is not None:
        _team_ok(body.role or "team", body.team)
    if body.role is not None and body.role != "team":
        fields["team"] = None
    tgt = users.get_user(user_id)
    if tgt and users.is_reviewer(tgt) and (body.role is not None or body.team is not None):
        raise HTTPException(400, "A client reviewer stays a client reviewer.")
    if body.extend_days is not None:
        u = users.get_user(user_id)
        if not u or u.get("kind") != "demo":
            raise HTTPException(400, "Only a demo login has an end date.")
        days_ = max(1, min(int(body.extend_days), 90))
        base = max(users._now(), users._parse(u.get("expires_at")) or users._now())
        fields["expires_at"] = users._later(days_ * 86400, base)
    user, err = users.update_user(user_id, fields, by_user_id=_me_id())
    if err:
        raise HTTPException(404 if err == "No such login." else 400, err)
    return {"user": users.public(user)}


@app.get("/api/admin/teams")
def admin_teams(token: Optional[str] = None):
    """23 Oct 2026 — the Teams tab: every team by NAME, in slot order, with its logins and lines (teams.py). Admins
    only (John, 23 Oct). The limit is six."""
    _check_admin(token)
    return teams.listing()


@app.post("/api/admin/teams")
def admin_team_add(body: TeamIn, token: Optional[str] = None):
    """Add a team in the lowest slot never used. Refused at six, for a duplicate name, an id-like name."""
    _check_admin(token)
    team, err = teams.add(body.label)
    if err:
        raise HTTPException(409 if "same moment" in err else 400, err)
    return {"team": _team_out(team), **teams.listing()}


@app.patch("/api/admin/teams/{team_id}")
def admin_team_change(team_id: str, body: TeamPatch, token: Optional[str] = None):
    """Rename a team, or stop / resume it. Stopping is refused while a login of the team can sign in."""
    _check_admin(token)
    team = None
    if body.label is not None:
        team, err = teams.rename(team_id, body.label)
        if err:
            raise HTTPException(404 if err == "No such team." else 400, err)
    if body.active is not None:
        team, err = teams.set_active(team_id, body.active)
        if err:
            raise HTTPException(404 if err == "No such team." else 400, err)
    if team is None:
        raise HTTPException(400, "Nothing to change.")
    return {"team": _team_out(team), **teams.listing()}


def _team_out(row):
    return {"id": row["id"], "label": taxonomy.team_name(row["id"]), "active": bool(row["active"])}


@app.post("/api/admin/users/{user_id}/reset")
def admin_user_reset(user_id: str, token: Optional[str] = None):
    """Send a staff login a reset (or its invite again), or a demo login a fresh personal link."""
    _check_admin(token)
    user = users.get_user(user_id)
    if not user:
        raise HTTPException(404, "No such login.")
    if not users.usable(user):
        raise HTTPException(400, "This login is disabled or has expired. Enable or extend it first.")
    return _send_demo_link(user) if user.get("kind") == "demo" else _invite_or_reset(user)


@app.post("/api/admin/users/{user_id}/two-step-reset")
def admin_user_two_step_reset(user_id: str, token: Optional[str] = None):
    """27 Oct 2026 (F3 b): a lost phone. The login's authenticator key and recovery codes go, every session of it
    ends, and the person sets two-step sign-in up again at their next sign-in. Not your own login (use a recovery
    code, or the recovery command)."""
    _check_admin(token)
    user = users.get_user(user_id)
    if not user:
        raise HTTPException(404, "No such login.")
    if _me_id() and _me_id() == user_id:
        raise HTTPException(400, "Use one of your recovery codes to sign in instead.")
    if not users.two_step_on(user):
        raise HTTPException(400, "This login has not set up two-step sign-in yet.")
    users.reset_two_step(user_id)   # the middleware's audit row records who did it (as every admin write)
    return {"user": users.public(users.get_user(user_id))}


# ---- 31 Oct 2026 (task 4a PR 3c): Users → Client reviewers (admins only; clp_reviews.py) --------------------------- #
class ReviewGroupIn(BaseModel):
    name: str


class ReviewGroupPatch(BaseModel):
    name: Optional[str] = None
    stopped: Optional[bool] = None


class ReviewerIn(BaseModel):
    email: str
    name: str
    group_id: str
    ends_on: Optional[str] = None


class ReviewerPatch(BaseModel):
    name: Optional[str] = None
    disabled: Optional[bool] = None
    group_id: Optional[str] = None
    ends_on: Optional[str] = None


@app.get("/api/admin/reviewers")
def admin_reviewers(token: Optional[str] = None):
    """The client's reviewer groups and their logins."""
    _check_admin(token)
    return clp_reviews.listing()


@app.post("/api/admin/reviewer-groups")
def admin_review_group_add(body: ReviewGroupIn, token: Optional[str] = None):
    _check_admin(token)
    g, err = clp_reviews.add_group(body.name, _admin_actor()[2])
    if err:
        raise HTTPException(400, err)
    return clp_reviews.listing()


@app.patch("/api/admin/reviewer-groups/{group_id}")
def admin_review_group_change(group_id: str, body: ReviewGroupPatch, token: Optional[str] = None):
    """Rename, stop (every reviewer of it is signed out at once) or start again."""
    _check_admin(token)
    g, err = clp_reviews.change_group(group_id, name=body.name, stopped=body.stopped, by=_admin_actor()[2])
    if err:
        raise HTTPException(404 if err == "No such group." else 400, err)
    return clp_reviews.listing()


@app.delete("/api/admin/reviewer-groups/{group_id}")
def admin_review_group_delete(group_id: str, token: Optional[str] = None):
    """Only a group no CLP was sent to and with no reviewer."""
    _check_admin(token)
    err = clp_reviews.delete_group(group_id)
    if err:
        raise HTTPException(404 if err == "No such group." else 400, err)
    return clp_reviews.listing()


@app.post("/api/admin/reviewers")
def admin_reviewer_add(body: ReviewerIn, token: Optional[str] = None):
    """A reviewer login in a group, and its invite (set a password, then two-step sign-in)."""
    _check_admin(token)
    user, err = clp_reviews.add_reviewer(body.email, body.name, body.group_id, body.ends_on, by=_admin_actor()[2])
    if err:
        raise HTTPException(400, err)
    return {"user": users.public(user), **_invite_or_reset(user), **clp_reviews.listing()}


@app.patch("/api/admin/reviewers/{user_id}")
def admin_reviewer_change(user_id: str, body: ReviewerPatch, token: Optional[str] = None):
    _check_admin(token)
    user, err = clp_reviews.change_reviewer(user_id, _fields_set_dict(body), by_user_id=_me_id())
    if err:
        raise HTTPException(404 if err == "No such login." else 400, err)
    return {"user": users.public(user), **clp_reviews.listing()}


@app.delete("/api/admin/reviewers/{user_id}")
def admin_reviewer_delete(user_id: str, token: Optional[str] = None):
    """The login goes; its comments and decisions stay under the reviewer's name."""
    _check_admin(token)
    err = clp_reviews.delete_reviewer(user_id)
    if err:
        raise HTTPException(404, err)
    return clp_reviews.listing()


@app.get("/api/admin/leads")
def admin_leads(token: Optional[str] = None):
    """The demo requests with each lead's login (HU14), for the Users page."""
    _check_admin(token)
    return {"leads": demo_request.leads()}


@app.post("/api/admin/leads/{request_id}/login")
def admin_lead_login(request_id: str, token: Optional[str] = None):
    """D56: give a lead who asked before 14 Oct (and so got the shared code) a personal login, and
    email its link. Pressed by an admin, one lead at a time — never a bulk send."""
    _check_admin(token)
    row = demo_request.get(request_id)
    if not row:
        raise HTTPException(404, "No such demo request.")
    got = users.demo_login(row["email"], row["name"], request_id)
    if got["status"] in ("staff", "disabled", "error"):
        raise HTTPException(400, {"staff": "That address already has a staff login.",
                                  "disabled": "This lead's login is disabled. Enable it on the Users list first.",
                                  "error": got.get("error") or "Could not make the login."}[got["status"]])
    return {"status": got["status"], **_send_demo_link(got["user"]), "user": users.public(got["user"])}


@app.get("/api/admin/audit")
def admin_audit(token: Optional[str] = None, user: Optional[str] = None, kind: Optional[str] = None,
                since: Optional[str] = None, limit: int = 500):
    """The audit trail, newest first: every write, every sign-in event, demo page opens."""
    _check_admin(token)
    return {"rows": users.audit_rows(actor_id=user, kind=kind, since=since, limit=limit)}


@app.get("/api/admin/audit.csv")
def admin_audit_csv(token: Optional[str] = None, user: Optional[str] = None, kind: Optional[str] = None,
                    since: Optional[str] = None):
    _check_admin(token)
    return Response(content=users.audit_csv(actor_id=user, kind=kind, since=since), media_type="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="wayscope-activity.csv"',
                             "Cache-Control": "no-store"})


# ------------------------------------------------------------------ schemas
class Cell(BaseModel):
    month_index: int                # 1..60
    quantity: float


class RebarBasis(BaseModel):
    """29 Oct 2026 (3b-2): a Reinforcement line typed as m³ of concrete. The cells then carry m³ of CONCRETE; the
    server stores tonnes of steel = m³ × kg_per_m3 ÷ 1000 and keeps the basis on each line-month."""
    structure_type: Optional[str] = None
    kg_per_m3: float


class MatrixRow(BaseModel):
    """
    One forecast LINE: a route, a discipline, a section, one material, ONE vehicle.

    vehicle_type_2 and split_pct are gone. A load split across two vehicles is now two
    lines, which the widened key makes storable and which keeps each line's cycle time
    honest -- an Artic Flatbed turns round in 45 minutes against a Tipper's 24, and
    blending them into one payload figure hid that.

    discipline and section_id join the UNIQUE key, so they are never None on the way in:
    '' is the unassigned sentinel. A NULL here would leave the row unconstrained and
    ON CONFLICT would silently stop firing.

    Phase 4.5 widened that UNIQUE key again, to
    (tenant_id, route_id, month_index, discipline, section_id). The same failure mode
    applies to the new column: the ON CONFLICT target in save_matrix_row() must name
    tenant_id too, or it no longer matches any constraint, the upsert stops firing, and
    re-saving a matrix row inserts a duplicate instead of updating the row already there.
    """
    route_id: str
    discipline: str = ""                       # '' = unassigned
    section_id: str = ""                       # '' = unassigned
    material_type: str                         # category, e.g. "Small aggregate"
    material_description: Optional[str] = None # free-text detail
    vehicle_type: str
    submitted_by: Optional[str] = None         # lightweight submitter identity
    unit: str                                  # 'm3' | 't' | 'vehicles'
    cells: List[Cell]
    status: str = "Pending"
    rebar: Optional[RebarBasis] = None         # 29 Oct 2026 (3b-2): cells are m³ of concrete; stored as tonnes
    # Task F: which IPT this line belongs to. Forced to the caller's IPT for an IPT
    # code; required from a planner; see access.ipt_for_save().
    ipt: Optional[str] = None


class StatusUpdate(BaseModel):
    status: str                     # 'Approved' | 'Rejected' | 'Pending'
    reject_reason: Optional[str] = None


# ------------------------------------------------------------------ helpers
# --- _load_routes() removed in Phase 2 ---
# It read seed_data/routes.json: 69 legacy routes with no distance_km key on any row, so
# /api/meta handed the UI routes with no distance and the dashboard's km, truck-km, CO2
# and intensity all read zero. Routes now come from the live network via
# network.meta_routes(). Nothing else in the codebase reads that file.


def _material_list(factors):
    return conversions.material_names(factors)


def _vehicle_list(factors):
    return conversions.vehicle_names(factors)


# ------------------------------------------------------------------ meta
@app.get("/api/health")
async def health():
    """
    21 Oct 2026 (notes live-502-1021.md): `async def`, answered on the event loop. As a plain `def` it waited in the
    same worker-thread pool as the heavy reads; with every thread busy Render's 5 s health check timed out and Render
    restarted the app (19 Oct 12:37 UTC). It does no I/O: db.IS_PG is a constant read at import.
    """
    return {"ok": True, "backend": "postgres" if db.IS_PG else "sqlite"}


def _staff_request(request=None):
    """
    Is this caller staff? True on a valid X-Access-Code (the middleware resolved it into
    access.current()) or a STAFF gate cookie (the app's iframe and a signed-in tab send the
    cookie but no header). The MAP cookie is not staff. Pure read: no I/O.
    """
    if access.current():
        return True
    cookies = getattr(request, "cookies", None) or {}
    try:
        return gate.verify(cookies.get(gate.COOKIE)) == gate.LEVEL_STAFF
    except Exception:
        return False


@app.get("/api/meta")
def meta(request: Request = None):
    """
    Everything the UI needs to build its dropdowns — kept in sync with factors.json.

    12 Oct 2026 (map review D31) — TWO SHAPES, one path, still ungated (test_gate pins that:
    the sign-in screen and the public map read this before anyone has a credential):

        public   no valid code and no staff cookie: units, materials, vehicles and their
                 labels, the tenant's words, the months, the flat factors and the seasonal
                 windows — what the sign-in screen and the public map read. `routes`, `ipts`
                 and `work_sections` are EMPTY LISTS: the tenant's network, its team names
                 and its section names are not for a visitor who has not signed in.
        staff    a valid X-Access-Code or a staff cookie: unchanged — `routes`
                 (network.meta_routes) feeds the submission matrix, `ipts` the team pickers.

    `scope` says which shape this is, so a client that fetched before signing in knows to
    fetch again (frontend/index.html does, in App). Keys are the same in both shapes.
    """
    staff = _staff_request(request)
    factors = conversions.load_factors()
    strip = lambda d: {k: v for k, v in d.items() if not k.startswith("_")}
    return {
        "scope": "staff" if staff else "public",
        "units": conversions.UNITS,
        "materials": conversions.material_names(factors),
        # 29 Oct 2026 (3b): kept for old lines, left out of the pickers for new ones
        "retired_materials": conversions.retired_materials(factors),
        # 9 Nov 2026 (v2.1 2.1-11b): how the organisation counts a lorry coming and going (2 movements, or 1 visit)
        "counting": counting.words(factors),
        # 31 Oct 2026 (task 4a, PR 3a): the CLP template's stages for each programme type, shown on Config until changed
        "clp_stage_defaults": clp_doc.DEFAULT_STAGES,
        # every vehicle in the live document, unchanged and in its own order: baked
        # geometry is keyed on vehicle_profile and every saved line names a vehicle, so a
        # list that dropped one would strand those routes and lines.
        "vehicles": conversions.vehicle_names(factors),
        # ...and which of them to lead with (the country's lead list, else the document's
        # planning vehicles; never empty while a vehicle is usable — 11 Oct 2026). A NAME
        # LIST, not a re-ordering of `vehicles` — the map, the dashboard and every saved
        # forecast index into `vehicles` and `factors.vehicle_payload_t` by name, so the
        # full set has to stay complete and in its existing order.
        "planning_vehicles": conversions.planning_vehicle_names(factors),
        # H1 (29 Sep 2026): the names the pickers do NOT offer this tenant (its country's
        # `vehicle_sets[..].hide` — Rigid 7.5t for GB). Still in `vehicles`.
        "hidden_vehicles": conversions.hidden_vehicle_names(factors),
        # 2026-09-02: the vehicle-name labels. Labels only — vehicle_type on a forecast
        # line stays the canonical key. `langs` (11 Oct 2026) is the languages offered
        # to this tenant: English, plus any other label language a vehicle it is offered
        # still carries. Every offered slot is filled, a missing one with the key itself,
        # and `fallbacks` says which.
        "vehicle_labels": conversions.vehicle_labels(factors),
        # rich taxonomy for the new submission matrix (Commit 2)
        "material_categories": strip(factors.get("material_categories", {})),
        "vehicle_details": strip(factors.get("vehicles", {})),
        # live network, not the retired legacy file — carries real distances. Staff only
        # (D31): the public shape carries an empty list.
        "routes": network.meta_routes() if staff else [],
        # Phase 2 taxonomy for the discipline / section pickers.
        # work_sections is empty until the tenant's package or admin supplies rows;
        # the UI must cope with an empty list rather than assume rows exist. The
        # disciplines are the generic seed (Earthworks, Drainage…) and stay in both shapes;
        # the sections name the scheme's geography and the teams its contractors — staff.
        "disciplines": taxonomy.list_disciplines(),
        "work_sections": taxonomy.list_work_sections(in_scope_only=True) if staff else [],
        "ipts": taxonomy.list_ipts() if staff else [],
        # G2: the tenant's own words and units — name, team_label, currency (+ symbol),
        # country, and which country-specific providers that switches on. Read BEFORE
        # sign-in by the app, so the sign-in screen already carries the tenant's name.
        "tenant": config.tenant_settings(conversions),
        "months": {
            "start_year": START_YEAR,
            "count": MONTH_COUNT,
            "years": [START_YEAR + i for i in range(MONTH_COUNT // 12)],
        },
        # flat maps kept for the map + dashboard, derived from the taxonomy
        "factors": conversions.flat_factors(factors),
        "seasonal_restrictions": factors.get("seasonal_restrictions", []),
        "mapbox_token": config.mapbox_token(),
    }


@app.get("/api/convert")
def convert(quantity: float, from_unit: str, to_unit: str,
            material: str = "", vehicle: str = ""):
    try:
        val = conversions.convert(quantity, from_unit, to_unit, material, vehicle)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"value": conversions.round_for_unit(val, to_unit), "unit": to_unit}


# ------------------------------------------------------------------ forecasts (staff)
@app.get("/api/forecasts")
def list_forecasts(submitted_by: Optional[str] = None, route_id: Optional[str] = None):
    """
    Forecast rows, optionally scoped.

    route_id was added because the submission matrix reloads its cells whenever the
    route, year, discipline OR section changes, and it was pulling the entire forecasts
    table each time to find twelve of them. Four times the reload frequency on a
    whole-table read is not a shape that ages well.
    """
    clauses, params = [], []
    if submitted_by:
        clauses.append("submitted_by = ?"); params.append(submitted_by)
    if route_id:
        clauses.append("route_id = ?"); params.append(route_id)
    # tenant_id is written into the literal rather than pushed through `clauses`, so the
    # filter is in the SQL text on every branch (there is no longer a no-WHERE branch) and
    # its ? is always first — which is why db.current_tenant() leads the params tuple.
    where = "".join(" AND " + c for c in clauses)
    acc = _require_access()
    return access.filter_lines(db.query(
        f"SELECT * FROM forecasts WHERE tenant_id = ?{where} ORDER BY route_id, month_index",
        tuple([db.current_tenant()] + params)), acc)


@app.delete("/api/forecasts/{route_id}")
def withdraw_route(route_id: str, submitted_by: Optional[str] = None,
                   from_: Optional[int] = Query(None, alias="from"),
                   to: Optional[int] = None,
                   discipline: Optional[str] = None,
                   section_id: Optional[str] = None):
    """
    Withdraw a forecast, optionally scoped to a month range, a submitter, and a line.

    Pass discipline and section_id to withdraw ONE line. Without them this deletes every
    line on the route in range -- which, now that a route can carry several disciplines,
    means withdrawing a substructure forecast would take a superstructure one with it.
    The My-submissions view sends the line keys.
    """
    clauses, params = ["route_id = ?"], [route_id]
    # Task F: an IPT code can only withdraw its own lines. Added as a predicate rather
    # than checked afterwards, so the DELETE itself cannot reach another IPT's rows.
    acc = _require_access()
    if access.ipt_scope(acc):
        clauses.append("ipt = ?"); params.append(access.ipt_scope(acc))
    if submitted_by:
        clauses.append("submitted_by = ?"); params.append(submitted_by)
    if from_ is not None and to is not None:
        clauses.append("month_index BETWEEN ? AND ?"); params += [min(from_, to), max(from_, to)]
    if discipline is not None:
        clauses.append("discipline = ?"); params.append(discipline or "")
    if section_id is not None:
        clauses.append("section_id = ?"); params.append(section_id or "")
    where = " AND ".join(clauses)
    # tenant_id leads the literal WHERE on both statements, so db.current_tenant() leads
    # the params tuple ahead of everything `clauses` accumulated.
    n = db.query(f"SELECT COUNT(*) AS n FROM forecasts WHERE tenant_id = ? AND {where}",
                 tuple([db.current_tenant()] + params))[0]["n"]
    db.execute(f"DELETE FROM forecasts WHERE tenant_id = ? AND {where}",
               tuple([db.current_tenant()] + params))
    return {"status": "success", "route_id": route_id, "deleted": n,
            "scoped_to_line": discipline is not None or section_id is not None}


@app.get("/api/forecasts/summary")
def forecasts_summary():
    """One row per route: status, span, and window total in vehicles — for the ledger/approvals view."""
    acc = _require_access()
    return _staff_json("forecasts/summary", {}, lambda: _forecasts_summary_build(acc), acc)


def _forecasts_summary_build(acc):
    rows = access.filter_lines(
        db.query("SELECT * FROM forecasts WHERE tenant_id = ?", (db.current_tenant(),)),
        acc)
    factors = conversions.load_factors()
    by_line = {}
    for r in rows:
        # grouped per LINE, not per route. Grouping on route_id alone would merge a
        # substructure line and a superstructure line on the same route into one ledger
        # row, silently summing two disciplines' traffic under one material and vehicle.
        key = (r["route_id"], r.get("discipline") or "", r.get("section_id") or "")
        g = by_line.setdefault(key, {
            "route_id": r["route_id"],
            "discipline": r.get("discipline") or "",
            "section_id": r.get("section_id") or "",
            "months": [], "statuses": set(),
            "unit": r["unit"], "material_type": r["material_type"],
            "vehicle_type": r["vehicle_type"], "submitted_by": r.get("submitted_by"),
            "ipt": r.get("ipt"),
            # the rejection reason was being written and then never read by anything,
            # so a submitter saw "Rejected" and no explanation
            "reject_reason": None,
            "total_vehicles": 0.0,
        })
        g["months"].append(r["month_index"])
        g["statuses"].add(r["status"])
        if r.get("reject_reason") and not g["reject_reason"]:
            g["reject_reason"] = r["reject_reason"]
        g["total_vehicles"] += conversions.convert_row(r, "vehicles", factors)

    out = []
    for g in by_line.values():
        statuses = g.pop("statuses")
        g["status"] = next(iter(statuses)) if len(statuses) == 1 else "Mixed"
        months = sorted(g["months"])
        g["span"] = f"M{months[0]}\u2013M{months[-1]}" if months else "-"
        g["month_count"] = len(months)
        g.pop("months")
        g["total_vehicles"] = int(round(g["total_vehicles"]))
        out.append(g)
    out.sort(key=lambda x: (x["route_id"], x["discipline"], x["section_id"]))
    return out


def _line_id(route_id, month_index, discipline, section_id):
    """
    Primary key for one forecast line.

    Every part is non-empty-or-'' rather than None. The old form was
    f"{route_id}::{month_index}"; adding nullable parts would have produced
    'route::3::None::None' for two different rows and collided them.
    """
    return f"{route_id}::{month_index}::{discipline or ''}::{section_id or ''}"


@app.post("/api/forecasts/bulk")
def save_matrix_row(row: MatrixRow):
    """
    Upsert one forecast line across a year. Cells at 0 are cleared.

    Both the conflict target and the delete clause carry the full widened key. The delete
    matters as much as the insert: scoped to (route_id, month_index) alone, a submitter
    typing 0 into the superstructure line would have deleted the substructure line for
    that month too.
    """
    if row.unit not in conversions.UNITS:
        raise HTTPException(400, f"unit must be one of {conversions.UNITS}")
    # 15 Oct 2026: a material that is planned in one unit only (steel: tonnes) refuses the others, in words
    _ok_units = conversions.allowed_units(conversions.load_factors(), row.material_type)
    if row.unit not in _ok_units:
        raise HTTPException(400, f"{row.material_type} is planned in {conversions.units_words(_ok_units)} only")

    # 29 Oct 2026 (3b-2): reinforcement worked out from m³ of concrete × kg per m³ (stored in tonnes)
    rb_kg, rb_type = None, None
    if row.rebar is not None:
        _cat = (conversions.load_factors().get("material_categories") or {}).get(row.material_type) or {}
        if not (isinstance(_cat, dict) and _cat.get("from_concrete") is True):
            raise HTTPException(400, f"{row.material_type} cannot be typed as m³ of concrete")
        if row.unit != "t":
            raise HTTPException(400, "a line typed as m³ of concrete is kept in tonnes")
        rb_kg = row.rebar.kg_per_m3
        if not (isinstance(rb_kg, (int, float)) and 0 < rb_kg <= 1000):
            raise HTTPException(400, "type the kg of reinforcement per m³ of concrete (above 0, at most 1000)")
        rb_type = (row.rebar.structure_type or "").strip()[:80] or None

    disc = row.discipline or ""
    sect = row.section_id or ""
    # Task F. The IPT written on the line is decided HERE, not trusted from the body:
    # an IPT code's own IPT, or a planner's explicit choice, never a silent default.
    acc = _require_access()
    ipt, err = access.ipt_for_save(row.ipt, acc)
    if err:
        raise HTTPException(400, err)
    # ...and an IPT code cannot overwrite a line that belongs to another IPT. The line
    # key is (route, discipline, section) across the cells; one check covers them all.
    if access.ipt_scope(acc):
        owner = db.query(
            "SELECT DISTINCT ipt FROM forecasts WHERE tenant_id = ? AND route_id = ? "
            "AND discipline = ? AND section_id = ?",
            (db.current_tenant(), row.route_id, disc, sect))
        foreign = [o["ipt"] for o in owner if access.canonical_ipt(o["ipt"]) != ipt]
        if foreign:
            raise HTTPException(404, "no such forecast line")
    touched = 0

    for c in row.cells:
        if not (1 <= c.month_index <= MONTH_COUNT):
            continue
        rid = _line_id(row.route_id, c.month_index, disc, sect)
        if c.quantity and c.quantity > 0:
            db.execute(
                """
                INSERT INTO forecasts
                    (tenant_id, id, route_id, month_index, discipline, section_id,
                     quantity, unit,
                     material_type, material_description, vehicle_type, submitted_by,
                     status, reject_reason, ipt, concrete_m3, rebar_kg_per_m3, structure_type)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                -- must match the widened UNIQUE key exactly; see MatrixRow's docstring
                ON CONFLICT (tenant_id, route_id, month_index, discipline, section_id)
                DO UPDATE SET
                    quantity             = EXCLUDED.quantity,
                    unit                 = EXCLUDED.unit,
                    material_type        = EXCLUDED.material_type,
                    material_description = EXCLUDED.material_description,
                    vehicle_type         = EXCLUDED.vehicle_type,
                    submitted_by         = EXCLUDED.submitted_by,
                    status               = EXCLUDED.status,
                    reject_reason        = NULL,
                    ipt                  = COALESCE(EXCLUDED.ipt, forecasts.ipt),
                    concrete_m3          = EXCLUDED.concrete_m3,
                    rebar_kg_per_m3      = EXCLUDED.rebar_kg_per_m3,
                    structure_type       = EXCLUDED.structure_type
                """,
                (db.current_tenant(),
                 rid, row.route_id, c.month_index, disc, sect,
                 # 3b-2: a concrete-typed cell is m³ of concrete; the line keeps tonnes of steel
                 (round(float(c.quantity) * rb_kg / 1000.0, 6) if rb_kg else float(c.quantity)), row.unit,
                 row.material_type, row.material_description, row.vehicle_type,
                 _by(row.submitted_by), row.status, None, ipt,
                 (float(c.quantity) if rb_kg else None), rb_kg, (rb_type if rb_kg else None)),
            )
            touched += 1
        else:
            db.execute(
                "DELETE FROM forecasts WHERE tenant_id = ? AND route_id = ? "
                "AND month_index = ? AND discipline = ? AND section_id = ?",
                (db.current_tenant(), row.route_id, c.month_index, disc, sect),
            )

    return {"status": "success", "route_id": row.route_id,
            "discipline": disc, "section_id": sect, "months_saved": touched,
            "caution": _coexisting_lines(row.route_id, disc, sect)}


def _coexisting_lines(route_id, discipline, section_id):
    """
    Other disciplines already forecasting on this route in the same months.

    Not an error -- ballast and fill to one destination in one month under different
    disciplines is the case the whole taxonomy exists for. But two people filling in the
    matrix independently can double-count the same lorry movements without ever seeing
    each other's line, so the save says so.
    """
    rows = db.query(
        "SELECT DISTINCT discipline, section_id, submitted_by, COUNT(*) AS months "
        "FROM forecasts WHERE tenant_id = ? AND route_id = ? "
        "AND NOT (discipline = ? AND section_id = ?) "
        "GROUP BY discipline, section_id, submitted_by",
        (db.current_tenant(), route_id, discipline or "", section_id or ""),
    )
    if not rows:
        return None
    others = [{"discipline": r["discipline"] or "(unassigned)",
               "section_id": r["section_id"] or "(unassigned)",
               "submitted_by": r.get("submitted_by"),
               "months": r["months"]} for r in rows]
    return {
        "message": (f"{len(others)} other forecast line(s) already exist on {route_id}. "
                    "Check you are not double-counting the same vehicle movements."),
        "lines": others,
    }


@app.put("/api/routes/{route_id}/status")
def set_route_status(route_id: str, req: StatusUpdate,
                     discipline: Optional[str] = None,
                     section_id: Optional[str] = None):
    """
    Approve / reject / reopen a forecast.

    Pass discipline and section_id to act on ONE line. Omit them and every line on the
    route is updated -- which is the old behaviour, kept so nothing breaks, but it now
    means approving another discipline's forecast as a side effect. The Approvals view
    should send the line keys.
    """
    _require_approver()
    clauses, params = ["route_id = ?"], [route_id]
    scoped = discipline is not None or section_id is not None
    if scoped:
        clauses.append("discipline = ?"); params.append(discipline or "")
        clauses.append("section_id = ?"); params.append(section_id or "")
    where = " AND ".join(clauses)

    existing = db.query(f"SELECT COUNT(*) AS n FROM forecasts WHERE tenant_id = ? AND {where}",
                        tuple([db.current_tenant()] + params))
    if existing[0]["n"] == 0:
        raise HTTPException(404, "No forecast for that route.")
    # tenant_id goes in the WHERE, never the SET — an UPDATE with no tenant predicate
    # rewrites every tenant's rows. The two SET placeholders come first in the params,
    # then the tenant, then whatever `clauses` accumulated.
    db.execute(f"UPDATE forecasts SET status = ?, reject_reason = ? "
               f"WHERE tenant_id = ? AND {where}",
               tuple([req.status, req.reject_reason, db.current_tenant()] + params))

    # Week 1, Task C: approving a month line is what materialises its four weeks.
    #
    # Driven off the rows that are now Approved rather than off the request, because
    # an unscoped call updates every line on the route and each of them needs its own
    # four weeks. A re-approval refreshes the `derived` weeks and leaves `edited` and
    # `confirmed` ones alone — see weeks.materialise_line().
    #
    # ⚠️ Rejecting or reopening deletes NOTHING. A confirmed week with an actual typed
    # against it is a record of what happened on site; dropping it because a planner
    # reopened the month would destroy that.
    materialised = None
    if req.status == "Approved":
        try:
            done = {"created": 0, "refreshed": 0, "kept": 0}
            lines = db.query(
                "SELECT DISTINCT discipline, section_id FROM forecasts "
                "WHERE tenant_id = ? AND route_id = ? AND status = 'Approved'",
                (db.current_tenant(), route_id))
            for l in lines:
                r = weeks.materialise_line(route_id, l["discipline"], l["section_id"])
                for k in done:
                    done[k] += r[k]
            materialised = done
        except Exception as e:
            # a failure here must not undo an approval that has already committed
            print("⚠️  Week 1: week materialisation failed for", route_id, e)

    return {"status": "success", "route_id": route_id, "new_status": req.status,
            "scoped_to_line": scoped, "rows": existing[0]["n"],
            "weeks": materialised}


# ------------------------------------------------ look-ahead (Week 1, Tasks C + D)
#
# NOT under /api/admin. Until Task F lands, visibility is exactly the same as
# /api/forecasts — everyone on staff sees every line — and these endpoints inherit
# that rather than inventing a narrower rule that Task F would then have to undo.
# ⚠️ That means anyone who can reach the staff app can confirm a week and type an
# actual. Task F is what scopes it; do not describe this as access-controlled.
class WeekKey(BaseModel):
    """The forecast LINE plus a week. Same shape every write below takes."""
    route_id: str
    month_index: int
    discipline: str = ""
    section_id: str = ""
    week_index: int


class WeekEdit(WeekKey):
    planned_qty: Optional[float] = None
    # the four flags are free text and every one may be empty
    weather: Optional[str] = None
    wetness: Optional[str] = None
    traffic: Optional[str] = None
    other: Optional[str] = None
    edited_by: Optional[str] = None


class WeekConfirm(WeekEdit):
    confirmed_by: Optional[str] = None


class WeekActual(WeekKey):
    actual_qty: Optional[float] = None
    actual_note: Optional[str] = None
    actual_by: Optional[str] = None
    # Look-ahead v2 slices 3-5: the confirmed cost of the week, typed beside the actual.
    # Written only when the field is SENT; an absent field leaves the stored cost alone.
    actual_cost_eur: Optional[float] = None


class WeekReopen(WeekKey):
    reopened_by: Optional[str] = None


class WeekCalibrate(WeekKey):
    # a typed figure INSTEAD of the variance formula, not on top of it
    override_qty: Optional[float] = None
    by: Optional[str] = None
    # Look-ahead v2: opt-in, default OFF. Spread the applied delta over the commit
    # week's remaining weekdays. spread_from is an ISO date; today when omitted.
    spread: bool = False
    spread_from: Optional[str] = None


def _flags_of(body):
    """Only the flag fields the client actually sent — an absent one is not a blank."""
    sent = set(_fields_set(body))
    return {k: getattr(body, k) for k in weeks.FLAG_FIELDS if k in sent}


@app.get("/api/forecast-weeks")
def list_forecast_weeks(from_month: int = Query(1, ge=1, le=MONTH_COUNT),
                        to_month: int = Query(MONTH_COUNT, ge=1, le=MONTH_COUNT),
                        route_id: Optional[str] = None):
    """
    The week rows in a month window, plus what the UI needs to label them.

    Reading materialises: a line approved before this shipped has no week rows, and an
    empty Look-ahead for an approved line reads as a broken feature rather than a
    missing migration. See weeks.list_weeks().
    """
    acc = _require_access()
    rows = access.filter_lines(weeks.list_weeks(from_month, to_month, route_id=route_id), acc)
    nm, nw = weeks.editable_week(START_YEAR)
    return {"from": min(from_month, to_month), "to": max(from_month, to_month),
            "weeks": rows,
            # which cell the UI lets you edit and confirm. Computed server-side so the
            # browser's clock and time zone cannot move it.
            "next_week": {"month_index": nm, "week_index": nw},
            # Look-ahead v2: the same bucket under the name the UI now uses. The brief
            # says keep `next_week` rather than churn the backend name — so both.
            "commit_week": {"month_index": nm, "week_index": nw},
            "statuses": list(weeks.WEEK_STATUSES),
            "flag_fields": list(weeks.FLAG_FIELDS),
            "summary": weeks.summary()}


@app.put("/api/forecast-weeks")
def edit_forecast_week(body: WeekEdit):
    """Edit one week's planned quantity and/or flags. Sets status `edited`."""
    _require_line(body.route_id, body.month_index, body.discipline, body.section_id)
    res = weeks.set_week(body.route_id, body.month_index, body.discipline,
                         body.section_id, body.week_index,
                         planned_qty=body.planned_qty, flags=_flags_of(body),
                         by=_by(body.edited_by))
    if res.get("error"):
        raise HTTPException(400, res["error"])
    return res


@app.post("/api/forecast-weeks/confirm")
def confirm_forecast_week(body: WeekConfirm):
    """Confirm one week, with the four optional flags. Sets status `confirmed`."""
    _require_line(body.route_id, body.month_index, body.discipline, body.section_id)
    # Look-ahead v2 (L6): confirm is whole-week and ONE act. days.confirm_week() calls
    # weeks.confirm_week() and then stamps every day in the bucket `confirmed`; a week
    # outside the commit bucket has no days and confirms exactly as before.
    res = days.confirm_week(body.route_id, body.month_index, body.discipline,
                            body.section_id, body.week_index,
                            by=_by(body.confirmed_by), flags=_flags_of(body))
    if res.get("error"):
        raise HTTPException(400, res["error"])
    return res


@app.put("/api/forecast-weeks/actual")
def set_forecast_week_actual(body: WeekActual):
    """
    Type what actually moved in one week.

    ⭐ Does NOT calibrate. Variance appears immediately; next week's plan does not
    move until /api/forecast-weeks/calibrate is called.
    """
    _require_line(body.route_id, body.month_index, body.discipline, body.section_id)
    res = weeks.set_actual(body.route_id, body.month_index, body.discipline,
                           body.section_id, body.week_index,
                           actual_qty=body.actual_qty, actual_note=body.actual_note,
                           by=_by(body.actual_by), actual_cost_eur=body.actual_cost_eur,
                           cost_given=("actual_cost_eur" in set(_fields_set(body))))
    if res.get("error"):
        raise HTTPException(400, res["error"])
    return res


@app.post("/api/forecast-weeks/reopen")
def reopen_forecast_week(body: WeekReopen):
    """
    Look-ahead v2: take a confirmed week back to `edited`. Its days follow. Nothing is
    deleted — the mocks' footer promises "re-open the week in Look-ahead to change the
    plan", and this is that.
    """
    _require_line(body.route_id, body.month_index, body.discipline, body.section_id)
    res = days.reopen_week(body.route_id, body.month_index, body.discipline,
                           body.section_id, body.week_index, by=_by(body.reopened_by))
    if res.get("error"):
        raise HTTPException(400, res["error"])
    return res


@app.post("/api/forecast-weeks/calibrate")
def calibrate_forecast_week(body: WeekCalibrate):
    """
    Carry this week's variance into next week — and only next week.

    400 when next week is already confirmed. The response's `blocked_by` says so, so
    the UI can disable the button rather than discovering it on click.
    """
    _require_line(body.route_id, body.month_index, body.discipline, body.section_id)
    res = days.calibrate(body.route_id, body.month_index, body.discipline,
                         body.section_id, body.week_index,
                         override_qty=body.override_qty, by=_by(body.by),
                         spread=bool(body.spread), spread_from=body.spread_from)
    if res.get("error"):
        raise HTTPException(400, res["error"])
    return res


# --------------------------------------------- forecast days (Look-ahead v2, slice 1)
#
# The commit week — the bucket that contains today — day by day. Days exist for that
# bucket only and for Approved lines only; see days.py's rules. Visibility is the parent
# line's ipt, exactly as the week endpoints. No CSV import, no file body.
class DayKey(BaseModel):
    route_id: str
    month_index: int
    discipline: str = ""
    section_id: str = ""
    day_date: str                          # ISO date, YYYY-MM-DD


class DayEdit(DayKey):
    planned_qty: float
    edited_by: Optional[str] = None


class DayActual(DayKey):
    actual_qty: Optional[float] = None
    actual_note: Optional[str] = None
    actual_by: Optional[str] = None


@app.get("/api/forecast-days")
def list_forecast_days(from_date: Optional[str] = Query(None, alias="from"),
                       to_date: Optional[str] = Query(None, alias="to"),
                       route_id: Optional[str] = None,
                       bucket: str = "commit"):
    """
    The commit week's days, grouped by forecast line, with the sum-rule flag per line.

    `from` / `to` (ISO dates) clip what is returned; the default is the whole bucket.
    They never widen it — there are no days outside the commit week. Reading
    materialises, as the week endpoint does.

    Slice 2: every line also carries `context` (origin→dest, IPT, WS, material,
    vehicle, payload, baked state, cycle, flags) and `week_derived`; every day carries
    `derived` (tonnes, trips, vehicles, km_day, km_per_vehicle, tonne_km); the response
    carries `totals` for the KPI strip. See derived.py for the formulas (brief §4).
    """
    acc = _require_access()
    # `bucket=next` reads (and materialises) the week AFTER the commit week — the
    # Thursday process: next week's look-ahead confirmed for next week's deliveries.
    res = days.list_days(from_date, to_date, route_id=route_id,
                         bucket=("next" if bucket == "next" else "commit"))
    res["lines"] = access.filter_lines(res["lines"], acc)
    # Look-ahead v2 slice 2: context chips and the derived columns, computed on read
    # from the SAME route_analysis() path analysis-batch and month-kpis use. After the
    # access filter, so `totals` is for the lines this caller can see. Unbaked lines
    # get trips and tonnes only, and the UNBAKED flag — no distance is invented.
    derived.decorate(res)
    res["statuses"] = list(days.DAY_STATUSES)
    res["summary"] = days.summary()
    return res


@app.get("/api/lookahead")
def lookahead_page(bucket: str = "commit", route_id: Optional[str] = None,
                   restrictions_on: int = 1, tark_tee: Optional[int] = None):
    """
    Look-ahead v2 slices 3-6: everything the page's three views need in one read —
    commit (days + derived + totals), account (last week), horizon (roles), stock and
    the clash rail. `bucket=next` is the Thursday process.

    🔴 The road-restriction source here is the STORED per-route check (a DB read), never
    the live fetch — the live fetch froze the page on 09 Sep. `sources.restrictions` says
    how current it is; POST /api/forecast-weeks/restrictions/refresh re-checks in the
    background. `tark_tee=` is the pre-H1 name of `restrictions_on=` and still works.
    """
    acc = _require_access()
    on = bool(restrictions_on) if tark_tee is None else bool(tark_tee)
    b = "next" if bucket == "next" else "commit"
    return _staff_json("lookahead", {"bucket": b, "route_id": route_id, "on": on},
                       lambda: lookahead.page(bucket=b, route_id=route_id, acc=acc, with_restrictions=on), acc)


@app.get("/api/lookahead/geometry")
def lookahead_geometry(ids: str = "", vehicles: str = "", bucket: str = "commit", day: str = ""):
    """
    10 Sep — the Commit view's week map. `ids` = comma-separated route ids (the lines the
    caller already sees), `vehicles` = the matching vehicle types, aligned by position and
    optional. Returns each route's baked loaded geometry and both ends with coordinates;
    an unbaked route comes back with geometry null. Any staff code. Deliberately NOT a
    page read — the map must never make the grid slower.
    """
    _require_access()
    id_list = [x.strip() for x in ids.split(",") if x.strip()]
    veh_list = [x.strip() for x in vehicles.split(",")] if vehicles else []
    veh = {rid: v for rid, v in zip(id_list, veh_list) if v}
    # 29 Oct 2026 (task 0c, PR B): the week on screen, so a route diverted that week is drawn on its diversion
    try:
        mi, wi = days.bucket_of("next" if bucket == "next" else "commit")
        wk = days.bucket_dates(mi, wi) if mi is not None else None
    except Exception:
        wk = None
    # 30 Nov 2026 (S3 review): `day` (the Dashboard's Today map only, an ISO date): the way back's rails are worked out
    # and the rails drawn only where a closure's way round is in force that day; the Look-ahead sends none (the week)
    import datetime as _dt
    try:
        on = _dt.date.fromisoformat(day) if day else None
    except ValueError:
        on = None
    return _staff_json("lookahead/geometry", {"ids": id_list, "veh": veh, "bucket": bucket, "day": on.isoformat() if on else ""},
                       lambda: {"routes": lookahead.week_geometry(id_list, veh, days=wk, way_round=True,
                                                                  way_back=on is not None, on_day=on)})


@app.get("/api/forecast-weeks/restrictions")
@app.get("/api/forecast-weeks/tark-tee", include_in_schema=False)     # pre-H1 path
def forecast_week_restrictions(bucket: str = "commit", route_id: Optional[str] = None):
    """
    The STORED road-restriction flags for the page's routes in this bucket's week, how
    old they are, which routes have never been checked, and whether a refresh is
    running. Instant — a DB read. The page polls this while a refresh runs. The provider
    (Tark Tee / National Highways) and its flag word come back with it.
    """
    acc = _require_access()
    return lookahead.restriction_status(bucket=("next" if bucket == "next" else "commit"),
                                        route_id=route_id, acc=acc)


@app.post("/api/forecast-weeks/restrictions/refresh")
@app.post("/api/forecast-weeks/tark-tee/refresh", include_in_schema=False)   # pre-H1 path
def forecast_week_restrictions_refresh(sync: int = 0):
    """
    Re-check every baked route against the country's live provider and store the result.
    Runs in a background thread (30 s+ on a cold cache); returns at once with the refresh
    state. `sync=1` waits. 30 Nov 2026 (the L4 critique, G1-a; John: "Yes, as recommended"): only a planner or an
    admin may start it. It re-checks every route's stored limits and closures and empties every kept read, so a team
    or a demo lead's login (a team slot) is refused with 403, as the community and collision fetches are.
    """
    _require_planner_or_admin("check the road closures again")
    # 23 Nov 2026 (the "Working" list): one long job at a time. A press while this check itself is running joins it,
    # as before (the state comes back and the page polls it)
    if not restrictions.refresh_state().get("running"):
        _work_refuse("closures")
    try:                                  # 13 Oct 2026: the lorry-limits check is a DB read; re-run it too
        limits.store_checks()
    except Exception as e:
        print("limits: route check not stored:", str(e)[:120])
    return restrictions.refresh_async(sync=bool(sync))


@app.get("/api/forecast-weeks/clashes")
def forecast_week_clashes(bucket: str = "commit", route_id: Optional[str] = None,
                          restrictions_on: int = 0, tark_tee: Optional[int] = None):
    """The rail alone (brief §6), for a caller that already has the grid."""
    acc = _require_access()
    on = bool(restrictions_on) if tark_tee is None else bool(tark_tee)
    pg = lookahead.page(bucket=("next" if bucket == "next" else "commit"),
                        route_id=route_id, acc=acc, with_restrictions=on)
    out = dict(pg["clashes"])
    out["stock"] = pg["stock"]
    out["commit_week"] = pg["commit_week"]
    return out


@app.get("/api/forecast-weeks/export")
def forecast_week_export(format: str = "xlsx", bucket: str = "commit",
                         route_id: Optional[str] = None, restrictions_on: int = 1,
                         tark_tee: Optional[int] = None):
    # the export reads the same STORED restriction check the page does — instant
    """
    Browser download of the commit week — xlsx (day × line, stock, clashes) or the PDF
    one-pager. No email, no upload. Built from the same read the page shows.
    """
    from fastapi.responses import Response       # not in the test stub; imported here
    acc = _require_access()
    on = bool(restrictions_on) if tark_tee is None else bool(tark_tee)
    pg = lookahead.page(bucket=("next" if bucket == "next" else "commit"),
                        route_id=route_id, acc=acc, with_restrictions=on)
    cw = pg.get("commit_week") or {}
    stem = f"lookahead-{cw.get('from', 'week')}"
    try:
        if format == "pdf":
            data, mime, ext = export.build_pdf(pg), "application/pdf", "pdf"
        else:
            data, mime, ext = (export.build_xlsx(pg),
                               "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                               "xlsx")
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    return Response(content=data, media_type=mime,
                    headers={"Content-Disposition": f'attachment; filename="{stem}.{ext}"'})


@app.get("/api/forecast-weeks/day-sheet")
def forecast_week_day_sheet(day: str, bucket: str = "commit", route_id: Optional[str] = None):
    """
    14 Oct 2026 (D9, the mobile shell): the Day sheet, one weekday of the open week as a one-page A4 PDF (the phone's
    Look-ahead button; mockup 10). Any staff code, scoped like the page (a team code sees its own lines only), built
    from the same read the page shows, with the stored restriction check. `day` must be a weekday of that week.
    """
    from fastapi.responses import Response       # not in the test stub; imported here
    acc = _require_access()
    try:
        import datetime as _dt
        d = _dt.date.fromisoformat(day)
    except (TypeError, ValueError):
        raise HTTPException(400, "day must be a date, YYYY-MM-DD")
    pg = lookahead.page(bucket=("next" if bucket == "next" else "commit"), route_id=route_id, acc=acc,
                        with_restrictions=True)
    cw = pg.get("commit_week") or {}
    if not (cw.get("from") and cw.get("to") and cw["from"] <= day <= cw["to"]) or d.weekday() > 4:
        raise HTTPException(400, f"{day} is not a weekday of the week {cw.get('from')} to {cw.get('to')}")
    try:
        data = export.build_day_sheet_pdf(pg, day)
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="day-sheet-{day}.pdf"'})


def _supplier_orders_data(bucket):
    """8 Nov 2026 (v2.1 task 2.1-10): the week's supplier orders for this caller, from the Look-ahead's own kept read
    (the same _staff_json entry /api/lookahead fills), so the list and the files never disagree with the page."""
    import supplier_orders
    acc = _require_access()
    b = "next" if bucket == "next" else "commit"
    pg = _staff_json("lookahead", {"bucket": b, "route_id": None, "on": True},
                     lambda: lookahead.page(bucket=b, route_id=None, acc=acc, with_restrictions=True), acc)
    pg = dict(pg, bucket=b)
    return supplier_orders.orders(pg, acc=acc)


@app.get("/api/forecast-weeks/supplier-orders")
def forecast_week_supplier_orders(bucket: str = "commit"):
    """
    8 Nov 2026 (v2.1 task 2.1-10): the week's suppliers (a route's origin that is not one of the scheme's own places)
    with their confirmed deliveries, and what was left out (lines not confirmed, the scheme's own places). Any staff
    code or login, scoped like the Look-ahead: a team sees its own lines only. Wayscope sends nothing.
    """
    import supplier_orders
    return supplier_orders.summary(_supplier_orders_data(bucket))


@app.get("/api/forecast-weeks/supplier-orders/download")
def forecast_week_supplier_order_file(format: str = "pdf", location_id: Optional[str] = None, bucket: str = "commit"):
    """
    One supplier's order as a PDF or an XLSX (`location_id` = the supplier's location), or `format=zip` for every
    supplier's PDF and XLSX. Made fresh on each download from the kept Look-ahead read (the sheet carries who made it
    and when). No price on any sheet; nothing is sent.
    """
    from fastapi.responses import Response       # not in the test stub; imported here
    import supplier_orders
    if format not in ("pdf", "xlsx", "zip"):
        raise HTTPException(400, "format must be pdf, xlsx or zip")
    data = _supplier_orders_data(bucket)
    try:
        if format == "zip":
            if not data["suppliers"]:
                raise HTTPException(404, "No confirmed lines to order this week.")
            body, mime, name = (supplier_orders.build_zip(data), "application/zip", supplier_orders.zip_name(data))
        else:
            if not location_id:
                raise HTTPException(400, "Say which supplier.")
            try:
                s = supplier_orders.find(data, location_id)
            except supplier_orders.OrderError as e:
                raise HTTPException(404, str(e))
            if format == "pdf":
                body, mime = supplier_orders.build_pdf(data, s), "application/pdf"
            else:
                body, mime = (supplier_orders.build_xlsx(data, s),
                              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            name = f"{s['file_stem']}.{format}"
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    return Response(content=body, media_type=mime,
                    headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})


def _lorry_plan_data(bucket):
    """8 Nov 2026 (v2.1 task 2.1-9): the week's lorry plan for this caller, from the Look-ahead's own kept read (the same
    _staff_json entry /api/lookahead fills), so the panel, the sheets and the grid never disagree."""
    import lorry_plan
    acc = _require_access()
    b = "next" if bucket == "next" else "commit"
    pg = _staff_json("lookahead", {"bucket": b, "route_id": None, "on": True},
                     lambda: lookahead.page(bucket=b, route_id=None, acc=acc, with_restrictions=True), acc)
    pg = dict(pg, bucket=b)
    return _staff_json("lorry-plan", {"bucket": b}, lambda: lorry_plan.plan(pg, acc=acc), acc)


@app.get("/api/forecast-weeks/lorry-plan")
def forecast_week_lorry_plan(bucket: str = "commit"):
    """
    8 Nov 2026 (v2.1 task 2.1-9, mockup v2 + addendum, John: yes as recommended): each lorry's day used to the full.
    Three views of the commit week (this week or next): `booked` (each line's whole lorries, as the grid), `chained`
    (each day's loads from one yard in one kind of lorry chained into full lorry-days under the drivers' hours rule)
    and `compressed` (the week's loads of a yard pooled, so a part-used last lorry each day becomes one full lorry on
    fewer days; a suggestion until applied). Any staff code or login, scoped like the Look-ahead. Nothing changes.
    """
    return _lorry_plan_data(bucket)


@app.get("/api/forecast-weeks/lorry-plan/download")
def forecast_week_lorry_plan_file(day: str, format: str = "pdf", view: str = "chained", bucket: str = "commit",
                                  yard: str = None, vehicle: str = None, lorry: int = None):
    """The day's driver sheets (one A4 page a lorry, PDF) or the day's trips (XLSX), for the chained or compressed view.
    Made fresh on each download; the sheet carries who made it and when. Nothing is sent. 25 Nov 2026 (the Look-ahead
    rethink, card 4): optional `yard` (a load point's id), `vehicle` (its lorry type) and `lorry` (n) narrow it to one
    load point's lorries or one lorry's page."""
    from fastapi.responses import Response       # not in the test stub; imported here
    import lorry_plan
    if format not in ("pdf", "xlsx"):
        raise HTTPException(400, "format must be pdf or xlsx")
    data = _lorry_plan_data(bucket)
    try:
        if format == "pdf":
            body, mime = lorry_plan.build_pdf(data, view, day, yard=yard, vehicle=vehicle, lorry=lorry), "application/pdf"
        else:
            body, mime = (lorry_plan.build_xlsx(data, view, day, yard=yard, vehicle=vehicle, lorry=lorry),
                          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    except lorry_plan.PlanError as e:
        raise HTTPException(400, str(e))
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    name = f"{lorry_plan.file_stem(data, view, day, yard=yard, lorry=lorry)}.{format}"
    return Response(content=body, media_type=mime,
                    headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})


@app.post("/api/forecast-weeks/lorry-plan/apply")
def forecast_week_lorry_plan_apply(bucket: str = "commit"):
    """
    Apply the compressed view (Q12): write its day quantities into the week's cells, a load only within its own line
    and week, through the same write a typed cell uses (days.set_day; an unconfirmed week only). Planners and admins;
    audited like every write. Reset = type the cells back, or re-derive the week.
    """
    import lorry_plan
    acc = _require_planner_or_admin("move a week's loads between its days")
    data = _lorry_plan_data(bucket)
    try:
        res = lorry_plan.apply(None, data, by=_by(None))
    except lorry_plan.PlanError as e:
        raise HTTPException(409, str(e))
    return res


class LorryMoveIn(BaseModel):
    view: str
    yard_id: str
    vehicle: str
    line_key: str
    from_day: str
    from_lorry: int
    to_day: str
    to_lorry: int = 0


@app.post("/api/forecast-weeks/lorry-plan/move")
def forecast_week_lorry_plan_move(body: LorryMoveIn, bucket: str = "commit"):
    """
    9 Nov 2026 (v2.1 task 2.1-9b, mockup card 9; John: "Yes, build it"): one trip dragged to another lorry of the same yard
    (or, in the compressed view, to another day; `to_lorry` 0 = the first lorry there that takes it, else a new one).
    Checked against the drivers' hours rule first: a drop that does not fit answers 409 with the reason and nothing is
    saved. A move that fits saves the yard's whole arrangement for the week (lorry_plan_moves), used by the plan while
    the week's loads are unchanged. Planners and admins; audited like every write.
    """
    import lorry_plan
    acc = _require_planner_or_admin("move a trip between lorries")
    b = "next" if bucket == "next" else "commit"
    pg = _staff_json("lookahead", {"bucket": b, "route_id": None, "on": True},
                     lambda: lookahead.page(bucket=b, route_id=None, acc=acc, with_restrictions=True), acc)
    try:
        return lorry_plan.move(dict(pg, bucket=b), body.dict(), by=_by(None))
    except lorry_plan.PlanError as e:
        raise HTTPException(409, str(e))


@app.post("/api/forecast-weeks/lorry-plan/reset")
def forecast_week_lorry_plan_reset(bucket: str = "commit", view: str = ""):
    """Reset to Wayscope's plan: delete the week's saved arrangements (one view, or both). Planners and admins."""
    import lorry_plan
    acc = _require_planner_or_admin("reset the lorry plan")
    b = "next" if bucket == "next" else "commit"
    pg = _staff_json("lookahead", {"bucket": b, "route_id": None, "on": True},
                     lambda: lookahead.page(bucket=b, route_id=None, acc=acc, with_restrictions=True), acc)
    return lorry_plan.reset((pg.get("commit_week") or {}).get("from"), view or None)


@app.put("/api/forecast-days")
def edit_forecast_day(body: DayEdit):
    """Type one day's planned quantity. The day and (if it was derived) its week go `edited`."""
    _require_line(body.route_id, body.month_index, body.discipline, body.section_id)
    res = days.set_day(body.route_id, body.month_index, body.discipline,
                       body.section_id, body.day_date, body.planned_qty, by=_by(body.edited_by))
    if res.get("error"):
        raise HTTPException(400, res["error"])
    return res


@app.put("/api/forecast-days/actual")
def set_forecast_day_actual(body: DayActual):
    """
    Type what actually moved on one day.

    ⭐ Does NOT calibrate. The week actual becomes the running sum of the day actuals
    ONLY while no clerk has typed a week figure — a typed week actual is never overwritten.
    """
    _require_line(body.route_id, body.month_index, body.discipline, body.section_id)
    res = days.set_day_actual(body.route_id, body.month_index, body.discipline,
                              body.section_id, body.day_date,
                              actual_qty=body.actual_qty, actual_note=body.actual_note,
                              by=_by(body.actual_by))
    if res.get("error"):
        raise HTTPException(400, res["error"])
    return res


# --------------------------------------------- stockpiles (Week 1, Task D2)
class CapacityIn(BaseModel):
    # None CLEARS the capacity — "we do not know how big this stockpile is" is a real state
    # and is not zero. See stockpiles.set_capacity().
    capacity_qty: Optional[float] = None
    capacity_unit: Optional[str] = None
    opening_qty: Optional[float] = None


class ConsumeIn(BaseModel):
    location_id: str
    month_index: int
    week_index: int
    consumed_qty: Optional[float] = None
    unit: Optional[str] = None
    note: Optional[str] = None
    updated_by: Optional[str] = None


@app.put("/api/locations/{location_id}/capacity")
def set_location_capacity(location_id: str, body: CapacityIn,
                          token: Optional[str] = None):
    """Max live stock, its unit, and the opening figure. Admin-gated like every other
    write to master data."""
    _check_admin(token)
    res = stockpiles.set_capacity(location_id, capacity_qty=body.capacity_qty,
                                  capacity_unit=body.capacity_unit,
                                  opening_qty=body.opening_qty)
    if res.get("error"):
        raise HTTPException(404, res["error"])
    return res


@app.get("/api/stockpiles")
def list_stockpiles(from_month: int = Query(1, ge=1, le=MONTH_COUNT),
                    to_month: int = Query(MONTH_COUNT, ge=1, le=MONTH_COUNT),
                    location_id: Optional[str] = None):
    """
    Per-week stock for every location that can hold it.

    A read model — nothing here is stored. Inbound comes from typed week ACTUALS, so a
    week nobody has reported shows inbound 0 rather than a quarter of the forecast.
    """
    # Task F: any valid code. ⚠️ NOT filtered by IPT — a stockpile has no IPT, and inferring
    # one from the routes that feed it would be a guess. An IPT code sees every stockpile.
    _require_access()
    out = stockpiles.balances(from_month, to_month, location_id=location_id)
    out["ahead_weeks"] = stockpiles.AHEAD_WEEKS
    out["storage_types"] = list(stockpiles.STORAGE_TYPES)
    out["capacity_units"] = list(stockpiles.CAPACITY_UNITS)
    return out


@app.put("/api/stockpiles/consume")
def consume_stockpile(body: ConsumeIn):
    """One week's typed consumption. There is no file and no importer."""
    _require_access()
    res = stockpiles.consume(body.location_id, body.month_index, body.week_index,
                             consumed_qty=body.consumed_qty, unit=body.unit,
                             note=body.note, by=_by(body.updated_by))
    if res.get("error"):
        raise HTTPException(404, res["error"])
    return res


# 27 Oct 2026 (stockpile forecast, D1 a / D5 / D6): each pile's planned use by month and the stock
# count. Planners and admins type them (a team login reads the page without the boxes); every write
# lands in audit_log through the middleware.
class StockPlanIn(BaseModel):
    location_id: str
    from_month: int
    to_month: Optional[int] = None
    planned_qty: Optional[float] = None
    note: Optional[str] = None
    updated_by: Optional[str] = None


class StockCountIn(BaseModel):
    location_id: str
    month_index: int
    week_index: int
    measured_qty: Optional[float] = None
    note: Optional[str] = None
    updated_by: Optional[str] = None


@app.get("/api/stockpiles/plan")
def stockpile_plan(location_id: Optional[str] = None):
    """The planned use per pile per month, in each pile's unit."""
    _require_access()
    rows = stockpiles.plan_rows(location_id)
    out = {}
    for (lid, m), q in sorted(rows.items()):
        out.setdefault(lid, {})[str(m)] = q
    return {"plans": out}


@app.put("/api/stockpiles/plan")
def put_stockpile_plan(body: StockPlanIn):
    """One month, or the same figure for every month from–to. Planners and admins only."""
    _require_approver()
    if not (1 <= body.from_month <= MONTH_COUNT) or (body.to_month is not None and not 1 <= body.to_month <= MONTH_COUNT):
        raise HTTPException(400, "That month is outside the programme.")
    res = stockpiles.set_plan(body.location_id, body.from_month, body.to_month,
                              planned_qty=body.planned_qty, note=body.note, by=_by(body.updated_by))
    if res.get("error"):
        raise HTTPException(400, res["error"])
    return res


@app.put("/api/stockpiles/count")
def put_stockpile_count(body: StockCountIn):
    """A stock count at the end of one week. Planners and admins only."""
    _require_approver()
    if not 1 <= body.month_index <= MONTH_COUNT:
        raise HTTPException(400, "That month is outside the programme.")
    res = stockpiles.set_count(body.location_id, body.month_index, body.week_index,
                               measured_qty=body.measured_qty, note=body.note, by=_by(body.updated_by))
    if res.get("error"):
        raise HTTPException(400, res["error"])
    return res


# ------------------------------------------------------- config (2.5b)
class FactorsIn(BaseModel):
    doc: dict
    updated_by: Optional[str] = None


@app.get("/api/config/factors")
def get_factors_config():
    """The live document, where it came from, and whether the file has drifted.
    Readable by any signed-in user; only admins write."""
    _require_access()
    return {"doc": conversions.load_factors(), "status": config.status(conversions),
            "file": conversions.load_factors_file()}


@app.put("/api/admin/config/factors")
def put_factors_config(body: FactorsIn, token: Optional[str] = None):
    """
    Replace the live document. Refused with the list of problems if it fails
    config.validate() — a bad document here changes every number in the system.
    """
    _check_admin(token)
    res = config.save(body.doc, by=_by(body.updated_by), network=network)
    if not res["ok"]:
        raise HTTPException(400, "; ".join(res["problems"]))
    return {"ok": True, "status": config.status(conversions)}


@app.post("/api/admin/config/factors/reset")
def reset_factors_config(updated_by: Optional[str] = None, token: Optional[str] = None):
    """Overwrite the live document with backend/factors.json. Refused, with the problems,
    when the file would remove a vehicle the network is baked for (11 Oct 2026: the same
    check a Save makes)."""
    _check_admin(token)
    res = config.reset_to_file(conversions, by=_by(updated_by), network=network)
    if not res["ok"]:
        raise HTTPException(400, "; ".join(res["problems"]))
    return {"ok": True, "status": config.status(conversions)}


# ------------------------------------------------- costing + fuel index (10 Sep evening)
class TargetRatesIn(BaseModel):
    rate_eur_per_load: Optional[float] = None
    rate_eur_per_t: Optional[float] = None
    rate_eur_per_km: Optional[float] = None
    updated_by: Optional[str] = None


class FuelSettingsIn(BaseModel):
    yard_eur_per_l: Optional[float] = None
    share_pct: Optional[float] = None
    country: Optional[str] = None
    updated_by: Optional[str] = None


class ManualIndexIn(BaseModel):
    eur_per_l: float
    bulletin_date: str
    updated_by: Optional[str] = None


def _costing_payload():
    s = costing.settings(use_cache=False)
    country = fuel.norm_country(s["fuel"].get("country"))
    idx = fuel.get_index(country)
    summ = costing.summary(idx)
    # 2 Dec 2026 (found in passing in T38): Config's "In use now (saved)" line reads summary.fair, which this read never
    # carried, so the line never showed: the fair price's saved coefficients and the price it is worked from
    summ["fair"] = fairprice.summary(fairprice.params(conversions.load_factors()), fairprice.fair_index(summ),
                                     ex_vat=summ.get("fair_index_ex_vat"))
    out = {"target": s["target"], "fuel": s["fuel"], "index": fuel.state(country), "summary": summ}
    return out


@app.get("/api/costing")
def get_costing():
    """The tenant's target rates, fuel settings, the stored diesel index and the BAF
    they give. Any signed-in code. Never fetches."""
    _require_access()
    return _costing_payload()


@app.put("/api/admin/costing/target")
def put_costing_target(body: TargetRatesIn, token: Optional[str] = None):
    """
    Type the TARGET rates (€/load, €/t, €/km) — the Planned € for every route that has
    no rate of its own. Only the fields sent are written; a sent null clears one.
    Admin token: a target changes every unpriced line's € at once. Nothing is seeded.
    """
    _check_admin(token)
    fields = {k: getattr(body, k) for k in costing.TARGET_FIELDS if k in _fields_set(body)}
    res = costing.set_target(fields, by=_by(body.updated_by))
    if not res["ok"]:
        raise HTTPException(400, "; ".join(res["problems"]))
    return _costing_payload()


@app.get("/api/fuel-index")
def get_fuel_index(lazy: int = 1, sync: int = 0):
    """
    The widget's read: the stored diesel row for the tenant's country (the EU Weekly Oil
    Bulletin for EU-27, DESNZ weekly road fuel prices for GB, a typed row elsewhere),
    its staleness, the tenant's fuel settings and the BAF. Returns the STORED row at
    once; when the last attempt is older than 12 h it starts one background refresh
    (`lazy=0` to suppress; `sync=1` waits — tests and diagnostics). Never on the page
    read's path: /api/lookahead reads the row only.
    """
    _require_access()
    if lazy:
        s = costing.settings()
        fuel.ensure_fresh(fuel.norm_country(s["fuel"].get("country")), sync=bool(sync))
    return _costing_payload()


@app.post("/api/admin/fuel-index/refresh")
def refresh_fuel_index(sync: int = 0, token: Optional[str] = None):
    """Fetch the feed now (admin). `sync=1` waits for the outcome."""
    _check_admin(token)
    s = costing.settings()
    fuel.refresh(fuel.norm_country(s["fuel"].get("country")), sync=bool(sync))
    return _costing_payload()


@app.put("/api/fuel-index/settings")
def put_fuel_settings(body: FuelSettingsIn):
    """
    Type the yard €/L (optional, cost-plus later) and the fuel share % (empty = no BAF
    line). Planner or admin. Never touches the bulletin row or the locked base.
    """
    _require_approver()
    fields = {k: getattr(body, k) for k in costing.FUEL_FIELDS if k in _fields_set(body)}
    res = costing.set_fuel(fields, by=_by(body.updated_by))
    if not res["ok"]:
        raise HTTPException(400, "; ".join(res["problems"]))
    return _costing_payload()


@app.put("/api/admin/fuel-index/manual")
def put_fuel_manual(body: ManualIndexIn, token: Optional[str] = None):
    """Type the index when the feed is down (admin). Writes the same row, source 'manual'."""
    _check_admin(token)
    s = costing.settings()
    res = fuel.set_manual(body.eur_per_l, body.bulletin_date, by=_by(body.updated_by),
                          country=fuel.norm_country(s["fuel"].get("country")))
    if not res["ok"]:
        raise HTTPException(400, "; ".join(res["problems"]))
    return _costing_payload()


@app.post("/api/admin/fuel-index/reset-base")
def reset_fuel_base(updated_by: Optional[str] = None, token: Optional[str] = None):
    """Clear the locked BAF base (admin). The next Confirm week locks a fresh one."""
    _check_admin(token)
    costing.reset_baf_base(by=_by(updated_by))
    return _costing_payload()


class CostPreview(BaseModel):
    route_id: str
    vehicle_type: str
    material_type: Optional[str] = None
    unit: str = "t"
    cells: List[Cell] = []


@app.post("/api/costing/preview")
def costing_preview(body: CostPreview):
    """
    11 Sep pm — the Submit-forecast matrix's price while typing: the body's cells priced
    as the saved line will be (same functions as /api/costing/lines). A read that takes a
    body; it stores nothing. Any signed-in code.
    """
    _require_access()
    return costlines.preview(body.route_id, body.vehicle_type, body.material_type, body.unit,
                             [c.model_dump() if hasattr(c, "model_dump") else c.dict() for c in body.cells])


@app.get("/api/costing/lines")
def costing_lines(from_: Optional[int] = Query(None, alias="from"), to: Optional[int] = None,
                  status: Optional[str] = None):
    """
    11 Sep — every visible forecast line × month with volume, haul, carbon and the three
    prices (planned / fair) each in € · €/t · €/trip · €/km, from the Look-ahead's own
    functions. The Dashboard and the Forecasts page read THIS and derive nothing.
    `status` = Approved | Pending | Rejected | All (default All). Any signed-in code;
    the access filter is the same as /api/forecasts.
    """
    acc = _require_access()
    return _staff_json("costing/lines", {"from": from_, "to": to, "status": status},
                       lambda: costlines.lines(acc, from_month=from_, to_month=to, status=status), acc)


# ------------------------------------------------------------------ carbon planner (10 Oct 2026)
class CarbonAlternative(BaseModel):
    name: Optional[str] = None
    levers: List[dict] = []


class CarbonScenarioIn(BaseModel):
    from_month: Optional[int] = None
    to_month: Optional[int] = None
    status: str = "Approved"
    baseline: List[dict] = []                 # levers that describe today's plan (e.g. a known recycled share)
    alternatives: List[CarbonAlternative] = []
    spend_gbp_m: Optional[float] = None       # typed programme spend, for tCO2e per £m (NH's own KPI)
    allocation: Optional[dict] = None         # {category: {Fencing: %, ...}} — over 100 % is refused


CARBON_STATUSES = ("Approved", "Pending", "Rejected", "All")
CARBON_MAX_ALTERNATIVES = 6


@app.post("/api/carbon/scenario")
def carbon_scenario(body: CarbonScenarioIn):
    """
    10 Oct 2026 — the Carbon page's one read: the baseline (the caller's visible forecast lines,
    Approved by default) and up to six alternatives, each with its totals, the delta, and the
    per-driver deltas RANKED by tCO2e moved; benchmarks; diesel-vs-electric fleet counts; every
    factor's source, year and status. A read that takes a body: it stores nothing. Any
    signed-in code — a team code sees only its own lines, the same filter as /api/costing/lines.
    Planning estimates, not a National Highways Carbon Tool return. 400 for a lever the rules
    refuse (allocation over 100 %, an EPD with no source, an unknown vehicle).
    """
    acc = _require_access()
    if body.status not in CARBON_STATUSES:
        raise HTTPException(400, f"status must be one of {', '.join(CARBON_STATUSES)}")
    if len(body.alternatives) > CARBON_MAX_ALTERNATIVES:
        raise HTTPException(400, f"at most {CARBON_MAX_ALTERNATIVES} alternatives at a time")
    alts = [a.model_dump() if hasattr(a, "model_dump") else a.dict() for a in body.alternatives]
    sent = body.model_dump() if hasattr(body, "model_dump") else body.dict()
    try:
        return _staff_json("carbon/scenario", sent,
                           lambda: carbon.scenario(acc, alternatives=alts, baseline_levers=body.baseline,
                                                   from_month=body.from_month, to_month=body.to_month,
                                                   status=body.status, spend_m=body.spend_gbp_m,
                                                   allocation=body.allocation), acc)
    except carbon.CarbonError as e:
        raise HTTPException(400, str(e))


class CarbonSummaryIn(CarbonScenarioIn):
    commentary: Optional[str] = None          # printed on the summary as typed; never stored


CARBON_COMMENTARY_MAX = 1500


@app.post("/api/carbon/summary.pdf")
def carbon_summary_pdf(body: CarbonSummaryIn):
    """
    After the show (11 Oct 2026, notes/carbon-ui-1011 item 11): the Carbon page's one-page summary
    as a PDF, from the SAME read as /api/carbon/scenario: the approved plan beside the page's one
    alternative, the decisions in words and ranked, what the figures count, and the typed
    Commentary. Stamped "Wayscope planning estimate, DESNZ 2026 basis, not Carbon Tool figures",
    and the tenant's demo notice when set. Stores nothing: the commentary is printed, not saved.
    """
    from fastapi.responses import Response       # not in every test stub; imported here
    acc = _require_access()
    if body.status not in CARBON_STATUSES:
        raise HTTPException(400, f"status must be one of {', '.join(CARBON_STATUSES)}")
    if len(body.alternatives) > 1:
        raise HTTPException(400, "the summary prints the approved plan and one alternative")
    if body.commentary is not None and len(body.commentary) > CARBON_COMMENTARY_MAX:
        raise HTTPException(400, f"the commentary is at most {CARBON_COMMENTARY_MAX} characters")
    alts = [a.model_dump() if hasattr(a, "model_dump") else a.dict() for a in body.alternatives]
    try:
        sc = carbon.scenario(acc, alternatives=alts, baseline_levers=body.baseline,
                             from_month=body.from_month, to_month=body.to_month, status=body.status,
                             spend_m=body.spend_gbp_m, allocation=body.allocation)
    except carbon.CarbonError as e:
        raise HTTPException(400, str(e))
    try:
        data = export.build_carbon_pdf(sc, commentary=body.commentary)
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": 'attachment; filename="carbon-summary.pdf"'})


# ------------------------------------------------------------------ carbon target (11 Oct 2026)
class CarbonTargetIn(BaseModel):
    mode: Optional[str] = None                # "pct" (% below the approved plan) or "cap" (a fixed tCO2e cap)
    levers: Optional[List[dict]] = None       # the agreed decisions; absent = switch how the target is held
    ui_state: Optional[dict] = None           # the Carbon page's own state, stored as sent (at most 20 000 characters)
    updated_by: Optional[str] = None          # the name typed at sign-in, as for the costing target (no identity until G3)


@app.get("/api/carbon/target")
def get_carbon_target():
    """
    11 Oct 2026 — the programme's carbon target and the progress against it, ALL-IN tCO2e (making the
    material, transport and waste disposal). Any signed-in code. `status` is measured on the lines the
    code can see: scope "scheme" for planner, admin and the demo submitter, "team" for a team code. Both
    are null when no target is set. Stored decisions that no longer apply give status.invalid, never an
    error. 11 Oct 2026: the server says whether each figure is on target (status.on_target_as_forecast /
    on_target_with_decisions, within carbon_target.ON_TARGET_TOL_T); the target is the scheme's, so a team
    code's target_t, gaps and on_target flags are null in both modes, and its GET never carries the stored
    decisions or the page state (only the words of decisions that name no route).
    """
    acc = _require_access()
    # 11 Nov 2026 (the one Dashboard read that was worked out afresh on every open):
    # kept like the Dashboard's other reads, per role and team, until the next write (a PUT or DELETE writes the
    # config row, so the next GET is built afresh).
    return _staff_json("carbon/target", {}, lambda: carbon_target.payload(acc), acc)


@app.put("/api/carbon/target")
def put_carbon_target(body: CarbonTargetIn):
    """
    Set the carbon target (planner or admin). With `levers`, the server runs carbon.scenario over the
    approved plan with them as the one alternative and stores what that gives; the browser sends no
    figure. Without `levers`, `mode` switches how an existing target is held, keeping every number.
    400 with a plain sentence when the rules refuse it. Returns the same payload as GET.
    """
    acc = _require_approver()
    try:
        if body.levers is not None:
            carbon_target.set_from_levers(acc, body.mode, body.levers, body.ui_state, by=_by(body.updated_by))
        else:
            carbon_target.set_mode(body.mode, by=_by(body.updated_by))
    except carbon_target.TargetError as e:
        raise HTTPException(400, str(e))
    return carbon_target.payload(acc)


@app.delete("/api/carbon/target")
def delete_carbon_target():
    """Clear the carbon target (planner or admin). Returns the GET payload, target null."""
    acc = _require_approver()
    carbon_target.clear()
    return carbon_target.payload(acc)


# ------------------------------------------------------------------ the monthly bulletin (B4, 12 Oct 2026)
@app.get("/api/bulletin/month")
def bulletin_month(month: int = Query(..., ge=1, le=MONTH_COUNT)):
    """
    The monthly bulletin's figures as JSON (review §2.6; the HTML / PDF composition is another
    track). Staff only — any valid code. `rollup` is the public map bar's month roll-up
    reproduced on the server from the same per-line payload `/api/public/month-kpis` serves,
    whole scheme, no map filters (bulletin.rollup_payloads carries the bar's eleven rules);
    `conditions` is what the map's Conditions panel assembles, read from what is STORED:
    restriction hits overlapping the calendar month ("never checked" where no check is stored),
    stockpiles over at month end, the seasonal windows for the month, and typed caps exceeded
    (a "planning flag", never a block). A team code gets the scheme's figures (they are the
    public map's), every team's row included (D37, 12 Oct 2026).
    """
    acc = _require_access()
    return bulletin.month_page(month, acc)


def _bulletin_month_default():
    """The calendar month today, inside the programme's horizon."""
    import datetime as _dt
    mi = weeks.month_index_of(_dt.datetime.now(_dt.timezone.utc).date())
    return max(1, min(MONTH_COUNT, mi))


@app.get("/api/bulletin/month.pdf")
def bulletin_month_pdf(month: int = Query(..., ge=1, le=MONTH_COUNT), request: Request = None):
    """
    12 Oct 2026 (C4, review §2.6, mockup 9) — the monthly bulletin as an A4 PDF, two pages, from
    bulletin_doc.sheet(): the SAME view model the HTML page at /bulletin/ renders, which is
    bulletin.month_page() formatted, so the PDF, the page and the JSON cannot disagree. Staff only
    (D10): a valid code (the Dashboard's button sends it) or the staff cookie (the HTML page's
    Download link sends only that). The map is Mapbox's static image, or the schematic when it
    cannot be had; the tenant's demo notice is on every page. Stores nothing.
    """
    from fastapi.responses import Response       # not in every test stub; imported here
    if not _staff_request(request):
        raise HTTPException(401, "sign in — a valid access code is required")
    acc = access.current()
    misses = basemap.MISSES[0]

    def build():
        return export.build_bulletin_pdf(bulletin_doc.sheet(month, acc))
    try:
        # kept only when every map in it is Mapbox's picture: one drawn as the schematic stand-in is served, not kept
        data = _staff_bytes("bulletin/month.pdf", {"month": int(month), "staff": bool(acc), "concerns": concerns.stamp()}, build, acc,
                            keep=lambda: basemap.MISSES[0] == misses)
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    y, m = weeks._month_of(month)
    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="bulletin-{y}-{m:02d}.pdf"',
                             "Cache-Control": "no-store"})


@app.get("/api/bulletin/leaflet.pdf")
def bulletin_leaflet_pdf(month: int = Query(..., ge=1, le=MONTH_COUNT), request: Request = None):
    """
    13 Oct 2026 (D43) — the one-page LEAFLET (residents, the working group) as an A4 PDF, from the SAME view model as
    the newsletter and the page (bulletin_doc.sheet). Staff only, the bulletin's rule (D10).
    11 Nov 2026 (card A-F4): kept like the newsletter's PDF (45 s on every press on live): built once per month, role and
    day, until the next write; one whose map fell back to the schematic is served, never kept.
    """
    from fastapi.responses import Response       # not in every test stub; imported here
    if not _staff_request(request):
        raise HTTPException(401, "sign in — a valid access code is required")
    acc = access.current()
    misses = basemap.MISSES[0]

    def build():
        sheet = bulletin_doc.sheet(month, acc)
        return export.build_bulletin_leaflet_pdf(sheet)
    try:
        data = _staff_bytes("bulletin/leaflet.pdf", {"month": int(month), "staff": bool(acc), "concerns": concerns.stamp()}, build, acc,
                            keep=lambda: basemap.MISSES[0] == misses)
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    y, m = weeks._month_of(month)
    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="bulletin-one-page-{y}-{m:02d}.pdf"',   # 10 Nov 2026 (25b)
                             "Cache-Control": "no-store"})


@app.get("/bulletin/leaflet/")
def bulletin_leaflet_page(month: Optional[int] = Query(None, ge=1, le=MONTH_COUNT), request: Request = None):
    """13 Oct 2026 (D43) — the leaflet as an HTML page; staff-gated like /bulletin/ (gate.scope_for: "bulletin")."""
    from fastapi.responses import Response       # not in every test stub; imported here
    if not _staff_request(request):
        return Response(content=_BULLETIN_SIGNIN_PAGE, status_code=401, media_type="text/html; charset=utf-8")
    mi = month if month is not None else _bulletin_month_default()
    acc, misses = access.current(), basemap.MISSES[0]
    # 11 Nov 2026 (card A-F4): kept as the bulletin page is (below)
    data = _staff_bytes("bulletin/leaflet-page", {"month": int(mi), "staff": bool(acc), "concerns": concerns.stamp()},
                        lambda: bulletin_doc.leaflet_html(bulletin_doc.sheet(mi, acc)).encode("utf-8"), acc,
                        keep=lambda: basemap.MISSES[0] == misses)
    return Response(content=data.decode("utf-8"), media_type="text/html; charset=utf-8", headers={"Cache-Control": "no-store"})


@app.get("/bulletin/")
def bulletin_page(month: Optional[int] = Query(None, ge=1, le=MONTH_COUNT), request: Request = None):
    """
    12 Oct 2026 (C4) — the monthly bulletin as an HTML page (GOV.UK: HTML first, the PDF
    alongside), from the same view model as the PDF; one column on a phone, a print stylesheet.
    Staff-gated like /help/: gate.scope_for() calls /bulletin "bulletin" and the middleware refuses
    anything but a valid code or the STAFF cookie (the map password does not open it). The body
    checks again, so the harnesses that stub the middleware see the same rule. No month: this
    calendar month, inside the programme.
    """
    from fastapi.responses import Response       # not in every test stub; imported here
    if not _staff_request(request):
        return Response(content=_BULLETIN_SIGNIN_PAGE, status_code=401, media_type="text/html; charset=utf-8")
    mi = month if month is not None else _bulletin_month_default()
    acc, misses = access.current(), basemap.MISSES[0]
    # 11 Nov 2026 (card A-F4): the concerns' stamp is in the key of all four kept bulletin reads (concerns are a
    # NO_DATA_TABLES table, so a concern alone never moves the data version; the stamp does).
    # 11 Nov 2026 (card A-F4): the page was built afresh on every open (16-21 s on live, 11 Nov). It is kept like the PDF:
    # one build per month, role and day, served again until the next write to the plan (read_cache: never stale), and
    # one whose map fell back to the schematic is served, never kept. Kept as bytes, so the store's byte cap counts it.
    data = _staff_bytes("bulletin/page", {"month": int(mi), "staff": bool(acc), "concerns": concerns.stamp()},
                        lambda: bulletin_doc.html(bulletin_doc.sheet(mi, acc)).encode("utf-8"), acc,
                        keep=lambda: basemap.MISSES[0] == misses)
    return Response(content=data.decode("utf-8"), media_type="text/html; charset=utf-8", headers={"Cache-Control": "no-store"})


# ------------------------------------------------------------------ public feed (map)
def _heavy_busy():
    return HTTPException(503, "The map's figures are busy; try again in a minute.", headers={"Retry-After": "30"})


def _heavy(name):
    """21 Oct 2026 (live OOM kills): one of heavy_reads.SLOTS slots for a heavy public read, one memory line in the log.
    The heavy reads: month-kpis, month-kpis/months, map-data, route-alternatives, forecast-matrix, areas/months."""
    return heavy_reads.slot(name, busy=_heavy_busy)


# 12 Nov 2026 (card A-F7 (a), BUILD.md rule 13): the public map's cold open made ~430 database connections, ~315 of them in
# three reads every visitor rebuilt (map-data 48, forecast-matrix 126, month-kpis/months 141). On live, with the Postgres
# pool empty, each connection is a fresh one (PR #263), so a cold open took 15-19 s. The three are the same for every
# viewer until a write, so each is kept through read_cache.cached() (never stale: keyed by the data version), built inside
# its heavy slot as before, and served as bytes after the first. Only the shapes the map asks for are kept (the whole
# horizon, no profile), so odd query strings cannot crowd the store; any other shape is built as before.
PUBLIC_MAP_CACHE = "public/map-data"
PUBLIC_MATRIX_CACHE = "public/forecast-matrix|"          # + unit and sections
PUBLIC_MONTHS_CACHE = "public/month-kpis-months|"        # + unit


def _public_kept(name, build):
    """The read's JSON, built by build() inside its heavy slot, kept until the next write; the same bytes FastAPI sends."""
    body = read_cache.cached(name, (MONTH_COUNT,), lambda: _json_body(build()))
    return Response(content=body, media_type="application/json")


def _json_body(value):
    """The bytes FastAPI would send for value: plain JSON as is (the three reads are), anything else through its encoder."""
    try:
        return read_cache.json_bytes(value)
    except TypeError:
        from fastapi.encoders import jsonable_encoder
        return read_cache.json_bytes(jsonable_encoder(value))


def _working_days(factors):
    """
    Working days in a planning month, from factors.json.

    ⭐ 2026-09-15 — ONE reader for this figure. It was read inline in
    `public_month_kpis` and nowhere else; the map's route label now needs it too, and
    lesson 25 ("one config value, one reader") is in the notes precisely because a
    second inline read of MAPBOX_TOKEN hid a missing Render variable for a month.
    Every public endpoint that divides by a day count divides by THIS.
    """
    plan = (factors or {}).get("planning", {}) or {}
    try:
        wd = float(plan.get("working_days_per_month") or 22)
    except (TypeError, ValueError):
        wd = 22.0
    # a zero or negative in a hand-edited factors.json must not produce a division by
    # zero on a public endpoint
    return wd if wd > 0 else 22.0


@app.get("/api/public/route-forecasts")
def public_route_forecasts(
    from_: int = Query(1, alias="from", ge=1, le=MONTH_COUNT),
    to: int = Query(MONTH_COUNT, ge=1, le=MONTH_COUNT),
    unit: str = Query("vehicles"),
):
    """
    Approved forecasts only, aggregated per route over [from, to], returned in
    the requested unit. This is what the map paints. Shape:
        { "hr-ew-...": {"avg": .., "per_day": .., "peak": .., "total": ..,
                        "unit": .., "working_days": ..}, ... }

    ⭐ 2026-09-15 — `per_day` is new and it is what the route label on the map now
    prints. `avg` is a MONTHLY average over the window; the label read as a rate and
    was one, just the wrong one — "2221 Two-way" on a route doing about a hundred
    movements a day. Divided here rather than in the map so the divisor has ONE reader
    (lesson 25, and the same reason the Dashboard's client arithmetic was retired):
    `working_days_per_month` from factors.json, the same figure `/api/public/month-kpis`
    already hands the KPI cards.
    """
    if unit not in conversions.UNITS:
        raise HTTPException(400, f"unit must be one of {conversions.UNITS}")
    lo, hi = min(from_, to), max(from_, to)
    rows = db.query(
        "SELECT * FROM forecasts WHERE tenant_id = ? AND status = 'Approved' "
        "AND month_index BETWEEN ? AND ?",
        (db.current_tenant(), lo, hi),
    )
    factors = conversions.load_factors()
    agg = {}
    for r in rows:
        v = conversions.convert_row(r, unit, factors)
        a = agg.setdefault(r["route_id"], {"total": 0.0, "peak": 0.0, "months": 0})
        a["total"] += v
        a["peak"] = max(a["peak"], v)
        a["months"] += 1

    wd = _working_days(factors)
    out = {}
    for rid, a in agg.items():
        months = a["months"] or 1
        out[rid] = {
            "avg": conversions.round_for_unit(a["total"] / months, unit),
            # the rate a reader of the map label is actually after: one month's worth
            # spread over that month's working days
            "per_day": conversions.round_for_unit(a["total"] / months / wd, unit),
            "peak": conversions.round_for_unit(a["peak"], unit),
            "peak_per_day": conversions.round_for_unit(a["peak"] / wd, unit),
            "total": conversions.round_for_unit(a["total"], unit),
            "unit": unit,
            "working_days": wd,
        }
    return out


@app.get("/api/public/month-kpis")
def public_month_kpis(month: int = Query(..., ge=1, le=MONTH_COUNT),
                      unit: str = Query("vehicles")):
    """
    2026-09-02 (§9). One month of APPROVED forecast, per LINE, with every figure the
    map's KPI cards need already converted — so the map aggregates after its own
    filters and never guesses a payload.

    Per line: the typed quantity in the map unit, in tonnes, and in vehicle-loads.
    Vehicle-loads = tonnes ÷ that line's payload; a vehicle_type factors.json does not
    know falls back to the first PLANNING vehicle (in the seed, Rigid 8-wheeler (32t),
    20 t, since 11 Oct 2026) and says so in `payload_fallback`, rather than to the
    anonymous _default. The pair comes from derived.payload_for(), the Look-ahead's own
    rule, so the two cannot drift.

    ⭐ 2026-09-03, the human's correction: vehicles and movements are DIFFERENT
    numbers. A MOVEMENT (trip) is one load carried one way. How many movements one
    VEHICLE can make in a day is a property of the ROUTE — the baked HERE cycle time
    for that vehicle profile, `route_analysis()`'s `trips_per_day` — so the vehicles
    needed are movements/day ÷ that figure, rounded UP. That figure rides along here as
    `trips_per_vehicle_day`; it is None where the route is not baked for that vehicle,
    and the map must show "not baked" rather than a fleet size.

    Approved only. Never actuals — those stay off the public map.
    """
    if unit not in conversions.UNITS:
        raise HTTPException(400, f"unit must be one of {conversions.UNITS}")
    with _heavy("month-kpis"):
        return _month_kpis_payloads([int(month)], unit)[int(month)]


@app.get("/api/public/month-kpis/months")
def public_month_kpis_months(unit: str = Query("vehicles")):
    """
    21 Oct 2026 (live OOM-killed twice, notes live-502-1021.md). EVERY month's /api/public/month-kpis answer in one read:
    {"unit": unit, "months": {"1": <the month-kpis answer for month 1>, ..., "60": ...}}, each entry exactly what the
    month read answers (test_month_kpis_bulk.py holds every month equal). The map read the months one by one, sixty
    reads on every page load, each re-reading the cost lines for months 1..M for its carbon to date; this reads the
    forecasts once, the cost lines once and each route's figures once. The map falls back to the month read when this
    one fails. Approved only, never actuals; behind the map gate like the rest of /api/public/.
    """
    if unit not in conversions.UNITS:
        raise HTTPException(400, f"unit must be one of {conversions.UNITS}")

    def build():
        with _heavy("month-kpis/months"):
            pages = _month_kpis_payloads(range(1, MONTH_COUNT + 1), unit)
            return {"unit": unit, "months": {str(m): pages[m] for m in sorted(pages)}}
    return _public_kept(PUBLIC_MONTHS_CACHE + unit, build)          # 12 Nov 2026 (A-F7): kept until the next write


def _month_kpis_payloads(months, unit):
    """
    {month: the /api/public/month-kpis answer} for each month asked (21 Oct 2026: the month read's body, moved here so
    one month and every month are the same code). Per request, not per month: one forecast query, one costlines read
    for months 1..the last month asked (each month's carbon to date is summed from it exactly as the month read summed
    its own 1..M read), and one route_analysis() per (route, vehicle) with a request-level `pre` (routes, locations,
    gates and each route's geometry rows read once, as the Look-ahead has done since 13 Oct).
    """
    months = sorted({int(m) for m in months})
    factors = conversions.load_factors()
    wd = _working_days(factors)          # 15 Sep: shared with the two forecast feeds
    vs = factors.get("vehicles", {}) or {}
    # 11 Oct 2026: one rule for the fallback — the Look-ahead's (it was a copy of it here,
    # with its own literal 18 t, the payload of a vehicle the seed no longer carries)
    fb_payload, fb_name = derived.payload_for(None, factors)
    # 21 Oct 2026: `id` breaks a tie on (route, discipline, section) so one month and every month list a month's
    # lines in the same order (the demo has no tie; the order of a tie was the database's choice before)
    if len(months) == 1:
        rows = db.query(
            "SELECT * FROM forecasts WHERE tenant_id = ? AND status = 'Approved' "
            "AND month_index = ? ORDER BY route_id, discipline, section_id, id",
            (db.current_tenant(), months[0]))
    else:
        rows = db.query(
            "SELECT * FROM forecasts WHERE tenant_id = ? AND status = 'Approved' "
            "AND month_index BETWEEN ? AND ? ORDER BY month_index, route_id, discipline, section_id, id",
            (db.current_tenant(), months[0], months[-1]))
    rows_by_month = {}
    for r in rows:
        rows_by_month.setdefault(int(r["month_index"]), []).append(r)
    # one route_analysis() per (route, vehicle) rather than per line, and per request rather than per month
    _tpv_cache = {}
    _pre = {}

    _rc_rows = route_choice._rows_by_route()     # 28 Oct 2026 (task 0c): read once for every month
    _cyc_cache = {"__route_analysis_pre__": _pre}

    def trips_per_vehicle_day(route_id, vehicle, month=None):
        # 28 Oct 2026 (task 0c): a route a dated zone diverts in this month takes its figure from derived.cycle_for (the
        # fewest trips of the options used that month); every other route keeps the one alt-0 figure as before
        if month is not None and route_id in _rc_rows:
            row = derived.cycle_for(route_id, vehicle, _cyc_cache, month_index=month)
            return max(1, int(row.get("trips_per_day") or 0)) if row else None
        key = (route_id, vehicle)
        if key not in _tpv_cache:
            tpv = None
            try:
                res = network.route_analysis(route_id, profiles=[vehicle] if vehicle else None, pre=_pre)
                for row in res.get("rows", []):
                    if row.get("alt_index") == 0 and (not vehicle or row.get("profile") == vehicle):
                        # 17 Oct 2026 (drivers' hours): a routed line where not one round trip fits a driver's day counts
                        # one lorry a trip (the floor every reader uses), never "not routed"
                        tpv = max(1, int(row.get("trips_per_day") or 0))
                        break
            except Exception:
                tpv = None
            _tpv_cache[key] = tpv
        return _tpv_cache[key]

    # 6 Oct 2026 (map redesign) — CO2e, the same figure the costlines read gives the
    # Dashboard: km x the vehicle's kg CO2e/km from factors.json, per line, for the month.
    # `co2_t` rides on each line (None where the route is not baked for that vehicle: no
    # km, no carbon, and the map says "excludes N unbaked" rather than counting zero).
    # `co2_to_date` is the same per-line figure summed over months 1..month, keyed the way
    # the map filters (route, discipline, section), so "CO2e to date" follows the sidebar
    # filters exactly as the month figures do. Approved only; never actuals.
    # 12 Oct 2026 (B2): the read is _approved_co2(); when it fails the response SAYS so in
    # `co2_error` and every co2_t is None — until today the except blanked every carbon
    # figure silently (a null factor saved on Config was one trigger) and the map showed
    # the month with no carbon and no reason.
    # 21 Oct 2026: ONE read for months 1..the last month asked; each month's to-date sum walks that table's entries
    # for months 1..month in the table's own order, which is the order the month's own 1..month read gave them, so
    # every float is summed in the same order and the answer is byte for byte the month read's
    table, co2_error = _approved_co2(factors, 1, months[-1])
    items = list(table.items())
    out_by_month = {}
    for month in months:
        lines = []
        for r in rows_by_month.get(month, []):
            line = _month_kpi_line(r, unit, factors, vs, fb_payload, fb_name)
            # movements one vehicle can make per day on THIS route, or None if unbaked
            line["trips_per_vehicle_day"] = trips_per_vehicle_day(r["route_id"], r.get("vehicle_type"), month)
            lines.append(line)
        co2_by_key, to_date, unbaked_to_date = {}, {}, 0
        for (rid, disc, sec, mi), co2 in items:
            if mi > month:
                continue
            if mi == month:
                co2_by_key[(rid, disc, sec)] = co2
            if co2 is None:
                unbaked_to_date += 1
                continue
            to_date[(rid, disc, sec)] = to_date.get((rid, disc, sec), 0.0) + float(co2)
        for l in lines:
            l["co2_t"] = co2_by_key.get((l["route_id"], l["discipline"], l["section_id"]))
        co2_to_date = [{"route_id": k[0], "discipline": k[1], "section_id": k[2], "co2_t": round(v, 3)}
                       for k, v in sorted(to_date.items())]
        out = {"month": int(month), "unit": unit, "working_days": wd,
               "payload_fallback_vehicle": fb_name,
               "payload_fallback_name": conversions.vehicle_label(factors, fb_name) if fb_name else None,
               "lines": lines,
               "co2_to_date": co2_to_date, "co2_to_date_unbaked_lines": unbaked_to_date}
        if co2_error:
            out["co2_error"] = co2_error
        out_by_month[month] = out
    # 23 Oct 2026 (the user): the public abnormal loads moving in each month — ids, each once — for the bar's "Abnormal
    # loads this month" and the map's month filter. Appended LAST so the older keys keep their order (the bulk harness
    # holds the month read byte for byte against its reference without this key).
    _abn = abnormal.public_ids_by_month(list(out_by_month))
    for month, out in out_by_month.items():
        out["abnormal_loads"] = _abn.get(int(month), [])
    return out_by_month


def _month_kpi_line(r, unit, factors, vs, fb_payload, fb_name):
    """One APPROVED forecast row as /api/public/month-kpis carries it, less `trips_per_vehicle_day` (which needs a
    route_analysis per route and vehicle) and `co2_t` (the month's carbon table). 19 Oct 2026: shared by the month read
    and approved_lines_by_month(), so the council read for every month counts loads by the same rule."""
    v = r.get("vehicle_type")
    known = bool(v and vs.get(v) and (vs.get(v) or {}).get("payload_t"))
    payload = float(vs[v]["payload_t"]) if known else fb_payload
    t = conversions.to_tonnes(r["quantity"], r["unit"], r.get("material_type"), v, factors)
    return {
        "route_id": r["route_id"], "discipline": r.get("discipline") or "",
        "section_id": r.get("section_id") or "", "ipt": r.get("ipt"),
        "material_type": r.get("material_type") or "",
        # 14 Oct 2026: vehicle_name is what the map prints; vehicle_type stays the stored key
        "vehicle_type": v, "vehicle_name": conversions.vehicle_label(factors, v), "unit": r["unit"],
        "qty_unit": conversions.round_for_unit(conversions.convert_row(r, unit, factors), unit),
        "qty_t": round(t, 3),
        "vehicle_loads": round(t / payload, 3) if payload else 0.0,
        "payload_t": payload, "payload_fallback": (None if known else fb_name),
    }


def approved_lines_by_month():
    """
    19 Oct 2026 (the user: "the council heat map doesn't seem to work" — each month's council read took 4-7 s on
    Render, so the councils never coloured while Play ran). Every month's approved lines in ONE pass: one forecast
    query and one carbon table for the whole horizon, where /api/public/month-kpis makes one of each per month plus a
    route_analysis per route and vehicle for `trips_per_vehicle_day`, which the council figures do not read.
    Returns ({month_index: [line, ...]}, co2_error); each line as _month_kpi_line() builds it with `co2_t` from the
    same costlines read (_approved_co2), so the council figures equal the month read's (test_areas.py holds them equal).
    """
    factors = conversions.load_factors()
    vs = factors.get("vehicles", {}) or {}
    fb_payload, fb_name = derived.payload_for(None, factors)
    rows = db.query(
        "SELECT * FROM forecasts WHERE tenant_id = ? AND status = 'Approved' "
        "ORDER BY month_index, route_id, discipline, section_id",
        (db.current_tenant(),))
    table, co2_error = _approved_co2(factors, 1, MONTH_COUNT)
    out = {}
    for r in rows:
        mi = int(r["month_index"])
        line = _month_kpi_line(r, "vehicles", factors, vs, fb_payload, fb_name)
        line["co2_t"] = table.get((line["route_id"], line["discipline"], line["section_id"], mi))
        out.setdefault(mi, []).append(line)
    return out, co2_error


def _approved_co2(factors, from_month, to_month):
    """
    12 Oct 2026 (B2). The public map's carbon, per APPROVED line-month, from the ONE costlines
    read the Dashboard uses (km × the vehicle's kg CO2e/km ÷ 1000, both legs): a table
    {(route_id, discipline, section_id, month_index): co2_t}, co2_t None where the route is
    not baked for the line's vehicle (no km, no carbon — never a zero dressed as a figure).

    Returns (table, error). NEVER raises: on any failure the table is empty and `error` is
    a fixed sentence naming the exception's class, so the two feeds that read it
    (/api/public/month-kpis and /api/public/forecast-matrix) can set every co2_t to None
    AND carry `co2_error`, instead of a month that silently shows no carbon. `error` is
    None on the happy path and the feeds then carry no `co2_error` key at all.

    12 Oct 2026 (the review and fix pass): the exception's MESSAGE is logged here and never
    put in the feed. Both feeds sit under /api/public/, which anyone with the shared map
    password reads, and a database error's text can carry SQL fragments (a KeyError names
    internal keys).
    """
    try:
        table = {}
        for cl in costlines.lines(acc={"role": "planner"}, from_month=int(from_month),
                                  to_month=int(to_month), status="Approved", factors=factors)["lines"]:
            table[(cl["route_id"], cl["discipline"] or "", cl["section_id"] or "",
                   int(cl["month_index"]))] = cl["co2_t"]
        return table, None
    except Exception as e:                       # noqa: BLE001 — the feed must answer
        print(f"⚠️  carbon read failed (months {from_month}-{to_month}): "
              f"{e.__class__.__name__}: {str(e).strip()[:500]}")
        return {}, CO2_ERROR_SENTENCE.format(cls=e.__class__.__name__)[:200]


#: what a person reads when the carbon read fails — never the exception's own text
CO2_ERROR_SENTENCE = "The carbon figures could not be read ({cls})."


STOCK_TIMELINE_CACHE = "stockpile-timeline"


def _stock_timeline_build():
    """Every pile with a capacity, its END-of-month balance for every month, worked out once."""
    out = []
    bal = stockpiles.balances(1, MONTH_COUNT)
    cm = bal["current_week"]["month_index"]
    for sp in bal["stockpiles"]:
        if sp["capacity_qty"] is None:
            continue
        months = {}
        for w in sp["weeks"]:
            months[w["month_index"]] = w      # the last week of each month wins
        out.append({
            "location_id": sp["location_id"], "name": sp["name"],
            "capacity_qty": sp["capacity_qty"], "unit": sp["capacity_unit"],
            "forecast": sp.get("forecast", False),
            "months": {str(m): {"balance_end": w["balance_end"], "over": w["over"],
                                "remaining": w["remaining"],
                                # 27 Oct 2026: a month before this one is recorded (or the plan where
                                # nothing was), this month and later are the forecast
                                "basis": ("forecast" if m >= cm and sp.get("forecast") else
                                          ("recorded" if w.get("basis", "recorded") == "recorded" else "part"))}
                       for m, w in months.items()},
        })
    return {"current_month": cm, "stockpiles": out}


@app.get("/api/public/stockpile-timeline")
def public_stockpile_timeline(from_: int = Query(1, alias="from", ge=1, le=MONTH_COUNT),
                              to: int = Query(MONTH_COUNT, ge=1, le=MONTH_COUNT),
                              request: Request = None):
    """
    2026-09-02 (§8). Per location, per month: the stockpile's balance at the END of that month,
    from the same balance read model the Look-ahead uses. Only stockpiles with a recorded capacity
    appear. No week detail — the public map stays monthly.

    27 Oct 2026 (stockpile forecast, D9 a + i): future months are the FORECAST (`basis`). A pile
    over capacity is a site matter (the 14 Oct bulletin call), so only a STAFF caller reads `over`
    and a balance above the capacity; anyone else reads the balance capped at the capacity and
    `full` instead. Worked out once per data version (read_cache).
    """
    import datetime as _dt
    lo, hi = min(from_, to), max(from_, to)
    built = read_cache.cached(STOCK_TIMELINE_CACHE, (MONTH_COUNT, _dt.date.today().isoformat()),
                              _stock_timeline_build)
    staff = _staff_request(request)
    out = []
    for sp in built["stockpiles"]:
        cap = sp["capacity_qty"]
        months = {}
        for m, w in sp["months"].items():
            if not lo <= int(m) <= hi:
                continue
            if staff:
                months[m] = dict(w)
            else:
                months[m] = {"balance_end": min(w["balance_end"], cap), "over": False,
                             "full": bool(w["balance_end"] >= cap),
                             "remaining": max(0.0, w["remaining"]) if w["remaining"] is not None else None,
                             "basis": w["basis"]}
        out.append(dict(sp, months=months))
    return {"from": lo, "to": hi, "current_month": built["current_month"], "staff": staff,
            "stockpiles": out}


@app.get("/api/public/forecast-matrix")
def public_forecast_matrix(
    from_: int = Query(1, alias="from", ge=1, le=MONTH_COUNT),
    to: int = Query(MONTH_COUNT, ge=1, le=MONTH_COUNT),
    unit: str = Query("vehicles"),
    sections: int = Query(0),
):
    """
    Approved forecasts as a month-by-month grid (for the map's detail table).
    Returns a list, one entry per route, each with a {month_index: quantity} map
    in the requested unit, plus the route's material and vehicle.

    21 Oct 2026: a heavy read (_heavy, one of heavy_reads.SLOTS at once); the body is _forecast_matrix().
    """
    if unit not in conversions.UNITS:
        raise HTTPException(400, f"unit must be one of {conversions.UNITS}")

    def build():
        with _heavy("forecast-matrix"):
            return _forecast_matrix(from_, to, unit, sections)
    # 12 Nov 2026 (A-F7): the whole horizon (the map's timeline and its detail table) is kept until the next write
    if min(from_, to) == 1 and max(from_, to) == MONTH_COUNT:
        return _public_kept(f"{PUBLIC_MATRIX_CACHE}{unit}|{1 if sections else 0}", build)
    return build()


def _forecast_matrix(from_, to, unit, sections):
    """The body of /api/public/forecast-matrix (21 Oct 2026: moved here unchanged, so the endpoint can hold a slot)."""
    lo, hi = min(from_, to), max(from_, to)
    rows = db.query(
        "SELECT * FROM forecasts WHERE tenant_id = ? AND status = 'Approved' "
        "AND month_index BETWEEN ? AND ? ORDER BY route_id, month_index",
        (db.current_tenant(), lo, hi),
    )
    factors = conversions.load_factors()
    by_line = {}
    for r in rows:
        # one entry per LINE — a route carrying two disciplines is two rows in the
        # detail table, not one row with both disciplines' tonnage silently added up
        key = (r["route_id"], r.get("discipline") or "", r.get("section_id") or "")
        g = by_line.setdefault(key, {
            "route_id": r["route_id"],
            "discipline": r.get("discipline") or "",
            "section_id": r.get("section_id") or "",
            "material_type": r["material_type"],
            "material_description": r.get("material_description"),
            "vehicle_type": r["vehicle_type"],
            "vehicle_name": conversions.vehicle_label(factors, r["vehicle_type"]),   # 14 Oct 2026: what the map prints
            "monthly": {}, "total": 0.0,
        })
        v = conversions.convert_row(r, unit, factors)
        g["monthly"][str(r["month_index"])] = conversions.round_for_unit(v, unit)
        g["total"] += v
    out = list(by_line.values())
    for g in out:
        g["total"] = conversions.round_for_unit(g["total"], unit)
    out.sort(key=lambda x: x["total"], reverse=True)
    # 12 Oct 2026 (B2): carbon per line per month rides along — `co2_t` is a {month_index:
    # t CO2e} map keyed exactly as `monthly`, None where the route is not baked for the
    # line's vehicle — from the SAME costlines figure month-kpis and the Dashboard carry, so
    # the map's timeline has one call for a carbon paint and its KPI prefetch, and the route
    # drawer reads the server's figure instead of working out its own. Every other key is
    # unchanged. When the read fails, every co2_t is None and `co2_error` says why.
    table, co2_error = _approved_co2(factors, lo, hi)
    for g in out:
        g["co2_t"] = {m: table.get((g["route_id"], g["discipline"], g["section_id"], int(m)))
                      for m in g["monthly"]}
    # ⭐ 2026-09-15 — `working_days` rides along so the timeline can print a DAILY rate on
    # the route label instead of the month's total. One divisor, one source: factors.json.
    # 12 Oct 2026 (the review and fix pass): the Carbon page's planning-estimate stamp rides
    # along, so the route drawer prints it under its CO2e card from the server's own words
    res = {"unit": unit, "from": lo, "to": hi, "working_days": _working_days(factors),
           "routes": out, "carbon_stamp": carbon.SUMMARY_STAMP}
    if co2_error:
        res["co2_error"] = co2_error
    # 10 Nov 2026 (claude/map-first-view, Idea 3): the UK date the forecast last changed, from the audit trail
    # (plan_stamp); None when the trail has no such write. The map prints "Approved plan · updated 31 Oct".
    res["plan_updated"] = plan_stamp.last_change()
    # 12 Oct 2026 (Track C review): sections=1 (the timeline asks) adds the programme's largest
    # SECTION-month of CO2e over the window, so the carbon ramp on the shared sections has stops
    # from what a section carries, not from a whole route's month. None when there is no figure.
    if sections:
        route_month = {}
        if not co2_error:
            for g in out:
                for m, c in (g.get("co2_t") or {}).items():
                    if c is not None:
                        rm = route_month.setdefault(g["route_id"], {})
                        rm[int(m)] = rm.get(int(m), 0.0) + float(c)
        try:
            res["section_co2_max"] = (None if co2_error else road_sections.section_co2_max(route_month))
        except Exception as e:                   # noqa: BLE001 — the matrix must answer
            print(f"⚠️  section carbon maximum not worked out: {e.__class__.__name__}: {str(e)[:300]}")
            res["section_co2_max"] = None
    return res


# ------------------------------------------------------------------ routing network (Phase 0)
@app.get("/api/routes/status")
def routes_status():
    return _staff_json("routes/status", {}, network.routes_status)


@app.get("/api/routes/summary")
def routes_summary():
    return _staff_json("routes/summary", {}, network.summary)


@app.get("/api/routes/community-counts")
def routes_community_counts():
    """
    30 Oct 2026 (task 4b): the community considerations near each route's drawn line, by kind — the Routes page's "Near the
    route" column. Counts only, from the stored layer (nothing is fetched); `fetched_at` is null until it has been, and a
    route with no drawn line is absent. A team code reads its own team's routes. Kept until the next write.
    """
    acc = access.current() or {}
    return _staff_json("routes/community-counts", {}, lambda: _community_counts_build(acc.get("ipt")))


def _community_counts_build(team):
    import route_community
    with _heavy("routes/community-counts"):
        return route_community.counts(team=team)


@app.get("/api/routes/diversions")
def routes_diversions(route_id: Optional[str] = None):
    """
    28 Oct 2026 (task 0c): the dated zones' diversions (route_choice), grouped per route, zone and dates, with the
    zone's name and each leg's option and change in length — the Routes page's Diversions list and its chip — and
    what "Find a way round" would cost now.
    """
    return _staff_json("routes/diversions", {"route_id": route_id},
                       lambda: {"periods": route_choice.periods(route_id),
                                "way_round": network.way_round_calls(route_id),
                                # 5 Nov 2026 (task 0d-2): the busy-hours uses, for the Routes row's chip
                                "busy": route_choice.busy_uses(route_id)})


@app.post("/api/admin/route-diversions/keep-main")
def route_keep_main(body: dict, token: Optional[str] = None):
    """28 Oct 2026 (task 0c): "Keep the main route" for one route through one dated zone ({route_id, zone_id,
    keep: true}), or its undo (keep: false). The route then goes through the zone in its dates and the Look-ahead
    flags those weeks (NO_WAY_ROUND)."""
    _check_admin(token)
    rid, zid = str(body.get("route_id") or "").strip(), str(body.get("zone_id") or "").strip()
    if not rid or not zid:
        raise HTTPException(400, "Name the route and the zone.")
    if not zones.get_zone(zid):
        raise HTTPException(404, "That zone is not here.")
    keep = bool(body.get("keep", True))
    summ = route_choice.keep_main(rid, zid, keep=keep, who=_by())
    return {"route_id": rid, "zone_id": zid, "keep": keep,
            "periods": route_choice.periods(rid), "by_zone": (summ or {}).get("by_zone", {})}


@app.get("/api/admin/route-diversions/preview")
def route_diversions_preview(token: Optional[str] = None):
    """11 Nov 2026 (CLOCS card B-F3): which dated zones' diversions the picking rule (no lorry limit below the lorry
    first, then the quickest) would change now, each with its distance, time and limits against the main line. Reads
    only; POST …/refresh applies it. Geometry only, never a HERE call."""
    _check_admin(token)
    return route_choice.preview()


@app.post("/api/admin/route-diversions/refresh")
def route_diversions_refresh(token: Optional[str] = None):
    """11 Nov 2026 (CLOCS card B-F3): apply the picking rule to every dated zone's diversions now (the same rewrite a
    zone save, a route's routing and Route all already do). Geometry only, never a HERE call."""
    _check_admin(token)
    summ = route_choice.refresh_zones() or {}
    return {"rows": summ.get("rows", 0), "by_zone": summ.get("by_zone", {})}


@app.post("/api/admin/route-diversions/way-round")
def route_way_round(route_id: Optional[str] = None, limit: int = Query(30, ge=1, le=60),
                    token: Optional[str] = None):
    """
    28 Oct 2026 (task 0c, "Find a way round"): one HERE call a leg (+1 per haul road on it) for the legs whose main
    line crosses a dated zone in force with no stored option that misses it. Call until `remaining` is 0, like
    Route all; stops starting legs after network.BAKE_BUDGET_S. Spends HERE calls, so admin only.
    """
    _check_admin(token)
    return network.bake_way_rounds(route_id=route_id, limit=limit, budget_s=network.BAKE_BUDGET_S)


@app.get("/api/routes/{route_id}/route-sheet.pdf")
def route_sheet_pdf(route_id: str, vehicle: Optional[str] = None, request: Request = None):
    """
    16 Oct 2026 (CLOCS v5 C3, §5.5a.v, §5.6c/d/f/g): the ROUTE SHEET for drivers, one A4 portrait page for one route:
    the whole route (loaded and empty legs), the last mile, the gates in and out with their hours and the scheme's
    no-delivery windows, the stored lorry-limits check for the vehicle, and the typed words (why this route, the
    permitted diversions, the site rules). STAFF ONLY, like the route map export: a valid code, a login or the staff
    cookie; the map password's cookie gets 401. A team code reads its own team's routes only (404 for another's).
    `vehicle` = which baked vehicle's road route to draw (the default lorry, else the first baked, without one).
    """
    from fastapi.responses import Response       # not in every test stub; imported here
    if not _staff_request(request):
        raise HTTPException(401, "sign in — the route sheet is for staff")
    try:
        S = route_sheet.sheet(route_id, vehicle=vehicle, acc=access.current())
    except route_sheet.SheetError as e:
        raise HTTPException(404, str(e))
    try:
        data = export.build_route_sheet_pdf(S)
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{route_sheet.file_name(S)}"',
                             "Cache-Control": "no-store"})


def _export_style(style):
    """8e: the `style` a map export asks for — a key of basemap.STYLES, blank = the tenant's setting; anything else is a 422."""
    if style is None or str(style).strip() == "":
        return None
    k = basemap.clean_style(style)
    if not k:
        raise HTTPException(422, "style must be light, streets, outdoors or aerial")
    return k


def _forecast_plan_csv(unit):
    """The approved plan by route and month as CSV bytes (forecast_plan.table / csv_text), from every APPROVED line as
    /api/public/month-kpis carries it (_month_kpi_line: tonnes, and loads on the line's own payload), so the file's
    figures are the public map's own. One forecast read, the routes' names, no carbon table."""
    factors = conversions.load_factors()
    vs = factors.get("vehicles", {}) or {}
    fb_payload, fb_name = derived.payload_for(None, factors)
    rows = db.query(
        "SELECT * FROM forecasts WHERE tenant_id = ? AND status = 'Approved' "
        "ORDER BY month_index, route_id, discipline, section_id",
        (db.current_tenant(),))
    by_month = {}
    for r in rows:
        by_month.setdefault(int(r["month_index"]), []).append(
            _month_kpi_line(r, "vehicles", factors, vs, fb_payload, fb_name))
    names = {r["route_id"]: {"origin": r.get("origin"), "dest": r.get("dest")} for r in network.meta_routes()}
    tab = forecast_plan.table(by_month, MONTH_COUNT, _working_days(factors), counting.per_visit(factors), names)
    return forecast_plan.csv_text(tab, unit, START_YEAR).encode("utf-8")


@app.get("/api/routes/forecast-plan.csv")
def routes_forecast_plan_csv(unit: str = Query("count"), request: Request = None):
    """
    12 Nov 2026 (the public map's "All routes"; John's call 7: Copy for everyone, Download for staff only at first).
    The approved plan as one CSV: a row a route, a column a month, in lorry movements (or visits) a day
    (`unit=count`, the organisation's setting) or tonnes (`unit=t`), with a row of totals.

    STAFF ONLY: a valid code or the staff cookie, as the route map export; the map password's visitor is refused here
    whatever the page shows (the button is hidden for them too). The whole scheme for any staff caller: the public map
    shows every route to anyone it lets in. Kept until the next write (_staff_bytes). Stores nothing.
    """
    from fastapi.responses import Response       # not in every test stub; imported here
    if not _staff_request(request):
        raise HTTPException(401, "sign in — the plan as a file is for staff")
    if unit not in forecast_plan.UNITS:
        raise HTTPException(400, f"unit must be one of {forecast_plan.UNITS}")
    data = _staff_bytes("routes/forecast-plan", {"unit": unit}, lambda: _forecast_plan_csv(unit), acc={})
    name = forecast_plan.file_name(unit, counting.per_visit(conversions.load_factors()))
    return Response(content=data, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})


def _route_map_plan(request, month, origin, dest, discipline, team, routes, plan, scale, at, community=1, collisions=0):
    """
    14 Oct 2026 (backlog item 2; the evening rework, the user: "just the map … add certain scales as in the CLP
    template") — the route map export's one read: the map as it is filtered, as one of the CLOCS outline CLP template's
    three plans (route_map_export.PLANS: regional, local, site) at a stated scale. STAFF ONLY (the user, 14 Oct): a
    valid code or the staff cookie (the map's iframe in the app sends the cookie); the map password's cookie gets 401.
    The filters are the public map's Route filtering (origin, dest, discipline, team: the slot id or the team's name)
    and `routes` (comma-separated ids, the Routes page's list). `plan` = regional | local | site; `scale` = the N of 1:N
    (one the plan offers; regional is fitted to the routes without one); `at` = the place a local or site plan is
    centred on (by name; the busiest route's site end without one). A team code gets its own team's routes whatever it
    asks for. Approved lines only (D11). Stores nothing. 8 Nov 2026 (v2.1 item 2.1-2): no `month` = "Approved routes,
    no month" (route_map_export.sheet_no_month: every approved route, the legs as the map draws them, no figures).
    """
    if not _staff_request(request):
        raise HTTPException(401, "sign in — the route map export is for staff")
    ids = [x.strip() for x in (routes or "").split(",") if x.strip()] or None
    S = route_map_export.sheet(month, route_ids=ids, team=team, acc=access.current(), origin=origin, dest=dest,
                               discipline=discipline)
    try:
        # 14 Oct 2026: community=0 is the card's "Leave out the community considerations"
        # 16 Oct 2026 (CLOCS v5 C1): collisions=1 is the card's "Add the collision history" (off unless ticked)
        route_map_export.plan(S, plan, scale, at, community=bool(community), collisions=bool(collisions))
    except route_map_export.PlanError as e:
        raise HTTPException(422, str(e))
    return S


def _route_map_file(S, month, ext):
    PL = S["plan"]
    tail = f"-1-{PL['denom']}" if PL.get("denom") else ""
    if month is None:          # 8 Nov 2026 (v2.1 item 2.1-2): "Approved routes, no month"
        return f"route-map-approved-{PL['kind']}{tail}.{ext}"
    y, m = weeks._month_of(month)
    return f"route-map-{y}-{m:02d}-{PL['kind']}{tail}.{ext}"


@app.get("/api/routes/map-export.pdf")
def route_map_export_pdf(month: Optional[int] = Query(None, ge=1, le=MONTH_COUNT), origin: Optional[str] = None,
                         dest: Optional[str] = None, discipline: Optional[str] = None, team: Optional[str] = None,
                         routes: Optional[str] = None, plan: str = "regional", scale: Optional[str] = None,
                         at: Optional[str] = None, community: int = 1, collisions: int = 0,
                         style: Optional[str] = None, request: Request = None):
    """The plan as one A4 landscape page, exactly at its stated scale when printed at 100 % (_route_map_plan).
    `style` = the map's style (light | streets | outdoors | aerial; none = the tenant's Maps on paper setting), 8e."""
    from fastapi.responses import Response       # not in every test stub; imported here
    sk = _export_style(style)
    S = _route_map_plan(request, month, origin, dest, discipline, team, routes, plan, scale, at, community, collisions)
    try:
        with basemap.use(sk):
            data = export.build_route_map_pdf(S)
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{_route_map_file(S, month, "pdf")}"',
                             "Cache-Control": "no-store"})


@app.get("/api/routes/map-export.png")
def route_map_export_png(month: Optional[int] = Query(None, ge=1, le=MONTH_COUNT), origin: Optional[str] = None,
                         dest: Optional[str] = None, discipline: Optional[str] = None, team: Optional[str] = None,
                         routes: Optional[str] = None, plan: str = "regional", scale: Optional[str] = None,
                         at: Optional[str] = None, community: int = 1, collisions: int = 0,
                         style: Optional[str] = None, request: Request = None):
    """The same plan as a PNG for a Word document: the PDF page rasterised, so the two never differ."""
    from fastapi.responses import Response
    sk = _export_style(style)
    S = _route_map_plan(request, month, origin, dest, discipline, team, routes, plan, scale, at, community, collisions)
    try:
        with basemap.use(sk):
            data = export.route_map_png(export.build_route_map_pdf(S))
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    return Response(content=data, media_type="image/png",
                    headers={"Content-Disposition": f'attachment; filename="{_route_map_file(S, month, "png")}"',
                             "Cache-Control": "no-store"})


@app.get("/api/routes/map-export/places")
def route_map_export_places(month: Optional[int] = Query(None, ge=1, le=MONTH_COUNT), origin: Optional[str] = None,
                            dest: Optional[str] = None, discipline: Optional[str] = None, team: Optional[str] = None,
                            routes: Optional[str] = None, request: Request = None):
    """What the export card offers for these filters: the three plans with their scales, and the places a local or site
    plan can be centred on (names, the sites first). Staff only, like the export."""
    S = _route_map_plan(request, month, origin, dest, discipline, team, routes, "regional", None, None)
    return {"places": S["plan"]["centre_choices"],
            "plans": [{"kind": k, "name": v["name"], "what": v["what"], "centred": v["centred"],
                       "scales": list(v["scales"]), "default": v["default"]} for k, v in route_map_export.PLANS.items()],
            "regional_fitted": S["plan"]["denom"]}


@app.get("/api/community")
def community_layer(kinds: Optional[str] = None, request: Request = None):
    """
    14 Oct 2026 — the COMMUNITY CONSIDERATIONS layer (community.py): the schools, hospitals, health centres, community
    centres, sports facilities, stations, cycle routes, bus stops and residential areas stored along the tenant's routes,
    as one GeoJSON FeatureCollection, with when and from what each source was fetched and the credit line. STAFF ONLY
    (the user, 14 Oct): a valid code, a login or the staff cookie; the map password's cookie and no credential get 401.
    Reads what is stored: nothing is fetched on a page view. `kinds` = comma-separated keys (community.KIND_KEYS).
    """
    if not _staff_request(request):
        raise HTTPException(401, "sign in — the community considerations layer is for staff")
    ks = [k.strip() for k in (kinds or "").split(",") if k.strip()] or None
    return community.payload(ks)


@app.get("/api/community/status")
def community_status(request: Request = None):
    """When the layer was fetched, from what, the counts and the state of a refresh. Staff only, like the layer."""
    if not _staff_request(request):
        raise HTTPException(401, "sign in — the community considerations layer is for staff")
    return community.status()


@app.post("/api/community/refresh")
def community_refresh(request: Request = None):
    """Fetch the layer again along the routes as they are stored now (Geofabrik, GIAS, NaPTAN; a few minutes, on a
    thread). A planner or an admin (a code or a login); a team code may look but not fetch."""
    acc = access.current()
    if not acc:
        raise HTTPException(401, "sign in — a valid access code is required")
    if acc.get("role") not in ("planner", "admin"):
        raise HTTPException(403, "only a planner or an admin can fetch the community considerations again")
    return community.start_refresh(by=acc.get("name") or acc.get("label") or acc.get("role"))


@app.get("/api/collisions")
def collision_layer(request: Request = None):
    """
    16 Oct 2026 (CLOCS v5 C1, 4.1a / 5.1a / 5.6a) — the COLLISION HISTORY (collisions.py): the police-reported injury
    collisions (DfT road safety data, STATS19, the latest five final years) stored along the tenant's routes, as one
    GeoJSON FeatureCollection (year and month, never the day or time), with which years and when. STAFF ONLY (the
    user's decision R6, 16 Oct): a valid code, a login or the staff cookie; the map password's cookie gets 401.
    Reads what is stored: nothing is fetched on a page view.
    """
    if not _staff_request(request):
        raise HTTPException(401, "sign in — the collision history is for staff")
    return collisions.payload()


@app.get("/api/collisions/status")
def collision_status(request: Request = None):
    """Which years the collision history holds, when it was fetched, the counts and the state of a fetch. Staff only."""
    if not _staff_request(request):
        raise HTTPException(401, "sign in — the collision history is for staff")
    return collisions.status()


@app.post("/api/collisions/refresh")
def collision_refresh(request: Request = None):
    """Fetch the collision history again along the routes as they are stored now (DfT's files for five years, about
    250 MB read on a thread, a few minutes). A planner or an admin; a team code may look but not fetch."""
    acc = access.current()
    if not acc:
        raise HTTPException(401, "sign in — a valid access code is required")
    if acc.get("role") not in ("planner", "admin"):
        raise HTTPException(403, "only a planner or an admin can fetch the collision history again")
    return collisions.start_refresh(by=acc.get("name") or acc.get("label") or acc.get("role"))


# ------------------------------------------------------------------ abnormal loads (22 Oct 2026, S16 / B5)
#
# Each abnormal load is its own planned movement (D66a): typed size and weights, a window, a status. The read decorates
# every movement with abnormal_rules.advice() — the class, the permission and its lead time, the notices and the
# "notify by" date on the right calendar, attendant, markers, speeds, the escort the National Highways code expects,
# the height warnings, the rail flags — all of it advice ("check with the haulier"), nothing stored. A signed-in code
# or login reads and plans (a team login its own team's); a planner or an admin approves, reopens, deletes any, types
# the police time bans and fetches the bank holidays. Every write below is audited by the middleware like any other.
class AbnormalIn(BaseModel):
    name: Optional[str] = None
    ipt: Optional[str] = None
    origin_id: Optional[str] = None
    origin_gate_id: Optional[str] = None
    dest_id: Optional[str] = None
    dest_gate_id: Optional[str] = None
    date_from: Optional[str] = None
    date_to: Optional[str] = None
    time_band: Optional[str] = None
    movements: Optional[int] = None
    return_abnormal: Optional[bool] = None
    width_m: Optional[float] = None
    height_m: Optional[float] = None
    length_m: Optional[float] = None
    rigid_length_m: Optional[float] = None
    proj_front_m: Optional[float] = None
    proj_rear_m: Optional[float] = None
    proj_side_m: Optional[float] = None
    gross_t: Optional[float] = None
    max_axle_t: Optional[float] = None
    axle_driving: Optional[bool] = None
    axle_count: Optional[int] = None
    axle_spacings_m: Optional[str] = None
    vehicle_type: Optional[str] = None
    cu_vehicle: Optional[bool] = None
    indivisible: Optional[bool] = None
    escort_planned: Optional[str] = None
    esdal_ref: Optional[str] = None
    vr1_ref: Optional[str] = None
    so_ref: Optional[str] = None
    applied_on: Optional[str] = None
    notified_on: Optional[str] = None
    note: Optional[str] = None


class AbnormalStatusIn(BaseModel):
    status: str


class TimeBansIn(BaseModel):
    time_bans: List[dict] = []


def _abnormal_result(res):
    """One answer shape for the store's results: problems are a 400 with the sentences, a miss a 404, a refusal a 403."""
    if res.get("ok"):
        return res
    if res.get("problems"):
        raise HTTPException(400, "; ".join(res["problems"]))
    if res.get("forbidden"):
        raise HTTPException(403, res.get("error") or "not allowed")
    raise HTTPException(404 if "no such" in (res.get("error") or "") else 400, res.get("error") or "not done")


@app.get("/api/abnormal")
def abnormal_page():
    """Every abnormal load the caller may see, each with the rules' advice, plus the settings and the pickers."""
    acc = _require_access()
    return abnormal.page(acc)


@app.get("/api/abnormal/rules")
def abnormal_rules_preview(width_m: Optional[float] = None, height_m: Optional[float] = None,
                           length_m: Optional[float] = None, rigid_length_m: Optional[float] = None,
                           proj_front_m: Optional[float] = None, proj_rear_m: Optional[float] = None,
                           proj_side_m: Optional[float] = None, gross_t: Optional[float] = None,
                           max_axle_t: Optional[float] = None, axle_driving: Optional[bool] = None,
                           axle_count: Optional[int] = None, axle_spacings_m: Optional[str] = None,
                           cu_vehicle: Optional[bool] = None, indivisible: Optional[bool] = None,
                           date_from: Optional[str] = None, date_to: Optional[str] = None,
                           time_band: Optional[str] = None, escort_planned: Optional[str] = None,
                           applied_on: Optional[str] = None, status: Optional[str] = None):
    """The advice for figures as they are typed, before anything is saved (the form's live panel). Nothing is written."""
    _require_access()
    f = {"width_m": width_m, "height_m": height_m, "length_m": length_m, "rigid_length_m": rigid_length_m,
         "proj_front_m": proj_front_m, "proj_rear_m": proj_rear_m, "proj_side_m": proj_side_m, "gross_t": gross_t,
         "max_axle_t": max_axle_t, "axle_driving": axle_driving, "axle_count": axle_count,
         "axle_spacings_m": axle_spacings_m, "cu_vehicle": cu_vehicle, "indivisible": indivisible}
    return abnormal.preview(f, date_from=date_from, date_to=date_to, time_band=time_band or "day",
                            escort_planned=escort_planned, applied_on=applied_on, status=status or "pending")


@app.get("/api/abnormal/settings")
def abnormal_settings():
    """The bank holidays (where from, how far), the typed police time bans and the nation."""
    _require_access()
    return abnormal.settings()


@app.post("/api/abnormal/bank-holidays/refresh")
def abnormal_holidays_refresh():
    """Fetch the gov.uk bank holidays again and keep them for this scheme (D74). A planner or an admin."""
    acc = _require_approver()
    res = abnormal.refresh_holidays(by=acc.get("name") or acc.get("label") or acc.get("role"))
    if not res.get("ok"):
        raise HTTPException(502, res.get("error") or abnormal.HOLIDAYS_FAILED)
    return res


@app.put("/api/abnormal/time-bans")
def abnormal_time_bans(body: TimeBansIn):
    """The police time bans typed for this scheme (D72): force, days, hours, note. A planner or an admin."""
    acc = _require_approver()
    res = abnormal.set_time_bans(body.time_bans, by=acc.get("name") or acc.get("label") or acc.get("role"))
    if not res.get("ok"):
        raise HTTPException(400, "; ".join(res.get("problems") or ["not saved"]))
    return res


@app.post("/api/abnormal")
def abnormal_create(body: AbnormalIn):
    """Plan an abnormal load (status pending). A team login plans its own team's; a planner says whose."""
    acc = _require_access()
    sent = {k: getattr(body, k) for k in _fields_set(body)}
    return _abnormal_result(abnormal.create(sent, acc, by=acc.get("name") or acc.get("label")))


@app.get("/api/abnormal/calendar.xlsx")
def abnormal_calendar_xlsx():
    """22 Oct 2026 (phase 3, D73): the NOTICE CALENDAR as an XLSX — one row a movement the caller may see (a team login
    its own team's), sorted by the date the first notice must be received. Any sign-in."""
    acc = _require_access()
    import abnormal_docs
    from fastapi.responses import Response
    C = abnormal_docs.calendar(acc)
    try:
        data = abnormal_docs.build_calendar_xlsx(C)
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    return Response(content=data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{abnormal_docs.calendar_file_name(C, "xlsx")}"',
                             "Cache-Control": "no-store"})


@app.get("/api/abnormal/calendar.pdf")
def abnormal_calendar_pdf():
    """The same calendar as an A4 landscape PDF."""
    acc = _require_access()
    import abnormal_docs
    from fastapi.responses import Response
    C = abnormal_docs.calendar(acc)
    try:
        data = abnormal_docs.build_calendar_pdf(C)
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{abnormal_docs.calendar_file_name(C, "pdf")}"',
                             "Cache-Control": "no-store"})


@app.get("/api/abnormal/summary")
def abnormal_summary(sites: Optional[str] = None):
    """The Dashboard's strip (phase 2): loads in the next 4 weeks, notices due or late this week, permissions still to
    apply for, limits exceeded — the caller's own movements (a team code its team's). Counted apart from the lorries.
    2 Nov 2026: `sites` = location ids, comma separated; only loads that start or end at one of them."""
    acc = _require_access()
    ids = [x.strip() for x in (sites or "").split(",") if x.strip()][:60]
    return abnormal.summary(acc, sites=ids)


class PinchIn(BaseModel):
    pinch: List[dict] = []


@app.put("/api/abnormal/{movement_id}/pinch")
def abnormal_pinch(movement_id: str, body: PinchIn):
    """The pinch points written back: the grade (and a note) on each found candidate, and the planner's own rows whole
    (phase 3's survey findings). A planner or an admin."""
    acc = _require_approver()
    import abnormal_route
    row = abnormal.get(movement_id)
    if not row or not abnormal._visible(row, acc):
        raise HTTPException(404, "no such abnormal load")
    return _abnormal_result(abnormal_route.set_pinch(movement_id, body.pinch, by=acc.get("name") or acc.get("label")))


@app.get("/api/abnormal/geojson")
def abnormal_geojson(request: Request = None):
    """
    22 Oct 2026 (phase 2, D67): the abnormal loads' own lines and their potential pinch points for the STAFF map's
    group — every movement the caller may see, as GeoJSON (a LineString per drawn leg, a Point per candidate). Staff
    only like the community layer: a valid code, a login or the staff cookie; the map password's cookie gets 401.
    The public map's layer (approved-or-later, the words a visitor may read) is phase 3's own endpoint.
    """
    if not _staff_request(request):
        raise HTTPException(401, "sign in — the abnormal loads are for staff")
    import abnormal_route
    acc = access.current()
    if acc is None:
        # The STAFF gate cookie alone: the map page of a staff member signed in with a shared code (until the codes go,
        # 31 Oct) sends no header and holds no session, so there is no account to scope by — the scheme's staff view,
        # as the community and collision groups read (seen empty on a local copy, 22 Oct). A login's own scope applies.
        acc = abnormal.STAFF_VIEW
    return abnormal_route.feature_collection(abnormal.page(acc)["movements"], public=False)


@app.get("/api/public/abnormal")
def public_abnormal():
    """
    22 Oct 2026 (phase 3, D68): the PUBLIC map's abnormal loads — the approved, notified and moved movements only, each
    as its drawn line with the words a visitor may read (the kind, the window and the band, 'escorted', the roads,
    'Indicative route; the agreed route may differ.'): no dots, no team, no size, no references, no pending plan. Behind
    the map gate like all of /api/public/ (gate.MAP_DATA_PREFIXES).
    """
    import abnormal_route
    ms = [m for m in abnormal.page(abnormal.STAFF_VIEW)["movements"] if m.get("status") in abnormal.PUBLIC_STATUSES]
    return abnormal_route.feature_collection(ms, public=True)


class ViaIn(BaseModel):
    via: List[list] = []


@app.post("/api/abnormal/{movement_id}/route")
def abnormal_route_bake(movement_id: str):
    """
    Draw the movement's own line with HERE at the typed size (D67) — one HERE call, two with an abnormal return leg —
    and store the line, HERE's turn-by-turn, the roads in words, the signed-limit hits at the load's size and the
    potential pinch points. A planner or an admin (a HERE call is spent); a team code may look, not route.
    """
    acc = _require_approver()
    import abnormal_route
    row = abnormal.get(movement_id)
    if not row or not abnormal._visible(row, acc):
        raise HTTPException(404, "no such abnormal load")
    res = abnormal_route.bake(movement_id, by=acc.get("name") or acc.get("label"))
    if not res.get("ok"):
        raise HTTPException(400, res.get("error") or "the line could not be drawn")
    res["movement"] = abnormal.decorate(abnormal.get(movement_id))
    return res


@app.post("/api/abnormal/{movement_id}/structures")
def abnormal_structures(movement_id: str):
    """
    22 Oct 2026 (phase 3): look again along the drawn line for OpenStreetMap's structures and limits (the community
    layer's second pass) — no HERE call — after a Fetch now on Config → Map and bulletin. A planner or an admin, like
    Draw; a team code may look, not check.
    """
    acc = _require_approver()
    import abnormal_route
    row = abnormal.get(movement_id)
    if not row or not abnormal._visible(row, acc):
        raise HTTPException(404, "no such abnormal load")
    res = _abnormal_result(abnormal_route.check_structures(movement_id, by=acc.get("name") or acc.get("label")))
    res["movement"] = abnormal.decorate(abnormal.get(movement_id))
    return res


@app.put("/api/abnormal/{movement_id}/via")
def abnormal_via(movement_id: str, body: ViaIn):
    """The planner's via points ([[latitude, longitude], …] in travel order, at most 10) to follow the haulier's agreed
    route; the line is drawn again on the next Route press. A planner or an admin."""
    acc = _require_approver()
    import abnormal_route
    row = abnormal.get(movement_id)
    if not row or not abnormal._visible(row, acc):
        raise HTTPException(404, "no such abnormal load")
    res = abnormal_route.set_via(movement_id, body.via, by=acc.get("name") or acc.get("label"))
    if not res.get("ok"):
        raise HTTPException(400, "; ".join(res.get("problems") or ["not saved"]))
    return res


@app.get("/api/abnormal/{movement_id}")
def abnormal_one(movement_id: str):
    acc = _require_access()
    row = abnormal.get(movement_id)
    if not row or not abnormal._visible(row, acc):
        raise HTTPException(404, "no such abnormal load")
    return abnormal.decorate(row)


@app.put("/api/abnormal/{movement_id}")
def abnormal_update(movement_id: str, body: AbnormalIn):
    """Change the fields sent. A team login changes its own team's movements only; their team stays."""
    acc = _require_access()
    sent = {k: getattr(body, k) for k in _fields_set(body)}
    return _abnormal_result(abnormal.update(movement_id, sent, acc, by=acc.get("name") or acc.get("label")))


@app.post("/api/abnormal/{movement_id}/status")
def abnormal_status(movement_id: str, body: AbnormalStatusIn):
    """pending → approved → notified → moved, or withdrawn. Approving and reopening are a planner's or an admin's."""
    acc = _require_access()
    return _abnormal_result(abnormal.set_status(movement_id, body.status, acc, by=acc.get("name") or acc.get("label")))


@app.delete("/api/abnormal/{movement_id}")
def abnormal_delete(movement_id: str):
    """A planner deletes any; a team login its own while pending or withdrawn."""
    acc = _require_access()
    return _abnormal_result(abnormal.delete(movement_id, acc))


def _collision_evidence(route_id, request):
    if not _staff_request(request):
        raise HTTPException(401, "sign in — the route collision evidence is for staff")
    try:
        return collisions.evidence(route_id, acc=access.current())
    except collisions.EvidenceError as e:
        raise HTTPException(404, str(e))


@app.get("/api/routes/{route_id}/collision-hours")
def collision_hours(route_id: str, request: Request = None):
    """
    28 Oct 2026 (task 0d): the Routes page's line under a route's options — an alternative that had clearly fewer
    collisions on it in the weekday busy hours, with the counts side by side. Offered only: nothing is switched. Staff
    only, like the evidence; a team code reads its own team's routes (404 for another's).
    """
    if not _staff_request(request):
        raise HTTPException(401, "sign in — the collision history is for staff")
    try:
        out = collisions.busy_hours(route_id, acc=access.current())
    except collisions.EvidenceError as e:
        raise HTTPException(404, str(e))
    return _with_busy_uses(route_id, out)


def _with_busy_uses(route_id, out):
    """5 Nov 2026 (task 0d-2): the collision-hours answer + the route's busy-hours uses (route_choice.busy_uses) with
    what each saves or adds (busy_savings), each offer's "in_use" / "better_all_day" (Q3) and each use's
    "offered" (Q12: kept in use when the latest collision history no longer offers it, and said)."""
    import busy_savings
    uses = busy_savings.for_route(route_id)
    for o in out.get("offers") or []:
        o["better_all_day"] = busy_savings.better_all_day(route_id, o["alt"])
        o["in_use"] = [b["from"] for b in o.get("bands") or []
                       if any(u["from"] == b["from"] and u["alt"] == o["alt"] and u["status"] == "in_use" for u in uses)]
    offered = {(o["alt"], b["from"]) for o in out.get("offers") or [] for b in o.get("bands") or []}
    import route_choice
    span = route_choice.busy_span(route_id)
    for u in uses:
        u["offered"] = (u["alt"], u["from"]) in offered if out.get("shown") else None
        # the share of the route's trips that set off in the hours, within its open window (the plan's weight, Q4)
        u["share"] = round(route_choice.busy_share(u["from"], u["to"], span), 4)
        u["open"] = [f"{span[0] // 60:02d}:{span[0] % 60:02d}", f"{span[1] // 60:02d}:{span[1] % 60:02d}"]
    out["uses"] = uses
    out["can_use"] = (access.current() or {}).get("role") in ("planner", "admin")
    return out


def _require_planner_or_admin(what):
    acc = access.current()
    if not acc:
        raise HTTPException(401, "sign in — a valid access code is required")
    if acc.get("role") not in ("planner", "admin"):
        raise HTTPException(403, f"only a planner or an admin can {what}")
    return acc


@app.post("/api/routes/{route_id}/busy-hours")
def busy_hours_use(route_id: str, body: dict, request: Request = None):
    """
    5 Nov 2026 (task 0d-2, Q1-Q13): "Use Alt N on weekdays in these hours" — {alt, from, to} — for every lorry type and
    leg that has its own Alt N; or {stop: true, from} to stop it. Planners and admins (Q13); audited like every write.
    Use needs the band to be offered now (collisions.busy_hours) or to be in use / paused already (Use again).
    """
    _require_planner_or_admin("use another road in the peak hours")
    import route_choice
    if not db.query("SELECT id FROM routes WHERE tenant_id = ? AND id = ?", (db.current_tenant(), route_id)):
        raise HTTPException(404, "That route is not here.")
    hf, ht = str(body.get("from") or "").strip(), str(body.get("to") or "").strip()
    try:
        if body.get("stop"):
            route_choice.stop_busy(route_id, hf, who=_by())
        else:
            alt = int(body.get("alt") or 0)
            known = any(u["alt"] == alt and u["from"] == hf and u["to"] == ht and u["status"] != "stopped"
                        for u in route_choice.busy_uses(route_id))
            if not known:
                offers = collisions.busy_hours(route_id, acc=access.current()).get("offers") or []
                if not any(o["alt"] == alt and any(b["from"] == hf and b["to"] == ht for b in o.get("bands") or [])
                           for o in offers):
                    raise HTTPException(409, "That road is not offered for those hours now.")
            route_choice.use_busy(route_id, alt, hf, ht, who=_by())
    except route_choice.BusyError as e:
        raise HTTPException(409, str(e))
    except collisions.EvidenceError as e:
        raise HTTPException(404, str(e))
    try:
        import limits
        limits.store_checks([route_id])   # the busy-hours road's lorry limits are checked like a diversion's
    except Exception as e:
        print("peak hours: lorry limits not re-checked:", str(e)[:120])
    return _with_busy_uses(route_id, collisions.busy_hours(route_id, acc=access.current()))


@app.get("/api/busy-hours")
def busy_hours_all(request: Request = None):
    """5 Nov 2026 (task 0d-2, Q17): every busy-hours road in use with what it saves or adds over the approved plan and
    so far (estimated) — the Carbon planner's "Route choices" block. Staff, every role (the figures are scheme-wide,
    like the carbon total)."""
    if not _staff_request(request):
        raise HTTPException(401, "sign in — this is for staff")
    import busy_savings
    return _staff_json("busy-hours", {}, busy_savings.all_uses)


@app.get("/api/routes/{route_id}/collision-evidence.pdf")
def collision_evidence_pdf(route_id: str, request: Request = None):
    """
    16 Oct 2026 (CLOCS v5 C1): the ROUTE COLLISION EVIDENCE for one route, for the person writing the route risk
    assessment: the route and its stored alternatives side by side, the police-reported injury collisions on the route
    (within 25 m) and within 250 m over the five years held, the places with more than one collision in order along the
    route, the community considerations near each, a map, DfT's own caveats. Counts only: no score, rate or ranking.
    STAFF ONLY; a team code reads its own team's routes (404 for another's).
    """
    from fastapi.responses import Response       # not in every test stub; imported here
    S = _collision_evidence(route_id, request)
    try:
        data = export.build_collision_evidence_pdf(S)
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{collisions.file_name(S)}"',
                             "Cache-Control": "no-store"})


@app.get("/api/routes/{route_id}/collision-evidence.xlsx")
def collision_evidence_xlsx(route_id: str, request: Request = None):
    """The same evidence as a spreadsheet: the counts, the locations, and one row per collision (for an assessor who
    wants to filter). Staff only, like the PDF."""
    from fastapi.responses import Response
    S = _collision_evidence(route_id, request)
    try:
        data = export.build_collision_evidence_xlsx(S)
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    return Response(content=data,
                    media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{collisions.file_name(S, "xlsx")}"',
                             "Cache-Control": "no-store"})


# ---- 9 Nov 2026 (v2.1 task 2.1-6): the ROUTE ANALYSIS (route_analysis_doc.py + route_analysis_render.py; mockup
# notes/route-analysis-mockup-1108/). One PDF or XLSX for one route or up to 12 picked together, for one lorry, with the
# ticked sections A-F + the page for the assessor. Stored data only: nothing is fetched for it. Staff only; a team login
# reads its own team's routes (404 for another's). Built one at a time (heavy_reads.solo): a second press is busy.
# The /collision-evidence.pdf|xlsx addresses above keep answering (Q13); the Routes page's buttons are this one now.
def _route_analysis(request, routes, lorry, sections, ext):
    import route_analysis_doc
    import route_analysis_render
    if not _staff_request(request):
        raise HTTPException(401, "sign in — the route analysis is for staff")
    if lorry:
        known = (conversions.load_factors() or {}).get("vehicles") or {}
        if lorry not in known:
            raise HTTPException(422, "Pick a lorry from the list.")
    try:
        ids = route_analysis_doc.parse_routes(routes)
        secs = route_analysis_doc.parse_sections(sections)
    except route_analysis_doc.AskError as e:
        raise HTTPException(422, str(e))
    acc = access.current()
    misses = basemap.MISSES[0]
    made = {"size": 0}

    def build():
        with heavy_reads.solo("route-analysis", busy=lambda: HTTPException(
                503, "Another route analysis is being made. Try again in a minute.", headers={"Retry-After": "60"})):
            try:
                D = route_analysis_doc.gather(ids, lorry=lorry or None, sections=secs, acc=acc)
                data = route_analysis_render.build_pdf(D) if ext == "pdf" else route_analysis_render.build_xlsx(D)
            except route_analysis_doc.AnalysisError as e:
                raise HTTPException(404, str(e))
            except route_analysis_doc.AskError as e:
                raise HTTPException(422, str(e))
            except RuntimeError as e:
                raise HTTPException(503, str(e))
        made["size"] = len(data)
        return data

    # 11 Nov 2026 (CLOCS card B-F1): kept like the other heavy staff files (_staff_bytes: per role and team, per day,
    # until the next write), so a second press of the same file opens at once instead of ~25 s on live. The key holds
    # what the file reads from outside the database: the closures feed held in memory (route_analysis_doc.held_stamp;
    # a feed refresh moves no data version). Kept only when every map in it is Mapbox's picture, and only up to
    # ANALYSIS_KEEP_MAX (12 routes' maps would push the rest of the store out).
    params = {"routes": ids, "lorry": lorry or None, "sections": secs, "ext": ext,
              "held": route_analysis_doc.held_stamp() if "limits" in secs else None}
    data = _staff_bytes("routes/analysis", params, build, acc,
                        keep=lambda: basemap.MISSES[0] == misses and made["size"] <= ANALYSIS_KEEP_MAX)
    media = ("application/pdf" if ext == "pdf"
             else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    return Response(content=data, media_type=media,
                    headers={"Content-Disposition": f'attachment; filename="{route_analysis_doc.file_name_for(ids, ext)}"',
                             "Cache-Control": "no-store"})


#: the largest route analysis kept in memory (bytes); a bigger one is served, not kept (CLOCS card B-F1)
ANALYSIS_KEEP_MAX = 6 * 1024 * 1024


@app.get("/api/routes/analysis.pdf")
def route_analysis_pdf(routes: str = "", lorry: Optional[str] = None, sections: Optional[str] = None,
                       request: Request = None):
    """The route analysis as a PDF: `routes` = R001 or R001,R013 (up to 12, in that order), `lorry` = a vehicle key
    (blank = the first route's busiest in the plan), `sections` = limits,community,collisions,cycle,hours,diversions,
    assessor (blank = all). Section C is the route collision evidence's own pages."""
    return _route_analysis(request, routes, lorry, sections, "pdf")


@app.get("/api/routes/analysis.xlsx")
def route_analysis_xlsx(routes: str = "", lorry: Optional[str] = None, sections: Optional[str] = None,
                        request: Request = None):
    """The same as a workbook: a sheet per section (a ticked one only), the route in every sheet's first column."""
    return _route_analysis(request, routes, lorry, sections, "xlsx")


@app.get("/api/public/route-alternatives")
def public_route_alternatives(profile: Optional[str] = None):
    """Every non-primary baked option, for the public map's grey underlay.

    A SEPARATE endpoint from /api/public/map-data on purpose — see the docstring
    on network.route_alternatives_geojson() for the five things that walk that
    FeatureCollection and would be corrupted by alternatives appearing in it."""
    with _heavy("route-alternatives"):
        return network.route_alternatives_geojson(profile)


@app.get("/api/routes/geojson")
def routes_geojson(profile: str = network.DEFAULT_PROFILE,
                   leg: str = "loaded", alt_index: int = 0):
    """
    Map source. A route holds several geometries per profile after Step B (laden and
    unladen legs, each with HERE alternatives), so the caller picks which one to draw.
    """
    return network.routes_geojson(profile, leg=leg, alt_index=alt_index)


@app.get("/api/routes/{route_id}/geometries")
def route_geometries(route_id: str, profile: Optional[str] = None,
                     leg: Optional[str] = None):
    """
    Every cached geometry for one route, one feature per (profile, leg, alternative).
    Used to draw a selected route's alternatives alongside the chosen line.
    """
    return network.route_geometries(route_id, profile=profile, leg=leg)


@app.post("/api/admin/routes/{route_id}/promote-alt")
def promote_alt(route_id: str, profile: str = network.DEFAULT_PROFILE,
                alt_index: int = Query(..., ge=1, le=10),
                leg: str = "loaded", legs: Optional[str] = None, token: Optional[str] = None):
    """
    Make one of HERE's alternatives the primary route for this vehicle and direction —
    a planner overruling the router's ranking. Swaps with the current primary, which
    stays available. Re-baking the route restores HERE's own ordering.

    17 Nov 2026 (the live check, finding 2): `legs` = "loaded,return" moves both legs in ONE request (the Best option
    card's press; it was a request a leg). The reply's `best` is the route's new best-option answer in the shape of
    GET /api/routes/<id>/best-option, worked out with the press's own read of the rule.
    """
    _check_admin(token)
    want = [l.strip() for l in legs.split(",") if l.strip()] if legs else [leg]
    if not want or any(l not in network.LEGS for l in want):
        raise HTTPException(400, f"leg must be one of {list(network.LEGS)}")
    # 17 Nov 2026 (best option step 3): the route choices record keeps who made the choice
    # 23 Nov 2026 (the "Working" list): the press is a job for as long as its one request runs (refused while another
    # job runs; "R050: Alt 1 made the main route" when it has moved; no line when it refused for its own reason)
    import route_best as _rb
    try:
        with working.held("make_primary", by=_by(), subject=route_id,
                          detail={"label": _rb.label(alt_index)}) as job:
            res = network.promote_alternative(route_id, profile, alt_index, leg=want[0], who=_by(), legs=want)
            if isinstance(res, dict) and res.get("promoted") and not res.get("error"):
                job.done()
    except working.Busy as b:
        raise HTTPException(working.BUSY_STATUS, b.sentence)
    return res


@app.get("/api/routes/{route_id}/analysis")
def route_analysis(route_id: str, profile: Optional[str] = None):
    """
    Haul-cycle analysis for one route: cycle time, trips/day, tonnes and CO2 per vehicle
    profile x alternative. Derived from cached geometry plus factors.json planning
    constants — no HERE calls, so it is cheap to open per row.

    29 Oct 2026 (task 0f-2): each row also carries `hours` (the cycle for a lorry setting off at each busy-hour time,
    hour_times.attach) when the times are worked out; the plan's own figures are unchanged.
    """
    return hour_times.attach(network.route_analysis(route_id, profiles=[profile] if profile else None))


@app.get("/api/admin/route-options/compare")
def route_options_compare(profile: str = route_compare.PROFILE, token: Optional[str] = None):
    """29 Oct 2026: every route's options HERE gave side by side (distance, minutes, carbon, collisions, community
    considerations, cycle routes, left turns) and how HERE's first option compares with each alternative. Read only, no
    HERE call. Admin: it feeds a study, not a screen."""
    _check_admin(token)
    return route_compare.compare(profile)


@app.get("/api/admin/hour-times/plan")
def hour_times_plan(token: Optional[str] = None):
    """29 Oct 2026 (task 0f-2): what a busy-hour times run would cost (routes, legs, hours, HERE calls) and when the
    times were last worked out. No HERE call. Admin, like the run."""
    _check_admin(token)
    return hour_times.plan()


@app.post("/api/admin/hour-times/clear")
def hour_times_clear(token: Optional[str] = None, job: Optional[str] = None):
    """29 Oct 2026 (task 0f-2): drop the worked-out busy-hour times, so the next run works every one out again."""
    _check_admin(token)
    _work_batch(("hour_times",), job)       # 23 Nov 2026: refused while another long job runs
    return hour_times.clear()


@app.post("/api/admin/hour-times/bake")
def hour_times_bake(limit: int = Query(30, ge=1, le=60), token: Optional[str] = None, job: Optional[str] = None):
    """
    29 Oct 2026 (task 0f-2, the "Busy-hour times" button): work out the next batch of (route, leg, hour) drive times —
    one HERE call each, asked as the bake asks, at hour_times.HOURS on the bake's weekday. Call until `remaining` is 0;
    stops starting calls after network.BAKE_BUDGET_S. Spends HERE calls, so admin only.
    """
    _check_admin(token)
    row = _work_batch(("hour_times",), job)
    return _work_after(row, hour_times.bake_batch(limit=limit, budget_s=network.BAKE_BUDGET_S))


@app.get("/api/public/whoami")
def public_whoami(request: Request = None):
    """
    What the gate makes of this caller, for the public map's view flag (map review §1,
    option A — one file, two views). Under the existing /api/public/ prefix, so a visitor
    with no credential never reaches it: the gate's 401 comes first.

        level        "staff"  a valid X-Access-Code, or a staff gate cookie (the app's
                              iframe sends the cookie and no header)
                     "map"    the shared map password's cookie
                     null     nothing recognised (only with MAP_GATE=off, which lets the
                              call through at all)
        team_label   the team's NAME as a person reads it, when the header carries a team
                     code; null for a planner, an admin, a cookie-only staff caller and the
                     map. Never a code and never a team id: a slot the tenant has not named
                     reads "<team word> <n>", the way the app prints it.
    """
    acc = access.current()
    cookies = getattr(request, "cookies", None) or {}
    level = gate.LEVEL_STAFF if acc else gate.verify(cookies.get(gate.COOKIE))
    team = None
    if acc and acc.get("ipt"):
        team = acc.get("label") or ""
        if not team or access.canonical_ipt(team) == acc["ipt"]:
            word = (config.tenant_settings(conversions).get("team_label") or "Team").strip()
            team = f"{word} {acc['ipt'][3:]}"
    return {"level": level, "team_label": team}


@app.get("/api/public/map-data")
def public_map_data(profile: Optional[str] = None):
    """
    Everything the public route map draws: route lines both directions, plus location
    markers. Replaces the 4 MB static map/data/a1_data.js.

    Unbaked routes are omitted rather than drawn as straight lines. On the admin map a
    dashed straight line usefully says 'HERE could not route this'; on a public map it
    would just look like a road that isn't there.
    """
    def build():
        with _heavy("map-data"):
            return network.public_map_data(profile=profile)
    if profile is None:                       # 12 Nov 2026 (A-F7): the map's own read, kept until the next write
        return _public_kept(PUBLIC_MAP_CACHE, build)
    return build()


@app.get("/api/public/road-load")
def public_road_load(month: int = Query(..., ge=1, le=MONTH_COUNT), leg: str = Query("loaded")):
    """
    12 Oct 2026 (public map review §2.2d). The month's approved volume per SHARED road
    section: one entry per run of road two or more routes have in common, with two-way
    movements a day (one load = one two-way movement, the routes' Approved trips in the
    month ÷ working days, summed over the routes that share the run), vehicles, the
    month's CO2e share by length, the routes and their team names, and the run's
    polyline. The loaded leg by default; leg=return serves the same loads running back
    empty, separately and never added. Behind the map gate like the rest of /api/public/.

    Working days come from _working_days(), the one reader of that figure.
    """
    if leg not in road_sections.LEGS:
        raise HTTPException(400, road_sections.leg_error())
    factors = conversions.load_factors()
    return road_sections.road_load(int(month), factors=factors,
                                   working_days=_working_days(factors), leg=leg)


@app.get("/api/public/road-at")
def public_road_at(lon: float = Query(..., ge=-180, le=180), lat: float = Query(..., ge=-90, le=90),
                   r: float = Query(section_select.PICK_M_DEFAULT, ge=1, le=1000),
                   month: Optional[int] = Query(None, ge=1, le=MONTH_COUNT),
                   route: Optional[str] = Query(None, max_length=40)):
    """10 Nov 2026 (v2.1 task 2.1-4): the public map's road card — every route on the road under the click, each one's
    In / Out / A day for the month (2.1-1's count, traffic_limits.through), no figures without a month. `r` = the click's
    reach in metres (clamped). Behind the map gate; route references only, no team names."""
    if section_select.warm():          # the legs and lines are in memory: a click is a short walk, no slot needed
        return section_select.road_at(lon, lat, month, r, route=route)
    with _heavy("road-at"):
        return section_select.road_at(lon, lat, month, r, route=route)


@app.get("/api/public/area-sum")
def public_area_sum(bbox: str = Query(..., max_length=120), month: Optional[int] = Query(None, ge=1, le=MONTH_COUNT)):
    """10 Nov 2026 (v2.1 task 2.1-4): "Select an area" — every route with a leg that enters the box west,south,east,north,
    counted once, In / Out / A day for the month. A box that is not one is a 400 in words. Behind the map gate."""
    try:
        w, s, e, n = section_select.parse_box(bbox)
    except section_select.BadBox as err:
        raise HTTPException(400, str(err))
    if section_select.warm():
        return section_select.in_box(w, s, e, n, month)
    with _heavy("area-sum"):
        return section_select.in_box(w, s, e, n, month)


@app.post("/api/admin/road-sections/rebuild")
def road_sections_rebuild(token: Optional[str] = None):
    """Rebuild the shared-section index from the stored geometry. No external call."""
    _check_admin(token)
    return road_sections.rebuild()


@app.get("/api/admin/road-sections/status")
def road_sections_status(token: Optional[str] = None):
    """Counts: routes indexed, runs, vertices shared — per leg — and whether the stored index is stale."""
    _check_admin(token)
    return road_sections.status()


@app.get("/api/admin/diagnostics/road-sections")
def diagnostics_road_sections(top: int = Query(10, ge=1, le=100), leg: str = Query("loaded"),
                              token: Optional[str] = None):
    """Read-only: the status and the longest stored runs with their route sets."""
    _check_admin(token)
    if leg not in road_sections.LEGS:
        raise HTTPException(400, road_sections.leg_error())
    return road_sections.diagnostics(top=int(top), leg=leg)


@app.get("/api/public/limits")
def public_limits(bbox: Optional[str] = None):
    """
    13 Oct 2026. Lorry limits (weight, height, width, axle weight) in the tenant's extent, from
    OpenStreetMap and HERE (limits.py), as GeoJSON: each with its value, the sign's legend, the
    road's name, "except for access" where tagged, the source and fetch date, and `breaches`,
    the routes whose baked vehicle is over it (from the stored check). Advisory, and the
    collection says so. Behind the map gate like the rest of /api/public/. `bbox`
    ('w,s,e,n') narrows it; without it, the tenant's extent.
    """
    box = None
    if bbox:
        box = restrictions.parse_bbox(bbox)
        if box is None:
            raise HTTPException(400, "bbox must be 'west,south,east,north' in degrees")
    return limits.feature_collection(box)


@app.get("/api/routes/{route_id}/limits")
def route_limits(route_id: str):
    """13 Oct 2026. The stored lorry-limits check for one route (every baked vehicle and leg)."""
    _require_access()
    st = limits.stored_checks([route_id]).get(route_id) or {"hits": [], "checked_at": None, "status": None}
    return dict(st, route_id=route_id)


@app.post("/api/admin/limits/import")
def limits_import(source: str = "osm", sync: int = 0, token: Optional[str] = None):
    """
    13 Oct 2026. Import lorry limits for the tenant's extent from `source` = osm | here, in
    a background thread, then re-check every route. Returns the import state at once
    (`sync=1` waits). Any failed tile or call replaces NOTHING. HERE: read
    /api/admin/diagnostics/limits?source=here&probe=true first — that path is unverified.
    """
    _check_admin(token)
    if source not in limits.SOURCES:
        raise HTTPException(400, f"source must be one of {sorted(limits.SOURCES)}")
    return limits.import_async(source, sync=bool(sync))


@app.get("/api/admin/limits/status")
def limits_status(token: Optional[str] = None):
    """The running or last import, and what is stored per source and kind."""
    _check_admin(token)
    d = limits.diagnostics(probe=False)
    return {"import": d["import"], "stored": d["stored"], "extent": d["extent"]}


@app.post("/api/admin/limits/recheck")
def limits_recheck(token: Optional[str] = None):
    """Re-check every route against the stored limits (no external call)."""
    _check_admin(token)
    return limits.store_checks()


@app.get("/api/admin/diagnostics/limits")
def diagnostics_limits(source: str = "osm", probe: bool = False, token: Optional[str] = None):
    """
    What the limits import would ask for, what is stored, and with probe=true one small live
    read: OSM = a ~10 km box at the extent's centre through Overpass; HERE = one level-12 tile
    of TRUCK_RESTR_FC4 + ROAD_GEOM_FC4 with the raw answer (key redacted) and what parsed.
    """
    _check_admin(token)
    return limits.diagnostics(source=source, probe=probe)


@app.get("/api/public/areas/shapes")
def public_area_shapes():
    """
    12 Oct 2026 (Track C review). The council polygons, their label points and licence lines,
    with no month roll-up: the map reads this ONCE to learn whether the tenant has areas and
    to draw them, then reads each month's figures with geometry=0. Behind the map gate.
    """
    return areas.shapes()


@app.get("/api/public/areas")
def public_areas(month: int = Query(..., ge=1, le=MONTH_COUNT), geometry: int = Query(1)):
    """
    12 Oct 2026 (public map review §2.2b, D27). The month per council area: two-way movements
    a day (the approved loads of the routes whose LADEN leg enters the area ÷ working days —
    one load = one two-way movement, never doubled), lorry-km inside, the month's CO2e split
    by the km inside each area (the DESNZ method), the sites inside, the polygon and the
    licence lines the map prints beside it. Behind the map gate like the rest of /api/public/.

    Working days come from _working_days(), the one reader of that figure. geometry=0 leaves
    out the polygons (the map has them from /api/public/areas/shapes).
    """
    factors = conversions.load_factors()
    return areas.area_load(int(month), working_days=_working_days(factors), geometry=bool(geometry))


@app.get("/api/public/areas/months")
def public_areas_months():
    """
    19 Oct 2026 (the user: "the council heat map doesn't seem to work"). Every month's council figures in one read,
    packed (areas.area_load_all): the map reads it once and Play / the month buttons recolour the councils at once.
    On Render one month of /api/public/areas took 3.7-7.4 s, longer than Play's 0.75 s a month. Behind the map gate.
    /api/public/areas?month= stays: the map falls back to it when this read fails.
    """
    body = read_cache.cached(AREAS_MONTHS_CACHE, _areas_months_key(), _areas_months_build)
    return Response(content=body, media_type="application/json")


#: 22 Oct 2026: /api/public/areas/months is kept in memory (read_cache) until the next write — 7.4 s on Render cold
AREAS_MONTHS_CACHE = "areas/months"


def _areas_months_key():
    """What the every-month council read depends on besides the data: the working days and the horizon."""
    return (_working_days(conversions.load_factors()), MONTH_COUNT)


def _areas_months_build():
    """The every-month council read as the body JSONResponse would send (built once per data version)."""
    wd, months = _areas_months_key()
    with _heavy("areas/months"):
        return read_cache.json_bytes(areas.area_load_all(wd, months))


#: 28 Oct 2026 (F1): the staff reads an admin's Dashboard, Look-ahead and Routes pages open with, warmed as an admin
#: (the scope a demo is given in); a planner or a team login builds its own on its first visit
STAFF_WARM_ACC = {"role": "admin", "label": "Admin", "ipt": None, "via": "warmer", "kind": "staff"}


def _warm_staff():
    """Build the admin's first-visit reads (each endpoint's own call, as the page sends it). Never raises past warm()."""
    tok = access._ACCESS.set(STAFF_WARM_ACC)
    try:
        forecasts_summary()
        costing_lines(from_=None, to=None, status="All")                       # the Dashboard, the Forecasts page
        lookahead_page(bucket="commit", route_id=None, restrictions_on=0, tark_tee=None)   # the Dashboard
        lookahead_page(bucket="commit", route_id=None, restrictions_on=1, tark_tee=None)   # the Look-ahead page
        gate_arrivals_month(month=None)
        clp_monitoring(month=None)
        get_carbon_target()                                                      # the Dashboard's carbon tile
        routes_status()
        routes_summary()
        routes_diversions(route_id=None)
    finally:
        access._ACCESS.reset(tok)


def _warm_lookahead_next():
    """30 Nov 2026 (the L4 critique, G1 card A10; John's answer to Q-F28): the admin's Next week, as the Look-ahead asks
    for it (`/api/lookahead?bucket=next`), so the first open after a merge or a write does not build it (about 20 s on live,
    28 Nov). Its own entry: one more build on live after every write, so the rest wait for a measured figure.
    It is registered FIRST: the week's first read writes its derived days (as a person's first open of Next week does),
    which moves the data version; run after the staff entry, that write threw away every read the staff entry had just
    kept."""
    tok = access._ACCESS.set(STAFF_WARM_ACC)
    try:
        v = db.data_version()
        lookahead_page(bucket="next", route_id=None, restrictions_on=1, tark_tee=None)
        if db.data_version() != v:   # its own write moved the version: the reply was kept under the old one, read again
            lookahead_page(bucket="next", route_id=None, restrictions_on=1, tark_tee=None)
    finally:
        access._ACCESS.reset(tok)


read_cache.WARMERS["lookahead_next"] = _warm_lookahead_next
read_cache.WARMERS["staff"] = _warm_staff
read_cache.WARMERS[AREAS_MONTHS_CACHE] = lambda: read_cache.cached(AREAS_MONTHS_CACHE, _areas_months_key(),
                                                                   _areas_months_build)
# 27 Oct 2026 (group 2a): the public map's route check against the closures, built after start-up and after writes
read_cache.WARMERS["restrictions_check"] = lambda: restrictions.check_all(current_only=False)


def _warm_public_map():
    """12 Nov 2026 (A-F7): the public map's three kept reads, as the map asks for them (map/config.js FORECAST_UNIT
    "vehicles"), so the first visitor after a deploy or an edit does not build them either."""
    public_map_data(profile=None)
    public_forecast_matrix(from_=1, to=MONTH_COUNT, unit="vehicles", sections=1)
    public_month_kpis_months(unit="vehicles")


read_cache.WARMERS["public_map"] = _warm_public_map


@app.post("/api/admin/areas/import")
def areas_import(body: dict, replace: int = 0, token: Optional[str] = None):
    """
    Load council boundaries for the current tenant from a GeoJSON FeatureCollection (WGS84
    Polygons / MultiPolygons, each with an id, a name and a tier, and the dataset's licence
    lines in `attribution`), then re-clip every route. An area with the same id is replaced;
    replace=1 clears every area first. No external call: the file is the source.
    """
    _check_admin(token)
    try:
        return areas.import_collection(body, replace=bool(replace))
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/admin/areas")
def areas_list(token: Optional[str] = None):
    """The tenant's council areas (no geometry) with the clip counts and which routes' laden legs enter each."""
    _check_admin(token)
    return areas.list_areas()


# --------------------------------------------------------------------------- #
#  G2, 16 Sep 2026 — the overlay and the tenant package                        #
# --------------------------------------------------------------------------- #
@app.get("/api/public/alignment")
def public_alignment(request: Request):
    """
    The map's overlay package: alignment, chainage, package bands, boundaries, an
    existing railway, the opening view — plus the tenant's words (name, team_label,
    country, currency) so the map can label itself. Stored as the config row `overlay`;
    tenants without one get an empty object and the map draws no alignment.

    Same gate as the rest of /api/public/ (the map password or a staff session). The
    row can be large (a surveyed 200 km alignment is ~9 MB), so it carries an ETag and
    answers 304 to a matching If-None-Match.

    13 Oct 2026: the ETag covers everything the body carries — the overlay row's updated_at
    AND a short hash of the tenant block and the team names. Before, it was updated_at alone,
    so after a Config save (distance unit, demo notice, team label...) or a team rename a
    browser holding the old copy kept getting 304 and the map showed the old words. The 304
    path reads updated_at only, never the overlay value.
    """
    stamp = tenant_package.get_overlay_stamp()
    tenant = dict(config.tenant_settings(conversions))
    # 28 Oct 2026 (8b): the map's own extras, here and nowhere else (/api/meta is read before sign-in): the tenant's own
    # imagery (name, address, credit) and the OS map key. In the ETag's hash below, so a new key or address is seen at once.
    tenant["imagery"] = config.imagery_settings(conversions)
    tenant["os_maps_key"] = config.os_maps_key()
    # 9 Nov 2026 (v2.1 2.1-11b): how the organisation counts a lorry coming and going (counting.py) — the bar, the shared
    # sections and the council view print in it; in the ETag's hash, so a Config change is seen at once
    import counting
    tenant["counting"] = counting.words()
    # the tenant's names for its team slots, so the map shows "North Team", not an id
    # 23 Oct 2026: an unnamed team is "<team word> n" (taxonomy.team_name), never its id
    team_rows = [{"id": r["id"], "label": taxonomy.team_name(r["id"])}
                 for r in taxonomy.list_ipts(active_only=False)]
    words = hashlib.sha1(json.dumps({"tenant": tenant, "teams": team_rows}, sort_keys=True, ensure_ascii=False,
                                    default=str).encode("utf-8")).hexdigest()[:12]
    tag = '"' + str(stamp or "none") + "-" + words + '"'
    if request.headers.get("if-none-match") == tag:
        return Response(status_code=304, headers={"ETag": tag})
    row = tenant_package.get_overlay_row() if stamp else None
    doc = {}
    if row:
        try:
            doc = json.loads(row["value"])
        except Exception:
            doc = {}
    doc["tenant"] = tenant
    doc["teams"] = team_rows
    return Response(content=json.dumps(doc, ensure_ascii=False), media_type="application/json",
                    headers={"ETag": tag, "Cache-Control": "no-cache"})


@app.put("/api/admin/overlay")
def put_overlay(body: dict, token: Optional[str] = None):
    """Store (or replace) the tenant's map overlay. See map/overlay.js for the shape."""
    _check_admin(token)
    res = tenant_package.set_overlay(body, by="admin")
    if not res["ok"]:
        raise HTTPException(400, "; ".join(res["problems"]))
    return {"ok": True}


@app.get("/api/admin/tenant/status")
def tenant_status(token: Optional[str] = None):
    """Is this tenant empty (importable), and how many rows does each table hold?"""
    _check_admin(token)
    counts = {}
    for t in tenant_package.ORDER:
        try:
            counts[t] = db.query(f"SELECT COUNT(*) AS n FROM {t} WHERE tenant_id = ?",
                                 (db.current_tenant(),))[0]["n"]
        except Exception:
            counts[t] = None
    return {"tenant_id": db.current_tenant(), "empty": tenant_package.is_empty(),
            "counts": counts, "tenant": config.tenant_settings(conversions)}


@app.get("/api/admin/tenant/export")
def tenant_export(token: Optional[str] = None):
    """
    The whole current tenant as one JSON document — every tenanted table including
    baked geometry, and the config rows (factors, costing, overlay). Download it, keep
    it, import it into an empty tenant elsewhere. tenant_package.py has the format.
    """
    _check_admin(token)
    pkg = tenant_package.export_tenant(app_version="modus-g2")
    name = f"wayscope-organisation-{db.current_tenant()}-{pkg['exported_at'][:10]}.json"
    return Response(content=json.dumps(pkg, ensure_ascii=False), media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@app.post("/api/admin/tenant/import")
def tenant_import(body: dict, replace: int = 0, token: Optional[str] = None):
    """
    Import a package into the CURRENT tenant. Refused unless the tenant is empty —
    pass replace=1 to wipe it first. Whole-tenant, not a merge. Baked geometry in the
    package is kept, so the routes need no re-bake; routes without geometry read
    UNBAKED until the network is baked here.
    """
    _check_admin(token)
    # 23 Nov 2026 (the "Working" list, Q8): the re-import is a job for as long as its request runs. Its row is not
    # package data, so the import does not wipe its own line; a refused or rolled-back import leaves no line.
    try:
        with working.held("import", by=_by()) as job:
            res = tenant_package.import_tenant(body, replace=bool(replace))
            job.done()
    except working.Busy as b:
        raise HTTPException(working.BUSY_STATUS, b.sentence)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except HTTPException:
        raise
    except Exception as e:
        # 29 Sep 2026: the first import on Render died inside the transaction (a
        # Postgres type mismatch) and the caller saw a bare "Internal Server Error";
        # the reason was only in the Render log. The import is rolled back whole, so
        # name the error here — the admin who holds the token is the one who has to
        # fix the package or the schema.
        raise HTTPException(500, f"import failed and was rolled back: {type(e).__name__}: {e}")
    config.invalidate()
    return res


@app.get("/api/routes/analysis-batch")
def routes_analysis_batch(route_ids: Optional[str] = None, profile: Optional[str] = None):
    """
    Primary-option haul-cycle figures for many routes at once, keyed route_id -> profile.

    This exists so the dashboard can stop computing its own cycle time. It had
    `round / 45 km/h + (12 + 8) / 60` against the backend's real HERE leg durations and
    per-vehicle turnaround, and the two disagreed by up to 47% on speed alone and 125% on
    turnaround for an Artic Flatbed. Converging them by making the dashboard call the
    backend is the point; a per-route request for every route on screen was the only
    reason not to, and this removes it.

    Only alt_index 0 is returned — the primary route, which is what a forecast's distance
    follows. Routes with no baked geometry are simply absent from the result rather than
    present with zeros; a caller must show that as 'not baked', not as nothing moving.
    """
    ids = [r.strip() for r in (route_ids or "").split(",") if r.strip()]
    if not ids:
        ids = [r["id"] for r in db.query(
            "SELECT id FROM routes WHERE tenant_id = ? ORDER BY id",
            (db.current_tenant(),))]

    profs = [profile] if profile else None
    out, missing = {}, []
    for rid in ids:
        res = network.route_analysis(rid, profiles=profs)
        rows = [r for r in res.get("rows", []) if r.get("alt_index") == 0]
        if not rows:
            missing.append(rid)
            continue
        out[rid] = {r["profile"]: r for r in rows}

    return {"analysis": out, "not_baked": missing,
            "planning": conversions.load_factors().get("planning", {}),
            "count": len(out)}


@app.get("/api/locations/geojson")
def locations_geojson():
    return network.locations_geojson()


@app.post("/api/admin/bake-routes")
def bake_routes(profile: str = network.DEFAULT_PROFILE,
                limit: int = Query(25, ge=1, le=60),
                legs: Optional[str] = None,
                token: Optional[str] = None,
                job: Optional[str] = None):
    """
    Compute + cache HERE truck geometry for a batch of routes. Call repeatedly
    until 'remaining' is 0. Protected by ADMIN_TOKEN — and refused when that env var is
    unset (12 Oct 2026, C11): a bake spends HERE calls, so it is never open.

    'limit' counts legs rather than routes — each leg is one HERE call. Pass
    legs='loaded' to skip the unladen return and halve the call count.

    17 Oct 2026: each call also stops starting legs after network.BAKE_BUDGET_S seconds,
    so it answers well inside Render's request limit (Route all used to 502 on most batches).
    """
    _check_admin(token)
    want = tuple(l.strip() for l in legs.split(",") if l.strip() in network.LEGS) if legs else network.LEGS
    # 23 Nov 2026 (the "Working" list): `job` is the row the page started (Route all, or a zone's re-route). A batch of
    # the job already running is never refused; any other long job running refuses it in the one sentence.
    row = _work_batch(("route_all", "zone_reroute"), job)
    return _work_after(row, network.bake_batch(profile=profile, limit=limit, legs=want or network.LEGS,
                                               budget_s=network.BAKE_BUDGET_S))


@app.post("/api/admin/clear-geometry")
def clear_geometry(profile: Optional[str] = None, leg: Optional[str] = None,
                   route_id: Optional[str] = None, token: Optional[str] = None):
    """
    Clear cached geometry (a profile and/or leg and/or route, or all) for re-baking.

    ⚠️ `route_id` narrows this to one route and is what makes "drop this vehicle from
    this route" possible; without it the only delete was network-wide. Every parameter
    is optional and omitting all three still means ALL geometry for the tenant, which is
    what "Clear all routes" wants -- so a caller that means one route must say so.
    """
    _check_admin(token)
    network.clear_geometry(profile, leg=leg, route_id=route_id)
    return {"status": "cleared", "profile": profile or "all", "leg": leg or "all",
            "route_id": route_id or "all"}


class LocationIn(BaseModel):
    name: str
    role: str = "both"                     # 'origin' | 'destination' | 'both'
    materials: List[str] = []              # legacy: kept in sync with supplies
    supplies: List[str] = []               # categories an origin/both can provide
    receives: List[str] = []               # categories a destination/both can accept
    lat: float
    lon: float
    loc_type: Optional[str] = None
    # access/egress gate — the point HERE actually routes to when it differs from the
    # marker. Null (or omitted) means no gate surveyed yet; routing uses lat/lon.
    gate_lat: Optional[float] = None
    gate_lon: Optional[float] = None
    # operator / free-text detail. Salvaged out of a1_data.js, where the quarry operator
    # was the only copy anywhere, and editable in the Locations panel since.
    vendor: Optional[str] = None
    detail: Optional[str] = None
    # 14 Oct 2026 (bundle G, W8): the site's CLP cap, lorry visits a day; written only when sent
    clp_cap_per_day: Optional[float] = None
    # 16 Oct 2026 (CLOCS v5 C3): the site's rules for drivers, printed on the route sheet; written only when sent
    site_rules: Optional[str] = None
    # 28 Oct 2026 (simulation v2): the speed on the site's internal roads, km/h; written only when sent
    site_speed_kph: Optional[float] = None
    # 29 Oct 2026 (task 3c): a holding area's own fields (type "Holding area" only) and a site's holding area;
    # each written only when sent
    holding_spaces: Optional[int] = None
    holding_call: Optional[int] = None
    holding_exempt: Optional[List[str]] = None
    holding_id: Optional[str] = None


def _fields_set(model):
    """Which fields the client actually sent (pydantic v1 and v2 spell this differently)."""
    return getattr(model, "model_fields_set", None) or getattr(model, "__fields_set__", set())


def _check_admin(token):
    """
    Every /api/admin/* call and every write to master data. 403 unless the supplied token
    matches ADMIN_TOKEN.

    12 Oct 2026 — C11 closed: with NO ADMIN_TOKEN configured this REFUSES. Until then the
    check only ran when a token was configured, so an unset token opened every admin
    endpoint — the one place the product failed open while gate.py failed closed on an
    unset MAP_PASSWORD.
    A deployment whose ADMIN_TOKEN has gone missing now loses its admin surface, never its
    data — the same choice access.resolve() makes for the access codes.
    """
    # G3 (14 Oct 2026, D53): a signed-in ADMIN LOGIN passes without the token, so a Config save is
    # attributed to a person. Never the shared ADMIN_CODE (via "code"): that boundary is unchanged.
    acc = access.current()
    if acc and acc.get("via") == "login" and acc.get("role") == "admin":
        return
    admin_token = os.getenv("ADMIN_TOKEN", "").strip()
    if not admin_token:
        raise HTTPException(403, "admin access is not configured — set ADMIN_TOKEN")
    # bytes, not str (12 Oct 2026): hmac.compare_digest raises TypeError on a str holding a
    # non-ASCII character, so ?token=é answered 500 instead of 403
    if not token or not hmac.compare_digest(admin_token.encode("utf-8"), str(token).strip().encode("utf-8")):
        raise HTTPException(403, "bad or missing admin token")


@app.post("/api/admin/locations")
def create_location(body: LocationIn, token: Optional[str] = None):
    _check_admin(token)
    sent = set(_fields_set(body))
    cp = (network.clp_cap_problem(body.clp_cap_per_day) or network.sheet_text_problem(body.site_rules, "the site rules")
          or network.site_speed_problem(body.site_speed_kph)
          or holding.problem_fields(body.holding_spaces, body.holding_call, body.holding_exempt, given=sent)
          or holding.problem_calls_through(None, body.holding_id))
    if cp:
        raise HTTPException(400, cp)
    hold_given = {"holding_spaces", "holding_call", "holding_exempt"} & sent
    if hold_given and network.canonical_loc_type(body.loc_type) != holding.TYPE:
        raise HTTPException(400, "the spaces, called forward and the vehicles belong to a holding area")
    if body.holding_id is not None and network.canonical_loc_type(body.loc_type) == holding.TYPE:
        raise HTTPException(400, "a holding area does not call off through another")
    out = network.create_location(body.name, body.role, body.materials, body.lat, body.lon,
                                  body.loc_type, supplies=body.supplies, receives=body.receives,
                                  gate_lat=body.gate_lat, gate_lon=body.gate_lon,
                                  vendor=body.vendor, detail=body.detail)
    if body.clp_cap_per_day is not None and out.get("id"):
        network.set_clp_cap(out["id"], body.clp_cap_per_day)
    if body.site_rules is not None and out.get("id"):
        network.set_site_rules(out["id"], body.site_rules)
    if body.site_speed_kph is not None and out.get("id"):
        network.set_site_speed(out["id"], body.site_speed_kph)
    # 29 Oct 2026 (task 3c)
    if hold_given and out.get("id"):
        r = holding.set_holding(out["id"], hold_given, spaces=body.holding_spaces, call=body.holding_call,
                                exempt=body.holding_exempt)
        if r.get("error"):
            raise HTTPException(400, r["error"])
    if body.holding_id is not None and out.get("id"):
        r = holding.set_calls_through(out["id"], body.holding_id)
        if r.get("error"):
            raise HTTPException(400, r["error"])
    return out


@app.put("/api/admin/locations/{location_id}")
def update_location(location_id: str, body: LocationIn, token: Optional[str] = None):
    _check_admin(token)
    # only touch the gate if the client mentioned it — otherwise a caller that doesn't
    # know about gates (or an older client) would silently wipe one that was set
    gate_given = bool({"gate_lat", "gate_lon"} & set(_fields_set(body)))
    meta_given = bool({"vendor", "detail"} & set(_fields_set(body)))
    # 14 Oct 2026 (W8): the CLP cap only when the client sent it, so an older client cannot blank it
    clp_given = "clp_cap_per_day" in set(_fields_set(body))
    if clp_given:
        cp = network.clp_cap_problem(body.clp_cap_per_day)
        if cp:
            raise HTTPException(400, cp)
    # 16 Oct 2026 (CLOCS v5 C3): the site rules only when sent, the same rule as the cap
    rules_given = "site_rules" in set(_fields_set(body))
    if rules_given:
        rp = network.sheet_text_problem(body.site_rules, "the site rules")
        if rp:
            raise HTTPException(400, rp)
    # 28 Oct 2026 (simulation v2): the site speed only when sent, the same rule
    speed_given = "site_speed_kph" in set(_fields_set(body))
    if speed_given:
        sp = network.site_speed_problem(body.site_speed_kph)
        if sp:
            raise HTTPException(400, sp)
    # 29 Oct 2026 (task 3c): the holding area's fields and a site's holding area, only when sent
    sent = set(_fields_set(body))
    hold_given = {"holding_spaces", "holding_call", "holding_exempt"} & sent
    calls_given = "holding_id" in sent
    if hold_given:
        hp = holding.problem_fields(body.holding_spaces, body.holding_call, body.holding_exempt, given=sent)
        if hp:
            raise HTTPException(400, hp)
    if calls_given:
        hp = holding.problem_calls_through(location_id, body.holding_id)
        if hp:
            raise HTTPException(400, hp)
    out = network.update_location(location_id, body.name, body.role, body.materials,
                                  body.lat, body.lon, body.loc_type,
                                  supplies=body.supplies, receives=body.receives,
                                  gate_lat=body.gate_lat, gate_lon=body.gate_lon,
                                  gate_given=gate_given,
                                  vendor=body.vendor, detail=body.detail,
                                  meta_given=meta_given)
    if clp_given and not (isinstance(out, dict) and out.get("error")):
        network.set_clp_cap(location_id, body.clp_cap_per_day)
    if rules_given and not (isinstance(out, dict) and out.get("error")):
        network.set_site_rules(location_id, body.site_rules)
    if speed_given and not (isinstance(out, dict) and out.get("error")):
        network.set_site_speed(location_id, body.site_speed_kph)
    if hold_given and not (isinstance(out, dict) and out.get("error")):
        r = holding.set_holding(location_id, hold_given, spaces=body.holding_spaces, call=body.holding_call,
                                exempt=body.holding_exempt)
        if r.get("error"):
            raise HTTPException(400, r["error"])
    if calls_given and not (isinstance(out, dict) and out.get("error")):
        r = holding.set_calls_through(location_id, body.holding_id)
        if r.get("error"):
            raise HTTPException(400, r["error"])
    return out


@app.delete("/api/admin/locations/{location_id}")
def delete_location(location_id: str, token: Optional[str] = None):
    _check_admin(token)
    return network.delete_location(location_id)


# ------------------------------------------------------------------ Phase 5a: gates
#
# The gate endpoints are admin-only for the same reason Locations and Zones are: a gate
# moves where HERE routes to, so writing one invalidates cached geometry and spends
# calls on the re-bake. ⚠️ ADMIN_TOKEN is set on Render (verified 2026-08-28), but the
# LOGINS dict in the frontend is still client-side with plaintext passwords, so this is
# an API boundary and not yet a user-permission one. Phase 6.
class GateIn(BaseModel):
    location_id: str
    name: str
    lat: float
    lon: float
    direction: str = "both"                 # 'access' | 'egress' | 'both'
    # B3: induction is per gate and applies to whatever arrives. No per-vehicle
    # override — offered and declined; the fix if it ever matters is a nullable
    # column plus a COALESCE, not a rebuild.
    safety_minutes: Optional[float] = None
    # B5(c): the FLAT fallback, used only where no drawn haul road already carries
    # these minutes in route_geometry.duration_hr. See network.INTERNAL_TRAVEL_SOURCES.
    internal_travel_minutes: Optional[float] = None
    is_default: bool = False
    active: bool = True
    note: Optional[str] = None
    gate_id: Optional[str] = None
    # 14 Oct 2026 (bundle G, W17): when the gate is open (HH:MM, and seven on/off flags Monday first)
    open_from: Optional[str] = None
    open_to: Optional[str] = None
    open_days: Optional[str] = None
    # 16 Oct 2026: the haul road drawn from the public road to this gate (a zone id); None = none
    access_zone_id: Optional[str] = None
    # 17 Oct 2026: the gate's shut windows during the day, [{from, to}] (gate_hours.shut_problem); None or [] = none.
    # Also the stored text ('08:30-09:15,12:00-12:30') or a list of 'HH:MM-HH:MM': any other shape is refused in words
    shut_windows: Optional[Union[List[dict], List[str], str]] = None
    # 28 Oct 2026 (simulation v2): closed for a period, ISO dates inclusive (both or neither)
    closed_from: Optional[str] = None
    closed_to: Optional[str] = None


class GatePatch(BaseModel):
    name: Optional[str] = None
    lat: Optional[float] = None
    lon: Optional[float] = None
    direction: Optional[str] = None
    safety_minutes: Optional[float] = None
    internal_travel_minutes: Optional[float] = None
    is_default: Optional[bool] = None
    active: Optional[bool] = None
    note: Optional[str] = None
    open_from: Optional[str] = None
    open_to: Optional[str] = None
    open_days: Optional[str] = None
    access_zone_id: Optional[str] = None
    shut_windows: Optional[Union[List[dict], List[str], str]] = None
    closed_from: Optional[str] = None
    closed_to: Optional[str] = None


class RouteGatesIn(BaseModel):
    origin_gate_id: Optional[str] = None
    dest_gate_id: Optional[str] = None


class SiteAreaIn(BaseModel):
    """28 Oct 2026 (simulation v2): an area inside a site (site_areas.py). geometry = a GeoJSON Point or Polygon."""
    location_id: str
    name: str
    activity: str = "unload"                 # 'unload' | 'load' | 'wash'
    materials: List[str] = []                # material categories the area takes ([] = any)
    vehicles: List[str] = []                 # vehicle keys ([] = any)
    service_minutes: Optional[float] = None  # blank = the vehicle's own loading / unloading minutes
    bays: int = 1
    level: Optional[str] = None
    geometry: Optional[dict] = None
    seq: int = 0
    active: bool = True
    note: Optional[str] = None
    area_id: Optional[str] = None


class SiteAreaPatch(BaseModel):
    name: Optional[str] = None
    activity: Optional[str] = None
    materials: Optional[List[str]] = None
    vehicles: Optional[List[str]] = None
    service_minutes: Optional[float] = None
    bays: Optional[int] = None
    level: Optional[str] = None
    geometry: Optional[dict] = None
    seq: Optional[int] = None
    active: Optional[bool] = None
    note: Optional[str] = None


class PourIn(BaseModel):
    """29 Oct 2026 (task 3a): one concrete pour on a ready-mixed concrete line (pours.py)."""
    route_id: str
    discipline: str = ""
    section_id: str = ""
    pour_date: str                           # YYYY-MM-DD
    start: str                               # HH:MM, the first mixer discharging
    m3: float
    rate_m3h: float
    mixers_booked: Optional[int] = None      # blank = enough
    washout_min: Optional[float] = None      # blank = not counted
    place: Optional[str] = None
    method: Optional[str] = None
    status: str = "planned"
    note: Optional[str] = None


class PourPatch(BaseModel):
    pour_date: Optional[str] = None
    start: Optional[str] = None
    m3: Optional[float] = None
    rate_m3h: Optional[float] = None
    mixers_booked: Optional[int] = None
    washout_min: Optional[float] = None
    place: Optional[str] = None
    method: Optional[str] = None
    status: Optional[str] = None
    note: Optional[str] = None


def _pour_line_access(route_id, pour_date, discipline, section_id):
    """A pour's line must be visible to the caller (a team its own lines; planners and admins every line). 404 as
    _require_line: a team must not learn that another team's line exists."""
    import datetime as _dt
    try:
        d = _dt.date.fromisoformat(str(pour_date))
    except ValueError:
        raise HTTPException(400, "The pour needs a date.")
    return _require_line(route_id, pours.month_of(d), discipline, section_id)


@app.get("/api/pours")
def list_pours_ep(from_date: Optional[str] = None, to_date: Optional[str] = None):
    """29 Oct 2026 (task 3a): every pour this caller may see, with its figures and flags (Plan -> Pours)."""
    acc = _require_access()
    return _staff_json("pours", {"from": from_date, "to": to_date},
                       lambda: pours.page(acc, from_date, to_date), acc)


@app.get("/api/pours/lines")
def pour_lines():
    """The lines a pour can go on (m³ lines whose vehicle carries an m³ load), for the Add pour form."""
    acc = _require_access()
    return {"lines": pours.line_choices(acc)}


@app.get("/api/pours/preview")
def preview_pour_ep(route_id: str, pour_date: str, start: str, m3: float, rate_m3h: float, discipline: str = "",
                    section_id: str = "", mixers_booked: Optional[int] = None, washout_min: Optional[float] = None,
                    exclude_id: Optional[str] = None):
    """The figures of a pour as the Pours form is typed: nothing saved. The line must be visible to the caller."""
    _pour_line_access(route_id, pour_date, discipline, section_id)
    out = pours.preview({"route_id": route_id, "discipline": discipline, "section_id": section_id,
                         "pour_date": pour_date, "start": start, "m3": m3, "rate_m3h": rate_m3h,
                         "mixers_booked": mixers_booked, "washout_min": washout_min}, conversions.load_factors(),
                        exclude_id=exclude_id)
    if out.get("error"):
        raise HTTPException(400, out["error"])
    return out


@app.post("/api/pours")
def create_pour_ep(body: PourIn):
    _pour_line_access(body.route_id, body.pour_date, body.discipline, body.section_id)
    out = pours.create_pour(body.dict() if hasattr(body, "dict") else body.model_dump(), conversions.load_factors(),
                            by=_by(None))
    if out.get("error"):
        raise HTTPException(400, out["error"])
    return pours.decorate([out])[0]


@app.patch("/api/pours/{pour_id}")
def update_pour_ep(pour_id: str, body: PourPatch):
    cur = pours.get_pour(pour_id)
    if not cur:
        _require_access()
        raise HTTPException(404, "No such pour.")
    _pour_line_access(cur["route_id"], cur["pour_date"], cur["discipline"], cur["section_id"])
    sent = set(_fields_set(body))
    if "pour_date" in sent:
        # moving a pour to another month keeps it on its line: that month must hold the line, and it must be visible
        _pour_line_access(cur["route_id"], body.pour_date, cur["discipline"], cur["section_id"])
    out = pours.update_pour(pour_id, {k: getattr(body, k) for k in sent}, conversions.load_factors(), by=_by(None))
    if out.get("error"):
        raise HTTPException(400, out["error"])
    return pours.decorate([out])[0]


@app.delete("/api/pours/{pour_id}")
def delete_pour_ep(pour_id: str):
    cur = pours.get_pour(pour_id)
    if not cur:
        _require_access()
        raise HTTPException(404, "No such pour.")
    _pour_line_access(cur["route_id"], cur["pour_date"], cur["discipline"], cur["section_id"])
    return pours.delete_pour(pour_id)


@app.get("/api/holding")
def holding_summary():
    """29 Oct 2026 (task 3c): every holding area with its sites, and which routes call off (holding.summary). Any
    signed-in code: the Locations and Routes pages, the Simulation."""
    _require_access()
    return holding.summary()


@app.get("/api/site-areas")
def list_site_areas(location_id: Optional[str] = None, include_inactive: bool = True):
    """28 Oct 2026 (simulation v2): the areas inside the sites. Any signed-in code (the Locations page and the simulation)."""
    _require_access()
    return {"areas": site_areas.list_areas(location_id, include_inactive=include_inactive)}


@app.post("/api/admin/site-areas")
def create_site_area(body: SiteAreaIn, token: Optional[str] = None):
    _check_admin(token)
    out = site_areas.create_area(body.location_id, body.name, activity=body.activity, materials=body.materials,
                                 vehicles=body.vehicles, service_minutes=body.service_minutes, bays=body.bays,
                                 level=body.level, geometry=body.geometry, seq=body.seq, active=body.active,
                                 note=body.note, area_id=body.area_id)
    if out.get("error"):
        raise HTTPException(400, out["error"])
    return out


@app.patch("/api/admin/site-areas/{area_id}")
def update_site_area(area_id: str, body: SiteAreaPatch, token: Optional[str] = None):
    _check_admin(token)
    sent = set(_fields_set(body))
    out = site_areas.update_area(area_id, **{k: getattr(body, k) for k in sent})
    if out.get("error"):
        raise HTTPException(404 if out["error"] == "area not found" else 400, out["error"])
    return out


@app.delete("/api/admin/site-areas/{area_id}")
def delete_site_area(area_id: str, token: Optional[str] = None):
    _check_admin(token)
    out = site_areas.delete_area(area_id)
    if out.get("error"):
        raise HTTPException(404, out["error"])
    return out


# ---- 31 Oct 2026 (task 4c PR 1): site layouts ------------------------------------------------------------------------ #
class SiteLayoutPhaseIn(BaseModel):
    name: Optional[str] = None
    month_from: Optional[str] = None
    month_to: Optional[str] = None
    version: Optional[int] = None


class SiteLayoutThingsIn(BaseModel):
    version: int
    features: Optional[dict] = None


class SiteLayoutPlaceIn(BaseModel):
    import_id: str
    choices: Optional[dict] = None
    points: Optional[List[dict]] = None
    place_anyway: bool = False
    keep_colours: bool = False
    where: str = "new"
    phase: Optional[dict] = None
    version: Optional[int] = None


def _layout_call(fn, *a):
    try:
        return fn(*a)
    except site_layouts.Problem as e:
        raise HTTPException(409 if str(e) == site_layouts.STALE else 400, str(e))
    except site_layout_import.Refused as e:
        raise HTTPException(400, str(e))


@app.get("/api/site-layouts/styles")
def site_layout_styles_ep(request: Request = None):
    """The one style table: the lines, areas, symbols (SVG), layers and the import table's choices. Staff: a code or
    login, or the staff gate cookie (the public map sends no header); the map password's cookie is 401."""
    if not _staff_request(request):
        raise HTTPException(401, "sign in — the site layouts are for staff")
    return site_layout_styles.payload()


@app.get("/api/site-layouts/summary")
def site_layout_summary():
    """{location id: {phases, things}} for every site with a layout (the Locations list)."""
    _require_access()
    return {"sites": site_layouts.summary()}


@app.get("/api/locations/{location_id}/site-layout")
def get_site_layout(location_id: str):
    """A site's layout: its phases with their things and the drawings brought in. Signed in."""
    _require_access()
    lay = site_layouts.get(location_id)
    if lay:
        made = works_from_layout.by_phase()           # 8 Nov 2026 (task 2.1-12): the works area each phase made
        for ph in lay["phases"]:
            ph["works_area"] = made.get(ph["id"])
    return {"layout": lay, "ready": site_layout_import.grid_ready()}


def _layout_sheet(location_id, phase, page, scale, style):
    """4c PR 5: the site layout sheet's plan (site_layout_paper.sheet) or a 422 in words. Planner or admin."""
    _require_approver()
    sk = _export_style(style)
    try:
        return site_layout_paper.sheet(location_id, phase or None, page, scale, sk)
    except site_layout_paper.SheetError as e:
        raise HTTPException(422, str(e))


def _layout_sheet_file(S, ext):
    tail = f"-1-{S['denom']}" if S.get("denom") else ""
    safe = re.sub(r"[^A-Za-z0-9]+", "-", f"{S['location_id']} {S['phase']['name']}").strip("-")[:60]
    return f"site-layout-{safe}-{S['page']}{tail}.{ext}"


@app.get("/api/locations/{location_id}/site-layout/sheet")
def site_layout_sheet_info(location_id: str, phase: Optional[str] = None):
    """What the Print panel offers for a phase: the pages, each page's fitted scale, the scales and map styles. Nothing
    drawn, no map fetched. Planner or admin."""
    out = {"pages": [], "scales": list(site_layout_paper.SCALES), "styles": list(basemap.STYLES),
           "style": site_layout_paper.DEFAULT_STYLE}
    for pg in site_layout_paper.PAGES:
        S = _layout_sheet(location_id, phase, pg, None, None)
        out["pages"].append({"key": pg, "name": S["spec"]["name"], "fitted": S["denom"]})
    return out


def _layout_sheet_bytes(location_id, phase, page, scale, style, png):
    """The sheet drawn ALONE (heavy_reads.solo, the drawing reads' name: both hold ezdxf / pyproj-sized memory)."""
    S = _layout_sheet(location_id, phase, page, scale, style)
    with heavy_reads.solo("site-layout-read", busy=lambda: HTTPException(
            503, "Another site layout is being drawn. Try again in a minute.", headers={"Retry-After": "30"})):
        try:
            data = site_layout_paper.build_pdf(S)
            if png:
                data = site_layout_paper.build_png(data)
        except RuntimeError as e:
            raise HTTPException(503, str(e))
    return S, data


@app.get("/api/locations/{location_id}/site-layout/sheet.pdf")
def site_layout_sheet_pdf(location_id: str, phase: Optional[str] = None, page: str = "a3",
                          scale: Optional[str] = None, style: Optional[str] = None):
    """One phase of a site's layout as one landscape page (A3 or A4), at its stated scale when printed at 100 %:
    `scale` = the N of 1:N (site_layout_paper.SCALES) or blank = fitted; `style` = light | streets | outdoors | aerial
    (blank = streets). Security / CCTV symbols ARE printed: staff only. Stores nothing."""
    from fastapi.responses import Response
    S, data = _layout_sheet_bytes(location_id, phase, page, scale, style, False)
    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{_layout_sheet_file(S, "pdf")}"',
                             "Cache-Control": "no-store"})


@app.get("/api/locations/{location_id}/site-layout/sheet.png")
def site_layout_sheet_png(location_id: str, phase: Optional[str] = None, page: str = "a3",
                          scale: Optional[str] = None, style: Optional[str] = None):
    """The same sheet as a PNG at 200 dpi for a Word document: the PDF page rasterised, so the two never differ."""
    from fastapi.responses import Response
    S, data = _layout_sheet_bytes(location_id, phase, page, scale, style, True)
    return Response(content=data, media_type="image/png",
                    headers={"Content-Disposition": f'attachment; filename="{_layout_sheet_file(S, "png")}"',
                             "Cache-Control": "no-store"})


@app.get("/api/site-layouts/map")
def site_layouts_map(month: Optional[str] = None, request: Request = None):
    """The staff Route map's "Site layouts" layer: every site's phases that apply in `month` ('YYYY-MM', default this
    month) as one FeatureCollection. STAFF ONLY: the map password's cookie and no credential get 401."""
    if not _staff_request(request):
        raise HTTPException(401, "sign in — the site layouts are for staff")
    if month and not site_layouts.MONTH_RE.match(month):
        raise HTTPException(400, "month must be YYYY-MM")
    return site_layouts.for_map(month or None)


@app.post("/api/site-layouts/read")
async def read_site_layout_file(request: Request, location_id: str, name: str, grid: str = "auto"):
    """Read an uploaded drawing (the raw file as the body, at most 10 MB) and hold it for the place step: the report,
    the "in the file -> becomes" rows, the survey points, the gate check. Saves nothing. Planner or admin. Read ALONE
    (heavy_reads.solo): ezdxf / pyproj on a big drawing take memory, and live has 512 MB."""
    _require_approver()
    try:
        if int(request.headers.get("content-length") or 0) > site_layout_import.MAX_BYTES:
            raise HTTPException(413, "This file is over 10 MB. Send the logistics layers only.")
    except ValueError:
        pass
    buf = bytearray()
    async for chunk in request.stream():
        buf.extend(chunk)
        if len(buf) > site_layout_import.MAX_BYTES:
            raise HTTPException(413, "This file is over 10 MB. Send the logistics layers only.")
    data = bytes(buf)
    del buf
    with heavy_reads.solo("site-layout-read", busy=lambda: HTTPException(
            503, "Another drawing is being read. Try again in a minute.", headers={"Retry-After": "30"})):
        try:
            return _layout_call(site_layouts.read_file, location_id, data, name, grid, _by(None))
        except site_layout_import.AskGrid as e:
            return {"ask_grid": str(e)}


@app.get("/api/site-layouts/fit")
def site_layout_fit(location_id: str, import_id: str, pts: str = ""):
    """The survey-point fit from the points placed so far (`pts` = NAME:lon,lat;NAME:lon,lat): turn, scale, each
    point's miss and the gate check. Nothing saved. Planner or admin."""
    _require_approver()
    points = []
    for part in (pts or "").split(";"):
        nm, _, ll = part.partition(":")
        xy = ll.split(",")
        if nm and len(xy) == 2:
            try:
                points.append({"name": nm.strip(), "lon": float(xy[0]), "lat": float(xy[1])})
            except ValueError:
                pass
    return _layout_call(site_layouts.fit_preview, location_id, import_id, points)


@app.post("/api/locations/{location_id}/site-layout/place")
def place_site_layout(location_id: str, body: SiteLayoutPlaceIn):
    """Place a held drawing on a new phase (or the one named in `where`), each row of the table as chosen; the choices
    are kept for the organisation's next drawing; the import is logged. Planner or admin; one audited write."""
    _require_approver()
    d = body.dict() if hasattr(body, "dict") else body.model_dump()
    return _layout_call(site_layouts.place, location_id, d, _by(None))


@app.post("/api/locations/{location_id}/site-layout/phases")
def add_site_layout_phase(location_id: str, body: SiteLayoutPhaseIn):
    """A new empty phase (the layout is made with it). Planner or admin."""
    _require_approver()
    d = body.dict() if hasattr(body, "dict") else body.model_dump()
    pid = _layout_call(site_layouts.add_phase, location_id, d, _by(None))
    return {"phase_id": pid, "layout": site_layouts.get(location_id)}


class SiteLayoutPublicIn(BaseModel):
    public: bool
    version: int


@app.patch("/api/locations/{location_id}/site-layout")
def set_site_layout_public(location_id: str, body: SiteLayoutPublicIn):
    """31 Oct 2026 (task 4c PR 4): "Show on the public map" on or off (planners and admins). Carries the layout's
    version: 409 when someone else changed it first."""
    _require_approver()
    return {"layout": _layout_call(site_layouts.set_public, location_id,
                                   {"public": body.public, "version": body.version}, _by(None))}


#: 31 Oct 2026 (task 4c PR 4): one kept public read a month (read_cache), until the next write
SITE_LAYOUTS_PUBLIC_CACHE = "site-layouts/public|"


@app.get("/api/public/site-layouts")
def public_site_layouts(month: Optional[str] = None):
    """
    31 Oct 2026 (task 4c PR 4): the PUBLIC map's site layouts — only layouts with "Show on the public map" on, the
    phase in force in `month` ('YYYY-MM', default this month), each thing through site_layouts.public_thing (an
    allow-list: the security / CCTV symbols, the drawing's file name and anything not named there never leave the
    server), and the style table without the private symbols. Behind the map gate like all of /api/public/. Kept in
    memory per month until the next write.
    """
    import datetime as _dt
    if month and not site_layouts.MONTH_RE.match(month):
        raise HTTPException(400, "month must be YYYY-MM")
    month = month or _dt.date.today().strftime("%Y-%m")

    def build():
        out = site_layouts.for_public_map(month)
        out["styles"] = site_layout_styles.public_payload()
        return read_cache.json_bytes(out)

    body = read_cache.cached(SITE_LAYOUTS_PUBLIC_CACHE + month, month, build)
    return Response(content=body, media_type="application/json")


@app.patch("/api/site-layouts/phases/{phase_id}")
def edit_site_layout_phase(phase_id: str, body: SiteLayoutPhaseIn):
    """Rename a phase or set its months. Carries the phase's version: 409 when someone else saved first."""
    _require_approver()
    sent = set(_fields_set(body))
    d = {k: getattr(body, k) for k in sent}
    return _layout_call(site_layouts.edit_phase, phase_id, d, _by(None))


@app.put("/api/site-layouts/phases/{phase_id}/features")
def save_site_layout_things(phase_id: str, body: SiteLayoutThingsIn):
    """Replace a phase's things (each checked against the style table). 409 when someone else saved first."""
    _require_approver()
    return _layout_call(site_layouts.save_things, phase_id, {"version": body.version, "features": body.features or {}},
                        _by(None))


@app.post("/api/site-layouts/phases/{phase_id}/copy")
def copy_site_layout_phase(phase_id: str):
    """Copy a phase to a NEW phase of the same layout (every thing; " (copy)" after the name; no months). Planner or
    admin; one audited write (4c PR 2)."""
    _require_approver()
    return {"phase": _layout_call(site_layouts.copy_phase, phase_id, _by(None))}


@app.delete("/api/site-layouts/phases/{phase_id}")
def delete_site_layout_phase(phase_id: str, version: int):
    """Delete a phase (and the pictures pinned on it alone). Carries its version: 409 when someone else saved first."""
    _require_approver()
    return _layout_call(site_layouts.delete_phase, phase_id, version)


# ---- 31 Oct 2026 (task 4c PR 3): pictures and PDF pages pinned by their four corners. STAFF ONLY: no public read ever
# carries a picture, its id or its address (test_site_layout_pictures reads every /api/public/ answer).
@app.post("/api/locations/{location_id}/site-layout/pictures")
async def add_site_layout_picture(request: Request, location_id: str, name: str, page: int = 1,
                                  scale: Optional[str] = None, clear: Optional[str] = None,
                                  phase_id: Optional[str] = None, every: bool = False,
                                  lon: Optional[float] = None, lat: Optional[float] = None):
    """Pin a PNG, JPG or one page of a PDF (the raw file as the body, at most 10 MB) on a site's layout, north up on
    (lon, lat) or the site: at its true size when a PDF's scale (1:`scale`) is given, else 150 m wide. Planner or admin.
    The picture is made ONCE here (a PDF page drawn, cut to 4,096 dots a side, white made see-through when asked) and
    only that is kept. Made ALONE under the drawing reads' name (heavy_reads.solo): live has 512 MB."""
    _require_approver()
    too_big = "This file is over 10 MB."
    try:
        if int(request.headers.get("content-length") or 0) > site_layout_pictures.MAX_BYTES:
            raise HTTPException(413, too_big)
    except ValueError:
        pass
    buf = bytearray()
    async for chunk in request.stream():
        buf.extend(chunk)
        if len(buf) > site_layout_pictures.MAX_BYTES:
            raise HTTPException(413, too_big)
    data = bytes(buf)
    del buf
    opts = {"page": page, "scale": scale, "phase_id": phase_id, "every": every,
            "clear": None if clear in (None, "") else str(clear).lower() in ("1", "true", "yes", "on"),
            "centre": [lon, lat] if lon is not None and lat is not None else None}
    with heavy_reads.solo("site-layout-read", busy=lambda: HTTPException(
            503, "Another drawing or picture is being read. Try again in a minute.", headers={"Retry-After": "30"})):
        out = _layout_call(site_layout_pictures.add, location_id, data, name, opts, _by(None))
    del data
    _audit_write(request, request.url.path, "POST", 200, None)
    return out


class SiteLayoutPictureIn(BaseModel):
    version: int
    corners: Optional[list] = None
    opacity: Optional[float] = None
    name: Optional[str] = None
    phase_id: Optional[str] = None
    every: Optional[bool] = None
    on_sheet: Optional[bool] = None   # 31 Oct 2026 (task 4c PR 5): "Print under the layout"


@app.patch("/api/site-layouts/pictures/{picture_id}")
def edit_site_layout_picture(picture_id: str, body: SiteLayoutPictureIn):
    """Move a picture's corners, set its opacity, rename it, give it a phase / every phase or tick it for the sheet.
    Carries its version: 409
    when someone else saved first. Planner or admin."""
    _require_approver()
    sent = set(_fields_set(body))
    d = {k: getattr(body, k) for k in sent}
    d["version"] = body.version
    return {"picture": _layout_call(site_layout_pictures.edit, picture_id, d, _by(None))}


@app.delete("/api/site-layouts/pictures/{picture_id}")
def delete_site_layout_picture(picture_id: str, version: int):
    """Delete a pinned picture. Carries its version: 409 when someone else saved first. Planner or admin."""
    _require_approver()
    return _layout_call(site_layout_pictures.delete, picture_id, version)


@app.get("/api/site-layouts/pictures/{picture_id}/image")
def site_layout_picture_image(picture_id: str, request: Request = None):
    """A pinned picture's image (PNG or JPEG). STAFF ONLY: a code or login, or the staff gate cookie (the map's image
    source sends cookies, not the code header); the map password's cookie and no credential get 401. Kept by the browser
    for this person only (`private`); the address carries when it was added (the image never changes after that, so a
    moved picture keeps its copy, and a new picture under a re-used id is a new address)."""
    if not _staff_request(request):
        raise HTTPException(401, "sign in — the site layouts are for staff")
    try:
        mime, data, stamp = site_layout_pictures.image(picture_id)
    except site_layout_pictures.Problem as e:
        raise HTTPException(404, str(e))
    etag = f'"{picture_id}-{stamp}"'
    head = {"Cache-Control": "private, max-age=86400", "ETag": etag}
    if request is not None and (request.headers.get("if-none-match") or "") == etag:
        return Response(status_code=304, headers=head)
    return Response(content=data, media_type=mime, headers=head)


@app.get("/api/gates")
def list_gates(location_id: Optional[str] = None, include_inactive: bool = True):
    """Readable without a token — the map and the route panels need it, and a gate
    coordinate is no more sensitive than the location marker already published."""
    return {"gates": gates.list_gates(location_id, include_inactive=include_inactive)}


@app.get("/api/gates/arrivals")
def gate_arrivals_month(month: Optional[int] = None):
    """
    11 Oct 2026 — lorries a day at each gate for one month, every team summed: laden arrivals at the
    destination's entry gate plus empty arrivals (coming to load) at the origin's entry gate, approved
    lines only, ÷ working days; the average gap is the gate's open minutes ÷ arrivals (its hours, else the
    default gate hours, less the no-delivery bands and its shut windows; 17 Oct 2026), flagged red only
    when it is shorter than the gate's typed check-in. Any signed-in code; a team code gets the totals
    and the team names, never another team's figure (gate_arrivals.arrivals masks per_team from acc).
    Reads only. No hourly peak exists in the data, so every figure says "if arrivals are spread evenly".
    """
    acc = _require_access()
    if month is None:
        import datetime as _dt
        month = max(1, min(MONTH_COUNT, weeks.month_index_of(_dt.date.today())))
    if not (1 <= int(month) <= MONTH_COUNT):
        raise HTTPException(400, f"month must be 1..{MONTH_COUNT}")
    return _staff_json("gates/arrivals", {"month": int(month)}, lambda: _gate_arrivals_build(int(month), acc), acc)


def _gate_arrivals_build(month, acc):
    factors = conversions.load_factors()
    wd = _working_days(factors)
    out = gate_arrivals.arrivals(int(month), acc, factors=factors, working_days=wd)
    # 16 Oct 2026 (S3): the busiest clock hour at each gate, from the simulation's average day (sim.py, the one engine;
    # no pour, the gates as typed). Never fails the panel: a day that cannot be simulated adds nothing.
    b = sim.busiest(int(month), acc, factors, wd, out)
    for g in out.get("gates") or []:
        g["busiest_hour"] = (b.get("gates") or {}).get(g["gate_id"])
    out["busiest_note"] = b.get("note")
    out["busiest_detail"] = b.get("detail")   # 10 Nov 2026 (U5): the specifics the "i" box prints
    out["busiest_loads"] = b.get("loads")
    out["holding"] = b.get("holding") or []        # 29 Oct 2026 (task 3c): a row a holding area under the gates
    return out


@app.get("/api/forecast-weeks/lorry-plan/sheet")
def forecast_week_lorry_plan_sheet(day: str, view: str = "chained", bucket: str = "commit", yard: str = None,
                                   vehicle: str = None, lorry: int = None):
    """
    25 Nov 2026 (the Look-ahead rethink, card 4): the Driver sheet as data, the same pages, words and "Take care on this
    route" blocks the PDF prints (lorry_plan.driver_pages, which build_pdf draws), so the screen can show a lorry's sheet
    under its row. Scoped like the Lorry plan (any staff code or login; a team sees its own lines). Stored data only:
    nothing is fetched or written. `yard`, `vehicle` and `lorry` narrow it as the download does.
    """
    import lorry_plan
    data = _lorry_plan_data(bucket)
    try:
        return lorry_plan.driver_pages(data, view, day, yard=yard, vehicle=vehicle, lorry=lorry)
    except lorry_plan.PlanError as e:
        raise HTTPException(400, str(e))


#: 27 Nov 2026 (claude/route-pieces; the route lines plan's Q6, Q8, Q12 and Q16, John's "Yes, all as recommended" of
#: 26 Nov): where each stored option of a leg differs from the line in use, by ONE rule on the server (route_pieces.py),
#: and what lies along the line in use as one list in metres from A. Nothing reads them yet: the pages keep their own
#: rules until a visible task, with its own mockup, moves them on. The public read carries only what the public map is
#: already sent (route_pieces.PUBLIC_WHATS); one kept copy a route and leg, until the next write.
ROUTE_PIECES_PUBLIC = "public/route-pieces"
ROUTE_LEGS = ("loaded", "return")


def _pieces_day(day):
    import datetime as _dt
    if not day:
        return _dt.date.today()
    try:
        return _dt.date.fromisoformat(str(day)[:10])
    except ValueError:
        raise HTTPException(400, "day must be YYYY-MM-DD")


@app.get("/api/routes/{route_id}/along")
def route_along(route_id: str, leg: str = "loaded", profile: Optional[str] = None, day: Optional[str] = None):
    """
    27 Nov 2026 (claude/route-pieces). One route, one leg (`loaded` | `return`), one lorry type (`profile`; default the
    public map's own choice): the line in use on `day` (YYYY-MM-DD, default today) and, as ONE list in metres from A,
    the limits the lorry is at or over, the schools, hospitals and health centres beside it, the cycle-route crossings,
    the collision evidence's numbered stretches, the haul-road stretches, and where each dated diversion and busy-hours
    road leaves and rejoins it; with every stored option's pieces against it (route_pieces.along). Any staff login or
    code; a team sees its own team's routes only (another's is a 404). Stored data only, kept until the next write.
    """
    import collisions
    import route_pieces
    acc = _require_access()
    if leg not in ROUTE_LEGS:
        raise HTTPException(400, "leg must be loaded or return")
    d = _pieces_day(day)
    try:
        collisions._route_row(route_id, acc)
    except collisions.EvidenceError:
        raise HTTPException(404, "no such route")
    prof = route_pieces.lorry_for(route_id, profile)
    if not prof:
        raise HTTPException(404, "no line of this route for that lorry type")
    return _staff_json("routes/along", {"route": route_id, "leg": leg, "profile": prof, "day": d.isoformat()},
                       lambda: route_pieces.along(route_id, prof, leg, d), acc)


@app.get("/api/public/route-pieces")
def public_route_pieces(route: str, leg: str = "loaded", profile: Optional[str] = None):
    """
    27 Nov 2026 (claude/route-pieces). The public map's share of one leg (route_pieces.public): every stored option
    against option 0 with where it leaves and rejoins and the stretches that differ in metres along both lines (a
    diversion with its dates, a busy-hours road with its hours), the haul-road stretches, and the limits the public
    map's own collection already lists for this route. Behind the map gate like the rest of /api/public/; one kept copy
    a route, leg and lorry type until the next write.
    """
    import route_pieces
    if leg not in ROUTE_LEGS:
        raise HTTPException(400, "leg must be loaded or return")
    if not db.query("SELECT id FROM routes WHERE tenant_id = ? AND id = ?", (db.current_tenant(), route)):
        raise HTTPException(404, "no such route")
    prof = route_pieces.lorry_for(route, profile)
    if not prof:
        raise HTTPException(404, "no line of this route for that lorry type")

    def build():
        with _heavy("route-pieces"):
            return _json_body(route_pieces.public(route, leg, prof))
    body = read_cache.cached(f"{ROUTE_PIECES_PUBLIC}|{route}|{leg}|{prof}", (MONTH_COUNT,), build)
    return Response(content=body, media_type="application/json")


#: 17 Nov 2026 (John: "Yes, add it"): the rule's table reads nothing of the caller (route_best.table takes a day only), so
#: ONE copy is kept for every staff caller, not one a role and team as _staff_json's default scope would keep, and the
#: warm-up builds today's (read_cache.WARMERS["best_option"]: after start-up, once writes go quiet, at the day's turn).
#: On live the first card after a deploy, a write or midnight waited 29 to 35 s for it; a planner's or a team's first
#: card waited again although an admin's copy was already held.
BEST_SCOPE = {"role": "staff", "ipt": None}


def _best_table(d):
    """The best-option rule over every route for day `d`: one kept build for every staff caller, until the next write."""
    import route_best
    return _staff_json("route-options/best", {"day": d.isoformat()}, lambda: route_best.table(d), BEST_SCOPE)


#: 17 Nov 2026 (frontier check, Idea 2; John: F3 "yes"): while the table is NOT held (the minutes after any write, until
#: the warm-up has built it again) a card works out its OWN route and shows it, instead of waiting for every route. On
#: live one route cost 5.6 to 6.8 s against 29 to 37 s for all 50. ONE slot: the route last asked for, kept until the
#: next write or the next route, so opening many routes cannot push the Dashboard's reads out of the store.
BEST_ONE = STAFF_CACHE + "route-options/best-one|staff"


def _best_table_held(d):
    """Today's table if it is held now (read_cache.peek builds nothing), else None."""
    import datetime as _dt
    return read_cache.peek(_staff_name("route-options/best", {"day": d.isoformat()}, BEST_SCOPE),
                           _dt.date.today().isoformat())


def _best_one(route_id, d):
    """One route's answer worked out on its own read of the rule (route_best.card_answer), in the card's shape; None
    for a route that is not here. Never stale: kept only until the next write, like every kept read."""
    import route_best
    return read_cache.cached(BEST_ONE, (d.isoformat(), route_id),
                             lambda: route_best.card_answer(route_id, route_best.Context(day=d)))


def _warm_best():
    """Today's table, as the card's read asks for it. Registered LAST: the Dashboard's and the public map's reads first."""
    import datetime as _dt
    _best_table(_dt.date.today())


read_cache.WARMERS["best_option"] = _warm_best


@app.get("/api/admin/route-options/best")
def route_options_best(day: Optional[str] = None, token: Optional[str] = None):
    """
    16 Nov 2026 (step 1a of the best-option idea, John's decisions of 16 Nov): the best-option rule (route_best.py) run
    over every route for one day (default today; `day` = YYYY-MM-DD): a table of each route's answer and every option's
    heads, counts, percentages, why and what ruled it out, with the thresholds used (starting values John sets on this
    table). Read only, no outside call; admin, like the comparison it builds on: it feeds a study, not a screen.
    One `pre` for every route (route_best.Context, network.prefetch_analysis_geometry); kept until the next write.
    """
    _check_admin(token)
    import datetime as _dt
    try:
        d = _dt.date.fromisoformat(day.strip()) if day else _dt.date.today()
    except ValueError:
        raise HTTPException(400, "day must be YYYY-MM-DD")
    return _best_table(d)


@app.get("/api/routes/{route_id}/best-option")
def route_best_option(route_id: str):
    """
    16 Nov 2026 (step 1b, John's yes to the third draft: notes route-best-option-mockup-1116): ONE route's best-option
    answer for today, for the card on Data -> Routes. Q8: one kept build of the rule over every route (the same build
    and key as the admin table), sliced to this route. 17 Nov 2026 (frontier check, Idea 2): while that build is not
    held the route is worked out on its own (_best_one), so the first card after a write waits for one route, not all.
    Read only, no outside call; any staff login (a reviewer session is refused by _require_access).
    Returns {day, checks, thresholds, route} where route is route_best.evaluate()'s dict, or 404.
    """
    acc = _require_access()        # the wall: a reviewer session or no sign-in is refused; the table is the same for all
    import datetime as _dt
    d = _dt.date.today()
    t = _best_table_held(d)     # 17 Nov 2026: one copy for every staff caller, warmed (BEST_SCOPE); never built here
    if t is None:
        # 17 Nov 2026 (frontier check, Idea 2): not held, so this route is answered first; the warm-up builds the rest
        one = _best_one(route_id, d)
        if one is None:
            raise HTTPException(404, "no such route")
        return one
    r = next((x for x in (t.get("routes") or []) if x.get("route") == route_id), None)
    if r is None:
        raise HTTPException(404, "no such route")
    return {"day": t.get("day"), "checks": t.get("checks"), "thresholds": t.get("thresholds"), "route": r}


@app.get("/api/route-choices/record")
def route_choices_record():
    """
    17 Nov 2026 (best option step 3, John's yes to the third draft: notes route-choices-record-mockup-1117): the
    Dashboard's "Route choices" fold. Every route choice kept (Make primary, a busy-hours road), a trip's figures saved
    on the day, the planned and so-far sums, the two collision counts, and how many routes are on a dated diversion.
    Kept until the next write (route_record.record runs its sync first: a row a re-route ended, R013's take-in). Any
    staff login (a reviewer session is refused by _require_access); the figures are scheme-wide, like the carbon total.
    """
    acc = _require_access()
    import route_record
    return _staff_json("route-choices/record", {}, route_record.record, acc)


@app.get("/api/route-choices/record.xlsx")
def route_choices_record_xlsx():
    """17 Nov 2026 (Q7): the record as a spreadsheet, a row a choice with its before and after as saved on the day."""
    acc = _require_access()
    import route_record
    from fastapi.responses import Response
    R = _staff_json("route-choices/record", {}, route_record.record, acc)
    try:
        data = route_record.build_xlsx(R)
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    return Response(content=data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{route_record.file_name(R)}"',
                             "Cache-Control": "no-store"})


@app.get("/api/gates/queue-months")
def gate_queue_months():
    """
    11 Nov 2026 (CLOCS idea C-I1): the months with a gate at the 85 % step or over (gate_arrivals.queue_months), so the
    Dashboard's Gate arrivals can point at the next queue. Reads only; kept until the next write. Any signed-in code,
    like the panel (no team figure in the reply).
    """
    acc = _require_access()

    def build():
        factors = conversions.load_factors()
        return gate_arrivals.queue_months(acc, factors, _working_days(factors), MONTH_COUNT)
    return _staff_json("gates/queue-months", {}, build, acc)


@app.get("/api/sim/day")
def sim_day(month: Optional[int] = None, hours: Optional[List[str]] = Query(None),
            check_in: Optional[List[str]] = Query(None), bands: Optional[str] = None,
            pour_gate: Optional[str] = None, pour_start: Optional[str] = None, pour_m3: Optional[str] = None,
            pour_m3_per_load: Optional[str] = None, pour_rate: Optional[str] = None, legs: Optional[str] = None,
            scale: Optional[str] = None, week: Optional[str] = None, date: Optional[str] = None,
            site_speed: Optional[List[str]] = Query(None), service: Optional[List[str]] = Query(None),
            bays: Optional[List[str]] = Query(None), wash: Optional[str] = None,
            arrivals: Optional[str] = None, rush_share: Optional[str] = None, rush_minutes: Optional[str] = None,
            planned: Optional[str] = None, holding: Optional[str] = None,
            holding_call: Optional[List[str]] = Query(None), holding_spaces: Optional[List[str]] = Query(None)):
    """
    16 Oct 2026 (S3) — the haulage simulation: an average working day of one month at every gate, lorry by lorry
    (sim.py; the example the user approved on 16 Oct is its spec). Whole loads per line, each gate's arrivals spread
    evenly over its open hours less the no-delivery bands and its shut windows (D59), an optional concrete pour as a
    burst, one lane at each
    gate, the busiest hour, the bottleneck (D85), the minutes lost, late check-ins (D89). The scenario is these query
    parameters and nothing else: no write, nothing saved, no link (D86). Any signed-in code, like the Gate arrivals
    panel; a team code sees other teams' lines by route only. `legs=1` adds each route's line for the drawing.
    400 in words for a scenario that cannot be simulated (a window past midnight, D93; a pour past midnight).
    28 Oct 2026 (v2): `scale` month (default) | week (`week` commit | next) | day (`date` YYYY-MM-DD, a weekday of
    the Look-ahead's two weeks); the sites' station chains in every reply; `site_speed`, `service`, `bays`, `wash`
    as the sites' what-ifs (on screen only, like the rest).
    29 Oct 2026: `arrivals=even|rush` with `rush_share` (1–100 %) and `rush_minutes` (5–240) — the morning rush, a
    what-if where part of each gate's lorries come in its first open minutes (sim.place); on screen only.
    29 Oct 2026 (task 3a): on the day scale the date's planned pours are simulated as planned; `planned=off` leaves them out.
    """
    acc = _require_access()
    scale = (scale or "month").strip().lower()
    if scale not in ("month", "week", "day"):
        raise HTTPException(400, "scale must be month, week or day")
    if month is None:
        import datetime as _dt
        month = max(1, min(MONTH_COUNT, weeks.month_index_of(_dt.date.today())))
    if not (1 <= int(month) <= MONTH_COUNT):
        raise HTTPException(400, f"month must be 1..{MONTH_COUNT}")
    factors = conversions.load_factors()
    try:
        sc = sim.scenario_from_query(site_speed=site_speed, service=service, bays=bays, wash=wash,
                                     hours=hours, check_in=check_in, bands=bands, pour_gate=pour_gate,
                                     pour_start=pour_start, pour_m3=pour_m3, pour_m3_per_load=pour_m3_per_load,
                                     pour_rate=pour_rate, arrivals=arrivals, rush_share=rush_share, rush_minutes=rush_minutes,
                                     holding=holding, holding_call=holding_call, holding_spaces=holding_spaces,
                                     planned=planned)
        return sim.day(int(month), acc, factors=factors, working_days=_working_days(factors), scenario=sc,
                       send_lines=str(legs or "").lower() in ("1", "true", "yes"),
                       scale=scale, bucket=(week or "commit"), date=date)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/sim/busiest-month")
def sim_busiest_month():
    """
    9 Nov 2026 (UI critique finding 9, decision 7): the month the Simulation page opens on, the programme's busiest by
    approved lorry loads (sim.busiest_month). One read, kept until the next write. Any signed-in code.
    """
    acc = _require_access()
    return _staff_json("sim/busiest-month", {}, lambda: {"busiest": sim.busiest_month(conversions.load_factors())}, acc)


@app.get("/api/clp/monitoring")
def clp_monitoring(month: Optional[int] = None):
    """
    14 Oct 2026 (bundle G, W7) — the CLP monitoring charts for one month and the months around it
    (clp.monitoring): routes and sites against their caps, movements by vehicle type and Euro class,
    movements and lorry distance by council, all-in carbon per load and per tonne against the
    target, and the trips the agreed decisions avoid. Any signed-in code; a team code gets its own
    lines for the vehicle, carbon and trip charts and the scheme's for the caps and councils (the
    public map's figures). Each chart says what is missing when it has no data. Reads only.
    """
    acc = _require_access()
    if month is None:
        import datetime as _dt
        month = max(1, min(MONTH_COUNT, weeks.month_index_of(_dt.date.today())))
    if not (1 <= int(month) <= MONTH_COUNT):
        raise HTTPException(400, f"month must be 1..{MONTH_COUNT}")
    return _staff_json("clp/monitoring", {"month": int(month)}, lambda: _clp_monitoring_build(int(month), acc), acc)


def _clp_monitoring_build(month, acc):
    factors = conversions.load_factors()
    return clp.monitoring(int(month), acc, factors=factors, working_days=_working_days(factors))


def _clp_pack_reply(month):
    _require_access()
    if month is None or not (1 <= int(month) <= MONTH_COUNT):
        raise HTTPException(400, f"month must be 1..{MONTH_COUNT}")
    # 29 Oct 2026 (F1 follow-up): the CLP monitoring reply kept in memory (the Dashboard's own read), not worked out
    # again; on live it took 6.5-7.9 s before the pack's own cached PDF was even reached. The builders only read it.
    return clp_monitoring(month=int(month))


@app.get("/api/clp/pack.pdf")
def clp_pack_pdf(month: Optional[int] = None):
    """14 Oct 2026 (bundle G, W10) — the CLP pack for a month as a PDF: exactly the CLP monitoring charts that have
    data (the same reply as /api/clp/monitoring), the rest named with what they need; the demo notice on every page."""
    m = _clp_pack_reply(month)
    try:
        data = _staff_bytes("clp/pack.pdf", {"month": int(month)}, lambda: clp_pack.build_pdf(m))
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{clp_pack.file_name(m, "pdf")}"'})


@app.get("/api/clp/pack.xlsx")
def clp_pack_xlsx(month: Optional[int] = None):
    """14 Oct 2026 (bundle G, W10) — the CLP pack for a month as an XLSX: About, then one sheet a chart with data."""
    m = _clp_pack_reply(month)
    try:
        data = clp_pack.build_xlsx(m)
    except RuntimeError as e:
        raise HTTPException(503, str(e))
    return Response(content=data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{clp_pack.file_name(m, "xlsx")}"'})


def _clp_area_month(month):
    """31 Oct 2026: one month of the councils as the public map's every-month read keeps it (read_cache, warmed),
    so the CLP document does not work it out again; None when it cannot be had (the caller then reads it)."""
    try:
        packed = json.loads(read_cache.cached(AREAS_MONTHS_CACHE, _areas_months_key(), _areas_months_build))
        return areas.unpack_month(packed, month)
    except Exception:                                        # noqa: BLE001  no council boundaries, no working days
        return None


@app.get("/api/clp/document.docx")
def clp_document_docx(locations: Optional[str] = None, impact: Optional[str] = None):
    """30 Oct 2026 (task 4a, PR 1) — the outline Construction Logistics Plan as a Word file for one location or a set
    (`locations` = ids, comma-separated): every figure Wayscope holds filled in, a yellow "To complete" wherever only a
    person can write, a dated snapshot. Planner or admin. `impact` = higher (default) or medium picks §5's checklist.
    422 for no location, an unknown one or an unknown impact. Kept until the next write, like the CLP pack.
    PR 2: the charts, the three plans per site (the basemap) and §2.3 / §2.4 from the stored layers; built ALONE
    (heavy_reads.solo, 31 Oct: one at a time, outside the public slots; one memory line, a 503 in words while another
    is being made), and not kept when a plan was drawn without its basemap."""
    acc = _require_approver()
    ids = [x.strip() for x in str(locations or "").split(",") if x.strip()]
    imp = (impact or "higher").strip().lower()
    if imp not in clp_doc.IMPACT:
        raise HTTPException(422, "impact must be higher or medium")
    factors = conversions.load_factors()
    try:
        data = clp_doc.gather(ids, factors=factors, working_days=_working_days(factors), layers=False)
    except ValueError as e:
        raise HTTPException(422, str(e))
    misses = basemap.MISSES[0]
    body = _staff_bytes("clp/document.docx", {"locations": ids, "impact": imp}, lambda: _clp_build(data, imp, acc),
                        acc=acc, keep=lambda: basemap.MISSES[0] == misses)
    return _docx_reply(body, clp_doc.file_name(data))


DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _docx_reply(body, name):
    return Response(content=body, media_type=DOCX_TYPE, headers={"Content-Disposition": f'attachment; filename="{name}"'})


def _clp_build(data, impact, acc):
    """The Word file for gather()'s data, built ALONE (31 Oct 2026: one at a time, outside the public map's slots; one
    build held a slot for minutes, and two at once doubled the memory); a second press is answered busy at once."""
    import clp_doc_layers
    with heavy_reads.solo("clp-document", busy=lambda: HTTPException(
            503, "Another CLP document is being made. Try again in a minute.", headers={"Retry-After": "60"})):
        data["layers"] = clp_doc_layers.gather(data, area_month=_clp_area_month)
        return clp_doc.build(data, impact=impact, acc=acc)


# ---- 31 Oct 2026 (task 4a, PR 3a): the CLPs as records (clp_records.py; mockup notes/clp-screens-mockup-1031/) ------- #
# A team login reads and edits ITS OWN team's CLPs only (another team's, or an every-team CLP, is a 404 like one that
# does not exist) and sends one for approval; a planner or an admin sees every CLP, makes one, approves it as Issue N
# (the Word file is kept) or asks for changes. Every write is in the audit trail (the middleware).
class ClpIn(BaseModel):
    name: Optional[str] = None
    location_ids: Optional[List[str]] = None
    team: Optional[str] = None
    impact: Optional[str] = None
    cover: Optional[dict] = None


class ClpNoteIn(BaseModel):
    note: Optional[str] = None
    task: Optional[dict] = None     # 31 Oct 2026 (PR 3b): Ask for changes may add its note as a task {"due": …}
    send_to: Optional[List[str]] = None     # PR 3c: Approve … and send the new issue to these reviewer groups
    show_to: Optional[str] = None           # PR 3c: a note shown to one reviewer group (PR 3d: = `group`)
    group: Optional[str] = None             # PR 3d: write in that client group's thread (planners and admins)


class ClpReviewSendIn(BaseModel):
    groups: List[str]
    issue_no: Optional[int] = None


def _fields_set_dict(model):
    """Only the fields the client sent, as a dict (a PATCH must not blank what it did not name)."""
    return {k: getattr(model, k) for k in _fields_set(model)}


def _clp_out(out):
    if out is None:
        raise HTTPException(404, "No such CLP.")
    if isinstance(out, dict) and out.get("error"):
        raise HTTPException(int(out.get("status") or 422), out["error"])
    return out


@app.get("/api/clp/documents")
def clp_documents_list():
    """Every CLP the caller may see (a team its own; a planner or an admin all, the ones sent for approval first)."""
    return clp_records.list_for(_require_access())


@app.get("/api/clp/plan-changed")
def clp_plan_changed():
    """
    11 Nov 2026 (card 3, John: yes): each issued CLP whose plan changed since its last issue, with the approve card's
    words. Read by the CLP list after it is drawn (the list stays quick); kept per role and team until the next write.
    """
    acc = _require_access()
    factors = conversions.load_factors()
    return _staff_json("clp/plan-changed", {}, lambda: clp_records.changed_since(acc, factors, _working_days(factors)), acc)


@app.post("/api/clp/documents")
def clp_documents_create(body: ClpIn):
    acc = _require_access()
    return _clp_out(clp_records.create(_fields_set_dict(body), acc))


@app.get("/api/clp/documents/{clp_id}")
def clp_documents_get(clp_id: str):
    return _clp_out(clp_records.get(clp_id, _require_access()))


@app.patch("/api/clp/documents/{clp_id}")
def clp_documents_update(clp_id: str, body: ClpIn):
    acc = _require_access()
    return _clp_out(clp_records.update(clp_id, _fields_set_dict(body), acc))


@app.delete("/api/clp/documents/{clp_id}")
def clp_documents_delete(clp_id: str):
    return _clp_out(clp_records.delete(clp_id, _require_access()))


@app.post("/api/clp/documents/{clp_id}/send")
def clp_documents_send(clp_id: str, body: ClpNoteIn):
    return _clp_out(clp_records.send(clp_id, body.note, _require_access()))


@app.post("/api/clp/documents/{clp_id}/changes")
def clp_documents_changes(clp_id: str, body: ClpNoteIn):
    return _clp_out(clp_records.ask_changes(clp_id, body.note, _require_access(),
                                            task=(body.task if "task" in _fields_set(body) else None)))


@app.get("/api/clp/documents/{clp_id}/approve-preview")
def clp_documents_preview(clp_id: str):
    acc = _require_access()
    factors = conversions.load_factors()
    return _clp_out(clp_records.preview(clp_id, acc, factors, _working_days(factors)))


@app.post("/api/clp/documents/{clp_id}/approve")
def clp_documents_approve(clp_id: str, body: ClpNoteIn):
    """Build the file as Issue N (alone, like every CLP build), keep it and record who and when."""
    acc = _require_access()
    factors = conversions.load_factors()
    out = _clp_out(clp_records.approve(clp_id, body.note, acc, factors, _working_days(factors),
                                       lambda data, rec: _clp_build(data, rec["impact"], acc)))
    if body.send_to:
        # PR 3c: the ticked groups get the issue just kept (the stored file; nothing more is built)
        out = dict(out, review_send=clp_reviews.send_issue(clp_id, None, body.send_to, acc, factors))
    return out


@app.get("/api/clp/documents/{clp_id}/review-send")
def clp_documents_review_options(clp_id: str):
    """What ⋯ → Send Issue N to reviewers… offers: the last issue and the live groups. Planners and admins."""
    return _clp_out(clp_reviews.send_options(clp_id, _require_access()))


@app.post("/api/clp/documents/{clp_id}/review-send")
def clp_documents_review_send(clp_id: str, body: ClpReviewSendIn):
    """⋯ → Send Issue N to reviewers…: an issued CLP (the stored file) to one or more client groups. Planners and admins."""
    acc = _require_access()
    return _clp_out(clp_reviews.send_issue(clp_id, body.issue_no, body.groups, acc))


@app.get("/api/clp/documents/{clp_id}/history")
def clp_documents_history(clp_id: str):
    return _clp_out(clp_records.history(clp_id, _require_access()))


@app.get("/api/clp/documents/{clp_id}/draft.docx")
def clp_documents_draft(clp_id: str):
    """The CLP as it stands, marked DRAFT on every page; kept until the next write, like the other CLP downloads."""
    acc = _require_access()
    factors = conversions.load_factors()
    try:
        rec, data = clp_records.draft_data(clp_id, acc, factors, _working_days(factors))
    except ValueError as e:
        raise HTTPException(422, str(e))
    if rec is None:
        raise HTTPException(404, "No such CLP.")
    misses = basemap.MISSES[0]

    def _build():
        out = _clp_build(data, rec["impact"], acc)
        clp_notes.keep_lines(rec["id"], data.get("todos"))   # PR 3b: the lines a task can start from (writes no version)
        return out
    body = _staff_bytes("clp/draft.docx", {"id": rec["id"], "reviews": clp_reviews.marker(rec["id"])}, _build, acc=acc,
                        keep=lambda: basemap.MISSES[0] == misses)
    return _docx_reply(body, clp_doc.file_name(data).replace(".docx", " DRAFT.docx"))


# ---- 31 Oct 2026 (task 4a, PR 3b): notes and tasks on each CLP (clp_notes.py; mockup notes/clp-notes-mockup-1031/) ---- #
# Anyone who can see the CLP reads, writes a note, adds a task and ticks one; its writer, a planner or an admin deletes a
# note or changes / deletes a task. Audited like every write, but a note ends no kept read (_CLP_NOTES_PATH, NO_DATA_TABLES).
_CLP_NOTES_PATH = re.compile(r"^/api/clp/documents/[^/]+/(notes|tasks)(/|$)")
#: 31 Oct 2026 (PR 3c): the client reviewers' writes (groups, logins, sends, comments, decisions) build no figure either
#: (clp_reviews' tables are NO_DATA_TABLES; a kept draft carries clp_reviews.marker() in its key instead)
_REVIEW_PATH = re.compile(r"^/api/(review/|admin/reviewer|clp/documents/[^/]+/review-send(/|$))")


class ClpTaskIn(BaseModel):
    words: Optional[str] = None
    due: Optional[str] = None
    from_line: Optional[str] = None
    from_note: Optional[str] = None         # PR 3c: Make a task from a client reviewer's comment
    group: Optional[str] = None             # PR 3d: a task in that client group's thread
    done: Optional[bool] = None
    model_config = {"extra": "allow"}


def _task_body(body):
    """Only what the client sent; `for` arrives as an extra field (a Python keyword)."""
    out = _fields_set_dict(body)
    extra = getattr(body, "model_extra", None) or getattr(body, "__pydantic_extra__", None) or {}
    if "for" in extra:
        out["for"] = extra["for"]
    return out


@app.get("/api/clp/documents/{clp_id}/notes")
def clp_notes_read(clp_id: str):
    acc = _require_access()
    return _clp_out(clp_notes.thread(clp_id, acc))


@app.post("/api/clp/documents/{clp_id}/notes")
def clp_notes_add(clp_id: str, body: ClpNoteIn):
    return _clp_out(clp_notes.add_note(clp_id, body.note, _require_access(), show_to=body.show_to, group=body.group))


@app.delete("/api/clp/documents/{clp_id}/notes/{item_id}")
def clp_notes_delete(clp_id: str, item_id: str):
    return _clp_out(clp_notes.remove(clp_id, item_id, _require_access()))


@app.post("/api/clp/documents/{clp_id}/tasks")
def clp_tasks_add(clp_id: str, body: ClpTaskIn):
    return _clp_out(clp_notes.add_task(clp_id, _task_body(body), _require_access()))


@app.patch("/api/clp/documents/{clp_id}/tasks/{task_id}")
def clp_tasks_change(clp_id: str, task_id: str, body: ClpTaskIn):
    return _clp_out(clp_notes.change_task(clp_id, task_id, _task_body(body), _require_access()))


@app.delete("/api/clp/documents/{clp_id}/tasks/{task_id}")
def clp_tasks_delete(clp_id: str, task_id: str):
    return _clp_out(clp_notes.remove(clp_id, task_id, _require_access()))


# ---- 31 Oct 2026 (task 4a PR 3c): the client reviewer's page (clp_reviews.py) --------------------------------------- #
# 🔴 THE WALL: these are the ONLY reads and writes a reviewer's session reaches. They take access.reviewer(), never
# access.current() (which is None for a reviewer, so every other guard refuses them), and look each CLP up through the
# group's sends: a CLP, a draft or an issue not sent to the group is a 404 like one that does not exist. Nothing here
# builds a file. Each write is audited by the middleware with the reviewer's name and group; a download here.
class ReviewCommentIn(BaseModel):
    words: str


class ReviewDecisionIn(BaseModel):
    issue_no: int
    decision: str
    words: Optional[str] = None


def _require_reviewer():
    rev = access.reviewer()
    if not rev:
        raise HTTPException(401, "Sign in first.")
    return rev


def _review_out(out):
    if out is None:
        raise HTTPException(404, "No such CLP.")
    if isinstance(out, dict) and out.get("error"):
        raise HTTPException(int(out.get("status") or 422), out["error"])
    return out


@app.get("/api/review/clps")
def review_clps():
    return _review_out(clp_reviews.list_for_reviewer(_require_reviewer()))


@app.get("/api/review/clps/{clp_id}")
def review_clp(clp_id: str):
    return _review_out(clp_reviews.clp_for_reviewer(clp_id, _require_reviewer()))


@app.get("/api/review/clps/{clp_id}/issues/{issue_no}.docx")
def review_clp_issue(clp_id: str, issue_no: int, request: Request = None):
    """The issue's Word file exactly as approved (the stored file)."""
    rev = _require_reviewer()
    got = clp_reviews.issue_file_for_reviewer(clp_id, issue_no, rev)
    if not got:
        raise HTTPException(404, "No such issue.")
    users.audit("review-download", acc=rev, method="GET", path=f"/api/review/clps/{clp_id}/issues/{issue_no}.docx",
                target=str(clp_id), status=200, ip=_client_ip(request))
    return _docx_reply(got[1], got[0])


@app.get("/api/review/clps/{clp_id}/issues/{issue_no}/signed")
def review_clp_signed(clp_id: str, issue_no: int, request: Request = None):
    """3 Dec 2026 (CLP builder T2, Q1): the signed copy of an issue SENT to the reviewer's group, through that group's
    sends only (the wall); the same 404 as an issue never sent."""
    rev = _require_reviewer()
    got = clp_files.signed_for_reviewer(clp_id, issue_no, rev)
    if not got:
        raise HTTPException(404, "No such issue.")
    users.audit("review-download", acc=rev, method="GET", path=f"/api/review/clps/{clp_id}/issues/{issue_no}/signed",
                target=str(clp_id), status=200, ip=_client_ip(request))
    return _clp_file_reply(got)


@app.post("/api/review/clps/{clp_id}/comments")
def review_clp_comment(clp_id: str, body: ReviewCommentIn):
    return _review_out(clp_reviews.comment(clp_id, body.words, _require_reviewer()))


class ReviewTaskIn(BaseModel):
    words: Optional[str] = None
    due: Optional[str] = None
    done: Optional[bool] = None
    model_config = {"extra": "allow"}


# PR 3d: the reviewer's tasks and deletes, in their group's thread only (clp_reviews.task / change_task / remove)
@app.post("/api/review/clps/{clp_id}/tasks")
def review_clp_task(clp_id: str, body: ReviewTaskIn):
    return _review_out(clp_reviews.task(clp_id, _task_body(body), _require_reviewer()))


@app.patch("/api/review/clps/{clp_id}/tasks/{task_id}")
def review_clp_task_change(clp_id: str, task_id: str, body: ReviewTaskIn):
    return _review_out(clp_reviews.change_task(clp_id, task_id, _task_body(body), _require_reviewer()))


@app.delete("/api/review/clps/{clp_id}/notes/{item_id}")
def review_clp_note_delete(clp_id: str, item_id: str):
    return _review_out(clp_reviews.remove(clp_id, item_id, _require_reviewer()))


@app.delete("/api/review/clps/{clp_id}/tasks/{task_id}")
def review_clp_task_delete(clp_id: str, task_id: str):
    return _review_out(clp_reviews.remove(clp_id, task_id, _require_reviewer()))


@app.post("/api/review/clps/{clp_id}/decision")
def review_clp_decision(clp_id: str, body: ReviewDecisionIn):
    return _review_out(clp_reviews.decide(clp_id, body.issue_no, body.decision, body.words, _require_reviewer()))


@app.get("/api/clp/documents/{clp_id}/issues/{issue_no}.docx")
def clp_documents_issue(clp_id: str, issue_no: int):
    """An approved issue's Word file exactly as approved."""
    got = clp_records.issue_file(clp_id, issue_no, _require_access())
    if not got:
        raise HTTPException(404, "No such issue.")
    return _docx_reply(got[1], got[0])


# ---- 3 Dec 2026 (CLP builder T2, clp_files.py): the signed copy beside an issue. Planners and admins only (a team, a
# reviewer and no sign-in get the same answers as for a CLP they cannot see). The file is the raw body (at most 10 MB),
# read in chunks and refused past the limit before it is all in memory; the add writes its OWN audit row
# (_CLP_FILE_UPLOAD_PATH) so the middleware does not keep the upload a second time.
def _clp_file_rec(clp_id):
    acc = _require_access()
    # D2 (the group session, 3 Dec 2026, Q15 "a team sees nothing"): a team gets the same 404 on every signed-copy
    # route, its own CLP included, as for a CLP it cannot see
    rec = clp_records._record(clp_id, acc) if clp_records.can_approve(acc) else None
    if not rec:
        raise HTTPException(404, "No such CLP.")
    return rec, acc


def _clp_file_reply(got):
    name, body, mime = got
    return Response(content=body, media_type=mime, headers={
        "Content-Disposition": clp_files.disposition(name), "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store"})


@app.post("/api/clp/documents/{clp_id}/issues/{issue_no}/signed")
async def clp_signed_add(request: Request, clp_id: str, issue_no: int, name: Optional[str] = None):
    """Keep the finished or signed copy (a PDF or a plain .docx, the raw body) beside Issue N: adds it, or replaces one
    the issue has not yet been sent with. Planner or admin."""
    rec, acc = _clp_file_rec(clp_id)
    too_big = clp_files.WORDS["size"]
    try:
        if int(request.headers.get("content-length") or 0) > clp_files.MAX_BYTES:
            raise HTTPException(413, too_big)
    except ValueError:
        pass
    buf = bytearray()
    async for chunk in request.stream():
        buf.extend(chunk)
        if len(buf) > clp_files.MAX_BYTES:
            raise HTTPException(413, too_big)
    size = len(buf)
    try:
        # review F2: the Word file's check and the write run in the thread pool, never on the event loop
        out = await asyncio.to_thread(clp_files.add_signed, rec, issue_no, bytes(buf), name, acc, _by(None))
    except clp_files.Problem as e:
        raise HTTPException(e.status, str(e))
    finally:
        del buf
    try:   # the file's size and name, never the file
        users.audit("write", acc=acc, method="POST", path=request.url.path, status=200,
                    detail={"query": dict(request.query_params), "body_bytes": size}, ip=_client_ip(request))
    except Exception as e:  # noqa: BLE001
        print(f"audit: POST {request.url.path} not recorded: {e.__class__.__name__}")
    return {"signed": out, "files_used": clp_files.used_bytes(), "files_max": clp_files.LIMITS["org_bytes"]}


@app.delete("/api/clp/documents/{clp_id}/issues/{issue_no}/signed")
def clp_signed_remove(clp_id: str, issue_no: int, request: Request = None):
    """Remove an issue's signed copy while the issue has not been sent to a client group. Planner or admin. The path is
    skipped by the middleware's audit (_CLP_FILE_UPLOAD_PATH), so the row is written here."""
    rec, acc = _clp_file_rec(clp_id)
    try:
        out = clp_files.remove_signed(rec, issue_no, acc)
    except clp_files.Problem as e:
        raise HTTPException(e.status, str(e))
    path = f"/api/clp/documents/{clp_id}/issues/{issue_no}/signed"
    try:
        users.audit("write", acc=acc, method="DELETE", path=path, status=200, ip=_client_ip(request))
    except Exception as e:  # noqa: BLE001
        print(f"audit: DELETE {path} not recorded: {e.__class__.__name__}")
    return out


@app.get("/api/clp/documents/{clp_id}/issues/{issue_no}/signed")
def clp_signed_download(clp_id: str, issue_no: int):
    """An issue's signed copy, named by Wayscope after the issue's own file. Planner or admin."""
    rec, _acc = _clp_file_rec(clp_id)
    got = clp_files.signed_file(rec["id"], issue_no)
    if not got:
        raise HTTPException(404, "No signed copy.")
    return _clp_file_reply(got)


@app.post("/api/admin/gates")
def create_gate(body: GateIn, token: Optional[str] = None):
    _check_admin(token)
    return gates.create_gate(body.location_id, body.name, body.lat, body.lon,
                             direction=body.direction,
                             safety_minutes=body.safety_minutes,
                             internal_travel_minutes=body.internal_travel_minutes,
                             is_default=body.is_default, active=body.active,
                             note=body.note, gate_id=body.gate_id,
                             open_from=body.open_from, open_to=body.open_to, open_days=body.open_days,
                             access_zone_id=body.access_zone_id, shut_windows=body.shut_windows,
                             closed_from=body.closed_from, closed_to=body.closed_to)


@app.patch("/api/admin/gates/{gate_id}")
def update_gate(gate_id: str, body: GatePatch, token: Optional[str] = None):
    _check_admin(token)
    # only the fields the client actually sent are written. A PATCH that toggles
    # `active` must not blank a safety time it knows nothing about — the same trap the
    # Locations PUT hit when a node drag started wiping salvaged vendor names.
    sent = set(_fields_set(body))
    fields = {k: getattr(body, k) for k in sent}
    before = gates.get_gate(gate_id)
    out = gates.update_gate(gate_id, **fields)
    if not out.get("error"):
        # moving a gate moves the point HERE routed to, so any cached geometry on a
        # route that uses it is stale. The re-bake is NOT run here — its cost is quoted
        # in the UI first, as zone and haul-road writes already do.
        # 17 Oct 2026 (review): the gate form sends every field on every save, so a field SENT is not a field CHANGED —
        # a planner typing a shut time was asked to re-route (and spend HERE calls) for nothing. Compared with the row
        # as it was; a gate that did not exist before keeps the old rule (anything sent counts).
        def changed(k):
            if k not in sent:
                return False
            if before.get("error"):
                return True
            a, b = before.get(k), out.get(k)
            if k in ("lat", "lon"):
                try:
                    return abs(float(a) - float(b)) > 1e-9
                except (TypeError, ValueError):
                    return a != b
            return (a or None) != (b or None)
        moved = any(changed(k) for k in ("lat", "lon", "direction", "active"))
        road = changed("access_zone_id")
        out["rebake_needed"] = moved or road
        out["routes_affected"] = gates.routes_using(gate_id) if moved else []
        # 16 Oct 2026: a new or cleared access road changes every route at the gate's location
        if road:
            out["routes_affected"] = sorted(set(out["routes_affected"]) | set(gates.routes_at_location(out["location_id"])))
    return out


@app.delete("/api/admin/gates/{gate_id}")
def delete_gate(gate_id: str, token: Optional[str] = None):
    _check_admin(token)
    return gates.delete_gate(gate_id)


@app.put("/api/admin/routes/{route_id}/gates")
def set_route_gates(route_id: str, body: RouteGatesIn, token: Optional[str] = None):
    _check_admin(token)
    sent = set(_fields_set(body))
    return gates.set_route_gates(route_id,
                                 origin_gate_id=body.origin_gate_id,
                                 dest_gate_id=body.dest_gate_id,
                                 origin_given="origin_gate_id" in sent,
                                 dest_given="dest_gate_id" in sent)


class RouteIn(BaseModel):
    origin_id: str
    dest_id: str
    material_category: Optional[str] = None
    route_id: Optional[str] = None          # optional manual id; auto R00n if blank
    ipt: Optional[str] = None


@app.post("/api/admin/routes")
def create_route(body: RouteIn, token: Optional[str] = None):
    _check_admin(token)
    return network.create_route(body.origin_id, body.dest_id, body.material_category,
                                route_id=body.route_id, ipt=body.ipt)


class RoutePatch(BaseModel):
    origin_id: Optional[str] = None
    dest_id: Optional[str] = None
    material_category: Optional[str] = None
    ipt: Optional[str] = None


@app.get("/api/admin/routes/{route_id}/impact")
def route_impact(route_id: str, token: Optional[str] = None):
    """What an endpoint edit would touch — forecasts, weeks, baked profiles, haul
    roads. Read before the edit so the UI can say it."""
    _check_admin(token)
    if not db.query("SELECT id FROM routes WHERE tenant_id = ? AND id = ?",
                    (db.current_tenant(), route_id)):
        raise HTTPException(404, "route not found")
    return network.route_edit_impact(route_id)


@app.patch("/api/admin/routes/{route_id}")
def update_route(route_id: str, body: RoutePatch, token: Optional[str] = None):
    """
    2.5b: edit a route in place. Only the fields the client actually sent are written.
    Moving an endpoint clears the baked geometry (profiles returned for the re-bake)
    and that end's gate selection; forecasts, weeks and haul links are left alone.
    """
    _check_admin(token)
    sent = set(_fields_set(body))
    res = network.update_route(route_id, origin_id=body.origin_id, dest_id=body.dest_id,
                               material_category=body.material_category, ipt=body.ipt,
                               given=sent)
    if res.get("error"):
        raise HTTPException(404 if res["error"] == "route not found" else 400, res["error"])
    return res


class RoutePlanning(BaseModel):
    max_vehicles_per_day: Optional[int] = None
    skip_holding: Optional[int] = None          # 29 Oct 2026 (task 3c): 1 = never calls off at a holding area
    rate_eur_per_load: Optional[float] = None
    rate_eur_per_t: Optional[float] = None
    rate_eur_per_km: Optional[float] = None
    km_basis: Optional[str] = None
    return_mode: Optional[str] = None           # 8 Nov 2026 (v2.1): empty | part | oneway; null = guessed from the route


@app.put("/api/admin/routes/{route_id}/planning")
def set_route_planning(route_id: str, body: RoutePlanning, token: Optional[str] = None):
    """
    Look-ahead v2 slices 3-5: the typed planning cap and the three contract rates on one
    route, plus the km basis they use. Only sent fields are written; a null clears.
    Never seeded. The cap is a flag on the Look-ahead, never a block.
    """
    _check_admin(token)
    sent = set(_fields_set(body))
    res = network.set_route_planning(route_id, sent, **{k: getattr(body, k) for k in sent})
    if res.get("error"):
        raise HTTPException(404 if res["error"] == "route not found" else 400, res["error"])
    return res


class RouteSheetText(BaseModel):
    route_reason: Optional[str] = None
    permitted_deviations: Optional[str] = None


@app.put("/api/admin/routes/{route_id}/sheet-text")
def set_route_sheet_text(route_id: str, body: RouteSheetText, token: Optional[str] = None):
    """
    16 Oct 2026 (CLOCS v5 C2): why this route was chosen and the diversions a driver may take, typed on one route,
    printed on its route sheet and the public map's route card. Only sent fields are written; a null or blank clears.
    At most network.SHEET_TEXT_MAX characters each; a longer text answers 400 and nothing is written.
    """
    _check_admin(token)
    sent = set(_fields_set(body))
    res = network.set_route_sheet_text(route_id, sent, **{k: getattr(body, k) for k in sent})
    if res.get("error"):
        raise HTTPException(404 if res["error"] == "route not found" else 400, res["error"])
    return res


@app.delete("/api/admin/routes/{route_id}")
def delete_route(route_id: str, token: Optional[str] = None):
    _check_admin(token)
    return network.delete_route(route_id)


@app.post("/api/admin/clear-routes")
def clear_routes(token: Optional[str] = None):
    _check_admin(token)
    _work_refuse("clear_routes")       # 24 Nov 2026: never under a long job (it would empty the routes a run is filling)
    return network.clear_routes()


# ------------------------------------------------------------------ diagnostics
@app.get("/api/admin/diagnostics/fuel-index")
def diagnostics_fuel_index(probe: bool = False, country: Optional[str] = None,
                           token: Optional[str] = None):
    """
    H1 (29 Sep 2026). What the diesel-index provider for the tenant's country (or
    `country=`) would fetch, and with probe=true what the live source actually returns:
    for GB the gov.uk content API document → the resolved CSV URL → the CSV's head and
    tail → the parsed row; for EU-27 the EuroOilWatch payload's bulletin date and label.
    ⚠️ gov.uk is not reachable from the build sandbox, so the DESNZ path has only ever
    run against fixtures — this endpoint is how the first real run is seen. Runs inline
    (15 s timeout), writes NOTHING: the stored row is untouched whatever comes back.
    """
    _check_admin(token)
    s = costing.settings(use_cache=False)
    c = fuel.norm_country(country or s["fuel"].get("country"))
    out = {"country": c, "no_country": c == fuel.NO_COUNTRY,
           "provider": fuel.provider_public(c), "stored": fuel.state(c),
           "urls": ([fuel.DESNZ_CONTENT_API] if (fuel.provider_for(c) or {}).get("key") == "desnz"
                    else [fuel.FEED_URL] if fuel.provider_for(c) else []),
           "probe": None,
           "unverified": ["gov.uk (DESNZ) has never been called from the build sandbox — "
                          "the CSV column names are matched by header TEXT and may need adjusting "
                          "after the first real run; read `probe.detail.csv_head`"]}
    if not probe:
        return out
    if not fuel.provider_for(c):
        out["probe"] = {"skipped": "no automatic series for this country — typed only"}
        return out
    try:
        res = fuel.fetch_and_parse(c, timeout=15)
        out["probe"] = {"ok": not res.get("error"), "parsed": {k: v for k, v in res.items() if k != "detail"},
                        "detail": res.get("detail")}
    except Exception as e:
        out["probe"] = {"ok": False, "error": f"{type(e).__name__}: {str(e)[:300]}"}
    return out


@app.get("/api/admin/diagnostics/factors")
def diagnostics_factors(token: Optional[str] = None):
    """
    How each vehicle profile resolves against factors.json. Read this first when the
    analysis table reports the same payload or CO2 for different vehicles — a profile
    with in_factors=false has fallen through to _default and every such profile will
    report identical figures.
    """
    _check_admin(token)
    return network.factors_diagnostics()


@app.get("/api/admin/diagnostics/route/{route_id}")
def diagnostics_route(route_id: str, profile: str = network.DEFAULT_PROFILE,
                      probe: bool = False, token: Optional[str] = None):
    """
    What is cached for a route, which coordinates it routes to (gate or marker), and
    optionally a live HERE call showing exactly what was sent and returned.

    probe=true spends two HERE requests. It is the only way to see whether HERE
    declined an alternatives request or whether truck dimensions reached it at all.
    """
    _check_admin(token)
    return network.route_diagnostics(route_id, profile, probe=probe)


@app.get("/api/admin/diagnostics/departure/{route_id}")
def diagnostics_departure(route_id: str, profile: str = network.DEFAULT_PROFILE,
                          leg: str = "loaded", times: Optional[str] = None,
                          alternatives: int = network.ALTERNATIVES, plan: bool = False,
                          token: Optional[str] = None):
    """
    Does HERE's answer for this leg depend on a departure time we never send?

    Replays the identical request across several `departureTime` values, bracketed by two
    controls that send none at all, and reports distance, duration, section count and a
    geometry FINGERPRINT for each — because two different roads can come back the same
    length, and distance alone would read that as "no change".

    `times` is an optional comma-separated list of ISO-8601 timestamps (or the literal
    `any`). Omit it and four default times on the next weekday are used; the response says
    which timezone source produced them.

    ⚠️ Costs one HERE request per time plus `any` and two controls — seven by default. Writes nothing,
    and does NOT pin anything: no bake sends a departureTime. Read `experiment.reads_as`
    last, not first.

    29 Oct 2026 (task 0f-1a): it replays the bake's own request (through the gate access roads) and asks for
    `alternatives` options (the bake's 3 by default); every option is named by the stored option it matches.
    `experiment.times_read_as` / `time_spread_pct` read the times, `option_sets_agree` / `quicker_than_first` the
    options. `plan=true` makes no HERE call: the times, the stored options and `here_calls_estimate`.
    """
    _check_admin(token)
    want = [t.strip() for t in times.split(",") if t.strip()] if times else None
    return network.departure_diagnostics(route_id, profile=profile, leg=leg, times=want,
                                         alternatives=alternatives, plan=plan)


@app.get("/api/admin/diagnostics/road-class/{route_id}")
def diagnostics_road_class(route_id: str, profile: str = network.DEFAULT_PROFILE, leg: str = "loaded",
                           token: Optional[str] = None):
    """
    13 Oct 2026 (bundle C, decision 2a). Does HERE tell us which road class a route's miles are on?
    One HERE request for this leg with `spans=functionalClass,routeNumbers,length`; the answer is
    reported as it came back (or HERE's error if it refuses a span name). Nothing is stored or read
    from it: the bulletin compares with all of a district's roads until this has been run on the
    deployment and its answer looked at. ⚠️ Costs one HERE request.
    """
    _check_admin(token)
    return network.road_class_diagnostics(route_id, profile=profile, leg=leg)


@app.get("/api/admin/diagnostics/compare/{route_id}")
def diagnostics_compare(route_id: str, probe: bool = False, token: Optional[str] = None):
    """
    Route one pair for every vehicle profile and report whether anything differs.
    Distinguishes 'the network offers no alternative' from 'the vehicle never reached
    HERE'. probe=true spends one HERE request per profile.
    """
    _check_admin(token)
    return network.compare_profiles(route_id, probe=probe)


@app.post("/api/admin/bake-route")
def bake_route(route_id: str, profile: str = network.DEFAULT_PROFILE,
               legs: Optional[str] = None, via_holding: bool = False, token: Optional[str] = None,
               job: Optional[str] = None):
    """Bake one route. Both legs by default; pass legs='loaded' for the outbound only.
    29 Oct 2026 (task 3c): via_holding=true routes each leg that calls off THROUGH its holding area (one more HERE call
    a leg, one option) — the Routes page's "Route again" for a line that does not pass it."""
    _check_admin(token)
    want = tuple(l.strip() for l in legs.split(",") if l.strip() in network.LEGS) if legs else None
    # 23 Nov 2026 (the "Working" list): Route again sends `job` (its row, one request a lorry type). A new or edited
    # route and a moved site bake through here with no `job` and are not part of the list.
    row = _work_batch(("route_again",), job) if job else None
    res = network.bake_route(route_id, profile, legs=want, via_holding=via_holding)
    return _work_after(row, res, attempted=1)


@app.get("/api/admin/diagnostics/zones")
def diagnostics_zones(route_id: Optional[str] = None,
                      profile: str = network.DEFAULT_PROFILE,
                      probe: bool = False, token: Optional[str] = None):
    """
    What the zone layer sends HERE, and with probe=true what HERE does with it.

    Read this before believing anything about how many avoid[areas] the API tolerates —
    that limit is not enforced in this codebase and has never been checked against the
    live service. probe=true spends two HERE requests: the same route with and without
    the current zone set, so a difference is attributable.
    """
    _check_admin(token)
    return network.zones_diagnostics(route_id=route_id, profile=profile, probe=probe)


# ------------------------------------------------------------------ zones (Phase 3)
class ZoneIn(BaseModel):
    """
    A drawn zone. Geometry is a GeoJSON *geometry* (Polygon or LineString), not a
    Feature — Mapbox Draw hands back Features, so the client sends feature.geometry.

    affects_routing is the whole point of merging Phases 3 and 3.5 into one table:
    TRUE and the bbox goes to HERE and baked routes crossing it are re-routed; FALSE and
    it is drawn on the maps and the router never hears about it.
    """
    name: str
    geometry: dict
    kind: Optional[str] = "other"
    affects_routing: bool = True
    starts_on: Optional[str] = None          # 'YYYY-MM-DD' or null for open-ended
    ends_on: Optional[str] = None
    note: Optional[str] = None
    active: bool = True
    # Phase 4, haul roads only. speed_kph null means "no assigned speed" and leaves
    # HERE's own timing alone — it is NOT a default speed. haul_mode null means the
    # module default, which is 'splice'; see haul.py for why that is the safe one.
    speed_kph: Optional[float] = None
    haul_mode: Optional[str] = None
    # 28 Oct 2026 (simulation v2): a haul road INSIDE this site (mode internal; never spliced into a public route)
    location_id: Optional[str] = None
    # 9 Nov 2026 (v2.1 task 2.1-1): kind 'traffic_limit' only — the limit, its unit (movements | visits), basis
    # (average | busiest_day) and the public tick. A traffic limit is stored with affects_routing off (Q11).
    limit_value: Optional[float] = None
    limit_counts: Optional[str] = None
    limit_basis: Optional[str] = None
    limit_public: Optional[bool] = None


def _zone_write_result(zone, inval, zone_id=None):
    """Shape shared by create/update/delete: the zone, plus what it just invalidated.
    28 Oct 2026 (task 0c): plus the diversions it makes (route_choice, worked out again here — geometry only) and
    what "Find a way round" would cost; the page refreshes these again after its re-route loop."""
    out = {"zone": zone, "invalidated": inval,
           "rebake_required": inval.get("leg_count", 0) > 0,
           "here_calls": inval.get("here_calls", 0)}
    if zone_id:
        summ = route_choice.refresh_quietly("zone save") or {}
        out["diversions"] = (summ.get("by_zone") or {}).get(zone_id) or {"routes": [], "needs_route": [],
                                                                          "no_way_round": [], "declined": []}
        out["way_round"] = network.way_round_calls()
    return out


def _permanent_routing(z):
    """28 Oct 2026 (task 0c): a routing zone with NO dates shapes the main line (network.active_avoid); a dated one
    diverts its routes in its own dates only (route_choice) and leaves the main line alone."""
    return bool(z and z["affects_routing"] and z["active"] and z["kind"] != zones.HAUL_KIND
                and not (z.get("starts_on") or z.get("ends_on")))


@app.get("/api/zones")
def list_zones(on: Optional[str] = None, include_inactive: bool = True):
    """
    Every zone, for the admin table and both maps.

    Deliberately NOT under /api/admin: the public map draws disruptions and has no
    token. Nothing here is sensitive — a zone is a shape, a name and a date range.
    Pass on='YYYY-MM-DD' to get only those in force that day, which is how the public
    map's timeline filters them.
    """
    return {"zones": zones.list_zones(include_inactive=include_inactive, on=on),
            "summary": zones.summary(),
            "kinds": list(zones.KINDS),
            # Phase 4: the zone table needs to show which routes use each haul road, and
            # a haul road attached to nothing is the commonest reason one "does nothing"
            "haul_modes": list(haul.MODES),
            "haul_default_mode": haul.DEFAULT_MODE,
            "haul_kind": zones.HAUL_KIND,
            "haul_links": haul.link_counts(),
            # 28 Oct 2026 (task 0c): per dated routing zone, the routes it diverts and those with no way round
            "diversions": route_choice.summary()["by_zone"],
            # 8 Nov 2026 (task 2.1-12): {zone id: {location_id, site}} for a works area made from a site layout
            "from_layout": works_from_layout.sources(),
            # 9 Nov 2026 (v2.1 task 2.1-1): the traffic limit kind and its words
            "traffic_limit_kind": traffic_limits.KIND}


@app.get("/api/zones/{zone_id}")
def get_zone(zone_id: str):
    z = zones.get_zone(zone_id)
    if not z:
        raise HTTPException(404, "zone not found")
    return z


@app.post("/api/admin/zones")
def create_zone(body: ZoneIn, token: Optional[str] = None):
    """
    Create a zone and immediately clear the baked geometry it invalidates.

    Clearing is not the same as re-baking. This endpoint does NOT call HERE: it reports
    how many legs must be re-routed and the client drives /api/admin/bake-routes until
    'remaining' is 0, the same loop the bulk-bake button already uses. Doing the HERE
    calls inline would block one HTTP request on dozens of round trips and time out on
    Render long before it finished.
    """
    _check_admin(token)
    # 23 Nov 2026 (the "Working" list): a zone save that would clear route legs starts a job (the page routes them
    # again), so it is refused while another long job runs. Asked only then; a save that clears nothing goes through.
    _zone_refuse(lambda: zones.invalidate(new_geometry=body.geometry, dry_run=True)
                 if (body.kind != zones.HAUL_KIND and body.kind != traffic_limits.KIND and body.affects_routing
                     and body.active and not (body.starts_on or body.ends_on)) else None)
    z = zones.create_zone(
        body.name, body.geometry, kind=body.kind, affects_routing=body.affects_routing,
        starts_on=body.starts_on, ends_on=body.ends_on, note=body.note, active=body.active,
        speed_kph=body.speed_kph, haul_mode=body.haul_mode, location_id=getattr(body, "location_id", None),
        limit_value=getattr(body, "limit_value", None), limit_counts=getattr(body, "limit_counts", None),
        limit_basis=getattr(body, "limit_basis", None), limit_public=getattr(body, "limit_public", None))
    if z.get("error"):
        raise HTTPException(400, z["error"])
    if z["kind"] == zones.HAUL_KIND:
        # A brand-new haul road is attached to nothing, so it invalidates nothing — it
        # cannot change a route until someone puts it on one. That is the whole reason
        # attachment is explicit: drawing a road near a route does not silently re-bake
        # it. Routing zones invalidate on creation; haul roads invalidate on attach.
        return _zone_write_result(z, haul.invalidate_for_zone(z["id"]))
    # a zone that does not affect routing invalidates nothing — it is drawn, not routed.
    # 28 Oct 2026 (task 0c): nor does a DATED one: the main line keeps going through it and route_choice diverts the
    # routes in its dates only (_zone_write_result works that out). Only a permanent (undated) one re-routes the main line.
    inval = (zones.invalidate(new_geometry=z["geometry"])
             if _permanent_routing(z)
             else zones.invalidate(dry_run=True))
    return _zone_write_result(z, inval, z["id"])


@app.put("/api/admin/zones/{zone_id}")
def update_zone(zone_id: str, body: ZoneIn, token: Optional[str] = None):
    """
    Edit a zone and clear what the edit makes wrong.

    An edit is two invalidations at once — routes that now cross the new shape, and
    routes that were baked while the OLD shape was avoided. Both are passed to
    zones.invalidate(), which is why the previous geometry is read before the write.

    Only fields the client actually sent are written; see zones.update_zone().
    """
    _check_admin(token)
    before = zones.get_zone(zone_id)
    if not before:
        raise HTTPException(404, "zone not found")

    sent = set(_fields_set(body))
    fields = {k: getattr(body, k) for k in
              ("name", "geometry", "kind", "affects_routing", "starts_on", "ends_on",
               "note", "active", "speed_kph", "haul_mode", "location_id",
               "limit_value", "limit_counts", "limit_basis", "limit_public") if k in sent}

    def _would_clear():          # 23 Nov 2026 (the "Working" list): what this edit would clear, nothing touched
        after = dict(before, **fields)
        if after.get("kind") == zones.HAUL_KIND or before["kind"] == zones.HAUL_KIND:
            return haul.invalidate_for_zone(zone_id, dry_run=True)
        return zones.invalidate(zone_id=zone_id,
                                new_geometry=(after["geometry"] if _permanent_routing(after) else None),
                                old_geometry=(before["geometry"] if _permanent_routing(before) else None), dry_run=True)
    _zone_refuse(_would_clear)
    z = zones.update_zone(zone_id, **fields)
    if z.get("error"):
        raise HTTPException(400, z["error"])
    if "geometry" in fields and fields["geometry"] != before.get("geometry"):
        works_from_layout.zone_outline_edited(zone_id)    # 8 Nov 2026 (task 2.1-12): "changed on Zones" on the layout

    # A haul road edit is exact — see haul.invalidate_for_zone(). It covers the case
    # where a zone was a haul road and has just stopped being one, because the legs baked
    # through it still carry its id in haul_zones and are cleared on that record, not on
    # what the zone happens to be now.
    if z["kind"] == zones.HAUL_KIND or before["kind"] == zones.HAUL_KIND:
        inval = haul.invalidate_for_zone(zone_id)
        haul.refresh_origin_temp_km()
        return _zone_write_result(z, inval)

    # 28 Oct 2026 (task 0c): only a PERMANENT routing zone steers the main line, so only one re-routes lines that
    # cross it (new) or passed near it (old). The legs whose record names this zone (baked round it — on live, every
    # leg routed while Z003 was in force) are cleared whatever it is now: that is how a zone that gained dates gives
    # its main lines back, and the page re-routes them.
    now_routes = _permanent_routing(z)
    was_routes = _permanent_routing(before)
    inval = zones.invalidate(
        zone_id=zone_id,
        new_geometry=(z["geometry"] if now_routes else None),
        # the old shape only matters if it was actually steering the router before
        old_geometry=(before["geometry"] if was_routes else None),
    )
    return _zone_write_result(z, inval, zone_id)


class WorksAreaIn(BaseModel):
    """8 Nov 2026 (task 2.1-12): make or update a works area from a site layout phase. zone_id = give that works area
    the outline (its name, dates and routing kept); blank = a new works area with name / dates / affects_routing."""
    outline: str = "all"                     # 'all' (around everything drawn) | 'boundary' (the Site boundary area)
    zone_id: Optional[str] = None
    name: Optional[str] = None
    starts_on: Optional[str] = None
    ends_on: Optional[str] = None
    affects_routing: bool = False
    version: Optional[int] = None            # the phase's version the panel was opened on


@app.get("/api/admin/site-layouts/phases/{phase_id}/works-area")
def works_area_plan(phase_id: str, token: Optional[str] = None):
    """8 Nov 2026 (task 2.1-12): what "Make a works area" offers for this phase — both outlines, the name and dates,
    the works areas it overlaps. Admins (as Zones)."""
    _check_admin(token)
    out = works_from_layout.plan(phase_id)
    if not out:
        raise HTTPException(404, "No such layout phase.")
    return out


@app.post("/api/admin/site-layouts/phases/{phase_id}/works-area")
def works_area_make(phase_id: str, body: WorksAreaIn, token: Optional[str] = None):
    """8 Nov 2026 (task 2.1-12): give a works area this phase's outline, or make a new one. The zone write is the
    ordinary Zones write (so it re-routes exactly as a Zones save would), then the zone remembers the phase + version."""
    _check_admin(token)
    pl = works_from_layout.plan(phase_id)
    if not pl:
        raise HTTPException(404, "No such layout phase.")
    if body.version is not None and int(body.version) != pl["version"]:
        raise HTTPException(409, "Someone saved this layout since. Open it again.")
    if body.outline not in ("all", "boundary"):
        raise HTTPException(422, "Pick an outline.")
    geom = pl["outlines"].get(body.outline)
    if not geom:
        raise HTTPException(422, "This phase has no Site boundary area." if body.outline == "boundary"
                            else "Nothing is drawn on this phase yet.")
    if body.zone_id:
        z0 = zones.get_zone(body.zone_id)
        if not z0 or z0["kind"] != "works":
            raise HTTPException(404, "No such works area.")
        res = update_zone(body.zone_id, ZoneIn(name=z0["name"], geometry=geom), token)
        zid = body.zone_id
    else:
        name = (body.name or "").strip() or pl["name"]
        res = create_zone(ZoneIn(name=name, geometry=geom, kind="works", affects_routing=bool(body.affects_routing),
                                 starts_on=body.starts_on or None, ends_on=body.ends_on or None), token)
        zid = res["zone"]["id"]
    works_from_layout.set_source(zid, phase_id, pl["version"])
    res["zone"] = zones.get_zone(zid)
    res["works_area"] = works_from_layout.by_phase().get(phase_id)
    return res


@app.delete("/api/admin/zones/{zone_id}")
def delete_zone(zone_id: str, token: Optional[str] = None):
    """
    Delete a zone and clear geometry that was routed around it.

    Consider deactivating instead (PUT with active=false). A deleted zone takes with it
    the record of why a past bake went the way it did; a deactivated one stops steering
    the router and stays explainable.
    """
    _check_admin(token)
    before = zones.get_zone(zone_id)
    if not before:
        raise HTTPException(404, "zone not found")
    # 23 Nov 2026 (the "Working" list): as a save, a delete that would clear route legs is refused while a job runs
    _zone_refuse(lambda: haul.invalidate_for_zone(zone_id, dry_run=True) if before["kind"] == zones.HAUL_KIND
                 else zones.invalidate(zone_id=zone_id,
                                       old_geometry=(before["geometry"] if _permanent_routing(before) else None),
                                       dry_run=True))

    if before["kind"] == zones.HAUL_KIND:
        # Order matters: work out what to clear while the links still exist, then drop
        # them, then delete the zone. Deleting first would leave invalidate_for_zone()
        # with nothing to find and the affected legs baked through a road that is gone.
        inval = haul.invalidate_for_zone(zone_id)
        detached = haul.clear_links_for_zone(zone_id)
        gates_cleared = gates.clear_access_for_zone(zone_id)      # 16 Oct 2026: no gate keeps a deleted access road
        res = zones.delete_zone(zone_id)
        if res.get("error"):
            raise HTTPException(404, res["error"])
        haul.refresh_origin_temp_km()
        out = _zone_write_result({"deleted": zone_id, "was": before}, inval)
        out["detached_from_routes"] = detached
        out["access_road_of_gates"] = gates_cleared
        return out

    was_routes = _permanent_routing(before)          # 28 Oct 2026 (task 0c): a dated zone never steered the main line
    res = zones.delete_zone(zone_id)
    if res.get("error"):
        raise HTTPException(404, res["error"])
    inval = zones.invalidate(
        zone_id=zone_id,
        old_geometry=(before["geometry"] if was_routes else None),
    )
    return _zone_write_result({"deleted": zone_id, "was": before}, inval, zone_id)


@app.get("/api/admin/zones/{zone_id}/impact")
def zone_impact(zone_id: str, token: Optional[str] = None):
    """
    Dry run: what deleting or moving this zone would invalidate, without touching
    anything. Use it to see the HERE bill before agreeing to it.
    """
    _check_admin(token)
    z = zones.get_zone(zone_id)
    if not z:
        raise HTTPException(404, "zone not found")
    if z["kind"] == zones.HAUL_KIND:
        return {"zone": z,
                "routes_attached": haul.routes_for_zone(zone_id),
                "would_invalidate": haul.invalidate_for_zone(zone_id, dry_run=True)}
    return {"zone": z,
            "would_invalidate": zones.invalidate(
                zone_id=zone_id, new_geometry=z["geometry"],
                old_geometry=z["geometry"], dry_run=True)}


# ------------------------------------------------------- haul roads (Phase 4)
class HaulLinkIn(BaseModel):
    """Attach a haul road to a route. seq null appends to the end of the order."""
    zone_id: str
    seq: Optional[int] = None


class HaulOrderIn(BaseModel):
    """The full traversal order for one route's haul roads, loaded-leg direction."""
    zone_ids: List[str]


def _haul_write_result(route_id, inval, extra=None):
    """
    Same shape the zone writes return, so the frontend's existing re-bake loop drives
    this too. The one difference worth reading is here_calls: a spliced leg is more than
    one HERE request, and this counts the splices — see haul._here_calls_for().
    """
    out = {"route_id": route_id, "invalidated": inval,
           "rebake_required": inval.get("leg_count", 0) > 0,
           "here_calls": inval.get("here_calls", 0),
           "haul_roads": haul.links_for_route(route_id)}
    out.update(extra or {})
    return out


@app.get("/api/haul-roads")
def list_haul_roads(on: Optional[str] = None):
    """
    Haul roads and their route links, for the admin table and the public map.

    Not under /api/admin for the same reason /api/zones is not: the public map draws
    these, has no token, and a drawn road with a speed on it is not sensitive.
    """
    return {"haul_roads": zones.haul_roads(on=on, include_inactive=True,
                                           require_geometry=False),
            "links": db.query("SELECT * FROM route_haul_roads WHERE tenant_id = ? "
                              "ORDER BY route_id, seq", (db.current_tenant(),)),
            "summary": haul.summary()}


@app.get("/api/routes/{route_id}/haul-roads")
def route_haul_roads(route_id: str):
    """
    The haul roads on one route, plus the plan for each leg — entry and exit points,
    traversal direction, drawn length and the duration the assigned speed implies.

    No HERE calls. This is what the route panel shows before anything is baked, so a
    planner can see that the loaded leg enters a road at one end and the return leg at
    the other without spending a request to find out.
    """
    if not db.query("SELECT id FROM routes WHERE tenant_id = ? AND id = ?",
                    (db.current_tenant(), route_id)):
        raise HTTPException(404, "route not found")
    return haul.diagnostics(route_id=route_id, probe=False)


@app.post("/api/admin/routes/{route_id}/haul-roads")
def attach_haul_road(route_id: str, body: HaulLinkIn, token: Optional[str] = None):
    """
    Put a haul road on a route — the Phase 4 requirement that this is edited ON the
    route, not as a free-floating drawing.

    Clears the route's baked geometry, because every leg of it now routes differently.
    Does NOT call HERE: the client drives /api/admin/bake-routes afterwards, the same
    loop the zone writes use.
    """
    _check_admin(token)
    _work_refuse("zone_reroute")       # 23 Nov 2026: it clears the route's legs for the page to route again
    res = haul.attach(route_id, body.zone_id, seq=body.seq)
    if res.get("error"):
        raise HTTPException(400, res["error"])
    inval = haul.invalidate_for_route(route_id)
    haul.refresh_origin_temp_km(route_id)
    return _haul_write_result(route_id, inval, {"attached": res["attached"]})


@app.delete("/api/admin/routes/{route_id}/haul-roads/{zone_id}")
def detach_haul_road(route_id: str, zone_id: str, token: Optional[str] = None):
    """Take a haul road off a route and clear the geometry baked through it."""
    _check_admin(token)
    _work_refuse("zone_reroute")       # 23 Nov 2026: as attach
    res = haul.detach(route_id, zone_id)
    if res.get("error"):
        raise HTTPException(404, res["error"])
    inval = haul.invalidate_for_route(route_id)
    haul.refresh_origin_temp_km(route_id)
    return _haul_write_result(route_id, inval, {"detached": res["detached"]})


@app.put("/api/admin/routes/{route_id}/haul-roads/order")
def order_haul_roads(route_id: str, body: HaulOrderIn, token: Optional[str] = None):
    """
    Set the order a route enters its haul roads in, going out. The return leg reverses
    it. Order changes the spliced geometry, so this clears and re-bakes like any other
    haul change.
    """
    _check_admin(token)
    _work_refuse("zone_reroute")       # 23 Nov 2026: as attach
    res = haul.reorder(route_id, body.zone_ids)
    if res.get("error"):
        raise HTTPException(400, res["error"])
    inval = haul.invalidate_for_route(route_id)
    haul.refresh_origin_temp_km(route_id)
    return _haul_write_result(route_id, inval, {"order": res["order"]})


@app.post("/api/admin/haul-roads/refresh-temp-km")
def refresh_temp_km(route_id: Optional[str] = None, token: Optional[str] = None):
    """
    Recompute routes.origin_temp_km from the drawn haul roads.

    Phase 4 made that column derived — it was seeded from V2 and computed with nowhere.
    Every attach, detach, reorder and haul-road edit refreshes it already; this is the
    manual backstop for a database whose links predate the change.
    """
    _check_admin(token)
    return haul.refresh_origin_temp_km(route_id)


@app.get("/api/admin/diagnostics/haul-roads")
def diagnostics_haul_roads(route_id: Optional[str] = None,
                           zone_id: Optional[str] = None,
                           profile: Optional[str] = None,
                           probe: bool = False, token: Optional[str] = None):
    """
    What Phase 4 would send HERE, and with probe=true what HERE does with it.

    ⚠️ Read this before believing either of the two claims Phase 4 was designed around.
    Both are inherited from a code comment and neither has been checked against the live
    service from this codebase:

      * that HERE ignores 'alternatives' when via-waypoints are present
      * that a stopover via splits the response into per-leg sections

    The second is load-bearing: 'via' mode's assigned-speed substitution only works if
    HERE isolates the haul stretch as its own section. If it does not, via mode silently
    falls back to HERE's own timing and says so in the response.

    probe=true needs route_id and spends up to three HERE calls on one route.
    """
    _check_admin(token)
    return haul.diagnostics(zone_id=zone_id, route_id=route_id,
                            profile=profile, probe=probe)


# ------------------------------------- Road restrictions (Phase 2.5a Tark Tee; H1 a provider per country)
@app.get("/api/restrictions")
def get_restrictions(layers: Optional[str] = None, include_expired: bool = False,
                     bbox: Optional[str] = None):
    """
    The tenant's country's road-restriction layers as WGS84 GeoJSON — Tark Tee's six
    for EE, National Highways' planned closures for GB, an empty collection with a note
    for a country without a provider. The rest of this docstring is Tark Tee's.

    12 Oct 2026 (map review §2.3): `bbox=w,s,e,n` (degrees) keeps only the features whose
    own bounding box intersects it and reports how many were `clipped`. The National
    Highways feed is national (~8 MB, 2,900 closures) and a corridor needs a few dozen of
    them. Four comma-separated numbers, west < east and south < north, or 400. The clipped
    body is built per request, not cached: the cache below is for the whole collection.

    Proxied rather than fetched from the browser for three reasons, in order: it is
    somebody else's public service and this caches it to one request per layer per half
    hour however many people are looking; **the coordinates have to be corrected before
    anything can draw them** (the service declares WKID 4326 and returns L-EST97 metres);
    and CORS then never matters.

    Not under /api/admin — the public map draws these and has no token, and a bridge
    weight limit is not sensitive.

    ⚠️ Expired records are excluded by default. The live layers carry roadworks from 2017,
    and drawing those as current would be worse than not having the layer. Pass
    include_expired=true to see everything; the response always reports how many were
    dropped.
    """
    keys = [k.strip() for k in (layers or "").split(",") if k.strip()] or None
    box = None
    if bbox is not None and str(bbox).strip():
        box = restrictions.parse_bbox(bbox)
        if box is None:
            raise HTTPException(400, "bbox must be west,south,east,north in degrees, west < east and south < north")
    fc = restrictions.fetch_all(keys, current_only=not include_expired)
    if box is not None:
        # built per request — a clipped body is one visitor's window, not the collection
        return Response(content=json.dumps(restrictions.clip_bbox(fc, box), ensure_ascii=False,
                                           separators=(",", ":")),
                        media_type="application/json")
    # 30 Sep 2026: serialised here, not by FastAPI's encoder. The National Highways feed
    # is ~8 MB of GeoJSON (2,920 closures, 170,000 vertices); jsonable_encoder walks
    # every vertex in Python (~4 s of the starter's half CPU per map load) before
    # json.dumps runs. One dumps is a fifth of that. The body is cached beside the
    # feature collection so a second map load costs nothing.
    return Response(content=restrictions.serialised(fc, keys, not include_expired),
                    media_type="application/json")


@app.get("/api/restrictions/layers")
def restriction_layers():
    """
    The layer catalogue — label, severity, colour and which vehicle dimension (if any) a
    limit on that layer can be compared against.

    The COLOUR is served from here so the map's legend and its layers cannot drift apart.
    That has already had to be fixed once on this map.
    """
    prov = restrictions.provider()
    if not prov:
        # a tenant without a provider: nothing to list, and the map hides the panel on
        # `provider: null` rather than showing an empty one
        return {"layers": [], "match_m": restrictions.match_m(), "provider": None,
                "attribution": None, "note": restrictions.NO_PROVIDER_NOTE}
    return {"layers": [dict(v, key=k) for k, v in restrictions.layers().items()],
            "match_m": restrictions.match_m(),
            "provider": prov,
            "attribution": prov["attribution"]}


@app.get("/api/routes/{route_id}/restrictions")
def route_restrictions(route_id: str, profile: Optional[str] = None):
    """
    Which restrictions the baked geometry of one route passes through.

    ⚠️ Reports, never blocks, and makes **no tonnage judgement** about a weak bridge:
    `nominal_load` is a class like 'N-13/NG-60', not tonnes, and the mapping has never
    been established here. The class and the vehicle's gross weight are both returned and
    `needs_interpretation` is set. See restrictions.check_route().
    """
    if not db.query("SELECT id FROM routes WHERE tenant_id = ? AND id = ?",
                    (db.current_tenant(), route_id)):
        raise HTTPException(404, "route not found")
    return restrictions.check_route(route_id, profile=profile)


@app.get("/api/routes/restrictions")
def all_route_restrictions(profile: Optional[str] = None, include_expired: bool = False):
    """
    Every baked route checked in one pass, sharing a single fetch. Only routes with a hit
    are returned — a clean route is the normal case and listing all 107 buries the ones
    that matter.

    12 Oct 2026 (map review §2.2c (c)): `include_expired=1` keeps closures that have
    already ENDED in the check, so the public map's timeline can list, for a past month,
    the closures that applied then. The default drops them, as before — every hit carries
    `from` / `to`, and the caller filters by month.
    """
    return restrictions.check_all(profile=profile, current_only=not include_expired)


@app.get("/api/admin/diagnostics/restrictions")
def diagnostics_restrictions(layer: Optional[str] = None, probe: bool = False,
                             token: Optional[str] = None):
    """
    What this asks the tenant's provider (Tark Tee / National Highways) for, and with
    probe=true what comes back — for Tark Tee including the raw
    coordinate next to the converted one, so the WKID mislabelling is visible rather than
    taken on trust. Spends no HERE calls and no Google quota.
    """
    _check_admin(token)
    return restrictions.diagnostics(layer=layer, probe=probe)


@app.post("/api/admin/restrictions/refresh")
def refresh_restrictions(token: Optional[str] = None):
    """Drop the cache so the next request re-fetches from the provider. The last good copy of the National
    Highways feed is kept, so a provider that is down at that moment does not leave the map without closures."""
    _check_admin(token)
    return restrictions.clear_cache()


# ------------------------------------------ Street View (Phase 2.5a)
@app.get("/api/streetview/meta")
def streetview_meta(lat: float, lon: float, radius: int = streetview.DEFAULT_RADIUS_M):
    """
    Does Google have street-level imagery near this point? **Free** — Google consumes no
    quota for metadata, only for images. The UI calls this first and asks for a picture
    only when the answer is yes, so a quarry down a private track costs nothing and shows
    nothing instead of spending a billable request on a grey tile.

    Also returns `offset_m`: how far Google had to move to find a panorama. A large offset
    means the picture is of somewhere else, which matters for a gate on a long approach.
    """
    return streetview.metadata(lat, lon, radius)


@app.get("/api/streetview")
def streetview_image(lat: float, lon: float, size: str = "480x300",
                     heading: Optional[int] = None, pitch: int = 0, fov: int = 80,
                     radius: int = streetview.DEFAULT_RADIUS_M):
    """
    A Street View still, proxied so the Google key never reaches the browser.

    ⚠️ **This costs a billable Google request.** It checks the free metadata endpoint
    first and returns 404 rather than spending one when there is no imagery. Nothing is
    written to disk or to the database — Google's terms restrict storing Maps content.
    """
    from fastapi.responses import Response
    data, ctype = streetview.fetch_image(lat, lon, size=size, heading=heading,
                                         pitch=pitch, fov=fov, radius=radius)
    if data is None:
        raise HTTPException(404, ctype)
    # short cache only: enough to stop a re-render costing a second request, not storage
    return Response(content=data, media_type=ctype,
                    headers={"Cache-Control": "private, max-age=900"})


@app.get("/api/admin/diagnostics/streetview")
def diagnostics_streetview(lat: Optional[float] = None, lon: Optional[float] = None,
                           probe: bool = False, token: Optional[str] = None):
    """
    Whether Street View is wired up and how many billable requests this process has made.
    probe=true calls metadata only, which is free.
    """
    _check_admin(token)
    return streetview.diagnostics(lat=lat, lon=lon, probe=probe)


# ------------------------------------------------------------------ static
class NoCacheStatic(StaticFiles):
    """StaticFiles that revalidates instead of trusting the browser's guess.

    Same fault as GET / had, and the same fix. Starlette sends an ETag and no
    Cache-Control, so Chrome applies its own freshness heuristic and can serve a
    stale map/index.html or overlay.js straight through a hard refresh —
    which once looked exactly like a failed deploy for an hour, and on the map
    specifically produced a HALF-upgraded pair: new index.html, old JS.

    `no-cache`, NOT `no-store`. The browser still revalidates with its ETag and
    still gets a 304 when nothing changed, so a large static file is re-downloaded
    only when it has actually changed. no-store would re-fetch it on every page load.
    (The alignment itself is no longer a static file: /api/public/alignment carries
    its own ETag.)

    ⚠️ This does NOT replace the ?v= cache-buster on overlay.js. That guards the
    same failure one layer up and costs nothing; belt and braces is the right
    number of mechanisms for a bug that has bitten twice.
    """

    # get_response() is the documented override point and has been stable across
    # Starlette versions. `file_response()` is the more obvious hook and is the
    # WRONG one to use here: it is internal, its signature has changed, and a
    # subclass that overrides a method the installed version no longer calls adds
    # no header and raises no error — it fails exactly as silently as the bug it
    # is meant to fix.
    async def get_response(self, path, scope):
        resp = await super().get_response(path, scope)
        try:
            resp.headers["Cache-Control"] = "no-cache"
        except Exception:
            pass          # never let a header failure 500 the map
        return resp

    async def check_config(self):
        # 29 Sep 2026: Starlette's check raises on the FIRST REQUEST when the mounted
        # folder is missing (a 500, forever). A missing folder must be a 404 instead —
        # the brand folder could arrive in a later delivery than this file.
        if self.directory is not None and not os.path.isdir(str(self.directory)):
            return
        await super().check_config()


# 27 Oct 2026 (pilot readiness phase 2): third-party files served from this app because their CDN cannot be pinned with an
# integrity hash (Tailwind's play script sends no CORS header). Exact versions in the file names; frontend/vendor/README.md.
app.mount("/vendor", NoCacheStatic(directory=str(ROOT / "frontend" / "vendor"), check_dir=False), name="vendor")
# Map (Mapbox app) at /map/ ; must be mounted before the catch-all "/".
app.mount("/map", NoCacheStatic(directory=str(ROOT / "map"), html=True), name="map")
# The user guide at /help/ (frontend/help/, landed on the repo on 10 Sep afternoon by
# another session; its main.py mount had been lost under the costing zip). Same
# no-cache static class, after /map, before the catch-all "/". test_help.py pins it.
app.mount("/help", NoCacheStatic(directory=str(ROOT / "frontend" / "help"), html=True), name="help")
# --------------------------------------------------------------------------- #
#  H9 (8 Oct 2026) — demo requests from the landing page                       #
# --------------------------------------------------------------------------- #
# The form on wayscope.co.uk is plain HTML (no script) and posts form-encoded data here.
# gate.OPEN_PATHS lets an outsider reach exactly this path. The body is parsed by hand
# (urllib) so no form-parsing dependency is added. Every outcome is a 303 to a page on the
# landing site, except the on-screen access page when no sender is configured — see
# demo_request.handle(). The send runs AFTER the redirect, as a background task.
import urllib.parse as _urlparse
try:
    from fastapi.responses import HTMLResponse as _DRHtml, RedirectResponse as _DRRedirect
    from starlette.background import BackgroundTask as _DRTask
except Exception:      # the stubbed fastapi of the sandbox harnesses has neither; the endpoint never runs there
    _DRHtml = _DRRedirect = _DRTask = None


@app.post("/api/public/demo-request")
async def demo_request_submit(request: Request):
    raw = (await request.body()).decode("utf-8", "replace")
    form = {k: v[0] for k, v in _urlparse.parse_qs(raw, keep_blank_values=True).items()}
    ip = demo_request.visitor_ip(request.headers, request.client.host if request.client else "")
    result = demo_request.handle(form, ip)
    lu = demo_request.landing_url()
    if result["outcome"] == "screen":
        return _DRHtml(demo_request.access_page(result["name"], result["access"]),
                       headers={"Cache-Control": "no-store"})
    if result["outcome"] == "error":
        return _DRRedirect(lu + "/error.html", status_code=303)
    if result["outcome"] == "queued":
        return _DRRedirect(lu + "/thanks.html", status_code=303,
                           background=_DRTask(demo_request.deliver, result["request_id"]))
    return _DRRedirect(lu + "/thanks.html", status_code=303)


@app.get("/api/admin/diagnostics/smtp")
def demo_smtp_probe(token: Optional[str] = None):
    """H9 probe: connect + STARTTLS + login to the configured sender, send nothing, report the step that failed."""
    _check_admin(token)
    return demo_request.smtp_probe()


#: the headers a proxy may carry a visitor's address in, besides X-Forwarded-For (reported only when present)
_ADDRESS_HEADERS = ("x-real-ip", "true-client-ip", "cf-connecting-ip", "forwarded", "via")


@app.get("/api/admin/diagnostics/address")
def diagnostics_address(request: Request, token: Optional[str] = None):
    """16 Nov 2026: what address THIS request arrived with, so the question "can a visitor choose the address the limits
    count?" is answered by a read and not a guess. The forwarded-for chain as received (in order), the connection's own
    address, and what the app reads as the visitor (`_client_ip`, which is demo_request.visitor_ip: the edge's own
    header where there is one, else the chain's first entry). Nothing is stored. Send the same request with a made-up
    X-Forwarded-For: `read_as` must not follow it."""
    _check_admin(token)
    raw = request.headers.get("x-forwarded-for") or ""
    chain = [p.strip() for p in raw.split(",") if p.strip()]
    return {"forwarded_for": chain, "entries": len(chain),
            "peer": request.client.host if request.client else "",
            "read_as": _client_ip(request),
            "other": {h: request.headers.get(h) for h in _ADDRESS_HEADERS if request.headers.get(h)}}


@app.get("/api/admin/demo-requests.csv")
def demo_requests_csv(token: Optional[str] = None):
    """The leads, newest first. Behind ADMIN_TOKEN like every /api/admin/* call."""
    _check_admin(token)
    return Response(demo_request.csv_export(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="demo-requests.csv"',
                             "Cache-Control": "no-store"})


# --------------------------------------------------------------------------- #
#  5 Nov 2026 (group 6) — Report a concern: the public send and the staff page #
# --------------------------------------------------------------------------- #
# Mockup notes/report-concern-mockup-1105/ (John: "Yes, as recommended"). The public send is under /api/public/, so the
# map password guards it (gate.MAP_DATA_PREFIXES); it also needs the app's X-Wayscope header and a JSON body of at most
# 8 KB, and it answers with the reference only (no read of any concern under /api/public/). The staff calls are planners'
# and admins' (the record holds a member of the public's contact; Q4). Every call writes its own audit row with the
# reference and the step, never the words or the contact (AUDIT_SKIP).

def _concern_audit(step, cid, status=200):
    users.audit("write", acc=access.current(), method="POST", path=f"/api/concerns/{cid or ''}", target=cid,
                status=status, detail={"concern": cid, "step": step})


def _concern_refused(e):
    raise HTTPException(e.status, e.words)


def concern_public_send(raw, headers, ip):
    """The public send without the HTTP (the harness calls it). Returns the answer dict; raises HTTPException."""
    h = {str(k).lower(): v for k, v in (headers or {}).items()}
    if h.get(GUARD_HEADER.lower()) != "1":
        raise HTTPException(403, "refused: this request did not come from the Wayscope map")
    if "json" not in (h.get("content-type") or "").lower():
        raise HTTPException(415, "Send the form as JSON.")
    if raw is None or len(raw) > concerns.MAX_BODY:
        raise HTTPException(413, "The report is too long.")
    try:
        form = json.loads(raw.decode("utf-8") if isinstance(raw, (bytes, bytearray)) else raw)
    except Exception:
        raise HTTPException(422, "Something in the form could not be read. Please try again.")
    if not isinstance(form, dict):
        raise HTTPException(422, "Something in the form could not be read. Please try again.")
    try:
        out = concerns.submit(form, demo_request.ip_hash(ip) if ip else None)
    except concerns.Refused as e:
        _concern_refused(e)
    if out.get("ref"):
        users.audit("write", acc=None, method="POST", path="/api/public/concerns", target=out["ref"], status=200,
                    detail={"concern": out["ref"], "step": "received"}, ip=ip)
    return out


@app.post("/api/public/concerns")
async def concern_public(request: Request):
    """The public map's Report a concern. {"ok": true, "ref": "C-0042"}; nothing else is ever sent back."""
    raw = await request.body()
    out = concern_public_send(raw, request.headers, _client_ip(request))
    if out.get("ref"):
        try:
            from fastapi.responses import JSONResponse as _J
            from starlette.background import BackgroundTask as _BT
            return _J(out, background=_BT(concerns.send_alert, out["ref"]), headers={"Cache-Control": "no-store"})
        except Exception:
            return out
    return out


class ConcernIn(BaseModel):
    kind: Optional[str] = None
    words: Optional[str] = None
    happened_on: Optional[str] = None
    happened_time: Optional[str] = None
    registration: Optional[str] = None
    lat: Optional[float] = None
    lon: Optional[float] = None
    route_id: Optional[str] = None
    wants_reply: Optional[bool] = False
    name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    source: Optional[str] = None


class ConcernReplyIn(BaseModel):
    words: Optional[str] = None
    at: Optional[str] = None


class ConcernCloseIn(BaseModel):
    outcome: Optional[str] = None


class ConcernRouteIn(BaseModel):
    route_id: Optional[str] = None


def _concern_by():
    acc = access.current() or {}
    return _by(acc.get("label")) or acc.get("label") or "staff"


def _body_dict(body):
    if hasattr(body, "model_dump"):
        return body.model_dump()
    if hasattr(body, "dict"):
        return body.dict()
    return dict(body or {})


@app.get("/api/concerns")
def concern_list(status: Optional[str] = None, kind: Optional[str] = None, route: Optional[str] = None,
                 month: Optional[str] = None):
    """Track → Concerns: the list (planners and admins)."""
    _require_approver()
    return concerns.listing(status=status, kind=kind, route=route, month=month)


@app.get("/api/concerns/new-count")
def concern_new_count():
    """The rail's red count: concerns still New (planners and admins; 0 for everyone else)."""
    acc = access.current()
    if not acc or not access.can_approve(acc):
        return {"new": 0}
    return {"new": concerns.new_count()}


@app.get("/api/concerns/figures")
def concern_figures(start: Optional[str] = Query(None, alias="from"), end: Optional[str] = Query(None, alias="to"),
                    sites: Optional[str] = None):
    """5 Nov 2026 (group 6, PR 2): the Dashboard's Concerns section — counts for a month range, the Sites cut
    (planners and admins; read fresh, never kept)."""
    _require_approver()
    picks = [s for s in (sites or "").split(",") if s.strip()][:200] or None
    try:
        return concerns.figures(start, end, sites=picks)
    except concerns.Refused as e:
        raise HTTPException(e.status, str(e))


# ------------------------------------------------------------------ traffic limits (v2.1 task 2.1-1)
@app.get("/api/traffic-limits")
def traffic_limits_read(start: Optional[int] = Query(None, alias="from"), end: Optional[int] = Query(None, alias="to"),
                        sites: Optional[str] = None):
    """9 Nov 2026 (v2.1 task 2.1-1): the Dashboard's Traffic limits — every limit (public or not) with its months in
    the range, the approved plan. `sites` (location ids) keeps the lorries of routes that start or end at one; the
    limit is unchanged. Planners and admins; kept until the next write."""
    acc = _require_approver()
    lo = max(1, int(start or 1))
    hi = min(MONTH_COUNT, int(end or MONTH_COUNT))
    if hi < lo:
        raise HTTPException(400, "the range ends before it starts")
    picks = sorted({x.strip() for x in (sites or "").split(",") if x.strip()})[:200]

    def build():
        flt = None
        if picks:
            flt = {r["id"] for r in db.query("SELECT id, origin_id, dest_id FROM routes WHERE tenant_id = ?",
                                             (db.current_tenant(),))
                   if r.get("origin_id") in picks or r.get("dest_id") in picks}
        out = traffic_limits.summary(range(lo, hi + 1), route_filter=flt)
        out.update({"from": lo, "to": hi, "sites": picks,
                    "current_month": max(1, min(MONTH_COUNT, weeks.month_index_of(__import__("datetime").date.today())))})
        return out
    return _staff_json("traffic-limits", (lo, hi, tuple(picks)), build, acc)


#: 9 Nov 2026 (2.1-1): /api/public/traffic-limits kept in memory (read_cache) until the next write, like the councils
TRAFFIC_LIMITS_CACHE = "traffic-limits/public"


@app.get("/api/public/traffic-limits")
def public_traffic_limits():
    """9 Nov 2026 (v2.1 task 2.1-1): the public map's traffic limits — only those ticked "Show on the public map" (Q6),
    every month in one read (the map filters by the month on screen). Behind the map gate; no note, no team names."""
    def build():
        with _heavy("traffic-limits"):
            body = traffic_limits.summary(public_only=True, with_routes=True)
            for lim in body["limits"]:
                lim["limit"] = {k: lim["limit"][k] for k in ("value", "counts", "basis")}
                mv = lim["limit"]["counts"] == "movements"
                for v in lim["months"].values():
                    # 24 Nov 2026 (card 7; seen on live: "159 … 81 in, 77 out", 158): the card's in / out, split as the
                    # bulletin prints them, so they add up to the figure as shown (bulletin_doc.tl_split_parts)
                    if mv:
                        v["in_shown"], v["out_shown"] = bulletin_doc.tl_split_parts(
                            v["value"], lim["limit"]["value"], v.get("in_per_day"), v.get("out_per_day"))
                    # the popup's route table: each route's own figure a day, in the limit's unit (nothing else)
                    # 24 Nov 2026 (card 7): whole numbers that add up, the road card's rule (section_select.limit_rows)
                    v["routes"] = section_select.limit_rows(v.get("routes") or [], movements=mv)
            return read_cache.json_bytes(body)
    body = read_cache.cached(TRAFFIC_LIMITS_CACHE, (MONTH_COUNT,), build)
    return Response(content=body, media_type="application/json")


@app.get("/api/concerns/{cid}")
def concern_one(cid: str):
    _require_approver()
    try:
        return concerns.one(cid)
    except concerns.Refused as e:
        _concern_refused(e)


@app.post("/api/concerns")
def concern_add(body: ConcernIn):
    """One that came in by email, phone or in person, typed by a planner or admin."""
    _require_approver()
    try:
        cid = concerns.add_by_staff(_body_dict(body), _concern_by())
    except concerns.Refused as e:
        _concern_refused(e)
    _concern_audit("added", cid)
    return concerns.one(cid)


@app.post("/api/concerns/{cid}/reply")
def concern_reply(cid: str, body: ConcernReplyIn):
    _require_approver()
    try:
        out = concerns.reply(cid, body.words, body.at, _concern_by())
    except concerns.Refused as e:
        _concern_refused(e)
    _concern_audit("reply", cid)
    return out


@app.post("/api/concerns/{cid}/close")
def concern_close(cid: str, body: ConcernCloseIn):
    _require_approver()
    try:
        out = concerns.close(cid, body.outcome, _concern_by())
    except concerns.Refused as e:
        _concern_refused(e)
    _concern_audit("closed", cid)
    return out


@app.post("/api/concerns/{cid}/reopen")
def concern_reopen(cid: str):
    _require_approver()
    try:
        out = concerns.reopen(cid, _concern_by())
    except concerns.Refused as e:
        _concern_refused(e)
    _concern_audit("reopened", cid)
    return out


@app.post("/api/concerns/{cid}/route")
def concern_route(cid: str, body: ConcernRouteIn):
    _require_approver()
    try:
        out = concerns.set_route(cid, body.route_id, _concern_by())
    except concerns.Refused as e:
        _concern_refused(e)
    _concern_audit("route", cid)
    return out


@app.post("/api/concerns/{cid}/forget")
def concern_forget(cid: str):
    """"Delete the personal details now": contact, words, registration, time of day, reply notes; the pin rounded."""
    _require_approver()
    try:
        out = concerns.forget(cid, _concern_by())
    except concerns.Refused as e:
        _concern_refused(e)
    _concern_audit("personal details deleted", cid)
    return out


# 23 Nov 2026 (claude/working-list) — the "Working" list (working.py; John's yes to notes/working-list-mockup-1121,
# Option A). The page's chip reads GET /api/working; a job the PAGE sends in batches (Route all, Busy-hour times, a
# zone's re-route, Route again) starts its row here, and the batch endpoints above move it on. One long job at a time
# for the tenant: a second is refused with status 423 and working.sentence, here and at every job's own endpoint.
def _work_refuse(kind):
    """423 and the one sentence while any long job is running."""
    s = working.refusal(kind)
    if s:
        raise HTTPException(working.BUSY_STATUS, s)


def _work_batch(kinds, job=None):
    """Before a batch: the row it belongs to (None when no page started one), or 423 while ANOTHER job runs."""
    try:
        return working.batch(tuple(kinds), job)
    except working.Busy as b:
        raise HTTPException(working.BUSY_STATUS, b.sentence)


def _work_after(row, res, attempted=None):
    """After a batch: move the row on by what the batch reached and hand the page its line (`working`)."""
    if row and isinstance(res, dict):
        try:
            n = attempted if attempted is not None else (res.get("attempted") or 0)
            res["working"] = working.progress(row["id"], attempted=n, remaining=res.get("remaining"))
        except Exception as e:
            print("working: progress not kept:", str(e)[:120])
    return res


def _zone_refuse(would_clear):
    """A zone write that would clear route legs, while another long job runs: 423 and the sentence. `would_clear` is
    the write's own dry run (asked only while a job is running); a write that clears nothing is not a job."""
    s = working.refusal("zone_reroute")
    if not s:
        return
    try:
        n = int(((would_clear() or {}).get("leg_count")) or 0)
    except Exception:
        n = 0
    if n:
        raise HTTPException(working.BUSY_STATUS, s)


class WorkStartIn(BaseModel):
    kind: str
    total: Optional[int] = None
    subject: Optional[str] = None
    profiles: Optional[List[str]] = None
    legs: Optional[str] = None
    via_holding: Optional[bool] = None
    carry: Optional[str] = None


class WorkEndIn(BaseModel):
    state: str = "done"


@app.get("/api/working")
def working_list():
    """What is running, what stopped part-way, what ended in the last 30 minutes and is not closed, and the refusal a
    second job would get. Any staff sign-in; nothing is fetched or worked out."""
    acc = _require_access()
    return working.listing(acc)


@app.post("/api/working/start")
def working_start(body: WorkStartIn, token: Optional[str] = None):
    """Start the row of a job the page is about to send in batches. An admin, as the batches themselves. 423 and the
    sentence while any long job is running for this organisation."""
    _check_admin(token)
    if body.kind not in working.PAGE_KINDS:
        raise HTTPException(400, "not a job the page sends")
    args, total, subject = {}, body.total, (body.subject or None)
    profs = [p for p in (body.profiles or []) if isinstance(p, str) and p][:40]
    if body.kind == "route_all":
        legs = ("loaded",) if body.legs == "loaded" else network.LEGS
        args = {"profiles": profs, "legs": "loaded" if body.legs == "loaded" else ""}
        total = sum(network.bake_todo(p, legs) for p in profs)
    elif body.kind == "zone_reroute":
        args = {"profiles": profs}
    elif body.kind == "route_again":
        if not subject:
            raise HTTPException(400, "which route?")
        args = {"profiles": profs, "via_holding": bool(body.via_holding)}
        total = len(profs) or total
    if total is not None and not (0 <= int(total) <= 1000000):
        raise HTTPException(400, "total out of range")
    try:
        return working.start(body.kind, by=_by(), total=total, subject=subject, detail={"args": args},
                             carry=body.carry)
    except working.Busy as b:
        raise HTTPException(working.BUSY_STATUS, b.sentence)


@app.post("/api/working/{job_id}/end")
def working_end(job_id: str, body: WorkEndIn, token: Optional[str] = None):
    """The page says its job ended ("done") or stopped part-way ("stopped": its loop gave up, or the tab is closing)."""
    _check_admin(token)
    out = working.end(job_id, body.state)
    if not out:
        raise HTTPException(404, "no such job")
    return out


@app.post("/api/working/{job_id}/close")
def working_close(job_id: str):
    """Close a finished line for everyone (Q5). A stopped line: only someone who may start that job."""
    acc = _require_access()
    if not working.close(job_id, acc):
        raise HTTPException(404, "nothing to close")
    return working.listing(acc)


# 16 Nov 2026 (claude/tools-shell) — the public tool pages at /tools/<page>: frontend/tools/<page>.html, plus the shared
# tools.css and tools.js. Open to anyone (gate.scope_for does not police /tools), no demo bar, no cookie. tools_public
# decides what a name serves; /tools, /tools/ and any page that does not exist are a 404 (the Tools index is a page on
# the landing site). The open-call rule for /api/tools/... is in tools_public's header.
import tools_public  # noqa: E402


@app.get("/tools", include_in_schema=False)
@app.get("/tools/", include_in_schema=False)
def tools_index():
    raise HTTPException(status_code=404, detail="not found")


@app.get("/tools/{name}", include_in_schema=False)
def tools_page(name: str):
    found = tools_public.page_file(name)
    if not found:
        raise HTTPException(status_code=404, detail="not found")
    path, media = found
    return Response(content=tools_public.page_bytes(path), media_type=media, headers={"Cache-Control": "no-cache"})


# 16 Nov 2026 (claude/tools-route-check-request) — the route check REQUEST (an open call, tools_public's rule) and the
# admin read of the store the tools share (tools_leads). The email to John goes after the answer, as a background task.
import tools_leads  # noqa: E402
import tools_route_check  # noqa: E402
try:
    from fastapi.responses import JSONResponse as _TRCJson
    from starlette.background import BackgroundTask as _TRCTask
except Exception:      # the stubbed fastapi of the sandbox harnesses; the call never runs there
    _TRCJson = _TRCTask = None


@app.post("/api/tools/route-check/request")
async def tools_route_check_request(request: Request):
    tools_public.guard(request, tools_route_check.TRIES)     # every call; the five an hour count kept requests (handle)
    try:
        body = await request.json()
    except Exception:
        body = None
    result = tools_route_check.handle(body, tools_public.client_ip(request))
    rid = result.get("request_id")
    return _TRCJson({"ok": True}, headers={"Cache-Control": "no-store"},
                    background=_TRCTask(tools_route_check.deliver, rid) if rid else None)


@app.get("/api/admin/tool-leads.csv")
def tool_leads_csv(token: Optional[str] = None):
    """The public tools' leads (route check requests, calculator PDF emails), newest first. Admin only."""
    _check_admin(token)
    return Response(tools_leads.csv_export(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="tool-leads.csv"',
                             "Cache-Control": "no-store"})


# 17 Nov 2026 (claude/tools-abnormal-adviser) — the abnormal load adviser's free check: the platform's own rules
# (abnormal_rules.advice) on the typed figures, with the nation the person picked, the SHIPPED bank holidays and no police
# time bans. Nothing of any organisation is read; nothing is written or kept (tools_abnormal's header).
import tools_abnormal  # noqa: E402

TOOLS_ABNORMAL_LIMIT = tools_public.Limit("abnormal-load", tools_abnormal.CHECKS_PER_HOUR, 3600)


@app.post("/api/tools/abnormal-load")
async def tools_abnormal_load(request: Request):
    tools_public.guard(request, TOOLS_ABNORMAL_LIMIT)
    try:
        body = await request.json()
    except Exception:
        body = None
    if not isinstance(body, dict):
        tools_public.refuse(400, tools_abnormal.SAY["width_m"])
    if tools_public.trapped(body):
        return {"ok": True}
    try:
        out = tools_abnormal.answer(body)
    except tools_abnormal.Bad as e:
        tools_public.refuse(400, e.say)
    return {"ok": True, "page": out["page"]}


# 17 Nov 2026 (claude/tools-calculators) — the three free haul calculators' open calls (tools_calculators.py): each works the
# platform's own sum on the figures typed and the shipped lorry figures, behind its own limit; the PDF call is the only one
# that takes an email.
import tools_calculators  # noqa: E402


async def _tools_json(request: Request):
    try:
        body = await request.json()
    except Exception:
        body = None
    return body if isinstance(body, dict) else {}


@app.post("/api/tools/calculators/sum")
async def tools_calc_sum(request: Request):
    tools_public.guard(request, tools_calculators.SUM_LIMIT)
    body = await _tools_json(request)
    which = str(body.get("which") or "")
    if which not in tools_calculators.WHICH:
        tools_public.refuse(400, "Pick one of the three calculators.")
    return tools_calculators.public(which, tools_calculators.work(which, body.get("figures")))


@app.post("/api/tools/calculators/pdf")
async def tools_calc_pdf(request: Request):
    tools_public.guard(request, tools_calculators.PDF_LIMIT)
    body = await _tools_json(request)
    if tools_public.trapped(body):
        return {"ok": True}
    return tools_calculators.pdf_answer(body, tools_public.client_ip(request))


# 6 Oct 2026 (H5) — the public landing page at /landing/ for PREVIEW on this service. The
# page lives in landing/ at the repo root so the same folder deploys as a Render static
# site on the root domain once the app has moved to app. (H0's open decision). Not gated:
# it is the public page. check_dir=False for the same reason as /brand below.
app.mount("/landing", NoCacheStatic(directory=str(ROOT / "landing"), html=True, check_dir=False), name="landing")
# 29 Sep 2026 — the Wayscope brand files (logos, favicon set, theme tokens) at /brand/.
# Not gated: gate.scope_for() polices /map, /help, /bulletin and the map's data prefixes only, so a
# refused visitor still sees the logo on the password page. Mounted before the "/" route.
# check_dir=False: Starlette otherwise REFUSES TO BOOT when the folder is missing, which
# would take the whole deployment down if the brand files were ever deployed separately
# from this file. Without the folder the brand paths 404 and nothing else changes.
BRAND_DIR = ROOT / "frontend" / "brand"
app.mount("/brand", NoCacheStatic(directory=str(BRAND_DIR), check_dir=False), name="brand")

# Browsers and iOS request these at the ROOT, whatever the page says, and the manifest's
# icon paths are root-relative — so each one is a root route onto the brand folder.
ROOT_BRAND_FILES = {
    "favicon.ico": "image/x-icon",
    "favicon.svg": "image/svg+xml",
    "apple-touch-icon.png": "image/png",
    "site.webmanifest": "application/manifest+json",
    "icon-192.png": "image/png",
    "icon-512.png": "image/png",
    "icon-512-maskable.png": "image/png",
}


def _brand_file(name):
    path = BRAND_DIR / name
    if name not in ROOT_BRAND_FILES or not path.is_file():
        raise HTTPException(status_code=404, detail="not found")
    return FileResponse(str(path), media_type=ROOT_BRAND_FILES[name],
                        headers={"Cache-Control": "no-cache"})


for _name in list(ROOT_BRAND_FILES):
    app.get("/" + _name, include_in_schema=False)(
        (lambda n: (lambda: _brand_file(n)))(_name))


@app.get("/")
def frontend_index():
    # no-cache, NOT no-store: the browser still revalidates with its ETag and still gets
    # a 304 when nothing has changed, so a normal load costs the same as before. Without
    # it Starlette sends an ETag with no Cache-Control, Chrome applies its own freshness
    # heuristic, and a deployed index.html can stay invisible behind a cached copy that
    # survives Ctrl+Shift+R. That cost an hour on 2026-08-30 and looked exactly like a
    # failed deploy: the new API answered, the new page did not appear, and the repo,
    # the build and the commit were all correct.
    return FileResponse(str(ROOT / "frontend" / "index.html"),
                        headers={"Cache-Control": "no-cache"})


# 2 Dec 2026 (T56): an address no route answers (Starlette's own "Not Found", capital N; this app's own 404s say "not found"
# or a sentence) from a browser asking for a page gets the page above, status 404. /api keeps its JSON.
# Registered by status number so no Starlette import is needed; the stand-in apps of the stubbed harnesses have no
# exception_handler, so it is skipped there.
async def _page_not_found(request, exc):
    path = request.url.path
    if (exc.status_code == 404 and exc.detail == "Not Found" and request.method in ("GET", "HEAD")
            and not (path == "/api" or path.startswith("/api/"))
            and "text/html" in (request.headers.get("accept") or "")):
        return Response(content=_NOT_FOUND_PAGE, status_code=404, media_type="text/html",
                        headers={"Cache-Control": "no-cache"})
    from fastapi.exception_handlers import http_exception_handler
    return await http_exception_handler(request, exc)


if hasattr(app, "exception_handler"):
    app.exception_handler(404)(_page_not_found)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", 8000)))
