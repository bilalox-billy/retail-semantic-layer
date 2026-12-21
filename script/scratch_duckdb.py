import duckdb
from sl.dialects import get_dialect

d = get_dialect("duckdb")

# Test date_trunc
print(d.date_trunc("month", "orders.order_date"))
# Expected: CAST(DATE_TRUNC('month', orders.order_date) AS DATE)

# Test ratio
print(d.ratio("net_line_revenue", "completed_orders"))
# Expected: ROUND(CAST(net_line_revenue AS DOUBLE) / NULLIF(completed_orders, 0), 4)

# Verify the DuckDB SQL is valid
conn = duckdb.connect()
conn.execute("CREATE TABLE t AS SELECT DATE '2024-01-15' AS d")
result = conn.execute(f"SELECT {d.date_trunc('month', 'd')} FROM t").fetchone()
print(result)
# Expected: (datetime.date(2024, 1, 1),)
