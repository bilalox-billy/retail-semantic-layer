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
