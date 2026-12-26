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

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from sl.auth import (
    DEMO_USERS, ROLE_COLOR, ROLE_DESCRIPTIONS, ROLE_RANK,
    create_token, optional_user, require_role,
)
from sl.compiler import SemanticLayerCompiler, SemanticLayerError
from sl.config import BUILD, ONTOLOGY, SL_SCHEMA, SL_DEFINITIONS, DBT_PROJECT_PATH
from sl.store import MetricStore, MetricStoreError

logger = logging.getLogger(__name__)


# ── Singleton state ───────────────────────────────────────────────────────────
# These are populated once at startup by the lifespan handler.

_compiler: SemanticLayerCompiler | None = None
_graph = None       # rdflib Graph — the merged ontology + metrics graph
_store: MetricStore | None = None



def get_compiler() -> SemanticLayerCompiler:
    if _compiler is None:
        raise RuntimeError("Compiler not initialised — lifespan did not run")
    return _compiler

def _reload_compiler() -> None:
    """Reload the compiler and RDF graph from disk after a write operation."""
    global _compiler, _graph
    _compiler = SemanticLayerCompiler()
    _graph = _build_graph(_compiler)
    logger.info("Compiler reloaded: %d metrics", len(_compiler.metrics))



def get_graph():
    if _graph is None:
        raise RuntimeError("RDF graph not initialised — lifespan did not run")
    return _graph

def get_store() -> MetricStore:
    if _store is None:
       raise RuntimeError("MetricStore not initialised — lifespan did not run")
    return _store


# ── Lifespan (startup / shutdown) ─────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Load the compiler and RDF catalog once at startup."""
    global _compiler, _graph, _store

    logger.info("Loading SemanticLayerCompiler...")
    _compiler = SemanticLayerCompiler()
    logger.info("Compiler loaded: %d metrics", len(_compiler.metrics))

    logger.info("Loading RDF catalog...")
    _graph = _build_graph(_compiler)
    logger.info("RDF graph loaded: %d triples", len(_graph))

    _store = MetricStore()
    logger.info("MetricStore ready")

    # TICKET-020: initialise OpenTelemetry (no-op when OTEL_ENABLED=0)
    from sl.telemetry import setup_telemetry
    setup_telemetry()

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
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ═══════════════════════════════════════════════════════════════════════════════
# AUTH ENDPOINTS  (TICKET-015)
# ═══════════════════════════════════════════════════════════════════════════════

class LoginRequest(BaseModel):
    username: str
    password: str


@app.post("/auth/token", tags=["Auth"])
def login(req: LoginRequest):
    """
    Exchange credentials for a JWT access token.

    Demo accounts:
    - alice / alice123   → analyst
    - bob / bob123       → metric_owner
    - carol / carol123   → data_steward
    - admin / admin123   → admin
    """
    return create_token(req.username, req.password)


@app.get("/auth/me", tags=["Auth"])
def whoami(user: dict = Depends(require_role("analyst", "metric_owner", "data_steward", "admin"))):
    """Return the currently authenticated user's profile and role."""
    return {
        "username": user.get("sub"),
        "name":     user.get("name"),
        "email":    user.get("email"),
        "role":     user.get("role"),
        "avatar":   user.get("avatar"),
        "role_description": ROLE_DESCRIPTIONS.get(user.get("role", ""), ""),
        "role_color":       ROLE_COLOR.get(user.get("role", ""), "#6b7280"),
    }


@app.get("/auth/roles", tags=["Auth"])
def list_roles():
    """Return all available roles with their descriptions (for the UI login screen)."""
    return [
        {
            "role":        role,
            "rank":        rank,
            "description": ROLE_DESCRIPTIONS.get(role, ""),
            "color":       ROLE_COLOR.get(role, "#6b7280"),
        }
        for role, rank in sorted(ROLE_RANK.items(), key=lambda x: x[1])
    ]


@app.get("/auth/demo-users", tags=["Auth"])
def demo_users():
    """List all demo accounts (username + role only — never expose passwords in prod)."""
    return [
        {
            "username": u,
            "name":     info["name"],
            "role":     info["role"],
            "avatar":   info["avatar"],
            "color":    ROLE_COLOR.get(info["role"], "#6b7280"),
            "description": ROLE_DESCRIPTIONS.get(info["role"], ""),
        }
        for u, info in DEMO_USERS.items()
    ]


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


class MeasureDetail(BaseModel):
    name: str
    entity: Optional[str] = None
    aggregation: Optional[str] = None
    expression: Optional[str] = None
    filter_dimension: Optional[str] = None
    filter_values: Optional[list[str]] = None

class MetricDetail(MetricSummary):
    description: str
    synonyms: list[str]
    aliases: list[str]
    concept_definition: Optional[str] = None
    # Formula detail — populated from the measures declared in metamodel
    measure: Optional[MeasureDetail] = None        # SIMPLE
    numerator: Optional[MeasureDetail] = None      # RATIO
    denominator: Optional[MeasureDetail] = None    # RATIO
    changelog: Optional[list[dict]] = None


class GapItem(BaseModel):
    concept_label: str
    concept_uri: str
    has_approved_metric: bool
    metric_name: Optional[str] = None          # APPROVED metric, if any
    draft_metric_name: Optional[str] = None    # DRAFT metric, if any (no APPROVED exists)


class ConceptItem(BaseModel):
    uri: str
    label: str
    definition: Optional[str] = None

class NewConcept(BaseModel):
    """Inline SKOS concept — appended to retail.ttl alongside the metric."""
    local_name: str            # CamelCase, e.g. "AvgShippingFee"
    pref_label: str            # human label, e.g. "Average shipping fee"
    definition: str            # one-sentence business definition
    alt_labels: list[str] = [] # synonyms e.g. ["shipping cost", "delivery fee"]


class NewMeasure(BaseModel):
    """Inline measure definition — creates a new measure alongside the metric."""
    name: str
    entity: str
    aggregation: str        # SUM | COUNT | COUNT_DISTINCT | AVG | MIN | MAX
    expression: str
    filter_dimension: Optional[str] = None   # e.g. "order_status"
    filter_values: Optional[list[str]] = None  # e.g. ["COMPLETED"]


class MeasureSummary(BaseModel):
    name: str
    entity: str
    aggregation: str
    expression: str


class ColumnInfo(BaseModel):
    name: str
    range: str


class EntityInfo(BaseModel):
    name: str
    linkml_class: str
    columns: list[ColumnInfo]


class DimensionInfo(BaseModel):
    name: str
    entity: str
    expression: str
    type: str
    allowed_values: list[str] = []  # populated for CATEGORICAL dims from schema enums


class CreateMetricRequest(BaseModel):
    # Required fields
    name: str
    label: str
    description: str
    type: str                       # SIMPLE or RATIO
    status: str = "DRAFT"
    owner: str
    concept: Optional[str] = None           # e.g. "rtl:NetRevenue" — omit when new_concept is set
    version: str = "1.0.0"
    # Type-specific
    measure: Optional[str] = None           # SIMPLE — existing measure name
    numerator: Optional[str] = None         # RATIO
    denominator: Optional[str] = None       # RATIO
    # Inline new concept — appended to retail.ttl before the metric is created
    new_concept: Optional[NewConcept] = None
    # Inline new measures — created alongside the metric
    new_measure: Optional[NewMeasure] = None              # SIMPLE
    new_numerator_measure: Optional[NewMeasure] = None    # RATIO numerator
    new_denominator_measure: Optional[NewMeasure] = None  # RATIO denominator
    # Optional
    unit: Optional[str] = None
    synonyms: Optional[list[str]] = None
    aliases: Optional[list[str]] = None
    # Git commit metadata
    author: str
    reason: str


class StatusUpdateRequest(BaseModel):
    status: str           # "DRAFT", "PENDING_REVIEW", "APPROVED", or "DEPRECATED"
    author: str           # email or name for git commit
    reason: str           # free-text reason for the change


class SubmitReviewRequest(BaseModel):
    author: str           # metric owner's email/name
    reason: str           # why it's ready for review


class ApproveRejectRequest(BaseModel):
    steward: str          # data steward's email/name
    reason:  str          # approval rationale or rejection reason


class MetricUpdateRequest(BaseModel):
    changes: dict[str, Any]   # field → new value
    author: str
    reason: str


class CommitInfo(BaseModel):
    sha: str
    message: str


# ── Platform commit filter ────────────────────────────────────────────────────

_PLATFORM_PREFIXES = (
    "metric: ", "measure: ", "ontology: add concept", "new measure for metric",
)
_PLATFORM_PATTERNS = (
    " status -> ", " updated: ", "-> APPROVED", "-> DRAFT", "-> DEPRECATED",
)

def _is_platform_commit(subject: str) -> bool:
    """Return True only for commits created by the semantic layer platform."""
    return (
        any(subject.startswith(p) for p in _PLATFORM_PREFIXES) or
        any(p in subject for p in _PLATFORM_PATTERNS)
    )


# ── Endpoints ─────────────────────────────────────────────────────────────────

@app.get("/measures", response_model=list[MeasureSummary], tags=["Metrics"])
def list_measures():
    """List all declared measures (aggregation building-blocks for metrics)."""
    sl = get_compiler()
    return [
        MeasureSummary(
            name=m.name,
            entity=m.entity,
            aggregation=m.aggregation,
            expression=m.expression,
        )
        for m in sl.measures.values()
    ]


@app.get("/entities", response_model=list[EntityInfo], tags=["Schema"])
def list_entities():
    """List all entities (tables) with their columns as declared in the LinkML schema."""
    sl = get_compiler()
    from linkml_runtime.utils.schemaview import SchemaView
    sv = SchemaView(str(sl.layer.data_schema or "schema/retail.yaml"))

    result = []
    for entity in sl.entities.values():
        cls = sv.get_class(entity.linkml_class)
        columns = []
        if cls:
            for slot_name, slot in sv.get_class(entity.linkml_class).attributes.items():
                columns.append(ColumnInfo(
                    name=slot_name,
                    range=str(slot.range) if slot.range else "string",
                ))
        result.append(EntityInfo(
            name=entity.name,
            linkml_class=entity.linkml_class,
            columns=columns,
        ))
    return result


@app.get("/dimensions", response_model=list[DimensionInfo], tags=["Schema"])
def list_dimensions():
    """List all dimensions with their entity, expression, type, and allowed values."""
    sl = get_compiler()
    from linkml_runtime.utils.schemaview import SchemaView
    sv = SchemaView(str(sl.layer.data_schema or "schema/retail.yaml"))

    result = []
    for dim in sl.dimensions.values():
        allowed: list[str] = []
        if dim.type == "CATEGORICAL":
            # Find the slot's range in the entity class, then read the enum values
            entity_cls = None
            for ent in sl.entities.values():
                if ent.name == dim.entity:
                    entity_cls = ent.linkml_class
                    break
            if entity_cls:
                slot = (sv.get_class(entity_cls).attributes or {}).get(dim.expression)
                if slot and slot.range:
                    enum = sv.get_enum(slot.range)
                    if enum:
                        allowed = list(enum.permissible_values.keys())
        result.append(DimensionInfo(
            name=dim.name,
            entity=dim.entity,
            expression=dim.expression,
            type=dim.type,
            allowed_values=allowed,
        ))
    return result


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

    def _mdetail(mname: Optional[str]) -> Optional[MeasureDetail]:
        if not mname:
            return None
        ms = sl.measures.get(mname)
        if not ms:
            return MeasureDetail(name=mname)
        return MeasureDetail(
            name=ms.name,
            entity=ms.entity,
            aggregation=ms.aggregation,
            expression=ms.expression,
            filter_dimension=getattr(ms, "filter_dimension", None),
            filter_values=list(getattr(ms, "filter_values", None) or []),
        )

    # Raw YAML dict for changelog + formula (compiled objects don't carry it)
    import yaml as _yaml
    _raw_all = _yaml.safe_load(SL_DEFINITIONS.read_text(encoding="utf-8")) or {}
    raw = next((x for x in _raw_all.get("metrics", []) if x.get("name") == name), {})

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
        measure=_mdetail(getattr(m, "measure", None)),
        numerator=_mdetail(getattr(m, "numerator", None)),
        denominator=_mdetail(getattr(m, "denominator", None)),
        changelog=raw.get("changelog"),
    )


@app.get("/metrics/{name}/lineage", tags=["Metrics"])
def metric_lineage(name: str):
    """
    TICKET-016: Return a lineage graph for a metric as nodes + edges.

    Graph layers (left → right):
      0: Ontology concept  (purple)
      1: Metric            (indigo)
      2: Measure(s)        (teal)   – two nodes for RATIO
      3: Columns           (green)  – columns referenced in the expression
      4: Table             (orange) – the entity/table the measure reads from
    """
    import re as _re
    sl = get_compiler()
    g  = get_graph()

    if name not in sl.metrics:
        raise HTTPException(status_code=404, detail=f"Metric '{name}' not found")

    m = sl.metrics[name]

    # ── helpers ───────────────────────────────────────────────────────────────
    from rdflib.namespace import SKOS
    from rdflib import URIRef
    from linkml_runtime.utils.schemaview import SchemaView

    sv = SchemaView(str(SL_SCHEMA))

    def _concept_node(concept_curie: str) -> dict:
        uri = URIRef(sv.expand_curie(concept_curie))
        label = g.value(uri, SKOS.prefLabel)
        defn  = g.value(uri, SKOS.definition)
        return {
            "id":         f"concept:{concept_curie}",
            "layer":      0,
            "type":       "concept",
            "label":      str(label) if label else concept_curie.split(":")[-1],
            "sublabel":   concept_curie,
            "definition": str(defn) if defn else None,
            "uri":        concept_curie,
        }

    def _extract_cols(expression: str, available: list[str]) -> list[str]:
        """Return column names mentioned in a SQL expression."""
        tokens = _re.findall(r'\b[a-zA-Z_][a-zA-Z0-9_]*\b', expression)
        lower  = [t.lower() for t in tokens]
        found  = [col for col in available if col.lower() in lower]
        # Fallback: treat the whole expression as a single column reference
        if not found:
            found = [expression]
        return found

    def _entity_columns(entity_name: str) -> list[str]:
        """Get all column names for an entity from LinkML."""
        try:
            data_sv = SchemaView(str(sl.layer.data_schema or "schema/retail.yaml"))
            ent = sl.entities.get(entity_name)
            if not ent:
                return []
            cls = data_sv.get_class(ent.linkml_class)
            if not cls:
                return []
            return list(cls.attributes.keys())
        except Exception:
            return []

    def _measure_subgraph(ms_obj, role: str = "") -> tuple[list[dict], list[dict], str]:
        """Build nodes + edges for one measure, return (nodes, edges, measure_node_id)."""
        ms_id    = f"measure:{ms_obj.name}{'_' + role if role else ''}"
        entity   = ms_obj.entity
        agg      = ms_obj.aggregation
        expr     = ms_obj.expression
        filters  = getattr(ms_obj, "filters", None) or []
        filter_dim   = getattr(ms_obj, "filter_dimension", None)
        filter_vals  = getattr(ms_obj, "filter_values", None)

        # Build human-readable filter label
        filter_label = None
        if filters:
            first = filters[0]
            if isinstance(first, dict):
                filter_label = f"WHERE {first.get('dimension')} IN {first.get('values', [])}"
        elif filter_dim and filter_vals:
            filter_label = f"WHERE {filter_dim} IN {filter_vals}"

        ms_node = {
            "id":           ms_id,
            "layer":        2,
            "type":         "measure",
            "label":        ms_obj.name,
            "sublabel":     f"{agg}({expr})",
            "aggregation":  agg,
            "expression":   expr,
            "entity":       entity,
            "filter_label": filter_label,
            "role":         role,  # "numerator" | "denominator" | ""
        }

        # Columns
        available_cols = _entity_columns(entity)
        ref_cols = _extract_cols(expr, available_cols)

        col_nodes = []
        col_edges = []
        seen_cols = set()
        for col in ref_cols:
            col_id = f"column:{entity}.{col}"
            if col_id not in seen_cols:
                seen_cols.add(col_id)
                try:
                    data_sv = SchemaView(str(sl.layer.data_schema or "schema/retail.yaml"))
                    ent_obj = sl.entities.get(entity)
                    col_range = "string"
                    if ent_obj:
                        cls = data_sv.get_class(ent_obj.linkml_class)
                        if cls and col in (cls.attributes or {}):
                            slot = cls.attributes[col]
                            col_range = str(slot.range) if slot.range else "string"
                except Exception:
                    col_range = "string"

                col_nodes.append({
                    "id":      col_id,
                    "layer":   3,
                    "type":    "column",
                    "label":   col,
                    "sublabel": col_range,
                    "entity":  entity,
                })
                col_edges.append({"source": ms_id, "target": col_id, "label": "references"})

        # Table node
        table_id = f"table:{entity}"
        ent_obj  = sl.entities.get(entity)
        table_node = {
            "id":          table_id,
            "layer":       4,
            "type":        "table",
            "label":       entity,
            "sublabel":    ent_obj.linkml_class if ent_obj else entity,
            "linkml_class": ent_obj.linkml_class if ent_obj else None,
        }
        table_edges = [{"source": c["id"], "target": table_id, "label": "in_table"}
                       for c in col_nodes]

        nodes = [ms_node] + col_nodes + [table_node]
        edges = col_edges + table_edges
        return nodes, edges, ms_id

    # ── Build graph ───────────────────────────────────────────────────────────
    nodes: list[dict] = []
    edges: list[dict] = []

    # Layer 0 — Concept
    concept_node = _concept_node(m.concept)
    nodes.append(concept_node)

    # Layer 1 — Metric
    metric_node = {
        "id":      f"metric:{m.name}",
        "layer":   1,
        "type":    "metric",
        "label":   m.name,
        "sublabel": m.type,
        "status":  m.status,
        "owner":   m.owner,
        "version": getattr(m, "version", None),
    }
    nodes.append(metric_node)
    edges.append({"source": concept_node["id"], "target": metric_node["id"], "label": "measured_by"})

    if m.type == "SIMPLE":
        ms_name = getattr(m, "measure", None)
        if ms_name and ms_name in sl.measures:
            ms_nodes, ms_edges, ms_id = _measure_subgraph(sl.measures[ms_name])
            nodes.extend(ms_nodes)
            edges.extend(ms_edges)
            edges.append({"source": metric_node["id"], "target": ms_id, "label": "computed_by"})
    elif m.type == "RATIO":
        for attr, role in [("numerator", "numerator"), ("denominator", "denominator")]:
            ms_name = getattr(m, attr, None)
            if ms_name and ms_name in sl.measures:
                ms_nodes, ms_edges, ms_id = _measure_subgraph(sl.measures[ms_name], role)
                nodes.extend(ms_nodes)
                edges.extend(ms_edges)
                edges.append({
                    "source": metric_node["id"],
                    "target": ms_id,
                    "label": role,
                })

    return {
        "metric_name":  m.name,
        "metric_label": m.label,
        "metric_type":  m.type,
        "nodes":        nodes,
        "edges":        edges,
    }


@app.get("/metrics/{name}/impact", tags=["Governance"])
def metric_impact(name: str):
    """
    TICKET-017: Scan all project artifacts for references to this metric.

    Checks (in order):
      1. PostgreSQL views whose definition contains the metric name
      2. build/agent_context.json  (if present)
      3. Other metrics that share a measure with this one
      4. Doc / YAML files in the project tree
      5. Git commits that reference this metric

    Returns a risk level (HIGH / MEDIUM / LOW / NONE), a list of artifacts,
    and a step-by-step deprecation checklist.
    """
    import glob as _glob
    sl = get_compiler()
    if name not in sl.metrics:
        raise HTTPException(status_code=404, detail=f"Metric '{name}' not found")

    m = sl.metrics[name]
    artifacts: list[dict] = []
    root = BUILD.parent   # project root (parent of build/)

    # ── 1. PostgreSQL views ───────────────────────────────────────────────────
    try:
        import psycopg
        from sl.config import DATABASE_URL
        with psycopg.connect(DATABASE_URL, connect_timeout=5) as conn:
            rows = conn.execute(
                """
                SELECT table_schema, table_name, view_definition
                FROM information_schema.views
                WHERE table_schema NOT IN ('information_schema', 'pg_catalog')
                  AND LOWER(view_definition) LIKE LOWER(%s)
                ORDER BY table_schema, table_name
                """,
                (f"%{name}%",),
            ).fetchall()
            for schema, view_name, defn in rows:
                # Extract a small snippet around the match
                lower_defn = (defn or "").lower()
                idx = lower_defn.find(name.lower())
                snippet = defn[max(0, idx - 40):idx + len(name) + 40].strip() if idx >= 0 else ""
                artifacts.append({
                    "type":    "postgres_view",
                    "name":    view_name,
                    "schema":  schema,
                    "detail":  f"View '{schema}.{view_name}' references '{name}' in its SQL definition",
                    "risk":    "HIGH",
                    "snippet": f"…{snippet}…" if snippet else None,
                })
    except Exception as exc:
        artifacts.append({
            "type":   "scan_warning",
            "name":   "PostgreSQL Views",
            "detail": f"Could not query information_schema.views: {exc}",
            "risk":   "UNKNOWN",
        })

    # ── 2. agent_context.json ─────────────────────────────────────────────────
    agent_ctx_path = BUILD / "agent_context.json"
    if agent_ctx_path.exists():
        try:
            ctx_text = agent_ctx_path.read_text(encoding="utf-8")
            if name in ctx_text:
                count = ctx_text.count(name)
                artifacts.append({
                    "type":   "agent_context",
                    "name":   "build/agent_context.json",
                    "detail": f"Found {count} reference(s) to '{name}' in the AI agent context file",
                    "risk":   "MEDIUM",
                    "path":   str(agent_ctx_path),
                })
        except Exception:
            pass
    else:
        artifacts.append({
            "type":   "scan_info",
            "name":   "agent_context.json",
            "detail": "File not yet built — run catalog.py to generate it",
            "risk":   "NONE",
        })

    # ── 3. Shared measures ────────────────────────────────────────────────────
    my_measures: set[str] = set()
    for attr in ("measure", "numerator", "denominator"):
        val = getattr(m, attr, None)
        if val:
            my_measures.add(val)

    for other_name, other_m in sl.metrics.items():
        if other_name == name:
            continue
        other_measures: set[str] = set()
        for attr in ("measure", "numerator", "denominator"):
            val = getattr(other_m, attr, None)
            if val:
                other_measures.add(val)
        shared = my_measures & other_measures
        if shared:
            artifacts.append({
                "type":            "shared_measure",
                "name":            other_name,
                "detail":          (
                    f"Metric '{other_name}' ({other_m.label}) shares "
                    f"measure(s): {', '.join(sorted(shared))}. "
                    f"Deprecating '{name}' could confuse consumers expecting this measure."
                ),
                "risk":            "LOW",
                "shared_measures": sorted(shared),
                "other_status":    other_m.status,
            })

    # ── 4. File references (doc + yaml) ───────────────────────────────────────
    scan_patterns = ["doc/*.md", "doc/**/*.md", "semantic/*.yaml", "README.md"]
    scanned_paths: set[str] = set()
    for pattern in scan_patterns:
        for fpath in _glob.glob(str(root / pattern), recursive=True):
            if fpath in scanned_paths:
                continue
            scanned_paths.add(fpath)
            try:
                content = open(fpath, encoding="utf-8", errors="ignore").read()
                count = content.count(name)
                if count:
                    rel = str(Path(fpath).relative_to(root)).replace("\\", "/")
                    artifacts.append({
                        "type":   "file_reference",
                        "name":   rel,
                        "detail": f"Found {count} mention(s) of '{name}'",
                        "risk":   "LOW",
                        "path":   fpath,
                        "count":  count,
                    })
            except Exception:
                pass

    # ── 5. Git log mentions ───────────────────────────────────────────────────
    try:
        store = get_store()
        log_lines = store._git(
            "log", "--oneline", f"--grep={name}", "--max-count=10"
        ).strip().splitlines()
        for line in log_lines:
            if line.strip():
                artifacts.append({
                    "type":   "git_commit",
                    "name":   line[:8],
                    "detail": line[9:],
                    "risk":   "NONE",
                })
    except Exception:
        pass

    # ── Compute risk level ────────────────────────────────────────────────────
    real = [a for a in artifacts if a.get("risk") not in ("NONE", "UNKNOWN", None)]
    high_count   = sum(1 for a in real if a.get("risk") == "HIGH")
    medium_count = sum(1 for a in real if a.get("risk") == "MEDIUM")
    low_count    = sum(1 for a in real if a.get("risk") == "LOW")

    if high_count:
        risk_level = "HIGH"
    elif medium_count:
        risk_level = "MEDIUM"
    elif low_count:
        risk_level = "LOW"
    else:
        risk_level = "NONE"

    parts = []
    if high_count:   parts.append(f"{high_count} critical")
    if medium_count: parts.append(f"{medium_count} medium")
    if low_count:    parts.append(f"{low_count} low-risk")
    risk_summary = (
        "Findings: " + ", ".join(parts) if parts
        else "No active references found — appears safe to deprecate"
    )

    safe_to_deprecate = (risk_level in ("LOW", "NONE") and m.status != "APPROVED")

    # ── Deprecation checklist ─────────────────────────────────────────────────
    checklist = []
    if m.status == "APPROVED":
        checklist.append({
            "item":     "Metric is APPROVED — get data steward sign-off before deprecating",
            "done":     False, "priority": "HIGH",
        })
    if high_count:
        checklist.append({
            "item":     f"Update or drop {high_count} database view(s) that reference this metric",
            "done":     False, "priority": "HIGH",
        })
    if any(a["type"] == "agent_context" for a in artifacts):
        checklist.append({
            "item":     "Re-run catalog.py to rebuild agent_context.json after deprecation",
            "done":     False, "priority": "MEDIUM",
        })
    if any(a["type"] == "shared_measure" for a in artifacts):
        checklist.append({
            "item":     "Confirm shared measures are still used by remaining metrics",
            "done":     False, "priority": "LOW",
        })
    checklist.append({
        "item":     f"Notify metric owner '{m.owner}' and dashboard stakeholders",
        "done":     False, "priority": "MEDIUM",
    })
    checklist.append({
        "item":     "Add old metric name to `aliases` of the replacement metric",
        "done":     False, "priority": "LOW",
    })
    checklist.append({
        "item":     "Set status to DEPRECATED (not DRAFT) so it stays in git history",
        "done":     False, "priority": "HIGH",
    })

    return {
        "metric_name":   name,
        "metric_label":  m.label,
        "metric_status": m.status,
        "metric_owner":  m.owner,
        "risk_level":    risk_level,
        "risk_summary":  risk_summary,
        "safe_to_deprecate": safe_to_deprecate,
        "artifact_counts": {
            "total":   len(real),
            "high":    high_count,
            "medium":  medium_count,
            "low":     low_count,
        },
        "artifacts":            artifacts,
        "deprecation_checklist": checklist,
    }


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

    # Concepts that have a DRAFT metric (but no APPROVED one)
    q_draft = PREFIXES + """
    SELECT ?concept ?metricName WHERE {
        ?m sl:implementsConcept ?concept ;
           sl:status "DRAFT" ;
           sl:name ?metricName .
    }"""

    covered = {
        str(r.concept): str(r.metricName)
        for r in g.query(q_covered)
    }
    drafted = {
        str(r.concept): str(r.metricName)
        for r in g.query(q_draft)
    }

    gaps = []
    for r in g.query(q_all):
        uri = str(r.concept)
        metric_name = covered.get(uri)
        draft_name = drafted.get(uri) if not metric_name else None
        gaps.append(GapItem(
            concept_label=str(r.label),
            concept_uri=uri,
            has_approved_metric=metric_name is not None,
            metric_name=metric_name,
            draft_metric_name=draft_name,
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

@app.post("/metrics", response_model=CommitInfo, status_code=201, tags=["Metrics"])
def create_metric(
    req: CreateMetricRequest,
    _user: dict = Depends(require_role("metric_owner", "data_steward", "admin")),
):
    """Create a new metric and commit it to Git.
    Requires: metric_owner, data_steward, or admin.
    """
    # Build the metric dict — only include non-None optional fields
    metric_data: dict = {
        "name": req.name,
        "label": req.label,
        "description": req.description,
        "type": req.type,
        "status": req.status,
        "owner": req.owner,
        "concept": req.concept,
        "version": req.version,
    }
    # Resolve concept URI: use inline new_concept if provided
    concept_uri = req.concept
    if req.new_concept:
        concept_uri = f"rtl:{req.new_concept.local_name}"

    if not concept_uri:
        raise HTTPException(status_code=422, detail="Either 'concept' or 'new_concept' is required.")

    metric_data["concept"] = concept_uri

    # Resolve measure references (existing name or inline new)
    measure_name  = req.new_measure.name             if req.new_measure             else req.measure
    num_name      = req.new_numerator_measure.name   if req.new_numerator_measure   else req.numerator
    den_name      = req.new_denominator_measure.name if req.new_denominator_measure else req.denominator

    if measure_name: metric_data["measure"]     = measure_name
    if num_name:     metric_data["numerator"]   = num_name
    if den_name:     metric_data["denominator"] = den_name
    if req.unit:        metric_data["unit"]        = req.unit
    if req.synonyms:    metric_data["synonyms"]    = req.synonyms
    if req.aliases:     metric_data["aliases"]     = req.aliases

    store = get_store()
    try:
        # 1. Create the concept in retail.ttl if supplied inline
        if req.new_concept:
            nc = req.new_concept
            store.create_concept(
                local_name=nc.local_name,
                pref_label=nc.pref_label,
                definition=nc.definition,
                alt_labels=nc.alt_labels,
                ontology_path=ONTOLOGY,
                author=req.author,
                reason=f"new concept for metric {req.name}",
            )

        # Create any inline measures (SIMPLE, RATIO numerator, RATIO denominator)
        for nm_obj in filter(None, [req.new_measure, req.new_numerator_measure, req.new_denominator_measure]):
            nm_dict: dict = {
                "name": nm_obj.name, "entity": nm_obj.entity,
                "aggregation": nm_obj.aggregation, "expression": nm_obj.expression,
            }
            if nm_obj.filter_dimension and nm_obj.filter_values:
                nm_dict["filters"] = [{"dimension": nm_obj.filter_dimension, "values": nm_obj.filter_values}]
            store.create_measure(nm_dict, author=req.author, reason=f"new measure for metric {req.name}")

        sha = store.create_metric(metric_data, author=req.author, reason=req.reason)
        _reload_compiler()
        return CommitInfo(sha=sha, message=f"created metric: {req.name}")
    except MetricStoreError as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.patch("/metrics/{name}/status", response_model=CommitInfo, tags=["Metrics"])
def update_metric_status(
    name: str,
    req: StatusUpdateRequest,
    _user: dict = Depends(require_role("metric_owner", "data_steward", "admin")),
):
    """Change a metric's governance status (DRAFT / APPROVED / DEPRECATED).
    Requires: metric_owner or higher.
    Every change creates a git commit with the author and reason.
    The in-memory compiler is reloaded automatically after the commit.
    """
    sl = get_compiler()
    if name not in sl.metrics:
        raise HTTPException(status_code=404, detail=f"Metric '{name}' not found")

    store = get_store()
    try:
        sha = store.set_status(
            name,
            req.status,
            author=req.author,
            reason=req.reason,
        )
        _reload_compiler()   # reflect the change in memory immediately
        return CommitInfo(sha=sha, message=f"{name} status -> {req.status}")
    except MetricStoreError as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.post("/metrics/{name}/submit", response_model=CommitInfo, tags=["Approval"])
def submit_for_review(
    name: str,
    req: SubmitReviewRequest,
    _user: dict = Depends(require_role("metric_owner", "data_steward", "admin")),
):
    """Metric owner submits a DRAFT metric for data steward review (DRAFT → PENDING_REVIEW).
    Requires: metric_owner or higher.
    """
    sl = get_compiler()
    if name not in sl.metrics:
        raise HTTPException(status_code=404, detail=f"Metric '{name}' not found")
    store = get_store()
    try:
        sha = store.submit_for_review(name, author=req.author, reason=req.reason)
        _reload_compiler()
        return CommitInfo(sha=sha, message=f"{name} submitted for review")
    except MetricStoreError as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.post("/metrics/{name}/approve", response_model=CommitInfo, tags=["Approval"])
def approve_metric(
    name: str,
    req: ApproveRejectRequest,
    _user: dict = Depends(require_role("data_steward", "admin")),
):
    """Data steward approves a PENDING_REVIEW metric (PENDING_REVIEW → APPROVED).
    Requires: data_steward or admin.
    """
    sl = get_compiler()
    if name not in sl.metrics:
        raise HTTPException(status_code=404, detail=f"Metric '{name}' not found")
    store = get_store()
    try:
        sha = store.approve_metric(name, steward=req.steward, reason=req.reason)
        _reload_compiler()
        # Auto-sync to Collibra after approval
        try:
            conn = _get_collibra()
            sl2  = get_compiler()
            if name in sl2.metrics:
                m = sl2.metrics[name]
                conn.sync_metric_status(name, m.label, "APPROVED", m.description, m.owner)
        except Exception:
            pass   # Collibra sync failure must never break the approval flow
        return CommitInfo(sha=sha, message=f"{name} approved by {req.steward}")
    except MetricStoreError as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.post("/metrics/{name}/reject", response_model=CommitInfo, tags=["Approval"])
def reject_metric(
    name: str,
    req: ApproveRejectRequest,
    _user: dict = Depends(require_role("data_steward", "admin")),
):
    """Data steward rejects a PENDING_REVIEW metric back to DRAFT.
    Requires: data_steward or admin.
    """
    sl = get_compiler()
    if name not in sl.metrics:
        raise HTTPException(status_code=404, detail=f"Metric '{name}' not found")
    store = get_store()
    try:
        sha = store.reject_metric(name, steward=req.steward, reason=req.reason)
        _reload_compiler()
        return CommitInfo(sha=sha, message=f"{name} rejected by {req.steward}")
    except MetricStoreError as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.get("/approval-queue", response_model=list[MetricSummary], tags=["Approval"])
def approval_queue(
    _user: dict = Depends(require_role("data_steward", "admin")),
):
    """Return all metrics currently in PENDING_REVIEW — the data steward's work queue.
    Requires: data_steward or admin.
    """
    sl = get_compiler()
    return [
        MetricSummary(
            name=m.name, label=m.label, status=m.status,
            owner=m.owner, version=getattr(m, "version", "unversioned"),
            type=m.type, concept=m.concept, unit=getattr(m, "unit", None),
        )
        for m in sl.metrics.values()
        if m.status == "PENDING_REVIEW"
    ]


@app.patch("/metrics/{name}", response_model=CommitInfo, tags=["Metrics"])
def update_metric(
    name: str,
    req: MetricUpdateRequest,
    _user: dict = Depends(require_role("metric_owner", "data_steward", "admin")),
):
    """Update one or more fields of an existing metric.
    Requires: metric_owner or higher.
    Structural fields (name, type, concept) cannot be changed here.
    Every change creates a git commit.
    """
    sl = get_compiler()
    if name not in sl.metrics:
        raise HTTPException(status_code=404, detail=f"Metric '{name}' not found")

    store = get_store()
    try:
        sha = store.update_metric(
            name,
            req.changes,
            author=req.author,
            reason=req.reason,
        )
        _reload_compiler()
        changed = ", ".join(req.changes.keys())
        return CommitInfo(sha=sha, message=f"{name} updated: {changed}")
    except MetricStoreError as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.get("/metrics/{name}/history", response_model=list[dict], tags=["Metrics"])
def metric_history(name: str, n: int = 20):
    """Return the last n git commits that touched the metric definitions file."""
    sl = get_compiler()
    if name not in sl.metrics:
        raise HTTPException(status_code=404, detail=f"Metric '{name}' not found")

    store = get_store()
    try:
        all_commits = store.git_log(n=100)   # fetch more, then filter
        platform = [c for c in all_commits if _is_platform_commit(c.get("message", ""))]
        return platform[:n]
    except MetricStoreError as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/audit-log", response_model=list[dict], tags=["Governance"])
def audit_log(n: int = 50):
    """Return the last n commits across all tracked files (metrics + ontology).
    Each entry includes: sha, author, date, message, action, target, files.
    """
    import subprocess
    store = get_store()

    # Collect commits across both watched files
    log_format = "%H|%ae|%an|%ai|%s|%b"
    try:
        raw = subprocess.run(
            ["git", "log", f"-{n}", f"--format={log_format}", "--",
             str(store.definitions.relative_to(store.repo_root)),
             "ontology/retail.ttl"],
            cwd=store.repo_root, capture_output=True, text=True,
        ).stdout
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    entries = []
    for line in raw.splitlines():
        if not line.strip():
            continue
        parts = line.split("|", 5)
        if len(parts) < 5:
            continue
        sha, email, name_part, date, subject = parts[0], parts[1], parts[2], parts[3], parts[4]
        body = parts[5].strip() if len(parts) > 5 else ""

        # Derive action + target from commit subject
        action = "edited"
        target = ""
        if subject.startswith("metric: add "):
            action = "created"; target = subject[len("metric: add "):]
        elif subject.startswith("metric: approve ") or "-> APPROVED" in subject:
            action = "approved"; target = subject.split()[-1]
        elif "-> DEPRECATED" in subject:
            action = "deprecated"; target = subject.split()[0]
        elif "-> DRAFT" in subject:
            action = "set draft"; target = subject.split()[0]
        elif "status ->" in subject:
            action = "status changed"; target = subject.split()[0]
        elif "updated:" in subject:
            action = "edited"; target = subject.split()[0]
        elif subject.startswith("measure: add "):
            action = "measure added"; target = subject[len("measure: add "):]
        elif subject.startswith("ontology: add concept"):
            action = "concept added"; target = subject.split()[-1]
        else:
            target = subject

        # Only include commits created by the platform
        if not _is_platform_commit(subject):
            continue

        entries.append({
            "sha":     sha[:8],
            "email":   email,
            "author":  name_part or email,
            "date":    date,
            "subject": subject,
            "body":    body,
            "action":  action,
            "target":  target,
        })

    return entries


# ═══════════════════════════════════════════════════════════════════════════════
# COLLIBRA INTEGRATION  (TICKET-018)
# ═══════════════════════════════════════════════════════════════════════════════

def _get_collibra():
    """Return a CollibraConnector using config from environment."""
    from sl.integrations.collibra import CollibraConnector
    from sl.config import (
        COLLIBRA_BASE_URL, COLLIBRA_USERNAME, COLLIBRA_PASSWORD,
        COLLIBRA_COMMUNITY, COLLIBRA_DOMAIN,
    )
    return CollibraConnector(
        base_url=COLLIBRA_BASE_URL,
        username=COLLIBRA_USERNAME,
        password=COLLIBRA_PASSWORD,
        community=COLLIBRA_COMMUNITY,
        domain=COLLIBRA_DOMAIN,
    )


@app.get("/integrations/collibra/status", tags=["Integrations"])
def collibra_status():
    """
    Return connection status for the Collibra integration.
    Mode: 'sandbox' (no env vars), 'live' (connected), or 'offline' (unreachable).
    """
    conn = _get_collibra()
    return conn.test_connection()


@app.get("/integrations/collibra/concepts", tags=["Integrations"])
def collibra_concepts(approved_only: bool = False):
    """
    Fetch business terms from Collibra (or sandbox mock data).
    Returns raw Collibra concept records.
    """
    conn = _get_collibra()
    if approved_only:
        concepts = conn.get_approved_concepts()
    else:
        concepts = conn.get_all_concepts()
    return [conn._concept_to_dict(c) for c in concepts]


@app.get("/integrations/collibra/compare", tags=["Integrations"])
def collibra_compare():
    """
    Compare Collibra business glossary against local metrics + ontology.

    Returns four lists:
      matched       — term exists in both with matching status
      only_collibra — in Collibra but not yet in local metrics
      only_local    — local metric has no Collibra counterpart
      conflicts     — exists in both but with different governance statuses
    """
    conn = _get_collibra()
    sl   = get_compiler()
    return conn.compare_with_local(
        local_metrics=sl.metrics,
        local_concepts=list(sl.metrics.keys()),
    )


@app.post("/integrations/collibra/sync", tags=["Integrations"])
def collibra_sync(
    _user: dict = Depends(require_role("data_steward", "admin")),
):
    """
    Push all APPROVED and DEPRECATED metrics to Collibra.
    In sandbox mode this is a dry-run — no real API calls are made.
    Requires: data_steward or admin.
    """
    conn = _get_collibra()
    sl   = get_compiler()
    results = conn.sync_all_metrics(sl.metrics)
    return {
        "mode":    conn.mode,
        "total":   len(results),
        "synced":  sum(1 for r in results if r.action in ("created", "updated", "simulated")),
        "skipped": sum(1 for r in results if r.action == "skipped"),
        "failed":  sum(1 for r in results if r.action == "failed"),
        "results": [
            {
                "metric_name": r.metric_name,
                "action":      r.action,
                "collibra_id": r.collibra_id,
                "message":     r.message,
                "timestamp":   r.timestamp,
            }
            for r in results
        ],
    }


@app.post("/integrations/collibra/sync/{name}", tags=["Integrations"])
def collibra_sync_one(
    name: str,
    _user: dict = Depends(require_role("data_steward", "admin")),
):
    """Push a single metric's status to Collibra immediately after approval."""
    conn = _get_collibra()
    sl   = get_compiler()
    if name not in sl.metrics:
        raise HTTPException(404, f"Metric '{name}' not found")
    m = sl.metrics[name]
    result = conn.sync_metric_status(
        metric_name=name,
        label=m.label,
        status=m.status,
        definition=m.description,
        owner=m.owner,
    )
    return {
        "metric_name": result.metric_name,
        "action":      result.action,
        "collibra_id": result.collibra_id,
        "message":     result.message,
        "timestamp":   result.timestamp,
    }


# ── TICKET-019: dbt integration endpoints ─────────────────────────────────────

def _get_dbt():
    """Create a DbtConnector using the configured project path (or demo mode)."""
    from sl.integrations.dbt import DbtConnector
    return DbtConnector(project_path=DBT_PROJECT_PATH or None)


@app.get("/integrations/dbt/status", tags=["Integrations"])
def dbt_status():
    """
    Return the dbt integration connection status.

    Reports the current mode (demo / live / offline), the dbt project info,
    how many models are available in the manifest, and whether
    ``entities_from_dbt.yaml`` has been generated.
    """
    conn = _get_dbt()
    return conn.status()


@app.get("/integrations/dbt/models", tags=["Integrations"])
def dbt_models():
    """
    List all dbt models and sources found in the manifest.

    Each entry includes: name, linkml_class, description, resource_type,
    materialized, n_columns, n_joins, tags.
    Returns models available in the manifest, regardless of whether
    they have been imported yet.
    """
    conn = _get_dbt()
    models = conn.get_all_models()
    return {
        "mode":   conn.mode,
        "total":  len(models),
        "models": [
            {
                "name":          m.name,
                "linkml_class":  m.linkml_class,
                "description":   m.description,
                "resource_type": m.resource_type,
                "materialized":  m.materialized,
                "n_columns":     m.n_columns,
                "n_joins":       m.n_joins,
                "tags":          m.tags,
            }
            for m in models
        ],
    }


@app.post("/integrations/dbt/import", tags=["Integrations"])
def dbt_import(
    _user: dict = Depends(require_role("data_steward", "admin")),
):
    """
    Parse the dbt manifest and write ``build/entities_from_dbt.yaml``.

    In demo mode this uses the built-in retail manifest — a safe dry run
    that writes real YAML but requires no real dbt project.
    In live mode this reads the dbt project at ``DBT_PROJECT_PATH``.

    After import, restart the API (or call ``_reload_compiler()``) for the
    new entities to appear in metric/measure editors.

    Requires: data_steward or admin.
    """
    conn = _get_dbt()
    results = conn.import_entities()
    _reload_compiler()   # pick up the new entities immediately

    succeeded = [r for r in results if r.action in ("imported", "simulated")]
    failed    = [r for r in results if r.action == "failed"]

    return {
        "mode":      conn.mode,
        "total":     len(results),
        "imported":  len(succeeded),
        "failed":    len(failed),
        "results": [
            {
                "entity_name": r.entity_name,
                "action":      r.action,
                "message":     r.message,
                "timestamp":   r.timestamp,
            }
            for r in results
        ],
    }


@app.get("/integrations/dbt/entities", tags=["Integrations"])
def dbt_entities():
    """
    Return the entities currently stored in ``build/entities_from_dbt.yaml``.

    These are the entities the compiler has merged (or will merge on next
    startup). Returns an empty list if the import has not been run yet.
    """
    conn = _get_dbt()
    entities = conn.get_imported_entities()
    return {
        "file_exists": conn.output_path.exists(),
        "total":       len(entities),
        "entities":    entities,
    }


@app.delete("/integrations/dbt/entities", tags=["Integrations"])
def dbt_entities_delete(
    _user: dict = Depends(require_role("admin")),
):
    """
    Remove ``build/entities_from_dbt.yaml``.

    The compiler will no longer merge dbt entities on the next reload.
    Requires: admin.
    """
    conn = _get_dbt()
    removed = conn.remove_entities_file()
    if removed:
        _reload_compiler()
    return {"removed": removed}


# ── TICKET-020: telemetry status endpoint ─────────────────────────────────────

@app.get("/telemetry/status", tags=["Observability"])
def telemetry_status_endpoint():
    """
    Return OpenTelemetry configuration and runtime status.

    Reports whether OTel is enabled, which exporter is active, the OTLP
    endpoint, and a link to the Jaeger UI when running in OTLP mode.
    Also includes in-memory store size (always active, no config needed).

    Enable OTel export by restarting the API with:
        OTEL_ENABLED=1 OTEL_EXPORTER=console   # spans to stdout
        OTEL_ENABLED=1 OTEL_EXPORTER=otlp      # spans to Jaeger / Tempo
    """
    from sl.telemetry import telemetry_status
    return telemetry_status()


@app.get("/telemetry/spans", tags=["Observability"])
def telemetry_spans(
    operation: Optional[str] = Query(None, description="Filter: 'sl.compile' or 'sl.run'"),
    limit:     int           = Query(50,   ge=1, le=200),
    errors_only: bool        = Query(False),
):
    """
    Return recent spans from the in-memory span store (newest first).

    The in-memory store is always active regardless of OTEL_ENABLED — it
    captures the last 200 compile/run calls and powers the UI dashboard.

    Query params:
      operation   — filter to 'sl.compile' or 'sl.run'
      limit       — max spans to return (default 50, max 200)
      errors_only — only return spans where status=error
    """
    from sl.telemetry import get_spans
    spans = get_spans(operation=operation, limit=limit, errors_only=errors_only)
    return {"total": len(spans), "spans": spans}


@app.get("/telemetry/stats", tags=["Observability"])
def telemetry_stats():
    """
    Return aggregate statistics computed from the in-memory span store.

    Includes: compile/run counts, avg and p95 latencies, error count,
    governance gate trigger count, and top-5 most-queried metrics.
    """
    from sl.telemetry import get_stats
    return get_stats()

