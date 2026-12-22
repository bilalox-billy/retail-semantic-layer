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

# ── PATCH /metrics/{name}/status ─────────────────────────────────────────────

def test_patch_status_unknown_metric_returns_404(client):
    resp = client.patch("/metrics/nonexistent/status", json={
        "status": "APPROVED",
        "author": "test@example.com",
        "reason": "test",
    })
    assert resp.status_code == 404


def test_patch_status_invalid_value_returns_422(client):
    resp = client.patch("/metrics/return_rate/status", json={
        "status": "PUBLISHED",   # not a valid status
        "author": "test@example.com",
        "reason": "test",
    })
    assert resp.status_code == 422


def test_patch_status_same_value_returns_422(client):
    """Trying to set the same status it already has should return 422."""
    # return_rate is currently DRAFT — trying to set it to DRAFT again should fail
    resp = client.patch("/metrics/return_rate/status", json={
        "status": "DRAFT",
        "author": "test@example.com",
        "reason": "no change",
    })
    assert resp.status_code == 422
    assert "already has status" in resp.json()["detail"]


# ── PATCH /metrics/{name} ─────────────────────────────────────────────────────

def test_patch_metric_readonly_field_returns_422(client):
    """Changing 'name' should be blocked."""
    resp = client.patch("/metrics/net_revenue", json={
        "changes": {"name": "revenue"},
        "author": "test@example.com",
        "reason": "rename attempt",
    })
    assert resp.status_code == 422
    assert "cannot be changed" in resp.json()["detail"]


# ── GET /metrics/{name}/history ───────────────────────────────────────────────

def test_metric_history_returns_list(client):
    resp = client.get("/metrics/net_revenue/history")
    assert resp.status_code == 200
    assert isinstance(resp.json(), list)


def test_metric_history_unknown_metric_returns_404(client):
    resp = client.get("/metrics/nonexistent/history")
    assert resp.status_code == 404
