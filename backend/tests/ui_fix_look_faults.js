/*
 * ui_fix_look_faults.js — 30 Nov 2026, branch claude/l4-app-look-parts-faults (the first L4, group G5, task T32).
 *
 *   Three faults in the app's shared parts, nothing else a person sees changes:
 *   1. The red items on the ink row menu ("Reject…", "Withdraw…", "Delete…") were the page red #DC2626 on the ink
 *      panel #1F2024, 3.37 : 1. They take the panel's own red #F87171 (T26 card 9a, John's yes), 5.88 : 1, in every look.
 *   2. Status words in colour with no shape: the Stockpile status sentence, Data -> Routes' "No reason or diversions
 *      typed" and the Carbon planner's result sentence (step 5) take the status form (the shape and the word).
 *   3. A switched-off .btn-sec ("Route sheet (drivers)" with no route picked) was drawn live: it now fades as .btn-pri does.
 *   Source checks (jsdom has no cascade or layout); the real pictures are in the build's notes.
 */
const fs = require("fs");
const path = require("path");

let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra ? "  " + extra : "")); };

const ROOT = path.resolve(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8").replace(/\r\n?/g, "\n");

// WCAG contrast of two #RRGGBB colours
const lum = (hex) => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

// ---- 1. the ink menu's red ----
const rootBlock = html.slice(html.indexOf(":root{"), html.indexOf('html[data-theme="light"]{'));
const popBg = (rootBlock.match(/--popover-bg:(#[0-9A-Fa-f]{6});/) || [])[1];
const popRed = (rootBlock.match(/--popover-red:(#[0-9A-Fa-f]{6});/) || [])[1];
ok("🔴 the ink panel has its own red token, the decided #F87171", popRed === "#F87171", String(popRed));
ok("the ink panel is still #1F2024", popBg === "#1F2024", String(popBg));
ok("🔴 the panel's red reaches 4.5 : 1 on the ink panel", popRed && ratio(popRed, popBg) >= 4.5, popRed && ratio(popRed, popBg).toFixed(2));
ok("...and on Dark's lighter panel #2A2B30", popRed && ratio(popRed, "#2A2B30") >= 4.5);
ok("the page red on the panel was under 4.5 : 1 (why this fix exists)", ratio("#DC2626", "#1F2024") < 4.5);
ok("🔴 every red item inside a row menu takes the panel's red (an inline var(--red) needs !important)",
   /\.row-menu-list \[style\*="var\(--red\)"\],\.row-menu-list \.text-\\\[color\\:var\\\(--red\\\)\\\]\{color:var\(--popover-red\) !important;\}/.test(html));
ok("the Dark look does not set a second panel red", !/html\[data-theme="dark"\][^{]*\{[^}]*--popover-red/.test(html));
ok("the page red itself is unchanged (#DC2626 light, #F87171 Dark)",
   /--red:#DC2626;/.test(html) && /--red:#F87171;/.test(html));
// the Forecasts row menu's two red items are still inline var(--red) (so the rule above reaches them)
ok("Forecasts' Reject… and Withdraw… are still red items in the row menu",
   /setStatus\(g, "Rejected"\)\} style=\{\{ color: "var\(--red\)" \}\}>Reject…/.test(html) && /withdraw\(g\)\} style=\{\{ color: "var\(--red\)" \}\}>Withdraw…/.test(html));

// ---- 2. status words with no shape ----
const sp = html.slice(html.indexOf("data-stock-status"), html.indexOf("data-stock-status") + 500);
ok("🔴 the Stockpile status sentence with a tone is a RowStatus (shape + word)",
   /data-stock-status=\{status\.tone\}><RowStatus tone=\{status\.tone\} word=\{status\.text\} \/>/.test(html), sp.slice(0, 200));
ok("...and no stockpile tone is a bare coloured sentence any more",
   !/status\.tone === "bad" \? "var\(--bad-text\)"/.test(html));
ok("\"No capacity recorded\" (no tone) stays plain muted words", /data-stock-status="none" style=\{\{ color: "var\(--muted\)" \}\}>\{status\.text\}/.test(html));
const sw = html.slice(html.indexOf("function SheetWordsNote("), html.indexOf("function SheetWordsNote(") + 900);
ok("🔴 'No reason or diversions typed' carries the warning diamond (warn-line, words in the first span)",
   /className="text-xs warn-line sheet-words"/.test(sw) && /\n\s*<span>\{words\}<\/span>\{canEdit/.test(sw), sw.slice(0, 300));
ok("the diamond rule reaches .warn-line's first span", /\.warn-line>span:first-child::before\{content:""/.test(html));
ok("the route sheet note keeps its words, attribute and Add button",
   /data-sheet-words-missing=\{route\.id\}/.test(sw) && /data-sheet-words-add=\{route\.id\}/.test(sw));
const cr = html.slice(html.indexOf("data-carbon-result"), html.indexOf("data-carbon-result") + 600);
ok("🔴 the Carbon planner's result sentence, when carbon moves, is a RowStatus (a dot less, a square more)",
   /<RowStatus tone=\{A\.delta_t < 0 \? "ok" : "bad"\} word=\{resultWords\} \/>/.test(html), cr.slice(0, 200));
ok("...and 'No change from the approved plan' stays plain", /data-carbon-result="none">\{resultWords\}/.test(html));
ok("a status sentence keeps its 14 px", /\.st-sent \.row-st\{font-size:14px;white-space:normal;\}/.test(html));

// ---- 3. a switched-off secondary button ----
ok("🔴 a disabled .btn-sec fades as a disabled .btn-pri does", /\.btn-sec:disabled\{opacity:\.5;\}/.test(html));
ok("...and takes no hover tint", /\.btn-sec:disabled:hover\{background:var\(--surface\);\}/.test(html));
ok(".btn-pri's own disabled rule is unchanged", /\.btn-pri:disabled\{opacity:\.5;\}/.test(html));
ok("the Route sheet (drivers) button is still disabled with no route picked",
   /disabled=\{busy \|\| !routeId\}[^\n]*\n\s*\{busy \? "Making…" : "Route sheet \(drivers\)"\}/.test(html));

// ---- not T32's: the worded menus' grey (T19) is untouched ----
ok("the worded menus' summary grey is not touched here (T19)", /\.row-menu summary\{[^}]*color:var\(--muted\);/.test(html));

console.log(`ui_fix_look_faults.js: ${pass} passed, ${fail.length} failed`);
if (fail.length) { fail.forEach(f => console.log("  FAIL: " + f)); process.exit(1); }
