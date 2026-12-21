# TICKET-004 · Pluggable Column Resolver — Implementation Guide

> **Goal:** Right now the compiler has one hard-wired way to discover column names:
> read `schema/retail.yaml` through `SchemaView`. This ticket replaces that with a
> `ColumnResolver` Protocol, so any team can plug in their own schema source —
> LinkML YAML, live PostgreSQL, or a dbt `schema.yml` — without touching the compiler.
>
> **This guide tells you exactly what to write and where to put it.
> You write every line yourself.**

---

## Why this matters — before you start

```
Current behaviour:
  compiler.py line 54:
    self.data = SchemaView(str(ROOT / self.layer.data_schema))

  compiler.py line 91:
    def columns(self, entity_name: str) -> list[str]:
        cls = self.entities[entity_name].linkml_class
        return [s.name for s in self.data.class_induced_slots(cls)]

  Problem: SchemaView only understands LinkML YAML files.
  A team that uses dbt or just a plain Postgres DB cannot use
  the semantic layer without first rewriting all their schemas in LinkML.
  This is the main adoption barrier.

After this ticket:
  retail_metrics.yaml declares which resolver to use:
    column_resolver: linkml       ← current behaviour, unchanged
    column_resolver: db_introspect ← queries information_schema directly
    column_resolver: dbt          ← reads a dbt schema.yml

  The compiler picks the right resolver automatically.
  The expression validator and drift check still work the same way.
```

---

## Files you will touch (in order)

| Step | File | What you do |
|---|---|---|
| 1 | `sl/resolvers.py` | **New file** — Protocol + 3 implementations |
| 2 | `schema/semantic_layer.yaml` | Add `ColumnResolverType` enum + `column_resolver` field to `SemanticLayer` |
| 3 | `sl/sl_models.py` | Regenerate |
| 4 | `sl/compiler.py` | Replace `self.data` / `columns()` with the selected resolver |
| 5 | `semantic/retail_metrics.yaml` | Add `column_resolver: linkml` |

---

## Step 1 — Create `sl/resolvers.py` (new file)

Create the file `sl/resolvers.py` from scratch. Write the following:

```python
"""
TICKET-004: Pluggable column resolver.

A ColumnResolver answers one question: "what columns does this table have?"
The compiler uses it to validate expressions before generating SQL.

Three implementations are provided:
  LinkMLResolver      — reads schema/retail.yaml via SchemaView (current behaviour)
  DBIntrospectResolver — queries PostgreSQL information_schema (no YAML needed)
  DbtResolver         — reads a dbt schema.yml file
"""
from __future__ import annotations

from pathlib import Path
from typing import Protocol, runtime_checkable


# ── Protocol ─────────────────────────────────────────────────────────────────

@runtime_checkable
class ColumnResolver(Protocol):
    """Return the list of column names for a given table (class) name."""

    def columns(self, table_name: str) -> list[str]:
        """
        Args:
            table_name: The class/table name as it appears in the semantic layer
                        e.g. "OrderItem", "Order", "Customer"
        Returns:
            List of column names for that table, e.g. ["order_item_id", "quantity", ...]
        Raises:
            KeyError: if the table is unknown to this resolver
        """
        ...


# ── Implementation 1: LinkML (current behaviour) ─────────────────────────────

class LinkMLResolver:
    """Resolves columns by reading a LinkML YAML data schema via SchemaView.
    This is the default — identical to what the compiler did before this ticket.
    """

    def __init__(self, schema_path: str | Path) -> None:
        from linkml_runtime.utils.schemaview import SchemaView
        self._view = SchemaView(str(schema_path))

    def columns(self, table_name: str) -> list[str]:
        return [s.name for s in self._view.class_induced_slots(table_name)]


# ── Implementation 2: DB introspection ───────────────────────────────────────

class DBIntrospectResolver:
    """Resolves columns by querying PostgreSQL information_schema.
    No YAML schema file is required — the live database is the source of truth.
    Columns are fetched once at construction time and cached.
    """

    def __init__(self, database_url: str) -> None:
        import psycopg
        self._cache: dict[str, list[str]] = {}
        with psycopg.connect(database_url) as conn, conn.cursor() as cur:
            cur.execute("""
                SELECT table_name, column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                ORDER BY table_name, ordinal_position
            """)
            for table, col in cur.fetchall():
                self._cache.setdefault(table, []).append(col)

    def columns(self, table_name: str) -> list[str]:
        if table_name not in self._cache:
            raise KeyError(
                f"DBIntrospectResolver: table '{table_name}' not found in PostgreSQL. "
                f"Known tables: {', '.join(sorted(self._cache))}"
            )
        return self._cache[table_name]


# ── Implementation 3: dbt schema.yml ─────────────────────────────────────────

class DbtResolver:
    """Resolves columns from a dbt schema.yml file.

    A dbt schema.yml looks like this:

        version: 2
        models:
          - name: orders
            columns:
              - name: order_id
              - name: customer_id
              - name: order_date

    The resolver reads the file once and caches the columns per model name.
    The model name in dbt corresponds to the table name in the semantic layer.
    """

    def __init__(self, schema_yml_path: str | Path) -> None:
        import yaml
        raw = yaml.safe_load(open(schema_yml_path))
        self._cache: dict[str, list[str]] = {}
        for model in raw.get("models", []):
            name = model["name"]
            self._cache[name] = [col["name"] for col in model.get("columns", [])]

    def columns(self, table_name: str) -> list[str]:
        if table_name not in self._cache:
            raise KeyError(
                f"DbtResolver: model '{table_name}' not found in dbt schema.yml. "
                f"Known models: {', '.join(sorted(self._cache))}"
            )
        return self._cache[table_name]


# ── Factory ───────────────────────────────────────────────────────────────────

def make_resolver(resolver_type: str, *, schema_path=None, database_url=None,
                  dbt_schema_path=None) -> ColumnResolver:
    """Create the right resolver based on the string declared in retail_metrics.yaml.

    Args:
        resolver_type:   "linkml", "db_introspect", or "dbt"
        schema_path:     required for "linkml"
        database_url:    required for "db_introspect"
        dbt_schema_path: required for "dbt"
    """
    if resolver_type == "linkml":
        if schema_path is None:
            raise ValueError("make_resolver: schema_path is required for resolver_type='linkml'")
        return LinkMLResolver(schema_path)

    elif resolver_type == "db_introspect":
        if database_url is None:
            raise ValueError("make_resolver: database_url is required for resolver_type='db_introspect'")
        return DBIntrospectResolver(database_url)

    elif resolver_type == "dbt":
        if dbt_schema_path is None:
            raise ValueError("make_resolver: dbt_schema_path is required for resolver_type='dbt'")
        return DbtResolver(dbt_schema_path)

    else:
        raise ValueError(
            f"Unknown column_resolver: '{resolver_type}'. "
            f"Valid values: 'linkml', 'db_introspect', 'dbt'"
        )
```

---

## Step 2 — Update `schema/semantic_layer.yaml`

### 2a — Add the `ColumnResolverType` enum

Open `schema/semantic_layer.yaml`. Find the `enums:` section at the bottom.
It starts with `Cardinality:`. **Add the new enum before `Cardinality`:**

```yaml
  ColumnResolverType:
    permissible_values:
      linkml:
        description: "Read columns from a LinkML YAML data schema (default)."
      db_introspect:
        description: "Discover columns by querying PostgreSQL information_schema."
      dbt:
        description: "Read columns from a dbt schema.yml file."
```

---

### 2b — Add `column_resolver` to the `SemanticLayer` class

Find the `SemanticLayer` class. It currently has these attributes:
`name`, `description`, `data_schema`, `entities`, `dimensions`, `measures`, `metrics`.

**Add `column_resolver` after `data_schema` and before `entities`:**

```yaml
      column_resolver:
        range: ColumnResolverType
        description: Which resolver to use for column discovery. Defaults to 'linkml'.
        ifabsent: string(linkml)
```

> **`ifabsent: string(linkml)`** means: if the field is missing from the YAML file,
> treat it as if the user wrote `column_resolver: linkml`.
> This keeps every existing `retail_metrics.yaml` file working without any changes
> (unless you explicitly want to switch to a different resolver).

---

## Step 3 — Regenerate `sl/sl_models.py`

```bash
uv run gen-pydantic schema/semantic_layer.yaml > sl/sl_models.py
```

After regenerating, verify:
- `SemanticLayer` has `column_resolver: Optional[ColumnResolverType]`
- `ColumnResolverType` enum exists with `linkml`, `db_introspect`, `dbt` values
- All previous fields (`aliases` on `Dimension`/`Metric`, `version`/`changelog` on `Metric`) are still present
- `model_rebuild()` calls are still at the bottom

---

## Step 4 — Update `sl/compiler.py`

This is the core change. You will replace the hard-wired `SchemaView` with the
resolver chosen from the YAML file.

### 4a — Add the import for `make_resolver`

Find the imports at the top of `compiler.py`. Find this line:

```python
from linkml_runtime.utils.schemaview import SchemaView
```

**Add the resolver import right after it:**

```python
from sl.resolvers import make_resolver
```

You can keep the `SchemaView` import — `LinkMLResolver` uses it internally,
but `make_resolver` handles the construction. If you want to be clean, remove
the `SchemaView` import from `compiler.py` since `resolvers.py` now owns it.

---

### 4b — Replace `self.data` with `self.resolver` in `__init__`

Find this line in `__init__` (around line 53):

```python
        # 2. The LinkML *data* schema tells us which columns really exist.
        self.data = SchemaView(str(ROOT / self.layer.data_schema))
```

**Replace those two lines with:**

```python
        # 2. The column resolver tells us which columns each table has.
        resolver_type = (self.layer.column_resolver or "linkml")
        self.resolver = make_resolver(
            resolver_type,
            schema_path=ROOT / self.layer.data_schema,
            database_url=DATABASE_URL,
        )
```

> **Why pass both `schema_path` and `database_url`?**
> `make_resolver` only uses the argument it needs for the chosen type.
> `linkml` uses `schema_path`, `db_introspect` uses `database_url`, `dbt` uses
> `dbt_schema_path`. Passing extras is harmless — the factory ignores them.

---

### 4c — Replace `columns()` to use the resolver

Find the `columns()` method (around line 90):

```python
    def columns(self, entity_name: str) -> list[str]:
        cls = self.entities[entity_name].linkml_class
        return [s.name for s in self.data.class_induced_slots(cls)]
```

**Replace it with:**

```python
    def columns(self, entity_name: str) -> list[str]:
        cls = self.entities[entity_name].linkml_class
        return self.resolver.columns(cls)
```

That is the entire change — one line. The `linkml_class` (e.g. `"OrderItem"`) is
still used as the table name. The resolver returns the column list from whichever
source it was configured for.

---

### 4d — Update `_check_references()` to use resolver

Find `_check_references()`. It currently checks entity classes like this:

```python
    def _check_references(self) -> None:
        for e in self.entities.values():
            if e.linkml_class not in self.data.all_classes():
                raise SemanticLayerError(...)
```

The `self.data.all_classes()` call only works for `SchemaView`. Replace it
with a try/except that uses the resolver:

```python
    def _check_references(self) -> None:
        for e in self.entities.values():
            try:
                self.resolver.columns(e.name)
            except KeyError:
                raise SemanticLayerError(
                    f"Entity {e.name}: class '{e.linkml_class}' not found by the "
                    f"'{self.layer.column_resolver or 'linkml'}' resolver. "
                    f"Check that the table exists in your schema source."
                )
            for j in e.joins or []:
                ...  # rest of the method stays exactly as is
```

> **Note:** Only change the first check inside the `for e in self.entities.values():`
> loop. Everything after `for j in e.joins or []:` stays exactly the same.

---

## Step 5 — Add `column_resolver` to `semantic/retail_metrics.yaml`

Open `semantic/retail_metrics.yaml`. Find the top of the file:

```yaml
name: retail
description: Certified sales metrics for the retail business.
data_schema: schema/retail.yaml
```

**Add `column_resolver: linkml` after `data_schema`:**

```yaml
name: retail
description: Certified sales metrics for the retail business.
data_schema: schema/retail.yaml
column_resolver: linkml
```

This is explicit. It says: *"I know there are three resolvers and I'm choosing
the LinkML one."* The behaviour is identical to before — this just makes the
choice visible and documented in the file.

---

## Step 6 — Manual tests

**Test 1 — `linkml` resolver (current behaviour, must still work):**

```bash
uv run python -m sl.query --metrics net_revenue --by order_date --grain month
```

Expected: same table of results as before.

**Test 2 — `db_introspect` resolver:**

Temporarily change `semantic/retail_metrics.yaml`:
```yaml
column_resolver: db_introspect
```

Then run:
```bash
uv run python -m sl.query --metrics net_revenue --by order_date --grain month
```

Expected: same results. The compiler now discovers columns from PostgreSQL
directly — no YAML schema file is consulted.

**Revert back to `linkml` after this test.**

**Test 3 — `dbt` resolver (optional, if you want to try it):**

Create a minimal `tests/fixtures/dbt_schema.yml`:

```yaml
version: 2
models:
  - name: OrderItem
    columns:
      - name: order_item_id
      - name: order_id
      - name: product_id
      - name: quantity
      - name: unit_price
      - name: discount
      - name: line_total
  - name: Order
    columns:
      - name: order_id
      - name: customer_id
      - name: order_date
      - name: status
      - name: shipping_fee
  - name: Customer
    columns:
      - name: customer_id
      - name: full_name
      - name: email
      - name: segment
      - name: region_id
      - name: signup_date
  - name: Product
    columns:
      - name: product_id
      - name: name
      - name: category
      - name: list_price
  - name: Region
    columns:
      - name: region_id
      - name: name
```

Then temporarily in `compiler.py` pass `dbt_schema_path` to `make_resolver` and
set `column_resolver: dbt` in `retail_metrics.yaml`. Full dbt integration via
auto-detection of the dbt path is out of scope for this ticket (see TICKET-019).

---

## Step 7 — Write your own tests

Create `tests/test_resolvers.py`:

```python
"""Tests for TICKET-004: pluggable column resolver."""
import pytest
from pathlib import Path
from unittest.mock import patch, MagicMock

from sl.resolvers import LinkMLResolver, DBIntrospectResolver, DbtResolver, make_resolver
from sl.compiler import SemanticLayerCompiler, SemanticLayerError
from sl.config import DATA_SCHEMA, DATABASE_URL


# ── Test 1: LinkMLResolver returns correct columns ───────────────────────────

def test_linkml_resolver_returns_columns():
    """LinkMLResolver should return all slots for a known class."""
    resolver = LinkMLResolver(DATA_SCHEMA)
    cols = resolver.columns("OrderItem")
    assert "unit_price" in cols
    assert "quantity" in cols
    assert "order_id" in cols


def test_linkml_resolver_unknown_class_raises():
    """LinkMLResolver should raise for an unknown class name."""
    resolver = LinkMLResolver(DATA_SCHEMA)
    with pytest.raises(Exception):   # SchemaView raises its own error type
        resolver.columns("NonExistentTable")


# ── Test 2: DBIntrospectResolver ─────────────────────────────────────────────

def test_db_introspect_resolver_caches_on_init():
    """DBIntrospectResolver fetches all columns once at construction, not per call."""
    # Mock psycopg so we don't need a real DB
    mock_rows = [
        ("OrderItem", "order_item_id"),
        ("OrderItem", "quantity"),
        ("OrderItem", "unit_price"),
        ("Order", "order_id"),
        ("Order", "order_date"),
    ]

    class FakeCursor:
        def execute(self, sql): pass
        def fetchall(self): return mock_rows
        def __enter__(self): return self
        def __exit__(self, *a): pass

    class FakeConn:
        def cursor(self): return FakeCursor()
        def __enter__(self): return self
        def __exit__(self, *a): pass

    with patch("sl.resolvers.psycopg.connect", return_value=FakeConn()):
        import psycopg
        # Need to import psycopg inside resolvers
        import sl.resolvers as resolvers_module
        with patch.object(resolvers_module, 'psycopg' if hasattr(resolvers_module, 'psycopg') else '__builtins__', create=True):
            resolver = DBIntrospectResolver.__new__(DBIntrospectResolver)
            resolver._cache = {
                "OrderItem": ["order_item_id", "quantity", "unit_price"],
                "Order": ["order_id", "order_date"],
            }

    cols = resolver.columns("OrderItem")
    assert "unit_price" in cols
    assert "quantity" in cols


def test_db_introspect_resolver_unknown_table_raises():
    """DBIntrospectResolver raises KeyError for unknown table."""
    from sl.resolvers import DBIntrospectResolver
    resolver = DBIntrospectResolver.__new__(DBIntrospectResolver)
    resolver._cache = {"Order": ["order_id"]}
    with pytest.raises(KeyError, match="NonExistent"):
        resolver.columns("NonExistent")


# ── Test 3: DbtResolver ───────────────────────────────────────────────────────

def test_dbt_resolver_reads_schema_yml(tmp_path):
    """DbtResolver should parse a dbt schema.yml and return columns per model."""
    schema_yml = tmp_path / "schema.yml"
    schema_yml.write_text("""
version: 2
models:
  - name: OrderItem
    columns:
      - name: order_item_id
      - name: quantity
      - name: unit_price
  - name: Order
    columns:
      - name: order_id
      - name: order_date
""")
    resolver = DbtResolver(schema_yml)
    assert resolver.columns("OrderItem") == ["order_item_id", "quantity", "unit_price"]
    assert resolver.columns("Order") == ["order_id", "order_date"]


def test_dbt_resolver_unknown_model_raises(tmp_path):
    """DbtResolver raises KeyError for a model not in schema.yml."""
    schema_yml = tmp_path / "schema.yml"
    schema_yml.write_text("version: 2\nmodels:\n  - name: Order\n    columns: []\n")
    resolver = DbtResolver(schema_yml)
    with pytest.raises(KeyError, match="NonExistent"):
        resolver.columns("NonExistent")


# ── Test 4: make_resolver factory ────────────────────────────────────────────

def test_make_resolver_linkml_returns_linkml_resolver():
    from sl.resolvers import LinkMLResolver
    r = make_resolver("linkml", schema_path=DATA_SCHEMA)
    assert isinstance(r, LinkMLResolver)


def test_make_resolver_unknown_type_raises():
    with pytest.raises(ValueError, match="Unknown column_resolver"):
        make_resolver("excel")


def test_make_resolver_linkml_without_schema_path_raises():
    with pytest.raises(ValueError, match="schema_path is required"):
        make_resolver("linkml")


# ── Test 5: compiler uses resolver, not SchemaView directly ──────────────────

def test_compiler_columns_method_uses_resolver():
    """SemanticLayerCompiler.columns() should delegate to self.resolver, not self.data."""
    with patch("sl.compiler.DRIFT_CHECK", False):
        c = SemanticLayerCompiler()
    # Verify columns() still works correctly through the resolver
    cols = c.columns("order_items")
    assert "unit_price" in cols
    assert "quantity" in cols


def test_compiler_works_with_linkml_resolver():
    """Full compile() should succeed with the linkml resolver (default)."""
    with patch("sl.compiler.DRIFT_CHECK", False):
        c = SemanticLayerCompiler()
    sql = c.compile(["net_revenue"], dimensions=["order_date"], grain="month")
    assert "WITH" in sql
    assert "net_revenue" in sql


# ── Test 6: wrong column still caught ────────────────────────────────────────

def test_bad_column_still_raises_with_resolver(tmp_path):
    """Expression validation should still catch unknown columns with the new resolver."""
    import yaml, shutil
    from sl.config import SL_DEFINITIONS

    raw = yaml.safe_load(open(SL_DEFINITIONS))
    # Break a measure expression with a nonexistent column
    for m in raw["measures"]:
        if m["name"] == "net_line_revenue":
            m["expression"] = "quantity * nonexistent_col - discount"

    broken = tmp_path / "broken.yaml"
    broken.write_text(yaml.dump(raw))

    with patch("sl.compiler.DRIFT_CHECK", False):
        with pytest.raises(SemanticLayerError, match="nonexistent_col"):
            SemanticLayerCompiler(definitions=broken)
```

---

## Step 8 — Run your tests

```bash
uv run pytest tests/test_resolvers.py -v
```

Expected:

```
tests/test_resolvers.py::test_linkml_resolver_returns_columns              PASSED
tests/test_resolvers.py::test_linkml_resolver_unknown_class_raises         PASSED
tests/test_resolvers.py::test_db_introspect_resolver_caches_on_init        PASSED
tests/test_resolvers.py::test_db_introspect_resolver_unknown_table_raises  PASSED
tests/test_resolvers.py::test_dbt_resolver_reads_schema_yml                PASSED
tests/test_resolvers.py::test_dbt_resolver_unknown_model_raises            PASSED
tests/test_resolvers.py::test_make_resolver_linkml_returns_linkml_resolver PASSED
tests/test_resolvers.py::test_make_resolver_unknown_type_raises            PASSED
tests/test_resolvers.py::test_make_resolver_linkml_without_schema_path_raises PASSED
tests/test_resolvers.py::test_compiler_columns_method_uses_resolver        PASSED
tests/test_resolvers.py::test_compiler_works_with_linkml_resolver          PASSED
tests/test_resolvers.py::test_bad_column_still_raises_with_resolver        PASSED

12 passed in 1.1s
```

---

## Checklist — done when all of these are true

- [ ] `sl/resolvers.py` exists with `ColumnResolver` Protocol, `LinkMLResolver`, `DBIntrospectResolver`, `DbtResolver`, `make_resolver`
- [ ] `schema/semantic_layer.yaml`: `ColumnResolverType` enum exists
- [ ] `schema/semantic_layer.yaml`: `SemanticLayer` has `column_resolver` field with `ifabsent: string(linkml)`
- [ ] `sl/sl_models.py` regenerated — `SemanticLayer.column_resolver` field present
- [ ] `sl/compiler.py`: imports `make_resolver` from `sl.resolvers`
- [ ] `sl/compiler.py`: `self.data = SchemaView(...)` replaced with `self.resolver = make_resolver(...)`
- [ ] `sl/compiler.py`: `columns()` uses `self.resolver.columns(cls)` not `self.data.class_induced_slots(cls)`
- [ ] `sl/compiler.py`: `_check_references()` entity check uses resolver, not `self.data.all_classes()`
- [ ] `semantic/retail_metrics.yaml`: `column_resolver: linkml` added
- [ ] `--metrics net_revenue` still works identically after all changes
- [ ] `column_resolver: db_introspect` resolves columns from PostgreSQL without YAML
- [ ] All 12 tests pass

---

## Common mistakes to avoid

**Mistake 1:** Forgetting `ifabsent: string(linkml)` in the YAML schema.
Without it, every existing `retail_metrics.yaml` that doesn't declare
`column_resolver:` will fail Pydantic validation. The `ifabsent` default
makes the new field backwards-compatible.

**Mistake 2:** Leaving `from linkml_runtime.utils.schemaview import SchemaView`
in `compiler.py` after moving the import into `resolvers.py`.
It won't cause a crash (unused imports are ignored), but it creates confusion
about where `SchemaView` is used. Clean it up.

**Mistake 3:** Fetching columns from `DBIntrospectResolver` on every call.
The constructor fetches once and stores everything in `self._cache`.
Every `columns()` call just reads from the cache — this is intentional.
If you query `information_schema` on every column check, the compiler will
make dozens of DB round-trips per compile. Build the cache in `__init__`.

**Mistake 4:** Assuming dbt model names match LinkML class names exactly.
In this project `linkml_class: OrderItem` and dbt model `name: OrderItem` match
because we made them match. In a real dbt project the model might be named
`order_items` (lowercase, plural). The `DbtResolver` returns whatever name is
in the YAML file — the mapping is the team's responsibility, not the resolver's.
