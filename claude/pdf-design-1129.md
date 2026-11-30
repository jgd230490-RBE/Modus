# Document design: the look loop, the skill, and the baseline (29 Nov 2026)

Replaces the 10 Nov note, which was delivered as a zip and NEVER APPLIED: on 29 Nov `main`
(`e1175d4`, PR #350) had no `.claude/skills/`, no `backend/tools/pdf_pages.py` and none of the
harnesses. Claude Code sessions between 10 and 29 Nov had none of this. This delivery (branch `claude/pdf-design-skill`, pushed 29 Nov from a chat session) is the same
work rebuilt on today's `main`, plus the CLP Word document, a word count, and John's verdict on
wordiness. It changes no app code.

## Why

John wants the downloaded documents (the CLP, route analysis, bulletin) to carry complex
information attractively: easy to read, clear, concise. Three findings shape the approach:

1. The documents are made by fixed code (reportlab for PDFs, python-docx for the CLP document). No
   AI runs when a client downloads one. Design quality is whatever the code holds.
2. Nothing in the repo made a session LOOK at a page. The harnesses read text and figures.
3. John, 11 Nov, on professional reference reports and by extension on ours: "they need to be a lot
   more concise, these are far too wordy". This is now the first rule in the skill.

## What is in the delivery

- `backend/tools/pdf_pages.py`: boots the real app on scratch SQLite, imports the demo package,
  downloads the CLP pack, bulletin, leaflet, route analysis and the CLP Word document through their
  own endpoints, writes every page as a PNG and a contact sheet per document, and `report.txt` with
  seven ruler checks (OVERPRINT, EDGE, SMALL, THIN, MIXED, SCALE, WORDY) and the words on every
  page. The Word file is pictured through LibreOffice (`soffice`); without it the `.docx` is saved
  and reported NOT PICTURED. A flag is a question; exit 0 unless a document was not made.
- `.claude/skills/pdf-design/`: `SKILL.md` (the look loop as a MUST, the concise recipe, the CLP
  document's own rules, standing rules, layout rules split into "always" and "proposed"),
  `checklist.md` (questions for the eye), `references.md` (reference documents with John's
  verdicts; none picked).
- `backend/tests/test_pdf_pages.py` (stubbed Python), `backend/tests/smoke_pdf_pages.py` (smoke Python).

## Baseline on `main` at e1175d4, 29 Nov 2026

Demo package, month 11, routes R011 and R018, sites L002 and L008 (Northfield Quarry, Melton
Compound), no basemap, stand-in routes.

| | CLP document (Word) | CLP pack | Bulletin | Leaflet | Route analysis |
|---|---|---|---|---|---|
| Pages | 23 | 6 | 4 | 1 | 15 (4 portrait in a landscape file) |
| Words | 5,543 | 1,638 | 1,887 | 300 | 2,844 |
| Most text at | 10.5 pt | 7 pt | 7.5 pt | 8 pt | 6.5 pt |
| Pages over 350 words | 3 (p2 587, p12 388, p18 435) | 1 (p2 469) | 3 (p4 777) | 0 | 2 |
| Type sizes on a page | not flagged | 7 to 8 | 7 to 10 | 9 | 7 to 9 |

### The CLP document, seen by eye (LibreOffice's layout)

1. **Page 2 is a 53-item "Still to complete" list, 587 words, straight after the cover.** It is the
   wordiest page in the file and the first thing a reader meets.
2. **One placeholder sentence appears 30 times** ("how this measure will be carried out here, or
   why it is not used"): once per measure in the list on page 2 and again under each measure in
   section 5 (pages 12 to 14). "To complete:" appears 53 times in all.
3. **Two hourly-arrival charts say one thing each.** The plan spreads arrivals evenly, so every bar
   is the same height, and the table under each repeats one figure in every row.
4. **Month-by-month tables run for most of the last five pages** (carbon, gate arrivals by month for
   each gate, to 2030).
5. **Page 17 is 14 % filled**: the tail of section 7 before the appendices start.
6. Sections 2.3 to 2.4 are mostly yellow placeholders; section 3 prints "No lorry loads in Wayscope
   for this stage at these sites" several times.
7. What works: the cover, the three kinds of text being visibly different, 10.5 pt body, the Gantt
   bar chart, the routes table.

Constraint that limits the cure: the document keeps the CLOCS outline template's section numbers
and headings on purpose, and it is a form a planner completes. Cutting a section is not on offer
without John's say.

### The PDFs

- The CLP pack's title no longer overprints the date (fixed 11 Nov, `clp_pack.py`). It is 6 pages
  now; every chart still has its full table under it; body text is 7 pt.
- Bulletin and leaflet, page 1 map: site letters "A" and "B" still overlap (with stand-in routes).
- Route analysis: most text at 6.5 pt; up to 651 characters under 6.5 pt on a page.
- The bulletin remains the strongest: answer first, four headline figures, then the map.

## CLP document mockup, 30 Nov 2026 (NOT APPROVED YET)

Shown to John as five proposed pages: https://claude.ai/artifact/JdmzHXGQZKnLn9swPP5qjb
Built by hand from the 29 Nov render's own figures; never rendered or checked by the session that made it.
Do not build from it until John has said which parts he accepts.

| Part | Today | Mockup | What changes |
|---|---|---|---|
| Still to complete (page 2) | 587 words, 53 numbered items | 153 words | One row a section: parts to complete and what is needed. A key to the three kinds of text. |
| 5 Strategies to reduce impacts | 736 words, about 2.5 pages | 206 words, 1 page | The checklist and 5.1.1 to 5.1.4 become ONE table (measure, evidence, Committed / Proposed / Considered). The placeholder is said once, under the table. |
| 6 Estimated vehicle movements | 307 words, two hourly charts, two 10-row tables | 229 words, 2 pages | Three headline figures, the existing trips chart, the stage table. Hourly arrivals become two rows. The "Weight band" column (all "Over 7.5 t") becomes one sentence. |
| Appendix L Gate arrivals | a row for every month at each gate, about 2.5 pages | 12 rows, 85 words | The six busiest months a gate, with "Every month is in the CLP pack". |

Each of these departs from what the CLOCS template shows and needs John's say before it is built:

1. Section 5 loses a written line under every measure (one "To complete" for the whole table).
2. Section 6's stage table drops the three stages with no lorry loads into one sentence.
3. Section 6 loses the hourly arrival CHARTS (the template asks for an hourly profile; the two-row table is the profile when arrivals are spread evenly).
4. Appendix L stops printing every month. Check the CLP pack really prints gate arrivals for every month before saying so on the page.
5. "Still to complete" stays on page 2 in the mockup; moving it to the back is still open.

## Not tested, not seen

- **The CLP document as Word lays it out.** All pictures are LibreOffice's. Page breaks, table
  widths and the contents page may differ in Word. Nobody has compared the two.
- **No basemap.** Every map is the schematic fallback, including the CLP document's three plans per
  site and most of the route analysis.
- **Stand-in routes.** The demo package ships no geometry; the tool adds gate-to-gate lines at
  1.3 × straight distance and 45 km/h. Figures on the pictures are not the demo's. Council tables,
  community places, collisions and lorry limits were in their empty state.
- One month, two routes, two sites. The busiest month, a one-site CLP and the longest names were not tried.
- `pdf_pages.py --maps` and `--package` were written but never run (no Mapbox, no deployment in the sandbox).
- The route sheet, carbon summary, day sheet, Look-ahead papers by site, commitment sheet,
  abnormal-load calendar, collision evidence alone, site layout sheet and supplier orders are not in the tool.
- Whether Claude Code loads the skill on its own was not tested. `/pdf-design` calls it by name.
- The app's "own look" work (PRs `own-look-*`, 24 to 27 Nov) was not read. The skill only says it exists.

## Decisions for John

1. A look: pick from `.claude/skills/pdf-design/references.md`, or approve a mockup. None is picked.
   The 10 Nov mockup (https://claude.ai/artifact/Rqqs63kmfrj4QePsPfL7BE) is unapproved and, by his
   own later standard, too wordy.
2. CLP document: may "Still to complete" move to the BACK, or shrink to a count with section numbers?
3. CLP document: may the repeated measure placeholder be said once at the head of section 5, with a
   blank line per measure?
4. CLP document: may month-by-month tables be cut to the months that matter (the peak, the next
   three) with the full table in the pack or the XLSX?
5. PDFs: body size 9 pt instead of 6.5 to 7.5 pt, with the repeated tables going at the same time?
6. One shared header, footer and demo mark in `brand_pdf.py`, one document at a time?

## Rejected

- **A Claude call when a client downloads a document**: slower, costs per download, can differ
  between two downloads of the same plan, and sends plan data to a third party.
- **Pinning today's findings in the smoke harness**: it would fail the day a defect is fixed.
- **An 8 mm edge check**: it flagged every footer. The check is the unprintable strip (6.4 mm).
- **A hard word limit that fails a build**: 350 words a page is a flag and a number to watch, not a gate.
