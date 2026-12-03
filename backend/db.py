"""
Tiny database layer.

- On Render (or anywhere DATABASE_URL is set) it uses PostgreSQL, so forecasts
  persist across restarts.
- With no DATABASE_URL it falls back to a local SQLite file, which is handy for
  quick local testing.

The rest of the app calls query()/execute() and never worries which backend is
in use. SQL is written with '?' placeholders and translated to '%s' for Postgres.
"""
import contextvars
import os
import re
import sqlite3
import threading

DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
IS_PG = bool(DATABASE_URL)

# --------------------------------------------------------------------------- #
#  Phase 4.5 — the tenant key                                                  #
# --------------------------------------------------------------------------- #
# One tenant, no auth. What this phase buys is the DATA MODEL: every table
# carries tenant_id, it is part of every primary key, and every query filters on
# it. Behaviour is unchanged, because with one tenant the filter is a no-op —
# which is exactly why the pre-existing assertions are the proof it is safe.
#
# ⚠️ A tenant column with no filter is worse than no column: it looks like
#    isolation and is not. backend/tests/test_tenant_audit.py parses every SQL
#    literal in backend/*.py and fails if a read or write of a tenanted table has
#    no tenant_id predicate. That file, not this comment, is what keeps the
#    promise true after the next edit.
#
# ⚠️ tenant_id is in the PRIMARY KEY, not merely a column beside it. Ids here are
#    human-meaningful and client-supplied — locations are 'C01', routes are
#    'R001'. Two clients will both want 'C01'. With a global primary key the
#    second tenant's seed fails on a key violation and the app looks broken;
#    the column would be present and the isolation absent. That is why eleven
#    tables get a key rebuild rather than a plain ADD COLUMN.

TENANT_DEFAULT = os.environ.get("TENANT_ID", "default").strip() or "default"

# The tenanted tables. test_tenant_audit.py cross-checks this set against
# every CREATE TABLE in this file, so it cannot drift from the schema.
TENANTED_TABLES = {
    "forecasts", "locations", "routes", "route_geometry",
    "disciplines", "discipline_materials", "ipts",
    "design_sections", "work_sections", "zones", "route_haul_roads",
    # Phase 5a. Registered in the same edit that wrote the table, not after:
    # test_tenant_audit.py fails on a CREATE TABLE this set does not name, which is
    # what stops a table shipping with the column present and the isolation absent.
    "location_gates",
    # Week 1, 2026-09-01. Same rule, same edit. forecast_weeks hangs off a forecast
    # LINE and stockpile_weeks off a location; both are per-client data and both are
    # written by endpoints a second tenant would reach.
    "forecast_weeks", "stockpile_weeks",
    # 27 Oct 2026 (stockpile forecast): the planned use per pile per month. Same rule, same edit.
    "stockpile_plan",
    # 28 Oct 2026 (simulation v2, task 0e): a site's areas (unloading, loading, the wheel wash) — per tenant, in the
    # package, same rule, same edit.
    "site_areas",
    # 29 Oct 2026 (task 3a, concrete pours): each planned pour on a ready-mixed concrete line — per tenant, in the
    # package, same rule, same edit.
    "pours",
    # 31 Oct 2026 (task 4c PR 1, site layout designs): a site's layout, its phases (each a set of map things) and the
    # log of drawings brought in — per tenant, in the package, same rule, same edit.
    "site_layouts", "site_layout_phases", "site_layout_imports",
    # 31 Oct 2026 (task 4c PR 3): the pictures and PDF pages pinned on a layout by their four corners (staff only).
    # Per tenant, in the package, same rule, same edit.
    "site_layout_pictures",
    # 31 Oct 2026 (task 4a, PR 3a): each Construction Logistics Plan (its places, one team or all, the cover details, the
    # approval step) and each approved issue (its number, who sent and approved it, what changed, the Word file itself).
    # Per tenant, in the package, same rule, same edit.
    "clp_documents", "clp_issues",
    # 31 Oct 2026 (task 4a, PR 3b): the notes, tasks, approval steps and kept "Still to complete" lines on each CLP.
    # Per tenant, in the package, same rule, same edit.
    "clp_notes",
    # 31 Oct 2026 (task 4a, PR 3c): the client's reviewer groups (one per client organisation) and each issue sent to a
    # group with the group's decision on it. Per tenant, in the package, same rule, same edit.
    "clp_review_groups", "clp_reviews",
    # 3 Dec 2026 (CLP builder T2, clp_files.py): files kept beside a CLP's issue, the signed copy first. Per tenant, in
    # the package, same rule, same edit.
    "clp_files",
    # 2.5b, 2026-09-03. The editable copy of factors.json. Per tenant: two clients
    # will not share a payload table.
    "config",
    # Look-ahead v2 slice 1, 2026-09-09. A day layer on forecast_weeks, same rule, same
    # edit. Keyed by the week's line key plus a date; visibility is the parent line's ipt.
    "forecast_days",
    # 12 Oct 2026 (public map review §2.2d). The shared-road-section index built from
    # route_geometry: derived data, but derived from one tenant's baked routes and
    # carried in its package, so tenanted like the geometry it comes from.
    "route_sections",
    # 12 Oct 2026 (public map review §2.2b, D27). The council boundaries a tenant imports
    # (one row per polygon) and the per-route clip against them: both one tenant's data,
    # both carried in its package. Registered in the same edit as the tables.
    "areas", "route_area_km",
    # 14 Oct 2026 (the community considerations layer): the schools, bus stops, residential areas … a
    # tenant fetched from public sources along ITS routes, and the one row saying when and from what. One
    # tenant's data (the strip is its routes), carried in its package like the council areas.
    "community_features", "community_meta",
    # 16 Oct 2026 (CLOCS v5 C1, collisions.py): the police-reported injury collisions (DfT STATS19) along ITS
    # routes, and the one row saying which years and when. One tenant's data, carried in its package.
    "collision_records", "collision_meta",
    # 22 Oct 2026 (S16 / B5, abnormal loads): each abnormal load a tenant plans — its typed dimensions and weights, its
    # window, its status and references, and (from phase 2) its own routed line. One tenant's data, carried in its package.
    "abnormal_loads",
    # 22 Oct 2026 (evidence v3, traffic.py): DfT's traffic counts (AADF) at the count points along ITS routes, for the
    # evidence sheet's "expected for roads like these". One tenant's data, carried in its package.
    "traffic_counts",
    # 28 Oct 2026 (task 0c, route_choice.py): which stored option a route uses between two dates (a dated zone's diversion,
    # and from 0d a peak-hour choice). One tenant's routes, carried in its package. Registered in the same edit.
    "route_choice",
    # 29 Oct 2026 (task 0f-2, hour_times.py): each route's drive times for a lorry setting off at set weekday hours, one
    # row a HERE option, named by the stored option it matched. One tenant's routes, carried in its package.
    "route_hour_times",
    # 9 Nov 2026 (v2.1 task 2.1-9b, lorry_plan.py PR 2): a planner's own arrangement of a yard's lorries for one week of the
    # Lorry plan (which trip on which lorry, which day), kept until the week's loads change. Per tenant, in the package,
    # same rule, same edit.
    "lorry_plan_moves",
    # 17 Nov 2026 (best option step 3, route_record.py): the record of the route choices made (another main route, a road
    # for the busy hours) with a trip's figures saved on the day. Per tenant, in the package, same rule, same edit.
    "route_choice_record",
    # 5 Nov 2026 (group 6, concerns.py): the concerns the public reports on the public map (and staff add from an email or
    # a call), with the scheme's triage. Per tenant, in the package, same rule, same edit.
    "concerns",
}

# A contextvar rather than a module global, so Phase 6 can make the tenant
# request-scoped by setting it in one middleware WITHOUT touching any of the 139
# call sites this phase threads. Every one of them asks current_tenant(); none of
# them takes a tenant argument. That is the whole point of resolving it here.
_TENANT = contextvars.ContextVar("tenant_id", default=None)


def current_tenant():
    """The tenant every query filters on. One value today; per-request in Phase 6."""
    return _TENANT.get() or TENANT_DEFAULT


def set_current_tenant(tenant_id):
    """Set the active tenant for this context. Returns the token to reset with."""
    return _TENANT.set((tenant_id or "").strip() or TENANT_DEFAULT)


def reset_current_tenant(token):
    _TENANT.reset(token)

if IS_PG:
    import psycopg2
    import psycopg2.extras
    # psycopg2 wants the postgresql:// scheme
    if DATABASE_URL.startswith("postgres://"):
        DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql://", 1)
else:
    _SQLITE_PATH = os.path.join(os.path.dirname(__file__), "forecasts_local.db")


# --------------------------------------------------------------------------- #
#  Connections                                                                 #
# --------------------------------------------------------------------------- #
# 🔴 2026-09-09 night, MEASURED ON THE DEPLOYMENT: every query()/execute() opened a
# brand-new Postgres connection (TLS handshake + auth) and closed it. One Look-ahead
# read issues ~90 statements; at ~190 ms per connect that is 17 s, which is exactly
# what /api/forecast-days took live with ONE approved line, and /api/lookahead never
# came back. SQLite in the sandbox does the same read in 85 ms, so no test saw it.
#
# Postgres connections are now borrowed from a small pool and returned on close();
# the call sites are unchanged. A connection that comes back mid-transaction is rolled
# back before it is reused; one the server dropped while idle is discarded and the
# statement retried once on a fresh one. DB_POOL=0 restores one-connection-per-
# statement; DB_POOL_MAX sets the pool size (default 6 — Render's smallest Postgres
# allows ~97, uvicorn runs one process).
#
# 11 Nov 2026 (X-F1): psycopg2's pool does not wait: with every pooled connection lent out,
# getconn() raises at once and the statement opened a brand-new connection (~190 ms, above).
# Several heavy reads at once (one carbon build is ~300 statements) then paid that on every
# statement and stacked to minutes. A request now waits up to DB_POOL_WAIT_S (default 3 s;
# 0 = the old no-wait behaviour) for a pooled connection to come back, and only then opens a
# fresh one as before, so a pool held by something slow can still never hang a request.
# The wait is a semaphore with one slot per pooled connection; every _PooledConn gives its slot
# back exactly once on close() or discard() (every get_conn() caller closes in a finally).
_PG_POOL = None          # None = not built yet · False = unavailable · else the pool
_POOL_SLOTS = None       # threading.BoundedSemaphore(pool size), built with the pool
POOL_STATS = {"waited": 0, "wait_ran_out": 0, "fresh": 0}
_HELD = threading.local()  # how many pooled connections this thread holds (a nested borrow never waits)
_TX_IDLE = 0             # psycopg2.extensions.TRANSACTION_STATUS_IDLE


def _pool_wait_s():
    try:
        return max(0.0, min(30.0, float(os.getenv("DB_POOL_WAIT_S", "3") or 3)))
    except ValueError:
        return 3.0


def _take_slot():
    """A slot for one pooled connection: at once if one is free, else after waiting up to
    DB_POOL_WAIT_S. False = the wait ran out (the caller opens its own connection)."""
    slots = _POOL_SLOTS
    if slots is None:
        return True
    if slots.acquire(blocking=False):
        return True
    if getattr(_HELD, "n", 0) > 0:
        # This thread already holds a pooled connection and asks for another (a nested read): waiting
        # could only wait on itself and its neighbours doing the same, so it opens its own at once.
        POOL_STATS["wait_ran_out"] += 1
        return False
    wait = _pool_wait_s()
    POOL_STATS["waited"] += 1
    if wait > 0 and slots.acquire(timeout=wait):
        return True
    POOL_STATS["wait_ran_out"] += 1
    if POOL_STATS["wait_ran_out"] in (1, 10, 100) or POOL_STATS["wait_ran_out"] % 1000 == 0:
        print(f"⚠️  db: no pooled connection free after {wait:g} s, opening a fresh one "
              f"({POOL_STATS['wait_ran_out']} times since start-up)")
    return False


def _pg_pool():
    global _PG_POOL, _POOL_SLOTS
    if _PG_POOL is None:
        if os.getenv("DB_POOL", "1").strip() == "0":
            _PG_POOL = False
        else:
            try:
                from psycopg2 import pool as _pgpool
                size = max(2, int(os.getenv("DB_POOL_MAX", "6") or 6))
                built = _pgpool.ThreadedConnectionPool(1, size, DATABASE_URL)
                _POOL_SLOTS = threading.BoundedSemaphore(size)     # set before the pool is seen
                _PG_POOL = built
                print("db: Postgres connection pool ready")
            except Exception as e:
                print("⚠️  db: connection pool unavailable, one connection per statement:", e)
                _PG_POOL = False
    return _PG_POOL or None


class _PooledConn:
    """
    A connection borrowed from the pool. Quacks like the psycopg2 connection (cursor,
    commit, rollback, …); close() RETURNS it to the pool instead of closing it, so
    every existing `conn = get_conn() … conn.close()` site works unchanged.
    """
    __slots__ = ("_pool", "_conn", "_slot")

    def __init__(self, pool, conn, slot=None):
        self._pool, self._conn, self._slot = pool, conn, slot   # slot: the semaphore to give back once
        if slot is not None:
            _HELD.n = getattr(_HELD, "n", 0) + 1

    def _give_slot(self):
        slot, self._slot = self._slot, None
        if slot is not None:
            _HELD.n = max(0, getattr(_HELD, "n", 0) - 1)
            slot.release()

    def __getattr__(self, name):
        conn = object.__getattribute__(self, "_conn")
        if conn is None:
            raise RuntimeError("connection already returned to the pool")
        return getattr(conn, name)

    def discard(self):
        """Drop this connection for good (it failed mid-statement)."""
        conn, self._conn = self._conn, None
        if conn is None:
            return
        try:
            self._pool.putconn(conn, close=True)
        except Exception:
            try:
                conn.close()
            except Exception:
                pass
        finally:
            self._give_slot()

    def close(self):
        conn, self._conn = self._conn, None
        if conn is None:
            return
        dead = False
        try:
            if conn.closed:
                dead = True
            elif conn.get_transaction_status() != _TX_IDLE:
                conn.rollback()             # never hand a half-open transaction to the next caller
        except Exception:
            dead = True
        try:
            self._pool.putconn(conn, close=dead)
        except Exception:
            try:
                conn.close()
            except Exception:
                pass
        finally:
            self._give_slot()


def _is_conn_error(e):
    """A dropped/dead connection, as opposed to a bad statement. Name-based so the
    sandbox (no psycopg2) can exercise the retry with a stand-in exception."""
    return type(e).__name__ in ("OperationalError", "InterfaceError")


def get_conn():
    if IS_PG:
        pool = _pg_pool()
        if pool is not None and _take_slot():
            slots = _POOL_SLOTS
            try:
                conn = pool.getconn()
                if conn.closed:               # died while idle in the pool — replace it
                    pool.putconn(conn, close=True)
                    conn = pool.getconn()
                return _PooledConn(pool, conn, slots)
            except Exception as e:
                if slots is not None:
                    slots.release()           # nothing was lent: give the slot straight back
                print("⚠️  db: pool getconn failed, opening a fresh connection:", e)
        if pool is not None:
            POOL_STATS["fresh"] += 1
        return psycopg2.connect(DATABASE_URL)
    conn = sqlite3.connect(_SQLITE_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def _adapt(sql):
    """SQLite uses ?, Postgres uses %s."""
    return sql.replace("?", "%s") if IS_PG else sql


def _run(sql, params, fetch):
    """
    One statement on a borrowed connection. If the connection turns out to be dead
    (the server dropped it while it sat in the pool), discard it and retry ONCE on a
    fresh one. A statement error is raised as before — a retry would not fix it.
    """
    for attempt in (0, 1):
        conn = get_conn()
        try:
            if IS_PG and fetch:
                cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
            else:
                cur = conn.cursor()
            cur.execute(_adapt(sql), params)
            if fetch:
                return [dict(r) for r in cur.fetchall()]
            conn.commit()
            note_write(sql)
            return cur.rowcount     # 26 Nov 2026: execute()'s answer, the rows the write changed
        except Exception as e:
            if attempt == 0 and _is_conn_error(e) and isinstance(conn, _PooledConn):
                conn.discard()
                continue
            raise
        finally:
            conn.close()


# --------------------------------------------------------------------------- #
#  22 Oct 2026 — the data version (read_cache.py's invalidation)               #
# --------------------------------------------------------------------------- #
# A counter that goes up after every committed write that could change what a reader sees.
# read_cache.py keeps a whole read (the map's council figures) only while this counter is
# unchanged, so a cached answer never outlives a write. Bumped AFTER the commit: a reader that
# notes the version before it starts can never store figures older than the version it noted.
#
# The tables below are the only ones whose writes do NOT bump it: who signed in, sessions,
# sign-in links, the audit trail, the throttle and the lead form. Those are written on plain
# reads (a session's last_seen_at, a page open in the audit trail), and none of them is a
# figure. Every other table — and any statement this does not recognise — bumps: a new table
# invalidates by default, which can only cost a rebuild, never a stale figure.
#
# ⚠️ Per PROCESS. Render runs one uvicorn process (render.yaml's startCommand has no
#    --workers; test_areas.py holds that). A second worker or instance would not see this
#    process's writes, and the version must then move into the database.
# 31 Oct 2026 (task 4a, PR 3b): + clp_notes. No figure and no kept read is built from a CLP's notes and tasks, and a
# note must not throw away the kept CLP drafts (each a heavy build).
# 31 Oct 2026 (task 4a, PR 3c): + clp_review_groups, clp_reviews. A send to the client's reviewers or their decision is no
# figure; the one kept read that prints a decision (a CLP's draft, its Document history) carries the decisions in its key.
# 31 Oct 2026 (task 4c PR 3): + site_layout_pictures. No figure and no kept read is built from a pinned picture (the
# staff map reads them fresh), and moving one must not throw away the kept staff reads.
# 5 Nov 2026 (group 6): + concerns. A PUBLIC send writes it: it must not throw away the kept staff reads (a flood of
# reports would otherwise make every heavy read rebuild); the concern figures are read fresh.
# 23 Nov 2026 (the "Working" list): + working_jobs, the record of what long job is running (working.py). It is written at
# every batch of a Route all: bumping would empty every kept read at each one. No figure is built from it.
# 3 Dec 2026 (CLP builder T2): + clp_files, the files kept beside an issue (the signed copy). No figure and no kept read
# is built from them (a CLP draft never prints one), and adding a 10 MB file must not throw away the kept CLP drafts.
NO_DATA_TABLES = frozenset({"audit_log", "auth_attempts", "auth_tokens", "user_sessions", "users",
                            "demo_requests", "clp_notes", "clp_review_groups", "clp_reviews",
                            "site_layout_pictures", "concerns", "tool_leads", "working_jobs", "clp_files"})
_DATA_VERSION = [0]
_WRITE_TABLE_RE = None


def data_version():
    """The current data version (see above)."""
    return _DATA_VERSION[0]


def bump_data_version():
    """Every cached read is out of date from now on. Writers that commit on their own
    connection (tenant_package, limits) call this after the commit."""
    _DATA_VERSION[0] += 1


def written_table(sql):
    """The table an INSERT / UPDATE / DELETE / REPLACE writes, lower case; None for anything else."""
    global _WRITE_TABLE_RE
    if _WRITE_TABLE_RE is None:
        import re
        _WRITE_TABLE_RE = re.compile(
            r"^\s*(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE|DELETE\s+FROM)\s+\"?(\w+)", re.I)
    m = _WRITE_TABLE_RE.match(sql or "")
    return m.group(1).lower() if m else None


def note_write(sql):
    """After a committed statement: bump the data version unless it wrote only a NO_DATA_TABLES table."""
    if written_table(sql) not in NO_DATA_TABLES:
        bump_data_version()


# 11 Nov 2026 (CLOCS idea C-I1): a build that repeats the same reads many times (gate_arrivals.queue_months reads every
# month's arrivals: 842 statements, each its own connection on live when the pool is empty) runs inside select_memo():
# within it an identical SELECT is answered from the first answer, as copies. Per context (contextvars), so another
# request on another thread never sees it; nothing outside the `with` changes. Never wrap a write in it.
_SELECT_MEMO = contextvars.ContextVar("select_memo", default=None)


class select_memo:
    def __enter__(self):
        self._token = _SELECT_MEMO.set({})
        return self

    def __exit__(self, *exc):
        _SELECT_MEMO.reset(self._token)
        return False


def query(sql, params=()):
    """Run a SELECT and return a list of plain dicts."""
    memo = _SELECT_MEMO.get()
    if memo is None:
        return _run(sql, params, fetch=True)
    key = (sql, tuple(params or ()))
    if key not in memo:
        memo[key] = _run(sql, params, fetch=True)
    return [dict(r) for r in memo[key]]


def execute(sql, params=()):
    """Run an INSERT/UPDATE/DELETE and commit.

    26 Nov 2026 (the Look-ahead's weeks fill race): returns how many rows the statement changed (the driver's
    rowcount: 0 when an INSERT ... ON CONFLICT DO NOTHING met an existing row, or an UPDATE matched none). Callers
    that ignored the old None are unchanged. The data version moves as before, even when nothing changed: a rebuild
    too many, never a stale figure."""
    return _run(sql, params, fetch=False)


def execute_atomic(steps):
    """
    12 Oct 2026 (the road-sections review): several writes on ONE connection, committed
    ONCE, rolled back together on any error — so a reader never sees half of a replace
    (a DELETE without its INSERTs) and a replace that fails leaves the old rows in place.

    `steps` is a list of (sql, params) for one statement, or (sql, [params, ...]) with a
    third item True for one statement over many rows (executemany; on Postgres
    psycopg2.extras.execute_batch, which sends the rows in pages rather than one round
    trip each). A dead pooled connection is retried once, as _run does: nothing was
    committed, so the retry repeats the whole set.
    """
    for attempt in (0, 1):
        conn = get_conn()
        try:
            cur = conn.cursor()
            for step in steps:
                sql, params = step[0], step[1]
                many = len(step) > 2 and step[2]
                if many:
                    rows = list(params or [])
                    if not rows:
                        continue
                    if IS_PG:
                        psycopg2.extras.execute_batch(cur, _adapt(sql), rows, page_size=200)
                    else:
                        cur.executemany(_adapt(sql), rows)
                else:
                    cur.execute(_adapt(sql), params)
            conn.commit()
            if any(written_table(step[0]) not in NO_DATA_TABLES for step in steps):
                bump_data_version()
            return None
        except Exception as e:
            try:
                conn.rollback()
            except Exception:
                pass
            if attempt == 0 and _is_conn_error(e) and isinstance(conn, _PooledConn):
                conn.discard()
                continue
            raise
        finally:
            conn.close()


# FORECASTS_DDL was here. Phase 4.5 made _TENANT_DDL["forecasts"] the single source
# for this table, so a second copy of the DDL could only ever drift out of it — and a
# drifted copy without tenant_id is precisely the "column present, isolation absent"
# failure this phase exists to prevent. Use _create_tenanted(cur, "forecasts").


def _create_tenanted(cur, table):
    """
    Create one tenanted table from the single-source DDL in _TENANT_DDL.

    A FRESH database is born with tenant_id already in the key, so it never needs
    the Phase 4.5 migration at all. init_tenant() exists for databases that
    predate 4.5 — including the live Postgres — where IF NOT EXISTS makes this a
    no-op and the migration does the work instead.
    """
    cur.execute(_TENANT_DDL[table].replace("CREATE TABLE ", "CREATE TABLE IF NOT EXISTS ", 1))


def init_db():
    """
    Create the forecasts table, or replace a pre-Phase-2 one.

    The Phase 2 key is (route_id, month_index, discipline, section_id), so one route
    can carry ballast for superstructure and fill for substructure in the same month.

    discipline and section_id are NOT NULL DEFAULT '' rather than nullable on purpose:
    NULLs compare distinct inside a UNIQUE constraint in both Postgres and SQLite, so a
    nullable column would leave the row unconstrained, ON CONFLICT would never fire, and
    re-saving a matrix row would insert a duplicate instead of updating it.
    """
    conn = get_conn()
    try:
        cur = conn.cursor()
        _create_tenanted(cur, "forecasts")
        conn.commit()
        _migrate_forecasts_to_phase2(conn, cur)
        # Task F: the line's IPT. Plain ADD COLUMN on both backends; in _TENANT_DDL too.
        # 29 Oct 2026 (3b-2): the three reinforcement-from-concrete columns, the same way.
        for col, typ in (("ipt", "TEXT"), ("concrete_m3", "REAL"), ("rebar_kg_per_m3", "REAL"),
                         ("structure_type", "TEXT")):
            try:
                if IS_PG:
                    cur.execute(f"ALTER TABLE forecasts ADD COLUMN IF NOT EXISTS {col} {typ}")
                else:
                    cur.execute(f"ALTER TABLE forecasts ADD COLUMN {col} {typ}")
                conn.commit()
            except Exception:
                conn.rollback()  # column already present - fine
    finally:
        conn.close()


def _migrate_forecasts_to_phase2(conn, cur):
    """
    Replace a pre-Phase-2 forecasts table.

    Phase 2 is a clean rebuild: the 69 legacy forecasts are keyed on legacy route ids
    that have no geometry in the routing network, and are being re-authored rather than
    migrated. So this does NOT translate the old rows.

    It does not destroy them either. The old table is renamed to forecasts_legacy and
    left on disk — invisible to every endpoint, which is what was asked for, but
    recoverable if something turns out to have been needed. Drop it yourself once you
    are happy:  DROP TABLE forecasts_legacy;

    Idempotent: the presence of the 'discipline' column is the flag for 'already done'.
    """
    if _has_column(cur, "forecasts", "discipline"):
        return

    n = 0
    try:
        cur.execute("SELECT COUNT(*) FROM forecasts")
        n = (cur.fetchone() or [0])[0]
    except Exception:
        conn.rollback()

    try:
        cur.execute("DROP TABLE IF EXISTS forecasts_legacy")
        cur.execute("ALTER TABLE forecasts RENAME TO forecasts_legacy")
        _create_tenanted(cur, "forecasts")
        conn.commit()
        print(f"Phase 2: forecasts rebuilt on the widened key. "
              f"{n} legacy row(s) moved to forecasts_legacy — drop that table when ready.")
    except Exception as e:
        conn.rollback()
        print("Phase 2 forecasts migration skipped:", e)


def count_forecasts():
    return query("SELECT COUNT(*) AS n FROM forecasts WHERE tenant_id = ?",
                 (current_tenant(),))[0]["n"]


def init_network_db():
    """Tables for the dynamic routing platform: locations, routes, cached geometry."""
    conn = get_conn()
    try:
        cur = conn.cursor()
        _create_tenanted(cur, "locations")
        conn.commit()
        # migrate pre-existing tables: add the newer columns if they're missing.
        # network.seed_network() writes role/materials on the very first boot, so
        # these have to exist before the seed runs, not lazily on first edit.
        for col, typ in (
            ("role", "TEXT"),
            ("materials", "TEXT"),
            ("supplies", "TEXT"),
            ("receives", "TEXT"),
        ):
            try:
                if IS_PG:
                    cur.execute(f"ALTER TABLE locations ADD COLUMN IF NOT EXISTS {col} {typ}")
                else:
                    cur.execute(f"ALTER TABLE locations ADD COLUMN {col} {typ}")
                conn.commit()
            except Exception:
                conn.rollback()  # column already present — fine
        # gate points: the actual access/egress coordinate HERE should route to, when it
        # differs from the node centre. Nullable — most sites don't have one recorded yet,
        # and routing falls back to lat/lon until they do. Filling one in later needs no
        # migration, just an UPDATE.
        # Phase 2 additions.
        #   default_section_id — a convenience pre-fill for the submission matrix only.
        #     Work sections OVERLAP (a station can be a point section inside a band inside a corridor-wide row),
        #     so this can never be the authoritative section — that lives on the forecast
        #     line. Left NULL until someone sets it deliberately; see the README note on
        #     why the a1_data.js work-section tags were NOT used to seed it.
        #   vendor / detail — salvaged from a1_data.js before that file was retired.
        #     Commercial data recorded nowhere else.
        for col, typ in (("default_section_id", "TEXT"), ("vendor", "TEXT"), ("detail", "TEXT")):
            try:
                if IS_PG:
                    cur.execute(f"ALTER TABLE locations ADD COLUMN IF NOT EXISTS {col} {typ}")
                else:
                    cur.execute(f"ALTER TABLE locations ADD COLUMN {col} {typ}")
                conn.commit()
            except Exception:
                conn.rollback()  # column already present — fine
        for col, typ in (("gate_lat", "REAL"), ("gate_lon", "REAL")):
            try:
                if IS_PG:
                    cur.execute(f"ALTER TABLE locations ADD COLUMN IF NOT EXISTS {col} {typ}")
                else:
                    cur.execute(f"ALTER TABLE locations ADD COLUMN {col} {typ}")
                conn.commit()
            except Exception:
                conn.rollback()  # column already present — fine
        _create_tenanted(cur, "routes")
        _create_tenanted(cur, "route_geometry")
        # 12 Oct 2026 (§2.2d): the shared-section index. Born with tenant_id in the
        # key, so no migration; a plain CREATE IF NOT EXISTS on both backends.
        _create_tenanted(cur, "route_sections")
        # 12 Oct 2026 (§2.2b): the council areas and the route clip. Born with tenant_id
        # in the key, so no migration; a plain CREATE IF NOT EXISTS on both backends.
        _create_tenanted(cur, "areas")
        _create_tenanted(cur, "route_area_km")
        # 14 Oct 2026: the community considerations layer. Born with tenant_id in the key.
        _create_tenanted(cur, "community_features")
        _create_tenanted(cur, "community_meta")
        # 16 Oct 2026: the collision history (CLOCS v5 C1). Born with tenant_id in the key.
        _create_tenanted(cur, "collision_records")
        _create_tenanted(cur, "collision_meta")
        # 22 Oct 2026: the abnormal loads (S16 / B5). Born with tenant_id in the key. A column the DDL gained after a
        # database first made the table (phase 2's actions_json / roads_json on a copy booted at phase 1) is ADDed here,
        # plain ADD COLUMN on both backends — the table's columns are all nullable TEXT / REAL / BOOLEAN with defaults.
        _create_tenanted(cur, "abnormal_loads")
        conn.commit()
        try:
            have = set(_columns_of(cur, "abnormal_loads"))
            for col in _ddl_columns(_TENANT_DDL["abnormal_loads"]):
                if col in have:
                    continue
                typ = _ddl_column_type(_TENANT_DDL["abnormal_loads"], col)
                cur.execute(f"ALTER TABLE abnormal_loads ADD COLUMN {col} {typ}")
                conn.commit()
        except Exception as e:
            conn.rollback()
            print("⚠️  abnormal_loads: a missing column could not be added:", e)
        _create_tenanted(cur, "traffic_counts")     # 22 Oct 2026 (evidence v3). Born with tenant_id in the key.
        conn.commit()
        _create_tenanted(cur, "route_choice")       # 28 Oct 2026 (task 0c). Born with tenant_id in the key.
        conn.commit()
        try:                                        # 5 Nov 2026 (task 0d-2): the busy-hours road's line, when put in use
            if IS_PG:
                cur.execute("ALTER TABLE route_choice ADD COLUMN IF NOT EXISTS line_fp TEXT")
            else:
                cur.execute("ALTER TABLE route_choice ADD COLUMN line_fp TEXT")
            conn.commit()
        except Exception:
            conn.rollback()  # column already present — fine
        _create_tenanted(cur, "route_hour_times")   # 29 Oct 2026 (task 0f-2). Born with tenant_id in the key.
        conn.commit()
        # 22 Oct 2026 (evidence v3): the vehicle details, NULL until the next fetch
        try:
            if IS_PG:
                cur.execute("ALTER TABLE collision_records ADD COLUMN IF NOT EXISTS detail_json TEXT")
            else:
                cur.execute("ALTER TABLE collision_records ADD COLUMN detail_json TEXT")
            conn.commit()
        except Exception:
            conn.rollback()  # column already present — fine
        _migrate_route_geometry_key(conn, cur)
        # Phase 3: which zones were avoided when this leg was baked, as a comma-separated
        # list of zone ids ('' = baked with no zones in force). Nullable, and NULL means
        # "baked before zones existed, provenance unknown" — zones.invalidate() treats
        # those rows differently and less precisely, so the distinction has to survive.
        # Plain ADD COLUMN on both backends: no key change, so SQLite needs no rebuild.
        # Phase 4: what a haul road did to this leg. Recorded rather than recomputed,
        # because once the assigned haul speed has been substituted into duration_hr it
        # cannot be backed out of that number alone.
        #   haul_zones       comma-separated haul-road zone ids threaded into this leg.
        #                    '' = baked with none, NULL = baked before Phase 4. Same
        #                    three-state convention as zones_applied, same reason: the
        #                    difference between "none applied" and "we don't know".
        #   haul_km          how much of this leg runs on drawn haul road
        #   duration_hr_here HERE's own duration for the leg BEFORE substitution.
        #                    duration_hr holds the ADJUSTED figure, because that is what
        #                    route_analysis() reads and the point of assigning a speed is
        #                    that cycle time moves. Keeping the raw figure is what makes
        #                    the adjustment auditable rather than a number that appeared.
        # 28 Oct 2026 (task 0c): avoids = the dated zone ids a WAY ROUND (alt_index >= 10, route_choice.WAY_ROUND_BASE)
        # was baked to miss; NULL on every row HERE ranked (0-2)
        for col, typ in (("zones_applied", "TEXT"), ("haul_zones", "TEXT"),
                         ("haul_km", "REAL"), ("duration_hr_here", "REAL"), ("avoids", "TEXT"),
                         # 29 Oct 2026 (task 3c): the holding-area mark (holding.py)
                         ("holding_id", "TEXT"), ("holding_at_km", "REAL"), ("holding_tail_hr", "REAL")):
            try:
                if IS_PG:
                    cur.execute(f"ALTER TABLE route_geometry ADD COLUMN IF NOT EXISTS {col} {typ}")
                else:
                    cur.execute(f"ALTER TABLE route_geometry ADD COLUMN {col} {typ}")
                conn.commit()
            except Exception:
                conn.rollback()  # column already present — fine
    finally:
        conn.close()


def _migrate_route_geometry_key(conn, cur):
    """
    Widen route_geometry's key from (route_id, vehicle_profile) to
    (route_id, vehicle_profile, leg, alt_index).

    Step B routes each pair twice — 'loaded' out and 'return' back, the return leg at
    tare weight so different weight limits apply — and keeps up to three HERE
    alternatives per leg. Pre-Step-B rows were all laden first-choice routes, so they
    migrate to leg='loaded', alt_index=0 and stay valid.

    Postgres can redefine the constraint in place. SQLite cannot drop a primary key at
    all, so there the table is rebuilt and copied. Both paths are idempotent: the
    presence of the 'leg' column is the flag for 'already migrated'.
    """
    if _has_column(cur, "route_geometry", "leg"):
        return

    if IS_PG:
        for stmt in (
            "ALTER TABLE route_geometry ADD COLUMN IF NOT EXISTS leg TEXT NOT NULL DEFAULT 'loaded'",
            "ALTER TABLE route_geometry ADD COLUMN IF NOT EXISTS alt_index INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE route_geometry DROP CONSTRAINT IF EXISTS route_geometry_pkey",
            "ALTER TABLE route_geometry ADD PRIMARY KEY (route_id, vehicle_profile, leg, alt_index)",
        ):
            try:
                cur.execute(stmt)
                conn.commit()
            except Exception:
                conn.rollback()
        return

    # SQLite: rebuild, copy, swap. Old rows become laden first-choice routes.
    try:
        cur.execute("ALTER TABLE route_geometry RENAME TO route_geometry_old")
        cur.execute(
            """
            CREATE TABLE route_geometry (
                route_id        TEXT NOT NULL,
                vehicle_profile TEXT NOT NULL,
                leg             TEXT NOT NULL DEFAULT 'loaded',
                alt_index       INTEGER NOT NULL DEFAULT 0,
                geometry        TEXT,
                distance_km     REAL,
                duration_hr     REAL,
                computed_at     TEXT,
                error           TEXT,
                PRIMARY KEY (route_id, vehicle_profile, leg, alt_index)
            )
            """
        )
        cur.execute(
            "INSERT INTO route_geometry "
            "(route_id, vehicle_profile, leg, alt_index, geometry, distance_km, duration_hr, computed_at, error) "
            "SELECT route_id, vehicle_profile, 'loaded', 0, geometry, distance_km, duration_hr, computed_at, error "
            "FROM route_geometry_old"
        )
        cur.execute("DROP TABLE route_geometry_old")
        conn.commit()
    except Exception:
        conn.rollback()


def _migrate_pre_3d_tasks(cur):
    """PR 3d, once at boot, every tenant: a task the contractor wrote before the client tabs existed belongs to the
    contractor's thread (PR 3c's reviewers never wrote a task)."""
    cur.execute("UPDATE clp_notes SET review_group = NULL WHERE kind = 'task' AND review_group IS NOT NULL "
                "AND (written_key IS NULL OR written_key NOT LIKE 'r:%')")


def pre_3d_clp_note(row):
    """The same rule for an organisation file written before PR 3d (its clp_notes rows carry no `from_note`)."""
    if ("from_note" not in row and row.get("kind") == "task" and row.get("review_group")
            and not str(row.get("written_key") or "").startswith("r:")):
        return {**row, "review_group": None}
    return row


def _has_column(cur, table, column):
    """True if `table` already has `column`. Used to make migrations idempotent."""
    try:
        if IS_PG:
            cur.execute(
                "SELECT 1 FROM information_schema.columns "
                "WHERE table_name = %s AND column_name = %s",
                (table, column),
            )
            return cur.fetchone() is not None
        cur.execute(f"PRAGMA table_info({table})")
        return any(r[1] == column for r in cur.fetchall())
    except Exception:
        return False


def count_locations():
    return query("SELECT COUNT(*) AS n FROM locations WHERE tenant_id = ?",
                 (current_tenant(),))[0]["n"]


# --------------------------------------------------------------------------- #
#  Phase 2 — discipline taxonomy                                               #
# --------------------------------------------------------------------------- #
def init_taxonomy_db():
    """
    Discipline / IPT / section tables.

    Two flags on both disciplines and work_sections, and they are NOT the same question:
      active   — does this exist in the current org configuration? (a team merged into another: no)
      in_scope — does this tenant haul to it? (a design-only section, or a discipline another
                 contractor supplies: no)
    Conflating them means you cannot express "we track this, but someone else hauls it".

    Nothing is ever deleted — scope arrives in segments and IPTs merge and may un-merge,
    so a historical forecast referencing a since-merged IPT must still resolve.

    There is deliberately no design_section_disciplines table. "Superstructure only"
    is a MAINLINE rule, not a design-section rule — a design section can also contain
    a terminal, a depot and a maintenance facility where the scope is fuller. Scope
    varies by work section, which is why in_scope sits on work_sections.
    """
    conn = get_conn()
    try:
        cur = conn.cursor()
        _create_tenanted(cur, "disciplines")
        # many-to-many on purpose: 'Large aggregate / ballast' belongs to BOTH
        # substructure (sub-ballast) and superstructure (track ballast). Nest it under
        # one discipline and the copies drift.
        _create_tenanted(cur, "discipline_materials")
        _create_tenanted(cur, "ipts")
        _create_tenanted(cur, "design_sections")
        _create_tenanted(cur, "work_sections")
        conn.commit()
    finally:
        conn.close()


# --------------------------------------------------------------------------- #
#  Phase 3 — zones (geofencing + disruptions, one table)                       #
# --------------------------------------------------------------------------- #
def init_zones_db():
    """
    One table for both halves of Phase 3.

    Phases 3 and 3.5 were planned separately — geofencing that steers HERE away from an
    area, and curated disruptions drawn on the map with a date range. Built separately
    that is two polygon editors, two tables, and no answer to the only question anyone
    actually asks: "this closure shuts a road — does it change my routing?". One table
    with an `affects_routing` flag answers it.

      affects_routing = TRUE   the bbox goes to HERE as avoid[areas]; baked geometry
                               that crosses it is invalidated and re-routed
      affects_routing = FALSE  drawn on the map, ignored by the router — a works area
                               planners should see but that does not close a road

    `geometry` is a GeoJSON *geometry* object as text (Polygon or LineString), not a
    Feature. The full shape is stored even though HERE only accepts bounding boxes,
    because the map draws the real polygon and only the router reduces it — see
    zones.bbox_of() for why that reduction over-blocks.

    Dates are TEXT 'YYYY-MM-DD', matching the rest of the codebase's ISO-string habit
    rather than introducing a DATE type that SQLite would not enforce anyway. NULL at
    either end means open-ended: a zone with no starts_on has always applied.

    `active` is not in the original Phase 3 sketch. It is here for the same reason the
    taxonomy tables have it: a zone that stops applying is history someone may need to
    explain a past bake, and deleting it destroys that. Deactivating leaves the record
    and drops it out of routing.
    """
    conn = get_conn()
    try:
        cur = conn.cursor()
        _create_tenanted(cur, "zones")
        conn.commit()
        # Phase 4: two columns that only mean anything for kind = 'haul_road'.
        #   speed_kph   the assigned running speed on this road. HERE will not accept a
        #               custom speed, so it is applied afterwards by substitution — see
        #               haul.py. NULL means "no assigned speed", and a haul road with
        #               NULL is routed through but its duration is left as HERE gave it.
        #   haul_mode   'splice' or 'via'. Which of the two ways of making a route use
        #               this road applies. See haul.MODES — the choice depends on
        #               whether HERE's map knows the road exists, which is a fact about
        #               the world, not a preference.
        # 28 Oct 2026 (simulation v2): location_id = a road inside a site (also in init_lookahead_db)
        # 8 Nov 2026 (task 2.1-12): a works area made from a site layout's phase remembers the phase and its version
        for col, typ in (("speed_kph", "REAL"), ("haul_mode", "TEXT"), ("location_id", "TEXT"),
                         ("from_phase_id", "TEXT"), ("from_phase_version", "INTEGER"),
                         # 9 Nov 2026 (v2.1 task 2.1-1): a traffic limit (traffic_limits.py)
                         ("limit_value", "REAL"), ("limit_counts", "TEXT"), ("limit_basis", "TEXT"),
                         ("limit_public", "INTEGER")):
            try:
                if IS_PG:
                    cur.execute(f"ALTER TABLE zones ADD COLUMN IF NOT EXISTS {col} {typ}")
                else:
                    cur.execute(f"ALTER TABLE zones ADD COLUMN {col} {typ}")
                conn.commit()
            except Exception:
                conn.rollback()  # column already present — fine
        # Phase 4: which routes use which haul road.
        #
        # Deliberately NOT inferred from proximity. A haul road near a route is not the
        # same as a haul road that route uses, and getting that wrong is expensive in
        # exactly the way this codebase is trying to avoid: every wrong guess re-bakes a
        # leg and spends a HERE call. It is also what the user asked for — a haul road is
        # attached ON the route, not drawn and left to find its own traffic.
        #
        # `seq` orders multiple haul roads along one route, because a route that uses two
        # of them must enter them in the right order or the splice produces a line that
        # doubles back. The return leg walks the same list in reverse.
        _create_tenanted(cur, "route_haul_roads")
        conn.commit()
    finally:
        conn.close()


def count_zones():
    return query("SELECT COUNT(*) AS n FROM zones WHERE tenant_id = ?",
                 (current_tenant(),))[0]["n"]


def count_haul_links():
    return query("SELECT COUNT(*) AS n FROM route_haul_roads WHERE tenant_id = ?",
                 (current_tenant(),))[0]["n"]


def init_gates_db():
    """
    Phase 5a. The gate table, and the two columns on `routes` that point into it.

    Runs after init_network_db() (routes must exist to be ALTERed) and BEFORE
    init_tenant(), for the reason spelled out on _TENANT_DDL: the SQLite rebuild
    copies the intersection of the live table's columns with the DDL, so a column
    added by ALTER after that rebuild would survive, but one added before it and
    missing from the DDL would be silently dropped. Both new route columns are in
    _TENANT_DDL["routes"] as well as here.

    The migration of the old single (gate_lat, gate_lon) pair into a real gate row
    is NOT here — it needs id allocation and lives in gates.migrate_legacy_gates(),
    called from the lifespan after the tenant migration has run.
    """
    conn = get_conn()
    try:
        cur = conn.cursor()
        _create_tenanted(cur, "location_gates")
        conn.commit()
        for col, typ in (("origin_gate_id", "TEXT"), ("dest_gate_id", "TEXT")):
            try:
                if IS_PG:
                    cur.execute(f"ALTER TABLE routes ADD COLUMN IF NOT EXISTS {col} {typ}")
                else:
                    cur.execute(f"ALTER TABLE routes ADD COLUMN {col} {typ}")
                conn.commit()
            except Exception:
                conn.rollback()  # column already present — fine
    finally:
        conn.close()


def count_gates():
    return query("SELECT COUNT(*) AS n FROM location_gates WHERE tenant_id = ?",
                 (current_tenant(),))[0]["n"]


def init_weeks_db():
    """
    Week 1, 2026-09-01. The four-week look-ahead, typed actuals, and stockpile storage.

    Two new tables plus three columns on `locations`. Runs after init_network_db()
    (locations must exist to be ALTERed) and BEFORE init_tenant(), for the reason
    spelled out on _TENANT_DDL and learned in Phase 5a: the SQLite tenant rebuild
    copies the INTERSECTION of the live table's columns with the DDL, so a column
    added by ALTER after that rebuild survives, but one added before it and missing
    from the DDL is silently dropped. All three are in _TENANT_DDL["locations"] as
    well as here.

    ⚠️ capacity_unit gets no DEFAULT in the DDL. The build list says the default is
    't', but a column default would make an unset capacity_unit indistinguishable from
    one somebody chose — and 'no capacity recorded' has to stay distinguishable,
    because that is the case where `remaining` reports null rather than a number. The
    't' default is applied when a capacity is WRITTEN, in stockpiles.set_capacity().
    """
    conn = get_conn()
    try:
        cur = conn.cursor()
        for col, typ in (("capacity_qty", "REAL"), ("capacity_unit", "TEXT"),
                         ("opening_qty", "REAL")):
            try:
                if IS_PG:
                    cur.execute(f"ALTER TABLE locations ADD COLUMN IF NOT EXISTS {col} {typ}")
                else:
                    cur.execute(f"ALTER TABLE locations ADD COLUMN {col} {typ}")
                conn.commit()
            except Exception:
                conn.rollback()  # column already present — fine
        _create_tenanted(cur, "forecast_weeks")
        _create_tenanted(cur, "stockpile_weeks")
        # 27 Oct 2026 (stockpile forecast): the planned use, and the stock count column
        _create_tenanted(cur, "stockpile_plan")
        # 28 Oct 2026 (simulation v2): the site areas
        _create_tenanted(cur, "site_areas")
        # 29 Oct 2026 (task 3a): the concrete pours
        _create_tenanted(cur, "pours")
        # 31 Oct 2026 (task 4c PR 1): the site layouts
        _create_tenanted(cur, "site_layouts")
        _create_tenanted(cur, "site_layout_phases")
        _create_tenanted(cur, "site_layout_imports")
        # 31 Oct 2026 (task 4c PR 3): the pinned pictures
        _create_tenanted(cur, "site_layout_pictures")
        # 31 Oct 2026 (task 4a, PR 3a): the CLP records and their issues
        _create_tenanted(cur, "clp_documents")
        _create_tenanted(cur, "clp_issues")
        # 31 Oct 2026 (task 4a, PR 3b): the notes and tasks on each CLP
        _create_tenanted(cur, "clp_notes")
        # 31 Oct 2026 (task 4a, PR 3c): the client's reviewer groups and the issues sent to them
        _create_tenanted(cur, "clp_review_groups")
        _create_tenanted(cur, "clp_reviews")
        # 3 Dec 2026 (CLP builder T2): the files kept beside an issue (the signed copy)
        _create_tenanted(cur, "clp_files")
        # 3 Dec 2026 (review F3): one signed copy an issue, held by the database (two adds at once leave one row). On
        # every start, so a database made before the index gets it too; partial (kind 'signed') so later kinds may hold
        # several files an issue. Postgres and SQLite (3.8+) both take it.
        cur.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_clp_files_one ON clp_files (tenant_id, clp_id, issue_no, kind) "
                    "WHERE kind = 'signed'")
        # 5 Nov 2026 (group 6): the concerns from the public
        _create_tenanted(cur, "concerns")
        # 9 Nov 2026 (v2.1 task 2.1-9b): the Lorry plan's saved arrangements
        _create_tenanted(cur, "lorry_plan_moves")
        # 17 Nov 2026 (best option step 3): the route choices record
        _create_tenanted(cur, "route_choice_record")
        conn.commit()
        # PR 3c: a note's reviewer group — the group a reviewer's comment came from, or the group a contractor's note is
        # shown to (NULL: only the contractor's people see it). Plain ADD COLUMN.
        try:
            if IS_PG:
                cur.execute("ALTER TABLE clp_notes ADD COLUMN IF NOT EXISTS review_group TEXT")
            else:
                cur.execute("ALTER TABLE clp_notes ADD COLUMN review_group TEXT")
            conn.commit()
        except Exception:
            conn.rollback()  # column already present — fine
        # PR 3d (31 Oct 2026): a client-thread task made from a note keeps the note's id (the screen says whose it was).
        # The first start of 3d (the column not there yet) also moves PR 3c's tasks back to the contractor's thread: 3c's
        # "Make a task" from a reviewer's comment kept the comment's group on the task only to say where it came from, and
        # in 3d a group on a row means the client's own tab (shown to the client). 3c's reviewers never wrote a task.
        try:
            first_3d = not _has_column(cur, "clp_notes", "from_note")
            if IS_PG:
                cur.execute("ALTER TABLE clp_notes ADD COLUMN IF NOT EXISTS from_note TEXT")
            else:
                cur.execute("ALTER TABLE clp_notes ADD COLUMN from_note TEXT")
            if first_3d:
                _migrate_pre_3d_tasks(cur)
            conn.commit()
        except Exception:
            conn.rollback()  # column already present — fine
        try:
            if IS_PG:
                cur.execute("ALTER TABLE stockpile_weeks ADD COLUMN IF NOT EXISTS measured_qty REAL")
            else:
                cur.execute("ALTER TABLE stockpile_weeks ADD COLUMN measured_qty REAL")
            conn.commit()
        except Exception:
            conn.rollback()  # column already present — fine
        # 2026-09-09 (Look-ahead v2 slice 1): the day layer, and the one column the week
        # layer needs to tell a typed actual from a summed one. ALTER is idempotent the
        # same way the locations columns above are: a second boot rolls back harmlessly.
        _create_tenanted(cur, "forecast_days")
        try:
            if IS_PG:
                cur.execute("ALTER TABLE forecast_weeks ADD COLUMN IF NOT EXISTS actual_source TEXT")
            else:
                cur.execute("ALTER TABLE forecast_weeks ADD COLUMN actual_source TEXT")
            conn.commit()
        except Exception:
            conn.rollback()  # column already present — fine
        conn.commit()
        # 2026-09-02: 'Rail head' -> 'Railhead', one word, everywhere. The build list's
        # one-line migration, verbatim. Idempotent — a second boot matches nothing.
        # Deliberately unscoped by tenant: this is a spelling fix to a type value, not a
        # row operation on one client's data, and every tenant gets the same rename.
        try:
            cur.execute("UPDATE locations SET loc_type = 'Railhead' "
                        "WHERE loc_type = 'Rail head'")
            conn.commit()
        except Exception:
            conn.rollback()
    finally:
        conn.close()


def init_lookahead_db():
    """
    Look-ahead v2 slices 3-5, 2026-09-09. Five planning columns on `routes` and three
    on `forecast_weeks`. No new table. Runs after init_weeks_db() (forecast_weeks must
    exist to be ALTERed) and BEFORE init_tenant(), for the reason every ALTER in this
    file repeats: the SQLite rebuild keeps the intersection of live columns and the
    DDL, so each column is in the DDL as well as here. Idempotent — a second boot
    rolls back harmlessly on SQLite and is a no-op on Postgres.
    """
    conn = get_conn()
    try:
        cur = conn.cursor()
        for table, col, typ in (("routes", "max_vehicles_per_day", "INTEGER"),
                                ("routes", "rate_eur_per_load", "REAL"),
                                ("routes", "rate_eur_per_t", "REAL"),
                                ("routes", "rate_eur_per_km", "REAL"),
                                ("routes", "km_basis", "TEXT"),
                                ("routes", "restrictions_hits", "TEXT"),
                                ("routes", "restrictions_checked_at", "TEXT"),
                                ("routes", "restrictions_status", "TEXT"),
                                # 13 Oct 2026: the STORED lorry-limits check (limits.py)
                                ("routes", "limits_hits", "TEXT"),
                                ("routes", "limits_checked_at", "TEXT"),
                                ("routes", "limits_status", "TEXT"),
                                ("forecast_weeks", "actual_cost_eur", "REAL"),
                                ("forecast_weeks", "calibrated_at", "TEXT"),
                                ("forecast_weeks", "calibrated_qty", "REAL"),
                                # 14 Oct 2026 (bundle G): the site's CLP cap and each gate's open hours
                                ("locations", "clp_cap_per_day", "REAL"),
                                ("location_gates", "open_from", "TEXT"),
                                ("location_gates", "open_to", "TEXT"),
                                ("location_gates", "open_days", "TEXT"),
                                # 16 Oct 2026 (CLOCS v5 C2 / C3): the route sheet's typed words
                                ("routes", "route_reason", "TEXT"),
                                ("routes", "permitted_deviations", "TEXT"),
                                ("locations", "site_rules", "TEXT"),
                                # 16 Oct 2026: the gate's access road (a haul-road zone id)
                                ("location_gates", "access_zone_id", "TEXT"),
                                # 17 Oct 2026: the gate's shut windows ('08:30-09:15,12:00-12:30')
                                ("location_gates", "shut_windows", "TEXT"),
                                # 28 Oct 2026 (simulation v2, task 0e): a gate closed for a period (ISO dates), a
                                # site's speed on its internal roads (km/h), a haul road inside a site
                                ("location_gates", "closed_from", "TEXT"),
                                ("location_gates", "closed_to", "TEXT"),
                                ("locations", "site_speed_kph", "REAL"),
                                ("zones", "location_id", "TEXT"),
                                # 8 Nov 2026 (task 2.1-12): a works area's site layout phase and its version
                                ("zones", "from_phase_id", "TEXT"),
                                ("zones", "from_phase_version", "INTEGER"),
                                # 9 Nov 2026 (v2.1 task 2.1-1): a traffic limit's value, unit, basis and public tick
                                ("zones", "limit_value", "REAL"),
                                ("zones", "limit_counts", "TEXT"),
                                ("zones", "limit_basis", "TEXT"),
                                ("zones", "limit_public", "INTEGER"),
                                # 29 Oct 2026 (task 3c, holding areas): the holding area's fields, a site's choice,
                                # a route's tick, and the mark on every stored line
                                ("locations", "holding_spaces", "INTEGER"),
                                ("locations", "holding_call", "INTEGER"),
                                ("locations", "holding_exempt", "TEXT"),
                                ("locations", "holding_id", "TEXT"),
                                ("routes", "skip_holding", "INTEGER"),
                                # 8 Nov 2026 (v2.1): the return journey a route charges (return_journey.py); NULL = guessed
                                ("routes", "return_mode", "TEXT"),
                                ("route_geometry", "holding_id", "TEXT"),
                                ("route_geometry", "holding_at_km", "REAL"),
                                ("route_geometry", "holding_tail_hr", "REAL")):
            try:
                if IS_PG:
                    cur.execute(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {col} {typ}")
                else:
                    cur.execute(f"ALTER TABLE {table} ADD COLUMN {col} {typ}")
                conn.commit()
            except Exception:
                conn.rollback()  # column already present — fine
    finally:
        conn.close()


def init_config_db():
    """2.5b. The config table. No columns are ALTERed on, so order does not matter here."""
    conn = get_conn()
    try:
        cur = conn.cursor()
        _create_tenanted(cur, "config")
        conn.commit()
    finally:
        conn.close()


def init_costing_db():
    """
    10 Sep evening — the fuel index. ONE table, deliberately NOT tenanted: the EU
    Weekly Oil Bulletin's diesel price for a country is public national data, not a
    client's. One row per country. It is therefore not in TENANTED_TABLES, has no
    _TENANT_DDL entry, and is listed as untenanted (with this reason) in
    test_tenant_audit.py. The tenant's own fuel SETTINGS (yard price, share, the locked
    BAF base) and target rates live in the tenanted `config` table under key 'costing'
    — see costing.py — so no new tenanted table was needed either.
    """
    conn = get_conn()
    try:
        cur = conn.cursor()
        cur.execute("""
            CREATE TABLE IF NOT EXISTS fuel_index (
                country          TEXT PRIMARY KEY,
                source           TEXT,
                bulletin_date    TEXT,
                fetched_at       TEXT,
                eur_per_l        REAL,
                raw_source_label TEXT,
                last_attempt_at  TEXT,
                last_error       TEXT
            )
        """)
        conn.commit()
        # H1 (29 Sep 2026): which provider wrote the row, the figure as published (DESNZ
        # publishes pence/litre) and the VAT % its series includes. Self-healing guard,
        # the same shape as the locations columns: a row written before H1 keeps NULLs.
        for col, typ in (("provider", "TEXT"), ("native_price", "REAL"),
                         ("native_unit", "TEXT"), ("vat_pct", "REAL")):
            try:
                if IS_PG:
                    cur.execute(f"ALTER TABLE fuel_index ADD COLUMN IF NOT EXISTS {col} {typ}")
                else:
                    cur.execute(f"ALTER TABLE fuel_index ADD COLUMN {col} {typ}")
                conn.commit()
            except Exception:
                conn.rollback()  # column already present — fine
    finally:
        conn.close()


def init_demo_requests_db():
    """
    H9 (8 Oct 2026) — demo requests from the landing page. ONE table, deliberately NOT
    tenanted: a lead belongs to the company running the deployment, not to the tenant
    whose data the demo shows. Not in TENANTED_TABLES, no _TENANT_DDL entry, listed as
    untenanted (with this reason) in test_tenant_audit.py. The IP is stored only as a
    salted hash; the codes sent are never stored. Text id (uuid hex) so SQLite and
    Postgres agree without an autoincrement.
    """
    conn = get_conn()
    try:
        cur = conn.cursor()
        cur.execute("""
            CREATE TABLE IF NOT EXISTS demo_requests (
                id              TEXT PRIMARY KEY,
                created_at      TEXT NOT NULL,
                name            TEXT NOT NULL,
                email           TEXT NOT NULL,
                organisation    TEXT,
                role            TEXT,
                wants           TEXT,
                updates_opt_in  INTEGER DEFAULT 0,
                ip_hash         TEXT,
                email_status    TEXT,
                email_error     TEXT
            )
        """)
        cur.execute("CREATE INDEX IF NOT EXISTS ix_demo_requests_created ON demo_requests (created_at)")
        conn.commit()
    finally:
        conn.close()


def init_tool_leads_db():
    """
    16 Nov 2026 (claude/tools-route-check-request) — the public tools' ONE store for a person's details (tools_leads.py).
    Untenanted like demo_requests: a lead belongs to the company running the deployment, not to a tenant, and a package
    import never touches it. The address is kept only as a salted hash. `news` is 0 / 1; `details` is JSON text.
    """
    conn = get_conn()
    try:
        cur = conn.cursor()
        cur.execute("""
            CREATE TABLE IF NOT EXISTS tool_leads (
                id          TEXT PRIMARY KEY,
                kind        TEXT NOT NULL,
                created_at  TEXT NOT NULL,
                email       TEXT NOT NULL,
                name        TEXT,
                company     TEXT,
                news        INTEGER DEFAULT 0,
                details     TEXT,
                ip_hash     TEXT,
                status      TEXT
            )
        """)
        cur.execute("CREATE INDEX IF NOT EXISTS ix_tool_leads_created ON tool_leads (created_at)")
        conn.commit()
    finally:
        conn.close()


def init_working_db():
    """
    23 Nov 2026 (claude/working-list) — the record of what long job is running (working.py): what it is, how far, when it
    started, who started it, its state. Scoped by tenant_id in every statement, but NOT package data (as the login
    tables): a re-import replaces every TENANTED_TABLES row and is itself a job in this list, so its own record must
    outlive it. In NO_DATA_TABLES: a batch's progress write never ends a kept read. `held` (0 / 1) marks a job one
    request of this process holds (Make primary, the re-import); `closed` (0 / 1) a finished line someone closed.
    """
    conn = get_conn()
    try:
        cur = conn.cursor()
        cur.execute("""
            CREATE TABLE IF NOT EXISTS working_jobs (
                tenant_id   TEXT NOT NULL,
                id          TEXT NOT NULL,
                kind        TEXT NOT NULL,
                subject     TEXT,
                state       TEXT NOT NULL,
                done        INTEGER DEFAULT 0,
                total       INTEGER,
                detail      TEXT,
                by_whom     TEXT,
                held        INTEGER DEFAULT 0,
                started_at  TEXT NOT NULL,
                beat_at     TEXT,
                ended_at    TEXT,
                closed      INTEGER DEFAULT 0,
                PRIMARY KEY (tenant_id, id)
            )
        """)
        conn.commit()
    finally:
        conn.close()


def init_users_db():
    """
    G3 (14 Oct 2026) — per-person logins. FIVE tables, each carrying tenant_id (every read
    and write filters on current_tenant()) but deliberately NOT in TENANTED_TABLES: a login
    is account data, not tenant PACKAGE data. A package import deletes and rewrites every
    TENANTED_TABLES row, and re-importing the demo must never delete the people who sign in
    to it. Listed as untenanted (with this reason) in test_tenant_audit.py, like
    demo_requests. Tokens are stored only as SHA-256 hashes; passwords only as scrypt
    hashes; IPs only as the salted hash demo_request.ip_hash() makes. See backend/users.py.
    """
    conn = get_conn()
    try:
        cur = conn.cursor()
        cur.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id               TEXT PRIMARY KEY,
                tenant_id        TEXT NOT NULL,
                email            TEXT NOT NULL,
                name             TEXT NOT NULL,
                role             TEXT NOT NULL,
                team             TEXT,
                password_hash    TEXT,
                disabled         INTEGER DEFAULT 0,
                kind             TEXT DEFAULT 'staff',
                expires_at       TEXT,
                demo_request_id  TEXT,
                created_at       TEXT,
                created_by       TEXT,
                last_sign_in_at  TEXT,
                password_set_at  TEXT
            )
        """)
        cur.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_users_tenant_email ON users (tenant_id, email)")
        cur.execute("""
            CREATE TABLE IF NOT EXISTS user_sessions (
                token_hash    TEXT PRIMARY KEY,
                tenant_id     TEXT NOT NULL,
                user_id       TEXT NOT NULL,
                created_at    TEXT,
                expires_at    TEXT NOT NULL,
                last_seen_at  TEXT,
                remember      INTEGER DEFAULT 0,
                ip_hash       TEXT,
                ua            TEXT
            )
        """)
        cur.execute("CREATE INDEX IF NOT EXISTS ix_user_sessions_user ON user_sessions (user_id)")
        cur.execute("""
            CREATE TABLE IF NOT EXISTS auth_tokens (
                token_hash  TEXT PRIMARY KEY,
                tenant_id   TEXT NOT NULL,
                user_id     TEXT NOT NULL,
                purpose     TEXT NOT NULL,
                created_at  TEXT,
                expires_at  TEXT NOT NULL,
                used_at     TEXT,
                uses        INTEGER DEFAULT 0
            )
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS audit_log (
                id           TEXT PRIMARY KEY,
                tenant_id    TEXT NOT NULL,
                at           TEXT NOT NULL,
                kind         TEXT NOT NULL,
                actor_kind   TEXT,
                actor_id     TEXT,
                actor_label  TEXT,
                method       TEXT,
                path         TEXT,
                target       TEXT,
                status       INTEGER,
                detail       TEXT,
                ip_hash      TEXT
            )
        """)
        cur.execute("CREATE INDEX IF NOT EXISTS ix_audit_log_at ON audit_log (tenant_id, at)")
        cur.execute("CREATE INDEX IF NOT EXISTS ix_audit_log_actor ON audit_log (tenant_id, actor_id)")
        cur.execute("""
            CREATE TABLE IF NOT EXISTS auth_attempts (
                id         TEXT PRIMARY KEY,
                tenant_id  TEXT NOT NULL,
                kind       TEXT NOT NULL,
                key_hash   TEXT NOT NULL,
                at         TEXT NOT NULL,
                ok         INTEGER DEFAULT 0
            )
        """)
        cur.execute("CREATE INDEX IF NOT EXISTS ix_auth_attempts_key ON auth_attempts (kind, key_hash, at)")
        conn.commit()
        # Pilot readiness (27 Oct 2026, F3 b): two-step sign-in. The authenticator key (base32), the key
        # offered while it is being set up, the last 30-second step accepted (a code works once), when it
        # was turned on, and the recovery codes as a JSON list of SHA-256 hashes. Plain ADD COLUMN.
        # 31 Oct 2026 (task 4a, PR 3c): `review_group`, the client reviewer group a reviewer login belongs to (kind
        # 'reviewer'; NULL for every other login).
        for col in ("totp_secret", "totp_pending", "totp_on_at", "recovery_hashes", "totp_last_step", "review_group"):
            typ = "INTEGER" if col == "totp_last_step" else "TEXT"
            try:
                if IS_PG:
                    cur.execute(f"ALTER TABLE users ADD COLUMN IF NOT EXISTS {col} {typ}")
                else:
                    cur.execute(f"ALTER TABLE users ADD COLUMN {col} {typ}")
                conn.commit()
            except Exception:
                conn.rollback()  # column already present - fine
    finally:
        conn.close()


def count_forecast_weeks():
    return query("SELECT COUNT(*) AS n FROM forecast_weeks WHERE tenant_id = ?",
                 (current_tenant(),))[0]["n"]


# --------------------------------------------------------------------------- #
#  Phase 4.5 — tenant migration                                                #
# --------------------------------------------------------------------------- #
# Each entry is the table AS IT SHOULD END UP: every column it has after all the
# earlier ALTER-added ones, plus tenant_id, with tenant_id first in the primary
# key. The SQLite rebuild creates the target from this DDL and copies the
# INTERSECTION of the old table's real columns with it, so a database that never
# received one of the later ADD COLUMNs still migrates rather than erroring.
_TENANT_DDL = {
    "forecasts": """
        CREATE TABLE forecasts (
            tenant_id            TEXT NOT NULL DEFAULT 'default',
            id                   TEXT NOT NULL,
            route_id             TEXT NOT NULL,
            month_index          INTEGER NOT NULL,
            discipline           TEXT NOT NULL DEFAULT '',
            section_id           TEXT NOT NULL DEFAULT '',
            quantity             REAL NOT NULL,
            unit                 TEXT NOT NULL,
            material_type        TEXT,
            material_description TEXT,
            vehicle_type         TEXT,
            submitted_by         TEXT,
            status               TEXT NOT NULL DEFAULT 'Pending',
            reject_reason        TEXT,
            -- 2026-09-02 (Task F): which IPT this LINE belongs to. 'IPT1'..'IPT6'.
            -- The source of truth for who can see the line - not routes.ipt, which
            -- can read "IPT3 / IPT6" on a shared route, and not the section. NULL on
            -- every line written before this shipped; those are visible to planners
            -- and admins only until somebody sets it. Listed here AND ALTERed in
            -- init_db(), or the SQLite tenant rebuild drops it.
            ipt                  TEXT,
            -- 29 Oct 2026 (3b-2, reinforcement from concrete): a Reinforcement line typed as m³ of concrete keeps
            -- its basis here; quantity / unit stay the TONNES every read uses (quantity = concrete_m3 ×
            -- rebar_kg_per_m3 ÷ 1000). NULL on every other line. Listed here AND ALTERed in init_db().
            concrete_m3          REAL,
            rebar_kg_per_m3      REAL,
            structure_type       TEXT,
            PRIMARY KEY (tenant_id, id),
            UNIQUE (tenant_id, route_id, month_index, discipline, section_id)
        )
    """,
    "locations": """
        CREATE TABLE locations (
            tenant_id          TEXT NOT NULL DEFAULT 'default',
            id                 TEXT NOT NULL,
            name               TEXT NOT NULL,
            loc_type           TEXT,
            role               TEXT,
            materials          TEXT,
            supplies           TEXT,
            receives           TEXT,
            lat                REAL NOT NULL,
            lon                REAL NOT NULL,
            material           TEXT,
            default_section_id TEXT,
            vendor             TEXT,
            detail             TEXT,
            gate_lat           REAL,
            gate_lon           REAL,
            -- Week 1 (Task D2): storage ON a location. NOT the haul/gate capacity
            -- model, which is Phase 5a/5b and lives on routes and gates.
            --   capacity_qty  max live stock. NULL = not recorded, and the balance
            --                 still computes — `remaining` reports null, not 0.
            --   capacity_unit 'm3' | 't', default 't'.
            --   opening_qty   stock at the start of month_index 1.
            -- Listed here as well as ALTERed in init_weeks_db(), or the SQLite tenant
            -- rebuild copies only the intersection and drops them — the same trap
            -- Phase 5a's two route gate columns had to avoid.
            capacity_qty       REAL,
            capacity_unit      TEXT,
            opening_qty        REAL,
            -- 14 Oct 2026 (bundle G, W8): the site's CLP cap, LORRY VISITS a day agreed in the
            -- Construction Logistics Plan (one visit = one lorry in and out). NULL = none typed,
            -- never compared. ALTERed in init_lookahead_db() as well, or the rebuild drops it.
            clp_cap_per_day    REAL,
            -- 16 Oct 2026 (CLOCS v5 C3, the route sheet): the site's rules for drivers, as typed,
            -- printed on every route sheet that loads or delivers here. NULL = none typed.
            -- ALTERed in init_lookahead_db() as well, or the rebuild drops it.
            site_rules         TEXT,
            -- 28 Oct 2026 (simulation v2): the speed on the site's internal roads, km/h (a GB
            -- screen reads mph). NULL = the simulation's stand-in (sim_site.DEFAULT_SITE_KPH), said.
            -- ALTERed in init_lookahead_db() as well, or the rebuild drops it.
            site_speed_kph     REAL,
            -- 29 Oct 2026 (task 3c, holding.py): on a location of type "Holding area" — its spaces (lorries), how
            -- many are called forward at a time, the vehicle keys that go straight to the gate (JSON; NULL = the
            -- mixers); on a SITE, the holding area its lorries call off through. ALTERed in init_lookahead_db() too.
            holding_spaces     INTEGER,
            holding_call       INTEGER,
            holding_exempt     TEXT,
            holding_id         TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    "routes": """
        CREATE TABLE routes (
            tenant_id         TEXT NOT NULL DEFAULT 'default',
            id                TEXT NOT NULL,
            origin_id         TEXT,
            dest_id           TEXT,
            long_route_id     TEXT,
            material_category TEXT,
            ipt               TEXT,
            origin_temp_km    REAL DEFAULT 0,
            -- Phase 5a: which gate this route uses at each end. NULL = "no explicit
            -- choice", which resolves to the location's default gate for the
            -- direction being travelled, and to lat/lon when it has no gates at all.
            -- Must be listed here as well as ALTERed in init_gates_db(), or the
            -- SQLite tenant rebuild copies only the intersection and drops them.
            origin_gate_id    TEXT,
            dest_gate_id      TEXT,
            -- 29 Oct 2026 (task 3c): 1 = this route's lorries never call off at a holding area (the user's Q4).
            -- ALTERed in init_lookahead_db() too.
            skip_holding      INTEGER,
            -- 8 Nov 2026 (v2.1): how much of the empty way back this route's carbon charges: 'empty' | 'part' |
            -- 'oneway'; NULL = guessed from the route's start (return_journey.py). ALTERed in init_lookahead_db() too.
            return_mode       TEXT,
            -- 2026-09-09 (Look-ahead v2 slices 3-5). All nullable and never seeded.
            -- A typed planning cap (a flag never a block) and three contract rates
            -- which are SUMMED where filled. km_basis says which distance the
            -- per-km rate and t.km use: 'round_trip' or 'loaded'. Listed here AND
            -- ALTERed in init_lookahead_db() or the SQLite tenant rebuild drops them.
            max_vehicles_per_day INTEGER,
            rate_eur_per_load REAL,
            rate_eur_per_t    REAL,
            rate_eur_per_km   REAL,
            km_basis          TEXT,
            -- 2026-09-10. The STORED Tark Tee check for this route: the hits as JSON
            -- and when they were checked. Live Tark Tee took 30 s+ on the Look-ahead
            -- so the check now runs on demand / after a bake and the page reads this.
            -- NULL = never checked (or re-baked since). ALTERed in init_lookahead_db().
            restrictions_hits TEXT,
            restrictions_checked_at TEXT,
            restrictions_status TEXT,
            -- 13 Oct 2026. The STORED lorry-limits check (limits.py): weight / height /
            -- width limits each baked leg runs along, with a verdict per vehicle.
            limits_hits TEXT,
            limits_checked_at TEXT,
            limits_status TEXT,
            -- 16 Oct 2026 (CLOCS v5 C2, §5.2b.iii / §5.6d / §5.6f): why this route was chosen and
            -- the diversions a driver may take, as typed. Printed on the route sheet and the
            -- public map's route card. NULL = not typed. ALTERed in init_lookahead_db() too.
            route_reason TEXT,
            permitted_deviations TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    "route_geometry": """
        CREATE TABLE route_geometry (
            tenant_id        TEXT NOT NULL DEFAULT 'default',
            route_id         TEXT NOT NULL,
            vehicle_profile  TEXT NOT NULL,
            leg              TEXT NOT NULL DEFAULT 'loaded',
            alt_index        INTEGER NOT NULL DEFAULT 0,
            geometry         TEXT,
            distance_km      REAL,
            duration_hr      REAL,
            computed_at      TEXT,
            error            TEXT,
            zones_applied    TEXT,
            haul_zones       TEXT,
            haul_km          REAL,
            duration_hr_here REAL,
            avoids           TEXT,
            -- 29 Oct 2026 (task 3c, holding.mark_leg): the holding area this stored row stops at (NULL = none), where
            -- along the line (km; NULL = the line does not pass it), the stored time from the stop to the gate
            holding_id       TEXT,
            holding_at_km    REAL,
            holding_tail_hr  REAL,
            PRIMARY KEY (tenant_id, route_id, vehicle_profile, leg, alt_index)
        )
    """,
    # 12 Oct 2026 (§2.2d). One row per shared RUN of road: the routes that own it (a JSON
    # list of route ids), its polyline (a JSON lon/lat list), its haversine length and
    # when it was built. Derived from route_geometry by road_sections.rebuild() and
    # rewritten whole on every rebuild — never edited by hand, never typed.
    "route_sections": """
        CREATE TABLE route_sections (
            tenant_id     TEXT NOT NULL DEFAULT 'default',
            section_id    TEXT NOT NULL,
            leg           TEXT NOT NULL DEFAULT 'loaded',
            routes_json   TEXT NOT NULL,
            geometry_json TEXT NOT NULL,
            length_km     REAL,
            built_at      TEXT,
            PRIMARY KEY (tenant_id, leg, section_id)
        )
    """,
    # 12 Oct 2026 (§2.2b, D27). One row per council boundary polygon a tenant imported
    # (POST /api/admin/areas/import): the id (an ONS code for ONS data), the name, the tier
    # ('district' or 'county'), the GeoJSON Polygon / MultiPolygon as text, the dataset, the
    # licence lines the map must print beside it (a JSON list) and the highway authority
    # where the import names one.
    "areas": """
        CREATE TABLE areas (
            tenant_id         TEXT NOT NULL DEFAULT 'default',
            area_id           TEXT NOT NULL,
            name              TEXT NOT NULL,
            tier              TEXT NOT NULL,
            geometry_json     TEXT NOT NULL,
            source            TEXT,
            attribution_json  TEXT,
            highway_authority TEXT,
            imported_at       TEXT,
            PRIMARY KEY (tenant_id, area_id)
        )
    """,
    # 14 Oct 2026 (the community considerations layer, community.py): one row per feature fetched along the
    # tenant's routes — its kind (community.KINDS), the source it came from and that source's own id, a name and
    # a short detail, the geometry as GeoJSON text (Point, LineString or Polygon / MultiPolygon, WGS84) and its
    # distance in metres from the nearest route or site. Rewritten source by source by community.refresh().
    "community_features": """
        CREATE TABLE community_features (
            tenant_id      TEXT NOT NULL DEFAULT 'default',
            feature_id     TEXT NOT NULL,
            kind           TEXT NOT NULL,
            source         TEXT NOT NULL,
            source_ref     TEXT,
            name           TEXT,
            detail         TEXT,
            geometry_json  TEXT NOT NULL,
            dist_m         REAL,
            fetched_at     TEXT,
            PRIMARY KEY (tenant_id, feature_id)
        )
    """,
    # 14 Oct 2026: what the layer was fetched from and when — one row ('current'): the strip widths, every
    # source's file, date, licence and attribution line, its counts or the words of its failure, and the
    # running state of a refresh (idle / running / done / failed) so the page can say so.
    "community_meta": """
        CREATE TABLE community_meta (
            tenant_id      TEXT NOT NULL DEFAULT 'default',
            meta_id        TEXT NOT NULL,
            state          TEXT,
            started_at     TEXT,
            fetched_at     TEXT,
            by_whom        TEXT,
            detail_json    TEXT,
            PRIMARY KEY (tenant_id, meta_id)
        )
    """,
    # 16 Oct 2026 (CLOCS v5 C1, collisions.py): one row per police-reported injury collision (DfT STATS19) within the
    # strip along the tenant's routes — the year and month only (never the day or time), the position, the severity,
    # the road and junction in words, the vulnerable road users hurt (and those killed or seriously injured), whether a
    # goods vehicle over 3.5 t was involved, and its distance in metres to every route (and alternative) it is near.
    # Rewritten whole by collisions.refresh().
    "collision_records": """
        CREATE TABLE collision_records (
            tenant_id      TEXT NOT NULL DEFAULT 'default',
            collision_id   TEXT NOT NULL,
            year           INTEGER,
            month          TEXT,
            lon            REAL,
            lat            REAL,
            severity       INTEGER,
            road           TEXT,
            road2          TEXT,
            junction       TEXT,
            road_type      TEXT,
            speed_limit    INTEGER,
            light          TEXT,
            authority      TEXT,
            n_casualties   INTEGER,
            n_vehicles     INTEGER,
            vru_json       TEXT,
            vru_ksi_json   TEXT,
            goods          INTEGER,
            dist_m         REAL,
            routes_json    TEXT,
            sites_json     TEXT,
            fetched_at     TEXT,
            -- 22 Oct 2026 (evidence v3): the vehicle details the sheet reads (goods vehicle weight classes, articulated, a
            -- goods vehicle / any vehicle turning or waiting to turn left, a goods vehicle on a work journey) and DfT's
            -- urban / rural flag, as JSON. Listed here AND ALTERed in init_db(); NULL until the next fetch.
            detail_json    TEXT,
            PRIMARY KEY (tenant_id, collision_id)
        )
    """,
    # 22 Oct 2026 (evidence v3, traffic.py): DfT road traffic statistics, the annual average daily flow at each count
    # point within the strip of a route, one row per point and year: the road, where, its link length, all motor
    # vehicles, pedal cycles and HGVs a day, and whether that year was counted or estimated. Fetched with the collisions.
    # ----------------------------------------------------------------------- #
    #  28 Oct 2026 — route_choice: a route's option by date (task 0c / 0d)     #
    # ----------------------------------------------------------------------- #
    # "Route R uses stored option N between these dates (and, from 0d, these hours) because of …". Zone rows
    # (reason_kind 'zone', source 'auto') are worked out from the dated zones and the stored lines by
    # route_choice.refresh_zones() and rewritten whole; a planner's "Keep the main route" is a 'keep_main' row
    # (source 'planner') that the refresh reads and never deletes. Readers ask route_choice.alt_on / month_mix only.
    "route_choice": """
        CREATE TABLE route_choice (
            tenant_id       TEXT NOT NULL DEFAULT 'default',
            id              TEXT NOT NULL,
            route_id        TEXT NOT NULL,
            vehicle_profile TEXT,
            leg             TEXT,
            alt_index       INTEGER NOT NULL DEFAULT 0,
            starts_on       TEXT,
            ends_on         TEXT,
            hours_from      TEXT,
            hours_to        TEXT,
            days            TEXT,
            reason_kind     TEXT NOT NULL,
            reason_ref      TEXT,
            status          TEXT NOT NULL,
            source          TEXT NOT NULL,
            km_delta        REAL,
            decided_by      TEXT,
            decided_at      TEXT,
            created_at      TEXT,
            updated_at      TEXT,
            -- 5 Nov 2026 (task 0d-2): a 'peak' row's stored line when it was put in use (here_routing._fingerprint);
            -- a Route all that changes that line pauses the use. ALTERed in init_db() too.
            line_fp         TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # ----------------------------------------------------------------------- #
    #  29 Oct 2026 — route_hour_times: drive times by departure hour (0f-2)   #
    # ----------------------------------------------------------------------- #
    # One row per (route, vehicle, leg, hour, HERE's rank at that hour). `alt_index` = the STORED option with the same
    # line when the row was worked out (NULL = a road not stored) and `geom_computed_at` that option's computed_at: a
    # reader trusts a row only while the stored line is still the one it matched (hour_times.times_for). rank -1 = the
    # call failed (kept so a run moves on), with the reason in `error`.
    "route_hour_times": """
        CREATE TABLE route_hour_times (
            tenant_id        TEXT NOT NULL DEFAULT 'default',
            route_id         TEXT NOT NULL,
            vehicle_profile  TEXT NOT NULL,
            leg              TEXT NOT NULL,
            hour             TEXT NOT NULL,
            rank             INTEGER NOT NULL,
            depart_at        TEXT,
            fingerprint      TEXT,
            alt_index        INTEGER,
            geom_computed_at TEXT,
            distance_km      REAL,
            duration_hr      REAL,
            duration_hr_here REAL,
            error            TEXT,
            computed_at      TEXT,
            PRIMARY KEY (tenant_id, route_id, vehicle_profile, leg, hour, rank)
        )
    """,
    "traffic_counts": """
        CREATE TABLE traffic_counts (
            tenant_id       TEXT NOT NULL DEFAULT 'default',
            count_point_id  TEXT NOT NULL,
            year            INTEGER NOT NULL,
            road_name       TEXT,
            road_type       TEXT,
            lon             REAL,
            lat             REAL,
            link_km         REAL,
            aadf_all        REAL,
            aadf_cycles     REAL,
            aadf_hgvs       REAL,
            method          TEXT,
            authority       TEXT,
            fetched_at      TEXT,
            PRIMARY KEY (tenant_id, count_point_id, year)
        )
    """,
    # 16 Oct 2026: which years the collision history holds, the files read, when, by whom, and the state of a fetch.
    "collision_meta": """
        CREATE TABLE collision_meta (
            tenant_id      TEXT NOT NULL DEFAULT 'default',
            meta_id        TEXT NOT NULL,
            state          TEXT,
            started_at     TEXT,
            fetched_at     TEXT,
            by_whom        TEXT,
            detail_json    TEXT,
            PRIMARY KEY (tenant_id, meta_id)
        )
    """,
    # 22 Oct 2026 (S16 / B5, abnormal_rules.py + abnormal.py): one row per ABNORMAL LOAD a tenant plans — its own planned
    # movement, never a forecast line (D66a). The typed figures are metres and tonnes; the window is two ISO dates; the
    # status runs pending → approved → notified → moved, or withdrawn (D68: only approved-or-later reaches the public map).
    # What the rules say (the class, the notices, "notify by") is worked out on read from these figures and never stored.
    # The route columns (geometry_json … limits_checked_at) are written by the phase-2 bake at the load's own size; the
    # pinch points (pinch_json) by phase 3. Both travel in the package like any other column.
    "abnormal_loads": """
        CREATE TABLE abnormal_loads (
            tenant_id          TEXT NOT NULL DEFAULT 'default',
            id                 TEXT NOT NULL,
            name               TEXT NOT NULL,
            ipt                TEXT,
            origin_id          TEXT,
            origin_gate_id     TEXT,
            dest_id            TEXT,
            dest_gate_id       TEXT,
            date_from          TEXT,
            date_to            TEXT,
            time_band          TEXT NOT NULL DEFAULT 'day',
            movements          INTEGER NOT NULL DEFAULT 1,
            return_abnormal    BOOLEAN NOT NULL DEFAULT FALSE,
            width_m            REAL,
            height_m           REAL,
            length_m           REAL,
            rigid_length_m     REAL,
            proj_front_m       REAL,
            proj_rear_m        REAL,
            proj_side_m        REAL,
            gross_t            REAL,
            max_axle_t         REAL,
            axle_driving       BOOLEAN NOT NULL DEFAULT FALSE,
            axle_count         INTEGER,
            axle_spacings_m    TEXT,
            vehicle_type       TEXT,
            cu_vehicle         BOOLEAN NOT NULL DEFAULT FALSE,
            indivisible        BOOLEAN NOT NULL DEFAULT FALSE,
            escort_planned     TEXT,
            esdal_ref          TEXT,
            vr1_ref            TEXT,
            so_ref             TEXT,
            applied_on         TEXT,
            notified_on        TEXT,
            status             TEXT NOT NULL DEFAULT 'pending',
            note               TEXT,
            via_json           TEXT,
            geometry_json      TEXT,
            return_geometry_json TEXT,
            distance_km        REAL,
            duration_hr        REAL,
            baked_at           TEXT,
            bake_error         TEXT,
            here_notices_json  TEXT,
            actions_json       TEXT,
            roads_json         TEXT,
            limits_hits_json   TEXT,
            limits_checked_at  TEXT,
            pinch_json         TEXT,
            created_by         TEXT,
            created_at         TEXT,
            updated_by         TEXT,
            updated_at         TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # 12 Oct 2026 (§2.2b). Km of each route's PRIMARY polyline (per vehicle profile and leg)
    # inside each area, and one row per leg with area_id '*' carrying the leg's whole length.
    # Derived by areas.rebuild() and rewritten whole — never typed.
    "route_area_km": """
        CREATE TABLE route_area_km (
            tenant_id       TEXT NOT NULL DEFAULT 'default',
            route_id        TEXT NOT NULL,
            vehicle_profile TEXT NOT NULL,
            leg             TEXT NOT NULL DEFAULT 'loaded',
            area_id         TEXT NOT NULL,
            km              REAL,
            built_at        TEXT,
            PRIMARY KEY (tenant_id, route_id, vehicle_profile, leg, area_id)
        )
    """,
    "disciplines": """
        CREATE TABLE disciplines (
            tenant_id  TEXT NOT NULL DEFAULT 'default',
            id         TEXT NOT NULL,
            label      TEXT NOT NULL,
            sort_order INTEGER,
            in_scope   BOOLEAN DEFAULT TRUE,
            scope_note TEXT,
            active     BOOLEAN DEFAULT TRUE,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    "discipline_materials": """
        CREATE TABLE discipline_materials (
            tenant_id         TEXT NOT NULL DEFAULT 'default',
            discipline_id     TEXT NOT NULL,
            material_category TEXT NOT NULL,
            PRIMARY KEY (tenant_id, discipline_id, material_category)
        )
    """,
    "ipts": """
        CREATE TABLE ipts (
            tenant_id   TEXT NOT NULL DEFAULT 'default',
            id          TEXT NOT NULL,
            label       TEXT,
            manager     TEXT,
            active      BOOLEAN DEFAULT TRUE,
            merged_into TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    "design_sections": """
        CREATE TABLE design_sections (
            tenant_id  TEXT NOT NULL DEFAULT 'default',
            id         TEXT NOT NULL,
            label      TEXT,
            km_from    REAL,
            km_to      REAL,
            scope_note TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    "work_sections": """
        CREATE TABLE work_sections (
            tenant_id          TEXT NOT NULL DEFAULT 'default',
            section_id         TEXT NOT NULL,
            parent_section_id  TEXT,
            design_section_id  TEXT,
            ipt_id             TEXT,
            name               TEXT,
            primary_discipline TEXT,
            in_scope           BOOLEAN DEFAULT TRUE,
            active             BOOLEAN DEFAULT TRUE,
            km_from            REAL,
            km_to              REAL,
            scope_note         TEXT,
            receives_override  TEXT,
            PRIMARY KEY (tenant_id, section_id)
        )
    """,
    "zones": """
        CREATE TABLE zones (
            tenant_id       TEXT NOT NULL DEFAULT 'default',
            id              TEXT NOT NULL,
            name            TEXT NOT NULL,
            kind            TEXT,
            geometry        TEXT,
            affects_routing BOOLEAN DEFAULT TRUE,
            starts_on       TEXT,
            ends_on         TEXT,
            note            TEXT,
            active          BOOLEAN DEFAULT TRUE,
            created_at      TEXT,
            updated_at      TEXT,
            speed_kph       REAL,
            haul_mode       TEXT,
            -- 28 Oct 2026 (simulation v2): a haul road INSIDE a site (haul_mode 'internal'): never
            -- spliced into a public route; the simulation drives it between the gates, the areas and
            -- the wheel wash. NULL = a public haul road. ALTERed in init_lookahead_db() as well.
            location_id     TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    "route_haul_roads": """
        CREATE TABLE route_haul_roads (
            tenant_id  TEXT NOT NULL DEFAULT 'default',
            route_id   TEXT NOT NULL,
            zone_id    TEXT NOT NULL,
            seq        INTEGER NOT NULL DEFAULT 0,
            created_at TEXT,
            PRIMARY KEY (tenant_id, route_id, zone_id)
        )
    """,
    # ----------------------------------------------------------------------- #
    #  Phase 5a — gates                                                        #
    # ----------------------------------------------------------------------- #
    # A location may have several gates. Until 5a the access point was a single
    # nullable (gate_lat, gate_lon) pair on `locations`, which cannot express the
    # thing every real site does: come in at one gate and leave by another.
    #
    #   direction   'access' (entry only) | 'egress' (exit only) | 'both'
    #               This is the whole reason the pair on `locations` had to go —
    #               a one-way gate system makes the leg swap in _bake_leg wrong.
    #   safety_minutes
    #               B3: induction is PER GATE and applies to whatever arrives.
    #               No per-vehicle override — offered and declined. NULL/0 means
    #               no induction time, which is what every migrated gate gets, so
    #               no existing cycle time moves on the day this ships.
    #   internal_travel_minutes
    #               B5(c): the FLAT fallback for gate -> working face travel, used
    #               only when no drawn haul road already carries those minutes in
    #               route_geometry.duration_hr. Phase 4 already puts internal travel
    #               there; adding a flat figure on top of a drawn road counts the
    #               same minutes twice. Drawn road wins — see network._turnaround_parts.
    #   is_default  which gate a route with no explicit selection gets, per direction.
    #   active      a deactivated gate is history, not a delete. B2: a route that
    #               names one refuses to bake and says which gate.
    "location_gates": """
        CREATE TABLE location_gates (
            tenant_id               TEXT NOT NULL DEFAULT 'default',
            id                      TEXT NOT NULL,
            location_id             TEXT NOT NULL,
            name                    TEXT NOT NULL,
            direction               TEXT NOT NULL DEFAULT 'both',
            lat                     REAL NOT NULL,
            lon                     REAL NOT NULL,
            safety_minutes          REAL,
            internal_travel_minutes REAL,
            is_default              BOOLEAN NOT NULL DEFAULT FALSE,
            active                  BOOLEAN NOT NULL DEFAULT TRUE,
            note                    TEXT,
            created_at              TEXT,
            updated_at              TEXT,
            -- 14 Oct 2026 (bundle G, W17): when the gate is open, for its capacity (open minutes ÷
            -- safety_minutes). open_from / open_to 'HH:MM'; open_days seven '1'/'0' flags Monday
            -- first ('1111100' = weekdays). NULL = the default gate hours (17 Oct 2026: 08:00–17:00,
            -- or the scheme's planning.default_gate_hours; applied when read, never stored here),
            -- every day. ALTERed in init_lookahead_db() as well, or the SQLite rebuild drops them.
            open_from               TEXT,
            open_to                 TEXT,
            open_days               TEXT,
            -- 17 Oct 2026 (the user: "planned close times throughout the day"): the gate's SHUT
            -- WINDOWS, start-sorted 'HH:MM-HH:MM' joined by commas ('08:30-09:15,12:00-12:30'), at
            -- most 4, each within one day, taken off its open minutes (gate_hours.open_minutes).
            -- NULL = none. ALTERed in init_lookahead_db() as well, or the SQLite rebuild drops it.
            shut_windows            TEXT,
            -- 16 Oct 2026 (the user: "gates are usually right by the public road with a suitable
            -- bellmouth … ensure there is a haul road drawn to every gate"): the gate's ACCESS ROAD,
            -- a haul-road zone drawn from the public road to the gate. A leg leaving by the gate
            -- starts along it, a leg arriving ends along it (haul.leg_steps). NULL = none drawn.
            -- ALTERed in init_lookahead_db() as well, or the SQLite rebuild drops it.
            access_zone_id          TEXT,
            -- 28 Oct 2026 (simulation v2): the gate CLOSED FOR A PERIOD, ISO dates inclusive, both
            -- or neither. While closed it is treated as inactive and the site's other gate serves
            -- both directions (gates.resolve with `on`). ALTERed in init_lookahead_db() as well.
            closed_from             TEXT,
            closed_to               TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # ----------------------------------------------------------------------- #
    #  Week 1 (Task C/D) — the four-week look-ahead                            #
    # ----------------------------------------------------------------------- #
    # ⭐ This sits ON the month line; it does NOT widen `forecasts`. The key is the
    # forecast line's own key plus week_index, so a week row can only ever exist for a
    # line that exists, and the monthly UNIQUE constraint is untouched. Adding a
    # week_index to `forecasts` instead would have multiplied every existing row by
    # four and broken the public map's monthly aggregation.
    #
    #   discipline / section_id are NOT NULL DEFAULT '' for the same reason they are on
    #   `forecasts`: NULLs compare distinct inside a key in both backends, so a
    #   nullable column would leave the row unconstrained and the upsert would silently
    #   insert duplicates instead of updating.
    #
    #   status      'derived' | 'edited' | 'confirmed'. A `derived` week is refreshed
    #               when its parent month is re-approved; the other two are not. That
    #               is the whole reason the column exists rather than a boolean.
    #   weather / wetness / traffic / other
    #               free TEXT, optional, empty string allowed. NO scores, no APIs, no
    #               colour-as-logic — they are notes a person types at confirm time.
    #   actual_*    ⭐ Task D's columns, created HERE with the table rather than added
    #               a day later. A second ALTER against the live Postgres is a second
    #               chance to get a migration wrong, for no benefit.
    "forecast_weeks": """
        CREATE TABLE forecast_weeks (
            tenant_id    TEXT NOT NULL DEFAULT 'default',
            route_id     TEXT NOT NULL,
            month_index  INTEGER NOT NULL,
            discipline   TEXT NOT NULL DEFAULT '',
            section_id   TEXT NOT NULL DEFAULT '',
            week_index   INTEGER NOT NULL,
            planned_qty  REAL,
            unit         TEXT,
            status       TEXT NOT NULL DEFAULT 'derived',
            -- ⚠️ NOT in the build list's column list, and here on purpose. "If the
            -- parent month qty changes and is re-approved ... show 'parent month
            -- changed'" cannot be answered without it: an `edited` week always differs
            -- from parent/4 (that is what editing means), so comparing the two would
            -- flag every edited week forever. This holds the parent quantity AS AT the
            -- moment the row was last written, so parent_changed is an exact equality
            -- test. Refreshing a `derived` row re-stamps it; an `edited` or `confirmed`
            -- row keeps its old value, which is what raises the flag, and editing or
            -- confirming again re-stamps it, which is what clears it.
            parent_qty   REAL,
            weather      TEXT,
            wetness      TEXT,
            traffic      TEXT,
            other        TEXT,
            confirmed_by TEXT,
            confirmed_at TEXT,
            actual_qty   REAL,
            actual_note  TEXT,
            actual_by    TEXT,
            actual_at    TEXT,
            -- 2026-09-09 (Look-ahead v2). Where actual_qty came from: 'typed' by a clerk
            -- or 'days' as the running sum of the day actuals. Day actuals maintain the
            -- second and never touch the first. Without it the first partial day sum
            -- would be indistinguishable from a typed figure and would freeze the week
            -- there. Listed here AND ALTERed in init_weeks_db() or the SQLite tenant
            -- rebuild drops it.
            actual_source TEXT,
            -- 2026-09-09 (Look-ahead v2 slices 3-5). The confirmed cost of the week in
            -- euros as typed beside the actual quantity. And what calibrate has already
            -- carried out of this week: calibrated_qty is the variance applied so far so
            -- a second press carries only the DIFFERENCE. Both ALTERed in
            -- init_lookahead_db() as well.
            actual_cost_eur REAL,
            calibrated_at TEXT,
            calibrated_qty REAL,
            created_at   TEXT,
            updated_at   TEXT,
            PRIMARY KEY (tenant_id, route_id, month_index, discipline, section_id,
                         week_index)
        )
    """,
    "forecast_days": """
        CREATE TABLE forecast_days (
            tenant_id          TEXT NOT NULL DEFAULT 'default',
            route_id           TEXT NOT NULL,
            month_index        INTEGER NOT NULL,
            discipline         TEXT NOT NULL DEFAULT '',
            section_id         TEXT NOT NULL DEFAULT '',
            day_date           TEXT NOT NULL,
            planned_qty        REAL,
            actual_qty         REAL,
            actual_note        TEXT,
            actual_by          TEXT,
            actual_at          TEXT,
            status             TEXT NOT NULL DEFAULT 'derived',
            parent_week_index  INTEGER,
            -- The week's planned_qty AS AT the last write of this row. Same argument
            -- weeks.py makes for parent_qty one level up: an edited day always differs
            -- from week/n so comparing the two would flag every edited day forever.
            -- A derived refresh re-stamps it; edit and confirm re-stamp it; only a
            -- week moving under an untouched edited day leaves it stale which is what
            -- raises week_changed.
            parent_week_qty    REAL,
            created_at         TEXT,
            updated_at         TEXT,
            PRIMARY KEY (tenant_id, route_id, month_index, discipline, section_id, day_date)
        )
    """,
    # ----------------------------------------------------------------------- #
    #  Week 1 (Task D2) — typed weekly consumption from a stockpile            #
    # ----------------------------------------------------------------------- #
    # Consumption only. The BALANCE is a read model computed in stockpiles.py and is
    # deliberately not stored: inbound comes from forecast_weeks.actual_qty, which
    # changes whenever someone types an actual, and a stored balance would be a second
    # copy that drifts the moment it does.
    #
    # Same week buckets as forecast_weeks. Typed only — there is no file, no importer
    # and no upload endpoint anywhere in this system.
    "stockpile_weeks": """
        CREATE TABLE stockpile_weeks (
            tenant_id    TEXT NOT NULL DEFAULT 'default',
            location_id  TEXT NOT NULL,
            month_index  INTEGER NOT NULL,
            week_index   INTEGER NOT NULL,
            consumed_qty REAL,
            unit         TEXT,
            note         TEXT,
            updated_by   TEXT,
            updated_at   TEXT,
            -- 27 Oct 2026 (stockpile forecast, D5): a stock count (a survey) at the week's end, in
            -- the pile's unit. It replaces the worked-out balance from that week on. Listed here AND
            -- ALTERed in init_weeks_db(), or the SQLite tenant rebuild drops it.
            measured_qty REAL,
            PRIMARY KEY (tenant_id, location_id, month_index, week_index)
        )
    """,
    # ----------------------------------------------------------------------- #
    #  27 Oct 2026 — the stockpile's planned use (stockpile forecast, D1 a)    #
    # ----------------------------------------------------------------------- #
    # What a planner expects to take out of a pile in a month (laid on the works by site
    # plant, so no road line carries it), in the pile's own unit. The forward balance in
    # stockpiles.py spreads it over the month's weeks. Typed by planners and admins (D6).
    "stockpile_plan": """
        CREATE TABLE stockpile_plan (
            tenant_id    TEXT NOT NULL DEFAULT 'default',
            location_id  TEXT NOT NULL,
            month_index  INTEGER NOT NULL,
            planned_qty  REAL,
            unit         TEXT,
            note         TEXT,
            updated_by   TEXT,
            updated_at   TEXT,
            PRIMARY KEY (tenant_id, location_id, month_index)
        )
    """,
    # ----------------------------------------------------------------------- #
    #  28 Oct 2026 — site areas (simulation v2, task 0e)                       #
    # ----------------------------------------------------------------------- #
    # The places inside a site a lorry goes after the gate: an UNLOADING area (laden lorries
    # whose material it takes), a LOADING area (empty lorries coming to load) or the WHEEL
    # WASH (every lorry on its way out; at most one a site). `bays` lorries are served at
    # once, each for `service_minutes` (NULL = the vehicle's own loading / unloading time).
    # `materials` / `vehicles` are JSON lists of categories / vehicle keys ([] = any).
    # `level` is words for the drawing ("river terrace, -8 m"); nothing is computed from it.
    # `geometry` is a GeoJSON Point or Polygon. Read by sim_site.py; typed on Data -> Locations.
    "site_areas": """
        CREATE TABLE site_areas (
            tenant_id       TEXT NOT NULL DEFAULT 'default',
            id              TEXT NOT NULL,
            location_id     TEXT NOT NULL,
            name            TEXT NOT NULL,
            activity        TEXT NOT NULL DEFAULT 'unload',
            materials       TEXT,
            vehicles        TEXT,
            service_minutes REAL,
            bays            INTEGER NOT NULL DEFAULT 1,
            level           TEXT,
            geometry        TEXT,
            seq             INTEGER NOT NULL DEFAULT 0,
            active          BOOLEAN NOT NULL DEFAULT TRUE,
            note            TEXT,
            created_at      TEXT,
            updated_at      TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # 29 Oct 2026 (task 3a, concrete pours; pours.py). One planned pour on a ready-mixed concrete LINE: the line's
    # key (route_id, discipline, section_id) and the month of the pour's week (`month_index`, the Look-ahead's
    # calendar), the date, `start` (HH:MM, the first mixer discharging), the volume and the pour rate, the mixers
    # booked and the wash-out minutes (both optional), words for where and how, a status planned | confirmed | done |
    # cancelled. The mixer, the route and the gate come from the line on read; nothing derived is stored.
    "pours": """
        CREATE TABLE pours (
            tenant_id     TEXT NOT NULL DEFAULT 'default',
            id            TEXT NOT NULL,
            route_id      TEXT NOT NULL,
            discipline    TEXT NOT NULL DEFAULT '',
            section_id    TEXT NOT NULL DEFAULT '',
            month_index   INTEGER NOT NULL,
            pour_date     TEXT NOT NULL,
            start         TEXT NOT NULL,
            m3            REAL NOT NULL,
            rate_m3h      REAL NOT NULL,
            mixers_booked INTEGER,
            washout_min   REAL,
            place         TEXT,
            method        TEXT,
            status        TEXT NOT NULL DEFAULT 'planned',
            note          TEXT,
            created_by    TEXT,
            created_at    TEXT,
            updated_by    TEXT,
            updated_at    TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # 31 Oct 2026 (task 4c PR 1, site layout designs; site_layouts.py). ONE layout a site (a location), `public` the
    # "Show on the public map" switch (PR 4; off until then). `version` goes up on every save of the layout's own row.
    "site_layouts": """
        CREATE TABLE site_layouts (
            tenant_id   TEXT NOT NULL DEFAULT 'default',
            id          TEXT NOT NULL,
            location_id TEXT NOT NULL,
            name        TEXT,
            public      BOOLEAN NOT NULL DEFAULT FALSE,
            created_by  TEXT,
            created_at  TEXT,
            updated_at  TEXT,
            version     INTEGER NOT NULL DEFAULT 1,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # A phase of a layout: the months it applies to (`month_from` / `month_to` 'YYYY-MM', either blank = open) and its
    # map things as a GeoJSON FeatureCollection in WGS 84 (7 decimals), each thing's properties checked against the
    # style table on save. `version` is the save check: a save carrying an older version is refused.
    "site_layout_phases": """
        CREATE TABLE site_layout_phases (
            tenant_id     TEXT NOT NULL DEFAULT 'default',
            id            TEXT NOT NULL,
            layout_id     TEXT NOT NULL,
            name          TEXT NOT NULL,
            month_from    TEXT,
            month_to      TEXT,
            clp_stage     TEXT,
            sort          INTEGER NOT NULL DEFAULT 0,
            features_json TEXT NOT NULL DEFAULT '{"type":"FeatureCollection","features":[]}',
            updated_by    TEXT,
            updated_at    TEXT,
            version       INTEGER NOT NULL DEFAULT 1,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # The log of drawings brought into a layout: the file's name and format, what was kept and left out, the transform
    # and any survey-point fit (`report_json`), how many things were placed. The file itself is not kept.
    "site_layout_imports": """
        CREATE TABLE site_layout_imports (
            tenant_id   TEXT NOT NULL DEFAULT 'default',
            id          TEXT NOT NULL,
            layout_id   TEXT NOT NULL,
            phase_id    TEXT,
            file_name   TEXT,
            format      TEXT,
            report_json TEXT,
            things      INTEGER NOT NULL DEFAULT 0,
            created_by  TEXT,
            created_at  TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # 31 Oct 2026 (task 4c PR 3; site_layout_pictures.py). A picture or one PDF page pinned on a layout by its four
    # corners (`corners_json` 4 x [lon, lat]: top-left, top-right, bottom-right, bottom-left). `phase_id` NULL = every
    # phase. The picture as made when it was added (`image_b64`, base64 PNG or JPEG, at most 4,096 dots a side and
    # 5 MB); the file itself is not kept. `on_sheet` is for the 1:500 sheet (PR 5). STAFF ONLY: never in a public read.
    "site_layout_pictures": """
        CREATE TABLE site_layout_pictures (
            tenant_id    TEXT NOT NULL DEFAULT 'default',
            id           TEXT NOT NULL,
            layout_id    TEXT NOT NULL,
            phase_id     TEXT,
            name         TEXT,
            kind         TEXT,
            page         INTEGER NOT NULL DEFAULT 1,
            mime         TEXT,
            width        INTEGER NOT NULL DEFAULT 0,
            height       INTEGER NOT NULL DEFAULT 0,
            bytes        INTEGER NOT NULL DEFAULT 0,
            image_b64    TEXT,
            corners_json TEXT,
            opacity      REAL NOT NULL DEFAULT 0.6,
            see_through  BOOLEAN NOT NULL DEFAULT FALSE,
            on_sheet     BOOLEAN NOT NULL DEFAULT FALSE,
            version      INTEGER NOT NULL DEFAULT 1,
            created_by   TEXT,
            created_at   TEXT,
            updated_by   TEXT,
            updated_at   TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # 31 Oct 2026 (task 4a, PR 3a; clp_records.py). One CLP: `location_ids` a JSON list of location ids, `team` a team
    # slot (NULL = every team), `impact` higher | medium, `cover` a JSON block of the typed cover details, `status`
    # draft | sent | changes | approved, with who sent it / asked for changes and their notes. A row whose id starts
    # "auto-" is one Wayscope lists by itself for a compound, site or stockpile; it is written the first time anyone
    # edits, sends or approves it. Nothing derived is stored: the figures come from the plan when the file is built.
    "clp_documents": """
        CREATE TABLE clp_documents (
            tenant_id     TEXT NOT NULL DEFAULT 'default',
            id            TEXT NOT NULL,
            name          TEXT NOT NULL,
            location_ids  TEXT NOT NULL,
            team          TEXT,
            impact        TEXT NOT NULL DEFAULT 'higher',
            cover         TEXT,
            status        TEXT NOT NULL DEFAULT 'draft',
            sent_by       TEXT,
            sent_at       TEXT,
            sent_note     TEXT,
            changes_by    TEXT,
            changes_at    TEXT,
            changes_note  TEXT,
            created_by    TEXT,
            created_at    TEXT,
            updated_by    TEXT,
            updated_at    TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # 31 Oct 2026 (task 4a, PR 3a). One approved issue of a CLP: its number, when and by whom, the team's note and the
    # approver's, `changes` (JSON words, worked out against the issue before), `summary` (JSON figures the next issue
    # compares with) and the Word file exactly as approved (`file_b64`, base64 text: one column type on SQLite and
    # Postgres, and the organisation file is JSON).
    "clp_issues": """
        CREATE TABLE clp_issues (
            tenant_id      TEXT NOT NULL DEFAULT 'default',
            clp_id         TEXT NOT NULL,
            issue_no       INTEGER NOT NULL,
            approved_at    TEXT NOT NULL,
            approved_by    TEXT,
            sent_by        TEXT,
            sent_note      TEXT,
            approver_note  TEXT,
            changes        TEXT,
            summary        TEXT,
            file_name      TEXT,
            file_size      INTEGER,
            file_b64       TEXT,
            PRIMARY KEY (tenant_id, clp_id, issue_no)
        )
    """,
    # 31 Oct 2026 (task 4a, PR 3b; clp_notes.py). One row on a CLP: a note, a task (For the team / the planners and admins /
    # one login, an optional due date, the "To complete" line it started from, who ticked it done), a step of the approval
    # chain (sent / changes / approved, with its issue number) or the kept "Still to complete" list of the last draft or
    # issue built (`lines`, JSON words). `written_key` is who may delete or change it (the login, or the code's role).
    "clp_notes": """
        CREATE TABLE clp_notes (
            tenant_id      TEXT NOT NULL DEFAULT 'default',
            id             TEXT NOT NULL,
            clp_id         TEXT NOT NULL,
            kind           TEXT NOT NULL,
            words          TEXT,
            for_kind       TEXT,
            for_team       TEXT,
            for_user       TEXT,
            due            TEXT,
            from_line      TEXT,
            done_by        TEXT,
            done_at        TEXT,
            step           TEXT,
            issue_no       INTEGER,
            written_by     TEXT,
            written_key    TEXT,
            written_at     TEXT NOT NULL,
            updated_at     TEXT,
            review_group   TEXT,
            from_note      TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # 31 Oct 2026 (task 4a, PR 3c; clp_reviews.py). One client reviewer group: an organisation (National Highways, HS2, a
    # council) whose reviewers read the CLPs sent to it. `stopped_at` set = stopped (its reviewers cannot sign in); a group
    # a CLP was ever sent to is never deleted.
    "clp_review_groups": """
        CREATE TABLE clp_review_groups (
            tenant_id   TEXT NOT NULL DEFAULT 'default',
            id          TEXT NOT NULL,
            name        TEXT NOT NULL,
            created_by  TEXT,
            created_at  TEXT,
            updated_at  TEXT,
            stopped_by  TEXT,
            stopped_at  TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # 31 Oct 2026 (task 4a, PR 3c). One event between a CLP's issue and a reviewer group: `kind` 'sent' (a planner or an
    # admin sent the issue to the group) or 'decision' (`decision` accepted | returned, by one reviewer for the group, with
    # their words). The group's decision on an issue is its LAST decision row; every row is kept.
    "clp_reviews": """
        CREATE TABLE clp_reviews (
            tenant_id   TEXT NOT NULL DEFAULT 'default',
            id          TEXT NOT NULL,
            clp_id      TEXT NOT NULL,
            issue_no    INTEGER NOT NULL,
            group_id    TEXT NOT NULL,
            kind        TEXT NOT NULL,
            decision    TEXT,
            words       TEXT,
            by_name     TEXT,
            by_user     TEXT,
            at          TEXT NOT NULL,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # 3 Dec 2026 (CLP builder T2, clp_files.py). A file kept beside one issue of a CLP: `kind` 'signed' (the finished or
    # signed copy, one an issue; T10 adds its own kind), the name it was uploaded with, its type ('pdf' / 'docx', by what
    # it is), its size and the bytes as base64 text (as clp_issues.file_b64), who added it and when, `replaced` 0 / 1
    # (an INTEGER: never a boolean column).
    "clp_files": """
        CREATE TABLE clp_files (
            tenant_id   TEXT NOT NULL DEFAULT 'default',
            id          TEXT NOT NULL,
            clp_id      TEXT NOT NULL,
            issue_no    INTEGER NOT NULL,
            kind        TEXT NOT NULL,
            file_name   TEXT,
            file_type   TEXT NOT NULL,
            file_size   INTEGER NOT NULL,
            file_b64    TEXT NOT NULL,
            added_by    TEXT,
            added_at    TEXT NOT NULL,
            replaced    INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # 9 Nov 2026 (v2.1 task 2.1-9b, lorry_plan.py PR 2). One row per yard (origin + lorry type), view and week of the Lorry
    # plan: the planner's whole arrangement of that yard's lorries (`lorries_json` = {day: {fp, lorries: [[{lk, d}…]…]}},
    # each lorry a list of trip references: the line's key and the day the trip is booked on) and `pool_fp`, a fingerprint
    # of the trips it was made from. plan() uses the row only while the fingerprint still matches; nothing derived is
    # stored. `id` = week_from|view|origin_id|vehicle, so a new move replaces the last.
    "lorry_plan_moves": """
        CREATE TABLE lorry_plan_moves (
            tenant_id      TEXT NOT NULL DEFAULT 'default',
            id             TEXT NOT NULL,
            week_from      TEXT NOT NULL,
            view           TEXT NOT NULL,
            origin_id      TEXT NOT NULL,
            vehicle        TEXT NOT NULL,
            pool_fp        TEXT NOT NULL,
            lorries_json   TEXT NOT NULL,
            moved_by       TEXT,
            moved_at       TEXT NOT NULL,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # 17 Nov 2026 (best option step 3, route_record.py). One route choice: Make primary for one route and lorry type
    # (kind 'primary'), or a busy-hours road for every lorry type (kind 'busy'). `figures` is JSON text: a trip's figures
    # before and after, per lorry type, as stored on the day (km, minutes, kg CO2e, left turns, cycle routes met, places,
    # collisions on each pair's own lines). `prints` the chosen lines' fingerprints. A row is ENDED, never deleted
    # (`ended_on`, `ended_why`). No REAL column (Postgres REAL is float4): every figure is in the JSON text.
    "route_choice_record": """
        CREATE TABLE route_choice_record (
            tenant_id      TEXT NOT NULL DEFAULT 'default',
            id             TEXT NOT NULL,
            route_id       TEXT NOT NULL,
            kind           TEXT NOT NULL,
            vehicle_profile TEXT,
            alt_index      INTEGER NOT NULL,
            legs           TEXT NOT NULL,
            hours_from     TEXT,
            hours_to       TEXT,
            since          TEXT NOT NULL,
            status         TEXT NOT NULL,
            ended_on       TEXT,
            ended_why      TEXT,
            figures        TEXT NOT NULL,
            prints         TEXT,
            decided_by     TEXT,
            decided_at     TEXT NOT NULL,
            updated_at     TEXT NOT NULL,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # 5 Nov 2026 (group 6, concerns.py). One concern from the public: what kind, where (a pin and / or a route), when, the
    # words, the contact only if a reply was asked for, the triage (status, first reply, close, outcome) and its history.
    # INTEGER flags, never BOOLEAN (SQLite hides a Postgres boolean compared with 1). The clean-up blanks the personal
    # columns and rounds the pin (concerns.sweep); `ip_hash` is the rate limit's only, dropped after 30 days.
    "concerns": """
        CREATE TABLE concerns (
            tenant_id           TEXT NOT NULL DEFAULT 'default',
            id                  TEXT NOT NULL,
            received_at         TEXT NOT NULL,
            source              TEXT NOT NULL,
            kind                TEXT NOT NULL,
            happened_on         TEXT,
            happened_time       TEXT,
            lat                 DOUBLE PRECISION,
            lon                 DOUBLE PRECISION,
            route_id            TEXT,
            route_set_by        TEXT,
            location_id         TEXT,
            area_name           TEXT,
            words               TEXT,
            registration        TEXT,
            wants_reply         INTEGER NOT NULL DEFAULT 0,
            name                TEXT,
            email               TEXT,
            phone               TEXT,
            ip_hash             TEXT,
            status              TEXT NOT NULL,
            first_reply_at      TEXT,
            closed_at           TEXT,
            outcome             TEXT,
            personal_deleted_at TEXT,
            contact_deleted_at  TEXT,
            history_json        TEXT,
            fictional           INTEGER NOT NULL DEFAULT 0,
            updated_at          TEXT,
            PRIMARY KEY (tenant_id, id)
        )
    """,
    # ----------------------------------------------------------------------- #
    #  2.5b — config: the editable copy of factors.json                        #
    # ----------------------------------------------------------------------- #
    # One row per (tenant, key); today the only key is 'factors' and its value is the
    # WHOLE document as JSON text. Seeded from backend/factors.json on first boot and
    # never re-read from the file after that unless somebody presses "reset to file".
    # conversions.load_factors() reads this row first and the file only as a fallback,
    # so the file stops being the source of truth the moment the row exists - which
    # is the point of a config page, and is why the row is stamped with who and when.
    "config": """
        CREATE TABLE config (
            tenant_id  TEXT NOT NULL DEFAULT 'default',
            key        TEXT NOT NULL,
            value      TEXT NOT NULL,
            updated_by TEXT,
            updated_at TEXT,
            PRIMARY KEY (tenant_id, key)
        )
    """,
}

# The primary key each table ends up with, for the Postgres in-place path.
_TENANT_PK = {
    "forecasts": "(tenant_id, id)",
    "locations": "(tenant_id, id)",
    "routes": "(tenant_id, id)",
    "route_geometry": "(tenant_id, route_id, vehicle_profile, leg, alt_index)",
    "disciplines": "(tenant_id, id)",
    "discipline_materials": "(tenant_id, discipline_id, material_category)",
    "ipts": "(tenant_id, id)",
    "design_sections": "(tenant_id, id)",
    "work_sections": "(tenant_id, section_id)",
    "zones": "(tenant_id, id)",
    "route_haul_roads": "(tenant_id, route_id, zone_id)",
    "location_gates": "(tenant_id, id)",
    "forecast_weeks": "(tenant_id, route_id, month_index, discipline, section_id, "
                      "week_index)",
    "stockpile_weeks": "(tenant_id, location_id, month_index, week_index)",
    "stockpile_plan": "(tenant_id, location_id, month_index)",
    "site_areas": "(tenant_id, id)",
    "pours": "(tenant_id, id)",
    "site_layouts": "(tenant_id, id)",
    "site_layout_phases": "(tenant_id, id)",
    "site_layout_imports": "(tenant_id, id)",
    "site_layout_pictures": "(tenant_id, id)",
    "clp_documents": "(tenant_id, id)",
    "clp_issues": "(tenant_id, clp_id, issue_no)",
    "clp_notes": "(tenant_id, id)",
    "clp_review_groups": "(tenant_id, id)",
    "clp_reviews": "(tenant_id, id)",
    "clp_files": "(tenant_id, id)",
    "concerns": "(tenant_id, id)",
    "lorry_plan_moves": "(tenant_id, id)",
    "route_choice_record": "(tenant_id, id)",
    "config": "(tenant_id, key)",
    "forecast_days": "(tenant_id, route_id, month_index, discipline, section_id, "
                     "day_date)",
    "route_sections": "(tenant_id, leg, section_id)",
    "areas": "(tenant_id, area_id)",
    "route_area_km": "(tenant_id, route_id, vehicle_profile, leg, area_id)",
    "community_features": "(tenant_id, feature_id)",
    "community_meta": "(tenant_id, meta_id)",
    "collision_records": "(tenant_id, collision_id)",
    "collision_meta": "(tenant_id, meta_id)",
    "abnormal_loads": "(tenant_id, id)",
    "traffic_counts": "(tenant_id, count_point_id, year)",
    "route_choice": "(tenant_id, id)",
    "route_hour_times": "(tenant_id, route_id, vehicle_profile, leg, hour, rank)",
}

# Extra UNIQUE constraints that must also take tenant_id. Only forecasts has one.
_TENANT_UNIQUE = {
    "forecasts": "(tenant_id, route_id, month_index, discipline, section_id)",
}


def _columns_of(cur, table):
    """The columns a table really has right now, in order."""
    try:
        if IS_PG:
            cur.execute(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_name = %s ORDER BY ordinal_position",
                (table,),
            )
            return [r[0] for r in cur.fetchall()]
        cur.execute(f"PRAGMA table_info({table})")
        return [r[1] for r in cur.fetchall()]
    except Exception:
        return []


def _column_types_of(cur, table):
    """
    {column: DECLARED TYPE, upper-cased} for a table as it is right now — "BOOLEAN",
    "INTEGER", "REAL", "TEXT" on SQLite; "boolean", "integer", "double precision", "text"
    from information_schema on Postgres, upper-cased the same way.

    Added 29 Sep 2026 for tenant_package: a package exported from a SQLite deployment
    carries its BOOLEAN columns as 0/1 (that is how SQLite hands them back), and Postgres
    refuses an integer in a boolean column ("column "in_scope" is of type boolean but
    expression is of type integer" — the first demo import on Render). The importer
    coerces by the LIVE column type, so the same package imports into either backend.
    """
    try:
        if IS_PG:
            cur.execute(
                "SELECT column_name, data_type FROM information_schema.columns "
                "WHERE table_name = %s ORDER BY ordinal_position",
                (table,),
            )
            return {r[0]: (r[1] or "").upper() for r in cur.fetchall()}
        cur.execute(f"PRAGMA table_info({table})")
        return {r[1]: (r[2] or "").upper() for r in cur.fetchall()}
    except Exception:
        return {}


def _ddl_column_type(ddl, col):
    """
    The declaration a column carries in one of the _TENANT_DDL blocks ("TEXT", "REAL", "BOOLEAN NOT NULL DEFAULT FALSE"),
    for an ADD COLUMN on a database that made the table before the column existed. The `--` comments go first, as in
    _ddl_columns(), and for the same reason. Falls back to TEXT when the column is not found.
    """
    body = "\n".join(line.split("--", 1)[0] for line in ddl.splitlines())
    m = re.search(r"(?:^|,|\()\s*" + re.escape(col) + r"\s+([A-Za-z]+(?:\s+NOT NULL)?(?:\s+DEFAULT\s+[^,\)]+)?)", body)
    return m.group(1).strip() if m else "TEXT"


def _ddl_columns(ddl):
    """
    The column names declared in one of the _TENANT_DDL blocks.

    🔴 THE `--` COMMENTS HAVE TO GO FIRST, AND THAT IS NOT COSMETIC.
    ---------------------------------------------------------------
    This splits the body on top-level commas and takes the first token of each
    piece. Several of the DDL blocks carry `-- …` comments explaining a column,
    and prose contains commas. One comma inside a comment splits a fragment in
    the middle of that prose, so the piece that actually declares the NEXT column
    begins with comment text and its first token is an English word. The column
    is then absent from the returned list.

    That list is `want` in _migrate_table_to_tenant(), and the SQLite rebuild
    copies only `[c for c in want if c in have]`. A column missing from it is
    DROPPED, with its data, silently.

    ⚠️ FOUND 2026-09-01, AND IT WAS ALREADY LIVE. `routes.origin_gate_id` —
    Phase 5a — had been invisible to this parser since the day it shipped, while
    `dest_gate_id` survived because it happened to start its own fragment. A
    SQLite database migrating through 4.5 would have lost a route's ORIGIN gate
    selection and kept its destination one. Nothing would have errored:
    gates.resolve() falls back to the location's default gate and then to the
    legacy lat/lon pair, so the route would simply have started routing from the
    wrong side of the site. "A fallback chain is what makes a schema change
    invisible", exactly as roadmap.md warns.

    ⚠️ The LIVE Postgres was never exposed: the Postgres branch of
    _migrate_table_to_tenant() uses ADD COLUMN and constraint swaps and never
    calls this. And 4.5 ran there on 2026-08-30, before 5a added the columns.
    The exposure was local SQLite, and any database that still needs the 4.5
    migration.

    test_week1.py asserts that every column literally declared in every
    _TENANT_DDL block comes back from here, so a future comment cannot re-open it.
    """
    cols = []
    body = ddl[ddl.index("(") + 1:ddl.rindex(")")]
    # strip `-- …` to end of line before anything else looks at a comma
    body = "\n".join(l.split("--", 1)[0] for l in body.splitlines())
    depth = 0
    line = ""
    for ch in body:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        if ch == "," and depth == 0:
            cols.append(line.strip())
            line = ""
        else:
            line += ch
    cols.append(line.strip())
    out = []
    for c in cols:
        first = c.split()[0] if c.split() else ""
        if first.upper() in ("PRIMARY", "UNIQUE", "FOREIGN", "CHECK", "CONSTRAINT"):
            continue
        if first:
            out.append(first)
    return out


def _pg_constraint_names(cur, table, kind):
    """Constraint names of a given kind ('p' primary, 'u' unique) on a table."""
    try:
        cur.execute(
            "SELECT con.conname FROM pg_constraint con "
            "JOIN pg_class rel ON rel.oid = con.conrelid "
            "WHERE rel.relname = %s AND con.contype = %s",
            (table, kind),
        )
        return [r[0] for r in cur.fetchall()]
    except Exception:
        return []


def _migrate_table_to_tenant(conn, cur, table):
    """
    Give one table its tenant_id column and fold it into the primary key.

    Idempotent: the presence of tenant_id is the flag for 'already done'.

    Postgres redefines the constraints in place. SQLite cannot drop a primary key
    at all — the same wall `_migrate_route_geometry_key()` hit — so there the
    table is rebuilt, copied and swapped. Existing rows are stamped with
    TENANT_DEFAULT, which is what makes this a no-op for the single tenant that
    exists today.
    """
    if _has_column(cur, table, "tenant_id"):
        return "already"

    ddl = _TENANT_DDL[table]
    want = _ddl_columns(ddl)

    if IS_PG:
        try:
            cur.execute(
                f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS tenant_id "
                f"TEXT NOT NULL DEFAULT '{TENANT_DEFAULT}'"
            )
            conn.commit()
        except Exception:
            conn.rollback()
            return "failed"
        # the old unique constraint has to go before the new one can be added,
        # or a two-tenant insert fails on a constraint nobody remembers existing
        for kind, target in (("p", _TENANT_PK[table]), ("u", _TENANT_UNIQUE.get(table))):
            if not target:
                continue
            for name in _pg_constraint_names(cur, table, kind):
                try:
                    cur.execute(f"ALTER TABLE {table} DROP CONSTRAINT IF EXISTS {name}")
                    conn.commit()
                except Exception:
                    conn.rollback()
            try:
                if kind == "p":
                    cur.execute(f"ALTER TABLE {table} ADD PRIMARY KEY {target}")
                else:
                    cur.execute(f"ALTER TABLE {table} ADD UNIQUE {target}")
                conn.commit()
            except Exception:
                conn.rollback()
        return "migrated"

    # SQLite: rebuild, copy, swap.
    have = _columns_of(cur, table)
    if not have:
        return "missing"
    carry = [c for c in want if c in have and c != "tenant_id"]
    cols = ", ".join(carry)
    try:
        cur.execute(f"DROP TABLE IF EXISTS {table}_pre45")
        cur.execute(f"ALTER TABLE {table} RENAME TO {table}_pre45")
        cur.execute(ddl)
        cur.execute(
            f"INSERT INTO {table} (tenant_id, {cols}) "
            f"SELECT '{TENANT_DEFAULT}', {cols} FROM {table}_pre45"
        )
        cur.execute(f"DROP TABLE {table}_pre45")
        conn.commit()
        return "migrated"
    except Exception as e:
        conn.rollback()
        print(f"Phase 4.5: {table} tenant migration failed:", e)
        try:
            # put the original back rather than leaving the app with no table
            cur.execute(f"DROP TABLE IF EXISTS {table}")
            cur.execute(f"ALTER TABLE {table}_pre45 RENAME TO {table}")
            conn.commit()
        except Exception:
            conn.rollback()
        return "failed"


def init_tenant():
    """
    Phase 4.5. Runs AFTER every other init_*, because the SQLite rebuild copies
    the columns a table really has, and the earlier inits are what add several of
    them by ALTER. Run it first and those columns would be silently dropped.

    Safe to call on every boot; each table's migration is a no-op once done.
    """
    conn = get_conn()
    try:
        cur = conn.cursor()
        done = {}
        for table in sorted(TENANTED_TABLES):
            done[table] = _migrate_table_to_tenant(conn, cur, table)
        moved = [t for t, r in done.items() if r == "migrated"]
        if moved:
            print(f"Phase 4.5: tenant key added to {len(moved)} table(s): {', '.join(moved)}")
        bad = [t for t, r in done.items() if r == "failed"]
        if bad:
            print(f"⚠️  Phase 4.5: tenant migration FAILED on: {', '.join(bad)}")
        return done
    finally:
        conn.close()
