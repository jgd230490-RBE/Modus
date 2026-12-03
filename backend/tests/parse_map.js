/*
 * Assertions for the public route map after its migration off map/data/a1_data.js.
 *
 * Extracts every inline <script> block from map/index.html, checks each is valid
 * JavaScript, then asserts at source level that the migration actually happened and that
 * nothing which had to survive was lost.
 *
 * NOT covered: anything needing a browser. Mapbox layer rendering, whether the fetch
 * succeeds, and how the map looks are unverified here.
 *
 * Run:  node backend/tests/parse_map.js
 */
const fs = require("fs");
const path = require("path");
// 27 Nov 2026 (claude/route-line-spec): the slices below read the route-line table's copy (RLSP, ROUTE_LINE_STYLES)
require("./lib/route_line_styles").install();

const ROOT = path.resolve(__dirname, "..", "..");
const FILE = path.join(ROOT, "map", "index.html");
// NARROWED 27 Nov 2026 (claude/route-line-spec): the route lines' values are the route-line table's (the page reads its copy:
// RLSP.role.field, var(--rl-…)). The pins below were written against literal values: they read the page with each of those
// reads put back as the value it reads (RLS.resolve), so they still pin today's values; the block "ROUTE-LINE TABLE" checks
// that the raw page really takes them from the copy (htmlRaw)
const RLS = require("./lib/route_line_styles");
const htmlRaw = fs.readFileSync(FILE, "utf8").replace(/\r\n?/g, "\n");
const html = RLS.resolve(htmlRaw);   // 9 Oct 2026: a Windows checkout (core.autocrlf) hands us CRLF; the regexes expect LF

let pass = 0;
const fail = [];
function ok(label, cond, extra) {
  if (cond) pass++;
  else fail.push(label + (extra ? "  " + extra : ""));
}
// 12 Oct 2026 (fix pass): the sandboxes at the end resolve promises; the summary waits for these
const ASYNC_PINS = [];

// ---- every inline script must be valid JS ------------------------------------
const blocks = [];
const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
let m;
while ((m = re.exec(html)) !== null) blocks.push(m[1]);
ok("found the inline script block(s)", blocks.length >= 1, `got ${blocks.length}`);

blocks.forEach((b, i) => {
  if (!b.trim()) return;
  try {
    new Function(b);
    pass++;
  } catch (e) {
    fail.push(`inline script #${i + 1} is not valid JS  ${e.message}`);
  }
});

const src = blocks.join("\n");
// 9 Nov 2026 (v2.1 2.1-11b): the map's count helpers PV() / CW() (the organisation's count, from TENANT.counting) are read
// off the page and made global, so every sandbox below that runs a slice using them finds the page's own definitions.
// globalThis.COUNT_TENANT stands for TENANT (a check may set counting.per_visit 1 and put it back).
globalThis.COUNT_TENANT = {};
(() => {
  const a = src.indexOf("    const PV = () =>"), b = src.indexOf("line: 'visits / day', note:", a);
  const e = src.indexOf("});", b) + 3;
  if (a > 0 && b > a) {
    const f = new Function("TENANT", src.slice(a, e).replace(/^\s+/, "") + "\nreturn { PV, CW };");
    globalThis.PV = () => f(globalThis.COUNT_TENANT).PV();
    globalThis.CW = () => f(globalThis.COUNT_TENANT).CW();
  }
  // 11 Nov 2026 (card A-X2): cwN, a count and its words ("under 1 lorry movement a day"), the same way
  // (mkCwN(cw): the same helper over a sandbox's own CW)
  const c = src.indexOf("    const cwN = "), d = src.indexOf("\n", src.indexOf("CW().lower);", c));
  globalThis.mkCwN = cw => new Function("CW", src.slice(c, d) + "\nreturn cwN;")(cw);
  if (c > 0 && d > c) globalThis.cwN = globalThis.mkCwN(() => globalThis.CW());
})();
// comment-stripped, so an assertion cannot pass by matching the prose that explains
// why something was removed
const code = src
  .split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n")
  .replace(/\/\*[\s\S]*?\*\//g, "");

// ---- the static file is gone -------------------------------------------------
ok("the a1_data.js script tag is removed", !/src=["']data\/a1_data\.js["']/.test(html));
// G2 (16 Sep): the alignment and chainage are TENANT DATA from GET /api/public/alignment
ok("G2: no static alignment file is loaded", !/src=["']data\/alignment\.js["']/.test(html));
ok("G2: no static chainage file is loaded", !/src=["']data\/chainage\.js["']/.test(html));
ok("G2: the overlay is fetched once from the API and awaited in style.load",
  /const OVERLAY_READY = \(async \(\) =>/.test(code) && /await OVERLAY_READY;/.test(code)
  && /\/public\/alignment/.test(code) && /window\.applyOverlayPackage\(o\)/.test(code));
ok("nothing reads window.a1_data any more", !code.includes("window.a1_data"));
ok("the file itself has been deleted",
  !fs.existsSync(path.join(ROOT, "map", "data", "a1_data.js")));
ok("G2: no map/data directory ships at all",
  !fs.existsSync(path.join(ROOT, "map", "data")));

// ---- data now comes from the network -----------------------------------------
ok("routes and nodes are fetched from the API", code.includes("/public/map-data"));
ok("the fetch result is pushed into the map source", /getSource\(['"]routes-source['"]\)/.test(code));
ok("init waits for the map to load", code.includes("map.once('load', initNetwork)"));
// NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): the failure says so in plain words, without the raw message
ok("a failed fetch is surfaced, not swallowed", /Could not load the routes\./.test(src) && /console\.error\('map-data failed', e\)/.test(src));
// NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): REVERSED in part: an empty network says nothing is worked out yet; "Bake the network" left the screen (T10 says run Route all)
ok("an empty network tells the user to bake", /No routes are worked out yet\./.test(src) && !/Bake the network/.test(src));

// ---- temp haul layer is BACK (Phase 4) ---------------------------------------
// Phase 2 asserted this layer was gone and its toggle disabled, because the network held
// no geometry for it. Phase 4 gives it real drawn polylines, so those assertions are
// reversed rather than deleted — the point they were making (never draw a line the data
// does not support) is now enforced from the other side.
ok("the old placeholder layer id is still gone", !code.includes("temp-lines'"));
ok("a temp-haul layer is drawn from the API's own features",
  code.includes("'temp-haul-lines'") && code.includes("'Temp Haul Track'"));
ok("it reads from routes-source, not a static file",
  /id: 'temp-haul-lines', type: 'line', source: 'routes-source'/.test(code));
ok("its toggle is enabled again", !/id="layer-temp"[^>]*disabled/.test(html));
ok("and wired to a handler", /id="layer-temp"[^>]*onchange="toggleTempHaul/.test(html));
ok("the '(Phase 4)' placeholder label is gone from the toggle",
  !/Temporary haul <span[^>]*>\(Phase 4\)/.test(html));
// REVERSED 23 Oct 2026 (the user, the route line redesign): the haul overlay is a thin SOLID underlay; the legs themselves
// are dotted where they run on a haul road (withHaulPieces), which is what now says "haul road" at a glance
ok("temporary haul is a thin solid underlay — no [2, 1.4] dash (it was dashed to tell it from the surveyed network)",
  !/'line-dasharray': \[2, 1\.4\]/.test(code)
  && /'line-color': '#C2790B',\s*'line-width': \['interpolate', \['linear'\], \['zoom'\], 7, 1\.2, 12, 2\.6\],\s*'line-opacity': 0\.55,/.test(code));
ok("haul roads are excluded from the zone overlay so they are not drawn twice",
  code.includes("['!=', ['get', 'kind'], 'haul_road']"));
ok("clicking one opens its own popup", code.includes("map.on('click', 'temp-haul-lines'"));
ok("the popup says the speed is assigned, not measured",
  /Assigned, not measured/.test(src));
ok("and calls out a haul road with no speed set",
  /No speed assigned/.test(src));
ok("visibility survives a basemap switch by reading the checkbox, not a variable",
  code.includes("function tempHaulVisible()") && code.includes("tempHaulVisible() ? 'visible' : 'none'"));

// ---- leg filter replaced by discipline ---------------------------------------
ok("the legacy leg filter is gone", !/id="filter-leg"/.test(html));
ok("a discipline filter replaces it", /id="filter-discipline"/.test(html));
ok("discipline filtering is a membership test, not an equality",
  code.includes("['in', disc, ['get', 'disciplines']]"));
ok("the filter disables itself when no forecasts exist",
  code.includes("No approved forecasts yet"));

// ---- capacity KPI ------------------------------------------------------------
ok("max_loads is no longer summed", !code.includes("max_loads"));
// 2026-09-02 (§9): the Trips/day CARD no longer reads the baked cycle's trips_per_day —
// it is the forecast's vehicle-loads per working day, from /api/public/month-kpis.
// trips_per_day survives on the route popup / drawer, which is where a cycle figure
// belongs.
ok("the old 'capacity' card is gone", !/id="kpi-capacity"/.test(html));
ok("the baked cycle's trips_per_day no longer feeds any KPI card",
  !/function calculateKPIs[\s\S]{0,6000}trips_per_day/.test(code));

// ---- layer filters were repaired ---------------------------------------------
// the casing layers filtered on `route_leg`, a property that never existed in the data,
// so they matched nothing until applyFilters() overwrote the core layers
ok("no layer filters on the non-existent route_leg property", !code.includes("route_leg"));
ok("layers filter on the type property instead",
  code.includes("['==', ['get', 'type'], 'Inbound Highway']"));

// ---- Phase 3: the zone overlay -------------------------------------------------
ok("zones are fetched from their own endpoint", code.includes("'/zones'"));
ok("the overlay does NOT ride on /public/map-data",
  !code.includes("zones-source', { type: 'geojson', data: a1_data"));
ok("a zones source and fill layer exist",
  code.includes("zones-source") && code.includes("'zone-fill'"));
// 12 Oct 2026 (D24) — REVERSED: the zones toggle is no longer ONE switch. The group master
// keeps its id (layer-zones) and under it sits one checkbox per kind.
ok("D24: the sidebar's zones toggle is the group master, with one checkbox per kind under it",
  html.includes('id="layer-zones"')
  && ["closure", "works", "weight_limit", "haul_road", "other"].every(k => html.includes(`id="layer-zone-${k}"`))
  && (html.match(/onchange="toggleZoneKind\('/g) || []).length === 5);
ok("the toggle is wired to a handler", code.includes("function toggleZones") && code.includes("function toggleZoneKind(kind, on)"));
// 12 Oct 2026 (D24) — REVERSED: the colour says what KIND of zone it is, not whether the
// router avoids it (that is still said in the popup). Amber #D97706 for a closure per
// colour-system-1010.md line 24; red is kept for a cap breach or a clash.
ok("D24: zones are coloured per KIND, not by affects_routing",
  !code.includes("['case', ['get', 'affects_routing']")
  && /const ZONE_FILL_COLOUR = \['match', \['get', 'kind'\], 'closure', ZONE_AMBER, 'works', ZONE_AMBER_LIGHT, 'weight_limit', ZONE_INK, ZONE_GREY\];/.test(code)
  && code.includes("const ZONE_AMBER = '#D97706'"));
ok("zones re-add after a basemap switch, like every other layer",
  code.includes("if (ZONES.loaded) ensureZoneLayers(); else loadZones();"));
ok("the overlay follows the forecast timeline", code.includes("applyZoneMonth"));
ok("closing the timeline restores every zone", code.includes("applyZoneMonth(null)"));
ok("date filtering compares YYYYMMDD integers, not strings",
  code.includes("function dnum") && code.includes("function monthSpan"));
ok("an open-ended end date sorts last rather than being special-cased",
  code.includes("99999999"));
ok("only active zones are drawn", code.includes("z.active && z.geometry"));
ok("clicking a zone explains whether routing is affected",
  code.includes("Routes avoid this area") && code.includes("For information only: routes not changed"));   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): plain words
ok("a missing zones endpoint is not surfaced as a page error",
  code.includes("console.warn('zones unavailable'"));

// ---- things that must NOT have been broken -----------------------------------
for (const keep of [
  ["rail-alignment", "the rail alignment layer survives"],
  ["chainage-global", "the chainage layer survives"],
  ["maaametOrthoStyle", "the Maa-amet orthophoto basemap survives"],
  ["route-forecasts", "the forecast overlay still reads the public feed"],
  ["openRouteAnalysis", "the route analysis drawer survives"],
  ["toggleTimeline", "the playable timeline survives"],
  ["filterByNode", "click-a-node-to-filter survives"],
]) {
  ok(keep[1], code.includes(keep[0]));
}

// ---- Phase 2.5a: restrictions, Street View, KPI cards, animation, zoom ------
ok("Tark Tee layers are fetched through OUR backend, never straight from tarktee.ee",
  code.includes("CONFIG.API_BASE + '/restrictions'") && !code.includes("tarktee.ee/tarktee/rest"));
ok("the layer catalogue comes from the server, not a copy in this file",
  code.includes("'/restrictions/layers'"));
ok("restriction toggles are built from that catalogue",
  code.includes("function buildRestrictionToggles"));
ok("restrictions survive a basemap switch from cached data, without re-requesting",
  code.includes("if (RESTR.data) ensureRestrictionLayers(); else loadRestrictions();"));
ok("a weak bridge's load class is shown verbatim and NOT converted to tonnes",
  src.includes("A load class, not tonnes"));
ok("the popup LEADS with the restriction value, not just its existence",
  code.includes("p._headline || p._label"));
ok("colours come from the server catalogue, not constants in this file",
  code.includes("RESTR.colour[l.key] = l.colour") && !code.includes("RESTR_NOTE_COLOR"));
ok("legend dots use the same colour the layer paints with",
  code.includes("background:' + l.colour"));
ok("features carry their own colour so map and legend cannot drift",
  code.includes("['coalesce', ['get', '_colour']"));
ok("the value is labelled ON the map from zoom 11, not only in a popup",
  code.includes("'restriction-labels'") && code.includes("['get','_limit']"));
ok("closures and causes are shown in words", code.includes("p.effect") && code.includes("p.cause"));
ok("the source's own free text is passed through", code.includes("p.extra_info"));
ok("the date window is shown so a stale record is visible as stale",
  code.includes("p._from") && code.includes("p._to"));
ok("the overlay is declared advisory - the router is not given it",
  /router is not given this data|Advisory/i.test(src));
ok("restrictions are off by default so they do not bury the haul routes",
  !/id="restr-[a-z_]+" checked/.test(html));

ok("street view goes through our proxy so the Google key stays server-side",
  code.includes("CONFIG.API_BASE + '/streetview") && !code.includes("maps.googleapis.com"));
ok("the FREE metadata call is made before any billable image request",
  code.indexOf("/streetview/meta") > -1 &&
  code.indexOf("/streetview/meta") < code.indexOf("/streetview?lat="));
ok("no imagery means no <img> at all, not a grey placeholder",
  code.includes("if(!meta || !meta.available) return;"));
// 2026-09-08 (§A): the marker's pop.on('open') is gone with the marker. The lookup is
// still lazy — it happens in the layer's click handler, i.e. only when a popup is
// actually opened — so the assertion is narrowed to the property that mattered: the
// lookup is NOT on the load path.
ok("imagery is only looked up when a popup is actually opened",
  /map\.on\('click', 'locations'[\s\S]{0,700}svIntoPopup\(svId/.test(code)
  && !/features\.forEach[\s\S]{0,400}svIntoPopup/.test(code));
ok("a large offset between the gate and the nearest panorama is disclosed",
  src.includes("nearest imagery is"));

ok("the KPI cards actually exist in the page now",
  /id="kpi-routes"/.test(html) && /id="kpi-vehicles"/.test(html)
  && /id="kpi-trips"/.test(html) && /id="kpi-material"/.test(html));
ok("⭐ the KPIs are ON THE MAP, not in the sidebar", /id="kpi-hud"/.test(html));
ok("and are positioned over the map canvas", /#kpi-hud\{[^}]*position:absolute/.test(html));
// 2026-09-07: moved to the TOP-LEFT of the map pane. The old assertion pinned
// top:112px right:10px, which was exactly the "tucked under the zoom stack" position the
// move exists to leave, so it is REVERSED rather than deleted — it now pins the new
// corner and refuses the old one.
// ⚠️ 2026-10-06 — REVERSED again, not deleted (map redesign, claude/map-redesign-1006.md).
// The 07 Sep floating card (top:14px left:312px, 272px wide, blur + shadow) became a flat
// BAR docked to the top of the map pane, full pane width, 72px tall. The assertion now
// pins the bar and refuses the card.
ok("the KPI bar is docked to the top of the map pane, full width, beside the sidebar",
  /#kpi-hud\{[^}]*top:0;[^}]*left:300px;[^}]*right:0;/.test(html)
  && /#kpi-hud\{[^}]*height:72px/.test(html)
  && !/#kpi-hud\{[^}]*width:272px/.test(html)
  && !/#kpi-hud\{[^}]*backdrop-filter/.test(html)
  && !/#kpi-hud\{[^}]*box-shadow/.test(html));
ok("...and reaches the edge when the sidebar is closed, clearing #menu-toggle",
  /body\.sidebar-closed #kpi-hud\{[^}]*left:0;[^}]*padding-left:176px/.test(html));
ok("the Mapbox zoom stack is pushed below the bar", /\.mapboxgl-ctrl-top-right\{ top:72px; \}/.test(html));
ok("⭐ 2026-10-06: six numbers, the last two CO2e a day and to date",
  /id="kpi-co2-day"/.test(html) && /id="kpi-co2-total"/.test(html)
  && /set\('kpi-co2-day', /.test(code) && /set\('kpi-co2-total', fmtN\(co2ToDate, 0\) \+ ' t'\)/.test(code));
// NARROWED 12 Oct 2026 (the base merge of Track A and Track B): the caption names them as lines "with no stored road
// route", not "unbaked" (the team's word); the behaviour is pinned in the F1 sandbox below
ok("⭐ CO2e sums per line AFTER the same filters, and lines with no stored road route are named, not zeroed",
  /if \(l\.co2_t != null\) co2 \+= l\.co2_t; else co2Unbaked\+\+;/.test(code)
  && /excl\. \$\{noRoute\(co2Unbaked\)\}/.test(code)
  && code.includes("const noRoute = k => `${k} line${k === 1 ? '' : 's'} not routed yet`;")   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): "not routed yet"
  && !/excl\. \$\{co2Unbaked\} unbaked/.test(code) && !/\$\{last\.co2_to_date_unbaked_lines\} unbaked/.test(code));
// 12 Oct 2026 (the base merge; Track B's merge-time item): month-kpis' co2_error reaches the bar
ok("⭐ the figures bar reads month-kpis' co2_error and prints 'carbon could not be read', with a dash, in both carbon cards",
  code.includes("const co2Err = payloads.some(p => p && p.co2_error);")
  && /if \(co2Err\) \{\s*set\('kpi-co2-day', '—'\); set\('kpi-co2-total', '—'\);\s*set\('kpi-co2-day-label', 'CO\\u2082e a day \(carbon could not be read\)'\);\s*set\('kpi-co2-total-label', 'CO\\u2082e to date \(carbon could not be read\)'\);/.test(code));
ok("⭐ CO2e to date follows the sidebar filters through the route's props",
  /\(last\.co2_to_date \|\| \[\]\)\.forEach\(c => \{[\s\S]{0,400}discFilter !== 'ALL' && c\.discipline !== discFilter/.test(code));
// 12 Oct 2026 (B2): ONE carbon fallback (conversions.FALLBACK_KG_CO2E_PER_KM, the published 0.89743) and the
// route drawer reads the SERVER's co2_t from forecast-matrix instead of multiplying its own trips × km × factor
ok("⭐ B2: the map's only emissions fallback literal is the published 0.89743 — no 0.90 / 0.9 remains",
  /vehicle_emissions_kg_co2e_per_km: \{ "_default": 0\.89743 \}/.test(code)
  && !/vehicle_emissions_kg_co2e_per_km: \{ "_default": 0\.9\b/.test(code)
  && !/pick\(F\.vehicle_emissions_kg_co2e_per_km,\s*veh\)\s*\|\|\s*0\.9/.test(code));
// NARROWED 12 Oct 2026 (the review and fix pass): the drawer sums EVERY forecast-matrix row of the route (one row per
// discipline and section) — it read the first row only, under a caption that called it the bar's figure
// NARROWED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A1 "This route"; John's "Yes, option A"): the panel no longer reads
// forecast-matrix at all; the same server co2_t, per line and month, comes from the month figures the page holds
// (month-kpis), summed over EVERY line of the route; a line with no figure is counted, never a zero
ok("⭐ B2: the drawer reads the server's co2_t per month for EVERY line of the route and sums the routed line-months",
  /\(kp\.lines \|\| \[\]\)\.forEach\(l => \{\s*if \(l\.route_id !== rid\) return;[\s\S]{0,700}if \(l\.co2_t == null \|\| kp\.co2_error\) \{ if \(q > 0\) miss\+\+; \} else \{ co2 \+= Number\(l\.co2_t\); baked \+= q; \}/.test(code)
  && !/const row=\(mtx\.routes\|\|\[\]\)\.find\(/.test(code)
  && !/trips\*round\*emis\/1000/.test(code) && !/const emis=/.test(code));
// NARROWED 12 Oct 2026 (the review and fix pass): "(est.)" is back on the label, the server's planning-estimate stamp is
// printed under the cards, a failed carbon read says so (it used to blame a missing route), and the wording says
// "no stored road route" instead of the team's word "baked"
// NARROWED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A1 "This route"; John's "Yes, option A"): the card is one of six short
// cards; the dash and "not routed yet" stay, the months left out are counted on the card's own label, and "The same
// figure as the bar." is in the card's "i"
ok("B2: no stored route shows a dash and says so, never an estimate; a partly stored window names the months it excludes",
  /c\(any \? story\.co2T\.toFixed\(1\) \+ ' t' : '—', 'CO₂e \(est\.\)' \+ co2Words \+ tip\)/.test(code)   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): "not routed yet"; the route card no longer says "read from the server"
  && /any && mm \? ', ' \+ mm \+ ' month' \+ \(mm > 1 \? 's' : ''\) \+ ' not routed yet' : \(story && !any \? ', not routed yet' : ''\)/.test(code)
  && /The same figure as the bar\.</.test(code) && !/Read from the server/.test(code)
  && !/The same figure as the bar above and the Dashboard, read from the server\./.test(code)
  && !/route not baked for this vehicle/.test(code));
// REVERSED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A1 "This route"; John's "Yes, option A"), his call 5: the stamp names
// its source, so it left the panel with the 34-word note; the card is still labelled an estimate, its "i" opens with
// "A planning estimate", and the stamp's words are in the technical guide (#t1-route-story). The carbon legend keeps its own.
ok("⭐ the drawer's CO2e card is labelled an estimate; the server's planning-estimate stamp is no longer printed in the panel (the 'i' says 'A planning estimate', the guide has the stamp's words)",
  /'CO₂e \(est\.\)' \+ co2Words \+ tip/.test(code) && !/mtx\.carbon_stamp/.test(code)
  && /id="info-route-co2" hidden><p>A planning estimate: /.test(code)
  && /not Carbon Tool figures/.test(fs.readFileSync(path.join(ROOT, "frontend", "help", "technical", "index.html"), "utf8")));
// NARROWED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A1 "This route"; John's "Yes, option A"): the flag is the month
// read's own co2_error now (the panel reads no matrix); the words and the rule are the same
ok("⭐ a failed carbon read (the month figures' co2_error) reads 'carbon could not be read', never 'not routed'",
  /if \(kp\.co2_error\) co2Error = true;/.test(code)
  && /const co2Words = story && story\.co2Error \? ', carbon could not be read'/.test(code)
  && /const any = !!story && story\.co2BakedT > 0 && !story\.co2Error,/.test(code));
ok("no label in the bar is uppercase microtext", !/\.kpi-label\{[^}]*text-transform:uppercase/.test(html)
  && !/\.kpi-label\{[^}]*font-size:9/.test(html));
ok("the KPI block is outside the sidebar element",
  html.indexOf('id="kpi-hud"') > html.indexOf('id="timeline-bar"') ||
  html.indexOf('id="kpi-hud"') > html.lastIndexOf('class="control-group"'));
ok("and calculateKPIs writes to ids that are really there",
  /id="kpi-routes-label"/.test(html) && code.includes("kpi-routes-label"));
ok("KPIs follow the timeline, not just the filters",
  /if \(typeof TL !== 'undefined' && TL\.on\) return \[TL\.month\]/.test(code));
// §9 — the four cards
// 12 Oct 2026 — REVERSED (D14, review 2.3): the From / To selects are gone; the Show-forecast window is the span of
// months with volume (forecastWindow(), from the timeline matrix), and a month chip shows one month
ok("§9: the month comes from the playhead, else the Show-forecast window (the span with volume, no From / To), else nothing",
  /function kpiMonthsOnScreen\(\)/.test(code) && !code.includes("forecast-from") && !code.includes("forecast-to")
  // NARROWED 12 Oct 2026 (Track C review): forecastWindow() may be null (no matrix), so the line reads `|| []` and an
  // empty window returns no month
  && /const \[f, t\] = forecastWindow\(\)( \|\| \[\])?;/.test(code.slice(code.indexOf("function kpiMonthsOnScreen"), code.indexOf("async function kpiFetchMonth")))
  && /return \[\];\s*\}/.test(code));
ok("§9: figures come from /api/public/month-kpis, cached per month",
  code.includes("/public/month-kpis?month=") && /KPI\.cache\[m\] = j/.test(code));
ok("§9: working days come from the server payload", /const wd = payloads\[0\]\.working_days \|\| 22/.test(code));
ok("§9: vehicles/day = vehicle-loads over months with volume, per working day",
  /const vehDay = avg\(mVeh\) \/ wd/.test(code));
// ⭐ 2026-09-03: movements and vehicles are different. Movements/day = loads per working
// day; vehicles needed = Σ per line ceil(movements/day ÷ trips one vehicle can make on
// that route), busiest month, with unbaked lines counted as unknown rather than zero.
// 2026-10-06: the label reads "Movements a day" (sentence case, no slash) — NARROWED
// 11 Oct 2026 NARROWED (the user): one load = one delivery = one TWO-WAY movement; the figure is loads per
// working day, NEVER doubled, and the label says "Two-way movements a day"
// REVERSED 9 Nov 2026 (v2.1 2.1-11b: the organisation's count, 2 movements a visit by default; a cap stays in visits): the figure is loads per working day × the
// organisation's count (PV(): 2 by default), never a literal 2; the label is the organisation's ("Lorry movements a day")
ok("§9: lorry movements/day is the loads-per-working-day figure × the organisation's count, never a literal × 2", /set\('kpi-trips', fmtN\(vehDay \* PV\(\), 0\)\)/.test(code)
  // NARROWED 11 Nov 2026 (card A-X2): the bar's label is "Movements a day" (CW().col), two lines at 1422 px, not three
  && />Movements a day</.test(html) && !/MOVES_PER_LOAD/.test(code) && !/vehDay \* 2/.test(code)
  && code.includes("if (tl) { tl.textContent = CW().col; tl.title = CW().note; }"));
ok("§9: ⭐ vehicles needed is ceil(movements ÷ trips-per-vehicle-day) per line, from the route's cycle",
  /fleet \+= Math\.ceil\(\(l\.vehicle_loads \/ wd\) \/ l\.trips_per_vehicle_day\)/.test(code));
// NARROWED 12 Oct 2026 (the base merge): the words a person reads are "no stored route" / "with no stored road route"
ok("§9: ⭐ a line with no stored road route is counted as unknown, never as zero vehicles",
  /else unbakedLines\+\+;/.test(code) && code.includes("'not routed yet'")   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): "not routed yet"
  && code.includes("line${unbakedLines === 1 ? '' : 's'} not routed yet)")
  && !code.includes("'not baked'") && !code.includes("'s'} unbaked)"));
ok("the bar's method note and the alternatives note say 'stored road route', not 'baked'",
  code.includes("Active routes = the routes on the map that match the filters.")   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): the method note is short; its detail is in T10
  && code.includes("Vehicles = lorries needed in a driver's day (a planning figure)") && code.includes("if (note) note.textContent = n ? n.toLocaleString('en-GB') : 'none';")   // NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8): a count beside the label
  && !code.includes("every baked route matching") && !code.includes("(baked cycle)") && !code.includes("'none baked"));
ok("§9: the fleet figure is the busiest month's, not the average", /const fleet = Math\.max\(\.\.\.mFleet\)/.test(code));
ok("§9: no card says trips equal vehicles", !code.includes("Trips = vehicle loads on every line"));
ok("§9: material/day is in the map unit", /qtyDay = avg\(mQty\) \/ wd/.test(code) && code.includes("kpi-material-label"));
ok("§9: filters apply - origin/dest/IPT on the route, discipline on the LINE",
  /discFilter !== 'ALL' && l\.discipline !== discFilter/.test(code));
ok("§9: an empty month says so and hides the breakdown, no zeros",
  code.includes("No approved forecast in this month.")
  && /if \(!mVeh\.length\) \{[\s\S]{0,600}setHTML\('kpi-breakdown', ''\)/.test(code));
// §D: and the SWITCHER goes with them — a switcher over nothing invites a click that
// changes nothing
ok("§D: an empty month hides the switcher too",
  /if \(!mVeh\.length\) \{[\s\S]{0,600}setHTML\('kpi-switch', ''\)/.test(code));
// 2026-10-06: the breakdown is in the SIDEBAR (#kpi-moving), shown only while a month
// is on screen; the rows keep the .kpi-chip name the browser check reads
ok("⭐ 2026-10-06: the breakdown lives in the sidebar, hidden when no month is on screen",
  html.indexOf('id="kpi-moving"') < html.indexOf('id="restrictions-group"')
  && html.indexOf('id="kpi-breakdown"') < html.indexOf('id="kpi-hud"')
  && (code.match(/showMoving\(false\)/g) || []).length >= 2 && /showMoving\(true\)/.test(code));
// 🔴 REPLACED 2026-09-08 (§D). Two stacked chip rows (discipline, then material when
// the month mixed materials) became ONE row with a three-way switcher. Stacking every
// answer made the card a column; the human asked for one card.
ok("§D: ONE chip row, with a Discipline | IPT | Work section switcher",
  /id="kpi-switch"/.test(html) && /id="kpi-breakdown"/.test(html)
  && !/id="kpi-by-discipline"/.test(html) && !/id="kpi-by-material"/.test(html)
  && /const KPI_BY = \[\['discipline', 'Discipline'\], \['ipt', 'Team'\], \['section', 'Work section'\]\]/.test(code)
  && /KPI_BY\[1\]\[1\] = TEAM/.test(code));   // relabelled with the tenant's word once the overlay lands
ok("§D: discipline is the default", /by: 'discipline'/.test(code));
ok("§D: the switch recomputes rather than re-rendering a cached grouping",
  /function setKpiBy\(k\) \{[\s\S]{0,320}applyFilters\(\);/.test(code));
// 12 Oct 2026 (review §3 row 3) — NARROWED: the section chip prints the work section's NAME
// from WS_NAMES, and falls back to the code only when the package has not named it
ok("§D: IPT comes from the route, discipline and section from the line (named via WS_NAMES, code as the fallback)",
  /KPI\.by === 'ipt' \? \(teamText\(rp\.ipt\) \|\| 'no ' \+ TEAM\.toLowerCase\(\)\)/.test(code)
  && /KPI\.by === 'section' \? \(l\.section_id \? \(\(\(\(window\.WS_NAMES \|\| \{\}\)\[l\.section_id\]\) \|\| \{\}\)\.name \|\| l\.section_id\) : 'no work section'\)/.test(code)
  && !/KPI\.by === 'section' \? \(l\.section_id \|\| 'no work section'\)/.test(code));
// 12 Oct 2026 (fix pass, F1) — NARROWED: the guard is the months AND filters on screen, no longer a call counter (the
// counter dropped every fetch that took longer than one tick, so the bar never rendered during Play)
ok("§9: a stale fetch cannot overwrite a newer month (guarded by the months and filters on screen, not a call counter)",
  /if \(KPI\.onScreen !== onScreen\) return;/.test(code) && /KPI\.onScreen = onScreen;/.test(code)
  && !/if \(seq !== KPI\.seq\) return;/.test(code));
ok("§9: the forecast toggle recomputes the cards (NARROWED 28 Oct 2026 (task 0a): no rail highlight between)",
  /src\.setData\(currentData\);\s*applyFilters\(\);/.test(code) && !/applyRailHighlight/.test(code));
ok("§9: never actuals", !/actual/.test(code.slice(code.indexOf("function calculateKPIs"), code.indexOf("function calculateKPIs") + 5000)));
ok("scrubbing the timeline recalculates them",
  /applyZoneMonth\(m\);[\s\S]{0,500}applyFilters\(\);/.test(code));
ok("the card label says which question it is answering", code.includes("'Routes in '"));

ok("the ant-march animation runs only while the timeline is playing",
  code.includes("if(!TL.playing)"));
ok("and the arrowheads stand still when it stops (NARROWED 28 Oct 2026 (task 0a): DASH_SOLID went with the rail's march; NARROWED 24 Nov 2026 (card 3): dots, not lanes; NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))", /if\(!TL\.playing\)\{ _flowRAF=null; _flowLast=null; setFlowMarks\(_flowClock\); return; \}/.test(code) && !code.includes("DASH_SOLID"));
ok("stopping playback cancels the rAF loop rather than letting it spin for ever",
  code.includes("cancelAnimationFrame(_flowRAF)"));
ok("starting playback starts it", code.includes("startFlowAnimation();"));

// z-order is add order: outbound must be added FIRST so inbound draws on top of it
ok("⭐ inbound (laden) is added AFTER outbound, so it renders on top",
  code.indexOf("'id': 'outbound-lines'") < code.indexOf("'id': 'inbound-lines'"));
ok("and each casing still sits under its own core line",
  code.indexOf("'id': 'outbound-lines-casing'") < code.indexOf("'id': 'outbound-lines'") &&
  code.indexOf("'id': 'inbound-lines-casing'") < code.indexOf("'id': 'inbound-lines'"));
ok("the reason is written down where the order is easy to reverse by accident",
  /LAYER ADD ORDER IS Z-ORDER/.test(src));

// NARROWED 17 Oct 2026: OFFSET_OUT is no longer its own ramp, it IS OFFSET_IN (both legs left of
// their own travel, below), so it collapses at zoom 17 because OFFSET_IN does.
ok("the direction offset collapses at high zoom instead of holding 4px",
  /OFFSET_IN\s*=[^;]*17,\s*0\]/.test(code) && /OFFSET_OUT\s*=\s*OFFSET_IN\s*;/.test(code));
// 🔴 17 Oct 2026 — the two legs' offsets have the SAME sign. line-offset is measured from each
// line's own direction (negative = left), and every stored leg runs the way its lorry drives:
// laden origin -> destination, the return destination -> origin (test_phase5a pins the bake and
// the feed). The old mirror (OFFSET_OUT +4 at zoom 12) was right of the return's own travel =
// the laden leg's side, so a route coming back the way it went drew its amber dots under its
// green ones on one edge of the road (seen on a demo copy at zoom 11-14).
{
  const ramp = (name) => { const m = code.match(new RegExp(name + "\\s*=\\s*(\\[[^;]*\\]);")); return m ? m[1] : null; };
  const inRamp = ramp("OFFSET_IN");
  const stops = inRamp ? (inRamp.match(/(-?\d+(?:\.\d+)?)/g) || []).map(Number) : [];
  // ['interpolate', ['linear'], ['zoom'], z, v, z, v, ...] -> the values are every second number
  const vals = stops.filter((_, i) => i % 2 === 1);
  ok("🔴 17 Oct: both legs are offset to the SAME side of their own travel (OFFSET_OUT = OFFSET_IN)",
    /const OFFSET_OUT\s*=\s*OFFSET_IN\s*;/.test(code));
  ok("🔴 17 Oct: ...and that side is LEFT (every OFFSET_IN stop <= 0, at least one < 0): the UK drives on the left",
    vals.length >= 4 && vals.every(v => v <= 0) && vals.some(v => v < 0), JSON.stringify(vals));
  ok("🔴 17 Oct: the mirror ramp (+1 at 7, +4 at 12) is gone from the map",
    !/OFFSET_OUT\s*=\s*\['interpolate'[^;]*7,\s*1,\s*12,\s*4/.test(code));
  ok("17 Oct: the empty leg's core AND casing use OFFSET_OUT, the laden leg's both OFFSET_IN",
    /'id': 'outbound-lines-casing'[\s\S]{0,400}'line-offset': OFFSET_OUT/.test(code)
    && /'id': 'outbound-lines',[\s\S]{0,400}'line-offset': OFFSET_OUT/.test(code)
    && /'id': 'inbound-lines-casing'[\s\S]{0,400}'line-offset': OFFSET_IN/.test(code)
    && /'id': 'inbound-lines',[\s\S]{0,400}'line-offset': OFFSET_IN/.test(code));
  ok("17 Oct: the reason is written where someone would 'restore' the mirror",
    /BOTH LEGS GO LEFT OF THEIR OWN TRAVEL/.test(src) && /Do not "restore" the mirror/.test(src));
  // REVERSED 23 Oct 2026: the k = 1.25 casing note went with the dots; the casing is a fixed 2.4 px around a solid core now
  ok("17 Oct / 23 Oct: the k = 1.25 casing note is gone with the dotted legs; the solid-line note stands in its place",
    !/that paragraph ASSUMED opposite signs/.test(src) && /idea 1 'Atlas'\): the legs are SOLID cased lines/.test(src));
}
// NARROWED 24 Nov 2026 (John, the route lines rethink, card 1): thinner, 4.6 px at zoom 16 (was 6)
ok("line width keeps scaling with zoom (NARROWED 23 Oct 2026: 6 px at zoom 16; NARROWED 24 Nov 2026: 4.6 px)", /WIDTH_CORE\s*=[^;]*16,\s*4\.6\]/.test(code));
ok("no hard-coded offset ramp survives inside a layer definition",
  !/'line-offset': \['interpolate'/.test(code));

// =============================================================================
// IPT / Work Section alignment overlay
// =============================================================================
// Source-level only. The behaviour of the band splitter is asserted against the
// real 8.8 MB alignment file in backend/tests/test_ipt_overlay.js.

// G2 (16 Sep): the module is map/overlay.js — product code only. The band table, the
// section names, the boundaries and the geometry are the tenant's, and the harness
// reads them from the DEMO package so the data-shaped assertions still have data.
const IPTF = path.join(ROOT, "map", "overlay.js");
ok("map/overlay.js exists", fs.existsSync(IPTF));
const iptSrc = fs.existsSync(IPTF) ? fs.readFileSync(IPTF, "utf8").replace(/\r\n?/g, "\n") : "";
// 29 Sep: the theme lives in map/config.js; read it for the rebrand assertions below.
const cfgSrc = fs.readFileSync(path.join(ROOT, "map", "config.js"), "utf8").replace(/\r\n?/g, "\n");
ok("map/ipt_segments.js is gone", !fs.existsSync(path.join(ROOT, "map", "ipt_segments.js")));
const demoPkg = JSON.parse(fs.readFileSync(path.join(ROOT, "demo", "uk-corridor.package.json"), "utf8"));
const demoOv = JSON.parse(demoPkg.tables.config.find(r => r.key === "overlay").value);

ok("index.html loads it", /src=["']overlay\.js(\?v=\d+)?["']/.test(html));
// ⭐ The cache-buster is not cosmetic. A browser revalidates the .html far more
// eagerly than the scripts it loads, so both files can be uploaded correctly and
// the OLD script still run — indistinguishable from forgetting to upload it.
ok("...with a ?v= cache-buster", /src=["']overlay\.js\?v=\d+["']/.test(html));
ok("and it ships EMPTY defaults, filled by applyOverlayPackage() from the API",
  /window\.IPT_SEGMENTS = window\.IPT_SEGMENTS \|\| \[\];/.test(iptSrc)
  && /window\.applyOverlayPackage = function/.test(iptSrc));
ok("it is a plain script tag, not a new CDN dependency",
  !/https?:\/\/[^"']*overlay\.js/.test(html));

ok("the alignment layer is coloured from ipt_colour",
  /'line-color':\s*\['coalesce',\s*\['get',\s*'ipt_colour'\]/.test(code));
ok("with a fallback colour if the package carries no band colour",
  /\['get',\s*'ipt_colour'\],\s*'#64748B'\]/.test(code));
ok("the fixed black alignment colour is gone",
  !/'id': 'rail-alignment'[\s\S]{0,400}'line-color':\s*'#000000'/.test(code));
// --- the 2026-08-28 polish pass ------------------------------------------------
// The first cut used one layer at two widths (Main Track 2.5, everything else 1.2).
// The polish spec replaced that: ONE width, Main Track only, side tracks moved off
// the package view entirely. Both halves are asserted, because dropping the filter
// and keeping the width would look right in a diff and wrong on the map.
ok("⭐ the IPT layer is Main Track only",
  /'id': 'rail-alignment',[\s\S]{0,700}'filter':[\s\S]{0,200}\['==',\s*\['get',\s*'align_type'\],\s*'Main Track'\]/.test(code));
// 🔴 REVERSED 2026-09-01. The user asked for a continuous corridor and chose full
// continuity over the 30%-opacity version, so the civil layer now DRAWS bridges
// rather than excluding them. The assertion is reversed, not removed — it is the
// record of a decision that has now flipped three times (phantom lines -> cut ->
// faint bridges -> gone -> solid), and each flip has to be deliberate.
ok("🔴 the gap bridges are drawn SOLID on the civil layer, by request",
  !/'id': 'rail-alignment',[\s\S]{0,900}'filter':[\s\S]{0,200}\['!=',\s*\['get',\s*'is_bridge'\],\s*true\]/.test(code));
ok("it draws at ONE width, not two",
  /'id': 'rail-alignment',[\s\S]{0,900}'line-width':\s*2\.5,/.test(code));
ok("the old two-width case expression is gone",
  !/\['case',\s*\['==',\s*\['get',\s*'align_type'\],\s*'Main Track'\],\s*2\.5,\s*1\.2\]/.test(code));

// Gap bridges — REMOVED 2026-08-30 at the user's request
// ⚠️ These assertions are reversed rather than deleted. The point they were making
// — that a gap must not be silently invented, and must not be silently hidden
// either — still holds; it is now enforced from the other side. The geometry cut
// itself is untouched.
ok("⭐ the bridge layer is gone", !code.includes("'id': 'rail-alignment-bridge'"));
ok("and nothing still tries to toggle or filter it",
  !/toggleLayer\('rail-alignment-bridge'/.test(code) &&
  !/setFilter\('rail-alignment-bridge'/.test(code));
ok("⭐ but the GEOMETRY CUT survives — the 239.5 km of phantom straights stay out",
  /var GAP_SPLIT = true/.test(iptSrc));
ok("and the builder still emits the is_bridge flag, so nothing downstream breaks",
  /p\.is_bridge = /.test(iptSrc));
// 🔴 The consequence of drawing them solid, and it is the whole risk of the change:
// nothing in the PICTURE now separates measured geometry from an interpolation
// across ~60 km of missing survey, on a client-visible map. Two things carry the
// caveat instead, and both are asserted so neither can quietly go.
ok("🔴 the click popup declares an interpolated stretch",
  /No survey on this stretch\./.test(code) && /p\.is_bridge/.test(code));   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): shorter, no "alignment file"
ok("...and says plainly that it is not measured geometry",
  /The line is filled in, not measured\./.test(code) && !/measured geometry/.test(code));   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): no "geometry"
// NARROWED 23 Oct 2026: the word "interpolated" only ever lived in a comment on the dotted legs (gone with them); the
// legend note's own words are pinned instead
ok("the sidebar legend no longer claims there are breaks in the line (NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8): nor carries the survey note)",
  !/Breaks in the line/.test(html) && !/Gaps in the survey are filled in/.test(html));
ok("⭐ the reason it was made solid is written next to the layer",
  /drawn SOLID, at full opacity/.test(src) && /honest-presentation alternative is one number/.test(src)
  && !/open-questions\.md/.test(src));   // G2: the product does not cite one project's notes
ok("the boundary labels still flag a tick with no surveyed track under it",
  /no surveyed alignment here/.test(code));

// Survey layer
ok("the original continuous alignment survives as its own layer",
  code.includes("'id': 'rail-alignment-survey'"));
ok("⭐ fed from the RAW alignment data, so the IPT cuts cannot reach it",
  /addSource\('alignment-survey-source',\s*\{\s*type:\s*'geojson',\s*data:\s*alignment_data\s*\}/.test(code));
ok("styled as it was before the overlay — black, 1.5 px",
  /'id': 'rail-alignment-survey'[\s\S]{0,400}'line-color':\s*'#000000'[\s\S]{0,120}'line-width':\s*1\.5/.test(code));
ok("with its own independent checkbox", /id="layer-alignment-survey"/.test(html) &&
  /onchange="toggleLayer\('rail-alignment-survey', this\.checked\)"/.test(html));
// ⚠️ inline handlers have to come out first: `onchange="...this.checked)"` contains
// the literal word `checked`, so a naive test for the ATTRIBUTE matches every
// wired checkbox and this assertion would fail on a correctly-unchecked box.
const htmlNoHandlers = html.replace(/\son\w+="[^"]*"/g, "");
ok("and it is OFF by default, so the IPT view is what opens",
  !/id="layer-alignment-survey"[^>]*\schecked[\s>]/.test(htmlNoHandlers));
ok("while the IPT layer IS on by default",
  /id="layer-alignment"[^>]*\schecked[\s>]/.test(htmlNoHandlers));

// ⭐ add order is z-order in this file: survey under bridges under solid track
ok("⭐ the survey layer is added first, so it sits under the IPT layers",
  code.indexOf("'id': 'rail-alignment-survey'") < code.indexOf("'id': 'rail-alignment-underlay'"));
ok("⭐ and the underlay before the solid track, so the package colour reads on top",
  code.indexOf("'id': 'rail-alignment-underlay'") < code.indexOf("'id': 'rail-alignment',"));
ok("the reason for that order is written down next to it",
  /ADD ORDER IS THE Z-ORDER/.test(src));

// the three parts of the IPT view move together
ok("toggling the IPT view hides both legend blocks",
  /function toggleAlignment[\s\S]{0,500}\['ipt-legend'\]\.forEach/.test(code) && !/ipt-legend-note/.test(src));   // NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8): one block now
// NARROWED 29 Sep 2026: the note used to quote the first tenant's figure ("~60 km has no
// surveyed Main Track"); a tenant-neutral map explains the rule, not one alignment's number.
ok("the legend explains what a fainter segment means",
  /no surveyed main track/i.test(html) && !/id="ipt-legend-note"/.test(html));   // NARROWED 23 Oct 2026, as above; NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8): the line's popup says it, the panel note is gone
ok("🔴 …and carries no first-tenant figure (no '~60 km', no '7 package edges')",
  !/~60/.test(html) && !/7 package edges/.test(html));

// clicking a bridge must explain itself
ok("⭐ the boundary ticks answer a click too — a mark with no line under it is "
   + "where an explanation is needed most",
  /\['ws-boundary-ticks', 'ws-boundary-labels'\]\.forEach/.test(code));
ok("and that popper is wired ONCE, like the alignment one",
  /WS_POPUP_WIRED/.test(code) &&
  /function setupWsBoundaryPopup\(\)\s*\{\s*if\s*\(WS_POPUP_WIRED\)\s*return;/.test(code));
ok("⭐ it says when there is no surveyed alignment, and how far the nearest is",
  code.includes("No survey here.") && /The nearest surveyed track is \$\{p\.track_gap_m\} m away/.test(code));   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): shorter
ok("and it names the two sections in full, not just their codes",
  /window\.WS_NAMES\[c\]/.test(code));

// --- 2026-08-28: the mandated palette ------------------------------------------
// The rule is that no IPT colour may reuse a hex the map spends on a route, a
// forecast, a selection or temporary haul — otherwise "this stretch is IPT 6"
// and "this route is laden" become the same colour, and the route layers are
// the ones carrying money. Checked against the real source both ways.
// G2: the product theme's route / forecast / selection hexes, as overlay.js reserves them.
// 29 Sep 2026: the ink is #1F2024 (Wayscope); #0F172A is retired and must not come back.
const RESERVED = ["#059669", "#f59e0b", "#C2790B", "#3B82F6", "#DC2626", "#2563EB", "#1F2024"];
ok("the reserved list in overlay.js is exactly the theme's route colours",
  RESERVED.every(r => iptSrc.toLowerCase().includes(r.toLowerCase())));
ok("REBRAND (29 Sep): the retired G2 ink #0F172A is gone from the map, its config and overlay.js",
  !/#0F172A/i.test(code) && !/#0F172A/i.test(iptSrc) && !/#0F172A/i.test(cfgSrc));
// NARROWED 24 Nov 2026 (John, the route lines rethink, Q1 / Q4): the stock blues leave the map's config: the forecast line
// (heat map Off) and the brand are the sign blue #0B4EA2, the forecast casing is WHITE (it was the ink); still no orange
ok("REBRAND: the map's brand ink is #1F2024 and its forecast routes stay blue (no orange on the map) (NARROWED 24 Nov 2026: the sign blue on a white casing)",
  // NARROWED 27 Nov 2026 (claude/route-line-spec): the forecast line and its casing left the config for the route-line
  // table (RLSP.month_line, the page's copy); the config keeps the brand pair, today's line values are pinned on the copy
  /brandDark:\s+"#1F2024"/.test(cfgSrc) && !/forecastCasing:/.test(cfgSrc.replace(/\/\/[^\n]*/g, ''))
  && /brand:\s+"#0B4EA2"/.test(cfgSrc) && !/\bforecast:/.test(cfgSrc.replace(/\/\/[^\n]*/g, '')) && !/#FF8C14/i.test(cfgSrc)
  // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128), Q2: the heat map Off is the route blue #0051C4 (still blue, never orange)
  && RLS.load("map").public_map.month_line.color === "#0051C4" && RLS.load("map").public_map.month_line.casing === "#FFFFFF"
  && !/#2563EB|#3B82F6/i.test(cfgSrc.replace(/\/\/[^\n]*/g, '')));
// 11 Oct 2026 NARROWED (the user): "corridor map" is now "public map" wherever a person reads the name
ok("REBRAND: the map is titled Wayscope, defaults its tenant to Wayscope, and never says Modus",
  /<title>Wayscope — public map<\/title>/.test(html) && !/<title>[^<]*corridor map/i.test(html) && /let TENANT = \{ name: 'Wayscope',/.test(code)
  && !/\bModus\b/.test(html) && !/\bModus\b/.test(iptSrc) && !/\bModus\b/.test(cfgSrc));
ok("REBRAND: the map's head carries the favicon links and the ink theme-color",
  /<link rel="icon" href="\/favicon\.ico" sizes="32x32">/.test(html) && /<link rel="manifest" href="\/site\.webmanifest">/.test(html)
  && /<meta name="theme-color" content="#1F2024">/.test(html));
// the band colours come from the DEMO package now
const bandHexes = demoOv.bands.map(b => String(b.colour || "").toLowerCase());
ok("the demo band table declares a colour for every band", bandHexes.length === 6 && bandHexes.every(h => /^#[0-9a-f]{6}$/.test(h)),
  `got ${bandHexes.length}`);
ok("⭐ NO IPT colour reuses a reserved route / forecast / selection hex",
  RESERVED.every(r => !bandHexes.includes(r.toLowerCase())),
  `clash: ${RESERVED.filter(r => bandHexes.includes(r.toLowerCase())).join(", ")}`);
ok("and the demo's underlay (none) or its colour is clear of them too",
  !demoOv.underlay || !RESERVED.map(r => r.toLowerCase()).includes(String(demoOv.underlay.colour || "").toLowerCase()));
ok("the reserved list is in the source, with the rule it protects, so a future "
   + "palette edit has something to check against",
  /IPT_RESERVED_COLOURS/.test(iptSrc) && /route layers are the ones that carry money/.test(iptSrc));
// ⭐ The property being guarded: one distinct colour per TEAM, none of them a route
// colour. The demo has three teams across six bands; the palette-measurement prose
// that used to sit beside one project's band table (ΔE2000, deuteranopia) went with
// that table — it described those six hexes, not the product.
const demoTeams = [...new Set(demoOv.bands.map(b => b.ipt))];
const hexByTeam = Object.fromEntries(demoOv.bands.map(b => [b.ipt, String(b.colour).toLowerCase()]));
ok("the demo's three teams each have ONE colour, used on every band they own",
  demoTeams.length === 3 && demoOv.bands.every(b => hexByTeam[b.ipt] === String(b.colour).toLowerCase()));
ok("⭐ the three team colours are distinct — no two share a hex",
  new Set(Object.values(hexByTeam)).size === 3);
ok("the first-cut greens and ambers are gone from every band",
  !bandHexes.includes("#c6841d") && !bandHexes.includes("#039e86"));
ok("and so is the whole indigo/violet run that made three bands unreadable",
  !["#4338ca", "#6d28d9", "#5b21b6"].some(h => bandHexes.includes(h)));
ok("⭐ the #6D28D9 collision is GONE, not just documented — from product code and the demo",
  !/colour: '#6D28D9'/.test(iptSrc) && !bandHexes.includes("#6d28d9"));
ok("the underlay falls back to a LIGHT wash, not a deep colour competing for hue",
  /'line-color': \(window\.IPT_UNDERLAY \|\| \{\}\)\.colour \|\| '#C4B5FD'/.test(code)
  && !/\.colour \|\| '#5B21B6'/.test(code));

// ---- G2: team ids never reach the screen ------------------------------------------
ok("G2: the overlay response's team names fill TEAM_LABELS",
  /\(o\.teams \|\| \[\]\)\.forEach\(t => \{/.test(code) && /TEAM_LABELS\[String\(t\.id\)/.test(code));
ok("G2: teamText() maps every team id in a value to the tenant's name, leaving other text alone",
  /function teamText\(v\)/.test(code) && /\\bipt\\s\*\[-_ \]\?\\s\*\(\[1-6\]\)\\b\/gi/.test(code));
ok("G2: an unnamed slot reads '<team word> <n>', never the id",
  /TEAM_LABELS\[k\] \|\| \(TEAM \+ ' ' \+ k\.replace\(\/\^IPT\[-_\]\?\/, ''\)\)/.test(code));
ok("G2: the team filter keeps the raw value but shows the name",
  /fill\('filter-ipt', ipts, teamText\)/.test(code) && /value="\$\{v\}">\$\{text \? text\(v\) : v\}/.test(code));
ok("G2: the compound popup shows the team's name",
  /<b>\$\{TEAM\}:<\/b> \$\{teamText\(props\.ipt\)\}/.test(code));
ok("G2: no team value is interpolated raw into the page",
  !/\$\{props\.ipt\}/.test(code) && !/\$\{rp\.ipt\}/.test(code));
// behaviour, not just text: run the two helpers as the page defines them
{
  const grab = (name) => { const m = code.match(new RegExp("function " + name + "\\(([^)]*)\\) \\{[\\s\\S]*?\\n    \\}")); return m && m[0]; };
  const fnSrc = [grab("teamName"), grab("teamText")].join("\n");
  const mk = new Function("TEAM_LABELS", "TEAM", fnSrc + "; return { teamName, teamText };");
  const T = mk({ IPT1: "North Team", IPT3: "South Team" }, "Team");
  ok("G2: teamText('IPT1') is the tenant's name", T.teamText("IPT1") === "North Team", T.teamText("IPT1"));
  ok("G2: teamText('IPT 3 / IPT6') names both, an unnamed slot reads 'Team 6'",
    T.teamText("IPT 3 / IPT6") === "South Team / Team 6", T.teamText("IPT 3 / IPT6"));
  ok("G2: free text is left alone", T.teamText("Contractor A") === "Contractor A" && T.teamText("") === "" && T.teamText(null) === null);
  ok("G2: a word that merely contains 'ipt' is not touched", T.teamText("receipt 3") === "receipt 3", T.teamText("receipt 3"));
}

// ---- G2, REVERSED: one project's band facts no longer ship ------------------------
// These assertions used to pin the Alliance 1 band table, its palette measurements
// and its disputed work-section ownership. That table is tenant data now (it travels
// in that tenant's package, held offline). Each is REVERSED rather than deleted: the
// product code must not carry those facts again, so a paste-back of the old
// ipt_segments.js is caught here.
const productMap = iptSrc + "\n" + html;
ok("REVERSED: no ΔE2000 palette record for one project's hexes in product code", !/ΔE2000/.test(iptSrc));
ok("REVERSED: no deuteranopia table for one project's bands", !/deuteranopia/.test(iptSrc));
ok("REVERSED: the 'deliberately the WEAKEST' palette note left with its table", !/deliberately the WEAKEST/.test(iptSrc));
ok("REVERSED: ...and so did the dotted-route dependency note", !/dependency of this palette/.test(iptSrc));
ok("REVERSED: the six hue-family list left with its table", !/jade, violet, teal blue/.test(iptSrc));
for (const [ipt, hex] of [["IPT 6", "#0F766E"], ["IPT 1", "#4C1D95"], ["IPT 2", "#155E75"],
                          ["IPT 3", "#57534E"], ["IPT 4", "#92400E"], ["IPT 5", "#831843"]]) {
  ok(`REVERSED: ${ipt}'s ${hex} is not hard-coded as a band colour in product code`,
    !iptSrc.includes(`colour: '${hex}'`) && !new RegExp(`ipt: '${ipt}'`).test(productMap));
}
ok("REVERSED: no measured colour-blind figures for one project's pairs", !/IPT 1 \/ IPT 2\s+19\.5/.test(iptSrc));
ok("REVERSED: no brief-figure warning for one project's palette", !/Do not restore 13\.5/.test(iptSrc));
ok("REVERSED: no one-hex palette fix on record in product code", !/#7C3AED/.test(iptSrc));
ok("REVERSED: the A1/A2 ~141+930 discrepancy is not in product code", !/141\+930/.test(productMap));
ok("REVERSED: no WS13 ownership ruling in product code", !/WS13/.test(productMap));
ok("REVERSED: ...and no band row moving it", !/ws: \['WS2', 'WS13'\]/.test(iptSrc));
ok("REVERSED: no WS14/WS15 open question in product code", !/WS1[45]\b/.test(productMap));
ok("REVERSED: no WS 7.1–7.4 subdivision note in product code", !/WS 7\.1/.test(productMap));
ok("REVERSED: no IPT_SEGMENTS_VERSION stamp — the package carries its own version", !/IPT_SEGMENTS_VERSION/.test(iptSrc));
ok("REVERSED: no ?v=9 file pairing to keep in step", !/ipt_segments\.js\?v=9/.test(html));
ok("REVERSED: no 'Outside A1' band name anywhere in product map code", !/Outside A1/.test(productMap));
ok("REVERSED: no project scope-diagram citations in product map code", !/scope diagram v1\.0|IPT Matrix/.test(productMap));
ok("G2: no alignment.js on disk", !fs.existsSync(path.join(ROOT, "map", "data", "alignment.js")));
ok("G2: no chainage.js on disk", !fs.existsSync(path.join(ROOT, "map", "data", "chainage.js")));
ok("G2: no evr_rail.js on disk", !fs.existsSync(path.join(ROOT, "map", "data", "evr_rail.js")));

// --- IPT 6 superstructure underlay --------------------------------------------
ok("there is an underlay layer", code.includes("'id': 'rail-alignment-underlay'"));
ok("⭐ it is added AFTER survey and BEFORE the civil track, so the package "
   + "colour stays the primary read",
  code.indexOf("'id': 'rail-alignment-survey'") < code.indexOf("'id': 'rail-alignment-underlay'") &&
  code.indexOf("'id': 'rail-alignment-underlay'") < code.indexOf("'id': 'rail-alignment',"));
ok("it is wider than the civil track",
  /'id': 'rail-alignment-underlay'[\s\S]{0,900}'line-width': \(window\.IPT_UNDERLAY/.test(code));
ok("its colour, width and opacity come from the package's underlay object, not three literals",
  /window\.IPT_UNDERLAY = o\.underlay \|\| null;/.test(iptSrc)
  && /'line-color': \(window\.IPT_UNDERLAY \|\| \{\}\)\.colour/.test(code));
ok("⭐ it runs the whole mainline, not just one team's civil band — "
   + "so it is filtered by align_type and the muted flag, never by chainage",
  /'id': 'rail-alignment-underlay'[\s\S]{0,700}\['!=', \['get', 'muted'\], true\]/.test(code));
// reversed with the civil layer above: an underlay with holes under a continuous
// civil line reads as a rendering fault rather than as missing data
ok("⭐ and it includes bridges, matching the civil layer",
  !/'id': 'rail-alignment-underlay'[\s\S]{0,700}\['!=', \['get', 'is_bridge'\], true\]/.test(code));

// --- per-IPT selection ---------------------------------------------------------
ok("the legend rows are checkboxes now",
  /input type="checkbox" id="\$\{iptCheckboxId/.test(code));
ok("still generated from IPT_SEGMENTS, not hand-typed",
  code.includes("window.iptLegendRows()"));
ok("ticking one re-filters rather than rebuilding the GeoJSON",
  code.includes("function applyIptFilter") && !/applyIptFilter[\s\S]{0,600}buildIptAlignment/.test(code));
ok("the filter is a membership test on ipt",
  /\['in', \['get', 'ipt'\], on\]/.test(code));
ok("the civil filter is applied in exactly one place now the bridges are gone",
  (code.match(/\['in', \['get', 'ipt'\], on\]/g) || []).length === 1);
ok("⭐ the IPT 6 checkbox drives the UNDERLAY, not the civil filter",
  /toggleUnderlay\(this\.checked\)/.test(code) &&
  /function toggleUnderlay[\s\S]{0,140}rail-alignment-underlay/.test(code));
ok("⭐ and unchecking it leaves every civil colour where it was — the underlay's team is "
   + "always in the civil set",
  /const on = \[underlayKey\(\)\]/.test(code));
ok("the reason that asymmetry exists is written down",
  /The underlay band is NOT in the civil filter/.test(src));
ok("all boxes start ticked",
  /type="checkbox" id="\$\{iptCheckboxId\(r\.ipt\)\}" checked/.test(code));
ok("a missing checkbox is treated as ticked, so the filter cannot blank the map "
   + "if the legend failed to render",
  /!el \|\| el\.checked/.test(code));
ok("the checkbox id is derived, not hand-listed per IPT",
  /function iptCheckboxId/.test(code));
ok("hiding the whole alignment hides the underlay too",
  /function toggleAlignment[\s\S]{0,500}rail-alignment-underlay/.test(code));
ok("the underlay legend row says what it is — the package's label, else 'corridor underlay'",
  /\(window\.IPT_UNDERLAY \|\| \{\}\)\.label \|\| 'corridor underlay'/.test(code));

// --- 2026-08-30: work-section boundary ticks -----------------------------------
ok("there is a boundary source", code.includes("addSource('ws-boundary-source'"));
ok("memoised like the other two builds",
  /WS_BOUNDS\s*=\s*null/.test(code) && /if\s*\(WS_BOUNDS\)\s*return WS_BOUNDS/.test(code));
ok("a tick layer and a label layer", code.includes("'id': 'ws-boundary-ticks'") &&
  code.includes("'id': 'ws-boundary-labels'"));
ok("⭐ ticks are a SYMBOL layer, not a line — a fixed ground length would be one "
   + "pixel at corridor zoom and half the viewport at zoom 16",
  /'id': 'ws-boundary-ticks', 'type': 'symbol'/.test(code));
ok("⭐ rotated to lie ACROSS the alignment, not along it",
  /'text-rotate': \['get', 'tick_rotate'\]/.test(code) &&
  /'text-rotation-alignment': 'map'/.test(code));
ok("and tick_rotate is the local bearing plus 90",
  /brg \+ 90/.test(iptSrc));
// Phase 5b: ticks 11 -> 8, labels 13 -> 11. At 11 the ticks were effectively
// absent — you had to already be looking at a boundary to find one.
ok("ticks from zoom 8, so they are visible at corridor zoom",
  /'id': 'ws-boundary-ticks'[\s\S]{0,400}'minzoom': 8/.test(code));
ok("⭐ labels from zoom 11, three levels after the ticks appear",
  /'id': 'ws-boundary-labels'[\s\S]{0,400}'minzoom': 11/.test(code));
ok("⭐ only every OTHER boundary is labelled below zoom 13 — boundaries a few km "
   + "apart collide",
  /\['%', \['get', 'idx'\], 2\]/.test(code));
ok("...stepped on zoom in the TEXT-FIELD, because ['zoom'] does not work in a filter",
  /'text-field': \['step', \['zoom'\]/.test(code));
ok("...and the unlabelled ones are hidden with an EMPTY text-field, never opacity 0",
  !/'text-opacity': 0/.test(code));
ok("the boundary index is stamped on the data, not guessed in the expression",
  /properties\.idx = ix/.test(iptSrc));
ok("the label names both sections meeting at the tick, and the chainage",
  /\['get', 'label'\]/.test(code) && /\['get', 'chain_txt'\]/.test(code));
ok("labels declutter; ticks do not, because there are only seven",
  /'id': 'ws-boundary-ticks'[\s\S]{0,900}'text-allow-overlap': true/.test(code) &&
  /'id': 'ws-boundary-labels'[\s\S]{0,1400}'text-allow-overlap': false/.test(code));
ok("⭐ the tick colour is neutral slate — not a route colour and not a package "
   + "colour, because a tick is neither",
  /'text-color': '#334155'/.test(code) &&
  /WS_TICK_COLOUR = '#334155'/.test(iptSrc));
ok("and slate is not one of the reserved route hexes",
  !RESERVED.map(r => r.toLowerCase()).includes("#334155"));
ok("nor one of the band colours", !bandHexes.includes("#334155"));
ok("one toggle moves ticks and labels together",
  /function toggleWsBounds[\s\S]{0,220}ws-boundary-ticks[\s\S]{0,120}ws-boundary-labels/.test(code));
ok("the sidebar has the checkbox", /id="layer-ws-bounds"/.test(html));
ok("on by default", /id="layer-ws-bounds"[^>]*\schecked[\s>]/.test(htmlNoHandlers));
ok("⭐ ticks are added AFTER the alignment layers, so one is never buried under "
   + "the line it marks",
  code.indexOf("'id': 'rail-alignment',") < code.indexOf("'id': 'ws-boundary-ticks'"));
ok("and BEFORE chainage, so a 100 m dot never sits on top of a package edge",
  code.indexOf("'id': 'ws-boundary-ticks'") < code.indexOf("'id': 'chainage-global'"));
ok("the boundary table is package data, filled beside the band table it mirrors",
  /window\.WS_BOUNDARIES = Array\.isArray\(o\.boundaries\)/.test(iptSrc));
ok("⭐ the reason point assets get no tick is written down, not just implied",
  /[Pp]oint assets/.test(iptSrc) && /get no tick/.test(iptSrc));
ok("⭐ and so is the single-datum rule",
  /single global datum/.test(iptSrc) && /local datum must not/.test(iptSrc));
ok("⭐ a boundary must equal the band edge it marks — asserted on the demo package",
  demoOv.boundaries.length >= 3 && demoOv.boundaries.every(b =>
    demoOv.bands.some(x => x.chain_from === b.chain_m || x.chain_to === b.chain_m)));

// --- the WS name table and its disputes ---------------------------------------
ok("section names are package data, filled once from section_names",
  /window\.WS_NAMES = o\.section_names \|\| \{\};/.test(iptSrc));
ok("the demo names every section it declares (six bands, two point assets)",
  Object.keys(demoOv.section_names).length === 8
  && demoPkg.tables.work_sections.every(w => demoOv.section_names[w.section_id]));
ok("⭐ every section name carries the team that owns it, and it agrees with the band table",
  demoOv.bands.every(b => (demoOv.section_names[b.ws_primary] || {}).ipt === b.ipt));
ok("every band names the ONE section that owns its chainage",
  demoOv.bands.every(b => b.ws_primary && b.ws.includes(b.ws_primary)));
ok("and a muted band, if any, owns none", demoOv.bands.every(b => !b.muted || !b.ws_primary));
ok("segments carry the owning section and its name",
  /p\.ws_primary = /.test(iptSrc) && /p\.ws_name = /.test(iptSrc));

// --- chainage, zoom-synced -----------------------------------------------------
ok("the chainage source carries the step tiers",
  /addSource\('chainage-source',\s*\{\s*type:\s*'geojson',\s*data:\s*chainageStepData\(\)/.test(code));
ok("which is memoised like the alignment build",
  /CHAINAGE_STEPPED\s*=\s*null/.test(code) && /if\s*\(CHAINAGE_STEPPED\)\s*return CHAINAGE_STEPPED/.test(code));
ok("⭐ marker density is driven by zoom", /'circle-radius':\s*\['step',\s*\['zoom'\]/.test(code));
ok("⭐ starting with the 10 km ticks alone at corridor zoom",
  /CH_TIER\(10000\)/.test(code));
ok("then 5 km at zoom 9, 1 km at 11, 500 m at 13, everything at 15",
  /9,\s*CH_TIER\(5000\)[\s\S]{0,120}11,\s*CH_TIER\(1000\)[\s\S]{0,120}13,\s*CH_TIER\(500\)[\s\S]{0,120}15,\s*3/.test(code));
ok("⭐ labels stop at the 500 m tier even at maximum zoom — a number every ~100 m "
   + "is the same smear made of text",
  /15,\s*CH_LBL\(500\)/.test(code) && !/15,\s*\['get', 'chaintxt'\]/.test(code));
ok("the label ladder starts one zoom level behind the circles",
  /9,\s*CH_LBL\(10000\)/.test(code));
ok("the 500 m tier exists in the step table",
  /CHAINAGE_STEPS = \[10000, 5000, 1000, 500, 100\]/.test(iptSrc));
ok("⭐ the on-tick test handles NEGATIVE chainage — a corridor can start below "
   + "zero and the spec's formula could never match a negative tick",
  /\(\(m % step\) \+ step\) % step/.test(iptSrc));
ok("and why the spec's version was not used is recorded",
  /WRONG for negative chainage/.test(iptSrc));
ok("the chainage toggle is off by default",
  !/id="layer-chainage"[^>]*\schecked[\s>]/.test(htmlNoHandlers));
ok("the old flat radius of 3 is gone",
  !/'id': 'chainage-global'[\s\S]{0,400}'circle-radius':\s*3,/.test(code));
ok("⭐ labels are off entirely at corridor zoom",
  /'text-field':\s*\['step',\s*\['zoom'\],\s*''/.test(code));
ok("⭐ and hidden with an EMPTY text-field, not opacity — opacity 0 still takes up "
   + "collision space and would push real labels off the map",
  !/'id': 'chainage-labels'[\s\S]{0,900}'text-opacity'/.test(code));
ok("labels declutter rather than overlap",
  /'id': 'chainage-labels'[\s\S]{0,900}'text-allow-overlap':\s*false/.test(code));
ok("and keep their halo so they stay readable over the basemap",
  /'id': 'chainage-labels'[\s\S]{0,1100}'text-halo-width':\s*2/.test(code));
ok("the reason ['zoom'] is not used in a filter is recorded, since it is the "
   + "obvious thing to reach for",
  /cannot use \['zoom'\] inside a layer `filter`/.test(src));
ok("the chainage behaviour is in the user guide, not the panel (NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8))",
  !/10 km ticks at corridor zoom/.test(html));

// what must NOT have changed
// G2 narrowing: the rationale stays; the one project's feature counts left with its data
ok("the band splitter is untouched — midpoint stamping stays rejected",
  /WHY THIS FILE SPLITS LINES INSTEAD OF STAMPING THEM/.test(iptSrc) && /midpoint/i.test(iptSrc)
  && /function splitAtGaps\(coords, bridges\)/.test(iptSrc));
ok("GAP_SPLIT still cuts the geometry; bridges are paint, not a reinstated straight",
  /var GAP_SPLIT = true/.test(iptSrc));
ok("a muted band is still shown, muted rather than hidden",
  /muted: !!s\.muted/.test(iptSrc) && /p\.muted = !!seg\.muted/.test(iptSrc));

ok("the layer id is unchanged, so the toggle still targets it",
  code.includes("'id': 'rail-alignment'"));
ok("the alignment checkbox still exists", /id="layer-alignment"/.test(html));
ok("and still shows/hides the same layer",
  /function toggleAlignment[\s\S]{0,200}toggleLayer\('rail-alignment',\s*visible\)/.test(code));
ok("the checkbox is wired to it", /onchange="toggleAlignment\(this\.checked\)"/.test(html));

ok("there is a legend container in the sidebar", /id="ipt-legend"/.test(html));
ok("the legend is generated from IPT_SEGMENTS, not hand-typed",
  code.includes("window.iptLegendRows()") && !/North Team[\s\S]{0,80}Central Team/.test(html));
ok("and it is rendered on load", code.includes("renderIptLegend()"));
ok("hiding the alignment hides its legend too",
  /function toggleAlignment[\s\S]{0,700}ipt-legend[\s\S]{0,160}display/.test(code));

ok("⭐ the built collection is memoised, so a basemap switch does not rebuild it",
  /IPT_ALIGNMENT\s*=\s*null/.test(code) && /if\s*\(IPT_ALIGNMENT\)\s*return IPT_ALIGNMENT/.test(code));
ok("and the source is fed the built collection, not the raw file",
  /addSource\('alignment-source',\s*\{\s*type:\s*'geojson',\s*data:\s*iptAlignmentData\(\)/.test(code));
ok("the raw alignment_data is no longer handed to the source directly",
  !/addSource\('alignment-source'[\s\S]{0,80}data:\s*alignment_data\s*\}/.test(code));

ok("⭐ the alignment popup is wired exactly once, not once per basemap switch",
  code.includes("ALIGNMENT_POPUP_WIRED") &&
  /function setupAlignmentPopup\(\)\s*\{\s*if\s*\(ALIGNMENT_POPUP_WIRED\)\s*return;/.test(code));
// --- 2026-08-30: the popup now names the WORK SECTION that owns the band -------
ok("the popup names the IPT and the owning work section",
  code.includes("Work section:") && code.includes("p.ipt_label"));
ok("⭐ it shows the OWNING section, not every code on that ground",
  code.includes("p.ws_primary") && /also on this ground/.test(code));
ok("with its official name, not just the code",
  /wsName/.test(code) && /window\.wsLabel/.test(iptSrc));
ok("⭐ chainage reads as an engineer writes it — 105+480, not 105.48 km",
  /window\.chainText/.test(code) && !/toFixed\(3\)\.replace/.test(code));
ok("the underlay note appears ONLY when the underlay is actually on, and reads the package's note",
  /\(window\.IPT_UNDERLAY \|\| \{\}\)\.note/.test(code) &&
  /undOn\s*\?/.test(code) && /undBox/.test(code));
ok("and never on a muted stretch the underlay does not cover",
  /!\(p\.muted === true \|\| p\.muted === 'true'\)/.test(code));
ok("a provisional band says so in the popup, from the package's provisional_bounds",
  /Provisional boundary/.test(code) && /IPT_BOUNDS_PROVISIONAL \|\| \[\]\)\.some/.test(code));
ok("and a disputed WS name carries its dispute",
  /wsMeta\.note/.test(code));
ok("and says the WS2/WS3 bound is provisional rather than implying it is surveyed",
  /provisional/i.test(code));

// The band table itself
ok("IPT_SEGMENTS is defined (empty until the package lands)", /window\.IPT_SEGMENTS = window\.IPT_SEGMENTS \|\| \[\];/.test(iptSrc));
ok("iptForChainage is defined", /window\.iptForChainage\s*=/.test(iptSrc));
ok("buildIptAlignment is defined", /window\.buildIptAlignment\s*=/.test(iptSrc));
ok("the gap split is documented as a switchable change, with the off-state named",
  /GAP_SPLIT\s*=\s*false/.test(iptSrc) && /var GAP_SPLIT = true/.test(iptSrc));
ok("the ipt/routes naming collision is written down where it will be read",
  /NAMING COLLISION/.test(iptSrc) && /filter-ipt/.test(iptSrc));
ok("the reason midpoint stamping was rejected is recorded — in product terms, not one project's numbers",
  /One midpoint stamp paints a long feature a single colour/.test(iptSrc)
  && /tens of kilometres/.test(iptSrc) && !/45\.2 km/.test(iptSrc) && !/143700/.test(iptSrc));

// The route filter must not be pointed at the alignment layer
ok("⭐ the sector-IPT route filter still applies to route layers only",
  /filterArr\.push\(\['==',\s*\['get',\s*'ipt'\],\s*i\]\)/.test(code));
// ⚠️ This assertion used to read "rail-alignment is never given a filter". The
// 2026-08-28 per-IPT selection filters it deliberately, so the guard is restated
// rather than deleted: what it was ever protecting is that the ROUTE filter
// (#filter-ipt, which means "the IPT that owns the delivery") must never drive
// the ALIGNMENT layer (whose ipt means "the works package this ground is in").
ok("⭐ the alignment filter is driven by the IPT checkboxes, not by #filter-ipt",
  /setFilter\('rail-alignment',[\s\S]{0,300}checkedIpts\(\)|applyIptFilter[\s\S]{0,900}setFilter\('rail-alignment'/.test(code));
ok("⭐ and #filter-ipt is never read by the alignment code",
  !/function applyIptFilter[\s\S]{0,900}filter-ipt/.test(code));
ok("the two meanings are still written down where they can be confused",
  /NAMING COLLISION/.test(iptSrc));

// ---- Phase 5a: the gate layer ------------------------------------------------
// `code` is comment-stripped, so these cannot pass by matching the prose that
// explains them; the two prose checks below use `src` deliberately.
ok("gates are drawn as their own circle layer, not as site markers",
  code.includes("id: 'site-gates'") && code.includes("type: 'circle'"));
ok("the gate layer filters on the Gate feature type",
  code.includes("['==', ['get', 'type'], 'Gate']"));
ok("gates do not appear until zoom 10 — below that a gate and its site are one pixel",
  /id: 'site-gates',[\s\S]{0,200}minzoom: 10/.test(code));
ok("gate labels come in later than the dots",
  /id: 'site-gates-label',[\s\S]{0,200}minzoom: 13/.test(code));
ok("a deactivated gate is drawn hollow rather than hidden",
  code.includes("['case', ['get', 'active'], '#64748B', '#FFFFFF']"));
ok("the gate layer's visibility is read from the checkbox, not a module variable",
  code.includes("function gatesVisible()")
  && code.includes("document.getElementById('layer-gates')")
  && code.includes("visibility: gatesVisible()"));
ok("there is a control for it", /id="layer-gates"/.test(html)
  && /toggleGates\(this\.checked\)/.test(html));
ok("the toggle moves both the dots and the labels",
  code.includes("['site-gates', 'site-gates-label'].forEach"));
ok("clicking a gate explains that it is an access point, not the site",
  code.includes("Access point, not the site itself") && !code.includes("${p.gate_id} · "));   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): no internal gate id
// NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): "will not bake" left the screen
ok("a deactivated gate's popup says why it matters", code.includes("gate cannot be worked out.") && !code.includes("will not bake"));
ok("the gate popup is wired once, not on every style.load",
  !/style\.load[\s\S]{0,4000}map\.on\('click', 'site-gates'/.test(code));

// 🔴 the regression this pass exists for: gates are Points, and a Point that is a gate
// must NOT become a site marker
// 🔴 the regression this pass exists for: gates are Points, and a Point that is a gate
// must NOT become a site marker. §A moved the test from the marker loop into the layer
// filter, so the assertion moved with it — same guarantee, different mechanism.
ok("the locations layer excludes gate features",
  /id: 'locations', type: 'symbol'[\s\S]{0,400}\['==', \['get', 'type'\], 'Node'\]/.test(code));
ok("...and the layer is the only thing that draws one",
  (code.match(/id: 'locations', type: 'symbol'/g) || []).length === 1);

// 🔴 applyIptFilter() rebuilds the SAME expression and must agree with the layer
// definition, or ticking a checkbox silently reinstates the gaps.
ok("the per-IPT filter agrees with the layer's own filter about bridges",
  !/setFilter\('rail-alignment',[\s\S]{0,300}is_bridge/.test(code));

// ---- Phase 5b map change 3: routes as a dotted line --------------------------
// ⚠️ STEPPED since the 2026-09-01 thinning: the array is in width multiples, so a
// thinner line means a smaller gap, and at zoom 7 the design value would give
// 0.57 px — where a dashed line starts aliasing to solid, at exactly the zoom the
// change exists for. Wider gap below 10, design value above.
// REVERSED 23 Oct 2026 (the user: "I dont want dotted lines anymore, on any routes"): the legs are SOLID cased lines;
// DASH_CORE / DASH_CASING are gone, and the only dotted route line is the haul-road piece (HAUL_DOTS, round caps)
// NARROWED 24 Nov 2026 (card 1): the core 1.1 / 2.6 / 4.6 px (was 1.4 / 3.6 / 6)
ok("the route core is SOLID: no DASH_CORE", !/const DASH_CORE\b/.test(code)
  && /const WIDTH_CORE\s*=\s*\['interpolate', \['linear'\], \['zoom'\], 7, 1\.1, 12, 2\.6, 16, 4\.6\];/.test(code));
ok("🔴 the CASING is solid and opaque too: no DASH_CASING, 'line-opacity': 1 on both legs' casing and core",
  !/const DASH_CASING\b/.test(code) && (code.match(/'line-opacity': 1,\n\s+'line-offset': OFFSET_(IN|OUT)\n/g) || []).length === 4);

// 🔴 2026-09-01. A step expression whose outputs were BARE ARRAYS made every route
// vanish: an array literal used as an expression output must be wrapped in
// ['literal', …], and Style.addLayer validates BEFORE adding — on failure it fires
// an error and returns without adding the layer, so all four route layers were
// silently skipped while every later layer added fine.
//
// This guard is deliberately broader than the bug: NO expression anywhere in this
// file may use a bare array as a step/case/match output. It is the shape of the
// mistake, not the one instance of it, that has to stay caught.
{
  const bareArrayOutput = /\['(step|case|match)',[^\]]*?\]\s*,\s*\[\s*[\d.]+\s*,/;
  ok("🔴 no expression uses a bare array as an output — it must be ['literal', …]",
    !bareArrayOutput.test(code.replace(/\s+/g, ' ')));
}
// NARROWED 16 Oct 2026 (D115): this is the ROUTE layers' rule. The flow's dasharray IS an expression — a step on the
// lane's figure with every output ['literal', …]-wrapped, drawn on GL JS 2.14.1 in the browser on 16 Oct — built by
// flowDashExpr() and set through a function, never written inline in a layer definition (pinned in the D115 block)
ok("line-dasharray is a plain constant, not an expression — cross-faded properties "
   + "have patchy expression support and two map deploys went out broken (the route layers; the flow's is built by flowDashExpr)",
  !/'line-dasharray':\s*\['(step|interpolate|case|match)'/.test(code)
  && !/DASH_(CORE|CASING)\s*=\s*\['/.test(code));
ok("...and the reason is written where someone would 'improve' it back",
  /must be wrapped in \['literal'/.test(src) && /RETURNS WITHOUT ADDING THE LAYER/.test(src));
// REVERSED 23 Oct 2026
ok("no route layer carries a dash array; the one dotted route line is the haul-road piece (HAUL_DOTS)",
  (code.match(/'line-dasharray': DASH_(CORE|CASING)/g) || []).length === 0
  && (code.match(/'line-dasharray': HAUL_DOTS/g) || []).length === 1 && /const HAUL_DOTS = \[0, 2\.2\];/.test(code));
// 🔴 A round cap extends each dash by half the line width at EACH end, so a 1.0w
// dot renders 2.0w long, the 0.333w gap is swallowed twice over, and the route
// draws SOLID — indistinguishable from the change never having been applied.
// 2026-09-02: a fifth butt-capped dashed layer, the EVR rail core, joined the four
// NARROWED 23 Oct 2026: the legs are round-capped solid lines; the rail core is the one butt-capped (dashed) layer left
ok("🔴 line-cap is round on all four route layers (solid lines); no butt cap is left (REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn))",
  (code.match(/'line-cap': 'butt'/g) || []).length === 0 && !/evr-rail-line/.test(code)
  && (code.match(/'layout': \{ 'line-cap': 'round', 'line-join': 'round' \},/g) || []).length >= 6);
// NARROWED 23 Oct 2026: a solid line's halo, not a dash period — the casing is the core plus 2.4 px at every stop
// NARROWED 24 Nov 2026 (card 1, the paint John said yes to): the casing is the core plus 1.8 px at zoom 7, 2.2 at 12, 2.4 at 16
ok("the casing is a FIXED halo around the core at every zoom stop (NARROWED 24 Nov 2026: +1.8 / +2.2 / +2.4 px)",
  /WIDTH_CORE\s*=\s*\['interpolate', \['linear'\], \['zoom'\], 7, 1\.1, 12, 2\.6, 16, 4\.6\]/.test(code)
  && /WIDTH_CASING\s*=\s*\['interpolate', \['linear'\], \['zoom'\], 7, 2\.9, 12, 4\.8, 16, 7\]/.test(code));
ok("⭐ at corridor zoom the route is THINNER than the alignment's fixed 2.5 px",
  /WIDTH_CORE\s*=\s*\['interpolate', \['linear'\], \['zoom'\], 7, 1\.1,/.test(code));
// ⚠️ the gap ratio is coupled to the width: a 20% thinner line is a 20% smaller gap,
// and 0.45 at the new width gives 0.61 px at zoom 7 — back into aliasing
// REVERSED 23 Oct 2026: no gap ratio — the legs are solid; the haul dots' gap is in widths (HAUL_DOTS), so they space with the zoom
ok("no gap ratio to move: the dotted-leg note is gone and the haul dots' note stands",
  !/gap ratio moved 0\.45 -> 0\.55 WITH the thinning/.test(src) && /the gap is in widths, so the dots space with the zoom/.test(src));
ok("the dasharray is NOT interpolated across zoom — it silently does nothing",
  !/'line-dasharray': \['interpolate'/.test(code));
// 🔴 REMOVED 2026-09-01 at the user's request. Asserted GONE rather than deleted
// from the suite — this layer has now been added (nine quick fixes), moved
// (12 -> 11) and removed, and a future edit must not reintroduce it by accident.
ok("🔴 the directional arrow layers are gone",
  !/'inbound-arrows'/.test(code) && !/'outbound-arrows'/.test(code));
ok("...and nothing still tries to filter them",
  !/setFilter\('inbound-arrows'/.test(code) && !/setFilter\('outbound-arrows'/.test(code));
ok("...and no ▶ glyph survives on a route layer",
  !/'text-field': '▶'/.test(code));
ok("⚠️ what went with them is written down — nothing now shows direction of travel",
  /Nothing on this map now indicates which way a/.test(src));
// 🔴 Found while removing the arrows: applyFilters() filtered the cores and never
// the casings, so filtering to one origin left every other route's white casing
// drawn. Pre-existing since Phase 2.5a; a trail of white dots now that they dash.
ok("🔴 the route CASINGS are filtered too, not just the cores",
  /setFilter\('inbound-lines-casing'/.test(code) &&
  /setFilter\('outbound-lines-casing'/.test(code));

// ---- the sidebar swatch is generated, not hard-coded -------------------------
// ⭐ It was a hard-coded gradient of the FIRST palette and survived two palette
// changes untouched, so the control panel advertised inbound-teal, brand navy and
// selection-crimson as IPT colours while the map drew palette C beside it. The
// roadmap already carried "a colour written in two places WILL drift" because this
// same element caused it once before — writing it down was not enough.
ok("🔴 the alignment swatch is generated from the band table",
  /function paintAlignmentSwatch\(\)/.test(code)
  && /window\.iptLegendRows\(\)/.test(code));
ok("...and no stale palette gradient survives in the markup",
  !/linear-gradient\(90deg,#039E86/.test(html));
ok("...and it is repainted whenever the legend is",
  /paintAlignmentSwatch\(\);/.test(code));
ok("the swatch shows the civil bands only, not the underlay wash or a muted band",
  /r\.ipt !== underlayKey\(\) && !r\.muted/.test(code));

// ---- the version handshake — GONE with the static pair (G2) ------------------
// The overlay is data from the API now; it carries its own version string, which
// the module records and the sidebar can show. There is no second file to be out
// of step with.
ok("G2: no file-pair version handshake remains", !/IPT_INDEX_VERSION/.test(code) && !/checkOverlayVersion/.test(code));
ok("G2: the package version is recorded on load", /window\.OVERLAY_VERSION = o\.version \|\| null;/.test(iptSrc));

// ---- Route alternatives -------------------------------------------------------
// 🔴 THE POINT OF THE DESIGN: its own source. Five things walk routes-source per
// feature matching "LineString with a route_id" — the KPI count, the leg filters,
// buildRouteInfo(), the forecast timeline's is_forecast stamping and the
// route-highlight lookup. An alternative in that collection would make a route's
// distance jump to whichever option is longest and would be painted as a forecast.
ok("🔴 alternatives live in their OWN source, not routes-source",
  code.includes("map.addSource('route-alts-source'"));
ok("...fed from their own endpoint",
  /\/public\/route-alternatives/.test(code));
ok("...and nothing points the alt layer at routes-source",
  !/'id': 'route-alt-lines'[\s\S]{0,300}'source': 'routes-source'/.test(code));
// (the feature TYPE is a backend fact and is asserted in test_phase5a.py, where
// route_alternatives_geojson() can actually be run — a `true` here would have been
// an assertion that passes for the wrong reason)
ok("the alt layer is added BEFORE both carriageways, so it draws underneath",
  code.indexOf("'id': 'route-alt-lines'") < code.indexOf("'id': 'outbound-lines-casing'"));
// NARROWED 24 Nov 2026 (card 9, "alternatives become a thinner neutral grey (the slate grey goes)"): NET.alt #A9ABB0 at 0.9,
// 0.6 / 1.2 / 2 px (was slate #94a3b8 at 0.45, 0.8 / 2.2 / 3.6 px)
ok("thin, grey and translucent — context, not content (NARROWED 24 Nov 2026: a thinner neutral grey, no slate)",
  /'id': 'route-alt-lines'[\s\S]{0,600}'line-color': NET\.alt,/.test(code)
  && /'id': 'route-alt-lines'[\s\S]{0,700}'line-width': NET\.altWidth,/.test(code)
  && /'id': 'route-alt-lines'[\s\S]{0,800}'line-opacity': NET\.altOpacity,/.test(code)
  // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128): the ONE grey #7B7E85 for what waits, at full strength (thinner, never paler)
  && /alt: '#7B7E85', altDark: '#[0-9A-F]{6}', altOpacity: 1,/.test(code)
  && /altWidth: \['interpolate', \['linear'\], \['zoom'\], 7, 0\.6, 12, 1\.2, 16, 2\]/.test(code)
  && !/'id': 'route-alt-lines'[\s\S]{0,800}#94a3b8/i.test(code));
ok("solid, not dotted — the dots are what say 'this is a haul route'",
  !/'id': 'route-alt-lines'[\s\S]{0,600}'line-dasharray'/.test(code));
ok("and no casing, because a halo is what lifts a line off the basemap",
  !code.includes("'route-alt-lines-casing'"));
ok("its visibility is read from the checkbox, not a module variable",
  /function altsVisible\(\)/.test(code) &&
  /document\.getElementById\('layer-alts'\)/.test(code) &&
  /visibility: altsVisible\(\)/.test(code));
ok("there is a control for it, OFF by default",
  /id="layer-alts"/.test(html) && !/id="layer-alts" checked/.test(html));
ok("the fetch is off the critical path — a failure must not cost the map",
  /async function loadAlternatives/.test(code) && /catch\(e\)\{[\s\S]{0,200}alternatives unavailable/.test(code));
ok("...and it says how many there are, or why there are none",
  /n \? n\.toLocaleString\('en-GB'\) : 'none'/.test(code) && /id="alts-note"/.test(html));   // NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8); NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): plain words


// =============================================================================
//  Week 1, Task E — the EVR rail layer and the railhead highlight
// =============================================================================
// G2 (16 Sep): the existing-railway geometry is the package's `rail`, not a file
ok("G2: no static rail file is loaded", !/src=["']data\/evr_rail\.js/.test(html));
ok("G2: the overlay module fills window.evr_rail_data from the package", /window\.evr_rail_data = \(o\.rail/.test(iptSrc));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): no rail source; the alignment keeps its own", !/addSource\('evr-rail'/.test(code) && /addSource\('alignment-source'/.test(code));

ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): there is no evr-rail source", !/evr-rail/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): the map reads nothing from the package's rail (it stays in the file)", !/evr_rail_data/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): no evr-rail-line / -casing / -flow layer", !/evr-rail-(line|casing|flow)/.test(code));

// the build list's numbers, exactly
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): RAIL_COLOR / RAIL_DIM went with the layers; a railhead keeps its teal mark", !/RAIL_COLOR|RAIL_DIM/.test(code) && /Railhead:\s*'#0F766E'/.test(code));
// 2026-09-02 §6a restyle: a quiet grey casing + short-tick dash by default; the
// reserved rail colour only when highlighted. The old 2px/25% single line is gone.
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): no rail casing style left", !/casingC: '#334155'/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): no rail dash style left", !/dash: \[2, 18\]/.test(code));
// 🔴 REVERSED 2026-09-08 (§B). These asserted a BOLD state painted in RAIL_COLOR.
// That made provisional Natural Earth geometry — ~6.4 km out at Lelle — the loudest
// thing on the map whenever a railhead was in play. The brief: never green, never bold,
// never teal. So the assertions now refuse the state they used to require.
ok("⭐ §B: there is no bold rail state at all", !/RAIL_BOLD/.test(code));
ok("⭐ §B: the rail colour never reaches the corridor's paint",
  !/(line-color'?,\s*RAIL_COLOR)/.test(code)
  && !/casingC: RAIL_COLOR/.test(code) && !/dashC: RAIL_COLOR/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): no rail layers at all", !/id: 'evr-rail/.test(code));
ok("§6a: no IPT or reserved route colour in either rail style",
  !/(RAIL_DIM|RAIL_BOLD)\s*=[^}]*(#039E86|#f59e0b|#C2790B|#3398DB|#BF2E55|#003787|#0A1446|#4338CA|#6D28D9|#57534E|#9A3412|#9F1239|#5B21B6)/i.test(code));
ok("the old single 2px/25% style is gone", !/RAIL_DIM_WIDTH/.test(code));
// §6b's question survives, with a new job: it used to decide whether the corridor went
// BOLD, and now decides whether it TICKS. One home — railInUseOnScreen(), beside
// railFlowOn(). Two copies of "is a railhead in use this month" would have drifted the
// first time one of them learned about a filter.
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): 'a railhead is in use' (the march's rule) is gone with the march", !/function railInUseOnScreen\(\)/.test(code) && !/function railheadMovementOnScreen\(\)/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): railFlowOn is gone", !/function railFlowOn\(\)/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): locTypeById (only the march used it) is gone; routePassesFilters stays for the bar and the ends", !/function locTypeById\(/.test(code) && /function routePassesFilters\(p\)/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): the forecast toggle no longer calls a rail highlight", !/applyRailHighlight/.test(src));
ok("§6b: turning forecast off clears is_forecast, then the filters run (NARROWED 28 Oct 2026 (task 0a))",
  /if \(f\.properties\) f\.properties\.is_forecast = false; \}\); sd\.setData\(d\); \}\s*applyFilters\(\);/.test(code));
ok("§6b: closing the timeline re-runs the filters", /applyZoneMonth\(null\);[^\n]*\n\s*applyFilters\(\);/.test(code));
// ⭐ #0F766E must not collide with anything already meaning something on this map.
for (const reserved of ["#039E86", "#f59e0b", "#C2790B", "#3398DB", "#BF2E55",
                        "#003787", "#0A1446", "#4338CA", "#6D28D9", "#57534E",
                        "#9A3412", "#9F1239", "#5B21B6"]) {
  ok(`the rail colour is not the reserved ${reserved}`, "#0F766E" !== reserved);
}

// visibility from the checkbox, never a module variable — style.load re-adds every
// layer on a basemap switch and a drifted variable restores one the user turned off
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): no railVisible, no layer-rail box", !/function railVisible\(\)/.test(code) && !/layer-rail/.test(src));
ok("⭐ 🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): the panel has no 'Existing rail network' row and no rail note", !/Existing rail network/.test(html) && !/id="rail-note"/.test(html) && !/Provisional corridor/.test(src));
// 🔴 REVERSED 2026-09-08. This used to assert the OPPOSITE — that toggleRail() moved
// the railhead marks with the corridor. That was the bug: a railhead is a LOCATION, and
// unchecking "Rail network" was hiding sites. The assertion now refuses the old wiring.
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): toggleRail is gone (and no railheads layer ever comes back)", !/function toggleRail\(/.test(code) && !/id: 'railheads'/.test(code));

// the highlight
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): applyRailHighlight is gone", !/function applyRailHighlight\(\)/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): applyFilters no longer calls it", !/function applyFilters\(\)[\s\S]{0,2600}applyRailHighlight/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): no railhead-origin branch on the rail", !/locTypeByName\(sel\) === 'Railhead'/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): locTypeByName is gone; the location layer still filters Node features", !/function locTypeByName\(/.test(code) && /x\.properties\.type === 'Node'/.test(code));
// ⭐ an array literal used as an expression OUTPUT must be wrapped in ['literal', ...]
// or setFilter validates, errors and silently applies nothing
ok("⭐ the id filter wraps its array in ['literal', ...]",
  /\['in', \['get', 'id'\], \['literal', ids\]\]/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): railFeaturesFor is gone", !/function railFeaturesFor\(/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): no RAIL_DIM / RAIL_BOLD anywhere", !/RAIL_DIM|RAIL_BOLD/.test(code));
// ⭐ the road filter must be untouched: a railhead origin still isolates its hauls
ok("⭐ the existing road-route filter is not disturbed",
  /setFilter\('inbound-lines',/.test(code) && /setFilter\('outbound-lines',/.test(code)
  && /setFilter\('inbound-lines-casing',/.test(code));

// filterByNode must treat a railhead as an origin, like a quarry or a port
ok("filterByNode treats a Railhead as an origin",
  /nodeType === 'Railhead'/.test(code)
  && /nodeType === 'Quarry' \|\| nodeType === 'Hub' \|\| nodeType === 'Port'[\s\S]{0,120}filter-origin/.test(code));

// railheads drawn as a LAYER, not only a DOM marker
// §5 — its own mark, a symbol layer, generated glyph
// 2026-09-08 (§A): §5's railhead-only layer became the seven-mark location layer.
// Every guarantee it made survives; it now makes them for all seven types.
ok("§A: locations are a real SYMBOL layer, not a circle and not a DOM marker",
  /id: 'locations', type: 'symbol'/.test(code)
  // NARROWED 5 Nov 2026 (group 6): one DOM marker is allowed — the pin a person places in the Report a concern form (it is
  // not a location, and a DOM marker keeps its place through a basemap switch); still no marker for a location
  && !/id: 'railheads'/.test(code) && (code.match(/new mapboxgl\.Marker/g) || []).length === 1
  // NARROWED 24 Nov 2026 (the own look, B2): the placed pin is the sign blue, as the form's crosshair (--action); no orange anywhere a person acts
  && /function concernSetPin\([\s\S]{0,400}new mapboxgl\.Marker\(\{ color: '#0B4EA2' \}\)/.test(code));
// 2026-09-08 (pm): locGlyph gained a fourth argument. A stockpile's image depends on
// its STOCK LEVEL, not only on its type, so the level has to reach the painter.
ok("§A: the marks are generated on a canvas, one image per type",
  /function locGlyph\(kind, fill, active, stock\)/.test(code)
  && /function addLocationImages\(m\)/.test(code));
ok("§A: ...and the stock bucket is passed through to BOTH variants of the image",
  /m\.addImage\(key, locGlyph\(spec\.kind, spec\.fill, false, spec\.stock\)/.test(code)
  && /m\.addImage\(key \+ '-on', locGlyph\(spec\.kind, spec\.fill, true, spec\.stock\)/.test(code));
ok("§A: a railhead still carries a rail over two sleepers",
  /kind === 'Railhead'/.test(code) && (code.match(/g\.fillRect\(/g) || []).length >= 3);
ok("§A: the images are re-added on style.load, guarded by hasImage",
  /if \(!m\.hasImage\(key\)\) m\.addImage\(key/.test(code)
  && /if \(!m\.hasImage\(key \+ '-on'\)\) m\.addImage/.test(code)
  // ⚠️ inside the style.load handler, not at load: a basemap switch drops every image
  // with the style. Asserted by position rather than by a size window — a window is not
  // a scope, and this file has been bitten by that before.
  && code.indexOf("addLocationImages(map);") > code.indexOf("map.on('style.load'")
  && code.indexOf("addLocationImages(map);") < code.indexOf("id: 'locations', type: 'symbol'"));
// NARROWED 29 Oct 2026 (task 3c): + 'Holding' (the holding area, labelled "Holding area" in the panel)
ok("§A: the legend lists all eight types", /id="loc-legend"/.test(html)
  && /const LOC_KINDS = \['Quarry', 'Port', 'Compound', 'Site', 'Railhead', 'Stockpile', 'Holding', 'Other'\]/.test(code));
ok("§A: the layer is filtered to Node features, by canonical kind",
  /\['in', \['get', 'loc_kind'\], \['literal', visibleLocKinds\(\)\]\]/.test(code));

// ===== 2026-09-08 (pm) — THE HUMAN'S REVIEW OF THE MORNING SLICE =================
//
// ---- 1. THE MARKS SIT ON TOP OF THE ALIGNMENT AND THE ROUTES -------------------
// ⚠️ A REGRESSION THE MORNING SLICE INTRODUCED. DOM markers are siblings of the canvas
// and are unconditionally above every layer; a symbol layer is not. Measured in
// Chromium before the fix: NINE layers drew over the marks — all three forecast layers,
// the whole rail-alignment stack, the chainage labels and the selection glow. A railhead
// with two routes converging on it was about 70% covered by the 6 px forecast casing.
ok("⭐ the location and gate layers are re-raised to the top of the stack",
  /const MARK_LAYERS = \['site-gates', 'locations', 'location-names', 'site-gates-label'\];/.test(code)   // NARROWED 28 Oct 2026 (task 0a): + the site names
  && /function raiseMarks\(\)/.test(code)
  && /present\.forEach\(id => \{ try \{ map\.moveLayer\(id\); \} catch \(e\) \{\} \}\);/.test(code));
// moveLayer forces a style recalculation and applyFilters() runs on every keystroke in
// the filter row, so the no-op case has to be free.
ok("⭐ ...and does nothing when they are already last, in order",
  /const tail = ids\.slice\(ids\.length - present\.length\);/.test(code)
  && /if \(tail\.join\('\|'\) === present\.join\('\|'\)\) return;/.test(code));
// Layer order in Mapbox is ADD order and several of the layers above are added lazily,
// so there is no single add site to insert before. Every lazy adder has to re-raise, and
// applyFilters() is the belt to that braces.
ok("⭐ every lazy layer adder re-raises the marks afterwards",
  /raiseMarks\(\);\n    \}/.test(code)
  && (code.match(/raiseMarks\(\);/g) || []).length >= 8);
// NARROWED 16 Oct 2026 (D115): the flow layer's adder is ensureFlowLayer() on its own source; it re-raises after
// putting the flow back under the labels (placeFlowLayer)
ok("⭐ ...including the three forecast layers, which are the ones that actually covered them",
  /'text-halo-width':2\}\}\);\s*\n\s*raiseMarks\(\);/.test(code)
  && /function ensureFlowLayer\(\)\{[\s\S]{0,2600}drawFlow\(\);\s*raiseMarks\(\);\s*\}/.test(code));   // NARROWED 28 Oct 2026 (8d, GL JS v3): the dots layer is added in the same function; NARROWED 24 Nov 2026 (card 3): no lane to place
ok("⭐ ...and applyFilters, which runs after every user action",
  /markRouteEnds\(\);\s*\n\s*raiseMarks\(\);/.test(code));

// ---- 2. QUARRY IS A CIRCLE AGAIN ------------------------------------------------
// ⚠️ REVERSES the morning's "shape discriminates, not colour" for five of the seven
// types. The human's call: the pre-08 Sep map was circles-with-symbols and they preferred
// it. Railhead and Compound stay squares.
// ⚠️ the first version of this assertion tested !/\/\/ diamond/ against `code`, which
// strips // comments — it could never have failed. Assert the PATH, not the label.
ok("⭐ the quarry is a circle with a pick, not a diamond",
  !/g\.moveTo\(cx, cy - r\); g\.lineTo\(cx \+ r, cy\)/.test(code)
  && !/\/\/ diamond/.test(src)
  && /kind === 'Quarry'/.test(code)
  // locShapePath now branches on ONE thing: square for the two corridor types, circle
  // for everything else. No hexagon, no diamond.
  && /\} else \{ {14}\/\/ Quarry, Stockpile, Port, Site, Other: circle/.test(src));
ok("⭐ ...and the pick's head is built FROM the handle vector, so the two cannot drift",
  /const dx = bx - ax, dy = by - ay, dl = Math\.hypot\(dx, dy\) \|\| 1;/.test(code)
  && /const a0 = Math\.atan2\(uy, ux\), sw = Math\.PI \* 0\.29;/.test(code));
ok("the three material fills survive the reshape",
  /if \(m\.indexOf\('sand'\) >= 0\) return '#ffd700';/.test(code)
  && /if \(m\.indexOf\('limestone'\) >= 0\) return '#ffffff';/.test(code)
  && /const QUARRY_DEFAULT_FILL = '#a0522d';/.test(code));

// ---- 3. THE STOCKPILE IS A GAUGE ------------------------------------------------
ok("⭐ a stockpile fills to its recorded stock level",
  /const STOCK_STEPS = \[0, 20, 40, 60, 80, 100\];/.test(code)
  && /function stockBucket\(props\)/.test(code)
  && /function stockPilePath\(g, cx, cy, r\)/.test(code));
// the mark and the popup read the same fact, so they cannot disagree about one pile
ok("⭐ ...taking `over` from the backend, and only falling back to the ratio if it is absent",
  /props\.stock_over == null \? \(bal > cap\)/.test(code)
  && /!\(props\.stock_over === false \|\| props\.stock_over === 'false'\)/.test(code));
ok("⭐ ...and a pile with NO recorded capacity is dashed, never drawn as a measured one",
  /return 'na';/.test(code)
  && /if \(stock === 'na'\) g\.setLineDash\(\[5, 4\]\);/.test(code));
// cream on cream is a few percent of luminance apart; the boundary has to be a LINE
ok("⭐ ...with an ink rule at the fill height, which is the readable part",
  /if \(stock !== 'over' && pct < 1 && pct > 0\)/.test(code)
  && /g\.strokeStyle = '#1F2024'; g\.lineWidth = 2\.2;/.test(code));
ok("the level reaches the image key, so one bucket is one image",
  /else if \(kind === 'Stockpile'\) suffix = '-' \+ stockBucket\(props\);/.test(code));
ok("over capacity uses the same red as the Clash level",
  /const STOCK_OVER = '#DC2626';/.test(code));

// ---- 4. THE COMPOUND IS A SOLID MARK --------------------------------------------
// ⚠️ REVERSED, not deleted: the morning's compound was a thin white outline square with
// a gap for the gate, and below about 22 CSS px it was an empty amber square.
ok("⭐ the compound is a solid site cabin, not an outline",
  !/g\.strokeRect\(cx - s \/ 2, cy - s \/ 2, s, s\);/.test(code)
  // ⚠️ `code` has // comments stripped — a comment marker has to be grepped in `src`
  && /\/\/ the door/.test(src)
  && /g\.fillRect\(cx - w \/ 2, top, w, h \* 1\.18\);/.test(code));


// ⭐ the honesty channel. The picture reads as authoritative; the popup is where the
// caveat lives, exactly as the alignment's gap bridges do.
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): no rail click handler", !/map\.on\('click', 'evr-rail-line'/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): railPopupHTML is gone", !/function railPopupHTML\(/.test(code));
// ⚠️ RUN IT, do not grep it. A source-level check for "Provisional geometry" passed
// on a deliberately broken tree where the caveat had been branched out with
// `if (false)` — the string was still in the file and unreachable. Executing the
// function is the only assertion that proves the caveat actually renders.
const _railFn = (() => {
  const i = code.indexOf("function railPopupHTML(p) {");
  if (i < 0) return null;
  const j = code.indexOf("\n    function gatePopupHTML", i);
  const body = j > i ? code.slice(i, j) : null;
  if (!body) return null;
  try {
    // H1: the popup prints the length in the tenant's unit through fmtDist()/DU(); the
    // isolated function is given km versions of them (what a km tenant sees)
    return new Function("RAIL_COLOR", "fmtDist", "DU", body + "\nreturn railPopupHTML;")(
      "#0F766E", (km, dp) => (km == null ? "—" : Number(km).toFixed(dp == null ? 1 : dp)), () => "km");
  } catch (e) { return null; }
})();
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): (so there is no rail popup to run)", _railFn === null);
const _railHtml = _railFn ? _railFn({
  name: "Rapla - Lelle", operator: "Eesti Raudtee (EVR)",
  heads: '["Rapla","Lelle"]', length_km: 16.6, provisional: "true",
  accuracy_note: "wrong at the Lelle end by ~6.4 km",
  source: "Natural Earth 10m railroads",
}) : "";
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): ⭐ the rendered popup SAYS the geometry is provisional — no popup, no words", _railHtml === "");
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): ⭐ ...and renders the feature's own accuracy note — no popup, no words", _railHtml === "");
ok("H1 (HU5): the map prints lengths in the tenant's unit (NARROWED 28 Oct 2026 (task 0a): the rail popup that was its example is gone)",
  /const DU = \(\) => \(TENANT\.distance_unit === 'mi' \? 'mi' : 'km'\);/.test(code)
  && (code.match(/fmtDist\(/g) || []).length >= 4 && /distance_unit: 'km'/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): ⭐ ...and names the source — no popup, no words", _railHtml === "");
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): ⭐ ...and parses the stringified heads array rather than printing JSON — no popup, no words", _railHtml === "");
// a real (non-provisional) file must NOT carry the caveat, or it becomes wallpaper
const _railOk = _railFn ? _railFn({ name: "x", provisional: false, source: "OSM" }) : "x";
ok("⭐ a file marked provisional:false shows NO caveat",
  !_railOk.includes("Provisional geometry"));
// properties cross Mapbox's boundary as strings — 'false' is truthy
ok("stringified properties are parsed, not trusted (NARROWED 28 Oct 2026 (task 0a): the gates keep the rule; the rail's heads are gone)",
  !/typeof heads === 'string'/.test(code) && /p\.active === false \|\| p\.active === 'false'/.test(code));

// Task D2's popup line
ok("the node popup shows stock only when BOTH numbers exist",
  /props\.stock_balance != null && props\.capacity_qty != null/.test(code));
ok("...and there is no chart", !/new Chart\(/.test(code));

// Never build: no week scrubber on the public map, no actuals painted here
ok("the timeline is still monthly — no week scrubber",
  !/week_index/.test(code) && !/scrubber/i.test(code));
ok("actuals are not painted on the public map", !/actual_qty/.test(code));

// =============================================================================
//  2026-09-02 §8 — timeline warnings
// =============================================================================
// ⚠️ 2026-10-06 — REVERSED, not deleted. The stack above the timeline became a PANEL
// docked under the bar, top-right. The timeline bar itself stays where it was.
ok("§8: the conditions panel is docked under the bar, top-right, not above the timeline", /id="tl-warnings"/.test(html)
  && /#tl-warnings\{[^}]*top:84px;[^}]*right:12px/.test(html) && !/#tl-warnings\{[^}]*bottom:74px/.test(html)
  && /#timeline-bar\{[^}]*bottom:18px/.test(html));
ok("§8 (2026-10-06): the panel is opened from a pill in the bar that counts the levels",
  /id="kpi-conditions"/.test(html) && /function toggleConditions\(\)/.test(code)
  && /function renderConditionsPill\(live\)/.test(code) && /over capacity/.test(code) && /route limit/.test(code));
ok("§8 (2026-10-06): a month with a red condition opens the panel once by itself",
  /live\.some\(i => i\.lvl === 'clash'\) && !WARN\.autoOpened/.test(code));
// 12 Nov 2026 (card A1-X1, John: "Yes, both"): ...but only at 1400 px and wider, and not after a close by hand (ui_fix_map_conditions.js)
ok("§8 (12 Nov 2026): the by-itself open is limited by width and by a remembered close",
  /live\.some\(i => i\.lvl === 'clash'\) && !WARN\.autoOpened && condMayOpenItself\(\)/.test(code));
ok("§8 (2026-10-06): an over-capacity pile is ringed on the map so map and number agree",
  /id: 'cond-ring', type: 'circle'/.test(code) && /setCondRing\(live\.filter\(i => i\.kind === 's'\)\.map\(i => i\.id\)\)/.test(code));
// 🔴 a Node's id property is `id` (network.py), not `location_id`; the first cut filtered
// on the wrong key and would have ringed nothing. Pinned.
ok("§8 (2026-10-06): the ring and the fly-to key on the Node's `id` property",
  /\['in', \['get', 'id'\], \['literal', ids\]\]/.test(code) && /x\.properties\.id === id\)/.test(code)
  && !/\['get', 'location_id'\]/.test(code));
ok("§8 (2026-10-06): every row has Show on map", /class="show" onclick="showCondition\(/.test(code)
  && /function showCondition\(kind, id\)/.test(code));
ok("§8: rebuilt on every tick and cleared when the timeline closes",
  /applyFilters\(\);\s*renderTimelineWarnings\(m\);/.test(code) && /TL\.on=false;\s*renderTimelineWarnings\(null\)/.test(code));
// 12 Oct 2026 (D21/D33) — RENAMED: a fourth source, the route's planning flag, joined the three.
// Still no weather API. (This pin asserts the endpoint strings, not a count — the count is
// pinned by the cap-source block near the end of this file.)
ok("§8: four sources and no others — Tark Tee / NH, stockpile over, seasonal, planning flag; no weather API",
  code.includes("/routes/restrictions") && code.includes("/public/stockpile-timeline")
  && code.includes("META.seasonal") && code.includes("Number(p.max_vehicles_per_day)")
  && !/weather|openweather|forecast\.io/i.test(code.slice(code.indexOf("const WARN"), code.indexOf("(function initAnalysis"))));
ok("§8: only routes carrying volume THIS month, inside the filter",
  /if \(!f\.properties\.is_forecast \|\| !routePassesFilters\(f\.properties\)\) return;/.test(code));
ok("§8: a stale month cannot paint over the current one", /if \(TL\.month !== month \|\| !TL\.on\) return;/.test(code));
// 2026-10-06 — REVERSED: the panel scrolls (max-height) instead of truncating to three
ok("§8: no +N more truncation; the panel scrolls", !/live\.slice\(0, 3\)/.test(code) && !code.includes("more</div>")
  && /#tl-warnings\{[^}]*max-height:[^}]*overflow:auto/.test(html));
ok("§8: dismissible, per month", /function dismissWarning\(key\)/.test(code) && /\|\$\{month\}`/.test(code));
ok("§8: seasonal windows fold the absolute month to a calendar month", /const cal = \(\(month - 1\) % 12\) \+ 1;/.test(code));
ok("§8: the seasonal check honours restricted_vehicles", /rv\.length === 0 \|\| \[\.\.\.vs\]\.some\(v => rv\.includes\(v\)\)/.test(code));
// 2026-10-06 — REVERSED: a row is a dot, a plain NOUN and one sentence; the month is in
// the panel's title, once, not on every row
ok("§8: each row reads noun + sentence, with the month in the panel title",
  // NARROWED 11 Nov 2026 (card A-X2): an unnamed limit's row carries its routes in a tip on the sentence
  /<b>\$\{esc\(i\.noun\)\}<\/b><span class="what"\$\{i\.tip \? ` title="\$\{esc\(i\.tip\)\}"` : ''\}>\$\{esc\(i\.what\)\}<\/span>/.test(code)
  && /<b>Conditions in \$\{esc\(monthLabel\(month\)\)\}<\/b>/.test(code));
ok("§8: fetch failures degrade to no warnings, not a broken map",
  /\.catch\(\(\) => \{ WARN\.restr = \{\}; return WARN\.restr; \}\)/.test(code));

// §4 — Street View empty state, no extra request
ok("§4: ZERO_RESULTS shows 'No Street View here' and returns before any image request",
  /meta\.status === 'ZERO_RESULTS'\)\{[\s\S]{0,200}No Street View here[\s\S]{0,80}return;/.test(code)
  && code.indexOf("No Street View here") < code.indexOf("'/streetview?lat='"));
ok("§4: no key and a fetch failure still show nothing", /if\(!meta \|\| !meta\.available\) return;/.test(code));
ok("§4: no second imagery provider", !/mapillary|bing.*streetside|kartaview/i.test(code));

// ---- 2.5b: the admin pages were renamed -----------------------------------------
// The map's empty-network hint tells the user where to go and bake. It named the
// "Data Management tab", which 2.5b split into Locations / Routes / Zones in the rail.
ok("the empty-network hint names a page that still exists",
  !src.includes("Data Management tab") && !src.includes("Bake the network"));   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): the hint names no page now (the technical guide does: T10)


// =============================================================================
//  2026-09-07 — the forecast-timeline pass: EVR marches with the hauls, the KPI
//  panel moved and says what the month is doing, and the two ends of every live
//  route are named on the map
// =============================================================================

// ---- 1. the EVR corridor marches while the timeline plays --------------------
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): no marching rail overlay", !/evr-rail-flow/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): setRailFlowDash is gone", !/setRailFlowDash/.test(code));
// ⭐ THE RULE. Play AND the checkbox — not one or the other. A corridor that marched
// with its own layer switched off would be drawing something the user turned off.
// ⭐ NARROWED 2026-09-08 (§B). Play AND the checkbox was not enough: the corridor
// ticked in every month, which said "rail" about months with no rail movement in them.
// A third condition, and the brief's own test — "animation only when the playhead month
// has a Railhead movement".
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): applyRailFlow is gone", !/applyRailFlow/.test(code));
ok("...pause / scrub / close stops the loop and leaves the arrowheads standing where they are (NARROWED 28 Oct 2026 (task 0a); NARROWED 24 Nov 2026 (card 3); NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))",
  /function stopFlowAnimation\(\)\{\s*if\(_flowRAF!=null\)\{ cancelAnimationFrame\(_flowRAF\); _flowRAF=null; \}\s*_flowLast=null; setFlowMarks\(_flowClock\);/.test(code));
// NARROWED 16 Oct 2026 (D115): ONE count, FLOW_CYCLE long (a whole number of the rail's seven steps and of every
// band's steps); the hauls read it as their march step, the rail modulo its seven
// NARROWED 23 Oct 2026: the hauls' light is a phase from the frame clock; the rail alone steps on _dashIx, in the same loop
ok("⭐ the count steps on _dashIx while the hauls' arrowheads drift on the frames, one loop (NARROWED 28 Oct 2026 (task 0a): no rail reads it now; NARROWED 24 Nov 2026 (card 3); NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting): the drift's own clock)",
  /_flowT=ts; setFlowMarks\(_flowClock\); \}[\s\S]{0,300}_dashIx=\(_dashIx\+1\)%FLOW_CYCLE;/.test(code)
  && /const FLOW_CYCLE = 7 \* 60;/.test(code) && !/DASH_SEQ/.test(code));
// the pinned trio is the CHECKBOX toggle. The flow layer must not join it, or the
// checkbox alone would switch it to 'visible' and it would march on a paused map.
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): no corridor pair to toggle", !/\['evr-rail-casing', 'evr-rail-line'\]/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): no rail narrowing (setFilter on a rail layer)", !/setFilter\('evr-rail/.test(code));
// ⚠️ EVR is reference geometry. It is not a haul and must never be counted as one.
ok("⭐ EVR is still not in routes-source and still not a counted route",
  !/source: 'routes-source'[\s\S]{0,120}evr-rail/.test(code)
  && !/evr[\s\S]{0,60}mRoutes\.add/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): no rail note words left in the page", !src.includes("Provisional corridor") && !/getElementById\('rail-note'\)/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): and no rail popup", !/railPopupHTML/.test(code));

// ---- 2. the KPI panel ---------------------------------------------------------
ok("the panel has a month title", /id="kpi-title"/.test(html) && code.includes("set('kpi-title'"));
ok("...naming the month on the playhead",
  /set\('kpi-title', label \+ ' \\u00b7 what is moving'\)/.test(code));
ok("the breakdown is chips, not a faint run-on line",
  /class="kpi-chips" id="kpi-breakdown"/.test(html)
  && /<span class="kpi-chip/.test(code) && !/const line = \(obj, suffix\)/.test(code));
// ⭐ THREE numbers per chip, and the third is TONNES on purpose. The map unit is
// 'vehicles' by default, and in that unit "material/day" and "movements/day" are the
// same number — printing both would put the 04 Sep correction back on screen.
// 11 Oct 2026 NARROWED: the middle figure is called two-way movements (the user), still three quantities
ok("⭐ §D: every chip carries vehicles, two-way movements AND tonnes",
  // REVERSED 9 Nov 2026 (v2.1 2.1-11b: the organisation's count, 2 movements a visit by default; a cap stays in visits): "mvts/d" (or "visits/d" under 1)
  /veh\/d/.test(code) && code.includes("${PV() === 2 ? 'mvts' : 'visits'}/d") && !/two-way\/d/.test(code) && /t\/d<\/span>/.test(code)
  && /g\.t \+= \(l\.qty_t \|\| 0\)/.test(code));
// vehicles ceil() PER LINE, exactly as the headline does — a vehicle on one route
// cannot also be on another, and the groups must add up to the card above them
ok("⭐ §D: a group's vehicles are summed per line, not ceilinged once",
  /g\.fleet \+= Math\.ceil\(\(l\.vehicle_loads \/ wdv\) \/ l\.trips_per_vehicle_day\)/.test(code));
ok("§D: a group is divided by the months it appeared in, not the window length",
  /const gm = Math\.max\(1, g\.months\.size\);/.test(code));
ok("⭐ names written with innerHTML are escaped",
  /const esc = t => String\(t\)\.replace\(\/\[&<>"\]\/g/.test(code));
// "no zeros" — an empty month printing 0 routes read as a measured zero rather than as
// nothing approved. Both are dashes now.
ok("⭐ an empty month shows dashes, not a zero route count",
  /if \(!mVeh\.length\) \{[\s\S]{0,260}set\('kpi-routes', '—'\)/.test(code)
  && !/set\('kpi-routes', 0\)/.test(code));
ok("...and it says which month is empty",
  /set\('kpi-title', label \+ ' \\u00b7 nothing approved'\)/.test(code));
// 🔴 the vehicles label carries "(N lines unbaked)" for the month it was computed for.
// Neither the no-month branch nor the empty-month branch reset it, so closing the
// timeline left that caveat sitting under a dash, about a month no longer on screen.
ok("⭐ both empty branches reset the vehicles LABEL, not just the value",
  (code.match(/set\('kpi-vehicles-label', 'Vehicles needed'\)/g) || []).length >= 2);
// ⚠️ 2026-10-06 — REVERSED: on a phone the bar stays at the TOP as a 3x2 grid, the note
// hidden (it is a tooltip everywhere now)
ok("on a phone the bar stays at the top as a 3x2 grid with the note hidden",
  /@media \(max-width:1023px\)\{[\s\S]{0,1200}#kpi-hud[\s\S]{0,300}top:0;/.test(html)
  && /#kpi-cards\{ display:grid; grid-template-columns:repeat\(3, minmax\(0, 1fr\)\)/.test(html)
  && /#kpi-hud \.kpi-note\{ display:none; \}/.test(html));
// 🔴 both used to sit at bottom:74px. 07 Sep moved the stack to a FIXED bottom:190px,
// which is not enough — the stack is as tall as its contents, and a month with three
// warnings landed back on the bar. Found by giving the browser check a month that has
// warnings. It is measured now; 190px is only the floor.
// ⚠️ 2026-10-06 — REVERSED: the panel sits UNDER the bar, so it is the TOP that is
// measured; 190px is the CSS floor
ok("⭐ the phone conditions panel clears the KPI bar, by measuring it",
  /@media \(max-width:1023px\)\{[\s\S]{0,3400}#tl-warnings\{ top:190px;/.test(html)   // 9 Oct: the block grew (notice strip, tablet)
  && /function positionWarnStack\(\)/.test(code)
  && /window\.innerWidth > 1023 \|\| !kpi/.test(code)   // 9 Oct: measured below 1024, the stacked-bar range
  && /box\.style\.top = \(Math\.round\(h\) \+ 8\) \+ 'px'/.test(code));
ok("...and it re-measures when the card changes height or the window resizes",
  /setHTML\('kpi-breakdown', chips\);\s*positionWarnStack\(\);/.test(code)
  && /window\.addEventListener\('resize', positionWarnStack\)/.test(code));
ok("the four cards are one row on a phone, two on the desktop",
  /id="kpi-cards"/.test(html) && /#kpi-cards\{ display:flex/.test(html));

// ---- 3. the ends of the live routes, as ICONS (2026-09-08, §C) ------------------
// 🔴 THE 07 SEP CALLOUT PLATES ARE GONE and these assertions are REVERSED, not deleted.
// They pinned a white name plate per end, a cap of six, a rectangle collision skip and a
// moveend re-placement. Every one of those existed because six name plates cover each
// other — which is the human's point: it was a list lying on top of a map. The emphasis
// is the location icon itself now.
ok("⭐ no callout component survives anywhere",
  !/od-callout/.test(html) && !/renderOdCallouts/.test(code)
  && !/OD_MAX/.test(code) && !/OD_BOX_W/.test(code));
ok("the ends are marked by stamping is_end on the Node feature",
  /function markRouteEnds\(\)/.test(code) && /f\.properties\.is_end = on/.test(code));
// NARROWED 16 Oct 2026 (V7, sites as dots): the case moved into locIconImage(), which the layer calls, and the in-use
// image is the key + (the dot suffix) + '-on'
ok("⭐ ...which the ONE locations layer reads as a bigger image, not a second layer",
  /'icon-image': locIconImage\(\),/.test(code)
  && /return \['case', \['coalesce', \['get', 'is_end'\], false\],/.test(code)
  && /\['concat', \['get', 'loc_icon'\], dot \+ '-on'\]/.test(code)
  // exactly one symbol layer draws a location, in either state
  && (code.match(/id: 'locations', type: 'symbol'/g) || []).length === 1);
// ⚠️ REVERSED 2026-09-08 (pm), not deleted. This pinned "+2 px with a 1 px halo", which
// is what §C asked for in the morning and what shipped. It is the wrong treatment: it was
// measured in Chromium at 26 -> 34 CSS px, which is only legible next to an UNUSED mark,
// and in a busy month almost every mark is in use. The human could not see it at all and
// asked for the feature as though it had never been built. So the assertion now pins the
// ring AND the dimming, and REFUSES the size-only treatment coming back.
ok("§C: the in-use mark is a WHITE RING, not a size change",
  /locShapePath\(g, kind, cx, cy, r \+ 6\);/.test(code)
  && /g\.lineWidth = 5; g\.strokeStyle = '#ffffff'; g\.stroke\(\);/.test(code)
  && /g\.lineWidth = 2; g\.strokeStyle = 'rgba\(10,20,70,0\.75\)'/.test(code));
ok("⭐ §C: ...and the mark itself is the SAME SIZE in both states",
  !/if \(active\) r \+= 4;/.test(code)
  && !/g\.strokeStyle = 'rgba\(10,20,70,0\.55\)'/.test(code));
// the half that cannot live in an image: what is NOT in use goes translucent
ok("⭐ §C: everything not in use is dimmed with icon-opacity while a month is on screen",
  /const LOC_DIM_OPACITY = 0\.34;/.test(code)
  && /function applyLocationDim\(dimming\)/.test(code)
  && /setPaintProperty\('locations', 'icon-opacity', dimming/.test(code)
  && /\['case', \['coalesce', \['get', 'is_end'\], false\], 1, LOC_DIM_OPACITY\]/.test(code));
ok("⭐ §C: ...driven by the SAME `live` flag the ends themselves use",
  /if \(changed\) src\.setData\(a1_data\);\s*\n[^\n]*\n[^\n]*\n[^\n]*\n\s*applyLocationDim\(live\);/.test(code));
ok("only the lines carrying volume this month, inside the filter",
  /if \(!p\.is_forecast \|\| !routePassesFilters\(p\)\) return;/.test(code));
ok("...one carriageway only", /if \(p\.type !== 'Inbound Highway'\) return;/.test(code));
ok("⭐ nothing is emphasised with the timeline shut and forecast off",
  /const live = \(typeof TL !== 'undefined' && TL\.on\)/.test(code));
ok("it follows the playhead and every filter change (NARROWED 28 Oct 2026 (task 0a): applyFilters ends on markRouteEnds, no rail between)",
  /function applyFilters\(\)[\s\S]*?markRouteEnds\(\);/.test(code) && !/applyRailHighlight\(\);\s*markRouteEnds/.test(code));
// ⚠️ setData on this source runs on every timeline tick; only when something flipped.
ok("⭐ the source is only re-set when a mark actually changed",
  /if \(changed\) src\.setData\(a1_data\);/.test(code));
ok("the existing click popup is the only name surface, and it still works",
  /map\.on\('click', 'locations'/.test(code) && /function locationPopupHTML\(props, svId\)/.test(code));

// ---- the two orderings the brief pins -----------------------------------------
ok("⭐ applyZoneMonth(null) is still followed immediately by applyFilters()",
  /applyZoneMonth\(null\);\s*applyFilters\(\);/.test(code));
ok("⭐ applyFilters() is still followed immediately by renderTimelineWarnings(m)",
  /applyFilters\(\);\s*renderTimelineWarnings\(m\);/.test(code));

// ---- §B, 2026-09-08: the corridor is grey and ticks only when the rail is used -----
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): the ticking words are gone", !src.includes("ticking: a movement this month") && !src.includes("static grey unless a movement"));
// G2 narrowing: the geometry is no longer a file — it is the package's `rail`
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): no static rail file and no rail popup", !src.includes("data/evr_rail.js") && !/function railPopupHTML/.test(code));
ok("🔴 REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn): no rail note writer", !/note\.innerHTML =[\s\S]{0,60}Provisional/.test(code));

// ---- §E, 2026-09-08: the warning stack has three NAMED levels ---------------------
// ⚠️ 2026-10-06 — REVERSED: the level WORD is gone. The dot's colour plus a plain noun
// ("Over capacity", "Exceeds a mass limit", "Seasonal window") carry the level; the
// three level CLASSES stay so the dots and the sort agree.
ok("§E: the levels are a coloured dot plus a plain noun, never an uppercase level word",
  !/LVL_NAME/.test(code) && !/class="lvl"/.test(code)
  && /\.tl-warn\.clash \.cond-dot\{ background:#C2321C; \}/.test(html)
  && /noun: 'Over capacity'/.test(code) && /noun: 'Seasonal window'/.test(code));
ok("§E: a stockpile past capacity is a CLASH",
  /lvl: 'clash', who: sp\.name/.test(code));
// ⚠️ a Tark Tee 'breach' is a vehicle-versus-limit verdict on a drivable road, not an
// impossibility — and it cannot judge a weak bridge at all (§A2), so it must never be
// the loudest thing on screen.
ok("§E: a Tark Tee exceed is a WARNING, even when its own severity says breach",
  /lvl: 'warn', who: p\.route_id/.test(code) && !/sev: 'breach'/.test(code));
ok("§E: a seasonal window is a CAUTION", /lvl: 'caution', who: p\.route_id/.test(code));
ok("§E: clash sorts above warning sorts above caution",
  /lvl: 'clash'[\s\S]{0,400}sort: 0 \}/.test(code)
  && /lvl: 'warn', who: p\.route_id[\s\S]{0,900}sort: worst\.severity === 'breach' \? 1 : 2/.test(code)
  && /lvl: 'caution'[\s\S]{0,300}sort: 3 \}/.test(code));
// 🔴 the second Clash source the brief names has NO PRODUCER anywhere in the product.
// Inventing what "two conflicting movements" means is the human's call, not mine.
ok("⭐ §E: the missing Clash source is written down, not invented",
  src.includes("THE SECOND CLASH SOURCE THE BRIEF NAMES DOES NOT EXIST")
  && /TIME model, which is Phase 7/.test(src)
  && /gate_blockers` is a deactivated gate refusing/.test(src));
// 12 Oct 2026 — RENAMED (see the §8 twin above): the planning-flag source is the fourth and last
ok("§E: four sources, the planning flag the fourth, and no weather API",
  code.includes("/routes/restrictions") && code.includes("/public/stockpile-timeline")
  && code.includes("META.seasonal") && code.includes("noun: 'Over a planning flag'") && !code.includes("planning cap")   // 12 Oct fix pass: one noun
  && !/weather|openweather|forecast\.io/i.test(code.slice(code.indexOf("const WARN"), code.indexOf("(function initAnalysis"))));
// the brief's own test: the stack is NOT in the KPI card
ok("⭐ §E: the stack is its own element, outside #kpi-hud",
  /id="tl-warnings"/.test(html)
  && html.indexOf('id="tl-warnings"') > html.indexOf("</div>", html.indexOf('id="kpi-hud"')));
ok("⭐ §E: no level word appears anywhere inside the KPI card markup",
  !/(Clash|Caution)/.test(html.slice(html.indexOf('id="kpi-hud"'), html.indexOf('id="tl-warnings"'))));
ok("§E: dismissals are keyed per month, so changing month brings them back",
  /key: `s\|\$\{sp\.location_id\}\|\$\{month\}`/.test(code)
  && /key: `r\|\$\{p\.route_id\}\|\$\{month\}`/.test(code));

// ---- §F ride-alongs, 2026-09-08 ---------------------------------------------------
// F1: "412 vehicles" on a route was the same confusion the 04 Sep correction was about —
// 412 is not 412 lorries, it is 412 loads out and back.
// ⚠️ 2026-09-15 — NARROWED, NOT DELETED (lesson 1). The label is still not "vehicles";
// it now also carries the rate, because the figure beside it became a daily one.
// REVERSED 9 Nov 2026 (v2.1 2.1-11b: the organisation's count, 2 movements a visit by default; a cap stays in visits): the label is the count's own ("movements / day"),
// built once by forecastLabelField() and used at both label layers
// REVERSED 24 Nov 2026 (John: "Yes, as recommended" to the route lines mockup, Q6, card 4): no words along the lines, so
// the forecast line's label, its text field and its unit are GONE (the figure still rides on the feature, below)
ok("§F1: the forecast route label is gone (REVERSED 24 Nov 2026: it said movements, not vehicles)",
  !/FORECAST_LABEL_UNIT/.test(code) && !/forecastLabelField/.test(code) && !/'forecast-labels'/.test(code)
  && !/\['get', 'f_unit'\]\]/.test(code));
ok("§F1: ...and the FIGURE is untouched — f_unit still rides on the feature",
  /f\.properties\.f_unit = m\.unit/.test(code) && /f\.properties\.f_unit=unit/.test(code));

// ---- 2026-09-15 · the route label is a DAILY rate, and the divisor is the server's ----
ok("§0915-1: the label's figure is per working day, never the month's total",
  // timeline path: the month's volume goes through perWorkingDay(), not Math.round()
  /f\.properties\.f_avg=perWorkingDay\(vol\)/.test(code)
  && !/f\.properties\.f_avg=Math\.round\(vol\)/.test(code)
  // window path: the server's per_day, with avg only as a fallback
  // 12 Oct second fix pass — NARROWED: the fallback is the monthly avg put through perWorkingDay(), never the bare
  // monthly figure (it printed under "Two-way / day" and drew the line at full width by volume)
  && /f\.properties\.f_avg = \(m\.per_day != null\) \? m\.per_day : perWorkingDay\(m\.avg\);/.test(code)
  && !/f\.properties\.f_avg = \(m\.per_day != null\) \? m\.per_day : m\.avg;/.test(code));
ok("§0915-2: the month figure is KEPT on the feature, not thrown away",
  /f\.properties\.f_month_total=Math\.round\(vol\)/.test(code)
  && /f\.properties\.f_month_avg = m\.avg/.test(code));
ok("§0915-3: the divisor comes from the feed, and there is exactly one of it",
  /let FORECAST_WORKING_DAYS = 22;/.test(code)
  && (code.match(/FORECAST_WORKING_DAYS = (?:m|j)\.working_days/g) || []).length === 2
  // the only place a month figure is divided by a day count
  && (code.match(/monthTotal \/ wd/g) || []).length === 1
  && !/\/\s*22\b/.test(code.replace(/FORECAST_WORKING_DAYS > 0 \? FORECAST_WORKING_DAYS : 22/g, "")));
ok("§0915-4: the timeline bar says trips, not vehicles — and only for the loads unit",
  /TL_UNIT_WORD = \{ vehicles: 'trips'/.test(code)
  && /\(count===1\?' route · ':' routes · '\)\+Math\.round\(sum\)\+' '\+unitWord\(unit\)/.test(code)   // 12 Oct fix pass: "1 route"
  && !/' routes · '\+Math\.round\(sum\)\+' '\+unit;/.test(code)
  // a tonnage must NOT be called trips
  && /t: 't', m3: 'm³'/.test(code));
ok("§0915-5: the timeline label can no longer be overlapped by the speed select",
  /#tl-label\{[^}]*flex:0 0 auto;[^}]*\}/.test(html)
  && /#tl-speed\{[^}]*flex:0 0 auto;[^}]*width:50px;[^}]*\}/.test(html)
  // the range is the one item that may shrink
  && /#timeline-bar input\[type=range\]\{[^}]*flex:1 1 250px;[^}]*\}/.test(html));
// F4: extruded buildings, default OFF
ok("§F4: there is a 3D buildings control and it is NOT checked",
  /id="layer-buildings"/.test(html) && !/id="layer-buildings" checked/.test(html));
ok("§F4: it is fill-extrusion off Mapbox's own building layer, not an ortho mesh",
  /type: 'fill-extrusion', source: 'composite'/.test(code)
  && /'source-layer': 'building'/.test(code) && !/mesh|photogrammetr/i.test(code));
// ⚠️ the Maa-amet orthophoto basemap is RASTER and has no composite source. addLayer
// would fire an error and return having added nothing — the 2026-09-01 silent failure.
ok("⭐ §F4: guarded on the composite source, with the sidebar told when it is absent",
  /if \(!map\.getSource\('composite'\)\) \{\s*if \(note\) note\.hidden = false;/.test(code)
  && html.includes('id="buildings-note" hidden') && html.includes("not available on this basemap"));   // NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8): only that case shows
ok("§F4: only re-added on style.load when the checkbox is on",
  /if \(buildingsVisible\(\)\) ensureBuildingLayer\(\);/.test(code));

// ---- 2026-09-11 pm — the timeline's play speed ---------------------------------------
ok("a play-speed select sits in the timeline bar (¼× to 4×, 1× selected by default)",
  // NARROWED 12 Oct 2026 evening (M3 bar): each option also says the seconds a month ("1× · 0.75 s a month")
  /<select id="tl-speed" onchange="setTimelineSpeed\(this\.value\)"/.test(html) && html.includes('<option value="1" selected>1× · 0.75 s a month</option>')
  && html.includes('<option value="0.25">') && html.includes('<option value="4">'));
ok("one step length at 1×, divided by the speed — the ONLY interval the timeline uses",
  code.includes("const TL_STEP_MS = 750;") && (code.match(/setInterval\(tickTimeline, TL_STEP_MS \/ TL\.speed\)/g) || []).length === 2
  && !/setInterval\([^)]*,\s*750\)/.test(code));
ok("changing the speed while playing restarts the interval at the new pace without moving the month",
  /if\(TL\.playing\)\{ clearInterval\(TL\.timer\); TL\.timer = setInterval\(tickTimeline/.test(code) && !/function setTimelineSpeed[\s\S]*?TL\.month\s*=/.test(code.slice(code.indexOf("function setTimelineSpeed"), code.indexOf("function tickTimeline"))));
ok("the speed is remembered per browser and shown when the bar opens; a bad value is ignored",
  code.includes("localStorage.getItem('modus_tl_speed')") && code.includes("localStorage.setItem('modus_tl_speed'") && code.includes("if(!(sp > 0)) return;")
  && code.includes("sel.value=String(TL.speed)"));

// ---- H10 (8 Oct 2026): the map's guide -------------------------------------------
// Four coach-mark cards for the demo tenant only, anchored by id; localStorage in
// try/catch; a Guide button beside the demo notice; in-page; the Mapbox instance untouched.
{
  const gs = code.match(/const MAP_GUIDE_STEPS = \[([\s\S]*?)\n\s*\];/);
  ok("MAP_GUIDE_STEPS is declared with four steps", !!gs && (gs[1].match(/\{ anchor:/g) || []).length === 4);
  const ids = [...new Set([...(gs ? gs[1] : "").matchAll(/(?:anchor|alt): "([a-z-]+)"/g)].map(m => m[1]))];
  for (const id of ids)
    ok(`⭐ every anchor the map's guide names exists as an id: ${id}`, html.includes(`id="${id}"`));
  // ⚠️ 12 Oct 2026 — REVERSED (live A4): the sidebar button said Play and only OPENED the bar at an empty
  // January. It now calls startTimeline(), which opens the bar and plays; openTimeline() stays for the bar.
  ok("the Play step has a fallback: the timeline's button when the bar is open, else the sidebar's Play forecast timeline — and that button PLAYS",
     /anchor: "tl-play", alt: "tl-open"/.test(code) && /id="tl-open" onclick="startTimeline\(\)"/.test(code)
     && !/id="tl-open" onclick="openTimeline\(\)"/.test(code)
     && /for \(const id of \[step\.anchor, step\.alt\]\)/.test(code));
  ok("the copy is §5's: the bar, Press Play, Conditions with Show on map, the side panel",
     /title: "The bar along the top"/.test(code) && /title: "Press Play"/.test(code)
     && /title: "Conditions"[^\n]*Show on map/.test(code) && /title: "The side panel"/.test(code));
  ok("🔴 the guide is set up ONLY when the tenant carries a demo notice",
     /function setupGuide\(\)\{\n\s+if \(!TENANT\.demo_notice\) return;/.test(code)
     && /\} else if \(dn\) \{ dn\.remove\(\); \}\n\s+setupGuide\(\);/.test(code));
  // 11 Oct 2026 REVERSED (the user: the notice and the Guide button sat on the figures bar): no measured
  // placement beside a centred pill any more — the notice is a strip at every width and the button is placed by
  // CSS at the right end of it; the resize hook only clears any inline left
  ok("...and placed by CSS at the right end of the notice strip, never measured beside a centred pill",
     !/getBoundingClientRect\(\)\.right \+ 8/.test(code) && /const placeBtn = \(\) => \{ btn\.style\.left = ''; \};/.test(code)
     && /window\.addEventListener\('resize', placeBtn\);/.test(code));
  ok("9 Oct: tablets get one row of six KPI cards under the month (701-1023px), the phone keeps its 3x2 grid",
     /@media \(min-width:701px\) and \(max-width:1023px\)\{\s*#kpi-cards\{ grid-template-columns:repeat\(6, minmax\(0, 1fr\)\); \}/.test(html));
  ok("9 Oct: below 1024px (phone AND tablet) the notice is a full-width strip at the top and the menu, the bar and the Guide button move down under it",
     /@media \(max-width:1023px\)\{[\s\S]*?body\.has-demo-notice #demo-notice\{ left:0; right:0; top:0; transform:none; border-radius:0;[\s\S]*?body\.has-demo-notice #menu-toggle\{ top:40px; \}[\s\S]*?body\.has-demo-notice #kpi-hud, body\.has-demo-notice\.sidebar-closed #kpi-hud\{ padding-top:84px; \}[\s\S]*?#guide-btn\{ left:auto !important; right:12px; top:9px; \}[\s\S]*?body\.has-demo-notice #guide-btn\{ top:36px; \}/.test(html)
     // NARROWED 11 Oct 2026 (the demo bar): the class is set for a demo tenant on /map/ opened directly, not when
     // the map is embedded in the app (EMBED), whose bar above the iframe carries the notice
     // NARROWED again 11 Oct 2026 (review): not when the app's bar is really drawn above (barAbove(), which needs
     // EMBED too) — embedded with no bar (the app's /api/meta failed) the map keeps its strip and the class
     && /const barOn = barAbove\(\);\n\s+document\.body\.classList\.toggle\('has-demo-notice', !!TENANT\.demo_notice && !barOn\);/.test(code)
     && /const placeBtn = \(\) => \{ btn\.style\.left = ''; \};/.test(code));
  // 11 Oct 2026: and from 1024 px up too — the strip, the bar / panel / controls 26 px lower, the button in the strip
  ok("11 Oct: on the desktop the notice is a 26 px strip too, the bar, panel and map controls sit under it, the Guide button is in the strip",
     /@media \(min-width:1024px\)\{\s*body\.has-demo-notice #demo-notice\{ left:0; right:0; top:0; transform:none; border-radius:0;[^}]*height:26px; \}\s*body\.has-demo-notice #kpi-hud\{ top:26px; \}\s*body\.has-demo-notice \.sidebar\{ top:26px; \}/.test(html)
     && /body\.has-demo-notice \.mapboxgl-ctrl-top-right\{ top:98px; \}/.test(html) && /body\.has-demo-notice #guide-btn\{ left:auto !important; right:10px; top:2px;/.test(html));
  ok("...the Guide button is created inside setupGuide and nowhere else",
     (code.match(/guideEl\('guide-btn', 'button'\)/g) || []).length === 1 && !html.includes('id="guide-btn"'));
  ok("remembered per visitor under wayscope_guide_map, every read and write in try/catch",
     /const MAP_GUIDE_KEY = "wayscope_guide_map";/.test(code)
     && /function guideRead\(\)\{ try \{ return localStorage\.getItem\(MAP_GUIDE_KEY\); \} catch \(e\) \{ return null; \} \}/.test(code)
     && /function guideWrite\(v\)\{ try \{ localStorage\.setItem\(MAP_GUIDE_KEY, v\); \} catch \(e\) \{\} \}/.test(code)
     && (code.match(/localStorage\.(get|set)Item\(MAP_GUIDE_KEY/g) || []).length === 2);
  // 11 Oct 2026 REVERSED (the user, options 4 + 1 + 2): nothing starts by itself any more
  ok("11 Oct: no tour starts by itself; the strip offers it, the dots mark the features, re-placed every second; the button replays",
     !/setTimeout\(guideStart, 900\)/.test(code) && /btn\.onclick = guideStart;/.test(code)
     && code.includes("placeGuideHints();\n        window.addEventListener('resize', placeGuideHints);\n        setInterval(placeGuideHints, 1000);"));
  // 11 Oct 2026 NARROWED: the last button says "Got it" (Google's wording); it still remembers
  ok("Back / Next / Got it and 'Don't show again'; Got it remembers, 'Don't show again' switches off",
     /onclick="guideStep\(-1\)">Back</.test(code) && /onclick="guideStep\(1\)">Next</.test(code)
     && /onclick="guideEnd\(\)">Got it</.test(code) && /onclick="guideOff\(\)">Don\\'t show again</.test(code)
     && /function guideEnd\(keep\)\{ if \(!keep\) guideWrite\('done'\);/.test(code)
     // 11 Oct 2026 NARROWED: 'off' must survive the card closing (it used to be overwritten with 'done')
     && /function guideOff\(\)\{ guideWrite\('off'\); guideEnd\(true\); \}/.test(code));
  ok("🔴 ONE Mapbox instance, never removed: the guide adds no map and no map.remove()",
     (code.match(/new mapboxgl\.Map\(/g) || []).length === 1 && !/map\.remove\(\)/.test(code));
  // NARROWED 31 Oct 2026 (task 4c PR 1): a fourth tag, site-layouts.js, the site layouts' drawing shared with the Locations page; the guide is still in-page
  // NARROWED 31 Oct 2026 (task 4c PR 2): site-layouts.js?v=3 (the words from zoom 15; data sent again when shown; PR 4's v=2 the minzoom option)
  ok("🔴 no new script tag: the guide is in-page (four script src tags: + site-layouts.js, 31 Oct)", (html.match(/<script src=/g) || []).length === 4 && html.includes('<script src="site-layouts.js?v=4"></script>'));   // NARROWED 31 Oct 2026 (task 4c PR 3): v=4, + WSLayouts.pictures
  ok("the card and ring are fixed overlays over the map, not inside it",
     /#guide-ring\{position:fixed;z-index:9000;pointer-events:none;/.test(html) && /#guide-card\{position:fixed;z-index:9001;/.test(html));
  ok("the anchor is scrolled into view before measuring, and the card is clamped into the window (seen live: an off-screen card)",
     /el\.scrollIntoView\(\{ block: 'nearest' \}\)/.test(code) && /top = Math\.min\(Math\.max\(12, top\), Math\.max\(12, vh - 232\)\);/.test(code));
  // 12 Oct 2026 — NARROWED (review 2.8 row 2): the words go through guideTitle() / guideBody(), which pick a step's phone
  // words on a phone; still textContent, and the helpers return the step's own strings and nothing else
  ok("the step text is set as textContent, never as HTML", /card\.querySelector\('h4'\)\.textContent = guideTitle\(step\);/.test(code)
     && /card\.querySelector\('p'\)\.textContent = guideBody\(step\);/.test(code)
     && code.includes("function guideTitle(step){ return (guideOnPhone() && step.phoneTitle) || step.title; }")
     && code.includes("function guideBody(step){ return (guideOnPhone() && step.phoneBody) || step.body; }")
     && !/card\.innerHTML[^;]*step\./.test(code));
  ok("🔴 no team id in the map guide's copy", !/IPT/.test(gs ? gs[0] : "x"));
}
// ---- 11 Oct 2026: the demo bar (the user: the map's strip and Guide "on every page") -------------------------
// The staff app now carries the notice and the Guide in a bar under its header on every view, and iframes this
// page as /map/?embed=1. Embedded, the map draws no #demo-notice, no #guide-btn and sets no has-demo-notice (no
// 26 px gap), keeps its tour, hint strip and dots, and tells the app its tour is ready. /map/ opened directly is
// unchanged. Source first, then the real functions run against a small fake DOM (no browser, no jsdom here).
{
  const embedDecl = (code.match(/const EMBED = (\(\(\) => \{ try \{ return [^\n]*\}\)\(\));/) || [])[1];
  ok("11 Oct (demo bar): EMBED is the embed=1 flag AND a frame, read once, in try/catch",
     !!embedDecl && embedDecl.includes("new URLSearchParams(location.search).get('embed') === '1' && window.self !== window.top")
     && embedDecl.includes("catch (e) { return false; }"));
  if (embedDecl) {
    const ev = (search, framed, throws) => {
      const self = {};
      const win = throws ? { self, get top() { throw new Error("cross-origin"); } } : { self, top: framed ? {} : self };
      return new Function("location", "window", "URLSearchParams", "return " + embedDecl)({ search }, win, URLSearchParams);
    };
    ok("...true only inside a frame with ?embed=1: framed with the flag → embedded; the flag on its own, a frame on its own, neither → standalone",
       ev("?embed=1&v=1", true) === true && ev("?embed=1&v=1", false) === false && ev("?v=1", true) === false
       && ev("", false) === false && ev("?embed=0", true) === false && ev("?embed=1", true, true) === false);
  }
  // NARROWED 11 Oct 2026 (review): skipped when the app's bar is drawn above (barAbove()), not merely when embedded
  ok("...the strip and the class are skipped when the app's bar is drawn above; the notice is still set as text, never as HTML",
     /if \(TENANT\.demo_notice && !barOn\) \{\n\s+if \(!dn\) \{ dn = document\.createElement\('div'\); dn\.id = 'demo-notice'; document\.body\.appendChild\(dn\); \}\n\s+dn\.textContent = TENANT\.demo_notice;/.test(code));
  ok("🔴 (review) barAbove(): false unless EMBED; then asks the parent page for a .demo-bar, in try/catch (any error → draw our own)",
     /function barAbove\(\)\{\n\s+if \(!EMBED\) return false;\n\s+try \{ return !!window\.parent\.document\.querySelector\('\.demo-bar'\); \} catch \(e\) \{ return false; \}\n\s+\}/.test(code)
     && !/!EMBED\)/.test(code.replace(/if \(!EMBED\) return false;/, "")));
  {
    const fh = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8").replace(/\r\n?/g, "\n");
    ok("⭐ (review) the class the map looks for is the class the app's bar carries (.demo-bar, on DemoBar's root div)",
       fh.includes('<div className={"demo-bar" + (onGuide ? " has-guide" : "")} role="note">'));
  }
  const sg = (code.match(/function setupGuide\(\)\{([\s\S]*?)\n    \}\n/) || ["", ""])[1];
  // NARROWED 11 Oct 2026 (review): keyed on barAbove() (the app's bar is really there), not on EMBED alone
  ok("...setupGuide: under the app's bar, no Guide button — it posts 'wayscope-map-tour' to the app (same origin only); otherwise the button as before",
     /if \(barAbove\(\)\) \{\s*try \{ window\.parent\.postMessage\(\{ type: 'wayscope-map-tour' \}, location\.origin\); \} catch \(e\) \{\}\s*\} else \{\s*const btn = guideEl\('guide-btn', 'button'\);/.test(sg)
     && (sg.match(/postMessage\(/g) || []).length === 1 && !/postMessage\([^)]*'\*'/.test(code));
  ok("...the tour, the hint strip and the dots are set up either way (after the if / else)",
     sg.indexOf("placeGuideHints();\n        window.addEventListener('resize', placeGuideHints);") > sg.indexOf("window.addEventListener('resize', placeBtn);\n        }")
     && sg.indexOf("window.addEventListener('resize', placeBtn);\n        }") > 0);
  {
    const lb = (code.match(/window\.addEventListener\('message', \(e\) => \{([\s\S]*?)\n    \}\);/) || ["", ""])[1];
    ok("(review) a late bar: one 'message' listener, from the parent, same origin, type 'wayscope-bar-on', acted on only once the bar is really there",
       lb.includes("if (e.origin !== location.origin || e.source !== window.parent || !e.data || e.data.type !== 'wayscope-bar-on') return;")
       && lb.includes("if (!barAbove()) return;") && (code.match(/addEventListener\('message'/g) || []).length === 1);
    ok("...it drops the strip, the class and the map's own Guide button, and tells the app the tour is ready only if it is set up (same origin)",
       lb.includes("document.body.classList.toggle('has-demo-notice', false);") && lb.includes("const btn = document.getElementById('guide-btn');")
       && lb.includes("if (GUIDE_READY) { try { window.parent.postMessage({ type: 'wayscope-map-tour' }, location.origin); } catch (err) {} }")
       && /let GUIDE_READY = false;/.test(code) && /if \(!TENANT\.demo_notice\) return;\n\s+GUIDE_READY = true;/.test(code));
  }
  ok("...the frontend's MAP_URL carries the flag, so both of the app's iframes are embedded",
     /const MAP_URL = "\/map\/\?embed=1&v=" \+ Date\.now\(\);/.test(fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8")));

  // ---- the real functions, run: applyTenantVocabulary → setupGuide → placeGuideHints, then guideStart ----------
  const a = src.indexOf("    function applyTenantVocabulary() {");
  const bEnd = "window.addEventListener('resize', () => { if (guideIndex >= 0) guideRender(); });";
  const b = src.indexOf(bEnd);
  ok("the guide's functions are one contiguous block (applyTenantVocabulary … the resize hook)", a > 0 && b > a);
  // 11 Oct 2026 (review): `bar` is whether the parent page has the app's .demo-bar (default: embedded ⇒ yes, the
  // normal case); the window records its listeners so a 'message' can be delivered (deliver)
  const run = (embed, notice, bar) => {
    if (bar === undefined) bar = embed;
    const byId = {}, posted = [], intervals = [], listeners = {};
    const parentDoc = { bar, querySelector(sel) { if (this.bar === "throw") throw new Error("cross-origin"); return sel === ".demo-bar" && this.bar ? {} : null; } };
    const mk = (tag) => {
      const el = { tagName: String(tag || "div").toUpperCase(), id: "", style: {}, dataset: {}, attrs: {}, hidden: false, className: "",
        textContent: "", innerHTML: "", offsetWidth: 600, offsetHeight: 72, onclick: null,
        setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
        remove() { if (byId[this.id] === this) delete byId[this.id]; },
        getBoundingClientRect() { return { top: 0, left: 300, right: 1280, bottom: 72, width: 980, height: 72 }; },
        scrollIntoView() {}, closest() { return null; }, querySelector() { return mk("span"); } };
      return el;
    };
    for (const id of ["kpi-hud", "tl-play", "kpi-conditions", "kpi-moving"]) { const e = mk(); e.id = id; byId[id] = e; }
    const cls = new Set();
    const document = {
      body: { classList: { toggle(c, on) { if (on) cls.add(c); else cls.delete(c); }, contains: (c) => cls.has(c) },
              appendChild(el) { byId[el.id] = el; return el; } },
      getElementById: (id) => byId[id] || null, createElement: (t) => mk(t), querySelector: () => null,
    };
    const store = {};
    const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
    const parent = { document: parentDoc, postMessage: (msg, origin) => posted.push([msg, origin]) };
    const window = { innerWidth: 1280, innerHeight: 800, addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
                     evr_rail_data: null, OVERLAY_VERSION: null, parent };
    const location = { origin: "https://app.wayscope.test", search: embed ? "?embed=1&v=1" : "" };
    const TENANT = { name: "Wolds Link", team_label: "Team", demo_notice: notice };
    const f = new Function("document", "window", "localStorage", "location", "setInterval", "TENANT", "TEAM", "EMBED",
      src.slice(a, b + bEnd.length) + "\nreturn { applyTenantVocabulary, guideStart, setupGuide };");
    const api = f(document, window, localStorage, location, (fn, ms) => intervals.push(ms), TENANT, "Team", embed);
    api.applyTenantVocabulary();
    const before = { cls: cls.has("has-demo-notice"), notice: byId["demo-notice"] ? byId["demo-notice"].textContent : null,
                     btn: byId["guide-btn"] || null, strip: !!byId["guide-strip"], dots: Object.keys(byId).filter(k => /^guide-dot-/.test(k)).length,
                     posted: posted.slice(), intervals: intervals.slice() };
    if (notice) api.guideStart();
    const deliver = (data, origin, source) => (listeners.message || []).forEach(fn => fn({ data, origin: origin || location.origin, source: source === undefined ? parent : source }));
    const now = () => ({ cls: cls.has("has-demo-notice"), notice: byId["demo-notice"] ? byId["demo-notice"].textContent : null,
                         btn: byId["guide-btn"] || null, posted: posted.slice() });
    return { ...before, card: !!byId["guide-card"], api, parentDoc, deliver, now, listeners };
  };
  if (a > 0 && b > a) {
    const N = "Fictional demo scheme · nothing here is real";
    let emb = null, alone = null, real = null, err = "";
    try { emb = run(true, N); alone = run(false, N); real = run(true, null); } catch (e) { err = e.message; }
    ok("⭐ the guide block runs against a fake DOM, embedded and standalone", !!emb && !!alone && !!real, err);
    if (emb && alone && real) {
      ok("⭐ embedded (demo tenant): no strip, no has-demo-notice class (no 26 px gap), no Guide button of its own",
         emb.cls === false && emb.notice === null && emb.btn === null);
      ok("⭐ ...and it tells the app, once, that its tour is ready — to this origin only",
         emb.posted.length === 1 && emb.posted[0][0].type === "wayscope-map-tour" && emb.posted[0][1] === "https://app.wayscope.test");
      ok("⭐ ...its hint strip and dots are still there, and guideStart() (what the app's Guide calls) opens the tour",
         emb.strip === true && emb.dots >= 3 && emb.intervals.includes(1000) && emb.card === true);
      ok("⭐ standalone /map/ is unchanged: the strip with the tenant's words, the class, the Guide button running guideStart, no message",
         alone.cls === true && alone.notice === N && !!alone.btn && alone.btn.textContent === "Guide" && alone.btn.onclick === alone.api.guideStart
         && alone.posted.length === 0 && alone.strip === true && alone.card === true);
      ok("🔴 a real tenant (no notice), embedded: no strip, no class, no button, no message, no hint strip",
         real.cls === false && real.notice === null && real.btn === null && real.posted.length === 0 && real.strip === false && real.dots === 0);
    }
    // ---- 11 Oct 2026 (review): embedded, but the app drew no bar (its /api/meta failed) -------------------------
    let nobar = null, late = null, spoof = null, err2 = "";
    try { nobar = run(true, N, false); late = run(true, N, false); spoof = run(true, N, false); } catch (e) { err2 = e.message; }
    ok("the no-bar cases run", !!nobar && !!late && !!spoof, err2);
    if (nobar && late && spoof) {
      ok("⭐ (review) embedded with NO bar above (the app's /api/meta failed): the map keeps its own strip with the tenant's words, the class and its Guide button",
         nobar.cls === true && nobar.notice === N && !!nobar.btn && nobar.btn.onclick === nobar.api.guideStart && nobar.posted.length === 0);
      // a message that is not the app's bar-on, or arrives before the bar is in the parent page, changes nothing
      spoof.deliver({ type: "wayscope-bar-on" }, "https://elsewhere.example");
      spoof.deliver({ type: "wayscope-bar-on" }, undefined, {});
      spoof.deliver({ type: "something-else" });
      spoof.deliver({ type: "wayscope-bar-on" });           // from the parent, right type, but no .demo-bar there yet
      const sp = spoof.now();
      ok("🔴 (review) bar-on from another origin, from a window that is not the parent, of another type, or with no bar in the parent page: the strip stays",
         sp.cls === true && sp.notice === N && !!sp.btn && sp.posted.length === 0);
      // the bar arrives late: the parent now has .demo-bar and says so
      late.parentDoc.bar = true;
      late.deliver({ type: "wayscope-bar-on" });
      const lt = late.now();
      ok("⭐ (review) the bar arrives late (the app's /api/meta answered after the map's overlay): the map drops its strip, its class and its Guide button",
         lt.cls === false && lt.notice === null && lt.btn === null);
      ok("⭐ ...and tells the app, once, that its tour is ready — to this origin only — so the bar's Guide runs it",
         lt.posted.length === 1 && lt.posted[0][0].type === "wayscope-map-tour" && lt.posted[0][1] === "https://app.wayscope.test");
      late.deliver({ type: "wayscope-bar-on" });
      ok("...a second bar-on changes nothing more (the tour message again, which the app treats the same)",
         late.now().cls === false && late.now().notice === null && late.now().posted.length === 2);
      // the bar-on before the overlay has answered (no notice known yet): nothing to drop, and no tour message
      const early = run(true, null, true);
      early.deliver({ type: "wayscope-bar-on" });
      ok("🔴 (review) bar-on for a map with no tour set up (a real tenant, or the overlay not yet in): no tour message",
         early.now().posted.length === 0 && early.now().cls === false);
      let throwing = null; try { throwing = run(true, N, "throw"); } catch (e) { throwing = null; }
      ok("🔴 (review) a parent page that cannot be read (the lookup throws) counts as no bar: no throw, and the strip is drawn",
         !!throwing && throwing.cls === true && throwing.notice === N && !!throwing.btn);
    }
  }
}
// ---- 9 Oct 2026: UK wording on the public map's visible copy -------------------------
// The route drawer said 'Trips / day / truck', 'Trucks for peak' and 'DEFRA-2025-based'. UK copy says
// lorry / HGV (CLAUDE.md), and the factors are DESNZ 2026. Asserted on every string literal the map
// prints; identifiers and comments are not copy. Vehicle NAMES come from the tenant's factors, not here.
{
  const strings = (code.match(/'[^'\r\n]*'|"[^"\r\n]*"|`[^`]*`/g) || []).filter(s => !/^['"`]\s*$/.test(s));
  const trucks = strings.filter(s => /\btrucks?\b/i.test(s) && !/Truck mixer/.test(s));
  ok("🔴 no 'truck' in any string the public map prints (lorry / HGV)", trucks.length === 0, trucks.slice(0, 3).join(" | "));
  // REVERSED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A1 "This route"; John's "Yes, option A"), his call 4: six cards
  // for ten; "Trips / day / lorry" reads "Round trips a lorry a day" and "Lorries for peak" is gone (the story names the
  // busiest month and its vehicles)
  ok("the drawer's figures say lorry", /'Round trips a lorry a day'/.test(code) && !/'Trips \/ day \/ lorry'/.test(code) && !/'Lorries for peak'/.test(code));
  // REVERSED 10 Nov 2026 (live test finding 7; John's yes to notes/map-drawer-polish-mockup-1110 Q3): since the return
  // journey rule (8 Nov) the figure is the loaded journey + the share of the way back the route charges, not "both legs"
  // REVERSED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A1 "This route"; John's "Yes, option A"), his call 5: the note
  // (34 words, its source named twice) left the screen. What the figure is stays, in the card's "i"; DESNZ 2026 is named in
  // the guides (user guide A.1, technical #t1-route-story), never on the panel
  ok("the drawer's carbon words name NO source on the screen, and still say what the figure is (exhaust emissions; each loaded journey and the scheme's share of the empty return)",
     /A planning estimate: exhaust emissions of each loaded journey and the scheme’s share of the empty return\. The same figure as the bar\./.test(code)
     && !/Carbon: DESNZ 2026 factors/.test(code)
     && (() => { const a = code.indexOf("async function openRouteAnalysis(routeId){"), b = code.indexOf("async function openForecastDetail(){"); return a > 0 && b > a && !/DESNZ|DEFRA/.test(code.slice(a, b)); })()   // the slice ends at the table's opener since A2 (the colour key it ended at is gone)
     && /DESNZ 2026 conversion factors, exhaust \(tailpipe\) emissions only/.test(fs.readFileSync(path.join(ROOT, "frontend", "help", "technical", "index.html"), "utf8"))
     && !/factors, both legs/.test(code) && !/DEFRA/.test(code));   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): shorter; average laden and Config are in T10
}


// ---- 11 Oct 2026: the map panel (mockup 7, the user's decisions: no search, two-way movements and vehicles
// needed a day as the headline, the 300 px panel kept) ----
ok("the two headline cards lead: two-way movements and vehicles needed",
  /<div class="kpi-card lead">\s*<div class="kpi-value" id="kpi-trips">/.test(html) && /<div class="kpi-card lead">\s*<div class="kpi-value" id="kpi-vehicles">/.test(html)
  && /\.kpi-card\.lead \.kpi-value\{ font-size:28px;/.test(html)
  // NARROWED 11 Oct 2026: the map's CSS scopes the wrapping label rule to the cards (#kpi-cards .kpi-label),
  // so the bar's own labels are not touched; the assertion was written before that edit landed on main
  && /@media \(min-width:1024px\)\{ #kpi-cards, \.kpi-row\{ gap:18px; \} #kpi-cards \.kpi-label\{ white-space:normal; max-width:104px; \} \}/.test(html));
// REVERSED 9 Nov 2026 (v2.1 2.1-11b: the organisation's count, 2 movements a visit by default; a cap stays in visits)
ok("the side-panel rows say movements (or visits), not trips", code.includes("${PV() === 2 ? 'mvts' : 'visits'}/d \\u00b7 ") && !code.includes("} trips/d \\u00b7"));
ok("basemap, overlays and haul routes sit in one closed 'Layers and basemap' fold; the panel stays 300 px",
  html.indexOf('<details class="layers-box" id="layers-box">') < html.indexOf('<h3>Basemap</h3>')
  && html.indexOf('<h3>Haul routes</h3>') < html.indexOf('</details>', html.indexOf('id="layers-box"'))
  && !/<details class="layers-box" id="layers-box" open/.test(html) && /\.sidebar \{ position:absolute; top:0; bottom:0; left:0; width:300px;/.test(html));
ok("busiest routes: the five largest by two-way movements a day (not doubled), each a button that selects the route, cleared with the month",
  html.includes('<div id="kpi-busiest"></div>') && code.includes(".sort((a, b) => b[2] - a[2]).slice(0, 5)")
  // 12 Oct second fix pass — NARROWED: cleared in THREE places now (no forecast, an empty month, and a month still loading)
  && code.includes("onclick=\"selectRoute(") && (code.match(/setHTML\('kpi-busiest', ''\)/g) || []).length === 3);
ok("11 Oct: below 1024 px the zoom buttons sit under the measured bar (a fixed 180 px overlapped it at 950 px), set on resize and whenever the bar changes height",
  code.includes("if (ctrl) ctrl.style.top = (window.innerWidth > 1023 || !kpi) ? '' : (Math.round(kpi.getBoundingClientRect().bottom) + 8) + 'px';")
  && code.includes("new ResizeObserver(() => positionWarnStack()).observe(document.getElementById('kpi-hud'))"));
// 11 Oct 2026 REVERSED (the user chose the Google style): the bubble is dark and slightly transparent, with an arrow
ok("11 Oct: the tour bubble is Google-style — dark, slightly transparent (88 %, blurred), 13 px, an arrow, text buttons",
  /#guide-card\{position:fixed;z-index:9001;width:min\(300px,calc\(100vw - 24px\)\);background:rgba\(32,33,36,\.88\);[^}]*backdrop-filter:blur\(8px\)/.test(html)
  && /#guide-card\[data-place="below"\]::before/.test(html) && /#guide-card \.guide-foot button\.guide-next\{color:#83A7DA\}/.test(html)
  && code.includes("card.dataset.place = place;"));
ok("11 Oct: the strip sits just under the bar, offers the tour and hides everything with ×; shown until the tour is done",
  code.includes("if (on && guideRead() !== 'done' && kpi) {") && code.includes("onclick=\"guideStart()\">Take the tour</button>")
  && code.includes("onclick=\"guideOff()\">\\u00d7</button>")
  // NARROWED 28 Oct 2026 (phone full screen, card 2): under the bar, or on a phone under Layers AND the demo pill beside it
  && code.includes("const below = Math.max(k.bottom, dn ? dn.getBoundingClientRect().bottom : 0);") && code.includes("strip.style.top = (Math.round(below) + 10) + 'px';"));
ok("11 Oct: one pulsing dot per visible feature, hover / focus / tap shows its line, none during the tour or once switched off",
  code.includes("function guideHintsOn(){ return !!TENANT.demo_notice && guideRead() !== 'off'; }") && code.includes("const on = guideHintsOn() && guideIndex < 0;")
  && code.includes("dot.onmouseenter = show; dot.onfocus = show; dot.onmouseleave = hide; dot.onblur = hide;")
  && /\.guide-dot\{position:fixed;z-index:9002;[^}]*animation:guide-pulse 2s infinite\}/.test(html) && /prefers-reduced-motion:reduce\)\{\.guide-dot\{animation:none/.test(html));
// NARROWED 24 Nov 2026 (the own look, B2): the line grey is the app's neutral #E1E2E4 (no warm grey; notes/design-language-1123.md);
// the primary button and the controls are the sign blue #0B4EA2 (no orange on a control). The route lines' blues are the script's own.
ok("11 Oct: the map takes the app's shell — warm neutrals, sentence-case 13 px headings, 14 px controls, orange primary buttons, routes still blue",
  /--line:#E1E2E4; --bg:#FFFFFF;/.test(html) && /--action:#0B4EA2; --action-fg:#FFFFFF;/.test(html) && /--navy:#0B4EA2;/.test(html)
  && /\.sidebar h3 \{ margin:0 0 8px; font-size:13px; font-weight:600; letter-spacing:0; color:var\(--navy-deep\); text-transform:none; \}/.test(html)
  && /select \{ width:100%;[^}]*font-size:14px;/.test(html) && /\.btn \{[^}]*background:var\(--action\); color:var\(--action-fg\); \}/.test(html)
  && !/font-size:1(0|0\.5|1)px;\s*color:#8a9099/.test(html) && html.includes('<div class="panel-top" aria-hidden="true"></div>') && /\.sidebar \.panel-top\{ flex:none; position:sticky; top:-20px;/.test(html)   /* NARROWED 28 Oct 2026 (task 0a, card 6): the spacer is the sticky strip */
  && /\.fc-row label\{ font-size:12\.5px;/.test(html) && /\.an-lbl\{ font-size:12px; font-weight:500; letter-spacing:0; text-transform:none;/.test(html));
ok("11 Oct: the Loads / day card is hidden in a vehicles unit (it repeated two-way movements); kept for tonnes / m3",
  /<div class="kpi-card" id="kpi-material-card">/.test(html) && code.includes("if (mc) mc.hidden = (unitLbl === 'vehicles');"));
ok("11 Oct: a bar card never shrinks below its figure; the What's moving figures wrap instead of being cut off",
  /#kpi-cards \.kpi-card\{ min-width:min-content; \}/.test(html) && /\.kpi-chip\{ flex-wrap:wrap; \}/.test(html)
  && /\.kpi-chip \.chip-n\{[^}]*white-space:normal;/.test(html) && !/\.kpi-chip \.chip-n\{[^}]*white-space:nowrap/.test(html));
ok("no place search was added (the user's decision 11 Oct: no geocoder)", !/geocod/i.test(code) && !/Find a place/.test(html));

// ---- 11 Oct 2026 — the guide update: the map tour's stale text -------------------------------------
// The bar's Material a day card is hidden in the vehicles unit the map paints in (CONFIG.FORECAST_UNIT), and on a
// British tenant a route condition is a planned closure, not a mass limit. Source-level only.
{
  const gsM = (code.match(/const MAP_GUIDE_STEPS = \[([\s\S]*?)\n\s*\];/) || ["", ""])[1];
  ok("guide update: the bar step names what the bar shows (no material card in a vehicles unit)",
     // REVERSED 9 Nov 2026 (v2.1 2.1-11b Q2): "two-way" retired
     gsM.includes('body: "shows the month in view: lorry movements a day, vehicles needed, routes in use and CO₂e." }')
     && code.includes("trips.trim() + ' ' + CW().lower : 'Nothing approved'") && !/'[^']*two-way movements a day'/i.test(code)
     && !/movements, vehicles, material, routes/.test(gsM));
  ok("...the Conditions step says it appears with the timeline and names a closure, not only a mass limit",
     gsM.includes("appears while the timeline is open") && gsM.includes("a road closure or limit on a route")
     && !/a route over a mass limit/.test(gsM));
}

// ---- 11 Oct 2026 — three public-map bugs found by the guide's dry run (claude/map-popup-layers) ------
// (1) a package with no underlay (the demo) has no underlay key, and iptCheckboxId(null) threw: the
// alignment click opened no popup, and ticking the alignment back on left its band legend hidden.
// (2)/(3) the zone and closure layers deferred to map.once('style.load') while tiles were loading,
// i.e. to an event that had already fired, so they were never added. Checked in a real browser on
// 11 Oct (Playwright, 3 loads, demo tenant); these assertions are source-level only.
{
  ok("map bugs: iptCheckboxId is never handed underlayKey() directly (it is null with no underlay)",
     !/iptCheckboxId\(\s*underlayKey\(\)\s*\)/.test(code));
  const args = [...code.matchAll(/iptCheckboxId\(([^)]*)\)/g)].map(x => x[1].trim());
  ok("...every argument it is handed is a legend row's band, or the underlay key behind a null guard",
     args.length >= 4 && args.every(a => a === "ipt" || a === "r.ipt" || a === "uk"),
     JSON.stringify(args));
  const ukCalls = code.split("\n").filter(l => l.includes("iptCheckboxId(uk)"));
  ok("...and every underlay-key call is guarded on the same line (uk ? ... : null)",
     ukCalls.length === 2 && ukCalls.every(l => /\buk \? document\.getElementById\(iptCheckboxId\(uk\)\) : null;/.test(l)),
     JSON.stringify(ukCalls));
  ok("...the alignment popup's underlay note needs an underlay to exist, not just a missing checkbox",
     code.includes("const undOn = !!uk && (!undBox || undBox.checked) &&"));
  ok("map bugs: nothing defers to map.once('style.load') (it has usually already fired)",
     !/\.once\(\s*['"]style\.load['"]/.test(code));
  // 28 Oct 2026 (claude/overlays-after-switch): the three pins below were REVERSED. The idle wait made a chain one idle apart
  // after a basemap switch (10–23 s on live) and a stall while Play runs; the gate is now styleReady() (the style document
  // parsed) and no overlay waits for 'idle' or 'style.load' any more.
  ok("...the zone layers gate on styleReady(), no idle wait (reversed 28 Oct 2026)",
     /function ensureZoneLayers\(\) \{\s*if \(!styleReady\(\)\) return;/.test(code)
     && !code.includes("map.once('idle', ensureZoneLayers)") && !code.includes("map.once('style.load', ensureZoneLayers)"));
  ok("...the restriction (closure) layers gate on styleReady(), no idle wait (reversed 28 Oct 2026)",
     /function ensureRestrictionLayers\(\)\{\s*if\(!styleReady\(\)\) return;/.test(code)
     && !code.includes("map.once('idle', ensureRestrictionLayers)") && !code.includes("map.once('style.load', ensureRestrictionLayers)"));
  const defers = [...code.matchAll(/if\s*\(\s*!map\.isStyleLoaded\(\)\s*\)\s*\{\s*map\.once\(\s*'([^']+)'/g)].map(x => x[1]);
  ok("...and NO isStyleLoaded() deferral is left in the file (reversed 28 Oct 2026: was 'every one waits for idle')",
     defers.length === 0 && !code.includes("map.once('idle'"), JSON.stringify(defers));
  ok("...the style.load handler still re-adds both on a basemap switch",
     code.includes("if (ZONES.loaded) ensureZoneLayers(); else loadZones();")
     && code.includes("if (RESTR.data) ensureRestrictionLayers(); else loadRestrictions();"));
}

// ---- 12 Oct 2026 — Play and the timeline (review §2.4 / D22, live A4 A5 A8; branch claude/mr1-play) ----------
// Source-level pins for each of the seven items, then the timeline block run against a fake DOM and a
// hand-built matrix so the loop, the pause flag, the setData guard and the keys are exercised, not just grepped.
{
  // (1) A4 — the sidebar button plays (the reversed guide pin above carries the id/onclick); openTimeline stays
  ok("A4: startTimeline() still opens the bar when it is shut, and openTimeline() is still its own function",
     /function startTimeline\(\)\{[\s\S]{0,400}if\(!TL\.on\) openTimeline\(\);/.test(code) && /function openTimeline\(\)\{/.test(code));
  ok("A4: a second press while playing is a no-op (no second interval)",
     /if\(!TL\.on\) openTimeline\(\);\s*if\(TL\.playing\) return;/.test(code));
  // (2) A5 / D22 — start month, loop within the span, full-horizon switch, once-per-loop pause, empty label
  ok("D22: the matrix carries the months with volume and their span, built from EVERY line the API returned",
     /const volMonths = new Set\(\);/.test(code) && /\(j\.routes\|\|\[\]\)\.forEach\(rt=>\{ Object\.keys\(rt\.monthly\|\|\{\}\)\.forEach\(k=>\{[^\n]*volMonths\.add\(mm\)/.test(code)
     && /const span = volMonths\.size \? \[Math\.min\(\.\.\.volMonths\), Math\.max\(\.\.\.volMonths\)\] : null;/.test(code)
     // NARROWED 12 Oct 2026 (C1, review §2.2a): the matrix also carries the programme's carbon maximum and the feed's
     // co2_error, after the span - the carbon ramp's fixed stops come from it
     // NARROWED 12 Oct 2026 (wording review): and, last, the feed's carbon stamp (carbonStamp), which the carbon legend prints
     // NARROWED 12 Oct 2026 (Track C review): and the largest section-month (sectionCo2Max), the section ramp's stops
     // NARROWED 10 Nov 2026 (claude/map-first-view, Idea 3): and, last, planUpdated (the date the forecast last changed)
     && /TL\.matrix = \{ byRoute:byR, unit:j\.unit, working_days:j\.working_days, volMonths, span, co2Max, (sectionCo2Max, )?co2Error: j\.co2_error \|\| null, carbonStamp: j\.carbon_stamp \|\| null(, planUpdated)? \};/.test(code));
  ok("D22: the bar opens on the current calendar month if it carries volume, else the first month that does — never an empty January",
     /function tlStartMonth\(\)\{\s*const cur = currentMonthIndex\(\);\s*if\(monthHasVolume\(cur\)\) return cur;/.test(code)
     && /return span \? span\[0\] : 1;/.test(code)
     // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): the start month is used unless a month was ASKED for (TL.chosen: a month
     // button, a link, a month already shown) — on live the council views opened on Jan 2026 because month 1, the default,
     // carries volume on the four-year demo
     && /ensureTimelineMatrix\(\)\.then\(\(\)=>\{[\s\S]{0,300}?if\(!TL\.chosen\) TL\.month = tlStartMonth\(\);\s*setTimelineMonth\(TL\.month\);/.test(code)
     && /const TL = \{ on:false, playing:false, month:1, chosen:false,/.test(code)
     && /function setTimelineMonth\(m\)\{\s*TL\.month=m; TL\.chosen=true;/.test(code)
     && /if \(v\.month\) \{ TL\.month = v\.month; TL\.chosen = true; \}\s*setSel\('filter-origin'/.test(code)
     && /return \(d\.getFullYear\(\) - CONFIG\.START_YEAR\) \* 12 \+ d\.getMonth\(\) \+ 1;/.test(code));
  ok("D22: the loop runs within the span with volume; the old 1..MONTH_COUNT wrap is gone from tickTimeline",
     /function tickTimeline\(\)\{\s*const \[lo, hi\] = tlLoopBounds\(\);\s*const wrap = TL\.month >= hi \|\| TL\.month < lo;/.test(code)
     && !/TL\.month = TL\.month>=CONFIG\.MONTH_COUNT \? 1 : TL\.month\+1;/.test(code));
  // REVERSED 12 Oct 2026 evening (M3 bar, the user: "the full horizon tick box does nothing"): the checkbox is the
  // "Plan months / Full horizon" radio pair of mockup 3; setTimelineFull sets aria-checked on both, and the bar's
  // opening shows the state (setTimelineFull(TL.full)); no checkbox is left
  ok("D22 / M3: the Full horizon switch restores 1..MONTH_COUNT, and it is the 'Plan months / Full horizon' pair in the bar",
     /function tlLoopBounds\(\)\{[\s\S]{0,200}if\(TL\.full \|\| !span\) return \[1, CONFIG\.MONTH_COUNT \|\| 60\];/.test(code)
     && /<div class="tl-seg" role="radiogroup" aria-label="Months Play loops over">/.test(html)
     && /<button type="button" id="tl-seg-plan" role="radio" aria-checked="true" onclick="setTimelineFull\(false\)"[^>]*>Plan months<\/button>/.test(html)
     && /<button type="button" id="tl-seg-full" role="radio" aria-checked="false" onclick="setTimelineFull\(true\)"[^>]*>Full horizon<\/button>/.test(html)
     && /function setTimelineFull\(on\)\{\s*TL\.full = !!on;/.test(code)
     && /if\(sp\) sp\.setAttribute\('aria-checked', String\(!TL\.full\)\);\s*if\(sf\) sf\.setAttribute\('aria-checked', String\(TL\.full\)\);/.test(code)
     && /setTimelineFull\(TL\.full\); setPauseOnClash\(TL\.pauseOnClash\);/.test(code)
     && !html.includes('id="tl-full"') && !code.includes("getElementById('tl-full')"));
  ok("D22: playback stops once per loop on the first red month it TICKS into, panel open; the wrap re-arms it",
     // NARROWED 12 Oct 2026 evening (M3 bar): only while the "Pause on clash" switch is on (absent = on)
     /if \(TL\.playing && TL\.pauseOnClash !== false && TL\.ticked === month && !TL\.clashPaused && live\.some\(i => i\.lvl === 'clash'\)\) \{\s*TL\.clashPaused = true; WARN\.open = true;\s*stopTimeline\(monthLabel\(month\) \+ ' · playback paused: '/.test(code)
     && /if\(wrap && lo !== hi\) TL\.clashPaused = false;/.test(code) && /TL\.ticked = TL\.month;\s*setTimelineMonth\(TL\.month\);/.test(code)
     // resuming on a red month counts as this loop's pause; the month Play was pressed on can never stop it
     && /if\(WARN\.countsMonth === TL\.month && WARN\.counts\.clash > 0\) TL\.clashPaused = true;\s*TL\.ticked = null;/.test(code)
     && /WARN\.countsMonth = month;/.test(code));
  ok("D22: the auto-open-once rule and the pill are untouched by the pause",
     /live\.some\(i => i\.lvl === 'clash'\) && !WARN\.autoOpened/.test(code) && /function renderConditionsPill\(live\)/.test(code));
  // NARROWED 12 Oct 2026 evening (M3 bar): the heading is the month in full; "nothing approved" and the routes and trips
  // moved to the line under it (TL.figsFallback, until the figures bar's own numbers land: syncTlFigs)
  ok("D22: an empty month reads 'nothing approved this month', never '0 routes · 0 trips'",
     /if\(lbl\) lbl\.textContent = monthLong\(m\);/.test(code)
     && /TL\.figsFallback = count===0 \? 'nothing approved this month' : count\+\(count===1\?' route · ':' routes · '\)\+Math\.round\(sum\)\+' '\+unitWord\(unit\)\+' this month';/.test(code)
     && !/' · '\+count\+' routes · '\+Math\.round\(sum\)\+' '\+unitWord\(unit\);\s*\}/.test(code.replace(/count===0 \?[^\n]*/, "")));
  // (3) A8 — the loaded leg only
  ok("⭐ A8: the timeline label counts the LOADED leg only (one load = one two-way movement, never doubled)",
     /if\(f\.properties\.type==='Inbound Highway'\)\{ count\+\+; sum\+=vol; \}/.test(code)
     && !/f_time=monthLabel\(m\); count\+\+; sum\+=vol;/.test(code));
  ok("⭐ A8: 'Showing N route(s)' counts the loaded leg only",
     /if \(f\.properties\.type === 'Inbound Highway'\) matchCount\+\+;/.test(code)
     && (code.match(/matchCount\+\+/g) || []).length === 1
     && /status\.innerHTML = `Showing \$\{matchCount\} route\(s\) with approved forecasts\.`;/.test(code));
  // (4) the changed-guard on the per-month setData; markRouteEnds' own guard untouched
  ok("⭐ renderMonthFrame re-sends the source only when a feature's is_forecast / f_avg / f_month_total changed",
     /const wasForecast=f\.properties\.is_forecast, wasAvg=f\.properties\.f_avg, wasTotal=f\.properties\.f_month_total;/.test(code)
     && /if\(f\.properties\.is_forecast!==wasForecast \|\| f\.properties\.f_avg!==wasAvg \|\| f\.properties\.f_month_total!==wasTotal\) changed=true;/.test(code)
     && /if\(changed\) src\.setData\(data\);\s*ensureForecastLayers\(\); ensureFlowLayer\(\);/.test(code)
     && !/src\.setData\(data\); ensureForecastLayers\(\);/.test(code));
  ok("...and markRouteEnds' second setData keeps its own guard, exactly once",
     (code.match(/if \(changed\) src\.setData\(a1_data\);/g) || []).length === 1);
  // (5) prefers-reduced-motion
  ok("reduced motion: one helper reads the media query, in a try/catch",
     /function reducedMotion\(\)\{\s*try \{ return !!\(window\.matchMedia && window\.matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches\); \} catch\(e\)\{ return false; \}/.test(code));
  // NARROWED 16 Oct 2026 (D115): the hauls' dashes STAND STILL under reduced motion (setFlowDash(null): round caps, the
  // bands' spacing) rather than going solid — still no march; the rail's overlay stays DASH_SOLID
ok("reduced motion: no motion while playing when it matches — the arrowheads stand still (NARROWED 28 Oct 2026 (task 0a): no rail step; NARROWED 24 Nov 2026 (card 3); NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))",
     /function startFlowAnimation\(\)\{\s*if\(reducedMotion\(\)\)\{ setFlowMarks\(_flowClock\); return; \}\s*if\(_flowRAF==null\) _flowRAF=requestAnimationFrame\(animateFlow\);/.test(code));
  ok("reduced motion: Show on map jumps instead of flying when it matches",
     /if \(reducedMotion\(\)\) map\.jumpTo\(cam\); else map\.flyTo\(\{ \.\.\.cam, duration: 700 \}\);/.test(code)
     && !/map\.flyTo\(\{ center: f\.geometry\.coordinates/.test(code));
  // (6) KPI prefetch
  // NARROWED 21 Oct 2026 (live OOM kills, notes live-502-1021.md): the prefetch is ONE read for every month
  // (kpiFetchAll -> /public/month-kpis/months), no longer the span one month at a time; still kicked off when the matrix
  // lands, never awaited, and only when there is a span with volume
  ok("KPI prefetch: kicked off when the matrix lands, never awaited, ONE read for every month, only with a span with volume",
     /TL\.matrix = \{ byRoute:byR[^\n]*\};\s*prefetchSpanKpis\(\);\s*return TL\.matrix;/.test(code)
     && /function prefetchSpanKpis\(\)\{\s*setTimeout\(\(\)=>\{\s*if\(!tlPrefetchOrder\(\)\.length\) return;\s*kpiFetchAll\(\)\.catch\(\(\)=>\{\}\);/.test(code)
     && /function tlPrefetchOrder\(\)\{\s*const span = TL\.matrix && TL\.matrix\.span;\s*if\(!span\) return \[\];/.test(code)
     && !/Promise\.all\([^)]*kpiFetchMonth/.test(code.slice(code.indexOf("function prefetchSpanKpis"), code.indexOf("function renderMonthFrame"))));
  // 21 Oct 2026: the 60-read sweep is gone — no loop over the months calls kpiFetchMonth in the prefetch, and the bulk
  // read is the one the page asks for
  { const pf = code.slice(code.indexOf("function prefetchSpanKpis"), code.indexOf("function renderMonthFrame"));
    ok("⭐ 21 Oct: the prefetch no longer reads the months one by one (no kpiFetchMonth, no for loop over tlPrefetchOrder)",
       pf.length > 0 && !/kpiFetchMonth/.test(pf) && !/for\s*\(\s*const m of tlPrefetchOrder/.test(pf));
    ok("⭐ 21 Oct: the page asks for every month's figures in one read, /public/month-kpis/months, with the map's unit",
       /fetch\(`\$\{CONFIG\.API_BASE\}\/public\/month-kpis\/months\?unit=\$\{unit\}`\)/.test(code)
       && (code.match(/\/public\/month-kpis\/months/g) || []).length === 1);
    ok("21 Oct: the month read stays as the fallback (kpiFetchMonth still reads /public/month-kpis?month=)",
       /KPI\.pending\[m\] = fetch\(`\$\{CONFIG\.API_BASE\}\/public\/month-kpis\?month=\$\{m\}&unit=\$\{unit\}`\)/.test(code)); }
  // ...and run: one read fills every month, a month asked meanwhile waits for it, a failed bulk read falls back
  { const a = src.indexOf("    function kpiFetchAll() {"), b = src.indexOf("    function routePropsById() {");
    ok("21 Oct sandbox: kpiFetchAll and kpiFetchMonth are found", a > 0 && b > a);
    if (a > 0 && b > a) {
      const mk = (fetchImpl) => { const KPI = { cache: {}, pending: {} };
        const api = new Function("KPI", "CONFIG", "fetch", "console", src.slice(a, b) + "\nreturn { kpiFetchAll, kpiFetchMonth };")(
          KPI, { FORECAST_UNIT: "vehicles", API_BASE: "/api" }, fetchImpl, { warn() {} });
        return { KPI, api }; };
      ASYNC_PINS.push((async () => {
        const urls = []; let release;
        const gateP = new Promise(r => { release = r; });
        const months = {}; for (let m = 1; m <= 60; m++) months[String(m)] = { month: m, lines: [] };
        const { KPI, api } = mk(url => { urls.push(url);
          if (/months\?unit=vehicles$/.test(url)) return gateP.then(() => ({ ok: true, json: () => Promise.resolve({ unit: "vehicles", months }) }));
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ month: Number(/month=(\d+)/.exec(url)[1]), lines: ["own read"] }) }); });
        const all = api.kpiFetchAll(); const again = api.kpiFetchAll();
        const m33 = api.kpiFetchMonth(33);           // asked while the one read is on its way
        release(); await all; await again; const got33 = await m33;
        ok("⭐ 21 Oct: one fetch fills all 60 months; a second call and a month asked meanwhile ride on it (no month read)",
           urls.length === 1 && urls[0] === "/api/public/month-kpis/months?unit=vehicles" && Object.keys(KPI.cache).length === 60
           && got33.month === 33 && got33.lines.length === 0 && KPI.allDone === true, JSON.stringify(urls));
        await api.kpiFetchAll(); await api.kpiFetchMonth(60);
        ok("21 Oct: once filled, the cache answers with no fetch at all", urls.length === 1);
      })());
      ASYNC_PINS.push((async () => {
        const urls = [];
        const { KPI, api } = mk(url => { urls.push(url);
          if (/\/months\?/.test(url)) return Promise.resolve({ ok: false, status: 503 });
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ month: Number(/month=(\d+)/.exec(url)[1]), lines: [] }) }); });
        const m7 = api.kpiFetchMonth(7); let failed = false;
        try { await api.kpiFetchAll(); } catch (e) { failed = true; }
        const got7 = await m7; const got9 = await api.kpiFetchMonth(9);
        let again = false; try { await api.kpiFetchAll(); } catch (e) { again = true; }
        ok("⭐ 21 Oct: a failed one read falls back to the month read for the months shown, and is not retried on every month",
           failed && again && KPI.allFailed === true && got7.month === 7 && got9.month === 9
           && urls.filter(u => /\/months\?/.test(u)).length === 1 && urls.filter(u => /month=\d+/.test(u)).length === 2, JSON.stringify(urls));
      })());
    }
  }
  // (7) keyboard and ARIA
  // 12 Oct fix pass — NARROWED: on the map canvas the arrows are Mapbox's pan keys; they step the month on the bar only
  ok("keyboard: Space toggles Play on the bar or the map; the arrows step a month on the bar only; never inside an input or select",
     /document\.addEventListener\('keydown', function\(e\)\{\s*if\(!TL\.on \|\| e\.altKey \|\| e\.ctrlKey \|\| e\.metaKey\) return;/.test(code)
     && /if\(tag === 'INPUT' \|\| tag === 'SELECT' \|\| tag === 'TEXTAREA'\) return;/.test(code)
     && /if\(!inBar && !inMap\) return;/.test(code)
     && /if\(e\.key === ' ' \|\| e\.key === 'Spacebar'\)\{ if\(tag === 'BUTTON' && inBar\) return; e\.preventDefault\(\); toggleTimeline\(\); \}/.test(code)
     && /else if\(e\.key === 'ArrowLeft' && inBar\)\{ e\.preventDefault\(\); stepTimeline\(-1\); \}/.test(code)
     && /else if\(e\.key === 'ArrowRight' && inBar\)\{ e\.preventDefault\(\); stepTimeline\(1\); \}/.test(code)
     && !/else if\(e\.key === 'Arrow(Left|Right)'\)\{/.test(code));
  ok("ARIA: the bar is a focusable named group; Play carries aria-pressed; the slider is named Month and speaks the month",
     // NARROWED 12 Oct 2026 (night): the bar ships minimal (class="tl-compact")
     /<div id="timeline-bar" class="tl-compact" role="group" aria-label="Forecast timeline" tabindex="0">/.test(html)
     && /<button type="button" class="tl-btn" id="tl-play" onclick="toggleTimeline\(\)" title="Play \/ pause" aria-label="Play" aria-pressed="false">/.test(html)   // 12 Oct fix pass: was "Play or pause"
     && /<input type="range" id="tl-range" min="1" max="60" value="1" oninput="onTimelineScrub\(this\.value\)" aria-label="Month" aria-valuetext="Jan 2026">/.test(html)
     && /b\.setAttribute\('aria-pressed', 'true'\)/.test(code) && /b\.setAttribute\('aria-pressed', 'false'\)/.test(code)
     && /r\.setAttribute\('aria-valuetext', monthLabel\(m\)\)/.test(code));
  ok("ARIA: a polite live region announces the month when playback stops (and the reason when it is a clash)",
     /<div id="tl-live" class="sr-only" aria-live="polite" aria-atomic="true"><\/div>/.test(html)
     && /\.sr-only\{ position:absolute; width:1px; height:1px;/.test(html)
     && /function announceTimeline\(text\)\{\s*const el=document\.getElementById\('tl-live'\); if\(el\) el\.textContent = text;/.test(code)
     && /const was = TL\.playing;[\s\S]{0,400}if\(was\) announceTimeline\(typeof reason === 'string' \? reason : 'Paused at ' \+ monthLabel\(TL\.month\)\);/.test(code)
     && /stopTimeline\(monthLabel\(month\) \+ ' · playback paused: '/.test(code)
     && !/announceTimeline\(monthLabel\(month\) \+ ' · playback paused: '/.test(code));   // 12 Oct fix pass: one write, not two
  {
    // 12 Oct 2026 (fix pass; both reviewers) — NARROWED: it read the bar's markup plus a string typed into the test, so
    // it passed on the old file. It now reads the STRING LITERALS of every block the review touched, and the legend
    // markup, and must find the new strings in them.
    const lits = t => (t.match(/'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|"(?:[^"\\\n]|\\.)*"/g) || []).join(" ");
    const cut = (t, a, b) => { const i = t.indexOf(a), j = t.indexOf(b, i + 1); return i >= 0 && j > i ? t.slice(i, j) : ""; };
    const readable = [
      lits(cut(code, "function tlLoopBounds", "const WARN")), lits(cut(code, "const WARN", "(function initAnalysis")),
      lits(cut(code, "function calculateKPIs", "function applyFilters")), lits(cut(code, "const kindLabels", "</script>")),
      cut(html, '<div id="timeline-bar"', '<div id="tl-live"'), cut(html, '<div id="zone-kinds"', "<h3>Haul routes</h3>"),   /* NARROWED 28 Oct 2026 (task 0a): the rail row that ended it is gone */
    ].join(" ");
    const must = ["nothing approved", "loading figures", "Paused at ", "playback paused: ", "Over a planning flag",
                  // NARROWED 27 Oct 2026 (stockpile forecast): "nothing recorded since" is gone; a future month says "forecast at the end of"
                  // REVERSED 9 Nov 2026 (2.1-11b Q4): a cap is in lorry visits
                  "lorry visits a day against a planning flag of", "routes over planning flags", "forecast at the end of",
                  "Full horizon", "Advisory", "Weight / height limit"];
    const missing = must.filter(w => !readable.includes(w));
    ok("wording: nothing a person reads in the new strings says truck, real-time, live tracking, AI, optimise, predict or secure",
       readable.length > 2000 && missing.length === 0
       && !/truck|real-time|live tracking|telematics|optimi[sz]e|predict|\bsecure\b/i.test(readable) && !/\bAI\b/.test(readable),
       "missing: " + JSON.stringify(missing) + " length " + readable.length);
  }

  // ---- run the timeline block against a fake DOM ------------------------------------------------------------
  const tStart = src.indexOf("const TL_UNIT_WORD = { vehicles: 'trips'");
  const tEnd = src.indexOf("// ===== 2026-09-02 (§8)");
  ok("the timeline block is one contiguous slice (TL_UNIT_WORD … the keydown listener)", tStart > 0 && tEnd > tStart);
  if (tStart > 0 && tEnd > tStart) {
    const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const CONFIG = { MONTH_COUNT: 60, START_YEAR: 2026, FORECAST_UNIT: 'vehicles', API_BASE: '' };
    const monthLabel = i => names[(i - 1) % 12] + ' ' + (CONFIG.START_YEAR + Math.floor((i - 1) / 12));
    const mkEl = (tag) => ({ tagName: tag, attrs: {}, style: {}, textContent: "", value: "", checked: false, children: [],
      setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
      contains(x) { return x === this || this.children.includes(x); } });
    const byId = {};
    for (const [id, tag] of [["timeline-bar", "DIV"], ["tl-play", "BUTTON"], ["tl-range", "INPUT"], ["tl-label", "SPAN"], ["tl-speed", "SELECT"],
                             ["tl-seg-plan", "BUTTON"], ["tl-seg-full", "BUTTON"], ["tl-live", "DIV"], ["map", "DIV"], ["toggle-forecast", "INPUT"]]) { byId[id] = mkEl(tag); byId[id].id = id; }
    for (const id of ["tl-play", "tl-range", "tl-speed", "tl-seg-plan", "tl-seg-full"]) byId["timeline-bar"].children.push(byId[id]);
    const canvas = mkEl("CANVAS"); byId["map"].children.push(canvas);
    const listeners = {};
    const document = { getElementById: id => byId[id] || null, addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); } };
    const calls = { setInterval: 0, clearInterval: 0, setData: 0, months: [], warnings: [] };
    const features = [];
    for (const [rid, type] of [["R1", "Inbound Highway"], ["R1", "Outbound Highway"], ["R2", "Inbound Highway"], ["R2", "Outbound Highway"], ["R3", "Inbound Highway"], ["R3", "Outbound Highway"]])
      features.push({ geometry: { type: "LineString" }, properties: { route_id: rid, type } });
    features.push({ geometry: { type: "Point" }, properties: { type: "Node", id: "N1" } });
    const map = { getSource: () => ({ _data: { features }, setData() { calls.setData++; } }) };
    const WARN = { counts: { clash: 0, warn: 0, caution: 0 }, countsMonth: null, open: false };
    const KPI = { cache: {} };
    const f = new Function("document", "window", "localStorage", "setInterval", "clearInterval", "setTimeout", "CONFIG", "map",
      "perWorkingDay", "monthLabel", "ensureForecastLayers", "ensureFlowLayer", "applyZoneMonth", "applyFilters", "renderTimelineWarnings",
      "startFlowAnimation", "stopFlowAnimation", "WARN", "KPI", "kpiFetchMonth", "fetch", "FORECAST_WORKING_DAYS",
      "perWorkingDayExact",   // 16 Oct 2026 (D115): the frame stamps the unrounded rate (f_day) for the flow too
      src.slice(tStart, tEnd) + "\nreturn { TL, tickTimeline, tlLoopBounds, setTimelineFull, tlStartMonth, monthHasVolume, renderMonthFrame, startTimeline, stopTimeline, setTimelineMonth, toggleTimeline, stepTimeline, tlPrefetchOrder, ensureTimelineMatrix };");
    // 12 Oct fix pass: the fetch is a delegate (it still throws unless a pin installs one) so the matrix dedupe can be run
    let fakeFetch = () => { throw new Error("fetch must not be called"); };
    let api = null, err = "";
    try {
      api = f(document, { matchMedia: null }, { getItem: () => null, setItem() {} }, () => { calls.setInterval++; return 7; }, () => { calls.clearInterval++; }, () => {},
              CONFIG, map, v => Math.round(v / 22), monthLabel, () => {}, () => {}, () => {}, () => {}, m => { calls.warnings.push(m); },
              () => {}, () => {}, WARN, KPI, () => Promise.resolve({}), (...a) => fakeFetch(...a), 22, v => v / 22);
    } catch (e) { err = e.message; }
    ok("⭐ the timeline block runs against a fake DOM", !!api, err);
    if (api) {
      const TL = api.TL;
      const cur = (new Date().getFullYear() - 2026) * 12 + new Date().getMonth() + 1;
      const matrix = (months) => {
        const monthly = {}; months.forEach(([m, v]) => { monthly[String(m)] = v; });
        return { byRoute: { r1: { monthly }, r2: { monthly: { "10": 30 } } }, unit: "vehicles", working_days: 22,
                 volMonths: new Set(months.map(x => x[0]).concat([10])), span: [Math.min(...months.map(x => x[0]), 10), Math.max(...months.map(x => x[0]), 10)] };
      };
      ok("TL starts on the full-horizon switch OFF, unpaused, month 1", TL.full === false && TL.clashPaused === false && TL.month === 1 && TL.ticked === null);
      TL.matrix = matrix([[9, 100], [10, 200], [12, 50]]);
      ok("the loop bounds are the span with volume [9, 12]; Full horizon makes them [1, 60]; off again restores the span",
         JSON.stringify(api.tlLoopBounds()) === "[9,12]"
         // NARROWED 12 Oct 2026 evening (M3 bar): the pair says which is on (was the checkbox's `checked`)
         && (api.setTimelineFull(true), JSON.stringify(api.tlLoopBounds()) === "[1,60]"
             && byId["tl-seg-full"].attrs["aria-checked"] === "true" && byId["tl-seg-plan"].attrs["aria-checked"] === "false")
         && (api.setTimelineFull(false), JSON.stringify(api.tlLoopBounds()) === "[9,12]"
             && byId["tl-seg-full"].attrs["aria-checked"] === "false" && byId["tl-seg-plan"].attrs["aria-checked"] === "true"));
      // 12 Oct 2026 evening (M3 bar): wall mode's hold - a tick inside TL.holdUntil leaves the month where it is
      { const keepM = TL.month; TL.month = 10; TL.holdUntil = Date.now() + 60000; api.tickTimeline(); const held = TL.month;
        TL.holdUntil = 0; api.tickTimeline(); const moved = TL.month; TL.month = keepM;
        ok("⭐ M3 wall mode: a tick inside the hold leaves the month (10 stays 10); after it the loop moves on (10 to 11)", held === 10 && moved === 11, held + " " + moved); }
      // ...and moving the month by hand starts a new loop: the once-per-loop pause is re-armed (seen live: Play from September
      // ran through a red October because the last loop's pause was still spent)
      { TL.clashPaused = true; api.stepTimeline(1); const a = TL.clashPaused === false; api.stopTimeline();
        ok("⭐ M3: a step by hand re-arms the once-per-loop clash pause (it stayed spent from the last loop)", a); }
      // 12 Oct fix pass — NARROWED: it returned true without calling tlStartMonth() whenever today's month carried volume
      // (October 2026 does, in this fixture); the matrix here has no volume in today's month, whatever today is
      { const keep = TL.matrix; TL.matrix = { byRoute: {}, volMonths: new Set([cur + 3, cur + 5]), span: [cur + 3, cur + 5] };
        ok("the start month is the first month with volume when today's month has none", api.tlStartMonth() === cur + 3);
        TL.matrix = keep; }
      { const m2 = matrix([[cur, 5], [9, 100], [12, 50]]); const keep = TL.matrix; TL.matrix = m2;
        ok("...and today's calendar month when it carries volume", api.tlStartMonth() === cur && api.monthHasVolume(cur));
        TL.matrix = keep; }
      // the loop: 10 -> 11 (empty month inside the span keeps its dwell) -> 12 -> wraps to 9 and re-arms the pause
      TL.month = 10; TL.clashPaused = true; calls.warnings.length = 0;
      api.tickTimeline(); const a = TL.month; api.tickTimeline(); const b = TL.month; api.tickTimeline(); const c = TL.month;
      ok("⭐ ticks run 10 → 11 → 12 → 9: within the span, the empty November is shown, the wrap re-arms the clash pause and marks the month as ticked",
         a === 11 && b === 12 && c === 9 && TL.clashPaused === false && TL.ticked === 9 && calls.warnings.join(",") === "11,12,9");
      TL.month = 3; api.tickTimeline();
      ok("a month outside the span (scrubbed there) goes back to the first month with volume", TL.month === 9);
      TL.month = 59; api.setTimelineFull(true); api.tickTimeline(); const d = TL.month; api.tickTimeline(); const e2 = TL.month; api.setTimelineFull(false);
      ok("with Full horizon on the loop is 1..60 again", d === 60 && e2 === 1);
      // 12 Oct fix pass (F2, seen in Chrome as 10, 11, 12, 10 …): the loop from the month Play was pressed on wraps to the
      // span's FIRST month. A guard — tickTimeline already did this; the Chrome sequence came from figures and conditions
      // landing a tick late (F1), not from the wrap.
      TL.month = 10; api.tickTimeline(); const f1 = TL.month; api.tickTimeline(); const f2 = TL.month; api.tickTimeline(); const f3 = TL.month; api.tickTimeline(); const f4 = TL.month;
      ok("F2: from the start month (Oct) the loop runs 11, 12, then the span's first month (Sep), then Oct", [f1, f2, f3, f4].join(",") === "11,12,9,10");
      // one-month span: every tick is a wrap; it must not re-arm the pause on every tick
      { const keep = TL.matrix; TL.matrix = { byRoute: {}, volMonths: new Set([10]), span: [10, 10] };
        TL.month = 10; TL.clashPaused = true; api.tickTimeline(); const once = TL.month; api.tickTimeline();
        ok("⭐ a one-month span keeps its pause spent across ticks (it used to stop 750 ms after every press of Play)",
           once === 10 && TL.month === 10 && TL.clashPaused === true);
        TL.matrix = keep; TL.clashPaused = false; }
      // F3: the wrap ends the "month Play was pressed on"
      TL.month = 12; TL.startedOn = 10; api.tickTimeline();
      ok("F3: the wrap clears the month Play was pressed on", TL.month === 9 && TL.startedOn === null);
      // 12 Oct second fix pass: a one-month span "wraps" onto the same month every tick; that must not forget the
      // month Play was pressed on, or late conditions for it stop playback one tick in
      { const keep = TL.matrix; TL.matrix = { byRoute: {}, volMonths: new Set([10]), span: [10, 10] };
        TL.month = 10; TL.startedOn = 10; api.tickTimeline(); api.tickTimeline();
        ok("⭐ F3: a one-month span keeps the month Play was pressed on across its every-tick wraps", TL.month === 10 && TL.startedOn === 10);
        TL.matrix = keep; TL.startedOn = null; }
      // the prefetch order: the month on screen first, then the span in the order Play reaches it; the span only
      TL.month = 11;
      const po = typeof api.tlPrefetchOrder === "function" ? api.tlPrefetchOrder() : null;
      ok("⭐ F1: the KPI prefetch warms the month on screen first, then the rest of the span in play order (11, 12, 9, 10)",
         JSON.stringify(po) === "[11,12,9,10]");
      api.setTimelineFull(true);
      ok("...and with Full horizon on it still warms the span with volume only (it fired 60 GETs)", JSON.stringify(api.tlPrefetchOrder()) === "[11,12,9,10]");
      api.setTimelineFull(false);
      { const keep = TL.matrix; TL.matrix = { byRoute: {}, volMonths: new Set(), span: null };
        ok("...and nothing at all for a tenant with nothing approved (it fired 60 GETs)", JSON.stringify(api.tlPrefetchOrder()) === "[]");
        TL.matrix = keep; }
      // a double press fetches the matrix once
      { const keep = TL.matrix; let n = 0; TL.matrix = null;
        fakeFetch = () => { n++; return new Promise(() => {}); };
        api.ensureTimelineMatrix(); api.ensureTimelineMatrix();
        ok("⭐ a double press on Play fetches the forecast matrix once (the second waits on the first)", n === 1 && !!TL.matrixPending);
        fakeFetch = () => { throw new Error("fetch must not be called"); }; TL.matrixPending = null; TL.matrix = keep; }
      // renderMonthFrame: loaded leg only, the empty label, and the setData guard
      calls.setData = 0; TL.full = false;
      api.renderMonthFrame(10);
      // NARROWED 12 Oct 2026 evening (M3 bar): the heading is "October 2026"; the routes and trips are the line under it
      ok("⭐ A8: Oct 2026 labels 2 routes · 230 trips — the two return legs are not counted — and the source is sent once",
         byId["tl-label"].textContent === "October 2026" && TL.figsFallback === "2 routes · 230 trips this month" && calls.setData === 1
         && features.filter(x => x.properties.is_forecast).length === 4);
      api.renderMonthFrame(10);
      ok("⭐ the same month again does not re-send the source", calls.setData === 1);
      api.renderMonthFrame(11);
      ok("⭐ an empty month reads 'November 2026' / 'nothing approved this month' and sends the source once (the lines flipped off)",
         byId["tl-label"].textContent === "November 2026" && TL.figsFallback === "nothing approved this month" && calls.setData === 2);
      api.renderMonthFrame(1);
      ok("⭐ a second empty month in a row does NOT re-send the source", calls.setData === 2 && byId["tl-label"].textContent === "January 2026" && TL.figsFallback === "nothing approved this month");
      api.renderMonthFrame(12);
      // 12 Oct fix pass — REVERSED: it asserted "1 routes"
      ok("...and a month with volume after it does (R1 only: 1 route · 50 trips)", calls.setData === 3 && byId["tl-label"].textContent === "December 2026" && TL.figsFallback === "1 route · 50 trips this month");
      // play / stop: aria-pressed, the announcer, the resume-on-a-red-month rule, the slider's valuetext
      TL.on = true; TL.month = 10; api.setTimelineMonth(10);
      ok("the slider speaks the month", byId["tl-range"].attrs["aria-valuetext"] === "Oct 2026" && byId["tl-range"].value === 10);
      WARN.countsMonth = 10; WARN.counts.clash = 1; calls.setInterval = 0;
      api.startTimeline();
      ok("⭐ Play on a red month: aria-pressed true, one interval, the clash pause already spent for this loop, nothing ticked yet",
         TL.playing === true && byId["tl-play"].attrs["aria-pressed"] === "true" && calls.setInterval === 1 && TL.clashPaused === true && TL.ticked === null);
      ok("F3: Play remembers the month it was pressed on", TL.startedOn === 10);
      api.startTimeline();
      ok("a second Play while playing starts no second interval", calls.setInterval === 1);
      byId["tl-live"].textContent = "";
      api.stopTimeline();
      // 12 Oct fix pass — NARROWED: the announcement says what happened, not a bare month
      ok("⭐ stopping announces the month and drops aria-pressed", TL.playing === false && byId["tl-play"].attrs["aria-pressed"] === "false" && byId["tl-live"].textContent === "Paused at Oct 2026");
      byId["tl-live"].textContent = ""; api.stopTimeline();
      ok("stopping an already-stopped timeline announces nothing (scrubbing does not chatter)", byId["tl-live"].textContent === "");
      WARN.counts.clash = 0; TL.clashPaused = false; api.startTimeline();
      ok("Play on a month with no red condition leaves the pause armed", TL.clashPaused === false && TL.playing === true);
      api.stopTimeline();
      // keyboard
      const kd = (listeners.keydown || [])[0];
      ok("one keydown listener is registered on the document", (listeners.keydown || []).length === 1);
      if (kd) {
        const ev = (key, target, mods) => { const e = Object.assign({ key, target, altKey: false, ctrlKey: false, metaKey: false, prevented: false, preventDefault() { this.prevented = true; } }, mods || {}); kd(e); return e; };
        TL.on = true; TL.month = 10; TL.playing = false;
        const e1 = ev(" ", byId["timeline-bar"]);
        ok("⭐ Space on the bar starts playback and is swallowed", TL.playing === true && e1.prevented === true);
        const e2b = ev(" ", byId["timeline-bar"]);
        ok("...Space again pauses it", TL.playing === false && e2b.prevented === true);
        const e3 = ev(" ", byId["tl-play"]);
        ok("Space on the Play BUTTON is left to the button's own click (no double toggle)", TL.playing === false && e3.prevented === false);
        const e4 = ev("ArrowRight", canvas);
        // 12 Oct fix pass — REVERSED: on the map the arrows are Mapbox's pan keys; a press panned AND stepped the month
        ok("⭐ ArrowRight with the map focused is left to the map (it pans; the month does not step)", TL.month === 10 && e4.prevented === false);
        const e4b = ev("ArrowRight", byId["timeline-bar"]);
        ok("ArrowRight on the bar steps to the next month", TL.month === 11 && e4b.prevented === true);
        const e4c = ev(" ", canvas);
        ok("Space with the map focused still plays", TL.playing === true && e4c.prevented === true);
        ev(" ", canvas);
        const e5 = ev("ArrowLeft", byId["timeline-bar"]);
        ok("ArrowLeft on the bar steps back", TL.month === 10 && e5.prevented === true);
        const e6 = ev("ArrowRight", byId["tl-range"]);
        ok("the slider keeps its own arrow keys", TL.month === 10 && e6.prevented === false);
        const e7 = ev("ArrowRight", byId["tl-speed"]);
        ok("...and so does the speed select", TL.month === 10 && e7.prevented === false);
        const e8 = ev("ArrowRight", byId["timeline-bar"], { ctrlKey: true });
        ok("a modified key is ignored", TL.month === 10 && e8.prevented === false);
        TL.on = false; const e9 = ev(" ", byId["timeline-bar"]);
        ok("with the bar shut the keys do nothing", TL.playing === false && e9.prevented === false);
        const e10 = ev("ArrowRight", mkEl("DIV"));
        ok("a key elsewhere on the page is ignored", TL.month === 10 && e10.prevented === false);
      }
    }
  }
}

// ---- 12 Oct 2026 — public map review (notes/map-review-1011): conditions, closures, zones,
// the forecast overlay. Each pin would fail on main 1cea4e3.
{
  const warnBlock = code.slice(code.indexOf("const WARN"), code.indexOf("(function initAnalysis"));
  // 1. live A1 — the restriction condition is month-aware, deduped, highlighted, flown to
  // 12 Oct fix pass — RENAMED (the tests reviewer): the query string is what is asserted; this branch's server ignores it,
  // claude/public-map-backend's /api/routes/restrictions honours it
  ok("A1: the restriction check sends include_expired=1 (honoured by the Track B server, ignored before it); the client filters by month",
     code.includes("fetch(CONFIG.API_BASE + '/routes/restrictions?include_expired=1')"));
  ok("A1: a hit is in the month when its from/to window overlaps monthSpan (dnum; no dates = always)",
     /function hitInMonth\(h, month\)/.test(code) && /const \[lo, hi\] = monthSpan\(month\);/.test(code)
     && code.includes("return dnum(day(h.from), 0) <= hi && dnum(day(h.to), 99999999) >= lo;"));
  ok("A1: the panel only lists hits in force this month, one row per closure per route",
     code.includes("const inMonth = dedupeHits(hit.hits.filter(h => hitInMonth(h, month)));")
     && /function dedupeHits\(hits\)/.test(code) && code.includes("const k = h.event_number ? 'e|' + h.event_number : 'd|' + [h.kind, h.what, h.from, h.to].join('|');")
     && !code.includes("const worst = hit.hits[0];"));
  ok("A1: the matched NH closure is drawn on its own amber layer, keyed by event_number",
     /id:'restriction-hit', type:'line', source:'restrictions-source'/.test(code)
     && /function restrictionHitFilter\(evs\)/.test(code)
     && code.includes("['in', ['to-string', ['get','event_number']], ['literal', evs]]")
     && /id:'restriction-hit'[\s\S]{0,400}'line-color':'#D97706'/.test(code));
  ok("A1: ...shown whether or not the closures toggle is on (the toggle filter never touches it)",
     /id:'restriction-hit'[\s\S]{0,300}visibility:'visible'/.test(code)
     && !/\['restriction-hit', \[/.test(code)
     && code.includes("applyRestrictionFilter();\n        applyRestrictionHits();"));
  ok("A1: a row's Show on map flies to the closure's bounds (and selects its route), not the whole route",
     code.includes("if (kind === 'h') { showRestrictionHit(id); return; }")
     && /function showRestrictionHit\(id\) \{\s*const \{ ev, rid: own \} = splitHitRowId\(id\);/.test(code)   // 12 Oct fix pass: takes the row id (event|route)
     && /String\(x\.properties\.event_number\) === String\(ev\)/.test(code)
     && /map\.fitBounds\(\[\[b\[0\], b\[1\]\], \[b\[2\], b\[3\]\]\], \{ padding: 90, maxZoom: 14, duration: reducedMotion\(\) \? 0 : 700 \}\)/.test(code)
     // 12 Oct fix pass — NARROWED: the row's id is event|route, so each row selects its OWN route (six routes share one A46 closure)
     && code.includes("kind: worst.event_number ? 'h' : 'r', id: worst.event_number ? hitRowId(worst.event_number, p.route_id) : p.route_id")
     && !code.includes("WARN.hitRoute[String(h.event_number)] = p.route_id"));
  ok("A1: the highlight follows the live rows and is cleared with the timeline",
     // 12 Oct fix pass — NARROWED: an event maps to EVERY route it was found on; the highlight stays while any of their rows is live
     code.includes("setRestrictionHits(liveHitEvents(hitEvents, WARN.hitRoute, live));")
     && code.includes("return hitEvents.filter(ev => live.some(i => i.kind === 'h' && (hitRoute[ev] || []).includes(i.who)));")
     && !code.includes("WARN.hitRoute[ev] === i.who")
     && /renderConditionsPill\(\[\]\); setCondRing\(\[\]\); setRestrictionHits\(\[\]\); setCapBadges\(\[\]\);/.test(code));

  // 2. live A2 — a basemap switch brings the forecast overlay, the ring and the hit layer back
  const styleLoad = code.slice(code.indexOf("map.on('style.load', async () => {"), code.indexOf("let ALIGNMENT_POPUP_WIRED"));
  ok("A2: the style.load handler re-renders the open month and its conditions after the sources are back",
     styleLoad.includes("if (typeof TL !== 'undefined' && TL.on && TL.matrix) { renderMonthFrame(TL.month); renderTimelineWarnings(TL.month); }")
     && styleLoad.indexOf("renderMonthFrame(TL.month)") > styleLoad.indexOf("if (RESTR.data) ensureRestrictionLayers(); else loadRestrictions();"));
  ok("A2: the hit layer and the cap badge are re-added from their builders with the filter they had",
     code.includes("const evs = (typeof WARN !== 'undefined' && WARN.hitEvents) || [];")
     && code.includes("const ids = (typeof WARN !== 'undefined' && WARN.capRoutes) || [];")
     && /function ensureCapBadgeLayer\(\)/.test(code) && code.includes("raiseMarks();\n        ensureCapBadgeLayer();"));

  // 3. live A7 — the closures feed is asked for the tenant's bbox, clipped client-side as the fallback, not deferred
  ok("A7: /api/restrictions is asked with ?bbox=w,s,e,n from the network's bounds plus 20 km",
     code.includes("const RESTR_MARGIN_KM = 20;") && /async function restrictionBbox\(\)/.test(code)
     && code.includes("const q = bb ? '?bbox=' + bb.map(v => v.toFixed(4)).join(',') : '';")
     && code.includes("fetch(CONFIG.API_BASE + '/restrictions' + q)"));
  ok("A7: the same box is applied client-side when the server returns the national set",
     /function clipToBbox\(fc, bb\)/.test(code) && code.includes("RESTR.data = bb ? clipToBbox(fc, bb) : fc;")
     && code.includes("return g && g[0] <= bb[2] && g[2] >= bb[0] && g[1] <= bb[3] && g[3] >= bb[1];"));
  ok("A7: the network's bounds are settled once, on success AND failure, and waited on for at most 20 s",
     (code.match(/settleNetworkBounds\(/g) || []).length >= 3
     && code.includes("settleNetworkBounds(null);") && code.includes("fitToNetworkOnce(fc) {\n        settleNetworkBounds(fc);")
     && /Promise\.race\(\[NETWORK_BOUNDS, new Promise\(res => setTimeout\(\(\) => res\(NET_BBOX\), 20000\)\)\]\)/.test(code));
  ok("A7: the download is still NOT deferred to the first toggle (style.load loads it when there is no data)",
     styleLoad.includes("if (RESTR.data) ensureRestrictionLayers(); else loadRestrictions();")
     && code.includes("if(!RESTR.data){ loadRestrictions(); return; }"));

  // 4. D24 — zones per kind
  ok("D24: the five kinds are a list, unknown kinds fold into 'other', haul roads stay excluded from the overlay",
     code.includes("const ZONE_KINDS = ['closure', 'works', 'weight_limit', 'haul_road', 'other'];")
     && code.includes("kind: ZONE_KINDS.includes(z.kind) ? z.kind : 'other'")
     && code.includes("const kindsOn = ZONE_KINDS.filter(k => k !== 'haul_road' && zoneKindVisible(k));")
     && code.includes("['in', ['get', 'kind'], ['literal', kindsOn]]"));
  ok("D24: closure = amber 25% fill with a solid 2 px amber edge; works = lighter amber, dashed edge",
     code.includes("const ZONE_FILL_OPACITY = ['match', ['get', 'kind'], 'closure', 0.25, 'works', 0.18, 'weight_limit', 0.06, 0.15];")
     && code.includes("'line-width': ['match', ['get', 'kind'], 'closure', 2, 1.5]")
     && /id: 'zone-outline-works', type: 'line', source: 'zones-source'[\s\S]{0,200}'line-color': ZONE_AMBER, 'line-width': 2, 'line-dasharray': \[2, 1\.5\]/.test(code)
     && code.includes("['zone-outline-works', ['==', ['get', 'kind'], 'works']]"));
  ok("D24: a weight/height limit is a boxed label carrying the limit text read from the name or note",
     /function zoneLimitText\(z\)/.test(code) && code.includes("limit_text: zoneLimitText(z)")
     && /id: 'zone-limit', type: 'symbol', source: 'zones-source'[\s\S]{0,300}'icon-image': 'zone-limit-badge', 'icon-text-fit': 'both'/.test(code)
     // 12 Oct fix pass — NARROWED: no limit text, no box (the name used to fill it and print again under it); m³ is not a height
     && code.includes("['zone-limit', ['all', ['==', ['get', 'kind'], 'weight_limit'], ['!=', ['get', 'limit_text'], '']]]")
     && !code.includes("return z.name || '';") && code.includes("(t|tonnes?|m)(?![\\w\\u00b2\\u00b3])")
     && code.includes("if (!map.hasImage('zone-limit-badge')) map.addImage('zone-limit-badge', zoneBadgeImage()"));
  ok("D24: advisory is grey, and the red that meant 'avoided by routing' is gone from the zone rows and the note",
     code.includes("ZONE_GREY = '#64748B'") && !/id="layer-zones"[^\n]*#DC2626/.test(html)
     && !html.includes("red = avoided by routing"));
  ok("D24: the legend is month-aware — a kind's row dims when none of it is in force in the month on screen",
     code.includes("row.classList.toggle('dim', !inForce[k]);")
     && /\.zone-kind\.dim label, \.zone-kind\.dim \.color-dot \{ opacity:\.4; \}/.test(html)
     && code.includes("if (!span || (p.start_n <= span[1] && p.end_n >= span[0])) inForce[p.kind] = (inForce[p.kind] || 0) + 1;")
     // 12 Oct fix pass: the haul-road row drives a layer drawn from the network with no month filter, so it never dims
     && code.includes("if (k === 'haul_road') { row.classList.remove('dim'); row.title = 'drawn from the network; not filtered by month'; return; }"));
  ok("D24: the Haul road row is the Temporary haul switch, kept in step both ways (never a second layer)",
     code.includes("if (kind === 'haul_road') {\n            const t = document.getElementById('layer-temp');")
     && code.includes("const z = document.getElementById('layer-zone-haul_road');"));
  ok("D24: the group master still hides every zone layer, including the new ones",
     code.includes("const ZONE_LAYERS = ['zone-fill', 'zone-outline', 'zone-outline-works', 'zone-label', 'zone-limit'];")
     && code.includes("ZONE_LAYERS.forEach(l => toggleLayer(l, visible));"));

  // 5. D21 / D33 — the planning-flag condition
  // 12 Oct fix pass — NARROWED: the sentence names its unit and is built by capSentence()
  // REVERSED 9 Nov 2026 (2.1-11b Q4): a cap is typed in lorry visits a day, whatever the organisation's count
  const capWhat = (code.match(/return `\$\{rid\}: \$\{shown\} lorry visits a day against a planning flag of \$\{cap\}`;/) || [""])[0];
  ok("D21: a fourth source compares the month's loaded-leg movements a day with max_vehicles_per_day",
     code.includes("const cap = Number(p.max_vehicles_per_day);")
     && code.includes("loadsByRoute[l.route_id] = (loadsByRoute[l.route_id] || 0) + (Number(l.vehicle_loads) || 0);")
     && code.includes("const perDay = loadsByRoute[p.route_id] / wdm;") && code.includes("if (perDay <= cap) return;"));
  ok("D21: working days come from the API (kp.working_days), never a literal 22, and the loaded leg only (linesOnScreen)",
     code.includes("const wdm = (kp && kp.working_days > 0) ? kp.working_days : FORECAST_WORKING_DAYS;")
     && !/\/\s*22\b/.test(warnBlock)
     && /f\.properties\.type === 'Inbound Highway'\)\) return;/.test(code));
  ok("D33: the row is warn level, says 'planning flag', and never 'limit'",
     code.includes("noun: 'Over a planning flag'") && code.includes("what: capSentence(p.route_id, perDay, cap)") && capWhat.length > 0 && !/limit/i.test(capWhat)
     && /key: `c\|\$\{p\.route_id\}\|\$\{month\}`, lvl: 'warn', src: 'cap'/.test(code));
  ok("D33: the pill counts it under its own noun, not as a route limit",
     code.includes("const k = i.src === 'cap' ? 'cap' : i.lvl;")
     // 12 Oct fix pass — NARROWED: a correct plural ("2 over a planning flag" read as a count of flags)
     && code.includes("c.cap === 1 ? '1 route over a planning flag' : c.cap + ' routes over planning flags'")
     && !code.includes(".replace(/flags/, 'flag')"));
  ok("D33: a small badge sits on the route label of every route over its flag — loaded leg, amber, cleared on close",
     /id:'forecast-cap-badge',type:'symbol',source:'routes-source'/.test(code)
     && code.includes("['concat', 'over planning flag ', ['to-string', ['get', 'max_vehicles_per_day']]]")
     && code.includes("return ['all', ['==', ['get', 'type'], 'Inbound Highway'], ['in', ['get', 'route_id'], ['literal', ids]]];")
     && (code.match(/'forecast-casing','forecast-flow-light','forecast-cap-badge','forecast-casing-hair','road-load-casing-hair'\]\.forEach\(l\s?=>\s?\{ if\(map\.getLayer\(l\)\) map\.removeLayer\(l\); \}\);/g) || []).length === 2 && !/'forecast-flow',/.test(code)   // NARROWED 28 Oct 2026 (8d): + the light's dots layer; NARROWED 24 Nov 2026 (card 3): the lane layer is gone   /* NARROWED 28 Nov 2026 (build S1, the independent review): + the two second edges (hairlines) */
     && code.includes("setCapBadges(overCap.filter(rid => live.some(i => i.src === 'cap' && i.id === rid)));"));

  // 6. review §3 row 3 — the overlay honours the filters; per-route roll-up; WS names; the stockpile sentence
  ok("row 3: the forecast overlay layers are filtered by the leg toggles and the routes passing routePassesFilters",
     /function forecastLayerFilter\(\)/.test(code)
     && code.includes("&& f.properties.route_id && routePassesFilters(f.properties)) rids.push(f.properties.route_id);")
     && code.includes("['in', ['get', 'type'], ['literal', legs]],")
     && code.includes("['in', ['get', 'route_id'], ['literal', rids]]];")
     // NARROWED 16 Oct 2026 (D115): three layers now — forecast-flow is drawn from its own lanes (flow-source), whose
     // features carry no type / route_id, so drawFlow() applies the same leg toggles and routePassesFilters instead
     // NARROWED 29 Oct 2026 (the diversion edge): + 'diversion-edge', so the amber edge follows the same filter
     // NARROWED 24 Nov 2026 (Q6): the labels layer is gone, so three
     && code.includes("const FORECAST_OVERLAY_LAYERS = ['forecast-casing','forecast-layer','diversion-edge'];")
     && code.includes("if (map.getLayer('forecast-flow-light')) drawFlow();")   // NARROWED 24 Nov 2026 (card 3): the lanes are summed for the marks
     && /function flowLegFigures\(\)\{[\s\S]{0,500}const legOn = \{ 'Inbound Highway': !inCb \|\| inCb\.checked, 'Outbound Highway': !outCb \|\| outCb\.checked \};[\s\S]{0,200}const passing = modeRoutesPassing\(\);[\s\S]{0,200}\(p\.is_forecast && legOn\[p\.type\] && passing\[p\.route_id\]\)/.test(code)
     && !/filter:\['==','is_forecast',true\]/.test(code));
  ok("row 3: applyFilters() re-applies it, and so do both overlay adders",
     code.includes("if (typeof applyForecastFilter === 'function') applyForecastFilter();")
     && (code.match(/applyForecastFilter\(\);/g) || []).length >= 2
     && code.includes("ensureFlowLayer();\n                applyForecastFilter();"));
  ok("row 3: the timeline matrix sums the monthly figures per route across its per-line entries",
     code.includes("acc.monthly[k] = (acc.monthly[k]||0) + (Number(rt.monthly[k])||0);")
     && !code.includes("byR[(rt.route_id||'').toString().trim().toLowerCase()]=rt;"));
  // 12 Oct 2026 (the base merge): the capacity is "has a capacity of", as the bulletin's stockpile_wording says it
  ok("the map's stockpile sentence says 'has a capacity of N; M recorded', the bulletin's words, never 'holds'",
     code.includes("const head = `${sp.name} has a capacity of ${Math.round(sp.capacity_qty).toLocaleString()} ${u}; ${Math.round(mm.balance_end).toLocaleString()} ${u}`;")
     && !code.includes("${sp.name} holds "));
  // REVERSED 27 Oct 2026 (stockpile forecast): the balance runs forward from the plan, so a month says "forecast" (this month
  // and later) or "recorded" (before); the "last record carried forward" sentence and pileLastRecorded are gone
  ok("row 3 / D23: the stockpile sentence says recorded or forecast at month end, never what 'the plan puts'",
     code.includes("`${head} forecast at the end of ${monthLabel(month)}.`") && code.includes("`${head} recorded at the end of ${monthLabel(month)}.`")
     && !code.includes("The plan puts") && !code.includes("nothing recorded since") && !code.includes("function pileLastRecorded(")
     && code.includes("what: pileSentence(sp, month, u), sort: 0"));
}

// ---- 12 Oct 2026 — the mobile hotfix (review 2.8, live A6), names and the small bugs (claude/mr1-mobile) -------
// Source-level pins on the phone overrides. Every phone rule is an override INSIDE a media block, so the base
// `.sidebar … width:300px`, the base #tl-label / #tl-speed rules and the base @media (max-width:1023px) pins above
// keep passing untouched. No browser here: what the rules do at 385 / 768 / 667x375 px was checked by hand.
{
  const phone = (html.match(/@media \(max-width:1023px\)\{([\s\S]*?)\n        \}\n        @media \(min-width:701px\)/) || ["", ""])[1];
  const narrow = (html.match(/@media \(max-width:700px\)\{([\s\S]*?)\n        \}/) || ["", ""])[1];
  const landscape = (html.match(/@media \(max-width:1023px\) and \(max-height:480px\)\{([\s\S]*?)\n        \}/) || ["", ""])[1];
  // the timeline bar's phone blocks come AFTER its base rules (same specificity: order decides — the first build put them
  // before and the base `body.sidebar-closed #timeline-bar{ left:50%; }` won, measured live as a half-width bar at 385 px)
  const tlBase = html.indexOf("#tl-speed{ border:1px solid var(--line);");
  const tlPhone = (html.slice(tlBase).match(/@media \(max-width:1023px\)\{([\s\S]*?)\n        \}/) || ["", ""])[1];
  const tlNarrow = (html.slice(tlBase).match(/@media \(max-width:700px\)\{([\s\S]*?)\n        \}/) || ["", ""])[1];
  ok("mobile: the phone media blocks exist — stacked (≤1023), phone (≤700), landscape (≤1023 and ≤480 high), and the timeline bar's two after its base rules",
     phone.length > 0 && narrow.length > 0 && landscape.length > 0 && tlBase > 0 && tlPhone.length > 0 && tlNarrow.length > 0,
     `${phone.length}/${narrow.length}/${landscape.length}/${tlPhone.length}/${tlNarrow.length}`);
  ok("...and no timeline-bar rule sits in the early (pre-base) phone blocks, where the base would override it",
     !/#timeline-bar|#tl-label|#tl-speed/.test(phone) && !/#timeline-bar|#tl-label|#tl-speed/.test(narrow));
  // 2. viewport and touch
  ok("mobile: the viewport meta no longer forbids pinch-zoom (no maximum-scale, no user-scalable=no)",
     html.includes('<meta name="viewport" content="width=device-width, initial-scale=1">')
     && (html.match(/<meta name="viewport"/g) || []).length === 1
     && !/<meta[^>]*(maximum-scale|user-scalable)/.test(html));
  ok("mobile: touch-action:manipulation on the panel, the menu button, the bar, the conditions panel, the timeline bar and the drawer",
     /\.sidebar, #menu-toggle, #kpi-hud, #tl-warnings, #timeline-bar, #route-drawer\{ touch-action:manipulation; \}/.test(html));
  // 1a / 1f. the JS threshold matches the CSS; the toggle never re-opens
  ok("mobile: the sidebar auto-closes below 1024 (the CSS breakpoint), not 768, and nothing else tests 768",
     code.includes("if (window.innerWidth <= 1023) closeSidebar();") && !/innerWidth <= 768/.test(code));
  ok("mobile: closeSidebar() closes only an OPEN panel, and filterByNode uses it (the old toggle re-opened a closed panel on a phone)",
     code.includes("function sidebarIsOpen() { return !document.getElementById('main-sidebar').classList.contains('closed'); }")
     && code.includes("function closeSidebar() { if (sidebarIsOpen()) toggleSidebar(); }")
     && code.includes("applyFilters(); if(window.innerWidth <= 1023) closeSidebar();")
     && !/if\(window\.innerWidth <= \d+\) toggleSidebar\(\)/.test(code));
  // 1b. the panel is a drawer over the map below 1024, above the bar, with its own close control; full width on a phone
  ok("mobile: below 1024 the panel sits above the bar (15), the conditions panel (24) and the timeline (25), under the demo strip (30)",
     /\.sidebar\{ z-index:28; \}/.test(phone) && /\.sidebar \{[^}]*z-index:10;/.test(html) && /#demo-notice\{[^}]*z-index:30;/.test(html));
  ok("mobile: below 1024 the map is not pushed 300 px right, nor is the route drawer",
     /#map, \.sidebar ~ #map\{ left:0; \}/.test(phone) && /#route-drawer, body\.sidebar-closed #route-drawer\{ left:0; \}/.test(tlPhone)
     && !/#route-drawer/.test(phone)   // its base rule comes after the early block, so the override lives after the base
     && /#map \{ position:absolute; top:0; bottom:0; right:0; left:300px;/.test(html));   // the desktop base is untouched
  ok("mobile: the panel carries its own 44 px close control, first in the panel, shown below 1024 only, where the menu button hides while the panel is open",
     /<div class="sidebar" id="main-sidebar">\n\s+<button type="button" class="sidebar-close" id="sidebar-close" onclick="toggleSidebar\(\)" aria-label="Close the control panel"/.test(html)
     && /\.sidebar-close\{ display:none; position:absolute; top:10px; left:10px; width:44px; height:44px;/.test(html)
     && /\.sidebar-close\{ display:flex; \}/.test(phone) && /body:not\(\.sidebar-closed\) #menu-toggle\{ display:none; \}/.test(phone)
     && /body\.has-demo-notice \.sidebar\{ top:var\(--notice-h, 26px\); \}/.test(phone));
  ok("mobile: on a phone (≤700) the panel is the full width; the base stays 300 px",
     /\.sidebar\{ width:100%; border-right:none; \}/.test(narrow) && /\.sidebar \{ position:absolute; top:0; bottom:0; left:0; width:300px;/.test(html));
  // 1c. the timeline bar and the bar's lead labels
  ok("mobile: below 1024 the timeline bar is full width with 44 px buttons, the label wraps (no 190 px min-width), the speed select and close stay on screen",
     /#timeline-bar, body\.sidebar-closed #timeline-bar\{ left:12px; right:12px; transform:none; max-width:none; flex-wrap:wrap;/.test(tlPhone)
     && /#timeline-bar \.tl-btn\{ width:44px; height:44px;/.test(tlPhone) && /#timeline-bar \.tl-close\{ width:44px; height:44px;[^}]*margin-left:auto; \}/.test(tlPhone)
     && /#tl-label\{ min-width:0; white-space:normal; flex:1 1 120px;/.test(tlPhone)
     && /#tl-label\{ font-size:12px;[^}]*min-width:190px; white-space:nowrap; flex:0 0 auto; \}/.test(html));   // the base rule is untouched
  ok("mobile: on a phone the bar runs on two rows — label, speed, close above; the three buttons and the slider below (a ::after line break)",
     /#tl-label\{ order:1; \}/.test(tlNarrow) && /#tl-speed\{ order:2; \}/.test(tlNarrow) && /#timeline-bar \.tl-close\{ order:3; \}/.test(tlNarrow)
     && /#timeline-bar::after\{ content:""; flex:0 0 100%; height:0; order:4; \}/.test(tlNarrow)
     && /#timeline-bar \.tl-btn\{ order:5; \}/.test(tlNarrow) && /#timeline-bar input\[type=range\]\{ order:6; flex:1 1 60px; width:auto; \}/.test(tlNarrow));
  ok("mobile: the two lead labels cannot collide — below 1024 a label wraps inside its card and a card can shrink (the base keeps nowrap)",
     /#kpi-cards \.kpi-card\{ min-width:0; \}/.test(phone) && /#kpi-cards \.kpi-label\{ white-space:normal; \}/.test(phone)
     && /\.kpi-label\{[^}]*white-space:nowrap; \}/.test(html));
  // 1d. the conditions panel is capped by the viewport
  ok("mobile: the conditions panel's max-height is measured from the bar's bottom to the timeline bar's top (or the viewport's bottom edge), and cleared on the desktop",
     // NARROWED 10 Nov 2026 (map drawer polish, finding 4): `let`, because the open route drawer can lower the floor (pinned in the DRAWER block)
     code.includes("let floor = (tb && tb.style.display !== 'none') ? Math.round(tb.getBoundingClientRect().top) - 8 : window.innerHeight - 12;")
     && code.includes("box.style.maxHeight = Math.max(120, floor - (Math.round(kpi.getBoundingClientRect().bottom) + 8)) + 'px';")
     && code.includes("{ box.style.top = ''; box.style.maxHeight = ''; return; }"));
  // 1e. landscape
  ok("mobile: landscape (≤480 px high) collapses the bar to one row of the two lead figures, and the block comes after the tablet row so it wins",
     /#kpi-cards\{ grid-template-columns:repeat\(2, minmax\(0, 1fr\)\); \}/.test(landscape) && /#kpi-cards \.kpi-card:not\(\.lead\)\{ display:none; \}/.test(landscape)
     && html.indexOf("@media (max-width:1023px) and (max-height:480px)") > html.indexOf("@media (min-width:701px) and (max-width:1023px)"));
  // 3. names
  ok("names: #menu-toggle is a button that names and reports its panel (was a div); toggleSidebar keeps aria-expanded true",
     html.includes('<button type="button" id="menu-toggle" onclick="toggleSidebar()" aria-controls="main-sidebar" aria-expanded="true">☰ Control Panel</button>')
     && !/<div id="menu-toggle"/.test(html)
     && code.includes("if (mt) mt.setAttribute('aria-expanded', String(sidebarIsOpen()));"));
  ok("names: the month slider is named 'Month' (aria-label) and the timeline's aria-valuetext sits beside it",
     /<input type="range" id="tl-range" min="1" max="60" value="1" oninput="onTimelineScrub\(this\.value\)" aria-label="Month" aria-valuetext="Jan 2026">/.test(html));
  {
    // every icon-only button (no letters in its text) carries an aria-label — static markup and the buttons built in JS
    const re = /<button\b([^>]*)>([^<]*)<\/button>/g;
    const bare = [];
    // (a button empty at source, #kpi-conditions, is filled with words at run time)
    for (const s of [html, code]) { let b; while ((b = re.exec(s)) !== null) { if (b[2].trim() && !/[A-Za-z]/.test(b[2]) && !/aria-label="/.test(b[1])) bare.push(b[0].slice(0, 80)); } }
    ok("names: every icon-only button has an aria-label (timeline ◀ ▶ ▶▶ ×, drawer ×, panel ×, basemap widget, conditions × ×)",
       bare.length === 0 && (html.match(/aria-label="/g) || []).length >= 8, JSON.stringify(bare));
    ok("...and the speed select is named", /<select id="tl-speed" onchange="setTimelineSpeed\(this\.value\)" title="[^"]*" aria-label="Play speed, months per second">/.test(html));
  }
  // 4. one hover handler
  ok("hover: ONE mousemove handler queries the three route layers (the forEach registered it three times and never used its argument)",
     (code.match(/map\.on\('mousemove'/g) || []).length === 1 && !code.includes("interactiveLayers.forEach")
     // NARROWED 24 Nov 2026 (the route lines mockup, card 6): the one query is routeHitsAt (the point, then a box ROUTE_HIT_PAD px
     // either side when the point finds no line), so a thinner line is as easy to reach
     && /map\.on\('mousemove', \(e\) => \{\s*let features = routeHitsAt\(e\.point, interactiveLayers\);/.test(code));
  // 5. the demo strip on a phone
  ok("mobile: the demo strip is 14 px below 1024 (was 9.5), wrapping, and the offsets under it follow its MEASURED height (--notice-h, 26 px floor)",
     // NARROWED 13 Oct 2026 (D45, Option A): the strip's rule is 3 px (was 1 px)
     /body\.has-demo-notice #demo-notice\{ left:0; right:0; top:0; transform:none; border-radius:0; border-width:0 0 3px; white-space:normal; text-align:center; font-size:14px;/.test(phone)
     && !/#demo-notice\{[^}]*font-size:9\.5px/.test(html)
     && /body\.has-demo-notice #menu-toggle\{ top:calc\(var\(--notice-h, 26px\) \+ 14px\); \}/.test(phone)
     && /body\.has-demo-notice #kpi-hud, body\.has-demo-notice\.sidebar-closed #kpi-hud\{ padding-top:calc\(var\(--notice-h, 26px\) \+ 58px\); \}/.test(phone)
     && /body\.has-demo-notice #guide-btn\{ top:calc\(var\(--notice-h, 26px\) \+ 10px\); \}/.test(phone)
     // the calc rules follow the 40 / 84 / 36 floors inside the same block, so they win
     && phone.indexOf("#menu-toggle{ top:calc(") > phone.indexOf("#menu-toggle{ top:40px; }"));
  ok("mobile: measureNotice() reads the strip's height into --notice-h below 1024, removes it otherwise, watches the strip, and runs with every bar measurement",
     /function measureNotice\(\) \{/.test(code) && code.includes("document.body.style.setProperty('--notice-h', nh + 'px');")
     && code.includes("if (!on) { document.body.style.removeProperty('--notice-h'); return; }")
     && code.includes("dn._ro = new ResizeObserver(() => positionWarnStack()); dn._ro.observe(dn);")
     && /function positionWarnStack\(\) \{\n\s+measureNotice\(\);/.test(code)
     // and after the strip is created at tenant load, and when the app's bar takes it away
     && /setupGuide\(\);[^\n]*\n\s+if \(typeof positionWarnStack === 'function'\) positionWarnStack\(\);/.test(code)
     && /document\.body\.classList\.toggle\('has-demo-notice', false\);\n\s+if \(typeof positionWarnStack === 'function'\) positionWarnStack\(\);/.test(code));
}

// ---- 12 Oct 2026 — the Track A fix pass (three reviews of 07a522b + four defects seen in Chrome, F1-F4) ----------------
// Source pins for the CSS and the layers, then two sandboxes that RUN the code: the figures bar (calculateKPIs, F1) and
// the conditions (the whole warn block: closures on several routes, the planning flag, the stockpile sentence, F3).
// Both resolve promises, so they are collected in ASYNC_PINS and the summary waits for them.
{
  const phone = (html.match(/@media \(max-width:1023px\)\{([\s\S]*?)\n        \}\n        @media \(min-width:701px\)/) || ["", ""])[1];
  // F4 + the Guide pill (spec review): nothing of the guide floats over the open drawer on a phone or tablet
  ok("⭐ F4: below 1024, while the drawer is open, the guide strip, its dots and tips and the Guide pill are hidden",
     /body:not\(\.sidebar-closed\) \.guide-strip, body:not\(\.sidebar-closed\) \.guide-dot, body:not\(\.sidebar-closed\) \.guide-tip,\s*body:not\(\.sidebar-closed\) #guide-btn\{ display:none; \}/.test(phone)
     // the desktop is untouched: the rule lives only in the stacked block
     && (html.match(/body:not\(\.sidebar-closed\) \.guide-strip/g) || []).length === 1);
  // the 14 px floor on the new text
  // NARROWED 12 Oct 2026 evening (M3 bar): the Full horizon switch is the pair's buttons (.tl-seg button), 14 px
  ok("14 px: the zone-kind rows, the zone legend note and the Full horizon switch are 14 px (were 12.5, 12 and 11)",
     /#zone-kinds \.control-item \{ padding:4px 2px; font-size:14px; \}/.test(html)
     && /\.tl-seg button\{[^}]*font:500 14px/.test(html) && !/#timeline-bar \.tl-full\{/.test(html)
     && html.includes('<div class="info-pop" id="info-zones" hidden><p>A dimmed row has none in force this month.</p></div>')   // NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8)   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): the swatches carry the colours
     && !/#zone-kinds \.control-item \{[^}]*font-size:12\.5px/.test(html));
  ok("14 px: the map's new badges (over planning flag, the boxed weight/height limit) are 14 px (were 10.5 and 11.5)",
     /id:'forecast-cap-badge'[\s\S]{0,400}'text-size':14,/.test(code)
     && /'text-field': \['get', 'limit_text'\], 'text-size': 14,/.test(code)
     && !/'text-size':10\.5/.test(code));
  // width by volume
  // REVERSED 12 Oct 2026 (the user, evening: "line width by volume leave out and change to heat map like the carbon"):
  // the forecast line is ONE width again; volume is a colour (the Volume heat map), never a width
  // NARROWED 16 Oct 2026 (D115): still ONE width, now 6 / 8.5 px (was 3.5 / 6) so the flow's two lanes fit inside it
  // REVERSED 24 Nov 2026 (John: "Yes, as recommended", Q4 = Direction 2, card 2): with a heat map ON the line's width is
  // its band too (bandWidthExpr: a STEP on the same stops as its colour, 3 / 4.5 / 6 / 8 / 10 px, the casing 2.4 px wider);
  // with the heat map OFF it is still ONE width (5 / 7.5 px... 5 on 7.6). Still no interpolated width by volume, and
  // the old per-route FORECAST_VOL_STOPS / forecastWidth stay gone. The adders still name the Off width (twice the line,
  // three times the casing: the diversion edge takes the casing's place at its width until applyCarbonMode re-sets it)
  // NARROWED 25 Nov 2026 (John: "all lines should be the same thickess"; 24 Nov reversed, 25 Nov restored: one width): ONE width in EVERY mode again, 5 on
  // 7.6 px; LINE_BAND_WIDTHS, LINE_BAND_PAD and bandWidthExpr are GONE; the shared sections take the same two widths at
  // their adder (three uses of the line width, four of the casing)
  ok("⭐ width by volume (NARROWED 25 Nov 2026): one width in every mode (4 / 6.6 px; 25 Nov, John: 'TRY 4 PX'); no width step by band, no interpolation, the band helpers gone",
     code.includes("const FORECAST_LINE_WIDTH = 4;") && code.includes("const FORECAST_CASING_WIDTH = 6.6;")
     && !code.includes("LINE_BAND_WIDTHS") && !code.includes("LINE_BAND_PAD") && !code.includes("bandWidthExpr")
     && !code.includes("FORECAST_VOL_STOPS") && !code.includes("forecastWidth(")
     && !/\['interpolate', \['linear'\], \['to-number', \['get', '(f_avg|rl_mv|f_co2)'\]/.test(code)
     && !/'line-width':\s?\['step', \['to-number', \['get', '(f_avg|rl_mv|f_co2)'\]/.test(code)
     // NARROWED 24 Nov 2026 (card 5): the diversion edge is two rails of its own width outside the line (DIV_EDGE.rail,
     // 'line-gap-width' the line's), so the casing's width is named one time fewer (3, not 4 on the one-width base)
     && (code.match(/'line-width':\s?FORECAST_LINE_WIDTH/g) || []).length === 3 && (code.match(/'line-width':\s?FORECAST_CASING_WIDTH/g) || []).length === 3
     && code.includes("'line-width': DIV_EDGE.rail,")
     && !/'line-color':\s?CONFIG\.COLORS\.forecast,\s?'line-width':\s?3\.5/.test(code));
  // NARROWED 27 Nov 2026 (claude/route-line-spec): the forecast colour is the route-line table's (RLSP.month_line.color)
  ok("...and the routes stay blue: the forecast colour is untouched", (htmlRaw.match(/'line-color':\s?RLSP\.month_line\.color,/g) || []).length === 2
     && RLS.load("map").public_map.month_line.color === "#0051C4");   // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128), Q2: the route blue
  // the drawer's half of review bug (d)
  // NARROWED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A1 "This route"; John's "Yes, option A"): the route's story is
  // built from the month figures, every line of the route in every month (routeFigures adds the lines' loads and vehicles,
  // rsStory their tonnes and the server's co2_t); loads are the server's vehicle_loads on each line's own payload, no longer
  // rounded up per line in the page; the "N approved lines: ..." caption gave way to the one line that names the materials
  ok("⭐ row 3 (d), the drawer: a route's story counts EVERY approved line of the route, not the first one find() met",
     code.includes("const f = routeFigures(kp.lines, rid, wd);")
     && /\(kp\.lines \|\| \[\]\)\.forEach\(l => \{\s*if \(l\.route_id !== rid\) return;/.test(code)
     && code.includes("totalT += x.t; totalLoads += x.loads; co2T += x.co2; co2BakedT += x.baked;")
     // NARROWED 12 Oct 2026 (the base merge of Track A and Track B): the per-line carbon is no longer worked out in the
     // page (trips × round trip × factor); every line's trips use its own payload and its CO2e is the server's co2_t
     && code.includes("co2 += Number(l.co2_t); baked += q;")
     && !code.includes("co2t+=t*round*em/1000")
     && code.includes("const mat = names.length > 2 ? names.length + ' materials' : names.join(', ');")
     && !code.includes("const row=(mtx.routes||[]).find(r=>(r.route_id||'').toString().trim().toLowerCase()===rl);"));
  // the zone popup speaks the legend's words, and its routing line is not red
  {
    const kl = (code.match(/const kindLabels = \{([^}]*)\}/) || ["", ""])[1];
    const popup = {}; kl.replace(/(\w+): '([^']*)'/g, (_, k, v) => { popup[k] = v; return ""; });
    const legend = {}; html.replace(/data-kind="(\w+)"><label><input[^>]*>\s*([^<]+)<\/label>/g, (_, k, v) => { legend[k] = v.trim(); return ""; });
    const keys = ["closure", "works", "weight_limit", "haul_road", "other"];
    ok("⭐ the zone popup's kind names are the legend's (the popup said 'Zone' where the legend says 'Advisory')",
       keys.every(k => popup[k] && popup[k] === legend[k]), JSON.stringify({ popup, legend }));
    ok("...and 'Routing avoids this area' is ink, not the selection red (red is kept for a clash or a cap breach)",
       code.includes("(p.affects_routing === true || p.affects_routing === 'true' ? 'var(--ink)' : 'var(--muted)')")   // NARROWED 24 Nov 2026 (own look, B2): the caption token, not a stock grey; NARROWED 2 Dec 2026 (L4 T18, card 2): the ink TOKEN, so Dark reads it
       && !code.includes("p.affects_routing === 'true' ? CONFIG.COLORS.selection"));
  }
  // the matrix fetch in flight is shared
  ok("ensureTimelineMatrix shares the fetch in flight (TL.matrixPending), cleared when it settles",
     // NARROWED 11 Nov 2026 (card A-F7): Play is greyed while the fetch is in flight (playWait) and handed back when it settles
     /if\(TL\.matrixPending\) return TL\.matrixPending;\s*playWait\(true\);\s*TL\.matrixPending = loadTimelineMatrix\(\)\.finally\(\(\)=>\{ TL\.matrixPending = null; playWait\(false\); \}\);/.test(code));
  ok("F3: openTimeline records the month Play started on once it has moved off an empty month",
     /setTimelineMonth\(TL\.month\);\s*if\(TL\.playing && TL\.ticked === null\) TL\.startedOn = TL\.month;/.test(code));

  const flush = () => new Promise(r => setTimeout(r, 0));
  const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const monthLabel = i => names[(i - 1) % 12] + ' ' + (2026 + Math.floor((i - 1) / 12));
  const mkEl = id => ({ id, innerText: "", innerHTML: "", textContent: "", hidden: false, title: "", style: {},
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); }, toggle(c, on) { if (on) this._s.add(c); else this._s.delete(c); } },
    getBoundingClientRect() { return { top: 0, bottom: 72, left: 0, right: 1000, width: 1000, height: 72 }; },
    setAttribute() {}, querySelector() { return null; } });
  const mkDoc = () => { const els = {}; return { els, getElementById: id => els[id] || (els[id] = mkEl(id)), querySelector: () => null,
    body: { classList: { contains: () => false, toggle() {} }, style: { setProperty() {}, removeProperty() {} } }, addEventListener() {} }; };

  // ---- (1) F1: the figures bar during Play ----------------------------------------------------------------------------
  {
    const a = src.indexOf("    function kpiMonthsOnScreen() {"), b = src.indexOf("    function applyFilters() {");
    ok("F1 sandbox: the figures-bar slice (kpiMonthsOnScreen … calculateKPIs) is found", a > 0 && b > a);
    if (a > 0 && b > a) {
      const document = mkDoc();
      const TL = { on: true, month: 10 };
      const KPI = { cache: {}, pending: {}, onScreen: null, seq: 0, by: 'discipline' };
      const deferred = {};
      const fetch = url => { const m = Number(/month=(\d+)/.exec(url)[1]);
        return new Promise(res => { deferred[m] = p => res({ ok: true, json: () => p }); }); };
      const a1_data = { features: [{ geometry: { type: "LineString" }, properties: { route_id: "R1", type: "Inbound Highway", origin: "Q", dest: "C", ipt: "IPT1" } }] };
      const pay = (m, loads) => ({ month: m, working_days: 20, payload_fallback_vehicle: "x", co2_to_date: [],
        lines: [{ route_id: "R1", vehicle_loads: loads, qty_unit: loads, qty_t: loads * 20, trips_per_vehicle_day: 4, discipline: "Earthworks", co2_t: 2 }] });
      let api = null, err = "", moving = null;
      try {
        api = new Function("document", "window", "TL", "KPI", "CONFIG", "fetch", "a1_data", "routePassesFilters", "monthLabel", "teamText", "TEAM",
          "renderKpiSwitch", "showMoving", "positionWarnStack", "selectRoute", "vehName",
          src.slice(a, b) + "\nreturn { calculateKPIs, kpiFetchMonth };")(
          document, { WS_NAMES: {} }, TL, KPI, { FORECAST_UNIT: "vehicles", API_BASE: "" }, fetch, a1_data, () => true, monthLabel, x => x, "Team",
          () => {}, on => { moving = !!on; }, () => {}, () => {}, (k, n) => n || k);   // 14 Oct 2026: the map's vehicle-name helper
      } catch (e) { err = e.message; }
      ok("F1 sandbox: the figures bar runs against a fake DOM", !!api, err);
      if (api) {
        const el = id => document.getElementById(id);
        KPI.cache[10] = pay(10, 400);
        api.calculateKPIs("ALL", "ALL", "ALL", "ALL");
        ok("⭐ F1: a month already in the cache renders in the same tick (title and figures), not a promise later",
           // REVERSED 9 Nov 2026 (2.1-11b): 20 deliveries a day = 40 lorry movements (the default count)
           el("kpi-title").innerHTML.includes("Oct 2026") && el("kpi-trips").innerText === "40", el("kpi-title").innerHTML + " / " + el("kpi-trips").innerText);
        TL.month = 11; api.calculateKPIs("ALL", "ALL", "ALL", "ALL");
        ok("⭐ F1: a month still loading says so at once — '<Month> · loading figures' — and the previous month's figures are cleared",
           el("kpi-title").innerText === "Nov 2026 · loading figures" && el("kpi-trips").innerText === "—", el("kpi-title").innerText);
        // 12 Oct second fix pass (the sceptic): the rest of the bar named October under "Nov 2026 · loading figures"
        { const oct = (TL.month = 10, api.calculateKPIs("ALL", "ALL", "ALL", "ALL"),
                       { chips: el("kpi-breakdown").innerHTML, busy: el("kpi-busiest").innerHTML, moving, tip: el("kpi-title").title });
          ok("F1 sandbox: October renders its chips, its busiest routes, 'What's moving' and the method tooltip (so the next pin means something)",
             oct.chips.includes("Earthworks") && oct.busy.includes("busy-row") && oct.moving === true && oct.tip.includes("Approved forecast, Oct 2026")
             && el("kpi-moving-title").innerText === "What’s moving in Oct 2026");
          TL.month = 11; api.calculateKPIs("ALL", "ALL", "ALL", "ALL");
          ok("⭐ F1: while Nov loads nothing of October is left in the bar — no chips, no busiest routes, 'What's moving' hidden, labels and note say Nov or loading, no Oct tooltip",
             el("kpi-breakdown").innerHTML === "" && el("kpi-busiest").innerHTML === "" && el("kpi-switch").innerHTML === "" && moving === false
             && el("kpi-routes-label").innerText === "Routes in Nov 2026" && el("kpi-vehicles-label").innerText === "Vehicles needed"
             && el("kpi-note").innerText === "Loading the figures for Nov 2026." && el("kpi-title").title === "",
             JSON.stringify({ b: el("kpi-breakdown").innerHTML.slice(0, 60), moving, note: el("kpi-note").innerText, tip: el("kpi-title").title.slice(0, 40) })); }
        // 12 Oct 2026 (the base merge, Track B's merge-time items): a failed carbon read and a line with no stored road route
        { const p20 = Object.assign(pay(20, 400), { co2_error: "The carbon figures could not be read (OperationalError)." });
          p20.lines[0].co2_t = null; KPI.cache[20] = p20;
          TL.month = 20; api.calculateKPIs("ALL", "ALL", "ALL", "ALL");
          ok("⭐ base merge: month-kpis' co2_error puts a dash in both carbon cards and 'carbon could not be read' in their labels, never '0.0 t' or '(excl. N …)'",
             el("kpi-co2-day").innerText === "—" && el("kpi-co2-total").innerText === "—"
             && el("kpi-co2-day-label").innerText === "CO\u2082e a day (carbon could not be read)"
             && el("kpi-co2-total-label").innerText === "CO\u2082e to date (carbon could not be read)" && el("kpi-trips").innerText === "40",   // 9 Nov 2026: ×2
             JSON.stringify([el("kpi-co2-day").innerText, el("kpi-co2-day-label").innerText, el("kpi-co2-total-label").innerText]));
          const p21 = pay(21, 400);
          p21.lines.push({ route_id: "R1", vehicle_loads: 40, qty_unit: 40, qty_t: 800, trips_per_vehicle_day: 0, discipline: "Drainage", co2_t: null });
          p21.co2_to_date_unbaked_lines = 3; KPI.cache[21] = p21;
          TL.month = 21; api.calculateKPIs("ALL", "ALL", "ALL", "ALL");
          ok("⭐ base merge: a line with no stored road route is named in those words on the bar (vehicles, CO2e a day, CO2e to date), never 'unbaked'",
             el("kpi-vehicles-label").innerText === "Vehicles needed (1 line not routed yet)"   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): "not routed yet"
             && el("kpi-co2-day-label").innerText === "CO\u2082e a day (excl. 1 line not routed yet)"
             && el("kpi-co2-total-label").innerText === "CO\u2082e to date (excl. 3 lines not routed yet)"
             && el("kpi-co2-day").innerText !== "—" && !/baked/.test(el("kpi-note").innerText + el("kpi-vehicles-label").innerText),
             JSON.stringify([el("kpi-vehicles-label").innerText, el("kpi-co2-day-label").innerText, el("kpi-co2-total-label").innerText]));
          const p22 = pay(22, 400); p22.lines[0].trips_per_vehicle_day = 0; KPI.cache[22] = p22;
          TL.month = 22; api.calculateKPIs("ALL", "ALL", "ALL", "ALL");
          ok("...and a month whose every line lacks a stored road route reads 'no stored route' for vehicles, never 'not baked' or 0",
             el("kpi-vehicles").innerText === "not routed yet", el("kpi-vehicles").innerText); }   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): "not routed yet"
        TL.month = 12; api.calculateKPIs("ALL", "ALL", "ALL", "ALL");
        ASYNC_PINS.push((async () => {
          deferred[11](pay(11, 200)); await flush(); await flush();
          ok("F1: a fetch that lands after the playhead moved on does not overwrite the month on screen",
             el("kpi-title").innerText === "Dec 2026 · loading figures" && KPI.cache[11] && el("kpi-trips").innerText === "—");
          deferred[12](pay(12, 600)); await flush(); await flush();
          ok("⭐ F1: the fetch for the month on screen renders it when it lands", el("kpi-title").innerHTML.includes("Dec 2026") && el("kpi-trips").innerText === "60",   // 9 Nov 2026 (2.1-11b): ×2
             el("kpi-title").innerHTML + " / " + el("kpi-trips").innerText);
          // the second loop: every month is cached now, so every tick renders in the same tick
          TL.month = 11; api.calculateKPIs("ALL", "ALL", "ALL", "ALL");
          ok("F1: on the next loop a month fetched earlier renders at once", el("kpi-title").innerHTML.includes("Nov 2026") && el("kpi-trips").innerText === "20");   // 9 Nov 2026 (2.1-11b): ×2
          // a filter change on the same month: the older call's late fetch cannot paint the old filter over the new one
          TL.month = 13; api.calculateKPIs("ALL", "ALL", "ALL", "ALL"); api.calculateKPIs("Q", "ALL", "ALL", "ALL");
          const keyNow = KPI.onScreen; deferred[13](pay(13, 400)); await flush(); await flush();
          // NARROWED 8 Nov 2026 (v2.1 item 2.1-3): the key carries the Routes filter as a fifth part (empty: none picked)
          ok("F1: two calls for one month and different filters: only the one on screen renders", keyNow.endsWith("|Q|ALL|ALL|ALL|") && el("kpi-title").innerHTML.includes("Jan 2027"));
        })());
      }
    }
  }

  // ---- (2) the conditions: the whole warn block against plain data --------------------------------------------------
  {
    const a = src.indexOf("    const WARN = { restr: null"), b = src.indexOf("    (function initAnalysis(){");
    ok("warn sandbox: the warn block (const WARN … initAnalysis) is found", a > 0 && b > a);
    if (a > 0 && b > a) {
      const document = mkDoc();
      const TL = { on: true, month: 10, playing: false, ticked: null, clashPaused: false, startedOn: null, matrix: {} };
      const rec = { hits: [], caps: [], select: [], fit: 0, stops: [], announced: [] };
      const feat = (rid, extra) => ({ geometry: { type: "LineString" }, properties: Object.assign({ route_id: rid, type: "Inbound Highway", is_forecast: true }, extra || {}) });
      const a1_data = { features: [feat("R2", { max_vehicles_per_day: 20 }), feat("R5")] };
      const kp = { working_days: 20, lines: [{ route_id: "R2", vehicle_loads: 640, vehicle_type: "Artic Tipper (44t)" }, { route_id: "R5", vehicle_loads: 100, vehicle_type: "Artic Tipper (44t)" }] };
      const monthSpan = i => { const y = 2026 + Math.floor((i - 1) / 12), m = ((i - 1) % 12) + 1, last = new Date(Date.UTC(y, m, 0)).getUTCDate(); return [y * 10000 + m * 100 + 1, y * 10000 + m * 100 + last]; };
      const dnum = (s, f) => (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) ? f : parseInt(s.replace(/-/g, ""), 10);
      const RESTR = { data: { features: [{ properties: { event_number: "E1" }, geometry: { coordinates: [[0, 0], [1, 1]] } }] } };
      const map = { getSource: () => ({}), getLayer: () => true, addLayer() {}, setFilter() {}, fitBounds() { rec.fit++; }, jumpTo() {}, flyTo() {}, getZoom: () => 10 };
      let api = null, err = "";
      // 12 Oct second fix pass: the month's KPI fetch is a delegate (a pin can hold it pending, as a cold Play does) and the
      // page's KPI cache is passed in (the conditions read it so a cached month builds every row at once)
      const KPI = { cache: {} }; let kpiCalls = 0, kpiFetch = () => Promise.resolve(kp);
      try {
        api = new Function("document", "window", "ResizeObserver", "setTimeout", "CONFIG", "fetch", "a1_data", "routePassesFilters", "TL", "map", "RESTR",
          "coordsBounds", "selectRoute", "reducedMotion", "monthSpan", "dnum", "stopTimeline", "announceTimeline", "monthLabel", "kpiFetchMonth",
          "FORECAST_WORKING_DAYS", "META", "setRestrictionHits", "setCapBadges", "KPI",
          src.slice(a, b) + "\nreturn { WARN, renderTimelineWarnings, dismissWarning, showRestrictionHit, renderConditionsPill, capSentence, pileSentence, splitHitRowId };")(
          // 12 Nov 2026 (card A1-X1): a window under 1400 px no longer opens the panel by itself, so this one is 1440 wide; the rows' words are the check here
          document, { innerWidth: 1440, innerHeight: 800, addEventListener() {} }, function () { this.observe = () => {}; }, () => {},
          { API_BASE: "", MONTH_COUNT: 60, START_YEAR: 2026 }, () => { throw new Error("fetch must not be called"); }, a1_data, () => true, TL, map, RESTR,
          () => [0, 0, 1, 1], rid => rec.select.push(rid), () => false, monthSpan, dnum,
          reason => { rec.stops.push(reason); TL.playing = false; }, t => rec.announced.push(t), monthLabel, m => { kpiCalls++; return kpiFetch(m); },
          22, { seasonal: [] }, evs => rec.hits.push(evs.slice()), ids => rec.caps.push(ids.slice()), KPI);
      } catch (e) { err = e.message; }
      ok("warn sandbox: the warn block runs against plain data", !!api, err);
      if (api) {
        const W = api.WARN, box = () => document.getElementById("tl-warnings").innerHTML, pill = () => document.getElementById("kpi-conditions").innerHTML;
        const hit = { event_number: "E1", from: "2026-10-16T00:00:00", to: "2026-10-17T23:59:00", label: "Planned road closures", what: "A46 closure", severity: "hit" };
        W.restr = { R2: { hits: [hit] }, R5: { hits: [hit] } };
        W.piles = [{ location_id: "L1", name: "Langton stockpile", capacity_qty: 40000, unit: "t",
                     // 27 Oct 2026 (stockpile forecast): each month carries its basis (the timeline's); a staff read, so `over` is there
                     months: { "9": { balance_end: 30000, over: false, basis: "recorded" }, "10": { balance_end: 40510, over: true, basis: "recorded" }, "11": { balance_end: 40510, over: true, basis: "forecast" }, "12": { balance_end: 40510, over: true, basis: "forecast" } } }];
        // the pure helpers
        // REVERSED 9 Nov 2026 (v2.1 2.1-11b: the organisation's count, 2 movements a visit by default; a cap stays in visits)
        ok("⭐ the cap sentence names its unit and the flag: 'R016: 32 lorry visits a day against a planning flag of 20'",
           api.capSentence("R016", 32.2, 20) === "R016: 32 lorry visits a day against a planning flag of 20");
        ok("...and keeps a decimal when the round would land on the flag (20.3 over 20 never reads '20 … of 20')",
           api.capSentence("R1", 20.3, 20) === "R1: 20.3 lorry visits a day against a planning flag of 20");
        // 12 Oct second fix pass (the sceptic): 441 loads / 22 days = 20.045 printed "20.0 … against a planning flag of 20"
        ok("⭐ ...nor '20.0 … of 20': a figure just over the flag takes the decimals it needs (20.045 → 20.05, 20.04 → 20.04)",
           api.capSentence("R1", 441 / 22, 20) === "R1: 20.05 lorry visits a day against a planning flag of 20"
           && api.capSentence("R1", 20.04, 20) === "R1: 20.04 lorry visits a day against a planning flag of 20",
           api.capSentence("R1", 441 / 22, 20));
        ok("...and a figure too close to show reads 'just over 20', never '20.000'",
           api.capSentence("R1", 20.0001, 20) === "R1: just over 20 lorry visits a day against a planning flag of 20");
        // REVERSED 27 Oct 2026 (stockpile forecast): no "last recorded month" any more — each month says what its figure is
        ok("the stockpile sentence of a FUTURE month says 'forecast at the end of', of a past one 'recorded at the end of'",
           api.pileSentence(W.piles[0], 12, "t").endsWith(" t forecast at the end of Dec 2026.")
           && api.pileSentence(W.piles[0], 9, "t").endsWith(" t recorded at the end of Sep 2026."), api.pileSentence(W.piles[0], 12, "t"));
        ok("a row id splits into its event and its route; an old bare event id still works",
           JSON.stringify(api.splitHitRowId("00525419-001|R002")) === '{"ev":"00525419-001","rid":"R002"}' && api.splitHitRowId("E9").rid === null);
        api.renderConditionsPill([{ src: "cap", lvl: "warn" }, { src: "cap", lvl: "warn" }]);
        ok("⭐ the pill's plural: '2 routes over planning flags' (it printed '2 over a planning flag')", pill().includes("2 routes over planning flags"), pill());
        ok("browser check 12 Oct: each pill item is one unit, dot and words together, so the wrapping desktop pill never parts them",
           (pill().match(/<span class="cond-part"><span class="cond-dot /g) || []).length === 1, pill());
        ASYNC_PINS.push((async () => {
          api.renderTimelineWarnings(10); await flush(); await flush();
          ok("⭐ one closure on two routes: two rows, each carrying its OWN route (E1|R2, E1|R5)",
             box().includes("showCondition('h','E1|R2')") && box().includes("showCondition('h','E1|R5')"), box().slice(0, 300));
          ok("...the event maps to both routes and is highlighted once", JSON.stringify(W.hitRoute.E1) === '["R2","R5"]' && JSON.stringify(rec.hits[rec.hits.length - 1]) === '["E1"]');
          ok("⭐ the planning-flag row: one noun, the unit in the sentence", box().includes("<b>Over a planning flag</b>")
             && box().includes("R2: 32 lorry visits a day against a planning flag of 20") && !box().includes("planning cap"));   // REVERSED 9 Nov 2026 (Q4)
          ok("...and the pill counts it as '1 route over a planning flag'", pill().includes("1 route over a planning flag"), pill());
          // NARROWED 12 Oct 2026 (the base merge; Track B's bulletin wording): "has a capacity of N t;", not "holds N t."
          // NARROWED 27 Oct 2026 (stockpile forecast): "recorded at the end of" (the "in it" went with the forecast wording)
          ok("the stockpile sentence in a month with a record: '… has a capacity of 40,000 t; 40,510 t recorded at the end of Oct 2026.'",
             box().includes(`Langton stockpile has a capacity of ${(40000).toLocaleString()} t; ${(40510).toLocaleString()} t recorded at the end of Oct 2026.`)   // the page formats with the reader's locale
             && !box().includes("stockpile holds"), box());
          api.showRestrictionHit("E1|R5"); api.showRestrictionHit("E1|R2"); api.showRestrictionHit("E1");
          ok("⭐ Show on map on each row selects THAT row's route (R5, then R2); a bare event id falls back to its first route",
             rec.select.join(",") === "R5,R2,R2" && rec.fit === 3, rec.select.join(","));
          api.dismissWarning("r|R5|10"); await flush(); await flush();
          ok("⭐ dismissing one route's row keeps the closure highlighted while another route's row is live",
             JSON.stringify(rec.hits[rec.hits.length - 1]) === '["E1"]');
          api.dismissWarning("r|R2|10"); await flush(); await flush();
          ok("...and dismissing the last one clears it", JSON.stringify(rec.hits[rec.hits.length - 1]) === "[]");
          TL.month = 11; api.renderTimelineWarnings(11); await flush(); await flush();
          // REVERSED 27 Oct 2026 (stockpile forecast): a future month is the FORECAST, not the last record carried forward
          ok("⭐ D23: a month after the current one says its figure is the forecast",
             box().includes(`Langton stockpile has a capacity of ${(40000).toLocaleString()} t; ${(40510).toLocaleString()} t forecast at the end of Nov 2026.`)
             && !box().includes("stockpile holds"), box());
          ok("...and the October closure is not listed in November", !box().includes("E1|"));
          // F3: Play pressed on a red month counts as the loop's pause even when its conditions land after the first tick
          TL.playing = true; TL.startedOn = 10; TL.month = 11; TL.clashPaused = false; TL.ticked = 11;
          api.renderTimelineWarnings(10); await flush(); await flush();
          ok("⭐ F3: Play pressed on a red month (Oct) counts as this loop's pause even when Oct's conditions land after the tick",
             TL.clashPaused === true && rec.stops.length === 0);
          TL.startedOn = null; TL.clashPaused = false; api.renderTimelineWarnings(10); await flush(); await flush();
          ok("...and only for the month it was pressed on, before the wrap", TL.clashPaused === false);
          // the clash pause writes the live region once, with the reason
          TL.month = 10; TL.ticked = 10; TL.playing = true; TL.clashPaused = false; rec.announced.length = 0;
          api.renderTimelineWarnings(10); await flush(); await flush();
          ok("⭐ a clash pause stops ONCE and passes its reason to the one announcement (no second write)",
             rec.stops.length === 1 && rec.stops[0] === "Oct 2026 · playback paused: 1 over capacity" && rec.announced.length === 0 && TL.clashPaused === true,
             JSON.stringify(rec));
          // 12 Oct second fix pass (the sceptic): a cold tick — the month's KPI fetch still in flight — must not hold up
          // the over-capacity row, the pause or the pill; the planning-flag row joins when the figures land
          { const pend = {}; kpiFetch = m => new Promise(res => { pend[m] = res; });
            rec.stops.length = 0; TL.month = 11; TL.ticked = 11; TL.playing = true; TL.clashPaused = false; TL.startedOn = 10;
            api.renderTimelineWarnings(11); await flush(); await flush();
            ok("⭐ a red month whose KPI figures are still loading pauses Play on the tick that reaches it (it waited on the fetch and missed the first loop)",
               rec.stops.length === 1 && rec.stops[0] === "Nov 2026 · playback paused: 1 over capacity" && TL.clashPaused === true, JSON.stringify(rec.stops));
            ok("...the pill already describes Nov (1 over capacity) and carries no planning-flag count before the figures land",
               pill().includes("1 over capacity") && !pill().includes("planning flag") && W.countsMonth === 11, pill());
            ok("...and the panel says Nov with the stockpile row", box().includes("Conditions in Nov 2026") && box().includes("Over capacity") && !box().includes("Over a planning flag"));
            pend[11] && pend[11](kp); await flush(); await flush();
            ok("⭐ when Nov's figures land the planning-flag row and its pill count join, without a second stop",
               box().includes("Over a planning flag") && pill().includes("1 route over a planning flag") && rec.stops.length === 1, pill());
            // a late fetch for a month the playhead has left paints nothing
            TL.month = 11; TL.ticked = 11; TL.playing = false; api.renderTimelineWarnings(11); await flush(); await flush();
            const before = box(); TL.month = 12; pend[11] && pend[11](kp); await flush(); await flush();
            ok("...a month the playhead has left is not painted when its figures land", box() === before);
            // a month already in the page's KPI cache builds every row at once and fetches nothing
            KPI.cache[12] = kp; kpiCalls = 0; api.renderTimelineWarnings(12); await flush(); await flush();
            ok("⭐ a month already in the KPI cache builds its planning-flag row at once and does not fetch",
               kpiCalls === 0 && box().includes("Conditions in Dec 2026") && box().includes("Over a planning flag"), String(kpiCalls));
            kpiFetch = () => Promise.resolve(kp); }
        })());
      }
    }
  }
}

// 12 Oct 2026 (§2.2b, D27): movements and carbon per council — the "By council" group, its ramp, its card
{
  const start = code.indexOf("    const AREAS = { cache: {}");
  // `code` is comment-stripped, so the block ends at its last statement, not at the next banner comment
  const end = code.indexOf("\n    }\n", code.indexOf("map.on('mouseleave', 'area-fill'", start)) + 7;
  const blk = start >= 0 && end > start ? code.slice(start, end) : "";
  ok("§2.2b: the council block is in the page (AREAS, the ramp, the layers, the card)", blk.length > 2000
     && /function areaFillExpr\(mode\)/.test(blk) && /function councilCardHTML\(a, payload, when\)/.test(blk)   // NARROWED 24 Nov 2026: renamed (areaCardHTML was declared twice)
     && /function ensureAreaLayers\(\)/.test(blk) && /function setupAreaCard\(\)/.test(blk));
  // its OWN group and boxes, outside "Disruption zones", off by default
  const gStart = html.indexOf('<div class="control-group" id="council-group" hidden>');
  const layersEnd = html.indexOf("</details>", html.indexOf('<details class="layers-box" id="layers-box">'));
  const zonesBox = html.indexOf('id="layer-zones"'), zoneKinds = html.indexOf('<div id="zone-kinds"');
  const group = gStart >= 0 ? html.slice(gStart, html.indexOf("</div>\n\n", gStart)) : "";
  // REVERSED 19 Oct 2026 (the user: "check the control panel is in a logical order"): By council is a fold of its own
  // ABOVE "More layers" (the old layers box, now at the foot of the panel) — still outside "Disruption zones" and its kinds
  const layersStart = html.indexOf('<details class="layers-box" id="layers-box">');
  ok("⭐ §2.2b: a 'By council' group of its own, a fold ABOVE the More layers box — not inside 'Disruption zones' or its kinds",
     gStart > 0 && gStart < layersStart && layersEnd > zonesBox && zonesBox > layersStart && zoneKinds > 0 && !(gStart > layersStart && gStart < layersEnd)
     && /<details class="layers-box" id="council-fold">\s*<summary>By council <small id="council-fold-sum"><\/small><\/summary>/.test(group)
     && !/<h3>By council<\/h3>/.test(html), String(gStart) + " " + String(layersEnd));
  ok("⭐ §2.2b: its own checkboxes, districts and county, each with its own handler — and both OFF by default",
     /<input type="checkbox" id="layer-areas-district" onchange="toggleAreaTier\('district', this\.checked\)">/.test(group)
     && /<input type="checkbox" id="layer-areas-county" onchange="toggleAreaTier\('county', this\.checked\)">/.test(group)
     && !/id="layer-areas-(district|county)"[^>]*\schecked[\s>]/.test(group));
  ok("§2.2b: the group is hidden until the tenant has areas (a map with none is correct, not broken)",
     /if \(group\) group\.hidden = !has;/.test(blk));
  ok("§2.2b: the zone toggle does not drive the council layers, nor the council toggle the zones",
     !/AREA_LAYERS|area-fill/.test(code.slice(code.indexOf("    function toggleZones(visible) {"), code.indexOf("    function toggleZoneKind(")))
     && !/ZONE_LAYERS|zone-fill/.test(code.slice(code.indexOf("    function toggleAreaTier("), code.indexOf("    function toggleArea(id, on)"))));
  ok("§2.2b: one box per district (each its own layer: the fill, outline and label go, the routes stay)",
     /onchange="toggleArea\(\\'' \+ esc\(a\.area_id\)/.test(blk) && /\['!', \['get', 'off'\]\]/.test(blk)
     && /if \(on\) AREAS\.off\.delete\(id\); else AREAS\.off\.add\(id\);/.test(blk));
  // the ramp: ONE hue, the plan blue (D26), fixed stops, ascending
  const rampM = blk.match(/const AREA_RAMP = \[([^\]]+)\]/);
  const ramp = rampM ? rampM[1].match(/#[0-9A-Fa-f]{6}/g) : [];
  const hsl = h => { const r = parseInt(h.slice(1, 3), 16) / 255, g = parseInt(h.slice(3, 5), 16) / 255, b = parseInt(h.slice(5, 7), 16) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    let hh = 0; if (d) { hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hh *= 60; if (hh < 0) hh += 360; }
    return [hh, l]; };
  const H = ramp.map(hsl);
  ok("⭐ §2.2b (D26): the fill ramp is ONE hue — four steps of the plan blue (#4A72C9 among them), light to dark",
     ramp.length === 4 && ramp.map(x => x.toUpperCase()).includes("#4A72C9")
     && H.every(([h]) => Math.abs(h - 221) < 3) && H.every(([, l], i) => i === 0 || l < H[i - 1][1]), JSON.stringify(ramp));
  // REVERSED 12 Oct 2026 (night, the user: "movements in blue hue and carbon in orange hue"): the council carbon ramp is
  // orange, knowingly, for this layer only; the movements stay blue; the brand orange and the amber of the return leg
  // and of closures are still not used as a council colour
  const rampC = ((blk.match(/const AREA_RAMP_CARBON = \[([^\]]+)\]/) || [])[1] || "").match(/#[0-9A-Fa-f]{6}/g) || [];
  const HC = rampC.map(hsl);
  ok("⭐ council carbon: ONE orange hue (hue 18-30), four steps light to dark, the light end at least 2:1 on white; movements keep the blue",
     rampC.length === 4 && HC.every(([h]) => h >= 18 && h <= 30) && HC.every(([, l], i) => i === 0 || l < HC[i - 1][1])
     && (() => { const lum = h => { const c = [1, 3, 5].map(i => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
                 return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }; return 1.05 / (lum(rampC[0]) + 0.05) >= 2; })()
     && !/#FF8C14|#C97A2E|#E0770C|#D97706|#F59E0B/i.test(blk), JSON.stringify(rampC));
  const AREA_NONE = "#E7E5E4";
  // NARROWED 13 Oct 2026 (W12): areaFillExpr reads the stops through areaStops() (the scheme's bands, sent with the areas,
  // else AREA_STOPS); the sandbox carries both functions and an AREAS with no figures yet, so the default is what paints
  const _stopsFn = (blk.match(/function areaStops\(mode\) \{[\s\S]*?\n    \}/) || [""])[0];
  const mkArea = (name, data) => new Function("AREA_STOPS", "AREA_RAMP", "AREA_NONE", "AREA_RAMP_CARBON", "AREAS",
    _stopsFn + (blk.match(new RegExp("function " + name + "\\(mode(?:, when)?\\) \\{[\\s\\S]*?\\n    \\}")) || [""])[0] + "; return " + name + ";")(
    { movements: [50, 100, 200], carbon: [50, 100, 200] }, ramp, AREA_NONE, rampC, { data: data });
  const fillExpr = mkArea("areaFillExpr", null);
  const fm = fillExpr("movements"), fc = fillExpr("carbon");
  ok("⭐ council carbon: the carbon fill steps through the orange ramp, the movements fill through the blue",
     JSON.stringify(fc.slice(4).filter((x, i) => i % 2 === 0)) === JSON.stringify(rampC)
     && JSON.stringify(fm.slice(4).filter((x, i) => i % 2 === 0)) === JSON.stringify(ramp));
  const stops = e => e.slice(3).filter((x, i) => i % 2 === 0);
  ok("⭐ §2.2b: a Mapbox step on FIXED literal stops in ascending order, the neutral below the first",
     fm[0] === "step" && JSON.stringify(fm[1]) === '["get","v"]' && fm[2] === AREA_NONE
     // REVERSED 9 Nov 2026 (2.1-11b question B): the movements default (50 / 100 / 200 visits) reads ×2 under 2 movements a visit
     && JSON.stringify(stops(fm)) === "[0.01,100,200,400]" && JSON.stringify(stops(fc)) === "[0.01,50,100,200]"
     && JSON.stringify(fm.slice(4).filter((x, i) => i % 2 === 0)) === JSON.stringify(ramp), JSON.stringify(fm));
  ok("§2.2b: the stops are literals in the source, not worked out from the data (no max, no quantiles)",
     /const AREA_STOPS = \{ movements: \[50, 100, 200\], carbon: \[50, 100, 200\] \};/.test(blk)
     && !/Math\.max\(|quantile|percentile/.test(blk.slice(blk.indexOf("function areaFillExpr"), blk.indexOf("function areaFigureText"))));
  ok("§2.2b: the fill is drawn UNDER every layer of ours (routes, sites, zones), so the routes stay on top",
     /map\.addLayer\(\{ id: 'area-fill', type: 'fill'[\s\S]*?\}, before\);/.test(blk) && /const before = areaBeforeId\(\), labelBefore = areaLabelBeforeId\(\);/.test(blk)   /* NARROWED 27 Oct 2026: the same line now also finds the cards' place (areaLabelBeforeId) */
     && /'routes-source'/.test(blk.slice(blk.indexOf("function areaBeforeId"), blk.indexOf("function ensureAreaLayers"))));
  ok("§2.2b: a fill, an outline and a label per district; the county a dashed outline of its own",
     /id: 'area-fill', type: 'fill'/.test(blk) && /id: 'area-outline', type: 'line'/.test(blk)
     && /id: 'area-label', type: 'symbol'/.test(blk) && /id: 'area-county-outline', type: 'line'/.test(blk)
     && /filter: \['==', \['get', 'tier'\], 'county'\]/.test(blk) && /'line-dasharray': \[3, 2\]/.test(blk));
  // NARROWED 16 Oct 2026 (V3, the user: the label improvements on the council view): the label is a card now - white,
  // edged in the colouring's hue, so no halo - and 14 px is still the floor at every zoom; the figure is larger
  // NARROWED 19 Oct 2026 (the user: map controls, council view and labels) ("labels too big, reduce by ~35 %"): 13 px (the floor since decision 4,
  // 17 Oct) at every zoom, the figure 1.08 times that (14 px); were 14-16 px and 1.35 times
  ok("§2.2b: the label is 13 px (the floor) on a white card, the figure 1.08 times that",
     /const AREA_LABEL_SIZE = 13, AREA_FIG_SCALE = 1\.08;/.test(blk) && /'text-size': AREA_LABEL_SIZE, 'text-max-width': 20,/.test(blk)
     && !/'text-size': \['interpolate', \['linear'\], \['zoom'\], 9, 14, 12, 16\]/.test(blk) && /'icon-text-fit-padding': \[1, 5, 1, 5\]/.test(blk)
     && /const AREA_LABEL_PAINT = \{ 'text-color': AREA_INK, 'text-halo-width': 0 \};/.test(blk)
     && /'icon-text-fit': 'both'/.test(blk) && !/'font-scale': 0\.\d/.test(blk));
  ok("§2.2b: the colour-by switch has two modes, movements first (D27: movements first, carbon second)",
     // REVERSED 9 Nov 2026 (v2.1 2.1-11b: each leg counts where it runs, in the organisation's count, 2 movements a visit by default)
     /mode: 'movements'/.test(blk) && /\[\['movements', CW\(\)\.label\], \['carbon', 't CO(?:₂|\\u2082)e this month'\]\]/.test(blk)
     && /function setAreaMode\(mode\)/.test(blk));
  // the legend, as the page builds it
  const legend = mkArea("areaLegendHTML", null);
  const lgM = legend("movements", "Oct 2026"), lgC = legend("carbon", "Oct 2026");
  // REVERSED 9 Nov 2026 (v2.1 2.1-11b: each leg counts where it runs, in the organisation's count, 2 movements a visit by default): the default bands read ×2 (50 / 100 / 200 visits = 100 / 200 / 400 movements)
  ok("⭐ §2.2b: the legend row per mode — movements on the roads inside, five rows (four blues and the neutral)",
     lgM.includes("Lorry movements a day on the roads inside") && (lgM.match(/class="area-lg"/g) || []).length === 5
     && lgM.includes("under 100") && lgM.includes("400 and over") && lgM.includes("no approved route") && !lgM.includes("laden route")
     && ramp.every(c => lgM.includes(c)), lgM);
  ok("⭐ §2.2b: ...and carbon titled with the month and the split, in t (never kg per tonne)",
     lgC.includes("t CO₂e in Oct 2026, split by the km inside each district") && lgC.includes("200 t and over")
     && lgC.includes("under 50 t") && !/\bkg\b|per tonne/.test(lgC) && rampC.every(c => lgC.includes(c)) && !ramp.some(c => lgC.includes(c)), lgC);
  // 13 Oct 2026 (W12): the scheme's bands, sent with the areas (config.council_breaks), paint the fill and word the legend
  const typed = { stops: { movements: [50, 100, 200], carbon: [20, 50, 100] } };
  const fcT = mkArea("areaFillExpr", typed)("carbon"), lgT = mkArea("areaLegendHTML", typed)("carbon", "Oct 2026");
  ok("⭐ W12: the scheme's typed carbon bands (20 / 50 / 100 t, sent with the areas) paint the fill and word the legend",
     JSON.stringify(stops(fcT)) === "[0.01,20,50,100]" && lgT.includes("under 20 t") && lgT.includes("20 – 49 t")
     && lgT.includes("50 – 99 t") && lgT.includes("100 t and over") && !lgT.includes("200 t"), lgT);
  ok("W12: ...the movements keep their own bands (only carbon was typed)",
     JSON.stringify(stops(mkArea("areaFillExpr", typed)("movements"))) === "[0.01,50,100,200]");
  const badSets = [{ stops: { carbon: [100, 50, 20] } }, { stops: { carbon: [0, 1, 2] } }, { stops: { carbon: [1.5, 2, 3] } },
                   { stops: { carbon: [1, 2] } }, { stops: { carbon: "20,50,100" } }, { stops: null }, {}];
  ok("🔴 W12: bands that are not three rising whole numbers are never painted; the map falls back to AREA_STOPS",
     badSets.every(d => JSON.stringify(stops(mkArea("areaFillExpr", d)("carbon"))) === "[0.01,50,100,200]"));
  ok("⭐ W12: the join carries the bands from the month's figures, else from the shapes (read once a page)",
     /out\.stops = \(figs && figs\.stops\) \|\| \(shapes && shapes\.stops\) \|\| null;/.test(blk)
     && /const s = areaStops\(mode\);/.test(blk) && /const s = areaStops\(mode\), t = mode === 'carbon' \? ' t' : '';/.test(blk));
  ok("🔴 W12: the old fixed read is gone from the fill and the legend (AREA_STOPS is only areaStops' fallback)",
     // NARROWED 9 Nov 2026 (2.1-11b question B): the fallback's movements bands are visits, read in the organisation's count
     !/AREA_STOPS\[mode\]/.test(blk.replace("return ok ? s : (mode === 'carbon' ? AREA_STOPS.carbon : AREA_STOPS.movements.map(x => x * PV()));", ""))
     && blk.includes("return ok ? s : (mode === 'carbon' ? AREA_STOPS.carbon : AREA_STOPS.movements.map(x => x * PV()));"));
  // the attribution: the source carries the dataset's licence lines; the group prints them
  const seedTxt = fs.readFileSync(path.join(ROOT, "backend", "data", "areas_demo.geojson"), "utf8");
  const seed = JSON.parse(seedTxt);
  ok("⭐ §2.2b: the seed's two licence lines, word for word (ONS licence page)",
     JSON.stringify(seed.attribution) === JSON.stringify([
       "Source: Office for National Statistics licensed under the Open Government Licence v.3.0",
       "Contains OS data © Crown copyright and database right 2026"]), JSON.stringify(seed.attribution));
  ok("⭐ §2.2b: the map prints the lines the server sends: on the source's attribution (beside Mapbox's) and in the group",
     /attribution: \(AREAS\.data\.attribution \|\| \[\]\)\.join\(' (?:·|\\u00b7) '\)/.test(blk)
     && /if \(at\) at\.textContent = \(j\.attribution \|\| \[\]\)\.join\(' (?:·|\\u00b7) '\);/.test(blk)
     && /<div class="area-note" id="area-attribution"><\/div>/.test(html));
  ok("🔴 §2.2b: ...and never a hard-coded dataset's lines (another tenant's boundaries must not be credited to ONS)",
     !/Office for National Statistics|Crown copyright/.test(code.replace(/function osCredit\(year\) \{[^\n]*\}/, "")));   // NARROWED 28 Oct 2026 (8b): OS's own credit for OS's own map, osCredit(), is the one place the words appear
  // the card, as the page builds it
  // 24 Nov 2026 (John's "Yes, both", the A2 addition to card 7): the council card shares its in / out by the page's
  // wholeWords (section_select.share_whole's rule), which lives beside the road-load block
  const WHOLE_SRC = (html.match(/function wholeShare\(cells, total\) \{[\s\S]*?\n    \}\n    function wholeWords\(cells, total\) \{[\s\S]*?\n    \}/) || [""])[0];
  const card = new Function(WHOLE_SRC + "\n" + (blk.match(/function councilCardHTML\(a, payload, when\) \{[\s\S]*?\n    \}/) || [""])[0] + "; return councilCardHTML;")();   // NARROWED 24 Nov 2026: renamed
  const A = { area_id: "E07000131", name: "Harborough", tier: "district", tier_words: "local authority district",
              source: "ONS Local Authority Districts (May 2026) Boundaries UK BSC", highway_authority: "Leicestershire County Council",
              movements_per_day: 12.34, routes: ["R001", "R002"], return_only_routes: ["R009"], co2_t: 30.5, co2_t_per_day: 1.39,
              lorry_km: 12345.6, sites: ["Harborough Compound", "<b>x</b>"], sites_count: 2 };
  const P = { totals: { routes_with_volume: 18, co2_t: 482 }, carbon: { stamp: "Wayscope planning estimate, DESNZ 2026 basis, not Carbon Tool figures" } };
  const ch = card(A, P, "Oct 2026");
  ok("⭐ §2.2b: the per-council card: the name, the tier and the highway authority, movements with the rule, CO2e of the month's total",
     ch.includes("Harborough") && ch.includes("Local authority district") && ch.includes("highway authority: Leicestershire County Council")
     // REVERSED 9 Nov 2026 (v2.1 2.1-11b: each leg counts where it runs, in the organisation's count, 2 movements a visit by default)
     // REVERSED 24 Nov 2026 (John's "Yes, both", card 7's rule on the council card): whole movements, 12.34 reads 12 (it read 12.3)
     && ch.includes("Lorry movements a day") && ch.includes("<b>12</b>") && !ch.includes("<b>12.3</b>") && ch.includes("2 of the 18 routes with approved volume in Oct 2026 enter it laden")
     && ch.includes("1 more run back through it empty") && ch.includes("A lorry coming and going is 2 movements, as councils count them.")
     && !ch.includes("two-way")
     && ch.includes("30.5 t of 482 t") && ch.includes("split by the km inside") && ch.includes("Lorry-km in Oct 2026"), ch);
  {
    // 24 Nov 2026 (John's "Yes, both"): the council card's in and out are whole numbers that add up to its figure
    const W = new Function(WHOLE_SRC + "\nreturn { wholeShare, wholeWords };")();
    const io2 = card(Object.assign({}, A, { movements_per_day: 158.62, in_per_day: 81.4, out_per_day: 77.22 }), P, "Apr 2027");
    ok("⭐ card 7 (A2 addition): the council card reads whole movements and its in / out add up to them: 158.62 = 81.4 + 77.22 reads '159', '82 in, 77 out' (it read 158.6, 81.4 in, 77.2 out)",
       io2.includes("<b>159</b>") && io2.includes("82 in, 77 out · ") && !/\d\.\d in,/.test(io2), io2.slice(0, 400));
    const io3 = card(Object.assign({}, A, { movements_per_day: 1.4, in_per_day: 1.1, out_per_day: 0.3 }), P, "Apr 2027");
    ok("card 7 (A2 addition): ...a leg above nothing that reads 0 says 'under 1' (1.4 = 1.1 + 0.3: '1', '1 in, under 1 out')",
       io3.includes("<b>1</b>") && io3.includes("1 in, under 1 out · "), io3.slice(0, 400));
    const io4 = card(Object.assign({}, A, { movements_per_day: 0.6, in_per_day: 0.3, out_per_day: 0.3 }), P, "Apr 2027");
    ok("card 7 (A2 addition): ...a figure under one reads 'under 1', its legs 'under 1' each, never '1 in' under it",
       io4.includes("<b>under 1</b>") && io4.includes("under 1 in, under 1 out · "), io4.slice(0, 400));
    ok("⭐ card 7 (A2 addition): the page's wholeShare is section_select.share_whole: 59.56 + 59.56 reads 60 + 59; 1.8 + 0 + 0.3 + 0.3 reads 2, 0, 0, 0; adds up over 300 random rows",
       !!WHOLE_SRC && JSON.stringify(W.wholeShare([59.56, 59.56], 119.12)) === "[60,59]"
       && JSON.stringify(W.wholeShare([1.8, 0, 0.3, 0.3], 2.4)) === "[2,0,0,0]"
       && JSON.stringify(W.wholeShare([0.6, 0.6, 0.6], 1.8)) === "[1,1,0]"
       && JSON.stringify(W.wholeWords([0.3, 0.3], 0.6)) === '["under 1","under 1"]'
       && (() => { let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
                   for (let k = 0; k < 300; k++) { const c = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => Math.round(rnd() * 400) / 10);
                     const tot = c.reduce((a, b) => a + b, 0), t = W.wholeShare(c, tot);
                     if (t.reduce((a, b) => a + b, 0) !== Math.floor(tot + 0.5) || t.some((v, i) => Math.abs(v - c[i]) >= 1)) return false; }
                   return true; })(), JSON.stringify(W.wholeShare([59.56, 59.56], 119.12)));
  }
  ok("⭐🔴 24 Nov 2026 (found by card 7's build): a click on a council opens the council's own card; no function name is declared twice in the map page (a second global areaCardHTML() from 2.1-4 won, and a council click opened 'Selected area · Loading…')",
     (() => { const names = (html.match(/^ *function [A-Za-z0-9_$]+\(/gm) || []).map(x => x.trim());
              const seen = {}, twice = names.filter(n => (seen[n] = (seen[n] || 0) + 1) === 2); return twice.length === 0; })()
     && (html.match(/setHTML\(councilCardHTML\(a, AREAS\.data, when\)\)/g) || []).length === 2
     && !/setHTML\(areaCardHTML\(/.test(html), "");
  ok("§2.2b: ...the planning-estimate stamp from the server, and every name escaped",
     ch.includes(P.carbon.stamp) && ch.includes("&lt;b>x&lt;/b>") && !ch.includes("<b>x</b>"));
  ok("§2.2b: ...a carbon the server could not give reads 'no figure', never 0 t",
     card(Object.assign({}, A, { co2_t: null }), P, "Oct 2026").includes("<b>no figure</b>")
     && !card(Object.assign({}, A, { co2_t: null }), P, "Oct 2026").includes("<b>0 t"));
  ok("🔴 §2.2b: no team id in the card or the block (no team is named here at all)",
     !/\bIPT ?[1-6]\b|\bipt\b/i.test(blk) && !/IPT/.test(ch));
  ok("§2.2b: the card's click yields to a route, site or zone on top (queryRenderedFeatures over our GeoJSON layers)",
     /if \(above\.length\) return;/.test(blk) && /map\.on\('click', 'area-fill'/.test(blk) && /let AREA_CARD_WIRED = false;/.test(blk));
  ok("§2.2b: every figure is the server's — no working-day count, no division by days in the page",
     !/working_days|\b22\b|\/ ?wd\b/.test(blk));
  // REVERSED 12 Oct 2026 (Track C review): the areas show the month Road load and Carbon show (mapModeMonth) — never the
  // first month of an averaged Show-forecast span, nor the calendar month beside a bar that shows something else
  ok("§2.2b: the areas follow the ONE month on screen (mapModeMonth, the rule Road load and Carbon use), else no figure",
     /function areasMonth\(\) \{\s*return \(typeof mapModeMonth === 'function'\) \? mapModeMonth\(\) : null;\s*\}/.test(blk)
     && !/forecastWindow\(\)\[0\]|currentMonthIndex\(\)/.test(blk)
     && /if\(typeof refreshAreas==='function'\) refreshAreas\(\);/.test(code) && /if \(typeof refreshAreas === 'function'\) refreshAreas\(\);/.test(code)
     && /if \(m !== areasMonth\(\)\) return;/.test(blk));
  ok("§2.2b: off means off — no fetch while both boxes are clear (after the one probe that shows the group)",
     /if \(AREAS\.probed && !areaTierOn\('district'\) && !areaTierOn\('county'\)\) return;/.test(blk));
  ok("§2.2b: a basemap switch re-adds the layers from the cached month (style.load)",
     /if \(AREAS\.data\) \{ AREAS\.drawn = ''; ensureAreaLayers\(\); renderAreas\(\); \} else refreshAreas\(\);/.test(code));
  // the county tier (the highway authority's figure, D27's county/UA toggle): its own figure, its card, its label
  ok("⭐ §2.2b: the group carries the mockup's two sub-heads and the county's own figure on a line under its box",
     /<div class="area-legend-title area-sub" id="area-mode-title">Colour the districts by<\/div>\s*<div class="kpi-switch area-mode" id="area-mode"><\/div>/.test(group)
     && /<div class="area-legend-title area-sub">Highway authority<\/div>\s*<div class="control-item"><label><input type="checkbox" id="layer-areas-county"[^\n]*<\/div>\s*<div class="area-county-fig" id="area-county-fig"><\/div>/.test(group)
     // NARROWED 2 Dec 2026 (L4 T18, card 4): "reading…" while the month loads, and the figure names its month (when)
     && /if \(cf\) cf\.textContent = counties\.length === 1 \? areaRowFigure\(counties\[0\]\.name \+ ' (?:·|\\u00b7) ' \+ \(reading \? 'reading…' : areaFigureText\(counties\[0\], AREAS\.mode, when\)\)\)/.test(blk));
  ok("§2.2b: the colour-by switch belongs to the districts — hidden with their box, and the hidden attribute beats .kpi-switch's flex",
     /if \(sw\) sw\.hidden = !areaTierOn\('district'\);/.test(blk) && /if \(swT\) swT\.hidden = !areaTierOn\('district'\);/.test(blk)
     && /#council-group \[hidden\]\{ display:none; \}/.test(html));
  ok("🔴 §2.2b: a figure beside a district wraps inside the panel (Chrome, 12 Oct: '16 routes' ran off its edge)",
     /\.area-fig\{[^}]*text-align:right;[^}]*\}/.test(html) && !/\.area-fig\{[^}]*white-space:nowrap/.test(html)
     && /#area-district-rows \.control-item label\{ width:auto; flex:1 1 auto; min-width:0; \}/.test(html));
  {
    const rf = new Function((blk.match(/function areaRowFigure\(t\) \{[^\n]*\}/) || ["function areaRowFigure(){}"])[0] + "; return areaRowFigure;")();
    ok("§2.2b: ...and breaks only at its ' · ', never inside a figure ('130 t CO2e' stays whole)",
       rf("257 a day · 16 routes") === "257 a day · 16 routes" && rf("130 t CO₂e") === "130 t CO₂e"
       && /esc\(reading \? 'reading…' : areaRowFigure\(areaFigureText\(a, AREAS\.mode, ''\)\)\)/.test(blk));   // NARROWED 2 Dec 2026 (L4 T18, card 4): "reading…" while the month loads
  }
  ok("⭐ §2.2b: ONE label per area, on the server's label point (a polygon label repeats on every tile: Harborough twice in Chrome)",
     /if \(Array\.isArray\(a\.label_point\)\) feats\.push\(\{ type: 'Feature', geometry: \{ type: 'Point', coordinates: a\.label_point \}, properties: props \}\);/.test(blk)
     && /const labelPt = \['==', \['geometry-type'\], 'Point'\];/.test(blk)
     && /id: 'area-label', type: 'symbol', source: 'areas-source', filter: district\.concat\(\[labelPt\]\),/.test(blk)
     && /filter: \['all', \['==', \['get', 'tier'\], 'county'\], labelPt\],/.test(blk));
  {
    const af = new Function("areaFigureText", (blk.match(/function areaFeatures\(payload, mode, off, when\) \{[\s\S]*?\n    \}/) || [""])[0] + "; return areaFeatures;")(() => "x");
    const fc = af({ areas: [{ area_id: "A", name: "Alpha", tier: "district", movements_per_day: 3, geometry: { type: "Polygon", coordinates: [] }, label_point: [-0.9, 52.5] },
                            { area_id: "B", name: "Beta", tier: "district", movements_per_day: 0, geometry: { type: "Polygon", coordinates: [] } }] }, "movements", new Set(), "");
    ok("§2.2b: ...a polygon per area plus one point where the server gave one (none invented where it did not)",
       fc.features.length === 3 && fc.features.filter(f => f.geometry.type === "Point").length === 1
       && fc.features[1].geometry.coordinates[0] === -0.9 && fc.features[1].properties.label === "ALPHA\nx");
  }
  ok("§2.2b: the card leads with the figure the map is coloured by (carbon mode: CO2e first, as mockup 4's frame B)",
     /const carbonFirst = typeof AREAS !== 'undefined' && AREAS\.mode === 'carbon';/.test(blk) && /h \+= carbonFirst \? co \+ mv : mv \+ co;/.test(blk));
  ok("⭐ §2.2b: the county answers a click with its own card — a fill with no paint under it, on while its box is",
     /const AREA_COUNTY_LAYERS = \['area-county-outline', 'area-county-fill', 'area-county-label'\];/.test(blk)
     && /id: 'area-county-fill', type: 'fill', source: 'areas-source',\s*filter: \['==', \['get', 'tier'\], 'county'\],\s*layout: \{ visibility: cVis \}, paint: \{ 'fill-color': AREA_INK, 'fill-opacity': 0 \} \}, before\);/.test(blk)
     && /map\.on\('click', 'area-county-fill', \(e\) => \{[\s\S]*?setHTML\(councilCardHTML\(a, AREAS\.data, when\)\)/.test(blk));   // NARROWED 24 Nov 2026: renamed
  ok("🔴 §2.2b: ...but never over a district: a district (or a route, site or zone) under the click answers instead",
     /f\.layer\.id === 'area-fill' \|\| \(!String\(f\.layer\.id\)\.startsWith\('area-'\)[\s\S]*?if \(above\.length\) return;/.test(
       blk.slice(blk.indexOf("map.on('click', 'area-county-fill'"))));
  {
    const visFn = new Function("areaTierOn", "AREA_LAYERS", "AREA_COUNTY_LAYERS",
      (blk.match(/function areaVisibility\(\) \{[\s\S]*?\n    \}/) || [""])[0] + "; return areaVisibility;");
    const AL = ["area-fill", "area-outline", "area-label"], CL = ["area-county-outline", "area-county-fill", "area-county-label"];
    const vis = (d, c) => visFn(t => (t === "district" ? d : c), AL, CL)();
    const both = vis(true, true), cOnly = vis(false, true), dOnly = vis(true, false), none = vis(false, false);
    ok("⭐ §2.2b: which layer shows, from the two boxes: the county's label only while the districts are off",
       both["area-fill"] === "visible" && both["area-county-outline"] === "visible" && both["area-county-label"] === "none"
       && cOnly["area-fill"] === "none" && cOnly["area-county-fill"] === "visible" && cOnly["area-county-label"] === "visible"
       && dOnly["area-county-fill"] === "none" && dOnly["area-label"] === "visible"
       && Object.values(none).every(v => v === "none") && Object.keys(none).length === 6, JSON.stringify([both, cOnly]));
    ok("§2.2b: both boxes go through the one rule (toggleAreaTier and ensureAreaLayers read areaVisibility)",
       /const vis = areaVisibility\(\);\s*AREA_LAYERS\.concat\(AREA_COUNTY_LAYERS\)\.forEach\(l => toggleLayer\(l, vis\[l\] === 'visible'\)\);/.test(blk)
       && /const vis = areaVisibility\(\), dVis = vis\['area-fill'\], cVis = vis\['area-county-outline'\];/.test(blk)
       // NARROWED 16 Oct 2026 (V3): the county label's layout comes from areaLabelLayout(vis['area-county-label'])
       && /(visibility: |areaLabelLayout\()vis\['area-county-label'\]/.test(blk));
  }
  ok("⭐ §2.2b: the card counts the sites as the mockup does — '8 of 13' from the server's total",
     card(Object.assign({}, A, { sites_count: 8 }), { totals: { routes_with_volume: 18, co2_t: 482, sites: 13 } }, "Oct 2026").includes("<b>8 of 13</b>")
     && card(Object.assign({}, A, { sites_count: 8 }), { totals: { routes_with_volume: 18 } }, "Oct 2026").includes("<b>8</b>"));
  ok("§2.2b: an unticked district gets a legend row of its own ('layer off'), only while one is off",
     /\+ \(AREAS\.off\.size\s*\? '<div class="area-lg"><span class="area-sw" style="background:transparent; border:1px dashed ' \+ AREA_INK \+ '"><\/span>layer off \(unticked above\)<\/div>' : ''\)/.test(blk));
  // US spellings as words a person reads: Mapbox's own paint keys ('fill-color') and the page's class names
  // ('color-dot') are hyphenated identifiers, not wording, so a hyphen on either side is not a match
  ok("§2.2b: UK wording and none of the banned words in the block or the group",
     !/\b(truck|real[- ]time|live tracking|telematics|optimi[sz]e|predict|secure)\b/i.test(blk + group)
     && !/(?<!-)\b(color|center)\b(?!-)/i.test(blk + group));
  // the 14 px floor on every new rule
  const css = html.slice(html.indexOf("/* §2.2b / D27 (12 Oct 2026)"), html.indexOf(String.fromCharCode(10), html.indexOf(".area-cf{")));
  const sizes = (css.match(/font-size:(\d+(?:\.\d+)?)px/g) || []).map(s => parseFloat(s.replace(/[^\d.]/g, "")));
  ok("⭐ §2.2b: the 14 px floor on the new text (every font-size in the group's and the card's rules is 14 px or more)",
     sizes.length >= 8 && sizes.every(v => v >= 14), JSON.stringify(sizes));
  ok("🔴 §2.2b: ...including the group's heading and its two boxes, which the shared h3 (13 px) and .control-item (13.5 px) rules set below it (Chrome, 12 Oct)",
     /#council-group h3, #council-group \.control-item\{ font-size:14px; \}/.test(css));
}

// 12 Oct second fix pass: source pins for the conditions' timing and the 14 px floor on the row sentence
{
  const rtw = code.slice(code.indexOf("    function renderTimelineWarnings(m) {"), code.indexOf("    function buildConditions("));
  ok("⭐ the conditions wait on the closures and stockpiles only, never on the month's KPI fetch (a cold tick missed the pause)",
     rtw.length > 0 && /Promise\.all\(\[warnRestrictions\(\), warnPiles\(\)\]\)\.then/.test(rtw)
     && !/Promise\.all\(\[warnRestrictions\(\), warnPiles\(\), kpiFetchMonth/.test(code)
     && /kpiFetchMonth\(month\)\.catch\(\(\) => null\)\.then\(kp => \{\s*if \(!kp \|\| TL\.month !== month \|\| !TL\.on\) return;/.test(rtw));
  ok("the condition row's sentence is 14 px (new text; the row is 13 px)", /\.tl-warn \.what\{ color:var\(--muted\); font-size:14px; \}/.test(html));
  ok("F3: only a wrap over more than one month forgets the month Play was pressed on",
     /if\(wrap && lo !== hi\) TL\.startedOn = null;/.test(code) && !/if\(wrap\) TL\.startedOn = null;/.test(code));
}

// ===== 12 Oct 2026 (C1) — ROAD LOAD AND CARBON on the public map (review §2.2d map half, mockup 1; §2.2a, mockup 5) =====
// Every pin below fails on the base (d9e5cb1): none of these names, ids, layers or words existed there.
{
  const blkA = src.indexOf("    // ===== 12 Oct 2026 — ROAD LOAD AND CARBON");
  const blkB = src.indexOf("    // ===== end of road load and carbon =====");
  ok("C1: the road-load and carbon block is one contiguous slice", blkA > 0 && blkB > blkA);
  const blk = blkA > 0 && blkB > blkA ? src.slice(blkA, blkB) : "";
  // the block without its comments, for the source pins
  const blkCode = blk.split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");

  // ---- the controls: two checkboxes, off by default, under Forecast traffic volume ----
  // NARROWED 12 Oct 2026 (the user, evening: "toggle between carbon and volume"): the two checkboxes are ONE radio group,
  // Heat map: Off · Volume · Carbon; "Off" ships checked; the ids are kept so a shared link still opens on the same mode
  // REVERSED 24 Nov 2026 (John: "Yes, as recommended" to the route lines mockup, Q5): VOLUME ships checked (was Off), so a
  // month on screen opens on the amounts in colour; Off is still the first button and a link's own layers still win
  ok("⭐ C1: a 'Heat map' radio group — Off, Volume (checked), Carbon — sits in the forecast box; Carbon off by default (REVERSED 24 Nov 2026: Off was checked)",
     code.includes('<div class="heat-group" role="radiogroup" aria-labelledby="heat-label">')
     && code.includes('<label class="fc-toggle fc-mode"><input type="radio" name="heat-mode" id="heat-off" onchange="toggleHeatOff()"> Off</label>')
     // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): one segmented control (.heat-seg); the sub-lines moved behind the "i"
     && code.includes('<label class="fc-toggle fc-mode"><input type="radio" name="heat-mode" id="toggle-road-load" onchange="toggleRoadLoad()" checked> Volume</label>')
     && code.includes('<label class="fc-toggle fc-mode"><input type="radio" name="heat-mode" id="toggle-carbon" onchange="toggleCarbon()"> Carbon</label>')
     && /<div class="heat-seg">\s*<label class="fc-toggle fc-mode"><input type="radio" name="heat-mode" id="heat-off"/.test(code)
     && code.includes('<p><b>Volume</b>: <span id="heat-count-words">lorry movements a day</span>.</p><p><b>Carbon</b>: t CO₂e in the month.</p>')   // 9 Nov 2026 (2.1-11b)   // NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8)
     && !code.includes('<span class="mode-sub">')
     && !/type="checkbox" id="toggle-(road-load|carbon)"/.test(code) && !code.includes("> Road load</label>")
     && /id="toggle-road-load"[^>]*checked/.test(code) && !/id="toggle-carbon"[^>]*checked/.test(code) && !/id="heat-off"[^>]*checked/.test(code)
     && code.indexOf('id="toggle-road-load"') > code.indexOf('id="toggle-forecast"') && code.indexOf('id="toggle-carbon"') > code.indexOf('id="toggle-road-load"'));
  ok("heat map (12 Oct, evening): 'Off' re-draws without either mode and re-writes the shared link; the width legend's CSS is gone",
     code.includes("function toggleHeatOff(){\n        refreshMapModes();\n        if (typeof scheduleViewWrite === 'function') scheduleViewWrite();")
     && code.includes("if (off && off.checked !== !mode) off.checked = !mode;")
     && !html.includes(".ml-w{") && !code.includes("ml-w\"")
     && code.includes("const LINK_MODE_BOXES = ['toggle-road-load', 'toggle-carbon', 'toggle-forecast'];"));
  ok("C1: each mode has a legend box, hidden until its checkbox is ticked",
     code.includes('<div class="mode-legend" id="road-load-legend" hidden></div>') && code.includes('<div class="mode-legend" id="carbon-legend" hidden></div>'));
  ok("C1: the new notes and legends are 14 px (the floor for new text)",
     /\.mode-note\{ margin:6px 0 0; font-size:14px;/.test(html) && /\.mode-legend\{ margin:8px 0 2px; font-size:14px;/.test(html));

  // ---- road load: the fetch, per month, cached; the loaded leg (the endpoint's default) ----
  ok("⭐ C1: Road load reads /api/public/road-load for the month on screen, cached per month, one fetch in flight per month",
     blkCode.includes("RL.pending[m] = fetch(CONFIG.API_BASE + '/public/road-load?month=' + m)")
     && blkCode.includes("if (RL.cache[m]) return Promise.resolve(RL.cache[m]);")
     && blkCode.includes(".then(j => { RL.cache[m] = j; delete RL.error[m]; return j; })"));
  ok("C1: the loaded leg only — the page never asks for leg=return, so empties are never added to the figure",
     !/road-load\?[^'"]*leg=/.test(code) && !/leg=return/.test(code));
  ok("C1: the month is the playhead's (once the matrix is read), or the sidebar window when From = To; else none",
     blkCode.includes("if (typeof TL !== 'undefined' && TL.on) return TL.matrix ? TL.month : null;")
     && blkCode.includes("if (f > 0 && f === t) return f;"));

  // ---- road load: the source, the line, the label, the card ----
  // REVERSED 24 Nov 2026 (John, Q4 = Direction 2): the section's width is its band too, the SAME step on the same stops as
  // its colour (bandWidthExpr('rl_mv', rlStops()), the casing LINE_BAND_PAD wider); ROAD_LOAD_LINE_WIDTH / _CASING are gone
  // NARROWED 25 Nov 2026 (John: "all lines should be the same thickess"; 24 Nov reversed, 25 Nov restored: one width): the section is the forecast line's one width again
  ok("⭐ C1: a road-load SOURCE and a line layer coloured by two-way movements a day on FIXED, ascending stops (NARROWED 25 Nov 2026: one width, FORECAST_LINE_WIDTH on FORECAST_CASING_WIDTH)",
     blkCode.includes("map.addSource('road-load-source', { type: 'geojson'")
     && !blkCode.includes("ROAD_LOAD_STOPS") && !blkCode.includes("roadLoadWidth")
     && blkCode.includes("const VOLUME_STOPS = [10, 25, 50, 100];")
     && !code.includes("ROAD_LOAD_LINE_WIDTH") && !code.includes("ROAD_LOAD_CASING_WIDTH")
     && /id: 'road-load-line', type: 'line', source: 'road-load-source',[\s\S]{0,200}'line-width': FORECAST_LINE_WIDTH,/.test(blkCode)
     && /id: 'road-load-casing', type: 'line', source: 'road-load-source',[\s\S]{0,200}'line-width': FORECAST_CASING_WIDTH,/.test(blkCode)
     // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128), Q9: one width still; while a route is picked the others take the quiet width (rlMonthWidth)
     && blkCode.includes("map.setPaintProperty('road-load-line', 'line-width', rlMonthWidth(false));"));
  // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128): the shared sections are the route blue #0051C4 (Off) on a white edge, #141518 on a dark ground
  ok("⭐ C1: routes stay blue — the road-load line is the route blue under a white casing",
     // NARROWED 27 Nov 2026 (claude/route-line-spec): the pair is the route-line table's (RLSP.shared_section), today's pinned
     /id: 'road-load-line'[\s\S]{0,200}'line-color': RLSP\.shared_section\.color,/.test(htmlRaw)
     && /id: 'road-load-casing'[\s\S]{0,200}'line-color': RLSP\.shared_section\.casing,/.test(htmlRaw)
     && RLS.load("map").public_map.shared_section.color === "#0051C4" && RLS.load("map").public_map.shared_section.casing === "#FFFFFF"
     && RLS.load("map").public_map.shared_section.casing_dark === "#141518");
  // NARROWED 19 Oct 2026 (the user: map controls, council view and labels) ("labels too wordy and noisy — a small icon label with a legend"): the run's
  // label is its NUMBER on a badge with a two-way arrow (mv-badge), what it counts in the key; none under 1 a day
  ok("⭐ C1: ONE label per run with its OWN text expression (the number, on the arrow badge), never the per-route f_avg concat",
     blkCode.includes("const ROAD_LOAD_LABEL = ['get', 'rl_mv_text'];") && blkCode.includes("const ROAD_LOAD_BADGE_MIN = 1;")
     && !blkCode.includes("' two-way / day · '")
     // NARROWED 12 Oct 2026 (browser check): the label sits on its own point source, placed as a level point label;
     // the line-placed version ('line-center' on road-load-source) never rendered on bent roads
     && /id: 'road-load-labels', type: 'symbol', source: ROAD_LOAD_LABEL_SOURCE,\s*filter: \['>=', \['get', 'rl_mv'\], ROAD_LOAD_BADGE_MIN\],\s*layout: badgeLayout\(ROAD_LOAD_LABEL, 'mv-badge'\),/.test(blkCode)
     && blkCode.includes("return { 'symbol-placement': 'point', 'text-field': field, 'text-size': BADGE_TEXT_SIZE,")
     && !/\['get', 'f_avg'\]/.test(blkCode));
  ok("⭐ browser check 12 Oct: the run label is NOT placed along the line (Mapbox drops a line-placed label wherever the road bends past the text's angle)",
     !/id: 'road-load-labels'[\s\S]{0,200}'symbol-placement': 'line/.test(blkCode)
     && blkCode.includes("const ROAD_LOAD_LABEL_SOURCE = 'road-load-label-source';")
     && blkCode.includes("if (!map.getSource(ROAD_LOAD_LABEL_SOURCE)) map.addSource(ROAD_LOAD_LABEL_SOURCE, { type: 'geojson'")
     && blkCode.includes("if (map.getSource(ROAD_LOAD_LABEL_SOURCE)) map.removeSource(ROAD_LOAD_LABEL_SOURCE);")
     && blkCode.includes("if (lsrc) lsrc.setData({ type: 'FeatureCollection', features: roadLoadLabelPoints(feats) });"));
  // 12 Oct 2026 (night, live in the user's Chrome: 1 of 18 carbon labels drawn on real HERE routes)
  ok("⭐ live check 12 Oct: the carbon route label is a LEVEL point label at the route's middle, on its own source — never placed along the line",
     blkCode.includes("const CARBON_LABEL_SOURCE = 'carbon-label-source';")
     // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): the badge layout (point placement inside badgeLayout)
     && /id: CARBON_LABEL_LAYER, type: 'symbol', source: CARBON_LABEL_SOURCE, filter: carbonLabelFilter\(\),\s*layout: badgeLayout\(CARBON_ROUTE_LABEL, 'co2-badge'\),/.test(blkCode)
     && !/id: CARBON_LABEL_LAYER[\s\S]{0,300}'symbol-placement': 'line/.test(blkCode) && !/function badgeLayout[\s\S]{0,300}'symbol-placement': 'line/.test(blkCode)
     && blkCode.includes("const pt = runMidpoint(coords);")
     && blkCode.includes("if (co2) { ensureCarbonLabelLayer(); syncCarbonLabels(); }")
     && blkCode.includes("if (map.getSource(CARBON_LABEL_SOURCE)) map.removeSource(CARBON_LABEL_SOURCE);"));
  // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): a badge is a number, one line by nature (no text-max-width); still never forced over other labels
  ok("browser check 12 Oct: the run label keeps to one line and is never forced over other labels",
     /function badgeLayout\(field, image\) \{/.test(blkCode)
     && !/function badgeLayout[\s\S]{0,500}'text-allow-overlap': true/.test(blkCode) && !/id: 'road-load-labels'[\s\S]{0,400}'text-allow-overlap': true/.test(blkCode));
  // NARROWED 24 Nov 2026 (John, card 4b of the route lines mockup: "smaller and neater"): the two images are PLATES now
  // (plateBadgeImage: 16 px high, a 3 px corner, a grey edge), not 19 Oct's pills; drawn once, re-added, stretched in the middle
  ok("⭐ badges (19 Oct): the two plate images are drawn once, re-added after a basemap switch, stretch in the middle only (the corners, the arrow keep their shape) (NARROWED 24 Nov 2026)",
     blkCode.includes("function plateBadgeImage(edge, arrow) {") && blkCode.includes("function addPillBadges(m) {") && !blkCode.includes("function pillBadgeImage(")
     && blkCode.includes("[['mv-badge', BADGE_STYLE.mv.edge, true], ['co2-badge', BADGE_STYLE.co2.edge, false]]")
     // the text box of a 12 px number is about 14 px tall: 1 px above and below it makes the plate 16 px (measured in Chrome)
     && blkCode.includes("opts: { pixelRatio: R, stretchX: [[L, L + MID]], stretchY: [[6 * R, 10 * R]], content: [L, 1 * R, L + MID, H - 1 * R] }")
     && blkCode.includes("'icon-text-fit-padding': [0, 1, 0, 1]")
     && (blkCode.match(/try \{ addPillBadges\(map\); \} catch \(e\) \{\}/g) || []).length === 2);
  // the four count pins of review §2.2d, honoured (asserted above unchanged; these say WHY they still hold)
  ok("⭐ C1 (§2.2d's four count pins): the road-load layers use ROUND caps and joins and carry no dasharray at all",
     (blkCode.match(/layout: \{ 'line-cap': 'round', 'line-join': 'round' \}/g) || []).length === 2
     && !/'line-cap': 'butt'/.test(blkCode) && !/line-dasharray/.test(blkCode)
     && (code.match(/'line-cap': 'butt'/g) || []).length === 0   // NARROWED 28 Oct 2026 (task 0a): the rail core, the last butt cap, is gone
     && (code.match(/'line-dasharray': DASH_(CORE|CASING)/g) || []).length === 0);
  ok("C1: both lazy adders re-raise the marks (raiseMarks count is additive)",
     // NARROWED 16 Oct 2026 (D115): the flow is put back over the sections between the two
     // NARROWED 24 Nov 2026 (card 3): no flow to place between them now
     /map\.addLayer\(\{ id: 'road-load-labels'[\s\S]{0,400}wireRoadLoadPopup\(\);\s*raiseMarks\(\);/.test(blkCode)
     // NARROWED 12 Oct 2026 (night): the carbon label layer's definition is longer (point placement), so a wider window
     && /map\.addLayer\(\{ id: CARBON_LABEL_LAYER[\s\S]{0,700}raiseMarks\(\);/.test(blkCode)
     && (code.match(/raiseMarks\(\);/g) || []).length >= 11);   // 9 on the base, + the two new adders
  // NARROWED 29 Oct 2026 (the diversion edge): both lists also remove 'diversion-edge', after the labels
  // NARROWED 24 Nov 2026 (card 5, the usual road): + 'div-usual-x', 'div-usual', 'div-usual-casing' after the edge
  // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128), Q12: + the closure's end bars and its plate
  ok("⭐ C1: the road-load and carbon-label ids are in BOTH removal lists (Show forecast off, and closeTimeline)",
     // NARROWED 24 Nov 2026 (Q6): the forecast labels' id is gone from both lists; (card 3) and the lanes' 'forecast-flow'
     (code.match(/\['road-load-labels','road-load-line','road-load-casing','carbon-route-labels','diversion-edge','div-plate','div-usual-ends','div-usual-x','div-usual','div-usual-casing','forecast-layer','forecast-casing','forecast-flow-light','forecast-cap-badge','forecast-casing-hair','road-load-casing-hair'\]\.forEach\(l\s?=>\s?\{ if\(map\.getLayer\(l\)\) map\.removeLayer\(l\); \}\);/g) || []).length === 2);   /* NARROWED 28 Nov 2026 (build S1, the independent review): + the two second edges (hairlines) */
  ok("⭐ C1: re-added on style.load (setStyle drops every source and layer): the handler calls refreshMapModes() after the month re-render",
     (() => { const a = code.indexOf("map.on('style.load', async () => {"); const b = code.indexOf("let ALIGNMENT_POPUP_WIRED");
              const sl = a > 0 && b > a ? code.slice(a, b) : "";
              return sl.indexOf("if (typeof refreshMapModes === 'function') refreshMapModes();") > sl.indexOf("renderMonthFrame(TL.month); renderTimelineWarnings(TL.month);"); })()
     // NARROWED 12 Oct 2026 (night): setTimelineExpanded now sits between the month frame and openTimeline
     && /if\(typeof refreshMapModes === 'function'\) refreshMapModes\(\);\n    \}\n[^\n]*\n?    function setTimelineExpanded\(on\)\{/.test(code));
  ok("C1: every month on the playhead, the overlay switching off and closing the bar refresh the modes",
     /applyFilters\(\);\s*if\(typeof refreshMapModes === 'function'\) refreshMapModes\(\);[^\n]*\n    \}\n    function toggleTimeline/.test(code)
     && src.includes("if (typeof refreshMapModes === 'function') refreshMapModes();   // 12 Oct: Road load / Carbon follow\n                return;"));
  // REVERSED 24 Nov 2026 (Q6, card 4): there is no per-route figure label to hide any more (two figures still never show
  // for one road: the badges are the only figures on the lines, under Labels "All")
  ok("⭐ C1: the per-route forecast label is gone, and so is the switch that hid it (REVERSED 24 Nov 2026)",
     !blkCode.includes("'forecast-labels'") && !/setForecastLabelsVisible/.test(code));
  // 12 Oct 2026 (night, the user: By council "would be good to see by itself")
  // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128), Q12: + the closure's end bars and its plate
  ok("⭐ council view: while a By council box is ticked the routes are thin pale grey with no casing, flow dashes or cap badges, and the route labels hide",
     blkCode.includes("const COUNCIL_ROUTE_COLOR = '#A8A29E', COUNCIL_ROUTE_WIDTH = 2;")
     && blkCode.includes("const COUNCIL_QUIET_LAYERS = ['forecast-casing', 'forecast-flow-light', 'forecast-cap-badge', 'div-usual-casing', 'div-usual', 'div-usual-x', 'div-usual-ends', 'div-plate'];")   /* NARROWED 26 Nov 2026 (card 5): + the usual road */   // NARROWED 28 Oct 2026 (8d): + the light's dots layer; NARROWED 24 Nov 2026 (card 3): the lane layer is gone
     && blkCode.includes("COUNCIL_QUIET_LAYERS.forEach(l => { if (map.getLayer(l)) map.setLayoutProperty(l, 'visibility', focus ? 'none' : 'visible'); });")
     && blkCode.includes("function councilFocus(){ return typeof areaTierOn === 'function' && (areaTierOn('district') || areaTierOn('county')); }"));
  ok("⭐ council view: ticking a council box turns the heat map Off; picking Volume or Carbon unticks the council boxes (one picture at a time); both write the link",
     code.includes("if (on) { const off = document.getElementById('heat-off'); if (off && !off.checked) { off.checked = true; if (typeof scheduleViewWrite === 'function') scheduleViewWrite(); } }")
     && src.includes("if (typeof refreshMapModes === 'function') refreshMapModes();\n    }\n    // one district at a time")
     && blkCode.includes("if (modeOn('toggle-road-load')) leaveCouncilView();") && blkCode.includes("if (modeOn('toggle-carbon')) leaveCouncilView();")
     && blkCode.includes("['district', 'county'].forEach(t => { const cb = document.getElementById('layer-areas-' + t); if (cb) cb.checked = false; });"));
  // REVERSED 12 Oct 2026 (night, the user: every other layer OFF, with the ability to tick layers back by hand): the
  // opacity fade is gone (a faded layer could not be brought back by its box); the boxes are unticked and remembered
  ok("⭐ council view: no opacity fade of the network any more; the first council box UNTICKS every other layer box (zone kinds left) and remembers them; the last unticked ticks them back",
     !code.includes("COUNCIL_FADE_LAYERS") && !code.includes("fadeNetworkForCouncil")
     && code.includes(`return [...document.querySelectorAll('input[type=checkbox][id^="layer-"], input[type=checkbox][id^="restr-"]')]`)
     && code.includes(".filter(cb => cb.id.indexOf('layer-areas-') !== 0 && cb.id.indexOf('layer-zone-') !== 0);")
     && code.includes("COUNCIL_SOLO.saved = boxes.filter(cb => cb.checked).map(cb => cb.id);")
     && code.includes("ids.forEach(id => { const cb = document.getElementById(id); if (cb) flip(cb, true); });")
     && code.includes("councilSolo(areaTierOn('district') || areaTierOn('county'));")
     && code.includes("cb.dispatchEvent(new Event('change', { bubbles: true }));"));
  ok("⭐ districts as blocks (mockup 4): fill 0.8 with a month, white 2.5 px borders between districts, the county's dashed ink line kept",
     code.includes("const AREA_FILL_OPACITY = 0.8;")
     && code.includes("paint: { 'line-color': '#FFFFFF', 'line-width': 2.5, 'line-opacity': 1 } }, before);")
     && /id: 'area-county-outline'[\s\S]{0,200}'line-color': AREA_INK, 'line-width': 2, 'line-dasharray': \[3, 2\]/.test(code));
  ok("council view: the By council group says what happens to the routes and the heat map while it is on",
     html.includes('<div class="area-note" id="area-focus-note" hidden>By council turns the other layers and the heat map off. Tick a layer to add it back. Untick By council to get your layers back.</div>')   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): shorter
     && code.includes("if (fn) fn.hidden = !(areaTierOn('district') || areaTierOn('county'));"));
  ok("⭐ C1: the section card lists the routes, their teams through teamText (never the raw id) and their shares; registered ONCE",
     blkCode.includes("rlEsc(teamText((sh.teams || []).join(', ')) || '—')")
     && !/\.ipt\b/.test(blkCode) && !/\bipt\b/.test(blkCode)
     && blkCode.includes("if (RL.wired) return;") && blkCode.includes("map.on('click', 'road-load-line', (e) => {")
     // REVERSED 9 Nov 2026 (v2.1 2.1-11b: the organisation's count, 2 movements a visit by default; a cap stays in visits): each leg counts where it runs
     && blkCode.includes("Loaded lorries in, empty ones out, each where it runs.") && !blkCode.includes("Loaded leg counted once"));
  ok("C1: a click on a shared section answers with the section card, not the route card underneath",
     code.includes("if(typeof roadLoadHitAt === 'function' && roadLoadHitAt(e.point)) return;"));
  ok("C1: the sidebar filters re-cut the cached month (no fetch) through applyForecastFilter",
     code.includes("if (typeof refreshMapModeFilters === 'function') refreshMapModeFilters();"));

  // ---- carbon ----
  ok("⭐ C1 (D26): the carbon ramp is ONE hue, the plan blue, five steps light to dark — no orange, no rainbow",
     (() => {
       const m = /const CARBON_RAMP = \[([^\]]*)\];/.exec(blkCode);
       if (!m) return false;
       const hex = m[1].match(/#[0-9A-Fa-f]{6}/g) || [];
       const hsl = hex.map(h => { const r = parseInt(h.slice(1, 3), 16) / 255, g = parseInt(h.slice(3, 5), 16) / 255, b = parseInt(h.slice(5, 7), 16) / 255;
         const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let hu = 0;
         if (d) hu = mx === r ? 60 * (((g - b) / d) % 6) : mx === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
         return { h: (hu + 360) % 360, l: (mx + mn) / 2 }; });
       return hex.length === 5 && hsl.every(x => x.h >= 214 && x.h <= 220) && hsl.every((x, i) => i === 0 || x.l < hsl[i - 1].l);
     })()
     && !/#FF8C14/i.test(blk) && !/#F97316/i.test(blk));
  ok("⭐ C1: the stops are FIXED from the programme maximum (forecast-matrix co2_t), ascending, and the step takes them as literals",
     blkCode.includes("const CARBON_STEP_FRACTIONS = [0.2, 0.4, 0.6, 0.8];")
     // NARROWED 12 Oct 2026 (Track C review): the stops come through carbonScale — the route-month maximum for the routes,
     // the section-month maximum for the shared sections
     // NARROWED 12 Oct 2026 (evening): carbon paints the routes only, so always the route-month stops
     && blkCode.includes("const stops = carbonScale(false).stops;")
     && blkCode.includes("const max = mtx ? (sec ? mtx.sectionCo2Max : (mtx.co2Max || 0)) : 0;")
     && blkCode.includes("['step', ['to-number', ['get', prop], 0], c[0], s[0], c[1], s[1], c[2], s[2], c[3], s[3], c[4]],")
     && code.includes("const c = (rt.co2_t||{})[k];")
     && code.includes("Object.keys(byR).forEach(rid=>{ Object.keys(byR[rid].co2||{}).forEach(k=>{ if(byR[rid].co2[k] > co2Max) co2Max = byR[rid].co2[k]; }); });"));
  ok("C1: a route-month with no figure paints grey and is COUNTED, never a zero dressed as a figure",
     // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128): no figure is the ONE grey #7B7E85 (#8A8D93 on a dark ground, rlNoValue)
     blkCode.includes("const CARBON_NONE = '#7B7E85';") && code.includes("function rlNoValue(){ return netDark() ? '#8A8D93' : CARBON_NONE; }")
     && code.includes("if(c == null || j.co2_error) acc.co2Missing[k] = (acc.co2Missing[k]||0) + 1;")
     // REVERSED 12 Oct 2026 (wording review): the label on a DRAWN route with no figure says 'no carbon figure' - the
     // route is on the map, so 'no stored road route' contradicted it (and a failed carbon read is not that either)
     && blkCode.includes("'no carbon figure'") && !blkCode.includes("'no stored road route'"));
  // REVERSED 12 Oct 2026 (evening): one heat map at a time. Carbon paints the ROUTES only (a section's carbon is a length
  // share of a route, a different quantity on the same ramp); Volume paints the routes by f_avg AND the shared sections
  // by rl_mv on the same fixed stops. Colour only, one width (rule 1).
  // NARROWED 24 Nov 2026 (Q4, Direction 2): "one width" holds for the heat map Off only; on, the width is the colour's band
  // NARROWED 25 Nov 2026 (John: "all lines should be the same thickess"; 24 Nov reversed, 25 Nov restored: one width): one width in every mode again (the council view's thin grey aside)
  ok("⭐ heat map: Volume paints routes (f_avg) and shared sections (rl_mv) on the volume stops; Carbon paints the routes only; one width in every mode (NARROWED 25 Nov 2026)",
     // NARROWED 12 Oct 2026 (night): the council view (By council on) paints the routes thin and grey before either mode
     // NARROWED 27 Nov 2026 (claude/route-line-spec): the Off colour is the route-line table's (RLSP.month_line.color)
     // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128): the three paints in rlMonthPaint (Off the route blue by ground); the others thinner while a route is picked
     htmlRaw.includes("const paint = focus ? COUNCIL_ROUTE_COLOR : rlMonthPaint(m);")
     && htmlRaw.includes("return mode === 'volume' ? volumeColor('f_avg', ROUTE_VOLUME_STOPS) : mode === 'carbon' ? carbonColor('f_co2', carbonScale(false).stops) : rlMonthBlue();")
     && !blkCode.includes("bandW") && blkCode.includes("const caseW = FORECAST_CASING_WIDTH;")
     && blkCode.includes("map.setPaintProperty('forecast-layer', 'line-width', focus ? COUNCIL_ROUTE_WIDTH : rlMonthWidth(false));")
     // REVERSED 9 Nov 2026 (v2.1 2.1-11b: each leg counts where it runs, in the organisation's count, 2 movements a visit by default): the sections on the stops in the count (rlStops(): VOLUME_STOPS × PV())
     && blkCode.includes("map.setPaintProperty('road-load-line', 'line-color', volumeColor('rl_mv', rlStops()));")
     && !blkCode.includes("carbonColor('rl_co2'") && !blkCode.includes("paintRuns")
     // the two forecast addLayer sites keep the plan blue; carbon is a paint change, not a third forecast layer
     && (htmlRaw.match(/'line-color':\s?RLSP\.month_line\.color,/g) || []).length === 2);
  // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): the carbon badge reads "CO₂ 24" (one decimal under 10), the unit in the
  // key; a route with no figure gets NO badge (the filter), its grey line and the key say "no figure"
  ok("⭐ C1: the route label switches to the '… t CO₂e' badge in carbon mode (its own layer, on the loaded leg: one label per route)",
     // NARROWED 10 Nov 2026 (UI critique 18, wave 3 map card): the badge carries its unit, "6.8 t CO₂e" (was "CO₂ 6.8")
     blkCode.includes("['concat', ['case', ['>=', ['get', 'f_co2'], 10], ['to-string', ['round', ['get', 'f_co2']]], ['to-string', ['get', 'f_co2']]], ' t CO₂e'], ''];")
     && blkCode.includes("return ['all', forecastLayerFilter(), ['==', ['get', 'type'], 'Inbound Highway'], ['==', ['typeof', ['get', 'f_co2']], 'number']];")
     // NARROWED 12 Oct 2026 (evening): the sections are drawn in Volume only, so their label is always the volume one
     && blkCode.includes("map.setLayoutProperty('road-load-labels', 'text-field', ROAD_LOAD_LABEL);") && !code.includes("ROAD_LOAD_CARBON_LABEL"));
  ok("⭐ C1: the carbon legend is a stepped gradient with the note 'Approved plan only, average-laden factor on both legs, excludes N …'",
     // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128), Q11: the steps are the ground's list (rlBands), on a small dark tile on a dark ground
     blkCode.includes("'<div class=\"ml-steps' + (netDark() ? ' rl-tile' : '') + '\">' + rlBands().map(c => '<i style=\"background:' + c + '\"></i>').join('') + '</div>'")
     // NARROWED 12 Oct 2026 (browser check): the excluded-line clause is written only when a line is excluded; the demo
     // read "excludes 0 lines with no stored road route"
     // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): the note moved behind the heat map's "i" (#heat-info-more), word for word
     // REVERSED 10 Nov 2026 (live test finding 7): no "both legs" (the return journey rule, 8 Nov)
     && blkCode.includes("more = 'Approved plan only: loaded journeys and the scheme’s share of the empty return. A colour means the same tonnes every month.' +")
     && !blkCode.includes("Approved plan only, both legs")   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): shorter; the stops rule is in T10
     && blkCode.includes("if (moreEl && moreEl.innerHTML !== more) moreEl.innerHTML = more;")
     && blkCode.includes("(miss ? '<div class=\"ml-foot\">Leaves out ' + miss + ' line' + (miss === 1 ? '' : 's') + ' not routed yet.</div>' : '')")
     && !blkCode.includes("on both legs, excludes ' + miss")
     // NARROWED 12 Oct 2026 (Track C review): the legend names the maximum used, route-month or section-month
     // NARROWED 22 Oct 2026 (words sweep): the note no longer names the maximum (T10 does); the exclusion stays in the legend foot
     && !blkCode.includes("'. Stops are fixed from the programme\\'s largest ' + sc.what + ' ('"));
  ok("browser check 12 Oct: on the desktop bar the conditions pill wraps inside 300 px (at 1280 px it covered the last figure card by 91 px)",
     /@media \(min-width:1024px\)\{ #kpi-conditions\{ flex-wrap:wrap; max-width:300px; flex-shrink:0;/.test(html)
     && html.includes(".cond-part{ display:inline-flex; align-items:center; gap:8px; white-space:nowrap; }")
     && code.includes("const part = (lvl, n, noun) => (n ? `<span class=\"cond-part\"><span class=\"cond-dot ${lvl}\"></span>")
     && code.includes("+ (c.cap ? `<span class=\"cond-part\"><span class=\"cond-dot warn\"></span>"));
  ok("browser check 12 Oct: while the timeline bar is open the map's attribution (with the ONS / OS licence lines) rides above it on the desktop",
     /@media \(min-width:768px\)\{\s*body\.timeline-on \.mapboxgl-ctrl-bottom-left, body\.timeline-on \.mapboxgl-ctrl-bottom-right\{ bottom:var\(--tl-foot, 0px\); \}/.test(html)
     && code.includes("document.body.classList.toggle('timeline-on', open);")
     && code.includes("const h = open ? Math.round((bar.offsetHeight || 0) + 18 + 8) : 0;")
     && code.includes("window.addEventListener('resize', syncTimelineFoot);")
     && (code.match(/bar\.style\.display='(flex|none)';\n        syncTimelineFoot\(\);/g) || []).length === 2);
  ok("⭐ browser check 12 Oct (phone): the section click opens the sheet card on the phone shell and the map popup only above it",
     code.includes("if (typeof isPhoneShell === 'function' && isPhoneShell() && typeof openRunCard === 'function') { openRunCard(run.id); return; }\n            new mapboxgl.Popup({ offset: 10, maxWidth: '360px' })")
     // NARROWED 13 Oct 2026 (lorry limits): the sheet's card dispatch gained a third kind ('limit:'); a section ('run:')
     // still opens its run card and anything else the route card
     // NARROWED 10 Nov 2026 (2.1-4): the road ('road') and area ('area') cards come first in the dispatch
     && /const sc = String\(SHEET\.card\);\s*box\.innerHTML = sc === 'road' \? roadCardHTML\(\)[^\n]*\n\s*: sc === 'area' \? areaCardHTML\(\)[^\n]*\n\s*: sc\.indexOf\('run:'\) === 0 \? runCardHTML\(sc\.slice\(4\)\)\s*: sc\.indexOf\('limit:'\) === 0 \? limitSheetHTML\(sc\.slice\(6\)\)\s*: routeCardHTML\(SHEET\.card\);/.test(code));
  ok("⭐ browser check 12 Oct (phone): a near-miss tap is answered — exact hits and other clickable layers keep their own click, then a section, then a route",
     code.includes("if ((runL.length || routeL.length) && map.queryRenderedFeatures(e.point, { layers: runL.concat(routeL) }).length) return;")
     && code.includes("if (typeof clickableAt === 'function' && clickableAt(e.point)) return;")
     // NARROWED 10 Nov 2026 (2.1-4, Q9): a near tap on a section or a route opens the ROAD card first; the run / route cards
     // stay as the fall-back when the road card's block is absent
     && /const runs = runL\.length \? map\.queryRenderedFeatures\(box, \{ layers: runL \}\) : \[\];[\s\S]{0,700}if \(\(runs\.length \|\| rid\) && typeof openRoadCard === 'function'\) \{[\s\S]{0,260}openRoadCard\(\{ lngLat: c, point: map\.project\(c\) \}, rid\); return;\s*\}\s*if \(!phone\) return;\s*if \(runs\.length\) \{ openRunCard\(runs\[0\]\.properties\.id\); return; \}/.test(code)
     && code.includes("if (map && typeof map.on === 'function') map.on('click', phoneTapNear);")
     // NARROWED 10 Nov 2026 (road card polish, Q6): the near click runs on a computer too (6 px, the road card only); a phone
     // keeps its 10 px and falls back to its sheet cards
     && /function phoneTapNear\(e\) \{\s*if \(!e \|\| !e\.point\) return;\s*const phone = isPhoneShell\(\), slop = phone \? TAP_SLOP : CLICK_SLOP;/.test(code)
     && code.includes("if (!phone) return;\n            if (runs.length) { openRunCard(runs[0].properties.id); return; }"));
  {
    const a = html.indexOf("#month-text{ width:100%; border-left:none; z-index:29; }");
    const mq = a > 0 ? html.lastIndexOf("@media", a) : -1;
    const blockCss = a > 0 ? html.slice(a, html.indexOf("\n        }", a)) : "";
    ok("browser check 12 Oct (phone): the text view fits 390 px (number headings wrap, 4 px cell padding) and the Guide button gives way to its close button",
       mq > 0 && /@media \(max-width:767px\)/.test(html.slice(mq, mq + 40))
       && blockCss.includes("table.mt-table th, table.mt-table td{ padding:7px 4px; }")
       && blockCss.includes("table.mt-table th.num{ white-space:normal; }")
       && blockCss.includes(".mt-body{ padding:12px 14px 18px; }")
       && blockCss.includes("body.month-text-open #guide-btn{ display:none; }"), html.slice(mq, mq + 40));
  }
  ok("browser check 12 Oct: a junction stub is drawn but not labelled (12 of 47 demo runs were 19 to 181 m)",
     blkCode.includes("const ROAD_LOAD_LABEL_MIN_KM = 0.2;")
     && blkCode.includes("properties: { id: r.id, rl_km: (r.length_km == null ? null : Number(r.length_km)),")
     && blkCode.includes("return feats.filter(f => f.properties.rl_km == null || f.properties.rl_km >= ROAD_LOAD_LABEL_MIN_KM)"));
  ok("C1: f_co2 is stamped on BOTH legs (both colour) and the excluded-line count sums the routes the filters pass, once each",
     /src\._data\.features\.forEach\(f => \{[\s\S]{0,500}if \(f\.properties\.f_co2 !== c\) \{ f\.properties\.f_co2 = c; changed = true; \}/.test(blkCode)
     && !/f\.properties\.type === 'Inbound Highway'/.test(blkCode.slice(blkCode.indexOf("function stampCarbon"), blkCode.indexOf("function carbonMissingLines"))));
  // ---- the drawer: one carbon number, the server's ----
  ok("⭐ C1: the drawer reads the server's co2_t for the sidebar window and works out no carbon of its own (no factor read)",
     (() => { const a = code.indexOf("async function openRouteAnalysis(routeId){"), b = code.indexOf("async function openForecastDetail(){");   // since A2 (the colour key the slice ended at is gone)
              const d = a > 0 && b > a ? code.slice(a, b) : "";
              // NARROWED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A1 "This route"; John's "Yes, option A"): no matrix read
              // at all; the server's co2_t per line and month comes with the month figures the page already holds
              return !/fetchMatrix\(/.test(d) && d.includes("await kpiFetchAll();") && d.includes("co2 += Number(l.co2_t); baked += q;")
                     && !/vehicle_emissions_kg_co2e_per_km/.test(d) && !/round\s*\*\s*em/.test(d) && !/\*\s*emis/.test(d); })());
  // ---- the product rules ----
  ok("C1: no literal working-day divisor in the block (the server's movements_per_day; never 22)", !/\b22\b/.test(blkCode));
  {
    const strings = (blkCode.match(/'[^'\n]*'/g) || []).join(" ");
    ok("C1: nothing a person reads in the block says truck, real-time, live tracking, telematics, AI, optimise, predict or secure",
       !/truck|real-time|live tracking|telematics|optimi[sz]e|predict|\bsecure\b/i.test(strings) && !/\bAI\b/.test(strings));
  }
  // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): the two label layers share badgeLayout at BADGE_TEXT_SIZE, 13 px (the floor
  // since decision 4, 17 Oct; was 14); no literal size under 13 anywhere in the block
  // REVERSED 24 Nov 2026 (John, card 4b: "please make smaller and neater"): the badges' number is 12 px, the app's floor for
  // a chip or a label (13 px is for sentences); no literal size under 12 in the block
  ok("C1: every new symbol layer is 12 px or more (the badges' one size; REVERSED 24 Nov 2026: was 13)",
     (blkCode.match(/'text-size': BADGE_TEXT_SIZE/g) || []).length === 1 && blkCode.includes("const BADGE_TEXT_SIZE = 12,")
     && !/'text-size': (1[0-2]|[0-9])\b/.test(blkCode));

  // ---- the block, run against a fake map and DOM ----
  const tA = src.indexOf("    const TEAM_LABELS = {};"), tB = src.indexOf("    // ===== The overlay package");
  ok("C1 sandbox: the teamText slice is found", tA > 0 && tB > tA);
  if (blk && tA > 0 && tB > tA) {
    let teamApi = null;
    try { teamApi = new Function("TEAM", src.slice(tA, tB) + "\nreturn { teamText, TEAM_LABELS };")("Team"); } catch (e) {}
    teamApi && (teamApi.TEAM_LABELS.IPT3 = "North Team", teamApi.TEAM_LABELS.IPT1 = "South Team");
    const mkMap = () => {
      const layers = {}, sources = {}, log = [];
      return { layers, sources, log,
        getLayer: id => layers[id], getSource: id => sources[id],
        addSource(id, spec) { sources[id] = { spec, _data: spec.data, setData(d) { this._data = d; log.push("setData:" + id); } }; },
        removeSource(id) { delete sources[id]; log.push("removeSource:" + id); },
        addLayer(spec) { if (layers[spec.id]) throw new Error("layer exists " + spec.id); layers[spec.id] = { spec, paint: Object.assign({}, spec.paint), layout: Object.assign({}, spec.layout), filter: spec.filter }; log.push("add:" + spec.id); },
        removeLayer(id) { delete layers[id]; log.push("remove:" + id); },
        setPaintProperty(id, k, v) { layers[id].paint[k] = v; }, setLayoutProperty(id, k, v) { layers[id].layout[k] = v; },
        setFilter(id, f) { layers[id].filter = f; },
        on(type, layer) { log.push("on:" + type + ":" + layer); }, queryRenderedFeatures: () => [], getCanvas: () => ({ style: {} }) };
    };
    const els = {};
    const el = id => els[id] || (els[id] = { id, checked: false, value: "", hidden: true, innerHTML: "" });
    const document = { getElementById: el };
    const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const monthLabel = i => names[(i - 1) % 12] + ' ' + (2026 + Math.floor((i - 1) / 12));
    const CONFIG = { API_BASE: "/api", COLORS: { brand: "#2563EB", forecast: "#3B82F6", forecastCasing: "#1F2024", brandDark: "#1F2024" } };
    const L = [[0, 0], [1, 1]];
    const a1_data = { features: [["R1", "Inbound Highway"], ["R1", "Outbound Highway"], ["R2", "Inbound Highway"], ["R2", "Outbound Highway"], ["R3", "Inbound Highway"]]
      .map(([rid, type]) => ({ geometry: { type: "LineString", coordinates: L }, properties: { route_id: rid, type, origin: "Q", dest: "C" } })) };
    let passFilter = () => true;
    const TL = { on: true, playing: false, month: 10, matrix: null };
    const fetches = [];
    let fetchImpl = url => { fetches.push(url); return Promise.resolve({ ok: true, json: () => Promise.resolve(RUNS[Number(/month=(\d+)/.exec(url)[1])] || { runs: [], notes: [] }) }); };
    let opened = 0;
    const RUNS = {
      10: { month: 10, notes: [], runs: [{ id: "S1", routes: ["R1", "R2"], movements_per_day: 46.27, co2_t: 3.21, length_km: 3.1, geometry: [[0, 0], [1, 1], [2, 2]],
              route_shares: [{ route_id: "R1", teams: ["IPT3"], movements_per_day: 22.1, co2_t: 2.0 }, { route_id: "R2", teams: ["South Team"], movements_per_day: 24.17, co2_t: 1.21 }] },
            { id: "S2", routes: ["R2", "R3"], movements_per_day: 0.4, co2_t: null, length_km: 1, geometry: [[0, 0], [1, 1]],
              route_shares: [{ route_id: "R2", teams: [], movements_per_day: 0.2, co2_t: null }, { route_id: "R3", teams: [], movements_per_day: 0.2, co2_t: null }] },
            { id: "S3", routes: ["R1", "R3"], movements_per_day: 5, co2_t: 1, length_km: 1, geometry: [[0, 0]], route_shares: [] }] },
      11: { month: 11, notes: ["Approved volume this month runs on no shared road section."], runs: [] } };
    let blkApi = null, blkErr = "";
    const fmap = mkMap();
    // 25 Nov 2026 (one width again): the band widths the sandbox was handed on 24 Nov are gone with them
    try {
      blkApi = new Function("document", "map", "TL", "CONFIG", "a1_data", "routePassesFilters", "monthLabel", "teamText", "fmtDist", "DU", "raiseMarks", "labelAnchor",
        "forecastLayerFilter", "FORECAST_LINE_WIDTH", "FORECAST_CASING_WIDTH", "fetch", "ensureTimelineMatrix", "openTimeline", "tlLoopBounds", "ROUTEINFO", "mapboxgl", "forecastWindow", "FLOW_LANES_SHOWN",
        // 28 Nov 2026 (build S1): the page's dark-ground test (outside this block) stubbed as a light ground
        "function netDark(){ return false; } function rlMonthWidth(c){ return c ? FORECAST_CASING_WIDTH : FORECAST_LINE_WIDTH; }\n" + blk + "\nreturn { RL, carbonStops, carbonColor, roadLoadFeatures, mapModeMonth, refreshMapModes, refreshMapModeFilters, toggleRoadLoad, toggleCarbon, stampCarbon, carbonMissingLines, roadLoadPopupHTML, renderModeLegends, CARBON_RAMP, CARBON_NONE, ROAD_LOAD_LABEL, runMidpoint, roadLoadLabelPoints, fmtTonnes, volumeColor, VOLUME_STOPS, heatMode, toggleHeatOff, carbonLabelPoints };")(
        document, fmap, TL, CONFIG, a1_data, p => passFilter(p), monthLabel, teamApi ? teamApi.teamText : (x => x), (k, d) => Number(k).toFixed(d), () => "km", () => {}, () => undefined,
        () => ["all"], "FLW", "FCW", url => fetchImpl(url), () => Promise.resolve(TL.matrix), () => { opened++; }, () => [9, 12],
        { r1: { origin: "Kilby Ridge Quarry", dest: "Harborough Compound" }, r2: { origin: "Northfield Quarry", dest: "Harborough Compound" } }, {},
        // merge with C3 (D14): the page's own forecastWindow — the matrix's span with volume; NARROWED 12 Oct 2026 (Track C
        // review): else no window (null), as the page now says
        () => (TL.matrix && TL.matrix.span) ? [TL.matrix.span[0], TL.matrix.span[1]] : null,
        false);   // 25 Nov 2026: the old lanes are not shown (FLOW_LANES_SHOWN, the flow block's switch)
    } catch (e) { blkErr = e.message; }
    ok("⭐ C1 sandbox: the road-load / carbon block runs against a fake map and DOM", !!blkApi && !!teamApi, blkErr);
    if (blkApi) {
      const mp = blkApi.runMidpoint;
      const near = (a, b) => !!a && Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
      ok("browser check 12 Oct: runMidpoint is half way by LENGTH, not the middle vertex (a 3 + 1 run's middle sits on the long leg)",
         near(mp([[0, 0], [0, 3], [0, 4]]), [0, 2]) && near(mp([[0, 0], [0, 1]]), [0, 0.5]) && near(mp([[5, 5]]), [5, 5])
         && mp([]) === null && near(mp([[1, 1], [1, 1]]), [1, 1]));
      ok("browser check 12 Oct: a figure above zero that rounds to nothing reads 'under 0.1 t', never '0 t'; a true zero stays '0 t'",
         blkApi.fmtTonnes(0.018) === "under 0.1 t" && blkApi.fmtTonnes(0.049) === "under 0.1 t" && blkApi.fmtTonnes(0.05) === "0.1 t"
         && blkApi.fmtTonnes(0) === "0 t" && blkApi.fmtTonnes(12.66) === "12.7 t" && blkApi.fmtTonnes(1234) === (1234).toLocaleString() + " t",
         [0.018, 0.05, 0, 1234].map(blkApi.fmtTonnes).join(" | "));
      const stub = km => ({ type: "Feature", geometry: { type: "LineString", coordinates: [[0, 0], [0, 1]] }, properties: { id: "x" + km, rl_km: km } });
      ok("browser check 12 Oct: runs under 0.2 km get no label point; 0.2 km and over, and a run with no length from the server, do",
         blkApi.roadLoadLabelPoints([stub(0.019), stub(0.199), stub(0.2), stub(3.1), stub(null)]).map(f => f.properties.id).join(",") === "x0.2,x3.1,xnull");
    }
    if (blkApi) {
      const B = blkApi;
      // the stops
      const asc = a => a.length === 4 && a.every((x, i) => i === 0 || x > a[i - 1]);
      ok("⭐ C1: carbonStops(55.5) is [11, 22, 33, 44] (two significant figures of 20/40/60/80 % of the programme maximum)",
         JSON.stringify(B.carbonStops(55.5)) === "[11,22,33,44]", JSON.stringify(B.carbonStops(55.5)));
      ok("⭐ C1: the stops are strictly ascending for any maximum, including none and tiny ones (Mapbox refuses others)",
         [0, null, 0.0004, 0.37, 1, 7.77, 99.9, 482, 12345.6].every(x => asc(B.carbonStops(x))),
         JSON.stringify([0, 0.0004, 0.37, 7.77].map(x => B.carbonStops(x))));
      const cc = B.carbonColor("f_co2", [11, 22, 33, 44]);
      ok("C1: the colour expression: a number steps through the five blues at the fixed stops, anything else is the grey 'no figure'",
         cc[0] === "case" && JSON.stringify(cc[1]) === JSON.stringify(["==", ["typeof", ["get", "f_co2"]], "number"])
         // REVERSED 11 Nov 2026 (card A-F2b): the five blues re-stepped; same band, new hex
         && JSON.stringify(cc[2]) === JSON.stringify(["step", ["to-number", ["get", "f_co2"], 0], "#72A7FF", 11, "#006AFD", 22, "#0051C4", 33, "#00388E", 44, "#00215B"])
         && cc[3] === B.CARBON_NONE);
      // the features: two overlapping routes, summed once
      const all = B.roadLoadFeatures(RUNS[10], null);
      const s1 = all.find(f => f.properties.id === "S1");
      ok("⭐ C1: two overlapping routes (22.1 + 24.17 a day) give ONE run of 46 two-way a day — their sum, never doubled — and '2 routes'",
         !!s1 && s1.properties.rl_mv === 46.27 && Math.abs(s1.properties.rl_mv - (22.1 + 24.17)) < 0.01
         && s1.properties.rl_mv_text === "46" && s1.properties.rl_routes_text === "2 routes" && s1.properties.rl_co2 === 3.2,
         JSON.stringify(s1 && s1.properties));
      ok("C1: a run under one a day reads 'under 1', a run with no carbon reads 'no carbon figure', a one-point run is not drawn",
         all.length === 2 && all[1].properties.rl_mv_text === "under 1" && all[1].properties.rl_co2 === null
         && all[1].properties.rl_co2_text === "no carbon figure");
      const one = B.roadLoadFeatures(RUNS[10], { R1: true });
      ok("C1: with the filters passing R1 only, the run carries R1's own share ('22 … 1 route') and the run R1 is not on disappears",
         one.length === 1 && one[0].properties.rl_mv_text === "22" && one[0].properties.rl_routes_text === "1 route" && one[0].properties.rl_co2 === 2);
      // the card: names, never ids
      const pop = B.roadLoadPopupHTML(RUNS[10].runs[0], 10, null);
      ok("⭐ C1: the section card lists both routes with origin → destination and team NAMES; no team id reaches it",
         pop.includes("R1") && pop.includes("R2") && pop.includes("Kilby Ridge Quarry → Harborough Compound") && pop.includes("North Team")
         // REVERSED 9 Nov 2026 (2.1-11b): the count's words; a reply with no in / out (this one) prints no split, never "0 in, 0 out"
         && pop.includes("South Team") && !/IPT\s*\d/i.test(pop) && pop.includes("46 lorry movements a day · 2 routes") && !pop.includes("0 in, 0 out")
         && pop.indexOf("R2") < pop.indexOf("R1"), pop.slice(0, 300));
      ok("C1: ...and names the routes on the section that the filters leave out", B.roadLoadPopupHTML(RUNS[10].runs[0], 10, { R1: true }).includes("outside the filters: R2"));
      // 24 Nov 2026 (John's "Yes, both", the A2 addition to card 7): the shared road section card's in / out add up to its
      // figure (they were rounded apart: 40.4 + 40.4 + ... could read 41 = 20 in, 20 out)
      const ioRun = { id: "S9", routes: ["R1", "R2"], movements_per_day: 40.8, in_per_day: 20.4, out_per_day: 20.4, co2_t: 1, length_km: 2,
                      geometry: [[0, 0], [0, 1]], route_shares: [{ route_id: "R1", teams: [], movements_per_day: 39.0, in_per_day: 19.5, out_per_day: 19.5, co2_t: 1 },
                                                              { route_id: "R2", teams: [], movements_per_day: 1.8, in_per_day: 0.9, out_per_day: 0.9, co2_t: null }] };
      const fio = B.roadLoadFeatures({ runs: [ioRun] }, null)[0];
      ok("⭐ card 7 (A2 addition): the shared road section's in / out add up to its figure: 40.8 = 20.4 + 20.4 reads '41', '21 in, 20 out' (rounded apart it read 20 in, 20 out)",
         !!fio && fio.properties.rl_mv_text === "41" && fio.properties.rl_in_text === "21" && fio.properties.rl_out_text === "20",
         JSON.stringify(fio && fio.properties));
      const pio = B.roadLoadPopupHTML(ioRun, 10, null);
      ok("card 7 (A2 addition): ...and each route's row too: 39 = 19.5 + 19.5 reads '20 in, 19 out'; 1.8 = 0.9 + 0.9 reads '1 in, 1 out' under '2'",
         /PV\(\) === 2/.test(B.roadLoadPopupHTML.toString()) && (pio.includes("20 in, 19 out") || !pio.includes(" in, ")) && !pio.includes("20 in, 20 out"), pio.slice(0, 600));
      ok("🔴 card 7 (A2 addition): no in / out on either card is rounded apart any more (rlN(rin), rlN(Number(sh.in_per_day)) and fmt(a.in_per_day, 1) are gone)",
         !/rlN\(rin\)|rlN\(rout\)|rlN\(Number\(sh\.in_per_day\)\)|fmt\(a\.in_per_day, 1\)|fmt\(a\.movements_per_day, 1\)/.test(html)
         && /wholeWords\(\[rin, rout\], mv\)/.test(html) && /wholeWords\(\[sh\.in_per_day, sh\.out_per_day\], mv\)/.test(html)
         && /wholeWords\(\[a\.in_per_day, a\.out_per_day\], amv\)/.test(html));
      // the month
      TL.on = true; TL.matrix = null;
      ok("C1: the bar open before its matrix is read is NO month (not the default January)", B.mapModeMonth() === null);
      // merged with C3 (D14), narrowed: From / To are gone, so the window is forecastWindow() (the span with volume)
      TL.on = false; el("toggle-forecast").checked = true; TL.matrix = { span: [10, 12] };
      ok("C1: Show forecast over three months is no month; a window of one month is that month (the span with volume, no From / To)",
         B.mapModeMonth() === null && (TL.matrix = { span: [10, 10] }, B.mapModeMonth() === 10));
      TL.matrix = null;
      ok("C1 (merge with C3): with no matrix there is no window, so no month", B.mapModeMonth() === null);
      el("toggle-forecast").checked = false;
      // a tick with no month opens the timeline
      el("toggle-road-load").checked = true; B.toggleRoadLoad();
      ok("C1: ticking Road load with no month on screen opens the timeline (it has the month)", opened === 1 && fetches.length === 0);
      // the timeline open on October
      TL.on = true; TL.month = 10;
      TL.matrix = { co2Max: 55.5, co2Error: null, byRoute: { r1: { route_id: "R1", co2: { "10": 47.34 }, co2Missing: {} }, r2: { route_id: "R2", co2: {}, co2Missing: { "10": 1 } }, r3: { route_id: "R3", co2: { "10": 5 }, co2Missing: { "10": 2 } } } };
      fmap.addSource("routes-source", { type: "geojson", data: a1_data });
      fmap.addLayer({ id: "forecast-casing", paint: { "line-color": "#1F2024", "line-width": "FCW" } });
      fmap.addLayer({ id: "forecast-layer", paint: { "line-color": "#3B82F6", "line-width": "FLW" } });
      fmap.addLayer({ id: "forecast-labels", layout: { "text-field": "f_avg concat" } });
      ASYNC_PINS.push((async () => {
        const flush = () => new Promise(r => setTimeout(r, 0));
        B.refreshMapModes(); await flush(); await flush();
        ok("⭐ C1: Road load on, October: one fetch of road-load?month=10, the source and three layers added (no per-route label to hide: REVERSED 24 Nov 2026)",
           JSON.stringify(fetches) === JSON.stringify(["/api/public/road-load?month=10"]) && !!fmap.layers["road-load-line"] && !!fmap.layers["road-load-casing"]
           // REVERSED 24 Nov 2026 (Q6): the page has no per-route label; the stand-in layer is never touched
           && !!fmap.layers["road-load-labels"] && fmap.layers["forecast-labels"].layout.visibility === undefined
           && fmap.sources["road-load-source"]._data.features.length === 2, JSON.stringify(fetches));
        {
          const lp = fmap.sources["road-load-label-source"] ? fmap.sources["road-load-label-source"]._data.features : [];
          ok("⭐ browser check 12 Oct: one label POINT per drawn run, at the run's middle by length, carrying the run's own figures",
             lp.length === 2 && lp.every(f => f.geometry.type === "Point")
             && Math.abs(lp[0].geometry.coordinates[0] - 1) < 1e-9 && Math.abs(lp[0].geometry.coordinates[1] - 1) < 1e-9
             && Math.abs(lp[1].geometry.coordinates[0] - 0.5) < 1e-9 && Math.abs(lp[1].geometry.coordinates[1] - 0.5) < 1e-9
             && lp[0].properties.rl_mv_text === "46" && lp[1].properties.rl_mv_text === "under 1"
             && fmap.layers["road-load-labels"].spec.source === "road-load-label-source", JSON.stringify(lp.map(f => f.geometry.coordinates)));
        }
        ok("C1: the card is wired once (click, enter, leave on road-load-line)",
           fmap.log.filter(x => x.startsWith("on:")).join(",") === "on:mouseenter:road-load-line,on:mouseleave:road-load-line,on:click:road-load-line");
        // NARROWED 12 Oct 2026 (evening): the legend is the five-step ramp on the fixed volume stops, not three widths
        ok("C1: the legend says the month, the five colour steps of the volume stops and the counting rule",
           // REVERSED 9 Nov 2026 (v2.1 2.1-11b: the organisation's count, 2 movements a visit by default; a cap stays in visits): the stretches' stops in movements (the visit stops × 2)
           el("road-load-legend").hidden === false && el("road-load-legend").innerHTML.includes("Volume · lorry movements a day in Oct 2026")
           // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED"), Q11: each band's row starts with a capital ("Under 20")
           && el("road-load-legend").innerHTML.includes("Under 20") && el("road-load-legend").innerHTML.includes("200 and over")
           && el("road-load-legend").innerHTML.includes("ml-steps") && !el("road-load-legend").innerHTML.includes("ml-w")
           // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): the counting rule is behind the heat map's "i" (#heat-info-more); the legend
           // carries the badge's key instead
           && !el("heat-info-more").innerHTML.includes("the loaded leg is counted once")   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): the counting rule is in T10
           && el("heat-info-more").innerHTML.includes("Where routes share a road, its colour shows their total.")
           // NARROWED 24 Nov 2026 (Q6, card 4): the badges' row only under Labels "All" (Few here: no row); checked with All below
           && !el("road-load-legend").innerHTML.includes("on that stretch</div>")
           && !el("road-load-legend").innerHTML.includes('<span class="mv-pill">') && !el("road-load-legend").innerHTML.includes("ml-foot"));
        // 24 Nov 2026 (Q6, card 4): with Labels "All" the badges are drawn and the key's badge row is back
        globalThis.LABELS = { mode: "all" }; B.renderModeLegends(10);
        ok("⭐ 24 Nov 2026 (Q6): Labels All — the Volume key has the badge row again",
           el("road-load-legend").innerHTML.includes("lorry movements a day on that stretch</div>") && el("road-load-legend").innerHTML.includes('<span class="mv-pill">'));
        delete globalThis.LABELS; B.renderModeLegends(10);
        {
          const fl0 = fmap.layers["forecast-layer"].paint, rl0 = fmap.layers["road-load-line"].paint;
          ok("⭐ heat map (Volume): the routes are painted by f_avg and the sections by rl_mv on the SAME five blues and stops [10, 25, 50, 100], one width (NARROWED 25 Nov 2026)",
         // REVERSED 11 Nov 2026 (card A-F2b): the five blues re-stepped; same band, new hex
             JSON.stringify(fl0["line-color"]) === JSON.stringify(["step", ["to-number", ["get", "f_avg"], 0], "#72A7FF", 10, "#006AFD", 25, "#0051C4", 50, "#00388E", 100, "#00215B"])
             // REVERSED 9 Nov 2026 (2.1-11b question B): the sections are in movements, on the stops × 2 (the same blues for the same lorries)
             && JSON.stringify(rl0["line-color"]) === JSON.stringify(B.volumeColor("rl_mv", [20, 50, 100, 200]))
             // NARROWED 16 Oct 2026 (D115): one width, 6 / 8.5 px (were 5 / 7.5), so the flow's lanes fit
             // REVERSED 24 Nov 2026 (John, Q4 = Direction 2): the width is a step on the SAME property and stops as the colour,
             // 3 / 4.5 / 6 / 8 / 10 px, the casing 2.4 px wider; the sections on their own stops (× 2); the first band's lanes go
             // NARROWED 25 Nov 2026 (John: "all lines should be the same thickess"; 24 Nov reversed, 25 Nov restored: one width): the routes and the sections are the forecast line's ONE width
             // (the sandbox's FORECAST_LINE_WIDTH "FLW" on FORECAST_CASING_WIDTH "FCW"), whatever the band
             && fl0["line-width"] === "FLW" && rl0["line-width"] === "FLW"
             && fmap.layers["forecast-casing"].paint["line-width"] === "FCW" && fmap.layers["road-load-casing"].paint["line-width"] === "FCW"
             && !fmap.layers["carbon-route-labels"] && B.heatMode() === "volume", JSON.stringify(fl0));
        }
        B.refreshMapModes(); await flush(); B.refreshMapModes(); await flush();
        ok("⭐ C1: the same month again is read from the cache — no second fetch, no second set of layers", fetches.length === 1);
        TL.month = 11; B.refreshMapModes(); await flush(); await flush();
        ok("⭐ C1: the next month on the playhead re-fetches (road-load?month=11) and the server's note reaches the legend",
           fetches[1] === "/api/public/road-load?month=11" && fmap.sources["road-load-source"]._data.features.length === 0
           // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): the server's note is behind the heat map's "i"
           && el("heat-info-more").innerHTML.includes("Approved volume this month runs on no shared road section."));
        TL.month = 10; B.refreshMapModes(); await flush();
        ok("C1: back to October: from the cache, the runs drawn again", fetches.length === 2 && fmap.sources["road-load-source"]._data.features.length === 2);
        // filters
        passFilter = p => p.route_id === "R1"; B.refreshMapModeFilters();
        ok("C1: a filter change re-cuts the cached month with no fetch", fetches.length === 2 && fmap.sources["road-load-source"]._data.features.length === 1
           && fmap.sources["road-load-source"]._data.features[0].properties.rl_mv_text === "22");
        ok("browser check 12 Oct: ...and the label points follow the same cut (one point, the filtered figure)",
           fmap.sources["road-load-label-source"]._data.features.length === 1
           && fmap.sources["road-load-label-source"]._data.features[0].properties.rl_mv_text === "22");
        passFilter = () => true; B.refreshMapModeFilters();
        // REVERSED 12 Oct 2026 (evening): Volume and Carbon are radio buttons — picking Carbon un-picks Volume (the browser
        // does it; the fake DOM is told). An old link with BOTH ticked is guarded: Volume wins.
        el("toggle-carbon").checked = true;
        ok("heat map: with both ids ticked (an old road-load.carbon link) the mode is Volume, never both", B.heatMode() === "volume");
        el("toggle-road-load").checked = false; B.toggleCarbon(); await flush(); await flush();
        ok("⭐ C1: picking Carbon takes the shared sections away and paints the ROUTES by f_co2 on the blue ramp, one width (NARROWED 25 Nov 2026)",
           !fmap.layers["road-load-line"] && !fmap.sources["road-load-source"]
           && fmap.layers["forecast-layer"].paint["line-color"][0] === "case" && fmap.layers["forecast-layer"].paint["line-color"][2][1][1][1] === "f_co2"
           // REVERSED 24 Nov 2026 (Q4): the width is a step on f_co2 at the carbon stops (was one width, 6 px)
           // NARROWED 25 Nov 2026 (John: "all lines should be the same thickess"; 24 Nov reversed, 25 Nov restored: one width): one width again, the forecast line's own
           && fmap.layers["forecast-layer"].paint["line-width"] === "FLW" && !!fmap.layers["carbon-route-labels"]
           && el("road-load-legend").hidden === true);
        // NARROWED 12 Oct 2026 (evening): per route (carbon never paints the shared sections now)
        ok("⭐ C1: the carbon legend: per route, the five ranges from the fixed stops, 'excludes 3 lines with no stored road route'",
           el("carbon-legend").hidden === false && el("carbon-legend").innerHTML.includes("Carbon · t CO₂e in Oct 2026, per route")
           // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED"), Q11: each band's row starts with a capital ("Under 11 t")
           && el("carbon-legend").innerHTML.includes("Under 11 t") && el("carbon-legend").innerHTML.includes("44 t and over")
           // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): the note is behind the heat map's "i"; the legend keeps the exclusion in
           // one line and the CO2 badge's key
           // REVERSED 10 Nov 2026 (live test finding 7): no "both legs"
           && el("heat-info-more").innerHTML.includes("Approved plan only: loaded journeys and the scheme’s share of the empty return. A colour means the same tonnes every month.")
           && !el("heat-info-more").innerHTML.includes("both legs")   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): shorter, "not routed yet"
           && !el("heat-info-more").innerHTML.includes("(55.5 t)") && el("carbon-legend").innerHTML.includes("Leaves out 3 lines not routed yet.")
           // NARROWED 10 Nov 2026 (UI critique 18): the key's pill carries the unit as the badges do; grey is also a route with nothing in the month
           // NARROWED 24 Nov 2026 (Q6, card 4): the pill's row only under Labels "All" (Few here); checked with All below
           && !el("carbon-legend").innerHTML.includes('<span class="co-pill">')
           && el("carbon-legend").innerHTML.includes('Nothing this month, or not routed yet'), el("carbon-legend").innerHTML.slice(0, 400));
        globalThis.LABELS = { mode: "all" }; B.renderModeLegends(10);
        ok("⭐ 24 Nov 2026 (Q6): Labels All — the Carbon key has the pill row again",
           el("carbon-legend").innerHTML.includes('<span class="co-pill">24 t CO₂e</span>from that route in the month'));
        delete globalThis.LABELS; B.renderModeLegends(10);
        // REVERSED 12 Oct 2026 (evening): carbon paints the routes only, so a section-month figure from the server never
        // sets the stops; the route-month maximum always does
        TL.matrix.sectionCo2Max = 9.1; B.refreshMapModes(); await flush();
        const rlc = fmap.layers["forecast-layer"].paint["line-color"][2];
        ok("⭐ heat map: Carbon's stops come from the largest ROUTE-month (55.5 t) even when the server sends a section-month (9.1 t)",
           JSON.stringify([rlc[3], rlc[5], rlc[7], rlc[9]]) === JSON.stringify(B.carbonStops(55.5))
           // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): the stops' note is behind the heat map's "i"
           && !el("heat-info-more").innerHTML.includes("section-month"),   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): the note no longer names the maximum; the stops still come from 55.5
           JSON.stringify(rlc) + " " + el("carbon-legend").innerHTML.slice(0, 200));
        delete TL.matrix.sectionCo2Max; B.refreshMapModes(); await flush();
        ok("Track C review: ...and with no section figure from the server, the route-month maximum, named as such",
           el("heat-info-more").innerHTML.includes("A colour means the same tonnes every month.")   // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): behind the "i"; NARROWED 22 Oct 2026 (words sweep): the maximum is no longer named
           && JSON.stringify(fmap.layers["forecast-layer"].paint["line-color"][2].filter((x, i) => i >= 3 && i % 2 === 1)) === JSON.stringify(B.carbonStops(55.5)));
        // road load off: the forecast routes carry the carbon
        el("toggle-road-load").checked = false; B.toggleRoadLoad(); await flush();
        const fl = fmap.layers["forecast-layer"].paint;
        // REVERSED 24 Nov 2026 (Q4, Direction 2): by the carbon band, the casing 2.4 px wider (was a fixed 6 / 8.5 px)
        // NARROWED 25 Nov 2026 (John: "all lines should be the same thickess"; 24 Nov reversed, 25 Nov restored: one width): one width again (FLW on FCW in the sandbox)
        ok("⭐ C1: Road load off, Carbon on: the road-load source and layers go, the FORECAST routes are painted by f_co2, one width (NARROWED 25 Nov 2026)",
           !fmap.layers["road-load-line"] && !fmap.sources["road-load-source"] && fl["line-color"][2][1][1][1] === "f_co2"
           && fl["line-width"] === "FLW" && fmap.layers["forecast-casing"].paint["line-width"] === "FCW");
        ok("browser check 12 Oct: Road load off removes the label-point source too", !fmap.sources["road-load-label-source"] && !fmap.layers["road-load-labels"]);
        ok("⭐ C1: ...the route label switches to t CO₂e (its own layer on the loaded leg) and the per-route figure label stays hidden",
           // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): a route with no carbon figure gets no badge
           !!fmap.layers["carbon-route-labels"] && JSON.stringify(fmap.layers["carbon-route-labels"].filter) === JSON.stringify(["all", ["all"], ["==", ["get", "type"], "Inbound Highway"], ["==", ["typeof", ["get", "f_co2"]], "number"]])
           && fmap.layers["forecast-labels"].layout.visibility === undefined);   // REVERSED 24 Nov 2026 (Q6): never touched
        const fco2 = a1_data.features.map(f => f.properties.route_id + "/" + f.properties.type.split(" ")[0] + "=" + f.properties.f_co2).join(",");
        ok("⭐ C1: f_co2 is the route's month figure on BOTH legs (rounded to 0.1 t); a route with no figure is null, never 0",
           fco2 === "R1/Inbound=47.3,R1/Outbound=47.3,R2/Inbound=null,R2/Outbound=null,R3/Inbound=5", fco2);
        ok("C1: the legend says per route now", el("carbon-legend").innerHTML.includes("per route</b>"));
        {
          // 12 Oct 2026 (night): the label points — one per route on the overlay, loaded leg only, at the middle by length
          const saved = a1_data.features.map(f => f.properties.is_forecast);
          a1_data.features.forEach(f => { f.properties.is_forecast = f.properties.route_id !== "R2"; });
          const pts = B.carbonLabelPoints();
          ok("⭐ live check 12 Oct: one carbon label point per route on the overlay (loaded leg only, none for a route off the overlay), at its middle, carrying f_co2",
             pts.length === 2 && pts.map(p => p.properties.route_id).join(",") === "R1,R3" && pts.every(p => p.geometry.type === "Point" && p.properties.type === "Inbound Highway")
             && Math.abs(pts[0].geometry.coordinates[0] - 0.5) < 1e-9 && Math.abs(pts[0].geometry.coordinates[1] - 0.5) < 1e-9
             && pts[0].properties.f_co2 === 47.3 && pts[1].properties.f_co2 === 5, JSON.stringify(pts.map(p => p.properties)));
          a1_data.features.forEach((f, i) => { f.properties.is_forecast = saved[i]; });
        }
        // 12 Oct 2026 (wording review): a CO2e figure a person reads carries the Carbon page's stamp, from the feed
        ok("⭐ wording: with no stamp in the feed the carbon legend prints none (never retyped on the page)",
           !el("carbon-legend").innerHTML.includes("Carbon Tool"));
        TL.matrix.carbonStamp = "Wayscope planning estimate, DESNZ 2026 basis, not Carbon Tool figures"; B.refreshMapModes(); await flush();
        ok("⭐ wording: the carbon legend ends with the Carbon page's stamp from forecast-matrix (carbon_stamp), word for word",
           // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): the stamp ends the note behind the heat map's "i"
           el("heat-info-more").innerHTML.endsWith(" Wayscope planning estimate, DESNZ 2026 basis, not Carbon Tool figures."),
           el("heat-info-more").innerHTML.slice(-200));
        B.RL.cache[10].carbon = { stamp: "Wayscope planning estimate, DESNZ 2026 basis, not Carbon Tool figures" };
        ok("⭐ wording: the shared-section card prints the road-load feed's carbon stamp while Carbon is on",
           B.roadLoadPopupHTML(RUNS[10].runs[0], 10, null).includes("Approved plan only. Wayscope planning estimate, DESNZ 2026 basis, not Carbon Tool figures.</div>"));
        el("toggle-carbon").checked = false;
        ok("wording: ...and not while Carbon is off (the card then shows no CO2e figure)",
           !B.roadLoadPopupHTML(RUNS[10].runs[0], 10, null).includes("Carbon Tool"));
        el("toggle-carbon").checked = true; B.refreshMapModes(); await flush();
        {
          // 12 Oct 2026 (night): the council view, then back
          fmap.addLayer({ id: "forecast-flow-light", paint: {}, layout: {} });   // NARROWED 24 Nov 2026 (card 3): the dots, the lanes' layer is gone
          globalThis.areaTierOn = t => t === "district";
          B.refreshMapModes(); await flush();
          const fq = fmap.layers["forecast-layer"].paint;
          ok("⭐ council view (sandbox): with Local authority districts ticked the routes are #A8A29E at 2 px, the casing and flow hidden, the labels hidden",
             fq["line-color"] === "#A8A29E" && fq["line-width"] === 2 && fmap.layers["forecast-casing"].layout.visibility === "none"
             // REVERSED 24 Nov 2026 (Q6): no per-route label, so nothing of it to hide
             && fmap.layers["forecast-flow-light"].layout.visibility === "none" && fmap.layers["forecast-labels"].layout.visibility === undefined, JSON.stringify(fq));
          // REVERSED 12 Oct 2026 (night): no network fade in the mode block; the boxes are unticked (pinned above)
          ok("council view (sandbox): the mode block leaves the network's paint alone (no inbound-lines layer touched)", !fmap.layers["inbound-lines"]);
          delete globalThis.areaTierOn;
          B.refreshMapModes(); await flush();
          ok("council view (sandbox): unticked, the casing and flow are back and the routes take the mode's paint again",
             fmap.layers["forecast-casing"].layout.visibility === "visible" && fmap.layers["forecast-flow-light"].layout.visibility === "visible"
             && fmap.layers["forecast-layer"].paint["line-color"] !== "#A8A29E");
        }
        // a failed carbon read
        TL.matrix.co2Error = "The carbon figures could not be read (OperationalError)."; B.refreshMapModes(); await flush();
        ok("C1: a failed carbon read paints every route grey (no figure) and says so in the legend",
           a1_data.features.every(f => f.properties.f_co2 === null) && el("carbon-legend").innerHTML.includes("could not be read"));
        TL.matrix.co2Error = null;
        // everything off
        el("toggle-carbon").checked = false; B.toggleCarbon(); await flush();
        // NARROWED 12 Oct 2026 (evening): one width now, not "volume widths"; and the "Off" button shows picked
        ok("heat map: with neither mode picked, refreshMapModes shows the 'Off' radio picked", el("heat-off").checked === true);
        ok("⭐ C1: both off: the forecast routes are plan blue at their one width again, the carbon labels gone (no route label: REVERSED 24 Nov 2026)",
           // NARROWED 27 Nov 2026 (claude/route-line-spec): the Off colour is the table's (#0B4EA2), not the stub config's
           // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED"), Q2: the heat map Off is the route blue #0051C4
           fmap.layers["forecast-layer"].paint["line-color"] === "#0051C4" && fmap.layers["forecast-layer"].paint["line-width"] === "FLW"
           && fmap.layers["forecast-casing"].paint["line-width"] === "FCW" && !fmap.layers["carbon-route-labels"]
           // REVERSED 24 Nov 2026 (Q6): no route label comes back (there is none)
           && fmap.layers["forecast-labels"].layout.visibility === undefined && el("carbon-legend").hidden === true && el("road-load-legend").hidden === true);
        // closing the bar with Road load ticked: no month, nothing drawn, the legend says why
        el("toggle-road-load").checked = true; B.refreshMapModes(); await flush();
        TL.on = false; B.refreshMapModes(); await flush();
        ok("C1: the bar closed with Road load ticked: no layers, no source, and the legend says it shows one month",
           !fmap.layers["road-load-line"] && !fmap.sources["road-load-source"] && el("road-load-legend").innerHTML.includes("Shows one month")
           && fmap.layers["forecast-labels"].layout.visibility === undefined);   // REVERSED 24 Nov 2026 (Q6): never touched
        // 12 Oct 2026 (wording review): it said "set From and To to the same month" - controls D14 removed
        ok("⭐ wording: the 'one month' note tells a person to press Play or pick a month, never to set the removed From / To",
           el("road-load-legend").innerHTML.includes("Shows one month: press Play or pick a month.")
           && !/From and To/.test(el("road-load-legend").innerHTML), el("road-load-legend").innerHTML);
        el("toggle-road-load").checked = false;
      })());
    }
  }

  // ---- the matrix sums each route's lines' co2_t per month (loadTimelineMatrix, run) ----
  {
    const a = src.indexOf("    async function loadTimelineMatrix(){"), b = src.indexOf("    // 12 Oct 2026 (review §2.4): Play used to fire one month-kpis GET");
    ok("C1 sandbox: loadTimelineMatrix is found", a > 0 && b > a);
    if (a > 0 && b > a) {
      const TLm = {};
      let body = null;
      const run = new Function("TL", "CONFIG", "fetch", "prefetchSpanKpis", "FORECAST_WORKING_DAYS",
        src.slice(a, b) + "\nreturn loadTimelineMatrix;")(TLm, { MONTH_COUNT: 60, FORECAST_UNIT: "vehicles", API_BASE: "" },
        () => Promise.resolve({ ok: true, json: () => Promise.resolve(body) }), () => {}, 22);
      ASYNC_PINS.push((async () => {
        body = { unit: "vehicles", working_days: 21, routes: [
          { route_id: "R1", monthly: { "10": 100, "11": 50 }, total: 150, co2_t: { "10": 2.5, "11": 1.0 } },
          { route_id: "R1", monthly: { "10": 40 }, total: 40, co2_t: { "10": 3.0 } },
          { route_id: "R2", monthly: { "10": 30, "12": 0 }, total: 30, co2_t: { "10": null, "12": null } } ] };
        await run();
        const r1 = TLm.matrix.byRoute.r1, r2 = TLm.matrix.byRoute.r2;
        ok("⭐ C1: the matrix sums a route's lines' server co2_t per month (2.5 + 3.0 = 5.5) and keeps the programme maximum",
           Math.abs(r1.co2["10"] - 5.5) < 1e-9 && r1.co2["11"] === 1 && TLm.matrix.co2Max === 5.5 && TLm.matrix.co2Error === null, JSON.stringify(r1.co2));
        ok("C1: a line-month with volume and no figure is counted missing, never summed as zero; a month with no volume is not counted",
           r2.co2["10"] === undefined && r2.co2Missing["10"] === 1 && r2.co2Missing["12"] === undefined);
        body = Object.assign({}, body, { co2_error: "The carbon figures could not be read (OperationalError)." });
        await run();
        ok("C1: forecast-matrix's co2_error: every line-month counted missing, no maximum, the error kept for the legend",
           TLm.matrix.co2Max === 0 && TLm.matrix.byRoute.r1.co2Missing["10"] === 2 && /could not be read/.test(TLm.matrix.co2Error));
      })());
    }
  }
}
// ==== 12 Oct 2026 — C3: the phone shell (review 2.8 row 2, mockup 7, D30) and the interactivity pass (review 2.3, D14, D29) ====
// Source pins on the CSS and the markup, then the new script block run against a fake DOM: the month chips, the hover
// card's words, the deep link, the QR code (decoded back by an independent reader below), "Report a concern", the text
// view's table and the sheet's state. What this does NOT prove: anything a browser draws (checked by hand in Chrome at
// 390 x 844, 800 and 1280 x 800 against a local server with synthetic route lines — not a real phone, not touch).
{
  // ---- (1) the phone shell's CSS: one block at 767 px and below, after the timeline bar's rules -----------------------
  const secA = html.indexOf("===== 12 Oct 2026 — the interactivity pass (review 2.3, D14, D29) and the phone shell");
  const secB = html.indexOf("/* H10 (8 Oct 2026): the map's guide");
  const sec = secA > 0 && secB > secA ? html.slice(secA, secB) : "";
  const shell = (sec.match(/@media \(max-width:767px\)\{([\s\S]*?)\n        \}/) || ["", ""])[1];
  const tlNarrowAt = html.indexOf("#timeline-bar input[type=range]{ order:6; flex:1 1 60px; width:auto; }");
  ok("C3 phone: the new CSS section exists, after the timeline bar's phone rules (so its overrides win), with ONE block at max-width:767px",
     sec.length > 0 && shell.length > 0 && secA > tlNarrowAt && tlNarrowAt > 0 && (html.match(/@media \(max-width:767px\)/g) || []).length === 1);
  ok("C3 phone (D30): the JS breakpoint is the CSS one — PHONE_SHELL_MQ is '(max-width:767px)' and isPhoneShell() reads it with matchMedia",
     code.includes("const PHONE_SHELL_MQ = '(max-width:767px)';") && /function isPhoneShell\(\) \{\s*try \{ return !!\(window\.matchMedia && window\.matchMedia\(PHONE_SHELL_MQ\)\.matches\); \}/.test(code));
  ok("C3 phone: below 768 the map is full-screen — the figures bar, the menu button, the timeline bar, the conditions panel, the drawer and the detail-table button are hidden",
     shell.includes("#kpi-hud, #menu-toggle, #timeline-bar, #tl-warnings, #route-drawer, #btn-detail{ display:none !important; }"));
  ok("C3 phone: the basemap widget is off on phones (the Layers sheet carries the basemap)",
     shell.includes(".custom-map-widget{ display:none !important; }") && code.includes("this._container.className = 'mapboxgl-ctrl custom-map-widget';"));
  ok("C3 phone: the shell's pieces are hidden at every other width (one rule before the block)",
     sec.indexOf("#m-layers-btn, #m-sheet, .m-done{ display:none; }") >= 0 && sec.indexOf("#m-layers-btn, #m-sheet, .m-done{ display:none; }") < sec.indexOf("@media (max-width:767px)"));
  ok("C3 phone: 44-48 px targets — the Layers button 48, the handle 48, Play 48, a month chip 48, the panel's selects / buttons / rows 48, the zoom buttons 44",
     /#m-layers-btn\{ display:flex;[^}]*height:48px;/.test(shell) && /\.m-handle\{[^}]*flex:0 0 48px; height:48px;/.test(shell)
     && /\.m-play\{ flex:0 0 48px; width:48px; height:48px;/.test(shell) && /\.month-chip\{ min-height:48px; min-width:56px;/.test(shell)
     && /\.m-chips-row \.month-chip\{ min-width:48px;/.test(shell)
     && shell.includes(".sidebar select, .sidebar .btn, .sidebar .fc-toggle{ min-height:48px; }") && shell.includes(".sidebar .control-item{ min-height:48px; }")
     && shell.includes(".mapboxgl-ctrl-group button{ width:44px; height:44px; }") && /\.m-body \.tl-warn \.show, \.m-body \.tl-warn \.x\{ min-height:44px; min-width:44px;/.test(shell));
  ok("C3 phone: the panel IS the full-screen layers sheet below 768 (full width, rises from the bottom, hidden from focus when shut), above the bottom sheet (28 over 26), under the demo strip (30)",
     /\.sidebar\{ width:100%; border-right:none; z-index:28; transform:none; visibility:visible;/.test(shell)
     && /\.sidebar\.closed\{ transform:translateY\(105%\); visibility:hidden;/.test(shell) && /#m-sheet\{ display:flex;[^}]*z-index:26;/.test(shell)
     && /#demo-notice\{[^}]*z-index:30;/.test(html) && /\.m-done\{ display:flex; order:99; position:sticky;/.test(shell));
  ok("C3 phone: the sheet's states — the body is hidden at peek and scrolls at half (about 62 % of the screen)",
     shell.includes('#m-sheet[data-state="peek"] .m-body{ display:none; }') && /#m-sheet\[data-state="half"\]\{ height:min\(62vh,/.test(shell)
     && /\.m-body\{ overflow:auto;/.test(shell));
  // above 767 nothing changes: the base pins above still pass, and the section's desktop rules touch only the text view
  const wide = (sec.match(/@media \(min-width:1024px\)\{([\s\S]*?)\n        \}/) || ["", ""])[1];
  const wideSel = wide.split("\n").map(l => l.trim()).filter(Boolean).map(l => l.slice(0, l.indexOf("{")).trim());
  ok("C3: above 767 the only new layout rules are the text view's (each desktop selector names #month-text or body.month-text-open)",
     wideSel.length >= 5 && wideSel.every(s => /#month-text|body\.month-text-open/.test(s)), JSON.stringify(wideSel));
  // the 14 px floor on everything new
  const sizes = [...sec.matchAll(/font(?:-size)?:\s*(?:[0-9]{3}\s+)?([0-9.]+)px/g)].map(m => Number(m[1]));
  ok("C3: the 14 px floor — every font size in the new CSS section is 14 px or more", sizes.length >= 20 && sizes.every(n => n >= 14), JSON.stringify(sizes));
  // ---- (2) the markup ---------------------------------------------------------------------------------------------
  ok("C3 phone: ONE Layers button, a real button that names and reports its sheet",
     html.includes('<button type="button" id="m-layers-btn" onclick="openLayersSheet()" aria-controls="main-sidebar" aria-expanded="false">&#8779; Layers</button>')
     && (html.match(/id="m-layers-btn"/g) || []).length === 1);
  const sheetHtml = cut0(html, '<section id="m-sheet"', "</section>");
  ok("C3 phone: ONE bottom sheet with a 48 px handle that toggles on a tap and carries aria-expanded (and aria-controls its body)",
     (html.match(/<section id="m-sheet"/g) || []).length === 1 && /<section id="m-sheet" data-state="peek" aria-label="This month on the map">/.test(html)
     && sheetHtml.includes('<button type="button" class="m-handle" id="m-handle" onclick="toggleSheet()" aria-controls="m-body" aria-expanded="false"')
     && sheetHtml.includes('<div class="m-body" id="m-body">'));
  ok("C3 phone: the peek is the month, the two lead figures and the conditions count; the half is the busiest routes and the conditions",
     sheetHtml.indexOf('id="m-month"') > 0 && sheetHtml.indexOf('id="m-trips"') > sheetHtml.indexOf('id="m-month"')
     && sheetHtml.indexOf('id="m-vehicles"') > sheetHtml.indexOf('id="m-trips"') && sheetHtml.indexOf('id="m-cond"') > sheetHtml.indexOf('id="m-vehicles"')
     && sheetHtml.indexOf('id="m-busiest"') > sheetHtml.indexOf('id="m-body"') && sheetHtml.indexOf('id="m-conditions"') > sheetHtml.indexOf('id="m-busiest"')
     // NARROWED 10 Nov 2026 (UI critique 18): the first figure says what it counts ("movements a day", from CW().short) and
     // both figures are hidden while no month is on screen
     && sheetHtml.includes('<div class="m-fig" hidden><b id="m-trips">&mdash;</b><span id="m-trips-word">movements a day</span></div>')
     && sheetHtml.includes('<div class="m-fig" hidden><b id="m-vehicles">&mdash;</b><span>vehicles</span></div>'));   // NARROWED 28 Oct 2026 (phone full screen, card 2): one line folded, short words
  ok("C3 phone: the full detent is the filters and layers (sheetTo('full') opens the panel as the layers sheet)",
     sheetHtml.includes(`onclick="sheetTo('full')">Filters and layers</button>`) && /if \(state === 'full'\) \{ openLayersSheet\(\); return; \}/.test(code));
  ok("C3 phone: the month chips and Play sit at the BOTTOM of the sheet (the last row), Play named and pressed-state",
     sheetHtml.lastIndexOf('class="m-chips-row"') > sheetHtml.indexOf('id="m-body"')
     && sheetHtml.includes('<button type="button" class="m-play" id="m-play" onclick="toggleTimeline()" aria-label="Play" aria-pressed="false">&#9654;</button>')
     && sheetHtml.includes('<div class="month-chips" id="m-chips" role="group" aria-label="Month"></div>'));
  ok("C3 phone: touchPitch and dragRotate are off on a phone only — at construction, and switched with the breakpoint",
     code.includes("touchPitch: !isPhoneShell(), dragRotate: !isPhoneShell(), transformRequest: osTransformRequest });")   // NARROWED 28 Oct 2026 (8b)
     && code.includes("try { if (on) { map.touchPitch.disable(); map.dragRotate.disable(); } else { map.touchPitch.enable(); map.dragRotate.enable(); } } catch (e) {}"));
  ok("C3 phone (D14): a tap on a route opens the route card in the sheet INSTEAD of the popup and the drawer",
     // NARROWED 10 Nov 2026 (2.1-4, Q1 / Q9): the road card answers first (in the sheet on a phone); the route card stays the fall-back
     /selectRoute\(rid\);[\s\S]{0,300}if\(typeof openRoadCard==='function'\)\{ openRoadCard\(e, rid\); return; \}[\s\S]{0,200}if\(typeof isPhoneShell==='function' && isPhoneShell\(\) && typeof openRouteCard==='function'\)\{ openRouteCard\(rid\); return; \}\s*const info=ROUTEINFO/.test(code));
  ok("C3 phone: the guide works on the sheet — every step's phone anchor exists as an id, and guideAnchor tries it first on a phone",
     ["m-peek", "m-play", "m-handle", "m-layers-btn"].every(id => html.includes(`id="${id}"`))
     && (code.match(/phone: "(m-peek|m-play|m-handle|m-layers-btn)"/g) || []).length === 4
     && /function guideAnchor\(step\)\{\s*if \(guideOnPhone\(\) && step\.phone\) \{/.test(code)
     && code.includes("function guideOnPhone(){ return typeof isPhoneShell === 'function' && isPhoneShell(); }"));
  // ---- (3) D14: the month chips replace From / To at every width ---------------------------------------------------
  ok("C3 (D14): the From / To selects and the function that filled them are gone from the page — markup and code",
     !/forecast-from|forecast-to|populateForecastMonths/.test(html));
  // NARROWED 19 Oct 2026 (the user: map controls, council view and labels) ("too many month tabs"): the forecast box carries the YEAR-AND-MONTH picker
  // (#fc-months: the horizon's years, the shown year's 12 months), not a chip per month (60 on the four-year demo); the
  // phone sheet keeps its chips (.month-chips)
  ok("C3 (D14): the forecast box carries the month picker (desktop) and the sheet the month chips (phone)",
     html.includes('<div class="month-picker" id="fc-months" role="group" aria-labelledby="fc-month-label"></div>')
     && !html.includes('id="fc-chips"') && /document\.querySelectorAll\('\.month-chips'\)\.forEach\(box =>/.test(code)
     && /box\.querySelectorAll\('\.month-chip'\)\.forEach\(b => b\.setAttribute\('aria-pressed', String\(Number\(b\.dataset\.month\) === cur\)\)\);[\s\S]{0,900}?\}\);\s*renderMonthPicker\(\);/.test(code));   // NARROWED 28 Oct 2026: the phone row scrolls to the month in between
  ok("C3 (D14): Show forecast routes, the route analysis and the detail table read the span with volume (forecastWindow), after the matrix",
     // NARROWED 12 Oct 2026 (Track C review): `|| []` (the window may be null); REVERSED: no matrix is NO window, never
     // the whole horizon (which made the bar ask for up to 60 months)
     /try \{ await ensureTimelineMatrix\(\); \} catch \(e\) \{\}\s*\n\s*let \[fromM, toM\] = forecastWindow\(\)( \|\| \[\])?;/.test(code)
     // NARROWED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A2 "All routes"; John's "Yes, option A"): the panel's own read of
     // the plan (fetchMatrix) is gone; its two tabs still take the span with volume from forecastWindow, after the matrix
     && /await ensureTimelineMatrix\(\);\s*\n\s*const span = forecastWindow\(\);/.test(code)
     && /function arState\(\) \{\s*const span = forecastWindow\(\);\s*if \(!span\) return null;/.test(code) && !/fetchMatrix/.test(code)
     && code.includes("return span ? [span[0], span[1]] : null;") && !code.includes("return span ? [span[0], span[1]] : [1, CONFIG.MONTH_COUNT || 60];"));
  // ---- (4) the hover card's plumbing --------------------------------------------------------------------------------
  ok("C3 hover: routes-source carries generated feature ids (generateId), so a hover can set a feature-state",
     code.includes("map.addSource('routes-source', { type: 'geojson', data: a1_data, generateId: true });")
     && (code.match(/addSource\('routes-source'/g) || []).length === 1);
  ok("C3 hover: the ONE mousemove handler drives the card (setRouteHover) from its own query, and the glow brightens the hovered leg by feature-state",
     (code.match(/map\.on\('mousemove'/g) || []).length === 1
     && code.includes("if (typeof setRouteHover === 'function') setRouteHover(features.length ? features[0] : null, e);")
     // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128): the hover is an ink edge (white on a dark ground) at 0.5, nothing when not hovered (was a blue glow 0.85 / 0.6)
     && code.includes("'line-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.5, 0],")
     && code.includes("map.setFeatureState({ source: 'routes-source', id: id }, { hover: true });"));
  ok("C3 hover: the card is a tooltip outside the canvas, never on a phone or a touch-only screen, and goes when the pointer leaves the map",
     html.includes('<div id="route-hover-card" role="tooltip" hidden></div>') && /#route-hover-card\{ display:none !important; \}/.test(shell)
     // NARROWED 13 Oct 2026: the same hide condition, which now also gives way over a lorry limit (pinned in the limits block)
     // NARROWED 10 Nov 2026 (2.1-4): the same hide condition, plus "no tip while a box is drawn"; the hide also forgets a pending road tip
     && code.includes("if (!f || !e || !e.point || isPhoneShell() || !canHover() || (typeof SECSEL !== 'undefined' && SECSEL.drawing)\n            || (typeof limitHitAt === 'function' && limitHitAt(e.point))) {\n            card.hidden = true; HOVER.key = '';")
     && code.includes("if (mapEl) mapEl.addEventListener('mouseleave', () => setRouteHover(null, null));"));
  // ---- (5) the deep link, the share card and the hooks ---------------------------------------------------------------
  ok("C3 link: written on change — applyFilters ends with the write; a layer box or Show forecast schedules it; a stop of playback writes it",
     /markRouteEnds\(\);\s*raiseMarks\(\);\s*if \(typeof scheduleViewWrite === 'function'\) scheduleViewWrite\(\);\s*\}/.test(code)
     // narrowed at the merge with C1: the change hook may also name the Road load / Carbon boxes (LINK_MODE_BOXES)
     // NARROWED 16 Oct 2026 (V7): ...and the "Show sites as dots" box (loc-dots)
     && /if \(\/\^\(layer-\|restr-\)\/\.test\(id\) \|\| id === 'toggle-forecast'( \|\| id === 'loc-dots')?( \|\| LINK_MODE_BOXES\.includes\(id\))?\) scheduleViewWrite\(\);/.test(code)
     && code.includes("observeEl('tl-play', { attributes: true, attributeFilter: ['aria-pressed'] }, () => { syncPlayButtons(); if (!TL.playing) scheduleViewWrite(); });"));
  ok("C3 link: never written during Play (Safari caps replaceState); written with history.replaceState; the app's embed / v kept in the frame, stripped from the shared link",
     code.includes("if (!VIEW.ready || TL.playing) return;") && code.includes("try { history.replaceState(history.state, '', url); } catch (e) {}")
     && code.includes("['embed', 'v'].forEach(k => { if (keep.has(k)) out.set(k, keep.get(k)); });")
     && code.includes("return location.origin + location.pathname + (qs ? '?' + qs : '');"));
  ok("C3 link: read on load — initNetwork calls onNetworkReady once the network and the filters are in, which applies the link",
     /populateFilters\(\);\s*buildNodeMarkers\(\);\s*buildRouteInfo\(\);\s*applyFilters\(\);\s*if \(typeof onNetworkReady === 'function'\) onNetworkReady\(\);/.test(code)
     && /function onNetworkReady\(\) \{[\s\S]{0,300}applyViewFromUrl\(\);/.test(code));
  // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): the "Link and QR code" button is in the panel's share row (static markup now)
  ok("C3 share: 'Copy link' and the share card (a dialog with the QR, the link and a polite status); the card says the link still asks for the map password",
     /onclick="openSharePanel\(\)">Link and QR code<\/button>/.test(html) && /onclick="copyViewLink\(\)">Copy link to this view<\/button>/.test(html)
     && html.includes('<div id="share-panel" role="dialog" aria-labelledby="share-title" hidden>') && html.includes('<div id="share-status" role="status" aria-live="polite"></div>')
     && html.includes("It still asks for the map password."));
  ok("C3 (D29): no PNG export — no preserveDrawingBuffer, no map canvas toDataURL, no toBlob, no download (the legend's swatch canvas is not the map)",
     !/preserveDrawingBuffer|getCanvas\(\)\.toDataURL|toBlob|\bdownload=/.test(code + html) && (code.match(/toDataURL\(/g) || []).length === 1 && code.includes("return c.toDataURL();"));
  // NARROWED 31 Oct 2026 (task 4c PR 1): four script tags (+ site-layouts.js); still no QR library
  ok("C3 QR: drawn in the page — no QR library, no new <script src>",
     (html.match(/<script src=/g) || []).length === 4 && !/qrcode|qrious|kjua/i.test(html.replace(/qrSvg|qrMatrix|share-qr|QR code|QR_M_/g, "")));
  // ---- (6) the text view and "Report a concern" ---------------------------------------------------------------------
  ok("C3 text view: an aside beside the map, named by its heading; on the desktop the map gives it its width (the map is BESIDE it, not under it)",
     html.includes('<aside id="month-text" aria-labelledby="mt-title" hidden>') && wide.includes("body.month-text-open #map{ right:420px; }")
     && /<h2 id="mt-title" tabindex="-1">This month as text<\/h2>/.test(html) && code.includes("setTimeout(() => { try { map.resize(); } catch (e) {} }, 0);"));
  ok("C3 text view: the figures are COPIED from the bar's own elements (one source), and the table's four columns are route, two-way a day, vehicles, conditions",
     // REVERSED 9 Nov 2026 (v2.1 2.1-11b: the organisation's count, 2 movements a visit by default; a cap stays in visits): the count's own label and column
     /const pairs = \[\[CW\(\)\.label, txt\('kpi-trips'\)\], \[txt\('kpi-vehicles-label'\), txt\('kpi-vehicles'\)\]\];/.test(code)
     && code.includes("pairs.push([txt('kpi-routes-label'), txt('kpi-routes')], [txt('kpi-co2-day-label'), txt('kpi-co2-day')], [txt('kpi-co2-total-label'), txt('kpi-co2-total')]);")
     && code.includes(`<th scope="col">Route</th><th scope="col" class="num">' + CW().col + '</th><th scope="col" class="num">Vehicles</th><th scope="col">Conditions</th>`)
     && code.includes("escHtml(fmtN(r.twoWay * PV(), 0))"));
  ok("C3 text view: working days from the month's API figure, never a literal 22 in the new block",
     code.includes("const wd = kp.working_days > 0 ? kp.working_days : FORECAST_WORKING_DAYS;") && !/\b22\b/.test(newBlockCode().replace(/const QR_M_ECC = \[[^\]]*\];/, "")));   // (the QR code's EC table is not a day count)
  ok("C3 concern: no address is typed into the page — no mailto: with an address in the source, the address comes from TENANT.concern_email only",
     !/mailto:[^'"?\s]*@/.test(html) && code.includes("const a = t && typeof t.concern_email === 'string' ? t.concern_email.trim() : '';")
     // NARROWED 5 Nov 2026 (group 6): the same line also reads whether the form is on
     && code.includes("const addr = concernAddress(TENANT), form = concernFormOn(TENANT);"));
  // ---- (7) the wording of everything new ---------------------------------------------------------------------------
  {
    const lits = t => (t.match(/'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|"(?:[^"\\\n]|\\.)*"/g) || []).join(" ");
    const readable = lits(newBlockCode()) + " " + sec + " " + sheetHtml + " " + cut0(html, '<aside id="month-text"', '<div id="map"></div>')
      + " " + cut0(code, "<h3>Forecast traffic volume</h3>", "sidebar.insertAdjacentHTML");
    ok("C3 wording: nothing new a person reads says truck, real-time, live tracking, telematics, AI, optimise, predict or secure; it says lorry and the count's words",
       readable.length > 5000 && !/truck|real-time|live tracking|telematics|optimi[sz]e|predict|\bsecure\b/i.test(readable) && !/\bAI\b/.test(readable)
       // REVERSED 9 Nov 2026 (v2.1 2.1-11b Q2): "two-way" retired; the words come from CW() (lorry movements / visits)
       && /Lorry registration/.test(readable) && !/two-way movements a day/i.test(readable) && /CW\(\)\.(label|lower|col)/.test(newBlockCode()));
    ok("C3 wording: a team is shown by its name (teamText), never its slot id — no 'IPT' in the new block's words",
       !/IPT[1-6]/.test(lits(newBlockCode())) && (newBlockCode().match(/teamText\(/g) || []).length >= 3);
  }
}
// the new script block, and a cut helper that does not need a second index
function cut0(t, a, b) { const i = t.indexOf(a), j = t.indexOf(b, i + 1); return i >= 0 && j > i ? t.slice(i, j) : ""; }
function newBlockSrc() { return blocks.find(b => b.includes("THE INTERACTIVITY PASS (review 2.3, D14, D29) AND THE PHONE SHELL")) || ""; }
function newBlockCode() { return newBlockSrc().split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n").replace(/\/\*[\s\S]*?\*\//g, ""); }

// ---- C3: the new block, run against a fake DOM -------------------------------------------------------------------------
{
  const nb = newBlockSrc();
  ok("C3: the new block is ONE inline script, the last on the page, after initAnalysis (outside every sandbox slice above)",
     nb.length > 20000 && blocks[blocks.length - 1] === nb && src.indexOf(nb) > src.indexOf("(function initAnalysis(){"));
  const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const CONFIG = { MONTH_COUNT: 60, START_YEAR: 2026, FORECAST_UNIT: 'vehicles', API_BASE: '' };
  const monthLabel = i => names[(i - 1) % 12] + ' ' + (CONFIG.START_YEAR + Math.floor((i - 1) / 12));
  const byId = {};
  const mkEl = (id, tag) => {
    const el = { id, tagName: tag || 'DIV', hidden: false, dataset: {}, style: {}, attrs: {}, innerHTML: '', textContent: '', value: '', checked: false,
      options: [], selectedIndex: 0, pressed: {}, open: false,
      setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; }, focus() {}, addEventListener() {},
      getBoundingClientRect() { return { left: 0, top: 0, width: 300, height: 100, right: 300, bottom: 100 }; },
      querySelector() { return null; },
      // chips: the buttons are read back from the markup this element was given
      querySelectorAll(sel) { const box = this; return sel === '.month-chip' ? [...box.innerHTML.matchAll(/data-month="(\d+)"/g)].map(m => ({ dataset: { month: m[1] }, setAttribute(k, v) { box.pressed[m[1]] = v; } })) : []; },
      dispatchEvent() { return true; } };
    if (id) byId[id] = el;
    return el;
  };
  for (const id of ['m-sheet', 'm-handle', 'm-layers-btn', 'm-month', 'm-trips', 'm-vehicles', 'm-cond', 'm-busiest', 'm-conditions', 'm-card', 'm-main',
                    'm-play', 'kpi-title', 'kpi-trips', 'kpi-vehicles', 'kpi-busiest', 'month-text', 'toggle-forecast', 'layers-box', 'sidebar-close']) mkEl(id);
  const chipBoxes = [mkEl('fc-chips'), mkEl('m-chips')];
  const concernSlots = [mkEl(null), mkEl(null)];
  const layerEls = [['layer-alignment', true], ['layer-chainage', false], ['layer-gates', true], ['layer-zones', true]].map(([id, on]) => { const e = mkEl(id, 'INPUT'); e.checked = on; return e; });
  const sel = (id, opts) => { const e = mkEl(id, 'SELECT'); e.options = opts.map(([value, textContent]) => ({ value, textContent })); e.value = 'ALL'; return e; };
  sel('filter-origin', [['ALL', 'All origins'], ['Brook Pit', 'Brook Pit']]); sel('filter-dest', [['ALL', 'All destinations']]);
  sel('filter-discipline', [['ALL', 'All disciplines'], ['earthworks', 'earthworks']]); sel('filter-ipt', [['ALL', 'All teams'], ['IPT2', 'Central Team']]);
  let sidebarOpen = false;
  const document = {
    getElementById: id => byId[id] || null,
    querySelectorAll: s => s === '.month-chips' ? chipBoxes : s === '.concern-slot' ? concernSlots
      : /layer-/.test(s) ? layerEls : [],
    addEventListener() {}, createElement: t => mkEl(null, t), body: { appendChild() {}, classList: { add() {}, remove() {} } }, activeElement: null,
  };
  const TL = { on: false, playing: false, month: 1, matrix: null };
  const WARN = { counts: { clash: 0, warn: 0, caution: 0, cap: 0 }, live: [], liveMonth: null };
  const KPI = { cache: {} };
  const calls = { open: 0, set: [], stop: 0, sel: [], clear: 0 };
  const TENANT = { name: 'Wolds Link (fictional)', demo_notice: 'Fictional demo scheme · nothing here is real', concern_email: null };
  const teamText = v => String(v).replace(/\bipt\s*[-_ ]?\s*([1-6])\b/gi, (m, n) => ({ 1: 'North Team', 2: 'Central Team', 3: 'South Team' }[n] || 'Team ' + n));
  const fmtN = (n, d) => (Math.round(n * Math.pow(10, d || 0)) / Math.pow(10, d || 0)).toLocaleString();
  const map = { touchPitch: { disable() {}, enable() {} }, dragRotate: { disable() {}, enable() {} }, setFeatureState() {}, getContainer: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0 }) }), resize() {} };
  const location = { origin: 'https://app.wayscope.test', pathname: '/map/', search: '', hash: '' };
  const history = { replaceState(s, t, u) { const q = u.indexOf('?'); location.search = q >= 0 ? u.slice(q) : ''; } };
  const window = { matchMedia: () => ({ matches: false, addEventListener() {} }), innerWidth: 1280, innerHeight: 800 };
  let api = null, err = '';
  try {
    api = new Function("document", "window", "TL", "KPI", "WARN", "CONFIG", "monthLabel", "map", "teamText", "TENANT", "fmtN", "fmtDist", "DU", "ROUTEINFO",
      "routePropsById", "FORECAST_WORKING_DAYS", "forecastWindow", "ensureTimelineMatrix", "openTimeline", "setTimelineMonth", "stopTimeline", "tlStartMonth",
      "applyFilters", "selectRoute", "clearSelection", "kpiFetchMonth", "sidebarIsOpen", "toggleSidebar", "closeSidebar", "isPhoneShell", "PHONE_SHELL_MQ",
      "location", "history", "navigator", "requestAnimationFrame", "MutationObserver", "setTimeout", "clearTimeout", "BASEMAP",
      cut0(src, "const BASEMAP_LINK = {", "const INITIAL_BASEMAP") + "\n" + nb + "\nreturn { renderMonthChips, pickMonth, chipLabel, routeHoverView, runHoverView, encodeView, decodeView, monthParam, monthFromParam, layersFromChanges, shareUrl, writeView, currentView, VIEW, "
         + "qrGfMul, qrRsDivisor, qrRsRemainder, qrFormatBits, qrVersionBits, qrMatrix, qrSvg, qrDataCodewords, qrAlignPositions, concernAddress, concernMailto, renderConcernLinks, "
         + "monthTableRows, routeFigures, condSummary, sheetTo, toggleSheet, SHEET, CHIPS, openRunCard, runCardHTML, TAP_SLOP };")(
      document, window, TL, KPI, WARN, CONFIG, monthLabel, map, teamText, TENANT, fmtN, (km) => String(km), () => 'km', {},
      () => ({}), 21, () => [9, 12], () => Promise.resolve(TL.matrix), () => { calls.open++; TL.on = true; }, m => { calls.set.push(m); TL.month = m; },
      () => { calls.stop++; TL.playing = false; }, () => 9, () => {}, r => calls.sel.push(r), () => { calls.clear++; }, () => Promise.resolve(null),
      () => sidebarOpen, () => { sidebarOpen = !sidebarOpen; }, () => { sidebarOpen = false; }, () => false, '(max-width:767px)',
      location, history, {}, () => 0, undefined, () => 0, () => {}, { shown: 'mapbox://styles/mapbox/light-v11', pending: null });
  } catch (e) { err = String(e && e.stack || e); }
  ok("C3: the new block runs against a fake DOM (every global it reads is one the page defines)", !!api, err.slice(0, 400));
  if (api) {
    // ---- month chips (D14) ----
    api.renderMonthChips();
    ok("C3 chips: before the matrix the chips say they are loading (both groups), never an empty row", chipBoxes.every(b => /Loading the months/.test(b.innerHTML)));
    TL.matrix = { volMonths: new Set([12, 9, 10, 11]), span: [9, 12] };
    api.renderMonthChips();
    const chipTexts = b => [...b.innerHTML.matchAll(/>([^<]+)<\/button>/g)].map(m => m[1]);
    ok("⭐ C3 chips: ONE chip per month with volume, in order, short names in one year, each named by its full month, in BOTH groups",
       chipBoxes.every(b => JSON.stringify(chipTexts(b)) === '["Sep","Oct","Nov","Dec"]') && /aria-label="Oct 2026" onclick="pickMonth\(10\)"/.test(chipBoxes[0].innerHTML)
       && (chipBoxes[1].innerHTML.match(/class="month-chip"/g) || []).length === 4, chipBoxes[0].innerHTML.slice(0, 200));
    ok("C3 chips: with no month on screen no chip is pressed", chipBoxes.every(b => Object.values(b.pressed).every(v => v === 'false')));
    api.pickMonth(10);
    ok("⭐ C3 chips: a chip with the timeline shut opens it ON that month (openTimeline with TL.month already set)", calls.open === 1 && TL.month === 10 && calls.set.length === 0);
    api.renderMonthChips();
    ok("...and that chip, and only that chip, is pressed", chipBoxes.every(b => b.pressed['10'] === 'true' && b.pressed['9'] === 'false' && b.pressed['12'] === 'false'));
    TL.playing = true; api.pickMonth(12);
    ok("C3 chips: a chip during Play stops playback and shows its month", calls.stop === 1 && calls.set.join() === '12' && TL.month === 12);
    api.pickMonth(0); api.pickMonth(61); api.pickMonth('x');
    ok("C3 chips: a month outside the horizon is ignored", calls.set.join() === '12' && calls.open === 1);
    ok("C3 chips: across a year end the chips carry the year", api.chipLabel(12, [12, 13]) === 'Dec 2026' && api.chipLabel(13, [12, 13]) === 'Jan 2027' && api.chipLabel(9, [9, 10]) === 'Sep');
    TL.matrix = { volMonths: new Set(), span: null }; chipBoxes.forEach(b => { b.dataset.sig = ''; }); api.renderMonthChips();
    ok("C3 chips: a tenant with nothing approved says so", chipBoxes.every(b => /No approved month yet/.test(b.innerHTML)));
    TL.matrix = { volMonths: new Set([9, 10, 11, 12]), span: [9, 12] };
    // ---- the hover card's words ----
    const hv = api.routeHoverView({ route_id: 'R014', origin: 'Brook Pit', dest: 'Langton Compound', ipt: 'IPT2', type: 'Inbound Highway', is_forecast: true, f_avg: 35 }, 'Oct 2026', 'vehicles');
    ok("⭐ C3 hover: the card names the route, its team by NAME and the leg, and prints the route's movements a day ONCE (one load = one two-way movement)",
       // REVERSED 9 Nov 2026 (v2.1 2.1-11b: the organisation's count, 2 movements a visit by default; a cap stays in visits): 35 deliveries a day = 70 lorry movements, printed once
       hv.title === 'Brook Pit → Langton Compound' && hv.sub === 'R014 · Central Team · laden' && hv.fig === '70 lorry movements a day · Oct 2026'
       && !/IPT/.test(JSON.stringify(hv)) && hv.hint === 'Click for the route analysis', JSON.stringify(hv));
    const hvR = api.routeHoverView({ route_id: 'R014', origin: 'A', dest: 'B', ipt: 'IPT2', type: 'Outbound Highway', is_forecast: true, f_avg: 35 }, 'Oct 2026', 'vehicles');
    ok("C3 hover: the return leg shows the SAME figure (never doubled, never 70) and says it is the empty return", hvR.fig === hv.fig && /empty return/.test(hvR.sub));
    ok("C3 hover: no month on screen asks for one; a route with nothing approved says so; tonnes say t a day",
       api.routeHoverView({ route_id: 'R1' }, null, 'vehicles').fig === 'Pick a month to see its movements a day'
       && api.routeHoverView({ route_id: 'R1', is_forecast: false }, 'Oct 2026', 'vehicles').fig === 'Nothing approved on this route · Oct 2026'
       && api.routeHoverView({ route_id: 'R1', is_forecast: true, f_avg: 120 }, 'Oct 2026', 't').fig === '120 t a day · Oct 2026'
       && api.routeHoverView({ route_id: 'R1', ipt: 'Unknown_IPT' }, null).sub === 'R1');
    // Track C review: a shared section under the pointer gets the SECTION's card, never one route's
    const rv = api.runHoverView({ id: 'S1', rl_mv: 46.27, rl_mv_text: '46', rl_routes_text: '2 routes', rl_co2_text: '3.2 t CO₂e' }, 'Oct 2026', true);
    ok("⭐ Track C review: the hover over a shared section is the section's: its two-way figure, its routes, the month, 'Click for the routes on this section'",
       // REVERSED 9 Nov 2026 (2.1-11b): the section's figure is already in the count (the server's movements_per_day)
       rv.title === 'Shared road section' && rv.sub === '2 routes · Oct 2026' && rv.fig === '46 lorry movements a day · 3.2 t CO₂e'
       && rv.hint === 'Click for the routes on this section' && rv.hint !== 'Click for the route analysis', JSON.stringify(rv));
    // REVERSED 11 Nov 2026 (card A-X2): "under 1" takes the singular
    ok("Track C review: ...without carbon on, no tonnes", api.runHoverView({ rl_mv_text: 'under 1', rl_routes_text: '3 routes' }, 'Oct 2026', false).fig === 'under 1 lorry movement a day');   // 9 Nov 2026 (2.1-11b)
    // ---- the deep link ----
    // Track C review: "Show forecast routes" travels as layers=forecast (a link from the forecast view opened bare)
    {
      const defsF = ['alignment', 'gates', 'zones'];
      const encF = api.encodeView({ month: null, layers: ['alignment', 'forecast', 'gates', 'zones'], filters: {} }, defsF);
      ok("⭐ Track C review link: Show forecast round-trips — encoded as layers=forecast, decoded back into the ticked set",
         encF === 'layers=forecast' && JSON.stringify(api.layersFromChanges(defsF, api.decodeView('?' + encF).layers)) === '["alignment","forecast","gates","zones"]', encF);
    }
    ok("C3 link: the month reads as YYYY-MM both ways, and a month outside the horizon or malformed is dropped",
       api.monthParam(10) === '2026-10' && api.monthParam(13) === '2027-01' && api.monthFromParam('2026-10') === 10 && api.monthFromParam('2027-1') === 13
       && api.monthFromParam('2025-12') === null && api.monthFromParam('2031-01') === null && api.monthFromParam('2026-13') === null && api.monthFromParam('oct') === null);
    const defs = ['alignment', 'gates', 'zones'];
    const enc = api.encodeView({ month: 10, layers: ['alignment', 'chainage', 'zones'], filters: { origin: 'Brook Pit', team: 'Central Team', dest: null } }, defs);
    ok("⭐ C3 link: encode — the month, the layer CHANGES against the defaults (dots, no escaping), the filters with the team's NAME",
       enc === 'month=2026-10&layers=chainage.-gates&filters=origin%3ABrook+Pit%7Cteam%3ACentral+Team', enc);
    const dec = api.decodeView('?' + enc);
    ok("⭐ C3 link: decode gives the same view back (round trip), and the layers come back as the defaults plus the changes",
       dec.month === 10 && JSON.stringify(dec.layers) === '["chainage","-gates"]' && dec.filters.origin === 'Brook Pit' && dec.filters.team === 'Central Team'
       && JSON.stringify(api.layersFromChanges(defs, dec.layers)) === '["alignment","chainage","zones"]', JSON.stringify(dec));
    ok("C3 link: the default view writes no parameters at all; a closed timeline writes no month",
       api.encodeView({ month: null, layers: defs.slice(), filters: {} }, defs) === '' && !/month=/.test(api.encodeView({ month: null, layers: ['alignment'], filters: {} }, defs)));
    const junk = api.decodeView('?month=2026-10&layers=chainage.%3Cscript%3E.-gates&filters=origin:X|evil:Y|team:|dest');
    ok("C3 link: unknown filter keys, empty values and a layer name that is not a plain key are dropped",
       JSON.stringify(junk.filters) === '{"origin":"X"}' && JSON.stringify(junk.layers) === '["chainage","-gates"]', JSON.stringify(junk));
    // the page's own state, written and shared
    api.VIEW.defaults = ['alignment', 'gates', 'zones'];
    TL.on = true; TL.month = 11; TL.playing = false;
    byId['filter-ipt'].value = 'IPT2'; byId['filter-ipt'].selectedIndex = 1;
    const cv = api.currentView();
    ok("⭐ C3 link: the current view carries the team as the option's NAME, never the slot id", cv.filters.team === 'Central Team' && cv.month === 11 && !/IPT/.test(JSON.stringify(cv.filters)));
    location.search = '?embed=1&v=123';
    api.VIEW.ready = true; api.writeView();
    ok("C3 link: written into the address with the app's embed / v kept; the shared link has neither",
       /month=2026-11/.test(location.search) && /embed=1/.test(location.search) && /v=123/.test(location.search)
       && api.shareUrl() === 'https://app.wayscope.test/map/?month=2026-11&filters=team%3ACentral+Team' && api.shareUrl(true) === 'https://app.wayscope.test/map/?month=2026-11');
    const before = location.search; TL.playing = true; TL.month = 12; api.writeView();
    ok("⭐ C3 link: nothing is written while Play runs (it would be one write a tick)", location.search === before);
    TL.playing = false;
    // ---- the QR code, decoded back by an independent reader ----
    ok("C3 QR: Reed-Solomon against two published vectors (HELLO WORLD 1-M, 01234567 1-M)",
       JSON.stringify(api.qrRsRemainder([32,91,11,120,209,114,220,77,67,64,236,17,236,17,236,17], api.qrRsDivisor(10))) === '[196,35,39,119,235,215,231,226,93,23]'
       && JSON.stringify(api.qrRsRemainder([16,32,12,86,97,128,236,17,236,17,236,17,236,17,236,17], api.qrRsDivisor(10))) === '[165,36,212,193,237,54,199,135,44,85]');
    ok("C3 QR: the format bits (M, mask 0 = 101010000010010), the version 7 bits (000111110010010100), the alignment centres and the data capacity of versions 1-10 (level M)",
       api.qrFormatBits(0).toString(2).padStart(15, '0') === '101010000010010' && api.qrVersionBits(7).toString(2).padStart(18, '0') === '000111110010010100'
       && JSON.stringify([2, 7, 10].map(api.qrAlignPositions)) === '[[6,18],[6,22,38],[6,28,50]]'
       && [1,2,3,4,5,6,7,8,9,10].map(api.qrDataCodewords).join() === '16,28,44,64,86,108,124,154,182,216');
    const texts = ['https://app.wayscope.co.uk/map/',
                   'https://app.wayscope.co.uk/map/?month=2026-10&layers=chainage.-gates&filters=origin%3AKilby+Ridge+Quarry%7Cteam%3ACentral+Team',
                   'https://app.wayscope.co.uk/map/?month=2026-10&filters=' + 'x'.repeat(150), 'Wolds Link · £ ₂'];
    const results = texts.map(t => { const q = api.qrMatrix(t); return { t, q, back: q ? qrRead(q.modules) : { err: 'null' } }; });
    ok("⭐ C3 QR: what is drawn decodes back to the text — finders, timing, format and version bits, every block's RS syndromes zero, byte mode",
       results.every(r => r.back.text === r.t && r.back.version === r.q.version), JSON.stringify(results.map(r => [r.q && r.q.version, r.back.err || r.back.text.slice(0, 40)])));
    ok("C3 QR: the versions used span 1 to 10 (a version 7+ code carries the version blocks; 10 carries a 16-bit count)",
       results[0].q.version <= 3 && results[1].q.version >= 7 && results[2].q.version === 10, results.map(r => r.q.version).join());
    ok("C3 QR: a link too long for version 10 returns null (the card then draws the month-only link)", api.qrMatrix('x'.repeat(214)) === null && api.qrSvg('x'.repeat(214)) === null);
    const svg = api.qrSvg(texts[0], 220);
    ok("C3 QR: the SVG is inline and self-contained — the quiet zone of four, crisp edges, named, no external reference",
       /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 (\d+) \1" width="220" height="220" shape-rendering="crispEdges" role="img" aria-label="QR code for the link to this view">/.test(svg)
       && Number(svg.match(/viewBox="0 0 (\d+)/)[1]) === results[0].q.size + 8 && !/href|<image|url\(/.test(svg));
    // ---- Report a concern ----
    ok("⭐ C3 concern: only a typed, plain address is used — none, a bare word, a list, a query or a header injection is refused",
       api.concernAddress({}) === null && api.concernAddress({ concern_email: null }) === null && api.concernAddress({ concern_email: 'nope' }) === null
       && api.concernAddress({ concern_email: 'a@b.example, c@d.example' }) === null && api.concernAddress({ concern_email: 'a@b.example?cc=x@y.example' }) === null
       && api.concernAddress({ concern_email: ' contact@scheme.example ' }) === 'contact@scheme.example');
    const mt = api.concernMailto('contact@scheme.example', 'Wolds Link (fictional)', 'Oct 2026', 'https://x.example/map/?month=2026-10');
    // REVERSED 11 Nov 2026 (card A-I3, John's yes): the body asks for when, where, which way and the registration or
    // company, as the road card's "Report a lorry here" does (one body, lorryBody), and says another road may not be the scheme's
    ok("C3 concern: the mailto keeps the address, and its subject and body (when, where, which way, registration, the month and the link) are encoded",
       mt.startsWith('mailto:contact@scheme.example?subject=Report%20a%20concern%3A%20Wolds%20Link%20(fictional)&body=What%20happened%3A')
       && /When%20\(date%20and%20time\)%3A%0AWhere%3A%20%0AWhich%20way%20it%20was%20going%3A%0ARegistration%20or%20company%20name%2C%20if%20seen%3A/.test(mt)
       && /local%20delivery/.test(mt) && /Month%20on%20the%20map%3A%20Oct%202026/.test(mt) && /month%3D2026-10/.test(mt), mt);
    api.renderConcernLinks();
    // NARROWED 10 Nov 2026 (UI critique 18, decision 6): a resident sees no unset line (the public map: empty slots); the map
    // inside the app (staff) still says so, without "(fictional demo)" — checked in ui_fix_map_card.js. Still no link, no invented address.
    ok("⭐ C3 concern: the demo (no typed address) shows a resident no link, no invented address and no placeholder",
       concernSlots.every(s => s.innerHTML === ''));   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): shorter
    TENANT.concern_email = 'contact@scheme.example'; api.renderConcernLinks();
    ok("C3 concern: a typed address becomes a 'Report a concern by email' link", concernSlots.every(s => /^<a class="concern-link" href="mailto:contact@scheme\.example\?subject=/.test(s.innerHTML) && />Report a concern by email<\/a>$/.test(s.innerHTML)));
    TENANT.concern_email = null;
    // ---- the text view's table: the bar's rules ----
    const routes = { R1: { origin: 'Pit', dest: 'Site A', ipt: 'IPT2' }, R2: { origin: 'Pit', dest: 'Site B', ipt: 'IPT1' }, R3: { origin: 'Quarry', dest: 'Site A', ipt: 'IPT3' } };
    const lines = [
      { route_id: 'R1', vehicle_loads: 10.5, trips_per_vehicle_day: 4, discipline: 'earthworks' },
      { route_id: 'R1', vehicle_loads: 10.5, trips_per_vehicle_day: 4, discipline: 'structures' },
      { route_id: 'R2', vehicle_loads: 42, trips_per_vehicle_day: 0, discipline: 'earthworks' },
      { route_id: 'R3', vehicle_loads: 21, trips_per_vehicle_day: 3, discipline: 'earthworks' },
      { route_id: 'R9', vehicle_loads: 99, trips_per_vehicle_day: 3, discipline: 'earthworks' } ];
    const all = { o: 'ALL', d: 'ALL', disc: 'ALL', i: 'ALL' };
    const live = [{ who: 'R1', noun: 'Over a planning flag' }, { who: 'R1', noun: 'Over a planning flag' }, { who: 'Stockpile X', noun: 'Over capacity' }];
    const tb = api.monthTableRows(lines, routes, all, 21, live);
    const r1 = tb.rows.find(r => r.rid === 'R1'), r2 = tb.rows.find(r => r.rid === 'R2'), r3 = tb.rows.find(r => r.rid === 'R3');
    ok("⭐ C3 text view: two-way a day = the route's loads (fractional, summed) ÷ the month's working days from the API (21 here, never 22)",
       r1 && Math.abs(r1.twoWay - 1) < 1e-9 && Math.abs(r3.twoWay - 1) < 1e-9 && Math.abs(r2.twoWay - 2) < 1e-9, JSON.stringify(tb.rows));
    ok("⭐ C3 text view: vehicles are ceil PER LINE (R1: two lines of 0.5 a day at 4 trips = 1 + 1 = 2, not ceil(1 / 4) = 1)", r1.vehicles === 2 && r3.vehicles === 1);
    ok("C3 text view: a line with no stored road route is counted in the movements and named, never zeroed; a route the map does not draw is named, not counted",
       r2.unbaked === 1 && r2.vehicles === 0 && r2.loads === 42 && JSON.stringify(tb.undrawn) === '["R9"]' && !tb.rows.some(r => r.rid === 'R9'));
    ok("C3 text view: busiest first; each route's own conditions, once each; a site's condition is not a route's", tb.rows[0].rid === 'R2'
       && JSON.stringify(r1.conditions) === '["Over a planning flag"]' && r2.conditions.length === 0);
    const tbF = api.monthTableRows(lines, routes, { o: 'ALL', d: 'Site A', disc: 'earthworks', i: 'ALL' }, 21, []);
    ok("C3 text view: the panel's filters apply as they do to the bar (destination on the route, discipline on the LINE)",
       JSON.stringify(tbF.rows.map(r => [r.rid, r.loads])) === '[["R3",21],["R1",10.5]]', JSON.stringify(tbF.rows.map(r => [r.rid, r.loads])));
    const fig = api.routeFigures(lines, 'R1', 21);
    ok("C3 route card: the route's figures by the same rules (two lines, 1 two-way a day, 2 vehicles)", fig.lines === 2 && Math.abs(fig.twoWay - 1) < 1e-9 && fig.vehicles === 2 && fig.unbaked === 0);
    // ---- the sheet ----
    ok("C3 sheet: the conditions count is in the pill's words — a planning flag is never called a limit",
       api.condSummary({ clash: 1, warn: 6, cap: 1, caution: 0 }) === '1 over capacity · 6 route limits · 1 route over a planning flag'
       && api.condSummary({ cap: 2 }) === '2 routes over planning flags' && api.condSummary({}) === '');
    api.sheetTo('peek');
    ok("C3 sheet: at peek the handle says collapsed (aria-expanded false) and offers more", byId['m-handle'].attrs['aria-expanded'] === 'false' && byId['m-sheet'].dataset.state === 'peek'
       && byId['m-handle'].attrs['aria-label'] === 'Show the busiest routes and conditions');
    api.toggleSheet();
    ok("⭐ C3 sheet: a tap on the handle raises it to half and says so (aria-expanded true)", byId['m-sheet'].dataset.state === 'half' && byId['m-handle'].attrs['aria-expanded'] === 'true'
       && byId['m-handle'].attrs['aria-label'] === 'Show less');
    api.toggleSheet();
    ok("...and a second tap lowers it to peek again", byId['m-sheet'].dataset.state === 'peek' && byId['m-handle'].attrs['aria-expanded'] === 'false');
    api.openRunCard('S9');
    ok("⭐ browser check 12 Oct (phone): a shared section's card opens IN THE SHEET at half, with a close button, never a map popup",
       api.SHEET.card === 'run:S9' && byId['m-sheet'].dataset.state === 'half' && byId['m-card'].hidden === false && byId['m-main'].hidden === true
       && byId['m-card'].innerHTML.includes('onclick="closeRouteCard()">Close the card</button>'), byId['m-card'].innerHTML.slice(0, 300));
    ok("browser check 12 Oct (phone): ...and with no road-load month on screen it says so instead of an empty card",
       byId['m-card'].innerHTML.includes('This shared road section is not on the map for the month on screen.'));
    api.sheetTo('peek');
    ok("browser check 12 Oct (phone): lowering the sheet to peek closes the section card like a route card", api.SHEET.card === null && byId['m-card'].hidden === true && byId['m-main'].hidden === false);
    ok("browser check 12 Oct (phone): a tap looks 10 px round itself for a line", api.TAP_SLOP === 10);
    api.sheetTo('full');
    ok("C3 sheet: full opens the panel as the layers sheet; the Layers button reports it", sidebarOpen === true && api.SHEET.state === 'full'
       && byId['m-layers-btn'].attrs['aria-expanded'] === 'true' && byId['m-handle'].attrs['aria-expanded'] === 'true');
  }
}
// An independent QR reader for the pins above (ISO/IEC 18004, byte mode, level M only): it finds the function modules
// itself, reads and checks the format and version bits, unmasks, reads the codewords in the zigzag, de-interleaves the
// blocks, requires every block's syndromes S0..S(n-1) to be zero (polynomial evaluation at alpha^i, not the encoder's
// division) and parses the byte segment.
function qrRead(mod) {
  const n = mod.length, ver = (n - 17) / 4;
  if (!Number.isInteger(ver) || ver < 1 || ver > 10) return { err: 'size ' + n };
  const EXP = [], LOG = new Array(256).fill(0);
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11D; }
  const mul = (a, b) => (a && b) ? EXP[(LOG[a] + LOG[b]) % 255] : 0;
  // finders and timing, read off the matrix
  const finderOk = (cx, cy) => { for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); if (mod[cy + dy][cx + dx] !== (d !== 2)) return false; } return true; };
  if (!finderOk(3, 3) || !finderOk(n - 4, 3) || !finderOk(3, n - 4)) return { err: 'finder' };
  for (let i = 8; i < n - 8; i++) if (mod[6][i] !== (i % 2 === 0) || mod[i][6] !== (i % 2 === 0)) return { err: 'timing' };
  // format: both copies, the BCH code checked by brute force over the 32 valid words
  const bits1 = []; for (let i = 0; i <= 5; i++) bits1.push(mod[i][8]); bits1.push(mod[7][8], mod[8][8], mod[8][7]); for (let i = 9; i < 15; i++) bits1.push(mod[8][14 - i]);
  const bits2 = []; for (let i = 0; i < 8; i++) bits2.push(mod[8][n - 1 - i]); for (let i = 8; i < 15; i++) bits2.push(mod[n - 15 + i][8]);
  const word = b => b.reduce((a, bit, i) => a | ((bit ? 1 : 0) << i), 0);
  const w1 = word(bits1), w2 = word(bits2);
  if (w1 !== w2) return { err: 'format copies differ' };
  let fmt = null;
  for (let d = 0; d < 32; d++) { let r = d; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >> 9) * 0x537); if ((((d << 10) | r) ^ 0x5412) === w1) fmt = d; }
  if (fmt === null) return { err: 'format bch' };
  if ((fmt >> 3) !== 0) return { err: 'level is not M' };
  const mask = fmt & 7;
  if (!mod[n - 8][8]) return { err: 'dark module' };
  // version blocks (7+), both copies, BCH(18,6)
  if (ver >= 7) {
    let vb = 0, vb2 = 0; for (let i = 0; i < 18; i++) { const a = n - 11 + i % 3, c = Math.floor(i / 3); if (mod[c][a]) vb |= 1 << i; if (mod[a][c]) vb2 |= 1 << i; }
    let r = ver; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >> 11) * 0x1F25);
    if (vb !== vb2 || vb !== ((ver << 12) | r)) return { err: 'version bits' };
  }
  // the function modules, worked out again here
  const fn = Array.from({ length: n }, () => new Array(n).fill(false));
  const box = (x0, y0, x1, y1) => { for (let y = Math.max(0, y0); y <= Math.min(n - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(n - 1, x1); x++) fn[y][x] = true; };
  box(0, 0, 8, 8); box(n - 8, 0, n - 1, 8); box(0, n - 8, 8, n - 1);           // finders, separators, format
  for (let i = 0; i < n; i++) { fn[6][i] = true; fn[i][6] = true; }            // timing
  if (ver >= 2) {
    const k = Math.floor(ver / 7) + 2, last = n - 7, pos = [6];
    const step = Math.ceil((last - 6) / (k - 1) / 2) * 2;                         // the spec's table, by its rule: even steps, packed to the far end
    for (let p = last; pos.length < k; p -= step) pos.splice(1, 0, p);
    for (const ay of pos) for (const ax of pos) { if ((ax === 6 && ay === 6) || (ax === 6 && ay === last) || (ax === last && ay === 6)) continue; box(ax - 2, ay - 2, ax + 2, ay + 2); }
  }
  if (ver >= 7) { box(n - 11, 0, n - 9, 5); box(0, n - 11, 5, n - 9); }
  const M = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
             (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => x * y % 2 + x * y % 3 === 0,
             (x, y) => (x * y % 2 + x * y % 3) % 2 === 0, (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0][mask];
  const stream = [];
  for (let right = n - 1, upward = true; right >= 1; right -= 2, upward = !upward) {
    if (right === 6) right = 5;
    for (let k = 0; k < n; k++) { const y = upward ? n - 1 - k : k; for (const x of [right, right - 1]) if (!fn[y][x]) stream.push(mod[y][x] !== M(x, y) ? 1 : 0); }
  }
  // de-interleave (level M: EC per block and block count for versions 1-10)
  const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26][ver], NB = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5][ver];
  const total = Math.floor(stream.length / 8), cw = [];
  for (let i = 0; i < total; i++) { let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | stream[i * 8 + j]; cw.push(b); }
  const nLong = total % NB, shortData = Math.floor(total / NB) - ECC;
  const blocks = Array.from({ length: NB }, (_, i) => ({ data: [], ecc: [], len: shortData + (i >= NB - nLong ? 1 : 0) }));
  let p = 0;
  for (let i = 0; i < shortData + 1; i++) for (const b of blocks) if (i < b.len) b.data.push(cw[p++]);
  for (let i = 0; i < ECC; i++) for (const b of blocks) b.ecc.push(cw[p++]);
  for (const b of blocks) {
    const c = b.data.concat(b.ecc);
    for (let i = 0; i < ECC; i++) { let s = 0; const a = EXP[i]; for (const v of c) s = mul(s, a) ^ v; if (s !== 0) return { err: 'syndrome' }; }
  }
  const data = [].concat(...blocks.map(b => b.data));
  let bit = 0; const rd = k => { let v = 0; for (let i = 0; i < k; i++) { v = (v << 1) | ((data[bit >> 3] >> (7 - (bit & 7))) & 1); bit++; } return v; };
  if (rd(4) !== 4) return { err: 'not byte mode' };
  const len = rd(ver < 10 ? 8 : 16), bytes = [];
  for (let i = 0; i < len; i++) bytes.push(rd(8));
  return { version: ver, mask, text: Buffer.from(bytes).toString('utf8') };
}

// ===== 12 Oct 2026 — Track C integration (claude/map-review-2): the seams between C1, C2 and C3 =====
// Each pin fails on the four builder branches taken alone: they were built side by side and never saw each other.
{
  const mm = code.slice(code.indexOf("function mapModeMonth(){"), code.indexOf("function niceStop(v){"));
  const am = code.slice(code.indexOf("function areasMonth() {"), code.indexOf("function areaTierOn(tier) {"));
  // NARROWED / REVERSED 12 Oct 2026 (Track C review): mapModeMonth reads `forecastWindow() || []`; the council areas no
  // longer take the window's first month — they read mapModeMonth itself (one rule for the three month layers)
  ok("⭐ Track C: Road load / Carbon read the Show-forecast window from forecastWindow(), and the council areas read mapModeMonth; never the removed From / To selects",
     mm.length > 0 && am.length > 0 && /const \[f, t\] = forecastWindow\(\)( \|\| \[\])?;/.test(mm) && /mapModeMonth\(\)/.test(am)
     && !/forecastWindow\(\)\[0\]/.test(am) && !/forecast-from|forecast-to/.test(mm + am));
  const af = code.slice(code.indexOf("function applyFilters()"), code.indexOf("function resetFilters()"));
  ok("Track C: applyFilters refreshes the council areas AND ends with the address-bar write (both sides kept, the write last)",
     /if \(typeof refreshAreas === 'function'\) refreshAreas\(\);[\s\S]*markRouteEnds\(\);\s*raiseMarks\(\);\s*if \(typeof scheduleViewWrite === 'function'\) scheduleViewWrite\(\);\s*\}\s*$/.test(af));
  const rmf = code.slice(code.indexOf("ensureForecastLayers(); ensureFlowLayer();"), code.indexOf("function openTimeline(){"));
  ok("Track C: each month on the playhead refreshes the council areas and then Road load / Carbon (one call each)",
     (rmf.match(/refreshAreas\(\);/g) || []).length === 1 && (rmf.match(/refreshMapModes\(\);/g) || []).length === 1
     && rmf.indexOf("refreshAreas();") < rmf.indexOf("refreshMapModes();"));
  ok("Track C: still ONE mousemove handler and ONE generateId on routes-source after the merge (no second hover path)",
     (code.match(/map\.on\('mousemove'/g) || []).length === 1 && (code.match(/generateId: true/g) || []).length === 1
     && !/promoteId/.test(code));
  ok("Track C: the two removal lists are the one list, unchanged by the merge (Road load, Carbon and the forecast layers; the council areas are their own group and stay)",
     (code.match(/\['road-load-labels','road-load-line','road-load-casing','carbon-route-labels','diversion-edge','div-plate','div-usual-ends','div-usual-x','div-usual','div-usual-casing','forecast-layer','forecast-casing','forecast-flow-light','forecast-cap-badge','forecast-casing-hair','road-load-casing-hair'\]\.forEach/g) || []).length === 2   /* NARROWED 24 Nov 2026 (Q6): no forecast labels; (card 3) no lanes' layer */   // NARROWED 28 Oct 2026 (8d): + the light's dots layer; NARROWED 29 Oct 2026: + the diversion edge   // NARROWED 26 Nov 2026 (card 5): + the usual road's three layers   /* NARROWED 28 Nov 2026 (build S1, the independent review): + the two second edges (hairlines) */
     && !/'area-fill','forecast/.test(code));
  // the deep link carries Road load and Carbon
  ok("⭐ Track C link: the Road load and Carbon boxes travel in &layers= (the box list names them; a change to either writes the link)",
     // NARROWED 12 Oct 2026 (Track C review): the list and the selector may also name "Show forecast routes"
     /const LINK_MODE_BOXES = \['toggle-road-load', 'toggle-carbon'(, 'toggle-forecast')?\];/.test(code)
     && /input\[type=checkbox\]\[id\^="restr-"\], #toggle-road-load, #toggle-carbon(, #toggle-forecast)?'\)\]/.test(code)
     && code.includes("|| LINK_MODE_BOXES.includes(id)) scheduleViewWrite();"));
  let lk = null;
  try { lk = new Function(/function layerKey\(id\) \{[^\n]*\}/.exec(code)[0] + "\nreturn layerKey;")(); } catch (e) {}
  ok("Track C link: their keys are short and collide with no layer box ('road-load', 'carbon'); layer- and restr- keys unchanged",
     !!lk && lk('toggle-road-load') === 'road-load' && lk('toggle-carbon') === 'carbon' && lk('layer-chainage') === 'chainage'
     && lk('restr-closures') === 'restr-closures' && !/id="layer-(road-load|carbon)"/.test(html));
  ok("Track C: the council group's tier boxes are layer- ids, so the link carries them without a change (areas-district, areas-county)",
     html.includes('id="layer-areas-district"') && html.includes('id="layer-areas-county"'));
}

// ===== 12 Oct 2026 — the wording / rules / licences review of Track C =====
// Each pin fails on f50731b (the Track C integration before the review).
{
  ok("⭐ wording: no text on the page names the removed From / To selects as something to set",
     !/From and To/.test(code) && !/set From/.test(code));
  // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): the Month label is the picker's h3 (13 px, as every panel heading); the
  // month and year buttons 13 px (the floor since decision 4)
  // NARROWED 24 Nov 2026 (the own look, B2): the buttons' face is the page's text face token, not the old stock face
  ok("⭐ the 14 px floor: the Volume and Carbon labels (.fc-toggle is 13.5 px) are 14 px; the Month heading is the picker's h3 and its buttons 13 px",
     /\.fc-toggle\.fc-mode\{ font-size:14px; \}/.test(html) && html.includes('<h3 id="fc-month-label">Month</h3>')
     && html.includes("font:500 13px var(--f-text); cursor:pointer; }") && !html.includes('<label id="fc-chips-label">Month</label>'));
  // the phone sheet and the map's foot: Mapbox's logo and attribution carry the ONS / OS lines of a council layer
  const phoneCss = (() => { const i = html.indexOf("@media (max-width:767px){\n            #kpi-hud, #menu-toggle"); return i > 0 ? html.slice(i, html.indexOf("\n        }\n", i)) : ""; })();
  ok("⭐ licences (phone): the bottom controls (Mapbox logo, attribution with the ONS / OS lines) ride above the sheet, never under it",
     phoneCss.length > 0 && phoneCss.includes(".mapboxgl-ctrl-bottom-left, .mapboxgl-ctrl-bottom-right{ bottom:var(--m-sheet-h, 0px); }")
     && !/\.mapboxgl-ctrl-attrib[^{]*\{[^}]*display:\s*none/.test(html) && !/attributionControl:\s*false/.test(code));
  ok("licences (phone): the sheet's height is measured on every state change, at the breakpoint and on every resize of the sheet",
     /function sheetAria\(\) \{[\s\S]*?syncSheetHeight\(\);\s*\}/.test(code)
     && code.includes("syncSheetWithPanel(); renderSheet(); syncSheetHeight();")
     && code.includes("new ResizeObserver(syncSheetHeight).observe(document.getElementById('m-sheet'))"));
  const fsrc = /function syncSheetHeight\(\) \{[\s\S]*?\n    \}/.exec(code);
  const props = {};
  let phone = true;
  const sheet = { offsetHeight: 212.4 };
  const doc = { getElementById: id => id === 'm-sheet' ? sheet : null, documentElement: { style: { setProperty(k, v) { props[k] = v; } } } };
  let sync = null;
  try { sync = new Function("document", "isPhoneShell", fsrc[0] + "\nreturn syncSheetHeight;")(doc, () => phone); } catch (e) {}
  ok("⭐ licences (phone): syncSheetHeight sets --m-sheet-h to the sheet's height on a phone, and 0 above 767 px",
     !!sync && (sync(), props['--m-sheet-h'] === '212px') && (phone = false, sync(), props['--m-sheet-h'] === '0px'), JSON.stringify(props));
  // the council layer's licence lines: the area card is not where they live, the attribution and the group are (pinned at §2.2b)
  ok("licences: the council areas' source is the only place besides the group that prints the ONS / OS lines, and it is never emptied",
     (code.match(/attribution: \(AREAS\.data\.attribution \|\| \[\]\)\.join/g) || []).length === 1);
}

// ===== 12 Oct 2026 — the Track C review fixes (reviews of claude/map-review-2) =====
// Each pin fails on 25bb1b3 (Track C after its wording review).
{
  ok("⭐ Track C review: no comment or text names the removed From / To as a way to get one month ('From = To')",
     !/From = To/.test(src) && !/From and To/.test(src));
  // the deep link carries Show forecast
  let lkF = null;
  try { lkF = new Function(/function layerKey\(id\) \{[^\n]*\}/.exec(code)[0] + "\nreturn layerKey;")(); } catch (e) {}
  ok("⭐ Track C review link: 'Show forecast routes' is in the link's box list and its selector, keyed 'forecast' (no layer box has that key)",
     code.includes("const LINK_MODE_BOXES = ['toggle-road-load', 'toggle-carbon', 'toggle-forecast'];")
     && code.includes(`input[type=checkbox][id^="restr-"], #toggle-road-load, #toggle-carbon, #toggle-forecast')]`)
     && !!lkF && lkF('toggle-forecast') === 'forecast' && !/id="layer-forecast"/.test(html));
  // the hover over a shared section, and the cursor
  ok("⭐ Track C review hover: the ONE mousemove handler lets a shared section answer (features = [run]) before it drives the card, and glows no route under it",
     /const run = \(typeof roadLoadFeatureAt === 'function'\) \? roadLoadFeatureAt\(e\.point\) : null;\s*if \(run\) features = \[run\];[\s\S]{0,200}setRouteHover\(features\.length \? features\[0\] : null, e\);/.test(code)
     && code.includes("let idMatch = run ? null : (p.Route_ID || p.route_id || p.name || p.ID || p.id);")
     // NARROWED 10 Nov 2026 (2.1-4): the road's one-line tip (secselTip) answers first; the run / route views are the fall-back
     && /const isRun = f\.source === 'road-load-source' \|\| !!\(f\.layer && f\.layer\.id === 'road-load-line'\);[\s\S]{0,200}const v = \(typeof secselTip === 'function' && secselTip\(f, e\)\) \|\| \(isRun\s*\? runHoverView\(/.test(code));
  ok("⭐ Track C review cursor: a move with no route under it keeps the hand over a council area, a site, a zone or a closure (clickableAt), never a blind reset",
     code.includes("map.getCanvas().style.cursor = (typeof clickableAt === 'function' && clickableAt(e.point)) ? 'pointer' : '';")
     && /const CLICKABLE_LAYERS = \[[^\]]*'area-fill', 'area-county-fill'\];/.test(code) && /'locations'/.test((/const CLICKABLE_LAYERS = \[[^\]]*\]/.exec(code) || [""])[0])
     && !/\} else \{\s*map\.getCanvas\(\)\.style\.cursor = '';\s*if \(map\.getLayer\('global-route-hover'\)\)/.test(code));
  {
    const fa = /function roadLoadFeatureAt\(point\)\{[\s\S]*?\n    \}/.exec(code), fc = /function clickableAt\(point\)\{[\s\S]*?\n    \}/.exec(code);
    const layers = { 'road-load-line': 1, 'area-fill': 1, 'locations': 1 };
    let under = [];
    const fm = { getLayer: id => layers[id], queryRenderedFeatures: (pt, o) => under.filter(f => o.layers.includes(f.layer.id)) };
    let RF = null, CA = null;
    try { RF = new Function("map", fa[0] + "\nreturn roadLoadFeatureAt;")(fm); CA = new Function("map", "CLICKABLE_LAYERS", fc[0] + "\nreturn clickableAt;")(fm, ['area-fill', 'locations', 'zone-fill']); } catch (e) {}
    under = [{ layer: { id: 'road-load-line' }, properties: { id: 'S1' } }, { layer: { id: 'forecast-layer' }, properties: { route_id: 'R1' } }];
    const r1 = RF && RF({});
    under = [{ layer: { id: 'area-fill' } }];
    const c1 = CA && CA({});
    under = [];
    ok("Track C review: a point on road-load-line yields the RUN (not the route under it); a council area under the pointer is clickable; nothing is not",
       !!r1 && r1.properties.id === 'S1' && c1 === true && CA({}) === false && RF({}) === null);
  }
  // the carbon ramps: the comment is true, the council legend names the difference
  ok("Track C review: the carbon ramp's comment no longer calls #2071F3's family 'the plan blue'; the council legend says its stops differ from the Carbon legend's",
     !/the plan blue at five lightness steps/.test(src) && /NOT the plan blue #4A72C9/.test(src)
     && code.includes("District bands differ from the route carbon bands."));   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): shorter
  // forecastWindow: no matrix, no window, no burst of month reads
  {
    const fw = /function forecastWindow\(\) \{[\s\S]*?\n    \}/.exec(code), km = /function kpiMonthsOnScreen\(\) \{[\s\S]*?\n    \}/.exec(code);
    const TLx = { on: false, matrix: null };
    const box = { checked: true };
    let FW = null, KM = null;
    try {
      FW = new Function("TL", "CONFIG", fw[0] + "\nreturn forecastWindow;")(TLx, { MONTH_COUNT: 60 });
      KM = new Function("TL", "document", "forecastWindow", km[0] + "\nreturn kpiMonthsOnScreen;")(TLx, { getElementById: () => box }, () => FW());
    } catch (e) {}
    ok("⭐ Track C review: with no timeline matrix (its read failed) there is no window and Show forecast asks for NO month (was all 60)",
       !!FW && FW() === null && JSON.stringify(KM()) === "[]" && (TLx.matrix = { span: [9, 11] }, JSON.stringify(KM()) === "[9,10,11]"));
    ok("Track C review: ...and Show forecast routes says the months could not be loaded instead of reading the whole horizon",
       // NARROWED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A2 "All routes"; John's "Yes, option A"): the panel no longer
       // reads the plan at all, so with no window there is nothing to ask for: "This route" has no story and "All routes"
       // says "Nothing approved yet."
       code.includes('"The months could not be loaded, so no forecast is shown."') && code.includes("if (!span) return null;")
       && code.includes("box.innerHTML = '<div class=\"an-sub\">Nothing approved yet.</div>';") && !code.includes("to='+hi+'&unit='+unit)"));
  }
  // the section ramp's maximum comes from the server
  ok("⭐ Track C review: the timeline asks forecast-matrix for sections=1 and keeps section_co2_max as sectionCo2Max",
     code.includes("'/public/forecast-matrix?from=1&to='+CONFIG.MONTH_COUNT+'&unit='+unit+'&sections=1'")
     && code.includes("const sectionCo2Max = (Number(j.section_co2_max) > 0 && !j.co2_error) ? Number(j.section_co2_max) : null;"));
  // the council layer: shapes once, figures per month, gaps named, the shared month rule
  const ab = (() => { const i = code.indexOf("    const AREAS = { cache: {}"); return i > 0 ? code.slice(i, code.indexOf("// ===== Phase 2.5a", i) > 0 ? code.indexOf("// ===== Phase 2.5a", i) : i + 40000) : ""; })();
  ok("⭐ Track C review areas: the polygons are read ONCE (/public/areas/shapes, no month roll-up); each month's figures without them (&geometry=0)",
     ab.includes("fetch(CONFIG.API_BASE + '/public/areas/shapes')") && ab.includes("'/public/areas?month=' + m + '&geometry=0'")
     // 19 Oct 2026 (the user: "the council heat map doesn't seem to work"): EVERY month's figures in one read, the month's
     // own read only when that one fails; refreshAreas goes through loadAreaMonth
     && ab.includes("fetch(CONFIG.API_BASE + '/public/areas/months')") && ab.includes("return fetchAreasAll().then(() => AREAS.cache[m] || fetchAreas(m), () => fetchAreas(m));")
     && ab.includes("loadAreaMonth(m).then(j => {") && !/\n\s*fetchAreas\(m\)\.then\(j => \{/.test(ab)
     && /if \(!AREAS\.shapes\) \{[\s\S]{0,200}fetchAreaShapes\(\)/.test(ab));
  {
    // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): areaJoin takes a third argument, `loading`
    const fj = /function areaJoin\(shapes, figs(, loading)?\) \{[\s\S]*?\n    \}/.exec(ab), ft = /function areaFigureText\(a, mode, when\) \{[\s\S]*?\n    \}/.exec(ab);
    const ff = /function areaFeatures\(payload, mode, off, when\) \{[\s\S]*?\n    \}/.exec(ab), fcard = /function councilCardHTML\(a, payload, when\) \{[\s\S]*?\n    \}/.exec(ab);   // NARROWED 24 Nov 2026: renamed
    let J = null, T = null, F = null, C = null;
    try {
      J = new Function(fj[0] + "\nreturn areaJoin;")();
      T = new Function(ft[0] + "\nreturn areaFigureText;")();
      F = new Function("areaFigureText", ff[0] + "\nreturn areaFeatures;")(T);
      C = new Function("AREAS", (html.match(/function wholeShare\(cells, total\) \{[\s\S]*?\n    \}\n    function wholeWords\(cells, total\) \{[\s\S]*?\n    \}/) || [""])[0] + "\n" + fcard[0] + "\nreturn councilCardHTML;")({ mode: 'movements' });   // 24 Nov 2026: + the page's wholeWords
    } catch (e) {}
    const shapes = { areas: [{ area_id: "A", name: "Alpha", tier: "district", geometry: { type: "Polygon", coordinates: [] }, label_point: [0, 0] },
                             { area_id: "B", name: "Beta", tier: "district", geometry: { type: "Polygon", coordinates: [] } }], attribution: ["L1"] };
    const figs = { areas: [{ area_id: "A", movements_per_day: 12, co2_t: 3, routes: ["R1"], co2_routes_unbaked: ["R2"], edge_routes: ["R3"], return_only_routes: [] },
                           { area_id: "B", movements_per_day: 0, co2_t: 0, routes: [], return_only_routes: [] }],
                   routes_not_clipped: ["R4", "R5"], notes: ["2 route(s) with volume have no clipped road route yet"], totals: { routes_with_volume: 5 } };
    const jd = J && J(shapes, figs), jn = J && J(shapes, null);
    ok("⭐ Track C review areas: the join keeps the polygons and adds the month's figures by area_id; with no month every area is 'no figure'",
       !!jd && jd.areas[0].geometry && jd.areas[0].movements_per_day === 12 && jd.areas[0].unclipped === 2 && jd.attribution[0] === "L1"
       && jd.notes[0].startsWith("2 route(s)") && jn.areas.every(a => a.nofig) && jn.areas[0].geometry);
    const fcD = F && F(jd, "movements", new Set(), "Oct 2026"), fcN = F && F(jn, "movements", new Set(), "");
    ok("⭐ Track C review areas: a district with routes not clipped yet is 'no figure yet' and hatched (v = -1), never 'no approved route'; a figure stays a figure",
       !!fcD && fcD.features.find(f => f.properties.area_id === "B").properties.v === -1
       && /BETA\nno figure yet/.test(fcD.features.find(f => f.properties.area_id === "B").properties.label)
       && fcD.features.find(f => f.properties.area_id === "A").properties.v === 12 && !/no approved route/.test(JSON.stringify(fcD)));
    ok("Track C review areas: with no month on screen no figure is drawn (v = -2, the name alone) — not the first month of a span",
       !!fcN && fcN.features.every(f => f.properties.v === -2) && fcN.features[0].properties.label === "ALPHA" && T(jn.areas[0], "movements", "") === "—");
    const cd = C && C(jd.areas[0], jd, "Oct 2026");
    ok("⭐ Track C review areas: the card names what a partial figure leaves out — 'excludes 1 route with no carbon figure', the edge route, the routes not clipped",
       !!cd && cd.includes("excludes 1 route with no carbon figure") && cd.includes("1 more only cross its edge (under 200 m inside)")
       && cd.includes("2 routes with volume not yet placed in a council"), (cd || "").slice(0, 300));   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): no "clip"
    ok("Track C review areas: ...and with no month the card says to pick one, with no zero", C && /Shows one month: press Play or pick a month\./.test(C(jn.areas[0], jn, "")) && !/<b>0<\/b>/.test(C(jn.areas[0], jn, "")));
  }
  ok("⭐ Track C review areas: the server's notes are printed in the group (a gap reads as a gap); a failed read says so",
     /<div class="area-note" id="area-notes"><\/div>/.test(html) && ab.includes("if (nt) nt.textContent = AREAS.error || (noMonth ? '' : (j.notes || []).join(' '));"));
  ok("Track C review areas: the hatch is a layer of its own over the neutral (v = -1), its image re-added after a basemap switch, and it toggles with the districts",
     /id: 'area-nofig', type: 'fill', source: 'areas-source',\s*filter: \['all', \['==', \['get', 'tier'\], 'district'\], \['!', \['get', 'off'\]\], \['==', \['get', 'v'\], -1\]\],/.test(ab)
     && ab.includes("'fill-pattern': 'area-hatch'") && ab.includes("if (map.hasImage && !map.hasImage('area-hatch')) map.addImage('area-hatch', areaHatchImage());")
     && ab.includes("const AREA_LAYERS = ['area-fill', 'area-nofig', 'area-outline', 'area-label'];"));
  ok("Track C review areas: with no month the fill is off (outlines only) and the legend says to pick a month; a tick with no month opens the timeline",
     // NARROWED 12 Oct 2026 (night): the fill's opacity is AREA_FILL_OPACITY (0.8, districts as blocks), still 0 with no month
     ab.includes("map.setPaintProperty('area-fill', 'fill-opacity', noMonth ? 0 : AREA_FILL_OPACITY);") && ab.includes("'fill-opacity': AREAS.month ? AREA_FILL_OPACITY : 0")
     && ab.includes("lg.innerHTML = noMonth ? '<div class=\"area-note\">Shows one month: press Play or pick a month.</div>'")
     && /if \(on && !areasMonth\(\) && typeof TL !== 'undefined' && !TL\.on && typeof openTimeline === 'function'\) openTimeline\(\);/.test(ab));
  // a phone on its side
  ok("Track C review phone: a short landscape phone (767 px or less wide, 480 px or less tall) folds the chips row into the half state and puts the figures inline",
     (() => { const i = html.indexOf("@media (max-height:480px) and (max-width:767px){"); const b = i > 0 ? html.slice(i, html.indexOf("\n        }\n", i)) : "";
              return b.includes('#m-sheet[data-state="peek"] .m-chips-row{ display:none; }') && b.includes(".m-fig b{ display:inline; font-size:20px;"); })());
}

// ===== 12 Oct 2026 (evening) — the M3 timeline bar (review §2.4, mockup 3; the user: "build full m3 bar") ==============
// Seen live on 12 Oct before this: the "Full horizon" tick box changed nothing on screen and Play stopped on October after
// ~6 s with nothing visible saying why. The bar is now mockup 3: row 1, the loop sentence over a bracket, the rail of every
// month (shaded volume, closure triangle, over-capacity dot; click / drag), the years, the keys and the legend; the pause
// message; "Pause on clash"; the "Plan months / Full horizon" pair; the seconds a month on the speed; wall mode.
{
  const barHtml = (() => { const i = html.indexOf('<div id="timeline-bar"'); return i > 0 ? html.slice(i, html.indexOf('<div id="route-drawer">', i)) : ""; })();
  // REVERSED 12 Oct 2026 (night, the user: remove "290 two-way movements a day · 18 routes · 21.1 t CO₂e a day" from the bar):
  // no tl-figs in row 1; the Horizon button (tl-more) sits between the speed and Wall mode
  const order = ['class="tl-row1"', 'id="tl-label"', 'id="tl-pause-clash"', 'id="tl-seg-plan"', 'id="tl-speed"', 'id="tl-more"', 'id="tl-wall"',
                 'class="tl-close"', 'id="tl-looplbl"', 'id="tl-loop"', 'id="tl-rail"', 'id="tl-playhead"', 'id="tl-range"', 'id="tl-years"', 'class="tl-hints"', 'id="tl-live"'];
  const pos = order.map(k => barHtml.indexOf(k));
  ok("⭐ M3: the bar holds, in order, row 1 (month, Pause on clash, Plan months / Full horizon, speed, Horizon, Wall mode, close), the loop sentence, the bracket, the rail, the playhead, the month slider, the years, the keys, the announcer",
     pos.every(p => p > 0) && pos.every((p, i) => i === 0 || p > pos[i - 1]), JSON.stringify(pos));
  // 12 Oct 2026 (night, the user: "horizon opens automatically - minimal should show first"; "the bar takes up too much space")
  ok("⭐ minimal first: the bar ships with class tl-compact, every openTimeline starts minimal, and 'Horizon' toggles the full view (aria-expanded)",
     barHtml.includes('<div id="timeline-bar" class="tl-compact" role="group"')
     && barHtml.includes('<button type="button" class="tl-ghost" id="tl-more" aria-expanded="false" onclick="setTimelineExpanded(!TL.expanded)"')
     && code.includes("function openTimeline(){\n        TL.on=true;\n        setTimelineExpanded(false);")
     && code.includes("if(bar) bar.classList.toggle('tl-compact', !TL.expanded);")
     && code.includes("b.setAttribute('aria-expanded', String(TL.expanded)); b.textContent = TL.expanded ? 'Minimal ▾' : 'Horizon ▴';")
     && code.includes("expanded:false };"));
  ok("⭐ minimal first: the compact bar hides the switch, the pair, Wall mode, the loop sentence and bracket, the years and the keys, keeps a 12 px month strip — never in wall mode",
     /body:not\(\.wall-mode\) #timeline-bar\.tl-compact \.tl-sw, body:not\(\.wall-mode\) #timeline-bar\.tl-compact \.tl-seg,\s*body:not\(\.wall-mode\) #timeline-bar\.tl-compact #tl-wall, body:not\(\.wall-mode\) #timeline-bar\.tl-compact \.tl-looplbl,\s*body:not\(\.wall-mode\) #timeline-bar\.tl-compact \.tl-loop, body:not\(\.wall-mode\) #timeline-bar\.tl-compact \.tl-years,\s*body:not\(\.wall-mode\) #timeline-bar\.tl-compact \.tl-hints\{ display:none; \}/.test(html)
     && html.includes("body:not(.wall-mode) #timeline-bar.tl-compact .tl-rail{ height:12px; }")
     && !/#timeline-bar\.tl-compact \.tl-rail\{ display:none/.test(html)
     && !/#timeline-bar\.tl-compact[^{]*(#tl-play|#tl-speed|\.tl-close|#tl-more)[^{]*\{ display:none/.test(html));
  ok("⭐ the figures line is gone from the bar (markup, CSS); wall mode keeps its own figures (syncTlFigs tolerates no tl-figs)",
     !barHtml.includes('id="tl-figs"') && !/#tl-figs\{/.test(html)
     && code.includes("if (figs && figs.textContent !== line) figs.textContent = line;")
     && code.includes("if (wf && wf.textContent !== line) wf.textContent = line;"));
  ok("M3: the rail's legend names its three marks; the keys are Space, the two arrows and Esc",
     barHtml.includes('<i class="sq"></i>Approved volume') && barHtml.includes('<i class="tri"></i>Closure affecting a route') && barHtml.includes('<i class="dot"></i>Over capacity')
     && barHtml.includes('<kbd>Space</kbd> play / pause') && barHtml.includes('<kbd>←</kbd><kbd>→</kbd> one month') && barHtml.includes('<kbd>Esc</kbd> close'));
  // REVERSED 11 Nov 2026 (card A-F6, John's yes): OFF by default (Play stopped every new visitor at Mar 2027); a tick by hand
  // is remembered (the second argument)
  ok("M3: Pause on clash is a named switch (role=switch, off by default) wired to setPauseOnClash; the speed options say the seconds a month",
     /<input type="checkbox" id="tl-pause-clash" role="switch" onchange="setPauseOnClash\(this\.checked, true\)">/.test(barHtml) && barHtml.includes(">Pause on clash</label>")
     && barHtml.includes('<option value="0.25">¼× · 3 s a month</option>') && barHtml.includes('<option value="4">4× · 0.2 s a month</option>'));
  ok("M3: the rail and its marks are hidden from a screen reader; the month slider stays as the keyboard's and the reader's control",
     /<div class="tl-rail" id="tl-rail" aria-hidden="true"/.test(barHtml) && /<div class="tl-years" id="tl-years" aria-hidden="true">/.test(barHtml)
     && /#timeline-bar \.tl-railwrap input\[type=range\]\{ position:absolute; width:1px; height:1px;[^}]*clip:rect\(0,0,0,0\);/.test(html));
  // the switch, stored per browser, and read by the pause
  // REVERSED 11 Nov 2026 (card A-F6): off unless ticked BY HAND in this browser (modus_tl_pause_hand); the old key was written on
  // every opening of the bar, so it is no longer read
  ok("⭐ M3: the switch is remembered in this browser (modus_tl_pause_hand, by hand only) and the clash pause happens only while it is on; wall mode dwells instead",
     code.includes("TL.pauseOnClash = false; TL.wall = false;")
     && code.includes("try { if(localStorage.getItem('modus_tl_pause_hand') === '1') TL.pauseOnClash = true; } catch(e){}")
     && code.includes("if (byHand) { try { localStorage.setItem('modus_tl_pause_hand', TL.pauseOnClash ? '1' : '0'); } catch(e){} }")
     && !code.includes("localStorage.getItem('modus_tl_pause')")
     && /if \(TL\.playing && TL\.wall && TL\.ticked === month && live\.some\(i => i\.lvl === 'clash'\)\) \{ if \(typeof wallDwell === 'function'\) wallDwell\(month\); \}\s*else if \(TL\.playing && TL\.pauseOnClash !== false/.test(code));
  ok("⭐ M3: the pause says why — the message is shown by the pause and hidden by Play, by closing the bar and by any other month",
     /if \(typeof showClashToast === 'function'\) showClashToast\(month, live\.filter\(i => i\.lvl === 'clash'\)\);/.test(code)
     && /TL\.ticked = null; TL\.startedOn = TL\.month;\s*if\(typeof hideClashToast === 'function'\) hideClashToast\(\);/.test(code)
     && /renderTimelineWarnings\(null\);[^\n]*\n\s*if\(typeof hideClashToast === 'function'\) hideClashToast\(\);/.test(code)
     && code.includes("if(typeof TOAST !== 'undefined' && TOAST.month !== m) hideClashToast();")
     && /<div id="tl-toast" role="status" hidden>/.test(html) && html.includes('<button type="button" class="tl-act" onclick="startTimeline()">▶ Resume</button>')
     && html.includes('onclick="stopPausingOnClash()">Stop pausing on clashes</button>')
     // NARROWED 11 Nov 2026 (card A-F6): "Stop pausing on clashes" is a choice by hand, so it is remembered
     && /function stopPausingOnClash\(\)\{ setPauseOnClash\(false, true\); startTimeline\(\); \}/.test(code));
  ok("⭐ M3: moving the month by hand (the slider, the step buttons, a month chip, the rail) re-arms the once-per-loop pause",
     /function onTimelineScrub\(v\)\{ stopTimeline\(\); TL\.clashPaused = false; setTimelineMonth/.test(code) && /function stepTimeline\(delta\)\{\s*stopTimeline\(\); TL\.clashPaused = false;/.test(code)
     // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): and marks the month as asked for (TL.chosen)
     && /TL\.month = m; TL\.chosen = true; TL\.clashPaused = false;\s*(\/\/[^\n]*\n\s*)?if \(!TL\.on\) openTimeline\(\); else setTimelineMonth\(m\);/.test(code)
     && code.includes("RAIL.drag = true; stopTimeline(); TL.clashPaused = false;"));
  // NARROWED 11 Nov 2026 (card A-F6): Esc closes the BAR and keeps the month (hideTimelineBar), as the × does
  ok("M3: Esc on the bar closes it (the keys row says so); wall mode has its own Esc",
     code.includes("else if(e.key === 'Escape' && inBar && !TL.wall){ e.preventDefault(); hideTimelineBar(); }")
     && code.includes("if (TL.wall && e.key === 'Escape') { e.preventDefault(); exitWallMode(); }"));
  // wall mode
  ok("⭐ M3 wall mode: the bar's button and ?wall=1 open it; the address keeps wall=1 while it is on; leaving drops it",
     html.includes('<button type="button" class="tl-ghost" id="tl-wall" onclick="enterWallMode()"')
     && code.includes("if (new URLSearchParams(location.search).get('wall') === '1' && typeof enterWallMode === 'function') enterWallMode();")
     && code.includes("if (TL.wall) out.set('wall', '1');") && /if \(q\.has\('wall'\)\) \{ q\.delete\('wall'\);/.test(code));
  ok("⭐ M3 wall mode: chrome off — the panel, the figures bar, the conditions, the pause message, the guide, row 1 and the keys are hidden; the map takes the width",
     ["#main-sidebar", "#menu-toggle", "#kpi-hud", "#tl-warnings", "#tl-toast", "#guide-btn", "#route-drawer", ".custom-map-widget", "#timeline-bar .tl-row1", "#timeline-bar .tl-hints", ".guide-strip"]
       .every(sel => html.includes("body.wall-mode " + sel))
     && html.includes("body.wall-mode #map{ left:0 !important; right:0 !important; transition:none !important; }")
     && /body\.wall-mode #wall-hud \.m\{ font-size:64px;/.test(html));
  ok("M3 wall mode: it dwells WALL_DWELL_MS = 3 s on a red month through a hold in tickTimeline (no third setInterval); the phone shell is left alone",
     code.includes("const WALL_DWELL_MS = 3000;") && code.includes("if(TL.holdUntil && Date.now() < TL.holdUntil) return;")
     && (code.match(/setInterval\(tickTimeline/g) || []).length === 2
     && /function enterWallMode\(\)\{\s*if \(typeof isPhoneShell === 'function' && isPhoneShell\(\)\) return;/.test(code));
  // layout
  ok("⭐ M3: from 1024 px the bar spans the map (324 px with the panel, 24 px without, 24 px from the right; beside the text view too)",
     html.includes('#timeline-bar[role="group"]{ left:324px; right:24px; transform:none; max-width:none; }')
     && html.includes('body.sidebar-closed #timeline-bar[role="group"]{ left:24px; }')
     && html.includes('body.month-text-open #timeline-bar[role="group"]{ left:324px; right:444px; }'));
  ok("M3: the conditions panel stops above the taller bar and its rows never squash; the pause message sits above the bar at its left",
     html.includes("body.timeline-on #tl-warnings{ max-height:min(60vh, 520px, calc(100vh - 130px - var(--tl-foot, 0px))); }")
     && html.includes("body.timeline-on #tl-warnings > *{ flex:0 0 auto; }")
     && /#tl-toast\{ position:absolute; z-index:26; left:324px; bottom:var\(--tl-foot, 200px\);/.test(html));
  ok("⭐ M3: the playhead is .tl-playhead — the conditions panel's .tl-head is its own (a shared name squashed the panel's heading, seen in the browser)",
     (html.match(/\.tl-head\{/g) || []).length === 1 && html.includes('<div class="tl-playhead" id="tl-playhead" aria-hidden="true"></div>')
     && !/body\.wall-mode \.tl-head/.test(html));
  ok("M3: the phone shell hides the pause message and wall mode inside its ONE 767 px block (the sheet carries the month and Play)",
     html.includes("            #tl-toast, #wall-hud, #wall-hint{ display:none !important; }   /* M3 (12 Oct evening): the sheet carries the month and Play */"));
  {
    const a = html.indexOf("the M3 bar (review §2.4, mockup 3"), b = html.indexOf("===== 12 Oct 2026 — the interactivity pass");
    const css = a > 0 && b > a ? html.slice(a, b) : "";
    const sizes = [...css.matchAll(/font-size:(\d+(?:\.\d+)?)px/g), ...css.matchAll(/font:(?:\d+ )?(\d+(?:\.\d+)?)px/g)].map(m => Number(m[1]));
    ok("M3: every font size in the M3 CSS is 14 px or more (the 14 px floor; the mockup used 11-13)", css.length > 2000 && sizes.length > 10 && sizes.every(n => n >= 14), JSON.stringify(sizes));
  }

  // ---- the M3 functions against a fake page --------------------------------------------------------------------
  const mA = src.indexOf("// ===== 12 Oct 2026 (evening) — the M3 bar: the rail, the figures line");
  const mB = src.indexOf("(function initAnalysis", mA);
  ok("M3: the bar's functions are one block, after the conditions code and before initAnalysis", mA > 0 && mB > mA);
  if (mA > 0 && mB > mA) {
    const els = {};
    const mk = id => (els[id] = { id, style: {}, innerHTML: "", textContent: "", hidden: true, children: [], scrollHeight: 18, attrs: {},
      setAttribute(k, v) { this.attrs[k] = String(v); }, querySelector() { return null; },
      classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); }, toggle(c, on) { if (on) this._s.add(c); else this._s.delete(c); } } });
    ["tl-rail", "tl-years", "tl-loop", "tl-looplbl", "tl-playhead", "tl-figs", "wall-month", "wall-figs", "wall-hint-text", "wall-hud", "wall-hint",
     "tl-toast", "tl-toast-body", "tl-toast-show", "kpi-trips", "kpi-routes", "kpi-co2-day", "kpi-title", "kpi-hud", "timeline-bar"].forEach(mk);
    const body = { classList: mk("body").classList };
    const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const CONFIG = { MONTH_COUNT: 60, START_YEAR: 2026 };
    const monthLabel = i => names[(i - 1) % 12] + ' ' + (CONFIG.START_YEAR + Math.floor((i - 1) / 12));
    const TL = { on: true, month: 10, full: false, wall: false, playing: false, matrix: null, figsFallback: "" };
    const WARN = { piles: null, restr: null };
    const calls = { start: 0, stop: 0, replace: [], shown: [] };
    const document = { getElementById: id => els[id] || null, body, addEventListener() {} };
    const window = { addEventListener() {} };
    const location = { search: "?month=2026-10&wall=1", pathname: "/map/", hash: "" };
    const history = { state: null, replaceState(s, t, u) { calls.replace.push(u); } };
    let phone = false;
    const f = new Function("document", "window", "location", "history", "CONFIG", "TL", "WARN", "monthLabel", "tlLoopBounds", "monthHasVolume", "hitInMonth",
      "warnRestrictions", "warnPiles", "showCondition", "startTimeline", "stopTimeline", "setTimelineMonth", "syncTimelineFoot", "positionWarnStack",
      "map", "scheduleViewWrite", "isPhoneShell", "getComputedStyle", "setTimeout", "monthLong",
      src.slice(mA, mB) + "\nreturn { monthRangeText, countWord, tlRailMarks, renderTlRail, renderTlLoop, syncTlRail, syncTlFigs, showClashToast, hideClashToast, wallDwell, enterWallMode, exitWallMode, TOAST, WALL_DWELL_MS };");
    let M = null, err = "";
    try {
      M = f(document, window, location, history, CONFIG, TL, WARN, monthLabel,
            () => (TL.full || !(TL.matrix && TL.matrix.span)) ? [1, 60] : TL.matrix.span,
            m => !!(TL.matrix && TL.matrix.volMonths.has(m)),
            (h, m) => m === 10,
            () => new Promise(() => {}), () => new Promise(() => {}),
            (k, id) => calls.shown.push(k + ":" + id), () => { calls.start++; TL.playing = true; }, () => { calls.stop++; TL.playing = false; },
            () => {}, () => {}, () => {}, { resize() {} }, () => {}, () => phone, () => ({ lineHeight: "18px" }), () => 0,
            i => ['January','February','March','April','May','June','July','August','September','October','November','December'][(i - 1) % 12] + ' ' + (2026 + Math.floor((i - 1) / 12)));
    } catch (e) { err = e.stack || e.message; }
    ok("⭐ M3: the bar's block runs against a fake page", !!M, err);
    if (M) {
      ok("M3: month ranges read 'Sep to Dec 2026', 'Nov 2026 to Feb 2027' across a year, 'Sep – Dec 2026' for wall mode",
         M.monthRangeText(9, 12) === "Sep to Dec 2026" && M.monthRangeText(11, 14) === "Nov 2026 to Feb 2027" && M.monthRangeText(9, 12, ' – ') === "Sep – Dec 2026"
         && M.monthRangeText(10, 10) === "Oct 2026" && M.countWord(4) === "four" && M.countWord(24) === "24");
      // the matrix: R1 carries Sep-Dec, R2 only Sep; a closure in force only in October (the fake hitInMonth) on BOTH
      TL.matrix = { byRoute: { r1: { route_id: "R1", monthly: { "9": 5, "10": 5, "11": 5, "12": 5 } }, r2: { route_id: "R2", monthly: { "9": 3, "10": 0 } } },
                    volMonths: new Set([9, 10, 11, 12]), span: [9, 12] };
      WARN.restr = { R1: { hits: [{ from: "2026-10-16" }] }, R2: { hits: [{ from: "2026-10-16" }] } };
      WARN.piles = [{ months: { "10": { over: true }, "11": { over: true }, "12": { over: false } } }, { months: { "9": { over: false } } }];
      const mk1 = M.tlRailMarks();
      ok("⭐ M3 rail marks: a closure triangle only where the closure is in force on a route carrying volume that month; a red dot where a stockpile is recorded over",
         JSON.stringify([...mk1.cl]) === "[10]" && JSON.stringify([...mk1.oc].sort()) === "[10,11]", JSON.stringify([[...mk1.cl], [...mk1.oc]]));
      WARN.restr = { R2: { hits: [{ from: "2026-10-16" }] } };
      ok("M3 rail marks: ...and none for a closure on a route with nothing in that month (R2 carries 0 in October)", M.tlRailMarks().cl.size === 0);
      WARN.restr = { R1: { hits: [{ from: "2026-10-16" }] } };
      M.renderTlRail();
      const cells = (els["tl-rail"].innerHTML.match(/<i /g) || []).length;
      ok("⭐ M3 rail: one cell per month (60), a year mark each January, Sep-Dec shaded, October with all three marks",
         cells === 60 && els["tl-rail"].innerHTML.startsWith('<i data-m="1" class="yr"></i>') && els["tl-rail"].innerHTML.includes('<i data-m="13" class="yr"></i>')
         && els["tl-rail"].innerHTML.includes('<i data-m="9" class="vol"></i>') && els["tl-rail"].innerHTML.includes('<i data-m="10" class="vol cl oc"></i>')
         && els["tl-rail"].innerHTML.includes('<i data-m="11" class="vol oc"></i>') && els["tl-rail"].innerHTML.includes('<i data-m="12" class="vol"></i>')
         && els["tl-years"].innerHTML === "<span>2026</span><span>2027</span><span>2028</span><span>2029</span><span>2030</span>", cells);
      ok("⭐ M3 loop: the bracket covers Sep-Dec (from 13.3 % for 6.7 %) and the sentence names them, the 56 others shown, not played",
         Math.abs(parseFloat(els["tl-loop"].style.left) - 13.333) < 0.01 && Math.abs(parseFloat(els["tl-loop"].style.width) - 6.667) < 0.01
         && els["tl-looplbl"].innerHTML === "<b>Play loops over these four months</b> — Sep to Dec 2026, the ones with approved volume. The other 56 are shown, not played.",
         els["tl-looplbl"].innerHTML);
      TL.full = true; M.renderTlLoop();
      ok("⭐ M3 loop: Full horizon brackets all 60 and says how many of them have nothing approved",
         els["tl-loop"].style.width === "100%" && els["tl-looplbl"].innerHTML === "<b>Play loops over all 60 months</b> — Jan 2026 to Dec 2030, including the 56 with nothing approved.");
      TL.full = false; TL.wall = true; M.renderTlLoop();
      ok("M3 loop: wall mode prints just the range, and its hint says it dwells instead of pausing",
         els["tl-looplbl"].innerHTML === "<b>Sep – Dec 2026</b>" && els["wall-hint-text"].innerHTML === "Wall mode · loops Sep – Dec 2026<br>dwells 3 s on a clash month instead of pausing");
      TL.wall = false;
      const keepM = TL.matrix; TL.matrix = { byRoute: {}, volMonths: new Set(), span: null }; M.renderTlLoop();
      ok("M3 loop: a tenant with nothing approved is told so (no bracket over nothing)", els["tl-looplbl"].innerHTML.startsWith("<b>Nothing approved yet</b>"));
      TL.matrix = keepM; M.renderTlLoop();
      // the figures line
      els["kpi-trips"].textContent = "303"; els["kpi-routes"].textContent = "18"; els["kpi-co2-day"].textContent = "21.9 t"; els["kpi-title"].textContent = "Oct 2026Approved plan · forecast";
      TL.month = 10; TL.figsFallback = "18 routes · 6664 trips this month"; M.syncTlFigs();
      // REVERSED 9 Nov 2026 (v2.1 2.1-11b: the organisation's count, 2 movements a visit by default; a cap stays in visits): the bar's own figure with the count's words
      ok("⭐ M3 figures: the line under the month copies the figures bar — '303 lorry movements a day · 18 routes · 21.9 t CO₂e a day'",
         els["tl-figs"].textContent === "303 lorry movements a day · 18 routes · 21.9 t CO₂e a day", els["tl-figs"].textContent);
      els["kpi-title"].textContent = "Sep 2026 · loading figures"; M.syncTlFigs();
      ok("M3 figures: ...never another month's figures: until the bar reaches this month the line is the month's routes and trips",
         els["tl-figs"].textContent === "18 routes · 6664 trips this month");
      TL.month = 20; M.syncTlFigs();
      ok("M3 figures: a month with nothing approved says so", els["tl-figs"].textContent === "Nothing approved this month");
      TL.month = 10; els["kpi-title"].textContent = "Oct 2026 · nothing approved"; M.syncTlFigs();
      ok("M3 figures: the figures bar finding nothing in a month with volume (the filters, no stored route) reads 'Nothing approved in this view'",
         els["tl-figs"].textContent === "Nothing approved in this view");
      els["kpi-title"].textContent = "Oct 2026Approved plan"; els["kpi-routes"].textContent = "1"; els["kpi-co2-day"].textContent = "—"; M.syncTlFigs();
      ok("M3 figures: one route is '1 route'; a carbon dash is left out, never printed as a figure",
         els["tl-figs"].textContent === "303 lorry movements a day · 1 route" && els["wall-figs"].textContent === els["tl-figs"].textContent && els["wall-month"].textContent === "October 2026");   // 9 Nov 2026 (2.1-11b): the count's words
      // the pause message
      M.showClashToast(10, [{ noun: "Over capacity", what: "Stockpile <Tilton> 40,510 t", kind: "s", id: "N7" }]);
      ok("⭐ M3 pause message: names the condition (escaped), shows itself, and its Show on map goes to that condition",
         els["tl-toast"].hidden === false && els["tl-toast-body"].innerHTML === "<b>Over capacity</b> — Stockpile &lt;Tilton> 40,510 t" && M.TOAST.month === 10
         && (els["tl-toast-show"].onclick(), calls.shown[0] === "s:N7"));
      M.hideClashToast();
      ok("M3 pause message: hidden again, and it belongs to no month", els["tl-toast"].hidden === true && M.TOAST.month === null);
      TL.wall = true; M.showClashToast(10, [{ noun: "Over capacity", what: "x", kind: "s", id: "N7" }]);
      ok("M3 pause message: never in wall mode", els["tl-toast"].hidden === true);
      TL.wall = false;
      // wall mode
      const t0 = Date.now(); M.wallDwell(10); const h1 = TL.holdUntil; M.wallDwell(10); const h2 = TL.holdUntil;
      ok("⭐ M3 wall mode: a red month holds Play for 3 s; the second build of the same month does not stretch the hold",
         h1 >= t0 + M.WALL_DWELL_MS && h1 <= Date.now() + M.WALL_DWELL_MS && h2 === h1);
      phone = true; M.enterWallMode();
      ok("M3 wall mode: not on the phone shell (the sheet stays)", TL.wall === false && calls.start === 0);
      phone = false; M.enterWallMode();
      ok("⭐ M3 wall mode: entering sets the body class, starts Play and shows the big month", TL.wall === true && body.classList.contains("wall-mode") && calls.start === 1 && els["wall-hud"].hidden === false);
      M.exitWallMode();
      ok("⭐ M3 wall mode: leaving stops Play, drops the class and takes wall=1 out of the address (the month stays)",
         TL.wall === false && !body.classList.contains("wall-mode") && calls.stop === 1 && calls.replace[0] === "/map/?month=2026-10" && els["wall-hud"].hidden === true);
    }
  }
}

// ---- 13 Oct 2026: LORRY LIMITS (weight, height, width, axle) from OpenStreetMap and HERE (/api/public/limits) --------
{
  const SEC_A = "// ===== 13 Oct 2026: LORRY LIMITS", SEC_B = "// ===== end of lorry limits =====";
  const sec = cut0(src, SEC_A, SEC_B);
  const secCode = sec.split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const grpHtml = cut0(html, '<div class="control-group" id="limits-group" hidden>', '<!-- 12 Oct 2026 (mockup 7): on a phone the sheet ends');
  ok("limits: the section is in the page, in the FIRST script block (with style.load and the restrictions)",
     sec.length > 2000 && blocks[0].includes(SEC_A) && blocks[0].includes(SEC_B));
  ok("⭐ limits panel: a 'Lorry limits' group, hidden until the endpoint answers, right after the closures group",
     grpHtml.includes("<h3>Lorry limits</h3>")
     && html.indexOf('id="restrictions-group"') < html.indexOf('id="limits-group"')
     && html.indexOf('id="limits-group"') < html.indexOf('<div class="m-done">'));
  ok("⭐ limits panel: three boxes Weight · Height · Width, layer-limit-*, OFF by default, each with its count",
     ['weight', 'height', 'width'].every(k => new RegExp('<input type="checkbox" id="layer-limit-' + k + '" onchange="toggleLimits\\(\\)">').test(grpHtml)
                                          && grpHtml.includes('id="limit-count-' + k + '"'))
     && !/id="layer-limit-[a-z]+"[^>]*checked/.test(grpHtml)
     && /> Weight </.test(grpHtml) && /> Height </.test(grpHtml) && /> Width </.test(grpHtml)
     && !grpHtml.includes('layer-limit-axle'));
  ok("limits panel: the source note and the 'none loaded' line are in the group",
     grpHtml.includes('<div class="info-pop" id="info-limits" hidden><p id="limit-source">Not every limit is mapped: check the sign on site.</p></div>') && !grpHtml.includes("OpenStreetMap contributors")   // NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8): the credit is on the map
     && grpHtml.includes('<div class="control-item" id="limit-empty" hidden>') && grpHtml.includes("No lorry limits loaded for this area yet"));
  ok("⭐ limits: /api/public/limits is fetched (through CONFIG.API_BASE, like the other gated reads)",
     secCode.includes("fetch(CONFIG.API_BASE + '/public/limits')"));
  ok("⭐ limits: drawLimitSign (ONE pure drawing function) and limitCardHTML exist; the card's SVG is the same drawing",
     /function drawLimitSign\(ctx, kind, iconText, imperial, size, breach\) \{/.test(secCode)
     && /function limitCardHTML\(props\) \{/.test(secCode)
     && secCode.includes("drawLimitSign(ctx, kind, iconText, imperial, 100, breach);")
     && secCode.includes("drawLimitSign(ctx, p.kind, p.icon_text, p.imperial, LIMIT_SIGN_PX, Number(p.breach_count) > 0);"));
  ok("⭐ limits: each sign is a canvas image registered with addImage at a pixelRatio of 2 or more",
     secCode.includes("const dpr = Math.max(2, Math.ceil(window.devicePixelRatio || 1));")
     && secCode.includes("map.addImage(name, ctx.getImageData(0, 0, px, px), { pixelRatio: dpr });"));
  ok("⭐ limits zoom rule: clustered up to zoom 10 (radius 40), a plain ring below 13, the sign from 13, the label from 14, the stretch dashed red from 13",
     secCode.includes("const LIMIT_CLUSTER_MAX_ZOOM = 10;") && secCode.includes("clusterMaxZoom: LIMIT_CLUSTER_MAX_ZOOM, clusterRadius: 40")
     && secCode.includes("const LIMIT_SIGN_ZOOM = 13;") && secCode.includes("const LIMIT_LABEL_ZOOM = 14;")
     && /id: 'limit-dots', type: 'circle', source: 'limits-points', maxzoom: LIMIT_SIGN_ZOOM/.test(secCode)
     && /id: 'limit-signs', type: 'symbol', source: 'limits-points', minzoom: LIMIT_SIGN_ZOOM/.test(secCode)
     && secCode.includes("'text-field': ['step', ['zoom'], '', LIMIT_LABEL_ZOOM, ['get', '_label']]")
     && /id: 'limit-lines', type: 'line', source: 'limits-lines', minzoom: LIMIT_SIGN_ZOOM[\s\S]{0,120}'line-color': LIMIT_RED, 'line-width': 3\.5, 'line-dasharray': \[2, 1\.5\]/.test(secCode)
     && secCode.includes("const LIMIT_RED = '#C8102E';"));
  ok("limits: a clash wins a collision (symbol-sort-key, overlap off) and the label is the first thing dropped",
     secCode.includes("'icon-allow-overlap': false") && secCode.includes("'symbol-sort-key': ['get', '_sort']")
     && secCode.includes("_sort: p.breach_count > 0 ? 0 : 1") && secCode.includes("'text-optional': true"));
  ok("⭐ limits attribution: the sources carry the attribution of every source in the loaded limits (Mapbox prints it while a limit layer shows)",
     secCode.includes("const attribution = limitAttribution(fs);") && secCode.includes("attribution ? Object.assign(o, { attribution: attribution }) : o"));
  ok("⭐ limits survive a basemap switch: style.load re-adds them from the cached collection (no second fetch)",
     code.includes("if (LIM.data) ensureLimitLayers(); else loadLimits();"));
  ok("limits: the layers ride over the routes and under the sites (raiseMarks raises them first)",
     code.includes("if (typeof raiseLimits === 'function' && raiseLimits(ids)) {") && /function raiseLimits\(ids\) \{/.test(secCode));
  ok("⭐ limits click: the sign, ring, stretch and cluster are clickable (hand cursor, phone tap) and the route click gives way",
     /const CLICKABLE_LAYERS = \[[^\]]*'limit-signs', 'limit-dots', 'limit-lines', 'limit-clusters', 'area-fill', 'area-county-fill'\];/.test(code)
     && code.includes("if(typeof limitHitAt === 'function' && limitHitAt(e.point)) return;"));
  ok("⭐ limits phone: the card opens in the sheet (SHEET.card 'limit:<id>'), the desktop gets a popup",
     code.includes("if (typeof isPhoneShell === 'function' && isPhoneShell() && typeof openLimitCard === 'function') { openLimitCard(p.id); return; }")
     && /function openLimitCard\(id\) \{\s*if \(id == null \|\| id === ''\) return;\s*SHEET\.card = 'limit:' \+ id;/.test(code)
     && code.includes("limitCardHTML(f.properties)") && code.includes("setHTML(limitCardHTML(p))"));
  ok("⭐ limits conditions: buildConditions adds the limit rows for the routes on screen; 'Show on map' goes to showLimit",
     code.includes("limitConditionRows(LIM.data.features, routes.map(p => p.route_id), month).forEach(i => items.push(i));")
     && code.includes("if (kind === 'l') { if (typeof showLimit === 'function') showLimit(id); return; }")
     && code.includes("if (LIM.data && typeof TL !== 'undefined' && TL.on && typeof renderTimelineWarnings === 'function') renderTimelineWarnings(TL.month);"));
  ok("⭐ limits link / council view: the boxes are layer-* boxes, so layerBoxes() (the link) and councilOtherBoxes() (remember / restore) take them",
     code.includes("return [...document.querySelectorAll('input[type=checkbox][id^=\"layer-\"], input[type=checkbox][id^=\"restr-\"], #toggle-road-load, #toggle-carbon, #toggle-forecast')];")
     && code.includes(".filter(cb => cb.id.indexOf('layer-areas-') !== 0 && cb.id.indexOf('layer-zone-') !== 0);")
     // NARROWED 16 Oct 2026 (V7): the hook also names the dots box
     && code.includes("if (/^(layer-|restr-)/.test(id) || id === 'toggle-forecast' || id === 'loc-dots' || LINK_MODE_BOXES.includes(id)) scheduleViewWrite();"));
  ok("⭐ limits presets: 'Closures and restrictions' ticks the limit boxes while the group offers them; presetMatches reads the same presetLayers",
     code.includes("if (k.indexOf('limit-') === 0 && presetLimitsAvailable()) on.add(k);")
     && /function presetLimitsAvailable\(\) \{/.test(code) && code.includes("const want = presetLayers(p);\n        return layerBoxes()"));
  ok("🔴 limits wording: no 'truck', no banned public words, no team id in the new code or the group",
     !/truck/i.test(sec + grpHtml) && !/\b(optimi[sz]e|predict|real-time|AI|secure|live tracking|telematics)\b/.test(sec + grpHtml)
     && !/IPT\d|'IPT|"IPT/.test(sec + grpHtml));

  // ---- the sandbox: the section run against plain data, a recording 2D context and a fake map ----
  const escSrc = (/const escHtml = (s => [^\n]+);/.exec(html) || [])[1];
  let escHtml = null; try { escHtml = new Function("return " + escSrc)(); } catch (e) {}
  ok("limits (sandbox): the page's own escHtml is read for the sandbox", typeof escHtml === 'function' && escHtml("<b>'") === '&lt;b&gt;&#39;');
  let unit = 'km';
  const KM_PER_MI = 1.609344;
  const DU = () => unit, fmtDist = (km, dp) => (unit === 'mi' ? km / KM_PER_MI : km).toFixed(dp == null ? 1 : dp);
  const byId = {};
  const el = id => {
    const o = { id, hidden: false, checked: false, textContent: '', classes: new Set(), dispatchEvent() { return true; } };
    o.classList = { toggle: (c, on) => { if (on) o.classes.add(c); else o.classes.delete(c); } };
    byId[id] = o;
    return o;
  };
  ['limits-group', 'limit-boxes', 'limit-empty', 'limit-source', 'limit-count-weight', 'limit-count-height', 'limit-count-width',
   'limit-row-weight', 'limit-row-height', 'limit-row-width', 'layer-limit-weight', 'layer-limit-height', 'layer-limit-width'].forEach(id => el(id));
  byId['limits-group'].hidden = true;
  function fakeCtx(noMeasure) {
    const calls = [];
    const c = { calls, fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
      beginPath() { calls.push(['beginPath']); }, arc(...a) { calls.push(['arc', ...a]); }, moveTo(...a) { calls.push(['moveTo', ...a]); },
      lineTo(...a) { calls.push(['lineTo', ...a]); }, closePath() { calls.push(['closePath']); },
      fill() { calls.push(['fill', this.fillStyle]); }, stroke() { calls.push(['stroke', this.strokeStyle, this.lineWidth]); },
      fillText(t, x, y) { calls.push(['fillText', t, x, y, this.font, this.fillStyle]); },
      scale(x, y) { calls.push(['scale', x, y]); }, getImageData(x, y, w, h) { return { width: w, height: h, data: new Uint8Array(4) }; } };
    if (!noMeasure) c.measureText = function (t) { const m = /([\d.]+)px/.exec(this.font); return { width: String(t).length * (m ? +m[1] : 10) * 0.6 }; };
    return c;
  }
  const canvases = [];
  const document = { getElementById: id => byId[id] || null,
                     createElement: t => { const cv = { tag: t, width: 0, height: 0, ctx: fakeCtx(), getContext() { return this.ctx; } }; canvases.push(cv); return cv; } };
  const window = { devicePixelRatio: 1, innerHeight: 800 };
  // the fake map: sources, layers, images, handlers
  const M = { sources: {}, layers: {}, order: [], images: {}, handlers: [], vis: {}, moved: [] };
  const map = {
    isStyleLoaded: () => true, once() {}, hasImage: n => !!M.images[n], addImage: (n, img, o) => { M.images[n] = { img, o }; },
    getSource: id => M.sources[id] ? { setData: d => { M.sources[id].data = d; }, getClusterExpansionZoom() {} } : undefined,
    addSource: (id, o) => { M.sources[id] = Object.assign({}, o); },
    getLayer: id => M.layers[id], addLayer: l => { M.layers[l.id] = l; M.order.push(l.id); M.vis[l.id] = l.layout && l.layout.visibility; },
    setLayoutProperty: (id, k, v) => { if (k === 'visibility') M.vis[id] = v; },
    on: (...a) => { M.handlers.push(a); }, getStyle: () => ({ layers: M.order.map(id => ({ id })) }), moveLayer: id => { M.moved.push(id); },
    queryRenderedFeatures: () => [], getCanvas: () => ({ style: {} }), getZoom: () => 9,
  };
  let fetchAnswer = null;
  const fetch = () => fetchAnswer;
  const quiet = { warn() {}, log() {}, info() {} };
  let L = null, lerr = '';
  try {
    L = new Function("escHtml", "DU", "fmtDist", "document", "window", "map", "mapboxgl", "CONFIG", "MARK_LAYERS", "raiseMarks", "fetch", "console", "styleReady",
      sec + "\nreturn { drawLimitSign, limitSignSVG, limitCardHTML, limitConditionRows, limitChipText, limitAppliesText, limitValueText, limitLengthText, limitDate,"
          + " limitPointFeatures, limitLineFeatures, limitAttribution, limitImageName, loadLimits, renderLimitGroup, ensureLimitLayers, toggleLimits, raiseLimits, LIM };")(
      escHtml, DU, fmtDist, document, window, map, { Popup: function () { return { setLngLat() { return this; }, setHTML() { return this; }, addTo() { return this; } }; } },
      { API_BASE: '/api' }, ['site-gates', 'locations', 'site-gates-label'], () => {}, fetch, quiet, () => true);
  } catch (e) { lerr = String(e && e.stack || e); }
  ok("limits (sandbox): the section runs against plain data, a recording context and a fake map", !!L, lerr.slice(0, 400));
  if (L) {
    // -- the sign --
    const drawn = (kind, t, imp, breach, noMeasure) => { const c = fakeCtx(noMeasure); L.drawLimitSign(c, kind, t, imp, 34, breach); return c.calls; };
    const texts = cs => cs.filter(c => c[0] === 'fillText').map(c => c[1]);
    const w = drawn('weight', '7.5T', null, false);
    ok("⭐ drawLimitSign (sandbox): the ring is stroked in the sign red #C8102E, over a white face",
       w.some(c => c[0] === 'stroke' && c[1] === '#C8102E') && w.find(c => c[0] === 'fill')[1] === '#FFFFFF'
       && w.filter(c => c[0] === 'arc').length === 1);
    ok("⭐ drawLimitSign (sandbox): the weight legend '7.5T' is drawn in black, and nothing else (no triangles, no '!')",
       JSON.stringify(texts(w)) === '["7.5T"]' && w.find(c => c[0] === 'fillText')[5] === '#111111' && !w.some(c => c[0] === 'lineTo'));
    const h = drawn('height', '4.4m', "14'6\"", false);
    const hTxt = h.filter(c => c[0] === 'fillText');
    ok("⭐ drawLimitSign (sandbox): height draws two triangle PATHS (down at the top, up at the bottom) and imperial OVER metric",
       h.filter(c => c[0] === 'moveTo').length === 2 && h.filter(c => c[0] === 'lineTo').length === 4 && h.filter(c => c[0] === 'closePath').length === 2
       && (() => { const mv = h.filter(c => c[0] === 'moveTo'), ln = h.filter(c => c[0] === 'lineTo');
                   return mv[0][2] < 17 && ln[1][2] > mv[0][2] && mv[1][2] > 17 && ln[3][2] < mv[1][2]; })()
       && hTxt.length === 2 && hTxt[0][1] === "14'6\"" && hTxt[1][1] === '4.4m' && hTxt[0][3] < hTxt[1][3], JSON.stringify(h.slice(0, 12)));
    const wd = drawn('width', '2.0m', "6'6\"", false);
    ok("drawLimitSign (sandbox): width draws the triangles at the left and right pointing IN, imperial over metric",
       (() => { const mv = wd.filter(c => c[0] === 'moveTo'), ln = wd.filter(c => c[0] === 'lineTo');
                return mv.length === 2 && mv[0][1] < 17 && ln[1][1] > mv[0][1] && mv[1][1] > 17 && ln[3][1] < mv[1][1]; })()
       && JSON.stringify(texts(wd)) === JSON.stringify(["6'6\"", '2.0m']));
    ok("drawLimitSign (sandbox): height with no imperial figure draws the metric alone",
       JSON.stringify(texts(drawn('height', '4.4m', null, false))) === '["4.4m"]');
    ok("drawLimitSign (sandbox): axle draws its legend over 'per axle'", JSON.stringify(texts(drawn('axle', '10T', null, false))) === '["10T","per axle"]');
    const b = drawn('weight', '7.5T', null, true);
    ok("⭐ drawLimitSign (sandbox): a clash adds a solid red disc with a white '!' at the top right — and only a clash",
       texts(b).includes('!') && !texts(w).includes('!') && !texts(h).includes('!')
       && b.filter(c => c[0] === 'arc').length === 2 && b.filter(c => c[0] === 'arc')[1][1] > 17 && b.filter(c => c[0] === 'arc')[1][2] < 17
       && b.some(c => c[0] === 'fill' && c[1] === '#C8102E') && b.find(c => c[0] === 'fillText' && c[1] === '!')[5] === '#FFFFFF');
    ok("drawLimitSign (sandbox): a context with no measureText still draws", JSON.stringify(texts(drawn('weight', '7.5T', null, false, true))) === '["7.5T"]');
    const svg = L.limitSignSVG('height', '4.4m', "14'6\"", true, 44);
    ok("limits (sandbox): the card's SVG is the same drawing (ring in #C8102E, the legends escaped, the '!' for a clash)",
       /^<svg [^>]*viewBox="0 0 100 100" width="44"/.test(svg) && svg.includes('stroke="#C8102E"') && svg.includes('>14&#39;6&quot;</text>')
       && svg.includes('>4.4m</text>') && svg.includes('>!</text>') && (svg.match(/<path /g) || []).length === 2);
    // -- the card --
    const W = { id: 'osm:w1:weight', kind: 'weight', value: 7.5, unit: 't', label: 'Weight limit 7.5 t', headline: 'Weight limit 7.5 t · Back Lane',
                icon_text: '7.5T', imperial: null, signed: null, name: 'Back Lane', ref: null, exceptions: 'Except for access', source: 'osm',
                source_label: 'OpenStreetMap', attribution: '© OpenStreetMap contributors (ODbL)', fetched_at: '2026-10-13T10:00:00+00:00',
                length_m: 240.5, geom_type: 'LineString', anchor: [-0.92, 52.47],
                breaches: [{ route_id: 'R004', vehicle: 'Artic Tipper (44t)', vehicle_value: 44.0, leg: 'loaded' }], breach_count: 1 };
    const H = { id: 'osm:n7:height', kind: 'height', value: 4.4, unit: 'm', label: 'Height limit 4.4 m', icon_text: '4.4m', imperial: "14'6\"",
                name: 'Kettering Road', ref: 'A6', exceptions: null, source: 'here', source_label: 'HERE', attribution: '© HERE',
                fetched_at: '2026-10-12T08:00:00+00:00', length_m: null, geom_type: 'Point', anchor: [-0.9, 52.48], breaches: [], breach_count: 0 };
    const cw = L.limitCardHTML(W);
    ok("⭐ limitCardHTML (sandbox): a weight limit with 'Except for access' and one breach",
       cw.includes('7.5 t') && cw.includes('Except for access') && cw.includes('R004 · Artic Tipper (44t) · loaded')
       && cw.includes('Advisory: check the signed limit on site') && cw.includes('© OpenStreetMap contributors')
       && cw.includes('<div class="lim-title">Weight limit 7.5 t</div>') && cw.includes('Vehicles over 7.5 t')
       && cw.includes('OpenStreetMap · fetched 13 Oct 2026') && cw.includes('Back Lane · 241 m of road') && cw.includes('lim-v over') && cw.includes('<svg '), cw);
    ok("limitCardHTML (sandbox): Mapbox's stringified properties give the same card", L.limitCardHTML(Object.assign({}, W,
       { breaches: JSON.stringify(W.breaches), anchor: JSON.stringify(W.anchor), breach_count: '1' })) === cw);
    const ch = L.limitCardHTML(H);
    ok("⭐ limitCardHTML (sandbox): a height limit says its imperial figure (14'6\", escaped) and who it applies to; no breach: 'None of the planned routes'",
       ch.includes(escHtml("14'6\"")) && ch.includes('Vehicles taller than 4.4 m (' + escHtml("14'6\"") + ')') && ch.includes('None of the planned routes')
       && ch.includes('None recorded') && ch.includes('Kettering Road (A6)') && ch.includes('HERE · fetched 12 Oct 2026') && ch.includes('© HERE')
       && !ch.includes('lim-v over') && !ch.includes('of road'), ch);
    const evil = L.limitCardHTML(Object.assign({}, W, { name: '<b>Evil</b> Lane', exceptions: '<img src=x onerror=alert(1)>',
                                                        breaches: [{ route_id: '<i>R9</i>', vehicle: '"V"', leg: 'return' }] }));
    ok("⭐ limitCardHTML (sandbox): every interpolated string is escaped (a road named '<b>Evil</b> Lane')",
       !evil.includes('<b>Evil') && evil.includes('&lt;b&gt;Evil&lt;/b&gt; Lane') && !evil.includes('<img') && !evil.includes('<i>R9')
       && evil.includes('&lt;i&gt;R9&lt;/i&gt; · &quot;V&quot; · going back empty'));
    ok("limitCardHTML (sandbox): both legs of one route and vehicle read as one line ('loaded and going back empty')",
       L.limitCardHTML(Object.assign({}, W, { breaches: [{ route_id: 'R004', vehicle: 'Artic Tipper (44t)', leg: 'return' }, W.breaches[0]], breach_count: 2 }))
        .includes('R004 · Artic Tipper (44t) · loaded and going back empty'));
    ok("limitCardHTML (sandbox): an axle limit applies 'per axle'; a width limit 'wider than' with its imperial figure",
       L.limitAppliesText({ kind: 'axle', value: 10, unit: 't' }) === 'Vehicles over 10 t per axle'
       && L.limitAppliesText({ kind: 'width', value: 2, unit: 'm', imperial: "6'6\"" }) === "Vehicles wider than 2.0 m (6'6\")");
    unit = 'mi';
    ok("limits (sandbox): the length is in the tenant's unit (DU): miles on a mi tenant", L.limitCardHTML(W).includes('Back Lane · 0.15 mi of road')
       && L.limitLengthText(5000) === '3.1 mi');
    unit = 'km';
    ok("limits (sandbox): metres under a km, km above; nothing for no length", L.limitLengthText(240.5) === '241 m' && L.limitLengthText(2500) === '2.5 km'
       && L.limitLengthText(null) === '' && L.limitLengthText(0) === '');
    ok("limits (sandbox): the values read as the signs print them", L.limitValueText('weight', 7.5, 't') === '7.5 t' && L.limitValueText('weight', 18, 't') === '18 t'
       && L.limitValueText('height', 4, 'm') === '4.0 m' && L.limitValueText('height', 4.27, 'm') === '4.27 m' && L.limitDate('2026-10-13T10:00:00+00:00') === '13 Oct 2026');
    // -- the label chip --
    ok("⭐ limits (sandbox): the label beside the sign — weight with its exception and road, height as low headroom with imperial, width",
       L.limitChipText(W) === '7.5 t · except for access · Back Lane'
       && L.limitChipText(H) === "Low headroom 4.4 m (14'6\") · Kettering Road"
       && L.limitChipText({ kind: 'width', value: 2, unit: 'm', imperial: "6'6\"" }) === "Width 2.0 m (6'6\")"
       && L.limitChipText({ kind: 'axle', value: 10, unit: 't' }) === '10 t per axle');
    // -- the Conditions rows --
    const F = p => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p.anchor }, properties: p });
    const R9 = Object.assign({}, W, { id: 'osm:w9:weight', breaches: [{ route_id: 'R009', vehicle: 'Rigid 8-wheel (32t)', leg: 'loaded' }] });
    const AX = Object.assign({}, W, { id: 'osm:w5:axle', kind: 'axle', value: 10, icon_text: '10T', name: null, ref: 'B6047',
                                      breaches: [{ route_id: 'R004', vehicle: 'Artic Tipper (44t)', leg: 'loaded' }, { route_id: 'R004', vehicle: 'Artic Tipper (44t)', leg: 'return' },
                                                 { route_id: 'R001', vehicle: 'Rigid 8-wheel (32t)', leg: 'loaded' }], breach_count: 3 });
    const rows = L.limitConditionRows([F(W), F(H), F(R9), F(AX)], ['R004', 'R001'], 10);
    // REVERSED 10 Nov 2026 (F10, C3): one row per ROAD, keyed by kind, value, exception and road; the row says the sign's
    // exception and names no supplier ("(OpenStreetMap)" left the row; the sign's card keeps its Source row)
    ok("⭐ limits conditions (sandbox): one WARNING row per road a route in use is over; a route not in use this month gives none",
       rows.length === 2 && rows[0].key === 'l|weight|7.5|except for access|Back Lane|10' && rows[0].lvl === 'warn' && rows[0].kind === 'l' && rows[0].id === 'osm:w1:weight'
       && rows[0].who === 'R004' && rows[0].noun === 'Over a weight limit'
       && rows[0].what === 'R004 · Artic Tipper (44t) · 7.5 t, except for access · Back Lane', JSON.stringify(rows));
    ok("limits conditions (sandbox): an axle limit is 'an axle weight limit', on its ref when unnamed; two legs of one route count once, both routes listed",
       rows[1].noun === 'Over an axle weight limit' && rows[1].what === 'R001, R004 · 10 t, except for access · B6047', rows[1].what);
    ok("limits conditions (sandbox): no route in use, no rows; a standing limit has no dates, so every month gets its row",
       L.limitConditionRows([F(W)], [], 10).length === 0 && L.limitConditionRows([F(W)], ['R004'], 37)[0].key === 'l|weight|7.5|except for access|Back Lane|37');
    // -- the map sources --
    const LN = Object.assign({}, W, { id: 'osm:w2:height', kind: 'height', value: 4, icon_text: '4.0m', imperial: "13'1\"", breaches: [], breach_count: 0 });
    const FC = { type: 'FeatureCollection', features: [
      { type: 'Feature', geometry: { type: 'LineString', coordinates: [[-0.93, 52.47], [-0.91, 52.47]] }, properties: W },
      F(H), { type: 'Feature', geometry: { type: 'LineString', coordinates: [[-0.8, 52.4], [-0.79, 52.41]] }, properties: LN }, F(AX)] };
    const pw = L.limitPointFeatures(FC, { weight: true, height: false, width: false });
    ok("⭐ limits (sandbox): the clustered source holds the ticked kinds only (axle rides with Weight), at each limit's anchor, a clash sorted first",
       pw.features.length === 2 && pw.features.every(f => f.geometry.type === 'Point') && JSON.stringify(pw.features[0].geometry.coordinates) === '[-0.92,52.47]'
       && pw.features.map(f => f.properties.kind).join(',') === 'weight,axle' && pw.features[0].properties._sort === 0
       && pw.features[0].properties._img === L.limitImageName('weight', '7.5T', null, true) && pw.features[0].properties._label === '7.5 t · except for access · Back Lane');
    ok("limits (sandbox): the dashed stretches are the LINE limits of the ticked kinds", L.limitLineFeatures(FC, { weight: false, height: true }).features.length === 1
       && L.limitLineFeatures(FC, { weight: true, height: true }).features.length === 2 && L.limitLineFeatures(FC, {}).features.length === 0);
    ok("⭐ limits attribution (sandbox): every source present, once each", L.limitAttribution(FC.features) === '© OpenStreetMap contributors (ODbL) · © HERE'
       && L.limitAttribution([F(W)]) === '© OpenStreetMap contributors (ODbL)' && L.limitAttribution([]) === '');
    ok("limits (sandbox): raiseLimits puts the limits under the marks, and does nothing when they already are",
       L.raiseLimits(['a', 'limit-signs', 'b', 'locations']) === true && M.moved.join(',') === 'limit-signs'
       && L.raiseLimits(['a', 'limit-lines', 'limit-signs', 'site-gates', 'locations']) === false && L.raiseLimits(['a', 'b']) === false);
    M.moved.length = 0;
    // -- the load: the group, the counts, the layers, the images, the attribution --
    fetchAnswer = Promise.resolve({ ok: true, json: () => Promise.resolve(FC) });
    ASYNC_PINS.push(L.loadLimits().then(() => {
      ok("⭐ limits load (sandbox): the group shows with the counts (axle counted with Weight), the empty note hidden",
         !byId['limits-group'].hidden && byId['limit-count-weight'].textContent === '2' && byId['limit-count-height'].textContent === '2'
         && byId['limit-count-width'].textContent === '0' && byId['limit-row-width'].classes.has('dim') && !byId['limit-row-weight'].classes.has('dim')
         && !byId['limit-boxes'].hidden && byId['limit-empty'].hidden
         && byId['limit-source'].textContent === 'Not every limit is mapped: check the sign on site.');   // NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8)
      const ps = M.sources['limits-points'], ls = M.sources['limits-lines'];
      ok("⭐ limits load (sandbox): a clustered point source (max zoom 10, radius 40) and a line source, both carrying the attribution",
         ps && ps.cluster === true && ps.clusterMaxZoom === 10 && ps.clusterRadius === 40 && ls
         && ps.attribution === '© OpenStreetMap contributors (ODbL) · © HERE' && ls.attribution === ps.attribution);
      ok("⭐ limits load (sandbox): OFF by default — five layers added, all hidden, nothing in the sources",
         ['limit-lines', 'limit-clusters', 'limit-cluster-count', 'limit-dots', 'limit-signs'].every(id => M.layers[id] && M.vis[id] === 'none')
         && ps.data.features.length === 0 && ls.data.features.length === 0);
      const imgs = Object.keys(M.images);
      ok("⭐ limits load (sandbox): one image per distinct sign, at pixelRatio 2 (a 1x screen), 68 px for a 34 px sign",
         imgs.length === 4 && imgs.includes(L.limitImageName('weight', '7.5T', null, true)) && imgs.includes(L.limitImageName('height', '4.4m', "14'6\"", false))
         && Object.values(M.images).every(i => i.o.pixelRatio === 2 && i.img.width === 68) && canvases.length === 4
         && canvases.every(cv => cv.ctx.calls.some(c => c[0] === 'stroke' && c[1] === '#C8102E')));
      byId['layer-limit-height'].checked = true; L.toggleLimits();
      ok("⭐ limits toggle (sandbox): ticking Height shows the layers with the height limits only (point and stretch); no image drawn twice",
         ['limit-lines', 'limit-signs', 'limit-dots', 'limit-clusters'].every(id => M.vis[id] === 'visible')
         && M.sources['limits-points'].data.features.map(f => f.properties.kind).join(',') === 'height,height'
         && M.sources['limits-lines'].data.features.length === 1 && canvases.length === 4);
      byId['layer-limit-height'].checked = false; L.toggleLimits();
      ok("limits toggle (sandbox): unticking the last box hides every limit layer (so its attribution goes too)",
         ['limit-lines', 'limit-clusters', 'limit-cluster-count', 'limit-dots', 'limit-signs'].every(id => M.vis[id] === 'none'));
      ok("limits (sandbox): the clicks are wired once (four layers, hand cursor and click)",
         M.handlers.filter(h => h[0] === 'click' && /^limit-/.test(h[1])).length === 4 && M.handlers.filter(h => h[0] === 'mouseenter').length === 4);
      // 13 Oct 2026, seen in Chrome: the map never went 'idle' again after the limits arrived, so they were never drawn.
      // With the style "not loaded" and an idle that never comes, the layers must still be added straight away.
      const savedIsLoaded = map.isStyleLoaded; let idleArmed = 0;
      const savedOnce = map.once; map.isStyleLoaded = () => false; map.once = (ev) => { if (ev === 'idle') idleArmed++; };
      ['limit-lines', 'limit-clusters', 'limit-cluster-count', 'limit-dots', 'limit-signs'].forEach(id => { delete M.layers[id]; });
      delete M.sources['limits-points']; delete M.sources['limits-lines'];
      L.ensureLimitLayers(); L.ensureLimitLayers();
      ok("⭐ limits (sandbox): the style 'not loaded' and no idle coming — the five layers and two sources are still added at once",
         ['limit-lines', 'limit-clusters', 'limit-cluster-count', 'limit-dots', 'limit-signs'].every(id => M.layers[id])
         && M.sources['limits-points'] && M.sources['limits-lines']);
      ok("...and NO idle wait is armed at all (narrowed 28 Oct 2026: was one per call; the gate is styleReady())", idleArmed === 0, String(idleArmed));
      map.isStyleLoaded = savedIsLoaded; map.once = savedOnce;
      ok("limits (source): a route's hover card gives way over a lorry limit (seen in Chrome 13 Oct)",
         // NARROWED 10 Nov 2026 (2.1-4): the hide's body now also forgets a pending road tip
         /\|\| \(typeof limitHitAt === 'function' && limitHitAt\(e\.point\)\)\) \{\s*card\.hidden = true; HOVER\.key = '';[^\n]*\n[^\n]*SECSEL\.tip\.key = '';[^\n]*\n\s*return;/.test(code));
      ok("limits (source): the card scrolls inside the popup instead of running off the map",
         html.includes(".lim-card{ font-size:14px; line-height:1.4; color:var(--ink); min-width:230px; max-height:min(52vh, 380px); overflow-y:auto; }"));
      ok("limits (source): the add gates on styleReady() and nothing else (reversed 28 Oct 2026: was the try-now-retry-on-idle net)",
         /function ensureLimitLayers\(\) \{\s*if \(!LIM\.data\) return;[\s\S]{0,500}if \(!styleReady\(\)\) return;\s*addLimitLayers\(\);\s*\}/.test(code)
         && !code.includes("setTimeout(ensureLimitLayers, 500)") && !code.includes("LIM.idleArmed"));
      // an empty collection: the note, no boxes; a failed read: no group
      L.LIM.data = { type: 'FeatureCollection', features: [] }; L.renderLimitGroup();
      ok("⭐ limits (sandbox): nothing loaded yet: the group shows 'No lorry limits loaded for this area yet' instead of the boxes",
         !byId['limits-group'].hidden && byId['limit-boxes'].hidden && !byId['limit-empty'].hidden);
      L.LIM.data = null; fetchAnswer = Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
      return L.loadLimits().then(() => {
        ok("⭐ limits (sandbox): the endpoint failing hides the group and nothing throws", byId['limits-group'].hidden === true && L.LIM.failed === true);
      });
    }));
  }
}

// ---- 13 Oct 2026 (the user): PRESET VIEWS at the top of the panel ------------------------------------------------------
{
  const nb = newBlockSrc(), nbc = newBlockCode();
  // NARROWED 19 Oct 2026 (the user: map controls, council view and labels) ("logical order"): the forecast box (Month, Heat map) is inserted ABOVE Views
  // (`top.insertAdjacentHTML('beforebegin', ...)`); Views is the first STATIC group, above Filter routes; its note behind an "i"
  ok("⭐ presets: a 'Views' group is the first static group of the panel (above Filter routes, under Month and Heat map), its buttons built by renderPresets()",
     /<div class="control-group" id="preset-group">\n        <div class="ctl-head"><h3>Views<\/h3><button type="button" class="info-i" aria-expanded="false" aria-controls="info-views"/.test(html)
     && html.includes('<div class="preset-views" id="preset-views" role="group" aria-label="Preset views"></div>')
     && html.indexOf('id="preset-group"') < html.indexOf('<h3>Filter routes</h3>') && html.indexOf('id="preset-group"') > html.indexOf('id="main-sidebar"')
     && code.includes("const top = document.getElementById('preset-group');")
     && code.includes("if (top) top.insertAdjacentHTML('beforebegin', pluginUI); else sidebar.insertAdjacentHTML('beforeend', pluginUI);"));
  ok("⭐ presets: the six views, in the user's order and words",
     nbc.includes("{ key: 'councils-movements', label: 'Councils: movements', council: 'movements' },\n        { key: 'councils-carbon', label: 'Councils: carbon', council: 'carbon' },\n        { key: 'busiest-roads', label: 'Busiest roads', heat: 'volume' },\n        { key: 'route-carbon', label: 'Route carbon', heat: 'carbon' },\n        { key: 'closures', label: 'Closures and restrictions', closures: true },\n        { key: 'everything', label: 'Everything' },"));
  ok("⭐ presets: a view outside the council view LEAVES it first (its restore would fight the boxes), sets the boxes, then the heat map",
     /if \(typeof leaveCouncilView === 'function'\) leaveCouncilView\(\);\s*const want = presetLayers\(p\);\s*layerBoxes\(\)\.filter\(cb => !HEAT_RADIO_IDS\.includes\(cb\.id\)\)\.forEach\(cb => flip\(cb, want\.has\(layerKey\(cb\.id\)\)\)\);\s*const radio = /.test(nbc));
  ok("presets: every box a view changes dispatches 'change' (its own handler and the link listener run as for a click)",
     nbc.includes("const flip = (cb, v) => { if (cb && !!cb.checked !== v) { cb.checked = v; cb.dispatchEvent(new Event('change', { bubbles: true })); } };")
     && nbc.includes("radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true }));"));
  ok("presets: a council view sets the colouring BEFORE ticking the boxes; council views are left out when the tenant has no council areas",
     /setAreaMode\(p\.council\);\s*flip\(document\.getElementById\('layer-areas-district'\), true\);\s*flip\(document\.getElementById\('layer-areas-county'\), true\);/.test(nbc)
     && nbc.includes("const list = PRESETS.filter(p => !p.council || presetCouncilAvailable());"));
  ok("⭐ presets: the phone gets them in the Layers sheet (the panel is the sheet) at 48 px, and picking one lowers the sheet",
     html.includes(".preset-chip{ min-height:48px; padding:0 14px; }")
     && nbc.includes("if (typeof isPhoneShell === 'function' && isPhoneShell() && typeof closeLayersSheet === 'function') closeLayersSheet();"));
  ok("⭐ presets link: the council colouring travels as &council=carbon (only while By council is on), and is read back before the boxes are ticked",
     nbc.includes("if (v.council === 'carbon') q.set('council', 'carbon');")
     // NARROWED 16 Oct 2026 (V7): decode and currentView go on to the marks; the dots box is set between the colouring
     // and the boxes, so the colouring is still read back before the boxes are ticked
     && nbc.includes("council: q.get('council') === 'carbon' ? 'carbon' : null,")
     && nbc.includes("council: (typeof councilFocus === 'function' && councilFocus() && typeof AREAS !== 'undefined' && AREAS.mode === 'carbon') ? 'carbon' : null,")
     && /if \(v\.council === 'carbon' && typeof AREAS !== 'undefined'\) AREAS\.mode = 'carbon';[\s\S]{0,400}?if \(v\.layers\) \{/.test(nbc)
     && code.includes("if (typeof scheduleViewWrite === 'function') scheduleViewWrite();\n        if (typeof schedulePresetRender === 'function') schedulePresetRender();\n    }"));
  ok("presets: the banned public words are not in the preset labels or note",
     !/\b(optimi[sz]e|predict|real-time|AI|secure|live tracking)\b/i.test(cut0(html, 'id="preset-group"', '</div>\n\n') + cut0(nb, 'const PRESETS = [', '];')));

  // the sandbox: the last block against a fake DOM whose boxes behave as the page's (radio group, the council view's
  // contract: the first council box unticks the others and remembers them, leaving ticks them back, the heat map goes Off)
  const byId = {}, order = [];
  const evs = [];
  const mk = (id, checked, type) => { const el = { id, type: type || 'checkbox', checked: !!checked, hidden: false, innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, attrs: {},
      options: [], selectedIndex: 0, setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; }, focus() {}, addEventListener() {},
      querySelector() { return null; }, querySelectorAll() { return []; }, getBoundingClientRect() { return { left: 0, top: 0, width: 300, height: 100, right: 300, bottom: 100 }; },
      dispatchEvent(e) { evs.push(id); onChange(el); return true; } };
    byId[id] = el; return el; };
  // the page's boxes (defaults as shipped: the closures' box off, the council boxes off)
  [['layer-alignment', 1], ['layer-ws-bounds', 1], ['layer-chainage', 0], ['layer-nodes', 1], ['layer-gates', 1], ['layer-zones', 1], ['layer-zone-closure', 1],
   ['layer-zone-works', 1], ['layer-rail', 1], ['layer-inbound', 1], ['layer-outbound', 1], ['layer-temp', 1], ['layer-alts', 0],
   ['layer-areas-district', 0], ['layer-areas-county', 0], ['restr-nh_closures', 0],
   // 13 Oct 2026: the lorry-limit boxes (off as shipped; their group shown, limits loaded)
   ['layer-limit-weight', 0], ['layer-limit-height', 0], ['layer-limit-width', 0]].forEach(([id, on]) => order.push(mk(id, on)));
  const heatOff = mk('heat-off', 1, 'radio'), rl = mk('toggle-road-load', 0, 'radio'), co = mk('toggle-carbon', 0, 'radio'), fc = mk('toggle-forecast', 0);
  ['preset-views', 'council-group', 'limits-group', 'limit-boxes', 'm-sheet', 'filter-origin', 'filter-dest', 'filter-discipline', 'filter-ipt', 'layers-box', 'sidebar-close', 'toggle-x'].forEach(id => mk(id, 0, 'div'));
  ['filter-origin', 'filter-dest', 'filter-discipline', 'filter-ipt'].forEach(id => { byId[id].value = 'ALL'; byId[id].options = [{ value: 'ALL', textContent: 'All' }]; });
  const COUNCIL = { saved: null }, calls = { leave: 0, timeline: 0, sheet: 0 };
  const AREAS = { mode: 'movements' };
  const councilOn = () => byId['layer-areas-district'].checked || byId['layer-areas-county'].checked;
  const others = () => order.filter(b => /^(layer-|restr-)/.test(b.id) && !/^layer-(areas|zone)-/.test(b.id));
  function onChange(el) {
    if (el.type === 'radio' && el.checked) [heatOff, rl, co].forEach(r => { if (r !== el) r.checked = false; });
    if (/^layer-areas-/.test(el.id)) {           // the council view's contract (toggleAreaTier + councilSolo)
      if (councilOn() && COUNCIL.saved === null) { COUNCIL.saved = others().filter(b => b.checked).map(b => b.id); others().forEach(b => { if (b.checked) { b.checked = false; b.dispatchEvent({}); } }); }
      else if (!councilOn() && COUNCIL.saved !== null) { const ids = COUNCIL.saved; COUNCIL.saved = null; ids.forEach(i => { if (!byId[i].checked) { byId[i].checked = true; byId[i].dispatchEvent({}); } }); }
      if (el.checked) { heatOff.checked = true; rl.checked = false; co.checked = false; }
    }
    if ((el === rl || el === co) && el.checked) calls.timeline++;
  }
  const fakeGlobals = {
    AREAS, councilFocus: councilOn, heatMode: () => rl.checked ? 'volume' : co.checked ? 'carbon' : null,
    leaveCouncilView: () => { calls.leave++; if (!councilOn()) return; byId['layer-areas-district'].checked = false; byId['layer-areas-county'].checked = false; onChange(byId['layer-areas-district']); },
    setAreaMode: m => { AREAS.mode = m === 'carbon' ? 'carbon' : 'movements'; }, closeLayersSheet: () => { calls.sheet++; }, Event: function (t) { this.type = t; },
  };
  const savedGlobals = {}; Object.keys(fakeGlobals).forEach(k => { savedGlobals[k] = globalThis[k]; });
  Object.assign(globalThis, fakeGlobals);
  const document = {
    getElementById: id => byId[id] || null,
    querySelectorAll: s => /layer-|restr-|toggle-/.test(s) ? order.concat([rl, co, fc]).filter(b => /layer-|restr-/.test(s) && /^(layer-|restr-)/.test(b.id) || ['toggle-road-load', 'toggle-carbon', 'toggle-forecast'].includes(b.id)) : [],
    addEventListener() {}, createElement: () => mk('x' + Math.random(), 0, 'div'), body: { appendChild() {}, classList: { add() {}, remove() {}, toggle() {} } }, activeElement: null,
  };
  const TL = { on: false, playing: false, month: 10, matrix: null };
  const location = { origin: 'https://app.wayscope.test', pathname: '/map/', search: '', hash: '' };
  const history = { replaceState(s, t, u) { const q = u.indexOf('?'); location.search = q >= 0 ? u.slice(q) : ''; } };
  let phone = false, sheetOpen = false;
  const window = { matchMedia: () => ({ matches: phone, addEventListener() {} }), innerWidth: 1280, innerHeight: 800 };
  const map = { touchPitch: { disable() {}, enable() {} }, dragRotate: { disable() {}, enable() {} }, setFeatureState() {}, getContainer: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0 }) }), resize() {}, on() {} };
  let P = null, err = '';
  const BASEMAP_FAKE = { shown: 'mapbox://styles/mapbox/light-v11', pending: null };   // 27 Oct 2026 (8a): the held basemap the link reads
  try {
    P = new Function("document", "window", "TL", "KPI", "WARN", "CONFIG", "monthLabel", "map", "teamText", "TENANT", "fmtN", "fmtDist", "DU", "ROUTEINFO",
      "routePropsById", "FORECAST_WORKING_DAYS", "forecastWindow", "ensureTimelineMatrix", "openTimeline", "setTimelineMonth", "stopTimeline", "tlStartMonth",
      "applyFilters", "selectRoute", "clearSelection", "kpiFetchMonth", "sidebarIsOpen", "toggleSidebar", "closeSidebar", "isPhoneShell", "PHONE_SHELL_MQ",
      "location", "history", "navigator", "requestAnimationFrame", "MutationObserver", "setTimeout", "clearTimeout", "BASEMAP",
      cut0(src, "const BASEMAP_LINK = {", "const INITIAL_BASEMAP") + "\n" + nb + "\nreturn { PRESETS, PRESET, applyPreset, renderPresets, presetMatches, presetLayers, VIEW, layersOn, currentView, encodeView, decodeView, writeView, applyViewFromUrl };")(
      document, window, TL, { cache: {} }, { counts: {}, live: [] }, { MONTH_COUNT: 60, START_YEAR: 2026, API_BASE: '' }, m => 'Oct 2026', map, v => v, { name: 'Wolds Link (fictional)' },
      n => String(n), km => String(km), () => 'km', {}, () => ({}), 21, () => [9, 12], () => Promise.resolve(null), () => {}, () => {}, () => {}, () => 9,
      () => {}, () => {}, () => {}, () => Promise.resolve(null), () => sheetOpen, () => { calls.sheet++; sheetOpen = !sheetOpen; }, () => {}, () => phone, '(max-width:767px)',
      location, history, {}, () => 0, undefined, () => 0, () => {}, BASEMAP_FAKE);
  } catch (e) { err = String(e && e.stack || e); }
  ok("presets (sandbox): the last block runs against a fake DOM with the page's boxes", !!P, err.slice(0, 400));
  if (P) {
    const on = () => order.concat([fc]).filter(b => b.checked).map(b => b.id.replace(/^layer-/, '').replace(/^toggle-/, '')).sort().join(',');
    const pressed = () => [...byId['preset-views'].innerHTML.matchAll(/data-preset="([^"]+)" aria-pressed="true"/g)].map(m => m[1]).join(',');
    const DEF = on();
    P.VIEW.ready = true;
    // NARROWED 24 Nov 2026 (the route lines mockup, Q5): Volume ships checked, but the page builds the heat map's radios at
    // DOMContentLoaded, after the defaults are read, so they are named by hand (LATE_DEFAULTS); this fake's radios stand for
    // that (unticked when read), and the defaults are the boxes as shipped PLUS road-load
    ok("presets (sandbox): the defaults are read from the boxes as shipped (no council box, no closures, no forecast), and Volume (NARROWED 24 Nov 2026)",
       P.VIEW.defaults.join(',') === DEF.split(',').concat(['road-load']).sort().join(',') && !/areas|restr|forecast/.test(DEF), P.VIEW.defaults.join(','));
    // no council areas loaded: the group is hidden, so the two council views are not offered
    byId['council-group'].hidden = true; P.renderPresets();
    ok("⭐ presets (sandbox): with no council areas the council views are not offered; the four others are",
       [...byId['preset-views'].innerHTML.matchAll(/data-preset="([^"]+)"/g)].map(m => m[1]).join(',') === 'busiest-roads,route-carbon,closures,everything'
       && byId['preset-views'].innerHTML.includes('>Closures and restrictions</button>'), byId['preset-views'].innerHTML.slice(0, 300));
    P.applyPreset('councils-carbon');
    ok("presets (sandbox): ...and a council view asked for anyway does nothing", !byId['layer-areas-district'].checked && on() === DEF);
    byId['council-group'].hidden = false;
    // 1. Busiest roads
    P.applyPreset('busiest-roads');
    ok("⭐ presets (sandbox) Busiest roads: Volume picked (Off and Carbon not), the forecast routes on, the page's layers as shipped, the timeline asked for",
       rl.checked && !co.checked && !heatOff.checked && fc.checked && on() === [DEF, 'forecast'].join(',').split(',').sort().join(',') && calls.timeline === 1, on());
    P.writeView();
    // NARROWED 24 Nov 2026 (Q5): Volume is the default now, so the link carries only the forecast routes (was forecast.road-load)
    ok("⭐ presets (sandbox) Busiest roads: the link carries it (layers=forecast; Volume is the default since 24 Nov 2026), and the button shows pressed",
       /layers=forecast(&|$)/.test(location.search) && rl.checked && pressed() === 'busiest-roads', location.search + ' / ' + pressed());
    // 2. Route carbon
    P.applyPreset('route-carbon');
    P.writeView();
    // NARROWED 24 Nov 2026 (Q5): Volume let go is now a change from the default, so the link says "-road-load" too
    ok("⭐ presets (sandbox) Route carbon: Carbon picked, Volume let go, link layers=carbon.forecast.-road-load, only it pressed",
       co.checked && !rl.checked && !heatOff.checked && /layers=carbon\.forecast\.-road-load(&|$)/.test(location.search) && pressed() === 'route-carbon', location.search + ' / ' + pressed());
    // 3. Councils: carbon (from a heat map)
    byId['layer-chainage'].checked = true;         // a box ticked by hand before: the council view remembers it
    P.applyPreset('councils-carbon');
    ok("⭐ presets (sandbox) Councils: carbon: the colouring is carbon, both council boxes ticked, every other layer off, the heat map Off",
       AREAS.mode === 'carbon' && byId['layer-areas-district'].checked && byId['layer-areas-county'].checked && others().every(b => !b.checked)
       && heatOff.checked && !co.checked && !rl.checked, on());
    P.writeView();
    ok("⭐ presets (sandbox) Councils: carbon: the link carries &council=carbon and the council boxes; only it pressed",
       /council=carbon/.test(location.search) && /areas-county\.areas-district/.test(location.search) && pressed() === 'councils-carbon', location.search + ' / ' + pressed());
    // 4. Councils: movements (council to council: only the colouring changes)
    const evBefore = evs.length;
    P.applyPreset('councils-movements'); P.writeView();
    ok("presets (sandbox) Councils: movements from Councils: carbon: only the colouring changes (no box flipped), the link drops council=carbon",
       AREAS.mode === 'movements' && evs.length === evBefore && !/council=/.test(location.search) && pressed() === 'councils-movements', location.search);
    // REVERSED-in-build 13 Oct (browser check): a council view picked after a forecast view left the forecast routes on
    fc.checked = true; P.applyPreset('busiest-roads'); P.applyPreset('councils-carbon');
    ok("⭐ presets (sandbox): a council view picked after a forecast view switches the forecast routes off too (the same picture whatever came before)",
       !fc.checked && AREAS.mode === 'carbon' && councilOn() && others().every(b => !b.checked));
    // 5. Closures, leaving the council view: the remembered boxes come back first, then the view's own set
    const leaves = calls.leave;
    P.applyPreset('closures');
    ok("⭐ presets (sandbox) Closures and restrictions: leaves the council view, the National Highways closures box and every zone kind on, the heat map Off, chainage (ticked by hand earlier) off again",
       calls.leave === leaves + 1 && !councilOn() && byId['restr-nh_closures'].checked && byId['layer-zones'].checked && byId['layer-zone-closure'].checked
       && heatOff.checked && !rl.checked && !co.checked && !byId['layer-chainage'].checked && fc.checked && COUNCIL.saved === null, on());
    P.writeView();
    ok("presets (sandbox) Closures: the link carries the closures box; only it pressed", /restr-nh_closures/.test(location.search) && pressed() === 'closures', location.search + ' / ' + pressed());
    const limBoxes = ['layer-limit-weight', 'layer-limit-height', 'layer-limit-width'];
    ok("⭐ presets (sandbox) Closures and restrictions: the three lorry-limit boxes are ticked too, and the link carries them",
       limBoxes.every(id => byId[id].checked) && /limit-height\.limit-weight\.limit-width/.test(location.search) && P.presetMatches(P.PRESETS.find(x => x.key === 'closures')),
       location.search);
    // 6. Everything
    P.applyPreset('everything'); P.writeView();
    ok("⭐ presets (sandbox) Everything: the page's layers as shipped with the forecast routes; closures off, heat map Off, no council",
       // NARROWED 24 Nov 2026 (the route lines mockup, Q5): Volume is the page's default heat map (LATE_DEFAULTS), so a view
       // with the heat map Off says so in the link ("-road-load"); before, Off was the default and wrote nothing
       on() === [DEF, 'forecast'].join(',').split(',').sort().join(',') && heatOff.checked && !councilOn() && location.search === '?layers=forecast.-road-load' && pressed() === 'everything', location.search + ' ' + on());
    ok("⭐ presets (sandbox) Everything: the lorry-limit boxes are left OFF, as the closures are", limBoxes.every(id => !byId[id].checked));
    // the limits not offered (none loaded, or the endpoint failed): Closures leaves the hidden boxes alone and still matches
    byId['limit-boxes'].hidden = true;
    P.applyPreset('closures');
    ok("presets (sandbox): with no lorry limits offered, Closures and restrictions does not tick the hidden boxes, and still shows pressed",
       limBoxes.every(id => !byId[id].checked) && byId['restr-nh_closures'].checked && pressed() === 'closures');
    byId['limit-boxes'].hidden = false; P.renderPresets();
    ok("presets (sandbox): ...and once the limits are offered, the same map no longer matches Closures (presetMatches reads presetLayers)", pressed() === '');
    P.applyPreset('everything');
    // the link: a shared view with two lorry-limit boxes opens with exactly those ticked, and encodes back the same
    location.search = '?layers=forecast.limit-weight.limit-width';
    P.applyViewFromUrl(); P.writeView();
    ok("⭐ limits link (sandbox): ?layers=limit-weight.limit-width ticks Weight and Width (not Height) and writes back the same link",
       byId['layer-limit-weight'].checked && byId['layer-limit-width'].checked && !byId['layer-limit-height'].checked
       && location.search === '?layers=forecast.limit-weight.limit-width', location.search);
    ok("limits link: encodeView / decodeView round-trip the limit boxes",
       JSON.stringify(P.decodeView('?' + P.encodeView({ month: null, layers: ['alignment', 'limit-height'], filters: {} }, ['alignment'])).layers) === '["limit-height"]');
    byId['layer-limit-weight'].checked = false; byId['layer-limit-width'].checked = false;
    // a box changed by hand: the map no longer matches any view, no button pressed
    byId['layer-gates'].checked = false; P.renderPresets();
    ok("presets (sandbox): a box changed by hand afterwards: no view shows pressed", pressed() === '');
    // the link read back: a shared Councils: carbon view opens coloured by carbon
    AREAS.mode = 'movements';
    location.search = '?layers=areas-county.areas-district&council=carbon';
    P.applyViewFromUrl();
    ok("⭐ presets link (sandbox): a shared Councils: carbon link opens with the districts coloured by carbon and the council boxes ticked",
       AREAS.mode === 'carbon' && byId['layer-areas-district'].checked && byId['layer-areas-county'].checked);
    ok("presets link: decode keeps only council=carbon (anything else is the default colouring)",
       P.decodeView('?council=carbon').council === 'carbon' && P.decodeView('?council=x').council === null && P.decodeView('').council === null
       && P.encodeView({ month: null, layers: [], filters: {}, council: 'movements' }, []) === '');
    // 27 Oct 2026 (8a): the ground travels in the link, by a short key; Light writes nothing, an unknown key is ignored
    {
      const base = { month: null, layers: [], filters: {} };
      const keys = { dark: 'dark-v11', streets: 'streets-v12', outdoors: 'outdoors-v12', aerial: 'satellite-streets-v12',
                     'aerial-plain': 'satellite-v9', 'nav-day': 'navigation-day-v1', 'nav-night': 'navigation-night-v1' };
      ok("⭐ 27 Oct (8a) link (sandbox): every basemap key round-trips encodeView -> decodeView, e.g. basemap=outdoors",
         P.encodeView(Object.assign({}, base, { basemap: 'outdoors' }), []) === 'basemap=outdoors'
         && Object.keys(keys).every(k => P.decodeView('?' + P.encodeView(Object.assign({}, base, { basemap: k }), [])).basemap === k));
      ok("⭐ 27 Oct (8a) link (sandbox): Light, the default, writes no basemap key; a link without one decodes to null",
         P.encodeView(Object.assign({}, base, { basemap: null }), []) === '' && P.encodeView(base, []) === '' && P.decodeView('').basemap === null
         && P.decodeView('?month=2026-10').basemap === null);
      ok("🔴 27 Oct (8a) link (sandbox): an unknown key (or a style URL) is ignored on the way in and never written on the way out",
         P.decodeView('?basemap=nonsense').basemap === null && P.decodeView('?basemap=mapbox://styles/mapbox/standard').basemap === null
         && P.decodeView('?basemap=__proto__').basemap === null && P.decodeView('?basemap=constructor').basemap === null
         && P.encodeView(Object.assign({}, base, { basemap: 'nonsense' }), []) === '');
      ok("27 Oct (8a) link (sandbox): the basemap rides beside the other parts of a view",
         P.decodeView('?' + P.encodeView({ month: 10, layers: [], filters: {}, council: 'carbon', marks: 'dots', basemap: 'nav-night' }, [])).basemap === 'nav-night'
         && P.decodeView('?council=carbon&basemap=streets&marks=dots').council === 'carbon' && P.decodeView('?council=carbon&basemap=streets&marks=dots').marks === 'dots');
      // the current view names the held ground (pending first, as the basemap is a pick the address already carries)
      let cv = null, ecv = '';
      try { cv = [P.currentView().basemap]; BASEMAP_FAKE.pending = 'mapbox://styles/mapbox/outdoors-v12'; cv.push(P.currentView().basemap);
            BASEMAP_FAKE.pending = null; BASEMAP_FAKE.shown = 'mapbox://styles/mapbox/navigation-night-v1'; cv.push(P.currentView().basemap);
            BASEMAP_FAKE.shown = 'mapbox://styles/mapbox/light-v11'; } catch (e) { ecv = String(e && e.stack || e); }
      ok("⭐ 27 Oct (8a) link (sandbox): currentView reports the pending basemap first, else the shown one; Light reports none",
         !!cv && cv.join() === ',outdoors,nav-night', ecv.slice(0, 300) + (cv ? cv.join() : ''));
    }
    // a phone: the sheet goes down after a pick
    sheetOpen = true; P.applyPreset('everything');
    ok("presets (sandbox): on the desktop a pick leaves the panel open", sheetOpen === true && calls.sheet === 0);
    phone = true; P.applyPreset('busiest-roads'); phone = false;
    ok("⭐ presets (sandbox): on the phone shell a pick lowers the Layers sheet (the panel closes, the map shows)", sheetOpen === false && calls.sheet === 1);
  }
  Object.keys(fakeGlobals).forEach(k => { if (savedGlobals[k] === undefined) delete globalThis[k]; else globalThis[k] = savedGlobals[k]; });
}

// ---- 13 Oct 2026: D45 — the map's own demo strip (on /map/ opened by itself) takes Option A, as the app's bar ----
{
  const dn = (html.match(/\n\s*#demo-notice\{([^}]*)\}/) || ["", ""])[1];
  ok("⭐ D45: the map's demo strip is light grey #F1F5F9 with red #B91C1C text and a #DC2626 edge (was ink, amber, amber)",
     /background:#F1F5F9;color:#B91C1C;border:1px solid #DC2626;/.test(dn) && !/FBBF24|#1F2024/.test(dn), dn.slice(0, 160));
  ok("D45: the strip has the red DEMO tag (CSS only, so dn.textContent still sets the words; hidden from screen readers)",
     /#demo-notice::before\{content:"DEMO";content:"DEMO" \/ "";display:inline-block;[^}]*background:#B91C1C;color:#FFFFFF;/.test(html)
     && /dn\.textContent = TENANT\.demo_notice;/.test(code));
  ok("D45: from 1024 px up the strip keeps 26 px with a 3 px red rule inside it (border-box, so nothing under it moves)",
     // NARROWED 22 Oct 2026 (UI fix 6, card 7): the same rule, with 3 / 2 px vertical padding (was 4 / 3) and 84 px each
     // side (was 10) for the one-line 14 px words; still 26 px, the 3 px rule, border-box
     /body\.has-demo-notice #demo-notice\{ left:0; right:0; top:0; transform:none; border-radius:0; border-width:0 0 3px; text-align:center; padding:3px 84px 2px; font-size:14px; line-height:1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; height:26px; \}/.test(html)
     && /\*\{ box-sizing:border-box; \}/.test(html) && !/#demo-notice\{[^}]*border-width:0 0 1px/.test(html));
}

// ---- 22 Oct 2026 (UI fix 6, cards 7, 8, 9; finding #12): the map's demo strip, its Guide and the road-closures group ----
// The approved mockup notes\ui-fix-layout-mockup-1022 (cards 7-9). The desk strip took the base rule's 10.5 px (it set
// no size); now 14 px on one line in the same 26 px band, like the app's bar. The Guide is 14 px in the app bar's 21 px
// box. The road-closures source name was #8a9099 at ~10.8 px (3.22:1); now 13 px in --muted like the fold's captions.
{
  const desk = (html.match(/@media \(min-width:1024px\)\{\s*body\.has-demo-notice #demo-notice\{[\s\S]*?\n        \}/) || [""])[0];
  const deskRule = (desk.match(/body\.has-demo-notice #demo-notice\{([^}]*)\}/) || ["", ""])[1];
  const px = (rule, prop) => { const mm = rule.match(new RegExp("(?:^|[;\\s])" + prop + ":\\s*([0-9.]+)px")); return mm ? Number(mm[1]) : NaN; };
  ok("⭐ UI fix 6, card 7: from 1024 px up the strip is 14 px, line-height 1, ONE line ending in an ellipsis, still 26 px tall",
     desk.length > 0 && /font-size:14px; line-height:1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; height:26px;/.test(deskRule), deskRule);
  ok("card 7: no 10.5 px left on the desk strip (its own rule sets 14 px, overriding the base rule's 10.5 px font)",
     px(deskRule, "font-size") === 14 && !/10\.5px/.test(deskRule)
     // the base 10.5 px reaches no visible strip: the strip and body.has-demo-notice share ONE condition
     && /document\.body\.classList\.toggle\('has-demo-notice', !!TENANT\.demo_notice && !barOn\);[^\n]*\n\s+if \(TENANT\.demo_notice && !barOn\) \{/.test(html));
  ok("card 7: the strip's box adds up — 3 px + an 18 px line + 2 px + the 3 px rule = the 26 px every offset below assumes",
     /padding:3px 84px 2px;/.test(deskRule) && /border-width:0 0 3px;/.test(deskRule) && 3 + 18 + 2 + 3 === px(deskRule, "height")
     && /body\.has-demo-notice #kpi-hud\{ top:26px; \}/.test(desk) && /body\.has-demo-notice \.sidebar\{ top:26px; \}/.test(desk)
     && /body\.has-demo-notice #month-text\{ top:26px; \}/.test(html));
  ok("card 7: the DEMO tag sits on an 18 px line at a desk (the app bar's tag), set in the desk block, not on the base tag rule",
     desk.includes("body.has-demo-notice #demo-notice::before{ line-height:18px; }")
     && !/\n\s*#demo-notice::before\{content[^}]*line-height/.test(html));
  ok("card 7: 84 px on the right is room for the Guide (right 10 px + its 10 px padding each side + 'Guide' at 14 px), so a long notice ends before it",
     /padding:3px 84px 2px;/.test(deskRule) && /body\.has-demo-notice #guide-btn\{ left:auto !important; right:10px;/.test(desk));
  ok("card 7: the wall screen's notice is unchanged (22 px, wrapping, line-height 1.4 as the base font, the tag on its line)",
     html.includes("body.wall-mode.has-demo-notice #demo-notice{ font-size:22px; height:auto; padding:8px 22px; }")
     && desk.includes("body.wall-mode.has-demo-notice #demo-notice{ line-height:1.4; white-space:normal; overflow:visible; }")
     && desk.includes("body.wall-mode.has-demo-notice #demo-notice::before{ line-height:inherit; }")
     && /\n\s*#demo-notice\{[^}]*font:700 10\.5px\/1\.4 var\(--f-text\);/.test(html));   // NARROWED 24 Nov 2026 (own look, B2): the text face token, not a system face
  const phoneBlock = (html.match(/@media \(max-width:1023px\)\{([\s\S]*?)\n        \}\n        @media \(min-width:701px\)/) || ["", ""])[1];
  ok("card 7: the phone band is unchanged (14 px, line-height 1.35, wrapping)",
     phoneBlock.includes("body.has-demo-notice #demo-notice{ left:0; right:0; top:0; transform:none; border-radius:0; border-width:0 0 3px; white-space:normal; text-align:center; font-size:14px; line-height:1.35; letter-spacing:.03em; padding:5px 12px; }")
     && !/#demo-notice\{[^}]*nowrap/.test(phoneBlock));
  const guideDesk = (desk.match(/body\.has-demo-notice #guide-btn\{([^}]*)\}/) || ["", ""])[1];
  const guideBase = (html.match(/\n\s*#guide-btn\{(position:absolute;[^}]*)\}/) || ["", ""])[1];
  ok("⭐ UI fix 6, card 8: at a desk the Guide is 14 px in a 21 px box (line-height 21 px, 0 10 px padding), the app bar's Guide",
     guideDesk === " left:auto !important; right:10px; top:2px; height:21px; padding:0 10px; font-size:14px; line-height:21px; ", guideDesk);
  ok("card 8: the Guide stays inside the band: its top + height end at or above the red rule (26 px strip less its 3 px rule)",
     px(guideDesk, "top") + px(guideDesk, "height") <= px(deskRule, "height") - 3, `${px(guideDesk, "top")} + ${px(guideDesk, "height")}`);
  ok("card 8: the base Guide rule is 14 px in the same 21 px box, an inset ring instead of the border (colours unchanged)",
     /border:0;/.test(guideBase) && /height:21px;padding:0 10px;font:600 14px\/21px var\(--f-text\);/.test(guideBase)   // NARROWED 24 Nov 2026 (own look, B2): the text face token
     && /box-shadow:inset 0 0 0 1px var\(--line\),0 2px 8px rgba\(16,24,40,\.12\);/.test(guideBase)
     && /background:var\(--surface\);color:var\(--navy-deep\);/.test(guideBase) && /--surface:#FFFFFF;/.test(html) && /--navy-deep:#1F2024;/.test(html), guideBase);   /* NARROWED 10 Nov 2026 (wave 2, card 14): the white surface and dark text are tokens (--surface #FFFFFF, --navy-deep #1F2024 in :root, the same colours), so the staff app's Dark look can reach the embedded map */
  ok("card 8: no 11 / 11.5 px left on any Guide button rule",
     !/#guide-btn\{[^}]*font-size:11px/.test(html) && !/#guide-btn\{[^}]*11\.5px/.test(html));
  // 22 Oct 2026 (UI fix 6, card 8, review): the 21 px pill is under the 24 px floor on a phone, so a touch screen gets a 44 px
  // tap area through an invisible ::after (the app bar's Guide does the same, decision 9); the base rule keeps position:absolute for it
  ok("card 8: on a touch screen the Guide keeps a 44 px tap area — an invisible ::after inset 12 px top and bottom (21 + 24 = 45 px)",
     /@media \(pointer:coarse\)\{ #guide-btn::after\{content:"";position:absolute;inset:-12px -8px;\} \}/.test(html)
     && /position:absolute;/.test(guideBase));
  // card 9: the road-closures group in More layers
  const prov = (html.match(/<small id="restriction-provider"[^>]*>/) || [""])[0];
  ok("⭐ UI fix 6, card 9: the road-closures source name is 13 px in --muted, as the fold's captions (was #8a9099 at the small's ~10.8 px)",
     prov === '<small id="restriction-provider" style="font-weight:500;font-size:13px;text-transform:none;letter-spacing:0;color:var(--muted);">'
     && /\.layers-box > summary small\{ margin-left:6px; font-size:13px; font-weight:500; color:var\(--muted\); \}/.test(html), prov);
  ok("card 9: no #8a9099 on the provider", prov.length > 0 && !/8a9099/i.test(prov));
  // the ratio, computed (WCAG 2.x): --muted on the panel's white
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const lum = (h) => { const n = parseInt(h.replace("#", ""), 16); return 0.2126 * lin(n >> 16 & 255) + 0.7152 * lin(n >> 8 & 255) + 0.0722 * lin(n & 255); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const muted = (html.match(/--muted:(#[0-9A-Fa-f]{6});/) || ["", "#000000"])[1];
  // NARROWED 24 Nov 2026 (the own look, B2): --muted is the app's neutral caption grey #62656B, 5.84:1 (was #64748B, 4.76:1)
  ok("card 9: the name reads at 4.76:1 or better (--muted #62656B on the panel's white, 5.84:1; was 3.22:1)",
     muted.toUpperCase() === "#62656B" && /\.sidebar \{ position:absolute;[^}]*background:var\(--surface\);/.test(html) && /--surface:#FFFFFF;/.test(html)   /* NARROWED 10 Nov 2026 (wave 2, card 14): the white surface and dark text are tokens (--surface #FFFFFF, --navy-deep #1F2024 in :root, the same colours), so the staff app's Dark look can reach the embedded map */
     && ratio(muted, "#FFFFFF") >= 4.5 && Math.round(ratio(muted, "#FFFFFF") * 100) / 100 === 5.84 && ratio("#8A9099", "#FFFFFF") < 4.5,
     ratio(muted, "#FFFFFF").toFixed(2));
  ok("card 9: the group's heading is 14 px like its sibling groups in the fold (community, collisions, council, limits)",
     html.includes("#restrictions-group h3{ font-size:14px; }")
     && ["community", "collision", "council", "limits"].every(g => html.includes("#" + g + "-group h3, #" + g + "-group .control-item{ font-size:14px; }")));
}


// ---- 14 Oct 2026 (backlog item 2): the route map export from the public map — STAFF ONLY ------------------------------
// The button sits under Route filtering, HIDDEN until /api/public/whoami answers "staff" (the map password's visitor
// never sees it; the endpoint refuses them with 401 anyway: http_smoke). The request carries the Route filtering the way
// applyFilters applies it (the selects' values: origin, destination, team; discipline) and ONE month, plus the two options.
{
  const fnSrc = (name) => { let i = src.indexOf("    function " + name + "("); if (i < 0) i = src.indexOf("    async function " + name + "("); if (i < 0) return ""; const j = src.indexOf("\n    }\n", i); return src.slice(i, j + 6); };
  // NARROWED 14 Oct 2026, evening (the CLP plans): the button says "plan" — it exports just the map, as a PDF or a PNG
  // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): the button is in the share row at the foot of the panel (with Month as text,
  // Link and QR code and the detail table), still hidden in the markup
  ok("⭐ ROUTE MAP EXPORT: the button is in the panel's share row and HIDDEN in the markup (shown for staff only)",
     /<div class="control-group share-group" id="share-group">[\s\S]{0,1200}<button type="button" class="btn btn-ghost" id="rme-open" hidden onclick="openRouteExport\(\)">Export route map \(plan\)<\/button>/.test(html)
     && (html.match(/id="rme-open"/g) || []).length === 1
     && !html.includes("Export route map (PDF)"));
  const chk = fnSrc("checkRouteExportStaff");
  ok("⭐ ...it is shown only when /api/public/whoami says level 'staff' (the map password's 'map' keeps it hidden)",
     chk.includes("fetch('/api/public/whoami', { credentials: 'same-origin' })") && chk.includes("RME.staff = !!(j && j.level === 'staff');")
     && chk.includes("if (b) b.hidden = !RME.staff;") && /\n    checkRouteExportStaff\(\);\n/.test(src)
     && fnSrc("openRouteExport").includes("if (!RME.staff) return;"));
  const url = fnSrc("routeExportUrl"), filt = fnSrc("routeExportFilters"), rq = fnSrc("routeExportQuery");
  // NARROWED 14 Oct 2026, evening: the filters and the month are built once (routeExportQuery) for the export and the
  // card's list of places; the URL is the PDF's or the PNG's
  // NARROWED 8 Nov 2026 (v2.1 items 2.1-2 / 2.1-3): the month is sent only when one is picked (blank = "Approved
  // routes, no month"), and the Routes filter travels as the server's routes=
  ok("⭐ ...the request carries the map's Route filtering (the select values applyFilters reads) and at most ONE month",
     filt.includes("origin: val('filter-origin'), dest: val('filter-dest'), discipline: val('filter-discipline'), team: val('filter-ipt')")
     && rq.includes("const mv = document.getElementById('rme-month').value;") && rq.includes("if (mv) q.set('month', mv);")
     && url.includes("const q = routeExportQuery();")
     && url.includes("return '/api/routes/map-export.' + (kind === 'png' ? 'png' : 'pdf') + '?' + q.toString();"));
  // REVERSED 14 Oct 2026, evening (the user: "the only map export to be just the map"; the tables, the scheme's block
  // and the Carbon Tool rows were removed with their consent): no option asks for them any more
  ok("🔴 ...no map-only switch and no Carbon Tool rows: the export is only ever the map",
     !/rme-maponly|rme-carbon|map_only|carbon_tool/.test(html) && !html.includes("Add the National Highways Carbon Tool rows"));
  ok("⭐ CLP PLANS: the plan (regional / local / site), its scale and — for a local or site plan only — the place it is centred on",
     url.includes("q.set('plan', plan);") && url.includes("if (sc) q.set('scale', sc);")
     && url.includes("if (at && !at.hidden && at.value) q.set('at', at.value);")
     && fnSrc("syncRouteExport").includes("const centred = !!(spec && spec.centred);")
     && fnSrc("syncRouteExport").includes("if (at) at.hidden = !centred;")
     && html.includes('<option value="regional">Regional plan: the whole routes</option>')
     && html.includes('<option value="local">Local plan: around a site, 1:2,000 to 1:3,000</option>')
     && html.includes('<option value="site">Site plan: around a site, 1:500 to 1:1,000</option>'));
  ok("...the scales and the places come from the server for these filters (staff only), never typed into the page",
     fnSrc("loadRouteExportPlaces").includes("fetch('/api/routes/map-export/places?' + routeExportQuery().toString(), { credentials: 'same-origin' })")
     && fnSrc("syncRouteExport").includes("const opts = spec ? spec.scales : [];")
     && !/1:2,500<\/option>|value="2500"/.test(html)
     && html.includes('<select id="rme-month" onchange="loadRouteExportPlaces()"></select>'));
  ok("...a regional plan offers 'Fitted to the routes' first; a local or site plan with nowhere to centre cannot be downloaded",
     fnSrc("syncRouteExport").includes("'<option value=\"\">Fitted to the routes'")
     && fnSrc("syncRouteExport").includes("const noPlace = centred && !(RME.places || []).length;"));
  ok("...two downloads, the PDF and the PNG, and the note says what each is for (the scale bar once a picture is resized)",
     html.includes(`onclick="downloadRouteExport('pdf')">Download PDF</button>`) && html.includes(`onclick="downloadRouteExport('png')">Download PNG</button>`)
     && html.includes("PDF: to scale on A4 at 100 %. PNG: for Word; after resizing, use the scale bar."));   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): shorter
  const open = fnSrc("openRouteExport");
  // REVERSED 8 Nov 2026 (v2.1 item 2.1-2, John: yes to the mockup): with no month on screen the card no longer takes the
  // first month with volume (the demo's Jan 2026, 2 routes of 50); "Approved routes, no month" heads the list and is picked
  ok("...the month list is 'Approved routes, no month' then the months with volume (the chips); the month on screen is picked, else no month",
     open.includes("const months = chipMonths();") && open.includes("const want = (TL.on && TL.month) ? TL.month : null;")
     && !open.includes("(months[0] || null)")
     && open.includes("sel.innerHTML = '<option value=\"\"' + (want == null ? ' selected' : '') + '>' + RME_NO_MONTH + '</option>'")
     && src.includes("const RME_NO_MONTH = 'Approved routes, no month';"));
  // NARROWED 14 Oct 2026, evening: the two tick-boxes gave way to the plan, scale and centre selects
  ok("...the card: a dialog with a month, the plan, Download, and what it is (approved lines, not an approved CLP)",
     /<div id="rme-panel" role="dialog" aria-labelledby="rme-title" hidden>/.test(html)
     && html.includes('<label class="rme-field" for="rme-plan">Plan (the CLP template\'s three scales)</label>')
     && !html.includes("Map only, with the legend on the map")
     && html.includes("Approved lines only, for the routes the filters show. A planning document, not an approved CLP."));
  ok("...Escape shuts the export card first; every control there is 44 px or more and 14 px type",
     /if \(rp && !rp\.hidden\) \{ closeRouteExport\(\); return; \}\n        const sp = document\.getElementById\('share-panel'\);/.test(src)
     // NARROWED 14 Oct 2026, evening: no tick-boxes left; the selects are 44 px, the notes 14 px
     // NARROWED 14 Oct 2026, night: one tick box again (Leave out the community considerations), 44 px tall at 14 px type
     && /#rme-panel select\{ width:100%; min-height:44px; font:14px /.test(html)
     && /#rme-panel \.rme-check\{[^}]*min-height:44px; font-size:14px;/.test(html)
     && /#rme-panel \.rme-note\{[^}]*font-size:14px; \}/.test(html) && /#rme-panel \.rme-plan-what\{[^}]*font-size:14px; \}/.test(html));
  ok("...a refusal says so in words (401: only staff; a plan it cannot draw: the server's sentence), never a raw code alone",
     fnSrc("downloadRouteExport").includes("r.status === 401 ? 'only staff can export the route map: sign in to the app' : (d || 'try again')")   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): no status code
     && !fnSrc("downloadRouteExport").includes("'the export failed (' + r.status"));
  // NARROWED 14 Oct 2026, evening: there IS a PNG now, but the server's (the PDF page rasterised), never the browser map's
  ok("🔴 no screenshot of the browser map: the PDF and the PNG are both the server's (D29 stands)",
     // (the one toDataURL in the page is buildLocLegend's 34 px swatch, not the map)
     !/preserveDrawingBuffer:\s*true|getCanvas\(\)\.(toBlob|toDataURL)/.test(src));
}

// ---- 16 Oct 2026 (the user, v2 list V7): the sites as icons or plain dots ---------------------------------------
{
  const fnSrcV7 = (name) => { const i = src.indexOf("    function " + name + "("); if (i < 0) return ""; const j = src.indexOf("\n    }\n", i); return src.slice(i, j + 6); };
  ok("V7: one box 'Show sites as dots' under the location legend, OFF by default, calling toggleLocDots",
     html.includes('<label><input type="checkbox" id="loc-dots" onchange="toggleLocDots()"> Show sites as dots</label>')
     && html.indexOf('id="loc-dots"') > html.indexOf('id="loc-legend"') && !/id="loc-dots"[^>]*checked/.test(html));
  ok("⭐ V7: it is NOT a layer- box, so the preset views, presetMatches and the council view's remember / restore never touch it",
     !/id="layer-dots"|id="layer-loc-dots"/.test(html) && !/^layer-|^restr-/.test('loc-dots'));
  ok("V7: both dot states are added beside the icons, on style.load, behind hasImage",
     fnSrcV7("addLocationImages").includes("if (!m.hasImage(key + '-dot')) m.addImage(key + '-dot', locDot(spec.kind, spec.fill, false, spec.stock), { pixelRatio: 2 });")
     && fnSrcV7("addLocationImages").includes("if (!m.hasImage(key + '-dot-on')) m.addImage(key + '-dot-on', locDot(spec.kind, spec.fill, true, spec.stock), { pixelRatio: 2 });"));
  ok("V7: the switch is ONE setLayoutProperty on the one locations layer, and the legend's pictures follow (rows not rebuilt)",
     fnSrcV7("toggleLocDots").includes("map.setLayoutProperty('locations', 'icon-image', locIconImage());")
     && fnSrcV7("toggleLocDots").includes("refreshLocLegendSwatches();")
     && !fnSrcV7("refreshLocLegendSwatches").includes("buildLocLegend")
     && html.includes('data-loc-kind="${k}"'));
  ok("V7: the state is read from the box, never a module variable (style.load re-adds the layer)",
     /function locDotsOn\(\) \{\s*const cb = document\.getElementById\('loc-dots'\);\s*return !!\(cb && cb\.checked\);/.test(code));
  // the expression, run
  let E = null, err7 = '';
  try {
    const box = { checked: false };
    const doc = { getElementById: id => id === 'loc-dots' ? box : null };
    E = new Function("document", fnSrcV7("locDotsOn") + fnSrcV7("locIconImage") + "\nreturn { locIconImage, box: arguments[1] };")(doc, box);
    E.box = box;
  } catch (e) { err7 = String(e && e.stack || e); }
  ok("V7: the image expression runs", !!E, err7.slice(0, 300));
  if (E) {
    const icon = JSON.stringify(E.locIconImage());
    E.box.checked = true;
    const dot = JSON.stringify(E.locIconImage());
    ok("⭐ V7: icons: key / key-on; dots: key-dot / key-dot-on — the in-use ring kept in both",
       icon === JSON.stringify(['case', ['coalesce', ['get', 'is_end'], false], ['concat', ['get', 'loc_icon'], '-on'], ['concat', ['get', 'loc_icon'], '']])
       && dot === JSON.stringify(['case', ['coalesce', ['get', 'is_end'], false], ['concat', ['get', 'loc_icon'], '-dot-on'], ['concat', ['get', 'loc_icon'], '-dot']]), dot);
  }
  // the painter, run on a fake canvas: what it fills and whether the rim is dashed
  let D = null, errD = '';
  const calls = [];
  try {
    const g = new Proxy({}, { get: (t, k) => (k in t) ? t[k] : (...a) => { calls.push([k, a]); return k === 'getImageData' ? { data: [] } : undefined; },
                              set: (t, k, v) => { t[k] = v; calls.push(['set ' + k, [v]]); return true; } });
    const doc = { createElement: () => ({ getContext: () => g }) };
    D = new Function("document", "LOC_IMG_S", "LOC_FILL", "STOCK_OVER",
      "const LOC_DOT_R = 12, LOC_DOT_R_OTHER = 7;\n" + fnSrcV7("locDotFill") + fnSrcV7("locDot") + "\nreturn { locDot, locDotFill };")(
      doc, 72, { Stockpile: '#E7E1D1', Site: '#6D28D9' }, '#DC2626');
  } catch (e) { errD = String(e && e.stack || e); }
  ok("V7: the dot painter runs", !!D, errD.slice(0, 300));
  if (D) {
    ok("⭐ V7: a dot keeps the type's colour; a stockpile over capacity stays red (the dot claims no reading the icon would not)",
       D.locDotFill('Site', '#6D28D9', null) === '#6D28D9' && D.locDotFill('Quarry', '#ffd700', null) === '#ffd700'
       && D.locDotFill('Stockpile', '#E7E1D1', 'over') === '#DC2626' && D.locDotFill('Stockpile', '#E7E1D1', '40') === '#E7E1D1');
    calls.length = 0; D.locDot('Stockpile', '#E7E1D1', false, 'na');
    ok("V7: a stockpile with no recorded capacity keeps its dashed rim as a dot",
       calls.some(c => c[0] === 'setLineDash' && JSON.stringify(c[1][0]) === '[4,3]'));
    calls.length = 0; D.locDot('Site', '#6D28D9', true, null);
    const arcs = calls.filter(c => c[0] === 'arc').map(c => c[1][2]);
    ok("V7: the in-use dot draws the white ring and its rim OUTSIDE the dot (r+6, r+8.5), the dot itself unchanged",
       JSON.stringify(arcs) === '[18,20.5,12]' && calls.some(c => c[0] === 'set strokeStyle' && c[1][0] === '#ffffff'), JSON.stringify(arcs));
    calls.length = 0; D.locDot('Other', '#999', false, null);
    ok("V7: 'Other' stays the small dot", JSON.stringify(calls.filter(c => c[0] === 'arc').map(c => c[1][2])) === '[7]');
  }
  ok("⭐ V7: the link carries it as &marks=dots (icons are the default and write nothing); decode accepts only 'dots'",
     src.includes("if (v.marks === 'dots') q.set('marks', 'dots');")
     // NARROWED 27 Oct 2026 (8a): both objects go on to carry the basemap after marks, so each marks line now ends in a comma
     && src.includes("marks: q.get('marks') === 'dots' ? 'dots' : null,")
     && src.includes("marks: (typeof locDotsOn === 'function' && locDotsOn()) ? 'dots' : null,"));
  ok("V7: a link with marks=dots ticks the box BEFORE the layer boxes, through its change event (toggleLocDots and the link listener run)",
     /const dots = document\.getElementById\('loc-dots'\);\s*if \(dots && dots\.checked !== \(v\.marks === 'dots'\)\) \{ dots\.checked = v\.marks === 'dots'; dots\.dispatchEvent\(new Event\('change', \{ bubbles: true \}\)\); \}\s*if \(v\.labels[^\n]*\n\s*if \(v\.layers\) \{/.test(code));
  ok("V7: the legend's swatch draws a circle while dots are on, the type's shape otherwise",
     /if \(locDotsOn\(\)\) \{ g\.beginPath\(\); g\.arc\(S \/ 2, S \/ 2, kind === 'Other' \? 5 : 9, 0, Math\.PI \* 2\); \}\s*else locShapePath\(g, kind, S \/ 2, S \/ 2, kind === 'Other' \? 6 : 13\);/.test(code));
  ok("🔴 V7: no banned public word and no 'truck' in the new box", !/truck|real-time|live tracking|telematics/i.test('Show sites as dots'));
}

// ---- 16 Oct 2026 (the user, v2 list V3): the By council labels as cards -------------------------------------------
{
  const cutV3 = (a, b) => { const i = src.indexOf(a); return i < 0 ? "" : src.slice(i, src.indexOf(b, i)); };
  const v3 = cutV3("    const AREA_BADGE_EDGE = ", "    // a district row's figure breaks only");
  ok("V3: the block is there (badge edges, the bold fontstack, the parts, the field, the card, the layout)",
     /const AREA_BADGE_EDGE = \{ movements: '#2D4E95', carbon: '#B8470A' \};/.test(v3)
     && /const AREA_LABEL_BOLD = \['Open Sans Bold', 'Arial Unicode MS Bold'\];/.test(v3)
     && ["areaNum", "areaLabelParts", "areaLabelField", "areaBadgeImage", "addAreaBadges", "areaLabelLayout"].every(f => v3.includes("    function " + f + "(")));
  ok("V3: the edges are the darkest step of each ramp (blue movements, orange carbon)",
     /AREA_RAMP = \[[^\]]*'#2D4E95'\]/.test(src) && /AREA_RAMP_CARBON = \[[^\]]*'#B8470A', '#7C2D06'\]/.test(src));
  let P = null, errP = '';
  try { P = new Function(cutV3("    function areaNum(", "    // name, then") + "\nreturn { areaNum, areaLabelParts };")(); } catch (e) { errP = String(e); }
  ok("V3: the label parts run", !!P, errP.slice(0, 300));
  if (P) {
    const m = P.areaLabelParts({ name: 'Harborough', movements_per_day: 238.4, routes_count: 15 }, 'movements');
    ok("⭐ V3 movements: the NAME, the figure with 'a day' (bold, large), then the routes — the legend carries 'two-way movements a day'",
       // NARROWED 19 Oct 2026 (the user: map controls, council view and labels) ("labels too big"): the name in normal case and NO routes line (the card a
       // click opens carries the count)
       m.lb_name === 'Harborough' && m.lb_fig === '238 a day' && m.lb_sub === '' && m.lb_badge === 'area-badge-movements', JSON.stringify(m));
    const c = P.areaLabelParts({ name: 'Hinckley and Bosworth', co2_t: 1.44 }, 'carbon');
    ok("⭐ V3 carbon: the figure with its unit and nothing under it — no month name repeated on every district",
       c.lb_fig === '1.4 t CO₂e' && c.lb_sub === '' && c.lb_badge === 'area-badge-carbon' && !/2026|Oct/.test(JSON.stringify(c)), JSON.stringify(c));
    ok("V3: the legend still names what the figure counts (so the card can stay short)",
       // REVERSED 9 Nov 2026 (v2.1 2.1-11b: the organisation's count, 2 movements a visit by default; a cap stays in visits): each leg counts where it runs
       /CW\(\)\.label \+ ' on the roads inside'/.test(src) && /'t CO₂e' \+ \(when \? ' in ' \+ when : ' in the month'\)/.test(src));
    ok("V3: the numbers round as areaFigureText does (whole from 10, one decimal below)",
       P.areaNum(150.4) === '150' && P.areaNum(9.96) === '10' && P.areaNum(1234) === '1,234' && P.areaNum(0.44) === '0.4');
    ok("⭐ V3: a gap stays a gap, in words, with no figure: no month, no carbon figure, not clipped yet, no route, empties only",
       P.areaLabelParts({ name: 'A', nofig: true }, 'movements').lb_fig === '' && P.areaLabelParts({ name: 'A', nofig: true }, 'movements').lb_sub === ''
       && P.areaLabelParts({ name: 'A', co2_t: null }, 'carbon').lb_sub === 'no carbon figure'
       && P.areaLabelParts({ name: 'A', co2_t: 0, unclipped: 2 }, 'carbon').lb_sub === 'no figure yet'
       && P.areaLabelParts({ name: 'A', movements_per_day: 0, unclipped: 1 }, 'movements').lb_sub === 'no figure yet'
       && P.areaLabelParts({ name: 'A', movements_per_day: 0, return_only_routes: ['R1'] }, 'movements').lb_sub === 'empties only'
       // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): "no approved route" reads "none" on the two-line card (the click card says
       // it in full); a district with a figure has no second line; a month on its way reads "reading…"
       && P.areaLabelParts({ name: 'A', movements_per_day: 0 }, 'movements').lb_sub === 'none'
       && P.areaLabelParts({ name: 'A', co2_t: 0 }, 'carbon').lb_sub === 'none'
       && P.areaLabelParts({ name: 'A', movements_per_day: 0 }, 'movements').lb_fig === ''
       && P.areaLabelParts({ name: 'A', movements_per_day: 3, routes_count: 1 }, 'movements').lb_sub === ''
       && P.areaLabelParts({ name: 'A', nofig: true, loading: true }, 'movements').lb_sub === 'reading…'
       && P.areaLabelParts({ name: 'A', nofig: true, loading: true }, 'movements').lb_fig === '');
  }
  // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): the figure at AREA_FIG_SCALE (1.08: 14 px on the 13 px name; was 1.35)
  ok("V3: the field is ONE format expression — name, the figure in the bold fontstack at AREA_FIG_SCALE, what it counts; an empty part draws no line",
     /return \['format',/.test(v3) && v3.includes("{ 'font-scale': AREA_FIG_SCALE, 'text-font': ['literal', AREA_LABEL_BOLD] }")
     && v3.includes("const br = k => ['case', ['==', ['coalesce', ['get', k], ''], ''], '', '\\n'];")
     && v3.includes("['coalesce', ['get', 'lb_name'], ['get', 'label']], {},"));
  ok("⭐ V3: the busiest district's label wins a collision (symbol-sort-key: a larger figure is placed first)",
     v3.includes("'symbol-sort-key': ['-', 0, ['get', 'v']],"));
  ok("V3: BOTH label layers (district and county) take the one layout and paint",   // NARROWED 27 Oct 2026: both now go before labelBefore (above the basemap's names)
     src.includes("layout: areaLabelLayout(vis['area-county-label']), paint: AREA_LABEL_PAINT }, labelBefore);")
     && src.includes("layout: areaLabelLayout(dVis), paint: AREA_LABEL_PAINT }, labelBefore);")
     && !/'text-field': \['get', 'label'\], 'text-size': 14/.test(src));
  ok("V3: the two cards are re-added after a basemap switch, behind hasImage, beside the hatch",
     v3.includes("if (!m.hasImage(id)) m.addImage(id, areaBadgeImage(AREA_BADGE_EDGE[k]),")
     && src.includes("try { if (map.hasImage) addAreaBadges(map); } catch (e) {}"));
  ok("V3: the features carry the parts, and keep `label` (the plain text other readers use)",
     src.includes("if (typeof areaLabelParts === 'function') Object.assign(props, areaLabelParts(a, mode));")
     && src.includes("label: String(a.name || '').toUpperCase() + (a.nofig ? '' : '\\n' + areaFigureText(a, mode, when)) };"));
  ok("🔴 V3: no banned public word, no 'truck' and no team id in the new words",
     !/truck|real-time|live tracking|telematics|optimi[sz]e|predict|\bAI\b|IPT\d/i.test(v3));
}

// 16 Oct 2026: pressing the basemap ALREADY showing (☀️ on first load) blanked the map (90 -> 54 layers, no
// routes): GL 2.14.1 setStyle(sameUrl) diffs the style against itself, deletes our layers and fires no
// style.load. Both controls go through changeBasemap, which holds what is shown and skips a same pick.
{
  const src = html;
  const i0 = src.indexOf("const BASEMAP = {");
  const i1 = src.indexOf("function maaametOrthoStyle()");
  const bm = i0 >= 0 && i1 > i0 ? src.slice(i0, i1) : "";
  // NARROWED 27 Oct 2026 (8a): the map opens on INITIAL_BASEMAP (Light unless the share link names another), and the held basemap starts there
  ok("🔴 basemap: the held basemap starts on the map's own first style (INITIAL_BASEMAP, light-v11 by default) and becomes 'shown' only on a style.load",
     bm.includes("const BASEMAP = { shown: INITIAL_BASEMAP, pending: null, prev: INITIAL_BASEMAP,")   // NARROWED 28 Oct 2026 (8b): + prev
     && src.includes("style: INITIAL_BASEMAP, center:") && src.includes("|| 'mapbox://styles/mapbox/light-v11';")
     && bm.includes("map.on('style.load', () => {\n        if (BASEMAP.pending) { BASEMAP.shown = BASEMAP.pending; BASEMAP.pending = null; }"));   // NARROWED 28 Oct 2026 (8b): the handler is multi-line
  ok("🔴 basemap: a pick equal to the one showing (or on its way) returns before setStyle",
     /if \(styleUrl === \(BASEMAP\.pending \|\| BASEMAP\.shown\)\) return;[\s\S]*map\.setStyle\(/.test(bm));
  ok("basemap: the page's own styles are a full rebuild (diff: false: style.load always fires, the last pick wins); any other keeps GL's validate-first diff",
     bm.includes("if (BASEMAP.rebuild.has(styleUrl)) map.setStyle(style, { diff: false }); else map.setStyle(style);")
     && ["light-v11", "dark-v11", "satellite-streets-v12", "streets-v12"].every(k => bm.includes(`'mapbox://styles/mapbox/${k}'`))
     && bm.includes("'mapbox://styles/mapbox/standard', 'mapbox://styles/mapbox/standard-satellite']) };") && bm.includes("'maaamet-ortho',"));   // REVERSED 28 Oct 2026 (8d): the page loads GL JS v3, which draws Standard
  ok("basemap: Maa-amet is still a style object, chosen by its key",
     bm.includes("const style = styleUrl === 'maaamet-ortho' ? maaametOrthoStyle() : styleUrl;"));
  const ct = (src.match(/window\.changeTheme = function\(btn, styleUrl\) \{([^}]*)\};/) || [])[1] || "";
  ok("🔴 basemap: the widget's changeTheme calls changeBasemap and nothing else (no second setStyle path)",
     ct.trim() === "pickBasemap(styleUrl);");   // NARROWED 10 Nov 2026 (card 14): through pickBasemap, which marks the pick as by hand and calls changeBasemap
  ok("🔴 basemap: exactly three setStyle calls in the page, all in the basemap block (NARROWED 28 Oct 2026, 8b: two in changeBasemap, and loadLateBasemap's, which runs only after the OS / imagery style is good and still the pick)",
     (src.match(/\.setStyle\(/g) || []).length === 3 && (bm.match(/map\.setStyle\(/g) || []).length === 3
     && /if \(BASEMAP\.pending !== id\) return;\s*if \(!style\) \{ basemapFallback\(false\); return; \}\s*map\.setStyle\(style, \{ diff: false \}\);/.test(bm));
  ok("basemap: each widget button names its style (data-basemap), the select and widget are synced, also when the widget arrives",
     ["light-v11", "dark-v11", "satellite-streets-v12", "streets-v12"].every(k =>
       src.includes(`data-basemap="mapbox://styles/mapbox/${k}" onclick="changeTheme(this, 'mapbox://styles/mapbox/${k}')"`))
     && src.includes("syncBasemapControls(BASEMAP.pending || BASEMAP.shown);   // a pick made in the select")
     && bm.includes("b.classList.toggle('active', b.dataset.basemap === styleUrl)"));

  // run the real block against a fake map: record setStyle, fire style.load by hand
  const calls = [], handlers = [];
  const fakeMap = { on: (e, f) => { if (e === 'style.load') handlers.push(f); }, setStyle: (st, o) => calls.push([st, o]) };
  const opts = ["mapbox://styles/mapbox/light-v11", "mapbox://styles/mapbox/dark-v11",
                "mapbox://styles/mapbox/satellite-streets-v12", "maaamet-ortho"].map(v => ({ value: v, hidden: v === "maaamet-ortho" }));
  const sel = { options: opts, value: opts[0].value, selectedIndex: 0 };
  Object.defineProperty(sel, "value", { get() { return this.selectedIndex >= 0 ? opts[this.selectedIndex].value : ""; },
                                        set(v) { this.selectedIndex = opts.findIndex(o => o.value === v); } });
  const btns = ["light-v11", "dark-v11", "satellite-streets-v12", "streets-v12"].map(k => {
    const cls = new Set(k === "light-v11" ? ["active"] : []);
    return { dataset: { basemap: "mapbox://styles/mapbox/" + k }, classList: { toggle: (c, on) => on ? cls.add(c) : cls.delete(c), has: c => cls.has(c) } };
  });
  const fakeDoc = { getElementById: id => id === "basemap-select" ? sel : null, querySelectorAll: () => btns };
  let api = null;
  try {
    // NARROWED 27 Oct 2026 (8a): the block reads INITIAL_BASEMAP (Light here, as with no ?basemap= in the address)
    // NARROWED 28 Oct 2026 (8b): the block also holds loadLateBasemap (the OS map / the tenant's imagery), which reads the
    // late-basemap helpers beside BASEMAP_LINK, TENANT, fetch and toast: all given here, none used by the 16 Oct checks
    api = new Function("map", "document", "maaametOrthoStyle", "INITIAL_BASEMAP", "TENANT", "fetch", "toast", "applyLightPreset", "syncLightRow", "restyleHaulEraser", "window",
      cut0(src, "const BASEMAP_LINK = {", "const INITIAL_BASEMAP") + "\n" + bm + "\nreturn { changeBasemap, BASEMAP };")(
      fakeMap, fakeDoc, () => ({ version: 8, sources: {}, layers: [] }), "mapbox://styles/mapbox/light-v11", {}, () => Promise.reject(new Error("no network")), () => {}, () => {}, () => {}, () => {}, { addEventListener(){} });   /* NARROWED 10 Nov 2026 (card 14): the block listens for the app's look on window; a stand-in here */   // NARROWED 28 Oct 2026 (8d, GL JS v3)
  } catch (e) { ok("basemap sandbox: the block runs", false, String(e)); }
  if (api) {
    const L = "mapbox://styles/mapbox/light-v11", D = "mapbox://styles/mapbox/dark-v11", S = "mapbox://styles/mapbox/streets-v12";
    const lit = () => btns.filter(b => b.classList.has("active")).map(b => b.dataset.basemap);
    const load = () => handlers.forEach(f => f());
    api.changeBasemap(L);
    ok("⭐ sandbox: pressing Light while Light shows calls setStyle NOT AT ALL (the 90 -> 54 layer blank)", calls.length === 0);
    api.changeBasemap(D);
    ok("sandbox: Dark is one setStyle, a full rebuild (diff: false), and the widget and select follow",
       calls.length === 1 && calls[0][0] === D && calls[0][1] && calls[0][1].diff === false && sel.value === D && lit().join() === D);
    api.changeBasemap(D);
    ok("sandbox: Dark again while Dark is still loading: no second setStyle", calls.length === 1);
    load();
    ok("sandbox: style.load makes Dark the shown basemap", api.BASEMAP.shown === D && api.BASEMAP.pending === null);
    api.changeBasemap(D);
    ok("⭐ sandbox: Dark pressed while Dark shows: still no second setStyle", calls.length === 1);
    api.changeBasemap(S);
    ok("sandbox: Streets (widget only) leaves the select blank, so any pick there fires a change; only 🛣️ lit",
       calls.length === 2 && calls[1][1].diff === false && sel.selectedIndex === -1 && lit().join() === S);
    api.changeBasemap(D);
    ok("⭐ sandbox: back to the shown Dark before Streets loaded: a full rebuild (diff: false), so style.load re-adds the layers",
       calls.length === 3 && calls[2][0] === D && calls[2][1] && calls[2][1].diff === false && api.BASEMAP.pending === D);
    load();
    api.changeBasemap("mapbox://styles/mapbox/no-such-style-v1");    // a style the page does not list: no style.load ever comes (NARROWED 28 Oct 2026, 8d: Standard is a page style now)
    ok("sandbox: a style the page does not list keeps GL's default diff (validated first; a rejection keeps the basemap)",
       calls.length === 4 && calls[3][1] === undefined);
    api.changeBasemap(D);
    ok("⭐ sandbox: after a rejected style, picking the basemap still showing rebuilds it (diff: false) instead of diffing it blank",
       calls.length === 5 && calls[4][0] === D && calls[4][1] && calls[4][1].diff === false && api.BASEMAP.shown === D);
    api.changeBasemap("maaamet-ortho");
    ok("sandbox: Maa-amet is set as a style object, never as the string key, as a full rebuild",
       calls.length === 6 && typeof calls[5][0] === "object" && calls[5][0].version === 8 && calls[5][1].diff === false);
  }
}

// ===== 16 Oct 2026: the basemap menu offers only styles the loaded GL JS can draw =====
// "Standard (3D)" (mapbox://styles/mapbox/standard) needs GL JS v3. On 2.14.1, checked in Chromium with real
// Mapbox: setStyle logged 695 validation errors ("measure-light", "config", "batched-model", "vertical-range")
// and the map stayed on the basemap it had, while the menu said Standard. The option is removed.
{
  const glv = (html.match(/api\.mapbox\.com\/mapbox-gl-js\/v(\d+)\.(\d+)\.(\d+)\/mapbox-gl\.js/) || []).slice(1).map(Number);
  const sel = (html.match(/<select id="basemap-select"[^>]*>([\s\S]*?)<\/select>/) || [])[1] || "";
  const opts = [...sel.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map(m => ({ value: m[1], label: m[2] }));
  const widget = [...src.matchAll(/changeTheme\(this, '([^']+)'\)/g)].map(m => m[1]);   // src, not code: code's comment strip cuts 'mapbox://...' at the //
  const CLASSIC = /^mapbox:\/\/styles\/mapbox\/[a-z-]+-v\d+$/;   // light-v11, dark-v11, satellite-streets-v12, streets-v12 ...
  const guide = fs.readFileSync(path.join(ROOT, "frontend", "help", "index.html"), "utf8");
  ok("basemap 16 Oct: the page loads GL JS 3.x (REVERSED 28 Oct 2026, 8d: it was 2.x; v3 draws the Standard style)",
     glv.length === 3 && glv[0] === 3 && glv[1] >= 33);
  ok("🔴 basemap 16 Oct: Standard is BACK in the Basemap menu as 'Standard' (REVERSED 28 Oct 2026, 8d: GL JS v3 draws it; it was removed on 2.14)",
     opts.length >= 3 && opts.some(o => o.value === "mapbox://styles/mapbox/standard" && o.label === "Standard")
     && opts.some(o => o.value === "mapbox://styles/mapbox/standard-satellite" && o.label === "Standard satellite") && !opts.some(o => /Standard \(3D\)/.test(o.label)));
  ok("🔴 basemap 16 Oct: the page sets the Standard style only through changeBasemap / the menu (REVERSED 28 Oct 2026, 8d: it names mapbox/standard in the menu, the link keys, the rebuild set and STANDARD_STYLES, nowhere else)",
     (src.match(/mapbox:\/\/styles\/mapbox\/standard(?!-)/g) || []).length === 3 && (html.match(/<option value="mapbox:\/\/styles\/mapbox\/standard">/g) || []).length === 1 && /mapbox:\/\/styles\/mapbox\/light-v11/.test(src) && !/changeTheme\(this, 'mapbox:\/\/styles\/mapbox\/standard/.test(src));
  ok("basemap 16 Oct: every Basemap option is a classic Mapbox style (-vNN) or the Maa-amet raster style, which GL 2.14 validates",
     opts.length > 0 && opts.every(o => CLASSIC.test(o.value) || o.value === "maaamet-ortho" || o.value === "os-zoomstack" || o.value === "client-imagery" || /^mapbox:\/\/styles\/mapbox\/standard(-satellite)?$/.test(o.value)));   // NARROWED 28 Oct 2026 (8b): + the OS map and the tenant's imagery; (8d): + the two Standard styles v3 draws
  // NARROWED 27 Oct 2026 (8a): Streets, Outdoors, Satellite without names and the two Navigation styles joined the menu (pinned in full in the 27 Oct block)
  ok("basemap 16 Oct: the menu still offers Light (selected), Dark and Satellite, plus the hidden Maa-amet orthophoto",
     ["light-v11", "dark-v11", "satellite-streets-v12"].every(k => opts.some(o => o.value === "mapbox://styles/mapbox/" + k))
     && opts[0].value === "mapbox://styles/mapbox/light-v11" && opts[opts.length - 1].value === "maaamet-ortho"
     && /<option value="mapbox:\/\/styles\/mapbox\/light-v11" selected>Light<\/option>/.test(sel)
     && /<option value="maaamet-ortho" id="basemap-maaamet" hidden>/.test(sel));
  ok("basemap 16 Oct: the four quick buttons at the bottom left are classic styles too (Light, Dark, Satellite, Streets)",
     widget.length === 4 && widget.every(u => CLASSIC.test(u)));
  ok("basemap 16 Oct: the 3D look GL 2.14 can draw stays — the 3D buildings overlay (fill-extrusion on the composite source)",
     html.includes('<input type="checkbox" id="layer-buildings" onchange="toggleBuildings(this.checked)"> 3D buildings</label>')
     && code.includes("id: 'buildings-3d', type: 'fill-extrusion', source: 'composite',"));
  ok("basemap 16 Oct: the in-app guide lists the basemaps the menu offers, Standard among them (REVERSED 28 Oct 2026, 8d: it was 'without Standard (3D)')",
     // NARROWED 27 Oct 2026 (8a): the eight basemaps in the menu's order, Navigation shows no live traffic, a shared link keeps the ground; 28 Oct (8d): + Standard, Standard satellite, the Light row
     guide.includes("Light (default), Dark, Standard (3D buildings and landmarks when zoomed in), Standard satellite, Streets, Outdoors, Satellite, Satellite (no names), Navigation day and Navigation night (Satellite reads Aerial for a British organisation)")
     && guide.includes("On Standard a Light row sets the time of day (Day, Dawn, Dusk, Night).")
     && guide.includes("Navigation shows no live traffic.") && guide.includes("a shared link opens on the same one")
     && !guide.includes("Light (default), Dark and Satellite")   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): the basemap names no longer say Mapbox
     && !/Standard \(3D\)/.test(guide));
}

// ===== 16 Oct 2026 (the UI audit, finding #4): the public map's language and the names of its selects =====
// axe-core html-has-lang and select-name (WCAG 3.1.1 and 4.1.2, both Level A): the one public page was read in the
// synthesiser's default language, and a screen-reader or voice-control user met "All origins, combo box" four times
// with no word for which filter was which. The team select's name is the tenant's team word, set in
// applyTenantVocabulary like the rest of its vocabulary, behind a null check (a document without the panel).
{
  ok("🔴 names #4: the page declares its language, British English, on its one <html> tag",
     (html.match(/<html\b/g) || []).length === 1 && /^<!DOCTYPE html>\n<html lang="en-GB">\n<head>/.test(html));
  const tagOf = (id) => (html.match(new RegExp('<select id="' + id + '"[^>]*>')) || [""])[0];
  const nameOf = (id) => (tagOf(id).match(/aria-label="([^"]*)"/) || [])[1] || null;
  ok("🔴 names #4: the four filter selects are named Origin, Destination, Discipline and Team in the markup (before any script runs)",
     nameOf("filter-origin") === "Origin" && nameOf("filter-dest") === "Destination"
     && nameOf("filter-discipline") === "Discipline" && nameOf("filter-ipt") === "Team",
     JSON.stringify(["filter-origin", "filter-dest", "filter-discipline", "filter-ipt"].map(nameOf)));
  ok("🔴 names #4: the basemap select is named Basemap, its handler as it was",
     nameOf("basemap-select") === "Basemap" && tagOf("basemap-select").includes('onchange="pickBasemap(this.value)"'));   // NARROWED 10 Nov 2026 (card 14): a pick by hand is kept when the look changes
  ok("names #4: the filters' handlers are as they were (a name was added, nothing else changed)",
     ["filter-origin", "filter-dest", "filter-discipline", "filter-ipt"].every(id => tagOf(id).includes('onchange="applyFilters()"')));
  // every select in the static markup has a name: an aria-label, or a <label for> (the export card's four)
  const unnamed = [...html.matchAll(/<select id="([^"]+)"[^>]*>/g)]
    .filter(m => !/aria-label="[^"]+"/.test(m[0]) && !new RegExp('<label [^>]*for="' + m[1] + '"').test(html)).map(m => m[1]);
  ok("names #4: every <select> in the markup is named — an aria-label, or a <label for> (the export card's four)",
     unnamed.length === 0 && (html.match(/<select id="/g) || []).length >= 10, JSON.stringify(unnamed));
  // the team word at run time
  const atv = src.slice(src.indexOf("    function applyTenantVocabulary() {"), src.indexOf("    function barAbove(){"));
  ok("names #4: applyTenantVocabulary names the team select after TEAM, behind a null check, beside the 'All …s' option text",
     atv.length > 200 && atv.includes("if (ipt) ipt.textContent = 'All ' + TEAM.toLowerCase() + 's';\n")
     && atv.includes("const iptSel = document.getElementById('filter-ipt');\n        if (iptSel) iptSel.setAttribute('aria-label', TEAM);"));
  const runVocab = (withSelect, team) => {
    const attrs = {};
    const el = { textContent: "", hidden: false, setAttribute(k, v) { attrs[k] = String(v); }, closest() { return null; }, remove() {} };
    const cls = new Set();
    const document = { getElementById: (id) => (withSelect && id === "filter-ipt") ? el : null, querySelector: () => null, createElement: () => el,
                       body: { classList: { toggle(c, on) { if (on) cls.add(c); else cls.delete(c); }, contains: (c) => cls.has(c) }, appendChild() {} } };
    const f = new Function("document", "window", "TENANT", "TEAM", "EMBED", "barAbove", "setupGuide", atv + "\nreturn applyTenantVocabulary;");
    f(document, { evr_rail_data: null, OVERLAY_VERSION: null }, { country: "GB" }, team, true, () => true, () => {})();
    return attrs;
  };
  ok("⭐ names #4: run with the select on the page, its name is the tenant's team word (a tenant whose teams are crews reads Crew)",
     runVocab(true, "Crew")["aria-label"] === "Crew" && runVocab(true, "Team")["aria-label"] === "Team");
  let vocabThrew = null; try { runVocab(false, "Crew"); } catch (e) { vocabThrew = e; }
  ok("names #4: run on a document without the select (the guide sandbox above, a page whose panel is not built), nothing throws",
     vocabThrew === null, vocabThrew && String(vocabThrew));
}
// ===== 16 Oct 2026 (D115, S17): the public map's flow — each direction its own lane, spacing by movements a day =====
// The user: flow dashes only on the public map (no lorries, no simulation: D36 / D86); each direction side by side,
// left of its direction of travel; bigger, round-capped dashes with clear gaps; spacing by movements a day on FIXED
// bands with a legend; where routes share a road, ONE set of dashes showing the sum. Every pin below fails on main
// 4afc73c (the flow there was a 2 px white [0,4,3] dash on routes-source, both legs on top of each other).
{
  const fA = src.indexOf("    // ===== 16 Oct 2026 (D115, S17) — THE FLOW");
  const fB = src.indexOf("    // ===== end of the flow =====");
  const rlEnd = src.indexOf("    // ===== end of road load and carbon =====");
  ok("D115: the flow block is one contiguous slice, after the road-load block (its bands are that block's stops)",
     fA > 0 && fB > fA && rlEnd > 0 && fA > rlEnd);
  const fblk = fA > 0 && fB > fA ? src.slice(fA, fB) : "";
  const fcode = fblk.split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
  const addLight = (fcode.match(/map\.addLayer\(\{ id: 'forecast-flow-light'[\s\S]*?\}\s*\}\);/) || [""])[0];

  // ---- the layer: REVERSED 24 Nov 2026 (John: "Yes, as recommended" to the route lines mockup, Q6, card 3): the white
  // lanes are gone; the dots run on their own point source. Each pin below replaces the lane pin that stood here.
  ok("🔴 REVERSED 24 Nov 2026 (card 3): no lane layer — no forecast-flow line layer, no lanes' source, nothing drawn from routes-source for the flow (was: forecast-flow draws the LANES from flow-source)",
     !/id: 'forecast-flow',/.test(code) && !/'forecast-flow'/.test(code) && !fcode.includes("const FLOW_SOURCE") && !code.includes("'flow-source'")
     && !/id:\s?'forecast-flow',\s?type:\s?'line',\s?source:\s?'routes-source'/.test(code));
  ok("🔴 REVERSED 24 Nov 2026 (card 3): no line-offset for the flow (FLOW_OFFSET gone); the arrowheads sit FLOW_MARK_SIDE px left of their travel (was: one NEGATIVE line-offset; NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))",
     !/const FLOW_OFFSET\b/.test(code) && (code.match(/'line-offset': FLOW_OFFSET/g) || []).length === 0
     && /const FLOW_MARK_SIDE = Math\.round\(2\.7 \* FLOW_MARK_SCALE \* 100\) \/ 100;/.test(fcode) && /const dx = cx - ax, dy = cy - ay, nx = dy \/ len, ny = -dx \/ len;/.test(fcode));
  ok("⭐ REVERSED 24 Nov 2026 (card 3; NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting)): the arrowheads as added — one symbol layer on their own source, one picture turned to each mark's travel on the map, never in the way of a name, no filter, NO gradient anywhere (was: the lanes as added)",
     /id: 'forecast-flow-light', type: 'symbol', source: FLOW_LIGHT_SOURCE,/.test(addLight) && !/filter:/.test(addLight)
     && /'icon-image': FLOW_MARK_IMG, 'icon-rotate': \['get', 'rot'\],/.test(addLight)
     && /'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map',\s*'icon-allow-overlap': true, 'icon-ignore-placement': true/.test(addLight)
     && fcode.includes("const FLOW_MARK_LEN = Math.round(5.2 * FLOW_MARK_SCALE * 100) / 100;") && fcode.includes("const FLOW_MARK_W = FLOW_MARK_LEN;") && fcode.includes("const FLOW_MARK_SCALE = FORECAST_LINE_WIDTH / 5;") && fcode.includes("const FLOW_MARK_RING = '#00215B';") && fcode.includes("const FLOW_MARK_RING_W = 0.8;")
     && !/line-gradient/.test(fcode) && !/lineMetrics: true/.test(fcode));
ok("🔴 D115 / 23 Oct: no butt cap anywhere on the page; the frame's dots go through setFlowDots (REVERSED 28 Oct 2026 (task 0a); NARROWED 24 Nov 2026: setFlowPulse is gone with the lanes)",
     !/'line-cap': 'butt'/.test(fcode) && (code.match(/'line-cap': 'butt'/g) || []).length === 0
     && !/const cap = ix == null/.test(fcode) && /function setFlowMarks\(ts\)\{/.test(fcode) && !/setFlowPulse|setFlowDots/.test(code));   // NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting)
  // NARROWED 24 Nov 2026 (John, Q4 = Direction 2): one width with the heat map Off (5 / 7.6 px); Volume, Carbon and the
  // shared sections by band (3 to 10 px). NARROWED again 24 Nov 2026 (card 3): no lane width to set on them any more
  // NARROWED 25 Nov 2026 (John: "all lines should be the same thickess"; 24 Nov reversed, 25 Nov restored: one width): one width in every mode; with the lanes gone (card 3) there is no lane width to set at all
  ok("⭐ D115: the blue under the marks is the road, NOT offset; one width in every mode (4 / 6.6 px; 25 Nov, John: 'TRY 4 PX', then 'Keep 4 px'), and no lane width (flowWidthExpr gone) (NARROWED 24 Nov 2026, card 3; NARROWED 25 Nov 2026, one width)",
     code.includes("const FORECAST_LINE_WIDTH = 4;") && code.includes("const FORECAST_CASING_WIDTH = 6.6;")
     && !code.includes("CARBON_LINE_WIDTH") && !code.includes("ROAD_LOAD_LINE_WIDTH")
     && !code.includes("flowWidthExpr") && !/hideFirst/.test(code)
     && !/id:'forecast-(layer|casing)'[^\n]*line-offset/.test(code));
  ok("REVERSED 24 Nov 2026 (card 3; NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting)): the two directions' rows of arrowheads do not touch (2 x FLOW_MARK_SIDE > an arrowhead's width) (was: two lanes fit inside the blue)",
     2 * 2.7 > 5.2);
  ok("🔴 REVERSED 24 Nov 2026 (card 3): nothing places the flow any more — placeFlowLayer is gone, the dots layer is added last and the marks raised over it (was: the flow over the blue, under the labels)",
     !/placeFlowLayer/.test(code) && /drawFlow\(\);\s*raiseMarks\(\);\s*\}/.test(fcode)
     && !/if \(had && typeof placeFlowLayer === 'function'\) placeFlowLayer\(\);/.test(code));
ok("D115: the old flow (a 2 px white [0,4,3] on routes-source, on top of both legs) is gone; DASH_SEQ went with the rail (REVERSED 28 Oct 2026 (task 0a, John: the rail option off the panel, the railway no longer drawn))",
     !/'line-dasharray':\[0,4,3\]\}\}\)/.test(code) && !/DASH_SEQ/.test(code) && !/setFlowDash\(/.test(code));
  // ---- the bands ----
  // REVERSED 24 Nov 2026, 22:46 UTC (Q14, card 3b): the marks say the way, never the amount, so the flow has no bands
  ok("⭐ D115 (REVERSED 24 Nov 2026, Q14): no bands in the flow — FLOW_STOPS is gone, nothing is cut from the month's figures (was: the Volume heat map's own fixed stops)",
     !/FLOW_STOPS/.test(code) && !/Math\.max\([^)]*fl_mv/.test(fcode) && !/\.sort\(\(a, b\) => b/.test(fcode));   // NARROWED 23 Oct 2026: flowPulse takes a max over the gradient's stops, never over a figure
  // REVERSED 24 Nov 2026 (card 3): no width step; the band picks the dots' GAP
  ok("⭐ REVERSED 24 Nov 2026 (card 3; NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting)): ONE gap for every road, 90 px on screen, no band (was: the five lane widths; then one gap a band)",
     fcode.includes("const FLOW_MARK_GAP = 90;") && !/const FLOW_WIDTHS\b/.test(code) && !/FLOW_DOT_GAPS|function flowBand/.test(code)
     && /const gp = FLOW_MARK_GAP, gap = gp \/ W,/.test(fcode));
  // REVERSED 23 Oct 2026: no march step; NARROWED 24 Nov 2026 (card 3): one speed ON SCREEN, px a second, every band
  ok("⭐ D115 / 23 Oct: ONE speed for every lane, no FLOW_STEP (NARROWED 24 Nov 2026, card 3: FLOW_DOT_SPEED px a second on screen; the three lights a lane are gone)",
     !/const FLOW_STEP\b/.test(fcode) && /const FLOW_MARK_SPEED = 13;/.test(fcode) && !/FLOW_PULSE_SPEED|FLOW_PULSES|FLOW_PULSE_LEN|FLOW_STILL_OPACITY/.test(code)
     && /run = FLOW_MARK_SPEED \* ts \/ 1000;/.test(fcode));   // NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting)
  ok("⭐ D115: both feeds stamp the unrounded daily rate (f_day) beside the label's rounded f_avg, through the ONE divisor helper",
     /f\.properties\.f_day=perWorkingDayExact\(vol\);/.test(code)
     && /f\.properties\.f_day = \(m\.per_day != null\) \? m\.per_day : perWorkingDayExact\(m\.avg\);/.test(code)
     && /function perWorkingDay\(monthTotal\)\{\s*return Math\.round\(perWorkingDayExact\(monthTotal\)\);/.test(code)
     && (code.match(/monthTotal \/ wd/g) || []).length === 1 && /Number\(p\.f_day != null \? p\.f_day : p\.f_avg\)/.test(fcode));
  ok("D115 / 23 Oct: the rail still ticks on the old clock (65 ms) and the stop leaves the arrowheads standing (NARROWED 24 Nov 2026, card 3: no standing lanes; NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))",
     fcode.includes("const FLOW_TICK_MS = 65;") && /if\(map\.getLayer && \(ts-_dashT>FLOW_TICK_MS\)\)\{/.test(code)
     && /function stopFlowAnimation\(\)\{\s*if\(_flowRAF!=null\)\{ cancelAnimationFrame\(_flowRAF\); _flowRAF=null; \}\s*_flowLast=null; setFlowMarks\(_flowClock\);/.test(code)
     && /if\(!TL\.playing\)\{ _flowRAF=null; _flowLast=null; setFlowMarks\(_flowClock\);/.test(code));
  // ---- the legend's markup ----
  ok("D115: a flow legend under the heat map, hidden in the markup (shown while the lanes are on the map)",
     html.includes('<div class="mode-legend" id="flow-legend" hidden></div>')
     // NARROWED 19 Oct 2026 (the user: map controls, council view and labels): the detail table's button moved to the share row (static markup, earlier in
     // the file), so the legend's place is pinned against the forecast box's own end instead
     && html.indexOf('id="flow-legend"') > html.indexOf('id="carbon-legend"')
     && /<div class="mode-legend" id="flow-legend" hidden><\/div>\n\s*<\/div>`;/.test(html));
  {
    const strings = (fcode.match(/'[^'\n]*'/g) || []).join(" ");
    ok("D115: nothing a person reads in the flow block says truck, real-time, live tracking, telematics, AI, optimise, predict or secure",
       !/truck|real-time|live tracking|telematics|optimi[sz]e|predict|\bsecure\b/i.test(strings) && !/\bAI\b/.test(strings));
    ok("D115: no lorry or time on the public map's flow (D36): the block draws the arrowheads only — one symbol layer of one picture, no circle, no line, no clock (NARROWED 28 Oct 2026, 8d; NARROWED 24 Nov 2026: no lanes; NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))",
       (fcode.match(/type: 'symbol'/g) || []).length === 1 && /id: 'forecast-flow-light', type: 'symbol', source: FLOW_LIGHT_SOURCE/.test(fcode)
       && !/type: 'circle'/.test(fcode) && !/type: 'line'/.test(fcode) && !/Date\(|toLocaleTimeString|getHours/.test(fcode)
       && (fcode.match(/map\.addImage\(/g) || []).length === 1);
  }

  {
    const guide = fs.readFileSync(path.join(ROOT, "frontend", "help", "index.html"), "utf8");
    ok("D115: the in-app guide (§8.3) describes the arrowheads: the way lorries go, each on its own side, not vehicles, standing still when paused (NARROWED 24 Nov 2026, card 3; NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))",
       guide.includes("each direction on its own side, on the left as driven") && guide.includes("<strong>They show the way, not how many</strong>")
       && guide.includes("they drift the way the lorries go") && guide.includes("paused, or with reduced motion set on your device, they stand still")
       && !guide.includes("white dashes run along the blue routes from origin to destination") && !guide.includes("A wider lane means more movements a day")
       && !guide.includes("The closer the dots")
       && guide.includes("Every line is one width; the darker its blue, the more movements a day") && !guide.includes("own lane"));   // 25 Nov 2026: static's one-width sentence kept
  }

  // ---- the block, run against a fake map and DOM ----
  const mk = () => {
    const layers = {}, sources = {}, order = [], log = [];
    return { layers, sources, order, log, zoom: 8, view: [-1, 51, 4, 53],
      getLayer: id => layers[id], getSource: id => sources[id],
      getZoom() { return this.zoom; },
      getBounds() { const v = this.view; return { getWest: () => v[0], getSouth: () => v[1], getEast: () => v[2], getNorth: () => v[3] }; },
      addSource(id, spec) { sources[id] = { spec, _data: spec.data, setData(d) { this._data = d; log.push("setData:" + id); } }; },
      addLayer(spec) { layers[spec.id] = { spec, paint: Object.assign({}, spec.paint), layout: Object.assign({}, spec.layout) }; order.push(spec.id); log.push("add:" + spec.id); },
      removeLayer(id) { delete layers[id]; order.splice(order.indexOf(id), 1); },
      setPaintProperty(id, k, v) { layers[id].paint[k] = v; log.push("paint:" + id + ":" + k); },
      setLayoutProperty(id, k, v) { layers[id].layout[k] = v; log.push("layout:" + id + ":" + k + "=" + v); },
      getLayoutProperty: (id, k) => layers[id].layout[k],
      getStyle: () => ({ layers: order.map(id => ({ id })) }),
      moveLayer(id, before) { order.splice(order.indexOf(id), 1); if (before) order.splice(order.indexOf(before), 0, id); else order.push(id); log.push("move:" + id + ">" + (before || "top")); } };
  };
  const fmap = mk();
  const els = {};
  const el = id => els[id] || (els[id] = { id, checked: true, hidden: true, innerHTML: "" });
  const document = { getElementById: el };
  const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const monthLabel = i => names[(i - 1) % 12] + ' ' + (2026 + Math.floor((i - 1) / 12));
  const stepRanges = (s, unit) => ['under ' + s[0] + unit, s[0] + ' to ' + s[1] + unit, s[1] + ' to ' + s[2] + unit, s[2] + ' to ' + s[3] + unit, s[3] + unit + ' and over'];
  const rlEsc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const CONFIG = { FORECAST_UNIT: "vehicles", COLORS: { forecast: "#0B4EA2", forecastCasing: "#FFFFFF" } };
  const VS = [10, 25, 50, 100];
  // a road A-B-C-D along y = 52 (degrees). R1 laden A->D and back D->A empty on the same road; R2 laden from B (a vertex
  // 4e-6 degrees off, which the snap must join) through C, then away north; R3's EMPTY leg runs B->C the same way as the
  // laden lorries, then away south; R4 is not on the forecast this month.
  const leg = (rid, type, coords, f_avg, on) => ({ type: "Feature", geometry: { type: "LineString", coordinates: coords.map(c => [c[0], c[1] + 52]) },
                                                   properties: { route_id: rid, type, is_forecast: on !== false, f_avg } });
  const a1_data = { features: [
    leg("R1", "Inbound Highway", [[0, 0], [1, 0], [2, 0], [3, 0]], 12),
    leg("R1", "Outbound Highway", [[3, 0], [2, 0], [1, 0], [0, 0]], 12),
    leg("R2", "Inbound Highway", [[1.000004, 0], [2, 0], [2, 1]], 20),
    leg("R3", "Outbound Highway", [[1, 0], [2, 0], [2, -1]], 7),
    leg("R4", "Inbound Highway", [[0, 0], [1, 0]], 30, false),
    { type: "Feature", geometry: { type: "Point", coordinates: [0, 52] }, properties: { type: "Node" } } ] };
  let passing = { R1: true, R2: true, R3: true, R4: true };
  let focus = false, month = 10, heat = null;
  let api = null, err = "";
  try {
    api = new Function("map", "document", "a1_data", "modeRoutesPassing", "councilFocus", "mapModeMonth", "forecastWindow", "rlEsc", "monthLabel",
      "stepRanges", "VOLUME_STOPS", "ROUTE_VOLUME_STOPS", "CONFIG", "FORECAST_LINE_WIDTH", "FORECAST_CASING_WIDTH", "raiseMarks",
      "heatMode", "CARBON_RAMP", "LINE_BAND_WIDTHS", "LINE_BAND_PAD",
      // 28 Nov 2026 (build S1): the page's ground tests (outside this block) stubbed as a light ground
      "function netDark(){ return false; } function heatEdgeColour(){ return '#FFFFFF'; } function rlMonthBlue(){ return '#0051C4'; } function rlBands(){ return CARBON_RAMP; }\n" + fblk + "\nreturn { FLOW, FLOW_MARK_GAP, FLOW_MARK_SPEED, FLOW_MARK_SIDE, FLOW_CYCLE, flowLanes, flowFeatures, drawFlow, ensureFlowLayer, flowMarkPoints, laneMerc, mercX, mercY, mercLngLat, FLOW_LIGHT_SOURCE, setFlowMarks, renderFlowLegend, flowMarkSample };")(
      fmap, document, a1_data, () => passing, () => focus, () => month, () => [9, 12], rlEsc, monthLabel, stepRanges, VS, VS, CONFIG, 5, 7.6, () => {},
      () => heat, ['#72A7FF', '#006AFD', '#0051C4', '#00388E', '#00215B'], [3, 4.5, 6, 8, 10], 2.4);
  } catch (e) { err = e.message; }
  ok("⭐ D115 sandbox: the flow block runs against a fake map and DOM", !!api, err);
  if (api) {
    const F = api;
    fmap.addSource("routes-source", { type: "geojson", data: a1_data });
    ["forecast-casing", "forecast-layer", "forecast-labels", "forecast-cap-badge"].forEach(id => fmap.addLayer({ id, paint: {}, layout: {} }));
    F.ensureFlowLayer();
    // NARROWED 24 Nov 2026 (card 3): the lanes are no longer sent to a source; flowFeatures() is what places the dots
    const feats = () => F.flowFeatures();
    const near = (a, b) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
    // every directed segment of the lanes, with the lane's figure
    const segs = () => { const out = {}; feats().forEach(f => { const c = f.geometry.coordinates; for (let i = 1; i < c.length; i++) {
      const k = c[i - 1].map((v, j) => Math.round(v - (j ? 52 : 0))).join(",") + ">" + c[i].map((v, j) => Math.round(v - (j ? 52 : 0))).join(",");
      (out[k] = out[k] || []).push(f.properties.fl_mv); } }); return out; };
    let S = segs();
    ok("⭐ D115 sandbox: where three legs drive B->C the same way (R1 laden 12, R2 laden 20, R3 EMPTY 7) there is ONE lane, at their sum 39",
       JSON.stringify(S["1,0>2,0"]) === "[39]", JSON.stringify(S));
    ok("⭐ D115 sandbox: the other way, C->B, is its OWN lane (R1's empties alone, 12): two directions, two lanes, never one figure for both",
       JSON.stringify(S["2,0>1,0"]) === "[12]" && JSON.stringify(S["0,0>1,0"]) === "[12]" && JSON.stringify(S["1,0>0,0"]) === "[12]");
    ok("⭐ D115 sandbox: no directed segment is in two lanes — no two lanes' dots stacked in one direction anywhere",
       Object.values(S).every(v => v.length === 1), JSON.stringify(S));
    ok("D115 sandbox: each lane runs the way it is driven (R2 turns north at C, R3's empties south) with its own figure",
       JSON.stringify(S["2,0>2,1"]) === "[20]" && JSON.stringify(S["2,0>2,-1"]) === "[7]" && JSON.stringify(S["2,0>3,0"]) === "[12]" && JSON.stringify(S["3,0>2,0"]) === "[12]");
    ok("D115 sandbox: a vertex 4e-6 degrees off is the same vertex (the 1e-5 snap, road_sections' rule), so R2 joins the shared lane",
       !feats().some(f => f.geometry.coordinates.some(c => near(c, [1.000004, 52]))));
    ok("D115 sandbox: a route not on the forecast this month (R4) adds nothing; points and other types are not legs",
       F.FLOW.legs.length === 5 && JSON.stringify(S["0,0>1,0"]) === "[12]");
    ok("D115 sandbox: each lane says how many legs it sums (fl_legs)", feats().find(f => f.properties.fl_mv === 39).properties.fl_legs === 3);
    // the leg boxes and the filters
    el("layer-outbound").checked = false; F.drawFlow(); S = segs();
    ok("⭐ D115 sandbox: the empty-back box off: the empties' legs drop out of every lane (B->C is 32; C->B is not drawn)",
       JSON.stringify(S["1,0>2,0"]) === "[32]" && !S["2,0>1,0"] && !S["2,0>2,-1"], JSON.stringify(S));
    el("layer-outbound").checked = true; passing = { R1: true, R3: true }; F.drawFlow(); S = segs();
    ok("⭐ D115 sandbox: a sidebar filter that lets R2 out re-sums the shared lane over the routes let through (19)",
       JSON.stringify(S["1,0>2,0"]) === "[19]" && !S["2,0>2,1"], JSON.stringify(S));
    passing = { R1: true, R2: true, R3: true, R4: true };
    F.drawFlow(); const lit0 = F.FLOW.lit; F.drawFlow();
    // NARROWED 24 Nov 2026 (card 3): nothing is sent to a source on a figure change; the dots' lanes (FLOW.lit) are
    // worked out again only when a figure changed
    ok("D115 sandbox: the lanes the dots run along are worked out again only when a figure changed (the same list for the repeat) (NARROWED 24 Nov 2026)",
       F.FLOW.lit === lit0 && lit0.length > 0 && !fmap.log.some(x => x === "setData:flow-source"));
    a1_data.features[2].properties.f_avg = 26; F.drawFlow();
    ok("D115 sandbox: the next month's figures (f_avg re-stamped on the same legs) re-sum the same lanes without rebuilding them",
       JSON.stringify(segs()["1,0>2,0"]) === "[45]" && F.FLOW.lanes === F.flowLanes() && F.FLOW.lit !== lit0);
    a1_data.features[2].properties.f_avg = 20; F.drawFlow();
    a1_data.features[0].properties.f_day = 11.6; a1_data.features[2].properties.f_day = 19.7; a1_data.features[3].properties.f_day = 6.9; F.drawFlow();
    ok("⭐ D115 sandbox: a lane sums the UNROUNDED rates (f_day) where the feed stamped them, so it is the Volume figure, not a sum of roundings",
       JSON.stringify(segs()["1,0>2,0"]) === "[38.2]", JSON.stringify(segs()["1,0>2,0"]));
    [0, 2, 3].forEach(i => { delete a1_data.features[i].properties.f_day; }); F.drawFlow();
    // the layer and its order
    // REVERSED 24 Nov 2026 (card 3): no lane layer; the dots layer is added last, on top, as the 28 Oct light was
    ok("⭐ D115 sandbox: the dots are added on top of the forecast layers, and no lane layer is added at all (REVERSED 24 Nov 2026, card 3)",
       fmap.order.join(",") === "forecast-casing,forecast-layer,forecast-labels,forecast-cap-badge,forecast-flow-light" && !fmap.log.includes("add:forecast-flow"), fmap.order.join(","));
    ok("D115 sandbox: the road-load sections do not move the dots (no placing step since 24 Nov 2026, card 3)",
       !fmap.log.some(x => /^move:forecast-flow/.test(x)));
    ok("D115 sandbox: and no lane layer comes back after a re-add (REVERSED 24 Nov 2026, card 3)", (F.ensureFlowLayer(), !fmap.layers["forecast-flow"]));
    const fl = fmap.layers["forecast-flow-light"];
    // REVERSED 23 Oct 2026 (the user, the route line redesign), REVERSED again 24 Nov 2026 (card 3): the dots replace
    // the lanes. Each pin below replaces the lane pin that stood here.
    // NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting): the arrowheads replace the dots
    ok("⭐ D115 sandbox / 24 Nov: the arrowheads as added — one picture, turned by each mark's rot on the map, full opacity, no filter (NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))",
       fl.layout["icon-image"] === "flow-arrowhead" && JSON.stringify(fl.layout["icon-rotate"]) === '["get","rot"]' && fl.layout["icon-rotation-alignment"] === "map"
       && fl.paint["icon-opacity"] === 1 && !fl.spec.filter, JSON.stringify(fl.layout));
    ok("⭐ D115 sandbox / 24 Nov: ONE gap and ONE speed for every road (90 px, 13 px a second on screen): the marks say the way, not the amount (NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))",
       F.FLOW_MARK_GAP === 90 && F.FLOW_MARK_SPEED === 13 && F.FLOW_MARK_SIDE === 2.7);
    const plain = F.flowMarkPoints(null);
    ok("🔴 D115 sandbox / 23 Oct: with no drift time there are no marks (a council view asks for none) (NARROWED 24 Nov 2026, card 3; NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))",
       plain.type === "FeatureCollection" && plain.features.length === 0);
    let lightOk = true, lightWhy = "";
    for (const t of [0, 100, 1000, 3333, 60000, 1e7]) {
      const g = F.flowMarkPoints(t), pts = g.features.map(f => f.geometry.coordinates);
      const fin = pts.every(c => Number.isFinite(c[0]) && Number.isFinite(c[1]));
      if (!fin || !g.features.length || !g.features.every(f => f.geometry.type === "Point")) { lightOk = false; lightWhy = "t=" + t + " " + g.features.length + " " + JSON.stringify(pts).slice(0, 120); break; }
    }
    ok("⭐ D115 sandbox / 24 Nov: the arrowheads at any drift time — points with finite coordinates on the lanes with movements (NARROWED 24 Nov 2026, card 3; NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))",
       lightOk, lightWhy);
    {
      // a one-degree lane due east at zoom 8 (W = 131,072 px a world): about 364 px on screen, one mark every 90 px
      const keep = F.FLOW.lit;
      F.FLOW.lit = [{ lane: { coords: [[0, 52], [1, 52]] } }];
      const gf = F.flowMarkPoints(0).features, g = gf.map(f => f.geometry.coordinates);
      F.FLOW.lit = keep;
      const lanePx = 512 * Math.pow(2, 8) / 360;
      ok("⭐ 24 Nov (sandbox): along a lane one arrowhead every gap — about its length ÷ 90 px on a 364 px lane, every one just NORTH of an east-bound lane (left of its travel) and pointing east (NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))",
         Math.abs(g.length - lanePx / 90) <= 1 && g.every(c => c[1] > 52 && c[1] < 52.01) && g.every((c, i) => i === 0 || c[0] > g[i - 1][0])
         && gf.every(f => f.properties.rot === 90), g.length + " " + JSON.stringify(g.slice(0, 2)));
    }
    ok("⭐ D115 sandbox / 23 Oct: SAME SPEED — one frame clock moves the dots on every lane at once, no per-band step (NARROWED 24 Nov 2026: px a second on screen)",
       /_flowT=ts; setFlowMarks\(_flowClock\);/.test(code) && F.FLOW_MARK_SPEED > 0);   // NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting)
    ok("D115 sandbox / 23 Oct: the rail's cycle is still a whole number of its seven steps",
       F.FLOW_CYCLE > 0 && F.FLOW_CYCLE % 7 === 0, String(F.FLOW_CYCLE));
    F.drawFlow();
    const dots = () => (fmap.sources[F.FLOW_LIGHT_SOURCE] && fmap.sources[F.FLOW_LIGHT_SOURCE]._data || { features: [] }).features.length;
    ok("⭐ D115 sandbox / 24 Nov: standing still (no Play), the arrowheads are on their source as soon as the lanes are drawn (NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting): they show whenever a month is on screen)",
       dots() > 0 && dots() === F.FLOW.marksShown && !fmap.layers["forecast-flow"], String(dots()));
    F.setFlowMarks(1000);
    ok("⭐ D115 sandbox / 24 Nov: drifting, they are set again at the drift time (NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))",
       dots() > 0 && dots() === F.FLOW.marksShown);
    F.setFlowMarks(null);
    ok("⭐ D115 sandbox / 24 Nov: asked for none (null), there are none", dots() === 0 && F.FLOW.marksShown === 0);
    // the legend
    const lg = el("flow-legend");
    F.renderFlowLegend();
    // REVERSED 24 Nov 2026, 22:46 UTC (Q14, card 3b): the title "Movements a day, each way", the month line and the five
    // band rows are gone; ONE row, an arrowhead each way and "Direction of travel", with its "i"
    ok("⭐ D115 sandbox / 23 Oct: the key is ONE row — an arrowhead sample, 'Direction of travel' and an 'i'; no title, no month, no band rows (REVERSED 24 Nov 2026, Q14)",
       lg.hidden === false && lg.innerHTML.includes("<span>Direction of travel</span>") && lg.innerHTML.includes('aria-controls="info-flow"')
       && !lg.innerHTML.includes("Movements a day") && !lg.innerHTML.includes("In Oct 2026")
       && !["under 10", "10 to 25", "25 to 50", "50 to 100", "100 and over"].some(t => lg.innerHTML.includes(t)), lg.innerHTML.slice(0, 300));
    ok("D115 sandbox / 24 Nov: ...its 'i' says the arrowheads show the way lorries travel, each on its own side, and are not vehicles (NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))",
       lg.innerHTML.includes("The arrowheads show the way lorries travel, each direction on its own side of the line. They are not vehicles.")
       && !lg.innerHTML.includes("dots") && !lg.innerHTML.includes("Each direction has its own lane") && lg.innerHTML.includes('aria-label="About the arrowheads"'));
    ok("D115 sandbox / 24 Nov: the sample is a line with an arrowhead each way, at the closure sample's scale, no dash, no white lane (NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))",
       (lg.innerHTML.match(/<svg class="fl-sw"/g) || []).length === 1 && (lg.innerHTML.match(/<polygon /g) || []).length === 2
       && !lg.innerHTML.includes("<circle") && !lg.innerHTML.includes("stroke-dasharray") && lg.innerHTML.includes('aria-hidden="true"'));
    ok("D115 sandbox: the legend names no team id and says lorries, never trucks", !/IPT\s*\d/i.test(lg.innerHTML) && !/truck/i.test(lg.innerHTML) && /lorries/.test(lg.innerHTML));   // NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8); NARROWED 24 Nov 2026 (Q14)
    focus = true; F.renderFlowLegend();
    ok("D115 sandbox: the council view (no flow drawn there) hides the legend", lg.hidden === true);
    F.setFlowMarks(1000);
    ok("24 Nov (sandbox): and makes no arrowheads while it is on", dots() === 0);
    focus = false; a1_data.features.forEach(f => { if (f.properties) f.properties.is_forecast = false; }); F.drawFlow();
    ok("D115 sandbox: a month with nothing approved has no lane with movements and shows no legend", feats().length === 0 && F.FLOW.lit.length === 0 && lg.hidden === true);
    // a re-add while playing marches on at once (the basemap switch)
    a1_data.features.forEach(f => { if (f.properties && f.properties.route_id !== "R4") f.properties.is_forecast = true; });
  }
}

// ---- 18 Oct 2026 — the UI audit's phone branch (claude/ui-fix-phone): decision 8, findings #26 and #30 ------------------
// Decision 8: the map's tour dots are retired on a phone (767 px and below) — placeGuideHints() draws none there and the
// phone block hides any left from a wider window; the strip's "Take the tour" carries the four tips; a desk keeps its dots,
// each named by the tip's own title. #26: each team row of the legend is the box's <label>, 24 px (48 on the phone, the
// sheet's row). #30: the conditions panel's × buttons and the route drawer's close tap at 28 px or more through a halo; the
// share and export cards' close buttons were 44 px already and stay so. The strip's own × taps at 44 px the same way.
{
  const phone = (html.match(/@media \(max-width:767px\)\{([\s\S]*?)\n        \}/) || ["", ""])[1];
  ok("🔴 decision 8: placeGuideHints() draws no dot on a phone — the anchor is looked up only off the phone shell, so a dot of a wider window is removed on the next pass",
     code.includes("const el = (on && !guideOnPhone()) ? guideAnchor(st) : null;") && !code.includes("const el = on ? guideAnchor(st) : null;"));
  ok("decision 8: the phone block hides .guide-dot (belt and braces for the second between a resize and the next pass); the desk CSS of the dot is untouched",
     /\.guide-dot\{ display:none; \}/.test(phone) && (html.match(/\.guide-dot\{ display:none; \}/g) || []).length === 1
     && /\.guide-dot\{position:fixed;z-index:9002;width:10px;height:10px;/.test(html));
  ok("decision 8: at a desk a dot is named by the tip's own title (guideTitle), never the raw step title",
     code.includes("dot.setAttribute('aria-label', 'Tip: ' + guideTitle(st));") && !code.includes("'Tip: ' + st.title"));
  // the guide block, run on a phone and at a desk: the same fake DOM as the 11 Oct sandbox, with isPhoneShell() handed in
  const a = src.indexOf("    function applyTenantVocabulary() {");
  const bEnd = "window.addEventListener('resize', () => { if (guideIndex >= 0) guideRender(); });";
  const b = src.indexOf(bEnd);
  const runShell = (phoneShell) => {
    const byId = {};
    const mk = (tag) => ({ tagName: String(tag || "div").toUpperCase(), id: "", style: {}, dataset: {}, attrs: {}, hidden: false, className: "",
      textContent: "", innerHTML: "", offsetWidth: 600, offsetHeight: 72, onclick: null,
      setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
      remove() { if (byId[this.id] === this) delete byId[this.id]; },
      getBoundingClientRect() { return { top: 0, left: 300, right: 1280, bottom: 72, width: 980, height: 72 }; },
      scrollIntoView() {}, closest() { return null; }, querySelector() { return mk("span"); } });
    // the desk anchors AND the phone anchors are all on the page, so without decision 8 a phone would get its four dots too
    for (const id of ["kpi-hud", "tl-play", "kpi-conditions", "kpi-moving", "m-peek", "m-play", "m-handle", "m-layers-btn"]) { const e = mk(); e.id = id; byId[id] = e; }
    const cls = new Set();
    const document = { body: { classList: { toggle(c, on) { if (on) cls.add(c); else cls.delete(c); }, contains: (c) => cls.has(c) },
                               appendChild(el) { byId[el.id] = el; return el; } },
                       getElementById: (id) => byId[id] || null, createElement: (t) => mk(t), querySelector: () => null };
    const store = {};
    const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
    const window = { innerWidth: phoneShell ? 390 : 1280, innerHeight: 800, addEventListener() {}, parent: { document: { querySelector: () => null }, postMessage() {} } };
    const f = new Function("document", "window", "localStorage", "location", "setInterval", "TENANT", "TEAM", "EMBED", "isPhoneShell",
      src.slice(a, b + bEnd.length) + "\nreturn { applyTenantVocabulary, setupGuide };");
    const api = f(document, window, localStorage, { origin: "https://app.wayscope.test", search: "" }, () => {}, { name: "Wolds Link", team_label: "Team", demo_notice: "Fictional scheme" }, "Team", false, () => phoneShell);
    api.applyTenantVocabulary();
    const dots = Object.keys(byId).filter(k => /^guide-dot-/.test(k));
    return { dots: dots.length, labels: dots.map(k => byId[k].attrs["aria-label"]), strip: !!byId["guide-strip"] };
  };
  let desk = null, ph = null, err = "";
  try { desk = runShell(false); ph = runShell(true); } catch (e) { err = e.message; }
  ok("⭐ decision 8 sandbox: the guide block runs with isPhoneShell() handed in, phone and desk", !!desk && !!ph, err);
  if (desk && ph) {
    ok("⭐ decision 8 sandbox: on a phone the strip is placed and NO dot is drawn, though every anchor is on the page", ph.strip === true && ph.dots === 0, JSON.stringify(ph));
    ok("⭐ decision 8 sandbox: at a desk the strip and the four dots are drawn as before, each named 'Tip: <the step's title>'",
       desk.strip === true && desk.dots === 4 && JSON.stringify(desk.labels) === JSON.stringify(["Tip: The bar along the top", "Tip: Press Play", "Tip: Conditions", "Tip: The side panel"]), JSON.stringify(desk));
  }
  // #26: the legend rows
  ok("🔴 #26: each team row of the legend is a <label> round its box (24 px by a stylesheet rule — not inline, so the phone block's 48 px wins — and a pointer cursor), so the whole row ticks it and a screen reader names the box by the team; no bare div row is left in renderIptLegend",
     code.includes('return `<label style="display:flex;align-items:center;gap:6px;font-size:12.5px;line-height:1.7;cursor:pointer;${r.muted ? \'opacity:.7;\' : \'\'}" title="${r.labels.join(\' · \').replace(/"/g, \'&quot;\')}">`')
     && /#ipt-legend label\{ min-height:24px; \}/.test(html) && !/<label style="[^"]*min-height/.test(code)
     && code.includes("+ `<span style=\"color:var(--muted);\">${label}</span></label>`;")   // NARROWED 2 Dec 2026 (L4 T18, card 5): the caption grey
     && !/return `<div style="display:flex;align-items:center;gap:6px;font-size:12\.5px/.test(code)
     && /type="checkbox" id="\$\{iptCheckboxId\(r\.ipt\)\}" checked/.test(code));
  ok("#26: on a phone the legend rows are the Layers sheet's 48 px rows with 20 px boxes, like every other row there",
     /#ipt-legend label\{ min-height:48px; \}/.test(phone) && /#ipt-legend input\[type=checkbox\]\{ width:20px; height:20px; \}/.test(phone));
  // #30: the close buttons
  ok("🔴 #30: the conditions panel's two × buttons (the head's, each row's dismiss) and the route drawer's close tap at 28 px or more through one ::after halo (inset -8 px), each positioned so the halo is its own",
     /\.tl-head \.x::after, \.tl-warn \.x::after, \.drawer-close::after\{ content:""; position:absolute; inset:-8px; \}/.test(html)
     && /\.tl-head \.x\{ position:relative; border:none;/.test(html) && /\.tl-warn \.x\{ position:relative; border:none;/.test(html)
     && /\.drawer-close\{ position:relative; margin-left:auto;/.test(html));
  ok("#30: the share and export cards' close buttons were 44 px at every width already and stay so; on the phone the sheet's row × is 44 px as before",
     /\.mt-close, \.share-close\{ width:44px; height:44px;/.test(html) && /\.m-body \.tl-warn \.show, \.m-body \.tl-warn \.x\{ min-height:44px; min-width:44px;/.test(phone));
  // RE-PINNED 18 Oct 2026 (decision 18, the user): the halos are for a coarse pointer only, and "Take the tour" has one too
  ok("🔴 decision 18: on a coarse pointer the strip's × (23 × 20) taps at 44 × 44 and 'Take the tour' (93 × 24) at 44 tall through ::after halos, both buttons positioned; the × reaches 9 px into the strip's 10 px gap, so the two halos never overlap; a mouse keeps the drawn boxes (no halo outside the media rule)",
     /\.guide-strip \.guide-x\{position:relative;font:inherit;/.test(html) && /\.guide-strip \.guide-strip-go\{position:relative;font:inherit;/.test(html)
     // the × draws 22.6 px wide in Inter, so 9 + 13 px round it up to 45: the audit listed 44 × 44 as under 44
     && /@media \(pointer:coarse\)\{\.guide-strip \.guide-strip-go::after\{content:"";position:absolute;inset:-10px 0\}\.guide-strip \.guide-x::after\{content:"";position:absolute;inset:-12px -13px -12px -9px\}\}/.test(html)
     && (html.match(/\.guide-x::after/g) || []).length === 1 && (html.match(/\.guide-strip-go::after/g) || []).length === 1
     && /\.guide-strip\{position:fixed;z-index:40;display:flex;align-items:center;gap:10px;/.test(html));
  ok("no visible word changed on the map for this branch: the strip still says 'Take the tour' and 'Hide the tips', the dots' tips still come from the steps",
     code.includes("onclick=\"guideStart()\">Take the tour</button>") && code.includes('aria-label="Hide the tips" title="Hide the tips and the dots"')
     && code.includes("tip.querySelector('b').textContent = guideTitle(st); tip.querySelector('span').textContent = guideBody(st);"));
}

// ---- 17 Oct 2026 (the user: UK drivers' hours): the route drawer's trips a lorry a day ------------------------------
// lorryDayTrips is the server's drivers_hours.lorry_day in the page (the drawer's rough estimate at the average speed).
// The table is test_drivers_hours.py's CASES, row for row: the two languages are held to one answer.
{
  const grabLD = code.match(/function lorryDayTrips\(shiftH, driveMin, otherMin\)\{[\s\S]*?\n    \}/);
  ok("⭐ the drawer has lorryDayTrips (the drivers' hours rule) and no longer divides the shift by the cycle",
     !!grabLD && !code.includes("P.shift_hours_per_day/cycleH") && code.includes("lorryDayTrips(P.shift_hours_per_day, (round/P.avg_haul_speed_kmh)*60, P.load_minutes+P.unload_minutes)"));
  if (grabLD) {
    const lorryDayTrips = new Function(grabLD[0] + "; return lorryDayTrips;")();
    const CASES = [[10, 60, 0, 9], [10, 69, 24, 5], [10, 45, 24, 8], [10, 84, 20, 5], [10, 174, 24, 2], [10, 600, 0, 0],
                   [5, 54, 0, 5], [5, 54.01, 0, 4], [13, 60, 30, 8], [8, 30, 30, 7], [13, 60, 0, 9], [11, 20, 50, 8],
                   [6, 30, 30, 6], [9.5, 30, 30, 9], [13, 60, 21, 9], [10, 15, 5, 27]];
    const got = CASES.map(([sh, d, o]) => lorryDayTrips(sh, d, o));
    ok("⭐ lorryDayTrips gives the server's answer on every one of test_drivers_hours.py's cases",
       CASES.every(([sh, d, o, n], i) => got[i] === n), JSON.stringify(got));
    ok("...a shift over 13 h is read as 13 (the daily rest), and nothing typed as 10",
       lorryDayTrips(15, 60, 30) === lorryDayTrips(13, 60, 30) && lorryDayTrips(0, 60, 0) === lorryDayTrips(10, 60, 0));
  }
  // NARROWED 17 Oct 2026 (the review): the card reads the server's figure on the routed cycle when the route carries it
  // (the rough estimate only without), and a 0 says why in words
  // NARROWED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A1 "This route"; John's "Yes, option A"), his call 4: the card is
  // "Round trips a lorry a day", a figure and a label; the shift and the 9 h are in the guides (user guide A.2). A 0 still
  // says why in words, the literal kept
  ok("the drawer's card is whole round trips a lorry a day; a 0 says why in words, the literal kept (the shift and the 9 h driving are in the guide)",
     code.includes("c(String(trips), trips > 0 ? 'Round trips a lorry a day' : 'one round trip does not fit a driver\\'s day')")
     && !code.includes("h shift less the break, max 9 h driving'") && !code.includes("h shift less breaks, at most 9 h driving, '")
     && /Shift hours per/.test(fs.readFileSync(path.join(ROOT, "frontend", "help", "index.html"), "utf8")));
  ok("⭐ the review: the drawer prefers the server's trips a day and cycle (feature properties), and 0 trips counts one lorry a trip",
     // NARROWED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A1 "This route"; John's "Yes, option A"): the same preference
     // (the server's trips a day and cycle from the feature properties); the cycle card reads "Round trip with loading"
     // ("(est.)" on the rough figure); the panel no longer works out "lorries for peak" of its own: a month's vehicles are
     // routeFigures', on the server's trips a lorry a day, and a line without them is counted, never divided by zero
     code.includes("const trips = fromServer ? info.trips_per_day")
     && code.includes("if(cur.trips_per_day==null && typeof f.properties.trips_per_day==='number')")
     && code.includes("const cyc = fromServer && typeof info.cycle_hr === 'number' ? info.cycle_hr : cycleH;")
     && code.includes("c(cyc.toFixed(2) + ' h', 'Round trip with loading' + (fromServer ? '' : ' (est.)'))")   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): plain words
     && code.includes("if (l.trips_per_vehicle_day > 0) vehicles += Math.ceil((vl / wd) / l.trips_per_vehicle_day); else unbaked++;")
     && !code.includes("Math.ceil(peakLoads/") && !code.includes("(tripsPerDay>0)?Math.ceil(peakLoads/"));
  if (grabLD) {
    const lorryDayTrips = new Function(grabLD[0] + "; return lorryDayTrips;")();
    // REVERSED 18 Oct 2026 (the user: the law allows the 45 as 15 + 30): was "the twin knows the second break past 12 h"
    // (13 h, 60 + 21 a cycle gave 8). No further break past 12 h of work: 9 × 81 = 729 + 45 = 774 ≤ 780
    ok("⭐ the twin adds nothing past 12 h of work (the 45 may be taken as 15 + 30): 13 h, 60 + 21 a cycle gives 9",
       lorryDayTrips(13, 60, 21) === 9 && lorryDayTrips(13, 60, 30) === 8 && !grabLD[0].includes("720"));
  }
  // NARROWED 17 Oct 2026 (the review): one break ("the required break") and the planning-figure caveat
  ok("the bar's note and the month table's note say the vehicles are worked out in a driver's day",
     code.includes("Vehicles = lorries needed in a driver's day (a planning figure)")   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): the two notes are short; the drivers' hours rule is in T1 / T10
     && code.includes("Vehicles: a planning figure, rounded up per line.")
     && !code.includes("the shift less the required breaks"));
}

// ---- 19 Oct 2026 (the user: "check the control panel is in a logical order, remove too much wording and put it into an
// info box, too many month tabs; the council heat map doesn't seem to work, its labels ~35 % smaller; the movement labels
// too wordy — a small icon label with a legend") ---------------------------------------------------------------------------
{
  const sb = (() => { const i = html.indexOf('<div class="sidebar" id="main-sidebar">'); return i > 0 ? html.slice(i, html.indexOf('<div class="m-done">', i)) : ""; })();
  const at = k => sb.indexOf(k);
  // ---- the order ----
  ok("⭐ 19 Oct order: Views, Filter routes, By council, What's moving, More layers, the share row — in that order, then Show map",
     sb.length > 0 && at('id="preset-group"') > 0 && at('id="preset-group"') < at('id="filter-group"') && at('id="filter-group"') < at('id="council-group"')
     && at('id="council-group"') < at('id="kpi-moving"') && at('id="kpi-moving"') < at('id="layers-box"') && at('id="layers-box"') < at('id="share-group"'));
  ok("⭐ 19 Oct order: Month and Heat map (the forecast box) are inserted ABOVE Views, so they are the panel's first group",
     /const top = document\.getElementById\('preset-group'\);\s*if \(top\) top\.insertAdjacentHTML\('beforebegin', pluginUI\);/.test(code)
     && !/\n\s*sidebar\.insertAdjacentHTML\('beforeend', pluginUI\);/.test(code)
     && html.indexOf('<h3 id="fc-month-label">Month</h3>') < html.indexOf('<div class="heat-label" id="heat-label">Heat map</div>'));
  const lb = (() => { const i = sb.indexOf('<details class="layers-box" id="layers-box">'); return i > 0 ? sb.slice(i, sb.indexOf("</details>\n\n    <!-- 19 Oct 2026 (the user): the share row", i)) : ""; })();
  ok("⭐ 19 Oct: 'More layers' folds the basemap, overlays, haul routes, community, collisions, road closures and lorry limits",
     lb.includes("<summary>More layers <small>basemap, closures, limits…</small></summary>")
     && ['<h3>Basemap</h3>', '<h3>Overlays</h3>', '<h3>Haul routes</h3>', 'id="community-group"', 'id="collision-group"', 'id="restrictions-group"', 'id="limits-group"']
        .every(k => lb.includes(k)) && !sb.includes("<summary>Layers and basemap</summary>"));
  ok("19 Oct: By council and What's moving are folds (closed by default); switching the council view on opens its fold",
     /<details class="layers-box" id="council-fold">/.test(sb) && /<details class="layers-box" id="moving-fold">\s*<summary><span id="kpi-moving-title">What's moving<\/span><\/summary>/.test(sb)
     && !/<details[^>]*id="(council|moving)-fold"[^>]*\sopen/.test(sb)
     && /function toggleAreaTier\(tier, on\) \{\s*(\/\/[^\n]*\n\s*)?if \(on\) \{ const fold = document\.getElementById\('council-fold'\); if \(fold && !fold\.open\) fold\.open = true; \}/.test(code));
  ok("19 Oct: the share row carries Month as text, Link and QR code, the detail table and (staff) the plan export; 'Report a concern' is in the share card",
     /<div class="control-group share-group" id="share-group">\s*<div class="share-row">\s*<button[^>]*id="btn-month-text"[^>]*>Month as text<\/button>\s*<button[^>]*id="btn-share"[^>]*>Link and QR code<\/button>\s*<button[^>]*id="btn-detail"[^>]*>All routes by month<\/button>/.test(sb)   // REVERSED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A2 "All routes"; John's "Yes, option A"), his call 10: the button names what it opens and is always shown
     // NARROWED 5 Nov 2026 (group 6): the share card's slot is now followed by the Report a concern form, then the export card
     && /<div class="concern-slot"><\/div>\s*<\/div>\s*\n\s*<!-- 5 Nov 2026 \(group 6, mockup notes\/report-concern-mockup-1105 cards 2-3\): the Report a concern form\./.test(html)
     // NARROWED 5 Nov 2026 (group 6, UI audit): the panel is a <div role="dialog"> like the share and export panels; an <aside> may not
     // carry role="dialog" (axe aria-allowed-role on every map stop)
     && html.indexOf('<div id="concern-panel" role="dialog" aria-labelledby="cn-title" hidden>') > 0
     && html.indexOf('<div id="concern-panel"') < html.indexOf('<div id="rme-panel"') && !/<aside id="concern-panel"/.test(html)
     && (html.match(/id="btn-detail"/g) || []).length === 1);
  // ---- the wording ----
  const pops = (sb + html.slice(html.indexOf('<div class="control-group fc-box" id="fc-box">'), html.indexOf("</div>`;", html.indexOf('id="fc-box"'))));
  ok("⭐ 19 Oct wording: each explanation sits behind an 'i' — Month, Heat map, Views, the council figures — word for word",
     pops.includes('<div class="info-pop" id="info-views" hidden>Each sets the layers, the heat map and the council colouring together. Link and QR code shares the view.</div>')
     // REVERSED 9 Nov 2026 (v2.1 2.1-11b: the organisation's count, 2 movements a visit by default; a cap stays in visits): the count's words, filled from TENANT.counting
     && pops.includes('<div class="info-pop" id="info-heat" hidden><p><b>Volume</b>: <span id="heat-count-words">lorry movements a day</span>.</p>')   // NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8)
     && pops.includes('<div class="info-pop" id="info-month" hidden><p>Approved forecasts only. A grey month has none.</p></div>')   // NARROWED 22 Oct 2026 (words sweep; the user: no back-end words on screens): shorter
     && /<div class="info-pop" id="info-council" hidden>\s*<div class="area-note" id="area-unitary-note"><\/div>\s*<div class="area-note" id="area-focus-note" hidden>/.test(sb)
     && ['info-month', 'info-heat', 'info-views', 'info-council'].every(id => (html.match(new RegExp('aria-controls="' + id + '"', "g")) || []).length === 1));
  ok("19 Oct wording: the old visible notes are gone from the panel (preset note, the Volume note, the mode sub-lines, 'Approved forecasts only.' as a status)",
     !html.includes('class="preset-note"') && !html.includes('id="road-load-note"') && !html.includes('class="mode-sub"')
     && html.includes('<div id="forecast-status"></div>') && !code.includes('status.innerHTML = "Approved forecasts only.";'));
  ok("19 Oct wording: a failed or partial council read stays IN SIGHT (#area-notes is outside the info box)",
     sb.indexOf('id="area-notes"') > 0 && sb.indexOf('id="area-notes"') < sb.indexOf('id="info-council"'));
  // NARROWED 10 Nov 2026 (wave 3 map card, axe target-size): the button is 24 px drawing the same 18 px circle (a 3 px
  // transparent border), the hit area still 44 px (::after inset -10 px)
  ok("19 Oct: the 'i' is a named button (aria-expanded, aria-controls), 24 px (an 18 px circle) with a 44 px hit area (::after inset -10 px)",
     /\.info-i\{ position:relative; flex:none; display:inline-grid; place-items:center; width:24px; height:24px; padding:0; border-radius:50%;\s*border:3px solid transparent;/.test(html)
     && html.includes(".info-i::after{ content:\"\"; position:absolute; inset:-10px; }")
     // named by aria-label (the UI audit, 19 Oct: a hidden .sr-only span counted as 1 px clipped text on every map stop)
     && (html.match(/class="info-i" aria-expanded="false" aria-controls="info-[a-z-]+" onclick="toggleInfo\(this\)" title="([^"]+)" aria-label="\1"><span aria-hidden="true">i<\/span><\/button>/g) || []).length === 16   // NARROWED 9 Nov 2026 (v2.1 task 2.1-1): + the traffic limits. NARROWED 31 Oct 2026 (task 4c PR 3): + the pinned pictures. NARROWED 31 Oct 2026 (task 4c PR 4): + the public site layouts. NARROWED 31 Oct 2026 (task 4c PR 1): + site layouts. NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8): + Labels, zones, community, collisions, abnormal (staff and public), closures, limits
     && !/class="info-i"[^>]*>[^]*?<span class="sr-only">About/.test(html.slice(0, html.indexOf('id="month-text"'))));
  ok("19 Oct (UI audit): on a phone the folds' summary rows are 44 px tall (By council, What's moving, More layers)",
     /@media \(max-width:767px\)[\s\S]*?\.layers-box > summary\{ min-height:44px; display:flex; align-items:center; flex-wrap:wrap; padding:2px 0; \}/.test(html));
  // the "i" in a sandbox: one open at a time, the button says so, Esc closes and gives focus back
  {
    const tSrc = (() => { const i = code.indexOf("    function infoPopOf(btn)"); return i > 0 ? code.slice(i, code.indexOf("    document.addEventListener('keydown', e => {", i)) : ""; })();
    let api = null;
    const mk = id => ({ id, hidden: true, attrs: {}, setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; }, contains: () => false });
    const pops2 = { a: mk("a"), b: mk("b") };
    const btnA = mk("ba"), btnB = mk("bb");
    btnA.attrs = { "aria-controls": "a", "aria-expanded": "false" }; btnB.attrs = { "aria-controls": "b", "aria-expanded": "false" };
    const document = { getElementById: id => pops2[id] || null,
                       querySelectorAll: () => [btnA, btnB].filter(b => b.attrs["aria-expanded"] === "true") };
    try { api = new Function("document", tSrc + "\nreturn { toggleInfo, closeInfos };")(document); } catch (e) { api = null; }
    ok("19 Oct: the info-box functions run", !!api && tSrc.length > 0);
    if (api) {
      api.toggleInfo(btnA);
      const oneOpen = pops2.a.hidden === false && btnA.attrs["aria-expanded"] === "true";
      api.toggleInfo(btnB);
      const swapped = pops2.a.hidden === true && btnA.attrs["aria-expanded"] === "false" && pops2.b.hidden === false && btnB.attrs["aria-expanded"] === "true";
      api.toggleInfo(btnB);
      const closed = pops2.b.hidden === true && btnB.attrs["aria-expanded"] === "false";
      ok("⭐ 19 Oct: an 'i' opens its box; opening another closes the first; pressing it again closes it", oneOpen && swapped && closed);
    }
    ok("19 Oct: Esc closes an open box and returns focus to its button; a click outside closes it",
       /document\.addEventListener\('keydown', e => \{\s*if \(e\.key !== 'Escape'\) return;\s*const b = document\.querySelector\('\.info-i\[aria-expanded="true"\]'\);\s*if \(!b\) return;\s*e\.stopPropagation\(\);\s*closeInfos\(\); try \{ b\.focus\(\); \} catch \(err\) \{\}\s*\}, true\);/.test(code)
       && /document\.addEventListener\('mousedown', e => \{[\s\S]{0,300}closeInfos\(\);\s*\}\);/.test(code));
  }
  // ---- Reset filters ----
  {
    const fr = /function syncFilterReset\(\) \{[\s\S]*?\n    \}/.exec(code);
    const els = { 'filter-reset': { hidden: false }, 'filter-origin': { value: 'ALL' }, 'filter-dest': { value: 'ALL' }, 'filter-discipline': { value: 'ALL' }, 'filter-ipt': { value: 'ALL' } };
    let f = null;
    try { f = new Function("document", fr[0] + "\nreturn syncFilterReset;")({ getElementById: id => els[id] || null }); } catch (e) {}
    let r1 = null, r2 = null;
    if (f) { f(); r1 = els['filter-reset'].hidden; els['filter-ipt'].value = 'IPT3'; f(); r2 = els['filter-reset'].hidden; }
    ok("⭐ 19 Oct: 'Reset filters' is hidden with no filter set and shown once one is; applyFilters keeps it in step",
       r1 === true && r2 === false && /<button class="btn btn-ghost" id="filter-reset" hidden onclick="resetFilters\(\)">Reset filters<\/button>/.test(html)
       && /function applyFilters\(\) \{[\s\S]{0,400}syncFilterReset\(\);/.test(code));
  }
  ok("19 Oct (seen in Chrome): the pressed heat-map segment's rule outranks the segments' white (was white text on white)",
     // NARROWED 24 Nov 2026 (the own look, B2): the chosen segment is a tint with blue words, never a filled block
     html.includes(".heat-seg .fc-toggle.fc-mode:has(input:checked){ background:var(--navy-soft); color:var(--navy); font-weight:600; }")
     && !html.includes(".heat-seg label:has(input:checked)"));
  ok("19 Oct (seen in Chrome): the 2×2 filters and the share row are 13 px, so 'All destinations' is whole and the buttons sit two to a row",
     // NARROWED 27 Oct 2026 (group 2e): the select rule also carries grid-column:span 7 (see the 27 Oct check below)
     html.includes(".filter-grid select{ min-width:0; font-size:13px; padding:8px 6px; grid-column:span 7; }")
     && html.includes(".share-group .share-row .btn{ font-size:13px; padding:8px 10px; }"));
  ok("19 Oct: the four filters sit two by two (the names on the selects kept)",
     /<div class="filter-grid">\s*<select id="filter-origin"[^>]*aria-label="Origin">/.test(sb) && html.includes(".filter-grid{ display:grid; grid-template-columns:repeat(12,minmax(0,1fr)); column-gap:6px; }"));   // NARROWED 27 Oct 2026: was 1fr 1fr, now twelfths (below)
  ok("⭐ 27 Oct (group 2e, seen in Chrome): 'All destinations' and 'All disciplines' take seven twelfths of the panel (140 px), 'All origins' and 'All teams' five (98 px): every word whole, same text and 13 px",
     /\.filter-grid select\{[^}]*font-size:13px[^}]*grid-column:span 7;/.test(html)
     && /\.filter-grid #filter-origin, \.filter-grid #filter-ipt\{ grid-column:span 5; \}/.test(html)
     && !/\.filter-grid\{[^}]*grid-template-columns:1fr 1fr/.test(html)
     && html.includes('<option value="ALL">All destinations</option>') && html.includes('<option value="ALL">All disciplines</option>'));
  // ---- the month picker ----
  {
    const pSrc = (() => { const i = code.indexOf("    const MPICK = { year: null, forMonth: null };"); return i > 0 ? code.slice(i, code.indexOf("    function pickMonth(m)", i)) : ""; })();
    const box = { dataset: {}, innerHTML: "", btns: [], querySelectorAll() { return this.btns; } };
    let P = null;
    const env = { CONFIG: { START_YEAR: 2026, MONTH_COUNT: 60 }, TL: { on: true, month: 22, matrix: {} }, CHIPS: { failed: false } };
    const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const monthLabel = i => names[(i - 1) % 12] + ' ' + (2026 + Math.floor((i - 1) / 12));
    try {
      P = new Function("CONFIG", "TL", "CHIPS", "document", "chipMonths", "monthLabel", "escHtml", "tlStartMonth", "currentMonthIndex",
                       pSrc + "\nreturn { renderMonthPicker, pickYear, MPICK };")(
        env.CONFIG, env.TL, env.CHIPS, { getElementById: id => id === 'fc-months' ? box : null },
        () => [1, 2, 3, 10, 22, 23, 40], monthLabel, s => String(s), () => 10, () => 10);
    } catch (e) { P = null; }
    ok("19 Oct: the month picker runs in a sandbox", !!P && pSrc.length > 0);
    if (P) {
      P.renderMonthPicker();
      const h = box.innerHTML;
      const years = (h.match(/class="mp-year( none)?" data-year=/g) || []).length, months = (h.match(/data-month="\d+"/g) || []).length;
      ok("⭐ 19 Oct month picker: five year buttons (2026-2030) and twelve month buttons — 17 in all, not one chip per month",
         years === 5 && months === 12 && h.includes('aria-label="Year"'), h.slice(0, 200));
      ok("⭐ 19 Oct month picker: it shows the year of the month on screen (Oct 2027 = month 22), that year pressed, its months 13..24",
         /data-year="2027" aria-pressed="true"/.test(h) && h.includes('data-month="13"') && h.includes('data-month="24"') && !h.includes('data-month="12"')
         && h.includes('aria-label="Months of 2027"'));
      ok("19 Oct month picker: a month with nothing approved is grey and says so to a screen reader; it can still be picked",
         /class="month-chip mp-month none" data-month="13"[^>]*aria-label="Jan 2027, nothing approved" onclick="pickMonth\(13\)"/.test(h)
         && /class="month-chip mp-month" data-month="22"[^>]*aria-label="Oct 2027" onclick="pickMonth\(22\)">Oct<\/button>/.test(h));
      ok("19 Oct month picker: a year with nothing approved is grey (2028, 2030 here); a year with volume is not (2029 has month 40)",
         /class="mp-year none" data-year="2028"/.test(h) && /class="mp-year none" data-year="2030"/.test(h) && /class="mp-year" data-year="2026"/.test(h)
         && /class="mp-year" data-year="2029"/.test(h));
      P.pickYear(2026);
      const h2 = box.innerHTML;
      ok("19 Oct month picker: a year button shows that year's months without moving the month on screen",
         /data-year="2026" aria-pressed="true"/.test(h2) && h2.includes('data-month="1"') && env.TL.month === 22);
      env.TL.month = 40; P.renderMonthPicker();
      ok("19 Oct month picker: when the month moves (Play, a step), the picker follows it to its year again",
         /data-year="2029" aria-pressed="true"/.test(box.innerHTML));
    }
    ok("19 Oct month picker: 32 px buttons on a desk, 44 px on a phone (the phone rule); pressed = the accent",
       html.includes(".month-picker button{ height:32px;") && /@media \(max-width:767px\)[\s\S]*?\.month-picker button\{ min-height:44px; \}/.test(html)
       && html.includes('.month-picker button[aria-pressed="true"]{ background:var(--navy-soft); border-color:var(--navy); color:var(--navy);'));   // NARROWED 24 Nov 2026 (own look, B2): a tint, not a fill
  }
  // ---- the council read: every month at once, unpacked exactly ----
  {
    const uSrc = /function areaUnpack\(packed, m\) \{[\s\S]*?\n    \}/.exec(code);
    let U = null;
    try { U = new Function(uSrc[0] + "\nreturn areaUnpack;")(); } catch (e) {}
    const packed = { common: { working_days: 22, stops: { movements: [25, 50, 100] }, attribution: ["ONS"] },
                     area_fixed: { E1: { name: "Blaby", tier: "district", sites: ["S1"], sites_count: 1 } },
                     months: { "10": { month: 10, notes: ["n"], totals: { movements_per_day: 4.4 }, areas: [{ area_id: "E1", movements_per_day: 4.39, co2_t: 0.5 }] } } };
    const one = U && U(packed, 10);
    ok("⭐ 19 Oct council read: the map unpacks one month exactly — what all months share, the area's fixed fields, the month's own",
       !!one && one.working_days === 22 && one.month === 10 && one.notes[0] === "n" && one.attribution[0] === "ONS"
       && one.areas[0].name === "Blaby" && one.areas[0].sites_count === 1 && one.areas[0].movements_per_day === 4.39 && !("months" in one)
       && U(packed, 11) === null, JSON.stringify(one));
    ok("19 Oct council read: while the first month's figures are on their way the cards say 'reading…' (AREAS.loading, part of the drawn key)",
       code.includes("if (!AREAS.cache[m] && AREAS.month === null) { AREAS.loading = true; AREAS.data = areaJoin(AREAS.shapes, null, true); renderAreas(); }")
       && code.includes("const key = [AREAS.month, AREAS.mode, [...AREAS.off].sort().join(','), AREAS.loading ? 'loading' : ''].join('|');"));
    ok("19 Oct council read: a failed all-months read falls back to the month's own read, once (allFailed), and says so in the console",
       code.includes("if (AREAS.allFailed) return Promise.reject(new Error('council months unavailable'));")
       && code.includes(".catch(e => { AREAS.allFailed = true; console.warn('council areas: every month in one read failed; reading month by month', e); throw e; })"));
    ok("19 Oct: the council fold's summary counts the districts", code.includes("fs.textContent = nd ? nd + ' council' + (nd === 1 ? '' : 's') : '';"));
  }
  // ---- nothing public says a banned word in the new words ----
  {
    const words = [html.slice(html.indexOf('id="info-month"'), html.indexOf('id="info-month"') + 600), sb].join(" ").replace(/<[^>]+>/g, " ");
    ok("19 Oct: the new panel words say no truck, real-time, live tracking, telematics, AI, optimise, predict or secure",
       !/truck|real-time|live tracking|telematics|optimi[sz]e|predict|\bsecure\b/i.test(words) && !/\bAI\b/.test(words));
  }
}

// ---- 22 Oct 2026 (the words sweep; the user: "no info about api or backend stuff") ----------------------------------
// The public map's words a person reads — the panel, the route card, the legends, the popups, the status lines — say
// nothing about stored routes, cached geometry, baking, the server, costlines, the router, HERE's calls or factors.json.
// Read with the comments taken out (HTML comments, /* */ blocks, and // comments that start a line or follow a space,
// so a URL's "https://" stays). The lorry limits' credit ("OpenStreetMap contributors and HERE") is the one HERE left.
{
  const noComments = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[ \t])\/\/[^\n]*/gm, "$1");
  const MAP_BAN = [/stored road route/i, /no stored route/i, /no road route stored/i, /cached geometry/i, /Bake the network/,
                   /Read from the server/, /the costlines figure/, /the router is not/, /HERE offered/, /not in factors\.json/,
                   /Mapbox basemaps/, /Satellite \(Mapbox\)/, /Mapbox Satellite/, /Routed road geometry/, /road geometry\./,
                   /Provisional geometry/i, /Reference geometry/, /measured geometry/, /alignment file/, /will not bake/,
                   /until the clip runs/, /HERE will not accept/, /months with a stored route/, /Reading the shared sections/];
  const mapHits = MAP_BAN.filter(r => r.test(noComments)).map(String);
  ok("⭐ words sweep: the public map's words carry no stored route, cached geometry, bake, server, costlines, router, HERE call or factors.json",
     mapHits.length === 0, mapHits.join(" | "));
  const OLD = ["No routes have cached geometry yet. Bake the network on the", "Vehicles needed (2 lines with no stored road route)",
               "Read from the server: the costlines figure the bar above", "Advisory — the router is not given this data."];
  ok("...the rule is real: it catches the old sentences, and the new words are on the page",
     OLD.every(x => MAP_BAN.some(r => r.test(x)))
     && noComments.includes("not routed yet") && noComments.includes("No routes are worked out yet.")
     // NARROWED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A1 "This route"; John's "Yes, option A"): the sentence is
     // in the carbon "i" now, without "above" (the bar is not above an "i")
     && noComments.includes("For information only: routes do not avoid these.") && noComments.includes("The same figure as the bar."));
  const visibleHere = (noComments.match(/['"`>][^'"`<\n]*\bHERE\b[^'"`<\n]*/g) || []).filter(s => !/src\.has\('here'\)/.test(s));
  ok("...HERE is named only in the lorry limits' credit (OpenStreetMap contributors and HERE)",
     visibleHere.every(s => /OpenStreetMap contributors and HERE/.test(s) || s === "'HERE"), visibleHere.join(" | "));
  // no status code or raw error message joined into what a person reads
  const RAW = [/textContent = 'Could not load the route network: ' \+ e\.message/, /"\\u274c Failed: " \+ e\.message/,
               /Couldn\\'t load forecast \('\+e\.message/, /Couldn\\'t load forecast detail \('\+e\.message/,
               /rlEsc\(RL\.error\[m\]\)/, /rlEsc\(mtx\.co2Error\) \+ ' Every line/, /: 'error ' \+ r\.status/,
               /the export failed \(' \+ r\.status/, /'Not read: ' \+ \(e && e\.message/, /' ' \+ D\.error \+ '\.'/];
  const rawHits = RAW.filter(r => r.test(html)).map(String);
  ok("⭐ words sweep: no map message joins a status code or a raw error into the words it shows (10 places)", rawHits.length === 0, rawHits.join(" | "));
}

// 12 Oct 2026 (fix pass): wait for the sandboxes' promises, then print the summary as before
// ---- 22 Oct 2026: the abnormal loads group on the staff map (phase 2, D67) ------------------
{
  const grp = html.slice(html.indexOf('<div class="control-group" id="abnormal-group" hidden>'), html.indexOf('<div class="control-group" id="restrictions-group" hidden>'));
  ok("⭐ ABN: an 'Abnormal loads' control group after the collision history, HIDDEN in the markup, with the show tick, the dots and approved-only ticks folded, a legend and a when line",
     grp.length > 300 && grp.includes("<h3>Abnormal loads</h3>") && grp.includes('<input type="checkbox" id="layer-abnormal" onchange="toggleAbnormal(this.checked)">')
     && grp.includes('<div id="abnormal-filters" hidden>') && grp.includes('id="abn-dots" checked') && grp.includes('id="abn-approved"')
     && grp.includes('id="abnormal-legend"') && grp.includes('id="abnormal-when"'));
  ok("🔴 ABN: shown only when whoami says staff (abnormalStaff from checkRouteExportStaff, beside the community and collision groups); off by default; read only when ticked, from /api/abnormal/geojson",
     src.includes("communityStaff(RME.staff); collisionStaff(RME.staff); abnormalStaff(RME.staff); siteLayoutsStaff(RME.staff); })")   // NARROWED 31 Oct 2026 (task 4c PR 1): + the site layouts' group
     && src.includes("function abnormalStaff(staff) {") && src.includes("if (g) g.hidden = !ABN.staff;")
     && src.includes("const ABN = { staff: false, on: false, data: null, loading: false, dots: true, approved: false };")
     && src.includes("if (ABN.on && !ABN.data) loadAbnormal();") && src.includes("fetch('/api/abnormal/geojson', { credentials: 'same-origin' })")
     && (src.match(/fetch\('\/api\/abnormal\/geojson'/g) || []).length === 1);
  // REVERSED 23 Oct 2026 (the user: not purple): ink on a white edge, solid; the pinch points hollow rings in the kind's colour
  ok("⭐ ABN / 23 Oct: the line is RASPBERRY (NARROWED 23 Oct 2026 afternoon; ink that morning), solid, on a white edge (its own style: not the blue routes, the green / amber legs or the red breach), the pinch points hollow rings coloured by kind; " +
     "the layers come back after a basemap change like the collision layers",
     src.includes("const ABN_LINE = '#BE185D';") && src.includes("'line-width': ABN_WIDTH, 'line-opacity': 1 } }, labelAnchor());")   /* NARROWED 23 Oct 2026 (afternoon): raspberry, the user's pick from the mockup; ink that morning */ && src.includes("'circle-color': '#ffffff', 'circle-stroke-width': 1.8,")
     && src.includes("'circle-stroke-color': ['match', ['get', 'kind'], 'turn', ABN_DOT.turn, 'roundabout', ABN_DOT.roundabout, 'slip_road', ABN_DOT.slip_road,")
     && src.includes("const ABN_LAYERS = ['abnormal-casing', 'abnormal-lines', 'abnormal-points'];") && src.includes("map.addLayer({ id: 'abnormal-casing', type: 'line', source: 'abnormal-source', filter: abnormalLineFilter(),")
     && (src.match(/if \(typeof ABN !== 'undefined' && ABN\.data\) ensureAbnormalLayers\(\);/g) || []).length === 2);
  {
    const fnSrc = src.slice(src.indexOf("function abnWhen(from, to, band) {"), src.indexOf("function abnormalLinePopup(e) {"));
    const abnWhen = new Function(fnSrc + "; return abnWhen;")();
    ok("ABN: the line popup prints the window in words like the app (8–12 Mar 2027 / 28 Mar – 2 Apr 2027 / 30 Dec 2026 – 2 Jan 2027, then the band), never ISO dates — seen as '2027-03-08 to 2027-03-12' on the local copy, 22 Oct",
       src.includes("const when = abnWhen(p.date_from, p.date_to, p.time_band);") && !src.includes("const when = (p.date_from || '')")
       && abnWhen("2027-03-08", "2027-03-12", "day") === "8–12 Mar 2027, day" && abnWhen("2027-04-05", "2027-04-05", null) === "5 Apr 2027"
       && abnWhen("2027-03-28", "2027-04-02", "night") === "28 Mar – 2 Apr 2027, night" && abnWhen("2026-12-30", "2027-01-02", "") === "30 Dec 2026 – 2 Jan 2027"
       && abnWhen("", "", "day") === "" && abnWhen("2027-04-05", null, "day") === "5 Apr 2027, day",
       [abnWhen("2027-03-08", "2027-03-12", "day"), abnWhen("2027-03-28", "2027-04-02", "night")].join(" | "));
  }
  ok("ABN: the approved-only tick filters the lines on the server's status; the dots tick hides the points; the two filters never read anything new",
     src.includes("['in', ['get', 'status'], ['literal', ['approved', 'notified', 'moved']]]") && src.includes("map.setLayoutProperty('abnormal-points', 'visibility', (ABN.on && ABN.dots) ? 'visible' : 'none');")
     && src.includes("function abnormalFilterChanged() {") && !/function abnormalFilterChanged\(\) \{[^}]*fetch/.test(src));
  const abnSrc = src.slice(src.indexOf("// ---------------------------------------------------------------- the abnormal loads (22 Oct 2026, phase 2, D67)"), src.indexOf("function abnormalFilterChanged() {"));
  const abnStrings = abnSrc.match(/'[^'\n]*'|"[^"\n]*"|`[^`\n]*`/g) || [];
  ok("🔴 ABN wording: the popups say indicative and to survey, the panel says counted apart and staff only; lorry never truck; none of the banned words",
     abnSrc.includes("Grey — to survey") && abnSrc.includes("the route survey decides") && abnSrc.includes("Staff only.")
     && abnStrings.length > 40 && !abnStrings.some(x => /\b(truck|real-time|live tracking|telematics|optimi[sz]e|predict|compliant|approved by)\b/i.test(x) || /\bsecure\b|\bAI\b/.test(x)));
}

// ---- 22 Oct 2026: the abnormal loads, phase 3 — the public map's approved layer (D68), the structures' dots ------------
{
  const grp = html.slice(html.indexOf('<div class="control-group" id="abnormal-public-group">'), html.indexOf('<div class="control-group" id="restrictions-group" hidden>'));
  ok("⭐ ABP: the public map's abnormal loads — an 'Abnormal loads (approved)' box for every visitor, a layer-* box (in a shared link as abnormal-public), ON by default (NARROWED 23 Oct 2026: the user wants the loads in the animation), with the indicative words; hidden for staff, whose own group shows everything",
     grp.length > 200 && grp.includes('<input type="checkbox" id="layer-abnormal-public" onchange="toggleAbnormalPublic(this.checked)" checked> Abnormal loads (approved)')
     && grp.includes('id="abnormal-public-when"') && grp.includes("Indicative: the agreed route may differ.")
     && src.includes("const pg = document.getElementById('abnormal-public-group');") && src.includes("if (pg) pg.hidden = ABN.staff;"));
  ok("🔴 ABP: read ONCE from /api/public/abnormal at page load (NARROWED 23 Oct 2026: on by default; behind the map password), drawn as the same raspberry line on its own layers (a white edge under it; REVERSED 23 Oct 2026), back after a basemap change like the staff layers; the popup prints the window, the movements, 'escorted', the roads and the indicative words — never the size, the team, the references or a dot",
     (src.match(/fetch\('\/api\/public\/abnormal'/g) || []).length === 1 && src.includes("const ABP = { on: true, data: null, loading: false, month: null, active: [], len: {} };")
     && src.includes("map.addLayer({ id: 'abnormal-public-lines', type: 'line', source: 'abnormal-public-source', filter: ['==', ['geometry-type'], 'LineString'],")
     && src.includes("paint: { 'line-color': ABN_LINE, 'line-width': ABN_WIDTH, 'line-opacity': 1 } }, labelAnchor());\n        map.on('click', 'abnormal-public-lines', e => abnormalPublicPopup(e));")
     && src.includes("map.addLayer({ id: 'abnormal-public-casing', type: 'line', source: 'abnormal-public-source', filter: ['==', ['geometry-type'], 'LineString'],")
     && (src.match(/if \(typeof ABP !== 'undefined' && ABP\.data\) ensureAbnormalPublicLayers\(\);/g) || []).length === 2
     && (() => { const pop = src.slice(src.indexOf("function abnormalPublicPopup(e) {"), src.indexOf("function renderAbnormalPublicPanel() {"));
                 return pop.includes("p.public_words || 'Indicative route; the agreed route may differ.'") && pop.includes("abnWhen(p.date_from, p.date_to, p.time_band)")
                     && !pop.includes("p.size") && !pop.includes("p.team_name") && !pop.includes("p.name") && !pop.includes("p.candidates") && !pop.includes("esdal"); })());
  ok("ABP: the panel line counts the approved loads drawn and lists their windows; nothing drawn says so; the words never promise the route",
     src.includes("when.textContent = n ? `${n} ${ids ? 'this month' : 'approved'} · ${shown.map(f => abnWhen(f.properties.date_from, f.properties.date_to, null)).join(', ')}`")   /* NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8): one short line; the words behind the i */   /* NARROWED 23 Oct 2026: by the month on screen */
     && src.includes("'None drawn yet'") && src.includes("(ABP.data && ABP.data.words && ABP.data.words.indicative) || 'Indicative: the agreed route may differ.'"));
  ok("ABN (phase 3): the structure kinds have their own dot colours in the community layer's palette (bridge, railway, level crossing, calming, overhead line), in the match and the legend; a dot found in OpenStreetMap says so in its popup",
     src.includes("bridge: '#1F2024', railway: '#475569', level_crossing: '#DB2777', calming: '#A16207', overhead: '#0891B2' };")   // NARROWED 23 Oct 2026: the railway slate, the slip road sea-blue, no indigo or violet
     && src.includes("slip_road: '#0369A1'") && !/#6D28D9|#4338CA|#7C3AED/.test(src.slice(src.indexOf("const ABN_LINE ="), src.indexOf("function abnormalStaff(")))
     && src.includes("'bridge', ABN_DOT.bridge, 'railway', ABN_DOT.railway, 'level_crossing', ABN_DOT.level_crossing,")
     && src.includes("['bridge', 'bridge'], ['railway', 'railway'], ['level_crossing', 'level crossing'], ['calming', 'traffic calming'], ['overhead', 'overhead line']]")
     // REVERSED 28 Oct 2026 (the user: no supplier names on a screen): a map dot says "from the map", and the legend's
     // "The structures are OpenStreetMap's, as fetched." is gone. Was: "OpenStreetMap (the community layer's extract)".
     && src.includes("p.source === 'osm' ? 'the map' : 'the route’s directions'") && !src.includes("The structures are OpenStreetMap’s, as fetched."));
  // 28 Oct 2026: the staff map's abnormal-loads popups and panel name no supplier or back end (the page's rule, PR #146)
  const abnPop = src.slice(src.indexOf("function abnormalStaff("), src.indexOf("function loadAbnormal() {"));
  const ABN_BAN = /OpenStreetMap|\bOSM\b|\bHERE\b|community layer|Geofabrik|Fetch now|severity|stored signed|found by Wayscope/;
  const abnStrs = (abnPop.split("\n").filter(l => !/^\s*\/\//.test(l)).join("\n").match(/'[^'\n]*'|`[^`\n]*`|"[^"\n]*"/g) || []);
  ok("⭐ ABN words: the staff map's abnormal-load popups and panel name no supplier or back end (OpenStreetMap, HERE, the community layer, Fetch now, a severity, 'stored signed limits') — each source in the page's own words",
     abnPop.length > 2000 && abnStrs.length > 40 && !abnStrs.some(x => ABN_BAN.test(x))
     && abnPop.includes("· from ${p.source === 'line' ? 'the line' : p.source === 'limits' ? 'a signed limit' : p.source === 'typed' ? 'the planner' : p.source === 'osm' ? 'the map' : 'the route’s directions'}; the route survey decides.")
     && ABN_BAN.test("OpenStreetMap (the community layer’s extract)") && ABN_BAN.test("the stored signed limits"),
     abnStrs.filter(x => ABN_BAN.test(x)).slice(0, 4).join(" | "));
}


// ---- 23 Oct 2026: the route line redesign (the user: idea 1 'Atlas' of route-design-mockup-1023, the haul roads dotted and
// thinner in the leg colours, road names over the lines, a quieter highlight than red, the loads not purple) ----------------
{
  const legs = code.slice(code.indexOf("const OFFSET_IN  ="), code.indexOf("id: 'temp-haul-lines'"));   // comments are stripped from code: end on the next layer, not a comment
  ok("⭐ 23 Oct: the four leg layers are solid, round-capped, cased in opaque white, and every route line in the block is added BEFORE the basemap's labels",
     legs.length > 1000 && (legs.match(/'line-dasharray'/g) || []).length === 1 && (legs.match(/\}, labelAnchor\(\)\);/g) || []).length >= 6
     && !/'line-cap': 'butt'/.test(legs) && (legs.match(/'line-color': '#ffffff',\s*'line-width': WIDTH_CASING,\s*'line-opacity': 1,/g) || []).length === 2);
  ok("⭐ 23 Oct: labelAnchor finds the basemap's first text layer and never one of the page's own, and the route layers use it",
     /function labelAnchor\(\)\{/.test(code) && /x\.type === 'symbol' && x\.layout && x\.layout\['text-field'\]/.test(code)
     && /\(forecast\|road-load\|temp-haul\|site\|restriction\|limit\|area\|community\|abnormal\|collision\|evr\)/.test(code)
     && (code.match(/labelAnchor\(\)/g) || []).length >= 20);
  ok("⭐ 23 Oct: the haul-road pieces — found within 9 m of a drawn haul road, added as 'Inbound Haul' / 'Outbound Haul' with the leg kept whole, on the network load",
     /const HAUL_NEAR_M = 9;/.test(code) && /function withHaulPieces\(fc\)\{/.test(code) && /type: p\.type === 'Inbound Highway' \? 'Inbound Haul' : 'Outbound Haul', surface: 'haul'/.test(code)
     && /return pieces\.length \? \{ type: 'FeatureCollection', features: feats\.concat\(pieces\) \} : fc;/.test(code) && /a1_data = withHaulPieces\(await loadNetwork\(\)\);/.test(code));
  ok("⭐ 23 Oct: the pieces draw as a cut-out the casing's width under thinner dots in the leg's colour, left of travel, under the labels",
     /'id': 'haul-eraser',[\s\S]{0,400}'line-color': haulEraserColour\(\), 'line-width': WIDTH_CASING, 'line-opacity': 1, 'line-offset': OFFSET_IN \}\n\s+\}, labelAnchor\(\)\);/.test(code)
     // NARROWED 24 Nov 2026 (the route lines rethink, card 1): the dots in the leg's colour, now ink and grey (netHaulColour)
     && /'id': 'haul-dots',[\s\S]{0,500}'line-color': netHaulColour\(\), 'line-width': HAUL_DOT_WIDTH,[\s\S]{0,120}'line-dasharray': HAUL_DOTS \}\n\s+\}, labelAnchor\(\)\);/.test(code)
     // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128): both legs are the route blue, so the dots are one blue by ground
     && /function netHaulColour\(\)\{ return netDark\(\) \? NET\.loadedDark : NET\.loaded; \}/.test(code)
     && /const HAUL_DOT_WIDTH = \['interpolate', \['linear'\], \['zoom'\], 7, 1\.1, 12, 2\.4, 16, 3\.8\];/.test(code)
     && /function haulEraserColour\(\)\{\s*const bm = String[\s\S]{0,500}return \(\/dark\|night\/\.test\(bm\) \|\| standardDark\) \? '#141518' : '#ffffff';/.test(code)   /* NARROWED 30 Nov 2026 (S1, the review): the dark cut-out is the one Dark edge #141518 */   /* NARROWED 28 Oct 2026 (8d): + Standard at dusk / night */);   // NARROWED 27 Oct 2026 (8a): the Navigation night style is dark ground too
  ok("23 Oct: the pieces follow the Laden / Empty ticks and the route filters (applyFilters), the ticks alone when no filter is set",
     /function haulPieceFilter\(\)\{/.test(code)
     // NARROWED 24 Nov 2026 (card 2): and NET_IDLE, so a piece of a leg on the month's forecast is not drawn either
     && /\['haul-eraser', 'haul-dots'\]\.forEach\(l => \{ if \(map\.getLayer\(l\)\) map\.setFilter\(l, haulBase\[0\] === 'in' \? \['all', haulBase, NET_IDLE, \.\.\.filterArr\.slice\(1\)\] : haulBase\); \}\);/.test(code));
  // the split, run: a leg of five points, the middle three on a 2-point haul road — one piece of three points a leg, the leg kept
  {
    const fn = src.slice(src.indexOf("    const HAUL_NEAR_M = 9;"), src.indexOf("    // the pieces' filter follows the Laden / Empty ticks"));
    let W = null, e1 = "";
    try { W = new Function(fn + "\nreturn withHaulPieces;")(); } catch (e) { e1 = String(e); }
    ok("⭐ 23 Oct sandbox: withHaulPieces runs on its own", !!W && fn.length > 500, e1);
    if (W) {
      const road = [[-0.9, 52.5], [-0.9, 52.502]];                                                  // a haul road 220 m long, north-south
      const legPts = [[-0.91, 52.499], [-0.9, 52.5], [-0.9, 52.501], [-0.9, 52.502], [-0.89, 52.503]];
      const fc = { type: 'FeatureCollection', features: [
        { type: 'Feature', properties: { type: 'Temp Haul Track', zone_id: 'Z1' }, geometry: { type: 'LineString', coordinates: road } },
        { type: 'Feature', properties: { type: 'Inbound Highway', route_id: 'R1', leg: 'loaded' }, geometry: { type: 'LineString', coordinates: legPts } },
        { type: 'Feature', properties: { type: 'Outbound Highway', route_id: 'R1', leg: 'return' }, geometry: { type: 'LineString', coordinates: legPts.slice().reverse() } },
        { type: 'Feature', properties: { type: 'Node' }, geometry: { type: 'Point', coordinates: [0, 0] } } ] };
      const out = W(fc);
      const pieces = out.features.filter(f => /Haul$/.test(f.properties.type));
      ok("⭐ 23 Oct sandbox: the three points on the haul road become one piece a leg, in the leg's own direction, the public ends left to the solid leg",
         out.features.length === fc.features.length + 2 && pieces.length === 2
         && pieces.every(f => f.geometry.coordinates.length === 3 && f.properties.route_id === 'R1' && f.properties.surface === 'haul')
         && pieces[0].properties.type === 'Inbound Haul' && pieces[0].geometry.coordinates[0][1] === 52.5
         && pieces[1].properties.type === 'Outbound Haul' && pieces[1].geometry.coordinates[0][1] === 52.502
         && out.features.filter(f => f.properties.type === 'Inbound Highway').length === 1
         && out.features[1].geometry.coordinates.length === 5, JSON.stringify(pieces.map(f => f.geometry.coordinates)));
      ok("23 Oct sandbox: no haul road, nothing added; a leg 50 m off the road, nothing added",
         W({ type: 'FeatureCollection', features: fc.features.slice(1) }).features.length === 3
         && W({ type: 'FeatureCollection', features: [fc.features[0], { type: 'Feature', properties: { type: 'Inbound Highway', route_id: 'R2' },
              geometry: { type: 'LineString', coordinates: [[-0.9008, 52.5], [-0.9008, 52.502]] } }] }).features.length === 2);
    }
  }
  // REVERSED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128), Q9: the pick keeps its own colour inside an INK ring (white on a dark ground; solid on
  // Light, a gap on Dark): sel-glow is the ring (a gap the width of the pick), sel-casing the gap, sel-core the route's
  // colour; applyPickLook sets them by ground and month; the others go THINNER, never paler (DIM_OPACITY 1)
  ok("⭐ 23 Oct: a clicked route — its own colour inside an ink ring (never the breach red), drawn on top, under the labels; the rest go thinner (REVERSED 28 Nov 2026)",
     /id:'sel-glow'[^\n]*'line-color':selPaint\(\)\.ring,'line-width':1\.8,'line-gap-width':SEL_CASING_WIDTH,'line-opacity':1,'line-offset':0\}\}, labelAnchor\(\)\);/.test(code)
     && /const SEL = \{ ring: '#1F2024', ringDark: '#FFFFFF', gap: '#FFFFFF', gapDark: '#141518' \};/.test(code)
     && /id:'sel-casing'[^\n]*'line-color':selPaint\(\)\.gap,'line-width':SEL_CASING_WIDTH/.test(code)
     && /id:'sel-core'[^\n]*'line-color':rlMonthBlue\(\),/.test(code) && !/'#059669','Outbound Highway','#f59e0b'/.test(code)
     && !/sel-(glow|core|casing)[^\n]*CONFIG\.COLORS\.selection/.test(code)
     && /const DIM_OPACITY = 1;/.test(code) && /function setRouteDim\(routeId\)\{/.test(code) && /\['case', \['==', \['get', 'route_id'\], routeId\], 1, DIM_OPACITY\] : 1/.test(code)
     && /setRouteDim\(routeId\);/.test(code) && /setRouteDim\(null\);/.test(code));
  ok("(the 24 Nov pick, its blue halo at 0.3 and the dim to 0.42, is gone)",
     // NARROWED 24 Nov 2026 (John: "Yes, as recommended" to the route lines mockup, card 6): the halo is the sign blue #0B4EA2
     // at 0.3 (was the accent at 0.28); the picked route is INK on its casing (was its own green / amber), pale on a dark ground
     !/SEL\.glow|glowOpacity|const DIM_OPACITY = 0\.42;/.test(code));
  ok("23 Oct: the planned routes, the heat map's sections and the alternatives go under the labels too",
     /id:'forecast-casing'[^\n]*\}, labelAnchor\(\)\);/.test(code) && /id:'forecast-layer'[^\n]*\}, labelAnchor\(\)\);/.test(code)
     && /id: 'road-load-casing'[\s\S]{0,300}\}, labelAnchor\(\)\);/.test(code) && /id: 'road-load-line'[\s\S]{0,300}\}, labelAnchor\(\)\);/.test(code)
     && /'id': 'route-alt-lines'[\s\S]{0,700}\}, labelAnchor\(\)\);/.test(code));
  ok("⭐ 23 Oct: the abnormal loads — ink on a white edge, solid, under the labels, for staff and for the public layer alike; rings, not dots",
     (code.match(/'line-color': '#ffffff', 'line-width': ABN_CASING_WIDTH, 'line-opacity': 1 \} \}, labelAnchor\(\)\);/g) || []).length === 2
     && (code.match(/'line-color': ABN_LINE, 'line-width': ABN_WIDTH, 'line-opacity': 1 \} \}, labelAnchor\(\)\);/g) || []).length === 2
     && (src.match(/an ink line each/g) || []).length === 0 && !html.includes("an ink line each") && /* NARROWED 28 Oct 2026 (task 0a): the sentence is the i box's, in the markup */ html.includes("each as its route in the month it moves") && src.includes("'The raspberry line: the load’s own line. Rings: '")   /* NARROWED 23 Oct 2026 afternoon: raspberry */ && src.includes("background:#fff;border:2px solid ${ABN_DOT[k]}"));
  ok("23 Oct: the words follow — no 'violet dash', no 'Closer dashes' left in the page; the flow key says 'Direction of travel' (NARROWED 24 Nov 2026, Q14: no 'Movements a day' title)",
     !/violet dash/i.test(code) && !/Closer dashes/.test(code) && !/Violet dashes:/.test(code) && code.includes("'<span>Direction of travel</span>'"));   // NARROWED 28 Oct 2026 (task 0a): "Movements a day, each way" (was "Wider lane = more"); code, not src: a comment may say what was
}

// ---- 23 Oct 2026 (afternoon): the abnormal loads on the public map's figures bar and in the animation — the user's five answers
//      to notes/abnormal-public-mockup-1023 (raspberry; none in the other months; a load counts 1; the dot kept; beside Routes, the value coloured)
{
  const card = html.slice(html.indexOf('<div class="kpi-card" id="kpi-abnormal-card">'), html.indexOf('<div class="kpi-sep"></div>'));
  ok("⭐ 23 Oct: the bar's card beside Routes — 'Abnormal loads this month', a count (never 'a day'), '—' until a month is on screen; the value raspberry when there is one and muted when none",
     card.length > 50 && card.includes('<div class="kpi-value" id="kpi-abnormal">—</div>') && card.includes('id="kpi-abnormal-label"') && card.includes('>Abnormal loads this month</div>')
     && html.indexOf('id="kpi-abnormal-card"') > html.indexOf('id="kpi-routes-label"') && html.indexOf('id="kpi-abnormal-card"') < html.indexOf('<div class="kpi-sep"></div>')
     && html.includes("#kpi-abnormal.abn-on{ color:#BE185D; } #kpi-abnormal.abn-zero{ color:var(--muted); font-weight:400; }")
     && src.includes("el.textContent = String(ids.size); el.classList.add(ids.size ? 'abn-on' : 'abn-zero');") && src.includes("if (!payloads) { el.textContent = '\\u2014'; return; }"));
  ok("23 Oct: each load counted ONCE across the months on screen (a Set of the month figures' abnormal_loads ids), set in the month branch and the empty-month branch, cleared with no month or while loading",
     src.includes("payloads.forEach(p => ((p && p.abnormal_loads) || []).forEach(id => ids.add(id)));")
     && (src.match(/setAbnormalKpi\(payloads\);/g) || []).length === 2 && (src.match(/setAbnormalKpi\(null\);/g) || []).length === 2);
  ok("⭐ 23 Oct: with a month on screen only the loads whose window touches it are drawn (the features' own date_from / date_to), a ring at each line's end; with no month, every approved load; the hook runs with the filters",
     src.includes("function abnormalPublicMonthIds(m){") && src.includes("if (a && a <= last && b >= first) ids.add(String(p.id));")
     && src.includes("const lineFilter = ids ? ['all', ['==', ['geometry-type'], 'LineString'], ['in', ['get', 'id'], ['literal', ids]]] : ['==', ['geometry-type'], 'LineString'];")
     && src.includes("try { if (typeof ABP !== 'undefined' && ABP.data) applyAbnormalPublicMonth(); } catch (e) {}")
     && src.includes("map.addLayer({ id: 'abnormal-public-ends', type: 'circle', source: 'abnormal-public-ends',")
     && src.includes("['abnormal-public-casing', 'abnormal-public-lines'].forEach(l => map.moveLayer(l, labelAnchor())); ['abnormal-public-ends', 'abnormal-public-dot'].forEach(l => map.moveLayer(l));"));   // above the month's blue routes, under the names
  ok("⭐ 23 Oct: the load travels its route while Play runs — one dot a line at the flow's frame, cleared when it stops; the line's length cached per feature",
     src.includes("map.addLayer({ id: 'abnormal-public-dot', type: 'circle', source: 'abnormal-public-dot',")
     && src.includes("if(typeof setAbnormalDots === 'function') try { setAbnormalDots(((ts*ABN_DOT_SPEED)/1000)%1); } catch(e){}")
     && src.includes("function abnormalPointAlong(ix, frac){") && src.includes("ABP.len[key] = { coords: c, cum, total: cum[cum.length - 1] || 1 }")
     && (src.match(/setAbnormalDots\(null\)/g) || []).length >= 2);
  ok("23 Oct: the public loads are read at page load for every visitor (the box ticked) and nothing switches the layer off for staff (they keep their own group as well); the legend row says what the colour and the dot are",
     src.includes("    checkRouteExportStaff();\n    loadAbnormalPublic();") && !src.includes("ABP.on = false;") && src.includes("staff keep the public layer too")
     && html.includes('<div class="mode-legend" id="abnormal-legend-public" hidden></div>') && src.includes("'<b>Abnormal load</b>'") && src.includes("Moving (Play)"));   // NARROWED 28 Oct 2026 (task 0a, John: fewer words on the panel; the detail is in the user guide §8)
  const dotFn = new Function(src.slice(src.indexOf("function abnormalPointAlong(ix, frac){"), src.indexOf("function setAbnormalDots(t){")) + "; return abnormalPointAlong;")();
  const ix = { coords: [[0, 0], [1, 0], [1, 1]], cum: [0, 100, 200], total: 200 };
  ok("23 Oct: the point along a line: the start at 0, the corner at half, the end at 1, a straight share between",
     JSON.stringify(dotFn(ix, 0)) === "[0,0]" && JSON.stringify(dotFn(ix, 0.5)) === "[1,0]" && JSON.stringify(dotFn(ix, 0.75)) === "[1,0.5]" && JSON.stringify(dotFn(ix, 1)) === "[1,1]");
  const idsFn = new Function("CONFIG", "ABP", src.slice(src.indexOf("function abnormalPublicMonthIds(m){"), src.indexOf("function applyAbnormalPublicMonth(){")) + "; return abnormalPublicMonthIds;");
  const fx = { features: [{ geometry: { type: 'LineString' }, properties: { id: 'AL001', date_from: '2027-03-08', date_to: '2027-03-12' } },
                          { geometry: { type: 'LineString' }, properties: { id: 'AL001', leg: 'return', date_from: '2027-03-08', date_to: '2027-03-12' } },
                          { geometry: { type: 'LineString' }, properties: { id: 'AL009', date_from: '2027-03-30', date_to: '2027-04-02' } }] };
  const f15 = idsFn({ START_YEAR: 2026 }, { data: fx })(15), f16 = idsFn({ START_YEAR: 2026 }, { data: fx })(16), f14 = idsFn({ START_YEAR: 2026 }, { data: fx })(14);
  ok("23 Oct: the month's ids from the features' windows: Mar 2027 (month 15) holds AL001 once (both legs) and the load that spans into April; April holds that one only; February none; no month gives null",
     JSON.stringify(f15) === '["AL001","AL009"]' && JSON.stringify(f16) === '["AL009"]' && JSON.stringify(f14) === '[]' && idsFn({ START_YEAR: 2026 }, { data: fx })(null) === null);
}

// ---- 27 Oct 2026 (live, Jul 2028, Councils: movements): Charnwood, Leicester and Melton had no card. Since 23 Oct the route
// lines sit under the basemap's names (labelAnchor), so areaBeforeId (the first layer of ours) put the cards under the names
// too, and Mapbox places the higher layer's labels first: "Loughborough", "Leicester", "Melton Mowbray" won. The cards go above
// the basemap's names again (areaLabelBeforeId); the fills stay under them and under the routes. --------------------------
{
  const fnSrc = name => { const i = src.indexOf("function " + name + "("); if (i < 0) return ""; const j = src.indexOf("\n    }\n", i); return src.slice(i, j + 6); };
  // a stand-in style laid out as live on 27 Oct: basemap lines, our route lines under the names, the names, then ours on top
  const style = { layers: [
    { id: 'land', type: 'background' }, { id: 'road-primary', type: 'line', source: 'composite' },
    { id: 'route-alt-lines', type: 'line', source: 'route-alts-source' }, { id: 'outbound-lines', type: 'line', source: 'routes-source' },
    { id: 'road-label-simple', type: 'symbol', source: 'composite', layout: { 'text-field': ['get', 'name'] } },
    { id: 'settlement-minor-label', type: 'symbol', source: 'composite', layout: { 'text-field': ['get', 'name'] } },
    { id: 'settlement-major-label', type: 'symbol', source: 'composite', layout: { 'text-field': ['get', 'name'] } },
    { id: 'chainage-global', type: 'line', source: 'chainage-source' },   // NARROWED 28 Oct 2026 (task 0a): was the rail casing
    { id: 'forecast-labels', type: 'symbol', source: 'routes-source', layout: { 'text-field': ['get', 'id'] } },
    { id: 'site-gates', type: 'symbol', source: 'routes-source', layout: { 'icon-image': 'gate' } } ] };
  const mkMap = st => ({ getStyle: () => st });
  const api = st => new Function("map", fnSrc("labelAnchor") + "\n" + fnSrc("areaBeforeId") + "\n" + fnSrc("areaLabelBeforeId")
    + "\nreturn { anchor: labelAnchor, fill: areaBeforeId, card: typeof areaLabelBeforeId === 'function' ? areaLabelBeforeId : () => 'missing' };")(mkMap(st));
  const ids = style.layers.map(l => l.id), at = id => (id === undefined ? ids.length : ids.indexOf(id));
  let a = null; try { a = api(style); } catch (e) { a = null; }
  ok("⭐ 27 Oct: the council cards are placed ABOVE the basemap's place names (Charnwood / Leicester / Melton lost their cards to them on live), under our own layers that sit there",
     !!a && fnSrc("areaLabelBeforeId").length > 0 && a.card() === 'chainage-global'
     && at(a.card()) > at('settlement-major-label') && at(a.card()) > at(a.anchor()));
  ok("27 Oct: the fills stay where they were: under our route lines (and so under the names)",
     !!a && a.fill() === 'route-alt-lines' && at(a.fill()) < at('road-label-simple'));
  let top = null, bare = null;
  try { top = api({ layers: style.layers.slice(0, 7) }).card(); } catch (e) { top = 'threw'; }
  try { bare = api({ layers: style.layers.filter(l => l.type !== 'symbol') }); } catch (e) { bare = null; }
  ok("27 Oct: with nothing of ours above the names the cards go on top; with no basemap names (a bare style) they go where the fills go, as before",
     top === undefined && !!bare && bare.card() === bare.fill() && bare.fill() === 'route-alt-lines');
  const ens = src.slice(src.indexOf("function ensureAreaLayers("), src.indexOf("function areaHatchImage("));
  ok("⭐ 27 Oct: both card layers (district and county) are added before labelBefore; the fills, the hatch and the outlines before `before`",
     /const before = areaBeforeId\(\), labelBefore = areaLabelBeforeId\(\);/.test(ens)
     && (ens.match(/paint: AREA_LABEL_PAINT \}, labelBefore\);/g) || []).length === 2 && !/paint: AREA_LABEL_PAINT \}, before\);/.test(ens)
     && /id: 'area-fill', type: 'fill'[\s\S]*?\}, before\);/.test(ens) && /id: 'area-outline', type: 'line'[\s\S]*?\}, before\);/.test(ens));
}

// ---- 28 Oct 2026 (John, notes\council-fills-mockup-1028): while the council colours are on, the basemap's TOWN names go
// UNDER them (as on 21 Oct); the route lines, the road names and the cards stay on top. Moving the fills up instead buried
// the routes a person ticks back on in a council view (seen on live). Colours off: the names go back over the routes. ----
{
  const fnSrc = name => { const i = src.indexOf("function " + name + "("); if (i < 0) return ""; const j = src.indexOf("\n    }\n", i); return src.slice(i, j + 6); };
  const constLine = (src.match(/\n    const TOWN_NAMES = [^\n]*\n/) || [""])[0];
  const L = (id, type, source, text) => Object.assign({ id, type, source }, text ? { layout: { 'text-field': ['get', 'name'] } } : {});
  // a stand-in style laid out as live on 28 Oct: basemap lines, the council fill, our route lines under the names, the
  // names (a road name, then the town names, then a POI name), then the cards and ours on top
  const fresh = () => [L('land', 'background'), L('road-primary', 'line', 'composite'),
    L('area-fill', 'fill', 'areas-source'), L('area-outline', 'line', 'areas-source'),
    L('route-alt-lines', 'line', 'route-alts-source'), L('outbound-lines', 'line', 'routes-source'), L('forecast-layer', 'line', 'routes-source'),
    L('road-label-simple', 'symbol', 'composite', true),
    L('settlement-subdivision-label', 'symbol', 'composite', true), L('settlement-minor-label', 'symbol', 'composite', true),
    L('settlement-major-label', 'symbol', 'composite', true), L('poi-label', 'symbol', 'composite', true),
    L('area-label', 'symbol', 'areas-source', true), L('chainage-global', 'line', 'chainage-source')];   // NARROWED 28 Oct 2026: was the rail
  const mkMap = layers => ({
    getStyle: () => ({ layers }), getLayer: id => layers.find(l => l.id === id),
    moveLayer: (id, before) => { const i = layers.findIndex(l => l.id === id); const [l] = layers.splice(i, 1);
      const j = before === undefined ? -1 : layers.findIndex(x => x.id === before); if (j < 0) layers.push(l); else layers.splice(j, 0, l); } });
  const api = (layers, fillOn) => new Function("map", "areaVisibility", constLine + fnSrc("labelAnchor") + "\n" + fnSrc("placeTownNames")
    + "\nreturn { anchor: labelAnchor, place: typeof placeTownNames === 'function' ? placeTownNames : () => { throw new Error('missing'); } };")(
      mkMap(layers), () => ({ 'area-fill': fillOn() ? 'visible' : 'none' }));
  const order = layers => layers.map(l => l.id), at = (layers, id) => layers.findIndex(l => l.id === id);
  const towns = ['settlement-subdivision-label', 'settlement-minor-label', 'settlement-major-label'];
  const style = fresh(), before = order(style).join(',');
  let on = true, a = null, err = null;
  try { a = api(style, () => on); a.place(); } catch (e) { err = String(e); }
  ok("⭐ 28 Oct: with the council colours on, the three town-name layers go UNDER the council fill, in their own order",
     !err && towns.every(t => at(style, t) < at(style, 'area-fill'))
     && at(style, towns[0]) < at(style, towns[1]) && at(style, towns[1]) < at(style, towns[2]));
  ok("⭐ 28 Oct: the route lines stay above the colours, the road name and the POI name stay above the routes, the cards stay above the names",
     !err && at(style, 'outbound-lines') > at(style, 'area-fill') && at(style, 'forecast-layer') > at(style, 'area-fill')
     && at(style, 'road-label-simple') > at(style, 'forecast-layer') && at(style, 'poi-label') > at(style, 'forecast-layer')
     && at(style, 'area-label') > at(style, 'poi-label'));
  ok("⭐ 28 Oct: with the names under the fill, a layer added then still goes over the colours (labelAnchor is the first name ABOVE the fill)",
     !err && a.anchor() === 'road-label-simple' && at(style, a.anchor()) > at(style, 'area-fill'));
  let again = null;
  try { a.place(); again = order(style).join(','); a.place(); } catch (e) { again = null; }
  ok("28 Oct: placing them again while the colours stay on moves nothing",
     again !== null && again === order(style).join(','));
  on = false;
  try { a.place(); } catch (e) { err = String(e); }
  ok("⭐ 28 Oct: colours off: the town names go back to exactly where the basemap had them (over the routes, the 23 Oct look)",
     !err && order(style).join(',') === before);
  const off = fresh(); let offErr = null;
  try { api(off, () => false).place(); } catch (e) { offErr = String(e); }
  const nofill = fresh().filter(l => !l.id.startsWith('area-')), nfBefore = order(nofill).join(','); let nfErr = null;
  try { api(nofill, () => true).place(); } catch (e) { nfErr = String(e); }
  ok("28 Oct: colours off from the start, or no council layers on the style: nothing moves",
     !offErr && order(off).join(',') === before && !nfErr && order(nofill).join(',') === nfBefore);
  let plain = null;
  try { plain = api(nofill, () => false).anchor(); } catch (e) { plain = 'threw'; }
  ok("28 Oct: with no council fill the anchor is the first basemap name, as before (the 23 Oct rule)",
     plain === 'road-label-simple');
  const ens = src.slice(src.indexOf("function ensureAreaLayers("), src.indexOf("function areaHatchImage("));
  const tog = fnSrc("toggleAreaTier");
  ok("⭐ 28 Oct: the names are placed after the council layers are added (every basemap switch re-adds them) and on every tick of the boxes",
     /paint: AREA_LABEL_PAINT \}, labelBefore\);\n        placeTownNames\(\);\n        applyLabels\(\);[^\n]*\n    \}/.test(ens)   // NARROWED 28 Oct 2026 (task 0a): then the Labels switch
     && /forEach\(l => toggleLayer\(l, vis\[l\] === 'visible'\)\);\n        if \(map\.getLayer\('area-fill'\)\) placeTownNames\(\);/.test(tog));
  ok("28 Oct: the fills themselves stay under the routes (moving them over the names buried the routes)",
     /id: 'area-fill', type: 'fill'[^;]*\}, before\);/.test(ens) && !/id: 'area-fill', type: 'fill'[^;]*\}, labelBefore\);/.test(ens));
}

// ===== 27 Oct 2026 (task 8a): more classic basemaps on the public map =====
// Streets, Outdoors, Satellite without names and Navigation day / night join Light, Dark and Satellite. All are classic
// -vNN styles (GL JS 2.14.1 draws them with every overlay, 0 errors: notes\session-1027-more-basemaps.md). Navigation's live
// traffic and incidents are switched off on every style load. The share link carries the ground as &basemap=<key>.
{
  const M = "mapbox://styles/mapbox/";
  const sel = (html.match(/<select id="basemap-select"[^>]*>([\s\S]*?)<\/select>/) || [])[1] || "";
  const opts = [...sel.matchAll(/<option value="([^"]*)"([^>]*)>([^<]*)<\/option>/g)].map(m => ({ value: m[1], attrs: m[2], label: m[3] }));
  const want = [["light-v11", "Light"], ["dark-v11", "Dark"], ["standard", "Standard"], ["standard-satellite", "Standard satellite"], ["streets-v12", "Streets"], ["outdoors-v12", "Outdoors"],   // NARROWED 28 Oct 2026 (8d): + the two Standard styles
                ["satellite-streets-v12", "Satellite"], ["satellite-v9", "Satellite (no names)"],
                ["navigation-day-v1", "Navigation day"], ["navigation-night-v1", "Navigation night"]];
  ok("⭐ 8a: the Basemap menu offers, in order, Light, Dark, Streets, Outdoors, Satellite, Satellite (no names), Navigation day and Navigation night, then the hidden Maa-amet",
     opts.length === 13 && want.every(([k, label], i) => opts[i].value === M + k && opts[i].label === label)
     && opts[10].value === "os-zoomstack" && opts[10].label === "OS map" && /hidden/.test(opts[10].attrs)
     && opts[11].value === "client-imagery" && opts[11].label === "Client imagery" && /hidden/.test(opts[11].attrs)
     && opts[12].value === "maaamet-ortho" && /hidden/.test(opts[12].attrs) && /selected/.test(opts[0].attrs) && opts.slice(1).every(o => !/selected/.test(o.attrs)));   // NARROWED 28 Oct 2026 (8d): 11 -> 13   // NARROWED 28 Oct 2026 (8b): nine -> eleven, the OS map and the imagery before the Maa-amet, both hidden until set
  ok("🔴 8a: every Mapbox option is a classic -vNN style or one of the two Standard styles, which GL JS v3 draws (REVERSED 28 Oct 2026, 8d: Standard is back, the engine is 3.x)",
     opts.slice(0, 10).every(o => /^mapbox:\/\/styles\/mapbox\/([a-z-]+-v\d+|standard|standard-satellite)$/.test(o.value)) && /mapbox\/standard/.test(sel)
     && /mapbox-gl-js\/v3\.\d+\.\d+\/mapbox-gl\.js/.test(html));
  ok("8a: the two satellite options have their own ids, so a British tenant's wording can reach both",
     /<option value="mapbox:\/\/styles\/mapbox\/satellite-streets-v12" id="basemap-satellite">/.test(sel)
     && /<option value="mapbox:\/\/styles\/mapbox\/satellite-v9" id="basemap-satellite-plain">/.test(sel));
  const i0 = src.indexOf("const BASEMAP = {"), i1 = src.indexOf("function maaametOrthoStyle()");
  const bm = i0 >= 0 && i1 > i0 ? src.slice(i0, i1) : "";
  ok("⭐ 8a: every menu style is in BASEMAP.rebuild (a full rebuild, so the page's layers come back on every one)",
     want.every(([k]) => bm.slice(bm.indexOf("const BASEMAP = {"), bm.indexOf("]) };") + 5).includes(`'${M}${k}'`)) && bm.includes("'maaamet-ortho',") && bm.includes("'mapbox://styles/mapbox/standard-satellite']) };"));   // NARROWED 28 Oct 2026 (8d, GL JS v3)
  ok("8a: the widget's four quick buttons stay Light, Dark, Satellite and Streets",
     [...src.matchAll(/changeTheme\(this, '([^']+)'\)/g)].map(m => m[1]).join("|") === [M + "light-v11", M + "dark-v11", M + "satellite-streets-v12", M + "streets-v12"].join("|"));
  // the live traffic: only the two sources, on every style load
  ok("⭐ 8a: hideLiveTraffic runs from style.load and hides only layers on the mapbox-traffic and mapbox-incidents sources",
     /function hideLiveTraffic\(\) \{[\s\S]*?l\.source === 'mapbox-traffic' \|\| l\.source === 'mapbox-incidents'[\s\S]*?setLayoutProperty\(l\.id, 'visibility', 'none'\)/.test(bm)
     && /BASEMAP\.pending = null; \}\n\s*hideLiveTraffic\(\);\n\s*applyLightPreset\(\); syncLightRow\(\);[^\n]*\n\s*\}\);/.test(bm) && (src.match(/hideLiveTraffic\(\)/g) || []).length === 2);   // NARROWED 28 Oct 2026 (8b): the handler is multi-line; (8d): + Standard's light
  {
    const fnSrc = bm.slice(bm.indexOf("function hideLiveTraffic()"), bm.indexOf("map.on('style.load'"));
    const layers = [{ id: 'road-primary', source: 'composite' }, { id: 'traffic-primary', source: 'mapbox-traffic' },
                    { id: 'incident-label', source: 'mapbox-incidents' }, { id: 'forecast-lines', source: 'forecast' }, { id: 'bg', type: 'background' }];
    const hidden = [];
    const run = (m) => new Function("map", fnSrc + "\nhideLiveTraffic();")(m);
    run({ getStyle: () => ({ layers }), setLayoutProperty: (id, p, v) => hidden.push([id, p, v]) });
    ok("⭐ 8a (sandbox): the traffic and incident layers are set to visibility none; the roads, our own layers and the background are left alone",
       JSON.stringify(hidden) === JSON.stringify([['traffic-primary', 'visibility', 'none'], ['incident-label', 'visibility', 'none']]), JSON.stringify(hidden));
    let threw = false; try { run({ getStyle: () => { throw new Error("no style yet"); }, setLayoutProperty: () => {} }); } catch (e) { threw = true; }
    ok("8a (sandbox): a map with no style to read hides nothing and does not throw", !threw);
  }
  // the same-pick rule and the rebuild, for the new styles, against a fake map
  {
    const calls = [], handlers = [];
    const fakeMap = { on: (e, f) => { if (e === 'style.load') handlers.push(f); }, setStyle: (st, o) => calls.push([st, o]),
                      getStyle: () => ({ layers: [] }), setLayoutProperty: () => {} };
    const fakeSel = { value: M + "light-v11", selectedIndex: 0, options: [] };
    const fakeDoc = { getElementById: () => fakeSel, querySelectorAll: () => [] };
    let api = null, e0 = "";
    try { api = new Function("map", "document", "maaametOrthoStyle", "INITIAL_BASEMAP", "TENANT", "fetch", "toast", "applyLightPreset", "syncLightRow", "restyleHaulEraser", "window",
      cut0(src, "const BASEMAP_LINK = {", "const INITIAL_BASEMAP") + "\n" + bm + "\nreturn { changeBasemap, BASEMAP };")(fakeMap, fakeDoc, () => ({}), M + "light-v11", {}, () => Promise.reject(new Error("no network")), () => {}, () => {}, () => {}, () => {}, { addEventListener(){} }); }   /* NARROWED 10 Nov 2026 (card 14): the block listens for the app's look on window; a stand-in here */   // NARROWED 28 Oct 2026 (8b, 8d)
    catch (e) { e0 = String(e); }
    ok("8a (sandbox): the basemap block runs with the new styles", !!api, e0.slice(0, 300));
    if (api) {
      const load = () => handlers.forEach(f => f());
      ["outdoors-v12", "satellite-v9", "navigation-day-v1", "navigation-night-v1"].forEach((k, i) => {
        const n0 = calls.length;
        api.changeBasemap(M + k);
        const one = calls.length === n0 + 1 && calls[n0][0] === M + k && calls[n0][1] && calls[n0][1].diff === false;
        load();
        api.changeBasemap(M + k);
        ok("⭐ 8a (sandbox): " + k + " is one setStyle, a full rebuild (diff: false), and a second pick of it while it shows calls setStyle NOT AT ALL",
           one && calls.length === n0 + 1 && api.BASEMAP.shown === M + k && api.BASEMAP.pending === null);
      });
    }
  }
  // the map opens on the basemap a link names
  ok("⭐ 8a: the share link's basemap is read BEFORE the map is made, so it opens on that ground (no second style load); Light unless the key is known",
     src.indexOf("const INITIAL_BASEMAP = ") > 0 && src.indexOf("const INITIAL_BASEMAP = ") < src.indexOf("const map = new mapboxgl.Map(")
     && src.indexOf("const BASEMAP_LINK = {") < src.indexOf("const INITIAL_BASEMAP = ")
     && /new URLSearchParams\(location\.search\)\.get\('basemap'\)/.test(src) && src.includes("const map = new mapboxgl.Map({ container: 'map', style: INITIAL_BASEMAP,")
     && src.includes("syncBasemapControls(INITIAL_BASEMAP);"));
  {
    const link = new Function(cut0(src, "const BASEMAP_LINK = {", "const INITIAL_BASEMAP") + "\nreturn { BASEMAP_LINK, basemapFromKey, basemapKey };")();
    ok("8a: the link keys name exactly the seven non-default styles (NARROWED 28 Oct 2026, 8b: and the OS map and the tenant's imagery, os / imagery); an unknown key, a prototype name or a style URL is null",
       Object.keys(link.BASEMAP_LINK).join() === "dark,streets,outdoors,aerial,aerial-plain,nav-day,nav-night,standard,standard-satellite,os,imagery"   // NARROWED 28 Oct 2026 (8d, GL JS v3)
       && link.basemapFromKey('outdoors') === M + "outdoors-v12" && link.basemapFromKey('nav-night') === M + "navigation-night-v1"
       && link.basemapFromKey('nope') === null && link.basemapFromKey('constructor') === null && link.basemapFromKey(null) === null
       && link.basemapKey(M + "light-v11") === null && link.basemapKey(M + "streets-v12") === "streets"
       && Object.values(link.BASEMAP_LINK).every(u => opts.some(o => o.value === u)));
  }
  ok("8a: changing the basemap rewrites the address (scheduleViewWrite), and the view carries the held ground",
     /BASEMAP\.pending = styleUrl;\s*try \{ scheduleViewWrite\(\); \}/.test(bm) && src.includes("basemap: basemapKey(BASEMAP.pending || BASEMAP.shown),")   // NARROWED 28 Oct 2026 (8d, GL JS v3): + the light
     && src.includes("if (v.basemap && BASEMAP_LINK[v.basemap]) q.set('basemap', v.basemap);"));
  // a British tenant reads the satellite options as Aerial
  {
    const frag = src.slice(src.indexOf("        const sat = document.getElementById('basemap-satellite');"), src.indexOf("        // H2: the tenant's demo notice"));   // NARROWED 28 Oct 2026 (task 0a): the rail block that ended it is gone
    const mk = (country) => {
      const els = { 'basemap-satellite': { textContent: 'Satellite' }, 'basemap-satellite-plain': { textContent: 'Satellite (no names)' } };
      new Function("document", "TENANT", frag)({ getElementById: id => els[id] || null }, { country });
      return [els['basemap-satellite'].textContent, els['basemap-satellite-plain'].textContent];
    };
    ok("⭐ 8a (sandbox): a British tenant reads Aerial and Aerial (no names); any other country reads Satellite and Satellite (no names)",
       frag.length > 100 && mk('GB').join('|') === 'Aerial|Aerial (no names)' && mk('gb').join('|') === 'Aerial|Aerial (no names)'
       && mk('EE').join('|') === 'Satellite|Satellite (no names)' && mk('').join('|') === 'Satellite|Satellite (no names)');
  }
  ok("🔴 8a: the Navigation night ground is dark for the haul-road cut-out, and no banned public word came in with the new options",
     /function haulEraserColour\(\)\{\s*const bm = String[\s\S]{0,500}return \(\/dark\|night\/\.test\(bm\) \|\| standardDark\) \? '#141518' : '#ffffff';/.test(code)   /* NARROWED 30 Nov 2026 (S1, the review): the dark cut-out is the one Dark edge #141518 */   /* NARROWED 28 Oct 2026 (8d): + Standard at dusk / night */ && !/truck|real-time|live tracking|telematics/i.test(sel));
}

// ===== 28 Oct 2026 (task 8b): the OS map and the tenant's own imagery as basemaps =====
// Two lines in the Basemap menu that exist only where the deployment has them: the OS map (an OS key on the deployment) and the
// tenant's own aerial imagery (an address typed on Config). Hidden until the tenant's words arrive; fetched / built BEFORE the
// basemap is replaced, so a bad key or an offline OS keeps the basemap the person had.
{
  const M = "mapbox://styles/mapbox/";
  const K = "abcdEFGH12345678abcdEFGH";
  const helpers = cut0(src, "const BASEMAP_LINK = {", "const INITIAL_BASEMAP");
  const i0 = src.indexOf("const BASEMAP = {"), i1 = src.indexOf("function maaametOrthoStyle()");
  const bm = i0 >= 0 && i1 > i0 ? src.slice(i0, i1) : "";
  const pure = new Function("TENANT", helpers + "\nreturn { BASEMAP_LINK, BASEMAP_LATE, osCredit, osKeyedUrl, osTransformRequest, osStyleReady, clientImageryStyle, basemapFromKey, basemapKey };")({ os_maps_key: K });
  const OSURL = "https://api.os.uk/maps/vector/v1/vts";

  // ---- the request address
  ok("⭐ 8b: every request to api.os.uk gets the key and the web-map projection once; another address, a request with no key, or an OS address inside another address is left alone",
     pure.osKeyedUrl(OSURL, K) === OSURL + "?srs=3857&key=" + K
     && pure.osKeyedUrl(OSURL + "?srs=3857", K) === OSURL + "?srs=3857&key=" + K
     && pure.osKeyedUrl(OSURL + "/tile/5/9/12.pbf?srs=3857&key=other", K) === OSURL + "/tile/5/9/12.pbf?srs=3857&key=other"
     && pure.osKeyedUrl(OSURL, "") === OSURL && pure.osKeyedUrl("https://api.mapbox.com/v4/x", K) === "https://api.mapbox.com/v4/x"
     && pure.osKeyedUrl("https://evil.example/?u=https://api.os.uk/x", K) === "https://evil.example/?u=https://api.os.uk/x"
     && pure.osKeyedUrl("https://api.os.uk/x", "a&b=c") === "https://api.os.uk/x?srs=3857&key=a%26b%3Dc");
  const tr = (T) => new Function("TENANT", helpers + "\nreturn osTransformRequest;")(T);
  ok("8b: the map's request hook adds the key from the tenant's words (the deployment's key), and only to OS: nothing else is rewritten",
     tr({ os_maps_key: K })(OSURL + "/resources/fonts/a/0-255.pbf").url === OSURL + "/resources/fonts/a/0-255.pbf?srs=3857&key=" + K
     && tr({ os_maps_key: K })("https://api.mapbox.com/fonts/x") === undefined && tr({})(OSURL) === undefined && tr({ os_maps_key: null })(OSURL) === undefined);

  // ---- OS's style, made ready
  const st = { version: 8, sources: { os: { type: "vector", url: OSURL, maxzoom: 19 }, ras: { type: "raster", tiles: ["https://x.example/{z}/{x}/{y}.png"] },
                                       low: { type: "vector", url: OSURL + "/low", maxzoom: 12 }, none: { type: "vector", url: OSURL + "/none" } },
               layers: [{ id: "bg", type: "background" }, { id: "open-road", type: "line", source: "os", minzoom: 9, maxzoom: 16 }, { id: "open-wood", type: "fill", source: "os", maxzoom: 15 },
                        { id: "detail-building", type: "fill", source: "os", minzoom: 16, maxzoom: 17 }, { id: "detail-kerb", type: "line", source: "os", minzoom: 17 }, { id: "far", type: "line", source: "os", maxzoom: 9 }] };
  const snap = JSON.stringify(st);
  const out = pure.osStyleReady(st, 2026);
  ok("⭐ 8b: OS's own style is made ready: every vector source stops at zoom 15 (OS OpenData tiles stop there; GL enlarges the last tile), carries OS's credit, and the input is untouched",
     out && out.sources.os.maxzoom === 15 && out.sources.low.maxzoom === 12 && out.sources.none.maxzoom === 15
     && ["os", "low", "none"].every(k => out.sources[k].attribution === "Contains OS data © Crown copyright and database right 2026")
     && out.sources.ras.attribution === undefined && JSON.stringify(st) === snap && pure.osCredit(2031).endsWith("database right 2031"));
  ok("⭐ 8b (28 Oct, seen on live): a layer capped at 16 or under that is on below 16 loses its cap, so the zoom-15 tiles keep drawing enlarged past 16; the detailed layers from 16 and 17 (Premium tiles, never fetched) and a far-out cap keep theirs",
     out.layers.find(l => l.id === "open-road").maxzoom === undefined && out.layers.find(l => l.id === "open-wood").maxzoom === undefined
     && out.layers.find(l => l.id === "detail-building").maxzoom === 17 && out.layers.find(l => l.id === "detail-kerb").maxzoom === undefined && out.layers.find(l => l.id === "detail-kerb").minzoom === 17
     && out.layers.find(l => l.id === "far").maxzoom === 9, JSON.stringify(out.layers.map(l => [l.id, l.minzoom, l.maxzoom])));
  ok("8b: a style OS answers with nothing usable (no vector source, no layers, not an object) is null, never drawn",
     pure.osStyleReady({ version: 8, sources: { r: { type: "raster" } }, layers: [] }, 2026) === null && pure.osStyleReady(null, 2026) === null
     && pure.osStyleReady({ sources: {} }, 2026) === null && pure.osStyleReady("x", 2026) === null && pure.osStyleReady({ sources: { v: { type: "vector" } } }, 2026) === null);

  // ---- the tenant's imagery
  const imx = pure.clientImageryStyle({ url: "https://t.example/{z}/{x}/{y}.jpg", credit: "© Example Council 2025" });
  const imw = pure.clientImageryStyle({ url: "https://w.example/wms?BBOX={bbox-epsg-3857}&W=256", credit: "" });
  ok("⭐ 8b: the tenant's imagery is one raster layer on one raster source: the address as the tile address, 256 px, the credit as the source's credit; a WMS address allows one zoom more",
     imx && imx.version === 8 && imx.layers.length === 1 && imx.layers[0].type === "raster" && imx.layers[0].source === "client-imagery"
     && imx.sources["client-imagery"].type === "raster" && imx.sources["client-imagery"].tiles.join() === "https://t.example/{z}/{x}/{y}.jpg"
     && imx.sources["client-imagery"].tileSize === 256 && imx.sources["client-imagery"].maxzoom === 19 && imx.sources["client-imagery"].attribution === "© Example Council 2025"
     && imw.sources["client-imagery"].maxzoom === 20 && imw.sources["client-imagery"].attribution === ""
     && pure.clientImageryStyle(null) === null && pure.clientImageryStyle({}) === null && pure.clientImageryStyle({ url: "" }) === null);

  // ---- the menu lines appear with the tenant's words
  const frag = src.slice(src.indexOf("        const osOpt = document.getElementById('basemap-os');"), src.indexOf("        const satPlain = document.getElementById('basemap-satellite-plain');"));
  const lines = (T) => {
    const els = { "basemap-os": { hidden: true, textContent: "OS map" }, "basemap-imagery": { hidden: true, textContent: "Client imagery" } };
    new Function("document", "TENANT", frag)({ getElementById: id => els[id] || null }, T);
    return els;
  };
  const l0 = lines({}), l1 = lines({ os_maps_key: K }), l2 = lines({ imagery: { url: "https://t.example/{z}/{x}/{y}.png", name: "Council aerial 2025" } });
  const l3 = lines({ imagery: { url: "https://t.example/{z}/{x}/{y}.png" } }), l4 = lines({ imagery: null, os_maps_key: null });
  ok("⭐ 8b: the OS map line shows only where the deployment holds a key; the imagery line only where an address is typed, under the tenant's own name (default 'Client imagery'); the demo, with neither, shows neither",
     frag.length > 100 && l0["basemap-os"].hidden && l0["basemap-imagery"].hidden
     && !l1["basemap-os"].hidden && l1["basemap-imagery"].hidden
     && l2["basemap-os"].hidden && !l2["basemap-imagery"].hidden && l2["basemap-imagery"].textContent === "Council aerial 2025"
     && !l3["basemap-imagery"].hidden && l3["basemap-imagery"].textContent === "Client imagery"
     && l4["basemap-os"].hidden && l4["basemap-imagery"].hidden);

  // ---- the link
  // NARROWED 10 Nov 2026 (wave 2, card 14): with no basemap in the link, INITIAL_BASEMAP is the look's own; off the staff app
  // appDark() is false, so Light, as before
  const initial = (search) => new Function("location", helpers + "\nconst appDark = () => false;\n" + src.slice(src.indexOf("const INITIAL_BASEMAP = "), src.indexOf("const map = new mapboxgl.Map(")) + "\nreturn INITIAL_BASEMAP;")({ search });
  ok("⭐ 8b: the map opens on the basemap a link names, except the OS map and the tenant's imagery (they need the tenant's words): a link naming one opens on Light and switches once the words are in",
     initial("?basemap=nav-night") === M + "navigation-night-v1" && initial("?basemap=os") === M + "light-v11" && initial("?basemap=imagery") === M + "light-v11"
     && initial("") === M + "light-v11" && initial("?basemap=nope") === M + "light-v11");
  const nr = src.slice(src.indexOf("function onNetworkReady() {"), src.indexOf("renderMonthChips(); renderSheet(); sheetAria();"));
  ok("8b: once the network is in, a link naming a late basemap switches to it when the tenant's words are here and the line is shown (never to a hidden line)",
     nr.length > 100 && /const want = basemapFromKey\(new URLSearchParams\(location\.search\)\.get\('basemap'\)\);\s*if \(BASEMAP_LATE\.has\(want\) && typeof OVERLAY_READY !== 'undefined'\) OVERLAY_READY\.then\(\(\) => \{[\s\S]*?o\.value === want && !o\.hidden\);\s*if \(opt\) pickBasemap\(want\);/.test(nr));   // NARROWED 10 Nov 2026 (card 14): a basemap the link names counts as picked by hand
  ok("8b: the link names the OS map os and the imagery imagery, and both are late basemaps (os-zoomstack, client-imagery)",
     pure.BASEMAP_LINK.os === "os-zoomstack" && pure.BASEMAP_LINK.imagery === "client-imagery" && pure.BASEMAP_LATE.has("os-zoomstack") && pure.BASEMAP_LATE.has("client-imagery")
     && pure.BASEMAP_LATE.size === 2 && pure.basemapKey("os-zoomstack") === "os" && pure.basemapFromKey("imagery") === "client-imagery");

  // ---- the basemap block against a fake map: fetch first, replace only on success, the last pick wins
  const tick = () => new Promise(r => setTimeout(r, 0));
  const make = (tenant, fetchImpl) => {
    const calls = [], loads = [], errs = [], toasts = [];
    const fakeMap = { on: (e, f) => { if (e === "style.load") loads.push(f); if (e === "error") errs.push(f); }, setStyle: (s, o) => calls.push([s, o]),
                      getStyle: () => ({ layers: [] }), setLayoutProperty: () => {} };
    const sel = { value: M + "light-v11", selectedIndex: 0,
                  options: [M + "light-v11", M + "dark-v11", "os-zoomstack", "client-imagery"].map(v => ({ value: v, hidden: false })) };
    Object.defineProperty(sel, "value", { get() { return this.selectedIndex >= 0 ? this.options[this.selectedIndex].value : ""; },
                                          set(v) { this.selectedIndex = this.options.findIndex(o => o.value === v); } });
    const doc = { getElementById: () => sel, querySelectorAll: () => [] };
    let api = null, e0 = "";
    try {
      api = new Function("map", "document", "maaametOrthoStyle", "INITIAL_BASEMAP", "TENANT", "fetch", "toast", "applyLightPreset", "syncLightRow", "restyleHaulEraser", "window",
        helpers + "\n" + bm + "\nreturn { changeBasemap, BASEMAP };")(fakeMap, doc, () => ({}), M + "light-v11", tenant, fetchImpl, t => toasts.push(t), () => {}, () => {}, () => {}, { addEventListener(){} });   // NARROWED 28 Oct 2026 (8d, GL JS v3); NARROWED 10 Nov 2026 (card 14): a stand-in window (the block listens for the app's look)
    } catch (e) { e0 = String(e); }
    return { api, e0, calls, load: () => loads.forEach(f => f()), err: e => errs.forEach(f => f(e)), toasts, sel };
  };
  const good = { version: 8, sources: { os: { type: "vector", url: OSURL, maxzoom: 19 } }, layers: [{ id: "bg", type: "background" }] };
  const resp = (ok_, body, status) => Promise.resolve({ ok: ok_, status: status || (ok_ ? 200 : 401), json: () => Promise.resolve(body) });
  ASYNC_PINS.push((async () => {
    const fetched = [];
    const a = make({ os_maps_key: K }, (u) => { fetched.push(u); return resp(true, good); });
    ok("8b (sandbox): the basemap block runs with the late basemaps", !!a.api, a.e0.slice(0, 300));
    if (!a.api) return;
    a.api.changeBasemap("os-zoomstack");
    ok("⭐ 8b (sandbox): picking the OS map fetches OS's style FIRST (no setStyle yet, the basemap still the old one, the pick pending)",
       fetched.length === 1 && a.calls.length === 0 && a.api.BASEMAP.shown === M + "light-v11" && a.api.BASEMAP.pending === "os-zoomstack", JSON.stringify(fetched));
    await tick(); await tick();
    ok("⭐ 8b (sandbox): the style request carries the key and the web-map projection; a good answer is ONE setStyle, a full rebuild (diff: false), the vector tiles stopping at zoom 15 under OS's credit",
       fetched[0] === OSURL + "/resources/styles?srs=3857&key=" + K && a.calls.length === 1 && a.calls[0][1] && a.calls[0][1].diff === false
       && a.calls[0][0].sources.os.maxzoom === 15 && /^Contains OS data © Crown copyright and database right \d{4}$/.test(a.calls[0][0].sources.os.attribution), JSON.stringify(a.calls[0] || []).slice(0, 200));
    a.load();
    ok("8b (sandbox): after the style loads the OS map is the shown basemap, the old one remembered as where to go back to; picking it again calls nothing",
       a.api.BASEMAP.shown === "os-zoomstack" && a.api.BASEMAP.pending === null && a.api.BASEMAP.prev === M + "light-v11");
    a.api.changeBasemap("os-zoomstack"); await tick();
    ok("8b (sandbox): ...a second pick of the OS map while it shows fetches and calls nothing more", fetched.length === 1 && a.calls.length === 1);

    // a failure leaves the basemap alone, and says so
    const fails = [["a network failure", () => Promise.reject(new Error("offline"))],
                   ["a refusal (a bad key)", () => resp(false, {}, 401)],
                   ["an answer with no vector source", () => resp(true, { version: 8, sources: { r: { type: "raster" } }, layers: [] })],
                   ["an answer that is not a style", () => resp(true, "nope")]];
    for (const [label, impl] of fails) {
      const t = make({ os_maps_key: K }, impl);
      t.api.changeBasemap("os-zoomstack"); await tick(); await tick();
      ok("⭐ 8b (sandbox): " + label + " keeps the basemap the person had: no setStyle, nothing pending, the menu back on it, one sentence in words",
         t.calls.length === 0 && t.api.BASEMAP.shown === M + "light-v11" && t.api.BASEMAP.pending === null && t.sel.value === M + "light-v11"
         && t.toasts.length === 1 && t.toasts[0] === "That map did not load. Your basemap is unchanged.", JSON.stringify([t.calls.length, t.toasts]));
    }
    const nk = make({}, () => { throw new Error("must not fetch"); });
    nk.api.changeBasemap("os-zoomstack"); await tick(); await tick();
    ok("8b (sandbox): no key: nothing is fetched, the basemap stays, the person is told", nk.calls.length === 0 && nk.toasts.length === 1 && nk.api.BASEMAP.pending === null);

    // the last pick wins
    let release = null;
    const slow = make({ os_maps_key: K }, () => new Promise(r => { release = () => r({ ok: true, status: 200, json: () => Promise.resolve(good) }); }));
    slow.api.changeBasemap("os-zoomstack");
    slow.api.changeBasemap(M + "dark-v11");
    release(); await tick(); await tick();
    ok("⭐ 8b (sandbox): a later pick wins: Dark was picked while OS's style was on its way, so the late answer is dropped (one setStyle, Dark's) and no sentence is shown",
       slow.calls.length === 1 && slow.calls[0][0] === M + "dark-v11" && slow.api.BASEMAP.pending === M + "dark-v11" && slow.toasts.length === 0);

    // the tenant's imagery: built in the page, replaces the basemap, a missing one falls back in words
    const im = make({ imagery: { url: "https://t.example/{z}/{x}/{y}.png", credit: "© X" } }, () => { throw new Error("imagery is not fetched"); });
    im.api.changeBasemap("client-imagery"); await tick();
    ok("⭐ 8b (sandbox): the tenant's imagery is one setStyle (diff: false) of a raster style built from the typed address, with nothing fetched",
       im.calls.length === 1 && im.calls[0][1].diff === false && im.calls[0][0].sources["client-imagery"].tiles[0] === "https://t.example/{z}/{x}/{y}.png"
       && im.calls[0][0].sources["client-imagery"].attribution === "© X");
    const noim = make({}, () => Promise.resolve());
    noim.api.changeBasemap("client-imagery"); await tick();
    ok("8b (sandbox): a tenant with no imagery that is asked for it (an old link) keeps its basemap and is told", noim.calls.length === 0 && noim.toasts.length === 1 && noim.api.BASEMAP.pending === null);

    // OS refusing the tiles after the style was drawn: back to the basemap before it, once
    const t2 = make({ os_maps_key: K }, () => resp(true, good));
    t2.api.changeBasemap("os-zoomstack"); await tick(); await tick(); t2.load();
    t2.err({ error: { status: 401, url: "https://api.mapbox.com/styles/v1/x" } });
    ok("8b (sandbox): a refusal from another address is not OS's: nothing happens", t2.calls.length === 1 && t2.toasts.length === 0);
    t2.err({ error: { status: 401, url: OSURL + "/tile/6/20/31.pbf?srs=3857&key=" + K } });
    t2.err({ error: { status: 403, url: OSURL + "/tile/6/20/32.pbf?srs=3857&key=" + K } });
    ok("⭐ 8b (sandbox): OS refusing its tiles (a key without the service) puts the earlier basemap back ONCE (a rebuild, diff: false), with the sentence, however many tiles are refused",
       t2.calls.length === 2 && t2.calls[1][0] === M + "light-v11" && t2.calls[1][1].diff === false && t2.toasts.length === 1 && t2.api.BASEMAP.pending === M + "light-v11");
    // the basemap the person HAD is what a failure keeps: here the tenant's imagery, picked before the OS map
    const both = { os_maps_key: K, imagery: { url: "https://t.example/{z}/{x}/{y}.png", credit: "" } };
    const t4 = make(both, () => Promise.reject(new Error("offline")));
    t4.api.changeBasemap("client-imagery"); await tick(); t4.load();
    t4.api.changeBasemap("os-zoomstack"); await tick(); await tick();
    ok("⭐ 8b (sandbox): OS's style not coming while the imagery shows keeps the IMAGERY (not Light): no new setStyle, the menu back on the imagery, one sentence",
       t4.calls.length === 1 && t4.api.BASEMAP.shown === "client-imagery" && t4.api.BASEMAP.pending === null && t4.sel.value === "client-imagery" && t4.toasts.length === 1);
    const t5 = make(both, () => resp(true, good));
    t5.api.changeBasemap("client-imagery"); await tick(); t5.load();
    t5.api.changeBasemap("os-zoomstack"); await tick(); await tick(); t5.load();
    t5.err({ error: { status: 401, url: OSURL + "/tile/6/20/31.pbf" } });
    ok("8b (sandbox): OS refusing its tiles while it replaced the imagery puts the IMAGERY back (the basemap before it), a rebuild",
       t5.calls.length === 3 && t5.calls[2][0].sources && t5.calls[2][0].sources["client-imagery"] && t5.calls[2][1].diff === false && t5.toasts.length === 1);
    const t3 = make({ os_maps_key: K }, () => resp(true, good));
    t3.err({ error: { status: 401, url: OSURL + "/tile/6/20/31.pbf" } });
    ok("8b (sandbox): an OS refusal while the OS map is not the basemap is ignored", t3.calls.length === 0 && t3.toasts.length === 0);
  })());

  // ---- source pins
  ok("8b: the late basemaps never put the key on a screen: it is read only by osKeyedUrl / osTransformRequest and the style request, no literal key is in the page",
     !/[?&]key=[A-Za-z0-9]{20,}/.test(src) && !/(textContent|innerHTML|title|alt)\s*=\s*[^;\n]*os_maps_key/.test(src)
     && (src.match(/os_maps_key/g) || []).length === 3);   // the menu line's visibility, the request hook, the style request: nothing else reads it
  ok("8b: the OS map and the imagery are in the menu as hidden lines with their own ids, before the Estonia one; no new quick button",
     /<option value="os-zoomstack" id="basemap-os" hidden>OS map<\/option>\s*<option value="client-imagery" id="basemap-imagery" hidden>Client imagery<\/option>\s*<option value="maaamet-ortho"/.test(html)
     && (src.match(/changeTheme\(this, '/g) || []).length === 4);
  ok("8b: GL JS is 3.x now (REVERSED 28 Oct 2026, 8d); the OS style and the raster style are plain v8 styles it still draws, and neither late basemap is a Standard style",
     /mapbox-gl-js\/v3\.\d+\.\d+\/mapbox-gl\.js/.test(html) && pure.BASEMAP_LINK.os === "os-zoomstack" && pure.BASEMAP_LINK.imagery === "client-imagery");
}

// ---- 27 Oct 2026 — stockpile balances that run forward (claude/stockpile-forecast, D9 a + i): the gauges and the popup
// follow the month on screen; "forecast" or "recorded" under the figure; over capacity reaches signed-in staff only.
{
  const _as = (code.match(/function applyStockMonth\(\) \{[\s\S]*?\n    \}\n/) || [""])[0];
  ok("STOCK: the gauges follow the month on screen (or this month), from the stockpile timeline; the layer is set again only when a gauge changes step",
     _as.includes("const m = (typeof mapModeMonth === 'function' ? mapModeMonth() : null) || WARN.pilesMonth;")
     && _as.includes("p.stock_balance = e.balance_end; p.stock_over = !!e.over; p.stock_full = !!e.full;")
     && _as.includes("if (k !== p.loc_icon) { p.loc_icon = k; changed = true; }") && _as.includes("if (changed && map && map.getSource) {")
     && code.includes("try { applyStockMonth(); } catch (e) {}")
     && code.includes("WARN.pilesMonth = (j && j.current_month) || null; applyStockMonth();"));
  ok("STOCK: the popup says 'full' to the public (never a figure over the capacity) and the tonnes over to staff, with 'forecast' / 'recorded, end of <month>'",
     code.includes("h += `<p style='margin:4px 0;'><b>Stock:</b> ` + (full ? 'full' :")
     && code.includes("${over ? ` — ${Math.round(bal - cap).toLocaleString()} ${u} over capacity` : ''}")
     && code.includes("${props.stock_basis === 'forecast' ? 'forecast' : 'recorded'}, end of ${monthLabel(Number(props.stock_month))}"));
  ok("STOCK: 🔴 the map never decides staff on its own — `over` is read from the server, which sends it to staff only",
     code.includes("const over = props.stock_over === true || props.stock_over === 'true';"));
}


// ===== 28 Oct 2026 (task 8d): Mapbox GL JS v3 =====
// The engine goes from 2.14.1 to 3.33.0 on both pages (an exact version with its integrity hash, as pilot readiness phase 2 asks).
// Standard and Standard satellite are back in the menu with a Light row (day / dawn / dusk / night) shown only on them. A style
// with slots takes the page's lines in the 'middle' slot and every layer of ours keeps its colour under Standard's lighting
// (an emissive strength of 1); a classic style keeps today's beforeId. The light while Play runs is dots (the gradient re-set
// cost 60 -> 10-22 fps on v3; the dots run at 60, measured: notes\gl-v3-plan-1027.md). The staff app gets the version only.
{
  const M = "mapbox://styles/mapbox/";
  const fe = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8");
  const tagJs = (h) => (h.match(/<script src="https:\/\/api\.mapbox\.com\/mapbox-gl-js\/v([0-9.]+)\/mapbox-gl\.js"[^>]*>/) || [])[0] || "";
  const tagCss = (h) => (h.match(/<link href="https:\/\/api\.mapbox\.com\/mapbox-gl-js\/v([0-9.]+)\/mapbox-gl\.css"[^>]*>/) || [])[0] || "";
  ok("⭐ 8d: both pages load Mapbox GL JS 3.33.0 and its CSS, the same exact tags, each with a sha384 integrity hash and crossorigin=anonymous",
     tagJs(html).includes("/v3.33.0/") && tagJs(html) === tagJs(fe) && tagCss(html).includes("/v3.33.0/") && tagCss(html) === tagCss(fe)
     && /integrity="sha384-[A-Za-z0-9+\/=]{64}" crossorigin="anonymous"/.test(tagJs(html)) && /integrity="sha384-[A-Za-z0-9+\/=]{64}" crossorigin="anonymous"/.test(tagCss(html))
     && !/mapbox-gl-js\/v2\./.test(html) && !/mapbox-gl-js\/v2\./.test(fe));
  ok("8d: the staff app is the version bump only: no slot, no setConfigProperty, no emissive strength, no Standard style in it",
     !/slot:|setConfigProperty|emissive-strength|mapbox\/standard/.test(fe));

  // ---- the addLayer rule, against a fake map with and without slots
  const helpers = cut0(src, "const BASEMAP_LINK = {", "const INITIAL_BASEMAP");
  // 28 Oct 2026 (overlays-after-switch): the slice ends at the STYLE_READY gate that now sits under the wrapper (was the light preset's comment)
  const wrap = cut0(src, "    const _addLayerRaw = map.addLayer.bind(map);", "    // 28 Oct 2026 (seen on live after 8d");
  ok("8d: every addLayer of the page goes through one rule beside the map's construction", wrap.length > 200 && src.indexOf("const _addLayerRaw") > src.indexOf("const map = new mapboxgl.Map(")
     && src.indexOf("const _addLayerRaw") - src.indexOf("const map = new mapboxgl.Map(") < 600);
  const run = (slots, layers) => {
    const added = [];
    const fake = { getSlots: () => slots, getLayer: id => layers.includes(id) ? { id } : undefined, addLayer: (l, b) => { added.push([l, b]); return fake; } };
    const api = new Function("map", "TENANT", helpers + "\n" + wrap + "\nreturn map;")(fake, {});
    return { api, added };
  };
  {
    const S = run(["bottom", "middle", "top"], ["inbound-lines"]);
    S.api.addLayer({ id: "a", type: "line", source: "x", paint: { "line-color": "#000" } }, "road-label-simple");
    S.api.addLayer({ id: "b", type: "symbol", source: "x", layout: {} });
    S.api.addLayer({ id: "c", type: "circle", source: "x" }, "inbound-lines");
    S.api.addLayer({ id: "d", type: "fill", source: "x", paint: { "fill-emissive-strength": 0.4 } });
    S.api.addLayer({ id: "e", type: "line", source: "x", slot: "top" });
    const [a, b, c, d, e] = S.added;
    ok("⭐ 8d (sandbox, a style with slots): a line goes in the middle slot, its before (a basemap label the style does not list) dropped; a symbol and a circle keep no slot (on top); an own before is kept; a slot the page chose stays",
       a[0].slot === "middle" && a[1] === undefined && b[0].slot === undefined && c[0].slot === undefined && c[1] === "inbound-lines" && d[0].slot === "middle" && e[0].slot === "top",
       JSON.stringify(S.added.map(x => [x[0].id, x[0].slot, x[1]])));
    ok("⭐ 8d (sandbox): every layer of ours keeps its colour under Standard's lighting — an emissive strength of 1 on lines, fills and circles, icon and text for a symbol; one the page set itself is kept",
       a[0].paint["line-emissive-strength"] === 1 && a[0].paint["line-color"] === "#000" && c[0].paint["circle-emissive-strength"] === 1 && d[0].paint["fill-emissive-strength"] === 0.4
       && b[0].paint["icon-emissive-strength"] === 1 && b[0].paint["text-emissive-strength"] === 1);
  }
  {
    const C = run([], ["road-label-simple", "inbound-lines"]);
    C.api.addLayer({ id: "a", type: "line", source: "x" }, "road-label-simple");
    C.api.addLayer({ id: "b", type: "symbol", source: "x" });
    const [a, b] = C.added;
    ok("⭐ 8d (sandbox, a classic style): no slot is set and today's before (the first label layer) is kept, so the names still print over the lines",
       a[0].slot === undefined && a[1] === "road-label-simple" && b[0].slot === undefined && b[1] === undefined && a[0].paint["line-emissive-strength"] === 1);
  }

  // ---- the menu and the Light row
  const sel2 = (html.match(/<select id="basemap-select"[^>]*>([\s\S]*?)<\/select>/) || [])[1] || "";
  ok("8d: Standard and Standard satellite sit right after Dark in the menu, by their Mapbox URLs, and the Light row with its four buttons follows the list, hidden until Standard shows",
     /<option value="mapbox:\/\/styles\/mapbox\/dark-v11">Dark<\/option>\s*<option value="mapbox:\/\/styles\/mapbox\/standard">Standard<\/option>\s*<option value="mapbox:\/\/styles\/mapbox\/standard-satellite">Standard satellite<\/option>/.test(sel2)
     && /<div id="light-row" class="light-row" hidden>/.test(html) && ["day", "dawn", "dusk", "night"].every(k => html.includes(`data-light="${k}" onclick="setLightPreset('${k}')"`))
     && /role="group" aria-label="Light"/.test(html) && /\.light-btn\{ min-height:44px; \}/.test(html));
  const L = new Function("location", helpers + "\nreturn { LIGHT, LIGHT_PRESETS, STANDARD_STYLES, isStandard, BASEMAP_LINK };")({ search: "?light=night" });
  ok("8d: the link's &light= is read before the map is made (night here); an unknown value is day; the two Standard styles are the only ones with a light",
     L.LIGHT.preset === "night" && new Function("location", helpers + "\nreturn LIGHT.preset;")({ search: "?light=noon" }) === "day" && new Function("location", helpers + "\nreturn LIGHT.preset;")({ search: "" }) === "day"
     && L.isStandard(M + "standard") && L.isStandard(M + "standard-satellite") && !L.isStandard(M + "light-v11") && L.BASEMAP_LINK.standard === M + "standard" && L.BASEMAP_LINK["standard-satellite"] === M + "standard-satellite");
  const lightFns = cut0(src, "    function applyLightPreset() {", "    // 🔴 16 Oct 2026: pressing the basemap");
  ok("8d: the preset is set on the style (setConfigProperty basemap lightPreset) only while a Standard style shows, from style.load and from the buttons; the row hides otherwise; a change rewrites the address and the haul cut-out",
     /function applyLightPreset\(\) \{\s*if \(!isStandard\(BASEMAP\.pending \|\| BASEMAP\.shown\)\) return;\s*try \{ map\.setConfigProperty\('basemap', 'lightPreset', LIGHT\.preset\); \}/.test(lightFns)
     && /row\.hidden = !isStandard\(BASEMAP\.pending \|\| BASEMAP\.shown\)/.test(lightFns) && /function setLightPreset\(v\) \{[\s\S]*?applyLightPreset\(\); syncLightRow\(\);[\s\S]*?restyleHaulEraser[\s\S]*?scheduleViewWrite\(\);/.test(lightFns)
     && /applyLightPreset\(\); syncLightRow\(\);\s*\/\/ 28 Oct 2026 \(8d\)/.test(src));
  ok("8d: the share link carries &light= only on a Standard style and only when it is not day; the view reads it back",
     src.includes("if (v.light && v.light !== 'day' && LIGHT_PRESETS.includes(v.light)) q.set('light', v.light);")
     && src.includes("light: LIGHT_PRESETS.includes(q.get('light')) ? q.get('light') : null,")   // NARROWED 28 Oct 2026 (task 0a): + labels after it
     && src.includes("light: isStandard(BASEMAP.pending || BASEMAP.shown) ? LIGHT.preset : null,"));
  ok("8d: the two Standard styles are in BASEMAP.rebuild (a full rebuild, the last pick wins) and the haul cut-out is dark on Standard at dusk or night",
     /'mapbox:\/\/styles\/mapbox\/standard', 'mapbox:\/\/styles\/mapbox\/standard-satellite'\]\) \};/.test(src)
     && /const standardDark = typeof isStandard === 'function' && isStandard\(bm\) && typeof LIGHT !== 'undefined' && \(LIGHT\.preset === 'dusk' \|\| LIGHT\.preset === 'night'\);/.test(code));
  ok("8d: on a style with slots the 3D buildings box switches Standard's own objects (show3dObjects) and says 'from zoom 15'; a classic style keeps the composite extrusion",
     /function ensureBuildingLayer\(\) \{[\s\S]{0,400}if \(styleHasSlots\(\)\) \{\s*if \(note\) note\.hidden = true;[\s\S]{0,200}setConfigProperty\('basemap', 'show3dObjects', buildingsVisible\(\)\)[\s\S]{0,100}return true;/.test(code)
     && /function toggleBuildings\(visible\) \{[\s\S]{0,300}if \(styleHasSlots\(\)\) \{ try \{ map\.setConfigProperty\('basemap', 'show3dObjects', !!visible\); \}/.test(code)
     && code.includes("id: 'buildings-3d', type: 'fill-extrusion', source: 'composite',"));

  // ---- the light's dots
  // NARROWED 24 Nov 2026 (card 3): the ring is the darkest band blue and the radius one size on screen (the gaps are px
  // on screen at every zoom); the lanes' layer left the council list and the removal lists
  ok("8d: the flow's marks layer: one arrowhead picture with a thin dark blue outline, on its own source, quietened in the council view and removed with the forecast layers (NARROWED 24 Nov 2026; NARROWED 24 Nov 2026, 22:46 UTC (Q14, card 3b: arrowheads drifting))",
     /id: 'forecast-flow-light', type: 'symbol', source: FLOW_LIGHT_SOURCE,[\s\S]{0,400}'icon-image': FLOW_MARK_IMG/.test(code) && /g\.strokeStyle = FLOW_MARK_RING;/.test(code)
     && code.includes("const COUNCIL_QUIET_LAYERS = ['forecast-casing', 'forecast-flow-light', 'forecast-cap-badge', 'div-usual-casing', 'div-usual', 'div-usual-x', 'div-usual-ends', 'div-plate'];")   // NARROWED 26 Nov 2026 (card 5): + the usual road
    
     && (code.match(/'forecast-casing','forecast-flow-light','forecast-cap-badge','forecast-casing-hair','road-load-casing-hair'\]/g) || []).length === 2 && !/flowPulse\(|line-progress/.test(code));   /* NARROWED 28 Nov 2026 (build S1, the independent review): + the two second edges (hairlines) */
  const guide = fs.readFileSync(path.join(ROOT, "frontend", "help", "index.html"), "utf8");
  ok("8d: the user guide names Standard, Standard satellite and the Light row in a few words; the technical guide says the engine is 3.33.0",
     guide.includes("Standard (3D buildings and landmarks when zoomed in), Standard satellite,") && guide.includes("On Standard a Light row sets the time of day (Day, Dawn, Dusk, Night).")
     && fs.readFileSync(path.join(ROOT, "frontend", "help", "technical", "index.html"), "utf8").includes("Mapbox GL JS 3.33.0"));
}

// ---- 28 Oct 2026 — the overlays after a basemap switch (claude/overlays-after-switch) ----------------------------------------
// Seen on live after 8d and measured the same on a 2.14.1 copy: the eight overlays that waited for 'idle' came back one idle
// apart (zones 7 s, councils 9, abnormal 13, closures 15 on live; up to 23 s locally), and a switch while Play ran left them
// all off until Pause (the map never idles while a frame is set each tick). One gate replaces the waits.
{
  const src = html;
  const gate = cut0(src, "const STYLE_READY = { now: false };", "function styleReady() { return STYLE_READY.now; }") + "function styleReady() { return STYLE_READY.now; }";
  ok("overlays: the gate is declared by the map's construction — set on every style.load (registered first), cleared by a setStyle wrapper",
     gate.includes("map.on('style.load', () => { STYLE_READY.now = true; });")
     && gate.includes("map.setStyle = function (...a) { STYLE_READY.now = false; return _setStyleRaw(...a); };")
     && src.indexOf("const STYLE_READY = { now: false };") > src.indexOf("const map = new mapboxgl.Map({")
     && src.indexOf("const STYLE_READY = { now: false };") > src.indexOf("const _addLayerRaw = map.addLayer.bind(map);")
     && src.indexOf("const STYLE_READY = { now: false };") - src.indexOf("const map = new mapboxgl.Map(") < 3000
     && src.indexOf("map.on('style.load', () => { STYLE_READY.now = true; });") < src.indexOf("map.on('style.load', async () => {"));
  const gated = ['ensureZoneLayers', 'ensureAreaLayers', 'ensureRestrictionLayers', 'ensureLimitLayers', 'ensureCommunityLayers',
                 'ensureCollisionLayers', 'ensureAbnormalLayers', 'ensureAbnormalPublicLayers'];
  const missing = gated.filter(fn => {
    const body = cut0(src, "function " + fn + "(", "\n    }\n");
    return !/if\s*\(\s*!styleReady\(\)\s*\)\s*return;/.test(body);
  });
  ok("overlays: all eight re-adds gate on styleReady() — zones, councils, closures, limits, community, collisions, abnormal, public abnormal",
     missing.length === 0, JSON.stringify(missing));
  ok("overlays: no overlay waits for 'idle' anywhere in the page, and nothing defers to 'style.load'",
     !src.includes("once('idle'") && !/\.once\(\s*['"]style\.load['"]/.test(src));
  ok("overlays: the style.load handler still re-adds every gated overlay whose data is in (so a call that found the gate shut is not lost)",
     ["if (ZONES.loaded) ensureZoneLayers(); else loadZones();",
      "if (AREAS.data) { AREAS.drawn = ''; ensureAreaLayers(); renderAreas(); } else refreshAreas();",
      "if (typeof COMM !== 'undefined' && COMM.data) ensureCommunityLayers();",
      "if (typeof COLL !== 'undefined' && COLL.data) ensureCollisionLayers();",
      "if (typeof ABN !== 'undefined' && ABN.data) ensureAbnormalLayers();",
      "if (typeof ABP !== 'undefined' && ABP.data) ensureAbnormalPublicLayers();",
      "if (RESTR.data) ensureRestrictionLayers(); else loadRestrictions();",
      "if (LIM.data) ensureLimitLayers(); else loadLimits();"].every(t => src.includes(t)));
  // the gate's semantics, run against a fake map
  let G = null, gerr = '';
  try {
    const H = {};
    const map = { on: (ev, fn) => { (H[ev] = H[ev] || []).push(fn); }, setStyle: () => 'raw' };
    G = new Function("map", gate.replace(/^\s*\/\/.*$/mg, "") + "\nreturn { styleReady, fire: () => (H => {})(), map };")(map);
    const fire = ev => (H[ev] || []).forEach(fn => fn());
    const before = G.styleReady();
    fire('style.load'); const afterLoad = G.styleReady();
    const r = map.setStyle('x'); const afterSet = G.styleReady();
    fire('style.load'); const afterSecond = G.styleReady();
    ok("overlays (sandbox): the gate is shut before the first style.load, open after it, shut again by setStyle (which still runs) and open on the next style.load",
       before === false && afterLoad === true && r === 'raw' && afterSet === false && afterSecond === true,
       JSON.stringify({ before, afterLoad, r, afterSet, afterSecond }));
  } catch (e) { gerr = String(e && e.stack || e); ok("overlays (sandbox): the gate runs against a fake map", false, gerr.slice(0, 300)); }
}

// ---- 28 Oct 2026 (the user: no supplier names on screens): the hidden Estonian option reads "Estonia aerial photo" ----
{
  const sel = (html.match(/<select id="basemap-select"[^>]*>([\s\S]*?)<\/select>/) || [])[1] || "";
  const labels = [...sel.matchAll(/<option [^>]*>([^<]*)<\/option>/g)].map(m => m[1]);
  ok("⭐ BASEMAP WORDS: no Basemap menu name says Mapbox or Maa-amet; the Estonian option reads 'Estonia aerial photo'",
     labels.length === 13 && labels.every(l => !/Mapbox|Maa-amet|orthophoto/i.test(l))
     && /<option value="maaamet-ortho" id="basemap-maaamet" hidden>Estonia aerial photo<\/option>/.test(html), labels.join(" | "));
  ok("...the Land Board's credit stays on the map layer", /attribution: 'Orthophoto: Estonian Land Board \(Maa-amet\)'/.test(html));
}

// ---- 28 Oct 2026 (John, task 0a; notes/map-panel-mockup-1028, "yes, as recommended"): the control panel — the rail option off,
//      fewer words (the detail in the user guide §8), the credits on the map, one Labels switch (Off · Few · All) and one label style
{
  ok("⭐ 0a: a row the page hides stays hidden (.control-item's display:flex beat the hidden attribute: the rail row showed on every tenant)",
     html.includes(".sidebar .control-item[hidden]{ display:none; }"));
  ok("0a card 2: the Overlays notes are gone from the panel (survey note, package edges, chainage ticks, gate zooms, the zones' dimmed-row line as a row)",
     !html.includes("Package edges · ticks from zoom 11") && !html.includes("10 km ticks at corridor zoom") && !html.includes("from zoom 10 · hollow = deactivated")
     && !html.includes('<span style="font-size:14px;color:var(--note);">A dimmed row has none in force this month.</span>')
     && html.includes('aria-controls="info-zones"'));
  ok("0a card 2: Alternative routes carries its count beside the label, no sentence",
     // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128), Q5: the row is named "An alternative, not in use"
     html.includes('An alternative, not in use <span class="lim-n" id="alts-note"></span>') && !code.includes("other ways the routes could go"));
  ok("0a card 2: the staff groups — one 'Staff layers' heading, a count and an 'i' on each row, no credit line in the panel",
     html.includes("<h3>Staff layers</h3>") && /id="community-count"/.test(html) && /id="collision-count"/.test(html) && /id="abnormal-count"/.test(html)
     && !/id="community-attribution"|id="collision-attribution"/.test(html) && !/Show community considerations|Show collision history|Show abnormal loads/.test(html)
     && /<div class="info-pop" id="info-collisions" hidden><p id="collision-when">/.test(html));
  ok("0a card 2: the visitors' abnormal loads — one short line ('1 this month · 8–12 Mar 2027'), the explanation behind the 'i'",
     /<div class="info-pop" id="info-abnormal-public" hidden>/.test(html) && code.includes("'None this month'"));
  ok("0a card 2: the flow key's row says it ('Direction of travel'); its paragraph is behind an 'i' that stays open across a rebuild (NARROWED 24 Nov 2026, Q14: was the title 'Movements a day, each way')",
     code.includes("'<span>Direction of travel</span>'") && code.includes("const was = document.getElementById('info-flow'), open = !!(was && !was.hidden);"));
  ok("⭐ 0a card 3: the road closures' provider is on the map's credit line (the source's attribution), not printed in the panel",
     /addSource\('restrictions-source', \{ type:'geojson', data: RESTR\.data,\s*attribution: \(RESTR\.provider && RESTR\.provider\.name\) \|\| '' \}\)/.test(code)
     && !code.includes("'Source: ' + cat.provider.name"));
  ok("0a card 3: the lorry limits' panel note is one caveat, no supplier names (their credit is the sources' attribution)",
     code.includes("if (note) note.textContent = 'Not every limit is mapped: check the sign on site.';") && /withAttr\(\{ type: 'geojson', data: pts/.test(code));
  ok("0a card 6: a white strip at the top of the panel stays put, so a scrolled row passes under it, not under the floating button",
     /\.sidebar \.panel-top\{ flex:none; position:sticky; top:-20px; z-index:2; height:64px; margin:-20px -18px 0; background:var\(--surface\); \}/.test(html)   /* NARROWED 10 Nov 2026 (wave 2, card 14): the white surface and dark text are tokens (--surface #FFFFFF, --navy-deep #1F2024 in :root, the same colours), so the staff app's Dark look can reach the embedded map */
     && html.includes('<div class="panel-top" aria-hidden="true"></div>'));

  // ---- the Labels switch
  ok("⭐ 0a card 4: a Labels group under Heat map — Off · Few · All radios, Few the default (from the link), an 'i' that says what each does",
     code.includes('<div class="heat-group labels-group" role="radiogroup" aria-labelledby="labels-label">')
     && ["off", "few", "all"].every(m => code.includes(`id="labels-${m}" onchange="setLabels('${m}')"`))
     // NARROWED 24 Nov 2026 (the route lines mockup, Q6): the figures on the roads are drawn under All only
     && code.includes("Off hides the names on the map. Few shows the sites. All shows every name and the figures on the roads.")
     && /return LABEL_MODES\.includes\(v\) \? v : 'few';/.test(code));
  ok("0a card 4: the share link carries &labels=off|all only (Few writes nothing); the view reads it back and applies it",
     code.includes("if (v.labels === 'off' || v.labels === 'all') q.set('labels', v.labels);")
     && /labels: \/\^\(off\|few\|all\)\$\/\.test\(q\.get\('labels'\) \|\| ''\) \? q\.get\('labels'\) : null/.test(code)
     && code.includes("labels: (typeof LABELS !== 'undefined') ? LABELS.mode : null"));
  ok("⭐ 0a card 5: the site NAMES are a layer (they were never drawn), filtered and shown with their marks; the marks make room for names",
     /id: 'location-names', type: 'symbol', source: 'routes-source'/.test(code)
     && /map\.setFilter\('location-names', \['all', \['==', \['get', 'type'\], 'Node'\], \['in', \['get', 'loc_kind'\], \['literal', visibleLocKinds\(\)\]\]\]\);/.test(code)
     && /'icon-allow-overlap': true, 'icon-ignore-placement': false,/.test(code)
     // NARROWED 24 Nov 2026 (Q14, card 3b): ONE layer may ignore placement, the flow's arrowheads, so they never push a name away
     && (code.match(/'icon-ignore-placement': true/g) || []).length === 1 && /id: 'forecast-flow-light', type: 'symbol'[\s\S]{0,400}'icon-ignore-placement': true/.test(code));
  ok("0a: a layer already done carries a marker that draws nothing (text-translate-anchor 'map', its default) beside its signature; a re-added layer has none, so it is done again",
     code.includes("if (!force && LABELS.done.get(id) === sig && map.getPaintProperty(id, 'text-translate-anchor') === 'map') return;")
     && code.includes("map.setPaintProperty(id, 'text-translate-anchor', 'map');") && !/new WeakMap/.test(code.slice(code.indexOf("const LABEL_MODES"), code.indexOf("function syncLabelsSwitch"))));
  ok("0a: raiseMarks applies the labels to any label layer just (re)made; a dark ground (the light preset too) re-applies them",
     /function raiseMarks\(\) \{\s*if \(!map \|\| !map\.getStyle\) return;\s*if \(typeof applyLabels === 'function'\) applyLabels\(\);/.test(code)
     && /function setLightPreset\(v\) \{[\s\S]{0,400}applyLabels\(\)/.test(code));

  // sandbox: the engine against a fake map
  const a = src.indexOf("    const LABEL_MODES = ['off', 'few', 'all'];"), b = src.indexOf("    function syncLabelsSwitch() {");
  let L = null, err = "";
  const layers = {};
  const mkLayer = (id, tf) => (layers[id] = { id, min: 0, layout: { 'text-field': tf }, paint: {} });
  ["location-names", "zone-label", "temp-haul-label", "site-gates-label", "ws-boundary-labels", "zone-limit", "limit-signs", "road-load-labels", "area-label"]
    .forEach(id => mkLayer(id, ['get', 'name']));
  layers['limit-signs'].layout['text-field'] = ['step', ['zoom'], '', 14, ['get', '_label']];
  const fmap = { getLayer: id => layers[id], setLayerZoomRange: (id, mn) => { layers[id].min = mn; },
                 setLayoutProperty: (id, k, v) => { layers[id].layout[k] = v; }, getLayoutProperty: (id, k) => layers[id].layout[k],
                 setPaintProperty: (id, k, v) => { layers[id].paint[k] = v; }, getPaintProperty: (id, k) => layers[id].paint[k] };
  const BASEMAP = { shown: 'mapbox://styles/mapbox/light-v11', pending: null }, LIGHT = { preset: 'day' };
  try {
    L = new Function("map", "location", "BASEMAP", "LIGHT", "isStandard", "BASEMAP_IMG", "BASEMAP_OS", "console",
      src.slice(a, b) + "\nreturn { LABELS, LABEL_RULES, applyLabels, labelsDark };")(
      fmap, { search: "" }, BASEMAP, LIGHT, u => /standard/.test(u), 'client-imagery', 'os-zoomstack', { warn() {} });
  } catch (e) { err = e.message; }
  ok("⭐ 0a (sandbox): the labels engine runs against a fake map", !!L, err);
  if (L) {
    L.applyLabels();
    ok("⭐ 0a (sandbox): Few — sites from 11, short zone names from 12, haul names from 13 without the gates' access roads, gates from 14, no work-section marks; the figures and the limit box stay",
       layers['location-names'].min === 11 && layers['zone-label'].min === 12 && layers['temp-haul-label'].min === 13 && layers['site-gates-label'].min === 14
       // NARROWED 24 Nov 2026 (Q6, card 4): the stretches' badges are drawn under "All" only (Few: never, 24)
       && layers['ws-boundary-labels'].min === 24 && layers['road-load-labels'].min === 24 && layers['zone-limit'].min === 9 && layers['area-label'].min === 0
       && JSON.stringify(layers['zone-label'].layout['text-field']).includes('index-of')
       && JSON.stringify(layers['temp-haul-label'].layout['text-field']) === JSON.stringify(['case', ['coalesce', ['get', 'access_road'], false], '', ['get', 'name']]));
    ok("⭐ 0a (sandbox): the one name style — 13 px semibold, ink on a soft white halo, sorted site > zone > haul > gate",
       layers['location-names'].layout['text-size'] === 13 && JSON.stringify(layers['location-names'].layout['text-font']).includes('Open Sans Semibold')
       && layers['location-names'].paint['text-color'] === '#1F2024' && layers['location-names'].paint['text-halo-color'] === '#FFFFFF'
       && layers['location-names'].paint['text-halo-width'] === 1.75 && layers['location-names'].paint['text-halo-blur'] === 0.5
       && layers['location-names'].layout['symbol-sort-key'] === 1 && layers['site-gates-label'].layout['symbol-sort-key'] === 4
       && layers['location-names'].layout['text-max-width'] === 10);
    L.LABELS.mode = 'off'; L.applyLabels(true);
    ok("⭐ 0a (sandbox): Off — every label of ours at a zoom no map reaches; the lorry-limit signs stay but lose their words",
       ['location-names', 'zone-label', 'temp-haul-label', 'site-gates-label', 'zone-limit', 'road-load-labels', 'area-label'].every(id => layers[id].min === 24)
       && layers['limit-signs'].min === 13 && layers['limit-signs'].layout['text-field'] === '');
    L.LABELS.mode = 'all'; L.applyLabels(true);
    ok("0a (sandbox): All — the old zooms, the full zone name, the access roads named from 15, the work-section marks back, the signs' words back",
       layers['zone-label'].min === 10 && JSON.stringify(layers['zone-label'].layout['text-field']) === JSON.stringify(['get', 'name'])
       && JSON.stringify(layers['temp-haul-label'].layout['text-field']).includes('"step"') && layers['ws-boundary-labels'].min === 11
       && JSON.stringify(layers['limit-signs'].layout['text-field']).includes('_label'));
    BASEMAP.shown = 'mapbox://styles/mapbox/dark-v11'; L.applyLabels();
    ok("⭐ 0a (sandbox): a dark ground turns the names near-white on a near-black halo (Dark, the aerial styles, Standard at night); light is ink on white",
       layers['location-names'].paint['text-color'] === '#F5F5F4' && layers['location-names'].paint['text-halo-color'] === 'rgba(18,19,22,0.92)'
       && (BASEMAP.shown = 'mapbox://styles/mapbox/satellite-streets-v12', L.labelsDark()) && (BASEMAP.shown = 'mapbox://styles/mapbox/standard', !L.labelsDark())
       && (LIGHT.preset = 'night', L.labelsDark()) && (BASEMAP.shown = 'mapbox://styles/mapbox/streets-v12', !L.labelsDark()));
    L.applyLabels(); const before = JSON.stringify(layers['zone-label']); layers['zone-label'].layout['text-size'] = 11; L.applyLabels();
    ok("0a (sandbox): a second pass with nothing changed skips a done layer (the marker and the signature match)", layers['zone-label'].layout['text-size'] === 11 && before.includes('text-translate-anchor'));
    layers['zone-label'].paint = {}; L.applyLabels();
    ok("0a (sandbox): ...and a layer re-added by a basemap switch (no marker) is styled again", layers['zone-label'].layout['text-size'] === 13);
    BASEMAP.shown = 'os-zoomstack'; LIGHT.preset = 'day'; delete layers['location-names'].layout['text-font']; L.applyLabels(true);
    ok("0a (sandbox): on the OS map the names keep OS's own font", !('text-font' in layers['location-names'].layout));
  }
  // ---- 28 Oct 2026 (task 0c): a dated zone's diversion, drawn in its months only (mockup card 4) ----------------------
  {
    const a = src.indexOf("const DIV = { orig: new Map()"), b = src.indexOf("function renderMonthFrame(m){");
    ok("⭐ 0c: the map holds a diversion swap before renderMonthFrame", a > 0 && b > a);
    const D = new Function(/* 28 Nov 2026 (build S1): the new end-bar and plate helpers stubbed */ "function rlBearing(){ return 0; } function rlPlates(){} var BADGE_FONT = ['Open Sans Bold']; var LABEL_FONT = ['Open Sans Semibold']; function labelAnchor(){ return undefined; } function divAmber(){ return '#D97706'; } function rlMonthBlue(){ return '#0051C4'; } function netDark(){ return false; } function heatEdgeColour(){ return '#FFFFFF'; }\n" + src.slice(a, b) + "\nreturn { DIV, applyDiversions, divWhen };")();
    const main = [[0, 0], [1, 0], [2, 0]], way = [[0, 0], [1, 1], [2, 0]];
    const fc = { type: "FeatureCollection", features: [
      { type: "Feature", properties: { type: "Inbound Highway", route_id: "R1", leg: "loaded", distance_km: 7 }, geometry: { type: "LineString", coordinates: main } },
      { type: "Feature", properties: { type: "Outbound Highway", route_id: "R1", leg: "return", distance_km: 7 }, geometry: { type: "LineString", coordinates: main.slice().reverse() } },
      { type: "Feature", properties: { type: "Inbound Haul", route_id: "R1" }, geometry: { type: "LineString", coordinates: [[0, 0], [0.1, 0]] } },
      { type: "Feature", properties: { type: "Diversion", route_id: "R1", leg: "loaded", months: [24], periods: [{ from: "2027-12-01", to: "2027-12-31" }],
        because: ["Christmas trading"], distance_km: 8 }, geometry: { type: "LineString", coordinates: way } },
    ] };
    ok("0c: a month the diversion does not cover changes nothing", D.applyDiversions(23, fc) === false
       && fc.features[0].geometry.coordinates === main);
    const ch = D.applyDiversions(24, fc);
    ok("⭐ 0c: in its month the laden leg takes the diversion's line and length, with its dates and why for the card",
       ch === true && fc.features[0].geometry.coordinates === way && fc.features[0].properties.distance_km === 8
       && fc.features[0].properties.div_when === "1–31 Dec 2027" && fc.features[0].properties.div_because === "Christmas trading"
       && fc.features[0].properties.div_main_km === 7);
    ok("0c: ...the empty leg, not diverted, keeps the main line", fc.features[1].geometry.coordinates.length === 3
       && fc.features[1].geometry.coordinates[0][0] === 2);
    ok("0c: ...and the diverted leg's haul-road dots are hidden (they sit on the main line)", fc.features[2].geometry.coordinates.length === 0);
    ok("0c: the flow lanes are rebuilt when a leg changed (DIV.rev moved)", D.DIV.rev === 1);
    const back = D.applyDiversions(25, fc);
    ok("⭐ 0c: the month after, back to the main line, its length and its dots", back === true && fc.features[0].geometry.coordinates === main
       && fc.features[0].properties.distance_km === 7 && !("div_when" in fc.features[0].properties) && fc.features[2].geometry.coordinates.length === 2);
    D.applyDiversions(24, fc);
    ok("0c: no month on screen (the bar shut) is the main line too", D.applyDiversions(null, fc) === true && fc.features[0].geometry.coordinates === main);
    ok("0c: divWhen words: a month, a span, open ends", D.divWhen("2029-06-01", "2029-10-31") === "1 Jun – 31 Oct 2029"
       && D.divWhen("2026-10-05", "2027-12-17") === "5 Oct 2026 – 17 Dec 2027" && D.divWhen("2026-10-05", null) === "from 5 Oct 2026");
    ok("🔴 0c: no layer draws a 'Diversion' feature of its own (the layers filter by type)",
       !/\['get', 'type'\], 'Diversion'/.test(src) && src.includes("if(applyDiversions(m, data)) changed=true;"));
    ok("0c: closing the bar puts the main lines back, and the route card says the diversion first",
       src.includes("applyDiversions(null, d);") && src.includes("if (rp.div_when) rows.unshift(['Diverted ' + rp.div_when"));
    ok("0c: the flow lanes key on DIV.rev", src.includes("FLOW.divRev !== divRev"));
  }
  // ---- 29 Oct 2026: the soft amber edge where a route goes round a closure (mockup diversion-highlight-1029, B) ----
  {
    const a = src.indexOf("const DIV_EDGE = {"), b = src.indexOf("function renderMonthFrame(m){");
    ok("⭐ edge: the amber edge code sits beside the diversion swap, before renderMonthFrame", a > 0 && b > a);
    // NARROWED 24 Nov 2026 (card 5): the stub counts the EDGE's own source (the usual road has a source of its own now),
    // and records the gap; the forecast casing exists so the usual road's layers can go under it
    let sent = 0; const added = [];
    const map = { getSource: (id) => ({ setData: () => { if (id === 'diversion-edge-source') sent++; } }), getLayer: (id) => id === 'forecast-layer' || id === 'forecast-casing', addSource: () => {},
                  addLayer: (l, before) => added.push([l.id, before, l.paint['line-width'], l.paint['line-color'], l.paint['line-gap-width'], l.layout && l.layout['line-cap']]) };
    let legend = 0;
    const E = new Function("map", "DIV", "forecastLayerFilter", "FORECAST_CASING_WIDTH", "FORECAST_LINE_WIDTH", "CONFIG", "renderFlowLegend",
      /* 28 Nov 2026 (build S1): the new end-bar and plate helpers stubbed */ "function rlBearing(){ return 0; } function rlPlates(){} var BADGE_FONT = ['Open Sans Bold']; var LABEL_FONT = ['Open Sans Semibold']; function labelAnchor(){ return undefined; } function divAmber(){ return '#D97706'; } function rlMonthBlue(){ return '#0051C4'; } function netDark(){ return false; } function heatEdgeColour(){ return '#FFFFFF'; }\n" + src.slice(a, b) + "\nreturn { DIV_EDGE, divOffPieces, updateDiversionEdge, ensureDiversionEdge };")(
      map, { orig: new Map() }, () => ['all'], 8.5, 6, { COLORS: { forecast: '#3B6FE0' } }, () => { legend++; });
    // a main line along lat 52.5 and a diversion that leaves it between lon -0.96 and -0.94 (a 0.01 deg hump, ~1.1 km)
    const mainL = []; for (let i = 0; i <= 20; i++) mainL.push([-1.0 + i * 0.005, 52.5]);
    const divL = mainL.map(c => [c[0], (c[0] > -0.961 && c[0] < -0.939) ? 52.51 : 52.5]);
    const pcs = E.divOffPieces(divL, mainL);
    ok("⭐ edge: only the stretch off the usual road is edged — one piece, from where it leaves to where it rejoins",
       pcs.length === 1 && pcs[0][0][1] === 52.5 && pcs[0][pcs[0].length - 1][1] === 52.5
       && pcs[0].slice(1, -1).every(c => c[1] === 52.51), JSON.stringify(pcs));
    ok("edge: a diversion that never leaves its road has no piece", E.divOffPieces(mainL, mainL).length === 0);
    const DIVm = new Map([["R1|Inbound Highway", { coords: mainL }]]);
    const E2 = new Function("map", "DIV", "forecastLayerFilter", "FORECAST_CASING_WIDTH", "FORECAST_LINE_WIDTH", "CONFIG", "renderFlowLegend",
      /* 28 Nov 2026 (build S1): the new end-bar and plate helpers stubbed */ "function rlBearing(){ return 0; } function rlPlates(){} var BADGE_FONT = ['Open Sans Bold']; var LABEL_FONT = ['Open Sans Semibold']; function labelAnchor(){ return undefined; } function divAmber(){ return '#D97706'; } function rlMonthBlue(){ return '#0051C4'; } function netDark(){ return false; } function heatEdgeColour(){ return '#FFFFFF'; }\n" + src.slice(a, b) + "\nreturn { DIV_EDGE, updateDiversionEdge, ensureDiversionEdge };")(
      map, { orig: DIVm }, () => ['all'], 8.5, 6, { COLORS: { forecast: '#3B6FE0' } }, () => { legend++; });
    const fc = { features: [{ type: 'Feature', properties: { type: 'Inbound Highway', route_id: 'R1', div_when: '1–31 Dec 2027', is_forecast: true },
                              geometry: { type: 'LineString', coordinates: divL } }] };
    sent = 0; legend = 0;
    E2.updateDiversionEdge(fc);
    ok("⭐ edge: a diverted leg gives its pieces the leg's type, route and is_forecast (so the overlay filter applies)",
       E2.DIV_EDGE.fc.features.length === 1 && E2.DIV_EDGE.fc.features[0].properties.type === 'Inbound Highway'
       && E2.DIV_EDGE.fc.features[0].properties.route_id === 'R1' && E2.DIV_EDGE.fc.features[0].properties.is_forecast === true
       && sent === 1 && legend === 1);
    E2.updateDiversionEdge(fc);
    ok("edge: the same month again sends nothing (no source push on every tick)", sent === 1);
    E2.updateDiversionEdge({ features: [] });
    ok("edge: a month with no diversion clears the edge once", sent === 2 && E2.DIV_EDGE.fc.features.length === 0);
    E2.ensureDiversionEdge();
    // NARROWED 24 Nov 2026 (card 5): two amber rails OUTSIDE the line (line-gap-width = the one line width, 25 Nov), 3 px a
    // side, added at the line and then lifted over the lines (placeDiversionEdge); the usual road's three layers go UNDER
    // the forecast casing. NARROWED 25 Nov 2026 (John, "Keep 4 px"): the rail is sized from the line and its casing, 1.7 px
    // of amber beyond the casing (here the sandbox's 6 on 8.5: 2.95 px), never a written 3
    const ed = added.find(x => x[0] === 'diversion-edge');
    ok("⭐ edge: two amber rails outside the line (a gap the line's width), 1.7 px beyond the casing a side, round caps; the usual road under the forecast casing",
       // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128), Q12: the way round's amber #D97706 (#FBBF24 on a dark ground), divAmber()
       !!ed && ed[1] === 'forecast-layer' && Math.abs(ed[2] - ((8.5 - 6) / 2 + 1.7)) < 1e-9 && ed[3] === '#D97706'
       && ed[4] === 6 && ed[5] === 'round'
       && ['div-usual-casing', 'div-usual', 'div-usual-x'].every(id => (added.find(x => x[0] === id) || [])[1] === 'forecast-casing'), added);
    ok("edge: the legend line, only in a month with a diversion, and the edge rides with the overlay (added, filtered, removed)",
       // NARROWED 24 Nov 2026 (card 5): reworded "The way round a closure", in divLegendRows
       src.includes("(edge ? '<div class=\"ml-row\" id=\"div-legend\">' + divEdgeSample() + 'The way round a closure</div>' : '')")
       && src.includes("if (typeof ensureDiversionEdge === 'function') ensureDiversionEdge();")
       && src.includes("updateDiversionEdge(data);      // 29 Oct 2026"));
    ok("🔴 edge: no dotted line anywhere in it (the user's rule)", !/line-dasharray/.test(src.slice(a, b)));
  }
  const net = fs.readFileSync(path.join(ROOT, "backend", "network.py"), "utf8");
  ok("0a: the map data marks a gate's own access road (access_road), so Few can leave its name off",
     net.includes('"access_road": z["id"] in access,') && /SELECT access_zone_id FROM location_gates WHERE tenant_id = \? AND access_zone_id IS NOT NULL/.test(net));
}

// ---- 28 Oct 2026 (John: "on a phone we need an option to select full screen for the map, as the top banner and the bottom
//      forecast section take up too much space"; notes/map-phone-fullscreen-mockup-1028, "yes, as recommended") ----
{
  ok("⭐ FULL: a ⤢ button and a floating strip (Play, the month and its figure, ⤡) exist, hidden above the phone width",
     html.includes('<button type="button" id="m-full-btn" onclick="enterMapFull()" aria-label="Full screen map" title="Full screen map"></button>')
     && html.includes('<div id="m-full-strip" role="group" aria-label="Full screen map" hidden>')
     && html.includes('<button type="button" class="m-play" id="m-full-play" onclick="toggleTimeline()" aria-label="Play" aria-pressed="false">&#9654;</button>')
     && html.includes('<button type="button" id="m-full-exit" onclick="exitMapFull()" aria-label="Leave full screen" title="Leave full screen"></button>')
     && html.includes('#m-full-btn::before{ content:"\\2922"; content:"\\2922" / ""; } #m-full-exit::before{ content:"\\2921"; content:"\\2921" / ""; }')
     && html.includes("#m-full-btn, #m-full-strip, #btn-guide-sheet{ display:none; }"));
  ok("⭐ FULL: full screen hides the sheet, Layers, ⤢ and the tips; the demo notice stays (as a pill at the top centre); a route's card still opens",
     /body\.map-full #m-sheet, body\.map-full #m-layers-btn, body\.map-full #m-full-btn, body\.map-full \.guide-strip,\s*body\.map-full \.guide-tip\{ display:none !important; \}/.test(html)
     && !/body\.map-full[^{]*#demo-notice\{[^}]*display:none/.test(html)
     && html.includes("body.map-full.map-full-card #m-sheet{ display:flex !important; z-index:31; }")
     && code.includes("if (typeof MAPFULL !== 'undefined' && MAPFULL.on) document.body.classList.toggle('map-full-card', state !== 'peek');"));
  ok("FULL: entering pushes a history entry and asks the browser for its own full screen (caught where refused); leaving undoes both",
     /function enterMapFull\(\) \{[\s\S]{0,900}history\.pushState\(\{ wayscopeMapFull: 1 \}, ''\)[\s\S]{0,300}el\.requestFullscreen \? el\.requestFullscreen\(\) : \(el\.webkitRequestFullscreen/.test(code)
     && /function exitMapFull\(fromHistory\) \{[\s\S]{0,700}document\.exitFullscreen\(\)[\s\S]{0,400}if \(MAPFULL\.pushed && !fromHistory\) \{ MAPFULL\.pushed = false; try \{ history\.back\(\); \}/.test(code));
  ok("⭐ FULL: the ways out — Back (popstate), the browser leaving its full screen, Esc, and the window growing past a phone",
     code.includes("window.addEventListener('popstate', () => { if (MAPFULL.on) { MAPFULL.pushed = false; exitMapFull(true); } });")
     && code.includes("if (MAPFULL.on && MAPFULL.fs) exitMapFull();")
     && code.includes("if (typeof MAPFULL !== 'undefined' && MAPFULL.on && !document.body.classList.contains('map-full-card')) { exitMapFull(); return; }")
     && code.includes("window.addEventListener('resize', () => { if (MAPFULL.on && !isPhoneShell()) exitMapFull(); });"));
  ok("FULL: the strip follows the month (renderSheet → renderFullStrip) and Play's state (syncPlayButtons does both buttons); Mapbox's credits ride above it",
     code.includes("if (typeof MAPFULL !== 'undefined' && MAPFULL.on) renderFullStrip();") && code.includes("['m-play', 'm-full-play'].forEach(id => {")
     && code.includes("const h = (sh && isPhoneShell()) ? (full ? 72 : Math.round(sh.offsetHeight || 0)) : 0;")
     && !/wayscopeMapFull|map-full/.test(code.slice(code.indexOf("function encodeView("), code.indexOf("function decodeView("))));
  ok("FULL card 2: on a phone the demo notice is a pill between Layers and ⤢ (nothing moves down for it: --notice-h 0) and the Guide is in the Layers sheet",
     html.includes("body.has-demo-notice #demo-notice{ left:122px; right:60px; top:14px; transform:none;")
     && code.includes("if (typeof isPhoneShell === 'function' && isPhoneShell()) { document.body.style.setProperty('--notice-h', '0px'); return; }")
     && html.includes('<button type="button" class="btn btn-ghost" id="btn-guide-sheet" hidden onclick="closeLayersSheet(); guideStart();">Guide</button>')
     && code.includes("const gs = document.getElementById('btn-guide-sheet'); if (gs) gs.hidden = false;"));
  ok("⭐ FULL card 2: folded, the sheet is one line (the month alone, then 'a day', 'vehicles'); the conditions pill waits in the opened sheet, a red dot on the handle",
     html.includes('#m-sheet[data-state="peek"] .m-peek{ flex-wrap:nowrap; align-items:baseline; gap:4px 12px; }')
     && html.includes('#m-sheet[data-state="peek"] .m-cond{ display:none; }') && html.includes(".m-handle.has-cond::after{")
     && code.includes("set('m-month', TL.on ? (SHEET.state === 'peek' ? monthLabel(TL.month) : (barHead() || monthLabel(TL.month))) :")
     && code.includes("if (hd && hd.classList) hd.classList.toggle('has-cond', !!s);"));
  ok("FULL card 2: the phone's month row scrolls to the month on screen, Play pinned at its left end",
     code.includes("row.scrollLeft += (c.left - r.left) - (row.clientWidth - c.width) / 2;") && html.includes(".m-chips-row .m-play{ position:sticky; left:0; z-index:1;"));
  const g = fs.readFileSync(path.join(ROOT, "frontend", "help", "index.html"), "utf8");
  ok("FULL: the user guide says how the phone map works — Layers (with the Guide), the one-line sheet and its red dot, ⤢ full screen and the ways out",
     g.includes("<strong>⤢ Full screen</strong> shows the map alone") && g.includes("<strong>⤡</strong>, the phone's Back or Esc leaves.")
     && g.includes("on an iPhone Safari keeps its bar") && !g.includes("On a phone the panel is closed by default; the ☰ button opens it."));
}

{ // ---- 29 Oct 2026 (task 3c): the holding areas on the public map — the place, the chevrons, the card, the legend ------
  const hc = code.slice(code.indexOf("const HOLD_CHEV = {"), code.indexOf("function renderMonthFrame(m){"));
  ok("⭐ HOLD: 'Holding' is a location kind with its own fill, mapped from the type 'Holding area', labelled 'Holding area' in the panel",
     hc.length > 500 && /const LOC_KINDS = \['Quarry', 'Port', 'Compound', 'Site', 'Railhead', 'Stockpile', 'Holding', 'Other'\]/.test(code)
     && code.includes("Holding:   '#1D4ED8',") && code.includes("if (/^holding( area)?$/i.test(s)) return 'Holding';")
     && code.includes("const LOC_LABEL = { Holding: 'Holding area' };") && code.includes("`${LOC_LABEL[k] || k}${note[k] ?"));
  ok("HOLD: the mark is a square with a white H (three white bars), drawn like the other marks (locGlyph), never a DOM marker",
     code.includes("kind === 'Compound' || kind === 'Railhead' || kind === 'Holding'")
     && (code.slice(code.indexOf("} else if (kind === 'Holding') {"), code.indexOf("} else if (kind === 'Site') {")).match(/g\.fillRect\(/g) || []).length === 3);
  ok("⭐ HOLD: the popup says one sentence and offers no count and no route filter",
     code.includes("else if (kind === 'Holding') h += `<p style='margin:4px 0;'>Construction lorries wait here before going to ${rlEsc(props.holding_served || 'the site')}.</p>`;")
     && code.includes("h += kind === 'Holding' ? '</div>' : `<button onclick=\"filterByNode(") && !/waiting now|held now|lorries waiting/i.test(hc));
  ok("⭐ HOLD: the chevrons — a symbol layer of '›' along the run from the stop to the end of the leg, under the labels (labelAnchor), gated on styleReady, never an idle wait",
     hc.includes("id: 'holding-chevrons', type: 'symbol', source: 'holding-chevrons-source'") && hc.includes("'symbol-placement': 'line'") && hc.includes("'text-field': '›'")
     && hc.includes("'text-keep-upright': false") && hc.includes("}, labelAnchor());") && hc.includes("if (!styleReady()) return;") && !hc.includes("once('idle'")
     && hc.includes("if (p.holding_at_km == null || p.holding_straight === true || p.holding_straight === 'true') return;"));
  ok("HOLD: the chevrons follow the leg toggles, the four filters and the month (is_forecast while the timeline is on), and the clicked route's dim",
     hc.includes("if (typeof TL !== 'undefined' && TL.on) f.push(['==', ['get', 'is_forecast'], true]);")
     && code.includes("if (map.getLayer('holding-chevrons')) applyHoldingChevronFilter();")
     && code.includes("map.setPaintProperty('holding-chevrons', 'text-opacity', routeId ? ['case', ['==', ['get', 'route_id'], routeId], 1, DIM_OPACITY] : 1)"));
  ok("HOLD: rebuilt where the lines are — on data load, every month frame, the timeline closing — and re-added with the base layers on style.load",
     (code.match(/updateHoldingChevrons\(/g) || []).length >= 4 && (code.match(/ensureHoldingChevrons\(\);/g) || []).length >= 2
     && code.indexOf("ensureHoldingChevrons();") > code.indexOf("'id': 'inbound-lines',"));
  ok("⭐ HOLD: the route card reads origin → H holding area → destination, with the one sentence; a straight one says 'first'",
     code.includes("' → <span class=\"hbadge\" aria-hidden=\"true\">H</span>' + escHtml(rp.holding_name)")
     && code.includes("'Lorries wait at the holding area and are called forward to the gate'")
     && code.includes("'Lorries call off at ' + escHtml(rp.holding_name || 'the holding area') + ' first.'"));
  ok("HOLD: the legend line, hidden until the scheme has a holding area; no purple and no dash came with it; lorries, never trucks",
     html.includes('<div class="control-item" id="holding-legend" hidden>') && html.includes("Holding area · <b>›››</b> called forward to the gate")
     && !/7c3aed|9572ee|violet|line-dasharray/i.test(hc) && !/\btruck/i.test(hc));
}

// ---- 31 Oct 2026 (task 4c PR 1): the staff Route map's read-only "Site layouts" layer ----
{
  const grp = html.slice(html.indexOf('<div class="control-group" id="site-layouts-group" hidden>'), html.indexOf('<!-- 16 Oct 2026 (CLOCS v5 C1): the collision history'));
  // NARROWED 31 Oct 2026 (task 4c PR 4, the approved mockup card 5): the staff box reads "Every site layout" (the public
  // "Site layouts" tick is everyone's now) and its i box says it shows the ones not on the public map too
  ok("⭐ SITE LAYOUTS: a group HIDDEN in the markup with one tick, a count and an 'i'; before the collision history",
     grp.length > 200 && grp.includes('<input type="checkbox" id="layer-site-layouts" onchange="toggleSiteLayouts(this.checked)"> Every site layout')
     && grp.includes('id="site-layouts-count"') && grp.includes('aria-controls="info-site-layouts"')
     && grp.includes("Every layout, shown on the public map or not. Draw and change them on Data → Locations."));
  ok("🔴 SITE LAYOUTS: staff only (siteLayoutsStaff from checkRouteExportStaff); off by default; read only when ticked, for the month on screen",
     src.includes("siteLayoutsStaff(RME.staff); })") && src.includes("if (g) g.hidden = !SLY.staff;")
     // NARROWED 31 Oct 2026 (task 4c PR 3): + picsOn / pics (the Pinned pictures tick reads the same answer)
     && src.includes("const SLY = { on: false, staff: false, styles: null, data: null, h: null, month: undefined, loading: false,\n                  picsOn: false, pics: null };")
     && src.includes("fetch('/api/site-layouts/map' + q, { credentials: 'same-origin' })") && src.includes("if (SLY.on) refreshSiteLayouts();")
     && /function applyFilters\(\) \{[\s\S]{0,1200}if \(typeof SLY !== 'undefined' && \(SLY\.on \|\| SLY\.picsOn\)\) refreshSiteLayouts\(\);/.test(src));
  const ens = cut0(src, "function ensureSiteLayoutLayers(", "\n    }\n");
  ok("SITE LAYOUTS: re-added on style.load through styleReady(), under the basemap's names (labelAnchor)",
     /if\s*\(\s*!styleReady\(\)\s*\)\s*return;/.test(ens) && ens.includes("before: () => labelAnchor()") && ens.includes("SLY.h.reinstall();")
     && src.includes("if (typeof SLY !== 'undefined' && SLY.h) ensureSiteLayoutLayers();"));
  const js = fs.readFileSync(path.join(__dirname, "..", "..", "map", "site-layouts.js"), "utf8").replace(/\r\n?/g, "\n");
  ok("SITE LAYOUTS: site-layouts.js draws from the style table it is given; sizes in metres with zoom top-level (GL drops a nested zoom)",
     // NARROWED 31 Oct 2026 (task 4c PR 2): + geo (the drawing tools' geometry) and WORDS_Z
     // NARROWED 31 Oct 2026 (task 4c PR 3): + pictures (the pinned pictures, both maps)
     js.includes("window.WSLayouts = { install, pictures, metres, centroid, areaM2, bearing, geo, WORDS_Z };") && !/once\(['"]idle/.test(js)
     && /\["coalesce", \["get", "_m"\], 1\.6\]/.test(js) && !/\["\*",[^\]]*\["zoom"\]/.test(js));
  ok("SITE LAYOUTS: a basemap switch puts back the features as sent (not the prepared copy)",
     js.includes("raw = list;") && js.includes("setData(raw);"));
  // 31 Oct: a refused read had re-run itself from its own finally (SLY.month never set) - hundreds of 401s a second.
  const slyFn = html.slice(html.indexOf("async function refreshSiteLayouts"), html.indexOf("function toggleSiteLayouts"));
  ok("SITE LAYOUTS: a failed read is not retried for the same month until the box is ticked again",
        slyFn.includes("SLY.failed === month") && slyFn.includes("SLY.failed = month;")
        && slyFn.includes("SLY.tried !== siteLayoutMonth()") && !slyFn.includes("SLY.month !== siteLayoutMonth()")
        && /function toggleSiteLayouts\(on\) \{\s*SLY\.on = !!on;\s*SLY\.failed = undefined;/.test(html));
}

// 31 Oct 2026 (task 4c PR 3, the mockup John approved, Q9): the staff map's Pinned pictures — a tick under "Every site
// layout", OFF when the map opens, staff only (in the hidden staff group); one image source a picture UNDER the layouts
// (WSLayouts.pictures, site-layouts.js), set again on every read and after a basemap switch (set() re-adds what the style
// dropped), never on an idle wait. The pictures' images are never read by the public map's code.
{
  const grp = html.slice(html.indexOf('<div class="control-group" id="site-layouts-group" hidden>'), html.indexOf('<!-- 16 Oct 2026 (CLOCS v5 C1): the collision history'));
  ok("⭐ PICTURES: a 'Pinned pictures' tick in the HIDDEN staff site-layouts group, off by default, with a count and an 'i'",
     grp.includes('<input type="checkbox" id="layer-site-pictures" onchange="toggleSitePictures(this.checked)"> Pinned pictures <span class="lim-n" id="site-pictures-count"></span>')
     && !/id="layer-site-pictures"[^>]*\schecked[\s>]/.test(grp) && grp.includes('aria-controls="info-site-pictures"')
     && grp.includes("Drawings and PDF pages pinned on the layouts, under them. Staff only. Pin them in Draw on Data → Locations."));
  const ens = src.slice(src.indexOf("function ensureSitePictures()"), src.indexOf("async function refreshSiteLayouts"));
  ok("PICTURES: drawn by WSLayouts.pictures under the layouts' first layer (else the names' anchor), only once the style is ready",
     /if \(!window\.WSLayouts \|\| !WSLayouts\.pictures \|\| !styleReady\(\)\) return;/.test(ens)
     && ens.includes("WSLayouts.pictures(map, { prefix: 'site-picture', visible: SLY.picsOn,")
     && ens.includes("before: () => (SLY.h && SLY.h.layerIds()[0]) || labelAnchor() })")
     && ens.includes("SLY.pics.set((SLY.data && SLY.data.pictures) || []);") && !/once\(['"]idle/.test(ens));
  ok("PICTURES: re-added with the layouts after a basemap switch and a month change (ensureSiteLayoutLayers calls it)",
     cut0(src, "function ensureSiteLayoutLayers(", "\n    }\n").length > 0 && /SLY\.h\.setVisible\(SLY\.on\);\s*\}\s*ensureSitePictures\(\);/.test(src));
  ok("PICTURES: the tick reads the staff layouts' answer (no read of its own) and a staff logout switches it off",
     /function toggleSitePictures\(on\) \{\s*SLY\.picsOn = !!on;\s*SLY\.failed = undefined;\s*if \(SLY\.pics\) SLY\.pics\.setVisible\(SLY\.picsOn\);\s*if \(SLY\.picsOn\) refreshSiteLayouts\(\);/.test(src)
     && src.includes("if (!SLY.staff) { SLY.on = false; SLY.picsOn = false;")
     && !/\/api\/site-layouts\/pictures/.test(src));
  const js = fs.readFileSync(path.join(__dirname, "..", "..", "map", "site-layouts.js"), "utf8").replace(/\r\n?/g, "\n");
  const pj = js.slice(js.indexOf("function pictures(map, opts)"), js.indexOf("window.WSLayouts ="));
  ok("PICTURES: site-layouts.js — an image source + a raster layer a picture, corners in Mapbox's order, no fade, under opts.before",
     pj.includes('map.addSource(P + p.id, { type: "image", url, coordinates: now.corners });')
     && pj.includes('type: "raster", source: P + p.id') && pj.includes('"raster-fade-duration": 0') && pj.includes("}, before());")
     && pj.includes("src(p.id).setCoordinates(p.corners)") && !/once\(['"]idle/.test(pj));
  ok("PICTURES: set() re-adds a picture the style dropped and reloads one only when its address changed (moving corners keeps the image)",
     pj.includes("if (!o || o.url !== p.url) drop(p.id);") && pj.includes("if (!src(p.id)) { add(p); continue; }")
     && pj.includes("function reinstall() { const now = list; remove(); list = []; set(now); }"));
  ok("PICTURES: the public map's own code never draws pictures (its site layouts come from /api/public/site-layouts only)",
     !/PSL[\s\S]{0,40}pictures/.test(src) && !src.includes("WSLayouts.pictures(map, { prefix: 'site-layout-public'"));
}

// 31 Oct 2026 (task 4c PR 2, the approved mockup notes\site-layout-draw-mockup-1031, Q5): the layout's WORDS show from zoom 15 on
// both maps (the live test L1: at the whole-scheme zoom they printed as a smudge), and geo: the drawing tools' geometry, run here
{
  const js = fs.readFileSync(path.join(__dirname, "..", "..", "map", "site-layouts.js"), "utf8").replace(/\r\n?/g, "\n");
  ok("⭐ SITE LAYOUTS (PR 2): the words — text things, area names, symbol labels — show from zoom 15 only (WORDS_Z), the pictures always",
     js.includes("const WORDS_Z = 15;")
     && /id: "d-alabel", type: "symbol", source: DRV, minzoom: WORDS_Z,/.test(js)
     && /id: bold \? "t-bold" : "t-reg", type: "symbol", source: SRC, minzoom: WORDS_Z,/.test(js)
     && js.includes('"text-field": ["step", ["zoom"], "", WORDS_Z, ["coalesce", ["get", "label"], ""]]')
     && !/id: "s-icons"[^\n]*minzoom/.test(js) && !/id: "d-icons"[^\n]*minzoom/.test(js));
  // the Chrome check, 31 Oct: after Done, the things drawn while the card was hidden showed their words but not their lines
  ok("🔴 SITE LAYOUTS (PR 2): setVisible(true) sends the data again (GL JS v3 keeps stale tiles of a source set while hidden)",
     /function setVisible\(on\) \{[\s\S]{0,400}if \(visible\) \{ const s = src\(SRC\), d = src\(DRV\); if \(s\) s\.setData\(data\); if \(d\) d\.setData\(derived\); \}/.test(js));
  // the Chrome check, 31 Oct (also on main since PR 1): Sign out with a site's layout card open blanked the app — the card's
  // clean-up called setData after DataManagement had removed the map, and Mapbox's getSource threw
  ok("🔴 SITE LAYOUTS: setData / setVisible / remove never throw once the map is gone (getSource / getLayer guarded)",
     js.includes("const src = (id) => { try { return map.getSource(id); } catch (e) { return null; } };")
     && js.includes("const lyr = (id) => { try { return map.getLayer(id); } catch (e) { return null; } };")
     && !/function (setData|setVisible|remove)\([^)]*\) \{[^}]*map\.get(Source|Layer)\(/.test(js));
  {
    const vm2 = require("vm"), box2 = { window: {}, Image: function () {}, document: {} };
    vm2.createContext(box2); vm2.runInContext(js, box2);
    const deadMap = { getSource() { throw new TypeError("Cannot read properties of undefined (reading 'getOwnSource')"); }, getLayer() { throw new TypeError("gone"); },
                      hasImage() { return false; }, addImage() {}, on() {}, off() {} };
    let threw = null;
    try { const h = box2.window.WSLayouts.install(deadMap, { lines: [], areas: [], symbols: [] }, { prefix: "x" }); h.setData([]); h.setVisible(true); h.setVisible(false); h.remove(); }
    catch (e) { threw = e; }
    ok("🔴 SITE LAYOUTS: on a removed map (getSource throws) setData([]), setVisible and remove do not throw", threw === null, threw && threw.message);
  }
  // the file in a sandbox, with a window and no map: geo is pure
  const vm = require("vm"), box = { window: {}, Image: function () {}, document: {} };
  vm.createContext(box); vm.runInContext(js, box);
  const G = box.window.WSLayouts && box.window.WSLayouts.geo;
  const sq = (c, h) => [[c[0] - h, c[1] - h], [c[0] + h, c[1] - h], [c[0] + h, c[1] + h], [c[0] - h, c[1] + h], [c[0] - h, c[1] - h]];
  const O = [-0.8836, 52.6452], outer = sq(O, 0.0004), hole = sq(O, 0.0001);
  const near = (a, b, m) => a.every((p, i) => { const d = G.toM(p, b[i]); return Math.hypot(d[0], d[1]) <= m; });
  ok("SITE LAYOUTS (PR 2): geo is there for the drawing tools (turn, resize, shift, fit, holes, 7 dp)",
     !!G && ["round7", "mapGeom", "rotate", "scale", "shift", "fit", "inRing", "holesFollow", "toM", "fromM", "lengthM"].every(k => typeof G[k] === "function"));
  if (G) {
    const turned = G.rotate({ type: "Polygon", coordinates: [outer] }, 30, O).coordinates[0];
    const r1 = G.holesFollow([hole], outer, turned);
    ok("⭐ SITE LAYOUTS (PR 2): a hole TURNS with its area (the outside edge turned 30° about the middle -> the hole turned the same, within 1 cm)",
       r1.dropped === 0 && r1.holes.length === 1 && near(r1.holes[0], G.rotate({ type: "Polygon", coordinates: [hole] }, 30, O).coordinates[0], 0.01));
    const moved = G.shift({ type: "Polygon", coordinates: [outer] }, 25, -10).coordinates[0];
    const big = G.scale({ type: "Polygon", coordinates: [outer] }, 1.1, O).coordinates[0];
    ok("SITE LAYOUTS (PR 2): ...MOVES and RESIZES with it too",
       near(G.holesFollow([hole], outer, moved).holes[0], G.shift({ type: "Polygon", coordinates: [hole] }, 25, -10).coordinates[0], 0.01)
       && near(G.holesFollow([hole], outer, big).holes[0], G.scale({ type: "Polygon", coordinates: [hole] }, 1.1, O).coordinates[0], 0.01));
    const corner = outer.map((p, i) => i === 2 ? [p[0] + 0.0002, p[1] + 0.0002] : p);
    ok("SITE LAYOUTS (PR 2): one corner dragged leaves the hole where it was (not a move, a turn or a resize)",
       JSON.stringify(G.holesFollow([hole], outer, corner).holes[0]) === JSON.stringify(hole));
    // the two left corners dragged right past the hole: not a move / turn / resize, and the hole is no longer inside
    const narrow = outer.map(p => p[0] < O[0] ? [O[0] + 0.0002, p[1]] : p);
    const r2 = G.holesFollow([hole], outer, narrow);
    ok("SITE LAYOUTS (PR 2): a hole left outside the edge is dropped and counted (the editor says so; Undo puts it back)",
       r2.holes.length === 0 && r2.dropped === 1);
    const added = outer.slice(0, 2).concat([[O[0] + 0.0004, O[1]]], outer.slice(2));
    ok("SITE LAYOUTS (PR 2): a corner added keeps the hole (still inside)", G.holesFollow([hole], outer, added).holes.length === 1
       && JSON.stringify(G.holesFollow([hole], outer, added).holes[0]) === JSON.stringify(hole));
    const g7 = G.round7({ type: "LineString", coordinates: [[-0.123456789, 52.987654321]] }).coordinates[0];
    ok("SITE LAYOUTS (PR 2): coordinates rounded to 7 dp", g7[0] === -0.1234568 && g7[1] === 52.9876543);
    ok("SITE LAYOUTS (PR 2): lengthM measures in metres (100 m north is 100 m, within 1 m)",
       Math.abs(G.lengthM([O, [O[0], O[1] + 100 / 110574]]) - 100) < 1);
  }
}

// ---- 31 Oct 2026 (task 4c PR 4, the approved mockup notes\site-layout-public-mockup-1031\): the PUBLIC site layouts ----
{
  const row = html.slice(html.indexOf('<div class="control-item" id="site-layouts-public-row" hidden>'), html.indexOf('<div class="info-pop" id="info-site-layouts-public" hidden>') + 120);
  ok("⭐ PUBLIC LAYOUTS: one 'Site layouts' tick for everyone, ON by default, under Haul routes, its row hidden until a layout shows",
     row.length > 200 && row.includes('<input type="checkbox" id="layer-site-layouts-public" checked onchange="togglePublicLayouts(this.checked)"> Site layouts')
     && row.includes('id="site-layouts-public-count"') && row.includes("Each site's layout this month, from close in.")
     && html.indexOf('id="site-layouts-public-row"') > html.indexOf('id="layer-alts"')
     && html.indexOf('id="site-layouts-public-row"') < html.indexOf('id="community-group"'));
  const psl = cut0(src, "const PSL = {", "\n    function toggleAbnormal(");
  ok("🔴 PUBLIC LAYOUTS: read from /api/public/site-layouts for the month on screen, NEVER the staff read; the style table comes with it",
     psl.includes("fetch('/api/public/site-layouts' + (month ? '?month=' + encodeURIComponent(month) : '')")
     && !psl.includes("/api/site-layouts/map") && !psl.includes("/api/site-layouts/styles") && psl.includes("if (!PSL.styles) PSL.styles = j.styles;")
     && psl.includes("if (row) row.hidden = !j.any;"));
  ok("🔴 PUBLIC LAYOUTS: drawn from ZOOM 16 only (WSLayouts' minzoom), under the names (labelAnchor), re-added on style.load through styleReady()",
     src.includes("const PSL_MINZOOM = 16;") && psl.includes("minzoom: PSL_MINZOOM") && psl.includes("before: () => labelAnchor()")
     && /function ensurePublicLayoutLayers\(again\) \{[\s\S]{0,120}if \(!styleReady\(\)\) return;/.test(psl)
     && src.includes("if (typeof PSL !== 'undefined' && PSL.h) ensurePublicLayoutLayers(true);") && !/once\(['"]idle/.test(psl));
  ok("PUBLIC LAYOUTS: they follow the month (applyFilters), and a failed month is not read again on every pass",
     /function applyFilters\(\) \{[\s\S]{0,1500}if \(typeof PSL !== 'undefined'\) refreshPublicLayouts\(\);/.test(src)
     && psl.includes("PSL.failed === key") && psl.includes("PSL.failed = key;"));
  ok("PUBLIC LAYOUTS: hidden while a staff login ticks 'Every site layout' (it draws the same and more), shown again after",
     src.includes("function publicLayoutsShown() { return PSL.on && !SLY.on; }")
     && /function toggleSiteLayouts\(on\) \{[\s\S]{0,200}showPublicLayouts\(\);/.test(src) && /function siteLayoutsStaff\(staff\) \{[\s\S]{0,400}showPublicLayouts\(\);/.test(src));
  const pop = cut0(src, "function locationPopupHTML(", "\n    }\n");
  ok("⭐ PUBLIC LAYOUTS: the site popup's 'Show the site layout' (only while its layout shows that month; no phase name), zoom 17",
     pop.includes("if (typeof publicLayoutSite === 'function' && publicLayoutSite(props.id))") && pop.includes(">Show the site layout</button>")
     && pop.indexOf("Show the site layout") < pop.indexOf("Filter Routes to this Location") && !/phase/i.test(pop.slice(pop.indexOf("publicLayoutSite(props.id)"), pop.indexOf(">Show the site layout</button>")))
     && psl.includes("map.flyTo({ center: s.middle, zoom: Math.max(17, map.getZoom()) });"));
  const js = fs.readFileSync(path.join(__dirname, "..", "..", "map", "site-layouts.js"), "utf8").replace(/\r\n?/g, "\n");
  ok("PUBLIC LAYOUTS: site-layouts.js takes a minzoom for every layer it adds",
     js.includes("if (opts.minzoom != null) o.minzoom = Math.max(o.minzoom || 0, opts.minzoom);"));
  ok("🔴 PUBLIC LAYOUTS: no banned public words in the new lines",
     !/\b(secure|real-time|AI|optimi[sz]e|predict|live tracking|truck)\b/i.test(row + pop.slice(pop.indexOf("Show the site layout") - 400, pop.indexOf("Show the site layout") + 40)));
}

// 5 Nov 2026 (task 0d-2, Q15 = P2, Q16): the busy-hours road on the public map
ok("BUSY HOURS: a picked route's busy-hours road ('BusyHours' features) is drawn thin blue with a white edge under the pick, its hours as a text beside it (no DOM marker); cleared with the pick",
   code.includes("if(!map.getLayer('busy-casing')) map.addLayer({id:'busy-casing',type:'line',source:'busy-route'")
   // REVERSED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128), Q3 / Q12: a peak-hours road is drawn AS IN USE: the month line's width and its route's band
   // (rlMonthPaint), a bar across each end ('busy-ends'), the hours on a plate ("Lorries 16:00 to 19:00 only")
   && code.includes("paint:{'line-color':rlMonthPaint(),'line-width':4,'line-offset':0}") && code.includes("paint:{'line-color':heatEdgeColour(true),'line-width':6.6,'line-offset':0}")
   && htmlRaw.includes("const BUSY_ROAD_COLOR = RLSP.peak_hours_road.color;") && RLS.load("map").public_map.peak_hours_road.color === "#0051C4"
   && code.includes("if(!map.getLayer('busy-ends')) map.addLayer({id:'busy-ends',type:'symbol',source:'busy-ends'")   // NARROWED 27 Nov 2026: the table's
   && code.includes("type:'symbol',source:'busy-hours-at'") && code.includes("hours: 'Lorries ' + f.properties.from + ' to ' + f.properties.to + ' only'")
   // NARROWED 5 Nov 2026 (merged with main's Report a concern, whose pin IS a marker): no marker in the busy-hours code itself
   && code.includes("        showBusyRoad(rl);\n") && code.includes("        showBusyRoad(null);\n")
   && !/new mapboxgl\.Marker/.test(code.slice(code.indexOf("const BUSY_ROAD_COLOR"), code.indexOf("\n    }\n", code.indexOf("function showBusyRoad(rl){")))));
ok("BUSY HOURS: the route card says it in one line — 'Weekdays 16:00–19:00' / 'Another road, X mi shorter.' — no collision words",
   code.includes("rows.unshift(['Weekdays ' + p.from + '–' + p.to, how.charAt(0).toUpperCase() + how.slice(1)]);")
   && code.includes("'another road, ' + fmtDist(Math.abs(d), 1) + ' ' + DU() + (d < 0 ? ' shorter.' : ' longer.')"));
// NARROWED 5 Nov 2026 (the local Chrome check): two more reads of 'BusyHours', each to LEAVE it out — the picked route's own
// highlight (it had drawn the busy road as the route) and the route info (it took the longest line, the busy road's, as the distance)
// NARROWED 24 Nov 2026 (card 5, Q9): one more read, busyOnMonth (the month's busy-hours roads drawn with no click); still no
// layer but the busy-hours road's own reads the type, and the flow and the busiest roads stay on the main road
ok("BUSY HOURS (Q16): the flow lanes and the busiest roads stay on the main road — no layer but the pick's reads 'BusyHours'; the pick's highlight and the route info leave it out",
   (code.match(/'BusyHours'/g) || []).length === 5 && code.includes("if (p.type !== 'BusyHours' || !f.geometry) return false;")
   // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128): the pick's own features are read by selFeatures (the same rule, written out)
   && code.includes("&& f.properties && f.properties.type !== 'BusyHours' && (f.properties.route_id || '').toString().trim().toLowerCase() === rl);")
   && code.includes("if(!rid || f.properties.type==='BusyHours') return;"));

// 8 Nov 2026 (v2.1 items 2.1-2 / 2.1-3; mockup notes/map-export-default-mockup-1108, John: "Yes, as recommended")
{
  const rfn = name => { const i = code.indexOf("function " + name + "("); return i < 0 ? "" : code.slice(i, code.indexOf("\n    }\n", i) + 6); };
  ok("ROUTES FILTER: a full-width 'All routes' button in Filter routes opens a list in place (search + tick boxes, Clear / Done)",
     html.includes('<button type="button" class="route-pick-btn" id="filter-routes" aria-expanded="false" aria-controls="route-pick" onclick="toggleRoutePick()"><span id="filter-routes-text">All routes</span></button>')
     && html.includes('<div class="route-pick" id="route-pick" role="group" aria-label="Pick routes" hidden')
     && html.includes('<input type="search" id="route-pick-q" placeholder="Find a route" aria-label="Find a route" oninput="renderRoutePick()">')
     && html.includes('<button type="button" onclick="clearRoutePick()">Clear</button>') && html.includes('<button type="button" onclick="closeRoutePick()">Done</button>')
     && html.indexOf('id="filter-routes"') > html.indexOf('id="filter-ipt"') && html.indexOf('id="route-pick"') < html.indexOf('id="filter-reset"'));
  ok("ROUTES FILTER: empty = every route; the shared test (routePassesFilters) ANDs it with the other four",
     code.includes("function routePicked(rid) { return !ROUTE_PICK.sel.size || ROUTE_PICK.sel.has(rid); }")
     && rfn("routePassesFilters").includes("&& routePicked(p.route_id);"));
  ok("ROUTES FILTER: the layers (legs, casings, haul pieces through filterArr; the holding chevrons), the bar's figures and its to-date carbon, Month as text",
     rfn("applyFilters").includes("if (ROUTE_PICK.sel.size) filterArr.push(['in', ['get', 'route_id'], ['literal', routePickList()]]);")
     && code.includes("if (typeof ROUTE_PICK !== 'undefined' && ROUTE_PICK.sel.size) f.push(['in', ['get', 'route_id'], ['literal', routePickList()]]);")
     && code.includes("|| (discFilter !== 'ALL' && l.discipline !== discFilter) || !picked(l.route_id)) return;")
     && code.includes("|| (discFilter !== 'ALL' && c.discipline !== discFilter) || !picked(c.route_id)) return;")
     && code.includes("[oFilter, dFilter, discFilter, iFilter, pickedKey].join('|')")
     && code.includes("|| (flt.r && flt.r.length && !flt.r.includes(l.route_id))) return;"));
  ok("ROUTES FILTER: every drawn route listed by reference with both ends; one the other filters hide is greyed with words, never dropped; search by reference or place",
     rfn("routePickRoutes").includes("if (p.type === 'Inbound Highway' && p.route_id && !out[p.route_id]) out[p.route_id] = p;")
     && rfn("renderRoutePick").includes("' · hidden by the other filters'") && rfn("renderRoutePick").includes("[p.route_id, p.origin, p.dest].some(x =>")
     && rfn("renderRoutePick").includes("escHtml(p.route_id)"));
  ok("ROUTES FILTER: the button says what is picked ('All routes', 'R001', '3 routes: R001, R004, R010'); Reset filters clears it and shows while it is set",
     rfn("routePickWords").includes("return ids.length + ' routes: ' + ids.slice(0, 3).join(', ') + (ids.length > 3 ? ', …' : '');")
     && rfn("resetFilters").includes("ROUTE_PICK.sel.clear();")
     && rfn("syncFilterReset").includes("&& !(typeof ROUTE_PICK !== 'undefined' && ROUTE_PICK.sel.size);"));
  ok("ROUTES FILTER: in the share link (filters=…|routes:R001,R004), read back as references only",
     code.includes("const VIEW_FILTER_KEYS = ['origin', 'dest', 'discipline', 'team', 'routes'];")
     && code.includes("routes: (typeof ROUTE_PICK !== 'undefined' && ROUTE_PICK.sel.size) ? routePickList().join(',') : null },")
     && code.includes(".filter(x => /^[A-Za-z0-9_-]{1,32}$/.test(x))"));
  ok("ROUTES FILTER: in the export (the server's routes=) and its words ('2 routes (R001, R004)')",
     rfn("routeExportFilters").includes("routes: (typeof ROUTE_PICK !== 'undefined' && ROUTE_PICK.sel.size) ? routePickList().join(',') : null };")
     && rfn("routeExportWords").includes("ids.length + ' routes (' + ids.join(', ') + ')'"));
  ok("ROUTES FILTER: on a phone the button, search, rows and Clear / Done are 44 px taps (UI audit, 8 Nov 2026)",
     html.includes(".filter-grid .route-pick-btn, .route-pick input[type=search], .route-pick-row, .route-pick-foot button{ min-height:44px; }"));
  ok("🔴 ROUTES FILTER: no banned public words in the new control",
     !/\b(secure|real-time|AI|optimi[sz]e|predict|live tracking|truck)\b/i.test(html.slice(html.indexOf('id="filter-routes"') - 200, html.indexOf('id="filter-reset"'))));
}

// ---- 9 Nov 2026 (v2.1 task 2.1-1, card 4): the public map's traffic limits ----
{
  const tl = code.slice(code.indexOf("const TLIM = "), code.indexOf("function toggleTrafficLimits("));
  ok("TRAFFIC LIMITS: a More layers group with a layer- box (on, in the link) and an i box, hidden until a public limit exists",
     html.includes('<div class="control-group" id="traffic-limits-group" hidden>')
     && html.includes('<input type="checkbox" id="layer-traffic-limits" onchange="toggleTrafficLimits(this.checked)" checked> Traffic limits</label>')
     && html.indexOf('id="traffic-limits-group"') > html.indexOf('id="layers-box"') && tl.includes("if (g) g.hidden = !lims.length;"));
  ok("TRAFFIC LIMITS: read once from the public read, re-added on style.load through styleReady(), never on idle",
     code.includes("fetch('/api/public/traffic-limits', { credentials: 'same-origin' })") && code.includes("loadTrafficLimits();")
     && tl.includes("if (!styleReady()) return;") && code.includes("if (typeof TLIM !== 'undefined' && TLIM.data) ensureTrafficLimitLayers();")
     && !/once\('idle'/.test(tl));
  ok("TRAFFIC LIMITS: a dashed edge red / amber / grey, a soft band, a badge from zoom 11 — all under the road names",
     tl.includes("const TLIM_COL = { over: '#B91C1C', near: '#B45309', ok: '#64748B', none: '#64748B' };")
     && tl.includes("'line-dasharray': [3, 2]") && tl.includes("'line-opacity': 0.14") && tl.includes("minzoom: 11")
     && tl.includes("tlimV(r.value, L.limit.value) + ' / ' + tlimN(L.limit.value) + ' a day'") && (tl.match(/\}, labelAnchor\(\)\);/g) || []).length === 4);
  ok("TRAFFIC LIMITS: follows the month and Play (applyFilters), a limit not in force that month is not drawn, no month = Pick a month",
     /function applyFilters\(\) \{[\s\S]{0,1200}applyTrafficMonth\(\)/.test(code) && tl.includes("if (m && !r) return;")
     && tl.includes("when.textContent = 'Pick a month'"));
  ok("TRAFFIC LIMITS: the popup — name, the month's figure and limit, in and out counted separately, the routes, the scheme's lorries only",
     tl.includes("<b>Traffic limit · ${escHtml(L.name)}</b>") && tl.includes("in and out counted separately · daily average")
     && tl.includes("<th style=\"text-align:left\">From → to</th>") && tl.includes("This scheme's lorries only. Approved plan."));
  {
    // seen in Chrome 9 Nov: 5.33 against 5 read "5 / 5 a day" on a red edge; a tie in whole numbers keeps one decimal
    const fn = new Function(code.slice(code.indexOf("const tlimN = "), code.indexOf("function tlimUnit(")) + "; return [tlimV(5.33, 5), tlimV(4.6, 5), tlimV(5, 5), tlimV(212, 200)];");
    let r = null; try { r = fn(); } catch (e) {}
    ok("⭐ TRAFFIC LIMITS: a figure that rounds to its limit keeps one decimal (5.3 / 5), else whole", !!r && r[0] === "5.3" && r[1] === "4.6" && r[2] === "5" && r[3] === "212");
  }
  ok("TRAFFIC LIMITS: on in Busiest roads and Everything only among the views",
     code.includes("if (p.key !== 'busiest-roads' && p.key !== 'everything') on.delete('traffic-limits');"));
  ok("🔴 TRAFFIC LIMITS: no banned public words in the layer's words",
     !/\b(secure|real-time|AI|optimi[sz]e|predict|live tracking|truck)\b/i.test(tl + html.slice(html.indexOf('id="traffic-limits-group"'), html.indexOf('id="restrictions-group"'))));
}

// ===== 10 Nov 2026 — v2.1 task 2.1-4: the road card and "Select an area" (John's Q1–Q10 as recommended) =====
// Each pin fails on main 992436c (no road card, no box tool).
{
  const a = src.indexOf("// ===== 10 Nov 2026 (v2.1 task 2.1-4"), b = src.indexOf("// ===== end of the road card and \"Select an area\" =====");
  const blk = (a > 0 && b > a) ? src.slice(a, b) : "";
  ok("⭐ 2.1-4: the road card and area block is on the page", blk.length > 5000, String(blk.length));
  const live = blk.split("\n").filter(l => !/^\s*\/\//.test(l)).join("\n");
  ok("2.1-4: the road card asks /api/public/road-at with the point, the click's reach in metres and the month on screen",
     blk.includes("return '/api/public/road-at?lon=' + Number(lngLat.lng).toFixed(5) + '&lat=' + Number(lngLat.lat).toFixed(5)")
     && blk.includes("+ '&r=' + (r || 30) + (month ? '&month=' + month : '') + (rid ? '&route=' + encodeURIComponent(rid) : '');")
     // NARROWED 10 Nov 2026 (road card polish): the point asked about is the click moved onto the line it hit (at.ask)
     && blk.includes("url = roadAtUrl(at.ask || at.lngLat, m, at.r, at.clicked);") && blk.includes("return typeof mapModeMonth === 'function' ? mapModeMonth() : null;"));
  ok("2.1-4: the area asks /api/public/area-sum with the box and the month on screen",
     blk.includes("return '/api/public/area-sum?bbox=' + box.map(v => Number(v).toFixed(5)).join(',') + (month ? '&month=' + month : '');"));
  ok("⭐ 2.1-4: the box layer gates on styleReady() and is re-added from style.load; no idle wait",
     /function ensureAreaPickLayers\(\) \{\s*if \(!styleReady\(\)\) return;/.test(blk)
     && blk.includes("if (SECSEL_MAP) map.on('style.load', () => { ensureAreaPickLayers(); });") && !/once\(\s*'idle'/.test(blk));
  ok("2.1-4: 'Select an area' is a map button under the compass (top-right, added after the zoom / compass control)",
     blk.includes('aria-label="Select an area" title="Select an area" aria-pressed="false"')
     && blk.includes("map.addControl(new AreaPickControl(), 'top-right')")
     && src.indexOf("map.addControl(new mapboxgl.NavigationControl(), 'top-right');") < src.indexOf("map.addControl(new AreaPickControl(), 'top-right')"));
  ok("⭐ 2.1-4 (card 0's bug): the road card opens on the side with room above the timeline bar and scrolls inside itself",
     blk.includes("getPropertyValue('--tl-foot')")
     // NARROWED 10 Nov 2026 (road card edge): above / below as before, now with a side where the click is near an edge
     // NARROWED again 10 Nov 2026 (road card top): above / below with that side, unless a short window puts it beside the click
     && blk.includes("anchor: beside || ((below ? 'top' : 'bottom') + (side ? '-' + side : ''))") && blk.includes("String(p.options.anchor).indexOf('top') === 0")
     // NARROWED 11 Nov 2026 (road card tall): the table's room is the card's room less its MEASURED fixed part (it was a fixed 170)
     && blk.includes("sc.style.maxHeight = Math.max(48, space - fixed + SECSEL_MARGIN) + 'px';") && html.includes(".secsel-scroll{ max-height:260px; overflow:auto;"));
  ok("⭐ 2.1-4 Q1: every mode — a route line's click and a shared section's click both open the road card (the route tinted)",
     code.includes("if(typeof openRoadCard==='function'){ openRoadCard(e, rid); return; }")
     && /map\.on\('click', 'road-load-line', \(e\) => \{[\s\S]{0,900}if \(typeof openRoadCard === 'function'\) \{[\s\S]{0,400}openRoadCard\(e, rid\); return;/.test(code)
     && blk.includes("tr' + (tint ? ' class=\"secsel-clicked\"' : '')"));
  ok("2.1-4: a click pauses Play (the card is about one month)",
     blk.includes("if (typeof TL !== 'undefined' && TL.playing && typeof stopTimeline === 'function') stopTimeline();"));
  ok("2.1-4 Q9 phone: the card opens in the sheet ('road' / 'area'); the box is fixed mid-screen with 'Sum this box'; its buttons are 44 px",
     blk.includes("if (isPhoneShell()) { SHEET.card = 'road'; renderRouteCard();") && blk.includes("if (isPhoneShell()) { SHEET.card = 'area'; renderRouteCard();")
     && blk.includes('onclick="sumAreaFrame()">Sum this box</button>') && html.includes(".secsel-frame-bar .secsel-btn{ min-height:44px; flex:1; }")
     && code.includes("openRoadCard({ lngLat: c, point: map.project(c) }, rid); return;"));
  ok("2.1-4 Q7: the link carries &area=w,s,e,n and opens on it",
     code.includes("if (v.area && v.area.length === 4) q.set('area', v.area.join(','));") && code.includes("out.area = areaFromParam(q.get('area'));")
     && code.includes("area: (typeof SECSEL !== 'undefined' && SECSEL.area) ? SECSEL.area : null };")
     && code.includes("if (v.area && typeof setAreaBox === 'function') setAreaBox(v.area, true);"));
  ok("2.1-4 (seen in Chrome 10 Nov: the map runs under the figures bar): the area card starts level with the map's buttons, ends above the timeline",
     blk.includes("const top = ctl ? Math.max(10, Math.round(ctl.getBoundingClientRect().top - m.top)) : 10;")
     && blk.includes("c.style.maxHeight = Math.max(160, Math.round(m.height - top - foot - 16)) + 'px';"));
  ok("2.1-4 (seen in Chrome 10 Nov): a tip that answers after the pointer has left draws nothing; no tip while a box is drawn",
     code.includes("if (typeof SECSEL !== 'undefined') { SECSEL.tip.key = ''; SECSEL.tip.at = null; }")
     && code.includes("|| (typeof SECSEL !== 'undefined' && SECSEL.drawing)") && blk.includes("if (SECSEL.tip.key === url && SECSEL.tip.at) setRouteHover(SECSEL.tip.at.f, SECSEL.tip.at.e);"));
  ok("2.1-4 (seen on live 10 Nov): while the Conditions panel is open the area card sits to its left, and goes back when it closes",
     blk.includes("c.style.right = open ? Math.max(56, Math.round(m.right - w.getBoundingClientRect().left + 10)) + 'px' : '';")
     && blk.includes("const open = w && getComputedStyle(w).display !== 'none' && window.innerWidth > 1023;")
     && blk.includes(".observe(w, { attributes: true, attributeFilter: ['style'] });"));
  ok("2.1-4: the area and road cards follow the month (a pick, a scrub, Play)",
     code.includes("if (typeof syncSecselMonth === 'function') syncSecselMonth();") && blk.includes("if (SECSEL.area && (!SECSEL.areaRes || SECSEL.areaRes.month !== m)) loadAreaSum();"));
  ok("2.1-4: a traffic limit's popup gives way on a road; the road card carries the limit's line (2.1-1's slot)",
     code.includes("if (typeof roadCardHitAt === 'function' && roadCardHitAt(e.point)) return;") && blk.includes("text: 'Traffic limit · '"));
  ok("2.1-4: Esc stops drawing or clears the box; a click (under 6 px) draws no box",
     blk.includes("if (SECSEL.drawing || SECSEL.frame) { stopAreaPick(); return; }") && blk.includes("if (Math.abs(p.x - s.x) < 6 || Math.abs(p.y - s.y) < 6) return;"));
  ok("🔴 2.1-4: no back-end words, no 'two-way', no 'Shared road section' and no banned public words on the cards",
     !/two-way|Shared road section|\bserver\b|endpoint|\btoken\b|\bcached\b/i.test(live.replace(/console\.warn\([^\n]*\n/g, ""))
     && !/\b(secure|real-time|AI|optimi[sz]e|predict|live tracking|truck)\b/i.test(live));
  ok("2.1-4: the map's 14 px floor holds in the new CSS", (() => {
     const c0 = html.indexOf("/* 10 Nov 2026 (v2.1 2.1-4): the road card"), c1 = html.indexOf("body.wall-mode #area-card");
     const sizes = (html.slice(c0, c1).match(/font(?:-size)?:[^;]*?(\d+)px/g) || []).map(s => Number(/(\d+)px/.exec(s)[1]));
     return c0 > 0 && c1 > c0 && sizes.length > 3 && sizes.every(n => n >= 14); })());

  // ---- the pure parts, run
  const words2 = { label: 'Lorry movements a day', lower: 'lorry movements a day', short: 'movements a day', col: 'Movements a day' };
  const words1 = { label: 'Lorry visits a day', lower: 'lorry visits a day', short: 'visits a day', col: 'Visits a day' };
  let pv = 2;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const doc = { addEventListener() {}, getElementById() { return null; }, createElement() { return {}; } };
  let F = null, err = "";
  try {
    F = new Function("escHtml", "PV", "CW", "monthLabel", "teamText", "TENANT", "map", "styleReady", "document", "isPhoneShell", "mapboxgl",
                     "SHEET", "shareUrl", "modeRoutesPassing", "routePropsById", "tlimV", "tlimN", "tlimUnit", "TLIM", "getComputedStyle", "cwN",
                     blk + "\nreturn { secselView, secselTipText, secselCardHTML, secselCopyParts, roadAtUrl, areaSumUrl, secselBoxFeature, secselNearest, secselBoxOf, secselCovers, secselSide, secselRoom: (typeof secselRoom === 'function' ? secselRoom : null), secselNeed: (typeof secselNeed === 'function' ? secselNeed : null), secselBeside: (typeof secselBeside === 'function' ? secselBeside : null), secselNarrow: (typeof secselNarrow === 'function' ? secselNarrow : null), popupPlace: (typeof popupPlace === 'function' ? popupPlace : null), SECSEL_MAP };")(
      esc, () => pv, () => (pv === 2 ? words2 : words1), m => (m === 23 ? 'Nov 2027' : 'M' + m), v => (v === 'IPT1' ? 'North Team' : v),
      { name: 'Wolds Link', demo_notice: 'Fictional scheme' }, {}, () => true, doc, () => false, {}, {}, () => 'https://x/map/?month=2027-11', null, null,
      x => String(x), x => String(x), () => 'movements', null, () => ({ getPropertyValue: () => '' }), mkCwN(() => (pv === 2 ? words2 : words1)));
  } catch (e) { err = String(e && e.stack || e); }
  ok("⭐ 2.1-4 (sandbox): the block runs against a fake map, adding nothing to it", !!F && F.SECSEL_MAP === false, err);
  if (F) {
    // REVERSED 24 Nov 2026 (card 7, John's Q11 = (a)): the server answers WHOLE numbers that add up (was tenths: 11.5 / 16.5 / 21.5)
    const res = { kind: 'road', month: 23, a_day: 22, in: 17, out: 5,
                  routes: [{ route_id: 'R1', in: 12, out: 0, a_day: 12 }, { route_id: 'R2', in: 5, out: 5, a_day: 10 }] };
    const rp = { R1: { origin: 'Quarry A', dest: 'Site B', ipt: 'IPT1' }, R2: { origin: 'Plant C', dest: 'Site B', ipt: 'IPT1' } };
    const v = F.secselView(res, { R1: true }, rp);
    ok("2.1-4 (sandbox): the route filters split the rows — R2 outside them is named apart and left out of the total",
       v.n === 1 && v.left.join() === 'R2' && v.aday === 12 && v.inn === 12 && v.out === 0 && v.rows[0].from === 'Quarry A' && v.rows[0].team === 'North Team');
    const h = F.secselCardHTML(res, { passing: null, rp, clicked: 'R1', limits: [{ state: 'over', text: 'Traffic limit · 212 / 200 a day' }] });
    ok("⭐ 2.1-4 Q2 / Q3 (sandbox): 'This road · Nov 2027', the day's figure, routes, in / out, In / Out / A day columns, a total row",
       h.includes('>This road · Nov 2027</h4>') && h.includes('<b>22 lorry movements a day</b> · 2 routes')
       // REVERSED 10 Nov 2026 (road card polish, Q1 = A): the in / out line and the table read ONE decimal (was '17 in, 5 out', '12 · 0 · 12')
       // REVERSED AGAIN 24 Nov 2026 (card 7, John's Q11 = (a)): every figure whole, adding up ('17 in, 5 out', '12 · 0 · 12', '17 · 5 · 22')
       && h.includes('17 in, 5 out') && !h.includes('16.5 in, 5.0 out')
       && h.includes('<th class="num">In</th><th class="num">Out</th><th class="num">A day</th>') && h.includes('class="secsel-total"')
       && h.includes('<td class="num">12</td><td class="num">0</td><td class="num">12</td>') && !h.includes('<td class="num">11.5</td>')
       && h.includes('<td class="num">17</td><td class="num">5</td><td class="num">22</td></tr>'), h);
    // NARROWED 11 Nov 2026 (card A-X1): the team is on the route's name (a tip and the screen reader's words), not a line in the row
    ok("2.1-4 (sandbox): the clicked route's row is tinted and has its card button; Copy; the limit line; teams on the card",
       // NARROWED 11 Nov 2026 (merge of A-X1 with R1, PR #270): the route number is R1's button, its name unchanged; the team is
       // its description (aria-describedby to a hidden span) and the mouse's tip
       h.includes('<tr class="secsel-clicked"><td class="secsel-rid"><button type="button" class="secsel-rid-btn" data-rid="R1" aria-label="Show R1 on the map" aria-pressed="true" data-kind="road"')
       && /<td class="secsel-rid"><button [^>]*data-rid="R1"[^>]* onclick="secselPickRow\(this\.dataset\.rid, this\.dataset\.kind\)">R1<\/button><span id="secsel-team-road-R1" hidden>North Team<\/span><\/td>/.test(h)
       && h.includes('aria-describedby="secsel-team-road-R1" title="North Team"')
       && h.includes('R1’s card</button>') && h.includes('>Copy</button>')
       && h.includes('secsel-limit secsel-over">Traffic limit · 212 / 200 a day') && h.includes('North Team'));
    // 12 Nov 2026 (map-pick-route, option R1): every route number on the ROAD card is a button; the picked route's row is tinted and the one button follows it
    {
      const h2 = F.secselCardHTML(res, { passing: null, rp, clicked: 'R2', limits: [] });
      ok("⭐ R1 (sandbox): each route number on the road card is a real button with a name ('Show R1 on the map'); the picked row says so (aria-pressed) and is the tinted one",
         (h2.match(/<button type="button" class="secsel-rid-btn"/g) || []).length === 2
         && h2.includes('data-rid="R1" aria-label="Show R1 on the map" aria-pressed="false"') && h2.includes('data-rid="R2" aria-label="Show R2 on the map" aria-pressed="true"')
         && h2.includes('<tr class="secsel-clicked"><td class="secsel-rid"><button type="button" class="secsel-rid-btn" data-rid="R2"'));
      ok("⭐ R1 (sandbox): the ONE card button follows the picked row: picking R2 gives 'R2’s card' and not 'R1’s card'; nothing picked gives no card button",
         h2.includes('R2’s card</button>') && !h2.includes('R1’s card</button>') && !F.secselCardHTML(res, { passing: null, rp }).includes('’s card</button>'));
      const ar = F.secselCardHTML({ kind: 'area', month: 23, a_day: 22, in: 17, out: 5, routes: res.routes }, { passing: null, rp, clicked: 'R1' });
      ok("⭐ R1 / frame 8 (sandbox): the AREA card's rows are buttons too (data-kind area), the picked row is tinted, and the picked route gets a 'R1’s card' button that opens its panel (Copy table and Draw again stay)",
         (ar.match(/<button type="button" class="secsel-rid-btn"/g) || []).length === 2 && ar.includes('data-rid="R1" aria-label="Show R1 on the map" aria-pressed="true" data-kind="area"')
         && ar.includes('<tr class="secsel-clicked">') && ar.includes('R1’s card</button>') && ar.includes('data-kind="area" onclick="secselRouteCard(this.dataset.rid, this.dataset.kind)"')
         && ar.includes('>Copy table</button>') && ar.includes('>Draw again</button>')
         && !F.secselCardHTML({ kind: 'area', month: 23, a_day: 22, in: 17, out: 5, routes: res.routes }, { passing: null, rp }).includes('’s card</button>'));
    }
    ok("🔴 2.1-4 (sandbox): no 'Shared road section', no 'two-way' on the card", !/Shared road section|two-way/i.test(h));
    const one = F.secselCardHTML({ kind: 'road', month: 23, a_day: 4, routes: [{ route_id: 'R3', in: 2, out: 2, a_day: 4 }] }, { rp });
    const none = F.secselCardHTML({ kind: 'road', month: 23, a_day: 0, routes: [] }, { rp });
    ok("2.1-4 (sandbox): a road with nothing approved that month says so in words",
       none.includes('Nothing approved on this road in Nov 2027.') && !none.includes('>Copy</button>'));
    ok("⭐ 2.1-4 Q1 (sandbox): a road one route uses gets the same card, one row, no total", one.includes('· 1 route') && !one.includes('secsel-total'));
    const nm = F.secselCardHTML({ kind: 'road', month: null, a_day: null, routes: [{ route_id: 'R1' }, { route_id: 'R2' }] }, { rp });
    ok("⭐ 2.1-4 Q4 (sandbox): no month — 'This road', the routes by name, no figures, 'Pick a month'",
       nm.includes('>This road</h4>') && nm.includes('2 routes use it. Pick a month for movements a day.') && !nm.includes('>In</th>')
       && nm.includes('Pick a month</button>') && nm.includes('Quarry A → Site B') && nm.includes('>Copy</button>'));
    const ar = F.secselCardHTML(Object.assign({}, res, { kind: 'area' }), { rp });
    ok("⭐ 2.1-4 Q5 (sandbox): the area card — 'Selected area', each route once, Copy table, Draw again, no team names",
       ar.includes('>Selected area · Nov 2027</h4>') && ar.includes('Each route counted once, however many roads in the box it uses.')
       && ar.includes('>Copy table</button>') && ar.includes('>Draw again</button>') && !ar.includes('North Team'));
    pv = 1;
    const vis = F.secselCardHTML(res, { rp });
    pv = 2;
    ok("2.1-4 (sandbox): an organisation counting visits — one A day column, no in / out", !vis.includes('>In</th>') && vis.includes('lorry visits a day') && !vis.includes(' in, '));
    ok("⭐ 2.1-4 (sandbox): the hover tip is one line — '22 movements a day · 2 routes'; no month: '2 routes'",
       F.secselTipText(res, null) === '22 movements a day · 2 routes' && F.secselTipText({ routes: [{ route_id: 'R1' }, { route_id: 'R2' }], a_day: null }, null) === '2 routes'
       && F.secselTipText({ routes: [], a_day: null }, null) === 'No route here');
    const cp = F.secselCopyParts(Object.assign({}, res, { kind: 'area' }), null, rp, 'https://x/map/?month=2027-11&area=1,2,3,4', '10 Nov 2026');
    const lines = cp.tsv.split('\n');
    ok("⭐ 2.1-4 Q8 (sandbox): Copy — the title with '(demo)', the count, a tab table with a total, the date and the link; no team names",
       lines[0] === 'Wolds Link (demo) · selected area · Nov 2027' && lines[1] === 'Approved plan, lorry movements a day (a visit = 2 movements, in and out).'
       && lines[2] === 'Route\tFrom\tTo\tIn\tOut\tA day' // REVERSED 10 Nov 2026 (road card polish, Q1 = A): Copy carries the table's one-decimal figures (was 12 / 0 / 12 and 17 / 5 / 22)
       // REVERSED AGAIN 24 Nov 2026 (card 7): Copy carries the table's whole numbers
       && lines[3] === 'R1\tQuarry A\tSite B\t12\t0\t12' && lines[4] === 'R2\tPlant C\tSite B\t5\t5\t10' && lines[5] === 'Total\t\t\t17\t5\t22'
       && lines[6] === 'From the Wayscope public map, 10 Nov 2026. https://x/map/?month=2027-11&area=1,2,3,4'
       && !/North Team|IPT1/.test(cp.tsv + cp.html) && cp.html.includes('<table') && cp.html.includes('<a href="https://x/map/?month=2027-11&amp;area=1,2,3,4">'), cp.tsv);
    ok("2.1-4 (sandbox): the reads' addresses", F.roadAtUrl({ lng: -0.95, lat: 52.5 }, 23, 30) === '/api/public/road-at?lon=-0.95000&lat=52.50000&r=30&month=23'
       && F.roadAtUrl({ lng: -0.95, lat: 52.5 }, null, 12) === '/api/public/road-at?lon=-0.95000&lat=52.50000&r=12'
       && F.roadAtUrl({ lng: -0.95, lat: 52.5 }, 23, 30, 'R 1') === '/api/public/road-at?lon=-0.95000&lat=52.50000&r=30&month=23&route=R%201'
       && F.areaSumUrl([-1, 52, -0.9, 52.1], 23) === '/api/public/area-sum?bbox=-1.00000,52.00000,-0.90000,52.10000&month=23');
    const near = F.secselNearest({ geometry: { type: 'LineString', coordinates: [[-1, 52.5], [-0.9, 52.5]] } }, { lng: -0.95, lat: 52.5003 });
    ok("2.1-4 (sandbox): a near tap is moved onto the line it found", Math.abs(near.lat - 52.5) < 1e-9 && Math.abs(near.lng + 0.95) < 1e-9, JSON.stringify(near));
    ok("2.1-4 (sandbox): the box drawn as one closed polygon; corners rounded to 5 places",
       JSON.stringify(F.secselBoxFeature([1, 2, 3, 4]).features[0].geometry.coordinates) === '[[[1,2],[3,2],[3,4],[1,4],[1,2]]]'
       && F.secselBoxFeature(null).features.length === 0 && F.secselBoxOf({ lng: -0.1234567, lat: 52.0000049 }, { lng: 1, lat: 53 }).join() === '-0.12346,52,1,53');
  }
  // ===== 10 Nov 2026 — road card polish (John's Q1–Q6 "all as recommended", mockup notes/road-card-polish-mockup-1110) =====
  if (F) {
    const rp = { R050: { origin: 'Viaduct', dest: 'Landfill' }, R033: { origin: 'Plant', dest: 'Compound' }, R048: { origin: 'Terminal', dest: 'Viaduct' },
                 R040: { origin: 'Terminal', dest: 'Melton' }, R045: { origin: 'Quarry', dest: 'Compound' } };
    // REVERSED 24 Nov 2026 (public map lines rethink, card 7, John's Q11 = (a), "Yes, as recommended"; was 10 Nov's Q1 = A, tenths):
    // the server's answer in WHOLE numbers that add up (section_select.share_whole; test_section_select.py proves the server's side)
    const live = { kind: 'area', month: 15, in: 63, out: 61, a_day: 124, idle: ['R045', 'R047'],
                   routes: [{ route_id: 'R050', in: 60, out: 59, a_day: 119 }, { route_id: 'R033', in: 2, out: 1, a_day: 3 },
                            { route_id: 'R048', in: 1, out: 1, a_day: 2 }, { route_id: 'R040', in: 0, out: 0, a_day: 0, small: ['in', 'a_day'] },
                            { route_id: 'R006', in: 0, out: 0, a_day: 0, small: ['in', 'out', 'a_day'] }] };
    const v = F.secselView(live, null, rp);
    ok("⭐ CARD 7 (sandbox; live 10 Nov read '60 · 60 · 119', 86 + 85 against 172): every row's In + Out is its A day and the rows add to the Total, in whole numbers",
       v.rows.every(r => r.inn + r.out === r.aday && Number.isInteger(r.aday))
       && v.inn === 63 && v.out === 61 && v.aday === 124 && v.inn + v.out === v.aday, JSON.stringify(v));
    const h = F.secselCardHTML(live, { rp });
    ok("⭐ CARD 7 (sandbox): the headline, the in / out line, the table and the Total read whole numbers (was one decimal: '62.4 in, 61.9 out', '59.6 · 59.6 · 119.2')",
       h.includes('<b>124 lorry movements a day</b>') && h.includes('63 in, 61 out')
       && h.includes('<td class="num">60</td><td class="num">59</td><td class="num">119</td>')
       && h.includes('<td class="num">2</td><td class="num">1</td><td class="num">3</td>')
       && h.includes('<td class="num">1</td><td class="num">1</td><td class="num">2</td>')
       && h.includes('<td class="num">under 1</td><td class="num">0</td><td class="num">under 1</td>')
       && h.includes('<td class="num">63</td><td class="num">61</td><td class="num">124</td></tr>') && !/\d\.\d<\/td>/.test(h), h);
    ok("🔴 CARD 7 (sandbox): no 'under 0.1' and no decimal left on the card; a route that runs under one a day reads 'under 1', never a bare 0",
       !h.includes('under 0.1') && h.includes('<td class="num">under 1</td><td class="num">under 1</td><td class="num">under 1</td>')
       && !/\bsec1\b/.test(code) && !code.includes("'under 0.1' : sec"));
    ok("POLISH Q1 (sandbox): the hover tip stays whole — '124 movements a day · 5 routes'", F.secselTipText(live, null) === '124 movements a day · 5 routes');
    ok("CARD 7 (sandbox): thousands keep their comma (was beside the decimal)", F.secselCardHTML({ kind: 'road', month: 15, a_day: 2469, in: 1235, out: 1234,
         routes: [{ route_id: 'R050', in: 1235, out: 1234, a_day: 2469 }] }, { rp }).includes('<td class="num">1,235</td><td class="num">1,234</td><td class="num">2,469</td>'));
    // card 7's own example (Apr 2027, a road three routes use): '2 · 0 · 2', two rows '0 · under 1 · under 1', the Total's Out 'under 1'
    const c7 = { kind: 'road', month: 17, in: 2, out: 0, a_day: 2, idle: ['R001', 'R002', 'R003'],
                 routes: [{ route_id: 'R034', in: 2, out: 0, a_day: 2 }, { route_id: 'R012', in: 0, out: 0, a_day: 0, small: ['out', 'a_day'] },
                          { route_id: 'R040', in: 0, out: 0, a_day: 0, small: ['out', 'a_day'] }] };
    const h7 = F.secselCardHTML(c7, { rp });
    ok("⭐ CARD 7 (sandbox): the mockup's card — '2 lorry movements a day · 3 of 6 routes', '2 in, under 1 out', Total '2 · under 1 · 2'",
       h7.includes('<b>2 lorry movements a day</b> · 3 of 6 routes</div>') && h7.includes('<div class="secsel-sub">2 in, under 1 out</div>')
       && h7.includes('<td class="num">2</td><td class="num">0</td><td class="num">2</td>')
       && h7.includes('<td class="num">0</td><td class="num">under 1</td><td class="num">under 1</td>')
       && h7.includes('<tr class="secsel-total"><td colspan="2">Total</td><td class="num">2</td><td class="num">under 1</td><td class="num">2</td></tr>'), h7);
    const cp7 = F.secselCopyParts(c7, null, rp, 'https://x/map/', '24 Nov 2026').tsv.split('\n');
    ok("CARD 7 (sandbox): Copy gives the same — 'R040 · 0 · under 1 · under 1', Total '2 · under 1 · 2'",
       cp7.includes('R040\tTerminal\tMelton\t0\tunder 1\tunder 1') && cp7.includes('Total\t\t\t2\tunder 1\t2'), cp7.join(' | '));
    // seen on live 24 Nov 2026: the tip read "under 1 movements a day · 1 route"; the count's words follow the count
    ok("⭐ CARD 7 (sandbox): the hover tip is singular for 'under 1' and '1' — 'under 1 movement a day · 1 route', '1 movement a day · 1 route'",
       F.secselTipText({ kind: 'road', month: 17, a_day: 0, routes: [{ route_id: 'R012', in: 0, out: 0, a_day: 0, small: ['out', 'a_day'] }] }, null) === 'under 1 movement a day · 1 route'
       && F.secselTipText({ kind: 'road', month: 17, a_day: 1, routes: [{ route_id: 'R012', in: 1, out: 0, a_day: 1 }] }, null) === '1 movement a day · 1 route'
       && F.secselTipText({ kind: 'road', month: 17, a_day: 2, routes: [{ route_id: 'R012', in: 1, out: 1, a_day: 2 }] }, null) === '2 movements a day · 1 route');
    ok("⭐ POLISH Q3 (sandbox): '5 of 7 routes' when some routes on the ground carry nothing that month; plain 'n routes' when all do",
       h.includes('</b> · 5 of 7 routes</div>') && v.here === 7 && F.secselCardHTML(Object.assign({}, live, { idle: [] }), { rp }).includes('</b> · 5 routes</div>'));
    ok("POLISH Q3 (sandbox): the route filters count the idle routes too — R045 outside them leaves '1 of 2 routes'",
       F.secselCardHTML(live, { rp, passing: { R050: true, R047: true } }).includes('</b> · 1 of 2 routes</div>'));
    const road = { kind: 'road', month: 23, in: 4, out: 4, a_day: 8, idle: ['R001', 'R045'], routes: [{ route_id: 'R004', in: 4, out: 4, a_day: 8 }] };
    const hc = F.secselCardHTML(road, { rp, clicked: 'R045' });
    // REVERSED 11 Nov 2026 (card A-X1, John's yes): the line says it is the clicked one, and its card button goes (it was kept)
    ok("⭐ POLISH Q2 (sandbox; live 10 Nov: a table with R004 only and a button 'R045’s card'): the clicked route with no loads is said in one line; no button for it",
       hc.includes('<p class="secsel-note">The line you clicked, R045, has no loads this month.</p>') && !hc.includes('R045’s card</button>') && hc.includes('· 1 of 3 routes')
       && !F.secselCardHTML(road, { rp, clicked: 'R004' }).includes('no loads this month') && !F.secselCardHTML(road, { rp }).includes('no loads this month'), hc);
    const lost = F.secselCardHTML({ kind: 'road', month: 15, piece: null, routes: [], in: null, out: null, a_day: null }, { rp, clicked: 'R045' });
    ok("⭐ POLISH (sandbox; live 10 Nov: 'Pick a month' under Mar 2027): no 'Pick a month' button while a month is on screen; it stays when none is",
       !lost.includes('Pick a month</button>') && lost.includes('R045’s card</button>')
       && F.secselCardHTML({ kind: 'road', month: null, a_day: null, routes: [{ route_id: 'R050' }] }, { rp }).includes('Pick a month</button>'), lost);
    const cp = F.secselCopyParts(live, null, rp, 'https://x/map/', '10 Nov 2026').tsv.split('\n');
    // REVERSED 24 Nov 2026 (card 7): whole numbers (was '59.6 · 59.6 · 119.2' and '62.4 · 61.9 · 124.3')
    ok("POLISH Q1 (sandbox): Copy carries the same figures as the table", cp[3] === 'R050\tViaduct\tLandfill\t60\t59\t119' && cp[8] === 'Total\t\t\t63\t61\t124', cp.join(' | '));
    ok("POLISH Q4 (sandbox): the cover test — a box under the card, beside it, and touching its edge",
       F.secselCovers([760, 260, 960, 600], [620, 98, 1000, 620]) === true && F.secselCovers([330, 260, 530, 600], [620, 98, 1000, 620]) === false
       && F.secselCovers([400, 260, 620, 600], [620, 98, 1000, 620]) === false);
  }
  {
    const fn = n => { const i = code.indexOf("function " + n + "("); return i < 0 ? "" : code.slice(i, code.indexOf("\n    }\n", i) + 6); };
    const snap = fn("secselSnap"), open = fn("openRoadCard"), load = fn("loadRoadCard"), fit = fn("clearBoxOfCard"), close = fn("closeRoutePick"), near = fn("phoneTapNear");
    ok("⭐ POLISH (seen on live 10 Nov: a click ON R045's line, zoom 9.6, answered 'No route on this road'): the point asked about is moved onto the line that was hit; the card opens where the click was",
       /const f = fs\.find\(x => rid && x\.properties && String\(x\.properties\.route_id\) === String\(rid\)\) \|\| fs\[0\];\s*return f \? secselNearest\(f, e\.lngLat\) : e\.lngLat;/.test(snap)
       && open.includes("SECSEL.roadAt = { lngLat: e.lngLat, ask: secselSnap(e, clickedRid), point: e.point,")
       && load.includes("url = roadAtUrl(at.ask || at.lngLat, m, at.r, at.clicked);") && code.includes(".setLngLat(at.lngLat).setHTML(roadCardHTML())")
       && code.includes("url = roadAtUrl(secselNearest(f, e.lngLat), m, secselReachM(e.point), rid);"));
    ok("⭐ POLISH Q4 (seen on live 10 Nov: the card on the box): the map slides the box clear of the card — only when covered, once per box and card place, never zooming in, not on a phone",
       fit.includes("if (!SECSEL.area || !c || c.hidden || isPhoneShell() || (SECSEL.areaRes && SECSEL.areaRes.loading)) return;")
       && fit.includes("if (SECSEL.areaFit === key) return;") && fit.includes("if (!secselCovers([sw.x, ne.y, ne.x, sw.y], card)) return;")
       && fit.includes("map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: pad, maxZoom: map.getZoom(), duration: 400 });")
       && fit.includes("right: Math.round(m.width - card[0] + 24), bottom: foot + 24 }")
       && code.includes("placeAreaCard(c);\n        clearBoxOfCard(c);") && code.includes("{ placeAreaCard(c); clearBoxOfCard(c); }"));
    ok("⭐ POLISH Q5 (seen on live 10 Nov: 'R01' then 'R013' read 'R01R013'): the route picker's search is emptied each time it closes; the ticks stay",
       close.includes("const q = document.getElementById('route-pick-q'); if (q && q.value) { q.value = ''; renderRoutePick(); }") && !close.includes("ROUTE_PICK.sel.clear()"));
    ok("⭐ POLISH Q6 (seen on live 10 Nov: a click 5 px beside a line opened nothing): a computer's click reaches 6 px for the road card; a box being drawn, a lorry limit and a traffic limit keep the click",
       code.includes("const TAP_SLOP = 10, CLICK_SLOP = 6;") && near.includes("const box = [[e.point.x - slop, e.point.y - slop], [e.point.x + slop, e.point.y + slop]];")
       && near.includes("if (!phone && (typeof openRoadCard !== 'function' || (typeof SECSEL !== 'undefined' && SECSEL.drawing)")
       && near.includes("|| (typeof limitHitAt === 'function' && limitHitAt(e.point)))) return;")
       && near.includes("if (!phone && typeof TLIM_LAYERS !== 'undefined' && map.queryRenderedFeatures(e.point, { layers: TLIM_LAYERS.filter(has) }).length) return;"));
  }
  // ===== 10 Nov 2026 — road card edge (John's yes to notes/road-card-edge-mockup-1110) =====
  if (F) {
    ok("⭐ EDGE (seen on live 10 Nov: a card opened 60 px from the map's left edge read '…ar 2027'): a click near the left edge opens the card to its right, near the right edge to its left, else centred",
       F.secselSide(60, 1122, 1066) === 'left' && F.secselSide(199, 1122, 1066) === 'left' && F.secselSide(200, 1122, 1066) === ''
       && F.secselSide(560, 1122, 1066) === '' && F.secselSide(866, 1122, 1066) === '' && F.secselSide(867, 1122, 1066) === 'right' && F.secselSide(1100, 1122, 1066) === 'right');
    ok("⭐ EDGE: with the Conditions panel open the free map ends at its left edge (710 px here): a click at 600 opens to the left, at 400 stays centred",
       F.secselSide(600, 1122, 710) === 'right' && F.secselSide(400, 1122, 710) === '' && F.secselSide(100, 1122, 710) === 'left');
    ok("EDGE: a map narrower than a card each side picks the side with more room; no right edge given means the map's width",
       F.secselSide(100, 360, 304) === 'left' && F.secselSide(250, 360, 304) === 'right' && F.secselSide(300, 1000, 0) === '' && F.secselSide(900, 1000, 0) === 'right');
  }
  ok("⭐ EDGE: the popup's anchor is above / below plus that side, from the click's own point; the right edge is the Conditions panel while it shows on a wide screen, else the map buttons",
     code.includes("const side = secselSide(at.point.x, map.getContainer().clientWidth || 800, secselRightEdge());")
     // NARROWED 10 Nov 2026 (road card top): the same anchor, after "beside ||" for a short window's middle band
     && code.includes("anchor: beside || ((below ? 'top' : 'bottom') + (side ? '-' + side : '')), className: 'secsel-popup' })")
     && code.includes("if (w && getComputedStyle(w).display !== 'none' && window.innerWidth > 1023) return Math.round(w.getBoundingClientRect().left - m.left);")
     && code.includes("return Math.round(m.width - 56);"));
  // ===== 10 Nov 2026 — road card top (John's yes to the card under "Seen on the way", notes/frontier-public-map-mockup-1110) =====
  // Seen on live at 1422 x 677, Nov 2026: a road clicked at y = 300 opened its card ABOVE the click and the card's first
  // ~74 px (the road's name and its headline figure) sat under the figures bar. The map runs under that bar (98 px there);
  // the 9 Nov rule counted the timeline bar at the foot (94 px) and not the figures bar at the top.
  const room = F && F.secselRoom;
  ok("⭐ TOP: the pure rule exists (the card's room, from the click, the map's height, the timeline bar and the figures bar)", typeof room === 'function');
  if (typeof room === 'function') {
    const live = room(300, 677, 94, 98);          // the case seen on live: 202 px above the click under the bar, 283 below it
    ok("⭐ TOP (the live case, 1422 x 677): the room is counted from the bar, so below has more of it (283 against 202); the old rule (y < (H - foot) / 2) opened the card above",
       live.below === true && !(300 < (677 - 94) / 2));
    ok("⭐ TOP (the live case): neither side takes a whole card (290), so it opens BESIDE the click, centred, with twice the smaller room (404 - 34); opening below ran 13 px under the timeline bar in Chrome",
       live.beside === true && live.space === 2 * 202 - 34);
    ok("⭐ TOP: beside is only for a short window's middle band: the same click in a tall window, or one near the top or the foot of the short one, opens below or above as before",
       room(300, 900, 94, 98).beside === false && room(300, 900, 94, 98).below === true && room(300, 900, 94, 98).space === 806 - 300 - 34
       && room(150, 677, 94, 98).beside === false && room(150, 677, 94, 98).below === true
       && room(540, 677, 94, 98).beside === false && room(540, 677, 94, 98).below === false
       && [296, 320, 341, 372].every(y => room(y, 677, 94, 98).beside === true) && [290, 390].every(y => room(y, 677, 94, 98).beside === false));
    ok("TOP: a card beside the click is centred on it, so it never passes either bar: its room is twice the distance to the nearer one",
       [296, 320, 341, 372].every(y => room(y, 677, 94, 98).space === 2 * Math.min(y - 98, 583 - y) - 34));
    ok("⭐ TOP: a card that opens above the click fills only the room under the figures bar, never the bar's own 98 px",
       room(500, 677, 94, 98).below === false && room(500, 677, 94, 98).space === 500 - 98 - 34
       && room(500, 677, 94, 0).space === 500 - 34 && room(500, 677, 94, 98).space === room(500, 677, 94, 0).space - 98);
    ok("TOP: with no bar over the map (the phone, the big screen) the rule is the 9 Nov one: below in the upper half of the free map, above in the lower",
       [60, 150, 290].every(y => room(y, 677, 94, 0).below === (y < (677 - 94) / 2))
       && [292, 400, 560].every(y => room(y, 677, 94, 0).below === (y < (677 - 94) / 2))
       && room(200, 600, 0, 0).space === 600 - 200 - 34 && room(400, 600, 0, 0).space === 400 - 34);
    ok("TOP: the turning point moves down by half the bar: with a 98 px bar a click at 330 still opens below, at 345 above",
       room(330, 677, 94, 98).below === true && room(345, 677, 94, 98).below === false);
    ok("TOP: odd inputs are safe: nothing negative, a missing foot or bar counts as none, a bar taller than the free map leaves no room",
       room(10, 100, 0, 0).space === 56 && room(50, 100, 0, 0).space === 66 && room(50, 100).space === 66
       && room(40, 100, 0, 98).space === 0 && room(300, 677, 94, 700).space === 0 && room(-5, 677, 94, 98).space >= 0);
  }
  const besideOf = F && F.secselBeside;
  ok("⭐ TOP: beside the click means to its LEFT when a whole card (404 px) fits there (the pointer's hover tip sits to its right), else to its right, else '' and the card opens above or below",
     typeof besideOf === 'function'
     && besideOf(400, 1122, 1066) === 'left' && besideOf(900, 1122, 1066) === 'right' && besideOf(533, 1122, 1066) === 'right' && besideOf(404, 1122, 1066) === 'right'
     && besideOf(300, 700, 640) === '' && besideOf(300, 1122, 710) === 'left' && besideOf(350, 1122, 710) === ''
     && besideOf(500, 1000, 0) === 'right' && besideOf(100, 1000, 0) === 'left' && besideOf(700, 1000, 0) === 'right');
  let ste = null;
  const steFor = (mapRect, hudRect, display) => {
    try {
      return new Function("map", "document", "getComputedStyle", /function secselTopEdge\(\) \{[\s\S]*?\n    \}/.exec(code)[0] + "\nreturn secselTopEdge;")(
        { getContainer: () => ({ getBoundingClientRect: () => mapRect }) },
        { getElementById: id => (id === 'kpi-hud' && hudRect ? { getBoundingClientRect: () => hudRect } : null) },
        () => ({ display: display || 'flex' }))();
    } catch (e) { return 'threw: ' + e.message; }
  };
  const deskMap = { left: 300, top: 0, right: 1422, bottom: 677 }, deskHud = { left: 300, top: 26, right: 1422, bottom: 98 };
  try { ste = /function secselTopEdge\(\) \{[\s\S]*?\n    \}/.exec(code)[0]; } catch (e) {}
  ok("⭐ TOP (sandbox): the figures bar's bottom edge is read in the map's own px: 98 on live's desk layout, 72 when the map starts under the demo notice",
     !!ste && steFor(deskMap, deskHud) === 98 && steFor({ left: 300, top: 26, right: 1422, bottom: 677 }, deskHud) === 72);
  ok("TOP (sandbox): no bar, a hidden bar, or a bar that does not lie over the map counts as 0",
     !!ste && steFor(deskMap, null) === 0 && steFor(deskMap, deskHud, 'none') === 0
     && steFor({ left: 300, top: 100, right: 1422, bottom: 677 }, deskHud) === 0            // the bar sits wholly above the map
     && steFor({ left: 300, top: 0, right: 1422, bottom: 677 }, { left: 0, top: 26, right: 300, bottom: 98 }) === 0);   // beside it
  ok("⭐ TOP: both the choice of side and the card's own height use it; the old line that measured from the top of the map is gone",
     code.includes("const rm = secselRoom(at.point.y, H, foot, secselTopEdge()), below = rm.below;")
     && code.includes("const beside = rm.beside ? secselBeside(at.point.x, map.getContainer().clientWidth || 800, secselRightEdge()) : '';")
     && code.includes("const space = (a === 'left' || a === 'right') ? (2 * Math.min(y - t, H - foot - y) - 34)")
     && code.includes("? (H - foot - y - 34) : (y - t - 34);") && code.includes("const t = secselTopEdge(), a = String((p.options && p.options.anchor) || '');")
     && !code.includes("below = at.point.y < room / 2") && !code.includes(": (y - 34);"));
  let afp = null;
  try { afp = new Function(/function areaFromParam\(s\) \{[\s\S]*?\n    \}/.exec(code)[0] + "\nreturn areaFromParam;")(); } catch (e) {}
  ok("2.1-4 Q7 (sandbox): the link's box reads back, and anything that is not a box is no box",
     !!afp && JSON.stringify(afp('-0.96,52.49,-0.94,52.51')) === '[-0.96,52.49,-0.94,52.51]' && afp('1,2,3') === null && afp('3,2,1,4') === null
     && afp('a,b,c,d') === null && afp('') === null && afp('-0.9,53,-0.8,52') === null);

  // ===== 11 Nov 2026 — road card tall (seen on live at 1422 x 677, Jan 2028, whole-scheme zoom: a road card with the extra line
  // "R0xx: no loads in <month>" opened above a low click with its title 26 px under the figures bar). The card's fixed part (all
  // but its table) was ASSUMED 170 px; it measures 184 for an ordinary card and 210 with that line. It is now measured. =====
  const need = F && F.secselNeed;
  ok("⭐ TALL: the card's need is its measured fixed part + the table's first 90 px (or all of it, if shorter) + 20 for the tip and offset, never under the 290 an ordinary card always needed",
     typeof need === 'function' && need(184, 86) === 290 && need(184, 300) === 294 && need(210, 86) === 316 && need(210, 135) === 320 && need(243, 86) === 349
     && need(210, 5) === 290 && need(0, 0) === 290 && need() === 290 && need(NaN, NaN) === 290);
  let fitRoad = null;
  try { fitRoad = /function fitRoadPopup\(\) \{[\s\S]*?\n    \}/.exec(code)[0]; } catch (e) {}
  // fitRoadPopup against a stand-in popup: the map 1122 x 677 (a desk window), the timeline bar 94, the figures bar 98, the free map ends at 1066
  // o (12 Nov, road card beside the Conditions panel): { W, H, foot, right, fixed2 (the card's fixed part once narrowed), narrowed (it was narrowed before) }
  const roadFit = (fixed, nat, y, anchor, x, noTable, o) => {
    o = o || {};
    const sc = noTable ? null : { offsetHeight: 86, scrollHeight: nat, style: {} }, box = { offsetHeight: fixed + 86, offsetWidth: 360 };
    const widths = [];
    const pop = { options: { anchor }, moved: 0, setLngLat() { this.moved++; }, getLngLat: () => ({ lng: 0, lat: 0 }),
                  setMaxWidth(w) { widths.push(w); if (o.fixed2 != null && w !== '380px') box.offsetHeight = o.fixed2 + 86; else box.offsetHeight = fixed + 86; },
                  getElement: () => ({ querySelector: q => (q === '.secsel-scroll' ? sc : q === '.mapboxgl-popup-content' ? box : null) }) };
    let hushed = 0;
    const SEC = { roadPopup: pop, roadAt: { lngLat: {}, point: { x: x || 550, y } }, narrowed: o.narrowed ? 1 : 0 };
    try {
      new Function("SECSEL", "map", "document", "getComputedStyle", "secselTopEdge", "secselRightEdge", "secselRoom", "secselNeed", "secselSide", "secselBeside",
                   "SECSEL_MARGIN", "hoverGiveWay", "secselNarrow", fitRoad + "\nreturn fitRoadPopup;")(
        SEC,
        { getContainer: () => ({ clientWidth: o.W || 1122, clientHeight: o.H || 677 }), project: () => ({ x: x || 550, y }) },
        { documentElement: {} }, () => ({ getPropertyValue: () => (o.foot || 94) + 'px' }), () => 98, () => (o.right || 1066), F.secselRoom, F.secselNeed, F.secselSide, F.secselBeside, 14, () => { hushed++; }, F.secselNarrow)();
    } catch (e) { return { err: e.message }; }
    return { anchor: pop.options.anchor, moved: pop.moved, max: sc ? sc.style.maxHeight : null, hushed, widths, narrowed: SEC.narrowed };
  };
  if (typeof need === 'function' && fitRoad) {
    // the live case: y = 437, a card with the "no loads" line (fixed 210, three rows, 135 px of table) opened ABOVE the click
    const a = roadFit(210, 190, 437, 'bottom');
    ok("⭐ TALL (the live case, 1422 x 677): above a click at y = 437 a card with the 'no loads' line is given 437 - 98 - 34 - 210 + 14 = 109 px of table, so its top is AT the bar (437 - 20 - 210 - 109 = 98), not 26 px under it; the old fixed 170 gave 135 px",
       a.anchor === 'bottom' && a.max === '109px' && a.moved === 0 && 437 - 20 - 210 - 109 === 98 && 437 - 20 - 210 - (437 - 98 - 34 - 170) === 72);
    ok("TALL: an ordinary card (fixed 184) gets exactly what the fixed 170 gave it: the table's room is unchanged",
       roadFit(184, 190, 437, 'bottom').max === (437 - 98 - 34 - 170) + 'px' && roadFit(184, 190, 200, 'top').max === (583 - 200 - 34 - 170) + 'px');
    ok("⭐ TALL: a card too tall for the room it opened in is placed AGAIN, beside the click: at y = 290 an ordinary card (needs 290, has 293 below) stays below, one with the 'no loads' line (needs 316) goes to the left of the click",
       roadFit(184, 86, 290, 'top').anchor === 'top' && roadFit(184, 86, 290, 'top').moved === 0
       && roadFit(210, 86, 290, 'top').anchor === 'right' && roadFit(210, 86, 290, 'top').moved === 1);
    ok("TALL: beside the click its table has twice the smaller room (2 x 192 - 34 = 350, less the fixed part 210, plus the margin 14)",
       roadFit(210, 86, 290, 'top').max === (2 * 192 - 34 - 210 + 14) + 'px');
    ok("TALL: a tall card opened beside the click in the middle band stays there; one that opened above a low click and has room stays above; none is moved twice",
       roadFit(210, 86, 330, 'right').anchor === 'right' && roadFit(210, 86, 330, 'right').moved === 0 && roadFit(236, 190, 520, 'bottom').anchor === 'bottom');
    ok("TALL: the table is never squeezed under 48 px, and a card with no table (loading, nothing approved) is left alone",
       roadFit(340, 190, 300, 'right').max === '48px' && roadFit(210, 86, 300, 'top', 550, true).moved === 0 && roadFit(210, 86, 300, 'top', 550, true).anchor === 'top'
       && roadFit(210, 86, 300, 'top', 550, true).max === null);
    ok("TALL: the hover tip gives way to the card once it is placed again (the card may now lie where the tip is drawn)",
       roadFit(210, 190, 437, 'bottom').hushed === 1);
  } else ok("⭐ TALL (sandbox): fitRoadPopup could not be read", false);
  ok("⭐ TALL (source): the fixed part is measured from the card, the old fixed 170 is gone, and the card is placed again with the real need",
     code.includes("let fixed = (sc && box) ? Math.max(0, box.offsetHeight - sc.offsetHeight) : 0;") && !code.includes("space - 170")
     && code.includes("const rm = secselRoom(at.point.y, H, foot, secselTopEdge(), secselNeed(fixed, sc.scrollHeight));")
     && code.includes("if (want !== p.options.anchor) { p.options.anchor = want; p.setLngLat(p.getLngLat()); }")
     && code.includes("const SECSEL_MINROW = 90, SECSEL_MARGIN = 14;"));

  // ===== 12 Nov 2026 — road card beside the Conditions panel (A1-L1; seen on live, Apr 2027, 1422 x 701: the B6047 card with its
  // limit line, clicked at map (350, 351) with the Conditions panel open, opened ABOVE the click with its title 28 px under the
  // figures bar: 350 px of map on its left, 360 to the panel on its right, and a card beside the click wants 404). =====
  const narrow = F && F.secselNarrow;
  ok("⭐ BESIDE (pure): where neither side has a whole 404 px, the card goes beside the click on the side with more room, at its own width narrowed to the room: the live case (click 350, free map ends 710, card 360) = to the RIGHT of the click, 342 px",
     typeof narrow === 'function' && JSON.stringify(narrow(350, 1122, 710, 360)) === '{"anchor":"left","w":342}');
  ok("BESIDE (pure): a side with at least the card's own width keeps it whole; the left of the click wins a tie (the hover tip is on the right); a side under 300 px is no side; neither = the old placing",
     typeof narrow === 'function' && JSON.stringify(narrow(200, 1122, 1066, 360)) === '{"anchor":"left","w":360}'
     && JSON.stringify(narrow(400, 1122, 800, 360)) === '{"anchor":"right","w":360}'
     && JSON.stringify(narrow(100, 1122, 380, 360)) === '{"anchor":"","w":0}' && JSON.stringify(narrow(311, 1122, 600, 360)) === '{"anchor":"","w":0}'
     && narrow(250, 1122, 580, 360).anchor === 'left' && narrow(250, 1122, 580, 360).w === 312);
  ok("BESIDE (pure): a card with no width measured (0, NaN) is taken as the old 404 and narrowed to the room",
     typeof narrow === 'function' && narrow(350, 1122, 710, 0).w === 342 && narrow(350, 1122, 710, NaN).w === 342);
  if (typeof narrow === 'function' && fitRoad) {
    // the live case in the stand-in: the map 1122 x 701, the timeline bar 103, the figures bar 98, the panel's edge 710, the click (350, 351), fixed part 213, table 605 px tall
    const live = { W: 1122, H: 701, foot: 103, right: 710 };
    const b = roadFit(213, 605, 351, 'bottom', 350, false, live);
    ok("⭐ BESIDE (the live case): the card opened above the click, squeezed (253 - 34 - 213 + 14 = 20 px of table, under the 48 floor), is placed to the RIGHT of the click, narrowed to 342 px; its table then has twice the smaller room (2 x 247 - 34 - 213 + 14 = 261 px); the old code left it above with 48 px",
       b.anchor === 'left' && b.moved === 1 && b.widths.join() === '342px' && b.narrowed === 1 && b.max === '261px');
    ok("⭐ BESIDE (the live case, geometry): the card's top = 351 - (213 + 261 + 20) / 2 is not under the figures bar (98) and its foot not over the timeline bar (701 - 103 = 598)",
       Math.round(351 - (213 + 261 + 20) / 2) >= 98 && Math.round(351 + (213 + 261 + 20) / 2) <= 598);
    const lowerB = roadFit(213, 605, 342, 'top', 350, false, live);
    ok("BESIDE: the lower spot (click 342, the card opened BELOW and 17 px over the timeline bar) is placed beside the click too",
       lowerB.anchor === 'left' && lowerB.widths.join() === '342px');
    const fits = roadFit(213, 605, 400, 'bottom', 350, false, live);
    ok("BESIDE: a click that keeps the table's 48 px floor above it (y 400: 400 - 98 - 34 - 213 + 14 = 69 px) is NOT moved and not narrowed: the old placing stands",
       fits.anchor === 'bottom' && fits.moved === 0 && fits.widths.length === 0 && fits.max === '69px');
    const none = roadFit(213, 605, 351, 'bottom', 260, false, { W: 1122, H: 701, foot: 103, right: 520 });
    ok("BESIDE: where neither side has 300 px (click 260, free map ends 520: 248 each side) the card keeps the old placing, its width untouched",
       none.anchor === 'bottom' && none.widths.length === 0 && none.narrowed === 0);
    const noRoom = roadFit(213, 605, 351, 'bottom', 350, false, { W: 1122, H: 701, foot: 103, right: 710, fixed2: 520 });
    ok("BESIDE: if narrowing makes the card so tall that even beside the click the table would be under 48 px, it is put back to its own width and keeps the old placing",
       noRoom.anchor === 'bottom' && noRoom.widths.join() === '342px,380px' && noRoom.narrowed === 0);
    const again = roadFit(213, 605, 400, 'bottom', 350, false, Object.assign({ narrowed: 1 }, live));
    ok("BESIDE: a card narrowed the last time is measured at its own width again (setMaxWidth back to 380 px) before it is placed",
       again.widths[0] === '380px' && again.narrowed === 0 && again.anchor === 'bottom');
    ok("BESIDE: the Conditions panel closed (the free map ends at the map's right edge less the buttons, 1066): the same click is placed by the old middle-band rule, not narrowed",
       roadFit(213, 605, 351, 'bottom', 350, false, { W: 1122, H: 701, foot: 103, right: 1066 }).widths.length === 0);
  } else ok("⭐ BESIDE (sandbox): fitRoadPopup or secselNarrow could not be read", false);
  ok("⭐ BESIDE (source): the narrowing is used only where the table would fall under its 48 px floor, and the card is measured at its own width each time",
     code.includes("const SECSEL_GAP = 12, SECSEL_MINW = 300, SECSEL_EDGE = 6;") && code.includes("function secselNarrow(x, W, right, natW) {")
     && code.includes("if (room0 - fixed + SECSEL_MARGIN < 48) {") && code.includes("p.setMaxWidth(nar.w + 'px'); SECSEL.narrowed = 1;")
     && code.includes("if (SECSEL.narrowed) { try { p.setMaxWidth('380px'); } catch (e) {} SECSEL.narrowed = 0; }"));

  // ===== 11 Nov 2026 — map popup top (seen on live at 1422 x 677, the road card's live check: a holding area's popup,
  // placed by the map above its point, ran 75 -> 308 with the figures bar's edge at 98: its title 23 px under the bar) =====
  const place = F && F.popupPlace;
  ok("⭐ POPUP TOP: the pure rule exists (where a popup the map would place itself must go to clear both bars)", typeof place === 'function');
  if (typeof place === 'function') {
    // live's desk layout: the map 1122 x 677, the timeline bar 94, the figures bar's edge at 98, the free map ends at 1066
    const P = (x, y, w, h, off, top) => place(x, y, w, h, 1122, 677, 94, top === undefined ? 98 : top, 1066, off || 0);
    ok("⭐ POPUP TOP (the live case): a 243 px popup at y = 324 has 226 px above it under the bar and 259 below: it opens BELOW its point; the map alone put it above, 23 px under the bar",
       P(550, 324, 240, 243).anchor === 'top' && P(550, 324, 240, 243).cap === 0 && (324 - 243) < 98);
    ok("⭐ POPUP TOP: where the place above the point is clear of the bar the map keeps its own place ('' = nothing is changed)",
       P(550, 400, 240, 243).anchor === '' && P(550, 347, 240, 243).anchor === '' && P(550, 346, 240, 243).anchor !== '');
    ok("⭐ POPUP TOP: with no bar over the map (the phone, the big screen) nothing is changed at all, whatever the point",
       [10, 100, 324, 340, 560].every(y => P(550, y, 240, 243, 0, 0).anchor === '' && P(550, y, 240, 600, 0, 0).cap === 0));
    ok("⭐ POPUP TOP: a popup that fits neither above nor below (a short window, the point mid-map) opens BESIDE its point, centred, as the road card: to the left where its width fits, else to the right",
       P(550, 340, 240, 243).anchor === 'right' && P(550, 340, 240, 243).cap === 0 && P(200, 340, 240, 243).anchor === 'left');
    ok("⭐ POPUP TOP: a popup too tall for any of the three opens on the side with more room and is capped to that room, never under a bar",
       P(550, 340, 240, 500).anchor === 'top' && P(550, 340, 240, 500).cap === 583 - 340 - 6
       && P(550, 345, 240, 500).anchor === 'bottom' && P(550, 345, 240, 500).cap === 345 - 98 - 6);
    ok("POPUP TOP: near the map's left or right edge the corner is kept as the map would choose it",
       P(50, 324, 240, 243).anchor === 'top-left' && P(1100, 324, 240, 243).anchor === 'top-right' && P(550, 324, 240, 243).anchor === 'top');
    ok("POPUP TOP: the popup's own offset counts (a traffic limit's is 18 px): 259 px below is enough for 243 + 6, not for 243 + 18 + 6",
       P(550, 324, 240, 243, 0).anchor === 'top' && P(550, 324, 240, 243, 18).anchor !== 'top' && P(550, 324, 240, 243, 18).anchor !== '');
    ok("POPUP TOP: odd inputs are safe: no size, a point under the bar or under the timeline bar, a missing foot",
       P(550, 324, 240, 0).anchor === '' && P(550, 50, 240, 243).anchor === '' && P(550, 640, 240, 243).anchor === ''
       && place(550, 200, 240, 243, 1122, 677, undefined, 98, 1066).anchor === 'top');
    // every point between the bars, four popup sizes, three offsets: the box the rule gives never crosses either bar
    let crossed = 0, seen = 0;
    for (const h of [120, 243, 320, 520]) for (const off of [0, 8, 18]) for (let y = 99; y <= 582; y += 3) {
      const r = P(550, y, 240, h, off); seen++;
      const hh = r.cap ? Math.min(h, r.cap) : h;
      let a, b;
      if (r.anchor === '' || r.anchor.indexOf('bottom') === 0) { a = y - off - hh; b = y - off; }
      else if (r.anchor.indexOf('top') === 0) { a = y + off; b = y + off + hh; }
      else { a = y - hh / 2; b = y + hh / 2; }
      if (a < 98 || b > 583) crossed++;
    }
    ok("⭐ POPUP TOP: at every height between the bars, for four popup sizes and three offsets, the popup's box stays between the figures bar and the timeline bar (" + seen + " cases)",
       seen > 1500 && crossed === 0);
  }
  // popupFit, run against a stand-in popup
  let fitSrc = null;
  try { fitSrc = /function popupFit\(pop\) \{[\s\S]*?\n    \}/.exec(code)[0]; } catch (e) {}
  const watched = [];
  function FakeRO(cb) { this.cb = cb; this.seen = []; this.off = 0; watched.push(this); }
  FakeRO.prototype.observe = function (n) { this.seen.push(n); };
  FakeRO.prototype.disconnect = function () { this.off++; };
  const fitRun = (pop, y, hud, RO) => {
    try {
      new Function("map", "document", "getComputedStyle", "popupPlace", "secselTopEdge", "secselRightEdge", "ResizeObserver", fitSrc + "\nreturn popupFit;")(
        { getContainer: () => ({ clientWidth: 1122, clientHeight: 677 }), project: () => ({ x: 550, y }) },
        { documentElement: {} }, () => ({ getPropertyValue: () => '94px' }), place, () => (hud === undefined ? 98 : hud), () => 1066, RO)(pop);
      return true;
    } catch (e) { return 'threw: ' + e.message; }
  };
  const fakePop = (h, opts, open) => {
    const box = { offsetHeight: h - 10, style: {} }, pop = { options: opts || {}, moved: 0, box,
      isOpen: () => open !== false, getLngLat: () => ({ lng: 0, lat: 0 }), setLngLat() { this.moved++; return this; },
      getElement: () => ({ offsetWidth: 240, offsetHeight: h, querySelector: q => (q === '.mapboxgl-popup-content' ? box : null) }) };
    return pop;
  };
  const p1 = fakePop(243), p2 = fakePop(243, { anchor: 'bottom-left' }), p3 = fakePop(243, {}, false), p4 = fakePop(243), p5 = fakePop(500), p6 = fakePop(243);
  ok("⭐ POPUP TOP (sandbox): the live case is given the anchor 'top' and drawn again once",
     !!fitSrc && typeof place === 'function' && fitRun(p1, 324) === true && p1.options.anchor === 'top' && p1.moved === 1 && p1.wsPlaced === true);
  ok("⭐ POPUP TOP (sandbox): a popup with its own anchor (the road card) and a popup that is not open are left alone",
     !!fitSrc && fitRun(p2, 324) === true && p2.options.anchor === 'bottom-left' && p2.moved === 0 && fitRun(p3, 324) === true && p3.moved === 0 && !p3.options.anchor);
  ok("POPUP TOP (sandbox): a popup the map already places clear of the bar is not touched, nor is any popup where no bar lies over the map",
     !!fitSrc && fitRun(p4, 400) === true && p4.moved === 0 && !p4.options.anchor && !p4.wsPlaced && fitRun(p6, 324, 0) === true && p6.moved === 0 && !p6.options.anchor);
  ok("⭐ POPUP TOP (sandbox): a popup too tall for the room is capped (its box scrolls inside): 583 - 340 - 6 less its 10 px tip",
     !!fitSrc && fitRun(p5, 340) === true && p5.options.anchor === 'top' && p5.box.style.maxHeight === (583 - 340 - 6 - 10) + 'px' && p5.box.style.overflowY === 'auto');
  ok("POPUP TOP (sandbox): placed again when its words change: a popup placed below that now sits clear goes back to the map's own place, and its cap is cleared",
     !!fitSrc && (() => { const was = p5.options.anchor; p5.getElement = () => ({ offsetWidth: 240, offsetHeight: 120, querySelector: () => p5.box });
                          fitRun(p5, 400); return was === 'top' && p5.options.anchor === undefined && p5.box.style.maxHeight === ''; })());
  // a picture that arrives after the popup opened (a place's street picture): the popup's box is watched and placed again
  const p7 = fakePop(243);
  const grew = (() => {
    if (!fitSrc || typeof place !== 'function') return {};
    fitRun(p7, 400, 98, FakeRO);                                   // clear of the bar: the map's own place, but watched
    const ro = watched[watched.length - 1], n0 = watched.length, untouched = !p7.options.anchor && p7.moved === 0;
    fitRun(p7, 400, 98, FakeRO);                                   // a second fit watches nothing new
    const once = watched.length === n0 && ro.seen.length === 1 && ro.seen[0] === p7.box;
    p7.getElement = () => ({ offsetWidth: 240, offsetHeight: 420, querySelector: () => p7.box });   // the picture came: 420 px, no room above
    p7.box.offsetHeight = 410;
    fitRun(p7, 400, 98, FakeRO);
    return { untouched, once, after: p7.options.anchor, cap: p7.box.style.maxHeight, isFn: typeof ro.cb === 'function' };
  })();
  ok("⭐ POPUP TOP (sandbox): every popup the map places is watched once, even one that needed no change, and one that grows after it opened (a street picture) is placed again: 420 px at y = 400 goes above, capped under the bar",
     grew.untouched === true && grew.once === true && grew.isFn === true && grew.after === 'bottom' && grew.cap === (400 - 98 - 6 - 10) + 'px'
     && code.includes("pop.wsWatch = new ResizeObserver(() => { if (++pop.wsN > 12) { pop.wsWatch.disconnect(); return; } popupFit(pop); });"));
  // the one hook
  let hookSrc = null;
  try { hookSrc = /if \(typeof mapboxgl !== 'undefined' && mapboxgl\.Popup && mapboxgl\.Popup\.prototype && !mapboxgl\.Popup\.prototype\.wsFitted\) \{[\s\S]*?\n    \}/.exec(code)[0]; } catch (e) {}
  const hooked = (() => {
    try {
      const calls = [], fits = []; let gave = 0;
      function Popup() {}
      Popup.prototype.addTo = function (m) { calls.push(['addTo', m]); return this; };
      Popup.prototype.setDOMContent = function (n) { calls.push(['setDOMContent', n]); return this; };
      const gl = { Popup };
      const run = new Function("mapboxgl", "popupFit", "hoverGiveWay", hookSrc);
      run(gl, p => fits.push(p), () => { gave++; }); run(gl, p => fits.push(p), () => { gave++; });          // twice: the second must not wrap again
      const pop = new Popup(), r1 = pop.addTo('MAP'), r2 = pop.setDOMContent('NODE');
      return { ok: r1 === pop && r2 === pop && calls.length === 2 && calls[0][1] === 'MAP' && calls[1][1] === 'NODE' && fits.length === 2 && fits[0] === pop && gave === 2,
               flag: Popup.prototype.wsFitted === true };
    } catch (e) { return { ok: false, err: e.message }; }
  })();
  ok("⭐ POPUP TOP (sandbox): ONE hook places every popup when it opens and when its words change; it hands back the popup as before and is never applied twice",
     !!hookSrc && hooked.ok === true && hooked.flag === true);
  // the pointer's hover tip (drawn 16 px below and right of the pointer) gives way to an open popup it would lie over
  let giveSrc = null;
  try { giveSrc = /function hoverGiveWay\(\) \{[\s\S]*?\n    \}/.exec(code)[0]; } catch (e) {}
  const giveRun = (tip, boxes, hidden) => {
    const card = { hidden: !!hidden, getBoundingClientRect: () => tip };
    try {
      new Function("document", giveSrc + "\nreturn hoverGiveWay;")(
        { getElementById: id => (id === 'route-hover-card' ? card : null), querySelectorAll: q => (q === '.mapboxgl-popup-content' ? boxes.map(b => ({ getBoundingClientRect: () => b })) : []) })();
    } catch (e) { return 'threw: ' + e.message; }
    return card.hidden;
  };
  const tipAt = { left: 876, top: 298, right: 1100, bottom: 330 };          // the pointer at (860, 282), a road under a place's marker
  ok("⭐ POPUP TOP (sandbox, seen in Chrome: the road's hover tip lay over the title of a popup that opened below its point): the tip is hidden when it would lie over an open popup",
     !!giveSrc && giveRun(tipAt, [{ left: 741, top: 306, right: 981, bottom: 560 }]) === true);
  ok("POPUP TOP (sandbox): the tip stays where no popup is open, where the open popup is clear of it (a popup above the point), and a hidden tip stays hidden",
     !!giveSrc && giveRun(tipAt, []) === false && giveRun(tipAt, [{ left: 741, top: 40, right: 981, bottom: 272 }]) === false
     && giveRun(tipAt, [{ left: 400, top: 200, right: 640, bottom: 450 }, { left: 1100, top: 330, right: 1300, bottom: 500 }]) === false
     && giveRun(tipAt, [{ left: 741, top: 306, right: 981, bottom: 560 }], true) === true);
  ok("⭐ POPUP TOP: the tip gives way both when a popup opens (the hook) and when the pointer moves on (the end of setRouteHover)",
     code.includes("const r = was.apply(this, arguments); popupFit(this); hoverGiveWay(); return r; };")
     && /card\.style\.top = Math\.max\(8, Math\.round\(y\)\) \+ 'px';\s*if \(typeof hoverGiveWay === 'function'\) hoverGiveWay\(\);\s*\}/.test(code));
  const sites = (code.match(/new mapboxgl\.Popup\(/g) || []).length, anchored = (code.match(/new mapboxgl\.Popup\(\{[^}]*\banchor:/g) || []).length;
  ok("⭐ POPUP TOP: the page opens " + sites + " kinds of popup and only the road card names its own anchor; the others go through the hook, so a new popup needs nothing extra",
     sites >= 19 && anchored === 1 && code.includes("if (pop.options.anchor && !pop.wsPlaced) return;")
     && code.includes("secselTopEdge(), secselRightEdge(), off);") && code.includes("['addTo', 'setDOMContent'].forEach(k => {"));
  // ===== 11 Nov 2026 — one popup from one click (John's yes to P2; seen on live: Brook Pit answered a click with its own
  // popup AND the road card under it, Langton Compound with its popup AND the haul road's) =====
  let mhSrc = null;
  try { mhSrc = /const MARKER_CLICK_LAYERS = \[[^\]]*\];\s*function markerHitAt\(point\) \{[\s\S]*?\n    \}/.exec(code)[0]; } catch (e) {}
  const mhRun = (have, hits, point) => {
    try {
      const asked = [];
      const fn = new Function("map", mhSrc + "\nreturn markerHitAt;")(
        { getLayer: l => have.includes(l), queryRenderedFeatures: (pt, o) => { asked.push(o.layers.join(',')); if (hits === 'throw') throw new Error('x'); return hits; } });
      return { hit: fn(point === undefined ? { x: 5, y: 5 } : point), asked };
    } catch (e) { return { hit: 'threw: ' + e.message, asked: [] }; }
  };
  ok("⭐ ONE POPUP (sandbox): a place's or a gate's marker under the click is found on the two marker layers, and only on those that exist",
     !!mhSrc && mhRun(['locations', 'site-gates'], [{}]).hit === true && mhRun(['locations', 'site-gates'], [{}]).asked[0] === 'locations,site-gates'
     && mhRun(['locations'], [{}]).asked[0] === 'locations' && mhRun(['locations', 'site-gates'], []).hit === false);
  ok("ONE POPUP (sandbox): no marker layer on the map, no point, or a map that will not answer counts as no marker (the road answers as before)",
     !!mhSrc && mhRun([], [{}]).hit === false && mhRun([], [{}]).asked.length === 0 && mhRun(['locations'], [{}], null).hit === false
     && mhRun(['locations'], 'throw').hit === false);
  const gives = "if (typeof markerHitAt === 'function' && markerHitAt(e.point)) return;";
  ok("⭐ ONE POPUP: a route line's click gives way to a marker, as it has to a traffic limit's sign since 13 Oct (the limit's line still stands)",
     code.includes("if(typeof limitHitAt === 'function' && limitHitAt(e.point)) return;")
     && /if\(typeof limitHitAt === 'function' && limitHitAt\(e\.point\)\) return;[^\n]*\n\s*if\(typeof markerHitAt === 'function' && markerHitAt\(e\.point\)\) return;/.test(code));
  ok("⭐ ONE POPUP: a shared section, a zone and a haul road give way to a marker too, each before it opens anything",
     new RegExp("map\\.on\\('click', 'road-load-line', \\(e\\) => \\{\\s*if \\(!e\\.features \\|\\| !e\\.features\\.length \\|\\| !RL\\.month\\) return;\\s*" + gives.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(code)
     && new RegExp("map\\.on\\('click', 'zone-fill', \\(e\\) => \\{\\s*if \\(!e\\.features \\|\\| !e\\.features\\.length\\) return;\\s*" + gives.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(code)
     && new RegExp("map\\.on\\('click', 'temp-haul-lines', \\(e\\) => \\{\\s*if \\(!e\\.features \\|\\| !e\\.features\\.length\\) return;\\s*" + gives.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(code));
  ok("⭐ ONE POPUP (seen in Chrome: a site on the alignment opened its popup AND the work section's): the alignment's line and its boundary ticks give way to a marker too",
     /map\.on\('click', lId, \(e\) => \{\s*if \(typeof markerHitAt === 'function' && markerHitAt\(e\.point\)\) return;[^\n]*\n\s*const p = \(e\.features && e\.features\[0\] && e\.features\[0\]\.properties\) \|\| \{\};[\s\S]{0,220}?const ch = \(v\) =>/.test(code)
     && /map\.on\('click', lId, \(e\) => \{\s*if \(typeof markerHitAt === 'function' && markerHitAt\(e\.point\)\) return;[^\n]*\n\s*const p = \(e\.features && e\.features\[0\] && e\.features\[0\]\.properties\) \|\| \{\};\s*const gone = /.test(code)
     && (code.match(/markerHitAt\(e\.point\)\) return;/g) || []).length === 7);   // NARROWED 12 Nov 2026 (A1-L4): 6 -> 7, the traffic limit's zone popup asks too (map_limit_popup.js)
  ok("⭐ ONE POPUP: over a marker the road's hover tip gives way (it promised the road's card), through the tip's own hidden path",
     /if \(!card\) return;\s*if \(f && e && e\.point && typeof markerHitAt === 'function' && markerHitAt\(e\.point\)\) e = null;\s*if \(!f \|\| !e \|\| !e\.point \|\| isPhoneShell\(\)/.test(code));
  ok("ONE POPUP: the marker's own clicks are untouched, and a near miss on a road already stood aside for a marker (the clickable list names both layers)",
     /map\.on\('click', 'locations', \(e\) => \{\s*if \(!e\.features \|\| !e\.features\.length\) return;\s*(?:\{ const top = [^\n]*\n\s*)?const p = e\.features\[0\]\.properties;/.test(code)
     && /map\.on\('click', 'site-gates', \(e\) => \{\s*if \(!e\.features \|\| !e\.features\.length\) return;\s*(?:\{ const top = [^\n]*\n\s*)?new mapboxgl\.Popup/.test(code)
     && /const CLICKABLE_LAYERS = \[[^\]]*'site-gates',\s*'locations'/.test(code) && code.includes("if (typeof clickableAt === 'function' && clickableAt(e.point)) return;"));
  ok("POPUP TOP: in the Dark look a popup beside its point has a tip that points sideways (the plain Dark rule coloured the two edges that must stay clear)",
     html.includes('html[data-look="dark"] .mapboxgl-popup-anchor-left .mapboxgl-popup-tip{ border-top-color:transparent; border-bottom-color:transparent; border-right-color:var(--surface); }')
     && html.includes('html[data-look="dark"] .mapboxgl-popup-anchor-right .mapboxgl-popup-tip{ border-top-color:transparent; border-bottom-color:transparent; border-left-color:var(--surface); }'));
}

// ===== 10 Nov 2026 — map drawer polish (live test findings 4, 7, 8; John's yes to notes/map-drawer-polish-mockup-1110) =====
{
  ok("⭐ DRAWER (finding 4, seen on live: the timeline bar over the drawer's lower rows): while the bar is open the drawer keeps its foot clear by the bar's measured height",
     html.includes("body.timeline-on #route-drawer{ padding-bottom:var(--tl-foot, 0px); }"));
  ok("⭐ DRAWER (finding 4: the Conditions panel over 'Trips / day / lorry'): opening the drawer marks the body, closing it unmarks it, and both re-place the Conditions panel",
     /function showDrawerTab\(tab\)\{[\s\S]*?classList\.add\('open'\);\s*document\.body\.classList\.add\('drawer-open'\);\s*if \(typeof positionWarnStack === 'function'\) positionWarnStack\(\);\s*\}/.test(code)
     && /function closeDrawer\(\)\{\s*document\.getElementById\('route-drawer'\)\.classList\.remove\('open'\);\s*document\.body\.classList\.remove\('drawer-open'\);\s*if \(typeof positionWarnStack === 'function'\) positionWarnStack\(\);\s*\}/.test(code));
  ok("⭐ DRAWER: at a desk the Conditions panel ends 12 px above the drawer (its top is at 54vh; the panel starts at 84 px, 110 on a demo) and scrolls, with or without the timeline",
     html.includes("body.drawer-open #tl-warnings, body.drawer-open.timeline-on #tl-warnings{ max-height:max(120px, calc(54vh - 96px)); }")
     && html.includes("body.drawer-open.has-demo-notice #tl-warnings, body.drawer-open.timeline-on.has-demo-notice #tl-warnings{ max-height:max(120px, calc(54vh - 122px)); }")
     && html.includes("body.drawer-open #tl-warnings > *{ flex:0 0 auto; }"));
  ok("DRAWER: the desk rule comes after the timeline's own max-height (same weight or more, later wins)",
     html.indexOf("body.drawer-open #tl-warnings, body.drawer-open.timeline-on #tl-warnings{") > html.indexOf("body.timeline-on #tl-warnings{ max-height:min(60vh, 520px,"));
  ok("⭐ DRAWER: on a tablet (the panel spans the screen) its floor is the drawer's top while the drawer is open",
     code.includes("if (document.body.classList.contains('drawer-open')) floor = Math.min(floor, Math.round(window.innerHeight * 0.54) - 12);")
     && html.includes("height:46vh; max-height:46vh;"));
  ok("⭐ DEMO BAR (finding 8, seen on live: the export card's top edge at 12 px, over the bar): the export card and the share card are centred under the notice and no taller than the room under it",
     html.includes("body.has-demo-notice #share-panel, body.has-demo-notice #rme-panel{ top:calc(50% + var(--notice-h, 26px) / 2); max-height:calc(100vh - 24px - var(--notice-h, 26px)); }")
     && html.indexOf("body.has-demo-notice #share-panel, body.has-demo-notice #rme-panel{") > html.indexOf("#rme-panel{ position:fixed;"));
  ok("⭐ CARBON WORDS (finding 7: R045 charges 43 % of the way back, the card said 'both legs'): the CO₂e card says what is counted, true for all three return journeys",
     // NARROWED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A1 "This route"; John's "Yes, option A"): what is counted is
     // said in the card's "i" (the card is a figure and a label now), in words still true for all three return journeys
     code.includes("exhaust emissions of each loaded journey and the scheme’s share of the empty return")
     && code.includes("'CO₂e (est.)' + co2Words + tip")
     && !code.includes("'both legs'") && !/CO₂e \(est\.\)','both legs/.test(code) && !/both legs/.test(code.slice(code.indexOf("function rsFactsHTML"), code.indexOf("function rsCtlHTML"))));
  // REVERSED 12 Nov 2026 (claude/ui-map-forecast-detail-1111, option A1 "This route"; John's "Yes, option A"), his call 4: the
  // round-trip distance card and "Total trips · one-way loaded runs" are gone (six cards for ten): the one-way distance and
  // "Loads in all" stay. The carbon words still name no setting, share or method
  ok("CARBON WORDS: the distance card is the one-way distance and the loads card reads 'Loads in all' (were four cards); the carbon words name no setting, share or method",
     code.includes("'One way, by road'") && code.includes("'Loads in all'")
     && !code.includes("'Round trip','Loaded out, empty back'") && !code.includes("'Total trips','one-way loaded runs'")
     && !/scheme’s share[^']*(43|per cent|%|return_mode|RICS)/.test(code));
}

// ---- 10 Nov 2026 (claude/map-first-view, frontier check Ideas 1 and 3, John's F1 / F2): the map opens on this month, a
// cleared month travels in the link as month=none, and the title block says when the forecast last changed. Every pin
// below fails on main 992c4d3 (no firstViewMonth, no month=none, "Approved plan · forecast" hard-coded).
{
  const fvBody = cut0(code, "function firstViewMonth(){", "function announceTimeline(");
  ok("⭐ FIRST VIEW: firstViewMonth is today's month clamped to the plan's first and last month with volume, null with no plan",
     /const span = TL\.matrix && TL\.matrix\.span;\s*if\(!span\) return null;\s*return Math\.min\(span\[1\], Math\.max\(span\[0\], currentMonthIndex\(\)\)\);/.test(fvBody));
  {
    let F = null, err = "";
    const TL = { matrix: null };
    let now = 11;
    try { F = new Function("TL", "currentMonthIndex", fvBody + "\nreturn firstViewMonth;")(TL, () => now); } catch (e) { err = String(e); }
    ok("FIRST VIEW (sandbox): firstViewMonth runs", !!F, err);
    if (F) {
      ok("⭐ FIRST VIEW (sandbox): no plan with volume = no month (the map stays on 'No month on screen')", F() === null);
      TL.matrix = { span: [3, 40] };
      ok("⭐ FIRST VIEW (sandbox): inside the plan = this month", (now = 11, F()) === 11);
      ok("⭐ FIRST VIEW (sandbox): before the plan's first month = its first month", (now = 1, F()) === 3);
      ok("⭐ FIRST VIEW (sandbox): after its last month = its last month", (now = 55, F()) === 40);
    }
  }
  const avBody = cut0(code, "function applyViewFromUrl() {", "function applyPendingRestr()");
  ok("⭐ FIRST VIEW: with no month in the link the map opens on firstViewMonth once the months are in; a link's month still wins",
     /const firstView = !v\.month && !v\.noMonth && !\(v\.layers && v\.layers\.indexOf\('forecast'\) >= 0\);/.test(avBody)
     && /if \(v\.month\) ensureTimelineMatrix\(\)\.then\(\(\) => pickMonth\(v\.month\)\)\.catch\(\(\) => \{\}\)\.then\(done\);\s*else if \(firstView\) ensureTimelineMatrix\(\)\.then\(/.test(avBody)
     && /if \(m && !TL\.on && !TL\.cleared && !TL\.playing && !\(fc && fc\.checked\)\) pickMonth\(m\);/.test(avBody));
  ok("⭐ FIRST VIEW: a cleared month (closeTimeline) is remembered and a month on screen (openTimeline) forgets it",
     /function closeTimeline\(\)\{[\s\S]{0,200}TL\.cleared = true;/.test(code) && /function openTimeline\(\)\{[\s\S]{0,120}TL\.cleared=false;/.test(code)
     && /if \(v\.noMonth && !v\.month\) TL\.cleared = true;/.test(avBody));
  ok("⭐ FIRST VIEW: the link of a cleared view says month=none, and the share link and the QR's short form carry it",
     /else if \(v\.noMonth\) q\.set\('month', 'none'\);/.test(code) && /out\.noMonth = q\.get\('month'\) === 'none';/.test(code)
     && /month: TL\.on \? TL\.month : null, noMonth: !TL\.on && !!TL\.cleared,/.test(code)
     && code.includes("encodeView({ month: v.month, noMonth: v.noMonth, layers: VIEW.defaults, filters: {} }, VIEW.defaults)"));
  {
    const ev = cut0(code, "function encodeView(v, defaults) {", "function selectedText(id)");
    let E = null, err = "";
    try {
      E = new Function("BASEMAP_LINK", "LIGHT_PRESETS", "VIEW_FILTER_KEYS", "monthParam", "monthFromParam", "basemapFromKey", "areaFromParam",
        ev + "\nreturn { encodeView, decodeView };")({}, [], ['origin'], m => '2026-' + String(m).padStart(2, '0'),
        s => (/^2026-(\d\d)$/.exec(s) ? Number(/^2026-(\d\d)$/.exec(s)[1]) : null), () => null, () => null);
    } catch (e) { err = String(e); }
    ok("FIRST VIEW (sandbox): encodeView / decodeView run", !!E, err);
    if (E) {
      ok("⭐ FIRST VIEW (sandbox): a cleared view encodes month=none; a month encodes the month; the plain view encodes nothing",
         E.encodeView({ month: null, noMonth: true, layers: [], filters: {} }, []) === 'month=none'
         && E.encodeView({ month: 11, noMonth: false, layers: [], filters: {} }, []) === 'month=2026-11'
         && E.encodeView({ month: null, layers: [], filters: {} }, []) === '');
      const d = E.decodeView('?month=none'), d2 = E.decodeView('?month=2026-11'), d3 = E.decodeView('');
      ok("⭐ FIRST VIEW (sandbox): month=none decodes as the cleared view (no month), a month as that month, nothing as neither",
         d.noMonth === true && d.month === null && d2.noMonth === false && d2.month === 11 && d3.noMonth === false && d3.month === null);
    }
  }
  // Idea 3: the title block
  ok("⭐ UPDATED: the title's second line comes from planSubHTML, no longer the fixed 'Approved plan · forecast'",
     code.includes("setHTML('kpi-title', `${esc(label)}<span class=\"kpi-sub\">${planSubHTML()}</span>`);")
     && !code.includes("<span class=\"kpi-sub\">Approved plan \\u00b7 forecast</span>`);"));
  ok("⭐ UPDATED: the matrix keeps the server's plan_updated only when it is a YYYY-MM-DD date",
     code.includes("const planUpdated = /^\\d{4}-\\d{2}-\\d{2}$/.test(j.plan_updated || '') ? j.plan_updated : null;"));
  ok("⭐ UPDATED: the 'i' box sits in the figures bar, hidden, and its button names what it is about",
     html.includes('<div class="info-pop kpi-plan-pop" id="info-plan" role="note" hidden></div>')
     && code.includes('aria-controls="info-plan" onclick="toggleInfo(this)" title="About the plan" aria-label="About the plan"'));
  {
    const a = code.indexOf("const PLAN_MONTHS = "), b = code.indexOf("function calculateKPIs(oFilter");
    let U = null, err = "";
    const TL = { matrix: null };
    const pop = { hidden: true, innerHTML: '' };
    const RME = { staff: false };
    try {
      U = new Function("TL", "document", "RME", code.slice(a, b) + "\nreturn { planDate, planSubHTML, planInfoHTML, renderPlanInfo };")(
        TL, { getElementById: id => id === 'info-plan' ? pop : null }, RME);
    } catch (e) { err = String(e); }
    ok("UPDATED (sandbox): the plan helpers run", !!U, err);
    if (U) {
      ok("⭐ UPDATED (sandbox): no date from the server = the old words and no 'i' (a date is never made up)",
         U.planSubHTML() === 'Approved plan · forecast' && U.planDate(false) === '');
      TL.matrix = { planUpdated: '2026-10-31' };
      ok("⭐ UPDATED (sandbox): with a date the line reads 'Approved plan · updated 31 Oct' and carries the 'i'",
         U.planSubHTML().indexOf('Approved plan · updated 31 Oct<button type="button" class="info-i" aria-expanded="false" aria-controls="info-plan"') === 0);
      const words = U.planInfoHTML(false).replace(/<[^>]+>/g, ' ').trim().split(/\s+/);
      ok("⭐ UPDATED (sandbox): the 'i' box is the approved sentence, 20 words, at most 30",
         U.planInfoHTML(false) === '<p>A forecast from the approved plan, last changed on 31 Oct 2026. Months further ahead are more likely to change.</p>'
         && words.length === 20, words.length);
      ok("⭐ UPDATED (sandbox): the guide link is for staff only (/help/ is behind the staff sign-in); a resident gets the sentence alone",
         !/href=/.test(U.planInfoHTML(false)) && U.planInfoHTML(true).includes('<a href="/help/#ug-map-updated" target="_blank" rel="noopener">Guide ›</a>'));
      U.renderPlanInfo();
      ok("UPDATED (sandbox): renderPlanInfo writes the box", pop.innerHTML.includes('last changed on 31 Oct 2026'));
      pop.hidden = false;
      ok("UPDATED (sandbox): the rebuilt title keeps the open box's button pressed (the bar is rebuilt on every Play tick)",
         U.planSubHTML().includes('aria-expanded="true"'));
      TL.matrix = { planUpdated: '2026-13-01' };
      ok("UPDATED (sandbox): a malformed date shows no date", U.planSubHTML() === 'Approved plan · forecast');
    }
  }
  ok("UPDATED: the staff answer re-renders the box (the guide link)",
     /RME\.staff = !!\(j && j\.level === 'staff'\);[^\n]*\n\s*if \(typeof renderPlanInfo === 'function'\) renderPlanInfo\(\);/.test(code));
}

// ---- 24 Nov 2026: THE OWN LOOK on the public map (Group B2, claude/own-look-map; notes/design-language-1123.md). Guards that
// keep the banned parts out: each count is a CEILING that may only come down, as the long-prose pins do.
{
  const CEIL = { stockBlue: 4, pill: 0, burnt: 0 };   // may only come down (24 Nov 2026: 7 to 4, the badge plates of card 4b)
  const styles = (html.match(/<style>[\s\S]*?<\/style>/g) || []).join("\n");
  const rules = []; styles.replace(/([^{}]+)\{([^{}]*)\}/g, (_, sel, body) => { rules.push({ sel: sel.trim(), body }); return ""; });
  const tok = (name, block) => ((block || html).match(new RegExp("--" + name + ":\\s*([^;]+);")) || ["", ""])[1].trim();
  const rootBlock = (html.match(/:root\{([\s\S]*?)\n        \}/) || ["", ""])[1];
  const darkBlock = (html.match(/html\[data-look="dark"\]\{([\s\S]*?)\n        \}/) || ["", ""])[1];
  ok("⭐ OWN LOOK (map): the page loads Sora and IBM Plex Sans and no other face, and names Inter nowhere",
     (html.match(/fonts\.googleapis\.com\/css2\?family=Sora:wght@500;600;700&family=IBM\+Plex\+Sans:wght@400;500;600;700/g) || []).length === 2
     && !/family=Inter/.test(html) && !/\bInter\b/.test(html));
  ok("OWN LOOK (map): the two face tokens are the app's, and the body, a popup and every control read the text token",
     tok("f-text", rootBlock) === "'IBM Plex Sans',system-ui,sans-serif" && tok("f-head", rootBlock) === "Sora,'IBM Plex Sans',system-ui,sans-serif"
     && /body \{ margin:0; padding:0; font-family:var\(--f-text\);/.test(html) && /\.mapboxgl-popup-content \{[^}]*font-family:var\(--f-text\) !important;/.test(html)
     && html.includes(".kpi-title, .kpi-value, .sidebar h2, .area-ch, .lim-title, .m-fig b{ font-family:var(--f-head); }"));
  ok("OWN LOOK (map): no screen text in a system face (the map's own signs drawn on a canvas or in an SVG keep theirs)",
     !rules.some(r => /font(-family)?:[^;]*\bsystem-ui\b/.test(r.body) && !/var\(--f-/.test(r.body))
     && !/style="font:1[34]px(\/1\.45)? system-ui/.test(html));
  const blues = html.match(/#2563EB|#3B82F6/gi) || [];
  ok("⭐ OWN LOOK (map): the stock blue is left only as the map's own data colour (the Sites dot) and two history comments (24 Nov 2026: the badge and its key are grey plates): a ceiling of " + CEIL.stockBlue,
     blues.length <= CEIL.stockBlue && !rules.some(r => /#2563EB|#3B82F6|#1A73E8|rgba\(37,99,235/i.test(r.body) && !/^\.mv-pill$/.test(r.sel)), blues.length);
  ok("⭐ OWN LOOK (map): no pill: no 999px corner anywhere (ceiling " + CEIL.pill + ")", (html.match(/999px/g) || []).length <= CEIL.pill);
  const radii = new Set(); html.replace(/border-radius:\s?([^;}"'!]+?)\s*(?:!important)?\s*[;}"']/g, (_, v) => { radii.add(v.trim()); return ""; });
  ok("⭐ OWN LOOK (map): ONE corner size, 6 px, and 3 px for a small inner piece (a circle and a square corner aside)",
     [...radii].every(v => ["0", "3px", "6px", "50%", "3px 3px 0 0", "6px 6px 0 0"].includes(v)), [...radii].join(" | "));
  ok("⭐ OWN LOOK (map): no burnt orange (#C2410C) and no orange on a control in any look (ceiling " + CEIL.burnt + ")",
     (html.match(/#C2410C|rgba\(194,\s?65,\s?12/gi) || []).length <= CEIL.burnt && tok("action", rootBlock) === "#0B4EA2" && tok("action", darkBlock) === "#83A7DA"
     && !/#FF8C14/i.test(styles));
  const selRe = /aria-pressed="true"|aria-checked="true"|aria-expanded="true"|:checked|\.active\b|\.on\b|\.tdy\b/;
  const fillRe = /background(-color)?:\s*(var\(--navy\)|var\(--action\)|#0B4EA2|#1F2024|#2563EB|#1D4ED8)\s*(!important)?\s*;/i;
  const filled = rules.filter(r => selRe.test(r.sel) && fillRe.test(r.body) && !/^\.tl-sw input:checked \+ i$/.test(r.sel));
  ok("⭐ OWN LOOK (map): nothing chosen is a filled block (a chosen segment, chip, tab or button is a tint with blue words); the one exception is the timeline's on/off switch track",
     filled.length === 0, filled.map(r => r.sel).join(" | "));
  ok("OWN LOOK (map): the chosen Heat map / Labels segment, the year and month buttons, the month and Views chips are the 10 % tint with sign-blue words",
     html.includes(".heat-seg .fc-toggle.fc-mode:has(input:checked){ background:var(--navy-soft); color:var(--navy); font-weight:600; }")
     && html.includes('.month-picker button[aria-pressed="true"]{ background:var(--navy-soft); border-color:var(--navy); color:var(--navy); font-weight:700; }')
     && html.includes('.month-chip[aria-pressed="true"]{ background:var(--navy-soft); border-color:var(--navy); color:var(--navy); font-weight:600; }')
     && html.includes('.preset-chip[aria-pressed="true"]{ background:var(--navy-soft); border-color:var(--navy); color:var(--navy); font-weight:600; }')
     && tok("navy", rootBlock) === "#0B4EA2" && tok("navy-soft", rootBlock) === "rgba(11,78,162,.10)" && tok("navy", darkBlock) === "#83A7DA" && tok("navy-soft", darkBlock) === "rgba(131,167,218,.16)");
  ok("⭐ OWN LOOK (map): Play is the one filled button, in the action colour wherever it is drawn (panel, bar, tablet, phone)",
     /\.btn \{[^}]*background:var\(--action\); color:var\(--action-fg\); \}/.test(html) && html.includes('<button type="button" class="btn" id="tl-open" onclick="startTimeline()">▶ Play forecast timeline</button>')
     && /#timeline-bar #tl-play\{ width:48px; background:var\(--action\);/.test(html) && /#t-strip \.t-play\{[^}]*background:var\(--action\); color:var\(--action-fg\);/.test(html)
     && /\.m-play\{[^}]*background:var\(--action\); color:var\(--action-fg\);/.test(html));
  // the greys: neutral, from the ink, the app's values; no slate or stone grey in the page's own rules
  ok("⭐ OWN LOOK (map): the grey tokens are the app's neutral greys, light and Dark (no blue-tinted or warm grey)",
     tok("ink", rootBlock) === "#1F2024" && tok("ink-2", rootBlock) === "#44464B" && tok("muted", rootBlock) === "#62656B" && tok("note", rootBlock) === "#62656B"
     && tok("line", rootBlock) === "#E1E2E4" && tok("ctl-line", rootBlock) === "#C6C8CC" && tok("surface-2", rootBlock) === "#F5F5F6" && tok("ctl-edge", rootBlock) === "#8A8D93"
     && tok("muted", darkBlock) === "#9C9FA4" && tok("line", darkBlock) === "#333539" && tok("ctl-line", darkBlock) === "#4B4D52" && tok("ink-2", darkBlock) === "#C9CACE");
  const slate = rules.filter(r => /#64748B|#94A3B8|#475569|#334155|#CBD5E1|#E2E8F0|#F1F5F9|#F8FAFC|#6B7280|#374151|#E7E5E4|#D6D3D1|#57534E|#78716C|#FAFAF9|#A8A29E|#eef2f7|#9AA1AB|#C9CCD1|#45484F|#8A94A3/i.test(r.body)
                              && !/#demo-notice|\.area-sw-hatch/.test(r.sel));
  ok("⭐ OWN LOOK (map): no slate, gray or stone grey in the page's own CSS rules (the demo notice's unchanged grey aside)", slate.length === 0, slate.map(r => r.sel).join(" | "));
  ok("OWN LOOK (map): no stock grey in a popup's words written by script (captions read --muted, second lines --ink-2)",
     !/color:#(6b7280|64748b|475569|374151)\b/i.test(code));
  ok("OWN LOOK (map): a popup's title written by script reads the ink token, never config's fixed ink (in Dark it vanished on the dark card)",
     !/COLORS\.brandDark/.test(html) && (html.match(/<h4 style="margin:0 0 4px;color:var\(--ink\);/g) || []).length === 4);
  // 24 Nov 2026: three filled buttons kept white words on var(--navy), which is #83A7DA in Dark (white on it is 2.47:1; 2.11:1 was the old blue): a fill that turns with the
  // look carries words that turn with it (var(--action-fg)), in the page's CSS and in what script writes.
  {
    const tokBg = /background(-color)?:\s*var\(--(navy|blue|action)\)/i, white = /(^|[;{\s"'`])color:\s*(#fff\b|#ffffff\b|white\b|#F8FAFC\b|#FAFAF9\b|rgba\(255,\s?255,\s?255)/i;
    const badCss = rules.filter(r => tokBg.test(r.body) && white.test(r.body)).map(r => r.sel);
    const badInline = (html.match(/style=(["'])[^"']*\1/g) || []).filter(x => tokBg.test(x) && white.test(x));
    ok("⭐ OWN LOOK (map): no fill in the sign blue or the action colour carries white words (in Dark that fill is light): it reads var(--action-fg)",
       badCss.length === 0 && badInline.length === 0
       && html.includes(".rb-popup-btn{ margin-top:10px; width:100%; background:var(--action); color:var(--action-fg);")
       && html.includes(".tl-btn{ border:none; background:var(--action); color:var(--action-fg);")
       && html.includes(".secsel-btn.secsel-copy, .secsel-btn.secsel-sum-btn{ background:var(--action); border-color:var(--action); color:var(--action-fg); }"),
       badCss.concat(badInline).join(" | "));
    ok("OWN LOOK (map): the Guide button's hover is the sign-blue tint, not a fixed pale blue under words that turn light in Dark",
       html.includes("#guide-btn:hover{background:var(--navy-soft);}") && !/#guide-btn:hover\{background:#/i.test(html));
  }
  // the figures bar: one ruled strip at a desk
  ok("⭐ OWN LOOK (map): the figures bar is one ruled strip at a desk: a hairline between every figure, the group line folded in, one label weight",
     html.includes("#kpi-cards .kpi-card{ display:flex; flex-direction:column; justify-content:flex-start; padding:6px 10px 0; border-left:1px solid var(--line); }")   // NARROWED 2 Dec 2026 (L4 T18, card 8): top-aligned always
     && html.includes("#kpi-cards .kpi-sep{ display:none; }") && html.includes("#kpi-cards .kpi-card[hidden]{ display:none; }")
     && html.includes(".kpi-card.lead .kpi-label{ color:var(--muted); font-weight:400; }") && !/#kpi-hud\{[^}]*border-(top|bottom):\s?[2-9]px/.test(html));
  // 24 Nov 2026 (John: "Fix it tonight"): with the conditions chip showing, a card keeps its own width (two label lines at most),
  // the cards wrap, and a card that does not fit drops to a row the bar's own box cuts off whole; every figure at one top. Without
  // the chip none of it applies, and the bar keeps its 72 px.
  {
    const on = "#kpi-hud:has(#kpi-conditions.on) #kpi-cards";
    ok("⭐ OWN LOOK (map): with the conditions chip showing, the cards wrap inside the bar's 72 px box and a card that does not fit is cut off whole, never squeezed under the chip",
       html.includes(on + "{ flex-wrap:wrap; align-content:flex-start; overflow:hidden; }")
       && html.includes(on + " .kpi-row{ display:contents; }")
       && html.includes(on + " .kpi-card{ flex-shrink:0; height:100%; box-sizing:border-box; justify-content:flex-start; padding-top:6px; }")
       && html.includes("#kpi-cards .kpi-label{ white-space:normal; max-width:104px; }")
       && /#kpi-hud\{ position:absolute; top:0; left:300px; right:0; z-index:15; height:72px;/.test(html));
    ok("OWN LOOK (map): the chip's rules only ever apply while the chip shows (no bare #kpi-cards wrap or clip)",
       !rules.some(r => /(^|,)\s*#kpi-cards\s*(,|$)/.test(r.sel) && /flex-wrap:\s*wrap|overflow:\s*hidden/.test(r.body)));
  }
  // every main pair measured (WCAG 2.x), with the page's own values
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const rgb = h => { const n = parseInt(h.replace("#", ""), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const over = (fg, a, bg) => { const f = rgb(fg), b = rgb(bg); return "#" + f.map((v, i) => Math.round(a * v + (1 - a) * b[i]).toString(16).padStart(2, "0")).join(""); };
  const L = h => { const [r, g, b] = rgb(h); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
  const cr = (a, b) => { const x = L(a), y = L(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const pairs = [
    ["sign blue on white", tok("navy", rootBlock), "#FFFFFF", 4.5], ["sign blue on its 10 % tint", "#0B4EA2", over("#0B4EA2", .10, "#FFFFFF"), 4.5],
    ["white on the action colour", "#FFFFFF", tok("action", rootBlock), 4.5], ["captions on the soft surface", tok("muted", rootBlock), tok("surface-2", rootBlock), 4.5],
    ["captions on a picked row", tok("muted", rootBlock), "#F0F4F9", 4.5], ["ink on a picked row", "#1F2024", "#F0F4F9", 4.5],
    ["the control edge on white (3:1)", tok("ctl-edge", rootBlock), "#FFFFFF", 3],
    ["Dark: the light sign blue on the panel", tok("navy", darkBlock), "#1F2024", 4.5], ["Dark: the light sign blue on its 16 % tint", "#83A7DA", over("#83A7DA", .16, "#1F2024"), 4.5],
    ["Dark: the action words on the action colour", tok("action-fg", darkBlock), tok("action", darkBlock), 4.5], ["Dark: captions on the panel", tok("muted", darkBlock), "#1F2024", 4.5],
    ["Dark: captions on a picked row", tok("muted", darkBlock), "#2C323D", 4.5], ["Dark: the control edge on the panel (3:1)", tok("ctl-edge", darkBlock), "#1F2024", 3]];
  const low = pairs.filter(p => !(cr(p[1], p[2]) >= p[3]));
  ok("⭐ OWN LOOK (map): every main pair measured, light and Dark: text 4.5:1, a control's edge 3:1 (" + pairs.map(p => p[0] + " " + cr(p[1], p[2]).toFixed(2)).join("; ") + ")",
     low.length === 0, low.map(p => p[0] + " " + cr(p[1], p[2]).toFixed(2)).join("; "));
}

// 27 Nov 2026 (claude/route-line-spec): the public map's route lines read the route-line table's copy (RLSP), the first
// statement of the page's main script, and the key's samples its custom properties; every read names a real field
{
  const r = RLS.reads(htmlRaw);
  ok("⭐ ROUTE-LINE TABLE (map): the page carries the table's copy and its custom properties, and reads its route lines from them",
     /<div id="map"><\/div>\n\n<script>\n    \/\/ route-line-styles:begin/.test(htmlRaw) && /var ROUTE_LINE_STYLES = \{/.test(htmlRaw)
     && htmlRaw.includes("const RLSP = ROUTE_LINE_STYLES.public_map;") && htmlRaw.includes('<style id="route-line-styles">html:root{--rl-public-map-')
     && r.found.length >= 60, r.found.length);
  ok("ROUTE-LINE TABLE (map): every read of the table names a field the copy has (a misspelt read would draw nothing)",
     r.bad.length === 0, r.bad.join(", "));
  ok("ROUTE-LINE TABLE (map): the page reads no other surface's part of the table", !/\bRLS_[RCS]\./.test(htmlRaw));
}

Promise.all(ASYNC_PINS).catch(e => { fail.push("an async pin block threw  " + (e && e.stack || e)); }).then(() => {
  console.log();
  for (const f of fail) console.log("  FAIL:", f);
  console.log(`\n${pass} passed, ${fail.length} failed`);
  process.exit(fail.length ? 1 : 0);
});
