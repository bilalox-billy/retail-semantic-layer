"""Step 10: compliance check - the semantic layer must match hand-written reference SQL."""
from decimal import Decimal

from sl.compiler import SemanticLayerCompiler

sl = SemanticLayerCompiler()

def one(sql):
    return sl.run(sql)[1][0]

# Reference values, written by hand by someone who knows the data well
ref_revenue, = one("""
  SELECT SUM(i.quantity * i.unit_price - i.discount)
  FROM "OrderItem" i JOIN "Order" o USING (order_id) WHERE o.status = 'COMPLETED'""")
ref_orders, = one("""SELECT COUNT(*) FROM "Order" WHERE status = 'COMPLETED'""")
ref_aov = round(Decimal(ref_revenue) / ref_orders, 4)

# The same numbers through the semantic layer
cols, rows = sl.run(sl.compile(["net_revenue", "order_count", "average_order_value"]))
got = dict(zip(cols, rows[0]))

checks = [
    ("net_revenue", got["net_revenue"], ref_revenue),
    ("order_count", got["order_count"], ref_orders),
    ("average_order_value", got["average_order_value"], ref_aov),
]
for name, a, b in checks:
    ok = Decimal(str(a)) == Decimal(str(b))
    print(f"{'PASS' if ok else 'FAIL'}  {name:<20} semantic layer={a}  reference={b}")

# Why this matters: the naive query that joins first and counts rows
naive_orders, naive_aov = one("""
  SELECT COUNT(*), SUM(i.quantity * i.unit_price - i.discount) / COUNT(*)
  FROM "Order" o JOIN "OrderItem" i USING (order_id) WHERE o.status = 'COMPLETED'""")
print(f"\nNaive join-then-count: {naive_orders} 'orders', AOV {naive_aov:.2f}  <- fan-out, wrong")
print(f"Semantic layer:        {got['order_count']} orders, AOV {got['average_order_value']:.2f}")

if not all(Decimal(str(a)) == Decimal(str(b)) for _, a, b in checks):
    raise SystemExit(1)