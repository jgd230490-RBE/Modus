/*
 * ui_fix_clp_concerns.js — 1 Dec 2026, branch claude/l4-clp-concerns (the first L4, group G6, task T37). Mounted in jsdom.
 *
 *   The CLP and Concerns faults, nothing else a person sees changes:
 *   1. The reviewer's "Return with comments…" was drawn in the bad red: a plain secondary button now.
 *   2. The reviewer's History showed a decision (and "Waiting") by colour alone: each takes the status's shape and word.
 *   3. "Your group and Wolds Link dualling (demo)'s planners and admins." reads "… the contractor's planners and admins."
 *   4. Q-F21 (John, 1 Dec: yes): an issued CLP's "⋯" holds "Download Issue N (Word)" SECOND, after "Download draft".
 *   5. F1b: "+ Add a concern" never resets an open form; opening a concern keeps a half-typed new concern and a
 *      half-typed reply aside, and they come back when that form or concern is opened again.
 *   6. F7: the list's "First reply" column says its figure is in working days, as the panel does.
 *   7. L1: an In person concern reads "Received … in person." and its history "added in person" (was "by in person",
 *      "added from in person"); the server side is checked in test_concerns.py.
 *
 * Needs typescript, react, react-dom, jsdom through NODE_PATH, like dom_frontend.js. Without jsdom it prints SKIPPED.
 */
const fs = require("fs");
const path = require("path");
const G = (() => { try { require.resolve("typescript"); return ""; } catch (e) { return "/home/claude/.npm-global/lib/node_modules/"; } })();
const ts = require(G + "typescript");
let JSDOM;
try { ({ JSDOM } = require(G + "jsdom")); } catch (e) { console.log("ui_fix_clp_concerns.js: SKIPPED — jsdom not installed"); process.exit(0); }

let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra ? "  " + extra : "")); };

const CLOCK = require(path.join(__dirname, "lib", "harness_clock.js"));
CLOCK.pinNode();

const ROOT = path.resolve(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8").replace(/\r\n?/g, "\n");
const src = html.match(/<script type="text\/babel"[^>]*>([\s\S]*?)<\/script>/)[1].replace(/^ReactDOM\.createRoot\([\s\S]*?\);\s*$/m, "");
const js = ts.transpileModule(src, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None } }).outputText;

const dom = new JSDOM(`<!doctype html><html><head></head><body><div id="root"></div></body></html>`,
                      { runScripts: "outside-only", pretendToBeVisual: true, url: "https://wayscope.test/" });
const w = dom.window;
for (const k of ["window", "document", "navigator", "localStorage", "getComputedStyle", "HTMLElement", "MouseEvent", "KeyboardEvent"]) global[k] = w[k];
w.React = require(G + "react"); w.ReactDOM = require(G + "react-dom/client");
w.fetch = () => new Promise(() => {});
w.mapboxgl = { Map: function(){ return { on(){}, remove(){}, getCanvas: () => ({ style: {} }), addControl(){}, getSource: () => null, getLayer: () => null, resize(){}, setStyle(){}, fitBounds(){} }; }, accessToken: "", NavigationControl: function(){}, ScaleControl: function(){} };
w.Chart = function(){ return { destroy(){}, update(){} }; }; w.Chart.defaults = {};
w.HTMLCanvasElement.prototype.getContext = () => null;
w.URL.createObjectURL = () => "blob:x"; w.URL.revokeObjectURL = () => {};
w.HTMLAnchorElement.prototype.click = function(){};
const act = w.React.act || require(G + "react-dom/test-utils").act;
w.IS_REACT_ACT_ENVIRONMENT = true; global.IS_REACT_ACT_ENVIRONMENT = true;
w.localStorage.setItem("modus_theme", "light");
w.eval(CLOCK.shiftSource());
w.eval(js);

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const settle = (ms) => act(async () => { await sleep(ms || 10); });
const reply = (status, body) => Promise.resolve({ ok: status >= 200 && status < 300, status,
  text: () => Promise.resolve(typeof body === "string" ? body : JSON.stringify(body)), json: () => Promise.resolve(body),
  blob: () => Promise.resolve(new w.Blob(["x"])), headers: { get: () => null } });
const press = async (b) => { await act(async () => { b.dispatchEvent(new w.MouseEvent("click", { bubbles: true })); }); await settle(10); };
const type = async (el, v) => {
  const proto = el.tagName === "TEXTAREA" ? w.HTMLTextAreaElement.prototype : w.HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v); el.dispatchEvent(new w.Event("input", { bubbles: true })); });
  await settle(5);
};
const mount = async (comp, props) => {
  const el = w.document.createElement("div"); w.document.body.appendChild(el); const r = w.ReactDOM.createRoot(el);
  await act(async () => { r.render(w.React.createElement(comp, props)); }); await settle(20);
  return { el, done: async () => { await act(async () => { r.unmount(); }); el.remove(); } };
};

// ================================================================ the reviewer's page (items 1 to 3)
async function reviewer(){
  const REVIEWER = { via: "reviewer", reviewer: true, name: "Hana Highways", group_name: "Highways client (fictional)", role: null, can_approve: false, user_id: "r1", ipts: [] };
  const LIST = { group_name: "Highways client (fictional)", scheme: "Wolds Link dualling — demo scheme",
    clps: [{ id: "c1", name: "Tilton Viaduct site", team_name: "North Team", issue_no: 3, sent_at: "2026-10-31T09:00:00Z", sent_by: "Pat Planner", state: "waiting", tasks_open: 0 }] };
  const ONE = { id: "c1", name: "Tilton Viaduct site", team_name: "North Team", group_name: "Highways client (fictional)", can_decide: true,
    latest: { no: 3, sent_at: "2026-10-31T09:00:00Z", sent_by: "Pat Planner", note: null, state: "waiting" },
    issues: [{ no: 3, sent_at: "2026-10-31T09:00:00Z", sent_by: "Pat Planner", decisions: [] },
             { no: 2, sent_at: "2026-10-20T09:00:00Z", sent_by: "Pat Planner", at: "2026-10-22T09:00:00Z",
               decisions: [{ decision: "returned", word: "Returned", by: "Hana Highways", words: "Add the Saturday hours" }] },
             { no: 1, sent_at: "2026-10-10T09:00:00Z", sent_by: "Pat Planner", at: "2026-10-12T09:00:00Z",
               decisions: [{ decision: "accepted", word: "Accepted", by: "Sam Example" }] }],
    thread: [], tasks: [], for_options: [], task_counts: { ours: 0, theirs: 0 } };
  w.fetch = (url) => {
    const u = String(url);
    if (/\/api\/review\/clps$/.test(u)) return reply(200, LIST);
    if (/\/api\/review\/clps\/c1$/.test(u)) return reply(200, ONE);
    return new Promise(() => {});
  };
  const m = await mount(w.ReviewPage, { role: REVIEWER });
  await press(m.el.querySelector('[data-review-row="c1"] button.row-open'));
  const ret = m.el.querySelector("[data-review-return]");
  ok("🔴 1. 'Return with comments…' carries no status colour (a plain secondary button, no inline colour)",
     !!ret && ret.className === "btn-sec" && !ret.getAttribute("style"), ret ? String(ret.getAttribute("style")) : "no button");
  ok("1. ...and red is still nowhere on the decision card's buttons", ![...m.el.querySelectorAll("[data-review-decision] button")].some(b => /bad-text|--red/.test(b.getAttribute("style") || "")));
  const hist = m.el.querySelector("[data-review-history]");
  const st = (k) => hist.querySelector(`[data-review-history-st="${k}"]`);
  const shape = (k) => { const s = st(k) && st(k).querySelector(".row-st"); return s ? s.getAttribute("data-row-status") : null; };
  ok("🔴 2. History: Waiting is the status form with the neutral ring (it was grey words, not a warning) and the word",
     shape("waiting") === "none" && st("waiting").querySelector(".row-st").textContent === "Waiting", st("waiting") ? st("waiting").outerHTML : "none");
  ok("🔴 2. History: Returned is the status form with the bad shape (a square), the reviewer's words after it",
     shape("returned") === "bad" && st("returned").querySelector(".row-st").textContent === "Returned by Hana Highways"
     && st("returned").textContent === "Returned by Hana Highways: “Add the Saturday hours”");
  ok("🔴 2. History: Accepted is the status form with the ok shape (a dot)",
     shape("accepted") === "ok" && st("accepted").textContent === "Accepted by Sam Example");
  ok("2. ...and no History line is coloured words alone any more",
     ![...hist.querySelectorAll("span[style]")].some(s => /ok-text|bad-text/.test(s.getAttribute("style"))));
  ok("2. a status in the History wraps in its cell (CSS)", /\[data-review-history\] \.row-st\{white-space:normal;\}/.test(html));
  const notes = m.el.querySelector("[data-review-notes]");
  ok("🔴 3. the notes say 'Your group and the contractor's planners and admins.' (no possessive on the scheme's bracket)",
     /Your group and the contractor's planners and admins\./.test(notes.textContent) && !/\(demo\)'s/.test(m.el.textContent), notes.textContent.slice(0, 120));
  await m.done();
}

// ================================================================ the CLP row menu (item 4, Q-F21)
async function clpMenu(){
  const FIELDS = [{ key: "postcode", label: "Postcode" }];
  const row = (id, team, team_name, status, extra) => ({ id, name: "Tilton Viaduct site", auto: true, saved: false,
    location_ids: [id.slice(5, 9)], places: [], types: ["site"], team, team_name, impact: "higher", cover: {}, cover_typed: 1, cover_total: 1,
    status, status_word: { draft: "Draft", approved: "Approved" }[status], busiest_month: 7, busiest_label: "Apr 2027",
    issues: 0, last_issue: null, next_issue: 1, tasks: { open: 0, overdue: 0, next_due: null, notes: 0, done: 0, mine_open: 0 }, ...(extra || {}) });
  const ALL = [row("auto-L019-all", null, null, "approved", { issues: 2, last_issue: { no: 2, date: "2026-10-25", by: "Pat Planner" }, next_issue: 3 }),
               row("auto-L020-all", null, null, "draft")];
  const calls = [];
  w.fetch = (url, o) => {
    const u = String(url), method = (o && o.method) || "GET"; calls.push({ u, method });
    if (u === "/api/clp/documents" && method === "GET") return reply(200, { cover_fields: FIELDS, places: [], teams: [], statuses: [],
      clps: ALL, can_approve: true, team: null, team_name: null, review_groups: false });
    if (u === "/api/clp/plan-changed") return reply(200, { changed: {} });
    if (/\.docx$/.test(u)) return reply(200, "x");
    return new Promise(() => {});
  };
  const PLANNER = { role: "planner", label: "Planner", ipt: null, can_approve: true, ipt_locked: false, ipt_required: true, demo: false, ipts: ["IPT1"] };
  const m = await mount(w.ClpPage, { access: PLANNER });
  const items = (id) => [...m.el.querySelector(`[data-clp-row="${id}"] details.row-menu .row-menu-list`).children].map(x => x.tagName === "HR" ? "|" : x.textContent);
  const a = items("auto-L019-all");
  ok("🔴 4. an issued CLP's ⋯: 'Download draft' first, then 'Download Issue 2 (Word)' (the latest issue), then Notes and tasks",
     a[0] === "Download draft" && a[1] === "Download Issue 2 (Word)" && /^Notes and tasks/.test(a[2]), a.join(" · "));
  ok("4. ...and it reads only: it sits above the line, before anything that writes", a.indexOf("|") > a.indexOf("Download Issue 2 (Word)"));
  const b = items("auto-L020-all");
  ok("4. a CLP with no issue has no issue item (Download draft, then Notes and tasks)",
     b[0] === "Download draft" && /^Notes and tasks/.test(b[1]) && !b.some(x => /^Download Issue/.test(x)), b.join(" · "));
  await press(m.el.querySelector('[data-clp-row="auto-L019-all"] [data-clp-issue-dl]'));
  ok("🔴 4. pressing it downloads the kept file of Issue 2 (the same read as Document history's Download)",
     calls.some(c => c.u === "/api/clp/documents/auto-L019-all/issues/2.docx" && c.method === "GET"), calls.map(c => c.u).join(" "));
  await m.done();
}

// ================================================================ Concerns (items 5 to 7)
async function concerns(){
  const C = (id, extra) => ({ id, received_at: "2026-11-25T08:31:00Z", source: "map", source_text: "the public map", source_how: "from the public map",
    kind: "mud", kind_text: "Mud or debris on the road", happened_on: "2026-11-24", happened_time: null, lat: null, lon: null, route_id: null,
    area_name: null, words: "Mud on the road", registration: null, wants_reply: true, name: "A Resident", email: "a@example.test", phone: null,
    status: "new", first_reply_at: null, closed_at: null, outcome: null, outcome_text: null, first_reply_days: null, close_days: null,
    waiting_days: 1, late: false, personal_deleted_at: null, contact_deleted_at: null, history: [{ at: "2026-11-25T08:31:00Z", by: null, what: "received" }], fictional: true, ...(extra || {}) });
  const C1 = C("C-0001");
  const C2 = C("C-0002", { source: "person", source_text: "in person", source_how: "in person", status: "answered", first_reply_days: 0.8,
    first_reply_at: "2026-11-26T10:00:00Z", history: [{ at: "2026-11-25T08:31:00Z", by: "Pat Planner", what: "added in person" }] });
  const BY = { "C-0001": C1, "C-0002": C2 };
  w.fetch = (url) => {
    const u = String(url);
    if (/\/api\/concerns\?/.test(u)) return reply(200, { concerns: [C1, C2], kinds: { mud: "Mud or debris on the road" }, outcomes: { fixed: "Put right" },
      settings: { on: true }, routes: [], new: 1 });
    const one = u.match(/\/api\/concerns\/(C-\d+)$/);
    if (one) return reply(200, BY[one[1]]);
    return new Promise(() => {});
  };
  const m = await mount(w.ConcernsPage, {});
  const addBtn = () => m.el.querySelector("[data-concern-add]");
  const words = () => m.el.querySelector("#cn-add-words");
  const openRow = async (id) => { await press(m.el.querySelector(`[data-concern-row="${id}"] button.row-open`)); await settle(20); };

  // F7
  const th = [...m.el.querySelectorAll("[data-concerns-table] thead th")].map(x => x.textContent);
  ok("🔴 6. F7: the list's column reads 'First reply (working days)', the unit the figure is in", th.includes("First reply (working days)"), th.join("|"));
  ok("6. ...the cell keeps its figure ('0.8 days')", /0\.8 days/.test(m.el.querySelector('[data-concern-row="C-0002"]').textContent));

  // F1b: + Add a concern on an open form keeps the words
  await press(addBtn());
  await type(words(), "Lorry on the verge at Tilton");
  await press(addBtn());
  ok("🔴 5. F1b: '+ Add a concern' with the form open does not reset it (the typed words stay)",
     !!words() && words().value === "Lorry on the verge at Tilton", words() ? words().value : "form gone");
  ok("5. ...and the focus goes to the open form's heading", w.document.activeElement === m.el.querySelector("[data-concern-editor] h2"));
  // opening a concern while a new one is half typed keeps it aside
  await openRow("C-0001");
  ok("5. opening a concern shows that concern (the form steps aside, as before)",
     !!m.el.querySelector('[data-concern-detail="C-0001"]') && !m.el.querySelector("[data-concern-editor]"));
  const rep = () => m.el.querySelector("#cn-reply");
  await type(rep(), "Called back, sweeper sent");
  // + Add a concern brings the half-typed concern back
  await press(addBtn());
  ok("🔴 5. F1b: '+ Add a concern' after opening a concern brings back the half-typed new concern",
     !!words() && words().value === "Lorry on the verge at Tilton", words() ? words().value : "form gone");
  // opening C-0001 again brings its half-typed reply back
  await openRow("C-0001");
  ok("🔴 5. F1b: opening the concern again brings back its half-typed reply",
     !!rep() && rep().value === "Called back, sweeper sent", rep() ? rep().value : "no reply box");
  // another concern's reply box starts empty (a draft is per concern)
  await openRow("C-0002");
  ok("5. another concern's reply box starts empty (one draft a concern)", !rep() || rep().value === "");
  await openRow("C-0001");
  ok("5. ...and C-0001's draft is still there", !!rep() && rep().value === "Called back, sweeper sent");
  // Close the panel keeps the reply too
  await press([...m.el.querySelectorAll("button")].find(b => b.textContent === "Close the panel"));
  await openRow("C-0001");
  ok("5. 'Close the panel' keeps the half-typed reply", !!rep() && rep().value === "Called back, sweeper sent");
  // Cancel empties the new concern's draft on purpose
  await press(addBtn());
  await press([...m.el.querySelector("[data-concern-editor]").querySelectorAll("button")].find(b => b.textContent === "Cancel"));
  await press(addBtn());
  ok("5. Cancel on the form empties it: the next '+ Add a concern' opens a blank form", !!words() && words().value === "");
  // L1
  await openRow("C-0002");
  const det = m.el.querySelector('[data-concern-detail="C-0002"]');
  ok("🔴 7. L1: an In person concern reads 'Received … in person.' (never 'by in person')",
     !!det && /Received [^.]*\d in person\./.test(det.textContent) && !/by in person/.test(det.textContent), det ? det.textContent.slice(0, 200) : "none");
  ok("7. ...its history line reads 'added in person'", /added in person/.test(det.querySelector("[data-concern-history]").textContent) && !/added from/.test(det.textContent));
  await openRow("C-0001");
  ok("7. a concern from the map reads 'Received … from the public map.'",
     /Received [^.]*\d from the public map\./.test(m.el.querySelector('[data-concern-detail="C-0001"]').textContent));
  await m.done();
}

(async () => {
  for (const [name, fn] of [["REVIEW", reviewer], ["CLP MENU", clpMenu], ["CONCERNS", concerns]]) {
    try { await fn(); } catch (e) { fail.push(`${name}: threw ${e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : e}`); }
  }
  console.log(`ui_fix_clp_concerns.js: ${pass} passed, ${fail.length} failed`);
  if (fail.length) { fail.forEach(f => console.log("  FAIL: " + f)); process.exit(1); }
  process.exit(0);
})();
