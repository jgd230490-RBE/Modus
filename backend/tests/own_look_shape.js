// own_look_shape.js — the app's SHAPE in Wayscope's own look (claude/own-look-shape, Group B1, 24 Nov 2026).
// John's yes to the second and third own-look mockups (23 Nov 2026; notes own-look-build-1123 README "B1"): one corner (6 px,
// 3 px for a small inner piece), status as a shape and a word, tags as plain words, figures as a ruled strip, sections ruled
// not boxed, the place line in sentence case, small bars in ink, a chosen tab or day an underline only. Source-level checks
// on frontend/index.html; the CEILINGS at the end may only come down (PINNED_MAX style).
"use strict";
const fs = require("fs"), path = require("path");
const html = fs.readFileSync(path.join(__dirname, "..", "..", "frontend", "index.html"), "utf8").replace(/\r\n/g, "\n");
const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
const code = html.slice(html.indexOf("</style>"));
let pass = 0; const fail = [];
const ok = (name, cond, more) => { if (cond) pass++; else fail.push(name + (more !== undefined ? "  " + JSON.stringify(more) : "")); };
const count = (s, re) => (s.match(re) || []).length;

// ---------------------------------------------------------------- stage 1: one corner
ok("1 corner: the Tailwind config maps every rounded-* utility to the one 6 px corner and rounded-sm to the small 3 px",
   html.includes('borderRadius:{sm:"3px",DEFAULT:"6px",md:"6px",lg:"6px",xl:"6px","2xl":"6px"}'));
ok("1 corner: no rounded-full is left on the page (the pills took the one corner)", !/\brounded-full\b/.test(html));
// NARROWED 24 Nov 2026 (taking main 34e08ac in): the Working list's chip (999px) and its list (10px) are left out here
// (the Working list, 21 Nov mockup, waiting for John); they are counted in the stage 9 ceilings instead
const cssNoWork = css.replace(/\n  \.work-(chip|list)\{[^\n]*/g, "");
const radii = [...new Set((cssNoWork.match(/border-radius:[^;}"]*/g) || []).map(r => r.slice(14).trim()))].sort();
const allowed = ["6px", "3px", "0", "0 !important", "50%", "9px", "6px 6px 0 0", "0 0 6px 6px", "0 0 3px 3px"];
ok("1 corner: the stylesheet's corners are 6 px, the small 3 px, none, a round dot (50 %) and the count dot's 9 px only",
   radii.every(r => allowed.includes(r)), radii);
ok("1 corner: no 999px corner is left in the stylesheet but the Working chip's (the count dots are 9 px on an 18 px box)", !/border-radius:999px/.test(cssNoWork));
ok("1 corner: the demo bar's Guide button takes the 6 px corner (third mockup Q4), its colours unchanged",
   /\.demo-bar-guide\{[^}]*border-radius:6px;background:var\(--demo-btn-bg\);box-shadow:inset 0 0 0 1px var\(--demo-btn-ring\)/.test(css));
ok("1 corner: the count dots stay round (.rail-dot and the phone tab's count, 9 px on 18 px)",
   /\.rail-dot\{[^}]*height:18px;[^}]*border-radius:9px;/.test(css) && /\.phone-tab \.rail-count\{[^}]*border-radius:9px;/.test(css));
ok("1 corner: the info button stays a ring (50 %), no 999px", /\.ibtn\{[^}]*border-radius:50%;/.test(css));
const jsxR = [...new Set((code.match(/borderRadius: \d+/g) || []))].sort();
// NARROWED 26 Nov 2026 (taking main 4159b66 in): the Routes map legend's swatches (PR #325, the Routes rethink) are 2 px; counted
// here, not restyled (the own look's one corner is 6 px; the small 3 px and 2 px are swatches, not boxes)
ok("1 corner: inline corners in the script are the small 2 / 3 px swatches, the one 6 px or a legend dot (999 on a 10 px dot)",
   jsxR.every(r => ["borderRadius: 2", "borderRadius: 3", "borderRadius: 6", "borderRadius: 999"].includes(r)), jsxR);

// ---------------------------------------------------------------- stage 2: status = a shape and a word, no tint
ok("2 status: RowStatus draws an empty <i> (the shape, in CSS) and the word — no glyph, no RS_ICON",
   code.includes('<i aria-hidden="true"></i>{word}') && !code.includes("RS_ICON") && !/RS_[A-Z]+ = \{[^}]*"✓"/.test(code));
// NARROWED 26 Nov 2026 (B1 after): each shape drops to the first line's middle (margin-top in em), the diamond too
ok("2 status: dot = ok, diamond = warning, square = bad, ring = none (and draft), 10 px, the ring a 2 px stroke",
   /\.row-st i\{[^}]*width:10px;height:10px;margin-top:calc\(\.675em - 5px\);border-radius:50%;background:transparent;border:2px solid var\(--st-none\);\}/.test(css)
   && /\.row-st\.rs-ok i\{background:var\(--green\);border:0;\}/.test(css)
   && /\.row-st\.rs-warn i\{background:var\(--gold\);border:0;border-radius:0;width:9px;height:9px;margin:calc\(\.675em - 4\.5px\) 1px 0;transform:rotate\(45deg\);\}/.test(css)
   && /\.row-st\.rs-bad i\{background:var\(--red\);border:0;border-radius:0;\}/.test(css)
   && /\.row-st\.rs-draft i\{background:transparent;border:2px solid var\(--st-none\);\}/.test(css));
// NARROWED 24 Nov 2026 (taking main 34e08ac in): the tints are gone from the token blocks and from every status; the one
// place left that reads them is the Working list's chip on Light (the Working list, 21 Nov mockup, waiting for John), which
// keeps its own three beside its rules
const _noWork = html.replace(/\n  html\[data-theme="light"\]\{--st-ok-bg:#ECFDF5;--st-warn-bg:#FFFBEB;--st-bad-bg:#FEF2F2;\}/, "").replace(/\n  html\[data-theme="light"\] \.work-chip[^\n]*/g, "");
ok("2 status: the chip has no tint, no padding, no corner; the --st-*-bg tints are gone (only the Working chip reads them)",
   !/\.row-st(\.rs-\w+)?\{[^}]*(background|padding|border-radius)/.test(css) && !/--st-(ok|warn|bad|none)-bg/.test(_noWork));
ok("2 status: the second-text token for the ring and the none word, light #44464B and Dark #C9CACE",
   /--st-none:#44464B;/.test(css) && /--st-none:#C9CACE;/.test(css));
ok("2 status: the Look-ahead flag chips (.chip-st) take the same four shapes, 10 px (warning a diamond, bad a square)",
   /\.chip-st i\{width:10px;height:10px;border-radius:50%;/.test(css) && /\.chip-st i\[style\*="--gold"\]\{[^}]*transform:rotate\(45deg\);\}/.test(css)
   && /\.chip-st i\[style\*="--red"\]\{border-radius:0;\}/.test(css) && !/clip-path:polygon/.test(css.slice(css.indexOf(".chip-st"), css.indexOf(".chip-st") + 1200)));

// ---------------------------------------------------------------- stage 3: tags as plain words joined by "·"
ok("3 tags: .tg undoes a chip's tint, border, padding and corner (beats the old inline tints); tags side by side are joined by a middle dot",
   css.includes(".tg{background:none !important;border:0 !important;padding:0 !important;border-radius:0 !important;box-shadow:none !important;}")
   && css.includes('.tg:has(+ .tg)::after{content:"\\00B7";'));
ok("3 tags: a team, a workstream and a material are plain words in the second-text grey, with no colour of their own",
   code.includes('<span className="tg tg-plain text-xs font-semibold">{teamName(k)}</span>') && code.includes('<span className="tg tg-plain text-xs font-semibold">{ws}</span>')
   && code.includes('<span key={c} className="tg tg-plain text-xs whitespace-nowrap">{c}</span>') && css.includes(".tg-plain{color:var(--st-none) !important;}")
   && !code.includes("IPT_PALETTE_C[k] || \"#62656B\" }}>{teamName(k)}"));
ok("3 tags: a tag in the warning or bad words carries the status shape (diamond / square), so it is never colour alone; 'Avoided' (a kind) does not",
   /\.tg:not\(\.tg-ns\)\[style\*="--warn-text"\]::before,\.tg:not\(\.tg-ns\)\[style\*="--bad-text"\]::before\{content:"";display:inline-block;width:9px;height:9px;/.test(css)
   && css.includes('.tg:not(.tg-ns)[style*="--warn-text"]::before{transform:rotate(45deg);}')
   /* REVERSED 3 Dec 2026 (L4 G8 T65, card 64c; John's yes to l4-g8's five answers): no "Avoided" tag is left: the Routing cell reads "Routes avoid it" in the text colour */
   && !code.includes('>Avoided</span>') && code.includes("return <span>Routes avoid it{nDiv > 0 && <>"));
// NARROWED 24 Nov 2026: 24 -> 23, the Routes vehicle chips are the status chip (RowStatus), no longer a tag
// NARROWED 26 Nov 2026 (the five amber words): 23 -> 22, the Routes "Diverted" chip is the status chip
ok("3 tags: every former pill span carries .tg (22), none is left without it; the two controls with a chip's classes (a season month, a button) do not",
   // NARROWED 3 Dec 2026 (L4 G8 T65, card 64c; John's yes to l4-g8's five answers): 22 -> 16, the Zones Routing cell's six tags (Inside a site, Routes go through it, Not open, the limit, Avoided, Advisory) are plain words
   count(code, /className=\{?"tg /g) === 16 && !/<span[^>]*className=\{?"(?!tg )[^"]*\bpx-1\.5 (py-0\.5 )?rounded\b/.test(code)
   // NARROWED 1 Dec 2026 (L4 T33, G5 card 33b): the season months are ONE month picker (MonthPick, .mo-pick labels), still a control and no tag
   && code.includes('return <label key={m} className={"mo-pick" + (c ? " mo-on" : "")}>') && !/className="tg mo-pick/.test(code));
ok("3 tags: the CSS pills are plain words: abnormal-load categories, the row details' chips (joined by a dot), the CLP organisation, the lorry plan's badge, the Simulation's chips, the record's end word",
   /\.al-chip\{display:inline-block;font-size:12px;font-weight:600;white-space:nowrap;margin-right:8px;\}/.test(css) && !/\.al-(so|vr1|stgo|cu|warn|bad|grey|okc)\{[^}]*background/.test(css)
   && !/\.(rd-chip|clp-org|lp-badge|sim-chip|rc-end)\{[^}]*(background|border-radius|padding)/.test(css) && css.includes('.rd-chips .rd-chip+.rd-chip::before{content:"\\00B7";')
   && !/html\[data-theme="dark"\] \.al-\w+\{background/.test(css));
// ---------------------------------------------------------------- stage 4: figures as one ruled strip
ok("4 figures: .fig-strip is the one ruled strip (2 px ink on top, a hairline under, no gap, no box); its cells lose their box and take hairlines",
   css.includes(".fig-strip{display:grid;gap:0 !important;border-top:2px solid var(--ink);border-bottom:1px solid var(--line);overflow:hidden;background:none;}")
   && css.includes(".fig-strip>*{border:0 !important;border-radius:0 !important;background:none !important;box-shadow:inset 1px 0 0 var(--line),inset 0 1px 0 var(--line) !important;margin:-1px 0 0 -1px;min-width:0;}"));
ok("4 figures: the Look-ahead's tiles and the Submit page's six figures are .fig-strip rows; the tiles carry no .card, the Submit strip no fill",
   // NARROWED 25 Nov 2026 (the Look-ahead rethink, B1, card 2): seven figures, still one .fig-strip row (.la-figs: each cell its own top edge)
   code.includes('<div className="fig-strip la-figs" data-fig-strip="lookahead">')
   // NARROWED 25 Nov 2026 (B1): the cell's class adds its status edge (la-fig-warn) when it has one; still no .card
   && code.includes('<div className={"px-4 py-3 min-w-0" + (edge ? " la-fig-" + edge : "")} data-la-kpi="1"') && !code.includes('<div className="card px-4 py-3 min-w-0"')
   && code.includes('<div className="fig-strip grid grid-cols-2 md:grid-cols-6 kpi-num" data-fig-strip="submit">') && !code.includes("divide-x divide-slate-200 text-white kpi-num"));
// NARROWED 24 Nov 2026 (the Dashboard rethink, A1; John's round 2): the Dashboard's ink line is each cell's top edge (2 px,
// or 4 px in a status's colour), not the strip's border
const ruled = sel => sel === "dash-cards" ? /\n  \.dash-cards \.dash-card\{[^}]*inset 0 2px 0 var\(--ink\)/.test(css) : new RegExp("\\n  \\." + sel + "\\{[^}]*border-top:2px solid var\\(--ink\\);").test(css);
ok("4 figures: every other row of figures is ruled under the ink line (Dashboard, Routes tiles, lorry plan, abnormal loads, pours, the phone's day)",
   ["dash-cards", "rc-tiles", "lp-kpis", "al-stats", "pour-figs", "ph-figs"].every(ruled), ["dash-cards", "rc-tiles", "lp-kpis", "al-stats", "pour-figs", "ph-figs"].filter(x => !ruled(x)));
ok("4 figures: no figure cell keeps a box (border + corner) of its own",
   !/\n  \.(lp-kpi|al-stat|pour-figs div|dash-cards \.dash-card)\{[^}]*border:1px solid/.test(css) && !/\n  \.(lp-kpi|al-stat|pour-figs div)\{[^}]*border-radius:6px/.test(css));
ok("4 figures: the phone's day summary is four cells, the Dashboard's labels keep two lines so the figures line up",
   /\n  \.ph-figs\{display:grid;grid-template-columns:repeat\(4,minmax\(0,1fr\)\);/.test(css) && /\.ph-figs>span\{display:block;/.test(css)
   && /\n  \.dash-card-l\{[^}]*min-height:2\.6em;/.test(css));
// ---------------------------------------------------------------- stage 5: sections ruled, not boxed
ok("5 sections: a .card is a 1 px ink line and its content, no border, corner, fill or side padding",
   css.includes(".card{background:none;border:0;border-top:1px solid var(--ink);border-radius:0;padding-left:0 !important;padding-right:0 !important;}"));
ok("5 sections: a sideways-scrolling table in a section keeps an edge (a hairline under it); a table's outer cells sit flush with the rule",
   css.includes(".card.overflow-auto,.card.overflow-x-auto{border-bottom:1px solid var(--line);}")
   && css.includes(".card .tbl th:first-child,.card .tbl td:first-child{padding-left:0;}"));
const boxed = ["dash-more", "rc-pcard", "ct-strip", "sim-fold", "sim-card", "sim-tl", "sim-scroll", "sim-pcard", "gw-gate", "al-strip", "dash-wallbar", "bo-card"]
  .filter(c => !new RegExp("\\n  \\." + c + "\\{[^}]*border:0;[^}]*border-top:(1|2)px solid var\\(--(ink|line)[^}]*border-radius:0;").test(css));
ok("5 sections: the app's own boxes are ruled (folds, the strips, the simulation's cards, gates, the big-screen bar, the Best option card)", boxed.length === 0, boxed);
ok("5 sections: the Best option card opens under a 2 px ink line and its notes are margin lines; the abnormal-load advice and the read-only note too",
   /\n  \.bo-card\{[^}]*border-top:2px solid var\(--ink\);/.test(css) && /\n  \.bo-state\{background:none;border:0;border-left:2px solid var\(--line-2\);/.test(css)
   && /\n  \.al-advice\{background:none;border:0;border-left:2px solid var\(--line-2\);/.test(css) && /\n  \.cfg-ro-note\{border:0;border-left:2px solid var\(--line-2\);/.test(css)
   && /--line-2:#C6C8CC;/.test(css) && /--line-2:#4B4D52;/.test(css));
ok("5 sections: no rounded bordered section box is left in the markup (bg-white rounded-xl border), the dialog's own box aside; the Tailwind sections are .ruled",
   !/rounded-xl border/.test(code) && count(code, /className=\{?"ruled /g) >= 5 && css.includes(".ruled{background:none !important;border:0 !important;border-top:1px solid var(--ink) !important;"));
ok("5 sections: Routes' open route is columns divided by a hairline", css.includes(".ro-body.ro-wide>.ro-side{border-left:1px solid var(--line);padding-left:16px;}"));
// ---------------------------------------------------------------- stage 6: the place line
ok("6 place: the place line is the mark (/brand/mark.svg, 12 px, hidden from readers) and the place, in the text face and the caption grey",
   code.includes('<img className="kicker-mark" src="/brand/mark.svg" alt="" aria-hidden="true" />{placeWords(kicker)}')
   && css.includes(".kicker{display:flex;align-items:center;gap:7px;font:400 12px/1.4 var(--f-text);color:var(--muted);margin-bottom:4px;}")
   && css.includes(".kicker-mark{height:12px;width:auto;flex:none;}"));
ok("6 place: sentence case a part, the words unchanged: placeWords capitalises each part's first letter and nothing else",
   (() => { const m = code.match(/function placeWords\(k\)\{[^\n]*\}/); if (!m) return false; const placeWords = new Function("return " + m[0])();
     return placeWords("Track · commit week") === "Track · Commit week" && placeWords("May 2026 – May 2027 · approved") === "May 2026 – May 2027 · Approved"
       && placeWords("Plan") === "Plan" && placeWords(undefined) === undefined; })());
ok("6 place: no capitals, monospace or letter-spacing on the place line", !/\.kicker\{[^}]*(monospace|uppercase|letter-spacing)/.test(css));
// 24 Nov 2026: the old dot before the place line goes (the brief: "not capitals with a dot"); the mark replaces it
ok("6 place: no dot before the place line (the mark is its only sign)", !/\.kicker::before/.test(css));
// ---------------------------------------------------------------- stage 7: small bars beside a status are ink
ok("7 bars: the Dashboard's week bars and the gates' peak bars (and their key) are ink in every state; no amber or red bar fill",
   code.includes('background: "var(--ink)" }} /></div>') && !code.includes('tone || "var(--green)"') && !/<Bar [^>]*tone=/.test(code)
   && css.includes(".ga-pbar i{display:block;height:100%;border-radius:3px;background:var(--ink);}") && !/\.ga-li-(warn|bad) \.ga-pbar i\{/.test(css)
   // NARROWED 24 Nov 2026 (Dashboard rethink A2, gate dials): the gates' old key and its bar went with the chart (the dials' key names two marks); none is coloured
   && !css.includes(".ga-key-bar{") && !/\.ga-key-(near|cap)\{[^}]*var\(--(red|gold|warn|bad)/.test(css));
// ---------------------------------------------------------------- stage 8: a chosen tab or day is an underline only
ok("8 select: a chosen tab is sign blue words on a 2 px sign blue underline, no tint or outline; a chosen day the same with 3 px",
   css.includes('.ws-tab[aria-selected="true"],.ws-tab[aria-current="page"],.ws-tab[aria-pressed="true"],.ws-on{background:none;color:var(--navy);box-shadow:inset 0 -2px 0 var(--navy);}')   /* NARROWED 1 Dec 2026 (L4 T33, G5 card 33a) */
   && css.includes('.ph-day[aria-pressed="true"]{box-shadow:inset 0 -3px 0 var(--navy);color:var(--navy);}')
   && !/\.ws-tab\[aria-selected="true"\][^{]*\{[^}]*navy-soft/.test(css));
ok("8 warning: a warning sentence carries the diamond (every amber block sentence and the road-closures line when not checked)",
   css.includes('p.text-amber-700::before,.warn-line>span:first-child::before{content:"";display:inline-block;width:9px;height:9px;margin:0 8px 1px 1px;background:var(--gold);transform:rotate(45deg);')
   && code.includes('"text-amber-700 warn-line")}>'));
// ---------------------------------------------------------------- stage 9: ceilings that may only come down
// 24 Nov 2026 (B1 item 9). Each figure was measured when the branch was built; a change may LOWER a ceiling (and should,
// when it removes one), never raise it. A new screen or part follows the rule instead (the one corner, a shape and a word,
// the ruled strip, a ruled section).
// RAISED 24 Nov 2026 (taking main 34e08ac in), the one case a ceiling may go up, by exactly the Working list's count
// (the Working list, 21 Nov mockup, waiting for John; its look is not restyled here): cornerSizes 9 -> 11 (.work-list 10px,
// .work-chip 999px), css999 0 -> 1 (.work-chip), tintedStatus 0 -> 6 (its Light chip reads --st-ok-bg / -warn-bg / -bad-bg,
// 3, and keeps those three tokens beside its rules, 3)
// RAISED 26 Nov 2026 (taking main 4159b66 in), by exactly its count: cssBoxes 16 -> 17, the Simulation full screen's "Key"
// list .sim-key-box (PR #324, a 1 px line and the 6 px corner over the map); counted, not restyled
// RAISED 30 Nov 2026 (L4 T35), by exactly its count: cssBoxes 17 -> 19, the phone Look-ahead's line card .ph-line.ph-lcard
// and lorry card .ph-lp (John's "Yes, as recommended" to T27 card 2, Q2 and Q5: "a card a row", the look's own row, 30 Nov)
// LOWERED 26 Nov 2026: roundedLgBox 52 -> 49, the open route's Vehicles, Gates and haul roads are ruled sections
// LOWERED 28 Nov 2026 (the L4 critique's ratchet: a ceiling above its count lets a box back in): roundedLgBox 49 -> 46,
// the count on main e1175d4 after the Routes and Look-ahead rethinks; no screen changes with this line
const CEIL = {
  cornerSizes: 11,         // distinct border-radius values in the stylesheet (6px, 3px, 50%, 0, 0 !important, 9px count dot, three half-corners)
  css999: 1,               // border-radius:999px in the stylesheet (the count dots are 9 px on 18 px)
  inline999: 1,            // borderRadius: 999 in the script (one 10 px legend dot)
  tintedStatus: 6,         // --st-*-bg tints, and a .row-st rule with a fill
  boxedFigureTiles: 0,     // a figure tile with its own box ("card px-4 py-3 min-w-0", a strip cell with a 1 px border)
  roundedXlBox: 0,         // "rounded-xl border" section boxes in the markup
  roundedLgBox: 46,        // "rounded-lg border" boxes: notices, form sub-panels and segmented controls, not sections (listed for John)
  cssBoxes: 19,            // stylesheet rules with a 1 px line border AND the 6 px corner (controls, the sign-in card, the tablet cards)
  smallCaps: 18,  // capital labels left (the rail's groups and the demo bar, kept; menus' heads, notices' heads: listed for John)
};
const radiiNow = [...new Set((css.match(/border-radius:[^;}"]*/g) || []).map(r => r.slice(14).trim()))];
const now = {
  cornerSizes: radiiNow.length,
  css999: count(css, /999px/g),
  inline999: count(code, /borderRadius: 999/g),
  tintedStatus: count(html, /--st-(ok|warn|bad|none)-bg/g) + count(css, /\n  \.row-st[^{]*\{[^}]*background:(?!transparent|var\(--(green|gold|red)\))/g),
  boxedFigureTiles: count(code, /"card px-4 py-3 min-w-0/g) + count(css, /\n  \.(lp-kpi|al-stat|pour-figs div|rc-tile|dash-cards \.dash-card)\{[^}]*border:1px solid/g),
  roundedXlBox: count(code, /rounded-xl border/g),
  roundedLgBox: count(code, /rounded-lg border/g),
  cssBoxes: count(css, /\n  [^\n{]*\{[^}]*border:1px solid var\(--line\)[^}]*border-radius:6px[^}]*\}/g),
  smallCaps: count(css, /text-transform:uppercase/g) + count(code, /[" ]uppercase[ "]/g),
};
for (const k of Object.keys(CEIL)) ok(`9 ceiling: ${k} ${now[k]} ≤ ${CEIL[k]} (may only come down)`, now[k] <= CEIL[k], { now: now[k], ceiling: CEIL[k] });
ok("9 ceiling: the ceilings themselves are at or under the branch's measured figures (a raised ceiling fails here first)",
   CEIL.cornerSizes <= 11 && CEIL.css999 <= 1 && CEIL.inline999 <= 1 && CEIL.tintedStatus <= 6 && CEIL.boxedFigureTiles === 0 && CEIL.roundedXlBox === 0
   && CEIL.roundedLgBox <= 46 && CEIL.cssBoxes <= 19 && CEIL.smallCaps <= 18);
// 24 Nov 2026: with the carbon target flush to the column, its fold's summary (21 px) met the note's "i" at 390 px (the
// UI audit's targets-24px): 2 px above and below make it 25 px
ok("5 carbon target: the decisions fold's summary is at least 24 px tall", css.includes(".ct-more>summary{cursor:pointer;font-size:14px;font-weight:500;padding:2px 0;width:fit-content;}"));
// and only as wide as its words, so on a phone its centre is far from the note's "i" (the audit's 44 px rule compares the
// two centres when the "i" has no 44 px area; a full-width summary sat 34 px from it, 24 Nov)
ok("5 carbon target: the decisions fold's summary is as wide as its words", /\.ct-more>summary\{[^}]*width:fit-content/.test(css) && css.includes(".ct-more{margin-top:6px;"));
// 24 Nov 2026: the Best option card's eyebrow in sentence case, as the third mockup draws it (".ey": 12 px, muted, no capitals)
ok("5 best option: the card's eyebrow is not small capitals", /\n  \.bo-eye\{(?![^}]*(uppercase|letter-spacing))[^}]*\}/.test(css));
// 24 Nov 2026, from the mother session's read of the real pictures:
// the Dashboard strip's figures line up: the "i" stays beside its label's last word and does not make its line taller
// (measured in Chrome at 1150, 1280 and 1366 px: every figure's top equal per row, each label 36 px; a jsdom harness
// cannot lay out, so the measure itself is the session's Chrome probe and this pins its cause)
ok("4 strip: a Dashboard label keeps its last word and its i together, and the i does not make the line taller",
   // NARROWED 26 Nov 2026 (the Dashboard rethink batch): the strip's new Card ties the last word to the "i" itself (.dc-nw)
   code.includes('<div className="dash-card-l">{head}<span className="dc-nw">{last}{info && <InfoTip')
   && css.includes(".dash-cards .dc-nw{white-space:nowrap;}") && css.includes(".dash-card-l .ibtn{vertical-align:top;}")
   && !code.includes("dashLabelHead(") && !code.includes("dash-card-lw"));
ok("2 status: on the phone Look-ahead the chip stays a flex row, so its shape is drawn (the line's block-span rule made it 0 px)",
   css.includes(".ph-line .ph-l>.row-st{display:flex;width:fit-content;}"));
ok("8 day: the chosen day keeps the ordinary border; only the underline marks it",
   /\.ph-day\[aria-pressed="true"\]\{(?![^}]*border-color)[^}]*box-shadow:inset 0 -3px 0 var\(--navy\)/.test(css));
ok("2 status: the Routes vehicle chips are the one status chip, a shape and a word, the title on a wrapper",
   code.includes('const tone = both ? "ok" : p.baked ? "warn" : p.error ? "bad" : "none";') && code.includes('<RowStatus word={vehShort(k) + (p.baked && !p.return_baked ? " ↦" : "")} tone={tone} />'));
// 26 Nov 2026 (the mother session's list, from claude/routes-diverted-chip): the five amber words take the shape and the
// word with no tint (#B45309 on white 5.02:1): Routes' Diverted chip, busy hours paused on Routes and on Zones, "Route
// again: does not pass the holding area", and the Zones "no way round yet" box
ok("2 status: the five amber words are the status shape and word, no tint left on any of them",
   code.includes('tone={used.length ? "warn" : "bad"} />')
   && code.includes('<RowStatus word={`Peak hours: Alt ${u.alt}`} tone="warn" />')
   && code.includes('<RowStatus word={`Peak hours: Alt ${u.alt} · paused`} tone="warn" />')
   && code.includes('<RowStatus word={words} tone="warn" />')
   && code.includes('<div className="mt-2 text-[13px] st-line st-warn" data-st-line="warn">')
   && css.includes('.st-line.st-warn{color:var(--warn-text);}')
   && !/rgba\(180,83,9,\.1[02]\)/.test(code));
// measured in Chrome at 1150 and 768 px (26 Nov): every one of them inside its cell, the long "Route again" word on two lines
ok("2 status: a long status word wraps in the route notes and the Zones peak-hour line, its shape kept",
   css.includes("[data-route-notes] .row-st, [data-busy-in-use] .row-st{white-space:normal;}"));
// 26 Nov 2026 (the mother session's read of the retaken Routes pictures): the open route's Vehicles, Gates and haul roads
// are ruled sections (mockup 3 Q1, "ruled sections instead of boxes on every screen"), the haul head's capitals left for later
ok("5 sections: the open route's Vehicles, Gates and Temporary haul roads are ruled sections, no rounded bordered box",
   code.includes('<div className="ruled pt-2.5 pb-1 mb-3" data-route-vehicles={r.id}>')
   && code.includes('<div className="ruled pt-2.5 pb-1 mb-3" data-route-gates-sec="1">')
   && code.includes('<div className="ruled pt-2.5 pb-1 mb-3" data-route-haul-sec="1">')
   && !code.includes('rounded-lg border border-slate-200 bg-white p-2.5'));
// 26 Nov 2026 (the mother session's read of dashboard-light-390): every row of the figures strip starts on one edge, at 2, 3 and 6
// columns (measured in Chrome at 390, 1000 and 1280 px)
ok("4 strip: the first figure of every row takes the 2 px start, at every column count",
   css.includes(".dash-cards .dash-card:nth-child(2n+1){padding-left:2px !important;}")
   // NARROWED 26 Nov 2026 (the Dashboard rethink batch): the strip's columns follow its OWN width (a size container), three from 560 px, six from 1,000 px
   && css.includes("@container (min-width:560px){.dash-cards{grid-template-columns:repeat(3,minmax(0,1fr));} .dash-cards .dash-card:nth-child(2n+1){padding-left:12px !important;} .dash-cards .dash-card:nth-child(3n+1){padding-left:2px !important;}}")
   && css.includes("@container (min-width:1000px){.dash-cards{grid-template-columns:repeat(6,minmax(0,1fr));} .dash-cards .dash-card:nth-child(3n+1){padding-left:12px !important;} .dash-cards .dash-card:first-child{padding-left:2px !important;}"));
// 26 Nov 2026 (an independent read of the diff): the status shape has its own display, so no cell rule can turn it into a 0 px
// inline box again (the tablet cards made it 0 x 17 px at 900 px), and a card cell keeps the chip a flex row (the 7 px gap)
ok("2 status: the shape is an inline block of its own; a tablet card cell keeps the chip a flex row",
   /\n  \.row-st i\{[^}]*display:inline-block;[^}]*width:10px;height:10px;/.test(css)
   && css.includes(".tab-cards>tbody>tr>td>span.row-st{display:inline-flex;}")
   && css.indexOf(".tab-cards>tbody>tr>td>span.row-st{display:inline-flex;}") > css.indexOf(".tab-cards>tbody>tr>td>span:not(.block){display:inline-block;"));
// 26 Nov 2026 (an independent read of the diff): LaKpi has no box of its own, so every row of them must be a ruled strip
// (the Account view's four figures had no rule at all)
ok("4 strip: every row of Look-ahead figures (LaKpi) is a fig-strip, the Account view's too",
   (() => { const opens = []; let i = -1; while ((i = code.indexOf("<LaKpi ", i + 1)) >= 0) { const o = code.lastIndexOf("<div className=", i); opens.push(code.slice(o, code.indexOf(">", o))); }
     // NARROWED 26 Nov 2026 (the Look-ahead rethink batch): 11 -> 10 rows of figures, B1 turned the eight tiles into one seven-figure strip
     return opens.length >= 10 && opens.every(t => /className="fig-strip /.test(t)); })()
   // NARROWED 26 Nov 2026 (the Look-ahead rethink batch, claude/la-rethink): B1 (card 2's second table) made the Last week
   // figures its own labelled strip, so the Account row is that strip, not the shape branch's "account" wrapper
   && code.includes('<div className="fig-strip la-figs la-figs-4" data-fig-strip="lookahead-last">'));
// 26 Nov 2026 (own look B1, after): a status word that wraps kept its shape on the middle of the WHOLE block (17.5 px under
// the first line in a cell, 52.6 px in a tablet card); the row is now top-aligned and the shape drops half a line less half itself
ok("4 status: the row is top-aligned and each shape sits on the first line's middle (.675em = half of the 1.35 line, less half the shape)",
   css.includes(".row-st{display:inline-flex;align-items:flex-start;gap:7px;") && !/\.row-st\{[^}]*align-items:center/.test(css)
   && css.includes("height:10px;margin-top:calc(.675em - 5px);border-radius:50%;")
   && css.includes("width:9px;height:9px;margin:calc(.675em - 4.5px) 1px 0;transform:rotate(45deg);}")
   && /\.row-st\{[^}]*line-height:1\.35;/.test(css));
// 26 Nov 2026 (own look B1, after): full screen (Routes, a site's layout) is on the page white with hairlines between its
// columns, not cards on grey (design language, Sections); each open column is 25 px wider so what is inside keeps its width
ok("4 full screen: the backdrop is the page white with no gap or frame (the grey and the 8 px gaps are gone)",
   html.includes(".sl-full{position:fixed;inset:0;z-index:70;margin:0 !important;padding:0;gap:0 !important;background:var(--bg);align-content:stretch;}")
   && !/\.sl-full\{[^}]*surface-3/.test(html));
ok("4 full screen: the columns are divided by a hairline (--line) on the side facing the map, and lose their ink top rule",
   html.includes(".sl-full>.card,.sl-full>.space-y-4,.sl-full>.space-y-3{border-top:0 !important;padding-left:12px !important;padding-right:12px !important;}")
   && html.includes(".sl-full>[data-route-full-list],.sl-full>[data-site-layout-palette]{border-right:1px solid var(--line) !important;}")
   && html.includes(".sl-full>[data-route-full-details],.sl-full>[data-site-layout-side],.sl-full>.space-y-4{border-left:1px solid var(--line) !important;}")
   && html.includes(".sl-full>[data-site-layout-draw]{border-bottom:1px solid var(--line) !important;}")
   && html.includes(".sl-full>.dm-map,.sl-full>.card.overflow-hidden{padding:0 !important;}"));
ok("4 full screen: an open column is 25 px wider (Routes 325 | map | 405, drawing 257 | map | 325, a site 405); a folded strip stays 44 px with 7 px each side",
   code.includes("gridTemplateColumns: `${fold.l ? 44 : 325}px minmax(0, 1fr) ${fold.r ? 44 : 405}px`")
   && code.includes("gridTemplateColumns: `${fold.l ? 44 : 257}px minmax(0, 1fr) ${fold.r ? 44 : 325}px`")
   && code.includes('{ gridTemplateColumns: "minmax(0, 1fr) 405px", gridTemplateRows: "minmax(0, 1fr)" }')
   && !/fold\.r \? 44 : 380\}px|fold\.l \? 44 : 232\}px/.test(code)
   && html.includes('.sl-full>:has(.sl-fold[aria-expanded="false"]){padding-left:7px !important;padding-right:7px !important;}'));
// 26 Nov 2026 (B1 after, the mother session's read of the Dark picture): the full-screen control's glyph was #111827 on the
// dark button (--surface-3) in Dark too, while + and − are inverted to light; on main as well. In Dark it takes the ink.
{
  const lum = h => { const c = [0, 2, 4].map(i => parseInt(h.replace("#", "").slice(i, i + 2), 16) / 255)
    .map(x => x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const tk = (n, dark) => ((html.match(new RegExp("--" + n + ":(#[0-9A-Fa-f]{6})", "g")) || []).map(m => m.split(":")[1]))[dark ? 1 : 0];
  const ink = tk("ink", true), btn = tk("surface-3", true), r = ink && btn ? ratio(ink, btn) : 0;
  ok("4 full screen: in Dark the ⤢ / ⤡ control's glyph is the ink on its dark button, at least 3:1 (" + r.toFixed(2) + ":1); light keeps #111827 on white",
     html.includes('html[data-theme="dark"] .mapboxgl-ctrl-group button.sl-full-btn{color:var(--ink);}')
     && html.includes('html[data-theme="dark"] .mapboxgl-ctrl-group{background:var(--surface-3)}') && r >= 3
     && html.includes(".mapboxgl-ctrl-group button.sl-full-btn{font-size:17px;line-height:1;color:#111827;}") && ratio("#111827", "#FFFFFF") >= 3);
}
ok("3 tags: no NUL byte or other control character crept into the page", !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(html));

console.log(`own_look_shape.js: ${pass} passed, ${fail.length} failed`);
if (fail.length) { fail.forEach(f => console.log("  FAIL: " + f)); process.exit(1); }
