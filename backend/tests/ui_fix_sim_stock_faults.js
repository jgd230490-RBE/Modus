/*
 * ui_fix_sim_stock_faults.js — 2 Dec 2026, branch claude/l4-sim-stock-pours (the first L4, group G6, task T40).
 *
 *   Faults on the Simulation and Stockpiles pages, nothing else a person sees changes:
 *   1. A team's read-only stockpile plan set each figure right, under the NEXT month's name: it sits under its own month.
 *   2. With a site picked the Simulation head named no site, and "On the road now" (the whole scheme's) did not say so.
 *   3. The stockpile head counted only the first run of weeks over capacity: it counts every week over, every run.
 *   7. Minutes lost printed with no thousands comma in five places: every minutes-lost figure goes through grp.
 *   Q-F24 (John, 1 Dec 2026, "Yes to both"): on the Simulation "Spacing holds" takes the ok dot; the none ring stays for
 *      "No arrivals" and "No check-in time typed".
 *   5. Names on the Simulation map sat on gate bullseyes (circle layers take no part in where names go): an invisible box
 *      the bullseye's size is placed over each gate before any name, and every name takes the first free side.
 *   Source checks and the page's own functions run here (jsdom has no Mapbox placement); the real pictures are in the
 *   build's notes. Every check marked 🔴 fails on main 924a2c3.
 */
const fs = require("fs");
const path = require("path");

let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra ? "  " + extra : "")); };

const ROOT = path.resolve(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8").replace(/\r\n?/g, "\n");
const fnSrc = (name) => { const i = html.indexOf(`function ${name}(`); if (i < 0) return ""; const j = html.indexOf("\n}\n", i); return html.slice(i, j + 2); };
const constSrc = (name) => { const m = html.match(new RegExp(`\\nconst ${name} = [^\\n]*`)); return m ? m[0] : ""; };

// ---- 3. the stockpile head counts every week over ----
const overSrc = fnSrc("stockOverWeeks"), runsSrc = fnSrc("stockOverRuns");
let stockOverWeeks = null, stockOverRuns = null;
try { stockOverWeeks = new Function(overSrc + "; return stockOverWeeks;")(); } catch (e) {}
try { stockOverRuns = new Function(runsSrc + "; return stockOverRuns;")(); } catch (e) {}
const wk = (pat) => pat.split("").map((c, i) => ({ from: `2027-01-${String(i + 1).padStart(2, "0")}`, over: c === "x" }));
const two = { weeks: wk("..xxxxx.xxxxxxxxx..") }; two.first_over = { from: two.weeks[2].from };
const one = { weeks: wk("..xxxxx....") }; one.first_over = { from: one.weeks[2].from };
const none = { weeks: wk("......"), first_over: null };
ok("🔴 two runs of weeks over (5, then 9 after a dip) count 14 weeks, not the first run's 5",
   stockOverWeeks && stockOverWeeks(two) === 14, stockOverWeeks ? String(stockOverWeeks(two)) : "no function");
ok("one run counts its own weeks (5), no first-over counts 0", stockOverWeeks && stockOverWeeks(one) === 5 && stockOverWeeks(none) === 0);
ok("🔴 the runs are counted: 2, 1 and 0", stockOverRuns && stockOverRuns(two) === 2 && stockOverRuns(one) === 1 && stockOverRuns(none) === 0);
const head = html.slice(html.indexOf("Goes over capacity in the week of"), html.indexOf("Goes over capacity in the week of") + 420);
ok("🔴 one run still reads 'and stays over for N weeks'; more than one 'and is over for N weeks in all'",
   head.includes('stockOverRuns(sp) > 1 ? " and is over" : " and stays over"') && head.includes('stockOverRuns(sp) > 1 ? " in all" : ""'), head.slice(0, 300));
ok("the head still leads with the first week over", head.startsWith("Goes over capacity in the week of ${stockWeekWord(sp.first_over.from)}"));

// ---- 1. a team's read-only plan: each figure under its own month ----
const ro = (html.match(/: <span className="([^"]*)" data-stock-plan-ro="1">\{v == null \? "—" : grp\(v\)\}<\/span>/) || [])[1];
ok("🔴 the read-only month figure is its own marked cell", ro != null);
ok("🔴 ...set at the left under its month's name, not right against the next month's", ro != null && !/\btext-right\b/.test(ro), String(ro));
ok("...and keeps its size, colour and figures", ro != null && /text-sm/.test(ro) && /text-slate-800/.test(ro) && /tabular-nums/.test(ro));
ok("the planner's box is unchanged (a right-set number in its own box)", /\{canPlan \? <input className="ctl ctl-sm w-full text-right mt-0\.5" inputMode="decimal" disabled=\{!inProg\} aria-label=\{`Planned use \$\{MONTHS\[i\]\} \$\{yr\}`\}/.test(html));

// ---- 2. the Simulation head names the site; "On the road now" says it is the whole scheme's ----
const sp = html.slice(html.indexOf("function SimulationPage("));
ok("🔴 the nothing-queues words name a picked site ('Nothing queues at <site> on this day')",
   /const siteIn = site && site\.d && site\.d\.name \? ` at \$\{site\.d\.name\}` : "";/.test(sp)
   && /const noneWords = D \? `Nothing queues\$\{siteIn\} on this day \(\$\{D\.label\}\)\.` : "";/.test(sp));
ok("🔴 the on-screen nothing-queues line and the full-screen bar both take those words",
   /data-sim-head="none">\{noneWords\}\{busiestM/.test(sp) && /: noneWords;/.test(sp));
ok("🔴 a peak not already named by its site says the site in brackets",
   /const peakAt = peak && siteIn && !String\(peak\.name \|\| ""\)\.startsWith\(site\.d\.name\) \? ` \(\$\{site\.d\.name\}\)` : "";/.test(sp)
   && /waiting at \$\{peak\.name\}\$\{peakAt\} at \$\{simHM\(peak\.at\)\}/.test(sp));
ok("with no site the head's words are as before (siteIn and peakAt are empty)", /Nothing queues\$\{siteIn\} on this day/.test(sp) && !/Nothing queues on this day \(\{D\.label\}\)/.test(sp));
ok("🔴 'On the road now' says 'whole scheme' while a site is picked", /data-sim-now="1">On the road now\{site \? ", whole scheme" : ""\}: \{f\.laden\}/.test(html));
ok("the peak is still the picked site's own", /const peak = D && D\.loads > 0 \? simPeak\(D, site\) : null;/.test(sp));

// ---- Q-F24: Spacing holds takes the ok dot on the Simulation ----
let simWord = null, simTone = null;
try { ({ simWord, simTone } = new Function(constSrc("simWord") + constSrc("simTone") + "; return { simWord, simTone };")()); } catch (e) {}
const G = (o) => Object.assign({ arrivals: 10, check_in: 4, flag: null }, o);
ok("🔴 'Spacing holds' takes the ok tone", simTone && simWord(G({})) === "Spacing holds" && simTone(G({})) === "ok", simTone ? simTone(G({})) : "no function");
ok("'No arrivals' and 'No check-in time typed' keep the none ring",
   simTone && simTone(G({ arrivals: 0 })) === "none" && simWord(G({ check_in: null })) === "No check-in time typed" && simTone(G({ check_in: null })) === "none");
ok("over and near keep bad and warn", simTone && simTone(G({ flag: "red" })) === "bad" && simTone(G({ flag: "amber" })) === "warn");
ok("the Dashboard's Gate arrivals words are untouched (its dot is T47's)",
   html.includes('const gaFlagWord = (g) => g.flag === "red" ? "Over gate capacity" : g.flag === "amber" ? "Queue likely" : (g.gap_minutes == null ? "No approved arrivals" : (g.gate_minutes == null ? "No check-in time typed" : "Spacing holds"));'));

// ---- 7. the commas: every minutes-lost figure goes through grp ----
const bare = html.match(/(?<!grp\()Math\.round\(\w+\.minutes_lost[^)]*\)/g) || [];
ok("🔴 no minutes-lost figure is printed without grp", bare.length === 0, bare.join(" | "));
const viaGrp = html.match(/grp\(Math\.round\(\w+\.minutes_lost[^)]*\)\)/g) || [];
// NARROWED 3 Dec 2026 (L4 G8 card 62b): the phone gate card no longer prints minutes lost (its long line left the card); four places remain
ok("🔴 the four places go through grp (phone station, gate table, site table, site note)", viaGrp.length === 4, String(viaGrp.length));
ok("the side panel's Min lost still goes through grp", (html.match(/<td className="num">\{grp\(n\.lost\)\}<\/td>/g) || []).length >= 2);

// ---- 5. names keep off the gate bullseyes on the Simulation map ----
const sm = html.slice(html.indexOf("function SimMap("), html.indexOf("function SimMap(") + 9000);
const iLab = sm.indexOf('id: "sim-gate-labels"'), iKeep = sm.indexOf('id: "sim-gate-keepout"'), iLor = sm.indexOf('id: "sim-lorries"');
ok("🔴 a keep-out layer of the bullseye's box is on the gates' own source", /id: "sim-gate-keepout", type: "symbol", source: "sim-gates", layout: \{ "icon-image": SIM_GATE_BOX, "icon-allow-overlap": true, "icon-ignore-placement": false, "icon-padding": 0 \} \}/.test(sm));
ok("🔴 ...over every name layer of ours (so it is placed first), under the lorries", iLab > 0 && iKeep > iLab && iLor > iKeep
   && ["sim-haul-label", "sim-areas-label", "sim-areas-pt-label", "sim-wash-label"].every(id => sm.indexOf(`id: "${id}"`) > 0 && sm.indexOf(`id: "${id}"`) < iKeep));
ok("🔴 the box is an empty (never drawn) image the bullseye's size, added once a style",
   /m\.addImage\(SIM_GATE_BOX, \{ width: 16, height: 16, data: new Uint8Array\(16 \* 16 \* 4\) \}\)/.test(sm) && /if\(!m\.hasImage\(SIM_GATE_BOX\)\)/.test(sm));
ok("🔴 every name beside a mark takes the first free side: under its mark, then below beside it, then beside, then above",
   /const SIM_NAME_ANCHORS = \["top", "top-left", "top-right", "right", "left", "bottom", "bottom-left", "bottom-right"\];/.test(html)
   && ["sim-gate-labels", "sim-areas-label", "sim-areas-pt-label", "sim-wash-label"].every(id => new RegExp(`id: "${id}"[^\\n]*"text-variable-anchor": SIM_NAME_ANCHORS`).test(sm)));
ok("🔴 no name of ours is fixed under its mark any more", !/"text-anchor": "top"/.test(sm));
ok("the gate names keep their distance from the mark (1.1 em) and the areas' (1.4 em)",
   /id: "sim-gate-labels"[^\n]*"text-radial-offset": 1\.1/.test(sm) && /id: "sim-areas-pt-label"[^\n]*"text-radial-offset": 1\.4/.test(sm));
ok("🔴 the busiest gate's name picks its side first (a sort key of minus its arrivals; a site's own gate last)",
   /"symbol-sort-key": \["get", "rank"\]/.test(sm) && /properties: \{ name: simGateName\(g\), rank: -\(g\.arrivals \|\| 0\) \}/.test(html)
   && /properties: \{ name: `\$\{g\.name\}\$\{g\.closed \? " · closed" : ""\}`, rank: 0 \}/.test(html));
ok("the bullseye is still the two circles (white ring, dark rim and centre)",
   /id: "sim-gates", type: "circle", source: "sim-gates", paint: \{ "circle-radius": 7, "circle-color": "#FFFFFF", "circle-stroke-color": "#1F2024", "circle-stroke-width": 2\.5 \}/.test(sm)
   && /id: "sim-gates-dot", type: "circle"/.test(sm));
ok("the names' paint is the 24 Nov rule's (simLabelPaint), unchanged", /id: "sim-gate-labels"[^\n]*\n\s*paint: nm \}\);/.test(sm));

console.log(`ui_fix_sim_stock_faults: ${pass} passed, ${fail.length} failed`);
fail.forEach(f => console.log("  FAIL " + f));
process.exit(fail.length ? 1 : 0);
