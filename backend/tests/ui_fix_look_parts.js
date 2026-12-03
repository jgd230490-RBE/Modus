/*
 * ui_fix_look_parts.js — 30 Nov 2026, L4 T33 (branch claude/l4-app-look-parts): the app's shared parts in Wayscope's own look.
 *
 *   Stage 2 is G5's cards 33a to 33f (tabs, months, sign-in links, the Simulation's tags and statuses, Abnormal loads'
 *   categories, Submit and the Carbon planner), checked at the end.
 *   Stage 1 is T26's nine cards (John: "Yes, as recommended" to Q1 to Q9, 30 Nov):
 *     1 one filled button a screen: a row's next step and a page action while its own form is open are sign-blue OUTLINES (.btn-out)
 *     2 Configuration: the form runs the full width; "changed from the defaults" plain words; the raw settings for an admin only,
 *       without the developers' notes; notes are margin lines, never amber boxes
 *     3 one table head: the words over a 1 px ink rule, on the page's own ground
 *     4 one black floating shadow; the guide strip and card solid ink panels; no glow
 *     5 the map canvases draw their words in IBM Plex Sans
 *     6 one focus ring (2 px sign blue, 2 px off; the panel's light words on an ink panel); accent-color; the haul buttons outlines
 *     7 a picked row the 10 % tint; ink driver bars; Submit's, Costing's, the route restrictions' and the haul panel's boxes margin lines
 *     8 links sign blue; every Delete red, last, in a ⋯, asking first
 *     9 the account menu's two-step line in sentence case; one filter row, a word over every control, "Any", the count under it
 *
 * Its own file (BUILD.md rule 3). Source checks, each failing on main d1eeeae. Pass a path to check another copy of the page.
 */
const fs = require("fs");
const path = require("path");

let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra ? "  " + extra : "")); };

const ROOT = path.resolve(__dirname, "..", "..");
const FILE = process.argv[2] || path.join(ROOT, "frontend", "index.html");
const html = fs.readFileSync(FILE, "utf8").replace(/\r\n?/g, "\n");
const css = html.slice(0, html.indexOf("</style>"));
const code = html.slice(html.indexOf("</style>"));
const between = (s, a, b) => { const i = s.indexOf(a); if (i < 0) return ""; const j = s.indexOf(b, i + a.length); return s.slice(i, j < 0 ? undefined : j); };
const fn = (name) => between(code, "function " + name + "(", "\nfunction ");

// ---------------------------------------------------------------- card 1: one filled button a screen
ok("🔴 1: the outline button is one class — surface ground, sign blue words and a 1 px sign blue edge, 600 weight; small sizes beside it",
   css.includes(".btn-out{display:inline-block;padding:6px 13px;border-radius:6px;background:var(--surface);color:var(--navy);border:1px solid var(--navy);font-size:14px;font-weight:600;")
   && /\.btn-out:hover\{background:var\(--navy-soft\);color:var\(--navy\);\}/.test(css) && /\.btn-out\.btn-sm\{/.test(css) && /\.btn-out\.btn-xs\{/.test(css));
const al = fn("AbnormalPage");
ok("🔴 1: Abnormal loads — a row's forward step is an outline; the page's own button turns outline while its form or settings are open",
   al.includes('{forwardOf(m) && <button type="button" className="btn-out btn-sm mr-1"') && !al.includes('className="btn-pri btn-sm mr-1"')
   && al.includes('className={form || showSettings ? "btn-out" : "btn-pri"}'), al ? "" : "no AbnormalPage");
const fc = fn("ForecastsPage") || between(code, "function Forecasts", "\nfunction ");
ok("🔴 1: Forecasts — Approve on a row is an outline, shown only while the line is neither approved nor rejected; a rejected line is approved again from the ⋯, asking first",
   fc.includes('className="btn-out btn-sm mr-1">Approve</button>') && !fc.includes('className="btn-pri btn-sm mr-1">Approve</button>')
   && fc.includes('data-fc-reapprove={g.key} onClick={() => { if(window.confirm("Put this line back in the plan?")) setStatus(g, "Approved"); }}>Approve…</button>'));
ok("🔴 1: Locations / Zones — a gate's and an area's Save, '+ Add location' and '+ Draw zone' are small outlines, not accent fills",
   /<button onClick=\{saveGate\} className="btn-out btn-xs"/.test(code) && /<button onClick=\{saveArea\} className="btn-out btn-xs"/.test(code)
   && /<button onClick=\{startAdd\} className="btn-out btn-xs"/.test(code) && /<button onClick=\{startNewZone\} disabled=\{zoneBusy\} className="btn-out btn-xs/.test(code));
ok("🔴 1: the location editor's Delete is red WORDS on an outline (btn-sec), never a red fill",
   code.includes('className="ml-auto btn-sec" style={{ color: "var(--red)" }}>Delete</button>') && !/text-white[^\n]{0,200}background: "var\(--red\)"[^\n]{0,80}>Delete</.test(code));

// ---------------------------------------------------------------- card 2: Configuration
const cf = fn("ConfigPage");
ok("🔴 2: the form runs the section's width at a desk (200 px list, then the rest)",
   css.includes(".cfg-grid{display:grid;grid-template-columns:200px minmax(0,1fr);") && !css.includes("minmax(0,800px)"));
ok("🔴 2: 'changed from the defaults' is plain words, no chip",
   cf.includes('<span data-cfg-differs="1">changed from the defaults</span>') && !cf.includes('label="changed from the defaults"'));
ok("🔴 2: Everything (JSON) is an admin's only",
   cf.includes('.concat(canSave ? [["raw", "Everything (JSON)"], ["orgfile", "Organisation file"]] : [])'));
ok("🔴 2: the raw view leaves out the developers' notes ('_' keys holding words) and a save puts them back",
   /const cfgIsNote = \(k, v\) => /.test(code) && /function cfgNotesOut\(o\)\{/.test(code) && /function cfgNotesBack\(edited, from\)\{/.test(code)
   && cf.includes("cfgNotesOut(") && cf.includes("cfgNotesBack("));
{
  // the three helpers run: notes out, a typed change kept, the notes back where they were; "_default" (a block of settings, as in the seed) stays
  const src = between(code, "const cfgIsNote = ", "\nfunction cfgNotesBack(") + between(code, "\nfunction cfgNotesBack(", "\n}\n") + "\n}\n";
  let h = null; try { h = new Function(src + "; return { cfgNotesOut, cfgNotesBack };")(); } catch (e) { h = null; }
  const doc = { _note: "for developers", _README: ["a", "b"], vehicles: { _default: { kg: 2 }, _emissions_basis: "DESNZ", tipper: { kg: 1 } }, list: [{ _note: "x", v: 2 }] };
  const out = h ? h.cfgNotesOut(doc) : null;
  const typed = out ? JSON.parse(JSON.stringify(out)) : null;
  if (typed) typed.vehicles.tipper.kg = 5;
  const back = h ? h.cfgNotesBack(typed, doc) : null;
  ok("🔴 2: ...run: the notes leave the raw view, '_default' stays, a typed figure is kept and the notes come back in place",
     !!out && !("_note" in out) && !("_README" in out) && !!out.vehicles._default && out.vehicles._default.kg === 2 && !("_emissions_basis" in out.vehicles) && !("_note" in out.list[0])
     && !!back && back._note === "for developers" && back._README.length === 2 && back.vehicles._emissions_basis === "DESNZ" && back.vehicles.tipper.kg === 5,
     JSON.stringify(out));
  // 2 Dec 2026 (l4-g5's question): the raw view typed into with nothing changed must give back the settings exactly, key for key in
  // their order, a note inside a list's row included: the page compares JSON text, so a re-ordered key read as "unsaved changes"
  const same = out ? JSON.parse(JSON.stringify(out)) : null;
  const round = h && same ? h.cfgNotesBack(same, doc) : null;
  ok("🔴 2: ...run: the raw view typed into with nothing changed gives back the settings exactly (the notes in their place, a list row's note kept), so no 'unsaved changes'",
     !!round && JSON.stringify(round) === JSON.stringify(doc) && !!back && Object.keys(back.vehicles).join() === "_default,_emissions_basis,tipper" && back.list[0]._note === "x",
     JSON.stringify(round));
}
ok("🔴 2/7: a note is a margin line — a 2 px rule at its left, no ground; a warning one is amber WORDS",
   css.includes(".note-line{border-left:2px solid var(--line-2);padding:2px 0 2px 10px;font-size:14px;color:var(--ink);margin:0 0 12px;}")
   && css.includes(".note-line.warn-line{color:var(--warn-text);}") && !/\.note-line\{[^}]*background/.test(css));
ok("🔴 2: Data's 'routing is not set up' is a warning margin line, not an amber box",
   code.includes('<div className="note-line warn-line" data-routing-off="1">'));

// ---------------------------------------------------------------- card 3: one table head
ok("🔴 3: a table head is its words over a 1 px INK rule, on the page's ground (no grey band)",
   /\.tbl th\{position:sticky;top:0;z-index:1;background:var\(--bg\);color:var\(--muted\);[^}]*border-bottom:1px solid var\(--ink\);/.test(css)
   && !/\.tbl th\{[^}]*background:var\(--surface-2\)/.test(css));
ok("3: Config's vehicle table holds its name column on the same ground",
   css.includes(".tbl.cfg-veh th:first-child,.tbl.cfg-veh td.cfg-veh-name{position:sticky;left:0;z-index:2;background:var(--bg);"));

// ---------------------------------------------------------------- card 4: one floating shadow, solid ink panels
ok("🔴 4: ONE floating shadow token — black, 0 4px 12px at 28 % (60 % in Dark)",
   css.includes("--float-shadow:0 4px 12px rgba(0,0,0,.28);") && css.includes("--float-shadow:0 4px 12px rgba(0,0,0,.6);"));
const floats = ["row-menu-list", "rail-tip", "work-list", "info-pop", "ws-toast"];
ok("🔴 4: the menus, tips, the Working list, the 'i' pop-up and the toast take it",
   floats.every(c => new RegExp("\\." + c + "\\{[^}]*box-shadow:var\\(--float-shadow\\)").test(css)), floats.filter(c => !new RegExp("\\." + c + "\\{[^}]*box-shadow:var\\(--float-shadow\\)").test(css)).join(","));
ok("🔴 4: the guide strip and the guide card are solid ink panels with no blur",
   /\.guide-strip\{[^}]*background:var\(--popover-bg\);color:var\(--popover-fg\);/.test(css)
   && /\.guide-card\{[^}]*background:var\(--popover-bg\);/.test(css) && !/\.guide-(card|strip)\{[^}]*backdrop-filter/.test(css));
ok("4: the sign-in card has no shadow; the Carbon planner's pinned result is a ruled line, not a box",
   !/\.auth-card\{[^}]*box-shadow:(?!none)/.test(css) && code.includes('data-pinned-result="1"'));

// ---------------------------------------------------------------- card 5: the canvases' type
ok("🔴 5: the app map's drawn signs (the 'H' and a limit's figure) are IBM Plex Sans, like every other canvas; none draws in bare system-ui",
   code.includes(`x.font = "700 20px 'IBM Plex Sans', system-ui, sans-serif"`) && code.includes("x.font = `700 ${String(text).length > 4 ? 13 : 16}px 'IBM Plex Sans', system-ui, sans-serif`")
   && !/\.font\s*=\s*[`"'][^`"']*\dpx system-ui/.test(code) && !/\.font\s*=\s*[`"'][^`"']*Inter\b/.test(code));

// ---------------------------------------------------------------- card 6: one focus ring, accent-color
ok("🔴 6: one focus ring for the page — 2 px sign blue, 2 px off — and the browser's own ticks and radios in sign blue",
   css.includes("html{accent-color:var(--navy);}") && css.includes(":focus-visible{outline:2px solid var(--navy);outline-offset:2px;}"));
ok("🔴 6: ...on an ink panel the ring takes the panel's light words' colour",
   /\.row-menu-list :focus-visible[^{]*\{outline-color:var\(--popover-fg\)/.test(css) || /\.guide-strip :focus-visible[^{]*\{[^}]*var\(--popover-fg\)/.test(css));
ok("🔴 6: no focus rule is left on the accent (orange is the brand only)",
   !/:focus(-visible|-within)?\{[^}]*outline:2px solid var\(--action\)/.test(css));
ok("🔴 6: the haul-road buttons are outlines with a dashed haul sample; no text-white on var(--haul-text) and no dark rule for one",
   css.includes(".btn-haul::before{") && (code.match(/btn-out btn-xs btn-haul/g) || []).length >= 3 && code.includes('className="btn-out btn-sm btn-haul"')
   && !code.includes('background: "var(--haul-text)"') && !css.includes('.text-white[style*="var(--haul-text)"]'));

// ---------------------------------------------------------------- card 7: picked rows, bars, boxes
ok("🔴 7: a picked table row is the 10 % sign blue tint", css.includes(".tbl tr.is-picked td{background:var(--navy-soft);"));
ok("🔴 7: the Carbon planner's driver bars are ink", code.includes('data-driver-bar="1"') && /data-driver-bar="1"[^\n]*background: "var\(--ink\)"/.test(code));
ok("🔴 7: Submit's material, warnings and caution notes are margin lines without the ⚠ glyph",
   code.includes('data-submit-note="material"') && code.includes('data-submit-note="warnings"') && code.includes('<div className="note-line warn-line" data-submit-note="caution">')
   && !/data-submit-note="[^"]+"[^\n]*bg-amber-50/.test(code));
ok("🔴 7: the route restrictions box and the haul panel have no tinted ground",
   code.includes('<div className="note-line mb-3" data-restrictions-box={tone.shape || "none"}>') && code.includes('<div className="note-line space-y-2.5" data-haul-panel="1">'));

// ---------------------------------------------------------------- card 8: links and Delete
ok("🔴 8: every text link is sign blue — .link-btn, the CLP fold, the abnormal loads' details",
   /\.link-btn\{[^}]*color:var\(--navy\);/.test(css) && /\.clp-fold\{[^}]*color:var\(--navy\);/.test(css) && /\.al-det-btn\{[^}]*color:var\(--navy\);/.test(css));
ok("🔴 8: Delete is red, last, in a ⋯: a concern's personal details, a CLP note, a reviewer's task and note",
   code.includes("<RowMenu name={`the personal details of ${one.id}`}>") && code.includes(">Delete the personal details now…</button></RowMenu>")
   && code.includes("<RowMenu name={`the note by ${n.by}, ${clpWhen(n.at)}`}>") && code.includes("<RowMenu name={`the task ${x.words.slice(0, 60)}`}>")
   && code.includes("<RowMenu name={`your note of ${clpWhen(x.at)}`}>"));

// ---------------------------------------------------------------- card 9: account menu, filter rows
ok("🔴 9a: the account menu says 'Two-step sign-in · on' in sentence case with a green dot; none left reads with an amber diamond",
   code.includes('<h6 className="acct-two-h" style={{ padding: 0 }}>Two-step sign-in · <span className="acct-on" data-two-step-on="1">on</span></h6>')
   && /\.acct-none\{color:#FBBF24;\}/.test(css));
ok("🔴 9b: one filter row — a 12 px caption word over every control, the controls' feet aligned",
   css.includes(".filter-row{display:flex;flex-wrap:wrap;align-items:flex-end;") && /\.fl-f>\.fl-w\{font-size:12px;[^}]*color:var\(--muted\);/.test(css));
ok("🔴 9b: Forecasts — Search, Status, Team and Discipline each under its word, 'Any' when nothing is picked",
   fc.includes('<label className="fl-f"><span className="fl-w">Search</span>') && fc.includes('<label className="fl-f"><span className="fl-w">Status</span>')
   && fc.includes('<span className="fl-w">Discipline</span>') && (fc.match(/<option value="ALL">Any<\/option>/g) || []).length >= 3
   // NARROWED 2 Dec 2026 (main 03c5db5, PR #364 T39): the box's hint is T39's "Search lines", its full words the box's name; the word over it stays
   && fc.includes('placeholder="Search lines" aria-label="Search forecast lines by route, place, material or submitter"')
   && fc.includes('{discs.map(d => <option key={d} value={d}>{discLabel(d)}</option>)}'));
const cn = fn("ConcernsPage") || between(code, "function Concerns", "\nfunction ");
ok("🔴 9b: Concerns — Status, Kind, Route and Month under their words, 'Any', the count under the row",
   cn.includes('<div className="filter-row" style={{ marginBottom: 4 }} data-concern-filters="1">') && (cn.match(/<option value="">Any<\/option>/g) || []).length === 3
   && cn.includes('data-filter-count="1">{list.length} shown · {data.new || 0} new</p>'));
ok("🔴 9b: the Dashboard — From, To, Team and Status under their words, Team and Status 'Any'",
   code.includes('<label className="fl-f"><span className="fl-w">From</span>') && code.includes('<label className="fl-f"><span className="fl-w">To</span>')
   && code.includes('<option value="All">Any</option>') && code.includes('{s === "All" ? "Any" : s}'));

// ================================================================ stage 2: G5's cards 33a to 33f (John: "Yes, as recommended", 30 Nov 20:39 UTC)
ok("🔴 33a: a tab is its words and a 2 px sign blue line when chosen: no box, no corner, no ground; the row sits on a 1 px line",
   /\.ws-tab\{[^}]*border-radius:0;border:0;[^}]*background:none;color:var\(--muted\);/.test(css) && /\.ws-tabs\{[^}]*border-bottom:1px solid var\(--line\);/.test(css)
   && css.includes('.ws-tab[aria-selected="true"],.ws-tab[aria-current="page"],.ws-tab[aria-pressed="true"],.ws-on{background:none;color:var(--navy);box-shadow:inset 0 -2px 0 var(--navy);}'));
ok("🔴 33a: a stockpile tab's flag is the status shape and a sentence-case word ('Runs out …' diamond, 'Over …' square); no dots",
   code.includes('`${bad ? "Over" : "Runs out"} ${stockWeekWord(pr.from)} ${pr.from.slice(0, 4)}`') && code.includes('<RowStatus tone={bad ? "bad" : "warn"} word={word} />')
   && !css.includes(".sp-dot") && !code.includes("sp-dot"));
ok("33a: the stockpile's year tabs are the same part, in a tab row", code.includes('<div className="ws-tabs mb-2" role="group" aria-label="Year">'));
ok("🔴 33b: a chosen month is the 10 % sign blue tint, a sign blue line and words; no black block left",
   css.includes(".mo-pick.mo-on{background:var(--navy-soft);border-color:var(--navy);color:var(--navy);font-weight:600;}")
   && !code.includes("bg-slate-800 text-white border-slate-800") && (code.match(/<MonthPick /g) || []).length === 2);
ok("🔴 33b: the month's box is a real checkbox a keyboard reaches (sr-only, a ring on its label), not display:none",
   /function MonthPick\(/.test(code) && between(code, "function MonthPick(", "\n}\n").includes('<input type="checkbox" className="sr-only"')
   && css.includes(".mo-pick:focus-within{outline:2px solid var(--navy);outline-offset:2px;}"));
ok("🔴 33b: a reader reads the chosen months as words", between(code, "function MonthPick(", "\n}\n").includes('if(ro) return <div className="text-sm text-slate-800 mt-1" data-month-words="1">{on.length ? on.map(n => MONTHS[n - 1]).join(", ") : "None"}</div>;'));
ok("🔴 33c: the sign-in pages' links are sign blue and underlined",
   /\.auth-links button\{[^}]*color:var\(--navy\);text-decoration:underline;/.test(css) && /\.auth-back\{[^}]*color:var\(--navy\);text-decoration:underline;/.test(css));
ok("🔴 33d: the Simulation's tag is caption words with no fill, 'Planning view · not a record'; the three 'a what-if' tags are gone",
   /\.sim-tag\{display:inline-block;font-size:13px;font-weight:400;color:var\(--muted\);/.test(css) && !/\.sim-tag\{[^}]*background/.test(css)
   && code.includes('<span className="sim-tag" data-sim-tag="1">Planning view · not a record</span>') && !code.includes('<span className="sim-tag">a what-if</span>'));
ok("🔴 33d: a traffic limit's state is a shape and a sentence-case word, never OVER / NEAR capitals",
   code.includes('<RowStatus tone={t.state === "over" ? "bad" : "warn"} word={t.state === "over" ? "Over the limit" : "Near the limit"} />') && !code.includes('"OVER" : "NEAR"'));
ok("🔴 33d: a row with a queue is ink; its Waiting cell carries the square and the count",
   css.includes(".sim-now tr.sim-q td{color:var(--ink);}") && !/\.sim-now tr\.sim-q td\{[^}]*var\(--red\)/.test(css)
   // NARROWED 3 Dec 2026 (L4 G8 card 62a): the side's Gates now carries the shape beside the gate's name (a diamond while lorries
   // wait, the ok dot while none) and the count plain; the big screen's table keeps the square and "n waiting"
   && (code.match(/<RowStatus tone="bad" word=\{`\$\{n\.w\} waiting`\} \/>/g) || []).length === 1
   && code.includes('<span className={"row-st sim-now-st rs-" + (n.w > 0 ? "warn" : "ok")} data-row-status={n.w > 0 ? "warn" : "ok"}>'));
ok("🔴 33d: 'checked in after the last open minute' takes the diamond and amber words on its line",
   code.includes('<div className="sim-sub sim-warn warn-line" data-sim-late={g.late}><span>{g.late} checked in after the last open minute</span></div>'));
ok("🔴 33e: Abnormal loads' category words are the text colour, bold kept; no purple, cyan or sign blue",
   css.includes(".al-so,.al-vr1,.al-stgo,.al-cu{color:var(--ink);}") && !/\.al-(so|vr1|stgo|cu)\{color:#/.test(css) && !css.includes('html[data-theme="dark"] .al-so') && /\.al-chip\{[^}]*font-weight:600;/.test(css));
const sub = between(code, "\nfunction Matrix(", "\nfunction ");
ok("🔴 33f: Submit has the 'Plan' place line, the route reference as plain text and the other lines' note as a 13 px margin line",
   sub.includes('<PageHeader title="Submit forecast" kicker="Plan"') && sub.includes('data-route-ref="1"') && sub.includes('data-team-locked="1"') && !sub.includes("bg-slate-50 border border-slate-200 text-sm font-medium")
   && sub.includes('<div className="note-line" style={{ fontSize: 13 }} data-submit-siblings="1">'));
ok("🔴 33f: 'Months left blank are cleared' is gone; a warning says how many stored months a save would clear, only when it would",
   !sub.includes("Months left blank are cleared") && sub.includes("const [stored, setStored] = useState([]);")
   && sub.includes("const n = stored.filter(mi => mi >= mLo && mi <= mHi && !(+vals[mi] > 0)).length;")
   && sub.includes('<div className="note-line warn-line" data-submit-clears={n}><span>Saving clears {n} month{n === 1 ? "" : "s"} already stored.</span></div>')
   && sub.includes("setStored(cells.filter(c => c.quantity > 0).map(c => c.month_index));"));
ok("🔴 33f: the Carbon planner starts at Forecasts' left edge, still one column",
   (code.match(/<div className="max-w-7xl mx-auto p-6 carbon-col">/g) || []).length === 2 && css.includes(".carbon-col>*{max-width:56rem;}") && !code.includes('"max-w-4xl mx-auto p-6"'));

// ---------------------------------------------------------------- 1 Dec 2026: the independent reviewer's findings, fixed
ok("🔴 review 1: Submit's caution is a warning margin line whose FIRST child is a span, so the diamond draws",
   sub.includes('<span className="font-semibold block">{caution.message}</span>') && !sub.includes('<div className="font-semibold"><span>{caution.message}</span></div>'));
ok("🔴 review 2: a ring inside a clipping parent stays inset (the unit switch, the phone tabs, the phone's More sheet); elsewhere the 2 px offset",
   css.includes(".unit-sw-seg button:focus-visible{outline:2px solid var(--navy);outline-offset:-2px;}")
   && css.includes(".phone-tab:focus-visible{outline:2px solid var(--navy);outline-offset:-3px;}")
   && css.includes(".phone-more-item:focus-visible{outline:2px solid var(--navy);outline-offset:-2px;}"));
ok("🔴 review 3: on the Simulation's big screen a status in the tables scales with them",
   css.includes(".sim-wall .row-st{font-size:inherit;}"));
ok("🔴 review 4 (33a): Users' tabs sit on the tab row's line (.ws-tabs)",
   code.includes('<nav className="ws-tabs mb-4" aria-label="Users sections">') && !code.includes('<nav className="flex flex-wrap gap-2 mb-4" aria-label="Users sections">'));
ok("🔴 review 5 (33d): the scenario's tag in the card's words, a middle dot",
   code.includes('<span className="sim-tag">On screen only · not saved</span>') && !code.includes("on screen only, not saved"));
ok("🔴 review 8 (33c): a sign-in link stays sign blue on hover (the underline goes, never the colour)",
   css.includes(".auth-back:hover{text-decoration:none;}") && css.includes(".auth-links button:hover{text-decoration:none;}") && !/\.auth-(back|links button):hover\{color/.test(css));
ok("🔴 T26 card 2 (Q-F10): an editor types a vehicle's name in the first column; no separate English column for anyone",
   cf.includes('<td className="cfg-veh-name" data-label="Vehicle">{ro ? <div') && cf.includes('<input className={inp + " font-medium"} data-cfg-vehname value=')
   && cf.includes('&& h !== "English")') && !cf.includes('data-label="English name"') && css.includes(".tbl.cfg-veh td.cfg-veh-name input{min-width:170px;}"));

console.log(`ui_fix_look_parts.js: ${pass} passed, ${fail.length} failed`);
if (fail.length) { fail.forEach(f => console.log("  FAIL: " + f)); process.exit(1); }
