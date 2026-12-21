"""
TICKET-007: DuckDB in-process compliance test.

Loads retail_seed.yaml into an in-memory DuckDB database, compiles the same
metrics as sl/check.py using the DuckDB dialect, and verifies that the
semantic layer produces the same numbers as hand-written reference SQL.

Run with:
    uv run python -m sl.check_duckdb
"""
from __future__ import annotations

import sys
from decimal import Decimal
from pathlib import Path

import duckdb
import yaml

from sl.compiler import SemanticLayerCompiler
from sl.config import ROOT, SL_DEFINITIONS


# ── Step 1: load seed data into DuckDB in-memory ─────────────────────────────

def build_duckdb() -> duckdb.DuckDBPyConnection:
    """Create an in-memory DuckDB database and load all retail seed data into it.

    The seed data lives in data/retail_seed.yaml and has this structure:
        regions:   [ {region_id, name} ]
        customers: [ {customer_id, full_name, email, segment, region_id, signup_date} ]
        products:  [ {product_id, name, category, list_price} ]
        orders:    [ {order_id, customer_id, order_date, status, shipping_fee} ]
        order_items: [ {order_item_id, order_id, product_id, quantity, unit_price, discount, line_total} ]
    """
    seed_path = ROOT / "data" / "retail_seed.yaml"
    seed = yaml.safe_load(open(seed_path))

    conn = duckdb.connect()   # in-memory, no file

    # Create tables — column order must match the INSERT statements below
    conn.execute("""
        CREATE TABLE "Region" (
            region_id   VARCHAR PRIMARY KEY,
            name        VARCHAR NOT NULL
        )
    """)

    conn.execute("""
        CREATE TABLE "Customer" (
            customer_id VARCHAR PRIMARY KEY,
            full_name   VARCHAR NOT NULL,
            email       VARCHAR NOT NULL,
            segment     VARCHAR NOT NULL,
            region_id   VARCHAR NOT NULL,
            signup_date DATE NOT NULL
        )
    """)

    conn.execute("""
        CREATE TABLE "Product" (
            product_id  VARCHAR PRIMARY KEY,
            name        VARCHAR NOT NULL,
            category    VARCHAR NOT NULL,
            list_price  DECIMAL NOT NULL
        )
    """)

    conn.execute("""
        CREATE TABLE "Order" (
            order_id    VARCHAR PRIMARY KEY,
            customer_id VARCHAR NOT NULL,
            order_date  DATE NOT NULL,
            status      VARCHAR NOT NULL,
            shipping_fee DECIMAL
        )
    """)

    conn.execute("""
        CREATE TABLE "OrderItem" (
            order_item_id VARCHAR PRIMARY KEY,
            order_id      VARCHAR NOT NULL,
            product_id    VARCHAR NOT NULL,
            quantity      INTEGER NOT NULL,
            unit_price    DECIMAL NOT NULL,
            discount      DECIMAL,
            line_total    DECIMAL
        )
    """)

    # Insert seed data using executemany for performance
    conn.executemany(
        'INSERT INTO "Region" VALUES (?, ?)',
        [(r["region_id"], r["name"]) for r in seed["regions"]]
    )
    conn.executemany(
        'INSERT INTO "Customer" VALUES (?, ?, ?, ?, ?, ?)',
        [(c["customer_id"], c["full_name"], c["email"],
          c["segment"], c["region_id"], c["signup_date"])
         for c in seed["customers"]]
    )
    conn.executemany(
        'INSERT INTO "Product" VALUES (?, ?, ?, ?)',
        [(p["product_id"], p["name"], p["category"], p["list_price"])
         for p in seed["products"]]
    )
    conn.executemany(
        'INSERT INTO "Order" VALUES (?, ?, ?, ?, ?)',
        [(o["order_id"], o["customer_id"], o["order_date"],
          o["status"], o.get("shipping_fee", 0))
         for o in seed["orders"]]
    )
    conn.executemany(
        'INSERT INTO "OrderItem" VALUES (?, ?, ?, ?, ?, ?, ?)',
        [(i["order_item_id"], i["order_id"], i["product_id"],
          i["quantity"], i["unit_price"],
          i.get("discount", 0), i.get("line_total", 0))
         for i in seed["order_items"]]
    )

    return conn


# ── Step 2: run SQL against DuckDB and return the first row ──────────────────

def one(conn: duckdb.DuckDBPyConnection, sql: str) -> tuple:
    """Execute SQL and return (column_names, first_row)."""
    result = conn.execute(sql)
    cols = [d[0] for d in result.description]
    rows = result.fetchall()
    return cols, rows


# ── Step 3: compile metrics with the DuckDB dialect ──────────────────────────

def build_compiler_duckdb() -> SemanticLayerCompiler:
    """Build a compiler that uses the DuckDB dialect.

    We pass a patched definitions file so we don't have to modify the real one.
    The only change is dialect: duckdb.
    """
    import tempfile, shutil

    raw = yaml.safe_load(open(SL_DEFINITIONS))
    raw["dialect"] = "duckdb"

    with tempfile.NamedTemporaryFile(
        mode="w", suffix=".yaml", delete=False, encoding="utf-8"
    ) as f:
        yaml.dump(raw, f)
        tmp_path = f.name

    try:
        return SemanticLayerCompiler(definitions=tmp_path)
    finally:
        Path(tmp_path).unlink(missing_ok=True)


# ── Step 4: the compliance checks ────────────────────────────────────────────

def run_checks(conn: duckdb.DuckDBPyConnection, sl: SemanticLayerCompiler) -> bool:
    """Run all compliance checks. Returns True if all pass."""

    # Reference values — same hand-written SQL logic as sl/check.py,
    # but running against DuckDB instead of PostgreSQL.
    # DuckDB uses the same ANSI SQL syntax here so no changes needed.
    _, ref_rows = one(conn, """
        SELECT SUM(i.quantity * i.unit_price - i.discount)
        FROM "OrderItem" i
        JOIN "Order" o USING (order_id)
        WHERE o.status = 'COMPLETED'
    """)
    ref_revenue = ref_rows[0][0]

    _, ref_rows = one(conn, """
        SELECT COUNT(*) FROM "Order" WHERE status = 'COMPLETED'
    """)
    ref_orders = ref_rows[0][0]

    ref_aov = round(Decimal(str(ref_revenue)) / Decimal(str(ref_orders)), 4)

    # Compile using the DuckDB dialect — this is the key test
    sql = sl.compile(["net_revenue", "order_count", "average_order_value"])
    print("\n--- Generated DuckDB SQL ---")
    print(sql)
    print("----------------------------\n")

    cols, rows = one(conn, sql)
    got = dict(zip(cols, rows[0]))

    checks = [
        ("net_revenue",          got["net_revenue"],          ref_revenue),
        ("order_count",          got["order_count"],          ref_orders),
        ("average_order_value",  got["average_order_value"],  ref_aov),
    ]

    all_pass = True
    for name, a, b in checks:
        ok = Decimal(str(a)) == Decimal(str(b))
        status = "PASS" if ok else "FAIL"
        print(f"{status}  {name:<22} semantic={a}  reference={b}")
        if not ok:
            all_pass = False

    # Fan-out protection check — same as sl/check.py
    _, naive_rows = one(conn, """
        SELECT COUNT(*), SUM(i.quantity * i.unit_price - i.discount) / COUNT(*)
        FROM "Order" o
        JOIN "OrderItem" i USING (order_id)
        WHERE o.status = 'COMPLETED'
    """)
    naive_orders, naive_aov = naive_rows[0]

    print(f"\nNaive join-then-count: {naive_orders} 'orders', AOV {naive_aov:.2f}  <- fan-out, wrong")
    print(f"Semantic layer:        {got['order_count']} orders, AOV {got['average_order_value']:.2f}")

    fan_out_detected = naive_orders != got["order_count"]
    print(f"\nFan-out protection: {'DETECTED (good)' if fan_out_detected else 'WARNING: naive and semantic match — check seed data'}")

    return all_pass


# ── Entry point ───────────────────────────────────────────────────────────────

def main() -> None:
    print("Building in-memory DuckDB from retail_seed.yaml...")
    conn = build_duckdb()

    region_count = conn.execute('SELECT COUNT(*) FROM "Region"').fetchone()[0]
    order_count  = conn.execute('SELECT COUNT(*) FROM "Order"').fetchone()[0]
    item_count   = conn.execute('SELECT COUNT(*) FROM "OrderItem"').fetchone()[0]
    print(f"Loaded: {region_count} regions, {order_count} orders, {item_count} order items")

    print("\nBuilding compiler with DuckDB dialect...")
    sl = build_compiler_duckdb()
    print(f"Dialect: {sl.dialect.name}")

    print("\nRunning compliance checks...")
    all_pass = run_checks(conn, sl)

    if not all_pass:
        print("\nCOMPLIANCE FAILED — DuckDB dialect produces wrong numbers")
        sys.exit(1)
    else:
        print("\nAll checks PASSED — DuckDB dialect is compliant")


if __name__ == "__main__":
    main()
