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
// NARROWED 30 Nov 2026 (S3 review): the new style is a whole one (diff: false), so style.load fires and the layers are made again
ok("⭐ CM: the map follows a change of look: it listens on THEME.subs, re-styles whole (diff: false), makes its layers on every style.load, lets go on unmount",
   cm.includes("THEME.subs.add(onLook);") && cm.includes("m.setStyle(want, { diff: false })") && cm.includes('m.on("style.load", () => {')
   && cm.includes('if(m.getSource("la-routes")) return;') && cm.includes("THEME.subs.delete(onLook);") && !cm.includes('m.on("load", () => {'));
// REVERSED 30 Nov 2026 (S3 review): one map-wide handler, not a mousemove / mouseleave pair a layer (the pair made the box
// blink off between the hollow leg's inside and its edge)
ok("⭐ CM: the hover box is hooked once (a style change does not pile handlers up), the hollow leg's edges (the casing layer) answer too",
   cm.includes("if(!hooked){") && cm.includes("hooked = true;")
   && cm.includes('const HOVER = ["la-routes", "la-routes-casing", "la-back", "la-faded"];'));
ok("⭐ CM: ONE hover handler for the map, asking which of our lines lie under the pointer; no per-layer mouseleave to take the box away",
   (cm.match(/m\.on\("mousemove", \(e\) => \{/g) || []).length === 1 && cm.includes("m.queryRenderedFeatures(e.point, { layers: ids })[0]")
   && !/m\.on\("mouseleave", id/.test(cm) && !/m\.on\("mousemove", id/.test(cm) && cm.includes('m.on("mouseout", off);'));
// the handler itself, on a stand-in map: the box stays while the pointer goes from the inside (la-back) to the edge (casing)
{
  const body = cm.slice(cm.indexOf("const HOVER = ["), cm.indexOf('m.on("mouseout", off);') + 'm.on("mouseout", off);'.length);
  const hits = { in: ["la-back", "la-routes-casing"], edge: ["la-routes-casing"], out: [] };
  const log = []; let open = false, move = null, outFn = null;
  const popup = { setLngLat() { return this; }, setHTML() { return this; }, addTo() { open = true; log.push("add"); return this; }, remove() { open = false; log.push("remove"); } };
  const canvas = { style: {} };
  const m = { getLayer: () => true, getCanvas: () => canvas,
    queryRenderedFeatures: (p) => hits[p].map(id => ({ layer: { id }, properties: { label: "R" } })),
    on: (ev, fn) => { if (ev === "mousemove") move = fn; if (ev === "mouseout") outFn = fn; } };
  const run = TRY(() => { new Function("m", "popup", body)(m, popup); return true; });
  const seen = [];
  if (run && move) for (const p of ["in", "edge", "in", "edge"]) { move({ point: p, lngLat: [0, 0] }); seen.push(open); }
  ok("⭐ CM: on a stand-in map the box stays open from the hollow leg's inside to its edge and back, and goes when the pointer leaves",
     run && seen.join() === "true,true,true,true" && !log.includes("remove") && TRY(() => { move({ point: "out", lngLat: [0, 0] }); return !open && canvas.style.cursor === ""; }), log.join());
}
ok("⭐ CM: the map of today sends its day (the way back's rails, and rails only on a day a closure is in force); the week map none",
   cm.includes('${today ? `&day=${encodeURIComponent(today)}` : ""}') && cm.includes("}, [idKey, bucket, tick, today]);"));
ok("⭐ CM: the key samples' sizes and the hollow leg's edge strength are the table's, not typed in the page",
   html.includes(".cm-k-out{height:var(--rl-commit-map-loaded-leg-key-height);") && html.includes(".cm-k-back{height:var(--rl-commit-map-empty-leg-key-height);")
   && html.includes("border:var(--rl-commit-map-empty-leg-key-edge) solid") && html.includes(".cm-k-faded{height:var(--rl-commit-map-later-this-week-key-height);")
   && html.includes(".cm-k-way{height:var(--rl-commit-map-way-round-key-height);") && html.includes("height:var(--rl-commit-map-way-round-key-inset-height);")
   && !/\.cm-k-(out|back|faded|way)\{height:\d/.test(html) && !/0 0 0 1\.25px/.test(html)
   && html.includes('"back", CB.opacity, CO.casing_opacity') && TRY(() => C.empty_leg.opacity === 1 && C.empty_leg.key_height === 5 && C.empty_leg.key_edge === 1.4)
   && /--rl-commit-map-empty-leg-key-height:5px;/.test(html));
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
   // NARROWED 30 Nov 2026 (S3 review): the sizes are the table's now (checked below), so the start of each rule only
   html.includes(".cm-k-back{height:var(--rl-commit-map-empty-leg-key-height);box-sizing:border-box;") && html.includes(".cm-k-way{height:var(--rl-commit-map-way-round-key-height);")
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
// NARROWED 30 Nov 2026 (S3 review): the sample's width is the table's key_width (it was typed 2px)
ok("⭐ SIM: the key has a Route row, sampled in the grey at the table's width", sim.includes('["sim-line sim-line-route", "Route"]')
   && html.includes(".sim-line-route{border-top:var(--rl-simulation-map-simulation-route-key-width) solid var(--rl-simulation-map-simulation-route-color);}")
   && /--rl-simulation-map-simulation-route-key-width:2px;/.test(html));
ok("⭐ SIM: every key sample's width is the table's (route end, haul road, busy-hours road), none typed",
   html.includes(".sim-line-end{border-top:var(--rl-simulation-map-simulation-route-end-key-width) dashed")
   && html.includes(".sim-line-haul{border-top:var(--rl-simulation-map-haul-stretch-key-width) dashed")
   && html.includes(".sim-line-busy{border-top:var(--rl-simulation-map-peak-hours-road-key-width) solid")
   && !/\.sim-line-(route|end|haul|busy)\{border-top:\d/.test(html));
ok("⭐ SIM: the unused SIM_ROUTE_LINE is gone (simRouteLine reads the table on both grounds)", !html.includes("SIM_ROUTE_LINE")
   && html.includes("const simRouteLine = (dark) => dark ? RLS_S.simulation_route.color_dark : RLS_S.simulation_route.color;"));
ok("SIM: a concrete mixer keeps its own colour", sim.includes('"pour", tok("--sim-mixer", "#E8590C")'));
ok("SIM: a waiting lorry stays white inside its red ring on both grounds, as the key draws it", sim.includes('"held", LY.held, "wait", "#FFFFFF",')
   && html.includes(".sim-dot-wait{background:#FFFFFF;border:2px solid #DC2626;}"));

console.log(`ui_fix_lines_language_small.js: ${pass} passed, ${fail.length} failed`);
fail.forEach(f => console.log("  FAIL: " + f));
process.exit(fail.length ? 1 : 0);
