/*
 * ui_fix_data_pages_words.js — 2 Dec 2026, branch claude/l4-locations-zones (the first L4, group G6, task T42).
 *
 *   Faults on the Data pages (the L4 critique's data pages findings 2, 4 and 9), nothing else a person sees changes:
 *   1. Locations' Gate column read "—" and a reader's card "Routes go to the marker itself" for every demo place, though
 *      each has gate rows that routing uses first (backend/gates.py). Both now read the place's active gate rows.
 *   2. Site layout: "Placed 32 on …" and "· layout changed since" were half sentences (the place fix itself is checked
 *      in test_site_layouts.py, section 4b).
 *   3. Stale and internal words: the Legend's "Green chip" / "Amber ↦", "press Route", a zone printed as "Z001", the
 *      haul road's mode "splice", the toolbar's "diversions" (the zone-id guard is in parse_frontend.js).
 *   Source checks plus the gate sentence run on its own; the real pictures are in the build's notes.
 */
const fs = require("fs");
const path = require("path");

let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra ? "  " + extra : "")); };

const ROOT = path.resolve(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8").replace(/\r\n?/g, "\n");
const fnSrc = (name) => {
  const i = html.indexOf("function " + name + "(");
  if (i < 0) return "";
  let d = 0, j = html.indexOf("{", i);
  for (let k = j; k < html.length; k++) { if (html[k] === "{") d++; else if (html[k] === "}" && --d === 0) return html.slice(i, k + 1); }
  return "";
};

// ---- 1. the gates ----
const gw = fnSrc("locGateWords");
ok("🔴 locGateWords exists (the place's gate rows first, as gates.py resolves)", gw.length > 0);
let locGateWords = null;
try { locGateWords = new Function(gw + "; return locGateWords;")(); } catch (e) { /* reported below */ }
const L = { id: "L019", gate_lat: null, gate_lon: null };
ok("🔴 one gate row: 'Routes go to <its name>'", locGateWords && locGateWords(L, [{ name: "Compound gate" }]) === "Routes go to Compound gate");
ok("🔴 two gate rows: 'Routes go to its 2 gates: <names>' (Tilton Viaduct site, G020 and G021)",
   locGateWords && locGateWords(L, [{ name: "South lane gate (in)" }, { name: "South lane gate (out)" }]) === "Routes go to its 2 gates: South lane gate (in), South lane gate (out)");
ok("no gate row, the old single pair set: 'Routes go to its gate'", locGateWords && locGateWords({ gate_lat: 52.6, gate_lon: -0.9 }, []) === "Routes go to its gate");
ok("no gate row and no pair: 'Routes go to the marker itself'", locGateWords && locGateWords(L, undefined) === "Routes go to the marker itself");
ok("🔴 the page loads every place's ACTIVE gates once and again after a gate is saved",
   html.includes("const loadLocGates = () => fetch(`${API}/gates?include_inactive=false`).then(okJSON)")
   && html.includes("useEffect(() => { loadLocGates(); }, []);") && /setGateList\(j\.gates \|\| \[\]\);\n\s*loadLocGates\(\);/.test(html));
ok("🔴 the reader's card says where routes go from the gate rows", html.includes('<dd className="m-0 text-slate-700" data-read-loc-gate="1">{locGateWords(L, locGates[L.id])}</dd>'));
ok("🔴 the Gate column counts a place's gate rows, its names in the tip; the old pair's chip only where no row exists",
   html.includes("{(locGates[l.id] || []).length\n                      ? <span className=\"tabular-nums\" data-loc-gates={l.id} title={locGateWords(l, locGates[l.id])}>{locGates[l.id].length}</span>\n                      : (l.gate_lat != null && l.gate_lon != null)"));
ok("the old pair alone no longer decides the card's words",
   !html.includes('{(L.gate_lat != null && L.gate_lon != null) ? "Routes go to its gate" : "Routes go to the marker itself"}'));

// ---- 2. site layout's half sentences ----
ok("🔴 'Placed 32 things on “…”.', a whole sentence", html.includes("setMsg(`Placed ${j.placed} thing${j.placed === 1 ? \"\" : \"s\"} on “${j.phase.name}”.`);")
   && !html.includes("setMsg(`Placed ${j.placed} on “"));
ok("🔴 the works area's 'layout changed' is a status (a shape and a word) and a whole sentence",
   html.includes('<RowStatus tone="warn" word="Layout changed since the works area was made" />') && !html.includes(">layout changed since</span>"));

// ---- 3. stale and internal words ----
ok("🔴 the Legend's vehicles line names the dot and the diamond the row draws (RowStatus ok / warn)",
   html.includes('Green dot: both legs. <span className="font-semibold">Amber diamond ↦</span>: out only.') && !html.includes("Green chip: both legs."));
ok("...the row still draws them: RowStatus with the ↦ for out only", html.includes('<RowStatus word={vehShort(k) + (p.baked && !p.return_baked ? " ↦" : "")} tone={tone} />'));
ok("🔴 'press Route' names the control: Route again (in the row's ⋯)",
   html.includes("After changing a gate, press Route again (in the row's ⋯) before reading the distances.") && !html.includes("press Route before"));
ok("...and the row's menu still has 'Route again'", />Route again</.test(html) || /"Route again"/.test(html));
ok("🔴 the haul road's mode in plain words, the stored values kept",
   html.includes('["splice", "Follow the drawing: not on the map yet (default)"]') && html.includes('["via", "Follow the map: already on it"]')
   && html.includes('<option value="">Default (follow the drawing)</option>') && !/["(]Splice\b|Default \(splice\)/.test(html.replace(/\/\/.*$/gm, "")));
ok("🔴 the toolbar names the form's field: 'No reason or permitted diversions typed'",
   html.includes('"No reason or permitted diversions typed" : why ? "No reason typed" : div ? "No permitted diversions typed" : null;')
   && html.includes('label: "Permitted diversions"'));

console.log(`ui_fix_data_pages_words.js: ${pass} passed, ${fail.length} failed`);
if (fail.length) { fail.forEach(f => console.log("  FAIL: " + f)); process.exit(1); }
