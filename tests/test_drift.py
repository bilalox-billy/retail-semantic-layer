"""Tests for TICKET-001: live schema drift detection."""
import os
import pytest
import psycopg
from unittest.mock import patch

from sl.compiler import SemanticLayerCompiler, SemanticLayerError
from sl.config import DATABASE_URL

# Helper
def compiler_with_drift_check():
    """Return a compiler with DRIFT_CHECK forced on."""
    with patch("sl.compiler.DRIFT_CHECK", True):
        return SemanticLayerCompiler()

    

# Test1: Happy path
def test_no_drift_when_schema_matches_db():
    """Compiler should load without error when YAML matches PostgreSQL."""
    # This test requires a running PostgreSQL with the retail schema loaded.
    # Skip if DB is not available.
    try:
        compiler_with_drift_check()
    except psycopg.OperationalError:
        pytest.skip("PostgreSQL not available")
    

# Test2: Drift detcted
def test_drift_detected_when_column_missing_from_db():
    """Compiler should raise SemanticLayerError when a declared column
    does not exist in the live database."""

    # Simulate PostgreSQL returning columns WITHOUT 'unit_price' in OrderItem
    fake_db_columns = {
        ("Order", "order_id"),
        ("Order", "customer_id"),
        ("Order", "order_date"),
        ("Order", "status"),
        ("Order", "shipping_fee"),
        ("OrderItem", "order_item_id"),
        ("OrderItem", "order_id"),
        ("OrderItem", "product_id"),
        ("OrderItem", "quantity"),
        # unit_price is intentionally missing here
        ("OrderItem", "discount"),
        ("OrderItem", "line_total"),
        ("Customer", "customer_id"),
        ("Customer", "full_name"),
        ("Customer", "email"),
        ("Customer", "segment"),
        ("Customer", "region_id"),
        ("Customer", "signup_date"),
        ("Product", "product_id"),
        ("Product", "name"),
        ("Product", "category"),
        ("Product", "list_price"),
        ("Region", "region_id"),
        ("Region", "name"),
    }

    # Patch psycopg.connect to return our fake column set
    class FakeCursor:
        def execute(self, sql): pass
        def fetchall(self):
            return [(table, col) for table, col in fake_db_columns]
        def __enter__(self): return self
        def __exit__(self, *args): pass

    class FakeConn:
        def cursor(self): return FakeCursor()
        def __enter__(self): return self
        def __exit__(self, *args): pass

    with patch("sl.compiler.psycopg.connect", return_value=FakeConn()):
        with patch("sl.compiler.DRIFT_CHECK", True):
            with pytest.raises(SemanticLayerError) as exc_info:
                SemanticLayerCompiler()

    error_message = str(exc_info.value)
    assert "Schema drift detected" in error_message
    assert "unit_price" in error_message
    assert "OrderItem" in error_message

# ── Test 3: drift check is skipped when flag is off ──────────────────────────

def test_no_drift_check_when_flag_is_off():
    """When DRIFT_CHECK is False, _check_schema_drift should never be called,
    even if the DB would have returned drift."""

    # If DRIFT_CHECK is False, psycopg.connect should never be called.
    with patch("sl.compiler.DRIFT_CHECK", False):
        with patch("sl.compiler.psycopg.connect") as mock_connect:
            SemanticLayerCompiler()
            mock_connect.assert_not_called()


# ── Test 4: error message is actionable ─────────────────────────────────────

def test_drift_error_message_contains_fix_instructions():
    """The error message should tell the developer exactly what to do."""
    # Simulate all columns missing (extreme case)
    class FakeCursor:
        def execute(self, sql): pass
        def fetchall(self): return []   # empty — no columns in DB at all
        def __enter__(self): return self
        def __exit__(self, *args): pass

    class FakeConn:
        def cursor(self): return FakeCursor()
        def __enter__(self): return self
        def __exit__(self, *args): pass

    with patch("sl.compiler.psycopg.connect", return_value=FakeConn()):
        with patch("sl.compiler.DRIFT_CHECK", True):
            with pytest.raises(SemanticLayerError) as exc_info:
                SemanticLayerCompiler()

    error_message = str(exc_info.value)
    assert "Fix:" in error_message
    assert "retail.yaml" in error_message