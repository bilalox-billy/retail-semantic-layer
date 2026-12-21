"""
TICKET-004: Pluggable column resolver.

A ColumnResolver answers one question: "what columns does this table have?"
The compiler uses it to validate expressions before generating SQL.

Three implementations are provided:
  LinkMLResolver      — reads schema/retail.yaml via SchemaView (current behaviour)
  DBIntrospectResolver — queries PostgreSQL information_schema (no YAML needed)
  DbtResolver         — reads a dbt schema.yml file
"""
from __future__ import annotations

from pathlib import Path
from typing import Protocol, runtime_checkable


# ── Protocol ─────────────────────────────────────────────────────────────────

@runtime_checkable
class ColumnResolver(Protocol):
    """Return the list of column names for a given table (class) name."""

    def columns(self, table_name: str) -> list[str]:
        """
        Args:
            table_name: The class/table name as it appears in the semantic layer
                        e.g. "OrderItem", "Order", "Customer"
        Returns:
            List of column names for that table, e.g. ["order_item_id", "quantity", ...]
        Raises:
            KeyError: if the table is unknown to this resolver
        """
        ...


# ── Implementation 1: LinkML (current behaviour) ─────────────────────────────

class LinkMLResolver:
    """Resolves columns by reading a LinkML YAML data schema via SchemaView.
    This is the default — identical to what the compiler did before this ticket.
    """

    def __init__(self, schema_path: str | Path) -> None:
        from linkml_runtime.utils.schemaview import SchemaView
        self._view = SchemaView(str(schema_path))

    def columns(self, table_name: str) -> list[str]:
        return [s.name for s in self._view.class_induced_slots(table_name)]


# ── Implementation 2: DB introspection ───────────────────────────────────────

class DBIntrospectResolver:
    """Resolves columns by querying PostgreSQL information_schema.
    No YAML schema file is required — the live database is the source of truth.
    Columns are fetched once at construction time and cached.
    """

    def __init__(self, database_url: str) -> None:
        import psycopg
        self._cache: dict[str, list[str]] = {}
        with psycopg.connect(database_url) as conn, conn.cursor() as cur:
            cur.execute("""
                SELECT table_name, column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                ORDER BY table_name, ordinal_position
            """)
            for table, col in cur.fetchall():
                self._cache.setdefault(table, []).append(col)

    def columns(self, table_name: str) -> list[str]:
        if table_name not in self._cache:
            raise KeyError(
                f"DBIntrospectResolver: table '{table_name}' not found in PostgreSQL. "
                f"Known tables: {', '.join(sorted(self._cache))}"
            )
        return self._cache[table_name]


# ── Implementation 3: dbt schema.yml ─────────────────────────────────────────

class DbtResolver:
    """Resolves columns from a dbt schema.yml file.

    A dbt schema.yml looks like this:

        version: 2
        models:
          - name: orders
            columns:
              - name: order_id
              - name: customer_id
              - name: order_date

    The resolver reads the file once and caches the columns per model name.
    The model name in dbt corresponds to the table name in the semantic layer.
    """

    def __init__(self, schema_yml_path: str | Path) -> None:
        import yaml
        raw = yaml.safe_load(open(schema_yml_path))
        self._cache: dict[str, list[str]] = {}
        for model in raw.get("models", []):
            name = model["name"]
            self._cache[name] = [col["name"] for col in model.get("columns", [])]

    def columns(self, table_name: str) -> list[str]:
        if table_name not in self._cache:
            raise KeyError(
                f"DbtResolver: model '{table_name}' not found in dbt schema.yml. "
                f"Known models: {', '.join(sorted(self._cache))}"
            )
        return self._cache[table_name]


# ── Factory ───────────────────────────────────────────────────────────────────

def make_resolver(resolver_type: str, *, schema_path=None, database_url=None,
                  dbt_schema_path=None) -> ColumnResolver:
    """Create the right resolver based on the string declared in retail_metrics.yaml.

    Args:
        resolver_type:   "linkml", "db_introspect", or "dbt"
        schema_path:     required for "linkml"
        database_url:    required for "db_introspect"
        dbt_schema_path: required for "dbt"
    """
    if resolver_type == "linkml":
        if schema_path is None:
            raise ValueError("make_resolver: schema_path is required for resolver_type='linkml'")
        return LinkMLResolver(schema_path)

    elif resolver_type == "db_introspect":
        if database_url is None:
            raise ValueError("make_resolver: database_url is required for resolver_type='db_introspect'")
        return DBIntrospectResolver(database_url)

    elif resolver_type == "dbt":
        if dbt_schema_path is None:
            raise ValueError("make_resolver: dbt_schema_path is required for resolver_type='dbt'")
        return DbtResolver(dbt_schema_path)

    else:
        raise ValueError(
            f"Unknown column_resolver: '{resolver_type}'. "
            f"Valid values: 'linkml', 'db_introspect', 'dbt'"
        )
