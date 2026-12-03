/* ui_fix_l4_routes_page.js — 3 Dec 2026, branch claude/l4-routes-page (the L4 critique's group G3, task T21; John: "Yes,
 * as recommended" to cards #g3-routes-1 to #g3-routes-6 of notes\l4-group-g3-mockup-1130 on 30 Nov 2026, "Start T21" on
 * 3 Dec). The Routes page's six faults:
 *   1  a flex line stays flex inside a tablet card (its parts keep their gaps), a no-break space joins a figure to its unit,
 *      and the Routes list's box grows at 768–1024 px (Q-G3a);
 *   2  the distance beside a cycle route follows the organisation's unit (test_l4_routes_unit.py: the rule and the file);
 *   3  the closures line names no source, a failed check speaks through errSay;
 *   4  All figures: grp() thousands, "min", one precision a row, "‡" keyed, "†" only where a haul road is linked, no
 *      "vehicle(s)";
 *   5  the Near box's grid shrinks with its column; the chip names what it counts;
 *   6  the three sticky list heads paint over the rows under them.
 * Not covered here: a browser (where a tablet card's words wrap, the paint order, the 255 px column): the session's
 * pictures in Chrome. Every check marked ⭐ fails on the code before (origin/main 0637dad).
 */
const fs = require("fs");
const path = require("path");
const G = (() => { try { require.resolve("typescript"); return ""; } catch (e) { return "/home/claude/.npm-global/lib/node_modules/"; } })();
const ts = require(G + "typescript");
let JSDOM;
try { ({ JSDOM } = require(G + "jsdom")); } catch (e) { console.log("ui_fix_l4_routes_page.js: SKIPPED — jsdom not installed"); process.exit(0); }
const CLOCK = require(path.join(__dirname, "lib", "harness_clock.js"));
CLOCK.pinNode();

let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra !== undefined ? "  → " + String(extra).slice(0, 400) : "")); };
const TRY = (f) => { try { return f(); } catch (e) { return false; } };

const ROOT = path.resolve(__dirname, "..", "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8").replace(/\r\n?/g, "\n");
const html = read("frontend", "index.html");
const src = html.match(/<script type="text\/babel"[^>]*>([\s\S]*?)<\/script>/)[1].replace(/^ReactDOM\.createRoot\([\s\S]*?\);\s*$/m, "");
const js = ts.transpileModule(src + "\nwindow.__TENANT = TENANT;\n",
  { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None } }).outputText;
const fnSrc = (name) => { const a = html.indexOf("function " + name + "("); if (a < 0) return ""; const b = html.indexOf("\n}\n", a); return html.slice(a, b + 3); };
const NB = / /g;

// ---------------- card 1: the tablet card rule ----------------
const tab = (() => { const a = html.indexOf("/* TABLET-CARDS-START"); const b = html.indexOf("\n  }\n", html.indexOf("@media (min-width:768px) and (max-width:1024px){", a)); return html.slice(a, b + 4); })();
ok("⭐ 1 CSS: inside the tablet-card block a flex line stays flex (span.flex / span.inline-flex), after the rule that makes a cell's span inline-block",
   tab.includes(".tab-cards>tbody>tr>td>span.flex{display:flex;") && tab.includes(".tab-cards>tbody>tr>td>span.inline-flex{display:inline-flex;")
   && tab.indexOf(".tab-cards>tbody>tr>td>span.flex{") > tab.indexOf(".tab-cards>tbody>tr>td>span:not(.block){display:inline-block;"));
ok("⭐ 1 CSS: the flex line's parts may wrap inside their column (max-width 100 %, white-space normal)",
   tab.includes(".tab-cards>tbody>tr>td>span.flex>*,.tab-cards>tbody>tr>td>span.inline-flex>*{max-width:100%;min-width:0;white-space:normal;}"));
ok("⭐ 1 CSS (Q-G3a): the Routes list's box grows at 768–1024 px only (rt-list-box in the tablet block; 40vh stays at a desk)",
   tab.includes(".rt-list-box{max-height:70vh !important;}") && (html.match(/\.rt-list-box\{/g) || []).length === 1
   && html.includes('<div className="overflow-auto rt-list-box" style={{ maxHeight: "40vh" }}>'));
const routesTable = (() => { const a = html.indexOf('data-tab-cards="routes"'); return html.slice(a, html.indexOf("</table>", a)); })();
ok("⭐ 1: a no-break space joins the figure to its unit in the route's second line ('43\\u00a0%', 'haul\\u00a0×')",
   routesTable.includes("${r.return_part_pct ?? 43}\\u00a0%") && routesTable.includes('{"haul\\u00a0×"}')
   && !routesTable.includes("${r.return_part_pct ?? 43} %") && !/haul ×\{/.test(routesTable));
ok("1: the route's notes and a location's Supplies are flex lines (so the CSS above applies to them)",
   routesTable.includes('<span className="flex flex-wrap items-center gap-1 mt-1" data-route-notes={r.id}>')
   && fnSrc("CatChips").includes('<span className="flex flex-wrap gap-1">'));

// ---------------- card 3: the closures line ----------------
const rr = fnSrc("RouteRestrictions");
ok("⭐ 3: the no-hit sentence names no source (no ${prov}), the failure no '{prov} could not be reached'",
   rr.includes("`No planned closures within ${data.match_m} m of this route.`") && rr.includes("`No restrictions within ${data.match_m} m of this route.`")
   && !/No \$\{prov\}/.test(rr) && !rr.includes("could not be reached") && !/National Highways/.test(rr.replace(/\/\/[^\n]*|\{\/\*[\s\S]*?\*\/\}/g, "")));
ok("⭐ 3: a failure speaks through errSay; the server's own words go to the console (errLog), never the screen",
   rr.includes('errSay(dated ? "Planned closures could not be checked." : "Road restrictions could not be checked.", err === true ? null : err)')
   && rr.includes('errLog("restrictions", 200, j.error)') && !rr.includes("errSentence(j.error)"));

// ---------------- card 4: All figures ----------------
const ra = fnSrc("RouteAnalysis");
ok("⭐ 4 SRC: the turnaround says 'min' (it read '63m'), t/day and t/month through grp() at one decimal",
   ra.includes('{Math.round((r.turnaround_hr || 0) * 60)}{"\\u00a0"}min') && !/\* 60\)\}m\n/.test(ra)
   && ra.includes("{grp(r.tonnes_per_day, 1)}") && ra.includes("{grp(r.tonnes_per_month, 1)}") && !ra.includes("{r.tonnes_per_month}"));
ok("⭐ 4 SRC: '†' only where a haul road is linked (haulMark reads the route's own links, haulLinked, passed from the list row's haul_roads at both places; never the organisation's list nor haul_zones), '‡' keyed under the table",
   ra.includes("const haulMark = (r) => !!(r && r.haul_speed_applied && +haulLinked > 0);")
   && html.includes("gateBlockers={r.gate_blockers} haulLinked={(r.haul_roads || []).length}")
   && html.includes("haulLinked={(((status || []).find(r => r.id === selected) || {}).haul_roads || []).length}")
   && !/haulMark[^\n]*haul_zones/.test(ra) && !/haulMark[^\n]*haulRoads/.test(ra)
   && !/\{r\.haul_speed_applied \?/.test(ra) && ra.includes("data.rows.some(haulMark)") && ra.includes("`‡ includes ${gateKey} time · `"));
ok("⭐ 4 SRC: no 'vehicle(s)' anywhere on the page; a count of vehicles says its own word (nVeh)",
   !/\} vehicle\(s\)/.test(src) && src.includes('const nVeh = (n) => `${n} vehicle${+n === 1 ? "" : "s"}`;')
   && src.includes("`Create & route · ${nVeh(rVehicles.length)}`") && src.includes("{`Route all · ${nVeh(rVehicles.length || 1)}`}"));

// ---------------- card 5: the Near box and the chip ----------------
ok("⭐ 5: the chip names what it counts ('hospital or health centre'; 'health' alone had no noun)",
   src.includes('["health", ["hospital or health centre", "hospitals and health centres"]]') && !src.includes('["health", ["health", "health"]]'));
ok("⭐ 5: the Near box's grid track shrinks with its column (minmax(min(220px, 100%), 1fr))",
   fnSrc("NearDetails").includes('gridTemplateColumns: "repeat(auto-fill, minmax(min(220px, 100%), 1fr))"')
   && !fnSrc("NearDetails").includes('"repeat(auto-fill, minmax(220px, 1fr))"'));

// ---------------- card 6: the sticky heads ----------------
for (const k of ["routes", "locations", "zones"]) {
  const a = html.indexOf(`data-tab-cards="${k}"`), t = html.slice(a, html.indexOf("</thead>", a));
  ok(`⭐ 6: the ${k} list's sticky head has a z-index (rows' "⋯" and diamonds pass under it)`,
     /<thead className="bg-slate-50 text-slate-500 text-xs sticky top-0" style=\{\{ zIndex: 3 \}\} data-sticky-head="/.test(t));
}

// ---------------- in a DOM ----------------
const dom = new JSDOM(`<!doctype html><html><head></head><body><div id="root"></div></body></html>`,
                      { runScripts: "outside-only", pretendToBeVisual: true, url: "https://wayscope.test/" });
const w = dom.window;
for (const k of ["window", "document", "navigator", "localStorage", "getComputedStyle", "HTMLElement", "MouseEvent", "KeyboardEvent"]) global[k] = w[k];
w.React = require(G + "react"); w.ReactDOM = require(G + "react-dom/client");
w.fetch = () => new Promise(() => {});
w.mapboxgl = { Map: function(){ return { on(){}, remove(){} }; } };
w.Chart = function(){ return { destroy(){}, update(){} }; }; w.Chart.defaults = {};
w.HTMLCanvasElement.prototype.getContext = () => null;
w.ResizeObserver = function(){ this.observe = () => {}; this.disconnect = () => {}; };
const act = w.React.act || require(G + "react-dom/test-utils").act;
w.IS_REACT_ACT_ENVIRONMENT = true; global.IS_REACT_ACT_ENVIRONMENT = true;
w.eval(CLOCK.shiftSource());
const warns = [];
w.console.warn = (...a) => warns.push(a.map(String).join(" "));
let loaded = true;
try { w.eval(js); } catch (e) { loaded = false; console.log("app script failed: " + e.message); }
ok("the app's script runs in the DOM", loaded);
const E = w.React.createElement;
const respond = (data, status) => Promise.resolve({ ok: !status || status < 300, status: status || 200, url: "x", json: () => Promise.resolve(data), text: () => Promise.resolve(JSON.stringify(data)) });
const tick = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
async function mount(el){
  const host = w.document.createElement("div"); w.document.body.appendChild(host);
  const root = w.ReactDOM.createRoot(host);
  await act(async () => { root.render(el); });
  for (let i = 0; i < 8; i++) await tick();
  return { host, done: async () => { await act(async () => root.unmount()); host.remove(); } };
}

const TIP = "Artic Tipper (44t)";
const ROW = (alt, gate) => ({ profile: TIP, alt_index: alt, loaded_km: 40 + alt, return_km: 42, return_estimated: false, loaded_hr: 0.75, return_hr: 0.5,
  load_minutes: 15, unload_minutes: 9, turnaround_hr: 1.05, turnaround_parts: gate ? { safety_minutes: 10 } : {}, cycle_hr: 2.355 + alt * 0.4,
  haul_speed_applied: true, haul_km: 0.5, haul_zones: ["Z007"], cycle_hr_here: 2.3,
  hours: { "08:00": 2.42 + alt * 0.1 }, trips_per_day: 3, tonnes_per_day: 84, tonnes_per_month: 1848,
  co2_kg_per_trip: 42, lorry_day: { limited_by: "shift", trips_without_rules: 3, words: "a day", break_minutes: 45 } });
const DATA = { rows: [ROW(0, true), ROW(1, true)], planning: { shift_hours_per_day: 10, working_days_per_month: 22, shift_note: "" },
  hour_times: { profile: TIP, screen_hours: ["08:00"] } };
const BEST = { day: "2026-12-03", checks: {}, route: { route: "R001", answer: "Keep the route in use", option: null, alt: null, lorry: TIP,
  lorry_basis: "approved loads", other_lorries: [], in_use: null, why: "", trade_short: "", trade_also: "", held_back: null, counts_in_use: {},
  checks: { limits_held: true, community_all_options: true, collision_history: "current" }, options: [] } };
let REST = { baked: true, hits: [], match_m: 100 };
w.fetch = (url) => { const u = String(url);
  if (/\/routes\/R001\/analysis$/.test(u)) return respond(DATA);
  if (/\/routes\/R001\/best-option$/.test(u)) return respond(BEST);
  if (/\/routes\/R001\/restrictions$/.test(u)) return typeof REST === "function" ? REST() : respond(REST);
  if (/\/collision-hours$/.test(u)) return respond({});
  return new Promise(() => {}); };

(async () => {
  if (!loaded || typeof w.RouteAnalysis !== "function") { ok("RouteAnalysis is defined", false); return finish(); }
  try {
    // ---- card 4: R001, no haul road linked, an access road timed at its speed ----
    // the organisation HAS haul roads (haulRoads) and every row passes an access road (haul_zones) in both cases; only
    // the route's own links (haulLinked) differ
    const open = async (linked) => {
      const m = await mount(E(w.RouteAnalysis, { routeId: "R001", token: "t", onFocus(){}, onPromote(){}, promoting: "", leg: "loaded",
                                                 haulRoads: [{ id: "Z007", name: "Langton haul road" }], haulLinked: linked }));
      const btn = m.host.querySelector("button[data-bo-all]");
      if (btn) { await act(async () => { btn.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); for (let i = 0; i < 4; i++) await tick(); }
      return m;
    };
    const m = await open(0);
    const rows = [...m.host.querySelectorAll("table[data-bo-table] tbody tr")];
    const heads = [...m.host.querySelectorAll("table[data-bo-table] thead th")].map(th => th.textContent.trim());
    const cellOf = (tr, h) => tr.children[heads.indexOf(h)].textContent.replace(NB, " ");
    ok("DOM 4: All figures opens with R001's two rows", rows.length === 2, rows.length);
    ok("⭐ DOM 4: the turnaround reads '63 min‡' (no 'm' alone)", TRY(() => cellOf(rows[0], "Turn") === "63 min‡"), TRY(() => cellOf(rows[0], "Turn")));
    ok("⭐ DOM 4: the cycle at two decimals beside the hour columns ('2.36 h' beside '2.42 h'; it read 2.355 h)",
       TRY(() => cellOf(rows[0], "Cycle") === "2.36 h" && cellOf(rows[0], "08:00") === "2.42 h"), TRY(() => cellOf(rows[0], "Cycle") + " | " + cellOf(rows[0], "08:00")));
    ok("⭐ DOM 4: t/day and t/month with comma thousands at one decimal ('84.0', '1,848.0')",
       TRY(() => cellOf(rows[0], "t/day") === "84.0" && cellOf(rows[0], "t/month") === "1,848.0"), TRY(() => cellOf(rows[0], "t/month")));
    ok("⭐ DOM 4: no '†' on a route with no haul road linked (an access road's speed set it on nearly every route)",
       !m.host.querySelector("table[data-bo-table]").textContent.includes("†") && !m.host.querySelector("[data-fig-marks]").textContent.includes("†"));
    ok("⭐ DOM 4: '‡' is keyed under the table", TRY(() => m.host.querySelector("[data-fig-marks]").textContent.includes("‡ includes gate check-in time")),
       TRY(() => m.host.querySelector("[data-fig-marks]").textContent));
    await m.done();
    const m2 = await open(1);
    ok("DOM 4: with a haul road linked the '†' shows on the cycle and in the key",
       m2.host.querySelector("table[data-bo-table]").textContent.includes("†") && m2.host.querySelector("[data-fig-marks]").textContent.includes("† haul road at its set speed"));
    await m2.done();

    // ---- card 3: the closures line, no hits and a failure ----
    w.__TENANT.restrictions = { short: "National Highways", dated: true, attribution: "National Highways" };
    const r1 = await mount(E(w.RouteRestrictions, { routeId: "R001" }));
    ok("⭐ DOM 3: no hit: 'No planned closures within 100 m of this route.' (no source's name)",
       r1.host.textContent.trim() === "No planned closures within 100 m of this route.", r1.host.textContent);
    await r1.done();
    REST = { error: "National Highways could not be reached: timeout" };
    warns.length = 0;
    const r2 = await mount(E(w.RouteRestrictions, { routeId: "R001" }));
    ok("⭐ DOM 3: a failure is one plain sentence (errSay) naming no source; the server's words go to the console",
       r2.host.textContent.trim() === "Planned closures could not be checked. Wayscope could not do this just now. Try again in a minute."
       && !r2.host.textContent.includes("National Highways") && warns.some(x => x.includes("National Highways could not be reached")), r2.host.textContent);
    await r2.done();
    REST = () => respond({ detail: "upstream" }, 502);
    const r3 = await mount(E(w.RouteRestrictions, { routeId: "R001" }));
    ok("⭐ DOM 3: a failed request says so in errSay's words, no status number",
       r3.host.textContent.trim().startsWith("Planned closures could not be checked.") && !/502/.test(r3.host.textContent), r3.host.textContent);
    await r3.done();
    w.__TENANT.restrictions = null;

    // ---- card 5: the chip ----
    const near = { fetched_at: "2026-11-16", routes: { R021: { schools: 1, hospitals: 0, health: 1, bus_stops: 18 }, R2: { hospitals: 1, health: 1 } } };
    const n1 = await mount(E(w.NearCell, { data: near, id: "R021" }));
    ok("⭐ DOM 5: the chip reads '1 hospital or health centre' (a no-break space after the figure)",
       n1.host.textContent.replace(NB, " ").includes("1 hospital or health centre") && n1.host.textContent.includes("1 hospital"), n1.host.textContent);
    await n1.done();
    const n2 = await mount(E(w.NearCell, { data: near, id: "R2" }));
    ok("⭐ DOM 5: two read '2 hospitals and health centres'", n2.host.textContent.replace(NB, " ") === "2 hospitals and health centres", n2.host.textContent);
    await n2.done();
  } catch (e) { ok("the DOM checks ran", false, e.stack); }
  finish();
})();

function finish(){
  for (const f of fail) console.log("  FAIL: " + f);
  console.log(`ui_fix_l4_routes_page.js: ${pass} passed, ${fail.length} failed`);
  process.exitCode = fail.length ? 1 : 0;
}
