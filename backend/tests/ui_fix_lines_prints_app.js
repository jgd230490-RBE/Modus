/* ui_fix_lines_prints_app.js — 26 Nov 2026, branch claude/lines-prints-app (the staff and printed maps' route lines, task A;
 * John's "Yes, as recommended" to Q1 to Q9 of notes\map-lines-prints-mockup-1125, cards 1 and 2; the brief
 * notes\map-lines-prints-build-1126\README.md). The app's own small maps follow the public map's ink and grey:
 *   Q1  CommitMap (the Dashboard's "Today on the map" and the Look-ahead's "This week's movements"): out (loaded) ink
 *       #3A3C41, back (empty) grey #8E9197; on a dark ground the Routes page's Dark pair #D4D6DA / #9A9DA3 on its dark casing;
 *   Q2  "later this week" the line grey #C6C8CC at 0.9 (on a dark ground the Routes page's dark quiet grey #7D8087);
 *   Q3  the Simulation's route lines (sim-routes, sim-busy-main) the public map's quiet grey #A9ABB0; the lorry marks and
 *       the dashed route-end line unchanged.
 *   The user guide's two sentences on these maps name the new colours; the export sentence is task B's and is left alone.
 * Source checks and the pair worked out by the page's own cmLegs. Not covered here: pixels on a real map (the session note's
 * Chrome pictures, notes\session-1126-lines-prints-app.md).
 * Every check marked ⭐ fails on the files before this branch. To see that:
 *   node backend/tests/ui_fix_lines_prints_app.js <folder holding main's frontend/index.html and frontend/help/index.html>
 */
const fs = require("fs");
const path = require("path");
const RLS = require("./lib/route_line_styles").install();   // 27 Nov 2026: the route-line table's copy (RLS_R, RLS_C, RLS_S)
const RC = RLS.commit_map, RR = RLS.routes_map, RS = RLS.simulation_map;

let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra !== undefined ? "  → " + String(extra).slice(0, 500) : "")); };
const TRY = (f) => { try { return f(); } catch (e) { return false; } };

const ROOT = process.argv[2] || path.join(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8").replace(/\r\n/g, "\n");
const guide = fs.readFileSync(path.join(ROOT, "frontend", "help", "index.html"), "utf8").replace(/\r\n/g, "\n");
const noComments = (s) => s.split("\n").map(l => l.replace(/(^|[^:"'])\/\/.*$/, "$1")).join("\n");
const cmSrc = noComments(html.slice(html.indexOf("function CommitMap({"), html.indexOf("function commitMapFigs(")));
const simSrc = noComments(html.slice(html.indexOf('m.on("style.load", () => {\n      if(m.getSource("sim-routes")) return;'), html.indexOf('m.addLayer({ id: "sim-haul",')));

// ---- Q1, Q2: the week maps' constants and the pair a ground gets ----
// NARROWED 27 Nov 2026 (claude/route-line-spec): the values are the route-line table's (RLS_C, RLS_R, RLS_S: the page's copy
// of backend/route_line_styles.py); today's values stay pinned as literals and the page must read them from the copy
// REVERSED 28 Nov 2026 (S3, claude/lines-language-small; John's "Yes, as recommended" to notes\lines-language-small-mockup-1128):
// the week maps' legs are the route blue (out full, back hollow), no longer ink and grey
ok("⭐ Q1 (S3): CM_OUT and CM_BACK are the route blue #0051C4, the back leg hollow (was ink #3A3C41 and grey #8E9197; before that green and amber)",
   html.includes('const CM_OUT = RLS_C.loaded_leg.color, CM_BACK = RLS_C.empty_leg.color') && RC.loaded_leg.color === "#0051C4" && RC.empty_leg.color === "#0051C4"
   && RC.empty_leg.hollow === "#ffffff" && RC.loaded_leg.color !== "#3A3C41"
   && !/const CM_OUT = "#059669"/.test(html) && !/CM_BACK = "#f59e0b"/.test(html));
// REVERSED 28 Nov 2026 (S3, claude/lines-language-small; John's "Yes, as recommended" to notes\lines-language-small-mockup-1128):
// "later this week" is the ONE grey at full strength (S3 Q5), no longer the paler line grey at 0.9
ok("⭐ Q2 (S3 Q5): \"later this week\" is the one grey #7B7E85 at full strength, 2 px (was #C6C8CC at 0.9)",
   html.includes('CM_FADED = RLS_C.later_this_week.color, CM_FADED_OPACITY = RLS_C.later_this_week.opacity;')
   && RC.later_this_week.color === "#7B7E85" && RC.later_this_week.opacity === 1 && RC.later_this_week.width === 2
   && cmSrc.includes('"line-color": L.faded, "line-width": RLS_C.later_this_week.width, "line-opacity": CM_FADED_OPACITY')
   && !cmSrc.includes('"line-opacity": 0.55'));
// the page's own cmLegs, run with the Routes page's Dark constants as the page defines them
const pick = (re) => { const m = html.match(re); return m ? m[0] : ""; };
const legsFn = TRY(() => new Function("RLS_C",
  pick(/const LEG_OUT_DARK = [^\n]*;/) + "\n" + pick(/const CM_OUT = [^\n]*;/) + "\n" + pick(/const CM_FADED_DARK = [^\n]*;/) + "\n"
  + pick(/function cmLegs\(dark\)\{[\s\S]*?\n\}/) + "\nreturn cmLegs;")(RC));
const light = TRY(() => legsFn(false)), dark = TRY(() => legsFn(true));
// REVERSED 28 Nov 2026 (S3, claude/lines-language-small; John's "Yes, as recommended" to notes\lines-language-small-mockup-1128):
// cmLegs reads the week map's OWN values; on Dark the Dark route blue #B0CDFF (Q1) on a dark edge, not the Routes page's ink
ok("⭐ Q1, Q2 (S3): cmLegs(light) = the route blue out and back, white inside the hollow leg, the one grey for the week, a white casing, the amber",
   light && light.out === "#0051C4" && light.back === "#0051C4" && light.hollow === "#ffffff" && light.faded === "#7B7E85" && light.edge === "#ffffff" && light.way === "#D97706", JSON.stringify(light));
ok("⭐ Q1 (S3): cmLegs(dark) = the Dark route blue #B0CDFF on the dark edge #1F2024, the dark inside the hollow leg, the Dark grey #8A8D93, the Dark amber",
   dark && dark.out === "#B0CDFF" && dark.back === "#B0CDFF" && dark.hollow === "#1F2024" && dark.faded === "#8A8D93" && dark.edge === "#1F2024" && dark.way === "#FBBF24", JSON.stringify(dark));
ok("Q1 (S3): the Dark pair is the week map's own (the table's commit_map *_dark), no longer the Routes page's LEG_*_DARK",
   !/return dark \? \{ out: LEG_OUT_DARK, back: LEG_BACK_DARK, faded: CM_FADED_DARK/.test(html) && /function cmLegs\(dark\)\{[\s\S]*?O\.color_dark[\s\S]*?\n\}/.test(html)
   // the Routes page's own pair is untouched (S2's to change)
   && html.includes('const LEG_OUT_DARK = RLS_R.loaded_leg.color_dark, LEG_BACK_DARK = RLS_R.empty_leg.color_dark, LEG_CASE = RLS_R.loaded_leg.casing, LEG_CASE_DARK = RLS_R.loaded_leg.casing_dark;')
   && RR.loaded_leg.color_dark === "#D4D6DA" && RR.empty_leg.color_dark === "#9A9DA3"
   && RC.loaded_leg.color_dark === "#B0CDFF" && RC.empty_leg.color_dark === "#B0CDFF");
// REVERSED 28 Nov 2026 (S3, claude/lines-language-small; John's "Yes, as recommended" to notes\lines-language-small-mockup-1128):
// the map follows a change of look (Q6): its layers are made on every style.load for the ground of that style
ok("⭐ Q1 (S3 Q6): every CommitMap line layer reads its colour from the pair for the ground of the style it is drawn on (no green, amber or #9CA3AF left in it)",
   cmSrc.includes("const [cmDark, setCmDark] = useState(() => mapGroundDark(lookMapStyle()));") && cmSrc.includes("style: lookMapStyle(),")
   && cmSrc.includes("const dk = mapGroundDark(styleNow), L = cmLegs(dk);") && cmSrc.includes('m.on("style.load", () => {')
   && ['"line-color": L.out', '"line-color": L.hollow', '"line-color": L.faded', '["match", ["get", "kind"], "back", L.back, L.edge]', '"line-color": L.way'].every(w => cmSrc.includes(w))
   && !/#059669|#f59e0b|#9CA3AF/i.test(cmSrc));
// REVERSED 28 Nov 2026 (S3, claude/lines-language-small; John's "Yes, as recommended" to notes\lines-language-small-mockup-1128):
// the back leg is hollow: 4.6 px of blue with 1.8 px of the ground inside, no white casing of its own; out keeps 4 on 6.5
ok("Q1 (S3): the legs' widths and their side of the road (out 4 px on a 6.5 px white casing; back hollow 4.6 / 1.8; OFF to the left)",
   cmSrc.includes('"line-color": L.out, "line-width": CO.width, "line-offset": OFF') && cmSrc.includes('"line-color": L.hollow, "line-width": CB.hollow_width, "line-offset": OFF')
   && cmSrc.includes('"line-width": ["match", ["get", "kind"], "back", CB.width, CO.casing_width]')
   && cmSrc.includes("const OFF = RLS_C.loaded_leg.offset;") && cmSrc.includes("const CO = RLS_C.loaded_leg, CB = RLS_C.empty_leg, CW = RLS_C.way_round;")
   && RC.loaded_leg.width === 4 && RC.empty_leg.width === 4.6 && RC.empty_leg.hollow_width === 1.8 && RC.loaded_leg.casing_width === 6.5 && !("casing_width" in RC.empty_leg)
   && RC.loaded_leg.casing_opacity === 0.9 && JSON.stringify(RC.loaded_leg.offset) === JSON.stringify(["interpolate", ["linear"], ["zoom"], 8, -1.5, 12, -4]));

// ---- the key ----
// REVERSED 28 Nov 2026 (S3, claude/lines-language-small; John's "Yes, as recommended" to notes\lines-language-small-mockup-1128):
// the key's swatches in the route blue (full, hollow), the one grey and the amber rails; on Dark the week map's own Dark values
ok("⭐ Q1, Q2 (S3): the key's swatches: the route blue full out and hollow back, the one grey for later this week",
   // NARROWED 30 Nov 2026 (S3 review): the swatches' sizes are the table's custom properties (4, 5 with a 1.4 edge, 2 px)
   html.includes(".cm-k-out{height:var(--rl-commit-map-loaded-leg-key-height);background:var(--rl-commit-map-loaded-leg-color);} .cm-k-back{height:var(--rl-commit-map-empty-leg-key-height);box-sizing:border-box;background:var(--rl-commit-map-empty-leg-hollow);border:var(--rl-commit-map-empty-leg-key-edge) solid var(--rl-commit-map-empty-leg-color);} .cm-k-faded{height:var(--rl-commit-map-later-this-week-key-height);background:var(--rl-commit-map-later-this-week-color);}")
   && ["--rl-commit-map-loaded-leg-key-height:4px;", "--rl-commit-map-empty-leg-key-height:5px;", "--rl-commit-map-empty-leg-key-edge:1.4px;", "--rl-commit-map-later-this-week-key-height:2px;"].every(w => html.includes(w))
   && ["--rl-commit-map-loaded-leg-color:#0051C4;", "--rl-commit-map-empty-leg-color:#0051C4;", "--rl-commit-map-later-this-week-color:#7B7E85;"].every(w => html.includes(w)));
ok("⭐ Q1 (S3 Q6): on a dark ground the key follows the map, which follows the look (data-cm-dark from the style drawn; the week map's own Dark values in the CSS)",
   cmSrc.includes('data-cm-dark={cmDark ? "1" : "0"}') && cmSrc.includes("setCmDark(dk);")
   && html.includes('.cm-key[data-cm-dark="1"] .cm-k-out{background:var(--rl-commit-map-loaded-leg-color-dark);}')
   && !html.includes('.cm-key[data-cm-dark="1"] .cm-k-out{background:var(--rl-routes-map-loaded-leg-color-dark);}')
   && ["--rl-commit-map-loaded-leg-color-dark:#B0CDFF;", "--rl-commit-map-empty-leg-color-dark:#B0CDFF;", "--rl-commit-map-later-this-week-color-dark:#8A8D93;"].every(w => html.includes(w)));
ok("Q1: the key's words are unchanged (Today, out (loaded) / Today, back (empty) / Later this week / Out (loaded))",
   ["Today, out (loaded)", "Today, back (empty)", "Later this week", '"Out (loaded)"', "Gate (zoom in)"].every(w => cmSrc.includes(w)));

// ---- Q3: the Simulation ----
// REVERSED 28 Nov 2026 (S3, claude/lines-language-small; John's "Yes, as recommended" to notes\lines-language-small-mockup-1128):
// the Simulation's routes, busy-hours main road and route end are the ONE grey at full strength, under the road names (Q14)
ok("⭐ Q3 (S3 Q14): the Simulation's route lines and the busy-hours road's main road are the one grey #7B7E85 at full strength, under the basemap's names (was the quiet grey #A9ABB0 at 0.75, over them)",
   html.includes("const simRouteLine = (dark) => dark ? RLS_S.simulation_route.color_dark : RLS_S.simulation_route.color;") && RS.simulation_route.color === "#7B7E85"
   && simSrc.includes('m.addLayer({ id: "sim-routes", type: "line", source: "sim-routes", paint: { "line-color": grey, "line-width": SR.width, "line-opacity": SR.opacity } }, under);')
   && /id: "sim-busy-main"[^\n]*"line-color": grey, "line-width": SB\.main_width, "line-opacity": SR\.opacity \} \}, under\);/.test(simSrc)
   && RS.simulation_route.width === 2 && RS.simulation_route.opacity === 1 && RS.peak_hours_road.main_width === 2);
ok("Q3 (S3): the dashed route-end line is the one grey too (was the slate #94A3B8), its Dark its own",
   simSrc.includes('m.addLayer({ id: "sim-ends", type: "line", source: "sim-ends", paint: { "line-color": dk ? SR.end_dark : SR.end, "line-width": SR.end_width, "line-dasharray": SR.end_dash } }, under);')
   && RS.simulation_route.end === "#7B7E85" && RS.simulation_route.end_dark === "#8A8D93" && RS.simulation_route.end_width === 1 && JSON.stringify(RS.simulation_route.end_dash) === "[2,2]"
   // NARROWED 30 Nov 2026 (S3 review): the sample's width is the table's end_key_width (1.5 px)
   && html.includes(".sim-line-end{border-top:var(--rl-simulation-map-simulation-route-end-key-width) dashed var(--rl-simulation-map-simulation-route-end);}")
   && html.includes("--rl-simulation-map-simulation-route-end-key-width:1.5px;") && !html.includes("--rl-simulation-map-simulation-route-end:#94A3B8;"));

// ---- the user guide ----
// REVERSED 28 Nov 2026 (S3, claude/lines-language-small; John's "Yes, as recommended" to notes\lines-language-small-mockup-1128):
// the guide's two sentences name the blue, full and hollow, the grey for the week and the amber rails
ok("⭐ guide (S3): Today on the map says a full blue line out, a hollow one back, the week thinner in grey, amber rails on a way round",
   guide.includes("out (loaded) a full blue line and back (empty) a hollow blue one, each on the left of its own direction, with today's load on a tag; lines later this week thinner, in grey; where a route runs on a way round a closure, thin amber rails along it.")
   && !guide.includes("out (loaded) in dark grey and back (empty) in light grey, each on the left of its own direction"));
ok("⭐ guide (S3): the Look-ahead's week map says a full blue line (not dark grey)",
   guide.includes("draws this week's lines, out (loaded) a full blue line, with the week's load on a tag; where a route runs on a way round a closure, thin amber rails along it.")
   && !guide.includes("draws this week's lines, out (loaded) in dark grey"));
ok("guide: the same words as 9.2's Routes map for the pair (dark grey / light grey)",
   guide.includes("out (laden) in dark grey and back (empty) in light grey"));

console.log(`ui_fix_lines_prints_app.js: ${pass} passed, ${fail.length} failed`);
fail.forEach(f => console.log("  FAIL: " + f));
process.exit(fail.length ? 1 : 0);
