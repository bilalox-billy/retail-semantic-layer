# TICKET-008 · FastAPI Service Skeleton — Implementation Guide

> **Goal:** You will wrap the `SemanticLayerCompiler` in a FastAPI application.
> The API exposes 6 endpoints that the UI, BI tools, and AI agents will call.
> The compiler is a singleton — loaded once at startup, shared across all requests.
>
> **This guide tells you exactly what to write and where to put it.
> You write every line yourself.**

---

## Why this matters — before you start

Right now the compiler is a CLI tool. Everything that wants to use it must:
- Be Python
- Run in the same process
- Read `retail_metrics.yaml` directly

After this ticket, any tool — a React dashboard, a Power BI connector, an AI
agent, a Slack bot — can call the semantic layer over HTTP:

```
Before:   Python CLI only
  uv run python -m sl.query --metrics net_revenue --by order_date

After:    HTTP API, any language, any tool
  POST /query
  {"metrics": ["net_revenue"], "dimensions": ["order_date"], "grain": "month"}
  → {"sql": "...", "columns": [...], "rows": [[...]]}
```

---

## Endpoints to implement

| Method | Path | What it does |
|---|---|---|
| `GET` | `/metrics` | List all metrics with name, label, status, owner, version |
| `GET` | `/metrics/{name}` | Full metric detail + concept definition from ontology |
| `POST` | `/compile` | Returns the generated SQL string (no execution) |
| `POST` | `/query` | Returns SQL + column names + result rows |
| `GET` | `/governance/gaps` | SPARQL gap report: concepts with no APPROVED metric |
| `GET` | `/ontology/concepts` | SKOS concepts for UI dropdowns |

---

## Files you will touch (in order)

| Step | File | What you do |
|---|---|---|
| 1 | `pyproject.toml` | Add `fastapi`, `uvicorn` dependencies |
| 2 | `sl/config.py` | Add `API_PORT` |
| 3 | `sl/api.py` | **New file** — the full FastAPI application |
| 4 | `tests/test_api.py` | Formal tests using FastAPI's `TestClient` |

---

## Step 1 — Add dependencies to `pyproject.toml`

Open `pyproject.toml`. Find the `dependencies` list:

```toml
dependencies = [
    "duckdb>=2.0.1",
    "linkml>=1.12.1",
    "psycopg[binary]>=3.3.9",
    "pyyaml>=6.0.4",
    "rdflib>=7.6.0",
]
```

Add `fastapi` and `uvicorn`:

```toml
dependencies = [
    "duckdb>=2.0.1",
    "fastapi>=0.115.0",
    "linkml>=1.12.1",
    "psycopg[binary]>=3.3.9",
    "pyyaml>=6.0.4",
    "rdflib>=7.6.0",
    "uvicorn[standard]>=0.30.0",
]
```

Then install:

```bash
uv sync
```

---

## Step 2 — Add `API_PORT` to `sl/config.py`

Open `sl/config.py`. Add one line at the end:

```python
API_PORT = int(os.getenv("API_PORT", "8000"))
```

---

## Step 3 — Create `sl/api.py`

Create the file `sl/api.py`. Write it section by section as shown below.

```python
"""
TICKET-008: FastAPI service skeleton.

The SemanticLayerCompiler is loaded once at startup and shared across all
requests. The catalog (RDF graph + SPARQL) is also loaded once.

Run with:
    uv run uvicorn sl.api:app --reload --port 8000
"""
from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from sl.compiler import SemanticLayerCompiler, SemanticLayerError
from sl.config import BUILD, ONTOLOGY, SL_SCHEMA

logger = logging.getLogger(__name__)


# ── Singleton state ───────────────────────────────────────────────────────────
# These are populated once at startup by the lifespan handler.

_compiler: SemanticLayerCompiler | None = None
_graph = None       # rdflib Graph — the merged ontology + metrics graph


def get_compiler() -> SemanticLayerCompiler:
    if _compiler is None:
        raise RuntimeError("Compiler not initialised — lifespan did not run")
    return _compiler


def get_graph():
    if _graph is None:
        raise RuntimeError("RDF graph not initialised — lifespan did not run")
    return _graph


# ── Lifespan (startup / shutdown) ─────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Load the compiler and RDF catalog once at startup."""
    global _compiler, _graph

    logger.info("Loading SemanticLayerCompiler...")
    _compiler = SemanticLayerCompiler()
    logger.info("Compiler loaded: %d metrics", len(_compiler.metrics))

    logger.info("Loading RDF catalog...")
    _graph = _build_graph(_compiler)
    logger.info("RDF graph loaded: %d triples", len(_graph))

    yield   # server runs here

    # Shutdown: nothing to clean up for now
    logger.info("Shutting down API")


def _build_graph(sl: SemanticLayerCompiler):
    """Build the same merged RDF graph as catalog.py, but inline."""
    from rdflib import Graph, Literal, Namespace, RDF, URIRef
    from rdflib.namespace import DCTERMS, SKOS
    from linkml_runtime.utils.schemaview import SchemaView

    SL_NS = Namespace("https://example.org/semantic-layer/")
    sv = SchemaView(str(SL_SCHEMA))
    expand = lambda curie: URIRef(sv.expand_curie(curie))

    g = Graph().parse(ONTOLOGY)
    g.bind("sl", SL_NS)
    g.bind("rtl", Namespace("https://example.org/retail/ontology#"))

    for m in sl.metrics.values():
        node = SL_NS[f"metric/{m.name}"]
        g.add((node, RDF.type, SL_NS.Metric))
        g.add((node, SL_NS.name, Literal(m.name)))
        g.add((node, SKOS.prefLabel, Literal(m.label)))
        g.add((node, SKOS.definition, Literal(m.description)))
        g.add((node, SL_NS.status, Literal(m.status)))
        g.add((node, DCTERMS.creator, Literal(m.owner)))
        g.add((node, SL_NS.implementsConcept, expand(m.concept)))
        for s in m.synonyms or []:
            g.add((node, SKOS.altLabel, Literal(s)))

    return g


# ── App ───────────────────────────────────────────────────────────────────────

app = FastAPI(
    title="Semantic Layer API",
    description="Query certified business metrics. Generated SQL is dialect-aware and governance-gated.",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],       # tighten in production (TICKET-015)
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── Request / response models ─────────────────────────────────────────────────

class CompileRequest(BaseModel):
    metrics: list[str]
    dimensions: list[str] = []
    grain: str = "month"
    where: dict[str, str] = {}
    allow_draft: bool = False


class CompileResponse(BaseModel):
    sql: str


class QueryRequest(BaseModel):
    metrics: list[str]
    dimensions: list[str] = []
    grain: str = "month"
    where: dict[str, str] = {}
    allow_draft: bool = False


class QueryResponse(BaseModel):
    sql: str
    columns: list[str]
    rows: list[list[Any]]


class MetricSummary(BaseModel):
    name: str
    label: str
    status: str
    owner: str
    version: str
    type: str
    concept: str
    unit: Optional[str] = None


class MetricDetail(MetricSummary):
    description: str
    synonyms: list[str]
    aliases: list[str]
    concept_definition: Optional[str] = None


class GapItem(BaseModel):
    concept_label: str
    concept_uri: str
    has_approved_metric: bool
    metric_name: Optional[str] = None


class ConceptItem(BaseModel):
    uri: str
    label: str
    definition: Optional[str] = None


# ── Endpoints ─────────────────────────────────────────────────────────────────

@app.get("/metrics", response_model=list[MetricSummary], tags=["Metrics"])
def list_metrics():
    """List all metrics with their governance status."""
    sl = get_compiler()
    return [
        MetricSummary(
            name=m.name,
            label=m.label,
            status=m.status,
            owner=m.owner,
            version=getattr(m, "version", "unversioned"),
            type=m.type,
            concept=m.concept,
            unit=getattr(m, "unit", None),
        )
        for m in sl.metrics.values()
    ]


@app.get("/metrics/{name}", response_model=MetricDetail, tags=["Metrics"])
def get_metric(name: str):
    """Full metric detail including concept definition from the ontology."""
    sl = get_compiler()
    g = get_graph()

    if name not in sl.metrics:
        raise HTTPException(status_code=404, detail=f"Metric '{name}' not found")

    m = sl.metrics[name]

    # Look up the concept's skos:definition from the RDF graph
    from rdflib import Literal as RDFLiteral
    from rdflib.namespace import SKOS
    from linkml_runtime.utils.schemaview import SchemaView
    from rdflib import URIRef

    sv = SchemaView(str(SL_SCHEMA))
    concept_uri = URIRef(sv.expand_curie(m.concept))
    concept_def = g.value(concept_uri, SKOS.definition)

    return MetricDetail(
        name=m.name,
        label=m.label,
        description=m.description,
        status=m.status,
        owner=m.owner,
        version=getattr(m, "version", "unversioned"),
        type=m.type,
        concept=m.concept,
        unit=getattr(m, "unit", None),
        synonyms=list(m.synonyms or []),
        aliases=list(getattr(m, "aliases", None) or []),
        concept_definition=str(concept_def) if concept_def else None,
    )


@app.post("/compile", response_model=CompileResponse, tags=["Query"])
def compile_metrics(req: CompileRequest):
    """Compile a metric query to SQL without executing it.
    Useful for previewing SQL before running, or for embedding in BI tools.
    """
    sl = get_compiler()
    try:
        sql = sl.compile(
            metrics=req.metrics,
            dimensions=req.dimensions,
            grain=req.grain,
            where=req.where,
            allow_draft=req.allow_draft,
        )
        return CompileResponse(sql=sql)
    except SemanticLayerError as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.post("/query", response_model=QueryResponse, tags=["Query"])
def query_metrics(req: QueryRequest):
    """Compile and execute a metric query. Returns SQL, column names, and rows."""
    sl = get_compiler()
    try:
        sql = sl.compile(
            metrics=req.metrics,
            dimensions=req.dimensions,
            grain=req.grain,
            where=req.where,
            allow_draft=req.allow_draft,
        )
        cols, rows = sl.run(sql)
        return QueryResponse(
            sql=sql,
            columns=list(cols),
            rows=[list(row) for row in rows],
        )
    except SemanticLayerError as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.get("/governance/gaps", response_model=list[GapItem], tags=["Governance"])
def governance_gaps():
    """Return all SKOS KPI concepts with their metric coverage status.
    Concepts without an APPROVED metric are the governance gaps.
    """
    g = get_graph()

    PREFIXES = """
    PREFIX sl:   <https://example.org/semantic-layer/>
    PREFIX rtl:  <https://example.org/retail/ontology#>
    PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
    """

    # All concepts in the KPI scheme
    q_all = PREFIXES + """
    SELECT ?concept ?label WHERE {
        ?concept a skos:Concept ;
                 skos:inScheme rtl:KpiScheme ;
                 skos:prefLabel ?label .
    }"""

    # Concepts that have an APPROVED metric
    q_covered = PREFIXES + """
    SELECT ?concept ?metricName WHERE {
        ?m sl:implementsConcept ?concept ;
           sl:status "APPROVED" ;
           sl:name ?metricName .
    }"""

    covered = {
        str(r.concept): str(r.metricName)
        for r in g.query(q_covered)
    }

    gaps = []
    for r in g.query(q_all):
        uri = str(r.concept)
        metric_name = covered.get(uri)
        gaps.append(GapItem(
            concept_label=str(r.label),
            concept_uri=uri,
            has_approved_metric=metric_name is not None,
            metric_name=metric_name,
        ))

    return sorted(gaps, key=lambda x: (not x.has_approved_metric, x.concept_label))


@app.get("/ontology/concepts", response_model=list[ConceptItem], tags=["Ontology"])
def list_concepts():
    """List all SKOS concepts from the ontology for use in UI dropdowns."""
    g = get_graph()

    from rdflib.namespace import SKOS

    PREFIXES = """
    PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
    PREFIX rtl:  <https://example.org/retail/ontology#>
    """

    q = PREFIXES + """
    SELECT ?concept ?label ?definition WHERE {
        ?concept a skos:Concept ;
                 skos:inScheme rtl:KpiScheme ;
                 skos:prefLabel ?label .
        OPTIONAL { ?concept skos:definition ?definition }
    }
    ORDER BY ?label"""

    return [
        ConceptItem(
            uri=str(r.concept),
            label=str(r.label),
            definition=str(r.definition) if r.definition else None,
        )
        for r in g.query(q)
    ]
```

---

## Step 4 — Run the server

```bash
uv run uvicorn sl.api:app --reload --port 8000
```

Then open your browser:
- **API docs (Swagger UI):** http://localhost:8000/docs
- **Alternative docs (ReDoc):** http://localhost:8000/redoc

**Quick smoke tests with curl:**

```bash
# List all metrics
curl http://localhost:8000/metrics

# Get one metric
curl http://localhost:8000/metrics/net_revenue

# Compile (no execution)
curl -X POST http://localhost:8000/compile \
  -H "Content-Type: application/json" \
  -d '{"metrics": ["net_revenue"], "dimensions": ["order_date"], "grain": "month"}'

# Query (compile + run)
curl -X POST http://localhost:8000/query \
  -H "Content-Type: application/json" \
  -d '{"metrics": ["net_revenue", "order_count"], "dimensions": ["order_date"], "grain": "month"}'

# Governance gaps
curl http://localhost:8000/governance/gaps

# SKOS concepts
curl http://localhost:8000/ontology/concepts
```

---

## Step 5 — Write your own tests in `tests/test_api.py`

Create `tests/test_api.py`. FastAPI ships with a `TestClient` that calls the
app in-process without needing a running server:

```python
"""Tests for TICKET-008: FastAPI service skeleton."""
import pytest
from unittest.mock import patch
from fastapi.testclient import TestClient


# ── Setup ─────────────────────────────────────────────────────────────────────

@pytest.fixture(scope="module")
def client():
    """Create a TestClient with drift check disabled."""
    with patch("sl.compiler.DRIFT_CHECK", False):
        from sl.api import app
        with TestClient(app) as c:
            yield c


# ── GET /metrics ──────────────────────────────────────────────────────────────

def test_list_metrics_returns_all_five(client):
    resp = client.get("/metrics")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data) == 5
    names = {m["name"] for m in data}
    assert "net_revenue" in names
    assert "return_rate" in names


def test_list_metrics_includes_status_and_owner(client):
    resp = client.get("/metrics")
    assert resp.status_code == 200
    for m in resp.json():
        assert "status" in m
        assert "owner" in m
        assert "version" in m


def test_list_metrics_approved_count(client):
    resp = client.get("/metrics")
    approved = [m for m in resp.json() if m["status"] == "APPROVED"]
    assert len(approved) == 4   # net_revenue, order_count, average_order_value, active_customers


# ── GET /metrics/{name} ───────────────────────────────────────────────────────

def test_get_metric_detail(client):
    resp = client.get("/metrics/net_revenue")
    assert resp.status_code == 200
    data = resp.json()
    assert data["name"] == "net_revenue"
    assert "description" in data
    assert "concept" in data


def test_get_metric_includes_concept_definition(client):
    resp = client.get("/metrics/net_revenue")
    assert resp.status_code == 200
    # concept_definition comes from the ontology SKOS definition
    assert resp.json().get("concept_definition") is not None


def test_get_metric_unknown_returns_404(client):
    resp = client.get("/metrics/nonexistent_metric")
    assert resp.status_code == 404


# ── POST /compile ─────────────────────────────────────────────────────────────

def test_compile_returns_sql_string(client):
    resp = client.post("/compile", json={
        "metrics": ["net_revenue"],
        "dimensions": ["order_date"],
        "grain": "month",
    })
    assert resp.status_code == 200
    sql = resp.json()["sql"]
    assert "WITH" in sql
    assert "net_revenue" in sql


def test_compile_draft_metric_without_flag_returns_422(client):
    resp = client.post("/compile", json={
        "metrics": ["return_rate"],
    })
    assert resp.status_code == 422
    assert "DRAFT" in resp.json()["detail"]


def test_compile_draft_metric_with_allow_draft(client):
    resp = client.post("/compile", json={
        "metrics": ["return_rate"],
        "allow_draft": True,
    })
    assert resp.status_code == 200


def test_compile_unknown_metric_returns_422(client):
    resp = client.post("/compile", json={
        "metrics": ["nonexistent_metric"],
    })
    assert resp.status_code == 422


def test_compile_unknown_dimension_returns_422(client):
    resp = client.post("/compile", json={
        "metrics": ["net_revenue"],
        "dimensions": ["nonexistent_dim"],
    })
    assert resp.status_code == 422


# ── POST /query ───────────────────────────────────────────────────────────────

def test_query_returns_sql_columns_and_rows(client):
    resp = client.post("/query", json={
        "metrics": ["net_revenue", "order_count"],
        "dimensions": ["order_date"],
        "grain": "month",
    })
    assert resp.status_code == 200
    data = resp.json()
    assert "sql" in data
    assert "columns" in data
    assert "rows" in data
    assert len(data["rows"]) > 0


def test_query_columns_contain_metric_and_dimension_names(client):
    resp = client.post("/query", json={
        "metrics": ["net_revenue"],
        "dimensions": ["order_date"],
        "grain": "month",
    })
    assert resp.status_code == 200
    cols = resp.json()["columns"]
    assert "order_date" in cols
    assert "net_revenue" in cols


def test_query_draft_metric_blocked(client):
    resp = client.post("/query", json={"metrics": ["return_rate"]})
    assert resp.status_code == 422
    assert "DRAFT" in resp.json()["detail"]


# ── GET /governance/gaps ──────────────────────────────────────────────────────

def test_governance_gaps_returns_all_concepts(client):
    resp = client.get("/governance/gaps")
    assert resp.status_code == 200
    items = resp.json()
    assert len(items) == 5   # one per KPI concept in the ontology


def test_governance_gaps_return_rate_is_a_gap(client):
    resp = client.get("/governance/gaps")
    assert resp.status_code == 200
    gap_labels = [
        item["concept_label"]
        for item in resp.json()
        if not item["has_approved_metric"]
    ]
    # Return Rate is DRAFT — it has no APPROVED metric
    assert any("Return" in label for label in gap_labels)


def test_governance_gaps_net_revenue_is_covered(client):
    resp = client.get("/governance/gaps")
    assert resp.status_code == 200
    covered = [
        item for item in resp.json()
        if item["has_approved_metric"] and item["metric_name"] == "net_revenue"
    ]
    assert len(covered) == 1


# ── GET /ontology/concepts ────────────────────────────────────────────────────

def test_list_concepts_returns_skos_concepts(client):
    resp = client.get("/ontology/concepts")
    assert resp.status_code == 200
    items = resp.json()
    assert len(items) == 5   # 5 KPI concepts in retail.ttl
    for item in items:
        assert "uri" in item
        assert "label" in item


# ── OpenAPI docs ──────────────────────────────────────────────────────────────

def test_openapi_docs_available(client):
    resp = client.get("/docs")
    assert resp.status_code == 200


def test_openapi_schema_available(client):
    resp = client.get("/openapi.json")
    assert resp.status_code == 200
    schema = resp.json()
    assert "paths" in schema
    assert "/metrics" in schema["paths"]
    assert "/query" in schema["paths"]
```

---

## Step 6 — Run your tests

```bash
uv run pytest tests/test_api.py -v
```

Expected:

```
tests/test_api.py::test_list_metrics_returns_all_five               PASSED
tests/test_api.py::test_list_metrics_includes_status_and_owner      PASSED
tests/test_api.py::test_list_metrics_approved_count                 PASSED
tests/test_api.py::test_get_metric_detail                           PASSED
tests/test_api.py::test_get_metric_includes_concept_definition      PASSED
tests/test_api.py::test_get_metric_unknown_returns_404              PASSED
tests/test_api.py::test_compile_returns_sql_string                  PASSED
tests/test_api.py::test_compile_draft_metric_without_flag_returns_422 PASSED
tests/test_api.py::test_compile_draft_metric_with_allow_draft       PASSED
tests/test_api.py::test_compile_unknown_metric_returns_422          PASSED
tests/test_api.py::test_compile_unknown_dimension_returns_422       PASSED
tests/test_api.py::test_query_returns_sql_columns_and_rows          PASSED
tests/test_api.py::test_query_columns_contain_metric_and_dimension_names PASSED
tests/test_api.py::test_query_draft_metric_blocked                  PASSED
tests/test_api.py::test_governance_gaps_returns_all_concepts        PASSED
tests/test_api.py::test_governance_gaps_return_rate_is_a_gap        PASSED
tests/test_api.py::test_governance_gaps_net_revenue_is_covered      PASSED
tests/test_api.py::test_list_concepts_returns_skos_concepts         PASSED
tests/test_api.py::test_openapi_docs_available                      PASSED
tests/test_api.py::test_openapi_schema_available                    PASSED

20 passed in 2.1s
```

---

## Checklist — done when all of these are true

- [ ] `pyproject.toml`: `fastapi>=0.115.0` and `uvicorn[standard]>=0.30.0` added
- [ ] `uv sync` completed without errors
- [ ] `sl/config.py`: `API_PORT = int(os.getenv("API_PORT", "8000"))` added
- [ ] `sl/api.py` exists with all 6 endpoints
- [ ] `uv run uvicorn sl.api:app --reload` starts without errors
- [ ] `GET /metrics` returns 5 metrics
- [ ] `POST /query` with `net_revenue` returns rows
- [ ] `POST /query` with `return_rate` returns HTTP 422 (DRAFT gate)
- [ ] `GET /governance/gaps` shows Return Rate as a gap
- [ ] `/docs` loads the Swagger UI
- [ ] All 20 tests pass

---

## Common mistakes to avoid

**Mistake 1:** Creating the compiler inside each request handler.
`SemanticLayerCompiler()` reads and validates YAML, builds SchemaView, constructs
the alias maps — it takes ~200ms. At 100 req/s that is 20 seconds of wasted CPU
per second. Always create it once in the lifespan handler and share it via
`get_compiler()`.

**Mistake 2:** Raising a bare Python exception instead of `HTTPException`.
If `SemanticLayerError` escapes a handler it becomes an HTTP 500 (Internal Server
Error) with no useful message. Always catch it and re-raise as
`HTTPException(status_code=422, detail=str(e))`.

**Mistake 3:** Returning `rows` as tuples.
`psycopg` returns `list[tuple]`. JSON doesn't have tuples — serialize each row
as a list: `[list(row) for row in rows]`.

**Mistake 4:** Forgetting `scope="module"` on the test client fixture.
Without it, every test recreates the FastAPI app, reloads the compiler, and
re-parses the RDF graph — making the test suite 10x slower. The `scope="module"`
fixture creates the client once per file.

**Mistake 5:** Starting the server before DRIFT_CHECK consideration.
If `SL_DRIFT_CHECK=1` is set in your environment and PostgreSQL is not running,
the server will fail to start (the compiler raises `SemanticLayerError` in the
lifespan). Either start PostgreSQL first or leave `SL_DRIFT_CHECK` unset (the default).
