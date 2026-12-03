/*
 * ui_fix_carbon_tap.js — 26 Nov 2026, branch claude/carbon-planner-tap (John: "fix the carbon planner button size").
 *
 *   The UI audit of `main` 6a2e27f (25 Nov) failed its 44 px rule at 390 px on "Open the Carbon planner", the outline
 *   button on the Dashboard's carbon target strip: 187 × 34 px. On a phone (under 768 px) a button inside any carbon
 *   target strip is now at least 44 px tall, the same way the Dashboard's month boxes and the Simulation's controls are.
 *   Nothing changes at a desk. Its own file (BUILD.md rule 3); source checks (jsdom has no layout).
 */
const fs = require("fs");
const path = require("path");

let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra ? "  " + extra : "")); };

const ROOT = path.resolve(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8").replace(/\r\n?/g, "\n");

// REVERSED 2 Dec 2026 (L4 card T19 · 7; John's "Yes, as recommended" to the G3 mockup, 30 Nov): below 768 px the strip has NO
// button to the desk-only Carbon planner, one plain line instead, so the 44 px phone rule has nothing left to size. The
// button keeps its desk look; the phone line is the only thing the strip shows a phone about the planner.
ok("🔴 on a phone the carbon target strip hides the planner's button and shows one plain line instead (no 44 px tap to a desk-only page)",
   html.includes("@media (max-width:767px){[data-carbon-target] .ct-plan-btn{display:none;} [data-carbon-target] .ct-plan-phone{display:block;")
   && html.includes(".ct-plan-phone{display:none;}"));
ok("...the old 44 px phone rule is gone (never at a desk either)",
   (html.match(/\[data-carbon-target\] \.btn-sec\{/g) || []).length === 0);
const strip = html.slice(html.indexOf("function CarbonTargetStrip("), html.indexOf("function CarbonTargetStrip(") + 3000);
const stripAll = html.slice(html.indexOf("function CarbonTargetStrip("), html.indexOf("function CarbonTargetLine("));
// NARROWED 2 Dec 2026 (L4 card T19 · 7): the button carries .ct-plan-btn
const btns = stripAll.match(/<button type="button" className="btn-sec ct-plan-btn" onClick=\{\(\) => onOpen\("carbon"\)\}>Open the Carbon planner<\/button>/g) || [];
ok("both 'Open the Carbon planner' buttons are outline buttons inside a data-carbon-target strip",
   // NARROWED 26 Nov 2026 (the Dashboard rethink, B): the strip draws ONE outline button for every state it has (set, none set, did not load)
   btns.length >= 1 && btns.length <= 2 && /data-carbon-target/.test(strip), String(btns.length));
const base = (html.match(/\.btn-sec\{[^}]*background:var\(--surface\);color:var\(--ink\);[^}]*\}/) || [""])[0];
ok("the outline class itself is unchanged (no new height for every btn-sec)", base.length > 0 && !/min-height/.test(base), base);

console.log(`ui_fix_carbon_tap.js: ${pass} passed, ${fail.length} failed`);
if (fail.length) { fail.forEach(f => console.log("  FAIL: " + f)); process.exit(1); }
