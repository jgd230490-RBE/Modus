// L4 group G8, task T65 (3 Dec 2026; John's "Yes, as recommended" to notes l4-group-g8-mockup-1202, cards 64a to 64d,
// Q-G8f to Q-G8i): Locations, Zones and the site layout in Wayscope's own look.
//   64a  one pick mark for every role: the dot ringed in INK (white on a dark map; Q-G8f), the row's 6 % sign-blue tint with
//        aria-current; a place's name beside its dot on Locations; the reader's panel headed by the place
//   64b  an admin's Save and Cancel before the Site layout card; the import box scrolled into view; "+ Add location" hidden
//        while a form is open
//   64d  a NEW PART (Q-G8h): no haul road's name inside a site layout's outline; the name once, outside it, along its line;
//        a failed place is one sentence with the diamond on a margin line
// Source checks, and a behavioural run of the outline and the haul-name split (pure functions taken from the page).
// Run: node backend/tests/ui_fix_g8_locations.js
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8").replace(/\r\n/g, "\n");
let pass = 0, fail = 0;
const ok = (label, cond, detail) => { if (cond) { pass++; console.log("  ✅ " + label); } else { fail++; console.log("  ❌ " + label + (detail ? "\n       " + detail : "")); } };
const fn = (name) => { const a = html.indexOf("function " + name + "("); if (a < 0) return ""; const b = html.indexOf("\n}\n", a); return html.slice(a, b + 2); };

// ---- 64a: the pick ring ----
ok("⭐ 64a / Q-G8f: the pick ring is ink, white on a dark map (one constant pair)",
   html.includes('const PICK_RING = "#1F2024", PICK_RING_DARK = "#FFFFFF";'));
ok("⭐ 64a: the ring is no longer status red (red means bad)",
   html.includes('"circle-stroke-width": 3, "circle-stroke-color": PICK_RING } });') && !/selnode-ring[^\n]*#DC2626/.test(html));
ok("64a: the ring follows the map's ground (legLook), and legLook runs again once the ring is added",
   html.includes('set("selnode-ring", "circle-stroke-color", dark ? PICK_RING_DARK : PICK_RING);')
   && html.indexOf("    legLook(m);         // 64a / 64d") > html.indexOf('m.addLayer({ id: "selnode-ring"'));
ok("⭐ 64a: a reader's pick is ringed too (readLoc), not only an admin's open editor",
   html.includes("const rf = (!form && readLoc) ? nodesFC.current.features.find(f => f.properties.id === readLoc.id) : null;")
   && html.includes("}, [mode, form && form.id, form && form.lat, form && form.lon, readLoc && readLoc.id, mapReady]);"));
ok("⭐ 64a: a reader's tap on a dot picks the place (it did nothing: the dots answer a drag only)",
   html.includes("if(hitNode.length){ if(!canEdit) (cbRef.current.selectNode || (()=>{}))(hitNode[0].properties.id); return; }")
   && html.includes("if(feat) setReadLoc({ id, name: feat.properties.name || id });"));
// ---- 64a: the row ----
ok("⭐ 64a: the picked row is the 6 % sign-blue tint with its name in sign blue, for every role (no bg-blue-50 there)",
   html.includes("tr.row-pick{background:var(--navy-soft-col);}") && html.includes("tr.row-pick .row-open{color:var(--navy);}")
   && html.includes('(locPicked(l.id) ? "row-pick" : "hover:bg-slate-50")') && !html.includes('((form && form.id === l.id) ? "bg-blue-50"'));
ok("⭐ 64a / 64c: at tablet width (cards) the picked row keeps the tint over the card's ground (the card rule paints the row's background)",
   html.includes(".tab-cards>tbody>tr.row-pick{background-image:linear-gradient(var(--navy-soft-col),var(--navy-soft-col)) !important;}"));
// ---- 64a: the names ----
ok("⭐ 64a: a place's name beside its dot, in the zone names' paint (zoneLabelPaint), anchored left of the name",
   /id: "node-label", type: "symbol", source: "nodes",\s+layout: \{ "text-field": \["get", "name"\], "text-size": 12, "text-anchor": "left"/.test(html)
   && html.includes('Object.keys(zonePaint).forEach(k => { try { m.setPaintProperty("node-label", k, zonePaint[k]); } catch(e){} });'));
const nl = html.slice(html.indexOf("  const nameLook = (m) => {"), html.indexOf("  const nameLook = (m) => {") + 700);
ok("⭐ 64a: place names on Locations only, zone names off Locations; Routes keeps its zone names and no haul-name layer",
   nl.includes('vis("node-label", t === "locations");') && nl.includes('vis("zone-label", t !== "locations");') && nl.includes('vis("haul-name", t !== "routes");'));
ok("64a: applyEmphasis (every sub-tab switch and re-add) sets the names", /\n    nameLook\(m\);\n  \};/.test(html));
// ---- 64a: the panel ----
ok("⭐ 64a: the panel is headed by the picked place (a reader) and reads how to pick one before a pick",
   html.includes(': readLoc ? readLoc.name : "Locations"}') && html.includes('data-loc-pick-hint="1">Pick a place on the map or in the list.</p>')
   && !html.includes('<div className="text-sm font-medium text-slate-700">{readLoc.name}</div>'));
// ---- 64b ----
ok("⭐ 64b: an admin's head reads '<name> · editing' and takes the focus (ed-head, tabIndex -1)",
   html.includes('<span className="font-normal text-slate-500">· editing</span>') && html.includes("<div ref={form ? locHeadRef : undefined} tabIndex={form ? -1 : undefined}"));
const saveAt = html.indexOf('data-loc-save-row="1"'), layAt = html.indexOf("{form.id && <SiteLayoutCard locId={form.id}"), gatesAt = html.indexOf("Gates can be added once the location has been created.");
ok("⭐ 64b / Q-G8g: Save and Cancel come before the Site layout card (they were after it, out of view)",
   saveAt > 0 && layAt > saveAt && gatesAt > 0 && gatesAt < saveAt && (html.match(/onClick=\{saveLoc\}/g) || []).length === 1);
ok("⭐ 64b: the import box is scrolled into view when it opens",
   html.includes('data-site-layout-import="1" ref={impRef}>') && html.includes('impRef.current.scrollIntoView({ block: "start", behavior: "smooth" })'));
ok("⭐ 64b: the table's '+ Add location' is hidden while a form is open", html.includes('{canEdit && !form && <button onClick={startAdd} className="btn-out btn-xs" data-loc-add-table="1">'));
ok("64b: the site layout's area 'Edit' link is 24 px tall (py-1; it was 16 px, shown by the import box's scroll)",
   html.includes('className="ml-auto py-1 text-[13px] font-semibold text-[color:var(--navy)] hover:underline" data-area-edit="1">Edit</button>'));
// ---- 64d ----
ok("⭐ 64d / Q-G8h: a haul road's name is its own line-placed layer, in the haul words' colour, off Routes",
   /id: "haul-name", type: "symbol", source: "haulnames",\s+layout: \{ "text-field": \["get", "name"\], "text-size": 12, "symbol-placement": "line"/.test(html)
   && html.includes('const HAUL_NAME = "#9A5F08", HAUL_NAME_DARK = "#F0A838";') && html.includes('set("haul-name", "text-color", dark ? HAUL_NAME_DARK : HAUL_NAME);'));
ok("64d: off Routes the zone names leave the haul roads to haul-name (no name twice)",
   html.includes('const noHaul = subTabRef.current !== "routes" ? ["!", ["get", "is_haul"]] : null;'));
ok("⭐ 64d: both layout cards report the shown phase's outline (onHull), cleared when the card goes",
   (html.match(/onHull=\{setLayoutHull\} \/>/g) || []).length === 2 && html.includes("onHull(wsHull(all));") && html.includes("if(onHull) onHull(null); }, []);"));
ok("⭐ 64d: a failed place is ONE sentence with the diamond on a margin line (was 'Not placed.' and a half-sentence)",
   html.includes('setWarn("The drawing was not placed. Try again, or bring in the file again.")') && !html.includes('errSay("Not placed.", e)')
   && html.includes('className="note-line warn-line text-[13px] mt-1.5" role="status" data-layout-warn="1"'));

// ---- 64c: the Zones table (John's yes to l4-g8's answers 2 to 4) ----
ok("⭐ 64c: the picked zone row is the same 6 % sign-blue tint (row-pick), not bg-slate-50",
   html.includes('(zoneSel === z.id ? "row-pick" : "hover:bg-slate-50")') && !html.includes('(zoneSel === z.id ? "bg-slate-50" : "")'));
ok("⭐ 64c: a zone's State is the status part, a shape and a word (it was a coloured word alone)",
   html.includes("const zoneState = (z) => {") && html.includes("{(() => { const st = zoneState(z); return <RowStatus tone={st.tone} word={st.word} />; })()}")
   && !html.includes('style={{ color: "var(--ok-text)" }}>In force</span>') && !html.includes('<span className="text-slate-400">Out of window</span>'));
ok("64c: off is the ring (Inactive, Planned from, Ended); a routing zone in force the diamond; a haul road routes go through 'Open'",
   html.includes('return { tone: "none", word: "Inactive" };') && html.includes('word: `Planned, from ${dayWords(z.starts_on)}`')
   && html.includes('word: `Ended ${dayWords(z.ends_on)}`') && html.includes('if(z.kind !== LIMIT_KIND && z.affects_routing) return { tone: "warn", word: "In force" };')
   && html.includes('{ tone: "ok", word: "Open" }'));
ok("⭐ 64c: Routing is plain words in the text colour, no chip, no haul brown, no red",
   html.includes('data-label="Routing" data-zone-routing={z.id}') && html.includes(">Inside a site{sp}</span>") && html.includes(">Routes go through it{sp}</span>")
   && html.includes("return <span>Advisory</span>;") && !html.includes('>Avoided</span>') && !html.includes('bg-slate-100 text-slate-600">Advisory'));
ok("⭐ 64c: 'diverts N routes' is a sign-blue link in Routing that picks the zone and opens its diversions",
   html.includes('<button type="button" className="link-btn text-[13px]"\n                          onClick={(e) => { e.stopPropagation(); setZoneSel(z.id); setDivZone(z.id); }} data-zone-div={z.id}>diverts {nDiv} route{nDiv === 1 ? "" : "s"}</button>'));
ok("⭐ 64c: 'no way round' stays in Used by with its square and word; 'no routes' a plain caption",
   html.includes('<RowStatus tone="bad" word={`${n} route${n === 1 ? "" : "s"}: no way round`} />') && html.includes("data-zone-noway={z.id}>")
   && !html.includes('<span style={{ color: "var(--haul-text)" }}\n                            title="Drawn, but on no route'));
// ---- the keys (answers 1 and 5) ----
ok("⭐ key: Zones has its own Key of the zone kinds only (haul road, routes avoid it, advisory, dashed outside its dates)",
   html.includes('{onZones && zoneList.length > 0 && (\n          <div className="card p-4" data-zone-key="1">')
   && ["haul", "avoid", "advisory", "dates"].every(k => html.includes(`data-zone-key-row="${k}"`)) && html.includes(">Dashed: outside its dates</span>"));
ok("⭐ key: Locations' card is 'Key' with an 'Other' dot (the map's fallback colour), the basemap tip in an 'i'; Routes keeps 'Legend'",
   html.includes('data-map-key={onLoc ? "locations" : "routes"}') && html.includes('{onLoc ? "Key" : "Legend"}')
   && html.includes('const NODE_OTHER = "#64748B";') && html.includes("e.push(NODE_OTHER);") && html.includes("Object.entries(onLoc ? { ...NODE_COLORS, Other: NODE_OTHER } : NODE_COLORS)") && html.includes('data-loc-key-other={k === "Other" ? "1" : undefined}')
   && html.includes('data-loc-key-tip="1">Basemap<InfoTip id="locations.basemap" /></p>') && html.includes('"locations.basemap": { title: "Basemap",'));

// ---- behaviour: the outline and the split ----
const w = {};
try { new Function("w", fn("wsHull") + fn("wsInRing") + fn("haulOutside") + "w.wsHull = wsHull; w.wsInRing = wsInRing; w.haulOutside = haulOutside;")(w); } catch (e) { ok("the three functions load", false, String(e)); }
if (w.wsHull) {
  const sq = [[0, 0], [0.001, 0], [0.001, 0.001], [0, 0.001], [0.0005, 0.0005]];
  const hull = w.wsHull(sq);
  ok("⭐ 64d (behaviour): the outline of a square's corners and its middle is the four corners", hull && hull.length === 4 && !hull.some(c => c[0] === 0.0005), JSON.stringify(hull));
  ok("64d (behaviour): fewer than three points has no outline", w.wsHull([[0, 0], [1, 1]]) === null && w.wsHull([]) === null);
  ok("64d (behaviour): inside and outside", w.wsInRing([0.0005, 0.0005], hull) && !w.wsInRing([0.002, 0.0005], hull));
  // a road from outside (x = -0.002) into the square's middle: the name sits on the outside piece only
  const piece = w.haulOutside([[-0.002, 0.0005], [0.0005, 0.0005]], hull);
  ok("⭐ 64d (behaviour): a road running into the layout keeps only its piece outside the outline",
     piece && piece.length >= 2 && piece.every(c => c[0] <= 0.00001) && piece[0][0] === -0.002, JSON.stringify(piece && [piece[0], piece[piece.length - 1]]));
  ok("⭐ 64d (behaviour): a road wholly inside the layout has no name piece", w.haulOutside([[0.0002, 0.0002], [0.0008, 0.0008]], hull) === null);
  ok("64d (behaviour): with no layout shown the whole road carries its name", JSON.stringify(w.haulOutside([[0, 0], [1, 1]], null)) === JSON.stringify([[0, 0], [1, 1]]));
  // a road crossing the layout: two pieces outside, the longer wins (the name once)
  const cross = w.haulOutside([[-0.003, 0.0005], [0.0015, 0.0005]], hull);
  ok("⭐ 64d (behaviour): a road crossing the layout is named once, on its longer piece outside",
     cross && cross.every(c => c[0] <= 0.00001), JSON.stringify(cross && [cross[0], cross[cross.length - 1]]));
}
console.log(`\nui_fix_g8_locations.js: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
