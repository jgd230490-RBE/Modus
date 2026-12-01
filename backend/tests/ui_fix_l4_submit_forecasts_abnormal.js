/* ui_fix_l4_submit_forecasts_abnormal.js: 1 Dec 2026, branch claude/l4-submit-forecasts-abnormal (the first L4, group G6,
 * task T39: a FAULTS PR, nothing a person sees changes beyond each fault). The page's half; the server's words are
 * test_l4_abnormal_faults.py.
 *   1. the open load's list states the gap the server gives ("is 6 cm under 13'0"") as the found row does;
 *   2. Forecasts' open line: the discipline by its name (never the id), the vehicle once, "1 month · Jan 2027" (not
 *      "months 1 2027"), no year in the row menu's note, the caption says pending lines come first, a search hint that fits;
 *   3. Submit: a team's login opens on its OWN team's first route, and names the lorry one way (vehLabel);
 *   4. the rules block: "Special Orders or VR1s" / "pinch points to survey" in the plural, the class not repeated in the
 *      heading and summary, the advice not repeated in the open row's foot;
 *   5. the plan form's Band select keeps its word beside the two dates; the desk Load column keeps room; a figure and
 *      its unit never part.
 * Source-level checks; each fails on `main` d1eeeae. Run: node backend/tests/ui_fix_l4_submit_forecasts_abnormal.js */
const fs = require("fs");
const path = require("path");
const html = fs.readFileSync(path.join(__dirname, "..", "..", "frontend", "index.html"), "utf8").replace(/\r\n/g, "\n");

let pass = 0; const fails = [];
const ok = (label, cond, detail) => { if (cond) pass++; else fails.push(label + (detail ? "  " + String(detail).slice(0, 200) : "")); };
const slice = (start, end) => { const a = html.indexOf(start); if (a < 0) return ""; const b = html.indexOf(end, a + start.length); return html.slice(a, b < 0 ? undefined : b); };

const FC = slice("function Forecasts(", "\nfunction ");
const MX = slice("function Matrix(", "\nfunction ");
const AL = slice('data-page="abnormal"', "\nfunction ");
ok("the three pages are found", FC.length > 2000 && MX.length > 2000 && AL.length > 2000, [FC.length, MX.length, AL.length]);

// 1. the gap, one way in the row and the list
ok("🔴 the open load's list prints the server's gap ('is 6 cm under 13'0\"'), the old verdict words only for a row with none",
   /\{h\.gap \? `is \$\{h\.gap\}` : h\.verdict === "exceeds" \? "is over it"/.test(html));

// 2. Forecasts' open line
ok("🔴 a discipline is shown by its name from the tenant's list, never its id",
   /const discLabel = \(id\) => \(\(\(meta\.disciplines \|\| \[\]\)\.find\(x => x\.id === id\)/.test(FC)
   && /<RdItem t="Discipline">\{g\.discipline \? discLabel\(g\.discipline\) : null\}<\/RdItem>/.test(FC)
   && /\{discs\.map\(d => <option key=\{d\} value=\{d\}>\{discLabel\(d\)\}<\/option>\)\}/.test(FC)
   && /Discipline: \$\{discLabel\(f\.discipline\)\}/.test(FC)
   && !/<RdItem t="Discipline">\{g\.discipline\}<\/RdItem>/.test(FC));
ok("🔴 the vehicle is named once: no 'Vehicle, full name' on an open forecast line",
   !/Vehicle, full name/.test(FC));
ok("🔴 months read '1 month · Jan 2027', never 'months 1 2027'",
   /const monthsWords = \(g\) => `\$\{g\.months\} month\$\{g\.months === 1 \? "" : "s"\} · \$\{monthLabelAbs\(g\.minMonth/.test(FC)
   && /<RdItem t="Months">\{monthsWords\(g\)\}<\/RdItem>/.test(FC));
ok("...a line typed in tonnes is not given its tonnes twice (Typed shows nothing for 't' when the Tonnes row shows them)",
   /: g\.unit === "t" && c \? null : `\$\{fmt\(g\.quantity, g\.unit\)\} \$\{unitLabel\(g\.unit\)\}`/.test(FC));
ok("🔴 the caption says pending lines come first, so the pinned order is not hidden",
   /const sortCaption = `\$\{counts\.Pending \? "pending first, then " : ""\}sorted by/.test(FC));
ok("🔴 the search box's hint fits its box; the full words are its name",
   /placeholder="Search lines" aria-label="Search forecast lines by route, place, material or submitter"/.test(FC));

// 3. Submit
ok("🔴 a team's login opens on its own team's first route (origin, destination, route), a planner's as before",
   /const ownFirst = useMemo\(\(\) => \{\n\s*const mine = access && access\.ipt \? routes\.filter\(r => r\.ipt === access\.ipt/.test(MX)
   && /useState\(ownFirst \? ownFirst\.origin : \(origins\[0\] \|\| ""\)\)/.test(MX)
   && /useState\(ownFirst \? ownFirst\.route_id : ""\)/.test(MX));
ok("🔴 the route hint names the lorry one way (vehLabel), never its key",
   /one-way\{route\.distance_profile \? ` · \$\{vehLabel\(route\.distance_profile\)\}` : ""\}/.test(MX));

// 4. Abnormal loads' words
ok("🔴 'Special Orders or VR1s to apply for' in the plural",
   /\{toApply === 1 \? "Special Order or VR1" : "Special Orders or VR1s"\} to apply for/.test(AL));
ok("🔴 'pinch points to survey', the noun with its count",
   /pinch point\{\(m\.candidates \|\| \[\]\)\.length === 1 \? "" : "s"\} to survey/.test(AL));
ok("🔴 the class is said by the chip, not again in the heading or the summary",
   /function alSummaryRest\(summary, word\)/.test(html) && /<AlChip tone=\{tone\}>\{word\}<\/AlChip>\{" "\}\{alSummaryRest\(adv\.summary, word\)\}/.test(html)
   && (AL.match(/<h4 className="al-h4">What the rules say<\/h4>/g) || []).length === 2);
ok("🔴 the open row's foot no longer repeats the advice: only 'Planned by …'",
   /\{m\.created_by && <p className="al-foot"[^>]*>\{`Planned by \$\{m\.created_by\}/.test(AL) && !/al-foot[^\n]*words\.advice/.test(AL));

// 5. fit
ok("🔴 the plan form's dates row gives Band its word (whole fields only: Band takes the next line where three do not fit)",
   /\.al-row3\.al-when\{grid-template-columns:repeat\(auto-fill,minmax\(150px,1fr\)\);\}/.test(html)
   && /\.al-when \.ctl\{min-width:0;width:100%;\}/.test(html)
   && /<div className="al-row3 al-when">\n\s*\{field\("Earliest \*", "date_from"/.test(html));
ok("...only the dates row: the other three-field rows keep their even columns",
   (html.match(/className="al-row3"/g) || []).length === 4);
ok("🔴 the desk Load column keeps room for its figures (min-width at desk widths only)",
   /@media not all and \(max-width:1024px\)\{\.al-tbl td\.rd-primary\{min-width:240px;\}\}/.test(html));
ok("🔴 a figure and its unit never part at a line's end",
   /const alFmt = \(v, unit\) => alN\(v\) === null \? "—" : `\$\{alN\(v\)\}\\u00a0\$\{unit\}`/.test(html)
   && /\$\{q\(m\.length_m\)\}\\u00a0m`/.test(html));

for (const f of fails) console.log("  FAIL:", f);
console.log(`\n${pass} passed, ${fails.length} failed`);
process.exit(fails.length ? 1 : 0);
