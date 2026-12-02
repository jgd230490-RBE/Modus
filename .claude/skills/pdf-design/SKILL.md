---
name: pdf-design
description: Design rules and the look-at-the-pages loop for Wayscope's downloadable documents (the CLP Word document, CLP pack, route analysis, monthly bulletin and its one-page leaflet, route sheet, carbon summary, and any new one). Use whenever a change touches how a downloaded PDF or Word file looks or reads (layout, type, charts, tables, headers, footers, wording on the page, how many words) or when asked to review, tidy, shorten or redesign one.
---

# Wayscope's downloaded documents: design rules and the look loop

The PDFs are drawn by hand with reportlab (`backend/export.py`, `backend/clp_pack.py`,
`backend/route_analysis_render.py`, `backend/brand_pdf.py`). The CLP document is a Word file
built by `backend/clp_doc*.py`. No AI is involved when a client downloads one: the same code makes
the same page every time. So the design has to be right in the code, for data you have not seen.
This skill is how a change to that code gets checked by eye.

Written 10 Nov 2026, updated 29 Nov 2026. The measured state of the documents and what is still to
decide was written up in a Project doc kept outside this repository. Ask the owner for it before a redesign.

**The owner's standing verdict (the owner, 11 Nov 2026): the documents are "far too wordy" and "need to
be a lot more concise".** He said it of professional reference reports as well as of ours. Section 3
is the rule that follows. When in doubt, cut.

## 1. The look loop (a MUST for any change to a PDF)

The harnesses read a PDF's text and figures. They pass on a page where the title is printed over
the date. Before you report a PDF change as done:

1. Make the pages (the Python with `backend/requirements.txt` and `httpx`, the `http_smoke.py` one):

   ```
   python backend/tools/pdf_pages.py --out pdf-pages
   python backend/tools/pdf_pages.py --out pdf-pages --only clp-pack --month 14      # one document, another month
   python backend/tools/pdf_pages.py --out pdf-pages --only clp-document --locations L002,L008
   ```

   Run it BEFORE you change anything as well, into another folder: the before pictures and the
   before word counts are what you compare against.

2. Open `pdf-pages/<doc>-sheet.png` for each document you touched: every page on one sheet. This
   is where rhythm, balance and orphan pages show.
3. Open each changed page at full size, `pdf-pages/<doc>/page-NN.png`, and answer the questions in
   [checklist.md](checklist.md). Look at the page before and after the one you changed as well: a
   taller block moves everything below it.
4. Read `pdf-pages/report.txt`. Each flag is a question, not a failure. Either fix it or say in the
   delivery note why it stands:
   - `OVERPRINT` two pieces of text drawn over each other. Always a defect, unless it is two map labels.
   - `EDGE` text nearer than 6.4 mm (¼ inch) to the paper's edge: an office laser will not print it.
   - `SMALL` text under 6.5 pt.
   - `THIN` a page under 35 % filled that is not the only page.
   - `MIXED` portrait and landscape pages in one file.
   - `SCALE` more than 6 type sizes on one page.
   - `WORDY` more than 350 words on one page. The report line gives the words on every page and
     the document's total: a change meant to make a document concise must make that total fall,
     and the delivery note gives the before and after.
5. Try the awkward data, not only the default month: the longest scheme name and route names the
   demo has, the month with the most routes, a month with nothing approved (the empty state is a
   page too). `--month` and `--routes` choose.
6. In the delivery note say which pages you LOOKED AT and what the pictures could not show
   (section 2). "Tests pass" is not a statement about how a page looks.

`pdf-pages/` is scratch. Never commit it.

## 2. What the pictures do not show

- **No basemap.** Mapbox is not called, so every map is its schematic fallback. A map page's real
  look needs `--maps` with `MAPBOX_TOKEN` set and a route to Mapbox, or the live deployment.
- **Word's own layout, in part.** The CLP document is pictured by Word where Word is installed (the tool drives it and says so in
  the report), else by LibreOffice, which does not lay a page out as Word does (section 4). Word on a Mac, Word for the web and
  a printed page are never pictured.
- **Stand-in routes.** The shipped demo package has no routed geometry, so the tool adds a stand-in
  line per route and lorry. Distances, times, carbon and costs on these pages are NOT the demo's
  real figures. Judge layout from them, never numbers. `--package <an export from the live demo>`
  uses the real geometry.
- **Empty council tables and stored layers** (community places, collisions, lorry limits): these
  come from data only a live deployment holds. Their pages show their empty state here.

## 3. Concise first (content)

The recipe for a page of findings (CLP pack, bulletin, route analysis, any report page):

- ONE finding, as the heading, with its number.
- The headline figures (two to four), large.
- ONE chart or ONE short table (five rows is short). Not both, unless the reader must look values up.
- One source line.
- NO paragraphs. A sentence under a heading is the limit; if it needs three, it is a different page
  or it belongs at the back.
- Method, caveats, definitions and full tables: ONCE, on the back pages.

The pattern the owner pointed to as closest: a central bank's press-conference chart slides (one chart
a page, the title is the finding), a one-page highlights sheet of three big figures, a two-line
survey release. See [references.md](references.md). No look has been picked from them.

The rules behind the recipe:

1. **One question per page or block.** Write the question down before you draw. If a block answers
   nothing a reader would ask, it goes.
2. **The heading states the finding, with its number.** "Every capped route is within its cap (2 of
   17 have a cap)", not "Routes against their planning cap".
3. **Answer first, evidence second, method last.** A summary a reader can stop after, then the
   charts and tables, then how it was worked out.
4. **Not wordy.** One line of source under a chart. How a figure is worked out is said ONCE, in a
   notes block at the back or in the guides, not under every chart. Say a caveat once per document.
5. **Do not draw a chart that says one thing.** Twenty-four bars all at 100 % is a sentence ("Every
   load is planned on Euro VI lorries"), not a chart.
6. **Chart or table, not both by default.** A chart shows shape; a table is for looking a value up.
   Print the table under a chart only when a reader needs the exact values (the CLP working group
   does for caps). Never repeat a 24-row table of what the chart already shows without that reason.
7. **Missing is not zero.** A figure Wayscope does not hold prints as "Not reported" or "—" with the
   reason: never a zero, and never left out silently.

## 4. The CLP document (the Word file) is a different kind of page

`/api/clp/document.docx`, `backend/clp_doc.py`: a form a planner completes and signs, with
Wayscope's figures as evidence. Read the header of `clp_doc.py` first. What is fixed:

- It keeps the section numbers and headings of the CLOCS outline CLP template so a reviewer finds
  each part. Do not renumber, merge or drop a section to save space. Ask before any change to that.
- Three kinds of text stay visibly different: filled by Wayscope, "To complete" (a gap), and
  signature boxes. The CLP Word file's look is chosen (2 Dec 2026; the design language's row "The CLP Word file": Arial 11 pt,
  ink headings with a ruled line over each section, tables with rules only, a gap as an amber margin line with no fill),
  so a change to that file follows it. Until it is built, the file still draws a gap in yellow. A figure is read from the platform or it is a placeholder, never invented.

So the recipe in section 3 does not apply page by page. Concise here means:

- Say a thing once. A placeholder sentence repeated under twenty headings is twenty lines of noise.
- Evidence a reviewer looks up (month-by-month tables) goes in the appendices, not the body.
- A chart that says one thing is a sentence (section 3, rule 5 applies here unchanged).
- An empty or nearly empty section says so in one line.

The tool pictures it through LibreOffice where that is installed, else through Word itself (Windows, PowerShell), and the
report's note names which. LibreOffice does not lay a page out exactly as Word does; Word's own picture is the better one.
Judge structure, wordiness, table shape and charts from the pictures. Open the `.docx` in Word (or
ask the owner to) before saying a page break, a column width or the contents page is right, and say in
the delivery note that you could not.

## 5. Standing rules (the project's, they apply to every PDF)

- Every page of a demo document says **fictional demo scheme**.
- A person sees the tenant's team name. Never render a team id (the internal team slots).
- "Lorry", "stockpile" (never "pile"). Plain words a site manager uses.
- No invented figures, logos or testimonials. A number on a page has a source line.
- Planned figures are labelled as planned: Wayscope holds no gate log or arrival times.
- Credits and licences (Mapbox, OS, OGL sources) stay on the page that uses them.

## 6. Layout, type, tables, charts

**The house look for the PDFs is NOT CHOSEN YET** (the CLP Word file's look is chosen, section 4). the owner is picking reference documents
([references.md](references.md)). The app's screens have been moving to an "own look" since late
November (PRs named `own-look-*`): read its notes before proposing a look for paper, and do not
assume the paper look and the screen look are the same decision. Until he has chosen, the numbers
marked *proposed* below are a starting
point for a redesign he has asked for, NOT a licence to restyle a document while doing something
else. A change of body size or margins changes every page count: ask first.

Always:
- Text never overprints text. Measure a string (`stringWidth`) against the room it has, then
  shrink, wrap or cut with "…": decide which, for the longest value the data allows.
- Nothing a reader needs sits inside 6.4 mm of the edge. Footers at 10 mm or more (*proposed*;
  today they sit at 6.5 mm).
- A heading stays with the first lines of what it heads. A chart stays with its title and source.
- A table header repeats on every page the table runs to.
- Numbers right-aligned, with units in the column heading, the same decimals down a column. Text
  left-aligned. Column widths follow the content: names get the room, numbers do not.
- One orientation per document unless a page truly needs the other (a wide map). Say so if it does.
- Colour carries meaning once: one accent for "this is the thing", grey for context, red only for
  "over" or "stop". A chart must still read on a grey printer and for a colour-blind reader: label
  series directly, do not rely on a legend of five similar swatches.
- Empty states are designed: a page with nothing to report says so in one line and gives the space back.

*Proposed* until the look is chosen:
- A type scale of five sizes, e.g. 20 title · 13 heading · 10 lead · 9 body · 7.5 note. Nothing
  under 7 pt. (Today most text is 7 to 7.5 pt and a page carries 7 to 10 sizes.)
- One header, one footer and one "fictional demo scheme" mark for every document, drawn by one
  function in `brand_pdf.py`. (Today the bulletin, the CLP pack and the route analysis each draw
  their own, three different ways.)
- Sizes, spacing, colours and the chart parts (bar, axis, tick, direct label) as named constants
  and functions in `brand_pdf.py`, so a change of look is one file.

## 7. Tests

A PDF change still comes with assertions (the project rule). What an assertion can hold about
design: a string's measured width against its box, a heading and its block on the same page, the
page count for a known fixture, a size constant used rather than a number typed in place. Narrow or
reverse an assertion when the design changes; never delete one. `backend/tests/test_pdf_pages.py`
covers the tool; `backend/tests/smoke_pdf_pages.py` makes the five documents for real.
