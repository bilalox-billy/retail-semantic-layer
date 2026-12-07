"""Step 3: generate a small, deterministic retail dataset as YAML."""
import random
from datetime import date, timedelta

import yaml

from sl.config import SEED_FILE

rng = random.Random(42)  # fixed seed -> everyone gets the same numbers

regions = [
    {"region_id": "R01", "name": "Europe"},
    {"region_id": "R02", "name": "North America"},
    {"region_id": "R03", "name": "Asia Pacific"},
    {"region_id": "R04", "name": "Latin America"},
]
products = [
    {"product_id": f"P{i:03d}", "name": name, "category": cat, "list_price": price}
    for i, (name, cat, price) in enumerate(
        [
            ("Noise-cancelling headphones", "ELECTRONICS", 199.0),
            ("Smart speaker", "ELECTRONICS", 89.0),
            ("USB-C charger", "ELECTRONICS", 25.0),
            ("Chef knife", "HOME", 75.0),
            ("Linen bedding set", "HOME", 120.0),
            ("Desk lamp", "HOME", 45.0),
            ("Data modeling handbook", "BOOKS", 39.0),
            ("Science fiction novel", "BOOKS", 15.0),
            ("Cookbook", "BOOKS", 29.0),
            ("Yoga mat", "SPORTS", 35.0),
            ("Running shoes", "SPORTS", 110.0),
            ("Water bottle", "SPORTS", 18.0),
        ],
        start=1,
    )
]
first = ["Ana", "Ben", "Chen", "Dara", "Emil", "Fatou", "Gil", "Hana", "Ivo", "Jin",
         "Kofi", "Lea", "Mo", "Nia", "Omar", "Pia", "Raj", "Sara", "Tom", "Uma"]
last = ["Silva", "Okafor", "Kim", "Novak", "Haddad", "Moreau", "Ito", "Berg", "Diaz", "Rossi"]
segments = ["CONSUMER"] * 6 + ["SMALL_BUSINESS"] * 3 + ["ENTERPRISE"]

customers = []
for i in range(1, 81):
    fn, ln = rng.choice(first), rng.choice(last)
    customers.append({
        "customer_id": f"C{i:04d}",
        "full_name": f"{fn} {ln}",
        "email": f"{fn.lower()}.{ln.lower()}{i}@example.com",
        "segment": rng.choice(segments),
        "region_id": rng.choice(regions)["region_id"],
        "signup_date": (date(2025, 1, 1) + timedelta(days=rng.randint(0, 300))).isoformat(),
    })

statuses = ["COMPLETED"] * 16 + ["RETURNED"] * 2 + ["CANCELLED"] + ["PENDING"]
orders, items = [], []
item_no = 1
for i in range(1, 601):
    cust = rng.choice(customers)
    signup = date.fromisoformat(cust["signup_date"])
    start = max(signup, date(2026, 1, 1))
    order_date = start + timedelta(days=rng.randint(0, max(0, (date(2026, 6, 30) - start).days)))
    order = {
        "order_id": f"O{i:05d}",
        "customer_id": cust["customer_id"],
        "order_date": order_date.isoformat(),
        "status": rng.choice(statuses),
        "shipping_fee": rng.choice([0.0, 4.99, 9.99]),
    }
    orders.append(order)
    for _ in range(rng.randint(1, 4)):  # 1-4 lines per order: this is what causes fan-out
        p = rng.choice(products)
        qty = rng.randint(1, 3)
        items.append({
            "order_item_id": f"OI{item_no:06d}",
            "order_id": order["order_id"],
            "product_id": p["product_id"],
            "quantity": qty,
            "unit_price": p["list_price"],
            "discount": rng.choice([0.0, 0.0, 0.0, 5.0, 10.0]),
        })
        item_no += 1

dataset = {"regions": regions, "customers": customers, "products": products,
           "orders": orders, "order_items": items}
SEED_FILE.parent.mkdir(exist_ok=True)
SEED_FILE.write_text(yaml.safe_dump(dataset, sort_keys=False))
print(f"Wrote {SEED_FILE.name}: {len(customers)} customers, {len(orders)} orders, {len(items)} order items")