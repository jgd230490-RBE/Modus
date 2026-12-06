/*
 * dom_frontend.js — the staff app mounted in a REAL DOM (jsdom), for the behaviour the
 * static harnesses cannot see: clicks, state, what ends up on <html>, what is stored.
 *
 * 5 Oct 2026, written for the Appearance picker. render_frontend.js renders components
 * to static markup; parse_frontend.js reads the source. Neither can open a popover.
 *
 * Needs: typescript, react, react-dom, jsdom — resolved through NODE_PATH (or a
 * node_modules on the path), like the other JS harnesses:
 *     npm install -g typescript@5 react@18 react-dom@18 jsdom@24
 *     export NODE_PATH="$(npm root -g)"; node backend/tests/dom_frontend.js
 * Without jsdom it prints SKIPPED and exits 0, so the suite stays runnable.
 */
const fs = require("fs");
const path = require("path");
const G = (() => { try { require.resolve("typescript"); return ""; } catch (e) { return "/home/claude/.npm-global/lib/node_modules/"; } })();
const ts = require(G + "typescript");
let JSDOM;
try { ({ JSDOM } = require(G + "jsdom")); } catch (e) { console.log("dom_frontend.js: SKIPPED — jsdom not installed"); process.exit(0); }

let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra ? "  " + extra : "")); };

// 18 Oct 2026 (D104 for the JS harnesses): today is a fixed day, shifted not frozen (lib/harness_clock.js) — the
// Dashboard's this month ± 6 follows the clock, and the fixture lines sit in Sep–Nov 2026. Both realms: here, and the
// jsdom window the app runs in (below, before the app's script). HARNESS_TODAY=YYYY-MM-DD runs on another day.
const CLOCK = require(path.join(__dirname, "lib", "harness_clock.js"));
CLOCK.pinNode();

const ROOT = path.resolve(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8").replace(/\r\n?/g, "\n");   // 9 Oct 2026: a Windows checkout (core.autocrlf) hands us CRLF; the regexes expect LF
const src = html.match(/<script type="text\/babel"[^>]*>([\s\S]*?)<\/script>/)[1].replace(/^ReactDOM\.createRoot\([\s\S]*?\);\s*$/m, "");
const js = ts.transpileModule(src, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None } }).outputText;

const dom = new JSDOM(`<!doctype html><html><head><meta name="theme-color" content="#1F2024"></head><body><div id="root"></div></body></html>`,
                      { runScripts: "outside-only", pretendToBeVisual: true, url: "https://wayscope.test/" });
const w = dom.window;
for (const k of ["window", "document", "navigator", "localStorage", "getComputedStyle", "HTMLElement", "MouseEvent", "KeyboardEvent"]) global[k] = w[k];
w.React = require(G + "react"); w.ReactDOM = require(G + "react-dom/client");
w.fetch = () => new Promise(() => {});
w.mapboxgl = { Map: function(){ return { on(){}, remove(){}, getCanvas: () => ({ style: {} }), addControl(){}, getSource: () => null, getLayer: () => null, resize(){}, setStyle(){}, fitBounds(){} }; }, accessToken: "", NavigationControl: function(){}, ScaleControl: function(){} };
w.Chart = function(){ return { destroy(){}, update(){} }; }; w.Chart.defaults = {};
w.HTMLCanvasElement.prototype.getContext = () => null;
const act = w.React.act || require(G + "react-dom/test-utils").act;
w.IS_REACT_ACT_ENVIRONMENT = true; global.IS_REACT_ACT_ENVIRONMENT = true;
const click = (el) => act(() => { el.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });

// ---- 1. a remembered choice is applied before anything mounts -------------------------
w.localStorage.setItem("modus_theme", "light");
w.localStorage.setItem("modus_accent", "blue-shades");   // 24 Nov 2026 (own look, stage 5): an accent stored before the picker went
w.eval(CLOCK.shiftSource());      // 18 Oct 2026: the app's realm reads the same shifted clock as the checks
w.eval(js +"\nwindow.__T = THEME; window.__CHARTFIT = { chartLegendPos }; window.__TENANT = TENANT; window.__ACCESS = ACCESS; window.__VEH = VEH;"
  // 13 Oct 2026 (W6): the app's own formatters, so the nothing-lost check formats each fact exactly as the old cell did
  + "\nwindow.__F = { grp, dist, distRate, DU, CUR, TKM, teamText, teamName, iptKey, vehLabel, unitLbl, gaN1, gaMin, gaFlagWord, fmt, flagWord, LINE_FLAG_LABEL, dayName, dayNum, isWeekend };");   // VEH: the vehicle-name languages (§3b, 11 Oct)   // ACCESS: the stored code (11 Oct, reload resume)   // consts in the script scope; THEME for §3, TENANT for §4
ok("APPEARANCE: a remembered look (localStorage modus_theme) is on <html> before React mounts",
   w.document.documentElement.getAttribute("data-theme") === "light");
ok("APPEARANCE: theme-color follows the header colour (white for the light look)",
   w.document.querySelector('meta[name="theme-color"]').getAttribute("content") === "#FFFFFF");
// 18 Oct 2026: the shifted clock holds in both realms, and still ticks (a frozen clock would stall anything that waits on it)
{
  const appDay = w.eval("new Date().toISOString().slice(0, 10)"), hereDay = new Date().toISOString().slice(0, 10);
  const skew = Math.abs(w.eval("Date.now()") - Date.now()), t0 = Date.now(); let spin = 0; while (Date.now() === t0 && spin < 5e7) spin++;
  ok(`CLOCK: today is ${CLOCK.TODAY} in the checks AND in the app's realm (lib/harness_clock.js), and the clock still moves`,
     appDay === CLOCK.TODAY && hereDay === CLOCK.TODAY && skew < 5000 && Date.now() > t0 && w.eval("Date.__harnessShifted") === true,
     `app ${appDay}, here ${hereDay}, skew ${skew} ms`);
}

// ---- 2. the picker in the header ------------------------------------------------------
act(() => { w.ReactDOM.createRoot(w.document.getElementById("root")).render(
  w.React.createElement(w.Header, { view: "portal", role: { label: "Admin", ipt: null }, setView(){}, signOut(){}, vehLang: "en", setVehLang(){} })); });
const btn = w.document.querySelector(".appearance-btn");
ok("APPEARANCE: one 32 px button in the header, closed, labelled, before Sign out",
   !!btn && btn.closest("header") !== null && btn.getAttribute("aria-expanded") === "false" && btn.getAttribute("aria-label") === "Appearance"
   && [...w.document.querySelectorAll("header button")].findIndex(b => b === btn) < [...w.document.querySelectorAll("header button")].findIndex(b => /Sign out/.test(b.textContent)));
ok("APPEARANCE: nothing is open until it is clicked", !w.document.querySelector(".appearance-menu"));
click(btn);
const items = [...w.document.querySelectorAll(".appearance-item")];
ok("APPEARANCE: the popover lists Ink, Light, Dark as menuitemradio, the current one checked",
   items.map(b => b.textContent.replace("✓", "").trim()).join("|") === "Ink|Light|Dark"
   && items.map(b => b.getAttribute("aria-checked")).join("|") === "false|true|false" && btn.getAttribute("aria-expanded") === "true");
click(items[2]);
ok("APPEARANCE: choosing Dark sets html[data-theme=dark], stores it, closes the popover, ink theme-color",
   w.document.documentElement.getAttribute("data-theme") === "dark" && w.localStorage.getItem("modus_theme") === "dark"
   && !w.document.querySelector(".appearance-menu") && w.document.querySelector('meta[name="theme-color"]').getAttribute("content") === "#1F2024");
click(btn);
act(() => { w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
ok("APPEARANCE: Escape closes it", !w.document.querySelector(".appearance-menu"));
click(btn);
act(() => { w.document.body.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true })); });
ok("APPEARANCE: a click outside closes it", !w.document.querySelector(".appearance-menu"));
click(btn);
act(() => { btn.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true })); });
ok("APPEARANCE: a click on the button itself does not count as outside", !!w.document.querySelector(".appearance-menu"));
click(items[0] === undefined ? btn : [...w.document.querySelectorAll(".appearance-item")][0]);
ok("APPEARANCE: back to Ink", w.document.documentElement.getAttribute("data-theme") === "ink" && w.localStorage.getItem("modus_theme") === "ink");
act(() => { w.applyTheme("bogus"); });
ok("APPEARANCE: an unknown value falls back to ink", w.document.documentElement.getAttribute("data-theme") === "ink");

// ---- 2b. 13 Oct 2026 (W16): the Accent group in the same popover ------------------------------------------------
// REVERSED 24 Nov 2026 (the own look, Group A, stage 5): the accent picker is gone. An accent stored in this browser (set
// above, before the app was read) is ignored without an error; the popover lists the three looks and nothing else.
ok("ACCENT: gone — no data-accent on <html>, no ACCENT / applyAccent / useAccent in the app's realm, a stored accent ignored without an error",
   !w.document.documentElement.hasAttribute("data-accent") && typeof w.applyAccent === "undefined" && typeof w.useAccent === "undefined"
   && typeof w.ACCENT === "undefined" && w.localStorage.getItem("modus_accent") === "blue-shades");
// the <head> script itself, run with the stored accent: it sets the look only, and never throws
{ const boot = html.match(/<script>(\(function\(\)\{var d=document\.documentElement;[\s\S]*?)<\/script>/);
  let threw = false; try { w.eval(boot[1]); } catch (e) { threw = true; }
  ok("ACCENT: the <head> script with an accent stored sets data-theme only, without an error",
     !threw && !w.document.documentElement.hasAttribute("data-accent") && !boot[1].includes("accent")); }
click(btn);
ok("ACCENT: the popover has no accent group: the three looks only, no Accent heading, no .accent-item",
   w.document.querySelectorAll(".accent-item").length === 0 && w.document.querySelectorAll(".appearance-item").length === 3
   && ![...w.document.querySelectorAll(".appearance-menu h6")].some(h => /accent/i.test(h.textContent)));
click(btn);
w.localStorage.removeItem("modus_accent");

// ---- 3. subscribers ---------------------------------------------------------------------
let seen = [];
w.__T.subs.add((n) => seen.push(n));
act(() => { w.applyTheme("dark"); w.applyTheme("light"); });
ok("APPEARANCE: subscribers (the charts) hear every change in order", seen.join("|") === "dark|light");

// ---- 3b. the vehicle-name buttons (11 Oct 2026, the EU type-approval vehicles removed) ------------------
// /api/meta's vehicle_labels.langs is what the server OFFERS: English, plus any label language a vehicle the
// tenant is offered still carries. The seed and the GB demo carry English alone; a document saved before
// 11 Oct with the EU entries still carries 'eu'. The header draws buttons only when there is a choice, and
// the country rules (G2/H1) still apply on top. NOT covered: the md: breakpoint that hides them on a phone.
function headerWith(langs, country, lang){
  w.__VEH.langs = langs; w.__TENANT.country = country; w.__VEH.lang = lang || "en";
  const box = w.document.createElement("div"); w.document.body.appendChild(box);
  const root = w.ReactDOM.createRoot(box);
  act(() => { root.render(w.React.createElement(w.Header, { view: "portal", role: { label: "Planner", ipt: null }, setView(){}, signOut(){}, vehLang: lang || "en", setVehLang(){} })); });
  const names = [...box.querySelectorAll("header .hdr-seg button")].map(b => b.textContent.trim());
  const on = [...box.querySelectorAll("header .hdr-seg button.is-on")].map(b => b.textContent.trim());
  const seg = !!box.querySelector("header .hdr-seg");
  act(() => { root.unmount(); }); box.remove();
  return { names, on, seg };
}
const vh1 = headerWith(["en"], "GB");
ok("VEHICLE NAMES: English alone offered (the seed, the GB demo) → no buttons at all in the header (it showed a lone English)",
   vh1.names.length === 0 && !vh1.seg, JSON.stringify(vh1));
const vh2 = headerWith(["en", "eu"], null);
ok("VEHICLE NAMES: a document still carrying the EU entries, no country set → English and European, English lit (the new default)",
   vh2.names.join("|") === "English|European" && vh2.on.join("|") === "English", JSON.stringify(vh2));
const vh3 = headerWith(["en", "eu"], "GB");
ok("VEHICLE NAMES: ...the same offer to a GB tenant still shows no European button (H1), so no buttons at all",
   vh3.names.length === 0 && !vh3.seg, JSON.stringify(vh3));
const vh4 = headerWith(["en", "eu", "ee"], "EE", "ee");
ok("VEHICLE NAMES: an Estonian tenant whose vehicles carry Estonian names gets all three, its stored choice lit (G2)",
   vh4.names.join("|") === "English|European|Estonian" && vh4.on.join("|") === "Estonian", JSON.stringify(vh4));
const vh5 = headerWith(["en", "ee"], "GB");
ok("VEHICLE NAMES: an Estonian label offered to a non-Estonian tenant is still not shown (G2)", vh5.names.length === 0, JSON.stringify(vh5));
w.__VEH.langs = ["en"]; w.__TENANT.country = null; w.__VEH.lang = "en";

// ---- 4. the carbon target in a real DOM (11 Oct 2026) ---------------------------------------
// What the static harnesses cannot see: the reads themselves, a failed read, the buttons' clicks,
// confirm(), and a refused scenario. fetch is a stub that answers like the server (the fixtures the
// backend harnesses write); nothing here reaches a server. Not covered: a browser's layout (the Guide's
// strip lifting above the result strip is source-level only: jsdom measures every box as 0 × 0).
const FIX = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", f), "utf8"));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const settle = (ms) => act(async () => { await sleep(ms); });
const reply = (status, body) => Promise.resolve({ ok: status >= 200 && status < 300, status,
  text: () => Promise.resolve(typeof body === "string" ? body : JSON.stringify(body)),
  json: () => Promise.resolve(body), blob: () => Promise.resolve(new w.Blob(["x"])) });
const byText = (root, sel, t) => [...root.querySelectorAll(sel)].find(e => e.textContent.trim() === t);
const setVal = (el, v) => act(() => {
  Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set.call(el, v);
  el.dispatchEvent(new w.Event("input", { bubbles: true }));
});
const plannerAcc = { role: "planner", label: "Planner", ipt: null, can_approve: true, ipt_locked: false, ipt_required: true, demo: false, ipts: ["IPT1", "IPT2"] };
const metaMin = { routes: [], materials: ["Small aggregate"], vehicles: ["Artic Tipper (44t)"], units: ["m3", "t", "vehicles"],
  months: { start_year: 2026, count: 24 }, factors: { material_density_t_per_m3: { "Small aggregate": 1.6 }, vehicle_payload_t: {},
  vehicle_emissions_kg_co2e_per_km: {}, planning: { working_days_per_month: 21 } },
  mapbox_token: "", vehicle_labels: { labels: {}, fallbacks: {}, langs: ["en"] }, disciplines: [], sections: [] };

async function carbonTargetDom(){
  const SC = FIX("carbon_scenario.json"), CTX = FIX("carbon_target.json");
  const calls = [];
  const srv = { target: () => reply(500, "boom"), gates: () => new Promise(() => {}) };   // 11 Oct 2026: gate arrivals never answer here, so the Dashboard mounts below keep the panel silent
  let confirmAnswer = false, confirms = 0;
  w.confirm = () => { confirms++; return confirmAnswer; };
  w.fetch = (url, opt) => {
    const method = (opt && opt.method) || "GET", body = opt && opt.body ? JSON.parse(opt.body) : null;
    calls.push({ url, method, body });
    if (url === "/api/carbon/target") return method === "GET" ? srv.target() : reply(200, CTX);
    if (String(url).startsWith("/api/gates/arrivals")) return srv.gates();
    if (url === "/api/carbon/scenario") {
      const lv = ((body.alternatives || [])[0] || {}).levers || [];
      if (lv.some(l => l.epd && !String(l.epd.source || "").trim())) return reply(400, { detail: "an EPD override needs its source (the EPD's reference)" });
      return reply(200, lv.length ? SC : { ...SC, alternatives: [] });
    }
    if (url === "/api/carbon/summary.pdf") return reply(503, { detail: "the PDF library is not installed here" });
    return new Promise(() => {});
  };

  // ---- the Carbon page: its read of the target fails --------------------------------------
  const host = w.document.createElement("div"); w.document.body.appendChild(host);
  const root = w.ReactDOM.createRoot(host);
  act(() => { root.render(w.React.createElement(w.CarbonPage, { meta: metaMin, access: plannerAcc, who: "Sam" })); });
  await settle(450);
  const step6 = () => host.querySelector("#carbon-step-6");
  const setBtn = () => byText(host, "button", "Set as the scheme's carbon target");
  const puts = () => calls.filter(c => c.url === "/api/carbon/target" && c.method === "PUT");
  ok("CARBON DOM: the page reads the target once on mount (GET), and the read fails (a 500)",
     calls.filter(c => c.url === "/api/carbon/target").length === 1 && calls[0].method === "GET" && !!step6());
  // NARROWED 22 Oct 2026 (claude/error-words): "what did not happen." + the server's sentence as a sentence (capital, full stop)
  ok("⭐ CARBON DOM: with the read failed, Set is disabled and says why; Try again is offered; the server's error is shown",
     setBtn() && setBtn().disabled && step6().textContent.includes("The scheme's current carbon target did not load, so a new one cannot be set yet.")
     && !!byText(step6(), "button", "Try again") && step6().textContent.includes("The carbon target could not be reached. Wayscope could not do this just now. Try again in a minute.")
     && !/error 500|\(500\)/.test(step6().textContent));
  const elec = [...host.querySelectorAll("label")].find(l => /Battery electric lorries/.test(l.textContent)).querySelector("input");
  act(() => { elec.click(); });
  await settle(450);
  // RE-PINNED 8 Nov 2026 (the return journey): the carbon fixtures' figures moved (test_carbon.py hand-works them)
  ok("CARBON DOM: a choice that lowers carbon gives a result (the strip at the foot reads it)",
     (host.querySelector("[data-sticky-foot]") || { textContent: "" }).textContent.includes("Result: 32.5 tCO2e"));
  act(() => { setBtn().click(); });
  await settle(50);
  ok("🔴 CARBON DOM: ...but Set stays disabled, and a click sends NO PUT (it would have replaced a target it could not see, without asking)",
     setBtn().disabled && puts().length === 0 && confirms === 0);
  srv.target = () => reply(200, CTX);
  act(() => { byText(step6(), "button", "Try again").click(); });
  await settle(100);
  ok("⭐ CARBON DOM: Try again reads it again (a second GET); the target shows and Set is enabled",
     calls.filter(c => c.url === "/api/carbon/target" && c.method === "GET").length === 2
     && step6().textContent.includes("Target: 74.0% below the approved plan = 41.4 tCO2e") && !setBtn().disabled && !byText(step6(), "button", "Try again"));
  act(() => { setBtn().click(); });
  await settle(50);
  ok("🔴 CARBON DOM: with a target there, Set asks first; answering no sends nothing",
     confirms === 1 && puts().length === 0);
  confirmAnswer = true;
  act(() => { setBtn().click(); });
  await settle(100);
  const put = puts()[0] || { body: {} };
  ok("⭐ CARBON DOM: answering yes sends ONE PUT: the decisions, the mode, the page state and the typed name — never a figure",
     puts().length === 1 && put.body.mode === "pct" && put.body.updated_by === "Sam" && put.body.ui_state && put.body.ui_state.electric === true
     && JSON.stringify(put.body.levers) === JSON.stringify([{ driver: "fuel", fuel: "electric" }])
     && !/target_t|cap_t|pct_below|approved_t|with_decisions_t/.test(JSON.stringify(put.body)) && step6().textContent.includes("Target set."));
  act(() => { byText(host, "button", "Start again").click(); });
  await settle(450);
  ok("CARBON DOM: Start again empties the choices and clears step 6's last message",
     !step6().textContent.includes("Target set.") && !elec.checked);
  confirmAnswer = false;
  act(() => { byText(step6(), "button", "Fixed tCO2e cap").click(); });
  await settle(50);
  ok("🔴 CARBON DOM: switching a saved target to a cap asks first; answering no sends nothing",
     confirms === 3 && puts().length === 1);
  confirmAnswer = true;
  act(() => { byText(step6(), "button", "Fixed tCO2e cap").click(); });
  await settle(100);
  ok("CARBON DOM: answering yes sends the mode alone", puts().length === 2 && JSON.stringify(puts()[1].body) === JSON.stringify({ mode: "cap", updated_by: "Sam" }));

  // ---- a refused scenario: an EPD typed before its reference --------------------------------
  act(() => { elec.click(); });
  await settle(450);
  const kg = host.querySelector('input[placeholder="Government factor"]');
  await setVal(kg, "5");
  await settle(450);
  const s5 = host.querySelector("#carbon-step-5").textContent, foot = (host.querySelector("[data-sticky-foot]") || { textContent: "" }).textContent;
  // NARROWED 22 Oct 2026 (claude/error-words): "what did not happen." + the server's sentence as a sentence (capital, full stop)
  ok("⭐ CARBON DOM: a refused scenario says 'Not updated' with the server's sentence in step 5, and calls the old figures the previous choices",
     s5.includes("Not updated: An EPD override needs its source (the EPD's reference). The figures below are from your previous choices."));
  // NARROWED 22 Oct 2026 (claude/error-words): "what did not happen." + the server's sentence as a sentence (capital, full stop)
  ok("⭐ CARBON DOM: ...the strip at the foot says it too, in place of the old result",
     foot.includes("Not updated: An EPD override needs its source") && !foot.includes("Result:"));
  // NARROWED 22 Oct 2026 (claude/error-words): "what did not happen." + the server's sentence as a sentence (capital, full stop)
  ok("🔴 CARBON DOM: ...and Set is disabled, its reason the same sentence",
     setBtn().disabled && step6().textContent.includes("Not updated: An EPD override needs its source (the EPD's reference)."));
  ok("CARBON DOM: ...the EPD fields say what they need, and the material says an EPD is in use",
     host.textContent.includes("Add the EPD reference: the result does not update until it has one.")
     && host.textContent.includes("Supplier EPD in use: 5 kgCO2e per tonne, so recycled content and reuse do not apply"));
  act(() => { byText(host, "button", "Download the summary (PDF)").click(); });
  await settle(100);
  const dl = byText(host, "button", "Download the summary (PDF)");
  // NARROWED 22 Oct 2026 (claude/error-words): "what did not happen." + the server's sentence as a sentence (capital, full stop)
  ok("⭐ CARBON DOM: a failed summary is said under its own button, in the server's words, and does not touch the scenario's error",
     dl && dl.nextElementSibling && dl.nextElementSibling.textContent === "The summary could not be made. The PDF library is not installed here."
     && host.querySelector("#carbon-step-5").textContent.includes("Not updated: An EPD override needs its source"));
  const ref = host.querySelectorAll('input[placeholder="for example, the EPD number"]')[0];
  await setVal(ref, "EPD-123");
  await settle(450);
  ok("CARBON DOM: with a reference the scenario is answered again and every 'Not updated' clears",
     !host.textContent.includes("Not updated") && (host.querySelector("[data-sticky-foot]") || { textContent: "" }).textContent.includes("Result:"));
  act(() => { root.unmount(); }); host.remove();

  // ---- the Dashboard and Forecasts: a failed read, and the button to the Carbon planner ----------
  const CL = FIX("cost_lines.json");
  const dMeta = { ...metaMin, routes: [], vehicles: ["Rigid 8-wheeler (32t)"],
    factors: { ...metaMin.factors, vehicle_payload_t: { "Rigid 8-wheeler (32t)": 20 } } };
  srv.target = () => reply(500, "boom");
  const mount = (C, props) => { const el = w.document.createElement("div"); w.document.body.appendChild(el); const r = w.ReactDOM.createRoot(el);
    act(() => { r.render(w.React.createElement(C, props)); }); return { el, done: () => { act(() => { r.unmount(); }); el.remove(); } }; };
  const d1 = mount(w.Dashboard, { meta: dMeta, initialData: CL });
  await settle(50);
  const e1 = d1.el.querySelector('[data-carbon-target="error"]');
  ok("⭐ CARBON DOM: the Dashboard's own read of the target fails: one line says so, the programme figures stay",
     // NARROWED 24 Nov 2026 (the Dashboard rethink, A1): Transport carbon left the strip (task B shows it in the carbon section)
     // NARROWED 25 Nov 2026 (the Dashboard rethink, B): the section keeps its title row and its transport figure in this state;
     // its one sentence is the failure's
     !!e1 && e1.querySelector('[data-ct-fig="state"]') && e1.querySelector('[data-ct-fig="state"]').textContent === "The carbon target did not load."
     && !!e1.querySelector('[data-ct-fig="transport"]') && d1.el.textContent.includes("Material in view"));
  d1.done();
  const f1 = mount(w.Forecasts, { meta: dMeta, who: "t", access: plannerAcc, onEdit(){}, onChanged(){} });
  await settle(50);
  const e2 = f1.el.querySelector('[data-carbon-target="error"]');
  ok("⭐ CARBON DOM: the Forecasts page's read fails: one line says so", !!e2 && e2.textContent === "The carbon target did not load.");
  f1.done();
  srv.target = () => reply(200, { target: null, status: null });
  const opened = [];
  const d2 = mount(w.Dashboard, { meta: dMeta, initialData: CL, onOpen: (p) => opened.push(p) });
  await settle(50);
  const go = byText(d2.el, "button", "Open the Carbon planner");
  ok("CARBON DOM: no target: the Dashboard says so and offers the Carbon planner",
     !!d2.el.querySelector('[data-carbon-target="none"]') && d2.el.textContent.includes("No carbon target set yet. A planner sets it in the Carbon planner.") && !!go);
  if (go) act(() => { go.click(); });
  ok("⭐ CARBON DOM: ...and its click opens the Carbon planner through the Portal's page switch (onOpen('carbon'))",
     opened.length === 1 && opened[0] === "carbon");
  d2.done();
  srv.target = () => reply(200, CTX);
  const d3 = mount(w.Dashboard, { meta: dMeta, initialData: CL, onOpen: (p) => opened.push(p) });
  await settle(50);
  const go3 = byText(d3.el, "button", "Open the Carbon planner");
  if (go3) act(() => { go3.click(); });
  ok("CARBON DOM: with a target set, the strip reads it and still offers the Carbon planner",
     // NARROWED 25 Nov 2026 (the Dashboard rethink, B; Q10): the verdict is the figure "With the agreed decisions" and its status
     !!d3.el.querySelector('[data-carbon-target="set"]') && !!d3.el.querySelector('[data-ct-fig="decisions"]')
     && /With the agreed decisions\s*41\.4 t\s*On target/.test(d3.el.querySelector('[data-ct-fig="decisions"]').textContent)
     && opened.length === 2 && opened[1] === "carbon");
  d3.done();

  // ---- 12 Oct 2026 (C4): the Monthly bulletin on the Dashboard — the click, the request, the error, the save ----
  // fetch answers like the server: first a 503 (the PDF library missing), then a PDF. NOT covered: a browser's
  // real download, the HTML page itself (test_bulletin.py, http_smoke.py).
  const bulletinCalls = [];
  const realFetch = w.fetch;
  let pdfReply = () => reply(503, { detail: "reportlab is not installed: test" });
  w.fetch = (url, opt) => {
    if (String(url).startsWith("/api/bulletin/")) { bulletinCalls.push(url); return pdfReply(); }
    return realFetch(url, opt);
  };
  const saved = [];
  w.URL.createObjectURL = () => "blob:bulletin"; w.URL.revokeObjectURL = () => {};
  const realClick = w.HTMLAnchorElement.prototype.click;
  w.HTMLAnchorElement.prototype.click = function(){ saved.push(this.download); };
  const d4 = mount(w.Dashboard, { meta: dMeta, initialData: CL });
  await settle(50);
  const bmSel = d4.el.querySelector('select[aria-label="Bulletin month"]');
  const bmLink = () => [...d4.el.querySelectorAll(".bulletin-menu a")].find(x => x.textContent === "Open the page");
  ok("BULLETIN DOM: the menu is on the Dashboard with every programme month, and its link follows the month",
     !!bmSel && bmSel.options.length === dMeta.months.count && !!bmLink());
  act(() => { bmSel.value = "10"; bmSel.dispatchEvent(new w.Event("change", { bubbles: true })); });
  ok("BULLETIN DOM: choosing October 2026 points the page link at /bulletin/?month=10, in a new tab",
     bmLink().getAttribute("href") === "/bulletin/?month=10" && bmLink().getAttribute("target") === "_blank");
  act(() => { byText(d4.el, "button", "Download the PDF").click(); });
  await settle(50);
  const bmErr = d4.el.querySelector(".bm-err");
  // NARROWED 22 Oct 2026 (claude/error-words): "what did not happen." + the server's sentence as a sentence (capital, full stop)
  ok("⭐ BULLETIN DOM: Download asks the server for that month's PDF; a refusal is said under it, in the server's words",
     bulletinCalls.length === 1 && bulletinCalls[0] === "/api/bulletin/month.pdf?month=10" && !!bmErr
     && bmErr.textContent === "The bulletin could not be made. Reportlab is not installed: test." && saved.length === 0);
  pdfReply = () => reply(200, "%PDF-");
  act(() => { byText(d4.el, "button", "Download the PDF").click(); });
  await settle(50);
  ok("⭐ BULLETIN DOM: ...and a PDF is saved as bulletin-2026-10.pdf, the error line cleared",
     bulletinCalls.length === 2 && saved.length === 1 && saved[0] === "bulletin-2026-10.pdf" && !d4.el.querySelector(".bm-err"));
  d4.done();
  w.HTMLAnchorElement.prototype.click = realClick;
  w.fetch = realFetch;
}

// ---- 4b. gate arrivals in a real DOM (11 Oct 2026) ----------------------------------------
// The Dashboard's own read of GET /api/gates/arrivals?month=N: a failed read says so in one line and
// leaves the programme figures and the carbon strip alone; a landed read is three rows with the red
// row's chip saying "Queue likely"; picking another month re-reads with that month and nothing else
// (every call a GET: the panel writes nothing); an empty month shows the empty state. The fixture is
// the one test_gate_arrivals.py writes (the planner's month 9). Not covered: a browser, the live server.
// ---- 13 Oct 2026 (W3): the info box in a real DOM ------------------------------------------------------
// Click opens it, a second click or Esc closes it and focus returns to the "i"; one open at a time; a
// mousedown outside closes it; its click never reaches a clickable parent (a sortable <th>); the value line
// carries the exact figure the old hover tooltip showed; below 640 px it is a bottom sheet. jsdom has no
// layout, so the flip-above rule and the 44 px touch area are pinned at source level (parse_frontend) and
// checked in a browser. react-dom/client has no createPortal here, so the panel renders in place.
// ---- 13 Oct 2026 (W5, bundle E): a chart is built only once its box has a size ---------------------------------
// jsdom has no layout and no ResizeObserver, so both are stubbed here: the box reports 0 × 0 (a collapsed section)
// and then a real size (the section opened). Chart.js is the stub above, wrapped to record each construction.
async function chartBoxDom(){
  const h = w.React.createElement;
  const tick = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });
  const made = []; const RealChart = w.Chart;
  w.Chart = function(el, cfg){ made.push(cfg); return { destroy(){}, update(){}, resize(){}, options: cfg.options, config: cfg }; }; w.Chart.defaults = {};
  const obs = [];
  w.ResizeObserver = function(cb){ this.cb = cb; this.observe = (el) => { this.el = el; obs.push(this); }; this.disconnect = () => {}; };
  const vw0 = w.innerWidth; const dpr0 = w.devicePixelRatio;
  Object.defineProperty(w, "innerWidth", { value: 600, configurable: true, writable: true });
  Object.defineProperty(w, "devicePixelRatio", { value: 3, configurable: true, writable: true });
  const box = w.document.createElement("div"); w.document.body.appendChild(box);
  const root = w.ReactDOM.createRoot(box);
  const cfg = { type: "doughnut", data: { labels: ["A very long material name indeed", "B"], datasets: [{ data: [1, 2] }] },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "right" } } } };
  const bar = { type: "bar", data: { labels: ["Route R-001 · Earthworks and more"], datasets: [{ data: [3] }] }, options: { plugins: { legend: { display: false } } } };
  act(() => { root.render(h("div", null, h(w.ChartCanvas, { config: cfg }), h(w.ChartCanvas, { config: bar, size: "lg" }))); });
  await tick();
  const boxes = [...box.querySelectorAll("[data-chart-box]")];
  ok("CHART BOX: each chart sits in its own .chart-box (the lg one marked), observed by a ResizeObserver",
     boxes.length === 2 && boxes.every(b => b.classList.contains("chart-box") && b.querySelector("canvas")) && boxes[1].classList.contains("is-lg")
     && obs.length === 2 && obs.every(o => boxes.includes(o.el)));
  ok("CHART BOX: 🔴 while the box is 0 × 0 (a collapsed section) no chart is built", made.length === 0);
  boxes.forEach(b => { Object.defineProperty(b, "clientWidth", { value: 400, configurable: true }); Object.defineProperty(b, "clientHeight", { value: 240, configurable: true }); });
  act(() => { obs.forEach(o => o.cb([])); }); await tick();
  ok("CHART BOX: once the box has a size (the section opened) each chart is built, once", made.length === 2, `built ${made.length}`);
  const d = made.find(c => c.type === "doughnut") || { options: {} }, b = made.find(c => c.type === "bar") || { options: {} };
  ok("CHART BOX: at most two device pixels per CSS pixel (a 3× screen gets 2)", d.options.devicePixelRatio === 2 && b.options.devicePixelRatio === 2);
  ok("CHART BOX: below 768 px the doughnut's legend moves under the plot (it asked for the right)", d.options.plugins.legend.position === "bottom");
  const tk = ((b.options.scales || {}).x || {}).ticks || {};
  ok("CHART BOX: category labels never rotate, skip when crowded, and are cut at 18 characters",
     tk.maxRotation === 0 && tk.autoSkip === true && typeof tk.callback === "function"
     && tk.callback.call({ getLabelForValue: () => "Route R-001 · Earthworks and more" }, 0) === "Route R-001 · Ear…"
     && tk.callback.call({ getLabelForValue: () => "Short" }, 0) === "Short");
  // 14 Oct 2026 (the design check): every value axis from zero, short tick labels, and no bar fatter than 4.5 × the text
  const yv = ((b.options.scales || {}).y) || {}, bt = ((b.options.datasets || {}).bar) || {};
  ok("CHART BOX: the value axis starts at zero and reads 1.5 M / 250 k / 85 (the tooltip keeps the exact figure)",
     yv.beginAtZero === true && typeof (yv.ticks || {}).callback === "function"
     && yv.ticks.callback(1500000) === "1.5 M" && yv.ticks.callback(250000) === "250 k" && yv.ticks.callback(85) === "85" && yv.ticks.callback(25000000) === "25 M");
  ok("CHART BOX: a bar is never fatter than 4.5 × the chart's text (11 px text → 50 px)", bt.maxBarThickness === 50);
  ok("CHART BOX: the rule by width — a doughnut keeps its legend on the right only from 1024 px",
     w.__CHARTFIT.chartLegendPos("doughnut", 1100, "right") === "right" && w.__CHARTFIT.chartLegendPos("doughnut", 900, "right") === "bottom"
     && w.__CHARTFIT.chartLegendPos("bar", 700, "bottom") === "bottom" && w.__CHARTFIT.chartLegendPos("bar", 1400, "top") === "top");
  act(() => { root.unmount(); }); box.remove();
  w.Chart = RealChart; delete w.ResizeObserver;
  Object.defineProperty(w, "innerWidth", { value: vw0, configurable: true, writable: true });
  Object.defineProperty(w, "devicePixelRatio", { value: dpr0, configurable: true, writable: true });
}

async function infoTipDom(){
  const h = w.React.createElement;
  const tick = () => act(async () => { await new Promise(r => setTimeout(r, 30)); });
  const box = w.document.createElement("div"); w.document.body.appendChild(box);
  const outside = w.document.createElement("button"); outside.textContent = "elsewhere"; w.document.body.appendChild(outside);
  let sorted = 0;
  const root = w.ReactDOM.createRoot(box);
  act(() => { root.render(h("table", null, h("thead", null, h("tr", null,
    h("th", { onClick: () => { sorted++; } }, "Tonnes", h(w.InfoTip, { id: "dash.material", value: "Exactly 796 000 t" })),
    h("th", null, "Carbon", h(w.InfoTip, { id: "dash.carbon", value: ["Exactly 1 544.1 t CO₂e", ""] })))))); });
  const [bA, bB] = [...box.querySelectorAll("button.ibtn")];
  ok("INFO BOX: two closed 'i' buttons, named 'About: …', nothing open yet",
     !!bA && !!bB && bA.getAttribute("type") === "button" && bA.getAttribute("aria-label") === "About: Material in view"
     && bA.getAttribute("aria-expanded") === "false" && !w.document.querySelector(".info-pop"));
  click(bA); await tick();
  const pop = w.document.querySelector(".info-pop");
  ok("INFO BOX: a click opens it: a non-modal dialog labelled by its title, aria-expanded true, aria-controls pointing at it",
     !!pop && pop.getAttribute("role") === "dialog" && pop.getAttribute("aria-modal") === "false"
     && w.document.getElementById(pop.getAttribute("aria-labelledby")).textContent === "Material in view"
     && bA.getAttribute("aria-expanded") === "true" && bA.getAttribute("aria-controls") === pop.id);
  ok("INFO BOX: ...it carries the plain text, the exact figure (the old tooltip's), and both guide links",
     pop.textContent.includes("The planned quantity of every plan line in view") && pop.querySelector(".info-val").textContent === "Exactly 796 000 t"
     && pop.querySelector('a[href="/help/#3-1-filters-and-the-six-cards"]') && pop.querySelector('a[href="/help/technical/#t1-volume"]'));
  ok("INFO BOX: ...focus moves into it, and the click did not sort the column under it", w.document.activeElement === pop && sorted === 0, `sorted ${sorted}`);
  act(() => { w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  ok("INFO BOX: Esc closes it and gives focus back to the 'i'",
     !w.document.querySelector(".info-pop") && bA.getAttribute("aria-expanded") === "false" && w.document.activeElement === bA);
  click(bA); await tick(); click(bB); await tick();
  const pops = [...w.document.querySelectorAll(".info-pop")];
  ok("INFO BOX: one open at a time: opening the second closes the first",
     pops.length === 1 && pops[0].textContent.includes("Transport carbon") && bA.getAttribute("aria-expanded") === "false" && bB.getAttribute("aria-expanded") === "true"
     && pops[0].querySelectorAll(".info-val").length === 1 && pops[0].textContent.includes("Source: DESNZ greenhouse gas conversion factors, 2026")
     && pops[0].textContent.includes("How it is worked out"));
  act(() => { outside.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true })); });
  ok("INFO BOX: a mousedown anywhere else closes it", !w.document.querySelector(".info-pop") && bB.getAttribute("aria-expanded") === "false");
  click(bB); await tick(); click(bB); await tick();
  ok("INFO BOX: a second click on the same 'i' closes it", !w.document.querySelector(".info-pop"));
  const mm = w.matchMedia;
  w.matchMedia = (q) => ({ matches: q === "(max-width: 639px)", media: q, addListener(){}, removeListener(){}, addEventListener(){}, removeEventListener(){} });
  click(bA); await tick();
  ok("INFO BOX: below 640 px it opens as a bottom sheet (is-sheet, no coordinates of its own)",
     !!w.document.querySelector(".info-pop.is-sheet") && !w.document.querySelector(".info-pop").style.top);
  w.matchMedia = mm;
  act(() => { w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  act(() => { root.unmount(); }); box.remove(); outside.remove();

  // the carbon target strip: the transport part that used to be a hover title is in the info box
  const CTX = FIX("carbon_target.json");
  const box2 = w.document.createElement("div"); w.document.body.appendChild(box2);
  const root2 = w.ReactDOM.createRoot(box2);
  // NARROWED 25 Nov 2026 (the Dashboard rethink, B; Q10): the transport part is in the "i" of the section's fourth figure,
  // "Transport carbon, in view" (the strip is given the Dashboard's transport figures), not a "Transport in this target" box
  act(() => { root2.render(h(w.CarbonTargetStrip, { ct: CTX, err: false, onOpen(){}, transport: { t: 864.04, intensity: 1.8, loaded: 595.2, empty: 268.8 } })); });
  const bt = box2.querySelector('button[aria-label="About: Transport carbon, in view"]');
  if (bt) { click(bt); await tick(); }
  const p2 = w.document.querySelector(".info-pop");
  ok("INFO BOX: the carbon target's transport part (once a hover title) opens in its info box with the figure",
     !!bt && !!p2 && /Transport is \d[\d ,]*\.\d tCO2e of the approved plan as forecast/.test(p2.textContent)
     && /Exactly 864\.0 tCO2e on the routed lines in view, transport only/.test(p2.textContent)
     && !box2.querySelector(".ct-note[title]") && !box2.querySelector('button[aria-label="About: Transport in this target"]'), p2 ? p2.textContent.slice(0, 160) : "no panel");
  act(() => { w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  // 25 Nov 2026 (the Dashboard rethink, B; Q10): the all-in sentence (and the target's own line) is the title's "i"
  const bt2 = box2.querySelector('button[aria-label="About: Carbon target"]') || [...box2.querySelectorAll(".ct-h button")][0];
  if (bt2) { click(bt2); await tick(); }
  const p3 = w.document.querySelector(".info-pop");
  ok("⭐ INFO BOX: the carbon target's title 'i' carries the all-in sentence and the target line, and no 'card above'",
     !!bt2 && !!p3 && /All-in: making the material, transport and waste disposal, on the whole approved plan\. Target: /.test(p3.textContent)
     && !/card above/.test(box2.textContent + p3.textContent), p3 ? p3.textContent.slice(0, 200) : "no panel");
  act(() => { w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  act(() => { root2.unmount(); }); box2.remove();
}

// ---- 14 Oct 2026 (bundle G, W7): CLP monitoring in a real DOM — read on FIRST OPEN only, the month select re-reads, a
// failed read says so, an empty chart names its field. fetch is a stub answering with test_clp.py's fixture.
async function clpDom(){
  const CLPF = FIX("clp_monitoring.json");
  const calls = [];
  // the stub answers for the month that was asked (the server's month rides on the reply)
  const srv = { clp: (m) => reply(200, { ...CLPF, month: m }) };
  w.fetch = (url, opt) => {
    calls.push({ url: String(url), method: (opt && opt.method) || "GET" });
    if (String(url).startsWith("/api/clp/monitoring")) return srv.clp(+String(url).split("month=")[1]);
    return new Promise(() => {});
  };
  const el = w.document.createElement("div"); w.document.body.appendChild(el);
  const r = w.ReactDOM.createRoot(el);
  act(() => { r.render(w.React.createElement(w.ClpMonitoring, { months: metaMin.months })); });
  await settle(30);
  const _d = new Date(), thisMonth = Math.max(1, Math.min(metaMin.months.count, (_d.getFullYear() - metaMin.months.start_year) * 12 + _d.getMonth() + 1));
  ok("⭐ CLP DOM: a folded section reads NOTHING (a closed section costs nothing)", calls.length === 0 && !el.querySelector("details[data-clp]").open);
  const det = el.querySelector("details[data-clp]");
  await act(async () => { det.open = true; det.dispatchEvent(new w.Event("toggle")); await sleep(30); });
  // RE-PINNED 29 Oct 2026 (task 3c): eight cards — the holding areas' table (the fixture carries the chart)
  // NARROWED 11 Nov 2026 (card 4, John's yes): nine — the planned and recorded tonnes first
  ok("⭐ CLP DOM: opening it reads this month once, as a GET, and draws the nine cards, the planned and recorded tonnes first",
     calls.length === 1 && calls[0].url === `/api/clp/monitoring?month=${thisMonth}` && calls[0].method === "GET"
     && el.querySelectorAll('[data-clp-state="set"]').length === 9
     && (el.querySelector("[data-clp-chart]") || { getAttribute: () => "" }).getAttribute("data-clp-chart") === "recorded_tonnes", JSON.stringify(calls));
  ok("CLP DOM: the headlines are the server's words",
     CLPF.order.every(k => (el.querySelector(`[data-clp-head="${k}"]`) || {}).textContent === CLPF.charts[k].headline));
  await act(async () => { det.open = false; det.dispatchEvent(new w.Event("toggle")); await sleep(10); });
  await act(async () => { det.open = true; det.dispatchEvent(new w.Event("toggle")); await sleep(10); });
  ok("CLP DOM: folding and opening it again does not read again for the same month", calls.length === 1, JSON.stringify(calls));
  const other = thisMonth === 3 ? 4 : 3;
  const sel = el.querySelector('select[aria-label="CLP month"]');
  await act(async () => { Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set.call(sel, String(other));
    sel.dispatchEvent(new w.Event("change", { bubbles: true })); await sleep(30); });
  ok("⭐ CLP DOM: picking another month reads that month, and nothing else", calls.length === 2 && calls[1].url === `/api/clp/monitoring?month=${other}`, JSON.stringify(calls));
  srv.clp = () => reply(500, "boom");
  const third = other === 5 ? 6 : 5;
  await act(async () => { Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set.call(sel, String(third));
    sel.dispatchEvent(new w.Event("change", { bubbles: true })); await sleep(30); });
  ok("CLP DOM: a failed read says so in one line", !!el.querySelector('[data-clp-error="1"]') && el.querySelector('[data-clp-error="1"]').textContent === "The CLP figures did not load.");
  const E = JSON.parse(JSON.stringify(CLPF));
  E.charts.trips_avoided = { ...E.charts.trips_avoided, state: "empty", missing: "No decisions agreed yet: a planner sets them with the carbon target in the Carbon planner." };
  srv.clp = (m) => reply(200, { ...E, month: m });
  await act(async () => { Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set.call(sel, String(thisMonth));
    sel.dispatchEvent(new w.Event("change", { bubbles: true })); await sleep(30); });
  const tc = el.querySelector('[data-clp-chart="trips_avoided"]');
  ok("⭐ CLP DOM: an empty chart names what is missing and where, with no figure",
     !!tc && tc.getAttribute("data-clp-state") === "empty" && tc.textContent.includes("No decisions agreed yet: a planner sets them with the carbon target in the Carbon planner.")
     && !tc.querySelector("canvas") && !tc.querySelector("[data-clp-head]"));
  // W10: the pack buttons ask for this month's pack and name the file from the reply
  const made = [];
  const realCreate = w.URL.createObjectURL;
  w.URL.createObjectURL = () => "blob:x"; w.URL.revokeObjectURL = () => {};
  const realClick = w.HTMLAnchorElement.prototype.click;
  w.HTMLAnchorElement.prototype.click = function(){ made.push(this.download); };
  w.fetch = (url, opt) => {
    calls.push({ url: String(url), method: (opt && opt.method) || "GET" });
    if (String(url).startsWith("/api/clp/pack.pdf")) return Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(new w.Blob(["%PDF"])),
      headers: { get: (h) => h === "Content-Disposition" ? 'attachment; filename="wayscope-clp-pack-2026-10.pdf"' : null } });
    if (String(url).startsWith("/api/clp/pack.xlsx")) return reply(503, { detail: "openpyxl is not installed" });
    return new Promise(() => {});
  };
  const pdfBtn = [...el.querySelectorAll("[data-clp-pack] button")].find(b => b.textContent === "CLP pack (PDF)");
  calls.length = 0;
  await act(async () => { pdfBtn.click(); await sleep(30); });
  ok("⭐ CLP DOM (W10): the PDF button GETs this month's pack and saves it under the reply's file name",
     calls.length === 1 && calls[0].url === `/api/clp/pack.pdf?month=${thisMonth}` && made[0] === "wayscope-clp-pack-2026-10.pdf", JSON.stringify(calls) + " " + JSON.stringify(made));
  const xBtn = [...el.querySelectorAll("[data-clp-pack] button")].find(b => b.textContent === "CLP pack (XLSX)");
  await act(async () => { xBtn.click(); await sleep(30); });
  // NARROWED 22 Oct 2026 (claude/error-words): "what did not happen." + the server's sentence as a sentence (capital, full stop)
  ok("CLP DOM (W10): a refused pack says why, in words",
     !!el.querySelector('[data-clp-pack-error="1"]') && el.querySelector('[data-clp-pack-error="1"]').textContent === "The CLP pack could not be made. Openpyxl is not installed.");
  w.HTMLAnchorElement.prototype.click = realClick; w.URL.createObjectURL = realCreate;
  act(() => { r.unmount(); }); el.remove();
  // ---- 11 Nov 2026 (D-F6, John's yes): leaving the Dashboard and coming back keeps the fold open, on its month, scrolled to
  {
    const FOLD = w.CLP_FOLD || {}, left = { open: FOLD.open, month: FOLD.month };
    ok("🔴 D-F6: the fold remembers it was open, and the month picked, when it is unmounted (leaving the Dashboard)",
       left.open === true && left.month === thisMonth, JSON.stringify(left));
    const scrolled = []; const realSIV = w.Element.prototype.scrollIntoView;
    w.Element.prototype.scrollIntoView = function(o){ scrolled.push([this.getAttribute("data-clp"), o && o.block]); };
    const realRAF = w.requestAnimationFrame; w.requestAnimationFrame = (f) => { f(); return 0; };
    calls.length = 0;
    w.fetch = (url, opt) => { calls.push({ url: String(url), method: (opt && opt.method) || "GET" });
      return String(url).startsWith("/api/clp/monitoring") ? reply(200, { ...CLPF, month: +String(url).split("month=")[1] }) : new Promise(() => {}); };
    const el2 = w.document.createElement("div"); w.document.body.appendChild(el2);
    const r2 = w.ReactDOM.createRoot(el2);
    act(() => { r2.render(w.React.createElement(w.ClpMonitoring, { months: metaMin.months })); });
    await settle(30);
    ok("🔴 D-F6: coming back, it opens on the same month and reads it again (a week typed in between shows)",
       el2.querySelector("details[data-clp]").open && el2.querySelector('select[aria-label="CLP month"]').value === String(thisMonth)
       && calls.length === 1 && calls[0].url === `/api/clp/monitoring?month=${thisMonth}`, JSON.stringify(calls));
    ok("🔴 D-F6: ...and scrolls back to the fold once, top first, after its figures are in",
       JSON.stringify(scrolled) === JSON.stringify([["1", "start"]]), JSON.stringify(scrolled));
    act(() => { r2.unmount(); }); el2.remove();
    FOLD.open = false; FOLD.month = null;
    const el3 = w.document.createElement("div"); w.document.body.appendChild(el3);
    const r3 = w.ReactDOM.createRoot(el3); calls.length = 0; scrolled.length = 0;
    act(() => { r3.render(w.React.createElement(w.ClpMonitoring, { months: metaMin.months })); });
    await settle(30);
    ok("D-F6: cleared (as sign-out does), it starts closed, reads nothing and does not scroll",
       !el3.querySelector("details[data-clp]").open && calls.length === 0 && scrolled.length === 0);
    act(() => { r3.unmount(); }); el3.remove();
    w.Element.prototype.scrollIntoView = realSIV; w.requestAnimationFrame = realRAF;
  }
}

// ---- 16 Oct 2026 (S7): the Simulation section in a real DOM ----------------------------------------------------------
// What the static harnesses cannot see: the read on FIRST OPEN (with the routes' lines once), folding and opening again,
// Play / Pause / Restart / Jump moving the clock, a scenario change reading the day again (no lines, the scenario as
// query parameters, a GET), a scenario the server refuses (its words shown, the inputs put back), one the screen
// refuses itself, Back to the scheme's figures, and the phone (the table only). fetch is a stub answering the fixture
// test_sim.py writes (the example's day with the pour). jsdom draws no map (no Mapbox here); two points a leg stand in
// for each route's line so the drawing's counts can run.
async function simDom(){
  const SIM = FIX("sim_day.json");
  const withLines = (d) => ({ ...d, legs: Object.fromEntries(Object.entries(d.legs).map(([k, v]) => [k, { ...v, coords: [[-1, 52], [-0.9, 52.1]],
    cum: [0, 13000], len_m: 13000, parts: [[0, 13000, 13000 / (v.minutes || 30), null, 0, v.minutes || 30]], plan_minutes: v.minutes || 30 }])) });
  const calls = [];
  const srv = { day: (url) => reply(200, url.includes("legs=1") ? withLines(SIM) : SIM) };
  w.fetch = (url, opt) => {
    calls.push({ url: String(url), method: (opt && opt.method) || "GET" });
    if (String(url).startsWith("/api/sim/day")) return srv.day(String(url));
    // 9 Nov 2026 (claude/ui-fix-sim-stock): the page asks which month is the busiest before its first day; none approved here,
    // so it opens on this month as before (the busiest-month opening itself is asserted in ui_fix_simstock / test_ui_simstock)
    if (String(url).startsWith("/api/sim/busiest-month")) return reply(200, { busiest: null });
    return new Promise(() => {});
  };
  const simCalls = () => calls.filter(c => c.url.startsWith("/api/sim/day"));
  const _d = new Date(), thisMonth = Math.max(1, Math.min(metaMin.months.count, (_d.getFullYear() - metaMin.months.start_year) * 12 + _d.getMonth() + 1));
  const mount = (props) => { const el = w.document.createElement("div"); w.document.body.appendChild(el); const r = w.ReactDOM.createRoot(el);
    // RE-PINNED 29 Oct 2026 (the Simulation's own page): SimulationPage, read on mount; no fold any more
    act(() => { r.render(w.React.createElement(w.SimulationPage, props)); }); return { el, done: () => { act(() => { r.unmount(); }); el.remove(); } }; };
  const hm = (x) => { const r = Math.round(x); return String(Math.floor(r / 60)).padStart(2, "0") + ":" + String(r % 60).padStart(2, "0"); };
  const g7 = SIM.gates.find(g => g.gate_id === "G007"), g1 = SIM.gates.find(g => g.gate_id === "G001");

  const m = mount({ meta: metaMin, months: metaMin.months });
  for (let i = 0; i < 40 && !calls.some(c => c.url.startsWith("/api/sim/day")); i++) await settle(50);   // 9 Nov 2026: one extra read first (the busiest month), then the day
  await settle(60);
  ok("⭐ SIM DOM: the page reads this month's day ONCE on mount, as a GET, with the routes' lines (legs=1); it is a page, not a fold",
     simCalls().length === 1 && simCalls()[0].url === `/api/sim/day?month=${thisMonth}&legs=1` && simCalls()[0].method === "GET"
     && !m.el.querySelector("details[data-sim]") && !!m.el.querySelector('[data-page="simulation"][data-sim="1"]'), JSON.stringify(calls));
  ok("SIM DOM: the page's header, the one tag and the i box (no chips)",
     (m.el.querySelector('[data-guide="page-header"] h2') || {}).textContent === "Simulation" && (m.el.querySelector('[data-sim-tag]') || {}).textContent === "Planning view · not a record"   /* NARROWED 1 Dec 2026 (L4 T33, G5 card 33d) */
     && !!m.el.querySelector('button[aria-label="About: Simulation"]') && !m.el.querySelector(".sim-chip"));
  const lead = (m.el.querySelector("[data-sim-lead]") || {}).textContent || "";
  ok("⭐ SIM DOM: the day is drawn from the reply: the figures line, eleven gate rows, the three checks all ticked on one line",
     m.el.querySelector('[data-sim-state="set"]') && lead.startsWith("Sep 2026 · an average working day · 312 loads, 22 of them mixers")   /* NARROWED 3 Dec 2026 (L4 G8 card 62a): the arrivals and "spread evenly" in the "i" */
     && !lead.includes("646 arrivals") && !lead.includes("spread evenly") && !!m.el.querySelector('[data-sim-lead] button[data-info="sim.day"]')
     && m.el.querySelectorAll("[data-sim-table] tr[data-sim-gate]").length === 11
     && [...m.el.querySelectorAll("[data-sim-checks] .sim-ok")].length === 3 && !m.el.querySelector("[data-sim-checks] .sim-bad")
     && m.el.querySelector("[data-sim-checks]").getAttribute("data-sim-checks-ok") === "3/3" && m.el.querySelector("[data-sim-checks]").textContent.includes("Checks: the day adds up (3 of 3)"), lead);
  const hb = m.el.querySelector('[data-sim-table] tr[data-sim-gate="G007"]');
  // RE-PINNED 29 Oct 2026 (card 9): ten short columns, one figure a cell — "84 %", "longest 56", the bottleneck time; no inputs in the row
  ok("SIM DOM: Harborough's row carries the server's figures: 101 arrivals, 84 %, the bottleneck, 12 waiting at 12:38, 1776 minutes lost, longest 56; read-only",
     !!hb && hb.textContent.includes("101") && hb.textContent.includes("84 %") && hb.textContent.includes(`bottleneck ${hm(g7.bottleneck_at)}`) && hb.textContent.includes("at 12:38")
     && hb.textContent.includes("1,776") /* NARROWED 2 Dec 2026 (L4 T40 finding 7): minutes lost through grp */ && hb.textContent.includes("longest 56") && !hb.querySelector("input") && hb.querySelectorAll("td").length === 10, hb && hb.textContent);
  ok("SIM DOM: the timeline marks Harborough's bottleneck in words", (m.el.querySelector('[data-sim-tl-gate="G007"]') || {}).textContent && m.el.querySelector('[data-sim-tl-gate="G007"]').textContent.includes("bottleneck from"));
  await settle(350);
  ok("SIM DOM: with the day on screen nothing is read again (one read)", simCalls().length === 1, JSON.stringify(simCalls()));

  // the clock. The test drives the animation frames itself (jsdom's own frames race React's act and made this flaky):
  // a frame every 100 ms of page time; 05:30–17:30 plays in 60 s at 1×, so one second of frames is 12 minutes of the day
  const clock = () => m.el.querySelector("[data-sim-clock]").textContent;
  const play = () => m.el.querySelector("[data-sim-play]");
  const realRaf = w.requestAnimationFrame, realCaf = w.cancelAnimationFrame, queued = new Map();
  let rafId = 0, pageMs = 1000;
  w.requestAnimationFrame = (cb) => { queued.set(++rafId, cb); return rafId; };
  w.cancelAnimationFrame = (id) => { queued.delete(id); };
  const frames = (n) => act(() => { for (let i = 0; i < n; i++){ const due = [...queued.values()]; queued.clear(); pageMs += 100; due.forEach(cb => cb(pageMs)); } });
  // RE-PINNED 9 Nov 2026 (finding 9): the clock opens at the day's busiest point (12:38 on this day: Harborough's 12 waiting), not at the first lorry
  ok("SIM DOM: the clock opens at the day's busiest point (12:38) and the button says Play", clock() === "12:38" && play().textContent === "Play", clock());
  await act(async () => { play().click(); });
  frames(11);
  const ran = clock();
  ok("⭐ SIM DOM: Play moves the clock — one second of frames is 12 minutes of the day (12:38 → 12:50) — and the button says Pause",
     ran === "12:50" && play().textContent === "Pause", ran);
  await act(async () => { play().click(); });
  const held = clock();
  frames(10);
  ok("SIM DOM: Pause holds the clock (no frame is asked for while paused)", clock() === held && held === "12:50" && play().textContent === "Play" && queued.size === 0, held + " " + clock());
  const twoX = m.el.querySelector('select[aria-label="Playback speed"]');
  await act(async () => { Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set.call(twoX, "2"); twoX.dispatchEvent(new w.Event("change", { bubbles: true })); });
  await act(async () => { play().click(); });
  frames(11);
  ok("SIM DOM: at 2× one second of frames is 24 minutes (12:50 → 13:14)", clock() === "13:14", clock());
  // RE-PINNED 29 Oct 2026 (the page): there is no fold to close; while it plays one frame is always queued, and Pause empties the queue
  ok("SIM DOM: while it plays a frame is always queued (the loop is alive)", play().textContent === "Pause" && queued.size === 1, String(queued.size));
  await act(async () => { play().click(); });
  frames(10);
  ok("SIM DOM: Pause holds the clock at 13:14 and asks for no frame", play().textContent === "Play" && clock() === "13:14" && queued.size === 0, clock());
  w.requestAnimationFrame = realRaf; w.cancelAnimationFrame = realCaf;
  const restart = byText(m.el, "button", "Restart");
  await act(async () => { restart.click(); await sleep(20); });
  ok("SIM DOM: Restart puts the clock back to 05:30", clock() === "05:30");
  const jump = m.el.querySelector('input[type=range][aria-label="Jump to a time of day"]');
  await setVal(jump, String(12 * 60 + 40));
  await settle(20);
  const g7now = m.el.querySelector('[data-sim-now-gate="G007"]');
  ok("⭐ SIM DOM: Jump to 12:40 — the clock reads 12:40 and Harborough has lorries waiting in Gates now",
     // NARROWED 3 Dec 2026 (L4 G8 card 62a): the row's shape says lorries wait (a diamond), the Waiting cell the count
     clock() === "12:40" && !!g7now && g7now.className.includes("sim-q") && !!g7now.querySelector('[data-row-status="warn"]')
     && +g7now.querySelectorAll("td")[1].textContent > 0, g7now && g7now.textContent);

  // a scenario: the pour switched on reads the day again, without the lines, with the pour as query parameters
  const pourBox = [...m.el.querySelectorAll("[data-sim-scenario] label.sim-check")].find(l => /Concrete pour/.test(l.textContent)).querySelector("input");
  await act(async () => { pourBox.click(); await sleep(450); });
  const c2 = simCalls()[simCalls().length - 1];
  ok("⭐ SIM DOM: switching the pour on reads the day again after a pause: no lines, the pour's gate, start, m³ and rate, a GET",
     simCalls().length === 2 && !c2.url.includes("legs=1") && c2.url.includes("pour_gate=G007") && c2.url.includes("pour_start=10%3A00")
     && c2.url.includes("pour_m3=160") && c2.url.includes("pour_rate=60") && c2.method === "GET", JSON.stringify(simCalls()));
  ok("SIM DOM fix: the pour's gate list is the server's working sites (four compounds) and the tick took the server's default",
     [...m.el.querySelectorAll('select[aria-label="Pour gate"] option')].map(o => o.value).join(",") === SIM.pour_gates.map(x => x.gate_id).join(",")
     && SIM.pour_default === "G007" && m.el.querySelector('select[aria-label="Pour gate"]').value === "G007");
  // the server refuses a pour past midnight: its words, the start put back, the last good day kept
  srv.day = () => reply(400, { detail: "That pour would run past midnight (last mixer at 25:38); the simulation shows one day." });
  const start = m.el.querySelector('input[aria-label="Pour starts at"]');
  await setVal(start, "23:00");
  await settle(450);
  const msg = m.el.querySelector(".sim-msg");
  ok("⭐ SIM DOM: a refused scenario shows the server's words and puts the input back; the day on screen stays",
     !!msg && msg.textContent === "That pour would run past midnight (last mixer at 25:38); the simulation shows one day."
     && m.el.querySelector('input[aria-label="Pour starts at"]').value === "10:00" && m.el.querySelectorAll("[data-sim-table] tr[data-sim-gate]").length === 11,
     msg && msg.textContent);
  srv.day = (url) => reply(200, url.includes("legs=1") ? withLines(SIM) : SIM);
  const nBefore = simCalls().length;
  await settle(400);
  ok("SIM DOM: the scenario put back is the one on screen: nothing read again", simCalls().length === nBefore, JSON.stringify(simCalls().slice(nBefore)));
  // RE-PINNED 29 Oct 2026 (card 9): the hours and check-in are typed on the Hours and check-in card — a gate drop-down, open from / to,
  // check-in, Apply; the table is read-only. A window past midnight: refused on the screen, nothing read
  const gateSel = m.el.querySelector('select[aria-label="Gate to change"]');
  const setSel = (sel, v) => act(async () => { Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set.call(sel, v); sel.dispatchEvent(new w.Event("change", { bubbles: true })); await sleep(20); });
  await setSel(gateSel, "G001");
  const closes = m.el.querySelector('[data-sim-hours-card] input[aria-label="Closes at"]');
  await setVal(closes, "06:00");
  await act(async () => { byText(m.el, "button", "Apply").click(); });
  await settle(400);
  ok("⭐ SIM DOM: a gate closing before it opens is refused on the screen in words (D93), and nothing is read",
     simCalls().length === nBefore && (m.el.querySelector(".sim-msg") || {}).textContent === `${g1.location_name}, ${g1.gate_name}: the gate must close after it opens; a window past midnight is not simulated.`,
     (m.el.querySelector(".sim-msg") || {}).textContent);
  await setSel(gateSel, "G012");
  const ci = m.el.querySelector('[data-sim-hours-card] input[aria-label="Check-in minutes a lorry"]');
  await setVal(ci, "20");
  await act(async () => { byText(m.el, "button", "Apply").click(); });
  await settle(450);
  const c3 = simCalls()[simCalls().length - 1];
  ok("SIM DOM: a check-in applied for one gate reads the day again with it (check_in=G012=20) and that gate's hours, the pour still on",
     simCalls().length === nBefore + 1 && c3.url.includes("check_in=G012%3D20") && c3.url.includes("hours=G012%3D") && c3.url.includes("pour_gate=G007"), JSON.stringify(c3));
  const back = byText(m.el, "button", "Back to the scheme's figures");
  await act(async () => { back.click(); });
  await settle(450);
  const c4 = simCalls()[simCalls().length - 1];
  ok("⭐ SIM DOM: Back to the scheme's figures reads the plain month again (no scenario, no lines); every call was a GET",
     c4.url === `/api/sim/day?month=${thisMonth}` && calls.every(c => c.method === "GET"), JSON.stringify(c4));
  // 28 Oct 2026 (simulation v2): the scale switch — Week reads the week once (scale=week&week=commit), without the lines
  {
    const n0 = simCalls().length;
    const wk = [...m.el.querySelectorAll('[data-sim-scale] button')].find(b => b.textContent === "Week");
    ok("SIM DOM V2: the scale switch renders Month · Week · Day with Month pressed; no Site select on a day with no site",
       !!wk && !!m.el.querySelector('[data-sim-scale="month"]') && (m.el.querySelector('[data-sim-scale] button[aria-pressed="true"]') || {}).textContent === "Month" && !m.el.querySelector('[data-sim-site]'));
    await act(async () => { wk.click(); });
    await settle(450);
    const c5 = simCalls()[simCalls().length - 1];
    ok("⭐ SIM DOM V2: pressing Week reads the week once (scale=week&week=commit, the month's lines kept, no legs) and a Week select appears",
       simCalls().length === n0 + 1 && c5.url === `/api/sim/day?month=${thisMonth}&scale=week&week=commit` && !!m.el.querySelector('select[aria-label="Simulation week"]'), JSON.stringify(c5));
  }
  m.done();

  // the phone: the cards only, no lines asked for, no player, nothing to type (RE-PINNED 29 Oct 2026: read on mount, one card a gate,
  // the small gates folded under "more gates", the scale and month controls on the page)
  calls.length = 0;
  const p = mount({ meta: metaMin, months: metaMin.months, phone: true });
  for (let i = 0; i < 40 && !calls.some(c => c.url.startsWith("/api/sim/day")); i++) await settle(50);   // after the busiest-month read
  await settle(60);
  ok("⭐ SIM DOM: on a phone the day is read without the lines; one card a gate, read-only, with the one-line note",
     // NARROWED 3 Dec 2026 (L4 G8 card 62b): the caveat at the foot; the busiest hour left the cards for the strip; "up to N at HH:MM"
     simCalls().length === 1 && simCalls()[0].url === `/api/sim/day?month=${thisMonth}` && !!p.el.querySelector('[data-sim-phone="1"]')
     && p.el.querySelector('[data-sim-phone="1"]').textContent === "A planning view, not a record." 
     && !p.el.querySelector("[data-sim-player]") && p.el.querySelectorAll("[data-sim-table] li[data-sim-gate]").length === 11
     && !p.el.querySelector('li[data-sim-gate] [data-sim-busy]') && (p.el.querySelector('li[data-sim-gate="G007"] [data-sim-pwait]') || {}).textContent === "up to 12 at 12:38"
     && !p.el.querySelector("[data-sim-table] input") && !p.el.querySelector("[data-sim-scenario]")
     && !!p.el.querySelector("[data-sim-scale]") && !!p.el.querySelector('select[aria-label="Simulation month"]')
     // the fold shows only when a gate has fewer than 5 lorries a day (none in the fixture)
     && !!p.el.querySelector("details.sim-pmore") === SIM.gates.some(g => g.arrivals < 5));
  p.done();
}

// ---- 17 Oct 2026: the Simulation on the BIG SCREEN (SimWall, the sixth section) in a real DOM --------------------------
// What the static harnesses cannot see: no read while the section is hidden; the plain month (no pour) read once with the
// lines; the day played ONCE a pass in Rotate (then its last picture held), started again at the first lorry each pass,
// looped in One section after the hold; paused while hidden; read again on the 5-minute refresh without restarting; a new
// month read and started at its first lorry; no scenario control and no table on the TV. The month rule (simWallMonth):
// the display's choice, else this month, else the next month with approved lines, else the last one before. Frames are
// driven by the test (a frame every 100 ms of page time; a day = 60 s at 1×, so one second of frames is 12 minutes).
async function simWallDom(){
  const SIM = FIX("sim_day.json");
  const withLines = (d) => ({ ...d, legs: Object.fromEntries(Object.entries(d.legs).map(([k, v]) => [k, { ...v, coords: [[-1, 52], [-0.9, 52.1]],
    cum: [0, 13000], len_m: 13000, parts: [[0, 13000, 13000 / (v.minutes || 30), null, 0, v.minutes || 30]], plan_minutes: v.minutes || 30 }])) });
  const calls = [];
  w.fetch = (url, opt) => {
    calls.push({ url: String(url), method: (opt && opt.method) || "GET" });
    if (String(url).startsWith("/api/sim/day")) { const m = +((/month=(\d+)/.exec(String(url)) || [])[1]); return reply(200, { ...withLines(SIM), month: m, label: m === 9 ? "Sep 2026" : "Oct 2026" }); }
    return new Promise(() => {});
  };
  const swm = w.eval("simWallMonth"), months = metaMin.months;
  const _d = new Date(), thisMonth = Math.max(1, Math.min(months.count, (_d.getFullYear() - months.start_year) * 12 + _d.getMonth() + 1));
  ok("⭐ SIM WALL DOM: the month rule — the display's choice; else this month; else the next month with approved lines; else the last before",
     swm("9", months, []) === 9 && swm("", months, [thisMonth, thisMonth + 2]) === thisMonth && swm("", months, [thisMonth - 3, thisMonth + 2, thisMonth + 5]) === thisMonth + 2
     && swm("", months, [thisMonth - 3, thisMonth - 1]) === thisMonth - 1 && swm("", months, []) === thisMonth && swm("99", months, [thisMonth]) === thisMonth);
  const realRaf = w.requestAnimationFrame, realCaf = w.cancelAnimationFrame, queued = new Map();
  let rafId = 0, pageMs = 1000;
  w.requestAnimationFrame = (cb) => { queued.set(++rafId, cb); return rafId; };
  w.cancelAnimationFrame = (id) => { queued.delete(id); };
  const frames = (n) => act(() => { for (let i = 0; i < n; i++){ const due = [...queued.values()]; queued.clear(); pageMs += 100; due.forEach(cb => cb(pageMs)); } });
  const el = w.document.createElement("div"); w.document.body.appendChild(el);
  const root = w.ReactDOM.createRoot(el);
  const draw = (props) => act(() => { root.render(w.React.createElement(w.SimWall, { meta: metaMin, month: 9, show: false, pass: 0, loop: false, fill: true, tick: 0, ...props })); });
  const clock = () => (el.querySelector("[data-sim-wall-clock]") || {}).textContent;
  draw({});
  await settle(30);
  ok("⭐ SIM WALL DOM: a hidden section reads nothing", calls.length === 0 && !el.querySelector('[data-sim-wall="1"]'));
  draw({ show: true });
  await settle(40);
  ok("⭐ SIM WALL DOM: shown, it reads the plain month once with the lines — no pour, no scenario — as a GET",
     calls.length === 1 && calls[0].url === "/api/sim/day?month=9&legs=1" && calls[0].method === "GET", JSON.stringify(calls));
  const sub = (el.querySelector("[data-sim-wall-sub]") || {}).textContent || "";
  // RELABELLED 17 Oct 2026 (the review): it says the default gate hours now, never 'stood in'
  ok("⭐ SIM WALL DOM: the TV shows the map, the clock at the first lorry, Gates now and the timeline; it says no pour and the default gate hours",
     !!el.querySelector('[data-sim-wall="1"] .sim-map') && clock() === "05:30" && !!el.querySelector("[data-sim-timeline]") && el.querySelectorAll("[data-sim-now-gate]").length === 8
     // NARROWED 17 Oct 2026: the example's 07:00–17:00 is the scheme's default gate hours in test_sim's fixture, said so
     && sub.includes("Sep 2026, an average working day: 312 loads · no pour · gates open 07:00–17:00 (the default: no open hours typed)")
     && !sub.includes("stood in")
     && el.textContent.includes("Staff only · never on the public map") && el.textContent.includes("Planning view, not a record of what happened"), sub);
  ok("🔴 SIM WALL DOM: no scenario control and no table on the TV (nobody touches it): no input, select, scenario card or busiest-hour table",
     el.querySelectorAll("input,select,textarea,button").length === 0 && !el.querySelector("[data-sim-scenario]") && !el.querySelector("[data-sim-table]"));
  frames(11);
  ok("SIM WALL DOM: it plays at 1×: one second of frames is 12 minutes (05:30 → 05:42)", clock() === "05:42", clock());
  frames(700);
  ok("⭐ SIM WALL DOM: in Rotate the day plays ONCE and holds its last picture: 17:30, and no frame asked for after it",
     clock() === "17:30" && queued.size === 0, clock() + " " + queued.size);
  draw({ show: true, pass: 1 });
  await settle(10);
  ok("⭐ SIM WALL DOM: the next pass starts the day again at the first lorry (05:30) and plays", clock() === "05:30" && queued.size === 1, clock());
  frames(11);
  draw({ show: false, pass: 1 });
  frames(20);
  const hiddenAt = clock();
  ok("SIM WALL DOM: hidden, it stops playing (no frame asked for) and reads nothing", queued.size === 0 && hiddenAt === "05:42" && calls.length === 1, hiddenAt);
  draw({ show: true, pass: 1, loop: true });
  await settle(10);
  frames(11);
  ok("SIM WALL DOM: shown again on the same month and refresh it reads nothing more and carries on", calls.length === 1 && clock() === "05:54", clock());
  // from 05:54 the day's end (17:30) is 696 minutes = 58 s = 580 frames away; then the last picture holds 5 s (50 frames)
  frames(600);
  const atEnd = clock();
  frames(40);
  ok("⭐ SIM WALL DOM: in One section it loops: the day's last picture is held 5 s, then the day starts again at the first lorry",
     atEnd === "17:30" && /^05:[34]\d$/.test(clock()), atEnd + " → " + clock());
  const beforeRefresh = clock();
  draw({ show: true, pass: 1, loop: true, tick: 1 });
  await settle(30);
  ok("SIM WALL DOM: the 5-minute refresh reads the day again without restarting the clock",
     calls.length === 2 && calls[1].url === "/api/sim/day?month=9&legs=1" && clock() === beforeRefresh, JSON.stringify(calls.slice(1)) + " " + beforeRefresh + " " + clock());
  frames(30);
  draw({ show: true, pass: 1, loop: true, tick: 1, month: 10 });
  await settle(30);
  ok("SIM WALL DOM: a new month on this display is read and starts at its first lorry",
     calls.length === 3 && calls[2].url === "/api/sim/day?month=10&legs=1" && clock() === "05:30" && (el.querySelector("[data-sim-wall-sub]") || {}).textContent.startsWith("Oct 2026"));
  act(() => { root.unmount(); }); el.remove();
  w.requestAnimationFrame = realRaf; w.cancelAnimationFrame = realCaf;
}

async function gateArrivalsDom(){
  const GA = FIX("gate_arrivals.json"), CTX = FIX("carbon_target.json"), CL = FIX("cost_lines.json");
  const calls = [];
  const srv = { gates: () => reply(500, "boom") };
  w.fetch = (url, opt) => {
    const method = (opt && opt.method) || "GET";
    calls.push({ url: String(url), method });
    if (url === "/api/carbon/target") return reply(200, CTX);
    if (String(url).startsWith("/api/gates/arrivals")) return srv.gates();
    return new Promise(() => {});
  };
  const dMeta = { ...metaMin, routes: [], vehicles: ["Rigid 8-wheeler (32t)"],
    factors: { ...metaMin.factors, vehicle_payload_t: { "Rigid 8-wheeler (32t)": 20 } } };
  const mount = (C, props) => { const el = w.document.createElement("div"); w.document.body.appendChild(el); const r = w.ReactDOM.createRoot(el);
    act(() => { r.render(w.React.createElement(C, props)); }); return { el, done: () => { act(() => { r.unmount(); }); el.remove(); } }; };
  const gaCalls = () => calls.filter(c => c.url.startsWith("/api/gates/arrivals"));
  // today's month, the panel's default, worked out the same way (clamped to the 24-month horizon of metaMin)
  const _d = new Date(), thisMonth = Math.max(1, Math.min(dMeta.months.count, (_d.getFullYear() - dMeta.months.start_year) * 12 + _d.getMonth() + 1));

  // (1) the read fails
  const d1 = mount(w.Dashboard, { meta: dMeta, initialData: CL });
  await settle(50);
  const e1 = d1.el.querySelector('[data-gate-arrivals="error"]');
  ok("⭐ GATE DOM: the panel's own read fails: one line says so, the carbon strip and the programme figures stay",
     // NARROWED 24 Nov 2026 (the Dashboard rethink, A1): the programme figures are read by their first card's name
     !!e1 && e1.textContent === "The gate arrivals did not load." && d1.el.textContent.includes("Material in view")
     && !!d1.el.querySelector('[data-carbon-target="set"]') && !d1.el.querySelector("[data-ga-gate]"));
  ok("GATE DOM: ...it asked for this month, once, as a GET",
     gaCalls().length === 1 && gaCalls()[0].url === `/api/gates/arrivals?month=${thisMonth}` && gaCalls()[0].method === "GET");
  // 17 Oct 2026 (D114): the Dashboard opens on THIS month ± 6, clamped to the horizon — not on every month
  {
    const fromSel = d1.el.querySelector('select[aria-label="From month"]'), toSel = d1.el.querySelector('select[aria-label="To month"]');
    const lo = Math.max(1, thisMonth - 6), hi = Math.min(dMeta.months.count, thisMonth + 6);
    const rbtn = () => d1.el.querySelector("button.dash-range-btn");
    ok("⭐ D114 DOM: the Dashboard opens on this month ± 6 (From and To), clamped to the horizon — was every month",
       !!fromSel && !!toSel && +fromSel.value === lo && +toSel.value === hi && !(lo === 1 && hi === dMeta.months.count),
       `${fromSel && fromSel.value}–${toSel && toSel.value} for ${lo}–${hi}`);
    ok("D114 DOM: ...a 'Whole programme' button beside the range", !!rbtn() && rbtn().textContent === "Whole programme");
    click(rbtn());
    ok("⭐ D114 DOM: 'Whole programme' sets every month of the horizon, and the button turns into 'This month ± 6'",
       +d1.el.querySelector('select[aria-label="From month"]').value === 1
       && +d1.el.querySelector('select[aria-label="To month"]').value === dMeta.months.count && rbtn().textContent === "This month ± 6");
    click(rbtn());
    ok("D114 DOM: ...and 'This month ± 6' brings the default back",
       +d1.el.querySelector('select[aria-label="From month"]').value === lo && +d1.el.querySelector('select[aria-label="To month"]').value === hi
       && rbtn().textContent === "Whole programme");
  }
  d1.done();

  // 17 Oct 2026 (D114 fix): the LIVE path. Mounted with initialData (above) the Dashboard never reads its own lines, so the
  // D114 checks passed while live opened on every month: its first read of /api/costing/lines widened From / To to the
  // lines' own months. Here nothing is handed in, the page reads its lines itself, and the lines' months are built from
  // today's month so the check cannot age.
  {
    const N = dMeta.months.count, lo = Math.max(1, thisMonth - 6), hi = Math.min(N, thisMonth + 6);
    const shift = (ms, status) => ({ ...CL, lines: CL.lines.map((l, i) => ({ ...l, month_index: ms[i % ms.length], ...(status ? { status } : {}) })) });
    // live's shape: approved lines in EVERY month of the horizon (the four-year demo has lines in all 60)
    const everyMonth = { ...CL, lines: Array.from({ length: N }, (_, k) => ({ ...CL.lines[k % CL.lines.length], status: "Approved", month_index: k + 1 })) };
    const inside = [Math.max(lo, thisMonth - 1), thisMonth, Math.min(hi, thisMonth + 1)];   // inside the window, narrower than it
    const baseFetch = w.fetch;
    const openLive = async (lines) => {
      const reads = [];
      w.fetch = (url, opt) => {
        if (String(url).startsWith("/api/costing/lines")) { reads.push(String(url)); return reply(200, lines); }
        return baseFetch(url, opt);
      };
      const m = mount(w.Dashboard, { meta: dMeta });
      await settle(80);
      const fs_ = m.el.querySelector('select[aria-label="From month"]'), ts_ = m.el.querySelector('select[aria-label="To month"]');
      const out = { f: fs_ ? +fs_.value : null, t: ts_ ? +ts_.value : null, reads };
      m.done(); w.fetch = baseFetch;
      return out;
    };
    const e = await openLive(everyMonth);
    ok("⭐ D114 LIVE PATH: mounted WITHOUT initialData, with approved lines in EVERY month (live's shape), the Dashboard reads "
       + "its own lines and STILL opens on this month ± 6 — the old first read widened it to every month, what live showed",
       e.reads.length === 1 && e.reads[0] === "/api/costing/lines?status=All" && e.f === lo && e.t === hi,
       `${e.f}–${e.t} for ${lo}–${hi}; reads ${e.reads}`);
    const a = await openLive(shift(inside));
    ok("D114 LIVE PATH: ...and with every line inside the window it keeps the whole window (it does not narrow to the lines)",
       a.reads.length === 1 && a.f === lo && a.t === hi, `${a.f}–${a.t} for ${lo}–${hi}`);
    // the fallback, on whichever side(s) of the window the horizon leaves room for today (at least one always)
    const sides = [];
    if (lo > 2) sides.push({ name: "finished", ms: [1, 2] });
    if (hi + 2 <= N) sides.push({ name: "not started yet", ms: [hi + 1, hi + 2] });
    const fell = [];
    for (const s of sides) { const r = await openLive(shift(s.ms, "Approved")); fell.push({ s, r }); }
    ok("D114 LIVE PATH: ...and when not one approved line falls inside the window it opens on the months that have lines, "
       + "never on a window with none (a programme finished / not started yet, each side the horizon allows today)",
       sides.length >= 1 && fell.every(({ s, r }) => r.f === s.ms[0] && r.t === s.ms[1]),
       fell.map(({ s, r }) => `${s.name}: ${r.f}–${r.t} for ${s.ms}`).join("; "));
    // the page opens on Approved: Pending lines inside the window do not hold it there when every approved line is outside
    const apOut = sides[0].ms;
    const mixed = { ...CL, lines: CL.lines.map((l, i) => l.status === "Approved" ? { ...l, month_index: apOut[i % 2] } : { ...l, month_index: thisMonth }) };
    const p = await openLive(mixed);
    ok("D114 LIVE PATH: ...the lines counted are the Approved ones (the status the page opens on): Pending lines this month "
       + "do not keep a window whose approved lines are all outside it",
       CL.lines.some(l => l.status === "Pending") && p.f === apOut[0] && p.t === apOut[1], `${p.f}–${p.t} for ${apOut}`);
  }

  // (2) the read lands
  srv.gates = () => reply(200, GA);
  calls.length = 0;
  const d2 = mount(w.Dashboard, { meta: dMeta, initialData: CL });
  await settle(50);
  const redRow = d2.el.querySelector('[data-ga-flag="red"]');
  // NARROWED 14 Oct 2026 (bundle G, W17): the red word is "Over gate capacity" now ("Queue likely" is the 85 % step)
  ok("⭐ GATE DOM: the read lands: three rows, the red row's chip says Over gate capacity, the others Spacing holds / No check-in time typed",
     d2.el.querySelectorAll("[data-ga-gate]").length === 3 && !!d2.el.querySelector('[data-gate-arrivals="set"]')
     && !!redRow && redRow.textContent.includes("Over gate capacity") && redRow.textContent.includes("East compound")
     && d2.el.querySelectorAll('[data-ga-flag="none"]').length === 2
     && d2.el.textContent.includes("Spacing holds") && d2.el.textContent.includes("No check-in time typed")
     && d2.el.textContent.includes("one every 2.6 min if arrivals are spread evenly"));
  // the select is the REQUEST's month (this month, the panel's default), the header line the server's label — here the stub
  // answered a month-9 fixture to whatever month was asked, so the two differ on purpose
  ok("GATE DOM: ...the month select holds the month that was asked for, and the header line carries the server's label",
     d2.el.querySelector("select.ga-sel") && d2.el.querySelector("select.ga-sel").value === String(thisMonth)
     // NARROWED 24 Nov 2026 (Dashboard rethink A2, gate dials): the sentence under the header left; the server's label is the
     // "i"'s value now, read when the "i" opens (and the saved picture's scope)
     && !d2.el.textContent.includes("Sep 2026: lorries a day at each gate")
     && (() => { const ib = d2.el.querySelector('[data-guide="dash-gates"] button.ibtn'); if(!ib) return false;
       act(() => { ib.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
       const t = w.document.body.textContent.includes("Sep 2026"); act(() => { ib.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); return t; })());

  // (3) picking another month re-reads with that month and nothing else
  const other = thisMonth === 3 ? 4 : 3;
  const sel = d2.el.querySelector("select.ga-sel");
  const before = calls.length;
  await act(async () => {
    Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set.call(sel, String(other));
    sel.dispatchEvent(new w.Event("change", { bubbles: true }));
  });
  await settle(50);
  ok("⭐ GATE DOM: picking another month re-reads with that month and nothing else; every call is a GET (the panel writes nothing)",
     gaCalls().length === 2 && gaCalls()[1].url === `/api/gates/arrivals?month=${other}` && calls.length === before + 1
     && calls.every(c => c.method === "GET") && sel.value === String(other));
  d2.done();

  // (4) an empty month
  srv.gates = () => reply(200, { ...GA, month: 11, label: "Nov 2026", gates: [], notes: ["No approved lines in Nov 2026.", GA.notes[GA.notes.length - 1]] });
  const d4 = mount(w.Dashboard, { meta: dMeta, initialData: CL });
  await settle(50);
  ok("GATE DOM: an empty month shows the empty state with the month's name and the averages note; no rows",
     !!d4.el.querySelector('[data-gate-arrivals="none"]') && d4.el.textContent.includes("No approved lines in Nov 2026")
     && d4.el.textContent.includes("No hourly peak is typed") && !d4.el.querySelector("[data-ga-gate]"));
  d4.done();
}

// ---- 5. the demo bar (11 Oct 2026) ------------------------------------------------------
// The whole App, mounted: /api/meta answers with the demo tenant, /api/auth with a planner, every other fetch
// never settles. The map iframe is jsdom's (nothing is loaded into it), so the embedded map's side — the message
// it posts and its guideStart — is played by this harness: parse_map.js runs the map's own code for that.
// NOT covered: how it looks, and the real iframe in a browser.
const N = "Fictional demo scheme · nothing here is real";
const META = { routes: [], materials: ["Aggregate"], vehicles: ["Artic Tipper (44t)"], units: ["m3", "t", "vehicles"],
  months: { start_year: 2026, count: 60 }, factors: { material_density_t_per_m3: {}, vehicle_payload_t: {},
  vehicle_emissions_kg_co2e_per_km: {}, planning: { working_days_per_month: 21 } }, mapbox_token: "",
  // NARROWED 11 Oct 2026 (EU vehicles removed): the server now sends the languages it OFFERS — English alone for the
  // GB demo (it sent every slot, ["en", "eu", "ee"], and the client gated them by country)
  vehicle_labels: { labels: {}, fallbacks: {}, langs: ["en"] }, disciplines: [], sections: [], ipts: [],
  tenant: { name: "Wolds Link", team_label: "Team", currency: "GBP", currency_symbol: "£", country: "GB", distance_unit: "mi", demo_notice: N } };
const PLANNER = { role: "planner", label: "Planner", ipt: null, can_approve: true, ipt_locked: false, ipt_required: true, demo: true, ipts: [] };
const respond = (data) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(data) });
const tick = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
async function demoBar(){
  let meta = META;
  // 14 Oct 2026 (G3): /api/auth/me says the shared codes are still on, so the sign-in screen offers the code form
  w.fetch = (url) => /\/api\/meta$/.test(String(url)) ? respond(meta) : /\/api\/auth$/.test(String(url)) ? respond(PLANNER)
    : /\/api\/auth\/me$/.test(String(url)) ? respond({ signed_in: false, access: null, codes: true }) : new Promise(() => {});
  w.localStorage.setItem("modus_page", "dashboard");
  const mount = async () => {
    const box = w.document.createElement("div"); w.document.body.appendChild(box);
    const root = w.ReactDOM.createRoot(box);
    await act(async () => { root.render(w.React.createElement(w.App)); });
    await tick(); await tick();
    return { box, root };
  };
  w.__VEH.lang = "eu";      // 11 Oct 2026: a visitor whose browser stored "eu" before the EU vehicles left
  const { box, root } = await mount();
  ok("VEHICLE NAMES: a stored 'eu' the GB demo is not offered falls back to English once /api/meta answers (it was set back to 'eu')",
     w.__VEH.lang === "en" && w.__VEH.langs.join("|") === "en");
  const bar = () => box.querySelector(".demo-bar");
  const guideBtn = () => box.querySelector(".demo-bar-guide");
  const order = () => { const kids = [...box.firstElementChild.children].map(e => e.tagName.toLowerCase() + (e.classList.contains("demo-bar") ? ".demo-bar" : "")); return kids.join(">"); };
  const post = (data, origin) => act(() => { w.dispatchEvent(new w.MessageEvent("message", { data, origin: origin || w.location.origin })); });
  ok("DEMO BAR: once /api/meta answers with a demo tenant, the bar is on the public map, straight under the header and before <main>",
     w.__TENANT.demo_notice === N && !!bar() && order() === "header>div.demo-bar>main");
  ok("DEMO BAR: it carries the tenant's own words (the CSS uppercases them) as text, with the full text on hover",
     bar().querySelector(".demo-bar-text").textContent === N && bar().querySelector(".demo-bar-text").getAttribute("title") === N && bar().getAttribute("role") === "note");
  ok("DEMO BAR: no header badge, and no Guide in the header", !box.querySelector(".demo-badge") && ![...box.querySelectorAll("header button")].some(b => /Guide/.test(b.textContent)));
  ok("DEMO BAR: on the public map there is no Guide until the embedded map says its tour is ready (the password page never does)", !guideBtn() && !bar().classList.contains("has-guide"));
  await post({ type: "wayscope-map-tour" }, "https://elsewhere.example");
  await post({ type: "something-else" });
  ok("🔴 DEMO BAR: a message from another origin, or of another type, shows no Guide", !guideBtn());
  await post({ type: "wayscope-map-tour" });
  ok("⭐ DEMO BAR: the map's own message shows the Guide at the bar's right end", !!guideBtn() && bar().classList.contains("has-guide") && guideBtn().textContent === "Guide");
  const frame = box.querySelector('iframe[title="Public Route Map"]');
  ok("DEMO BAR: the public map's iframe is the embedded map (?embed=1)", !!frame && /^\/map\/\?embed=1&v=\d+$/.test(frame.getAttribute("src")));
  let mapTours = 0, appGuides = 0;
  w.addEventListener("wayscope-guide", () => appGuides++);
  frame.contentWindow.guideStart = () => mapTours++;
  click(guideBtn());
  ok("⭐ DEMO BAR: on the public map the Guide starts the EMBEDDED map's own tour (its guideStart), not the app's", mapTours === 1 && appGuides === 0);
  delete frame.contentWindow.guideStart;
  let threw = false; try { click(guideBtn()); } catch (e) { threw = true; }
  ok("🔴 DEMO BAR: with no guideStart in the frame (the map password page) the Guide throws nothing and starts nothing", !threw && mapTours === 1 && appGuides === 0);
  // sign-in: the bar stays, with no Guide (there is no tour)
  click([...box.querySelectorAll("header button")].find(b => /Staff sign in/.test(b.textContent)));
  await tick();
  // NARROWED 14 Oct 2026 (G3): the sign-in view opens on email and password; the code form is one click away while
  // the server still has codes (it said so above)
  ok("G3: the sign-in view opens on email and password, with Forgot your password? and, while codes are on, the code link",
     !!box.querySelector('input#auth-email') && !!box.querySelector('input#auth-pass') && !box.querySelector('input[placeholder="Access code"]')
     && [...box.querySelectorAll("button")].some(b => b.textContent === "Forgot your password?")
     && [...box.querySelectorAll("button")].some(b => b.textContent === "Sign in with a team code instead"));
  click([...box.querySelectorAll("button")].find(b => b.textContent === "Sign in with a team code instead"));
  ok("DEMO BAR: on the sign-in view the bar stays, under the header, with no Guide", order() === "header>div.demo-bar>main" && !guideBtn() && !!box.querySelector('input[placeholder="Access code"]'));
  const setVal = (el, v) => act(() => { Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set.call(el, v); el.dispatchEvent(new w.Event("input", { bubbles: true })); });
  await setVal(box.querySelector('input[placeholder="Your name"]'), "Tester");
  await setVal(box.querySelector('input[placeholder="Access code"]'), "planner-code");
  await act(async () => { [...box.querySelectorAll("button")].find(b => b.textContent === "Sign in").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick(); await tick();
  ok("DEMO BAR: signed in, on a Portal page (Dashboard), the bar is still under the header, with the Guide", order() === "header>div.demo-bar>main" && !!box.querySelector('[data-guide="rail"]') && !!guideBtn());
  ok("DEMO BAR: the header still has no Guide of its own, and Appearance still comes before Sign out",
     ![...box.querySelectorAll("header button")].some(b => /^Guide$/.test(b.textContent.trim())) && !!box.querySelector("header .appearance-btn"));
  await act(async () => { guideBtn().dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  ok("⭐ DEMO BAR: on a Portal page the Guide replays the app's guide (the one event name) and the tour opens, welcome first",
     appGuides === 1 && mapTours === 1 && !!w.document.querySelector(".guide-card") && /Welcome to the demo\./.test(w.document.querySelector(".guide-card").textContent));
  // walk the tour to its end ("Got it"): the Dashboard and the welcome are marked seen, the tips stay switched on
  for (let n = 0; n < 12 && w.document.querySelector(".guide-card .guide-next"); n++) click(w.document.querySelector(".guide-card .guide-next"));
  ok("DEMO BAR: the tour closes with Got it and the tips stay on (so the next check means something)",
     !w.document.querySelector(".guide-card") && w.localStorage.getItem("wayscope_guide_all") !== "off" && w.localStorage.getItem("wayscope_guide_dashboard") === "done");
  // the staff Route map: the app's guide steps aside, the bar's Guide goes to the embedded map once it is ready
  await act(async () => { [...box.querySelectorAll(".rail-item")].find(b => /Route map/.test(b.textContent)).dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick();
  const sframe = box.querySelector('iframe[title="Public Route Map"]');
  ok("DEMO BAR: on the staff Route map the iframe is the embedded map, and there is no Guide until it says its tour is ready",
     !!sframe && /^\/map\/\?embed=1&v=\d+$/.test(sframe.getAttribute("src")) && !guideBtn());
  ok("DEMO BAR: ...and the app's own guide is not mounted there (no second 'New here?' strip, no tour card, nothing under wayscope_guide_map)",
     !w.document.querySelector(".guide-strip") && !w.document.querySelector(".guide-card") && w.localStorage.getItem("wayscope_guide_map") === null);
  await post({ type: "wayscope-map-tour" });
  sframe.contentWindow.guideStart = () => mapTours++;
  click(guideBtn());
  ok("⭐ DEMO BAR: on the staff Route map the Guide starts the embedded map's tour, not the app's", mapTours === 2 && appGuides === 1);
  await act(async () => { [...box.querySelectorAll(".rail-item")].find(b => /Dashboard/.test(b.textContent)).dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick();
  click(guideBtn());
  ok("DEMO BAR: back on a Portal page the Guide is the app's again", appGuides === 2 && mapTours === 2);
  await act(async () => { [...box.querySelectorAll(".rail-item")].find(b => /Route map/.test(b.textContent)).dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick();
  ok("🔴 DEMO BAR: back on the Route map, a NEW iframe: no Guide until it announces its tour again (the readiness was reset with the screen)", !guideBtn());
  await act(async () => { root.unmount(); }); box.remove();
  // a real tenant: no notice, so no bar and no Guide anywhere
  meta = { ...META, tenant: { ...META.tenant, name: "Real Client", demo_notice: null } };
  w.localStorage.setItem("modus_page", "dashboard");
  const real = await mount();
  ok("🔴 DEMO BAR: a real tenant (no notice) gets no bar and no Guide button anywhere",
     w.__TENANT.demo_notice === null && !real.box.querySelector(".demo-bar") && ![...real.box.querySelectorAll("button")].some(b => b.textContent.trim() === "Guide")
     && [...real.box.firstElementChild.children].map(e => e.tagName.toLowerCase()).join(">") === "header>main");
  await act(async () => { real.root.unmount(); });
}

// ---- 6. the embedded map with and without the bar above it (11 Oct 2026, review) -------------------------------
// The map hides its own notice only when the app's bar is really drawn above it: barAbove() looks for .demo-bar in
// the parent page. Here the map's REAL guide block (applyTenantVocabulary … the resize hook, sliced out of
// map/index.html as parse_map.js does) runs in a second jsdom document, and its parent is THIS app window with App
// mounted in it. So the class the map looks for is checked against what App really renders. The browser's
// postMessage between the two windows is played by the harness (each side's message is handed to the other's
// listener). NOT covered: a real iframe in a browser, and how either looks.
const mapAll = fs.readFileSync(path.join(ROOT, "map", "index.html"), "utf8").replace(/\r\n?/g, "\n");
const mapMain = (mapAll.match(/\n<script>\n([\s\S]*?)\n<\/script>/) || ["", ""])[1];
const gA = mapMain.indexOf("    function applyTenantVocabulary() {");
const gEnd = "window.addEventListener('resize', () => { if (guideIndex >= 0) guideRender(); });";
const gB = mapMain.indexOf(gEnd);
function mapUnder(notice){
  const md = new JSDOM(`<!doctype html><html><body><div id="kpi-hud"></div><button id="tl-play"></button><div id="kpi-conditions"></div><div id="kpi-moving"></div></body></html>`,
                       { url: "https://wayscope.test/map/?embed=1&v=1" });
  const mdoc = md.window.document, listeners = {}, toApp = [];
  const parent = { document: w.document, postMessage: (m, o) => toApp.push([m, o]) };   // this app window, as the map sees it
  const mwin = { innerWidth: 1280, innerHeight: 800, evr_rail_data: null, OVERLAY_VERSION: null, parent,
                 addEventListener(t, fn){ (listeners[t] = listeners[t] || []).push(fn); } };
  const location = { origin: "https://wayscope.test", search: "?embed=1&v=1" };
  const TENANT = { name: "Wolds Link", team_label: "Team", demo_notice: notice };
  const f = new Function("document", "window", "localStorage", "location", "setInterval", "TENANT", "TEAM", "EMBED",
    mapMain.slice(gA, gB + gEnd.length) + "\nreturn { applyTenantVocabulary };");
  const api = f(mdoc, mwin, md.window.localStorage, location, () => 0, TENANT, "Team", true);
  api.applyTenantVocabulary();
  return {
    toApp,
    strip: () => mdoc.getElementById("demo-notice"),
    cls: () => mdoc.body.classList.contains("has-demo-notice"),
    btn: () => mdoc.getElementById("guide-btn"),
    // the browser delivering the app's message into the frame: from the parent, this origin
    receive: (data) => (listeners.message || []).forEach(fn => fn({ data, origin: location.origin, source: parent })),
  };
}
async function lateBar(){
  ok("MAP UNDER THE BAR: the map's guide block is found in map/index.html", gA > 0 && gB > gA);
  const post = (data) => act(() => { w.dispatchEvent(new w.MessageEvent("message", { data, origin: w.location.origin })); });
  const mountApp = async () => {
    const box = w.document.createElement("div"); w.document.body.appendChild(box);
    const root = w.ReactDOM.createRoot(box);
    await act(async () => { root.render(w.React.createElement(w.App)); });
    return { box, root };
  };
  // a fresh load is a SIGNED-OUT visitor: the DEMO BAR section signed in, and since 11 Oct a stored code resumes
  // the staff app on load, so forget it here (the public map is what these cases are about)
  w.__ACCESS.code = ""; w.__ACCESS.info = null; w.sessionStorage.removeItem("modus_access_code");
  // (a) /api/meta fails (FastAPI's plain-text 500: json() throws) on a fresh load: no bar, so the map keeps its own
  w.__TENANT.demo_notice = null; w.__TENANT.name = "Wayscope";
  w.fetch = (url) => /\/api\/meta$/.test(String(url))
    ? Promise.resolve({ ok: false, status: 500, json: () => Promise.reject(new SyntaxError("Unexpected token 'I'")) })
    : new Promise(() => {});
  const a = await mountApp(); await tick(); await tick();
  const aFrame = a.box.querySelector('iframe[title="Public Route Map"]');
  ok("MAP UNDER THE BAR: /api/meta fails → the app draws no bar, and the public map's iframe is still the embedded map",
     !a.box.querySelector(".demo-bar") && !!aFrame && /^\/map\/\?embed=1&v=\d+$/.test(aFrame.getAttribute("src")));
  const m1 = mapUnder("Fictional demo scheme · nothing here is real");
  ok("⭐ MAP UNDER THE BAR: ...so the embedded map (its real code, its parent this app) keeps its own strip, the class and its own Guide button",
     !!m1.strip() && m1.strip().textContent === "Fictional demo scheme · nothing here is real" && m1.cls() && !!m1.btn()
     && m1.toApp.length === 0);
  await act(async () => { a.root.unmount(); }); a.box.remove();

  // (b) the bar arrives AFTER the map has loaded: /api/meta answers late
  let release;
  w.__TENANT.demo_notice = null;
  w.fetch = (url) => /\/api\/meta$/.test(String(url)) ? new Promise(r => { release = () => r({ ok: true, status: 200, json: () => Promise.resolve(META) }); }) : new Promise(() => {});
  const b = await mountApp();
  const bFrame = b.box.querySelector('iframe[title="Public Route Map"]');
  const sent = [];
  bFrame.contentWindow.postMessage = (m, o) => sent.push([m, o, !!w.document.querySelector(".demo-bar")]);
  const m2 = mapUnder(N);                 // the map loaded first: no bar above yet
  ok("MAP UNDER THE BAR: before /api/meta answers there is no bar, and a map that loads now draws its own strip",
     !b.box.querySelector(".demo-bar") && !!m2.strip() && m2.cls() && !!m2.btn());
  await act(async () => { release(); }); await tick(); await tick();
  ok("⭐ MAP UNDER THE BAR: /api/meta answers → the bar appears, and the app tells the map in the frame, once, same origin, with the bar already on screen",
     !!b.box.querySelector(".demo-bar") && sent.length === 1 && sent[0][0].type === "wayscope-bar-on"
     && sent[0][1] === w.location.origin && sent[0][2] === true);
  m2.receive(sent[0][0]);
  ok("⭐ MAP UNDER THE BAR: ...the map drops its strip, its class and its own Guide button, and tells the app its tour is ready",
     !m2.strip() && !m2.cls() && !m2.btn() && m2.toApp.length === 1 && m2.toApp[0][0].type === "wayscope-map-tour" && m2.toApp[0][1] === "https://wayscope.test");
  await post(m2.toApp[0][0]);
  ok("MAP UNDER THE BAR: ...and the bar's Guide appears for the map's tour (one notice on screen, the bar's)",
     !!b.box.querySelector(".demo-bar-guide"));
  const m3 = mapUnder(N);                 // a map that loads after the bar finds it itself
  ok("⭐ MAP UNDER THE BAR: a map that loads after the bar finds it in the app page: no strip, no class, no button; it says its tour is ready",
     !m3.strip() && !m3.cls() && !m3.btn() && m3.toApp.length === 1 && m3.toApp[0][0].type === "wayscope-map-tour");
  await act(async () => { b.root.unmount(); }); b.box.remove();

  // (c) a real tenant: no bar, and nothing is posted into the frame
  let releaseReal;
  w.__TENANT.demo_notice = null;
  w.fetch = (url) => /\/api\/meta$/.test(String(url)) ? new Promise(r => { releaseReal = () => r({ ok: true, status: 200, json: () => Promise.resolve({ ...META, tenant: { ...META.tenant, name: "Real Client", demo_notice: null } }) }); }) : new Promise(() => {});
  const c = await mountApp();
  const sentReal = [];
  c.box.querySelector('iframe[title="Public Route Map"]').contentWindow.postMessage = (m, o) => sentReal.push([m, o]);
  await act(async () => { releaseReal(); }); await tick(); await tick();
  ok("🔴 MAP UNDER THE BAR: a real tenant: no bar, and nothing is posted into the map", !c.box.querySelector(".demo-bar") && sentReal.length === 0);
  await act(async () => { c.root.unmount(); }); c.box.remove();
}

// 11 Oct 2026: a reload no longer signs you out. A stored code is checked with /api/auth on load and the app
// returns to the staff view; a refused code is forgotten; a network failure keeps it for the next reload.
async function reloadResume(){
  const mountApp = async () => {
    const box = w.document.createElement("div"); w.document.body.appendChild(box);
    const root = w.ReactDOM.createRoot(box);
    await act(async () => { root.render(w.React.createElement(w.App)); });
    return { box, root };
  };
  const btn = (box, t) => [...box.querySelectorAll("button")].some(b => b.textContent.trim() === t);
  const store = (c) => { w.__ACCESS.code = c; w.__ACCESS.info = null; w.sessionStorage.setItem("modus_access_code", c); };
  const isMeta = (u) => /\/api\/meta$/.test(String(u)), isAuth = (u) => /\/api\/auth$/.test(String(u));
  w.__TENANT.demo_notice = N;
  // (a) the server accepts the stored code
  let authBody = null, release;
  store("demo-planner");
  w.fetch = (url, o) => isMeta(url) ? respond(META)
    : isAuth(url) ? (authBody = o && o.body, new Promise(r => { release = () => r({ ok: true, status: 200, json: () => Promise.resolve(PLANNER) }); }))
    : new Promise(() => {});
  const a = await mountApp(); await tick();
  ok("RELOAD: with a stored code the app says it is signing you back in, not the public map or Staff sign in",
     /Signing you back in/.test(a.box.textContent) && !btn(a.box, "Staff sign in") && !a.box.querySelector('iframe[title="Public Route Map"]'));
  ok("...and asks /api/auth what that code grants (the same call the sign-in form makes)",
     authBody === JSON.stringify({ code: "demo-planner" }));
  await act(async () => { release(); }); await tick(); await tick();
  ok("⭐ RELOAD: an accepted code returns to the staff app (Sign out on screen, no Staff sign in, code kept)",
     btn(a.box, "Sign out") && !btn(a.box, "Staff sign in") && !/Signing you back in/.test(a.box.textContent)
     && w.sessionStorage.getItem("modus_access_code") === "demo-planner" && w.__ACCESS.info === PLANNER);
  await act(async () => { a.root.unmount(); }); a.box.remove();
  // (b) the server refuses it (the code was changed): public map, and the code is forgotten
  store("old-code");
  w.fetch = (url) => isMeta(url) ? respond(META)
    : isAuth(url) ? Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({}) }) : new Promise(() => {});
  const b = await mountApp(); await tick(); await tick();
  ok("🔴 RELOAD: a refused code lands on the public map with Staff sign in, and is removed from the tab",
     btn(b.box, "Staff sign in") && !btn(b.box, "Sign out") && w.sessionStorage.getItem("modus_access_code") === null && w.__ACCESS.code === "");
  await act(async () => { b.root.unmount(); }); b.box.remove();
  // (c) the network fails: public map now, but the code is kept so the next reload tries again
  store("demo-planner");
  w.fetch = (url) => isMeta(url) ? respond(META) : isAuth(url) ? Promise.reject(new TypeError("Failed to fetch")) : new Promise(() => {});
  const c = await mountApp(); await tick(); await tick();
  ok("RELOAD: a network failure shows the public map but keeps the code for the next reload",
     btn(c.box, "Staff sign in") && w.sessionStorage.getItem("modus_access_code") === "demo-planner");
  await act(async () => { c.root.unmount(); }); c.box.remove();
  // (d) no stored code: the public map at once, and /api/auth is never called
  w.__ACCESS.code = ""; w.sessionStorage.removeItem("modus_access_code");
  let authCalls = 0;
  w.fetch = (url) => { if(isAuth(url)) authCalls++; return isMeta(url) ? respond(META) : new Promise(() => {}); };
  const d = await mountApp(); await tick();
  ok("RELOAD: with no stored code the public map shows at once and /api/auth is not called",
     btn(d.box, "Staff sign in") && authCalls === 0 && !/Signing you back in/.test(d.box.textContent));
  await act(async () => { d.root.unmount(); }); d.box.remove();
}

// ---- 11 Oct 2026 (review): Config → Vehicles' Estonian column follows the COUNTRY, not the offered languages ----
// On the new seed every vehicle carries English alone, so the server offers ["en"]. Gated on what is offered, an
// Estonian organisation never saw the column it needs to type its first Estonian name. Mounted for real, the doc
// served by a stubbed GET /api/config/factors.
async function configEstonianColumn(){
  const DOC = { vehicles: { _default: { payload_t: 20 }, "Rigid 8-wheeler (32t)": { payload_t: 20, gvw_t: 32, labels: { en: "Rigid 8-wheeler (32t)" } } },
                material_categories: {}, planning: { load_minutes: 12, unload_minutes: 8, working_days_per_month: 22 } };
  w.fetch = (url) => /\/api\/config\/factors$/.test(String(url)) ? respond({ doc: DOC, status: { source: "file" }, file: DOC }) : new Promise(() => {});
  // NARROWED 9 Nov 2026 (UI critique card 10): a planner reads Config (no inputs, no English column), so the column
  // checks mount an ADMIN LOGIN, who types the names; the planner's read is asserted after them
  const adminLogin = { ...plannerAcc, role: "admin", label: "Admin", via: "login" };
  const mount = async (country, acc) => {
    w.__TENANT.country = country; w.__VEH.langs = ["en"];
    const box = w.document.createElement("div"); w.document.body.appendChild(box);
    const root = w.ReactDOM.createRoot(box);
    await act(async () => { root.render(w.React.createElement(w.ConfigPage, { meta: {}, who: "tester", access: acc || adminLogin })); });
    await tick(); await tick();
    const th = [...box.querySelectorAll("table.tbl thead th")].map(x => x.textContent.trim().replace(/(English|min|class)i$/, "$1"));  // NARROWED 10 Nov 2026 (U5): a header's "i" button adds an i
    const inputs = box.querySelectorAll("table.tbl tbody tr")[0] ? box.querySelectorAll("table.tbl tbody tr")[0].querySelectorAll('input[placeholder="Rigid 8-wheeler (32t)"]').length : -1;
    await act(async () => { root.unmount(); }); box.remove();
    return { th, inputs };
  };
  const ee = await mount("EE");
  ok("CONFIG (11 Oct 2026 review): ⭐ an Estonian tenant offered English alone still sees the Estonian column, to type its first Estonian name",
     // NARROWED 14 Oct 2026: the first column is "Vehicle" (the name), no longer "Vehicle (id)"
     ee.th.includes("Vehicle") && !ee.th.includes("Vehicle (id)") && ee.th.includes("Estonian") && ee.inputs === 2, JSON.stringify(ee));
  const gb = await mount("GB");
  // NARROWED 1 Dec 2026 (L4 T33, T26 card 2, Q-F10): the English name is typed in the first column ("Vehicle"), so no "English" header; still one name box
  ok("CONFIG (11 Oct 2026 review): ...a GB tenant does not (the country rule stands), the name typed in the first column only",
     gb.th[0] === "Vehicle" && !gb.th.includes("English") && !gb.th.includes("Estonian") && gb.inputs === 1, JSON.stringify(gb));
  const gbRead = await mount("GB", plannerAcc);
  ok("CONFIG (9 Nov 2026, card 10): ...a planner reads the table — the English column (a typing column) is left out",
     gbRead.th.includes("Vehicle") && !gbRead.th.includes("English") && gbRead.inputs === 0, JSON.stringify(gbRead));
  const hdr = headerWith(["en"], "EE");
  ok("CONFIG (11 Oct 2026 review): ...while the header still draws no buttons for that Estonian tenant until a vehicle carries an Estonian name",
     hdr.names.length === 0 && !hdr.seg, JSON.stringify(hdr));
  w.__VEH.langs = ["en"]; w.__TENANT.country = null; w.__VEH.lang = "en"; w.fetch = () => new Promise(() => {});
}

// ---- 13 Oct 2026 (W6, bundle F): row details in a real DOM ---------------------------------------------
// The four busy tables (Look-ahead Commit, Gate arrivals, the Dashboard's route table, Forecasts) and the Dashboard's
// Today rows, mounted from the backend harnesses' own fixtures. Checked here:
//   1. "≤ one ' · ' per rendered cell": every row cell, every details line (<dd>), every cell of the by-day table and
//      of the totals row, in each of the three units (Loads | Tonnes | Lorries) where the table has the switch;
//   2. NOTHING LOST, field by field: every fact the old cells showed (each one formatted as the old cell did, with the
//      app's own helpers) is in the row or in its details row, for every row of every fixture;
//   3. the chevron: a native button with aria-expanded / aria-controls, the details row hidden until it is clicked,
//      the open rows kept for the session (sessionStorage) across an unmount; on the Dashboard it never picks the line;
//   4. the switch: remembered per page (localStorage), one figure a cell, typing a day's plan in Tonnes only;
//   5. the status column: ROAD LIMIT first (Look-ahead, Dashboard, Forecasts), a count of the other flags.
// NOT covered here (jsdom has no layout): the cards below 768 px, the details grid, a real key press reaching a
// native button (jsdom does not turn Enter into a click; the browser matrix and a real keyboard did).
async function rowDetailsDom(){
  const F = w.__F;
  const CL = FIX("cost_lines.json"), GA = FIX("gate_arrivals.json"), LA = FIX("lookahead_page.json"), WK = FIX("lookahead_page_fuel.json"), CTX = FIX("carbon_target.json");
  w.fetch = (url) => (url === "/api/carbon/target" ? reply(200, CTX) : new Promise(() => {}));
  ["dashboard", "forecasts", "lookahead"].forEach(k => w.localStorage.removeItem("modus_units_" + k));
  w.sessionStorage.clear();
  const routes = [];
  CL.lines.forEach(l => { if (!routes.some(r => r.route_id === l.route_id)) routes.push({ route_id: l.route_id, origin: l.origin_name, dest: l.dest_name }); });
  const dMeta = { ...metaMin, routes, vehicles: ["Rigid 8-wheeler (32t)"], factors: { ...metaMin.factors, vehicle_payload_t: { "Rigid 8-wheeler (32t)": 20 } } };
  const laMeta = { ...metaMin, months: { start_year: 2026, count: 60 } };
  const rowsFix = CL.lines.map(l => ({ route_id: l.route_id, discipline: l.discipline, section_id: l.section_id, month_index: l.month_index,
    quantity: l.quantity, unit: l.unit, status: l.status, ipt: l.ipt, material_type: l.material_type, material_description: "Type 1 sub-base",
    vehicle_type: l.vehicle_type, submitted_by: "tester", reject_reason: l.route_id === "R3" ? "Wrong month: move it to November" : null }));
  rowsFix.filter(r => r.route_id === "R3").forEach(r => { r.status = "Rejected"; });
  const mount = (C, props) => { const el = w.document.createElement("div"); w.document.body.appendChild(el); const r = w.ReactDOM.createRoot(el);
    act(() => { r.render(w.React.createElement(C, props)); }); return { el, done: () => { act(() => { r.unmount(); }); el.remove(); } }; };
  const norm = (t) => String(t || "").replace(/\s+/g, " ").trim();
  const dots = (t) => (t.match(/ · /g) || []).length;
  const tableOf = (el, name) => el.querySelector(`table[data-rd-table="${name}"]`);
  // every "cell" a person reads in a row-details table: the row cells, each details line, the by-day and totals cells
  const cellsOf = (table) => {
    const out = [];
    [...table.tBodies[0].rows].forEach(tr => {
      if (tr.classList.contains("rd-details")) {
        tr.querySelectorAll("dd").forEach(dd => { if (!dd.querySelector("table")) out.push(dd); });
        tr.querySelectorAll("table.rd-days td").forEach(td => out.push(td));
      } else [...tr.cells].forEach(td => out.push(td));
    });
    return out;
  };
  // NARROWED 25 Nov 2026 (the Look-ahead rethink, task A; card 1, John's "Yes, as recommended"): a Look-ahead site's line
  // under its name ("Compound · 2 lines · North Team") and a line's ("Ready-mixed concrete · WS4 · Tilton viaduct") are
  // drawn with several " · " on card 1; those two lines (.la-sm, .la-lm) are read apart, the rest of a cell still holds one
  const cellText = (c) => { const k = c.cloneNode(true); k.querySelectorAll(".la-sm, .la-lm").forEach(x => x.remove()); return norm(k.textContent); };
  const dotCheck = (label, table) => {
    const cells = table ? cellsOf(table) : [];
    const bad = cells.filter(c => dots(cellText(c)) > 1).map(c => norm(c.textContent).slice(0, 90));
    ok(`ROW DETAILS · ≤ one ' · ' per rendered cell: ${label} (${cells.length} cells)`, !!table && cells.length > 0 && bad.length === 0, bad.slice(0, 3).join(" | "));
  };
  const pressUnit = (el, which) => {
    const b = [...el.querySelectorAll("[data-unit-switch] button")].find(x => x.textContent === which);
    if (b) act(() => { b.click(); });
    return !!b;
  };
  // a row and its details row, as one text (the details row is always rendered, hidden while shut)
  // text nodes joined with a space, as a person reads them (textContent runs adjacent cells together: "Mon 28160.0")
  const words = (el) => { const out = []; const it = w.document.createTreeWalker(el, 4); let x; while ((x = it.nextNode())) out.push(x.textContent); return out.join(" "); };
  const rowText = (tr) => tr ? norm(words(tr) + " " + ((tr.nextElementSibling && tr.nextElementSibling.classList.contains("rd-details")) ? words(tr.nextElementSibling) : "")) : "";
  // field by field: one assertion per fact, across every row of the fixture
  const lost = (table, rows) => {          // rows: [{ name, text, facts: [[field, expected], ...] }]
    const byField = {};
    rows.forEach(r => r.facts.forEach(([field, want]) => {
      if (want == null || want === "") return;
      (byField[field] || (byField[field] = { n: 0, miss: [] })).n += 1;
      if (!r.text.includes(norm(want))) byField[field].miss.push(`${r.name}: "${norm(want)}"`);
    }));
    Object.entries(byField).forEach(([field, v]) =>
      ok(`ROW DETAILS · NOTHING LOST · ${table} · ${field} (${v.n} row${v.n === 1 ? "" : "s"})`, v.miss.length === 0, v.miss.slice(0, 2).join(" | ")));
    return Object.keys(byField).length;
  };
  const cur = F.CUR();
  // NARROWED 10 Nov 2026 (wave 2, finding 20): money is written against the symbol ("£7,000", not "£ 7,000")
  const triple = (u) => !u || u.eur == null ? [] : [u.per_t != null ? `${cur}${(+u.per_t).toFixed(2)}/t` : null,
    u.per_trip != null ? `${cur}${F.grp(u.per_trip, 0)}/trip` : null, u.per_km != null ? `${cur}${(+F.distRate(u.per_km)).toFixed(2)}/${F.DU()}` : null].filter(Boolean);

  // ============================== 1. Look-ahead → Commit ==============================
  const la = mount(w.LookAhead, { meta: laMeta, who: "t", initialPage: LA, initialView: "commit" });
  const laT = tableOf(la.el, "lookahead");
  ok("ROW DETAILS · Look-ahead: the grid is a row-details table with one chevron a line and the switch above it, Tonnes by default",
     !!laT && laT.querySelectorAll("button.rd-chev").length === LA.commit.lines.length
     && la.el.querySelector('[data-unit-switch="tonnes"]') && la.el.querySelector('[data-unit-switch] button[aria-pressed="true"]').textContent === "Tonnes");
  ["Tonnes", "Loads", "Lorries"].forEach(u => { pressUnit(la.el, u); dotCheck(`Look-ahead Commit in ${u}`, tableOf(la.el, "lookahead")); });
  pressUnit(la.el, "Loads");
  const laL = tableOf(la.el, "lookahead");
  ok("ROW DETAILS · Look-ahead in Loads: no day cell can be typed, the bar says to switch, the caption and a cell follow the unit",
     laL.querySelectorAll("button.la-cell").length === 0 && la.el.textContent.includes("Switch to Tonnes to type a day's plan.")
     && laL.querySelector("caption").textContent.startsWith("Loads by day")
     && norm(laL.querySelector(`tr[data-la-line] td[data-label]:not(.rd-status)`).textContent) === F.grp((LA.commit.lines[0].days.find(d => !F.isWeekend(d.day_date)).derived || {}).trips));
  pressUnit(la.el, "Tonnes");
  const unlocked = LA.commit.lines.filter(l => (l.week || {}).status !== "confirmed").length;
  ok("ROW DETAILS · Look-ahead in Tonnes: every unconfirmed line's five days are click-to-type again (decision 2), and the choice is stored for this page",
     tableOf(la.el, "lookahead").querySelectorAll("button.la-cell").length === unlocked * 5 && w.localStorage.getItem("modus_units_lookahead") === "tonnes");
  // nothing lost
  const laRows = LA.commit.lines.map(l => {
    const c = l.context || {}, wd = l.week_derived || {}, wk = l.week || {};
    const lk = `${l.route_id}|${l.discipline || ""}|${l.section_id || ""}|${l.month_index}`;
    const tr = laT.querySelector(`tr[data-la-line="${lk}"]`);
    const fl = (LA.clashes.flags || []).filter(f => `${f.route_id}|${f.discipline || ""}|${f.section_id || ""}|${f.month_index}` === lk);
    const days = (l.days || []).filter(d => !F.isWeekend(d.day_date));
    const facts = [
      ["origin", c.origin_name], ["destination", c.dest_name], ["route id", l.route_id],
      ["team", c.ipt ? F.teamName(F.iptKey(c.ipt)) : null], ["section", c.section_id], ["material", c.material_type],
      ["vehicle (short)", c.vehicle_short || F.vehLabel(c.vehicle_type)], ["vehicle (full name)", c.vehicle_type],
      ["week state", { derived: "Derived", edited: "Edited", confirmed: "Confirmed" }[wk.status]],
      ["parent month changed", wk.parent_changed ? "The parent month's quantity changed after this week was set" : null],
      ["days ≠ week", l.days_ne_week ? F.grp(l.days_sum, 1) : null],
      ["week quantity", `${F.grp(wk.planned_qty, 1)} ${F.unitLbl(l.unit)}`],
    ];
    fl.forEach(f => { facts.push(["flag word", F.flagWord(f, F.LINE_FLAG_LABEL)]); facts.push(["flag sentence (team names, not ids)", F.teamText(f.text)]); });
    days.forEach(d => { const f = d.derived || {};
      facts.push(["day plan", `${F.dayName(d.day_date)} ${F.dayNum(d.day_date)} ${F.grp(d.planned_qty, 1)}`]);
      facts.push(["day trips", F.grp(f.trips)]);
      if (c.baked) facts.push(["day vehicles", F.grp(f.vehicles)]);
      if (d.status === "edited") facts.push(["day typed by hand", "typed by hand"]); });
    if (c.baked) {
      facts.push(["distance a trip", F.grp(F.dist(c.km_trip))], ["outbound only", c.return_baked ? null : "outbound only"],
        ["distance this week", F.grp(F.dist(wd.km))], ["peak vehicles", F.grp(wd.vehicles_peak)], ["tonne-distance", F.grp(F.dist(wd.tonne_km))],
        ["tonne-distance basis", c.km_basis === "loaded" ? "loaded leg" : "round trip"], ["cycle", `${F.grp(c.cycle_min)} min`],
        // NARROWED 22 Oct 2026 (words sweep): the provider is not named; only an estimated return is said
        ["cycle source", c.cycle_source === "here" ? null : "return estimated"], ["cycles a vehicle a day", String(c.cycles_per_vehicle_day)]);
    } else facts.push(["unrouted: payload", `${F.grp(c.payload_t, 1)} t planning payload`]);
    facts.push(["planned cost", wd.eur == null ? "Rate not set" : `${cur}${F.grp(wd.eur)}`], ["target rate", c.rate_source === "target" && wd.eur != null ? "target rate" : null],
      ["+ BAF", wd.eur_adj != null ? `${cur}${F.grp(wd.eur_adj)}` : null]);
    if (wd.eur != null && wd.eur_units && wd.eur_units.per_t != null) triple(wd.eur_units).forEach(x => facts.push(["quote per unit", x]));
    if (wd.fair_eur != null && c.fair) {
      facts.push(["fair cost", `${cur}${F.grp(wd.fair_eur)}`], ["litres a trip", `${F.grp(c.fair.litres_trip, 1)} L`],
        ["diesel price", `${cur}${c.fair.index_eur_per_l}`], ["fuel share", `${F.grp(c.fair.fuel_share_pct)} %`],
        ["winter", (c.fair.flags || []).includes("WINTER") ? "winter" : null], ["thaw", (c.fair.flags || []).includes("THAW") ? "thaw restrictions may apply" : null]);
      if (wd.fair_units && wd.fair_units.per_t != null) triple(wd.fair_units).forEach(x => facts.push(["fair per unit", x]));
    }
    return { name: lk, text: rowText(tr), facts };
  });
  ok("ROW DETAILS · NOTHING LOST · Look-ahead: every fixture line has its row", laRows.every(r => r.text.length > 0));
  const nLa = lost("Look-ahead", laRows);
  // the chevron and the session
  const lk0 = `${LA.commit.lines[0].route_id}|${LA.commit.lines[0].discipline || ""}|${LA.commit.lines[0].section_id || ""}|${LA.commit.lines[0].month_index}`;
  const chev = () => la.el.querySelector(`tr[data-la-line="${lk0}"] button.rd-chev`);
  const det = () => la.el.querySelector(`[data-rd-details="la-${lk0}"]`);
  ok("ROW DETAILS · the chevron is a native button (Enter and Space click it), named, shut, pointing at a hidden details row",
     chev().tagName === "BUTTON" && chev().getAttribute("type") === "button" && chev().getAttribute("aria-expanded") === "false"
     && /^Details for R\d/.test(chev().getAttribute("aria-label")) && chev().getAttribute("aria-controls") === det().id && det().hidden === true);
  act(() => { chev().click(); });
  ok("ROW DETAILS · ...a click opens it: aria-expanded true, the details row shown, the row remembered for the session",
     chev().getAttribute("aria-expanded") === "true" && det().hidden === false && JSON.parse(w.sessionStorage.getItem("modus_rows_lookahead") || "{}")[lk0] === 1);
  la.done();
  const la2 = mount(w.LookAhead, { meta: laMeta, who: "t", initialPage: LA, initialView: "commit" });
  const chev2 = la2.el.querySelector(`tr[data-la-line="${lk0}"] button.rd-chev`);
  ok("ROW DETAILS · ...and it is still open when the page is mounted again (leaving the page and coming back)",
     chev2.getAttribute("aria-expanded") === "true" && la2.el.querySelector(`[data-rd-details="la-${lk0}"]`).hidden === false);
  act(() => { chev2.click(); });
  ok("ROW DETAILS · ...a second click shuts it and forgets it", chev2.getAttribute("aria-expanded") === "false" && !JSON.parse(w.sessionStorage.getItem("modus_rows_lookahead") || "{}")[lk0]);
  la2.done();
  // ROAD LIMIT wins the status, with a count of the other kinds of flag
  const limText = "Artic Tipper (44t) (44 t, loaded) is over the Weight limit 5 t · Back Lane (OpenStreetMap) (+1 more)";
  const l0 = LA.commit.lines[0];
  const LA2 = JSON.parse(JSON.stringify(LA));
  LA2.clashes.flags.push({ code: "LIMIT", label: "ROAD LIMIT", route_id: l0.route_id, month_index: l0.month_index, discipline: l0.discipline || "", section_id: l0.section_id || "",
    ipt: l0.ipt, text: "Pit → Site: " + limText });
  const la3 = mount(w.LookAhead, { meta: laMeta, who: "t", initialPage: LA2, initialView: "commit" });
  const r0 = la3.el.querySelector(`tr[data-la-line="${lk0}"]`);
  const kinds0 = new Set(LA.clashes.flags.filter(f => `${f.route_id}|${f.discipline || ""}|${f.section_id || ""}|${f.month_index}` === lk0).map(f => f.code)).size;
  const st0 = r0.querySelector("td.rd-status .row-st");
  ok("⭐ ROW DETAILS · Look-ahead: a lorry over a road limit is the row's ONE status, ahead of the line's other flags, with their count (decision 1)",
     norm(st0.textContent) === `Road limit+${kinds0}` /* NARROWED 24 Nov 2026 (own look, B1 stage 2): the shape has no glyph */ /* NARROWED 10 Nov 2026 (wave 2, card 12): the one status chip, its words in sentence case */ && st0.getAttribute("data-row-status") === "bad" && r0.querySelectorAll(".row-st").length === 1, norm(st0.textContent));
  const d0 = la3.el.querySelector(`[data-rd-details="la-${lk0}"]`);
  ok("ROW DETAILS · ...and the details spell it out first, the limit sentence in full, then each other flag",
     d0.querySelector(".rd-i.rd-wide dt").textContent === "Road limit" && d0.textContent.includes(limText) && d0.querySelectorAll(".rd-i.rd-wide.rd-bad").length >= kinds0 + 1);
  la3.done();

  // ============================== 2a. the Dashboard's Sites filter and the chart buttons (2 Nov 2026) ==============================
  {
    const LOCS = [{ id: "L1", name: "Alpha Quarry", loc_type: "Quarry" }, { id: "L2", name: "Beta Compound", loc_type: "Compound" }, { id: "L9", name: "Zed Site", loc_type: "Site" }];
    const dS = mount(w.Dashboard, { meta: dMeta, initialData: CL, initialGates: JSON.parse(JSON.stringify(GA)), initialWeek: WK, initialTarget: CTX, initialLocations: LOCS });
    await settle(30);
    const menu = () => dS.el.querySelector('[data-sites-menu="1"]');
    const summ = () => menu().querySelector("summary").textContent.trim();
    const boxFor = (name) => [...menu().querySelectorAll(".sites-opt")].find(l => l.textContent.includes(name)).querySelector("input");
    ok("SITES · the filter row has one button reading 'All sites', and a tick box for EVERY location, grouped by the type typed on Locations",
       summ() === "All sites ▾" && menu().querySelectorAll(".sites-opt input").length === 3
       && [...menu().querySelectorAll(".sites-type")].map(x => x.textContent).join("|") === "Quarry|Compound|Site"
       && dS.el.querySelector(".fchip") == null);
    const lines0 = (dS.el.querySelector(".applied-row") || {}).textContent || "";
    click(boxFor("Alpha"));
    await settle(10);
    ok("SITES · a site both ends of the fixture's lines touch keeps every line; the button, the chip and the kicker say one site",
       summ() === "1 site ▾" && /Sites: Alpha Quarry/.test(dS.el.querySelector(".fchip").textContent) && /1 SITE/i.test(dS.el.querySelector(".kicker").textContent)
       && (dS.el.querySelector(".applied-row").textContent.match(/(\d+) forecast month/) || [])[1] === (lines0.match(/(\d+) forecast month/) || [])[1]);
    click(boxFor("Alpha")); click(boxFor("Zed"));
    await settle(10);
    ok("SITES · a site no line starts or ends at leaves no lines (the CLP's rule), narrows Gate arrivals to its gates, and the carbon target says scheme-wide",
       /^0 plan lines in view|0 plan line/.test(dS.el.querySelector(".applied-row").textContent) && dS.el.querySelector("[data-gate-arrivals]").getAttribute("data-gate-arrivals") === "none"
       && /No gates at these sites/.test(dS.el.querySelector("[data-gate-arrivals]").textContent)
       && /scheme-wide/.test(dS.el.querySelector("[data-carbon-target]").textContent));
    click([...dS.el.querySelectorAll(".fchip button")][0]);
    await settle(10);
    ok("SITES · the chip's × and the menu's Clear put every site back",
       summ() === "All sites ▾" && dS.el.querySelector(".fchip") == null && !/scheme-wide/.test(dS.el.querySelector("[data-carbon-target]").textContent));
    const tools = [...dS.el.querySelectorAll("[data-chart-tools] button")];
    ok("CHART BUTTONS · every chart on the Dashboard has a Copy and a Download button, each named for a screen reader with the chart's title",
       tools.length >= 16 && tools.every(b => /^(Copy|Download) chart: \S/.test(b.getAttribute("aria-label"))) && tools.filter(b => b.className.includes("chart-tool-copy")).length === tools.length / 2
       && tools.some(b => b.getAttribute("aria-label") === "Copy chart: Top routes by tonnage"));
    dS.done();
  }

  // ============================== 2. the Dashboard: gates, Today, the route table ==============================
  const GA2 = JSON.parse(JSON.stringify(GA));
  const d = mount(w.Dashboard, { meta: dMeta, initialData: CL, initialGates: GA2, initialWeek: WK, initialTarget: CTX });
  await settle(30);
  dotCheck("Gate arrivals", tableOf(d.el, "gates"));
  dotCheck("Dashboard Today", tableOf(d.el, "today"));
  ["Tonnes", "Loads", "Lorries"].forEach(u => { pressUnit(d.el.querySelector('[data-rd-card="dashboard"]'), u); dotCheck(`Dashboard route table in ${u}`, tableOf(d.el, "dashboard")); });
  // gates, nothing lost
  const gT = tableOf(d.el, "gates");
  const gRows = GA2.gates.map(g => ({ name: g.gate_id, text: rowText(gT.querySelector(`tr[data-ga-gate="${g.gate_id}"]`)), facts: [
    ["location", g.location_name], ["gate", g.gate_name], ...(g.teams || []).map(t => ["team at the gate", F.teamText(t)]),
    ["arrivals a day", F.gaN1(g.arrivals_per_day)], ["laden a day", `Laden a day ${F.gaN1(g.laden_per_day)}`], ["coming to load a day", `Coming to load a day ${F.gaN1(g.empty_per_day)}`],
    ...(g.per_team || []).map(t => ["each team's figure", `${F.teamText(t.team)}, a day ${F.gaN1(t.arrivals_per_day)}`]),
    ["average gap", g.gap_minutes == null ? "No approved arrivals" : `One every ${F.gaMin(g.gap_minutes)} if arrivals are spread evenly`],
    ["check-in", g.gate_minutes == null ? "not typed" : `${+g.gate_minutes} min a lorry`], ["status word", F.gaFlagWord(g)], ["the server's reason", g.reason],
    ["origin share note", g.origin_share_note], ["pending lines", g.pending_lines > 0 ? `${g.pending_lines} pending line${g.pending_lines === 1 ? "" : "s"} would add ${F.gaN1(g.pending_per_day)} a day here once approved.` : null],
  ] }));
  const nGa = lost("Gate arrivals", gRows);
  ok("ROW DETAILS · Gate arrivals: three gates or more get a '+N more' chip, never a third chip",
     [...gT.querySelectorAll("tr.rd-row")].every(tr => tr.querySelectorAll(".rd-chip").length <= 2));
  // Today, nothing lost
  const tT = tableOf(d.el, "today");
  const todayRows = [];
  WK.commit.lines.forEach(l => (l.days || []).forEach(dd => { if (dd.day_date === WK.today && ((dd.planned_qty || 0) > 0 || dd.actual_qty != null)) todayRows.push({ l, dd }); }));
  const tdRows = todayRows.map(({ l, dd }) => { const ctx = l.context || {}, dv = dd.derived || {};
    const key = `${l.route_id}|${l.discipline || ""}|${l.section_id || ""}`;
    return { name: key, text: rowText(tT.querySelector(`tr[data-rd="today-${key}"]`)), facts: [
      ["route id", l.route_id], ["origin", ctx.origin_name], ["destination", ctx.dest_name], ["material", l.material_type], ["discipline", l.discipline],
      ["vehicle", ctx.vehicle_short || l.vehicle_type], ["tonnes", F.grp(dv.tonnes)], ["trips", dv.trips == null ? null : F.grp(dv.trips)],
      ["vehicles", dv.vehicles == null ? null : String(dv.vehicles)], ["planned today (old title)", `${F.grp(dd.planned_qty)} ${F.unitLbl(l.unit)}`],
      ["reported (old title)", dd.actual_qty != null ? `${F.grp(dd.actual_qty)} ${F.unitLbl(l.unit)}` : "Not reported yet"],
      ["not routed (old title)", ctx.baked ? null : "not worked out yet, so no distance or vehicles"],
      ["status word", dd.actual_qty != null ? "reported" : dd.status === "confirmed" ? "confirmed" : dd.status === "edited" ? "edited" : "planned"],
    ] }; });
  const nTd = lost("Dashboard Today", tdRows);
  // the route table, nothing lost: the Dashboard's own sums over the fixture's Approved lines (its default filter)
  const rT = tableOf(d.el, "dashboard");
  const agg = {};
  CL.lines.filter(l => l.status === "Approved").forEach(l => {
    const k = `${l.route_id}|${l.discipline || ""}|${l.section_id || ""}`;
    const a = agg[k] || (agg[k] = { l, t: 0, trips: 0, km: 0, co2: 0, peak: null, planned: null, fair: null, source: null, flags: new Set(), actualT: null, bkm: 0 });
    a.t += l.tonnes; a.trips += l.trips; a.km += l.km || 0; a.co2 += l.co2_t || 0; a.bkm += (l.basis_km || 0) * l.trips;
    // 2 Dec 2026 (L4 card T19 · 2): both sides to the strip's cut, for the row detail's dated pair
    a.tCut = (a.tCut || 0) + (l.planned_to_cut_t || 0); if (l.actual_to_cut_t != null) a.actualCut = (a.actualCut || 0) + l.actual_to_cut_t;
    if (l.vehicles != null) a.peak = Math.max(a.peak || 0, l.vehicles);
    if (l.planned && l.planned.eur != null) { a.planned = (a.planned || 0) + l.planned.eur; a.source = l.planned.source; }
    if (l.fair && l.fair.eur != null) { a.fair = (a.fair || 0) + l.fair.eur; (l.fair.flags || []).forEach(x => a.flags.add(x)); }
    if (l.actual_tonnes != null) a.actualT = (a.actualT || 0) + l.actual_tonnes;
  });
  const per = (eur, a) => eur == null ? null : { eur, per_t: a.t > 0 ? eur / a.t : null, per_trip: a.trips > 0 ? eur / a.trips : null, per_km: a.bkm > 0 ? eur / a.bkm : null };
  const cutW = (() => { const m = String(((CL.totals || {}).delivered_to || {}).ends || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${+m[3]} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+m[2] - 1]}` : null; })();
  const dRows = Object.entries(agg).map(([k, a]) => { const l = a.l;
    const facts = [["route id", l.route_id], ["origin", l.origin_name], ["destination", l.dest_name], ["vehicle (short)", l.vehicle_short || F.vehLabel(l.vehicle_type)],
      ["vehicle (full name)", l.vehicle_type], ["discipline", l.discipline], ["section (old title)", l.section_id], ["team", l.ipt ? F.teamText(l.ipt) : null],
      ["distance a trip", l.km_trip == null ? "Not routed yet for this lorry" : (+F.dist(l.km_trip)).toFixed(1)],
      ["cycle", l.cycle_min == null ? "Needs this line's route worked out" : (l.cycle_min / 60).toFixed(2)], ["tonnes", F.grp(a.t)], ["trips", F.grp(a.trips)],
      ["delivered %", a.actualT != null && a.tNow > 0 ? `${(a.actualT * 100 / a.tNow).toFixed(0)} %` : null],   // NARROWED 10 Nov 2026 (finding 19): planned up to this month
      // NARROWED 2 Dec 2026 (L4 card T19 · 2): the detail reads the dated pair (to the strip's cut), then the whole plan
      ["delivered (old title)", a.actualT == null ? "No week actual reported on this line in the months in view"
        : (a.actualCut != null && a.tCut > 0 && cutW) ? `${F.grp(a.actualCut)} t reported of ${F.grp(a.tCut)} t planned to ${cutW} · ${F.grp(a.t)} t planned in all` : `${F.grp(a.actualT)} t reported of ${F.grp(a.t)} t planned`],
      ["lorry-distance", l.baked ? F.grp(F.dist(a.km)) : null], ["tCO₂e", l.baked ? a.co2.toFixed(1) : null], ["peak vehicles", a.peak == null ? null : String(a.peak)],
      ["trips a day per vehicle (old title)", l.cycles_per_vehicle_day ? String(l.cycles_per_vehicle_day) : null],
      ["planned", a.planned == null ? "rate not set" : `${cur}${F.grp(a.planned)}`], ["quote / target tag", a.source === "target" ? "target" : a.source === "route" ? "quote" : null],
      ["fair", a.fair == null ? (l.baked ? "No diesel index" : "Not routed yet, so no distance") : `${cur}${F.grp(a.fair)}`],
      ["fair per tonne", a.fair != null && a.t > 0 ? (a.fair / a.t).toFixed(2) : null], ["winter", a.flags.has("WINTER") ? "winter" : null], ["thaw", a.flags.has("THAW") ? "thaw" : null]];
    triple(per(a.planned, a)).forEach(x => facts.push(["planned per unit (old title)", x]));
    triple(per(a.fair, a)).forEach(x => facts.push(["fair per unit (old title)", x]));
    return { name: k, text: rowText(rT.querySelector(`tr[data-rd="dash-${k}"]`)), facts }; });
  const nDash = lost("Dashboard route table", dRows);
  // the switch on the Dashboard
  const rCard = () => d.el.querySelector('[data-rd-card="dashboard"]');
  pressUnit(rCard(), "Loads");
  const firstKey = Object.keys(agg)[0];
  const qCell = () => d.el.querySelector(`tr[data-rd="dash-${firstKey}"] td.num`);
  ok("ROW DETAILS · Dashboard: Loads makes the quantity column loads (its header says so) and is stored for this page only",
     norm(qCell().textContent) === F.grp(agg[firstKey].trips) && w.localStorage.getItem("modus_units_dashboard") === "loads"
     && [...tableOf(d.el, "dashboard").querySelectorAll("thead th")][1].textContent.startsWith("Loads") && w.localStorage.getItem("modus_units_forecasts") === null);
  // the chevron never picks the line; the row still does
  const rowEl = () => d.el.querySelector(`tr[data-rd="dash-${firstKey}"]`);
  act(() => { rowEl().querySelector("button.rd-chev").click(); });
  ok("ROW DETAILS · Dashboard: the chevron opens the details and does NOT focus the charts on the line",
     !rowEl().classList.contains("is-picked") && rowEl().querySelector("button.rd-chev").getAttribute("aria-expanded") === "true");
  act(() => { rowEl().querySelector("td.num").click(); });
  ok("ROW DETAILS · ...a click on the row itself still does", rowEl().classList.contains("is-picked"));
  const sortSel = d.el.querySelector('select[aria-label="Sort the route table by"]');
  ok("ROW DETAILS · Dashboard: the 'Sort by' list keeps all 13 of the old headers' sorts (decision 4)",
     !!sortSel && [...sortSel.options].map(o => o.value).join(",") === "route_id,discipline,t,trips,peakVeh,deliveredPct,dist,cycleH,km,co2,planned,fair,fairPerT");
  d.done();
  const d2 = mount(w.Dashboard, { meta: dMeta, initialData: CL, initialGates: GA2, initialWeek: WK, initialTarget: CTX });
  await settle(30);
  ok("ROW DETAILS · ...the Dashboard comes back in Loads, with that row's details still open",
     d2.el.querySelector('[data-rd-card="dashboard"] button[aria-pressed="true"]').textContent === "Loads"
     && d2.el.querySelector(`tr[data-rd="dash-${firstKey}"] button.rd-chev`).getAttribute("aria-expanded") === "true");
  d2.done();
  // ROAD LIMIT on the Dashboard's route table
  const CLL = JSON.parse(JSON.stringify(CL));
  const limLine = CLL.lines.find(l => l.baked && l.status === "Approved");
  CLL.lines.filter(l => l.route_id === limLine.route_id && l.vehicle_type === limLine.vehicle_type).forEach(l => { l.limit = { count: 2, text: limText, kind: "weight", checked_at: "2026-10-13T09:00:00Z" }; });
  const d3 = mount(w.Dashboard, { meta: dMeta, initialData: CLL, initialTarget: CTX });
  await settle(30);
  const limKey = `${limLine.route_id}|${limLine.discipline || ""}|${limLine.section_id || ""}`;
  const limRow = d3.el.querySelector(`tr[data-rd="dash-${limKey}"]`);
  ok("⭐ ROW DETAILS · Dashboard: a line whose lorry is over a road limit reads ROAD LIMIT in its status, the sentence in its details (decision 3)",
     limRow.querySelector(".row-st").getAttribute("data-row-status") === "bad" && norm(limRow.querySelector(".row-st").textContent) === "Road limit" /* NARROWED 24 Nov 2026 (own look): no glyph */ /* NARROWED 10 Nov 2026 (wave 2, card 12): the one status chip, its words in sentence case */
     && rowText(limRow).includes(limText) && rowText(limRow).includes("Checked 13 Oct 2026"));
  const others = [...d3.el.querySelectorAll('table[data-rd-table="dashboard"] tr.rd-row')].filter(tr => tr !== limRow).map(tr => norm(tr.querySelector(".row-st").textContent));
  ok("ROW DETAILS · ...the other lines read Clear or Not routed, nothing else", others.length > 0 && others.every(x => x === "Clear" || x === "Not routed" /* NARROWED 24 Nov 2026 (own look): no glyph */), others.join("|"));
  d3.done();

  // ============================== 3. Forecasts ==============================
  const f = mount(w.Forecasts, { meta: dMeta, who: "tester", access: plannerAcc, onEdit(){}, onChanged(){}, initialRows: rowsFix, initialCost: CL, initialTarget: CTX });
  ["Tonnes", "Loads", "Lorries"].forEach(u => { pressUnit(f.el, u); dotCheck(`Forecasts in ${u}`, tableOf(f.el, "forecasts")); });
  pressUnit(f.el, "Tonnes");
  const fT = tableOf(f.el, "forecasts");
  const fg = {};
  rowsFix.forEach(r => { const k = [r.route_id, r.discipline || "", r.section_id || ""].join("|");
    const g = fg[k] || (fg[k] = { r, n: 0, q: 0, min: r.month_index, max: r.month_index, st: new Set() });
    g.n += 1; g.q += +r.quantity || 0; g.min = Math.min(g.min, r.month_index); g.max = Math.max(g.max, r.month_index); g.st.add(r.status); });
  const fc = {};
  CL.lines.forEach(l => { const k = [l.route_id, l.discipline || "", l.section_id || ""].join("|");
    const e = fc[k] || (fc[k] = { t: 0, trips: 0, bkm: 0, planned: null, fair: null, source: null, baked: 0, n: 0, flags: new Set() });
    e.n += 1; e.t += l.tonnes || 0; e.trips += l.trips || 0; e.bkm += (l.basis_km || 0) * (l.trips || 0); if (l.baked) e.baked += 1;
    if (l.planned && l.planned.eur != null) { e.planned = (e.planned || 0) + l.planned.eur; e.source = l.planned.source; }
    if (l.fair && l.fair.eur != null) { e.fair = (e.fair || 0) + l.fair.eur; (l.fair.flags || []).forEach(x => e.flags.add(x)); } });
  const fRows = Object.entries(fg).map(([k, g]) => { const r = g.r, c = fc[k] || {}, rt = routes.find(x => x.route_id === r.route_id) || {};
    const yr = (mi) => 2026 + Math.floor((mi - 1) / 12), years = yr(g.min) === yr(g.max) ? String(yr(g.min)) : `${yr(g.min)}–${yr(g.max)}`;
    const status = g.st.size === 1 ? [...g.st][0] : "Mixed";
    const pu = c.planned != null ? { eur: c.planned, per_t: c.t > 0 ? c.planned / c.t : null, per_trip: c.trips > 0 ? c.planned / c.trips : null, per_km: c.bkm > 0 ? c.planned / c.bkm : null } : null;
    const fu = c.fair != null ? { eur: c.fair, per_t: c.t > 0 ? c.fair / c.t : null, per_trip: c.trips > 0 ? c.fair / c.trips : null, per_km: c.bkm > 0 ? c.fair / c.bkm : null } : null;
    const facts = [["route id", r.route_id], ["discipline", r.discipline], ["section", r.section_id], ["origin", rt.origin], ["destination", rt.dest],
      ["team", r.ipt ? F.teamText(r.ipt) : "No team"], ["material", r.material_type], ["description (old title)", r.material_description],
      ["vehicle", F.vehLabel(r.vehicle_type)], ["vehicle (full name, old title)", r.vehicle_type],
      /* NARROWED 1 Dec 2026 (L4 finding 5): the months as a count and the month they start ("3 months · Mar 2026"), not "3, 2026";
         a line typed in tonnes shows its figure once, on the Tonnes row, which must then be the typed figure */
      ["months (count)", `${g.n} month${g.n === 1 ? "" : "s"} · `], ["months (first year)", String(yr(g.min))],
      ["total as typed", r.unit === "t" && fc[k] && F.grp(c.t) === F.fmt(g.q, "t") ? F.grp(c.t) : `${F.fmt(g.q, r.unit)} ${r.unit === "m3" ? "m³" : r.unit}`],
      ["planned", c.planned == null ? "rate not set" : `${cur}${F.grp(c.planned)}`], ["target tag", c.source === "target" ? "target" : null],
      ["fair", c.fair == null ? (c.baked < c.n ? "Not routed yet for this vehicle, so no distance and no fair price" : "No diesel index") : `${cur}${F.grp(c.fair)}`],
      ["status", status], ["reject reason (old title, full)", r.reject_reason], ["submitted by (old row title)", "tester (you)"]];
    triple(pu).forEach(x => facts.push(["planned per unit (old title)", x]));
    triple(fu).forEach(x => facts.push(["fair per unit (old title)", x]));
    return { name: k, text: rowText(fT.querySelector(`tr[data-fc-line="${k}"]`)), facts }; });
  const nFc = lost("Forecasts", fRows);
  const stOf = (k) => norm(fT.querySelector(`tr[data-fc-line="${k}"] .row-st`).textContent);
  const rej = Object.keys(fg).find(k => k.startsWith("R3|"));
  ok("ROW DETAILS · Forecasts: a rejected line's status reads Rejected (red), its reason in full in the details",
     stOf(rej) === "Rejected" /* NARROWED 24 Nov 2026 (own look): no glyph */ && rowText(fT.querySelector(`tr[data-fc-line="${rej}"]`)).includes("Wrong month: move it to November"));
  f.done();
  const f2 = mount(w.Forecasts, { meta: dMeta, who: "tester", access: plannerAcc, onEdit(){}, onChanged(){}, initialRows: rowsFix, initialCost: CLL, initialTarget: CTX });
  const fT2 = tableOf(f2.el, "forecasts");
  const limFk = [limLine.route_id, limLine.discipline || "", limLine.section_id || ""].join("|");
  const limFr = fT2.querySelector(`tr[data-fc-line="${limFk}"]`);
  ok("⭐ ROW DETAILS · Forecasts: the same line reads ROAD LIMIT before Pending or Approved, so an approver sees it first; the sentence in the details",
     norm(limFr.querySelector(".row-st").textContent) === "Road limit" /* NARROWED 24 Nov 2026 (own look): no glyph */ /* NARROWED 10 Nov 2026 (wave 2, card 12): the one status chip, its words in sentence case */ && rowText(limFr).includes(limText) && rowText(limFr).includes("Approval"));
  f2.done();
  ok("ROW DETAILS · the nothing-lost checks covered every table: Look-ahead, gates, Today, the route table and Forecasts each with ten fields or more",
     [nLa, nGa, nTd, nDash, nFc].every(n => n >= 10), [nLa, nGa, nTd, nDash, nFc].join(" / "));
  w.fetch = () => new Promise(() => {});
}

// ---- 13 Oct 2026 (speed): the compiled app kept in the browser ----------------------------------------------
// The small plain script after the app compiles the app once and keeps it in localStorage (modus_app_js), keyed by
// a hash of the app's text and Babel's version. Run here in a fresh jsdom per "page load", with a stand-in Babel
// that counts its compiles: the first load compiles and keeps; the next one runs the kept code and compiles
// nothing; a changed app compiles again and REPLACES the one entry; with storage refusing writes it still runs;
// a compile that throws falls back to Babel's own pass. Not covered: the real Babel's output (the browser check,
// 13 Oct: first load 1.4 s, later loads 0.14 s to the first read, every page working).
function keptAppLoader(){
  const loader = (html.match(/<\/script>\n<script>\n(\/\* 13 Oct 2026 \(speed\)[\s\S]*?)<\/script>\n<\/body>/) || [])[1];
  ok("SPEED: the loader is the plain script right after the app, before </body>", !!loader && html.includes('<script type="text/babel" data-presets="react">'));
  if (!loader) return;
  const page = (appSrc, store, babelOpts) => {
    const d = new JSDOM(`<!doctype html><html><body><div id="root"></div><script type="text/babel" data-presets="react">${appSrc}</script></body></html>`,
                        { runScripts: "dangerously", url: "https://wayscope.test/" });   // the loader appends a <script>: it must run, as in a browser
    const win = d.window;
    const calls = { transform: 0, disabled: 0, fallback: 0, presets: null };
    const realLs = win.localStorage;
    Object.entries(store).forEach(([k, v]) => realLs.setItem(k, v));
    if (babelOpts && babelOpts.refuseWrites) {
      Object.defineProperty(win, "localStorage", { value: { getItem: (k) => realLs.getItem(k), setItem: () => { throw new Error("QuotaExceededError"); }, removeItem: (k) => realLs.removeItem(k) } });
    }
    win.Babel = { version: (babelOpts && babelOpts.version) || "7.23.10",
      disableScriptTags(){ calls.disabled += 1; },
      transformScriptTags(){ calls.fallback += 1; },
      transform(src, opts){ calls.transform += 1; calls.presets = opts.presets;
        if (babelOpts && babelOpts.throws) throw new Error("boom");
        return { code: `window.RAN = (window.RAN || 0) + 1; window.SRC = ${JSON.stringify(src)};` }; } };
    win.eval(loader);
    const out = {}; for (let i = 0; i < realLs.length; i++) out[realLs.key(i)] = realLs.getItem(i === -1 ? "" : realLs.key(i));
    return { win, calls, store: out };
  };
  const p1 = page("APP v1", {});
  ok("SPEED: the first load compiles once with the script's presets, keeps the result, and runs it once (Babel's own pass is switched off)",
     p1.calls.disabled === 1 && p1.calls.transform === 1 && JSON.stringify(p1.calls.presets) === '["react"]' && p1.win.RAN === 1
     && p1.win.SRC === "APP v1" && p1.win.MODUS_APP_FROM === "compiled" && JSON.parse(p1.store.modus_app_js).code.includes("window.RAN"));
  const p2 = page("APP v1", p1.store);
  ok("⭐ SPEED: the next load runs the kept code and compiles nothing", p2.calls.transform === 0 && p2.win.RAN === 1 && p2.win.MODUS_APP_FROM === "kept");
  const p3 = page("APP v2", p2.store);
  ok("SPEED: a changed app (a deploy) compiles again and replaces the one entry: storage never grows",
     p3.calls.transform === 1 && p3.win.SRC === "APP v2" && Object.keys(p3.store).filter(k => k.startsWith("modus_app")).length === 1
     && JSON.parse(p3.store.modus_app_js).k !== JSON.parse(p2.store.modus_app_js).k);
  const p4 = page("APP v2", p3.store, { version: "7.99.0" });
  ok("SPEED: a different Babel version never reuses code compiled by another", p4.calls.transform === 1 && p4.win.MODUS_APP_FROM === "compiled");
  const p5 = page("APP v3", {}, { refuseWrites: true });
  ok("SPEED: with storage refusing the write (a full quota, a private window) the app still runs, compiled", p5.win.RAN === 1 && p5.calls.fallback === 0);
  const p6 = page("APP v4", {}, { throws: true });
  ok("SPEED: a compile that throws falls back to Babel's own pass, so the page behaves exactly as before",
     p6.calls.fallback === 1 && !p6.win.RAN && p6.win.MODUS_APP_FROM === "babel");
  const p7 = page("APP v1", { modus_app_js: "{not json" });
  ok("SPEED: a damaged kept entry is ignored and replaced", p7.calls.transform === 1 && p7.win.RAN === 1 && JSON.parse(p7.store.modus_app_js).k);
}

// ---- 14 Oct 2026 (D9, the mobile shell): the Portal on a phone, in a real DOM ---------------------------------------
// The Portal mounted with matchMedia answering "(max-width: 767px)", once as a team code (the stand's "demo" visitor:
// role ipt, cannot approve) and once as the planner, then turned to a desktop width through the same media query's
// change event. The Look-ahead reads the backend harness's own fixture (lookahead_page.json); every other read never
// settles. Checked: no rail on a phone, the four tabs in the tenant's words, the desk pages as the "open on a desktop"
// card (the page itself never mounted), the phone Look-ahead's day strip, figures, order, team names and details, the
// Day sheet's request, and that NOTHING on a phone can write: no input, select or textarea, no write button, no fetch
// with a method. NOT covered (jsdom has no layout): the 48 px boxes, no sideways scroll, the looks and accents — the
// browser matrix measured those (notes/session-1014-mobile-shell.md).
async function phoneShellDom(){
  const LA = FIX("lookahead_page.json"), CL = FIX("cost_lines.json");
  const calls = [];
  w.fetch = (url, opt) => {
    calls.push({ url: String(url), method: (opt && opt.method) || "GET" });
    if (/\/api\/lookahead\?bucket=commit$/.test(String(url))) return reply(200, LA);
    if (/\/api\/costing\/lines\?status=All$/.test(String(url))) return reply(200, CL);
    if (/\/api\/forecast-weeks\/day-sheet\?/.test(String(url))) return reply(200, "pdf");
    return new Promise(() => {});
  };
  w.URL.createObjectURL = () => "blob:day-sheet"; w.URL.revokeObjectURL = () => {};
  let mqHandler = null, narrowNow = true;
  const mm = w.matchMedia;
  w.matchMedia = (q) => ({ get matches(){ return q === "(max-width: 767px)" && narrowNow; }, media: q,
    addListener(f){ if(q === "(max-width: 767px)") mqHandler = f; }, removeListener(){},
    addEventListener(t, f){ if(q === "(max-width: 767px)") mqHandler = f; }, removeEventListener(){} });
  const TEAM_ACC = { role: "ipt", label: "North Team", ipt: "IPT1", can_approve: false, ipt_locked: true, ipt_required: false, demo: false, ipts: ["IPT1", "IPT2"] };
  const meta = { ...metaMin, months: { start_year: 2026, count: 60 } };
  const mountPortal = async (role, pageId) => {
    w.localStorage.setItem("modus_page", pageId || "dashboard");
    try { w.history.replaceState(null, "", "#" + (pageId || "dashboard")); } catch(e){}
    const el = w.document.createElement("div"); w.document.body.appendChild(el);
    const r = w.ReactDOM.createRoot(el);
    await act(async () => { r.render(w.React.createElement(w.Portal, { role, who: "Tester", meta, metaErr: false, vehLang: "en", onPage(){} })); });
    await settle(5);
    return { el, done: async () => { await act(async () => { r.unmount(); }); el.remove(); } };
  };
  const tabs = (el) => [...el.querySelectorAll("nav.phone-tabs > button")];
  const tabText = (b) => b.querySelector("span").textContent.trim();
  const WRITE_WORDS = /^(Confirm|Re-open|Export|Save|Submit|Approve|Reject|Delete|Add|check now|re-check|Spread)/i;

  // -- a team code on a phone
  const t = await mountPortal(TEAM_ACC, "dashboard");
  ok("⭐ PHONE: below 768 px the rail is not drawn; a bottom tab bar of four is (Dashboard, Look-ahead, Route map, More), the NAV's own words",
     !t.el.querySelector("aside.rail") && tabs(t.el).map(tabText).join("|") === "Dashboard|Look-ahead|Route map|More"
     && t.el.querySelector("nav.phone-tabs").getAttribute("aria-label") === "Pages");
  ok("PHONE: the open page's tab is marked (aria-current=page and is-on); More says whether its sheet is open",
     tabs(t.el)[0].getAttribute("aria-current") === "page" && tabs(t.el)[0].classList.contains("is-on")
     && tabs(t.el)[3].getAttribute("aria-expanded") === "false" && tabs(t.el)[3].getAttribute("aria-controls") === "phone-more");
  ok("PHONE: the Dashboard has no big-screen switch on a phone (the Dashboard itself is drawn: its six cards)", !!t.el.querySelector('[data-guide="dash-figures"]') && !t.el.querySelector('[data-guide="dash-wall"]')
     && ![...t.el.querySelectorAll("button")].some(b => /Big screen/.test(b.textContent)));
  await act(async () => { tabs(t.el)[1].dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await settle(5);
  const ph = () => t.el.querySelector('[data-phone-page="lookahead"]');
  ok("⭐ PHONE: the Look-ahead tab opens the phone Look-ahead (one read of /lookahead), not the desk grid",
     !!ph() && !t.el.querySelector('[data-rd-table="lookahead"]') && !t.el.querySelector('[data-guide="lookahead-tabs"]')
     && calls.some(c => c.url === "/api/lookahead?bucket=commit" && c.method === "GET"));
  const dayBtns = () => [...ph().querySelectorAll(".ph-days > button")];
  const shown = () => (dayBtns().find(b => b.getAttribute("aria-pressed") === "true") || {}).textContent;
  const weekdays = LA.commit.lines[0].days.map(d => d.day_date).filter(iso => !w.__F.isWeekend(iso));
  ok("PHONE: the date strip is the week's five weekdays, today pressed first (the fixture's today)",
     dayBtns().length === 5 && dayBtns().map(b => b.textContent).join("|") === weekdays.map(iso => w.__F.dayName(iso) + " " + w.__F.dayNum(iso)).join("|")  /* NARROWED 27 Oct (UI fix 10): the button text has a real space, "Mon 26" */
     && shown() === w.__F.dayName(LA.today) + " " + w.__F.dayNum(LA.today) && ph().querySelector("[data-ph-day]").getAttribute("data-ph-day") === LA.today);
  // the day's figures are the server's own, summed over the lines with something planned that day
  const dayRows = (iso) => LA.commit.lines.map(l => ({ l, d: l.days.find(x => x.day_date === iso) }))
    .filter(x => x.d && ((+x.d.planned_qty || 0) > 0 || ((x.d.derived || {}).trips || 0) > 0));
  const figs = () => [...ph().querySelectorAll(".ph-figs > span")].map(s => s.textContent.replace(/\s+/g, " ").trim());
  const sumOf = (rows, k) => rows.reduce((a, x) => a + ((x.d.derived || {})[k] || 0), 0);
  const rT = dayRows(LA.today);
  // 25 Nov 2026 (the Look-ahead rethink, task A): the day is its SITES (the server's commit.sites, in its order; an older
  // page with none gives one site a line, in the lines' order), every site listed and folded to start
  const lkOf = (l) => `${l.route_id}|${l.discipline || ""}|${l.section_id || ""}|${l.month_index}`;
  const siteIds = (rows) => { const keys = new Set(rows.map(x => lkOf(x.l)));
    return LA.commit.sites ? LA.commit.sites.filter(s => s.lines.some(k => keys.has(k))).map(s => String(s.id || ""))
                           : LA.commit.lines.filter(l => keys.has(lkOf(l))).map(lkOf); };
  const openSites = (el) => [...el.querySelectorAll(".ph-site-b")].filter(b => b.getAttribute("aria-expanded") === "false").forEach(b => click(b));
  // NARROWED 25 Nov 2026 (task A; card 1): the fourth figure is the day's sites, not its lines
  ok("⭐ PHONE: the day card's figures are the server's for that day: tonnes, loads, lorries (routed lines), sites",
     figs().join("|") === [`${w.__F.grp(sumOf(rT, "tonnes"))}t`, `${w.__F.grp(sumOf(rT, "trips"))}loads`,
                           `${rT.some(x => x.l.context.baked) ? w.__F.grp(rT.filter(x => x.l.context.baked).reduce((a, x) => a + (x.d.derived.vehicles || 0), 0)) : "—"}${rT.some(x => !x.l.context.baked) && rT.some(x => x.l.context.baked) ? "lorries, routed lines" : "lorries"}`,
                           `${siteIds(rT).length}site${siteIds(rT).length === 1 ? "" : "s"}`].join("|"), figs().join("|"));
  const lineEls = () => [...ph().querySelectorAll(".ph-line")];
  const tonnesOf = (el) => { const k = el.getAttribute("data-ph-line"); const x = rT.find(y => `${y.l.route_id}|${y.l.discipline || ""}|${y.l.section_id || ""}|${y.l.month_index}` === k); return x ? (x.d.derived.tonnes || 0) : -1; };
  // REVERSED 25 Nov 2026 (task A; card 1): no longer the six heaviest lines and "Show N more": one row a SITE in the server's
  // order, folded to start (no line drawn); opened, every line planned that day is there once
  ok("PHONE: one row a site with something planned that day, in the server's order, folded to start",
     [...ph().querySelectorAll("[data-ph-site]")].map(e => e.getAttribute("data-ph-site")).join("|") === siteIds(rT).join("|")
     && lineEls().length === 0 && [...ph().querySelectorAll(".ph-site-b")].every(b => b.getAttribute("aria-expanded") === "false")
     && !/Show \d+ more line|Show fewer lines/.test(ph().textContent));
  openSites(ph());
  ok("PHONE: ...opened, every line planned that day is listed once (no 'Show N more')",
     lineEls().length === rT.length && new Set(lineEls().map(e => e.getAttribute("data-ph-line"))).size === rT.length && tonnesOf(lineEls()[0]) >= 0);
  ok("🔴 PHONE: team NAMES on the phone Look-ahead, never an id", !/\bIPT ?\d\b/i.test(ph().textContent) && /Team \d|North Team|No team/i.test(ph().textContent));
  const first = lineEls()[0], fb = first.querySelector("button"), fdl = first.querySelector("dl");
  ok("PHONE: a line's facts are shut until it is tapped (a native button, aria-expanded / aria-controls)",
     fb.getAttribute("aria-expanded") === "false" && fdl.hidden === true && fb.getAttribute("aria-controls") === fdl.id);
  click(fb);
  ok("PHONE: ...and a tap shows them (route, vehicle, plan, lorries, the week's state)",
     fb.getAttribute("aria-expanded") === "true" && fdl.hidden === false && /Route/.test(fdl.textContent) && /Plan/.test(fdl.textContent) && /This week/.test(fdl.textContent));
  const other = weekdays.find(iso => iso !== LA.today);
  click(dayBtns().find(b => b.textContent === w.__F.dayName(other) + " " + w.__F.dayNum(other)));
  ok("PHONE: another day in the strip shows that day's card (and shuts the open facts)",
     ph().querySelector("[data-ph-day]").getAttribute("data-ph-day") === other && shown() === w.__F.dayName(other) + " " + w.__F.dayNum(other)
     && [...ph().querySelectorAll(".ph-line > button")].every(b => b.getAttribute("aria-expanded") === "false"));
  // nothing on a phone writes: no input, no select, no textarea, no write button, no request with a method
  const writeBtns = (el) => [...el.querySelectorAll("button")].filter(b => WRITE_WORDS.test(b.textContent.trim()));
  ok("⭐ PHONE WATCHER: the phone Look-ahead has no input, select or textarea and no write button (Confirm, Re-open, Save…)",
     !ph().querySelector("input, select, textarea") && writeBtns(ph()).length === 0, writeBtns(ph()).map(b => b.textContent).join(","));
  await act(async () => { [...ph().querySelectorAll("button")].find(b => /Day sheet/.test(b.textContent)).dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await settle(5);
  ok("⭐ PHONE: the Day sheet asks for the shown day of the open week (a GET; the file is named after the day)",
     calls.some(c => c.url === `/api/forecast-weeks/day-sheet?bucket=commit&day=${other}` && c.method === "GET"));
  ok("🔴 PHONE WATCHER: not one request from the phone pages carries a method other than GET", calls.every(c => c.method === "GET"),
     calls.filter(c => c.method !== "GET").map(c => c.method + " " + c.url).join(", "));
  // More: the desk pages, each the card on a phone
  click(tabs(t.el)[3]);
  const sheet = () => t.el.querySelector("#phone-more");
  ok("PHONE: More opens a sheet (a dialog) with the pages made for a desk this role can see, and the user guide",
     !!sheet() && sheet().getAttribute("role") === "dialog" && tabs(t.el)[3].getAttribute("aria-expanded") === "true"
     // NARROWED 22 Oct 2026 (abnormal loads, S16 / B5): + Abnormal loads, a Plan-group desk page a team sees
     // NARROWED 27 Oct 2026 (stockpile forecast, D4 a): + Stockpiles, a Plan-group desk page a team reads
     // NARROWED 29 Oct 2026 (task 3a): + Pours, a Plan-group desk page a team plans on its own lines
     // NARROWED 29 Oct 2026 (the Simulation's own page): Simulation first, under "Read here, plan on a desktop"; the desk pages under "Made for a desktop"
     // NARROWED 31 Oct 2026 (task 4a, PR 3a): + CLP documents, a Plan-group desk page every login has (a team: its own CLPs)
     && [...sheet().querySelectorAll("button.phone-more-item span:not(.pm-note)")].map(s => s.textContent).join("|") === "Simulation|Submit forecast|Forecasts|Carbon planner|Abnormal loads|Stockpiles|Pours|CLP documents"
     && [...sheet().querySelectorAll("h3")].map(h => h.textContent).join("|") === "Read here|Open on a computer or tablet"   // NARROWED 10 Nov 2026 (UI fix phone 2)
     && !!sheet().querySelector('a[href^="/help/?role="][target="_blank"]'));
  ok("PHONE: ...a team code's sheet holds no Data or Config page (the role's own pages only)", !/Locations|Routes|Zones|Config/.test(sheet().textContent));
  await act(async () => { w.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  ok("PHONE: Escape shuts the sheet", !sheet() && tabs(t.el)[3].getAttribute("aria-expanded") === "false");
  click(tabs(t.el)[3]);
  click([...sheet().querySelectorAll("button.phone-more-item")].find(b => /Forecasts/.test(b.textContent)));
  const desk = () => t.el.querySelector("[data-desk-only]");
  ok("⭐ PHONE: a desk page on a phone is the card \"Open on a desktop to edit this.\" with its own name, never the page",
     !!desk() && desk().querySelector("h2").textContent === "Forecasts" && desk().querySelector(".do-lead").textContent === "Approve, change and withdraw forecast lines." && /Open it on a computer or a tablet\./.test(desk().textContent)   // NARROWED 10 Nov 2026 (UI fix phone 2)
     && !t.el.querySelector('[data-rd-table="forecasts"], table') && !sheet() && w.location.hash === "#forecasts" && tabs(t.el)[3].classList.contains("is-on"));
  ok("🔴 PHONE WATCHER: the desk card has no input and no write button (hidden, not disabled)",
     !t.el.querySelector("main input, main select, main textarea") && writeBtns(t.el.querySelector("main")).length === 0
     && ![...t.el.querySelectorAll("main button")].some(b => b.disabled));
  click([...desk().querySelectorAll("button")].find(b => /Go to the Dashboard/.test(b.textContent)));
  ok("PHONE: its button goes back to the Dashboard", !desk() && tabs(t.el)[0].classList.contains("is-on") && w.location.hash === "#dashboard");
  // a desk page opened by its address (#submit) on a phone is the card too
  await t.done();
  const s2 = await mountPortal(TEAM_ACC, "submit");
  ok("PHONE: a desk page opened by its address (#submit) is the card as well, the matrix never mounted",
     !!s2.el.querySelector("[data-desk-only]") && s2.el.querySelector("[data-desk-only] h2").textContent === "Submit forecast" && !s2.el.querySelector("main input, main select"));
  await s2.done();

  // -- the planner on a phone: the Data pages and Config are desk pages too
  const p = await mountPortal(plannerAcc, "dashboard");
  click(tabs(p.el)[3]);
  // NARROWED 14 Oct 2026 (merged with G3): a planner on a shared CODE also sees Users (G3's first-admin step), a desk page too
  // NARROWED 27 Oct 2026 (F3 c): no longer — Users is for an admin LOGIN only, so the planner's sheet ends at Config
  ok("PHONE: the planner's sheet adds the Data pages and Config (each a desk page), not Users",
     // NARROWED 22 Oct 2026 (abnormal loads): + Abnormal loads after the Carbon planner
     // NARROWED 27 Oct 2026 (stockpile forecast): + Stockpiles after Abnormal loads
     // NARROWED 29 Oct 2026 (task 3a): + Pours after Stockpiles
     // NARROWED 29 Oct 2026 (the Simulation's own page): + Simulation first (it reads on a phone)
     // NARROWED 31 Oct 2026 (task 4a, PR 3a): + CLP documents after Pours
     // NARROWED 5 Nov 2026 (group 6): + Concerns (Track, planners and admins) after CLP documents, a desk page
     [...p.el.querySelectorAll("#phone-more button.phone-more-item span:not(.pm-note)")].map(s => s.textContent).join("|") === "Simulation|Submit forecast|Forecasts|Carbon planner|Abnormal loads|Stockpiles|Pours|CLP documents|Concerns|Locations|Routes|Zones|Config");
  ok("PHONE (with G3): ...and with no Users item, the Users page cannot be reached on a phone by a planner",
     ![...p.el.querySelectorAll("#phone-more button.phone-more-item")].some(b => /Users/.test(b.textContent)));
  click([...p.el.querySelectorAll("#phone-more button.phone-more-item")].find(b => /Config/.test(b.textContent)));
  ok("PHONE: Config on a phone is the card (the Config page, its Save and its JSON never mount)",
     !!p.el.querySelector("[data-desk-only]") && !/Everything \(JSON\)/.test(p.el.textContent) && !p.el.querySelector("main textarea"));
  // turned sideways past 768 px (the media query changes): the desk shell, the rail and the page itself
  narrowNow = false;
  await act(async () => { if (mqHandler) mqHandler({ matches: false }); });
  await settle(5);
  ok("⭐ PHONE → DESK: past 768 px the rail is back, the tab bar gone, and the desk page itself mounts (no card)",
     !!p.el.querySelector("aside.rail") && !p.el.querySelector("nav.phone-tabs") && !p.el.querySelector("[data-desk-only]") && !p.el.querySelector("#phone-more"));
  await p.done();
  w.matchMedia = mm;
}

// ---- 17 Oct 2026: the phone day card shows that DAY's flags --------------------------------------------------------
// PhoneLookAhead mounted with `initialPage` (no fetch): three lines of the backend fixture planned on every weekday, the
// clash rail swapped for four flags — a gate over capacity dated the next weekday on line A, a gate near capacity dated
// today on line B, a route cap dated the next weekday on line B, a road restriction with no date on line C. A dated flag
// belongs on its own day's card only, an undated one on every day (the Day sheet PDF's rule, export.day_sheet_rows; the
// fixture's own dated flags fall on every weekday, so they cannot show the difference). Checked on three days: each
// line's status, its details and the "N lines flagged" count; then the desk grid with the same page, whose row is the
// whole week and so keeps every flag.
// ---- 22 Oct 2026: the Abnormal loads page (S16 / B5) ---------------------------------
async function abnormalDom(){
  const meta = { ...metaMin, months: { start_year: 2026, count: 60 }, ipts: [{ id: "IPT1", label: "North Team" }, { id: "IPT2", label: "Central Team" }] };
  // the engine's real answers for two of the demo loads (abnormal_rules.advice, 22 Oct 2026), as the page read carries them
  const beamAdv = { abnormal: true, regime: "special_order", permission: "special_order", category: "special_order",
    category_words: "Special Order (outside the STGO categories)", lead_words: "Special Order (BE16): apply 10 weeks ahead (the aide memoire; the BE16 form itself says 8: plan on 10)",
    apply_by: "2027-02-01", apply_by_be16: "2027-02-15", notify_by: "2027-04-06", notices: { police_days: 5, rba_days: 5 },
    summary: "Special Order · police 5 days · authorities 5 days · attendant · escort expected",
    lines: ["Special Order needed: length 36 m is over 30 m. The National Highways Abnormal Loads Team decides; approval is not automatic, and road may be refused where water is feasible.",
            "Police notice: 5 clear working days to every force on the route (a Special Order case; overall length over 25.9 m (STGO)); receive by 2027-04-06."],
    notes: [], flags: [{ code: "SO_LEAD_TIME", text: "Special Order not applied for and the lead time has started (apply by 2027-02-01)" }],
    advice_words: "Advice worked out from the typed figures under the rules as read on 16 Oct 2026. Check with the haulier: ESDAL, the police and the road and bridge authorities decide." };
  const unitsAdv = { ...beamAdv, regime: "stgo", permission: "none", category: "cat1", category_words: "STGO Category 1 (up to 50 t on 6 or more axles)", lead_words: null,
    apply_by: null, apply_by_be16: null, notify_by: "2027-03-03", summary: "STGO Cat 1 · police 2 days · attendant · escort expected",
    lines: ["Police notice: 2 clear working days to every force on the route (width over 3 m (STGO)); receive by 2027-03-03."],
    notes: ["No escort is planned for this movement: say what the haulier will provide"],
    flags: [{ code: "NOTICE_LATE", text: "notify by 2027-03-03 has passed and the movement is not marked notified" }] };
  const mv = (id, name, ipt, team, status, adv, extra) => ({ id, name, ipt, team_name: team, status, status_word: status[0].toUpperCase() + status.slice(1),
    origin_id: "L004", origin_name: "Harborough Rail Freight Terminal", dest_id: "L006", dest_name: "Langton Compound", dest_gate_name: "Main gate",
    date_from: "2027-03-08", date_to: "2027-03-12", time_band: "day", movements: 3, return_abnormal: false, width_m: 4.6, height_m: 3.9, length_m: 16.5,
    gross_t: 40, max_axle_t: 9, axle_count: 6, vehicle_type: "low_loader", vehicle_word: "Low-loader", indivisible: true, escort_planned: "none",
    advice: adv, flags: adv.flags, public: status !== "pending", ...(extra || {}) });
  const pageFor = (acc) => {
    const all = [mv("AL001", "Modular office units (4.6 m wide)", "IPT2", "Central Team", "approved", unitsAdv,
                    { routed: true, distance_km: 12.08, duration_hr: 0.253, baked_at: "2026-10-22T16:00:00Z", roads_words: "Roman Way, Doddridge Road, Bowden Lane", has_motorway: false,
                      candidates: [{ id: "P1", source: "here", kind: "turn", words: "Turn right onto Doddridge Road", detail: null, grade: "amber", note: "checked on site" },
                                   { id: "P2", source: "osm", kind: "bridge", words: "Bridge carrying the road: Welland Viaduct (arch)", detail: "the structure's owner assesses it for the load's weight through ESDAL", grade: "grey" }],
                      typed_points: [{ id: "T1", source: "typed", kind: "bridge", place: "Welland bridge", words: "Arch bridge, headroom 3.9 m at the kerb", grade: "red", owner: "Leicestershire CC", measure: "run on the crown", permit: null, works: null, link: null, note: null }],
                      limits_hits: [], route_notes: [], via: [] }),
                 mv("AL002", "32 m precast bridge beams, Melton junction", "IPT1", "North Team", "pending", beamAdv,
                    { date_from: "2027-04-12", date_to: "2027-04-14", time_band: "night", movements: 9, width_m: 2.8, height_m: 4.2, length_m: 36, gross_t: 78, max_axle_t: 11, axle_count: 8, vehicle_word: "Modular trailer" })];
    const mine = acc.ipt ? all.filter(m => m.ipt === acc.ipt) : all;
    const by = {}; mine.forEach(m => { by[m.status] = (by[m.status] || 0) + 1; });
    return { movements: mine, count: mine.length, by_status: by, flagged: mine.filter(m => m.flags.length).length,
      settings: { holidays: { source: "seed", words: "Up to 26 Dec 2028, updated 22 Oct 2026.", count: { "england-and-wales": 83, scotland: 94, "northern-ireland": 103 } }, time_bans: [], nation: "england-and-wales" },
      words: { advice: beamAdv.advice_words, not_modelled: "Not worked out here: bridges and structures and their ratings.",
               structures: "Bridges, railways, overhead lines, crossings, traffic calming and limits marked on the map along the line. Not every road is fully mapped: the survey decides.", counted_apart: "Abnormal loads are counted on their own: never in the lorry counts, the CLP caps, the gate capacity or the carbon totals (D70, D71)." },
      choices: { statuses: [], vehicle_types: [{ key: "low_loader", word: "Low-loader" }, { key: "modular_trailer", word: "Modular trailer" }], escorts: ["none", "attendant", "private", "police"], time_bands: ["day", "night"],
        locations: [{ id: "L004", name: "Harborough Rail Freight Terminal" }, { id: "L006", name: "Langton Compound" }],
        gates: [{ id: "G009", location_id: "L006", name: "Main gate", active: true }],
        transitions: { pending: ["approved", "withdrawn"], approved: ["notified", "moved", "withdrawn", "pending"], notified: ["moved", "withdrawn", "approved"], moved: ["notified"], withdrawn: ["pending"] },
        planner_only: ["approved", "pending"] }, today: "2027-03-04" };
  };
  const calls = [];
  let acc = plannerAcc;
  w.fetch = (url, opt) => {
    const method = (opt && opt.method) || "GET"; calls.push({ url, method, body: opt && opt.body ? JSON.parse(opt.body) : null });
    if (url === "/api/abnormal" && method === "GET") return reply(200, pageFor(acc));
    if (url.startsWith("/api/abnormal/rules?")) return reply(200, unitsAdv);
    if (url === "/api/abnormal" && method === "POST") return reply(200, { ok: true, movement: { name: "Test load", status: "pending" } });
    if (/^\/api\/abnormal\/AL00\d\/status$/.test(url)) return reply(200, { ok: true, movement: { status: "approved", status_word: "Approved" } });
    // phase 3: the documents (a blob), Check the roads again, the planner's own rows
    if (/\/(calendar\.(xlsx|pdf)|esdal\.pdf)$/.test(url)) return reply(200, "%PDF");
    if (/^\/api\/abnormal\/AL00\d\/structures$/.test(url)) return reply(200, { ok: true, structures: 1, candidates: 2, structures_fetched: "2026-10-22T16:00:00Z", note: null });
    if (/^\/api\/abnormal\/AL00\d\/pinch$/.test(url)) return reply(200, { ok: true, pinch: (opt && opt.body ? JSON.parse(opt.body).pinch : []).map((r, i) => ({ ...r, id: r.source === "typed" ? `T${i}` : r.id })) });
    return reply(404, { detail: "no" });
  };
  w.URL.createObjectURL = () => "blob:test"; w.URL.revokeObjectURL = () => {};
  const mount = async (role) => { acc = role; const el = w.document.createElement("div"); w.document.body.appendChild(el); const r = w.ReactDOM.createRoot(el);
    await act(async () => { r.render(w.React.createElement(w.AbnormalPage, { meta, access: role, who: "Tester" })); }); await settle(20);
    return { el, done: async () => { await act(async () => { r.unmount(); }); el.remove(); } }; };
  const TEAM_N = { role: "ipt", label: "North Team", ipt: "IPT1", can_approve: false, ipt_locked: true, ipt_required: false, demo: false, ipts: ["IPT1", "IPT2"] };
  const btns = (el) => [...el.querySelectorAll("button")].map(b => b.textContent.trim());
  const rowOf = (el, id) => el.querySelector(`[data-al-row="${id}"]`);

  const p = await mount(plannerAcc);
  ok("⭐ AL DOM: ONE read of /api/abnormal mounts the page: the header, the four tiles (2 planned, 1 approved or later, 1 notice due or late, 1 to apply for); the holidays' words no longer beside them",
     calls.filter(c => c.url === "/api/abnormal").length === 1 && p.el.querySelector("h2").textContent === "Abnormal loads"
     && [...p.el.querySelectorAll(".al-stat b")].map(b => b.textContent).join("|") === "2|1|1|1"
     && !p.el.querySelector(".al-holidays"), [...p.el.querySelectorAll(".al-stat b")].map(b => b.textContent).join("|"));   // NARROWED 27 Oct 2026 (the final UI pass): the holidays' words live in the Settings card now (asserted there)
  ok("⭐ AL DOM: a row a movement with the team's NAME, the class chip from the server's advice, the notify-by date and the flag with its tone, the apply-by line",
     !!rowOf(p.el, "AL001") && rowOf(p.el, "AL001").textContent.includes("Central Team") && rowOf(p.el, "AL001").querySelector(".al-chip.al-stgo").textContent === "STGO Cat 1"
     && rowOf(p.el, "AL001").textContent.includes("3 Mar 2027") && rowOf(p.el, "AL001").querySelector(".al-flag .row-st.rs-bad").textContent === "Notice late" /* NARROWED 24 Nov 2026 (own look): no glyph */ /* NARROWED 10 Nov 2026 (wave 2, card 12): the one status chip, its words in sentence case */
     && rowOf(p.el, "AL002").querySelector(".al-chip.al-so").textContent === "Special Order" && rowOf(p.el, "AL002").textContent.includes("apply by 1 Feb 2027")
     && rowOf(p.el, "AL002").querySelector(".al-flag .row-st.rs-bad").textContent === "SO lead time" && !/IPT[12]/.test(p.el.textContent));
  /* NARROWED 1 Dec 2026 (L4 finding 16): a figure and its unit are joined by a no-break space, read here as a space */
  const nb = (el) => el.textContent.replace(/ /g, " ");
  ok("AL DOM: the window reads as one span (8–12 Mar 2027, day, 3 movements) and the size line as the figures typed",
     rowOf(p.el, "AL001").textContent.includes("8–12 Mar 2027") && rowOf(p.el, "AL001").textContent.includes("day · 3 movements")
     && nb(rowOf(p.el, "AL001")).includes("Low-loader · 4.6 × 3.9 × 16.5 m · 40 t · 6 axles · 9 t axle"));
  // NARROWED 27 Oct 2026 (the final UI pass, card 1): one filled button for the forward step, the rest in the row's "⋯"; REVERSED: no ESDAL sheet
  const menuOf = (row) => [...row.querySelectorAll(".row-menu-list button")].map(b => b.textContent).join("|");
  ok("⭐ AL DOM: a planner's actions follow the server's transitions — the filled button is the forward step (Approve on a pending movement, Mark notified on an approved one), the menu holds Edit, Draw, the other steps, then Withdraw… and Delete…",
     // NARROWED 30 Nov 2026 (L4 T33, T26 card 1): a row's next step is a sign-blue OUTLINE (.btn-out), the one fill is the page's own
     !rowOf(p.el, "AL002").querySelector(".btn-pri") && rowOf(p.el, "AL002").querySelector(".btn-out").textContent === "Approve" && menuOf(rowOf(p.el, "AL002")) === "Edit|Draw the route|Withdraw…|Delete…"
     && rowOf(p.el, "AL001").querySelector(".btn-out").textContent === "Mark notified" && menuOf(rowOf(p.el, "AL001")) === "Edit|Draw the route again|Mark moved|Reopen|Withdraw…|Delete…"
     && !rowOf(p.el, "AL001").querySelector("button.link-btn") && rowOf(p.el, "AL001").querySelector(".row-menu summary").getAttribute("aria-label") === "More actions for Modular office units (4.6 m wide)"
     && !rowOf(p.el, "AL001").querySelector(".row-menu-note"), menuOf(rowOf(p.el, "AL001")));   // the fixture types no planner, so the menu has no note
  await act(async () => { rowOf(p.el, "AL002").querySelector("button.al-tri").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  const det = p.el.querySelector('[data-al-details="AL002"]');
  ok("⭐ AL DOM: the chevron opens the row: the server's advice lines word for word, the category words, the typed figures, the references, the advice footer",
     !!det && rowOf(p.el, "AL002").querySelector("button.al-tri").getAttribute("aria-expanded") === "true"
     && det.textContent.includes("Special Order needed: length 36 m is over 30 m.") && det.textContent.includes("Special Order (outside the STGO categories)")
     && nb(det).includes("78 t") && det.textContent.includes("(spacings not typed)") && det.textContent.includes("(not applied for)")
     /* NARROWED 1 Dec 2026 (L4 finding 11): the advice line once, under the table, not again in the open row */
     && !det.textContent.includes("Check with the haulier") && p.el.querySelector("[data-al-words]").textContent.includes("Check with the haulier"));
  await act(async () => { byText(p.el, "button", "Approve").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await settle(20);
  ok("AL DOM: Approve posts the status and reads the page again; the note says so",
     calls.some(c => c.url === "/api/abnormal/AL002/status" && c.method === "POST" && c.body.status === "approved")
     && calls.filter(c => c.url === "/api/abnormal" && c.method === "GET").length === 2 && p.el.querySelector('[role="status"]').textContent.includes("approved"));
  // ---- 22 Oct 2026 (phase 3): the documents' buttons, Check the roads again, the planner's own rows
  await act(async () => { byText(p.el, "button", "Notice calendar · XLSX").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await settle(20);
  ok("⭐ AL3 DOM: the Notice calendar's two buttons sit under one 'Notice calendar ▾' and fetch the documents through the app's fetch, never a bare link; REVERSED 27 Oct 2026: no ESDAL sheet on any row, nothing fetches one",
     !!byText(p.el, "button", "Notice calendar · XLSX") && !!byText(p.el, "button", "Notice calendar · PDF") && !!p.el.querySelector('[data-al-docs="1"] summary')
     && calls.some(c => c.url === "/api/abnormal/calendar.xlsx" && c.method === "GET") && !calls.some(c => /esdal/.test(c.url))
     && !p.el.querySelector('a[href*="calendar"]') && !p.el.textContent.includes("ESDAL sheet") && !!byText(p.el, "button", "Settings"));
  await act(async () => { rowOf(p.el, "AL001").querySelector("button.al-tri").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  const det1 = () => p.el.querySelector('[data-al-details="AL001"]');
  // REVERSED 28 Oct 2026 (the user: no supplier names on a screen): the map rows' source reads "the map", ONE line under the table
  // (AL_CANDIDATE_WORDS; the server's structures sentence is no longer printed). Was: "OpenStreetMap", the structures paragraph.
  ok("⭐ AL3 DOM: the drawn row's pinch table names the map as a source beside the route's directions, carries the planner's amber grade and note, one line under it, and Check the roads again beside the heading",
     !!det1() && det1().querySelector('[data-al-pinch="AL001"]') && det1().textContent.includes("Bridge carrying the road: Welland Viaduct (arch)")
     && [...det1().querySelectorAll('[data-al-pinch="AL001"] tbody tr')].map(r => r.children[3].textContent).join("|") === "the route's directions|the map"
     && det1().querySelector('select[aria-label="Grade of P1"]').value === "amber" && det1().textContent.includes("checked on site")
     && det1().textContent.includes("Each starts Grey; the route survey decides.") && !det1().textContent.includes("marked on the map along the line")
     && !/OpenStreetMap|\bHERE\b|Fetch now|severity/.test(det1().textContent) && !!det1().querySelector('[data-al-check="AL001"]'),
     det1() ? det1().textContent.slice(0, 300) : "no details");
  await act(async () => { det1().querySelector('[data-al-check="AL001"]').dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await settle(20);
  // NARROWED 28 Oct 2026: the count in plain words, no source and no fetch date (the fetch date is on Config → Map and bulletin)
  ok("AL3 DOM: Check the roads again posts to /structures (no HERE call), reads the page again and says what it found",
     calls.some(c => c.url === "/api/abnormal/AL001/structures" && c.method === "POST")
     && p.el.querySelector('[role="status"]').textContent === "Modular office units (4.6 m wide): 1 bridge, crossing or limit on the line.",
     p.el.querySelector('[role="status"]') ? p.el.querySelector('[role="status"]').textContent : "no status");
  const typed = () => det1().querySelector('[data-al-typed="AL001"]');
  ok("⭐ AL3 DOM: the planner's own rows: T1 from the server in its own table — the kind, where, what, the grade and the survey fields as inputs — with Add and no Save until something changes",
     !!typed() && typed().textContent.includes("Your own pinch points · 1") && typed().querySelector('input[aria-label="Where"]').value === "Welland bridge"
     && typed().querySelector('input[aria-label="What"]').value === "Arch bridge, headroom 3.9 m at the kerb" && typed().querySelector('select[aria-label="Grade of T1"]').value === "red"
     && typed().querySelector('input[aria-label="Owner"]').value === "Leicestershire CC" && !!byText(typed(), "button", "+ Add your own pinch point") && !byText(typed(), "button", "Save your own rows"));
  await act(async () => { byText(typed(), "button", "+ Add your own pinch point").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  const wheres = () => [...typed().querySelectorAll('input[aria-label="Where"]')];
  await setVal(wheres()[1], "Mill Lane level crossing"); await setVal([...typed().querySelectorAll('input[aria-label="What"]')][1], "Hump on the crossing: ground clearance");
  await act(async () => { const sel = [...typed().querySelectorAll('select')].find(x => (x.getAttribute("aria-label") || "").startsWith("Kind of")); const k = [...typed().querySelectorAll('select')].filter(x => (x.getAttribute("aria-label") || "").startsWith("Kind of"))[1]; k.value = "level_crossing"; k.dispatchEvent(new w.Event("change", { bubbles: true })); });
  const nWheres = wheres().length;          // two rows typed before the save (the stub's page read brings the server's one back)
  await act(async () => { byText(typed(), "button", "Save your own rows").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await settle(20);
  const putP = calls.filter(c => c.url === "/api/abnormal/AL001/pinch" && c.method === "PUT").pop();
  ok("⭐ AL3 DOM: Add a row, type it, Save: ONE PUT of the pinch list — the found candidates' grades and notes as they are, then the typed rows whole (T1 kept, the new one with its kind) — and the note counts them",
     nWheres === 2 && !!putP && putP.body.pinch.length === 4
     && putP.body.pinch[0].id === "P1" && putP.body.pinch[0].grade === "amber" && putP.body.pinch[0].note === "checked on site" && putP.body.pinch[1].id === "P2" && putP.body.pinch[1].grade === "grey"
     && putP.body.pinch[2].source === "typed" && putP.body.pinch[2].place === "Welland bridge" && putP.body.pinch[2].owner === "Leicestershire CC"
     && putP.body.pinch[3].source === "typed" && putP.body.pinch[3].kind === "level_crossing" && putP.body.pinch[3].place === "Mill Lane level crossing"
     && putP.body.pinch[3].words === "Hump on the crossing: ground clearance" && putP.body.pinch[3].grade === "grey"
     && p.el.querySelector('[role="status"]').textContent.includes("2 of your own pinch points saved"), JSON.stringify(putP && putP.body).slice(0, 300));
  await act(async () => { rowOf(p.el, "AL001").querySelector("button.al-tri").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await act(async () => { byText(p.el, "button", "Plan an abnormal load").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  const form = () => p.el.querySelector("[data-al-form]");
  ok("AL DOM: the form opens with the three columns and the empty advice panel asking for the four figures",
     !!form() && form().querySelectorAll(".al-h4").length >= 3 && form().textContent.includes("Type the width, height, length and gross weight to see what the rules say.")
     && !form().querySelector('select[aria-label="Team"]').disabled);
  const inp = (label) => form().querySelector(`input[aria-label="${label}"]`);
  const before = calls.filter(c => c.url.startsWith("/api/abnormal/rules?")).length;
  await setVal(inp("Overall width *"), "4.6"); await setVal(inp("Travelling height *"), "3.9"); await setVal(inp("Overall length *"), "16.5");
  await settle(50);
  const midway = calls.filter(c => c.url.startsWith("/api/abnormal/rules?")).length;
  await setVal(inp("Gross weight *"), "40");
  await settle(450);
  const previews = calls.filter(c => c.url.startsWith("/api/abnormal/rules?"));
  ok("⭐ AL DOM: no preview until the fourth required figure, then ONE read after the pause, and the panel shows the server's summary and lines",
     before === 0 && midway === 0 && previews.length === 1 && previews[0].url.includes("width_m=4.6") && previews[0].url.includes("gross_t=40")
     && form().querySelector("[data-al-advice]").textContent.includes("STGO Cat 1") && form().querySelector("[data-al-advice]").textContent.includes("receive by 2027-03-03"),
     `${before} ${midway} ${previews.length} ${previews[0] && previews[0].url}`);
  await setVal(inp("What it is"), "Test load"); await setVal(inp("Earliest *"), "2027-03-08");
  await act(async () => { const s = form().querySelector('select[aria-label="Team"]'); s.value = "IPT1"; s.dispatchEvent(new w.Event("change", { bubbles: true })); });
  await act(async () => { byText(p.el, "button", "Save as pending").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await settle(20);
  const posted = calls.find(c => c.url === "/api/abnormal" && c.method === "POST");
  ok("⭐ AL DOM: Save posts the typed fields as numbers and dates, blanks as null, the team the planner chose; the form closes and the page is read again",
     !!posted && posted.body.name === "Test load" && posted.body.width_m === "4.6" && posted.body.gross_t === "40" && posted.body.date_from === "2027-03-08"
     && posted.body.ipt === "IPT1" && posted.body.rigid_length_m === null && posted.body.indivisible === false && !form(), JSON.stringify(posted && posted.body).slice(0, 200));
  await act(async () => { byText(p.el, "button", "Settings").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });   // NARROWED 27 Oct 2026: one word
  const set = () => p.el.querySelector("[data-al-settings]");
  // NARROWED 28 Oct 2026: the button is "Update the bank holidays" and the card names no site (was "Fetch now from gov.uk")
  ok("AL DOM: a planner's settings card: the holidays' words and the Update button, an empty time-ban table with Add and Save, England and Wales named",
     !!set() && set().textContent.includes("Up to 26 Dec 2028, updated 22 Oct 2026. England and Wales 83 days, Scotland 94, Northern Ireland 103") && !!byText(set(), "button", "Update the bank holidays")
     && !/GOV\.UK|gov\.uk|Licence/.test(set().textContent)
     && set().textContent.includes("None typed.") && !!byText(set(), "button", "+ Add a force") && set().textContent.includes("England and Wales (Config"));
  await p.done();

  const t = await mount(TEAM_N);
  ok("⭐ AL DOM: a team login sees its own movement only, no Approve or Reopen (the planner's), Delete only while pending; its Settings card has no Fetch and no Add",
     !!rowOf(t.el, "AL002") && !rowOf(t.el, "AL001")
     && !rowOf(t.el, "AL002").querySelector(".btn-pri") && !rowOf(t.el, "AL002").querySelector(".btn-out") && menuOf(rowOf(t.el, "AL002")) === "Edit|Withdraw…|Delete…"   // NARROWED 27 Oct 2026: no forward step for a team login; the menu holds Edit, Withdraw…, Delete…
     && !btns(t.el).includes("Update the bank holidays") && !btns(t.el).includes("Fetch now from gov.uk"));
  await act(async () => { byText(t.el, "button", "Plan an abnormal load").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  ok("AL DOM: a team login's form has the team locked to its own", t.el.querySelector('select[aria-label="Team"]').disabled && t.el.querySelector('select[aria-label="Team"]').value === "IPT1");
  ok("AL3 DOM: a team login has no Check the roads again and no Add your own pinch point (a planner's), and the documents' buttons still",
     !t.el.querySelector("[data-al-check]") && !byText(t.el, "button", "+ Add your own pinch point") && !!byText(t.el, "button", "Notice calendar · PDF"));
  await t.done();
  w.fetch = () => new Promise(() => {});
}

// ---- 22 Oct 2026: the abnormal loads on the other screens (phase 2) ---------------------------
async function abnormalScreensDom(){
  const meta = { ...metaMin, months: { start_year: 2026, count: 60 }, ipts: [{ id: "IPT1", label: "North Team" }] };
  const calls = [];
  const summary = { today: "2027-03-20", weeks_ahead: 4, planned: 3, ahead: 3, ahead_names: ["Units", "Beams", "Crane"], notices_due: 1, notices_late: 0, to_apply: 1, road_limit: 0,
                    words: "Counted apart: none of these is in the cards, the charts or the carbon target (D70, D71)." };
  w.fetch = (url, opt) => { calls.push({ url, method: (opt && opt.method) || "GET" }); if (url === "/api/abnormal/summary") return reply(200, summary); return reply(404, {}); };
  const mount = async (C, props) => { const el = w.document.createElement("div"); w.document.body.appendChild(el); const r = w.ReactDOM.createRoot(el);
    await act(async () => { r.render(w.React.createElement(C, props)); }); await settle(20); return { el, done: async () => { await act(async () => { r.unmount(); }); el.remove(); } }; };
  const opened = [];
  const s1 = await mount(w.AbnormalStrip, { onOpen: (p) => opened.push(p) });
  const strip = s1.el.querySelector("[data-abnormal-strip]");
  ok("⭐ AL2 DOM strip: ONE read, the three figures with the chips, the button opens the page through the switch, the words",
     calls.filter(c => c.url === "/api/abnormal/summary").length === 1 && strip && strip.getAttribute("data-abnormal-strip") === "set"
     && strip.textContent.includes("3 abnormal loads in the next 4 weeks") && strip.textContent.includes("1 notice due this week") && strip.textContent.includes("Notice due") /* NARROWED 10 Nov 2026 (wave 2, card 12): the one status chip, its words in sentence case */
     && strip.textContent.includes("1 Special Order or VR1 to apply for") && strip.textContent.includes("SO lead time") && strip.textContent.includes("Counted apart"));
  await act(async () => { byText(s1.el, "button", "Open Abnormal loads").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  ok("AL2 DOM strip: the button hands 'abnormal' to the Portal", opened.join("|") === "abnormal");
  await s1.done();
  w.fetch = (url, opt) => reply(200, { ...summary, planned: 0 });
  const s2 = await mount(w.AbnormalStrip, { onOpen(){} });
  ok("AL2 DOM strip: with nothing planned one quiet line and the button", s2.el.querySelector('[data-abnormal-strip="none"]') && s2.el.textContent.includes("No abnormal loads planned."));
  await s2.done();
  const ab = { count: 2, from: "2027-04-12", to: "2027-04-18", words: "Abnormal loads are never in the week's tonnes, loads, lorries, gate counts or carbon (D70).",
    movements: [
      { id: "AL002", name: "32 m precast bridge beams", team_name: "North Team", origin_name: "Precast works", dest_name: "Melton Compound", dest_gate_name: "North gate",
        date_from: "2027-04-12", date_to: "2027-04-14", time_band: "night", movements: 9, escort_planned: "private", status: "approved", status_word: "Approved",
        summary: "Special Order · police 5 days · authorities 5 days · attendant · escort expected", permission: "special_order", category: "special_order",
        notify_by: "2027-04-06", flags: [{ code: "NOTICE_DUE", text: "notify by 2027-04-06" }], routed: true, distance_km: 51.7, candidates: 21, limit_exceeds: 0 },
      { id: "AL003", name: "Cranes in tandem", team_name: "North Team", origin_name: "Northfield Quarry", dest_name: "Melton Compound", dest_gate_name: null,
        date_from: "2027-04-13", date_to: "2027-04-13", time_band: "day", movements: 4, escort_planned: "none", status: "notified", status_word: "Notified",
        summary: "STGO Cat 2 · authorities 2 days", permission: "none", category: "cat2", notify_by: "2027-04-08", flags: [], routed: false, distance_km: null, candidates: 0, limit_exceeds: 0 }] };
  const wk = await mount(w.AbnormalWeek, { ab });
  const rows = [...wk.el.querySelectorAll("[data-abnormal-week-row]")];
  ok("⭐ AL2 DOM week: the block with its count, a row a movement — the class chip, the window with band / movements / escort, the route or 'not drawn', the status and the flag, the notify-by, the words",
     wk.el.querySelector("[data-abnormal-week]") && wk.el.textContent.includes("Abnormal loads this week · 2 · counted apart from the lorries") && rows.length === 2
     && rows[0].querySelector(".al-chip.al-so").textContent === "Special Order" && rows[0].textContent.includes("12–14 Apr 2027") && rows[0].textContent.includes("night · 9 movements · private escort")
     && rows[0].textContent.includes("21 to survey") && rows[0].textContent.includes("Notice due") /* NARROWED 10 Nov 2026 (wave 2, card 12): the one status chip, its words in sentence case */ && rows[0].textContent.includes("notify by 6 Apr 2027")
     && rows[1].querySelector(".al-chip.al-stgo").textContent === "STGO Cat 2" && rows[1].textContent.includes("not drawn") && rows[1].textContent.includes("Notified")
     && wk.el.textContent.includes("never in the week's tonnes"), rows.map(r => r.textContent.slice(0, 120)).join(" || "));
  await wk.done();
  const wk0 = await mount(w.AbnormalWeek, { ab: { count: 0, movements: [] } });
  ok("AL2 DOM week: nothing drawn for an empty week", !wk0.el.querySelector("[data-abnormal-week]"));
  await wk0.done();
  // the gate marker: the panel's row carries it; the figures are the server's
  const GAF = FIX("gate_arrivals.json");
  const ga = { ...GAF, gates: (GAF.gates || []).map((g, i) => ({ ...g, abnormal: i === 0 ? [{ id: "AL002", name: "32 m precast bridge beams", date_from: "2027-04-12", date_to: "2027-04-14", leaving: false }] : [] })) };
  const gp = await mount(w.GateArrivalsPanel, { ga, err: false, month: ga.month, months: meta.months, onMonth(){} });
  const mark = gp.el.querySelector("[data-ga-abnormal]");
  ok("⭐ AL2 DOM gates: the first gate's row carries the marker (count, window) and its hover names the load and says counted apart; the other rows none",
     !!mark && mark.textContent.includes("+ 1 abnormal load · 12–14 Apr 2027") && mark.getAttribute("title").includes("32 m precast bridge beams: 12–14 Apr 2027")
     && mark.getAttribute("title").includes("counted apart") && gp.el.querySelectorAll("[data-ga-abnormal]").length === 1);
  await gp.done();
  w.fetch = () => new Promise(() => {});
}

async function phoneDayFlagsDom(){
  const LA = FIX("lookahead_page.json");
  w.fetch = () => new Promise(() => {});
  const meta = { ...metaMin, months: { start_year: 2026, count: 60 } };
  const lk = (r) => `${r.route_id}|${r.discipline || ""}|${r.section_id || ""}|${r.month_index}`;
  const planned = (l, iso) => { const d = (l.days || []).find(x => x.day_date === iso); return !!d && ((+d.planned_qty || 0) > 0 || ((d.derived || {}).trips || 0) > 0); };
  // 12 Nov 2026 (claude/suite-fixture-order): run_suite now runs test_lookahead.py BEFORE this harness, so the fixture's
  // today is the real date (a weekday of its week, portable.fixture_today). On a Thursday or Friday it has fewer than two
  // later weekdays; the page is then handed the last weekday that has two (the screen opens on page.today).
  const weekdays = LA.commit.lines[0].days.map(d => d.day_date).filter(iso => !w.__F.isWeekend(iso));
  const today = weekdays.filter(iso => iso > LA.today).length >= 2 ? LA.today : weekdays[Math.max(0, weekdays.length - 3)];
  const [next, third] = weekdays.filter(iso => iso > today);
  const lines = LA.commit.lines.filter(l => weekdays.every(iso => planned(l, iso))).slice(0, 3);
  ok("PHONE DAY FLAGS: the test page — three fixture lines planned on every weekday, today and two later weekdays",
     lines.length === 3 && new Set(lines.map(lk)).size === 3 && weekdays.includes(today) && !!next && !!third, `${lines.length} ${today} ${next} ${third}`);
  const [A, B, C] = lines;
  const fl = (l, code, text, day) => ({ code, route_id: l.route_id, month_index: l.month_index, discipline: l.discipline || "",
    section_id: l.section_id || "", ipt: l.ipt, text, ...(day ? { day_date: day } : {}) });
  const page = { ...LA, today, commit: { ...LA.commit, lines }, clashes: { ...LA.clashes, flags: [
    fl(A, "GATE_OVER", `Gate A on ${next}: 9 lorries against the 6 it can check in (150 %)`, next),
    fl(B, "GATE_NEAR", `Gate B on ${today}: 5 lorries against the 6 it can check in (83 %), near capacity`, today),
    fl(B, "ROUTE_CAP", `${B.route_id} ${next}: 12 veh against a cap of 10`, next),
    fl(C, "RESTRICTION", "Road closed all week"),
  ] } };
  const el = w.document.createElement("div"); w.document.body.appendChild(el);
  const r = w.ReactDOM.createRoot(el);
  await act(async () => { r.render(w.React.createElement(w.PhoneLookAhead, { meta, initialPage: page })); });
  const card = () => el.querySelector("[data-ph-day]");
  const line = (l) => el.querySelector(`[data-ph-line="${lk(l)}"]`);
  // the status word alone (the row-st span holds an icon <i>, the word, and +N for more kinds of flag)
  const word = (l) => { const s = line(l).querySelector(".row-st"); return [...s.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join("").trim(); };
  const more = (l) => (line(l).querySelector(".row-st .rs-more") || {}).textContent || "";
  const facts = (l) => line(l).querySelector("dl").textContent;
  const note = () => card().querySelector("[data-ph-note]").textContent;
  // 25 Nov 2026 (task A): the day is its sites, folded to start: open every site before reading a line; the note counts
  // the SITES flagged that day (a line's site from the server's commit.sites, else the line itself)
  const openSites = async () => { for (const b of [...el.querySelectorAll(".ph-site-b")].filter(x => x.getAttribute("aria-expanded") === "false"))
    await act(async () => { b.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); };
  const siteOfL = (l) => { const s = (LA.commit.sites || []).find(x => x.lines.includes(lk(l))); return s ? String(s.id || "") : lk(l); };
  // NARROWED 26 Nov 2026 (John, "As recommended" to the Look-ahead batch page, Q3): the note now starts with the week's state, so the sites-flagged bit is one of its parts
  const sitesFlagged = (ls) => { const n = new Set(ls.map(siteOfL)).size; return `${n} site${n === 1 ? "" : "s"} flagged`; };
  const pick = async (iso) => { await act(async () => { [...el.querySelectorAll(".ph-days > button")].find(b => b.textContent === w.__F.dayName(iso) + " " + w.__F.dayNum(iso)).dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); };

  await openSites();
  ok("PHONE DAY FLAGS: the card opens on today with all three lines", card().getAttribute("data-ph-day") === today && !!line(A) && !!line(B) && !!line(C));
  ok("⭐ PHONE DAY FLAGS (today): a gate over capacity dated another day is NOT on the card — not in the line's status, not in its details",
     word(A) !== "Gate over" && !/Gate over/.test(facts(A)) /* NARROWED 10 Nov 2026 (wave 2, card 12): the one status chip, its words in sentence case */ && !facts(A).includes(`Gate A on ${next}`), `${word(A)} | ${facts(A).slice(0, 200)}`);
  ok("⭐ PHONE DAY FLAGS (today): a flag dated today IS on the card; the same line's route cap dated another day is not",
     word(B) === "Gate near" && more(B) === "" && facts(B).includes(`Gate B on ${today}`) && !/\bCap\b/.test(facts(B)), `${word(B)} ${more(B)} | ${facts(B).slice(0, 200)}`);
  ok("⭐ PHONE DAY FLAGS (today): a flag with no date (a road restriction) is on the card", word(C) === "Restriction" && facts(C).includes("Road closed all week"), word(C));
  // NARROWED 25 Nov 2026 (task A): the count is the sites flagged that day (B's and C's), not A's
  ok("PHONE DAY FLAGS (today): the count names the sites of the two lines flagged today, not three", note().split(" · ").includes(sitesFlagged([B, C])), note());

  await pick(next);
  await openSites();
  ok("⭐ PHONE DAY FLAGS (next weekday): its own gate over capacity shows on that day's card, status and details",
     card().getAttribute("data-ph-day") === next && word(A) === "Gate over" && facts(A).includes(`Gate A on ${next}`), `${word(A)} | ${facts(A).slice(0, 200)}`);
  // NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, Q18): the flag word "Cap" is spelt out, "Route cap"
  ok("PHONE DAY FLAGS (next weekday): line B carries its route cap, and today's gate near capacity has left the card",
     word(B) === "Route cap" && more(B) === "" && !/Gate near/.test(facts(B)) && !facts(B).includes(`Gate B on ${today}`), `${word(B)} ${more(B)} | ${facts(B).slice(0, 200)}`);
  ok("⭐ PHONE DAY FLAGS (next weekday): the undated restriction is still on the card (every day)", word(C) === "Restriction");
  // NARROWED 25 Nov 2026 (task A): the sites of the three lines flagged
  ok("PHONE DAY FLAGS (next weekday): three lines flagged, counted by their sites", note().split(" · ").includes(sitesFlagged([A, B, C])), note());

  await pick(third);
  await openSites();
  ok("⭐ PHONE DAY FLAGS (a day no dated flag names): only the undated restriction — one line flagged, A and B in the week's own state",
     card().getAttribute("data-ph-day") === third && word(C) === "Restriction" && !/Gate|Cap/.test(word(A) + word(B))
     // NARROWED 25 Nov 2026 (task A): one SITE flagged (C's)
     && !/GATE|\bCAP\b/.test(facts(A) + facts(B)) && note().split(" · ").includes(sitesFlagged([C])), `${word(A)} | ${word(B)} | ${note()}`);
  await act(async () => { r.unmount(); }); el.remove();

  // the desk grid: its row is the whole week, so every flag of the week stays on it (unchanged by the phone's rule)
  const del = w.document.createElement("div"); w.document.body.appendChild(del);
  const dr = w.ReactDOM.createRoot(del);
  await act(async () => { dr.render(w.React.createElement(w.LookAhead, { meta, who: "t", initialPage: page, initialView: "commit" })); });
  const deskWord = (l) => { const s = del.querySelector(`tr[data-la-line="${lk(l)}"] .row-st`); return s ? [...s.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join("").trim() : "(no row)"; };
  const deskMore = (l) => (del.querySelector(`tr[data-la-line="${lk(l)}"] .row-st .rs-more`) || {}).textContent || "";
  ok("⭐ DESK GRID (unchanged): the week's row keeps every flag of the week — A's gate over capacity, B's route cap ahead of its gate near capacity (+1), C's restriction",
     // NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, Q18): the flag word "Cap" is spelt out, "Route cap"
     deskWord(A) === "Gate over" && deskWord(B) === "Route cap" && deskMore(B) === "+1" && deskWord(C) === "Restriction",
     `${deskWord(A)} | ${deskWord(B)} ${deskMore(B)} | ${deskWord(C)}`);
  await act(async () => { dr.unmount(); }); del.remove();
}

// ---- 14 Oct 2026 (G3): per-person logins, mounted -------------------------------------------------------------
// The whole App with a stubbed fetch that records every call: email sign-in, the account menu, the Users page (teams by
// NAME, never an id), the hint that resumes a session on reload, a session ending while the app is open, a demo login
// sending its page opens, and the set-password screen (mounted on its own: the link is read once as the page loads).
// NOT covered: the real cookie (http_smoke.py), how it looks (the browser check).
// 27 Oct 2026 (pilot readiness F3 b): the two-step screens, mounted on their own (Login, then TwoStep after the
// password), the account menu's block, and Config -> Organisation file. The server half is in test_users / http_smoke.
async function twoStepDom(){
  const answer = (status, data) => Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(data), text: () => Promise.resolve(JSON.stringify(data)) });
  const setVal = (el, v) => act(() => { Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set.call(el, v); el.dispatchEvent(new w.Event("input", { bubbles: true })); });
  const btnT = (box, t) => [...box.querySelectorAll("button")].find(b => b.textContent.trim() === t);
  const ADMIN = { role: "admin", label: "Admin", ipt: null, can_approve: true, via: "login", name: "Ada Lovelace", email: "ada@example.org",
                  kind: "staff", two_step: true, recovery_left: 7 };
  const calls = [];
  let signin = () => answer(200, { step: "code", ticket: "TICKET1", email: "ada@example.org" });
  let code = () => answer(401, { detail: "That code didn't work. Codes change every 30 seconds." });
  const fetchWas = w.fetch;
  w.fetch = (url, o) => {
    const u = String(url); calls.push({ u, o });
    if (/\/api\/auth\/me$/.test(u)) return answer(200, { signed_in: false, access: null, codes: false });
    if (/\/api\/auth\/signin$/.test(u)) return signin();
    if (/\/api\/auth\/code$/.test(u)) return code();
    if (/\/api\/auth\/setup$/.test(u)) return answer(200, { ...ADMIN, recovery_left: 10,
      recovery_codes: ["AAAA-BBBB", "CCCC-DDDD", "EEEE-FFFF", "GGGG-HHHH", "JJJJ-KKKK", "MMMM-NNNN", "PPPP-QQQQ", "RRRR-SSSS", "TTTT-UUUU", "VVVV-WWWW"] });
    if (/\/api\/auth\/recovery-codes$/.test(u)) return answer(200, { recovery_codes: ["ZZZZ-YYYY", "XXXX-WWWW"] });
    if (/\/api\/admin\/tenant\/import/.test(u)) return answer(200, { ok: true, replaced: true });
    return new Promise(() => {});
  };
  const mount = async (el) => {
    const box = w.document.createElement("div"); w.document.body.appendChild(box);
    const root = w.ReactDOM.createRoot(box);
    await act(async () => { root.render(el); }); await tick(); await tick();
    return { box, done: async () => { await act(async () => { root.unmount(); }); box.remove(); } };
  };
  try {
    let signedIn = null;
    const L = await mount(w.React.createElement(w.Login, { onSignIn: (i) => { signedIn = i; }, onBack(){} }));
    await setVal(L.box.querySelector("input#auth-email"), "ada@example.org");
    await setVal(L.box.querySelector("input#auth-pass"), "correct horse battery");
    await act(async () => { btnT(L.box, "Sign in").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); await tick(); await tick();
    ok("⭐ TWO-STEP: a right password answered with the code step shows the code screen, not the app (onSignIn not called)",
       signedIn === null && /Type the 6-digit code from your authenticator app\./.test(L.box.textContent)
       && /ada@example\.org/.test((L.box.querySelector(".auth-who") || {}).textContent || "") && !!L.box.querySelector("input#auth-otp"));
    const otp = L.box.querySelector("input#auth-otp");
    ok("TWO-STEP: the code box is a one-time-code box with a number keyboard", otp.getAttribute("autocomplete") === "one-time-code"
       && otp.getAttribute("inputmode") === "numeric");
    await setVal(otp, "000000");
    await act(async () => { btnT(L.box, "Sign in").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); await tick(); await tick();
    const cc = calls.filter(c => /\/api\/auth\/code$/.test(c.u)).pop();
    ok("⭐ TWO-STEP: the code goes with the ticket to /api/auth/code; a wrong one says the server's sentence and clears the box",
       cc && JSON.parse(cc.o.body).ticket === "TICKET1" && JSON.parse(cc.o.body).code === "000000"
       && /That code didn't work\. Codes change every 30 seconds\./.test(L.box.textContent) && L.box.querySelector("input#auth-otp").value === "" && signedIn === null);
    click(btnT(L.box, "Use a recovery code instead"));
    ok("TWO-STEP: 'Use a recovery code instead' changes the box and the words", /Type one of your recovery codes\./.test(L.box.textContent)
       && L.box.querySelector("input#auth-otp").getAttribute("inputmode") === "text" && !!btnT(L.box, "Use the app's code instead"));
    code = () => answer(200, ADMIN);
    await setVal(L.box.querySelector("input#auth-otp"), "AAAA-BBBB");
    await act(async () => { btnT(L.box, "Sign in").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); await tick(); await tick();
    ok("⭐ TWO-STEP: the right code signs in (onSignIn gets the server's answer)", signedIn && signedIn.email === "ada@example.org");
    await L.done();
    // the set-up step
    signedIn = null;
    signin = () => answer(200, { step: "setup", ticket: "TICKET2", email: "ada@example.org", key: "JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP",
                                 qr: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><title>QR code for your authenticator app</title><path d="M0 0h1v1H0z"/></svg>' });
    const S = await mount(w.React.createElement(w.Login, { onSignIn: (i) => { signedIn = i; }, onBack(){} }));
    await setVal(S.box.querySelector("input#auth-email"), "ada@example.org");
    await setVal(S.box.querySelector("input#auth-pass"), "correct horse battery");
    await act(async () => { btnT(S.box, "Sign in").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); await tick(); await tick();
    ok("⭐ TWO-STEP SET-UP: the set-up card: its heading, the app hint, the QR picture from the server and the key as text",
       /Set up two-step sign-in/.test(S.box.textContent) && !!S.box.querySelector(".auth-qr svg")
       && (S.box.querySelector(".auth-key") || {}).textContent === "JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP"
       && /Microsoft Authenticator, Google Authenticator or similar/.test(S.box.textContent) && !!btnT(S.box, "Turn on")
       && !btnT(S.box, "Use a recovery code instead"));
    await setVal(S.box.querySelector("input#auth-otp"), "123456");
    await act(async () => { btnT(S.box, "Turn on").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); await tick(); await tick();
    const lis = [...S.box.querySelectorAll(".recovery-codes li")].map(x => x.textContent);
    ok("⭐ TWO-STEP SET-UP: then the ten recovery codes, shown once, with Download and Copy; not signed in yet",
       /Save your recovery codes/.test(S.box.textContent) && lis.length === 10 && lis[0] === "AAAA-BBBB"
       && !!btnT(S.box, "Download") && !!btnT(S.box, "Copy") && signedIn === null);
    ok("🔴 TWO-STEP SET-UP: Continue stays off until 'I have saved them somewhere safe' is ticked", btnT(S.box, "Continue").disabled === true);
    click(S.box.querySelector(".auth-check input"));
    click(btnT(S.box, "Continue"));
    ok("...then it signs in", !btnT(S.box, "Continue") || (signedIn && signedIn.two_step === true));
    await S.done();
    // the account menu block
    const M = await mount(w.React.createElement(w.AccountMenu, { role: ADMIN, onSignOut(){} }));
    click(M.box.querySelector(".acct-btn"));
    ok("⭐ ACCOUNT: the menu says two-step sign-in is on and how many recovery codes are used, with 'New recovery codes'; no way to turn it off",
       /Two-step sign-in/.test(M.box.textContent) && /3 of 10 recovery codes used\./.test(M.box.textContent)
       && !!btnT(M.box, "New recovery codes") && !/Turn off|turn off/.test(M.box.textContent));
    click(btnT(M.box, "New recovery codes"));
    await setVal(M.box.querySelector('input[aria-label="Code from the app"]'), "654321");
    await act(async () => { btnT(M.box, "Show new codes").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); await tick(); await tick();
    const rc = calls.filter(c => /\/api\/auth\/recovery-codes$/.test(c.u)).pop();
    ok("ACCOUNT: new codes need a code from the app, and are listed with a Download",
       rc && JSON.parse(rc.o.body).code === "654321" && /ZZZZ-YYYY/.test(M.box.textContent) && !!btnT(M.box, "Download the new codes"));
    await M.done();
    const DM = await mount(w.React.createElement(w.AccountMenu, { role: { ...ADMIN, kind: "demo", two_step: false, expires_at: "2026-11-10T09:00:00Z" }, onSignOut(){} }));
    click(DM.box.querySelector(".acct-btn"));
    ok("ACCOUNT: a demo login's menu has no two-step block", !/Two-step sign-in/.test(DM.box.textContent));
    await DM.done();
    // Config -> Organisation file
    const O = await mount(w.React.createElement(w.OrgFile));
    ok("⭐ ORG FILE: Download is a link to the organisation export; nothing to replace before a file is chosen",
       (O.box.querySelector("a[download]") || {}).getAttribute && O.box.querySelector("a[download]").getAttribute("href") === "/api/admin/tenant/export"
       && !btnT(O.box, "Replace") && /Logins are not in it\./.test(O.box.textContent));
    const pkg = { modus_package: 1, tables: { locations: [{}, {}], routes: [{}], forecasts: [{}, {}, {}], route_geometry: [] } };
    const fileIn = O.box.querySelector('input[type="file"]');
    const fakeFile = { name: "acme.json", text: () => Promise.resolve(JSON.stringify(pkg)) };
    Object.defineProperty(fileIn, "files", { value: [fakeFile], configurable: true });
    await act(async () => { fileIn.dispatchEvent(new w.Event("change", { bubbles: true })); }); await tick(); await tick();
    ok("ORG FILE: a chosen file is read in the page: its name and what it holds",
       /acme\.json · 2 locations · 1 routes · 3 lines/.test(O.box.textContent));
    const conf = O.box.querySelector("input#orgfile-confirm");
    const orgName = w.__TENANT.name;
    ok("🔴 ORG FILE: Replace stays off until the organisation's name is typed exactly",
       btnT(O.box, "Replace").disabled === true && new RegExp("Type " + orgName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " to replace").test(O.box.textContent));
    await setVal(conf, orgName + "x");
    ok("...a near miss does not count", btnT(O.box, "Replace").disabled === true);
    await setVal(conf, "  " + orgName.toUpperCase().replace(/—/g, "-") + " ");
    ok("...but case, a plain dash for a long one and extra spaces do (a long dash is hard to type)", btnT(O.box, "Replace").disabled === false);
    await act(async () => { btnT(O.box, "Replace").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); await tick(); await tick();
    const im = calls.filter(c => /\/api\/admin\/tenant\/import/.test(c.u)).pop();
    ok("⭐ ORG FILE: Replace posts the file's JSON to the import with replace=1, and says to draw the routes again (the file had none drawn)",
       im && /replace=1/.test(im.u) && JSON.parse(im.o.body).tables.routes.length === 1 && /Replaced\. Draw the routes again on Routes\./.test(O.box.textContent));
    await O.done();
  } finally { w.fetch = fetchWas; }
}

async function g3LoginsDom(){
  const answer = (status, data) => Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(data), text: () => Promise.resolve(JSON.stringify(data)) });
  const ADMIN = { role: "admin", label: "Admin", ipt: null, can_approve: true, ipt_locked: false, ipt_required: true, demo: false,
                  ipts: [], via: "login", codes: false, name: "Ada Lovelace", email: "ada@example.org", kind: "staff", user_id: "u1" };
  const TEAMLOGIN = { ...ADMIN, role: "ipt", label: "North Team", ipt: "IPT1", can_approve: false, ipt_locked: true, ipt_required: false,
                      name: "Bob North", email: "bob@example.org", user_id: "u2" };
  const USERS = { users: [
      { id: "u1", email: "ada@example.org", name: "Ada Lovelace", role: "admin", team: null, team_label: null, role_label: "Admin",
        status: "active", kind: "staff", disabled: false, has_password: true, last_sign_in_at: "2026-10-14T09:00:00Z" },
      { id: "u2", email: "bob@example.org", name: "Bob North", role: "team", team: "IPT1", team_label: "North Team", role_label: "North Team",
        status: "invited", kind: "staff", disabled: false, has_password: false, last_sign_in_at: null },
      { id: "u3", email: "lea@example.org", name: "Lea Lead", role: "team", team: "IPT1", team_label: "North Team", role_label: "North Team",
        status: "active", kind: "demo", disabled: false, has_password: false, expires_at: "2026-10-28T09:00:00Z", last_sign_in_at: null }],
    teams: [{ id: "IPT1", label: "North Team" }, { id: "IPT2", label: "Central Team" }], codes: true, mail: false, me: "u1" };
  const calls = [];
  // 23 Oct 2026 — the Teams tab (admins only, at most six teams)
  const TEAMS_LIST = { teams: [{ id: "IPT1", label: "North Team", named: true, active: true, logins: 2, lines: 612 },
                               { id: "IPT2", label: "Central Team", named: true, active: true, logins: 1, lines: 188 }],
                       used: 2, max: 6, can_add: true };
  const TEAMS_FULL = { teams: [...TEAMS_LIST.teams, { id: "IPT3", label: "Drainage package", named: true, active: true, logins: 0, lines: 0 }],
                       used: 6, max: 6, can_add: false };
  // 31 Oct 2026 (task 4a, PR 3c): the Client reviewers tab as GET /api/admin/reviewers answers
  const RV_TAB = { mail: false,
    groups: [{ id: "G1", name: "Highways client (fictional)", reviewers: 1, sent: 2, stopped: false, can_delete: false },
             { id: "G2", name: "Old client", reviewers: 0, sent: 0, stopped: true, can_delete: true }],
    reviewers: [{ id: "r1", name: "Hana Highways", email: "hana@client.example", review_group: "G1", status: "active", disabled: false,
                  has_password: true, two_step: true, expires_at: "2027-03-31T23:59:00Z", last_sign_in_at: "2026-10-30T10:00:00Z" }] };
  let signinAnswer = () => answer(200, ADMIN), meAnswer = () => answer(200, { signed_in: false, access: null, codes: false });
  w.fetch = (url, o) => {
    const u = String(url); calls.push({ u, o });
    if (/\/api\/meta$/.test(u)) return respond(META);
    if (/\/api\/auth\/me$/.test(u)) return meAnswer();
    if (/\/api\/auth\/signin$/.test(u)) return signinAnswer();
    if (/\/api\/auth\/signout$/.test(u)) return answer(200, { ok: true });
    if (/\/api\/admin\/teams(\?|$)/.test(u) && o && o.method === "POST")
      return answer(200, { team: { id: "IPT3", label: "Drainage package", active: true }, ...TEAMS_FULL });
    if (/\/api\/admin\/teams(\?|$)/.test(u)) return answer(200, TEAMS_LIST);
    if (/\/api\/admin\/teams\/IPT2/.test(u) && JSON.parse(o.body).active === false) return answer(400, { detail: "Move or disable its 1 login first." });
    if (/\/api\/admin\/teams\/IPT2/.test(u)) return answer(200, { team: { id: "IPT2", label: "Central Civils", active: true },
      ...TEAMS_FULL, teams: TEAMS_FULL.teams.map(t => t.id === "IPT2" ? { ...t, label: "Central Civils" } : t) });
    // 31 Oct 2026 (task 4a, PR 3c): Users → Client reviewers
    if (/\/api\/admin\/reviewer-groups(\?|$)/.test(u) && o && o.method === "POST")
      return answer(200, { ...RV_TAB, groups: [...RV_TAB.groups, { id: "G9", name: "Rail client (fictional)", reviewers: 0, sent: 0, stopped: false, can_delete: true }] });
    if (/\/api\/admin\/reviewers(\?|$)/.test(u) && o && o.method === "POST")
      return answer(200, { ...RV_TAB, user: { id: "r9", name: "Rae Reviewer" }, email: "unsent", purpose: "invite",
                           link: "https://app.wayscope.co.uk/#invite=reviewerlinkreviewerlinkrev" });
    if (/\/api\/admin\/reviewers(\?|$)/.test(u)) return answer(200, RV_TAB);
    if (/\/api\/admin\/users(\?|$)/.test(u) && !(o && o.method === "POST")) return answer(200, USERS);
    if (/\/api\/admin\/users(\?|$)/.test(u)) return answer(200, { user: { ...USERS.users[1], id: "u9", name: "Cy New" }, email: "unsent", purpose: "invite",
                                                                    link: "https://app.wayscope.co.uk/#invite=abcdefghijklmnopqrstuvwxyz" });
    if (/\/api\/admin\/audit/.test(u)) return answer(200, { rows: [
      { id: "a1", at: "2026-10-14T10:00:00Z", kind: "write", actor_label: "Ada Lovelace <ada@example.org>", method: "POST", path: "/api/forecasts/bulk", detail: "{\"rows\":1}" },
      { id: "a2", at: "2026-10-14T09:00:00Z", kind: "page", actor_label: "Lea Lead <lea@example.org>", target: "dashboard" },
      { id: "a3", at: "2026-10-14T08:00:00Z", kind: "write", actor_label: "Ada Lovelace <ada@example.org>", method: "POST", path: "/api/admin/teams", detail: "{}" },
      { id: "a4", at: "2026-10-14T07:00:00Z", kind: "write", actor_label: "Ada Lovelace <ada@example.org>", method: "PATCH", path: "/api/admin/teams/IPT2", detail: "{}" }] });
    if (/\/api\/admin\/leads/.test(u)) return answer(200, { leads: [
      { id: "r1", created_at: "2026-10-09T12:00:00Z", name: "Old Lead", email: "old@example.org", organisation: "O", role: "Other", login: "none",
        login_expires_at: "", sign_ins: "", first_seen: "", last_seen: "", pages: "" }] });
    if (/\/api\/activity$/.test(u)) return answer(200, { ok: true, recorded: true });
    return new Promise(() => {});
  };
  const mountApp = async () => {
    const box = w.document.createElement("div"); w.document.body.appendChild(box);
    const root = w.ReactDOM.createRoot(box);
    await act(async () => { root.render(w.React.createElement(w.App)); });
    await tick(); await tick();
    return { box, root };
  };
  const btnT = (box, t) => [...box.querySelectorAll("button")].find(b => b.textContent.trim() === t);
  const setVal = (el, v) => act(() => { Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set.call(el, v); el.dispatchEvent(new w.Event("input", { bubbles: true })); });
  w.__ACCESS.code = ""; w.__ACCESS.info = null; w.sessionStorage.removeItem("modus_access_code"); w.localStorage.removeItem("wayscope_signed_in");
  w.localStorage.setItem("modus_page", "dashboard");

  // (a) email sign-in as an admin
  const a = await mountApp();
  click(btnT(a.box, "Staff sign in")); await tick();
  ok("G3 SIGN-IN: with the codes OFF on the server, the code link is not offered",
     !!a.box.querySelector("input#auth-email") && !btnT(a.box, "Sign in with a team code instead") && !!btnT(a.box, "Forgot your password?"));
  await setVal(a.box.querySelector("input#auth-email"), "  ada@example.org ");
  await setVal(a.box.querySelector("input#auth-pass"), "correct horse battery");
  click(a.box.querySelector(".auth-check input"));
  await act(async () => { btnT(a.box, "Sign in").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick(); await tick();
  const sc = calls.find(c => /\/api\/auth\/signin$/.test(c.u));
  ok("⭐ G3 SIGN-IN: posts the trimmed email, the password and the keep-me-signed-in tick to /api/auth/signin",
     sc && sc.o.method === "POST" && JSON.parse(sc.o.body).email === "ada@example.org" && JSON.parse(sc.o.body).password === "correct horse battery"
     && JSON.parse(sc.o.body).remember === true);
  ok("⭐ G3 SIGN-IN: the staff app opens; the header shows the person's NAME (the account menu), and no code is kept in the tab",
     !!btnT(a.box, "Sign out") && !!a.box.querySelector(".acct-btn") && /Ada Lovelace/.test(a.box.querySelector(".acct-btn").textContent)
     && w.sessionStorage.getItem("modus_access_code") === null && w.__ACCESS.code === "" && w.__ACCESS.info === ADMIN);
  ok("...and the browser keeps only the harmless note that someone signed in here", w.localStorage.getItem("wayscope_signed_in") === "1");
  ok("G3: an ADMIN sees Users in the rail", [...a.box.querySelectorAll(".rail-item")].some(b => /Users/.test(b.textContent)));
  click(a.box.querySelector(".acct-btn"));
  const menu = a.box.querySelector(".acct-menu");
  ok("G3 ACCOUNT: the menu names the person, their email, and offers a password change",
     !!menu && /ada@example\.org/.test(menu.textContent) && /Change your password/.test(menu.textContent)
     && !!menu.querySelector('input[aria-label="Current password"]'));
  click(a.box.querySelector(".acct-btn"));
  // the Users page
  await act(async () => { [...a.box.querySelectorAll(".rail-item")].find(b => /Users/.test(b.textContent)).dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick(); await tick();
  const usersText = a.box.querySelector("main main") ? a.box.querySelector("main main").textContent : a.box.textContent;
  ok("⭐ G3 USERS: the list shows each person, a team by its NAME, and NEVER a team id",
     /Bob North/.test(usersText) && /North Team/.test(usersText) && !/IPT1|IPT2/.test(usersText));
  ok("G3 USERS: the shared codes are still on, and the page says so", /Shared codes are still on/.test(usersText) && !/still work on this site/.test(usersText));  // NARROWED 10 Nov 2026 (U5)
  ok("G3 USERS: an admin LOGIN is not asked for the admin token", !a.box.querySelector('input[aria-label="Admin token"]'));
  // NARROWED 2 Dec 2026 (L4 T59, G8 card 58d): the box names itself ("Team or role" in place of "Choose…")
  ok("G3 USERS: the add form offers each team by NAME, Planner and Admin",
     [...a.box.querySelectorAll('select[aria-label="Team or role"] option')].map(x => x.textContent).join("|") === "Team or role|North Team|Central Team|Planner|Admin");
  ok("G3 USERS: the person signed in cannot disable themself (no Disable on their own row); others can be",
     [...a.box.querySelectorAll("tbody tr")].filter(r => /Ada Lovelace/.test(r.textContent)).every(r => !/Disable/.test(r.textContent))
     && [...a.box.querySelectorAll("tbody tr")].some(r => /Bob North/.test(r.textContent) && /Disable/.test(r.textContent)));
  ok("G3 USERS: a demo login sits in its own table with its end date and '7 more days'",
     /Demo logins/.test(usersText) && [...a.box.querySelectorAll("tbody tr")].some(r => /Lea Lead/.test(r.textContent) && /7 more days/.test(r.textContent)));
  await setVal(a.box.querySelector('input[aria-label="Name"]'), "Cy New");
  await setVal(a.box.querySelector('input[aria-label="Email"]'), "cy@example.org");
  const sel = a.box.querySelector('select[aria-label="Team or role"]');
  await act(async () => { sel.value = "team:IPT2"; sel.dispatchEvent(new w.Event("change", { bubbles: true })); });
  await act(async () => { btnT(a.box, "Add and send the link").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick(); await tick();
  const add = calls.find(c => /\/api\/admin\/users(\?|$)/.test(c.u) && c.o && c.o.method === "POST");
  ok("⭐ G3 USERS: Add posts the name, the email and the team SLOT behind the name, with no token in the address",
     add && JSON.stringify(JSON.parse(add.o.body)) === JSON.stringify({ name: "Cy New", email: "cy@example.org", role: "team", team: "IPT2" })
     && !/token=/.test(add.u));
  ok("G3 USERS: with no email set up, the page shows the invite link to pass on, with Copy",
     /pass this link/.test(a.box.textContent) && /#invite=abcdefghijklmnopqrstuvwxyz/.test(a.box.textContent) && !!btnT(a.box, "Copy"));
  // the Teams tab (23 Oct 2026)
  // NARROWED 31 Oct 2026 (task 4a, PR 3c): + Client reviewers after the teams
  ok("TEAMS: the Users page has a Teams tab between People and Demo leads",
     [...a.box.querySelectorAll('nav[aria-label="Users sections"] button')].map(b => b.textContent.trim()).join("|") === "People|Teams|Client reviewers|Demo leads|Activity");
  click(btnT(a.box, "Teams")); await tick(); await tick();
  const teamsBox = () => a.box.querySelector('[data-users-teams="1"]');
  ok("⭐ TEAMS: the tab lists each team by NAME with its logins and lines, and how many of six are used",
     !!teamsBox() && /North Team/.test(teamsBox().textContent) && /Central Team/.test(teamsBox().textContent) && /612/.test(teamsBox().textContent)
     && /2 of 6 teams/.test(teamsBox().textContent) && calls.some(c => /\/api\/admin\/teams(\?|$)/.test(c.u) && !/token=/.test(c.u)));
  ok("🔴 TEAMS: no team id anywhere in the tab", !/IPT ?\d/.test(teamsBox().textContent));
  ok("TEAMS: each row offers Rename and Stop using, named for the team",
     !!a.box.querySelector('button[aria-label="Rename Central Team"]') && !!a.box.querySelector('button[aria-label="Stop using Central Team"]'));
  await setVal(a.box.querySelector('input[aria-label="New team\'s name"]'), "  Drainage package ");
  await act(async () => { btnT(a.box, "Add the team").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick(); await tick();
  const tadd = calls.find(c => /\/api\/admin\/teams(\?|$)/.test(c.u) && c.o && c.o.method === "POST");
  ok("⭐ TEAMS: Add posts the trimmed name and nothing else", tadd && JSON.stringify(JSON.parse(tadd.o.body)) === JSON.stringify({ label: "Drainage package" }));
  ok("TEAMS: the new team is in the list and the page says what to do next",
     /Drainage package/.test(teamsBox().textContent) && /Added Drainage package\. Add its people on People\./.test(a.box.textContent));
  ok("TEAMS: with every place used the add box gives way to one sentence",
     /All 6 team places are used\./.test(teamsBox().textContent) && !a.box.querySelector('input[aria-label="New team\'s name"]'));
  click(a.box.querySelector('button[aria-label="Rename Central Team"]')); await tick();
  const ren = a.box.querySelector('input[aria-label="New name for Central Team"]');
  ok("TEAMS: Rename turns the name into a box holding it", !!ren && ren.value === "Central Team");
  await setVal(ren, "Central Civils");
  await act(async () => { btnT(a.box, "Save").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick(); await tick();
  const tren = calls.find(c => /\/api\/admin\/teams\/IPT2/.test(c.u) && JSON.parse(c.o.body).label);
  ok("⭐ TEAMS: Save sends the new name for that team's slot, and the row shows it",
     tren && tren.o.method === "PATCH" && JSON.parse(tren.o.body).label === "Central Civils" && /Central Civils/.test(teamsBox().textContent)
     && /Renamed to Central Civils\./.test(a.box.textContent));
  click(a.box.querySelector('button[aria-label="Stop using Central Civils"]')); await tick(); await tick();
  ok("TEAMS: a refused stop shows the server's sentence (its logins first)", /Move or disable its 1 login first\./.test(a.box.textContent)
     && calls.some(c => /\/api\/admin\/teams\/IPT2/.test(c.u) && JSON.parse(c.o.body).active === false));
  // 31 Oct 2026 (task 4a, PR 3c): the Client reviewers tab
  click(btnT(a.box, "Client reviewers")); await tick(); await tick();
  const rvBox = () => a.box.querySelector('[data-users-reviewers="1"]');
  ok("⭐ CLIENT REVIEWERS: the tab reads /api/admin/reviewers and lists the groups (in use / stopped) and the reviewers with their group, end date and two-step",
     !!rvBox() && calls.some(c => /\/api\/admin\/reviewers(\?|$)/.test(c.u) && !/token=/.test(c.u))
     && [...rvBox().querySelectorAll("[data-rv-group]")].map(r => r.getAttribute("data-rv-group")).join("|") === "G1|G2"
     && /In use/.test(rvBox().querySelector('[data-rv-group="G1"]').textContent) && /Stopped/.test(rvBox().querySelector('[data-rv-group="G2"]').textContent)
     && /Hana Highways/.test(rvBox().querySelector('[data-rv-login="r1"]').textContent)
     // NARROWED 2 Dec 2026 (L4 T59, G8 card 58d): the group as words; it changes from the row's "⋯" (Change group…)
     && /Highways client \(fictional\)/.test(rvBox().querySelector('[data-rv-group-of="r1"]').textContent) && !rvBox().querySelector('[data-rv-login="r1"] select')
     && rvBox().querySelector('[data-rv-login="r1"] input[type="date"]').value === "2027-03-31"
     && /On/.test(rvBox().querySelector('[data-rv-login="r1"]').textContent));
  ok("🔴 CLIENT REVIEWERS: a group that had a CLP sent offers no Delete (stopped, never deleted); a stopped one with none does; no team id",
     !a.box.querySelector('button[aria-label="Delete Highways client (fictional)"]') && !!a.box.querySelector('button[aria-label="Stop Highways client (fictional)"]')
     && !!a.box.querySelector('button[aria-label="Delete Old client"]') && !!a.box.querySelector('button[aria-label="Start Old client again"]')
     && !/IPT ?\d/.test(rvBox().textContent));
  ok("CLIENT REVIEWERS: the Add a reviewer group list offers only the groups in use",
     [...a.box.querySelectorAll('select[aria-label="Reviewer\'s group"] option')].map(x => x.textContent).join("|") === "Choose…|Highways client (fictional)");
  await setVal(a.box.querySelector('input[aria-label="New group\'s organisation"]'), "  Rail client (fictional) ");
  await act(async () => { a.box.querySelector("[data-rv-add-group]").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick(); await tick();
  const gadd = calls.find(c => /\/api\/admin\/reviewer-groups(\?|$)/.test(c.u) && c.o && c.o.method === "POST");
  ok("⭐ CLIENT REVIEWERS: + Add group posts the trimmed organisation name only, and the new group is listed",
     gadd && JSON.stringify(JSON.parse(gadd.o.body)) === JSON.stringify({ name: "Rail client (fictional)" })
     && !!rvBox().querySelector('[data-rv-group="G9"]') && /Added Rail client \(fictional\)\. Add its reviewers below\./.test(a.box.textContent));
  await setVal(a.box.querySelector('input[aria-label="Reviewer\'s name"]'), "Rae Reviewer");
  await setVal(a.box.querySelector('input[aria-label="Reviewer\'s email"]'), "rae@client.example");
  const rsel = a.box.querySelector('select[aria-label="Reviewer\'s group"]');
  await act(async () => { rsel.value = "G1"; rsel.dispatchEvent(new w.Event("change", { bubbles: true })); });
  const rend = a.box.querySelector('input[aria-label="The login ends on"]');
  await setVal(rend, "2027-06-30");
  await act(async () => { a.box.querySelector("[data-rv-add]").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick(); await tick();
  const radd = calls.find(c => /\/api\/admin\/reviewers(\?|$)/.test(c.u) && c.o && c.o.method === "POST");
  ok("⭐ CLIENT REVIEWERS: Add and send the link posts the name, email, group and end date — no role, team or code",
     radd && JSON.stringify(JSON.parse(radd.o.body)) === JSON.stringify({ name: "Rae Reviewer", email: "rae@client.example", group_id: "G1", ends_on: "2027-06-30" }));
  ok("CLIENT REVIEWERS: with no email set up the invite link is shown to pass on",
     /Added Rae Reviewer\./.test(a.box.textContent) && /#invite=reviewerlinkreviewerlinkrev/.test(a.box.textContent));
  click(btnT(a.box, "Demo leads")); await tick(); await tick();
  ok("G3 USERS → Demo leads: a lead who had the shared code gets 'Send a personal login'",
     /Old Lead/.test(a.box.textContent) && /had the shared code/.test(a.box.textContent) && !!btnT(a.box, "Send a personal login"));
  click(btnT(a.box, "Activity")); await tick(); await tick();
  ok("G3 USERS → Activity: rows read in words — who, and what they did — not paths",
     /Ada Lovelace/.test(a.box.textContent) && /Saved forecast lines/.test(a.box.textContent) && /Opened dashboard/.test(a.box.textContent)
     && !/\/api\/forecasts/.test([...a.box.querySelectorAll("tbody td")].map(t => t.textContent).join(" ").replace(/Details[\s\S]*$/, "")));
  ok("TEAMS → Activity: the Teams tab's writes read 'Added a team' and 'Changed a team'",
     /Added a team/.test(a.box.textContent) && /Changed a team/.test(a.box.textContent));
  // sign out
  await act(async () => { btnT(a.box, "Sign out").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick();
  ok("⭐ G3 SIGN OUT: posts /api/auth/signout, drops the note, lands on the public map",
     calls.some(c => /\/api\/auth\/signout$/.test(c.u) && c.o && c.o.method === "POST") && w.localStorage.getItem("wayscope_signed_in") === null
     && !!btnT(a.box, "Staff sign in"));
  await act(async () => { a.root.unmount(); }); a.box.remove();

  // (b) a refused sign-in shows the server's one sentence
  signinAnswer = () => answer(401, { detail: "That email and password don't match." });
  const b = await mountApp();
  click(btnT(b.box, "Staff sign in")); await tick();
  await setVal(b.box.querySelector("input#auth-email"), "x@example.org");
  await setVal(b.box.querySelector("input#auth-pass"), "wrong wrong wrong");
  await act(async () => { btnT(b.box, "Sign in").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick(); await tick();
  ok("G3 SIGN-IN: a refusal shows the server's one sentence and stays on the sign-in screen",
     /That email and password don't match\./.test(b.box.textContent) && !!b.box.querySelector("input#auth-email"));
  click(btnT(b.box, "Forgot your password?")); await tick();
  ok("G3 FORGOT: the same card asks for the email and offers 'Send me a link' and 'Back to sign in'",
     /Forgotten your password\?/.test(b.box.textContent) && !!btnT(b.box, "Send me a link") && !!btnT(b.box, "Back to sign in") && !b.box.querySelector("input#auth-pass"));
  await act(async () => { b.root.unmount(); }); b.box.remove();
  const staffActivity = calls.filter(x => /\/api\/activity$/.test(x.u)).length;   // (a) opened Dashboard and Users as an admin login

  // (c) a reload with the note: the server is asked who this is
  w.localStorage.setItem("wayscope_signed_in", "1");
  meAnswer = () => answer(200, { signed_in: true, access: TEAMLOGIN, codes: false });
  calls.length = 0;
  const c = await mountApp(); await tick();
  ok("⭐ G3 RELOAD: with the note, the app asks /api/auth/me and returns to the staff app as that login",
     calls.some(x => /\/api\/auth\/me$/.test(x.u)) && !!btnT(c.box, "Sign out") && /Bob North/.test(c.box.querySelector(".acct-btn").textContent));
  ok("G3: a TEAM login sees no Users page", ![...c.box.querySelectorAll(".rail-item")].some(x => /Users/.test(x.textContent)));
  await act(async () => { w.dispatchEvent(new w.Event("wayscope-session-ended")); }); await tick();
  ok("⭐ G3 SESSION ENDED: a session that ends while the app is open lands on sign-in with a sentence saying so, and the note goes",
     !!c.box.querySelector("input#auth-email") && /You have been signed out/.test(c.box.textContent) && w.localStorage.getItem("wayscope_signed_in") === null);
  await act(async () => { c.root.unmount(); }); c.box.remove();
  // the note, but the session is gone
  w.localStorage.setItem("wayscope_signed_in", "1");
  meAnswer = () => answer(200, { signed_in: false, access: null, codes: false });
  const d = await mountApp(); await tick();
  ok("🔴 G3 RELOAD: the note with no live session → the public map, and the note is dropped",
     !!btnT(d.box, "Staff sign in") && w.localStorage.getItem("wayscope_signed_in") === null);
  await act(async () => { d.root.unmount(); }); d.box.remove();
  // no note: /api/auth/me is not asked on load
  calls.length = 0;
  const e = await mountApp(); await tick();
  ok("G3 RELOAD: without the note a visitor gets the public map at once and /api/auth/me is not asked before sign-in",
     !!btnT(e.box, "Staff sign in") && !calls.some(x => /\/api\/auth\/me$/.test(x.u)));
  await act(async () => { e.root.unmount(); }); e.box.remove();

  // (d) a demo login sends its page opens (D51); a staff login does not
  w.localStorage.setItem("wayscope_signed_in", "1");
  meAnswer = () => answer(200, { signed_in: true, access: { ...TEAMLOGIN, kind: "demo", name: "Lea Lead", expires_at: "2026-10-28T09:00:00Z" }, codes: false });
  calls.length = 0;
  const f = await mountApp(); await tick(); await tick();
  await act(async () => { [...f.box.querySelectorAll(".rail-item")].find(x => /Look-ahead/.test(x.textContent)).dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick();
  const acts = calls.filter(x => /\/api\/activity$/.test(x.u)).map(x => JSON.parse(x.o.body).page);
  ok("⭐ G3 DEMO: a demo login reports each page it opens (Dashboard, then Look-ahead)", acts.join("|") === "dashboard|lookahead");
  click(f.box.querySelector(".acct-btn"));
  ok("G3 DEMO: its account menu says when the demo access ends and offers no password change",
     /Your demo access ends/.test(f.box.querySelector(".acct-menu").textContent) && !/Change your password/.test(f.box.querySelector(".acct-menu").textContent));
  await act(async () => { f.root.unmount(); }); f.box.remove();
  ok("🔴 G3: the STAFF login in (a) opened two pages and sent no page open", staffActivity === 0);
  w.localStorage.removeItem("wayscope_signed_in");

  // (e) the set-password screen
  let resetBody = null, checkAnswer = () => answer(200, { purpose: "invite", name: "Cy New", email: "cy@example.org" });
  w.fetch = (url, o) => { const u = String(url);
    if (/\/api\/auth\/check$/.test(u)) return checkAnswer();
    if (/\/api\/auth\/reset$/.test(u)) { resetBody = JSON.parse(o.body); return answer(200, { ...TEAMLOGIN, name: "Cy New" }); }
    return new Promise(() => {}); };
  let signedIn = null;
  const g = w.document.createElement("div"); w.document.body.appendChild(g);
  const gr = w.ReactDOM.createRoot(g);
  await act(async () => { gr.render(w.React.createElement(w.SetPassword, { link: { purpose: "invite", token: "t".repeat(40) }, onSignIn: (i) => { signedIn = i; }, onBack: () => {} })); });
  await tick(); await tick();
  ok("⭐ G3 SET PASSWORD: an invite greets the person by first name and names the login's email", /Welcome, Cy/.test(g.textContent) && /cy@example\.org/.test(g.textContent));
  await setVal(g.querySelector("#set-pw"), "short");
  await act(async () => { btnT(g, "Save and sign in").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  ok("G3 SET PASSWORD: under 10 characters is refused on the page, nothing posted", /at least 10 characters/.test(g.textContent) && resetBody === null);
  await setVal(g.querySelector("#set-pw"), "purple tractor river");
  await setVal(g.querySelector("#set-pw2"), "purple tractor rivers");
  await act(async () => { btnT(g, "Save and sign in").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  ok("G3 SET PASSWORD: two different passwords are refused on the page", /not the same/.test(g.textContent) && resetBody === null);
  await setVal(g.querySelector("#set-pw2"), "purple tractor river");
  await act(async () => { btnT(g, "Save and sign in").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick();
  ok("⭐ G3 SET PASSWORD: posts the link and the password to /api/auth/reset and signs in with the answer",
     resetBody && resetBody.token === "t".repeat(40) && resetBody.password === "purple tractor river" && signedIn && signedIn.name === "Cy New");
  await act(async () => { gr.unmount(); }); g.remove();
  checkAnswer = () => answer(410, { detail: "This link has expired or has already been used. Ask for a new one." });
  const h = w.document.createElement("div"); w.document.body.appendChild(h);
  const hr = w.ReactDOM.createRoot(h);
  await act(async () => { hr.render(w.React.createElement(w.SetPassword, { link: { purpose: "reset", token: "u".repeat(40) }, onSignIn: () => {}, onBack: () => {} })); });
  await tick(); await tick();
  ok("🔴 G3 SET PASSWORD: a used or expired link says so, says how to get a new one, and shows no password field",
     /This link no longer works/.test(h.textContent) && /Forgot your password/.test(h.textContent) && !h.querySelector("#set-pw"));
  await act(async () => { hr.unmount(); }); h.remove();
}

// one runner for the async sections (merged 11 Oct 2026: claude/carbon-process + claude/demo-bar): the bar's first,
// on a fresh window, then the carbon target's (it mounts its pages directly, without the App shell)
// ---- 17 Oct 2026 (the user: UK drivers' hours; the review): the Routes page's Trips/day cell, mounted ---------------
// The § marks only a route the rules hold below the shift alone (trips < trips_without_rules), the cell's title is the
// server's words, a 0 shows as a 0 with its words, and the footnote carries the 13 h note. fetch answers the analysis
// read only; the gates / haul roads / restrictions reads never answer. Not covered: the real server's rows (http_smoke).
async function routesDriversDom(){
  const ROW = (profile, trips, lim, plain, words) => ({ profile, alt_index: 0, loaded_km: 12, return_km: 12, return_estimated: false,
    load_minutes: 15, unload_minutes: 9, turnaround_hr: 0.4, turnaround_parts: {}, cycle_hr: 1.5, haul_speed_applied: false,
    trips_per_day: trips, tonnes_per_day: 100, tonnes_per_month: 2200, co2_kg_per_trip: 30,
    lorry_day: { limited_by: lim, trips_without_rules: plain, words, break_minutes: 45 } });
  const NOTE = "The 15 h shift is read as 13 h for a lorry's trips: one driver's day (the 11-hour daily rest).";
  const DATA = { rows: [
      ROW("Tipper", 5, "breaks", 6, "5 a day: 1 fewer than the shift alone would hold: the required break takes the time (45 min break)"),
      ROW("Flatbed", 8, "shift", 8, "8 a day: as many round trips as fit in the shift (45 min break)"),
      ROW("Mixer", 0, "none", 0, "One round trip does not fit in a driver's day: counted as one lorry a trip")],
    planning: { shift_hours_per_day: 15, working_days_per_month: 22, shift_note: NOTE } };
  w.fetch = (url) => /\/api\/routes\/R1\/analysis$/.test(String(url)) ? reply(200, DATA) : new Promise(() => {});
  const host = w.document.createElement("div"); w.document.body.appendChild(host);
  const root = w.ReactDOM.createRoot(host);
  const E = w.React.createElement;
  // NARROWED 17 Nov 2026 (routes-card-room, Option B; John's yes to notes routes-card-room-mockup-1117): an open route's
  // analysis is no longer a row of the Routes list's table, so it is mounted as the page mounts it (no table round it)
  act(() => { root.render(E(w.RouteAnalysis, { routeId: "R1", token: "t" })); });
  await settle(150);
  ok("⭐ ROUTES DOM: the analysis is a block of its own (.ro-body), not a table row: the card's part, the figures, then the settings",
     !!host.firstElementChild && host.firstElementChild.tagName === "DIV" && host.firstElementChild.classList.contains("ro-body")
     && [...host.firstElementChild.children].map(c => c.getAttribute("data-ro")).join(">") === "card>figures>settings" && !host.querySelector("tr.bg-slate-50\\/70"));
  // NARROWED 16 Nov 2026 (step 1b, John's yes to the third draft, Q6): the options table is folded under "All figures"
  // each time a row opens (the best option card above it); open the fold, then read the table as before
  ok("ROUTES DOM: the options table opens folded, with an 'All figures' button (the best-option read never answers here)",
     !host.querySelector("td[data-trips-limit]") && !!host.querySelector("button[data-bo-all]"));
  act(() => { host.querySelector("button[data-bo-all]").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await settle(50);
  const cells = [...host.querySelectorAll("td[data-trips-limit]")];
  ok("⭐ ROUTES DOM: one Trips/day cell a row, each carrying its limit", cells.length === 3
     && cells.map(c => c.getAttribute("data-trips-limit")).join() === "breaks,shift,none", String(cells.length));
  ok("⭐ ROUTES DOM: § only where the rules took trips off (5 of 6), not on a shift-limited 8 nor on a 0 the shift alone also gives",
     cells.length === 3 && cells[0].textContent === "5§" && cells[1].textContent === "8" && cells[2].textContent === "0",
     cells.map(c => c.textContent).join("|"));
  ok("ROUTES DOM: the cell's title is the server's words (why, and the 0 counted as one lorry a trip)",
     cells.length === 3 && cells[0].title === DATA.rows[0].lorry_day.words && cells[2].title === DATA.rows[2].lorry_day.words);
  const foot = host.textContent.replace(/\s+/g, " ");
  ok("⭐ ROUTES DOM: the footnote says a planning figure, explains the 0, and carries the 13 h note for a 15 h shift",
     // NARROWED 22 Oct 2026 (UI fix 7, the user: fewer words): the footnote is one short paragraph, the rule the same.
     // The build's own first run found "fit a15 h" here (JSX drops the space at a line break before {…}): asserted below.
     // REVERSED 26 Nov 2026 (routes rethink C3, Q1): the long sentences (0 = one lorry a trip, t/month, the shift rule) moved to the
     // "i" box and the user guide; the line keeps "A planning figure." and the data's own shift note, and says none of them
     foot.includes("Cycle = out + back + turnaround. A planning figure.") && foot.includes(NOTE)
     && !foot.includes("0 = one lorry a trip") && !/t\/month at/.test(foot) && !foot.includes("legal break and at most 9 h driving")
     && !/turnaround \(load, unload/.test(foot) && foot.includes("§ fewer trips than the shift allows"), foot.slice(-700));
  act(() => { root.unmount(); }); host.remove();
}

// ---- 22 Oct 2026 (UI fix 6, card 5; decision 6): the big screen's Today list in Rotate / One section, mounted -------------
// The list shows only the rows that fit WHOLE (busiest first), every row closed whatever the desk opened, and under it
// "+ N more lines today · X t"; since card 4 (22 Oct) "All sections" does the same; the desk is unchanged. jsdom has no layout and
// no ResizeObserver, so the list box's height and the rows' boxes are stubbed (a 30 px header, 40 px rows) and the observer
// is fired by hand. The counting rule itself, todayFit, is tested on its own first. Not covered here: real row heights,
// fonts and the TV widths (the browser and the UI audit), and the count line's own height taking space from the list
// (the observer re-measures when the box shrinks; with a stubbed box that size never changes).
// 23 Oct 2026 (UI fix 9, decision 16): the Data tables' rows open from the keyboard. Each Locations / Zones row's name and
// each Routes row's code is a real <button> (Tab stops on it, a screen reader reads "Edit <name>, button"); the row click
// stays for a mouse. A name opens its editor and moves the focus to the editor's heading; Cancel puts it back on the name.
// jsdom does not turn Enter on a button into a click (a browser does: HTML's activation behaviour), so the harness sends the
// click that Enter makes; that the control IS a button is what makes the keyboard path real (asserted first).
// NOT covered here: the ring's look (the UI audit's keyboard pass and its shots), the map (stubbed).
async function rowsDom(){
  // a map that says it has loaded, so the page asks for its locations (the shared stub never fires "load")
  const MapWas = w.mapboxgl.Map;
  w.mapboxgl.Map = function(){
    const handlers = {};
    const m = new Proxy({}, { get: (t, k) => {
      if (k === "on") return (ev, a, b) => { const fn = typeof a === "function" ? a : b; (handlers[ev] = handlers[ev] || []).push(fn); if (ev === "load") setTimeout(() => fn(), 0); return m; };
      if (k === "getCanvas" || k === "getCanvasContainer" || k === "getContainer") return () => ({ style: {}, addEventListener(){}, removeEventListener(){} });
      if (k === "getZoom") return () => 10;
      if (k === "getCenter") return () => ({ lng: 0, lat: 0 });
      if (k === "getBounds") return () => ({ getWest: () => 0, getEast: () => 1, getSouth: () => 0, getNorth: () => 1 });
      if (k === "getSource" || k === "getLayer" || k === "getStyle") return () => null;
      if (k === "queryRenderedFeatures") return () => [];
      if (k === "isStyleLoaded" || k === "loaded") return () => true;
      if (k === "then") return undefined;
      return () => m;
    } });
    return m;
  };
  const LOCS = { type: "FeatureCollection", features: [
    ["L001", "Kilby Ridge Quarry", -1.238, 52.561], ["L002", "Northfield Quarry", -1.134, 52.727], ["L003", "Brook Pit", -0.752, 52.694]
  ].map(([id, name, lon, lat]) => ({ type: "Feature", geometry: { type: "Point", coordinates: [lon, lat] },
    properties: { id, name, role: "origin", loc_type: "Quarry", supplies: ["Small aggregate"], receives: [] } })) };
  const STATUS = [{ id: "R001", origin: "Kilby Ridge Quarry", dest: "Brook Pit", origin_id: "L001", dest_id: "L003", ipt: "", profiles: {} },
                  { id: "R002", origin: "Northfield Quarry", dest: "Brook Pit", origin_id: "L002", dest_id: "L003", ipt: "", profiles: {} }];
  const ZONES = { zones: [{ id: "Z001", name: "Langton haul road", kind: "haul_road", affects_routing: 1, active: 1,
                            geometry: { type: "LineString", coordinates: [[-1.0, 52.6], [-0.9, 52.65]] } },
                          // 12 Nov 2026 (John): the stand-in's second zone was a weight limit retired from the demo that day;
                          // now the demo's Z005, an advisory works area (routing off, as that one was)
                          { id: "Z005", name: "Melton junction works area", kind: "works", affects_routing: 0, active: 1,
                            geometry: { type: "Polygon", coordinates: [[[-1, 52], [-0.9, 52], [-0.9, 52.1], [-1, 52]]] } }], haul_links: {} };
  const FC0 = { type: "FeatureCollection", features: [] };
  const fetchWas = w.fetch;
  // 30 Oct 2026 (task 3c, the UI audit): the diversions and holding reads are ANSWERED and counted. Their answers set state,
  // so a read made as a statement of the render (the bug the audit caught: the Data pages never settled) shows as a count
  // that climbs with every render; loadDiversions as a braced function reads each once per load.
  const CALLS = { div: 0, hold: 0 };
  w.fetch = (url) => { const u = String(url);
    // answered at most five times each: under the per-render bug the sixth read stays open and the count stops at 6 (a clean failure,
    // not a harness that never settles — answered without end, the bug made act() wait for ever)
    if (/\/routes\/diversions$/.test(u)) { CALLS.div++; return CALLS.div <= 5 ? respond({ periods: [], way_round: { legs: 0, here_calls: 0, routes: [] } }) : new Promise(() => {}); }
    if (/\/holding$/.test(u)) { CALLS.hold++; return CALLS.hold <= 5 ? respond({ holding_areas: [], routes: [] }) : new Promise(() => {}); }
    if (/\/locations\/geojson$/.test(u)) return respond(LOCS);
    if (/\/routes\/status$/.test(u)) return respond(STATUS);
    if (/\/routes\/summary$/.test(u)) return respond({ here_configured: true });
    if (/\/zones$/.test(u)) return respond(ZONES);
    if (/\/gates\?/.test(u)) return respond({ gates: [] });
    if (/\/routes\/geojson\?|\/geometries$/.test(u)) return respond(FC0);
    return new Promise(() => {}); };
  const mount = async (sub) => {
    const el = w.document.createElement("div"); w.document.body.appendChild(el); const r = w.ReactDOM.createRoot(el);
    await act(async () => { r.render(w.React.createElement(w.DataManagement, { meta: META, who: "t", subTab: sub, onSubTab(){} })); });
    for (let i = 0; i < 6; i++) await tick();
    return { el, done: async () => { await act(async () => { r.unmount(); }); el.remove(); } };
  };
  const press = async (el) => { await act(async () => { el.focus(); el.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); for (let i = 0; i < 4; i++) await tick(); };
  const active = () => w.document.activeElement;
  // 27 Oct 2026 (decision P5): only an admin LOGIN edits the network, so these checks run as one; the planner's
  // read-only view is checked after them
  const infoWas = w.__ACCESS.info;
  w.__ACCESS.info = { role: "admin", label: "Admin", via: "login", can_approve: true, ipt: null, name: "Ada", email: "ada@example.org" };
  try {
    // ---- Locations ----
    const L = await mount("locations");
    const names = [...L.el.querySelectorAll("button[data-loc-open]")];
    ok("⭐ UI FIX 9 LOCATIONS: every location's name is a real <button type=button> in its row (3 of 3) — a keyboard stop; the rows had none",
       names.length === 3 && names.every(b => b.tagName === "BUTTON" && b.type === "button" && b.closest("tr") && b.closest("td") === b.closest("tr").firstElementChild));
    ok("UI FIX 9 LOCATIONS: each button is named 'Edit <the location>' and shows the name itself (the label holds the visible words, 2.5.3)",
       names.map(b => b.getAttribute("aria-label") + "|" + b.textContent).join(";") === "Edit Kilby Ridge Quarry|Kilby Ridge Quarry;Edit Northfield Quarry|Northfield Quarry;Edit Brook Pit|Brook Pit");
    // 10 Nov 2026 (UI critique 23): the grey code beside the name is gone (a person never reads an id)
    ok("UI FIX 9 LOCATIONS: no place's code is printed beside its name, and no <tr> is a tab stop (the button is the path, not the row)",
       names.every(b => !/L00/.test(b.textContent) && !/L00/.test(b.parentElement.textContent)) && !L.el.querySelector("tr[tabindex]"));
    ok("UI FIX 9 LOCATIONS: nothing is open before a press (no editor heading, no aria-current)",
       !L.el.querySelector(".ed-head") && !L.el.querySelector('[aria-current="true"]'));
    await press(names[1]);
    const head = L.el.querySelector(".ed-head");
    ok("⭐ UI FIX 9 LOCATIONS: pressing Northfield Quarry's button opens ITS editor ('Editing Northfield Quarry', the Name box reads Northfield Quarry)",
       !!head && head.textContent === "Northfield Quarry · editing" /* NARROWED 3 Dec 2026 (L4 G8 T65, card 64b): the panel's head, "<name> · editing" */ && [...L.el.querySelectorAll("input")].some(i => i.value === "Northfield Quarry"));
    ok("⭐ UI FIX 9 LOCATIONS: …and the keyboard focus moves to that heading (tabindex -1), so a screen reader says 'Editing Northfield Quarry' and Tab goes on to Name",
       active() === head && head.tabIndex === -1);
    ok("UI FIX 9 LOCATIONS: the open location's button carries aria-current=true, the others none",
       names[1].getAttribute("aria-current") === "true" && !names[0].hasAttribute("aria-current") && !names[2].hasAttribute("aria-current"));
    const cancel = [...L.el.querySelectorAll("button")].find(b => b.textContent === "Cancel");
    await press(cancel);
    ok("⭐ UI FIX 9 LOCATIONS: Cancel closes the editor and puts the focus back on Northfield Quarry's button",
       !L.el.querySelector(".ed-head") && active() === L.el.querySelector('button[data-loc-open="L002"]'));
    // a mouse click on a row still opens it, and does NOT move the focus
    const outside = w.document.createElement("button"); w.document.body.appendChild(outside); outside.focus();
    await act(async () => { names[2].closest("tr").querySelector("td:nth-child(2)").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
    for (let i = 0; i < 4; i++) await tick();
    const head3 = L.el.querySelector(".ed-head");
    ok("UI FIX 9 LOCATIONS: a mouse click elsewhere in a row still opens it (Editing <its name>), as before",
       !!head3 && head3.textContent === names[2].textContent + " · editing");   // NARROWED 3 Dec 2026 (T65, card 64b)
    ok("UI FIX 9 LOCATIONS: …and leaves the focus where it was (only a name button moves it)", active() === outside);
    outside.remove();
    const gate = [...L.el.querySelectorAll("button")].find(b => b.textContent.trim() === "+ Add gate");
    ok("UI FIX 9 card 4: + Add gate reads var(--navy) (was var(--blue), 3.67:1)",
       !!gate && /text-\[color:var\(--navy\)\]/.test(gate.className) && !/--blue/.test(gate.className));
    await L.done();

    // ---- Zones ----
    const Z = await mount("zones");
    const zb = [...Z.el.querySelectorAll("button[data-zone-open]")];
    ok("⭐ UI FIX 9 ZONES: every zone's name is a real <button> named 'Edit <the zone>' (the row offered only Delete to a keyboard)",
       zb.length === 2 && zb.every(b => b.type === "button") && zb.map(b => b.getAttribute("aria-label") + "|" + b.textContent).join(";") === "Edit Langton haul road|Langton haul road;Edit Melton junction works area|Melton junction works area");
    await press(zb[1]);
    const zh = Z.el.querySelector(".ed-head");
    ok("⭐ UI FIX 9 ZONES: pressing it opens that zone's editor and the focus lands on its heading ('Editing Melton junction works area')",
       !!zh && zh.textContent === "Editing Melton junction works area" && active() === zh && zh.tabIndex === -1 && zb[1].getAttribute("aria-current") === "true");
    const zc = [...Z.el.querySelectorAll("button")].find(b => b.textContent.trim() === "Cancel");
    await press(zc);
    ok("⭐ UI FIX 9 ZONES: Cancel puts the focus back on that zone's name", active() === Z.el.querySelector('button[data-zone-open="Z005"]'));
    ok("UI FIX 9 ZONES: with no zone open the panel's heading is not a focus target (no tabindex)", !Z.el.querySelector(".ed-head[tabindex]"));
    await Z.done();

    // ---- Routes ----
    CALLS.div = 0; CALLS.hold = 0;
    const R = await mount("routes");
    await settle(300);
    const n0 = { ...CALLS };
    ok("⭐ 3c ROUTES DOM: mounting the Routes page reads the diversions and the holding areas ONCE each per load, never once per render "
       + "(their answers set state; a per-render read climbs past 2 in 300 ms)",
       CALLS.hold >= 1 && CALLS.div === CALLS.hold && CALLS.div <= 2, JSON.stringify(CALLS));
    const rb = [...R.el.querySelectorAll("button[data-route-open]")];
    const sheet = () => [...R.el.querySelectorAll("button")].find(b => b.textContent === "Route sheet (drivers)");
    ok("⭐ UI FIX 9 ROUTES: every route's code is a real <button> named 'Show <code> on the map'",
       rb.length === 2 && rb.every(b => b.type === "button") && rb.map(b => b.getAttribute("aria-label") + "|" + b.textContent).join(";") === "Show R001 on the map|R001;Show R002 on the map|R002");
    ok("UI FIX 9 ROUTES: before a route is picked, the Route sheet button is disabled (as on main)", !!sheet() && sheet().disabled);
    await press(rb[1]);
    ok("⭐ UI FIX 9 ROUTES: pressing R002's button picks it (aria-current) and the Route sheet button comes on — reachable from the keyboard now",
       rb[1].getAttribute("aria-current") === "true" && !rb[0].hasAttribute("aria-current") && sheet() && !sheet().disabled);
    ok("3c ROUTES DOM: picking a route re-renders the page and reads the diversions / holding areas NO further time",
       CALLS.div === n0.div && CALLS.hold === n0.hold, JSON.stringify([n0, CALLS]));
    ok("P5: ...for an admin login the side panel is not an extra tab stop (its own controls are)", !R.el.querySelector('[aria-label="Routes panel"]'));
    ok("P5: an admin login sees Route all, Clear all routes, the Create route panel and each row's Route / Edit / Delete",
       [...R.el.querySelectorAll("button")].some(b => /^Route all/.test(b.textContent)) && /Create route/.test(R.el.textContent)
       && [...R.el.querySelectorAll("button")].some(b => b.textContent === "Clear all routes")
       // NARROWED 27 Oct 2026 (merged with UI fix 10): Edit and Delete… sit in each row's "⋯" menu now
       && R.el.querySelectorAll("tbody details.row-menu").length >= 2
       && [...R.el.querySelectorAll("tbody .row-menu-list button")].filter(b => b.textContent === "Delete…").length === 2
       && !R.el.querySelector("[data-readonly-note]"));
    await R.done();

    // ---- 27 Oct 2026 (decision P5): a PLANNER login reads the network and changes nothing ----
    w.__ACCESS.info = { role: "planner", label: "Planner", via: "login", can_approve: true, ipt: null, name: "Pat", email: "pat@example.org" };
    const PL = await mount("locations");
    const pnames = [...PL.el.querySelectorAll("button[data-loc-open]")];
    ok("⭐ P5 LOCATIONS (planner): one line says only an admin changes locations; no + Add location anywhere",
       (PL.el.querySelector("[data-readonly-note]") || {}).textContent === "Only an admin can change locations."
       && ![...PL.el.querySelectorAll("button")].some(b => /Add location/.test(b.textContent)));
    ok("P5 LOCATIONS (planner): each name button reads 'Show <the location> on the map', not Edit",
       pnames.length === 3 && pnames[1].getAttribute("aria-label") === "Show Northfield Quarry on the map");
    await press(pnames[1]);
    ok("🔴 P5 LOCATIONS (planner): pressing a name opens no editor (no 'Editing', no Name box, no Save)",
       !PL.el.querySelector(".ed-head") && ![...PL.el.querySelectorAll("input")].some(i => i.value === "Northfield Quarry")
       && ![...PL.el.querySelectorAll("button")].some(b => b.textContent === "Save" || b.textContent === "Create"));
    await PL.done();
    const PZ = await mount("zones");
    ok("P5 ZONES (planner): 'Only an admin can change zones.', no + Draw zone / + Haul road, no Delete, names read 'Show …'",
       (PZ.el.querySelector("[data-readonly-note]") || {}).textContent === "Only an admin can change zones."
       && ![...PZ.el.querySelectorAll("button")].some(b => /Draw zone|Haul road|^Delete$/.test(b.textContent.trim()))
       && [...PZ.el.querySelectorAll("button[data-zone-open]")].every(b => /^Show .* on the map$/.test(b.getAttribute("aria-label"))));
    const pzPanel = PZ.el.querySelector('[role="region"][aria-label="Zones panel"]');
    ok("P5 ZONES (planner): the side panel, which may hold no control now, is a named tab stop so the keyboard can scroll it (axe scrollable-region-focusable)",
       !!pzPanel && pzPanel.tabIndex === 0);
    await press(PZ.el.querySelector("button[data-zone-open]"));
    ok("🔴 P5 ZONES (planner): pressing a zone shows it, opens no editor", !PZ.el.querySelector("input[aria-label], textarea") || !/Editing Z/.test(PZ.el.textContent));
    await PZ.done();
    const PR = await mount("routes");
    ok("⭐ P5 ROUTES (planner): 'Only an admin can change routes.'; no Create route panel, no Route all, no Clear all routes, no Route / Edit / Delete",
       (PR.el.querySelector("[data-readonly-note]") || {}).textContent === "Only an admin can change routes."
       && !/Create route/.test(PR.el.textContent)
       && ![...PR.el.querySelectorAll("button")].some(b => /^Route all|^Clear all routes$|^Edit$|^Delete…?$|^Route$/.test(b.textContent.trim()))
       && !PR.el.querySelector("tbody details.row-menu"));
    // NARROWED 9 Nov 2026 (v2.1 task 2.1-6): the collision evidence is section C of the Route analysis menu now
    ok("P5 ROUTES (planner): the route sheet, the route analysis (collision evidence is its section C) and the route map stay",
       [...PR.el.querySelectorAll("button")].some(b => b.textContent === "Route sheet (drivers)")
       && [...PR.el.querySelectorAll("[data-route-analysis] summary")].some(s => /Route analysis/.test(s.textContent))
       && ![...PR.el.querySelectorAll("button")].some(b => /Collision evidence/.test(b.textContent)));
    await PR.done();
  } finally { w.fetch = fetchWas; w.mapboxgl.Map = MapWas; w.__ACCESS.info = infoWas; }
}

// 5 Nov 2026 (the mockup John approved, notes layout-fullscreen-mockup-1105, Q1-Q8): a site's layout full screen on Locations.
// The ⤢ map control (made by the map's addControl, so the stub calls onAdd), the grid laid over the window, Chrome asked for its
// own full screen, and the ways out: ⤡, a window under 1,024 px, the site's card closing, leaving the page. Esc and Chrome's own
// exit keep the layout over the window. NOT covered here: the drawing tools in full screen (Terra Draw needs a browser: the
// Chrome check, notes layout-fullscreen-mockup-1105\built\), the look (the UI audit).
async function fullScreenDom(){
  const MapWas = w.mapboxgl.Map, mmWas = w.matchMedia;
  const ctlBox = w.document.createElement("div"); w.document.body.appendChild(ctlBox);
  w.mapboxgl.Map = function(){
    const m = new Proxy({}, { get: (t, k) => {
      if (k === "on") return (ev, a, b) => { const fn = typeof a === "function" ? a : b; if (ev === "load") setTimeout(() => fn(), 0); return m; };
      if (k === "addControl") return (c) => { if (c && c.onAdd){ const n = c.onAdd(m); if (n) ctlBox.appendChild(n); } return m; };
      if (k === "getCanvas" || k === "getCanvasContainer" || k === "getContainer") return () => ({ style: {}, addEventListener(){}, removeEventListener(){} });
      if (k === "getZoom") return () => 10;
      if (k === "getCenter") return () => ({ lng: 0, lat: 0 });
      if (k === "getBounds") return () => ({ getWest: () => 0, getEast: () => 1, getSouth: () => 0, getNorth: () => 1 });
      if (k === "getSource" || k === "getLayer" || k === "getStyle") return () => null;
      if (k === "queryRenderedFeatures") return () => [];
      if (k === "isStyleLoaded" || k === "loaded") return () => true;
      if (k === "then") return undefined;
      return () => m;
    } });
    return m;
  };
  // a desk window that can be narrowed: matchMedia's change listener is kept
  let wide = true; const mqOn = [];
  const isDesk = (q) => /min-width: 1024px/.test(q);
  w.matchMedia = (q) => ({ get matches(){ return isDesk(q) ? wide : false; }, media: q,
    addEventListener(t, f){ if (isDesk(q)) mqOn.push(f); }, removeEventListener(){}, addListener(f){ if (isDesk(q)) mqOn.push(f); }, removeListener(){} });
  // Chrome's own full screen, counted
  const doc = w.document, de = doc.documentElement; let fsEl = null; const FS = { req: 0, exit: 0 };
  const fsWas = Object.getOwnPropertyDescriptor(doc, "fullscreenElement"), reqWas = de.requestFullscreen, exitWas = doc.exitFullscreen;
  Object.defineProperty(doc, "fullscreenElement", { configurable: true, get: () => fsEl });
  de.requestFullscreen = () => { FS.req++; fsEl = de; doc.dispatchEvent(new w.Event("fullscreenchange")); return Promise.resolve(); };
  doc.exitFullscreen = () => { FS.exit++; fsEl = null; doc.dispatchEvent(new w.Event("fullscreenchange")); return Promise.resolve(); };
  const LOCS = { type: "FeatureCollection", features: [["L001", "Kilby Ridge Quarry", -1.238, 52.561], ["L003", "Brook Pit", -0.752, 52.694]]
    .map(([id, name, lon, lat]) => ({ type: "Feature", geometry: { type: "Point", coordinates: [lon, lat] },
      properties: { id, name, role: "origin", loc_type: "Quarry", supplies: ["Small aggregate"], receives: [] } })) };
  const fetchWas = w.fetch;
  w.fetch = (url) => { const u = String(url);
    if (/\/locations\/geojson$/.test(u)) return respond(LOCS);
    if (/\/routes\/status$/.test(u)) return respond([]);
    if (/\/routes\/summary$/.test(u)) return respond({ here_configured: true });
    if (/\/zones$/.test(u)) return respond({ zones: [], haul_links: {} });
    if (/\/gates\?/.test(u)) return respond({ gates: [] });
    return new Promise(() => {}); };
  const infoWas = w.__ACCESS.info;
  w.__ACCESS.info = { role: "admin", label: "Admin", via: "login", can_approve: true, ipt: null, name: "Ada", email: "ada@example.org" };
  const el = doc.createElement("div"); doc.body.appendChild(el); const r = w.ReactDOM.createRoot(el);
  const settle = async () => { for (let i = 0; i < 5; i++) await tick(); };
  const press = async (b) => { await act(async () => { b.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); await settle(); };
  const btn = () => ctlBox.querySelector("[data-full-ctl] button"), box = () => ctlBox.querySelector("[data-full-ctl]");
  const grid = () => el.querySelector("[data-full]");
  let mounted = false;
  try {
    await act(async () => { r.render(w.React.createElement(w.DataManagement, { meta: META, who: "t", subTab: "locations", onSubTab(){} })); });
    mounted = true; await settle();
    ok("⭐ FULL SCREEN: the map carries ONE control of its own for it, a named <button> ('Full screen', its ⤢ drawn by CSS), hidden while no site's layout is open",
       ctlBox.querySelectorAll("[data-full-ctl]").length === 1 && !!btn() && btn().type === "button" && btn().textContent === "" && btn().getAttribute("aria-pressed") === "false"
       && btn().getAttribute("aria-label") === "Full screen" && box().style.display === "none" && /mapboxgl-ctrl-group/.test(box().className));
    await press(el.querySelector('button[data-loc-open="L003"]'));
    ok("⭐ FULL SCREEN: opening a site (its Site layout card) shows the button; nothing is full screen yet",
       box().style.display === "" && !grid() && FS.req === 0);
    const under = doc.createElement("button"); under.textContent = "Covered"; doc.body.insertBefore(under, el);
    await press(btn());
    const g = grid(), card = g && g.firstElementChild, mapDiv = card && card.firstElementChild, panel = g && g.children[1];
    const upChain = []; for (let n = g; n && n !== doc.body; n = n.parentElement) upChain.push(n);
    ok("⭐ FULL SCREEN: the page under it is inert while covered (Tab and a screen reader stay in the full screen); the grid and its own parents are not",
       !!g && under.hasAttribute("inert") && upChain.every(n => !n.hasAttribute("inert")) && !g.querySelector("[inert]"));
    ok("⭐ FULL SCREEN: ⤢ lays the Locations grid over the window (sl-full) and asks Chrome for its own full screen once (Q1)",
       !!g && / sl-full$/.test(g.className) && FS.req === 1 && fsEl === de);
    // NARROWED 26 Nov 2026 (own look B1 after): the full screen is on the page white with hairlines between its columns, so each open column is 25 px wider (12 + 12 padding and the hairline) and what is inside keeps its width
    ok("FULL SCREEN: before Draw the map takes the window less a 380 px column for the site's panel (Q4); the SAME map div fills its card  [NARROWED: 405 px]",
       !!g && g.style.gridTemplateColumns === "minmax(0, 1fr) 405px" && card.style.gridColumn === "1" && panel.style.gridColumn === "2"
       && panel.style.overflowY === "auto" && mapDiv.style.height === "100%");
    ok("FULL SCREEN: the button turns into 'Leave full screen' (pressed; CSS draws ⤡)",
       btn().textContent === "" && btn().getAttribute("aria-label") === "Leave full screen" && btn().getAttribute("aria-pressed") === "true");
    const notice = w.__TENANT.demo_notice, pill = el.querySelector(".sl-demo-on-map");
    ok("FULL SCREEN: the demo notice stays on screen while the header is covered (Q6): a DEMO pill on the map, only on a demo",
       notice ? (!!pill && pill.textContent === "DEMO" + notice) : !pill, String(notice));
    await act(async () => { doc.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await settle();
    ok("⭐ FULL SCREEN: Esc does not leave it (Q2: Esc stays the drawing's)", !!grid());
    await act(async () => { fsEl = null; doc.dispatchEvent(new w.Event("fullscreenchange")); }); await settle();
    ok("⭐ FULL SCREEN: Chrome leaving its own full screen (its Esc, F11) keeps the layout over the window (Q2)", !!grid() && btn().getAttribute("aria-pressed") === "true");
    await press(btn());
    ok("FULL SCREEN: ⤡ leaves; Chrome is not asked again when it had already left (exitFullscreen 0); the page is no longer inert",
       !grid() && FS.exit === 0 && btn().getAttribute("aria-pressed") === "false" && box().style.display === "" && !under.hasAttribute("inert") && !doc.querySelector("[inert]"));
    under.remove();
    await press(btn());
    await press(btn());
    ok("⭐ FULL SCREEN: ⤢ then ⤡ asks Chrome to leave its full screen too (exitFullscreen 1); the map is back at its page height",
       !grid() && FS.req === 2 && FS.exit === 1 && fsEl === null && !!el.querySelector('div[style*="62vh"]'));
    await press(btn());
    await act(async () => { wide = false; mqOn.forEach(f => f()); }); await settle();
    ok("⭐ FULL SCREEN: a window narrowed under 1,024 px leaves it, and the button goes (no phone, no narrow window)",
       !grid() && FS.exit === 2 && box().style.display === "none");
    await act(async () => { wide = true; mqOn.forEach(f => f()); }); await settle();
    await press(btn());
    const cancel = [...el.querySelectorAll("button")].find(b => b.textContent === "Cancel");
    await press(cancel);
    ok("FULL SCREEN: closing the site's card leaves it (nothing left to show full screen)", !grid() && FS.exit === 3 && box().style.display === "none");
    await press(el.querySelector('button[data-loc-open="L003"]'));
    await press(btn());
    await act(async () => { r.unmount(); }); mounted = false; await settle();
    ok("FULL SCREEN: leaving the page while full screen gives Chrome its bars back", FS.exit === 4 && fsEl === null);
  } finally {
    if (mounted) await act(async () => { r.unmount(); });
    el.remove(); ctlBox.remove(); w.fetch = fetchWas; w.mapboxgl.Map = MapWas; w.matchMedia = mmWas; w.__ACCESS.info = infoWas;
    de.requestFullscreen = reqWas; doc.exitFullscreen = exitWas;
    if (fsWas) Object.defineProperty(doc, "fullscreenElement", fsWas); else delete doc.fullscreenElement;
  }
}

// 8 Nov 2026 (v2.1 tasks 2.1-5 + 2.1-7 + 2.1-8, the mockup John approved: notes routes-page-layout-mockup-1108, Q1-Q7): the Routes
// page — Out · Back · Both on the map, the five layers read only when ticked, each leg's distance and time in the table, full screen
async function routesPageDom(){
  const MapWas = w.mapboxgl.Map, mmWas = w.matchMedia, popWas = w.mapboxgl.Popup;
  const ctlBox = w.document.createElement("div"); w.document.body.appendChild(ctlBox);
  const L = {}, S = {}, VIS = {}, FILT = {};
  w.mapboxgl.Popup = function(){ const p = { setLngLat: () => p, setHTML: () => p, addTo: () => p, remove(){} }; return p; };
  w.mapboxgl.Map = function(){
    const m = new Proxy({}, { get: (t, k) => {
      if (k === "on") return (ev, a, b) => { const fn = typeof a === "function" ? a : b; if (ev === "load") setTimeout(() => fn(), 0); return m; };
      if (k === "addControl") return (c) => { if (c && c.onAdd){ const n = c.onAdd(m); if (n) ctlBox.appendChild(n); } return m; };
      if (k === "getCanvas" || k === "getCanvasContainer" || k === "getContainer") return () => ({ style: {}, addEventListener(){}, removeEventListener(){} });
      if (k === "getZoom") return () => 10;
      if (k === "getCenter") return () => ({ lng: 0, lat: 0 });
      if (k === "getBounds") return () => ({ getWest: () => 0, getEast: () => 1, getSouth: () => 0, getNorth: () => 1 });
      if (k === "addLayer") return (l) => { L[l.id] = l; VIS[l.id] = (l.layout && l.layout.visibility) || "visible"; return m; };
      if (k === "getLayer") return (id) => L[id];
      if (k === "addSource") return (id, s) => { S[id] = { ...s, setData(d){ this.data = d; } }; return m; };
      if (k === "getSource") return (id) => S[id];
      if (k === "setLayoutProperty") return (id, p, v) => { if (p === "visibility") VIS[id] = v; return m; };
      if (k === "getLayoutProperty") return (id, p) => (p === "visibility" ? VIS[id] : undefined);
      if (k === "setFilter") return (id, f) => { FILT[id] = f; return m; };
      if (k === "hasImage") return () => false;
      if (k === "getStyle") return () => ({ layers: [] });
      if (k === "queryRenderedFeatures") return () => [];
      if (k === "isStyleLoaded" || k === "loaded") return () => true;
      if (k === "then") return undefined;
      return () => m;
    } });
    return m;
  };
  let wide = true; const mqOn = [];
  const isDesk = (q) => /min-width: 1024px/.test(q);
  w.matchMedia = (q) => ({ get matches(){ return isDesk(q) ? wide : false; }, media: q,
    addEventListener(t, f){ if (isDesk(q)) mqOn.push(f); }, removeEventListener(){}, addListener(f){ if (isDesk(q)) mqOn.push(f); }, removeListener(){} });
  const doc = w.document, de = doc.documentElement; let fsEl = null;
  const fsWas = Object.getOwnPropertyDescriptor(doc, "fullscreenElement"), reqWas = de.requestFullscreen, exitWas = doc.exitFullscreen;
  Object.defineProperty(doc, "fullscreenElement", { configurable: true, get: () => fsEl });
  de.requestFullscreen = () => { fsEl = de; return Promise.resolve(); };
  doc.exitFullscreen = () => { fsEl = null; return Promise.resolve(); };
  const LOCS = { type: "FeatureCollection", features: [["L001", "Kilby Ridge Quarry", -1.238, 52.561], ["L003", "Brook Pit", -0.752, 52.694]]
    .map(([id, name, lon, lat]) => ({ type: "Feature", geometry: { type: "Point", coordinates: [lon, lat] },
      properties: { id, name, role: "origin", loc_type: "Quarry", supplies: ["Small aggregate"], receives: [] } })) };
  const leg = (km, hr, alt) => ({ alt_index: alt || 0, baked: true, distance_km: km, duration_hr: hr, error: null, haul_zones: [], haul_recorded: true });
  const P = "Artic Tipper (44t)";
  const STATUS = [
    { id: "R001", origin: "Kilby Ridge Quarry", dest: "Brook Pit", origin_id: "L001", dest_id: "L003", ipt: null, haul_roads: [], gate_blockers: [],
      profiles: { [P]: { baked: true, distance_km: 40, duration_hr: 0.75, legs: { loaded: [leg(40, 0.75), leg(44, 0.8, 1)], return: [leg(42, 0.5)] }, return_baked: true, alt_count: 2 } } },
    { id: "R002", origin: "Brook Pit", dest: "Kilby Ridge Quarry", origin_id: "L003", dest_id: "L001", ipt: null, haul_roads: [], gate_blockers: [],
      profiles: { [P]: { baked: true, distance_km: 12, duration_hr: 0.25, legs: { loaded: [leg(12, 0.25)] }, return_baked: false, alt_count: 1 } } },
  ];
  const line = (id, lg) => ({ type: "Feature", geometry: { type: "LineString", coordinates: [[-1.2, 52.5], [-0.8, 52.7]] }, properties: { route_id: id, leg: lg } });
  const COMM = { kinds: [{ key: "school", label: "School", colour: "#7C3AED", symbol: "triangle" }, { key: "cycle", label: "Cycle route", colour: "#0EA5E9", symbol: "line" }],
    features: [{ type: "Feature", geometry: { type: "Point", coordinates: [-1, 52.6] }, properties: { kind: "school", name: "Brook School" } },
               { type: "Feature", geometry: { type: "Point", coordinates: [-1.1, 52.6] }, properties: { kind: "school", name: "Ridge School" } },
               { type: "Feature", geometry: { type: "LineString", coordinates: [[-1, 52.6], [-0.9, 52.65]] }, properties: { kind: "cycle", name: "NCN 6" } }] };
  const COLL = { features: [{ type: "Feature", geometry: { type: "Point", coordinates: [-1, 52.6] }, properties: { severity: 2, severity_word: "Serious", along: "route" } },
                            { type: "Feature", geometry: { type: "Point", coordinates: [-1, 52.61] }, properties: { severity: 3, severity_word: "Slight", along: "alternative" } }] };
  const seen = [];
  const fetchWas = w.fetch;
  w.fetch = (url) => { const u = String(url); seen.push(u);
    if (/\/locations\/geojson$/.test(u)) return respond(LOCS);
    if (/\/routes\/status$/.test(u)) return respond(STATUS);
    if (/\/routes\/summary$/.test(u)) return respond({ here_configured: true });
    if (/\/zones$/.test(u)) return respond({ zones: [], haul_links: {} });
    if (/\/routes\/geojson\?/.test(u)){ const lg = new URLSearchParams(u.split("?")[1]).get("leg");
      return respond({ type: "FeatureCollection", features: STATUS.filter(r => r.profiles[P].legs[lg]).map(r => line(r.id, lg)) }); }
    if (/\/api\/community$/.test(u)) return respond(COMM);
    if (/\/api\/collisions$/.test(u)) return respond(COLL);
    return new Promise(() => {}); };
  const infoWas = w.__ACCESS.info;
  w.__ACCESS.info = { role: "admin", label: "Admin", via: "login", can_approve: true, ipt: null, name: "Ada", email: "ada@example.org" };
  const el = doc.createElement("div"); doc.body.appendChild(el); const r = w.ReactDOM.createRoot(el);
  const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
  const press = async (b) => { await act(async () => { b.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); await settle(); };
  const render = async (sub) => { await act(async () => { r.render(w.React.createElement(w.DataManagement, { meta: META, who: "t", subTab: sub, onSubTab(){} })); }); await settle(); };
  const geo = (lg) => seen.filter(u => /\/routes\/geojson\?/.test(u) && u.includes("leg=" + lg)).length;
  const btn = () => ctlBox.querySelector("[data-full-ctl] button"), box = () => ctlBox.querySelector("[data-full-ctl]");
  let mounted = false;
  try {
    await render("routes"); mounted = true;
    const legBtns = [...el.querySelectorAll("[data-leg-pick]")];
    ok("⭐ 2.1-7: the Routes map carries Out · Back · Both as one named group of three buttons, Both pressed first (Q2)",
       legBtns.length === 3 && !!el.querySelector('[role="group"][aria-label="Direction drawn"]')
       && legBtns.map(b => b.textContent).join("|") === "Both|Out|Back" && legBtns[0].getAttribute("aria-pressed") === "true"
       && legBtns.slice(1).every(b => b.getAttribute("aria-pressed") === "false"));
    ok("🔴 2.1-7: the header's Laden out / Empty back select is gone",
       ![...el.querySelectorAll("select")].some(s => s.getAttribute("aria-label") === "Direction drawn") && !/Laden out|Empty back/.test(el.textContent));
    ok("⭐ 2.1-7: Both reads both legs (one read each) and the routes source's lines carry their leg (green out, amber back)",
       geo("loaded") >= 1 && geo("return") >= 1 && !!S.routes && (S.routes.data.features || []).some(f => f.properties.leg === "return")
       && (S.routes.data.features || []).some(f => f.properties.leg === "loaded"));
    const rl = L["route-line"], ra = L["route-arrows"];
    // REVERSED 24 Nov 2026 (Routes rethink, Q3): ink out, grey back (was green #059669, amber #F59E0B)
    ok("⭐ 2.1-7: the lines are solid, coloured by leg (out #3A3C41 ink, back #8E9197 grey), each offset LEFT of its travel; arrows ride along them",
       !!rl && JSON.stringify(rl.paint["line-color"]) === JSON.stringify(["match", ["get", "leg"], "return", "#8E9197", "#3A3C41"])
       && !rl.paint["line-dasharray"] && JSON.stringify(rl.paint["line-offset"]).includes("-2.2") && !!ra && ra.layout["symbol-placement"] === "line");
    // NARROWED 24 Nov 2026 (Routes rethink, Q4): the picked option a solid sign-blue line, a route picked not open a soft halo of it
    ok("2.1-7: the picked route is a blue halo, never red (Q3); the picked option solid sign blue (24 Nov)",
       !!L["sel-line"] && L["sel-line"].paint["line-color"] === "#0B4EA2" && L["sel-line"].paint["line-opacity"] === 1
       && !!L["sel-halo"] && L["sel-halo"].paint["line-color"] === "#0B4EA2" && L["sel-halo"].paint["line-opacity"] === 0.3);
    const n0 = geo("loaded"), r0 = geo("return");
    await press(legBtns[1]);
    ok("2.1-7: Out draws the laden leg alone (no read of the leg back) and is pressed",
       geo("loaded") === n0 + 1 && geo("return") === r0 && el.querySelector('[data-leg-pick="loaded"]').getAttribute("aria-pressed") === "true");
    await press(el.querySelector('[data-leg-pick="both"]'));
    // the table
    const heads = [...el.querySelectorAll("th[data-leg-col]")].map(t => t.textContent);
    const unit = heads[0] ? heads[0].replace("Out ", "") : "";
    ok("⭐ 2.1-7: the table shows Out / Back side by side, distance and minutes, in place of the one distance column (Q7)",
       heads.length === 4 && /^(mi|km)$/.test(unit) && heads.join("|") === `Out ${unit}|Out min|Back ${unit}|Back min`);
    const rowOf = (id) => el.querySelector(`[data-leg-out="${id}"]`).parentElement;
    const cells = (id) => [...rowOf(id).querySelectorAll("td")].map(t => t.textContent);
    const c1 = cells("R001"), i1 = c1.indexOf(el.querySelector('[data-leg-out="R001"]').textContent);
    ok("2.1-7: R001's legs read as typed: out 45 min, back 30 min (the shown vehicle, the primary)",
       c1[i1 + 1] === "45" && c1[i1 + 3] === "30" && c1[i1] !== "—" && c1[i1 + 2] !== "—");
    const c2 = cells("R002"), i2 = c2.indexOf(el.querySelector('[data-leg-out="R002"]').textContent);
    ok("2.1-7: a leg not routed reads '—' (R002 has no leg back)", c2[i2 + 1] === "15" && c2[i2 + 2] === "—" && c2[i2 + 3] === "—");
    const altSel = [...el.querySelectorAll("select")].find(s => s.getAttribute("aria-label") === "Route option drawn");
    await act(async () => { w.React && altSel && (Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set.call(altSel, "1"), altSel.dispatchEvent(new w.Event("change", { bubbles: true }))); }); await settle();
    const c3 = cells("R001"), i3 = c3.indexOf(el.querySelector('[data-leg-out="R001"]').textContent);
    ok("2.1-7: the table follows the option drawn (Alt 1: out 48 min, no Alt 1 back)", c3[i3 + 1] === "48" && c3[i3 + 3] === "—");
    await act(async () => { Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set.call(altSel, "0"); altSel.dispatchEvent(new w.Event("change", { bubbles: true })); }); await settle();
    // the layers
    const ticks = [...el.querySelectorAll("input[data-route-layer]")];
    ok("⭐ 2.1-5: a Layers box on the Routes map with five ticks, all off (Q4), and nothing read until one is ticked",
       ticks.map(t => t.getAttribute("data-route-layer")).join("|") === "closures|limits|places|collisions|cycle" && ticks.every(t => !t.checked)
       && !seen.some(u => /\/api\/(community|collisions|restrictions|public\/limits)/.test(u)) && !L["rl-places"]);
    ok("2.1-5: the ticks name the layers in words", /Planned road closures/.test(el.textContent) && /Lorry limits/.test(el.textContent)
       && /Community places/.test(el.textContent) && /Collisions/.test(el.textContent) && /Cycle routes/.test(el.textContent));
    await act(async () => { ticks[2].click(); }); await settle();
    const lab = (k) => el.querySelector(`input[data-route-layer="${k}"]`).parentElement.textContent;
    ok("⭐ 2.1-5: ticking Community places reads the staff map's own places once and shows them; the count beside the tick (2 places)",
       seen.filter(u => /\/api\/community$/.test(u)).length === 1 && VIS["rl-places"] === "visible" && VIS["rl-cycle"] === "none" && /Community places2$/.test(lab("places")));
    await act(async () => { el.querySelector('input[data-route-layer="cycle"]').click(); }); await settle();
    ok("2.1-5: Cycle routes is its own tick (Q6) and reads nothing more (the same places read): 1 cycle route",
       seen.filter(u => /\/api\/community$/.test(u)).length === 1 && VIS["rl-cycle"] === "visible" && /Cycle routes1$/.test(lab("cycle")));
    await act(async () => { el.querySelector('input[data-route-layer="collisions"]').click(); }); await settle();
    ok("⭐ 2.1-5: Collisions as the staff map: every severity drawn, those near an alternative hidden while none is drawn (Q5); the count is the route's",
       seen.filter(u => /\/api\/collisions$/.test(u)).length === 1 && VIS["rl-coll"] === "visible"
       && JSON.stringify(FILT["rl-coll"]) === JSON.stringify(["==", ["get", "along"], "route"]) && /Collisions1$/.test(lab("collisions")));
    await act(async () => { el.querySelector('input[data-route-layer="places"]').click(); }); await settle();
    ok("2.1-5: unticking hides it (the read is kept)", VIS["rl-places"] === "none" && seen.filter(u => /\/api\/community$/.test(u)).length === 1);
    await render("locations");
    ok("⭐ 2.1-5: the layers are the Routes page's only: on Locations every one is hidden and the box is gone",
       ["rl-cycle", "rl-coll", "rl-places"].every(id => VIS[id] === "none") && !el.querySelector("[data-route-map-box]"));
    await render("routes");
    ok("2.1-5: back on Routes the ticked ones show again", VIS["rl-cycle"] === "visible" && VIS["rl-coll"] === "visible");
    // full screen
    ok("⭐ 2.1-8: the ⤢ control shows on the Routes page at a desk (Q1)", !!box() && box().style.display === "");
    await press(btn());
    const g = el.querySelector("[data-full]");
    ok("⭐ 2.1-8: ⤢ lays the page over the window: the route list | the map | the chosen route (300 px | map | 380 px), the panel hidden  [NARROWED 26 Nov: 325 | map | 405, the same insides on white]",
       !!g && / sl-full$/.test(g.className) && g.style.gridTemplateColumns === "325px minmax(0, 1fr) 405px"
       && !!el.querySelector("[data-route-full-list]") && !!el.querySelector("[data-route-full-details]") && fsEl === de);
    ok("2.1-8: the list holds every route with its two legs", el.querySelectorAll("[data-route-full-pick]").length === 2
       && /Out .*Back /.test(el.querySelector('[data-route-full-pick="R001"]').textContent));
    ok("2.1-8: with nothing picked the right column says how to pick one", /Pick a route on the map or in the list\./.test(el.querySelector("[data-route-full-details]").textContent));
    await press(el.querySelector('[data-route-full-pick="R001"]'));
    const det = el.querySelector("[data-route-full-details]");
    ok("⭐ 2.1-8: picking a route puts its two legs on the right (45 min out, 30 min back), with the route sheet and collision evidence buttons",
       /R001 · Kilby Ridge Quarry → Brook Pit/.test(det.textContent) && /45 min/.test(det.querySelector('[data-route-full-leg="loaded"]').textContent)
       && /30 min/.test(det.querySelector('[data-route-full-leg="return"]').textContent)
       && el.querySelector('[data-route-full-pick="R001"]').getAttribute("aria-current") === "true");
    const folds = [...g.querySelectorAll("button.sl-fold")];
    await press(folds[0]);
    ok("2.1-8: « folds the list to a strip  [NARROWED 26 Nov: the other column 405]", g.style.gridTemplateColumns === "44px minmax(0, 1fr) 405px" && !el.querySelector("[data-route-full-pick]"));
    await press([...g.querySelectorAll("button.sl-fold")][1]);
    ok("2.1-8: » folds the chosen route to a strip", g.style.gridTemplateColumns === "44px minmax(0, 1fr) 44px");
    await act(async () => { wide = false; mqOn.forEach(f => f()); }); await settle();
    ok("⭐ 2.1-8: a window under 1,024 px leaves it, and the button goes", !el.querySelector("[data-full]") && box().style.display === "none");
    await act(async () => { wide = true; mqOn.forEach(f => f()); }); await settle();
    await press(btn());
    await press(btn());
    ok("2.1-8: ⤡ leaves; the table is back", !el.querySelector("[data-full]") && !!el.querySelector('[data-leg-out="R001"]'));
  } finally {
    if (mounted) await act(async () => { r.unmount(); });
    el.remove(); ctlBox.remove(); w.fetch = fetchWas; w.mapboxgl.Map = MapWas; w.mapboxgl.Popup = popWas; w.matchMedia = mmWas; w.__ACCESS.info = infoWas;
    de.requestFullscreen = reqWas; doc.exitFullscreen = exitWas;
    if (fsWas) Object.defineProperty(doc, "fullscreenElement", fsWas); else delete doc.fullscreenElement;
  }
}

// 8 Nov 2026 (v2.1 task 2.1-13): the week maps' figures — which routes are on today's plan, and each tag's words
async function commitMapFigsDom(){
  const f = w.commitMapFigs;
  ok("2.1-13: commitMapFigs is a global helper", typeof f === "function");
  const T = "2026-11-05", Y = "2026-11-04";
  const day = (date, q, t, trips) => ({ day_date: date, planned_qty: q, actual_qty: null, derived: { tonnes: t, trips } });
  const lines = [
    { route_id: "R1", unit: "t", week: { planned_qty: 500 }, week_derived: { tonnes: 500, trips: 20 }, days: [day(Y, 100, 100, 4), day(T, 120, 120, 5)] },
    { route_id: "R1", unit: "t", week: { planned_qty: 50 }, week_derived: { tonnes: 50, trips: 2 }, days: [day(T, 10, 10, 1)] },
    { route_id: "R2", unit: "m3", week: { planned_qty: 80 }, week_derived: { tonnes: 192, trips: 10 }, days: [day(T, 16, 38.4, 2)] },
    { route_id: "R3", unit: "t", week: { planned_qty: 75 }, week_derived: { tonnes: 75, trips: 3 }, days: [day(Y, 75, 75, 3), day(T, 0, 0, 0)] },
    { route_id: "R4", unit: "t", week: { planned_qty: 30 }, week_derived: { tonnes: 30, trips: 1 }, days: [day(T, 0, 0, 0)] },
    { route_id: "R4", unit: "m3", week: { planned_qty: 10 }, week_derived: { tonnes: 24, trips: 2 }, days: [day(T, 0, 0, 0)] },
  ];
  const d = f(lines, T);
  ok("⭐ 2.1-13: a route with a load on today's date is today's (two lines summed: 130 t · 6 trips); m³ stays m³",
     d.R1.today === true && d.R1.tag === "130 t · 6 trips" && d.R2.today === true && d.R2.tag === "16 m³ · 2 trips", JSON.stringify([d.R1, d.R2]));
  ok("⭐ 2.1-13: a route with nothing today is drawn faded and has no tag; its week's figures stay for the hover box",
     d.R3.today === false && d.R3.tag === "" && d.R3.todayText === "" && d.R3.weekText === "75 t · 3 trips", JSON.stringify(d.R3));
  ok("2.1-13: busiest today first (sort is minus today's tonnes); a route mixing units is counted in tonnes",
     d.R1.sort === -130 && d.R2.sort === -38.4 && d.R4.weekText === "54 t · 3 trips", JSON.stringify([d.R1.sort, d.R2.sort, d.R4.weekText]));
  const wk = f(lines);
  ok("⭐ 2.1-13 (Q6): with no today (the Look-ahead) every route is drawn and its tag is the week's",
     Object.values(wk).every(x => x.today === true) && wk.R1.tag === "550 t · 22 trips" && wk.R3.tag === "75 t · 3 trips" && wk.R1.sort === -550, JSON.stringify(wk.R1));
  ok("2.1-13: a day with an actual but no plan still counts as today; one trip reads 'trip'",
     f([{ route_id: "R9", unit: "t", week: { planned_qty: 5 }, week_derived: { tonnes: 5, trips: 1 }, days: [{ day_date: T, planned_qty: 0, actual_qty: 5, derived: { tonnes: 0, trips: 1 } }] }], T).R9.today === true
     && f([{ route_id: "R9", unit: "t", week: {}, week_derived: { tonnes: 5, trips: 1 }, days: [] }]).R9.tag === "0 t · 1 trip");
  ok("2.1-13: no lines, no routes", Object.keys(f([], T)).length === 0 && Object.keys(f(null, T)).length === 0);
}

// ---- 8 Nov 2026 (v2.1 task 2.1-9): the Lorry plan panel MOUNTED — rows, words, views, Apply ----
async function lorryPlanDom(){
  const DAYS = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"];
  // 9 Nov 2026 (2.1-9b): each row's driving / work and each trip's drive / other, as the server sends them (the page's drop check reads them)
  const row = (n, trips, free, words, blocks, driving, work) => ({ n, trips, places: ["Melton Compound"], blocks, start: "07:00", end: "15:40",
    driving_minutes: driving == null ? 300 : driving, work_minutes: work == null ? 500 : work, break_minutes: 45, free_minutes: free, room_for: 0, used_pct: 90, free_words: words });
  const trip = (start, route) => ({ kind: "trip", route_id: route, dest_id: "L1", dest_name: "Melton Compound", line_key: route + "|11||", start, minutes: 91, qty: 29, unit: "t", material: "Small aggregate", day: "2026-11-04", drive: 64, other: 27 });
  const yard = (day) => ({ origin_id: "L002", yard_id: "L002", name: "Northfield Quarry", vehicle: "Artic Tipper (44t)", vehicle_short: "Tipper", gate: "Weighbridge", day,
    loads: 7, booked: 2, kept: 0, count: 2, places: ["Melton Compound"],
    lorries: [row(1, 6, 9, "Full day", [trip("07:00", "R011"), trip("08:31", "R011"), trip("10:02", "R011"), trip("11:33", "R011"), { kind: "break", start: "13:04", minutes: 45 }, trip("13:49", "R011"), trip("15:20", "R011")]),
              row(2, 1, 509, "8 h 29 free · room for 5 more trips", [trip("07:00", "R011")], 64, 91)] });
  const byDay = (n) => Object.fromEntries(DAYS.map(d => [d, n]));
  const view = (n, saved) => ({ by_day: byDay(n), week: n * 5, saved_week: saved, days: Object.fromEntries(DAYS.map(d => [d, [yard(d)]])) });
  const PLAN = { week: { from: "2026-11-02", to: "2026-11-08", bucket: "commit" }, days: DAYS, today: "2026-11-04", view_default: "chained", views: ["booked", "chained", "compressed"],
    shift_hours: 10, team_only: null, made_by: "Planner", made_at: "8 Nov 2026 20:00", week_confirmed: false, any_confirmed: false,
    booked: { by_day: byDay(27), week: 135 }, chained: view(16, 55), compressed: { ...view(14, 68), moves: [
      { line_key: "R018|11||", route_id: "R018", origin_name: "Northfield Quarry", dest_name: "Stockpile North", day: "2026-11-02", trips_from: 7, trips_to: 9, qty_from: 200, qty_to: 257.1, unit: "t", flags: ["CAP: 9 loads, the route's most a day is 8"] }], lines: { "R018|11||": {} }, flags: [] },
    day_hire: { rates: {}, typed: false, chained: null, compressed: null },
    words: { rule: "Each lorry's day: its trips as routed, the break the UK drivers' hours rules require, driving at most 9 h, inside the shift.", planning: "A planning figure.", compress: "A suggestion until Apply.", one_yard: "", not_modelled: "", sends_nothing: "", estimate: "" } };
  let gets = 0;
  w.fetch = (url) => { gets += /forecast-weeks\/lorry-plan\?/.test(String(url)) ? 1 : 0;
    return Promise.resolve({ ok: true, status: 200, headers: { get: () => "application/json" }, json: () => Promise.resolve(JSON.parse(JSON.stringify(PLAN))), text: () => Promise.resolve(JSON.stringify(PLAN)) }); };
  const norm = (t) => String(t || "").replace(/\s+/g, " ").trim();
  const mount = (props) => { const el = w.document.createElement("div"); w.document.body.appendChild(el); const r = w.ReactDOM.createRoot(el);
    act(() => { r.render(w.React.createElement(w.LorryPlan, { bucket: "commit", tick: 0, access: { role: "planner" }, onData: () => {}, weekConfirmed: false, ...props })); });
    return { el, done: () => { act(() => { r.unmount(); }); el.remove(); } }; };
  const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };
  const m = mount({});
  await settle();
  const sec = () => m.el.querySelector("[data-lorry-plan]");
  // REVERSED 25 Nov 2026 (the Look-ahead rethink, C1, Q10): the panel is the week's "By lorry" view: OPEN, no fold, no head
  // line (its figures are in the three cells); one GET
  ok("⭐ 2.1-9 DOM: the panel mounts OPEN with no fold and no head line; one GET",
     !!sec() && !m.el.querySelector("[data-lp-head]") && !m.el.querySelector("[data-lp-toggle]")
     && gets === 1 && m.el.querySelectorAll(".lp-row").length === 2);
  ok("⭐ 2.1-9 DOM: opened: Chained by yard, today's chip (Wed 4) pressed, the day's yard block with two lorry rows, no Apply in this view",
     // NARROWED 11 Nov 2026 (CLOCS card C-F7): today's chip says so ("Wed 4, today")
     sec().getAttribute("data-lp-view") === "chained" && [...m.el.querySelectorAll('[aria-label="Day"] button')].find(b => b.getAttribute("aria-pressed") === "true").textContent === "Wed 4, today"
     && m.el.querySelectorAll(".lp-row").length === 2 && !m.el.querySelector("[data-lp-apply]"));
  const kp = [...m.el.querySelectorAll(".lp-kpi")].map(e => norm(e.textContent));
  // NARROWED 25 Nov 2026 (the Look-ahead rethink, C1, card 3): THREE cells, a label over each figure
  const kc = [...m.el.querySelectorAll(".lp-kpi")].map(e => ({ l: norm(e.querySelector(".lp-kl").firstChild.textContent), v: norm(e.querySelector("b").textContent), s: norm((e.querySelector(":scope > span") || {}).textContent) }));
  ok("⭐ 2.1-9 DOM: the three figures: Lorries, Wed 4 16 (27 as booked · 80 against 135 this week); Lorry-days saved 11 (55 this week); Saved this week £ — and the link to type a rate",
     // NARROWED 30 Nov 2026 (G1 card A7): the second line says what it counts ("80 lorry-days against 135 this week")
     kc.length === 3 && kc[0].l === "Lorries, Wed 4" && kc[0].v === "16" && kc[0].s === "27 as booked · 80 lorry-days against 135 this week"
     && kc[1].l === "Lorry-days saved" && kc[1].v === "11" && kc[1].s === "55 this week"
     && kc[2].l === "Saved this week" && kc[2].v === "£ —" && kc[2].s === "Set a day rate" && !!m.el.querySelector('[data-lp-rate="1"]'), JSON.stringify(kc));
  const r1 = m.el.querySelector('[data-lp-lorry="1"]'), r2 = m.el.querySelector('[data-lp-lorry="2"]');
  ok("⭐ 2.1-9 DOM: lorry 1: six trip blocks and a hatched break, its free words 'Full day'; lorry 2: one trip, '8 h 29 free · room for 5 more trips'",
     r1.querySelectorAll(".lp-blk").length === 7 && r1.querySelectorAll(".lp-blk.is-break").length === 1 && norm(r1.querySelector(".lp-free").textContent) === "Full day"
     && r2.querySelectorAll(".lp-blk").length === 1 && norm(r2.querySelector(".lp-free").textContent) === "8 h 29 free · room for 5 more trips");
  // NARROWED 9 Nov 2026 (2.1-9b): for a planner a trip is a draggable details (.lp-trip) whose summary is the block face; the position sits on the details
  const blk = r1.querySelector(".lp-trip, .lp-blk");
  ok("⭐ 2.1-9 DOM: a trip block sits at its start time across a 06:00–19:00 track (07:00 = 7.7 %, 91 min = 11.7 % wide) and the track carries the words for a screen reader",
     Math.abs(parseFloat(blk.style.left) - 7.69) < 0.1 && Math.abs(parseFloat(blk.style.width) - 11.67) < 0.1 && /Lorry 1: 07:00 R011 → Melton Compound, 29 t/.test(r1.querySelector(".lp-track").getAttribute("aria-label")));
  ok("2.1-9 DOM: the yard's line: loads, places, booked vs chained, saved; the key names the place, the break and free",
     // NARROWED 25 Nov 2026 (C1, card 3): "sites", "n lorries as booked"
     norm(m.el.querySelector(".lp-sub").textContent) === "7 loads to 1 site · 2 lorries as booked · 2 chained" && norm(m.el.querySelector("[data-lp-key]").textContent).includes("required break"));
  act(() => { [...m.el.querySelectorAll('[aria-label="Lorry plan view"] button')].find(b => b.textContent === "Week compressed").click(); });
  ok("⭐ 2.1-9 DOM (Q12): Week compressed: Apply drawn for a planner on an unconfirmed week with moves, the moves fold says 1 move · 1 would raise a flag",
     sec().getAttribute("data-lp-view") === "compressed" && !!m.el.querySelector("[data-lp-apply]") && !m.el.querySelector("[data-lp-apply]").disabled
     && norm(m.el.querySelector("[data-lp-moves] button").textContent).includes("1 move this week · 1 would raise a flag"));
  act(() => { m.el.querySelector("[data-lp-moves] button").click(); });
  ok("2.1-9 DOM: the move row: the day, the line, loads and quantity from → to, the CAP flag in amber words",
     /Mon 2 ?R018 Northfield Quarry → Stockpile North ?7 → 9 loads · 200(\.0)? → 257\.1 t ?CAP: 9 loads/.test(norm(m.el.querySelector("[data-lp-move]").textContent)), norm(m.el.querySelector("[data-lp-move]").textContent));
  act(() => { [...m.el.querySelectorAll('[aria-label="Lorry plan view"] button')].find(b => b.textContent === "As booked").click(); });
  ok("2.1-9 DOM: As booked: no rows, no sheets, the note that it is the grid's own figure",
     !m.el.querySelector(".lp-row") && !m.el.querySelector("[data-lp-sheets]") && norm(sec().textContent).includes("Each line's own whole lorries"));
  m.done();
  const t = mount({ access: { role: "team", ipt: "IPT1" }, weekConfirmed: true });
  await settle();
  // NARROWED 25 Nov 2026 (C1): no fold to open
  act(() => { [...t.el.querySelectorAll('[aria-label="Lorry plan view"] button')].find(b => b.textContent === "Week compressed").click(); });
  ok("⭐ 2.1-9 DOM (Q10, Q12): a team login never sees Apply", !t.el.querySelector("[data-lp-apply]"));
  t.done();
  const c = mount({ weekConfirmed: true });
  await settle();
  // NARROWED 25 Nov 2026 (C1): no fold to open
  act(() => { [...c.el.querySelectorAll('[aria-label="Lorry plan view"] button')].find(b => b.textContent === "Week compressed").click(); });
  ok("⭐ 2.1-9 DOM (Q12): on a confirmed week a planner's Apply is drawn but disabled, saying to re-open the week",
     c.el.querySelector("[data-lp-apply]") && c.el.querySelector("[data-lp-apply]").disabled && /re-open/.test(c.el.querySelector("[data-lp-apply]").title));
  c.done();

  // ---- 9 Nov 2026 (2.1-9b, card 9): drag and drop between lorries, the trip menu, the saved arrangement and Reset ----
  const posts = [];
  let answer = () => ({ ok: true, status: 200, body: { ok: true, view: "chained", day: "2026-11-04", lorry: 2, lorries: {} } });
  w.fetch = (url, opt) => {
    const u = String(url);
    if (opt && opt.method === "POST") { posts.push({ u, body: opt.body ? JSON.parse(opt.body) : null }); const a = answer();
      return Promise.resolve({ ok: a.ok, status: a.status, url: u, headers: { get: () => "application/json" }, json: () => Promise.resolve(a.body), text: () => Promise.resolve(JSON.stringify(a.body)) }); }
    gets += /forecast-weeks\/lorry-plan\?/.test(u) ? 1 : 0;
    return Promise.resolve({ ok: true, status: 200, headers: { get: () => "application/json" }, json: () => Promise.resolve(JSON.parse(JSON.stringify(PLAN))), text: () => Promise.resolve(JSON.stringify(PLAN)) });
  };
  const d = mount({});
  await settle();
  // NARROWED 25 Nov 2026 (C1): no fold to open
  // 11 Nov 2026 (CLOCS card C-F6): until "Move trips" no trip can be dragged (each keeps its menu) and the drag hint is hidden
  const trips0 = [...d.el.querySelectorAll(".lp-trip")];
  ok("⭐ C-F6 DOM: before 'Move trips' no trip is draggable, each keeps its menu; the toggle reads 'Move trips', not pressed; no drag hint",
     trips0.length === 7 && trips0.every(t => t.getAttribute("draggable") === "false" && !!t.querySelector(".row-menu-list"))
     && d.el.querySelector("[data-lp-move-toggle]").textContent === "Move trips" && d.el.querySelector("[data-lp-move-toggle]").getAttribute("aria-pressed") === "false"
     && !d.el.querySelector("[data-lp-drag-hint]"));
  act(() => { d.el.querySelector("[data-lp-move-toggle]").click(); });
  ok("C-F6 DOM: pressed, the toggle reads 'Done' (aria-pressed)", d.el.querySelector("[data-lp-move-toggle]").textContent === "Done"
     && d.el.querySelector("[data-lp-move-toggle]").getAttribute("aria-pressed") === "true");
  const trips = [...d.el.querySelectorAll(".lp-trip")];
  const L1 = d.el.querySelector('[data-lp-lorry="1"]'), L2 = d.el.querySelector('[data-lp-lorry="2"]');
  // NARROWED 11 Nov 2026 (CLOCS card C-F6): after "Move trips"
  ok("⭐ 2.1-9b DOM (card 9): for a planner every trip is a draggable block with a name for a screen reader, the break is not; the track is a named group, not a picture",
     trips.length === 7 && trips.every(t => t.getAttribute("draggable") === "true" && /R011 → Melton Compound, lorry \d: move…$/.test(t.querySelector("summary").getAttribute("aria-label")))
     && L1.querySelectorAll(".lp-blk.is-break").length === 1 && !L1.querySelector(".lp-blk.is-break[draggable]") && L1.querySelector(".lp-track").getAttribute("role") === "group"
     && !!d.el.querySelector("[data-lp-drag-hint]"));
  const menu = L2.querySelector(".lp-trip .row-menu-list");
  const items = [...menu.querySelectorAll("button")].map(b => ({ t: norm(b.textContent), off: b.disabled }));
  ok("⭐ 2.1-9b DOM (card 9): lorry 2's one trip's menu offers lorry 1 and says why it cannot take it (the page's own look at the rule: 91 min into 9 min free); no day in the chained view",
     items.length === 1 && /^Move to lorry 1 · would pass the 10 h shift by \d+ min$/.test(items[0].t) && items[0].off === true, JSON.stringify(items));
  const g0 = gets;
  const m1 = [...L1.querySelector(".lp-trip .row-menu-list").querySelectorAll("button")];
  ok("⭐ 2.1-9b DOM (card 9): lorry 1's trip can go to lorry 2 (8 h 29 free) from the keyboard: the item is live", m1.length === 1 && norm(m1[0].textContent) === "Move to lorry 2" && !m1[0].disabled);
  await act(async () => { m1[0].click(); await new Promise(r => setTimeout(r, 0)); });
  await settle();
  ok("⭐ 2.1-9b DOM: the pick POSTs one move — the view, the yard and lorry type, the trip's line and day, from lorry 1 to lorry 2 on the same day — then re-reads the plan and says where it landed",
     posts.length === 1 && /forecast-weeks\/lorry-plan\/move\?bucket=commit$/.test(posts[0].u)
     && JSON.stringify(posts[0].body) === JSON.stringify({ view: "chained", yard_id: "L002", vehicle: "Artic Tipper (44t)", line_key: "R011|11||", from_day: "2026-11-04", from_lorry: 1, to_day: "2026-11-04", to_lorry: 2 })
     && gets === g0 + 1 && norm(d.el.querySelector('[role="status"]') && d.el.querySelector('[role="status"]').textContent) === "Moved to Wed 4, lorry 2.", JSON.stringify(posts[0]) + " gets " + gets);
  // a refusal from the server: the row's red words, nothing else changes
  answer = () => ({ ok: false, status: 409, body: { detail: "Would pass the 10 h shift by 13 min." } });
  await act(async () => { [...d.el.querySelector('[data-lp-lorry="1"] .lp-trip .row-menu-list').querySelectorAll("button")][0].click(); await new Promise(r => setTimeout(r, 0)); });
  await settle();
  const ref = d.el.querySelector("[data-lp-refused]");
  ok("⭐ 2.1-9b DOM (card 9): a drop the server refuses shows the reason in red on the lorry it was dropped on, in the server's words, and the block stays where it was",
     posts.length === 2 && !!ref && norm(ref.textContent) === "Would pass the 10 h shift by 13 min." && ref.closest(".lp-row").getAttribute("data-lp-lorry") === "2"
     && d.el.querySelectorAll('[data-lp-lorry="1"] .lp-trip').length === 6, ref && norm(ref.textContent));
  ok("2.1-9b DOM: no Reset while nothing is arranged", !d.el.querySelector("[data-lp-reset]"));
  d.done();
  // a saved arrangement in the data: the badge, the words and Reset (asked first)
  PLAN.arranged = { chained: ["Northfield Quarry"], compressed: [] };
  PLAN.chained.days["2026-11-04"][0].arranged = true; PLAN.chained.days["2026-11-04"][0].moved_by = "Planner";
  PLAN.words.arranged = "Your arrangement, kept for this week until its loads change; Reset puts Wayscope's plan back.";
  posts.length = 0; answer = () => ({ ok: true, status: 200, body: { deleted: 1 } });
  let asked = 0; const realConfirm = w.confirm; w.confirm = () => { asked++; return true; };
  const a = mount({});
  await settle();
  // NARROWED 25 Nov 2026 (C1): no fold to open
  // NARROWED 30 Nov 2026 (G1 card A17): the arranged words are in the note's 'i': open it, read it, close it
  const lpIb = a.el.querySelector('[data-lp-note="1"] .ibtn');
  if(lpIb) await act(async () => { lpIb.click(); await new Promise(r => setTimeout(r, 0)); });
  const lpPop = w.document.querySelector("#info-la-lorryplan-rule"), lpPopT = lpPop ? norm(lpPop.textContent) : "";
  if(lpIb) await act(async () => { lpIb.click(); await new Promise(r => setTimeout(r, 0)); });
  ok("⭐ 2.1-9b DOM (card 9): an arranged yard carries the badge 'your arrangement' and the panel's note says it is kept until the loads change; Reset is drawn",
     !!a.el.querySelector('[data-lp-arranged="1"] .lp-badge') && norm(a.el.querySelector('[data-lp-arranged="1"] .lp-badge').textContent) === "your arrangement"
     // NARROWED 30 Nov 2026 (G1 card A17): the note is one line; the arranged words are in its 'i' (read by opening it)
     && !!a.el.querySelector("[data-lp-reset]") && lpPopT.includes("kept for this week until its loads change")
     && !norm(a.el.querySelector('[data-lp-note="1"]').textContent).includes("kept for this week"), lpPopT.slice(0, 200));
  await act(async () => { a.el.querySelector("[data-lp-reset]").click(); await new Promise(r => setTimeout(r, 0)); });
  await settle();
  ok("⭐ 2.1-9b DOM (card 9): Reset asks first, then POSTs the reset for this view and re-reads the plan",
     asked === 1 && posts.length === 1 && /lorry-plan\/reset\?bucket=commit&view=chained$/.test(posts[0].u), posts.map(p => p.u).join(" "));
  w.confirm = realConfirm;
  a.done();
  // a team: the plain picture, nothing to drag, no menu, no Reset
  const tm = mount({ access: { role: "team", ipt: "IPT1" } });
  await settle();
  // NARROWED 25 Nov 2026 (C1): no fold to open
  ok("⭐ 2.1-9b DOM (Q10): a team sees the plan as a picture — no draggable trip, no menu, no Reset, the track role=img",
     !tm.el.querySelector(".lp-trip") && !tm.el.querySelector("[data-lp-reset]") && tm.el.querySelector(".lp-track").getAttribute("role") === "img" && tm.el.querySelectorAll('[data-lp-lorry="1"] .lp-blk').length === 7);
  tm.done();
  delete PLAN.arranged; delete PLAN.chained.days["2026-11-04"][0].arranged;
}

async function todayFitDom(){
  const tf = w.todayFit;
  ok("UI FIX 6 card 5: todayFit is a global helper", typeof tf === "function");
  ok("⭐ UI FIX 6 card 5: todayFit counts the rows that fit WHOLE, in order — 3 × 40 px in 120 → 3, in 119 → 2; half a pixel is forgiven (119.6 → 3)",
     tf([40, 40, 40], 120) === 3 && tf([40, 40, 40], 119) === 2 && tf([40, 40, 40], 119.6) === 3 && tf([40, 40, 40], 1000) === 3);
  ok("⭐ UI FIX 6 card 5: todayFit never skips a row to pull a shorter one up (busiest first stays busiest first), and a first row taller than the box gives 0",
     tf([40, 80, 10], 100) === 1 && tf([130, 10], 100) === 0);
  ok("UI FIX 6 card 5: todayFit with no rows, no list, or a row with no height stops there",
     tf([], 100) === 0 && tf(null, 100) === 0 && tf(undefined, 100) === 0 && tf([40, NaN, 40], 500) === 1 && tf([40, 40], 0) === 0);

  const TODAY = CLOCK.TODAY;
  const TONNES = [2400, 1800, 1200, 700, 650, 120.6];       // already busiest first; the last three sum to 1 470.6
  const lines = TONNES.map((t, i) => ({ route_id: "R" + (i + 1), discipline: "D" + i, section_id: "", unit: "t", material_type: "Small aggregate",
    context: { origin_name: "Quarry " + (i + 1), dest_name: "Compound " + (i + 1), vehicle_short: "Tipper", baked: true },
    week_derived: { tonnes: t * 5, trips: 10 },
    days: [{ day_date: TODAY, planned_qty: t, status: "planned", actual_qty: null, derived: { tonnes: t, trips: 2, vehicles: 1, km_day: 40 } }] }));
  const week = { today: TODAY, commit: { lines }, commit_week: { week_index: 3, from: "2026-10-12", to: "2026-10-18" }, account: null };
  const OPEN = { "R1|D0|": 1 };                             // the busiest row, opened at the desk earlier in this tab
  w.sessionStorage.setItem("modus_rows_today", JSON.stringify(OPEN));
  w.fetch = () => new Promise(() => {});
  // the stubs: the list box (.today-lines) is AVAIL px high, its rows sit under a 30 px header, 40 px each
  let AVAIL = 0; const HEAD = 30, ROWH = 40, TOP = 100;
  const hadOwn = Object.getOwnPropertyDescriptor(w.HTMLElement.prototype, "clientHeight");
  const realRect = w.Element.prototype.getBoundingClientRect;
  Object.defineProperty(w.HTMLElement.prototype, "clientHeight", { configurable: true,
    get(){ return this.classList && this.classList.contains("today-lines") ? AVAIL : 0; } });
  w.Element.prototype.getBoundingClientRect = function(){
    if (this.classList && this.classList.contains("today-lines")) return { top: TOP, bottom: TOP + AVAIL, height: AVAIL, left: 0, right: 500, width: 500, x: 0, y: TOP };
    if (this.classList && this.classList.contains("rd-row") && this.parentNode) {
      const i = [...this.parentNode.children].filter(x => x.classList.contains("rd-row")).indexOf(this);
      // 22 Oct 2026 (UI fix 6, card 5, review): a scrolled list box lifts its rows, as a browser does
      const lb = this.closest && this.closest(".today-lines");
      const top = TOP + HEAD + i * ROWH - ((lb && lb.scrollTop) || 0);
      return { top, bottom: top + ROWH, height: ROWH, left: 0, right: 500, width: 500, x: 0, y: top };
    }
    return realRect.call(this);
  };
  const ROs = [];
  w.ResizeObserver = function(cb){ this.cb = cb; this.els = []; this.observe = (el) => { this.els.push(el); if (!ROs.includes(this)) ROs.push(this); }; this.disconnect = () => { this.els = []; }; };
  const fire = () => act(() => { ROs.forEach(o => { if (o.els.length) o.cb([]); }); });
  const mount = (props) => { const el = w.document.createElement("div"); w.document.body.appendChild(el); const r = w.ReactDOM.createRoot(el);
    act(() => { r.render(w.React.createElement(w.DashboardToday, { meta: metaMin, week, ...props })); });
    return { el, done: () => { act(() => { r.unmount(); }); el.remove(); } }; };
  const norm = (t) => String(t || "").replace(/\s+/g, " ").trim();
  try {
    // 1. Rotate: the section is hidden (0 px) when the card mounts — nothing is measured, every row drawn, no count line
    const tv = mount({ wall: true, fill: true });
    const list = () => tv.el.querySelector(".today-lines");
    const rows = () => [...tv.el.querySelectorAll("tr.rd-row")];
    const cut = () => rows().filter(r => r.classList.contains("today-cut")).map(r => r.getAttribute("data-rd"));
    const more = () => tv.el.querySelector("[data-today-more]");
    ok("UI FIX 6 card 5: on the big screen in Rotate / One section the list is marked to fit, its box observed (the box and its table)",
       !!list() && list().getAttribute("data-today-fit") === "1" && ROs.some(o => o.els.includes(list()) && o.els.includes(list().querySelector("table"))));
    ok("UI FIX 6 card 5: while its section is hidden (0 px high) nothing is measured — all six rows drawn, no count line",
       rows().length === 6 && cut().length === 0 && !more());
    // 2. the section is shown: a 155 px box = the header + three whole rows + 5 px
    AVAIL = HEAD + 3 * ROWH + 5; fire();
    ok("⭐ UI FIX 6 card 5: the section shown (155 px): three whole rows, busiest first; the other three are not drawn (today-cut), none cut in half",
       cut().join() === "today-R4|D3|,today-R5|D4|,today-R6|D5|" && rows().slice(0, 3).every(r => !r.classList.contains("today-cut")), cut().join());
    ok("⭐ UI FIX 6 card 5: under the list, inside the card, '+ 3 more lines today · 1 471 t' (the hidden rows' tonnes, rounded and grouped like the card's figures), 12 px, flex:none (.today-more)",
       !!more() && norm(more().textContent) === "+ 3 more lines today · 1,471 t" && more().getAttribute("data-today-more") === "3"
       && more().className === "text-xs today-more" && list().nextElementSibling === more() && !!more().closest(".card") && !list().contains(more()),
       more() ? norm(more().textContent) : "no count line");
    ok("UI FIX 6 card 5: the rows shown plus the count add up to the card's tonnes figure (5 400 + 1 470.6 = 6 870.6, printed 6 871)",
       norm(tv.el.textContent).includes("6,871") /* NARROWED 10 Nov 2026 (wave 2, finding 20): a comma for thousands */ && TONNES.slice(0, 3).reduce((a, b) => a + b, 0) + 1470.6 === TONNES.reduce((a, b) => a + b, 0));
    ok("⭐ UI FIX 6 card 5: every row is drawn CLOSED on the big screen although the desk opened the busiest one in this tab — and the desk's choice is kept for the desk",
       [...tv.el.querySelectorAll("tr.rd-details")].every(d => d.hidden) && tv.el.querySelector('tr[data-rd="today-R1|D0|"] .rd-chev').getAttribute("aria-expanded") === "false"
       && w.sessionStorage.getItem("modus_rows_today") === JSON.stringify(OPEN));
    ok("UI FIX 6 card 5 (the user: keep the progress bars): the two bars and their headings are still there, above the list",
       tv.el.querySelectorAll(".h-2.rounded-sm.bg-slate-100").length === 2 && norm(tv.el.textContent).includes("This week to date") && norm(tv.el.textContent).includes("Last week")
       && (tv.el.querySelector(".h-2.rounded-sm.bg-slate-100").compareDocumentPosition(list()) & 4) === 4);
    // 2b. 22 Oct 2026 (UI fix 6, card 5, review): a scroll left over from "All sections" (40 px down) is reset before
    // measuring, so the count is the unscrolled one (without the reset the rows sit 40 px higher and four would "fit")
    { let st = 40; const lbx = list();
      Object.defineProperty(lbx, "scrollTop", { configurable: true, get(){ return st; }, set(v){ st = v; } });
      fire();
      ok("⭐ UI FIX 6 card 5 (review): a list box left scrolled (40 px) by All sections is put back to the top before measuring — the same three whole rows and '+ 3 more lines today · 1 471 t'",
         st === 0 && cut().join() === "today-R4|D3|,today-R5|D4|,today-R6|D5|" && !!more() && norm(more().textContent) === "+ 3 more lines today · 1,471 t",
         `scrollTop ${st}; cut ${cut().join()}`);
      delete lbx.scrollTop; }
    // 3. a bigger screen: everything fits — no cut, no count line
    AVAIL = 1000; fire();
    ok("⭐ UI FIX 6 card 5: when every row fits there is no count line and no row is left off",
       cut().length === 0 && !more() && rows().length === 6);
    // 4. room for five: one more line, singular
    AVAIL = HEAD + 5 * ROWH + 2; fire();
    ok("UI FIX 6 card 5: room for five whole rows: '+ 1 more line today · 121 t' (one line, singular; 120.6 t rounded)",
       cut().join() === "today-R6|D5|" && !!more() && norm(more().textContent) === "+ 1 more line today · 121 t", more() ? norm(more().textContent) : cut().join());
    // 5. Rotate moves to another section (0 px): the last count is kept, not reset to 'everything hidden'
    AVAIL = 0; fire();
    ok("UI FIX 6 card 5: while another section is on the screen (0 px) the last count is kept",
       cut().join() === "today-R6|D5|" && !!more() && norm(more().textContent) === "+ 1 more line today · 121 t");
    tv.done();
    // 6. REVERSED 22 Oct 2026 (UI fix 6, card 4; the user: "yes, build card 4 ... keeping the progress bars"): All sections
    //    (wall, not fill) now fits whole rows like Rotate / One section, in its 260 px box; the working Dashboard is unchanged.
    AVAIL = HEAD + 3 * ROWH + 5;
    {
      const m = mount({ wall: true, fill: false });
      fire();
      const lb = m.el.querySelector(".today-lines");
      const mm = m.el.querySelector("[data-today-more]");
      ok("⭐ UI FIX 6 card 4: All sections fits too — the 260 px box is marked to fit, three whole rows shown, three not drawn, '+ 3 more lines today · 1 471 t' under it",
         !!lb && lb.getAttribute("data-today-fit") === "1" && lb.style.maxHeight === "260px"
         && m.el.querySelectorAll("tr.today-cut").length === 3 && !!mm && norm(mm.textContent) === "+ 3 more lines today · 1,471 t",
         mm ? norm(mm.textContent) : "no count line");
      ok("UI FIX 6 card 4: in All sections every row is drawn closed (the desk opened the busiest), and both progress bars stay above the list",
         [...m.el.querySelectorAll("tr.rd-details")].every(d => d.hidden)
         && m.el.querySelector('tr[data-rd="today-R1|D0|"] .rd-chev').getAttribute("aria-expanded") === "false"
         && m.el.querySelectorAll(".h-2.rounded-sm.bg-slate-100").length === 2 && norm(m.el.textContent).includes("This week to date"));
      m.done();
    }
    {
      const m = mount({ wall: false, fill: false });
      fire();
      const lb = m.el.querySelector(".today-lines");
      ok("UI FIX 6 card 4: the working Dashboard is unchanged — no fit marker, no row left off, no count line, its 190px box, and the row opened at the desk is open",
         !!lb && !lb.hasAttribute("data-today-fit") && lb.style.maxHeight === "190px" && m.el.querySelectorAll("tr.rd-row").length === 6
         && !m.el.querySelector(".today-cut") && !m.el.querySelector("[data-today-more]")
         && m.el.querySelector('tr[data-rd="today-R1|D0|"] .rd-chev').getAttribute("aria-expanded") === "true"
         && !m.el.querySelector('tr[data-rd-details="today-R1|D0|"]').hidden);
      m.done();
    }
  } finally {
    w.Element.prototype.getBoundingClientRect = realRect;
    if (hadOwn) Object.defineProperty(w.HTMLElement.prototype, "clientHeight", hadOwn); else delete w.HTMLElement.prototype.clientHeight;
    delete w.ResizeObserver;
    w.sessionStorage.removeItem("modus_rows_today");
  }
}

// ---- 31 Oct 2026 (task 4a, PR 3a): Plan → CLP documents, mounted — a team sees its own, a planner all and approves ----
async function clpDocsDom(){
  const FIELDS = [["address", "Site address"], ["postcode", "Postcode"], ["landowner", "Landowner"], ["site_use", "What the site is for"],
    ["summary", "Summary"], ["manager_name", "Site manager"], ["manager_phone", "Site manager's phone"], ["manager_email", "Site manager's email"],
    ["provider_name", "Logistics provider"], ["provider_phone", "Logistics provider's phone"], ["provider_email", "Logistics provider's email"]]
    .map(([key, label]) => ({ key, label }));
  const row = (id, team, team_name, status, extra) => ({ id, name: "Tilton Viaduct site", auto: id.startsWith("auto-"), saved: false,
    location_ids: ["L019"], places: [{ id: "L019", name: "Tilton Viaduct site", type: "site" }], types: ["site"], team, team_name,
    impact: "higher", cover: {}, cover_typed: 0, cover_total: 11, status, status_word: { draft: "Draft", sent: "Sent", changes: "Changes asked", approved: "Approved" }[status],
    sent_by: null, sent_at: null, sent_note: null, changes_by: null, changes_at: null, changes_note: null, updated_at: null,
    busiest_month: 7, busiest_label: "Apr 2027", issues: 0, last_issue: null, next_issue: 1,
    tasks: { open: 0, overdue: 0, next_due: null, notes: 0, done: 0, mine_open: 0 }, ...(extra || {}) });
  const ALL = [row("auto-L019-IPT1", "IPT1", "North Team", "sent", { saved: true, sent_by: "Nora North", sent_at: "2026-10-31T09:00:00Z", sent_note: "Ready",
                   issues: 1, last_issue: { no: 1, date: "2026-10-20", by: "Pat Planner" }, next_issue: 2, cover: { postcode: "LE7 9XX", landowner: "Fictional Estates" }, cover_typed: 2,
                   tasks: { open: 2, overdue: 1, next_due: "2026-11-07", notes: 2, done: 1, mine_open: 1 } }),
               row("auto-L019-all", null, null, "draft", { tasks: { open: 0, overdue: 0, next_due: null, notes: 1, done: 0, mine_open: 0 } }),
               row("auto-L019-IPT2", "IPT2", "Central Team", "approved", { issues: 1, last_issue: { no: 1, date: "2026-10-25", by: "Pat Planner" }, next_issue: 2,
                   tasks: { open: 1, overdue: 0, next_due: "2026-11-07", notes: 0, done: 0, mine_open: 0 } })];
  // 31 Oct 2026 (PR 3b): one CLP's notes and tasks, as GET …/notes answers
  const LINES = ["2.4.1: Melton BC: the code of construction practice", "1.1: Any other aim of this plan", "2.3.1: Traffic Regulation Orders needed",
    "3.2.5: Services and systems installation", "7: a CLP cap for Tilton Viaduct site", "7: how this plan is put in place"]
    .map(l => ({ line: l, section: l.split(": ")[0], words: l.split(": ").slice(1).join(": ") }));
  const THREAD = { id: "auto-L019-IPT1", today: "2026-10-31", can_moderate: true, lines: { at: "2026-10-31T14:02:00Z", items: LINES },
    for_options: [{ key: "team", word: "North Team" }, { key: "approvers", word: "Planners and admins" }, { key: "user:u1", word: "Nora North" }],
    tasks: [{ id: "n-1", words: "Ask Melton BC which code applies", for: "team", for_word: "North Team", due: "2026-10-28", overdue: true, done: false,
              from_line: LINES[0].line, from_section: "2.4.1", line_gone_at: null, written_by: "Nora North", mine: true, can_change: true },
            { id: "n-2", words: "Type the manager's phone", for: "approvers", for_word: "Planners and admins", due: "2026-11-07", overdue: false, done: false,
              from_line: "1: Site manager's phone", from_section: "1", line_gone_at: "2026-11-02T10:00:00Z", written_by: "Ned North", mine: true, can_change: false },
            { id: "n-3", words: "Agree the Saturday hours", for: "team", for_word: "North Team", due: null, overdue: false, done: true,
              done_by: "North Team", done_at: "2026-10-30T12:00:00Z", can_change: true }],
    notes: [{ kind: "note", id: "n-4", words: "The council wants the Saturday hours in 4.1.", by: "Pat Planner", at: "2026-10-29T16:10:00Z", can_delete: true },
            { kind: "step", id: "n-5", step: "sent", step_word: "Sent for approval", by: "North Team", at: "2026-10-31T09:02:00Z", words: "Gate hours added" },
            { kind: "note", id: "n-6", words: "Saturday hours now in the site rules.", by: "North Team", at: "2026-10-31T09:05:00Z", can_delete: false }] };
  // 31 Oct 2026 (PR 3d): with thOn the thread has the Highways client's own tab
  let thOn = false;
  const CLIENT_TAB = { id: "G1", name: "Highways client (fictional)", stopped: false, can_write: true, open: 2, overdue: 0, today: "2026-10-31",
    for_options: [{ key: "approvers", word: "Planners and admins" }, { key: "group", word: "Highways client (fictional) — all its reviewers" },
                  { key: "reviewer:r1", word: "Sam Example" }, { key: "user:u9", word: "Pat Planner" }],
    tasks: [{ id: "c-1", words: "Show the Saturday hours in section 5", for: "approvers", for_word: "Planners and admins", for_side: "contractor", due: "2026-11-07",
              overdue: false, done: false, written_by: "Sam Example", by_client: true, from_note_by: null, mine: true, can_tick: true, can_change: false },
            { id: "c-2", words: "Confirm who signs off the traffic plan", for: "group", for_word: "Highways client (fictional)", for_side: "client", due: null,
              overdue: false, done: false, written_by: "Pat Planner", by_client: false, from_note_by: "Sam Example", mine: false, can_tick: false, can_change: true }],
    notes: [{ kind: "step", id: "c-3", step: "review-sent", step_word: "Issue 1 sent to Highways client (fictional)", by: "Pat Planner", at: "2026-10-31T18:50:00Z" },
            { kind: "note", id: "c-4", words: "Please show the Saturday hours for Gate B.", by: "Sam Example", org: "Highways client (fictional)", reviewer: true,
              at: "2026-10-31T18:51:00Z", can_delete: false, can_task: true }] };
  const THREAD_CL = { ...THREAD, clients: [CLIENT_TAB], notes: [...THREAD.notes,
    { kind: "step", id: "n-7", step: "review-sent", step_word: "Issue 1 sent to Highways client (fictional)", by: "Pat Planner", at: "2026-10-31T18:50:00Z", words: "", group_id: "G1" }] };
  const th = () => thOn ? THREAD_CL : THREAD;
  const base = { cover_fields: FIELDS, places: [{ id: "L019", name: "Tilton Viaduct site", type: "site" }, { id: "L006", name: "Langton Compound", type: "compound" }],
    teams: [{ id: "IPT1", name: "North Team" }, { id: "IPT2", name: "Central Team" }],
    statuses: ["draft", "sent", "changes", "approved"].map(k => ({ key: k, word: { draft: "Draft", sent: "Sent", changes: "Changes asked", approved: "Approved" }[k] })) };
  // 31 Oct 2026 (PR 3c): with rvOn the list carries the client groups' lines (Returned in red)
  let rvOn = false;
  let CHANGED = {};      // 11 Nov 2026 (card 3): GET /api/clp/plan-changed's answer
  const RV_LINES = { "auto-L019-IPT1": [{ group_id: "G1", group_name: "Highways client (fictional)", issue_no: 1, state: "waiting", sent_at: "2026-10-21T10:00:00Z" },
                                        { group_id: "G2", group_name: "Rail client (fictional)", issue_no: 1, state: "returned", at: "2026-10-29T10:00:00Z" }],
                     "auto-L019-IPT2": [{ group_id: "G1", group_name: "Highways client (fictional)", issue_no: 1, state: "accepted", at: "2026-10-27T10:00:00Z" }] };
  const withRv = (c) => rvOn ? { ...c, reviews: RV_LINES[c.id] || [] } : c;
  const listFor = (acc) => acc.ipt ? { ...base, clps: ALL.filter(c => c.team === acc.ipt).map(withRv), can_approve: false, team: acc.ipt, team_name: "North Team", review_groups: false }
                                   : { ...base, clps: ALL.map(withRv), can_approve: true, team: null, team_name: null, review_groups: rvOn };
  const RV_GROUPS = [{ id: "G1", name: "Highways client (fictional)", reviewers: 2, had_issue: 1, has_this: false },
                     { id: "G2", name: "Rail client (fictional)", reviewers: 1, had_issue: null, has_this: false }];
  const calls = []; let acc = plannerAcc;
  w.fetch = (url, opt) => {
    const method = (opt && opt.method) || "GET"; calls.push({ url, method, body: opt && opt.body ? JSON.parse(opt.body) : null });
    if (url === "/api/clp/documents" && method === "GET") return reply(200, listFor(acc));
    if (/\/approve-preview$/.test(url)) return reply(200, { id: "auto-L019-IPT1", next_issue: 2, last_issue: { no: 1, date: "2026-10-20" }, sent: true,
      sent_by: "Nora North", sent_at: "2026-10-31T09:00:00Z", sent_note: "Ready", changes: ["Lorry trips 1,695 → 1,820", "Postcode typed"],
      tasks: { open: 2, overdue: 1, first_overdue: "Ask Melton BC which code applies" }, ...(rvOn ? { review_groups: RV_GROUPS } : {}) });
    if (/\/review-send$/.test(url) && method === "GET") return reply(200, { issue_no: 1, groups: [{ ...RV_GROUPS[0], has_this: true }, RV_GROUPS[1]] });
    if (/\/review-send$/.test(url) && method === "POST") return reply(200, { sent: [{ group_id: "G2", group_name: "Rail client (fictional)", email: { sent: 1 } }], skipped: [] });
    if (/\/notes$/.test(url) && method === "GET") return reply(200, th());
    if (/\/notes$/.test(url) && method === "POST") return reply(200, { id: "n-9", thread: th() });
    if (/\/tasks$/.test(url) && method === "POST") return reply(200, { id: "n-8", email: "sent", thread: th() });
    if (/\/(tasks|notes)\/[^/]+$/.test(url) && (method === "PATCH" || method === "DELETE")) return reply(200, { thread: th() });
    if (/\/changes$/.test(url) && method === "POST") return reply(200, { ok: true });
    if (/\/approve$/.test(url) && method === "POST") return reply(200, { ok: true, issue_no: 2,
      ...(rvOn ? { review_send: { sent: [{ group_id: "G1", group_name: "Highways client (fictional)", email: { sent: 2 } }], skipped: [] } } : {}) });
    if (/\/send$/.test(url) && method === "POST") return reply(200, { ok: true });
    if (/^\/api\/clp\/documents\/[^/]+$/.test(url) && method === "PATCH") return reply(200, { ok: true });
    if (url === "/api/clp/plan-changed" && method === "GET") return reply(200, { changed: CHANGED });   // 11 Nov 2026 (card 3)
    return reply(404, { detail: "no" });
  };
  const mount = async (role) => { acc = role; calls.length = 0; const el = w.document.createElement("div"); w.document.body.appendChild(el); const r = w.ReactDOM.createRoot(el);
    await act(async () => { r.render(w.React.createElement(w.ClpPage, { access: role })); }); await settle(20);
    return { el, done: async () => { await act(async () => { r.unmount(); }); el.remove(); } }; };
  const TEAM_N = { role: "ipt", label: "North Team", ipt: "IPT1", can_approve: false, ipt_locked: true, ipt_required: false, demo: false, ipts: ["IPT1", "IPT2"] };
  const rows = (el) => [...el.querySelectorAll("[data-clp-row]")];
  const press = async (b) => { await act(async () => { b.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); await settle(10); };
  const byText = (el, re) => [...el.querySelectorAll("button")].find(b => re.test(b.textContent.trim()));

  // -- a planner: every CLP, the filters, + New CLP; the sent one first with "Approve as Issue 2…"
  const p = await mount(plannerAcc);
  ok("⭐ CLP DOCS DOM: a planner — ONE read of /api/clp/documents, the header, + New CLP, the Team and Status filters, every team's row (3)",
     calls.filter(c => c.url === "/api/clp/documents").length === 1 && p.el.querySelector("h2").textContent === "CLP documents"
     && !!p.el.querySelector("[data-clp-add]") && !!p.el.querySelector("[data-clp-filters]") && rows(p.el).length === 3);
  // NARROWED 9 Nov 2026 (UI critique finding 11, card 11): the CLPs are grouped by place — the site's CLP for all teams first,
  // its team CLPs folded under it (open by itself while one waits on an approver); each row's main button is its NEXT STEP
  // (Download draft moved into ⋯); the Covers and Cover columns are gone (the row's own line says whose lorries, the
  // button the cover count). Was: the sent row first with Approve, the others Download draft, a Covers and a Cover column.
  const prim = (id) => p.el.querySelector(`[data-clp-row="${id}"] [data-clp-primary]`);
  const fold = p.el.querySelector("[data-clp-fold]");
  ok("⭐ CLP DOCS DOM: the sent row's next step is 'Approve as Issue 2…'; the others' is Download draft; the Covers column names the team or All teams, never an id; the Cover column counts typed details",
     rows(p.el).map(r => r.getAttribute("data-clp-row")).join("|") === "auto-L019-all|auto-L019-IPT1|auto-L019-IPT2"
     && p.el.querySelectorAll("[data-clp-group]").length === 1 && !!fold && fold.getAttribute("aria-expanded") === "true"
     && fold.textContent.trim() === "▾ 2 team CLPs · 1 sent for approval" && !rows(p.el).some(r => r.hidden)
     && prim("auto-L019-all").textContent === "Fill in the cover (0 of 11)" && prim("auto-L019-IPT1").textContent === "Approve as Issue 2…"
     && !prim("auto-L019-IPT2") && /all teams/.test(rows(p.el)[0].textContent)
     && rows(p.el).slice(1).map(r => r.querySelector("td button.row-open").textContent).join("|") === "North Team|Central Team"
     && ![...p.el.querySelectorAll("[data-clp-table] thead th")].some(h => /^Covers?$/.test(h.textContent.trim()))
     && rows(p.el).every(r => { const m = r.querySelector("details.row-menu"); return m && m.querySelector("button") && m.querySelector("button").textContent === "Download draft"; })
     && !/IPT\d/.test(p.el.textContent),
     rows(p.el).map(r => r.textContent.slice(0, 80)).join(" | "));
  await press(fold);
  ok("CLP DOCS DOM (9 Nov 2026): the fold closes the site's team CLPs and says so",
     fold.getAttribute("aria-expanded") === "false" && rows(p.el).filter(r => r.hidden).map(r => r.getAttribute("data-clp-row")).join("|") === "auto-L019-IPT1|auto-L019-IPT2");
  await press(fold);
  const teamSel = p.el.querySelector("[data-clp-filters] select");
  await act(async () => { const set = Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set; set.call(teamSel, "IPT2"); teamSel.dispatchEvent(new w.Event("change", { bubbles: true })); });
  ok("CLP DOCS DOM: the Team filter narrows the list to that team's CLP", rows(p.el).length === 1 && rows(p.el)[0].getAttribute("data-clp-row") === "auto-L019-IPT2");
  await act(async () => { const set = Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set; set.call(teamSel, ""); teamSel.dispatchEvent(new w.Event("change", { bubbles: true })); });
  // NARROWED 9 Nov 2026 (card 11): the sent CLP is the North Team's row under the site, no longer the first row
  await press(prim("auto-L019-IPT1"));
  const card = () => p.el.querySelector("[data-clp-approve]");
  ok("⭐ CLP DOCS DOM: Approve opens the card: who sent it and their note, what changed since Issue 1 (the server's words), Approve and issue",
     !!card() && calls.some(c => c.url === "/api/clp/documents/auto-L019-IPT1/approve-preview" && c.method === "GET")
     && card().textContent.includes("From Nora North") && card().textContent.includes("“Ready”")
     && [...card().querySelectorAll("[data-clp-changes] li")].map(l => l.textContent).join("|") === "Lorry trips 1,695 → 1,820|Postcode typed"
     && !!card().querySelector("[data-clp-approve-go]") && !card().querySelector("[data-clp-approve-go]").disabled);
  const ta = card().querySelector("#clp-anote");
  await act(async () => { const set = Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, "value").set; set.call(ta, "Agreed at the meeting"); ta.dispatchEvent(new w.Event("input", { bubbles: true })); });
  await press(card().querySelector("[data-clp-approve-go]"));
  ok("⭐ CLP DOCS DOM: Approve and issue POSTs the note to /approve, says 'Approved as Issue 2.' and reads the list again",
     calls.some(c => c.url === "/api/clp/documents/auto-L019-IPT1/approve" && c.method === "POST" && c.body && c.body.note === "Agreed at the meeting")
     && p.el.textContent.includes("Approved as Issue 2.") && calls.filter(c => c.url === "/api/clp/documents").length === 2 && !card());
  await p.done();

  // -- 31 Oct 2026 (PR 3b): notes and tasks — the column, the filter, the panel, the approve and changes cards
  const n = await mount(plannerAcc);
  const cellOf = (id) => n.el.querySelector(`[data-clp-row="${id}"] [data-clp-tasks-cell]`).textContent;
  ok("⭐ CLP NOTES DOM: the Tasks column — '2 open' and '1 overdue' in red; '1 open' due 7 Nov; a CLP with only a note says '1 note'",
     cellOf("auto-L019-IPT1") === "2 open1 overdue" && cellOf("auto-L019-IPT2") === "1 opendue 7 Nov" && cellOf("auto-L019-all") === "1 note",
     [cellOf("auto-L019-IPT1"), cellOf("auto-L019-IPT2"), cellOf("auto-L019-all")].join(" | "));
  const tf = n.el.querySelector("[data-clp-tasks-filter]");
  const pickSel = async (sel, v) => { await act(async () => { const set = Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set; set.call(sel, v); sel.dispatchEvent(new w.Event("change", { bubbles: true })); }); };
  await pickSel(tf, "overdue");
  const ovd = rows(n.el).map(r => r.getAttribute("data-clp-row")).join("|");
  await pickSel(tf, "open");
  const opn = rows(n.el).map(r => r.getAttribute("data-clp-row")).join("|");
  await pickSel(tf, "mine");
  const mine = rows(n.el).map(r => r.getAttribute("data-clp-row")).join("|");
  await pickSel(tf, "");
  ok("⭐ CLP NOTES DOM: the Tasks filter — Overdue and Given to me the North Team's CLP only, Open both team CLPs, Any all three",
     ovd === "auto-L019-IPT1" && mine === "auto-L019-IPT1" && opn === "auto-L019-IPT1|auto-L019-IPT2" && rows(n.el).length === 3, [ovd, opn, mine].join(" / "));
  const nb = byText(n.el, /^Notes and tasks \(2 open\)$/);
  ok("CLP NOTES DOM: each row's ⋯ has 'Notes and tasks', with the open count", !!nb && !!byText(n.el, /^Notes and tasks$/));
  await press(nb);
  const pn = () => n.el.querySelector("[data-clp-notes]");
  ok("⭐ CLP NOTES DOM: it opens the panel above the table and reads …/notes once", !!pn()
     && calls.filter(c => c.url === "/api/clp/documents/auto-L019-IPT1/notes" && c.method === "GET").length === 1
     && pn().querySelector("h2").textContent === "Notes and tasks · Tilton Viaduct site · North Team");
  ok("CLP NOTES DOM (PR 3d): a CLP never sent to a client has no tabs, no who-reads line and no Show to tick",
     !pn().querySelector("[data-clp-tabs]") && !pn().querySelector("[data-clp-who]") && !pn().querySelector("[data-clp-show-to]"));
  const trs = () => [...pn().querySelectorAll("[data-clp-tasks] tbody tr")];
  ok("⭐ CLP NOTES DOM: the open tasks — words, the To complete chip, For, the due date and 'overdue'; a gone line says so; the done one folded",
     trs().length === 2 && trs()[0].textContent.includes("To complete · 2.4.1") && trs()[0].textContent.includes("North Team")
     && trs()[0].textContent.includes("28 Oct") && trs()[0].textContent.includes("overdue")
     && trs()[1].textContent.includes("✓ no longer in the draft of 2 Nov") && pn().querySelector("[data-clp-done] summary").textContent === "1 done"
     && pn().textContent.includes("2 open · 1 done"), trs().map(r => r.textContent).join(" | "));
  ok("🔴 CLP NOTES DOM: a task's ⋯ only where the reply allows a change (n-2 has none); Delete only on the note that can be deleted",
     !!trs()[0].querySelector("details.row-menu") && !trs()[1].querySelector("details.row-menu")
     && !!pn().querySelector('[data-clp-note-row="n-4"] button') && !pn().querySelector('[data-clp-note-row="n-6"] button'));
  const st = pn().querySelector('[data-clp-step="sent"]');
  ok("⭐ CLP NOTES DOM: the thread — notes with who and when, the chain's step as a grey ↗ line with its note",
     pn().querySelectorAll("[data-clp-thread] > li").length === 3 && !!st && st.textContent.startsWith("↗ Sent for approval by North Team · 31 Oct, ")
     && st.textContent.endsWith("· “Gate hours added”") && pn().querySelector('[data-clp-note-row="n-4"]').textContent.includes("Pat Planner · 29 Oct, "), st ? st.textContent : "no step");
  await press(trs()[0].querySelector('input[type="checkbox"]'));
  ok("⭐ CLP NOTES DOM: ticking a task PATCHes done: true and nothing else",
     calls.some(c => c.url === "/api/clp/documents/auto-L019-IPT1/tasks/n-1" && c.method === "PATCH" && c.body && Object.keys(c.body).join(",") === "done" && c.body.done === true));
  const nn = pn().querySelector("#clp-nn");
  await act(async () => { const set = Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, "value").set; set.call(nn, "Gate B shut Friday"); nn.dispatchEvent(new w.Event("input", { bubbles: true })); });
  await press(pn().querySelector("[data-clp-note-add]"));
  ok("⭐ CLP NOTES DOM: Add note POSTs the words, says 'Note added.', empties the box and reads the list again (the counts)",
     calls.some(c => c.url === "/api/clp/documents/auto-L019-IPT1/notes" && c.method === "POST" && c.body && c.body.note === "Gate B shut Friday")
     && pn().textContent.includes("Note added.") && pn().querySelector("#clp-nn").value === "" && calls.filter(c => c.url === "/api/clp/documents").length >= 3);
  await press(pn().querySelector("[data-clp-add-task]"));
  const fm = () => pn().querySelector("[data-clp-task-form]");
  ok("CLP NOTES DOM: + Add a task — the For list is the reply's (the team, planners and admins, a person), four To complete lines then '… 2 more lines'",
     !!fm() && [...fm().querySelectorAll("#clp-tf option")].map(o => o.textContent).join("|") === "North Team|Planners and admins|Nora North"
     && fm().querySelectorAll('input[name="clp-line"]').length === 4 && !!byText(fm(), /^… 2 more lines from the draft of 31 Oct, /));
  await press(fm().querySelectorAll('input[name="clp-line"]')[0]);
  ok("⭐ CLP NOTES DOM: choosing a line fills the Task box with its words (which can still be changed)", fm().querySelector("#clp-tw").value === "Melton BC: the code of construction practice");
  await pickSel(fm().querySelector("#clp-tf"), "user:u1");
  const dd = fm().querySelector("#clp-td");
  await act(async () => { const set = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set; set.call(dd, "2026-11-06"); dd.dispatchEvent(new w.Event("input", { bubbles: true })); });
  await press(fm().querySelector("[data-clp-task-save]"));
  ok("⭐ CLP NOTES DOM: Add task POSTs the words, For, due and the line; the one email is reported in words",
     calls.some(c => c.url === "/api/clp/documents/auto-L019-IPT1/tasks" && c.method === "POST" && c.body && c.body.for === "user:u1" && c.body.due === "2026-11-06"
                     && c.body.from_line === LINES[0].line && c.body.words === "Melton BC: the code of construction practice")
     && pn().textContent.includes("Task added. They have an email about it.") && !fm());
  await press(byText(pn(), /^Close$/));
  ok("CLP NOTES DOM: Close shuts the panel", !pn());
  // NARROWED 9 Nov 2026 (card 11): the sent CLP's row by its id (grouped, it is no longer the first)
  await press(n.el.querySelector('[data-clp-row="auto-L019-IPT1"] [data-clp-primary]'));
  const ap = () => n.el.querySelector("[data-clp-approve]");
  const apt = () => n.el.querySelector("[data-clp-approve-tasks]");
  ok("⭐ CLP NOTES DOM: the approve card names the open tasks and the first overdue one, and Approve stays pressable (never blocking)",
     !!apt() && apt().textContent.startsWith("2 tasks still open, 1 overdue: “Ask Melton BC which code applies”.")
     && !ap().querySelector("[data-clp-approve-go]").disabled, apt() ? apt().textContent : "no line");
  await press(byText(apt(), /^See the tasks$/));
  ok("CLP NOTES DOM: 'See the tasks' opens the notes and tasks", !!pn() && !ap());
  await press(byText(n.el, /^Ask for changes…$/));
  const cc = () => n.el.querySelector('[data-clp-note="changes"]');
  const ctask = () => cc().querySelector("[data-clp-changes-task]");
  ok("CLP NOTES DOM: Ask for changes offers 'Also add it as a task for North Team'", !!cc() && ctask().textContent.includes("Also add it as a task for North Team"));
  const cn2 = cc().querySelector("#clp-note");
  await act(async () => { const set = Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, "value").set; set.call(cn2, "Put the Saturday hours in 4.1"); cn2.dispatchEvent(new w.Event("input", { bubbles: true })); });
  await press(ctask().querySelector('input[type="checkbox"]'));
  const cdue = ctask().querySelector('input[type="date"]');
  await act(async () => { const set = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set; set.call(cdue, "2026-11-07"); cdue.dispatchEvent(new w.Event("input", { bubbles: true })); });
  await press(byText(cc(), /^Send back to the team$/));
  ok("⭐ CLP NOTES DOM: Send back with the tick POSTs the note and the task's due date",
     calls.some(c => c.url === "/api/clp/documents/auto-L019-IPT1/changes" && c.method === "POST" && c.body && c.body.note === "Put the Saturday hours in 4.1"
                     && c.body.task && c.body.task.due === "2026-11-07"));
  ok("🔴 CLP NOTES DOM: no team id anywhere on the page", !/IPT\d/.test(n.el.textContent));
  await n.done();

  // -- 31 Oct 2026 (PR 3d): the client's own tab (planners and admins)
  thOn = true;
  const q = await mount(plannerAcc);
  await press(byText(q.el, /^Notes and tasks \(2 open\)$/));
  const qp = () => q.el.querySelector("[data-clp-notes]");
  const tabsOf = () => [...qp().querySelectorAll("[data-clp-tabs] [role=tab]")];
  ok("⭐ CLIENT TAB DOM: two tabs, Contractor (2 open) and the client (2 open); the Contractor one chosen; its line says the client never sees it",
     tabsOf().map(b => b.textContent).join("|") === "Contractor · 2 open|Highways client (fictional) · 2 open"
     && tabsOf()[0].getAttribute("aria-selected") === "true" && /The client never sees this tab\./.test(qp().querySelector("[data-clp-who]").textContent)
     && qp().querySelector("#clp-nn").placeholder === "Write a note for North Team, planners and admins", tabsOf().map(b => b.textContent).join("|"));
  ok("CLIENT TAB DOM: the Contractor tab's grey send line opens the client's tab", !!qp().querySelector('[data-clp-open-tab="G1"]')
     && !qp().textContent.includes("Please show the Saturday hours for Gate B."));
  await press(qp().querySelector('[data-clp-open-tab="G1"]'));
  ok("⭐ CLIENT TAB DOM: the client's tab — its own tasks and notes, the line naming who reads it (not the team)",
     tabsOf()[1].getAttribute("aria-selected") === "true" && /Highways client \(fictional\)'s reviewers, planners and admins\. North Team does not see this tab\./.test(qp().querySelector("[data-clp-who]").textContent)
     && qp().textContent.includes("Please show the Saturday hours for Gate B.") && !qp().textContent.includes("Ask Melton BC which code applies")
     && !!qp().querySelector('[data-clp-thread="G1"] [data-clp-org]'));
  const qtr = () => [...qp().querySelectorAll("[data-clp-tasks] tbody tr")];
  ok("🔴 CLIENT TAB DOM: each side ticks its own — the client's task for us has a Done box; ours for the client a greyed one; no ⋯ on the client's words",
     !qtr()[0].querySelector('input[type="checkbox"]').disabled && qtr()[1].querySelector('input[type="checkbox"]').disabled
     && !qtr()[0].querySelector("details.row-menu") && !!qtr()[1].querySelector("details.row-menu")
     && qtr()[1].textContent.includes("From Sam Example's note") && qtr()[0].textContent.includes("Sam Example"));
  await press(qp().querySelector("[data-clp-add-task]"));
  ok("CLIENT TAB DOM: + Add a task — the For list is the tab's own; no To complete lines here",
     [...qp().querySelectorAll("#clp-tf option")].map(o => o.textContent).join("|") === "Planners and admins|Highways client (fictional) — all its reviewers|Sam Example|Pat Planner"
     && !qp().querySelector("[data-clp-lines]"));
  const qtw = qp().querySelector("#clp-tw");
  await act(async () => { const set = Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, "value").set; set.call(qtw, "Send the agreed hours"); qtw.dispatchEvent(new w.Event("input", { bubbles: true })); });
  await pickSel(qp().querySelector("#clp-tf"), "reviewer:r1");
  await press(qp().querySelector("[data-clp-task-save]"));
  ok("⭐ CLIENT TAB DOM: Add task POSTs the words, For and the tab's group",
     calls.some(c => c.url === "/api/clp/documents/auto-L019-IPT1/tasks" && c.method === "POST" && c.body && c.body.group === "G1" && c.body.for === "reviewer:r1"
                     && c.body.words === "Send the agreed hours"));
  const qnn = qp().querySelector("#clp-nn");
  ok("CLIENT TAB DOM: the note box names the client", qnn.placeholder === "Write a note for Highways client (fictional), planners and admins");
  await act(async () => { const set = Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, "value").set; set.call(qnn, "We will add them"); qnn.dispatchEvent(new w.Event("input", { bubbles: true })); });
  await press(qp().querySelector("[data-clp-note-add]"));
  ok("⭐ CLIENT TAB DOM: Add note POSTs the words with the tab's group (and no Show to)",
     calls.some(c => c.url === "/api/clp/documents/auto-L019-IPT1/notes" && c.method === "POST" && c.body && c.body.note === "We will add them" && c.body.group === "G1"
                     && !("show_to" in c.body)));
  await press(qp().querySelector("[data-clp-make-task]"));
  ok("CLIENT TAB DOM: Make a task POSTs the client's words for the planners and admins, from that note",
     calls.some(c => c.url === "/api/clp/documents/auto-L019-IPT1/tasks" && c.method === "POST" && c.body && c.body.from_note === "c-4" && c.body.for === "approvers"));
  await press(tabsOf()[0]);
  const ctab = calls.filter(c => c.url === "/api/clp/documents/auto-L019-IPT1/notes" && c.method === "POST").length;
  const qnn2 = qp().querySelector("#clp-nn");
  await act(async () => { const set = Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, "value").set; set.call(qnn2, "Team only"); qnn2.dispatchEvent(new w.Event("input", { bubbles: true })); });
  await press(qp().querySelector("[data-clp-note-add]"));
  ok("🔴 CLIENT TAB DOM: back on the Contractor tab a note carries no group",
     calls.filter(c => c.url === "/api/clp/documents/auto-L019-IPT1/notes" && c.method === "POST").length === ctab + 1
     && calls.some(c => c.url === "/api/clp/documents/auto-L019-IPT1/notes" && c.method === "POST" && c.body && c.body.note === "Team only" && !("group" in c.body)));
  ok("🔴 CLIENT TAB DOM: no team id anywhere", !/IPT\d/.test(q.el.textContent));
  await q.done();
  thOn = false;

  // -- a team: its own CLP only, no filters, no + New CLP, no Covers column; the menu edits the cover and sends
  const t = await mount(TEAM_N);
  ok("⭐ CLP DOCS DOM: a team — its own team's CLP only, the team named in the header, no + New CLP, no filters, no Covers or Cover column",
     rows(t.el).length === 1 && rows(t.el)[0].getAttribute("data-clp-row") === "auto-L019-IPT1" && !t.el.querySelector("[data-clp-add]")
     && !t.el.querySelector("[data-clp-filters]") && t.el.querySelector("header, [data-page='clp']").textContent.includes("North Team")
     // NARROWED 31 Oct 2026 (PR 3b): five heads — + Tasks (the mockup's card 4)
     && t.el.querySelectorAll("[data-clp-table] thead th").length === 5 && !/IPT\d/.test(t.el.textContent));
  ok("🔴 CLP REVIEWERS DOM: with no client group the list has no review line, no Reviewers filter and no 'Send … to reviewers' (a team, and the planner before)",
     !t.el.querySelector("[data-clp-review-line]") && !t.el.querySelector("[data-clp-reviewers-filter]") && !byText(t.el, /to reviewers…$/));
  // NARROWED 9 Nov 2026 (card 11): a SENT CLP waits on the approver, so the team's row has no main button; Download draft
  // is the first line of its ⋯ (it was the row's main button)
  ok("CLP DOCS DOM: a team's next step is Download draft (never Approve), its menu holds Edit cover details and Send for approval (sent), no Delete",
     !rows(t.el)[0].querySelector("[data-clp-primary]") && rows(t.el)[0].querySelector("details.row-menu button").textContent === "Download draft"
     && !!byText(t.el, /^Edit cover details$/) && !!byText(t.el, /^Send for approval \(sent\)$/) && !byText(t.el, /^(Delete…|Clear typed details…|Approve as Issue)/));
  await press(rows(t.el)[0].querySelector("button.row-open"));
  const ed = () => t.el.querySelector("[data-clp-editor]");
  ok("⭐ CLP DOCS DOM: a team's editor is the eleven cover details only (no Name, Covers, Impact or Places), the typed ones filled in",
     !!ed() && !ed().querySelector("#clp-name, #clp-team, [data-clp-places]") && ed().querySelectorAll("[data-clp-cover] input, [data-clp-cover] textarea").length === 11
     && ed().querySelector("#clp-c-postcode").value === "LE7 9XX");
  const lo = ed().querySelector("#clp-c-landowner");
  await act(async () => { const set = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set; set.call(lo, "Fictional Estates Ltd"); lo.dispatchEvent(new w.Event("input", { bubbles: true })); });
  await press(ed().querySelector("[data-clp-save]"));
  ok("🔴 CLP DOCS DOM: a team's Save PATCHes the cover ONLY (no name, places, team or impact in the body)",
     calls.some(c => c.url === "/api/clp/documents/auto-L019-IPT1" && c.method === "PATCH" && c.body && Object.keys(c.body).join(",") === "cover"
                     && c.body.cover.landowner === "Fictional Estates Ltd" && c.body.cover.postcode === "LE7 9XX"));
  await t.done();

  // -- 31 Oct 2026 (task 4a, PR 3c): the client's reviewers on the contractor's list
  rvOn = true;
  const rv = await mount(plannerAcc);
  const lines = (id) => [...rv.el.querySelectorAll(`[data-clp-row="${id}"] [data-clp-review-line]`)];
  ok("⭐ CLP REVIEWERS DOM: under Status a line per group — 'With … · since', 'Returned by …' in red, '✓ Accepted by …' in green",
     lines("auto-L019-IPT1").map(l => l.textContent).join("|") === "With Highways client (fictional) · since 21 Oct|Returned by Rail client (fictional) · 29 Oct"
     && lines("auto-L019-IPT1")[1].style.color === "var(--bad-text)" && lines("auto-L019-IPT2")[0].textContent === "✓ Accepted by Highways client (fictional) · 27 Oct"
     && lines("auto-L019-IPT2")[0].style.color === "var(--ok-text)" && lines("auto-L019-all").length === 0,
     lines("auto-L019-IPT1").map(l => l.textContent).join("|"));
  const rf = rv.el.querySelector("[data-clp-reviewers-filter]");
  const pickRv = async (v) => { await act(async () => { const set = Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, "value").set; set.call(rf, v); rf.dispatchEvent(new w.Event("change", { bubbles: true })); }); };
  const ids = () => rows(rv.el).map(r => r.getAttribute("data-clp-row")).join("|");
  await pickRv("waiting"); const fw = ids(); await pickRv("returned"); const fr = ids(); await pickRv("accepted"); const fa = ids(); await pickRv("");
  ok("⭐ CLP REVIEWERS DOM: the Reviewers filter (Any · Waiting · Accepted · Returned) narrows by the groups' lines",
     !!rf && [...rf.querySelectorAll("option")].map(o => o.textContent).join("|") === "Any|Waiting|Accepted|Returned"
     && fw === "auto-L019-IPT1" && fr === "auto-L019-IPT1" && fa === "auto-L019-IPT2" && rows(rv.el).length === 3, [fw, fr, fa].join(" / "));
  ok("CLP REVIEWERS DOM: a CLP with an issue has '⋯ → Send Issue 1 to reviewers…'; the one with none does not",
     !!rv.el.querySelector('[data-clp-row="auto-L019-IPT1"]') && [...rv.el.querySelectorAll('[data-clp-row="auto-L019-IPT1"] button')].some(b => b.textContent === "Send Issue 1 to reviewers…")
     && ![...rv.el.querySelectorAll('[data-clp-row="auto-L019-all"] button')].some(b => /to reviewers…$/.test(b.textContent)));
  // NARROWED 9 Nov 2026 (card 11): the sent CLP's row by its id (grouped under its site, it is no longer the first)
  await press(rv.el.querySelector('[data-clp-row="auto-L019-IPT1"] [data-clp-primary]'));
  const st2 = () => rv.el.querySelector("[data-clp-send-to]");
  const ticks = () => [...st2().querySelectorAll('input[type="checkbox"]')].map(x => x.checked);
  ok("⭐ CLP REVIEWERS DOM: the approve card lists the client groups; the one that had Issue 1 is ticked for Issue 2, the other not",
     !!st2() && /Highways client \(fictional\) · 2 reviewers · had Issue 1/.test(st2().textContent) && /Rail client \(fictional\) · 1 reviewer$/.test(st2().querySelectorAll("label")[1].textContent)
     && ticks().join(",") === "true,false" && /The ticked groups get Issue 2 to review\./.test(rv.el.querySelector("[data-clp-approve]").textContent));
  await press(rv.el.querySelector("[data-clp-approve-go]"));
  const apc = calls.find(c => c.url === "/api/clp/documents/auto-L019-IPT1/approve" && c.method === "POST");
  ok("⭐ CLP REVIEWERS DOM: Approve and issue sends the ticked group ids with the note, and says who it went to",
     apc && JSON.stringify(apc.body) === JSON.stringify({ note: null, send_to: ["G1"] }) && rv.el.textContent.includes("Approved as Issue 2. Sent to Highways client (fictional)."),
     apc ? JSON.stringify(apc.body) : "no call");
  await press([...rv.el.querySelectorAll('[data-clp-row="auto-L019-IPT1"] button')].find(b => b.textContent === "Send Issue 1 to reviewers…"));
  const sp = () => rv.el.querySelector("[data-clp-review-send]");
  const sbox = () => [...sp().querySelectorAll('input[type="checkbox"]')];
  ok("⭐ CLP REVIEWERS DOM: '⋯ → Send Issue 1 to reviewers…' reads the groups; the one that has it is ticked and fixed, the other free",
     !!sp() && calls.some(c => c.url === "/api/clp/documents/auto-L019-IPT1/review-send" && c.method === "GET")
     && sbox()[0].checked && sbox()[0].disabled && !sbox()[1].checked && !sbox()[1].disabled && /has Issue 1/.test(sp().textContent)
     && sp().querySelector("[data-clp-review-go]").disabled);
  await press(sbox()[1]);
  await press(sp().querySelector("[data-clp-review-go]"));
  const rsc = calls.find(c => c.url === "/api/clp/documents/auto-L019-IPT1/review-send" && c.method === "POST");
  ok("⭐ CLP REVIEWERS DOM: Send posts the ticked group and the issue number, and says it went",
     rsc && JSON.stringify(rsc.body) === JSON.stringify({ groups: ["G2"], issue_no: 1 }) && rv.el.textContent.includes("Issue 1: Sent to Rail client (fictional).") && !sp());
  ok("🔴 CLP REVIEWERS DOM: no team id anywhere", !/IPT\d/.test(rv.el.textContent));
  await rv.done();
  // 11 Nov 2026 (card 1 of notes\clp-before-friday-mockup-1111, John: yes; the CLOCS live check found Harborough
  // Compound's one button reading "Send Issue 1 to reviewers…", 8 px from the "⋯"): an issued CLP with a reviewers' group
  // and no review yet has NO button on its row; the send is in the "⋯", under the line, after the items that only read
  const _rvKeep = RV_LINES["auto-L019-IPT2"];
  delete RV_LINES["auto-L019-IPT2"];
  const r1 = await mount(plannerAcc);
  const r1row = () => r1.el.querySelector('[data-clp-row="auto-L019-IPT2"]');
  const r1menu = () => [...r1row().querySelector("details.row-menu .row-menu-list").children];
  const r1words = () => r1menu().map(x => x.tagName === "HR" ? "|" : x.textContent).join(" · ");
  ok("⭐ CLP ROW (card 1): an issued CLP with a reviewers' group and no review has no button on its row (only the \"⋯\")",
     !!r1row() && !r1row().querySelector("[data-clp-primary]") && ![...r1row().querySelectorAll("td:last-child > div > button")].length,
     r1row() ? r1row().textContent : "no row");
  // NARROWED 1 Dec 2026 (L4 T37, Q-F21, John: yes): an issued CLP's "⋯" holds "Download Issue N (Word)" second, after Download draft
  ok("⭐ CLP ROW (card 1): its \"⋯\" reads first (Download draft, Download Issue 1 (Word), Notes and tasks, Document history), then a line, then Send Issue 1 to reviewers… and Approve as Issue 2…",
     r1words() === "Download draft · Download Issue 1 (Word) · Notes and tasks (1 open) · Document history · | · Send Issue 1 to reviewers… · Approve as Issue 2… · Edit", r1words());
  ok("🔴 CLP ROW (card 1): nothing that writes is next to Download draft (the item after it only reads)",
     r1menu()[0].textContent === "Download draft" && r1menu()[1].textContent === "Download Issue 1 (Word)" && r1menu()[2].textContent.startsWith("Notes and tasks"));
  await press([...r1row().querySelectorAll("button")].find(b => b.textContent === "Send Issue 1 to reviewers…"));
  ok("CLP ROW (card 1): \"⋯ → Send Issue 1 to reviewers…\" still opens the send card (it reads; nothing is sent)",
     !!r1.el.querySelector("[data-clp-review-send]") && !calls.some(c => /review-send$/.test(c.url) && c.method === "POST" && c.body && c.body.issue_no === 1 && c.url.includes("IPT2")));
  await r1.done();
  RV_LINES["auto-L019-IPT2"] = _rvKeep;
  rvOn = false;
  // 11 Nov 2026 (card 3 of notes\clp-before-friday-mockup-1111, John: yes; frontier D1): "Plan changed since Issue N"
  CHANGED = { "auto-L019-IPT2": { issue: 1, changes: ["Earthworks: 1 240 → 1 310 loads", "Busiest month now Apr 2029 (was Mar 2029)", "Route R009 added"] },
              "auto-L019-IPT1": { issue: 1, changes: ["Route R001 no longer used"] } };
  const c3 = await mount(plannerAcc);
  const c3line = (id) => c3.el.querySelector(`[data-clp-row="${id}"] [data-clp-changed]`);
  ok("⭐ CLP CHANGED (card 3): the list reads GET /api/clp/plan-changed once after it is drawn, and an issued CLP whose plan moved says 'Plan changed since Issue 1' under its status",
     calls.filter(c => c.url === "/api/clp/plan-changed").length === 1 && !!c3line("auto-L019-IPT2")
     && c3line("auto-L019-IPT2").textContent.startsWith("Plan changed since Issue 1") && !!c3line("auto-L019-IPT2").closest("td.rd-status"),
     c3line("auto-L019-IPT2") ? c3line("auto-L019-IPT2").textContent : "no line");
  ok("🔴 CLP CHANGED (card 3): only an ISSUED CLP shows it (the one sent for approval has its own step), and a draft never",
     !c3line("auto-L019-IPT1") && !c3line("auto-L019-all"));
  await press(c3line("auto-L019-IPT2").querySelector("button"));
  const c3pop = c3.el.ownerDocument.querySelector('[id^="info-clp-changed"]');
  const c3vals = c3pop ? [...c3pop.querySelectorAll(".info-val")].map(p => p.textContent) : [];
  ok("⭐ CLP CHANGED (card 3): its 'i' gives the first two changes in the approve card's words, then 'The rest: Approve as Issue 2…'",
     !!c3pop && c3vals.join(" | ") === "Earthworks: 1 240 → 1 310 loads. | Busiest month now Apr 2029 (was Mar 2029). | The rest: Approve as Issue 2…"
     && /Since Issue 1/.test(c3pop.textContent), c3vals.join(" | "));
  await c3.done();
  CHANGED = { "auto-L019-IPT2": { issue: 1, changes: ["Route R009 added"] } };
  const c4 = await mount(TEAM_N);
  ok("CLP CHANGED (card 3): a list with no issued CLP in it does not read it at all",
     !calls.some(c => c.url === "/api/clp/plan-changed") && !c4.el.querySelector("[data-clp-changed]"));
  await c4.done();
  CHANGED = {};
}

// ---- 31 Oct 2026 (task 4a, PR 3c): a client reviewer's Wayscope — ONE page, CLPs for review
async function reviewerDom(){
  const REVIEWER = { via: "reviewer", reviewer: true, name: "Hana Highways", email: "hana@client.example", label: "Highways client (fictional)",
    group_name: "Highways client (fictional)", kind: "reviewer", role: null, can_approve: false, two_step: true, user_id: "r1", ipts: [] };
  const LIST = { group_name: "Highways client (fictional)", scheme: "Wolds Link",
    clps: [{ id: "auto-L019-IPT1", name: "Tilton Viaduct site", team_name: "North Team", issue_no: 2, sent_at: "2026-10-31T09:00:00Z", sent_by: "Pat Planner", state: "waiting", tasks_open: 1 },
           { id: "auto-L006-all", name: "Langton Compound", team_name: "All teams", issue_no: 1, sent_at: "2026-10-20T09:00:00Z", sent_by: "Pat Planner", state: "accepted",
             decided_by: "Hana Highways", decided_at: "2026-10-22T09:00:00Z" }] };
  const ONE = (extra) => ({ id: "auto-L019-IPT1", name: "Tilton Viaduct site", team_name: "North Team", group_name: "Highways client (fictional)", can_decide: true,
    latest: { no: 2, sent_at: "2026-10-31T09:00:00Z", sent_by: "Pat Planner", note: "Gate hours added", state: "waiting" },
    issues: [{ no: 2, sent_at: "2026-10-31T09:00:00Z", sent_by: "Pat Planner", decisions: [] },
             { no: 1, sent_at: "2026-10-20T09:00:00Z", sent_by: "Pat Planner", at: "2026-10-24T09:00:00Z",
               decisions: [{ decision: "returned", word: "Returned", by: "Hana Highways", words: "Add the Saturday hours" }] }],
    thread: [{ kind: "step", id: "s1", step: "review-sent", step_word: "Issue 2 sent to Highways client (fictional)", by: "Pat Planner", at: "2026-10-31T09:00:00Z" },
             { kind: "note", id: "c1", words: "Saturday hours are now in 4.1.", by: "Pat Planner", org: "Wolds Link", at: "2026-10-31T09:01:00Z" }],
    // 31 Oct 2026 (PR 3d): the group's own tasks — one for the group (theirs to tick), one they gave the contractor (theirs to delete)
    tasks: [{ id: "t1", words: "Send back the agreed gate hours", for: "group", for_word: "Your group", for_side: "client", due: "2026-11-05", overdue: false,
              done: false, written_by: "Pat Planner", mine: true, can_tick: true, can_change: false },
            { id: "t2", words: "Show the Saturday hours in section 5", for: "approvers", for_word: "The contractor", for_side: "contractor", due: null, overdue: false,
              done: false, written_by: "Hana Highways", mine: false, can_tick: false, can_change: true }],
    for_options: [{ key: "approvers", word: "The contractor (planners and admins)" }, { key: "group", word: "Your group" }, { key: "reviewer:r2", word: "Alex Example" }],
    task_counts: { ours: 1, theirs: 1 }, ...(extra || {}) });
  const calls = []; let one = ONE();
  const answer = (status, data) => Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(data), text: () => Promise.resolve(JSON.stringify(data)),
    blob: () => Promise.resolve(new w.Blob(["docx"])), headers: { get: (h) => /disposition/i.test(h) ? 'attachment; filename="Tilton CLP Issue 2.docx"' : null } });
  w.fetch = (url, o) => {
    const u = String(url), method = (o && o.method) || "GET"; calls.push({ u, method, body: o && o.body ? JSON.parse(o.body) : null });
    if (/\/api\/meta$/.test(u)) return respond(META);
    if (/\/api\/auth\/me$/.test(u)) return answer(200, { signed_in: false, access: null, codes: false });
    if (/\/api\/auth\/signin$/.test(u)) return answer(200, REVIEWER);
    if (/\/api\/auth\/signout$/.test(u)) return answer(200, { ok: true });
    if (/\/api\/review\/clps$/.test(u)) return answer(200, LIST);
    if (/\/api\/review\/clps\/auto-L019-IPT1$/.test(u)) return answer(200, one);
    if (/\/api\/review\/clps\/auto-L019-IPT1\/issues\/2\.docx$/.test(u)) return answer(200, null);
    if (/\/api\/review\/clps\/auto-L019-IPT1\/comments$/.test(u)) return answer(200, ONE({ thread: [...one.thread, { kind: "note", id: "c9", words: "Thanks", by: "Hana Highways", org: "Highways client (fictional)", at: "2026-10-31T10:00:00Z" }] }));
    if (/\/api\/review\/clps\/auto-L019-IPT1\/decision$/.test(u)) return answer(200, ONE({ latest: { ...one.latest, state: "accepted", by: "Hana Highways", at: "2026-10-31T10:05:00Z" } }));
    if (/\/api\/review\/clps\/auto-L019-IPT1\/tasks(\/[^/]+)?$/.test(u)) return answer(200, ONE());
    if (/\/api\/activity$/.test(u)) return answer(200, { ok: true, recorded: true });
    return new Promise(() => {});
  };
  const btnT = (box, t) => [...box.querySelectorAll("button")].find(b => b.textContent.trim() === t);
  const setVal = (el, v) => act(() => { Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set.call(el, v); el.dispatchEvent(new w.Event("input", { bubbles: true })); });
  const setText = (el, v) => act(() => { Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, "value").set.call(el, v); el.dispatchEvent(new w.Event("input", { bubbles: true })); });
  const press = async (b) => { await act(async () => { b.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); await tick(); await tick(); };
  w.__ACCESS.code = ""; w.__ACCESS.info = null; w.sessionStorage.removeItem("modus_access_code"); w.localStorage.removeItem("wayscope_signed_in");
  w.localStorage.setItem("modus_page", "dashboard");
  const box = w.document.createElement("div"); w.document.body.appendChild(box);
  const root = w.ReactDOM.createRoot(box);
  await act(async () => { root.render(w.React.createElement(w.App)); }); await tick(); await tick();
  click(btnT(box, "Staff sign in")); await tick();
  ok("⭐ REVIEWER DOM: the sign-in card reads 'Sign in' and says reviewers from a client sign in here too",
     [...box.querySelectorAll("h1, h2")].some(h => h.textContent.trim() === "Sign in") && /Reviewers from a client sign in here too\./.test(box.textContent));
  await setVal(box.querySelector("input#auth-email"), "hana@client.example");
  await setVal(box.querySelector("input#auth-pass"), "a long reviewer password");
  await act(async () => { btnT(box, "Sign in").dispatchEvent(new w.MouseEvent("click", { bubbles: true })); });
  await tick(); await tick(); await tick();
  const page = () => box.querySelector('[data-page="review"]');
  ok("⭐ REVIEWER DOM: a reviewer lands on ONE page, CLPs for review — no rail, no Dashboard, no map, no vehicle-name buttons",
     !!page() && /CLPs for review/.test(page().textContent) && !box.querySelector(".rail-item") && !box.querySelector("#map, .mapboxgl-map")
     && !/Dashboard/.test(box.textContent.replace(/CLPs for review/g, "")) && w.__ACCESS.info === REVIEWER);
  ok("REVIEWER DOM: the page reads ONLY /api/review/ (and the sign-in, meta and page-open note)",
     calls.filter(c => /\/api\//.test(c.u)).every(c => /\/api\/(review\/|auth\/|meta$|activity$)/.test(c.u)),
     calls.map(c => c.u).filter(u => !/\/api\/(review\/|auth\/|meta$|activity$)/.test(u)).join(", "));
  ok("⭐ REVIEWER DOM: the header names the person in the account menu; the subtitle names the scheme and the group",
     !!box.querySelector(".acct-btn") && /Hana Highways/.test(box.querySelector(".acct-btn").textContent)
     // NARROWED 9 Nov 2026 (UI critique card 11): one sentence that reads — "Plans that <scheme> has sent to you." (was
     // "Construction Logistics Plans <scheme> has sent to <group>.", which did not parse with a long scheme name)
     && /Plans that Wolds Link has sent to you\./.test(page().textContent) && !/Construction Logistics Plans Wolds Link/.test(page().textContent));
  const trs = () => [...page().querySelectorAll("[data-review-row]")];
  ok("⭐ REVIEWER DOM: the list — each CLP with its team NAME, issue, who sent it, and the group's decision",
     !!page().querySelector("[data-review-table]") && trs().length === 2 && /North Team/.test(trs()[0].textContent) && /Issue 2/.test(trs()[0].textContent)
     && /Waiting for your group/.test(trs()[0].textContent) && /Accepted by Hana Highways · 22 Oct/.test(trs()[1].textContent) && !/IPT\d/.test(page().textContent));
  ok("REVIEWER DOM (PR 3d, Q8): the list says '1 task for your group' on that CLP only",
     /1 task for your group/.test(trs()[0].textContent) && !/for your group/.test(trs()[1].textContent.replace(/Waiting for your group/, "")));
  await press(trs()[0].querySelector("button.row-open"));
  const clp = () => box.querySelector('[data-review-clp="auto-L019-IPT1"]');
  ok("⭐ REVIEWER DOM: opening a CLP — its name, team and issue; Download Issue 2 (Word); the history with Issue 1's return; the comments with the grey sent line",
     !!clp() && /Tilton Viaduct site · North Team · Issue 2/.test(clp().querySelector("h2").textContent)
     // NARROWED 9 Nov 2026 (card 11): Download is a plain (secondary) button with ⤓, no longer a second orange primary
     && clp().querySelector("[data-review-download]").textContent === "⤓ Download Issue 2 (Word)" && clp().querySelector("[data-review-download]").className === "btn-sec"
     && clp().querySelectorAll("[data-review-history] tbody tr").length === 2 && /Returned by Hana Highways: “Add the Saturday hours”/.test(clp().querySelector("[data-review-history]").textContent)
     && /^↗ Issue 2 sent to Highways client \(fictional\) by Pat Planner/.test(clp().querySelector('[data-review-step="review-sent"]').textContent)
     && /Saturday hours are now in 4\.1\./.test(clp().querySelector("[data-review-thread]").textContent));
  // NARROWED 31 Oct 2026 (PR 3d, Q5): the reviewer now has their GROUP's tasks (Notes and tasks); still no contractor task, no
  // team note box, no Approve and no edit
  ok("🔴 REVIEWER DOM: the open CLP shows no contractor task, no team note box, no Approve and no edit",
     !/Approve|Edit cover|Ask Melton|To complete|\+ Add a note for/.test(clp().textContent) && !clp().querySelector("[data-clp-notes], [data-clp-tasks]"));
  const rtr = () => [...clp().querySelectorAll("[data-review-tasks] tbody tr")];
  ok("⭐ REVIEWER DOM (PR 3d): Notes and tasks — '1 open for your group · 1 open for the contractor'; the group's task has a Done box, the contractor's a greyed one; Delete only on their own",
     /Notes and tasks/.test(clp().textContent) && /1 open for your group · 1 open for the contractor/.test(clp().textContent) && rtr().length === 2
     && !rtr()[0].querySelector('input[type="checkbox"]').disabled && rtr()[1].querySelector('input[type="checkbox"]').disabled
     && !rtr()[0].querySelector("button") && !!rtr()[1].querySelector("button") && /from Pat Planner/.test(rtr()[0].textContent));
  await press(rtr()[0].querySelector('input[type="checkbox"]'));
  ok("⭐ REVIEWER DOM (PR 3d): ticking the group's task PATCHes done: true under /review/",
     calls.some(c => /\/api\/review\/clps\/auto-L019-IPT1\/tasks\/t1$/.test(c.u) && c.method === "PATCH" && c.body && c.body.done === true && Object.keys(c.body).join() === "done"));
  await press(clp().querySelector("[data-review-add-task]"));
  ok("REVIEWER DOM (PR 3d): + Add a task — For: the contractor, the group, the other reviewer",
     [...clp().querySelectorAll("#rv-tf option")].map(o => o.textContent).join("|") === "The contractor (planners and admins)|Your group|Alex Example");
  await setText(clp().querySelector("#rv-tw"), "Send us the gate plan");
  await press(clp().querySelector("[data-review-task-save]"));
  ok("⭐ REVIEWER DOM (PR 3d): Add task POSTs words, For and due under /review/ and says so",
     calls.some(c => /\/api\/review\/clps\/auto-L019-IPT1\/tasks$/.test(c.u) && c.method === "POST" && c.body && c.body.words === "Send us the gate plan"
                     && c.body.for === "approvers" && c.body.due === null) && /Task added\./.test(clp().textContent) && !clp().querySelector("[data-review-task-form]"));
  w.URL.createObjectURL = () => "blob:x"; w.URL.revokeObjectURL = () => {};
  await press(clp().querySelector("[data-review-download]"));
  ok("⭐ REVIEWER DOM: Download reads the review copy of Issue 2 (never the staff download)",
     calls.some(c => /\/api\/review\/clps\/auto-L019-IPT1\/issues\/2\.docx$/.test(c.u)) && !calls.some(c => /\/api\/clp\//.test(c.u)));
  // NARROWED 9 Nov 2026 (card 11): Accept and Return are a DECISION card under the title, ahead of the notes; Return opens its
  // own box (it used the note box) and its Return button stays off until something is written
  const dec = () => clp().querySelector("[data-review-decision]");
  ok("⭐ REVIEWER DOM (9 Nov 2026): the decision card sits before the notes — 'Your decision on Issue 2', Accept and Return with comments…",
     !!dec() && !!dec().querySelector("[data-review-accept]") && !!dec().querySelector("[data-review-return]") && /^Your decision on Issue 2/.test(dec().textContent)
     && !!(dec().compareDocumentPosition(clp().querySelector("[data-review-thread]")) & w.Node.DOCUMENT_POSITION_FOLLOWING));
  await press(clp().querySelector("[data-review-return]"));
  // NARROWED 31 Oct 2026 (PR 3d, Q7): "comment box" is "note box"
  ok("🔴 REVIEWER DOM: Return with comments with an empty box sends nothing and asks for the comment first",
     !calls.some(c => /\/decision$/.test(c.u)) && !!dec().querySelector("#rv-ret") && dec().querySelector("[data-review-return-go]").disabled
     && /What needs changing/.test(dec().textContent));
  await press(btnT(dec(), "Cancel"));
  ok("REVIEWER DOM (9 Nov 2026): Cancel puts Accept and Return back", !dec().querySelector("#rv-ret") && !!dec().querySelector("[data-review-accept]"));
  await setText(clp().querySelector("#rv-words"), "Thanks");
  await press(clp().querySelector("[data-review-comment]"));
  const cc = calls.find(c => /\/comments$/.test(c.u) && c.method === "POST");
  // NARROWED 31 Oct 2026 (PR 3d, Q7): Add comment is Add note, "Note added."
  ok("⭐ REVIEWER DOM: Add comment posts the words only and the thread shows it",
     cc && JSON.stringify(cc.body) === JSON.stringify({ words: "Thanks" }) && /Note added\./.test(clp().textContent) && clp().querySelector("#rv-words").value === "");
  let asked = ""; const oldConfirm = w.confirm; w.confirm = (q) => { asked = q; return false; };
  await press(clp().querySelector("[data-review-accept]"));
  ok("🔴 REVIEWER DOM: Accept asks once — 'Accept Issue 2 of the Tilton Viaduct site CLP for Highways client (fictional)?' — and a No sends nothing",
     asked === "Accept Issue 2 of the Tilton Viaduct site CLP for Highways client (fictional)?" && !calls.some(c => /\/decision$/.test(c.u)), asked);
  w.confirm = () => true;
  await press(clp().querySelector("[data-review-accept]"));
  w.confirm = oldConfirm;
  const dc = calls.find(c => /\/decision$/.test(c.u) && c.method === "POST");
  ok("⭐ REVIEWER DOM: a Yes posts the issue number and 'accepted', and the page says so",
     dc && dc.body.issue_no === 2 && dc.body.decision === "accepted" && dc.body.words === null && /Issue 2 accepted\./.test(clp().textContent)
     && /Accepted by Hana Highways/.test(clp().textContent));
  await press(btnT(clp(), "← CLPs for review"));
  ok("REVIEWER DOM: ← CLPs for review goes back to the list", !!page() && !!page().querySelector("[data-review-table]"));
  await act(async () => { root.unmount(); }); box.remove();

  // a newer issue not sent to the group yet: no Accept / Return
  one = ONE({ can_decide: false });
  const el2 = w.document.createElement("div"); w.document.body.appendChild(el2); const r2 = w.ReactDOM.createRoot(el2);
  await act(async () => { r2.render(w.React.createElement(w.ReviewPage, { role: REVIEWER })); }); await tick(); await tick();
  await press(el2.querySelector('[data-review-row="auto-L019-IPT1"] button.row-open'));
  ok("🔴 REVIEWER DOM: once the contractor has a newer issue not sent to the group, the old one cannot be decided",
     !el2.querySelector("[data-review-accept]") && !el2.querySelector("[data-review-return]")
     && /The contractor has a newer issue that is not sent to Highways client \(fictional\) yet\./.test(el2.textContent));
  await act(async () => { r2.unmount(); }); el2.remove();

  // a phone: cards, not a table
  const oldMM = w.matchMedia;
  w.matchMedia = (q) => ({ matches: /max-width: 767px/.test(q), addEventListener(){}, removeEventListener(){}, addListener(){}, removeListener(){} });
  const el3 = w.document.createElement("div"); w.document.body.appendChild(el3); const r3 = w.ReactDOM.createRoot(el3);
  await act(async () => { r3.render(w.React.createElement(w.ReviewPage, { role: REVIEWER })); }); await tick(); await tick();
  ok("⭐ REVIEWER DOM: on a phone the list is cards (name, team · issue · sent, the decision, Open), no table",
     !!el3.querySelector("[data-review-cards]") && !el3.querySelector("[data-review-table]") && el3.querySelectorAll("[data-review-cards] > li").length === 2
     && /North Team · Issue 2 · sent 31 Oct/.test(el3.textContent) && !!el3.querySelector('button[aria-label="Open Tilton Viaduct site"]'));
  await act(async () => { r3.unmount(); }); el3.remove();
  w.matchMedia = oldMM;
}

(async () => {
  try { await routesDriversDom(); ok("ROUTES DOM: the section ran to the end", true); }
  catch (e) { ok("ROUTES DOM: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  try { await demoBar(); ok("DEMO BAR: the section ran to the end", true); }
  catch (e) { ok("DEMO BAR: the section ran to the end", false, String(e && e.stack || e).slice(0, 400)); }
  try { await lateBar(); ok("MAP UNDER THE BAR: the section ran to the end", true); }
  catch (e) { ok("MAP UNDER THE BAR: the section ran to the end", false, String(e && e.stack || e).slice(0, 400)); }
  try { await reloadResume(); ok("RELOAD: the section ran to the end", true); }
  catch (e) { ok("RELOAD: the section ran to the end", false, String(e && e.stack || e).slice(0, 400)); }
  try { await twoStepDom(); ok("TWO-STEP: the section ran to the end", true); }
  catch (e) { ok("TWO-STEP: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  try { await g3LoginsDom(); ok("G3 LOGINS: the section ran to the end", true); }
  catch (e) { ok("G3 LOGINS: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  try { await configEstonianColumn(); ok("CONFIG (11 Oct 2026 review): the section ran to the end", true); }
  catch (e) { ok("CONFIG (11 Oct 2026 review): the section ran to the end", false, String(e && e.stack || e).slice(0, 400)); }
  try { await carbonTargetDom(); } catch (e) { ok("CARBON DOM: the section ran to the end", false, e && e.stack); }
  try { await gateArrivalsDom(); ok("GATE DOM: the section ran to the end", true); }
  catch (e) { ok("GATE DOM: the section ran to the end", false, String(e && e.stack || e).slice(0, 400)); }
  try { await simDom(); ok("SIM DOM: the section ran to the end", true); }
  catch (e) { ok("SIM DOM: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  try { await simWallDom(); ok("SIM WALL DOM: the section ran to the end", true); }
  catch (e) { ok("SIM WALL DOM: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  try { await clpDom(); ok("CLP DOM: the section ran to the end", true); }
  catch (e) { ok("CLP DOM: the section ran to the end", false, String(e && e.stack || e).slice(0, 400)); }
  try { await infoTipDom(); ok("INFO BOX: the section ran to the end", true); }
  catch (e) { ok("INFO BOX: the section ran to the end", false, String(e && e.stack || e).slice(0, 400)); }
  try { await chartBoxDom(); ok("CHART BOX: the section ran to the end", true); }
  catch (e) { ok("CHART BOX: the section ran to the end", false, String(e && e.stack || e).slice(0, 400)); }
  try { keptAppLoader(); ok("SPEED: the loader section ran to the end", true); }
  catch (e) { ok("SPEED: the loader section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  try { await rowDetailsDom(); ok("ROW DETAILS: the section ran to the end", true); }
  catch (e) { ok("ROW DETAILS: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  try { await phoneShellDom(); ok("PHONE: the section ran to the end", true); }
  catch (e) { ok("PHONE: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  try { await phoneDayFlagsDom(); ok("PHONE DAY FLAGS: the section ran to the end", true); }
  catch (e) { ok("PHONE DAY FLAGS: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  try { await abnormalDom(); ok("AL DOM: the section ran to the end", true); }
  catch (e) { ok("AL DOM: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  try { await abnormalScreensDom(); ok("AL2 DOM: the section ran to the end", true); }
  catch (e) { ok("AL2 DOM: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  // 31 Oct 2026 (task 4a, PR 3a): Plan → CLP documents
  try { await clpDocsDom(); ok("CLP DOCS DOM: the section ran to the end", true); }
  catch (e) { ok("CLP DOCS DOM: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  // 31 Oct 2026 (task 4a, PR 3c): a client reviewer's one page
  try { await reviewerDom(); ok("REVIEWER DOM: the section ran to the end", true); }
  catch (e) { ok("REVIEWER DOM: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  // 22 Oct 2026 (UI fix 6, card 5): the big screen's Today list fitted to its box
  try { await todayFitDom(); ok("TODAY FIT: the section ran to the end", true); }
  catch (e) { ok("TODAY FIT: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  // 23 Oct 2026 (UI fix 9, decision 16): the Data tables' rows open from the keyboard
  try { await rowsDom(); ok("UI FIX 9 ROWS: the section ran to the end", true); }
  catch (e) { ok("UI FIX 9 ROWS: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  // 8 Nov 2026 (2.1-9): the Lorry plan panel
  try { await lorryPlanDom(); ok("2.1-9 LORRY PLAN: the section ran to the end", true); }
  catch (e) { ok("2.1-9 LORRY PLAN: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  // 8 Nov 2026 (2.1-13): the week maps' figures
  try { await commitMapFigsDom(); ok("2.1-13 MAP FIGS: the section ran to the end", true); }
  catch (e) { ok("2.1-13 MAP FIGS: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  // 5 Nov 2026: a site's layout full screen on Locations
  try { await fullScreenDom(); ok("FULL SCREEN DOM: the section ran to the end", true); }
  catch (e) { ok("FULL SCREEN DOM: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  // 8 Nov 2026 (v2.1 2.1-5 / 2.1-7 / 2.1-8): the Routes page's layers, out and back, full screen
  try { await routesPageDom(); ok("ROUTES PAGE DOM: the section ran to the end", true); }
  catch (e) { ok("ROUTES PAGE DOM: the section ran to the end", false, String(e && e.stack || e).slice(0, 600)); }
  console.log(`\n${pass} passed, ${fail.length} failed`);
  fail.forEach(f => console.log("  FAIL: " + f));
  process.exit(fail.length ? 1 : 0);
})();
