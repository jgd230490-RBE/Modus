/* ui_fix_map_l4_faults.js — 2 Dec 2026, branch claude/l4-map-faults: the public map's faults from the first L4 check (task
 * T18), on John's "Yes, as recommended" (30 Nov 2026) to notes\l4-group-g3-mockup-1130\index.html, cards #g3-map-1 to
 * #g3-map-8 and #g3-map-2b, the two "Found while drawing" in that folder's README, and the over-capacity ring over the
 * closure plate (the route lines plan session, 2 Dec). Source checks on map/index.html plus small sandboxes of the map's
 * own functions; no browser (ui_audit.js is that).
 *
 *   1   start-up waits for the LAST script (the map came up half built: two ReferenceErrors); a failed start says so in
 *       the figures bar's first cell, with the bad square, and Play stays grey
 *   2   Dark: the zone card's "Routes avoid this area" in the ink token, 12 px
 *   2b  Dark: the timeline's playhead and loop bracket in the ink token
 *   3   the credit line folds into the library's "i" when it would wrap
 *   4   council rows and the county line say "reading…" while a month loads; the county line names its month
 *   5   More layers: the two pale greys become the caption grey
 *   6   phone: the sheet says "Loading the busiest routes…" (and the conditions wait) while a month's figures load
 *   7   Dark phone: Play's frame and the map library's buttons on the surface tokens
 *   8   the figures bar: every figure top-aligned
 *   ring the over-capacity ring stays under the closure plate
 *
 * Every check of a change fails on the code before this branch (origin/main e0813e5).
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "map", "index.html"), "utf8").replace(/\r\n?/g, "\n");

let pass = 0; const fail = [];
function ok(label, cond, extra) {
  if (cond) { pass++; console.log("  ✓ " + label); }
  else { fail.push(label + (extra !== undefined ? "  → " + JSON.stringify(extra).slice(0, 400) : "")); console.log("  ✗ " + label); }
}
function fnSrc(name) {
  let i = html.indexOf("    function " + name + "(");
  if (i < 0) i = html.indexOf("    async function " + name + "(");
  if (i < 0) return "";
  const j = html.indexOf("\n    function ", i + 10);
  return html.slice(i, j > 0 ? j : i + 6000);
}
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);

// ---------------------------------------------------------------- card 1
{
  ok("card 1: the page still has its four inline scripts (the check below reads the first against the later ones)", scripts.length === 4, scripts.length);
  const decl = s => new Set([...s.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map(m => m[1]));
  const first = decl(scripts[0]); const later = new Set();
  scripts.slice(1).forEach(s => decl(s).forEach(n => { if (!first.has(n)) later.add(n); }));
  const s0 = scripts[0];
  const startSl = s0.indexOf("map.on('style.load', async () => {");
  const startEnd = s0.indexOf("let ALIGNMENT_POPUP_WIRED");
  const netSl = s0.indexOf("async function initNetwork() {");
  const netEnd = s0.indexOf("if (map.loaded()) initNetwork(); else map.once('load', initNetwork);");
  const bodies = { "style.load": s0.slice(startSl, startEnd), initNetwork: s0.slice(netSl, netEnd) };
  ok("card 1: both start-up paths are found", startSl > 0 && startEnd > startSl && netSl > 0 && netEnd > netSl);
  // THE NEW CHECK: a start-up step that calls a function declared only in a later <script> must come after
  // `await LATE_SCRIPTS` (or ask `typeof … === 'function'` first); before this branch both paths failed it
  for (const [name, body0] of Object.entries(bodies)) {
    const body = body0.replace(/\/\/[^\n]*/g, "");
    const wait = body.indexOf("await LATE_SCRIPTS;");
    const early = [];
    for (const n of later) {
      const re = new RegExp("(^|[^\\w$.'])" + n + "\\s*\\(", "g"); let m;
      while ((m = re.exec(body))) {
        const ctx = body.slice(Math.max(0, m.index - 220), m.index + 2);
        if (new RegExp("typeof\\s+" + n + "\\s*[!=]==?\\s*['\"]function").test(ctx)) continue;
        if (wait < 0 || m.index < wait) early.push(n);
      }
    }
    ok("⭐ card 1: " + name + " calls no function declared only in a later script before every script has run (await LATE_SCRIPTS)",
       wait > 0 && early.length === 0, { wait, early });
  }
  ok("card 1: LATE_SCRIPTS settles at the end of the LAST script, and at DOMContentLoaded as a fallback",
     /const LATE_SCRIPTS = new Promise\(r => \{ LATE_SCRIPTS_DONE = r; \}\);/.test(scripts[0])
     && /document\.addEventListener\('DOMContentLoaded', \(\) => LATE_SCRIPTS_DONE\(\)\);/.test(scripts[0])
     && /if \(typeof LATE_SCRIPTS_DONE === 'function'\) LATE_SCRIPTS_DONE\(\);\s*$/.test(scripts[3]));
  ok("card 1: a throw in either start-up path goes to startFailed (not a silent rejected promise)",
     (bodies["style.load"].match(/\} catch \(e\) \{ startFailed\(e\); \}/g) || []).length === 1
     && (bodies.initNetwork.match(/\} catch \(e\) \{ startFailed\(e\); \}/g) || []).length === 1);
  ok("card 1: the failure line: one sentence with the bad square, in the title's place, hidden until a failure",
     html.includes('<div class="kpi-fail" id="kpi-fail" role="alert" hidden><span class="kpi-fail-sq" aria-hidden="true"></span>The map did not load fully. Reload the page.</div>\n    <div class="kpi-title" id="kpi-title" title=""></div>')
     && /\.kpi-fail-sq\{ flex:none; width:9px; height:9px; background:var\(--accent\); \}/.test(html)
     && /#kpi-hud\.start-failed \.kpi-title\{ display:none; \}/.test(html) && /\.kpi-fail\[hidden\]\{ display:none; \}/.test(html));
  // RUN: startFailed shows the line and greys every Play; a later playWait(false) (the months arriving) keeps Play grey
  {
    const els = {}; const mk = id => (els[id] = { id, hidden: true, disabled: false, classList: { s: new Set(), add(c) { this.s.add(c); }, toggle(c, on) { on ? this.s.add(c) : this.s.delete(c); }, contains(c) { return this.s.has(c); } } });
    ["kpi-hud", "kpi-fail", "tl-open", "tl-play", "m-play", "m-full-play"].forEach(mk);
    const ctx = vm.createContext({ document: { getElementById: id => els[id] || null }, console: { warn() {} } });
    const sf = html.slice(html.indexOf("    var START_FAILED = false;"), html.indexOf("    const OVERLAY_READY = (async () => {"));
    const pw = fnSrc("playWait");
    const pid = (html.match(/    const PLAY_IDS = \[[^\]]*\];/) || [""])[0];
    let err = null;
    try { vm.runInContext(sf + "\n" + pid + "\n" + pw + "\nthis.startFailed = startFailed; this.playWait = playWait;", ctx); } catch (e) { err = String(e); }
    if (!err) { ctx.startFailed(new Error("x")); ctx.playWait(false); }
    ok("⭐ card 1 RUN: startFailed shows the line, marks the bar, and Play stays grey even when the months arrive",
       !err && els["kpi-fail"].hidden === false && els["kpi-hud"].classList.contains("start-failed")
       && ["tl-open", "tl-play", "m-play", "m-full-play"].every(id => els[id].disabled === true), err);
  }
}

// ---------------------------------------------------------------- card 2 and 2b
ok("⭐ card 2: \"Routes avoid this area\" takes the ink TOKEN (readable in Dark) at 12 px; no fixed #1F2024 there",
   html.includes("'<div style=\"font-size:12px;margin-top:6px;color:' +\n                (p.affects_routing === true || p.affects_routing === 'true' ? 'var(--ink)' : 'var(--muted)')")
   && !html.includes("p.affects_routing === 'true' ? '#1F2024'"));
ok("⭐ card 2b: the playhead, its head and the loop bracket in the ink token (light unchanged: --ink is #1F2024 there)",
   /\.tl-loop\{ position:absolute; top:-14px; height:11px; border:1\.5px solid var\(--ink\);/.test(html)
   && /\.tl-playhead\{ position:absolute; top:-8px; width:0; height:48px; border-left:2px solid var\(--ink\);/.test(html)
   && /\.tl-playhead:before\{[^}]*border-top:9px solid var\(--ink\); \}/.test(html)
   && !/\.tl-(loop|playhead)[^{]*\{[^}]*#1F2024/.test(html));

// ---------------------------------------------------------------- card 3
{
  const fc = fnSrc("fitCredit");
  ok("⭐ card 3: the credit folds into the library's own \"i\" (mapboxgl-compact) only when it would take more than one line, above 640 px of map",
     /if \(map\.getCanvasContainer\(\)\.offsetWidth <= 640\)/.test(fc) && /c\.classList\.remove\('mapboxgl-compact', 'mapboxgl-compact-show', 'ws-credit-fold'\);/.test(fc)
     && /if \(inner\.getBoundingClientRect\(\)\.height <= lh \* 1\.5\) return;/.test(fc) && /c\.classList\.add\('mapboxgl-compact', 'ws-credit-fold'\);/.test(fc));
  ok("card 3: re-measured when the credit's words change and on every resize; an opened credit stays open",
     /new MutationObserver\(fitCreditSoon\)\.observe\(inner/.test(html) && /map\.on\('resize', fitCreditSoon\);/.test(html)
     && /CREDIT\.open = c\.classList\.contains\('mapboxgl-compact-show'\)/.test(html) && /if \(CREDIT\.open\) c\.classList\.add\('mapboxgl-compact-show'\);/.test(fc));
  ok("card 3: opened, the credit is IBM Plex Sans 12 px", /\.mapboxgl-ctrl-attrib\.ws-credit-fold\.mapboxgl-compact-show\{ font:12px\/1\.4 var\(--f-text\);/.test(html));
  ok("card 3: the fold's button is the page's own \"i\" in a ring (Georgia italic, as .info-i), not the library's filled disc",
     /\.mapboxgl-ctrl-attrib\.ws-credit-fold \.mapboxgl-ctrl-attrib-button\{ background:var\(--surface\) none !important; border-radius:50%;\s*box-shadow:inset 0 0 0 1\.5px var\(--ctl-edge\);/.test(html)
     && /\.mapboxgl-ctrl-attrib\.ws-credit-fold \.mapboxgl-ctrl-attrib-button::before\{ content:"i"; content:"i" \/ ""; color:var\(--ink-2\); font:italic 600 12px\/1 Georgia/.test(html));
  // RUN against a stub: two lines fold, one line does not, a narrow map is left to the library
  const run = (h, w, open) => {
    const cls = new Set(open ? ["mapboxgl-compact", "mapboxgl-compact-show", "ws-credit-fold"] : []);
    const c = { classList: { add: (...a) => a.forEach(x => cls.add(x)), remove: (...a) => a.forEach(x => cls.delete(x)), contains: x => cls.has(x) },
                querySelector: () => ({ getBoundingClientRect: () => ({ height: h }) }) };
    const ctx = vm.createContext({ document: { querySelector: () => c }, map: { getCanvasContainer: () => ({ offsetWidth: w }) },
                                   getComputedStyle: () => ({ lineHeight: "18px" }), CREDIT: { open: !!open } });
    vm.runInContext(fc + "\nfitCredit();", ctx);
    return [...cls].sort().join(",");
  };
  ok("⭐ card 3 RUN: two lines fold, one line stays, an opened credit stays open, a map of 640 px is left to the library",
     run(36, 1100) === "mapboxgl-compact,ws-credit-fold" && run(18, 1100) === "" && run(36, 1100, true) === "mapboxgl-compact,mapboxgl-compact-show,ws-credit-fold"
     && run(36, 640) === "", [run(36, 1100), run(18, 1100), run(36, 1100, true), run(36, 640)]);
}

// ---------------------------------------------------------------- card 4
{
  const ra = fnSrc("renderAreas"), rf = fnSrc("refreshAreas");
  ok("⭐ card 4: a month whose figures are not here sets AREAS.waiting (the fill keeps its colours); its arrival, a failure or no month clears it",
     /else if \(!AREAS\.cache\[m\] && AREAS\.month !== m\) \{ AREAS\.waiting = true; renderAreas\(\); \}/.test(rf)
     && (rf.match(/AREAS\.waiting = false;/g) || []).length === 3);
  ok("⭐ card 4: the district rows and the county line read \"reading…\" while it waits; the county names its month",
     /const reading = !!\(AREAS\.loading \|\| AREAS\.waiting\);/.test(ra)
     && ra.includes("esc(reading ? 'reading…' : areaRowFigure(areaFigureText(a, AREAS.mode, '')))")
     && ra.includes("(reading ? 'reading…' : areaFigureText(counties[0], AREAS.mode, when))"));
  // RUN areaFigureText as the county line calls it: carbon names the month
  const aft = fnSrc("areaFigureText");
  const f = new Function(aft + "\nreturn areaFigureText;")();
  ok("card 4 RUN: the county's carbon figure reads \"45 t CO₂e in Jul 2030\"", f({ co2_t: 45.2 }, "carbon", "Jul 2030") === "45 t CO₂e in Jul 2030", f({ co2_t: 45.2 }, "carbon", "Jul 2030"));
}

// ---------------------------------------------------------------- card 5
ok("⭐ card 5: More layers' alignment key words and the Quarry note in the caption grey; neither pale grey is left",
   html.includes("+ `<span style=\"color:var(--muted);\">${label}</span></label>`;") && html.includes("` <span style=\"color:var(--muted)\">· ${note[k]}</span>`")
   && !/color:\s*#(8a9099|a2a8b0)/i.test(html));

// ---------------------------------------------------------------- card 6 and the extra
{
  const rs = fnSrc("renderSheet");
  ok("⭐ card 6: while a month's figures load, the sheet says \"Loading the busiest routes…\"; \"Pick a month…\" only with no month on",
     /const kpiWait = !!\(TL\.on && typeof KPI !== 'undefined' && KPI\.loading\);/.test(rs)
     && rs.includes(": kpiWait ? '<p class=\"mt-note\">Loading the busiest routes…</p>'") && rs.includes("Pick a month to see the busiest routes."));
  ok("⭐ found while drawing: \"Nothing needs attention in …\" waits for the month's figures too",
     /: kpiWait \? '<p class="mt-note">Loading the conditions…<\/p>'\s*: '<p class="mt-note">Nothing needs attention in '/.test(rs));
  ok("card 6: KPI.loading is set before the loading title and cleared on every way out",
     /KPI\.loading = true;[^\n]*\n\s*set\('kpi-title', label \+ ' \\u00b7 loading figures'\);/.test(html)
     && (html.match(/KPI\.loading = false;/g) || []).length === 3);
  // RUN renderSheet's two lines in a small DOM
  const els = {}; const el = id => (els[id] = els[id] || { id, innerHTML: "", textContent: "", hidden: false, classList: { toggle() {} }, setAttribute() {} });
  ["m-sheet", "m-busiest", "m-conditions", "kpi-busiest", "m-month", "m-trips", "m-vehicles", "m-trips-word", "m-cond", "m-handle"].forEach(el);
  const ctx = vm.createContext({ document: { getElementById: id => els[id] || null, querySelectorAll: () => [] },
    TL: { on: true, month: 11 }, KPI: { loading: true }, WARN: { liveMonth: 11, live: [], counts: {} }, SHEET: { state: "full", busySrc: null },
    CW: () => ({ short: "movements" }), condSummary: () => "", barHead: () => "", monthLabel: () => "Nov 2026", escHtml: s => s, condRowsHTML: () => "", MAPFULL: { on: false } });
  let err = null;
  try { vm.runInContext(rs + "\nrenderSheet(); this.a = [document.getElementById('m-busiest').innerHTML, document.getElementById('m-conditions').innerHTML]; KPI.loading = false; renderSheet(); this.b = [document.getElementById('m-busiest').innerHTML, document.getElementById('m-conditions').innerHTML]; TL.on = false; renderSheet(); this.c = document.getElementById('m-busiest').innerHTML;", ctx); } catch (e) { err = String(e); }
  ok("⭐ card 6 RUN: loading → the two waiting lines; loaded → \"Nothing needs attention in Nov 2026.\"; no month → \"Pick a month…\"",
     !err && /Loading the busiest routes…/.test(ctx.a[0]) && /Loading the conditions…/.test(ctx.a[1])
     && /Pick a month/.test(ctx.b[0]) && /Nothing needs attention in Nov 2026\./.test(ctx.b[1]) && /Pick a month/.test(ctx.c), err || [ctx.a, ctx.b, ctx.c]);
}

// ---------------------------------------------------------------- card 7
ok("⭐ card 7: the phone's Play frame is the sheet's surface, not white",
   html.includes(".m-chips-row .m-play{ position:sticky; left:0; z-index:1; box-shadow:0 0 0 8px var(--surface); }") && !/\.m-play\{[^}]*box-shadow:0 0 0 8px #fff/.test(html));
{
  const ph = html.slice(html.indexOf("@media (max-width:767px){\n            #kpi-hud, #menu-toggle"), html.indexOf("@media (max-width:767px){\n            #kpi-hud, #menu-toggle") + 4000);
  // NARROWED 5 Dec 2026 (L4 T74): the same four rules now hold at EVERY width (at a desk in Dark the buttons stayed white),
  // so they sit outside the phone block, once, at the top level of the page's style
  const top = html.slice(0, html.indexOf("@media (max-width:767px){\n            #kpi-hud, #menu-toggle"));
  ok("⭐ card 7 (every width since L4 T74): Dark: the library's buttons on the surface / line tokens with light marks, once, outside the phone block (light unchanged)",
     /html\[data-look="dark"\] \.mapboxgl-ctrl-group\{ background:var\(--surface\); box-shadow:0 0 0 1px var\(--line\); \}/.test(top)
     && /html\[data-look="dark"\] \.mapboxgl-ctrl-group button \.mapboxgl-ctrl-icon\{ filter:invert\(1\) brightness\(1\.6\); \}/.test(top)
     && /html\[data-look="dark"\] \.secsel-ctrl-btn::before\{ border-color:var\(--ink\); \}/.test(top)
     && !/html\[data-look="dark"\] \.mapboxgl-ctrl-group/.test(ph)
     && (html.match(/html\[data-look="dark"\] \.mapboxgl-ctrl-group\{/g) || []).length === 1
     && (html.match(/html\[data-look="dark"\] \.secsel-ctrl-btn::before\{/g) || []).length === 1);
}

// ---------------------------------------------------------------- card 8
ok("⭐ card 8: at a desk every figure is top-aligned (the chip state's rule, 6 px), never centred in the bar",
   html.includes("#kpi-cards .kpi-card{ display:flex; flex-direction:column; justify-content:flex-start; padding:6px 10px 0; border-left:1px solid var(--line); }")
   && html.includes("@media (min-width:1024px) and (max-width:1279px){ #kpi-cards .kpi-card{ padding:6px 8px 0; } }")
   && !/#kpi-cards \.kpi-card\{[^}]*justify-content:center/.test(html));

// ---------------------------------------------------------------- the ring under the plate
{
  ok("⭐ ring: the over-capacity ring is added under the closure plate when the plate is there",
     /'circle-stroke-width': 3 \} \},\s*map\.getLayer\('div-plate'\) \? 'div-plate' : undefined\);/.test(fnSrc("ensureCondRing")));
  // RUN raiseMarks on a stub map where the ring was added last (over the plate): it ends over the marks, under the plate
  const order = ['forecast-layer', 'site-gates', 'locations', 'location-names', 'site-gates-label', 'div-plate', 'cond-ring'];
  const M = { getStyle: () => ({ layers: order.map(id => ({ id })) }), moveLayer: id => { order.splice(order.indexOf(id), 1); order.push(id); } };
  const run = new Function('map', 'MARK_LAYERS', 'applyLegLook', 'restackOverLines', fnSrc("raiseMarks") + "\nreturn raiseMarks;")(
    M, ['site-gates', 'locations', 'location-names', 'site-gates-label'], () => {}, () => {});
  run(); const once = order.join(); run();
  ok("⭐ ring RUN: raiseMarks puts the ring just over the marks and the plate back on top; a second pass moves nothing",
     once === 'forecast-layer,site-gates,locations,location-names,site-gates-label,cond-ring,div-plate' && order.join() === once, order);
}

console.log();
fail.forEach(f => console.log("  FAIL: " + f));
console.log(`\n${pass} passed, ${fail.length} failed`);
process.exit(fail.length ? 1 : 0);
