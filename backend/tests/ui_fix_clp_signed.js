/*
 * ui_fix_clp_signed.js — 3 Dec 2026, CLP builder plan task T2, branch claude/clp-signed-copy (mockup
 * notes/clp-signed-copy-mockup-1202, John: "Yes, as recommended" to Q1 to Q7).
 *
 *   The Document history keeps a signed copy under each issue: "Add the signed copy" (an outline, the row's next step),
 *   "Adding the signed copy…" while it goes, then the file as a link with its size, date and who, and "sent to …" once
 *   the issue has gone to a client group; Replace (no ask, Q4) and Remove (red, last, asks) in the row's "⋯" until then.
 *   A refusal is a margin line under its own issue. Adding after the issue went to a group asks first (Q2). The foot line
 *   gives the organisation's files against 200 MB (Q5). The reviewer's page offers the signed copy under the issue's own
 *   file (Q1). A team sees none of it (the history carries no `signed`).
 *
 * Its own file (BUILD.md rule 3). Source checks; the server's side is smoke_clp_files.py.
 */
const fs = require("fs");
const path = require("path");

let pass = 0; const fail = [];
const ok = (label, cond, extra) => { if (cond) pass++; else fail.push(label + (extra ? "  " + extra : "")); };

const ROOT = path.resolve(__dirname, "..", "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8").replace(/\r\n?/g, "\n");
const html = read("frontend", "index.html");
const fn = (name) => { const a = html.indexOf(`function ${name}(`); return a < 0 ? "" : html.slice(a, html.indexOf("\nfunction ", a + 10)); };
const clp = fn("ClpPage");
const hist = clp.slice(clp.indexOf("const historyCard ="), clp.indexOf("const sub = (c) =>"));
const rev = fn("ReviewPage");

ok("the history card is found", hist.length > 500, String(hist.length));
ok("🔴 the signed copy's line shows only where the history carries `signed` (planners and admins; a team gets none)",
   hist.includes("const sc = pv.signed ? (pv.signed[String(i.no)] || null) : undefined;")
   && hist.includes("{sc !== undefined && <tr className=\"sc-sub\" data-clp-signed={i.no}>"));
ok("⭐ Add the signed copy is an OUTLINE (the look's btn-out), not a second fill on the screen",
   hist.includes('className="btn-out btn-sm" disabled={scBusy !== null} onClick={() => scPick(i.no)}')
   && hist.includes(">Add the signed copy</button>") && !/btn-pri[^>]*>Add the signed copy/.test(hist));
ok("⭐ while it goes: a ring and \"Adding the signed copy…\" in its place, as a status",
   hist.includes('<span className="sc-line" role="status"><span className="sc-ring" aria-hidden="true"></span><span>Adding the signed copy…</span></span>'));
ok("⭐ the file is a link named by its type, with size, added / replaced, the day, who, and who it was sent to",
   hist.includes('className="link-btn" aria-label={`Download the signed copy of Issue ${i.no} (${sc.type_word})`}')
   && hist.includes(">Signed copy ({sc.type_word})</button>")
   && hist.includes('{scMB(sc.size)} · {sc.replaced ? "replaced" : "added"} {clpDay(sc.at)}{sc.by ? ` by ${sc.by}` : ""}{(sc.sent_to || []).length ? ` · sent to ${sc.sent_to.join(" and ")}` : ""}'));
ok("⭐ the download goes to the issue's /signed read with its own failure words",
   hist.includes('download(panel.clp, `issues/${i.no}/signed`, "The signed copy did not download.")'));
ok("⭐ Replace and Remove sit in the row's ⋯ only while the copy is not fixed; Remove red and last (Q4: Replace does not ask)",
   hist.includes("{sc && !sc.fixed && <RowMenu name={`the signed copy of Issue ${i.no}`}>")
   && /disabled=\{scBusy !== null\} onClick=\{\(\) => scPick\(i\.no\)\}>Replace the signed copy…<\/button>\s*<button type="button" disabled=\{scBusy !== null\} style=\{\{ color: "var\(--red\)" \}\} onClick=\{\(\) => scRemove\(i\.no\)\}>Remove the signed copy…<\/button><\/RowMenu>/.test(hist));
ok("🔴 review N2: Replace and Remove wait while an add is going (both disabled, and Remove refuses by itself)",
   clp.includes("if(!c || scBusy !== null || !window.confirm(`Remove the signed copy of Issue ${no}?"));
ok("🔴 review N2: a reply lands only on the history panel it was sent from (another panel opened meanwhile is left alone)",
   clp.includes('scOpen.current = panel && panel.kind === "history" && panel.clp ? panel.clp.id : "";')
   && (clp.match(/if\(scOpen\.current === c\.id\) setPv\(h\);/g) || []).length === 2
   && (clp.match(/catch\(e\)\{ if\(scOpen\.current === c\.id\) setScErr\(/g) || []).length === 2
   && !/setPv\(await fetch\(`\$\{API\}\/clp\/documents\/\$\{encodeURIComponent\(c\.id\)\}\/history`\)/.test(clp));
const cdn = fn("cdName");
ok("🔴 review N1: a download's name reads filename* (UTF-8, percent-encoded) first, then filename, then the fallback",
   cdn.includes("/filename\\*\\s*=\\s*UTF-8''([^;]+)/i") && cdn.includes("decodeURIComponent(star[1].trim())")
   && cdn.indexOf("filename\\*") < cdn.indexOf('filename="'));
ok("🔴 review N1: the CLP page's download and the reviewer's both name the file through cdName",
   clp.includes('a.download = cdName(r, "CLP.docx");')
   && rev.includes('a.download = cdName(r, `CLP Issue ${no}${signed ? " signed" : ".docx"}`);'));
{ // N1 run: the helper itself on the header the server sends (clp_files.disposition)
  const f = new Function(cdn + "\nreturn cdName;")();
  const hdr = (v) => ({ headers: { get: (k) => k.toLowerCase() === "content-disposition" ? v : null } });
  ok("🔴 review N1: a name with accents comes back whole from filename*",
     f(hdr("attachment; filename=\"Ch_teau CLP Issue 2 signed.pdf\"; filename*=UTF-8''Ch%C3%A2teau%20CLP%20Issue%202%20signed.pdf"), "x")
       === "Château CLP Issue 2 signed.pdf");
  ok("🔴 review N1: no filename* gives filename; a bad escape falls back to filename; nothing gives the fallback",
     f(hdr('attachment; filename="a.pdf"'), "x") === "a.pdf"
     && f(hdr("attachment; filename=\"b.pdf\"; filename*=UTF-8''%E0%A4%A"), "x") === "b.pdf"
     && f(hdr(""), "fb") === "fb");
}
ok("⭐ Remove asks first in the mockup's words",
   clp.includes("window.confirm(`Remove the signed copy of Issue ${no}?\\n\\nThe file goes. Issue ${no}'s own file stays.`)"));
ok("⭐ Q2: adding after the issue went to a group asks first, naming the groups; then the line says \"sent to\"",
   clp.includes("const sentTo = (pv && pv.sent && pv.sent[String(no)]) || [];")
   && clp.includes("window.confirm(`Add the signed copy of Issue ${no}?\\n\\n${sentTo.join(\" and \")} ${sentTo.length === 1 ? \"has\" : \"have\"} Issue ${no}. They see this file at once, and it cannot be replaced or removed.`)"));
ok("🔴 a refusal is one sentence through errSay, under its OWN issue, as a margin line (no box, no tint)",
   clp.includes('setScErr({ no, text: errSay("The signed copy was not added.", e) })')
   && hist.includes('{scErr && scErr.no === i.no && <div className="sc-err" role="alert"><i aria-hidden="true"></i><span>{scErr.text}</span></div>}')
   && /\.sc-err\{border-left:2px solid var\(--bad-text\);[^}]*\}/.test(html) && !/\.sc-err\{[^}]*background/.test(html));
ok("🔴 a file over the limit is refused before it is sent, by the history's own file_max (the one limit)",
   clp.includes("if(pv && pv.file_max && file.size > pv.file_max){ setScErr({ no, text: \"The signed copy was not added. It is over 10 MB.\" }); return; }"));
ok("🔴 the file box takes a PDF or a .docx, is hidden, and only exists for a planner or an admin",
   hist.includes('{pv && pv.signed && <input type="file" ref={scFile} hidden data-clp-signed-file="1" accept=".pdf,.docx,'));
ok("⭐ Q5: the foot line gives the organisation's files against the limit once there are some",
   hist.includes("Download gives back the file exactly as approved.{pv && pv.signed && pv.files_used > 0 ? ` Your organisation's files: ${scMB(pv.files_used)} of ${Math.round(pv.files_max / 1048576)} MB.` : \"\"}"));
ok("🔴 the sizes read in MB with one decimal, never under 0.1", clp.includes("const scMB = (n) => `${Math.max(0.1, Math.round((n || 0) / 104857.6) / 10).toFixed(1)} MB`;"));
ok("🔴 the state is declared before the page's early returns (hooks)",
   clp.indexOf("const [scBusy, setScBusy] = useState(null);") > 0
   && clp.indexOf("const [scBusy, setScBusy] = useState(null);") < clp.indexOf("if(err) return"));
ok("🔴 the look: the sub row has no border between it and its issue, no new colour; the link and the outline are the look's own",
   html.includes("[data-clp-history] tr.sc-main td{border-bottom:0 !important;}")
   && !/\.sc-(?:line|cap|ring|err)\{[^}]*#[0-9A-Fa-f]{3,6}/.test(html) && !html.includes(".sc-out{") && !html.includes(".sc-link{"));

ok("reviewer page found", rev.length > 500);
ok("⭐ Q1: the reviewer's second download sits under the issue's own, with its line, only when the issue has one",
   rev.includes("{L.signed && <div className=\"flex flex-wrap items-center gap-2 mb-3 text-[13px]\" data-review-signed={n}>")
   && rev.includes("onClick={() => download(n, true)}>⤓ Download the signed copy ({L.signed.type_word})</button>")
   && rev.includes("Added by the contractor after Wayscope issued the plan."));
ok("⭐ ...through the review read, with its own failure words",
   rev.includes('`${API}/review/clps/${encodeURIComponent(open.id)}/issues/${no}${signed ? "/signed" : ".docx"}`')
   && rev.includes('errSay(signed ? "The signed copy did not download." : "The issue did not download.", e)'));

console.log(`ui_fix_clp_signed.js: ${pass} passed, ${fail.length} failed`);
if (fail.length) { fail.forEach(f => console.log("  FAIL: " + f)); process.exit(1); }
