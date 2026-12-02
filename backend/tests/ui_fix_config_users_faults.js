/*
 * ui_fix_config_users_faults.js — the first L4's T38 (G6, 1 Dec 2026), branch claude/l4-config-users: Configuration and
 * Users faults, mounted in a real DOM (jsdom). Findings: notes\l4-critique-1128\reports\verified-07-config-users.md
 * (A, C, G, K, R) and verified-10a-guides-bulletin.md (6).
 *
 *   A  Config's big diesel figure says "inc. VAT"; the fair price's working says "ex. VAT" (John's yes to Q-F3).
 *   C  a reader's months are words, not chips; Dark's input rule no longer boxes a reader's selects; a planner's two fuel
 *      boxes are said to be theirs (they save on leaving, under "An admin changes it").
 *   K  Seasonal restrictions with no window says "None set." ("An admin adds them." for a reader).
 *   G  Users draws a loading table until its list arrives (it was blank).
 *   R  the Return journeys "i" sentence; the Planning tick's colour; Costing · fuel's one section style; "Replaces
 *      everything above.".
 *   10a-6  the fuel strip's hover never shows the stored error text: one sentence, the raw text to console.warn.
 *
 * Needs typescript, react, react-dom, jsdom through NODE_PATH, like dom_frontend.js. Without jsdom it prints SKIPPED.
 */
const fs = require("fs");
const path = require("path");
const G = (() => { try { require.resolve("typescript"); return ""; } catch (e) { return "/home/claude/.npm-global/lib/node_modules/"; } })();
const ts = require(G + "typescript");
let JSDOM;
try { ({ JSDOM } = require(G + "jsdom")); } catch (e) { console.log("ui_fix_config_users_faults.js: SKIPPED — jsdom not installed"); process.exit(0); }

let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra ? "  " + extra : "")); };

const CLOCK = require(path.join(__dirname, "lib", "harness_clock.js"));
CLOCK.pinNode();

const ROOT = path.resolve(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8").replace(/\r\n?/g, "\n");
const src = html.match(/<script type="text\/babel"[^>]*>([\s\S]*?)<\/script>/)[1].replace(/^ReactDOM\.createRoot\([\s\S]*?\);\s*$/m, "");
const js = ts.transpileModule(src, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None } }).outputText;
const SEED = JSON.parse(fs.readFileSync(path.join(ROOT, "backend", "factors.json"), "utf8"));

const dom = new JSDOM(`<!doctype html><html><head></head><body><div id="root"></div></body></html>`,
                      { runScripts: "outside-only", pretendToBeVisual: true, url: "https://wayscope.test/" });
const w = dom.window;
for (const k of ["window", "document", "navigator", "localStorage", "getComputedStyle", "HTMLElement", "MouseEvent", "KeyboardEvent"]) global[k] = w[k];
w.React = require(G + "react"); w.ReactDOM = require(G + "react-dom/client");
w.fetch = () => new Promise(() => {});
w.mapboxgl = { Map: function(){ return { on(){}, remove(){}, getCanvas: () => ({ style: {} }), addControl(){}, getSource: () => null, getLayer: () => null, resize(){}, setStyle(){}, fitBounds(){} }; }, accessToken: "", NavigationControl: function(){} };
w.Chart = function(){ return { destroy(){}, update(){} }; }; w.Chart.defaults = {};
w.HTMLCanvasElement.prototype.getContext = () => null;
const act = w.React.act || require(G + "react-dom/test-utils").act;
w.IS_REACT_ACT_ENVIRONMENT = true; global.IS_REACT_ACT_ENVIRONMENT = true;
w.localStorage.setItem("modus_theme", "light");
const WARN = [];
w.console = { ...console, warn: (...a) => { WARN.push(a.map(String).join(" ")); }, error: () => {} };
w.eval(CLOCK.shiftSource());
w.eval(js);

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const settle = (ms) => act(async () => { await sleep(ms || 10); });
const reply = (status, body) => Promise.resolve({ ok: status >= 200 && status < 300, status,
  text: () => Promise.resolve(typeof body === "string" ? body : JSON.stringify(body)), json: () => Promise.resolve(body),
  blob: () => Promise.resolve(new w.Blob(["x"])), headers: { get: () => null } });
const press = async (b) => { await act(async () => { b.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); await settle(10); };
const btnT = (el, re) => [...el.querySelectorAll("button")].find(b => re.test(b.textContent.trim()));
const mount = async (comp, props) => {
  const el = w.document.createElement("div"); w.document.body.appendChild(el); const r = w.ReactDOM.createRoot(el);
  await act(async () => { r.render(w.React.createElement(comp, props)); }); await settle(20);
  return { el, done: async () => { await act(async () => { r.unmount(); }); el.remove(); } };
};

const PLANNER = { role: "planner", label: "Planner", ipt: null, can_approve: true, ipt_locked: false, ipt_required: true, demo: false, ipts: ["IPT1", "IPT2"] };
const ADMIN_LOGIN = { ...PLANNER, role: "admin", label: "Admin", via: "login" };
const RAW = "HTTPError: HTTP Error 503: Service Unavailable at https://example.invalid/csv";
const INDEX = { country: "GB", eur_per_l: 1.933, vat_pct: 20, ex_vat_per_l: 1.611, bulletin_date: "2026-11-23", source: "desnz_weekly_road_fuel_ulsd_pump",
  auto_available: true, provider: { key: "desnz", label: "DESNZ", series: "ULSD pump price", unit: "GBP/L", vat_pct: 20 },
  last_error: RAW, last_attempt_at: "2026-11-30T06:00:00Z", stale: false, refresh: { running: false } };
const FUEL = { country: "GB", share_pct: 30, baf_base_eur_per_l: 1.8, baf_base_bulletin_date: "2026-10-05", yard_eur_per_l: null };
const SUMMARY = { target: {}, fuel: FUEL, index_eur_per_l: 1.933, fair_index_per_l: 1.611, fair_index_ex_vat: true, baf_pct: 0.022 };

async function config(){
  const DOC = JSON.parse(JSON.stringify(SEED));
  DOC.seasonal_restrictions = [];
  DOC.fair_price = { ...(DOC.fair_price || {}), season: { ...((DOC.fair_price || {}).season || {}), winter_months: [1, 2, 12], thaw_months: [2, 3] } };
  w.fetch = (url) => {
    const u = String(url);
    if (/\/api\/config\/factors$/.test(u)) return reply(200, { doc: DOC, status: { source: "db", updated_at: "2026-11-08T20:19:00Z", updated_by: "x" }, file: SEED });
    if (/\/api\/costing$/.test(u)) return reply(200, { target: {}, fuel: FUEL, index: INDEX, summary: SUMMARY });
    if (/\/api\/fuel-index/.test(u)) return reply(200, { target: {}, fuel: FUEL, index: INDEX, summary: SUMMARY });
    return new Promise(() => {});
  };
  const tab = async (m, re) => { await press(btnT(m.el, re)); await settle(30); };
  for (const [who, acc, reader] of [["a planner", PLANNER, true], ["an admin login", ADMIN_LOGIN, false]]) {
    const m = await mount(w.ConfigPage, { meta: {}, who: "tester", access: acc });
    await tab(m, /^Costing · fuel$/);
    // 2 Dec 2026: T33 (PR #365) drew the months through MonthPick, which says them as words for a reader (data-month-words):
    // the same fault, fixed there too; this branch's own words gave way to it at the merge
    const wm = m.el.querySelector('[data-months-box="winter_months"] [data-month-words]');
    const chips = [...m.el.querySelectorAll("[data-fair-price-section] label.mo-pick")];
    if (reader) {
      ok("⭐ C(a): a reader reads the winter and thaw months as words, no month chips", !!wm && wm.textContent === "Jan, Feb, Dec"
         && (m.el.querySelector('[data-months-box="thaw_months"] [data-month-words]') || {}).textContent === "Feb, Mar" && chips.length === 0, wm && wm.textContent);
      const pn = m.el.querySelector("[data-fuel-planner-note]");
      ok("⭐ C(b): a reader who can change the two fuel boxes is told so, in one line", !!pn && pn.textContent === "You can change these two. Each saves when you leave its box.");
    } else {
      ok("C(a): an admin keeps the month chips to tick", !wm && chips.length === 24);
      ok("C(b): an admin gets no planner's line", !m.el.querySelector("[data-fuel-planner-note]"));
    }
    const vat = m.el.querySelector('[data-fuel-vat="inc"]');
    ok(`⭐ A: ${who}: Config's big diesel figure says "inc. VAT"`, !!vat && vat.textContent === "inc. VAT");
    ok(`A: ${who}: the ex-VAT figure's hover says the fair price uses it`, html.includes('title="The published pump price includes VAT. This is the same price without it, which the fair price uses."')
       && /1\.611 per litre ex-VAT/.test(m.el.textContent));
    const titles = [...m.el.querySelectorAll("[data-fuel-widget] [title]")].map(x => x.getAttribute("title"));
    ok(`⭐ 10a-6: ${who}: no hover in the fuel strip carries the stored error text`, titles.length > 0 && !titles.some(t => /HTTPError|503|example\.invalid/.test(t)), titles.join(" | "));
    ok(`10a-6: ${who}: the update-failed hover is one plain sentence`, titles.some(t => /^The price was not updated\. /.test(t)), titles.join(" | "));
    ok(`10a-6: ${who}: the raw error goes to the console with "Wayscope:"`, WARN.some(x => /^Wayscope: fuel price/.test(x) && x.includes(RAW)));
    const fw = m.el.querySelector('[data-fuel-widget="config"]');
    ok(`R(c): ${who}: Costing · fuel's fuel block is a plain section, no rule above it (as its two sibling sections)`, !!fw && !/\bruled\b/.test(fw.className), fw && fw.className);
    await tab(m, /^Seasonal restrictions$/);
    const none = m.el.querySelector("[data-seasonal-none]");
    ok(`⭐ K: ${who}: Seasonal restrictions with no window says so`, !!none && none.textContent === (reader ? "None set. An admin adds them." : "None set."), none && none.textContent);
    await m.done();
  }
  // a window's months as words for a reader
  DOC.seasonal_restrictions = [{ name: "Thaw", months: [2, 3], restricted_vehicles: [], message: "x" }];
  const m = await mount(w.ConfigPage, { meta: {}, who: "tester", access: PLANNER });
  await tab(m, /^Seasonal restrictions$/);
  const wm = m.el.querySelector('[data-month-words]');
  ok("⭐ C(a): a reader reads a window's months as words", !!wm && wm.textContent === "Feb, Mar" && !m.el.querySelector("[data-seasonal-none]"));
  await m.done();
}

async function users(){
  w.fetch = () => new Promise(() => {});
  const m = await mount(w.UsersPage, { access: ADMIN_LOGIN });
  const sk = m.el.querySelector('[aria-busy="true"]');
  ok("⭐ G: Users draws a loading table while its list is on its way (it was blank under the title)", !!sk && /Logins/.test(sk.textContent)
     && sk.getAttribute("aria-label") === "Logins · loading");
  await m.done();
  w.fetch = () => reply(500, { detail: "boom" });
  const m2 = await mount(w.UsersPage, { access: ADMIN_LOGIN });
  await settle(30);
  ok("G: a failed read shows its error and no loading table", !m2.el.querySelector('[aria-busy="true"]') && /Couldn't open the list of logins/.test(m2.el.textContent));
  await m2.done();
}

function source(){
  ok("⭐ C(c): Dark's input rule no longer boxes a reader's selects and text box (a rule of the same weight plus the theme)",
     html.includes('html[data-theme="dark"] .cfg-ro input:not([type=checkbox]):not([type=radio]),html[data-theme="dark"] .cfg-ro select,html[data-theme="dark"] .cfg-ro textarea{border-color:transparent;background:transparent;}'));
  ok("⭐ R(a): the Return journeys \"i\" reads as a sentence", src.includes('and the share charged for \\"May take other work\\".",') && !src.includes("the share May take other work charges"));
  ok("R(b): the admin's Planning tick takes the app's tick colour", /data-label="Planning"><input type="checkbox" style=\{\{ accentColor: "var\(--navy\)" \}\}/.test(src));
  ok("R(d): the Organisation file's Replace line no longer says \"everything above\"", src.includes("Replaces all of this organisation's data, logins aside. Download a copy first.") && !src.includes("Replaces everything above."));
  ok("A: the cost preview's working names the price it used and says ex. VAT", src.includes('cost.fair_index_ex_vat ? " ex. VAT" : ""') && src.includes("(cost.fair_index_per_l ?? cost.index_eur_per_l)"));
  ok("A: a Look-ahead row's fuel line says ex. VAT beside the price", src.includes('a litre${c.fair.index_ex_vat ? " ex. VAT" : ""}, fuel'));
  ok("10a-6: the stored error never reaches a title as it stands", !src.includes("title={idx.last_error}") && !src.includes("title={String(idx.last_error)}"));
}

(async () => {
  try { await config(); await users(); source(); } catch (e) { fail.push("harness crashed: " + (e && e.stack || e)); }
  for (const f of fail) console.log("FAIL:", f);
  console.log(`ui_fix_config_users_faults.js: ${pass} passed, ${fail.length} failed`);
  process.exit(fail.length ? 1 : 0);
})();
