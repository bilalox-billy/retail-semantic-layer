# TICKET-007 · Multi-dialect Compliance Tests — Implementation Guide

> **Goal:** You will create `sl/check_duckdb.py` — a compliance test that loads the
> retail seed data into an **in-memory DuckDB database**, compiles the same metrics
> using the `duckdb` dialect, runs both the semantic-layer SQL and reference SQL
> against DuckDB, and verifies they produce identical numbers. This proves that
> TICKET-006's dialect abstraction is correct — not just syntactically, but numerically.
>
> **This guide tells you exactly what to write and where to put it.
> You write every line yourself.**

---

## Why this matters — before you start

`sl/check.py` already proves the semantic layer is numerically correct against
PostgreSQL. But after TICKET-006, the compiler generates DuckDB SQL that has
never been executed against a real DuckDB instance. We need to know:

1. Does `CAST(DATE_TRUNC(...) AS DATE)` work in DuckDB?
2. Does `FILTER (WHERE ...)` work in DuckDB? (it does — DuckDB supports it)
3. Does `ROUND(CAST(x AS DOUBLE) / NULLIF(y, 0), 4)` produce the right number?
4. Does fan-out protection still hold in DuckDB?

The test is the proof. If `check_duckdb.py` passes, those questions are answered.

```
check.py         → loads data from PostgreSQL → compiles PG SQL → runs against PG
check_duckdb.py  → loads data from YAML      → compiles DuckDB SQL → runs against DuckDB (in-memory)
                   ^^^^^^^^^^^^^^^^^^^^^^^^^^^
                   No PostgreSQL required. Runs anywhere. Fast.
```

---

## Files you will touch (in order)

| Step | File | What you do |
|---|---|---|
| 1 | `pyproject.toml` | Add `duckdb` as optional dev dependency |
| 2 | `sl/check_duckdb.py` | **New file** — DuckDB compliance test |
| 3 | `tests/test_duckdb_compliance.py` | Formal pytest wrapper around the compliance check |

---

## Step 1 — Add `duckdb` to `pyproject.toml`

Open `pyproject.toml`. Find the `[project.optional-dependencies]` section,
or if it doesn't exist, find `[project]` and look for `dependencies`.

**If there is a `[project.optional-dependencies]` section**, add:

```toml
[project.optional-dependencies]
dev = [
    "pytest>=8",
    "duckdb>=1.0.0",
]
```

**If there is no optional-dependencies section**, just add `duckdb` to the
main `dependencies` list:

```toml
dependencies = [
    "linkml>=1.12.1",
    "psycopg[binary]>=3.3.9",
    "pyyaml>=6.0.4",
    "rdflib>=7.6.0",
    "duckdb>=1.0.0",
]
```

Then install it:

```bash
uv add duckdb
```

---

## Step 2 — Create `sl/check_duckdb.py`

Create the file `sl/check_duckdb.py`. This is the most important file in this
ticket. Write it section by section as described below.

### Full file to write:

```python
"""
TICKET-007: DuckDB in-process compliance test.

Loads retail_seed.yaml into an in-memory DuckDB database, compiles the same
metrics as sl/check.py using the DuckDB dialect, and verifies that the
semantic layer produces the same numbers as hand-written reference SQL.

Run with:
    uv run python -m sl.check_duckdb
"""
from __future__ import annotations

import sys
from decimal import Decimal
from pathlib import Path

import duckdb
import yaml

from sl.compiler import SemanticLayerCompiler
from sl.config import ROOT, SL_DEFINITIONS


# ── Step 1: load seed data into DuckDB in-memory ─────────────────────────────

def build_duckdb() -> duckdb.DuckDBPyConnection:
    """Create an in-memory DuckDB database and load all retail seed data into it.

    The seed data lives in data/retail_seed.yaml and has this structure:
        regions:   [ {region_id, name} ]
        customers: [ {customer_id, full_name, email, segment, region_id, signup_date} ]
        products:  [ {product_id, name, category, list_price} ]
        orders:    [ {order_id, customer_id, order_date, status, shipping_fee} ]
        order_items: [ {order_item_id, order_id, product_id, quantity, unit_price, discount, line_total} ]
    """
    seed_path = ROOT / "data" / "retail_seed.yaml"
    seed = yaml.safe_load(open(seed_path))

    conn = duckdb.connect()   # in-memory, no file

    # Create tables — column order must match the INSERT statements below
    conn.execute("""
        CREATE TABLE "Region" (
            region_id   VARCHAR PRIMARY KEY,
            name        VARCHAR NOT NULL
        )
    """)

    conn.execute("""
        CREATE TABLE "Customer" (
            customer_id VARCHAR PRIMARY KEY,
            full_name   VARCHAR NOT NULL,
            email       VARCHAR NOT NULL,
            segment     VARCHAR NOT NULL,
            region_id   VARCHAR NOT NULL,
            signup_date DATE NOT NULL
        )
    """)

    conn.execute("""
        CREATE TABLE "Product" (
            product_id  VARCHAR PRIMARY KEY,
            name        VARCHAR NOT NULL,
            category    VARCHAR NOT NULL,
            list_price  DECIMAL NOT NULL
        )
    """)

    conn.execute("""
        CREATE TABLE "Order" (
            order_id    VARCHAR PRIMARY KEY,
            customer_id VARCHAR NOT NULL,
            order_date  DATE NOT NULL,
            status      VARCHAR NOT NULL,
            shipping_fee DECIMAL
        )
    """)

    conn.execute("""
        CREATE TABLE "OrderItem" (
            order_item_id VARCHAR PRIMARY KEY,
            order_id      VARCHAR NOT NULL,
            product_id    VARCHAR NOT NULL,
            quantity      INTEGER NOT NULL,
            unit_price    DECIMAL NOT NULL,
            discount      DECIMAL,
            line_total    DECIMAL
        )
    """)

    # Insert seed data using executemany for performance
    conn.executemany(
        'INSERT INTO "Region" VALUES (?, ?)',
        [(r["region_id"], r["name"]) for r in seed["regions"]]
    )
    conn.executemany(
        'INSERT INTO "Customer" VALUES (?, ?, ?, ?, ?, ?)',
        [(c["customer_id"], c["full_name"], c["email"],
          c["segment"], c["region_id"], c["signup_date"])
         for c in seed["customers"]]
    )
    conn.executemany(
        'INSERT INTO "Product" VALUES (?, ?, ?, ?)',
        [(p["product_id"], p["name"], p["category"], p["list_price"])
         for p in seed["products"]]
    )
    conn.executemany(
        'INSERT INTO "Order" VALUES (?, ?, ?, ?, ?)',
        [(o["order_id"], o["customer_id"], o["order_date"],
          o["status"], o.get("shipping_fee", 0))
         for o in seed["orders"]]
    )
    conn.executemany(
        'INSERT INTO "OrderItem" VALUES (?, ?, ?, ?, ?, ?, ?)',
        [(i["order_item_id"], i["order_id"], i["product_id"],
          i["quantity"], i["unit_price"],
          i.get("discount", 0), i.get("line_total", 0))
         for i in seed["order_items"]]
    )

    return conn


# ── Step 2: run SQL against DuckDB and return the first row ──────────────────

def one(conn: duckdb.DuckDBPyConnection, sql: str) -> tuple:
    """Execute SQL and return (column_names, first_row)."""
    result = conn.execute(sql)
    cols = [d[0] for d in result.description]
    rows = result.fetchall()
    return cols, rows


# ── Step 3: compile metrics with the DuckDB dialect ──────────────────────────

def build_compiler_duckdb() -> SemanticLayerCompiler:
    """Build a compiler that uses the DuckDB dialect.

    We pass a patched definitions file so we don't have to modify the real one.
    The only change is dialect: duckdb.
    """
    import tempfile, shutil

    raw = yaml.safe_load(open(SL_DEFINITIONS))
    raw["dialect"] = "duckdb"

    with tempfile.NamedTemporaryFile(
        mode="w", suffix=".yaml", delete=False, encoding="utf-8"
    ) as f:
        yaml.dump(raw, f)
        tmp_path = f.name

    try:
        return SemanticLayerCompiler(definitions=tmp_path)
    finally:
        Path(tmp_path).unlink(missing_ok=True)


# ── Step 4: the compliance checks ────────────────────────────────────────────

def run_checks(conn: duckdb.DuckDBPyConnection, sl: SemanticLayerCompiler) -> bool:
    """Run all compliance checks. Returns True if all pass."""

    # Reference values — same hand-written SQL logic as sl/check.py,
    # but running against DuckDB instead of PostgreSQL.
    # DuckDB uses the same ANSI SQL syntax here so no changes needed.
    _, ref_rows = one(conn, """
        SELECT SUM(i.quantity * i.unit_price - i.discount)
        FROM "OrderItem" i
        JOIN "Order" o USING (order_id)
        WHERE o.status = 'COMPLETED'
    """)
    ref_revenue = ref_rows[0][0]

    _, ref_rows = one(conn, """
        SELECT COUNT(*) FROM "Order" WHERE status = 'COMPLETED'
    """)
    ref_orders = ref_rows[0][0]

    ref_aov = round(Decimal(str(ref_revenue)) / Decimal(str(ref_orders)), 4)

    # Compile using the DuckDB dialect — this is the key test
    sql = sl.compile(["net_revenue", "order_count", "average_order_value"])
    print("\n--- Generated DuckDB SQL ---")
    print(sql)
    print("----------------------------\n")

    cols, rows = one(conn, sql)
    got = dict(zip(cols, rows[0]))

    checks = [
        ("net_revenue",          got["net_revenue"],          ref_revenue),
        ("order_count",          got["order_count"],          ref_orders),
        ("average_order_value",  got["average_order_value"],  ref_aov),
    ]

    all_pass = True
    for name, a, b in checks:
        ok = Decimal(str(a)) == Decimal(str(b))
        status = "PASS" if ok else "FAIL"
        print(f"{status}  {name:<22} semantic={a}  reference={b}")
        if not ok:
            all_pass = False

    # Fan-out protection check — same as sl/check.py
    _, naive_rows = one(conn, """
        SELECT COUNT(*), SUM(i.quantity * i.unit_price - i.discount) / COUNT(*)
        FROM "Order" o
        JOIN "OrderItem" i USING (order_id)
        WHERE o.status = 'COMPLETED'
    """)
    naive_orders, naive_aov = naive_rows[0]

    print(f"\nNaive join-then-count: {naive_orders} 'orders', AOV {naive_aov:.2f}  <- fan-out, wrong")
    print(f"Semantic layer:        {got['order_count']} orders, AOV {got['average_order_value']:.2f}")

    fan_out_detected = naive_orders != got["order_count"]
    print(f"\nFan-out protection: {'DETECTED (good)' if fan_out_detected else 'WARNING: naive and semantic match — check seed data'}")

    return all_pass


# ── Entry point ───────────────────────────────────────────────────────────────

def main() -> None:
    print("Building in-memory DuckDB from retail_seed.yaml...")
    conn = build_duckdb()

    region_count = conn.execute('SELECT COUNT(*) FROM "Region"').fetchone()[0]
    order_count  = conn.execute('SELECT COUNT(*) FROM "Order"').fetchone()[0]
    item_count   = conn.execute('SELECT COUNT(*) FROM "OrderItem"').fetchone()[0]
    print(f"Loaded: {region_count} regions, {order_count} orders, {item_count} order items")

    print("\nBuilding compiler with DuckDB dialect...")
    sl = build_compiler_duckdb()
    print(f"Dialect: {sl.dialect.name}")

    print("\nRunning compliance checks...")
    all_pass = run_checks(conn, sl)

    if not all_pass:
        print("\nCOMPLIANCE FAILED — DuckDB dialect produces wrong numbers")
        sys.exit(1)
    else:
        print("\nAll checks PASSED — DuckDB dialect is compliant")


if __name__ == "__main__":
    main()
```

---

## Step 3 — Write your own tests in `tests/test_duckdb_compliance.py`

Create `tests/test_duckdb_compliance.py`:

```python
"""
TICKET-007: Formal pytest wrapper for DuckDB compliance tests.
These tests require duckdb to be installed (uv add duckdb).
"""
import pytest
from decimal import Decimal
from unittest.mock import patch

pytest.importorskip("duckdb")   # skip entire module if duckdb not installed

from sl.check_duckdb import build_duckdb, build_compiler_duckdb, one


# ── Fixture ───────────────────────────────────────────────────────────────────

@pytest.fixture(scope="module")
def duckdb_conn():
    """Build the DuckDB in-memory database once for all tests in this module."""
    return build_duckdb()


@pytest.fixture(scope="module")
def duckdb_compiler():
    """Build the compiler with DuckDB dialect once for all tests."""
    with patch("sl.compiler.DRIFT_CHECK", False):
        return build_compiler_duckdb()


# ── Test 1: seed data loaded correctly ────────────────────────────────────────

def test_seed_data_regions_loaded(duckdb_conn):
    _, rows = one(duckdb_conn, 'SELECT COUNT(*) FROM "Region"')
    assert rows[0][0] > 0, "No regions loaded from seed"


def test_seed_data_orders_loaded(duckdb_conn):
    _, rows = one(duckdb_conn, 'SELECT COUNT(*) FROM "Order"')
    assert rows[0][0] > 0, "No orders loaded from seed"


def test_seed_data_order_items_loaded(duckdb_conn):
    _, rows = one(duckdb_conn, 'SELECT COUNT(*) FROM "OrderItem"')
    assert rows[0][0] > 0, "No order items loaded from seed"


def test_seed_data_has_completed_orders(duckdb_conn):
    _, rows = one(duckdb_conn, "SELECT COUNT(*) FROM \"Order\" WHERE status = 'COMPLETED'")
    assert rows[0][0] > 0, "No COMPLETED orders in seed data — compliance test would be meaningless"


# ── Test 2: compiler uses duckdb dialect ──────────────────────────────────────

def test_compiler_dialect_is_duckdb(duckdb_compiler):
    assert duckdb_compiler.dialect.name == "duckdb"


def test_compiled_sql_uses_duckdb_date_trunc(duckdb_compiler):
    sql = duckdb_compiler.compile(["net_revenue"], dimensions=["order_date"], grain="month")
    # DuckDB dialect uses DATE_TRUNC (caps) with CAST, not date_trunc(...)::date
    assert "DATE_TRUNC" in sql
    assert "::date" not in sql.lower()   # PostgreSQL cast, should be absent


# ── Test 3: net_revenue matches reference ─────────────────────────────────────

def test_net_revenue_matches_reference(duckdb_conn, duckdb_compiler):
    _, ref_rows = one(duckdb_conn, """
        SELECT SUM(i.quantity * i.unit_price - i.discount)
        FROM "OrderItem" i
        JOIN "Order" o USING (order_id)
        WHERE o.status = 'COMPLETED'
    """)
    ref = Decimal(str(ref_rows[0][0]))

    sql = duckdb_compiler.compile(["net_revenue"])
    _, rows = one(duckdb_conn, sql)
    got = Decimal(str(dict(zip(["net_revenue"], rows[0]))["net_revenue"]))

    assert got == ref, f"net_revenue mismatch: semantic={got} reference={ref}"


# ── Test 4: order_count matches reference ─────────────────────────────────────

def test_order_count_matches_reference(duckdb_conn, duckdb_compiler):
    _, ref_rows = one(duckdb_conn, "SELECT COUNT(*) FROM \"Order\" WHERE status = 'COMPLETED'")
    ref = ref_rows[0][0]

    sql = duckdb_compiler.compile(["order_count"])
    _, rows = one(duckdb_conn, sql)
    got = rows[0][0]

    assert got == ref, f"order_count mismatch: semantic={got} reference={ref}"


# ── Test 5: average_order_value matches reference ────────────────────────────

def test_average_order_value_matches_reference(duckdb_conn, duckdb_compiler):
    _, ref_rev = one(duckdb_conn, """
        SELECT SUM(i.quantity * i.unit_price - i.discount)
        FROM "OrderItem" i JOIN "Order" o USING (order_id)
        WHERE o.status = 'COMPLETED'
    """)
    _, ref_cnt = one(duckdb_conn, "SELECT COUNT(*) FROM \"Order\" WHERE status = 'COMPLETED'")
    ref_aov = round(Decimal(str(ref_rev[0][0])) / Decimal(str(ref_cnt[0][0])), 4)

    sql = duckdb_compiler.compile(["average_order_value"])
    _, rows = one(duckdb_conn, sql)
    got = Decimal(str(rows[0][0]))

    assert got == ref_aov, f"average_order_value mismatch: semantic={got} reference={ref_aov}"


# ── Test 6: fan-out protection ───────────────────────────────────────────────

def test_fan_out_naive_gives_wrong_count(duckdb_conn, duckdb_compiler):
    """The naive join-then-count must give a different (inflated) number than
    the semantic layer. This is the whole point of fan-out protection."""
    _, naive_rows = one(duckdb_conn, """
        SELECT COUNT(*)
        FROM "Order" o
        JOIN "OrderItem" i USING (order_id)
        WHERE o.status = 'COMPLETED'
    """)
    naive_count = naive_rows[0][0]

    sql = duckdb_compiler.compile(["order_count"])
    _, rows = one(duckdb_conn, sql)
    semantic_count = rows[0][0]

    assert naive_count != semantic_count, (
        f"Expected fan-out: naive={naive_count} should differ from semantic={semantic_count}"
    )
    assert naive_count > semantic_count, (
        f"Naive join should give MORE rows than semantic (fan-out inflates). "
        f"naive={naive_count}, semantic={semantic_count}"
    )


# ── Test 7: by-dimension query works in DuckDB ───────────────────────────────

def test_net_revenue_by_month_duckdb(duckdb_conn, duckdb_compiler):
    """Compile a time-grouped query and verify DuckDB can execute it."""
    sql = duckdb_compiler.compile(
        ["net_revenue"], dimensions=["order_date"], grain="month"
    )
    cols, rows = one(duckdb_conn, sql)
    assert "order_date" in cols
    assert "net_revenue" in cols
    assert len(rows) > 0, "Expected at least one month of data"
```

---

## Step 4 — Manual test

```bash
uv run python -m sl.check_duckdb
```

Expected output:

```
Building in-memory DuckDB from retail_seed.yaml...
Loaded: 4 regions, 500 orders, 1500 order items

Building compiler with DuckDB dialect...
Dialect: duckdb

Running compliance checks...

--- Generated DuckDB SQL ---
-- semantic-layer: retail v?
-- metric: net_revenue v1.0.0  owner:finance  status:APPROVED
...
WITH m_order_items AS (
  SELECT SUM(quantity * order_items.unit_price - order_items.discount)
         FILTER (WHERE orders.status IN ('COMPLETED')) AS net_line_revenue
  FROM "OrderItem" AS order_items
  LEFT JOIN "Order" AS orders ON order_items.order_id = orders.order_id
  GROUP BY 1
)
SELECT net_line_revenue AS net_revenue
FROM m_order_items
ORDER BY ...
----------------------------

PASS  net_revenue            semantic=XXXXX  reference=XXXXX
PASS  order_count            semantic=NNN    reference=NNN
PASS  average_order_value    semantic=XX.XX  reference=XX.XX

Naive join-then-count: 1500 'orders', AOV XX.XX  <- fan-out, wrong
Semantic layer:        500 orders, AOV XX.XX

Fan-out protection: DETECTED (good)

All checks PASSED - DuckDB dialect is compliant
```

---

## Step 5 — Run formal tests

```bash
uv run pytest tests/test_duckdb_compliance.py -v
```

Expected:

```
tests/test_duckdb_compliance.py::test_seed_data_regions_loaded              PASSED
tests/test_duckdb_compliance.py::test_seed_data_orders_loaded               PASSED
tests/test_duckdb_compliance.py::test_seed_data_order_items_loaded          PASSED
tests/test_duckdb_compliance.py::test_seed_data_has_completed_orders        PASSED
tests/test_duckdb_compliance.py::test_compiler_dialect_is_duckdb            PASSED
tests/test_duckdb_compliance.py::test_compiled_sql_uses_duckdb_date_trunc   PASSED
tests/test_duckdb_compliance.py::test_net_revenue_matches_reference         PASSED
tests/test_duckdb_compliance.py::test_order_count_matches_reference         PASSED
tests/test_duckdb_compliance.py::test_average_order_value_matches_reference PASSED
tests/test_duckdb_compliance.py::test_fan_out_naive_gives_wrong_count       PASSED
tests/test_duckdb_compliance.py::test_net_revenue_by_month_duckdb           PASSED

11 passed in 1.3s
```

---

## Checklist — done when all of these are true

- [ ] `duckdb` added to `pyproject.toml` and installed with `uv add duckdb`
- [ ] `sl/check_duckdb.py` exists with `build_duckdb()`, `build_compiler_duckdb()`, `run_checks()`, `main()`
- [ ] `uv run python -m sl.check_duckdb` exits 0 with all PASS
- [ ] `tests/test_duckdb_compliance.py` exists with 11 tests
- [ ] All 11 tests pass
- [ ] Fan-out test passes (naive join gives more rows than semantic layer)
- [ ] Existing PostgreSQL tests still pass: `uv run pytest tests/ -v`

---

## Common mistakes to avoid

**Mistake 1:** Using `dialect: duckdb` in `retail_metrics.yaml` permanently.
The guide uses a temp file so the real `retail_metrics.yaml` stays on
`dialect: postgresql`. Never change the real file — the DuckDB test must be
self-contained.

**Mistake 2:** Creating the DuckDB connection once globally.
The connection is created inside `build_duckdb()` and passed around explicitly.
Avoid a module-level `conn = duckdb.connect()` — it makes tests harder to
isolate and can cause state leakage between tests.

**Mistake 3:** Forgetting that DuckDB table names are case-sensitive.
`"OrderItem"` (quoted, PascalCase) must match exactly what the compiler
generates. The CREATE TABLE statements in `build_duckdb()` use the same
quoted names the compiler produces.

**Mistake 4:** Comparing floats directly.
Always wrap values in `Decimal(str(x))` before comparing, exactly like
`sl/check.py` does. Direct float comparison (`got == ref`) will fail due
to floating-point rounding differences between DuckDB and Python.

**Mistake 5:** Assuming `seed["order_items"]` key exists.
Check the actual key name in `retail_seed.yaml` — it may be `order_items`
or `orderitems`. The `build_duckdb()` function uses `seed["order_items"]`
so verify this matches your file before running.
