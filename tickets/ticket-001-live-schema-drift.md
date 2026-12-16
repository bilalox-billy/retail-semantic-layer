# TICKET-001 · Live Schema Drift Detection — Implementation Guide

> **Goal:** You will add a `_check_schema_drift()` method to `SemanticLayerCompiler`
> that compares the columns declared in `schema/retail.yaml` against the columns
> that actually exist in PostgreSQL. If they don't match, it raises a clear error
> before any SQL is generated.
>
> **This guide tells you exactly what to write and where to put it.
> You write every line yourself.**

---

## Why this matters — before you start

Right now the compiler trusts `schema/retail.yaml` completely.
If a column is declared in the YAML but doesn't exist in Postgres,
the compiler generates SQL that looks valid but fails at runtime —
at 2am, in a scheduled report, with a cryptic database error.

```
Current behaviour:
  retail.yaml declares:  OrderItem.unit_price
  Postgres has:          OrderItem.unit_cost   ← someone renamed it directly in DB
  Compiler generates:    SUM(order_items.unit_price - order_items.discount)
  PostgreSQL says:       ERROR: column "unit_price" does not exist
  Time of discovery:     when the query runs (too late)

After this ticket:
  Compiler says on startup: SemanticLayerError: Schema drift detected:
    column 'unit_price' declared in OrderItem but not found in PostgreSQL
  Time of discovery:     immediately when compiler loads (early)
```

---

## Files you will touch

| File | What you will do |
|---|---|
| `sl/config.py` | Add one env-var flag: `DRIFT_CHECK` |
| `sl/compiler.py` | Add `_check_schema_drift()` method + call it from `__init__` |

That is it. No other files need to change.

---

## Step 1 — Add the env flag to `sl/config.py`

Open `sl/config.py`. It currently ends at line 20 and looks like this:

```python
"""Shared settings for every script in the tutorial"""

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

DATABASE_URL = os.getenv(
    "DATABASE_URL", "postgresql://semantic:semantic@localhost:5432/retail"
)

ONTOLOGY        = ROOT / "ontology" / "retail.ttl"
DATA_SCHEMA     = ROOT / "schema" / "retail.yaml"
DATASET_SCHEMA  = ROOT / "schema" / "retail_dataset.yaml"
SL_SCHEMA       = ROOT / "schema" / "semantic_layer.yaml"
SL_DEFINITIONS  = ROOT / "semantic" / "retail_metrics.yaml"
SEED_FILE       = ROOT / "data" / "retail_seed.yaml"
BUILD           = ROOT / "build"
```

**Add this one line at the very end:**

```python
DRIFT_CHECK = os.getenv("SL_DRIFT_CHECK", "0") == "1"
```

**What this does:**
- Reads the environment variable `SL_DRIFT_CHECK`
- If it is `"1"`, `DRIFT_CHECK` is `True`
- If it is anything else (or not set), `DRIFT_CHECK` is `False`
- This means drift checking is **opt-in** — existing behaviour is unchanged by default

---

## Step 2 — Add the `_check_schema_drift()` method to `sl/compiler.py`

### 2a — Add `DRIFT_CHECK` to the import at the top

Find this line near the top of `sl/compiler.py` (line 12):

```python
from sl.config import DATABASE_URL, ROOT, SL_DEFINITIONS, SL_SCHEMA
```

Change it to:

```python
from sl.config import DATABASE_URL, DRIFT_CHECK, ROOT, SL_DEFINITIONS, SL_SCHEMA
```

You are adding `DRIFT_CHECK` to the import list. Nothing else changes on this line.

---

### 2b — Add the method

Find the `_check_references()` method in `compiler.py`. It starts at around line 73
and looks like this:

```python
def _check_references(self) -> None:
    for e in self.entities.values():
        ...
```

**Add the new method directly ABOVE `_check_references()`.**
Insert this block between the `_check_expression()` method and `_check_references()`:

```python
def _check_schema_drift(self) -> None:
    """Compare LinkML-declared columns against columns that actually exist in PostgreSQL.
    Raises SemanticLayerError if any declared column is missing from the live database.
    Only runs when SL_DRIFT_CHECK=1 is set in the environment.
    """
    # Step 1: fetch all columns from PostgreSQL information_schema
    with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
        cur.execute("""
            SELECT table_name, column_name
            FROM information_schema.columns
            WHERE table_schema = 'public'
        """)
        db_columns = {(row[0], row[1]) for row in cur.fetchall()}
    # db_columns is now a set of (table_name, column_name) tuples
    # e.g. {("Order", "order_id"), ("Order", "status"), ("OrderItem", "quantity"), ...}

    # Step 2: for each entity, check every declared column exists in the DB
    drift_errors = []
    for entity in self.entities.values():
        table_name = entity.linkml_class   # e.g. "OrderItem", "Order", "Customer"
        for col in self.columns(entity.name):
            if (table_name, col) not in db_columns:
                drift_errors.append(
                    f"  column '{col}' declared in {table_name} "
                    f"but not found in PostgreSQL"
                )

    # Step 3: if any drift found, raise a single error listing all problems
    if drift_errors:
        raise SemanticLayerError(
            "Schema drift detected between retail.yaml and PostgreSQL:\n"
            + "\n".join(drift_errors)
            + "\n\nFix: update schema/retail.yaml to match the live database, "
            "or run the migration to update the database."
        )
```

---

### 2c — Call the method from `__init__`

Find the `__init__` method. It currently ends like this (around lines 50–55):

```python
        self.data = SchemaView(str(ROOT / self.layer.data_schema))
        self.entities = {e.name: e for e in self.layer.entities}
        self.dimensions = {d.name: d for d in self.layer.dimensions or []}
        self.measures = {m.name: m for m in self.layer.measures or []}
        self.metrics = {m.name: m for m in self.layer.metrics or []}
        self._check_references()
```

**Add the drift check call right after `self._check_references()`.
Add these three lines:**

```python
        # 3. Optionally verify that the declared columns actually exist in PostgreSQL.
        if DRIFT_CHECK:
            self._check_schema_drift()
```

Your `__init__` should now end like this:

```python
        self.data = SchemaView(str(ROOT / self.layer.data_schema))
        self.entities = {e.name: e for e in self.layer.entities}
        self.dimensions = {d.name: d for d in self.layer.dimensions or []}
        self.measures = {m.name: m for m in self.layer.measures or []}
        self.metrics = {m.name: m for m in self.layer.metrics or []}
        self._check_references()

        # 3. Optionally verify that the declared columns actually exist in PostgreSQL.
        if DRIFT_CHECK:
            self._check_schema_drift()
```

---

## Step 3 — Verify the method is in the right place

After your edits, the order of methods inside `SemanticLayerCompiler` should be:

```
__init__()
columns()
_check_expression()
_check_schema_drift()       ← your new method
_check_references()
join_path()
_qualify()
_dim_sql()
compile()
run()
```

---

## Step 4 — Manual test: the happy path

Make sure Docker is running and PostgreSQL has data loaded.
Run the compiler **without** the flag — should work exactly as before:

```bash
uv run python -m sl.query --metrics net_revenue --by order_date --grain month
```

Expected: table of results, no errors. The drift check is off by default.

Now run **with** the flag:

```bash
SL_DRIFT_CHECK=1 uv run python -m sl.query --metrics net_revenue --by order_date --grain month
```

Expected: same table of results, no errors. Everything in `retail.yaml` matches PostgreSQL.

---

## Step 5 — Write your own test: simulate drift

This is the important test. You will temporarily break the schema to prove the check works.

### Option A — rename a column in the YAML (easier, no DB change needed)

Open `schema/retail.yaml`. Find the `OrderItem` class. Find the `unit_price` attribute:

```yaml
  OrderItem:
    class_uri: rtl:OrderItem
    attributes:
      ...
      unit_price:
        range: decimal
        required: true
        minimum_value: 0
```

Temporarily rename it to something that does not exist in Postgres:

```yaml
      unit_cost:          # ← changed from unit_price
        range: decimal
        required: true
        minimum_value: 0
```

Now run with the drift check:

```bash
SL_DRIFT_CHECK=1 uv run python -m sl.query --metrics net_revenue --by order_date
```

**Expected error:**

```
SemanticLayerError: Schema drift detected between retail.yaml and PostgreSQL:
  column 'unit_cost' declared in OrderItem but not found in PostgreSQL

Fix: update schema/retail.yaml to match the live database,
or run the migration to update the database.
```

**After verifying it works: revert `unit_cost` back to `unit_price`.**

---

### Option B — rename a column in PostgreSQL (more realistic, requires DB access)

```bash
# Connect to the DB
docker exec -it semantic-postgres psql -U semantic -d retail

# Rename the column
ALTER TABLE "OrderItem" RENAME COLUMN unit_price TO unit_cost;

# Exit psql
\q
```

Now run:

```bash
SL_DRIFT_CHECK=1 uv run python -m sl.query --metrics net_revenue --by order_date
```

**Expected:** same error as Option A.

**After verifying: revert the column rename:**

```bash
docker exec -it semantic-postgres psql -U semantic -d retail
ALTER TABLE "OrderItem" RENAME COLUMN unit_cost TO unit_price;
\q
```

---

## Step 6 — Write a formal test file

Create a new file at `tests/test_drift.py`. Here is what to write:

```python
"""Tests for TICKET-001: live schema drift detection."""
import os
import pytest
import psycopg
from unittest.mock import patch

from sl.compiler import SemanticLayerCompiler, SemanticLayerError
from sl.config import DATABASE_URL


# ── Helper ──────────────────────────────────────────────────────────────────

def compiler_with_drift_check():
    """Return a compiler with DRIFT_CHECK forced on."""
    with patch("sl.compiler.DRIFT_CHECK", True):
        return SemanticLayerCompiler()


# ── Test 1: happy path ───────────────────────────────────────────────────────

def test_no_drift_when_schema_matches_db():
    """Compiler should load without error when YAML matches PostgreSQL."""
    # This test requires a running PostgreSQL with the retail schema loaded.
    # Skip if DB is not available.
    try:
        compiler_with_drift_check()
    except psycopg.OperationalError:
        pytest.skip("PostgreSQL not available")


# ── Test 2: drift is detected ────────────────────────────────────────────────

def test_drift_detected_when_column_missing_from_db():
    """Compiler should raise SemanticLayerError when a declared column
    does not exist in the live database."""

    # Simulate PostgreSQL returning columns WITHOUT 'unit_price' in OrderItem
    fake_db_columns = {
        ("Order", "order_id"),
        ("Order", "customer_id"),
        ("Order", "order_date"),
        ("Order", "status"),
        ("Order", "shipping_fee"),
        ("OrderItem", "order_item_id"),
        ("OrderItem", "order_id"),
        ("OrderItem", "product_id"),
        ("OrderItem", "quantity"),
        # unit_price is intentionally missing here
        ("OrderItem", "discount"),
        ("OrderItem", "line_total"),
        ("Customer", "customer_id"),
        ("Customer", "full_name"),
        ("Customer", "email"),
        ("Customer", "segment"),
        ("Customer", "region_id"),
        ("Customer", "signup_date"),
        ("Product", "product_id"),
        ("Product", "name"),
        ("Product", "category"),
        ("Product", "list_price"),
        ("Region", "region_id"),
        ("Region", "name"),
    }

    # Patch psycopg.connect to return our fake column set
    class FakeCursor:
        def execute(self, sql): pass
        def fetchall(self):
            return [(table, col) for table, col in fake_db_columns]
        def __enter__(self): return self
        def __exit__(self, *args): pass

    class FakeConn:
        def cursor(self): return FakeCursor()
        def __enter__(self): return self
        def __exit__(self, *args): pass

    with patch("sl.compiler.psycopg.connect", return_value=FakeConn()):
        with patch("sl.compiler.DRIFT_CHECK", True):
            with pytest.raises(SemanticLayerError) as exc_info:
                SemanticLayerCompiler()

    error_message = str(exc_info.value)
    assert "Schema drift detected" in error_message
    assert "unit_price" in error_message
    assert "OrderItem" in error_message


# ── Test 3: drift check is skipped when flag is off ──────────────────────────

def test_no_drift_check_when_flag_is_off():
    """When DRIFT_CHECK is False, _check_schema_drift should never be called,
    even if the DB would have returned drift."""

    # If DRIFT_CHECK is False, psycopg.connect should never be called.
    with patch("sl.compiler.DRIFT_CHECK", False):
        with patch("sl.compiler.psycopg.connect") as mock_connect:
            SemanticLayerCompiler()
            mock_connect.assert_not_called()


# ── Test 4: error message is actionable ─────────────────────────────────────

def test_drift_error_message_contains_fix_instructions():
    """The error message should tell the developer exactly what to do."""
    # Simulate all columns missing (extreme case)
    class FakeCursor:
        def execute(self, sql): pass
        def fetchall(self): return []   # empty — no columns in DB at all
        def __enter__(self): return self
        def __exit__(self, *args): pass

    class FakeConn:
        def cursor(self): return FakeCursor()
        def __enter__(self): return self
        def __exit__(self, *args): pass

    with patch("sl.compiler.psycopg.connect", return_value=FakeConn()):
        with patch("sl.compiler.DRIFT_CHECK", True):
            with pytest.raises(SemanticLayerError) as exc_info:
                SemanticLayerCompiler()

    error_message = str(exc_info.value)
    assert "Fix:" in error_message
    assert "retail.yaml" in error_message
```

---

## Step 7 — Run your tests

```bash
uv run pytest tests/test_drift.py -v
```

Expected output:

```
tests/test_drift.py::test_no_drift_when_schema_matches_db          PASSED
tests/test_drift.py::test_drift_detected_when_column_missing_from_db PASSED
tests/test_drift.py::test_no_drift_check_when_flag_is_off          PASSED
tests/test_drift.py::test_drift_error_message_contains_fix_instructions PASSED

4 passed in 0.8s
```

If `test_no_drift_when_schema_matches_db` is skipped — that is expected if your
PostgreSQL container is not running. Start it with `docker compose up -d` and rerun.

---

## Checklist — done when all of these are true

- [ ] `sl/config.py` has `DRIFT_CHECK = os.getenv("SL_DRIFT_CHECK", "0") == "1"`
- [ ] `sl/compiler.py` imports `DRIFT_CHECK` from `sl.config`
- [ ] `_check_schema_drift()` method exists in `SemanticLayerCompiler`
- [ ] `__init__` calls `self._check_schema_drift()` only when `DRIFT_CHECK is True`
- [ ] Running without the flag: no behaviour change
- [ ] Running with `SL_DRIFT_CHECK=1` and correct schema: no error
- [ ] Running with `SL_DRIFT_CHECK=1` and a renamed column: clear `SemanticLayerError`
- [ ] All 4 tests pass

---

## Common mistakes to avoid

**Mistake 1:** Calling `_check_schema_drift()` unconditionally.
The drift check requires a live database connection. If someone runs the compiler
without PostgreSQL (e.g., in a unit test), it will crash.
Always guard with `if DRIFT_CHECK:`.

**Mistake 2:** Using `information_schema.columns` without filtering by `table_schema`.
If your PostgreSQL has multiple schemas, you will get columns from all of them.
The filter `WHERE table_schema = 'public'` ensures you only check the right schema.

**Mistake 3:** Raising one error per missing column.
Collect all drift errors into a list first, then raise once with the full list.
One error message with all problems is much easier to act on than a cascade of errors.

**Mistake 4:** Forgetting to revert your test changes.
After Option A or B in Step 5, always revert the YAML or the DB column name back
to the original before continuing with other work.
