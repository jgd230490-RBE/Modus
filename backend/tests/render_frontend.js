/*
 * 2.5b — RENDER the frontend, don't just grep it.
 *
 * WHY THIS EXISTS
 * ---------------
 * parse_frontend.js asserts at source level, which is right for "is this control really
 * gone" but cannot catch the failure 2.5b was most likely to introduce: a page in the
 * new rail that names a component that does not exist, or a component whose render path
 * reaches an identifier that was deleted with My submissions and Approvals. TypeScript
 * parses that happily; it only blows up when React tries to render it.
 *
 * So this evaluates the whole <script type="text/babel"> block in a vm with the real
 * React, stubs everything a browser would provide, and calls
 * ReactDOMServer.renderToStaticMarkup on each page of the portal.
 *
 * ⚠️ WHAT THIS DOES **NOT** PROVE
 * -------------------------------
 * useEffect never runs under renderToStaticMarkup, so every fetch in this file is a
 * promise that never settles and every page renders its LOADING or EMPTY branch. That
 * means:
 *   - no table row, no filter behaviour and no save path is exercised here;
 *   - Mapbox is a stub, so Data Management renders its chrome and an empty div;
 *   - CSS, layout and anything visual are unverified — there is no browser.
 * What it proves is exactly one thing, and it is the thing greps cannot: every page the
 * rail can reach mounts without throwing.
 */
// NARROWED 10 Nov 2026 (wave 2, UI critique finding 20, decision 5): every pin below on a figure's format now reads the one
// format: a comma for thousands ("19,950", toLocaleString("en-US") as is), money against the symbol ("€0.85"), a fuel price
// "per litre" where there is room and "/L" in the compact card, a month picker's "Sep 2026". The figures are unchanged.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
// 18 Oct 2026 (D104 for the JS harnesses): today is a fixed day, shifted not frozen (lib/harness_clock.js) — the
// Dashboard's this month ± 6 follows the clock, and the fixture lines sit in Sep–Nov 2026. Both realms: here, and the
// sandbox the app runs in (below, before the app's script). HARNESS_TODAY=YYYY-MM-DD runs on another day.
const CLOCK = require(path.join(__dirname, "lib", "harness_clock.js"));
CLOCK.pinNode();
// 29 Sep 2026: resolve the global packages through NODE_PATH or a node_modules on the
// path first (CI, Codespace, any sandbox); the old sandbox's fixed folder is the fallback.
const G = (() => { try { require.resolve("typescript"); return ""; } catch (e) { return "/home/claude/.npm-global/lib/node_modules/"; } })();
const ts = require(G + "typescript");
const React = require(G + "react");
const ReactDOMServer = require(G + "react-dom/server");

const ROOT = path.resolve(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8").replace(/\r\n?/g, "\n");   // 9 Oct 2026: a Windows checkout (core.autocrlf) hands us CRLF; the regexes expect LF

let pass = 0;
const fail = [];
function ok(label, cond, extra) {
  if (cond) pass++;
  else fail.push(label + (extra ? "  " + extra : ""));
}

// ---- 12 Nov 2026 (claude/suite-fixture-order): a STALE fixture fails here, loudly, whatever order the harnesses ran in.
// Until then run_suite ran this file BEFORE the Python harnesses that write its fixtures, so CI rendered the copies
// committed on 27 Oct, which lack fields the backend sends now, and every check below passed against the old shape.
// Each entry names fields the backend's page sends today; a fixture without one was written by older code. The fix is to
// run the harness named (run_suite runs it first) and, when the page's shape moved on purpose, commit the rewritten file.
const FIXTURE_SHAPE = [
  ["lookahead_page.json", "test_lookahead.py", [
    ["account.short_flag_pct", (f) => typeof (f.account || {}).short_flag_pct === "number"],
    ["account.short_flagged", (f) => "short_flagged" in (f.account || {})],
    ["account.shortfall_t", (f) => "shortfall_t" in (f.account || {})],
    ["account.rows[].short_flag", (f) => ((f.account || {}).rows || []).length > 0 && f.account.rows.every(r => "short_flag" in r)],
    ["clashes.short_flag_pct", (f) => typeof (f.clashes || {}).short_flag_pct === "number"],
    ["a forecast stockpile (account.stock[].forecast with plan_out)", (f) => ((f.account || {}).stock || []).some(s => s.forecast === true && "plan_out" in s)],
    ["horizon.stock", (f) => Array.isArray((f.horizon || {}).stock)],
    ["commit.lines[].context.return_mode", (f) => ((f.commit || {}).lines || []).some(l => "return_mode" in (l.context || {}))],
  ]],
  ["lookahead_page_fuel.json", "test_costing.py", [
    ["account.short_flag_pct", (f) => typeof (f.account || {}).short_flag_pct === "number"],
    ["clashes.short_flag_pct", (f) => typeof (f.clashes || {}).short_flag_pct === "number"],
  ]],
  ["sim_day.json", "test_sim.py", [
    ["busy_hours", (f) => "busy_hours" in f],
    ["traffic_limits", (f) => "traffic_limits" in f],
  ]],
];
function fixtureMissing(f, shape) { return shape.filter(([, has]) => { try { return !has(f); } catch (e) { return true; } }).map(([name]) => name); }
for (const [file, writer, shape] of FIXTURE_SHAPE) {
  const p = path.join(__dirname, "fixtures", file);
  const f = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null;
  const missing = f ? fixtureMissing(f, shape) : ["the file"];
  ok(`⭐ FIXTURE SHAPE: ${file} carries what the backend sends now (else it is stale: run ${writer} first, as run_suite does)`,
    missing.length === 0, "missing: " + missing.join(", "));
}

const m = html.match(/<script type="text\/babel"[^>]*>([\s\S]*?)<\/script>/);
if (!m) { console.log("no babel block"); process.exit(1); }
// the mount call is the one line that needs a real DOM; drop it and export instead
const src = m[1].replace(/^ReactDOM\.createRoot\([\s\S]*?\);\s*$/m, "");
const js = ts.transpileModule(src, {
  compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2019 },
}).outputText;

// ---- the browser, stubbed ------------------------------------------------------
const store = () => {
  const d = {};
  return { getItem: k => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = String(v); },
           removeItem: k => { delete d[k]; }, clear: () => { for (const k in d) delete d[k]; } };
};
// a fetch that never settles: every useEffect is unreachable here anyway, and a
// promise that resolves would only invite this harness to pretend it tested the
// loaded state, which it does not.
const fetchStub = () => new Promise(() => {});
const el = () => ({ appendChild(){}, removeChild(){}, click(){}, setAttribute(){}, style: {},
                    addEventListener(){}, removeEventListener(){}, getContext: () => null });
const sandbox = {
  React, console, Math, Date, JSON, URL: { createObjectURL: () => "blob:x", revokeObjectURL(){} },
  URLSearchParams, Blob: function(){}, setTimeout, clearTimeout, setInterval, clearInterval,
  localStorage: store(), sessionStorage: store(), fetch: fetchStub,
  alert(){}, confirm: () => true, prompt: () => "reason",
  mapboxgl: { Map: function(){ return { on(){}, remove(){}, getCanvas: () => ({ style: {} }),
              addControl(){}, getSource: () => null, getLayer: () => null, resize(){}, setStyle(){} }; },
              accessToken: "", NavigationControl: function(){}, ScaleControl: function(){} },
  Chart: function(){ return { destroy(){}, update(){} }; },
};
sandbox.window = sandbox;
sandbox.document = { getElementById: () => el(), createElement: () => el(), body: el(),
                     addEventListener(){}, removeEventListener(){} };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(CLOCK.shiftSource(), sandbox);   // 18 Oct 2026: the app's realm reads the same shifted clock as the checks

let loaded = true;
try {
  vm.runInContext(js, sandbox, { filename: "index.tsx" });
  ok("the whole script block evaluates", true);
  // 18 Oct 2026: the shifted clock holds in both realms (lib/harness_clock.js)
  const _appDay = vm.runInContext("new Date().toISOString().slice(0, 10)", sandbox), _hereDay = new Date().toISOString().slice(0, 10);
  ok(`CLOCK: today is ${CLOCK.TODAY} in the checks AND in the app's sandbox, and the clock still moves`,
     _appDay === CLOCK.TODAY && _hereDay === CLOCK.TODAY && Math.abs(vm.runInContext("Date.now()", sandbox) - Date.now()) < 5000
     && vm.runInContext("Date.__harnessShifted", sandbox) === true, `app ${_appDay}, here ${_hereDay}`);
} catch (e) {
  loaded = false;
  ok("the whole script block evaluates", false, e.message);
}

// 11 Oct 2026: day of the week of an ISO date (0 Sunday … 6 Saturday), for the week fixtures' "today"
const isoDow = (iso) => new Date(iso + "T00:00:00Z").getUTCDay();
const weekdayInWeek = (fx) => !!(fx && fx.today && fx.commit_week && fx.commit_week.from <= fx.today
  && fx.today <= fx.commit_week.to && isoDow(fx.today) >= 1 && isoDow(fx.today) <= 5);
// 13 Oct 2026 (W6, narrowed): ", today" (one " · " a cell at most)
const TODAY_HEADER = /(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+, today/;

// ---- the fixture ---------------------------------------------------------------
// Deliberately minimal and deliberately EMPTY of routes: a first-boot database is the
// state most likely to throw, and it is the state a new empty-state branch is written
// for. A populated fixture would not reach those branches at all.
const meta = {
  routes: [], materials: ["Aggregate"], vehicles: ["Artic Tipper (44t)"], units: ["m3", "t", "vehicles"],
  months: { start_year: 2026, count: 60 }, factors: { material_density_t_per_m3: {}, vehicle_payload_t: {},
  vehicle_emissions_kg_co2e_per_km: {}, planning: { working_days_per_month: 21 } },
  // NARROWED 11 Oct 2026 (EU vehicles removed): the languages the server OFFERS — English alone for the seed
  // (it sent every slot, ["en", "eu", "ee"], until then)
  mapbox_token: "", vehicle_labels: { labels: {}, fallbacks: {}, langs: ["en"] },
  disciplines: [], sections: [],
};
const planner = { role: "planner", label: "Planner", ipt: null, can_approve: true,
                  ipt_locked: false, ipt_required: true, demo: false, ipts: ["IPT1", "IPT2"] };
const submitter = { role: "ipt", label: "IPT 3", ipt: "IPT3", can_approve: false,
                    ipt_locked: true, ipt_required: true, demo: false, ipts: ["IPT3"] };

function render(label, node) {
  try {
    const out = ReactDOMServer.renderToStaticMarkup(node);
    ok(label, typeof out === "string" && out.length > 0);
    return out;
  } catch (e) {
    ok(label, false, e.message);
    return "";
  }
}

if (loaded) {
  const h = React.createElement;
  const { Portal, Forecasts, ConfigPage, PageHeader, EmptyState, Dashboard, LookAhead,
          DataManagement, Matrix, CostingTab, FuelWidget, SimulationPage, PhoneSimulation } = sandbox;   // 29 Oct 2026: the Simulation's own page

  ok("the new shell components are all defined",
    [Portal, Forecasts, ConfigPage, PageHeader, EmptyState].every(f => typeof f === "function"));
  ok("My submissions and Approvals are gone from the module, not just unrendered",
    sandbox.MySubmissions === undefined && sandbox.Approvals === undefined);

  // ---- every page of the rail, as a planner ------------------------------------
  // Portal keeps the page in localStorage, so each page is selected by seeding it and
  // rendering fresh. That also proves the persistence path parses a value it did not
  // write itself.
  const PAGES = ["dashboard", "submit", "forecasts", "carbon", "lookahead", "locations", "routes",
                 "zones", "config", "map"];
  for (const page of PAGES) {
    sandbox.localStorage.setItem("modus_page", page);
    const out = render(`the ${page} page renders for a planner`,
      h(Portal, { role: planner, who: "tester", meta, metaErr: false, vehLang: "en" }));
    if (page === "map") ok("...the map page is an iframe", out.includes("<iframe"));
    // REVERSED 27 Oct 2026 (F3 c / P5): no admin token box anywhere; a planner reads Config and cannot save it
    // NARROWED 9 Nov 2026 (UI critique card 10): the planner's page is read-only from the top — one line says so, the fields
    // sit in a disabled fieldset (asserted mounted, in ui_fix_configclp.js: this static render is the loading state), and the foot no longer carries a Save bar or "Only an admin can save the configuration."
    if (page === "config") ok("...the config page asks for no admin token; a planner reads it, 'Only an admin can save the configuration.'",
      !out.includes("Admin token") && out.includes("You can read the configuration. An admin changes it.")
      && !out.includes("Only an admin can save the configuration.") && !out.includes(">Save</button>"));
    if (page === "carbon") ok("...the carbon page waits for its one read (no figures before the server answers)", out.includes("Loading the carbon planner"));
  }

  // ---- the submitter sees the same shell minus the Data group -------------------
  sandbox.localStorage.setItem("modus_page", "forecasts");
  const subOut = render("the portal renders for an IPT submitter",
    h(Portal, { role: submitter, who: "tester", meta, metaErr: false, vehLang: "en" }));
  ok("⭐ a submitter is not offered the Data group",
    !subOut.includes(">Locations<") && !subOut.includes(">Config<") && subOut.includes(">Look-ahead<"));
  ok("...and is not offered Zones either", !subOut.includes(">Zones<"));
  const planOut = (sandbox.localStorage.setItem("modus_page", "forecasts"), render(
    "the planner is offered the Data group",
    h(Portal, { role: planner, who: "tester", meta, metaErr: false, vehLang: "en" })));
  ok("...which lists all four data pages",
    [">Locations<", ">Routes<", ">Zones<", ">Config<"].every(s => planOut.includes(s)));

  // ---- the states a page can be in ---------------------------------------------
  ok("metaErr renders the service message rather than an empty shell",
    render("portal with metaErr",
      h(Portal, { role: planner, who: "t", meta: null, metaErr: true, vehLang: "en" }))
      .includes("reach the forecasting service"));   // apostrophes arrive HTML-escaped
  ok("no meta yet renders a loading state",
    render("portal with no meta",
      h(Portal, { role: planner, who: "t", meta: null, metaErr: false, vehLang: "en" }))
      .includes("Loading"));

  // ---- the merged page, both ways ----------------------------------------------
  const fPlanner = render("Forecasts renders for an approver",
    h(Forecasts, { meta, who: "t", access: planner, onEdit(){}, onChanged(){} }));
  const fSubmitter = render("Forecasts renders for a submitter",
    h(Forecasts, { meta, who: "t", access: submitter, onEdit(){}, onChanged(){} }));
  ok("⭐ the two roles get different copy, not one wording for both",
    fPlanner !== fSubmitter && fPlanner.includes("Approve or reject each line;")   // NARROWED 27 Oct 2026 (the final UI pass): the planner's lead is one line
    && fSubmitter.includes("across every year each one covers")
    && !fPlanner.includes("across every year each one covers"));

  // ---- 10 Oct 2026: the Carbon planner POPULATED from the scenario test_carbon.py writes
  // (154.863 t baseline; 'Greener' −122.371 t; drivers disposal, fuel, recycled — hand-worked there)
  // RE-PINNED 8 Nov 2026 (the return journey): every transport figure in the two fixtures moved — the loaded leg at the laden factor,
  // the way back at the empty factor × the route's share (test_carbon.py and test_carbon_target.py hand-work them)
  const cbPath = path.join(__dirname, "fixtures", "carbon_scenario.json");
  ok("the carbon-scenario fixture exists (written by test_carbon.py)", fs.existsSync(cbPath));
  if (fs.existsSync(cbPath) && typeof sandbox.CarbonPage === "function") {
    const cs = JSON.parse(fs.readFileSync(cbPath, "utf8"));
    const cOut = render("the Carbon page renders POPULATED from the scenario fixture", h(sandbox.CarbonPage, { meta, access: planner, initialData: cs }));
    // NARROWED 11 Oct 2026 (plain-English pass): the same figures, in the new words
    ok("⭐ ...the approved plan 154.9 t and the alternative 32.8 t, 122.4 tCO2e lower (79.0%)",
      cOut.includes(">Approved plan<") && cOut.includes("154.9") && cOut.includes("32.5")
      && cOut.includes("122.4 tCO2e lower than the approved plan (79.0%)") && !cOut.includes("Baseline"));
    // NARROWED 11 Oct 2026 (the process layout: step 3's "Battery electric lorries" control now comes before the ranking in
    // step 5, so the order is read inside the ranking, from its heading on)
    const iW = cOut.indexOf("Which decisions change carbon most"), iD = cOut.indexOf("Receiving site and disposal method", iW), iF = cOut.indexOf(">Battery electric lorries<", iD);
    ok("⭐ ...the drivers in the server's order: receiving site and disposal method, then battery electric lorries, then recycled content",
      iW > 0 && iD > iW && iF > iD && cOut.indexOf("Recycled content", iF) > iF);
    ok("...lorry loads beside the carbon: 335 on the approved plan, 382 on the alternative, 47 more because each lorry carries less",
      cOut.includes(">335<") && cOut.includes(">382<") && cOut.includes("47 more lorry loads, because each lorry carries less"));
    ok("...the NH intensity is the restated 159 to 181 at 2023 prices, context only",
      cOut.includes("159 (2024/25) to 181 (2025/26) tCO2e per £m, 2023 prices") && !cOut.includes("210"));
    ok("...the three methods side by side, the NH Carbon Tool basis labelled for comparison",
      cOut.includes("Wayscope: per vehicle-km, each leg at its own factor") && cOut.includes("National Highways Carbon Tool method (for comparison)")   // RE-PINNED 8 Nov 2026
      && cOut.includes("46.2"));
    ok("...the diesel-or-electric table: 300 diesel trips, 342 electric, 19 950 kWh",
      cOut.includes(">Battery electric<") && cOut.includes(">300<") && cOut.includes(">342<") && cOut.includes("19,950")
      && cOut.includes("no charge needed inside a shift") && !cOut.includes("up to 0 charge"));
    ok("...the controls: a disabled recycled slider for soil with the reason, the EPD fields, the electric switch",
      cOut.includes("Not available: no primary-production factor is published for Soils.") && cOut.includes("EPD reference (required)")
      && cOut.includes("Battery electric lorries") && cOut.includes("Where Config has an electric profile for that lorry"));
    // after the show (11 Oct 2026, items 8, 9, 11–15) — the figures test_carbon.py hand-works
    // NARROWED 11 Oct 2026 (the process layout: "What this page counts" is now the "What this counts" details in step 1)
    ok("...item 8 what the page counts, and the one unrouted line named as left out",
      cOut.includes("<summary>What this counts</summary>") && cOut.includes("Making the material (A1–A3); transport to site and back, both legs (A4)")
      && cOut.includes("1 plan line has no route distance yet: transport not counted"));
    ok("...item 14 the life-cycle modules on both cards: 30.4 · 4.1 · 120.3 and 25.1 · 0.9 · 6.5",
      cOut.includes("By life-cycle module: A1–A3 30.4 · A4 4.1 · A5 120.3") && cOut.includes("By life-cycle module: A1–A3 25.1 · A4 0.9 · A5 6.5"));
    ok("...item 12 well-to-wheel beside the totals: 13.7 and 2.0 tCO2e, and in the methods table",
      cOut.includes("Transport well-to-wheel: 13.7 tCO2e") && cOut.includes("Transport well-to-wheel: 2.0 tCO2e")
      && cOut.includes("Wayscope, well-to-wheel (adds producing the fuel or electricity)"));
    ok("...item 9 each decision's lorry effect: the soil hub 4 800 fewer lorry-km; electric 47 more loads and 1 960 more lorry-km; the alternative 3 512 fewer",
      cOut.includes("4,800 fewer lorry-km") && cOut.includes("47 more lorry loads · 1,960 more lorry-km")
      && cOut.includes("no change in lorry loads or lorry-km") && cOut.includes("3,512 fewer lorry-km"));
    ok("...item 13 the waste hierarchy on the muck-away route (landfill: disposal) and on each method offered",
      cOut.includes("Waste hierarchy: disposal") && cOut.includes("Recycled (closed-loop) · waste hierarchy: recycling")
      && cOut.includes("Wayscope does not replace these or the duty of care"));
    // NARROWED 11 Oct 2026 (the process layout: the summary is step 5's second action, its commentary in a details;
    // "Using these results" is "Who acts on these results" under About these figures)
    ok("...item 11 the summary card and item 15 who acts",
      cOut.includes("<summary>Add a commentary (optional)</summary>") && cOut.includes("Download the summary (PDF)") && cOut.includes("Who acts on these results")
      // REVERSED 11 Oct 2026 ("Buyer" is not a CLOCS role, so the page no longer says the roles are CLOCS's)
      && cOut.includes("Principal contractor") && !cOut.includes("as CLOCS names them") && cOut.includes("Agrees the carbon target for the scheme (a planner records it in step 6)"));
    ok("...the Planned panel and the known limits, and nothing renders as undefined or NaN",
      cOut.includes("Not built yet") && cOut.includes("Known limits") && !/undefined|NaN/.test(cOut));

    // ---- 11 Oct 2026: the process layout and step 6, the carbon target (fixtures/carbon_target.json from
    // test_carbon_target.py: a 74.0% target (held to 6 dp, 73.098745), approved 161.446, with the decisions 43.431,
    // target 41.387, gaps 117.668 and 0.0, the server's verdicts "not on target" and "on target", pending 5.342).
    // The other states are the same GET with the fields the server would send (verdicts included).
    ok("⭐ ...the six steps render in order, with the result strip at the foot pointing to step 5",
      [1, 2, 3, 4, 5, 6].every(n => cOut.indexOf(`id="carbon-step-${n}"`) > 0 && (n === 1 || cOut.indexOf(`id="carbon-step-${n - 1}"`) < cOut.indexOf(`id="carbon-step-${n}"`)))
      && ["Your approved plan", "Materials", "Lorries and routes", "Surplus material", "Result", "Carbon target"].every(t => cOut.includes(`<span>${t}</span>`))
      && cOut.includes("Result: <b>32.5 tCO2e</b>, 122.4 tCO2e lower (79.0%)") && cOut.includes(">See step 5</button>")
      && cOut.indexOf(">See step 5</button>") > cOut.indexOf('id="carbon-step-6"'));
    const ct6Path = path.join(__dirname, "fixtures", "carbon_target.json");
    ok("the carbon-target fixture exists for the Carbon page's step 6 (written by test_carbon_target.py)", fs.existsSync(ct6Path));
    if (fs.existsSync(ct6Path)) {
      const CT6 = JSON.parse(fs.readFileSync(ct6Path, "utf8"));
      const with6 = (s, t) => ({ target: { ...CT6.target, ...(t || {}) }, status: { ...CT6.status, ...s } });
      const step6 = (o) => { const i = o.indexOf('id="carbon-step-6"'); return i < 0 ? "" : o.slice(i, o.indexOf("About these figures", i)); };
      const cp = (ct, acc) => render("the Carbon page renders a carbon target state", h(sandbox.CarbonPage, { meta, access: acc || planner, who: "Sam", initialData: cs, initialTarget: ct }));
      const pSet = cp(CT6), p6 = step6(pSet);
      // NARROWED 11 Oct 2026 (the review: one way of saying the target on all four pages; the verdicts are the server's):
      // "which is 41.4 tCO2e today" is the Dashboard's "= 41.4 tCO2e"; the figures are no longer bold, as on the Dashboard
      ok("⭐ ...step 6, a planner and a set target: the target; as forecast 117.7 tCO2e over; with the agreed decisions on target (the server's verdict); what the pending lines would add; who set it",
        p6.includes(">Target: 74.0% below the approved plan = 41.4 tCO2e<") && p6.includes(">As forecast: 159.1 tCO2e, 117.7 tCO2e over the target<")
        && p6.includes(">With the agreed decisions: 41.4 tCO2e, on target<") && p6.includes("Lines waiting for approval would add 5.3 tCO2e.")
        && p6.includes(">Set by Sam (planner)<") && p6.includes("<li>Recycled content 30% — Small aggregate</li>") && !/undefined|NaN/.test(pSet));
      ok("...the planner's controls: the stored mode pressed and ticked, Set waiting for a choice (and saying so), Open the agreed decisions, Clear the target",
        p6.includes('aria-pressed="true"') && p6.includes("✓ % below the approved plan") && p6.includes(">Fixed tCO2e cap</button>")
        // NARROWED 11 Oct 2026 (Set wraps on a phone: style white-space normal)
        && /<button type="button" class="btn-pri" style="white-space:normal" disabled="">Set as the scheme&#x27;s carbon target<\/button>/.test(p6) && p6.includes("Make a choice in steps 2 to 4 first.")
        && p6.includes(">Open the agreed decisions</button>") && p6.includes(">Clear the target</button>"));
      ok("...and step 1 says there is a target, pointing to step 6",
        // NARROWED 11 Oct 2026 (the shared target sentence)
        pSet.slice(0, pSet.indexOf('id="carbon-step-2"')).includes(">Target: 74.0% below the approved plan = 41.4 tCO2e (step 6)<"));
      const pNone = step6(cp({ target: null, status: null }));
      ok("...no target: says so, the % mode picked for the next one, nothing to open or clear",
        // NARROWED 11 Oct 2026 (one "no target" sentence on all four pages)
        pNone.includes(">No carbon target set yet.<") && pNone.includes("✓ % below the approved plan") && !pNone.includes("Clear the target") && !pNone.includes("Open the agreed decisions"));
      // NARROWED 11 Oct 2026 (the server's verdict: under by 12.34 is not on target; the cap reads with its "(… when it was set)")
      const pCap = step6(cp(with6({ target_t: 41.387, gap_as_forecast_t: 117.668, gap_with_decisions_t: -12.34, on_target_with_decisions: false }, { mode: "cap" })));
      ok("...a cap reads as a fixed cap, ticked; a gap below it reads 12.3 tCO2e under the target",
        pCap.includes(">Target: a fixed cap of 41.4 tCO2e (74.0% below the approved plan when it was set)<") && pCap.includes("✓ Fixed tCO2e cap")
        && pCap.includes(">With the agreed decisions: 41.4 tCO2e, 12.3 tCO2e under the target<") && !/undefined|NaN/.test(pCap));
      // REVERSED 11 Oct 2026 (the review: a team code got the scheme's % applied to its own lines, so a team the decisions do not
      // touch read "over the target" while the scheme was on it). The server now sends a team code no target_t, no gaps and no
      // verdicts in EITHER mode; the page says the target is the whole scheme's and labels the figures as the team's lines.
      // REVERSED AGAIN 13 Oct 2026 (the user, 12 Oct: each team gets its own share of the target): the server sends a team code
      // its share (target_t, share_pct: the target split by each team's plan with the decisions) and its own verdicts.
      // It asserted "for the whole scheme, not split by team" and no verdict.
      const TEAM6 = { scope: "team", target_t: 32.73, share_pct: 79.1, gap_as_forecast_t: 117.668, gap_with_decisions_t: 0, on_target_as_forecast: false, on_target_with_decisions: true };
      const pTeam = step6(cp(with6(TEAM6), submitter));
      const pTeamCap = step6(cp(with6(TEAM6, { mode: "cap" }), submitter));
      ok("⭐ ...a team code: its OWN share of the target (79.1%), % or cap, with its own verdicts; no controls, told who sets it; no team id",
        pTeam.includes(">Target for your team&#x27;s lines: 32.7 tCO2e, 79.1% of the scheme&#x27;s target (74.0% below the approved plan)<") && pTeam.includes("Your planner sets the scheme&#x27;s carbon target.")
        && !pTeam.includes("Set as the scheme") && !pTeam.includes("Clear the target") && !pTeam.includes("aria-pressed")
        && pTeamCap.includes(">Target for your team&#x27;s lines: 32.7 tCO2e, 79.1% of the scheme&#x27;s fixed cap of 41.4 tCO2e<")
        && [pTeam, pTeamCap].every(o => o.includes(">As forecast: 159.1 tCO2e, 117.7 tCO2e over the target<") && o.includes(">With the agreed decisions: 41.4 tCO2e, on target<")
          && o.includes("These figures are for your team&#x27;s lines only, against their share of the scheme&#x27;s target: the target split by each team&#x27;s plan with the agreed decisions. The shares add up to the target.")
          && !o.includes("not split by") && !o.includes("not compared"))
        && !/IPT\d/.test(pTeam + pTeamCap) && !/undefined|NaN/.test(pTeam + pTeamCap));
      ok("🔴 R3 ...a team code gets no 'Open the agreed decisions' and no list of the decisions (as on the Dashboard)",
        !pTeam.includes("Open the agreed decisions") && !pTeam.includes("The agreed decisions</p>") && !pTeam.includes("Recycled content 30%")
        && pSet.includes("The agreed decisions</p>") && p6.includes(">Open the agreed decisions</button>"));
      // NARROWED 11 Oct 2026 (the server's sentence now names the Carbon planner and says a planner sets it again; no bold figures)
      const pBad = step6(cp(with6({ with_decisions_t: null, gap_with_decisions_t: null, on_target_with_decisions: null,
        invalid: "The agreed decisions no longer fit the plan (route 'R4' does not exist), so the plan with them cannot be worked out. A planner needs to set the target again on the Carbon planner." })));
      ok("...decisions that no longer apply: the server's sentence in place of the second line, the as-forecast line kept",
        pBad.includes("The agreed decisions no longer fit the plan (route &#x27;R4&#x27; does not exist)") && !pBad.includes("With the agreed decisions:")
        && pBad.includes(">As forecast: 159.1 tCO2e, 117.7 tCO2e over the target<"));
      // 11 Oct 2026 (R2): ONE rule, the server's. A cap 2.0 tCO2e over reads over here as on the Dashboard; and the page
      // follows the server's verdict, not the size of the gap (a 2.0 gap the server calls on target reads on target)
      const pCap2 = step6(cp(with6({ approved_t: 7361.1, with_decisions_t: 7002.8, target_t: 7000.8, gap_with_decisions_t: 2.0, on_target_with_decisions: false }, { mode: "cap", cap_t: 7000.8 })));
      const pFollow = step6(cp(with6({ gap_with_decisions_t: 2.0, on_target_with_decisions: true })));
      ok("⭐ R2 ...a cap 2.0 tCO2e over reads '2.0 tCO2e over the target'; the verdict is the server's on_target, never a margin worked out here",
        pCap2.includes(">With the agreed decisions: 7,002.8 tCO2e, 2.0 tCO2e over the target<") && pFollow.includes(">With the agreed decisions: 41.4 tCO2e, on target<"));
      const pWhen = step6(cp(with6({}, { updated_at: "2026-10-11T23:30:00Z" })));
      const _d = new Date("2026-10-11T23:30:00Z"), _M = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
      const _day = `${_d.getDate()} ${_M[_d.getMonth()]} ${_d.getFullYear()}`;
      ok("...the date a target was set is the reader's own day (00:30 BST is 12 Oct, not the UTC 11 Oct), the same helper as the Dashboard's",
        pWhen.includes(`>Set by Sam (planner), ${_day}<`) && sandbox.ctSetBy({ updated_by: "Sam (planner)", updated_at: "2026-10-11T23:30:00Z" }) === `Set by Sam (planner), ${_day}`);
    }
  } else {
    ok("CarbonPage is defined", false);
  }

  // ---- 11 Sep: the Dashboard and the Forecasts page POPULATED from the server's cost lines
  // (test_costlines.py writes the fixture through costlines.lines() on its scratch database)
  const clPath = path.join(__dirname, "fixtures", "cost_lines.json");
  ok("the cost-lines fixture exists (written by test_costlines.py)", fs.existsSync(clPath));
  const cl = fs.existsSync(clPath) ? JSON.parse(fs.readFileSync(clPath, "utf8")) : null;
  if (cl) {
    const dMeta = { ...meta, months: { start_year: 2026, count: 24 }, materials: ["Small aggregate"], vehicles: ["Rigid 8-wheeler (32t)"],
                    factors: { ...meta.factors, material_density_t_per_m3: { "Small aggregate": 1.6 }, vehicle_payload_t: { "Rigid 8-wheeler (32t)": 20 } } };
    const dOut = render("the Dashboard renders POPULATED from the cost lines (initialData)", h(Dashboard, { meta: dMeta, initialData: cl }));
    ok("...with the three KPI groups — Volume, Cost, Carbon — and the coverage line",
      // 13 Oct 2026 (W3, narrowed): the coverage line in plain words
      dOut.includes(">Volume<") && dOut.includes(">Cost<") && dOut.includes(">Carbon<") && dOut.includes("plan lines have a route")
      && dOut.includes("leave out the " + (cl.totals.lines - cl.totals.baked_lines) + " not routed yet"));
    // the default view is Approved only, so the KPIs are sums over the Approved rows of the fixture
    const appr = cl.lines.filter(l => l.status === "Approved");
    const sumTrips = appr.reduce((a, l) => a + l.trips, 0);
    const fairT = appr.filter(l => l.fair.eur != null);
    const fairPerT = fairT.reduce((a, l) => a + l.fair.eur, 0) / fairT.reduce((a, l) => a + l.tonnes, 0);
    ok("...the trips KPI is the SUM of the server's rounded-up trips (no arithmetic of its own) and fair €/t the weighted figure",
      dOut.includes(">" + sumTrips.toLocaleString("en-US") + "<") && dOut.includes("planned €") && dOut.includes("fair € (model)")
      && dOut.includes("€" + fairPerT.toFixed(2)));
    ok("...the diesel index is in the header, and IPT / discipline filters exist",
      // NARROWED 30 Nov 2026 (L4 T33, T26 card 9b): the Team filter has its word over it and reads "Any" when nothing is picked
      dOut.includes("€" + (+cl.costing.index_eur_per_l).toFixed(3) + " per litre") && dOut.includes('<option value="All">Any</option>') && !dOut.includes("All Teams") && dOut.includes("All disciplines"));
    // 13 Oct 2026 (W3, narrowed): "not baked" reads "not routed"
    ok("...the route table prints planned € with a 'target' chip, fair € and fair €/t, and 'not routed' on the unbaked route",
      // 13 Oct 2026 (W6, narrowed): "not routed" is the unrouted line's status word, "Not routed"
      dOut.includes(">target<") && dOut.includes("Fair € (model)") && dOut.includes(">Not routed<") && !dOut.includes("not baked") && dOut.includes("Cost over time"));
    ok("...nothing renders as undefined or NaN", !/undefined|NaN/.test(dOut));
    // 11 Sep pm: the four groups, the Delivered figures from the fixture's reported line, every Fig with a title
    ok("...the Delivered-to-date group prints the server's actual tonnes and % of plan (a reported line is in the fixture)",
      dOut.includes(">Delivered to date<") && cl.totals.actual_tonnes != null
      && dOut.includes(">" + cl.totals.actual_tonnes.toLocaleString("en-US") + "<")   // NARROWED 10 Nov 2026 (wave 2, finding 20): a comma for thousands
      && dOut.includes("tonnes moved") && dOut.includes("plan lines"));     // 13 Oct 2026 (W3, narrowed): was "line-months"; 10 Nov (finding 19): "plan lines"
    ok("...every KPI value sits in a nowrap clamp()-sized div, none truncated",
      // 14 Oct 2026 (narrowed): the clamp() size is CSS now (.fig-val, pinned in parse_frontend), not an inline style
      (dOut.match(/kpi-num font-bold whitespace-nowrap fig-val/g) || []).length >= 16 && !/kpi-num[^"]*truncate/.test(dOut));
    // 13 Oct 2026 (W3, narrowed): the hover title became an info box button; no cursor:help is left
    ok("...every KPI cell has an info box (was: a title attribute on hover)",
      (dOut.match(/<div class="min-w-0"><div class="kpi-num[\s\S]*?class="ibtn" aria-label="About: [^"]+"/g) || []).length >= 16 && !dOut.includes("cursor-help"));
    ok("...the Today strip renders its loading state without the week, and the stock chart card is there (no stock table)",
      dOut.includes("Loading this week") && dOut.includes("Stockpile capacity") && !dOut.includes("Stock held") && dOut.includes("Big screen"));
    // 12 Oct 2026 (C4): the Monthly bulletin menu renders on the working view, closed, with the month and the two actions
    ok("...the Dashboard's working view carries the Monthly bulletin menu: the month select, Download the PDF, Open the page (/bulletin/?month=N)",
      dOut.includes('<details class="row-menu bulletin-menu">') && dOut.includes(">Monthly bulletin ▾</summary>")
      && dOut.includes(">Download the PDF</button>") && /<a href="\/bulletin\/\?month=\d+" target="_blank" rel="noopener">Open the page<\/a>/.test(dOut)
      && dOut.includes('aria-label="Bulletin month"'));
    ok("...the route table has a Delivered column with a % on the reported line and — elsewhere",
      dOut.includes(">Delivered") && / %<\/span>/.test(dOut));
    // with the week fixture: today's deliveries, this week to date, last week, the map card
    const wkPath = path.join(__dirname, "fixtures", "lookahead_page_fuel.json");
    const wk = fs.existsSync(wkPath) ? JSON.parse(fs.readFileSync(wkPath, "utf8")) : null;
    if (wk) {
      // 2026-10-11 (a Sunday): written on a weekend with the clock's date, this fixture's today had no
      // planned line and the check below failed on correct output. test_costing.py now pins today to a
      // weekday of the commit week (portable.fixture_today); this says so first, so a lost pin reads as itself.
      ok(`the week fixture's today (${wk.today}) is a weekday inside its commit week (pinned by test_costing.py on a weekend)`,
        weekdayInWeek(wk), `week ${(wk.commit_week || {}).from}..${(wk.commit_week || {}).to}`);
      const wOut = render("the Dashboard renders POPULATED with the week too (initialWeek)", h(Dashboard, { meta: dMeta, initialData: cl, initialWeek: wk }));
      const todayRows = [];
      wk.commit.lines.forEach(l => (l.days || []).forEach(d => { if (d.day_date === wk.today && ((d.planned_qty || 0) > 0 || d.actual_qty != null)) todayRows.push({ l, d }); }));
      const tT = todayRows.reduce((a, x) => a + ((x.d.derived || {}).tonnes || 0), 0);
      const tTrips = todayRows.reduce((a, x) => a + ((x.d.derived || {}).trips || 0), 0);
      ok(`...today (${wk.today}) lists ${todayRows.length} lines with the SERVER's day tonnes and trips summed (${tT} t, ${tTrips} trips)`,
        todayRows.length > 0 && wOut.includes(">tonnes<") && wOut.includes("day actuals typed today") && wOut.includes(">" + tT.toLocaleString("en-US") + "<")
        && wOut.includes(">" + tTrips.toLocaleString("en-US") + "<")
        // 13 Oct 2026 (W6, narrowed): the route id is a details line under each Today row
        && todayRows.every(x => wOut.includes("<dt>Route</dt><dd>" + x.l.route_id + "</dd>")));
      ok("...this week to date and last week's account are printed with their bars",
        wOut.includes("This week to date") && wOut.includes("Last week") && (wOut.match(/h-2 rounded-sm bg-slate-100/g) || []).length === 2
        && wOut.includes(`${wk.account.reported} of ${wk.account.lines} lines reported`));
      // NARROWED 8 Nov 2026 (2.1-13): the Dashboard's map is "Today on the map · the rest of this week faded", with its key row
      ok("...the map card carries the Look-ahead's CommitMap with the Dashboard's title and today's key, and no € anywhere in the Today strip",
        wOut.includes("Today on the map") && wOut.includes("the rest of this week faded") && wOut.includes('data-commit-key="today"')
        && wOut.includes("Today, back (empty)") && wOut.includes("Later this week")
        && !/€/.test(wOut.slice(wOut.indexOf("Today · "), wOut.indexOf("Delivered to date"))));
      ok("...nothing renders as undefined or NaN", !/undefined|NaN/.test(wOut));
      ok("...and a weekday's strip never says \"nothing planned today\"", !wOut.includes("nothing planned today"));
      // 22 Oct 2026 (UI fix 6, card 5; decision 6): the Today card on the big screen. Effects never run here, so nothing is
      // measured yet: in Rotate / One section (fill) the list is marked to fit and draws every row with no count line until
      // it is measured (dom_frontend.js mounts the measuring); "All sections" (card 4, held) and the desk are as before.
      const DT = sandbox.DashboardToday;
      const tvFill = render("UI FIX 6 card 5: the Today card renders on the big screen in Rotate / One section (wall + fill)", h(DT, { meta: dMeta, week: wk, wall: true, fill: true }));
      const tvAll = render("UI FIX 6 card 5: ...and in All sections (wall, not fill)", h(DT, { meta: dMeta, week: wk, wall: true, fill: false }));
      const tvDesk = render("UI FIX 6 card 5: ...and on the working Dashboard", h(DT, { meta: dMeta, week: wk, wall: false, fill: false }));
      ok("UI FIX 6 card 5: in Rotate / One section the list is marked to fit (data-today-fit) and, until it is measured, draws every row and no count line; both bars are there (the user: keep the progress bars)",
        tvFill.includes('data-today-fit="1"') && (tvFill.match(/<tr class="rd-row /g) || []).length === todayRows.length && todayRows.length > 0
        && !tvFill.includes("today-cut") && !tvFill.includes("today-more")
        && tvFill.includes("This week to date") && tvFill.includes("Last week") && (tvFill.match(/h-2 rounded-sm bg-slate-100/g) || []).length === 2);
      // REVERSED 22 Oct 2026 (card 4, the user's yes): All sections is marked to fit now, like Rotate / One section, in its 260 px
      // box (no count line until measured); the working Dashboard is still unchanged
      ok("UI FIX 6 card 4: All sections is marked to fit in its 260 px box (no count line until it is measured); the working Dashboard carries no fit marker and no count line, in its 190 px box as before",
        tvAll.includes('data-today-fit="1"') && !tvAll.includes("today-more") && tvAll.includes("max-height:260px")
        && tvAll.includes("This week to date") && tvAll.includes("Last week")
        && !tvDesk.includes("data-today-fit") && !tvDesk.includes("today-more") && tvDesk.includes("max-height:190px")
        && (tvAll.match(/<tr class="rd-row /g) || []).length === todayRows.length && (tvDesk.match(/<tr class="rd-row /g) || []).length === todayRows.length);
      // 2026-10-11: the weekend, rendered on purpose every day rather than only when the harness happens
      // to run on one: the same week with the server's today on its Sunday (the week's days already carry
      // Sat and Sun at 0 planned). Today has no line; the week's figures are still there.
      const sun = (wk.commit_week || {}).to;
      const sunRows = wk.commit.lines.reduce((n, l) => n + (l.days || []).filter(d => d.day_date === sun && ((d.planned_qty || 0) > 0 || d.actual_qty != null)).length, 0);
      const sOut = render("the Dashboard renders the same week on its Sunday (a weekend today)", h(Dashboard, { meta: dMeta, initialData: cl, initialWeek: { ...wk, today: sun } }));
      ok(`...on Sunday (${sun}) today lists no line: tonnes, trips, vehicles and reported read —, the strip says "nothing planned today", the week's figures stay`,
        isoDow(sun) === 0 && sunRows === 0 && sOut.includes("Today · Sunday") && sOut.includes("nothing planned today")
        && (sOut.match(/kpi-num[^>]*>—</g) || []).length >= 4 && sOut.includes("This week to date") && sOut.includes("trips planned this week")
        && !/undefined|NaN/.test(sOut), `${sunRows} rows on ${sun}`);
    }
    // Approved-only default: the Pending IPT2 line is not in the default view
    ok("...the default view is Approved only (the Pending line is filtered out; the status select says so)",
      // 13 Oct 2026 (W3, narrowed): the scope is said once, in the kicker ("· approved"); the subtitle that repeated it is gone
      // NARROWED 24 Nov 2026 (own look, B1 stage 6): the place line is in sentence case a part ("· Approved")
      dOut.includes(" · Approved<") && !dOut.includes("approved only") && !dOut.includes(">R4<"));
    const rowsFix = cl.lines.map(l => ({ route_id: l.route_id, discipline: l.discipline, section_id: l.section_id, month_index: l.month_index,
      quantity: l.quantity, unit: l.unit, status: l.status, ipt: l.ipt, material_type: l.material_type, material_description: null,
      vehicle_type: l.vehicle_type, submitted_by: "tester", reject_reason: null }));
    const fOut = render("the Forecasts page renders POPULATED with the cost column (initialRows + initialCost)",
      h(Forecasts, { meta: dMeta, who: "t", access: planner, onEdit(){}, onChanged(){}, initialRows: rowsFix, initialCost: cl }));
    const nLines = new Set(cl.lines.map(l => `${l.route_id}|${l.discipline}|${l.section_id}`)).size;
    // 13 Oct 2026 (W6, narrowed): the cost cell is two columns, Planned and Fair; the fair figure's reason for "—" and its
    // per-unit split are in the row's details
    ok("...one Cost cell per line, each with a planned figure (or 'rate not set') and a fair figure (or 'fair —')",
      (fOut.match(/data-cost-cell="1"/g) || []).length === nLines && (fOut.match(/<dt>Fair € \(model\)<\/dt><dd>€/g) || []).length >= 1
      && /<dt>Fair € \(model\)<\/dt><dd>(Not routed yet for this vehicle, so no distance and no fair price|No diesel index)<\/dd>/.test(fOut)
      && (fOut.match(/>target<\/span>/g) || []).length >= 1);
    ok("...and the fair figure carries €/t beside it", /<dt>Fair, per unit<\/dt><dd>€[\d.]+\/t, /.test(fOut));
    ok("...nothing renders as undefined or NaN", !/undefined|NaN/.test(fOut));
  }

  // ---- 11 Sep pm: the Submit matrix with the price while typing (initialCost) -------
  const pvPath = path.join(__dirname, "fixtures", "cost_preview.json");
  ok("the cost-preview fixture exists (written by test_costlines.py)", fs.existsSync(pvPath));
  const pv = fs.existsSync(pvPath) ? JSON.parse(fs.readFileSync(pvPath, "utf8")) : null;
  if (pv) {
    const mMeta = { ...meta, months: { start_year: 2026, count: 24 }, routes: [{ route_id: "R1", origin: "Pit", dest: "Site", distance_km: 30 }],
                    materials: ["Small aggregate"], vehicles: [pv.vehicle_type], planning_vehicles: [pv.vehicle_type],
                    factors: { ...meta.factors, material_density_t_per_m3: { "Small aggregate": 1.6, _default: 1.6 }, vehicle_payload_t: { [pv.vehicle_type]: 20, _default: 20 } } };
    const mOut = render("the Submit matrix renders with a cost preview (initialCost)",
      h(Matrix, { meta: mMeta, who: "t", editTarget: null, vehLang: "en", access: planner, initialCost: pv }));
    const fairT = pv.totals.fair;
    ok("...the strip prints the preview's fair € total, €/t, €/trip, €/km and the planned € with 'target rate'",
      mOut.includes('data-cost-strip="1"') && mOut.includes("€" + Math.round(fairT.eur).toLocaleString("en-US"))
      && mOut.includes("€" + (+fairT.per_t).toFixed(2)) && mOut.includes("€" + (+fairT.per_km).toFixed(2)) && mOut.includes("target rate"));
    ok("...and the diesel index the model priced at, with the winter note", mOut.includes("€" + (+pv.index_eur_per_l).toFixed(3) + " per litre") && mOut.includes("winter months"));
    ok("...nothing renders as undefined or NaN", !/undefined|NaN/.test(mOut));
    const mNone = render("the matrix renders with NO preview (nothing typed)", h(Matrix, { meta: mMeta, who: "t", editTarget: null, vehLang: "en", access: planner, initialCost: null }));
    // NARROWED 10 Nov 2026 (wave 3, finding 16): with nothing typed the strip is ONE line, not six zeros and two dashes; the
    // "type a quantity to see the price" words stay for a typed form whose price has not come back yet
    ok("...and says 'type a quantity to see the price' with fair — and 'rate not set'",
      mNone.includes('data-strip-empty="1"') && /Type a month(&#x27;|')s quantity: the loads, lorries and price show here\./.test(mNone)
      && !mNone.includes("rate not set") && !mNone.includes('data-cost-strip="1"'));
    const mUnb = render("the matrix renders an UNBAKED preview", h(Matrix, { meta: mMeta, who: "t", editTarget: null, vehLang: "en", access: planner,
      initialCost: { ...pv, baked: false, fair_reason: "not baked", cells: [], totals: { ...pv.totals, fair: { eur: null, per_t: null, per_trip: null, per_km: null } } } }));
    // 13 Oct 2026 (W3, narrowed): plain words
    ok("...which says why there is no fair price and where to fix it", mUnb.includes("not routed for") && mUnb.includes("route it on Data → Routes"));
  }

  // ---- 11 Oct 2026: the carbon target on the Dashboard, Forecasts and Submit forecast, from the fixtures
  // test_carbon_target.py writes: carbon_target.json (the planner's GET of a 74.0% target held to 6 dp: approved
  // 161.446, with the decisions 43.431, target 43.431, gaps 118.015 and 0.0 with the server's verdicts, pending
  // 5.653, transport 14.091)
  // and cost_preview_carbon.json (R1, 2900 t: material 22.629 + transport 5.636 = 28.265). The other
  // states (cap, team, under, no longer applies) are the same GET with the fields the server would send.
  const ctPath = path.join(__dirname, "fixtures", "carbon_target.json");
  const pcPath = path.join(__dirname, "fixtures", "cost_preview_carbon.json");
  ok("the carbon-target and preview-with-carbon fixtures exist (written by test_carbon_target.py)", fs.existsSync(ctPath) && fs.existsSync(pcPath));
  if (fs.existsSync(ctPath) && fs.existsSync(pcPath) && cl) {
    const CT = JSON.parse(fs.readFileSync(ctPath, "utf8"));
    const PC = JSON.parse(fs.readFileSync(pcPath, "utf8"));
    const NONE = { target: null, status: null };
    // the part of a page the target owns (a page's own team filter carries ids in its option values)
    const seg = (out, a, b) => { const i = out.indexOf(a); return i < 0 ? "" : out.slice(i, out.indexOf(b, i) < 0 ? undefined : out.indexOf(b, i)); };
    const withS = (s, t) => ({ target: { ...CT.target, ...(t || {}) }, status: { ...CT.status, ...s } });
    // NARROWED 11 Oct 2026 (R2 and the team change): each state carries the server's verdicts; a team code, % or cap, has no
    // target_t, gaps or verdicts (the server sends none), and the server's sentence for decisions that no longer apply is its new one
    // REVERSED 13 Oct 2026 (each team its share): a team code now carries its share and its verdicts (TEAMNO kept for the
    // one state with no share: decisions that no longer fit, so there is no plan with them to split by)
    const TEAMNO = { scope: "team", target_t: 32.73, share_pct: 79.1, gap_as_forecast_t: 117.668, gap_with_decisions_t: 0, on_target_as_forecast: false, on_target_with_decisions: true };
    const TEAMX = { scope: "team", target_t: null, share_pct: null, with_decisions_t: null, gap_as_forecast_t: null, gap_with_decisions_t: null, on_target_as_forecast: null, on_target_with_decisions: null,
      invalid: "The agreed decisions no longer fit the plan (route 'R4' does not exist), so your share of the target cannot be worked out. A planner needs to set the target again on the Carbon planner." };
    const CAP = withS({ target_t: 41.387, gap_as_forecast_t: 117.668, gap_with_decisions_t: 0, on_target_as_forecast: false, on_target_with_decisions: true }, { mode: "cap" });
    const TEAMP = withS(TEAMNO);
    const TEAMC = withS(TEAMNO, { mode: "cap" });
    const UNDER = withS({ gap_with_decisions_t: -12.34, on_target_with_decisions: false });
    const BAD = withS({ with_decisions_t: null, gap_with_decisions_t: null, on_target_with_decisions: null,
      invalid: "The agreed decisions no longer fit the plan (route 'R4' does not exist), so the plan with them cannot be worked out. A planner needs to set the target again on the Carbon planner." });
    const CAP2 = withS({ approved_t: 7361.1, with_decisions_t: 7002.8, target_t: 7000.8, gap_as_forecast_t: 360.3, gap_with_decisions_t: 2.0,
                         on_target_as_forecast: false, on_target_with_decisions: false }, { mode: "cap", cap_t: 7000.8 });
    const FOLLOW = withS({ gap_with_decisions_t: 2.0, on_target_with_decisions: true });
    const ctMeta = { ...meta, months: { start_year: 2026, count: 24 }, materials: ["Small aggregate"], vehicles: ["Rigid 8-wheeler (32t)"],
                     factors: { ...meta.factors, material_density_t_per_m3: { "Small aggregate": 1.6 }, vehicle_payload_t: { "Rigid 8-wheeler (32t)": 20 } } };
    const dash = (ct, extra) => render("the Dashboard renders with a carbon target state", h(Dashboard, { meta: ctMeta, initialData: cl, initialTarget: ct, ...(extra || {}) }));
    const dSet = dash(CT, { onOpen(){} });
    // 25 Nov 2026 (the Dashboard rethink, B; Q10): the carbon target is four FIGURES (Target, As forecast, With the agreed decisions, Transport carbon in
    // view), each with the server's verdict as a status (a shape and a word). One figure's markup, to the next figure or the end.
    const ctFigOf = (out, k) => { const i = out.indexOf(`data-ct-fig="${k}"`); if (i < 0) return ""; const j = out.slice(i + 10).search(/data-ct-fig="|<\/section>/); return j < 0 ? out.slice(i) : out.slice(i, i + 10 + j); };
    // NARROWED 11 Oct 2026 (a gap carries its unit, as on the Carbon page: "117.7 tCO2e over the target")
    // REVERSED 25 Nov 2026 (the Dashboard rethink, B; Q10)): the three sentences became three figures with their statuses; the target sentence is in the "i"
    ok("⭐ Dashboard: the carbon target's figures read the contract — target 41.4 t, 74.0 % below the approved plan; as forecast 159.1 t, 117.7 t over (a diamond); with the agreed decisions 41.4 t, on target (a dot)",
      dSet.includes('data-carbon-target="set"') && /41\.4 t<\/div><div class="ct-fig-s">74\.0 % below the approved plan</.test(ctFigOf(dSet, "target"))
      && ctFigOf(dSet, "forecast").includes(">159.1 t<") && /data-row-status="warn"><i aria-hidden="true"><\/i>117\.7 t over</.test(ctFigOf(dSet, "forecast"))
      && ctFigOf(dSet, "decisions").includes(">41.4 t<") && /data-row-status="ok"><i aria-hidden="true"><\/i>On target</.test(ctFigOf(dSet, "decisions"))
      && !dSet.includes(">As forecast: 159.1 tCO2e"));
    // NARROWED 11 Oct 2026 (R1 + R2): there is no rounding to absorb (the % is held to 6 dp, the gap is 0.0) and the verdict is
    // the server's; the page follows it — a 2.0 gap the server calls on target reads on target, never "2.0 over"
    const dFollow = dash(FOLLOW);
    ok("...the gap at set time is 0.0 and reads on target, not 0.0 over; the verdict is the server's (a 2.0 gap it calls on target reads on target)",
      !dSet.includes("0.0 over") && !dSet.includes("0.0 under") && CT.status.gap_with_decisions_t === 0 && CT.status.on_target_with_decisions === true
      // NARROWED 25 Nov 2026 (the Dashboard rethink, B; Q10)): the verdict is the figure's status
      && />On target</.test(ctFigOf(dFollow, "decisions")) && !dFollow.includes("2.0 t over") && !dFollow.includes("2.0 tCO2e over"));
    ok("...the strip offers the Carbon planner with a target set too (it only did with none)", dSet.includes(">Open the Carbon planner</button>"));
    // REVERSED 25 Nov 2026 (the Dashboard rethink, B; Q10)): the all-in sentence is in the title's "i" (dom_frontend opens it); the transport figure is the
    // section's fourth, "Transport carbon, in view", with its own "i" carrying the approved plan's transport part
    ok("...all-in in the title and its 'i', the transport figure beside the target's as the fourth figure; who set it, with no date for a scrubbed one",
      dSet.includes(">Carbon target · all-in<button") && !dSet.includes("The Transport carbon card above counts transport only")
      && ctFigOf(dSet, "transport").includes(">Transport carbon, in view<button") && ctFigOf(dSet, "transport").includes('aria-label="About: Transport carbon, in view"')
      && /loaded [\d.,]+ t · empty [\d.,]+ t/.test(ctFigOf(dSet, "transport")) && !dSet.includes('title="Transport is 14.1')
      && dSet.includes(">Set by Sam (planner)<"));
    ok("...the 2 agreed decisions, collapsed, in the server's words",
      dSet.includes("<summary>The 2 agreed decisions</summary>") && dSet.includes("<li>Recycled content 30% — Small aggregate</li>"));
    ok("🔴 ...after the six cards (still six) and the three key charts, before Cost over time; nothing undefined or NaN",
      // NARROWED 24 Nov 2026 (the Dashboard rethink, A1): a cell may carry its status edge class; the sixth is the target's answer
      (dSet.match(/class="card dash-card min-w-0( dc-(ok|warn|bad))?"/g) || []).length === 6 && dSet.indexOf('data-dash-card="target"') > 0
      && dSet.indexOf('data-dash-card="target"') < dSet.indexOf('data-carbon-target="set"')
      // REVERSED 25 Nov 2026 (the Dashboard rethink, B; Q10), Q8): the carbon target follows the three key charts and Gate arrivals, before Cost over time
      && dSet.indexOf('data-carbon-target="set"') > dSet.indexOf("Material demand (") && dSet.indexOf('data-carbon-target="set"') > dSet.indexOf("Vehicles needed (")
      // (Gate arrivals draws nothing here while its read is out: its place before the target is pinned in parse_frontend)
      && (dSet.indexOf("data-gate-arrivals=") < 0 || dSet.indexOf('data-carbon-target="set"') > dSet.indexOf("data-gate-arrivals="))
      && dSet.indexOf('data-carbon-target="set"') < dSet.indexOf("Cost over time") && !/undefined|NaN/.test(dSet));
    const dNone = dash(NONE, { onOpen(){} }), dNoNav = dash(NONE);
    ok("⭐ ...no target: says so and who sets it, with a button to the Carbon planner (only when the page can switch)",
      dNone.includes('data-carbon-target="none"') && dNone.includes("No carbon target set yet. A planner sets it in the Carbon planner.")
      && dNone.includes(">Open the Carbon planner</button>") && dNoNav.includes("No carbon target set yet.") && !dNoNav.includes("Open the Carbon planner"));
    const dCap = dash(CAP), dUnder = dash(UNDER), dBad = dash(BAD);
    // NARROWED 11 Oct 2026 (a cap reads "a fixed cap of" on every page, so the % / cap toggle shows everywhere; a gap carries its unit)
    ok("...a cap: a fixed cap of 41.4 tCO2e (74.0% below the approved plan when it was set); a gap below the target reads 12.3 tCO2e under",
      // NARROWED 25 Nov 2026 (the Dashboard rethink, B; Q10)): the target figure says "a fixed cap" (its sentence is in the "i"); the verdicts are statuses
      /41\.4 t<\/div><div class="ct-fig-s">a fixed cap</.test(ctFigOf(dCap, "target")) && />On target</.test(ctFigOf(dCap, "decisions"))
      && /data-row-status="ok"><i aria-hidden="true"><\/i>12\.3 t under</.test(ctFigOf(dUnder, "decisions")));
    // NARROWED 11 Oct 2026 (the server's new sentence; the gap carries its unit)
    ok("...decisions that no longer apply: the server's sentence in place of the second line, the as-forecast line kept",
      dBad.includes(">The agreed decisions no longer fit the plan (route &#x27;R4&#x27; does not exist), so the plan with them cannot be worked out. A planner needs to set the target again on the Carbon planner.<")
      // NARROWED 25 Nov 2026 (the Dashboard rethink, B; Q10)): the figure is "—" with the ring and "No longer fit the plan"; the sentence under the figures
      && /—<\/div><div class="ct-fig-st"><span class="row-st rs-none" data-row-status="none"><i aria-hidden="true"><\/i>No longer fit the plan</.test(ctFigOf(dBad, "decisions"))
      && /117\.7 t over</.test(ctFigOf(dBad, "forecast")) && !/undefined|NaN/.test(dBad));
    const dTp = dash(TEAMP), dTc = dash(TEAMC);
    // REVERSED 11 Oct 2026 (the review): it asserted "with the scheme's cut applied to them" for a team code in % mode. A team
    // code's figures are now never compared with the scheme's target, % or cap, and the strip no longer says they are "on the
    // whole approved plan" (they are the team's lines)
    // REVERSED 13 Oct 2026 (each team its share): it asserted "for the whole scheme, not split by team" and no verdict
    ok("⭐ ...a team code: its own share of the target, % or cap, with its own verdicts; no decisions listed; no team id",
      [dTp, dTc].every(o => o.includes("These figures are for your team&#x27;s lines only, against their share of the scheme&#x27;s target: the target split by each team&#x27;s plan with the agreed decisions. The shares add up to the target.")
        // NARROWED 25 Nov 2026 (the Dashboard rethink, B; Q10)): the team's figures and verdicts as figures; its share under the target figure; the
        // target sentence ("Target for your team's lines …") and the all-in sentence are in the "i" (ui_fix_dash_order reads them)
        && /117\.7 t over</.test(ctFigOf(o, "forecast")) && />On target</.test(ctFigOf(o, "decisions"))
        && !o.includes("agreed decisions</summary>") && !o.includes("whole approved plan")
        && /Target, your team&#x27;s share<\/div><div class="ct-fig-v kpi-num">32\.7 t<\/div><div class="ct-fig-s">79\.1 % of the scheme&#x27;s target</.test(ctFigOf(o, "target")))
      && !dTp.includes("scheme&#x27;s cut")
      && !/IPT\d/.test(seg(dTp, "data-carbon-target", "Material demand") + seg(dTc, "data-carbon-target", "Material demand"))
      && !/undefined|NaN/.test(dTp + dTc));
    // ---- 11 Oct 2026: Gate arrivals on the Dashboard, from fixtures/gate_arrivals.json (test_gate_arrivals.py writes it:
    // the planner's month 9 of the §2.6 seed — three gates, one red, one with no check-in typed, one holding). The page shows
    // what the server sends and adds nothing; a team code's response (per_team already stripped) is the same fixture masked here.
    // The panel's own markup is sliced (gaSeg): the carbon target on the same page carries 161.4 too.
    const gaPath = path.join(__dirname, "fixtures", "gate_arrivals.json");
    ok("the gate-arrivals fixture exists (written by test_gate_arrivals.py)", fs.existsSync(gaPath));
    if (fs.existsSync(gaPath)) {
      const GA = JSON.parse(fs.readFileSync(gaPath, "utf8"));
      const gaSeg = (out) => seg(out, 'data-gate-arrivals="', "</section>");
      const gOut = render("the Dashboard renders POPULATED with gate arrivals (initialGates)", h(Dashboard, { meta: ctMeta, initialData: cl, initialTarget: CT, initialGates: GA, onOpen(){} }));
      const gP = gaSeg(gOut);
      const gT = gP.slice(Math.max(0, gP.indexOf('data-ga-table="1"'))), gD = gP.slice(Math.max(0, gP.indexOf('data-ga-dials="1"')), Math.max(0, gP.indexOf('data-ga-table="1"')));   // 24 Nov 2026 (Dashboard rethink A2, gate dials)
      const red = GA.gates.filter(g => g.flag === "red"), untyped = GA.gates.filter(g => g.gate_minutes == null);
      ok("⭐ GATE ARRIVALS: three gates, one red, one untyped, one holding, each a row with its data attribute",
        GA.gates.length === 3 && red.length === 1 && untyped.length === 1 && GA.gates.every(g => gP.includes(`data-ga-gate="${g.gate_id}"`) && gP.includes(`data-ga-flag="${g.flag || "none"}"`))
        && gOut.includes('data-gate-arrivals="set"') && gP.includes('>Gate arrivals<button type="button" class="ibtn" aria-label="About: Gate arrivals"'));   // 13 Oct 2026 (W3, narrowed): + its info box
      // NARROWED 14 Oct 2026 (bundle G, W17): the red word is now "Over gate capacity" ("Queue likely" is the amber 85 % step,
      // which this fixture month does not reach — no chip says it)
      ok("🔴 the red gate reads 'Over gate capacity' once, the untyped 'No check-in time typed' once, the third 'Spacing holds' once — each as the chip's word",
        // 13 Oct 2026 (W6, narrowed): the chip is RowStatus; red is its "bad" tone, once
        // NARROWED 24 Nov 2026 (Dashboard rethink A2, gate dials): counted in the table (gT, the fold) as before; the dials above it carry their own words, checked next
        (gT.match(/>Over gate capacity</g) || []).length === 1 && !/>Queue likely</.test(gT) && (gT.match(/>No check-in time typed</g) || []).length === 1 && (gT.match(/>Spacing holds</g) || []).length === 1
        && !/amber|Amber/.test(gP) && gP.includes('data-ga-flag="red"') && (gT.match(/data-row-status="bad"/g) || []).length === 1
        && (gT.match(/data-row-status="none"/g) || []).length === 2 && !gT.includes('data-row-status="ok"'));
      // 24 Nov 2026 (Dashboard rethink A2, gate dials): one dial a gate with arrivals, fullest first; a word ONLY on a gate that is not fine (version c); the verdict line
      // carries the one status shape of the head
      const gDial = (id) => { const i = gD.indexOf(`data-ga-li="${id}"`); return i < 0 ? "" : gD.slice(i, gD.indexOf("</li>", i)); };
      const dIds = [...gD.matchAll(/data-ga-li="([^"]+)"/g)].map(m => m[1]);
      const redG = GA.gates.find(g => g.flag === "red"), unG = GA.gates.find(g => g.gate_minutes == null), fineG = GA.gates.find(g => g.flag == null && g.gate_minutes != null);
      ok("⭐ GATE DIALS: a dial a gate, fullest first; red 'Over capacity' in the bad tone, the untyped gate 'No check-in time typed' with '—' and no marks, the fine gate no word",
        dIds.length === GA.gates.filter(g => g.arrivals_per_day > 0).length && dIds[0] === redG.gate_id
        && gDial(redG.gate_id).includes('data-ga-tone="bad"') && gDial(redG.gate_id).includes(">Over capacity<") && gDial(redG.gate_id).includes(`>${redG.capacity_pct} %<`)
        && gDial(unG.gate_id).includes('data-ga-tone="none"') && gDial(unG.gate_id).includes(">No check-in time typed<") && gDial(unG.gate_id).includes(">—<")
        && !gDial(unG.gate_id).includes("ga-d-arc") && !gDial(unG.gate_id).includes("ga-d-cap")
        && gDial(fineG.gate_id).includes('data-ga-tone="ok"') && !gDial(fineG.gate_id).includes("data-row-status") && gDial(fineG.gate_id).includes("ga-d-near") && gDial(fineG.gate_id).includes("ga-d-cap")
        && gD.includes('data-ga-verdict="bad"') && gD.includes(">1 gate over capacity<") && gD.includes(">capacity<") && gD.includes(">85 %: queue likely<")
        && gD.indexOf("data-ga-dials") < gP.indexOf('data-rd-table="gates"') && !/undefined|NaN/.test(gD), dIds.join(","));
      ok("⭐ every figure is the server's, formatted to 1 dp, with the gap in the contract's words; the check-in is a word, never a bare 0",
        // 13 Oct 2026 (W6, narrowed): the gap cell is "2.6 min", the sentence and the laden / coming-to-load split are details lines
        GA.gates.every(g => gP.includes(`>${g.arrivals_per_day.toFixed(1)}<`) && (g.gap_minutes == null || (gP.includes(`One every ${g.gap_minutes.toFixed(1)} min if arrivals are spread evenly.`) && gP.includes(`>${g.gap_minutes.toFixed(1)} min<`))))
        && gP.includes(">not typed<") && gP.includes(">2 min a lorry<") && gP.includes(">3 min a lorry<") && !gP.includes(">0 min a lorry<")
        && gP.includes("<dt>Laden a day</dt><dd>0.0</dd></div><div class=\"rd-i\"><dt>Coming to load a day</dt><dd>252.3</dd>")
        && gP.includes("<dt>Laden a day</dt><dd>227.3</dd></div><div class=\"rd-i\"><dt>Coming to load a day</dt><dd>4.5</dd>") && !/undefined|NaN/.test(gP));
      ok("the origin gate carries the share note and the pending gates their pending line; the compound carries neither",
        gP.includes("West pit serves other customers too; Wayscope sees only this scheme&#x27;s share of this gate&#x27;s traffic.")
        && (gP.match(/serves other customers too/g) || []).length === 1
        && (gP.match(/>1 pending line would add 5\.0 a day here once approved\.</g) || []).length === 2
        // 13 Oct 2026 (W6, narrowed): the two note rows became details lines (three notes on two gates, as before)
        && (gP.match(/<dt>Waiting for approval<\/dt>/g) || []).length === 2 && (gP.match(/<dt>Not all of this gate&#x27;s traffic<\/dt>/g) || []).length === 1);
      ok("⭐ team NAMES, every team at the gate, the planner's per-team split (Team 1 161.4 / Team 2 90.9)",
        // 13 Oct 2026 (W6, narrowed): the teams are chips and a details line; each team's figure its own details line
        gP.includes(">Team 1, Team 2<") && gP.includes('<span class="rd-chip">Team 1</span>') && gP.includes("<dt>Team 1, a day</dt><dd>161.4</dd>")
        && gP.includes("<dt>Team 2, a day</dt><dd>90.9</dd>") && gP.includes("<dt>Team 1, a day</dt><dd>140.9</dd>")
        // the gate id is the row's data attribute for these harnesses and nothing else: stripped, no id, location id, route id or scope is left on the page
        // 13 Oct 2026 (W6, narrowed): RowDetails keys its details row by the gate id too (id / aria-controls / data-rd*,
        // attributes nobody reads on screen); those are stripped with the data attribute
        && !/IPT ?[1-6]/.test(gP) && !/G00[1-9]|\bL[1-9]\b|\bR[1-9]\b|scheme</.test(gP.replace(/data-ga-gate="G00\d"|data-ga-li="G00\d"|(?:id|aria-controls|data-rd|data-rd-details)="(?:rd-)?ga-G00\d"/g, "")));   // NARROWED 24 Nov 2026 (Dashboard rethink A2, gate dials): + the dial's data-ga-li
      ok("the month's words under the header, and the two notes under the table, in the server's words",
        // NARROWED 11 Oct 2026 (review): "every teams" was ungrammatical — "all teams together"
        // NARROWED 17 Oct 2026: the gates rest on their hours, the default gate hours where none are typed (07:00–17:00 set on
        // Config by test_gate_arrivals, which writes this fixture), never the lorry shift
        // REVERSED 24 Nov 2026 (Dashboard rethink A2, gate dials): the sentence under the header left the screen (its sense is in the "i", with the month and the
        // default hours as the "i"'s value, shown when it opens); the fold's name says what the table holds
        !gP.includes("lorries a day at each gate, all teams together") && !gP.includes("Sep 2026: lorries a day")
        && gP.includes("Gate by gate: the gap, the check-in time, each team&#x27;s lorries</summary>")
        && !gP.includes("h shift") && !gP.includes("every teams")
        && GA.notes.every(n => gP.includes(n.replace(/'/g, "&#x27;"))) && gP.indexOf("</table>") < gP.indexOf("Averages only, if arrivals are spread evenly"));
      const GAT = { ...GA, scope: "team", gates: GA.gates.map(g => ({ ...g, per_team: g.per_team.filter(t => t.team === "Team 2") })) };
      const tOut = render("the Dashboard renders a team code's gate arrivals (per_team already stripped by the server)", h(Dashboard, { meta: ctMeta, initialData: cl, initialTarget: CT, initialGates: GAT, onOpen(){} }));
      const tP = gaSeg(tOut);
      ok("🔴 a team code's page shows the totals and both names but never the other team's figure",
        // 13 Oct 2026 (W6, narrowed): the same, in the details lines
        tP.includes(">252.3<") && tP.includes(">231.8<") && tP.includes(">Team 1, Team 2<") && !tP.includes("161.4") && !tP.includes("140.9")
        && (tP.match(/<dt>Team 2, a day<\/dt><dd>90\.9</g) || []).length === 2 && !tP.includes("<dt>Team 1, a day") && !/undefined|NaN/.test(tP));
      const eOut = render("the Dashboard renders an EMPTY month of gate arrivals", h(Dashboard, { meta: ctMeta, initialData: cl, initialTarget: CT, initialGates: { ...GA, month: 11, label: "Nov 2026", gates: [], notes: ["No approved lines in Nov 2026.", GA.notes[GA.notes.length - 1]] }, onOpen(){} }));
      const eP = gaSeg(eOut);
      ok("the empty state names the month and keeps the averages note; no table",
        eOut.includes('data-gate-arrivals="none"') && eP.includes("No approved lines in Nov 2026") && eP.includes('data-empty="none"')
        // NARROWED 11 Oct 2026 (review): the body had the pending rule backwards
        && /* REVERSED 10 Nov 2026 (UI critique 17) */ eP.includes("Pick another month, or approve a line.") && eP.includes("No hourly peak is typed") && !eP.includes("<table"));
      // a gate listed for its PENDING lines only (nothing approved there this month): the chip says so and claims no spacing
      const pOnly = { ...GA.gates[1], laden_per_day: 0.0, empty_per_day: 0.0, arrivals_per_day: 0.0, gap_minutes: null, flag: null,
                      reason: "No approved arrivals this month.", pending_lines: 1, pending_per_day: 5.0, per_team: [], teams: [] };
      const pOut = render("the Dashboard renders a pending-only gate", h(Dashboard, { meta: ctMeta, initialData: cl, initialTarget: CT, initialGates: { ...GA, gates: [pOnly] }, onOpen(){} }));
      const pP = gaSeg(pOut);
      ok("🔴 a pending-only gate reads 'No approved arrivals' as the chip's word and 'no approved arrivals' as its gap; never 'Spacing holds' or 'one every —'",
        // 13 Oct 2026 (W6, narrowed): the gap cell reads "none", the details "No approved arrivals."
        (pP.match(/>No approved arrivals</g) || []).length === 1 && pP.includes(">none<") && pP.includes(">No approved arrivals.<") && !pP.includes("Spacing holds") && !/one every/i.test(pP)
        // NARROWED 16 Oct 2026 (S3): the Busiest hour cell reads "—" when the server sends no busiest hour (this fixture
        // predates it); no other dash on the row
        && (pP.match(/data-ga-busy="0">—</g) || []).length === 1 && !pP.replace(/data-ga-busy="0">—</g, "").includes("—") && pP.includes('data-ga-flag="none"') && pP.includes(">1 pending line would add 5.0 a day here once approved.<") && !/undefined|NaN/.test(pP));
      // 16 Oct 2026 (S3): the busiest hour, as GET /api/gates/arrivals sends it (sim.py's average working day). Injected into
      // the fixture here: test_gate_arrivals.py writes the module's reply, and the busiest hour is added by the endpoint.
      // NARROWED 17 Oct 2026 (the review): the injected note in the server's current words (the stood-in words are gone)
      const GAB = { ...GA, busiest_loads: 312, busiest_detail: "Whole loads, spread evenly over open hours (08:00–17:00 where none are typed).", busiest_note: "Busiest hour: the lorries arriving in the busiest clock hour of an average working day, 312 whole loads spread evenly over each gate's open hours (08:00–17:00 where none are typed). No pour.",
        gates: GA.gates.map((g, i) => ({ ...g, busiest_hour: i === 0 ? { lorries: 26, hour: "07:00", hours: ["07:00", "09:00", "12:00"], per_hour: 30.0 }
                                                       : i === 1 ? { lorries: 1, hour: "16:00", hours: ["16:00"], per_hour: null } : null })) };
      const bP = gaSeg(render("the Dashboard renders gate arrivals with the busiest hour", h(Dashboard, { meta: ctMeta, initialData: cl, initialTarget: CT, initialGates: GAB, onOpen(){} })));
      ok("⭐ S3: the Busiest hour cell and details line show the server's figures; a gate with none reads —; the note is printed",
        bP.includes('data-ga-busy="26">26 at 07:00<') && bP.includes('data-ga-busy="1">1 at 16:00<') && bP.includes('data-ga-busy="0">—<')
        && bP.includes("26 lorries arriving in the busiest clock hour (07:00 and 2 more hours) of an average working day. The gate can check in 30.0 an hour.")
        && bP.includes("1 lorry arriving in the busiest clock hour (16:00) of an average working day. No check-in time typed, so nothing is compared.")
        && (bP.match(/<dt>Busiest hour<\/dt>/g) || []).length === 2 && bP.includes('data-ga-busy-note="1">Busiest hour · 312 loads a day') && !bP.includes("the lorries arriving in the busiest clock hour of an average working day, 312") // NARROWED 10 Nov 2026 (U5): a few words, the specifics in the box
        && bP.includes(">Busiest hour</th>") && !/undefined|NaN|IPT ?\d/.test(bP));
      // 17 Oct 2026 (the review): a gate WITH shut times, and one left no open time — drawn, not only read in the source
      const GAS = { ...GA, gates: GA.gates.map((g, i) => i === 0 ? { ...g, shut_windows: [{ from: "12:00", to: "12:30" }], shut_minutes: 30, shut_words: "12:00–12:30" }
                                                 : i === 1 ? { ...g, no_open_time: true, capacity_per_day: 0, capacity_pct: null, flag: "red", status_word: "Over gate capacity",
                                                              reason: "No open time: the no-delivery bands and this gate's shut times cover all its hours, so every arrival is more than it can check in." } : g) };
      const sgP = gaSeg(render("the Dashboard renders gate arrivals with shut times and a gate with no open time", h(Dashboard, { meta: ctMeta, initialData: cl, initialTarget: CT, initialGates: GAS, onOpen(){} })));
      ok("⭐ the review: a gate's shut times are drawn in its details ('12:00–12:30 (30 min off the open hours)'); the gate with no open "
         + "time reads its reason in words; no undefined / NaN / team id",
        sgP.includes("<dt>Shut</dt>") && sgP.includes("12:00–12:30 (30 min off the open hours)")
        && sgP.includes("No open time: the no-delivery bands and this gate&#x27;s shut times cover all its hours")
        && !/undefined|NaN|IPT ?\d/.test(sgP), sgP.slice(0, 200));
      const selP = seg(gP, '<select class="ga-sel"', "</select>");
      ok("the month select shows the fixture's month in the Dashboard's words (Sep 26), 24 months of the horizon",
        /<option value="9" selected="">Sep 2026<\/option>/.test(selP) && (selP.match(/<option/g) || []).length === ctMeta.months.count && (selP.match(/selected/g) || []).length === 1
        && /<select class="ga-sel"[^>]*aria-label="Month"/.test(eP) && /<option value="11" selected="">Nov 2026<\/option>/.test(eP));
      ok("🔴 none of the banned words in the rendered panel",
        !/\b(real-time|live tracking|telematics|optimi[sz]\w*|predict\w*|trucks?|secure|booking|peak hour)\b/i.test(gP + tP + eP) && !/\bAI\b/.test(gP + tP + eP));
      // REVERSED 11 Oct 2026 (review): the page once rendered an `unbaked_note` the server never sends. A field the
      // contract does not carry is ignored: no extra note row, nothing of it on the page.
      const uOut = render("the Dashboard renders a gate carrying a field outside the contract", h(Dashboard, { meta: ctMeta, initialData: cl, initialTarget: CT,
        initialGates: { ...GA, gates: GA.gates.map((g, i) => i === 1 ? { ...g, unbaked_note: "One route here is not baked yet." } : g) }, onOpen(){} }));
      ok("a field outside the contract is ignored: the same two note rows, nothing of it on the page",
        // 13 Oct 2026 (W6, narrowed): the note rows are details lines
        (gaSeg(uOut).match(/<dt>Waiting for approval<\/dt>/g) || []).length === 2 && !gaSeg(uOut).includes("not baked yet") && !gP.includes("unbaked"));
      ok("🔴 without initialGates the panel renders only its loading frame (title, Month box, loading line: no table, no dials); the footnote still names the read",
        // 13 Oct 2026 (W3, narrowed): the footnote no longer names the read (the technical guide does; parse_frontend pins it)
        // NARROWED 2 Dec 2026 (L4 card T19 · 1): while the first read is out the panel draws its title row and a loading line at once
        !dSet.includes('data-gate-arrivals="set"') && !dSet.includes('data-gate-arrivals="none"') && dSet.includes('data-gate-arrivals="loading"')
        // (its title keeps its "i", as the card draws it: "About: Gate arrivals" is in the loading frame now)
        && dSet.includes("gate arrivals…") && dSet.includes("About: Gate arrivals") && !dNone.includes('data-gate-arrivals="set"') && !dNone.includes("ga-table") && !dSet.includes("ga-dials")
        && !dSet.includes("<code>/api/gates/arrivals</code>") && dSet.includes("technical guide</a>"));
    }
    // ---- 14 Oct 2026 (bundle G, W7): CLP monitoring, from fixtures/clp_monitoring.json (test_clp.py writes it: Oct 2026, every
    // chart set). The section is folded and read on first open; with the fixture handed in (initialClp) it renders open.
    const clpPath = path.join(__dirname, "fixtures", "clp_monitoring.json");
    ok("the CLP fixture exists (test_clp.py writes it from a clean run)", fs.existsSync(clpPath));
    if (fs.existsSync(clpPath)) {
      const CLPF = JSON.parse(fs.readFileSync(clpPath, "utf8"));
      const escH = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");
      const cOut = render("the Dashboard renders with the CLP section open (initialClp)", h(Dashboard, { meta: ctMeta, initialData: cl, initialTarget: CT, initialClp: CLPF, onOpen(){} }));
      const cP = seg(cOut, '<details class="dash-more" data-clp="1"', '<summary>Stockpile capacity');
      ok("⭐ CLP: the section is a folded <details> after More charts, open when its figures are handed in, with its summary",
        cP.startsWith('<details class="dash-more" data-clp="1" data-guide="dash-clp" open=""') && cP.includes("<summary>CLP monitoring: tonnes, caps, vehicles, councils, carbon and trips avoided</summary>")   /* REVERSED 11 Nov 2026 (D-F2, John's yes): the title names tonnes */
        && cOut.indexOf('data-clp="1"') > cOut.indexOf("<summary>More charts") && cOut.indexOf('data-clp="1"') < cOut.indexOf("<summary>Stockpile capacity"));
      ok("⭐ CLP: seven cards in the server's order, each in state set, each headline the server's words",
        CLPF.order.every(k => cP.includes(`data-clp-chart="${k}" data-clp-state="set"`))
        && CLPF.order.every((k, i) => i === 0 || cP.indexOf(`data-clp-chart="${CLPF.order[i - 1]}"`) < cP.indexOf(`data-clp-chart="${k}"`))
        && CLPF.order.every(k => cP.includes(`data-clp-head="${k}">${escH(CLPF.charts[k].headline)}<`)),
        CLPF.order.filter(k => !cP.includes(`data-clp-chart="${k}" data-clp-state="set"`)).join(", "));
      ok("CLP: each card names its title, its source, an info box and how it is worked out; the scope, the limit and the peak bands are said once",
        // RE-PINNED 29 Oct 2026 (task 3c): eight cards — the holding areas' table after the site caps
        // NARROWED 11 Nov 2026 (card 4, John's yes): nine — the planned and recorded tonnes first
        ["Planned and recorded tonnes", "Routes against their planning cap", "Sites against their CLP cap", "Holding areas", "Lorry visits by vehicle type", "Lorry visits by Euro class",   // NARROWED 10 Nov 2026 (F6): the figure counts lorry visits
        
         "Movements and lorry distance by council", "Carbon per delivery and per tonne", "Lorry trips avoided"].every(t => cP.includes(`aria-label="About: ${t}"`))
        && (cP.match(/<summary>How it is worked out<\/summary>/g) || []).length === 9 && (cP.match(/class="clp-src">Source: Wayscope/g) || []).length === 9
        && cP.includes(escH(CLPF.scope_line)) && cP.includes(escH(CLPF.limit)) && cP.includes('data-clp-peak="1">' + escH(CLPF.peak_words) + "<")
        && cP.includes('aria-label="About: CLP monitoring"'));
      // 11 Nov 2026 (card 4, John's yes "First"): the planned and recorded tonnes card leads, its line follows the limit
      ok("⭐ CLP card 4: the planned and recorded tonnes card is the FIRST card, with its own info box and the server's headline",
        CLPF.order[0] === "recorded_tonnes" && CLPF.charts.recorded_tonnes.state === "set"
        && cP.indexOf('data-clp-chart="recorded_tonnes"') > 0 && cP.indexOf('data-clp-chart="recorded_tonnes"') === cP.indexOf("data-clp-chart=")
        && cP.includes('aria-label="About: Planned and recorded tonnes"')
        && cP.includes(`data-clp-head="recorded_tonnes">${escH(CLPF.charts.recorded_tonnes.headline)}<`));
      ok("⭐ CLP card 4: the recorded line is said once, right after the limit (which is unchanged)",
        !!CLPF.recorded_line && CLPF.limit === "Planned figures, not observed: Wayscope holds no gate log or arrival times."
        && cP.split(escH(CLPF.recorded_line)).length === 2
        && cP.indexOf(escH(CLPF.recorded_line)) > cP.indexOf(escH(CLPF.limit))
        && cP.indexOf(escH(CLPF.recorded_line)) < cP.indexOf('data-clp-chart="recorded_tonnes"'));
      {
        const N = JSON.parse(JSON.stringify(CLPF)); N.recorded_line = null;
        // NARROWED 30 Nov 2026 (G1 card A20): the CLP words name the tab as Look-ahead → Last week (was "Account", a retired tab)
        N.charts.recorded_tonnes = { ...N.charts.recorded_tonnes, state: "empty", missing: "No tonnes typed on Look-ahead → Last week up to Oct 2026." };
        // NARROWED 30 Nov 2026 (G1 card A20): the CLP words name the tab as Look-ahead → Last week (was "Account", a retired tab)
        const nP = seg(render("the Dashboard renders CLP monitoring with nothing typed on Look-ahead → Last week", h(Dashboard, { meta: ctMeta, initialData: cl, initialTarget: CT, initialClp: N, onOpen(){} })),
                       '<details class="dash-more" data-clp="1"', '<summary>Stockpile capacity');
        const nCard = seg(nP, 'data-clp-chart="recorded_tonnes"', 'data-clp-chart="route_caps"');
        // NARROWED 30 Nov 2026 (G1 card A20): the CLP words name the tab as Look-ahead → Last week (was "Account", a retired tab)
        ok("CLP card 4: with nothing typed on Look-ahead → Last week, no recorded line and the card is an empty state with the sentence, no figure",
          // NARROWED 30 Nov 2026 (G1 card A20): the CLP words name the tab as Look-ahead → Last week (was "Account", a retired tab)
          !nP.includes("Recorded tonnes as typed on Look-ahead → Last week") && nCard.includes('data-clp-state="empty"')
          // NARROWED 30 Nov 2026 (G1 card A20): the CLP words name the tab as Look-ahead → Last week (was "Account", a retired tab)
          && nCard.includes(">No tonnes typed on Look-ahead → Last week up to Oct 2026.<") && !nCard.includes("<canvas") && !/>0</.test(nCard));
      }
      ok("CLP: the routes and sites with no cap are one line each, never a bar; the councils' double-count sentence and licence lines print",
        // NARROWED 14 Oct 2026 (seen in the browser at 1366 px: 17 uncapped routes were a wall of text): folded behind one line
        cP.includes('data-clp-uncapped="route"><summary>2 routes with no cap typed, not compared</summary><p>') && cP.includes('data-clp-uncapped="site">')
        && cP.includes(escH(CLPF.charts.councils.double_count)) && CLPF.charts.councils.attribution.every(a => cP.includes(escH(a))));
      ok("CLP: the carbon card draws per tonne and per load, says why per load has no target line, and names the decision on the trips card",
        cP.includes('<div class="clp-sub">Per tonne</div>') && cP.includes('<div class="clp-sub">Per load</div>') && cP.includes(escH(CLPF.charts.carbon_rate.per_load_note))
        && cP.includes(escH("The agreed decisions: " + CLPF.charts.trips_avoided.decisions.join("; ") + ".")));
      ok("🔴 CLP: no undefined / NaN, no team id, none of the banned words in the rendered section",
        !/undefined|NaN|\bIPT ?[1-6]\b/.test(cP) && !/\b(bake[ds]?|line-month|cached|geometry|server|endpoint|token|real-time|telematics|optimi[sz]\w*|predict\w*|trucks?)\b/i.test(cP.replace(/<[^>]+>/g, " ")));
      const E = JSON.parse(JSON.stringify(CLPF));
      E.charts.euro_class = { ...E.charts.euro_class, state: "empty", missing: "No Euro class typed for the vehicles the plan uses (Config → Vehicles → Euro class)." };
      const eC = seg(render("the Dashboard renders a CLP chart with no data", h(Dashboard, { meta: ctMeta, initialData: cl, initialTarget: CT, initialClp: E, onOpen(){} })),
                     '<details class="dash-more" data-clp="1"', '<summary>Stockpile capacity');
      const eCard = seg(eC, 'data-clp-chart="euro_class"', 'data-clp-chart="councils"');
      ok("⭐ CLP: an empty chart is an empty state naming the field to fill in — no headline, no canvas, no figure",
        eCard.includes('data-clp-state="empty"') && eCard.includes('data-empty="none"') && eCard.includes(">Not enough to draw this yet<")
        && eCard.includes(">No Euro class typed for the vehicles the plan uses (Config → Vehicles → Euro class).<")
        && !eCard.includes("data-clp-head") && !eCard.includes("<canvas") && !/\b0 %|>0</.test(eCard));
      const zOut = render("the Dashboard renders the CLP section folded (no figures yet)", h(Dashboard, { meta: ctMeta, initialData: cl, initialTarget: CT, onOpen(){} }));
      const zP = seg(zOut, '<details class="dash-more" data-clp="1"', '<summary>Stockpile capacity');
      ok("CLP: with nothing handed in, the section is folded (no open attribute) and holds no chart",
        zP.startsWith('<details class="dash-more" data-clp="1" data-guide="dash-clp">') && !zP.includes("data-clp-chart") && zP.includes("Loading the CLP figures"));
    }
    // ---- 16 Oct 2026 (S7): the Simulation, from fixtures/sim_day.json (test_sim.py writes it: the live demo's Sep 2026 with the
    // example pour). Folded and read on first open; with the day handed in (initialSim) it renders open. The routes' lines are
    // not in the fixture: two points a leg stand in, so the drawing's count can run (no map is drawn here).
    const simPath = path.join(__dirname, "fixtures", "sim_day.json");
    ok("the simulation fixture exists (test_sim.py writes it from a clean run)", fs.existsSync(simPath));
    if (fs.existsSync(simPath)) {
      const SIMF = JSON.parse(fs.readFileSync(simPath, "utf8"));
      const SIMD = { ...SIMF, legs: Object.fromEntries(Object.entries(SIMF.legs).map(([k, v]) => [k, { ...v, coords: [[-1, 52], [-0.9, 52.1]], cum: [0, 1000], len_m: 1000,
        parts: [[0, 1000, 1000 / (v.minutes || 30), null, 0, v.minutes || 30]] }])) };
      const hm = (m) => { const r = Math.round(m); return String(Math.floor(r / 60)).padStart(2, "0") + ":" + String(r % 60).padStart(2, "0"); };
      // RE-PINNED 29 Oct 2026 (the Simulation's own page, mockup notes/sim-page-mockup-1029): SimulationPage renders the day handed in
      // (`initial`); the Dashboard keeps one line with a button to it
      const sOut = render("the Simulation page renders with its day handed in (initial)", h(SimulationPage, { meta: ctMeta, months: ctMeta.months, initial: SIMD }));
      const sP = sOut;
      const sTxt = sP.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
      const dOut = render("the Dashboard renders its one Simulation line", h(Dashboard, { meta: ctMeta, initialData: cl, initialTarget: CT, onOpen(){} }));
      ok("⭐ SIM: its own page (data-page=simulation) with the header, the subtitle, ONE tag and the i box; the Dashboard holds one line with a button and no section",
        sP.startsWith('<div class="max-w-7xl mx-auto p-6 pb-2" data-page="simulation" data-sim="1">')
        && sP.includes(">Simulation</h2>") && sP.includes("An average working day, lorry by lorry, at every gate and on site.<") && !sP.includes("on site. Staff only.")   /* NARROWED 3 Dec 2026 (L4 G8 card 62a) */
        && sP.includes(">Plan</div>")
        && sP.includes('data-sim-tag="1">Planning view · not a record<')   /* NARROWED 1 Dec 2026 (L4 T33, G5 card 33d) */ && !sP.includes("sim-chip") && sP.includes('aria-label="About: Simulation"')
        && dOut.includes("data-sim-dash=") && dOut.includes(">Open the Simulation</button>") && !dOut.includes('data-sim="1"')
        && dOut.indexOf("data-sim-dash=") > dOut.indexOf("data-gate-arrivals") && dOut.indexOf("data-sim-dash=") < dOut.indexOf("<summary>This week and today"));
      ok("⭐ SIM: the figures line, the controls row (scale, month, Play, Restart, speed, the clock), the Now card's jump slider, the scenario band and the map's key as a row",
        sTxt.includes("Sep 2026 · an average working day · 312 loads, 22 of them mixers")   /* NARROWED 3 Dec 2026 (L4 G8 card 62a) */ && !sTxt.includes("646 arrivals") && sP.includes('data-info="sim.day"')
        && sP.includes('data-sim-controls="1"') && sP.includes('aria-label="Simulation month"') && sP.includes('data-sim-clock="1">12:38<')
        /* RE-PINNED 9 Nov 2026 (finding 9): the clock opens at the busiest point, and the headline names it */
        && sTxt.includes("12 lorries waiting at Harborough Compound at 12:38 — the busiest point of this day.")
        && sP.includes('data-sim-play="1">Play<') && sP.includes(">Restart<")
        && sP.includes('aria-label="Playback speed"') && sP.includes('aria-label="Jump to a time of day"') && sP.includes('data-sim-scenario="1"')
        && sP.includes('<ul class="sim-key" aria-label="Key" data-sim-key="1">') && !sP.includes('class="sim-legend"')
        && ["Lorry, laden", "Lorry, empty", "Concrete mixer 8 m³ (32t) (pour)", "Waiting (one lane, 25 m apart)", "Route end to its gate", "Haul road (assigned speed)"].every(t => sTxt.includes(t)),
        sTxt.slice(0, 300));
      const hbR = seg(sP, 'data-sim-gate="G007"', "</tr>");
      const g7 = SIMF.gates.find(g => g.gate_id === "G007");
      // RE-PINNED 29 Oct 2026 (card 9): ten columns, read-only; the laden / empty / pour split in the Lorries cell's title
      ok("⭐ SIM: eleven gate rows of ten read-only cells; Harborough's carries the server's figures (101, 79 · 0 · 22 in the title, 84 %, the bottleneck, 12 at 12:38, 1776, longest 56)",
        (sP.match(/<tr data-sim-gate="/g) || []).length === 11 && hbR.includes(">101<") && hbR.includes("79 laden · 0 empty · 22 pour") && hbR.includes(">84 %<")
        && hbR.includes(`bottleneck ${hm(g7.bottleneck_at)}`) && !hbR.includes("first wait") && hbR.includes("at 12:38") && hbR.includes(">1,776") /* NARROWED 2 Dec 2026 (L4 T40 finding 7): through grp */
        && hbR.includes("longest 56") && hbR.includes("Spacing holds") && !hbR.includes("<input") && (hbR.match(/<td/g) || []).length === 10, hbR.slice(0, 400));
      ok("SIM: the timeline marks the bottleneck at Harborough only (the one gate where a lorry waits), in words",
        (sP.match(/data-sim-tl-gate="/g) || []).length === 1 && seg(sP, 'data-sim-tl-gate="G007"', "</g>").includes(`bottleneck from ${hm(g7.bottleneck_at)} · up to 12 waiting`));
      // RE-PINNED 29 Oct 2026 (card 10): the checks are one line, "the day adds up (3 of 3)", the sentences behind details
      ok("⭐ SIM: the three checks are ticked on one line: the table counts 646 and the drawing plays 646; each gate's hours add up; every gate within 0.6 of the Dashboard",
        (sP.match(/class="sim-ok"/g) || []).length === 3 && !sP.includes('class="sim-bad"') && sP.includes('data-sim-checks-ok="3/3"') && sTxt.includes("Checks: the day adds up (3 of 3)")
        && sTxt.includes("the table counts 646 lorry arrivals and the map plays 646 between 05:30 and 17:30")
        && sTxt.includes(`every gate is within ${(+SIMF.checks.largest_panel_difference).toFixed(1)} of a lorry of the Dashboard's Sep 2026 average`));
      ok("SIM: the quarries and the railhead say they serve other customers; the flatbed lines say they are drawn on the tipper's route",
        /* NARROWED 9 Nov 2026 (finding 9): said once, not on each of the four quarry and railhead rows */ (sP.match(/Quarries and plants serve other customers too: only this scheme&#x27;s lorries are counted/g) || []).length === 1 && !sP.includes("Serves other customers too")
        && sP.includes("Drawn on another vehicle&#x27;s route (none worked out for their own): R003 (Artic Flatbed (44t), drawn as Artic Tipper (44t)); R006 ")
        && (sP.match(/drawn as Artic Tipper \(44t\)/g) || []).length === 4);
      ok("SIM: the haul roads table: Langton haul road 148 lorries, Stockpile North haul road 78, both ways",
        sP.includes('data-sim-haul="1"') && sTxt.includes("Langton haul road") && sTxt.includes("Stockpile North haul road")
        && seg(sP, "Langton haul road", "</tr>").includes("<b>148</b>") && seg(sP, "Stockpile North haul road", "</tr>").includes("<b>78</b>"));
      // 17 Oct 2026 (the review): a gate with shut times in the Simulation's table
      const SIMS = { ...SIMD, gates: SIMD.gates.map(g => g.gate_id === "G007" ? { ...g, shut_windows: [{ from: "12:00", to: "12:30" }], shut_words: "12:00–12:30" } : g) };
      const ssP = render("the Simulation page renders with a shut time", h(SimulationPage, { meta: ctMeta, months: ctMeta.months, initial: SIMS }));
      // RE-PINNED 29 Oct 2026 (card 9): the Open cell is the hours and the shut line (the open-minute arithmetic left the table)
      ok("⭐ the review: the Simulation's table names Harborough's shut time under its hours",
        seg(ssP, 'data-sim-gate="G007"', "</tr>").includes('data-sim-shut="G007">shut 12:00–12:30<')
        && seg(ssP, 'data-sim-gate="G007"', "</tr>").includes(`${g7.open_from}–${g7.open_to}`)
        && !/undefined|NaN/.test(seg(ssP, 'data-sim-gate="G007"', "</tr>")));
      ok("🔴 SIM: no undefined / NaN, no team id, none of the banned words or the word-rule words in the rendered section; lorries, never trucks",
        !/undefined|NaN|\bIPT ?[1-6]\b/.test(sP) && !/\b(bake[ds]?|cached|geometry|server|endpoint|token|real-time|live tracking|telematics|optimi[sz]\w*|predict\w*|trucks?|secure)\b/i.test(sTxt));
      // 17 Oct 2026 (one screen): the timeline sits under the map in the left column; the table and the haul roads fold away
      const mainCol = seg(sP, '<div class="sim-main">', '<div class="sim-side kb-scroll"');
      // RE-PINNED 29 Oct 2026 (card 2): the timeline is FULL WIDTH under the map and the Now card, the scenario a band under the timeline
      ok("⭐ SIM one screen: the map in the left column, the Now card and Gates now beside it, the timeline full width under them, the scenario band under it; the table and the haul roads folded (closed) below",
        mainCol.includes('class="sim-map"') && !mainCol.includes('data-sim-timeline="1"') && !mainCol.includes("data-sim-clock")
        && sP.indexOf('data-sim-timeline="1"') > sP.indexOf('<div class="sim-side kb-scroll"') && sP.indexOf('data-sim-timeline="1"') < sP.indexOf('data-sim-scenario="1"')
        && sP.includes("<b>When queues start</b>") && seg(sP, '<div class="sim-side kb-scroll"', 'data-sim-timeline="1"').includes('data-sim-clock="1"')
        && sP.includes('<details class="sim-fold" data-sim-fold="table"><summary>Busiest hour at each gate</summary>')
        && sP.includes('<details class="sim-fold" data-sim-fold="haul"><summary>Haul roads</summary>') && !/data-sim-fold="[a-z]+" open/.test(sP)
        && sP.indexOf('data-sim-fold="table"') > sP.indexOf('data-sim-scenario="1"'));
      // 17 Oct 2026 (found on live): the pour's gates are the server's working sites, busiest first; the access-road line
      const selPour = seg(sP, 'aria-label="Pour gate"', "</select>");
      ok("⭐ SIM fix: the pour's gate list is the four compounds, busiest first (Harborough, Langton, Melton, Tilton); no quarry, stockpile, terminal or landfill",
        (selPour.match(/<option /g) || []).length === 4 && SIMF.pour_default === "G007"
        && selPour.indexOf("Harborough Compound") < selPour.indexOf("Langton Compound") && selPour.indexOf("Langton Compound") < selPour.indexOf("Melton Compound")
        && selPour.indexOf("Melton Compound") < selPour.indexOf("Tilton Compound") && !/Quarry|Pit|Stockpile|Terminal|Landfill/.test(selPour), selPour.slice(0, 300));
      const aP = render("the Simulation page renders with gate access roads left out", h(SimulationPage, { meta: ctMeta, months: ctMeta.months, initial: { ...SIMD, access_roads_hidden: 17 } }));
      ok("SIM fix: with 17 access roads left out, one line says so; with none, no line",
        aP.includes('data-sim-access-hidden="1">Gate access roads are not listed (17): lorries still cross them at their typed speed.<') && !sP.includes("data-sim-access-hidden"));
      const nP = render("the Simulation page renders with no site to pour at", h(SimulationPage, { meta: ctMeta, months: ctMeta.months, initial: { ...SIMD, pour_gates: [], pour_default: null } }));
      ok("SIM fix: with no compound or site, the pour switch is off and greyed, and says why",
        nP.includes('data-sim-no-pour-site="1">No site to pour at: a pour goes to a location of type Compound or Site (Data → Locations).<')
        && /<label class="sim-check sim-off"><input type="checkbox" disabled=""/.test(nP));
      const pP = render("the Simulation page renders on a phone", h(PhoneSimulation, { meta: ctMeta, months: ctMeta.months }))
        + render("the Simulation page renders on a phone with its day", h(SimulationPage, { meta: ctMeta, months: ctMeta.months, initial: SIMD, phone: true }));
      // RE-PINNED 29 Oct 2026 (card 12): one card a gate, the one-line note, the small gates folded under "more gates"
      ok("⭐ SIM: on a phone, one card a gate (eleven), the one-line note, no player, no map, nothing to type; the small gates folded",
        // NARROWED 3 Dec 2026 (L4 G8 card 62b): the caveat once at the foot; the strip from the head's gate; "up to N at HH:MM" on the card
        (pP.match(/<li class="sim-pcard" data-sim-gate="/g) || []).length === 11 && pP.includes('data-sim-phone="1">A planning view, not a record.<')
        && !pP.includes("read-only here") && pP.includes('data-sim-pstrip="1"') && pP.includes(">Busiest hour<") && pP.includes(">Waiting past a check-in<")
        && !pP.includes("data-sim-player") && !pP.includes("sim-map") && !pP.includes("<input") && seg(pP, 'data-sim-gate="G007"', "</li>").includes("up to 12 at 12:38")
        && !seg(pP, 'data-sim-gate="G007"', "</li>").includes("data-sim-busy")
        // the fold shows only when a gate has fewer than 5 lorries a day (none in the fixture)
        && pP.includes('<details class="sim-pmore">') === SIMF.gates.some(g => g.arrivals < 5));
      const zS = render("the Simulation page renders before its day arrives", h(SimulationPage, { meta: ctMeta, months: ctMeta.months }));
      ok("SIM: with nothing handed in, the page says it is working out the day and holds no gate",
        zS.includes('data-sim-state="loading"') && !zS.includes("data-sim-gate") && zS.includes("Working out the day"));
    }
    // R2: a cap 2.0 tCO2e over (approved 7 361.1, with the decisions 7 002.8, cap 7 000.8) reads OVER on the Dashboard, as on the
    // Carbon page (the Dashboard used to call any gap within 0.05% of the plan "on target", whatever the mode)
    const dCap2 = dash(CAP2);
    ok("⭐ R2 ...a cap 2.0 tCO2e over reads '2.0 tCO2e over the target' on the Dashboard (it read 'on target' there and 'over' on the Carbon page)",
      // NARROWED 25 Nov 2026 (the Dashboard rethink, B; Q10)): the figure and its status
      ctFigOf(dCap2, "decisions").includes(">7,002.8 t<") && /data-row-status="warn"><i aria-hidden="true"><\/i>2\.0 t over</.test(ctFigOf(dCap2, "decisions"))
      && !/>On target</.test(ctFigOf(dCap2, "decisions")));

    const rowsCt = cl.lines.map(l => ({ route_id: l.route_id, discipline: l.discipline, section_id: l.section_id, month_index: l.month_index,
      quantity: l.quantity, unit: l.unit, status: l.status, ipt: l.ipt, material_type: l.material_type, material_description: null,
      vehicle_type: l.vehicle_type, submitted_by: "tester", reject_reason: null }));
    const pendN = new Set(cl.lines.filter(l => l.status === "Pending").map(l => `${l.route_id}|${l.discipline}|${l.section_id}`)).size;
    const fc = (ct, extra) => render("the Forecasts page renders with a carbon target state",
      h(Forecasts, { meta: ctMeta, who: "t", access: planner, onEdit(){}, onChanged(){}, initialRows: rowsCt, initialCost: cl, initialTarget: ct, ...(extra || {}) }));
    const fSet = fc(CT);
    // NARROWED 11 Oct 2026 (one way of saying the target: the Dashboard's target sentence, then both figures with the server's
    // verdicts — it printed the three figures with no verdict, so a % target read as missed the moment it was set)
    ok(`⭐ Forecasts: under the header, the target (74.0% below the approved plan = 41.4 tCO2e), as forecast 117.7 over, with the agreed decisions on target, and the ${pendN} pending line(s) would add 5.3`,
      pendN >= 1 && fSet.includes("<b>Carbon (all-in):</b> Target: 74.0% below the approved plan = 41.4 tCO2e<")
      && fSet.includes(">As forecast: 159.1 tCO2e, 117.7 tCO2e over the target · With the agreed decisions: 41.4 tCO2e, on target<")
      && fSet.includes(`>The ${pendN} pending line${pendN === 1 ? "" : "s"} would add 5.3 tCO2e.<`)
      && fSet.indexOf('data-carbon-target="set"') > fSet.indexOf(">Forecasts<") && fSet.indexOf('data-carbon-target="set"') < fSet.indexOf("<table")
      && !/undefined|NaN/.test(fSet));
    const fNone = fc(NONE), fLoading = render("the Forecasts page renders a target while the list is still loading",
      h(Forecasts, { meta: ctMeta, who: "t", access: planner, onEdit(){}, onChanged(){}, initialTarget: CT }));
    const fTp = fc(TEAMP, { access: submitter }), fTc = fc(TEAMC, { access: submitter }), fBad = fc(BAD);
    ok("...no target: one line that says so; while the list loads, no pending sentence (the count is the page's own)",
      fNone.includes(">No carbon target set yet. A planner sets it in the Carbon planner.<") && !fNone.includes("Open the Carbon planner")
      // NARROWED 11 Oct 2026 (the shared words)
      && fLoading.includes(">As forecast: 159.1 tCO2e, 117.7 tCO2e over the target") && !fLoading.includes("pending line") && !fLoading.includes("waiting for approval"));
    // NARROWED 11 Oct 2026 (the merge: the segment ran on to "<table" and so took in the page's own Team
    // filter, whose option values are team ids by design; it now stops at that filter row, and each
    // segment must hold the target's line, so the no-id check cannot pass on an empty string)
    const fSegs = [fTp, fTc, fBad].map(o => seg(o, "data-carbon-target", 'data-guide="forecast-status"'));
    const fCap2 = fc(CAP2);
    ok("⭐ R2 ...Forecasts says the same verdicts as the Dashboard: a cap 2.0 tCO2e over reads over",
      fCap2.includes(">As forecast: 7,361.1 tCO2e, 360.3 tCO2e over the target · With the agreed decisions: 7,002.8 tCO2e, 2.0 tCO2e over the target<")
      && fCap2.includes("Target: a fixed cap of 7,000.8 tCO2e (74.0% below the approved plan when it was set)<"));
    // REVERSED 11 Oct 2026 (no team share of the scheme's target): it asserted "target 43.4 (the scheme's 74.0% cut)" for a team code
    // REVERSED 13 Oct 2026 (each team its share): it asserted "for the whole scheme, not split by team" and no verdict
    ok("...a team code: its own share of the target, % or cap, with its verdicts; decisions that no longer apply say so",
      fTp.includes("<b>Carbon (all-in):</b> Target for your team&#x27;s lines: 32.7 tCO2e, 79.1% of the scheme&#x27;s target (74.0% below the approved plan)<") && !fTp.includes("scheme&#x27;s 74.0% cut")
      && fTp.includes(">As forecast: 159.1 tCO2e, 117.7 tCO2e over the target · With the agreed decisions: 41.4 tCO2e, on target<")
      && fTc.includes("Target for your team&#x27;s lines: 32.7 tCO2e, 79.1% of the scheme&#x27;s fixed cap of 41.4 tCO2e<") && !/not split by|not compared/.test(fSegs[0] + fSegs[1])
      && fBad.includes("With the agreed decisions: —<") && fBad.includes("A planner needs to set the target again on the Carbon planner.")
      && fSegs.every(x => x.includes("Carbon (all-in)") && !x.includes("<select"))
      && !/IPT\d/.test(fSegs.join("")) && !/undefined|NaN/.test(fTp + fTc + fBad));

    const pcMeta = { ...meta, months: { start_year: 2026, count: 24 }, routes: [{ route_id: "R1", origin: "Pit", dest: "Site", distance_km: 30 }],
                     materials: ["Small aggregate"], vehicles: [PC.vehicle_type], planning_vehicles: [PC.vehicle_type],
                     factors: { ...meta.factors, material_density_t_per_m3: { "Small aggregate": 1.6, _default: 1.6 }, vehicle_payload_t: { [PC.vehicle_type]: 29, _default: 29 } } };
    const mx = (pv, ct, acc) => render("the Submit matrix renders with the preview's carbon",
      h(Matrix, { meta: pcMeta, who: "t", editTarget: null, vehLang: "en", access: acc || planner, initialCost: pv, initialTarget: ct }));
    const mSet = mx(PC, CT);
    ok("⭐ Submit forecast: Carbon of these cells 26.7 tCO2e (material 22.6 · transport 4.1), the server's basis on hover, in the price strip",
      mSet.includes('data-carbon-cells="1"') && mSet.includes("Carbon of these cells: <b>26.7 tCO2e</b> (material 22.6 · transport 4.1)<")
      && mSet.includes('title="Making the material at the UK Government 2026 factor for aggregates; transport there and back on the routed distance."')
      && !mSet.includes("no route distance yet") && mSet.indexOf('data-cost-strip="1"') < mSet.indexOf('data-carbon-cells="1"')
      && mSet.includes('data-carbon-cells="1"') && !mSet.includes("Movements = loads per working day"));   // NARROWED 27 Oct 2026: the formula left the screen (user guide §4.1)
    // NARROWED 11 Oct 2026 (the review: Submit forecast showed only "approved plan now", which always read far over a % target;
    // it now says the same three things as the Dashboard and Forecasts, with the server's verdicts)
    ok("...and the scheme target beside it, as forecast AND with the agreed decisions, in the Dashboard's words; nothing undefined or NaN",
      mSet.includes(">Target: 74.0% below the approved plan = 41.4 tCO2e · As forecast: 159.1 tCO2e, 117.7 tCO2e over the target · With the agreed decisions: 41.4 tCO2e, on target<")
      && !mSet.includes("approved plan now") && !/undefined|NaN/.test(mSet));
    const mUnr = mx({ ...PC, carbon: { material_t: 22.629, transport_t: null, disposal_t: null, total_t: 22.629, unrouted: true,
      basis: "Making the material at the UK Government 2026 factor for aggregates; transport is not counted until the route has a distance." } }, CT);
    const mTip = mx({ ...PC, carbon: { material_t: null, transport_t: null, disposal_t: 19.554, total_t: 19.554, unrouted: true,
      basis: "Transport is not counted until the route has a distance; disposal by landfill at the UK Government 2026 factor for soils." } }, NONE);
    ok("...an unrouted line says transport is not counted (never estimated); a tip line shows waste disposal only; no target says so",
      mUnr.includes("Carbon of these cells: <b>22.6 tCO2e</b> (material 22.6) · no route distance yet, so transport is not counted<")
      // NARROWED 11 Oct 2026 (one "no target" sentence on all four pages)
      && mTip.includes("Carbon of these cells: <b>19.6 tCO2e</b> (waste disposal 19.6) · no route distance yet") && mTip.includes(">No carbon target set yet. A planner sets it in the Carbon planner.<"));
    const mTp = mx(PC, TEAMP, submitter), mTc = mx(PC, TEAMC, submitter);
    const pcNo = { ...PC }; delete pcNo.carbon;
    const mNo = mx(pcNo, null);
    // REVERSED 11 Oct 2026 (no team share of the scheme's target): it asserted "Target for your team's lines: 41.4 tCO2e"
    // REVERSED 13 Oct 2026 (each team its share): it asserted the scheme's target "not split by team" and no verdict
    ok("...a team code: its own share of the target, % or cap, beside its own lines' figures and verdicts; no carbon block and no target read yet: neither line",
      mTp.includes(">Target for your team&#x27;s lines: 32.7 tCO2e, 79.1% of the scheme&#x27;s target (74.0% below the approved plan) · As forecast: 159.1 tCO2e, 117.7 tCO2e over the target · With the agreed decisions: 41.4 tCO2e, on target<")
      && mTc.includes(">Target for your team&#x27;s lines: 32.7 tCO2e, 79.1% of the scheme&#x27;s fixed cap of 41.4 tCO2e · As forecast: 159.1 tCO2e")
      && !mNo.includes("data-carbon-cells") && !mNo.includes("data-carbon-target")
      && !/IPT\d/.test([mTp, mTc].map(o => seg(o, 'data-cost-strip="1"', "Clear year")).join("")) && !/undefined|NaN/.test(mTp + mTc + mNo));   // NARROWED 27 Oct 2026: the strip ends before the form's buttons now
    const mBad = mx(PC, BAD), mCap2 = mx(PC, CAP2);
    ok("...decisions that no longer apply: 'With the agreed decisions: —' on the line and the server's sentence under it; a cap 2.0 over reads over",
      mBad.includes(" · With the agreed decisions: —<") && mBad.includes('<div class="w-full ct-note">The agreed decisions no longer fit the plan (route &#x27;R4&#x27; does not exist), so the plan with them cannot be worked out. A planner needs to set the target again on the Carbon planner.</div>')
      && mCap2.includes("With the agreed decisions: 7,002.8 tCO2e, 2.0 tCO2e over the target<") && !/undefined|NaN/.test(mBad + mCap2));

    // the big screen's target figure (ctFig, called directly: the Dashboard is NOT rendered in wall mode here)
    const fg = (ct, err) => sandbox.ctFig(ct, err);
    const gS = fg(CT), gC = fg(CAP), gTp = fg(TEAMP), gTc = fg(TEAMC), gB = fg(BAD), gC2 = fg(CAP2);
    ok("⭐ the big screen's figure: the scheme's target 41.4, its sub the mode and both verdicts in the shared words",
      gS.value === "41.4" && gS.sub === "74.0% below the approved plan · as forecast: 117.7 tCO2e over the target · with the agreed decisions: on target"
      && gS.title.startsWith("Target: 74.0% below the approved plan = 41.4 tCO2e. As forecast: 159.1 tCO2e, 117.7 tCO2e over the target. With the agreed decisions: 41.4 tCO2e, on target.")
      && gC.sub.startsWith("fixed cap · as forecast: ") && gC2.sub.endsWith("with the agreed decisions: 2.0 tCO2e over the target"));
    // REVERSED 13 Oct 2026 (each team its share): it asserted '—' for a %, the scheme's cap for a cap, "not split by team"
    const gTx = fg(withS(TEAMX));
    ok("...a team code: its OWN share as the figure, % or cap, the sub naming the share and both verdicts; '—' only with no share",
      gTp.value === "32.7" && gTp.sub === "your share (79.1%) of the scheme's 74.0% below the approved plan · as forecast: 117.7 tCO2e over the target · with the agreed decisions: on target"
      && gTc.value === "32.7" && gTc.sub === "your share (79.1%) of the scheme's fixed cap · as forecast: 117.7 tCO2e over the target · with the agreed decisions: on target"
      && gTx.value === "—" && gTx.sub === "whole scheme: 74.0% below the approved plan; no share while the agreed decisions do not fit the plan"
      && gTx.title.includes("Target: 74.0% below the approved plan for the whole scheme; your team's lines have no share of it while the agreed decisions do not fit the plan"));
    ok("...decisions that no longer apply, no target, a failed read and the wait: each in words, nothing undefined or NaN",
      gB.sub.endsWith("the agreed decisions no longer fit the plan") && fg(NONE).sub === "none set yet"
      && fg(NONE).title === "No carbon target set yet. A planner sets it in the Carbon planner." && fg(null, true).sub === "did not load"
      && fg(null, false).sub === "loading" && !/undefined|NaN/.test(JSON.stringify([gS, gC, gTp, gTc, gB, gC2])));
  }

  // ---- the shared furniture -----------------------------------------------------
  ok("PageHeader renders a title, a subtitle and actions",
    (() => { const o = ReactDOMServer.renderToStaticMarkup(
      h(PageHeader, { title: "T", subtitle: "S", actions: h("button", null, "A") }));
      return o.includes("T") && o.includes("S") && o.includes("<button"); })());
  ok("EmptyState renders its title and body",
    ReactDOMServer.renderToStaticMarkup(h(EmptyState, { title: "T", body: "B" })).includes("B"));

  // ---- Look-ahead v2 (09 Sep evening): the three views, POPULATED ----------------
  // useEffect never runs here, so the page is handed in through `initialPage` — a fixture
  // written by the BACKEND test harness (test_lookahead.py's own scratch database, run
  // through lookahead.page()). The shape the page renders is therefore the shape the
  // server actually produces, not one typed by hand.
  const fixPath = path.join(__dirname, "fixtures", "lookahead_page.json");
  ok("the Look-ahead page fixture exists (written by test_lookahead.py)", fs.existsSync(fixPath));
  const fixture = fs.existsSync(fixPath) ? JSON.parse(fs.readFileSync(fixPath, "utf8")) : null;
  const laMeta = { ...meta, months: { start_year: 2026, count: 60 } };
  if (fixture) {
    // 2026-10-11 (a Sunday): written on a weekend with the clock's date, today was no printed column and
    // the "day headers name today" check below failed on correct output. test_lookahead.py now pins today
    // to a weekday of the commit week (portable.fixture_today); this says so first.
    ok(`the Look-ahead page fixture's today (${fixture.today}) is a weekday inside its commit week (pinned by test_lookahead.py on a weekend)`,
      weekdayInWeek(fixture), `week ${(fixture.commit_week || {}).from}..${(fixture.commit_week || {}).to}`);
    const commitOut = render("the Commit view renders with a populated page",
      h(LookAhead, { meta: laMeta, who: "t", initialPage: fixture, initialView: "commit" }));
    // ---- 14 Oct 2026 (bundle G, W17): the committed week at each gate, from fixtures/lookahead_gates_week.json
    // (test_gate_arrivals.py writes it: Sep 2026, East compound and West pit over, North stockpile with no check-in)
    const gwPath = path.join(__dirname, "fixtures", "lookahead_gates_week.json");
    ok("the gates-week fixture exists (test_gate_arrivals.py writes it from a clean run)", fs.existsSync(gwPath));
    if (fs.existsSync(gwPath)) {
      const GW = JSON.parse(fs.readFileSync(gwPath, "utf8"));
      const gOut = render("the Commit view renders with the gates of the week", h(LookAhead, { meta: laMeta, who: "t", initialPage: { ...fixture, gates_week: GW }, initialView: "commit" }));
      const gS = (() => { const i = gOut.indexOf('data-gates-week="1"'); return i < 0 ? "" : gOut.slice(i, gOut.indexOf("</section>", i)); })();
      ok("⭐ W17: the Commit view shows 'Gates this week' with one block a gate in the server's order (the busiest first)",
        gS.length > 0 && GW.gates.slice(0, 6).every((g, i) => i === 0 || gS.indexOf(`data-gw-gate="${GW.gates[i - 1].gate_id}"`) < gS.indexOf(`data-gw-gate="${g.gate_id}"`))
        && gS.includes('aria-label="About: Gates this week"'));
      const nRed = GW.gates.filter(g => g.flag === "red").length;
      // NARROWED 10 Nov 2026 (wave 3, 16 Oct item 33, mockup card 3): the gates are one list; a row opens its day chart, so the
      // flagged days and the capacity sentence are read from the list with every row open (initialOpen); closed by default
      const gOpen = (() => { const o = render("the gates list with every row open", h(sandbox.GatesWeek, { gw: GW, initialOpen: true }));
        const i = o.indexOf('data-gates-week="1"'); return i < 0 ? "" : o.slice(i, o.indexOf("</section>", i)); })();
      ok("W17: the headline counts the gates over capacity; every flagged day is a word with its icon and its %, never colour alone",
        gS.includes(`data-gw-head="1">${nRed} gate${nRed === 1 ? "" : "s"} over capacity on a day this week<`)
        && !gS.includes("data-gw-detail=") && !gS.includes("data-gw-day=")
        && GW.gates.every(g => g.days.filter(d => d.flag).every(d => gOpen.includes(`data-gw-day="${d.date}"`)))
        && (gOpen.match(/data-row-status="bad"/g) || []).length === nRed + GW.gates.reduce((n, g) => n + g.days.filter(d => d.flag === "red").length, 0)
        && (gS.match(/data-row-status="bad"/g) || []).length === nRed
        && gOpen.includes(`${GW.gates[0].days[0].day}: Over gate capacity (${GW.gates[0].days[0].pct} %)`));
      ok("W17: a gate with no check-in says nothing is compared; each gate says what it can check in and how",
        // NARROWED 17 Oct 2026: the hours the capacity rests on are named (the default gate hours here), never "the shift"
        gOpen.includes("No check-in time typed: nothing is compared.") && gOpen.includes("Can check in 200 a day (open 07:00–17:00 by default ÷ 3 min a lorry).")
        && gOpen.includes("Can check in 300 a day (open 07:00–17:00 by default ÷ 2 min a lorry).") && !gOpen.includes("the shift ÷"));
      ok("🔴 W17: the honest limit is printed under the gates, in few words",
        // NARROWED 17 Oct 2026: the limit names the shut times and the bands
        // NARROWED 11 Nov 2026 (CLOCS card C-X2, rule R1): "Averages only: no hourly peak." under the gates; the limit's and
        // the week split's sentences are in the la.gates "i" box's how (ui_fix_clocs_c_gates_words.js reads them there)
        gS.includes("Averages only: no hourly peak.") && gS.includes('data-gw-note="1"')
        && !gS.includes("Planned arrivals spread evenly over the gate&#x27;s open hours") && !gS.includes("so a day can be busier"));
      // 17 Oct 2026 (the review): the week card with a gate's shut times and one left no open time
      const GWS = { ...GW, gates: GW.gates.map((g, i) => i === 0 ? { ...g, shut_minutes: 45, shut_words: "08:30–09:15" }
                                                   : i === 1 ? { ...g, no_open_time: true, capacity_per_day: 0 } : g) };
      // NARROWED 10 Nov 2026 (wave 3, item 33): read with every row open (the sentence is in an opened row's chart title)
      const gwO = render("the Commit view renders the week with shut times", h(sandbox.GatesWeek, { gw: GWS, initialOpen: true }));
      const gwS = (() => { const i = gwO.indexOf('data-gates-week="1"'); return i < 0 ? "" : gwO.slice(i, gwO.indexOf("</section>", i)); })();
      ok("⭐ the review: the week card says 'less 45 min shut' for a gate with shut times and 'No open time' for one with none left",
        gwS.includes("less 45 min shut ÷") && gwS.includes("No open time: the no-delivery bands and this gate&#x27;s shut times cover all its hours.")
        && !/undefined|NaN/.test(gwS), gwS.slice(0, 300));
      ok("W17: without the week's gates (an older page) the card is not drawn", !commitOut.includes('data-gates-week="1"'));
    }
    ok("...with the KPI strip, the clash rail and one row per line",
      // 13 Oct 2026 (W6, narrowed): one RowDetails chevron a line, not a ▶
      // NARROWED 25 Nov 2026 (the Look-ahead rethink, task A): the rail is the flags line with the rail's own count, no "+N more";
      // the sites open at a desk, so every line keeps its one chevron
      // NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, card 2): the strip's first figure is labelled "Planned" (was "planned this week" under it)
      commitOut.includes('data-la-fig="Planned"') && !commitOut.includes("planned this week") && commitOut.includes('data-la-flagline="' + fixture.clashes.count + '"')
      && !commitOut.includes("+" + (fixture.clashes.count - 3) + " more")
      && (commitOut.match(/class="rd-chev"/g) || []).length === fixture.commit.lines.length);
    // 10 Oct 2026 NARROWED: the 9 px "qty · tr · veh" sub-label went with the one-off styles; the five
    // day columns are counted by their headers (a day name and number), and the caption says the rest
    ok("...the day headers name today, and there are exactly five day columns — Mon–Fri only (10 Sep)",
      commitOut.includes(", today") && !commitOut.includes("0 default")   // 13 Oct 2026 (W6, narrowed): ", today"
      && (commitOut.match(/<th class="num"[^>]*><span[^>]*>(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+/g) || []).length === 5
      && commitOut.includes("Planned quantity by day"));
    // 2026-10-11: the weekend, rendered on purpose: the same page with the server's today on the week's
    // Sunday. No header says today, and the five Mon–Fri columns and one row per line stay.
    const sunOut = render("the Commit view renders the same week on its Sunday (a weekend today)",
      h(LookAhead, { meta: laMeta, who: "t", initialPage: { ...fixture, today: (fixture.commit_week || {}).to }, initialView: "commit" }));
    ok("...on a weekend no day header says today, and there are still exactly five day columns (Mon–Fri) and one row per line",
      isoDow((fixture.commit_week || {}).to) === 0 && TODAY_HEADER.test(commitOut) && !TODAY_HEADER.test(sunOut)
      && (sunOut.match(/<th class="num"[^>]*><span[^>]*>(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+/g) || []).length === 5
      && (sunOut.match(/class="rd-chev"/g) || []).length === fixture.commit.lines.length && !/undefined|NaN/.test(sunOut));   // 13 Oct 2026 (W6, narrowed)
    // 13 Oct 2026 (W6, narrowed): a cell shows ONE unit (the switch); every weekday's trips and vehicles are in the
    // line's by-day table in the details: five rows a line, each with a loads and a lorries figure
    ok("...every weekday cell carries trips and vehicles (baked fixture)",
      (commitOut.match(/<table class="rd-days">/g) || []).length === fixture.commit.lines.length
      && (commitOut.match(/<tr><td>(Mon|Tue|Wed|Thu|Fri) \d+<\/td><td>[\d .]+<\/td><td>[\d .]+<\/td><td>\d[\d ]*<\/td><td>\d[\d ]*<\/td>/g) || []).length >= fixture.commit.lines.length * 5);
    ok("...no stock card on Commit any more (10 Sep) — and no map either under the render harness (initialPage)",
      !commitOut.includes("Stock held") && !commitOut.includes("This week's movements"));
    ok("...Export XLSX and the green Confirm week are in the bar",
      commitOut.includes(">Export XLSX<") && commitOut.includes(">Confirm week<"));
    ok("...nothing renders as 'undefined' or 'NaN'", !/undefined|NaN/.test(commitOut));

    const acctOut = render("the Account view renders with a populated page",
      h(LookAhead, { meta: laMeta, who: "t", initialPage: fixture, initialView: "account" }));
    ok("...with the four KPI cards and the held / applied / waiting states of the fixture",
      // NARROWED 10 Nov 2026 (wave 3, 16 Oct item 24, mockup card 2): the cards in words, Delivered / Added n t / Waiting
      // NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, card 2): Last week's four figures labelled: Delivered · within 2 % of plan, Moved, Short, Can be added
      acctOut.includes('data-la-fig="Delivered"') && acctOut.includes("within 2 % of plan") && acctOut.includes('data-la-fig="Can be added"') && !acctOut.includes("calibrate")
      && acctOut.includes(">Delivered<") && acctOut.includes(">Added ") && acctOut.includes(">Waiting<") && !acctOut.includes(">held<") && !acctOut.includes("applied · "));
    // NARROWED 11 Nov 2026 (CLOCS card C-F10): the Account opens on Tonnes (no money column); the cost box is the Cost view's
    const acctCostOut = render("the Account view renders its Cost columns (Show Cost)",
      h(LookAhead, { meta: laMeta, who: "t", initialPage: fixture, initialView: "account", initialAcctShow: "cost" }));
    ok("...the confirmed cost box is rendered in the Cost view",
      acctCostOut.includes("The confirmed cost of this week") && acctCostOut.includes('data-acct-cols="cost"'));
    ok("C-F10: the Account opens on Tonnes: Show Tonnes · Cost, Tonnes pressed; no money column, no cost box; Actual and Difference shown",
      acctOut.includes('data-acct-show="tonnes"') && acctOut.includes('data-acct-cols="tonnes"') && acctOut.includes('style="min-width:860px"')
      && !acctOut.includes("The confirmed cost of this week") && !acctOut.includes(">Planned €<") && !acctOut.includes("Fair € <span")
      && acctOut.includes('aria-label="Show the account as"') && /aria-pressed="true"[^>]*>Tonnes</.test(acctOut));
    // 13 Oct 2026 (W3, narrowed): the footer's rule is in the Variance header's info box (dom_frontend opens it)
    ok("...and the Variance header carries the not-reported rule's info box",
      // NARROWED 10 Nov 2026 (wave 3, 16 Oct item 24, mockup card 2): the column is "Difference"
      acctOut.includes('aria-label="About: Difference"') && !acctOut.includes("Empty actual is not zero"));
    // 22 Oct 2026 (UI fix 6, cards 1 and 2): the Account table keeps its 1,220 px with the Action column pinned and 13 px
    // headings, and a short line's 'spread on this week' is the standard small button. The fixture has no short line, so
    // its first account row is made one here (action spread, 12.5 short).
    const spreadFix = JSON.parse(JSON.stringify(fixture));
    // NARROWED 10 Nov 2026 (wave 3, finding 5): the wash is amber and only on a line short past the organisation's share
    // (short_flag); an unflagged spread line keeps its button but no wash (checked below)
    spreadFix.account.rows[0] = { ...spreadFix.account.rows[0], action: "spread", remaining_short: 12.5, variance: 12.5, held: false, short_flag: true };
    const spOut = render("UI FIX 6: the Account view renders a short line (action spread)",
      h(LookAhead, { meta: laMeta, who: "t", initialPage: spreadFix, initialView: "account", initialAcctShow: "cost" }));   // NARROWED 11 Nov 2026 (C-F10)
    // NARROWED 25 Nov 2026 (the Look-ahead rethink, task C2): the row sits under its site, so its class may carry la-xsite /
    // la-xln (and a one-row site its data-la-site); the wash is the same inline style
    // REVERSED 30 Nov 2026 (L4 T35, T27 card 1, Q-A6): no wash; the short row is found by its data mark (data-la-short="1")
    const _spAt = spOut.search(/<tr class="border-t border-slate-100 align-middle( la-xsite| la-xln)?"( data-la-site="[^"]*")? data-la-short="1">/);
    const spRow = _spAt < 0 ? "" : spOut.slice(_spAt);
    ok("⭐ UI FIX 6 card 2: the short line's 'spread on this week' is the standard small button (btn-pri btn-sm), same words and title; the 11 px white one-off is gone",
      !spOut.includes("rgba(217,119,6") && _spAt >= 0 && spRow.includes('<button class="btn-sec btn-sm disabled:opacity-40" title="Add 12.5 t to this week, divided over its remaining weekdays. Refused if that week is confirmed.">Add to this week</button>')
      && !spOut.includes("rounded-lg text-white") && (spOut.match(/>Add to this week</g) || []).length === 1);   // NARROWED 10 Nov 2026 (wave 3, 16 Oct item 24, mockup card 2); REVERSED 11 Nov 2026 (D-F4): btn-sec, an outline button
    ok("⭐ UI FIX 6 cards 1 and 2: the table keeps 1,220 px in its padded scroller under 13 px headings (la-acct-head); the Action heading and every Action cell are pinned (la-pin), the short line's cell painting the row's rose (la-pin-short)",
      spOut.includes('<div class="overflow-auto la-acct-scroll"><table class="text-sm w-full" style="min-width:1220px" data-acct-cols="cost"><thead class="la-acct-head">')   // NARROWED 11 Nov 2026 (C-F10)
      && spOut.includes('<th class="px-2 py-2 text-right font-semibold la-pin">Action<button')
      // REVERSED 30 Nov 2026 (L4 T35, T27 card 1): every Action cell the same plain pinned cell, the short row's too (no la-pin-short)
      && (spOut.match(/<td class="px-2 py-2 text-right whitespace-nowrap la-pin">/g) || []).length === spreadFix.account.rows.length
      && !spOut.includes("la-pin-short") && spRow.includes('<td class="px-2 py-2 text-right whitespace-nowrap la-pin">')
      && !acctOut.includes("la-pin-short") && !/<thead class="[^"]*text-\[10px\] uppercase[^"]*"><tr><th class="px-3 py-2 text-left font-semibold">Line</.test(spOut));
    // 10 Nov 2026 (wave 3, finding 5): a spread line under the share keeps its button, with no wash and no pinned tint
    const quietFix = JSON.parse(JSON.stringify(spreadFix));
    quietFix.account.rows[0].short_flag = false;
    const qOut = render("wave 3: the Account view renders a short line under the share", h(LookAhead, { meta: laMeta, who: "t", initialPage: quietFix, initialView: "account" }));
    ok("⭐ wave 3 (finding 5): a line short by less than the share keeps 'spread on this week' but has no wash and no la-pin-short",
      (qOut.match(/>Add to this week</g) || []).length === 1 && !qOut.includes("la-pin-short") && !qOut.includes("background:rgba(217,119,6,.06)")
      && !qOut.includes('<tr class="border-t border-slate-100 align-middle" style="background:'));

    const hzOut = render("the Horizon view renders with a populated page",
      h(LookAhead, { meta: laMeta, who: "t", initialPage: fixture, initialView: "horizon" }));
    ok("...with the role labels on the columns and no Confirm button",
      // NARROWED 25 Nov 2026 (B1, Q17): the roles in the tabs' words ("This week" for COMMIT), shown in capitals by the class
      hzOut.includes(">This week<") && hzOut.includes(">Make-ready<") && hzOut.includes(">Early warning<") && !hzOut.includes(">COMMIT<")
      && !hzOut.includes(">Confirm week<"));
    ok("...and NO stockpile grid under it any more (10 Sep)", !hzOut.includes("max · opening") && !hzOut.includes("Type what came out"));
    // 22 Oct 2026 (UI fix 6, card 3; finding #11 and the user's yes to finding #37)
    const hzT = hzOut.slice(hzOut.indexOf("<table"));
    ok("⭐ UI FIX 6 card 3: the Horizon's role words, month line and outcome lines are 12 px — no 9 or 10 px text left in the table; the commit week's heading is text-blue-700 (once) and its role word slate-600",
      hzT.length > 1000 && !/text-\[(9|10)px\]/.test(hzT)
      // NARROWED 25 Nov 2026 (B1, Q17): the role words in the tabs' words, in capitals by the class
      && hzT.includes('<div class="text-xs uppercase tracking-wide text-slate-600">This week</div>')
      && hzT.includes('<div class="text-xs uppercase tracking-wide text-slate-400">Make-ready</div>')
      && /<div class="font-semibold text-blue-700">W\d+ · /.test(hzT) && (hzT.match(/text-blue-700/g) || []).length === 1
      && hzT.includes('<div class="text-xs font-normal text-slate-400">') && /<div class="text-xs tabular-nums">/.test(hzT)
      && !hzT.includes('style="color:var(--navy)"'));
    ok("...the Account view carries the account week's stockpiles with one 'out' box each",
      acctOut.includes("Stockpiles · ") && acctOut.includes('aria-label="About: Stockpiles"')   // 13 Oct 2026 (W3, narrowed): the how-to is in the info box
      // NARROWED 11 Nov 2026: one 'out' box per stockpile, found by its name; its placeholder follows the row, "plan <n>" for
      // a forecast row and "out —" for a records row (the fixture test_lookahead.py writes today has a forecast row: the
      // check counted only "out —" boxes and failed on correct output whenever that fixture was fresh)
      && fixture.account.stock.length >= 1
      && (acctOut.match(/aria-label="Out of [^"]* this week"/g) || []).length === fixture.account.stock.length
      && fixture.account.stock.every(s => {
        const tag = (acctOut.match(new RegExp('<input[^>]*aria-label="Out of ' + String(s.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ' this week"[^>]*>')) || [""])[0];
        const want = s.forecast ? "plan " + (+s.plan_out).toLocaleString("en-GB", { maximumFractionDigits: 0 }) : "out —";
        return tag.includes('placeholder="' + want + '"');
      }));
    // NARROWED 30 Nov 2026 (G1 card A8): "Over by <figure> <unit>" in the status chip, the figure to one decimal as the column's own
    ok("...and says the fixture's stockpile is OVER, with the same figure the server sent",
      acctOut.includes("Over by " + (-fixture.account.stock[0].remaining).toLocaleString("en-GB", { maximumFractionDigits: 1 })) && !acctOut.includes("OVER by"));

    // ---- 10 Sep evening: the fuel widget and Quote + BAF, from test_costing.py's fixture --
    const fuelFixPath = path.join(__dirname, "fixtures", "lookahead_page_fuel.json");
    ok("the fuel page fixture exists (written by test_costing.py)", fs.existsSync(fuelFixPath));
    const fuelFix = fs.existsSync(fuelFixPath) ? JSON.parse(fs.readFileSync(fuelFixPath, "utf8")) : null;
    if (fuelFix) {
      const pct = fuelFix.costing.baf_pct;
      const bafLbl = `BAF ${pct >= 0 ? "+" : ""}${(pct * 100).toFixed(2)} % of quote`;
      const fOut = render("the Commit view renders with the fuel fixture (target + index + base + share)",
        h(LookAhead, { meta: laMeta, who: "t", access: planner, initialPage: fuelFix, initialView: "commit" }));
      // NARROWED (G2): the date is labelled by where the price came from — "bulletin" when
      // fetched, "typed" when an admin typed it (this fixture's index is typed: source manual)
      // NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, card 2): the compact widget is the "Diesel, per litre" cell: the price, then "typed" and its date
      // as its one second line; the country, "/L" and the surcharge % left the strip (Last week's Fuel card says the surcharge)
      ok("...the compact widget is in the strip with the index and its dated source, and no surcharge %",
        fOut.includes('data-fuel-widget="compact"') && fOut.includes(">€" + fuelFix.costing.index_eur_per_l.toFixed(3) + "<")
        && fOut.includes((fuelFix.costing.index_source === "manual" ? "typed " : "") + (() => { const d = new Date(String(fuelFix.costing.index_bulletin_date).slice(0, 10) + "T00:00:00"); return d.getDate() + " " + ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getMonth()]; })())
        && !fOut.includes("diesel EE · ") && !fOut.includes(bafLbl) && !fOut.includes("BAF"));
      // NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, card 2): the target lines and the fuel surcharge are in the Planned cost "i" (its value), not on the strip
      ok("...the Planned cost figure prints the quote; its \"i\" counts the target-priced lines and gives the fuel surcharge",
        fOut.includes('data-la-fig="Planned cost"') && fOut.includes('la-fig-cost') && !fOut.includes("+ BAF €")
        && fOut.includes("€" + Math.round(fuelFix.commit.totals.eur).toLocaleString("en-US")));
      ok("...nothing renders as 'undefined' or 'NaN'", !/undefined|NaN/.test(fOut));
      const fAcct = render("the Account view renders with the fuel fixture",
        h(LookAhead, { meta: laMeta, who: "t", access: planner, initialPage: fuelFix, initialView: "account", initialAcctShow: "cost" }));   // NARROWED 11 Nov 2026 (C-F10)
      const nTarget = fuelFix.account.rows.filter(r => r.rate_source === "target").length;
      ok("...the strip widget sits above the KPI cards with typeable yard and share boxes for a planner",
        // NARROWED 10 Nov 2026 (wave 3, 16 Oct item 24, mockup card 2): a titled Fuel card with two labelled boxes
        // NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, card 2): the first figure labelled "Delivered"
        fAcct.includes('data-fuel-widget="strip"') && fAcct.indexOf('data-fuel-widget="strip"') < fAcct.indexOf('data-la-fig="Delivered"')
        && fAcct.includes("Yard price per litre") && fAcct.includes("Fuel share of the cost") && (fAcct.match(/inputmode="decimal"/gi) || []).length >= 2);
      // NARROWED 25 Nov 2026 (B1, Q18): "+ fuel surcharge", never "BAF", on the Look-ahead's screens
      ok("...every target-priced account row carries the 'target' chip and every priced row a + fuel surcharge line",
        (fAcct.match(/>target<\/span>/g) || []).length === nTarget && nTarget >= 1
        && (fAcct.match(/\+ fuel surcharge €/g) || []).length === fuelFix.account.rows.filter(r => r.planned_eur_adj != null).length && !/\+ BAF/.test(fAcct));
      const fSub = render("the Account view renders for a SUBMITTER with the fuel fixture",
        h(LookAhead, { meta: laMeta, who: "t", access: submitter, initialPage: fuelFix, initialView: "account" }));
      ok("...whose widget shows the yard and share as text, not inputs",
        fSub.includes('data-fuel-widget="strip"') && !fSub.includes("Yard €/L</span><input"));
      // NARROWED 27 Oct 2026 (P5): the diesel admin row shows to an admin LOGIN; rendered as one here, and as a planner below
      const fCfg = render("the Costing tab renders (no data yet — useEffect never runs here)",
        h(CostingTab, { who: "t", access: { ...planner, role: "admin", via: "login" }, token: "", setToken: () => {} }));
      const fCfgP = render("the Costing tab renders for a planner",
        h(CostingTab, { who: "t", access: planner, token: "", setToken: () => {} }));
      ok("P5: a planner sees the target-rate copy and the diesel widget, but not its admin row (Use this index, Reset the BAF base)",
        fCfgP.includes("Target rate") && fCfgP.includes('data-fuel-widget="config"') && !fCfgP.includes("Reset the BAF base") && !fCfgP.includes("Use this index"));
      ok("...with the target-rate copy and the config widget's admin controls",
        fCfg.includes("Target rate") && fCfg.includes('data-fuel-widget="config"') && fCfg.includes("Reset the BAF base")
        // NARROWED (H1, 29 Sep): with no data and no tenant country there is no automatic
        // series, so the fetch button is correctly ABSENT here; the manual index stays.
        && !fCfg.includes("Fetch the bulletin now") && !fCfg.includes("DESNZ price now") && fCfg.includes("Use this index") && !/undefined|NaN/.test(fCfg));
      // 10 Sep night: the fair price on the Account view, and the coefficients section on Config
      const nFair = fuelFix.account.rows.filter(r => r.planned_fair_eur != null).length;
      ok("...the Account view has a 'Fair € (model)' column with a figure on every baked row and — on the unbaked one",
        fAcct.includes("Fair € <span") && nFair >= 1
        && (fAcct.match(/title="No fair price: the route is not routed yet/g) || []).length === fuelFix.account.rows.length - nFair);   // 13 Oct 2026 (W3, narrowed): plain words
      // NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, card 2): the second line is "fair price €…" when every line is priced, else "n of m priced" in its place
      ok("...the Planned cost's second line gives the fair price, or how many lines are priced when not all are",
        fuelFix.commit.totals.fair_eur != null && (fuelFix.commit.totals.eur_lines < fuelFix.commit.totals.lines
          ? fOut.includes(`${fuelFix.commit.totals.eur_lines} of ${fuelFix.commit.totals.lines} priced`)
          : fOut.includes("fair price €" + Math.round(fuelFix.commit.totals.fair_eur).toLocaleString("en-US"))) && !fOut.includes("(model, "));
      const fileDoc = { fair_price: { driver_eur_per_h: 20, vehicle_standing_eur_per_h: 16, running_eur_per_km: 0.12, margin_pct: 8,
        consumption: { l_per_100km_per_tonne: 0.4, rigid: { l_per_100km_empty: 27 }, artic: { l_per_100km_empty: 23.6 } },
        season: { winter_months: [11, 12, 1, 2, 3], winter_consumption_uplift_pct: 8, thaw_months: [3, 4] } } };
      const fCfg2 = render("the Costing tab renders the fair-price section from the FILE when the document has no block",
        h(CostingTab, { who: "t", access: planner, token: "", setToken: () => {}, doc: { vehicles: {} }, upd: () => {}, fileDoc }));
      ok("...with the file's values in the inputs, the 'no block yet' note, and the three assumption labels",
        fCfg2.includes('data-fair-price-section="1"') && fCfg2.includes('value="20"') && fCfg2.includes('value="23.6"')
        && fCfg2.includes("These are the starting values. Save once to keep them.") && !fCfg2.includes("fair_price block") /* NARROWED 22 Oct 2026 (words sweep): plain words */ && (fCfg2.match(/ASSUMPTION/g) || []).length === 3 && !/undefined|NaN/.test(fCfg2));
      const fCfg3 = render("...and from the DOCUMENT when it has one",
        h(CostingTab, { who: "t", access: planner, token: "", setToken: () => {}, doc: { fair_price: { ...fileDoc.fair_price, driver_eur_per_h: 25 } }, upd: () => {}, fileDoc }));
      ok("...the document's value wins and the note is gone", fCfg3.includes('value="25"') && !fCfg3.includes("no fair_price block yet"));
      // 14 Oct 2026 (HU7): the file carries a set per country; a GB tenant is shown and offered the GB set
      const gbSet = { _README: "Great Britain", _driver_source: "ONS", driver_eur_per_h: 24, vehicle_standing_eur_per_h: 13, running_eur_per_km: 0.12, margin_pct: 8,
        consumption: { _source: "ICCT", l_per_100km_per_tonne: 0.4, rigid: { l_per_100km_empty: 31 }, artic: { l_per_100km_empty: 23.6 } },
        season: { _source: "DOE", winter_months: [11, 12, 1, 2, 3], winter_consumption_uplift_pct: 8, thaw_months: [] } };
      const fileDoc2 = { ...fileDoc, fair_price_by_country: { GB: gbSet } };
      const cfgGb = (doc) => render("the Costing tab, a GB tenant", h(CostingTab, { who: "t", access: planner, token: "", setToken: () => {}, doc, upd: () => {}, fileDoc: fileDoc2 }));
      const fGbOld = cfgGb({ tenant: { country: "GB" }, fair_price: fileDoc.fair_price });
      ok("⭐ HU7: a GB tenant whose document holds the EE set is offered the file's Great Britain set",
        fGbOld.includes('data-fair-country-offer="GB"') && fGbOld.includes("Use the Great Britain set") && fGbOld.includes("Nothing changes until you Save.")
        && fGbOld.includes('value="20"') && !/undefined|NaN/.test(fGbOld));
      const fGbNone = cfgGb({ tenant: { country: "GB" } });
      ok("...with no block on the document the inputs show the GB set (31 rigid, 24 driver), not the EE one, and no offer",
        fGbNone.includes('value="24"') && fGbNone.includes('value="31"') && !fGbNone.includes('value="27"')
        && !fGbNone.includes("data-fair-country-offer") && fGbNone.includes("These are the starting values. Save once to keep them."));   // NARROWED 22 Oct 2026 (words sweep): plain words
      const fGbSame = cfgGb({ tenant: { country: "gb" }, fair_price: { ...gbSet, _README: "edited words only", _driver_source: "x" } });
      ok("...the document already holding the GB numbers (sources reworded, country in lower case) gets no offer",
        !fGbSame.includes("data-fair-country-offer") && fGbSame.includes('value="24"'));
      const fEe = cfgGb({ tenant: { country: "EE" }, fair_price: fileDoc.fair_price });
      const fNoC = cfgGb({ fair_price: { ...fileDoc.fair_price, driver_eur_per_h: 25 } });
      ok("...an EE tenant, and a tenant with no country, are never offered a country set",
        !fEe.includes("data-fair-country-offer") && !fNoC.includes("data-fair-country-offer") && fNoC.includes('value="25"'));
      const fNone = render("the widget renders with NO data at all", h(FuelWidget, { who: "t", access: planner, mode: "strip", initial: null }));
      ok("...as 'Index unavailable — type a price' for a planner, and nothing undefined",
        // NARROWED 10 Nov 2026 (wave 3, 16 Oct item 24, mockup card 2): the Account's card says "No diesel price yet" and the surcharge "No diesel price to work it from"
        fNone.includes("No diesel price yet") && fNone.includes("No diesel price to work it from") && !/undefined|NaN/.test(fNone));
      const fStale = render("the widget renders a stale index", h(FuelWidget, { who: "t", access: planner, mode: "compact",
        initial: { ...fuelFix.costing, index_eur_per_l: null } }));
      // NARROWED 26 Nov 2026 (John, "As recommended" to the Look-ahead batch page, Q2): the compact card says "No price"
      ok("...a compact card with no index says so instead of a price", fStale.includes("No price") && !fStale.includes("Index unavailable"));
    }

    // the empty page: no lines, no account, no horizon — every view has an EmptyState
    const empty = { ...fixture, commit: { ...fixture.commit, lines: [], totals: {} }, account: { week: null, rows: [] },
                    horizon: { rows: [], from_month: 9, to_month: 10, roles: {} }, clashes: { flags: [], count: 0, sources: {} }, stock: [] };
    for (const v of ["commit", "account", "horizon"]) {
      const o = render(`the ${v} view renders its empty state`, h(LookAhead, { meta: laMeta, who: "t", initialPage: empty, initialView: v }));
      // 10 Oct 2026: NARROWED — the family card is marked data-empty; the dashed border went with the one-off styles
      ok(`...${v}: an EmptyState, and nothing undefined`, o.includes('data-empty="') && !/undefined|NaN/.test(o));
    }
  }

  // ---- 11 Oct 2026: the demo bar, rendered in the App shell --------------------------------------------------
  // App renders here on its first (public) view: no effect runs, so no map has announced its tour and the bar has
  // no Guide yet; that path is exercised in dom_frontend.js. This proves the bar mounts between the header and
  // <main> without touching the stubbed document, carries the tenant's words, and is absent for a real tenant.
  {
    const { App, DemoBar } = sandbox;
    const N = "Fictional demo scheme · nothing here is real";
    ok("App and DemoBar are defined", typeof App === "function" && typeof DemoBar === "function");
    vm.runInContext(`TENANT.name = "Wolds Link"; TENANT.demo_notice = ${JSON.stringify(N)};`, sandbox);
    const appOut = render("⭐ App renders with a demo tenant (the stubbed document has no querySelector, so the bar reads none while rendering)", h(App));
    const iH = appOut.indexOf("</header>"), iB = appOut.indexOf('<div class="demo-bar"'), iM = appOut.indexOf("<main");
    ok("⭐ ...the bar sits straight after the header and before <main>", iH > 0 && iB === iH + "</header>".length && iM > iB);
    ok("...with the tenant's words in the bar's text span, and no Guide before the map says its tour is ready",
      appOut.includes(`<span class="demo-bar-text" title="${N}">${N}</span>`) && !appOut.includes("demo-bar-guide") && !appOut.includes("has-guide"));
    ok("...the header has no badge and no Guide button any more", !appOut.includes("demo-badge") && !/>Guide</.test(appOut.slice(0, iH)));
    ok("...and the public map's iframe is the EMBEDDED map", /<iframe src="\/map\/\?embed=1&amp;v=\d+" title="Public Route Map"/.test(appOut));
    const withGuide = render("the bar renders with a Guide to replay", h(DemoBar, { onGuide: () => {} }));
    ok("...the Guide button at its end, and the has-guide slot", withGuide.startsWith('<div class="demo-bar has-guide" role="note">')
      && withGuide.endsWith('<button type="button" class="demo-bar-guide" title="Replay the guide for this page">Guide</button></div>'));
    const noGuide = render("the bar renders with no tour to replay (the sign-in view)", h(DemoBar, { onGuide: null }));
    ok("...the notice alone, no button", noGuide === `<div class="demo-bar" role="note"><span class="demo-bar-text" title="${N}">${N}</span></div>`);
    const long = "x".repeat(120);
    vm.runInContext(`TENANT.demo_notice = ${JSON.stringify(long)};`, sandbox);
    ok("a 120-character notice (the validator's limit) is rendered whole; the CSS ends it in an ellipsis",
      ReactDOMServer.renderToStaticMarkup(h(DemoBar, { onGuide: () => {} })).includes(`>${long}</span>`));
    vm.runInContext("TENANT.demo_notice = null;", sandbox);
    const realOut = render("App renders for a real tenant (no notice)", h(App));
    ok("🔴 a real tenant gets no bar and no Guide anywhere", !realOut.includes("demo-bar") && !/>Guide</.test(realOut)
      && ReactDOMServer.renderToStaticMarkup(h(DemoBar, { onGuide: () => {} })) === "");
    vm.runInContext('delete TENANT.demo_notice; TENANT.name = "Wayscope";', sandbox);
  }
}

console.log();
for (const f of fail) console.log("  FAIL:", f);
console.log(`\n${pass} passed, ${fail.length} failed`);
process.exit(fail.length ? 1 : 0);
