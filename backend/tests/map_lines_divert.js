/* map_lines_divert.js — 24 Nov 2026, the public map's route lines rethink, task B2 (claude/map-lines-diversions).
 * John's "Yes, as recommended" to notes\public-map-lines-mockup-1124 Q1 to Q13 (24 Nov 2026, about 20:27 UTC), card 5:
 * Q8 the usual road and the amber edge, Q9 busy hours with no click; the brief is notes\public-map-lines-build-1124\README.md.
 * Source checks and sandboxes of the map's own functions against a stub map; no browser (the real pictures are on the
 * mockup page under card 5, "Real · built, local copy"). The older pins this bends are narrowed where they stand
 * (parse_map.js, map_lines_static.js C10) with a dated note.
 */
const fs = require("fs");
const path = require("path");
// 27 Nov 2026 (claude/route-line-spec): the slices below read the route-line table's copy (RLSP, ROUTE_LINE_STYLES)
require("./lib/route_line_styles").install();
const ROOT = path.join(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "map", "index.html"), "utf8").replace(/\r\n?/g, "\n");
const cfg = fs.readFileSync(path.join(ROOT, "map", "config.js"), "utf8").replace(/\r\n?/g, "\n");
const help = fs.readFileSync(path.join(ROOT, "frontend", "help", "index.html"), "utf8").replace(/\r\n?/g, "\n");
const tech = fs.readFileSync(path.join(ROOT, "frontend", "help", "technical", "index.html"), "utf8").replace(/\r\n?/g, "\n");

let pass = 0; const fail = [];
function ok(label, cond, extra) {
  if (cond) { pass++; console.log("  ✓ " + label); }
  else { fail.push(label + (extra !== undefined ? "  → " + JSON.stringify(extra).slice(0, 400) : "")); console.log("  ✗ " + label); }
}
function fnSrc(name) {
  const i = html.indexOf("    function " + name + "(");
  if (i < 0) return "";
  const j = html.indexOf("\n    function ", i + 10);
  return html.slice(i, j > 0 ? j : i + 6000);
}

// the diversion block, run against a stub map that records every source push and every layer added / moved
const a = html.indexOf("const DIV_EDGE = {"), b = html.indexOf("function renderMonthFrame(m){");
const block = html.slice(a, b);
function stubMap(order) {
  const m = { sent: {}, added: [], moved: [], vis: {}, sources: {}, layers: new Set(order || ['forecast-casing', 'forecast-layer']),
    order: (order || ['forecast-casing', 'forecast-layer']).slice() };
  m.getSource = (id) => m.sources[id] || (m.sources[id] = { _data: null, setData: (d) => { m.sent[id] = (m.sent[id] || 0) + 1; m.sources[id]._data = d; } });
  m.getLayer = (id) => m.layers.has(id) ? { id } : undefined;
  m.addSource = (id, o) => { m.sources[id] = { _data: o.data, setData: (d) => { m.sent[id] = (m.sent[id] || 0) + 1; m.sources[id]._data = d; } }; };
  m.addLayer = (l, before) => { m.added.push({ l, before }); m.layers.add(l.id); const i = m.order.indexOf(before); if (i >= 0) m.order.splice(i, 0, l.id); else m.order.push(l.id); };
  m.moveLayer = (id, before) => { m.moved.push([id, before]); m.order.splice(m.order.indexOf(id), 1); const i = before ? m.order.indexOf(before) : -1; if (i >= 0) m.order.splice(i, 0, id); else m.order.push(id); };
  m.getStyle = () => ({ layers: m.order.map(id => ({ id })) });
  m.setLayoutProperty = (id, k, v) => { m.vis[id + ':' + k] = v; };
  m.setPaintProperty = () => {};
  return m;
}
const FILTER = (legs, rids) => ['all', ['==', ['get', 'is_forecast'], true], ['in', ['get', 'type'], ['literal', legs]], ['in', ['get', 'route_id'], ['literal', rids]]];
function load(env) {
  const names = Object.keys(env);
  return new Function(...names, block + "\nreturn { DIV_EDGE, DIV_USUAL, DIV_USUAL_LAYERS, divOffPieces, updateDiversionEdge, divEdgeGap, updateUsualRoad, ensureDiversionEdge, placeDiversionEdge, divOverlayPasses };")(...names.map(k => env[k]));
}
const BASE = (m, over) => Object.assign({
  map: m, DIV: { orig: new Map() }, forecastLayerFilter: () => FILTER(['Inbound Highway', 'Outbound Highway'], ['R1', 'R2']),
  FORECAST_CASING_WIDTH: 6.6, FORECAST_LINE_WIDTH: 4, COUNCIL_ROUTE_WIDTH: 2, CONFIG: { COLORS: { forecast: '#1F5FD6', brand: '#0B4EA2' } },
  renderFlowLegend: () => {}, heatMode: () => null, councilFocus: () => false, mapModeMonth: () => 16, styleReady: () => true,
  LINE_BAND_WIDTHS: [3, 4.5, 6, 8, 10], ROUTE_VOLUME_STOPS: [20, 50, 100, 200], carbonScale: () => ({ stops: [1, 2, 3, 4] }),
  rlStops: () => [20, 50, 100, 200], RL: { month: 16, cache: { 16: true } }, netDark: () => false, labelAnchor: () => undefined,
  // 28 Nov 2026 (build S1): the end bars' bearing, the plates' pictures and their font live outside the diversion block
  rlBearing: () => 0, rlPlates: () => {}, BADGE_FONT: ['Open Sans Bold'], LABEL_FONT: ['Open Sans Semibold'],
}, over || {});

// a usual road along lat 52.5 and a diversion that leaves it between lon -0.96 and -0.94 (a 0.01 deg hump, ~1.1 km)
const mainL = []; for (let i = 0; i <= 20; i++) mainL.push([-1.0 + i * 0.005, 52.5]);
const divL = mainL.map(c => [c[0], (c[0] > -0.961 && c[0] < -0.939) ? 52.51 : 52.5]);
const leg = (rid, type, coords, fc) => ({ type: 'Feature', properties: { type, route_id: rid, div_when: '1–31 Dec 2027', is_forecast: fc !== false }, geometry: { type: 'LineString', coordinates: coords } });

// ---------------------------------------------------------------------------------------------------------------
console.log("A. The usual road (card 5, Q8): the stretch a diversion leaves, under the lines, grey with crosses");
ok("A1 the code sits beside the amber edge, before renderMonthFrame", a > 0 && b > a);
// NARROWED 27 Nov 2026 (claude/route-line-spec): the values are the route-line table's (RLSP, the page's copy of
// backend/route_line_styles.py); today's values stay pinned here as literals and the page must read them from the copy
// NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED"): the usual road is the ONE grey #7B7E85 with ink crosses
ok("A2 the one grey #7B7E85 2.6 px on a 5 px white casing, an × in ink #1F2024 about every 70 px; a dark ground has its own pair",
   /core: RLSP\.usual_road\.color, casing: RLSP\.usual_road\.casing, x: RLSP\.usual_road\.x, coreDark: RLSP\.usual_road\.color_dark, casingDark: RLSP\.usual_road\.casing_dark, xDark: RLSP\.usual_road\.x_dark,/.test(block)
   && /coreW: RLSP\.usual_road\.width, casingW: RLSP\.usual_road\.casing_width, xEvery: RLSP\.usual_road\.x_every,/.test(block)
   && RLSP.usual_road.color === '#7B7E85' && RLSP.usual_road.casing === '#FFFFFF' && RLSP.usual_road.x === '#1F2024'
   && ['color_dark', 'casing_dark', 'x_dark'].every(k => /^#[0-9A-F]{6}$/.test(RLSP.usual_road[k]))
   && RLSP.usual_road.width === 2.6 && RLSP.usual_road.casing_width === 5 && RLSP.usual_road.x_every === 70);
{
  const m = stubMap(); const E = load(BASE(m, { DIV: { orig: new Map([['R1|Inbound Highway', { coords: mainL }]]) } }));
  E.updateDiversionEdge({ features: [leg('R1', 'Inbound Highway', divL)] });
  const u = E.DIV_USUAL.fc.features;
  ok("⭐ A3 the usual road is the stretch of the usual line the diversion leaves: one piece, on lat 52.5, between where it leaves and rejoins",
     u.length === 1 && u[0].geometry.coordinates.every(c => c[1] === 52.5)
     && u[0].geometry.coordinates[0][0] < -0.955 && u[0].geometry.coordinates[u[0].geometry.coordinates.length - 1][0] > -0.945, u);
  ok("A4 sent once to its own source; the same month again sends nothing", m.sent['div-usual-source'] === 1
     && (E.updateDiversionEdge({ features: [leg('R1', 'Inbound Highway', divL)] }), m.sent['div-usual-source'] === 1));
  E.updateDiversionEdge({ features: [] });
  ok("A5 a month with no diversion clears it once, and an empty month after an empty one sends nothing",
     m.sent['div-usual-source'] === 2 && E.DIV_USUAL.fc.features.length === 0
     && (E.updateDiversionEdge({ features: [] }), m.sent['div-usual-source'] === 2));
}
{
  const orig = new Map([['R1|Inbound Highway', { coords: mainL }], ['R1|Outbound Highway', { coords: mainL }], ['R3|Inbound Highway', { coords: mainL }]]);
  const m = stubMap(); const E = load(BASE(m, { DIV: { orig } }));
  E.updateDiversionEdge({ features: [leg('R1', 'Inbound Highway', divL), leg('R1', 'Outbound Highway', divL), leg('R3', 'Inbound Highway', divL)] });
  ok("⭐ A6 two legs (and a route the overlay filter leaves out) over one usual road draw it ONCE: no doubled line, no doubled crosses",
     E.DIV_USUAL.pieces.length === 3 && E.DIV_USUAL.fc.features.length === 1, E.DIV_USUAL.fc.features.length);
  const m2 = stubMap(); const E2 = load(BASE(m2, { DIV: { orig }, forecastLayerFilter: () => FILTER(['Inbound Highway', 'Outbound Highway'], ['R2']) }));
  E2.updateDiversionEdge({ features: [leg('R1', 'Inbound Highway', divL)] });
  ok("A7 it obeys the overlay filter: a route filtered out draws no usual road", E2.DIV_USUAL.fc.features.length === 0);
  const m3 = stubMap(); const E3 = load(BASE(m3, { DIV: { orig } }));
  E3.updateDiversionEdge({ features: [leg('R1', 'Inbound Highway', divL, false)] });
  ok("A8 a leg not on the month's forecast draws no usual road", E3.DIV_USUAL.fc.features.length === 0);
}
{
  const m = stubMap(); const E = load(BASE(m));
  E.ensureDiversionEdge();
  const u = m.added.filter(x => E.DIV_USUAL_LAYERS.includes(x.l.id));
  // NARROWED 28 Nov 2026 (build S1): + the bars across its ends, under the lines too; the picked route's closure plate on TOP
  const low = u.filter(x => x.l.id !== 'div-plate'), plate = u.find(x => x.l.id === 'div-plate');
  // NARROWED 30 Nov 2026 (S1, the plan session's review 5): the plate is added just under the marks (rlPlateBefore), not on top
  // REVERSED 2 Dec 2026 (S1, John: "Over the marks"): the plate is added on TOP (no before layer); raiseMarks keeps it over the marks
  ok("⭐ A9 its layers (casing, line, crosses, end bars) go UNDER the forecast casing, so every line is drawn over it; the closure plate is added on top",
     low.length === 4 && low.every(x => x.before === 'forecast-casing') && low.map(x => x.l.id).join() === 'div-usual-casing,div-usual,div-usual-x,div-usual-ends'
     // NARROWED 2 Dec 2026 (S1, John: "Yes, two lines"): its paint gains the slide's screen axes (section G)
     && !!plate && plate.before === undefined && html.includes("'text-translate-anchor': 'viewport', 'icon-translate-anchor': 'viewport' } });   // the top: raiseMarks keeps it over the marks")
     && !html.includes("rlPlateBefore"), u.map(x => [x.l.id, x.before]));
  // 28 Nov 2026 (build S1, the built picture): the diamond is a drawn picture in the way round's amber (the font drew a speck),
  // and the plate is moved to the top each time it is placed, over the basemap's names
  // NARROWED 30 Nov 2026 (S1, the plan session's review 5): no move of its own; its one place is just under the marks (A9c)
  // NARROWED 2 Dec 2026 (S1, John: "Over the marks"): still no move of its own; its one place is now just OVER the marks (A9c, A9d)
  ok("A9b the closure plate reads '<diamond>  Closed  <road>  <when>' with the diamond as a drawn image, and never moves itself",
     !!plate && JSON.stringify(plate.l.layout['text-field']).startsWith('["format",["image",["get","mark"]],{},"  Closed",{},["get","tail"]')
     && fnSrc("rlDiamond").includes("RLSP.way_round.color_dark : RLSP.way_round.color") && fnSrc("placeDivPlate").includes("mark: rlDiamond(dark)")
     && !fnSrc("placeDivPlate").includes("moveLayer"), plate && plate.l.layout['text-field']);
  // REVERSED 2 Dec 2026 (S1, John, in the plan session's chat: "Over the marks"): the plate's one place is the top, just OVER
  // the site marks (it pinned "just UNDER the site marks", 30 Nov); still kept by raiseMarks in one pass, never a move of its own
  ok("⭐ A9c the plate's ONE place: over the basemap's names, the lines AND the site marks (the top); raiseMarks keeps it there with them in one pass",
     // NARROWED 2 Dec 2026 (L4 T18): the over-capacity ring joins the marks, just under the plate (the plate stays the top)
     /const present = MARK_LAYERS\.concat\(\['cond-ring', 'div-plate'\]\)\.filter/.test(fnSrc("raiseMarks"))
     && !/\['div-plate'\]\.concat\(MARK_LAYERS\)/.test(html) && fnSrc("rlPlateBefore") === ""
     && (html.match(/moveLayer\('div-plate'/g) || []).length === 0);
  // 2 Dec 2026 (S1): the same, RUN: raiseMarks against a stub map whose plate lies under the marks (as 554c2f2 left it)
  // puts it just over them; a second pass and a third (a month step, a pick) move nothing, so the order never flips
  {
    const rs = fnSrc("raiseMarks");
    const M = stubMap(['forecast-casing', 'forecast-layer', 'div-plate', 'site-gates', 'locations', 'location-names', 'site-gates-label']);
    const run = new Function('map', 'MARK_LAYERS', 'applyLegLook', 'restackOverLines', rs + "\nreturn raiseMarks;")(
      M, ['site-gates', 'locations', 'location-names', 'site-gates-label'], () => {}, () => {});
    run(); const once = M.order.join(); const moves1 = M.moved.length; run(); run();
    ok("⭐ A9d raiseMarks RUN: the plate ends just over the four site marks, the top layer, and later passes move nothing (no flip at a month step)",
       once === 'forecast-casing,forecast-layer,site-gates,locations,location-names,site-gates-label,div-plate'
       && M.order.join() === once && M.moved.length === moves1 && moves1 > 0, [once, M.moved]);
  }
  const x = (u.find(z => z.l.id === 'div-usual-x') || {}).l || {};
  ok("A10 the crosses: '×' along the line every 70 px, size 15, kept upright off, shown even where names collide",
     x.layout && x.layout['text-field'] === '×' && x.layout['symbol-placement'] === 'line' && x.layout['symbol-spacing'] === 70
     && x.layout['text-size'] === 15 && x.layout['text-allow-overlap'] === true && x.layout['text-ignore-placement'] === true, x.layout);
  const m2 = stubMap(); const E2 = load(BASE(m2, { styleReady: () => false }));
  E2.ensureDiversionEdge();
  ok("A11 nothing is added before the style is ready (styleReady(), never map.once('idle'))", m2.added.length === 0
     && fnSrc("ensureUsualRoad").includes("if (typeof styleReady === 'function' && !styleReady()) return;") && !/map\.once\('idle'/.test(block));
}
ok("A12 the crosses are marks, not names: not in LABEL_RULES (they stay under Labels Off), and the code says so",
   !/LABEL_RULES[\s\S]{0,3000}div-usual-x/.test(html.slice(html.indexOf("const LABEL_RULES"), html.indexOf("const LABEL_RULES") + 3000))
   && /marks, not names/.test(block));
ok("A13 a council view hides it; both removal lists drop it; no popup and no tip on it",
   // NARROWED 26 Nov 2026 (after the arrowheads' PR #327): the lanes' 'forecast-flow' left the council list
   // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128): + its end bars and the closure plate
   html.includes("const COUNCIL_QUIET_LAYERS = ['forecast-casing', 'forecast-flow-light', 'forecast-cap-badge', 'div-usual-casing', 'div-usual', 'div-usual-x', 'div-usual-ends', 'div-plate'];")
   && (html.match(/'diversion-edge','div-plate','div-usual-ends','div-usual-x','div-usual','div-usual-casing','forecast-layer'/g) || []).length === 2
   && !/map\.on\('(click|mouseenter|mousemove)',\s*'div-usual/.test(html));
ok("A14 the filter or a pick redraws it (applyForecastFilter), and a look change repaints it (raiseMarks)",
   fnSrc("applyForecastFilter").includes("updateUsualRoad()") && fnSrc("raiseMarks").includes("restyleUsualRoad()"));

// ---------------------------------------------------------------------------------------------------------------
console.log("B. The way round: two amber rails outside the one line");
// NARROWED 25 Nov 2026 (John, "Keep 4 px"): the rail is no longer a written 3: it is sized from the line and its casing,
// 1.7 px of amber beyond the casing whatever the one width is (4 on 6.6 now; 5 on 7.6 the day before)
{
  const railAt = (lw, cw) => load(BASE(stubMap(), { FORECAST_LINE_WIDTH: lw, FORECAST_CASING_WIDTH: cw })).DIV_EDGE.rail;
  const beyond = (lw, cw) => railAt(lw, cw) - (cw - lw) / 2;
  // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128): the amber #D97706 (a lighter #FBBF24 on a dark ground)
  ok("B1 amber #D97706 (Dark #FBBF24), round caps, the gap the line's own width; each rail 1.7 px of amber beyond the casing at 4 on 6.6 AND at 5 on 7.6 (at least 2 px of amber each side of the line)",
     /const DIV_EDGE = \{ colour: RLSP\.way_round\.color, near_m: RLSP\.way_round\.near_m, beyond: RLSP\.way_round\.beyond,\n\s*get rail\(\)\{ return \(FORECAST_CASING_WIDTH - FORECAST_LINE_WIDTH\) \/ 2 \+ this\.beyond; \},/.test(block)
     && RLSP.way_round.color === '#D97706' && RLSP.way_round.color_dark === '#FBBF24' && RLSP.way_round.near_m === 25 && RLSP.way_round.beyond === 1.7   // NARROWED 27 Nov 2026: the table's copy
     && Math.abs(beyond(4, 6.6) - 1.7) < 1e-9 && Math.abs(beyond(5, 7.6) - 1.7) < 1e-9 && railAt(4, 6.6) >= 2
     && /'line-cap': 'round'/.test(fnSrc("ensureDiversionEdge")) && fnSrc("ensureDiversionEdge").includes("'line-gap-width': divEdgeGap(),"),
     [railAt(4, 6.6), railAt(5, 7.6)]);
  ok("⭐ B1b no line width written as a number in the diversion code (no 5 / 7.6 / 11 / 10 px figure): widths come from the constants",
     !/(rail|line-gap-width|line-width)['"]?\s*:\s*(5|7\.6|11|10|4|6\.6)\b/.test(block));
  // NARROWED 27 Nov 2026 (claude/route-line-spec): the three widths are the table's (the page reads each from its copy)
  const lw = html.includes("const FORECAST_LINE_WIDTH = RLSP.month_line.width;") && [0, String(RLSP.month_line.width)],
        du = /coreW: RLSP\.usual_road\.width,/.test(block) && [0, String(RLSP.usual_road.width)],
        bz = /id:'busy-core'[^\n]*'line-width':RLSP\.peak_hours_road\.width/.test(html) && [0, String(RLSP.peak_hours_road.width)];
  // REVERSED 28 Nov 2026 (build S1, Q3): a road used at set hours is drawn as a line IN USE: the one forecast width
  ok("B1c the usual road stays thinner than the one forecast line; the set-hours road is that one width",
     !!(lw && du && bz) && +du[1] < +lw[1] && +bz[1] === +lw[1], [lw && lw[1], du && du[1], bz && bz[1]]);
}
// 25 Nov 2026: John reversed Q4 ("all lines should be the same thickess"): every blue line is ONE width in every mode (4 px on 6.6 since his "Keep 4 px"),
// so the rails' gap is the one width; the band-width gaps built on 24 Nov (pieces cut where the width changed) are GONE
ok("⭐ B2 gone: no band width in the diversion code (no dv_gap, no cut by width, no LINE_BAND_WIDTHS / bandWidthExpr / rlStops)",
   !/dv_gap|divEdgeGaps|divGapLines|divBandW|DIV_GAP_NEAR_M|LINE_BAND_WIDTHS|bandWidthExpr|rlStops/.test(block));
{
  const gap = (over) => { const m = stubMap(); const E = load(BASE(m, over)); E.ensureDiversionEdge(); return (m.added.find(x => x.l.id === 'diversion-edge') || { l: { paint: {} } }).l.paint['line-gap-width']; };
  ok("⭐ B3 the gap is the one line width (4 px, so 10 px across) whatever the heat map; a council view its thin line (2 px)",
     gap({}) === 4 && gap({ heatMode: () => 'volume' }) === 4 && gap({ heatMode: () => 'carbon' }) === 4 && gap({ councilFocus: () => true }) === 2
     && gap({ FORECAST_LINE_WIDTH: 5, FORECAST_CASING_WIDTH: 7.6 }) === 5,
     [gap({}), gap({ heatMode: () => 'volume' }), gap({ councilFocus: () => true })]);
  const orig = new Map([['R1|Inbound Highway', { coords: mainL }]]);
  const m = stubMap(); const E = load(BASE(m, { DIV: { orig } }));
  E.updateDiversionEdge({ features: [leg('R1', 'Inbound Highway', divL)] });
  ok("B4 one piece a stretch off the usual road, sent once; the same month again sends nothing",
     E.DIV_EDGE.fc.features.length === 1 && m.sent['diversion-edge-source'] === 1
     && (E.updateDiversionEdge({ features: [leg('R1', 'Inbound Highway', divL)] }), m.sent['diversion-edge-source'] === 1));
}
{
  // NARROWED 26 Nov 2026 (after the arrowheads' PR #327): the lanes' layer is gone; the rails go just over the forecast
  // line and the shared sections and UNDER the arrowheads ('forecast-flow-light'), wherever a re-add has put them
  const m = stubMap(['forecast-casing', 'forecast-layer', 'diversion-edge', 'road-load-casing', 'road-load-line', 'forecast-flow-light', 'busy-core']);
  const E = load(BASE(m)); E.placeDiversionEdge();
  const o = m.order;
  const m2 = stubMap(['forecast-casing', 'forecast-layer', 'forecast-flow-light', 'road-load-casing', 'road-load-line', 'diversion-edge', 'busy-core']);
  const E2 = load(BASE(m2)); E2.placeDiversionEdge();
  const o2 = m2.order;
  ok("⭐ B7 the rails go just over the forecast line and the shared sections (so a shared section never hides them), under the arrowheads and a pick",
     o.indexOf('diversion-edge') === o.indexOf('road-load-line') + 1 && o.indexOf('diversion-edge') < o.indexOf('forecast-flow-light') && o.indexOf('diversion-edge') < o.indexOf('busy-core')
     && o2.indexOf('diversion-edge') < o2.indexOf('forecast-flow-light') && o2.indexOf('diversion-edge') > o2.indexOf('forecast-layer')
     && !/'forecast-flow'/.test(fnSrc("divEdgeAfter").replace(/\/\/[^\n]*/g, '')), [o, o2]);
}
ok("B8 a mode change (a council view) sets the gap again (applyCarbonMode)",
   fnSrc("applyCarbonMode").includes("map.setPaintProperty('diversion-edge', 'line-gap-width', divEdgeGap());"));
ok("B9 amber is the way round's alone: the busy-hours road and its hours carry none",
   !/#F59E0B|#f59e0b|amber/i.test(fnSrc("busyInk") + fnSrc("busySample"))
   // NARROWED 27 Nov 2026 (claude/route-line-spec): the table's sign blue (was CONFIG.COLORS.brand, the same #0B4EA2)
   // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128): the route blue #0051C4
   && html.includes("const BUSY_ROAD_COLOR = RLSP.peak_hours_road.color;") && RLSP.peak_hours_road.color === '#0051C4');

// ---------------------------------------------------------------------------------------------------------------
console.log("C. Busy hours with no click (card 5, Q9)");
// REVERSED 28 Nov 2026 (build S1, Q3, Q12): on the road in the band of its route's count (Off: the route blue #0051C4),
// 4 px on the ground's 6.6 px edge, a bar across each end; its hours on ONE plate
ok("C1 in its route's band (Off: the route blue), 4 px on the ground's edge, on the road; bars at its ends; its words in ink",
   /brand:\s*"#0B4EA2"/.test(cfg) && RLSP.peak_hours_road.color === '#0051C4' && RLSP.peak_hours_road.color_dark === '#B0CDFF'
   && fnSrc("busyInk").includes("const P = RLSP.peak_hours_road;") && fnSrc("busyInk").includes("return { ink: dark ? P.label_dark : P.label, halo: dark ? P.label_halo_dark : P.label_halo };")
   && RLSP.peak_hours_road.label_dark === '#F4F4F5' && RLSP.peak_hours_road.label === '#1F2024'
   && RLSP.peak_hours_road.label_halo_dark === '#1F2024' && RLSP.peak_hours_road.label_halo === '#ffffff'
   && html.includes("'line-color':rlMonthPaint(),'line-width':RLSP.peak_hours_road.width,'line-offset':0") && RLSP.peak_hours_road.width === 4
   && html.includes("'line-color':heatEdgeColour(true),'line-width':RLSP.peak_hours_road.casing_width,'line-offset':0") && RLSP.peak_hours_road.casing_width === 6.6
   && /id:'busy-ends'[^\n]*'text-field':'\|'[^\n]*'text-rotation-alignment':'map','text-rotate':\['get','rot'\]/.test(html)
   && fnSrc("restyleBusyRoads").includes("map.setPaintProperty('busy-core', 'line-color', rlMonthPaint());"));
{
  const bs = html.indexOf("    const BUSY_ROAD_COLOR"), be = html.indexOf("    function fillBusyRoads(");
  const busy = (TL, focus, filt, feats) => new Function("TL", "councilFocus", "divOverlayPasses", "a1_data", "CONFIG", "netDark",
    html.slice(bs, be) + "\nreturn busyOnMonth(busyLegProps());")(TL, () => focus, () => filt, { features: feats }, { COLORS: { brand: '#0B4EA2' } }, () => false);
  const passAll = { key: '*', ok: p => !!p.is_forecast };
  const L = (type, extra) => ({ type: 'Feature', properties: Object.assign({ type, route_id: 'R13', is_forecast: true }, extra || {}), geometry: { type: 'LineString', coordinates: mainL } });
  const B = (legName) => ({ type: 'Feature', properties: { type: 'BusyHours', route_id: 'R13', leg: legName, from: '16:00', to: '19:00' }, geometry: { type: 'LineString', coordinates: divL } });
  ok("⭐ C2 a route on the month's forecast draws its busy-hours roads, both legs, with no pick",
     busy({ on: true }, false, passAll, [L('Inbound Highway'), L('Outbound Highway'), B('loaded'), B('return')]).length === 2);
  ok("C3 a route not on the month's forecast, or with the timeline shut, draws none",
     busy({ on: true }, false, passAll, [L('Inbound Highway', { is_forecast: false }), B('loaded')]).length === 0
     && busy({ on: false }, false, passAll, [L('Inbound Highway'), B('loaded')]).length === 0);
  ok("⭐ C4 a dated diversion wins on its days: a diverted leg draws no busy-hours road",
     busy({ on: true }, false, passAll, [L('Inbound Highway', { div_when: '1–31 Dec 2027' }), L('Outbound Highway'), B('loaded'), B('return')]).length === 1);
  ok("C5 the overlay filter and a council view leave it out",
     busy({ on: true }, false, { key: 'x', ok: () => false }, [L('Inbound Highway'), B('loaded')]).length === 0
     && busy({ on: true }, true, passAll, [L('Inbound Highway'), B('loaded')]).length === 0);
}
ok("C6 a pick still draws its own (showBusyRoad), refilled with the month on every frame, filter and closing of the bar",
   fnSrc("showBusyRoad").includes("fillBusyRoads();") && fnSrc("renderMonthFrame").includes("fillBusyRoads()")
   && fnSrc("applyForecastFilter").includes("fillBusyRoads()") && fnSrc("closeTimeline").includes("fillBusyRoads()"));
// NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128), Q3: the plate reads "Lorries 16:00 to 19:00 only"; on every such road while 3 or fewer are drawn, else the picked route's
ok("C7 the hours sit beside the loaded leg's road on ONE plate, 'Lorries <from> to <to> only', one a route and hours; more than plate_max: the picked route's only",
   fnSrc("fillBusyRoads").includes("properties: { hours: 'Lorries ' + f.properties.from + ' to ' + f.properties.to + ' only', route_id: f.properties.route_id }")
   // NARROWED 28 Nov 2026 (build S1, the independent review): plate_max counts the plates ON SCREEN, re-counted at each move
   && RLSP.peak_hours_road.plate_max === 3 && fnSrc("restyleBusyRoads").includes("const many = seen > RLSP.peak_hours_road.plate_max;")
   && fnSrc("restyleBusyRoads").includes("b.contains(f.geometry.coordinates)") && fnSrc("restyleBusyRoads").includes("map.on('moveend'")
   && fnSrc("restyleBusyRoads").includes("map.setFilter('busy-hours-at', many ? mine : null);"));

// ---------------------------------------------------------------------------------------------------------------
console.log("D. The key");
{
  const ks = html.indexOf("    function divLegendRows("), ke = html.indexOf("    function divUsualSample(");
  const rows = (edge, usual, busy) => new Function("divOverlayPasses", "DIV_EDGE", "DIV_USUAL", "BUSY", "flowKeySvg", "FORECAST_LINE_WIDTH", "CONFIG", "rlEsc",
    html.slice(ks, ke) + "\nfunction divUsualSample(){return ''} function busySample(){return ''} function divAmber(){return ''} function rlMonthBlue(){return ''}\nreturn divLegendRows();")(
    () => ({ ok: () => true }), { colour: '#F59E0B', rail: 3, fc: { features: edge ? [{ properties: {} }] : [] } }, { fc: { features: usual ? [{}] : [] } },
    { shown: busy }, () => '', 5, { COLORS: { forecast: '#1F5FD6' } }, s => s);
  const bf = (f, t) => ({ properties: { from: f, to: t } });
  const r1 = rows(true, true, [bf('16:00', '19:00'), bf('16:00', '19:00')]);
  ok("⭐ D1 three rows, each only when its thing is on the map: the way round, the usual road, the busy hours with their hours",
     // NARROWED 28 Nov 2026 (build S1, John's "CONTINUE AS RECCOMENDED" to notes\lines-language-map-mockup-1128): the key's one set of words
     r1.includes('The way round a closure') && r1.includes('Usual road, not used now') && r1.includes('Lorries 16:00 to 19:00 only'), r1);
  ok("D2 roads with different hours read 'Lorries at set hours only'; nothing on the map, no row",
     rows(false, false, [bf('16:00', '19:00'), bf('07:00', '09:00')]).includes('Lorries at set hours only') && rows(false, false, []) === '');
}
ok("D3 the key's samples are hidden from a screen reader (the row's words say it)", fnSrc("flowKeySvg").includes('aria-hidden="true"'));
// 25 Nov 2026: static's 2f1bc34 hid the old white lanes and gave the key an early path with its own single "goes round"
// row, so the usual road's and the busy-hours rows never showed (seen in the merged head's audit picture at 390 px)
{
  // NARROWED 26 Nov 2026 (after the arrowheads' PR #327): the merged shape: the box is "Direction of travel" then my
  // rows; my rows also when the arrowheads are not drawn; none in a council view
  const rfl = fnSrc("renderFlowLegend"), early = (rfl.match(/if \(!on\)[^\n]*/) || [''])[0];
  ok("⭐ D4 the key: the arrowheads' row, then divLegendRows() (all three rows), those rows also without the arrowheads, none in a council view; no old \"goes round\" row is left",
     /const divRows = councilFocus\(\) \? '' : divLegendRows\(\);/.test(rfl) && early.includes("box.innerHTML = divRows")
     && rfl.indexOf('Direction of travel') > 0 && rfl.lastIndexOf('divRows;') > rfl.indexOf('Direction of travel') && !/FLOW_LANES_SHOWN/.test(rfl)
     && !html.includes("Where a route goes round a closure</div>"), early);
}

// ---------------------------------------------------------------------------------------------------------------
// 30 Nov 2026 (build S1, the plan session's review of ec66d8e): each fault reproduced in Chrome first, each check fails on ec66d8e
console.log("F. The review of 30 Nov");
{
  const pick = fnSrc("applyPickLook");
  ok("⭐ F1 the pick's month look uses the legs' own test (netMonthOn), and only where the picked route HAS a line this month: one off this month keeps its ring",
     /const month = netMonthOn\(\) && !!selectedRouteId && selFeatures\(selectedRouteId\)\.some\(f => f\.properties\.is_forecast === true\);/.test(pick)
     && !/mapModeMonth\(\)/.test(pick), pick.slice(0, 300));
  const fb = fnSrc("fillBusyRoads");
  ok("⭐ F2 the peak-hours road carries the route's carbon (f_co2) too, and its signature follows it, so Carbon paints busy-core",
     /typeof p\.f_co2 === 'number'\) co2\[p\.route_id\]/.test(fb) && /co2\[f\.properties\.route_id\] != null \? \{ f_co2: co2\[f\.properties\.route_id\] \}/.test(fb)
     && /cnt\[f\.properties\.route_id\] \+ '\/' \+ co2\[f\.properties\.route_id\]/.test(fb));
  ok("⭐ F3 a change of Standard's light restyles the usual road, the closure plate's ink and the rails",
     fnSrc("setLightPreset").includes("restyleUsualRoad()"));
  ok("⭐ F4 one rule for every photo ground: satellite, aerial, the ortho and a client's imagery",
     fnSrc("rlBasemapClass").includes("(/satellite|aerial|maaamet/.test(bm) || bm === BASEMAP_IMG) ? 'photo'"));
  ok("⭐ F5 the typed values come from the table: the hollow edge, the photo's saturation, the end bar's size, the key's dark tile",
     html.includes("rlEdgeLayer(hollow + '-edge', hollow, NET.casing, RLSP.edges.hollow_white);")
     && html.includes("'raster-saturation', RLSP.pick.photo_saturation)") && !/'raster-saturation', -?\d/.test(html)
     && html.includes("'text-size': RLSP.peak_hours_road.end_bar_size,")
     && /\.rl-tile\{[^}]*background:var\(--rl-public-map-month-line-casing-dark\)/.test(html) && !/\.rl-tile\{[^}]*#141518/.test(html)
     && RLSP.edges.hollow_white === 1.8 && RLSP.pick.photo_saturation === -0.35 && RLSP.peak_hours_road.end_bar_size === 16);
  ok("⭐ F6 the haul stretches' cut-out on a dark ground is the one Dark edge #141518", RLSP.haul_stretch.eraser_dark === '#141518');
}

// ---------------------------------------------------------------------------------------------------------------
// 2 Dec 2026 (S1, John, in the plan session's chat: "Yes, two lines"): on a narrow screen the closure plate's dates go on a
// second line and the plate slides sideways just far enough to sit inside the screen; nothing changes at a desk width
console.log("G. The closure plate on a narrow screen");
{
  // each function alone, cut at its own closing brace (the slice fnSrc takes runs on to the next function)
  const fnOnly = (n) => { const t = fnSrc(n), j = t.indexOf("\n    }"); return j > 0 ? t.slice(0, j + 6) + "\n" : t; };
  ok("⭐ G1 the width it switches at and the margin are the table's (plate row: narrow_below 768, screen_margin 8), read by the page, never typed",
     RLSP.plate.narrow_below === 768 && RLSP.plate.screen_margin === 8
     && fnOnly("rlPlateNarrow").includes("< RLSP.plate.narrow_below") && fnOnly("rlPlateShift").includes("RLSP.plate.screen_margin")
     && !/narrow_below\s*[:=]\s*\d|clientWidth\s*<\s*\d/.test(fnOnly("rlPlateNarrow") + fnOnly("rlPlateShift") + fnOnly("placeDivPlate")));
  // placeDivPlate run against a stub map of a given width
  const plateAt = (W) => {
    const sent = {}, lay = {};
    const m = { getSource: () => ({ setData: (d) => { sent.d = d; } }), getLayer: () => ({}), getCanvas: () => ({ clientWidth: W }),
      setLayoutProperty: (id, k, v) => { lay[k] = v; }, setPaintProperty: () => {}, project: () => ({ x: 100, y: 100 }) };
    const fit = { box: null, pt: null, dirty: false, wired: false };
    const leg = { properties: { route_id: 'R8', div_when: '5 Oct 2026 – 17 Dec 2027, then', div_because: 'A47 at the new Tilton junction: closed' } };
    const env = { map: m, selectedRouteId: 'R8', DIV_USUAL: { fc: { features: [{ properties: { route_id: 'R8' }, geometry: { coordinates: [[0, 0], [1, 1], [2, 2]] } }] } },
      a1_data: { features: [leg] }, netDark: () => false, rlDiamond: () => 'rl-diamond', RLSP, PLATE_FIT: fit };
    const names = Object.keys(env);
    const fns = new Function(...names, fnOnly("rlPlateNarrow") + fnOnly("rlPlateShift") + fnOnly("rlPlateSlide") + fnOnly("placeDivPlate") + "\nreturn { placeDivPlate };")(...names.map(k => env[k]));
    fns.placeDivPlate();
    return { tail: sent.d && sent.d.features[0] && sent.d.features[0].properties.tail, maxw: lay['text-max-width'], fit };
  };
  const ph = plateAt(390), sm = plateAt(320), dk = plateAt(1366);
  ok("⭐ G2 below the width the plate's words break: '◆ Closed  <road>' over the dates (390 px and 320 px)",
     ph.tail === '   A47 at the new Tilton junction\n5 Oct 2026 to 17 Dec 2027' && sm.tail === ph.tail, [ph.tail, sm.tail]);
  ok("⭐ G3 at a desk width the plate is one line as before, and its words keep their room (text-max-width 60)",
     dk.tail === '   A47 at the new Tilton junction   5 Oct 2026 to 17 Dec 2027' && dk.maxw === 60, [dk.tail, dk.maxw]);
  ok("G4 on a narrow screen the road's name may wrap at its spaces within the screen's room less the margins and the plate's padding",
     Math.abs(ph.maxw - (390 - 16 - 16) / 12) < 1e-9 && Math.abs(sm.maxw - (320 - 16 - 16) / 12) < 1e-9, [ph.maxw, sm.maxw]);
  // the slide's arithmetic: the plate's box 130 px each side of its point (two lines, measured on the built page: 260 px)
  const shift = (px, W, box) => new Function('PLATE_FIT', 'RLSP', fnOnly("rlPlateShift") + "\nreturn rlPlateShift;")({ box }, RLSP)(px, W);
  const B = { l: 130, r: 130 }, inside = (px, W, b) => { const d = shift(px, W, b); return [px - b.l + d, px + b.r + d]; };
  const a390 = inside(91, 390, B), a320 = inside(56, 320, B), right = inside(330, 390, B), mid = shift(195, 390, B);
  ok("⭐ G5 the plate's box ends inside the screen, 8 px in: at 390 px (its point 91 px in) and at 320 px (56 px in), and near the right edge",
     a390[0] === 8 && a390[1] <= 382 && a320[0] === 8 && a320[1] <= 312 && right[1] === 382 && right[0] >= 8, [a390, a320, right]);
  ok("G6 a plate that already fits does not move, and one wider than the room keeps its START in view",
     mid === 0 && inside(300, 200, { l: 150, r: 150 })[0] === 8, [mid]);
  ok("⭐ G7 no slide at a desk width (1366 px), even where the plate runs off the edge: nothing a person sees at a desk changes",
     shift(91, 1366, B) === 0 && shift(1300, 1366, B) === 0 && shift(10, 768, B) === 0 && shift(10, 767, B) > 0);
  // the handlers: wired once (a basemap switch keeps the map, so they must not pile up), on every move, after each draw, at a resize
  const on = []; const wm = { on: (e, f) => on.push(e) };
  const wire = new Function('map', 'PLATE_FIT', 'placeDivPlate', 'rlPlateSlide', 'rlPlateMeasure', fnOnly("rlPlateWire") + "\nreturn rlPlateWire;")(wm, { wired: false }, () => {}, () => {}, () => {});
  wire(); wire(); wire();
  ok("⭐ G8 the slide is worked out again at every map move, after each draw (a month step, a pick, a look or basemap change) and at a resize or a phone turned; wired ONCE",
     on.join() === 'move,idle,resize' && html.includes("PLATE_FIT.dx = undefined;      // a new layer has no slide yet\n        rlPlateWire();")
     && fnOnly("placeDivPlate").includes("rlPlateSlide();") && fnOnly("rlPlateWire").includes("placeDivPlate()"), on);
  ok("G9 the slide moves the plate and its words together, on the screen's axes, and still never its place in the layer order",
     /'text-translate', \[dx, 0\]/.test(fnOnly("rlPlateSlide")) && /'icon-translate', \[dx, 0\]/.test(fnOnly("rlPlateSlide"))
     && html.includes("'text-translate-anchor': 'viewport', 'icon-translate-anchor': 'viewport'") && !/moveLayer\('div-plate'/.test(html));
  ok("G10 the box is read from what the map drew, from its own point outwards, and kept until the plate changes (its words keep their size at every zoom)",
     fnOnly("rlPlateMeasure").includes("queryRenderedFeatures([x, y], { layers: ['div-plate'] })") && fnOnly("placeDivPlate").includes("PLATE_FIT.box = null; PLATE_FIT.dirty = out.length > 0;"));
}

// ---------------------------------------------------------------------------------------------------------------
console.log("E. The guides");
ok("E1 the user guide's key row and busy-hours item say what the map now draws",
   help.includes("Where a route goes round a closure") && help.includes("Usual road, not used now") && /busy hours[\s\S]{0,400}without a click|with no click/i.test(help));
ok("E2 the technical guide says how the rails sit outside the line, and no band width", /line-gap-width/.test(tech) && /div-usual/.test(tech) && !/dv_gap|DIV_GAP_NEAR_M/.test(tech));

for (const f of fail) console.log("  FAIL: " + f);
console.log(`${pass} passed, ${fail.length} failed`);
process.exit(fail.length ? 1 : 0);
