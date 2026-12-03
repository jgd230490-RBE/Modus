/*
 * ui_fix_g8_sim_stock_pours.js — 3 Dec 2026, branch claude/l4-sim-stock-pours-look (the first L4, group G8, task T63).
 *
 *   The Simulation, Stockpiles and Pours in Wayscope's own look: cards 62a to 62d of notes/l4-group-g8-mockup-1202 (John,
 *   2 Dec 2026: "Yes, as recommended"), and Q-F19 (claude/pour-band-where, John's yes in G7): the pour flag's word says
 *   where, "At the plant" / "At the gate", on the Pours list and on the Look-ahead (bends 10 Nov wave 2 card 12's word).
 *   Source checks and the page's own functions; the real pictures are in the build's notes. Every check marked 🔴 fails on
 *   main 1fc11ab.
 */
const fs = require("fs");
const path = require("path");

let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra ? "  " + extra : "")); };

const ROOT = path.resolve(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8").replace(/\r\n?/g, "\n");
const fnSrc = (name) => { const i = html.indexOf(`function ${name}(`); if (i < 0) return ""; const j = html.indexOf("\n}\n", i); return html.slice(i, j + 2); };
const constSrc = (name) => { const m = html.match(new RegExp(`\\nconst ${name} = [^\\n]*`)); return m ? m[0] : ""; };
const between = (a, b) => { const i = html.indexOf(a); const j = i < 0 ? -1 : html.indexOf(b, i + a.length); return i < 0 || j < 0 ? "" : html.slice(i, j); };

// ---------------------------------------------------------------- Q-F19: the pour flag says where
let pourFlagWord = null, pourStatus = null;
try {
  pourFlagWord = new Function(constSrc("POUR_BAND_WHERE") + "\n" + constSrc("pourFlagWord") + "; return pourFlagWord;")();
  pourStatus = new Function("pourFlagWord", (html.match(/\nconst POUR_WORD = [\s\S]*?\};/) || [""])[0]
    + "\n" + constSrc("POUR_RED") + "\n" + fnSrc("pourStatus") + "; return pourStatus;")(pourFlagWord);
} catch (e) { fail.push("functions: " + e.message); }
const band = (where) => ({ status: "planned", figures: {}, worst: "POUR_BAND", flags: [{ code: "POUR_BAND", text: "…", where }] });
ok("🔴 Q-F19: a band flag names its place in the Pours list: 'At the plant', 'At the gate', both",
   pourStatus && pourStatus(band("plant")).word === "At the plant" && pourStatus(band("gate")).word === "At the gate"
   && pourStatus(band("both")).word === "At the plant and the gate", pourStatus ? pourStatus(band("plant")).word : "no function");
ok("...a band flag with no place (an older reply) keeps the 10 Nov word; another flag keeps its own",
   pourStatus && pourStatus(band(undefined)).word === "Mixers in a no-delivery time"
   && pourStatus({ status: "planned", figures: {}, worst: "POUR_SHORT", flags: [{ code: "POUR_SHORT" }] }).word === "Too few mixers");
ok("🔴 ...the Look-ahead's flag word (flagWord) takes the same place word, the rail and the grid alike",
   /const flagWord = \(f, table\) => [^\n]*pourFlagWord\(f\)/.test(html));
ok("🔴 ...two pours banded at different places are two kinds on the Look-ahead, never one under the first's word",
   html.includes('let g = out.find(x => x.code === f.code && x.where === (f.where || ""));')
   && html.includes('let k = kinds.find(x => x.code === f.code && x.where === (f.where || ""));'));
ok("...the word tables keep 'Mixers in a no-delivery time' (the CLP appendix and a flag with no place)",
   html.includes('POUR_BAND: "Mixers in a no-delivery time", POUR_OVER_PLAN'));

// ---------------------------------------------------------------- 62d: the Pours editor shows its state
const pp = fnSrc("PoursPage");
ok("🔴 62d: '+ Add pour' is hidden while a pour is open, an outline otherwise",
   pp.includes('actions={lines.length && !edit ? <button type="button" className="btn-out" onClick={() => open(null)} data-pour-add="1">+ Add pour</button> : null}')
   && !pp.includes('className={edit ? "btn-out" : "btn-pri"}'));
ok("🔴 62d: the open pour's row is in the selection tint (is-picked) and marked current",
   pp.includes('className={edit === p.id ? "is-picked" : undefined} aria-current={edit === p.id ? "true" : undefined}')
   && html.includes(".tbl tr.is-picked td{background:var(--navy-soft);")
   // on a tablet the cells drop their fill (.tab-cards td background:none !important), so the card itself takes the tint
   && html.includes(".tab-cards>tbody>tr.is-picked{background:linear-gradient(var(--navy-soft),var(--navy-soft)),var(--surface) !important;}"));
ok("🔴 62d: a Line that cannot change reads as plain text; a new pour keeps the drop-down",
   pp.includes('data-pour-line-fixed="1"') && pp.includes('<div className="pour-fixed">{lineOf(form.line) ? lineWords(lineOf(form.line)) : "—"}</div>')
   && pp.includes('{edit === "new" ? <div className="pour-fld pour-wide"><label htmlFor="pour-line">Line</label>') && !pp.includes("disabled={edit !== \"new\"}"));
ok("62d: Save is the one fill in the editor", (pp.match(/className="btn-pri"/g) || []).length === 1 && pp.includes('className="btn-pri" onClick={save} data-pour-save="1">Save</button>'));
const pf = fnSrc("PourFigures");
ok("🔴 62d: each flag in the editor is a margin line with its shape and its words (the place said)",
   pf.includes('<RowStatus word={x.text} tone={POUR_RED.includes(x.code) ? "bad" : "warn"} /></div>)}') && pf.includes("note-line pour-flag-line")
   && !pf.includes('style={{ color: POUR_RED.includes(x.code) ? "var(--bad-text)" : "var(--warn-text)" }}>{x.text}</p>'));

// ---------------------------------------------------------------- 62c: Stockpiles
const sp = fnSrc("StockpilesPage");
ok("🔴 62c: Stock count is a ruled section, not a box in the card", sp.includes('data-stock-count-sec="1"') && !sp.includes("rounded-lg border p-3")
   && html.includes(".sp-sec{border-top:1px solid var(--ink);"));
ok("🔴 62c: Capacity is said once (at the right): the sub-line keeps the month's planned use only",
   sp.includes('data-stock-sub="1">{`Planned use, ${mw}: ${stockTxt(pu)} ${u}`}</div>') && !/Capacity \{stockTxt\(sp\.capacity_qty\)\} \{u\}<\/div>/.test(sp));
ok("🔴 62c: 'tonnes a month', never 't a month'", sp.includes("· {stockUnitWords(u)} a month, laid on the works") && /const stockUnitWords = \(u\) => \(\{ t: "tonnes"/.test(html));
ok("🔴 62c: Save count is an outline", sp.includes('<button type="button" className="btn-out" onClick={saveCount}'));
ok("62c: 'Measured stock, t' carries the unit in its label", sp.includes("Measured stock, {u}"));
ok("🔴 62c: the axis reads \"29 Dec '25\"", sp.includes(`labels: spW.map(w => stockWeekWord(w.from) + " '" + (w.from || "").slice(2, 4))`));
ok("🔴 62c: the run-out week a warning diamond, each week over the bad square",
   sp.includes('pointStyle: spW.map(w => w.over ? "rect" : w.from === runOut ? "rectRot" : "circle")')
   && sp.includes('pointBackgroundColor: spW.map(w => w.over ? tok("--red", "#DC2626") : tok("--gold", "#D97706"))'));
ok("🔴 62c: 'now' on the chart at 12 px (the type floor)", sp.includes(`"600 12px 'IBM Plex Sans'`) && !sp.includes(`"600 11px 'IBM Plex Sans'`));
let stockChartEnd = null;
try { stockChartEnd = new Function(constSrc("STOCK_TAIL_WEEKS") + "\n" + fnSrc("stockChartEnd") + "; return stockChartEnd;")(); } catch (e) {}
const wks = (pat) => pat.split("").map(c => ({ balance_end: c === "x" ? 100 : 0 }));
ok("🔴 62c: the chart stops nine weeks after the last week holding stock",
   stockChartEnd && stockChartEnd(wks("xxxx" + ".".repeat(40)), 0) === 13, stockChartEnd ? String(stockChartEnd(wks("xxxx" + ".".repeat(40)), 0)) : "no function");
ok("...never before now (or the last record), never past the plan's end; stock to the end keeps every week",
   stockChartEnd && stockChartEnd(wks("xx" + ".".repeat(40)), 30) === 31 && stockChartEnd(wks("xxxx..."), 0) === 7 && stockChartEnd(wks("xxxxxxx"), 0) === 7);

// ---------------------------------------------------------------- 62a: the Simulation at a desk
const simPage = fnSrc("SimulationPage");
ok("🔴 62a: 'Plan' over the title, as every Plan page; 'Staff only.' leaves the subtitle (the i says it)",
   simPage.includes('<PageHeader title="Simulation" kicker="Plan" subtitle="An average working day, lorry by lorry, at every gate and on site."')
   && !simPage.includes("on site. Staff only.") && /"dash\.sim": \{[^\n]*Staff only\./.test(html));
let simNowOrder = null;
try { simNowOrder = new Function(constSrc("simNowOrder") + "; return simNowOrder;")(); } catch (e) {}
const G = [{ gate_id: "A", arrivals: 90, queue_start: null }, { gate_id: "B", arrivals: 20, queue_start: 400 }, { gate_id: "C", arrivals: 50, queue_start: null }];
ok("🔴 62a: Gates now in the wall's order: a gate that queues in the day first, then the busiest",
   simNowOrder && simNowOrder(G).map(g => g.gate_id).join("") === "BAC", simNowOrder ? simNowOrder(G).map(g => g.gate_id).join("") : "no function");
const player = fnSrc("SimPlayer");
const gatesNow = between('<div className="sim-card-h">Gates now</div>', "</tbody></table>");
ok("🔴 62a: the holding area is out of Gates now", gatesNow.length > 0 && !gatesNow.includes("data-sim-now-holding") && !gatesNow.includes("hbadge"));
ok("🔴 62a: 'Lost in the day, min' in Gates now and Stations now (no 'Min lost')",
   gatesNow.includes('<th scope="col" className="num">Lost in the day, min</th>') && !player.includes(">Min lost<"));
ok("🔴 62a: the gate's shape beside its name (a diamond while lorries wait, the ok dot while none), the count plain",
   gatesNow.includes('<span className={"row-st sim-now-st rs-" + (n.w > 0 ? "warn" : "ok")}') && gatesNow.includes('<td className="num">{n.w}</td>'));
const holdSec = between('data-sim-holding-sec="1"', '<div className="sim-tl-top">');
ok("🔴 62a: the holding areas are their own section under Gates now, one line each",
   player.indexOf('data-sim-holding-sec="1"') > player.indexOf('<div className="sim-card-h">Gates now</div>')
   && holdSec.includes('<div className="sim-card-h">Holding areas</div>') && holdSec.includes('{h.name}{(h.served || []).length > 0 && <span data-sim-hold-for="1"> · for {andList(h.served.map(s => s.name))}, {h.call} at a time</span>} · {simHoldLine(h, D)}'));
let andList = null, simHoldLine = null;
try {
  andList = new Function(constSrc("andList") + "; return andList;")();
  simHoldLine = new Function("simHoldWords", constSrc("simHoldLine") + "; return simHoldLine;")(() => "None waited this day.");
} catch (e) {}
ok("62a: 'A', 'A and B', 'A, B and C'; the area's words lower case with no full stop inside the line",
   andList && andList(["A"]) === "A" && andList(["A", "B"]) === "A and B" && andList(["A", "B", "C"]) === "A, B and C"
   && simHoldLine && simHoldLine({}, {}) === "none waited this day");
ok("🔴 62a: a site no lorry reaches is one line in On site, not a table of zeros",
   simPage.includes('<div key={x.location_id} className="ct-note sim-site-none" data-sim-onsite-none={x.location_id}>{x.name} · no lorries this day</div>'));

// ---------------------------------------------------------------- 62a: the figures line, the Scenario band, Gates now's fold
ok("🔴 62a: the figures line as drawn: the month (', the busiest month' when it is), the day, the loads, the conditions, an i",
   simPage.includes('const dayWords = D && D.loads > 0 ? `${D.label}${busiestHere ? ", the busiest month" : ""} · ${simDayWords(D)} · ${grp(D.loads)} loads` : "";')
   && simPage.includes('` · no deliveries ${D.bands.words}`') && simPage.includes('<InfoTip id="sim.day" value={dayInfo} />')
   && simPage.includes('const dayInfo = D && D.loads > 0 ? [`${grp(D.gate_arrivals)} arrivals at the gates.`, ...(D.notes || [])] : [];')
   && !simPage.includes('data-sim-note="1"') && !simPage.includes(': "spread evenly"}'));
ok("🔴 62a: the i's words are 30 or fewer", (() => { const m = html.match(/"sim\.day": \{ title: "This day", text: "([^"]+)"/); return !!m && m[1].split(/\s+/).length <= 30; })());
let simScnChanged = null;
try { simScnChanged = new Function((html.match(/\nconst SIM_SC0 = [\s\S]*?\}\);\n/) || [""])[0] + constSrc("SIM_SC_VIEW") + "\n" + (html.match(/\nconst simScnChanged = [\s\S]*?\n  return strip\(sc\) !== strip\(SIM_SC0\(\)\); \};/) || [""])[0] + "; return { simScnChanged, SIM_SC0 };")(); } catch (e) { fail.push("simScnChanged: " + e.message); }
ok("🔴 62a: the Scenario reads 'as planned' for the plan (a scale, a week or a day picked is not a change), 'changed' once a what-if differs",
   simScnChanged && !simScnChanged.simScnChanged(simScnChanged.SIM_SC0()) && !simScnChanged.simScnChanged({ ...simScnChanged.SIM_SC0(), scale: "day", date: "2026-11-26" })
   && simScnChanged.simScnChanged({ ...simScnChanged.SIM_SC0(), arrivals: "rush" }) && simScnChanged.simScnChanged({ ...simScnChanged.SIM_SC0(), holding: false })
   && !simScnChanged.simScnChanged({ ...simScnChanged.SIM_SC0(), pour: { ...simScnChanged.SIM_SC0().pour, gate: "G007" } }));
const scn = html.slice(html.indexOf("const SimScenario = React.memo("), html.indexOf("const SimScenario = React.memo(") + 2400);
ok("🔴 62a: the band is one line while shut ('Scenario · as planned · Change…'), its fields kept in the page; open and 'changed' once anything differs",
   scn.includes('<details className="sim-card sim-scn" data-sim-scenario="1" data-sim-scn-state={changed ? "changed" : "planned"} open={isOpen}')
   && scn.includes('<b>Scenario</b> <span className="sim-scn-state">· {changed ? "changed" : "as planned"}</span>')
   && scn.includes('<span className="sim-scn-go" aria-hidden="true">Change…</span>') && scn.includes("const isOpen = open || changed || !!msg;"));
let simNowSplit = null;
try { simNowSplit = new Function(constSrc("SIM_NOW_SHOWN") + "\n" + (html.match(/\nconst simNowSplit = [\s\S]*?return \{ shown, rest \}; \};/) || [""])[0] + "; return simNowSplit;")(); } catch (e) {}
const G8 = Array.from({ length: 8 }, (_, i) => ({ gate_id: "G" + i, queue_start: i === 7 ? 400 : null }));
ok("🔴 62a: Gates now shows five and every gate that queues in the day; the rest (none ever waiting) in a fold",
   simNowSplit && simNowSplit(G8).shown.map(g => g.gate_id).join() === "G0,G1,G2,G3,G4,G7" && simNowSplit(G8).rest.length === 2
   && player.includes('<summary>{split.rest.length} more gate{split.rest.length === 1 ? "" : "s"}, none waiting</summary>'));

// ---------------------------------------------------------------- 62b: the phone
const phl = fnSrc("SimPhoneList");
ok("🔴 62b: two figures from the head's gate in a ruled strip: Busiest hour, and Waiting past a check-in (at, from)",
   simPage.includes('<div className="la-fig-label">Busiest hour</div>') && simPage.includes('<div className="la-fig-label">Waiting past a check-in</div>')
   && simPage.includes('at {simHM(peak.at)}{peak.from != null ? `, from ${simHM(peak.from)}` : ""}') && fnSrc("simPeak").includes("gid: g.gate_id, from: g.bottleneck_at") && fnSrc("simPeak").includes("from: st.bottleneck_at"));
ok("🔴 62b: flagged gates first; every card the page's own status; 'up to N at HH:MM'; no 'busiest' on a card",
   phl.includes('const rank = (g) => g.flag === "red" ? 0 : g.flag === "amber" ? 1 : 2;') && phl.includes("(rank(a) - rank(b)) ||")
   && phl.includes("up to {g.most_waiting} at {simHM(g.most_at)}") && !phl.includes("busiest <span") && !/"(Queue|Clear)"/.test(phl));
ok("🔴 62b: the fold in ink; the caveat once, at the foot; a team reads whose lorries",
   html.includes(".sim-pmore>summary{cursor:pointer;font-size:14px;color:var(--ink);") && simPage.includes('<div className="ct-note" data-sim-phone="1">A planning view, not a record.</div>')
   && simPage.includes("{!phone && <span className=\"sim-tag\"") && simPage.includes("Every ${TEAM().toLowerCase()}'s lorries at each gate."));

console.log(`ui_fix_g8_sim_stock_pours: ${pass} passed, ${fail.length} failed`);
fail.forEach(f => console.log("  FAIL " + f));
process.exit(fail.length ? 1 : 0);
