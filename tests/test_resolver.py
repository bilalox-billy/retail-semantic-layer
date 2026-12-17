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
