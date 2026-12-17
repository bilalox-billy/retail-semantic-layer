# TICKET-003 · Metric Semantic Versioning — Implementation Guide

> **Goal:** You will add a `version` field and an optional `changelog` to every
> `Metric` in the metamodel. The compiler will log each loaded metric's version
> at startup and stamp every generated SQL query with a comment header so that
> any query captured in a log can be traced back to the exact formula that
> produced it.
>
> **This guide tells you exactly what to write and where to put it.
> You write every line yourself.**

---

## Why this matters — before you start

Right now a metric's formula can change silently.
If `net_revenue` changes from "completed orders only" to "all orders",
every historical report that used the old formula is indistinguishable
from reports using the new one. This breaks SOX and audit compliance.

```
Current behaviour:
  Generated SQL has no identity information:
    WITH m_order_items AS (
      SELECT date_trunc('month', orders.order_date)::date AS order_date,
             SUM(...) AS net_line_revenue
      ...

  Six months later someone asks: "which formula produced this report?"
  Answer: impossible to know.

After this ticket:
  Generated SQL starts with:
    -- semantic-layer: retail v0.1.0
    -- metric: net_revenue v1.0.0  owner:finance  status:APPROVED
    -- metric: order_count v1.0.0  owner:finance  status:APPROVED
    -- generated: 2026-12-16T10:00:00
    WITH m_order_items AS (
      ...

  Six months later: read the comment header → know exactly which version ran.
```

---

## Files you will touch (in order)

| Step | File | What you do |
|---|---|---|
| 1 | `schema/semantic_layer.yaml` | Add `ChangeEntry` class + `version`/`changelog` to `Metric` |
| 2 | `sl/sl_models.py` | Add `ChangeEntry` Pydantic class + fields to `Metric` |
| 3 | `sl/compiler.py` | Log versions at startup + stamp SQL with comment header |
| 4 | `semantic/retail_metrics.yaml` | Add `version` to every metric + one `changelog` example |

---

## Step 1 — Update `schema/semantic_layer.yaml`

### 1a — Add the `ChangeEntry` class

Open `schema/semantic_layer.yaml`. Find the `Filter` class (around line 120):

```yaml
  Filter:
    attributes:
      dimension:
        range: Dimension
        required: true
      values:
        multivalued: true
        required: true
```

**Add the new `ChangeEntry` class directly AFTER `Filter` and BEFORE `Metric`:**

```yaml
  ChangeEntry:
    description: One entry in a metric's version changelog.
    attributes:
      version:
        required: true
        description: The version this entry describes (e.g. "1.0.0").
      date:
        required: true
        description: ISO 8601 date when the change was made (e.g. "2026-12-01").
      author:
        required: true
        description: Name or team who made the change.
      change:
        required: true
        description: Human-readable description of what changed and why.
```

---

### 1b — Add `version` and `changelog` to the `Metric` class

Find the `Metric` class. It currently ends with (around lines 165–168):

```yaml
      synonyms:
        multivalued: true
        slot_uri: skos:altLabel
      unit:
      aliases:
        multivalued: true
        description: Alternative API names that resolve to this metric.
```

**Add `version` and `changelog` after `unit` and before `aliases`:**

```yaml
      version:
        required: true
        pattern: "^[0-9]+\\.[0-9]+\\.[0-9]+$"
        description: Semantic version of this metric definition (semver: MAJOR.MINOR.PATCH).
      changelog:
        range: ChangeEntry
        multivalued: true
        inlined_as_list: true
        description: Ordered history of changes to this metric definition.
```

The full tail of the `Metric` class should now read:

```yaml
      synonyms:
        multivalued: true
        slot_uri: skos:altLabel
      unit:
      version:
        required: true
        pattern: "^[0-9]+\\.[0-9]+\\.[0-9]+$"
        description: Semantic version of this metric definition (semver: MAJOR.MINOR.PATCH).
      changelog:
        range: ChangeEntry
        multivalued: true
        inlined_as_list: true
        description: Ordered history of changes to this metric definition.
      aliases:
        multivalued: true
        description: Alternative API names that resolve to this metric.
```

> **Why semver?** `1.0.0` → `2.0.0` signals a breaking formula change (reports cannot
> be compared). `1.0.0` → `1.1.0` signals an additive change. `1.0.0` → `1.0.1`
> signals a documentation fix. Auditors understand this convention.

---

## Step 2 — Update `sl/sl_models.py`

You have two options.

### Option A — Regenerate (recommended)

```bash
uv run gen-pydantic schema/semantic_layer.yaml > sl/sl_models.py
```

After regenerating, verify these things are present in the file:
- A `ChangeEntry` class exists
- `Metric` has `version: str` and `changelog: Optional[list[ChangeEntry]]`
- The `model_rebuild()` calls are still at the bottom
- The `@field_validator('name')` on `Metric` is still there

---

### Option B — Edit by hand

**Add the `ChangeEntry` class.** Find `class Filter(ConfiguredBaseModel):` (around
line 203). Add the new class **after** `Filter` and **before** `class Metric`:

```python
class ChangeEntry(ConfiguredBaseModel):
    """
    One entry in a metric's version changelog.
    """
    linkml_meta: ClassVar[LinkMLMeta] = LinkMLMeta({'from_schema': 'https://example.org/semantic-layer'})

    version: str = Field(default=..., description="""The version this entry describes.""", json_schema_extra = { "linkml_meta": {'domain_of': ['ChangeEntry']} })
    date: str = Field(default=..., description="""ISO 8601 date when the change was made.""", json_schema_extra = { "linkml_meta": {'domain_of': ['ChangeEntry']} })
    author: str = Field(default=..., description="""Name or team who made the change.""", json_schema_extra = { "linkml_meta": {'domain_of': ['ChangeEntry']} })
    change: str = Field(default=..., description="""Human-readable description of what changed and why.""", json_schema_extra = { "linkml_meta": {'domain_of': ['ChangeEntry']} })
```

**Add `version` and `changelog` to `class Metric`.** Find the `Metric` class.
It currently has `synonyms` and `unit` and `aliases`. Add after `unit`:

```python
    version: str = Field(default=..., description="""Semantic version of this metric definition (semver).""", json_schema_extra = { "linkml_meta": {'domain_of': ['Metric']} })
    changelog: Optional[list[ChangeEntry]] = Field(default=None, description="""Ordered history of changes to this metric.""", json_schema_extra = { "linkml_meta": {'domain_of': ['Metric']} })
```

**Add a validator for the semver pattern on `Metric`.** Find the existing
`@field_validator('name')` inside `class Metric`. Add a second validator for
`version` right after it:

```python
    @field_validator('version')
    def pattern_version(cls, v):
        import re
        pattern = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+$")
        if isinstance(v, str) and not pattern.search(v):
            raise ValueError(f"Invalid version format: {v!r}. Expected MAJOR.MINOR.PATCH e.g. '1.0.0'")
        return v
```

**Add `ChangeEntry` to the `model_rebuild()` calls** at the very bottom of the file.
Find this block:

```python
SemanticLayer.model_rebuild()
Entity.model_rebuild()
Join.model_rebuild()
Dimension.model_rebuild()
Measure.model_rebuild()
Filter.model_rebuild()
Metric.model_rebuild()
```

Add `ChangeEntry.model_rebuild()` after `Filter.model_rebuild()`:

```python
SemanticLayer.model_rebuild()
Entity.model_rebuild()
Join.model_rebuild()
Dimension.model_rebuild()
Measure.model_rebuild()
Filter.model_rebuild()
ChangeEntry.model_rebuild()
Metric.model_rebuild()
```

---

## Step 3 — Update `sl/compiler.py`

You will make two changes: log versions at startup and stamp SQL output.

### 3a — Add `import logging` and `import datetime`

Find the imports at the top of `compiler.py`. They currently start with:

```python
from __future__ import annotations

import re
from collections import deque

import psycopg
import yaml
```

**Add `import logging` and `import datetime` to the stdlib block:**

```python
from __future__ import annotations

import datetime
import logging
import re
from collections import deque

import psycopg
import yaml
```

**Add a module-level logger** right after the imports, near the top of the file
(after all the `from sl.xxx import ...` lines but before `GRAINS = ...`):

```python
logger = logging.getLogger(__name__)
```

---

### 3b — Log versions at startup in `__init__`

Find the end of `__init__`. It currently ends with:

```python
        self._check_references()

        if DRIFT_CHECK:
            self._check_schema_drift()
```

**Add version logging right after the drift check:**

```python
        # 4. Log each metric's version so the startup log is an audit trail.
        for m in self.metrics.values():
            version = getattr(m, 'version', None) or 'unversioned'
            logger.info("loaded metric: %s  version:%s  status:%s  owner:%s",
                        m.name, version, m.status, m.owner)
```

---

### 3c — Stamp SQL with a comment header in `compile()`

Find the very end of `compile()`. It currently ends with:

```python
        sql = "WITH " + ",\n".join(f"{n} AS (\n{body})" for n, body in ctes)
        sql += f"\nSELECT {', '.join(outs)}\nFROM {frm}"
        if dimensions:
            sql += f"\nORDER BY {', '.join(dimensions)}"
        return sql
```

**Replace the last four lines** (starting at `sql = "WITH ..."`) with this:

```python
        # Build the comment header — every generated SQL carries its own provenance.
        header_lines = [
            f"-- semantic-layer: {self.layer.name} v{getattr(self.layer, 'version', '?')}",
        ]
        for m in chosen:
            version = getattr(m, 'version', None) or 'unversioned'
            header_lines.append(
                f"-- metric: {m.name} v{version}  owner:{m.owner}  status:{m.status}"
            )
        header_lines.append(
            f"-- generated: {datetime.datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%S')}Z"
        )
        header = "\n".join(header_lines) + "\n"

        sql = "WITH " + ",\n".join(f"{n} AS (\n{body})" for n, body in ctes)
        sql += f"\nSELECT {', '.join(outs)}\nFROM {frm}"
        if dimensions:
            sql += f"\nORDER BY {', '.join(dimensions)}"
        return header + sql
```

**What changed:** `return sql` becomes `return header + sql`.
Every SQL string now starts with the comment block.

---

## Step 4 — Add `version` to every metric in `semantic/retail_metrics.yaml`

Open `semantic/retail_metrics.yaml`. You need to add `version:` to all 5 metrics.
Add a `changelog:` to at least one of them as a worked example.

**`net_revenue`** — add `version` and a `changelog`:

```yaml
- name: net_revenue
  label: Net revenue
  description: Revenue from completed orders after line discounts, excluding shipping.
  type: SIMPLE
  measure: net_line_revenue
  status: APPROVED
  owner: finance
  concept: rtl:NetRevenue
  synonyms: [ revenue, sales, turnover ]
  aliases: [ revenue, total_revenue ]
  unit: EUR
  version: "1.0.0"
  changelog:
  - version: "1.0.0"
    date: "2026-12-01"
    author: finance
    change: Initial certified version. Filters to COMPLETED orders only, excludes shipping.
```

**`order_count`** — add version only:

```yaml
- name: order_count
  label: Completed orders
  ...
  version: "1.0.0"
```

**`average_order_value`** — add version:

```yaml
- name: average_order_value
  ...
  version: "1.0.0"
```

**`active_customers`** — add version:

```yaml
- name: active_customers
  ...
  version: "1.0.0"
```

**`return_rate`** — add version:

```yaml
- name: return_rate
  ...
  version: "0.1.0"
```

> **Why `0.1.0` for `return_rate`?** It has status `DRAFT`.
> Using a pre-1.0 version signals "not yet stable" — a convention from semver.

---

## Step 5 — Manual test

**Test 1 — check the SQL header appears:**

```bash
uv run python -m sl.query --metrics net_revenue,order_count --by order_date --grain month
```

The output table should appear as before. To see the raw SQL with the header,
add a `--show-sql` flag — but that flag doesn't exist yet, so the easiest way
is to add a temporary `print(sql)` inside `compile()` before the `return`,
run once, then remove it. You should see:

```sql
-- semantic-layer: retail v?
-- metric: net_revenue v1.0.0  owner:finance  status:APPROVED
-- metric: order_count v1.0.0  owner:finance  status:APPROVED
-- generated: 2026-12-16T10:00:00Z
WITH m_order_items AS (
  SELECT ...
```

**Test 2 — check linkml-validate rejects a metric with no version:**

```bash
uv run linkml-validate --schema schema/semantic_layer.yaml --target-class Metric semantic/retail_metrics.yaml
```

If you temporarily remove `version:` from one metric and re-run, it should
report a validation error. Put it back after.

**Test 3 — check startup logging:**

```bash
SL_LOG=1 uv run python -c "
import logging
logging.basicConfig(level=logging.INFO)
from sl.compiler import SemanticLayerCompiler
c = SemanticLayerCompiler()
"
```

Expected output (one line per metric):

```
INFO:sl.compiler:loaded metric: net_revenue  version:1.0.0  status:APPROVED  owner:finance
INFO:sl.compiler:loaded metric: order_count  version:1.0.0  status:APPROVED  owner:finance
INFO:sl.compiler:loaded metric: average_order_value  version:1.0.0  status:APPROVED  owner:finance
INFO:sl.compiler:loaded metric: active_customers  version:1.0.0  status:APPROVED  owner:marketing
INFO:sl.compiler:loaded metric: return_rate  version:0.1.0  status:DRAFT  owner:operations
```

---

## Step 6 — Write your own tests

Create `tests/test_versioning.py`:

```python
"""Tests for TICKET-003: metric semantic versioning."""
import pytest
from unittest.mock import patch

from sl.compiler import SemanticLayerCompiler, SemanticLayerError


def fresh_compiler():
    with patch("sl.compiler.DRIFT_CHECK", False):
        return SemanticLayerCompiler()


# ── Test 1: every metric has a version ──────────────────────────────────────

def test_all_metrics_have_version():
    """Every metric loaded from retail_metrics.yaml must have a non-empty version."""
    c = fresh_compiler()
    for name, metric in c.metrics.items():
        assert metric.version, f"Metric '{name}' has no version"


# ── Test 2: version format is semver ────────────────────────────────────────

def test_version_format_is_semver():
    """Every version must match MAJOR.MINOR.PATCH."""
    import re
    pattern = re.compile(r"^\d+\.\d+\.\d+$")
    c = fresh_compiler()
    for name, metric in c.metrics.items():
        assert pattern.match(metric.version), (
            f"Metric '{name}' has invalid version format: '{metric.version}'"
        )


# ── Test 3: SQL header contains metric name and version ─────────────────────

def test_sql_starts_with_comment_header():
    """compile() must return SQL that starts with a comment header."""
    c = fresh_compiler()
    sql = c.compile(["net_revenue"], dimensions=["order_date"], grain="month")
    assert sql.startswith("--"), "SQL should start with a comment header"
    assert "net_revenue" in sql.split("\n")[0] or "net_revenue" in sql[:200]


def test_sql_header_contains_version():
    """The SQL header must include the metric version."""
    c = fresh_compiler()
    sql = c.compile(["net_revenue"], grain="month")
    header = sql[:500]   # first 500 chars = comment block
    assert "v1.0.0" in header, f"Expected 'v1.0.0' in SQL header, got:\n{header}"


def test_sql_header_contains_owner_and_status():
    """The SQL header must include owner and status for auditability."""
    c = fresh_compiler()
    sql = c.compile(["net_revenue"], grain="month")
    header = sql[:500]
    assert "owner:finance" in header
    assert "status:APPROVED" in header


# ── Test 4: multi-metric query lists all metrics in header ───────────────────

def test_header_lists_all_requested_metrics():
    """When compiling multiple metrics, each should appear in the header."""
    c = fresh_compiler()
    sql = c.compile(["net_revenue", "order_count"], grain="month")
    header = sql[:800]
    assert "net_revenue" in header
    assert "order_count" in header


# ── Test 5: header contains generated timestamp ─────────────────────────────

def test_header_contains_generated_timestamp():
    """The header must have a '-- generated:' line for audit trail."""
    c = fresh_compiler()
    sql = c.compile(["net_revenue"], grain="month")
    assert "-- generated:" in sql


# ── Test 6: invalid version format is rejected by Pydantic ──────────────────

def test_invalid_version_rejected(tmp_path):
    """Pydantic should reject a metric with version '1.0' (not semver)."""
    import yaml
    from sl.config import SL_DEFINITIONS

    raw = yaml.safe_load(open(SL_DEFINITIONS))
    # Break the version on the first metric
    raw["metrics"][0]["version"] = "1.0"   # missing patch component

    broken = tmp_path / "broken.yaml"
    broken.write_text(yaml.dump(raw))

    with patch("sl.compiler.DRIFT_CHECK", False):
        with pytest.raises(Exception):   # Pydantic ValidationError or SemanticLayerError
            SemanticLayerCompiler(definitions=broken)


# ── Test 7: changelog is optional but parsed correctly ──────────────────────

def test_changelog_is_parsed_when_present():
    """If a metric has a changelog, it should be accessible as a list."""
    c = fresh_compiler()
    # net_revenue should have a changelog from Step 4
    net_revenue = c.metrics.get("net_revenue")
    assert net_revenue is not None
    if net_revenue.changelog:   # only assert structure if changelog was added
        entry = net_revenue.changelog[0]
        assert hasattr(entry, "version")
        assert hasattr(entry, "date")
        assert hasattr(entry, "author")
        assert hasattr(entry, "change")
```

---

## Step 7 — Run your tests

```bash
uv run pytest tests/test_versioning.py -v
```

Expected:

```
tests/test_versioning.py::test_all_metrics_have_version             PASSED
tests/test_versioning.py::test_version_format_is_semver             PASSED
tests/test_versioning.py::test_sql_starts_with_comment_header       PASSED
tests/test_versioning.py::test_sql_header_contains_version          PASSED
tests/test_versioning.py::test_sql_header_contains_owner_and_status PASSED
tests/test_versioning.py::test_header_lists_all_requested_metrics   PASSED
tests/test_versioning.py::test_header_contains_generated_timestamp  PASSED
tests/test_versioning.py::test_invalid_version_rejected             PASSED
tests/test_versioning.py::test_changelog_is_parsed_when_present     PASSED

9 passed in 1.0s
```

---

## Checklist — done when all of these are true

- [ ] `schema/semantic_layer.yaml`: `ChangeEntry` class exists with `version`, `date`, `author`, `change`
- [ ] `schema/semantic_layer.yaml`: `Metric` has `version` (required, semver pattern) and `changelog` (optional)
- [ ] `sl/sl_models.py`: `ChangeEntry` Pydantic class exists
- [ ] `sl/sl_models.py`: `Metric` has `version: str` and `changelog: Optional[list[ChangeEntry]]`
- [ ] `sl/sl_models.py`: `ChangeEntry.model_rebuild()` added to the bottom
- [ ] `sl/compiler.py`: imports `logging` and `datetime`
- [ ] `sl/compiler.py`: module-level `logger = logging.getLogger(__name__)`
- [ ] `sl/compiler.py`: `__init__` logs each metric's name/version/status/owner
- [ ] `sl/compiler.py`: `compile()` returns `header + sql`
- [ ] `semantic/retail_metrics.yaml`: all 5 metrics have `version:`
- [ ] `semantic/retail_metrics.yaml`: `net_revenue` has at least one `changelog` entry
- [ ] Generated SQL starts with `-- metric: net_revenue v1.0.0 ...`
- [ ] All 9 tests pass

---

## Common mistakes to avoid

**Mistake 1:** Putting `version` as optional (`Optional[str]`).
The ticket requires `linkml-validate` to reject a metric with no `version`.
For that to work, `version` must be `required: true` in the YAML schema
and `str` (not `Optional[str]`) in the Pydantic model.

**Mistake 2:** Using `datetime.datetime.now()` instead of `datetime.datetime.utcnow()`.
`now()` returns local time — which varies by machine and timezone.
`utcnow()` always returns UTC, which is what audit logs require.
(In Python 3.11+ you can also use `datetime.datetime.now(datetime.timezone.utc)`.)

**Mistake 3:** Putting the header inside the CTE body.
The header must be prepended to the final SQL string — `return header + sql` —
not inserted inside a CTE. SQL comments at the start of the string are ignored
by PostgreSQL and are purely for human readers and log scrapers.

**Mistake 4:** Forgetting `ChangeEntry.model_rebuild()` at the bottom of `sl_models.py`.
Pydantic v2 requires this call for models that reference other models.
Without it, forward-reference resolution can fail at runtime.
