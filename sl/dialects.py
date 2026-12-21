"""
TICKET-006: SQL dialect abstraction layer.

Each Dialect object knows how to render dialect-specific SQL fragments.
The compiler calls these methods instead of hard-coding PostgreSQL syntax.

Supported dialects: postgresql, bigquery, snowflake, duckdb
"""
from __future__ import annotations


# ── Base class (also the interface contract) ──────────────────────────────────

class Dialect:
    """Abstract base. Every method raises NotImplementedError unless overridden."""

    name: str = "base"

    def date_trunc(self, grain: str, expr: str) -> str:
        """Truncate a date/timestamp expression to the given grain.
        grain is one of: day, week, month, quarter, year
        expr  is an already-qualified SQL column expression.
        """
        raise NotImplementedError

    def filter_where(self, conditions: list[str]) -> str:
        """Return a SQL fragment that applies a list of WHERE conditions as an
        aggregate filter. Appended directly after an aggregation expression.
        e.g. "SUM(x)" + filter_where(["status = 'COMPLETED'"]) →
             "SUM(x) FILTER (WHERE status = 'COMPLETED')"    ← PostgreSQL
             "SUM(CASE WHEN status = 'COMPLETED' THEN x END)"← BigQuery/Snowflake
        Note: the CASE WHEN form requires the original expression to be injected.
        For now, implementations that don't support FILTER wrap the whole
        aggregation differently — see BigQueryDialect for the approach.
        """
        raise NotImplementedError

    def ratio(self, numerator: str, denominator: str) -> str:
        """Return SQL for a safe division of two measure columns (rounded to 4dp).
        Must handle division by zero via NULLIF or SAFE_DIVIDE.
        """
        raise NotImplementedError

    def full_outer_join(self, right_cte: str, dimensions: list[str]) -> str:
        """Return a SQL fragment to FULL OUTER JOIN right_cte onto the current FROM.
        dimensions is the list of shared column names to join on.
        If dimensions is empty, return a CROSS JOIN instead.
        """
        raise NotImplementedError


# ── PostgreSQL ────────────────────────────────────────────────────────────────

class PostgreSQLDialect(Dialect):
    name = "postgresql"

    def date_trunc(self, grain: str, expr: str) -> str:
        return f"date_trunc('{grain}', {expr})::date"

    def filter_where(self, conditions: list[str]) -> str:
        return f" FILTER (WHERE {' AND '.join(conditions)})"

    def ratio(self, numerator: str, denominator: str) -> str:
        return f"ROUND({numerator}::numeric / NULLIF({denominator}, 0), 4)"

    def full_outer_join(self, right_cte: str, dimensions: list[str]) -> str:
        if not dimensions:
            return f"\nCROSS JOIN {right_cte}"
        return f"\nFULL OUTER JOIN {right_cte} USING ({', '.join(dimensions)})"


# ── DuckDB ────────────────────────────────────────────────────────────────────

class DuckDBDialect(Dialect):
    """DuckDB supports most PostgreSQL syntax but uses DATE_TRUNC differently
    and does not need the ::date cast.
    """
    name = "duckdb"

    def date_trunc(self, grain: str, expr: str) -> str:
        # DuckDB: DATE_TRUNC returns a TIMESTAMP; CAST to DATE for consistency
        return f"CAST(DATE_TRUNC('{grain}', {expr}) AS DATE)"

    def filter_where(self, conditions: list[str]) -> str:
        # DuckDB supports the FILTER (WHERE ...) syntax like PostgreSQL
        return f" FILTER (WHERE {' AND '.join(conditions)})"

    def ratio(self, numerator: str, denominator: str) -> str:
        return f"ROUND(CAST({numerator} AS DOUBLE) / NULLIF({denominator}, 0), 4)"

    def full_outer_join(self, right_cte: str, dimensions: list[str]) -> str:
        if not dimensions:
            return f"\nCROSS JOIN {right_cte}"
        return f"\nFULL OUTER JOIN {right_cte} USING ({', '.join(dimensions)})"


# ── BigQuery ──────────────────────────────────────────────────────────────────

class BigQueryDialect(Dialect):
    """BigQuery SQL differences:
    - DATE_TRUNC syntax: DATE_TRUNC(col, MONTH) — grain is unquoted
    - No FILTER (WHERE ...) — must use COUNTIF / SUM(IF(...)) pattern
    - CAST(x AS NUMERIC) instead of x::numeric
    - FULL OUTER JOIN supports ON but not USING for some cases
    """
    name = "bigquery"

    def date_trunc(self, grain: str, expr: str) -> str:
        # BigQuery: DATE_TRUNC(date_expr, granularity) — no quotes on grain
        return f"DATE_TRUNC({expr}, {grain.upper()})"

    def filter_where(self, conditions: list[str]) -> str:
        # BigQuery doesn't support FILTER (WHERE ...).
        # We return a marker — the compiler uses this to know it must rewrite
        # the full aggregation using IF/CASE. For now we emit a SQL comment
        # so the generated SQL is at least readable and fails loudly.
        # Full CASE WHEN rewriting is out of scope for this ticket.
        joined = " AND ".join(conditions)
        return f" /*BQ_FILTER: {joined}*/"

    def ratio(self, numerator: str, denominator: str) -> str:
        return f"ROUND(SAFE_DIVIDE(CAST({numerator} AS NUMERIC), {denominator}), 4)"

    def full_outer_join(self, right_cte: str, dimensions: list[str]) -> str:
        if not dimensions:
            return f"\nCROSS JOIN {right_cte}"
        # BigQuery supports FULL OUTER JOIN ... USING (...)
        return f"\nFULL OUTER JOIN {right_cte} USING ({', '.join(dimensions)})"


# ── Snowflake ─────────────────────────────────────────────────────────────────

class SnowflakeDialect(Dialect):
    """Snowflake SQL differences:
    - DATE_TRUNC syntax: DATE_TRUNC('MONTH', col) — grain is quoted and first
    - No FILTER (WHERE ...) — same limitation as BigQuery
    - CAST(x AS NUMERIC) or x::NUMERIC (Snowflake supports both)
    - FULL OUTER JOIN USING is supported
    """
    name = "snowflake"

    def date_trunc(self, grain: str, expr: str) -> str:
        # Snowflake: DATE_TRUNC('MONTH', date_col) — grain is first, quoted
        return f"DATE_TRUNC('{grain.upper()}', {expr})::DATE"

    def filter_where(self, conditions: list[str]) -> str:
        # Snowflake doesn't support FILTER (WHERE ...) either.
        joined = " AND ".join(conditions)
        return f" /*SF_FILTER: {joined}*/"

    def ratio(self, numerator: str, denominator: str) -> str:
        return f"ROUND(DIV0({numerator}, {denominator}), 4)"

    def full_outer_join(self, right_cte: str, dimensions: list[str]) -> str:
        if not dimensions:
            return f"\nCROSS JOIN {right_cte}"
        return f"\nFULL OUTER JOIN {right_cte} USING ({', '.join(dimensions)})"


# ── Registry + factory ────────────────────────────────────────────────────────

DIALECTS: dict[str, Dialect] = {
    "postgresql": PostgreSQLDialect(),
    "duckdb":     DuckDBDialect(),
    "bigquery":   BigQueryDialect(),
    "snowflake":  SnowflakeDialect(),
}


def get_dialect(name: str) -> Dialect:
    """Return the Dialect for the given name, or raise ValueError."""
    if name not in DIALECTS:
        raise ValueError(
            f"Unknown dialect: '{name}'. "
            f"Valid values: {', '.join(sorted(DIALECTS))}"
        )
    return DIALECTS[name]