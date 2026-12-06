/*
 * ui_fix_app_words_phone.js — 3 Dec 2026, branch claude/l4-app-words-phone (the first L4, group G6, task T41).
 *
 *   Six faults, nothing else a person sees changes. Source checks (jsdom has no layout); real pictures are in the notes.
 *   1. One name, "Lorries needed" (John, Q-F8): the Dashboard, the public map; the Carbon planner's line names its month.
 *   2. A month in text is "Apr 2027" (monthLabelAbs), never the axis form "Apr '27"; the Stockpiles axis "29 Dec '25".
 *   3. Pours' actions cell spans the tablet card (tc-wide) so the foot rule runs the full width.
 *   4. The rail brings the page you are on into its own scroll box.
 *   5. A CLP's "busiest Mar 2029" keeps its month and year together (a no-break space).
 *   6. The rail's toggle has an accessible name.
 */
const fs = require("fs");
const path = require("path");
let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra ? "  " + extra : "")); };
const ROOT = path.resolve(__dirname, "..", "..");
const rd = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8").replace(/\r\n?/g, "\n");
const html = rd("frontend", "index.html"), map = rd("map", "index.html");

// 1
ok("🔴 the Dashboard's figure, chart and info say 'Lorries needed', never 'Vehicles needed'",
   !html.includes("Vehicles needed") && html.includes('label="Lorries needed"') && html.includes('title: "Lorries needed"'));
ok("🔴 the public map's bar, tour and route story say 'Lorries needed'",
   !map.includes("Vehicles needed") && !map.includes("vehicles needed, routes in use") && map.includes('id="kpi-vehicles-label">Lorries needed<')
   && map.includes("<span>Lorries needed</span>"));
ok("🔴 the Carbon planner's busiest-month line names its month (the read's peak_month)",
   /lorries needed in the busiest month\{f\.lorries_peak != null && f\.peak_month \? ` \(\$\{monthLabelAbs\(f\.peak_month,/.test(html));
// 2
ok("🔴 a figure's peak month is written in full (peak · Apr 2027), not from the axis labels",
   /peakFleetMonth: vehM\.some\(x => x > 0\) \? monthLabelAbs\(lo \+ fleetIdx, months\.start_year\)/.test(html)
   && /peakMonth: tonnesM\.some\(x => x > 0\) \? monthLabelAbs\(lo \+ peakIdx, months\.start_year\)/.test(html)
   && !/peakFleetMonth: [^,]*labels\[/.test(html));
ok("🔴 the traffic limits fold's line writes its month in full", /monthLabelAbs\(b\.m, sy\)\}`;/.test(html) && !/monthAxis\(b\.m, sy\)/.test(html));
ok("🔴 the Stockpiles week axis reads '29 Dec '25' like every axis", /stockWeekWord\(w\.from\) \+ " '" \+ \(w\.from \|\| ""\)\.slice\(2, 4\)/.test(html));
// 3
const pours = html.slice(html.indexOf("<th>Pour</th>"), html.indexOf("<th>Pour</th>") + 3500);
ok("🔴 Pours' actions cell spans the tablet card", /<td className="rd-actions tc-wide"><RowMenu name=\{p\.place/.test(pours));
ok("the shared rule for tc-wide is still there", html.includes(".tab-cards>tbody>tr>td.rd-actions.tc-wide{grid-column:1 / -1;}"));
// 4
ok("🔴 the rail scrolls the picked page into its own box on a page change",
   /\[data-guide="rail"\] \.rail-item\.is-on/.test(html) && /\}, \[page, railShown, narrow\]\);/.test(html) && /box\.scrollTop \+= r\.bottom - b\.bottom/.test(html));
ok("...and scrolls the rail's box, never the window (no scrollIntoView)", !/rail-item\.is-on[^;]*scrollIntoView/.test(html));
// 5
ok("🔴 a CLP's 'busiest <month year>' joins them with a no-break space (both lines)",
   (html.match(/busiest \$\{c\.busiest_label\.replace\(\/ \/g, "\\u00a0"\)\}/g) || []).length === 2);
// 6
ok("🔴 the rail's toggle has an accessible name in both states (the visible word stays in the name)",
   /data-rail-toggle="1"/.test(html) && /aria-label=\{railShown \? "Collapse menu" : "Open menu"\}/.test(html));

console.log(fail.length ? "FAILED:\n  " + fail.join("\n  ") : "");
console.log(`ui_fix_app_words_phone: ${pass} passed, ${fail.length} failed`);
process.exit(fail.length ? 1 : 0);
