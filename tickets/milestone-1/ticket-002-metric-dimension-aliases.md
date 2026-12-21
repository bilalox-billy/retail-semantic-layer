# TICKET-002 · Metric and Dimension Aliases — Implementation Guide

> **Goal:** You will add an `aliases` field to `Dimension` and `Metric` so that
> callers can write `--by placed_at` or `--metrics revenue` and the compiler
> resolves those names to the canonical `order_date` / `net_revenue` before doing
> anything else.
>
> **This guide tells you exactly what to write and where to put it.
> You write every line yourself.**

---

## Why this matters — before you start

Right now every dimension and metric has exactly one name.
If a data team renames `order_date` to `placed_at`, every dashboard query that
used `--by order_date` breaks immediately with no migration path.

```
Current behaviour:
  --by placed_at
  → SemanticLayerError: Unknown dimension 'placed_at'.
    Known: order_date, order_status, customer_segment, ...
  → Every dashboard that used the old name is now broken.

After this ticket:
  retail_metrics.yaml declares:
    name: order_date
    aliases: [placed_at, date]        ← the old names, kept as aliases

  --by placed_at
  → compiler silently resolves placed_at → order_date
  → query runs, nothing breaks
```

This is called a **backwards-compatible rename** — the internal name changes
but every old name still works forever.

---

## Files you will touch (in order)

| Step | File | What you do |
|---|---|---|
| 1 | `schema/semantic_layer.yaml` | Add `aliases` slot to `Dimension` and `Metric` |
| 2 | `sl/sl_models.py` | Add `aliases` field manually (or regenerate) |
| 3 | `sl/compiler.py` | Build `self._alias_map` in `__init__`, resolve in `compile()` |
| 4 | `semantic/retail_metrics.yaml` | Add example aliases to test with |

---

## Step 1 — Add `aliases` to `schema/semantic_layer.yaml`

Open `schema/semantic_layer.yaml`.

### 1a — Add `aliases` to the `Dimension` class

Find the `Dimension` class. It currently ends like this (around line 94–96):

```yaml
      ontology_property:
        range: uriorcurie
```

**Add these lines directly after `ontology_property`:**

```yaml
      aliases:
        multivalued: true
        description: Alternative names for this dimension (e.g. old names after a rename).
        slot_uri: skos:altLabel
```

The full `Dimension` class should now look like:

```yaml
  Dimension:
    description: Something you can group or filter by.
    class_uri: sl:Dimension
    attributes:
      name:
        identifier: true
      entity:
        range: Entity
        required: true
      expression:
        description: SQL over the entity's columns (bare column names).
        required: true
      type:
        range: DimensionType
        required: true
      description:
      ontology_property:
        range: uriorcurie
      aliases:
        multivalued: true
        description: Alternative names for this dimension (e.g. old names after a rename).
        slot_uri: skos:altLabel
```

---

### 1b — Add `aliases` to the `Metric` class

Find the `Metric` class. It currently has a `synonyms` field (around line 165–167):

```yaml
      synonyms:
        multivalued: true
        slot_uri: skos:altLabel
```

> **Wait — `synonyms` already exists on `Metric`!**
> 
> `synonyms` is used by the catalog (`sl/catalog.py`) for SPARQL synonym resolution —
> it maps business words like `"revenue"` to the ontology concept.
>
> `aliases` is different: it maps programmer/API names (like `"revenue"`) to the
> canonical metric name (like `"net_revenue"`). Both can coexist.
> `synonyms` → ontology search. `aliases` → compiler name resolution.

Find the `synonyms` field in the `Metric` class and add `aliases` right after it:

```yaml
      synonyms:
        multivalued: true
        slot_uri: skos:altLabel
      aliases:
        multivalued: true
        description: Alternative API names that resolve to this metric (e.g. old names after a rename).
```

---

## Step 2 — Add `aliases` to `sl/sl_models.py`

You have two options here.

### Option A — Regenerate the file (recommended)

Run this command:

```bash
uv run gen-pydantic schema/semantic_layer.yaml > sl/sl_models.py
```

Then verify the file still has the `model_rebuild()` calls at the bottom and
the validator for `Metric.name`. The generator always produces them, so this
is just a sanity check.

---

### Option B — Edit the file by hand (if you don't want to regenerate)

Open `sl/sl_models.py`.

**Find the `Dimension` class** (around line 174). It currently ends with:

```python
    description: Optional[str] = Field(default=None, ...)
    ontology_property: Optional[str] = Field(default=None, ...)
```

**Add this line after `ontology_property`:**

```python
    aliases: Optional[list[str]] = Field(default=None, description="""Alternative names for this dimension.""", json_schema_extra = { "linkml_meta": {'domain_of': ['Dimension'], 'slot_uri': 'skos:altLabel'} })
```

**Find the `Metric` class** (around line 210). It currently has:

```python
    synonyms: Optional[list[str]] = Field(default=None, ...)
    unit: Optional[str] = Field(default=None, ...)
```

**Add `aliases` between `synonyms` and `unit`:**

```python
    aliases: Optional[list[str]] = Field(default=None, description="""Alternative API names that resolve to this metric.""", json_schema_extra = { "linkml_meta": {'domain_of': ['Metric']} })
```

---

## Step 3 — Build the alias map in `sl/compiler.py`

This is the core logic. You will make two changes: one in `__init__` and one in `compile()`.

### 3a — Build `self._alias_map` in `__init__`

Find the end of `__init__`. It currently looks like this (around lines 50–57):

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

**Add these lines right after the five `self.xxx = {...}` assignments,
before `self._check_references()`:**

```python
        # Build reverse alias maps: alias_name → canonical_name
        # So that callers can pass old names and they silently resolve.
        self._alias_map: dict[str, str] = {}
        for d in self.layer.dimensions or []:
            for alias in d.aliases or []:
                if alias in self._alias_map:
                    raise SemanticLayerError(
                        f"Dimension alias '{alias}' is already used by "
                        f"'{self._alias_map[alias]}' — aliases must be unique"
                    )
                self._alias_map[alias] = d.name
        self._metric_alias_map: dict[str, str] = {}
        for m in self.layer.metrics or []:
            for alias in m.aliases or []:
                if alias in self._metric_alias_map:
                    raise SemanticLayerError(
                        f"Metric alias '{alias}' is already used by "
                        f"'{self._metric_alias_map[alias]}' — aliases must be unique"
                    )
                self._metric_alias_map[alias] = m.name
```

After your edit, `__init__` should end like:

```python
        self.data = SchemaView(str(ROOT / self.layer.data_schema))
        self.entities = {e.name: e for e in self.layer.entities}
        self.dimensions = {d.name: d for d in self.layer.dimensions or []}
        self.measures = {m.name: m for m in self.layer.measures or []}
        self.metrics = {m.name: m for m in self.layer.metrics or []}

        # Build reverse alias maps: alias → canonical name
        self._alias_map: dict[str, str] = {}
        for d in self.layer.dimensions or []:
            for alias in d.aliases or []:
                if alias in self._alias_map:
                    raise SemanticLayerError(
                        f"Dimension alias '{alias}' is already used by "
                        f"'{self._alias_map[alias]}' — aliases must be unique"
                    )
                self._alias_map[alias] = d.name
        self._metric_alias_map: dict[str, str] = {}
        for m in self.layer.metrics or []:
            for alias in m.aliases or []:
                if alias in self._metric_alias_map:
                    raise SemanticLayerError(
                        f"Metric alias '{alias}' is already used by "
                        f"'{self._metric_alias_map[alias]}' — aliases must be unique"
                    )
                self._metric_alias_map[alias] = m.name

        self._check_references()

        if DRIFT_CHECK:
            self._check_schema_drift()
```

---

### 3b — Resolve aliases in `compile()`

Find the `compile()` method. Its signature is at around line 167:

```python
def compile(self, metrics, dimensions=(), grain="month", where=None, allow_draft=False) -> str:
    where = where or {}
    if grain not in GRAINS:
        raise SemanticLayerError(...)
    for name in list(dimensions) + list(where):
        if name not in self.dimensions:
            raise SemanticLayerError(f"Unknown dimension '{name}'...")
```

**Replace the first few lines of `compile()` so they look like this:**

```python
def compile(self, metrics, dimensions=(), grain="month", where=None, allow_draft=False) -> str:
    where = where or {}
    if grain not in GRAINS:
        raise SemanticLayerError(f"grain must be one of {sorted(GRAINS)}")

    # Resolve dimension aliases → canonical names
    dimensions = [self._alias_map.get(d, d) for d in dimensions]
    where = {self._alias_map.get(k, k): v for k, v in where.items()}

    # Resolve metric aliases → canonical names
    metrics = [self._metric_alias_map.get(m, m) for m in metrics]

    for name in list(dimensions) + list(where):
        if name not in self.dimensions:
            raise SemanticLayerError(f"Unknown dimension '{name}'. Known: {', '.join(self.dimensions)}")
    ...
```

**What changed:** Three new lines were added after the `grain` check and
before the validation loop:

```python
    # Resolve dimension aliases → canonical names
    dimensions = [self._alias_map.get(d, d) for d in dimensions]
    where = {self._alias_map.get(k, k): v for k, v in where.items()}

    # Resolve metric aliases → canonical names
    metrics = [self._metric_alias_map.get(m, m) for m in metrics]
```

The pattern `self._alias_map.get(d, d)` means:
*"look up `d` in the alias map; if not found, return `d` unchanged"*.
This means canonical names still work — they pass through untouched.

---

## Step 4 — Add example aliases to `semantic/retail_metrics.yaml`

Open `semantic/retail_metrics.yaml`. Find the `order_date` dimension:

```yaml
- { name: order_date, entity: orders, expression: order_date, type: TIME }
```

Expand it to a multi-line block and add aliases:

```yaml
- name: order_date
  entity: orders
  expression: order_date
  type: TIME
  aliases: [placed_at, date]
```

Find the `net_revenue` metric. It currently has:

```yaml
- name: net_revenue
  label: Net Revenue
  ...
  synonyms: [turnover, sales, revenue]
```

Add aliases (note: `synonyms` = ontology search words, `aliases` = API name aliases):

```yaml
- name: net_revenue
  label: Net Revenue
  ...
  synonyms: [turnover, sales, revenue]
  aliases: [revenue, total_revenue]
```

> ⚠️ **Watch out:** `revenue` appears in both `synonyms` and `aliases` for `net_revenue`.
> That is intentional and fine — they serve different purposes.
> `synonyms` feeds the catalog SPARQL query. `aliases` feeds the compiler name lookup.

---

## Step 5 — Manual test

Start PostgreSQL if it isn't running:

```bash
docker compose up -d
```

**Test 1 — alias for a dimension:**

```bash
uv run python -m sl.query --metrics net_revenue --by placed_at --grain month
```

Expected: table of net_revenue by month. Same result as `--by order_date`.

**Test 2 — alias for a metric:**

```bash
uv run python -m sl.query --metrics revenue --by order_date --grain month
```

Expected: same table. `revenue` resolved to `net_revenue`.

**Test 3 — canonical name still works:**

```bash
uv run python -m sl.query --metrics net_revenue --by order_date --grain month
```

Expected: works as before. Canonical names are unaffected.

**Test 4 — unknown name still fails with a clear error:**

```bash
uv run python -m sl.query --metrics net_revenue --by nonexistent
```

Expected:
```
SemanticLayerError: Unknown dimension 'nonexistent'. Known: order_date, order_status, ...
```

---

## Step 6 — Write your own tests

Create `tests/test_aliases.py`. Here is the full set of tests to write:

```python
"""Tests for TICKET-002: metric and dimension aliases."""
import pytest
from unittest.mock import patch

from sl.compiler import SemanticLayerCompiler, SemanticLayerError


# ── Helpers ──────────────────────────────────────────────────────────────────

def fresh_compiler():
    """Return a compiler. Assumes PostgreSQL is not needed (DRIFT_CHECK off)."""
    with patch("sl.compiler.DRIFT_CHECK", False):
        return SemanticLayerCompiler()


# ── Test 1: alias map is built correctly ─────────────────────────────────────

def test_alias_map_contains_declared_aliases():
    """_alias_map should map every declared alias to its canonical dimension name."""
    c = fresh_compiler()
    # 'placed_at' and 'date' are aliases declared for 'order_date' in retail_metrics.yaml
    assert c._alias_map.get("placed_at") == "order_date"
    assert c._alias_map.get("date") == "order_date"


def test_metric_alias_map_contains_declared_aliases():
    """_metric_alias_map should map every declared alias to its canonical metric name."""
    c = fresh_compiler()
    # 'revenue' and 'total_revenue' are aliases declared for 'net_revenue'
    assert c._metric_alias_map.get("revenue") == "net_revenue"
    assert c._metric_alias_map.get("total_revenue") == "net_revenue"


# ── Test 2: compile resolves dimension aliases ───────────────────────────────

def test_compile_resolves_dimension_alias():
    """compile() should accept an alias name and produce the same SQL as the canonical name."""
    c = fresh_compiler()
    sql_canonical = c.compile(["net_revenue"], dimensions=["order_date"], grain="month")
    sql_alias     = c.compile(["net_revenue"], dimensions=["placed_at"],  grain="month")
    assert sql_canonical == sql_alias, (
        "SQL should be identical whether you use the canonical name or an alias"
    )


# ── Test 3: compile resolves metric aliases ──────────────────────────────────

def test_compile_resolves_metric_alias():
    """compile() should accept an alias name for a metric."""
    c = fresh_compiler()
    sql_canonical = c.compile(["net_revenue"], dimensions=["order_date"], grain="month")
    sql_alias     = c.compile(["revenue"],     dimensions=["order_date"], grain="month")
    assert sql_canonical == sql_alias


# ── Test 4: canonical names still work after aliases are added ───────────────

def test_canonical_name_still_works():
    """Canonical names must continue to work — aliases must not shadow them."""
    c = fresh_compiler()
    # Should not raise
    sql = c.compile(["net_revenue"], dimensions=["order_date"], grain="month")
    assert "net_revenue" in sql or "net_line_revenue" in sql


# ── Test 5: unknown name still raises a clear error ──────────────────────────

def test_unknown_dimension_raises_error():
    """An unrecognised dimension name (not canonical, not an alias) must raise."""
    c = fresh_compiler()
    with pytest.raises(SemanticLayerError, match="Unknown dimension"):
        c.compile(["net_revenue"], dimensions=["nonexistent_dimension"], grain="month")


def test_unknown_metric_raises_error():
    """An unrecognised metric name (not canonical, not an alias) must raise."""
    c = fresh_compiler()
    with pytest.raises(SemanticLayerError, match="Unknown metric"):
        c.compile(["completely_unknown_metric"], grain="month")


# ── Test 6: duplicate alias raises error at load time ────────────────────────

def test_duplicate_alias_raises_at_load_time(tmp_path):
    """If two dimensions declare the same alias, the compiler must refuse to load."""
    import yaml, shutil
    from sl.config import SL_DEFINITIONS, SL_SCHEMA

    # Read the real definitions file
    raw = yaml.safe_load(open(SL_DEFINITIONS))

    # Give two different dimensions the same alias 'dup'
    for dim in raw["dimensions"]:
        if dim["name"] in ("order_date", "order_status"):
            dim.setdefault("aliases", [])
            dim["aliases"].append("dup")

    # Write it to a temp file
    broken = tmp_path / "broken_metrics.yaml"
    broken.write_text(yaml.dump(raw))

    with patch("sl.compiler.DRIFT_CHECK", False):
        with pytest.raises(SemanticLayerError, match="already used by"):
            SemanticLayerCompiler(definitions=broken)
```

---

## Step 7 — Run your tests

```bash
uv run pytest tests/test_aliases.py -v
```

Expected:

```
tests/test_aliases.py::test_alias_map_contains_declared_aliases      PASSED
tests/test_aliases.py::test_metric_alias_map_contains_declared_aliases PASSED
tests/test_aliases.py::test_compile_resolves_dimension_alias         PASSED
tests/test_aliases.py::test_compile_resolves_metric_alias            PASSED
tests/test_aliases.py::test_canonical_name_still_works               PASSED
tests/test_aliases.py::test_unknown_dimension_raises_error           PASSED
tests/test_aliases.py::test_unknown_metric_raises_error              PASSED
tests/test_aliases.py::test_duplicate_alias_raises_at_load_time      PASSED

8 passed in 0.9s
```

---

## Checklist — done when all of these are true

- [ ] `schema/semantic_layer.yaml`: `Dimension` has an `aliases` slot (multivalued, optional)
- [ ] `schema/semantic_layer.yaml`: `Metric` has an `aliases` slot (multivalued, optional)
- [ ] `sl/sl_models.py`: `Dimension` has `aliases: Optional[list[str]]`
- [ ] `sl/sl_models.py`: `Metric` has `aliases: Optional[list[str]]`
- [ ] `sl/compiler.py`: `self._alias_map` is built in `__init__`
- [ ] `sl/compiler.py`: `self._metric_alias_map` is built in `__init__`
- [ ] `sl/compiler.py`: `compile()` resolves aliases before the validation checks
- [ ] `semantic/retail_metrics.yaml`: at least one dimension and one metric have `aliases`
- [ ] `--by placed_at` works (resolves to `order_date`)
- [ ] `--metrics revenue` works (resolves to `net_revenue`)
- [ ] Canonical names still work without change
- [ ] Unknown names still raise `SemanticLayerError`
- [ ] Duplicate aliases raise `SemanticLayerError` at load time
- [ ] All 8 tests pass

---

## Common mistakes to avoid

**Mistake 1:** Putting alias resolution *after* the validation loop.
If you resolve *after* the check, the alias name fails validation before it gets
resolved. Always resolve *before* checking names.

**Mistake 2:** Confusing `aliases` with `synonyms`.
`synonyms` on `Metric` feeds the catalog SPARQL query (ontology synonym search —
*"which metric means 'turnover'?"*).
`aliases` feeds the compiler name lookup (*"which canonical name does this old API
name map to?"*). Both fields can hold the word `"revenue"` — they serve separate systems.

**Mistake 3:** Forgetting that `dict` is mutable when you do `where = {... for k ...}`.
The `where` parameter arrives as a dict. When you rebuild it with the alias map,
you are creating a new dict (not mutating the caller's dict). That is intentional and correct.

**Mistake 4:** Not checking for duplicate aliases.
If two dimensions both declare the alias `"date"`, the compiler would silently
resolve it to whichever one was processed last — a silent bug.
The duplicate check in `__init__` catches this at load time.
