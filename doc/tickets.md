# Engineering Tickets

> Derived from `docs/roadmap.md`.
> Each ticket is self-contained: context, acceptance criteria, files to touch.
> Ordered by priority within each milestone.

---

## Milestone 1 — Foundation Fixes
*Make the current compiler production-safe. No new features — close the gaps.*

---

### TICKET-001 · Live schema drift detection
**Priority:** Critical
**Effort:** S (< 1 day)
**Labels:** compiler, reliability

**Context:**
`_check_expression()` verifies column names against `schema/retail.yaml` via LinkML `SchemaView`.
If someone runs `ALTER TABLE` directly in PostgreSQL without updating the YAML,
the compiler generates SQL that fails silently at runtime.

**Task:**
Add an optional `_check_schema_drift()` method to `SemanticLayerCompiler.__init__`.
Query `information_schema.columns` and compare against LinkML-declared columns.
Raise `SemanticLayerError` on mismatch. Controlled by an env flag `SL_DRIFT_CHECK=1`.

**Files to touch:**
- `sl/compiler.py` — add `_check_schema_drift()`, call from `__init__`
- `sl/config.py` — add `DRIFT_CHECK = os.getenv("SL_DRIFT_CHECK", "0") == "1"`

**Acceptance criteria:**
- [ ] Running with `SL_DRIFT_CHECK=1` after a column rename in Postgres raises a clear error
- [ ] Running without the flag is unchanged (backward compatible)
- [ ] Error message names the table, the declared column, and that it was not found in the DB

---

### TICKET-002 · Metric and dimension aliases
**Priority:** High
**Effort:** M (1–2 days)
**Labels:** metamodel, compiler, breaking-change-prevention

**Context:**
Renaming a dimension (e.g., `order_date` → `placed_at`) breaks every downstream
dashboard without any migration path. No alias mechanism exists.

**Task:**
1. Add `aliases: list[str]` field to `Dimension` and `Metric` classes in `schema/semantic_layer.yaml`
2. Regenerate `sl/sl_models.py` with `gen-pydantic`
3. In `SemanticLayerCompiler.__init__`, build a reverse alias map
4. In `compile()`, resolve alias names before lookup

**Files to touch:**
- `schema/semantic_layer.yaml` — add `aliases` slot to `Dimension` and `Metric`
- `sl/sl_models.py` — regenerate (`uv run gen-pydantic schema/semantic_layer.yaml`)
- `sl/compiler.py` — build `self._alias_map` in `__init__`, resolve in `compile()`

**Acceptance criteria:**
- [ ] `--by placed_at` resolves to `order_date` without error when alias is declared
- [ ] `--metrics revenue` resolves to `net_revenue` when alias is declared
- [ ] Alias appears in `linkml-validate` output if wrongly typed

---

### TICKET-003 · Metric semantic versioning
**Priority:** High
**Effort:** M (1–2 days)
**Labels:** metamodel, governance, compliance

**Context:**
When a formula changes there is no version history. Reports cannot be traced to
a specific formula version. Required for SOX and audit compliance.

**Task:**
1. Add `version: string` and `changelog: list[ChangeEntry]` to `Metric` in the metamodel
2. Add `ChangeEntry` class with `version`, `date`, `change` fields
3. Compiler logs the active version at startup
4. `compile()` embeds version as a SQL comment header

**Files to touch:**
- `schema/semantic_layer.yaml` — add `version`, `changelog`, `ChangeEntry` class
- `sl/sl_models.py` — regenerate
- `sl/compiler.py` — log version at load, embed in SQL comment
- `semantic/retail_metrics.yaml` — add `version: 1.0.0` to each metric

**Acceptance criteria:**
- [ ] Every metric in `retail_metrics.yaml` has `version:` field
- [ ] Generated SQL includes `-- metric: net_revenue v1.0.0` header comment
- [ ] `linkml-validate` rejects a metric with no `version:`

---

### TICKET-004 · Pluggable column resolver
**Priority:** Medium
**Effort:** L (3–4 days)
**Labels:** compiler, architecture, adoption

**Context:**
The column oracle is hardcoded to `SchemaView("schema/retail.yaml")`.
Teams using dbt, raw SQL, or Avro schemas cannot use the compiler without
rewriting their schema in LinkML. This is the main adoption barrier.

**Task:**
1. Define `ColumnResolver` Protocol in `sl/resolvers.py`
2. Move current implementation into `LinkMLResolver`
3. Implement `DBIntrospectResolver` (queries `information_schema`)
4. Implement `DbtResolver` (reads dbt `schema.yml`)
5. Add `column_resolver:` field to `SemanticLayer` root in the metamodel
6. `SemanticLayerCompiler` selects the resolver based on that field

**Files to touch:**
- `sl/resolvers.py` — new file: `ColumnResolver` Protocol + 3 implementations
- `sl/compiler.py` — inject resolver, replace `self.data` calls
- `schema/semantic_layer.yaml` — add `column_resolver` enum field to `SemanticLayer`
- `sl/sl_models.py` — regenerate

**Acceptance criteria:**
- [ ] `column_resolver: linkml` works identically to current behaviour
- [ ] `column_resolver: db_introspect` resolves columns without a YAML schema file
- [ ] `column_resolver: dbt` reads columns from a dbt `schema.yml`
- [ ] Wrong column name still raises `SemanticLayerError` with all three resolvers

---

### TICKET-005 · CI/CD pipeline integration
**Priority:** Medium
**Effort:** S (< 1 day)
**Labels:** devops, governance

**Context:**
Currently broken metrics can be merged into the main branch undetected.
Governance gaps are only discovered when `catalog.py` is run manually.

**Task:**
1. Add `python -m sl.validate` command that loads the compiler and exits 0/1
2. Add `python -m sl.gaps --fail-on-gap` that exits 1 if any SKOS concept
   has no APPROVED metric
3. Write GitHub Actions workflow file

**Files to touch:**
- `sl/validate.py` — new file: loads compiler, runs all static checks, prints summary
- `sl/gaps.py` — new file: runs SPARQL gap query, exits 1 if gaps found
- `.github/workflows/metrics-ci.yml` — new file

```yaml
# .github/workflows/metrics-ci.yml
name: Metrics CI
on: [push, pull_request]
jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: astral-sh/setup-uv@v3
      - run: uv sync
      - run: uv run python -m sl.validate
      - run: uv run python -m sl.gaps --fail-on-gap
```

**Acceptance criteria:**
- [ ] `python -m sl.validate` exits 0 on current codebase
- [ ] Introducing a typo in a column name causes `validate` to exit 1
- [ ] `python -m sl.gaps --fail-on-gap` exits 1 because `return_rate` is DRAFT
- [ ] GitHub Actions workflow runs both checks on every PR

---

## Milestone 2 — Multi-Warehouse SQL

---

### TICKET-006 · SQL dialect abstraction layer
**Priority:** Critical
**Effort:** L (3–5 days)
**Labels:** compiler, multi-warehouse

**Context:**
`date_trunc('month', col)::date` and `FILTER (WHERE ...)` are PostgreSQL-specific.
The compiler cannot target BigQuery, Snowflake, Redshift, or DuckDB.
This is the most commercially important feature after the UI.

**Task:**
1. Create `sl/dialects.py` with a `DIALECTS` dict mapping dialect names to SQL templates
2. Add `dialect:` field to `SemanticLayer` root in the metamodel (default: `postgresql`)
3. Replace hardcoded SQL fragments in `compiler.py` with dialect template calls
4. Add `dialect:` to `semantic/retail_metrics.yaml`

**Dialects to implement:** `postgresql`, `bigquery`, `snowflake`, `duckdb`

**Files to touch:**
- `sl/dialects.py` — new file: dialect template registry
- `sl/compiler.py` — replace `date_trunc`, `FILTER`, `::date`, `FULL OUTER JOIN` with dialect calls
- `schema/semantic_layer.yaml` — add `dialect` enum to `SemanticLayer`
- `sl/sl_models.py` — regenerate
- `semantic/retail_metrics.yaml` — add `dialect: postgresql`

**Acceptance criteria:**
- [ ] All existing tests pass with `dialect: postgresql` (no regression)
- [ ] `dialect: duckdb` produces valid DuckDB SQL (testable with DuckDB in-process)
- [ ] `dialect: bigquery` produces valid BigQuery SQL (syntax check only, no live test required)
- [ ] Wrong dialect name fails at YAML validation, not at runtime

---

### TICKET-007 · Multi-dialect compliance tests
**Priority:** Medium
**Effort:** M (2 days)
**Labels:** testing, multi-warehouse

**Context:**
`sl/check.py` runs reference SQL against PostgreSQL only.
When dialect support is added (TICKET-006), compliance must be verified per dialect.

**Task:**
Add a DuckDB in-process compliance test that runs the same checks as `sl/check.py`
against an in-memory DuckDB loaded with the same seed data.

**Files to touch:**
- `sl/check_duckdb.py` — new file: DuckDB compliance test
- `data/retail_seed.yaml` — no changes needed
- `pyproject.toml` — add `duckdb` as optional dev dependency

**Acceptance criteria:**
- [ ] `python -m sl.check_duckdb` passes with the same numbers as `sl/check.py`
- [ ] Fan-out protection test: same naive vs. semantic layer comparison

---

## Milestone 3 — REST API Layer

---

### TICKET-008 · FastAPI service skeleton
**Priority:** Critical
**Effort:** M (2–3 days)
**Labels:** api, backend

**Context:**
The compiler is a library. A REST API is required to enable the UI,
BI tool integrations, and AI agent calls.

**Task:**
Create `sl/api.py` with FastAPI. Mount the compiler as a singleton.
Implement the core endpoints listed below.

**Endpoints (MVP):**
```
GET  /metrics                    list all metrics
GET  /metrics/{name}             metric detail + concept definition from ontology
POST /compile                    returns SQL string
POST /query                      returns SQL + results
GET  /governance/gaps            SPARQL gap report
GET  /ontology/concepts          SKOS concepts for UI dropdowns
```

**Files to touch:**
- `sl/api.py` — new file
- `pyproject.toml` — add `fastapi`, `uvicorn` dependencies
- `sl/config.py` — add `API_PORT = int(os.getenv("API_PORT", "8000"))`

**Run command:**
```bash
uv run uvicorn sl.api:app --reload
```

**Acceptance criteria:**
- [ ] `GET /metrics` returns all 5 metrics with status and owner
- [ ] `POST /query` with valid metrics + dimensions returns rows
- [ ] `POST /query` with a DRAFT metric returns HTTP 422 with clear message
- [ ] `GET /governance/gaps` returns `["Return rate"]`
- [ ] OpenAPI docs available at `/docs`

---

### TICKET-009 · Git-backed metric store
**Priority:** High
**Effort:** L (3 days)
**Labels:** api, governance, audit

**Context:**
The API needs to write metric changes back to `retail_metrics.yaml`.
Every change must be a Git commit — the full audit trail lives in Git history.

**Task:**
1. Add `MetricStore` class that wraps file read/write with git operations
2. API endpoints that modify metrics call `MetricStore` instead of editing YAML directly
3. Every commit records author (from API auth header), timestamp, and change description

**Files to touch:**
- `sl/store.py` — new file: `MetricStore` class using `subprocess` git calls
- `sl/api.py` — replace direct YAML writes with `MetricStore` calls

**Acceptance criteria:**
- [ ] `PATCH /metrics/return_rate/status` creates a git commit with the change
- [ ] `git log` shows author and message for every metric change
- [ ] Reverting the commit restores the previous metric state

---

## Milestone 4 — UI / Metric Portal

---

### TICKET-010 · Metric Registry screen
**Priority:** High
**Effort:** M (2–3 days)
**Labels:** frontend, ui

**Context:**
The first screen users see. A table of all metrics with status badges,
owner, concept, and last certified date.

**Dependencies:** TICKET-008 (needs `GET /metrics`)

**Task:**
React component that calls `GET /metrics` and renders a sortable, filterable table.
Status badge colours: green=APPROVED, yellow=DRAFT, grey=DEPRECATED.

**Acceptance criteria:**
- [ ] All 5 metrics visible with correct status badges
- [ ] Filter by status works
- [ ] Clicking a metric opens the detail view

---

### TICKET-011 · Metric Editor (form-based)
**Priority:** High
**Effort:** L (3–4 days)
**Labels:** frontend, ui

**Context:**
Metric owners must be able to create and edit metrics without touching YAML.
The form generates valid YAML under the hood.

**Dependencies:** TICKET-008, TICKET-009

**Task:**
React form with fields: name, label, description, type (SIMPLE/RATIO),
measure/numerator/denominator dropdowns, concept dropdown (from `GET /ontology/concepts`),
status, owner, unit, synonyms.
On submit, calls `POST /metrics` or `PATCH /metrics/{name}`.

**Acceptance criteria:**
- [ ] Creating a valid SIMPLE metric via form writes correct YAML
- [ ] Creating a RATIO metric without denominator is rejected with inline validation
- [ ] Concept dropdown is populated from ontology SKOS concepts

---

### TICKET-012 · Governance Gap Dashboard
**Priority:** High
**Effort:** S (1 day)
**Labels:** frontend, governance, ui

**Dependencies:** TICKET-008 (needs `GET /governance/gaps`)

**Task:**
React screen that calls `GET /governance/gaps` and renders
a list of all SKOS concepts with coverage indicators.

```
✓ Net Revenue          → APPROVED  (finance)
✓ Order Volume         → APPROVED  (finance)
✗ Return Rate          → DRAFT     (operations)  [Assign owner] [View metric]
```

**Acceptance criteria:**
- [ ] All 5 KPI concepts shown with correct coverage status
- [ ] `Return Rate` shown as a gap with a call-to-action
- [ ] Clicking a gap metric opens the editor pre-filled with the concept

---

### TICKET-013 · Query Playground
**Priority:** Medium
**Effort:** M (2 days)
**Labels:** frontend, ui

**Dependencies:** TICKET-008 (needs `POST /query`)

**Task:**
React screen: multi-select for metrics, multi-select for dimensions, grain dropdown,
optional WHERE filters. Run button calls `POST /query`.
Shows results as a table. Toggle to show SQL.

**Acceptance criteria:**
- [ ] Running net_revenue + order_count by order_date returns a table
- [ ] "Show SQL" reveals the compiled CTE query
- [ ] Requesting a DRAFT metric shows a governance error message, not a crash

---

### TICKET-014 · Approval workflow
**Priority:** High
**Effort:** L (3–5 days)
**Labels:** frontend, governance, enterprise

**Context:**
The most important commercial feature. Metric owners submit for approval.
Data stewards certify. Every decision is recorded.

**Dependencies:** TICKET-008, TICKET-009, TICKET-010

**Task:**
1. Add `PENDING_REVIEW` to `MetricStatus` enum in the metamodel
2. API: `PATCH /metrics/{name}/status` with role check
3. API: `POST /metrics/{name}/approve` (data steward only)
4. UI: "Submit for approval" button on metric detail screen
5. UI: Approval queue screen for data stewards
6. Notification: email or Slack webhook on status change

**Files to touch:**
- `schema/semantic_layer.yaml` — add `PENDING_REVIEW` to `MetricStatus`
- `sl/sl_models.py` — regenerate
- `sl/api.py` — add approval endpoints with role check
- `sl/store.py` — add `approve_metric()` with git commit
- Frontend: approval queue screen

**Acceptance criteria:**
- [ ] Metric owner can submit `return_rate` for approval
- [ ] `return_rate` appears in data steward's approval queue
- [ ] Approving creates a git commit and changes status to APPROVED
- [ ] Compiler immediately respects new APPROVED status
- [ ] Rejecting requires a reason, which is stored in the changelog

---

## Milestone 5 — Enterprise Governance

---

### TICKET-015 · Role-based access control
**Priority:** High
**Effort:** L (3 days)
**Labels:** security, enterprise, api

**Task:**
Add JWT-based auth to the FastAPI service.
Define roles: `analyst`, `metric_owner`, `data_steward`, `admin`.
Enforce at endpoint level:
- `POST /compile` with DRAFT metric: requires `data_steward` or `admin`
- `POST /metrics`: requires `metric_owner`
- `POST /metrics/{name}/approve`: requires `data_steward`

**Files to touch:**
- `sl/auth.py` — new file: JWT decode, role extraction
- `sl/api.py` — add `Depends(require_role(...))` to protected endpoints

**Acceptance criteria:**
- [ ] `analyst` calling `POST /compile` with a DRAFT metric gets HTTP 403
- [ ] `data_steward` can approve metrics
- [ ] Unauthenticated requests to all endpoints get HTTP 401

---

### TICKET-016 · Metric lineage graph
**Priority:** Medium
**Effort:** L (4 days)
**Labels:** ui, governance, observability

**Context:**
Answers: *"where does this number come from, all the way down to the raw table?"*

**Task:**
1. API: `GET /metrics/{name}/lineage` — returns a graph of nodes and edges:
   `concept → metric → measure → columns → table`
2. UI: render the graph using a React graph library (e.g., React Flow)

**Acceptance criteria:**
- [ ] `GET /metrics/net_revenue/lineage` returns correct node graph
- [ ] Graph shows: `rtl:NetRevenue → net_revenue → net_line_revenue → quantity, unit_price, discount → OrderItem`
- [ ] UI renders the graph visually

---

### TICKET-017 · Metric impact analysis
**Priority:** Medium
**Effort:** M (2 days)
**Labels:** governance, compiler

**Context:**
Before deprecating a metric, teams need to know what breaks.

**Task:**
1. API: `GET /metrics/{name}/impact` — returns list of dependent artifacts
2. Scan: Postgres views that use the metric, `agent_context.json` references,
   any saved queries in the system

**Acceptance criteria:**
- [ ] `GET /metrics/net_revenue/impact` returns the 3 Postgres views that depend on it
- [ ] Response includes a human-readable warning if the metric is used in production views

---

### TICKET-018 · Collibra / data catalog integration
**Priority:** Low
**Effort:** XL (5+ days)
**Labels:** enterprise, integration

**Context:**
Large enterprises already have Collibra or Atlan as their governance system.
This integration allows metric status and business glossary to be sourced from there.

**Task:**
1. Create `sl/integrations/collibra.py` with Collibra REST API client
2. `CollibraConnector.get_approved_concepts()` — fetch approved terms
3. `CollibraConnector.sync_metric_status()` — push certification status back
4. Add `governance_source: collibra | yaml` config option

**Acceptance criteria:**
- [ ] With `governance_source: collibra`, metric status is pulled from Collibra API
- [ ] Approving a metric in the UI pushes the status back to Collibra
- [ ] Falls back to YAML if Collibra API is unreachable

---

## Milestone 6 — Ecosystem Integrations

---

### TICKET-019 · dbt integration
**Priority:** High
**Effort:** L (3–4 days)
**Labels:** integration, adoption

**Context:**
Most data teams use dbt. The dbt resolver from TICKET-004 reads column names.
This ticket goes further: automatically register dbt models as semantic layer entities.

**Task:**
1. Parse dbt `manifest.json` to extract models, columns, and relationships
2. Auto-generate entity + join declarations in a `entities_from_dbt.yaml` file
3. Merge with hand-written `retail_metrics.yaml`

**Acceptance criteria:**
- [ ] Running `python -m sl.import_dbt --project ../my_dbt_project` generates entity YAML
- [ ] Generated entities pass `linkml-validate`
- [ ] Compiler uses dbt-generated entities alongside hand-written ones

---

### TICKET-020 · OpenTelemetry observability
**Priority:** Low
**Effort:** S (1 day)
**Labels:** observability, ops

**Task:**
Instrument `compile()` and `run()` with OpenTelemetry spans.
Emit: metric names requested, warehouse dialect, compilation time, query execution time,
whether governance gate was triggered.

**Files to touch:**
- `sl/compiler.py` — add `@trace_span` decorator to `compile()` and `run()`
- `sl/telemetry.py` — new file: OpenTelemetry setup
- `pyproject.toml` — add `opentelemetry-sdk` dependency

**Acceptance criteria:**
- [ ] Every `compile()` call emits a span with metric names and compilation time
- [ ] Governance gate triggers are recorded as span events
- [ ] Spans visible in a local Jaeger instance

---

## Milestone 7 — AI & Agent Layer

---

### TICKET-021 · Natural language to metric query endpoint
**Priority:** Medium
**Effort:** L (3–4 days)
**Labels:** ai, api

**Context:**
`catalog.py` already resolves synonyms via SPARQL.
This ticket wraps that into a full NL→SQL→result pipeline.

**Task:**
1. API: `POST /ask` accepts `{ "question": "string" }`
2. Extract keywords → run `find_metric()` SPARQL for metric resolution
3. Use LLM (via API) only for dimension/grain extraction from the question
4. Call `compile()` + `run()`, return results

**Acceptance criteria:**
- [ ] `POST /ask {"question": "What was our turnover by region last month?"}` returns correct rows
- [ ] "turnover" resolves to `net_revenue` via SPARQL (not LLM)
- [ ] "region" resolves to `customer_region` from `agent_context.json`
- [ ] Unknown words return: `{"error": "no metric found for 'churn'"}`

---

### TICKET-022 · Agent context auto-refresh
**Priority:** Low
**Effort:** S (< 1 day)
**Labels:** ai, ops

**Context:**
`build/agent_context.json` is built manually. When a metric is approved,
the context is stale until `catalog.py` is run again.

**Task:**
Add a file watcher (using `watchfiles`) that re-runs `catalog.py` whenever
`semantic/retail_metrics.yaml` or `ontology/retail.ttl` changes.
Alternatively, trigger refresh at the end of `MetricStore.approve_metric()`.

**Files to touch:**
- `sl/store.py` — call `rebuild_catalog()` after every metric write
- `sl/catalog.py` — extract rebuild logic into a callable function

**Acceptance criteria:**
- [ ] Approving `return_rate` via the API immediately updates `agent_context.json`
- [ ] `build/agent_context.json` no longer contains DRAFT metrics after approval

---

### TICKET-023 · Metric explanation endpoint
**Priority:** Low
**Effort:** S (1 day)
**Labels:** ai, api

**Task:**
`GET /metrics/{name}/explain` returns a human-readable explanation combining:
- metric label + description (from YAML)
- business meaning (from ontology `skos:definition`)
- formula + entity + filters
- owner + status + version + last certified date

**Acceptance criteria:**
- [ ] Response for `net_revenue` includes both the YAML description and the ontology definition
- [ ] Response is plain English, not JSON — suitable for LLM context injection

---

## Ticket Summary

| ID | Title | Milestone | Effort | Priority |
|---|---|---|---|---|
| TICKET-001 | Live schema drift detection | 1 | S | Critical |
| TICKET-002 | Metric and dimension aliases | 1 | M | High |
| TICKET-003 | Metric semantic versioning | 1 | M | High |
| TICKET-004 | Pluggable column resolver | 1 | L | Medium |
| TICKET-005 | CI/CD pipeline integration | 1 | S | Medium |
| TICKET-006 | SQL dialect abstraction layer | 2 | L | Critical |
| TICKET-007 | Multi-dialect compliance tests | 2 | M | Medium |
| TICKET-008 | FastAPI service skeleton | 3 | M | Critical |
| TICKET-009 | Git-backed metric store | 3 | L | High |
| TICKET-010 | Metric Registry screen | 4 | M | High |
| TICKET-011 | Metric Editor (form-based) | 4 | L | High |
| TICKET-012 | Governance Gap Dashboard | 4 | S | High |
| TICKET-013 | Query Playground | 4 | M | Medium |
| TICKET-014 | Approval workflow | 4 | L | High |
| TICKET-015 | Role-based access control | 5 | L | High |
| TICKET-016 | Metric lineage graph | 5 | L | Medium |
| TICKET-017 | Metric impact analysis | 5 | M | Medium |
| TICKET-018 | Collibra integration | 5 | XL | Low |
| TICKET-019 | dbt integration | 6 | L | High |
| TICKET-020 | OpenTelemetry observability | 6 | S | Low |
| TICKET-021 | NL-to-metric query endpoint | 7 | L | Medium |
| TICKET-022 | Agent context auto-refresh | 7 | S | Low |
| TICKET-023 | Metric explanation endpoint | 7 | S | Low |
