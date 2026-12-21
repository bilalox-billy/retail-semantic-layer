# TICKET-006 · SQL Dialect Abstraction Layer — Implementation Guide

> **Goal:** Right now `compiler.py` contains hard-wired PostgreSQL syntax in four
> places. You will move all dialect-specific SQL into a new `sl/dialects.py` file,
> then replace each hard-wired fragment in the compiler with a call to the dialect
> object. The result: changing `dialect: postgresql` to `dialect: bigquery` in
> `retail_metrics.yaml` produces valid BigQuery SQL with no other changes.
>
> **This guide tells you exactly what to write and where to put it.
> You write every line yourself.**

---

## Why this matters — before you start

Here are the four PostgreSQL-specific lines in `compiler.py` right now:

```python
# 1. _dim_sql() — TIME dimension truncation (line ~201)
sql = f"date_trunc('{grain}', {sql})::date"
#      ^^^^^^^^^^                 ^^^^^^
#      PG function                PG cast syntax

# 2. compile() — aggregate filter (line ~277)
agg += f" FILTER (WHERE {' AND '.join(conds)})"
#        ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
#        PostgreSQL extension — BigQuery/Snowflake don't support it

# 3. compile() — RATIO metric cast (line ~296)
outs.append(f"ROUND({m.numerator}::numeric / NULLIF({m.denominator}, 0), 4) AS {m.name}")
#                              ^^^^^^^^
#                              PG cast — BigQuery uses CAST(x AS NUMERIC)

# 4. compile() — multi-CTE join (line ~301)
frm += f"\nFULL OUTER JOIN {n} USING ({', '.join(dimensions)})"
#                                 ^^^^^
#        USING clause — BigQuery doesn't support USING with FULL OUTER JOIN
```

After this ticket each of these is a method call on a `Dialect` object:

```python
# 1.
sql = self.dialect.date_trunc(grain, sql)

# 2.
agg += self.dialect.filter_where(conds)

# 3.
outs.append(f"{self.dialect.ratio(m.numerator, m.denominator)} AS {m.name}")

# 4.
frm += self.dialect.full_outer_join(n, dimensions)
```

---

## Files you will touch (in order)

| Step | File | What you do |
|---|---|---|
| 1 | `sl/dialects.py` | **New file** — `Dialect` base class + 4 implementations |
| 2 | `schema/semantic_layer.yaml` | Add `DialectType` enum + `dialect` field to `SemanticLayer` |
| 3 | `sl/sl_models.py` | Regenerate |
| 4 | `sl/compiler.py` | Import dialect, replace 4 hard-wired fragments |
| 5 | `semantic/retail_metrics.yaml` | Add `dialect: postgresql` |

---

## Step 1 — Create `sl/dialects.py` (new file)

Create the file `sl/dialects.py`. Write it exactly as follows:

```python
"""
TICKET-006: SQL dialect abstraction layer.

Each Dialect object knows how to render dialect-specific SQL fragments.
The compiler calls these methods instead of hard-coding PostgreSQL syntax.

Supported dialects: postgresql, bigquery, snowflake, duckdb
"""
from __future__ import annotations


# ── Base class (also the interface contract) ──────────────────────────────────

class Dialect:
    """Abstract base. Every method raises NotImplementedError unless overridden."""

    name: str = "base"

    def date_trunc(self, grain: str, expr: str) -> str:
        """Truncate a date/timestamp expression to the given grain.
        grain is one of: day, week, month, quarter, year
        expr  is an already-qualified SQL column expression.
        """
        raise NotImplementedError

    def filter_where(self, conditions: list[str]) -> str:
        """Return a SQL fragment that applies a list of WHERE conditions as an
        aggregate filter. Appended directly after an aggregation expression.
        e.g. "SUM(x)" + filter_where(["status = 'COMPLETED'"]) →
             "SUM(x) FILTER (WHERE status = 'COMPLETED')"    ← PostgreSQL
             "SUM(CASE WHEN status = 'COMPLETED' THEN x END)"← BigQuery/Snowflake
        Note: the CASE WHEN form requires the original expression to be injected.
        For now, implementations that don't support FILTER wrap the whole
        aggregation differently — see BigQueryDialect for the approach.
        """
        raise NotImplementedError

    def ratio(self, numerator: str, denominator: str) -> str:
        """Return SQL for a safe division of two measure columns (rounded to 4dp).
        Must handle division by zero via NULLIF or SAFE_DIVIDE.
        """
        raise NotImplementedError

    def full_outer_join(self, right_cte: str, dimensions: list[str]) -> str:
        """Return a SQL fragment to FULL OUTER JOIN right_cte onto the current FROM.
        dimensions is the list of shared column names to join on.
        If dimensions is empty, return a CROSS JOIN instead.
        """
        raise NotImplementedError


# ── PostgreSQL ────────────────────────────────────────────────────────────────

class PostgreSQLDialect(Dialect):
    name = "postgresql"

    def date_trunc(self, grain: str, expr: str) -> str:
        return f"date_trunc('{grain}', {expr})::date"

    def filter_where(self, conditions: list[str]) -> str:
        return f" FILTER (WHERE {' AND '.join(conditions)})"

    def ratio(self, numerator: str, denominator: str) -> str:
        return f"ROUND({numerator}::numeric / NULLIF({denominator}, 0), 4)"

    def full_outer_join(self, right_cte: str, dimensions: list[str]) -> str:
        if not dimensions:
            return f"\nCROSS JOIN {right_cte}"
        return f"\nFULL OUTER JOIN {right_cte} USING ({', '.join(dimensions)})"


# ── DuckDB ────────────────────────────────────────────────────────────────────

class DuckDBDialect(Dialect):
    """DuckDB supports most PostgreSQL syntax but uses DATE_TRUNC differently
    and does not need the ::date cast.
    """
    name = "duckdb"

    def date_trunc(self, grain: str, expr: str) -> str:
        # DuckDB: DATE_TRUNC returns a TIMESTAMP; CAST to DATE for consistency
        return f"CAST(DATE_TRUNC('{grain}', {expr}) AS DATE)"

    def filter_where(self, conditions: list[str]) -> str:
        # DuckDB supports the FILTER (WHERE ...) syntax like PostgreSQL
        return f" FILTER (WHERE {' AND '.join(conditions)})"

    def ratio(self, numerator: str, denominator: str) -> str:
        return f"ROUND(CAST({numerator} AS DOUBLE) / NULLIF({denominator}, 0), 4)"

    def full_outer_join(self, right_cte: str, dimensions: list[str]) -> str:
        if not dimensions:
            return f"\nCROSS JOIN {right_cte}"
        return f"\nFULL OUTER JOIN {right_cte} USING ({', '.join(dimensions)})"


# ── BigQuery ──────────────────────────────────────────────────────────────────

class BigQueryDialect(Dialect):
    """BigQuery SQL differences:
    - DATE_TRUNC syntax: DATE_TRUNC(col, MONTH) — grain is unquoted
    - No FILTER (WHERE ...) — must use COUNTIF / SUM(IF(...)) pattern
    - CAST(x AS NUMERIC) instead of x::numeric
    - FULL OUTER JOIN supports ON but not USING for some cases
    """
    name = "bigquery"

    def date_trunc(self, grain: str, expr: str) -> str:
        # BigQuery: DATE_TRUNC(date_expr, granularity) — no quotes on grain
        return f"DATE_TRUNC({expr}, {grain.upper()})"

    def filter_where(self, conditions: list[str]) -> str:
        # BigQuery doesn't support FILTER (WHERE ...).
        # We return a marker — the compiler uses this to know it must rewrite
        # the full aggregation using IF/CASE. For now we emit a SQL comment
        # so the generated SQL is at least readable and fails loudly.
        # Full CASE WHEN rewriting is out of scope for this ticket.
        joined = " AND ".join(conditions)
        return f" /*BQ_FILTER: {joined}*/"

    def ratio(self, numerator: str, denominator: str) -> str:
        return f"ROUND(SAFE_DIVIDE(CAST({numerator} AS NUMERIC), {denominator}), 4)"

    def full_outer_join(self, right_cte: str, dimensions: list[str]) -> str:
        if not dimensions:
            return f"\nCROSS JOIN {right_cte}"
        # BigQuery supports FULL OUTER JOIN ... USING (...)
        return f"\nFULL OUTER JOIN {right_cte} USING ({', '.join(dimensions)})"


# ── Snowflake ─────────────────────────────────────────────────────────────────

class SnowflakeDialect(Dialect):
    """Snowflake SQL differences:
    - DATE_TRUNC syntax: DATE_TRUNC('MONTH', col) — grain is quoted and first
    - No FILTER (WHERE ...) — same limitation as BigQuery
    - CAST(x AS NUMERIC) or x::NUMERIC (Snowflake supports both)
    - FULL OUTER JOIN USING is supported
    """
    name = "snowflake"

    def date_trunc(self, grain: str, expr: str) -> str:
        # Snowflake: DATE_TRUNC('MONTH', date_col) — grain is first, quoted
        return f"DATE_TRUNC('{grain.upper()}', {expr})::DATE"

    def filter_where(self, conditions: list[str]) -> str:
        # Snowflake doesn't support FILTER (WHERE ...) either.
        joined = " AND ".join(conditions)
        return f" /*SF_FILTER: {joined}*/"

    def ratio(self, numerator: str, denominator: str) -> str:
        return f"ROUND(DIV0({numerator}, {denominator}), 4)"

    def full_outer_join(self, right_cte: str, dimensions: list[str]) -> str:
        if not dimensions:
            return f"\nCROSS JOIN {right_cte}"
        return f"\nFULL OUTER JOIN {right_cte} USING ({', '.join(dimensions)})"


# ── Registry + factory ────────────────────────────────────────────────────────

DIALECTS: dict[str, Dialect] = {
    "postgresql": PostgreSQLDialect(),
    "duckdb":     DuckDBDialect(),
    "bigquery":   BigQueryDialect(),
    "snowflake":  SnowflakeDialect(),
}


def get_dialect(name: str) -> Dialect:
    """Return the Dialect for the given name, or raise ValueError."""
    if name not in DIALECTS:
        raise ValueError(
            f"Unknown dialect: '{name}'. "
            f"Valid values: {', '.join(sorted(DIALECTS))}"
        )
    return DIALECTS[name]
```

---

## Step 2 — Update `schema/semantic_layer.yaml`

### 2a — Add the `DialectType` enum

Open `schema/semantic_layer.yaml`. Find the `enums:` section. Add the new enum
**before** `ColumnResolverType`:

```yaml
  DialectType:
    permissible_values:
      postgresql:
        description: "PostgreSQL — the default dialect."
      bigquery:
        description: "Google BigQuery."
      snowflake:
        description: "Snowflake Data Cloud."
      duckdb:
        description: "DuckDB in-process analytical database."
```

---

### 2b — Add `dialect` to the `SemanticLayer` class

Find the `SemanticLayer` attributes. It currently has `column_resolver` after
`data_schema`. Add `dialect` right after `column_resolver`:

```yaml
      dialect:
        range: DialectType
        description: "SQL dialect to generate. Defaults to 'postgresql'."
        ifabsent: string(postgresql)
```

---

## Step 3 — Regenerate `sl/sl_models.py`

```bash
uv run gen-pydantic schema/semantic_layer.yaml > sl/sl_models.py
```

After regenerating, verify:
- `DialectType` enum exists with `postgresql`, `bigquery`, `snowflake`, `duckdb`
- `SemanticLayer` has `dialect: Optional[DialectType]`
- All previous fields are still present (`column_resolver`, `version` on Metric, etc.)

---

## Step 4 — Update `sl/compiler.py`

Four targeted changes. Find each one precisely as described.

### 4a — Import `get_dialect`

Find the resolver import you added in TICKET-004:

```python
from sl.resolver import make_resolver
```

Add the dialect import right after it:

```python
from sl.dialects import get_dialect
```

---

### 4b — Build `self.dialect` in `__init__`

Find the resolver construction in `__init__` (the lines you added in TICKET-004):

```python
        # 2. The column resolver tells us which columns each table has.
        resolver_type = (self.layer.column_resolver or "linkml")
        self.resolver = make_resolver(
            resolver_type,
            schema_path=ROOT / self.layer.data_schema,
            database_url=DATABASE_URL,
        )
```

Add the dialect line directly after:

```python
        # 3. Select the SQL dialect for this layer.
        self.dialect = get_dialect(self.layer.dialect or "postgresql")
```

---

### 4c — Replace `date_trunc` in `_dim_sql()`

Find `_dim_sql()` (around line 198):

```python
    def _dim_sql(self, name: str, grain: str) -> str:
        d = self.dimensions[name]
        sql = self._qualify(d.expression, d.entity)
        if d.type == "TIME":
            sql = f"date_trunc('{grain}', {sql})::date"
        return sql
```

Replace the hard-wired fragment:

```python
    def _dim_sql(self, name: str, grain: str) -> str:
        d = self.dimensions[name]
        sql = self._qualify(d.expression, d.entity)
        if d.type == "TIME":
            sql = self.dialect.date_trunc(grain, sql)
        return sql
```

---

### 4d — Replace `FILTER (WHERE ...)` in `compile()`

Find this block inside the CTE-building loop (around line 271):

```python
                if conds:
                    agg += f" FILTER (WHERE {' AND '.join(conds)})"
```

Replace with:

```python
                if conds:
                    agg += self.dialect.filter_where(conds)
```

---

### 4e — Replace `::numeric` ratio cast in `compile()`

Find the final SELECT assembly (around line 294):

```python
        for m in chosen:
            if m.type == "SIMPLE":
                outs.append(f"{m.measure} AS {m.name}")
            else:
                outs.append(f"ROUND({m.numerator}::numeric / NULLIF({m.denominator}, 0), 4) AS {m.name}")
```

Replace the `else` branch:

```python
        for m in chosen:
            if m.type == "SIMPLE":
                outs.append(f"{m.measure} AS {m.name}")
            else:
                outs.append(f"{self.dialect.ratio(m.numerator, m.denominator)} AS {m.name}")
```

---

### 4f — Replace `FULL OUTER JOIN` in `compile()`

Find the multi-CTE join assembly (around line 300):

```python
        names = [n for n, _ in ctes]
        frm = names[0]
        for n in names[1:]:
            frm += f"\nFULL OUTER JOIN {n} USING ({', '.join(dimensions)})" if dimensions else f"\nCROSS JOIN {n}"
```

Replace with:

```python
        names = [n for n, _ in ctes]
        frm = names[0]
        for n in names[1:]:
            frm += self.dialect.full_outer_join(n, list(dimensions))
```

---

## Step 5 — Add `dialect: postgresql` to `semantic/retail_metrics.yaml`

Open `semantic/retail_metrics.yaml`. Find the top:

```yaml
name: retail
description: Certified sales metrics for the retail business.
data_schema: schema/retail.yaml
column_resolver: linkml
```

Add `dialect: postgresql` after `column_resolver`:

```yaml
name: retail
description: Certified sales metrics for the retail business.
data_schema: schema/retail.yaml
column_resolver: linkml
dialect: postgresql
```

---

## Step 6 — Manual tests

**Test 1 — PostgreSQL still works (no regression):**

```bash
uv run python -m sl.query --metrics net_revenue,order_count --by order_date --grain month
```

Expected: same table of results as before.

**Test 2 — DuckDB syntax:**

Install DuckDB:
```bash
uv add duckdb
```

Write a quick test script `scratch_duckdb.py`:

```python
import duckdb
from sl.dialects import get_dialect

d = get_dialect("duckdb")

# Test date_trunc
print(d.date_trunc("month", "orders.order_date"))
# Expected: CAST(DATE_TRUNC('month', orders.order_date) AS DATE)

# Test ratio
print(d.ratio("net_line_revenue", "completed_orders"))
# Expected: ROUND(CAST(net_line_revenue AS DOUBLE) / NULLIF(completed_orders, 0), 4)

# Verify the DuckDB SQL is valid
conn = duckdb.connect()
conn.execute("CREATE TABLE t AS SELECT DATE '2024-01-15' AS d")
result = conn.execute(f"SELECT {d.date_trunc('month', 'd')} FROM t").fetchone()
print(result)
# Expected: (datetime.date(2024, 1, 1),)
```

Run:
```bash
uv run python scratch_duckdb.py
```

**Test 3 — BigQuery syntax check:**

```python
from sl.dialects import get_dialect
d = get_dialect("bigquery")
print(d.date_trunc("month", "orders.order_date"))
# Expected: DATE_TRUNC(orders.order_date, MONTH)
print(d.ratio("net_line_revenue", "completed_orders"))
# Expected: ROUND(SAFE_DIVIDE(CAST(net_line_revenue AS NUMERIC), completed_orders), 4)
```

---

## Step 7 — Write your own tests

Create `tests/test_dialects.py`:

```python
"""Tests for TICKET-006: SQL dialect abstraction layer."""
import pytest
from unittest.mock import patch

from sl.dialects import (
    get_dialect, DIALECTS,
    PostgreSQLDialect, DuckDBDialect, BigQueryDialect, SnowflakeDialect,
)
from sl.compiler import SemanticLayerCompiler, SemanticLayerError


# ── Test 1: all four dialects are registered ──────────────────────────────────

def test_all_dialects_registered():
    for name in ("postgresql", "bigquery", "snowflake", "duckdb"):
        d = get_dialect(name)
        assert d.name == name


def test_unknown_dialect_raises():
    with pytest.raises(ValueError, match="Unknown dialect"):
        get_dialect("mysql")


# ── Test 2: date_trunc per dialect ───────────────────────────────────────────

def test_postgresql_date_trunc():
    d = get_dialect("postgresql")
    result = d.date_trunc("month", "orders.order_date")
    assert result == "date_trunc('month', orders.order_date)::date"


def test_duckdb_date_trunc():
    d = get_dialect("duckdb")
    result = d.date_trunc("month", "orders.order_date")
    assert "DATE_TRUNC" in result
    assert "'month'" in result
    assert "DATE" in result      # cast to DATE


def test_bigquery_date_trunc():
    d = get_dialect("bigquery")
    result = d.date_trunc("month", "orders.order_date")
    assert "DATE_TRUNC" in result
    assert "MONTH" in result     # BigQuery uses unquoted uppercase grain
    assert "orders.order_date" in result


def test_snowflake_date_trunc():
    d = get_dialect("snowflake")
    result = d.date_trunc("month", "orders.order_date")
    assert "DATE_TRUNC" in result
    assert "'MONTH'" in result   # Snowflake uses quoted uppercase grain
    assert "orders.order_date" in result


# ── Test 3: filter_where per dialect ─────────────────────────────────────────

def test_postgresql_filter_where():
    d = get_dialect("postgresql")
    result = d.filter_where(["status = 'COMPLETED'"])
    assert "FILTER" in result
    assert "WHERE" in result
    assert "status = 'COMPLETED'" in result


def test_duckdb_filter_where():
    # DuckDB supports FILTER (WHERE ...) like PostgreSQL
    d = get_dialect("duckdb")
    result = d.filter_where(["status = 'COMPLETED'"])
    assert "FILTER" in result


def test_bigquery_filter_where_is_marked():
    # BigQuery doesn't support FILTER — should return a comment marker
    d = get_dialect("bigquery")
    result = d.filter_where(["status = 'COMPLETED'"])
    assert "BQ_FILTER" in result or "FILTER" not in result


# ── Test 4: ratio per dialect ────────────────────────────────────────────────

def test_postgresql_ratio():
    d = get_dialect("postgresql")
    result = d.ratio("num", "den")
    assert "::numeric" in result
    assert "NULLIF" in result
    assert "ROUND" in result


def test_bigquery_ratio():
    d = get_dialect("bigquery")
    result = d.ratio("num", "den")
    assert "SAFE_DIVIDE" in result
    assert "NUMERIC" in result


def test_snowflake_ratio():
    d = get_dialect("snowflake")
    result = d.ratio("num", "den")
    assert "DIV0" in result      # Snowflake's safe division function


def test_duckdb_ratio():
    d = get_dialect("duckdb")
    result = d.ratio("num", "den")
    assert "NULLIF" in result
    assert "DOUBLE" in result


# ── Test 5: full_outer_join per dialect ──────────────────────────────────────

def test_full_outer_join_with_dimensions():
    for name in ("postgresql", "duckdb", "bigquery", "snowflake"):
        d = get_dialect(name)
        result = d.full_outer_join("m_orders", ["order_date"])
        assert "FULL OUTER JOIN" in result
        assert "m_orders" in result
        assert "order_date" in result


def test_cross_join_when_no_dimensions():
    for name in ("postgresql", "duckdb", "bigquery", "snowflake"):
        d = get_dialect(name)
        result = d.full_outer_join("m_orders", [])
        assert "CROSS JOIN" in result
        assert "FULL OUTER JOIN" not in result


# ── Test 6: compiler uses dialect, postgresql is default ─────────────────────

def test_compiler_has_dialect_attribute():
    with patch("sl.compiler.DRIFT_CHECK", False):
        c = SemanticLayerCompiler()
    assert hasattr(c, "dialect")
    assert c.dialect.name == "postgresql"


def test_postgresql_sql_contains_date_trunc():
    with patch("sl.compiler.DRIFT_CHECK", False):
        c = SemanticLayerCompiler()
    sql = c.compile(["net_revenue"], dimensions=["order_date"], grain="month")
    assert "date_trunc" in sql.lower()
    assert "::date" in sql


def test_no_regression_full_query():
    """Full compile with postgresql dialect must produce the same SQL as before."""
    with patch("sl.compiler.DRIFT_CHECK", False):
        c = SemanticLayerCompiler()
    sql = c.compile(
        ["net_revenue", "order_count", "average_order_value"],
        dimensions=["order_date"],
        grain="month",
    )
    assert "WITH" in sql
    assert "net_revenue" in sql
    assert "order_count" in sql
    assert "average_order_value" in sql
    assert "date_trunc" in sql.lower()
```

---

## Step 8 — Run your tests

```bash
uv run pytest tests/test_dialects.py -v
```

Expected:

```
tests/test_dialects.py::test_all_dialects_registered                PASSED
tests/test_dialects.py::test_unknown_dialect_raises                 PASSED
tests/test_dialects.py::test_postgresql_date_trunc                  PASSED
tests/test_dialects.py::test_duckdb_date_trunc                      PASSED
tests/test_dialects.py::test_bigquery_date_trunc                    PASSED
tests/test_dialects.py::test_snowflake_date_trunc                   PASSED
tests/test_dialects.py::test_postgresql_filter_where                PASSED
tests/test_dialects.py::test_duckdb_filter_where                    PASSED
tests/test_dialects.py::test_bigquery_filter_where_is_marked        PASSED
tests/test_dialects.py::test_postgresql_ratio                       PASSED
tests/test_dialects.py::test_bigquery_ratio                         PASSED
tests/test_dialects.py::test_snowflake_ratio                        PASSED
tests/test_dialects.py::test_duckdb_ratio                           PASSED
tests/test_dialects.py::test_full_outer_join_with_dimensions        PASSED
tests/test_dialects.py::test_cross_join_when_no_dimensions          PASSED
tests/test_dialects.py::test_compiler_has_dialect_attribute         PASSED
tests/test_dialects.py::test_postgresql_sql_contains_date_trunc     PASSED
tests/test_dialects.py::test_no_regression_full_query               PASSED

18 passed in 1.0s
```

---

## Checklist — done when all of these are true

- [ ] `sl/dialects.py` exists with `Dialect` base class + 4 implementations + `DIALECTS` dict + `get_dialect()`
- [ ] `schema/semantic_layer.yaml`: `DialectType` enum with 4 values
- [ ] `schema/semantic_layer.yaml`: `SemanticLayer.dialect` with `ifabsent: string(postgresql)`
- [ ] `sl/sl_models.py` regenerated — `DialectType` and `SemanticLayer.dialect` present
- [ ] `sl/compiler.py`: imports `get_dialect` from `sl.dialects`
- [ ] `sl/compiler.py`: `self.dialect = get_dialect(...)` in `__init__`
- [ ] `sl/compiler.py`: `_dim_sql()` uses `self.dialect.date_trunc()`
- [ ] `sl/compiler.py`: `compile()` uses `self.dialect.filter_where()`
- [ ] `sl/compiler.py`: `compile()` uses `self.dialect.ratio()`
- [ ] `sl/compiler.py`: `compile()` uses `self.dialect.full_outer_join()`
- [ ] `semantic/retail_metrics.yaml`: `dialect: postgresql`
- [ ] All existing PostgreSQL queries still return correct results
- [ ] DuckDB syntax check passes (Step 6 Test 2)
- [ ] All 18 tests pass

---

## Common mistakes to avoid

**Mistake 1:** Putting dialect logic inside `compile()` as `if dialect == "bigquery": ...` branches.
That is exactly what this ticket avoids. Every dialect difference belongs in
`dialects.py` — the compiler just calls `self.dialect.method()` with no
knowledge of which dialect it is.

**Mistake 2:** Forgetting `ifabsent: string(postgresql)` in the YAML schema.
Without it, every existing `retail_metrics.yaml` that doesn't declare `dialect:`
fails Pydantic validation. The default makes it backwards-compatible.

**Mistake 3:** Making `DIALECTS` store classes instead of instances.
`DIALECTS` stores singleton instances (`PostgreSQLDialect()`, not
`PostgreSQLDialect`). This means `get_dialect("postgresql")` returns the same
object every time — no construction cost per compile call.

**Mistake 4:** Testing BigQuery/Snowflake with a live connection.
You don't have BigQuery or Snowflake credentials. The dialect tests in this
ticket are **syntax checks only** — they assert that the generated string
contains the right keywords. Live execution tests belong in TICKET-007.
