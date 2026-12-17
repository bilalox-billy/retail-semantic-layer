"""Tests for TICKET-003: metric semantic versioning."""
import pytest
from unittest.mock import patch

from sl.compiler import SemanticLayerCompiler, SemanticLayerError


def fresh_compiler():
    with patch("sl.compiler.DRIFT_CHECK", False):
        return SemanticLayerCompiler()


# ── Test 1: every metric has a version ──────────────────────────────────────

def test_all_metrics_have_version():
    """Every metric loaded from retail_metrics.yaml must have a non-empty version."""
    c = fresh_compiler()
    for name, metric in c.metrics.items():
        assert metric.version, f"Metric '{name}' has no version"


# ── Test 2: version format is semver ────────────────────────────────────────

def test_version_format_is_semver():
    """Every version must match MAJOR.MINOR.PATCH."""
    import re
    pattern = re.compile(r"^\d+\.\d+\.\d+$")
    c = fresh_compiler()
    for name, metric in c.metrics.items():
        assert pattern.match(metric.version), (
            f"Metric '{name}' has invalid version format: '{metric.version}'"
        )


# ── Test 3: SQL header contains metric name and version ─────────────────────

def test_sql_starts_with_comment_header():
    """compile() must return SQL that starts with a comment header."""
    c = fresh_compiler()
    sql = c.compile(["net_revenue"], dimensions=["order_date"], grain="month")
    assert sql.startswith("--"), "SQL should start with a comment header"
    assert "net_revenue" in sql.split("\n")[0] or "net_revenue" in sql[:200]


def test_sql_header_contains_version():
    """The SQL header must include the metric version."""
    c = fresh_compiler()
    sql = c.compile(["net_revenue"], grain="month")
    header = sql[:500]   # first 500 chars = comment block
    assert "v1.0.0" in header, f"Expected 'v1.0.0' in SQL header, got:\n{header}"


def test_sql_header_contains_owner_and_status():
    """The SQL header must include owner and status for auditability."""
    c = fresh_compiler()
    sql = c.compile(["net_revenue"], grain="month")
    header = sql[:500]
    assert "owner:finance" in header
    assert "status:APPROVED" in header


# ── Test 4: multi-metric query lists all metrics in header ───────────────────

def test_header_lists_all_requested_metrics():
    """When compiling multiple metrics, each should appear in the header."""
    c = fresh_compiler()
    sql = c.compile(["net_revenue", "order_count"], grain="month")
    header = sql[:800]
    assert "net_revenue" in header
    assert "order_count" in header


# ── Test 5: header contains generated timestamp ─────────────────────────────

def test_header_contains_generated_timestamp():
    """The header must have a '-- generated:' line for audit trail."""
    c = fresh_compiler()
    sql = c.compile(["net_revenue"], grain="month")
    assert "-- generated:" in sql


# ── Test 6: invalid version format is rejected by Pydantic ──────────────────

def test_invalid_version_rejected(tmp_path):
    """Pydantic should reject a metric with version '1.0' (not semver)."""
    import yaml
    from sl.config import SL_DEFINITIONS

    raw = yaml.safe_load(open(SL_DEFINITIONS))
    # Break the version on the first metric
    raw["metrics"][0]["version"] = "1.0"   # missing patch component

    broken = tmp_path / "broken.yaml"
    broken.write_text(yaml.dump(raw))

    with patch("sl.compiler.DRIFT_CHECK", False):
        with pytest.raises(Exception):   # Pydantic ValidationError or SemanticLayerError
            SemanticLayerCompiler(definitions=broken)


# ── Test 7: changelog is optional but parsed correctly ──────────────────────

def test_changelog_is_parsed_when_present():
    """If a metric has a changelog, it should be accessible as a list."""
    c = fresh_compiler()
    # net_revenue should have a changelog from Step 4
    net_revenue = c.metrics.get("net_revenue")
    assert net_revenue is not None
    if net_revenue.changelog:   # only assert structure if changelog was added
        entry = net_revenue.changelog[0]
        assert hasattr(entry, "version")
        assert hasattr(entry, "date")
        assert hasattr(entry, "author")
        assert hasattr(entry, "change")
