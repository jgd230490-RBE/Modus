"""
clp_files.py — files a person keeps beside a CLP's issue. Wayscope, 3 Dec 2026 (CLP builder plan task T2, branch
claude/clp-signed-copy; mockup notes/clp-signed-copy-mockup-1202, John: "Yes, as recommended" to Q1 to Q7, 3 Dec 2026).

The first kind is the SIGNED COPY: the finished or signed copy of an issue (a PDF or a Word .docx), one an issue. The store
is general (a kind, a CLP and an issue) so that "files sent with an issue" (task T10) can reuse it with a kind of its own.

WHAT WAYSCOPE DOES WITH A FILE
------------------------------
Keeps it and hands it back. It never opens, reads, prints or changes it, and it is NOT scanned for viruses (John's own yes,
2 Dec 2026, Q8): it is checked for
  * its TYPE by what it is, never by its name: a PDF starts "%PDF-"; a .docx is a zip holding "[Content_Types].xml" and
    "word/document.xml";
  * a Word file's insides, opened as a zip and read for three things (Q7): a macro (a macro content type, any "*.bin" part
    such as vbaProject.bin or an OLE object, a macro-enabled Office file inside it), a link to an OUTSIDE template or
    any other relationship that points outside the file (only an ordinary web link in the text is fine), and a linked or
    embedded object (oleObject / attachedTemplate / subDocument / control relationships). A chart's own embedded .xlsx
    (how Word keeps a chart's figures) is fine;
  * its SIZE: 10 MB a file, and 200 MB an organisation for every kind together (one place: LIMITS).
A PDF is passed on as it is (it can carry scripts and links of its own: part of the risk accepted in Q8).

WHO (Q14, Q15; John 2 Dec 2026)
-------------------------------
Planners and admins only: add, replace, remove and download. A team never sees one (its reads carry none; the routes
answer as for a CLP it cannot see). One signed copy an issue. It may be replaced or removed until the issue is sent to a
client group; after that it stays, and a correction is a new issue.
Q2 (John, 3 Dec 2026; BENDS Q14's "files fixed at the moment of sending" for the signed copy only): a signed copy may be
ADDED after the issue went to a group (the approve card sends in the same click, so that is the usual case); the page
asks first, the groups that have the issue see it at once, and from then it is fixed. No email.
Q1 (John, 3 Dec 2026; BENDS 31 Oct "a reviewer downloads the issue exactly as approved"): a client reviewer downloads the
signed copy of an issue sent to their group, through that group's sends only (clp_reviews._sent_to, the wall).
Q3: the download is named by Wayscope after the issue's own file ("… Issue 2 signed.pdf"); the name it was uploaded
with is kept for staff.

STORAGE
-------
Table clp_files (tenanted, in the organisation file, kept by a demo refresh), the bytes as base64 text as clp_issues
keeps the issue's Word file. In db.NO_DATA_TABLES: no figure and no kept read is built from these files.
Every SQL literal carries the tenant predicate (test_tenant_audit). No boolean column (a guard).
"""
import base64
import datetime
import io
import re
import secrets
import zipfile

import access
import db

# The limits, in ONE place (Q6, John 3 Dec 2026). The plan's 30 MB a CLP is for T10's files sent with an issue only.
LIMITS = {"file_bytes": 10 * 1024 * 1024, "org_bytes": 200 * 1024 * 1024}
MAX_BYTES = LIMITS["file_bytes"]

KINDS = ("signed",)
TYPES = {"pdf": ("PDF", "application/pdf", ".pdf"),
         "docx": ("Word", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".docx")}
NAME_MAX = 160
# a .docx's parts that are read: never more than this unpacked (a zip bomb meets this before memory does)
_PART_MAX = 2 * 1024 * 1024
_ENTRIES_MAX = 5000
# relationship types that make a Word file carry or run something besides its own words, pictures and charts
_BAD_REL = re.compile(r"/(attachedTemplate|oleObject|subDocument|frame|control|activeXControl|activeXControlBinary|"
                      r"vbaProject|wordVbaData|vbaData|externalLinkPath|externalLink)\s*$", re.I)
# an embedded part may only be a macro-free Office file (Word keeps a chart's figures as an embedded .xlsx)
_OK_EMBED = (".xlsx", ".docx", ".pptx")
_MACRO_TYPE = re.compile(r"macroEnabled|vbaProject|vbaData|ms-office\.activeX", re.I)

# What a person reads when a file is refused: one plain sentence each (the page prefixes "The signed copy was not
# added."). Never a status number or a supplier's words.
WORDS = {
    "type": "Use a PDF or a Word file (.docx).",
    "size": "It is over 10 MB.",
    "macro": "The Word file holds a macro or a link to an outside file. Save it as a plain .docx.",
    "empty": "The file is empty.",
    "full": "Your organisation's 200 MB for files is full.",
    "fixed": "Issue {no} has gone to a client group, so its signed copy stays. A correction is a new issue.",
    "none": "Issue {no} has no signed copy.",
    "issue": "No such issue.",
    "who": "Only a planner or an admin adds a signed copy.",
}


class Problem(Exception):
    """A refusal: `.why` is a WORDS key, `.status` the HTTP status, str() the sentence."""
    def __init__(self, why, status=422, **fmt):
        self.why, self.status = why, status
        super().__init__(WORDS[why].format(**fmt))


def _tenant():
    return db.current_tenant()


def _now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# --------------------------------------------------------------------------- #
#  The checks                                                                  #
# --------------------------------------------------------------------------- #

def kind_of(data):
    """'pdf' or 'docx' by what the bytes ARE; raises Problem('empty' | 'size' | 'type' | 'macro')."""
    if not isinstance(data, (bytes, bytearray)) or len(data) == 0:
        raise Problem("empty")
    if len(data) > MAX_BYTES:
        raise Problem("size", 413)
    if bytes(data[:5]) == b"%PDF-":
        return "pdf"
    if bytes(data[:4]) == b"PK\x03\x04":
        _docx_check(bytes(data))
        return "docx"
    raise Problem("type")


def _read_part(z, info):
    if info.file_size > _PART_MAX:
        raise Problem("type")
    with z.open(info) as f:
        return f.read(_PART_MAX + 1)[:_PART_MAX].decode("utf-8", "replace")


def _docx_check(data):
    """A plain Word document or a Problem. Opens the zip and reads only its content types and relationships."""
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
        infos = z.infolist()
    except (zipfile.BadZipFile, ValueError, OSError, EOFError):
        raise Problem("type")
    if len(infos) > _ENTRIES_MAX:
        raise Problem("type")
    names = {i.filename for i in infos}
    if "[Content_Types].xml" not in names or "word/document.xml" not in names:
        raise Problem("type")
    for i in infos:
        low = i.filename.lower()
        if low.endswith(".bin") or "vbaproject" in low or "activex" in low or low.endswith((".docm", ".dotm", ".xlsm", ".pptm", ".xlsb")):
            raise Problem("macro")
        if "/embeddings/" in "/" + low and not low.endswith(_OK_EMBED):
            raise Problem("macro")
    try:
        ct = _read_part(z, z.getinfo("[Content_Types].xml"))
        if _MACRO_TYPE.search(ct):
            raise Problem("macro")
        for i in infos:
            if not i.filename.lower().endswith(".rels"):
                continue
            rels = _read_part(z, i)
            for m in re.finditer(r"<Relationship\b[^>]*>", rels, re.I):
                tag = m.group(0)
                t = re.search(r'\bType\s*=\s*"([^"]*)"', tag)
                typ = t.group(1) if t else ""
                if _BAD_REL.search(typ):
                    raise Problem("macro")
                # a link OUT of the file: only an ordinary web link in the text is fine (Q7)
                if re.search(r'\bTargetMode\s*=\s*"External"', tag, re.I) and not re.search(r"/hyperlink\s*$", typ, re.I):
                    raise Problem("macro")
                if re.search(r"/package\s*$", typ, re.I):
                    g = re.search(r'\bTarget\s*=\s*"([^"]*)"', tag)
                    if not g or not g.group(1).lower().endswith(_OK_EMBED):
                        raise Problem("macro")
    except Problem:
        raise
    except Exception:     # a broken part (bad compression, a bad name): not a Word file we pass on
        raise Problem("type")


def clean_name(name):
    """The name a file was uploaded with, as plain words for staff: no path, no control characters, at most 160."""
    s = str(name or "").replace("\\", "/").split("/")[-1]
    s = re.sub(r"[\x00-\x1f\x7f]+", "", s).strip()
    return s[:NAME_MAX] or "file"


def download_name(issue_file_name, ftype, kind="signed"):
    """Q3: the file Wayscope hands back is named after the issue's own file: '… Issue 2 signed.pdf'."""
    base = re.sub(r"\.docx$", "", str(issue_file_name or "CLP issue"), flags=re.I).strip() or "CLP issue"
    return f"{base} {kind}{TYPES[ftype][2]}"


def disposition(name):
    """A Content-Disposition with nothing a person typed left unescaped: an ASCII fallback with only safe characters,
    and the full name percent-encoded (RFC 6266 / 5987)."""
    from urllib.parse import quote
    ascii_name = re.sub(r"[^A-Za-z0-9 ._()-]+", "_", str(name)).strip() or "file"
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(str(name), safe='')}"


# --------------------------------------------------------------------------- #
#  Reading                                                                     #
# --------------------------------------------------------------------------- #

_META = "id, clp_id, issue_no, kind, file_name, file_type, file_size, added_by, added_at, replaced"


def _rows(clp_id, kind="signed"):
    return db.query(f"SELECT {_META} FROM clp_files WHERE tenant_id = ? AND clp_id = ? AND kind = ? ORDER BY issue_no",
                    (_tenant(), str(clp_id), kind))


def _row(clp_id, issue_no, kind="signed"):
    rows = db.query(f"SELECT {_META} FROM clp_files WHERE tenant_id = ? AND clp_id = ? AND issue_no = ? AND kind = ?",
                    (_tenant(), str(clp_id), int(issue_no), kind))
    return rows[0] if rows else None


def used_bytes():
    """Every file kept by the organisation, every kind, in bytes."""
    rows = db.query("SELECT file_size FROM clp_files WHERE tenant_id = ?", (_tenant(),))
    return sum(int(r.get("file_size") or 0) for r in rows)


def sent_issues(clp_id):
    """{issue number: sorted group names} for every issue of the CLP sent to a client group."""
    import clp_reviews
    names = clp_reviews.group_names()
    out = {}
    for r in clp_reviews._review_rows(str(clp_id), kind="sent"):
        out.setdefault(int(r["issue_no"]), set()).add(names.get(r["group_id"]) or "a client group")
    return {k: sorted(v) for k, v in out.items()}


def meta_out(r, sent_to=None):
    word, _mime, _ext = TYPES.get(r.get("file_type"), ("File", "", ""))
    return {"issue_no": int(r["issue_no"]), "type": r.get("file_type"), "type_word": word,
            "size": int(r.get("file_size") or 0), "name": r.get("file_name"), "by": r.get("added_by"),
            "at": r.get("added_at"), "replaced": bool(int(r.get("replaced") or 0)),
            "sent_to": list(sent_to or []), "fixed": bool(sent_to)}


def signed_for(clp_id):
    """{issue number: the signed copy's details} for the Document history (staff reads only; the caller checks who)."""
    sent = sent_issues(clp_id)
    return {int(r["issue_no"]): meta_out(r, sent.get(int(r["issue_no"]))) for r in _rows(clp_id)}


def history_extra(clp_id, acc):
    """What the Document history adds for a planner or an admin, else nothing at all (a team sees no signed copy)."""
    if not access.can_approve(acc):
        return {}
    return {"signed": {str(k): v for k, v in signed_for(clp_id).items()},
            "sent": {str(k): v for k, v in sent_issues(clp_id).items()},
            "files_used": used_bytes(), "files_max": LIMITS["org_bytes"], "file_max": LIMITS["file_bytes"]}


# --------------------------------------------------------------------------- #
#  Writing                                                                     #
# --------------------------------------------------------------------------- #

def _issue(clp_id, issue_no):
    try:
        no = int(issue_no)
    except (TypeError, ValueError):
        raise Problem("issue", 404)
    rows = db.query("SELECT issue_no, file_name FROM clp_issues WHERE tenant_id = ? AND clp_id = ? AND issue_no = ?",
                    (_tenant(), str(clp_id), no))
    if not rows:
        raise Problem("issue", 404)
    return rows[0]


def add_signed(rec, issue_no, data, name, acc, by):
    """Keep `data` as the signed copy of the CLP's Issue `issue_no` (adding, or replacing one not yet sent). `rec` is the
    CLP record the caller could see. Returns the copy's details; raises Problem."""
    if not access.can_approve(acc):
        raise Problem("who", 403)
    issue = _issue(rec["id"], issue_no)
    no = int(issue["issue_no"])
    ftype = kind_of(data)
    old = _row(rec["id"], no)
    sent = sent_issues(rec["id"]).get(no)
    if old and sent:
        raise Problem("fixed", 409, no=no)
    if used_bytes() - (int(old["file_size"]) if old else 0) + len(data) > LIMITS["org_bytes"]:
        raise Problem("full", 413)
    b64 = base64.b64encode(bytes(data)).decode("ascii")
    at = _now()
    if old:
        db.execute("UPDATE clp_files SET file_name = ?, file_type = ?, file_size = ?, file_b64 = ?, added_by = ?, "
                   "added_at = ?, replaced = ? WHERE tenant_id = ? AND id = ?",
                   (clean_name(name), ftype, len(data), b64, by, at, 1, _tenant(), old["id"]))
    else:
        db.execute("INSERT INTO clp_files (tenant_id, id, clp_id, issue_no, kind, file_name, file_type, file_size, "
                   "file_b64, added_by, added_at, replaced) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                   (_tenant(), "cf-" + secrets.token_hex(6), rec["id"], no, "signed", clean_name(name), ftype,
                    len(data), b64, by, at, 0))
    return meta_out(_row(rec["id"], no), sent)


def remove_signed(rec, issue_no, acc):
    """Remove the signed copy of an issue not yet sent to a client group; raises Problem."""
    if not access.can_approve(acc):
        raise Problem("who", 403)
    no = int(_issue(rec["id"], issue_no)["issue_no"])
    old = _row(rec["id"], no)
    if not old:
        raise Problem("none", 404, no=no)
    if sent_issues(rec["id"]).get(no):
        raise Problem("fixed", 409, no=no)
    db.execute("DELETE FROM clp_files WHERE tenant_id = ? AND id = ?", (_tenant(), old["id"]))
    return {"removed": no}


def signed_file(clp_id, issue_no):
    """(download name, bytes, mime) of an issue's signed copy, or None. The caller has checked who may have it."""
    try:
        no = int(issue_no)
    except (TypeError, ValueError):
        return None
    rows = db.query("SELECT f.file_type, f.file_b64, i.file_name FROM clp_files f JOIN clp_issues i "
                    "ON i.tenant_id = f.tenant_id AND i.clp_id = f.clp_id AND i.issue_no = f.issue_no "
                    "WHERE f.tenant_id = ? AND f.clp_id = ? AND f.issue_no = ? AND f.kind = ?",
                    (_tenant(), str(clp_id), no, "signed"))
    if not rows or not rows[0].get("file_b64") or rows[0].get("file_type") not in TYPES:
        return None
    r = rows[0]
    return download_name(r.get("file_name"), r["file_type"]), base64.b64decode(r["file_b64"]), TYPES[r["file_type"]][1]


def signed_for_reviewer(clp_id, issue_no, rev):
    """The signed copy of an issue SENT to the reviewer's group (Q1), through that group's sends only; else None."""
    import clp_reviews
    try:
        no = int(issue_no)
    except (TypeError, ValueError):
        return None
    if no not in clp_reviews._sent_to(rev).get(str(clp_id or ""), []):
        return None
    return signed_file(clp_id, no)


def reviewer_meta(clp_id, issue_no):
    """What a reviewer's page says of an issue's signed copy (only its type), or None. The caller is the wall."""
    r = _row(clp_id, issue_no)
    if not r or r.get("file_type") not in TYPES:
        return None
    return {"type": r["file_type"], "type_word": TYPES[r["file_type"]][0]}
