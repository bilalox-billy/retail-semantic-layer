"""
TICKET-007: Formal pytest wrapper for DuckDB compliance tests.
These tests require duckdb to be installed (uv add duckdb).
"""
import pytest
from decimal import Decimal
from unittest.mock import patch

pytest.importorskip("duckdb")   # skip entire module if duckdb not installed

from sl.check_duckdb import build_duckdb, build_compiler_duckdb, one


# ── Fixture ───────────────────────────────────────────────────────────────────

@pytest.fixture(scope="module")
def duckdb_conn():
    """Build the DuckDB in-memory database once for all tests in this module."""
    return build_duckdb()


@pytest.fixture(scope="module")
def duckdb_compiler():
    """Build the compiler with DuckDB dialect once for all tests."""
    with patch("sl.compiler.DRIFT_CHECK", False):
        return build_compiler_duckdb()


# ── Test 1: seed data loaded correctly ────────────────────────────────────────

def test_seed_data_regions_loaded(duckdb_conn):
    _, rows = one(duckdb_conn, 'SELECT COUNT(*) FROM "Region"')
    assert rows[0][0] > 0, "No regions loaded from seed"


def test_seed_data_orders_loaded(duckdb_conn):
    _, rows = one(duckdb_conn, 'SELECT COUNT(*) FROM "Order"')
    assert rows[0][0] > 0, "No orders loaded from seed"


def test_seed_data_order_items_loaded(duckdb_conn):
    _, rows = one(duckdb_conn, 'SELECT COUNT(*) FROM "OrderItem"')
    assert rows[0][0] > 0, "No order items loaded from seed"


def test_seed_data_has_completed_orders(duckdb_conn):
    _, rows = one(duckdb_conn, "SELECT COUNT(*) FROM \"Order\" WHERE status = 'COMPLETED'")
    assert rows[0][0] > 0, "No COMPLETED orders in seed data — compliance test would be meaningless"


# ── Test 2: compiler uses duckdb dialect ──────────────────────────────────────

def test_compiler_dialect_is_duckdb(duckdb_compiler):
    assert duckdb_compiler.dialect.name == "duckdb"


def test_compiled_sql_uses_duckdb_date_trunc(duckdb_compiler):
    sql = duckdb_compiler.compile(["net_revenue"], dimensions=["order_date"], grain="month")
    # DuckDB dialect uses DATE_TRUNC (caps) with CAST, not date_trunc(...)::date
    assert "DATE_TRUNC" in sql
    assert "::date" not in sql.lower()   # PostgreSQL cast, should be absent


# ── Test 3: net_revenue matches reference ─────────────────────────────────────

def test_net_revenue_matches_reference(duckdb_conn, duckdb_compiler):
    _, ref_rows = one(duckdb_conn, """
        SELECT SUM(i.quantity * i.unit_price - i.discount)
        FROM "OrderItem" i
        JOIN "Order" o USING (order_id)
        WHERE o.status = 'COMPLETED'
    """)
    ref = Decimal(str(ref_rows[0][0]))

    sql = duckdb_compiler.compile(["net_revenue"])
    _, rows = one(duckdb_conn, sql)
    got = Decimal(str(dict(zip(["net_revenue"], rows[0]))["net_revenue"]))

    assert got == ref, f"net_revenue mismatch: semantic={got} reference={ref}"


# ── Test 4: order_count matches reference ─────────────────────────────────────

def test_order_count_matches_reference(duckdb_conn, duckdb_compiler):
    _, ref_rows = one(duckdb_conn, "SELECT COUNT(*) FROM \"Order\" WHERE status = 'COMPLETED'")
    ref = ref_rows[0][0]

    sql = duckdb_compiler.compile(["order_count"])
    _, rows = one(duckdb_conn, sql)
    got = rows[0][0]

    assert got == ref, f"order_count mismatch: semantic={got} reference={ref}"


# ── Test 5: average_order_value matches reference ────────────────────────────

def test_average_order_value_matches_reference(duckdb_conn, duckdb_compiler):
    _, ref_rev = one(duckdb_conn, """
        SELECT SUM(i.quantity * i.unit_price - i.discount)
        FROM "OrderItem" i JOIN "Order" o USING (order_id)
        WHERE o.status = 'COMPLETED'
    """)
    _, ref_cnt = one(duckdb_conn, "SELECT COUNT(*) FROM \"Order\" WHERE status = 'COMPLETED'")
    ref_aov = round(Decimal(str(ref_rev[0][0])) / Decimal(str(ref_cnt[0][0])), 4)

    sql = duckdb_compiler.compile(["average_order_value"])
    _, rows = one(duckdb_conn, sql)
    got = Decimal(str(rows[0][0]))

    assert got == ref_aov, f"average_order_value mismatch: semantic={got} reference={ref_aov}"


# ── Test 6: fan-out protection ───────────────────────────────────────────────

def test_fan_out_naive_gives_wrong_count(duckdb_conn, duckdb_compiler):
    """The naive join-then-count must give a different (inflated) number than
    the semantic layer. This is the whole point of fan-out protection."""
    _, naive_rows = one(duckdb_conn, """
        SELECT COUNT(*)
        FROM "Order" o
        JOIN "OrderItem" i USING (order_id)
        WHERE o.status = 'COMPLETED'
    """)
    naive_count = naive_rows[0][0]

    sql = duckdb_compiler.compile(["order_count"])
    _, rows = one(duckdb_conn, sql)
    semantic_count = rows[0][0]

    assert naive_count != semantic_count, (
        f"Expected fan-out: naive={naive_count} should differ from semantic={semantic_count}"
    )
    assert naive_count > semantic_count, (
        f"Naive join should give MORE rows than semantic (fan-out inflates). "
        f"naive={naive_count}, semantic={semantic_count}"
    )


# ── Test 7: by-dimension query works in DuckDB ───────────────────────────────

def test_net_revenue_by_month_duckdb(duckdb_conn, duckdb_compiler):
    """Compile a time-grouped query and verify DuckDB can execute it."""
    sql = duckdb_compiler.compile(
        ["net_revenue"], dimensions=["order_date"], grain="month"
    )
    cols, rows = one(duckdb_conn, sql)
    assert "order_date" in cols
    assert "net_revenue" in cols
    assert len(rows) > 0, "Expected at least one month of data"
