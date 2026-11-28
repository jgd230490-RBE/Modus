/* ui_fix_lines_language_small.js — 28 Nov 2026, branch claude/lines-language-small (S3 of the route lines build,
 * notes\route-lines-build-1126\README.md §7; John's "Yes, as recommended" to Q1 to Q14 of
 * notes\lines-language-small-mockup-1128\index.html). The small app maps in the route-line language:
 *   CommitMap (the Dashboard's "Today on the map", the Look-ahead's week map): out a FULL line and back a HOLLOW one in the
 *   route blue (Dark #B0CDFF), "later this week" the one grey, the way round's thin amber rails from the server's route
 *   pieces with a key row only while drawn, and the map follows a change of look (basemap, Dark values, key);
 *   SimMap: its route lines in the one grey at full strength UNDER the basemap's names, the busy-hours road grey with no
 *   glow, the lorries in the route blue (Dark #699AEE), a "Route" key row.
 * Source checks and the page's own cmLegs. Not covered here: pixels on a real map (the build's real before / after
 * pictures, notes\lines-language-small-mockup-1128\built\), a real style switch in Chrome (seen there, not here).
 * Every check marked ⭐ fails on main 67e41a3. To see that:
 *   node backend/tests/ui_fix_lines_language_small.js <folder holding main's frontend/index.html>
 */
const fs = require("fs");
const path = require("path");

let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra !== undefined ? "  → " + String(extra).slice(0, 400) : "")); };
const TRY = (f) => { try { return f(); } catch (e) { return false; } };

const ROOT = process.argv[2] || path.join(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8").replace(/\r\n/g, "\n");
const noComments = (s) => s.split("\n").map(l => l.replace(/(^|[^:"'])\/\/.*$/, "$1")).join("\n");
const cm = noComments(html.slice(html.indexOf("function CommitMap({"), html.indexOf("function commitMapFigs(")));
const simStart = html.indexOf("function SimMap({");
const sim = noComments(html.slice(simStart, html.indexOf("function CommitMap({")));
const data = TRY(() => JSON.parse(html.match(/var ROUTE_LINE_STYLES = (\{.*\});\n/)[1])) || {};
const C = data.commit_map || {}, S = data.simulation_map || {};

// ---- the week map ----
ok("⭐ CM: out full and back hollow in the route blue #0051C4, Dark #B0CDFF; white (Dark #1F2024) inside the hollow leg",
   TRY(() => C.loaded_leg.color === "#0051C4" && C.loaded_leg.color_dark === "#B0CDFF" && C.empty_leg.color === "#0051C4"
       && C.empty_leg.color_dark === "#B0CDFF" && C.empty_leg.hollow === "#ffffff" && C.empty_leg.hollow_dark === "#1F2024"
       && C.empty_leg.width > C.empty_leg.hollow_width));
ok("⭐ CM: later this week is the one grey #7B7E85 (Dark #8A8D93) at full strength", TRY(() => C.later_this_week.color === "#7B7E85"
   && C.later_this_week.color_dark === "#8A8D93" && C.later_this_week.opacity === 1));
ok("⭐ CM: the way round's amber #D97706 (Dark #FBBF24), thin, square ends", TRY(() => C.way_round.color === "#D97706"
   && C.way_round.color_dark === "#FBBF24" && C.way_round.width === 9 && C.way_round.width_back === 7.4 && C.way_round.cap === "butt"));
const pick = (re) => { const m = html.match(re); return m ? m[0] : ""; };
const legs = TRY(() => new Function("RLS_C", pick(/function cmLegs\(dark\)\{[\s\S]*?\n\}/) + "\nreturn cmLegs;")(C));
ok("⭐ CM: cmLegs reads the week map's own values on both grounds (not the Routes page's Dark ink)",
   TRY(() => legs(false).out === "#0051C4" && legs(true).out === "#B0CDFF" && legs(true).edge === "#1F2024" && legs(true).way === "#FBBF24")
   && !/LEG_OUT_DARK/.test(pick(/function cmLegs\(dark\)\{[\s\S]*?\n\}/)));
ok("⭐ CM: the map follows a change of look: it listens on THEME.subs, re-styles, makes its layers on every style.load, lets go on unmount",
   cm.includes("THEME.subs.add(onLook);") && cm.includes("m.setStyle(want)") && cm.includes('m.on("style.load", () => {')
   && cm.includes('if(m.getSource("la-routes")) return;') && cm.includes("THEME.subs.delete(onLook);") && !cm.includes('m.on("load", () => {'));
ok("⭐ CM: the hover box is hooked once (a style change does not pile handlers up), the hollow leg's edges (the casing layer) answer too",
   cm.includes("if(!hooked){") && cm.includes("hooked = true;") && (cm.match(/m\.on\("mousemove", id,/g) || []).length === 1
   && cm.includes('["la-routes", "la-routes-casing", "la-back", "la-faded"].forEach(id => {'));
ok("⭐ CM: the lines are set again on each style drawn (styleN), the camera fitted only when they change",
   cm.includes("}, [drawn, ready, styleN]);") && cm.includes("}, [drawn, ready]);") && cm.includes("setStyleN(n => n + 1);"));
ok("⭐ CM: the key's ground follows the style drawn (data-cm-dark from setCmDark)", cm.includes("setCmDark(dk);") && cm.includes('data-cm-dark={cmDark ? "1" : "0"}'));
ok("⭐ CM: a rails layer la-way under the casing, from the server's way_round / return_way_round, never on a line that waits",
   cm.includes('id: "la-way", type: "line", source: "la-way"') && cm.indexOf('id: "la-way"') < cm.indexOf('id: "la-routes-casing"')
   && cm.includes('if(fg.today) rail(r.way_round, "out");') && cm.includes('rail(r.return_way_round, "back");'));
ok("⭐ CM: the key names the way round only while a rail is drawn, in the table's words",
   cm.includes('{drawn && drawn.way.features.length > 0 && <span data-key="way"><i className="cm-k cm-k-way" aria-hidden="true" />Way round a closure</span>}')
   && TRY(() => C.way_round.key === "Way round a closure"));
ok("⭐ CM: the key's samples: hollow back, amber rails, Dark from the week map's own values",
   html.includes(".cm-k-back{height:5px;box-sizing:border-box;") && html.includes(".cm-k-way{height:9px;")
   && html.includes('.cm-key[data-cm-dark="1"] .cm-k-way{background:var(--rl-commit-map-way-round-color-dark);}'));
ok("CM: the week map draws no pick and no ring (Q8)", !/id: "(la-pick|la-ring|sel-)/.test(cm));

// ---- the Simulation ----
ok("⭐ SIM: the route, its end and its busy-hours road the one grey #7B7E85 (Dark #8A8D93) at full strength, no glow, no app token",
   TRY(() => S.simulation_route.color === "#7B7E85" && S.simulation_route.color_dark === "#8A8D93" && S.simulation_route.opacity === 1
       && S.simulation_route.end === "#7B7E85" && S.peak_hours_road.color === "#7B7E85" && !("glow_width" in S.peak_hours_road)
       && !("app_var" in S.peak_hours_road)) && !sim.includes("sim-busy-glow"));
ok("⭐ SIM: the route lines go under the basemap's first symbol layer (they were drawn over the road names)",
   sim.includes('const ul = (((m.getStyle ? m.getStyle() : null) || {}).layers || []).find(l => l.type === "symbol");')
   && ["sim-routes", "sim-busy-main", "sim-busy", "sim-ends", "sim-haul"].every(id => new RegExp('id: "' + id + '"[^\\n]*\\}, under\\);').test(sim)));
ok("⭐ SIM: the lorries carry the route blue (Dark #699AEE), laden full, empty ringed on the ground's colour; no stock blue, no slate",
   TRY(() => S.simulation_lorry.color === "#0051C4" && S.simulation_lorry.color_dark === "#699AEE" && S.simulation_lorry.empty_fill_dark === "#1F2024")
   && sim.includes('"laden", dk ? LY.color_dark : LY.color') && !/#2563EB|#475569/i.test(sim));
ok("⭐ SIM: the key has a Route row, sampled in the grey", sim.includes('["sim-line sim-line-route", "Route"]')
   && html.includes(".sim-line-route{border-top:2px solid var(--rl-simulation-map-simulation-route-color);}"));
ok("SIM: a concrete mixer keeps its own colour", sim.includes('"pour", tok("--sim-mixer", "#E8590C")'));
ok("SIM: a waiting lorry stays white inside its red ring on both grounds, as the key draws it", sim.includes('"held", LY.held, "wait", "#FFFFFF",')
   && html.includes(".sim-dot-wait{background:#FFFFFF;border:2px solid #DC2626;}"));

console.log(`ui_fix_lines_language_small.js: ${pass} passed, ${fail.length} failed`);
fail.forEach(f => console.log("  FAIL: " + f));
process.exit(fail.length ? 1 : 0);
