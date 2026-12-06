/*
 * ui_fix_clp_gaps.js — 2 Dec 2026, task T1 of the CLP builder plan (John's yes in the session's chat), branch
 * claude/clp-approve-says-gaps. The approve card and "Send Issue N to reviewers" say how many "To complete" parts the
 * Word file holds, and Approve and Send ask first. They never refuse. Source checks; the pressed page is in the
 * session's pictures (notes\clp-approve-says-gaps-mockup-1202\). Its own file (BUILD.md rule 3).
 */
const fs = require("fs");
const path = require("path");
let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra ? "  " + extra : "")); };
const ROOT = path.resolve(__dirname, "..", "..");
const html = fs.readFileSync(path.join(ROOT, "frontend", "index.html"), "utf8").replace(/\r\n?/g, "\n");
const slice = (from, to) => { const a = html.indexOf(from); const b = html.indexOf(to, a); return a > 0 && b > a ? html.slice(a, b) : ""; };

const appr = slice("  const doApprove = () => {", "  const doReview = () => {");
ok("T1: Approve asks first when the last file built had parts to complete",
   /g && g\.count > 0 && !window\.confirm\(`Issue with \$\{g\.count\} part/.test(appr) && appr.includes('They print as "To complete" lines in Issue') && !appr.includes("yellow"), appr.slice(0, 200));
ok("T1: the question is asked BEFORE the build starts (setBuilding comes after it)",
   appr.indexOf("window.confirm") > 0 && appr.indexOf("window.confirm") < appr.indexOf("setBuilding(c.id)"));
ok("🔴 T1: it never refuses: no return on a count alone, the button is not disabled by it",
   !/gaps[^\n]*disabled/.test(html.slice(html.indexOf("data-clp-approve-go"), html.indexOf("data-clp-approve-go") + 300)) && /\)\) return;/.test(appr));
ok("T1: the message after an approval gives the exact count", appr.includes("d.gaps > 0 ?") && appr.includes("to complete.`"));
const rev = slice("  const doReview = () => {", "  const remove = (c) => {");
ok("T1: Send asks first, with the file the client downloads in its words",
   rev.includes("window.confirm(`Send Issue ${pv.issue_no} with ${pv.gaps}") && rev.includes("the file the client downloads"), rev.slice(0, 200));
const card = slice("const approveCard = panel", "const reviewCard = panel");
ok("T1: the approve card draws a warning status and the file's day, or 'not counted yet' (a ring, no colour)",
   card.includes('tone="warn"') && card.includes("Counted in the file built {clpDay(pv.gaps.at)}.") && card.includes("Parts to complete: not counted yet")
   && card.includes('tone="none"') && card.includes("pv.gaps === null"));
const rcard = slice("const reviewCard = panel", "const historyCard = panel");
ok("T1: the send card draws the issue's own count and nothing when it is 0 or unknown",
   rcard.includes("pv.gaps > 0 &&") && rcard.includes("has ${pv.gaps} part") && rcard.includes("in the file the client downloads."));
ok("T1: no new filled button: the card's filled buttons are still one each",
   (card.match(/btn-pri/g) || []).length === 1 && (rcard.match(/btn-pri/g) || []).length === 1);
ok("T1: the screens name no id and no 'yellow' API word beyond the one plain sentence", !/clp_issues|file_b64|Tocomplete/.test(card + rcard + appr + rev));

console.log(`ui_fix_clp_gaps: ${pass} passed, ${fail.length} failed`);
for (const f of fail) console.log("  FAIL:", f);
process.exit(fail.length ? 1 : 0);
