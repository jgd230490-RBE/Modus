/*
 * Frontend assertions for the Phase 2 changes.
 *
 * There is no build step -- index.html is React via CDN with in-browser Babel -- so this
 * pulls the <script type="text/babel"> block out of the file, parses it as TSX with the
 * global TypeScript compiler, and then asserts at SOURCE level.
 *
 * Source-level assertions are the point, not a shortcut. useEffect does not run under
 * renderToStaticMarkup, so the only way to prove that a fetch was rewired or a retired
 * control is really gone is to assert against the source. That has caught dangling UI
 * text more than once.
 *
 * NOT covered: anything requiring a browser. Mapbox, Chart.js rendering, actual fetch
 * behaviour, and whether the new pickers look right are unverified here.
 *
 * Run:  node backend/tests/parse_frontend.js
 */
const fs = require("fs");
const path = require("path");
// 29 Sep 2026: resolve the global packages through NODE_PATH or a node_modules on the
// path first (CI, Codespace, any sandbox); the old sandbox's fixed folder is the fallback.
const G = (() => { try { require.resolve("typescript"); return ""; } catch (e) { return "/home/claude/.npm-global/lib/node_modules/"; } })();
const ts = require(G + "typescript");

const ROOT = path.resolve(__dirname, "..", "..");
const FILE = path.join(ROOT, "frontend", "index.html");
// 13 Oct 2026 (W4): the technical guide, where the passages the screens no longer carry now live
const TECH = path.join(ROOT, "frontend", "help", "technical", "index.html");
const _tg = fs.existsSync(TECH) ? fs.readFileSync(TECH, "utf8").replace(/\r\n?/g, "\n") : "";
// 27 Oct 2026 (the final UI pass): the user guide, where the screens' longer sentences went
const _ug27 = (() => { const p = path.join(ROOT, "frontend", "help", "index.html"); return fs.existsSync(p) ? fs.readFileSync(p, "utf8").replace(/\r\n?/g, "\n") : ""; })();
const html = fs.readFileSync(FILE, "utf8").replace(/\r\n?/g, "\n");   // 9 Oct 2026: a Windows checkout (core.autocrlf) hands us CRLF; the regexes expect LF

let pass = 0;
const fail = [];
function ok(label, cond, extra) {
  if (cond) pass++;
  else fail.push(label + (extra ? "  " + extra : ""));
}

// ---- extract the babel block -------------------------------------------------
const m = html.match(/<script type="text\/babel"[^>]*>([\s\S]*?)<\/script>/);
ok("the babel script block is present", !!m);
const src = m ? m[1] : "";

// ---- 1. it must still parse --------------------------------------------------
const sf = ts.createSourceFile("index.tsx", src, ts.ScriptTarget.Latest, true,
  ts.ScriptKind.TSX);
const diags = sf.parseDiagnostics || [];
ok("JSX parses with no syntax errors", diags.length === 0,
  diags.slice(0, 3).map(d => {
    const p = sf.getLineAndCharacterOfPosition(d.start);
    return `line ${p.line + 1}: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`;
  }).join(" | "));

// and it must survive a real transpile, which catches things parse alone does not
let emitted = "";
try {
  emitted = ts.transpileModule(src, {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2019 },
  }).outputText;
  ok("JSX transpiles to runnable JS", emitted.length > 1000);
} catch (e) {
  ok("JSX transpiles to runnable JS", false, e.message);
}
// 🔴 09 Sep night: the page shipped with TWO `function Kpi` declarations. TypeScript's
// transpile and `new Function()` (sloppy mode) both accept a redeclared function; the
// browser's Babel does not, and the app rendered a blank white page. Every top-level
// name must be declared exactly once.
const _decls = [...src.matchAll(/^(?:function|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)].map(m => m[1]);
const _dups = _decls.filter((n, i) => _decls.indexOf(n) !== i);
ok("🔴 no top-level name is declared twice (Babel refuses it; the harness alone did not)",
  _dups.length === 0, "duplicates: " + [...new Set(_dups)].join(", "));
// and, when @babel/standalone is on this machine, compile exactly as the browser does
const _babelPaths = ["/tmp/babelcheck/node_modules/@babel/standalone/babel.min.js",
                     "/tmp/shot/node_modules/@babel/standalone/babel.min.js"];
const _babel = _babelPaths.find(p => fs.existsSync(p));
if (_babel) {
  try {
    const Babel = require(_babel);
    const out = Babel.transform(src, { presets: ["react"], filename: "index.html" });
    ok("⭐ @babel/standalone compiles the page the way the browser does", out.code.length > 1000);
  } catch (e) {
    ok("⭐ @babel/standalone compiles the page the way the browser does", false, e.message.split("\n")[0]);
  }
} else {
  ok("(@babel/standalone not installed here — the browser-compile check did not run; `npm i @babel/standalone@7.24.7` in /tmp/babelcheck to enable it)", true);
}
try {
  new Function(emitted.replace(/^import .*$/gm, ""));
  ok("transpiled output is syntactically valid JS", true);
} catch (e) {
  ok("transpiled output is syntactically valid JS", false, e.message);
}

// ---- 2. the dashboard no longer computes its own cycle time ------------------
// 11 Sep: the Dashboard reads /api/costing/lines — the Look-ahead's functions — and
// derives NOTHING. The analysis-batch read and the client arithmetic are gone with it.
const _dbBody = src.slice(src.indexOf("function Dashboard("), src.indexOf("function DashboardToday("));
ok("🔴 the dashboard reads /costing/lines and no longer the analysis batch or the raw forecasts",
  _dbBody.includes("fetch(`${API}/costing/lines?status=All`)") && !_dbBody.includes("/routes/analysis-batch") && !_dbBody.includes("`${API}/forecasts`"));
ok("the flat-speed cycle formula is gone",
  !src.includes("round/P.avg_haul_speed_kmh") &&
  !src.includes("round / P.avg_haul_speed_kmh"));
ok("no local cycleH is computed from avg_haul_speed_kmh",
  !/cycleH\s*=\s*[^;]*avg_haul_speed_kmh/.test(src));
ok("cycle time is read from the server row (cycle_min), never computed here",
  _dbBody.includes("cycleH: (r.cycle_min != null ? r.cycle_min / 60 : null)") && !_dbBody.includes("avg_haul_speed") && !_dbBody.includes("load_minutes"));
ok("an unbaked route renders 'not baked' rather than a number",
  src.includes("not baked"));
ok("distance falls back to null, not 0",
  !src.includes("route.distance_km || 0"));
// 13 Oct 2026 (W3, narrowed): the same count in plain words ("forecast months have a route", "leave out … not routed yet");
// the routing detail is in the coverage info box and the technical guide (T2)
ok("the dashboard says how many forecast months the km / CO₂e / fair totals exclude, in the header",
  _dbBody.includes("plan lines have a route") && _dbBody.includes("leave out the {D.lines - D.baked} not routed yet") && _dbBody.includes("Not routed yet for this lorry")
  && _dbBody.includes('<InfoTip id="dash.coverage" />'));
ok("🔴 fleet size is the SERVER's `vehicles` (a monthly peak of it), never demand ÷ capacity here",
  _dbBody.includes("a.peakVeh = Math.max(a.peakVeh || 0, r.vehicles)") && !_dbBody.includes("peakPerDay / a.capacityPerDay")
  && !_dbBody.includes("/ payload(") && !_dbBody.includes("emisFactor(") && !_dbBody.includes("toTonnes("));
// 13 Oct 2026 (W3, narrowed): the method paragraph left the screen (inventory §1 rows 1-3): the read and the formulas are in the
// technical guide, each figure's method in its info box, and the footer links there
ok("the footnote's read and formulas live in the technical guide; the footer keeps one line and links to it",
  !_dbBody.includes("<code>/api/costing/lines</code>") && _dbBody.includes('TECH_URL("t1-figures")') && _tg.includes("<code>GET /api/costing/lines</code>")
  && _tg.includes("rounded up per line-month") && _dbBody.includes("Planning estimates and typed actuals — no live tracking."));

// ---- 3. per-line model -------------------------------------------------------
ok("dashboard rows are keyed per line, not per route",
  _dbBody.includes("`${r.route_id}|${r.discipline || \"\"}|${r.section_id || \"\"}`"));
// 13 Oct 2026 (W6, narrowed): the discipline is a chip on the route row and a "Sort by" choice, no longer its own column
ok("dashboard shows a discipline column", src.includes('["discipline", "Discipline"]') && src.includes("r.discipline || null]}"));
ok("matrix posts a discipline", /discipline\s*:/.test(src));
ok("matrix posts a section_id", /section_id\s*:/.test(src));

// ---- 4. the two-vehicle split UI is really gone ------------------------------
// Comments are stripped first. The file now EXPLAINS why the split was removed, and a
// raw substring check would match the explanation and report the code as still present.
const code = src
  .split("\n")
  .map(l => l.replace(/\/\/.*$/, ""))
  .join("\n")
  .replace(/\/\*[\s\S]*?\*\//g, "");

for (const gone of [
  ["vehicle_type_2", "vehicle_type_2 no longer read or sent"],
  ["split_pct", "split_pct no longer read or sent"],
  ["setUseTwo", "the 'split across a second vehicle' state is gone"],
  ["useTwo", "no useTwo branching survives"],
  ["setVehicle2", "the second-vehicle state is gone"],
  ["Split the load across a second vehicle", "its checkbox label is gone"],
  ["1 / (s / p1", "the blended-payload maths is gone"],
  ["Vehicle 2", "the Vehicle 2 picker is gone"],
  ["blended ${effPayload", "the 'blended t/load' readout is gone"],
]) {
  ok(gone[1], !code.includes(gone[0]));
}
ok("effective payload is now simply the vehicle's own payload",
  /const effPayload\s*=\s*payload\(factors,\s*vehicle\)/.test(code));

// the delete/withdraw paths must be line-scoped too, or one discipline's withdrawal
// takes another's forecast with it
ok("withdraw sends the line keys",
  code.includes("discipline: g.discipline") && code.includes("section_id: g.sectionId"));
// ⚠️ CHANGED 2026-09-01. This asserted `[r.route_id, year, disc, sect]` — per line AND
// year. The multi-year save lets one line span several years, and that key splits it
// into a 2026 row and a 2027 row that read as two separate forecasts. The year came OUT
// of the key; discipline and section stay in it, which is the half this assertion has
// always really been protecting.
ok("my-submissions groups per line, across every year the line covers",
  code.includes('[r.route_id, disc, sect].join("|")')
  && !/\[r\.route_id,\s*year,/.test(code));
ok("edit carries the line keys back into the matrix",
  code.includes("editTarget.discipline") && code.includes("editTarget.sectionId"));

// ---- 4b. Task A — the planning vehicles lead the picker --------------------------
// (the four EU-named ones until 11 Oct 2026; the tenant's own lead list since — UK trade names in the seed)
ok("the matrix reads planning_vehicles off /api/meta",
  code.includes("planning_vehicles"));
ok("...and defaults it to [] so an older meta payload still renders one flat list",
  /planning_vehicles\s*=\s*\[\]/.test(code));
ok("the picker groups planning vehicles above the rest",
  code.includes('<optgroup label="Planning vehicles">')
  && code.includes('<optgroup label="Other vehicles">'));
ok("the legacy group is the complement, not a second hard-coded list",
  /legacyVehicles\s*=\s*useMemo\(\s*\(\)\s*=>\s*vehicles\.filter/.test(code));
// one <option> renderer, shared: two copies of the disabled rule would drift
ok("both groups render through one shared option builder",
  /function vehOption\(/.test(code)
  && (code.match(/vehOption\(v, suggestedVehicles, vehicle\)/g) || []).length >= 3);
ok("a vehicle outside the material's list is still visible, just disabled",
  code.includes("not used for this material"));
ok("...and the currently-selected vehicle is never disabled",
  /disabled=\{!fits && v !== current\}/.test(code));

// ---- 4b2. 2026-09-02 — one vehicle, three labels -------------------------------
// NARROWED 11 Oct 2026 (EU vehicles removed): VEH_LANGS still NAMES the three label slots (a document saved
// before then carries labels.eu and keeps that option), but which are OFFERED is the server's list, VEH.langs.
ok("there is a label language toggle with exactly EN / EU / EE",
  /const VEH_LANGS = \[\["en", "English"\], \["eu", "European"\], \["ee", "Estonian"\]\]/.test(code));
// REVERSED 11 Oct 2026 (EU vehicles removed): the default is English (it was European), and the offered list
// starts as English alone until /api/meta answers.
ok("the default is English, offering English alone until /api/meta answers",
  /const VEH = \{ lang: "en", langs: \["en"\], labels: \{\}, fallbacks: \{\} \};/.test(code) && !/const VEH = \{ lang: "eu"/.test(code));
ok("11 Oct 2026: the offered languages come off /api/meta (vehicle_labels.langs), English if it sends none",
  code.includes('VEH.langs = (Array.isArray(vl.langs) && vl.langs.length) ? vl.langs : ["en"];'));
ok("labels come off /api/meta, not a second list in the client",
  code.includes("m.vehicle_labels") && code.includes("VEH.labels = vl.labels"));
// 12 Oct 2026 (map review D31): /api/meta answers two shapes — routes, teams and sections only to a code or a staff
// cookie. The mount fetch runs before a fresh sign-in, so the app fetches again once `role` is set, unless the mount
// fetch already carried a code (a resume).
// NARROWED 12 Oct 2026 (the review and fix pass): the "already staff" flag is set from the ANSWER's shape (m.scope),
// never from whether a code was stored — a stale stored code got the public shape, and the re-fetch after a fresh
// sign-in was then skipped (no routes, no teams in the portal). Only the latest fetch's answer is applied.
ok("D31: /api/meta is loaded through one function, on mount and again after a sign-in, unless the answer already was the staff shape",
  /const loadMeta = \(\) => \{\s*\n\s*const seq = \+\+metaSeq\.current;\s*\n\s*return fetch\(`\$\{API\}\/meta`\)\.then\(r => r\.json\(\)\)\.then\(m => \{\s*\n\s*if\(seq !== metaSeq\.current\) return;\s*\n\s*metaHadCode\.current = !!\(m && m\.scope === "staff"\);/.test(code)
  && !/metaHadCode\.current = !!ACCESS\.code/.test(code)
  && /\.catch\(\(\) => \{ if\(seq === metaSeq\.current\) setMetaErr\(true\); \}\);/.test(code)
  && /useEffect\(\(\) => \{ loadMeta\(\); \}, \[\]\);/.test(code)
  && /useEffect\(\(\) => \{ if\(role && !metaHadCode\.current\) loadMeta\(\); \}, \[role\]\);/.test(code)
  && (code.match(/fetch\(`\$\{API\}\/meta`\)/g) || []).length === 1);
// 12 Oct 2026 (the review and fix pass): Sign out asks the server to swap the 12-hour staff cookie for a map-only one
// (gate.downgrade_kwargs) — clearing the tab's code alone left the staff surface open to the next person at the machine
// NARROWED 14 Oct 2026 (G3): Sign out posts /api/auth/signout, which does what gate-signout?keep=map did (the staff
// cookie becomes a map cookie) AND ends a login's session on the server; gate-signout still answers (test_gate)
ok("Sign out POSTs /api/auth/signout and forgets the staff shape, so the next sign-in fetches /api/meta again",
  /const signOut = \(\) => \{[\s\S]{0,900}fetch\(`\$\{API\}\/auth\/signout`, \{ method: "POST" \}\)\.catch\(\(\) => \{\}\);\s*\n\s*metaHadCode\.current = false;/.test(code)
  && /const signOut = \(\) => \{[\s\S]{0,300}authHint\(false\);/.test(code));
// ⭐ THE INVARIANT. The <option value> is the canonical id; only the text changes.
ok("⭐ the picker's option VALUE is the canonical id, the text is the label",
  /<option key=\{v\} value=\{v\} disabled=[\s\S]{0,160}\{vehLabel\(v\)\}/.test(code));
// NARROWED 11 Oct 2026 (EU vehicles removed): English is the default, and an id IS a name in English (and in the
// European slot, as before), so only another language's fallback is starred — no star under English now.
ok("a fallback slot is marked, not passed off as a translation",
  /vehIsFallback\(v\) && !\["en", "eu"\]\.includes\(VEH\.lang\) \? " \*"/.test(code)
  && !/vehIsFallback\(v\) && VEH\.lang !== "eu" \? " \*"/.test(code));
// NARROWED 14 Oct 2026 (civils materials): the fallback is the id through the word rule ("Truck mixer …" reads
// "Concrete mixer …"; every other id unchanged), and a label equal to its id passes the rule too
ok("vehLabel falls back to the id itself, through the word rule",
  code.includes('const vehLabel = (v, lang) => { const l = (VEH.labels[v] || {})[lang || VEH.lang]; return (l && l !== v) ? l : vehWord(v || ""); };')
  && /const vehWord = \(v\) => String\(v == null \? "" : v\)\.replace\(\/\^\\s\*truck\\s\+mixer\\b\/i, "Concrete mixer"\);/.test(code));
ok("the save still posts the stored id", code.includes("vehicle_type: vehicle,"));
// 13 Oct 2026 (W6, narrowed): the Forecasts vehicle is in the row's details: the label, and the stored name beside it when they differ
// REVERSED 14 Oct 2026 (civils materials): the stored id never reaches a screen; "full name" is the full NAME, shown when
// the short form (the name without Artic/Rigid) differs from it
// REVERSED 1 Dec 2026 (L4 finding 5): on Forecasts the Vehicle row already IS the full name, so its "Vehicle, full name"
// row could only repeat it: one Vehicle row there (the other pages, whose first row is the short form, keep theirs)
ok("tables show the label (never the stored id); Forecasts names its vehicle once",
  code.includes('<RdItem t="Vehicle">{vehLabel(g.vehicle)}</RdItem>') && !code.includes('<RdItem t="Vehicle, full name">{g.vehicle && vehShort(g.vehicle) !== vehLabel(g.vehicle) ? vehLabel(g.vehicle) : null}</RdItem>')
  && !code.includes('g.vehicle !== vehLabel(g.vehicle) ? g.vehicle : null'));
// NARROWED (G2): the header still carries the control, but offers the local-language
// option only to a tenant whose country it is local to.
ok("the header carries the control", /VEH_LANGS\.filter\(\(\[k\]\) => vehLangShown\(k\)\)\.map\(\(\[k, l\]\) =>/.test(code));
// 11 Oct 2026: ...but only when there is a CHOICE — one offered language draws no buttons (the GB demo showed a
// lone "English" button until then)
// NARROWED 31 Oct 2026 (task 4a, PR 3c): never for a client reviewer (the review page names no vehicle)
ok("11 Oct 2026: the header draws the vehicle-name buttons only when more than one language is shown",
  /\{role\.via !== "reviewer" && VEH_LANGS\.filter\(\(\[k\]\) => vehLangShown\(k\)\)\.length > 1 && \(\s*<span className="hidden md:inline-flex rounded-md overflow-hidden hdr-seg/.test(code));
// NARROWED (H1, 29 Sep): EN always; EE only for an Estonian tenant; EU for everyone EXCEPT a
// British tenant, whose EU-named vehicles are hidden, so the option would label nothing.
// NARROWED 11 Oct 2026 (EU vehicles removed): both country rules stand, AND a language is shown only when the
// server offers it (a vehicle the tenant is offered carries it). REVERSED in its second half: a stored or default
// language that is not shown falls back to ENGLISH (it fell back to "eu", which GB is not shown either).
ok("G2/H1: the Estonian label option is shown to an Estonian tenant only, the EU option not to a British one, each only when offered, and a stored language not shown falls back to English",
  /const vehLangShown = \(k\) => k === "en" \|\| \(\(VEH\.langs \|\| \[\]\)\.includes\(k\) && \(\s*\(k === "ee" && String\(TENANT\.country \|\| ""\)\.toUpperCase\(\) === "EE"\)\s*\|\| \(k === "eu" && String\(TENANT\.country \|\| ""\)\.toUpperCase\(\) !== "GB"\)\)\);/.test(code)
  && /if\(!vehLangShown\(VEH\.lang\)\)\{ VEH\.lang = "en"; setVehLangState\("en"\); \}/.test(code)
  && !/VEH\.lang = "eu"; setVehLangState\("eu"\)/.test(code));
// 11 Oct 2026: the fallback runs whether or not /api/meta sent a tenant block (it sat inside `if(tn)` until then)
ok("11 Oct 2026: the English fallback sits after the tenant block, not inside it",
  /catch\(e\)\{\} \}\n\s*\/\/ 11 Oct 2026: a stored or default label language[^\n]*\n[^\n]*\n\s*if\(!vehLangShown\(VEH\.lang\)\)\{ VEH\.lang = "en"/.test(src));
// 11 Oct 2026 (EU vehicles removed): the Config page's Planning tick keeps the list's ORDER (its first name is
// the payload fallback) and appends a newly ticked vehicle; it rebuilt the list in file order until then
ok("11 Oct 2026: Config → Vehicles' Planning tick keeps the planning list's order and appends a new tick",
  code.includes("const kept = (d.planning_vehicles || []).filter(x => d.vehicles[x] && d.vehicles[x].planning_vehicle); d.planning_vehicles = [...kept, ...Object.keys(d.vehicles).filter(x => !x.startsWith(\"_\") && d.vehicles[x].planning_vehicle && !kept.includes(x))];")
  && !code.includes("d.planning_vehicles = Object.keys(d.vehicles).filter("));
// NARROWED 11 Oct 2026 (review): the label said "(shown only when offered)"; the column now follows the country alone
// NARROWED 14 Oct 2026 (civils materials): the placeholder is the id through the word rule (vehWord), never "Truck mixer"
ok("11 Oct 2026: Config → Vehicles' Estonian column (an Estonian tenant's) shows the id (word rule applied) as its placeholder, not 'falls back to EU'",
  !src.includes('placeholder="falls back to EU"') && code.includes('value={lab.ee || ""} placeholder={vehWord(k)}'));
// 11 Oct 2026 (review): gated on what the server OFFERS, the column needed an Estonian name to exist before one could
// be typed — on the new seed (English names only) an Estonian organisation never saw it. The column follows the
// country rule alone; the header's buttons still need a choice (vehLangShown, above).
ok("11 Oct 2026 (review): ⭐ the Config Estonian column is gated on the COUNTRY alone (vehLangEditable), not on the offered languages",
  code.includes('const vehLangEditable = (k) => k === "en" || (k === "ee" && String(TENANT.country || "").toUpperCase() === "EE");')
  && !/const vehLangEditable = [^\n]*VEH\.langs/.test(code)
  // NARROWED 9 Nov 2026 (UI critique card 10): + a planner's read-only page leaves the English (typing) column out
  // NARROWED 1 Dec 2026 (L4 T33, T26 card 2, Q-F10): no English column for anyone: an editor types the name in the first column
  && code.includes('.filter(h => (h !== "Estonian" || vehLangEditable("ee")) && h !== "English")')
  // NARROWED 10 Nov 2026 (wave 4, card 7): + the tablet card's class and label on the Estonian box's cell
  && code.includes('{vehLangEditable("ee") && <td className="min-w-[190px] cfg-veh-wide" data-label="Estonian name"><input className={inp} value={lab.ee || ""}')
  && !code.includes('vehLangShown("ee")'));
// 11 Oct 2026: ⭐ the four EU type-approval vehicles are gone from the app's source — no name, no code, no 'aliases'
// note (only those entries carried aliases), and no comment that describes them as present
ok("11 Oct 2026: ⭐ the staff app names none of the four EU type-approval vehicles or their codes",
  !["N3 lorry", "N3 tractor", "TPMLM", "O4 semi", "O4 tipping", "V07", "V10", "V11", "V12", "EU-named", "EU N-category", "four EU"].some(t => src.includes(t))
  && !src.includes("Routing dimensions and aliases"), ["N3 lorry", "V07", "V12", "EU-named", "EU N-category", "four EU"].filter(t => src.includes(t)).join(", "));
ok("H1: the pickers hide the tenant's hidden vehicles (its country's set) but keep a current value visible",
  /const HIDDEN_VEHICLES = \[\];/.test(code) && /const vehShown = \(v, keep\) => !HIDDEN_VEHICLES\.includes\(v\) \|\| v === keep;/.test(code)
  && /HIDDEN_VEHICLES\.length = 0; \(m && m\.hidden_vehicles \|\| \[\]\)\.forEach\(v => HIDDEN_VEHICLES\.push\(v\)\);/.test(code)
  && (code.match(/\.filter\(v => vehShown\(v/g) || []).length >= 5);
ok("H1: the basemap list is by country — the Estonian orthophoto for EE only, 'Aerial' wording for GB",
  /function basemapsFor\(country\)/.test(code) && /val !== "maaamet-ortho" \|\| c === "EE"/.test(code)
  && /"Satellite": "Aerial"/.test(code) && /basemapsFor\(TENANT\.country\)\.map/.test(code)   // NARROWED 28 Oct 2026 (the user: no supplier names on screens): was "Aerial (Mapbox Satellite)"
  && !/\{BASEMAPS\.map\(/.test(code));
ok("G2/29 Sep: the page title is the tenant's name · Wayscope, and plain 'Wayscope' for the default tenant",
  /document\.title = \(TENANT\.name && TENANT\.name !== "Wayscope"\) \? TENANT\.name \+ " · Wayscope" : "Wayscope"/.test(code));
// ---- 29 Sep 2026: the rebrand. The header is the lockup + a rule + the tenant's name;
// the gold bar and the "Modus · Forecasting & Route Map" caption are GONE (asserted at
// source level, the "references are gone" rule), and the default tenant is Wayscope.
ok("REBRAND: the header renders the Wayscope lockup image with alt text",
  /<img src="\/brand\/logo-header-on-dark\.svg" alt="Wayscope" className="brand-lockup" draggable="false" \/>/.test(code));
ok("REBRAND: the tenant's name sits after a rule, only when it is not the default, hidden below sm",
  /TENANT\.name && TENANT\.name !== "Wayscope" && \(/.test(code)
  && /className="brand-rule hidden sm:block"/.test(code)
  // NARROWED 5 Oct 2026: the name's colour is the header token (.hdr-muted), not text-white/70
  // NARROWED 9 Oct 2026: on a demo tenant the slot shows the placeholder, not the scheme's name
  && /className="hidden sm:block text-\[14px\] font-medium hdr-muted truncate max-w-\[36vw\]">\{TENANT\.name\}/.test(code));   // NARROWED 9 Nov 2026 (words 2): the demo shows the scheme's name too
ok("9 Oct: a DEMO tenant's header shows where a client's name goes, in plain words, and ONLY the header changes",
  // REVERSED 9 Nov 2026 (words 2, decision 1): the placeholder is gone, the header shows the tenant's name
  !/HEADER_DEMO_NAME/.test(code)
  && /document\.title = \(TENANT\.name && TENANT\.name !== "Wayscope"\) \? TENANT\.name \+ " · Wayscope" : "Wayscope"/.test(code));
ok("REBRAND: the old header is gone — no gold bar, no caption, no bold tenant-name block",
  !/Forecasting &amp; Route Map/.test(html) && !/style=\{\{background:"var\(--gold\)"\}\}/.test(code)
  && !/font-extrabold tracking-tight leading-none text-\[17px\]/.test(code));
ok("REBRAND: the default tenant is Wayscope in both the module constant and the meta fallback",
  /const TENANT = \{ name: "Wayscope",/.test(code) && /name: tn\.name \|\| "Wayscope",/.test(code));
ok("REBRAND: the word Modus appears nowhere in the staff app", !/\bModus\b/.test(html));
ok("REBRAND: the ink token is #1F2024, the brand orange tokens exist, amber stays the warning colour",
  /--navy-deep:#1F2024;/.test(html) && /--brand-orange:#FF8C14;/.test(html) && /--gold:#D97706;/.test(html)
  && !/#0F172A/i.test(html));
// 5 Oct 2026, from the live site: a hook placed after a component's early `return`
// (useTheme() in Dashboard, after "if(!data || !D) return …") raised React #310 ("rendered
// more hooks than during the previous render") once the data arrived, and the WHOLE app
// unmounted to a blank page. Neither SSR nor jsdom-with-no-data renders twice, so no
// harness saw it. This reads the rule statically, for every top-level component:
// no hook call at the component's top level after its first top-level early return.
(function hooksBeforeReturns() {
  const lines = code.split("\n");
  const bad = [];
  let fn = null, sawReturn = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const m = l.match(/^function ([A-Z]\w*)\(/);
    if (m) { fn = m[1]; sawReturn = false; continue; }
    if (!fn) continue;
    if (/^}/.test(l)) { fn = null; continue; }
    if (/^  if\s*\(.*\breturn\b/.test(l) || /^  if\s*\(.*\)\s*{\s*$/.test(l) && /^\s+return\b/.test(lines[i + 1] || "")) sawReturn = true;
    if (sawReturn && /^  (?:const|let|var)?\s*(?:\[[^\]]*\]|\w+)?\s*=?\s*use[A-Z]\w*\(/.test(l)) bad.push(`${fn} line ${i + 1}: ${l.trim().slice(0, 70)}`);
  }
  ok("🔴 no component calls a hook after its first top-level early return (React #310 — the 5 Oct blank page)", bad.length === 0, bad.join(" · "));
})();
// NARROWED 5 Oct 2026 (Appearance): the bar's background is a header token now, and the
// picker's tick is the second brand-orange use. Orange as a CONTROL colour exists only
// inside html[data-theme="dark"] — the user's decision for the dark look.
ok("REBRAND: the header bar carries the 2 px orange rule; brand orange is used twice at most (the rule, the picker's tick)",
  /\.brand-bar\{background:var\(--hdr-bg\);color:var\(--hdr-fg\);border-bottom:2px solid var\(--brand-orange\);\}/.test(html)
  && (html.match(/var\(--brand-orange\)/g) || []).length <= 2);
ok("REBRAND: the head carries the favicon links, the manifest and the ink theme-color",
  /<link rel="icon" href="\/favicon\.ico" sizes="32x32">/.test(html) && /<link rel="icon" href="\/favicon\.svg" type="image\/svg\+xml">/.test(html)
  && /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png">/.test(html) && /<link rel="manifest" href="\/site\.webmanifest">/.test(html)
  && /<meta name="theme-color" content="#1F2024">/.test(html));

// ---- 4c. Task B — the multi-year matrix ---------------------------------------
// The single-year state has to be GONE, not shadowed. A surviving setYear would be a
// second source of truth for the same window.
for (const gone of [
  ["setYear(", "the single-year setter is gone"],
  ["const [year,", "the single-year state is gone"],
  ["clearYear", "'Clear year' no longer refers to a single year's state"],
]) {
  ok(gone[1], !code.includes(gone[0]));
}
ok("the matrix carries a From year and a To year",
  /const \[fromYear, setFromYear\]/.test(code) && /const \[toYear, setToYear\]/.test(code));
ok("both come from months.years", code.includes("yearsAvail.map(y =>"));
ok("⭐ the To list only offers years at or after From",
  code.includes("yearsAvail.filter(y => y >= fromYear)"));
ok("...and to >= from is enforced in state as well as in the dropdown",
  /setToYear\(t => \(t < fromYear \? fromYear : t\)\)/.test(code));
ok("the default range is the CURRENT calendar year",
  code.includes("new Date().getFullYear()"));
ok("...falling back to the first year the backend offers",
  /yearsAvail\.includes\(now\) \? now : \(yearsAvail\[0\]/.test(code));
ok("one labelled twelve-cell row is rendered per year in the range",
  code.includes("yearsInRange.map(y =>") && code.includes("MONTHS.map((mn, i) =>"));
// ⭐ absolute month_index keys. A relative 1..12 key collides across years — Jan 2026
// and Jan 2027 would both be "1" and overwrite each other in `vals`.
ok("⭐ cells are keyed by absolute month_index, not 1..12",
  code.includes("const mi = base + i + 1") && code.includes("vals[mi]")
  && !/vals\[i \+ 1\]/.test(code));
ok("the edit window is a month_index range computed from the two years",
  /const mLo = \(fromYear - months\.start_year\) \* 12 \+ 1/.test(code)
  && /const mHi = \(Math\.max\(fromYear, toYear\) - months\.start_year\) \* 12 \+ 12/.test(code));
ok("the load filters on that window", code.includes("x.month_index >= mLo && x.month_index <= mHi"));
ok("...and re-runs when either year moves",
  code.includes("[routeId, fromYear, toYear, discipline, sectionId]"));
ok("⭐ ONE bulk POST covers the whole range",
  /for\(let mi = mLo; mi <= mHi; mi\+\+\) cells\.push/.test(code)
  && (code.match(/\/forecasts\/bulk/g) || []).length === 1);
ok("totals, per-day and the seasonal check all read the same in-range list",
  (code.match(/inRange/g) || []).length >= 4);
// seasonal_restrictions.months are CALENDAR months; month_index is absolute
ok("⭐ the seasonal check folds an absolute index back to a calendar month",
  code.includes("((mi - 1) % 12) + 1"));
ok("clearing is scoped to the range, not the whole of vals",
  /for\(let mi = mLo; mi <= mHi; mi\+\+\) delete next\[mi\]/.test(code));
ok("the save message names the range", code.includes("Saved ${rangeLabel} forecast"));
// my submissions
ok("⭐ my submissions shows a year SPAN when a line covers more than one",
  code.includes("fromYear === toYear ? String(fromYear) : `${fromYear}–${toYear}`"));
ok("withdraw is scoped to the months the row actually shows, not 1..60",
  code.includes("from: String(g.minMonth), to: String(g.maxMonth)"));
ok("...and the confirmation says how many months go",
  code.includes("will be removed"));
ok("edit reopens the line on its full span",
  code.includes("year: g.fromYear, toYear: g.toYear"));
ok("...and the matrix accepts that span", code.includes("setToYear(editTarget.toYear || editTarget.year)"));

// ---- 4c2. 2026-09-02 §3 — the six per-day cards ---------------------------------
// ⭐ 2026-09-03, the human's correction: MOVEMENTS and VEHICLES are different numbers.
// A movement is one load carried one way; how many a single vehicle can make per day is
// a property of the ROUTE (the baked HERE cycle), so vehicles needed = movements/day ÷
// that figure, rounded UP. The earlier "trips == vehicles" cards are gone.
for (const card of ["Avg movements / day", "Peak movements / day", "Lorries needed (avg)", "Lorries needed (peak)"]) {
  ok(`the range strip carries '${card}'`, code.includes(`"${card}"`));
}
ok("⭐ no card claims trips equal vehicles any more",
  !code.includes("Avg vehicles / day") && !code.includes("Trips equal vehicle loads"));
ok("⭐ trips-per-vehicle-per-day comes from the route's baked cycle, the same source the dashboard uses",
  code.includes("/analysis?profile=") && /setTpv\(row && row\.trips_per_day > 0 \? row\.trips_per_day : null\)/.test(code));
ok("⭐ vehicles needed = movements ÷ trips-per-vehicle, rounded UP",
  /Math\.ceil\(movesPerDay \/ tripsPerVehicleDay\)/.test(code));
// 13 Oct 2026 (W3, narrowed): "not baked" reads "not routed"
// NARROWED 10 Nov 2026 (wave 3, finding 16): "not routed" only once the route's read has said so; "—" while it is unknown
ok("⭐ an unbaked route reads 'not routed', never a fleet size",
  code.includes('(notRouted ? "not routed" : "—") : String(fleetOf(') && code.includes("not routed yet for") && !code.includes('"not baked" : String(fleetOf('));
ok("the dashboard's fleet column is the server's model (costlines.vehicles), read not recomputed", _dbBody.includes("r.vehicles") && !code.includes("Math.ceil(peakPerDay / a.capacityPerDay)"));
// NARROWED 29 Oct 2026 (3b-2): m³ of concrete (Reinforcement) also reads "m³"
ok("...and avg / peak material in the CHOSEN unit",
  code.includes('`Avg ${unit === "m3" || conc ? "m³"') && code.includes('`Peak ${unit === "m3" || conc ? "m³"'));
ok("working days come from factors.planning, defaulting to 22",
  /working_days_per_month\) \|\| 22/.test(code));
ok("averages are over months WITH a figure, not the whole range",
  code.includes("inRange.filter(([, q]) => +q > 0)") && code.includes("/ months.length) / wd"));
ok("peak is the busiest single month per working day",
  code.includes("Math.max(...monthlyT) / wd") && code.includes("Math.max(...monthlyQ) / wd"));
ok("vehicle loads convert through the payload", code.includes("avgT / p, peakVeh = peakT / p"));
ok("trips are stated to equal vehicle loads on one line", code.includes("avgTrips: avgVeh, peakTrips: peakVeh"));
// REVERSED 24 Nov 2026 (own look, B1 stage 4): the figures sit in the ruled strip (2 px ink line), not a navy fill
ok("the cards sit in the ruled strip with tabular numerals, no new fonts",
  code.includes('<div className="fig-strip grid grid-cols-2 md:grid-cols-6 kpi-num" data-fig-strip="submit">') && !code.includes('style={{ background: "var(--navy)" }}') && code.includes("tabular-nums")
  && !/fontFamily/.test(code.slice(code.indexOf("Avg vehicles / day") - 2000, code.indexOf("Avg vehicles / day") + 2000)));

// ---- 4d. Tasks C + D — the Look-ahead page ------------------------------------
// 2.5b: a rail entry now, not a tab. The nav entry and the render are checked
// separately because a page that is listed but not rendered is a blank screen.
ok("there is a Look-ahead nav entry",
  /\{ id: "lookahead", label: "Look-ahead"/.test(code));
ok("...in the Track group, on its own",
  /group: "Track", items: \[\s*\{ id: "lookahead"/.test(code));
// NARROWED 14 Oct 2026 (D9, the mobile shell): on a desktop; below 768 px the page is PhoneLookAhead
ok("...and it renders the LookAhead component",
  /page === "lookahead" && !narrow && <LookAhead/.test(code) && /page === "lookahead" && narrow && <PhoneLookAhead meta=\{meta\} \/>/.test(code));
// ⚠️ Visible to submitters too. /api/forecast-weeks is filtered per IPT on the server
// since Task F, so the boundary is there, not in the nav. Asserted so nobody "fixes"
// this into a second, inconsistent permission.
ok("⭐ the Track group is NOT admin-gated",
  !/group: "Track", admin/.test(code));
// Look-ahead v2 (09 Sep evening): the page reads ONE endpoint and the server decides
// every window. Reversed from "current month + next" — the browser no longer does
// month arithmetic for the look-ahead at all.
const _laBody = (() => {
  const i = code.indexOf("function LookAhead(");
  const j = code.indexOf("function RoutePlanning(", i);
  return i >= 0 && j > i ? code.slice(i, j) : "";
})();
ok("LookAhead is findable in the source", _laBody.length > 1000);
ok("⭐ the window comes from the server's horizon block, not the browser clock",
  _laBody.includes("horizon.from_month") && !/new Date\(\)\.getMonth/.test(_laBody)
  && !/months\.count, from \+ 1/.test(_laBody));
// ⭐ which week is the commit week comes from the SERVER; the browser only picks the bucket
ok("⭐ the commit week comes from the server's commit_week, through /lookahead?bucket=",
  _laBody.includes("fetch(`${API}/lookahead?bucket=${bucket}`)") && _laBody.includes("page.commit_week")
  && !_laBody.includes("payload.next_week"));
// REVERSED / NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, Q17): the small "this week | next week" switch is GONE; the weeks are the
// tabs, and "Next week" (the Thursday process) reads the next bucket, as the switch's "next week" did
ok("...and the Thursday process is the Next week TAB: no bucket switch left, the bucket follows the tab",
  !/\[\["commit", "this week"\], \["next", "next week"\]\]/.test(_laBody) && !_laBody.slice(0, _laBody.indexOf("function PhoneLookAhead(")).includes("setBucket(")
  && _laBody.includes('const bucket = tab === "next" || tab === "sofar" ? "next" : "commit";') && _laBody.includes('{pill("next", "Next week")}'));
// 10 Oct 2026 NARROWED: the day cell reads as a figure and is an input only once clicked (mockup 3) —
// still editable exactly while the week is not confirmed, in this bucket or next
// 13 Oct 2026 (W6, narrowed): the input sits behind the unit switch (typing is in Tonnes only: decision 2)
ok("a planned day is editable while its week is not confirmed, this bucket or next",
  /const locked = w\.status === "confirmed"/.test(_laBody) && /: !locked && editing === k \? \(/.test(_laBody) && /\) : !locked \? \(/.test(_laBody)
  && _laBody.includes('onClick={() => setEditing(k)}'));
// 13 Oct 2026 (W6, narrowed): the old cell title is the week's words in the row's details
ok("a confirmed week's plan is read-only", code.includes('"Confirmed: reopen it to change the plan"'));
// NARROWED 30 Nov 2026 (G1 card A6): the button reads "Confirm remaining lines" once a line of the week is confirmed
ok("⭐ Confirm week is ONE button for the whole week, separate from editing (L6)",
  _laBody.includes('{anyConfirmed ? "Confirm remaining lines" : "Confirm week"}</button>') && _laBody.includes("/forecast-weeks/confirm")
  && /const doConfirm = async \(\) => \{[\s\S]*?for\(const l of lines\)/.test(_laBody));
// scoped to doConfirm's own body: a `break` after the first line would confirm ONE line
// and still contain the loop, so the loop alone proved nothing (regression F2 was green)
const _doConfirmBody = (() => { const i = _laBody.indexOf("const doConfirm ="); const j = _laBody.indexOf("const doReopen =", i); return i >= 0 && j > i ? _laBody.slice(i, j) : ""; })();
ok("⭐ ...and doConfirm walks EVERY unconfirmed line — the only break is the failed-request one",
  _doConfirmBody.length > 0 && (_doConfirmBody.match(/break;/g) || []).length === 1 && _doConfirmBody.includes("if(!j) break;"));
ok("...and a confirmed week can be re-opened, through its own endpoint, deleting nothing",
  _laBody.includes("/forecast-weeks/reopen") && _laBody.includes("Nothing is deleted"));
ok("confirm offers exactly the four flag fields, all optional",
  // NARROWED 30 Nov 2026 (G1 card A6): the four fields carry plain labels (LA_CONFIRM_NOTES), the same four keys in the same order
  code.includes('const LA_CONFIRM_NOTES = [["weather", "Weather"], ["wetness", "Ground conditions"], ["traffic", "Traffic"], ["other", "Anything else"]];')
  && code.includes("{LA_CONFIRM_NOTES.map(([f, lbl]) => (")
  && code.includes("The notes are optional."));   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): shorter
// ⭐ THE ONE THAT MATTERS. Saving an actual must not calibrate.
ok("⭐ the actual is saved through /forecast-weeks/actual",
  code.includes("/forecast-weeks/actual"));
// Scoped to saveActual's OWN body, sliced out between its declaration and the next
// one. A window-sized regex matched doCalibrate() further down the file and passed on
// a clean tree AND on a deliberately broken one — vacuously true in both directions.
const _saveActualBody = (() => {
  const i = code.indexOf("const saveActual =");
  if (i < 0) return null;
  const j = code.indexOf("const doConfirm =", i);
  return j > i ? code.slice(i, j) : code.slice(i);
})();
ok("saveActual is findable in the source", !!_saveActualBody);
ok("⭐ and saveActual's own body never touches the calibrate endpoint",
  !!_saveActualBody && !_saveActualBody.includes("forecast-weeks/calibrate"));
// C18, decided: the per-line "spread on this week" button (the Account mock), not a
// dialog checkbox. Still the ONLY thing that reaches calibrate.
// NARROWED 10 Nov 2026 (wave 3, 16 Oct item 24, mockup card 2): the button says "Add to this week" (one verb)
ok("⭐ calibrate is reached only from the per-line 'spread on this week' button",
  (code.match(/\/forecast-weeks\/calibrate/g) || []).length === 1
  // NARROWED 25 Nov 2026 (B1, John's yes to "This week so far"): the one button reads "Add to next week" in that view
  && code.includes('{tab === "sofar" ? "Add to next week" : "Add to this week"}</button>') && !code.includes("spread on this week</button>") && /const doSpread = \(row\) => send\("\/forecast-weeks\/calibrate", \{ \.\.\.wkBody\(row\), spread: true/.test(_laBody));
ok("...and the button says the server refuses it when that week is confirmed",
  _laBody.includes("Refused if that week is confirmed"));
// reversed: the calibrate DIALOG is gone with C18 — there is no typed override in the UI
// (the endpoint keeps it; nothing in the page sends override_qty)
ok("the calibrate dialog and its typed override are gone from the page (C18: per-line button)",
  !_laBody.includes("override_qty") && !_laBody.includes("leave blank to use the formula")
  && !_laBody.includes("setCalibrating"));
ok("the four action states of the Account mock are all rendered: held · spread · applied · waiting",
  ['r.action === "held"', 'r.action === "spread"', 'r.action === "applied"', 'r.action === "waiting"'].every(t => _laBody.includes(t)));
ok("variance is blank rather than 0 until an actual is typed",
  /r\.variance == null \? "—"/.test(code));
ok("an emptied actual box clears it back to null, not to zero",
  /actual_qty: \(v === "" \|\| v == null \? null/.test(code));
// 13 Oct 2026 (W6, narrowed): the words moved from StatusChip to the row's status (MONTH CHANGED) and its details line
// NARROWED 30 Nov 2026 (G1 card A15): "Month changed" in sentence case, amber (a bookkeeping flag), the same words in the details
ok("a week whose parent month changed says so",
  code.includes('<RdItem t="Month changed" wide>{w.parent_changed ?') && code.includes('if(w && w.parent_changed) return { word: "Month changed", tone: "warn", more: 0 };') && code.includes("parent_changed"));
ok("reopening a month is shown as a note, not by hiding its weeks",
  code.includes("month is now"));

// ---- 4d2. Look-ahead v2 slices 3-6 — the page (09 Sep evening) ------------------
// REVERSED / NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, Q17): four tabs "Last week · This week · Next week · Weeks ahead" for
// "Account · Commit · Horizon"; the page still lands on This week (the remembered tab first)
ok("four tabs, in the card's order, and the page lands on This week",
  _laBody.includes('{pill("account", "Last week")}\n        {pill("commit", "This week")}\n        {pill("next", "Next week")}\n        {pill("horizon", "Weeks ahead")}')
  && !/pill\("account", "Account"\)/.test(_laBody) && !/pill\("horizon", "Horizon"\)/.test(_laBody)
  && _laBody.includes('return LA_TABS.includes(v) && v !== "sofar" ? v : "commit";'));
ok("the pills sit under PageHeader — the left rail stays (C18's unsettled point, decided)",
  /<PageHeader title="Look-ahead"/.test(_laBody) && !_laBody.includes("Dashboard · Submit Forecast"));
// NARROWED (H1, 29 Sep): the t·km card reads TKM() — "t·km", or "t·mi" for a tenant that
// reads miles (HU5: per tenant). The card and its position are unchanged.
ok("the Commit KPI strip carries the mock's cards: planned, trips, vehicles peak, t·km (TKM()), last-week shortage, last-week delivered — and planned €",
  // NARROWED 10 Nov 2026 (wave 3, finding 5, card 5): every number with its noun and unit — "loads", "vehicles a day at the
  // peak", "t·mi on the routes", "short last week" (in tonnes), "lines delivered last week"
  // REVERSED 25 Nov 2026 (the Look-ahead rethink, B1, card 2, Q8): SEVEN figures, a label over each: Planned · Loads · Lorries,
  // busiest day · Tonne-miles (or -km) · Diesel, per litre · Planned cost · Delivered last week; the captions under them are gone
  ['label="Planned"', 'label="Loads"', 'label="Lorries, busiest day"', 'label={DU() === "mi" ? "Tonne-miles" : "Tonne-km"}', '<FuelWidget mode="compact"', 'label="Planned cost"', '"Delivered last week"']
    .every(t => _laBody.includes(t))
  && !["planned this week", "vehicles a day at the peak", "on the routes`}", 'caption="short last week"', 'caption="lines delivered last week"'].some(t => _laBody.includes(t)));
ok("H1 (HU5): distances are shown in the tenant's unit — helpers convert at the display boundary only, km stays stored",
  /const DU = \(\) => \(TENANT\.distance_unit === "mi" \? "mi" : "km"\);/.test(code)
  && /const dist = \(km\) =>/.test(code) && /const distRate = \(perKm\) =>/.test(code) && /const distInRate = \(perUnit\) =>/.test(code)
  && /const KM_PER_MI = 1\.609344;/.test(code) && (code.match(/\bdist\(/g) || []).length >= 12
  && (code.match(/\bDU\(\)/g) || []).length >= 25);
ok("H1 (HU5): a per-distance RATE is typed and shown in the tenant's unit and stored per km (route form + target rate)",
  _laBody.length > 0 && code.includes('body[k] = (v[k] === "" || v[k] == null) ? null : (k === "rate_eur_per_km" ? +(+distInRate(+v[k])).toFixed(6) : +v[k]);')
  && code.includes('else body[k] = (k === "rate_eur_per_km" ? +(+distInRate(n)).toFixed(6) : n);')
  && code.includes('rate_eur_per_km: route.rate_eur_per_km == null ? "" : +(+distRate(route.rate_eur_per_km)).toFixed(4),'));
ok("🔴 the word PPC is printed nowhere (L5)", !/\bPPC\b/.test(code));
// REVERSED 25 Nov 2026 (the Look-ahead rethink, task A; card 1): the rail's row of three flags with "+N more" / "show fewer"
// is gone; the flags line (LaFlagLine) names every kind of flag once, with its site(s), still one line and no dismiss
ok("⭐ the clash rail is ONE line (the flags line), with no '+N more' or 'show fewer' and no dismiss",
  !_laBody.includes("rail.flags.slice(0, 3)") && !_laBody.includes("more`") && !_laBody.includes("show fewer")
  && !_laBody.includes("railOpen") && !_laBody.includes("dismiss")
  && _laBody.includes("<LaFlagLine rail={rail} siteOfLine={siteOfLine} onSite={showSite} />"));
// 🔴 09 Sep night: the LIVE Tark Tee check froze the page on the critical path, and off
// it still took 30 s+. 10 Sep: the page reads the STORED per-route check (the rail carries
// it), and the live check runs on demand in the background — a "check now / re-check"
// button that polls until it finishes. A route never checked is named, never shown clean.
// NARROWED (H1, 29 Sep): the paths are /forecast-weeks/restrictions[/refresh] and the
// words come from the page (`restrictions_ui_label`), so the same line reads "Road
// restrictions (Tark Tee)" for EE and "Road closures (National Highways)" for GB.
ok("🔴 the page never fetches the live provider — the refresh is a POST the person triggers, then a poll",
  !/lookahead\?bucket=\$\{bucket\}&(tark_tee|restrictions_on)=0/.test(_laBody)
  && _laBody.includes('fetch(`${API}/forecast-weeks/restrictions/refresh`, { method: "POST" })')
  && /fetch\(`\$\{API\}\/forecast-weeks\/restrictions\?bucket=\$\{bucket\}`\)/.test(_laBody)
  && _laBody.includes("setTimeout(tickPoll, 4000)") && !_laBody.includes("forecast-weeks/tark-tee"));
// 30 Nov 2026 (the L4 critique, G1-a): "Check again" / "Check now" shows only to a planner or an admin (can_approve); a
// team reads the line's words with no button (the server answers 403). Fails on the old page, where nothing read the role.
ok("🔴 (G1-a) the closures check's button and its dot show only to a planner or an admin",
  _laBody.includes("const canCheckClosures = !!(access && access.can_approve);")
  && _laBody.includes("{!ttRunning && canCheckClosures && <span aria-hidden=\"true\">·</span>}")
  && /\{!ttRunning && canCheckClosures && \(\s*<button onClick=\{refreshTarkTee\}/.test(_laBody)
  && (_laBody.match(/onClick=\{refreshTarkTee\}/g) || []).length === 1);
// NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, Q18): the line names NO source (the label up to its bracket), no ISO date,
// no "UTC", and counts the routes not checked, never their codes; still never a silent clean
ok("...the status line says checked-when, how many not checked since a re-route, or not checked — never a silent clean — in the provider's own first words",
  _laBody.includes("${ttFirst} checked ${laWhen(ttSrc.restrictions_checked_at)}") && _laBody.includes("not checked since ${ttUnchecked === 1 ? \"it was\" : \"they were\"} re-routed")
  && _laBody.includes("${ttFirst} not checked for these routes") && _laBody.includes('{ttSrc.restrictions === "ok" ? "Check again" : "Check now"}')
  && _laBody.includes('const ttName = ttSrc.restrictions_ui_label || "Road restrictions";') && _laBody.includes('const ttFirst = ttName.split(" (")[0].trim() || "Road restrictions";')
  && !_laBody.includes("Tark Tee)") && _laBody.includes("· the check could not be made: showing the last one")
  && !_laBody.includes("could not reach {ttShort}") && !_laBody.includes("(ttSrc.restrictions_unchecked || []).join"));
// REVERSED 25 Nov 2026 (B1): the week the flags are filtered to is the tab's own week: the line no longer prints it (no ISO dates)
ok("H1: the status line no longer prints the week as ISO dates (the tab says the week), and shows only when the tenant has a provider",
  !_laBody.includes("flags shown for the week") && !_laBody.includes(" UTC") && _laBody.includes("&& ttSrc.restrictions_provider && ("));
ok("...and the rail's flags come from the page read alone (no second rail, no client-side merge)",
  /const rail = \(page && page\.clashes\) \|\| \{ flags: \[\], count: 0, sources: \{\} \};/.test(_laBody)
  && !_laBody.includes("...(tt.flags || [])"));
// Mon–Fri only (10 Sep, the human)
ok("⭐ the Commit grid shows Mon–Fri only — weekend days are filtered out of the columns and the cells",
  /\.filter\(iso => !isWeekend\(iso\)\)/.test(_laBody) && _laBody.includes("const weekdaysOf = (line) =>")
  && _laBody.includes("{weekdaysOf(line).map(d => {") && !_laBody.includes("{line.days.map(d => {"));
// 13 Oct 2026 (W3, narrowed): the footer's rule moved to the commit caption's info box
ok("...and the commit grid's info box says so", src.includes("Monday to Friday only: Saturday and Sunday are held at 0 and not shown") && _laBody.includes('<InfoTip id="la.commit" />'));
// calendar weeks (10 Sep): nothing in the browser assumes four weeks a month
ok("🔴 the four-week constant and the 1–7 / 8–14 labels are gone; the Horizon asks the server",
  !/const WEEK_NOS = \[1, 2, 3, 4\]/.test(code) && !code.includes('"8–14"')
  && /const weekNosOf = \(horizon, m\) =>/.test(code) && /weekNosOf\(horizon, m\)\.forEach\(w => cols\.push/.test(_laBody)
  && /W\{w\} · \{weekSpanLbl\(horizon, m, w\)\}/.test(_laBody) && !_laBody.includes("derived ÷4<"));
// the Commit week map (10 Sep): its own small read, one map instance, never the public map in a frame
const _cmBody = code.slice(code.indexOf("function CommitMap("), code.indexOf("function RoutePlanning("));
ok("the Commit map reads /lookahead/geometry with the page's route ids — never the page again, never /public/map-data",
  _cmBody.includes("/lookahead/geometry?ids=") && !_cmBody.includes("/lookahead?") && !_cmBody.includes("map-data") && !_cmBody.includes("<iframe"));
ok("...creates ONE map and keeps it (the guard), and never draws an unbaked route as a line",
  _cmBody.includes("if(mapObj.current || !mapDiv.current || !window.mapboxgl) return;")
  && /if\(r\.geometry && r\.geometry\.length > 1\)\{/.test(_cmBody) && _cmBody.includes("Not drawn (no route worked out)"));   // 13 Oct 2026 (W3, narrowed): plain words
// REVERSED 8 Nov 2026 (2.1-13, Q2): the lines are coloured by LEG (green out, amber back, as on the public map and the
// route sheet); the team moved into the hover box through teamText. Still never rendered under the render harness.
// NARROWED 26 Nov 2026 (lines-prints Q1): still by LEG, now through cmLegs (the pair for the ground the map opens on)
// NARROWED 28 Nov 2026 (S3, claude/lines-language-small): the back leg is HOLLOW: its two blue edges on the casing layer
// (L.back), the ground's colour inside it (L.hollow)
ok("...colours lines by leg (cmLegs: out / back), not by team; the team is named in the hover box; not rendered under the render harness",
  !_cmBody.includes("IPT_PALETTE_C[iptKey(") && _cmBody.includes('"line-color": L.out') && _cmBody.includes('["match", ["get", "kind"], "back", L.back, L.edge]')
  && _cmBody.includes('"line-color": L.hollow')
  && _cmBody.includes("const team = teamText(") && _laBody.includes("!initialPage && <CommitMap"));
// 13 Oct 2026 (W6, narrowed): ", today" (one " · " a cell at most)
// NARROWED 17 Oct 2026 (UI fix 2, claude/ui-fix-dark, finding 2): the wash is var(--navy-soft) INLINE — the .tbl th rule
// out-ranks a bg-blue-50 class — so the dark look paints today's column in its own tint (the figures were 1.14:1 on #eff6ff)
// NARROWED 24 Nov 2026 (the own look, Group A, stage 3): a table column is the 6 % tint --navy-soft-col (a chosen thing is the 10 % --navy-soft)
ok("today's column carries the wash and the '· today' suffix",
  _laBody.includes('", today"') && _laBody.includes('style={t ? { background: "var(--navy-soft-col)" } : {}}'));
// NARROWED 27 Oct 2026 (stockpile forecast, card 4): + the Horizon's stockpile strip's heading row keeps the commit wash (eight)
ok("UI fix 2 (#2): no #eff6ff / #64748b / #B45309 literal is left in the Look-ahead; eight inline var(--navy-soft) washes (today's th and td, the summary row, the Horizon's commit th and two td, the stockpile strip's heading cell); the week pill reads var(--muted) when off",
  !/#eff6ff|#64748b|#B45309/i.test(_laBody)
  // NARROWED 24 Nov 2026 (own look, stage 3): of the eight, the seven column washes are the 6 % column tint, --navy-soft-col
  // (and the Horizon's stockpile cell's `bg` the same), and the eighth, the chosen week pill, keeps the 10 % --navy-soft
  // NARROWED 25 Nov 2026 (task A): + the site heading's today cell (eight column washes)
  // NARROWED 25 Nov 2026 (the Look-ahead rethink, task C2): + the weeks ahead's site heading's commit-week cell (nine)
  && (_laBody.match(/\{ background: "var\(--navy-soft-col\)"/g) || []).length === 9 && _laBody.includes('(role === "commit" ? "var(--navy-soft-col)" : undefined)')
  // NARROWED 26 Nov 2026 (the Look-ahead rethink batch, claude/la-rethink): B1 and C2 together, nine commit-week cells, the switch gone
  // REVERSED 25 Nov 2026 (B1, Q17): the week switch, the one 10 % --navy-soft fill, is gone with the switch (the tabs are underlines)
  && (_laBody.match(/\{ background: "var\(--navy-soft\)"/g) || []).length === 0
  && !_laBody.includes('style={bucket === b ? { background: "var(--navy-soft)", color: "var(--navy)" } : { color: "var(--muted)" }}'));
ok("...the road-closures line is 13 px in slate-500 (checked) or amber-700 (not checked) — classes the dark look remaps — with no inline colour (was 11 px #64748b / #B45309, 3.64:1 in Dark)",
  // NARROWED 24 Nov 2026 (own look, B1 stage 8): + warn-line, the not-checked line carries the warning's diamond
  _laBody.includes('<div className={"text-[13px] mb-3 flex flex-wrap items-center gap-2 " + (ttSrc.restrictions === "ok" ? "text-slate-500" : "text-amber-700 warn-line")}>')
  // NARROWED 25 Nov 2026 (B1): "Check again" / "Check now" (were "re-check" / "check now")
  && !_laBody.includes("text-[11px] mb-3 flex flex-wrap") && _laBody.includes('{ttSrc.restrictions === "ok" ? "Check again" : "Check now"}')
  // 24 Nov 2026 (own look, stage 3; the independent review of the second mockup): the line's link is the sign blue, never amber
  && _laBody.includes('<button onClick={refreshTarkTee} className="font-semibold underline hover:no-underline" style={{ color: "var(--navy)" }}>'));
// 17 Oct 2026 (UI fix 2, findings 1 and 6): the pressed view pill and the two Confirm week buttons read tokens
ok("UI fix 2 (#1): the pressed view pill (Commit / Account / Horizon) reads var(--control-fg), not an inline white",
  // NARROWED 25 Nov 2026 (B1): the chosen TAB (Last week stays chosen on "This week so far")
  _laBody.includes('<button key={id} type="button" onClick={() => pick(id)} className="ws-tab" data-la-tab-id={id} aria-current={tab === id || (id === "account" && tab === "sofar") ? "page" : undefined}>{label}</button>') && !/color: "white"/.test(_laBody)
  && html.includes('.ws-tab[aria-selected="true"],.ws-tab[aria-current="page"],.ws-tab[aria-pressed="true"],.ws-on{background:none;color:var(--navy);box-shadow:inset 0 -2px 0 var(--navy);}'));   /* NARROWED 1 Dec 2026 (L4 T33, G5 card 33a): a tab is the underline alone, no box behind the chosen one */   /* NARROWED 24 Nov 2026 (own look, B1 stage 8): the chosen tab is an underline only, no tint, no outline */   // NARROWED 10 Nov 2026 (wave 2, card 13): ONE tab (.ws-tab); what is selected is the --navy-soft tint with --navy text, never a filled button
ok("UI fix 2 (#6): both Confirm week buttons read the --ok-btn pair (5.48:1 ink, 8.47:1 dark) and carry no text-white; nothing else in the app uses the pair; no text-white sits on var(--green) anywhere",
  (_laBody.match(/style=\{\{ background: "var\(--ok-btn\)", color: "var\(--ok-btn-fg\)" \}\}/g) || []).length === 2
  && (code.match(/var\(--ok-btn\)/g) || []).length === 2 && (code.match(/var\(--ok-btn-fg\)/g) || []).length === 2
  // NARROWED 30 Nov 2026 (G1 card A6): the opener's words follow the week ("Confirm remaining lines" once a line is confirmed)
  && _laBody.includes('font-semibold rounded-lg" style={{ background: "var(--ok-btn)", color: "var(--ok-btn-fg)" }}>{anyConfirmed ? "Confirm remaining lines" : "Confirm week"}</button>')
  && !/text-white[^<]{0,400}var\(--green\)/.test(code));
// NARROWED (H1): the unit word is DU() — km, or mi for a tenant that reads miles
// 13 Oct 2026 (W6, narrowed): the ▶ row's string became the details row, one fact a line, labels in the tenant's unit
ok("the expanded row prints km/trip, km/week, t·km, cycle and € or 'rate not set' — in the tenant's unit",
  _laBody.includes("<RdItem t={`${DU()} a trip`}>{`${grp(dist(c.km_trip))}") && _laBody.includes("<RdItem t={`${DU()} this week`}>{grp(dist(wd.km))}")
  && _laBody.includes("<RdItem t={TKM()}>{`${grp(dist(wd.tonne_km))}") && _laBody.includes('<RdItem t="Cycle">{`${grp(c.cycle_min)} min')
  && _laBody.includes('"Rate not set"'));
// 13 Oct 2026 (W6, narrowed): the sentence is in the details, with a full stop for the " · "
ok("⭐ the honest-gap sentence for an unbaked line ships as written",
  _laBody.includes("<RdItem t={DU()} wide>{`— until the route is worked out. Trips still come from the ${grp(c.payload_t, 1)} t planning payload"));   // 13 Oct 2026 (W3, narrowed): "baked" reads "worked out" 
// 13 Oct 2026 (W6, narrowed): the Lorries cell reads "—" and the details say why
ok("an unbaked line shows trips and NO vehicle count (the human's rule), never a 1",
  _laBody.includes('(c.baked ? <span className="tabular-nums">{grp(f.vehicles)}</span> : <span className="text-amber-700">—</span>)')
  // NARROWED 25 Nov 2026 (B1, Q18): lorries, not vehicles, on the Look-ahead
  && _laBody.includes('"Needs this line\'s route worked out for its lorry"') && !_laBody.includes("worked out for its vehicle") && _laBody.includes('<td>{c.baked ? grp(f.vehicles) : "—"}</td>'));   // 13 Oct 2026 (W3, narrowed): plain words
// 13 Oct 2026 (W6, narrowed): the trigger is RowDetails' chevron, a button with aria-expanded, open per row for the session
ok("the expand trigger is the Routes table's ▶ toggle, reused",
  _laBody.includes('isOpen={laOpen(lk)} onToggle={() => laToggle(lk)}') && _laBody.includes('const [laOpen, laToggle] = useRowOpen("lookahead");'));
// NARROWED 25 Nov 2026 (B1): "in this week" / "in next week" (no "commit week")
ok("the empty state uses EmptyState", _laBody.includes("<EmptyState title={`No approved forecast line in ${bucket === \"next\" ? \"next week\" : \"this week\"}") && !_laBody.includes("in the commit week"));
ok("planned days are saved through PUT /forecast-days with the day's key",
  /send\("\/forecast-days", \{ route_id: line\.route_id, month_index: line\.month_index,[\s\S]*?day_date: d\.day_date, planned_qty:/.test(_laBody)
  && _laBody.includes('"PUT"'));
// slice 4 — export
ok("⭐ export downloads through fetch + blob, never a bare <a href> (the access code is a header)",
  /fetch\(`\$\{API\}\/forecast-weeks\/export\?format=\$\{format\}&bucket=\$\{bucket\}`\)/.test(_laBody)
  && _laBody.includes("URL.createObjectURL(blob)") && !/href=\{`\$\{API\}\/forecast-weeks\/export/.test(code));
ok("...the mock's bar: Export XLSX beside the green Confirm week, PDF as a smaller second button",
  // NARROWED 17 Oct 2026 (UI fix 2, finding 6): the button reads its own pair, --ok-btn / --ok-btn-fg
  _laBody.includes(">Export XLSX<") && _laBody.includes('download("pdf")') && _laBody.includes('background: "var(--ok-btn)", color: "var(--ok-btn-fg)" }}>{anyConfirmed'));
ok("no email and no upload in the page", !/mailto:|sendEmail|<input type="file"/.test(_laBody));
// slice 5 — rates and the confirmed cost
ok("⭐ the confirmed cost is sent ONLY when its box was touched — an absent field leaves it alone",
  /if\(draft\[kc\] !== undefined\) body\.actual_cost_eur =/.test(_laBody)
  && !/actual_cost_eur: draft\[kc\] \?\?/.test(_laBody));
ok("the Account table has Planned €, Actual € and € var columns",
  _laBody.includes(">Planned {CUR()}<") && _laBody.includes(">Actual {CUR()}<") && _laBody.includes(">{CUR()} var<"));
ok("the route form gained a RoutePlanning block with the three rates, the cap and the km basis",
  /function RoutePlanning\(/.test(code) && /<RoutePlanning route=/.test(code)
  && code.includes("/planning${qs}") && ["rate_eur_per_load", "rate_eur_per_t", "rate_eur_per_km", "max_vehicles_per_day", "km_basis"].every(k => code.includes(k))
  && code.includes('<option value="round_trip">') && code.includes('<option value="loaded">'));
// NARROWED 22 Oct 2026 (UI fix 7, the user: "i dont want to much wording. and no info about api or backend stuff"): the route form's help is one line — blank takes the target rate (else "rate not set")
ok("🔴 no default rate anywhere in the page — blank means 'rate not set'",
  !/rate_eur_per_\w+: \d/.test(code) && code.includes('Blank = the target rate from Config, marked "target".') && code.includes("rate not set"));
// G2 (16 Sep): the map's band colours are TENANT DATA now (the overlay package), so the
// old "pills equal the band table" check has nothing static to compare against. What
// still holds: the six pill hexes are a product palette and must never reuse a colour the
// map spends on a route, a forecast or a selection — overlay.js's reserved list.
const _ovl = fs.readFileSync(path.join(ROOT, "map", "overlay.js"), "utf8").replace(/\r\n?/g, "\n");
const _reserved = (() => { const m = _ovl.match(/IPT_RESERVED_COLOURS = \[([^\]]*)\]/); return m ? [...m[1].matchAll(/'(#[0-9A-Fa-f]{6})'/g)].map(x => x[1].toUpperCase()) : []; })();
const _pageHex = (() => { const m = code.match(/const IPT_PALETTE_C = \{([^}]*)\}/); const o = {};
  if (m) for (const x of m[1].matchAll(/(IPT\d): "(#[0-9A-Fa-f]{6})"/g)) o[x[1]] = x[2]; return o; })();
ok("⭐ the team pills carry six distinct hexes, none of them a colour the map reserves for routes",
  Object.keys(_pageHex).length === 6 && new Set(Object.values(_pageHex).map(h => h.toUpperCase())).size === 6
  && _reserved.length >= 5 && Object.values(_pageHex).every(h => !_reserved.includes(h.toUpperCase())));
ok("the demo package's band colours are the same hexes as the pills, so map and tables agree",
  (() => { try { const d = JSON.parse(fs.readFileSync(path.join(ROOT, "demo", "uk-corridor.package.json"), "utf8"));
    const ov = JSON.parse(d.tables.config.find(r => r.key === "overlay").value);
    const labels = Object.fromEntries(d.tables.ipts.map(i => [i.label, i.id]));
    return ov.bands.every(b => (_pageHex[labels[b.ipt]] || "").toUpperCase() === b.colour.toUpperCase()); } catch (e) { return false; } })());
// the Horizon view
// NARROWED 25 Nov 2026 (B1, Q17): the roles in the tabs' words, Last week and This week (were ACCOUNT, COMMIT), shown in capitals
ok("the Horizon columns carry a ROLE label — last week · this week · make-ready · early warning",
  ["Last week", "This week", "Make-ready", "Early warning"].every(t => _laBody.includes(`"${t}"`)) && !_laBody.includes('"ACCOUNT"') && !_laBody.includes('"COMMIT"') && _laBody.includes("horizon.roles"));
ok("...and no Confirm button lives on the Horizon view",
  (() => { const i = _laBody.indexOf("{horizon.rows.length === 0"); const j = _laBody.indexOf("{confirming && (", i);
           // 13 Oct 2026 (W3, narrowed): the "No day columns here" note moved to the Line header's info box (la.horizon)
           const h = i > 0 && j > i ? _laBody.slice(i, j) : ""; return h.length > 0 && !h.includes("Confirm week") && h.includes('<InfoTip id="la.horizon" />'); })());
ok("the Horizon footer states the weeks-not-days rule and the blue-column rule",
  // 13 Oct 2026 (W3, narrowed): the footer's two rules are the Horizon info box's text and how
  // NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, Q17): "after this week" (no "commit week")
  src.includes("Week totals for the weeks after this week, so hauliers are not sent a four-week daily spreadsheet") && src.includes("It is the only week with daily rows.")
  && !src.includes("or next week by the switch above"));

let _dsBody;
// ---- 4e. Task D2 — stock held (moved on 10 Sep) --------------------------------------
// The W1–W4 consumption grid is GONE from the Look-ahead. Consumption is typed on the
// Account view for the account week; the read-only balances are on the Dashboard.
ok("🔴 the old Stockpiles grid component no longer exists",
  !/function Stockpiles\(/.test(code) && !/<Stockpiles /.test(code));
// 11 Sep pm: the stock TABLE is gone from the Dashboard — a capacity bar chart in its place
ok("🔴 the Dashboard's stock table is gone: no DashboardStock component, no 'Stock held' heading, no per-week <table> in the stock component",
  !/function DashboardStock\(/.test(code) && !/<DashboardStock /.test(code)
  && /function DashboardStockChart\(/.test(code) && /<DashboardStockChart meta=\{meta\}/.test(code)
  // NARROWED 29 Oct 2026 (task 3c): up to the CLP section (ClpMonitoring has a holding-areas table now), not to App
  && !(_dsBody = code.slice(code.indexOf("function DashboardStockChart("), code.indexOf("function ClpMonitoring("))).includes("<table")
  && !_dsBody.includes("Stock held") && _dsBody.includes('type: "bar"') && _dsBody.includes('indexAxis: "y"'));
ok("...it is read-only: no consume call, no input, in that component",
  !_dsBody.includes("/stockpiles/consume") && !_dsBody.includes("<input"));
// REVERSED 27 Oct 2026 (stockpile forecast, John's D10 a): the one-week bars became a weekly LINE chart over the Dashboard's months
ok("...a line is the balance as a % of the RECORDED capacity, red dots past 100 %, a dashed line at capacity; no-capacity stockpiles are listed by name, never drawn as 0 %",
  _dsBody.includes("const pct = (sp, w) => w.balance_end * 100 / sp.capacity_qty") && _dsBody.includes('pointBackgroundColor: tok("--red", "#DC2626")')
  && _dsBody.includes("sp.capacity_qty != null && sp.capacity_qty > 0") && _dsBody.includes("stock with no capacity: ")
  && _dsBody.includes("getPixelForValue(100)") && _dsBody.includes('type: "line"'));
// REVERSED 27 Oct 2026 (stockpile forecast, John's D10 a): the one-week bars became a weekly LINE chart over the Dashboard's months
ok("...the weeks are the Dashboard's own months (From / To, or the whole programme), not one picked week",
  _dsBody.includes("fetch(`${API}/stockpiles?from_month=${lo}&to_month=${hi}`)") && !_dsBody.includes("setWk(")
  && code.includes("from={fromM} to={toM} />"));
ok("...solid to the last recorded week, dashed after it (the plan); a 'now' mark; the message first",
  _dsBody.includes("segment: { borderDash: (c) => (c.p0DataIndex >= cut ? [6, 4] : undefined) }") && _dsBody.includes('ctx.fillText("now", x + 4, a.top + fs + 2);')
  && _dsBody.includes("const msg = stockMessage(withCap);") && /function stockMessage\(sps\)\{/.test(code)
  && code.includes('return { text: "None over in the next 8 weeks", tone: null, hits };')
  && code.includes("`${h.sp.name} goes over in the week of ${stockWeekWord(h.w.from)}`"));
ok("consumption is typed on the ACCOUNT view through /stockpiles/consume, for the account week",
  _laBody.includes("/stockpiles/consume") && /month_index: account\.week\.month_index,\s*week_index: account\.week\.week_index/.test(_laBody));
// NARROWED 27 Oct 2026 (stockpile forecast): the rows split into the forecast stockpiles and the records-only places (folded)
ok("...one box per stockpile, and an emptied box is null (not typed), not zero",
  /consumed_qty: \(v === "" \? null : numOr\(v, null\)\)/.test(_laBody) && _laBody.includes("account.stock.filter(s => s.forecast)")
  && _laBody.includes("{fcs.map(s => row(s, true))}") && _laBody.includes("{rec.map(s => row(s, false))}"));
ok("...and the balance is read from /stockpiles", code.includes("/stockpiles?from_month="));
// ⭐ no capacity recorded is NOT zero capacity
// NARROWED 27 Oct 2026 (D10 a): the Dashboard names the places with no capacity in one line (no "max —" list)
ok("⭐ an unset capacity renders '—' / 'not recorded', never 0",
  _dsBody.includes("stock with no capacity: ") && !_dsBody.includes("capacity_qty || 0")
  && /s\.capacity_qty == null \? <span className="text-slate-500">not recorded<\/span>/.test(_laBody));   // 17 Oct 2026 (UI fix 4): slate-500, readable
// NARROWED 27 Oct 2026 (D10 a): the over-capacity weeks are red dots on the line
ok("over capacity uses the existing red, not a reserved route colour",
  _dsBody.includes('pointBackgroundColor: tok("--red", "#DC2626")') && !_dsBody.includes('over ? "#059669"'));
// REVERSED 27 Oct 2026 (stockpile forecast, John's D2): a week nobody recorded uses the PLAN, labelled — not nothing
ok("the panel says a week nobody recorded uses the plan (it no longer counts as nothing)",
  code.includes("A week nobody recorded uses the plan.") && !code.includes("reported counts as nothing")
  && code.includes('"la.stock": { title: "Stockpiles", text: "Type what came out of each stockpile this week. Left empty, the plan is used.",'));
ok("🔴 the Commit view's stock card is gone — the week map stands in its place",
  !_laBody.includes("Stock held") && _laBody.includes("<CommitMap ") && /function CommitMap\(/.test(code));
ok("🔴 the word 'pile' never appears on its own — always 'stockpile' (the human, 10 Sep)",
  !/(?<![Ss]tock)\b[Pp]iles?\b/.test(code));
ok("the capacity fields appear for the four storage types",
  /const STORAGE_TYPES = \["Stockpile", "Site", "Compound", "Railhead"\]/.test(code)
  && /STORAGE_TYPES\.includes\(form\.loc_type\)/.test(code));
ok("...and on other types only when the location receives material",
  /form\.role === "destination" \|\| form\.role === "both"/.test(code));
ok("capacity has ONE write path, its own endpoint",
  (code.match(/\/capacity\$\{qs\}/g) || []).length === 1);

// ---- 4f. Task E — the two new location types -----------------------------------
ok("Railhead and Stockpile are offered as location types",
  /const LOC_TYPES = \["Quarry", "Port", "Compound", "Site", "Railhead", "Stockpile", (?:"Holding area", )?"Other"\]/.test(code));   // 29 Oct 2026 (task 3c): + Holding area
ok("Railhead is drawn in the reserved rail colour",
  /"Railhead": "#0F766E"/.test(code));

// ---- 4h. 2026-09-02 Task F — access codes resolved by the server ----------------
ok("⭐ the client-side LOGINS dict with plaintext codes is GONE",
  !/const LOGINS\s*=/.test(code) && !/CAN_APPROVE\s*=/.test(code));
ok("sign-in POSTs the code to /api/auth", code.includes("`${API}/auth`"));
ok("⭐ every /api request carries the code in X-Access-Code, from ONE wrapper",
  code.includes('"X-Access-Code": ACCESS.code') && /window\.fetch = \(url, opts\) =>/.test(code)
  && (code.match(/X-Access-Code/g) || []).length === 1);
ok("the code lives in sessionStorage, not localStorage",
  code.includes('sessionStorage.setItem("modus_access_code"') && !code.includes('localStorage.setItem("modus_access_code"'));
ok("sign-out clears it", code.includes('sessionStorage.removeItem("modus_access_code")'));
ok("canApprove comes from the server payload", /const canApprove = !!\(role && role\.can_approve\)/.test(code));
ok("the form has a team field, labelled with the tenant's word", code.includes('label={iptRequired ? `${TEAM()} (required)` : TEAM()}'));
ok("⭐ a team code's field is locked to its team", code.includes("Your access code is for this ${TEAM().toLowerCase()}"));
ok("⭐ a planner's default is EMPTY, never IPT 1",
  code.includes('useState((access && access.ipt) || "")') && code.includes("— pick a {TEAM().toLowerCase()} —")
  && !/useState\("IPT1"\)/.test(code));
ok("...and the save refuses without one when required",
  code.includes("Pick which ${TEAM().toLowerCase()} this line belongs to before saving."));
ok("the save posts ipt on the line", /ipt: \(iptLocked \? access\.ipt : ipt\) \|\| null/.test(code));
ok("a line with no IPT is flagged on the Forecasts page as planner-only",
  code.includes('"no " + TEAM().toLowerCase()') && code.includes("only planners can see it until one is set"));

// ---- 4g. NOTHING may upload ----------------------------------------------------
// "Never build: file upload, OCR..." — asserted at source level so a later edit that
// adds one trips here rather than shipping.
for (const banned of ["FormData(", "multipart/form-data"]) {
  ok(`no upload path: ${banned} is absent`, !code.includes(banned));
}
// NARROWED 27 Oct 2026 (pilot readiness, the approved mockup card 6): ONE file chooser, Config -> Organisation file
// (admins only), which reads the organisation's own JSON file in the browser and posts it as JSON. No other screen
// takes a file: no spreadsheet or ticket upload, no OCR.
{
  const _of0 = code.indexOf("function OrgFile(");
  const _of1 = code.indexOf("\nfunction ", _of0 + 10);
  const _ofBody = _of0 < 0 ? "" : code.slice(_of0, _of1);
  // NARROWED 31 Oct 2026 (task 4c PR 1, approved mockup): a SECOND chooser, Data -> Locations -> Site layout -> Bring
  // in a drawing (planners and admins). It sends the drawing itself as the request body (no FormData, no multipart),
  // which the server reads, holds and places only when told; still no spreadsheet or ticket upload, no OCR.
  const _sl0 = code.indexOf("function SiteLayoutCard(");
  const _sl1 = code.indexOf("\nfunction ", _sl0 + 10);
  const _slBody = _sl0 < 0 ? "" : code.slice(_sl0, _sl1);
  // NARROWED 31 Oct 2026 (task 4c PR 3, approved mockup): a THIRD, the drawing tools' + Add a picture (a PNG, JPG or PDF
  // page pinned under the layout; planners and admins), sent the same way: the file itself as the body, no FormData.
  const _sd0 = code.indexOf("function SiteLayoutDraw(");
  const _sd1 = code.indexOf("\nfunction ", _sd0 + 10);
  const _sdBody = _sd0 < 0 ? "" : code.slice(_sd0, _sd1);
  for (const banned of ['type="file"', ".files["]) {
    ok(`no upload path: ${banned} appears only in the organisation file chooser, the site layout's drawing chooser and the drawing tools' picture chooser`,
       code.split(banned).length - 1 === 3 && _ofBody.includes(banned) && _slBody.includes(banned) && _sdBody.includes(banned));
  }
  ok("...the picture goes as the body to /site-layout/pictures (no FormData)",
     _sdBody.includes("/site-layout/pictures?${q}`") && _sdBody.includes('{ method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: f }')
     && !code.includes("FormData"));
  ok("...the drawing goes as the body to /site-layouts/read (no FormData)",
     _slBody.includes("/site-layouts/read?") && _slBody.includes('"Content-Type": "application/octet-stream" }, body: file'));
  ok("...which reads the file as text and posts JSON (no FormData, no multipart)",
     _ofBody.includes("f.text()") && _ofBody.includes('postJSON("/admin/tenant/import?replace=1", file.pkg)'));
}

// ---- 5. the double-counting caution --------------------------------------------
ok("the save surfaces the backend caution", src.includes("caution"));

// ---- 6. things that must NOT have been broken ---------------------------------
for (const keep of [
  ["mapboxgl", "the Mapbox instance is untouched"],
  ["applyEmphasis", "basemap-switch paint restoration survives"],
  ["promote-alt", "promote-to-primary survives"],
  ["RouteAnalysis", "the route analysis panel survives"],
  ["gate_lat", "gate points survive"],
]) {
  ok(keep[1], src.includes(keep[0]));
}
// REVERSED 22 Oct 2026 (UI fix 7, the user: "i dont want to much wording. and no info about api or backend stuff"): the Diagnostics card (factors.json, Probe HERE) left the Data pages;
// its two checks are the same admin addresses, written in the technical guide (T2, "What the screens leave out")
ok("the diagnostics panel is gone from the Data pages; the technical guide names its two checks",
  !src.includes("function Diagnostics(") && !src.includes("<Diagnostics ") && !src.includes("Check factors.json") && !src.includes("Probe HERE")
  // NARROWED 8 Nov 2026 (guides brought up to date): the checks run on an admin login; ?token= only where ADMIN_TOKEN is still set
  && _tg.includes("/api/admin/diagnostics/factors") && !_tg.includes("/api/admin/diagnostics/factors?token=")
  && _tg.includes("/api/admin/diagnostics/compare/{route_id}?probe=true"));

// ---- 7. Phase 3: zones ---------------------------------------------------------
// Source-level again, and here that is not a compromise but the only option: the whole
// feature is map interaction, and there is no browser in this harness. What CAN be
// proved is that the wiring exists and that nothing sends HERE calls by accident.
ok("a Zones page exists", /\{ id: "zones", label: "Zones"/.test(code));
ok("the sub-tab switch is three-way, not 'not locations'",
  code.includes("const onRoutes = subTab === \"routes\"") &&
  code.includes("const onZones = subTab === \"zones\""));
ok("no `!onLoc` branch survives — it would render the routes panel on the Zones tab",
  !code.includes("{!onLoc &&"));
ok("zones are fetched from /api/zones", code.includes("`${API}/zones`"));
ok("zone writes go to the admin endpoint", code.includes("`${API}/admin/zones"));
ok("zone deletion checks the impact first", code.includes("/impact"));
ok("the admin token rides along on zone writes",
  code.includes("tokenRef.current ? `?token=${encodeURIComponent(tokenRef.current)}` : \"\""));

ok("drawing collects vertices from map clicks", code.includes("cbRef.current.addVertex"));
ok("zone drawing is checked BEFORE add-location mode, so the two cannot both fire",
  code.indexOf("zoneDrawRef.current") < code.indexOf('modeRef.current === "add"'));
ok("the drawn ring is explicitly closed before it is sent", code.includes("const ringOf"));
// Phase 4 replaced the literal 3 with minPts(), which is 3 for a zone and 2 for a haul
// road. The rule for zones is unchanged; the assertion follows it to its new home rather
// than being deleted.
ok("a minimum vertex count is enforced before save",
  code.includes("drawPts.length < minPts(zoneForm)"));
// NARROWED 9 Nov 2026 (v2.1 task 2.1-1): a traffic limit drawn as a line takes two points like a haul road (isLineZone)
ok("a zone still needs three corners and a haul road two",
  /minPts\s*=\s*\(f\)\s*=>\s*isLineZone\(f\)\s*\?\s*2\s*:\s*3/.test(code)
  && code.includes('const isLineZone = (f) => isHaul(f) || (isLimit(f) && f.limit_shape === "line");'));

ok("saving re-bakes what it invalidated", code.includes("rebakeAfterZone"));
ok("the re-bake drives the existing batch endpoint rather than a new one",
  code.includes("`${API}/admin/bake-routes?${q}`"));
// NARROWED 17 Oct 2026 (Route all 502s): the guard is no longer a cap of 200 calls (short, time-boxed batches could
// reach it on a big network) but "stop when `remaining` stops falling"; test_route_all.py asserts both loops
ok("the re-bake loop has a guard against spinning forever",
  /const rebakeAfterZone = async[\s\S]*?if\(left >= last\) throw new Error\(`\$\{left\} leg\(s\) left and not falling`\);/.test(code));
ok("only the affected vehicle profiles are re-baked",
  code.includes("legs.map(l => l.vehicle_profile)"));
ok("the invalidated leg count is surfaced to the user", code.includes("inv.leg_count"));
// NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): REVERSED: the zone message no longer counts approximate matches (mockup card 3); the technical guide keeps the rule
ok("approximate matches are declared, not hidden", !code.includes("matched approximately") && _tg.includes("matched") && _tg.includes("approximately"));

ok("routing zones and advisory zones are drawn differently",
  code.includes("ZONE_ROUTING") && code.includes("ZONE_ADVISORY"));
// NARROWED / REVERSED 22 Oct 2026 (UI fix 7, the user: "i dont want to much wording. and no info about api or backend stuff"): the screen says the rectangle in planner words; the HERE detail is in the technical guide
ok("the panel no longer states the rectangle rule (NARROWED 27 Oct 2026, the final UI pass: one line on the panel, the rectangle in the user guide §9 and the technical guide)",
  !src.includes("Routes avoid the <strong>rectangle</strong> around what you draw") && src.includes("An area with dates. Ticked <strong>Affects routing</strong>, routes avoid it; a haul road, routes go through it.")
  && _ug27.includes("the rectangle around what you draw") && !src.includes("bounding boxes, not polygons") && _tg.includes("bounding boxes, not polygons"));
ok("the box sent to HERE is no longer printed under a zone; the technical guide gives its form",
  !src.includes("Sent to HERE as bbox:") && _tg.includes("bbox:west,south,east,north"));
ok("deactivating is offered as the alternative to deleting",
  src.includes("without deleting it"));
ok("leaving the Zones tab abandons a half-drawn shape",
  code.includes('if(subTab !== "zones"'));

// ---- Phase 4: temporary haul roads -------------------------------------------
// The user requirement was that a haul road is editable ON THE ROUTE, not in a separate
// drawing tool. These assertions are what keeps that true: a HaulRoads panel that lives
// inside the per-route expansion, and no second map or second tab.
ok("there is a haul-road panel", code.includes("function HaulRoads("));
ok("it is rendered inside the per-route expansion, not as its own tab",
  code.includes("<HaulRoads routeId={routeId}"));
ok("RouteAnalysis is given the haul roads to offer", code.includes("haulRoads={haulRoadList}"));
ok("attaching posts to the route's own endpoint",
  code.includes("/haul-roads${qs()}`"));
ok("detaching is a DELETE on the route + zone pair",
  code.includes('method: "DELETE"') && code.includes("haul-roads/${encodeURIComponent(zid)}"));
ok("the traversal order can be changed", code.includes("haul-roads/order${qs()}"));
ok("a haul change drives the SAME re-bake loop as a zone write, not a second one",
  code.includes("onHaulChanged={rebakeAfterZone}"));

ok("a haul road is drawn as an open LineString, not a closed ring",
  code.includes('{ type: "LineString", coordinates: drawPts.map'));
ok("and a zone is still a Polygon", code.includes('{ type: "Polygon", coordinates: [ringOf(drawPts)] }'));
ok("the in-progress preview does not close a haul road",
  code.includes("const line = (!haulNow && drawPts.length >= 3) ? ringOf(drawPts) : drawPts"));
// the pop() that strips a polygon's repeated closing vertex must not run on a haul road,
// or reopening one would shorten it by a point every time
ok("editing a haul road does not pop its last point as if it closed a ring",
  code.includes('if(z.geometry && z.geometry.type === "Polygon"'));

ok("a blank speed is sent as null, not zero", code.includes('? Math.round(Number(zoneForm.speed_kph) * (DU() === "mi" ? KM_PER_MI : 1) * 10) / 10 : null'));   // NARROWED 10 Nov 2026 (wave 2, finding 20): typed in the organisation's unit, sent in km/h
// NARROWED 22 Oct 2026 (UI fix 7, the user: "i dont want to much wording. and no info about api or backend stuff"): one line each on the screen, the HERE reasoning in the technical guide
ok("the speed field explains that HERE will not take a custom speed",
  src.includes("Time on this road = its length ÷ this speed. Blank = not set.") && !src.includes("will not accept a custom speed") && _tg.includes("HERE's own timing stands"));
// REVERSED 2 Dec 2026 (L4 T42, data pages finding 9): the mode in plain words ("splice" / "via" are the router's terms; the stored values stay)
ok("the mode field says which failure mode is invisible",
  src.includes("Follow the drawing if the road is not on the map yet; follow the map if it is. Not sure: the drawing.") && !src.includes("Not sure: Splice.") && !src.includes("wrong without warning") && _tg.includes("wrong without warning"));
ok("splice is named as the default, in plain words", src.includes("Default (follow the drawing)") && !src.includes("Default (splice)")
   && src.includes('const HAUL_MODE_WORD = { splice: "Follow the drawing", via: "Follow the map" };')
   && src.includes('(HAUL_MODE_WORD[z.haul_mode || "splice"] || HAUL_MODE_WORD.splice)') && !src.includes('(z.haul_mode || "splice")}'));

// NARROWED 22 Oct 2026 (UI fix 7, the user: "i dont want to much wording. and no info about api or backend stuff")
ok("the panel says a haul road does nothing until it is attached",
  src.includes("Does nothing until it is <strong>attached to a route</strong>") && src.includes("changes nothing until it is attached to a route"));
ok("an unattached haul road is called out in the zones table", src.includes("no routes"));
ok("the single-option regression is stated where the roads are attached",
  src.includes("With a haul road attached, this route has no alternatives."));   // NARROWED 22 Oct 2026 (UI fix 7, fewer words)
ok("an assigned haul speed is marked in the cycle column", src.includes("haul_speed_applied"));
ok("and the HERE-timed cycle is offered alongside it", code.includes("r.cycle_hr_here"));

ok("haul roads have their own colour — red would read as 'closed'",
  code.includes("const ZONE_HAUL"));
ok("the map draws them by kind, not by affects_routing",
  code.includes('is_haul: z.kind === HAUL_KIND'));
ok("the haul kind is a constant, not a string literal scattered about",
  code.includes('const HAUL_KIND = "haul_road"'));
ok("the Phase 4 placeholder label is gone from the kind list",
  !src.includes("Haul road (Phase 4)"));

// ---- Phase 2.5a: road restrictions on a route --------------------------------
ok("there is a per-route restriction panel", code.includes("function RouteRestrictions("));
ok("it is rendered inside the route expansion, beside the haul roads",
  code.includes("<RouteRestrictions routeId={routeId} />"));
ok("it reads the per-route endpoint", code.includes("/restrictions`"));
// ⚠️ These four were REVERSED, not deleted, once the real Tark Tee schema was read.
// restriction_limit is a genuine number in tonnes or metres, so mass/height/width DO get
// a verdict now. The original point — no invented verdict on a bridge LOAD CLASS — is
// narrowed to exactly that case rather than dropped.
ok("the restriction's actual value is shown, not just its existence",
  code.includes("{h.limit}") && code.includes("h.unit"));
ok("a real EXCEEDS verdict is given where two numbers share a unit",
  code.includes('h.verdict === "exceeds"') && src.includes("EXCEEDS by"));
ok("and the margin either way is quantified", code.includes("h.margin"));
ok("but a bridge load class is still NOT converted to tonnes",
  src.includes("A weak bridge's load class is left for a person to check."));   // NARROWED 22 Oct 2026 (UI fix 7, fewer words)
ok("an uncomparable restriction says 'not comparable' rather than guessing",
  src.includes("not comparable"));
ok("and carries the reason it could not be compared", code.includes("h.note"));
ok("the vehicle's own figure is shown beside the limit",
  code.includes("h.vehicle_value"));
// NARROWED 22 Oct 2026 (UI fix 7, the user: "i dont want to much wording. and no info about api or backend stuff"): "advisory" stays on the screen; "never given to the router" is in the technical guide
ok("the panel says it is advisory and not fed to the router",
  src.includes("Advisory: within {data.match_m} m of the route, not necessarily on your side of the road.")
  && !src.includes("The router is never given this data") && _tg.includes("The router is never given this data"));
ok("a partial fetch is declared rather than passing as a clean check",
  code.includes("fetch_errors") && src.includes("Not a complete check: some data could not be read."));
// NARROWED (H1): the provider's short name comes from TENANT.restrictions, never a literal.
// NARROWED 3 Dec 2026 (L4 T21 · 3, John's yes to G3's card): a failure is one plain sentence through errSay, naming no
// source and never the server's own words (they go to the console)
ok("an unreachable service degrades to a note, not an error banner",
  src.includes('{errSay(dated ? "Planned closures could not be checked." : "Road restrictions could not be checked.", err === true ? null : err)}')
  && src.includes('if(j.error){ errLog("restrictions", 200, j.error); setErr(true); }')
  && !src.includes("could not be reached ({err})") && !src.includes("Tark Tee could not be reached"));
ok("a route with no hits says so explicitly rather than rendering nothing — closures or restrictions by provider",
  // NARROWED 22 Oct 2026 (UI fix 7, fewer words)
  // NARROWED 3 Dec 2026 (L4 T21 · 3): the line names no source ("No National Highways planned closures …" went)
  src.includes("`No restrictions within ${data.match_m} m of this route.`")
  && src.includes("`No planned closures within ${data.match_m} m of this route.`")
  && !src.includes("No ${prov}") && !src.includes("No Tark Tee restrictions"));
ok("H1: the panel's source line is the API's attribution, and the panel is absent for a tenant with no provider",
  src.includes("Source: {data.attribution || (TENANT.restrictions && TENANT.restrictions.attribution) || prov}.")
  && src.includes("if(!TENANT.restrictions) return null;") && !src.includes("Estonian Transport Administration"));
// REVERSED 22 Oct 2026 (UI fix 7, the user: "i dont want to much wording. and no info about api or backend stuff"): the count of records outside their dates left the screen; the technical guide names the field that carries it
ok("expired records are declared as excluded, not silently dropped",
  !code.includes("data.expired_or_future_excluded") && _tg.includes("expired_or_future_excluded"));

// ---- Phase 5a: gates, and the turnaround split -------------------------------
ok("the gate editor is present on the Locations panel",
  code.includes("saveGate") && code.includes("gateForm"));
ok("gates are only offered once a location exists — a gate needs a location_id",
  src.includes("Gates can be added once the location has been created"));
ok("a gate can be placed by clicking the map, like every other point in this app",
  code.includes("placeGateAt") && code.includes("gatePlaceRef"));
ok("gate placement is a separate click mode from node placement",
  code.includes("gatePlaceRef.current") && code.includes('modeRef.current === "add"'));
ok("leaving the Locations tab abandons a half-placed gate",
  src.includes('if(subTab !== "locations") setGatePlace(false)'));
ok("the three directions are offered by their meaning, not by their column value",
  src.includes("Entry only") && src.includes("Exit only") && src.includes("In and out"));
ok("induction time is editable per gate (B3)", code.includes("safety_minutes"));
ok("the flat gate-to-face allowance is editable per gate (B5)",
  code.includes("internal_travel_minutes"));
// copy replaced 2026-09-02 with the human's wording; the B5(c) statement survives
// NARROWED 22 Oct 2026 (UI fix 7, the user: "i dont want to much wording. and no info about api or backend stuff"): the 2026-09-02 copy shortened, B5(c) kept
ok("the UI says the flat allowance is IGNORED where a haul road is drawn — B5(c)",
  src.includes("<strong>Gate → face</strong>: drive to the face (not counted") && src.includes("when a haul road is drawn). Empty = 0."));
// REVERSED 10 Nov 2026 (F8, John "Yes, Q1–Q9"): the first field is "Check-in (min)", its hover "Minutes each lorry spends at
// the gate on arrival." (was "Induction (min)" / "Safety / briefing at this gate. Once per arrival.")
ok("the two gate fields carry their label copy (check-in since 10 Nov; gate to face unchanged)",
  src.includes('title="Minutes each lorry spends at the gate on arrival.">Check-in (min)</span>')
  && !src.includes("Safety / briefing at this gate. Once per arrival.")
  && src.includes("Drive from this gate to the face. Ignored if the route uses a drawn haul road."));
// §2 — old spelling accepted on read, never written
ok("the old 'Rail head' spelling is read as 'Railhead'",
  /const locTypeOf = \(t\) => \(t === "Rail head" \? "Railhead" : t\)/.test(code)
  && (code.match(/locTypeOf\(p\.loc_type\)/g) || []).length >= 2);
ok("...and appears nowhere else in the app", (code.match(/"Rail head"/g) || []).length === 1);
ok("a deactivated gate is shown as deactivated rather than just missing",
  src.includes("deactivated"));

ok("routes can select a gate at each end", code.includes("RouteGates")
  && code.includes("origin_gate_id") && code.includes("dest_gate_id"));
ok("'no explicit choice' is an offered option, not an empty select",
  src.includes("Default for this site"));
ok("B2: a blocked route says so on the collapsed row, not only when expanded",
  src.includes("gate blocked") && code.includes("r.gate_blockers"));
// 13 Oct 2026 (W3, narrowed): plain words for the same two warnings
ok("and the blocker text names what is wrong",
  src.includes("This route cannot be routed"));
ok("changing a gate warns that the stored route is now stale",
  src.includes("this route still goes to the old gate until it is routed again"));

ok("the turnaround cell reads the backend's total, never its own sum",
  code.includes("r.turnaround_hr") && !code.includes("load_minutes + r.unload_minutes"));
ok("the turnaround breakdown comes from the backend's parts",
  code.includes("r.turnaround_parts"));
ok("the tooltip explains a drawn-road cycle rather than hiding the missing allowance",
  src.includes("not a flat allowance"));
ok("the 125% lesson is recorded where the total is displayed",
  src.includes("125%"));
// REVERSED 22 Oct 2026 (UI fix 7, the user: "i dont want to much wording. and no info about api or backend stuff"): the factors panel (Diagnostics) is gone; the guide says its figure is load/unload minutes
ok("the factors panel no longer calls its load+unload figure 'turnaround'",
  !code.includes("v.turnaround_hr") && !code.includes("v.unloading_hr") && _tg.includes("load/unload minutes"));

// ---- 8. 2.5b: the page architecture -------------------------------------------
// The left rail replaced the tab row, My submissions and Approvals became one page,
// routes became editable and factors.json became editable. Everything here is
// source-level: there is no browser in this harness, so what can be proved is that the
// wiring exists and that the two things that would break silently — the shared Mapbox
// instance and the scope of a withdraw — are still right.

// 8a. the rail
ok("the nav is four groups in order: Plan, Track, Data, Map",
  (code.match(/group: "(Plan|Track|Data|Map)"/g) || []).join(",") === 'group: "Plan",group: "Track",group: "Data",group: "Map"');
ok("⭐ only the Data group is admin-gated", /group: "Data", admin: true/.test(code)
  && (code.match(/admin: true/g) || []).length === 1);
ok("an admin-only page falls back to the dashboard rather than a blank screen",
  code.includes("if(!allowed.has(page)) setPage(\"dashboard\")"));
ok("the rail collapses and the page survives a refresh",
  code.includes('localStorage.getItem("modus_page")') && code.includes('localStorage.setItem("modus_rail"'));
ok("the pending count badges Forecasts for approvers only",
  code.includes('it.id === "forecasts" && canApprove && pending > 0'));

// 8b. ⭐ ONE Mapbox instance across Locations / Routes / Zones
// Three nav entries, one component. Rendering DataManagement in three separate
// branches would unmount and remount it on every switch — the map would reload its
// style, lose its sources and jump back to the default viewport. This is the
// assertion that catches that.
ok("⭐ Locations/Routes/Zones render exactly ONE <DataManagement>",
  (code.match(/<DataManagement/g) || []).length === 1);
ok("...selected by DATA_PAGES, not by three separate branches",
  code.includes("DATA_PAGES.includes(page) && canApprove") &&
  /const DATA_PAGES = \["locations", "routes", "zones"\]/.test(code));
ok("...and the page reaches it as a prop", /<DataManagement meta=\{meta\} who=\{who\} subTab=\{page\}/.test(code));
ok("the old in-component sub-tab bar is gone",
  !code.includes('["zones", "Zones", zoneList.length]'));
// A map click that opens a node, or "create a route from here", still switches page
// from inside the component. Each of those must tell the rail too, or the rail and the
// panel disagree about which page you are looking at.
ok("⭐ an internal page switch tells the rail as well",
  code.includes("const setSubTab = (t) => { setSubTabState(t); if(onSubTab) onSubTab(t); }"));
ok("...and a page change from the rail is mirrored inward",
  /if\(propSubTab && propSubTab !== subTab\) setSubTabState\(propSubTab\)/.test(code));

// 8c. Forecasts — My submissions and Approvals, merged
// NARROWED 11 Oct 2026 (the carbon target line: the render harness hands it in as initialTarget)
ok("there is one Forecasts page, not two lists",
  code.includes("function Forecasts({ meta, who, access, onEdit, onChanged, initialCost, initialRows, initialTarget })")
  && !code.includes("function MySubmissions") && !code.includes("function Approvals("));
ok("lines group per route + discipline + section, not per month",
  code.includes('const key = [r.route_id, disc, sect].join("|")'));
ok("a group spanning several statuses reads Mixed rather than picking one",
  code.includes('e.statuses.size === 1 ? [...e.statuses][0] : "Mixed"'));
ok("⭐ withdraw is scoped to the months the row shows, never 1..count",
  code.includes('from: String(g.minMonth), to: String(g.maxMonth)'));
ok("⭐ a submitter withdraws only its own lines; an approver is not narrowed",
  code.includes('if(!canApprove) p.set("submitted_by", who)'));
// 11 Oct 2026: the demo stores submitters as "IPT3 planner", and the Submit page printed it raw
// ("…earthworks / WS1 (IPT3 planner)") — a team id on screen. Every place that SHOWS a submitter goes
// through teamText(); the comparisons with `who` and the withdraw filter keep the stored value.
ok("🔴 the route's other lines on Submit show the submitter through teamText (no IPTn on screen)",
  code.includes('${s.submitted_by ? " (" + teamText(s.submitted_by) + ")" : ""}')
  && !code.includes('" (" + s.submitted_by + ")"'));
ok("🔴 the save caution, withdraw prompt, row title, row menu and CSV show teamText(submitter)",
  code.includes(', submitted by ${teamText(l.submitted_by)}') && !code.includes(', submitted by ${l.submitted_by}')
  && code.includes('(submitted by ${teamText(g.submittedBy)})') && !code.includes('(submitted by ${g.submittedBy})')
  // 13 Oct 2026 (W6, narrowed): the row title is the details' "Submitted by" line
  && code.includes('<RdItem t="Submitted by">{`${teamText(g.submittedBy) || "—"}') && code.includes('note={`Submitted by ${teamText(g.submittedBy) || "—"}')   // NARROWED 27 Oct 2026: the note is RowMenu's
  && !/Submitted by \$?\{g\.submittedBy/.test(code)
  && code.includes('g.months, g.status, teamText(g.submittedBy),'));
ok("...the Forecasts search finds a line by its team NAME as well as the stored value",
  code.includes('${g.submittedBy} ${teamText(g.submittedBy)}`.toLowerCase()'));
ok("...the signed-in name under the rail goes through teamText too",
  code.includes('{teamText(who) || "—"}</span>'));
ok("...and ownership still compares the STORED submitter (teamText is display only)",
  code.includes('const own = g.submittedBy === who;') && code.includes('(!f.mine || g.submittedBy === who)'));
ok("⭐ a rejection without a reason is refused, not stored blank",
  code.includes('A rejection needs a reason — nothing was changed.'));
ok("edit hands back the whole year span, not one year",
  /onEdit\(\{ routeId: g\.routeId, year: g\.fromYear, toYear: g\.toYear/.test(code));
ok("approve/reject are shown only to approvers",
  (code.match(/canApprove && g\.status !== "(Approved|Rejected)"/g) || []).length === 2);

// 8d. Config — the editable copy of factors.json
ok("the Config page saves the whole document to the admin endpoint",
  code.includes("`${API}/admin/config/factors${qs}`") && code.includes('method: "PUT"'));
ok("...and can put the file back", code.includes("admin/config/factors/reset"));
ok("⭐ it says the file is only the seed once the row exists",
  // NARROWED 30 Nov 2026 (L4 T33, T26 card 2): "changed from the defaults" is a plain line of words, no chip
  src.includes("Reset to defaults…") && src.includes('<span data-cfg-differs="1">changed from the defaults</span>') && !src.includes("differs from the file in the repo"));   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): question 6
ok("a raw JSON tab exists for what the forms do not cover",
  code.includes('["raw", "Everything (JSON)"]'));
ok("bad JSON in the raw tab is refused before it is sent",
  code.includes('setRawErr("Not valid JSON: "'));
ok("the vehicle id is not editable — baked geometry is keyed on it",
  !/<input[^>]*value=\{k\}/.test(src) && _tg.includes("so they cannot be renamed"));   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): the screen note left; the id is still never an input, and the technical guide says why

// 8e. route editing in place
ok("a route row can be edited", code.includes("startEditRoute") && code.includes("saveRouteEdit"));
ok("⭐ the impact is fetched and confirmed BEFORE the write",
  code.indexOf("/impact") < code.indexOf('method: "PATCH"') && code.includes("Continue?"));
ok("the write is a PATCH of the changed fields, not a delete and re-create",
  code.includes('method: "PATCH"') && !code.includes("recreateRoute"));
ok("the route id itself is not editable while editing",
  code.includes("disabled={!!editingRoute}"));

// 8e-ter. 2026-09-09: changing which VEHICLES a route is baked for.
//
// The reported bug was "edit route cannot change vehicle", and the guard that caused it
// was deliberate -- the panel hid the tick-boxes whenever editingRoute was set. Removing
// a guard is exactly the kind of change that leaves no textual trace if it regresses, so
// the retired guard is asserted ABSENT rather than the new behaviour merely asserted
// present. Reversed from what it said before this shipped; never delete an assertion.
ok("🔴 the vehicle tick-boxes are no longer hidden while editing a route",
  !code.includes("{!editingRoute && ("));
ok("...and the panel says what ticking and unticking now MEAN while editing",
  src.includes("tick to route, untick to remove"));   // 13 Oct 2026 (W3, narrowed): plain words

// The edit set is separate state. Sharing rVehicles would have been one line shorter and
// would have silently re-pointed the network-wide Bake all button at whatever the route
// under edit happens to carry -- while its own tooltip still said the list came from the
// Create panel.
ok("⭐ the edited vehicle set is its OWN state, not rVehicles",
  code.includes("const [eVehicles, setEVehicles]") && code.includes("const toggleEVehicle"));
{
  const i = code.indexOf("const bulkBake = async");
  const j = code.indexOf("const clearRoutes", i);
  const body = i >= 0 && j > i ? code.slice(i, j) : "";
  ok("🔴 bulk bake still reads rVehicles and never the edit set",
    body.includes("rVehicles.length ? rVehicles") && !body.includes("eVehicles"));
}

{
  const i = code.indexOf("const saveRouteEdit = async");
  const j = code.indexOf("const deleteRoute = async", i);
  const body = i >= 0 && j > i ? code.slice(i, j) : "";
  ok("the save computes BOTH directions of the vehicle diff against what is cached",
    body.includes("Object.keys(cur.profiles || {})")
    && /const add = eVehicles\.filter/.test(body)
    && /const drop = had\.filter/.test(body));
  // A move clears every profile server-side. Restoring affected.profiles afterwards --
  // which is what this did before the diff existed -- would bring back a profile the
  // user had just unticked, and the route list would show it as though nothing happened.
  ok("🔴 a moved route re-bakes the NEWLY TICKED set, not the profiles it used to have",
    body.includes("const toBake = moved ? eVehicles : add") && !body.includes("rebakeAffected"));
  // Without route_id this call clears the profile from EVERY route in the network. The
  // parameter is the whole point of the backend half of this change.
  ok("🔴 dropping a vehicle clears geometry for THIS ROUTE only",
    /clear-geometry/.test(body)
    && /route_id: editingRoute, profile: prof/.test(body));
  // 13 Oct 2026 (W3, narrowed): plain words
  ok("the confirm names the forecast lines a dropped vehicle leaves reading 'not routed'",
    body.includes("forecast_vehicles") && body.includes("not routed"));
  ok("...and warns when the last vehicle is being removed",
    body.includes("NO routed vehicle at all"));
}
ok("each tick-box says whether it will be baked, removed, or is already baked",
  code.includes('"will be routed"') && code.includes('"will be removed"'));   // 13 Oct 2026 (W3, narrowed): plain words
ok("the Save button shows the vehicle change before the confirm dialog does",
  code.includes("Save changes · "));

// 8e-bis. the names the UI calls things
// Renaming a page and leaving its old name in a hint is exactly the dangling-text
// failure that source-level assertions exist to catch; it has bitten twice already.
ok("⭐ no visible text still points at the retired 'Data Management tab'",
  !src.includes("Data Management tab") && !/in Data\s+Management/.test(src));
ok("...and nothing calls the data pages 'sub-tabs' to the user",
  !/sub-tab/i.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "")));

// 8f. the shared page furniture
ok("one PageHeader component, and every portal page uses it",
  (code.match(/function PageHeader\(/g) || []).length === 1
  && (code.match(/<PageHeader/g) || []).length >= 6);
// The layout pass is only worth anything if it is the ONLY way a page titles itself.
// A page that hand-rolls its own heading drifts on font size, spacing and colour, which
// is exactly what 2.5b was asked to stop.
ok("⭐ no portal page hand-rolls its own heading any more",
  !/<h1 className="text-lg font-bold/.test(code) && !/<h2 className="text-lg font-bold/.test(code));
ok("there is a shared empty state", code.includes("function EmptyState("));

// ---- 4f. 10 Sep evening — the fuel widget, target rate and Quote + BAF ---------------
const _fwBody = code.slice(code.indexOf("function FuelWidget("), code.indexOf("function LookAhead("));
// 17 Oct 2026 (UI fix 2, finding 2): the BAF figure's "no share" grey is the token (identical in Ink; 3.42:1 -> 6.25:1 in Dark)
ok("UI fix 2 (#2): the fuel card's BAF figure reads var(--navy) or var(--muted), never the light-look grey literal",
  _fwBody.includes('style={{ color: sum.baf_pct != null ? "var(--navy)" : "var(--muted)" }} title={baseTxt}>{bafTxt}</span>') && !/#64748b/i.test(_fwBody));
const _ctBody = code.slice(code.indexOf("function CostingTab("), code.indexOf("function ConfigPage("));
ok("⭐ ONE FuelWidget component, mounted THREE times: Commit (compact), Account (strip), Config (config)",
  (code.match(/function FuelWidget\(/g) || []).length === 1 && (code.match(/<FuelWidget\b/g) || []).length === 3
  && /<FuelWidget mode="compact"/.test(_laBody) && /<FuelWidget mode="strip"/.test(_laBody) && /<FuelWidget mode="config"/.test(_ctBody));
// NARROWED (H1): the attribution is the provider the API names (idx.provider.label) — the
// bulletin for EU-27, DESNZ for GB — and the widget carries no country fallback of its own.
ok("...the widget reads /fuel-index and never the feed host; it names the provider the API gives it",
  _fwBody.includes("fetch(`${API}/fuel-index?lazy=") && !/eurooilwatch\.com/i.test(code)
  && _fwBody.includes("const prov = idx.provider || (idx.auto_available ? TENANT.fuel_provider : null);")
  // NARROWED 28 Oct 2026 (no supplier names on a screen): the provider in plain words (FUEL_PROVIDER_WORDS), was prov.label
  && _fwBody.includes("(prov ? (FUEL_PROVIDER_WORDS[prov.key] || \"weekly price\") : \"automatic index\")") && !_fwBody.includes("EU Weekly Oil Bulletin via EuroOilWatch")
  && code.includes('const FUEL_PROVIDER_WORDS = { desnz: "Weekly UK pump price", eu_bulletin: "Weekly EU price" };') && !_fwBody.includes("prov.label"));
ok("H1: no fallback to Estonia in the widget — a tenant with no country reads 'no country'",
  !_fwBody.includes('fuelS.country || "EE"') && _fwBody.includes('const country = noCountry ? "no country" : rawCountry;')
  && _fwBody.includes("no country set"));
ok("H1: the widget shows the ex-VAT figure when the API derives one (DESNZ pump prices include VAT)",
  _fwBody.includes("idx.ex_vat_per_l") && _fwBody.includes("ex-VAT"));
ok("...settings go to PUT /fuel-index/settings; manual index, refresh and reset-base are ADMIN calls with the token",
  _fwBody.includes('put("/fuel-index/settings"') && _fwBody.includes('"/admin/fuel-index/manual"')
  && _fwBody.includes('"/admin/fuel-index/refresh?sync=1"') && _fwBody.includes("/admin/fuel-index/reset-base?")
  && /token=\$\{encodeURIComponent\(token\)\}/.test(_fwBody));
ok("...the yard and share boxes are typeable by approvers only, and an emptied box sends null (not 0)",
  _fwBody.includes("access.can_approve") && /const v = draft\[k\] === "" \? null : numOr\(draft\[k\], null\)/.test(_fwBody));
ok("...it says 'Index unavailable' with no price, 'stale' after 8 days, and why there is no BAF",
  _fwBody.includes("Index unavailable") && _fwBody.includes(">stale<") && _fwBody.includes("set a base on Confirm week")
  && _fwBody.includes("type a fuel share"));
ok("...and it polls `refresh` while the server's background fetch runs — never blocks on it",
  _fwBody.includes("rf.running") && _fwBody.includes("setTimeout(() => load(false).then(poll), 3000)"));
ok("🔴 nothing is seeded in the page: no 25 % share and no €1.9x price as a default",
  !/share_pct[^\n]{0,40}25\b/.test(_fwBody) && !/1\.9\d/.test(_fwBody) && !/1\.9\d/.test(_ctBody));
// REVERSED 25 Nov 2026 (the Look-ahead rethink, B1, card 2): SEVEN figures (seven across from 1,000 px of the strip's own
// width), the widget right of the tonne-miles; the target lines, the partial price and the fuel surcharge move into the
// Planned cost "i" (its value), never on the strip; "BAF" is gone from the Look-ahead's screens
ok("the Commit strip is seven figures with the widget right of the tonne-miles, and the Planned cost \"i\" counts target lines and gives the fuel surcharge",
  !_laBody.includes("xl:grid-cols-8") && html.includes(".fig-strip.la-figs:not(.la-figs-4){grid-template-columns:repeat(7,minmax(0,1fr));}")
  && _laBody.indexOf('label={DU() === "mi" ? "Tonne-miles" : "Tonne-km"}') < _laBody.indexOf('<FuelWidget mode="compact"')
  && _laBody.indexOf('<FuelWidget mode="compact"') < _laBody.indexOf('label="Planned cost"')
  && _laBody.includes("lines at the target rate.") && _laBody.includes("With the fuel surcharge: ${CUR()}${grp(totals.eur_adj)}.") && !_laBody.includes("+ BAF"));   // NARROWED 10 Nov 2026 (wave 2, finding 20): money against the symbol ("£57,833")
ok("...the expanded Commit row and the Account cell print '+ BAF' as a SECOND figure and mark a target-priced line",
  // 13 Oct 2026 (W6, narrowed): the Commit row's BAF is its own line in the details
  // NARROWED 25 Nov 2026 (B1, Q18): "fuel surcharge", never "BAF", on the Look-ahead's own screens
  _laBody.includes('<RdItem t="Plus the fuel surcharge">{wd.eur_adj != null ? `${CUR()}${grp(wd.eur_adj)}` : null}</RdItem>') && _laBody.includes("+ fuel surcharge {CUR()}{grp(r.planned_eur_adj)}")   // NARROWED 10 Nov 2026 (wave 2, finding 20): money against the symbol ("£57,833")
  && _laBody.includes('r.rate_source === "target"') && _laBody.includes('c.rate_source === "target"'));
ok("...and the Account footer says the quote is never replaced and € var is against the quote",
  // 13 Oct 2026 (W3, narrowed): the Account footer moved to the Planned cost header's info box (la.cost_quote)
  src.includes("the quote is never replaced") && src.includes("The cost variance compares the actual against the quote") && _laBody.includes('<InfoTip id="la.cost_quote"'));
ok("the Account strip is mounted above the KPI grid; the widget is passed the page's own costing block",
  // NARROWED 10 Nov 2026 (wave 3, 16 Oct item 24, mockup card 2): the first card's caption is in words
  // NARROWED 25 Nov 2026 (B1, card 2): the first figure is "Delivered" with its label over it
  _laBody.indexOf('<FuelWidget mode="strip"') < _laBody.indexOf('<LaKpi label="Delivered"')
  && (_laBody.match(/initial=\{page && page\.costing\}/g) || []).length === 2);
ok("Config has a 'Costing · fuel' tab whose target rate saves to PUT /admin/costing/target with the admin token — not inside the factors document",
  code.includes('["costing", "Costing · fuel"]') && _ctBody.includes("/admin/costing/target${qs}")
  && !_ctBody.includes("admin/config/factors") && _ctBody.includes("Save target rate"));
ok("...three target inputs; a blank sends null (clears), and the copy says target is used ONLY where the route has no rate",
  (_ctBody.match(/rate_eur_per_(load|t|km)/g) || []).length >= 6 && _ctBody.includes('if(draft[k] === ""){ body[k] = null; return; }')
  && _ctBody.includes("Used only for routes with no rate of their own, marked \"target\"."));   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): shorter
ok("the route form says a typed rate is used alone and never mixed with the target",   // NARROWED 22 Oct 2026 (UI fix 7, fewer words): "added together", blank = the target
  code.includes('Rates are added together. Blank = the target rate from Config, marked "target".') && !code.includes("A typed rate here is used ALONE"));
ok("LookAhead now receives the role (for the widget's typeable boxes)", /<LookAhead meta=\{meta\} who=\{who\} access=\{role\} \/>/.test(code));
ok("🔴 no fuel on the public map: map/index.html has no widget, no fuel-index, no BAF",
  !/FuelWidget|fuel-index|\bBAF\b/.test(fs.readFileSync(path.join(__dirname, "..", "..", "map", "index.html"), "utf8").replace(/\r\n?/g, "\n")));

// ---- 4g. 10 Sep night — the fair-price model on the page -------------------------------
// NARROWED (H1): the field list is FAIR_FIELDS_FOR(), a function — CUR() and DU() are the
// tenant's and land with /api/meta, so a module constant would print the defaults.
const _fpBody = code.slice(code.indexOf("const FAIR_FIELDS_FOR = "), code.indexOf("function ConfigPage("));   // the field list sits just above the component
ok("⭐ ONE FairPriceSection, mounted once inside the Costing tab, editing doc.fair_price through the page's upd()",
  (code.match(/function FairPriceSection\(/g) || []).length === 1 && (code.match(/<FairPriceSection\b/g) || []).length === 1
  && _ctBody.includes("<FairPriceSection doc={doc} upd={upd} fileDoc={fileDoc}") && _fpBody.includes("d.fair_price = JSON.parse(JSON.stringify(fileFp))"));
ok("...it saves through the factors document (the page's Save + admin token), never its own endpoint",
  !_fpBody.includes("fetch(") && !_fpBody.includes("Saved with the page's Save button (admin token)") && _fpBody.includes("upd && upd(d =>"));   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): the "(admin token)" note left; it still writes through the page document
ok("...the four money coefficients, the three consumption figures, the uplift and both month pickers are editable",
  ["driver_eur_per_h", "vehicle_standing_eur_per_h", "running_eur_per_km", "margin_pct"].every(k => _fpBody.includes(`"${k}"`))
  && _fpBody.includes("l_per_100km_per_tonne") && _fpBody.includes("f.consumption.rigid.l_per_100km_empty") && _fpBody.includes("f.consumption.artic.l_per_100km_empty")
  && _fpBody.includes("winter_consumption_uplift_pct") && _fpBody.includes('monthsBox("winter_months"') && _fpBody.includes('monthsBox("thaw_months"'));
ok("...and says which three are assumptions", (_fpBody.match(/ASSUMPTION/g) || []).length === 3);
ok("...a live document without the block shows the file's values and says so",
  _fpBody.includes("const fp = (doc && doc.fair_price) || fileFp") && _fpBody.includes("These are the starting values. Save once to keep them."));   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): plain words
ok("the Look-ahead prints the fair figure as a THIRD figure, marked 'model': KPI caption, expanded row, Account column",
  // 13 Oct 2026 (W6, narrowed): the Commit row's fair figure is the details' "Fair cost (model)" line
  // NARROWED 25 Nov 2026 (B1, card 2): the strip's second line "fair price £47,276" ("model" is in its "i")
  _laBody.includes("`fair price ${CUR()}${grp(totals.fair_eur)}`") && _laBody.includes('<RdItem t="Fair cost (model)">{wd.fair_eur != null && c.fair ? `${CUR()}${grp(wd.fair_eur)}') && _laBody.includes("Fair {CUR()} <span")
  && _laBody.includes("{CUR()}{grp(r.planned_fair_eur)}"));   // NARROWED 10 Nov 2026 (wave 2, finding 20): money against the symbol ("£57,833")
ok("...with the winter and thaw flags on the Account cell and the expanded row",
  _laBody.includes('(r.fair_flags || []).includes("WINTER")') && _laBody.includes('(r.fair_flags || []).includes("THAW")')
  // 13 Oct 2026 (W6, narrowed): the expanded row's flags are words through fairWords (winter, thaw)
  && _laBody.includes("fairWords(c.fair.flags)") && src.includes('(flags || []).includes("THAW") ? "thaw restrictions may apply"'));
// 13 Oct 2026 (W3, narrowed): plain words
// NARROWED 25 Nov 2026 (B1, Q18): lorry, not vehicle
ok("...an unbaked line prints — with the reason, never a number", _laBody.includes("No fair price: the route is not routed yet for this lorry, or the diesel index is missing"));
// 13 Oct 2026 (W3, narrowed): the footer moved to the Fair column's info box (la.cost_fair)
ok("...and the Fair column's info box calls it a floor for negotiation, never a quote", src.includes("A floor for negotiation, never a quote.") && _laBody.includes('<InfoTip id="la.cost_fair" />'));
ok("the Config page hands the file document to the tab (for the fallback values)", code.includes("setFileDoc(j.file || null)"));

// ---- 11 Sep pm: the big-screen Dashboard ---------------------------------------------
const _tdBody = src.slice(src.indexOf("function DashboardToday("), src.indexOf("function DashboardStockChart("));
// 13 Oct 2026 (W3, narrowed): the hover title became an info box; none is bare still
ok("🔴 every KPI figure carries an info box (was: a hover title) — none is bare",
  _dbBody.split("<Fig ").slice(1).length >= 16 && _dbBody.split("<Fig ").slice(1).every(chunk => chunk.slice(0, chunk.indexOf("/>")).includes("info={{ id: \"")));
ok("🔴 no KPI figure is truncated: no `truncate` on a Fig, the value is nowrap with a clamp() size, two per row",
  // 14 Oct 2026 (narrowed): the clamp() size moved from the inline style to CSS (.fig-val), so the big screen can scale it
  !/kpi-num[^"]*truncate/.test(_dbBody) && _dbBody.includes('kpi-num font-bold whitespace-nowrap fig-val') && /\.fig-val\{font-size:clamp\(1\.1rem,1\.45vw,1\.7rem\);\}/.test(html)
  && _dbBody.includes('<div className="grid grid-cols-2 gap-x-4 gap-y-3">{children}</div>'));
// 13 Oct 2026 (W3, narrowed): the exact figure rides in the info box's value line
ok("millions print compact (bigNum) with the exact figure in the info box",
  /const bigNum = /.test(src) && _dbBody.includes("bigNum(K.totT)") && _dbBody.includes("value: `Exactly ${grp(K.totT)} t`"));
ok("the four KPI groups: Delivered to date · Volume · Cost · Carbon",
  // NARROWED 2 Dec 2026 (L4 card T19 · 2): the Delivered group's title carries the cut's date ("to 22 Nov"), so it is a node
  ['title={<>Delivered to date{K.deliveredPct != null && <span className="fig-group-d"> to {K.cutWords}</span>}</>}', 'title="Volume"', 'title="Cost"', 'title="Carbon"'].every(t => _dbBody.includes(t)));
// 2 Dec 2026 (L4 cards T19 · 2 and 5): Delivered to date on ONE dated basis, the third share set apart, figures in ink
ok("⭐ L4 T19 · 2: tonnes moved count to the same cut as the share beside them (actualToCut, 'reported to <cut>'); the reported-months share sits apart under 'On another basis: reported months only', in the Dashboard fold and on the big screen",
  (_dbBody.match(/bigNum\(K\.deliveredPct != null \? K\.actualToCut : K\.actualT\)/g) || []).length === 2
  && (_dbBody.match(/`reported to \$\{K\.cutWords\}`/g) || []).length === 2
  && (_dbBody.match(/<div className="fig-apart-cap">On another basis: reported months only<\/div>/g) || []).length === 2
  && (_dbBody.match(/label="of plan, reported months"/g) || []).length === 2 && !_dbBody.includes('label="on reported months"')
  && /\.fig-apart\{grid-column:1\/-1;border-top:1px solid var\(--line\);/.test(html));
ok("🔴 L4 T19 · 2: a route row's detail reads the dated pair, then the whole plan (the cell is already to the cut)",
  _dbBody.includes("`${grp(r.actualCut)} t reported of ${grp(r.tCut)} t planned to ${K.cutWords} · ${grp(r.t)} t planned in all`"));
ok("⭐ L4 T19 · 5: no figure and no group title in the 'All the figures' groups is green: Delivered to date and Carbon in ink, the route table's Delivered % in ink",
  !_dbBody.includes('tone="var(--ok-text)"') && (_dbBody.match(/<Group title="Carbon" tone="var\(--ink\)">/g) || []).length === 2
  && !_dbBody.includes('<span style={{ color: "var(--ok-text)" }}>{r.deliveredPct.toFixed(0)} %</span>') && _dbBody.includes("<span>{r.deliveredPct.toFixed(0)} %</span>"));
ok("🔴 delivered to date is the SERVER's actual_tonnes summed — never a share of the forecast, None until reported",
  _dbBody.includes("if(r.actual_tonnes != null){ T.actualT = (T.actualT || 0) + r.actual_tonnes;") && _dbBody.includes('K.actualT == null ? "—"')
  && !_dbBody.includes("actual_qty *") );
ok("the Today strip reads /api/lookahead (commit bucket, restrictions OFF) in its own fetch, and a failure never hides the programme figures",
  _dbBody.includes("fetch(`${API}/lookahead?bucket=commit&restrictions_on=0`)") && _dbBody.includes("setWeekErr(") && _dbBody.includes("<DashboardToday meta={meta} week={weekShown} err={weekErr}")   // NARROWED 2 Nov 2026 (Sites filter): the week the Dashboard shows is cut by the sites picked
  );
ok("...today's rows are the day rows whose date is the server's `today` — the server's tonnes, trips, vehicles per day, nothing derived",
  _tdBody.includes("d.day_date !== today") && _tdBody.includes("tonnes: dv.tonnes, trips: dv.trips, vehicles: dv.vehicles")
  && !_tdBody.includes("/ payload") && !_tdBody.includes("payload_t *"));
ok("...with this week to date and last week's account (the server's actual_t, reported, delivered, hold band)",
  _tdBody.includes("This week to date") && _tdBody.includes("acct.actual_t") && _tdBody.includes("acct.hold_band"));
ok("...and the small map is the Look-ahead's CommitMap, title and height as props, defaults unchanged for the Look-ahead",
  // 14 Oct 2026 (narrowed): + `fill`, the big screen's map takes its whole card (the default is unchanged)
  _tdBody.includes('<CommitMap meta={meta} bucket="commit"') && src.includes("function CommitMap({ meta, bucket, tick, lines, title, height, flush, fill, today, sub })")   // NARROWED 8 Nov 2026 (2.1-13): + today, sub
  && src.includes('{title || "This week\'s movements"}') && src.includes("height: height || 380"));
ok("🔴 cost never reaches the map: no €, eur, fair or rate anywhere in CommitMap (its hover carries quantity and trips only)",
  !/€|\beur\b|_eur|fair|rate_|\brates?\b|planned_units|eur_units/i.test(_cmBody) && _cmBody.includes("trips`).join"));
ok("big-screen mode: fullscreen requested (never required), filters and the table hidden, both reads refreshed every 5 minutes, Esc leaves",
  _dbBody.includes("requestFullscreen") && _dbBody.includes("REFRESH_MS") && src.includes("const REFRESH_MS = 5 * 60 * 1000")
  // 10 Oct 2026 NARROWED: the filters sit in the header (three that matter) with the rest behind "More filters",
  // and the route table is a collapsed section of the working view — both are still gated on !wall
  && _dbBody.includes("{!wall && <>") && _dbBody.includes("More filters ▾") && _dbBody.includes("{!wall && <AppliedChips")
  && _dbBody.includes('data-dash-table="1"') && _dbBody.indexOf('data-dash-table="1"') < _dbBody.indexOf("      ) : (\n        <>\n")
  && _dbBody.includes('e.key === "Escape"') && _dbBody.includes("fullscreenchange"));
ok("interactive: a route row (or a Top-routes bar) narrows the charts and figures to that line; the table stays whole; a chip clears it",
  _dbBody.includes("const narrowed = lineKey ? filtered.filter(r => keyOf(r) === lineKey) : filtered;")
  // 13 Oct 2026 (W6, narrowed): the click rides on RowDetails' rowProps; the chevron stops it (stopPropagation)
  && _dbBody.includes("rowProps={{ onClick: () => pick(r.key),") && _dbBody.includes("pick(topN[els[0].index].key)") && src.includes("onClick={(e) => { e.stopPropagation(); onToggle(); }}")
  && _dbBody.includes("✕ show all") && _dbBody.includes("filtered.forEach(r => {") && _dbBody.includes("narrowed.forEach(r => {"));
ok("a Delivered-against-plan chart (planned t as bars, reported t over them) and a Delivered column in the table",
  _dbBody.includes("Delivered against plan") && _dbBody.includes("actualM") && _dbBody.includes('setSort("deliveredPct")'));
ok("nothing on the Dashboard writes", !/fetch\(`\$\{API\}[^`]*`,\s*\{\s*method/.test(_dbBody + _tdBody + _dsBody));

// ---- 2026-09-14: the user guide is reachable from the app --------------------
// It has been served at /help/ since 10 Sep and NOTHING linked to it: the only way in
// was to type the URL. That is why the human could not find it.
// NARROWED 14 Oct 2026 (D9): the rail and, on a phone, the More sheet (the rail is not drawn there) — once each
ok("\u2b50 the rail links to the user guide at /help/, exactly once (and the phone's More sheet once)",
   (src.match(/href=\{"\/help\/\?role="/g) || []).length === 2
   && (src.slice(src.indexOf("function PhoneMore("), src.indexOf("function DeskOnly(")).match(/href=\{"\/help\/\?role="/g) || []).length === 1);
ok("...carrying the signed-in role, so the guide opens on the right view",
   /href=\{"\/help\/\?role=" \+ encodeURIComponent\(\(role && role\.role\) \|\| ""\)\}/.test(src)
   && (src.match(/href=\{"\/help\/\?role=" \+ encodeURIComponent\(\(role && role\.role\) \|\| ""\)\}/g) || []).length === 2);
ok("...as an ANCHOR, not a NAV entry \u2014 /help/ is a separate document, not a React view, "
   + "so a 'help' id would fail the allowed-page check and bounce to the dashboard",
   !/\{\s*id:\s*"help"/.test(src) && /<a href=\{"\/help\//.test(src));
ok("...opening in a new tab, with rel=noopener, so the app's state is not lost",
   /\/help\/\?role=[\s\S]{0,120}target="_blank"/.test(src) && /\/help\/\?role=[\s\S]{0,140}rel="noopener/.test(src));

// ---- 2026-09-14: deep links. The guide links at a screen, so the URL names the page. ----
ok("\u2b50 the hash names the page, and the id list is DERIVED from NAV so the two cannot drift",
   /const PAGE_IDS = new Set\(NAV\.flatMap/.test(src) && /function pageFromHash\(\)/.test(src));
// ⚠️ 2026-09-15 — NARROWED, NOT DELETED (lesson 1). The hash gained an optional "/n"
// screen suffix, so the id check moved into hashParts(); it is still a PAGE_IDS check and
// an unknown id still yields null.
ok("...an unknown hash is ignored rather than blanking the app",
   /PAGE_IDS\.has\(id\) \? \{ page: id, rest, query: [^}]*\} : \{ page: null, rest: "", query: "" \}/.test(src)   // NARROWED 2 Nov 2026: hashParts also reads a "?sites=" query
   && /function pageFromHash\(\)\{ return hashParts\(\)\.page; \}/.test(src));
ok("...the hash wins over the remembered page on first load, and the remembered page is "
   + "still the fallback",
   /const h = pageFromHash\(\);\s*\n\s*if\(h\) return h;[\s\S]{0,160}localStorage\.getItem\("modus_page"\)/.test(src));
ok("\U0001f534 ...and it REPLACES rather than pushes \u2014 the rail is not browser history",
   /history\.replaceState/.test(src) && !/history\.pushState/.test(src));
ok("...a hashchange (a second link from the guide into the same tab) moves the page",
   /addEventListener\("hashchange"/.test(src) && /removeEventListener\("hashchange"/.test(src));

// ---- 2026-09-15: the big screen is four sections, three ways ------------------------
ok("0915: four sections, named, in the page's own order",
   /const DASH_SECTIONS = \[/.test(src)
   && ["today", "kpis", "charts", "stock"].every(k => new RegExp(`key: "${k}"`).test(src))
   && (src.match(/\{ key: "(?:today|kpis|charts|stock)",/g) || []).length === 4
   // 14 Oct 2026 (narrowed): a FIFTH, More charts, added LAST so #dashboard/1 … /4 keep their screens
   // 17 Oct 2026 (narrowed): a SIXTH, Simulation, added LAST after it, so #dashboard/1 … /5 keep their screens
   && /\{ key: "stock",  title: "Stockpiles" \},\n  \{ key: "more",   title: "More charts" \},\n  \/\/ 17 Oct 2026 \(the user\): the Simulation, added LAST[^\n]*\n  \{ key: "sim",    title: "Simulation" \},\n\];/.test(src));
ok("0915: every one of the six (14 Oct: five; 17 Oct: six) is wrapped, and each wraps a DIFFERENT index",
   (src.match(/<WallSection show=\{sectionShown\(/g) || []).length === 6
   && [0, 1, 2, 3, 4, 5].every(i => new RegExp(`sectionShown\\(${i}\\)`).test(src)));
ok("0915: 🔴 a hidden section is HIDDEN, not unmounted — the Mapbox instance survives",
   // the wrapper renders its children unconditionally and toggles `hidden`
   // (13 Oct 2026, W5: narrowed — the wrapper no longer needs a ref, it fires nothing)
   /<div hidden=\{!show\} data-wall-section/.test(src)
   && !/\{show && <DashboardToday/.test(src) && !/sectionShown\(0\) && </.test(src)
   // and [hidden] is forced in the STYLESHEET (not the script block), because a Tailwind
   // utility on the same element would otherwise win
   && /\[hidden\]\{display:none !important;\}/.test(html));
// 13 Oct 2026 (W5, bundle E): narrowed. The section is still re-measured when it comes back into view, but by the
// boxes themselves: every chart box and the Today map watch their own size (ResizeObserver), so nothing fires a window
// resize any more, and a chart that was never on screen is built then, at its real size.
ok("0915: ...and a section coming back into view is re-measured (13 Oct: each box watches its own size)",
   !/window\.dispatchEvent\(new Event\("resize"\)\)/.test(src)
   && /function ChartCanvas[\s\S]{0,2600}new ResizeObserver\(/.test(src)
   // RE-PINNED 30 Nov 2026 (S3 review): 9,000 -> 11,000 characters: the week map's one hover handler and its notes come first
   && /function CommitMap[\s\S]{0,11000}new ResizeObserver\(\(\) => \{ try \{ if\(mapDiv\.current && mapDiv\.current\.clientWidth > 0\) m\.resize\(\);/.test(src));
ok("0915: the WORKING view always shows all four, whatever the big screen remembered",
   /const sectionShown = \(i\) => !wall \|\| wallLayout === "all" \|\| wallSection === i;/.test(src));
// NARROWED 17 Oct 2026: a timeout per section instead of one interval, so each section has its own time on screen — the
// Simulation its whole day (SIM_WALL_SECONDS), the others the rotate setting
ok("0915: the rotate timer runs only on the big screen, and is cleared",
   /if\(!wall \|\| wallLayout !== "rotate"\) return;/.test(src)
   && /setTimeout\(\(\) => setWallSection\(s => \(s \+ 1\) % DASH_SECTIONS\.length\), dwellNow \* 1000\)/.test(src)
   && /return \(\) => clearTimeout\(id\);\n  \}, \[wall, wallLayout, rotateSecs, wallSection\]\);/.test(src)
   && src.includes('const dwellNow = (DASH_SECTIONS[wallSection] || {}).key === "sim" ? SIM_WALL_SECONDS : rotateSecs;'));
ok("0915: a screen can be pinned by URL, 1-based, and a bad number is ignored not clamped",
   /function screenFromHash\(max\)/.test(src)
   && /return \(n >= 1 && n <= max\) \? n : null;/.test(src)
   && /const pinned = screenFromHash\(DASH_SECTIONS\.length\);/.test(src));
ok("0915: ...and a pinned URL wins over what this browser remembered",
   /if\(pinned\) return "single";\s*\/\/ a pinned URL wins on first load/.test(src)
   && /if\(pinned\) return pinned - 1;/.test(src));
ok("0915: the three layouts are all offered, and every localStorage read is guarded",
   ['"all"', '"rotate"', '"single"'].every(v => src.includes(`pickLayout(${v.replace(/"/g, '"')})`) || src.includes(v))
   && (src.match(/localStorage\.(get|set)Item\("modus_dash_/g) || []).length === 6
   // every one of the six sits inside a try — a private window must not blank the page
   && !/[^ ]localStorage\.getItem\("modus_dash_[^)]*\)[^;]*;\s*\n(?![\s\S]{0,40}catch)/.test(src));
// 13 Oct 2026 (W5): narrowed — the rail's labels follow railShown (railOpen, or below 768 px the overlay)
ok("...and it collapses with the rail like every other item (label behind railShown)",
   /\/help\/\?role=[\s\S]{0,460}?\{railShown && <span className="truncate">User guide<\/span>\}/.test(src));

// ---- H10 (8 Oct 2026): the in-app guide ----------------------------------------
// Demo tenant only; steps per page anchored to data-guide elements; Back/Next/Done and
// "Don't show again"; the header replays it; localStorage in try/catch; no new library;
// the Mapbox iframe untouched. Copy from notes/landing-copy-v2-1008.md §5.
{
  const gs = src.match(/const GUIDE_STEPS = \{([\s\S]*?)\n\};/);
  ok("GUIDE_STEPS is declared", !!gs);
  const steps = gs ? gs[1] : "";
  for (const k of ["welcome", "dashboard", "submit", "forecasts", "lookahead", "data"])
    ok(`GUIDE_STEPS has steps for '${k}'`, new RegExp(`\\n  ${k}: `).test(steps));
  ok("the three data pages share one 'data' set (guidePageKey)",
     /const guidePageKey = \(page\) => DATA_PAGES\.includes\(page\) \? "data" : page;/.test(src));
  ok("Submit forecast and Forecasts share the forecast steps", /submit: GUIDE_FORECAST_STEPS,\n  forecasts: GUIDE_FORECAST_STEPS,/.test(steps));
  const anchors = [...new Set([...(gs ? gs[0] : "").matchAll(/anchor: "([a-z-]+)"/g), ...(src.match(/const GUIDE_FORECAST_STEPS = \[[\s\S]*?\];/) || [""])[0].matchAll(/anchor: "([a-z-]+)"/g)].map(m => m[1]))];
  ok("the steps name anchors", anchors.length >= 6, anchors.join(","));
  for (const a of anchors)
    ok(`⭐ every anchor a step names exists in the markup: data-guide="${a}"`, src.includes(`data-guide="${a}"`));
  ok("the page header is the universal anchor (every page renders one)", /<div className="flex flex-wrap items-start justify-between gap-3 mb-5" data-guide="page-header">/.test(src));
  ok("a missing or hidden anchor falls back to the page header, never to nothing",
     /if\(!el \|\| !\(el\.offsetWidth \|\| el\.offsetHeight\)\) el = document\.querySelector\('\[data-guide="page-header"\]'\);/.test(src));
  // NARROWED 14 Oct 2026 (D9): the signature gained `phone` (the phone's own steps and the tab bar as the "rail")
  const guideFn = (src.match(/function Guide\(\{ page, groups, phone \}\)\{([\s\S]*?)\n\}\n/) || ["", ""])[1];
  ok("Guide is a component", guideFn.length > 500);
  ok("🔴 the guide shows ONLY on a demo tenant (TENANT.demo_notice), so a real client never sees it",
     /useEffect\(\(\) => \{\n    if\(!TENANT\.demo_notice\) return;/.test(guideFn));
  // 11 Oct 2026 NARROWED: with no tour running it renders only the hints (the strip and the dots), never a card
  ok("...and renders only the hints when there is no step (no card)", guideFn.includes("if(!step) return hintsEl;")
     && guideFn.includes("const hintsEl = (hints && !step) ? ("));
  ok("the welcome's menu line is built from the groups the ROLE can see (not from NAV)",
     guideFn.includes("(groups || []).map(g => `${g.group} (${g.items.map(it => it.label.toLowerCase()).join(\", \")})`)")
     // NARROWED 14 Oct 2026 (D9): + phone={narrow}; on a phone the welcome's second step names the tab bar instead
     && /<Guide page=\{page\} groups=\{visible\} phone=\{narrow\} \/>/.test(src)
     && guideFn.includes(': phone ? { ...s, title: "The tabs", body: "The tabs at the foot of the screen open the Dashboard, the Look-ahead and the Route map. More lists the pages made for a desktop." }'));
  ok("...and the welcome names the tenant, never a project", guideFn.includes("This is ${TENANT.name || \"the demo scheme\"}. Everything you see is invented") && !/Wolds Link/.test(src));
  ok("remembered per visitor under wayscope_guide_<page>", /const GUIDE_KEY = "wayscope_guide_";/.test(src));
  ok("every storage read and write is in try/catch (no storage → shows once per load)",
     /function guideRead\(k\)\{ try \{ return localStorage\.getItem\(GUIDE_KEY \+ k\); \} catch\(e\)\{ return null; \} \}/.test(src)
     && /function guideWrite\(k, v\)\{ try \{ localStorage\.setItem\(GUIDE_KEY \+ k, v\); \} catch\(e\)\{\} \}/.test(src)
     && !/localStorage\.(get|set)Item\(GUIDE_KEY/.test(guideFn));
  // 11 Oct 2026 NARROWED: the last button says "Got it" (Google's wording)
  ok("Back / Next / Got it and 'Don't show again'", />Back<\/button>/.test(guideFn) && />Next<\/button>/.test(guideFn)
     && />Got it<\/button>/.test(guideFn) && />Don't show again<\/button>/.test(guideFn));
  ok("Done marks the page (and the welcome) seen; 'Don't show again' switches every page off",
     guideFn.includes('guideWrite(key, "done"); guideWrite("welcome", "done");') && guideFn.includes('guideWrite("all", "off");'));
  // NARROWED 11 Oct 2026 (the demo bar): the Guide button left the header for the demo bar under it, which shows
  // exactly when the header's did (a demo tenant); on a Portal page it still replays through the one event name
  ok("the demo bar has the Guide button, demo tenant only, that replays the app's guide through one event name",
     /function replayAppGuide\(\)\{ window\.dispatchEvent\(new Event\(GUIDE_EVENT\)\); \}/.test(src)
     && /: onMap \? \(mapTour \? startMapTour : null\) : replayAppGuide;/.test(src)
     && /function DemoBar\(\{ onGuide \}\)\{\n  if\(!TENANT\.demo_notice\) return null;/.test(src)
     && guideFn.includes("window.addEventListener(GUIDE_EVENT, on)") && /const GUIDE_EVENT = "wayscope-guide";/.test(src));
  ok("🔴 the guide never renders a team id: no IPT in its copy", !/IPT/.test(gs ? gs[0] : "x"));
  ok("🔴 no 'truck' in its copy (UK: lorry / HGV)", !/truck/i.test(gs ? gs[0] : "x"));
  ok("🔴 no new script tag: the guide is in-page (six script src tags, as before)", (html.match(/<script src=/g) || []).length === 6);
  ok("🔴 the route map stays an iframe of /map/ — the staff app never mounts Mapbox for it",
     /<iframe src=\{MAP_URL\} title="Public Route Map" className="w-full h-full border-0" \/>/.test(src)
     && !/new mapboxgl\.Map\(/.test(guideFn));
  ok("the anchor is scrolled into view before measuring, and the card is clamped into the window",
     guideFn.includes('el.scrollIntoView({ block: "nearest" })') && guideFn.includes("top = Math.min(Math.max(12, top), Math.max(12, vh - 232));"));
  ok("a tall anchor (the rail) gets the card BESIDE it, never on top of it",
     guideFn.includes("if(box.height > vh * 0.5 && box.left + box.width + W + 24 <= vw){") && guideFn.includes("left = box.left + box.width + 12; top = Math.max(12, box.top + 12);"));
  ok("the card and ring are fixed overlays with their own z-index (nothing in the page is re-laid-out)",
     /\.guide-ring\{position:fixed;z-index:9000;pointer-events:none;/.test(html) && /\.guide-card\{position:fixed;z-index:9001;/.test(html));
}

// ---- 9 Oct 2026: UK wording in the staff app's own copy ------------------------------
// The Dashboard figure said 'truck-mi', the Routes table 'Truck-mi', the bake table 'Truck
// params', and two tooltips 'truck'. Vehicle NAMES ('Truck mixer 8 m³') come from the tenant's
// factors and are not this file's copy; identifiers (truck_params_present) and comments are not copy.
{
  const strings = (src.match(/'[^'\r\n]*'|"[^"\r\n]*"|`[^`\r\n]*`/g) || []);   // single-line literals only: a span across lines would swallow JSX comments
  const jsxText = (src.match(/>[^<>{}]*truck[^<>{}]*</gi) || []);
  const trucks = strings.filter(s => /\btrucks?\b/i.test(s) && !/Truck mixer/.test(s)).concat(jsxText);
  ok("🔴 no 'truck' in any string or JSX text the staff app prints (lorry / HGV)", trucks.length === 0, trucks.slice(0, 3).join(" | "));
  // 13 Oct 2026 (W3, narrowed): the carbon sentence moved from the tooltip to the info box (source line) and the technical guide
  ok("the carbon info box and the Config sub-line say DESNZ 2026, not DEFRA (checked against gov.uk 9 Oct 2026)",
     !/DEFRA/.test(src) && src.includes('source: "DESNZ greenhouse gas conversion factors, 2026"')
     && /DESNZ 2026 kg CO₂e per vehicle-km at 100 % and 0 % laden \(Config → Vehicles\)/.test(_tg));   // RE-PINNED 8 Nov 2026 (the return journey)
  ok("the Dashboard figure and the Routes table say lorry-<unit>, the bake table says HGV params",
     // 13 Oct 2026 (W6, narrowed): the route table's lorry-distance is a details line and a "Sort by" choice
     /label=\{`lorry-\$\{DU\(\)\}`\}/.test(src) && src.includes('<RdItem t={`Lorry-${DU()}`}>{r.baked ? grp(dist(r.km))') && src.includes('["km", `Lorry-${DU()}`]')
     // NARROWED 22 Oct 2026 (UI fix 7): the HGV params table went with the Diagnostics card; the guide says what it showed
     && !/>HGV params<\/th>/.test(src) && _tg.includes("whether the truck parameters were sent"));
}

// ---- 22 Oct 2026: the Abnormal loads page (S16 / B5) -------------------------------
// One read of /abnormal (the movements with the rules' advice on them), the rules preview as the figures are typed,
// the writes through the movement calls; every rule stays on the server. A team code plans its own team's; a planner
// approves. Desk only. Every word advice; lorry never truck; counted apart from the lorries.
{
  const a0 = src.indexOf("// ================================================================= Abnormal loads (22 Oct 2026, S16 / B5)");
  const a1 = src.indexOf("// ================================================================= Public map\n");
  // NARROWED 31 Oct 2026 (task 4a, PR 3a): the Plan → CLP documents section (between Pours and Stockpiles) is cut out of the
  // slice — it has its own checks below, and "Approved by" is the right words for a CLP's issue
  const c0 = src.indexOf("// ================================================================= Plan → CLP documents");
  const c1 = src.indexOf("// ================================================================= Plan → Stockpiles");
  const alSrc = a0 > 0 && a1 > a0 ? (c0 > a0 && c1 > c0 && a1 > c1 ? src.slice(a0, c0) + src.slice(c1, a1) : src.slice(a0, a1)) : "";
  const al = alSrc.split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
  ok("⭐ AL: the page exists as one section before the Public map, with its component and its helpers", alSrc.length > 8000
     && /function AbnormalPage\(\{ meta, access, who \}\)/.test(al) && /function AlAdvice\(/.test(al) && /function alClass\(adv\)/.test(al));
  // NARROWED 27 Oct 2026 (stockpile forecast, D4 a): the Stockpiles item follows it, the last in the Plan group
  // NARROWED 29 Oct 2026 (task 3a): the Plan group goes on with Pours after Stockpiles
  ok("⭐ AL: a Plan-group rail item after the Carbon planner, its own line icon, and the page switch on a desk only (a phone gets the desk-only card)",
     // NARROWED 29 Oct 2026 (the Simulation's own page): + Simulation after Pours, the last of the Plan group
     // NARROWED 31 Oct 2026 (task 4a, PR 3a): + CLP documents after the Simulation, now the last
     /* NARROWED 26 Nov 2026 (own look, icons step 1): no glyph on a NAV entry; each page's icon is a { d: ... } drawing */ /\{ id: "abnormal", label: "Abnormal loads" \},\s*(\/\/[^\n]*\s*)?\{ id: "stockpiles", label: "Stockpiles" \},\s*(\/\/[^\n]*\s*)?\{ id: "pours", label: "Pours" \},\s*(\/\/[^\n]*\s*)?\{ id: "simulation", label: "Simulation" \},\s*(\/\/[^\n]*\s*)?\{ id: "clp", label: "CLP documents" \},\n  \]\},/.test(code) && /\n  abnormal: \{ d: "M/.test(code)
     && code.includes('{page === "abnormal" && !narrow && <AbnormalPage meta={meta} access={role} who={who} />}')
     && !/PHONE_PAGES = \[[^\]]*abnormal/.test(code));
  ok("🔴 AL: ONE read of the page (/abnormal), the preview from /abnormal/rules, and the writes: plan (POST), change (PUT), status, delete, the holidays fetch, the time bans",
     (al.match(/call\("\/abnormal"\)/g) || []).length === 1 && al.includes("call(`/abnormal/rules?${q.toString()}`)")
     && al.includes('await call("/abnormal", "POST", body)') && al.includes('await call(`/abnormal/${encodeURIComponent(form.id)}`, "PUT", body)')
     && al.includes('call(`/abnormal/${encodeURIComponent(m.id)}/status`, "POST", { status: s })') && al.includes('call(`/abnormal/${encodeURIComponent(m.id)}`, "DELETE")')
     && al.includes('call("/abnormal/bank-holidays/refresh", "POST")') && al.includes('call("/abnormal/time-bans", "PUT", { time_bans: bans })'));
  ok("🔴 AL: no rule is worked out in the browser — the advice panel prints the server's summary, lines, notes and words, nothing else",
     al.includes("{(adv.lines || []).map((l, i) => <li key={i}>{l}</li>)}") && al.includes("{adv.notes.map((n, i) => <li key={i}>{n}</li>)}")
     && al.includes("{adv.advice_words}") && !/\b(44|2\.9|18\.65|3\.05|6\.1|150)\b/.test(al.replace(/"[^"]*11\.5 t, not 10 t[^"]*"/, "")));
  ok("⭐ AL: a team login is locked to its team (the select disabled, the team left out of the body); approving, reopening and deleting an approved movement are a planner's",
     al.includes("const teamLocked = !!(access && access.ipt);") && al.includes("disabled={teamLocked}") && al.includes("if(teamLocked) delete body.ipt;")
     && al.includes("const canApprove = !!(access && access.can_approve);")
     && al.includes("(transitions[m.status] || []).filter(s => canApprove || !plannerOnly.has(s))")
     && al.includes('const canDelete = (m) => canApprove || ["pending", "withdrawn"].includes(m.status);'));
  ok("⭐ AL: the preview waits for the four required figures and a pause after the last keystroke (one read, not one a keystroke)",
     al.includes('if(!q.has("width_m") || !q.has("height_m") || !q.has("length_m") || !q.has("gross_t")){ setPreview(null); return; }')
     && al.includes("const t = setTimeout(() => { call(`/abnormal/rules?${q.toString()}`).then(setPreview).catch(() => {}); }, 350);"));
  const alStrings = (al.match(/'[^'\n]*'|"[^"\n]*"|`[^`\n]*`/g) || []).concat(al.match(/>[^<>{}]+</g) || []);
  const alBanned = (x) => /\b(compliant|secure|NH-approved|real-time|predict\w*|optimi[sz]\w*|trucks?|approved by)\b/i.test(x) || /\bAI\b/.test(x);
  ok("🔴 AL: none of the banned words in anything a person reads: compliant, approved by, secure, real-time, AI, predict, optimise, truck",
     alStrings.length > 80 && !alStrings.some(alBanned), alStrings.filter(alBanned).join(" | "));
  ok("AL: the page's words — check with the haulier, counted apart, the flags' words and tones (NOTICE DUE amber, NOTICE LATE and SO LEAD TIME red), the status words",
     al.includes('subtitle="Each load planned on its own and counted apart from the lorries."')   // NARROWED 27 Oct 2026 (the final UI pass): one line; the rest in the guide's chapter 14
     && _ug27.includes("the haulier, ESDAL, the police and the road and bridge authorities decide") && _ug27.includes("Counted apart: an abnormal load is never in the lorry counts")
     && al.includes('const AL_FLAG_WORD = { NOTICE_DUE: "Notice due", NOTICE_LATE: "Notice late", SO_LEAD_TIME: "SO lead time", AIL_ROAD_LIMIT: "AIL road limit" };')   // NARROWED 10 Nov 2026 (wave 2, card 12): the one status chip, its words in sentence case
     && al.includes('const AL_FLAG_TONE = { NOTICE_DUE: "warn", NOTICE_LATE: "bad", SO_LEAD_TIME: "bad", AIL_ROAD_LIMIT: "bad" };')
     && al.includes('const AL_NEXT_WORD = { approved: "Approve", pending: "Reopen", notified: "Mark notified", moved: "Mark moved", withdrawn: "Withdraw" };'));
  ok("AL: the guide has three steps for the page (the header, the Plan button, the list), each anchored to a mark the page carries",
     /\n  abnormal: \[\n    \{ anchor: "page-header", title: "Each abnormal load on its own\."/.test(code)
     && /\{ anchor: "al-plan", title: "Plan one\."/.test(code) && /\{ anchor: "al-list", title: "The list\."/.test(code)
     && al.includes('data-guide="al-plan"') && al.includes('data-guide="al-list"'));
  ok("AL: the styles are in the page's own block (chips with a dark-look pair, the three-column form, the details grid, the 24 px chevron)",
     html.includes(".al-chip{display:inline-block;font-size:12px;font-weight:600;")
     // REVERSED 1 Dec 2026 (L4 T33, G5 card 33e): a category is ink words (a kind, not a status), so its dark-look pair went
     && html.includes(".al-so,.al-vr1,.al-stgo,.al-cu{color:var(--ink);}") && !html.includes('html[data-theme="dark"] .al-so{')
     && html.includes(".al-form{display:grid;grid-template-columns:1fr 1fr 1.2fr;") && html.includes("@media (max-width:1100px){.al-form,.al-set,.al-det{grid-template-columns:1fr;}}")
     && html.includes("min-width:24px;min-height:24px;") && !al.includes('{isOpen ? "▼" : "▶"}'));
  ok("AL: the team's NAME on every row and in the form (teamName / the meta's labels), never a slot id as text",
     al.includes("{m.team_name || \"—\"}") && al.includes("{t.label || teamName(t.id)}") && !/\bIPT[1-6]\b/.test(al));
}

// ---- 22 Oct 2026: the abnormal loads, phase 3 — the documents, the structures, the planner's own rows, the fourth source ----
{
  const a0 = src.indexOf("// ================================================================= Abnormal loads (22 Oct 2026, S16 / B5)");
  const a1 = src.indexOf("// ================================================================= Public map\n");
  const al = src.slice(a0, a1).split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
  ok("⭐ AL3: the documents come through the app's fetch — the Notice calendar's XLSX and PDF under one 'Notice calendar ▾' in the header — never a bare link; "
     + "REVERSED 27 Oct 2026 (the final UI pass, card 2): no ESDAL sheet anywhere (the haulier applies in their own software)",
     al.includes('onClick={() => dl("/abnormal/calendar.xlsx", "abnormal-loads-notice-calendar.xlsx")}') && al.includes('onClick={() => dl("/abnormal/calendar.pdf", "abnormal-loads-notice-calendar.pdf")}')
     && al.includes('<details className="row-menu" data-al-docs="1">') && al.includes(">Notice calendar ▾</summary>")
     && !al.includes("esdal.pdf") && !al.includes("ESDAL sheet") && !src.includes("ESDAL sheet") && !src.includes("esdal.pdf")
     && al.includes("const dl = (path, fallback) => act(async () => {") && al.includes("const r = await fetch(`${API}${path}`);") && !/href=\{`\$\{API\}\/abnormal/.test(al)
     && al.includes(">Settings</button>") && !al.includes("Settings · bank holidays and time bans") && !al.includes("al-holidays"));
  // REVERSED 28 Oct 2026 (the user: no supplier or back-end words on a screen; mockup notes\abnormal-words-mockup-1028): the note
  // counts bridges, crossings or limits "on the line" (no source, no fetch date), the server's structures paragraph is no longer
  // printed (AL_CANDIDATE_WORDS is the one line), and the map rows' source reads "the map". Was: "from OpenStreetMap along the
  // line (fetched …)", {words.structures} under the table, osm: "OpenStreetMap".
  ok("⭐ AL3: Check the roads again beside the pinch-point heading (a planner's; no HERE call), its note with the count in plain words or the server's note; one line under the table; the map rows' source is 'the map'",
     al.includes('data-al-check={m.id}') && al.includes("const checkRoads = (m) => act(async () => {") && al.includes("/structures`, \"POST\")")
     && al.includes("text: j.note ? `${m.name}: ${j.note}` : `${m.name}: ${n} bridge${n === 1 ? \"\" : \"s\"}, crossing${n === 1 ? \"\" : \"s\"} or limit${n === 1 ? \"\" : \"s\"} on the line.`")
     && !al.includes("words.structures") && !al.includes("from OpenStreetMap along the line")
     && al.includes(`const AL_SOURCE_WORDS = { here: "the route's directions", line: "the line", limits: "signed limit", osm: "the map" };`)
     && al.includes("{AL_SOURCE_WORDS[c.source] || \"\"}") && al.includes("no turn, roundabout, sharp bend, structure, crossing or signed limit the load is over")
     && al.includes('title="Look along the line again for bridges, crossings and limits. The line stays as drawn."'));
  ok("⭐ AL3: the planner's own rows — a draft per movement, Add / Remove, Where and What inputs, the kind from AL_TYPED_KINDS, the survey fields (owner, measure, permit, works, link, note), saved in ONE PUT with the found candidates' grades; read-only rows for a team",
     al.includes('const [typedDraft, setTypedDraft] = useState({});') && al.includes('const AL_TYPED_KINDS = ["bridge", "junction", "furniture", "level_crossing", "overhead", "railway", "calming", "width", "other"];')
     && al.includes('data-al-typed={m.id}') && al.includes(">+ Add your own pinch point</button>") && al.includes(">Save your own rows</button>") && al.includes('aria-label="Where"') && al.includes('aria-label="What"')
     && al.includes('[["owner", "Owner"], ["measure", "Measure"], ["permit", "Permit"], ["works", "Works"], ["link", "Link"], ["note", "Note"]]')
     && al.includes('const rows = (typedDraft[m.id] || []).map(r => ({ ...r, source: "typed" }));')
     && al.includes('{ pinch: (m.candidates || []).map(c => ({ id: c.id, grade: c.grade || "grey", note: c.note || null })).concat(rows) }')
     && al.includes("A found pinch point's grade saves as you change it.") && al.includes("{typedRows(m).map((t, i) => canApprove ? ("));
  const cfg = src.slice(src.indexOf('<div className="mt-6 pt-5 border-t border-slate-200" data-cfg="community">'), src.indexOf('<div className="mt-6 pt-5 border-t border-slate-200" data-cfg="collisions">'));
  ok("AL3: Config → Map and bulletin says the same fetch keeps the structures and tagged limits along the roads and takes in each abnormal load's line (the fourth source's row comes from the table the page already draws)",
     cfg.includes("and the roads' structures within") && cfg.includes("Fetch again after changing or drawing routes.")   // NARROWED 27 Oct 2026 (the final UI pass): two sentences on the screen; the long one in the user guide §9
     && _ug27.includes("the same fetch takes in each abnormal load's own drawn line, so fetch again after drawing one")
     && cfg.includes("st.sources.map("));
  const al3 = [al.slice(al.indexOf("const dl = (path, fallback)"), al.indexOf("const fetchHolidays")), al.slice(al.indexOf('data-al-typed={m.id}'), al.indexOf('data-al-typed={m.id}') + 4000)].join("\n");
  const strs = al3.match(/"[^"\n]*"|'[^'\n]*'|`[^`\n]*`/g) || [];
  ok("AL3 wording: lorry never truck; none of the banned words; no 'compliant', no 'approved by'",
     strs.length > 30 && !strs.some(x => /\b(truck|real-time|live tracking|telematics|optimi[sz]e|predict|compliant|approved by)\b/i.test(x) || /\bsecure\b|\bAI\b/.test(x)));
}
// ---- 28 Oct 2026: the Abnormal loads page names no supplier and no back end (the user, 22 Oct: "no info about api or backend
// stuff"; supplier names only in the technical guide; mockup notes\abnormal-words-mockup-1028). The server's own words are
// guarded in test_abnormal.py (abnormal_route.SCREEN_BAN, over everything abnormal.page() sends, old saved rows included).
{
  const a0 = src.indexOf("// ================================================================= Abnormal loads (22 Oct 2026, S16 / B5)");
  const a1 = src.indexOf("// ================================================================= Public map\n");
  const al = src.slice(a0, a1).split("\n").map(l => l.replace(/^\s*\/\/.*$/, "").replace(/\s\/\/ .*$/, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "")).join("\n")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
  const AL_BAN = /\bHERE\b|OpenStreetMap|\bOSM\b|Mapbox|GOV\.UK|gov\.uk|NaPTAN|\bGIAS\b|STATS19|\bDfT\b|Geofabrik|Fetch now|routing key|community layer|severity|router's|\bAPI\b|\bendpoints?\b|\bserver\b|\bcached?\b|\btoken\b/;
  const alStrs = (al.match(/"[^"\n]*"|'[^'\n]*'|`[^`\n]*`|>[^<>{}\n]*[A-Za-z][^<>{}\n]*</g) || []);
  const alHits = alStrs.filter(x => AL_BAN.test(x.replace(/\$\{API\}/g, "")));   // ${API} is the address prefix in code, never a word
  ok(`⭐ ABNORMAL WORDS: no string or text on the Abnormal loads page (and its constants) names HERE, OpenStreetMap, Mapbox, GOV.UK, NaPTAN, GIAS, STATS19, DfT, Geofabrik, Fetch now, a routing key, the community layer, a severity, an API, a server, a cache or a token (${alStrs.length} pieces read)`,
     alStrs.length > 300 && alHits.length === 0, alHits.slice(0, 6).join(" | "));
  ok("...and it would catch the old words (the turn severity, the source column, the footers, the button, the Check note)",
     ["HERE's turn severity: quite", '"OpenStreetMap"', "Structures and limits from OpenStreetMap along the drawn line", ">Fetch now from gov.uk<",
      "after Fetch now on Config → Map and bulletin", "the community layer"].every(x => AL_BAN.test(x))
     && !AL_BAN.test("Here is the load") && !AL_BAN.test("the route's directions"));
  ok("ABNORMAL WORDS: Settings → Bank holidays: 'Update the bank holidays', its success note, no site named",
     al.includes('onClick={fetchHolidays}>Update the bank holidays</button>') && al.includes("text: `Bank holidays updated. ${(j.status && j.status.words) || \"\"}`.trim()")
     && !al.includes("Fetch now from gov.uk") && !al.includes("Bank holidays fetched:"));
}
// ---- 28 Oct 2026: Config (Map and bulletin's two cards, Costing · fuel) and the fuel strip name no supplier or data set
// (the user; mockup notes\config-sources-mockup-1028). The names, licences and credit lines are in the technical guide
// (T1 "What Config and the fuel strip leave out", T8, T9); the credits stay on the map layers and the PDFs.
{
  const strip = (t) => t.split("\n").filter(l => !/^\s*\/\//.test(l)).join("\n").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
  const part = (a, b) => { const i = code.indexOf(a), j = code.indexOf(b, i + 1); return i > 0 && j > i ? strip(code.slice(i, j)) : ""; };
  const cfg = [part("const COMM_SOURCE_WORDS =", "function RouteMapExportMenu("), part("function CostingTab(", "function ConfigPage("),
               part("const FUEL_PROVIDER_WORDS =", "function LookAhead(")];
  const CFG_BAN = /OpenStreetMap|\bOSM\b|NaPTAN|\bGIAS\b|STATS19|\bDfT\b|\bDfE\b|DESNZ|ICCT|US DOE|Geofabrik|Mapbox|\bHERE\b|GOV\.UK|gov\.uk|Oil Bulletin/;
  const cfgStrs = cfg.join("\n").match(/"[^"\n]*"|'[^'\n]*'|`[^`\n]*`|>[^<>{}\n]*[A-Za-z][^<>{}\n]*</g) || [];
  const cfgHits = cfgStrs.filter(x => CFG_BAN.test(x));
  ok(`⭐ CONFIG WORDS: Config's community and collision cards, Costing · fuel and the fuel strip name no supplier or data set (${cfgStrs.length} pieces read)`,
     cfg.every(x => x.length > 1500) && cfgStrs.length > 150 && cfgHits.length === 0, cfgHits.slice(0, 5).join(" | "));
  ok("CONFIG WORDS: the sources in plain words, no credit line on Config, no raw error on hover; the four fuel hints and the strip's source in plain words",
     code.includes('const COMM_SOURCE_WORDS = { osm: "Places and homes", osm_structures: "Bridges, crossings and limits", gias: "Schools", naptan: "Bus stops and stations" };')
     && cfg[0].includes('<th scope="col">Data</th>') && !cfg[0].includes("st.credit") && !cfg[0].includes("title={st.error}") && !cfg[0].includes("title={s.error}")
     && cfg[0].includes("Injury collisions reported to the police, five years,")
     && cfg[1].includes("Typically {+(+distRate(0.4)).toFixed(2)}–{+(+distRate(0.95)).toFixed(2)}; the low end is the default") && cfg[1].includes("From the government's 2026 factor")
     && cfg[1].includes('{DU() === "mi" ? `From ${+(+fuelUse(34)).toFixed(1)} mpg laden with 26 t` : "34 laden − 0.4 × 26 t"}')   // NARROWED 10 Nov 2026 (wave 2, finding 20 + John's "mpg"): the artic hint in the unit (mpg for miles, 34 / 0.4 a km)
 && cfg[1].includes("Cars use about 15 % more at −7 °C; lorries less")
     && cfg[2].includes('const provTitle = prov ? `${FUEL_PROVIDER_WORDS[prov.key] || "weekly price"} — '));
  ok("...and the ban would catch the old words", ["DfT NaPTAN", "Injury collisions from DfT road safety data", "DESNZ weekly road fuel prices (gov.uk)",
     "ICCT 34 laden", "US DOE: cars", "OpenStreetMap structures and limits along the roads"].every(x => CFG_BAN.test(x)) && !CFG_BAN.test("Here is the plan"));
}

// ---- 22 Oct 2026: the abnormal loads on the other screens (phase 2) ------------------------
ok("AL2: the row's text actions (Edit, Draw the route, Approve…, Delete) and the time-ban table's remove are 24 px tall boxes — the audit's targets-24px and axe target-size failed on the 18 px link buttons (run 2026-10-22_162849, 8 new failures on the abnormal stops)",
   html.includes(".al-tbl .link-btn, .al-set .link-btn{display:inline-block;min-height:24px;line-height:24px;padding:0 2px;}"));

// The route and its potential pinch points in the page's row; the Look-ahead's block; the Dashboard's strip; the gate
// markers. Everything printed is the server's; nothing is a lorry figure (D70).
{
  const a0 = src.indexOf("// ================================================================= Abnormal loads (22 Oct 2026, S16 / B5)");
  const a1 = src.indexOf("// ================================================================= Public map\n");
  const al = src.slice(a0, a1).split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
  ok("⭐ AL2 page: a Route column after Notify by (length and time in the tenant's unit, 'N to survey', 'drawn at 30 m' when HERE capped the length, 'N limits over'); Draw the route is a planner's, after Edit, one HERE call",
     al.includes('["", "Load", TEAM(), "From → to", "Window", "What it needs", "Notify by", "Route", "Status", ""]') && al.includes('data-al-route-cell={m.routed ? "drawn" : "none"}')
     && al.includes('<div className="whitespace-nowrap">{fmtDist(m.distance_km)} {DU()} · {Math.round((m.duration_hr || 0) * 60)} min</div>') && !al.includes("{dist(m.distance_km)}") && !al.includes("${dist(j.distance_km)}") && /* NARROWED 1 Dec 2026 (L4 finding 8): the row names its noun */ al.includes('{(m.candidates || []).length} pinch point{(m.candidates || []).length === 1 ? "" : "s"} to survey')
     && al.includes('/at most/.test(n)) ? " · drawn at 30 m" : ""') && al.includes("{canApprove && <button type=\"button\" disabled={busy} onClick={() => draw(m)}")   // NARROWED 27 Oct 2026: in the row's "⋯" menu
     && al.includes("await call(`/abnormal/${encodeURIComponent(m.id)}/route`, \"POST\")") && al.includes('{m.routed ? "Draw the route again" : "Draw the route"}'));
  ok("⭐ AL2 row: the route block first in the opened row — the facts (length, roads, HERE's notes in the warning colour, motorway yes / no, when drawn, via points), the candidates table " +
     "(id, kind word, HERE's words and detail, the source, the grade), the signed limits at the load's size, the candidate words; a planner grades (one PUT), others read the grade",
     al.includes('data-al-route={m.routed ? "drawn" : "none"}') && al.includes("<dt>Roads</dt><dd>{m.roads_words || \"—\"}</dd>")
     && al.includes('<dd style={{ color: "var(--warn-text)" }}>{n}</dd>') && al.includes("none on the line (the escort rule's other-roads figures apply)")
     && al.includes("data-al-pinch={m.id}") && al.includes("{AL_KIND_WORDS[c.kind] || c.kind}") && al.includes('aria-label={`Grade of ${c.id}`}')
     && al.includes("onChange={e => grade(m, c.id, e.target.value)}") && al.includes("await call(`/abnormal/${encodeURIComponent(m.id)}/pinch`, \"PUT\", { pinch:")
     && al.includes("Signed limits on the line, at the load's size") && al.includes("<p className=\"al-foot\">{AL_CANDIDATE_WORDS}</p>")
     && al.includes('const AL_GRADES = [["grey", "Grey — to survey"], ["green", "Green — passable"], ["amber", "Amber — passable with care or measures"],'));
  ok("AL2 row: the via points are typed one a line as latitude, longitude, saved with one PUT, and the line is said to need drawing again; a bad line is refused in words",
     al.includes("await call(`/abnormal/${encodeURIComponent(m.id)}/via`, \"PUT\", { via: pts })") && al.includes('throw new Error("Each via point is one line: latitude, longitude.");')
     && al.includes("Press Draw the route again to draw the line through them."));
  // NARROWED 28 Oct 2026: the server's reason is the whole sentence ("The line could not be drawn just now. Try again in a minute."),
  // so the page prints it as it comes; was "The line could not be drawn: {m.bake_error}"
  ok("AL2 row: no line yet is said in words, with the reason stored when HERE refused; a not-planner is told a planner draws it",
     al.includes('<span style={{ color: "var(--bad-text)" }}>{m.bake_error}</span>') && !al.includes("The line could not be drawn: {m.bake_error}")
     && al.includes("No line drawn yet.") && al.includes("A planner draws it."));
  const wk0 = src.indexOf("function AbnormalWeek({ ab }){"), wk1 = src.indexOf("function GatesWeek({ gw, initialOpen, team }){");
  const wk = src.slice(wk0, wk1);
  ok("⭐ AL2 Look-ahead: an 'Abnormal loads this week' block under the gates' week (only when the server's block has movements), one row a brief — the load and its ends, " +
     "the window, band, movements and escort, the class chip and summary, the route's length and 'N to survey' or 'not drawn', the status word and the flag chips, the notify-by — and the counted-apart words",
     wk0 > 0 && wk1 > wk0 && wk.includes('data-abnormal-week="1"') && wk.includes("Abnormal loads this week · {ab.count} · counted apart from the lorries")
     && wk.includes("data-abnormal-week-row={m.id}") && wk.includes("{esc(m.escort_planned)}") && wk.includes("<AlChip tone=\"grey\">{m.candidates} to survey</AlChip>")
     && wk.includes("{(m.flags || []).map(f => <AlFlag key={f.code} f={f} />)}") && wk.includes("notify by {alDay(m.notify_by)}") && wk.includes("{ab.words}")
     && code.includes("{page && page.abnormal && page.abnormal.count > 0 && <AbnormalWeek ab={page.abnormal} />}"));
  // NARROWED 27 Oct 2026 (stockpile forecast, D7): the two amber stockpile warnings join the gold list after NOTICE_DUE
  // NARROWED 29 Oct 2026 (task 3a): the tone's last line is the pour's three warnings
  // NARROWED 9 Nov 2026 (v2.1 task 2.1-1): the tone goes on with TRAFFIC_NEAR (amber)
  // NARROWED 10 Nov 2026 (wave 3, finding 5): ... and SHORTAGE (amber: a shortfall past the share is a warning)
  // NARROWED 30 Nov 2026 (G1 card A15): laTone goes on after SHORTAGE with the two bookkeeping flags (amber); its tail is pinned by (A15)
  ok("AL2 rail: the four words in the rail's tables (NOTICE DUE a gold warning, the other three red)",
     src.includes('NOTICE_DUE: "Notice due", NOTICE_LATE: "Notice late", SO_LEAD_TIME: "SO lead time", AIL_ROAD_LIMIT: "AIL road limit" };')   // NARROWED 10 Nov 2026 (wave 2, card 12): the one status chip, its words in sentence case
     && src.includes('code === "NOTICE_DUE"\n                          || code === "STOCKPILE_SOON" || code === "STOCKPILE_EMPTY"\n                          // 29 Oct 2026 (task 3a): a pour\'s warnings; COLD JOINT and TRANSIT stay red\n                          || code === "POUR_SHORT" || code === "POUR_BAND" || code === "POUR_OVER_PLAN"\n                          // 9 Nov 2026 (2.1-1): a traffic limit near (90 %) is amber; over stays red\n                          || code === "TRAFFIC_NEAR"\n                          // 10 Nov 2026 (UI critique finding 5): a line short last week is a warning, not an alarm\n                          || code === "SHORTAGE"\n'));
  const st0 = src.indexOf("function AbnormalStrip({ onOpen, sites }){"), st1 = src.indexOf("function DashboardToday({ meta, week, err, wall, fill }){");
  const st = src.slice(st0, st1);
  ok("⭐ AL2 Dashboard: one strip under Gate arrivals (not on the big screen, not on a phone): ONE read of /abnormal/summary, the next-4-weeks count, notices due with the chip, " +
     "permissions to apply for with the chip, limits over, the button to the page through the Portal's switch, the counted-apart words; a failed read is one line",
     st0 > 0 && st1 > st0 && (st.match(/fetch\(/g) || []).length === 1 && st.includes("fetch(`${API}/abnormal/summary${siteQ}`)")
     && st.includes('data-abnormal-strip="set"') && st.includes("in the next {s.weeks_ahead} weeks") && st.includes('<RowStatus word="Notice due" tone="warn" />')
     && st.includes('<RowStatus word="SO lead time" tone="bad" />')   // NARROWED 10 Nov 2026 (wave 2, card 12): the one status chip, its words in sentence case
     && st.includes('onOpen("abnormal")') && st.includes("{s.words}")
     && st.includes("The abnormal loads did not load.") && code.includes("{!wall && !phone && <AbnormalStrip onOpen={onOpen} sites={sites} />}"));
  const gac = src.slice(src.indexOf("function GateArrivalsPanel("), src.indexOf("function CarbonTargetStrip("));
  ok("⭐ AL2 Gate arrivals: a marker on the gate's row for its abnormal loads (count and windows; the hover names each and says counted apart); the figures untouched",
     gac.includes("{(g.abnormal || []).length > 0 && <span className=\"al-chip al-so al-mark\" data-ga-abnormal={g.abnormal.length}")
     && gac.includes("counted apart: not in the arrivals, the gap or the capacity") && gac.includes("+ {g.abnormal.length} abnormal load{g.abnormal.length === 1 ? \"\" : \"s\"} · "));
  const al2Strings = (al + wk + st).match(/'[^'\n]*'|"[^"\n]*"|`[^`\n]*`/g) || [];
  ok("🔴 AL2: none of the banned words in anything new a person reads", al2Strings.length > 100
     && !al2Strings.some(x => /\b(compliant|secure|NH-approved|real-time|predict\w*|optimi[sz]\w*|trucks?|approved by)\b/i.test(x) || /\bAI\b/.test(x)));
}

// ---- 10 Oct 2026: the Carbon planner page (phase 3) ------------------------------
// One read (POST /api/carbon/scenario), no carbon arithmetic in the browser, distances in the
// tenant's unit, every factor's source / year / status on hover, the Planned panel and the
// known limits on screen, and none of the words a public stand must not use.
{
  const s0 = src.indexOf("// ================================================================= Carbon planner (10 Oct 2026)");
  const s1 = src.indexOf("// ================================================================= Look-ahead v2 (2026-09-09)");
  const cbSrc = s0 > 0 && s1 > s0 ? src.slice(s0, s1) : "";
  const cb = cbSrc.split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  // NARROWED 22 Oct 2026 (abnormal loads, S16 / B5): "Abnormal loads" follows it in the Plan group, so the Carbon planner is
  // after Forecasts but no longer the group's last item
  ok("⭐ the Carbon planner is a Plan-group page after Forecasts (not admin-gated: a team code sees its own lines)",
     /* NARROWED 26 Nov 2026 (own look, icons step 1): no glyph on a NAV entry; each page's icon is a { d: ... } drawing */ /\{ id: "forecasts", label: "Forecasts" \},\n    \{ id: "carbon", label: "Carbon planner" \},\n/.test(code)
     && code.indexOf('{ id: "carbon", label: "Carbon planner"') < code.indexOf('{ id: "abnormal", label: "Abnormal loads"')
     && code.indexOf('{ id: "abnormal", label: "Abnormal loads"') < code.indexOf('{ group: "Track"')
     && !/group: "Plan", admin/.test(code));
  // NARROWED 11 Oct 2026 (the process layout: the page switch also hands the Carbon page the typed sign-in name, the "set by" of a target)
  // NARROWED 14 Oct 2026 (D9): on a desktop only (on a phone the Carbon planner is the desk-only card)
  ok("...and the page switch renders CarbonPage", /page === "carbon" && !narrow && <CarbonPage meta=\{meta\} access=\{role\} who=\{who\} \/>/.test(code));
  // NARROWED 11 Oct 2026 (after the show, item 11): + the one summary download, which the server draws from the same read
  // NARROWED 11 Oct 2026 (the process layout, step 6): + ONE call to /api/carbon/target, whose three verbs (GET, PUT, DELETE)
  // go through one helper; the scenario is still the page's only read of carbon figures
  // NARROWED 5 Nov 2026 (task 0d-2, Q17): the page also shows <CarbonRouteChoices />, defined OUTSIDE the page with one
  // read of its own (GET /api/busy-hours: the server's figures, no arithmetic but the server's totals) — pinned below
  ok("🔴 ONE read: POST /api/carbon/scenario, and no other fetch on the page but the summary PDF download and the target's one call",
     cb.length > 5000 && (cb.match(/fetch\(/g) || []).length === 3 && cb.includes('fetch(`${API}/carbon/scenario`, { method: "POST"')
     && cb.includes('fetch(`${API}/carbon/summary.pdf`, { method: "POST"')
     && cb.includes('fetch(`${API}/carbon/target`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })'));
  ok("🔴 no carbon arithmetic in the browser: no emission key, no factor literal, no km/mile constant",
     !/emissions_kg_co2e_per_km|kwh_per_km \*|0\.93939|0\.99773|7\.80307|0\.14395|0\.13096|1\.609344|19\.55376/.test(cb));
  ok("distances and per-distance figures go through the tenant's unit (fmtDist, distRate, DU, TKM)",
     cb.includes("fmtDist(") && cb.includes("distRate(") && cb.includes("DU()") && cb.includes("TKM()"));
  ok("⭐ it says what it is not: a National Highways Carbon Tool return", cb.includes("not a National Highways Carbon Tool return"));
  // NARROWED 11 Oct 2026 (plain-English pass, notes/carbon-ui-1011): the same five sections, in the new words
  ok("⭐ the ranked list, the three methods side by side, the fleet comparison, the not-built panel and the limits",
     ["Which decisions change carbon most", "Three ways to count the same haul", "Diesel or battery electric, same tonnage",
      "Not built yet", "Known limits", "No figures are shown for these until each exists."].every(t => cb.includes(t)));
  ok("⭐ every factor's source, year and status on hover (title={prov(…)}) and as a status chip",
     (cb.match(/title=\{prov\(/g) || []).length >= 5 && cb.includes("<Chip s={f.status} />") && cb.includes("Factors used: source, year and status")
     && /const CARBON_TONE = \{ VERIFIED: [^}]*DERIVED: [^}]*ASSUMPTION: /.test(code));
  ok("the alternative's levers cover all seven drivers the brief names",
     ["recycled", "material", "vehicle", "fuel", "source", "route", "disposal"].every(d => cb.includes(`driver: "${d}"`)));
  ok("the recycled slider is disabled with the server's reason where the Government file has no closed-loop or primary row",
     cb.includes("disabled={!m.recycled_enabled || !!e.kg}") && cb.includes("Not available: {m.recycled_reason}."));
  ok("an EPD needs its reference (the field says so; the server refuses it otherwise)", cb.includes("EPD reference (required)"));
  // NARROWED 11 Oct 2026: "route distance", the Routes page's Bake named as the action
  // NARROWED 11 Oct 2026 (the process layout: the header's line moved into step 1, as the first of the server-counted
  // left-out lines, in the words of the "Left out here" list)
  ok("the unbaked lines are named, never estimated",
     // 13 Oct 2026 (W3, narrowed): plain words
     cb.includes('unrouted > 0 ? `${unrouted} plan line${unrouted === 1 ? " has" : "s have"} no route distance yet: transport not counted (route it on Data → Routes)` : ""')
     && cb.includes("const unrouted = (B.totals.lines || 0) - (B.totals.baked_lines || 0);")
     && cb.includes('{leftOut.length > 0 && <p className="text-sm text-amber-700 mt-2">{leftOut[0]}'));
  ok("🔴 the electric figures carry their basis: no Government electric HGV factor; the +2 t allowance is draft, not applied",
     cb.includes("no Government electric HGV factor exists") && cb.includes("is a draft rule and is not applied")
     && cb.includes("kWh per km × UK electricity") && !cb.includes("kWh per {DU()}") && cb.includes("Where Config has an electric profile for that lorry"));
  const cbStrings = (cb.match(/'[^'\n]*'|"[^"\n]*"|`[^`\n]*`/g) || []).concat(cb.match(/>[^<>{}]+</g) || []);
  const banned = (x) => /\b(compliant|secure|NH-approved|real-time|predict\w*|optimi[sz]\w*|trucks?)\b/i.test(x) || /\bAI\b/.test(x);
  ok("🔴 none of the banned words on the page: compliant, secure, NH-approved, real-time, AI, predict, optimise, truck",
     cbStrings.length > 50 && !cbStrings.some(banned), cbStrings.filter(banned).join(" | "));
  ok("🔴 no team id reaches the page (it never reads .ipt)", !cb.includes(".ipt"));
  ok("the scenario-only profiles (electric variants) never reach a forecast picker",
     code.includes("Object.entries((m && m.vehicle_details) || {}).forEach(([k, v]) => { if(v && v.scenario_only && !HIDDEN_VEHICLES.includes(k)) HIDDEN_VEHICLES.push(k); });"));
  ok("Config → Vehicles says an electric profile's kg CO₂e/km is derived", code.includes('placeholder={v.fuel === "electric" ? "derived: kWh × UK grid" : ""}'));
  ok("review (11 Oct): every flag the engine can raise reads in words — including the stand-in return, the unbaked swap and the missing disposal factor",
     ["UNBAKED", "KM_FROM_BASELINE_VEHICLE", "KM_SCALED", "ALT_ROUTE_NOT_BAKED", "EV_TRIP_EXCEEDS_BATTERY", "RETURN_NOT_BAKED",
      "RETURN_STAND_IN", "ROUTE_SWAP_NOT_BAKED", "NO_DISPOSAL_FACTOR"].every(k => new RegExp(`\\b${k}: "`).test(code))
     && code.includes("left out, not counted as zero"));
  ok("review: a supplier or destination that is not baked is offered but cannot be picked", (cb.match(/disabled=\{!(s|x)\.baked\}/g) || []).length === 2
     && (cb.match(/" — no route distance yet"/g) || []).length === 2);
  ok("review: the disposal choice lists only the routes the Government file publishes for the material", cb.includes("(r.disposal_routes || []).map(k =>")
     && !cb.includes('<option value="open_loop">'));
  ok("review: the electric range is the range on ONE charge, and an impossible trip is left out of both columns",
     cb.includes("Range on one charge") && cb.includes("fc.range_per_charge_km_min") && !cb.includes("daily_range") && cb.includes("left out of both columns"));
  ok("review: the benchmarks say how many line-months they leave out", cb.includes("bm(B).excluded_lines"));
  ok("after the UI pass (11 Oct): the Carbon page keeps the 14 px floor (13 px allowance; no 9, 10 or 11 px text) and no dashed border",
     !/text-\[(9|10|11)px\]/.test(cb) && !cb.includes("border-dashed"));
  ok("after the UI pass (11 Oct): the Carbon planner has its own rail icon, the Plan kicker, and the error kind of the empty state",
     /\n  carbon: \{ d: "M/.test(code) /* NARROWED 26 Nov 2026 (own look, icons step 1): the icon is a { d: ... } drawing */ && (cb.match(/<PageHeader title="Carbon planner" kicker="Plan"/g) || []).length === 2
     && cb.includes('<EmptyState kind="error" title="Couldn\'t compute the carbon scenario"'));
  // 11 Oct 2026 — the plain-English pass (notes/carbon-ui-1011, every item checked against its source)
  // NARROWED 11 Oct 2026 (the process layout: the "Approved plan" card is now step 1, "Your approved plan", from the step titles)
  ok("plain English: 'Approved plan', never 'Baseline' (National Highways uses baseline for its 2019/20 year)",
     cb.includes('const CARBON_STEP_TITLES = ["Your approved plan", ') && cb.includes('<CarbonStep n={1} data-guide="carbon-compare">') && !/\bBaseline\b/.test(cb)
     && cb.includes("than the approved plan (${pct(A.delta_pct)})") && !src.includes("What moves carbon most"));
  ok("plain English: a change is said in words ('tCO2e lower' / 'higher' / 'no change'), never by colour alone",
     cb.includes("tCO2e lower`") && cb.includes("tCO2e higher`") && cb.includes('"no change"') && cb.includes('<b style={{ color: tone(d.delta_t) }}>{moved(d.delta_t)}</b>'));
  ok("plain English: tCO2e and CO2e with a normal 2, % with no space, empty cells say what they mean",
     !cb.includes("CO₂e") && !/\} %/.test(cb) && cb.includes('"no data"') && cb.includes('>not applicable<') && cb.includes('"no alternative yet"'));
  ok("plain English: sentence-case headings, no 12 px text and no capitals for emphasis on the page",
     !cb.includes("uppercase") && !cb.includes("text-xs") && !/text-\[(9|10|11|12)px\]/.test(cb) && cb.includes('const h3 = "text-base font-semibold text-slate-800";'));
  ok("the warning line says what the page is not, before anything else", cb.includes('role="note"')
     && cb.includes("<strong className=\"text-base text-slate-800\">Planning estimates. Not a National Highways Carbon Tool return.</strong>"));
  // REVERSED 11 Oct 2026 (the user: "make it like a process, with a final target at the end": the six steps run top to
  // bottom on every screen, so the answer no longer jumps above the controls on a phone; a strip at the foot keeps it in view)
  // NARROWED 11 Oct 2026 (the review: the Guide's strip covered it): the strip at the foot carries data-sticky-foot, which the
  // Guide measures to lift its own strip above it
  ok("on a phone the steps run in order (the answer is not moved above the controls) and a strip at the foot keeps the result in view",
     !/\border-[12]\b|\blg:order-/.test(cb) && cb.includes('<div className="sticky bottom-0 z-10 mt-4" data-sticky-foot="">')
     && cb.includes('<button type="button" className="link-btn" onClick={toResult}>See step 5</button>')
     && cb.includes('document.getElementById("carbon-step-5")'));
  ok("lorry loads beside the carbon on both cards, the change in loads from the server (no subtraction in the browser)",
     cb.includes("Lorry loads (deliveries):") && cb.includes("lorries needed in the busiest month") && cb.includes("A.delta_trips")
     && !/fleet\.trips\s*-/.test(cb) && cb.includes("more lorry loads, because each lorry carries less") && !/two-way/i.test(cb));
  ok("the total visibly adds up, and says it is rounded", cb.includes("Material {t1(sc.totals.material_t)} + Transport {t1(sc.totals.transport_t)} + Waste disposal {t1(sc.totals.disposal_t)}")
     && cb.includes("Figures are rounded, so the parts may not add exactly to the total"));
  ok("the controls speak NH, CLOCS and EA words, each with one hint",
     ["Vehicle choice", "Haul distance: ", "Below 100% is a nearer supplier, above is farther", "Custom carbon factor (supplier EPD), kgCO2e per tonne",
      "Receiving site", "Disposal method", "Battery electric lorries", "Reused material", "Programme spend, in {CUR()} million (optional)"].every(t => cb.includes(t))
     && !cb.includes("Source distance") && !cb.includes("Send instead to"));
  ok("🔴 the NH intensity is the restated 159 → 181 (2023 prices), read from its own key, and called context only",
     cb.includes("const nhKpi = bm(B).nh_kpi || null;") && cb.includes("Context only: this page counts materials, haulage and waste disposal, not the same scope.")
     && !cb.includes("nh_kpi_t_co2e_per_gbp_m") && !cb.includes("2023_24"));
  ok("the methods are named in full: 'National Highways Carbon Tool method (for comparison)'; laden share says how it is counted",
     cb.includes("National Highways Carbon Tool method (for comparison)") && cb.includes("Wayscope: per vehicle-km, each leg at its own factor")   // RE-PINNED 8 Nov 2026
     && cb.includes("Every return leg is counted empty: back-loads are not modelled") && !cb.includes("Laden share of km"));
  // NARROWED 11 Oct 2026 (the process layout: the "By material" table became step 2's one row per category, with the NH
  // category on the name's hover; three tables remain, each inside a closed details)
  // NARROWED 17 Oct 2026 (UI audit #15, claude/ui-fix-keyboard): the two step-5 reference tables wrap their cells (tbl-wrap)
  ok("the tables use the app's .tbl style with a caption, and the NH category takes NH's own name for waste",
     (cb.match(/<table className="tbl(?: tbl-wrap)?">/g) || []).length === 3 && (cb.match(/<table className="tbl tbl-wrap">/g) || []).length === 2
     && (cb.match(/<table\b/g) || []).length === 3 && (cb.match(/<caption><b>/g) || []).length === 3
     && cb.includes('"Waste": "Waste + Waste Transport"')
     && cb.includes('title={`National Highways Carbon Tool category: ${bc ? (CARBON_NH_CATEGORY[bc.sheet] || bc.sheet || "no category") : "no category"}`}'));
  // after the show (11 Oct 2026, notes/carbon-ui-1011 items 8, 9, 11–15): every figure from the server
  // NARROWED 11 Oct 2026 (the process layout: "What this page counts" is now "What this counts", a closed details in step 1,
  // still above the result in step 5)
  ok("item 8 'What this page counts' sits above the answer, in the server's words, with what is left out from the server's counts",
     cb.includes('<details className="dash-more mt-3" data-guide="carbon-counts">') && cb.includes("<summary>What this counts</summary>") && cb.includes("const sw = data.scope_words || {};")
     && ["{sw.counts", "{sw.not_counted", "{sw.factors"].every(t => cb.includes(t)) && cb.includes("Nothing: every plan line is counted in full.")
     && cb.indexOf('data-guide="carbon-counts"') > cb.indexOf("<CarbonStep n={1}") && cb.indexOf('data-guide="carbon-counts"') < cb.indexOf("<CarbonStep n={2}")
     && cb.indexOf('data-guide="carbon-counts"') < cb.indexOf("<CarbonStep n={5}")
     && ["B.totals.material_excluded_tonnes", "fl0.RETURN_NOT_BAKED", "fl0.NO_DISPOSAL_FACTOR", "B.totals.wtw_lines_out"].every(t => cb.includes(t)));
  ok("item 9 each decision's lorry effect from the server (delta_trips, delta_vkm_km), the distance in the tenant's unit",
     cb.includes("const lorryEffect = (d) => [loadsWord(d.delta_trips), kmWord(d.delta_vkm_km)]") && cb.includes("dist(km)") && cb.includes("lorry-${DU()}")
     && cb.includes("<div className={hint + \" tabular-nums\"}>{lorryEffect(d)}</div>") && cb.includes("kmWord(A.delta_vkm_km)") && !/vkm\s*-/.test(cb));
  ok("item 11 the summary: one POST with the page's own body and the commentary, typed but never saved, stamped",
     cb.includes('data-guide="carbon-summary"') && cb.includes("commentary: note || null") && cb.includes("maxLength={1500}")
     && cb.includes("Printed on the summary as typed; not saved") && cb.includes("Download the summary (PDF)")
     && cb.includes("Wayscope planning estimate, DESNZ 2026 basis, not Carbon Tool figures") && !/localStorage/.test(cb));
  {
    const _mn = fs.readFileSync(path.join(ROOT, "backend", "main.py"), "utf8");
    ok("...the page's 1,500-character limit is the server's", /CARBON_COMMENTARY_MAX = 1500\b/.test(_mn));
  }
  ok("item 12 well-to-wheel beside the total on both cards and in the methods table, FORS's rule said as FORS says it",
     cb.includes("Transport well-to-wheel: {t1(sc.totals.transport_wtw_t)} tCO2e") && cb.includes("beside the total, not in it")
     && cb.includes("Wayscope, well-to-wheel (adds producing the fuel or electricity)")
     && cb.includes("FORS Silver and Gold require operators to report well-to-wheel; Bronze recommends it")
     && !cb.includes("this page does not show that figure yet") && cb.includes("{altCell(a => t1(a.totals.transport_wtw_t))}"));
  ok("item 13 the waste hierarchy step from the server on every disposal option, and the transfer-note line",
     cb.includes("const step = (k) => ((data.waste_hierarchy || {})[k] || \"\");") && cb.includes("{dispWord(k)}")
     && cb.includes("dispWord(x.disposal_route)") && cb.includes("waste transfer note (or a season ticket covering a series of transfers)")
     && cb.includes("Wayscope does not replace these or the duty of care") && cb.includes("title={data.waste_hierarchy_source"));
  ok("item 14 the life-cycle modules as a secondary line (hint size), named for BS EN 15804, from the server's stages",
     cb.includes("By life-cycle module: A1–A3 {t1((sc.stages || {})[\"A1-A3\"])} · A4 {t1((sc.stages || {}).A4)} · A5 {t1((sc.stages || {}).A5)}")
     && cb.includes("Life-cycle modules as BS EN 15804 names them"));
  // REVERSED 11 Oct 2026 (the review: "Buyer" is not one of CLOCS's roles — client, principal contractor, site operator, fleet
  // operator, notes/carbon-ui-research-1011.md — so the page no longer says "Roles as CLOCS names them"; and the client
  // agrees the target while a planner records it, as step 6 and the Dashboard say)
  ok("item 15 'Using these results': three steps, each saying who acts, never attributed to CLOCS; not a record of delivery",
     cb.includes('data-guide="carbon-using"') && ["{ who: \"Client\"", "{ who: \"Buyer\"", "{ who: \"Principal contractor\""].every(t => cb.includes(t))
     && !cb.includes("as CLOCS names them") && cb.includes("Agrees the carbon target for the scheme (a planner records it in step 6)")
     && !cb.includes("Sets the carbon target for the scheme") && cb.includes("they are not a record of what was delivered")
     && !/meets? CLOCS|CLOCS[- ]compliant|complies/i.test(cb));
  const gs2 = (src.match(/const GUIDE_STEPS = \{([\s\S]*?)\n\};/) || ["", ""])[1];
  ok("the guide has steps for the Carbon page, on its own anchors", /\n  carbon: \[/.test(gs2)
     && ["carbon-compare", "carbon-levers", "carbon-drivers"].every(a => gs2.includes(`anchor: "${a}"`) && src.includes(`data-guide="${a}"`)));

  // ---- 11 Oct 2026: the Carbon page as a process ending in the target (six steps; step 6 reads and sets it) --------
  // Source-level. What they prove: the six steps in order, top to bottom; the guide on the same six anchors; the
  // explanations in closed <details>; the target read and written only through /api/carbon/target with no figure in
  // the body (the server works every number out); planner or admin only; the hooks before the early returns; and
  // the merge's one way of saying a gap and a team across the four pages. Not covered here: the rendered states
  // (render_frontend.js). Not covered anywhere: the PUT / DELETE round trip from a browser, confirm(),
  // scrollIntoView and the sticky strip's look.
  const _cp = cb.slice(cb.indexOf("function CarbonPage("));
  ok("⭐ PROCESS: six numbered steps, in order, top to bottom: approved plan, materials, lorries and routes, surplus material, result, carbon target",
     cb.includes('const CARBON_STEP_TITLES = ["Your approved plan", "Materials", "Lorries and routes", "Surplus material", "Result", "Carbon target"];')
     && [1, 2, 3, 4, 5, 6].every(n => _cp.indexOf(`<CarbonStep n={${n}}`) > 0 && (n === 1 || _cp.indexOf(`<CarbonStep n={${n - 1}}`) < _cp.indexOf(`<CarbonStep n={${n}}`)))
     && (_cp.match(/<CarbonStep n=\{/g) || []).length === 6 && _cp.includes('<ol className="space-y-4" aria-label="The six steps">'));
  ok("...the step card is top level, never defined inside CarbonPage (inputs keep their focus, a details keeps its open state)",
     cb.indexOf("function CarbonStep(") > 0 && cb.indexOf("function CarbonStep(") < cb.indexOf("function CarbonPage(")
     && !/function CarbonStep\(|const CarbonStep =/.test(_cp));
  ok("...each step is a section named by its number and heading",
     cb.includes('aria-labelledby={"carbon-step-" + n + "-h"}') && cb.includes("<span>{CARBON_STEP_TITLES[n - 1]}</span>"));
  const gsC = (gs2.match(/\n  carbon: \[([\s\S]*?)\n  \],/) || ["", ""])[1];
  ok("⭐ the guide walks the same six steps, each on an anchor the page carries",
     (gsC.match(/anchor: "/g) || []).length === 6
     && ["carbon-compare", "carbon-levers", "carbon-lorries", "carbon-surplus", "carbon-drivers", "carbon-target"].every((a, i) =>
        gsC.includes(`anchor: "${a}", title: "${i + 1}. `) && _cp.includes(`<CarbonStep n={${i + 1}} data-guide="${a}">`)));
  ok("every explanation, table and list sits in a native details, closed (it stays in the markup the render harness reads)",
     (_cp.match(/<details className="dash-more/g) || []).length >= 10 && !/<details[^>]*\bopen\b/.test(_cp)
     && ["What this counts", "Use a supplier EPD", "Supplier and route, route by route", "Diesel or battery electric, same tonnage", "Transfer notes",
         "The result in full", "How the plan compares", "Three ways to count the same haul", "Add a commentary (optional)", "About these figures"].every(t => _cp.includes(`<summary>${t}`)));
  ok("🔴 step 6: the target goes only through /api/carbon/target; Set sends the decisions, the mode, the page state and the typed name, never a figure",
     cb.includes('targetCall("PUT", { mode, levers, ui_state: st, updated_by: who || null }, "Target set.")')
     && cb.includes('targetCall("PUT", { mode: k, updated_by: who || null }')
     && cb.includes('targetCall("DELETE", null, "Target cleared.")') && cb.includes('targetCall("GET", null, null)')
     // NARROWED 11 Oct 2026 (the review: a failed read left no way back but a reload): 4 → 5, the fifth is "Try again", a GET
     && (cb.match(/targetCall\("/g) || []).length === 5 && cb.includes('onClick={() => targetCall("GET", null, null)}>Try again</button>')
     && !/\b(target_t|cap_t|pct_below|approved_t|with_decisions_t)\s*:/.test(cb));
  ok("...a planner or admin code sets, switches or clears it; any other code reads it and is told who sets it",
     cb.includes("const canSet = !!(access && access.can_approve);") && cb.includes("{canSet ? (")
     // NARROWED 11 Oct 2026 (the review: one click rewrote the saved target): switching a saved target asks first
     && cb.includes("Your planner sets the scheme's carbon target.") && cb.includes("if(canSet && T.mode !== k && confirm(k === \"cap\"")
     && cb.includes("Every page shows the change.") && cb.includes("Switching it changes the saved target; you are asked first."));
  ok("...the two ways a target is held are the server's own words (carbon_target.MODE_WORDS), the picked one ticked as well as filled",
     cb.includes('const CARBON_TARGET_MODES = [["pct", "% below the approved plan"], ["cap", "Fixed tCO2e cap"]];')
     && /MODE_WORDS = \{"pct": "% below the approved plan", "cap": "Fixed tCO2e cap"\}/.test(fs.readFileSync(path.join(ROOT, "backend", "carbon_target.py"), "utf8"))
     && cb.includes("aria-pressed={mode === k}") && cb.includes('{mode === k ? "✓ " : ""}{w}'));
  ok("...Set waits for a choice that lowers carbon and says why when it cannot; replacing or clearing asks first",
     cb.includes('"Make a choice in steps 2 to 4 first."') && cb.includes('"These decisions do not lower carbon, so they cannot be the target."')
     && cb.includes("disabled={!!setWhy || tBusy}") && cb.includes(`confirm("Replace the scheme's carbon target with these decisions?")`)
     && cb.includes(`confirm("Clear the scheme's carbon target?")`));
  ok("...a refusal reads as a sentence: the server's own words for a 400, plain words for 401, 403 and anything else",
     cb.includes('if(status === 401) return "Sign in again to see the carbon target.";') && cb.includes('if(status === 403) return "Only a planner or admin code can change the carbon target.";')
     && cb.includes('typeof j.detail === "string"') && cb.includes('role="alert"'));
  ok("...the stored page state comes back into the controls only key by key (an object stays an object, electric a yes or no)",
     cb.includes("function carbonStateFrom(u){") && cb.includes('if(k === "electric") o[k] = !!v;') && cb.includes("setSt(carbonStateFrom(T.ui_state))"));
  ok("🔴 the new hooks sit before the page's early returns (React #310 blanked the app on 5 Oct)",
     _cp.indexOf("const [tg, setTg]") > 0 && _cp.indexOf("const alive = useRef(true);") > 0 && _cp.indexOf('targetCall("GET", null, null)') > 0
     && Math.max(_cp.indexOf("const [tg, setTg]"), _cp.indexOf("const alive = useRef(true);"), _cp.indexOf('targetCall("GET", null, null)')) < _cp.indexOf("if(!data && err) return"));
  // REVERSED 11 Oct 2026 (R2, one "on target" rule decided on the server): step 6 no longer works out a tolerance of its own
  // (it gave a cap no band while the Dashboard gave it 0.05% of the plan, so a 2.0 t gap read "on target" on one page and
  // "over" on the other). It now says the server's verdict in the shared words.
  ok("...step 6 compares nothing: no tolerance, no gap word of its own; the server's verdicts in the shared words (ctTargetLine, ctProgress)",
     !cb.includes("const tol =") && !cb.includes("gapWord") && !cb.includes("targetWords") && !/\* ?0\.0005/.test(cb)
     && cb.includes("const p6 = ctHere ? ctProgress(tg) : [];") && cb.includes("{ctTargetLine(tg)}") && cb.includes("{p6[0]}") && cb.includes("{p6[1]}")
     && !/S\.\w+_t\s*[-+*/]\s*S\./.test(cb));
  // 11 Oct 2026 (the review, low): the old guard only caught S-to-S arithmetic; this is the surfaces' guard, both ways round
  ok("🔴 ...and no carbon arithmetic anywhere on the page: no _t field added, taken, multiplied or divided, either way round",
     !/_t\s*[-+*/]\s*[\w(+]/.test(cb) && !/[-+*/]\s*(?:A|B|S|T|a|d|sc|e|s|c|t)\.[\w.]*_t\b/.test(cb));
  // NARROWED 11 Oct 2026 (the review: "one way of saying the target" was not one way): the page no longer builds its own target
  // sentence or gap words (it said "which is X today", "a fixed cap of", "N tCO2e over"; the Dashboard "= X", "X cap", "N over");
  // every page uses the same helpers, and a team code is told the target is the whole scheme's, not split by team
  ok("🔴 the merge: the Carbon page says the target and a gap with the other three pages' own helpers, and a team in the tenant's word",
     code.includes("tCO2e ${gap > 0 ? \"over\" : \"under\"} the target`") && !cb.includes("below the target") && !/your team's lines|per team\)/.test(cb)
     && !cb.includes("; on ${ctYour()} that is ") && !cb.includes("(a cap has no share per") && cb.includes("{ctScopeNote(tg)}")
     && code.includes('${gap > 0 ? "over" : "under"} the target'));
  ok("⭐ R3: 'Open the agreed decisions' is an approver's control only, and does nothing without a stored page state",
     cb.indexOf(">Open the agreed decisions</button>") > cb.indexOf("{canSet ? (") && cb.indexOf(">Open the agreed decisions</button>") < cb.indexOf("Your planner sets the scheme's carbon target.")
     && cb.includes("const openAgreed = () => { if(!canSet || !T || !T.ui_state) return; setSt(carbonStateFrom(T.ui_state));"));
  ok("...the agreed decisions are listed in step 6 to a scheme code only, as on the Dashboard",
     cb.includes("{!team && (T.lever_words || []).length > 0 && ("));
  ok("⭐ a failed read of the target: Set waits (it cannot know there is a target to replace), says why, and offers Try again",
     cb.includes("const setWhy = !tLoaded ? (tErr ? \"The scheme's current carbon target did not load, so a new one cannot be set yet.\" : \"Reading the current carbon target…\")")
     && cb.includes("const setTarget = () => {\n    if(!tLoaded) return;") && cb.includes("{!tLoaded && tErr && <button"));
  ok("⭐ a refused scenario: step 5, the strip at the foot and Set's reason all say 'Not updated' with the server's sentence; the old figures are called the previous choices",
     cb.includes(": err ? `Not updated: ${err}`") && cb.includes("Not updated: {err}{A ? \" The figures below are from your previous choices.\" : \"\"}")
     && cb.includes("{(A || err) && (") && cb.includes('<span role="alert" style={{ color: "var(--red)" }}>Not updated: {err}</span>')
     && cb.includes("err ? null : <p className=\"text-sm text-slate-600 mt-2\">Make a choice in steps 2 to 4 to see the result."));
  // NARROWED 22 Oct 2026 (claude/error-words): the prefix ends in a full stop and the why is errSay's sentence
  ok("...the summary's failure sits under its own button (pdfErr), never in the scenario's error; its hook is with the others",
     cb.includes("} catch(e){ setPdfErr(errSay(\"The summary could not be made.\", e)); }") && !cb.includes("setErr(\"The summary could not be made")
     && cb.includes("{pdfErr && <p") && _cp.indexOf("const [pdfErr, setPdfErr] = useState(null);") > 0
     && _cp.indexOf("const [pdfErr, setPdfErr] = useState(null);") < _cp.indexOf("if(!data && err) return"));
  ok("...an EPD says what it needs beside its fields, and an EPD in use is said beside the controls it switches off",
     cb.includes("Add the EPD reference: the result does not update until it has one.") && cb.includes("Type a number, with a point for decimals (for example 12.5).")
     && cb.includes("so recycled content and reuse do not apply (change it under Use a supplier EPD)."));
  ok("...Start again also clears step 6's last message; the route details count the choices made inside them; Set wraps on a phone",
     cb.includes('setSt(CARBON_EMPTY); setSpend(""); setTMsg(null);') && cb.includes("{chosenN ? ` · ${chosenN} chosen` : \"\"}")
     && cb.includes('<button type="button" className="btn-pri" style={{ whiteSpace: "normal" }} disabled={!!setWhy || tBusy} onClick={setTarget}>'));
  ok("...the date of a target is the reader's own day on every page (one helper, ctWhen), never toLocaleDateString's month words",
     cb.includes("ctWhen(T.updated_at)") && !cb.includes("toLocaleDateString") && code.includes("function ctWhen(at){"));
}

// ---- 10 Oct 2026: the UI pass (notes/ui-review-1009, mockups 1-6, 8 and 8b; colour-system-1010.md) ----
// Source-level, like everything above. What they prove: the tokens exist in both looks, the charts read
// the palette in fixed order and carry no raw hex, the shell is neutral (ink active rail item), the shared
// components exist and are used, the tables are 14 px in 40 / 32 px rows with a caption, and the four
// rebuilt pages carry no 9-11 px product text. Not covered: anything visual (no browser here).
{
  // (code has its comments stripped, so the slices end on the next function, never on a comment marker)
  const _fcBody = code.slice(code.indexOf("function Forecasts("), code.indexOf("function CostingTab("));
  const _cfBody = code.slice(code.indexOf("function ConfigPage("), code.indexOf("const dayName = (iso) => [", code.indexOf("function ConfigPage(")));
  const _dbWork = _dbBody.slice(_dbBody.indexOf("{!wall ? ("), _dbBody.indexOf("      ) : (\n        <>\n"));
  const _dbWall = _dbBody.slice(_dbBody.indexOf("      ) : (\n        <>\n"));
  // 13 Oct 2026 (W6, narrowed): the grid now holds a small by-day table in each details row, so the slice ends at the
  // </table> after the totals row, not the first one
  // NARROWED 25 Nov 2026 (task A): the table's class is an expression (cards on a tablet), and a forecast line's row is
  // laLineRow, a function before the page's return, so the slice is that function plus the table up to its totals row
  const _laGrid = _laBody.slice(_laBody.indexOf("const laLineRow = "), _laBody.indexOf("\n  };\n", _laBody.indexOf("const laLineRow = ")))
    + _laBody.slice(_laBody.indexOf('<table className={"tbl compact rd-table"'), _laBody.indexOf("</table>", _laBody.indexOf('<tr className="la-total')));
  // 8b. the data palette: six tokens, light and dark, read in fixed order, never a raw hex on a dataset
  // 11 Oct 2026 NARROWED: the user chose the orange-led palette (plan = brand orange, delivered = blue, model = violet)
  ok("the data palette is six tokens in the light look (plan orange, delivered blue, teal, model violet, gold, not-yet grey)",
    /--chart-1:#E8590C; --chart-1-soft:rgba\(232,89,12,\.18\); --chart-2:#0B4EA2; --chart-3:#0D9488; --chart-4:#7C3AED; --chart-5:#A07D34; --chart-none:#A8A29E;/.test(html));   // NARROWED 24 Nov 2026 (own look, stage 6): delivered is the sign blue (was #2563EB / Dark #5B8FF0); the palette check passes
  ok("...and six dark steps on the dark surface (validated 10 Oct, colour-system-1010.md)",
    /--chart-1:#E8681E; --chart-1-soft:rgba\(232,104,30,\.22\); --chart-2:#83A7DA; --chart-3:#13A193; --chart-4:#9572EE; --chart-5:#B48E3E; --chart-none:#6B6965;/.test(html));   // NARROWED 24 Nov 2026 (own look, stage 6): delivered is the sign blue (was #2563EB / Dark #5B8FF0); the palette check passes
  ok("⭐ the charts read the slots in FIXED order and a sixth series is grey, never a new hue (no cycled PALETTE)",
    code.includes('const CHART_SLOTS = ["--chart-1", "--chart-2", "--chart-3", "--chart-4", "--chart-5"];')
    && code.includes('const colorOf = (i) => tok(CHART_SLOTS[i] || "--chart-none", "#A8A29E");') && !/const PALETTE = \[/.test(code));
  ok("🔴 no Dashboard dataset carries a raw hex: planned is slot 1, delivered slot 2, the model slot 4 (status colours stay on the stockpile chart only)",
    !/backgroundColor: "#[0-9A-Fa-f]{6}"/.test(_dbBody) && !/borderColor: "#[0-9A-Fa-f]{6}"/.test(_dbBody)
    && _dbBody.includes('C2 = tok("--chart-2", "#0B4EA2"), C4 = tok("--chart-4", "#7C3AED")')   // NARROWED 24 Nov 2026 (own look, stage 6): the fallback follows the token
    && _dbBody.includes("data: D.actualM, backgroundColor: C2") && _dbBody.includes("data: D.fairM, backgroundColor: C4")
    && _dbBody.includes("data: D.co2M, borderColor: C1, backgroundColor: C1S"));
  // 8. the shell: warm neutrals, a dimmed rail whose active item is ink
  // NARROWED 23 Nov 2026 (the own look, Group A, stage 2): the greys are the neutral ramp made from the ink
  // (the warm stone line #E7E5E4 and the warm rail #FAFAF9 were the 11 Oct shell; the banned list rules out warm paper)
  ok("the shell tokens are the NEUTRAL greys made from the ink and the rail has its own two tokens, light and dark",
    /--line:#E1E2E4; --bg:#FFFFFF;/.test(html) && /--rail-bg:#F5F5F6; --rail-on:#1F2024;/.test(html) && /--rail-bg:#1B1D21; --rail-on:#F3F4F6;/.test(html));
  // NARROWED 24 Nov 2026 (the own look, Group A, stage 3): the chosen page is a 10 % sign blue tint with sign blue words (the own look: a
  // selection is a tint); still never the action colour, and never a fill (was ink on a white chip with a ring)
  ok("⭐ the rail's active item is the sign blue tint, not the action colour and not a fill (one accent on a neutral shell)",
    /\.rail-item\.is-on\{background:var\(--navy-soft\);color:var\(--navy\);font-weight:600;\}/.test(html)
    && code.includes('className={"rail shrink-0 flex flex-col transition-[width] duration-150 "')
    && code.includes('className={"rail-item w-full flex items-center gap-3 px-4 py-2 text-sm text-left transition " + (active ? "is-on" : "")}')
    && !code.includes('border-[color:var(--navy)] bg-slate-50 text-[color:var(--navy)] font-semibold'));
  // NARROWED 5 Nov 2026 (group 6): the same muted count also carries the new concerns, with its own title
  ok("...and the pending count is a muted number, not a gold badge", code.includes('<span className="rail-count" title={it.id === "concerns" ? `${badge} new concern(s)` : `${badge} line(s) waiting for approval`}>{badge}</span>'));
  // 11 Oct 2026 — the fresher shell (fresh-directions.html: A with B's orange button and kicker)
  // NARROWED 24 Nov 2026 (the own look, Group A, stage 4): the ONE primary button is the sign blue, white text (8.00:1), and
  // Dark's the light sign blue with dark text (8.66:1); orange is the brand only (was #C2410C / #FF8C14)
  ok("the action colour is its own token: the sign blue with white text in the light looks (8.0:1), the light sign blue with dark text in dark (8.7:1)",
    /--action:#0B4EA2; --action-fg:#FFFFFF;/.test(html) && /--action:#83A7DA; --action-fg:#141518;/.test(html)
    && /\.btn-pri\{display:inline-block;padding:7px 14px;border-radius:6px;background:var\(--action\);color:var\(--action-fg\);/.test(html)
    && (html.match(/var\(--brand-orange\)/g) || []).length <= 2);
  ok("the rail has line icons (inline SVG, no library) in place of the glyphs, one per nav entry",
    code.includes("function NavIcon({ id })") && code.includes("<NavIcon id={it.id} />") && !code.includes("{it.glyph}</span>")
    && ["dashboard", "submit", "forecasts", "lookahead", "locations", "routes", "zones", "config", "map"].every(k => new RegExp("\\n  " + k + ": \\{ d: \"M").test(code)));   // NARROWED 26 Nov 2026 (own look, icons step 1): each icon is a { d: ... } drawing
  ok("the rail search filters the pages in place, Enter opens the first match, Ctrl K focuses it",
    code.includes('placeholder="Find a page…"') && code.includes("g.items.filter(navMatch)") && code.includes("if(e.key === \"Enter\" && navFirst){ setPage(navFirst.id); setNavQ(\"\"); }")
    && code.includes('(e.ctrlKey || e.metaKey) && (e.key === "k" || e.key === "K")'));
  // REVERSED 24 Nov 2026 (own look, B1 stage 6; John's yes to the mockups): the place line is the mark and the place in
  // sentence case, the text face in the caption grey: no monospace, no capitals, no letter-spacing
  ok("PageHeader takes a place line (the mark and the place in sentence case); the four rebuilt pages pass one",
    code.includes("function PageHeader({ title, subtitle, actions, children, kicker })")
    && code.includes('{kicker && <div className="kicker"><img className="kicker-mark" src="/brand/mark.svg" alt="" aria-hidden="true" />{placeWords(kicker)}</div>}')
    && /\.kicker\{display:flex;align-items:center;gap:7px;font:400 12px\/1\.4 var\(--f-text\);color:var\(--muted\);/.test(html) && !/\.kicker\{[^}]*(monospace|uppercase|letter-spacing)/.test(html)
    && ['<PageHeader title="Dashboard" kicker=', '<PageHeader title="Forecasts" kicker="Plan"', '<PageHeader title="Configuration" kicker="Data"', '<PageHeader title="Look-ahead" kicker='].every(t => code.includes(t)));
  // NARROWED 24 Nov 2026 (own look, B1 stage 4): the strip is ruled, not boxed: a 2 px ink line on top, a hairline under
  // NARROWED 24 Nov 2026 (the Dashboard rethink, A1; John's round 2): the ink line is each CELL's top edge (2 px, or 4 px in a
  // status's colour), so the strip itself keeps only the hairline under it; still one ruled strip, no box
  ok("the Dashboard's six figures sit in one ruled strip, and Big screen is the orange action button",
    /\.dash-cards\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\);gap:0;border:0;border-bottom:1px solid var\(--line\);/.test(html)
    && /\.dash-cards \.dash-card\{[^}]*box-shadow:inset 1px 0 0 var\(--line\),inset 0 2px 0 var\(--ink\);/.test(html) && _dbBody.includes('className={wall ? "btn-sec" : "btn-pri"}'));
  ok("orange-led means the largest material over the whole programme takes slot 1; ranked on every row, so a filter never repaints",
    _dbBody.includes("const matRank = {}; rows.forEach(r => { matRank[r.material_type] = (matRank[r.material_type] || 0) + (r.tonnes || 0); });")
    && _dbBody.includes(".sort((a, b) => (matRank[b] || 0) - (matRank[a] || 0)"));
  // 11 Oct 2026 REVERSED (the user chose the Google style, options 4 + 1 + 2)
  ok("11 Oct: the tour bubble is Google-style — dark, slightly transparent, an arrow on the side it points from, text buttons",
    // NARROWED 30 Nov 2026 (L4 T33, T26 card 4): the ink panel is SOLID var(--popover-bg) with the one floating shadow; no see-through, no blur
    /\.guide-card\{position:fixed;z-index:9001;width:min\(300px,calc\(100vw - 24px\)\);background:var\(--popover-bg\);[^}]*box-shadow:var\(--float-shadow\)/.test(html)
    && !/\.guide-card\{[^}]*backdrop-filter/.test(html)
    && /\.guide-card\[data-place="above"\]::before/.test(html) && code.includes("data-place={place}"));
  {
    // NARROWED 14 Oct 2026 (D9): the signature gained `phone`
    const gf = (src.match(/function Guide\(\{ page, groups, phone \}\)\{([\s\S]*?)\n\}\n/) || ["", ""])[1];
    ok("11 Oct: nothing pops up uninvited — the first visit shows the strip and the dots, not the tour",
      gf.includes('setHints(true); setStrip(guideRead(key) !== "done");') && !/if\(s\.length\)\{ setSteps\(s\); setI\(0\); \}/.test(gf));
    ok("11 Oct: the strip offers the tour and × switches every tip off; dots one per distinct anchor, re-placed every second, none during the tour",
      // NARROWED 11 Oct 2026 (the review: on the Carbon page it covered the result strip): the strip's foot is 16 px, or just above a [data-sticky-foot]
      gf.includes(">Take the tour</button>") && gf.includes("style={{ left: railRight + 16, bottom: stripBottom }}") && gf.includes('aria-label="Hide the tips"') && gf.includes("onClick={off}")
      && gf.includes("const [stripBottom, setStripBottom] = useState(16);") && gf.includes("document.querySelector('[data-sticky-foot]')")
      && gf.includes("Math.round(window.innerHeight - fr.top) + 8 : 16;") && gf.indexOf("useState(16)") < gf.indexOf("if(!step) return hintsEl;")
      && gf.includes("if(seen.has(s.anchor) || !s.body) return; seen.add(s.anchor);") && gf.includes("const id = setInterval(place, 1000);")
      // NARROWED 18 Oct 2026 (decision 17): ...and none on a phone; NARROWED 9 Nov 2026: the phone bail moved to `own` (the strip is placed there too)
      && gf.includes("if(!hints || steps.length){ setDots([]); return; }"));
    // 18 Oct 2026 (UI audit decision 17, the user): the app's own dots are retired on the phone like the map's (decision 8) —
    // the effect draws none there, the strip stays (its "Take the tour" carries the tips), the ≤ 767 px rule hides a dot left
    // by a wider window until the next pass; a desk keeps its dots, named "Tip: <the step's title>"
    ok("🔴 decision 17: the app draws no guide dot on a phone (the dots effect bails on `phone`, which is in its deps), keeps the strip there, and the phone rule hides .guide-dot; a desk keeps its dots",
      gf.includes("if(!hints || steps.length){ setDots([]); return; }") && gf.includes("const own = phone ? [] : stepsOf();") && gf.includes("}, [hints, key, steps.length, phone]);")
      && gf.includes("{strip && (") && gf.includes('className="guide-dot" style={{ top: d.top, left: d.left }} aria-label={`Tip: ${d.title}`}')
      && /@media \(max-width:767px\)\{\.guide-dot\{display:none\}\}/.test(html) && (html.match(/\.guide-dot\{display:none\}/g) || []).length === 1
      && !/\.guide-dot\{display:none\}/.test(html.split("@media (max-width:767px){.guide-dot{display:none}}")[0]));
  }
  // REVERSED 11 Oct 2026 (the demo bar, the user: the map's strip "on every page"): the header badge and PR #20's
  // logic that hid it under the embedded map are gone — the bar under the header carries the notice on every view,
  // and the embedded map no longer draws its own. Nothing else read body[data-view] or body[data-map-open].
  ok("11 Oct (demo bar): the header's demo badge and PR #20's hide logic are gone — no .demo-badge, no body[data-view] / body[data-map-open] CSS, neither effect",
    // the CSS and the code with their comments removed (the comments say what went and why)
    ((css) => !/demo-badge/.test(css) && !/data-view|data-map-open/.test(css))
      ((html.match(/<style>([\s\S]*?)<\/style>/) || ["", ""])[1].replace(/\/\*[\s\S]*?\*\//g, ""))
    && !/demo-badge|data-view|data-map-open/.test(code)
    && !code.includes("document.body.dataset.view") && !code.includes("dataset.mapOpen") && !/\bmapOpen\b/.test(code));
  // ---- 11 Oct 2026: the demo bar on every page ---------------------------------------------------------------
  // The user: "There is a bar with FICTIONAL DEMO SCHEME · NOTHING HERE IS REAL and a guide button on the public
  // map. Lets have that on every page." One bar in App between the header and <main>, keyed on TENANT.demo_notice.
  {
    const appFn = (src.match(/function App\(\)\{([\s\S]*?)\n\}\n/) || ["", ""])[1];
    const appCode = (code.match(/function App\(\)\{([\s\S]*?)\n\}\n/) || ["", ""])[1];
    const hdrFn = (code.match(/function Header\(\{ view, role, setView, signOut, vehLang, setVehLang \}\)\{([\s\S]*?)\n\}\n/) || ["", ""])[1];
    const barFn = (src.match(/function DemoBar\(\{ onGuide \}\)\{([\s\S]*?)\n\}\n/) || ["", ""])[1];
    const portalFn = (src.match(/function Portal\(\{ role, who, meta, metaErr, vehLang, onPage \}\)\{([\s\S]*?)\n\}\n/) || ["", ""])[1];
    ok("⭐ the bar sits in App between <Header/> and <main> (main is flex-1 min-h-0, so it gives up the 26 px and nothing overflows)",
      /<Header view=\{view\} role=\{role\} setView=\{setView\} signOut=\{signOut\} vehLang=\{vehLang\} setVehLang=\{setVehLang\} \/>\s*(?:\{\}\s*)?<DemoBar onGuide=\{barGuide\} \/>\s*<main className="flex-1 min-h-0 flex flex-col">/.test(appCode)
      && (code.match(/<DemoBar /g) || []).length === 1);
    // NARROWED 11 Oct 2026 (review): the bar must be there at all (with no <DemoBar> indexOf is -1 and every "<" held,
    // so this passed with the bar deleted), and the label claimed Loading and the service error, which it cannot
    // cover: the notice is unknown until /api/meta answers. The embedded map keeps its own strip when the bar is absent.
    ok("⭐ ...so it is on every view once /api/meta has answered: the public map (and its password page), sign-in, and every Portal page (not over Loading or the service error; the embedded map keeps its own strip when the bar is absent)",
      appCode.indexOf("<DemoBar ") > 0
      && appCode.indexOf("<DemoBar ") < appCode.indexOf('{view === "public" && <PublicMap')
      && appCode.indexOf("<DemoBar ") < appCode.indexOf('{view === "login" && <Login') && appCode.indexOf("<DemoBar ") < appCode.indexOf('{view === "portal" && !(role && role.via === "reviewer") && ('));   // NARROWED 31 Oct 2026 (PR 3c): the staff app never for a client reviewer
    ok("🔴 keyed on TENANT.demo_notice: a real tenant (no notice) gets no bar at all",
      barFn.startsWith("\n  if(!TENANT.demo_notice) return null;") && !/use[A-Z]\w*\(/.test(barFn));
    ok("the bar shows the tenant's own words (uppercased by CSS, the full text on hover) and the Guide only when there is a tour to replay",
      barFn.includes('<span className="demo-bar-text" title={TENANT.demo_notice}>{TENANT.demo_notice}</span>')
      && barFn.includes('{onGuide && (') && barFn.includes('<button type="button" className="demo-bar-guide" onClick={onGuide} title="Replay the guide for this page">Guide</button>')
      && barFn.includes('className={"demo-bar" + (onGuide ? " has-guide" : "")}') && !/HEADER_DEMO_NAME|IPT/.test(barFn));
    ok("🔴 nothing in the bar touches the document while rendering (render_frontend's stub has no querySelector), and App reads no body dataset",
      !/document\./.test(barFn) && !/document\.body|querySelector/.test(appCode));
    // NARROWED 11 Oct 2026 (review): the notice is 14 px (the floor), not 13 px (the hint allowance): a required
    // notice is not a hint
    // NARROWED 13 Oct 2026 (D45, Option A chosen by the user): light grey with red text and a 3 px red rule, was ink
    // with amber text and a 1 px amber rule; the token values are pinned in the 13 Oct block at the end of this file
    // NARROWED 23 Nov 2026 (the own look, Group A): the bar's text is in the page's text face (var(--f-text), IBM Plex
    // Sans), was Inter; nothing else in the bar moves
    ok("the bar is CSS classes in <style>: 26 px, light grey with red text from tokens, centred, uppercase, letter-spaced, an ellipsis, the Guide at the right end, 14 px text",
      /\.demo-bar\{position:relative;flex:none;height:26px;display:flex;align-items:center;justify-content:center;padding:0 12px;background:var\(--demo-bg\);color:var\(--demo-fg\);border-bottom:3px solid var\(--demo-rule\);font:700 14px\/1 var\(--f-text\);letter-spacing:\.06em;/.test(html)
      && !/\.demo-bar[^{]*\{[^}]*font:[^;]*\b1[0-3](?:\.\d+)?px/.test(html)
      && /\.demo-bar-text\{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-transform:uppercase;\}/.test(html)
      && /\.demo-bar-guide\{position:absolute;right:8px;top:2px;height:21px;[^}]*font:600 14px\/21px /.test(html) && /\.demo-bar\.has-guide\{padding:0 84px;\}/.test(html)
      && /--demo-bg:#F1F5F9; --demo-fg:#B91C1C; --demo-rule:#DC2626;/.test(html));
    // REVERSED 11 Oct 2026 (review): on a phone the text no longer truncates. With the Guide beside it, 375 px cut the
    // notice to "FICTIONAL DEMO SCHEME · NOTHING H…" on every Portal page; below 640 px it now wraps whole (the map's
    // own phone strip wrapped too), the bar grows from its 26 px, and the Guide keeps its slot, vertically centred.
    ok("...the Guide keeps its slot at every width, phones included (below 640 px the text WRAPS whole, the bar grows, the button is centred)",
      /@media \(max-width:639px\)\{ \.demo-bar\{letter-spacing:\.03em;height:auto;min-height:26px;padding:4px 12px;line-height:1\.3;\} \.demo-bar\.has-guide\{padding:4px 76px 4px 12px;\} \.demo-bar-text\{white-space:normal;text-overflow:clip;text-align:center;\} \.demo-bar-guide\{top:50%;transform:translateY\(-50%\);\} \}/.test(html)
      && !/@media \(max-width:639px\)\{[^\n]*\.demo-bar-text\{[^}]*white-space:nowrap/.test(html)
      && !/hidden sm:|sm:inline|md:/.test(barFn));
    ok("...no Tailwind colour utility in the bar (no DARK-REMAP needed) and no brand orange",
      !/\b(?:bg|text|border)-(?:slate|amber|gray|white|black|blue|red|\[)/.test(barFn) && !/brand-orange/.test(barFn));
    ok("🔴 the header has no badge and no Guide button of its own any more (the bar has them)",
      !/demo-badge/.test(hdrFn) && !/GUIDE_EVENT|>\s*Guide\s*</.test(hdrFn) && !/TENANT\.demo_notice &&/.test(hdrFn)
      && /<AppearancePicker \/>/.test(hdrFn) && /Sign out/.test(hdrFn) && /Staff sign in/.test(hdrFn));
    ok("the bar's Guide: none on sign-in; the embedded map's tour on a map view once the map says it is ready; the app's guide on other Portal pages",
      appFn.includes('const onMap = view === "public" || (view === "portal" && page === "map");')
      // 11 Oct: "resume" (signing back in after a reload) has no guide either, like the sign-in view
      // NARROWED 14 Oct 2026 (G3): the set-password and dead-link views have no tour either
      // NARROWED 31 Oct 2026 (task 4a, PR 3c): nor the client reviewer's page
      && appFn.includes('const barGuide = (view === "login" || view === "resume" || view === "setpw" || view === "linkerr" || view === "review") ? null : onMap ? (mapTour ? startMapTour : null) : replayAppGuide;'));
    ok("🔴 a reload with a stored code starts on resume and re-checks it with /api/auth, never trusting it unchecked",
      // NARROWED 14 Oct 2026 (G3): a set-password link opens "setpw"; a lead's link, a stored code or a browser that
      // signed in with a login before (the hint) starts on "resume"; anything else the public map, as before
      // NARROWED 31 Oct 2026 (task 4a, PR 3c): the reviewers' email links to #review, which opens the sign-in (not the map) for someone not signed in here
      appFn.includes('const [view, setView] = useState(() => (START_LINK && START_LINK.purpose !== "demo") ? "setpw"\n    : (START_LINK || ACCESS.code || hasAuthHint()) ? "resume" : ((typeof location !== "undefined" && location.hash === "#review") ? "login" : "public"));')
      && appFn.includes('body: JSON.stringify({ code: ACCESS.code }) })')
      && appFn.includes('.then(info => { ACCESS.info = info; setRole(info); setView("portal"); })')
      // NARROWED 31 Oct 2026 (PR 3c): signIn() opens the review page for a client reviewer, else the portal (2 + that one)
      && (appFn.match(/setView\("portal"\)/g) || []).length === 2 && appFn.includes('setView(info && info.via === "reviewer" ? "review" : "portal");'));   // signIn(), the checked code resume and (G3) the checked session resume
    ok("...a 401 / 403 forgets the stored code; the public map is the fallback either way",
      appFn.includes('if(e === 401 || e === 403){ ACCESS.code = ""; try { sessionStorage.removeItem("modus_access_code"); } catch(x){} }')
      && /\.catch\(e => \{[\s\S]{0,400}setView\("public"\);\s*\}\);/.test(appFn));
    ok("...the map's readiness comes from a same-origin message of one type, and resets on every new screen (a new iframe announces itself again)",
      appFn.includes("if(e.origin === window.location.origin && e.data && e.data.type === MAP_TOUR_MSG) setMapTour(true);")
      && appFn.includes('window.addEventListener("message", on);') && appFn.includes('return () => window.removeEventListener("message", on);')
      && appFn.includes("useEffect(() => { setMapTour(false); }, [view, page]);") && /const MAP_TOUR_MSG = "wayscope-map-tour";/.test(src));
    ok("(review) tellMapBarOn: outside App, posts BAR_ON_MSG into each map iframe, same origin only, guarded",
      /function tellMapBarOn\(\)\{\n  try \{\n    document\.querySelectorAll\('iframe\[title="Public Route Map"\]'\)\.forEach\(f => \{\n      if\(f\.contentWindow\) f\.contentWindow\.postMessage\(\{ type: BAR_ON_MSG \}, window\.location\.origin\);\n    \}\);\n  \} catch\(e\)\{\}\n\}/.test(src)
      && !/postMessage\([^)]*["']\*["']/.test(src) && !appFn.includes("function tellMapBarOn"));
    ok("(review) App tells the map in an EFFECT on meta (after the bar is committed), demo tenant only; a hook, App has no early return",
      appFn.includes("useEffect(() => { if(meta && TENANT.demo_notice) tellMapBarOn(); }, [meta]);")
      && !/\n  if\([^\n]*\) return /.test(appFn));
    ok("...Portal reports its page up (a hook before its early returns), App passes setPage",
      portalFn.includes("useEffect(() => { if(onPage) onPage(page); }, [page]);")
      && portalFn.indexOf("useEffect(() => { if(onPage) onPage(page); }, [page]);") < portalFn.indexOf("if(metaErr){")
      && /<Portal role=\{role\} who=\{who\} meta=\{meta\} metaErr=\{metaErr\} vehLang=\{vehLang\} onPage=\{setPage\} \/>/.test(src));
    ok("🔴 the map's tour is started through the same-origin iframe, guarded: no iframe, the map password page (no guideStart) or a throw does nothing",
      /function startMapTour\(\)\{\n  try \{\n    const f = document\.querySelector\('iframe\[title="Public Route Map"\]'\);\n    const w = f && f\.contentWindow;\n    if\(w && typeof w\.guideStart === "function"\) w\.guideStart\(\);\n  \} catch\(e\)\{\}\n\}/.test(src));
    ok("⭐ both iframes are the map EMBEDDED: MAP_URL carries embed=1 and both iframes use MAP_URL",
      /const MAP_URL = "\/map\/\?embed=1&v=" \+ Date\.now\(\);/.test(src)
      && /<iframe src=\{MAP_URL\} title="Public Route Map" className="flex-1 w-full border-0" \/>/.test(src)
      && /<iframe src=\{MAP_URL\} title="Public Route Map" className="w-full h-full border-0" \/>/.test(src)
      && (src.match(/<iframe /g) || []).length === 2 && !/<iframe src="\/map/.test(src));
    {
      const mapHtml = fs.readFileSync(path.join(ROOT, "map", "index.html"), "utf8").replace(/\r\n?/g, "\n");
      // 11 Oct 2026 (review): the map hides its own notice only under a real .demo-bar, and the app tells it when the
      // bar arrives after the map has loaded
      ok("⭐ (review) the late-bar contract: the app posts 'wayscope-bar-on' that the map listens for, and the map looks for the .demo-bar the app renders",
        /const BAR_ON_MSG = "wayscope-bar-on";/.test(src) && mapHtml.includes("e.data.type !== 'wayscope-bar-on'")
        && mapHtml.includes("window.parent.document.querySelector('.demo-bar')") && /className=\{"demo-bar" \+ \(onGuide \? " has-guide" : ""\)\}/.test(src));
      ok("⭐ the contract with /map/: it posts the same message type, defines a global guideStart, and reads the same embed flag",
        mapHtml.includes("window.parent.postMessage({ type: 'wayscope-map-tour' }, location.origin);")
        && /\n    function guideStart\(\)\{/.test(mapHtml) && mapHtml.includes("new URLSearchParams(location.search).get('embed') === '1'"));
    }
    ok("the app's own guide is not mounted on the Route map (the embedded map runs its own): one 'New here?' strip there, and the app never touches wayscope_guide_map",
      // 14 Oct 2026 (narrowed): nor over the Dashboard's big screen
      // 14 Oct 2026 (narrowed, D9): nor over a desk page's card on a phone; the guide is told it is on a phone
      portalFn.includes('{page !== "map" && !phoneDesk && !(page === "dashboard" && wallOn) && <Guide page={page} groups={visible} phone={narrow} />}') && (src.match(/<Guide /g) || []).length === 1
      && !/\n  map: \[/.test((src.match(/const GUIDE_STEPS = \{([\s\S]*?)\n\};/) || ["", ""])[1]));
    ok("a page with no steps of its own (Config) replays the welcome, so the bar's Guide never does nothing",
      // NARROWED 14 Oct 2026 (D9): the page's steps come from stepsOf() (on a phone, its own set or the desk steps left out)
      /const startTour = \(\) => \{ setTip\(null\); setSteps\(build\(guideRead\("welcome"\) !== "done" \|\| !stepsOf\(\)\.length\)\); setI\(0\); \};/.test(src)
      && src.includes('const stepsOf = () => (phone && GUIDE_STEPS[key + "_phone"]) ? GUIDE_STEPS[key + "_phone"] : (GUIDE_STEPS[key] || []).filter(s => !(phone && s.desk));'));
  }
  {
    // NOTE 11 Oct 2026 (the demo bar): the bar above the map lives in App, not in PublicMap; this pin is about
    // PublicMap's own strip (the old title line and the Submit link), which stays gone
    const pm = (src.match(/function PublicMap\(\{ onLogin \}\)\{([\s\S]*?)\n\}\n/) || ["", ""])[1];
    ok("11 Oct: the public map page is only the map — no strip above it, no 'Submit a forecast' link; the header keeps Staff sign in",
      pm.includes('<iframe src={MAP_URL} title="Public Route Map" className="flex-1 w-full border-0" />')
      && !/Toggle <span|Approved haul-route forecasts|Submit a forecast/.test(pm.replace(/\/\/.*$/gm, ""))
      && code.includes('onClick={() => setView("login")}'));
  }
  {
    // NARROWED 14 Oct 2026 (G3): Login also takes the "you have been signed out" notice
    const lg = (src.match(/function Login\(\{ onSignIn, onBack, savedName, notice \}\)\{([\s\S]*?)\n\}\n/) || ["", ""])[1];
    ok("11 Oct: the staff sign-in uses the finalised theme — tokens, labels above, orange focus and button; no blue focus ring, no navy button",
      lg.includes('<div className="auth-card">') && lg.includes('className="btn-pri auth-go"') && lg.includes('<label htmlFor="auth-code">Access code</label>')
      && !/focus:ring-\[color:var\(--blue\)\]/.test(lg) && !/background:"var\(--navy\)"/.test(lg)
      // NARROWED 30 Nov 2026 (L4 T33, T26 card 6): ONE focus ring everywhere, 2 px sign blue 2 px off (the button stays the one filled action)
      && /\.auth-input:focus\{outline:2px solid var\(--navy\);outline-offset:2px;/.test(html));
    ok("11 Oct: the access code has a show / hide eye that flips the input type and its label",
      lg.includes('type={show ? "text" : "password"}') && lg.includes("onClick={() => setShow(s => !s)}")
      && lg.includes('aria-label={show ? "Hide access code" : "Show access code"}') && lg.includes("aria-pressed={show}")
      && lg.includes('placeholder="Access code"'));
  }
  // 5. the shared components
  ok("the empty-state family: one EmptyState with a kind, marked data-empty, no dashed border; a SkeletonTable; StatusWord; AppliedChips",
    code.includes("function EmptyState({ title, body, action, kind })") && code.includes('data-empty={k}') && !code.includes("border-dashed")
    && code.includes("function SkeletonTable({ cols, rows, caption })") && code.includes("function StatusWord({ status, label })") && code.includes("function AppliedChips({ chips, onClear, onClearAll, count })"));
  ok("...the three kinds are used: none (Forecasts), nomatch (Forecasts + Dashboard), error (Forecasts), and a skeleton while Forecasts and Config load",
    _fcBody.includes('<EmptyState kind="error" title="Forecasts did not load"') && _fcBody.includes('<EmptyState kind="nomatch" title="No lines match these filters"')
    && _fcBody.includes('<EmptyState title="No forecast lines yet"') && _dbBody.includes('<EmptyState kind="nomatch" title="No forecast lines match these filters"')
    && _fcBody.includes("<SkeletonTable cols=") && _cfBody.includes("<SkeletonTable cols="));
  // the table style: 14 px, 40 px rows (32 compact), a sticky header, numbers right-aligned, the sort shown once
  ok("the shared table style: 14 px, 40 px rows, 32 px compact, a sticky header, .num right-aligned, one sorted header",
    /\.tbl\{width:100%;border-collapse:separate;border-spacing:0;font-size:14px;font-variant-numeric:tabular-nums;/.test(html)
    && /\.tbl th\{position:sticky;top:0;z-index:1;/.test(html) && /\.tbl td\{padding:0 12px;height:40px;/.test(html)
    && /\.tbl\.compact th,\.tbl\.compact td\{height:32px;\}/.test(html) && /\.tbl \.num\{text-align:right;\}/.test(html) && /\.tbl th\.sorted::after\{content:" ▾";\}/.test(html));
  // 2 + 4. Forecasts
  ok("Forecasts: one .tbl with a caption, the unit in the header, numbers in .num cells, the one visible sort",
    // 13 Oct 2026 (W6, narrowed): one unit for every line through the switch (the header names it); what was typed,
    // in its own unit, is in the details
    // NARROWED 10 Nov 2026 (wave 4, card 2): + tab-cards, the table's cards at 768–1024 (three figures a row)
    _fcBody.includes('<table className="tbl rd-table tab-cards" data-rd-table="forecasts" style={{ "--tc-n": 3 }}>') && _fcBody.includes("<caption><b>Forecast lines</b> · {sortCaption}")
    && _fcBody.includes('{th(qtyHead, "quantity", true)}') && _fcBody.includes('<td className="num" data-label={qtyHead}>')
    // NARROWED 29 Oct 2026 (3b-2): a line typed as m³ of concrete shows that basis in Typed; every other line as before
    && _fcBody.includes('<RdItem t="Typed">{g.kg != null && g.concrete > 0') && _fcBody.includes(': `${fmt(g.quantity, g.unit)} ${unitLabel(g.unit)}`}</RdItem>') && _fcBody.includes('const [sort, setSort] = useState({ key: "quantity", dir: "desc" });'));
  ok("...a filter row with applied-filter chips and Clear all above the table; the status chips left the page header",
    _fcBody.includes('<div className="filter-row" data-guide="forecast-status">') && _fcBody.includes("<AppliedChips chips={applied} onClear={clearOne} onClearAll={clearAll}")
    && _fcBody.includes("const clearAll = () => setF({ status: \"ALL\", ipt: \"ALL\", discipline: \"ALL\", mine: false, q: \"\" });")
    && !_fcBody.includes("badge(s)"));
  ok("...Approve is the one visible action; Reject, Edit and Withdraw sit behind the row menu; status is a word with a dot",
    _fcBody.includes("<RowMenu name={g.routeId} note=") && _fcBody.includes(">Reject…</button>") && _fcBody.includes(">Edit in Submit forecast</button>") && _fcBody.includes(">Withdraw…</button>")
    // 13 Oct 2026 (W6, narrowed): the status is RowStatus, a word and an icon (Rejected, ROAD LIMIT, Pending, Mixed, Approved)
    && _fcBody.includes("<RowStatus word={st.word} tone={st.tone} more={st.more} />") && _fcBody.includes('className="btn-out btn-sm mr-1">Approve</button>') && !_fcBody.includes('className="btn-pri btn-sm mr-1">Approve</button>'));   // NARROWED 30 Nov 2026 (L4 T33, T26 card 1): a row's next step is a sign-blue outline
  ok("🔴 no 9, 10 or 11 px product text on the Forecasts page (the 13 px allowance only)",
    !/text-\[(9|10|11)px\]/.test(_fcBody));
  // 6. Configuration as a form
  ok("Config: a section list, a two-thirds form, labels above inputs, one Save bar, the token and Reset behind More",
    _cfBody.includes('<div className="cfg-grid">') && _cfBody.includes('<nav className="cfg-nav" aria-label="Configuration sections">')
    && _cfBody.includes('<div className="savebar" data-cfg-savebar="1">') && _cfBody.includes('<details className="row-menu" data-cfg-more="1">')
    && _cfBody.includes(">Reset to defaults…</button>") && _cfBody.includes('<label htmlFor={"cfg-" + k}>{l}</label>') && _cfBody.includes('<div className="hint">{help}</div>')
    // NARROWED 30 Nov 2026 (L4 T33, T26 card 2): the form runs the section's full width at a desk (was an 800 px column)
    && /\.cfg-grid\{display:grid;grid-template-columns:200px minmax\(0,1fr\);/.test(html) && /\.savebar\{position:sticky;bottom:0;/.test(html));
  ok("...every form label in the file is 14 px above its input; the 11 px uppercase label is gone",
    (code.match(/<span className="block text-sm font-medium text-slate-700 mb-1">/g) || []).length >= 40
    && !code.includes('text-[11px] uppercase tracking-wide text-slate-400') && !/text-\[(9|10|11)px\]/.test(_cfBody));
  ok("...one Discard beside Save, both in the bar; Reset keeps its confirm", _cfBody.includes(">Discard</button>") && _cfBody.includes('if(!confirm("Put every setting back to the starting values?'));   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): question 6
  // 13 Oct 2026 (W12, bundle B): Config → Map and bulletin — the scheme's council colour bands
  ok("⭐ W12: Config has a 'Map and bulletin' section, before Everything (JSON), with three band fields per measure",
    // NARROWED 30 Nov 2026 (L4 T33, T26 card 2): Everything (JSON) is still last of the sections, for an admin only
    _cfBody.includes('["seasonal", "Seasonal restrictions"], ["mapbulletin", "Map and bulletin"]]') && _cfBody.includes('.concat(canSave ? [["raw", "Everything (JSON)"], ["orgfile", "Organisation file"]] : [])')
    && _cfBody.includes('{tab === "mapbulletin" && (') && _cfBody.includes('data-cfg="council-breaks"')
    && _cfBody.includes('{[0, 1, 2].map(i => (') && _cfBody.includes('aria-label={`${l}, band ${i + 1} of 3`}')
    // REVERSED 9 Nov 2026 (v2.1 2.1-11b: the organisation's count, 2 movements a visit by default): the movements row in the organisation's count, its defaults read in that count
    && _cfBody.includes('placeholder={String(COUNCIL_BREAKS_DEFAULT[m][i] * (m === "movements" ? countPV(cfgCountMeta(doc)) : 1))}')
    && _cfBody.includes('`Movements by council: ${countLabel(cfgCountMeta(doc)).toLowerCase()}`') && _cfBody.includes('"Carbon by council: t CO₂e in the month"')
    && !_cfBody.includes("two-way movements a day"));
  // 9 Nov 2026 (2.1-11b): the helpers the Config page's band and count writers use, read off the page
  const _cntSrc = ["const countPV", "const countLabel", "const cfgCountMeta", "const breaksIn"].map(k => {
    const a = code.indexOf(k); return a < 0 ? "" : code.slice(a, code.indexOf("\n", a)); }).join("\n");
  const _sbSrc = (_cfBody.match(/const setBreak = \(d, m, i, v\) => \{[\s\S]*?\n  \};/) || [""])[0];
  const setBreak = _sbSrc ? new Function(_cntSrc + "\n" + _sbSrc + "; return setBreak;")() : null;
  const _d1 = { tenant: { name: "X" } };
  if (setBreak) { setBreak(_d1, "carbon", 0, 20); setBreak(_d1, "carbon", 1, 50); setBreak(_d1, "carbon", 2, 100); }
  const _d2 = JSON.parse(JSON.stringify(_d1));
  if (setBreak) { setBreak(_d2, "carbon", 0, null); setBreak(_d2, "carbon", 1, null); setBreak(_d2, "carbon", 2, null); }
  const _d3 = {};
  if (setBreak) setBreak(_d3, "movements", 1, 80);
  ok("⭐ W12: the fields write tenant.council_breaks (three per measure); clearing all three removes the row, so the default applies",
    !!setBreak && JSON.stringify(_d1.tenant.council_breaks) === '{"carbon":[20,50,100]}' && _d1.tenant.name === "X"
    // REVERSED 9 Nov 2026 (2.1-11b question B): typed movements bands say their unit (the organisation's count)
    && _d2.tenant.council_breaks === undefined && JSON.stringify(_d3.tenant.council_breaks) === '{"movements":[null,80,null],"movements_unit":"movements"}',
    JSON.stringify([_d1, _d2, _d3]));
  // 9 Nov 2026 (v2.1 2.1-11b, John's Q1 and questions B, F): Config → Planning's count switch
  {
    const _scSrc = (_cfBody.match(/const setCount = \(d, pv\) => \{[\s\S]*?\n  \};/) || [""])[0];
    const setCount = _scSrc ? new Function(_cntSrc + "\n" + _scSrc + "; return setCount;")() : null;
    const a = { tenant: { council_breaks: { movements: [50, 100, 200] } } };     // typed before the setting: visits
    if (setCount) setCount(a, 2);
    const b = JSON.parse(JSON.stringify(a)); if (setCount) setCount(b, 1);
    const c = {}; if (setCount) setCount(c, 1);
    const e = { planning: { count_visit_as: 1 }, tenant: { council_breaks: { movements: [25, 50, 100], movements_unit: "visits" } } };
    if (setCount) setCount(e, 2);
    ok("⭐ 2.1-11b: Config → Planning carries the count switch: 'Count a lorry coming and going as' 2 movements, in and out / 1 visit",
      _cfBody.includes('data-cfg="count-visit-as"') && _cfBody.includes('<label id="cfg-count-label">Count a lorry coming and going as</label>')
      && _cfBody.includes('[[2, "2 movements, in and out"], [1, "1 visit"]]') && _cfBody.includes("onChange={() => upd(d => { setCount(d, pv); })}")
      && _cfBody.includes('<div className="hint">Councils count 2. Changes the map, bulletin and Dashboard figures.</div>')
      && _cfBody.indexOf('data-cfg="count-visit-as"') > _cfBody.indexOf('data-cfg="return-journeys"'));
    ok("⭐ 2.1-11b: switching converts the typed movements bands so the same lorries keep the same colour (×2 to movements, ÷2 back)",
      // typed before the setting (no unit = visits) and read ×2 already: switching to 2 writes them in movements, the same colours
      !!setCount && a.planning.count_visit_as === 2 && JSON.stringify(a.tenant.council_breaks) === '{"movements":[100,200,400],"movements_unit":"movements"}'
      && b.planning.count_visit_as === 1 && JSON.stringify(b.tenant.council_breaks) === '{"movements":[50,100,200],"movements_unit":"visits"}'
      && c.planning.count_visit_as === 1 && c.tenant === undefined
      && JSON.stringify(e.tenant.council_breaks) === '{"movements":[50,100,200],"movements_unit":"movements"}',
      JSON.stringify([a, b, c, e]));
    {
      const g = { tenant: { council_breaks: { movements: [25, 50, 100] } } };      // live's bands (typed as visits), the default count
      if (setBreak) setBreak(g, "movements", 2, 300);
      ok("⭐ 2.1-11b: the band fields show and write the bands in the organisation's count (25 / 50 / 100 visits read 50 / 100 / 200 movements)",
        code.includes('const cur = (m === "movements" ? breaksIn(doc, countPV(cfgCountMeta(doc))) : ((doc.tenant || {}).council_breaks || {})[m]) || [];')
        && JSON.stringify(g.tenant.council_breaks) === '{"movements":[50,100,300],"movements_unit":"movements"}', JSON.stringify(g));
    }
    ok("2.1-11b: the count is read from meta.counting (the Dashboard) or the document being edited (Config); absent = 2",
      code.includes("const countPV = (meta) => (meta && meta.counting && Number(meta.counting.per_visit) === 1 ? 1 : 2);")
      && code.includes("const cfgCountMeta = (doc) => ({ counting: { per_visit: Number(((doc || {}).planning || {}).count_visit_as) === 1 ? 1 : 2 } });"));
    ok("2.1-11b (Q4): a route's cap is typed in lorry visits", code.includes('<F k="max_vehicles_per_day" label="Max lorry visits a day (flag only)" />')
      && !code.includes("Max vehicles / day"));
    ok("2.1-11b (Q2): 'two-way' is retired from every string a person reads in the app",
      !/["'`][^"'`\n]*two-way[^"'`\n]*["'`]/i.test(code), (code.match(/["'`][^"'`\n]*two-way[^"'`\n]*["'`]/i) || [""])[0]);
  }
  ok("🔴 W12: the section's words follow the word rule (no bake, server, endpoint, token or cached on this screen)",
    !/\b(bake|baked|server|endpoint|token|cached|geometry)\b/i.test(_cfBody.slice(_cfBody.indexOf('{tab === "mapbulletin"'), _cfBody.indexOf('{tab === "costing"'))));
  // 1. the one-screen Dashboard
  ok("Dashboard: the working view is six cards, four charts, and five collapsed sections; the big screen keeps its four WallSections",
    // NARROWED 24 Nov 2026 (the Dashboard rethink, A1): each card is named (k=…) and the strip sits in its size container
    (_dbWork.match(/<Card k="[a-z]+" label=/g) || []).length === 6 && _dbWork.includes('<div className="dash-cards-box"><div className="dash-cards" data-guide="dash-figures">')
    // NARROWED 5 Nov 2026 (group 6, PR 2): the Concerns section's own <details> lives in ConcernsDash, so still five here
    && (_dbWork.match(/<details className="dash-more"/g) || []).length === 5 && (_dbWork.match(/<ChartCanvas config=/g) || []).length === 8
    // 14 Oct 2026 (narrowed): five WallSections; the same eight charts, four in Charts and four in More charts
    // 17 Oct 2026 (narrowed): six WallSections — the sixth is the Simulation (SimWall), no chart in it
    && (_dbWall.match(/<WallSection show=\{sectionShown\(/g) || []).length === 6 && (_dbWall.match(/<ChartCanvas config=/g) || []).length === 8
    && (_dbWall.match(/<div className="wall-charts">/g) || []).length === 2);
  // REVERSED 9 Nov 2026 (v2.1 2.1-11b: the organisation's count, 2 movements a visit by default) (question E): the second card is the organisation's count, deliveries under it
  // REVERSED 24 Nov 2026 (the Dashboard rethink, A1; John's Q4): the sixth card is the carbon target's answer, NOT Transport
  // carbon (its figure moves to the carbon section, task B); "deliveries in and out" as drawn
  ok("...the six cards: material, lorry movements a day (deliveries × the count; working days from Config), vehicles needed, planned this week, delivered against plan, the carbon target",
    _dbWork.includes('<Card k="movements" label={countLabel(meta)} value={grp(Math.round(loadsPerDay * countPV(meta)))}')
    && _dbWork.includes("`${grp(Math.round(loadsPerDay))} deliveries in and out`") && !_dbWork.includes('label="Deliveries a day"') &&
    ['label="Material in view"', 'label="Lorries needed"', 'label="Planned this week"', 'label="Delivered against plan"', 'label="Carbon target"'].every(t => _dbWork.includes(t))
    && !_dbWork.includes('label="Transport carbon"')
    && _dbBody.includes("const wdPerMonth = +(((factors || {}).planning || {}).working_days_per_month || 22);") && _dbBody.includes("const loadsPerDay = K.totTrips / (nMonths * wdPerMonth);"));
  // 13 Oct 2026 (W5): narrowed — no onToggle handler any more; a chart in a collapsed section is built when its box
  // first has a size (ChartCanvas's ResizeObserver), so it is measured right on the first open
  ok("...a collapsed section re-measures what it holds when opened (13 Oct: each chart box watches itself; no onMore)",
    !_dbBody.includes("const onMore") && (_dbWork.match(/onToggle=\{onMore\}/g) || []).length === 0
    && (_dbWork.match(/<details className="dash-more"/g) || []).length === 5
    && /function ChartCanvas[\s\S]{0,2600}if\(!\(el\.clientWidth > 0 && el\.clientHeight > 0\)\) return;/.test(src));
  ok("...three filters in the header, the rest behind More filters, applied chips with Clear all",
    _dbBody.includes(">More filters ▾</summary>") && _dbBody.includes('<div className="row-menu-list dash-filters">') && _dbBody.includes("{!wall && <AppliedChips chips={applied} onClear={clearOne} onClearAll={clearAll}"));
  // 3. the Look-ahead grid
  ok("Look-ahead: the commit grid is a compact .tbl with a caption, the row named in words, a Week column, a Status column and a totals row",
    // 13 Oct 2026 (W6, narrowed): the caption follows the unit switch; the row is named by its two ends (team, section
    // and the rest in the details); ONE status column, after the route (the flags win over the week's state: decision 1)
    // NARROWED 25 Nov 2026 (task A): the first column is the Site (a line is named under its site)
    _laGrid.includes('"Planned quantity by day"}</b>') && _laGrid.includes('<th className="la-stick" style={{ minWidth: 280 }}>Site</th>')
    && _laGrid.includes('<th className="num">Week</th>') && _laGrid.includes("<th>Status</th>") && _laGrid.includes('<tr className="la-total rd-card">')
    // NARROWED 10 Nov 2026 (wave 3, finding 5): the status cell goes on with last week's shortfall as a second line
    && _laGrid.includes('<td className="rd-status" data-label="Status"><RowStatus word={st.word} tone={st.tone} more={st.more} />')
    && _laGrid.includes('{laCarryLine(carryBy[laCarryKey(line)], lf.some(f => f.code === "SHORTAGE"))}</td>'));
  ok("...the day cell is a figure until clicked, then an input that saves on blur, Enter or Escape",
    // 13 Oct 2026 (W6, narrowed): the weekend greying went with the weekend days (the grid shows Mon–Fri only)
    _laGrid.includes('<button type="button" className="la-cell"') && _laGrid.includes('onBlur={() => { saveDay(line, d); setEditing(null); }}')
    && _laGrid.includes('onKeyDown={e => { if(e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }}'));
  ok("🔴 no 9, 10 or 11 px text in the commit grid; status and flags are words with dots",
    // 13 Oct 2026 (W6, narrowed): LineFlags and StatusChip gave way to ONE RowStatus a row; the flags are words in the
    // status and in the details (flagWord with the grid's own word table)
    !/text-\[(9|10|11)px\]/.test(_laGrid) && /function laStatus\(flags, w\)\{[\s\S]*?word: flagWord\(f, LINE_FLAG_LABEL\)/.test(code)
    && _laGrid.includes("{laFlagGroups(lf).map(g => <RdItem key={g.code + g.where} t={g.word} wide bad={g.tone === \"bad\"}>")
    && /function laFlagGroups\(flags\)\{[\s\S]*?word: flagWord\(f, LINE_FLAG_LABEL\)[\s\S]*?const t = teamText\(f\.text \|\| ""\)/.test(code));
  // NARROWED 25 Nov 2026 (task A): the rail card became the flags line: how many flags, then each kind as a shape and its
  // word; "+N more" is gone (REVERSED, see the rail's ONE-line check)
  ok("...the flags line says how many flags, each kind a word with its shape; no '+N more'",
    /function LaFlagLine\(\{ rail, siteOfLine, onSite \}\)\{[\s\S]*?<b>\{rail\.count\} flag\{rail\.count === 1 \? "" : "s"\}<\/b>/.test(code)
    && !_laBody.includes("flags this week</span>") && !_laBody.includes("rail.flags.slice(0, 3)") && !_laBody.includes("more`"));
}

// ---- 11 Oct 2026: the carbon target on the Dashboard, Forecasts and Submit forecast -------------
// Source-level. What they prove: each surface reads GET /api/carbon/target in its OWN read (or, on
// Submit forecast, the preview's carbon block), nothing works carbon out in the browser, the
// six-card pin still holds, and the words are the contract's. Not covered here: the loaded
// states and the big-screen figure (render_frontend.js, from fixtures/carbon_target.json; ctFig is
// called directly, the Dashboard is not rendered in wall mode), and the read itself, the button's
// click and the error state (dom_frontend.js, against a stubbed fetch — NARROWED 11 Oct 2026: this
// comment claimed dom_frontend.js covered them before it did). Not covered anywhere: a browser, the live server.
{
  const c0 = src.indexOf("// ---- 11 Oct 2026: the carbon target on the Dashboard, Forecasts and Submit forecast");
  const c1 = src.indexOf("function Dashboard(");
  const ctSrc = c0 > 0 && c1 > c0 ? src.slice(c0, c1) : "";
  const ctc = ctSrc.split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const _dbc = code.slice(code.indexOf("function Dashboard("), code.indexOf("function DashboardToday("));
  const _dbW = _dbc.slice(_dbc.indexOf("{!wall ? ("), _dbc.indexOf("      ) : (\n        <>\n"));
  const _dbWl = _dbc.slice(_dbc.indexOf("      ) : (\n        <>\n"));
  const _fcc = code.slice(code.indexOf("function Forecasts("), code.indexOf("function CostingTab("));
  const _mxc = code.slice(code.indexOf("function Matrix("), code.indexOf("function Forecasts("));
  const mxCt = _mxc.slice(_mxc.indexOf("{cost && cost.carbon && (() => {"), _mxc.indexOf("{ctCellsTarget(ct)}</div>}") + 26);
  const GETS = /fetch\(`\$\{API\}\/carbon\/target`\)/g;
  ok("⭐ CARBON TARGET: one block of helpers before the Dashboard — the strip, the Forecasts line and the word helpers",
    ctSrc.length > 3000 && /* NARROWED 25 Nov 2026 (the Dashboard rethink, B): + transport, the fourth figure */ ctc.includes("function CarbonTargetStrip({ ct, err, onOpen, scheme, transport })") && ctc.includes("function CarbonTargetLine({ ct, err, pendingN })")
    && ["ctGap", "ctTargetLine", "ctProgress", "ctScopeNote", "ctSetBy", "ctCellsTarget", "ctFig"].every(f => ctc.includes(`function ${f}(`)));
  ok("🔴 ...each of the three surfaces reads it in its OWN read, a GET with no method: nothing on them writes the target",
    [_dbc, _fcc, _mxc].every(b => (b.match(GETS) || []).length === 1 && !/carbon\/target`,/.test(b))
    && (ctc.match(GETS) || []).length === 0 && !/fetch\(/.test(ctc));
  ok("...guarded by initialTarget (the render harness); Dashboard and Forecasts read it again on tick (big-screen refresh; Refresh, Approve, Reject, Withdraw), Submit forecast once",
    [_dbc, _fcc, _mxc].every(b => b.includes("const [ct, setCt] = useState(initialTarget || null);") && b.includes("if(initialTarget) return;"))
    && /fetch\(`\$\{API\}\/carbon\/target`\)[\s\S]{0,220}\}, \[tick\]\);/.test(_dbc) && /fetch\(`\$\{API\}\/carbon\/target`\)[\s\S]{0,220}\}, \[tick\]\);/.test(_fcc)
    && /fetch\(`\$\{API\}\/carbon\/target`\)[\s\S]{0,160}\}, \[\]\);/.test(_mxc)
    && _dbc.includes("{ if(live) setCtErr(true); }") && _fcc.includes("{ if(live) setCtErr(true); }"));
  ok("🔴 ...the Dashboard's new hooks sit before its early returns (React #310 blanked the app on 5 Oct)",
    _dbc.indexOf("const [ct, setCt]") > 0 && _dbc.indexOf("const [ct, setCt]") < _dbc.indexOf("if(err) return")
    && _dbc.indexOf("fetch(`${API}/carbon/target`)") < _dbc.indexOf("if(err) return"));
  ok("⭐ Dashboard: the carbon target is a section after Gate arrivals, NOT a seventh card; with no target, a button opens the Carbon planner through the Portal's page switch",
    // NARROWED 24 Nov 2026 (the Dashboard rethink, A1): the named cards and the strip's size container (task B moves the strip)
    // REVERSED 25 Nov 2026 (the Dashboard rethink, B); John's Q8 "as recommended"): the carbon target is no longer under the six cards (11 Oct): it
    // follows the three key charts and Gate arrivals, and comes before Cost over time and Top routes and the folds
    _dbW.includes("<CarbonTargetStrip ct={ct} err={ctErr} onOpen={onOpen} scheme={sites.length > 0} transport={{ t: K.totCo2, intensity: K.intensity, loaded: K.totCo2L, empty: K.totCo2E }} />") && (_dbW.match(/<Card k="[a-z]+" label=/g) || []).length === 6
    && _dbW.indexOf("<CarbonTargetStrip") > _dbW.indexOf('<div className="dash-cards-box"><div className="dash-cards" data-guide="dash-figures">')
    && _dbW.indexOf("<CarbonTargetStrip") > _dbW.indexOf("<GateArrivalsPanel") && _dbW.indexOf("<CarbonTargetStrip") > _dbW.indexOf('<div className="dash-charts" data-dash-charts="1">')
    && _dbW.indexOf("<CarbonTargetStrip") < _dbW.indexOf('<div className="dash-charts2" data-dash-charts="2">')
    && _dbW.indexOf("<CarbonTargetStrip") < _dbW.indexOf('<details className="dash-more"')
    // 14 Oct 2026 (narrowed): onWall also tells the Portal the big screen is on (no tour over it)
    // 14 Oct 2026 (narrowed, D9): the Portal tells the Dashboard it is on a phone (no big screen there)
    // NARROWED 5 Nov 2026 (group 6, PR 2): + canApprove (the Concerns section is for planners and admins)
    && code.includes("<Dashboard meta={meta} phone={narrow} canApprove={canApprove} onWall={(on) => { setRailOpen(!on); setWallOn(!!on); }} onOpen={setPage} />")
    // NARROWED 11 Oct 2026 (gate arrivals: the render harness's prop initialGates joins the signature); 14 Oct 2026: + phone
    // NARROWED 14 Oct 2026 (bundle G, W7: the render harness's prop initialClp joins the signature too; merged with D9's phone)
    // NARROWED 16 Oct 2026 (S7: the render harness's prop initialSim joins the signature)
    // RE-PINNED 29 Oct 2026 (the Simulation's own page): initialSim leaves the Dashboard; SimulationPage takes `initial`
    // NARROWED 5 Nov 2026 (group 6, PR 2): + canApprove
    // NARROWED 11 Nov 2026 (CLOCS idea C-I1): + initialQueue
    // NARROWED 24 Nov 2026 (the Dashboard rethink, A1): + initialLimits
    && code.includes("function Dashboard({ meta, initialData, initialWeek, initialTarget, initialGates, initialClp, initialLocations, initialQueue, initialLimits, onWall, onOpen, phone, canApprove })")
    // NARROWED 25 Nov 2026 (the Dashboard rethink, B): the button is made once (`btn`) and drawn in the title row of every state
    // NARROWED 2 Dec 2026 (L4 card T19 · 7): the button is .ct-plan-btn, with the phone's line beside it (CSS shows one)
    && ctc.includes('const btn = onOpen && <><button type="button" className="btn-sec ct-plan-btn" onClick={() => onOpen("carbon")}>Open the Carbon planner</button>'));
  ok("⭐ L4 T19 · 7: below 768 px no 'Open the Carbon planner' button, one plain line 'The Carbon planner opens on a computer or a tablet.' in its place; a computer and a tablet keep the button",
    ctc.includes('<span className="ct-plan-phone" data-ct-plan-phone="1">The Carbon planner opens on a computer or a tablet.</span></>;')
    && html.includes(".ct-plan-phone{display:none;}")
    && html.includes("@media (max-width:767px){[data-carbon-target] .ct-plan-btn{display:none;} [data-carbon-target] .ct-plan-phone{display:block;")
    && !html.includes("[data-carbon-target] .btn-sec{min-height:44px;}"));
  ok("...the big screen's Carbon group gains ONE target figure in the group's own pattern (a Fig with a title); the working view's group is unchanged",
    // 13 Oct 2026 (W3, narrowed): the Fig's words ride in its info box (value) instead of a title
    (_dbWl.match(/<Fig value=\{ctW\.value\} label="tCO2e target, all-in" sub=\{ctW\.sub\} info=\{\{ id: "dash\.target", value: ctW\.title \}\} \/>/g) || []).length === 1
    && !_dbW.includes("ctW.") && _dbc.includes("const ctW = ctFig(ct, ctErr);"));
  ok("⭐ Forecasts: the line sits under the PageHeader, before the list in every state; the pending count is the page's own (lines with a Pending month)",
    _fcc.includes("<CarbonTargetLine ct={ct} err={ctErr} pendingN={rows ? pendingN : null} />")
    && _fcc.indexOf('<PageHeader title="Forecasts"') < _fcc.indexOf("<CarbonTargetLine") && _fcc.indexOf("<CarbonTargetLine") < _fcc.indexOf("{err ? <EmptyState")
    && _fcc.includes('const pendingN = useMemo(() => groups.filter(g => g.statuses.has("Pending")).length, [groups]);')
    && ctc.includes("`The ${pendingN} pending line${pendingN === 1 ? \"\" : \"s\"} would add ${ctT(s.pending_t)} tCO2e.`"));
  ok("⭐ Submit forecast: the cells' carbon is the preview's own block (total and parts as sent, the unrouted words), inside the price strip, with the target beside it",
    mxCt.length > 300 && _mxc.indexOf('data-cost-strip="1"') < _mxc.indexOf("{cost && cost.carbon && (() => {")
    && _mxc.indexOf("{ctCellsTarget(ct)}</div>}") < _mxc.indexOf('data-foot="1"')   // NARROWED 27 Oct 2026: the formula left the screen (user guide §4.1); the foot is the not-routed status
    && mxCt.includes("Carbon of these cells: <b>{ctT(c.total_t)} tCO2e</b>")
    && mxCt.includes('[["material", c.material_t], ["transport", c.transport_t], ["waste disposal", c.disposal_t]]')
    && mxCt.includes('{c.unrouted ? " · no route distance yet, so transport is not counted" : ""}') && mxCt.includes("title={c.basis || undefined}")
    && code.includes("function Matrix({ meta, who, editTarget, vehLang, access, initialCost, initialTarget })"));
  ok("🔴 no carbon arithmetic in the browser: no factor, no × or ÷ 1000, no sum or difference of the server's tCO2e fields; the gaps are the server's",
    !/emissions_kg_co2e_per_km|kg_per_km|_factor|\* ?1000|\/ ?1000|0\.93939|7\.80307|19\.55376|1\.01398/.test(ctc + mxCt)
    && !/_t\s*[-+*/]\s*[\w(+]/.test(ctc + mxCt) && !/[-+*/]\s*(?:s|c|t|ct\.status|ct\.target)\.\w+_t\b/.test(ctc + mxCt)
    // NARROWED 11 Oct 2026 (R2): the words come from the server's verdict (on_target_*), not a comparison with the approved plan
    && ctc.includes("ctGap(s.on_target_as_forecast, s.gap_as_forecast_t)") && ctc.includes("ctGap(s.on_target_with_decisions, s.gap_with_decisions_t)"));
  // REVERSED 11 Oct 2026 (R2, one "on target" rule decided on the server; the % is held to 6 dp, so there is no rounding to absorb).
  // It asserted CT_ROUND and the Dashboard's own band (|gap| ≤ 0.05% of the plan, whatever the mode).
  ok("...the pages compare nothing: no band, no CT_ROUND anywhere; 'on target' is the server's on_target_* and the side is the gap's sign",
    !code.includes("CT_ROUND") && !/Math\.abs\(gap\)\s*<=/.test(code) && ctc.includes("function ctGap(on, gap){")
    && ctc.includes("if(on == null || gap == null) return null;") && ctc.includes('if(on) return "on target";')
    && fs.readFileSync(path.join(ROOT, "backend", "carbon_target.py"), "utf8").includes("ON_TARGET_TOL_T = 0.05"));
  // NARROWED 11 Oct 2026 (one way of saying the target on all four pages): a cap reads "a fixed cap of" everywhere (the toggle
  // shows on every page), a gap carries its unit, a team code's figures say whose lines they are and its target is the scheme's
  ok("⭐ the contract's words: the two modes, as forecast and with the agreed decisions, on / over / under the target",
    ctc.includes("`Target: ${pct} below the approved plan = ${ctT(s.target_t)} tCO2e`")
    && ctc.includes("`Target: a fixed cap of ${ctT(t.cap_t)} tCO2e (${pct} below the approved plan when it was set)`")
    // REVERSED 13 Oct 2026 (each team its share of the target, the user's 12 Oct decision): a team code's line said
    // "for the whole scheme, not split by team"; it now names its own share (the server's target_t and share_pct)
    && ctc.includes("return `Target for ${ctYour()}: ${ctT(s.target_t)} tCO2e, ${(+s.share_pct).toFixed(1)}% of ${of}`;")
    && ctc.includes("const of = t.mode === \"cap\" ? `the scheme's fixed cap of ${ctT(t.cap_t)} tCO2e` : `the scheme's target (${pct} below the approved plan)`;")
    && ctc.includes("have no share of it while the agreed decisions do not fit the plan`;") && !ctc.includes("ctSplit")
    && ctc.includes("`As forecast: ${ctT(s.approved_t)} tCO2e${g1 ? \", \" + g1 : \"\"}`")
    && ctc.includes("`With the agreed decisions: ${ctT(s.with_decisions_t)} tCO2e${g2 ? \", \" + g2 : \"\"}`")
    && ctc.includes("s.invalid ? (dash ? `With the agreed decisions: —` : s.invalid)")
    && ctc.includes('${gap > 0 ? "over" : "under"} the target') && ctc.includes("pct = `${(+t.pct_below).toFixed(1)}%`"));
  ok("⭐ the same three things on the Dashboard, Forecasts, Submit forecast and the big screen: the target line and both figures, from one pair of helpers",
    (ctc.match(/ctTargetLine\(ct\)/g) || []).length >= 4
    // NARROWED 25 Nov 2026 (the Dashboard rethink, B)): the Dashboard's strip shows As forecast and With the agreed decisions as two FIGURES with the
    // server's verdicts (ctFigStatus), not as ctProgress's sentences: three users left in this block, a fourth is the top strip's "i"
    && (ctc.match(/ctProgress\(ct(, true)?\)/g) || []).length >= 3 && ctc.includes("function ctFigStatus(on, gap){")
    && ctc.includes("return `${ctTargetLine(ct)} · ${p1} · ${p2}`;") && ctc.includes("<div className=\"ct-line\">{p1} · {p2}</div>")
    && !ctc.includes("approved plan now") && !ctc.includes("the scheme's cut") && ctc.includes("with the agreed decisions: \" + g2"));
  ok("...Submit forecast prints the server's sentence under its line when the decisions no longer apply",
    _mxc.includes("{ct && ctOk(ct) && ct.status.invalid && <div className=\"w-full ct-note\">{ct.status.invalid}</div>}"));
  ok("...the Dashboard's strip offers the Carbon planner whether a target is set or not",
    // NARROWED 25 Nov 2026 (the Dashboard rethink, B)): ONE button, in the title row the strip draws in every state (none set, not loaded, set)
    // NARROWED 2 Dec 2026 (L4 card T19 · 7): the button carries .ct-plan-btn, and a phone line rides beside it
    ctc.includes('const btn = onOpen && <><button type="button" className="btn-sec ct-plan-btn" onClick={() => onOpen("carbon")}>Open the Carbon planner</button>')
    && (ctc.match(/\{btn\}/g) || []).length === 1 && (ctc.match(/\{head\(/g) || []).length === 2);
  ok("🔴 the Dashboard's subtitle names a team, never its id (it printed the raw id; on main too)",
    code.includes('(ipt === "none" ? "no " + TEAM().toLowerCase() : teamText(ipt))') && !code.includes('(ipt === "none" ? "no " + TEAM().toLowerCase() : ipt)'));
  ok("...all-in said once where transport-only figures sit: the strip names the Transport carbon card, the big-screen figure the group it joins",
    ctc.includes('const CT_ALLIN = "All-in: making the material, transport and waste disposal";')
    // NARROWED 11 Oct 2026 (the review: a team code read "your team's lines only" and "on the whole approved plan" about the same figures)
    // REVERSED 25 Nov 2026 (the Dashboard rethink, B); Q10): the all-in sentence moved into the strip's "i" (with the target line); the Transport
    // carbon card left the top strip (A1) and is the strip's fourth figure, "Transport carbon, in view", so nothing says "card above"
    && ctc.includes("const allIn = `${CT_ALLIN}, on ${team ? `the approved plan on ${ctYour()}` : \"the whole approved plan\"}. ${ctTargetLine(ct)}.`;")
    && ctc.includes('<InfoTip id="dash.target" value={allIn} />') && !ctc.includes("The Transport carbon card above counts transport only.")
    && ctc.includes('CT_ALLIN + ". The other carbon figures here are transport only"') && ctc.includes("s.approved_transport_t"));
  ok("...no target says who sets it; a team code reads its own lines in the tenant's word (a cap is not compared), never a team id",
    // NARROWED 11 Oct 2026 (one "no target" sentence, CT_NONE + CT_WHO, on all four pages; a team code's figures are never compared
    // with the scheme's target in either mode, so "with the scheme's cut applied to them" is REVERSED)
    ctc.includes('const CT_NONE = "No carbon target set yet.";') && ctc.includes('const CT_WHO = "A planner sets it in the Carbon planner.";')
    // NARROWED 25 Nov 2026 (the Dashboard rethink, B)): the Dashboard's strip writes the sentence as a template (it picks one of three states' words)
    && (ctc.match(/\{CT_NONE\} \{CT_WHO\}/g) || []).length === 1 && (ctc.match(/`\$\{CT_NONE\} \$\{CT_WHO\}`/g) || []).length === 3
    && !/No carbon target set yet\. A planner|No scheme carbon target|No carbon target is set yet/.test(code)
    && ctc.includes("const ctYour = () => `your ${TEAM().toLowerCase()}'s lines`;") && ctc.includes('ct.status.scope === "team"')
    // REVERSED 13 Oct 2026 (each team its share): "The target is for the whole scheme, so they are not compared with it." and
    // ctSplit ("not split by team") are gone; the note says whose lines and how the share is split
    && ctc.includes("against their share of the scheme's target: the target split by each ${TEAM().toLowerCase()}'s plan with the agreed decisions. The shares add up to the target.")
    && !ctc.includes("so they are not compared with it") && !ctc.includes("with the scheme's cut applied to them.")
    && !ctc.includes("not split by") && !/\.ipt\b|IPT ?[1-6]|teamName\(|teamText\(/.test(ctc + mxCt));
  ok("...the agreed decisions are listed for a scheme code only, collapsed (a team code's GET still carries them: this is wording, not a lock)",
    ctc.includes("{!ctTeam(ct) && words.length > 0 && (") && ctc.includes('<details className="ct-more">') && ctc.includes("const words = t.lever_words || [];"));
  ok("🔴 the target's words: tCO2e with a plain 2, none of the banned words, no small, uppercase or colour-only text",
    !/CO₂/.test(ctc + mxCt) && /tCO2e/.test(ctc) && /tCO2e/.test(mxCt)
    && !/\b(secure|trusted by|testimonials?|real-time|optimi[sz]\w*|predict\w*|telematics|live tracking|compliant|NH-approved|trucks?)\b/i.test(ctc + mxCt)
    && !/\bAI\b/.test(ctc + mxCt) && !/text-xs|text-\[(9|10|11|12)(\.\d)?px\]|uppercase/.test(ctc + mxCt) && !/style=\{\{ ?color/.test(ctc + mxCt));
  ok("...its colours and sizes are tokens in <style>: 14 px lines, 13 px notes, no new Tailwind colour utility to remap for the dark look",
    // NARROWED 24 Nov 2026 (own look, B1 stage 5): the strip is a ruled section (1 px ink line), not a box
    /\.ct-strip\{background:none;border:0;border-top:1px solid var\(--ink\);/.test(html) && /\.ct-line\{font-size:14px;[^}]*color:var\(--ink\)/.test(html)
    && /\.ct-note\{font-size:13px;[^}]*color:var\(--muted\)/.test(html)
    && !/\b(?:bg|text|border)-(?:white|black|slate|gray|red|amber|green|emerald|blue)\b/.test(ctc + mxCt) && !/\b(?:bg|text|border)-\[/.test(ctc + mxCt));
}

// ---- 11 Oct 2026: Gate arrivals on the Dashboard ----------------------------------------------
// Source-level. What they prove: the panel is one block before the carbon target's (so the carbon
// slice's pins keep their shape), the Dashboard reads GET /api/gates/arrivals?month=N in its OWN read
// keyed on the panel's month, the browser derives nothing (no ceil, no ÷ 60, no payload), the words are
// the contract's ("if arrivals are spread evenly", red only and always with a word), teams reach the
// screen through teamText, and the six cards / five sections / eight charts / four big-screen sections
// are untouched. Not covered here: the loaded states (render_frontend.js, from fixtures/gate_arrivals.json),
// the read, a failed read and the month change (dom_frontend.js). Not covered anywhere: a browser, the live server.
{
  const g0 = src.indexOf("// ---- 11 Oct 2026: Gate arrivals on the Dashboard");
  const g1 = src.indexOf("// ---- 11 Oct 2026: the carbon target on the Dashboard, Forecasts and Submit forecast");
  const gaSrc = g0 > 0 && g1 > g0 ? src.slice(g0, g1) : "";
  const gac = gaSrc.split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const _dbc = code.slice(code.indexOf("function Dashboard("), code.indexOf("function DashboardToday("));
  const _dbW = _dbc.slice(_dbc.indexOf("{!wall ? ("), _dbc.indexOf("      ) : (\n        <>\n"));
  const _dbWl = _dbc.slice(_dbc.indexOf("      ) : (\n        <>\n"));
  const ctSrc = src.slice(g1, src.indexOf("function Dashboard("));
  const gaIdsStripped = gac.replace(/key=\{g\.gate_id\}|data-ga-gate=\{g\.gate_id\}|key=\{r\.g\.gate_id\}|data-ga-li=\{r\.g\.gate_id\}/g, "");
  ok("⭐ GATE ARRIVALS: one block before the carbon target's, holding the panel and its word helpers",
    gaSrc.length > 1500 && gac.includes("function GateArrivalsPanel({ ga, err, month, months, onMonth, sited, phone, onOpen, queue, sites })")   /* NARROWED 11 Nov 2026 (CLOCS idea C-I1) */
    && gac.includes("const gaMonthToday = (months) => {") && gac.includes("const gaFlagWord = (g) =>")
    && ctSrc.startsWith("// ---- 11 Oct 2026: the carbon target") && !ctSrc.includes("GateArrivalsPanel"));
  // NARROWED 11 Oct 2026 (review): the read is also skipped on the big screen, where the panel is not rendered
  ok("🔴 the Dashboard reads it in its OWN GET, guarded by initialGates and by wall, keyed on tick, the month and wall; nothing in the block fetches",
    /fetch\(`\$\{API\}\/gates\/arrivals\?month=\$\{gaMonth\}`\)[\s\S]{0,260}\}, \[tick, gaMonth, wall\]\);/.test(_dbc)
    && /if\(initialGates\) return;\n\s*if\(wall\) return;\n\s*let live = true;\n\s*setGaErr\(false\);/.test(_dbc)
    && _dbc.includes("const [ga, setGa] = useState(initialGates || null);") && _dbc.includes("if(initialGates) return;")
    && _dbc.includes("{ if(live) setGaErr(true); }") && !/fetch\(/.test(gac) && !/gates\/arrivals[^`]*`,/.test(_dbc)
    && (_dbc.match(/fetch\(`\$\{API\}\/gates\/arrivals/g) || []).length === 1);
  // NARROWED 14 Oct 2026 (the user took the recommendation): the panel moved from under the carbon strip to under the
  // four charts, so the charts are on the first screen at 1920 x 1080; still before the first collapsed section
  ok("⭐ the panel sits under the three key charts, before the carbon target and the first collapsed section; the six cards, five sections, eight charts are untouched",
    // NARROWED 11 Nov 2026 (CLOCS idea C-I1): + the months with a queue and the sites picked
    _dbW.includes("<GateArrivalsPanel ga={gaShown} err={gaErr} month={gaMonth} months={months} onMonth={setGaMonth} sited={sites.length ? sitesWords(sites, locList) : \"\"} phone={!!phone} onOpen={canApprove ? onOpen : null} queue={gaQueue} sites={sites} />")
    // REVERSED 25 Nov 2026 (the Dashboard rethink, B); Q8): Gate arrivals follows the three key charts and comes BEFORE the carbon target, and
    // Cost over time (with Top routes) comes after both
    && _dbW.indexOf("<GateArrivalsPanel") < _dbW.indexOf("<CarbonTargetStrip") && _dbW.indexOf("<GateArrivalsPanel") < _dbW.indexOf('<details className="dash-more"')
    && _dbW.indexOf("<GateArrivalsPanel") < _dbW.indexOf("<ChartCanvas config={costCfg} title=")
    && _dbW.indexOf("<GateArrivalsPanel") > _dbW.indexOf('<div className="dash-charts" data-dash-charts="1">')
    && (_dbW.match(/<Card k="[a-z]+" label=/g) || []).length === 6 && (_dbW.match(/<details className="dash-more"/g) || []).length === 5   // NARROWED 24 Nov 2026 (A1): named cards
    // 13 Oct 2026 (W5): narrowed — the five sections no longer carry onToggle={onMore} (see the W5 block)
    && (_dbW.match(/<ChartCanvas config=/g) || []).length === 8 && (_dbW.match(/onToggle=\{onMore\}/g) || []).length === 0);
  ok("the hooks sit before the early returns (React #310)",
    _dbc.indexOf("const [ga, setGa]") > 0 && _dbc.indexOf("const [ga, setGa]") < _dbc.indexOf("if(err) return")
    && _dbc.indexOf("const [gaMonth, setGaMonthRaw] = useState(() => (initialGates && initialGates.month) || keptMonth(\"ga\") || gaMonthToday(months));") < _dbc.indexOf("if(err) return")
    && _dbc.indexOf("fetch(`${API}/gates/arrivals") < _dbc.indexOf("if(err) return"));
  ok("🔴 the words: 'if arrivals are spread evenly', 'Queue likely', 'Spacing holds', 'No check-in time typed', 'coming to load', lorries not trucks; none of the banned words; no small, uppercase or colour-only text",
    gac.includes('const GA_SPREAD = "if arrivals are spread evenly";') && gac.includes('"Queue likely"') && gac.includes('"Spacing holds"')
    && gac.includes('"No check-in time typed"') && gac.includes("Coming to load") && gac.includes('"not typed"') && gac.includes("min a lorry")   // 13 Oct 2026 (W6, narrowed): "Coming to load a day" is a details label
    // 11 Oct 2026 (review): a pending-only gate (gap null) says so, before the check-in test, and never "one every —"
    && gac.includes('g.gap_minutes == null ? "No approved arrivals" : (g.gate_minutes == null ? "No check-in time typed" : "Spacing holds")')
    // 13 Oct 2026 (W6, narrowed): the cell reads "2.6 min"; the full sentence is in the details
    && gac.includes('{g.gap_minutes == null ? "No approved arrivals." : `One every ${gaMin(g.gap_minutes)} ${GA_SPREAD}.`}') && gac.includes('{g.gap_minutes == null ? "none" : gaMin(g.gap_minutes)}')
    // REVERSED 24 Nov 2026 (Dashboard rethink A2, gate dials): the sentence "{ga.label}: lorries a day at each gate, all … together, …" left the screen; its sense is in the "i"
    && !gac.includes("all {TEAMS().toLowerCase()} together") && !gac.includes("{ga.label}: lorries a day at each gate") && !/every \{TEAMS\(\)/.test(code)
    && code.includes('text: "Each gate\'s lorries a day, every team together, spread evenly over its open hours, against what it can check in. Queue likely from 85 %; over capacity past 100 %."')
    // REVERSED 10 Nov 2026 (UI critique 17): the empty panel says "Pick another month, or approve a line." with an Open Forecasts button
    && gac.includes("Pick another month, or approve a line.") && !gac.includes("Pending lines appear as a note until they are approved")
    && gac.includes("a day{r.cap == null ? \"\" : ` of ${grp(r.cap)}`}") && gac.includes("The gate arrivals did not load.")   // NARROWED 24 Nov 2026 (Dashboard rethink A2, gate dials): the dial's line "164.0 a day of 150"
    && !/\b(secure|trusted by|testimonials?|real-time|optimi[sz]\w*|predict\w*|telematics|live tracking|compliant|NH-approved|trucks?|booking|peak hour)\b/i.test(gac)
    && !/\bAI\b/.test(gac) && !/text-xs|text-\[(9|10|11|12)(\.\d)?px\]|uppercase/.test(gac) && !/style=\{\{ ?color/.test(gac));
  // REVERSED 14 Oct 2026 (bundle G, W17, the user's D42 follow-up): two steps, each always with a word — red "Over gate
  // capacity" (the 11 Oct red rule, renamed) and amber "Queue likely" at 85 % (the gold token, RowStatus "warn"); no green tick
  ok("🔴 always with a word: red 'Over gate capacity' ('bad'), amber 'Queue likely' ('warn', the gold token) and grey otherwise; no tick",
    gac.includes('<RowStatus word={gaFlagWord(g)} tone={gaTone(g)} />')
    // NARROWED 24 Nov 2026 (Dashboard rethink A2, gate dials): "ok" is the verdict's dot and a fine dial's arc colour (CSS); a dial's WORD is never "ok" (gaDialWord: null when fine)
    && (gac.match(/"ok"/g) || []).length === 2 && gac.includes('const vTone = nOverG ? "bad" : nNearG ? "warn" : "ok";')
    && gac.includes('const gaDialTone = (r) => r.cap == null ? "none" : r.over ? "bad" : r.near ? "warn" : "ok";')
    && gac.includes(': r.over ? "Over capacity" : r.near ? "Queue likely" : null;')
    && code.includes('const gaTone = (g) => g.flag === "red" ? "bad" : g.flag === "amber" ? "warn" : "none";')
    && gac.includes('<RdItem t="Status" wide bad={g.flag === "red"}>{g.reason}</RdItem>') && !gac.includes("title={g.reason}")
    && code.includes('g.flag === "red" ? "Over gate capacity" : g.flag === "amber" ? "Queue likely"') && gac.includes('"data-ga-flag": g.flag || "none"'));
  ok("the browser derives nothing: no division, ceil or payload arithmetic in the block; it formats the server's fields",
    !/Math\.ceil|\/ *60|payload|\* *60|working_days *[*\/]|[*\/] *working_days/.test(gac)
    // NARROWED 11 Oct 2026 (review): `unbaked_note` was a field the server never sends; the block renders only the contract's
    && ["arrivals_per_day", "laden_per_day", "empty_per_day", "gap_minutes", "gate_minutes", "per_team", "origin_share_note", "pending_per_day", "pending_lines"].every(f => gac.includes(f))
    && !gac.includes("unbaked"));
  ok("teams reach the screen through teamText only; no id is rendered",
    gac.includes("teamText(t)") && gac.includes("teamText(t.team)") && !/g\.gate_id\}|location_id\}|scope\}|fallthrough_routes/.test(gaIdsStripped)
    && !/IPT ?[1-6]/.test(gac) && gac.includes("each {TEAM().toLowerCase()}'s lorries"));   // NARROWED 24 Nov 2026 (Dashboard rethink A2, gate dials): the TEAMS() sentence left; the fold names the tenant's team word
  ok("the month select uses the Dashboard's month words (monthLabelAbs) and defaults to today's month clamped to the horizon",
    gac.includes("monthLabelAbs(i, startYear)") && gac.includes("Math.max(1, Math.min(n,") && gac.includes('aria-label="Month"')
    && gac.includes("onChange={e => onMonth(+e.target.value)}"));
  ok("the states are data attributes the DOM and render harnesses read: error / none / set, each root a guide anchor",
    // NARROWED 2 Dec 2026 (L4 card T19 · 1): a fourth state, "loading", while the first read is out: a third root, a guide anchor too
    gac.includes('data-gate-arrivals="error"') && gac.includes('data-gate-arrivals={state}') && gac.includes('const state = gates.length === 0 ? "none" : "set";')
    && gac.includes('data-gate-arrivals="loading"') && (gac.match(/data-guide="dash-gates"/g) || []).length === 3 && gac.includes('if(!ga) return err'));
  ok("⭐ L4 T19 · 1: while the first read is out Gate arrivals draws its title, its Month box and a loading line at once, and keeps the dials' room (no jump when it lands)",
    gac.includes("`Loading ${monthLabelAbs(month, startYear)}'s gate arrivals…`") && /\.ga-first\{min-height:250px;\}/.test(html)
    && /@media \(max-width:767px\)\{\.ga-first\{min-height:520px;\}\}/.test(html)
    && gac.indexOf('<h3 className="ct-h">Gate arrivals<InfoTip id="dash.gates" /></h3>') > 0 && gac.indexOf('<h3 className="ct-h">Gate arrivals<InfoTip id="dash.gates" /></h3>') < gac.indexOf("const gates = ga.gates || [];"));
  ok("the empty state is the EmptyState family (kind none) and the error line copies the carbon strip's shape",
    gac.includes('<EmptyState kind="none" title={sited ? `No gates at these sites in ${ga.label}` : `No approved lines in ${ga.label}`}')
    && gac.includes('<div className="ct-strip ga-strip" data-gate-arrivals="error" data-guide="dash-gates"><span className="ct-line">The gate arrivals did not load.</span></div>'));
  ok("the CSS is tokens: 14 px table text, --ink / --line, no Tailwind colour in the block",
    /\.ga-table\{[^}]*font-size:14px;[^}]*color:var\(--ink\)/.test(html) && /\.ga-table th\{font-size:14px/.test(html) && /\.ga-table td\{font-size:14px/.test(html)
    && /\.ga-sel\{font-size:14px/.test(html) && !/\b(?:bg|text|border)-(?:white|black|slate|gray|red|amber|green|emerald|blue)\b/.test(gac) && !/\b(?:bg|text|border)-\[/.test(gac));
  // 11 Oct 2026 (review): under 720 px the header row is hidden, so each cell carries its column's label (the phone test)
  ok("on a phone every figure cell carries its column's label: data-label on the four figure cells and the ::before rule in the media query",
    // 13 Oct 2026 (W6, narrowed): the 720 px rule became the shared .rd-table cards below 768 px
    ["Arrivals a day", "Average gap", "Check-in a lorry", "Status"].every(l => gac.includes(`data-label="${l}"`))
    && /@media \(max-width:767px\)\{[\s\S]*?\.rd-table>thead\{display:none;\}[\s\S]*?\.rd-table tr\.rd-row>td\[data-label\]::before,\.rd-table tr\.rd-card>td\[data-label\]::before\{content:attr\(data-label\);/.test(html)
    && gac.includes('<table className="ga-table rd-table" data-rd-table="gates">'));
  const gsGa = (src.match(/const GUIDE_STEPS = \{([\s\S]*?)\n\};/) || ["", ""])[1];
  ok("the guide names the panel and the anchor exists",
    gsGa.includes('{ anchor: "dash-gates", title: "Gate arrivals.", body: "Lorries a day at each gate, every team together, and the average gap if arrivals are spread evenly." },')
    && src.includes('data-guide="dash-gates"'));
  // 13 Oct 2026 (W3, narrowed): the footnote's gate sentence moved: the read and the rule to the technical guide (T1, T3),
  // the rule in plain words to the panel's info box
  ok("the gate arrivals read and how the figure is made: the technical guide and the panel's info box",
    // NARROWED 17 Oct 2026: the gap is the gate's open minutes (its hours or the default gate hours, less shut times and bands)
    _tg.includes("<code>GET /api/gates/arrivals?month=N</code>") && _tg.includes("The gap is the gate's open minutes ÷ arrivals, an average with no hourly")
    // NARROWED 14 Oct 2026 (bundle G, W17): the info box's how-to now names the gate's open minutes and the peak bands
    && _tg.includes("all teams summed at the gate a lorry arrives by")
    && src.includes("Capacity = open minutes (less shut times and peak bands) ÷ check-in minutes a lorry. Averages, no peak hour.")   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): shorter; the full rule is in t1-gates
    && !src.includes("peak bands, else the shift)")
    && _tg.includes("<code>backend/gate_hours.py</code>") && _tg.includes("<strong>Queue likely</strong> (amber)")
    && src.includes('<h3 className="ct-h">Gate arrivals<InfoTip id="dash.gates" value={anyDefault ? `${ga.label}. Where no hours are typed, a gate is open ${ga.default_hours}.` : ga.label} /></h3>') && !_dbBody.includes("every {TEAMS()"));   // NARROWED 24 Nov 2026 (Dashboard rethink A2, gate dials): the "i" carries the month and the default hours
  ok("the big screen is unchanged: still four sections, and the panel is not on it",
    // 14 Oct 2026 (narrowed): five sections now (More charts); the panel is still not on it
    // 17 Oct 2026 (narrowed): six sections (the Simulation); the Gate arrivals panel is still not on it
    !_dbWl.includes("<GateArrivalsPanel") && (_dbWl.match(/<WallSection show=\{sectionShown\(/g) || []).length === 6
    && (src.match(/\{ key: "(?:today|kpis|charts|stock)",/g) || []).length === 4);
}

// ---- 16 Oct 2026 (S3): the busiest hour on the Gate arrivals panel ----------------------------------------------------
// Source-level. What they prove: the "Gate by gate" table carries a sixth column, "Busiest hour", read from the server's
// `busiest_hour` (sim.py's average working day) and formatted only; the details line says the hour and what the gate can
// check in an hour; the server's note is printed under the table. Not covered here: the loaded rows (render_frontend.js).
{
  const b0 = src.indexOf("// ---- 11 Oct 2026: Gate arrivals on the Dashboard");
  const b1 = src.indexOf("// ---- 11 Oct 2026: the carbon target on the Dashboard, Forecasts and Submit forecast");
  const gb = src.slice(b0, b1).split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const gbW = gb.slice(gb.indexOf("const gaBusyCell"), gb.indexOf("function GateArrivalsPanel"));
  ok("⭐ S3: the gate table has a sixth column, Busiest hour, with its phone label, and the details row spans six",
    gb.includes('<th scope="col" className="num">Busiest hour</th><th scope="col">Status</th>')
    && gb.includes("colSpan={6}") && !gb.includes("colSpan={5}")
    && ["Arrivals a day", "Average gap", "Check-in a lorry", "Busiest hour", "Status"].every(l => gb.includes(`data-label="${l}"`)));
  ok("S3: the cell and the details line format the server's busiest_hour (lorries, hour, hours, per_hour); nothing is worked out",
    gbW.includes('const gaBusyCell = (b) => b && b.lorries ? `${b.lorries} at ${b.hour}` : "—";')
    && gb.includes("{gaBusyCell(g.busiest_hour)}") && gb.includes('<RdItem t="Busiest hour" wide>{gaBusyWords(g.busiest_hour)}</RdItem>')
    && gbW.includes("`The gate can check in ${gaN1(b.per_hour)} an hour.`") && gbW.includes("No check-in time typed, so nothing is compared.")
    && gbW.length > 200 && !/Math\.(ceil|floor|round|max)\(|\/ *60|\* *60/.test(gbW));
  ok("S3: the server's note on where the busiest hour comes from is printed under the notes",
    gb.includes('{ga.busiest_note && <div className="ct-note" data-ga-busy-note="1">Busiest hour{ga.busiest_loads != null ?')  // NARROWED 10 Nov 2026 (U5): a few words and an "i" box, no 30-word note on the screen
    && gb.indexOf("data-ga-busy-note") > gb.indexOf("(ga.notes || []).map("));
  ok("S3: no banned word and no 'peak hour' in the new words",
    !/\b(secure|real-time|optimi[sz]\w*|predict\w*|telematics|live tracking|trucks?|peak hour)\b/i.test(gbW));
}

// ---- 16 Oct 2026 (S7): the Simulation on the staff Dashboard ----------------------------------------------------------
// Source-level. What they prove: the section sits under Gate arrivals on the desk Dashboard only (not the big screen),
// folded and read on first open with one GET; it writes nothing and keeps nothing (no storage, no address: D86); the
// figures are the server's (the browser draws positions and counts what it draws, nothing else); dots not icons (D81);
// its own Mapbox instance, never removed; no new script; no hourly HERE switch (D92); the holding area greyed; the words.
// Not covered here: the rendered section (render_frontend.js), the reads and the clock (dom_frontend.js), a browser.
{
  const s0 = src.indexOf("// ---- 16 Oct 2026 (S7): the Simulation on the staff Dashboard ----");
  // RE-PINNED 8 Nov 2026 (2.1-13): CommitMap takes `today` and `sub`
  const s1 = src.indexOf("function CommitMap({ meta, bucket, tick, lines, title, height, flush, fill, today, sub }){");
  const simSrc = s0 > 0 && s1 > s0 ? src.slice(s0, s1) : "";
  const simc = simSrc.split("\n").map(l => l.replace(/^\s*\/\/.*$/, "")).join("\n");
  const fn = (name, next) => simSrc.slice(simSrc.indexOf(`function ${name}(`), next ? simSrc.indexOf(next) : undefined);
  // 17 Oct 2026: the panel ends where the big screen's SimWall begins (same block)
  // RE-PINNED 29 Oct 2026 (the Simulation's own page): the panel is SimulationPage, ending where the phone wrapper begins
  const mapSrc = fn("SimMap", "const SIM_TL_LEFT"), panelSrc = fn("SimulationPage", "// the phone's Simulation: the same page");
  const _dbS = code.slice(code.indexOf("function Dashboard("), code.indexOf("function DashboardToday("));
  const _dbSW = _dbS.slice(_dbS.indexOf("{!wall ? ("), _dbS.indexOf("      ) : (\n        <>\n")), _dbSWl = _dbS.slice(_dbS.indexOf("      ) : (\n        <>\n"));
  ok("⭐ S7: one block before CommitMap holding the panel, its player, map, timeline, scenario, table and phone list",
    // RE-PINNED 29 Oct 2026 (its own page): SimulationPage (+ PhoneSimulation, SimDashLine); the player takes the page's controls and site; the map `wall`
    simSrc.length > 20000 && ["function SimulationPage({ meta, months, phone, initial })", "function PhoneSimulation({ meta, months })", "function SimDashLine({ ga, month, months, onOpen })",
      // RE-PINNED 24 Nov 2026 (the Simulation's full screen): the player takes full / onLeave / bar, the map `full` (sim_full_screen.js)
      "function SimPlayer({ meta, D, store, scenario, controls, site, open, startAt, full, onLeave, bar })", "useEffect(() => { if(!open) setPlaying(false); }, [open]);",
      // RE-PINNED 28 Oct 2026 (simulation v2): the map and the timeline take the chosen site
      "function SimMap({ meta, D, store, frame, site, wall, full })", "function SimTimeline({ D, t, onSeek, site })", "const SimScenario = React.memo(function SimScenario(",
      "const SimTable = React.memo(function SimTable(", "function SimPhoneList({ D })", "function simFrame(D, legs, t)", "function simQS(month, sc, legs)"].every(f => simSrc.includes(f))
    && !code.includes("function SimulationPanel("));
  // RE-PINNED 29 Oct 2026 (the Simulation's own page, card 1): the Dashboard keeps ONE line under Gate arrivals (the busiest gate from the
  // Gate arrivals reply, no second simulation run) with a button to the page; the page itself mounts on a desk and, as PhoneSimulation, on a phone
  ok("⭐ S7: one line under Gate arrivals on the desk Dashboard, before the folded sections; never on the big screen; the page mounted from the Portal",
    _dbSW.includes("<SimDashLine ga={gaShown} month={gaMonth} months={months} onOpen={onOpen} />")
    && _dbSW.indexOf("<SimDashLine") > _dbSW.indexOf("<GateArrivalsPanel") && _dbSW.indexOf("<SimDashLine") < _dbSW.indexOf('<details className="dash-more"')
    && !_dbSWl.includes("<SimDashLine") && !code.includes("<SimulationPanel") && (code.match(/<SimDashLine /g) || []).length === 1
    && code.includes('{page === "simulation" && !narrow && <SimulationPage meta={meta} months={meta.months} />}')
    && code.includes('{page === "simulation" && narrow && <PhoneSimulation meta={meta} months={meta.months} />}')
    && (code.match(/<SimulationPage /g) || []).length === 2 && !/fetch\(/.test(fn("SimDashLine", "// ---- 17 Oct 2026: the Simulation on the BIG SCREEN"))
    && fn("SimDashLine", "// ---- 17 Oct 2026: the Simulation on the BIG SCREEN").includes('onOpen("simulation")'));
  // RE-PINNED 29 Oct 2026 (its own page): read on MOUNT (the page is the fold), keyed on the month and the scenario
  ok("⭐ S7: its own page, read on mount with one GET of /api/sim/day (the lines once a month), keyed on the month and the scenario",
    panelSrc.includes('<div className="max-w-7xl mx-auto p-6 pb-2" data-page="simulation" data-sim="1">') && !panelSrc.includes("<details className=\"dash-more\"")
    && panelSrc.includes("fetch(`${API}/sim/day?${simQS(month, sc, wantLines)}`)") && panelSrc.includes("}, [month, scKey, ready]);")   // NARROWED 9 Nov 2026: and once the busiest month is known
    && panelSrc.includes("const wantLines = !phone && !(store && store.month === month);") && (panelSrc.match(/fetch\(/g) || []).length === 2 && panelSrc.includes("fetch(`${API}/sim/busiest-month`)")   // NARROWED 9 Nov 2026: the busiest-month read first, then the one day read
    // NARROWED 17 Oct 2026: the block holds the big screen's SimWall too, with its own one read (the plain month, with the lines)
    && (simc.match(/fetch\(/g) || []).length === 3 /* NARROWED 9 Nov 2026: and the busiest-month read */ && fn("SimWall", "function CommitMap(").includes("fetch(`${API}/sim/day?month=${month}&legs=1`)"));
  ok("🔴 S7 (D86): nothing written, nothing kept, nothing in the address — no method, no storage, no history, no location in the block",
    !/method:|localStorage|sessionStorage|history\.|location\.|postJSON|navigator\.clipboard/.test(simc));
  ok("⭐ S7: the scenario reaches the server only as the query its parser reads (hours, check_in, bands, pour_*, legs=1)",
    ["`hours=${encodeURIComponent(\"all=\" + sc.all[0] + \"-\" + sc.all[1])}`", "`check_in=${encodeURIComponent(g + \"=\" + sc.check_in[g])}`",
     "`bands=${sc.bands ? \"on\" : \"off\"}`", "`pour_gate=${encodeURIComponent(p.gate)}`", "`pour_m3_per_load=${encodeURIComponent(p.mpl)}`", 'q.push("legs=1")'].every(t => simSrc.includes(t)));
  ok("🔴 S7: the browser works out no figure: the table and the cards print the server's fields; no capacity, share, wait or rounding of a day here",
    ["g.busiest", "g.pct", "g.capacity", "g.minutes_lost", "g.bottleneck_at", "g.most_waiting", "g.longest_wait", "g.late", "g.per_hour", "g.panel_per_day", "D.checks.table_equals_arrivals", "D.checks.largest_panel_difference"].every(f => simSrc.includes(f))
    // NARROWED 17 Oct 2026: "* 100" no longer matches "* 1000" (the big screen's hold in milliseconds); a percentage still does
    && !/60 \/ |\* 100(?!0)|\/ g\.check_in|open_minutes \//.test(simc)
    // the one ceil is the timeline's first hour tick (drawing)
    && (simc.match(/Math\.ceil/g) || []).length === 1 && simc.includes("for(let h = Math.ceil(s0 / 60); h <= Math.floor(s1 / 60); h++)"));
  ok("⭐ S7 (D85): the timeline's red mark is the server's bottleneck (the first wait longer than the check-in), said in words",
    simSrc.includes("{g.bottleneck_at != null") && simSrc.includes("`bottleneck from ${simHM(g.bottleneck_at)} · up to ${g.most_waiting} waiting`")
    // RE-PINNED 28 Oct 2026 (v2): a station row says "minutes a lorry", a gate row "check-in" (simTlRows)
    // RE-PINNED 29 Oct 2026 (the page, card 6): the note reads "none over 2 min" for a gate and a station alike (it read "the 2 min minutes a lorry")
    && simSrc.includes("`waits from ${simHM(g.queue_start)}, none over ${+g.limit} min`") && !simSrc.includes("min {g.word}")
    && simSrc.includes('word: "check-in"') && simSrc.includes('word: "minutes a lorry"'));
  ok("⭐ S7 (D81): lorries are dots (one circle layer, laden filled, empty hollow, mixers orange, waiting red); no icons",
    mapSrc.includes('m.addLayer({ id: "sim-lorries", type: "circle", source: "sim-lorries"')
    // NARROWED 2 Dec 2026 (L4 T40 finding 5): the one image allowed is the gate keep-out box, empty and never drawn
    // (ui_fix_sim_stock_faults.js pins it); no lorry is an icon
    && !/icon-image|loadImage|addImage/.test(mapSrc.split('m.addImage(SIM_GATE_BOX, { width: 16, height: 16, data: new Uint8Array(16 * 16 * 4) })').join("").split('"icon-image": SIM_GATE_BOX').join(""))
    // REVERSED 28 Nov 2026 (S3, Q10, Q14): the lorries carry the route blue from the route-line table (simulation_lorry), not
    // the stock #2563EB / #5B8FF0; a mixer keeps its orange
    && mapSrc.includes('"laden", dk ? LY.color_dark : LY.color, "pour", tok("--sim-mixer", "#E8590C")')
    && !mapSrc.includes("#2563EB") && !/--sim-lorry:#2563EB|--sim-lorry:#5B8FF0/.test(html)
    && html.includes(":root{--sim-lorry:var(--rl-simulation-map-simulation-lorry-color);") && html.includes('html[data-theme="dark"]{--sim-lorry:var(--rl-simulation-map-simulation-lorry-color-dark);')
    // RE-PINNED 30 Nov 2026 (S3 review): the mixer's two oranges, light and Dark, as before the move
    && /:root\{--sim-lorry:[^;]+;--sim-lorry-fill:[^;]+;--sim-mixer:#E8590C;\}/.test(html)
    && /html\[data-theme="dark"\]\{--sim-lorry:[^;]+;--sim-lorry-fill:[^;]+;--sim-mixer:#E8681E;\}/.test(html));
  ok("🔴 S7: its own Mapbox instance (CommitMap's pattern), never removed; the only .remove() is a waiting badge's marker; no new script",
    (mapSrc.match(/new window\.mapboxgl\.Map\(/g) || []).length === 1 && (mapSrc.match(/\.remove\(\)/g) || []).length === 1 && mapSrc.includes("try { x.m.remove(); } catch(e){}")
    // no new third-party script: the page loads the same six scripts it loaded on main ba295a4
    && !/<script|createElement\("script"\)/.test(simSrc) && (html.match(/<script[^>]*src=/g) || []).length === 6);
  ok("⭐ S7: the drawing reads the server's plan: each lorry along its own leg at the parts' speeds, waiting lorries 25 m apart in the gate's one lane",
    simSrc.includes("for(const p of parts){ if(el <= p[5]) return p[0] + (el - p[4]) * p[2]; }") && simSrc.includes("const SIM_QUEUE_M = 25;")
    && simSrc.includes("Object.keys(lanes).forEach(g => lanes[g].sort((x, y) => x.start - y.start));") && simSrc.includes("leg.len_m - Math.max(0, q) * SIM_QUEUE_M"));
  ok("⭐ S7 (D83): about 60 s a day at 1×, ½× to 4×, Play / Pause / Restart, a jump slider; the timeline click jumps too",
    simSrc.includes("const SIM_PLAY_SECONDS = 60;") && simSrc.includes('const SIM_SPEEDS = [["0.5", "½×"], ["1", "1×"], ["2", "2×"], ["4", "4×"]];')
    && simSrc.includes('playing ? "Pause" : (t >= s1 ? "Play again" : "Play")') && simSrc.includes(">Restart</button>")
    && simSrc.includes('aria-label="Jump to a time of day"') && simSrc.includes("onClick={click}"));
  // RE-PINNED 29 Oct 2026 (the page, cards 3 and 15): one tag + the i box instead of three chips; "Staff only." in the subtitle;
  // 29 Oct 2026 (task 3c): the holding area switch is LIVE (no "coming", no version code on screen)
  ok("⭐ S7: the words — staff only, a planning view (one tag + the i box), congestion not modelled in the i box; the holding area switch live; no hourly HERE switch (D92)",
    // NARROWED 3 Dec 2026 (L4 G8 card 62a): "Plan" over the title; "Staff only." leaves the subtitle (the "i" still says it)
    simSrc.includes('<PageHeader title="Simulation" kicker="Plan" subtitle="An average working day, lorry by lorry, at every gate and on site."') && simSrc.includes('{!phone && <span className="sim-tag" data-sim-tag="1">Planning view · not a record</span>}<InfoTip id="dash.sim" />')   /* NARROWED 3 Dec 2026 (L4 G8 card 62b): on a phone the caveat is said once, at the foot */   /* NARROWED 1 Dec 2026 (L4 T33, G5 card 33d): caption words joined by a dot */
    && !panelSrc.includes("sim-chip") && /"dash\.sim": \{[^\n]*Staff only\. Nothing is saved\./.test(src) && /"dash\.sim": \{[\s\S]{0,1400}Congestion on the public road is not modelled/.test(src)
    && simSrc.includes('<span>Holding area: lorries wait off the highway</span>') && !simSrc.includes('className="sim-tag">coming')
    && !/\(V1\)|\bV1\b/.test(simc) && !/\bHERE\b/.test(simc) && !/hour of day|hourly drive/i.test(simc));
  ok("🔴 S7: no banned word and no word-rule word on screen; lorries never trucks; teams through teamText; the tenant's distance unit and speed",
    // GeoJSON's own key (geometry) and Mapbox's token setting are code, not words on a screen
    !/\b(bake[ds]?|cached|geometry|server|endpoint|token|real-time|live tracking|telematics|optimi[sz]\w*|predict\w*|trucks?|secure|booking)\b/i.test(simc.replace(/accessToken|mapbox_token|geometry: \{|\.geometry\b/g, ""))
    && simSrc.includes("teamText(x)") && simSrc.includes("${Math.round(speed(h.speed_kph))} ${SPD()}") && simSrc.includes("${fmtDist(h.length_km, 1)} ${DU()}")
    && simSrc.includes("D.mixer.vehicle_label") && !/IPT ?[1-6]/.test(simSrc));
  // RE-PINNED 29 Oct 2026 (the page, card 12): one card a site with its stations nested, one short line; the scenario controls are not there
  // NARROWED 3 Dec 2026 (L4 G8 card 62b): the caveat once, at the FOOT ("A planning view, not a record."); a team reads whose lorries
  ok("S7: below 768 px one card a gate, read-only, and the one-line note; the scenario controls are not there",
    panelSrc.includes('<SimPhoneList D={D} /><div className="ct-note" data-sim-phone="1">A planning view, not a record.</div></>')
    && !panelSrc.includes("The plan's day, read-only here.") && panelSrc.includes("{`Every ${TEAM().toLowerCase()}'s lorries at each gate.`}")
    && !fn("SimPhoneList", "// ---- 29 Oct 2026: the Simulation's own PAGE").includes("<input") && fn("SimPhoneList", "// ---- 29 Oct 2026: the Simulation's own PAGE").includes('<ul className="sim-pstations"'));
  // 17 Oct 2026 (found on live): the pour's gates and default are the server's (working sites only); the gate access roads
  // are not listed with the haul roads, and the screen says so in one line
  const scnSrc = fn("SimScenario", "const gateBandWords");
  ok("⭐ S7 fix: the pour's gate list and default are the server's (D.pour_gates, D.pour_default); no site to pour at says so; no list worked out here",
    scnSrc.includes("const sites = D.pour_gates || [];") && scnSrc.includes("gate: p.gate || D.pour_default || \"\"")
    && !scnSrc.includes("origin_share_note") && !scnSrc.includes("(sites[0] || {}).gate_id")
    && scnSrc.includes('data-sim-no-pour-site="1">No site to pour at: a pour goes to a location of type Compound or Site (Data → Locations).<'));
  ok("S7 fix: one quiet line under the haul roads when gate access roads were left out (the server's count)",
    panelSrc.includes('{D.access_roads_hidden > 0 && <p className="ct-note" data-sim-access-hidden="1">Gate access roads are not listed ({D.access_roads_hidden}): lorries still cross them at their typed speed.</p>}'));
  // 17 Oct 2026: the big screen's sixth section (SimWall) and the one-screen layout of this section
  const wallSrc = fn("SimWall", "function CommitMap(");
  const wallTop = simSrc.slice(simSrc.indexOf("// ---- 17 Oct 2026: the Simulation on the BIG SCREEN"), simSrc.indexOf("function SimWall("));
  ok("⭐ SIM BIG SCREEN: the sixth section is last (key sim), wrapped like the others, and plays SimWall with this display's month, the pass, the loop and the refresh",
    _dbS.includes('<WallSection show={sectionShown(5)} divider={wall && wallLayout === "all"} title={DASH_SECTIONS[5].title}>')
    && _dbS.includes('<SimWall meta={meta} month={simMonth} show={wall && sectionShown(5)} pass={simPass} loop={wallLayout !== "rotate"} fill={fill} tick={tick} />')
    && _dbSWl.indexOf("<SimWall ") > _dbSWl.indexOf("<ChartCanvas config={splitCfg} />") && !_dbSW.includes("<SimWall "));
  ok("⭐ SIM BIG SCREEN: in Rotate the Simulation stays its whole day (a day at 1× + a 5 s hold), whatever the rotate setting; the others keep theirs",
    wallTop.includes("const SIM_WALL_HOLD_S = 5;") && wallTop.includes("const SIM_WALL_SECONDS = SIM_PLAY_SECONDS + SIM_WALL_HOLD_S;")
    && _dbS.includes('const dwellNow = (DASH_SECTIONS[wallSection] || {}).key === "sim" ? SIM_WALL_SECONDS : rotateSecs;'));
  ok("⭐ SIM BIG SCREEN: each pass starts the day again (simPass counts the section coming round); the play loop restarts on it",
    _dbS.includes("useEffect(() => { if(wall && sectionShown(simIdx)) setSimPass(p => p + 1); }, [wall, wallLayout, wallSection]);")
    && wallSrc.includes("useEffect(() => { if(dRef.current){ tRef.current = dRef.current.window.start; setT(dRef.current.window.start); } }, [pass]);")
    && wallSrc.includes("}, [show, D, loop, pass]);") && wallSrc.includes("if(!loop){ tRef.current = n; setT(n); raf = null; return; }"));
  ok("🔴 SIM BIG SCREEN (D86): the month is a per-display setting in localStorage, said in a comment to be NOT a saved or shared scenario; nothing goes in the address",
    wallTop.includes('const SIM_WALL_MONTH_KEY = "modus_dash_sim_month";') && /NOT a saved or shared scenario: D86 stands/.test(wallTop)
    && _dbS.includes("localStorage.setItem(SIM_WALL_MONTH_KEY, v)")
    && /A display setting in this browser's localStorage, like the rotate time — NOT a saved or shared\n\s*\/\/ scenario \(D86 stands/.test(src)
    && _dbS.includes('aria-label="Simulation month on this display"') && _dbS.includes('<option value="">this month</option>')
    && !/localStorage|sessionStorage|history\.|location\./.test(wallSrc));
  ok("SIM BIG SCREEN: the bar keeps one line — the month choice only while the Simulation is on screen (or in All sections), and no costing range beside it",
    (_dbS.match(/\(wallLayout === "all" \|\| wallSection === simIdx\) && </g) || []).length === 2
    && _dbS.includes("{fill && wallSection !== simIdx && <span className=\"dash-wallbar-note\" title="));
  // 17 Oct 2026 (the user: "entry gate and empty lorry icons look too similar")
  ok("⭐ SIM: an entry gate never reads as a lorry — a bullseye (radius 7, thick ink rim, ink centre) against the empty lorry's small blue ring (radius 4); the key draws the same",
    // NARROWED 23 Nov 2026 (own look, stage 2): the rim and centre are the ink #1F2024 (was slate-800), map and key alike
    mapSrc.includes('m.addLayer({ id: "sim-gates", type: "circle", source: "sim-gates", paint: { "circle-radius": 7, "circle-color": "#FFFFFF", "circle-stroke-color": "#1F2024", "circle-stroke-width": 2.5 } });')
    && mapSrc.includes('m.addLayer({ id: "sim-gates-dot", type: "circle", source: "sim-gates", paint: { "circle-radius": 2.5, "circle-color": "#1F2024" } });')
    && mapSrc.includes('"circle-radius": ["match", ["get", "k"], "wait", 4.5, 4]') && mapSrc.includes('"circle-stroke-color": ["match", ["get", "k"], "wait", tok("--red", "#DC2626"), "pour", "#FFFFFF"')   // NARROWED 29 Oct 2026 (task 3c)
    && /\.sim-dot-gate\{background:radial-gradient\(circle,#1F2024 0 2\.5px,#FFFFFF 3px\);border:2\.5px solid #1F2024;width:15px;height:15px;\}/.test(html)
    // NARROWED 28 Nov 2026 (S3): the empty lorry's inside is the ground's colour (white on Light, the dark ground on Dark)
    && html.includes(".sim-dot-empty{background:var(--sim-lorry-fill);border:2px solid var(--sim-lorry);}"));
  // RE-PINNED 29 Oct 2026 (the page, card 5): the key is a row UNDER the map (a named list) on the page; the box over the map stays on the big screen only
  ok("SIM: the map's key is a named group on the big screen, a named list under the map on the page (an aria-label on a plain div is not allowed: the UI audit's aria-prohibited-attr)",
    mapSrc.includes('? <div className="sim-legend" role="group" aria-label="Map key">') && mapSrc.includes(': <ul className="sim-key" aria-label="Key" data-sim-key="1">')
    && mapSrc.includes("{wall\n") && !mapSrc.includes('<div className="sim-legend" aria-label='));
  // NARROWED 29 Oct 2026 (task 3a PR C): a planned pour on the Day puts the mixer in the key too
  ok("SIM: the map's key names the concrete mixer only on a day with a pour (the what-if or a planned pour)",
    mapSrc.includes('(D.pour || (D.planned_pours || []).length > 0) && ["sim-dot sim-dot-pour", `${(D.mixer && D.mixer.vehicle_label) || "Concrete mixer"} (pour)`],')
    && !mapSrc.includes('    D.pour && ["sim-dot sim-dot-pour"'));
  ok("🔴 SIM BIG SCREEN: no scenario controls and no table on the TV; it reads the plain month (no pour) only while shown",
    !/<input|<select|<button|SimScenario|SimTable|pour_gate|onHours|onCheckIn/.test(wallSrc)
    && wallSrc.includes("if(!show) return;") && wallSrc.includes("fetch(`${API}/sim/day?month=${month}&legs=1`)") && wallSrc.includes("no pour"));
  ok("SIM BIG SCREEN: it fills the TV in Rotate / One section (.dash-fill) with the map large, the clock and Gates now beside it, the timeline under the map",
    /\.sim-wall\{display:grid;[^}]*grid-template-areas:"map side" "tl side";\}/.test(html) && /\.dash-wall\.dash-fill \.sim-wall-fill\{height:100%;grid-template-rows:minmax\(0,1fr\) auto;\}/.test(html)
    && /\.sim-wall-fill \.sim-map\{height:100%;\}/.test(html) && /\.sim-wall-clock\{font-size:clamp\(/.test(html)
    && wallSrc.includes('<div className={"sim-wall" + (fill ? " sim-wall-fill" : "")} data-sim-wall="1">'));
  ok("⭐ SIM ONE SCREEN: from 1024 px the map and its timeline sit left, the clock / Gates now / scenario beside them; the table and the haul roads fold away (closed)",
    // RE-PINNED 28 Oct 2026 (v2): the site select sits above the map; the map and the timeline take the chosen site
    // RE-PINNED 29 Oct 2026 (the page, card 2): the timeline is FULL WIDTH under the grid, the scenario a band under it; the map the app's height
    // RE-PINNED 24 Nov 2026 (full screen): the one map takes `full`
    fn("SimPlayer", "const SimScenario").includes('<SimMap meta={meta} D={D} store={store} frame={f} site={site} full={!!full} />')
    && /<div className="sim-main">\s*<SimMap [^\n]*\n\s*<\/div>\s*<div className="sim-side kb-scroll" tabIndex=\{0\}/.test(fn("SimPlayer", "const SimScenario"))
    && /<\/div>\s*<\/div>\s*<div className="sim-tl-top">\s*<div className="sim-tl-head"[^\n]*\n\s*<ChartTools [\s\S]*?<\/div>\s*<div data-sim-tl-wrap="1"><SimTimeline D=\{D\} t=\{t\}[^\n]*<\/div>\s*\{scenario && <div className="sim-band">\{scenario\}<\/div>\}/.test(fn("SimPlayer", "const SimScenario"))
    && /@media \(min-width:1024px\)\{\.sim-grid\{grid-template-columns:minmax\(0,1fr\) 300px;align-items:start;\}\n\s*\.sim-main \.sim-map\{height:62vh;min-height:360px;max-height:720px;\}\}/.test(html)
    && /\n  \.sim-map\{height:62vh;min-height:360px;max-height:720px;/.test(html)
    // found in Chrome: in the flex column the map's box shrank to nothing (align-self:start); it stretches across its column
    && /\.sim-main>\.sim-map-wrap\{align-self:stretch;\}/.test(html)
    && panelSrc.includes('<details className="sim-fold" data-sim-fold="table"><summary>Busiest hour at each gate</summary>')
    && panelSrc.includes('<details className="sim-fold" data-sim-fold="haul"><summary>Haul roads</summary>') && !/data-sim-fold="[a-z]+" open/.test(panelSrc));
  ok("S7: the info box entry (≤ 40 words) and the controls are named for a screen reader",
    /"dash\.sim": \{ title: "Simulation", text: "[^"]+", *\n? *how: "[^"]+", tech: "t1-gates" \}/.test(src)
    // RE-PINNED 29 Oct 2026 (card 9): the hours and check-in are typed on one card with a gate drop-down (Every gate, then each gate)
    && ["Simulation month", "Playback speed", "Gate to change", "Opens at", "Closes at", "Check-in minutes a lorry", "Pour gate", "Pour starts at", "Busiest hour at each gate"].every(a => simSrc.includes(`aria-label="${a}"`)));
}


// ---- 28 Oct 2026 (simulation v2, task 0e): the scales, the site view, the stations, the sites' what-ifs; the forms ----
// Source-level. What they prove: the scale and the sites' what-ifs reach the server only as the query sim.scenario_from_query
// reads; the browser draws the server's chain on site and works out no figure; the forms carry the new fields. Not covered:
// how a site looks on the map (the Chrome check on a local copy, notes/session-1028-sim-v2.md).
{
  const s0 = src.indexOf("// ---- 16 Oct 2026 (S7): the Simulation on the staff Dashboard"), s1 = src.indexOf("function CommitMap(");
  const simSrc = src.slice(s0, s1);
  const fn = (name, next) => simSrc.slice(simSrc.indexOf(`function ${name}(`), next ? simSrc.indexOf(next) : undefined);
  // RE-PINNED 29 Oct 2026 (the Simulation's own page): SimulationPage; the phone list ends where the page begins
  const panelSrc = fn("SimulationPage", "// the phone's Simulation: the same page"), playerSrc = fn("SimPlayer", "const SimScenario");
  const scnSrc = fn("SimScenario", "const gateBandWords"), phoneSrc = fn("SimPhoneList", "// ---- 29 Oct 2026: the Simulation's own PAGE");
  ok("⭐ SIM V2: the scale is part of the scenario (month · week · day) and reaches the server as scale= / week= / date=; the sites' what-ifs as site_speed / service / bays / wash",
    simSrc.includes('scale: "month", bucket: "commit", date: "", site_speed: {}, service: {}, bays: {}, wash: null,')   // NARROWED 29 Oct 2026 (task 3c): + the holding areas
    && simSrc.includes('if(sc.scale === "week") q.push("scale=week", `week=${sc.bucket === "next" ? "next" : "commit"}`);')
    && simSrc.includes('else if(sc.scale === "day" && sc.date) q.push("scale=day", `date=${encodeURIComponent(sc.date)}`);')
    && ["`site_speed=${encodeURIComponent(l + \"=\" + sc.site_speed[l])}`", "`service=${encodeURIComponent(a + \"=\" + sc.service[a])}`",
        "`bays=${encodeURIComponent(a + \"=\" + sc.bays[a])}`", '`wash=${sc.wash ? "on" : "off"}`'].every(t => simSrc.includes(t)));
  ok("⭐ SIM V2: the scale switch is a named group of three pressed buttons; the Month select shows for the month, a Week select (this / next) for the week, a Day select of the server's day choices for the day",
    panelSrc.includes('<div className="sim-seg" role="group" aria-label="Simulation scale" data-sim-scale={sc.scale}>')
    && panelSrc.includes('aria-pressed={sc.scale === v}') && panelSrc.includes('{sc.scale === "month" && <label className="ct-line">Which month <select className="ga-sel" value={month}')
    && panelSrc.includes('aria-label="Simulation week">') && panelSrc.includes('<option value="commit">This week</option><option value="next">Next week</option>')
    && panelSrc.includes('aria-label="Simulation day">') && panelSrc.includes('{((D && D.day_choices) || []).map(c => <option key={c.date} value={c.date}>{c.words}'));
  ok("🔴 SIM V2: a week or a day is the server's month — the panel takes j.month and reads the lines once for it; still ONE fetch call",
    panelSrc.includes('if(sc.scale !== "month" && j.month !== month){ shown.current = (store && store.month === j.month) ? `${j.month}|${scKey}` : null; setMonth(j.month); }')
    && (panelSrc.match(/fetch\(/g) || []).length === 2);   // NARROWED 9 Nov 2026: the busiest-month read, then the day: still ONE day read
  ok("⭐ SIM V2: the site view — a named Site select (Whole scheme first), the map and the timeline take the site, Stations now replaces Gates now for it, 'on site' in the now line",
    // RE-PINNED 29 Oct 2026 (the page, card 4): the Site select is in the page's controls row (scale → period → site), the player takes the site
    panelSrc.includes('aria-label="Simulation site" data-sim-site="1">') && panelSrc.includes('<option value="">Whole scheme</option>') && panelSrc.includes("site={site} controls={controls}")
    && playerSrc.includes('<SimMap meta={meta} D={D} store={store} frame={f} site={site} full={!!full} />') && playerSrc.includes('<SimTimeline D={D} t={t} onSeek={(m) => { setPlaying(false); seek(m); }} site={site} />')
    && playerSrc.includes('data-sim-stations-now="1"') && playerSrc.includes('<div className="sim-card-h">Stations now · {site.d.name}</div>')
    && playerSrc.includes('` · ${f.onSite} on site`'));
  ok("🔴 SIM V2: the browser draws the server's chain on site and works out no figure: hops along the server's paths at the parts' speeds, waiting lorries back along the path 25 m apart, a served lorry at its station; the stations' figures are printed, never computed",
    simSrc.includes("function simSites(D){") && simSrc.includes('pos = simPointAt(path, simDistAt(path.parts, t - h.t0));')
    && simSrc.includes('pos = path ? simPointAt(path, path.len_m - Math.max(0, q) * SIM_QUEUE_M) : site.points[sp.st]; k = "wait"; waiting++;')
    && simSrc.includes('else if(sp.start <= t && t < sp.done){ pos = site.points[sp.st]; k = "serve"; }')
    && ["st.bottleneck_at", "st.most_waiting", "st.minutes_lost", "st.longest_wait", "st.status_word", "x.avg_on_site", "x.lorries_out"].every(t => panelSrc.includes(t)));
  ok("⭐ SIM V2: the On site fold (closed), one table a site, a fourth check only when a site exists; the key names the served lorry, the area and the wash only with a site",
    panelSrc.includes('<details className="sim-fold" data-sim-fold="site"><summary>On site</summary>') && !/data-sim-fold="site" open/.test(panelSrc)
    // RE-PINNED 29 Oct 2026 (the page, card 10): the checks are one line with the details folded; the fourth only with a site
    && panelSrc.includes('(D.sites || []).length > 0 && [D.checks.sites_add_up, "On site, every lorry checked in left by a gate or is named as having no area."]].filter(Boolean) : [];')
    && panelSrc.includes('<div className="sim-checks-line" data-sim-checks="1" data-sim-checks-ok={`${nOk}/${checks.length}`}>')
    // RE-PINNED 29 Oct 2026 (card 5): the key's rows are one list, drawn as a row on the page and a box on the big screen
    && simSrc.includes('(D.sites || []).length > 0 && ["sim-dot sim-dot-serve", "Being unloaded, loaded or washed"],')
    && simSrc.includes('(D.sites || []).some(x => x.wash) && ["sim-dot sim-dot-wash", "Wheel wash"],'));
  ok("⭐ SIM V2: the scenario card offers each site's speed (in the tenant's unit, sent in km/h), each area's minutes and bays, the wash switch; the pour's gate list is still the server's",
    scnSrc.includes('data-sim-onsite={onsite.location_id}') && scnSrc.includes('const kphIn = (v) => DU() === "mi" ? +v * KM_PER_MI : +v;')
    && scnSrc.includes('aria-label={`${onsite.name}: site speed`}') && scnSrc.includes('aria-label={`${a.name}: minutes a lorry`}') && scnSrc.includes('aria-label={`${a.name}: bays`}')
    && scnSrc.includes('<span>Wheel wash on the way out</span>') && scnSrc.includes("const sites = D.pour_gates || [];"));
  ok("SIM V2: on the phone a card a station, read-only", phoneSrc.includes('data-sim-station={st.key}') && !phoneSrc.includes("<input"));
  ok("⭐ SIM V2 FORMS: the Locations form has Site speed (the tenant's unit, stored km/h), Site areas (name, activity, the materials it takes, minutes, bays, level, a point placed on the map) and the gate's Closed for a period; the zone form Inside a site",
    code.includes('data-site-speed-field="1"') && code.includes('site_speed_kph: (f.site_speed === "" || f.site_speed == null) ? null : (DU() === "mi" ? +f.site_speed * KM_PER_MI : +f.site_speed),')
    && code.includes('data-site-areas="1"') && code.includes('data-site-area-form="1"') && code.includes('<option value="unload">Unloading</option><option value="load">Loading</option><option value="wash">Wheel wash (on the way out)</option>')
    && code.includes('cbRef.current.placeAreaAt = (lng, lat) => {') && code.includes('data-gate-closed-form="1"') && code.includes('aria-label="Closed from"') && code.includes('aria-label="Closed to"')
    && code.includes('closed_from: gateForm.closed_from || "", closed_to: gateForm.closed_to || "",') && code.includes('data-zone-inside-site="1"') && code.includes('<option value="">No: a public haul road</option>')
    && code.includes('location_id: (haulNow && zoneForm.location_id) ? zoneForm.location_id : null,'));
  ok("SIM V2 FORMS: the gates list prints the closed words; Gate arrivals prints a closed gate's own line only when no note names it; Gates this week says it on the gate",
    code.includes('{g.closed_words ? <span style={{ color: "var(--red)" }} data-gate-closed={g.id}>{g.closed_words}</span> : null}')
    && code.includes('(ga.closed_gates || []).filter(c => !(ga.notes || []).some(n => n.includes(c.gate_name)))') && code.includes('data-gw-closed={g.gate_id}'));
  ok("🔴 SIM V2: no back-end word in the new screen text (the scenario card, the phone cards, the areas form)",
    !/\b(endpoint|JSON|predict\w*|real-time|trucks?)\b/i.test([scnSrc, phoneSrc, code.slice(code.indexOf('data-site-areas="1"'), code.indexOf('data-site-areas="1"') + 9000)]
      .join("\n").split("\n").map(l => l.replace(/^\s*\/\/.*$/, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "")).join("\n")));
  // ---- 29 Oct 2026 (the user: a scenario where lorries bottleneck AT THE GATE): the arrival pattern on the scenario card
  ok("⭐ SIM RUSH: the arrival pattern is part of the scenario (even by default, 30 % / 30 min the card's numbers) and reaches the server only as arrivals=rush&rush_share=&rush_minutes=",
    simSrc.includes('arrivals: "even", rush_share: 30, rush_minutes: 30,')
    && simSrc.includes('if(sc.arrivals === "rush") q.push("arrivals=rush", `rush_share=${encodeURIComponent(sc.rush_share)}`, `rush_minutes=${encodeURIComponent(sc.rush_minutes)}`);')
    && !/arrivals=even/.test(simSrc));
  ok("⭐ SIM RUSH: the card's Arrivals block is a named radio group (Spread evenly / Morning rush, a what-if) with two named numbers that are off until the rush is picked, and the plan's first-trip note is the server's figure at the busiest gate that has one",
    scnSrc.includes('<div className="sim-arrivals" role="radiogroup" aria-label="Arrivals" data-sim-arrivals={sc.arrivals}>')
    && scnSrc.includes('<span>Spread evenly through the day</span>') && scnSrc.includes('<span>Morning rush</span>') && !scnSrc.includes("a what-if")   /* NARROWED 1 Dec 2026 (L4 T33, G5 card 33d): the tag "a what-if" went; the page's own tag says it once */
    && scnSrc.includes('aria-label="Share of each gate\'s lorries in the morning rush, per cent"') && scnSrc.includes('aria-label="Minutes the morning rush lasts"')
    && (scnSrc.match(/disabled=\{sc\.arrivals !== "rush"\}/g) || []).length === 2
    && scnSrc.includes("x.first_trip_pct != null && x.arrivals > 0).sort((a, b) => b.arrivals - a.arrivals)[0]")
    && scnSrc.includes("The plan's first trips: about {g.first_trip_pct} % at {simGateName(g)}, {g.gate_name}."));
  // RE-PINNED 29 Oct 2026 (the page, card 3): the lead is a short figures line; "spread evenly" for the even day, the server's words under a rush
  ok("SIM RUSH: the day's figures line prints the server's pattern words under a rush and 'spread evenly' otherwise; no 'predict' word",
    // NARROWED 3 Dec 2026 (L4 G8 card 62a): the pattern's words only under a rush; "spread evenly" (and the arrivals count) went to the "i"
    panelSrc.includes('${(D.arrival_pattern && D.arrival_pattern.kind === "rush") ? ` · ${D.arrival_pattern.words}` : ""}')
    && !panelSrc.includes(': "spread evenly"}') && /"sim\.day": \{[^\n]*spread evenly over its open hours/.test(src)
    && !/\b(predict\w*|expected|likely)\b/i.test(scnSrc.slice(scnSrc.indexOf('className="sim-arrivals"'), scnSrc.indexOf('className="sim-arrivals"') + 2500)));
}

// ---- 11 Oct 2026 — the guide update: the tour text that was wrong or stale ------------------------
// Source-level. What they prove: the dashboard, look-ahead, data and forecast steps say what the pages show
// today, on the same anchors; the old promises are gone. Not covered: how a card reads on screen (dom_frontend.js
// walks the welcome and the dashboard tour in a DOM).
{
  const gsU = (src.match(/const GUIDE_STEPS = \{([\s\S]*?)\n\};/) || ["", ""])[1];
  const gfU = (src.match(/const GUIDE_FORECAST_STEPS = \[[\s\S]*?\];/) || [""])[0];
  const stepsOf = (k) => (gsU.match(new RegExp(`\\n  ${k}: \\[([\\s\\S]*?)\\n  \\],`)) || ["", ""])[1];
  const dashU = stepsOf("dashboard"), laU = stepsOf("lookahead"), dataU = stepsOf("data");
  // NARROWED 11 Oct 2026 (guide v2.1 review): "everything below follows" was not true (this week's plan and the
  // carbon target read their own, unfiltered data), so step 1 now names the two exceptions
  ok("guide update: the dashboard tour starts on the filters and points to today's folded section, on the same anchors plus the gate step",
     dashU.includes('{ anchor: "page-header", title: "The plan at a glance.", body: "Pick the months, team and status here; the cards and charts follow, except this week\'s plan and the carbon target. Today\'s figures are under This week and today, further down." }')
     // NARROWED 11 Oct 2026 (gate arrivals): a fifth step, anchor dash-gates, sits before Big screen
     && (dashU.match(/anchor: "/g) || []).length === 5 && dashU.includes('anchor: "dash-gates"') && dashU.includes('anchor: "dash-wall"'));
  // NARROWED 11 Oct 2026 (guide v2.1 review): the step titled "Six cards." named five; it names all six now, and says
  // which one is the Look-ahead's rather than "for the lines in view"
  ok("...the cards step names the six cards; the carbon step says transport only and points to the target strip; cost is in its chart",
     dashU.includes('title: "Six cards."') && dashU.includes("For the lines in view. Press a card's i to see how it is worked out.")   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): shorter
     && dashU.includes('title: "Carbon."') && dashU.includes("Transport carbon counts transport only.") && dashU.includes("Cost is in the Cost over time chart."));
  ok("🔴 ...and the old dashboard promises are gone (today in the header, the seven-day number, cost on the cards)",
     !/title: "Today\."|seven-day|Cost and carbon\.|Planned cost, the modelled fair price/.test(dashU));
  // NARROWED 30 Nov 2026 (the L4 critique, G1 card A20): the tour names today's tabs ("This week shows…", "Next week is the
  // tab beside it", "On Last week, type…"); was "Commit shows…", "the next week switch", "On Account"
  ok("the look-ahead tour: this week by day with the next week tab; flags without seasonal windows; actuals on Last week",
     laU.includes('title: "This week, by day."') && laU.includes("This week shows the week's plan by site and by day. Next week is the tab beside it")
     && laU.includes("Flags never block anything.") && laU.includes("On Last week, type what really moved.")
     && (laU.match(/anchor: "lookahead-(tabs|flags)"/g) || []).length === 3);
  ok("🔴 (A20) ...and the tour names no retired tab (Commit, Account, Horizon, the next week switch)",
     !/Commit shows|On Account|next week switch|Horizon/.test(laU));
  ok("🔴 ...and the old look-ahead claims are gone (next week by default, seasonal windows and mass limits as flags, the seven-day accuracy)",
     !/Next week, by day|seasonal windows|mass limits|seven-day/.test(laU));
  ok("the data tour: routes are routed for the lorry, not 'HGV-legal'; zones are areas, caps and windows live elsewhere",
     dataU.includes('title: "Routes", body: "are routed for a lorry of the vehicle\'s weight and size, out laden and back empty, and drawn on the map."')
     && dataU.includes("Lorry caps are set on each route, seasonal windows in Config.") && !/HGV-legal|carry the rules/.test(dataU));
  ok("the forecast steps: a quantity in m³, tonnes or vehicles; Pending until approved; the public map",
     gfU.includes("with a quantity for each month in m³, tonnes or vehicles.") && gfU.includes("A new line is Pending until a planner approves it.")
     && gfU.includes("the Look-ahead and the public map.") && !/the tonnes by month|from submitted to approved/.test(gfU));
  ok("🔴 the changed tour copy keeps the house words: lorry, never truck; no team id",
     !/\btrucks?\b/i.test(gsU + gfU) && !/IPT/.test(gsU + gfU));
  // 11 Oct 2026 (late, guide v2.1 review) — the corrected statements
  ok("🔴 guide v2.1 review: the dashboard tour no longer says everything follows the filters",
     !/everything below follows/.test(dashU) && /except this week's plan and the carbon target/.test(dashU));
  ok("🔴 ...the actuals step says a line that REACHES 98% of its plan is delivered (clashes.HOLD_BAND: actual >= 0.98 x plan), not 'within'",
     laU.includes("A line that reaches 98% of its plan counts as delivered.") && !/within 98%/.test(laU));
}

// ---- 11 Oct 2026 (late) — guide v2.1 review: the on-screen text that contradicted the guide -------------
{
  ok("🔴 the Locations subtitle is one line; the deletion warning is the confirm's and the user guide §9's (NARROWED 27 Oct 2026, the final UI pass)",
     !src.includes("drag a marker to move it; deleting a site also deletes every route that uses it.") && src.includes('? "Every site the network hauls from and to."')
     && _ug27.includes("deleting a site deletes every route that uses it")
     && !src.includes("a site that a route uses cannot be deleted")
     && src.includes("This also removes any routes that use it."));
  ok("🔴 ...the planner's Forecasts subtitle and the Data legend call the map the public map, and the Dashboard by its name",
     src.includes("approved lines feed the public map, the Look-ahead and the Dashboard.")
     // NARROWED 22 Oct 2026 (UI fix 7, fewer words): the Data legend names no map now
     && !src.includes("One colour here: this page shows the network's shape.") && !src.includes("Material colouring lives on")   // NARROWED 27 Oct 2026: the legend's sentence is gone
     && !/approved lines feed the route map|the KPI cards\."|forecasting dashboard and the public route map/.test(src));
}

// ---- 12 Oct 2026 (C4, map review §2.6, mockup 9) — the Monthly bulletin on the Dashboard -----------------
// Source-level. What it proves: the menu sits on the Dashboard's working view (not the big screen), the PDF is
// fetched from /api/bulletin/month.pdf with the month (the access code rides on the wrapped fetch), the page
// link is /bulletin/?month=N in a new tab, the default month is the calendar month inside the programme, the
// words meet the 14 px floor, and nothing is computed in the browser. Not covered here: the click and the
// error line (dom_frontend.js), the server (test_bulletin.py, http_smoke.py), a real browser download.
{
  const bm = code.slice(code.indexOf("function BulletinMenu({ months })"), code.indexOf("function BulletinMenu({ months })") + 3200);
  const bmc = bm.slice(0, bm.indexOf("\n}\n") + 3);
  ok("⭐ BULLETIN: one BulletinMenu component, outside the Dashboard's own body (the carbon-target pins slice it), used ONCE, in the working view's actions",
    bmc.length > 500 && (code.match(/<BulletinMenu months=\{months\} \/>/g) || []).length === 1
    // NARROWED 14 Oct 2026 (D9): the big-screen button after it is not drawn on a phone
    && _dbBody.includes("            <BulletinMenu months={months} />\n          </>}\n          {/* 14 Oct 2026 (D9): no big screen from a phone (a site-office TV is not a phone) */}\n          {!phone && <button type=\"button\" data-guide=\"dash-wall\"")
    && !_dbBody.includes("function BulletinMenu(") && code.indexOf("function BulletinMenu(") > code.indexOf("function DashboardStockChart("));
  ok("⭐ BULLETIN: the PDF is fetched from /api/bulletin/month.pdf for the chosen month and saved as bulletin-YYYY-MM.pdf",
    bmc.includes("const r = await fetch(`${API}/bulletin/month.pdf?month=${m}`);") && bmc.includes("const blob = await r.blob();")
    && bmc.includes('a.download = `bulletin-${months.start_year + Math.floor((m - 1) / 12)}-${String((m - 1) % 12 + 1).padStart(2, "0")}.pdf`;')
    && bmc.includes("URL.revokeObjectURL(a.href)"));
  ok("⭐ BULLETIN: the HTML page opens in a new tab at /bulletin/?month=N (the staff cookie opens it; no code in the address)",
    bmc.includes('<a href={`/bulletin/?month=${m}`} target="_blank" rel="noopener">Open the page</a>') && !/access_code|X-Access-Code|code=/.test(bmc));
  ok("BULLETIN: the month defaults to this calendar month, clamped to the programme; every month is offered by its label",
    bmc.includes("const cur = Math.min(months.count, Math.max(1, (now.getFullYear() - months.start_year) * 12 + now.getMonth() + 1));")
    && bmc.includes("const [m, setM] = useState(cur);") && bmc.includes("monthLabelAbs(i, months.start_year)"));
  // NARROWED 22 Oct 2026 (claude/error-words): the prefix ends in a full stop and the why is errSay's sentence
  ok("BULLETIN: a failed PDF says so under the button in the server's words, never silently",
    bmc.includes('setErr(errSay("The bulletin could not be made.", e));') && bmc.includes('<div className="bm-err" role="alert">{err}</div>')
    && bmc.includes('{busy ? "Making the bulletin…" : "Download the PDF"}'));
  ok("🔴 BULLETIN: nothing is computed in the browser — no working-day divisor, no movements arithmetic, no team id",
    !/working_days|\/ 22|vehicle_loads|two_way|IPT/.test(bmc));
  ok("🔴 BULLETIN: the 14 px floor for the menu's words (its label, its link, its error line)",
    /\.bulletin-menu label span\{font-size:14px;\}/.test(html) && /\.bulletin-menu \.row-menu-list a\{[^}]*font-size:14px;/.test(html)
    && /\.bulletin-menu \.bm-err\{[^}]*font-size:14px;/.test(html));
  ok("BULLETIN: the house words — lorry movements, never truck; none of the banned words in the menu",
    // NARROWED 12 Oct 2026 (browser check): the demo's October bulletin is THREE pages (19 routes), so the menu no
    // longer promises two; the PDF is two pages or more (test_bulletin: "at least two A4 pages")
    bmc.includes("The month's lorry movements as a PDF and a web page, from the approved plan") && !bmc.includes("two-page PDF")
    && !/\btrucks?\b|real-time|live tracking|telematics|optimi[sz]e|predict|\bsecure\b/i.test(bmc) && !/\bAI\b/.test(bmc));
}

// ---- 13 Oct 2026: D45 — the demo bar, Option A (the user's pick from the dev brief) and W1, no map over Estonia ----
{

  const _lum = (hex) => { const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const _cr = (a, b) => { const x = _lum(a), y = _lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const root = (html.match(/:root\{([\s\S]*?)\n  \}/) || ["", ""])[1];
  const tok = (n) => ((root.match(new RegExp("--" + n + ":(#[0-9A-Fa-f]{6})")) || [])[1] || "");
  const darkBlock = (html.match(/html\[data-theme="dark"\]\{([\s\S]*?)\n  \}/) || ["", ""])[1];
  ok("⭐ D45: the demo bar's tokens are Option A — light grey #F1F5F9, red #B91C1C text, a #DC2626 rule, a red tag with white text",
     tok("demo-bg") === "#F1F5F9" && tok("demo-fg") === "#B91C1C" && tok("demo-rule") === "#DC2626"
     && tok("demo-tag-bg") === "#B91C1C" && tok("demo-tag-fg") === "#FFFFFF" && tok("demo-btn-ring") === "#94A3B8",
     [tok("demo-bg"), tok("demo-fg"), tok("demo-rule"), tok("demo-tag-bg")].join(" "));
  ok("🔴 D45 (REVERSED from 11 Oct): no ink-and-amber demo bar is left (no #FBBF24 / #FEF3C7 on a --demo token)",
     !/--demo-[a-z-]+:#(?:FBBF24|FEF3C7)/i.test(html));
  ok("🔴 D45: contrast — the red text on the grey and the white tag text pass 4.5:1, the rule 3:1, the Guide text 4.5:1",
     _cr(tok("demo-fg"), tok("demo-bg")) >= 4.5 && _cr(tok("demo-tag-fg"), tok("demo-tag-bg")) >= 4.5
     && _cr(tok("demo-rule"), tok("demo-bg")) >= 3 && _cr(tok("demo-btn-fg"), tok("demo-btn-bg")) >= 4.5,
     [_cr(tok("demo-fg"), tok("demo-bg")).toFixed(2), _cr(tok("demo-tag-fg"), tok("demo-tag-bg")).toFixed(2)].join(" "));
  ok("D45: the same bar in every look — the dark block redefines no --demo token, so the light bar stands out on the dark page",
     darkBlock.length > 100 && !/--demo-/.test(darkBlock));
  ok("D45: a red DEMO tag before the words, CSS only (the markup the other harnesses pin is unchanged), hidden from screen readers (alt text \"\")",
     /\.demo-bar::before\{content:"DEMO";content:"DEMO" \/ "";flex:none;margin-right:8px;padding:0 6px;border-radius:3px;background:var\(--demo-tag-bg\);color:var\(--demo-tag-fg\);/.test(html));
  ok("D45: the white Guide pill keeps an edge on the light bar (an inset grey ring, no layout change)",
     /\.demo-bar-guide\{[^}]*background:var\(--demo-btn-bg\);box-shadow:inset 0 0 0 1px var\(--demo-btn-ring\);/.test(html));
  // W1
  const ukm = html.match(/\nconst UK_VIEW = \{ center: \[(-?[\d.]+), (-?[\d.]+)\], zoom: (\d+(?:\.\d+)?) \};\n/);
  ok("⭐ W1: one UK_VIEW, inside Great Britain (lon -8..2, lat 50..59), declared at the top level",
     !!ukm && +ukm[1] > -8 && +ukm[1] < 2 && +ukm[2] > 50 && +ukm[2] < 59);
  ok("🔴 W1: no map opens on the old [24.7, 58.5] default, and the location form's placeholders are not 58.5 / 24.7",
     !/24\.7,\s*58\.5/.test(html) && !/placeholder="(?:58\.5|24\.7)"/.test(html)
     && /placeholder="52\.6"/.test(html) && /placeholder="-1\.5"/.test(html));
  // NARROWED 16 Oct 2026 (S7): a third map, the Dashboard's Simulation (SimMap, its own instance like CommitMap), opens
  // on UK_VIEW too, then frames the day's routes
  ok("W1: every map the app creates opens on UK_VIEW (the Look-ahead map, the Routes / Zones map, the Simulation map)",
     (html.match(/center: UK_VIEW\.center, zoom: UK_VIEW\.zoom/g) || []).length === 3
     && (html.match(/new window\.mapboxgl\.Map\(/g) || []).length === 3
     // RE-PINNED 29 Oct 2026 (the page, card 5): the Simulation map's style follows the look (dark-v11 in the Dark look, light-v11 otherwise)
     // RE-PINNED 24 Nov 2026 (full screen): the map takes `full`
     && /function SimMap\(\{ meta, D, store, frame, site, wall, full \}\)\{[\s\S]{0,1100}new window\.mapboxgl\.Map\(\{ container: div\.current, style: styleNow, center: UK_VIEW\.center, zoom: UK_VIEW\.zoom/.test(html)
     && html.includes('const simMapStyle = () => (typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "dark") ? "mapbox://styles/mapbox/dark-v11" : "mapbox://styles/mapbox/light-v11";')
     && html.includes("let m, styleNow = simMapStyle();") && html.includes("THEME.subs.add(onLook);") && html.includes("THEME.subs.delete(onLook);")
     && html.includes('m.on("style.load", () => {\n      if(m.getSource("sim-routes")) return;'));
  const locFetch = (html.match(/fetch\(`\$\{API\}\/locations\/geojson`\)\.then\(r => r\.json\(\)\)\.then\(gj => \{([\s\S]*?)\n    \}\)\.catch/) || ["", ""])[1];
  ok("⭐ W1: the Routes / Zones map frames the scheme's locations the FIRST time they load, once (a ref), finite points only, inside a try",
     /const framedRef = useRef\(false\);/.test(html) && /if\(!framedRef\.current\)\{/.test(locFetch)
     && /\.filter\(c => Array\.isArray\(c\) && isFinite\(c\[0\]\) && isFinite\(c\[1\]\)\)/.test(locFetch)
     && /if\(pts\.length\)\{ framedRef\.current = true; try \{ m\.fitBounds\(boundsOf\(pts\), \{ padding: 60, maxZoom: 12, duration: 0 \}\); \} catch\(e\)\{\} \}/.test(locFetch)
     && (html.match(/framedRef\.current = true/g) || []).length === 1);
}

// ---- 13 Oct 2026 (W6, bundle F): row details on the four busy tables --------------------------------------
// RowDetails, RowStatus, the unit switch, the cards below 768 px; the UI they replaced is gone. The behaviour (clicks,
// the session, the switch, nothing lost, one " · " a cell) is in dom_frontend.js; the layout in the browser matrix.
{
  const rdc = (src.match(/\nfunction RowDetails\([\s\S]*?\n\}\n/) || [""])[0];
  ok("⭐ W6: RowDetails — a native chevron button with aria-expanded and aria-controls, a stopped click, at most two chips, a details row always rendered and hidden while shut",
     rdc.includes('<button type="button" className="rd-chev" aria-expanded={isOpen ? "true" : "false"} aria-controls={did} aria-label={label}')
     && rdc.includes("onClick={(e) => { e.stopPropagation(); onToggle(); }}") && rdc.includes(".filter(Boolean).slice(0, 2)")
     && rdc.includes('<tr className="rd-details" id={did} hidden={!isOpen} data-rd-details={rowKey}>') && rdc.includes('<dl className="rd-dl">{children}</dl>'));
  ok("W6: the open rows are kept per table for the session (sessionStorage modus_rows_<table>); the unit per page for good (localStorage modus_units_<page>), Tonnes by default",
     src.includes('const rdKey = (table) => "modus_rows_" + table;') && /window\.sessionStorage\.setItem\(rdKey\(table\)/.test(src)
     && src.includes('window.localStorage.getItem("modus_units_" + page)') && src.includes('return UNIT_CHOICES.some(c => c[0] === v) ? v : "tonnes";')
     && src.includes('const UNIT_CHOICES = [["loads", "Loads"], ["tonnes", "Tonnes"], ["lorries", "Lorries"]];'));
  // 17 Oct 2026 (UI fix 2, finding 1): the pressed word reads the control's text colour (white on the dark look's orange was 2.33:1)
  ok("UI fix 2 (#1): the pressed Loads / Tonnes / Lorries word is var(--control-fg) on var(--navy), no #fff literal",
     html.includes('.unit-sw-seg button[aria-pressed="true"]{background:var(--navy-soft);color:var(--navy);box-shadow:inset 0 0 0 1px var(--navy);}') && !/\.unit-sw-seg[^\n]*#fff/.test(html));   // NARROWED 10 Nov 2026 (wave 2, card 13): ONE tab (.ws-tab); what is selected is the --navy-soft tint with --navy text, never a filled button
  ok("W6: the switch is a labelled group of three aria-pressed buttons with its info box, on the Look-ahead, the Dashboard and Forecasts (not Gate arrivals: all lorries)",
     src.includes('<span className="unit-sw-seg" role="group" aria-label="Show the figures as">') && src.includes('aria-pressed={value === k ? "true" : "false"}')
     && src.includes('<InfoTip id="units" />') && ["lookahead", "dashboard", "forecasts"].every(p => src.includes(`useUnits("${p}")`))
     && !/useUnits\("gates"\)/.test(src));
  ok("W6: the status is a word and an icon whose shape says the tone (✓ circle, ! square, ! circle, – circle), never colour alone",
     // NARROWED 9 Nov 2026 (UI critique card 11): + draft, a hollow ring with no glyph (a CLP draft; the – circle read "blocked")
     // REVERSED 24 Nov 2026 (own look, B1 stage 2; John's yes to the second and third mockups): no glyph; the <i> IS the shape,
     // drawn in CSS: dot = ok, diamond = warning, square = bad, ring = none; draft the ring with its word
     src.includes('const RS_TONES = { ok: 1, warn: 1, bad: 1, none: 1, draft: 1 };') && !src.includes("RS_ICON")
     && /\.row-st\.rs-ok i\{background:var\(--green\);border:0;\}/.test(html) && /\.row-st\.rs-warn i\{[^}]*border-radius:0;[^}]*transform:rotate\(45deg\);/.test(html)
     && /\.row-st\.rs-bad i\{background:var\(--red\);border:0;border-radius:0;\}/.test(html)
     // NARROWED 26 Nov 2026 (own look B1 after): the shape drops to the first line's middle (margin-top in em)
     && /\.row-st i\{[^}]*width:10px;height:10px;margin-top:calc\(\.675em - 5px\);border-radius:50%;background:transparent;border:2px solid var\(--st-none\);\}/.test(html)
     && /\.row-st\.rs-draft i\{background:transparent;border:2px solid var\(--st-none\);\}/.test(html)
     && src.includes('<span className={"row-st rs-" + t} data-row-status={t}><i aria-hidden="true"></i>{word}'));
  ok("⭐ W6: all five tables are row-details tables (Look-ahead, gates, Today, the route table, Forecasts)",
     ["lookahead", "gates", "today", "dashboard", "forecasts"].every(n => src.includes(`data-rd-table="${n}"`))
     && (src.match(/<RowDetails key=/g) || []).length === 5);
  ok("⭐ W6: below 768 px the tables are cards in the brief's order (primary, status, then the figures) and every figure cell carries its label",
     /@media \(max-width:767px\)\{[\s\S]*?\.rd-table tr\.rd-row>td\.rd-primary\{order:0;[\s\S]*?\.rd-table tr\.rd-row>td\.rd-status\{order:1;[\s\S]*?content:attr\(data-label\);/.test(html)
     && /\.rd-table\{min-width:0 !important;/.test(html));
  ok("W6: ROAD LIMIT ranks first among the Look-ahead flags, and the Dashboard and Forecasts read it from the cost lines (`limit`)",
     src.includes("const LA_FLAG_RANK = { LIMIT: 0, RESTRICTION: 1,") && src.includes('const st = r.limit ? { word: "Road limit", tone: "bad" }')
     && src.includes('if(lim) return { word: "Road limit", tone: "bad", more: 0 };')   // NARROWED 10 Nov 2026 (wave 2, card 12): the one status chip, its words in sentence case
     && src.includes("if(r.limit && !a.limit) a.limit = r.limit;") && src.includes("if(r.limit && !e.limit) e.limit = r.limit;"));
  // removed UI: asserted gone at source level
  ok("🔴 W6 removed: the Look-ahead's ▶/▼ toggle, its open-state object, the Flags column (LineFlags) and the week StatusChip",
     !src.includes('{isOpen ? "▼" : "▶"}') && !src.includes("const [open, setOpen] = useState({});") && !/function LineFlags\(/.test(src)
     && !/function StatusChip\(/.test(src) && !src.includes("<LineFlags") && !src.includes("<StatusChip") && !src.includes("Route · {TEAM().toLowerCase()} · section</th>"));
  ok("🔴 W6 removed: the hover titles D left on the four tables and Today (grid cells, Today rows, the £/t · £/trip split, the gate's reason, the vehicle name)",
     !src.includes("title={`Click to type ${dayName(d.day_date)}'s plan") && !src.includes('title="Confirmed — reopen it to change the plan"')
     && !src.includes("planned today${r.actual != null") && !src.includes('title={c.plannedU ? unitTriple(c.plannedU)') && !src.includes('title={r.plannedU ? unitTriple(r.plannedU)')
     && !src.includes("title={g.reason}") && !src.includes("title={g.vehicle}") && !src.includes("title={`Submitted by ${teamText(g.submittedBy)")
     && !src.includes('title="An actual has been typed for today"') && !src.includes("trips/day per vehicle` : undefined}"));
  ok("🔴 W6 removed: the route table's 'on hover' line and its four moved columns (distance a trip, cycle, lorry-distance, fair per tonne headers)",
     !src.includes("/{DU()} on hover") && !src.includes('onClick={() => setSort("dist")}') && !src.includes('onClick={() => setSort("cycleH")}')
     && !src.includes('onClick={() => setSort("km")}') && !src.includes('onClick={() => setSort("fairPerT")}'));
  ok("🔴 W6 removed: the gate table's laden · coming-to-load line, its notes row and the 720 px rule; the Forecasts cost cell's two stacked figures",
     !src.includes("{gaN1(g.laden_per_day)} laden · {gaN1(g.empty_per_day)} coming to load") && !src.includes('<tr className="ga-notes">')
     && !/@media \(max-width:720px\)\{\.ga-table/.test(html) && !src.includes('<span className="text-slate-400"> · {(+c.fairU.per_t).toFixed(2)}/t</span>'));
  // found by the browser matrix (13 Oct): at 768 px an opened details row was as wide as its table, so on a table that
  // scrolls sideways half of it sat off screen; the gate table had no scroll box and spilled out of its card; at 360 px
  // the Look-ahead's first cell kept its inline 280 px and a long status word did not wrap
  ok("W6: every row-details table sits in a scroll box that is a size container, and a details grid is never wider than that box",
     // NARROWED 25 Nov 2026 (task A): four plain boxes and the Look-ahead's, which scrolls sideways at a desk only (cards on a tablet)
     (src.match(/className="[^"]*overflow-auto[^"]*rd-scroll[^"]*"/g) || []).length === 4
     && src.includes('<div className={laTab ? "rd-scroll" : "overflow-auto rd-scroll"} data-la-cards={laTab ? "1" : undefined}>')
     && /\.rd-scroll\{container-type:inline-size;\}/.test(html)
     && /\.rd-dl\{position:sticky;left:0;max-width:min\(100cqw, 1100px\);/.test(html)
     && src.includes('<div className="overflow-auto rd-scroll"><table className="ga-table rd-table" data-rd-table="gates">'));
  ok("W6: the big screen hides the row chevrons as it hides the info boxes (a wall display is not clicked)",
     /\.dash-wall \.ibtn\{display:none;\}\n  \.dash-wall \.rd-chev\{display:none;\}/.test(html));
  ok("W6: in the cards, the first cell drops its inline minimum width, the totals cells too, and a status word wraps",
     /\.rd-table tr\.rd-row>td\.rd-primary\{order:0;text-align:left;display:block;min-width:0 !important;/.test(html)
     && /\.rd-table tr\.rd-card>td\{min-width:0 !important;\}/.test(html) && /\.rd-table \.row-st\{white-space:normal;/.test(html));
  ok("W6: the info box words follow the move: the cost split is 'in the row's details', the commit grid's unit 'chosen above'",
     src.includes("Each figure's per tonne, per trip and per mile or km is in the row's details.") && !src.includes("is in its tooltip")
     && src.includes("in the unit chosen above. In Tonnes, click a day to type its plan"));
}

// ---- 13 Oct 2026 (W3): the word rule, the info box and its dictionary -----------------------
// The rule (notes/w3-w4-inventory-1013.md): no screen says these words; they live in the technical guide.
// Every piece of literal text in the Babel block is walked with the TypeScript parser (comments are not
// text, so they are never read): JSX text, every string and template piece, every attribute. A piece is
// skipped only when it is code, not words: a fetch / storage / JSON call's argument, an object key, a
// comparison or index, an identifier-like token (`route_geometry`, `/admin/...`, `POST`, `geometry-type`).
// Exempt by decision B (13 Oct): the Diagnostics panel, the Config "Everything (JSON)" tab's own words,
// and the phrase "admin token" wherever its field is named.
{
  const BANNED = /(\/api\b|\bendpoints?\b|\bservers?\b|\bJSON\b|\bcached?\b|\bgeometry\b|\bbak(?:e|ed|es|ing)\b|\bunbaked\b|\bre-?bak\w*|\bPOST\b|\bGET\b|\bHTTP\b|localStorage|\bschema\b|\btokens?\b|line-months?)/i;
  const CASED = /\b(POST|GET|JSON|HTTP)\b/;
  const EXEMPT_TEXT = ["Not valid JSON: ", "Everything (JSON)", "Saving from the JSON section sends the text as typed"];
  const sfW = ts.createSourceFile("w.tsx", src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const K = ts.SyntaxKind;
  const compOf = (n) => { for (let p = n.parent; p; p = p.parent) {
    if (ts.isFunctionDeclaration(p) && p.name && /^[A-Z]/.test(p.name.text)) return p.name.text;
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && /^[A-Z]/.test(p.name.text) && p.initializer && (ts.isArrowFunction(p.initializer) || ts.isFunctionExpression(p.initializer))) return p.name.text; }
    return "(top)"; };
  const ctxOf = (n) => {
    let e = n; if (n.kind === K.TemplateHead || n.kind === K.TemplateMiddle || n.kind === K.TemplateTail) { e = n.parent; if (e && e.kind === K.TemplateSpan) e = e.parent; }
    const p = e.parent;
    if (ts.isJsxText(n)) return "jsx-text";
    if (p && ts.isJsxAttribute(p)) return "attr:" + p.name.getText();
    if (p && ts.isJsxExpression(p) && p.parent && ts.isJsxAttribute(p.parent)) return "attr:" + p.parent.name.getText();
    if (p && ts.isCallExpression(p)) return "call:" + p.expression.getText().slice(0, 40);
    if (p && ts.isPropertyAssignment(p)) return p.name === e ? "key" : "prop:" + p.name.getText();
    if (p && ts.isElementAccessExpression(p)) return "index";
    if (p && ts.isBinaryExpression(p) && /^(===|!==|==|!=)$/.test(p.operatorToken.getText())) return "compare";
    if (p && ts.isCaseClause(p)) return "compare";
    return K[p.kind]; };
  const pieces = [];
  (function walk(n) {
    const a = n.getStart(sfW), b = n.getEnd();
    let t = null;
    if (n.kind === K.StringLiteral || n.kind === K.NoSubstitutionTemplateLiteral) t = src.slice(a + 1, b - 1);
    else if (n.kind === K.TemplateHead || n.kind === K.TemplateMiddle) t = src.slice(a + 1, b - 2);
    else if (n.kind === K.TemplateTail) t = src.slice(a + 1, b - 1);
    else if (n.kind === K.JsxText && n.getText().trim()) t = n.getText();
    if (t != null) pieces.push({ t, ctx: ctxOf(n), comp: compOf(n), line: src.slice(0, a).split("\n").length });
    ts.forEachChild(n, walk);
  })(sfW);
  const isCode = (p) => {
    const w = p.t.trim();
    if (p.t.includes("?token=") || w.startsWith("/api/")) return true;
    if (["key", "index", "compare"].includes(p.ctx) || /^call:(fetch|api|JSON\.|localStorage|sessionStorage)/.test(p.ctx) || p.ctx.includes("localStorage")) return true;
    if (/^[a-z]+(-[a-z]+)+$/.test(w)) return true;                 // a Mapbox expression name, a CSS word
    if (!/\s/.test(w) && ((p.ctx.startsWith("call:") && /^[a-z_]+$/.test(w)) || /[/_=?&]/.test(w) || ["POST", "GET", "PUT", "DELETE", "PATCH"].includes(w))) return true;
    return false; };
  const banOf = (t) => { const t2 = t.replace(/admin token/gi, ""); const m = t2.match(BANNED); if (!m) return null;
    if (/^(POST|GET|JSON|HTTP)$/i.test(m[0]) && !CASED.test(t2)) return null; return m[0]; };
  const hits = pieces.filter(p => banOf(p.t) && !isCode(p) && p.comp !== "Diagnostics" && !EXEMPT_TEXT.includes(p.t));
  ok(`⭐ W3 word rule: no text a person reads on a staff screen says API / endpoint / server / JSON / cache / geometry / bake / POST / GET / HTTP / localStorage / schema / token / line-month (${pieces.length} pieces read)`,
     pieces.length > 2000 && hits.length === 0,
     hits.slice(0, 8).map(p => `line ${p.line} ${p.comp} [${banOf(p.t)}] ${JSON.stringify(p.t.trim().slice(0, 80))}`).join(" | "));
  ok("...the scan is real: it reads JSX text, titles, aria-labels, placeholders, confirm() and message strings",
     ["jsx-text", "attr:title", "attr:aria-label", "attr:placeholder"].every(c => pieces.some(p => p.ctx === c))
     && pieces.some(p => p.ctx.startsWith("call:confirm")) && pieces.some(p => p.ctx.startsWith("call:setRouteMsg")));
  ok("...and it would catch the old words: the exempt rows are the decided ones only (Diagnostics, the JSON tab's three strings, the admin token)",
     banOf("line-months on a baked route") && banOf("No cached geometry") && banOf("The server did not answer") && !banOf("Admin token")
     // REVERSED 22 Oct 2026 (UI fix 7): the Diagnostics card is gone, so its exemption covers nothing
     && !pieces.some(p => p.comp === "Diagnostics")
     && EXEMPT_TEXT.every(x => pieces.some(p => p.t === x)));
  ok("...the internal codes and field names stay (only the words a person reads changed)",
     src.includes('UNBAKED: "Not routed"') && src.includes("r.baked")   // NARROWED 10 Nov 2026 (wave 2, card 12): the one status chip, its words in sentence case
     && src.includes("excludes_unbaked") && src.includes("D.baked"));
  // 22 Oct 2026 (the words sweep; the user: "no info about api or backend stuff"): the same walk, for the words the sweep
  // took off the screens — the routing provider by name, its calls and parameters, the file, the repository, stored routes
  const WS_BAN = /(factors\.json|\bbbox\b|bounding box|\bparameters?\b|\bprobe\b|\bdatabase\b|stored (?:road )?route|\bthe repo\b|in the repository|\binvalidated\b|\bfeed:|feed is down|hosting service|Type-check|key space|steering the router)/i;   // "approved lines feed the map" is plain English: only the diesel box's "feed:" / "feed is down"
  const wsOf = (t) => { const t2 = t.replace(/admin token/gi, ""); const m = t2.match(WS_BAN) || t2.match(/\bHERE\b/); return m ? m[0] : null; };
  const wsHits = pieces.filter(p => wsOf(p.t) && !isCode(p) && !EXEMPT_TEXT.includes(p.t));
  ok(`⭐ words sweep: no text a person reads on a staff screen names HERE, its calls, factors.json, bbox, parameters, probe, the database, a stored route, the repository or a feed (${pieces.length} pieces read)`,
     pieces.length > 2000 && wsHits.length === 0,
     wsHits.slice(0, 8).map(p => `line ${p.line} ${p.comp} [${wsOf(p.t)}] ${JSON.stringify(p.t.trim().slice(0, 80))}`).join(" | "));
  // question 1: the admin token box shows only where it does something — the server lets an admin LOGIN through without it
  // REVERSED 27 Oct 2026 (pilot readiness F3 c, the approved mockup card 5): the admin token box is gone from EVERY screen —
  // an admin login does every admin job, a planner reads the network and Config (decision P5). Was: hidden only for an
  // admin login, four boxes, Users with its own rule.
  ok("⭐ F3 c: no admin token box anywhere (was four), no tokenNeeded, and a token stored by an earlier version is removed",
     !src.includes("tokenNeeded") && (src.match(/placeholder="Admin token"/g) || []).length === 0
     && !/aria-label="Admin token"/.test(src) && !src.includes("{!viaLogin && (")
     && !src.includes('localStorage.setItem("modus_admin_token"') && !src.includes('localStorage.getItem("modus_admin_token")')
     && src.includes('try { localStorage.removeItem("modus_admin_token"); } catch(e){}')
     && src.includes('const isAdminLogin = (a) => !!(a && a.via === "login" && a.role === "admin");')
     && !src.includes("needed to save unless you signed in as an admin") && !src.includes("needed here while you are signed in with a shared code"));
  ok("...and it would catch the old words (HERE calls, the stored route, the file in the repository, the feed)",
     wsOf("Each costs HERE calls.") && wsOf("Its stored route goes too.") && wsOf("with the file in the repository") && wsOf("feed: timeout")
     && wsOf("Overwrite the live configuration with backend/factors.json") && !wsOf("Here is the plan") && !wsOf("Admin token"));

  // the INFO dictionary
  const infoDecl = (() => { let d = null; (function f(n) { if (ts.isVariableDeclaration(n) && n.name.getText() === "INFO") d = n; ts.forEachChild(n, f); })(sfW); return d; })();
  const INFOS = {};
  if (infoDecl && infoDecl.initializer && ts.isObjectLiteralExpression(infoDecl.initializer)) {
    for (const prop of infoDecl.initializer.properties) {
      const key = prop.name.text, e = {};
      for (const q of prop.initializer.properties) e[q.name.getText()] = q.initializer.text;
      INFOS[key] = e;
    }
  }
  const ids = Object.keys(INFOS);
  const used = new Set([...src.matchAll(/<InfoTip id="([^"]+)"/g), ...src.matchAll(/info=\{\{ id: "([^"]+)"/g)].map(m => m[1]));
  const words = (t) => (t || "").split(/\s+/).filter(Boolean).length;
  const guideIds = new Set([...fs.readFileSync(path.join(ROOT, "frontend", "help", "index.html"), "utf8").matchAll(/ id="([^"]+)"/g)].map(m => m[1]));
  const techIds = new Set([..._tg.matchAll(/ id="([^"]+)"/g)].map(m => m[1]));
  ok(`⭐ W3 INFO: one dictionary, every entry has a title and a text (${ids.length} entries)`,
     ids.length >= 50 && ids.every(k => INFOS[k].title && INFOS[k].text));
  ok("...every info box on a screen has its entry, and every entry is used (no orphan copy)",
     [...used].every(k => INFOS[k]) && ids.every(k => used.has(k)), [...used].filter(k => !INFOS[k]).concat(ids.filter(k => !used.has(k))).join(", "));
  ok("...each entry's plain text is at most 40 words (the brief's limit; the rest goes in 'how')",
     ids.every(k => words(INFOS[k].text) <= 40), ids.filter(k => words(INFOS[k].text) > 40).join(", "));
  // ---- 10 Nov 2026 (FR1, A2: notes\ux-programme-1109.md §3; John, decision U5 / mockup Q9): an "i" box shows AT MOST 30
  // words. Counted on what the box shows when it opens, its `text` (whitespace-separated, as the 40-word check above); `how`
  // sits behind the box's own fold ("How it is worked out") and is not counted. The 21 boxes over 30 on main 992c4d3 are
  // pinned with their count: a pinned box may not grow, and the list may ONLY SHRINK — a pinned box brought within 30 words
  // (or removed) must leave the list, and INFO_PINNED_MAX comes down with it; never raise either. A box not on the list fails
  // at 31 words. The guide link (a new or changed box links to its user-guide section) is not checked yet: FR7.
  const INFO_PINNED_30 = { "dash.carbon": 40, "dash.today_veh": 40, "fc.cost": 39, "dash.delivered": 37, "dash.sim": 38, "clp.holding_areas": 38,
    // NARROWED 25 Nov 2026 (the Look-ahead rethink, C1): la.lorryplan 37 -> 36 ("load point" for "yard")
    // NARROWED 28 Nov 2026 (the L4 critique's ratchet, each to the box's own count on main e1175d4): dash.delivered 38 -> 37, la.commit 37 -> 36
    "la.lorryplan": 36, "la.commit": 36, "routes.return": 35, "units": 35, "la.gates": 34, "la.spread": 34,
    // NARROWED 30 Nov 2026 (the L4 critique, G1 card A13): map.commit.week 33 -> 28 words, so it leaves the list
    // NARROWED 2 Dec 2026 (L4 G3 task T20): map.commit.today 33 -> 32 ("full out, hollow back": the small maps' lines, no colour)
    "map.commit.today": 32, "dash.stock": 33, "dash.vehicles": 32, "la.cost_quote": 32, "clp.euro_class": 31, "clp.carbon_rate": 31 };
  const INFO_PINNED_MAX = 18;   // 30 Nov 2026 (G1 card A13): 19 -> 18, map.commit.week brought within 30 words
  // (was 19) 24 Nov 2026 (the Dashboard rethink): 21 -> 19, dash.deliveries (A1) and dash.gates (A2) each brought within 30 words and left the list
  const over30 = (dict) => Object.keys(dict).filter(k => words(dict[k].text) > 30);
  const unpinnedOver = (dict) => over30(dict).filter(k => !(k in INFO_PINNED_30));
  ok(`⭐ FR1 A2: every "i" box shows at most 30 words, but the pinned (${over30(INFOS).length} over 30 today, ${Object.keys(INFO_PINNED_30).length} pinned)`,
     unpinnedOver(INFOS).length === 0, unpinnedOver(INFOS).map(k => `${k} (${words(INFOS[k].text)})`).join(", "));
  ok("...a pinned box does not grow past its pinned count",
     Object.keys(INFO_PINNED_30).every(k => !INFOS[k] || words(INFOS[k].text) <= INFO_PINNED_30[k]),
     Object.keys(INFO_PINNED_30).filter(k => INFOS[k] && words(INFOS[k].text) > INFO_PINNED_30[k]).join(", "));
  ok(`...and the pinned list may only shrink: every pin is still a box over 30 words (one brought within 30, or gone, leaves the list), at most ${INFO_PINNED_MAX}`,
     Object.keys(INFO_PINNED_30).length <= INFO_PINNED_MAX && Object.keys(INFO_PINNED_30).every(k => INFOS[k] && words(INFOS[k].text) > 30),
     Object.keys(INFO_PINNED_30).filter(k => !INFOS[k] || words(INFOS[k].text) <= 30).map(k => k + (INFOS[k] ? ` (now ${words(INFOS[k].text)} words: take it out)` : " (gone: take it out)")).join(", "));
  {
    const w31 = Array.from({ length: 31 }, (_, i) => "word" + i).join(" "), w30 = w31.split(" ").slice(0, 30).join(" ");
    ok("...and it bites: a made-up 31-word box fails it, a 30-word box does not, a pinned box one word longer than its pin fails",
       unpinnedOver({ "made.up": { text: w31 } }).length === 1 && unpinnedOver({ "made.up": { text: w30 } }).length === 0
       && words(Array.from({ length: INFO_PINNED_30["dash.carbon"] + 1 }, () => "w").join(" ")) > INFO_PINNED_30["dash.carbon"]);
  }
  ok("...and no entry breaks the word rule",
     ids.every(k => ["title", "text", "how", "source"].every(f => !banOf(INFOS[k][f] || ""))), ids.filter(k => ["title", "text", "how", "source"].some(f => banOf(INFOS[k][f] || ""))).join(", "));
  ok("...every 'Read more' anchor exists in the user guide, every 'Technical detail' anchor in the technical guide",
     ids.every(k => !INFOS[k].guide || guideIds.has(INFOS[k].guide)) && ids.every(k => !INFOS[k].tech || techIds.has(INFOS[k].tech)) && techIds.has("t1-figures")
     && ids.some(k => INFOS[k].guide) && ids.some(k => INFOS[k].tech),
     ids.filter(k => (INFOS[k].guide && !guideIds.has(INFOS[k].guide)) || (INFOS[k].tech && !techIds.has(INFOS[k].tech))).join(", "));

  // the component (the behaviour is exercised in dom_frontend.js and in a real browser)
  const it = src.slice(src.indexOf("function InfoTip("), src.indexOf("// Chart.js wrapper"));
  ok("⭐ W3 InfoTip: a native button (Enter and Space click it), named 'About: …', with aria-expanded and aria-controls",
     it.includes('<button ref={btn} type="button" className="ibtn" aria-label={`About: ${name}`} aria-expanded={open ? "true" : "false"}')
     && it.includes("aria-controls={panelId}") && !it.includes("onMouseEnter") && !it.includes("onMouseOver") && !it.includes("onKeyDown"));
  ok("...the panel is a non-modal dialog labelled by its title, in title → text → value → how → source → links order",
     it.includes('role="dialog" aria-modal="false" aria-labelledby={panelId + "-t"}')
     && ["<h6 id=", "<p>{e.text}</p>", "info-val", "How it is worked out", "Source: {e.source}", "Read more in the user guide →", "Technical detail →"].every((x, i, a) => it.indexOf(x) > 0 && (i === 0 || it.indexOf(x) > it.indexOf(a[i - 1]))));
  ok("...Esc closes it and gives focus back to the 'i'; an outside click or a touch closes it; one open at a time",
     it.includes('if(ev.key === "Escape") { ev.stopPropagation(); close(true); }') && it.includes("if(refocus && btn.current)")
     && it.includes('document.addEventListener("mousedown", onDown)') && it.includes('document.addEventListener("touchstart", onDown)')
     && it.includes("if(INFO_OPEN && INFO_OPEN.close) INFO_OPEN.close(false);") && /^let INFO_OPEN = null;$/m.test(src));
  ok("...below 640 px it opens as a sheet from the bottom; otherwise it flips above the 'i' when there is no room below",
     it.includes('window.matchMedia("(max-width: 639px)")') && it.includes("is-sheet") && /\.info-pop\.is-sheet\{left:0 !important;right:0 !important;bottom:0 !important;top:auto !important;/.test(html)
     && it.includes("r.bottom + 6 + ph > vh"));
  ok("...it is drawn in a portal (a card's overflow:hidden would clip it) and its click never sorts a column or toggles a <details>",
     it.includes("ReactDOM.createPortal(panel, document.body)") && it.includes("ev.stopPropagation(); ev.preventDefault();"));
  ok("...24 px hit area, 44 px on a touch screen, a focus ring, and hidden on the big screen (a wall display has no pointer)",
     /\.ibtn::after\{content:"";position:absolute;inset:-3px;\}/.test(html) && /@media \(pointer:coarse\)\{\.ibtn::after\{inset:-13px;\}\}/.test(html)
     && /\.ibtn:focus-visible\{outline:2px solid var\(--navy\);/.test(html) && /\.dash-wall \.ibtn\{display:none;\}/.test(html));

  // what W3 removed from the screens (source-level, so a revert is caught)
  ok("🔴 W3 removed: no cursor:help and no hover title on a Dashboard card, figure or Today figure",
     !/cursor-help/.test(src) && !/cursor:help/.test(html)
     // NARROWED 24 Nov 2026 (the Dashboard rethink, A1): the strip's Card takes a status, no tone and no title
     && ["const Card = ({ k, label, value, info, bar, st, st2, lines, edge })", "const Fig = ({ value, label, sub, info, tone })", "const Big = ({ value, label, sub, info, tone })"].every(x => src.includes(x))
     && !/<Card [^>]*\btitle=/.test(src) && !/<Fig [^>]*\btitle=/.test(src) && !/<Big [^>]*\btitle=/.test(src));
  ok("🔴 ...the Dashboard shows the date range once (the kicker): the subtitle that repeated it and the scope is gone",
     !_dbBody.includes("Strategic planning view") && !_dbBody.includes("subtitle={`") && _dbBody.includes('<PageHeader title="Dashboard" kicker={firstRun ? undefined : `${rangeLabel} ·'));
  ok("🔴 ...the dot-separated hints are gone from the screens: the stockpile chart's formula line, the commit caption's, the Account and Horizon footers",
     !src.includes("balance at the week's end = opening + typed week actuals") && !src.includes("· loads and vehicles in grey · Monday to Friday")
     && !src.includes("Calibrate never fires on save") && !src.includes("No day columns here.") && !src.includes("Type what came out of each stockpile this week. Opening ="));
  ok("🔴 ...and the Forecasts cost column and the carbon target line carry an info box, not a title",
     // 13 Oct 2026 (W6, narrowed): the cost cell became two columns; the info box rides on the Planned header
     src.includes('<th scope="col" className="num">Planned ({CUR()})<InfoTip id="fc.cost" /></th>') && !src.includes("Hover a figure for")
     && !src.includes('data-carbon-target="set" title='));
  ok("W3 §1: the passages that left the screen read in plain words (each one's old text is in the technical guide)",
     // NARROWED 27 Oct 2026 (F3 c): the Routes token box and its title went; a planner reads "Only an admin can change …"
     !src.includes("Needed to change routes, locations and zones.") && src.includes('Only an admin can change {onLoc ? "locations" : onZones ? "zones" : "routes"}.')
     && !src.includes("Remembered in this browser.") && !src.includes("ADMIN_TOKEN")   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): shorter
     && src.includes("Routing is not set up yet, so no route can be worked out.") && !src.includes("HERE_API_KEY")
     // NARROWED 22 Oct 2026 (UI fix 7, fewer words): the admin-token line under the Locations form is gone; the cycle note is one line
     && !src.includes("The admin token is taken from the field at the top of this page.") && !src.includes("taken from the bake panel")
     && src.includes("Saved on its own: the page's Save button does not save the target rate") && /* REVERSED 26 Nov 2026 (routes rethink C3, Q1): the footnote is one line */ src.includes("Cycle = out + back + turnaround. A planning figure.")
     && !src.includes("Codes are checked by Wayscope") && src.includes("Ask your planner if you do not have one.") && src.includes('confirm("Clear ALL routes? Locations are kept. This cannot be undone.")'));
}

// ---- 13 Oct 2026 (W5, bundle E): charts fill every screen ------------------------------------------------------
{
  const _cc = (src.match(/function ChartCanvas\([\s\S]*?\n\}\n/) || [""])[0];
  const _db = (src.match(/function Dashboard\(\{[\s\S]*?\n\}\n/) || [""])[0];
  ok("W5: every chart box is position:relative and sized by CSS clamp(), two sizes; the canvas is the box's only child",
     /\.chart-box\{position:relative;width:100%;min-width:0;height:clamp\(200px,28vh,420px\);\}/.test(html)
     && /\.chart-box\.is-lg\{height:clamp\(220px,32vh,480px\);\}/.test(html)
     // (14 Oct: a third size, "fill", for a chart that takes its card on the big screen)
     // NARROWED 10 Nov 2026 (wave 3, finding 5): the buttons are drawn in the box unless the chart has its own title row (`head`)
     // NARROWED 25 Nov 2026 (the Dashboard rethink, B): a fourth size, "key", for the working view's three key charts (one
     // fixed height, never stretched by their row, so the three plots sit level); the box is the same box
     && /\.chart-box\.is-key\{height:clamp\(200px,28vh,420px\);\}/.test(html) && /\.chart-card>\.chart-box\.is-key\{flex:none;\}/.test(html)
     && _cc.includes('const box0 = <div ref={box} className={"chart-box" + (size === "lg" ? " is-lg" : size === "fill" ? " is-fill" : size === "key" ? " is-key" : "")} data-chart-box="" style={height ? { height } : undefined}><canvas ref={ref}></canvas>{!head && tools}</div>;')
     && _cc.includes('const tools = !notools && sized && <ChartTools title={title || autoTitle} scope={scope} getPlot={getPlot} inline={!!head} />;'));   // NARROWED 2 Nov 2026: + the Copy / Download buttons, drawn after the canvas
  // 14 Oct 2026 (narrowed): the gate chart joins the stockpile chart — its height follows its rows too (one a gate)
  // NARROWED 14 Oct 2026 (bundle G, W7): + the CLP section's three row charts (routes, sites, councils), one row each too
  // NARROWED 27 Oct 2026 (stockpile forecast, D10 a): the stockpile chart is a line chart now and takes the box's own height
  // (as the Stockpiles page's does), so four row charts are left: the gate chart and the CLP section's three
  ok("W5: 🔴 no Dashboard chart has a fixed px height any more (only the gate and CLP row charts, whose height follows their rows)",
     // NARROWED 24 Nov 2026 (Dashboard rethink A2, gate dials): the gate chart became dials (no canvas), so three row charts are left
     (src.match(/<ChartCanvas [^>]*height=/g) || []).length === 3 && !src.includes('<ChartCanvas config={gaCfg}')
     && src.includes('height={Math.max(150, 46 * capped(C.route_caps.rows).length + 50)} />') && src.includes('height={Math.max(150, 46 * capped(C.site_caps.rows).length + 50)} />')
     && src.includes('height={Math.max(170, 40 * (C.councils.rows || []).length + 80)} />') && !/<ChartCanvas config=\{cfg\} height=/.test(src)
     && !/height=\{wall \? \d+ : \d+\} \/>/.test(_db.replace(/<CommitMap[^>]*>/g, "")));
  ok("W5: a chart is built only once its box has a size; a ResizeObserver resizes it and moves the legend across 768 / 1024 px",
     _cc.includes("const ro = new ResizeObserver(") && _cc.includes("if(!sized || !ref.current || !window.Chart) return;")
     && _cc.includes('if(want && lg.position !== want){ lg.position = want; c.update("none"); } else c.resize();')
     && _cc.includes("ro.disconnect(); cancelAnimationFrame(raf);") && _cc.includes("}, [JSON.stringify(config), theme, sized]);"));   // (W16 the same evening: + accent; NARROWED 24 Nov 2026, own look stage 5: the accent is gone again)
  ok("W5: the rules by width: legend under the plot below 768 px, a doughnut's on the right only from 1024 px; labels 18 characters, no rotation; DPR at most 2",
     /const CHART_LABEL_MAX = 18;/.test(src) && /if\(vw < 768\) return "bottom";/.test(src)
     && /if\(type === "doughnut" \|\| type === "pie"\) return vw >= 1024 \? \(asked \|\| "right"\) : "bottom";/.test(src)
     && /const ticks = \{ \.\.\.\(ax\.ticks \|\| \{\}\), maxRotation: 0, autoSkip: true \};/.test(src)
     && /o\.devicePixelRatio = Math\.min\(\(typeof window !== "undefined" && window\.devicePixelRatio\) \|\| 1, 2\);/.test(src));
  ok("W5: the working view is up to 1680 px wide (not max-w-7xl); the big screen's Charts section fills the height when shown alone",
     _db.includes('"max-w-[1680px]")}>') && !_db.includes('"max-w-7xl"')
     // 14 Oct 2026 (narrowed): EVERY section fills in Rotate / One section, not only Charts
     && _db.includes('const fill = wall && wallLayout !== "all";') && _db.includes('(fill ? " dash-fill" : "")')
     && /\.dash-wall\.dash-fill\{height:100%;display:flex;flex-direction:column;\}/.test(html)
     && /\.dash-wall\.dash-fill \.wall-charts\{height:100%;grid-auto-rows:minmax\(0,1fr\);\}/.test(html));
  // REVERSED 25 Nov 2026 (the Dashboard rethink, B); Q8, Q9): two rows by their OWN width: the three key charts on one line from 1,000 px (two and one
  // from 640, one under another below), Cost and Top routes 3 : 2 from 640; More charts 1 / 2 / 3 (Lorries needed moved up)
  ok("W5: the charts: the three key charts on one line, Cost and Top routes a row after the carbon target, by their own width; More charts 1 / 2 / 3",
     /\.dash-charts-box\{container-type:inline-size;\}/.test(html)
     && /@container \(min-width:1000px\)\{\.dash-charts\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\);\}/.test(html)
     && /\.dash-charts2\{grid-template-columns:3fr 2fr;\}/.test(html) && !/grid-template-areas:"demand progress top"/.test(html)
     && /@media \(min-width:1280px\)\{\.dash-more-charts\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\);\}\}/.test(html)
     && ["c-demand", "c-top", "c-progress", "c-cost", "c-fleet"].every(c => _db.includes(`<div className="card p-4 chart-card ${c}">`))
     && _db.includes('<div className="dash-charts" data-dash-charts="1">') && _db.includes('<div className="dash-charts2" data-dash-charts="2">') && _db.includes('<div className="pt-3 dash-more-charts">')
     && _db.includes('<div className="wall-charts">') && (_db.match(/className="card p-4 chart-card/g) || []).length === 16);
  // NARROWED 16 Oct 2026 (S7): two more observers, the Simulation's map (it opens folded at 0 × 0, like the Today map)
  // and its timeline (it redraws to its own width)
  // NARROWED 22 Oct 2026 (UI fix 6, card 5): one more, the big screen's Today list (it counts the rows that fit whole)
  ok("W5: the Today map and the Routes map watch their own container (the dispatch they relied on is gone); so do the Simulation's map and timeline, and the big screen's Today list",
     // NARROWED 17 Nov 2026 (routes-card-room): two more, both the open route's panel: useBoxWide (two columns from its own
     // width) and the page kept at the panel's top while the panel's reads arrive (until the person scrolls, clicks or types)
     // NARROWED 25 Nov 2026 (the Look-ahead rethink, C1): one more, a Lorry plan row measures each site's name against its
     // block (a block too narrow for its name carries none)
     (src.match(/new ResizeObserver\(/g) || []).length === 9
     && (src.slice(src.indexOf("function LorryPlanRow("), src.indexOf("function LorryPlan(")).match(/new ResizeObserver\(/g) || []).length === 1
     && src.includes("const ro = new ResizeObserver(() => { if(on) go(); });")
     && (src.slice(src.indexOf("function useBoxWide("), src.indexOf("// the one status:")).match(/new ResizeObserver\(/g) || []).length === 1
     && (src.slice(src.indexOf("function DashboardToday("), src.indexOf("function DashboardStockChart(")).match(/new ResizeObserver\(/g) || []).length === 1 && /const ro = typeof ResizeObserver !== "undefined" \? new ResizeObserver\(doResize\) : null;/.test(src)
     && (src.slice(src.indexOf("function SimMap("), src.indexOf("function SimPlayer(")).match(/new ResizeObserver\(/g) || []).length === 2);
  // REVERSED 14 Oct 2026 (D9, the mobile shell): below 768 px there is NO rail (not even icons); the bottom tab bar
  // (PhoneTabs) takes its place. The same one breakpoint; the over-the-page "peek" and its CSS are gone.
  ok("W5 → D9 (14 Oct): below 768 px the rail is not drawn at all; the peek state, its class and its CSS are gone",
     /const NARROW_Q = "\(max-width: 767px\)";/.test(src) && /const railShown = railOpen;/.test(src)
     && /\{!narrow && <aside data-guide="rail" className=\{"rail shrink-0/.test(src)
     && !/railPeek|setRailPeek|rail-peek/.test(src) && !/\.rail\.rail-peek\{/.test(html)
     && /onClick=\{\(\) => setPage\(it\.id\)\}/.test(src));
}

// ---- 13 Oct 2026 (W16, bundle E; D39): the four accents ----------------------------------------------------------
// The series colours of every accent × look are worked out from the <style> exactly as the browser cascades them
// (:root, then the dark block, then the accent's block), and checked with the method the 10 and 11 Oct palettes were
// chosen by (notes/colour-system-1010.md, notes/bundle-e-plan-1013.md): neighbouring series must stay apart for a
// colour-blind reader (Machado 2009 protan/deutan simulation, OKLab distance × 100, at least 8) and for everyone
// (at least 15), and every series must stand 3:1 against the chart's surface. Formulas: OKLab (Ottosson 2020), WCAG 2.
{
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  const blockOf = (sel) => { const i = css.indexOf(sel + "{"); if (i < 0) return null; const j = css.indexOf("}", i); return css.slice(i + sel.length + 1, j); };
  const toks = (b) => { const o = {}; (b || "").replace(/--([a-z0-9-]+):([^;]+);/g, (_, k, v) => { o[k] = v.trim(); }); return o; };
  const ROOT = toks(blockOf(":root")), DARK = toks(blockOf('html[data-theme="dark"]'));
  const acc = (k) => toks(blockOf(`:root:not([data-theme="dark"])[data-accent="${k}"]`));
  // (Blue and Blue shades share one dark block: `html[data-theme="dark"][data-accent="blue"],html[…="blue-shades"]`)
  const DARK_BLUE = 'html[data-theme="dark"][data-accent="blue"],html[data-theme="dark"][data-accent="blue-shades"]';
  const accD = (k) => (k === "blue" || k === "blue-shades") ? toks(blockOf(DARK_BLUE)) : toks(blockOf(`html[data-theme="dark"][data-accent="${k}"]`));
  const eff = (k, dark) => dark ? { ...ROOT, ...DARK, ...(k === "orange" ? {} : accD(k)) } : { ...ROOT, ...(k === "orange" ? {} : acc(k)) };
  // NARROWED 24 Nov 2026 (own look, stage 5): one colour set per look is left (the name "orange" kept for the :root / Dark pair)
  const KEYS = ["orange"];
  const series = (t) => ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"].map(n => t[n].toUpperCase()).filter(c => c !== t["chart-none"].toUpperCase());
  // colour maths
  const lin = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = (h) => { const [r, g, b] = lin(h); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const M = { protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
              deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]] };
  const sim = (h, k) => { const v = lin(h); if (!k) return v; return M[k].map(r => Math.max(0, Math.min(1, r[0] * v[0] + r[1] * v[1] + r[2] * v[2]))); };
  const oklab = (v) => { const l = Math.cbrt(0.4122214708 * v[0] + 0.5363325363 * v[1] + 0.0514459929 * v[2]), m = Math.cbrt(0.2119034982 * v[0] + 0.6806995451 * v[1] + 0.1073969566 * v[2]),
                            s = Math.cbrt(0.0883024619 * v[0] + 0.2817188376 * v[1] + 0.6299787005 * v[2]);
                      return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s]; };
  const dE = (a, b, k) => { const p = oklab(sim(a, k)), q = oklab(sim(b, k)); return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
  // the pairs a reader compares: neighbours in a stack, and 1 against 4 (the cost chart: planned beside the model)
  const worst = (pal) => { let cvd = 1e9, nv = 1e9; const P = []; for (let i = 1; i < pal.length; i++) P.push([i - 1, i]); if (pal.length >= 4) P.push([0, 3]);
    for (const [i, j] of P) { cvd = Math.min(cvd, dE(pal[i], pal[j], "protan"), dE(pal[i], pal[j], "deutan")); nv = Math.min(nv, dE(pal[i], pal[j])); } return { cvd, nv }; };
  // REVERSED 24 Nov 2026 (the own look, Group A, stage 5): the accent picker is gone; no accent block is left in the stylesheet, light or dark
  ok("W16: the ACCENTS block is gone: no [data-accent] block for any of the three alternatives, light or dark, and no ACCENTS-START / -END",
     ["blue", "blue-shades", "orange-shades", "orange"].every(k => !blockOf(`:root:not([data-theme="dark"])[data-accent="${k}"]`) && !blockOf(`html[data-theme="dark"][data-accent="${k}"]`))
     && !blockOf(DARK_BLUE) && !css.includes("[data-accent") && !css.includes("ACCENTS-START") && !css.includes("ACCENTS-END"));
  ok("W16: 🔴 Orange (the default, the user's pick) IS the look before 13 Oct: the same buttons, links and series in both looks",
     series(eff("orange", false)).join(" ") === "#E8590C #0B4EA2 #0D9488 #7C3AED #A07D34" && series(eff("orange", true)).join(" ") === "#E8681E #83A7DA #13A193 #9572EE #B48E3E"   /* NARROWED 24 Nov 2026 (own look, stage 6): series 2 is the sign blue */
     && eff("orange", false).action === "#0B4EA2" && eff("orange", false).navy === "#0B4EA2" && eff("orange", true).action === "#83A7DA");   // NARROWED 24 Nov 2026 (own look, stages 3 and 4): the button is the sign blue too (was #C2410C, Dark #FF8C14)   // NARROWED 24 Nov 2026 (own look, stage 3): the control blue is the sign blue #0B4EA2 (was #2563EB)
  // REVERSED 24 Nov 2026 (the own look, Group A, stage 5): the accent picker is gone; the other accents' series cannot be drawn any more, so every look draws Orange primary's
  ok("W16: Blue primary's swapped series (plan blue, delivered orange) is gone: no accent block reorders the series",
     series(eff("blue", false)).join(" ") === series(eff("orange", false)).join(" ") && series(eff("blue", true)).join(" ") === series(eff("orange", true)).join(" "));
  ok("W16: the shade accents' four-hue series are gone: every look draws Orange primary's five series",
     series(eff("blue-shades", false)).length === 5 && series(eff("orange-shades", false)).join(" ") === series(eff("orange", false)).join(" ")
     && series(eff("blue-shades", true)).join(" ") === series(eff("orange", true)).join(" "));
  for (const k of KEYS) for (const dark of [false, true]) {
    const t = eff(k, dark), pal = series(t), w = worst(pal), surf = dark ? "#1F2024" : "#FFFFFF";
    // NARROWED 2 Dec 2026 (T52): Dark's normal-vision guard 15 -> 14: John's T30 Q2 (30 Nov) put #83A7DA on Dark --chart-2 and series 2 against series 3 measures 14.4; the colour-blind guard stays 8.
    ok(`W16 palette ${k} · ${dark ? "dark" : "light"}: neighbours and the plan–model pair apart for a colour-blind reader (≥ 8) and for everyone (≥ 15, Dark ≥ 14); every series ≥ 3:1 on the surface`,
       w.cvd >= 8 && w.nv >= (dark ? 14 : 15) && pal.every(c => cr(c, surf) >= 3), `cvd ${w.cvd.toFixed(1)} nv ${w.nv.toFixed(1)} min contrast ${Math.min(...pal.map(c => cr(c, surf))).toFixed(2)}`);
  }
  ok("W16: the brief's own shade ramps would FAIL the same check (kept here so a later copy of them is caught)",
     worst(["#1E3A8A", "#2563EB", "#60A5FA", "#93C5FD", "#BFDBFE"]).nv < 15 && cr("#BFDBFE", "#FFFFFF") < 3
     && worst(["#7C2D12", "#C2410C", "#FF8C14", "#FFB55C", "#FFE0B8"]).nv < 15 && cr("#FFE0B8", "#FFFFFF") < 3);
  // the state, the early script, the picker, the charts
  // REVERSED 24 Nov 2026 (the own look, Group A, stage 5): the accent picker is gone; no ACCENTS, ACCENT, applyAccent or useAccent, and nothing reads modus_accent
  ok("W16: ACCENTS, ACCENT, applyAccent and useAccent are gone, and no script reads the stored modus_accent",
     !/\bACCENTS\b/.test(src) && !/\bACCENT\b/.test(src) && !/applyAccent|useAccent/.test(src) && !html.includes("modus_accent"));
  // NARROWED 24 Nov 2026 (own look, stage 5): the <head> script sets the look only; no data-accent anywhere
  ok("W16: 🔴 the remembered look goes on <html> in a plain <head> script, BEFORE the CDN scripts and Babel (no flash of the default); no accent",
     html.indexOf('d.setAttribute("data-theme",') > 0 && html.indexOf('d.setAttribute("data-theme",') < html.indexOf("react.production.min.js")
     && !html.includes("data-accent") && /\/\^\(ink\|light\|dark\)\$\/\.test\(t\|\|""\)\?t:"ink"/.test(html));
  // REVERSED 24 Nov 2026 (the own look, Group A, stage 5): the accent picker is gone; the popover lists the three looks only
  ok("W16: the picker has no Accent group: no <h6>Accent</h6>, no .accent-item (in the markup or the stylesheet), no setAccent; the three looks stay",
     !src.includes("<h6>Accent</h6>") && !src.includes("accent-item") && !html.includes(".accent-item") && !html.includes("accent-sw") && !src.includes("setAccent")
     && src.includes("{THEMES.map(([k, label, sw]) => ("));
  // REVERSED 24 Nov 2026 (the own look, Group A, stage 5): the accent picker is gone; the charts subscribe to the look only
  ok("W16: charts no longer subscribe to an accent (ChartCanvas and the Dashboard read the look only)",
     (src.match(/const \[accent\] = useAccent\(\);/g) || []).length === 0 && !/\baccent, sized\]/.test(src));
  ok("W16 (D39): every multi-series Dashboard chart names its series on the chart from 768 px; stacked segments have a 2 px surface gap",
     /const SERIES_LABELS = \{ id: "seriesLabels", afterDatasetsDraw\(chart, _args, opts\)\{/.test(src)
     && /if\(plugins\.seriesLabels && plugins\.seriesLabels\.on && vw >= 768\)\{/.test(src)
     // NARROWED 25 Nov 2026 (the Dashboard rethink, B)): the three key charts share one line on the working view, a third too narrow for names at
     // the right (the key under each names every series): `keyNamed` gives them the names on the big screen only; Cost keeps them
     // NARROWED 2 Dec 2026 (L4 card T19 · 10, John's Q-F26): Cost over time takes this month's mark too, after its names
     && (src.match(/\.\.\.named, \.\.\.keyMark \}/g) || []).length === 1 && (src.match(/\.\.\.keyNamed, \.\.\.keyMark \}/g) || []).length === 2
     && src.includes("const keyNamed = wall ? named : {};") && /borderWidth: \{ top: 2 \}, borderColor: SURF, borderSkipped: "start"/.test(src)
     // NARROWED 23 Nov 2026 (own look, stage 2): the fallback ink is #1F2024
     && /ctx\.fillStyle = tok\("--ink", "#1F2024"\);/.test(src));
  // REVERSED 24 Nov 2026 (own look, B1 stage 2): the four shapes of the one status rule (design language §2): amber a DIAMOND
  // (was a triangle), red a SQUARE (was a diamond), green a dot; still matched on the token the shape is painted with
  ok("W16 (D39): an amber status is a diamond and a red one a square beside its word — every .chip-st dot, by the token it is painted with",
     /\.chip-st i\[style\*="--gold"\]\{width:9px;height:9px;border-radius:0;margin:0 1px;transform:rotate\(45deg\);\}/.test(html)
     && /\.chip-st i\[style\*="--red"\]\{border-radius:0;\}/.test(html) && !/clip-path:polygon\(50% 0,100% 100%,0 100%\)/.test(html)
     && /\.chip-st i\{width:10px;height:10px;border-radius:50%;/.test(html));
  ok("W16: 🔴 no hard-coded control blue left in the app's markup — only the map's route and place colours (map data, 29 Sep) and the token blocks",
     !/rgba\(37,99,235,\.(1|08)\)", color: "var\(--navy\)"/.test(src) && !/accentColor: "#2563EB" \}\} \/>\n/.test(src.replace('toggleCat("supplies", cat)} style={{ accentColor: "#2563EB" }} />', ""))
     // NARROWED 16 Oct 2026 (S7): the Simulation's lorry dots read their token --sim-lorry, with #2563EB as the fallback
     // (map data: a lorry, in every accent; the token block holds the value)
     && (src.match(/#2563EB/g) || []).length === (src.match(/const ROUTE_COLOR = "#2563EB";|"Port": "#2563EB"|"circle-stroke-color": "#2563EB"|toggleCat\("supplies", cat\)\} style=\{\{ accentColor: "#2563EB" \}\}|dot: "#2563EB"|s1: "#2563EB"|s2: "#2563EB"|btn: "#2563EB"|C2 = tok\("--chart-2", "#2563EB"\)|tok\("--sim-lorry", "#2563EB"\)/g) || []).length);
}

// ---- 14 Oct 2026: the big screen fills the screen in EVERY section (the user: "the screen still don't fill up on
// rotate"; measured on the branch at 1920 × 1080: Today 67 %, Figures 38 %, Stockpiles 37 %, Charts 98 %). TV-dashboard
// practice (Datadog TV mode, Grafana kiosk, Geckoboard, Microsoft's TV guidance): fit without scrolling, hide the
// chrome, split a crowded screen, nothing that needs a hover, a clock. Browser-measured afterwards: 96–99 % at
// 1366 × 768, 1920 × 1080 and 3840 × 2160, nothing cut off (notes/session-1014-big-screen.md).
{
  const _db = (src.match(/function Dashboard\(\{[\s\S]*?\n\}\n/) || [""])[0];
  const _td = (src.match(/function DashboardToday\([\s\S]*?\n\}\n/) || [""])[0];
  const _sc = (src.match(/function DashboardStockChart\([\s\S]*?\n\}\n/) || [""])[0];
  const _pf = (src.match(/function Portal\([\s\S]*?\n\}\n/) || [""])[0];
  ok("BIG SCREEN: Rotate and One section fill (dash-fill) whatever the section; the shown section takes the height left",
     _db.includes('const fill = wall && wallLayout !== "all";') && _db.includes('(fill ? " dash-fill" : "")')
     && /\.dash-wall\.dash-fill>\[data-wall-section\]:not\(\[hidden\]\)\{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;\}/.test(html)
     && /\.dash-wall\.dash-fill>\[data-wall-section\]>\*\{flex:1 1 auto;min-height:0;\}/.test(html));
  ok("BIG SCREEN: the TV type scale is from the screen height (figures ~6 % and width-capped, labels ~1.8 %, never under 13 px); chart text = height ÷ 74",
     /\.dash-wall\.dash-fill \.fig-val\{font-size:clamp\(2rem,min\(6\.4vh,3\.3vw\),8rem\);/.test(html)
     && /\.dash-wall\.dash-fill \.fig-label\{font-size:clamp\(13px,1\.8vh,30px\);/.test(html)
     && _db.includes("const tf = { size: wall ? Math.max(13, Math.min(30, Math.round(winH / 74))) : 11 };")
     && _db.includes("const named = { seriesLabels: { on: true, size: tf.size } };"));
  ok("BIG SCREEN: Figures is a 2 × 2 grid of tiles; a tile with five figures takes three columns so none is cut off",
     _db.includes('<div className={fill ? "wall-figs" : "grid md:grid-cols-2 xl:grid-cols-4 gap-3"} data-wall-figures="1">')
     && /\.dash-wall\.dash-fill \.wall-figs\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\);grid-auto-rows:minmax\(0,1fr\);/.test(html)
     && /\.wall-figs>\.card>\.grid:has\(>:nth-child\(5\)\)\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\);\}/.test(html));
  ok("BIG SCREEN: Today's figures go 2 × 2, its lines take the rest of the card (never a scrollbar on a TV), the map the whole right column",
     _td.includes('(fill ? " today-figs" : " xl:grid-cols-4")') && _td.includes("today-lines") && _td.includes('lg:col-span-3 today-map')
     && _td.includes("flush fill={fill} />") && /\.dash-wall\.dash-fill \.today-lines\{max-height:none !important;overflow:hidden;\}/.test(html)
     && src.includes('<div ref={mapDiv} style={fill ? { flex: "1 1 auto", minHeight: 0 } : { height: height || 380 }} />'));
  // REVERSED 27 Oct 2026 (stockpile forecast, D10 a): the big screen shows the same weekly LINE chart filled; the message in
  // big type says which stockpile goes over and when (no hover on a TV), the text follows the screen's height
  ok("BIG SCREEN: the stockpile chart takes its card, and its message says which stockpile goes over and when (no hover on a TV)",
     _sc.includes('{withCap.length ? (fill ? <ChartCanvas config={cfg} size="fill" title="Stockpile capacity, % full by week" /> : <ChartCanvas config={cfg} title="Stockpile capacity, % full by week" />)')
     && _sc.includes('<span className={fill ? "ch-val kpi-num" : "text-lg font-bold"} style={msgStyle}>{msg.text}</span>') && _sc.includes("plugins: [capLine] };")
     && _sc.includes("const fs = wall ? sf : 11;")
     && /\.chart-box\.is-fill\{height:100%;min-height:0;\}/.test(html));
  ok("BIG SCREEN: eight charts no longer share one screen — Charts has the four a planner reads first, More charts (5th, added last) the other four, each 2 × 2",
     (_db.match(/<div className="wall-charts">/g) || []).length === 2 && /\{ key: "more",   title: "More charts" \}/.test(src)
     && /@media \(min-width:1024px\)\{\.wall-charts\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\);\}\}/.test(html)
     && _db.includes('[["all", "All sections"], ["rotate", "Rotate"], ["single", "One section"]]') && !_db.includes('"All four"'));
  ok("BIG SCREEN: the rotation shows a line that fills over the section's time and names the next one; no motion when reduced motion is asked for",
     // NARROWED 17 Oct 2026: the line fills over THIS section's time (dwellNow: the Simulation's whole day, else the setting)
     _db.includes('<i key={wallSection + "-" + dwellNow} style={{ animationDuration: dwellNow + "s" }}></i>')
     && _db.includes("next: {DASH_SECTIONS[(wallSection + 1) % DASH_SECTIONS.length].title}")
     && /@media \(prefers-reduced-motion:reduce\)\{\.dash-rot>i\{animation:none;/.test(html));
  ok("BIG SCREEN: the page header folds into the bar (range, updated, a clock, Exit); no tour and no menu over the TV",
     _db.includes("{!fill && <PageHeader") && _db.includes('<span className="dash-clock" data-wall-clock="1">{hhmm(clock)}</span>')
     && _db.includes('{fill && <button type="button" className="dash-wallbar-btn" onClick={toggleWall} title="Back to the working view (Esc)">Exit</button>}')
     && _pf.includes('(wallOn && page === "dashboard" ? " hidden" : "")') && _pf.includes('!(page === "dashboard" && wallOn) && <Guide'));
  ok("BIG SCREEN: on a TV nothing asks for a click — Top routes drops 'click a bar to focus' there",
     _db.includes('{!wall && <span className="text-slate-400 font-normal">· click a bar to focus</span>}'));
}

// ---- 14 Oct 2026 (the user: "rather than having huge charts, size charts and KPIs appropriately; do a design UI and UX
// quality check"). Found: charts stretched to fill with no message; four months as 180 px slabs; the carbon line's axis at
// 370 (a 10 % dip looked like a cliff); "1,000,000" ticks. Now: a headline over each big-screen chart, bars capped,
// axes from zero, compact ticks. Measured: fattest bar 68 px at 1080p (was ~180), every value axis min 0.
{
  const _db = (src.match(/function Dashboard\(\{[\s\S]*?\n\}\n/) || [""])[0];
  const _sc = (src.match(/function DashboardStockChart\([\s\S]*?\n\}\n/) || [""])[0];
  const _wall = _db.slice(_db.indexOf('<div className="wall-charts">'));
  ok("DESIGN: every big-screen chart opens with its message (a ChartHead), only on a filled screen — eight charts, eight headlines",
     (_wall.match(/\{fill && <ChartHead /g) || []).length === 8 && /const ChartHead = \(\{ value, label, note, tone \}\) => \(/.test(_db)
     && ["demandCfg", "progressCfg", "costCfg", "topCfg", "tripsCfg", "fleetCfg", "co2Cfg", "splitCfg"].every(k => new RegExp("<ChartHead [^\\n]*\\n\\s*<ChartCanvas config=\\{" + k + "\\}").test(_wall))
     && !_db.slice(0, _db.indexOf('<div className="wall-charts">')).includes("<ChartHead "));
  ok("DESIGN: the headlines say what the number is measured against (delivered of plan, planned vs the model, share of tonnes, per tonne)",
     // NARROWED 25 Nov 2026 (the Dashboard rethink A1; John: "Yes, complete week"): both sides to the cut week, named
     _wall.includes('label="of the plan delivered"') && _wall.includes('`${bigNum(K.actualToCut)} t reported of ${bigNum(K.plannedToDate)} t planned to ${K.cutWords}`')
     && _wall.includes('"the fair-price model"') && _wall.includes("% of the tonnes in view`") && _wall.includes("kg for each tonne moved`"));
  // REVERSED 27 Oct 2026 (stockpile forecast, D10 a): the stockpile screen opens with the first one to go over in the next 8
  // weeks (red) or run out (amber), else "None over in the next 8 weeks", and how many more; the places with no capacity by name
  ok("DESIGN: the stockpile screen opens with the first stockpile to go over (red) or run out (amber) in the next 8 weeks, or none, and names the places with no capacity",
     _sc.includes('const msgStyle = msg.tone === "bad" ? { color: "var(--bad-text)" } : msg.tone === "warn" ? { color: "var(--warn-text)" } : undefined;')
     && _sc.includes("` · ${msg.hits.length - 1} more in the next 8 weeks`") && _sc.includes("stock with no capacity: {noCap.map(sp => sp.name).join(\", \")}."));
  ok("DESIGN: every chart's value axis starts at zero, with compact ticks, and a bar is capped at 4.5 × its text (fitChartConfig)",
     /if\(vax\.beginAtZero == null && vax\.min == null\) vax\.beginAtZero = true;/.test(src) && /if\(!vt\.callback\) vt\.callback = compactTick;/.test(src)
     && /o\.datasets = \{ \.\.\.\(o\.datasets \|\| \{\}\), bar: \{ maxBarThickness: Math\.round\(fsz \* 4\.5\)/.test(src)
     && /const compactTick = \(v\) => \{/.test(src));
  ok("DESIGN: the headline type is from the screen height (number ~5 %, label 2 %, note 1.6 %), the label spaced from the number",
     /\.chart-head \.ch-val\{font-weight:700;color:var\(--navy-deep\);font-size:clamp\(1\.6rem,min\(5\.2vh,2\.7vw\),6\.5rem\);/.test(html)
     && /\.chart-head \.ch-lbl\{[^}]*margin-left:\.45em;\}/.test(html));
  ok("DESIGN: series names at a chart's end keep 20 characters (were cut at 15: 'Large aggregat…'), with room for them",
     src.includes('if(String(ds.label || "").length > 20) return;') && src.includes("const t = m.label;") && /const SERIES_LABEL_PAD = 136;/.test(src));
}

// ---- 14 Oct 2026 (the user: "gate arrivals should be a chart, measuring arrivals against capacity"): a bullet chart,
// one row a gate, the fullest first. Capacity = the shift's minutes ÷ the check-in minutes a lorry, SENT BY THE SERVER
// (capacity_per_day, capacity_pct; test_gate_arrivals pins the arithmetic and that it agrees with the red flag).
{
  const _ga = (src.match(/function GateArrivalsPanel\([\s\S]*?\n\}\n/) || [""])[0];
  // REVERSED 24 Nov 2026 (the Dashboard rethink, A2; John: "a gauge for each gate", version c): the bullet chart became a dial
  // a gate. Each of the five checks below is the old one turned round: what it held, and what holds now.
  ok("GATE CHART: REVERSED 24 Nov 2026 — dials, not a chart: one a gate (fullest first, the same order), above the table, which folds under 'All N gates' / 'Gate by gate'",
     !_ga.includes('data-ga-chart="1"') && !_ga.includes("<ChartCanvas config={gaCfg}") && !src.includes("const gaCfg =")
     && _ga.includes('<div className="ga-chart" data-ga-dials="1">') && _ga.includes("{shown.map(r => <GaDial key={r.g.gate_id} r={r} name={dialName(r)} />)}")
     && _ga.indexOf('data-ga-dials="1"') < _ga.indexOf('data-rd-table="gates"')
     && _ga.includes("<details className=\"ga-more\" data-ga-table=\"1\"><summary>{shown.length < gates.length ? `All ${gates.length} gates` : \"Gate by gate\"}: the gap, the check-in time, each {TEAM().toLowerCase()}'s lorries</summary>")
     && _ga.includes("((b.pct == null ? -1 : b.pct) - (a.pct == null ? -1 : a.pct)) || (b.g.arrivals_per_day - a.g.arrivals_per_day)"));
  ok("GATE CHART: REVERSED 24 Nov 2026 — a half ring to 125 % of the gate's OWN capacity, a dashed mark at GA_NEAR and a solid one at capacity; no track to a shared scale",
     !src.includes('const capMarks = { id: "gaCapMarks"') && !src.includes('{ label: "Capacity a day"')
     && src.includes("const GA_DIAL_TOP = 125;") && src.includes("const GA_DIALS = 6;")
     && src.includes('{r.cap != null && <line className="ga-d-near" {...gaDialTick(GA_NEAR)} />}') && src.includes('{r.cap != null && <line className="ga-d-cap" {...gaDialTick(100)} />}')
     && src.includes('<path className="ga-d-track" d={gaDialArc(GA_DIAL_TOP)} />') && src.includes('{r.pct != null && <path className="ga-d-arc" d={gaDialArc(r.pct)} />}'));
  ok("GATE CHART: 🔴 the browser draws the server's share and flag — the panel divides nothing; the arc's tone is the server's flag; no gate shows past the server's own",
     _ga.includes(".map(g => ({ g, cap: g.capacity_per_day, pct: g.capacity_pct, over: g.flag === \"red\", near: g.flag === \"amber\" }))")
     && !/gaCapacity|shift_hours \* 60|\* *60|\/ *60|GA_NEAR *\/|\/ *100/.test(_ga)
     && src.includes('const gaDialTone = (r) => r.cap == null ? "none" : r.over ? "bad" : r.near ? "warn" : "ok";')
     && _ga.includes("const shown = rowsC.filter((r, i) => i < GA_DIALS || r.over || r.near);"));
  ok("GATE CHART: every dial says its figure in words (no hover on a TV or a print): the share, 'N a day of C', and a word only where a gate is not fine",
     src.includes('{r.pct == null ? "—" : `${r.pct} %`}') && src.includes('{gaN1(r.g.arrivals_per_day)} a day{r.cap == null ? "" : ` of ${grp(r.cap)}`}')
     && src.includes("{word && <RowStatus word={word} tone={tone} />}")
     && _ga.includes('const verdict = nOverG ? `${nOverG} gate${nOverG === 1 ? "" : "s"} over capacity` : nNearG ? `${nNearG} gate${nNearG === 1 ? "" : "s"} near capacity: queue likely` : "Every gate within its capacity";')
     && _ga.includes('<span className="ga-head-v" data-ga-verdict={vTone}><RowStatus word={verdict} tone={vTone} /></span>'));
  ok("GATE CHART: REVERSED 24 Nov 2026 — the five-part key went; ONE key line names the two marks; how capacity is worked out stays in the \"i\" and the fold",
     !src.includes('<i className="ga-key-bar"></i>planned arrivals a day') && !src.includes("capacity: the open hours ÷ the check-in time a lorry")
     && !src.includes('<i className="ga-key-gold"></i>') && !src.includes("more than it can check in <i") && !/\.ga-key-(bar|track|red|gold|none)\{/.test(html)
     && _ga.includes('<div className="ga-key"><span><i className="ga-key-near" aria-hidden="true"></i>{GA_NEAR} %: queue likely</span><span><i className="ga-key-cap" aria-hidden="true"></i>capacity</span></div>')
     && src.includes("Capacity = open minutes (less shut times and peak bands) ÷ check-in minutes a lorry. Averages, no peak hour.")
     && !_ga.includes("h shift") && !_ga.includes("ga.shift_hours")
     && _ga.includes('<RdItem t="Open">') && _ga.includes('<RdItem t="Check-in" >'));
}

// ---- 14 Oct 2026 (bundle G, W7 + W8): CLP monitoring and the CLP data fields, source level ---------------
{
  const _cs = src.indexOf("// ---- 14 Oct 2026 (bundle G, W7): CLP monitoring ----"), _ce = src.indexOf("function BulletinMenu({ months }){");
  const clpc = _cs > 0 && _ce > _cs ? src.slice(_cs, _ce) : "";
  ok("CLP: one block before BulletinMenu holds the section, its cards and its five chart builders",
     clpc.length > 4000 && ["function ClpCard(", "function clpBulletCfg(", "function clpShareCfg(", "function clpCouncilCfg(", "function clpCarbonCfg(",
       "function clpTripsCfg(", "function ClpUncapped(", "function ClpMonitoring({ months, initial })"].every(f => clpc.includes(f)));   // the D-F6 CLP_FOLD memory sits just above ClpMonitoring
  ok("⭐ CLP: read on FIRST OPEN only: the effect waits for open, GETs /api/clp/monitoring?month=N, keyed on open and the month",
     clpc.includes("if(!open) return;") && clpc.includes("fetch(`${API}/clp/monitoring?month=${month}`)") && clpc.includes("}, [open, month]);")
     // NARROWED 14 Oct 2026 (W10, the same session): a second fetch, the CLP pack, on a button press only
     && clpc.includes('onToggle={e => setOpen(e.currentTarget.open)}') && (clpc.match(/fetch\(/g) || []).length === 2
     && clpc.includes("const r = await fetch(`${API}/clp/pack.${ext}?month=${month}`);"));
  // NARROWED 22 Oct 2026 (claude/error-words): the prefix ends in a full stop and the why is errSay's sentence
  ok("⭐ W10: the section offers the CLP pack for its month, PDF and XLSX; the file name is the reply's own; a failure is said in words",
     clpc.includes('onClick={() => pack("pdf")}') && clpc.includes('onClick={() => pack("xlsx")}')
     && clpc.includes('const m = cd.match(/filename="([^"]+)"/);') && clpc.includes('setPackErr(errSay("The CLP pack could not be made.", e));')
     && clpc.includes('{packErr && <div className="ct-line" role="alert" data-clp-pack-error="1">{packErr}</div>}'));
  ok("⭐ CLP: the Dashboard mounts it once, folded, after More charts and before Stockpile capacity",
     (src.match(/<ClpMonitoring months=\{months\} initial=\{initialClp\} \/>/g) || []).length === 1
     && src.indexOf("<ClpMonitoring") > src.indexOf("<summary>More charts: trips") && src.indexOf("<ClpMonitoring") < src.indexOf("<summary>Stockpile capacity</summary>"));
  ok("🔴 CLP: the browser divides nothing — no division, ceil or rounding of a figure; it draws the server's fields",
     // (the one division left is drawing, not a figure: half a bar's height in pixels for the cap marker)
     clpc.includes("const half = (el.height || 16) / 2 + 5")
     && !/[\w)\]]\s*\/\s*[\w(]/.test(clpc.replace("(el.height || 16) / 2", "").replace(/<\/?[A-Za-z][^>]*>/g, "").replace(/\/\/[^\n]*/g, "").replace(/"[^"\n]*"|`[^`\n]*`/g, '""'))
     && !/Math\.(ceil|round|floor)/.test(clpc));
  ok("CLP: an empty chart is an EmptyState carrying the server's missing sentence; a set one its headline, how it is worked out and its source",
     clpc.includes('{c.state !== "set" ? <EmptyState kind="none" title="Not enough to draw this yet" body={c.missing} /> : <>')
     && clpc.includes('<details className="clp-how"><summary>How it is worked out</summary><p>{c.basis}</p></details>') && clpc.includes("Source: {c.source}"));
  // NARROWED 11 Nov 2026 (card 4, John's yes): eight — the planned and recorded tonnes' own box joins them
  ok("CLP: each card carries its own literal info box (eight) and the section one",
     ["clp.recorded_tonnes", "clp.route_caps", "clp.site_caps", "clp.vehicle_types", "clp.euro_class", "clp.councils", "clp.carbon_rate", "clp.trips_avoided", "dash.clp"]
       .every(id => clpc.includes(`<InfoTip id="${id}" />`)));
  // ---- 11 Nov 2026 (card 4 of the CLP-before-Friday mockup, John's yes "First"): planned and recorded tonnes
  {
    const grid = clpc.slice(clpc.indexOf('<div className="clp-grid">'));
    const infoAt = src.indexOf('"clp.recorded_tonnes": {');
    const infoTxt = infoAt > 0 ? (src.slice(infoAt, src.indexOf("\n", src.indexOf("text:", infoAt))).match(/text: "([^"]*)"/) || [])[1] || "" : "";
    ok("⭐ CLP card 4: the planned and recorded tonnes card is the FIRST card in the grid, with its own info box",
       grid.indexOf("<ClpCard c={C.recorded_tonnes}") > 0 && grid.indexOf("<ClpCard c={C.recorded_tonnes}") === grid.indexOf("<ClpCard ")
       && grid.includes('<ClpCard c={C.recorded_tonnes} info={<InfoTip id="clp.recorded_tonnes" />} wide>')
       && grid.includes("<ChartCanvas config={clpRecordedCfg(C.recorded_tonnes)} title={C.recorded_tonnes.title} />"));
    // 11 Nov 2026 (7a): the part month's axis label ("Nov 2026 (to 8 Nov)", 19 characters) was cut by CHART_LABEL_MAX (18)
    const recCfg = src.slice(src.indexOf("function clpRecordedCfg("), src.indexOf("function ClpUncapped("));
    ok("🔴 CLP card 4 (7a): a part month's axis label is drawn on two lines (month, then '(to <date>)'), never cut",
       recCfg.length > 200 && recCfg.includes('const i = r.part_to ? r.label.indexOf(" (to ") : -1;')
       && recCfg.includes("[cutLabel(r.label.slice(0, i)), cutLabel(r.label.slice(i + 1))]"));
    ok("⭐ CLP card 4: its info box says what planned and recorded mean in at most 30 words (FR1), and a month not typed is not zero",
       infoTxt.split(/\s+/).filter(Boolean).length <= 30 && infoTxt.includes("Recorded: tonnes typed on Look-ahead → Last week")   /* NARROWED 30 Nov 2026 (G1 card A20): the tab is Last week */
       && infoTxt.includes("not recorded, not zero"), `${infoTxt.split(/\s+/).filter(Boolean).length} words: ${infoTxt}`);
    ok("🔴 CLP card 4: a month nobody typed draws NO recorded bar (null), never a 0; planned light, recorded the accent",
       clpc.includes('{ label: "Recorded", data: m.map(r => r.recorded_t == null ? null : r.recorded_t), backgroundColor: C1, borderWidth: 0 }')
       && clpc.includes('{ label: "Planned", data: m.map(r => r.planned_t), backgroundColor: C1S, borderColor: C1, borderWidth: 1 }')
       && !/recorded_t\s*\|\|\s*0/.test(clpc) && clpc.includes('it.raw == null ? "not recorded"'));
    // NARROWED 11 Nov 2026 (D-F8, John: "do it now"): the recorded line is its own note line under the scope + limit line
    ok("CLP card 4: the recorded line is said after the limit, only when the reply carries one; the limit stays as it was",
       clpc.includes('<div className="ct-note">{data.scope_line} {data.limit}</div>')
       && clpc.includes('{data.recorded_line && <div className="ct-note" data-clp-recorded="1">{data.recorded_line}</div>}')
       && clpc.indexOf('{data.scope_line} {data.limit}</div>') < clpc.indexOf('data-clp-recorded="1"'));
  }
  ok("🔴 CLP colours are tokens only: the chart slots, the status red, the none grey, ink for a cap or target; Not typed is grey",
     !/#[0-9A-Fa-f]{6}\b(?!")/.test(clpc.replace(/tok\("[^"]+", "#[0-9A-Fa-f]{6}"\)/g, "")) && clpc.includes('s.group === CLP_NOT_TYPED ? tok("--chart-none", "#A8A29E") : colorOf(slot++)')
     && clpc.includes('const CLP_NOT_TYPED = "Not typed";'));
  ok("CLP: per load is drawn without a target line; the target shared out per tonne is a dashed ink line",
     clpc.includes('if(per === "tonne" && c.target_kg_per_tonne != null) ds.push({ label: "The target, shared out", data: m.map(() => c.target_kg_per_tonne), borderColor: INK, borderDash: [6, 4]')
     && !clpc.includes("target_kg_per_load"));
  ok("CLP: every bullet row says its figure in words (no hover on a print or a TV): 'N word · P % of C' and 'over the cap'",
     // NARROWED 14 Oct 2026 (seen at 1366 px: one long line ran off the card): two short lines in a column right of the plot
     clpc.includes('ctx.fillText(`${clpN1(r[valKey])} ${word}`, A.right + 12, el.y - 7);')
     && clpc.includes('ctx.fillText(`${r.pct} % of ${grp(r.cap)}` + (r.over ? " · over the cap" : ""), A.right + 12, el.y + 8);'));
  // W17: the Look-ahead's gates this week, and the rail's two codes
  // NARROWED 10 Nov 2026 (wave 3, item 33): the component takes initialOpen (the render harness opens every row)
  // NARROWED 30 Nov 2026 (G1 card A14): it also takes team (a team's heading says all teams' lorries)
  ok("⭐ W17: GatesWeek draws the page's gates_week (no read of its own), after the grid and before the map",
     src.includes("function GatesWeek({ gw, initialOpen, team }){") && src.includes("{lines.length > 0 && <GatesWeek gw={page && page.gates_week} team={!!(page && page.commit && page.commit.team_only)} />}")
     && src.indexOf("<GatesWeek gw=") < src.indexOf("<CommitMap meta={meta} bucket={bucket} tick={tick} lines={lines} />")
     && !src.slice(src.indexOf("function GatesWeek({ gw, initialOpen, team }){"), src.indexOf("// the status pill column between the line and the days")).includes("fetch("));
  ok("W17: each day is the server's: red past capacity, gold from 85 %, a capacity step line and a dashed 85 % line; words via RowStatus",
     src.includes('backgroundColor: g.days.map(d => d.flag === "red" ? RED : d.flag === "amber" ? GOLD : (g.capacity_per_day == null ? NONE : C1)) }];')
     && src.includes('stepped: "middle", order: 1 });') && src.includes("data: g.days.map(d => d.open ? g.near_per_day : 0), borderColor: GOLD, borderWidth: 1.5, borderDash: [4, 3]")
     && src.includes('<RowStatus word={`${d.day}: ${d.status_word}${d.pct != null ? ` (${d.pct} %)` : d.open ? "" : " (closed)"}`} tone={d.flag === "red" ? "bad" : "warn"} />'));
  // NARROWED 9 Nov 2026 (v2.1 task 2.1-1): the tone goes on with TRAFFIC_NEAR (amber)
  // NARROWED 10 Nov 2026 (wave 3, finding 5): ... and SHORTAGE (amber: a shortfall past the share is a warning)
  // NARROWED 30 Nov 2026 (G1 card A15): laTone goes on after SHORTAGE with the two bookkeeping flags (amber); its tail is pinned by (A15)
  ok("⭐ W17: the rail names GATE OVER CAPACITY / GATE NEAR CAPACITY (as the exports do); near is a gold warning, over red",
     // NARROWED 22 Oct 2026 (abnormal loads, phase 2): the rail's table goes on with the four abnormal-load words after GATE NEAR CAPACITY
     // NARROWED 28 Oct 2026 (task 0c): both tables go on with NO_WAY_ROUND after the last entry
     // NARROWED 29 Oct 2026 (task 3a): the tone goes on with the pour's three warnings
     // NARROWED 10 Nov 2026 (wave 2, card 12): the words in sentence case (the XLSX keeps its capitals); the rail's flag is the one
     // status chip, RowStatus with laTone's tone (its own icon shape: a gold square for a warning, a red circle otherwise)
     src.includes('GATE_OVER: "Gate over capacity", GATE_NEAR: "Gate near capacity",') && src.includes('NOTICE_DUE: "Notice due", NOTICE_LATE: "Notice late", SO_LEAD_TIME: "SO lead time", AIL_ROAD_LIMIT: "AIL road limit",')
     // NARROWED 27 Oct 2026 (stockpile forecast, D7): the grid's table and the tone go on with STOCKPILE SOON / EMPTY (amber)
     && src.includes('GATE_OVER: "Gate over", GATE_NEAR: "Gate near", STOCKPILE_SOON: "Stockpile soon", STOCKPILE_EMPTY: "Stockpile empty",')
     && src.includes('const laTone = (code) => (code === "UNBAKED" || code === "RESTRICTION" || code === "GATE_NEAR" || code === "NOTICE_DUE"\n                          || code === "STOCKPILE_SOON" || code === "STOCKPILE_EMPTY"\n                          // 29 Oct 2026 (task 3a): a pour\'s warnings; COLD JOINT and TRANSIT stay red\n                          || code === "POUR_SHORT" || code === "POUR_BAND" || code === "POUR_OVER_PLAN"\n                          // 9 Nov 2026 (2.1-1): a traffic limit near (90 %) is amber; over stays red\n                          || code === "TRAFFIC_NEAR"\n                          // 10 Nov 2026 (UI critique finding 5): a line short last week is a warning, not an alarm\n                          || code === "SHORTAGE"\n')
     // NARROWED 25 Nov 2026 (task A): the flags line takes the rail's word and tone a KIND of flag at a time
     && src.includes("k = { code: f.code, word: flagWord(f), tone: laTone(f.code), days: new Set(), undated: false, sites: [] };")
     && src.includes("<RowStatus word={k.word + ")
     && /"GATE_OVER": "GATE OVER CAPACITY", "GATE_NEAR": "GATE NEAR CAPACITY"/.test(fs.readFileSync(path.join(ROOT, "backend", "export.py"), "utf8")));
  // W8: the data fields
  ok("⭐ W8: the location form carries the CLP cap (lorry visits a day), sends null for blank, never 0",
     src.includes('data-clp-cap-field="1"') && src.includes('aria-label="CLP cap: lorry visits a day"')
     && src.includes('clp_cap_per_day: (f.clp_cap_per_day === "" || f.clp_cap_per_day == null) ? null : +f.clp_cap_per_day,')
     && src.includes('clp_cap_per_day: p.clp_cap_per_day == null ? "" : p.clp_cap_per_day'));
  ok("⭐ W17: the gate form carries open hours (two time boxes) and seven day boxes; every day ticked is sent as blank (the shift, every day)",
     src.includes('data-gate-hours-form="1"') && src.includes('aria-label="Open from"') && src.includes('aria-label="Open to"')
     && src.includes('return { ...g, open_days: v === "1111111" ? "" : v };') && src.includes('open_from: gateForm.open_from || "", open_to: gateForm.open_to || "", open_days: gateForm.open_days || "",')
     && src.includes('const GATE_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];'));
  const _cfgPy = fs.readFileSync(path.join(ROOT, "backend", "config.py"), "utf8"), _ghPy = fs.readFileSync(path.join(ROOT, "backend", "gate_hours.py"), "utf8");
  ok("🔴 W8: the Euro classes, the peak-band cap and placeholder and the 85 % step are held equal to the backend",
     /EURO_CLASSES = \("Euro IV", "Euro V", "Euro VI", "Zero emission"\)/.test(_cfgPy) && src.includes('const EURO_CLASSES = ["Euro IV", "Euro V", "Euro VI", "Zero emission"];')
     && /MAX_PEAK_BANDS = 4\b/.test(_ghPy) && src.includes("const PEAK_BANDS_MAX = 4;")
     && /PEAK_PLACEHOLDER = \[\{"from": "07:00", "to": "10:00"\}, \{"from": "16:00", "to": "19:00"\}\]/.test(_ghPy)
     && src.includes('const PEAK_BANDS_PLACEHOLDER = [{ from: "07:00", to: "10:00" }, { from: "16:00", to: "19:00" }];')
     && /NEAR_PCT = 85\b/.test(_ghPy) && src.includes("const GA_NEAR = 85;"));
  ok("W8: Config → Vehicles has a Euro class column ('not typed' deletes the key); Config → Planning the no-delivery peak bands, at most four",
     src.includes('"Unload min", "Euro class", "Planning"]') && src.includes('data-cfg-euro={k}') && src.includes("else delete d.vehicles[k].euro_class;")
     && src.includes('data-cfg="peak-bands"') && src.includes("No-delivery peak bands (from the CLP)") && src.includes("((doc.planning || {}).peak_bands || []).length < PEAK_BANDS_MAX")
     && src.includes("Each gate's daily capacity loses them. At most {PEAK_BANDS_MAX}.") && !src.includes("Wayscope holds no arrival times, so it cannot check"));   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): shorter

  // ---- 17 Oct 2026 (the user: gate times and "planned close times throughout the day"; default 08:00-17:00) ----------
  ok("⭐ the shut-time cap and example and the default gate hours are held equal to the backend (gate_hours.py)",
     /MAX_SHUT_WINDOWS = 4\b/.test(_ghPy) && src.includes("const GATE_SHUT_MAX = 4;")
     && /SHUT_PLACEHOLDER = \[\{"from": "08:30", "to": "09:15"\}, \{"from": "15:00", "to": "15:45"\}\]/.test(_ghPy)
     && src.includes('const GATE_SHUT_PLACEHOLDER = [{ from: "08:30", to: "09:15" }, { from: "15:00", to: "15:45" }];')
     && /DEFAULT_GATE_HOURS = \{"from": "08:00", "to": "17:00"\}/.test(_ghPy) && src.includes('const GATE_DEFAULT_HOURS = { from: "08:00", to: "17:00" };'));
  ok("⭐ the gate form: 'Shut during the day (optional)', a from and a to a row with names, Add a shut time up to the cap, Remove",
     src.includes('data-gate-shut-form="1"') && src.includes("Shut during the day (optional)")
     && src.includes("aria-label={`Shut time ${i + 1} from`}") && src.includes("aria-label={`Shut time ${i + 1} to`}")
     && src.includes("(gateForm.shut_windows || []).length < GATE_SHUT_MAX") && src.includes(">Add a shut time</button>")
     && src.includes("shut_windows: g.shut_windows.filter((_, j) => j !== i)"));
  ok("⭐ the gate's shut times are loaded on edit, start empty on a new gate, and sent with a blank row dropped ([] clears them)",
     src.includes('access_zone_id: "", shut_windows: [] });')
     && src.includes("shut_windows: (g.shut_windows || []).map(w => ({ from: w.from, to: w.to })) });")
     && src.includes("shut_windows: (gateForm.shut_windows || []).filter(w => w.from || w.to),"));
  ok("the gate list names a gate's shut times beside its hours", src.includes("data-gate-shut={g.id}") && src.includes("shut {gateBandWords(g.shut_windows)}</span>"));
  ok("⭐ Config → Planning: 'Default gate hours', two named time boxes showing 08:00–17:00 until changed; back to the default deletes the key",
     src.includes('data-cfg="default-gate-hours"') && src.includes("<label>Default gate hours</label>")
     && src.includes("aria-label={`Default gate hours ${k}`}")
     && src.includes("value={((doc.planning || {}).default_gate_hours || GATE_DEFAULT_HOURS)[k] || \"\"}")
     // NARROWED 17 Oct 2026 (the review): clearing ONE box keeps the other half; only both blank or the default deletes it
     && src.includes("if((!v.from && !v.to) || (v.from === GATE_DEFAULT_HOURS.from && v.to === GATE_DEFAULT_HOURS.to)) delete d.planning.default_gate_hours;")
     && !src.includes("if(!e.target.value || (v.from === GATE_DEFAULT_HOURS.from"));
  ok("🔴 the lorry shift no longer stands in for a gate anywhere on a screen: no 'stood in', no stand_in, no 'h shift stands in'",
     !src.includes('open_basis === "stood_in"') && !src.includes("D.stand_in") && !src.includes("stands in at")
     && !src.includes("(stood in") && !src.includes("Blank hours use the scheme's shift") && !src.includes("open_basis === \"shift\""));
  const _h1 = '<div className="hint">For gates with no hours of their own (Data → Locations)';   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): the hint is one line
  const _gNew = [src.slice(src.indexOf(_h1), src.indexOf("</div>", src.indexOf(_h1))),
                 // NARROWED 22 Oct 2026 (UI fix 7, fewer words): the Locations gate-hours hint is two lines now
                 src.slice(src.indexOf("Blank hours = the default on Config"), src.indexOf("never blocked.", src.indexOf("Blank hours = the default on Config")))];
  ok("🔴 the new words pass the word rule (no server, endpoint, token, geometry, bake, JSON) and say lorry, never truck",
     _gNew.every(t => t.length > 100 && !/\b(servers?|endpoints?|tokens?|geometry|bak\w*|JSON|trucks?)\b/i.test(t)), JSON.stringify(_gNew.map(t => t.length)));
  ok("the Simulation and the big screen say the default gate hours and the shut times, from the reply",
     src.includes("open {D.default_hours.from}–{D.default_hours.to}, the default gate hours.")
     && src.includes("(the default: no open hours typed)`") && src.includes('", their shut times taken off"')
     // NARROWED 17 Oct 2026 (the review): the noun, the check-in condition and a typed pour
     && src.includes("data-sim-shut={g.gate_id}") && src.includes("No lorry arrives before its gate opens; one that arrives while it is shut waits.")   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): the i box is four short sentences
     && !src.includes("a pour you type can bring mixers then, and the notes say how many"));
  ok("🔴 the review: each shut time's Remove is named for its row and has a 24 px hit area; the rows are one named group",
     src.includes("aria-label={`Remove shut time ${i + 1}`}") && src.includes('<button type="button" className="row-x" aria-label={`Remove shut time ${i + 1}`} title="Remove"')   // NARROWED 27 Oct 2026: a named 26 px "×"
     && src.includes('<div role="group" aria-labelledby="gate-shut-h">') && src.includes('id="gate-shut-h">Shut during the day (optional)</div>'));
  ok("⭐ the review: a gate left no open time says so on the chart's tooltip and the week's card, never 'no check-in time typed'",
     // NARROWED 24 Nov 2026 (Dashboard rethink A2, gate dials): the chart's tooltip went with the chart; the dial's word says it
     src.includes('const gaDialWord = (r) => r.cap == null ? (r.g.no_open_time ? "No open time" : "No check-in time typed")')
     && !src.includes('"No open time: the bands and shut times cover its hours"')
     && src.includes(`g.no_open_time ? "No open time: the no-delivery bands and this gate's shut times cover all its hours."`));
  ok("the Config hint is a sentence and says a change that strands a gate is refused, naming it",
     src.includes(_h1 + ". Take them from the noise consent or planning conditions.</div>")   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): the refusal names the gate on Save; the hint no longer says so
     && !src.includes("A change that would leave a gate's shut times outside its hours, or the gate no open time, is refused and names the gate."));
}

// ---- 14 Oct 2026 (D9 + D14, the mobile shell; notes/session-1014-mobile-shell.md) ----------------------------------------
// Below 768 px (one breakpoint, D9) the rail gives way to a bottom tab bar of four in the tenant's words; on a phone the
// Dashboard, the Look-ahead and the Route map show (D9), everything else is the "Open on a desktop to edit this" card;
// nothing on a phone writes (D9: read-only first) — the write controls are NOT RENDERED there, never disabled. The phone
// Look-ahead is a date strip and one day card with a Day sheet (mockup 10, D9 "Day sheet yes"). dom_frontend clicks it.
{
  const _pt = (src.match(/function PhoneTabs\([\s\S]*?\n\}\n/) || [""])[0];
  const _pm = (src.match(/function PhoneMore\([\s\S]*?\n\}\n/) || [""])[0];
  const _do = (src.match(/function DeskOnly\([\s\S]*?\n\}\n/) || [""])[0];
  const _pl = (src.match(/function PhoneLookAhead\([\s\S]*?\n\}\n/) || [""])[0];
  const _po = (src.match(/function Portal\([\s\S]*?\n\}\n/) || [""])[0];
  const _css = (html.match(/\/\* PHONE-SHELL-START[\s\S]*?PHONE-SHELL-END \*\//) || [""])[0];
  ok("⭐ D9: one breakpoint, 768 px, the same as the cards; the phone pages are the Dashboard, the Look-ahead and the Route map",
     /const NARROW_Q = "\(max-width: 767px\)";/.test(src) && src.includes('const PHONE_PAGES = ["dashboard", "lookahead", "map"];')
     && /@media \(max-width:767px\)\{\n    \.rd-table\{min-width:0 !important;width:100%;\}/.test(html));
  ok("PHONE TABS: the three phone pages from NAV (their labels: the tenant's words, never an id) and More; one nav named 'Pages'",
     _pt.includes("(groups || []).flatMap(g => g.items).filter(it => PHONE_PAGES.includes(it.id))") && _pt.includes("<NavIcon id={it.id} /><span>{it.label}</span>")
     && _pt.includes('<span>More</span>') && _pt.includes('aria-label="Pages"') && !/\{it\.id\}<\/span>/.test(_pt)
     && _pt.includes('aria-current={page === it.id ? "page" : undefined}') && _pt.includes('aria-expanded={moreOpen ? "true" : "false"} aria-controls="phone-more"'));
  ok("PHONE TABS: the tab bar is the guide's 'rail' anchor and the foot the guide's strip stays above",
     _pt.includes('data-guide="rail" data-sticky-foot="1"'));
  ok("⭐ PHONE: the Portal draws the rail only at 768 px and up, and the tab bar and More only below",
     _po.includes('{!narrow && <aside data-guide="rail"') && _po.includes("{narrow && <PhoneTabs groups={visible} page={page} onPick={pickPage} moreOpen={moreOpen}")   // 10 Nov 2026: no pending count on More any more
     && _po.includes("{narrow && moreOpen && <PhoneMore groups={visible} page={page} onPick={pickPage}"));
  ok("⭐ PHONE WATCHER (hide, do not disable): every desk page is not RENDERED on a phone — Submit, Forecasts, Carbon, the desk Look-ahead, Data, Config",
     _po.includes('{page === "submit" && !narrow && <Matrix ') && _po.includes('{page === "forecasts" && !narrow && <Forecasts ')
     && _po.includes('{page === "carbon" && !narrow && <CarbonPage ') && _po.includes('{page === "lookahead" && !narrow && <LookAhead ')
     && _po.includes("{DATA_PAGES.includes(page) && canApprove && !narrow && (") && _po.includes('{page === "config" && canApprove && !narrow && <ConfigPage ')
     // NARROWED 29 Oct 2026 (the Simulation's own page): a page in PHONE_READ_PAGES reads on a phone (its own phone layout), never the desk-only card
     && _po.includes("const phoneDesk = narrow && !PHONE_PAGES.includes(page) && !PHONE_READ_PAGES.includes(page);") && src.includes('const PHONE_READ_PAGES = ["simulation"];')
     // NARROWED 10 Nov 2026 (UI fix phone 2): the card is given the page id (its own one-line purpose)
     && _po.includes("{phoneDesk && <DeskOnly id={page} label={current.label} onHome={() => pickPage(\"dashboard\")} />}")
     && !/disabled=\{[^}]*\b(narrow|phone)\b/.test(src));
  // the same rule for ANY page added later (G3's Users page, say): every page the Portal mounts, other than the Dashboard
  // and the Route map, carries `!narrow`, or is a Phone… page mounted only when narrow
  {
    const _main = _po.slice(_po.indexOf('<main className="flex-1 min-h-0 overflow-auto">'), _po.indexOf("</main>"));
    const mounts = [..._main.matchAll(/\{(?:page === "(\w+)"|DATA_PAGES\.includes\(page\))([^\n]*)/g)].map(m => ({ id: m[1] || "data", rest: m[2] }));
    const loose = mounts.filter(m => !["dashboard", "map"].includes(m.id) && !/ && !narrow && /.test(m.rest) && !/ && narrow && <Phone[A-Z]/.test(m.rest));
    ok("⭐ PHONE WATCHER, for every page: each page the Portal mounts (but the Dashboard and the Route map) is desk-only on a phone or a Phone… page",
       mounts.length >= 9 && loose.length === 0, loose.map(m => m.id).join(", ") || String(mounts.length));
  }
  // NARROWED 10 Nov 2026 (UI fix phone 2, the 9 Nov critique): the lead is the page's own one line (DESK_LINE), the sentence names the four phone pages
  ok("PHONE: the desk-only card says what the page is for under the page's own name, then where to open it, and offers the Dashboard",
     _do.includes("<h2>{label}</h2>") && _do.includes('<p className="do-lead">{DESK_LINE[id] || "A page for a computer or a tablet."}</p>')
     && _do.includes("Open it on a computer or a tablet. A phone reads the Dashboard, the Look-ahead, the Route map and the Simulation.") && _do.includes("Go to the Dashboard")
     && !_do.includes("Open on a desktop to edit this"));
  ok("PHONE: More lists the role's desk pages (from the visible groups, so a team code never sees Data or Config) and the user guide in a new tab",
     // NARROWED 29 Oct 2026 (card 12): the pages that read on a phone are listed first under "Read here, plan on a desktop"
     _pm.includes("const all = (groups || []).flatMap(g => g.items).filter(it => !PHONE_PAGES.includes(it.id));")   // NARROWED 10 Nov 2026: headings "Read here" / "Open on a computer or tablet", no counts
     && _pm.includes("const reads = all.filter(it => PHONE_READ_PAGES.includes(it.id)), desk = all.filter(it => !PHONE_READ_PAGES.includes(it.id));")
     && _pm.includes("{reads.length > 0 && <><h3>Read here</h3>") && _pm.includes("<h3>Open on a computer or tablet</h3>") && !_pm.includes("pm-note\">{pending}") && !_pm.includes("waiting</span>") && !_pm.includes(" new</span>")
     && _pm.includes('role="dialog" aria-modal="true" aria-label="More pages"') && _pm.includes('target="_blank" rel="noopener noreferrer"')
     && _pm.includes("{teamText(who) || \"—\"} · {role.ipt ? teamName(role.ipt) : role.label}"));
  ok("PHONE: Escape and the shade shut More; Ctrl K opens it on a phone (the rail's search is not drawn there)",
     _po.includes('const k = (e) => { if(e.key === "Escape") setMoreOpen(false); };') && _pm.includes('className="phone-more-back" aria-label="Close More" tabIndex={-1} onClick={onClose}')
     && _po.includes("if(window.matchMedia && window.matchMedia(NARROW_Q).matches){ setMoreOpen(true); return; }"));
  ok("⭐ PHONE WATCHER: the Dashboard's big-screen switch is not drawn on a phone", src.includes('{!phone && <button type="button" data-guide="dash-wall" onClick={toggleWall}'));
  // NARROWED 8 Nov 2026 (v2.1 task 2.1-9): + one GET of the Lorry plan (read-only)
  ok("⭐ PHONE WATCHER: the phone Look-ahead only READS — one GET of /lookahead, one of the Lorry plan and the Day sheet's GET; no method, no send(), no input, no Confirm",
     _pl.length > 3000 && (_pl.match(/fetch\(/g) || []).length === 3 && _pl.includes("fetch(`${API}/lookahead?bucket=${bucket}`)")
     && _pl.includes("fetch(`${API}/forecast-weeks/lorry-plan?bucket=${bucket}`)")
     && _pl.includes("fetch(`${API}/forecast-weeks/day-sheet?bucket=${bucket}&day=${shown}`)")
     && !/method|send\(|<input|<select|<textarea|Confirm week|Re-open|saveDay|saveActual|doConfirm|doSpread|refreshTarkTee/.test(_pl));
  ok("PHONE LOOK-AHEAD: a date strip of the week's weekdays (today first, today marked), one card for the chosen day",
     _pl.includes("const shown = (day && dates.includes(day)) ? day : (dates.includes(today) ? today : dates[0]);")
     && _pl.includes('aria-pressed={iso === shown ? "true" : "false"}') && _pl.includes('className={"ph-day" + (iso === today ? " is-today" : "")}')
     && _pl.includes('data-guide="ph-days"') && _pl.includes('data-guide="ph-sheet"'));
  ok("PHONE LOOK-AHEAD: the card's figures are the server's for that day (derived tonnes, trips, vehicles of routed lines), lines heaviest first",
     _pl.includes("const tonnes = rows.reduce((x, r) => x + (r.f.tonnes || 0), 0);") && _pl.includes("const loads = rows.reduce((x, r) => x + (r.f.trips || 0), 0);")
     && _pl.includes("const lorries = routed.reduce((x, r) => x + (r.f.vehicles || 0), 0);")
     && _pl.includes(".sort((a, b) => ((b.f.tonnes || 0) - (a.f.tonnes || 0)) || String(a.line.route_id).localeCompare(String(b.line.route_id)));"));
  ok("PHONE LOOK-AHEAD: each line shows its places, the team's NAME and the material as chips, one status (the desk grid's laStatus), facts behind a native button",
     _pl.includes("const teamWord = iptKey(r.c.ipt) ? teamName(iptKey(r.c.ipt)) : `No ${TEAM().toLowerCase()}`;")
     && _pl.includes("<RowStatus word={r.st.word} tone={r.st.tone} more={r.st.more} />") && _pl.includes("st: laStatus(lf, line.week || {})")
     && _pl.includes('aria-expanded={isOpen ? "true" : "false"} aria-controls={did}') && _pl.includes('<dl className="rd-dl" id={did} hidden={!isOpen}>')
     && _pl.includes("laFlagGroups(r.lf).map(g =>"));
  // 17 Oct 2026: the card is ONE day, so a flag dated to a day (a gate, a route cap, a share: clashes._flag(day_date=…))
  // belongs on that day's card only, and a flag with no date on every day — the Day sheet PDF's rule
  // (export.day_sheet_rows). It was joined by line key alone: Wednesday's gate showed on Monday's card.
  {
    const _la = (src.match(/function LookAhead\([\s\S]*?\n\}\n/) || [""])[0];
    ok("⭐ PHONE LOOK-AHEAD (17 Oct): the day card joins the rail's flags by line AND day — a flag dated another day is skipped, one with no date kept",
       src.includes("const phFlagsByLine = (flags, day) => {")
       && src.includes("    if(f.day_date && f.day_date !== day) return;\n    const k = lineKeyOf(f); (g[k] || (g[k] = [])).push(f);")
       && _pl.includes("const flagsByLine = useMemo(() => phFlagsByLine(rail.flags, shown), [rail, shown]);")
       && !/lineKeyOf\(f\)/.test(_pl));
    ok("PHONE LOOK-AHEAD (17 Oct): the status, the details and the 'N lines flagged' count all read that day's flags",
       _pl.includes("const lf = flagsByLine[lk] || [];") && _pl.includes("st: laStatus(lf, line.week || {})")
       // NARROWED 25 Nov 2026 (task A): "N lines flagged" became "N sites flagged · N lines short last week", from the same day's flags
       && _pl.includes("laFlagGroups(r.lf).map(g =>") && !_pl.includes("const flagged = rows.filter(r => r.lf.length).length;")
       // NARROWED 30 Nov 2026 (L4 T35, T27 card 2): the same test named once (siteIsFlagged); it also puts the flagged sites first
       && _pl.includes('const siteIsFlagged = (x) => x.rows.some(r => r.lf.some(f => f.code !== "SHORTAGE"));')
       && _pl.includes('const siteFlagged = daySites.filter(siteIsFlagged).length;')
       // NARROWED 26 Nov 2026 (John, "As recommended" to the Look-ahead batch page, Q3): ONE note line as card c1 drew it, the week's state then the sites flagged; no short-lines count
       && !_pl.includes("const shortLines") && _pl.includes("weekWords,\n    siteFlagged ? `${siteFlagged} site"));
    ok("DESK GRID (17 Oct, unchanged): the desk Look-ahead's row is the whole week, so it keeps joining by line alone, every flag of the week",
       _la.length > 3000 && _la.includes("(rail.flags || []).forEach(f => { const k = lineKeyOf(f); (g[k] || (g[k] = [])).push(f); });")
       && !_la.includes("phFlagsByLine") && !/day_date !== day/.test(_la));
  }
  // NARROWED 30 Nov 2026 (G1 card A19): the line is the desk-only card's words, with no "desktop"
  ok("PHONE LOOK-AHEAD: the Day sheet downloads as day-sheet-<day>.pdf, and the page says where typing happens",
     // NARROWED 30 Nov 2026 (L4 T35, T27 card 2, L25): the driver sheets open on the phone, so the line names typing and confirming
     _pl.includes("a.download = `day-sheet-${shown}.pdf`;") && _pl.includes("To type figures or confirm the week, open it on a computer or a tablet.") && !_pl.includes("Typing figures and driver sheets: open it on a computer or a tablet."));
  ok("PHONE GUIDE: the Look-ahead has its own phone steps, the Dashboard's big-screen step is marked desk-only, and the welcome names the tabs",
     /\n  lookahead_phone: \[\n    \{ anchor: "ph-days", title: "One day at a time\."/.test(src) && src.includes('{ anchor: "dash-wall", title: "Big screen.", body: "Opens a version made for a site-office TV.", desk: true },')
     && src.includes("setRailRight(rr.height > rr.width ? Math.round(rr.right) : 0);"));
  ok("PHONE CSS: every phone control is a 48 px box or more (tabs 56, sheet rows 48, week switch 48, days 56, lines 48, Show more 48, the card's buttons 48)",
     /\.phone-tab\{[^}]*min-height:56px;/.test(_css) && /\.phone-more-item\{[^}]*min-height:48px;/.test(_css) && /\.ph-seg button\{min-height:48px;/.test(_css)
     && /\.ph-day\{[^}]*min-height:56px;/.test(_css) && /\.ph-line>button\{[^}]*min-height:48px;/.test(_css) && /\.ph-more\{[^}]*min-height:48px;/.test(_css)
     && /\.ph-actions>\*\{flex:1;min-height:48px;/.test(_css) && /\.tap48\{min-height:48px;\}/.test(_css));
  // NARROWED 24 Nov 2026 (the own look, Group A, stage 3): the chosen tab is a selection, so the sign blue (--navy), not the action colour
  ok("PHONE CSS: tokens only (every look and accent follows), the active tab in the sign blue, the 14 px floor kept (13 px only for the tab words and notes)",
     _css.length > 3000 && !/#[0-9A-Fa-f]{3,6}\b/.test(_css) && /\.phone-tab\.is-on\{color:var\(--navy\);/.test(_css)
     && /\.phone-tab\.is-on::before\{[^}]*background:var\(--navy\);\}/.test(_css) && !/font(-size)?:[^;]*\b(9|10|11|12)px/.test(_css));
  ok("PHONE CSS: the page header's actions wrap under the title (a phone, and 768–1023 px beside the open rail), the Look-ahead's flags wrap in their chips",
     /\n  \.ph-actions-box\{flex-shrink:1;min-width:0;max-width:100%;flex-wrap:wrap;\}/.test(_css)
     && /\[data-guide="lookahead-flags"\] \.chip-st\{white-space:normal;/.test(_css)
     && /\.chart-box>canvas\{max-width:100%;\}/.test(_css)
     && src.includes('{actions && <div className="flex items-center gap-2 shrink-0 ph-actions-box">{actions}</div>}'));
  ok("PHONE: the sheet stops at the tab bar, so More still shuts it; the bar keeps clear of a phone's home indicator",
     /\.phone-more\{position:absolute;left:0;right:0;bottom:calc\(57px \+ env\(safe-area-inset-bottom,0px\)\);/.test(_css)
     && /\.phone-tabs\{[^}]*padding-bottom:env\(safe-area-inset-bottom,0px\);/.test(_css));
}

// ---- 14 Oct 2026 (G3): per-person logins, at source ---------------------------------------------------------
{
  const fnBody = (name) => { const i = code.indexOf(`function ${name}(`); if (i < 0) return ""; const j = code.indexOf("\nfunction ", i + 10); return code.slice(i, j < 0 ? undefined : j); };
  const wrap = code.slice(code.indexOf("window.fetch = (url, opts) =>"), code.indexOf("const SESSION_ENDED"));
  ok("⭐ G3: the ONE fetch wrapper adds X-Wayscope to every API call (the server refuses a cookie write without it)",
     wrap.includes('o.headers = { ...(o.headers || {}), "X-Wayscope": "1", ...(ACCESS.code ? { "X-Access-Code": ACCESS.code } : {}) };')
     && (code.match(/"X-Wayscope"/g) || []).length === 1);
  ok("G3: a 401 to a login (not on a sign-in call) ends the session in the app, once, by one event",
     // NARROWED 31 Oct 2026 (task 4a, PR 3c): a client reviewer's ended session too
     wrap.includes('if(r.status === 401 && ACCESS.info && (ACCESS.info.via === "login" || ACCESS.info.via === "reviewer") && !u.startsWith(API + "/auth/"))')
     && code.includes('const SESSION_ENDED = "wayscope-session-ended";'));
  ok("⭐ G3: an emailed link is read from the FRAGMENT once, only its own characters, and taken off the address at once",
     /const START_LINK = \(function\(\)\{[\s\S]{0,400}\/\^#\(invite\|reset\|demo\)=\(\[A-Za-z0-9_-\]\{20,200\}\)\$\/[\s\S]{0,200}history\.replaceState\(null, "", window\.location\.pathname \+ window\.location\.search\);/.test(code));
  ok("🔴 G3: the session never touches page storage — only a '1' hint is kept, and no password or email is stored",
     code.includes('localStorage.setItem(AUTH_HINT, "1")') && !/(local|session)Storage\.setItem\([^)]*(pass|email|session)/i.test(code)
     && !/document\.cookie/.test(code));
  const lg = fnBody("Login");
  ok("G3: the sign-in screen opens on email and password; the code form only while the server says codes are on",
     lg.includes('const [mode, setMode] = useState("email");') && lg.includes('postJSON("/auth/signin", { email: email.trim(), password: pass, remember })')
     && lg.includes('{codesOn && !forgot && <button type="button" onClick={() => go("code")}>Sign in with a team code instead</button>}')
     && lg.includes("setCodesOn(!!(j && j.codes))") && lg.includes('autoComplete="username"') && lg.includes('autoComplete="current-password"'));
  ok("G3: 'Forgot your password?' posts the email only, and shows the server's one answer",
     lg.includes('postJSON("/auth/forgot", { email: email.trim() })') && lg.includes("setMsg(j.message"));
  const sp = fnBody("SetPassword");
  ok("G3: the set-password screen checks the link first (no use), refuses short and unmatched passwords on the page, then posts",
     sp.includes('postJSON("/auth/check", { token: link.token })') && sp.includes("if(pw.length < 10)") && sp.includes("if(pw !== pw2)")
     && sp.includes('postJSON("/auth/reset", { token: link.token, password: pw, remember })') && sp.includes('autoComplete="new-password"'));
  const up = fnBody("UsersPage");
  ok("⭐ G3 USERS: never renders a team id — teams come from the server's NAMES; the slot is only an option value",
     up.length > 3000 && !/\{u\.team\}|\{l\.team\}|\{t\.id\}<|>\{.*\.team\}/.test(up) && up.includes('teams.map(t => ["team:" + t.id, t.label])')
     && up.includes("{choices.map(([v, l]) => <option key={v} value={v}>{l}</option>)}"));
  // REVERSED 27 Oct 2026 (F3 c): Users never asks for the admin token now — admin logins only (FIRST_ADMIN_EMAIL makes the first)
  ok("G3 USERS: the admin token is never asked for nor sent (admin logins only)",
     !up.includes("{!viaLogin && (") && !up.includes('q.set("token"') && !up.includes("token") && up.includes("const qs = (extra) =>"));
  ok("F3 b USERS: a Two-step column (On / Not set up) and 'Reset two-step' on another person's row, asked first",
     up.includes('"Two-step", ""].map((h, i) =>') && up.includes('<StatusWord status="Approved" label="On" />')
     && up.includes('<StatusWord status="Pending" label="Not set up" />')
     && up.includes("{u.two_step && u.id !== data.me && !u.disabled && <button")
     && up.includes("window.confirm(`Reset two-step sign-in for ${u.name}? They set it up again next time they sign in.`)")
     && up.includes("`/admin/users/${u.id}/two-step-reset${qs()}`"));
  ok("G3 USERS: the person cannot disable themself; a link that could not be emailed is shown to pass on",
     up.includes("{u.id !== data.me && <button") && up.includes("Pass this link on yourself") && up.includes("navigator.clipboard.writeText(note.link)"));
  // NARROWED 27 Oct 2026 (F3 c): to an admin LOGIN only (no first-admin step on a code any more: FIRST_ADMIN_EMAIL)
  ok("G3: Users is an admin-only item, shown to an admin LOGIN only — never a planner, never a shared code",
     code.includes("const isAdmin = isAdminLogin(role);") && !code.includes('role.can_approve && role.via !== "login"'));
  // NARROWED 14 Oct 2026 (merged with the mobile shell, D9): and only at 768 px and up; on a phone it is the desk card
  ok("G3: Users is an admin-only item, rendered only for an admin",
     /* NARROWED 26 Nov 2026 (own look, icons step 1): no glyph on a NAV entry; each page's icon is a { d: ... } drawing */ code.includes('{ id: "users", label: "Users", adminOnly: true }') && code.includes('{page === "users" && isAdmin && !narrow && <UsersPage access={role} />}')
     // NARROWED 5 Nov 2026 (group 6): the same filter also drops an approverOnly item (Concerns) for a team code
     && code.includes(".map(g => ({ ...g, items: g.items.filter(i => (!i.adminOnly || isAdmin) && (!i.approverOnly || canApprove)) }))"));
  ok("G3 (D51): only a DEMO login reports page opens", /if\(!role \|\| role\.kind !== "demo"\) return;\s*\n\s*fetch\(`\$\{API\}\/activity`/.test(code));
  const am = fnBody("AccountMenu");
  ok("G3: the account menu shows the team by NAME and offers a password change to staff logins only",
     am.includes("const team = role.ipt ? teamName(role.ipt) : role.label;") && am.includes("{!demo && (")
     && am.includes('postJSON("/auth/password", { current: cur, new: nw })'));
  ok("G3: the header shows the account menu for a login and the old team/role line for a code",
     // NARROWED 31 Oct 2026 (task 4a, PR 3c): and for a client reviewer (their name and group)
     code.includes('{(role.via === "login" || role.via === "reviewer") ? <AccountMenu role={role} onSignOut={signOut} />'));
  ok("G3 (phone): below 640 px a login's name becomes its initials, its Sign out moves into the menu, and the menu is pinned on screen",
     html.includes(".hdr-signout-login{display:none;} .acct-signout{display:block;} }") && html.includes(".acct-btn .acct-name{display:none;} .acct-btn .acct-ini{display:inline;}")
     && html.includes(".acct-menu{position:fixed;left:8px;right:8px;top:60px;min-width:0;}")
     // NARROWED 31 Oct 2026 (task 4a, PR 3c): a reviewer's Sign out moves into the menu too
     && code.includes('((role.via === "login" || role.via === "reviewer") ? " hdr-signout-login" : "")') && code.includes('aria-label={`Your account: ${role.name}`}'));
}

// ---- 14 Oct 2026 (backlog item 2): the route map export from the Routes page --------------------------------------------
{
  const _rm = (src.match(/function RouteMapExportMenu\([\s\S]*?\n\}\n/) || [""])[0];
  // NARROWED 14 Oct 2026, evening (the user: "just the map … certain scales as in the CLP template"): the two options gave
  // way to the CLP template's three plans
  ok("⭐ ROUTE MAP EXPORT (Routes page): one menu on the Routes list's bar, the month, every route or the one picked, a team, the plan",
     _rm.length > 1500 && (code.match(/<RouteMapExportMenu /g) || []).length === 1
     && code.includes("<RouteMapExportMenu months={meta.months} ipts={meta.ipts} picked={selected} />")
     && _rm.includes('aria-label="Route map month"') && _rm.includes('<option value="all">Every route</option>')
     && _rm.includes('{picked && <option value="picked">Only the route picked in the list</option>}')
     && _rm.includes('<option value="regional">Regional plan: the whole routes</option>')
     && _rm.includes('<option value="local">Local plan: around a site, 1:2,000 to 1:3,000</option>')
     && _rm.includes('<option value="site">Site plan: around a site, 1:500 to 1:1,000</option>'));
  // REVERSED 14 Oct 2026, evening: no map-only switch and no Carbon Tool rows — the export is only ever the map
  ok("🔴 ...no 'map only' switch, no Carbon Tool rows, no tick-box style left behind",
     !/map_only|carbon_tool|mapOnly|carbonTool|Carbon Tool rows/.test(_rm) && !src.includes(".bulletin-menu .rme-tick"));
  ok("...it asks the one staff-only endpoint with the same parameters as the public map (routes, team, plan, scale, at), PDF or PNG",
     _rm.includes("fetch(`${API}/routes/map-export.${kind}?${q.toString()}`)") && _rm.includes('if(scope === "picked" && picked) q.set("routes", picked);')
     && _rm.includes('q.set("plan", plan);') && _rm.includes('if(scale) q.set("scale", scale);')
     && _rm.includes('if(spec && spec.centred && at) q.set("at", at);')
     && _rm.includes('onClick={() => download("pdf")}') && _rm.includes('onClick={() => download("png")}'));
  ok("...the scales and the places to centre on come from the server for the month, routes and team chosen (read again when they change)",
     _rm.includes("fetch(`${API}/routes/map-export/places?${query().toString()}`)")
     && _rm.includes("useEffect(() => { if(open) load(); }, [open, m, scope, team, picked]);")
     && _rm.includes("{(spec ? spec.scales : []).map(n =>") && _rm.includes("{spec && spec.centred && <label><span>Centred on</span>"));
  ok("...team NAMES in its list (teamText), never an id",
     _rm.includes("{(ipts || []).map(i => <option key={i.id} value={i.id}>{teamText(i.id)}</option>)}"));
  ok("...it says what it is (approved lines, not an approved CLP), and a refusal in words",
     _rm.includes("Approved lines only. A planning document, not an approved CLP.") && _rm.includes('setErr(errSay("The route map could not be made.", e));'));   // NARROWED 22 Oct 2026 (claude/error-words): the prefix ends in a full stop and the why is errSay's sentence
  ok("...placed after App, outside the Dashboard's read-only stock slice (that pin scans DashboardStockChart → App)",
     code.indexOf("function RouteMapExportMenu(") > code.indexOf("function App(") && code.indexOf("function RouteMapExportMenu(") < code.indexOf("function Header("));
}

// ---- 16 Oct 2026 (the UI audit, finding #14): names for the staff map's header selects and the Config JSON textarea ----
// axe-core select-name and label (WCAG 4.1.2, Level A): on Locations, Routes and Zones the header announced "Light,
// combo box" and "Artic Tipper (44t), combo box" with no word for what changes, and two selects were named only by a
// title. The visible word beside a select is in its name (WCAG 2.5.3): "Basemap" → Basemap, "Show" → Show vehicle.
{
  const _h0 = src.indexOf('<span className="text-xs text-slate-400">Basemap</span>');
  const _hd = _h0 < 0 ? "" : src.slice(_h0, src.indexOf("</>}>", _h0));   // NARROWED 27 Oct 2026: the token box that ended it is gone
  // NARROWED 8 Nov 2026 (v2.1 task 2.1-7): three selects — the direction is the Routes map's own Out · Back · Both buttons now
  ok("names #14: the header of Locations / Routes / Zones is one block with three selects (Basemap, Show, route option)",
     _h0 > 0 && _hd.length > 200 && _hd.length < 2500 && (_hd.match(/<select\b/g) || []).length === 3, String(_hd.length));
  ok("🔴 names #14: the Basemap select is named Basemap, the word shown beside it",
     _hd.includes('<span className="text-xs text-slate-400">Basemap</span>\n          <select value={basemap} onChange={e => changeStyle(e.target.value)} className={sel} aria-label="Basemap">'));
  ok("🔴 names #14: the vehicle select is named 'Show vehicle' — the visible word 'Show' first in the name (2.5.3)",
     _hd.includes('<span className="text-xs text-slate-400 ml-1">Show</span>\n          <select value={showProfile} onChange={e => setShowProfile(e.target.value)} className={sel} aria-label="Show vehicle">'));
  ok("🔴 names #14: the two selects that had only a title carry names — Direction drawn, Route option drawn — and keep their titles",
     // NARROWED 8 Nov 2026 (task 2.1-7): the direction select is gone; its name "Direction drawn" is the map's button group's
     !_hd.includes('<select value={showLeg}') && src.includes('role="group" aria-label="Direction drawn"')
     && _hd.includes('<select value={showAlt} onChange={e => setShowAlt(+e.target.value)} className={sel} title="Which route option to draw" aria-label="Route option drawn">'));   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): no HERE
  const _names = [..._hd.matchAll(/<select [^\n]*aria-label="([^"]*)"/g)].map(m => m[1]);
  // NARROWED 8 Nov 2026 (task 2.1-7): three
  ok("names #14: all three are named, in words that pass the word rule (no bake, server, endpoint, token, cached, geometry) and say lorry never truck",
     _names.length === 3 && _names.every(n => n.length > 3 && !/\b(bake|baked|server|endpoint|token|cached|geometry|trucks?)\b/i.test(n)), JSON.stringify(_names));
  const _rw = src.slice(src.indexOf('{tab === "raw" && ('), src.indexOf('<div className="savebar" data-cfg-savebar="1">'));
  ok('🔴 names #14: the Config "Everything (JSON)" textarea is named exactly "Everything (JSON)" — the tab\'s own words, the one JSON wording the word rule exempts',
     (_rw.match(/<textarea\b/g) || []).length === 1
     && _rw.includes('<textarea className="w-full h-[60vh] font-mono text-[13px] border border-slate-300 rounded-lg p-3" value={raw} aria-label="Everything (JSON)"'));
  ok("names #14: no other aria-label on a staff screen says JSON (the exemption covers the tab's own words only)",
     [...src.matchAll(/aria-label="([^"]*)"/g)].map(m => m[1]).filter(n => /\bJSON\b/.test(n)).every(n => n === "Everything (JSON)"));
}

// ---- 17 Oct 2026 (the UI audit's keyboard findings #15 and #16, claude/ui-fix-keyboard) -----------------------------
// #16: the rail's "Find a page" box was the one control with no focus ring (its input has outline:0); the ring now goes on
// the label that frames it, via :focus-within, the same ring as .auth-input:focus. #15: the Locations table scrolls in a
// 40 vh box whose rows are mouse-only, so a keyboard user could reach none of it: the box is a named region with tabindex 0
// and a ring. The Carbon planner's two step-5 reference tables wrap their cells instead of scrolling the Reference column
// 1,200 px off a 772 px box. The big screen's Today list (open question 6) and the rows themselves (open question 16) wait.
{
  ok("🔴 #16: the Find a page box shows a ring when its input has the focus — the same ring as the sign-in fields",
     // NARROWED 30 Nov 2026 (L4 T33, T26 card 6): the same ring, now the ONE ring of the page: 2 px sign blue, 2 px off
     html.includes(".rail-search:focus-within{outline:2px solid var(--navy);outline-offset:2px;border-color:var(--navy);}")
     && html.includes(".auth-input:focus{outline:2px solid var(--navy);outline-offset:2px;border-color:var(--navy);}")
     && html.includes('<label className="rail-search" title="Find a page (Ctrl K)">')
     && /\.rail-search input\{[^}]*outline:0;/.test(html));
  ok("🔴 #15: the Locations table's scroll box is a named region a keyboard user can Tab to (tabindex 0, role region, 'Locations table'), with a ring",
     src.includes('<div className="overflow-auto kb-scroll" style={{ maxHeight: "40vh" }} tabIndex={0} role="region" aria-label="Locations table">')
     && html.includes(".kb-scroll:focus-visible{outline:2px solid var(--navy);outline-offset:2px;}"));
  // RE-PINNED 5 Nov 2026 (task 0d-2): + the Carbon planner's Route choices table (four)
  const _regions = [...src.matchAll(/<div className="([^"]*)"[^\n]*tabIndex=\{0\} role="region" aria-label="([^"]*)"/g)];
  ok("#15: every scroll region with tabindex 0 carries a focus-ring class (kb-scroll or sim-scroll) and a name that passes the word rule",
     _regions.length === 8 /* NARROWED 26 Nov 2026 (routes rethink C3): + an open route's Diversions table; NARROWED 10 Nov 2026: + the Simulation's Now and gates column; NARROWED 17 Nov 2026 (best option step 3): + the Dashboard's Route choices record; NARROWED 17 Nov 2026 (routes-card-room): + an open route's All figures table (each branch said 6 alone: together 7) */ && _regions.every(m => /\b(kb-scroll|sim-scroll)\b/.test(m[1]) && m[2].length > 3
       && !/\b(bake|baked|server|endpoint|token|cached|geometry|trucks?)\b/i.test(m[2])), String(_regions.length));
  // REVERSED 23 Oct 2026 (UI fix 9, decision 16): the rows are no longer mouse-only — the name in the first cell is a button
  // (the UI FIX 9 block at the end). What stays true, and is still checked here: the row click is kept for a mouse, and the
  // <tr> itself is not a tab stop.
  ok("#15 → decision 16: the Locations row click stays for a mouse and the <tr> is not a tab stop (the keyboard path is the name button)",
     src.includes('<tr key={l.id} onClick={() => locateNode(l.id)}\n') && !/<tr key=\{l\.id\} onClick=\{\(\) => locateNode\(l\.id\)\}[^\n]*tabIndex/.test(src));
  ok("🔴 #15: the Carbon planner's two step-5 reference tables wrap their cells (tbl-wrap; the figures stay on one line), so the Reference column no longer scrolls off",
     html.includes(".tbl.tbl-wrap td{white-space:normal;} .tbl.tbl-wrap td.num{white-space:nowrap;}")
     && src.includes('<table className="tbl tbl-wrap">\n                  <caption><b>How the plan compares</b>')
     && src.includes('<table className="tbl tbl-wrap">\n                  <caption><b>Transport only</b>')
     && (src.match(/className="tbl tbl-wrap"/g) || []).length === 2);
}

// ---- 17 Oct 2026 (D114): the Dashboard's default range is this month ± 6 -----------------------------------------------
{
  ok("⭐ D114: the Dashboard's From / To start from dashRangeDefault (this month ± DASH_RANGE_EITHER_SIDE), not month 1 and the last month",
     src.includes("const [fromM, setFromM] = useState(() => dashRangeDefault(months)[0]);")
     && src.includes("const [toM, setToM] = useState(() => dashRangeDefault(months)[1]);")
     && !src.includes("const [fromM, setFromM] = useState(1);") && !src.includes("const [toM, setToM] = useState(months.count);"));
  ok("D114: six months either side, clamped to the horizon, from the same 'this month' the Gate arrivals panel uses",
     src.includes("const DASH_RANGE_EITHER_SIDE = 6;")
     && src.includes("return [Math.max(1, c - DASH_RANGE_EITHER_SIDE), Math.min(n, c + DASH_RANGE_EITHER_SIDE)];")
     && /const dashRangeDefault = \(months\) => \{\s*const n = \(months && months\.count\) \|\| 60, c = gaMonthToday\(months\);/.test(src));
  ok("D114: one button between the default and the whole programme ('Whole programme' / 'This month ± 6'), not shown on the big screen",
     src.includes(">Whole programme</button>") && src.includes(">This month ± 6</button>")
     && src.indexOf(">Whole programme</button>") > src.indexOf('aria-label="To month"')
     && src.lastIndexOf("{!wall && <>", src.indexOf(">Whole programme</button>")) > src.lastIndexOf("</>}", src.indexOf(">Whole programme</button>")));
  // NARROWED 11 Nov 2026 (CLOCS card C-F3): today's month unless a month picked today is kept (keptMonth); the range is untouched
  ok("🔴 D114: only the Dashboard's range changed — the Gate arrivals and Simulation months still start at today's month",
     src.includes("const [gaMonth, setGaMonthRaw] = useState(() => (initialGates && initialGates.month) || keptMonth(\"ga\") || gaMonthToday(months));"));
  // 17 Oct 2026 (D114 fix): seen on live — the Dashboard opened on Jan 26 – Dec 30 because its first read of the lines
  // widened From / To to every month with lines, after the ± 6 default had been set
  ok("🔴 D114 fix: the Dashboard's first read no longer widens From / To to every month with lines; it keeps this month ± 6 "
     + "and falls back to the lines' own months only when none falls inside it",
     src.includes("if(idx.length && !idx.some(m => m >= lo && m <= hi)){ setFromM(Math.min(...idx)); setToM(Math.max(...idx)); }")
     && src.includes("const [lo, hi] = dashRangeDefault(months);")
     && src.includes('const all = j.lines || [], ap = all.filter(x => x.status === "Approved");')
     && src.includes("const idx = (ap.length ? ap : all).map(x => x.month_index);")
     && !src.includes("if(idx.length){ setFromM(Math.min(...idx)); setToM(Math.max(...idx)); }"));
}

// ---- 17 Oct 2026 (UI fix 4, claude/ui-fix-captions): captions, status words, chips and small captions (findings 3, 19, 20; decisions 1–3) ----
{
  const _fw = code.slice(code.indexOf("function FuelWidget("), code.indexOf("\n}\n", code.indexOf("function FuelWidget(")));
  const _ipt = code.slice(code.indexOf("function IptPill("), code.indexOf("function LaKpi("));
  const _cat = code.slice(code.indexOf("function CatChips("), code.indexOf("\n}\n", code.indexOf("function CatChips(")));
  ok("🔴 captions #3 (decision 1): ONE rule maps text-slate-400 to --muted outside the dark look, weighed with :where() so hover:text-slate-700 still wins; the dark remap keeps its line; a second rule steps the greys on a selected row (.bg-blue-50) to slate-600",
     html.includes('html:where(:not([data-theme="dark"])) .text-slate-400{color:var(--muted)}')
     // NARROWED 10 Nov 2026 (wave 3, finding 5): + the Account's amber short-row wash (rgba(217,119,6,.06))
     // NARROWED 23 Nov 2026 (the own look, Group A, stage 2): the wash step is the neutral second text #44464B, was slate-600 #475569
     && html.includes('html:where(:not([data-theme="dark"])) :where(.bg-blue-50,[style*="--navy-soft"],[style*="rgba(191, 46, 85"],[style*="rgba(191,46,85"],[style*="rgba(217, 119, 6, 0.06)"],[style*="rgba(217,119,6,.06)"]) .text-slate-400,html:where(:not([data-theme="dark"])) :where(.bg-blue-50,[style*="--navy-soft"],[style*="rgba(191, 46, 85"],[style*="rgba(191,46,85"],[style*="rgba(217, 119, 6, 0.06)"],[style*="rgba(217,119,6,.06)"]) .text-slate-500{color:#44464B}')
     && (html.match(/\.text-slate-400\{/g) || []).length === 2 && html.includes('html[data-theme="dark"] .text-slate-400{color:#9C9FA4}')   // NARROWED 23 Nov 2026 (own look): Dark's neutral caption grey, was #9AA1AB
     // NARROWED 22 Oct 2026 (UI fix 7): fewer captions on the Data pages (the Diagnostics card and long hints went)
     && code.includes("text-slate-400 hover:text-slate-700") && (code.match(/\btext-slate-400\b/g) || []).length >= 100);
  ok("captions #3: the rail's group headings have no opacity, the big screen's labels read --muted (no #9aa1ac), the Dashboard group title defaults to --muted (no #94a3b8), and no text-slate-300 is left in the markup — every placeholder reads slate-500 (the dark remap line went with it)",
     /\.rail-group\{[^}]*color:var\(--muted\);\}/.test(html) && !/\.rail-group\{[^}]*opacity/.test(html)
     && !/9aa1ac/i.test(html) && /\.dash-wallbar-lbl\{[^}]*color:var\(--muted\);\}/.test(html) && /\.dash-divider\{[^}]*color:var\(--muted\);/.test(html)
     && !code.includes('"#94a3b8"') && code.includes('style={{ color: tone || "var(--muted)" }}>{title}</div>')
     && !/\btext-slate-300\b/.test(code) && !html.includes(".text-slate-300{") && !html.includes(".text-emerald-600{")
     && (code.match(/<span className="text-slate-500">rate not set<\/span>/g) || []).length === 3);
  ok("decision 3: the Submit strip's peak values carry no colour of their own (the label says Peak)",
     !code.includes("text-[color:var(--gold)]") && code.includes('<div className="text-lg font-bold tabular-nums text-[color:var(--navy-deep)]">{value}</div>') /* NARROWED 24 Nov 2026 (own look, B1 stage 4): the strip's figure colour, no longer the fill's white */ && code.includes(".map(([label, value]) => (") && !code.includes('"peak"]'));
  ok("decision 2: the green status WORDS read --ok-text, never --green — In force, Delivered %, the CatChips 'in' chip, the Routes vehicle chips, the set / held / routed tags, the simulation's checks; the red chip words read --bad-text; the stale chip --warn-text",
     /* REVERSED 3 Dec 2026 (L4 G8 T65, card 64c; John's yes to l4-g8's five answers): In force on Zones is the status part (a shape and a word), never a green word alone */
     !code.includes('<span className="font-semibold" style={{ color: "var(--ok-text)" }}>In force</span>') && code.includes("{(() => { const st = zoneState(z); return <RowStatus tone={st.tone} word={st.word} />; })()}")
     && !code.includes("text-emerald-600")
     /* REVERSED 2 Dec 2026 (L4 card T19 · 5): the route table's Delivered % is a figure with no status, so ink (it was green at ANY value) */
     && code.includes('<span>{r.deliveredPct.toFixed(0)} %</span>') && !code.includes('<span style={{ color: "var(--ok-text)" }}>{r.deliveredPct.toFixed(0)} %</span>')
     && _cat.includes('const fg = dir === "in" ? "var(--ok-text)" : "var(--navy)";')
     /* NARROWED 24 Nov 2026 (own look, B1): the Routes vehicle chips are the one status chip (RowStatus: --ok-text / --bad-text
        words through .row-st), no tint pairs left */
     && code.includes('const tone = both ? "ok" : p.baked ? "warn" : p.error ? "bad" : "none";') && code.includes('<RowStatus word={vehShort(k) + (p.baked && !p.return_baked ? " ↦" : "")} tone={tone} />') && !code.includes('["rgba(3,158,134,.12)", "var(--ok-text)"]') /* NARROWED 24 Nov 2026 (own look, B1 stage 3): a token, so the plain word reads in Dark too */   /* NARROWED 23 Nov 2026 (own look): the neutral pair, was slate #f1f5f9 / #475569 */
     && code.includes(': has ? ["routed", "var(--ok-text)"] : null;') && code.includes('color: "var(--ok-text)" }}>set</span>') && code.includes('{r.action === "held" && <RowStatus word="Delivered" tone="ok" />}')
     && /\.sim-ok\{color:var\(--ok-text\);/.test(html) && /\.sim-tl-ok\{[^}]*fill:var\(--ok-text\);\}/.test(html) && html.includes(".sim-warn{color:var(--warn-text);}")
     && !/color: "var\(--green\)"/.test(code) && !/color:var\(--green\)/.test(html) && !/fill:var\(--green\)/.test(html)
     && code.includes('style={{ background: "rgba(197,48,48,.12)", color: "var(--bad-text)" }}>') && _fw.includes('color: "var(--warn-text)", background: "rgba(217,119,6,.10)"'));
  // NARROWED 22 Oct 2026 (UI fix 6, card 3; finding #11): the one text-[9px] that was left, the Horizon's role word, is 12 px
  // too (text-xs), slate-600 on the commit week's shade — so no text-[9px] is left anywhere
  // NARROWED 24 Nov 2026 (own look, B1 stage 1): every rounded-full chip is "rounded", the one 6 px corner (the Tailwind config maps it)
  // NARROWED 24 Nov 2026 (own look, B1 stage 3): every chip carries the tag class .tg (a plain word, its tint and padding
  // undone in CSS); the team, workstream and material tags are plain words in the second-text grey (.tg-plain), no colour
  ok("🔴 chips #19: the 9–10 px chips take the house 12 px (text-xs) — target / quote, stale, winter / thaw, the team and workstream pills, the Routes vehicle chips, the material categories, the gate direction (now the house navy-on-tint pair), set, gate blocked and haul — no 'text-[10px] … rounded-full' chip is left; no text-[9px] is left (22 Oct: the horizon's role word is 12 px, UI fix 6)",
     code.includes('const srcChip = (s) => s === "target" ? <span className="tg ml-1 text-xs font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">target</span>')
     && code.includes('<span className="tg ml-1 text-xs font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">quote</span>')
     && _fw.includes('<span className="tg ml-1 text-xs font-semibold px-1.5 py-0.5 rounded" style={{ color: "var(--warn-text)"')
     && code.includes('className="tg ml-1 text-xs font-semibold px-1.5 py-0.5 rounded text-slate-600 bg-slate-100" title="No rate on this route')
     && code.includes('<span className="ml-1 text-xs text-slate-500" title="winter consumption uplift applied">winter</span>')
     && code.includes('<span className="ml-1 text-xs text-amber-700" title="Spring load restrictions')
     && _ipt.includes('<span className="text-xs text-slate-500">no {TEAM().toLowerCase()}</span>') && _ipt.includes('<span className="tg tg-plain text-xs font-semibold">{teamName(k)}</span>')
     && _ipt.includes('<span className="tg tg-plain text-xs font-semibold">{ws}</span>')
     && !/text-\[(9|10|11)px\]/.test(_ipt) && !/text-\[(9|10|11)px\]/.test(_cat)
     && _cat.includes('<span key={c} className="tg tg-plain text-xs whitespace-nowrap">{c}</span>')
     // NARROWED 24 Nov 2026 (own look, B1): the Routes vehicle chips are the status chip now (a shape and a word), its title kept
     && code.includes('<span key={k} title={tip} className="veh-st" data-veh-tone={tone}>') && !code.includes('style={{ background: bg, color: fg }}>')
     && code.includes('<span className="rd-chip">\n                            {g.direction === "access" ? "in only"') && !code.includes("rgba(31,86,168,.1)")
     && code.includes('className="tg text-xs font-semibold px-1.5 py-0.5 rounded whitespace-nowrap"\n                          style={{ background: "rgba(3,158,134,.12)", color: "var(--ok-text)" }}>set</span>')
     // NARROWED 28 Oct 2026 (task 0c): + the Routes row's "Diverted" chip, the same house chip (three)
     // RE-PINNED 29 Oct 2026 (task 3c): + the Routes row's holding-area chip, the same house chip (four)
     // RE-PINNED 5 Nov 2026 (task 0d-2): + the Routes row's "Busy hours: Alt N" chip, the same house chip (five)
     // 8 Nov 2026 (the return journey): the Routes row's return chip is the same house chip, its className a template (the guessed
     // state adds bg-slate-100 text-slate-600), so the literal count stays five and the chip is asserted by its own line
     // NARROWED 10 Nov 2026 (UI critique 23): the five chips moved under "From → to" (a flex row with a gap, data-route-notes), so they lose ml-1.5
     && (() => { const _rn = code.slice(code.indexOf("data-route-notes={r.id}"), code.indexOf("data-route-near-cell={r.id}"));
        // NARROWED 26 Nov 2026 (own look B1): 5 -> 4, the "Diverted" chip is the one status chip (RowStatus, no tint); the
        // holding area's "Route again" and a paused busy hours chip are too, their other states keep the house chip
        return (_rn.match(/className="tg text-xs font-semibold px-1\.5 py-0\.5 rounded whitespace-nowrap"/g) || []).length === 4 && !/ml-1\.5/.test(_rn)
          && _rn.includes('tone={used.length ? "warn" : "bad"} />') && !/rgba\(180,83,9,\.12\)/.test(_rn); })()
     && code.includes('className={"tg text-xs font-semibold px-1.5 py-0.5 rounded whitespace-nowrap" + (typed ? "" : " bg-slate-100 text-slate-600")}')
     && !code.includes("text-[10px] font-semibold px-1.5 py-0.5 rounded-full") && !code.includes("text-[9px] font-semibold")
     && (code.match(/text-\[9px\]/g) || []).length === 0
     && code.includes('<div className={"text-xs uppercase tracking-wide " + (role === "commit" ? "text-slate-600" : "text-slate-400")}>{roleLbl[role] || "\u00a0"}</div>'));
  // 30 Oct 2026 (task 3c): the CLP holding-areas table prints the most held at once as a figure whenever the Simulation gave one —
  // 0 included, as the pack prints it (clp_pack: str(most)) — and "—" only when it has none
  ok("⭐ CLP holding areas: the most-held cell prints 0 as a figure, like the PDF / XLSX, and — only when the Simulation gave none",
     code.includes('<td>{r.most != null ? `${r.most}${r.most_at ? ` at ${r.most_at}` : ""}` : "—"}</td>') && !code.includes('<td>{r.most ? `${r.most}'));
  // 30 Oct 2026 (task 3c, the UI audit): the scenario card's holding row WRAPS and its "go straight to the gate" note is a line UNDER
  // the inline-flex row, not a flex item beside it — as a flex item it ran off the card at 1366 px and the page scrolled sideways
  ok("⭐ Simulation scenario: each holding area's row is a wrapping flex row and its note sits under it, not beside it",
     code.includes('<div key={h.id} data-sim-holding={h.id}><div className="sim-lbl sim-hold-row">{h.name}:{" "}')
     && code.includes('/> spaces</div>\n              <div className="ct-note">{(h.exempt_labels || []).length ? ')
     && html.includes('.sim-hold-row{flex-wrap:wrap;') && !code.includes('className="sim-lbl" data-sim-holding='));   // the CSS is in html, not in the script's code
  ok("after the first compare: the two slate-100 chips on Zones (Advisory, Not open) read slate-600 (slate-500 on slate-100 is 4.34:1), and the compact fuel card's two captions no longer truncate at 12 px (the BAF line carries its own hover title) — finding 11's clipped captions, brought forward because the 12 px made the clipping worse",
     !/bg-slate-100 text-slate-500|text-slate-500 bg-slate-100/.test(code)
     /* REVERSED 3 Dec 2026 (L4 G8 T65, card 64c; John's yes to l4-g8's five answers): the Routing cell is plain words in the text colour, no chip: Advisory and Not open have no slate-100 left */
     && !code.includes('bg-slate-100 text-slate-600">Advisory</span>') && code.includes("if(!z.affects_routing) return <span>Advisory</span>;")
     // NARROWED 24 Nov 2026 (own look, B1 stage 4): the caption in sentence case (no small capitals), the words unchanged
     // REVERSED 25 Nov 2026 (the Look-ahead rethink, B1, card 2): the compact card is the strip's "Diesel, per litre" cell, its
     // one second line the price's date ("23 Nov"); the country and the surcharge base left the strip (its "i", Last week's card)
     && _fw.includes('<div className="la-fig-label">Diesel, per litre<InfoTip id="la.fig_diesel" /></div>') && !_fw.includes('title={bafTxt}>{bafTxt}</div>\n      </div>\n    );\n  }\n  return (')
     && !_fw.includes("text-slate-500 mt-0.5 truncate") && !_fw.includes('mt-0.5 truncate" title={bafTxt}'));
  ok("🔴 captions #20: the Config fuel widget has no 9, 10 or 11 px text (text-xs text-slate-500 captions, the DESNZ attribution among them) and its three admin buttons are btn-sec btn-sm; the Dashboard's figure labels and sub-lines, the Today card's captions and the group titles are 12 px; the never-rendered Kpi component is gone",
     !/text-\[(9|10|11)px\]/.test(_fw) && _fw.includes('const attribution = <span className="text-xs text-slate-500"') && (_fw.match(/className="btn-sec btn-sm disabled:opacity-40"/g) || []).length === 3
     && !_fw.includes("hover:bg-slate-50 disabled:opacity-40") && _fw.includes('<span className="text-xs uppercase tracking-wide text-slate-500">Diesel {country}</span>') && _fw.includes('<span className="w-full text-xs text-slate-500">The base is locked')
     // NARROWED 24 Nov 2026 (own look, B1 stage 4): the figure labels and group titles in sentence case (no small capitals)
     && (code.match(/className="text-xs font-semibold text-slate-500 mt-0\.5 fig-label"/g) || []).length === 2 && !code.includes("text-[11px] font-semibold uppercase tracking-wide text-slate-400")
     && (code.match(/className="text-xs text-slate-500 fig-sub"/g) || []).length === 2 && !code.includes("text-slate-400 fig-sub")
     && (code.match(/className="text-xs font-semibold(?: mb-2)? fig-group"/g) || []).length === 2 && !/uppercase tracking-wide(?: mb-2)? fig-(group|label)/.test(code) && !/text-\[10px\] font-semibold uppercase tracking-wide(?: mb-2)? fig-group/.test(code)
     && code.includes('<div className="text-xs text-slate-500">{cw.from ? `week ') && code.includes('<div className="text-xs text-slate-500 mt-1">{bigNum(T.wkPlanT)}') && code.includes('<div className="text-xs text-slate-500 mt-1">{acct && acct.week ? `${acct.reported}')
     && !code.includes("function Kpi(") && !/\bKpi\b/.test(code));
}

// ---- 18 Oct 2026 — the UI audit's phone branch (claude/ui-fix-phone): decisions 9 and 12, findings #13, #24, #29 and the
// 44 px leftovers (the password eyes, the sign-in links) ---------------------------------------------------------------
// Decision 9: the demo bar's 21 px Guide pill taps at 44 px through a ::after halo; the bar does not grow (it keeps its 26 px
// and its overflow:hidden, which clips the halo to the bar — a tap outside the bar never reaches the pill). Decision 12 / #13:
// Config → Materials' vehicles cell is two columns of 24 px rows, a long name wrapping; the Seasonal restrictions' vehicle
// rows, the Locations form's two material lists and the Routes form's vehicle list are 24 px rows (they were 16 px at a 20
// px pitch). #24: inside a sortable column header the InfoTip's touch halo is 36 px, clear of the sort arrow. #29: the
// Routes table's Route button is 24 px tall. The 44 px rule: the password eyes (38 px drawn) tap at 44; on a touch screen
// the sign-in's two text links are 44 px rows. The strip's × taps at 44 like the map's.
{
  ok("🔴 decision 9: the demo bar's Guide pill has a ::after halo (inset -12 px / -8 px: 45 × 76 on the 21 × 60 pill) and the bar itself keeps its 26 px, its absolute pill and its overflow:hidden",
     /\.demo-bar-guide::after\{content:"";position:absolute;inset:-12px -8px;\}/.test(html)
     && /\.demo-bar\{position:relative;flex:none;height:26px;[^}]*overflow:hidden;\}/.test(html)
     && /\.demo-bar-guide\{position:absolute;right:8px;top:2px;height:21px;/.test(html));
  ok("🔴 #24: on a touch screen the InfoTip inside a column header has a 36 px halo (inset -9 px), the 44 px halo elsewhere; the desk's 24 px halo is untouched",
     /@media \(pointer:coarse\)\{th \.ibtn::after\{inset:-9px;\}\}/.test(html) && /@media \(pointer:coarse\)\{\.ibtn::after\{inset:-13px;\}\}/.test(html)
     && /\.ibtn::after\{content:"";position:absolute;inset:-3px;\}/.test(html)
     && html.indexOf("th .ibtn::after{inset:-9px;}") > html.indexOf(".ibtn::after{inset:-13px;}"));
  ok("🔴 the 44 px rule: the show / hide eye keeps its 38 px drawing and taps at 44 (one ::after halo, inset -3 px, on .pw-eye, which is positioned)",
     /\.pw-eye\{position:absolute;right:4px;top:50%;transform:translateY\(-50%\);width:38px;height:38px;/.test(html)
     && (html.match(/\.pw-eye::after\{content:"";position:absolute;inset:-3px;\}/g) || []).length === 1);
  ok("🔴 the 44 px rule: on a touch screen the two text links under Sign in are 44 px rows (padding 12 px 0 on their 20 px line); a mouse keeps the tight row (padding 0)",
     /@media \(pointer:coarse\)\{\.auth-links button\{padding:12px 0;\}\}/.test(html) && /\.auth-links button\{background:none;border:0;padding:0;font:inherit;/.test(html)
     && code.includes('<button type="button" onClick={() => go(forgot ? "email" : "forgot")}>{forgot ? "Back to sign in" : "Forgot your password?"}</button>'));
  // RE-PINNED 18 Oct 2026 (decision 18, the user): the halos are for a coarse pointer only, and "Take the tour" has one too
  ok("🔴 decision 18: on a coarse pointer the app strip's × (23 × 20) taps at 44 × 44 and 'Take the tour' (93 × 24) at 44 tall through ::after halos, both positioned; the × reaches 9 px into the strip's 10 px gap, so the halos never overlap; a mouse keeps the drawn boxes",
     /\.guide-strip \.guide-x\{position:relative;font:inherit;/.test(html) && /\.guide-strip \.guide-strip-go\{position:relative;font:inherit;/.test(html)
     // the × draws 22.6 px wide in Inter, so 9 + 13 px round it up to 45: the audit listed 44 × 44 as under 44
     && /@media \(pointer:coarse\)\{\.guide-strip \.guide-strip-go::after\{content:"";position:absolute;inset:-10px 0\}\.guide-strip \.guide-x::after\{content:"";position:absolute;inset:-12px -13px -12px -9px\}\}/.test(html)
     && (html.match(/\.guide-x::after/g) || []).length === 1 && (html.match(/\.guide-strip-go::after/g) || []).length === 1
     && /\.guide-strip\{position:fixed;z-index:40;display:flex;align-items:center;gap:10px;/.test(html)
     && code.includes('<button type="button" className="guide-x" aria-label="Hide the tips" title="Hide the tips and the dots" onClick={off}>×</button>'));
  // decision 12 / #13: the tick rows
  const mat = code.slice(code.indexOf('{tab === "materials" && ('), code.indexOf('{tab === "planning" && ('));
  ok("🔴 decision 12: Config → Materials' vehicles cell is a two-column grid of 24 px rows (min-h-6), the names free to wrap inside their column (no whitespace-nowrap), the cell at least 332 px (two 154 px columns: a 'Rigid 8-wheeler (32t)' sits on one line); the one-column flex-wrap of 16 px rows is gone",
     // NARROWED 9 Nov 2026 (UI critique card 10): the cell is a summary; the 24 px tick rows moved to a row of their own under
     // the material, across the card, opened by an admin's Edit (columns of at least 190 px, so none is cut at the edge)
     mat.includes('<td style={{ whiteSpace: "normal", height: "auto", minWidth: 180 }} data-cfg-veh-sum={k}>')
     && mat.includes('<div className="grid gap-x-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))" }} role="group" aria-label={`Vehicles used for ${k}`}>')
     && mat.includes('<label key={v} className="flex items-center gap-1.5 min-h-6 text-[13px] leading-tight text-slate-600">')
     && mat.includes('<input type="checkbox" className="flex-none" checked={(c.vehicles || []).includes(v)}')
     && !mat.includes("flex flex-wrap gap-x-3 gap-y-1") && !mat.includes("text-slate-600 whitespace-nowrap"));
  ok("decision 12: ...and the table FITS the 800 px card at 1366 (measured 799 px in Chrome): three short headings wrap to two lines at their least width (Density, Tonnes only at width 1; Volume ↔ weight at 92 px), a long material name wraps at 136 px; the six headings read as before",
     mat.includes('style={h === "Volume ↔ weight" ? { whiteSpace: "normal", minWidth: 92 } : ["Density t/m³", "Tonnes only"].includes(h) ? { whiteSpace: "normal", width: 1 } : undefined}>{h}</th>')
     && mat.includes('["Material", "Density t/m³", "Default unit", "Tonnes only", "Volume ↔ weight", "Vehicles used"].map(h =>')
     // NARROWED 29 Oct 2026 (3b, the steel split): the name cell also carries the retired category's "Older" chip
     && mat.includes('<td className="font-medium text-slate-800" style={{ whiteSpace: "normal", minWidth: 136 }}>{k}{c.retired === true && !ro && <span className="block mt-1"><RowStatus word="Older: pick one of the three" tone="warn" />'));   // NARROWED 2 Dec 2026 (L4 T59, card 58a): an admin's how-to line, not shown to a reader   // NARROWED 10 Nov 2026 (wave 2, card 12): the one status chip, its words in sentence case
  ok("🔴 #13: the Seasonal restrictions' vehicle rows, the Locations form's two material lists and the Routes form's vehicle list are 24 px rows (min-h-6) — four lists, no 16 px tick row left among them",
     code.includes('<label key={v} className="flex items-center gap-1 min-h-6 text-[13px] text-slate-600 whitespace-nowrap">')
     // NARROWED 28 Oct 2026 (simulation v2): a third list — the materials a site area takes (the same 24 px rows)
     && (code.match(/<label key=\{cat\} className="flex items-center gap-2 min-h-6 text-xs text-slate-700">/g) || []).length === 3
     && code.includes('<label key={v} className="flex items-center gap-2 min-h-6 text-xs text-slate-700">')
     && !code.includes('className="flex items-center gap-2 text-xs text-slate-700">') && !code.includes('className="flex items-center gap-1 text-[13px] text-slate-600 whitespace-nowrap">'));
  ok("#29: the Routes table's Route (the one that spends HERE calls) is in the row's \"⋯\" with Edit and Delete, and asks first (REVERSED 11 Nov 2026, CLOCS card B-F6; it was the row's one visible small button, 27 Oct)",
     !code.includes('className="btn-sec btn-sm mr-1">') && code.includes("<span onClick={e => e.stopPropagation()}><RowMenu name={r.id}>")
     && code.includes("onClick={() => routeAgainAsk(r)}>{Object.keys(r.profiles || {}).length ? \"Route again\" : \"Route\"}</button>")
     && code.includes("if(!confirm(had ? `Route ${r.id} again? Its lines are replaced.` : `Route ${r.id}?`)) return;")
     && !code.includes('hover:underline text-xs font-semibold mr-3">Edit</button>'));
  ok("no visible word changed in the app for this branch: the pill still says Guide, the eye Show / Hide password, the links their two sentences",
     code.includes('<button type="button" className="demo-bar-guide" onClick={onGuide} title="Replay the guide for this page">Guide</button>')
     && (code.match(/aria-label=\{show \? "Hide password" : "Show password"\}/g) || []).length === 2
     && code.includes('<button type="button" onClick={() => go("code")}>Sign in with a team code instead</button>'));
}
// ---- 17 Oct 2026 (the user: UK drivers' hours): the words that state how trips a lorry a day are worked out ----------
// NARROWED 17 Oct 2026 (the review): a lorry's day, worked on one driver's 13 h (a longer shift is accepted, not
// refused); one break with the second 15 past 12 h; the planning-figure caveat
// REVERSED 18 Oct 2026 (the user): no second break past 12 h — the hint says the 45 may be taken as 15 + 30
ok("⭐ Config → Planning: 'Shift hours a day' is a driver's working day, at most 13 h, the trips what fit after the "
   + "required breaks with driving at most 9 h; the old 'shift ÷ cycle time' is gone",
   src.includes("A lorry's working day. Its trips fit one driver's day (at most 13 hours) less the required break, with at most 9 hours driving. A planning figure.")   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): shorter; the break rule is in t1-vehicles
   && !src.includes("Caps the trips one vehicle can make on a route in a day: shift ÷ cycle time.")
   && !src.includes("A driver's working day, at most 13 hours (the 11-hour daily rest)."));
ok("⭐ the Routes table: Trips/day is what fits in a driver's day (driving = out, back and gate to face), § marks a route the "
   + "rules hold below the shift alone, the cell's title gives the server's words",
   // NARROWED 22 Oct 2026 (UI fix 7, fewer words): the footnote is shorter, the rule it states is the same
   // REVERSED 26 Nov 2026 (routes rethink C3, Q1: John "Yes, as recommended"): the footnote's long sentences moved to the "i" box and the guide
   src.includes('"ro.figures": { title: "How these are worked out"') && src.includes('§ fewer trips than the shift allows')
   && !src.includes('Trips/day = round trips that fit a{" "}') && !src.includes("(§ = fewer; hover for why;")
   && _ug27.includes('id="ug-route-figures"')
   && src.includes('title={(r.lorry_day && r.lorry_day.words) || undefined} data-trips-limit={(r.lorry_day && r.lorry_day.limited_by) || undefined}')
   && !src.includes("Trips/day assumes a {data.planning.shift_hours_per_day} h"));
// 17 Oct 2026 (the review): § only where the rules took trips off (not on a 0 the shift alone would also give), the 0
// explained, the caveat and the 13 h note on the footnote
ok("⭐ the review: the Routes table's § marks only a route with fewer trips than the shift alone; the footnote explains a 0 "
   + "(one lorry a trip), says it is a planning figure and shows the 13 h note",
   src.includes('{r.lorry_day && r.trips_per_day < r.lorry_day.trips_without_rules ? <span className="text-slate-500">§</span> : null}')
   && !src.includes('r.lorry_day.limited_by !== "shift" ? <span className="text-slate-500">§</span>')
   // REVERSED 26 Nov 2026 (routes rethink C3): the 0 (one lorry a trip) is explained in the "i" box's guide paragraph
   && _ug27.includes("0 means one lorry a trip") && src.includes("A planning figure.{data.planning.shift_note")
   && src.includes('{data.planning.shift_note ? " " + data.planning.shift_note : ""}'));
ok("⭐ C3 (routes rethink Q1, Q2; John 'Yes, as recommended'): the All figures footnotes are one short line + a legend + one click line, the long words are GONE from the screen, and the Diversions table sits in a named, keyboard-reachable scroll box",
   src.includes('data-fig-note="1"') && src.includes('data-fig-marks="1"') && src.includes("Click a row to show it on the map.")
   && !src.includes("“Use … as the main route” makes an alternative the route the plan uses.")
   && !src.includes("= the cycle for a lorry setting off then on a weekday") && !src.includes("† includes a haul road timed at its set speed")
   && !src.includes("t/month at {data.planning.working_days_per_month} working days")
   && src.includes('role="region" aria-label="Diversions" data-div-scroll="1"') && /"ro\.figures": \{ title: "How these are worked out", text: "[^"]{1,230}"/.test(src)
   && _ug27.includes("tonnes a month use the working days a month in Config".replace("t","T").replace("Tonnes","Tonnes")) );
ok("the info boxes and the Look-ahead's details say a driver's day; the Carbon page puts charging on top of the break",
   src.includes("the trips one vehicle can do in a driver's day on its route") && src.includes("what one vehicle does in a driver's day on that route")
   && !src.includes("the trips one vehicle can do in a shift on its route") && !src.includes("what one vehicle does in a shift on that route")
   && src.includes('c.lorry_day.limited_by === "driving" ? "the 9 h driving limit"')
   && src.includes('c.lorry_day.limited_by === "driver_day" ? "one driver\'s 13 h day"')
   // NARROWED 17 Oct 2026 (the review): charging is attended, so working time — on top of the break AND counted toward it
   // NARROWED 18 Oct 2026 (the user: soften it): counted as working time, said to be the cautious reading — no rule says yet
   && src.includes("The battery starts each shift full. Charging counts as the driver's working time: the cautious reading, as no rule says yet.")   // NARROWED 22 Oct 2026 (words sweep; the user: few words, no back-end words on screens): shorter; the full rule is in t1-vehicles
   && !src.includes("The driver attends it, so it counts as working time") && !src.includes("15 min more once work passes 12")
   && !src.includes("the required breaks, at most 9 hours"));
ok("🔴 no compliance claim on a screen: the drivers' hours words never say 'compliant' or 'legal'",
   !/drivers'? hours[^"`]{0,200}\b(compliant|compliance|legal)\b/i.test(src));

// ---- 22 Oct 2026 — UI fix 6, the layout branch (claude/ui-fix-layout): cards 1, 2, 3, 5 and 6 of the approved mockup
// (notes/ui-fix-layout-mockup-1022/; the user: "i agree to all apart from 4 . i would like to keep the progress bars").
// Card 4 ("All sections" on the big screen) is NOT built. The contrast ratios are in test_h1_uk.py; the row fitting and the
// count line are mounted in dom_frontend.js; the Account and Horizon markup is rendered in render_frontend.js.
{
  const _acct = _laBody.slice(_laBody.indexOf(') : view === "account" ? ('), _laBody.indexOf("Stockpiles · "));
  const _hz = _laBody.slice(_laBody.indexOf("const roleLbl"), _laBody.indexOf("{confirming &&"));
  // card 1 (decision 11): the Action column pinned right; the table keeps its 1,220 px
  ok("UI FIX 6 card 1: the Account table keeps its 1,220 px inside a scroller that pads its right edge 176 px (Tab brings the Note box out from under the pin)",
     // NARROWED 11 Nov 2026 (CLOCS card C-F10): 1,220 px with the Cost columns shown; the Tonnes view (the default) is 860
     _acct.includes('<div className="overflow-auto la-acct-scroll">\n                <table className="text-sm w-full" style={{ minWidth: acctCost ? 1220 : 860 }} data-acct-cols={acctShow}>')
     && /\n  \.la-acct-scroll\{scroll-padding-right:176px;\}\n/.test(html) && (_laBody.match(/minWidth: (acctCost \? )?1220/g) || []).length === 1);
  ok("⭐ UI FIX 6 card 1: the Action heading and cell are pinned to the right (sticky, opaque, above the cells), with the app's hairline and a soft shadow",
     /\n  \.la-pin\{position:sticky;right:0;z-index:2;background:var\(--surface\);box-shadow:-1px 0 0 var\(--line\),-8px 0 10px -8px rgba\(15,23,42,\.28\);\}\n/.test(html)
     && /\n  \.la-acct-head th\.la-pin\{background:var\(--surface-2\);z-index:3;\}\n/.test(html)
     && _acct.includes('<th className="px-2 py-2 text-right font-semibold la-pin">Action<InfoTip id="la.spread" /></th>')
     // REVERSED in part 30 Nov 2026 (L4 T35, T27 card 1, Q-A6): a short row's pinned cell is the plain surface, no la-pin-short
     && _acct.includes('<td className="px-2 py-2 text-right whitespace-nowrap la-pin">') && !html.includes("la-pin-short")
     // NARROWED 25 Nov 2026 (task C2): + a Last week site heading's own pinned (empty) Action cell, so the pin stays opaque
     // NARROWED 30 Nov 2026 (L4 T35, T27 card 1): la-pin-short gone, so three: the heading, a row's cell, a site heading's cell
     && (_laBody.match(/la-pin/g) || []).length === 3 && _acct.includes('<td className="la-pin"></td>'));
  ok("⭐ UI FIX 6 card 1: a short row's pinned cell paints the row's 5 % rose over the surface (no white stripe), and the row's own inline wash is unchanged (the captions rule matches it by [style*=])",
     // NARROWED 10 Nov 2026 (wave 3, finding 5): the wash is amber (6 %), and only on a line short past the organisation's share
     // REVERSED 30 Nov 2026 (L4 T35, T27 card 1, Q-A6 and Q1): NO row wash: the short row carries a data mark only, its pinned
     // cell is the plain surface, its Actual box keeps its plain edge (no var(--gold)); the status is the diamond and the word
     !/la-pin-short\{/.test(html) && !_acct.includes("rgba(217,119,6,.06)") && !_acct.includes('borderColor: "var(--gold)"')
     // NARROWED 25 Nov 2026 (task C2): the row's class takes the site's la-xsite / la-xln; its inline wash is unchanged
     && _acct.includes('<tr key={k} className={"border-t border-slate-100 align-middle" + (mode === "one" ? " la-xsite" : mode === "line" ? " la-xln" : "")}')
     && _acct.includes('data-la-site={mode === "one" ? String(g.id ?? "") : undefined} data-la-short={short ? "1" : undefined}>')
     && _acct.includes('const short = r.action === "spread" && !!r.short_flag;'));
  // 30 Nov 2026 (L4 T35, T27 card 1, Q-A6 / Q1): no row wash on the Look-ahead: neither the short line's amber nor the
  // over stockpile's 5 % rose; the stockpile row carries a data mark, its status is Remaining's shape and word
  ok("🔴 (T35 card 1) the Look-ahead washes no row: no amber on a short line, no rose on an over stockpile, no amber edge on the Actual box",
     !_laBody.includes("rgba(217,119,6,.06)") && !_laBody.includes("rgba(191,46,85,.05)") && !_laBody.includes('style={s.over ?')
     && _laBody.includes('<tr key={s.location_id} className="border-t border-slate-100" data-stock-over={s.over ? "1" : undefined} data-stock-row')
     && !_laBody.includes('borderColor: "var(--gold)"'));
  // card 2 (finding #11): the headings and the button in the app's standard styles
  ok("UI FIX 6 card 2: the Account headings take the .tbl th look — 13 px, ordinary capitals, muted on the second surface, one line, 40 px — and the 10 px capitals are gone from the Account — and, since UI fix 7 (22 Oct), from the Stockpiles table too",
     _acct.includes('<thead className="la-acct-head">') && !_acct.includes("text-[10px] uppercase tracking-wide")
     // NARROWED 22 Oct 2026 (UI fix 6, card 2, review): the rule also draws the .tbl th line under the headings (border-bottom var(--line))
     && /\n  \.la-acct-head th\{background:var\(--surface-2\);color:var\(--muted\);font-size:13px;font-weight:600;text-transform:none;letter-spacing:0;white-space:nowrap;height:40px;vertical-align:middle;border-bottom:1px solid var\(--line\);\}\n/.test(html)
     // NARROWED 22 Oct 2026 (UI fix 7): the Stockpiles table takes the same header
     && !_laBody.includes("text-[10px] uppercase tracking-wide") && (_laBody.match(/<thead className="la-acct-head">/g) || []).length === 2
     && _laBody.lastIndexOf('<thead className="la-acct-head">') > _laBody.indexOf("Stockpiles · "));
  ok("UI FIX 6 card 2: the headings keep their '(model)' word and their five info boxes",
     _acct.includes('Fair {CUR()} <span className="normal-case tracking-normal text-slate-400">(model)</span><InfoTip id="la.cost_fair" />')
     && ["la.variance", "la.cost_quote", "la.cost_fair", "la.cost_actual", "la.spread"].every(id => _acct.includes(`<InfoTip id="${id}"`)));
  // NARROWED 10 Nov 2026 (wave 3, 16 Oct item 24, mockup card 2): the same button, its words "Add to this week" and its title in the line's unit
  ok("⭐ UI FIX 6 card 2: 'spread on this week' is the app's standard small button (btn-pri btn-sm: 13 px on the accent), same words, same click, same title, same disabled rule; the 11 px white-on-navy one-off is gone",
     _acct.includes('<button onClick={() => doSpread(r)} disabled={!!busy}\n                                className="btn-sec btn-sm disabled:opacity-40"\n                                title={`Add ${grp(r.remaining_short, 1)} ${unitLbl(r.unit)} to ${tab === "sofar" ? "next" : "this"} week, divided over its remaining weekdays. Refused if that week is confirmed.`}>{tab === "sofar" ? "Add to next week" : "Add to this week"}</button>')   /* NARROWED 25 Nov 2026 (B1, John's yes): "Add to next week" on This week so far */
     && !_laBody.includes("text-[11px] font-semibold px-2.5 py-1.5 rounded-lg text-white") && !/background: "var\(--navy\)" \}\}>spread on this week/.test(_laBody)
     && /\.btn-pri\{[^}]*background:var\(--action\);color:var\(--action-fg\);/.test(html) && /\.btn-sm\{padding:4px 10px;font-size:13px;\}/.test(html));   // REVERSED 11 Nov 2026 (D-F4, John's yes): btn-sec btn-sm, an outline button, not on the accent
  // card 3 (finding #11 + the user's yes to finding #37)
  ok("⭐ UI FIX 6 card 3: the Horizon's month line, role words, 'month is now …' note and outcome lines are 12 px (text-xs); no 9 or 10 px text is left in the Horizon",
     _hz.includes('Line<InfoTip id="la.horizon" /><div className="text-xs font-normal text-slate-400">{monthLabelAbs(horizon.from_month, months.start_year)}')
     && _hz.includes('<div className={"text-xs uppercase tracking-wide " + (role === "commit" ? "text-slate-600" : "text-slate-400")}>{roleLbl[role]')
     && _hz.includes('<div className="text-xs mt-0.5" style={{ color: "var(--red)" }}')
     // NARROWED 22 Oct 2026 (finding #40): the commit column's ' · month changed' is --bad-text on the shade, --red elsewhere
     // NARROWED 30 Nov 2026 (G1 card A15): "Month changed" is the status chip, amber, its own line under the cell's words
     && _hz.includes('<div className="text-xs tabular-nums">{status}{r.parent_changed && <span className="block" data-hz-month-changed="1"><RowStatus word="Month changed" tone="warn" /></span>}</div>')
     && !/text-\[(9|10)px\]/.test(_hz) && _hz.length > 2000);
  // 22 Oct 2026 (finding #40, the user's yes): on the commit column's shade (#E7EEFB-#FAF0EC by accent) the red words fell to
  // 4.27-4.33:1 and the amber 4.44-4.50:1; there they take the text-grade red and amber-800. Ratios computed with the WCAG formula.
  const _lum = (h) => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const _cr = (a, b) => { const x = _lum(a), y = _lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  ok("⭐ FINDING #40: in the Horizon's commit column the short / month-changed words are --bad-text and 'edited · open days' is amber-800; the other columns keep --red / amber-700",
     // NARROWED 30 Nov 2026 (G1 cards A1, A15): a short week and a changed month are the status chip, amber (a shape and a word,
     // no red words on the shade); the commit column's running week is "so far" in grey; 'edited' keeps its two ambers
     _hz.includes('<RowStatus word={`${grp(r.variance)} ${u} short`} tone="warn" />') && _hz.includes('{grp(r.actual_qty)} {u} so far</span>')
     && _hz.includes('<span className={role === "commit" ? "text-amber-800" : "text-amber-700"}>edited{role === "commit" ? " · open days" : ""}</span>')
     && _hz.includes('<RowStatus word="Month changed" tone="warn" />') && !_hz.includes(" · month changed</span>"));
  ok("FINDING #40: on the three commit-column shades (#EEF3FD Orange/Blue, #EDF1FC Blue shades, #FAF0EC Orange shades) #B91C1C and #92400E pass 4.5:1, and the old #DC2626 / #B45309 did not",
     ["#EEF3FD", "#EDF1FC", "#FAF0EC"].every(bg => _cr("#B91C1C", bg) >= 4.5 && _cr("#92400E", bg) >= 4.5 && _cr("#DC2626", bg) < 4.5)
     // the old amber fails on the unrounded Orange/Blue wash (4.497) but reads 4.51 on its rounded hex, so it is checked on the other two
     && _cr("#B45309", "#EDF1FC") < 4.5 && _cr("#B45309", "#FAF0EC") < 4.5
     && /--bad-text:#B91C1C/.test(html) && /html\[data-theme="dark"\] \.text-amber-800\{color:#FCD34D\}/.test(html));
  ok("⭐ UI FIX 6 card 3 (finding #37): the commit week's heading is text-blue-700 (the accent's darker shade, remapped per accent and look) instead of var(--navy) at 4.44:1; the commit column keeps its inline wash",
     _hz.includes('<div className={"font-semibold " + (role === "commit" ? "text-blue-700" : "text-slate-600")}>')
     && !_hz.includes('style={role === "commit" ? { color: "var(--navy)" } : {}}')
     // NARROWED 24 Nov 2026 (own look, stage 3): the wash is the column tint; text-blue-700 is the sign blue (the page's
     // Tailwind config) and Dark's the light sign blue #83A7DA (was #FFB454)
     && _hz.includes('style={role === "commit" ? { background: "var(--navy-soft-col)" } : {}}>')
     && !html.includes('[data-accent="orange-shades"] .text-blue-700')   // NARROWED 24 Nov 2026 (own look, stage 5): the per-accent remaps went with the accents
     && html.includes('blue:{50:"#F0F4F9",200:"#C2D3E8",300:"#9DB8DA",700:"#0B4EA2",800:"#083A79"}')
     && html.includes('html[data-theme="dark"] .text-blue-700{color:#83A7DA}') && !html.includes('[data-accent^="blue"] .text-blue-700'));
  // card 5 (decision 6): Rotate and One section only
  const _tdF = src.slice(src.indexOf("function DashboardToday("), src.indexOf("function DashboardStockChart("));
  const _fit = src.slice(src.indexOf("function todayFit("), src.indexOf("function DashboardToday("));
  ok("⭐ UI FIX 6 card 5: the counting rule is one small pure helper, todayFit(heights, available) — rows in order, never skipped, half a pixel forgiven — with no DOM in it",
     _fit.includes("function todayFit(heights, available){") && _fit.includes("if(!(h >= 0) || used + h > available + 0.5) break;")
     && !/document|window|getBoundingClientRect|clientHeight/.test(_fit.replace(/\/\/.*$/gm, "")));
  ok("⭐ UI FIX 6 card 5: one switch, tvList = fill (Rotate / One section) — the list is measured by a ResizeObserver on its box and its table, every row is drawn closed on the TV, and the rows past the cut are not drawn",
     // NARROWED 22 Oct 2026 (card 4, the user's yes): the switch is now `wall` — every big-screen layout, All sections too
     _tdF.includes("const tvList = wall;") && _tdF.includes("todayFit(hs, box.clientHeight - (rs[0].top - top))")
     && _tdF.includes("ro.observe(box);") && _tdF.includes("if(tb) ro.observe(tb);") && _tdF.includes("}, [tvList, T.rows]);")
     && _tdF.includes("isOpen={!tvList && todayOpen(r.key)}") && _tdF.includes('rowProps={{ className: "border-t border-slate-100" + (i >= nShown ? " today-cut" : "") }}')
     && _tdF.includes('<div ref={listBox} className="mt-3 flex-1 overflow-auto rd-scroll today-lines" data-today-fit={tvList ? "1" : undefined} style={{ maxHeight: wall ? 260 : 190 }}>')
     && /\n  \.today-lines\[data-today-fit\]\{overflow:hidden;\}\n  \.today-lines\[data-today-fit\] tr\.today-cut\{visibility:hidden;\}\n/.test(html));
  ok("⭐ UI FIX 6 card 5: under the list, inside the card, '+ N more lines today · X t' (the hidden rows' tonnes, grouped like the card's figures; 'line' for one) — drawn only when N > 0, 12 px, weight 600, muted, flex:none",
     _tdF.includes('{tvList && nMore > 0 && <div className="text-xs today-more" data-today-more={nMore}>+ {nMore} more line{nMore === 1 ? "" : "s"} today · {bigNum(moreT)} t</div>}')
     && _tdF.includes("const moreT = T.rows.slice(nShown).reduce((s, r) => s + (r.tonnes || 0), 0);")
     && /\n  \.today-more\{flex:none;margin-top:8px;padding-top:8px;border-top:1px solid var\(--line\);font-weight:600;color:var\(--muted\);\}\n/.test(html)
     && _tdF.indexOf("today-more") > _tdF.indexOf("</table>)}"));
  // NARROWED 24 Nov 2026 (own look, B1 stage 1): the bars take the small 3 px corner (rounded-sm), not rounded-full
  ok("⭐ UI FIX 6 card 5 (the user: keep the progress bars): the four figures and BOTH bars, 'This week to date' and 'Last week', are where they were and as they were",
     // NARROWED 24 Nov 2026 (own look, B1 stage 7): both bars kept, now ink (a small bar beside a status), no tone
     _tdF.includes("<Bar pct={wkPct != null ? wkPct : 0} />") && _tdF.includes('<Bar pct={acctPct != null ? acctPct : 0} />')
     && _tdF.includes('<span className="font-semibold text-slate-700">This week to date<InfoTip id="dash.week_to_date"')
     && _tdF.includes('<span className="font-semibold text-slate-700">Last week{acct && acct.week ?')
     && (_tdF.match(/<Big value=/g) || []).length === 4 && _tdF.indexOf("This week to date") < _tdF.indexOf("today-lines")
     && _tdF.includes('<div className="h-2 rounded-sm bg-slate-100 overflow-hidden mt-1.5"><div className="h-2 rounded-sm" style={{ width: `${Math.max(0, Math.min(100, pct || 0))}%`, background: "var(--ink)" }} /></div>'));
  // REVERSED 22 Oct 2026 (card 4, the user: "yes, build card 4 ... keeping the progress bars"): All sections now fits whole rows
  // like the filled layouts; the working Dashboard is still unchanged (wall false). The fill switch stays the Dashboard's.
  ok("UI FIX 6 card 4: 'All sections' fits whole rows too (tvList = wall, not fill); the working Dashboard keeps its scrolling list; the fill switch is the Dashboard's",
     _dbBody.includes('const fill = wall && wallLayout !== "all";') && /const tvList = wall;/.test(code) && !/const tvList = fill/.test(code)
     && /\n  \.dash-wall\.dash-fill \.today-lines\{max-height:none !important;overflow:hidden;\}\n/.test(html));
  // card 6 (decision 13) + the user's extra (the Avoided chip)
  ok("⭐ UI FIX 6 card 6: ZONE_HAUL is the map paint only — it appears in its definition and the Zones map's line colour, nowhere else",
     /* NARROWED 3 Dec 2026 (L4 G8 T65, card 64c; John's yes to l4-g8's five answers): 3: + the Zones key's swatch, which draws the map's own line colour */
     (code.match(/ZONE_HAUL/g) || []).length === 3 && code.includes('const ZONE_HAUL = "#C2790B";')
     && code.includes('data-zone-key-row="haul"><span style={{ background: ZONE_HAUL, width: 14, height: 3,')
     && code.includes('paint: { "line-color": ["case", ["get", "is_haul"], ZONE_HAUL,'));
  ok("⭐ UI FIX 6 card 6: the 12 haul-road words and fills read var(--haul-text) — four buttons, eight words — and the two chips sit on a solid var(--haul-soft); the see-through tint is gone",
     // NARROWED 28 Oct 2026 (simulation v2): the Zones table's "Inside a site" chip is a third haul-soft / haul-text pair (12 reads, 3 chips)
     // NARROWED 30 Nov 2026 (L4 T33, T26 card 6): the four haul buttons are sign-blue outlines with a dashed haul sample (.btn-haul), so no
     // fill reads var(--haul-text) (3 -> 0) and Stop placing keeps ZONE_ROUTING only for a routing zone; the words and chips stay (12 -> 8)
     // NARROWED 3 Dec 2026 (L4 G8 T65, card 64c; John's yes to l4-g8's five answers): the Zones table's Routing cell is plain words (Inside a site, Routes go through it) and "no routes" a plain
     // caption, so the two Zones chips and one word leave haul brown: 8 -> 5 reads, 3 -> 1 chip (the Routes table's "haul ×N")
     (code.match(/var\(--haul-text\)/g) || []).length === 5 && (code.match(/background: "var\(--haul-text\)"/g) || []).length === 0   // NARROWED 27 Oct 2026: the Zones panel's haul-road box is gone (11 reads, not 12)
     && code.includes('className={zoneDraw && isHaul(zoneForm) ? "btn-out btn-xs btn-haul" :') && code.includes('style={zoneDraw && !isHaul(zoneForm) ? { background: ZONE_ROUTING } : undefined}>')
     && html.includes(".btn-haul::before{") && (code.match(/btn-haul/g) || []).length === 4
     && (code.match(/style=\{\{ background: "var\(--haul-soft\)", color: "var\(--haul-text\)" \}\}/g) || []).length === 1
     && !code.includes("rgba(194,121,11") && (code.match(/var\(--haul-soft\)/g) || []).length === 1);
  ok("UI FIX 6 card 6: the tokens — haul-text #9A5F08 and haul-soft #FBF0DF in :root, #F0A838 and #3A2E1C in the dark block — and the dark rule that gives the four fills the control's own text colour (the navy / blue rule kept as it was)",
     /--ok-text:#047857; --warn-text:#B45309; --bad-text:#B91C1C;\n[\s\S]{0,900}?--haul-text:#9A5F08; --haul-soft:#FBF0DF;/.test(html)
     && html.includes("--ok-text:#34D399; --warn-text:#FBBF24; --bad-text:#F87171;\n    --haul-text:#F0A838; --haul-soft:#3A2E1C;")
     // REVERSED 30 Nov 2026 (L4 T33, T26 card 6): no haul fill is left, so its dark rule is gone
     && !html.includes('.text-white[style*="var(--haul-text)"]')
     && html.includes('html[data-theme="dark"] .text-white[style*="var(--navy)"],html[data-theme="dark"] .text-white[style*="var(--blue)"]{color:var(--control-fg)}')
     && !html.includes("(finding 7, open)"));
  ok("⭐ UI FIX 6 card 6 (the user's extra): the 'Avoided' chip is #B91C1C on its pink #FDE8EE (5.53:1, was #DC2626 at 4.13:1) — a fixed pair, not var(--bad-text) (#F87171 in the dark look would fail on the pink)",
     // REVERSED 24 Nov 2026 (own look, B1 stage 3): no pink tint, so no fixed pair: the plain word in --bad-text, which reads on the
     // surface in every look (light #B91C1C on white 6.47, Dark #F87171 on #1F2024 5.88); .tg-ns: no status shape, "Avoided" is a kind, not a fault
     /* REVERSED 3 Dec 2026 (L4 G8 T65, card 64c; John's yes to l4-g8's five answers): no "Avoided" chip: the Routing cell reads "Routes avoid it" in the text colour (Q-G8i, answer 3) */
     !code.includes('style={{ color: "var(--bad-text)" }}>Avoided</span>') && code.includes("return <span>Routes avoid it{nDiv > 0 && <>") && !code.includes("#FDE8EE")
     && !code.includes('color: ZONE_ROUTING }}>Avoided'));
}

// ---- 22 Oct 2026 (UI fix 7, claude/ui-fix-type): the 13 px floor file-wide (decision 4, finding #21) and fewer words ----
// The user's rule for this branch: sentences 13 px; chips, upper-case labels and a figure's second line in a cell 12 px;
// nothing under 12 px but three glyphs. And (the user, 22 Oct): "i dont want to much wording. and no info about api or
// backend stuff that should be just for the technical guide not even in the user guide".
{
  ok("⭐ UI FIX 7: no 9, 10, 10.5 or 11 px text class is left anywhere in the app (was 112 places; widened from the four slices it was declared for)",
     !/text-\[(8|9|10|10\.5|11|11\.5)px\]/.test(html));
  const _css = [...html.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].filter(m => +m[1] < 12).map(m => html.slice(Math.max(0, html.lastIndexOf("\n", m.index)), m.index + 20).trim());
  const _font = [...html.matchAll(/font:\s*(?:\d{3}\s+)?(\d+(?:\.\d+)?)px/g)].filter(m => +m[1] < 12).map(m => html.slice(Math.max(0, html.lastIndexOf("\n", m.index)), m.index + 12).trim());
  const _jsx = [...src.matchAll(/fontSize:\s*(\d+(?:\.\d+)?)\b/g)].filter(m => +m[1] < 12).map(m => src.slice(m.index, m.index + 24));
  // NARROWED 24 Nov 2026 (own look, B1 stage 2): the status shape carries no glyph now, so the stylesheet has no small text left
  ok("⭐ UI FIX 7: under 12 px only the two glyphs: the info button's 'i' (.ibtn) and the Routes chevron (▶) (the status shape has no mark)",
     _css.length === 0 && _font.length === 1 && _font[0].startsWith(".ibtn{")
     && _jsx.length === 1 && _jsx[0].startsWith("fontSize: 10 }}>▶"), JSON.stringify([_css, _font, _jsx]));
  ok("UI FIX 7: the stylesheet's small words lifted to 12 px — the Appearance menu headings, the big screen bar's labels and code tag, the rail's 'Ctrl K' (on one line) and, the user's choice (card 9), the rail's group names and count",
     html.includes(".appearance-menu h6{margin:0;font-size:12px;") && html.includes(".dash-wallbar-lbl{font-size:12px;")
     && html.includes("padding:1px 5px;font-size:12px;}") && html.includes(".rail-search kbd{font:12px ui-monospace,Consolas,monospace;white-space:nowrap;")
     && html.includes(".rail-group{font-size:12px;") && html.includes(".rail-count{font-size:12px;"));
  ok("UI FIX 7 card 1: the Locations gate list wraps (it crushed each gate into one-word columns, Delete off the card), its small words take the row's 12 px",
     src.includes('className={"flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs rounded px-1.5 py-1 " +')
     && src.includes('{g.is_default && <span className="text-slate-500">default</span>}') && src.includes("<RowMenu name={g.name || g.id}>"));   // NARROWED 27 Oct 2026: Edit and Delete in the gate's "⋯"
  // NARROWED 10 Nov 2026 (wave 3, 16 Oct item 24, mockup card 2): 260 px, since the line is named by its route's two ends
  ok("UI FIX 7 card 5: the Account table's Line column keeps 220 px and the planned quantity never breaks before its unit",
     _laBody.includes('<td className="px-3 py-2 min-w-[260px]">')
     && _laBody.includes('<td className="px-2 py-2 text-right tabular-nums font-semibold whitespace-nowrap">{grp(r.planned_qty, 1)} {unitLbl(r.unit)}</td>')
     && _laBody.includes('<div className="text-xs text-slate-400 whitespace-nowrap">{unitTriple(r.planned_units)}</div>'));
  ok("UI FIX 7 card 7: the Submit strip's 12 px labels may take two lines, so each figure sits at the foot of its cell",
     src.includes('<div key={label} className="px-3 py-2.5 flex flex-col justify-between">'));
  // the words: what left these screens, and the new lines carry no API / back-end word
  const _gone = ["HERE&rsquo;s avoid-areas parameter", "Sent to HERE as bbox:", "This is a fact about HERE&rsquo;s map", "HERE will not accept a custom speed",
    "routing this route again costs", "This route is routed by HERE end to end", "The router is never given this data", "re-routing restores HERE's ranking",
    "Changing a gate moves where HERE routes to", "Adding one costs HERE calls", "Ticked vehicles are routed through HERE",
    "The admin token is taken from the field", "Sends this area to HERE as avoid-areas", "one HERE call per leg. The count is reported as it runs",
    "A spliced road costs two HERE calls per leg", "for the profiles ticked below", "appears in cached geometry", "Run the haul-road diagnostic with"];
  ok("⭐ UI FIX 7 (the user's rule): the provider / back-end sentences are gone from the Data pages and the route row (" + _gone.length + " checked)",
     _gone.every(t => !src.includes(t)), _gone.filter(t => src.includes(t)).join(" | "));
  const _new = ["Rates are added together. Blank = the target rate from Config, marked \"target\".", "Printed on the route sheet and on the public map's route card.",
    "Follow the drawing: not on the map yet (default)", "Follow the map: already on it", "Order = the outbound direction; the return leg uses them in reverse.",   // REVERSED 2 Dec 2026 (L4 T42, data pages finding 9): plain words
    "A one-way gate serves its own direction only. After changing a gate, press Route again (in the row's ⋯) before reading the distances.",   // REVERSED 2 Dec 2026 (L4 T42, data pages finding 9): the control's own name
    "† haul road at its set speed",   // REVERSED 26 Nov 2026 (C3): the legend is short
    "Click a marker to edit it, or drag it to move it. Deleting a location deletes its routes.",
    "Blank = not known. Opening stock = what was there at the start. Over capacity is flagged, never blocked.",
    "Where lorries join the public road. Blank = the marker.", "No gates yet: routes use the access gate above, or the marker.",
    "An area with dates. Ticked <strong>Affects routing</strong>, routes avoid it; a haul road, routes go through it.",   // NARROWED 27 Oct 2026
    "Routes avoid this area; routes that cross it are worked out again.", "Saving works out again every route that crosses this zone.",
    "Unticking a vehicle deletes its route and alternatives here."];   // NARROWED 27 Oct 2026: the legend's "One colour here" sentence left the screen
  ok("⭐ UI FIX 7: the new lines are on the screens and carry no API / back-end word (HERE, bbox, factors, probe, stored, cached, token, parameter, endpoint, server)",
     _new.every(t => src.includes(t)) && _new.every(t => !/\b(HERE|bbox|factors|probe|stored|cached|token|parameters?|endpoint|server|API|JSON)\b/.test(t)),
     _new.filter(t => !src.includes(t)).join(" | "));
  ok("UI FIX 7: what left the screens and is still worth knowing is in the technical guide, T2 'What the screens leave out'",
     _tg.includes('<h2 id="t2-left-out">What the screens leave out</h2>') && _tg.includes("Splice is always right and costs two calls a leg")
     && _tg.includes("A route with haul roads attached costs <code>here_calls_per_bake</code>"));
  // 22 Oct 2026 (UI fix 7, follow-up): the guide's older lines no longer describe the card and the note this branch removed
  ok("UI FIX 7: the technical guide no longer places Diagnostics on Data → Routes or an admin-token note under the Locations form",
     !_tg.includes("<strong>Diagnostics</strong> (Data → Routes) shows") && !_tg.includes("The Data → Locations note now points at the field")
     && !_tg.includes("tab and the Diagnostics panel)") && _tg.includes("<strong>Diagnostics</strong> left Data → Routes on 22 Oct 2026"));
}

// ---- 22 Oct 2026 (claude/error-words): a failed reply in words, never a status number or the raw reply ----------------
// The approved mockup notes\ui-fix-errors-mockup-1022\ (Q1–Q4 as recommended): about 50 failure paths printed "403",
// "(500)", "error 502", a half-stripped {"detail":…} body or the first 140 characters of an HTML page. Now every one says
// "what did not happen." + ONE sentence from errWords, and the raw reply goes to console.warn. The guard below fails on any
// way a status or a raw reply could reach a visible string again; the second half runs the helper on each rule of the table.
{
  const ERR_RAW = [
    [/\$\{(?:r|res|cr|dr|br|e)\.status\b/, "a status number in a template string"],
    [/\(\$\{e\}\)/, "a caught value printed as '(${e})'"],
    [/`error \$\{/, "'error ${…}'"],
    [/String\((?:r|res|cr|dr)\.status\)/, "a status number as a message"],
    [/\.text\(\)\)\.slice\(|\bt\.slice\(0, ?\d+\)|\btxt\.(?:slice|replace)\(/, "a slice of the raw reply"],
    [/\^\\\{"detail":"/, "a half-stripped {\"detail\":…} body"],
    [/j\.error \|\| res\.status/, "a bare status when the reply had a sentence"],
    [/admin token rejected/, "the old 'admin token rejected'"],
    [/e\.status \|\| "no answer"/, "'(no answer)' / a status in brackets"],
    [/"[^"\n]*: " \+ \(?e\.message\b/, "a prefix joined to e.message (bypassing errSay)"],
    [/`[^`\n]*\$\{e\.message\}/, "e.message in a template (bypassing errMsg)"],
  ];
  // the one kept: the Config JSON editor's own parse error is about the text the person typed, not a reply
  const _errSrc = src.replace('setRawErr("Not valid JSON: " + e.message)', "");
  for (const [re, what] of ERR_RAW) {
    const hit = _errSrc.match(re);
    ok(`⭐ ERROR WORDS: no failure message carries ${what}`, !hit, hit ? hit[0] : "");
  }
  ok("ERROR WORDS: the Config JSON editor keeps its own parse error (the person's text, not a reply)", src.includes('setRawErr("Not valid JSON: " + e.message)'));

// 28 Oct 2026 (task 0d, John's yes to notes\collision-time-mockup-1028, card 5): the busy-hours line under a route's options
{
  const ra = src.slice(src.indexOf("function RouteAnalysis("), src.indexOf("// Material categories a location supplies"));
  ok("BUSY HOURS: the route's options read /collision-hours once per route", ra.includes("/collision-hours`)") && ra.includes("}, [routeId]);"));
  ok("BUSY HOURS: the line shows only when every collision has its hour and an alternative is offered",
     ra.includes("busy && busy.shown && (busy.offers || []).map(") && ra.includes("data-busy-hours={o.alt}"));
  ok("BUSY HOURS: counts against counts with the years, in a few words",
     ra.includes("Peak hours, weekdays: ") && ra.includes("had\n                fewer collisions on it.")
     && ra.includes("`${b.from}–${b.to}: ${b.alt} against ${b.route}.`") && ra.includes("{busy.period}."));
  ok("BUSY HOURS: offered, never applied: no button and no write in the line (task 0c's choice comes later)",
     !/Use (Alt|it) in these hours/.test(src) && !/collision-hours[^\n]*method/.test(ra));
  ok("BUSY HOURS: no rate, score or verdict word in the line",
     !/(risk|safer|safest|dangerous|rate\b|per (km|mile)|predict)/i.test(ra.slice(ra.indexOf("Peak hours, weekdays"), ra.indexOf("Peak hours, weekdays") + 400)));
  ok("BUSY HOURS: a failed read shows nothing and goes to the console only", ra.includes('.catch(e => { console.warn("Wayscope:", e); });'));
}
  for (const f of ["const ERR_WORDS = {", "function errSentence(", "function errWords(", "function errLog(", "function errOf(",
                   "async function errFrom(", "async function okJSON(", "function errMsg(", "function errSay("])
    ok(`ERROR WORDS: the helper ${f.replace(/[({ =]+$/, "")} is defined once`, src.split(f).length === 2);
  ok("ERROR WORDS: the raw reply goes to the console, the first 2,000 characters",
     src.includes('console.warn("Wayscope:", where || "", status, typeof body === "string" ? body.slice(0, 2000) : body)'));
  const _uses = (src.match(/\berrSay\(/g) || []).length, _okj = (src.match(/\bokJSON\b/g) || []).length, _ef = (src.match(/\berrFrom\(/g) || []).length;
  ok("ERROR WORDS: the paths go through the helper (errSay ≥ 45, okJSON ≥ 15, errFrom ≥ 25)", _uses >= 45 && _okj >= 15 && _ef >= 25, `errSay ${_uses} · okJSON ${_okj} · errFrom ${_ef}`);
  ok("ERROR WORDS: Route all's retry says 'did not answer' with no status, and its last try a sentence",
     src.includes("say(`Wayscope did not answer. Trying again in ${wait} s (${attempt + 1} of ${ROUTE_RETRY_S.length})…`);")
     && src.includes("throw new Error(`No answer after ${attempt + 1} tries.`);")
     // NARROWED 23 Nov 2026 (claude/working-list): refused because another long job is running, the server's one sentence
     // is shown alone (workBusy); any other stop keeps this message
     && src.includes("setRouteMsg(workBusy(e) || `Routing the whole network stopped. ${errMsg(e)} Routes already worked out are kept, so you can run it again.`);"));
  ok("ERROR WORDS: the code sign-in still tells a wrong code from a failure (e.status, as okJSON throws)",
     src.includes(`.catch(e => setErr(e && e.status === 401 ? "That access code isn't recognised." : errSay("Couldn't sign in.", e)))`));

  // ---- the helper itself, run in a sandbox on each row of the mockup's rule table ----
  const a = src.indexOf("const ERR_WORDS = {"), bEnd = src.indexOf("\n", src.indexOf("function errSay("));
  const vm = require("vm");
  const logs = [];
  const box = { console: { warn: (...x) => logs.push(x) } };
  let H = null;
  try {
    vm.createContext(box);
    vm.runInContext(src.slice(a, bEnd) + "\n;this.H = { ERR_WORDS, errWords, errMsg, errOf, errSay, errSentence };", box);
    H = box.H;
  } catch (e) { ok("ERROR WORDS: the helper runs on its own", false, e.message); }
  if (H) {
    const W = H.ERR_WORDS;
    const html502 = '<!DOCTYPE html><html lang="en"><head><title>502 Bad Gateway</title></head><body><h1>Bad Gateway</h1></body></html>';
    const rows = [
      ["403 'bad or missing admin token' → the admin sentence (Q1)", H.errWords(403, '{"detail":"bad or missing admin token"}'), W.admin],
      ["403 'admin access is not configured — set ADMIN_TOKEN' → the admin sentence", H.errWords(403, '{"detail":"admin access is not configured — set ADMIN_TOKEN"}'), W.admin],
      ["403 with no sentence → the admin sentence", H.errWords(403, ""), W.admin],
      ["403 from a planner-only check keeps its own sentence (Q1)", H.errWords(403, '{"detail":"Team 1 cannot approve or reject"}'), "Team 1 cannot approve or reject."],
      ["400 'zone not found' → capitalised, full stop", H.errWords(404, '{"detail":"zone not found"}'), "Zone not found."],
      ["a sentence that ends itself is left alone", H.errWords(400, '{"detail":"Your current password isn\'t right."}'), "Your current password isn't right."],
      ["a 200 with {error} (the Data writes) → its sentence", H.errWords(200, { error: "route id 'R041' already exists" }), "Route id 'R041' already exists."],
      ["422, a list of field problems → the form sentence", H.errWords(422, '{"detail":[{"type":"missing","loc":["body","doc"],"msg":"Field required"}]}'), W.invalid],
      ["a detail that is an object of sentences → its first sentence", H.errWords(400, { detail: { staff: "That address already has a staff login." } }), "That address already has a staff login."],
      ["404 with no sentence", H.errWords(404, ""), W.notFound],
      ["429 with no sentence", H.errWords(429, ""), W.tooMany],
      ["401 with no sentence", H.errWords(401, ""), W.signedOut],
      ["500 'Internal Server Error' (plain text) → the failure sentence (Q2)", H.errWords(500, "Internal Server Error"), W.failed],
      ["502, Render's HTML page → the failure sentence", H.errWords(502, html502), W.failed],
      ["no answer (status 0)", H.errWords(0, ""), W.noAnswer],
      ["errMsg: fetch's own TypeError → no answer", H.errMsg(new TypeError("Failed to fetch")), W.noAnswer],
      ["errMsg: a TypeError from a fault in the page → the failure sentence, not 'no answer'", H.errMsg(new TypeError("x is undefined")), W.failed],
      ["errMsg: a reply that is not JSON (SyntaxError) → the failure sentence", H.errMsg(new SyntaxError("Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON")), W.failed],
      ["errMsg: postJSON's {status: 0} → no answer", H.errMsg({ status: 0, detail: "" }), W.noAnswer],
      ["errMsg: postJSON's {status, detail} → the sentence", H.errMsg({ status: 400, detail: "Your current password isn't right." }), "Your current password isn't right."],
      ["errMsg: a bare status (an old Promise.reject) → words", H.errMsg(500), W.failed],
      ["errMsg: a sentence this page threw → as a sentence", H.errMsg(new Error("3 leg(s) left and not falling")), "3 leg(s) left and not falling."],
      ["errMsg: an Error errOf made passes unchanged", H.errMsg(H.errOf(403, { detail: "bad or missing admin token" })), W.admin],
      ["errOf with a tail keeps one full stop at the end", H.errOf(400, { error: "gate is used by routes" }, " (R001, R004)").message, "Gate is used by routes (R001, R004)."],
      ["errSay: what did not happen + why (card 1)", H.errSay("Not deleted.", H.errOf(403, { detail: "bad or missing admin token" })), "Not deleted. Not allowed: sign in as an admin."],
      ["errSay: card 3 (the export's 500)", H.errSay("Export failed.", H.errOf(500, "Internal Server Error")), "Export failed. Wayscope could not do this just now. Try again in a minute."],
    ];
    for (const [label, got, want] of rows) ok(`⭐ ERROR WORDS (helper): ${label}`, got === want, JSON.stringify(got));
    const all = rows.map(r => r[1]).join(" | ");
    ok("🔴 ERROR WORDS (helper): no answer shows a status number, JSON or HTML", !/\b[45]\d\d\b|[{}<>]|"detail"/.test(all), all);
    ok("ERROR WORDS (helper): the raw reply was written to the console (errOf logs what it was given)",
       logs.some(l => l[0] === "Wayscope:" && l[2] === 403) && logs.some(l => l[0] === "Wayscope:" && l[2] === 500 && l[3] === "Internal Server Error"));
  }
}

// ---- 22 Oct 2026 (UI fix 8, claude/ui-fix-callouts; mockup notes\ui-fix-callouts-mockup-1022\ approved) ----------------
// Config -> Map and bulletin: the two Fetch now / Fetch again buttons asked for "btn btn-secondary", classes the app never
// defined, so they drew as plain text. They take the app's secondary button, btn-sec, like the rest of Config.
{
  const _panel = (name) => { const i = src.indexOf(`function ${name}(`); return i < 0 ? "" : src.slice(i, src.indexOf("\nfunction ", i + 10)); };
  const _cp = _panel("CommunityPanel"), _hp = _panel("CollisionPanel");
  ok("🔴 UI fix 8: no 'btn-secondary' (a class the app never defines) anywhere in the app", !/btn-secondary/.test(html));
  ok("🔴 UI fix 8: the app defines no '.btn{' / '.btn-secondary' rule either (btn-sec is the secondary button)", !/\.btn\{|\.btn-secondary\b/.test(html) && /\.btn-sec\{display:inline-block;/.test(html));
  for (const [nm, body] of [["CommunityPanel", _cp], ["CollisionPanel", _hp]]) {
    // NARROWED 2 Dec 2026 (L4 T59, G8 card 58b): the community panel's button is an outline (btn-out), the page's one fill being Save
    ok(`⭐ UI fix 8: ${nm}'s Fetch now / Fetch again is a ${nm === "CommunityPanel" ? "btn-out" : "btn-sec"} button, disabled while a fetch runs`,
       body.includes(`<button type="button" className="${nm === "CommunityPanel" ? "btn-out" : "btn-sec"}" disabled={st.state === "running"} onClick={start}>{st.fetched_at ? "Fetch again" : "Fetch now"}</button>`));
    ok(`UI fix 8: ${nm} has no bare 'btn' class left`, body.length > 0 && !/className="btn[ "]/.test(body));
  }
}

// 22 Oct 2026 (UI fix 8 branch): the abnormal loads page (#124) merged after the ERROR WORDS guard (#125) with two raw-status
// messages ("Not done (403)." / "error 500"), which turned main's CI red. Its fetches now go through the shared helper.
{
  const i = src.indexOf("function AbnormalPage("), _ab = i < 0 ? "" : src.slice(i, src.indexOf("\nfunction ", i + 10));
  ok("🔴 ERROR WORDS (abnormal loads): the page's call() throws errOf(status, reply), its documents errFrom(r)",
     _ab.includes("if(!r.ok) throw errOf(r.status, j);") && _ab.includes("if(!r.ok) throw await errFrom(r);"));
  ok("🔴 ERROR WORDS (abnormal loads): what the page shows goes through errMsg (load and act), never a bare e.message",
     _ab.includes(".catch(e => { setErr(errMsg(e)); });") && _ab.includes("setNote({ ok: false, text: errMsg(e) })") && !/r\.status\}|text: e\.message|setErr\(e\.message\)/.test(_ab));
}

// 23 Oct 2026 (UI fix 9, decision 16 + audit #38): a Data table row opens from the keyboard through a real button on its name
// (Locations, Zones) or its code (Routes); the row click stays for a mouse; the editor's heading takes the focus. dom_frontend
// presses the buttons; these pin the source.
{
  const i = src.indexOf("function DataManagement("), dm = i < 0 ? "" : src.slice(i, src.indexOf("\nfunction ", i + 10));
  ok("⭐ UI FIX 9: the CSS has .row-open (looks like the text: inherit font and colour, no border or background, 24 px tall) with a 2 px var(--navy) focus ring",
     /\.row-open\{font:inherit;color:inherit;background:none;border:0;[^}]*min-height:24px;/.test(html)
     && html.includes(".row-open:focus-visible{outline:2px solid var(--navy);outline-offset:2px;}"));
  ok("UI FIX 9: the editor heading's ring shows for the keyboard only (.ed-head:focus none, :focus-visible the navy ring)",
     html.includes(".ed-head:focus{outline:none;}") && html.includes(".ed-head:focus-visible{outline:2px solid var(--navy);"));
  // NARROWED 27 Oct 2026 (P5): an admin reads "Edit <name>"; anyone else "Show <name> on the map" (no editor opens)
  ok("⭐ UI FIX 9 LOCATIONS: the name is a <button type=button className=row-open data-loc-open> named `Edit ${l.name}`, opening through openLocFromKeys",
     dm.includes('<button type="button" className="row-open" data-loc-open={l.id} aria-label={canEdit ? `Edit ${l.name}` : `Show ${l.name} on the map`}')
     && dm.includes("onClick={(e) => { e.stopPropagation(); openLocFromKeys(l.id); }}>{l.name}</button>"));
  ok("⭐ UI FIX 9 ZONES: the zone's name is a button named `Edit ${z.name}`, opening through openZoneFromKeys (the row offered only Delete)",
     dm.includes('<button type="button" className="row-open" data-zone-open={z.id} aria-label={canEdit ? `Edit ${z.name}` : `Show ${z.name} on the map`}')
     && dm.includes("onClick={(e) => { e.stopPropagation(); openZoneFromKeys(z); }}><span>{roadPlates(z.name)}</span></button>"));   // 24 Nov 2026 (own look, road plates): the name with its road number on a plate, own_look_plates.js
  ok("⭐ UI FIX 9 ROUTES: the route's code is a button named `Show ${r.id} on the map` that picks it (selectRoute), so Route sheet / Collision evidence work from the keyboard",
     dm.includes('<button type="button" className="row-open" data-route-open={r.id} aria-label={`Show ${r.id} on the map`}')
     && dm.includes("onClick={(e) => { e.stopPropagation(); selectRoute(r.id); }}>{r.id}</button>"));
  ok("UI FIX 9: the three row clicks are kept for a mouse (locateNode, selectRoute, editZone on the <tr>)",
     dm.includes("<tr key={l.id} onClick={() => locateNode(l.id)}") && dm.includes("<tr onClick={() => selectRoute(r.id)}") && dm.includes("<tr key={z.id} onClick={() => editZone(z)}"));
  ok("UI FIX 9: the open row's button says so (aria-current) in all three tables",
     // NARROWED 3 Dec 2026 (L4 G8 T65, card 64a): Locations' picked row is locPicked (an admin's open row OR a reader's pick)
     dm.includes('aria-current={locPicked(l.id) ? "true" : undefined}') && dm.includes("const locPicked = (id) => !!((form && form.id === id) || (!form && readLoc && readLoc.id === id));")
     && dm.includes('aria-current={selected === r.id ? "true" : undefined}')
     && dm.includes('aria-current={zoneSel === z.id ? "true" : undefined}'));
  ok("UI FIX 9: both editor headings take the focus (ref + tabIndex -1 + ed-head); the zones panel's only while a zone is open",
     // NARROWED 3 Dec 2026 (L4 G8 T65, cards 64a, 64b): the Locations panel's own head is the editor's heading while a form is open
     dm.includes('<div ref={form ? locHeadRef : undefined} tabIndex={form ? -1 : undefined} className={"text-sm font-semibold text-slate-700" + (form ? " ed-head" : "")}') && dm.includes('<div ref={zoneHeadRef} tabIndex={zoneForm ? -1 : undefined} className="ed-head '));
  ok("UI FIX 9: the focus goes back when an editor closes: to the name it was opened from, else the table (Locations) or the first zone",
     dm.includes("const el = document.querySelector(back.sel) || (back.fallback && document.querySelector(back.fallback));")
     && dm.includes(`fallback: '[aria-label="Locations table"]'`) && dm.includes('fallback: "[data-zone-open]"'));
  ok("UI FIX 9: no <tr> in the Data tables is a tab stop", !/<tr[^>]*tabIndex/.test(dm));
  ok("⭐ UI FIX 9 card 4 (#38): + Add gate is var(--navy) text (was var(--blue), 3.67:1); no text-[color:var(--blue)] left in the Data pages",
     /text-\[color:var\(--navy\)\] hover:underline">[^\n]*\n\s*\+ Add gate/.test(dm) && !dm.includes("text-[color:var(--blue)]"));
}

// ---- 23 Oct 2026: the Teams tab and the team words (claude/team-words; John: the limit stays six, admins only) -----
{
  const pill = (code.match(/function IptPill\(\{ ipt \}\)\{[\s\S]*?\n\}/) || [""])[0];
  ok("🔴 TEAM WORDS: the team pill has no tooltip (it showed the raw id, e.g. IPT3); the name is the whole pill",
     pill.includes("{teamName(k)}</span>") && !/title=\{k\}/.test(pill) && !/title=/.test(pill));
  const up = (code.match(/function UsersPage\(\{ access \}\)\{[\s\S]*?\n\}\n/) || [""])[0];
  ok("TEAMS: the Users page has a Teams tab (the tenant's word), between People and Demo leads",
     // NARROWED 31 Oct 2026 (task 4a, PR 3c): + Client reviewers, between the teams and Demo leads
     up.includes('const tabs = [["people", "People"], ["teams", TEAMS()], ["reviewers", "Client reviewers"], ["leads", "Demo leads"], ["activity", "Activity"]];'));
  ok("TEAMS: the tab reads and writes /admin/teams with the same qs() as the rest of Users (the token only for a code sign-in)",
     up.includes("call(`/admin/teams${qs()}`)") && up.includes('call(`/admin/teams${qs()}`, "POST", { label: newTeam.trim() })')
     && up.includes('call(`/admin/teams/${editTeam.id}${qs()}`, "PATCH", { label: editTeam.label })')
     && up.includes('call(`/admin/teams/${t.id}${qs()}`, "PATCH", { active: on })'));
  const tb = (up.match(/\{tab === "teams" && teamRows && \([\s\S]*?\n          \)\}/) || [""])[0];
  ok("🔴 TEAMS: the tab shows a team by its label only: t.id is a value for the buttons, never rendered",
     tb.length > 500 && tb.includes("{t.label}") && !/\{t\.id\}/.test(tb.replace(/key=\{t\.id\}/g, "")) && !/IPT\d/.test(tb));
  ok("TEAMS: Rename, Stop using and Use again are named for the team; the full case is one sentence",
     tb.includes("aria-label={`Rename ${t.label}`}") && tb.includes("aria-label={`Stop using ${t.label}`}") && tb.includes("aria-label={`Use ${t.label} again`}")
     && tb.includes("All {teamRows.max} {TEAM().toLowerCase()} places are used."));
  ok("TEAMS: a change goes straight into the app's team words (TEAM_LABELS), so the names follow without a reload",
     up.includes("(j.teams || []).forEach(t => { TEAM_LABELS[iptKey(t.id)] = t.label; });"));
  ok("TEAMS: the Activity tab words the two writes", code.includes('[/^admin\\/teams\\/[^/]+$/, "Changed a " + TEAM().toLowerCase()], [/^admin\\/teams$/, "Added a " + TEAM().toLowerCase()],'));
}

// ---- UI fix 10 (27 Oct 2026): the last UI-audit failures ----------------------------------------------------------
{
  ok("UI FIX 10 (1): the phone day button's spoken name starts with what it shows (Mon 26 October), not Monday 26 October (WCAG 2.5.3)",
     src.includes('const phDayLabel = (iso) => { const d = new Date(iso + "T00:00:00"); return `${dayName(iso)} ${d.getDate()} ${LONG_MONTH[d.getMonth()]}`; };')
     && src.includes('aria-label={phDayLabel(iso) + (iso === today ? ", today" : "")}')
     && src.includes('{dayName(iso)}{" "}<b>{dayNum(iso)}</b>') && !src.includes('aria-label={phDayWords(iso)') && src.includes('<b>{phDayWords(shown)}</b>'));
  ok("UI FIX 10 (2): a chip on a washed row (a selected row, the Account's rose short row) has a plain surface tint; the rule is light-look only and the dark remap is untouched",
     html.includes('html:where(:not([data-theme="dark"])) :where(.bg-blue-50,[style*="rgba(191, 46, 85"],[style*="rgba(191,46,85"]) :where([style*="--navy-soft"],[style*="rgba(37, 99, 235, 0.08)"],[style*="rgba(37,99,235,.08)"]){background:var(--surface) !important}')); // NARROWED 27 Oct (same day): the CatChips tint is a literal rgba, so the rule matches it too
  const errBoxes = src.match(/borderColor: "var\(--red\)", color: "var\(--[a-z-]+\)", background: "rgba\(191,46,85,\.06\)"/g) || [];
  ok("UI FIX 10 (3): the Look-ahead's two red error boxes read --bad-text (5.89:1 on the rose), not --red (4.39:1); the save message too",
     // NARROWED 30 Nov 2026 (G1 card A3): the two rose boxes are gone; a failed read is LaLoadErr, ink words by the red status square
     errBoxes.length === 0 && src.includes("function LaLoadErr({ err, onRetry }){")
     && src.includes('color: msg.ok ? "var(--ok-text)" : "var(--bad-text)", background: msg.ok'));
  ok("UI FIX 10 (4): the pour block's dimming reaches its labels only, so the note under it stays at full strength",
     html.includes(".sim-pour.sim-off{opacity:1;} .sim-pour.sim-off>label{opacity:.6;}") && html.includes(".sim-off{opacity:.6;}"));
  ok("UI FIX 10 (7): the Dashboard's two month boxes are 44 px tall on a phone and unchanged at a desk",
     html.includes("@media (max-width:767px){.dash-sel{min-height:44px;}}")
     && src.includes('<select className={sel + " dash-sel"} value={fromM}') && src.includes('<select className={sel + " dash-sel"} value={toM}'));
}

// ---- report ------------------------------------------------------------------
// ---- 27 Oct 2026: the final UI pass — one row-action pattern, the ESDAL sheet gone, fewer words (the user: minimal and clear;
//      the haulier plans and applies in their own software; notes/ui-fix-actions-mockup-1027, yes to all) ----
{
  // the script with its comments stripped (block, JSX and whole-line or trailing // comments): what a screen can print
  const _nc27 = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/gm, "$1");
  ok("⭐ 27 Oct: RowMenu — the Forecasts page's details.row-menu made general: a named '⋯' summary, the items plain buttons, a note under them",
     src.includes("function RowMenu({ name, note, children }) {") && src.includes("<summary className=\"row-dots\" aria-label={`More actions for ${name}`} title=\"More actions\"></summary>")
     && html.includes('.row-menu summary.row-dots::before{content:"⋯";}') && !html.includes('.row-menu summary::before') && html.includes('.row-x::before{content:"×";}')   // NARROWED 27 Oct 2026 (audit #41 / #42): the glyphs are CSS content
     && (src.match(/className="row-x"[^\n]*?>×<\/button>/g) || []).length === 0   // the info / guide / chip × buttons keep their text (not row controls)
     && src.includes('<div className="row-menu-list" onClick={pick}>{children}{note ? <div className="row-menu-note">{note}</div> : null}</div>')
     && src.includes('l.style.position = "fixed";') && src.includes('else { l.style.left = "auto"; l.style.right = Math.max(8, vw - r.right) + "px"; }')   // NARROWED 9 Nov 2026 (2.1-9b): the pinning is one shared hook, useRowMenuPlace; a trip's menu opens under its left edge
     && src.includes('window.addEventListener("scroll", shut, true); window.addEventListener("resize", shut);')
     && src.includes("if (b && !b.disabled && ref.current) ref.current.open = false;")
     && src.includes('document.addEventListener("click", e => { document.querySelectorAll("details.row-menu[open]").forEach(d => { if (!d.contains(e.target)) d.open = false; }); });')
     && src.includes('if (e.key === "Escape") document.querySelectorAll("details.row-menu[open]").forEach(d => { d.open = false; });'));   // 27 Oct, after the Chrome check: pinned to the screen, closes after a pick / on scroll / a click elsewhere / Escape
  ok("⭐ 27 Oct: the Abnormal loads actions cell keeps the next-step button and its '⋯' on one line (the table's other cells wrap)",
     html.includes(".al-tbl td[data-al-actions]{white-space:nowrap;}"));
  const menus = (src.match(/<RowMenu name=\{[^}]+\}/g) || []);
  // NARROWED 29 Oct 2026 (task 3a): + Plan → Pours (Edit, Cancel the pour / Plan again, Delete…) — nine
  // NARROWED 31 Oct 2026 (task 4a, PR 3a): + Plan → CLP documents — ten
  // NARROWED 31 Oct 2026 (task 4a, PR 3b): 11 — + each open task's "⋯" (Edit, Delete…) in a CLP's Notes and tasks
  // NARROWED 31 Oct 2026 (task 4a, PR 3c): 13 — + Users → Client reviewers: the groups' and the reviewers' "⋯"
  // NARROWED 31 Oct 2026 (task 4c, PR 2): 14 — + each Site layout phase's "⋯" (Name and months, Copy to a new phase, Delete…)
  // NARROWED 31 Oct 2026 (task 4c, PR 3): 15 — + each pinned picture's "⋯" (Move corners, Fit to screen, Rename, every phase, Delete…)
  // NARROWED 5 Nov 2026 (group 6): 16 — + each concern's "⋯" (Open, Reopen, Delete the personal details…)
  ok("⭐ 27 Oct: the '⋯' on six tables — Abnormal loads (with its note), Routes, Zones, the gates list, the logins, the demo leads, the teams",
     // NARROWED 30 Nov 2026 (L4 T33, T26 card 8): 16 -> 20, Delete moved into a ⋯: a concern's personal details, a CLP note, a reviewer's task and note
     menus.length === 20 && src.includes("<RowMenu name={`the personal details of ${one.id}`}>") && src.includes("<RowMenu name={`the note by ${n.by}, ${clpWhen(n.at)}`}>")
     && src.includes("<RowMenu name={`the task ${x.words.slice(0, 60)}`}>") && src.includes("<RowMenu name={`your note of ${clpWhen(x.at)}`}>")
     && src.includes("<RowMenu name={c.id}>") && src.includes("<RowMenu name={p.name}>") && src.includes("<RowMenu name={g.name}>") && src.includes("<RowMenu name={x.words.slice(0, 60)}>") && src.includes('<RowMenu name={c.name + " · " + teamWord(c)}>') && src.includes("<RowMenu name={p.place || p.id}>") && src.includes("<RowMenu name={g.routeId} note={`Submitted by ") && src.includes("<RowMenu name={m.name} note={m.created_by ?") && src.includes("<RowMenu name={r.id}>") && src.includes("<RowMenu name={z.name || z.id}>")
     && src.includes("<RowMenu name={g.name || g.id}>") && (src.match(/<RowMenu name=\{u\.name\}>/g) || []).length === 3 && src.includes("<RowMenu name={t.label}>"), String(menus.length));
  ok("⭐ 27 Oct: Abnormal loads — one filled button for the forward step (AL_FORWARD: pending → approved → notified → moved; withdrawn → pending), the rest in the menu, Withdraw and Delete red and asking first",
     src.includes('const AL_FORWARD = { pending: "approved", approved: "notified", notified: "moved", withdrawn: "pending" };')
     && src.includes("const forwardOf = (m) => (canApprove && nextOf(m).includes(AL_FORWARD[m.status])) ? AL_FORWARD[m.status] : null;")
     // NARROWED 30 Nov 2026 (L4 T33, T26 card 1): the forward step is a sign-blue OUTLINE; the page keeps its one fill
     && src.includes('{forwardOf(m) && <button type="button" className="btn-out btn-sm mr-1" disabled={busy} onClick={() => setStatus(m, forwardOf(m))}>{AL_NEXT_WORD[forwardOf(m)]}</button>}')
     && src.includes('{nextOf(m).includes("withdrawn") && <button type="button" disabled={busy} style={{ color: "var(--red)" }} onClick={() => withdraw(m)}>Withdraw…</button>}')
     && src.includes('{canDelete(m) && <button type="button" disabled={busy} style={{ color: "var(--red)" }} onClick={() => del(m)}>Delete…</button>}')
     && src.includes('const withdraw = (m) => { if (!window.confirm(`Withdraw "${m.name}"?') && !src.includes('className="link-btn" disabled={busy} onClick={() => startEdit(m)}>Edit</button>'));
  // NARROWED 29 Oct 2026 (3b-2): 5 — + a Reinforcement ratios row on Config → Materials
  // NARROWED 31 Oct 2026 (task 4a, PR 3a): 6 — + a stage row on Config → Planning → CLP document
  ok("27 Oct: a list row that only loses a line has a named '×' (.row-x): the time bans, the typed pinch points, the peak bands, a gate's shut times, a reinforcement ratio; no red Remove link is left",
     (src.match(/className="row-x" aria-label=\{`Remove /g) || []).length === 6 && html.includes(".row-x{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;")
     && !src.includes('className="link-btn" style={{ color: "var(--red)" }}') && !src.includes(">Remove</button>"));
  ok("27 Oct: the Routes column head is for a screen reader only; the Delete and Withdraw items end in an ellipsis because a confirm follows",
     src.includes('<th className="px-3 py-2 text-right font-semibold"><span className="sr-only">Actions</span></th>')
     // NARROWED 29 Oct 2026 (task 3a): + the Pours page's Delete… — five
     // NARROWED 31 Oct 2026 (task 4a, PR 3b): + a CLP task's Delete… — six
     // NARROWED 31 Oct 2026 (task 4a, PR 3c): + a client group's and a reviewer's Delete… — eight
     // NARROWED 31 Oct 2026 (task 4c, PR 2): + a Site layout phase's Delete… — nine
     // NARROWED 31 Oct 2026 (task 4c, PR 3): + a pinned picture's Delete… — ten (asked in the panel: the editor has no pop-ups)
     // NARROWED 30 Nov 2026 (L4 T33, T26 card 8): + a CLP note's, a reviewer's task's and a reviewer's note's Delete…, now in a ⋯ — thirteen
     && (src.match(/>Delete…<\/button>/g) || []).length === 13 && src.includes('onClick={() => deletePhase(p)}>Delete…</button>') && src.includes('onClick={() => setPicAsk(p.id)}>Delete…</button>') && src.includes('onClick={() => delTask(x)}>Delete…</button>') && src.includes('onClick={() => deleteRoute(r.id)}>Delete…</button>')
     && src.includes('onClick={() => remove(p)}>Delete…</button>'));
  ok("⭐ 27 Oct: the words — every lead is one line; the foot of Abnormal loads prints the advice line only; no screen prints a decision code in brackets",
     src.includes('? "Approve or reject each line; approved lines feed the public map, the Look-ahead and the Dashboard."')
     && src.includes('subtitle="One vehicle per line; a split across two vehicles is two lines." />') && !src.includes("One vehicle per line: save a haul that uses two vehicle types as two lines.")
     && src.includes('? "Origin → destination pairs, routed for a lorry both ways."') && src.includes('subtitle={`Who can sign in, and as which ${TEAM().toLowerCase()} or role.`}')
     && !src.includes("To set up per-person sign-in: add yourself below as an Admin") && src.includes('subtitle={ro ? "The numbers every figure is computed from." : "The numbers every figure is computed from. Changes apply on save, for everyone."}')   // NARROWED 9 Nov 2026 (card 10): a reader is told nothing about saving
     && src.includes('data-al-words="1">{words.advice}</p>') && !src.includes("{words.not_modelled} {words.counted_apart}")
     && !/\(D\d{2,3}[,)]/.test(_nc27) && !_nc27.includes("Movements = loads per working day")   // comments may cite a decision; no screen text does
     && src.includes("Not routed yet for <strong>{vehLabel(vehicle)}</strong>: no vehicles figure until a planner routes it.")
     // NARROWED 30 Nov 2026 (G1 card A19): the phone's one line in the desk-only card's words
     // NARROWED 30 Nov 2026 (L4 T35, L25): the one line's words
     && src.includes("<p className=\"ph-note ph-desk-line\" style={{ marginTop: 12 }}>To type figures or confirm the week, open it on a computer or a tablet.</p>"));
  ok("27 Oct: what left the screens is in the guides — §4.1 the formula, §9 the map hints, the rectangle, the haul road and the fetch rules, §10 the sign-in set-up, chapter 14 the caveats; T1 the advice words and the rules' date; T2 lists the pass",
     _ug27.includes("Movements are loads per working day (22 a month unless Config says otherwise).") && _ug27.includes("Locations: click the map to place a site and drag its marker to move it")
     // NARROWED 27 Oct 2026 (pilot readiness F3 c): the first admin comes from FIRST_ADMIN_EMAIL; §10 says who adds the rest
     && _ug27.includes("Admins add everyone else on Users; each person then sets a password and two-step sign-in.") && _ug27.includes("rules as read on 16 Oct 2026")
     && _tg.includes('<code>abnormal_rules.ADVICE_WORDS</code> ("Advice from the typed figures. The haulier, ESDAL, the police and the road and bridge authorities decide.")')
     && _tg.includes("<li><strong>27 Oct 2026, the final UI pass.</strong>"));
}

// ===== 28 Oct 2026 (task 8b): Config -> Map and bulletin: the tenant's own aerial imagery =====
{
  const cfgSrc = src.slice(src.indexOf('data-cfg="imagery"'), src.indexOf("<CommunityPanel access={access} />"));
  ok("⭐ 8b: Config → Map and bulletin has the imagery card: a name, an address and a credit, each a labelled box of its own, under the council colours and above the community panel",
     cfgSrc.length > 300 && ['cfg-imagery-name', 'cfg-imagery-url', 'cfg-imagery-credit'].every(id => cfgSrc.includes('id="' + id + '"') && cfgSrc.includes('htmlFor="' + id + '"'))
     && src.indexOf('data-cfg="council-breaks"') < src.indexOf('data-cfg="imagery"') && src.indexOf('data-cfg="imagery"') < src.indexOf("<CommunityPanel access={access} />"));
  ok("8b: the three boxes write the tenant block's imagery_name, imagery_url and imagery_credit, and a blank box removes its key (the line is simply hidden)",
     ['imagery_name', 'imagery_url', 'imagery_credit'].every(k => cfgSrc.includes('setTenantText(d, "' + k + '"'))
     && /const setTenantText = \(d, k, v\) => \{\s*d\.tenant = d\.tenant \|\| \{\};\s*if\(String\(v \|\| ""\)\.trim\(\) === ""\) delete d\.tenant\[k\]; else d\.tenant\[k\] = v;/.test(src)
     && cfgSrc.includes('maxLength={40}') && cfgSrc.includes('maxLength={600}') && cfgSrc.includes('maxLength={160}'));
  ok("8b: the card is few words, with no back-end term and no key box: the address hint names {z}/{x}/{y} and a WMS address; the OS key is not on any screen",
     cfgSrc.includes('An address with {"{z}/{x}/{y}"}, or a WMS address. Web Mercator only.') && !/bbox|OS_MAPS|api key|token/i.test(cfgSrc.replace(/placeholder="[^"]*"/g, ""))
     && !/OS_MAPS_KEY|os_maps_key/.test(src));
}

// ---- 27 Oct 2026 — stockpile balances that run forward (claude/stockpile-forecast; John's D0–D12 and the mockup
// notes\stockpile-forecast-mockup-1027\, "A,a,i"): the new Plan → Stockpiles page, the Dashboard's line chart, the
// Account's plan figures and Next 8 weeks, the Horizon strip, the two amber rail words, and no location code on screen.
{
  const _sp = src.slice(src.indexOf("function StockpilesPage({ meta, access, who }){"), src.indexOf("function AbnormalPage({ meta, access, who }){"));
  ok("STOCKPILES: a Plan-group page on a desk (a phone gets the desk-only card), its own line icon",
     /* NARROWED 26 Nov 2026 (own look, icons step 1): no glyph on a NAV entry; each page's icon is a { d: ... } drawing */ src.includes('{ id: "stockpiles", label: "Stockpiles" },') && /\n  stockpiles: \{ d: "M/.test(src)
     && src.includes('{page === "stockpiles" && !narrow && <StockpilesPage meta={meta} access={role} who={who} />}') && _sp.length > 6000);
  ok("STOCKPILES: ONE read of the balance (the whole programme) and ONE of the plan; the writes are the plan, the count and (admins) the capacity",
     (_sp.match(/fetch\(`\$\{API\}\/stockpiles/g) || []).length === 2 && _sp.includes("fetch(`${API}/stockpiles?from_month=1&to_month=${months.count}`)")
     && _sp.includes("fetch(`${API}/stockpiles/plan`)") && _sp.includes('put("/stockpiles/plan", { location_id: sp.location_id, from_month: m, planned_qty: q')
     && _sp.includes('put("/stockpiles/count", { location_id: sp.location_id, month_index: w.month_index, week_index: w.week_index, measured_qty: q')
     && _sp.includes("put(`/locations/${encodeURIComponent(sp.location_id)}/capacity`, body"));
  ok("STOCKPILES: D6 — planners and admins type the plan and the count; a team login reads the same page with no boxes; only an admin types the capacity",
     _sp.includes("const canPlan = !!(access && access.can_approve);") && _sp.includes("const canCap = isAdminLogin(access);")
     && _sp.includes("{canPlan ? <input") && _sp.includes("{canPlan && pastWeeks.length > 0 && (") && _sp.includes("{canCap ? <span"));
  ok("STOCKPILES: the planned use is a year of months, plus 'Same each month from … to …' (one PUT for the range)",
     // NARROWED 3 Dec 2026 (L4 G8 card 62c): "· tonnes a month" (the unit in words), never "t a month"
     _sp.includes('Planned use <span className="font-normal text-slate-500">· {stockUnitWords(u)} a month, laid on the works</span>')
     && !_sp.includes('{u} a month, laid on the works')
     && _sp.includes("Same each month from") && _sp.includes("from_month: Math.min(a, b), to_month: Math.max(a, b), planned_qty: q"));
  ok("STOCKPILES: an emptied month clears it (null, not 0); a negative figure is refused in words",
     _sp.includes('const q = String(v).trim() === "" ? null : stockNum(v);')   /* NARROWED 9 Nov 2026: typed with spaces ("11 000") is read */ && _sp.includes('say(false, "Planned use must be a number, 0 or more.")'));
  ok("STOCKPILES: the stock count names the week, and the last count says how far it was from the worked-out figure",
     _sp.includes("At the end of the week of") && _sp.includes('than worked out` : "")') && _sp.includes('"No stock count yet."'));
  ok("STOCKPILES: the status line — goes over (red) / runs out (amber) / nearly full (amber) / never over (green) — and its own forecast line",
     _sp.includes("`Goes over capacity in the week of ${stockWeekWord(sp.first_over.from)}")   /* NARROWED 9 Nov 2026: "capacity" and how long it stays over */ && _sp.includes("`Runs out in the week of ${stockWeekWord(sp.first_empty.from)}")
     && _sp.includes("`Nearly full: ${Math.round(sp.peak_pct)} %") && _sp.includes("`Never over: ${Math.round(sp.peak_pct)} % at most`")
     && _sp.includes("segment: { borderDash: (c) => (c.p0DataIndex >= cut ? [6, 4] : undefined) }"));
  ok("STOCKPILES: failures in words (errSay), never a status number", _sp.includes('errSay("The stockpiles did not load.", e)')
     && _sp.includes('"The planned use was not saved."') && _sp.includes('"The stock count was not saved."') && !/\$\{r\.status\}/.test(_sp));
  const _la = src.slice(src.indexOf("account.week && (account.stock || []).length > 0 && (() => {"), src.indexOf("horizon.rows.length === 0 ? ("));
  ok("ACCOUNT: 🔴 no location code on screen any more ({s.loc_type} · {s.location_id} is gone; the Dashboard names places, not codes)",
     !src.includes("{s.loc_type} · {s.location_id}") && !src.includes("`${sp.loc_type} · ${sp.location_id}") && _la.length > 2000);
  ok("ACCOUNT: In shows the record with the plan under it in grey; the Out box's hint is the planned figure; 'plan used' under Closing",
     _la.includes('{s.inbound_recorded == null ? "—" : grp(s.inbound_recorded, 1)}<div className="text-[12px] text-slate-500" data-stock-plan-in="1">plan {grp(s.plan_in)}</div>')
     && _la.includes('placeholder={s.forecast ? `plan ${grp(s.plan_out)}` : "out —"}') && _la.includes(">plan used</div>"));
  ok("ACCOUNT: Next 8 weeks — over from <week> (red), runs out <week> (amber), fine + the fullest % (green), 'No use planned yet'",
     // NARROWED 30 Nov 2026 (G1 card A8): each is the status chip, a shape and a word ("Over from", "Runs out" warnings, "Fine")
     _la.includes(">Next 8 weeks</th>") && _la.includes('<RowStatus word={`Over from ${stockWeekWord(nx.week_from)}`} tone="warn" />')
     && _la.includes('<RowStatus word={`Runs out ${stockWeekWord(nx.week_from)}`} tone="warn" />')
     && _la.includes('<RowStatus word="Fine" tone="ok" />') && _la.includes("No use planned yet"));
  ok("ACCOUNT: the places with neither a capacity nor a plan fold under the table, records only",
     _la.includes('data-stock-records="1"') && _la.includes('more {rec.length === 1 ? "place" : "places"} with no capacity: records only'));
  ok("HORIZON: one stockpile strip under the week rows — % at the week's end, amber from 90 %, red over",
     src.includes('<tbody data-horizon-stock="1">') && src.includes('const tone = c.over ? "over" : c.pct >= 90 ? "near" : "ok";')
     && src.includes(`Stockpiles <span className="font-normal text-slate-500">% full at the week's end</span>`));
  // NARROWED 29 Oct 2026 (task 3a): the tone goes on with the pour's three warnings
  // NARROWED 9 Nov 2026 (v2.1 task 2.1-1): the tone goes on with TRAFFIC_NEAR (amber)
  // NARROWED 10 Nov 2026 (wave 3, finding 5): ... and SHORTAGE (amber: a shortfall past the share is a warning)
  // NARROWED 30 Nov 2026 (G1 card A15): laTone goes on after SHORTAGE with the two bookkeeping flags (amber); its tail is pinned by (A15)
  ok("RAIL: STOCKPILE SOON / STOCKPILE EMPTY are words in both tables, amber, ranked with the warnings",
     // NARROWED 28 Oct 2026 (task 0c): the rank table goes on with NO_WAY_ROUND
     src.includes('STOCKPILE_SOON: "Stockpile soon", STOCKPILE_EMPTY: "Stockpile empty",') && src.includes('STOCKPILE_EMPTY: 7.6, STOCKPILE_SOON: 7.7,')   // NARROWED 10 Nov 2026 (wave 2, card 12): the one status chip, its words in sentence case
    
     && src.includes('|| code === "STOCKPILE_SOON" || code === "STOCKPILE_EMPTY"\n                          // 29 Oct 2026 (task 3a): a pour\'s warnings; COLD JOINT and TRANSIT stay red\n                          || code === "POUR_SHORT" || code === "POUR_BAND" || code === "POUR_OVER_PLAN"\n                          // 9 Nov 2026 (2.1-1): a traffic limit near (90 %) is amber; over stays red\n                          || code === "TRAFFIC_NEAR"\n                          // 10 Nov 2026 (UI critique finding 5): a line short last week is a warning, not an alarm\n                          || code === "SHORTAGE"\n'));
  ok("DASHBOARD: a stockpile with no planned use never leads the message (as the rail's STOCKPILE SOON)",
     /function stockMessage\(sps\)\{[\s\S]{0,400}if\(!sp\.use_planned\) return;/.test(src));
  ok("DASHBOARD: the 'No use planned yet' line names a stockpile with a capacity and no plan",
     src.includes('{noPlan.length > 0 && <div className="text-[13px] text-slate-500 mt-1" data-stock-noplan="1">No use planned yet: {noPlan.map(sp => sp.name).join(", ")}.</div>}'));
}

// ---- 28 Oct 2026 (the user: no supplier names on screens): the Data pages' basemap list ----------------------------
// Locations, Routes and Zones read the public map's names and order; no label names Mapbox or Maa-amet (the suppliers
// are in technical guide #t7-basemap-words).
{
  const tbl = (src.match(/const BASEMAPS_ALL = \[([\s\S]*?)\];/) || [])[1] || "";
  const rows = [...tbl.matchAll(/\["([^"]+)", "([^"]+)"\]/g)].map(m => [m[1], m[2]]);
  const gb = (src.match(/const GB_BASEMAP_LABELS = (\{[^}]*\})/) || [])[1] || "{}";
  let gbMap = {}; try { gbMap = JSON.parse(gb); } catch (e) {}
  const M = "mapbox://styles/mapbox/";
  const want = [["Light", M + "light-v11"], ["Streets", M + "streets-v12"], ["Outdoors", M + "outdoors-v12"], ["Dark", M + "dark-v11"],
                ["Satellite", M + "satellite-streets-v12"], ["Satellite (no names)", M + "satellite-v9"],
                ["Navigation day", M + "navigation-day-v1"], ["Navigation night", M + "navigation-night-v1"],
                ["Estonia aerial photo", "maaamet-ortho"]];
  const labels = rows.map(r => r[0]).concat(Object.values(gbMap));
  ok("⭐ BASEMAP WORDS: no Data-page basemap name says Mapbox or Maa-amet",
     rows.length === 9 && labels.every(l => !/Mapbox|Maa-amet|ortho\b/i.test(l)), labels.join(" | "));
  ok("BASEMAP WORDS: the public map's names and order (Satellite = with road names), a British organisation reads Aerial / Aerial (no names)",
     want.every(([l, v], i) => rows[i] && rows[i][0] === l && rows[i][1] === v)
     && gbMap["Satellite"] === "Aerial" && gbMap["Satellite (no names)"] === "Aerial (no names)" && Object.keys(gbMap).length === 2,
     JSON.stringify(rows) + " " + gb);
  ok("BASEMAP WORDS: the old labels are gone, and the legend tip names the Estonian option by its new name",
     !src.includes("Aerial (Mapbox Satellite)") && !src.includes("Aerial with roads") && !src.includes("Estonia ortho")
     && !src.includes('"Satellite Streets"') && src.includes('"Satellite or Estonia aerial photo"'));
}

// ---- 28 Oct 2026 (task 0c): zone diversions on Zones, Routes and the Look-ahead (mockup cards 1-3, 5) ---------------
{
  ok("⭐ 0c: the Zones page lists a saved zone's diversions (ZoneDiversions) with Keep the main route and Find a way round",
     /function ZoneDiversions\(/.test(src) && src.includes(">Keep the main route</button>;")
     && src.includes("Find a way round (") && src.includes("routing call"));
  ok("0c: the Used by column says what a dated zone diverts, and when a route has no way round",
     // NARROWED 3 Dec 2026 (L4 G8 T65, card 64c; John's yes to l4-g8's five answers): "diverts N routes" is the Routing cell's sign-blue link; "no way round" keeps Used by, as the status part
     src.includes(">diverts {nDiv} route{nDiv === 1 ? \"\" : \"s\"}</button>") && src.includes("<RowStatus tone=\"bad\" word={`${n} route${n === 1 ? \"\" : \"s\"}: no way round`} />")   // NARROWED 10 Nov 2026 (UI critique 23): "route(s)" is a plural
     // the link is named by its visible words: an aria-label that said something else failed axe (label-content-name-mismatch)
     && src.includes("data-zone-div={z.id}>") && !src.includes("Show the routes ${z.name} diverts"));
  ok("⭐ 0c: a diverted route carries a chip with its months; a route a zone crosses with no way round reads Not diverted",
     // NARROWED 26 Nov 2026 (own look B1): the chip is the one status chip (amber Diverted, red Not diverted), the same words
     src.includes("data-route-diverted={r.id}") && src.includes('<RowStatus word={`${used.length ? "Diverted" : "Not diverted"} ${divMonths(p.starts_on, p.ends_on)}${more > 0 ? ` +${more}` : ""}`} tone={used.length ? "warn" : "bad"} />'));
  // NARROWED 17 Nov 2026 (routes-card-room, Option B): the open route is a panel under the list, not rows of its table;
  // its Diversions are one block (routeDiversions) handed to RouteAnalysis, on the page and in full screen
  ok("0c: the opened route lists its Diversions (DivRows)", src.includes("<div data-route-diversions={id} className=\"mt-3\">")
     && !src.includes("data-route-diversions={r.id}") && (src.match(/diversions=\{routeDiversions\(/g) || []).length === 2 && /function DivRows\(/.test(src));
  ok("0c: the first load and every network reload read the diversions, on their own (never inside the routes' Promise.all)",
     src.includes("fetch(`${API}/routes/diversions`)") && (src.match(/loadDiversions\(\)/g) || []).length >= 2
     && !/Promise\.all\(\[[^\]]*routes\/diversions/.test(src));
  // 30 Oct 2026 (task 3c, the UI audit): BOTH reads sit inside loadDiversions's braces. Without them the holding read alone was
  // the arrow's body and the diversions read was a statement of every render — each answer set state, which rendered again,
  // which read again: a request every few hundred ms while a Data page was open (the audit: Locations / Routes / Zones never settled).
  ok("⭐ 3c: loadDiversions is a braced function holding the holding read AND the diversions read — never a per-render statement",
     src.includes("const loadDiversions = () => {\n    fetch(`${API}/holding`)")
     && /const loadDiversions = \(\) => \{\n    fetch\(`\$\{API\}\/holding`\)[^\n]*\n    fetch\(`\$\{API\}\/routes\/diversions`\)[\s\S]{0,400}?\n  \};/.test(src)
     && !src.includes("const loadDiversions = () =>\n    fetch("));
  ok("⭐ 0c: the Look-ahead line says Diverted (chip + details) and the rail knows NO WAY ROUND, ranked after a road limit",
     src.includes('(c.diversion && c.diversion.share > 0) ? "Diverted" : null') && src.includes('NO_WAY_ROUND: "No way round"')   /* NARROWED 10 Nov 2026 (card 12): sentence case */
     && /NO_WAY_ROUND: 0\.5/.test(src));
  ok("0c: the zone form's note says a dated zone diverts in its dates", src.includes('"In its dates, the routes that cross it take a way round."'));
  ok("0c: divWhen / divMonths words", (() => {
    const a = src.indexOf("const _dvD = "), b = src.indexOf("const DIV_PROBLEM");
    if (a < 0 || b < a) return false;
    const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    const f = new Function("MONTHS", src.slice(a, b) + "\nreturn { divWhen, divMonths };")(MONTHS);
    return f.divWhen("2027-12-01", "2027-12-31") === "1–31 Dec 2027" && f.divMonths("2029-06-01", "2029-10-31") === "Jun–Oct 2029"
      && f.divMonths("2026-10-05", "2027-12-17") === "Oct 2026 – Dec 2027" && f.divMonths("2027-12-01", "2027-12-17") === "Dec 2027";
  })());
}

// 28 Oct 2026 (simulation v2 polish, seen on a local copy with an admin login)
{
  ok("SIM V2 polish: a road inside a site does not read 'Does nothing until it is attached to a route' (it is never routed through)",
    src.includes("{!zoneForm.location_id && <p className=\"text-[13px] text-amber-800\">\n                      Does nothing until it is <strong>attached to a route</strong>"));
  ok("SIM V2 polish: an area's coordinates open in the form rounded to 6 decimals (no float noise such as -0.8874029999999999)",
    src.includes('lat: a.point ? String(Math.round(a.point[1] * 1e6) / 1e6) : ""') && src.includes('lon: a.point ? String(Math.round(a.point[0] * 1e6) / 1e6) : ""'));
}

// 31 Oct 2026 (task 4c PR 1, the approved mockup notes\site-layouts-mockup-1030\): the Site layout card on Data -> Locations
{
  const a = code.indexOf("function SiteLayoutCard(");
  const b = code.indexOf("\nfunction ", a + 10);
  const card = a < 0 ? "" : code.slice(a, b);
  ok("⭐ SITE LAYOUT: a card under Site areas for a saved location, with the page's ONE map and the three refs",
     // NARROWED 31 Oct 2026 (PR 2): the card also gets `drawing` and `onDraw` (planners and admins only)
     // NARROWED 12 Nov 2026 (CLOCS card C-X1): + frameRef (a site's row click frames its layout)
     card.length > 3000 && src.includes('{form.id && <SiteLayoutCard locId={form.id} mapRef={mapObj} mapReady={mapReady} handleRef={layoutHandle} pickRef={layoutPickRef} reinstallRef={layoutReinstallRef} frameRef={layoutFrameRef}\n')
     // NARROWED 8 Nov 2026 (task 2.1-12): + onZones (the Zones list read again after a works area is saved)
     && src.includes('drawing={!!drawing} onDraw={ACCESS.info && ACCESS.info.can_approve ? (pid) => setDrawing({ locId: form.id, phaseId: pid }) : null}\n                  onZones={() => reloadZones().catch(e => console.warn("Wayscope:", e))} onHull={setLayoutHull} />}')   // NARROWED 3 Dec 2026 (T65, card 64d): + onHull
     && src.lastIndexOf("<SiteLayoutCard ") > src.indexOf('data-site-areas="1"') && card.includes('data-site-layout="1"'));
  ok("SITE LAYOUT: a reader (no Locations editor, P5) gets the card for the site they located, so a planner can change it (seen in Chrome)",
     src.includes("if(!canEdit && feat) setReadLoc({ id, name: feat.properties.name || id });")
     && src.includes('{!form && readLoc && (') && src.includes('<SiteLayoutCard locId={readLoc.id} mapRef={mapObj}')
     && (src.match(/<SiteLayoutCard /g) || []).length === 2);
  ok("SITE LAYOUT: planners and admins change it (Q6: can_approve), not only an admin login",
     // NARROWED 8 Nov 2026 (task 2.1-12, Q7): isAdminLogin appears ONCE, for "Make a works area…" (a zone: admins only); the layout stays can_approve
     card.includes("const canLayout = !!(ACCESS.info && ACCESS.info.can_approve);") && (card.match(/isAdminLogin/g) || []).length === 1
     && card.includes("const canWorks = isAdminLogin(ACCESS.info);") && !/canWorks/.test(card.slice(card.indexOf("onDraw && <button"), card.indexOf("onDraw && <button") + 300)));
  ok("SITE LAYOUT: the drawing code is the map's own file, loaded once when needed (one look in one place)",
     // NARROWED 31 Oct 2026 (PR 2): v=3, the words from zoom 15 and geo (PR 4 had made it v=2, the minzoom option)
     // NARROWED 31 Oct 2026 (PR 3): v=4, + WSLayouts.pictures (the pinned pictures, both maps)
     code.includes('s.src = "/map/site-layouts.js?v=4";') && card.includes("WSLayouts.install(m, styles, { prefix: \"dm-layout\" })")
     && !/<script src="\/map\/site-layouts\.js/.test(html));
  ok("SITE LAYOUT: put back after a basemap switch (the page's style.load), and cleared when the card closes",
     // NARROWED 31 Oct 2026 (PR 2): + the drawing tools' own put-back
     // NARROWED 8 Nov 2026 (task 2.1-5): + the Routes map's layers put back first
     src.includes('m.on("style.load", () => { addNetworkLayers(m); if(cbRef.current.rlReinstall) cbRef.current.rlReinstall(); if(layoutReinstallRef.current) layoutReinstallRef.current(); if(drawReinstallRef.current) drawReinstallRef.current(); });')
     && card.includes("if(handleRef.current) handleRef.current.setData([]); pickRef.current = null;"));
  ok("SITE LAYOUT: a survey point is placed by the map click, ahead of route and node picks",
     src.indexOf("if(layoutPickRef.current){ layoutPickRef.current(e.lngLat.lng, e.lngLat.lat); return; }") > src.indexOf("if(areaPlaceRef.current){")
     && src.indexOf("if(layoutPickRef.current){") < src.indexOf('if(modeRef.current === "add"){ (cbRef.current.placeAt'));
  ok("SITE LAYOUT: read -> table -> survey points -> place; phases added, edited and deleted with their version",
     card.includes("${API}/site-layouts/read?") && card.includes("${API}/site-layouts/fit?") && card.includes("/site-layout/place`")
     && card.includes("/site-layout/phases`") && card.includes('method: "PATCH"') && card.includes("?version=${p.version}`, { method: \"DELETE\" }")
     && card.includes("version: edit.version") && card.includes("if(j.ask_grid){"));
  ok("SITE LAYOUT: every failure through errSay / errMsg (no status number, no raw reply)",
     // NARROWED 3 Dec 2026 (L4 G8 T65, card 64d): 10 — a failed place is the one warning sentence on a margin line with the diamond
     (card.match(/errSay\("/g) || []).length === 10 && card.includes('setWarn("The drawing was not placed. Try again, or bring in the file again.")')
     && card.includes('<div className="note-line warn-line text-[13px] mt-1.5" role="status" data-layout-warn="1"><span>{warn}</span></div>') &&   // NARROWED 8 Nov 2026 (task 2.1-12): 11 — the works area's plan read and its save
   // NARROWED 31 Oct 2026 (PR 5): 9 — the Print panel's settings read and sheet. NARROWED 31 Oct 2026: 7 — PR 2's "Not copied." and PR 4's "Not changed." (the public switch)
 card.includes("setFit({ error: errMsg(e) })") && !/\$\{e\}|\.status\b|r\.status/.test(card));
  ok("SITE LAYOUT: the words are few and name no back end (no transform, grid file, library or endpoint)",
     !/OSTN|pyproj|ezdxf|EPSG|transform|endpoint|\bAPI\b|server|\bheld\b|\bhold\b/i.test(card.replace(/\$\{API\}/g, "").replace(/"Content-Type"/g, ""))
     && card.includes(">Site layout<") && card.includes("No layout yet.") && card.includes("Bring in a drawing") && card.includes("Place two or more survey points on the map."));
  ok("SITE LAYOUT: the table's choices come from the server's one style table, grouped Lines / Areas / Symbols / Other",
     card.includes("${API}/site-layouts/styles") && ["Lines", "Areas", "Symbols", "Other"].every(g => card.includes(`<optgroup label="${g}">`)));
  ok("SITE LAYOUT: a fit over the limit or with a flagged scale needs 'Place anyway'; the gate check is shown",
     card.includes("(!siteGrid || (fit && !fit.error && (!(fit.over || fit.scale_flag) || anyway)))") && card.includes("{fit && (fit.over || fit.scale_flag) && <label") && card.includes("Place anyway") && card.includes("m from {g.gate}."));
  // 31 Oct: the UI audit read the sr-only file input as clipped text; the button opens it, so it is not drawn at all
  ok("SITE LAYOUT: the drawing's file input is opened by the button and not drawn (display none, out of the tab order)",
     card.includes('style={{ display: "none" }} aria-label="Drawing to bring in" tabIndex={-1}') && card.includes("fileRef.current.click()"));
  // 31 Oct 2026 (PR 1b, plan §6 revised): a drawing in millimetres, inches or with no units is scaled; the card says how it was read
  ok("SITE LAYOUT: the first line says the drawing's units and where they came from ('in millimetres, from the file')",
     card.includes("{imp.report.things} things on {imp.report.layers} layers{imp.report.units ? `, in ${imp.report.units}` : \"\"}.</p>"));
  // 31 Oct 2026 (task 4c PR 4, the approved mockup notes\site-layout-public-mockup-1031\): "Show on the public map"
  ok("⭐ SITE LAYOUT: one 'Show on the public map' tick (planners / admins; with the layout's version), shown when the layout has a phase",
     card.includes('data-site-layout-public="1"') && card.includes("Show on the public map")
     // NARROWED 11 Nov 2026 (CLOCS card C-F6): ticking asks first (askPub); unticking writes at once
     && card.includes("disabled={!canLayout || busy !== \"\"} onChange={e => { if(e.target.checked) setAskPub(true); else if(askPub) setAskPub(false); else setPublic(false); }}")
     && card.includes("/site-layout`,") && card.includes("JSON.stringify({ public: !!on, version: lay.version })")
     && card.includes("{lay && phases.length > 0 && !imp && !edit && ("));
  ok("SITE LAYOUT: the tick's one line says what the public sees (from close in, no security / CCTV) and names no back end",
     card.includes("From close in. Security and CCTV stay off it.") && !/endpoint|cache|zoom 16|allow-list/i.test(card));
}
// 31 Oct 2026 (task 4c PR 2, the approved mockup notes\site-layout-draw-mockup-1031, Q1-Q10 as recommended): the drawing tools
{
  // from src, not code: the Terra Draw addresses hold "//" (the comment strip cuts them); the words check reads code
  const cut = (t, name) => { const a = t.indexOf("function " + name + "("); return a < 0 ? "" : t.slice(a, t.indexOf("\nfunction ", a + 10)); };
  const ed = cut(src, "SiteLayoutDraw"), edc = cut(code, "SiteLayoutDraw"), card = cut(src, "SiteLayoutCard"), dm = cut(src, "DataManagement");
  ok("⭐ DRAW: Terra Draw 1.39.0 and its adapter 1.5.0 load only when Draw is pressed, exact versions, each with its sha384 and crossorigin",
     ed.length > 8000 && src.includes('"https://cdn.jsdelivr.net/npm/terra-draw@1.39.0/dist/terra-draw.umd.js", "sha384-BYX+VrYUWlI8gkZmqa4X/LehJtIn0mekS+68XTZttM5Oz/POAS6k3aDdunjdIJU9"')
     && src.includes('"https://cdn.jsdelivr.net/npm/terra-draw-mapbox-gl-adapter@1.5.0/dist/terra-draw-mapbox-gl-adapter.umd.js", "sha384-S6yiHn1kodvJhcIDd6r2ExC8pY0GBFyjtflUBIv2GCFL49gwiNG84703xT1t+NLs"')
     && code.includes('s.src = src; s.integrity = sri; s.crossOrigin = "anonymous";') && !/<script[^>]+terra-draw/.test(html)
     && ed.includes("await loadSiteLayoutsJs() && await loadTerraDraw()"));
  ok("⭐ DRAW: no second map — the editor draws on the page's ONE map (mapRef) and the map div keeps its place in the grid",
     !/new mapboxgl\.Map/.test(ed) && ed.includes("const m = mapRef.current;") && (dm.match(/<div ref=\{mapDiv\}/g) || []).length === 1
     // NARROWED 5 Nov 2026 (full screen): each of the four takes a full-screen branch first; outside full screen they read as before
     && src.includes('<div ref={mapDiv} style={{ height: full ? "100%" : drawing ? SL_DRAW_H : MAP_H, width: "100%" }} />')
     // NARROWED 8 Nov 2026 (task 2.1-5): the card is positioned in every branch (the Routes map's own box sits on it)
     && src.includes(': drawing && isWide ? { gridColumn: 2, gridRow: 2, position: "relative" } : { position: "relative" }}>')
     && src.includes(': drawing && isWide ? { gridTemplateColumns: "232px minmax(0, 1fr) 300px" } : undefined}>')
     // NARROWED 8 Nov 2026 (task 2.1-8): the panel is hidden in the Routes full screen too (its list and details take the sides)
     && src.includes('style={drawing || (full && onRoutes) ? { display: "none" } : full ? { gridColumn: 2, gridRow: 1, minHeight: 0, overflowY: "auto" } : panelStyle}') && src.includes("{drawing ? null : onLoc ? ("));
  ok("DRAW: every look is WSLayouts' (its own prefix); Terra Draw's lines show only while drawing or selected",
     ed.includes('e.h = WSLayouts.install(m, styles, { prefix: "dm-draw" });') && ed.includes("lineStringOpacity: ({ properties }) => properties.currentlyDrawing ? 0.9 : 0")
     && ed.includes("outlineOpacity: ({ properties }) => properties.currentlyDrawing ? 0.9 : 0") && ed.includes("pointOpacity: 0"));
  ok("DRAW: the palette is the server's one style table (lines, areas, symbols by group, layers, fills) — nothing typed in the page",
     ed.includes("(styles.lines || []).filter(s => s.key !== \"imported\")") && ed.includes("(styles.areas || []).filter(s => s.key !== \"imported_area\")")
     && ed.includes("[...new Set((styles.symbols || []).map(s => s.group))]") && ed.includes("(styles.layers || []).map(l =>") && ed.includes("Object.entries(styles.fills || {})")
     && !/barrier:\s*\{|exclusion:\s*\{/.test(ed));
  ok("⭐ DRAW: holes are kept outside Terra Draw and follow the area (WSLayouts.geo.holesFollow); a hole left outside is said, Undo puts it back",
     ed.includes("e.holes.set(id, g.coordinates.slice(1));") && ed.includes('geometry: g.type === "Polygon" ? { type: "Polygon", coordinates: [g.coordinates[0]] } : g')
     && ed.includes("slGeo().holesFollow(e.holes.get(id), e.last.get(id), now)") && ed.includes("left outside the edge, so taken out. Undo puts")
     && ed.includes("coordinates: [f.geometry.coordinates[0], ...h]") && code.includes("const slGeo = () => window.WSLayouts.geo;"));
  ok("DRAW: a thing Terra Draw refuses is kept as it is, drawn and saved unchanged (never lost)",
     ed.includes("res.forEach((r, i) => { if(!r.valid){") && ed.includes("const things = () => live().map(clean).concat(e.kept);") && ed.includes("can't be changed here; kept as they are."));
  ok("⭐ DRAW: one Save, version-checked: a 409 shows PR 1's words with Reload; Unsaved changes / All changes saved",
     ed.includes('method: "PUT"') && ed.includes("/features`") && ed.includes("JSON.stringify({ version: e.ver, features: { type: \"FeatureCollection\", features: list } })")
     && ed.includes('if(res.status === 409){ setStale(true); say("Someone else saved this layout. Reload to see their changes.", true); return; }')
     // NARROWED 31 Oct 2026 (PR 3): the things only when they changed; a picture's change counts as unsaved too
     && ed.includes("if(e.dirty){") && ed.includes("{stale && <button onClick={reload} className={tb}>Reload</button>}") && ed.includes('{dirty || pdirty ? "Unsaved changes" : "All changes saved"}'));
  ok("⭐ DRAW: leaving with unsaved changes asks Save or Discard — Done, a phase switch, a page change, the hash, closing the tab",
     // NARROWED 31 Oct 2026 (PR 3): ...or a picture changed and not saved (e.pdirty)
     ed.includes('LAYOUT_LEAVE = () => { if(!e.dirty && !e.pdirty) return false; setAsk(true); say("Save or discard your changes first.", true); return true; };')
     && src.includes("if(LAYOUT_LEAVE && p !== page && LAYOUT_LEAVE()) return;") && src.includes('if(h && h !== page && LAYOUT_LEAVE && LAYOUT_LEAVE()){ try { history.replaceState(null, "", "#" + page); } catch(e){} return; }')
     && ed.includes('window.addEventListener("beforeunload", unload);') && ed.includes("<button onClick={discard} className={tb} style={{ color: \"var(--red)\" }}>Discard</button>")
     && !/confirm\(/.test(ed));
  ok("DRAW: the keys — Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z, Ctrl+D, Ctrl+S; Delete, Esc, R and S are the select tool's; undo keeps 80 steps",
     ed.includes('if(k === "s"){ ev.preventDefault(); save(); return; }') && ed.includes('if(k === "z"){ ev.preventDefault(); ev.shiftKey ? redo() : undo(); }')
     && ed.includes('else if(k === "y"){ ev.preventDefault(); redo(); }') && ed.includes('else if(k === "d"){ ev.preventDefault(); duplicate(); }')
     && ed.includes('keyEvents: { deselect: "Escape", delete: "Delete", rotate: ["r"], scale: ["s"] }') && ed.includes("if(e.hist.length > 81) e.hist.shift();"));
  ok("DRAW: snapping to the layout and the site's own roads and gates (12 px), 15° steps, ⟲ / ⟳ 15° and ± 10 % buttons",
     ed.includes("fetch(`${API}/gates?location_id=${encodeURIComponent(locId)}`)") && src.includes("roads={(zoneList || []).filter(z => z.location_id === drawing.locId)}")
     && ed.includes("toDegree: { degree: 15 }") && ed.includes("slGeo().rotate(g, -15)") && ed.includes("slGeo().rotate(g, 15)") && ed.includes("slGeo().scale(g, 1.1)"));
  ok("DRAW: layers hidden or locked while you draw only (not saved); a hidden or locked thing can't be selected",
     // NARROWED 31 Oct 2026 (the Chrome check): let go a tick later; inside its own select event Terra Draw kept the handles
     ed.includes("if(f && (e.locked.has(f.properties.layer) || e.hidden.has(f.properties.layer))){ setTimeout(() => { try { d.deselectFeature(id); } catch(x){} }, 0); return; }")
     && ed.includes(".filter(f => !e.hidden.has(f.properties.layer));") && !/hidden[^\n]*JSON\.stringify/.test(ed));
  ok("DRAW: coordinates 7 dp (round7) on load, on every change and on save; ids uuid v4 (Terra Draw takes no other)",
     ed.includes("const g = slGeo().round7(f.geometry), id = f.id || slId();") && ed.includes("geometry: slGeo().round7(withHoles(f).geometry)")
     && code.includes('"xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx"'));
  ok("⭐ DRAW: the map's own clicks keep away while drawing (site pick, marker drag), and a basemap switch puts the tools back",
     dm.includes("if(drawRef.current) return;   // the drawing tools take the map's clicks") && dm.includes('if(drawRef.current || modeRef.current === "add" || !canEdit) return;')
     && ed.includes("e.h.reinstall(); makeDraw(); loadThings(now); setTool(e.tool);") && ed.includes("try { if(e.draw) e.draw.stop(); } catch(x){}"));
  ok("⭐ DRAW: a phase row is one filled Draw + a '⋯' (Name and months, Copy to a new phase, Delete…) — planners and admins only",
     card.includes("{onDraw && <button onClick={() => onDraw(p.id)}") && card.includes(">Name and months</button>") && card.includes(">Copy to a new phase</button>")
     && card.includes("{canLayout && !edit && !imp && (") && (src.match(/onDraw=\{ACCESS\.info && ACCESS\.info\.can_approve \?/g) || []).length === 2
     && !card.includes('aria-label={`Edit ${p.name}`}>Edit</button>'));
  ok("DRAW: Copy to a new phase is one write and opens the copy in the editor (Q8)",
     card.includes("/copy`, { method: \"POST\" })") && card.includes("await load(j.phase.id);\n      if(onDraw) onDraw(j.phase.id);"));
  ok("⭐ DRAW: placing survey points no longer moves the map (L1); 'Show the whole drawing' does, when asked",
     card.includes("then(j => { if(!gone) setFit(j); })") && !card.includes("setFit(j); fitTo(j.bounds);")
     && card.includes('<button onClick={() => fitTo(fit.bounds)}') && card.includes("Show the whole drawing</button>"));
  ok("DRAW: on open (only) the map goes to the phase's drawing, unless already at zoom 15 or closer (the Chrome check, 31 Oct)",
     ed.includes("// once, on open: the map goes to the phase's drawing (never again while drawing)")
     && ed.includes("if(!b.isEmpty() && m.getZoom() < 15) m.fitBounds(b, { padding: 40, maxZoom: 18, duration: 0 });")
     // NARROWED 31 Oct 2026 (PR 3): and a pinned picture's "Fit to screen" (asked for, never on its own)
     && (ed.match(/fitBounds\(/g) || []).length === 2 && ed.includes("const fitPic = (p) => {") && ed.includes("onClick={() => fitPic(p)}>Fit to screen</button>"));
  // NARROWED 24 Nov 2026 (the own look, Group A, stage 3): the picked tool is the --navy-soft tint with --navy words (a selection is a
  // tint, never a fill; was white on an inline navy)
  ok("DRAW: the palette's tool button is ONE module-level component (a click never remounts it, so the focus stays), the sign blue tint and words when picked",
     (src.match(/const PalBtn = /g) || []).length === 1 && src.includes('const PalBtn = ({ on, ...r }) => <button {...r} aria-pressed={on} className=')
     && src.includes('style={on ? { background: "var(--navy-soft)", color: "var(--navy)" } : undefined} />;') && !src.includes('style={on ? { background: "var(--navy)" } : undefined} />;') && src.indexOf("const PalBtn = ") < src.indexOf("function SiteLayoutDraw(")
     && !ed.includes("const PalBtn") && (ed.match(/<PalBtn /g) || []).length === 4 && !ed.includes("bg-[color:var(--navy)]"));
  ok("DRAW: a selected area's m² is less its holes (the Chrome check, 31 Oct)",
     ed.includes("withHoles(sel).geometry.coordinates.reduce((s, r, i) => s + (i ? -1 : 1) * window.WSLayouts.areaM2(r), 0)")
     && !ed.includes("areaM2(sel.geometry.coordinates[0])"));
  ok("DRAW: the panel shows what the map draws: a thing with no colour / fill / edge / opacity of its own shows its type's (the Chrome check, 31 Oct)",
     ed.includes("const st0 = k === \"area\" ? ASTY[raw.style] : k === \"line\" ? LSTY[raw.style] : null;")
     && ed.includes("fill: raw.fill || st0.fill, outline: raw.outline || st0.outline, opacity: raw.opacity == null ? st0.opacity : raw.opacity"));
  ok("DRAW: while drawing the card's own drawing is hidden, and read again on Done",
     card.includes("h.setVisible(!drawing);") && card.includes("if(wasDrawing.current && !drawing) load(wasDrawing.current);"));
  ok("DRAW: the words are few and name no back end; every failure through errSay",
     // NARROWED 31 Oct 2026 (PR 3): 6 errSay — + "Not added." / "Not deleted." for a picture; the pictures' Save has its own 409
     !/terra|mapbox|\bAPI\b|server|endpoint|uuid|json/i.test((edc.match(/>[^<>{}\n]{3,}</g) || []).join(" ")) && (ed.match(/errSay\("/g) || []).length === 6
     && !/\$\{x\}|\.status\b/.test(ed.split("res.status === 409").join("")));
}
// 31 Oct 2026 (task 4c PR 3, the mockup John approved: notes site-layout-pictures-mockup-1031, Q1-Q11 as recommended):
// the drawing tools' Pictures — a picture or one PDF page pinned under the layout by its four corners. Staff only.
{
  const cut = (t, name) => { const a = t.indexOf("function " + name + "("); return a < 0 ? "" : t.slice(a, t.indexOf("\nfunction ", a + 10)); };
  const ed = cut(src, "SiteLayoutDraw"), card = cut(src, "SiteLayoutCard");
  ok("⭐ PICTURES: a Pictures card in the drawing tools (Q1), between Selected and Layers; + Add a picture; one line when there are none",
     ed.includes('data-site-layout-pictures="1"') && ed.indexOf('data-site-layout-selected="1"') < ed.indexOf('data-site-layout-pictures="1"')
     && ed.indexOf('data-site-layout-pictures="1"') < ed.indexOf('data-site-layout-layers="1"')
     && ed.includes(">+ Add a picture</button>") && ed.includes("A PNG, JPG or PDF page, pinned under the layout."));
  ok("PICTURES: adding — a PNG, JPG or PDF up to 10 MB; a PDF's page and scale 1:N; white see-through ticked for a PDF (Q5); this phase or every phase (Q2)",
     ed.includes('accept=".png,.jpg,.jpeg,.pdf"') && ed.includes("PNG, JPG or PDF, up to 10 MB.") && ed.includes(">Page<input") && ed.includes(">Scale 1:<input")
     && ed.includes("clear: f ? /\\.pdf$/i.test(f.name) : x.clear") && ed.includes("Make white see-through") && ed.includes(">This phase</label>") && ed.includes(">Every phase</label>"));
  ok("PICTURES: it lands in the middle of the screen (lon / lat of the map's centre) and opens straight into Move corners",
     ed.includes("lon: String(c.lng), lat: String(c.lat)") && ed.includes("say(j.words);\n      startCorners(np.id);"));
  ok("⭐ PICTURES: Move corners pauses drawing (Terra Draw's static mode, the palette dimmed): numbered corners, ✥ moves it whole, ⟳ turns it; Done / Cancel (Q6)",
     ed.includes('try { e.draw.setMode("static"); } catch(x){}') && ed.includes('mk("slp-corner", "", String(i + 1))') && ed.includes('mk("slp-mover", "✥")') && ed.includes('mk("slp-turner", "⟳")')
     && ed.includes("Drag the numbered corners onto points you know; ✥ moves it whole, ⟳ turns it. Drawing is paused.")
     && ed.includes("<button onClick={cornersDone}") && ed.includes("<button onClick={cornersCancel} className={tb}>Cancel</button>")
     && ed.includes('...(corner ? { opacity: 0.45, pointerEvents: "none" } : {})') && ed.includes("if(e.cm) return;   // moving a picture's corners"));
  // NARROWED 31 Oct 2026 (task 4c PR 5): the key also carries the "Print under the layout" tick (on_sheet)
  ok("⭐ PICTURES: corners, opacity, name, every phase and the sheet tick are kept by the ONE Save (Q8), one write each with its own version (409 = Reload); adding and deleting are written at once",
     ed.includes("const picKey = (p) => JSON.stringify([p.corners, p.opacity, p.name, !!p.every, !!p.on_sheet]);")
     && ed.includes('fetch(`${API}/site-layouts/pictures/${encodeURIComponent(p.id)}`, { method: "PATCH"')
     && ed.includes('say("Someone else changed a picture. Reload to see their changes.", true)')
     && ed.includes('fetch(`${API}/site-layouts/pictures/${encodeURIComponent(p.id)}?version=${v}`, { method: "DELETE" })')
     && ed.includes("setPics(e.picList.filter(p => e.picBase[p.id]).map(p => picCopy(e.picBase[p.id])));"));
  ok("PICTURES: each row — an eye (hide while drawing, not saved), the name, 'every phase', and a ⋯ with Move corners, Fit to screen, Rename, every phase, Delete…",
     ed.includes('className="slp-eye" aria-pressed={!hid} aria-label={`${hid ? "Show" : "Hide"} ${p.name}`}')
     && ed.includes(">Move corners</button>") && ed.includes(">Fit to screen</button>") && ed.includes(">Rename</button>")
     && ed.includes('{p.every ? "Show in this phase only" : "Show in every phase"}') && ed.includes("Delete “{p.name}”?")
     && html.includes('.slp-eye::before{content:"◉";}') && !/confirm\(/.test(ed));
  ok("PICTURES: drawn by the map's own file (WSLayouts.pictures) UNDER the layout; put back after a basemap switch; gone when the tools close",
     ed.includes('e.pics = WSLayouts.pictures(m, { prefix: "dm-pic", before: () => e.h && e.h.layerIds()[0], url: picUrl });')
     && ed.includes("if(e.pics) e.pics.set(e.picList);   // the new style dropped them") && ed.includes("try { if(e.pics) e.pics.remove(); } catch(x){}")
     && ed.includes("e.blobs.forEach(u => URL.revokeObjectURL(u));"));
  ok("PICTURES: a code sign-in (its code in a header the map's image read cannot send) reads the image through the app and hands the map a copy",
     ed.includes("const picUrl = (p) => !ACCESS.code ? p.url : fetch(p.url)") && ed.includes("URL.createObjectURL(b)"));
  ok("PICTURES: the phase row says ' · 1 picture' (its own and every phase's); nothing else on Locations changes (card 1)",
     src.includes('const slPicWords = (n) => n ? ` · ${n} picture${n === 1 ? "" : "s"}` : "";')
     && card.includes("{slPicWords((p.pictures || 0) + ((lay && lay.pictures) || []).filter(x => x.every).length)}")
     && !card.includes("site-layout/pictures"));
  ok("PICTURES: ✥ and ⟳ measure from where the handle sat before the drag (Mapbox's dragstart comes after the first step), and every handle settles on dragend",
     ed.includes("mover.on(\"dragstart\", () => { from = cs.map(c => c.slice()); start = mid4(from); });")
     && ed.includes("mover.on(\"dragend\", () => { moveTo(); put(); });") && ed.includes("const t = G.toM(turnAt(base), o);")
     && ed.includes("k.on(\"dragend\", () => { cs[i] = k.getLngLat().toArray(); show(); put(); });")
     && !ed.includes("last = mover.getLngLat()") && !ed.includes("G.toM(turner.getLngLat().toArray(), o); a0"));
  ok("PICTURES: Done on unmoved corners says 'not moved' (not 'Save to keep them' beside a greyed Save — seen in Chrome, 31 Oct)",
     ed.includes("JSON.stringify(b.corners) === JSON.stringify(p.corners) ? `${p.name}: not moved.` : `${p.name}: corners set. Save to keep them.`"));
  ok("PICTURES: leaving with a picture changed and not saved asks Save or Discard, as the drawing does",
     ed.includes("if(e.dirty || e.pdirty){ ev.preventDefault(); ev.returnValue = \"\"; }") && ed.includes("const done = () => { if(e.cm) stopCorners(true); if(e.dirty || e.pdirty){"));
}
// 31 Oct 2026 (task 4a, PR 3a; the approved mockup notes\clp-screens-mockup-1031): Plan → CLP documents and Config's CLP stages
{
  const c0 = src.indexOf("// ================================================================= Plan → CLP documents");
  const c1 = src.indexOf("// ================================================================= Plan → Stockpiles");
  const cp = c0 > 0 && c1 > c0 ? src.slice(c0, c1) : "";
  const cpx = cp.split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
  ok("⭐ CLP DOCS: the page is its own section (ClpPage), a Plan-group rail item after the Simulation for every login, desk only (a phone gets the desk-only card)",
     cp.length > 6000 && /function ClpPage\(\{ access \}\)/.test(cp) && /* NARROWED 26 Nov 2026 (own look, icons step 1): no glyph on a NAV entry; each page's icon is a { d: ... } drawing */ code.includes('{ id: "clp", label: "CLP documents" },')
     && code.includes('{page === "clp" && !narrow && <ClpPage access={role} />}') && /\n  clp: \{ d: "M/.test(code)
     && !/PHONE_PAGES = \[[^\]]*clp/.test(code) && !/PHONE_READ_PAGES = \[[^\]]*clp/.test(code));
  ok("⭐ CLP DOCS: ONE list read; the writes are the record's own calls (POST new, PATCH, DELETE, send, changes, approve) and the files are fetched as blobs (draft, issue)",
     (cpx.match(/fetch\(`\$\{API\}\/clp\/documents`\)/g) || []).length === 1
     && cpx.includes('send("POST", "/clp/documents", body') && cpx.includes('send("PATCH", `/clp/documents/${encodeURIComponent(c.id)}`, body')
     && cpx.includes('send("DELETE", `/clp/documents/${encodeURIComponent(c.id)}`, null') && cpx.includes("/send`, { note: form.note || null }")
     // NARROWED 31 Oct 2026 (PR 3b): Ask for changes may carry its note as a task
     && cpx.includes("/changes`,\n    { note: form.note || \"\", ...(form.asTask ? { task: { due: form.due || null } } : {}) }") && cpx.includes("/approve`, { method: \"POST\"") && cpx.includes("body: JSON.stringify({ note: form.note || null, send_to: (form.sendTo || []).length ? form.sendTo : null }) }).then(okJSON)")   // NARROWED 31 Oct 2026 (PR 3c): + the ticked reviewer groups
     && cpx.includes('download(c, "draft.docx"') && cpx.includes("`issues/${i.no}.docx`") && cpx.includes("/approve-preview`)"));
  ok("🔴 CLP DOCS: who may do what is the server's — the page reads access.can_approve; a team's body is the cover only; places and team only on a CLP Wayscope did not list",
     cpx.includes("const appr = !!(access && access.can_approve);") && cpx.includes("const body = { cover: f.cover };")
     && cpx.includes("if(!c || !c.auto){ body.location_ids = f.places; body.team = f.team || null; }")
     && cpx.includes("const canEdit = appr || !!data.team;"));
  ok("🔴 CLP DOCS: every failure goes through errSay (no status number, no raw reply on the page)",
     (cpx.match(/errSay\(/g) || []).length >= 4 && !/\$\{e\}|e\.message|\.status\}|\(\$\{r\.status/.test(cpx));
  const cpStrings = (cpx.match(/'[^'\n]*'|"[^"\n]*"|`[^`\n]*`/g) || []).concat(cpx.match(/>[^<>{}]+</g) || []);
  const cpBanned = (x) => !x.includes("${API}") && x !== '"application/json"' && /\b(API|endpoint|server|backend|JSON|database|secure|real-time|predict\w*|optimi[sz]\w*|trucks?|IPT\d|token|cached)\b/i.test(x) || /\bAI\b/.test(x);
  ok("🔴 CLP DOCS: none of the banned or back-end words, and no team id, in anything a person reads",
     cpStrings.length > 60 && !cpStrings.some(x => cpBanned(x.replace(/\$\{API\}\/clp\/documents|"\/clp\/documents"|`\/clp\/documents[^`]*`/g, ""))),
     cpStrings.filter(x => cpBanned(x.replace(/\$\{API\}\/clp\/documents|"\/clp\/documents"|`\/clp\/documents[^`]*`/g, ""))).join(" | "));
  ok("CLP DOCS: the words — the status tones (Sent / Changes amber, Approved green), 'Approve as Issue N…', 'Building… about a minute', the blank-line rule, the exact-file promise",
     // NARROWED 9 Nov 2026 (card 11): a draft is the hollow ring (the – circle read "blocked")
     cp.includes('const CLP_TONE = { draft: "draft", sent: "warn", changes: "warn", approved: "ok" };') && cp.includes("Approve as Issue {c.next_issue}…")
     && cp.includes('const busyWords = "Building… about a minute";') && cp.includes('Anything left blank stays a "To complete" line.')
     && cp.includes("Download gives back the file exactly as approved."));
  // 2 Dec 2026 (task T15, John: "the mix design"): a gap in the CLP Word file is an amber margin line with no fill, so
  // nothing a person reads on the CLP page calls it yellow (the two sentences said "a yellow ... line" / "its yellow lines")
  ok("⭐ CLP DOCS (the mix look): no 'yellow' in anything a person reads on the CLP page; the gap is named 'To complete'",
     cpStrings.length > 60 && !cpStrings.some(x => /yellow/i.test(x)) && !cp.includes("stays a yellow") && !cp.includes("its yellow lines"),
     cpStrings.filter(x => /yellow/i.test(x)).join(" | "));
  ok("CLP DOCS: the editor's CSS lives in the page (.clp-form grid, .clp-places)", html.includes(".clp-form{") && html.includes(".clp-places"));
  // 11 Nov 2026 (card 3, John: yes): the plan-changed read sits with the page's other hooks, before its early returns
  ok("🔴 CLP DOCS (card 3): the plan-changed hooks come before the page's early returns (React's order of hooks)",
     cp.indexOf("const [changed, setChanged] = useState({});") > 0
     && cp.indexOf("const [changed, setChanged] = useState({});") < cp.indexOf('if(!data) return <div className="max-w-7xl mx-auto p-6 text-slate-400 text-sm">Loading…</div>;')
     && cp.includes("fetch(`${API}/clp/plan-changed`).then(r => okJSON(r))") && code.includes('"clp.changed": { title: "Since the last issue"'));
  // 11 Nov 2026 (cards 1-2 of notes\clp-before-friday-mockup-1111, John: yes)
  const _ns = cp.slice(cp.indexOf("const nextStep = (c, child) => {"), cp.indexOf("const primary = (c, child) => {"));
  ok("🔴 CLP DOCS (card 1): the next step is never the reviewers' send (no \"review\" step; it is in the \"⋯\" only)",
     _ns.length > 300 && !_ns.includes('"review"') && !_ns.includes("to reviewers") && cp.includes("to reviewers…</button>"));
  const _rm = cp.slice(cp.indexOf('<RowMenu name={c.name + " · " + teamWord(c)}>'), cp.indexOf("</RowMenu></div></td>"));
  const _at = (s) => _rm.indexOf(s);
  ok("⭐ CLP DOCS (card 1): the \"⋯\" lists what only reads first, then the line, then what writes or sends; Delete stays last",
     _at(">Download draft<") > 0 && _at(">Download draft<") < _at("Notes and tasks") && _at("Notes and tasks") < _at(">Document history<")
     && _at(">Document history<") < _at('className="row-menu-sep"') && _at('className="row-menu-sep"') < _at("to reviewers…")
     && _at("to reviewers…") < _at("Approve as Issue {c.next_issue}…") && _at("Approve as Issue {c.next_issue}…") < _at("Ask for changes…")
     && _at("Ask for changes…") < _at('"Edit cover details"') && _at('"Delete…"') > _at("Send for approval…") && html.includes(".row-menu-list hr.row-menu-sep{"));
  // 31 Oct 2026 (task 4a, PR 3b; the approved mockup notes\clp-notes-mockup-1031, Q1–Q12): notes and tasks on each CLP
  const cn = cp.slice(cp.indexOf("function ClpNotes("), cp.indexOf("function ClpPage("));
  ok("⭐ CLP NOTES: one read of the thread (GET …/notes) and its own writes (POST notes, POST tasks, PATCH and DELETE a task, DELETE a note); the reply's thread is drawn",
     cn.length > 4000 && (cn.match(/fetch\(`\$\{base\}\/notes`\)/g) || []).length === 1 && cn.includes("const base = `${API}/clp/documents/${encodeURIComponent(clp.id)}`;")
     // NARROWED 31 Oct 2026 (PR 3c): + Show to <group>. NARROWED 31 Oct 2026 (PR 3d, Q2): Show to is gone; a note and a task
     // carry the client tab's group (`grp`, empty on the Contractor tab). (The POST tasks check had sat inside 3c's comment.)
     && cn.includes('call("POST", "notes", { note: words, ...grp }') && cn.includes('call("POST", "tasks", { ...body, from_line: tf.from_line || null, ...grp }')
     && cn.includes('const grp = V.group ? { group: V.group } : {};')
     && cn.includes('call("PATCH", `tasks/${encodeURIComponent(tf.id)}`, body') && cn.includes('call("PATCH", `tasks/${encodeURIComponent(x.id)}`, { done: !x.done }')
     && cn.includes('call("DELETE", `tasks/${encodeURIComponent(x.id)}`, null') && cn.includes('call("DELETE", `notes/${encodeURIComponent(n.id)}`, null')
     && cn.includes("if(d && d.thread) setT(d.thread);"));
  ok("🔴 CLP NOTES: who may do what is the server's — Delete on a note only when it says can_delete, a task's ⋯ only when can_change; every open task has a Done box",
     // NARROWED 31 Oct 2026 (PR 3d, Q5): in a client tab the server also says can_tick (each side ticks its own) and a
     // stopped group's tab writes nothing (V.can_write)
     // NARROWED 30 Nov 2026 (L4 T33, T26 card 8): a note's Delete is red, last, in a ⋯
     cn.includes('{n.can_delete && V.can_write && <span className="ml-2"><RowMenu') && !cn.includes("{n.can_delete && V.can_write && <button") && cn.includes("{x.can_change && V.can_write && <RowMenu name={x.words.slice(0, 60)}>")
     && cn.includes('<input type="checkbox" checked={false} aria-label={`Done: ${x.words}`} onChange={() => tick(x)} />')
     && cn.includes("const ourOpen = (x) => !x.done && x.can_tick !== false;")
     && cn.includes('<input type="checkbox" checked={false} disabled aria-label={`Done: ${x.words}. The client ticks it`} />'));
  ok("CLP NOTES: the panel's words — the heading, 'N open · M done', the done ones folded, '+ Add a task', For / Due (optional), 'Add note', the note box's placeholder, the steps as grey ↗ lines",
     cn.includes("Notes and tasks · {clp.name} · {teamWord(clp)}") && cn.includes('{open.length} open{done.length ? ` · ${done.length} done` : ""}')
     && cn.includes('<details className="mt-2" data-clp-done="1">') && cn.includes(">+ Add a task</button>") && cn.includes(">Due (optional)</label>")
     // NARROWED 31 Oct 2026 (PR 3d): the placeholder names who reads the tab once the CLP has client tabs
     && cn.includes('placeholder={who ? `Write a note for ${who}` : "Write a note for everyone who can see this CLP"}') && cn.includes('className="clp-step" data-clp-step={n.step}>{n.step === "review-returned" ? "↩" : n.step === "review-accepted" ? "✓" : "↗"} {n.step_word} by'));   // NARROWED 31 Oct 2026 (PR 3c): ↩ / ✓ for a client's return / acceptance
  ok("⭐ CLP NOTES: a task from a To complete line — the last built draft's lines, four then '… N more lines from the draft of …', choosing one fills the words; none built yet says to download the draft once; a gone line is shown, never ticked",
     cn.includes("(allLines ? lines : lines.slice(0, 4)).map(l => (") && cn.includes("more lines from the draft of {clpWhen(t.lines.at)}")
     && cn.includes("onChange={() => setTf(f => ({ ...f, from_line: l.line, words: l.words }))}")
     && cn.includes('No draft built yet. Download the draft once, then its "To complete" lines are listed here.')
     && cn.includes("✓ no longer in the draft of {clpShort(x.line_gone_at)}") && cn.includes("To complete · {x.from_section}"));
  ok("CLP NOTES: the one email's result in words ('They have an email about it.' / 'The email to them did not go.'), never a code",
     cn.includes('d.email === "sent" ? `${first} They have an email about it.`') && cn.includes('`${first} The email to them did not go.`'));
  ok("⭐ CLP NOTES: the list — a Tasks column (open, then overdue in red or the next due date, else the notes count), the Tasks filter (Any · Open · Given to me · Overdue) and 'Notes and tasks (N open)' in every row's ⋯",
     // NARROWED 10 Nov 2026 (wave 4, card 4): + the tablet card's label on the Tasks cell
     cp.includes('<th scope="col">Last issue</th><th scope="col">Tasks</th>') && cp.includes('<td data-label="Tasks" data-clp-tasks-cell="1">{tk(c).open > 0 ? <>{tk(c).open} open')
     && cp.includes("{tk(c).overdue} overdue</span>") && cp.includes("due {clpShort(tk(c).next_due)}") && cp.includes('{tk(c).notes} note{tk(c).notes === 1 ? "" : "s"}')
     && cp.includes('+ {tk(c).client_open} with the client</span>}')   // NARROWED 31 Oct 2026 (PR 3d, Q8): the second line
    
     && cp.includes('<option value="">Any</option><option value="open">Open</option><option value="mine">Given to me</option><option value="overdue">Overdue</option>')
     // NARROWED 31 Oct 2026 (PR 3d, Q8): the filter adds the client tabs' tasks
     && cp.includes('fTasks === "open" ? tk(c).open + (tk(c).client_open || 0) > 0 : fTasks === "mine" ? tk(c).mine_open + (tk(c).client_mine_open || 0) > 0')
     && cp.includes(': tk(c).overdue + (tk(c).client_overdue || 0) > 0))')
     && cp.includes('<button type="button" onClick={() => openNotes(c)}>Notes and tasks{tk(c).open > 0 ? ` (${tk(c).open} open)` : ""}</button>'));
  ok("CLP NOTES: the approve card names the open tasks and the first overdue one with 'See the tasks', and never blocks (Approve's disabled test is unchanged); Ask for changes' tick names the team",
     cp.includes('{pv.tasks && pv.tasks.open > 0 && <p className="mb-2" data-clp-approve-tasks="1">') && cp.includes(">See the tasks</button>")
     && cp.includes("disabled={building === panel.clp.id || !pv || !!pv.problem} data-clp-approve-go=\"1\"")
     && cp.includes('Also add it as a task for {panel.clp.team_name || "planners and admins"}</label>'));
  ok("CLP NOTES: Delete names the notes and tasks going with the CLP; Clear says they stay",
     cp.includes('`Delete the CLP "${c.name}"${also ? `, its ${also}` : ""}? This cannot be undone.`')
     && cp.includes('It stays in the list, blank${also ? `, with its ${also}` : ""}.'));
  ok("CLP NOTES: the thread's CSS lives in the page", html.includes(".clp-thread{") && html.includes(".clp-step{") && html.includes(".clp-line{"));
  // Config → Planning → CLP document
  // NARROWED 2 Dec 2026 (L4 T59, G8 card 58a): a reader's own view (data-cfg="clp-stages-read") sits before the editor and has its own
  // two-column table; these checks read the EDITOR, from the IIFE's start to its end
  const cf = src.slice(src.indexOf("const DEF = (meta && meta.clp_stage_defaults) || {};"), src.indexOf('data-cfg="clp-stages"') + 6000);
  const cfEd = src.slice(src.indexOf('data-cfg="clp-stages"'), src.indexOf('data-cfg="clp-stages"') + 6000);
  ok("⭐ CLP STAGES: Config → Planning has the CLP document card — the programme type, the stages table (No., name, the kinds of work), + Add a stage up to 8, the template's stages from meta until changed",
     src.includes('data-cfg="clp-stages"') && cf.includes('const DEF = (meta && meta.clp_stage_defaults) || {};')
     && cf.includes('{[["infrastructure", "Infrastructure"], ["building", "Building"]].map(') && cf.includes("{stages.length < 8 && (")
     && cf.includes(">+ Add a stage</button>") && cf.includes("Up to 8. A kind of work in no stage gets a stage of its own after the last.")
     && cf.includes('const prefix = prog === "building" ? "3.1" : "3.2";'));
  ok("CLP STAGES: a kind of work shows by its label only (an unknown one is kept but not shown: never an id on screen); a kind of work is offered for one stage only",
     cf.includes('const dLabel = (id) => (discs.find(x => x.id === id) || {}).label || "";')
     && cf.includes("(st.disciplines || []).filter(dd => discs.some(x => x.id === dd)).map(dd => (")
     && cf.includes("discs.filter(x => !used.has(x.id)).map(x => <option key={x.id} value={x.id}>{x.label}</option>)"));
  ok("CLP STAGES: a stage's kinds of work sit under its name in one cell, so the name box takes the card's width (the UI audit read the template's 45-character name clipped beside a third column)",
     cfEd.includes('<th scope="col">Stage and the kinds of work in it</th>') && !cfEd.includes('<th scope="col">Kinds of work in it</th>')
     && cf.includes('<td style={{ whiteSpace: "normal", width: "100%" }}><input className="ctl w-full" value={st.name || ""} aria-label={`Stage ${i + 1} name`}')
     && cf.includes('<div className="flex flex-wrap items-center gap-1.5 mt-1.5">'));
}

// ---- 31 Oct 2026 (task 4a, PR 3c): a client reviewer's Wayscope is ONE page; the server's wall is test_clp_reviewers /
// smoke_reviewer_wall, this is the page's own share of it
{
  const fnB = (name) => { const i = code.indexOf(`function ${name}(`); if (i < 0) return ""; const j = code.indexOf("\nfunction ", i + 10); return code.slice(i, j < 0 ? undefined : j); };
  const rp = fnB("ReviewPage").split("\nconst USER_STATUS")[0];   // the Users section's tables follow it
  const paths = [...rp.matchAll(/\$\{API\}([^`"]*)/g)].map(m => m[1]);
  ok("⭐ REVIEW PAGE: ReviewPage exists and every read and write it makes is under /review/ (five of them)",
     rp.length > 2000 && paths.length >= 4 && paths.every(p => p.startsWith("/review/")), paths.join(" , "));
  ok("🔴 REVIEW PAGE: it draws no rail, no Dashboard, no map, no Portal, no task and no Approve",
     !/RailNav|Portal|Dashboard|PublicMap|mapboxgl|ClpNotes|Approve/.test(rp));
  ok("🔴 REVIEW PAGE: every failure goes through errSay / errFrom (no status number, no raw reply)",
     (rp.match(/errSay\(/g) || []).length >= 4 && rp.includes("throw await errFrom(r);") && !/\.status\}|\(\$\{e\}\)|e\.message/.test(rp));
  const rpWords = [...rp.matchAll(/>([^<>{}]+)</g)].map(m => m[1]).join(" ") + " " + [...rp.matchAll(/"([A-Z][^"]{8,})"/g)].map(m => m[1]).join(" ")
                + " " + [...rp.matchAll(/`([^`]{8,})`/g)].map(m => m[1]).join(" ");
  ok("🔴 REVIEW PAGE: its words name no API, server, token, endpoint, database or team id, and never say secure",
     !/\b(API|server|token|endpoint|database|cached|backend|IPT\d|secure)\b/i.test(rpWords.replace(/\$\{API\}[^ ]*/g, "")),
     (rpWords.match(/\b(API|server|token|endpoint|database|cached|backend|IPT\d|secure)\b/i) || [""])[0]);
  ok("⭐ REVIEW PAGE: the App opens it only for a reviewer, and the staff app never for one",
     code.includes('{view === "review" && role && role.via === "reviewer" && <ReviewPage role={role} />}')
     && code.includes('{view === "portal" && !(role && role.via === "reviewer") && (')
     && code.includes('setView(info && info.via === "reviewer" ? "review" : "portal");')
     && code.includes('if(j && j.signed_in && j.reviewer){ ACCESS.info = j.reviewer; setRole(j.reviewer); setWho(j.reviewer.name || ""); setView("review"); }'));
  ok("REVIEW PAGE: Accept asks once; Return needs a comment; a newer unsent issue says so",
     rp.includes("window.confirm(`Accept Issue ${n} of the ${open.name} CLP for ${open.group_name}?`)")
     // NARROWED 31 Oct 2026 (PR 3d, Q7): "Comments" is "Notes" on the reviewer's page
     // NARROWED 9 Nov 2026 (card 11): Return has its own box on the decision card; its button stays off until something is written
     && rp.includes('<button type="button" className="btn-pri" disabled={busy || !ret.trim()} data-review-return-go={n}')
     && rp.includes('{ issue_no: n, decision: "returned", words: ret }')
     && rp.includes("The contractor has a newer issue that is not sent to {open.group_name} yet."));
  ok("REVIEW PAGE: a phone card's Open button is a 44 px tap (the UI audit's targets-44px row, 31 Oct)",
     rp.includes('className="btn-sec mt-3" style={{ minHeight: 44 }} onClick={() => show(c.id)}'));
  // 31 Oct 2026 (task 4a, PR 3d; notes\clp-client-thread-mockup-1031, Q1–Q10): the client's own notes and tasks
  ok("⭐ REVIEW PAGE (PR 3d): Notes and tasks — the group's tasks both ways, a Done box only where the server says can_tick, Delete only on their own",
     rp.includes('<h3 className="clp-h3" style={{ marginTop: 0 }}>Notes and tasks</h3>')
     && rp.includes("{tc.ours} open for your group · {tc.theirs} open for the contractor")
     && rp.includes("<td style={{ width: 36 }}>{x.can_tick")
     && rp.includes("aria-label={`Done: ${x.words}. The contractor ticks it`}") && rp.includes("{x.can_change && <RowMenu")
     // NARROWED 30 Nov 2026 (L4 T33, T26 card 8): Delete on their own task or note is red, in a ⋯
     && rp.includes('{x.can_delete && <span className="ml-2"><RowMenu') && rp.includes('send("POST", "tasks", { words: rtf.words, for: rtf.for, due: rtf.due || null }'));
  ok("REVIEW PAGE (PR 3d, Q7): Comments became Notes", !/Add comment|Add a comment|No comments yet|Comment added/.test(rp)
     && rp.includes(">Add note</button>") && rp.includes(">Add a note</label>") && rp.includes("No notes yet."));
  ok("REVIEW PAGE (PR 3d, Q8): the list says how many tasks are for the group, on a desk and a phone",
     (rp.match(/\{c\.tasks_open\} task\{c\.tasks_open === 1 \? "" : "s"\} for your group/g) || []).length === 2);
  const cnB = code.slice(code.indexOf("function ClpNotes("), code.indexOf("function ClpPage("));
  ok("⭐ CLP NOTES (PR 3d, Q1): a tab for the Contractor and each client group, only once the CLP was sent; the line under it says who reads it",
     cnB.includes('{clients.length > 0 && (') && cnB.includes('role="tablist" aria-label="Whose notes and tasks" data-clp-tabs="1"')
     && cnB.includes('{ id: "", name: "Contractor", open: t.tasks.filter(x => !x.done).length }')
     && cnB.includes("The client never sees this tab.") && cnB.includes("does not see this tab.") && cnB.includes("The teams do not see this tab."));
  ok("🔴 CLP NOTES (PR 3d, Q2): the Show to tick is gone", !/show_to|showTo|Show to |shown_to/.test(cnB) && !cnB.includes("data-clp-show-to"));
  ok("CLP NOTES (PR 3d, Q3, Q6): the Contractor tab's grey send line opens the group's tab; Make a task is for the planners and admins, in the client's tab",
     cnB.includes("data-clp-open-tab={n.group_id}>Open its tab</button>")
     && cnB.includes('call("POST", "tasks", { words: n.words, for: "approvers", from_note: n.id }')
     && cnB.includes("From {x.from_note_by}'s note") && !cnB.includes("x.from_group"));
  ok("CLP NOTES (PR 3d): the approve card counts the client's open tasks on their own line",
     code.includes('{pv.tasks && pv.tasks.client_open > 0 && <p className="mb-2" data-clp-approve-client="1">'));
  ok("REVIEW PAGE: the sign-in card is 'Sign in' and says reviewers from a client sign in here too",
     code.includes("Reviewers from a client sign in here too."));
  const up = fnB("UsersPage");
  ok("⭐ CLIENT REVIEWERS: the Users tab reads and writes /admin/reviewers and /admin/reviewer-groups; a group's Delete only when the reply allows it",
     up.includes("call(`/admin/reviewers${qs()}`)") && up.includes('call(`/admin/reviewer-groups${qs()}`, "POST", { name: newGroup.trim() })')
     && up.includes("{g.can_delete && <button") && up.includes('data-users-reviewers="1"'));
  ok("🔴 CLIENT REVIEWERS: a reviewer is added with a name, email, group and end date — no role, team or code",
     up.includes('call(`/admin/reviewers${qs()}`, "POST", { name: f.name.trim(), email: f.email.trim(), group_id: f.group_id, ends_on: f.ends_on || null })'));
}

// ---- 2 Nov 2026: the Dashboard's Sites filter, and Copy / Download on every chart (the approved mockup notes\dashboard-site-mockup-1102) ----
{
  const dash = code.slice(code.indexOf("function Dashboard("), code.indexOf("function DashboardToday("));
  const dashPre = dash.slice(0, dash.indexOf("if(err) return"));
  ok("⭐ SITES: the pick is read from, and written to, the ADDRESS ('#dashboard?sites=L019,L004'), keeping a pinned screen number; hashParts reads the query apart",
     /function sitesFromHash\(\)\{/.test(code) && code.includes('new URLSearchParams(query).get("sites")') && code.includes("function writeSitesToHash(ids){")
     && code.includes('"#dashboard" + (rest ? "/" + rest : "") + (ids.length ? "?sites=" + ids.map(encodeURIComponent).join(",") : "")')
     && code.includes("history.replaceState(null, \"\", next)") && dash.includes("useState(() => sitesFromHash())"));
  ok("⭐ SITES: a forecast line counts when its route starts OR ends at a picked location (the CLP's rule); the pick is a dependency of the figures",
     dash.includes("(!sites.length || sites.includes(r.origin_id) || sites.includes(r.dest_id)) &&") && dash.includes("lineKey, sites.join(\",\")]);")
     && dash.includes("if(sites.includes(r.origin_id) || sites.includes(r.dest_id)) out.add(r.route_id);"));
  ok("🔴 SITES: the new hooks sit before the early returns (React #310), and the locations come from the existing locations read only",
     dashPre.includes("const [sites, setSitesState]") && dashPre.includes("const weekShown = useMemo(") && dashPre.includes("const gaShown = useMemo(")
     && dashPre.includes("fetch(`${API}/locations/geojson`).then(okJSON)") && (dash.match(/locations\/geojson/g) || []).length === 1);
  ok("SITES: one button 'All sites' / 'N sites' with a tick-box menu of EVERY location grouped by type (LOC_TYPES order), a count, Clear; the chip and the kicker say the pick",
     code.includes("function SitesMenu({ locList, sites, onChange }){") && code.includes('{n ? `${n} site${n === 1 ? "" : "s"}` : "All sites"} ▾') && code.includes('data-sites-menu="1"')
     && code.includes('<input type="checkbox" checked={sites.includes(l.id)} onChange={() => toggle(l.id)} />') && code.includes("None picked: every site")
     && dash.includes("<SitesMenu locList={locList} sites={sites} onChange={setSites} />") && dash.includes("`Sites: ${sitesWords(sites, locList)}`")
     && dash.includes("sites: () => setSites([])") && dash.includes("const clearAll = () => { setSites([]);"));
  ok("SITES: the week, last week's account, Gate arrivals and the Simulation line follow the pick; the abnormal strip asks the server with ?sites=; the carbon target stays scheme-wide and says so",
     code.includes("function cutGatesBySites(ga, sites){") && code.includes("function cutWeekBySites(week, routes){")
     && dash.includes("<GateArrivalsPanel ga={gaShown}") && dash.includes("<SimDashLine ga={gaShown}") && (dash.match(/<DashboardToday meta=\{meta\} week=\{weekShown\}/g) || []).length === 2
     && dash.includes("const wkTot = (weekShown && weekShown.commit") && dash.includes('<AbnormalStrip onOpen={onOpen} sites={sites} />')
     && code.includes('const siteQ = (sites && sites.length) ? "?sites=" + sites.map(encodeURIComponent).join(",") : "";')
     && code.includes('Carbon target · all-in{scheme ? " · scheme-wide" : ""}')   // NARROWED 25 Nov 2026 (the Dashboard rethink, B)): "· all-in" (the drawing) && !/<BulletinMenu[^>]*sites/.test(dash)
     && dash.includes("{sites.length ? ` · ${sitesWords(sites, locList)}` : \"\"}"));
  ok("CHART BUTTONS: ONE component (ChartTools) drawn by ChartCanvas; Copy writes a PNG to the clipboard and falls back to a download that says 'Saved instead'; Download saves the same PNG",
     code.includes("function ChartTools({ title, scope, getPlot, inline }){") && code.includes('new ClipboardItem({ "image/png": make() })') && code.includes('await download("Saved instead")')
     && code.includes('chartToast(say("Copied"))') && code.includes("a.download = name;") && (code.match(/<ChartTools /g) || []).length === 4 /* NARROWED 24 Nov 2026 (Dashboard rethink A2, gate dials): + the gate dials' own, in their title row */ /* NARROWED 17 Nov 2026 (best option step 3): + the Route choices record, in its own head */
     // NARROWED 10 Nov 2026 (wave 3, finding 5): drawn once as `tools`, in the box or in the chart's own title row (`head`)
     && code.includes("const tools = !notools && sized && <ChartTools title={title || autoTitle} scope={scope} getPlot={getPlot} inline={!!head} />;"));
  ok("CHART BUTTONS: the picture is drawn at 2x on WHITE, redrawn light off screen, the title above and ONE scope line below (scheme, the page's parts, 'Wayscope, <date>', the demo notice)",
     code.includes("const CHART_PNG_SCALE = 2;") && code.includes('x.fillStyle = "#FFFFFF"; x.fillRect(0, 0, W, H);') && code.includes("C.defaults.color = CHART_MUTED; C.defaults.borderColor = CHART_GRID;")
     && code.includes("animation: false, devicePixelRatio: CHART_PNG_SCALE") && code.includes("out.push(`Wayscope, ${longDate(localIsoDate())}`);") && code.includes("out.push(`DEMO · ${TENANT.demo_notice}`);")
     && code.includes("function drawSvgPlain(svg){"));
  ok("CHART BUTTONS: 30 px, named, the glyph drawn by CSS (::before), not on the big screen or a phone",
     /\.chart-tool\{width:30px;height:30px;/.test(html) && html.includes('.chart-tool-copy::before{content:"\\29C9";}') && html.includes('.chart-tool-dl::before{content:"\\2193";}')
     && html.includes(".dash-wall .chart-tools, .sim-wall .chart-tools{display:none;}") && /@media \(max-width:767px\)\{ \.chart-tools\{display:none;\} \}/.test(html)
     && src.includes('aria-label={`Copy chart: ${t}`}') && src.includes('aria-label={`Download chart: ${t}`}'));
  ok("CHART BUTTONS: the Dashboard's eight working charts, Gate arrivals, the stockpile charts, the CLP carbon pair and the Simulation's timeline each carry a title; the page's own scope rides on the Dashboard's",
     (dash.match(/<ChartCanvas config=\{\w+\}[^\n]*title=\{[^\n]*scope=\{dashScope\} \/>/g) || []).length === 8
     // NARROWED 24 Nov 2026 (Dashboard rethink A2, gate dials): the dials carry their own ChartTools with the same scope
     && code.includes('<ChartTools inline title={picTitle} scope={[ga.label, sited || null]} getPlot={async () => gaDialsPicture(shown, dialName)} />')
     && code.includes('const picTitle = "Gate arrivals: each gate against its capacity";') && !code.includes('title="Gate arrivals: lorries a day at each gate"') && code.includes('title="Simulation: when queues start" scope={[D.label]}')
     && code.includes("const dashScope = [rangeLabel,"));
  // 5 Nov 2026 (task 0d-2, the user: "Yes, as recommended" to notes\busy-hours-apply-mockup-1105 Q1-Q20)
  // REVERSED 17 Nov 2026 (ui-best-option-1117, Q6; the user: "Yes, as recommended"; it bends the 5 Nov line): the offer no
  // longer says "{o.label} is also shorter and quicker all day: Make primary may suit better." (on R013 it advised Alt 2
  // under a Best option card that named Alt 1); the card says when a second option trades too.
  ok("BUSY HOURS: the Routes page offers 'Use Alt N on weekdays HH–HH' to a planner / admin (can_use) and says when Make primary may suit better (Q3)",
     code.includes("Use {o.label} on weekdays {b.from}–{b.to}") && code.includes("busy.can_use && (o.bands || []).filter(b => !(o.in_use || []).includes(b.from))")
     && !code.includes("Make primary may suit better") && !code.includes("is also shorter and quicker all day")
     && code.includes("function boAlso(list){")
     && code.includes("postJSON(`/routes/${encodeURIComponent(routeId)}/busy-hours`, body)"));
  ok("BUSY HOURS: the in-use line — its hours, since / by, Stop, Use again when paused (Q11), 'No longer offered' (Q12), the share of trips, what it saves or ADDS in red (Q19)",
     code.includes('{u.status === "in_use" ? "In use" : "Paused"} on weekdays {u.from}–{u.to}') && code.includes('busyPost({ stop: true, from: u.from }, "It was not stopped.")')
     && code.includes("Alt {u.alt} is a different road since the last Route all: check it again.") && code.includes("No longer offered after the latest collision history.")
     && code.includes("% of this route's trips set off then (its gates are open {u.open[0]}–{u.open[1]}), so the plan's figures use Alt {u.alt} for them.")
     && code.includes('style={sw.adds ? { color: "var(--bad-text)" } : {}}') && code.includes("over the approved plan ({Math.round(sv.trips)} of {Math.round(sv.of)} trips).")
     && code.includes("So far, from recorded loads:") && code.includes("(estimated)."));
  ok("BUSY HOURS: busyWords says 'Saves about …' when every figure is down, 'Adds about …' when every figure is up, and each one's way when they differ",
     code.includes("function busyWords(s){") && code.includes("text: `Saves about ${list(parts.map(([v, f]) => f(v)))}`")
     && code.includes("text: `Adds about ${list(parts.map(([v, f]) => f(v)))}`") && code.includes('`${f(v)} ${v > 0 ? "more" : "less"}`')
     // the local Chrome check (5 Nov): a mixed sentence was red throughout, the saved hours too — now only the added figures
     && code.includes("return { adds: false, mixed: words, text: list(words.map(x => x.w)) };")
     && code.includes('<span style={x.more ? { color: "var(--bad-text)" } : {}} data-busy-more={x.more ? "1" : undefined}>{x.w}</span>')
     && code.includes("{sw.mixed ? <BusyMixed words={sw.mixed} /> : sw.text} over the approved plan"));
  ok("BUSY HOURS: the Routes row's chip 'Peak hours: Alt N' (hover: the hours; amber while paused) from the diversions read; the Look-ahead's chip from the line context",
     code.includes("setBusyUses(dv.busy || [])") && code.includes('data-route-busy={r.id} title={`Weekdays ${u.from}–${u.to}')
     // NARROWED 26 Nov 2026 (own look B1): paused is the one status chip (amber, a shape and the same words), in use the house chip
     && code.includes("Peak hours: Alt {u.alt}</span>") && code.includes('<RowStatus word={`Peak hours: Alt ${u.alt}`} tone="warn" /></span>))}') && code.includes("(c.busy_hours && (c.busy_hours.options || []).length) ? `Peak hours: Alt ${c.busy_hours.options[0].alt}` : null"));
  ok("BUSY HOURS: the Carbon planner's 'Route choices' block reads /api/busy-hours, shows nothing with no use, sums them, and says it is already in the total (Q17)",
     code.includes("function CarbonRouteChoices(){") && code.includes("fetch(`${API}/busy-hours`)") && code.includes("if(!uses.length) return null;")
     && code.includes("All route choices") && code.includes("Planned, to the end of the approved plan. Already inside the carbon total and the target.")
     && code.includes("<CarbonRouteChoices />"));
  ok("BUSY HOURS: the Forecasts spreadsheet gains the two peak-hour columns, summed over the line's months",
     code.includes('"Peak-hour road: trips", `Peak-hour road: saved / added ${CUR()}, kg CO2e`') && code.includes("const b = e.busy || (e.busy = { trips: 0, kg: 0, eur: 0 });"));
  // NARROWED 27 Nov 2026 (claude/route-line-spec): the opacities are the route-line table's (RLS_S), today's pinned here
  const RLS_S_ = require("./lib/route_line_styles").load("frontend").simulation_map;
  // REVERSED 28 Nov 2026 (S3, Q9; John: "Yes, as recommended"): the busy road in the ONE grey at full strength, NO glow (was
  // the navy with a glow); still only in its hours, the main stretch it replaces faded, painted only when that changes
  ok("BUSY HOURS, Simulation (Q14 = C; S3 Q9): the busy road in the one grey only in its hours, no glow, the main stretch it replaces faded, painted only when that changes; never drawn with the grey routes",
     code.includes('m.addLayer({ id: "sim-busy", type: "line", source: "sim-busy"') && !code.includes('"sim-busy-glow"')
     && code.includes('m.setPaintProperty("sim-busy-main", "line-opacity", ["case", ["all", act, ["==", ["get", "own"], 1]], SB.main_faded_opacity, RLS_S.simulation_route.opacity]);')
     && RLS_S_.peak_hours_road.main_faded_opacity === 0.25 && RLS_S_.simulation_route.opacity === 1
     && RLS_S_.peak_hours_road.on_opacity === 1 && RLS_S_.peak_hours_road.glow_on_opacity === undefined
     && RLS_S_.peak_hours_road.color === RLS_S_.simulation_route.color
     && code.includes("if(sig !== busyOn.current){") && code.includes("if(lg.alt) return;") && code.includes("if(!busyMain[k]) lines.push("));
  ok("BUSY HOURS, Simulation: a notice when the hours start or end that fades after 4.5 s (a status region), the band and both marks on the timeline, one key line",
     code.includes("lorries now take Alt ${on[0].alt} (peak hours, weekdays)`") && code.includes("back on ${off.length === 1 ? \"its\" : \"their\"} usual road`")
     && code.includes("noteTimer.current = setTimeout(() => setNote(n => ({ ...n, on: false })), 4500);")
     && code.includes('<div className={"sim-busy-note" + (note.on ? " on" : "")} role="status" aria-live="polite" data-sim-busy-note="1">')
     && code.includes("data-sim-tl-busy={u.band}") && code.includes("`${u.from} ${u.route} Alt ${u.alt}`") && code.includes("`${u.to} back`")
     && code.includes("`Peak-hour road (${simBusyUses(D).map(u => `${u.route} Alt ${u.alt}, weekdays ${u.from}–${u.to}`).join(\"; \")})`")
     // NARROWED 28 Nov 2026 (S3, Q9): the key's line is the table's grey, no shadow
     // NARROWED 30 Nov 2026 (S3 review): its width is the table's key_width (3 px), not typed
     && /\.sim-busy-note\{position:absolute;/.test(html) && html.includes(".sim-line-busy{border-top:var(--rl-simulation-map-peak-hours-road-key-width) solid var(--rl-simulation-map-peak-hours-road-color);}")
     && html.includes("--rl-simulation-map-peak-hours-road-key-width:3px;")
     && !/\.sim-line-busy\{[^}]*box-shadow/.test(html));
  ok("BUSY HOURS, Simulation: the frame carries its time (the map's tint reads it)", code.includes("return { t, feats, laden, empty, mixers, waiting, onSite, gates, stations, held, heldBy, heldLost };"));
}

// 5 Nov 2026 (group 6, PR 2; card 6): the Dashboard's Concerns section — planners and admins only, folded and read on first
// open, the Dashboard's months and Sites, counts only, Copy / Download on its chart
{
  // NARROWED 9 Nov 2026 (v2.1 task 2.1-1): TrafficDash follows ConcernsDash; the slice ends where it starts
  const cd = code.slice(code.indexOf("function ConcernsDash("), code.indexOf("const TL_STATE = "));
  ok("CONCERNS DASH: the section exists, reads /api/concerns/figures with the range and the Sites, only once opened",
     cd.length > 1500 && cd.includes("fetch(`${API}/concerns/figures?${q}`)") && cd.includes("if(!open) return;")
     && cd.includes('"&sites=" + sites.map(encodeURIComponent).join(",")') && cd.includes("<summary>Concerns from the public</summary>"));
  ok("CONCERNS DASH: shown only to planners and admins, never on the big screen or a phone; the App passes canApprove",
     code.includes("{canApprove && !wall && !phone && <ConcernsDash months={months} lo={D.lo} hi={D.hi} sites={sites}")
     && code.includes('<Dashboard meta={meta} phone={narrow} canApprove={canApprove}')
     // NARROWED 11 Nov 2026 (CLOCS idea C-I1): + initialQueue (the render harness's months with a queue)
     // NARROWED 24 Nov 2026 (the Dashboard rethink, A1): + initialLimits (the traffic limits read once at load)
     && code.includes("function Dashboard({ meta, initialData, initialWeek, initialTarget, initialGates, initialClp, initialLocations, initialQueue, initialLimits, onWall, onOpen, phone, canApprove }){"));
  ok("CONCERNS DASH: the five figures, the monthly chart with a title and scope (Copy / Download), by kind, busiest routes",
     ['label="received"', 'label="open now"', 'label="working days to first reply (median)"', 'label="working days to close (median)"',
      "replied within ${data.reply_days} working days"].every(w => cd.includes(w))
     && cd.includes('<ChartCanvas config={cfg} title="Concerns received a month" scope={scope} />')
     // REVERSED 9 Nov 2026 (v2.1 2.1-11b): per 1,000 lorry movements, or visits (the organisation's count)
     && cd.includes('data-concern-kinds="1"') && cd.includes('data-concern-routes="1"') && cd.includes('Per 1,000 planned lorry {per === 2 ? "movements" : "visits"}')
     && !cd.includes("two-way"));
  // NARROWED 9 Nov 2026 (v2.1 2.1-11b): the deliveries × the organisation's count (pv from the Dashboard's meta), not a literal 2
  // REVERSED 2 Dec 2026 (L4 card T19 · 4): the whole range counted months still to come (a third of the rate to date). The
  // rate now divides by the movements planned up to the top strip's cut and names the cut; never the last month alone either
  ok("⭐ CONCERNS DASH: the per-1,000 line divides by the movements planned to the strip's cut and names it ('to 22 Nov'), never by months still to come, never the last month alone",
     cd.includes("const moves = per * toCut.trips;") && cd.includes("const per = pv === 1 ? 1 : 2;") && !cd.includes("tripsM.reduce(")
     && code.includes("toCut={K.cutWords ? { trips: K.tripsToCut, when: K.cutWords } : null} />") && cd.includes("rate = { v: data.received * 1000 / moves, m: toCut.when };")
     && cd.includes('Per 1,000 planned lorry {per === 2 ? "movements" : "visits"} to {rate.m}: {') && !cd.includes("over {rate.m}.") && !cd.includes("tripsM[tripsM.length - 1]")
     && code.includes("if(r.tonnes > 0 && r.planned_to_cut_t) T.tripsCut += r.trips * Math.min(1, r.planned_to_cut_t / r.tonnes);"));
  ok("🔴 CONCERNS DASH: counts only — the section never prints a concern's words, name, email or place",
     !/\.(words|name|email|phone|lat|lon|registration)\b/.test(cd.replace(/r\.words|k\.kind_text/g, "")));
}

// 5 Nov 2026 (the mockup John approved, notes layout-fullscreen-mockup-1105, Q1-Q8 as recommended): a site's layout full screen
{
  const cut = (t, name) => { const a = t.indexOf("function " + name + "("); return a < 0 ? "" : t.slice(a, t.indexOf("\nfunction ", a + 10)); };
  const ed = cut(src, "SiteLayoutDraw"), edc = cut(code, "SiteLayoutDraw"), dm = cut(src, "DataManagement"), dmc = cut(code, "DataManagement");
  ok("⭐ FULL SCREEN: the same grid that holds the ONE map is laid over the window (sl-full, fixed, inset 0) — no second map, no portal",
     dm.includes('+ (full ? " sl-full" : "")') && dm.includes('data-full={full ? "1" : undefined}') && (dm.match(/<div ref=\{mapDiv\}/g) || []).length === 1
     && /\.sl-full\{position:fixed;inset:0;z-index:70;margin:0 !important;/.test(html) && !/createPortal/.test(dm));
  ok("⭐ FULL SCREEN: Chrome is asked for its own full screen too (Q1), as the big screen does; leaving asks it back only when this page asked",
     dmc.includes("document.documentElement.requestFullscreen().catch(() => { fsAsked.current = false; })")
     && dmc.includes("if(fsAsked.current && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});"));
  ok("⭐ FULL SCREEN: Esc is never this page's way out (Q2): no Escape handler in DataManagement; Chrome's own exit leaves the layout over the window",
     !/Escape/.test(dmc) && dmc.includes('const onFs = () => { if(!document.fullscreenElement) fsAsked.current = false; };')
     && ed.includes('keyEvents: { deselect: "Escape", delete: "Delete", rotate: ["r"], scale: ["s"] }'));
  ok("⭐ FULL SCREEN: ⤢ is a map control of its own added BEFORE + / − (so above them, Q3): a named button, ⤡ 'Leave full screen' when in",
     dmc.indexOf('g.setAttribute("data-full-ctl", "1")') > 0 && dmc.indexOf('g.setAttribute("data-full-ctl", "1")') < dmc.indexOf("m.addControl(new window.mapboxgl.NavigationControl(), \"top-right\");")
     && dmc.includes('c.btn.setAttribute("aria-label", full ? "Leave full screen" : "Full screen");') && /\.mapboxgl-ctrl-group button\.sl-full-btn\{/.test(html)
     // the UI audit (label-content-name-mismatch): the glyph is drawn by CSS, the button holds no text
     && html.includes('.sl-full-btn::before{content:"⤢";} .sl-full-btn[aria-pressed="true"]::before{content:"⤡";}') && !/btn\.textContent/.test(dmc));
  ok("⭐ FULL SCREEN: only at a desk (>= 1,024 px), on Locations, with a site's layout open or drawing (Q4); otherwise it leaves",
     // NARROWED 8 Nov 2026 (v2.1 task 2.1-8): the Routes page too, whenever it is not drawing
     dmc.includes('const fullOk = isWide && ((subTab === "locations" && !!(drawing || (!form && readLoc) || (form && form.id))) || (subTab === "routes" && !drawing));')
     && dmc.includes("useEffect(() => { if(full && !fullOk) leaveFull(); }, [full, fullOk]);") && dmc.includes('c.box.style.display = fullOk ? "" : "none";'));
  ok("FULL SCREEN: before Draw, the map | a 380 px column for the site's panel; while drawing, the Drawing bar across, then palette | map | settings filling the height",
     // NARROWED 26 Nov 2026 (own look B1 after): the full screen is on the page white with hairlines between its columns, so each open column is 25 px wider (12 + 12 padding and the hairline) and what is inside keeps its width (380 to 405, 232 to 257, 300 to 325)
     dm.includes('{ gridTemplateColumns: "minmax(0, 1fr) 405px", gridTemplateRows: "minmax(0, 1fr)" }')
     && dm.includes('gridTemplateColumns: `${fold.l ? 44 : 257}px minmax(0, 1fr) ${fold.r ? 44 : 325}px`, gridTemplateRows: "auto minmax(0, 1fr)"')
     && ed.includes('const colH = full ? { height: "100%", minHeight: 0 } : { maxHeight: wide ? SL_DRAW_H : undefined };')
     && (ed.match(/\.\.\.colH/g) || []).length === 2 && !/maxHeight: wide \? SL_DRAW_H/.test(ed.replace("{ maxHeight: wide ? SL_DRAW_H : undefined }", "")));
  ok("⭐ FULL SCREEN: « / » fold either side column to a 44 px strip (Q5), named buttons that say what they show, opening unfolded each time",
     ed.includes('aria-label={fold.l ? "Show what to draw" : "Hide what to draw"}') && ed.includes('aria-label={fold.r ? "Show the settings" : "Hide the settings"}')
     && ed.includes("aria-expanded={!fold.l}") && ed.includes("aria-expanded={!fold.r}") && ed.includes("{!(full && fold.l) && <>") && ed.includes("{!(full && fold.r) && <>")
     && dmc.includes("setFold({ l: false, r: false }); setFull(true);") && /\.sl-fold\{width:28px;height:28px;/.test(html));
  ok("⭐ FULL SCREEN: the site's name and, on a demo only, the DEMO pill in the Drawing bar (Q6); the pill on the map before Draw — the header's notice is covered",
     ed.includes('{full && site && <span className="text-[13px] text-slate-700" data-full-site="1">{site}</span>}')
     && ed.includes('{full && TENANT.demo_notice && <span className="sl-demo-pill" role="note"><b>DEMO</b>{TENANT.demo_notice}</span>}')
     && dm.includes('{full && !drawing && TENANT.demo_notice && <span className="sl-demo-pill sl-demo-on-map" role="note"><b>DEMO</b>{TENANT.demo_notice}</span>}')
     && src.includes('site={(locs.find(l => l.id === drawing.locId) || {}).name || ""}') && /\.sl-demo-pill\{[^}]*background:var\(--demo-bg\);color:var\(--demo-fg\);/.test(html));
  ok("⭐ FULL SCREEN: Done leaves both (after its own Save / Discard question, unchanged); ⤡ leaves full screen only — unsaved work is never touched",
     src.includes("onDone={() => { setDrawing(null); leaveFull(); }}") && ed.includes("if(e.dirty || e.pdirty){ setAsk(true); say(\"Save or discard your changes first.\", true); return; } onDone(phase && phase.id);")
     && !/setDrawing|e\.dirty|discard/i.test(dmc.slice(dmc.indexOf("const leaveFull = () => {"), dmc.indexOf("const leaveFull = () => {") + 300)));
  ok("FULL SCREEN: the page around the grid is inert while covered, put back on leaving (Tab stays in the full screen)",
     dmc.includes('x.setAttribute("inert", ""); off.push(x);') && dmc.includes('return () => off.forEach(x => x.removeAttribute("inert"));')
     && dm.includes("<div ref={fullGrid} className="));
  ok("FULL SCREEN: no new shortcut key (Q7) — the drawing's keys are unchanged and nothing listens for F",
     !/k === "f"|key === "f"|key === "F"/.test(edc + dmc) && !/keydown[^\n]*full/i.test(dmc));
  ok("FULL SCREEN: the words are few and name no back end; the map control's look is the map's own group",
     !/fullscreen|requestFullscreen|API|server/i.test((edc.match(/>[^<>{}\n]{3,}</g) || []).join(" ")) && dmc.includes('g.className = "mapboxgl-ctrl mapboxgl-ctrl-group";'));
}

// ---- 8 Nov 2026 (task 2.1-12): Make a works area from a site layout (mockup works-from-layout-mockup-1108, Q1–Q8) ----
{
  const cut = (t, name) => { const a = t.indexOf("function " + name + "("); return a < 0 ? "" : t.slice(a, t.indexOf("\nfunction ", a + 10)); };
  const card = cut(src, "SiteLayoutCard"), cardc = cut(code, "SiteLayoutCard"), dm = cut(src, "DataManagement");
  ok("⭐ WORKS AREA: the phase's ⋯ menu has 'Make a works area…', after Print… and only for an admin LOGIN (Q7, as Zones)",
     card.includes('{canWorks && <button type="button" onClick={() => openWorks(p)}>Make a works area…</button>}')
     && card.indexOf("Make a works area…</button>") > card.indexOf(">Print…</button>")
     && card.includes("const canWorks = isAdminLogin(ACCESS.info);"));
  ok("⭐ WORKS AREA: the panel reads the plan and writes through the admin works-area address (never the Zones form)",
     cardc.includes("`${API}/admin/site-layouts/phases/${encodeURIComponent(p.id)}/works-area`")
     && cardc.includes("`${API}/admin/site-layouts/phases/${encodeURIComponent(wa.plan.phase_id)}/works-area`")
     && cardc.includes('method: "POST"') && cardc.includes("version: wa.plan.version"));
  ok("WORKS AREA: the outline choice (around everything drawn / the Site boundary area, off when the phase has none, said in words)",
     card.includes("Around everything drawn") && card.includes("The Site boundary area") && card.includes("disabled={!P.outlines.boundary}")
     && card.includes("No Site boundary area on this phase."));
  ok("⭐ WORKS AREA: a works area already over the site is offered first (Q6) and keeping it keeps its name, dates and routing",
     card.includes("const first = (j.works_areas || [])[0];") && card.includes('target: first ? first.id : "new"')
     && card.includes("Give {z.name} this outline") && card.includes("Make a new one") && card.includes("Keeps its name, dates and routing.")
     && card.includes('...(wa.target !== "new" ? { zone_id: wa.target }'));
  ok("⭐ WORKS AREA: a new one has the plan's name and dates (Q2, Q3) and Affects routing OFF (Q4), with the re-routing warning when ticked",
     card.includes('name: j.name, starts_on: j.starts_on || "", ends_on: j.ends_on || "", routing: false')
     && card.includes("affects_routing: !!wa.routing") && card.includes(" Routes that cross it will need routing again."));
  ok("WORKS AREA: the outline previewed on the map while the panel is open (amber dashed), dropped on close and put back after a basemap change",
     cardc.includes('const SRC = "dm-works-preview";') && cardc.includes('"line-dasharray": [3, 2]') && cardc.includes('m.on("style.load", add);')
     && cardc.includes('return () => { try { m.off("style.load", add); } catch(e){} drop(); };'));
  ok("⭐ WORKS AREA: the phase row says which works area it made; 'layout changed since' / 'changed on Zones' + Update (Q5: nothing moves by itself)",
     card.includes("Works area: <a href=\"#zones\"") && card.includes('p.works_area.state === "layout_changed"') && card.includes('<RowStatus tone="warn" word="Layout changed since the works area was made" />') && !card.includes(">layout changed since<")
     && card.includes('p.works_area.state === "zone_changed"') && card.includes("changed on Zones")
     && card.includes('{p.works_area.state !== "same" && canWorks && !edit && !imp && <> · <button type="button" onClick={() => openWorks(p)}'));
  ok("WORKS AREA: the Zones table says 'From the <site> site layout' under the name; the card reloads Zones after a save",
     dm.includes("setZoneFrom(j.from_layout || {});") && dm.includes("From the {zoneFrom[z.id].site} site layout")
     && (dm.match(/onZones=\{\(\) => reloadZones\(\)/g) || []).length === 2 && card.includes("if(onZones) onZones();"));
  ok("WORKS AREA: failures go through errSay; Print, Name and months and a new site close the panel",
     card.includes('errSay("The works area could not be worked out.", e)') && card.includes('errSay("The works area was not saved.", e)')
     && card.includes("setMsg(\"\"); setEdit(null); setWa(null);") && card.includes("setPrt(null); setWa(null); setEdit(")
     && card.includes('setShown(""); setWa(null);'));
  ok("WORKS AREA: few words, no back end (no zone id, no 'API' / 'server' / 'geometry' / 'polygon' on screen)",
     !/\b(API|server|geometry|polygon|hull|endpoint|Z0\d\d)\b/i.test((cardc.slice(cardc.indexOf("const openWorks"), cardc.indexOf("const openPrint")).match(/>[^<>{}\n]{3,}</g) || []).join(" ")
       + (card.slice(card.indexOf("data-site-layout-works-panel"), card.indexOf("data-site-layout-print")).match(/>[^<>{}\n]{3,}</g) || []).join(" ")));
}

// ---- 8 Nov 2026 (v2.1 task 2.1-13): the week maps' key, names and loads (mockup notes/dashboard-today-map-mockup-1108) ----
{
  // from src (the end marker is a comment), then its comments stripped like `code`
  const cm = src.slice(src.indexOf("function CommitMap({"), src.indexOf("// ---- Look-ahead v2 slices 3-5")).split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
  const td = code.slice(code.indexOf("function DashboardToday("), code.indexOf("function CommitMap({"));
  ok("⭐ 2.1-13: the Dashboard passes today's date, the title 'Today on the map' and the faded-week words; the Look-ahead passes no today",
     td.includes('lines={lines} today={today} title="Today on the map" sub="the rest of this week faded"')
     && code.includes("<CommitMap meta={meta} bucket={bucket} tick={tick} lines={lines} />"));
  ok("⭐ 2.1-13 (Q1): a line not on today's plan is drawn faded grey under today's; the Look-ahead (no today) draws every line out",
     cm.includes('kind: fg.today ? "out" : "faded"') && cm.includes('filter: ["==", ["get", "kind"], "faded"]')
     && cm.includes("today: today ? r.today : true"));
  // REVERSED 26 Nov 2026 (lines-prints Q1, Q2; John: "Yes, as recommended"): out ink, back grey (was green and amber)
  // REVERSED 28 Nov 2026 (S3, claude/lines-language-small): out a full line and back a hollow one, both the route blue
  ok("⭐ 2.1-13 (Q2, Q3; REVERSED 26 Nov, again 28 Nov): out full and back hollow in the route blue, each left of its own travel; the way back only for today's lines on the Dashboard",
     // NARROWED 27 Nov 2026 (claude/route-line-spec): the pair is the route-line table's (RLS_C), today's values pinned
     cm.includes('const CM_OUT = RLS_C.loaded_leg.color, CM_BACK = RLS_C.empty_leg.color')
     && (() => { const C = require("./lib/route_line_styles").load("frontend").commit_map; return C.loaded_leg.color === "#0051C4" && C.empty_leg.color === "#0051C4" && C.empty_leg.hollow === "#ffffff"; })()
     && !cm.includes('"#059669"') && !cm.includes('"#f59e0b"') && cm.includes('"line-offset": OFF')
     && cm.includes("if(today && fg.today && r.return_geometry && r.return_geometry.length > 1){"));
  ok("⭐ 2.1-13 (card 3): one dot a place, keyed by the location (no dark + red dot pair), with its name on top; gates only from town-level zoom (Q4)",
     cm.includes("ends[e.id || e.name] =") && !cm.includes('["dest", "#DC2626"]') && cm.includes('id: "la-names", type: "symbol", source: "la-ends"')
     && cm.includes("const CM_GATE_ZOOM = 11.5;") && cm.includes('source: "la-gates", minzoom: CM_GATE_ZOOM'));
  ok("⭐ 2.1-13 (Q5): a tag of t (or m³) and trips on each drawn line, busiest first; the lines under the basemap's names, ours above",
     cm.includes('"symbol-sort-key": ["get", "sort"]') && cm.includes("sort: -(today ? r.tT : r.wT)")
     && cm.includes('const under = ((st && st.layers) || []).find(l => l.type === "symbol");'));
  ok("🔴 2.1-13 (card 5): the grey sentence is gone; a key row names out, back, later this week, site, gate and the load; the hover hint is in the i box",
     !code.includes("dark dot = origin · red dot = destination") && cm.includes('data-commit-key={today ? "today" : "week"}')
     && ["Today, out (loaded)", "Today, back (empty)", "Later this week", "Gate (zoom in)", "Today's load", "This week's load"].every(w => cm.includes(w))
     && code.includes('"map.commit.today": {') && code.includes('"map.commit.week": {'));
  // 2 Dec 2026 (L4 G3 task T20, card #g3-la-1): the small maps' route lines are drawn by ONE table (route_line_styles) and
  // changed colour twice (green and amber, ink and grey, now blue): the week map's two "i" boxes say what a line IS, never its
  // colour. The Today box read "ink out and grey back" after PR #367 made those lines blue, full out and hollow back.
  {
    const cmI = ["map.commit.today", "map.commit.week"].map(k => { const m = code.match(new RegExp('"' + k.replace(/\./g, "\.") + '": \{ title: "[^"]*", text: "([^"]*)"')); return m ? m[1] : null; });
    ok("⭐ L4 T20: no commit-map 'i' names a colour (green, amber, ink, blue, grey as a line's colour); Today's says full out, hollow back",
       cmI.every(t => t != null) && cmI.every(t => !/(green|amber|ink|blue|red|orange|purple|black)/i.test(t) && !/grey (out|back)/i.test(t))
       && cmI[0].startsWith("Bold: today's lines, full out, hollow back. Faded grey: later this week."), JSON.stringify(cmI));
  }
  ok("🔴 2.1-13: the map still prints no cost, no team id (the team through teamText) and no word-rule word",
     !/€|\beur\b|_eur|fair|rate_|\brates?\b/i.test(cm) && !/IPT[1-6]/.test(cm) && !/\b(geometry|server|endpoint|token)\b/.test(cm.slice(cm.indexOf("return (\n"))));
  // REVERSED 26 Nov 2026 (lines-prints Q1, Q2): the swatches in ink, grey and the line grey (was green, amber and #9CA3AF)
  // REVERSED 28 Nov 2026 (S3): the swatches in the route blue, full and hollow, and the one grey for later this week
  ok("2.1-13 (REVERSED 26 Nov, again 28 Nov): the key's swatches are CSS (no images), the route blue full out and hollow back, the one grey for later this week",
     // NARROWED 27 Nov 2026 (claude/route-line-spec): the swatches read the table's custom properties, today's values pinned
     // NARROWED 30 Nov 2026 (S3 review): the samples' sizes are the table's too (4, 5 with a 1.4 edge, 2 px), read as custom properties
     html.includes(".cm-k-out{height:var(--rl-commit-map-loaded-leg-key-height);background:var(--rl-commit-map-loaded-leg-color);}")
     && html.includes(".cm-k-back{height:var(--rl-commit-map-empty-leg-key-height);box-sizing:border-box;background:var(--rl-commit-map-empty-leg-hollow);border:var(--rl-commit-map-empty-leg-key-edge) solid var(--rl-commit-map-empty-leg-color);}")
     && html.includes(".cm-k-faded{height:var(--rl-commit-map-later-this-week-key-height);background:var(--rl-commit-map-later-this-week-color);}")
     && ["--rl-commit-map-loaded-leg-key-height:4px;", "--rl-commit-map-empty-leg-key-height:5px;", "--rl-commit-map-empty-leg-key-edge:1.4px;", "--rl-commit-map-later-this-week-key-height:2px;"].every(w => html.includes(w))
     && ["--rl-commit-map-loaded-leg-color:#0051C4;", "--rl-commit-map-empty-leg-color:#0051C4;", "--rl-commit-map-later-this-week-color:#7B7E85;"].every(w => html.includes(w))
     && !html.includes(".cm-k-out{height:4px;background:#059669;}"));
}

// ---- 8 Nov 2026 (v2.1 task 2.1-9): the Lorry plan — each lorry's day used to the full (mockup notes/drivers-day-fill-mockup-1108 v2 + addendum) ----
{
  const lpc = code.slice(code.indexOf("function LorryPlanRow({"), code.indexOf("function GatesWeek({"));
  // REVERSED 25 Nov 2026 (the Look-ahead rethink, C1, Q10): no fold of its own; read in both views, drawn only in "By lorry"
  ok("⭐ 2.1-9: the panel reads one GET of the Lorry plan per bucket and tick, has NO fold of its own (drawn only in the week's By lorry view), and hands its figures up for the KPI caption",
     lpc.includes("fetch(`${API}/forecast-weeks/lorry-plan?bucket=${bucket}`)") && !lpc.includes("const [open, setOpen] = useState(false);")
     && lpc.includes("if((!data && !err) || show === false) return null;") && !lpc.includes("data-lp-toggle")
     && lpc.includes("if(onData) onData(j);") && code.includes("onData={setLorryPlan} weekConfirmed={allConfirmed}"));
  ok("⭐ 2.1-9 (Q1, Q11): three views, Chained by yard the default; the weekday chips are the week's own days from the server",
     lpc.includes('const [view, setView] = useState("chained");') && lpc.includes('["booked", "chained", "compressed"].map(k =>')
     // NARROWED 11 Nov 2026 (CLOCS card C-F7): today is the Look-ahead's own (the read carries none), then the read's, then Monday
     && lpc.includes("const todayIso = today || (data && data.today) || null;")
     && lpc.includes("const shown = (day && days.includes(day)) ? day : (days.includes(todayIso) ? todayIso : days[0]);"));
  // NARROWED 9 Nov 2026 (2.1-9b): the track is role=img with the words for a reader of the plan; for a planner, whose trips are
  // controls (card 9), it is a named group — the same words either way
  ok("⭐ 2.1-9 (card 1): one row a lorry, trips as blocks across 06:00–19:00 by their start and minutes, the break hatched, a role=img (a group for a planner) with the words",
     code.includes("const LP_DAY_FROM = 6 * 60, LP_DAY_TO = 19 * 60;") && lpc.includes('role={can ? "group" : "img"} aria-label={`Lorry ${r.n}: ${title}; ${r.free_words}`}')
     && lpc.includes("const left = Math.max(0, (st - LP_DAY_FROM) / span * 100), width = Math.max(0.6, b.minutes / span * 100);")
     // NARROWED 30 Nov 2026 (G1 card A12): the hatch from the look's grey tokens, shared with the key's swatch (Dark follows)
     && html.includes(".lp-blk.is-break,.lp-key i.lp-key-brk{background:repeating-linear-gradient(135deg,var(--grey) 0 4px,var(--line) 4px 8px);color:var(--ink)}"));   // NARROWED 23 Nov 2026 (own look): the neutral hatch
  // REVERSED 25 Nov 2026 (the Look-ahead rethink, C1, card 3): colours by site from their own list, no chart token (the chart
  // orange went with them); ui_fix_lorry_plan_view.js checks every hue
  ok("⭐ 2.1-9 (Q8): the free time in the server's words at the row's end; site colours from their own list --lp-s1..8 (no chart token, no hard-coded control blue)",
     lpc.includes('<div className="lp-free" data-lp-free={r.free_minutes}>{r.free_words}</div>') && code.includes("const lpPalette = () => LP_SITE_HEX.map((h, i) => tok(`--lp-s${i + 1}`, h)).map(lpDeep);")
     && !code.includes("const lpPalette = () => [1, 2, 3, 4, 5].map(i => tok(`--chart-${i}`"));
  ok("⭐ 2.1-9 (Q12): Apply only in the compressed view, planners / admins, never on a confirmed week or with nothing to move, and asks first; the grid re-reads after",
     lpc.includes('{view === "compressed" && canApply && <button type="button" className="btn-pri" onClick={apply} data-lp-apply="1"')
     && lpc.includes("disabled={!!busy || weekConfirmed || !mv.length}") && lpc.includes('if(!window.confirm("Move this week\'s loads between its days as the compressed view shows?')
     && lpc.includes('window.dispatchEvent(new CustomEvent("wayscope:lookahead-refresh"));') && code.includes('window.addEventListener("wayscope:lookahead-refresh", f)'));
  ok("⭐ 2.1-9 (Q5): Driver sheets (PDF) and XLSX for the day shown, not in the booked view; the moves list with its flags, folded",
     // NARROWED 25 Nov 2026 (the Look-ahead rethink, C1): the day's sheets or one load point's (yard + vehicle), from "Driver sheets ▾"
     lpc.includes("`${API}/forecast-weeks/lorry-plan/download?bucket=${bucket}&view=${view}&day=${shown}&format=${fmt}${only}`")
     && lpc.includes('{view !== "booked" && <span className="lp-acts">') && lpc.includes('data-lp-moves={mv.length}')
     && lpc.includes('{(m.flags || []).map((f, j) => <div key={j} className="lp-flag">{f}</div>)}'));
  ok("⭐ 2.1-9 (Q4): the money card reads the typed day-hire rate, names the types with no rate, else says where to type one",
     // NARROWED 25 Nov 2026 (the Look-ahead rethink, C1, card 3): the cell's label says "Saved this week"; no rate typed is the
     // link "Set a day rate" (Config, Costing · fuel) for a planner or an admin, plain words for a team
     lpc.includes("an estimate${money && money.missing") && lpc.includes("no rate for ${money.missing.map(x => vehLabel(x))") && lpc.includes('lpKpi("Saved this week"')
     && lpc.includes('data-lp-rate="1">Set a day rate</button> : "no day rate typed"') && !lpc.includes("at a day-hire rate on Config → Costing · fuel (none typed)"));
  // NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, card 2): the second line "19 if chained", only when chaining saves one
  ok("⭐ 2.1-9 (card 3): the Lorries figure gains the chained peak only when the chaining saves something",
     code.includes("const chainN = lorryPlan && lorryPlan.chained && lorryPlan.chained.saved_week > 0 ? Math.max(...Object.values(lorryPlan.chained.by_day)) : null;")
     && code.includes("chainN != null ? `${grp(chainN)} if chained` : null") && !_laBody.includes("with each yard's lorries chained"));   // the Lorry plan's own line is C1's
  ok("⭐ 2.1-9 (Q9): the phone reads the plan once and lists the day's lorries read-only; the sheets stay a desktop download",
     // REVERSED 26 Nov 2026 (John, "As recommended" to the Look-ahead batch page, Q3): the chained-lorries line leaves the phone (the desk's Lorry plan carries it)
     // NARROWED 30 Nov 2026 (G1 cards A7, A19): the sheets' line is the page's one desk-only line, no "desktop"
     !code.includes("data-ph-lorry-plan={shown}") && code.includes('data-ph-lorry-list="1"') && !code.includes("The driver sheets are printed from a desktop.")
     // NARROWED 30 Nov 2026 (L4 T35, T27 card 2, Q2): the lorries are no longer read-only words: each opens its driver sheet in place
     && code.includes("To type figures or confirm the week, open it on a computer or a tablet.") && code.includes('{isOpen && <LpSheet phone id={sid} bucket={bucket} view="chained" day={shown} yard={y} n={L.n} rev={0} onClose={() => setSheetOf(null)} />}'));
  ok("⭐ 2.1-9 (card 4): Config → Costing · fuel has a Day hire row per vehicle, blank by default, under the fair-price model",
     code.includes("function DayHireSection({ doc, upd })") && code.includes("<DayHireSection doc={doc} upd={upd} />")
     && code.includes('d.day_hire = d.day_hire || {}; if(v === "" || v == null) delete d.day_hire[k];') && code.includes("Not used in the cost lines or the fair price."));
  const words = lpc + code.slice(code.indexOf('"la.lorryplan": {'), code.indexOf('"la.gates": {'));
  ok("🔴 2.1-9: the panel's words — never compliant, utilisation, fill rate or movements; no back-end words; no team id",
     // NARROWED 25 Nov 2026 (the Look-ahead rethink, C1): "ResizeObserver" is the browser's name, not a word on the screen
     !/compliant|utilisation|fill rate|movement|endpoint|server|cache|token/i.test(words.replace(/ResizeObserver/g, "")) && !/IPT[1-6]/.test(words));
  ok("2.1-9: the panel's type is 12 px or more (the 13 px floor's glyph rule keeps to the three glyphs)",
     !/\.lp-[a-z-]*\{[^}]*font-size:(9|10|11)px/.test(html));

  // ---- 9 Nov 2026 (v2.1 task 2.1-9b, mockup card 9 + Q14; John: "Yes, build it"): drag and drop between lorries ----
  const trip = code.slice(code.indexOf("function LpTrip({"), code.indexOf("function LorryPlanRow({"));
  ok("⭐ 2.1-9b (card 9): for a planner a trip is a draggable details whose summary is the block, named for a screen reader, with a menu of the other lorries (and, compressed, the days)",
     // NARROWED 11 Nov 2026 (CLOCS card C-F6): draggable only after "Move trips" (dnd.dragOn); the menu is there either way
     trip.includes('draggable={dnd.dragOn ? "true" : "false"} onDragStart={e => { if(!dnd.dragOn){ e.preventDefault(); return; } dnd.start(e, trip); }} onDragEnd={dnd.end} data-lp-trip={b.line_key}')
     && trip.includes('<summary className="lp-blk" aria-label={`${label}: move…`}') && trip.includes("const items = dnd.targets(trip);")
     && lpc.includes("out.push({ label: `Move to lorry ${row.n}`, to: { day: trip.day, lorry: row.n }, ok: f.ok, hard: true, words: f.words });")
     && lpc.includes('if(view === "compressed") days.filter(d => d !== trip.day).forEach(d => out.push({ label: `Move to ${lpDayWords(d)}`, to: { day: d, lorry: 0 }, ok: true, words: "" }));'));
  ok("⭐ 2.1-9b (card 9): the page looks at a drop with the drivers' hours rule first (the same six figures as backend/drivers_hours.py) and a row that cannot take it reads red; the server's answer is the one that counts",
     code.includes("const LP_RULE = { driveMax: 540, driveBreak: 270, breakLong: 45, workShort: 360, workLong: 540, breakShort: 30 };")
     && code.includes("function lpBreak(dr, wk){ return dr > LP_RULE.driveBreak || wk > LP_RULE.workLong ? LP_RULE.breakLong : (wk > LP_RULE.workShort ? LP_RULE.breakShort : 0); }")
     && lpc.includes("const f = lpFits(row, drag, shiftMin);") && lpc.includes('if(!f.ok){ setRefused({ ...target, words: `Not moved: ${f.words}.` }); setDrag(null); return; }')
     && html.includes(".lp-track.is-over.is-no{box-shadow:inset 0 0 0 2px var(--bad-text)}") && html.includes(".lp-track.is-over{box-shadow:inset 0 0 0 2px var(--ok-text)}"));
  ok("⭐ 2.1-9b (card 9): a drop POSTs one move (view, yard, lorry type, the trip's line and day, from and to) and re-reads the plan; a 409 shows the server's reason on that lorry for five seconds",
     lpc.includes("const body = { view, yard_id: trip.yard, vehicle: trip.vehicle, line_key: trip.lk, from_day: trip.day, from_lorry: trip.lorry, to_day: to.day, to_lorry: to.lorry || 0 };")
     && lpc.includes("fetch(`${API}/forecast-weeks/lorry-plan/move?bucket=${bucket}`, { method: \"POST\"") && lpc.includes("setRev(x => x + 1);")
     && lpc.includes('if(e && e.status === 409 && to.lorry) setRefused({ ...to, yard: trip.yard, words: e.message || "Not moved." });')
     && trip.includes("const trip = { lk: b.line_key, day: yard.day, lorry: r.n, yard: yard.yard_id, vehicle: yard.vehicle,")
     && lpc.includes("const t = setTimeout(() => setRefused(null), 5000);") && lpc.includes("}, [bucket, tick, rev]);"));
  ok("⭐ 2.1-9b (card 9): a drop only lands on a lorry of the same yard and lorry type — on its own day in Chained, on any day in Compressed (the day chips take a drop too)",
     lpc.includes('if(!drag || drag.yard !== target.yard || drag.vehicle !== target.vehicle || (view === "chained" && drag.day !== target.day)) return;')
     && lpc.includes('hoverDay: (e, dayIso) => { if(!drag || view !== "compressed" || dayIso === drag.day) return;')
     && lpc.includes("onDragOver={canMove ? (e => dnd.hoverDay(e, d)) : undefined} onDragLeave={canMove ? dnd.leave : undefined} onDrop={canMove ? (e => dnd.dropDay(e, d)) : undefined}"));
  ok("⭐ 2.1-9b (card 9): an arranged yard carries a badge and the panel's words; Reset to Wayscope's plan (planners / admins, asks first) only while something is arranged in the view",
     lpc.includes('{canMove && arrangedHere && <button type="button" className="btn-sec" onClick={resetPlan} disabled={!!busy} data-lp-reset="1"')
     && lpc.includes('if(!window.confirm("Put Wayscope\'s plan back for this week? Your moves in this view are forgotten.")) return;')
     && lpc.includes("fetch(`${API}/forecast-weeks/lorry-plan/reset?bucket=${bucket}&view=${view}`") && lpc.includes('<span className="lp-badge" title={y.moved_by ? `Arranged by ${y.moved_by}` : "Arranged by a planner"}>your arrangement</span>')
     // NARROWED 30 Nov 2026 (G1 card A17): the panel's arranged words are in the note's "i", only while something is arranged
     && lpc.includes("arrangedHere ? data.words.arranged : null]} />"));
  ok("⭐ 2.1-9b (Q10): a team's panel is the plain picture — moves are planners' and admins' (the same test as Apply)",
     lpc.includes("const canMove = canApply;") && lpc.includes('role={can ? "group" : "img"}') && lpc.includes('if(can && b.kind === "trip") return <LpTrip'));
  ok("2.1-9b: the trip menus pin themselves like every row menu (one shared hook), and a trip block is at least 24 px tall and wide for the pointer",
     code.includes("function useRowMenuPlace(ref, alignLeft) {") && code.includes("function RowMenu({ name, note, children }) {\n  const ref = useRef(null);\n  useRowMenuPlace(ref);")
     && trip.includes("useRowMenuPlace(ref, true);") && code.includes('if (alignLeft) { l.style.right = "auto"; l.style.left = Math.max(8, Math.min(r.left, vw - 8 - w)) + "px"; }')
     && html.includes(".lp-trip{position:absolute;top:2px;bottom:2px;min-width:24px;overflow:visible}")
     && html.includes(".lp-trip summary.lp-blk{position:static;height:24px;"));
}

// ---- 8 Nov 2026 (v2.1 tasks 2.1-5 + 2.1-7 + 2.1-8, the mockup John approved: notes routes-page-layout-mockup-1108, Q1-Q7) ----
// ROUTES PAGE: the Routes map's five layers, out and back side by side, each leg's distance and time, full screen
{
  const fnOf = (name) => { const a = code.indexOf("function " + name + "("); return a < 0 ? "" : code.slice(a, code.indexOf("\nfunction ", a + 10)); };
  const ens = fnOf("rlEnsure"), pop = fnOf("rlPopup"), box = fnOf("RouteMapBox"), lst = fnOf("RouteFullList"), det = fnOf("RouteFullDetails");
  const dmr = fnOf("DataManagement");
  ok("⭐ ROUTES PAGE (2.1-5): the five layers are read from what the staff Route map reads — no new address, nothing fetched before a tick",
     dmr.includes("D.closures = await get(`${API}/restrictions${q}`);") && dmr.includes("D.limits = await get(`${API}/public/limits`);")
     && dmr.includes("D.community = await get(`${API}/community`);") && dmr.includes("D.collisions = await get(`${API}/collisions`);")
     && dmr.includes('if(k === "closures" && !D.closures)') && dmr.includes("if(!on) return;"));
  ok("⭐ ROUTES PAGE (2.1-5, Q4): all five start off, on every visit (in the page's state, never in browser storage)",
     dmr.includes("useState({ closures: false, limits: false, places: false, collisions: false, cycle: false })")
     && !/localStorage[^\n]*rLayers|rLayers[^\n]*localStorage/.test(dmr));
  ok("⭐ ROUTES PAGE (2.1-5): drawn only on the Routes page, under the routes (lines) and over them (symbols), put back after a basemap switch",
     dmr.includes('rlEnsure(mapObj.current, rLayerData.current, rLayersRef.current, subTabRef.current === "routes", rlAltRef.current)')
     && ens.includes('const vis = (k) => (on[k] && onRoutes) ? "visible" : "none";') && ens.includes('const under = "route-casing"')
     && dmr.includes("if(cbRef.current.rlReinstall) cbRef.current.rlReinstall();"));
  ok("ROUTES PAGE (2.1-5, Q5): collisions near an alternative only while an alternative is drawn; slight ones a hollow ring",
     ens.includes('m.setFilter("rl-coll", altShown ? null : ["==", ["get", "along"], "route"]);')
     && ens.includes('"circle-color": ["case", ["==", ["get", "severity"], 3], "#FFFFFF", RL_COLL_INK]'));
  ok("ROUTES PAGE (2.1-5, Q6): one tick for every community kind, cycle routes their own (the kind 'cycle')",
     ens.includes('filter: ["all", isLine, ["==", ["get", "kind"], "cycle"]]') && code.includes('places: ["rl-res-fill", "rl-places"], collisions: ["rl-coll"], cycle: ["rl-cycle"]'));
  ok("ROUTES PAGE (2.1-5): a ticked layer's thing opens its own popup before the route under it is picked",
     dmr.indexOf("if(cbRef.current.layerPopup && cbRef.current.layerPopup(e)) return;") > 0
     && dmr.indexOf("if(cbRef.current.layerPopup && cbRef.current.layerPopup(e)) return;") < dmr.indexOf('const hitRoute = m.queryRenderedFeatures(e.point, { layers });'));
  ok("🔴 ROUTES PAGE: the box, the popups and the full screen columns print no back-end word and no status number",
     ![box, pop, lst, det].some(s => /\b(api|endpoint|server|token|cached|geometry|bake[ds]?|HERE)\b/.test(s.replace(/data-[a-z-]+=|\/\/[^\n]*/g, "")))
     && !/r\.status/.test(dmr.slice(dmr.indexOf("const rlRead"), dmr.indexOf("const toggleRLayer"))));
  // REVERSED 24 Nov 2026 (Routes rethink, Q3 and Q4; John: "Yes, as recommended"): out ink, back grey (the public map's pair), the
  // sign blue for a pick (was out green #059669, back amber #F59E0B, the halo #1D4ED8)
  ok("⭐ ROUTES PAGE (2.1-7, REVERSED 24 Nov): out ink, back grey, solid, each left of its travel, white arrows on the leg's colour; the sign blue for a pick",
     // NARROWED 27 Nov 2026 (claude/route-line-spec): the values are the route-line table's (RLS_R), today's pinned here
     code.includes('const LEG_OUT = RLS_R.loaded_leg.color, LEG_BACK = RLS_R.empty_leg.color, SEL_HALO = RLS_R.pick.color;') && !code.includes('const LEG_OUT = "#059669"')
     && (() => { const R = require("./lib/route_line_styles").load("frontend").routes_map;
                 return R.loaded_leg.color === "#3A3C41" && R.empty_leg.color === "#8E9197" && R.pick.color === "#0B4EA2"
                   && JSON.stringify(R.loaded_leg.offset) === JSON.stringify(["interpolate", ["linear"], ["zoom"], 9, -2.2, 14, -4.5])
                   && R.leg_arrow.fill === "#ffffff" && R.leg_arrow.halo_width === 2; })()
     && code.includes('const LEG_COLOR_EXPR = ["match", ["get", "leg"], "return", LEG_BACK, LEG_OUT];')
     && code.includes('const LEG_OFFSET = RLS_R.loaded_leg.offset;')
     && dmr.includes('id: "route-arrows", type: "symbol"') && dmr.includes('"icon-halo-color": LEG_COLOR_EXPR'));
  ok("🔴 ROUTES PAGE (2.1-7, Q3): the picked route and the analysis row's mark are no longer red",
     !/sel-line[^\n]*FAILED_COLOR|"line-color": "#DC2626"[^\n]*sel/.test(dmr) && !code.includes('ring-[color:var(--red)]/40') && !code.includes('<span style={{ color: "var(--red)" }} title="Shown on the map">'));
  ok("⭐ ROUTES PAGE (2.1-7, Q2): Out · Back · Both on the map, Both first (the default); Both reads each leg once",
     box.includes('const LEGS = [["both", "Both"], ["loaded", "Out"], ["return", "Back"]];') && dmr.includes('const [showLeg, setShowLeg] = useState("both");')
     && dmr.includes('const legs = showLeg === "both" ? ["loaded", "return"] : [oneLeg(showLeg)];'));
  ok("⭐ ROUTES PAGE (2.1-7, Q7): each leg's distance and minutes from the routes' own figures (no new read), the shown vehicle and option",
     code.includes("const l = ((pinfo && pinfo.legs && pinfo.legs[leg]) || []).find(x => x.alt_index === (alt || 0));")
     && dmr.includes('const o = legFig(pinfo, "loaded", showAlt), b = legFig(pinfo, "return", showAlt);')
     && code.includes("{r.loaded_hr != null ? Math.round(r.loaded_hr * 60) : \"—\"}") && code.includes("{r.return_hr != null ? Math.round(r.return_hr * 60) : \"—\"}"));
  ok("⭐ ROUTES PAGE (2.1-8, Q1): full screen only on ⤢, the route list | the map | the chosen route, each side folding",
     // NARROWED 26 Nov 2026 (own look B1 after): the full screen is on the page white with hairlines between its columns, so each open column is 25 px wider (12 + 12 padding and the hairline) and what is inside keeps its width
     dmr.includes('onRoutes ? { gridTemplateColumns: `${fold.l ? 44 : 325}px minmax(0, 1fr) ${fold.r ? 44 : 405}px`, gridTemplateRows: "minmax(0, 1fr)" }')
     && dmr.includes("{full && onRoutes && !drawing && <>") && lst.includes("gridColumn: 1") && det.includes("gridColumn: 3")
     && det.includes("<RouteSheetButton routeId={r.id} /><RouteAnalysisMenu routes={routes} picked={r.id} vehicles={vehicles} />"));   // NARROWED 9 Nov 2026 (2.1-6): the route analysis replaces the collision evidence buttons
  // the Chrome check (8 Nov): in full screen the DEMO pill sat over Out · Back · Both, and the detail table pushed the column sideways
  ok("ROUTES PAGE (2.1-8): in full screen on a demo the map's box sits under the DEMO pill; the detail table scrolls inside the right column",
     dmr.includes("<RouteMapBox low={full && !!TENANT.demo_notice}") && box.includes("top: low ? 44 : 8")
     && box.includes('background: "var(--navy-soft)", color: "var(--navy)", boxShadow: "inset 0 0 0 1px var(--navy)"') && !box.includes('color: "#fff"')   // NARROWED 10 Nov 2026 (wave 2, card 13): ONE tab (.ws-tab); what is selected is the --navy-soft tint with --navy text, never a filled button
       // the audit: white on the Dark look's orange was 2.32:1
     // REVERSED 17 Nov 2026 (routes-card-room, cards 3 and 4; John's yes to notes routes-card-room-mockup-1117): the chosen
     // route's detail is no longer a table row in a sideways-scrolling box (that box showed a scroll bar: the haul road
     // picker stood 176 px past the panel). It is the analysis itself, one column, and only the figures table scrolls
     && det.includes('{analysis && <div data-route-full-analysis="1" style={{ minWidth: 0 }}>{analysis}</div>}')
     && !det.includes("<table") && !det.includes("overflow-x-auto"));
}

// ---- 9 Nov 2026 (John, on live: the Route analysis menu's Download buttons were cut off the screen) ----
{
  const fnOf = (name) => { const a = code.indexOf("function " + name + "("); return a < 0 ? "" : code.slice(a, code.indexOf("\nfunction ", a + 10)); };
  const pl = fnOf("raPlace"), ram = fnOf("RouteAnalysisMenu");
  ok("⭐ ROUTE ANALYSIS FIT: the open menu is pinned to the screen, opens upwards when there is more room above, and is never taller than the room it has",
     pl.includes('l.style.position = "fixed"') && pl.includes("const down = full <= below || below >= above;")
     && pl.includes('l.style.maxHeight = h + "px"') && pl.includes('l.style.overflowY = "auto"')
     && pl.includes("Math.max(8, Math.min(r.right - w, vw - 8 - w))"));
  ok("⭐ ROUTE ANALYSIS FIT: Download PDF and Download XLSX sit in a footer that stays in view (sticky at the menu's bottom)",
     /<div className="ra-foot" data-ra-foot="1">\s*<button type="button" onClick=\{\(\) => download\("pdf"\)\}[\s\S]*download\("xlsx"\)[\s\S]*?<\/div>\s*<\/div>\}/.test(ram)
     && html.includes(".ra-menu .ra-foot{position:sticky;bottom:-6px;background:var(--popover-bg);"));
  ok("ROUTE ANALYSIS FIT: placed when it opens, again on a page scroll or a resize; a scroll inside the menu (the routes list) leaves it be and does not close it",
     ram.includes('<details className="row-menu bulletin-menu" data-route-analysis="1" ref={ref}')
     && ram.includes("const place = () => raPlace(d);") && ram.includes("if(l && e && e.target instanceof Node && l.contains(e.target)) return;")
     && ram.includes('window.addEventListener("scroll", onScroll, true); window.addEventListener("resize", place);')
     && ram.includes('window.removeEventListener("scroll", onScroll, true); window.removeEventListener("resize", place);')
     && !/d\.open = false/.test(ram));
}
// ---- 9 Nov 2026 (v2.1 task 2.1-1): traffic limits on a road or an area ----
{
  ok("TRAFFIC LIMIT: Zones offers the kind, a limit with its unit, the basis, line or area, the public tick and the one sentence",
     code.includes('["traffic_limit", "Traffic limit"]') && code.includes('const LIMIT_KIND = "traffic_limit";')
     && code.includes('["movements", "lorry movements a day, in and out counted separately"], ["visits", "lorry visits a day"]')
     && code.includes('[["average", "Daily average in the month"], ["busiest_day", "Busiest day"]]')
     && code.includes('[["line", "Line along the road"], ["area", "Area"]]') && code.includes("Show on the public map")
     && code.includes("Wayscope flags it; it never moves a route."));
  ok("🔴 TRAFFIC LIMIT: a limit never routes — saved with affects_routing false, its Affects routing tick not drawn",
     code.includes("affects_routing: limitNow ? false : !!zoneForm.affects_routing")
     && code.includes("{!isLimit(zoneForm) && <label") && code.includes("zoneForm.affects_routing && !isHaul(zoneForm) && !isLimit(zoneForm)"));
  ok("TRAFFIC LIMIT: a line is a LineString, the limit fields go in the body, a missing number is refused in words",
     code.includes("geometry: lineNow") && code.includes("limit_value: Number(zoneForm.limit_value), limit_counts: zoneForm.limit_counts,")
     && code.includes('setZoneMsg("Type the limit: a number of lorries a day.")'));
  ok("TRAFFIC LIMIT: the Zones table's Routing cell is the limit and Used by the routes this month (read beside the diversions)",
     code.includes("data-zone-limit-chip={z.id}") && code.includes("`Limit ${limitNum(lim.value)} / day`")
     && code.includes("data-zone-limit-use={z.id}") && code.includes("const loadLimitUse = () => {")
     && (code.match(/loadLimitUse\(\)/g) || []).length >= 2);
  const td = code.slice(code.indexOf("function TrafficDash("), code.indexOf("function DashboardStockChart("));
  ok("TRAFFIC DASH: a fold for planners and admins under Gate arrivals, read on first open, following the months and Sites",
     // NARROWED 24 Nov 2026 (the Dashboard rethink, A1): the Dashboard reads the limits ONCE at load (its Lorry movements
     // figure's status) and hands the read to the fold (`shared`); the fold's own read on first open stays for a caller with none
     td.includes("<summary>Traffic limits</summary>") && td.includes("if(!open || shared) return;")
     && td.includes("fetch(`${API}/traffic-limits?${q}`)") && td.includes('"&sites=" + sites.map(encodeURIComponent).join(",")')
     && code.includes("{canApprove && !wall && !phone && <TrafficDash months={months} lo={D.lo} hi={D.hi} sites={sites}")
     && code.includes("shared={{ data: tl, err: tlErr }} />")
     && code.indexOf("<TrafficDash ") > code.indexOf("<GateArrivalsPanel ") && code.indexOf("<TrafficDash ") < code.indexOf("<ConcernsDash "));
  ok("TRAFFIC DASH: a table (road, this month, limit, months over) and a chart a limit with Copy / Download (title and scope)",
     td.includes('data-traffic-table="1"') && td.includes(">Months over</th>") && td.includes("data-traffic-chart={L.id}")
     && td.includes("<ChartCanvas config={bar(L)} title={") && td.includes("scope={scope} />")
     && td.includes('label: "limit", data: ms.map(() => L.limit.value)'));
  ok("SIM: 'Traffic limits on this day' lists the reply's limits with OVER / NEAR in words",
     code.includes("Traffic limits on this day") && code.includes("(D.traffic_limits || []).map(t =>")
     // NARROWED 1 Dec 2026 (L4 T33, G5 card 33d): the state is the one status chip, a shape and a word (was OVER / NEAR in red / amber capitals)
     && code.includes('<RowStatus tone={t.state === "over" ? "bad" : "warn"} word={t.state === "over" ? "Over the limit" : "Near the limit"} />')
     && !code.includes('t.state === "over" ? "OVER" : "NEAR"'));
  // NARROWED 30 Nov 2026 (G1 card A15): laTone goes on after SHORTAGE with the two bookkeeping flags (amber); its tail is pinned by (A15)
  ok("RAIL: TRAFFIC LIMIT red and TRAFFIC NEAR amber, words in both tables, ranked",
     code.includes('TRAFFIC_LIMIT: "Traffic limit"') && code.includes('TRAFFIC_NEAR: "Traffic near"')   // NARROWED 10 Nov 2026 (wave 2, card 12): the one status chip, its words in sentence case
    
     && code.includes("TRAFFIC_LIMIT: 3.6") && code.includes("TRAFFIC_NEAR: 8.4") && code.includes('|| code === "TRAFFIC_NEAR"') && code.includes('|| code === "SHORTAGE"\n'));   // NARROWED 10 Nov 2026 (wave 3, finding 5): SHORTAGE after it
  ok("🔴 TRAFFIC LIMIT: no back-end words on the new screens",
     !/\b(api|endpoint|cache|server|geometry|LineString)\b/i.test(td.replace(/fetch\(`\$\{API\}[^`]*`\)/g, "")
       .replace(/[A-Za-z_.]*geometry[A-Za-z_.]*/g, "")));
}

// 27 Nov 2026 (claude/route-line-spec): the app's three route maps read the route-line table's copy (RLS_R Routes, RLS_C
// the Dashboard / Look-ahead map, RLS_S the Simulation), the first statement of the Babel script; every read names a field
{
  const RLS = require("./lib/route_line_styles");
  const raw = fs.readFileSync(path.join(__dirname, "..", "..", "frontend", "index.html"), "utf8").replace(/\r\n?/g, "\n");
  const r = RLS.reads(raw);
  ok("⭐ ROUTE-LINE TABLE (app): the page carries the table's copy and its custom properties, and reads its route lines from them",
     /<script type="text\/babel" data-presets="react">\n\/\/ route-line-styles:begin/.test(raw)
     && raw.includes("var RLS_R = ROUTE_LINE_STYLES.routes_map, RLS_C = ROUTE_LINE_STYLES.commit_map, RLS_S = ROUTE_LINE_STYLES.simulation_map;")
     && raw.includes('<style id="route-line-styles">html:root{--rl-')
     && ["RLS_R.", "RLS_C.", "RLS_S."].every(p => r.found.some(x => x.startsWith(p))) && r.found.length >= 50, r.found.length);
  ok("ROUTE-LINE TABLE (app): every read of the table names a field the copy has", r.bad.length === 0, r.bad.join(", "));
  ok("ROUTE-LINE TABLE (app): the app reads no public-map part of the table", !/\bRLSP\./.test(raw));
}
// 30 Nov 2026 (the L4 critique, G1 task T2: the Look-ahead's faults, cards A1 to A20 of notes\l4-group-g1-mockup-1130).
// Each 🔴 check fails on main 73f3843 (the page before the branch).
{
  const fnOf = (name) => { const i = code.indexOf("function " + name + "("); if(i < 0) return ""; const j = code.indexOf("\nfunction ", i + 10); return code.slice(i, j < 0 ? undefined : j); };
  const LA = fnOf("LookAhead"), PH = fnOf("PhoneLookAhead"), GW = fnOf("GatesWeek"), LP = fnOf("LorryPlan");
  ok("🔴 (A1) Weeks ahead marks a shortage by the server's short_flag (the share rule), never the 2 % band; the running week reads 'so far'",
     !code.includes("0.98 * (r.planned_qty || 0)") && LA.includes("r.short_flag && <span") && LA.includes("{u} so far</span>")
     && LA.includes('<RowStatus word={`${grp(r.variance)} ${u} short`} tone="warn" />') && LA.includes("{u} delivered") && !LA.includes(' : "held"}'));
  ok("🔴 (A2) a tab that changes the week empties the page; a re-read of the same week keeps it",
     LA.includes("const laBucketSeen = useRef(bucket);") && LA.includes("if(laBucketSeen.current !== bucket){ laBucketSeen.current = bucket; setPage(null); setDraft({}); }"));
  ok("🔴 (A3) a failed read: one sentence by the status square, no tinted box, 'Try again' while nothing is loaded; desk and phone",
     code.includes("function LaLoadErr({ err, onRetry }){") && !LA.includes("rgba(191,46,85,.06)") && !PH.includes("rgba(191,46,85,.06)")
     && LA.includes("<LaLoadErr err={err} onRetry={!page ? () => setTick(t => t + 1) : null} />")
     && PH.includes("<LaLoadErr err={err} onRetry={!page ? () => setPhTick(t => t + 1) : null} />") && PH.includes("[bucket, phTick]")
     && !LA.includes(">Loading…</div>") && !PH.includes(">Loading…</div>")
     && html.includes(".la-err .row-st.rs-bad{color:var(--ink);font-weight:500;}"));
  ok("🔴 (A4) concrete counted in tonnes is said on Last week's Moved, the phone's day total and Weeks ahead's site totals",
     code.includes("function laMixWords(lines){") && LA.includes("sub={laMixWords((account.rows || []).filter(r => r.actual_qty != null))")
     && PH.includes('data-la-mix="ph"') && LA.includes('data-la-mix="hz"'));
  ok("🔴 (A5) 'PDF' is the secondary button in ink; 'Driver sheets' takes the button's ink over the menu's grey",
     LA.includes('className="btn-sec disabled:opacity-40" data-la-pdf="1"') && !LA.includes('color: "var(--muted)", background: "var(--surface)" }}>PDF</button>')
     && html.includes(".lp-sheets>summary.btn-sec{color:var(--ink);font-weight:500;}"));
  ok("🔴 (A6) the Confirm box: a count of lines, a 13 px sentence with no 'Calibrate', plain labels, the opener's words",
     !LA.includes("line(s)") && !LA.includes("Calibrate is off") && LA.includes("Locks these lines' week as the haulier sheet.")
     && code.includes('[["weather", "Weather"], ["wetness", "Ground conditions"], ["traffic", "Traffic"], ["other", "Anything else"]]')
     && (LA.match(/\{anyConfirmed \? "Confirm remaining lines" : "Confirm week"\}/g) || []).length === 2);
  ok("🔴 (A7) the lorry counts say what they count: 'lorry-days against', and the phone's '19 lorries if chained · 30 as booked'",
     LP.includes("lorry-days against ${grp(booked.week)} this week") && PH.includes(" if chained`}") && PH.includes(" as booked`")
     && !PH.includes("chained by load point"));
  ok("🔴 (A8) Last week's statuses: a shape and a word, the figure in ink; stockpiles 'Fine' and 'Over by'",
     !code.includes("OVER by") && LA.includes('<RowStatus word="Fine" tone="ok" />') && LA.includes("<RowStatus word={`Over by ${grp(-s.remaining, 1)} ${unitLbl(s.unit)}`} tone=\"warn\" />")
     && !/LaKpi label="Short"[^\n]*tone=\{laShortT/.test(LA) && code.includes('<RowStatus word={`${grp(Math.round(shortT))} t short`} tone="warn" />'));
  ok("🔴 (A9) the Note box fills its column", LA.includes('className="px-2 py-2 la-note-cell" data-la-note="1"') && LA.includes('fld.replace("w-24 ", "w-full ")')
     && html.includes(".la-note-cell{width:34%;min-width:220px;}"));
  ok("🔴 (A11) a cold first load draws the week's frame; one loading line, the subtitle's",
     code.includes("function LaColdFrame({ view, bucket }){") && LA.includes("<LaColdFrame view={view} bucket={bucket} />")
     && LA.includes('subtitle={page ? subtitle : err ? null : "Loading the week…"}')
     // the frame's figures are a bare dash, no unit beside it (as card A11 draws them)
     && !code.slice(code.indexOf("function LaColdFrame({ view, bucket }){"), code.indexOf("function LaColdFrame({ view, bucket }){") + 2500).includes("value={dash} unit="));
  ok("🔴 (A12) the Lorry plan's track, hatch and key take the look's grey tokens (no fixed light greys)",
     !html.includes("var(--soft,#EDEEEF)") && !html.includes("#C6C8CC 0 4px,#E1E2E4 4px 8px")
     && html.includes(".lp-track{position:relative;height:28px;background:var(--surface-3);")
     && html.includes("repeating-linear-gradient(135deg,var(--grey) 0 4px,var(--line) 4px 8px)"));
  ok("🔴 (A13) the week map's key is in the tags' own unit; its 'i' boxes say no 'green' or 'amber'",
     code.includes("function cmKeyUnit(lines){") && code.includes("{cmKeyUnit(lines)} · trips</i>") && !code.includes(">t · trips</i>")
     && !/"map\.commit\.(today|week)": \{[^\n]*(green|amber)/.test(code));
  ok("🔴 (A14) Gates this week: six busiest, the rest folded; a holding area in plain words; a team's heading says all teams' lorries",
     code.includes("const GW_SHOW = 6;") && GW.includes("gwShown(gsAll)") && GW.includes("{gwHoldWords(h.days)}") && !GW.includes("· holding area{h.spaces")
     && GW.includes("all ${TEAM().toLowerCase()}s' lorries") && GW.indexOf('data-gw-note="1"') < GW.indexOf("data-gw-holding={h.id}"));
  ok("🔴 (A15) the flag words in full and the two bookkeeping flags amber; 'Month changed' in one case",
     code.includes('DAYS_NE_WEEK: "Days do not add up to the week"') && !code.includes('"Days ≠ week"') && !code.includes("MONTH CHANGED")
     && code.includes('|| code === "DAYS_NE_WEEK" || code === "PARENT_CHANGED") ? "warn" : "bad";')
     && !LA.includes('<RdItem t="Parent month changed" wide bad>') && code.includes("<span className=\"la-fl-n\">{` · ${e.n} lines`}</span>"));
  ok("🔴 (A16) every tonnes cell carries its unit", (LA.match(/[^$]\{own \|\| " t"\}/g) || []).length === 2);
  // 30 Nov 2026 (G1, the mended audit's axe label-content-name-mismatch on every Look-ahead stop): a day cell's name holds
  // its own visible words, the tonnes and the m³ with a space between (the m³ is its own line, so the space shows nothing)
  ok("🔴 (axe 2.5.3) a Look-ahead day cell's name holds its visible words: \"Mon's plan: 22 t 9 m³, click to type\"",
     LA.includes("`${dayName(d.day_date)}'s plan: ${grp(f.tonnes)} t ${grp(d.planned_qty)}${own}, click to type`")
     && LA.includes("`${dayName(d.day_date)}'s plan: ${grp(draft[k] ?? d.planned_qty)}${own || \" t\"}, click to type`")
     && LA.includes('{grp(f.tonnes)} t{" "}<span className="la-sub">{grp(d.planned_qty)}{own}</span>')
     && !LA.includes("'s plan, ${grp(draft[k] ?? d.planned_qty, 1)} ${unitLbl(line.unit)}: click to type"));
  ok("🔴 (A17) the Lorry plan's note is one line; the rule's sentences are in its 'i'",
     code.includes("const LP_NOTE_LINE = \"A planning figure: each lorry's day within the drivers' hours rules and the shift.\";")
     && LP.includes('<InfoTip id="la.lorryplan_rule" value={[data.words.rule,') && !LP.includes("{data.words.rule} {view"))
  // 30 Nov 2026 (John: "A planning figure" once, at the top of the opened "i")
  ok("🔴 (A17) the opened \"i\" says \"A planning figure\" once: the plan's planning sentence is shown without it",
     code.includes('const lpOnceWords = s => (typeof s === "string" && s.startsWith("A planning figure: ")) ? s.charAt(19).toUpperCase() + s.slice(20) : s;')
     && LP.includes('view === "compressed" ? data.words.compress : lpOnceWords(data.words.planning), arrangedHere'));;
  ok("🔴 (A18) the phone's figures and headings in Sora; 'Lorry plan' under a 1 px ink line",
     html.includes(".ph-day b{font-size:18px;font-weight:700;color:var(--ink);font-variant-numeric:tabular-nums;font-family:var(--f-head);}")
     && html.includes(".ph-figs b{display:block;font-size:20px;font-weight:700;color:var(--ink);font-family:var(--f-head);}")
     && html.includes(".ph-card-h b{font-size:17px;color:var(--ink);font-family:var(--f-head);}")
     && html.includes(".ph-card-h.ph-lp-h{border-top:1px solid var(--ink);") && PH.includes('className="ph-card-h ph-lp-h"'));
  ok("🔴 (A19) the phone Look-ahead says 'desktop' nowhere; one line in the desk-only card's words",
     // NARROWED 30 Nov 2026 (L4 T35, L25): the line's words now that the sheets are on the phone
     !/desktop/i.test(PH) && PH.includes("To type figures or confirm the week, open it on a computer or a tablet."));
  // 30 Nov 2026 (L4 T35, T27 card 2, Q-F18 and Q2): the phone's flagged sites first, a line a card with its status on it, a lorry's
  // driver sheet in place (read only, "Download this sheet"), a weekend opening on next week's Monday with a line saying so
  ok("🔴 (T35 card 2) the phone lists the flagged sites first, then the rest, each part in route order, under a heading only when both show",
     PH.includes("const flaggedSites = daySites.filter(siteIsFlagged), restSites = daySites.filter(x => !siteIsFlagged(x));")
     && PH.includes('flaggedSites.length && restSites.length ? "Flagged first" : null') && PH.includes('"The rest, in route order"')
     && html.includes(".ph-grp{font:600 14px/1.3 var(--f-head);color:var(--ink);border-top:2px solid var(--ink);"));
  ok("🔴 (T35 card 2) an opened site's lines are cards (6 px corner) carrying the status and last week's shortfall, a shape and a word each",
     PH.includes('className={"ph-line ph-lcard" + (out ? " la-out" : "")}') && PH.includes('<div className="ph-lst" data-ph-lst={r.lk}><RowStatus word={r.st.word} tone={r.st.tone} more={r.st.more} />')
     && PH.includes('phCarry(carryBy[laCarryKey(r.line)], r.lf.some(f => f.code === "SHORTAGE"))')
     && html.includes(".ph-line.ph-lcard{border:1px solid var(--line);border-radius:6px;") && !PH.includes('<RdItem t="Status">'));
  ok("🔴 (T35 card 2) a phone line short past the share reads 'Short n t last week' with the diamond (RowStatus warn), else the desk's grey line",
     code.includes("function phCarry(row, flagged){") && code.includes("if(!flagged) return laCarryLine(row, false);")
     && code.includes('<RowStatus word={`Short ${laQty(row.remaining_short)} ${unitLbl(row.unit || "t")} last week`} tone="warn" />'));
  ok("🔴 (T35 card 2) the phone's driver sheet fits 390 px: fixed columns, the trip and the cells wrap",
     html.includes(".ph-lp .lp-sh-tbl{table-layout:fixed}") && html.includes(".ph-lp .lp-sh-tbl th,.ph-lp .lp-sh-tbl td{padding:4px;height:auto;white-space:normal;overflow-wrap:anywhere}")
     && html.includes(".ph-lp .lp-sh-tbl th:nth-child(1){width:48px}") && html.includes(".ph-lp .lp-sh-tbl th:nth-child(3){width:64px}"));
  ok("🔴 (T35 card 3, option (a)) a site's only line is one row whose status says the week once: where it does, its details carry no 'This week' item",
     _laBody.includes('<RdItem t="This week">{one && st.word === laStatus([], { status: w.status }).word ? null : laWeekWords(w.status)}</RdItem>') && !_laBody.includes('<RdItem t="This week">{laWeekWords(w.status)}</RdItem>')
     && _laBody.includes('className: "la-site la-one"'));
  ok("🔴 (T35 card 3) at 1,150 px on a weekday the Week column stays whole: under 1,280 px 'today' takes a second line in its heading",
     _laBody.includes('{t ? <span className="la-th-today"><span className="la-th-c">,</span> today</span> : ""}')
     && html.includes('@media (max-width:1279.98px){ [data-rd-table="lookahead"] th .la-th-today{display:block;} [data-rd-table="lookahead"] th .la-th-c{display:none;} }')
     && !html.includes('td.rd-status .la-carry{white-space:normal;}'));
  ok("🔴 (T35 card 2) a lorry's card opens its driver sheet in place: the desk's LpSheet, read only, no Print, with 'Download this sheet'",
     PH.includes('data-ph-lorry={k}') && PH.includes('aria-expanded={isOpen ? "true" : "false"} aria-controls={isOpen ? sid : undefined}')
     && code.includes('{phone ? <span className="lp-sh-ro">read only</span> : <span className="lp-sh-acts">')
     && code.includes('{phone && <div className="lp-sh-phdl"><button type="button" className="btn-sec" onClick={download} disabled={dl || !pg} data-lp-sheet-pdf="1">'));
  ok("🔴 (T35 card 2) on a Saturday or a Sunday the phone opens next week, and the line under the title says so until a week is pressed",
     code.includes("const phIsWeekend = (iso) =>") && PH.includes("if(initialPage || picked || bucket !== \"commit\" || !page || !phIsWeekend(page.today)) return;")
     && PH.includes("setWeekendOf(page.today); setBucket(\"next\"); setDay(null);") && PH.includes("{phWeekendWords(weekendOf)} · showing next week</b>")
     && PH.includes("onClick={() => { setPicked(true); setBucket(b); setDay(null); }}"));
  // A20: no screen names a retired tab (Account, Commit, Horizon; "the commit week"). Read in the page's string literals,
  // comments stripped; the XLSX sheet "Commit week" is the file's own name and is not on a screen.
  const lits = (code.match(/"(?:[^"\\\n]|\\.)*"|`[^`]*`/g) || []);
  const retired = lits.filter(t => /Look-ahead → (Account|Commit|Horizon)\b|\b[Oo]n (Account|Commit|Horizon)\b|\b(Commit|Account|Horizon) (shows|tab|view)\b|\bcommit week\b/.test(t));
  ok("🔴 (A20) GUARD: no screen string names a retired Look-ahead tab (Account, Commit, Horizon, 'the commit week')",
     retired.length === 0, retired.slice(0, 6).join(" | "));
}
// 2 Dec 2026 (the L4 critique, data pages finding 9; L4 T42): a person never reads a zone id. A zone is named by its name
// alone and a nameless zone by its kind (zoneName); the haul roads on a route, a gate's access road, the delete box and
// its sentence once printed "Z001" beside or instead of the name.
{
  ok("🔴 ZONE IDS: zoneName names a zone by its name, a nameless one by its kind (never the id)",
     code.includes('function zoneName(z){') && code.includes('return n || ((ZONE_KINDS.find(k => k[0] === (z && z.kind)) || [null, "Zone"])[1]);'));
  ok("🔴 ZONE IDS: no zone id is printed on a screen: the route's haul roads, a gate's access road, Delete and Deleted",
     !code.includes('<span className="text-slate-400"> {l.zone_id}</span>') && !code.includes("{roadPlates(z.name) || l.zone_id}")
     && !code.includes("|| g.access_zone_id}</span>") && !code.includes("`Delete zone ${z.id}") && !code.includes("`Deleted ${z.id}.`")
     && code.includes("{roadPlates(z.name) || zoneName({ kind: HAUL_KIND, ...z })}") && code.includes("`Deleted \u201c${zoneName(z)}\u201d.`"));
  // GUARD: no string literal or JSX text prints a zone's id field beside words
  const zid = (code.match(/`[^`]*\$\{\s*(?:z|zone|l|g)\.(?:id|zone_id|access_zone_id)\s*\}[^`]*`/g) || [])
    .filter(t => /[A-Za-z]{3,}/.test(t.replace(/\$\{[^}]*\}/g, "")) && !/\/(?:api|admin)|\$\{API\}|data-|\[data|zones\/|sel:/.test(t));
  ok("🔴 ZONE IDS GUARD: no sentence template prints a zone's id", zid.length === 0, zid.slice(0, 4).join(" | "));
}
console.log();
for (const f of fail) console.log("  FAIL:", f);

console.log(`\n${pass} passed, ${fail.length} failed`);
process.exit(fail.length ? 1 : 0);
