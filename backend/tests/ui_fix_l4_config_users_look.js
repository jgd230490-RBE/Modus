/*
 * ui_fix_l4_config_users_look.js — the first L4's T59 (G8, 2 Dec 2026), branch claude/l4-config-users-look: Configuration and
 * Users in the look, mounted in a real DOM (jsdom). Cards 58a to 58e of notes\l4-group-g8-mockup-1202\index.html (John's
 * "Yes, as recommended", 2 Dec 2026, Q-G8a and Q-G8b as recommended).
 *   58a  a reader reads each setting as words at the label's edge, an admin's how-to lines are not shown to a reader
 *   58b  the community panel: one count a kind, the source table folded, Fetch an outline
 *   58c  one Section select below 1,025 px
 *   58d  Users: the role as words, a change behind the row's ⋯ with Cancel and Save, no role change on the (you) row (its ⋯ keeps your reset link)
 *   58e  Activity: a What filter, a person's sign-ins in a day folded into one row, Show older
 * Needs typescript, react, react-dom, jsdom through NODE_PATH, like dom_frontend.js. Without jsdom it prints SKIPPED.
 */
const fs = require("fs");
const path = require("path");
const G = (() => { try { require.resolve("typescript"); return ""; } catch (e) { return "/home/claude/.npm-global/lib/node_modules/"; } })();
const ts = require(G + "typescript");
let JSDOM;
try { ({ JSDOM } = require(G + "jsdom")); } catch (e) { console.log("ui_fix_l4_config_users_look.js: SKIPPED — jsdom not installed"); process.exit(0); }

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
const setSel = async (sel, v) => { await act(async () => { sel.value = v; sel.dispatchEvent(new w.Event("change", { bubbles: true })); }); await settle(10); };

const PLANNER = { role: "planner", label: "Planner", ipt: null, can_approve: true, ipt_locked: false, ipt_required: true, demo: false, ipts: ["IPT1", "IPT2"] };
const ADMIN_LOGIN = { ...PLANNER, role: "admin", label: "Admin", via: "login" };
const META = { disciplines: [{ id: "utilities", label: "Utilities" }, { id: "temp", label: "Temporary works" }, { id: "earth", label: "Earthworks" }],
  clp_stage_defaults: { infrastructure: [{ name: "Site establishment, clearance and alterations", disciplines: ["utilities", "temp"] },
                                         { name: "Excavation and foundations", disciplines: ["earth"] },
                                         { name: "Fit-out, testing and commissioning", disciplines: [] }] } };

// ---------------------------------------------------------------- 58a, 58c: Configuration
async function config(){
  const DOC = JSON.parse(JSON.stringify(SEED));
  w.fetch = (url) => {
    const u = String(url);
    if (/\/api\/config\/factors$/.test(u)) return reply(200, { doc: DOC, status: { source: "db", updated_at: "2026-11-08T20:19:00Z", updated_by: "x" }, file: SEED });
    return new Promise(() => {});
  };
  const tab = async (m, re) => { await press(btnT(m.el, re)); await settle(30); };
  for (const [who, acc, reader] of [["a planner", PLANNER, true], ["an admin login", ADMIN_LOGIN, false]]) {
    const m = await mount(w.ConfigPage, { meta: META, who: "tester", access: acc });
    // 58c: the Section select names every section, in the list's order, and moves the page
    const sel = m.el.querySelector("[data-cfg-section]");
    const navWords = [...m.el.querySelectorAll(".cfg-nav-item")].map(b => b.textContent.trim());
    ok(`⭐ 58c: ${who}: one "Section" select names every section in the list's order`, !!sel && [...sel.options].map(o => o.textContent).join("|") === navWords.join("|")
       && !!m.el.querySelector('label[for="cfg-section"]') && m.el.querySelector('label[for="cfg-section"]').textContent === "Section", navWords.join("|"));
    await setSel(sel, "planning");
    ok(`58c: ${who}: picking a section in the select opens it (the list's picked item follows)`, (m.el.querySelector(".cfg-nav-item.is-on") || {}).textContent === "Planning"
       && /Planning/.test(m.el.querySelector(".cfg-main h3").textContent));
    const rj = m.el.querySelector('[data-cfg="return-journeys"]');
    const kv = (k) => { const e = m.el.querySelector(`[data-cfg-kv="${k}"]`); return e ? [...e.children].map(x => x.textContent).join(" = ") : null; };
    if (reader) {
      ok("⭐ 58a: a reader's Return journeys are words at the label's edge, no select", !!rj && rj.hasAttribute("data-cfg-ro-view") && !rj.querySelector("select")
         && kv("mixers") === "Concrete mixers = Comes back empty" && kv("supplier") === "From a supplier's yard, quarry or plant = May take other work", kv("mixers"));
      ok("⭐ 58a: the share reads with its unit as words", kv("part_share_pct") === "May take other work = 43 % of the way back is charged", kv("part_share_pct"));
      ok("⭐ 58a: the count says \"(the default)\" in words, no radio", kv("count-visit-as") === "A lorry coming and going = 2 movements, in and out (the default)"
         && !m.el.querySelector('input[name="cfg-count-visit-as"]'), kv("count-visit-as"));
      const t = m.el.querySelector("[data-clp-stage-read]");
      const rows = t ? [...t.querySelectorAll("tbody tr")].map(r => [...r.children].map(c => c.textContent).join(" | ")) : [];
      ok("⭐ 58a: the CLP stages read as Stage | Kinds of work in it, kinds joined by \" · \", \"—\" for none", !!t
         && [...t.querySelectorAll("th")].map(x => x.textContent).join("|") === "Stage|Kinds of work in it"
         && rows[0] === "3.2.1 Site establishment, clearance and alterations | Utilities · Temporary works" && rows[2] === "3.2.3 Fit-out, testing and commissioning | —"
         && kv("clp-programme") === "Programme type = Infrastructure" && !m.el.querySelector('[data-cfg="clp-stages"]'), rows.join(" / "));
    } else {
      ok("58a: an admin keeps the editor: the return journeys' selects, its label and how-to line", !!rj && rj.querySelectorAll("select").length === 3
         && /May take other work charges/.test(rj.textContent) && /For routes with no choice of their own/.test(rj.textContent) && !m.el.querySelector("[data-cfg-ro-view]"));
      ok("58a: an admin keeps the count's two choices and the CLP stage editor", m.el.querySelectorAll('input[name="cfg-count-visit-as"]').length === 2
         && !!m.el.querySelector('[data-cfg="clp-stages"]') && !m.el.querySelector("[data-clp-stage-read]"));
    }
    await setSel(sel, "materials");
    const chip = [...m.el.querySelectorAll(".row-st")].some(x => /Older: pick one of the three/.test(x.textContent));
    ok(`58a: ${who}: the retired materials' how-to chip is ${reader ? "not shown to a reader" : "kept for an admin"}`, reader ? !chip : chip);
    await setSel(sel, "mapbulletin");
    const how = [...m.el.querySelectorAll("p")].filter(p => /Leave a box empty to leave its line out|blank keeps the defaults/.test(p.textContent));
    ok(`58a: ${who}: Map and bulletin's how-to lines are marked for an admin only`, how.length === 2 && how.every(p => p.getAttribute("data-ro-hide") === "1"));
    await m.done();
  }
}

// ---------------------------------------------------------------- 58b: the community panel
async function community(){
  const ST = { state: "done", all_options: true, fetched_at: "2026-12-01T09:12:00Z", by: null, error: null, strip: { route_m: 250, site_m: 500 },
    sources: [{ key: "osm", name: "x", fetched_at: "2026-12-01", data_date: "2026-12-01", count: 3200 }, { key: "gias", name: "y", fetched_at: "2026-12-01", count: 38 }],
    kinds: [{ key: "schools", label: "Schools", count: 38 }, { key: "hospitals", label: "Hospitals", count: 4 },
            { key: "cycle", label: "Cycle routes (National Cycle Network and cycle paths)", count: 64 }] };
  w.fetch = (url) => /\/api\/community\/status$/.test(String(url)) ? reply(200, ST) : new Promise(() => {});
  const m = await mount(w.CommunityPanel, { access: PLANNER }); await settle(30);
  const rows = [...m.el.querySelectorAll("[data-community-kind]")].map(r => [...r.children].map(c => c.textContent).join(" = "));
  ok("⭐ 58b: one count a kind, the label without its bracket, cycle routes in stretches", rows.join(" / ") === "Schools = 38 / Hospitals = 4 / Cycle routes = 64 stretches", rows.join(" / "));
  const st = m.el.querySelector("[data-community-state]");
  ok("⭐ 58b: when it was fetched and that it covers every option, with the ok shape", !!st && /^Fetched 1 Dec 2026 · along every option/.test(st.textContent)
     && !!st.querySelector('[data-row-status="ok"]'), st && st.textContent);
  const fold = m.el.querySelector("details[data-community-sources]");
  ok("⭐ 58b: the source-by-source table sits in a closed fold that says what it is", !!fold && !fold.open && fold.querySelector("summary").textContent === "What was fetched, source by source"
     && !!fold.querySelector("table") && /Places and homes/.test(fold.textContent) && /within 250 m of a route/.test(fold.textContent));
  const b = btnT(m.el, /^Fetch again$/);
  ok("⭐ 58b: Fetch again is an outline (the page's one fill is Save)", !!b && b.className === "btn-out");
  ok("58b: the panel's title names what it holds", /Places and cycle routes along the routes/.test(m.el.querySelector("h3").textContent));
  await m.done();
  ST.all_options = false;
  const m2 = await mount(w.CommunityPanel, { access: PLANNER }); await settle(30);
  ok("58b: a fetch along fewer options says so, with the ring", /not along every option/.test(m2.el.querySelector("[data-community-state]").textContent)
     && !!m2.el.querySelector('[data-community-state] [data-row-status="none"]'));
  await m2.done();
}

// ---------------------------------------------------------------- 58d, 58e: Users
async function users(){
  const calls = [];
  const USERS = { me: "u1", mail: false, codes: false, teams: [{ id: "IPT1", label: "North Team" }],
    users: [{ id: "u1", name: "Admin", email: "admin@example.test", role: "admin", team: null, status: "active", two_step: true, kind: "staff" },
            { id: "u2", name: "Pat Planner", email: "planner@example.test", role: "planner", team: null, status: "active", two_step: true, kind: "staff", has_password: true },
            { id: "u3", name: "Tom Team", email: "team@example.test", role: "team", team: "IPT1", status: "invited", two_step: false, kind: "staff" }] };
  const RV = { mail: false, groups: [{ id: "G1", name: "Highways client", reviewers: 1, sent: 0 }, { id: "G2", name: "Rail client", reviewers: 0, sent: 0 }],
    reviewers: [{ id: "r1", name: "Hana", email: "h@c.example", review_group: "G1", group_name: "Highways client", status: "active", two_step: true }] };
  const today = new Date().toISOString().slice(0, 10);
  const AUD = [
    { id: 9, at: today + "T16:40:00Z", kind: "write", actor_label: "Admin", method: "PUT", path: "/api/admin/config/factors" },
    ...[1, 2, 3, 4].map(i => ({ id: 9 - i, at: today + `T0${9 - i}:02:00Z`, kind: "signin", actor_label: "Pat Planner" })),
    { id: 2, at: "2026-11-30T15:11:00Z", kind: "write", actor_label: "Admin", method: "PUT", path: "/api/admin/zones/Z041" }];
  w.fetch = (url, o) => {
    const u = String(url); calls.push({ u, o });
    if (/\/api\/admin\/users(\?|$)/.test(u) && (!o || !o.method || o.method === "GET")) return reply(200, USERS);
    if (/\/api\/admin\/users\/u2/.test(u)) return reply(200, {});
    if (/\/api\/admin\/reviewers\/r1/.test(u)) return reply(200, RV);
    if (/\/api\/admin\/reviewers(\?|$)/.test(u)) return reply(200, RV);
    if (/\/api\/admin\/audit/.test(u)) return reply(200, { rows: AUD });
    return reply(200, {});
  };
  const m = await mount(w.UsersPage, { access: ADMIN_LOGIN }); await settle(40);
  const row = (id) => m.el.querySelector(`[data-users-login="${id}"]`);
  ok("⭐ 58d: the team or role reads as words, no drop-down in a row", row("u2") && m.el.querySelector('[data-users-role="u2"]').textContent === "Planner"
     && m.el.querySelector('[data-users-role="u3"]').textContent === "North Team" && !m.el.querySelector("[data-users-login] select"));
  // l4-g8's answer 2 (2 Dec 2026): the "(you)" row keeps its ⋯ and your own reset link, without "Change team or role…" or Disable
  const youMenu = row("u1").querySelector("details.row-menu");
  ok("⭐ 58d: the \"(you)\" row's ⋯ keeps your reset link but has no role change and no Disable", /\(you\)/.test(row("u1").textContent) && !!youMenu
     && !youMenu.querySelector("[data-users-change]") && /Send reset link|Send invite again/.test(youMenu.textContent) && !/Disable|Enable/.test(youMenu.textContent)
     && !!row("u2").querySelector("details.row-menu [data-users-change]") && /Disable/.test(row("u2").querySelector("details.row-menu").textContent));
  ok("58d: the email has its own column", [...m.el.querySelectorAll("thead th")].slice(0, 3).map(t => t.textContent).join("|") === "Name|Email|Team or role"
     && row("u2").children[1].textContent === "planner@example.test");
  const chBtn = row("u2").querySelector("[data-users-change]");
  ok("⭐ 58d: the row's ⋯ starts with \"Change team or role…\"", !!chBtn && chBtn.textContent === "Change team or role…"
     && row("u2").querySelector(".row-menu-list button, details.row-menu button") === chBtn);
  await press(chBtn);
  const f = m.el.querySelector('[data-users-change-form="u2"]');
  const save = f && f.querySelector("[data-users-change-save]");
  ok("⭐ 58d: it opens a small form named for the person, with Cancel and an outline Save, Save off until the choice changes",
     !!f && /Change Pat Planner's team or role/.test(f.textContent) && !!btnT(f, /^Cancel$/) && save.className === "btn-out" && save.disabled);
  ok("58d: opening the form changes nothing", !calls.some(c => c.o && c.o.method === "PATCH"));
  await press(btnT(f, /^Cancel$/));
  ok("58d: Cancel closes it and sends nothing", !m.el.querySelector("[data-users-change-form]") && !calls.some(c => c.o && c.o.method === "PATCH"));
  await press(row("u2").querySelector("[data-users-change]"));
  await setSel(m.el.querySelector('[data-users-change-form="u2"] select'), "team:IPT1");
  await press(m.el.querySelector("[data-users-change-save]")); await settle(30);
  const pc = calls.find(c => /\/api\/admin\/users\/u2/.test(c.u) && c.o && c.o.method === "PATCH");
  ok("⭐ 58d: Save sends the one change and says so", !!pc && JSON.stringify(JSON.parse(pc.o.body)) === JSON.stringify({ role: "team", team: "IPT1" })
     && /Pat Planner is now North Team\./.test(m.el.textContent) && !m.el.querySelector("[data-users-change-form]"));
  ok("58d: Add a login's boxes name themselves (no \"Choose…\")", !!m.el.querySelector('[data-users-add] input[placeholder="Name"]')
     && m.el.querySelector('[data-users-add] select option').textContent === "Team or role");
  // reviewers
  await press(btnT(m.el, /^Client reviewers$/)); await settle(30);
  const rvBox = m.el.querySelector('[data-users-reviewers="1"]');
  const kids = [...rvBox.children];
  ok("⭐ 58d: Client reviewers: the add-group form is above the groups' table, under its own title", /Add a group/.test(kids[0].textContent)
     && !!kids[0].querySelector("[data-rv-add-group]") && !!kids[1].querySelector("[data-rv-groups]"));
  ok("⭐ 58d: a reviewer's group reads as words and changes from the row's ⋯", m.el.querySelector('[data-rv-group-of="r1"]').textContent === "Highways client"
     && !m.el.querySelector('[data-rv-login="r1"] select') && !!m.el.querySelector('[data-rv-change="r1"]'));
  await press(m.el.querySelector('[data-rv-change="r1"]'));
  await setSel(m.el.querySelector('[data-rv-change-form="r1"] select'), "G2");
  await press(m.el.querySelector("[data-rv-change-save]")); await settle(30);
  const rc = calls.find(c => /\/api\/admin\/reviewers\/r1/.test(c.u) && c.o && c.o.method === "PATCH");
  ok("58d: the reviewer's Save sends the new group only", !!rc && JSON.stringify(JSON.parse(rc.o.body)) === JSON.stringify({ group_id: "G2" }));
  // activity
  await press(btnT(m.el, /^Activity$/)); await settle(40);
  const aq = calls.filter(c => /\/api\/admin\/audit\?/.test(c.u)).pop();
  ok("⭐ 58e: Activity asks for the first 200 rows", !!aq && /limit=200/.test(aq.u), aq && aq.u);
  const trs = () => [...m.el.querySelectorAll("tbody tr")].filter(r => r.hasAttribute("data-act-row"));
  ok("⭐ 58e: a person's four sign-ins today fold into one row", trs().length === 3 && /Signed in 4 times today/.test(trs()[1].textContent)
     && trs()[1].getAttribute("data-act-row") === "fold", trs().map(r => r.textContent).join(" / "));
  ok("58e: three columns, When, Who, What", [...m.el.querySelectorAll("thead th")].map(t => t.textContent).join("|") === "When|Who|What");
  await press(m.el.querySelector("[data-act-show]"));
  ok("58e: \"show\" opens the folded sign-ins under it", m.el.querySelectorAll("[data-act-sub]").length === 4 && m.el.querySelector("[data-act-show]").textContent === "hide");
  const what = m.el.querySelector("[data-act-what]");
  ok("⭐ 58e: a \"What\" filter beside \"Who\"", !!what && [...what.options].map(o => o.textContent).join("|") === "Everything|Sign-ins|Configuration changes|Zones and routes|Forecasts|Logins|Everything else"
     && !!m.el.querySelector('select[aria-label="Who"]') && m.el.querySelector('select[aria-label="Who"] option').textContent === "Anyone");
  await setSel(what, "config");
  ok("⭐ 58e: \"Configuration changes\" keeps only those rows", trs().length === 1 && /Saved the configuration/.test(trs()[0].textContent));
  await setSel(what, "zones");
  ok("58e: \"Zones and routes\" keeps the zone's save", trs().length === 1 && /zones\/Z041/.test(trs()[0].textContent));
  await m.done();
  // Show older: a full page of rows offers it, says from when, and asks for 200 more
  AUD.length = 0; for (let i = 0; i < 200; i++) AUD.push({ id: 1000 - i, at: `2026-11-${String(30 - Math.floor(i / 10)).padStart(2, "0")}T10:00:00Z`, kind: "write", actor_label: "Admin", method: "PUT", path: "/api/admin/config/factors" });
  const m2 = await mount(w.UsersPage, { access: ADMIN_LOGIN }); await settle(40);
  await press(btnT(m2.el, /^Activity$/)); await settle(40);
  const older = m2.el.querySelector("[data-act-older]");
  ok("⭐ 58e: \"Show older\" says from when the list runs", !!older && /^Show older/.test(older.textContent) && /since Wed 11 Nov 2026/.test(older.textContent), older && older.textContent);
  await press(btnT(m2.el, /^Show older$/)); await settle(40);
  ok("58e: \"Show older\" asks for 200 more", /limit=400/.test(calls.filter(c => /\/api\/admin\/audit\?/.test(c.u)).pop().u));
  await m2.done();
}

function source(){
  ok("⭐ 58a: a reader's setting is one ruled row, the value at the label's edge; the how-to lines are an admin's",
     html.includes(".cfg-ro .hint{display:none;}") && html.includes(".cfg-ro .field{display:grid;grid-template-columns:minmax(150px,40%) minmax(0,1fr);")
     && html.includes("border-bottom:1px solid var(--line);"));
  ok("⭐ 58c: the Section select shows below 1,025 px only, in place of the list", html.includes(".cfg-sel{display:none;}")
     && html.includes("@media (max-width:1024px){.cfg-grid{grid-template-columns:1fr;gap:16px;} .cfg-nav{display:none;} .cfg-sel{display:block;"));
  // the hide rule must come AFTER .cfg-nav's own display:flex (same weight: the later one wins; the first build had it before and
  // the list stayed over the page at 900 px, seen only in Chrome)
  ok("⭐ 58c: the narrow rule comes after .cfg-nav's own rule, so the list really hides",
     html.indexOf(".cfg-nav{position:sticky;") > 0 && html.indexOf("@media (max-width:1024px){.cfg-grid{grid-template-columns:1fr;gap:16px;} .cfg-nav{display:none;}") > html.indexOf(".cfg-nav{position:sticky;"));
  ok("58d: no change-on-change drop-down left in a Users row", !/onChange=\{e => change\(u, fromChoice\(e\.target\.value\)/.test(src)
     && !/onChange=\{e => changeRv\(u, \{ group_id: e\.target\.value \}/.test(src));
}

(async () => {
  try { await config(); await community(); await users(); source(); } catch (e) { fail.push("harness crashed: " + (e && e.stack || e)); }
  for (const f of fail) console.log("FAIL:", f);
  console.log(`ui_fix_l4_config_users_look.js: ${pass} passed, ${fail.length} failed`);
  process.exit(fail.length ? 1 : 0);
})();
