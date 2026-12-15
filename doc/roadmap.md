# Product Roadmap — Ontology-Grounded Semantic Layer

> **Current state:** A working proof-of-concept with a custom SQL compiler,
> LinkML metamodel validation, OWL/SKOS ontology integration, SPARQL gap detection,
> and PostgreSQL views. Single warehouse. CLI only. No UI. No API.
>
> **Vision:** A governed, ontology-grounded semantic layer platform that works across
> any SQL warehouse, is accessible to non-technical metric owners through a UI,
> and integrates with enterprise governance tools — while keeping the
> metamodel-as-schema architecture as its core differentiator.

---

## Roadmap Phases

| Phase | Theme | Priority | Target |
|---|---|---|---|
| [Phase 1](#phase-1--foundation-fixes) | Fix critical gaps in the current compiler | Immediate | Make it production-safe |
| [Phase 2](#phase-2--multi-warehouse-sql) | SQL dialect abstraction | Short-term | Make it warehouse-agnostic |
| [Phase 3](#phase-3--rest-api-layer) | REST API | Short-term | Enable integrations + UI |
| [Phase 4](#phase-4--ui--metric-portal) | UI / Metric Portal | Mid-term | Make it usable by non-engineers |
| [Phase 5](#phase-5--enterprise-governance) | Enterprise governance features | Mid-term | Make it sellable to regulated industries |
| [Phase 6](#phase-6--ecosystem-integrations) | Ecosystem integrations | Long-term | Meet teams where they already are |
| [Phase 7](#phase-7--ai--agent-layer) | AI & Agent layer | Long-term | Autonomous metric resolution |

---

## Phase 1 — Foundation Fixes

> Fix the gaps that would break a production deployment.
> None of these touch the metamodel — they strengthen the compiler.

---

### 1.1 Live schema drift detection

**Current gap:**
`_check_expression()` verifies column names against `schema/retail.yaml` via `SchemaView`.
If someone runs `ALTER TABLE` directly in PostgreSQL without updating the YAML,
the compiler does not know. It will generate valid-looking SQL that fails at runtime.

**Fix:**
On startup (or on a scheduled check), introspect `information_schema.columns` and
compare it against the LinkML schema. Flag any drift as a warning or error.

```python
# Proposed: compiler/__init__ optional live check
def _check_schema_drift(self):
    with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
        cur.execute("""
            SELECT table_name, column_name
            FROM information_schema.columns
            WHERE table_schema = 'public'
        """)
        db_cols = {(r[0], r[1]) for r in cur.fetchall()}

    for entity in self.entities.values():
        for col in self.columns(entity.name):
            key = (entity.linkml_class, col)
            if key not in db_cols:
                raise SemanticLayerError(
                    f"Schema drift: column '{col}' declared in "
                    f"{entity.linkml_class} but not found in PostgreSQL"
                )
```

**Impact:** Prevents silent SQL failures in production.

---

### 1.2 Metric migration / alias support

**Current gap:**
Renaming `order_date` to `placed_at` breaks every downstream dashboard that
uses `--by order_date`. There is no backward compatibility mechanism.

**Fix:**
Add an `aliases` field to `Dimension` and `Metric` in the metamodel.
The compiler resolves aliases at parse time before validation.

```yaml
# semantic_layer.yaml metamodel addition
Dimension:
  attributes:
    aliases:
      multivalued: true
      description: Former names this dimension was known by.
```

```yaml
# retail_metrics.yaml usage
- name: order_date
  aliases: [ placed_at, transaction_date ]
  entity: orders
  expression: order_date
  type: TIME
```

**Impact:** Zero-downtime renames. Old dashboards keep working.

---

### 1.3 Pluggable column resolver

**Current gap:**
The column oracle is hardcoded to `SchemaView("schema/retail.yaml")`.
Teams using dbt, Avro schemas, or just raw SQL cannot use the compiler
without converting everything to LinkML first.

**Fix:**
Extract column resolution behind a `Protocol` and ship three implementations.

```python
# Proposed: sl/resolvers.py
from typing import Protocol

class ColumnResolver(Protocol):
    def columns(self, entity_name: str, linkml_class: str) -> list[str]: ...

class LinkMLResolver:
    """Current implementation — reads a LinkML schema YAML."""
    def __init__(self, schema_path): ...

class DBIntrospectResolver:
    """Queries information_schema directly — no schema file needed."""
    def __init__(self, database_url, schema="public"): ...

class DbtResolver:
    """Reads dbt schema.yml files — for teams already using dbt."""
    def __init__(self, dbt_project_path): ...
```

```yaml
# retail_metrics.yaml — declare which resolver to use
column_resolver: db_introspect   # or: linkml | dbt
data_schema: schema/retail.yaml  # only needed for linkml resolver
```

**Impact:** Removes the LinkML-schema-required barrier. Any team can adopt.

---

### 1.4 Metric semantic versioning

**Current gap:**
When a formula changes (e.g., `net_revenue` now excludes returns), there is no
version history. Old dashboards and reports cannot be traced back to a specific
formula version.

**Fix:**
Add `version` and `changelog` fields to `Metric` in the metamodel.
Store metric history in a `metrics_history/` folder (one file per version).

```yaml
# retail_metrics.yaml
- name: net_revenue
  version: 2.0.0
  changelog:
    - version: 1.0.0
      date: 2026-01-01
      change: "Initial formula"
    - version: 2.0.0
      date: 2026-11-01
      change: "Now excludes returned orders from revenue base"
```

**Impact:** Audit trail. Required for regulated industries.

---

## Phase 2 — Multi-Warehouse SQL

> The compiler generates SQL. SQL is not universal.
> This phase makes the formula layer dialect-agnostic.

---

### 2.1 SQL dialect abstraction layer

**Current gap:**
`date_trunc('month', col)::date` is PostgreSQL syntax.
`FILTER (WHERE ...)` is not supported in all warehouses.
The compiler cannot target BigQuery, Snowflake, Redshift, or DuckDB.

**Fix:**
Replace hardcoded SQL fragments with a dialect registry.

```python
# sl/dialects.py
DIALECTS = {
    "postgresql": {
        "date_trunc": "date_trunc('{grain}', {col})::date",
        "count_distinct": "COUNT(DISTINCT {expr})",
        "filter_agg": "{agg} FILTER (WHERE {cond})",
        "full_outer_join": "FULL OUTER JOIN {tbl} USING ({cols})",
    },
    "bigquery": {
        "date_trunc": "DATE_TRUNC({col}, {grain_upper})",
        "count_distinct": "COUNT(DISTINCT {expr})",
        "filter_agg": "COUNTIF({cond})",   # BigQuery-specific
        "full_outer_join": "FULL OUTER JOIN {tbl} ON {join_cond}",
    },
    "snowflake": {
        "date_trunc": "DATE_TRUNC('{grain}', {col})",
        "count_distinct": "COUNT(DISTINCT {expr})",
        "filter_agg": "SUM(CASE WHEN {cond} THEN {expr} ELSE 0 END)",
        "full_outer_join": "FULL OUTER JOIN {tbl} USING ({cols})",
    },
    "duckdb": {
        "date_trunc": "date_trunc('{grain}', {col})",
        "count_distinct": "COUNT(DISTINCT {expr})",
        "filter_agg": "{agg} FILTER (WHERE {cond})",
        "full_outer_join": "FULL OUTER JOIN {tbl} USING ({cols})",
    },
}
```

```yaml
# retail_metrics.yaml — one new field
dialect: postgresql   # or: bigquery | snowflake | duckdb | redshift
```

**Impact:** The same metric YAML compiles to any warehouse.
This is the most commercially important feature after the UI.

---

### 2.2 Multi-dialect compliance tests

**Current gap:**
`sl/check.py` runs reference SQL against PostgreSQL only.

**Fix:**
Extend `check.py` to run the same compliance test across all configured warehouses
and compare results. Surfaces dialect-specific edge cases (rounding, NULL handling,
date arithmetic differences).

**Impact:** Guarantees metric consistency across warehouses.

---

## Phase 3 — REST API Layer

> The compiler is a library. This phase makes it a service
> that any tool — UI, BI tool, AI agent, CI pipeline — can call.

---

### 3.1 FastAPI service

**Endpoints:**

```
GET  /metrics                    → list all metrics with status and owner
GET  /metrics/{name}             → metric detail + formula + concept definition
POST /metrics                    → create a new metric (validates against metamodel)
PATCH /metrics/{name}/status     → change status (DRAFT → APPROVED)

GET  /dimensions                 → list all dimensions
GET  /entities                   → list all entities with join graph

POST /compile                    → compile metrics+dims+grain → return SQL string
POST /query                      → compile + execute → return rows

GET  /governance/gaps            → SPARQL gap query result
GET  /governance/catalog         → download semantic_catalog.ttl
GET  /ontology/concepts          → list all SKOS concepts for dropdowns
```

```python
# Proposed: sl/api.py
from fastapi import FastAPI
from sl.compiler import SemanticLayerCompiler

app = FastAPI(title="Semantic Layer API")
sl  = SemanticLayerCompiler()

@app.post("/query")
def query(req: QueryRequest):
    sql  = sl.compile(**req.dict())
    cols, rows = sl.run(sql)
    return {"columns": cols, "rows": rows, "sql": sql}

@app.get("/governance/gaps")
def gaps():
    return sl.catalog.gap_report()
```

**Impact:** Unlocks the UI, BI tool integrations, and CI/CD pipelines.

---

### 3.2 Git-backed metric store

**Current state:** Metrics live in a YAML file on disk.
**Proposed:** The API commits changes to a Git repository.
Every status change, new metric, or formula edit is a Git commit — with author, timestamp, and message.

```
approve_metric("return_rate", approver="alice@company.com")
  → updates status: APPROVED in retail_metrics.yaml
  → git commit -m "Approve return_rate — certified by alice"
  → git push
```

**Impact:** Full audit trail. Reviewable via Pull Request. Reversible.

---

## Phase 4 — UI / Metric Portal

> Make the semantic layer accessible to metric owners,
> data stewards, and business analysts who will never touch a YAML file.

---

### 4.1 Metric Registry screen

A table of all metrics with status badges, owner, concept link, and last certified date.
Filter by status, owner, or domain. One-click to open the metric editor.

---

### 4.2 Metric Editor (form-based YAML generator)

A form that generates the YAML under the hood. The metric owner fills fields —
no YAML, no ontology knowledge required.

```
Name:        [net_revenue          ]
Label:       [Net revenue          ]
Description: [Revenue from completed orders...]
Type:        [SIMPLE ▼]
Measure:     [net_line_revenue ▼]
Concept:     [Net Revenue ▼]        ← dropdown populated from ontology SKOS concepts
Status:      [DRAFT ▼]
Owner:       [finance@company.com   ]
Unit:        [EUR                   ]
Synonyms:    [revenue, sales, turnover]
```

---

### 4.3 Governance Gap Dashboard

Visual version of the SPARQL gap query.
Shows each KPI concept from the ontology and its certification status.
Red = no APPROVED metric. Green = covered. Yellow = DRAFT exists.

---

### 4.4 Query Playground

Pick metrics + dimensions + grain from dropdowns. Hit Run. See results and SQL.
No code required. Directly calls `POST /query` from Phase 3.

---

### 4.5 Approval Workflow

```
Metric owner clicks "Submit for approval"
  → status changes to PENDING_REVIEW
  → notification sent to data steward

Data steward reviews formula + concept link + owner
  → clicks "Approve" or "Request changes"
  → audit log records who approved, when, what changed
```

**Impact:** This workflow is what Collibra charges enterprise prices for.
Built on top of your metamodel, it is the primary commercial differentiator.

---

## Phase 5 — Enterprise Governance

> Features required for regulated industries: pharma, finance, insurance, government.

---

### 5.1 Full audit trail

Every metric change — formula edit, status change, owner reassignment — stored with:
- timestamp
- actor (user identity)
- before/after values
- approver

Required for SOX, GDPR, and FDA 21 CFR Part 11 compliance.

---

### 5.2 Role-based access control

```
roles:
  metric_owner:   can create, edit DRAFT metrics
  data_steward:   can approve, deprecate metrics
  analyst:        can query APPROVED metrics only
  admin:          full access
```

The `--allow-draft` flag in the compiler becomes a role check at the API level.

---

### 5.3 Metric impact analysis

Before deprecating or changing a metric formula, show:
- which dashboards use it
- which Postgres views depend on it
- which AI agent context files reference it

```
Impact of deprecating "net_revenue":
  → 3 Postgres views: semantic.kpi_monthly, semantic.kpi_by_region_segment, ...
  → 1 AI context file: build/agent_context.json
  → 2 Collibra assets linked via concept: rtl:NetRevenue
```

**Impact:** Prevents breaking changes from reaching production silently.

---

### 5.4 Metric lineage graph

Visual graph showing:
```
rtl:NetRevenue (ontology concept)
       ↓
net_revenue (metric)
       ↓
net_line_revenue (measure)
       ↓
OrderItem.quantity, OrderItem.unit_price, OrderItem.discount (columns)
       ↓
"OrderItem" table (PostgreSQL)
```

Answers: *"where does this number come from, all the way down?"*

---

### 5.5 Collibra / Atlan / DataHub integration

Pull governance status and business glossary from an enterprise data catalog
instead of (or alongside) the YAML and ontology.

```python
# Proposed: sl/integrations/collibra.py
class CollibraConnector:
    def get_approved_concepts(self) -> list[str]:
        """Fetch approved KPI concepts from Collibra Business Glossary API."""
        ...

    def sync_metric_status(self, metric_name: str, status: str):
        """Push metric certification status back to Collibra."""
        ...
```

**Impact:** Fits into existing enterprise governance workflows without replacing them.

---

## Phase 6 — Ecosystem Integrations

> Meet teams where they already are.

---

### 6.1 dbt integration

Read dbt `schema.yml` files as the column source of truth.
Register dbt models as semantic layer entities automatically.

```yaml
# retail_metrics.yaml
column_resolver: dbt
dbt_project: ../dbt_project/
```

**Why:** Most data teams already have dbt. This eliminates the barrier to adoption.

---

### 6.2 BI tool connectors

Publish metrics as:
- **Postgres views** (already done) — works with any SQL-based BI tool
- **Semantic layer API** (Phase 3) — works with tools that support custom APIs
- **Arrow Flight SQL endpoint** — works with DuckDB-based tools (Evidence, Rill)
- **MDX endpoint** — works with Excel, Power BI (via Analysis Services compatibility)

---

### 6.3 CI/CD pipeline integration

```yaml
# .github/workflows/metrics.yml
- name: Validate metric definitions
  run: uv run python -m sl.validate

- name: Run compliance tests
  run: uv run python -m sl.check

- name: Check governance gaps
  run: uv run python -m sl.gaps --fail-on-gap
  # fails the build if any SKOS concept has no APPROVED metric
```

**Impact:** Broken metrics never reach the main branch.

---

### 6.4 OpenTelemetry observability

Instrument every `compile()` and `run()` call with:
- query latency
- which metrics were requested
- which warehouse was targeted
- whether the governance gate was triggered

**Impact:** Understand how the semantic layer is being used in production.

---

## Phase 7 — AI & Agent Layer

> The semantic catalog already exports `agent_context.json`.
> This phase makes the AI integration a first-class feature.

---

### 7.1 Natural language to metric query

A dedicated endpoint that accepts a question in plain English and returns:
- the resolved metric(s)
- the inferred dimensions and grain
- the compiled SQL
- the result rows

```
POST /ask
{ "question": "What was our turnover by region last month?" }

→ metric:     net_revenue
→ dimensions: [customer_region]
→ grain:      month
→ where:      {order_date: "2026-11-01"}
→ result:     [["South", 167890.75], ...]
```

The resolution uses the SPARQL synonym query over the semantic catalog — not an LLM for the routing. The LLM handles parameter extraction; the ontology handles vocabulary.

---

### 7.2 Agent context auto-refresh

Currently `build/agent_context.json` is built manually by running `catalog.py`.
Add a webhook or file watcher that regenerates it whenever `retail_metrics.yaml` changes.

---

### 7.3 Explanation endpoint

```
GET /metrics/{name}/explain

→ "Net revenue counts money from completed orders.
   It uses the net_line_revenue measure, computed at the
   OrderItem grain, filtered to status=COMPLETED.
   Business definition (from ontology): Money earned from
   completed orders, after line discounts, excluding shipping.
   Owner: finance. Last certified: 2026-11-14."
```

Combines metric definition + ontology definition + certification history into
one human-readable explanation. Useful for LLM context and for onboarding.

---

## Summary — Feature Priority Matrix

| Feature | Phase | Effort | Commercial Impact |
|---|---|---|---|
| Live schema drift detection | 1 | Low | High — prevents production failures |
| Metric aliases / migration | 1 | Low | High — zero-downtime renames |
| Pluggable column resolver | 1 | Medium | High — removes adoption barrier |
| Semantic versioning | 1 | Medium | High — required for compliance |
| SQL dialect abstraction | 2 | Medium | Very High — multi-warehouse = wider market |
| Multi-dialect compliance tests | 2 | Low | Medium |
| FastAPI REST layer | 3 | Medium | Very High — unlocks UI + integrations |
| Git-backed metric store | 3 | Medium | High — audit trail |
| Metric Registry UI | 4 | High | Very High — non-engineers can use it |
| Metric Editor UI | 4 | High | Very High |
| Gap Dashboard UI | 4 | Medium | High |
| Query Playground UI | 4 | Medium | High |
| Approval workflow | 4 | High | Very High — core commercial differentiator |
| Audit trail | 5 | Medium | Critical for regulated industries |
| Role-based access control | 5 | Medium | Critical for enterprise |
| Impact analysis | 5 | Medium | High |
| Metric lineage graph | 5 | High | High |
| Collibra / Atlan integration | 5 | High | High for enterprise |
| dbt integration | 6 | Medium | Very High — dbt is everywhere |
| CI/CD pipeline integration | 6 | Low | High |
| BI connectors (beyond views) | 6 | High | Medium |
| NL-to-metric query | 7 | High | High — AI-era differentiator |
| Agent context auto-refresh | 7 | Low | Medium |
| Explanation endpoint | 7 | Low | Medium |

---

## What NOT to build

These are deliberate exclusions — doing them would dilute the focus:

| Feature | Why excluded |
|---|---|
| **Full BI platform** | dbt, Looker, Metabase already do this. Build the layer they sit on top of. |
| **Data transformation / ETL** | dbt handles this. Stay upstream, in the semantic layer. |
| **Storing data as RDF (Data Cube approach)** | Puts everything on the ontologist. SQL is more accessible. |
| **Moving governance into the ontology** | The ontology owns meaning. The YAML owns certification. Keep them separate. |
| **Replacing the ontology with the metamodel** | The metamodel validates structure. The ontology provides meaning. Neither replaces the other. |
