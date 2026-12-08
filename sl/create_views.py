"""Step 8: publish semantic-layer queries as Postgres views for BI tools."""
import psycopg

from sl.compiler import SemanticLayerCompiler
from sl.config import DATABASE_URL

VIEWS = {
    "kpi_monthly": dict(
        metrics=["net_revenue", "order_count", "average_order_value", "active_customers"],
        dimensions=["order_date"], grain="month"),
    "kpi_by_region_segment": dict(
        metrics=["net_revenue", "order_count", "average_order_value"],
        dimensions=["customer_region", "customer_segment"]),
    "revenue_by_category": dict(
        metrics=["net_revenue"], dimensions=["product_category"]),
}

sl = SemanticLayerCompiler()
with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
    cur.execute("CREATE SCHEMA IF NOT EXISTS semantic")
    for name, request in VIEWS.items():
        sql = sl.compile(**request)
        cur.execute(f"DROP VIEW IF EXISTS semantic.{name}")
        cur.execute(f"CREATE VIEW semantic.{name} AS\n{sql}")
        comment = "Generated from semantic/retail_metrics.yaml. Do not edit by hand."
        cur.execute(f"COMMENT ON VIEW semantic.{name} IS '{comment}'")
        print(f"  created view semantic.{name}")