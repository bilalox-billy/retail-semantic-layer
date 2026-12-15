# Build a Semantic Layer with an Ontology, LinkML and PostgreSQL

### An end-to-end tutorial for intermediate data people (Python + uv + Docker)

By the end of this tutorial you will have a small but complete **semantic layer** for a retail business:

- an **ontology** that says what the business means by *Customer*, *Order* and *Net revenue*;
- a **LinkML data schema** that describes and validates the raw data, and generates the SQL tables, Python classes, JSON Schema, SHACL and OWL;
- a **PostgreSQL** database (in Docker) loaded with validated sample data;
- **metric definitions**, validated by a LinkML schema of their own, which a small Python compiler turns into fan-out-safe SQL;
- **Postgres views** for BI tools, a **compliance test**, and an **RDF catalogue** that links every metric to its ontology concept, plus a context file you can give to an AI agent.

All of the code below was run from start to finish with the versions listed in the prerequisites. Copy the files in order and run the commands as you go.

---

## Table of contents

0. [The big picture](#0-the-big-picture)
1. [Prerequisites and project setup](#1-prerequisites-and-project-setup)
2. [Start PostgreSQL with Docker](#2-start-postgresql-with-docker)
3. [The ontology: meaning](#3-the-ontology-meaning)
4. [The LinkML data schema: structure](#4-the-linkml-data-schema-structure)
5. [Generate artifacts from the schema](#5-generate-artifacts-from-the-schema)
6. [Create and validate data](#6-create-and-validate-data)
7. [Load the data into PostgreSQL](#7-load-the-data-into-postgresql)
8. [How LinkML helps with metrics (read this first)](#8-how-linkml-helps-with-metrics-read-this-first)
9. [The semantic layer metamodel in LinkML](#9-the-semantic-layer-metamodel-in-linkml)
10. [Define the metrics](#10-define-the-metrics)
11. [The metric compiler](#11-the-metric-compiler)
12. [Query the semantic layer](#12-query-the-semantic-layer)
13. [Publish views for BI tools](#13-publish-views-for-bi-tools)
14. [Connect meaning and maths: the RDF catalogue and AI context](#14-connect-meaning-and-maths-the-rdf-catalogue-and-ai-context)
15. [Compliance test](#15-compliance-test)
16. [Run everything again in one go](#16-run-everything-again-in-one-go)
17. [Why not rely only on the ontology?](#17-why-not-rely-only-on-the-ontology)
18. [Exercises, troubleshooting and next steps](#18-exercises-troubleshooting-and-next-steps)

---

## 0. The big picture

```
 MEANING     ontology/retail.ttl            OWL + SKOS: Customer, Order, CompletedOrder,
                                            "Net revenue" (definition + synonyms, no formula)
                  ▲  class_uri / slot_uri / enum meaning / metric concept
                  │
 STRUCTURE   schema/retail.yaml             LinkML: tables, fields, types, rules
                  │──► gen-sqlddl, gen-pydantic, gen-json-schema, gen-shacl, gen-owl
                  │
 DATA        PostgreSQL (Docker)            validated rows, loaded by sl/load_postgres.py
                  ▲
                  │  SQL (fan-out safe)
 MATHS       semantic/retail_metrics.yaml   metrics, measures, dimensions, joins
             validated by schema/semantic_layer.yaml (also LinkML)
                  │──► sl/compiler.py ──► queries, Postgres views, compliance test
                  │──► sl/catalog.py  ──► RDF catalogue + AI agent context (joined with ontology)
```

Each layer answers a different question:

| Layer | Question it answers | File type |
|---|---|---|
| Ontology | *What does "completed order" or "net revenue" mean?* | OWL / SKOS (Turtle) |
| LinkML data schema | *What does a valid Order record look like?* | LinkML YAML |
| Semantic layer | *How exactly do we calculate net revenue, by region, without double counting?* | LinkML-validated YAML, compiled to SQL |
| Database | *Where is the data?* | PostgreSQL |

---

## 1. Prerequisites and project setup

You need:

- **Docker** (Docker Desktop or Docker Engine with the Compose plugin)
- **uv** ([install guide](https://docs.astral.sh/uv/getting-started/installation/)): `curl -LsSf https://astral.sh/uv/install.sh | sh`
- Optionally `psql`. If you don't have it, you can use `docker exec` instead, as shown below.

Tested with: Python 3.12, linkml 1.12.1, linkml-runtime 1.12.1, pydantic 2.14, rdflib 7.6, psycopg 3.3, PostgreSQL 16.

### Create the project and install the libraries

```bash
uv init retail-semantic-layer --python 3.12
cd retail-semantic-layer
rm main.py   # uv creates this placeholder; we don't need it

uv add linkml "psycopg[binary]" pyyaml rdflib
```

| Library | Why you need it |
|---|---|
| `linkml` | The LinkML toolkit: `linkml validate`, `linkml lint`, and the generators (`gen-sqlddl`, `gen-pydantic`, `gen-json-schema`, `gen-shacl`, `gen-owl`, `gen-doc`). It also installs `linkml-runtime` (SchemaView, the expression evaluator) and `pydantic`. |
| `psycopg[binary]` | PostgreSQL driver (psycopg 3) with prebuilt binaries |
| `pyyaml` | Reading and writing the YAML files |
| `rdflib` | Loading the ontology, building the RDF catalogue and running SPARQL queries (it also comes with linkml, but we use it directly, so we list it) |

### Create the folders

```bash
mkdir -p ontology schema semantic data build sl
touch sl/__init__.py
```

Final layout (generated files are marked with *):

```
retail-semantic-layer/
├── docker-compose.yml
├── pyproject.toml / uv.lock        (created by uv)
├── ontology/retail.ttl
├── schema/
│   ├── retail.yaml                 LinkML data schema
│   ├── retail_dataset.yaml         container for whole data files
│   └── semantic_layer.yaml         LinkML metamodel for metrics
├── semantic/
│   ├── retail_metrics.yaml         the metric definitions
│   └── bad_metrics.yaml            deliberately broken, for the demo
├── data/
│   ├── retail_seed.yaml *          generated sample data
│   └── bad_records.yaml            deliberately broken, for the demo
├── build/ *                        DDL, JSON Schema, SHACL, OWL, catalogue...
└── sl/                             Python package
    ├── __init__.py
    ├── config.py
    ├── models.py *                 generated by gen-pydantic
    ├── sl_models.py *              generated by gen-pydantic
    ├── explore_ontology.py
    ├── generate_data.py
    ├── load_postgres.py
    ├── compiler.py
    ├── query.py
    ├── create_views.py
    ├── catalog.py
    └── check.py
```

### Shared settings

Create `sl/config.py`:

```python
"""Shared settings for every script in the tutorial."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATABASE_URL = os.getenv(
    "DATABASE_URL", "postgresql://semantic:semantic@localhost:5432/retail"
)

ONTOLOGY = ROOT / "ontology" / "retail.ttl"
DATA_SCHEMA = ROOT / "schema" / "retail.yaml"
DATASET_SCHEMA = ROOT / "schema" / "retail_dataset.yaml"
SL_SCHEMA = ROOT / "schema" / "semantic_layer.yaml"
SL_DEFINITIONS = ROOT / "semantic" / "retail_metrics.yaml"
SEED_FILE = ROOT / "data" / "retail_seed.yaml"
BUILD = ROOT / "build"
```

Every script runs as a module from the project root, for example `uv run python -m sl.query ...`.

---

## 2. Start PostgreSQL with Docker

Create `docker-compose.yml`:

```yaml
services:
  postgres:
    image: postgres:16
    container_name: retail-postgres
    environment:
      POSTGRES_USER: semantic
      POSTGRES_PASSWORD: semantic
      POSTGRES_DB: retail
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U semantic -d retail"]
      interval: 5s
      timeout: 3s
      retries: 10

volumes:
  pgdata:
```

Start it and check that it's healthy:

```bash
docker compose up -d
docker compose ps                     # STATUS should say "healthy"
docker exec -it retail-postgres psql -U semantic -d retail -c "select version();"
```

> If port 5432 is already in use on your machine, change the mapping to `"5433:5432"` and run
> `export DATABASE_URL=postgresql://semantic:semantic@localhost:5433/retail` before running the Python scripts.

Prefer not to use Compose? This single command does the same thing:

```bash
docker run -d --name retail-postgres -e POSTGRES_USER=semantic -e POSTGRES_PASSWORD=semantic \
  -e POSTGRES_DB=retail -p 5432:5432 postgres:16
```

---

## 3. The ontology: meaning

The ontology records **what things are and how they relate**, separately from any table. It uses:

- **OWL classes** for entity types (Customer, Order, OrderItem…), including a hierarchy: a `CompletedOrder` *is an* `Order`;
- **OWL object properties** for relationships (`placedBy`, `partOfOrder`…);
- a logical definition (`ActiveCustomer` = a Customer who `places` some `CompletedOrder`);
- a **SKOS glossary** of KPI concepts (*Net revenue*, *Average order value*…) with definitions and synonyms. This is the business meaning of each metric, **without any formula**;
- links to **schema.org** through `skos:exactMatch` / `skos:closeMatch`.

Create `ontology/retail.ttl`:

```turtle
@prefix rtl:    <https://example.org/retail/ontology#> .
@prefix owl:    <http://www.w3.org/2002/07/owl#> .
@prefix rdfs:   <http://www.w3.org/2000/01/rdf-schema#> .
@prefix xsd:    <http://www.w3.org/2001/XMLSchema#> .
@prefix skos:   <http://www.w3.org/2004/02/skos/core#> .
@prefix schema: <http://schema.org/> .

<https://example.org/retail/ontology> a owl:Ontology ;
    rdfs:label "Retail ontology" ;
    rdfs:comment "What the retail business talks about: the meaning layer." .

# ---------- Entity types ----------
rtl:Party a owl:Class ;
    rdfs:label "Party" ;
    skos:definition "A person or organisation the business deals with." .

rtl:Customer a owl:Class ;
    rdfs:subClassOf rtl:Party ;
    rdfs:label "Customer" ;
    skos:definition "A party that has registered to buy from us." ;
    skos:closeMatch schema:Person .

rtl:Region a owl:Class ;
    rdfs:label "Region" ;
    skos:definition "A sales region a customer is assigned to." ;
    skos:closeMatch schema:Place .

rtl:Product a owl:Class ;
    rdfs:label "Product" ;
    skos:exactMatch schema:Product .

rtl:Order a owl:Class ;
    rdfs:label "Order" ;
    skos:definition "A request by a customer to buy one or more products." ;
    skos:exactMatch schema:Order .

rtl:OrderItem a owl:Class ;
    rdfs:label "Order item" ;
    skos:definition "One product line inside an order." ;
    skos:exactMatch schema:OrderItem .

# Order lifecycle states (used as enum meanings in LinkML)
rtl:PendingOrder   a owl:Class ; rdfs:subClassOf rtl:Order ; rdfs:label "Pending order" .
rtl:CompletedOrder a owl:Class ; rdfs:subClassOf rtl:Order ; rdfs:label "Completed order" ;
    skos:definition "An order that was paid and delivered. Only completed orders count as revenue." .
rtl:CancelledOrder a owl:Class ; rdfs:subClassOf rtl:Order ; rdfs:label "Cancelled order" .
rtl:ReturnedOrder  a owl:Class ; rdfs:subClassOf rtl:Order ; rdfs:label "Returned order" .
rtl:CompletedOrder owl:disjointWith rtl:CancelledOrder , rtl:ReturnedOrder , rtl:PendingOrder .

# A business concept defined by logic: an active customer has placed a completed order
rtl:ActiveCustomer a owl:Class ;
    rdfs:label "Active customer" ;
    skos:definition "A customer who has placed at least one completed order." ;
    owl:equivalentClass [
        a owl:Class ;
        owl:intersectionOf ( rtl:Customer
            [ a owl:Restriction ; owl:onProperty rtl:places ; owl:someValuesFrom rtl:CompletedOrder ] )
    ] .

# ---------- Relationships ----------
rtl:placedBy a owl:ObjectProperty , owl:FunctionalProperty ;
    rdfs:label "placed by" ;
    rdfs:domain rtl:Order ; rdfs:range rtl:Customer ;
    owl:inverseOf rtl:places .

rtl:places a owl:ObjectProperty ;
    rdfs:label "places" ;
    rdfs:domain rtl:Customer ; rdfs:range rtl:Order .

rtl:partOfOrder a owl:ObjectProperty , owl:FunctionalProperty ;
    rdfs:label "part of order" ;
    rdfs:domain rtl:OrderItem ; rdfs:range rtl:Order .

rtl:refersToProduct a owl:ObjectProperty , owl:FunctionalProperty ;
    rdfs:label "refers to product" ;
    rdfs:domain rtl:OrderItem ; rdfs:range rtl:Product .

rtl:locatedIn a owl:ObjectProperty , owl:FunctionalProperty ;
    rdfs:label "located in" ;
    rdfs:domain rtl:Customer ; rdfs:range rtl:Region .

# ---------- Business glossary: KPI concepts (meaning only, no maths) ----------
rtl:KpiScheme a skos:ConceptScheme ; rdfs:label "Retail KPI glossary" .

rtl:NetRevenue a skos:Concept ;
    skos:inScheme rtl:KpiScheme ;
    skos:prefLabel "Net revenue" ;
    skos:altLabel "revenue" , "sales" , "turnover" ;
    skos:definition "Money earned from completed orders, after line discounts, excluding shipping." ;
    rtl:isAbout rtl:CompletedOrder .

rtl:OrderVolume a skos:Concept ;
    skos:inScheme rtl:KpiScheme ;
    skos:prefLabel "Order volume" ;
    skos:altLabel "number of orders" ;
    skos:definition "How many completed orders were placed." ;
    rtl:isAbout rtl:CompletedOrder .

rtl:AverageOrderValue a skos:Concept ;
    skos:inScheme rtl:KpiScheme ;
    skos:prefLabel "Average order value" ;
    skos:altLabel "AOV" , "basket size" ;
    skos:definition "Typical value of one completed order." ;
    skos:related rtl:NetRevenue , rtl:OrderVolume ;
    rtl:isAbout rtl:CompletedOrder .

rtl:ActiveCustomerCount a skos:Concept ;
    skos:inScheme rtl:KpiScheme ;
    skos:prefLabel "Active customers" ;
    skos:altLabel "buyers" ;
    skos:definition "How many distinct customers are active customers in a period." ;
    rtl:isAbout rtl:ActiveCustomer .

rtl:ReturnRate a skos:Concept ;
    skos:inScheme rtl:KpiScheme ;
    skos:prefLabel "Return rate" ;
    skos:definition "Share of orders that were returned." ;
    rtl:isAbout rtl:ReturnedOrder .

rtl:isAbout a owl:AnnotationProperty ;
    rdfs:label "is about" ;
    rdfs:comment "Links a KPI concept to the entity type it describes." .
```

Explore it with SPARQL. Create `sl/explore_ontology.py`:

```python
"""Step 1: load the ontology and ask it questions with SPARQL."""
from rdflib import Graph

from sl.config import ONTOLOGY

g = Graph().parse(ONTOLOGY)
print(f"Loaded {len(g)} triples from {ONTOLOGY.name}\n")

print("Entity types and their parents:")
q_classes = """
PREFIX owl:  <http://www.w3.org/2002/07/owl#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?label ?parentLabel WHERE {
  ?c a owl:Class ; rdfs:label ?label .
  OPTIONAL { ?c rdfs:subClassOf ?p . ?p rdfs:label ?parentLabel }
} ORDER BY ?label
"""
for row in g.query(q_classes):
    parent = f"  (is a {row.parentLabel})" if row.parentLabel else ""
    print(f"  - {row.label}{parent}")

print("\nRelationships (domain -> property -> range):")
q_props = """
PREFIX owl:  <http://www.w3.org/2002/07/owl#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?d ?label ?r WHERE {
  ?p a owl:ObjectProperty ; rdfs:label ?label ;
     rdfs:domain/rdfs:label ?d ; rdfs:range/rdfs:label ?r .
} ORDER BY ?d
"""
for row in g.query(q_props):
    print(f"  - {row.d} --{row.label}--> {row.r}")

print("\nKPI glossary (meaning only - notice there is no formula):")
q_kpi = """
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX rtl:  <https://example.org/retail/ontology#>
SELECT ?label ?definition (GROUP_CONCAT(?alt; separator=", ") AS ?synonyms) WHERE {
  ?k a skos:Concept ; skos:prefLabel ?label ; skos:definition ?definition .
  OPTIONAL { ?k skos:altLabel ?alt }
} GROUP BY ?label ?definition ORDER BY ?label
"""
for row in g.query(q_kpi):
    syn = f"  [synonyms: {row.synonyms}]" if row.synonyms else ""
    print(f"  - {row.label}: {row.definition}{syn}")
```

```bash
uv run python -m sl.explore_ontology
```

```
Loaded 119 triples from retail.ttl

Entity types and their parents:
  - Active customer
  - Cancelled order  (is a Order)
  - Completed order  (is a Order)
  - Customer  (is a Party)
  - Order
  - Order item
  - Party
  - Pending order  (is a Order)
  - Product
  - Region
  - Returned order  (is a Order)

Relationships (domain -> property -> range):
  - Customer --places--> Order
  - Customer --located in--> Region
  - Order --placed by--> Customer
  - Order item --part of order--> Order
  - Order item --refers to product--> Product

KPI glossary (meaning only - notice there is no formula):
  - Active customers: How many distinct customers are active customers in a period.  [synonyms: buyers]
  - Average order value: Typical value of one completed order.  [synonyms: AOV, basket size]
  - Net revenue: Money earned from completed orders, after line discounts, excluding shipping.  [synonyms: revenue, sales, turnover]
  - Order volume: How many completed orders were placed.  [synonyms: number of orders]
  - Return rate: Share of orders that were returned.
```

Notice that the glossary knows *Net revenue* means "money from completed orders, after discounts, excluding shipping", but nothing in the ontology says **which table, which columns, which aggregation, or how to join**. That's the gap the next layers fill.

---

## 4. The LinkML data schema: structure

The LinkML schema describes **what a valid record looks like**: fields, types, required values, patterns, ranges and allowed values. Every class and important field points back to the ontology:

- `class_uri: rtl:Order` means that this LinkML class *is* the ontology's Order;
- `slot_uri: rtl:placedBy` means that the `customer_id` field *is* the ontology's "placed by" relationship;
- `meaning: rtl:CompletedOrder` means that the enum value `COMPLETED` *is* the ontology's CompletedOrder class.

Create `schema/retail.yaml`:

```yaml
id: https://example.org/retail/schema
name: retail
title: Retail data model
description: Structure of the raw retail data. Every class and key slot points to a term in the retail ontology.
license: https://creativecommons.org/publicdomain/zero/1.0/
version: 0.1.0
prefixes:
  linkml: https://w3id.org/linkml/
  rtl: https://example.org/retail/ontology#
  schema: http://schema.org/
  retail: https://example.org/retail/schema/
default_prefix: retail
default_range: string
imports:
  - linkml:types

classes:
  Region:
    class_uri: rtl:Region
    attributes:
      region_id:
        identifier: true
        pattern: "^R[0-9]{2}$"
      name:
        required: true
        slot_uri: schema:name

  Customer:
    class_uri: rtl:Customer
    attributes:
      customer_id:
        identifier: true
        pattern: "^C[0-9]{4}$"
      full_name:
        required: true
        slot_uri: schema:name
      email:
        required: true
        pattern: "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$"
        slot_uri: schema:email
      segment:
        range: CustomerSegment
        required: true
      region_id:
        range: Region
        required: true
        slot_uri: rtl:locatedIn
      signup_date:
        range: date
        required: true

  Product:
    class_uri: rtl:Product
    attributes:
      product_id:
        identifier: true
        pattern: "^P[0-9]{3}$"
      name:
        required: true
        slot_uri: schema:name
      category:
        range: ProductCategory
        required: true
      list_price:
        range: decimal
        required: true
        minimum_value: 0

  Order:
    class_uri: rtl:Order
    attributes:
      order_id:
        identifier: true
        pattern: "^O[0-9]{5}$"
      customer_id:
        range: Customer
        required: true
        slot_uri: rtl:placedBy
      order_date:
        range: date
        required: true
      status:
        range: OrderStatus
        required: true
      shipping_fee:
        range: decimal
        minimum_value: 0

  OrderItem:
    class_uri: rtl:OrderItem
    attributes:
      order_item_id:
        identifier: true
        pattern: "^OI[0-9]{6}$"
      order_id:
        range: Order
        required: true
        slot_uri: rtl:partOfOrder
      product_id:
        range: Product
        required: true
        slot_uri: rtl:refersToProduct
      quantity:
        range: integer
        required: true
        minimum_value: 1
      unit_price:
        range: decimal
        required: true
        minimum_value: 0
      discount:
        range: decimal
        minimum_value: 0
        ifabsent: float(0)
      line_total:
        range: decimal
        description: Derived row-level value. The loader computes it from equals_expression.
        equals_expression: "{quantity} * {unit_price} - {discount}"

enums:
  CustomerSegment:
    permissible_values:
      CONSUMER:
      SMALL_BUSINESS:
      ENTERPRISE:
  ProductCategory:
    permissible_values:
      ELECTRONICS:
      HOME:
      BOOKS:
      SPORTS:
  OrderStatus:
    permissible_values:
      PENDING:
        meaning: rtl:PendingOrder
      COMPLETED:
        meaning: rtl:CompletedOrder
      CANCELLED:
        meaning: rtl:CancelledOrder
      RETURNED:
        meaning: rtl:ReturnedOrder
```

Some keywords worth knowing:

| Keyword | Meaning |
|---|---|
| `identifier: true` | primary key |
| `range: Customer` | this field references a Customer, which becomes a foreign key in SQL |
| `required`, `pattern`, `minimum_value` | closed-world rules: data that breaks them is rejected |
| `enums` + `meaning` | the only allowed values, each tied to an ontology term |
| `equals_expression` | a **row-level** derived value (see section 8) |

We also need a small **container** schema so that a whole data file (all regions, customers, orders and items together) can be validated in one pass. It lives in a separate file so that `gen-sqlddl` doesn't create a table for it. Create `schema/retail_dataset.yaml`:

```yaml
id: https://example.org/retail/dataset
name: retail_dataset
title: Retail dataset container
description: A container class so a whole data file can be validated and loaded in one go.
prefixes:
  linkml: https://w3id.org/linkml/
  retail: https://example.org/retail/schema/
default_prefix: retail
imports:
  - linkml:types
  - retail

classes:
  RetailDataset:
    tree_root: true
    attributes:
      regions:
        range: Region
        multivalued: true
        inlined_as_list: true
      customers:
        range: Customer
        multivalued: true
        inlined_as_list: true
      products:
        range: Product
        multivalued: true
        inlined_as_list: true
      orders:
        range: Order
        multivalued: true
        inlined_as_list: true
      order_items:
        range: OrderItem
        multivalued: true
        inlined_as_list: true
```

Check the schema for problems:

```bash
uv run linkml lint schema/retail.yaml
```

You'll see *recommended* warnings, such as missing descriptions and UPPERCASE enum names. They are style suggestions, not errors, and are safe to ignore here.

---

## 5. Generate artifacts from the schema

One schema becomes everything else:

```bash
uv run gen-sqlddl       schema/retail.yaml          > build/retail_ddl.sql        # PostgreSQL tables
uv run gen-pydantic     schema/retail_dataset.yaml  > sl/models.py                # Python classes
uv run gen-json-schema  schema/retail.yaml          > build/retail.schema.json    # for APIs
uv run gen-shacl        schema/retail.yaml          > build/retail.shacl.ttl      # RDF validation shapes
uv run gen-owl          schema/retail.yaml          > build/retail_schema.owl.ttl # OWL view of the schema
uv run gen-doc          schema/retail.yaml -d build/docs                          # Markdown docs
```

> `gen-owl` prints a few `DeprecationWarning`s about default settings. They are harmless.

Here is part of the generated DDL:

```sql
CREATE TABLE "Order" (
	order_id TEXT NOT NULL,
	customer_id TEXT NOT NULL,
	order_date DATE NOT NULL,
	status VARCHAR(9) NOT NULL,
	shipping_fee NUMERIC,
	PRIMARY KEY (order_id),
	FOREIGN KEY(customer_id) REFERENCES "Customer" (customer_id)
);
```

The table names follow the LinkML class names (`"Order"`, `"OrderItem"`…), so they are quoted in SQL. The compiler handles the quoting for you.

> **The OWL you just generated is not a replacement for `ontology/retail.ttl`.** It is an OWL *rendering of your data schema*. The hand-written ontology describes the business and stays stable even when tables change.

---

## 6. Create and validate data

Create `sl/generate_data.py`. It produces a deterministic dataset (fixed random seed), so your numbers will match the ones shown in this tutorial:

```python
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
```

```bash
uv run python -m sl.generate_data
uv run linkml validate -s schema/retail_dataset.yaml data/retail_seed.yaml
```

```
Wrote retail_seed.yaml: 80 customers, 600 orders, 1480 order items
No issues found
```

Now see validation catch problems. Create `data/bad_records.yaml`:

```yaml
# Deliberately broken records, to see LinkML validation in action
customers:
  - customer_id: C9001
    full_name: Rosa Diaz
    email: rosa_at_example.com        # breaks the email pattern
    segment: VIP                      # not a permissible CustomerSegment
    region_id: R01
    signup_date: "2026-02-30"          # not a real date
  - customer_id: X12                  # breaks the C0000 id pattern
    email: ken@example.com            # full_name is missing (required)
    segment: CONSUMER
    region_id: R02
    signup_date: "2026-01-15"
order_items:
  - order_item_id: OI999999
    order_id: O00001
    product_id: P001
    quantity: 0                       # below minimum_value 1
    unit_price: -10                   # below minimum_value 0
```

```bash
uv run linkml validate -s schema/retail_dataset.yaml data/bad_records.yaml
```

```
[ERROR] [data/bad_records.yaml/0] 'rosa_at_example.com' does not match '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$' in /customers/0/email
[ERROR] [data/bad_records.yaml/0] 'VIP' is not one of ['CONSUMER', 'SMALL_BUSINESS', 'ENTERPRISE'] in /customers/0/segment
[ERROR] [data/bad_records.yaml/0] '2026-02-30' is not a 'date' in /customers/0/signup_date
[ERROR] [data/bad_records.yaml/0] 'X12' does not match '^C[0-9]{4}$' in /customers/1/customer_id
[ERROR] [data/bad_records.yaml/0] 'full_name' is a required property in /customers/1
[ERROR] [data/bad_records.yaml/0] 0 is less than the minimum of 1 in /order_items/0/quantity
[ERROR] [data/bad_records.yaml/0] -10 is less than the minimum of 0 in /order_items/0/unit_price
```

Every error refers to a rule in the schema. An OWL reasoner working on the same facts would not report the missing `full_name`: under the **open-world assumption** a missing fact is simply *unknown*. LinkML uses the **closed-world assumption**, which is what a data pipeline needs.

---

## 7. Load the data into PostgreSQL

The loader:

1. validates the whole file with the **generated Pydantic classes**;
2. computes the derived `line_total` from the schema's `equals_expression`;
3. creates the tables from the **generated DDL** and inserts the rows.

Create `sl/load_postgres.py`:

```python
"""Step 4: validate the seed file with the generated Pydantic models and load it into Postgres."""
import yaml
import psycopg
from linkml_runtime.utils.eval_utils import eval_expr
from linkml_runtime.utils.schemaview import SchemaView

from sl.config import BUILD, DATA_SCHEMA, DATABASE_URL, SEED_FILE
from sl.models import RetailDataset  # generated by gen-pydantic

# 1. Parse + validate the whole file. Any rule broken in the LinkML schema raises here.
raw = yaml.safe_load(SEED_FILE.read_text())
dataset = RetailDataset.model_validate(raw)
print("Pydantic validation passed")

# 2. Compute the derived slot (line_total) from the equals_expression declared in the schema.
sv = SchemaView(str(DATA_SCHEMA))
line_total_expr = sv.induced_slot("line_total", "OrderItem").equals_expression
for item in dataset.order_items:
    item.line_total = eval_expr(
        line_total_expr,
        quantity=item.quantity,
        unit_price=float(item.unit_price),
        discount=float(item.discount or 0),
    )

# 3. Create the tables from the DDL that gen-sqlddl produced, then insert rows.
ddl = (BUILD / "retail_ddl.sql").read_text()
tables = [  # (table, LinkML class, rows) in foreign-key order
    ("Region", "Region", dataset.regions),
    ("Customer", "Customer", dataset.customers),
    ("Product", "Product", dataset.products),
    ("Order", "Order", dataset.orders),
    ("OrderItem", "OrderItem", dataset.order_items),
]

with psycopg.connect(DATABASE_URL) as conn:
    with conn.cursor() as cur:
        cur.execute('DROP SCHEMA IF EXISTS semantic CASCADE')
        for table, _, _ in reversed(tables):
            cur.execute(f'DROP TABLE IF EXISTS "{table}" CASCADE')
        cur.execute(ddl)
        for table, cls, rows in tables:
            cols = [s.name for s in sv.class_induced_slots(cls)]
            col_sql = ", ".join(cols)
            ph = ", ".join(["%s"] * len(cols))
            values = [tuple(r.model_dump(mode="json")[c] for c in cols) for r in rows]
            cur.executemany(f'INSERT INTO "{table}" ({col_sql}) VALUES ({ph})', values)
            print(f"  loaded {len(values):>5} rows into \"{table}\"")
print("Done.")
```

```bash
uv run python -m sl.load_postgres
```

```
Pydantic validation passed
  loaded     4 rows into "Region"
  loaded    80 rows into "Customer"
  loaded    12 rows into "Product"
  loaded   600 rows into "Order"
  loaded  1480 rows into "OrderItem"
Done.
```

Check the result:

```bash
docker exec -it retail-postgres psql -U semantic -d retail \
  -c 'SELECT status, count(*) FROM "Order" GROUP BY 1 ORDER BY 1;'
```

```
  status   | count
-----------+-------
 CANCELLED |    31
 COMPLETED |   485
 PENDING   |    28
 RETURNED  |    56
```

> The loader drops and recreates the tables each time it runs, so it's safe to re-run.

---

## 8. How LinkML helps with metrics (read this first)

To be clear about what LinkML does and doesn't do: **LinkML has no built-in metric or aggregation engine.** There is no `SUM ... GROUP BY` in LinkML. It helps with metrics in two ways:

**1. Row-level derived values with `equals_expression`.** In section 4 we declared:

```yaml
line_total:
  equals_expression: "{quantity} * {unit_price} - {discount}"
```

`linkml_runtime.utils.eval_utils.eval_expr` evaluates it for one record. That's how the loader filled `line_total`. It works for values computed *within one row*, not for aggregates across many rows.

**2. A metamodel for metric definitions.** This is where most of the value is. We write a second LinkML schema whose classes are `Entity`, `Join`, `Dimension`, `Measure` and `Metric`. Metric definitions then become **ordinary data that LinkML validates**: required owner and concept, allowed statuses (`DRAFT`, `APPROVED`, `DEPRECATED`), naming patterns, and conditional rules ("a RATIO metric must have a numerator and a denominator"). A small compiler, about 200 lines of Python, turns the validated definitions into SQL.

So the division of work is:

| Concern | Handled by |
|---|---|
| What a metric means | Ontology (SKOS concept) |
| Whether a metric definition is complete and well formed | LinkML (`semantic_layer.yaml`) |
| Whether the columns it uses really exist | LinkML data schema, checked by the compiler |
| How to calculate it correctly | Compiler → SQL |
| Running it | PostgreSQL |

This is the same idea behind dbt's MetricFlow, Cube, or Apache Ossie. We build it ourselves so you can see every part.

---

## 9. The semantic layer metamodel in LinkML

Create `schema/semantic_layer.yaml`:

```yaml
id: https://example.org/semantic-layer
name: semantic_layer
title: Semantic layer metamodel
description: >-
  A LinkML schema that describes metric definitions themselves.
  Files written against it (for example semantic/retail_metrics.yaml) are validated
  like any other data, and then compiled to SQL by sl/compiler.py.
license: https://creativecommons.org/publicdomain/zero/1.0/
version: 0.1.0
prefixes:
  linkml: https://w3id.org/linkml/
  sl: https://example.org/semantic-layer/
  rtl: https://example.org/retail/ontology#
  skos: http://www.w3.org/2004/02/skos/core#
  dcterms: http://purl.org/dc/terms/
default_prefix: sl
default_range: string
imports:
  - linkml:types

classes:
  SemanticLayer:
    tree_root: true
    description: The whole semantic layer for one domain.
    attributes:
      name:
        identifier: true
      description:
      data_schema:
        description: Path to the LinkML data schema whose classes are the physical tables.
        required: true
      entities:
        range: Entity
        multivalued: true
        inlined_as_list: true
        required: true
      dimensions:
        range: Dimension
        multivalued: true
        inlined_as_list: true
      measures:
        range: Measure
        multivalued: true
        inlined_as_list: true
      metrics:
        range: Metric
        multivalued: true
        inlined_as_list: true

  Entity:
    description: A business entity backed by one class (= one table) of the data schema.
    class_uri: sl:Entity
    attributes:
      name:
        identifier: true
      linkml_class:
        description: Class name in the data schema; also the table name produced by gen-sqlddl.
        required: true
      ontology_class:
        range: uriorcurie
        slot_uri: sl:representsConcept
        description: The ontology class this entity represents.
      joins:
        range: Join
        multivalued: true
        inlined_as_list: true

  Join:
    description: A declared, safe join from this entity to another one.
    attributes:
      to_entity:
        range: Entity
        required: true
      from_column:
        required: true
      to_column:
        required: true
      cardinality:
        range: Cardinality
        required: true

  Dimension:
    description: Something you can group or filter by.
    class_uri: sl:Dimension
    attributes:
      name:
        identifier: true
      entity:
        range: Entity
        required: true
      expression:
        description: SQL over the entity's columns (bare column names).
        required: true
      type:
        range: DimensionType
        required: true
      description:
      ontology_property:
        range: uriorcurie

  Measure:
    description: An aggregation over one entity's rows. The entity fixes the grain.
    class_uri: sl:Measure
    attributes:
      name:
        identifier: true
      entity:
        range: Entity
        required: true
      aggregation:
        range: Aggregation
        required: true
      expression:
        description: SQL over the entity's columns (bare column names).
        required: true
      filters:
        range: Filter
        multivalued: true
        inlined_as_list: true
      description:

  Filter:
    attributes:
      dimension:
        range: Dimension
        required: true
      values:
        multivalued: true
        required: true

  Metric:
    description: A governed business metric that people and agents query by name.
    class_uri: sl:Metric
    attributes:
      name:
        identifier: true
        pattern: "^[a-z][a-z0-9_]*$"
      label:
        required: true
        slot_uri: skos:prefLabel
      description:
        required: true
        slot_uri: skos:definition
      type:
        range: MetricType
        required: true
      measure:
        range: Measure
        description: Used when type is SIMPLE.
      numerator:
        range: Measure
        description: Used when type is RATIO.
      denominator:
        range: Measure
        description: Used when type is RATIO.
      status:
        range: MetricStatus
        required: true
      owner:
        required: true
        slot_uri: dcterms:creator
      concept:
        range: uriorcurie
        required: true
        slot_uri: sl:implementsConcept
        description: The ontology (glossary) concept this metric computes.
      synonyms:
        multivalued: true
        slot_uri: skos:altLabel
      unit:
    rules:
      - description: A SIMPLE metric needs a measure.
        preconditions:
          slot_conditions:
            type:
              equals_string: SIMPLE
        postconditions:
          slot_conditions:
            measure:
              required: true
      - description: A RATIO metric needs a numerator and a denominator.
        preconditions:
          slot_conditions:
            type:
              equals_string: RATIO
        postconditions:
          slot_conditions:
            numerator:
              required: true
            denominator:
              required: true

enums:
  Cardinality:
    permissible_values:
      MANY_TO_ONE:
        description: Many rows here point to one row there. Safe to join (no fan-out).
      ONE_TO_ONE:
  DimensionType:
    permissible_values:
      CATEGORICAL:
      TIME:
  Aggregation:
    permissible_values:
      SUM:
      COUNT:
      COUNT_DISTINCT:
      AVG:
      MIN:
      MAX:
  MetricType:
    permissible_values:
      SIMPLE:
      RATIO:
  MetricStatus:
    permissible_values:
      DRAFT:
        description: Still being discussed; hidden from normal queries.
      APPROVED:
        description: Certified by the owner; safe for dashboards and agents.
      DEPRECATED:
        description: Kept for history; must not be used for new work.
```

Key design choices:

- **`Measure.entity` fixes the grain.** A measure is always aggregated over the rows of one entity (for example order items, or orders). The compiler uses this to avoid double counting.
- **`Join.cardinality`** records the direction of every join. The compiler only follows `MANY_TO_ONE` and `ONE_TO_ONE` joins, which can never multiply rows.
- **`Metric.concept`** is required: every metric must say which ontology concept it implements.
- **`rules`** are conditional constraints that LinkML enforces during validation.

---

## 10. Define the metrics

Create `semantic/retail_metrics.yaml`:

```yaml
# The retail semantic layer. Validated against schema/semantic_layer.yaml.
name: retail
description: Certified sales metrics for the retail business.
data_schema: schema/retail.yaml

entities:
  - name: order_items
    linkml_class: OrderItem
    ontology_class: rtl:OrderItem
    joins:
      - {to_entity: orders, from_column: order_id, to_column: order_id, cardinality: MANY_TO_ONE}
      - {to_entity: products, from_column: product_id, to_column: product_id, cardinality: MANY_TO_ONE}
  - name: orders
    linkml_class: Order
    ontology_class: rtl:Order
    joins:
      - {to_entity: customers, from_column: customer_id, to_column: customer_id, cardinality: MANY_TO_ONE}
  - name: customers
    linkml_class: Customer
    ontology_class: rtl:Customer
    joins:
      - {to_entity: regions, from_column: region_id, to_column: region_id, cardinality: MANY_TO_ONE}
  - name: products
    linkml_class: Product
    ontology_class: rtl:Product
  - name: regions
    linkml_class: Region
    ontology_class: rtl:Region

dimensions:
  - {name: order_date, entity: orders, expression: order_date, type: TIME}
  - {name: order_status, entity: orders, expression: status, type: CATEGORICAL}
  - {name: customer_segment, entity: customers, expression: segment, type: CATEGORICAL}
  - {name: customer_region, entity: regions, expression: name, type: CATEGORICAL, ontology_property: rtl:locatedIn}
  - {name: product_category, entity: products, expression: category, type: CATEGORICAL}

measures:
  - name: net_line_revenue
    entity: order_items
    aggregation: SUM
    expression: quantity * unit_price - discount
    filters:
      - {dimension: order_status, values: [COMPLETED]}
  - name: completed_orders
    entity: orders
    aggregation: COUNT_DISTINCT
    expression: order_id
    filters:
      - {dimension: order_status, values: [COMPLETED]}
  - name: buying_customers
    entity: orders
    aggregation: COUNT_DISTINCT
    expression: customer_id
    filters:
      - {dimension: order_status, values: [COMPLETED]}
  - name: returned_orders
    entity: orders
    aggregation: COUNT_DISTINCT
    expression: order_id
    filters:
      - {dimension: order_status, values: [RETURNED]}
  - name: closed_orders
    entity: orders
    aggregation: COUNT_DISTINCT
    expression: order_id
    filters:
      - {dimension: order_status, values: [COMPLETED, RETURNED]}

metrics:
  - name: net_revenue
    label: Net revenue
    description: Revenue from completed orders after line discounts, excluding shipping.
    type: SIMPLE
    measure: net_line_revenue
    status: APPROVED
    owner: finance
    concept: rtl:NetRevenue
    synonyms: [revenue, sales, turnover]
    unit: EUR
  - name: order_count
    label: Completed orders
    description: Number of completed orders.
    type: SIMPLE
    measure: completed_orders
    status: APPROVED
    owner: finance
    concept: rtl:OrderVolume
    synonyms: [orders, number of orders]
  - name: average_order_value
    label: Average order value
    description: Net revenue divided by the number of completed orders.
    type: RATIO
    numerator: net_line_revenue
    denominator: completed_orders
    status: APPROVED
    owner: finance
    concept: rtl:AverageOrderValue
    synonyms: [AOV, basket size]
    unit: EUR
  - name: active_customers
    label: Active customers
    description: Distinct customers with at least one completed order in the period.
    type: SIMPLE
    measure: buying_customers
    status: APPROVED
    owner: marketing
    concept: rtl:ActiveCustomerCount
    synonyms: [buyers]
  - name: return_rate
    label: Return rate
    description: Returned orders as a share of completed plus returned orders.
    type: RATIO
    numerator: returned_orders
    denominator: closed_orders
    status: DRAFT
    owner: operations
    concept: rtl:ReturnRate
```

Notice that `average_order_value` combines a measure on **order items** (revenue) with a measure on **orders** (count). Those are two different grains, which is exactly where naive SQL goes wrong (see section 15).

Validate the definitions:

```bash
uv run linkml validate -s schema/semantic_layer.yaml semantic/retail_metrics.yaml
```

```
No issues found
```

Now see governance in action. Create `semantic/bad_metrics.yaml`:

```yaml
# Deliberately broken metric definitions
name: retail
data_schema: schema/retail.yaml
entities:
  - {name: orders, linkml_class: Order}
metrics:
  - name: Gross Revenue            # breaks the snake_case pattern
    label: Gross revenue
    description: Everything we invoiced.
    type: RATIO                    # RATIO but no numerator/denominator -> rule fails
    status: FINAL                  # not a permissible MetricStatus
    owner: finance
    concept: rtl:GrossRevenue
  - name: margin
    label: Margin
    type: SIMPLE                   # SIMPLE but no measure -> rule fails
    status: DRAFT                  # description, owner and concept are missing
```

```bash
uv run linkml validate -s schema/semantic_layer.yaml semantic/bad_metrics.yaml
```

```
[ERROR] [semantic/bad_metrics.yaml/0] 'Gross Revenue' does not match '^[a-z][a-z0-9_]*$' in /metrics/0/name
[ERROR] [semantic/bad_metrics.yaml/0] 'FINAL' is not one of ['DRAFT', 'APPROVED', 'DEPRECATED'] in /metrics/0/status
[ERROR] [semantic/bad_metrics.yaml/0] 'numerator' is a required property in /metrics/0
[ERROR] [semantic/bad_metrics.yaml/0] 'denominator' is a required property in /metrics/0
[ERROR] [semantic/bad_metrics.yaml/0] 'description' is a required property in /metrics/1
[ERROR] [semantic/bad_metrics.yaml/0] 'owner' is a required property in /metrics/1
[ERROR] [semantic/bad_metrics.yaml/0] 'concept' is a required property in /metrics/1
[ERROR] [semantic/bad_metrics.yaml/0] 'measure' is a required property in /metrics/1
```

The last error comes from the conditional **rule** (SIMPLE → measure required), not just from the field definitions.

Generate the Pydantic classes the compiler uses:

```bash
uv run gen-pydantic schema/semantic_layer.yaml > sl/sl_models.py
```

---

## 11. The metric compiler

The compiler does five things:

1. **Validates** the metric file against `semantic_layer.yaml`, and refuses to start if anything is wrong.
2. **Checks every expression against the LinkML data schema**, so a typo like `unitprice` is caught at load time instead of in production.
3. **Plans joins** by following only many-to-one joins from each measure's entity. If a requested dimension can only be reached by fanning out, it refuses with a clear message.
4. **Builds one CTE per grain** (one per measure entity), applies measure filters with SQL `FILTER (WHERE ...)`, then joins the CTEs on the requested dimensions. Ratios are computed **after** aggregation.
5. **Enforces status**: `DEPRECATED` metrics are refused, and `DRAFT` metrics need an explicit opt-in.

Create `sl/compiler.py`:

```python
"""Step 6: compile metric requests into SQL, using the LinkML definitions."""
from __future__ import annotations

import re
from collections import deque

import psycopg
import yaml
from linkml.validator import validate
from linkml_runtime.utils.schemaview import SchemaView

from sl.config import DATABASE_URL, ROOT, SL_DEFINITIONS, SL_SCHEMA
from sl.sl_models import SemanticLayer  # generated by gen-pydantic (enums arrive as plain strings)

GRAINS = {"day", "week", "month", "quarter", "year"}
SQL_WORDS = {
    "and", "or", "not", "null", "is", "in", "as", "case", "when", "then", "else",
    "end", "distinct", "true", "false", "between", "like", "interval",
}
AGG_SQL = {
    "SUM": "SUM({e})",
    "COUNT": "COUNT({e})",
    "COUNT_DISTINCT": "COUNT(DISTINCT {e})",
    "AVG": "AVG({e})",
    "MIN": "MIN({e})",
    "MAX": "MAX({e})",
}


class SemanticLayerError(Exception):
    pass


def _literal(value: str) -> str:
    return "'" + str(value).replace("'", "''") + "'"


class SemanticLayerCompiler:
    def __init__(self, definitions=SL_DEFINITIONS):
        raw = yaml.safe_load(open(definitions))

        # 1. The metric file must be valid against the LinkML metamodel.
        report = validate(raw, str(SL_SCHEMA), "SemanticLayer")
        if report.results:
            msgs = "\n  ".join(r.message for r in report.results)
            raise SemanticLayerError(f"Invalid semantic layer definition:\n  {msgs}")
        self.layer = SemanticLayer.model_validate(raw)

        # 2. The LinkML *data* schema tells us which columns really exist.
        self.data = SchemaView(str(ROOT / self.layer.data_schema))
        self.entities = {e.name: e for e in self.layer.entities}
        self.dimensions = {d.name: d for d in self.layer.dimensions or []}
        self.measures = {m.name: m for m in self.layer.measures or []}
        self.metrics = {m.name: m for m in self.layer.metrics or []}
        self._check_references()

    # ---------- static checks (run once, at load time) ----------
    def columns(self, entity_name: str) -> list[str]:
        cls = self.entities[entity_name].linkml_class
        return [s.name for s in self.data.class_induced_slots(cls)]

    def _check_expression(self, expr: str, entity: str, where: str) -> None:
        cols = set(self.columns(entity))
        for m in re.finditer(r"[A-Za-z_][A-Za-z0-9_]*", expr):
            word = m.group(0)
            followed_by_paren = expr[m.end():].lstrip().startswith("(")
            if word.lower() in SQL_WORDS or followed_by_paren or word in cols:
                continue
            raise SemanticLayerError(
                f"{where}: '{word}' is not a column of {self.entities[entity].linkml_class} "
                f"(known columns: {', '.join(sorted(cols))})"
            )

    def _check_references(self) -> None:
        for e in self.entities.values():
            if e.linkml_class not in self.data.all_classes():
                raise SemanticLayerError(f"Entity {e.name}: class {e.linkml_class} not in data schema")
            for j in e.joins or []:
                if j.to_entity not in self.entities:
                    raise SemanticLayerError(f"Entity {e.name}: join to unknown entity {j.to_entity}")
                self._check_expression(j.from_column, e.name, f"join {e.name}->{j.to_entity}")
                self._check_expression(j.to_column, j.to_entity, f"join {e.name}->{j.to_entity}")
        for d in self.dimensions.values():
            self._check_expression(d.expression, d.entity, f"dimension {d.name}")
        for m in self.measures.values():
            self._check_expression(m.expression, m.entity, f"measure {m.name}")
            for f in m.filters or []:
                if f.dimension not in self.dimensions:
                    raise SemanticLayerError(f"measure {m.name}: unknown filter dimension {f.dimension}")
        for mt in self.metrics.values():
            for ref in (mt.measure, mt.numerator, mt.denominator):
                if ref and ref not in self.measures:
                    raise SemanticLayerError(f"metric {mt.name}: unknown measure {ref}")

    # ---------- join planning ----------
    def join_path(self, start: str, target: str):
        """Shortest path following only MANY_TO_ONE / ONE_TO_ONE joins (never fans out)."""
        queue, seen = deque([(start, [])]), {start}
        while queue:
            node, path = queue.popleft()
            if node == target:
                return path
            for j in self.entities[node].joins or []:
                if j.to_entity not in seen:
                    seen.add(j.to_entity)
                    queue.append((j.to_entity, path + [(node, j)]))
        return None

    def _qualify(self, expr: str, entity: str) -> str:
        cols = set(self.columns(entity))
        return re.sub(
            r"(?<![.\w])([A-Za-z_][A-Za-z0-9_]*)(?!\s*\()",
            lambda m: f"{entity}.{m.group(1)}" if m.group(1) in cols else m.group(1),
            expr,
        )

    def _dim_sql(self, name: str, grain: str) -> str:
        d = self.dimensions[name]
        sql = self._qualify(d.expression, d.entity)
        if d.type == "TIME":
            sql = f"date_trunc('{grain}', {sql})::date"
        return sql

    # ---------- compilation ----------
    def compile(self, metrics, dimensions=(), grain="month", where=None, allow_draft=False) -> str:
        where = where or {}
        if grain not in GRAINS:
            raise SemanticLayerError(f"grain must be one of {sorted(GRAINS)}")
        for name in list(dimensions) + list(where):
            if name not in self.dimensions:
                raise SemanticLayerError(f"Unknown dimension '{name}'. Known: {', '.join(self.dimensions)}")

        # Resolve metrics and enforce governance status
        chosen = []
        for name in metrics:
            if name not in self.metrics:
                raise SemanticLayerError(f"Unknown metric '{name}'. Known: {', '.join(self.metrics)}")
            m = self.metrics[name]
            if m.status == "DEPRECATED":
                raise SemanticLayerError(f"Metric '{name}' is DEPRECATED")
            if m.status == "DRAFT" and not allow_draft:
                raise SemanticLayerError(f"Metric '{name}' is DRAFT (pass --allow-draft to try it anyway)")
            chosen.append(m)

        # Group the measures we need by the entity that defines their grain
        by_entity: dict[str, list] = {}
        for m in chosen:
            for ref in (m.measure, m.numerator, m.denominator):
                if ref:
                    meas = self.measures[ref]
                    if meas not in by_entity.setdefault(meas.entity, []):
                        by_entity[meas.entity].append(meas)

        ctes = []
        for entity, measures in by_entity.items():
            needed_dims = set(dimensions) | set(where)
            for meas in measures:
                needed_dims |= {f.dimension for f in meas.filters or []}

            # Plan joins: every needed dimension must be reachable without fan-out
            joins, joined = [], {entity}
            for dname in sorted(needed_dims):
                target = self.dimensions[dname].entity
                path = self.join_path(entity, target)
                if path is None:
                    raise SemanticLayerError(
                        f"Dimension '{dname}' lives on '{target}', which cannot be reached from "
                        f"'{entity}' through many-to-one joins. Joining it would duplicate rows "
                        f"(fan-out) and inflate the measures."
                    )
                for src, j in path:
                    if j.to_entity not in joined:
                        tbl = self.entities[j.to_entity].linkml_class
                        joins.append(
                            f'  LEFT JOIN "{tbl}" AS {j.to_entity} '
                            f"ON {src}.{j.from_column} = {j.to_entity}.{j.to_column}"
                        )
                        joined.add(j.to_entity)

            select = [f"{self._dim_sql(d, grain)} AS {d}" for d in dimensions]
            for meas in measures:
                agg = AGG_SQL[meas.aggregation].format(e=self._qualify(meas.expression, entity))
                conds = [
                    f"{self._dim_sql(f.dimension, grain)} IN ({', '.join(_literal(v) for v in f.values)})"
                    for f in meas.filters or []
                ]
                if conds:
                    agg += f" FILTER (WHERE {' AND '.join(conds)})"
                select.append(f"{agg} AS {meas.name}")

            sql = f"  SELECT {', '.join(select)}\n"
            sql += f'  FROM "{self.entities[entity].linkml_class}" AS {entity}\n'
            sql += "\n".join(joins) + ("\n" if joins else "")
            if where:
                conds = [f"{self._dim_sql(k, grain)} = {_literal(v)}" for k, v in where.items()]
                sql += f"  WHERE {' AND '.join(conds)}\n"
            if dimensions:
                sql += f"  GROUP BY {', '.join(str(i + 1) for i in range(len(dimensions)))}\n"
            ctes.append((f"m_{entity}", sql))

        # Final select: each metric from its measures; CTEs joined on the dimensions
        outs = list(dimensions)
        for m in chosen:
            if m.type == "SIMPLE":
                outs.append(f"{m.measure} AS {m.name}")
            else:
                outs.append(f"ROUND({m.numerator}::numeric / NULLIF({m.denominator}, 0), 4) AS {m.name}")

        names = [n for n, _ in ctes]
        frm = names[0]
        for n in names[1:]:
            frm += f"\nFULL OUTER JOIN {n} USING ({', '.join(dimensions)})" if dimensions else f"\nCROSS JOIN {n}"

        sql = "WITH " + ",\n".join(f"{n} AS (\n{body})" for n, body in ctes)
        sql += f"\nSELECT {', '.join(outs)}\nFROM {frm}"
        if dimensions:
            sql += f"\nORDER BY {', '.join(dimensions)}"
        return sql

    def run(self, sql: str):
        with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
            cur.execute(sql)
            return [c.name for c in cur.description], cur.fetchall()
```

---

## 12. Query the semantic layer

Create a small command-line tool, `sl/query.py`:

```python
"""Step 7: ask the semantic layer for metrics from the command line."""
import argparse
from decimal import Decimal

from sl.compiler import SemanticLayerCompiler, SemanticLayerError


def show(cols, rows):
    fmt = lambda v: f"{v:,.2f}" if isinstance(v, (float, Decimal)) else str(v)
    cells = [[fmt(v) for v in r] for r in rows]
    widths = [max(len(c), *(len(r[i]) for r in cells)) if cells else len(c) for i, c in enumerate(cols)]
    print("  ".join(c.ljust(w) for c, w in zip(cols, widths)))
    print("  ".join("-" * w for w in widths))
    for r in cells:
        print("  ".join(v.rjust(w) if v[:1].isdigit() or v[:1] == "-" else v.ljust(w) for v, w in zip(r, widths)))


def main():
    p = argparse.ArgumentParser(description="Query the retail semantic layer")
    p.add_argument("--metrics", required=True, help="comma-separated metric names")
    p.add_argument("--by", default="", help="comma-separated dimension names")
    p.add_argument("--grain", default="month", help="time grain for TIME dimensions")
    p.add_argument("--where", action="append", default=[], help="dimension=value (repeatable)")
    p.add_argument("--allow-draft", action="store_true")
    p.add_argument("--show-sql", action="store_true")
    a = p.parse_args()

    try:
        sl = SemanticLayerCompiler()
        sql = sl.compile(
            metrics=[m.strip() for m in a.metrics.split(",")],
            dimensions=[d.strip() for d in a.by.split(",") if d.strip()],
            grain=a.grain,
            where=dict(w.split("=", 1) for w in a.where),
            allow_draft=a.allow_draft,
        )
    except SemanticLayerError as e:
        raise SystemExit(f"✗ {e}")
    if a.show_sql:
        print(sql, "\n")
    show(*sl.run(sql))


if __name__ == "__main__":
    main()
```

### Monthly KPIs

```bash
uv run python -m sl.query \
  --metrics net_revenue,order_count,average_order_value,active_customers \
  --by order_date --grain month
```

```
order_date  net_revenue  order_count  average_order_value  active_customers
----------  -----------  -----------  -------------------  ----------------
2026-01-01    25,426.00           82               310.07                47
2026-02-01    21,548.00           64               336.69                46
2026-03-01    26,294.00           82               320.66                52
2026-04-01    30,078.00           94               319.98                56
2026-05-01    24,166.00           79               305.90                50
2026-06-01    22,325.00           84               265.77                55
```

### By region and segment, filtered, showing the generated SQL

```bash
uv run python -m sl.query --metrics net_revenue,order_count,average_order_value \
  --by customer_region,customer_segment --where customer_region=Europe --show-sql
```

```
WITH m_order_items AS (
  SELECT regions.name AS customer_region, customers.segment AS customer_segment, SUM(order_items.quantity * order_items.unit_price - order_items.discount) FILTER (WHERE orders.status IN ('COMPLETED')) AS net_line_revenue
  FROM "OrderItem" AS order_items
  LEFT JOIN "Order" AS orders ON order_items.order_id = orders.order_id
  LEFT JOIN "Customer" AS customers ON orders.customer_id = customers.customer_id
  LEFT JOIN "Region" AS regions ON customers.region_id = regions.region_id
  WHERE regions.name = 'Europe'
  GROUP BY 1, 2
),
m_orders AS (
  SELECT regions.name AS customer_region, customers.segment AS customer_segment, COUNT(DISTINCT orders.order_id) FILTER (WHERE orders.status IN ('COMPLETED')) AS completed_orders
  FROM "Order" AS orders
  LEFT JOIN "Customer" AS customers ON orders.customer_id = customers.customer_id
  LEFT JOIN "Region" AS regions ON customers.region_id = regions.region_id
  WHERE regions.name = 'Europe'
  GROUP BY 1, 2
)
SELECT customer_region, customer_segment, net_line_revenue AS net_revenue, completed_orders AS order_count, ROUND(net_line_revenue::numeric / NULLIF(completed_orders, 0), 4) AS average_order_value
FROM m_order_items
FULL OUTER JOIN m_orders USING (customer_region, customer_segment)
ORDER BY customer_region, customer_segment 

customer_region  customer_segment  net_revenue  order_count  average_order_value
---------------  ----------------  -----------  -----------  -------------------
Europe           CONSUMER            20,110.00           65               309.38
Europe           ENTERPRISE           3,756.00           13               288.92
Europe           SMALL_BUSINESS      13,409.00           44               304.75
```

Look at the SQL: revenue is summed at **order-item** grain, orders are counted at **order** grain, and the two are joined only afterwards.

### Revenue by product category works…

```bash
uv run python -m sl.query --metrics net_revenue --by product_category
```

```
product_category  net_revenue
----------------  -----------
BOOKS               16,954.00
ELECTRONICS         57,744.00
HOME                44,715.00
SPORTS              30,424.00
```

### …but average order value by product category is refused

```bash
uv run python -m sl.query --metrics average_order_value --by product_category
```

```
✗ Dimension 'product_category' lives on 'products', which cannot be reached from 'orders' through many-to-one joins. Joining it would duplicate rows (fan-out) and inflate the measures.
```

This refusal is correct. An order can contain products from several categories, so "orders per category" double counts. The semantic layer refuses to give a misleading number. (If the business wants a definition for this, someone has to *decide* one, for example "orders containing at least one item of the category", and add it as a new measure.)

### Governance: DRAFT metrics

```bash
uv run python -m sl.query --metrics return_rate
```

```
✗ Metric 'return_rate' is DRAFT (pass --allow-draft to try it anyway)
```

```bash
uv run python -m sl.query --metrics return_rate --by customer_region --allow-draft
```

```
customer_region  return_rate
---------------  -----------
Asia Pacific            0.11
Europe                  0.10
Latin America           0.12
North America           0.09
```

### A typo in a metric definition

If someone writes `unitprice` instead of `unit_price` in `retail_metrics.yaml`, the compiler stops as soon as it loads:

```
✗ measure net_line_revenue: 'unitprice' is not a column of OrderItem (known columns: discount, line_total, order_id, order_item_id, product_id, quantity, unit_price)
```

The list of known columns comes from the **LinkML data schema**, not from the database.

---

## 13. Publish views for BI tools

BI tools such as Power BI, Tableau, Metabase or Superset can read plain views. Create `sl/create_views.py`:

```python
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
```

```bash
uv run python -m sl.create_views
docker exec -it retail-postgres psql -U semantic -d retail -c "SELECT * FROM semantic.kpi_monthly;"
```

```
 order_date | net_revenue | order_count | average_order_value | active_customers 
------------+-------------+-------------+---------------------+------------------
 2026-01-01 |     25426.0 |          82 |            310.0732 |               47
 2026-02-01 |     21548.0 |          64 |            336.6875 |               46
 2026-03-01 |     26294.0 |          82 |            320.6585 |               52
 2026-04-01 |     30078.0 |          94 |            319.9787 |               56
 2026-05-01 |     24166.0 |          79 |            305.8987 |               50
 2026-06-01 |     22325.0 |          84 |            265.7738 |               55
(6 rows)
```

The views are **generated**, so nobody edits them by hand. When a definition changes in `retail_metrics.yaml`, run the script again.

---

## 14. Connect meaning and maths: the RDF catalogue and AI context

So far the ontology and the metrics are linked only through CURIEs such as `concept: rtl:NetRevenue`. Now we put both in **one RDF graph** and query across them:

- find the metric for a word someone used ("turnover", "basket size");
- find glossary concepts that don't have an approved metric yet;
- use the ontology's class hierarchy (`rdfs:subClassOf*`) to find every metric about *some kind of* Order;
- export a compact JSON context an LLM agent can use. It lists only **approved** metrics, merges synonyms from both layers, and includes only the dimensions that are **safe** for each metric.

Create `sl/catalog.py`:

```python
"""Step 9: join the ontology (meaning) with the metric definitions (maths) in one RDF graph."""
import json

from rdflib import Graph, Literal, Namespace, RDF, URIRef
from rdflib.namespace import DCTERMS, SKOS
from linkml_runtime.utils.schemaview import SchemaView

from sl.compiler import SemanticLayerCompiler
from sl.config import BUILD, ONTOLOGY, SL_SCHEMA

SL = Namespace("https://example.org/semantic-layer/")
sv = SchemaView(str(SL_SCHEMA))           # used to expand CURIEs like rtl:NetRevenue
expand = lambda curie: URIRef(sv.expand_curie(curie))

sl = SemanticLayerCompiler()               # loads + validates the definitions
g = Graph().parse(ONTOLOGY)
g.bind("sl", SL)
g.bind("rtl", Namespace("https://example.org/retail/ontology#"))

# 1. Turn every metric into RDF, linked to ontology terms
for m in sl.metrics.values():
    node = SL[f"metric/{m.name}"]
    g.add((node, RDF.type, SL.Metric))
    g.add((node, SL.name, Literal(m.name)))
    g.add((node, SKOS.prefLabel, Literal(m.label)))
    g.add((node, SKOS.definition, Literal(m.description)))
    g.add((node, SL.status, Literal(m.status)))
    g.add((node, DCTERMS.creator, Literal(m.owner)))
    g.add((node, SL.implementsConcept, expand(m.concept)))
    for s in m.synonyms or []:
        g.add((node, SKOS.altLabel, Literal(s)))
    for ref in filter(None, (m.measure, m.numerator, m.denominator)):
        entity = sl.entities[sl.measures[ref].entity]
        if entity.ontology_class:
            g.add((node, SL.computedOver, expand(entity.ontology_class)))

BUILD.mkdir(exist_ok=True)
g.serialize(BUILD / "semantic_catalog.ttl", format="turtle")
print(f"Wrote build/semantic_catalog.ttl ({len(g)} triples)\n")

PREFIXES = """
PREFIX sl:   <https://example.org/semantic-layer/>
PREFIX rtl:  <https://example.org/retail/ontology#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
"""

# 2. Which approved metric answers a word a person (or an LLM) used?
def find_metric(word: str):
    q = PREFIXES + """
    SELECT DISTINCT ?name ?status WHERE {
      ?m a sl:Metric ; sl:name ?name ; sl:status ?status ; sl:implementsConcept ?c .
      { ?m skos:altLabel ?l } UNION { ?m skos:prefLabel ?l }
      UNION { ?c skos:altLabel ?l } UNION { ?c skos:prefLabel ?l }
      FILTER (lcase(str(?l)) = lcase(?word))
    }"""
    return [(str(r.name), str(r.status)) for r in g.query(q, initBindings={"word": Literal(word)})]

for word in ["turnover", "basket size", "buyers", "churn"]:
    print(f"'{word}' ->", find_metric(word) or "no metric yet (a gap to discuss!)")

# 3. Governance check: glossary concepts that have no APPROVED metric yet
q_gaps = PREFIXES + """
SELECT ?label WHERE {
  ?c a skos:Concept ; skos:inScheme rtl:KpiScheme ; skos:prefLabel ?label .
  FILTER NOT EXISTS { ?m sl:implementsConcept ?c ; sl:status "APPROVED" }
}"""
print("\nGlossary concepts without an approved metric:", [str(r.label) for r in g.query(q_gaps)])

# 4. Inheritance through the ontology: metrics about any kind of Order
q_orders = PREFIXES + """
SELECT DISTINCT ?name ?aboutLabel WHERE {
  ?m sl:name ?name ; sl:implementsConcept ?c .
  ?c rtl:isAbout ?about . ?about rdfs:subClassOf* rtl:Order ; rdfs:label ?aboutLabel .
} ORDER BY ?name"""
print("\nMetrics about some kind of Order (uses rdfs:subClassOf*):")
for r in g.query(q_orders):
    print(f"  - {r.name}  (about: {r.aboutLabel})")

# 5. Export a compact context file an AI agent can be given
context = []
for m in sl.metrics.values():
    if m.status != "APPROVED":
        continue
    concept = expand(m.concept)
    refs = [r for r in (m.measure, m.numerator, m.denominator) if r]
    safe_dims = [  # only dimensions reachable without fan-out from every measure
        d for d, dim in sl.dimensions.items()
        if all(sl.join_path(sl.measures[r].entity, dim.entity) is not None for r in refs)
    ]
    context.append({
        "metric": m.name,
        "label": m.label,
        "definition": m.description,
        "business_meaning": str(g.value(concept, SKOS.definition)),
        "synonyms": sorted({*(m.synonyms or []), *map(str, g.objects(concept, SKOS.altLabel))}),
        "unit": m.unit,
        "owner": m.owner,
        "dimensions": safe_dims,
    })
(BUILD / "agent_context.json").write_text(json.dumps(context, indent=2))
print(f"\nWrote build/agent_context.json with {len(context)} approved metrics")
```

```bash
uv run python -m sl.catalog
```

```
Wrote build/semantic_catalog.ttl (168 triples)

'turnover' -> [('net_revenue', 'APPROVED')]
'basket size' -> [('average_order_value', 'APPROVED')]
'buyers' -> [('active_customers', 'APPROVED')]
'churn' -> no metric yet (a gap to discuss!)

Glossary concepts without an approved metric: ['Return rate']

Metrics about some kind of Order (uses rdfs:subClassOf*):
  - average_order_value  (about: Completed order)
  - net_revenue  (about: Completed order)
  - order_count  (about: Completed order)
  - return_rate  (about: Returned order)

Wrote build/agent_context.json with 4 approved metrics
```

Look at `build/agent_context.json`. Notice that `average_order_value` does **not** list `product_category` as a dimension, because the compiler's join planner ruled it out.

---

## 15. Compliance test

A semantic layer is only trustworthy if its numbers match an independent reference. Create `sl/check.py`:

```python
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
```

```bash
uv run python -m sl.check
```

```
PASS  net_revenue          semantic layer=149837.0  reference=149837.0
PASS  order_count          semantic layer=485  reference=485
PASS  average_order_value  semantic layer=308.9423  reference=308.9423

Naive join-then-count: 1183 'orders', AOV 126.66  <- fan-out, wrong
Semantic layer:        485 orders, AOV 308.94
```

The naive query joins orders to items **first**, so every order is counted once per item, and the average order value comes out less than half of the real value. Run this check in CI every time `retail_metrics.yaml` changes.

---

## 16. Run everything again in one go

Once all the files exist, this sequence rebuilds everything from scratch:

```bash
docker compose up -d
uv run python -m sl.explore_ontology
uv run gen-sqlddl schema/retail.yaml > build/retail_ddl.sql
uv run gen-pydantic schema/retail_dataset.yaml > sl/models.py
uv run gen-pydantic schema/semantic_layer.yaml > sl/sl_models.py
uv run python -m sl.generate_data
uv run linkml validate -s schema/retail_dataset.yaml data/retail_seed.yaml
uv run python -m sl.load_postgres
uv run linkml validate -s schema/semantic_layer.yaml semantic/retail_metrics.yaml
uv run python -m sl.create_views
uv run python -m sl.catalog
uv run python -m sl.check
```

---

## 17. Why not rely only on the ontology?

You *could* add a `Metric` class to the ontology with an `expression` property and `status "approved"`. Here is what each layer contributed in this tutorial, and why moving it all into the ontology would be harder:

| Need | Ontology alone | What we used |
|---|---|---|
| Meaning, synonyms, hierarchy (`CompletedOrder` is an `Order`) | ✅ Excellent | Ontology |
| Reject a record that's missing `full_name` | ❌ Open world: missing means *unknown* | LinkML (closed world) |
| Generate SQL tables, Python classes, JSON Schema | ❌ | LinkML generators |
| Check that a formula uses real columns | ❌ An expression is just a text string to OWL | Compiler + LinkML schema |
| Pick the right grain and avoid fan-out | ❌ "Order has items" is true, but it doesn't say *sum before you join* | Measure entity + join cardinality |
| Run as SQL in Postgres | ❌ | Compiler |
| Find the metric behind the word "turnover", list gaps | ✅ (with SPARQL) | Ontology + RDF catalogue |

**The ontology explains what things mean. LinkML checks the shape of the data. The semantic layer does the calculation.** Keep them separate and link them with identifiers (CURIEs), as this project does.

---

## 18. Exercises, troubleshooting and next steps

### Exercises

1. **Add a metric.** Add `gross_revenue` (include `shipping_fee`, from the `orders` entity) with `status: DRAFT`, validate it, and query it with `--allow-draft`.
2. **Close a gap.** Add a `rtl:ChurnRate` concept to the ontology, run `sl.catalog`, and see it appear in the "no approved metric" list.
3. **Change a definition once.** Make `net_revenue` exclude orders with `shipping_fee = 0`. Run `sl.create_views` and `sl.check`. What changes, and what does the reference query need?
4. **Break it on purpose.** Add a join from `customers` to `orders` marked `MANY_TO_ONE` (which is wrong). Which numbers would silently go wrong? How could you detect this? (Hint: test the cardinality with SQL in `check.py`.)
5. **Validate RDF with SHACL.** `uv add pyshacl`, export a few customers as RDF, and validate them against `build/retail.shacl.ttl`.

### Troubleshooting

| Problem | Fix |
|---|---|
| `connection refused` on port 5432 | `docker compose ps` should show *healthy*. Wait a few seconds after `up -d`. |
| Port 5432 already in use | Map `"5433:5432"` and `export DATABASE_URL=postgresql://semantic:semantic@localhost:5433/retail` |
| `ModuleNotFoundError: sl.models` | Run the `gen-pydantic` commands (sections 5 and 10) from the project root |
| `ModuleNotFoundError: sl` | Run scripts from the project root with `uv run python -m sl.<name>` |
| YAML `day is out of range for month` | Quote invalid dates in YAML (`"2026-02-30"`), otherwise PyYAML fails before LinkML sees the value |
| `relation "Order" does not exist` | Run `sl.load_postgres` first, and remember the table names are quoted and case-sensitive |
| Many `linkml lint` warnings | They are recommendations (descriptions, naming style), not errors |

### Where to go next

- **Interchange formats:** export `retail_metrics.yaml` to dbt MetricFlow, Cube, or **Apache Ossie** YAML so other tools can use the same definitions.
- **AI agents:** give `build/agent_context.json` to an LLM as tool context, and let it call `SemanticLayerCompiler.compile()` instead of writing SQL itself.
- **CI:** run `linkml validate` on both YAML files and `sl.check` on every pull request.
- **Richer metrics:** add derived metrics (metric of metrics), time comparisons (month over month), and semi-additive measures (balances).

### References

- LinkML documentation: https://linkml.io/linkml/
- LinkML paper: *LinkML: an open data modeling framework*, GigaScience (2026)
- OWL 2 primer: https://www.w3.org/TR/owl2-primer/
- SKOS reference: https://www.w3.org/TR/skos-reference/
- uv: https://docs.astral.sh/uv/
- psycopg 3: https://www.psycopg.org/psycopg3/docs/
