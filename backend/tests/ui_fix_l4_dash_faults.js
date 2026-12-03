/*
 * ui_fix_l4_dash_faults.js — 2 Dec 2026, branch claude/l4-dashboard-faults (the L4 critique's group G3, task T19; John's
 * "Yes, as recommended" to notes\l4-group-g3-mockup-1130, cards #g3-dash-1 to #g3-dash-11, 30 Nov 2026).
 *
 *   1  the road-limit status says "Checking road limits…" while its read is out; Gate arrivals draws at once
 *   2  Delivered to date on one dated basis (parse_frontend, dom_frontend)
 *   3  the big screen's shortfall in tonnes, with its unit
 *   4  the concerns rate counted to the cut (parse_frontend)
 *   5  figures in ink (parse_frontend, test_h1_uk)
 *   6  the abnormal-loads over-limit count says its window
 *   7  phone: no Carbon planner button (parse_frontend, ui_fix_carbon_tap)
 *   8  the stockpile chart: the year on the axis, "capacity" at the line's left end
 *   9  worded menu buttons in ink
 *  10  one fold marker; this month marked on Cost over time (ui_fix_dash_order)
 *  11  the carbon target's four figures on one baseline
 *   Source checks, plus the pure axis-word helper run in a sandbox. Its own file (BUILD.md rule 3).
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra ? "  " + extra : "")); };

const ROOT = path.resolve(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8").replace(/\r\n?/g, "\n");
const at = (s) => html.indexOf(s);
const fnBody = (name, len) => html.slice(at(name), at(name) + (len || 6000));

// ---- 1. the limits read and Gate arrivals' first read
ok("⭐ 1: the movements figure's second line reads 'Checking road limits…' while the limits read is out (planner and admin only, not on the big screen, not after an error)",
   html.includes("const dcLimWait = canApprove && !wall && !initialLimits && !tlErr && !(tl && (tl._q === \"initial\" || tl._q === tlQ));")
   && html.includes('st={dcLim} lines={[dcLimWait ? <span data-dash-lim-wait="1">Checking road limits…</span> : dcLim && dcLim.line, countPV'));
ok("🔴 1: while waiting the figure has NO status shape (st stays dcLim, null until the read lands) and its edge stays ink",
   html.includes("st={dcLim} lines={[dcLimWait") && !/st=\{dcLimWait/.test(html));
const ga = fnBody("function GateArrivalsPanel(", 3000);
ok("⭐ 1: Gate arrivals' first read out: a 'loading' section with the title, the Month box and one loading line",
   ga.includes('data-gate-arrivals="loading"') && ga.includes("`Loading ${monthLabelAbs(month, startYear)}'s gate arrivals…`")
   && ga.indexOf('aria-label="Month"') < ga.indexOf("const gates = ga.gates || [];") && ga.includes('className="ga-first-line" role="status"'));
ok("...the error state is unchanged ('The gate arrivals did not load.')",
   ga.includes('<div className="ct-strip ga-strip" data-gate-arrivals="error" data-guide="dash-gates"><span className="ct-line">The gate arrivals did not load.</span></div>'));

// ---- 3. the big screen's shortfall
ok("⭐ 3: the big screen's Today reads the shortfall in tonnes (laShortT: the server's shortfall_t) and prints ' t short'",
   html.includes("${laShortT(acct) > 0.5 ? ` · ${grp(Math.round(laShortT(acct)))} t short` : \"\"}") && !html.includes("${acct.shortfall ? ` · ${grp(acct.shortfall)} short` : \"\"}"));
ok("...with sites picked the cut account carries shortfall_t, summed in tonnes (remaining_short_t), never t and m³ together",
   html.includes("shortfall_t: rs.reduce((s, r) => s + (+(r.remaining_short_t != null ? r.remaining_short_t : r.remaining_short) || 0), 0)"));

// ---- 6. abnormal loads
ok("⭐ 6: the over-limit count names its own window ('· whole programme'), the flag word stays",
   html.includes('<span data-al-window="programme"><b>{s.road_limit}</b> over a signed limit · whole programme <RowStatus word="AIL road limit" tone="bad" /></span>'));

// ---- 8. the stockpile chart
const sb = fnBody('const capLine = { id: "capLine"', 4500);
ok("⭐ 8: 'capacity' is drawn at the line's LEFT end (textAlign left at the chart's left edge), never at the right over the points",
   sb.includes('ctx.textAlign = "left";\n    ctx.fillText("capacity", a.left + 4, p100 - 4);') && !html.includes('ctx.fillText("capacity", a.right, p100 - 4);'));
ok("...the axis's ticks are picked by the page (autoSkip off) and their words come from stockAxisWords",
   sb.includes("ticks: { font: { size: fs }, autoSkip: false, maxRotation: 0, callback: (v, i) => stockTicks[i] }")
   && sb.includes("const stockTicks = stockAxisWords(cols.map(c => c.from), tickStep);"));
const helper = html.slice(at("function stockAxisWords("), at("const stockWeekWord = ") + 200);
const box = { MONTHS: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] };
vm.createContext(box);
vm.runInContext(helper.replace("const stockWeekWord", "var stockWeekWord") + "\nthis.f = stockAxisWords;", box);
const weeks = []; for (let d = new Date(Date.UTC(2026, 4, 4)); d < new Date(Date.UTC(2027, 4, 24)); d = new Date(d.getTime() + 7 * 864e5)) weeks.push(d.toISOString().slice(0, 10));
const w6 = box.f(weeks, 6), shown = w6.filter(Boolean);
ok("⭐ 8: across a year the first tick shown carries the year ('4 May '26') and so does the first shown in the new year; the rest do not",
   shown[0] === "4 May '26" && shown.filter(x => /'\d\d$/.test(x)).length === 2 && shown.some(x => /^\d+ Jan '27$/.test(x)), JSON.stringify(shown));
ok("...only every step-th week is drawn (the others are empty words)", w6.every((x, i) => (i % 6 === 0) === (x !== "")));
const one = box.f(["2026-05-04", "2026-05-11", "2026-05-18"], 1);
ok("...a range inside one year names no year", JSON.stringify(one) === JSON.stringify(["4 May", "11 May", "18 May"]), JSON.stringify(one));

// ---- 9. worded menu buttons
ok("⭐ 9: a worded menu button (a .btn-sec summary) is ink; the caption grey stays on the row menu's own summary",
   html.includes(".row-menu summary.btn-sec{color:var(--ink);}") && /\.row-menu summary\{[^}]*color:var\(--muted\);/.test(html)
   && at(".row-menu summary.btn-sec{color:var(--ink);}") > at(".row-menu summary{"));

// ---- 10. fold markers
ok("⭐ 10: Gate arrivals' and the carbon target's folds take the page's '›' marker, turned when open, Chrome's own triangle hidden",
   html.includes('.ga-more>summary::before,.ct-more>summary::before{content:"›";') && html.includes(".ga-more>summary::-webkit-details-marker,.ct-more>summary::-webkit-details-marker{display:none;}")
   && html.includes(".ga-more>summary,.ct-more>summary{list-style:none;") && html.includes(".ga-more[open]>summary::before,.ct-more[open]>summary::before{transform:rotate(90deg);}"));

// ---- 11. the carbon target's figures on one baseline
ok("⭐ 11: each carbon target figure is a four-row subgrid (label, figure, status, line), so a wrapped label pushes its whole row",
   html.includes(".ct-figs>.ct-fig{display:grid;grid-row:span 4;grid-template-rows:subgrid;row-gap:0;align-content:start;}"));

console.log(`ui_fix_l4_dash_faults.js: ${pass} passed, ${fail.length} failed`);
if (fail.length) { fail.forEach(f => console.log("  FAIL: " + f)); process.exit(1); }
