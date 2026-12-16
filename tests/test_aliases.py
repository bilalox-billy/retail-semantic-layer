"""Tests for TICKET-002: metric and dimension aliases."""
import pytest
from unittest.mock import patch

from sl.compiler import SemanticLayerCompiler, SemanticLayerError


# ── Helpers ──────────────────────────────────────────────────────────────────

def fresh_compiler():
    """Return a compiler. Assumes PostgreSQL is not needed (DRIFT_CHECK off)."""
    with patch("sl.compiler.DRIFT_CHECK", False):
        return SemanticLayerCompiler()


# ── Test 1: alias map is built correctly ─────────────────────────────────────

def test_alias_map_contains_declared_aliases():
    """_alias_map should map every declared alias to its canonical dimension name."""
    c = fresh_compiler()
    # 'placed_at' and 'date' are aliases declared for 'order_date' in retail_metrics.yaml
    assert c._alias_map.get("placed_at") == "order_date"
    assert c._alias_map.get("date") == "order_date"


def test_metric_alias_map_contains_declared_aliases():
    """_metric_alias_map should map every declared alias to its canonical metric name."""
    c = fresh_compiler()
    # 'revenue' and 'total_revenue' are aliases declared for 'net_revenue'
    assert c._metric_alias_map.get("revenue") == "net_revenue"
    assert c._metric_alias_map.get("total_revenue") == "net_revenue"


# ── Test 2: compile resolves dimension aliases ───────────────────────────────

def test_compile_resolves_dimension_alias():
    """compile() should accept an alias name and produce the same SQL as the canonical name."""
    c = fresh_compiler()
    sql_canonical = c.compile(["net_revenue"], dimensions=["order_date"], grain="month")
    sql_alias     = c.compile(["net_revenue"], dimensions=["placed_at"],  grain="month")
    assert sql_canonical == sql_alias, (
        "SQL should be identical whether you use the canonical name or an alias"
    )


# ── Test 3: compile resolves metric aliases ──────────────────────────────────

def test_compile_resolves_metric_alias():
    """compile() should accept an alias name for a metric."""
    c = fresh_compiler()
    sql_canonical = c.compile(["net_revenue"], dimensions=["order_date"], grain="month")
    sql_alias     = c.compile(["revenue"],     dimensions=["order_date"], grain="month")
    assert sql_canonical == sql_alias


# ── Test 4: canonical names still work after aliases are added ───────────────

def test_canonical_name_still_works():
    """Canonical names must continue to work — aliases must not shadow them."""
    c = fresh_compiler()
    # Should not raise
    sql = c.compile(["net_revenue"], dimensions=["order_date"], grain="month")
    assert "net_revenue" in sql or "net_line_revenue" in sql


# ── Test 5: unknown name still raises a clear error ──────────────────────────

def test_unknown_dimension_raises_error():
    """An unrecognised dimension name (not canonical, not an alias) must raise."""
    c = fresh_compiler()
    with pytest.raises(SemanticLayerError, match="Unknown dimension"):
        c.compile(["net_revenue"], dimensions=["nonexistent_dimension"], grain="month")


def test_unknown_metric_raises_error():
    """An unrecognised metric name (not canonical, not an alias) must raise."""
    c = fresh_compiler()
    with pytest.raises(SemanticLayerError, match="Unknown metric"):
        c.compile(["completely_unknown_metric"], grain="month")


# ── Test 6: duplicate alias raises error at load time ────────────────────────

def test_duplicate_alias_raises_at_load_time(tmp_path):
    """If two dimensions declare the same alias, the compiler must refuse to load."""
    import yaml, shutil
    from sl.config import SL_DEFINITIONS, SL_SCHEMA

    # Read the real definitions file
    raw = yaml.safe_load(open(SL_DEFINITIONS))

    # Give two different dimensions the same alias 'dup'
    for dim in raw["dimensions"]:
        if dim["name"] in ("order_date", "order_status"):
            dim.setdefault("aliases", [])
            dim["aliases"].append("dup")

    # Write it to a temp file
    broken = tmp_path / "broken_metrics.yaml"
    broken.write_text(yaml.dump(raw))

    with patch("sl.compiler.DRIFT_CHECK", False):
        with pytest.raises(SemanticLayerError, match="already used by"):
            SemanticLayerCompiler(definitions=broken)
