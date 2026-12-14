# Retail Semantic Layer

A complete, end-to-end example of a **governed semantic layer** built on top of:

- **LinkML** — schema language for data modelling and validation
- **OWL 2 + SKOS** — ontology standards for business meaning
- **PostgreSQL** — the physical data store
- **rdflib** — for SPARQL-based governance queries

The project answers one question: *how do you go from a business word like "revenue" to a
correct, consistent SQL query — every time, enforced by machine?*

---

## Table of Contents

1. [The Big Picture — Four Layers](#1-the-big-picture--four-layers)
2. [Layer 1 — The Ontology (Meaning)](#2-layer-1--the-ontology-meaning)
3. [Layer 2 — The Data Schema (Structure)](#3-layer-2--the-data-schema-structure)
4. [Layer 3 — The Semantic Layer Metamodel](#4-layer-3--the-semantic-layer-metamodel)
5. [Layer 4 — The Metric Definitions](#5-layer-4--the-metric-definitions)
6. [How the Ontology Is Exploited — All the Connections](#6-how-the-ontology-is-exploited--all-the-connections)
7. [The Compilation Pipeline — From Word to SQL](#7-the-compilation-pipeline--from-word-to-sql)
8. [The Semantic Catalog — Ontology Meets Metrics in RDF](#8-the-semantic-catalog--ontology-meets-metrics-in-rdf)
9. [The Governance Checks](#9-the-governance-checks)
10. [PostgreSQL Views for BI Tools](#10-postgresql-views-for-bi-tools)
11. [File Map](#11-file-map)
12. [How to Run](#12-how-to-run)

---

## 1. The Big Picture — Four Layers

The project is organised as four stacked layers. Each layer *borrows meaning* from the layer
above it.

```
┌─────────────────────────────────────────────────────────────┐
│  Layer 1 — MEANING                                          │
│  ontology/retail.ttl                                        │
│  "What do Customer, Order, Net Revenue mean?"               │
│  Technology: OWL 2 + SKOS                                   │
└───────────────────┬─────────────────────────────────────────┘
                    │  class_uri / slot_uri / meaning:
                    ▼
┌─────────────────────────────────────────────────────────────┐
│  Layer 2 — STRUCTURE                                        │
│  schema/retail.yaml                                         │
│  "What columns does the Customer table have?"               │
│  Technology: LinkML schema                                  │
└───────────────────┬─────────────────────────────────────────┘
                    │  data_schema: / linkml_class:
                    ▼
┌─────────────────────────────────────────────────────────────┐
│  Layer 3 — METRIC GRAMMAR                                   │
│  schema/semantic_layer.yaml                                 │
│  "What fields is a Metric definition allowed to have?"      │
│  Technology: LinkML schema (a schema that describes schemas)│
└───────────────────┬─────────────────────────────────────────┘
                    │  validates
                    ▼
┌─────────────────────────────────────────────────────────────┐
│  Layer 4 — METRIC DEFINITIONS                               │
│  semantic/retail_metrics.yaml                               │
│  "net_revenue = SUM(qty*price-discount) WHERE status=DONE"  │
│  Technology: YAML file, validated against Layer 3           │
└───────────────────┬─────────────────────────────────────────┘
                    │  compiled by sl/compiler.py
                    ▼
         ┌────────────────────┐
         │   PostgreSQL SQL   │
         │   (CTE queries)    │
         └────────────────────┘
```

> **Rule of thumb:** Layer 1 answers *meaning*, Layer 2 answers *shape*, Layer 3 answers
> *grammar*, Layer 4 answers *maths*. The ontology is the shared authority that all other
> layers point back to.

---

## 2. Layer 1 — The Ontology (Meaning)

**File:** `ontology/retail.ttl`

This is the **business meaning layer**. It defines what every concept *is*, not what data
looks like. It is hand-crafted by a domain expert, not generated.

### 2.1 Class Hierarchy

```mermaid
classDiagram
    class Party {
        "A person or org the business deals with"
    }
    class Customer {
        "A party registered to buy from us"
        +skos:closeMatch schema:Person
    }
    class ActiveCustomer {
        "≡ Customer ∩ ∃places.CompletedOrder"
        "(inferred by OWL reasoner)"
    }
    class Region {
        "A sales region"
        +skos:closeMatch schema:Place
    }
    class Product {
        +skos:exactMatch schema:Product
    }
    class Order {
        +skos:exactMatch schema:Order
    }
    class PendingOrder
    class CompletedOrder {
        "Paid and delivered"
        "Only these count as revenue"
    }
    class CancelledOrder
    class ReturnedOrder
    class OrderItem {
        "One product line inside an order"
        +skos:exactMatch schema:OrderItem
    }

    Party <|-- Customer
    Customer <|-- ActiveCustomer
    Order <|-- PendingOrder
    Order <|-- CompletedOrder
    Order <|-- CancelledOrder
    Order <|-- ReturnedOrder

    Customer "1" --> "*" Order : places / placedBy
    Order    "1" --> "*" OrderItem : contains
    OrderItem --> Product : refersToProduct
    Customer --> Region : locatedIn

    note for CompletedOrder "owl:disjointWith\nCancelledOrder,\nReturnedOrder,\nPendingOrder"
```

**Key things to notice:**

| Concept | Type | What it does |
|---------|------|-------------|
| `rtl:Party` | `owl:Class` | Superclass — `Customer` inherits from it |
| `rtl:ActiveCustomer` | `owl:Class` | Defined by an **OWL inference rule**, not asserted manually |
| `rtl:CompletedOrder` | `owl:Class` | Marked `owl:disjointWith` all other order states |
| `rtl:placedBy` | `owl:ObjectProperty` | Has `owl:inverseOf rtl:places` |
| `rtl:KpiScheme` | `skos:ConceptScheme` | The business KPI glossary |

### 2.2 The ActiveCustomer Inference Rule

This is the most powerful OWL feature in the ontology. `ActiveCustomer` is never manually
tagged — a reasoner derives it automatically:

```turtle
# From ontology/retail.ttl, line 51-59
rtl:ActiveCustomer a owl:Class ;
    rdfs:label "Active customer" ;
    skos:definition "A customer who has placed at least one completed order." ;
    owl:equivalentClass [
        a owl:Class ;
        owl:intersectionOf (
            rtl:Customer
            [ a owl:Restriction ;
              owl:onProperty rtl:places ;
              owl:someValuesFrom rtl:CompletedOrder ]
        )
    ] .
```

**In plain English:** *An ActiveCustomer is any Customer who places at least one CompletedOrder.*
You never label anyone as "active" in the data. The OWL reasoner figures it out from the graph.

### 2.3 The SKOS Business Glossary

The ontology contains a `skos:ConceptScheme` called `rtl:KpiScheme` — a machine-readable
business glossary. It carries **five governed KPI concepts**, each with a definition and
synonyms:

```
rtl:KpiScheme
  ├── rtl:NetRevenue       "Money earned from completed orders, after discounts"
  │   synonyms: revenue, sales, turnover
  ├── rtl:OrderVolume      "How many completed orders were placed"
  │   synonyms: number of orders
  ├── rtl:AverageOrderValue "Typical value of one completed order"
  │   synonyms: AOV, basket size
  ├── rtl:ActiveCustomerCount "How many distinct customers are active"
  │   synonyms: buyers
  └── rtl:ReturnRate       "Share of orders that were returned"
```

> These are **meanings without maths**. The glossary says what "revenue" means in English.
> The actual formula lives in Layer 4.

---

## 3. Layer 2 — The Data Schema (Structure)

**File:** `schema/retail.yaml`

This is a **LinkML schema** — it defines what every database table looks like: columns, data
types, regex patterns, required flags, identifiers.

### 3.1 Entity-Relationship Diagram

```mermaid
erDiagram
    Region {
        string region_id PK "pattern: ^R[0-9]{2}$"
        string name
    }
    Customer {
        string customer_id PK "pattern: ^C[0-9]{4}$"
        string full_name
        string email
        enum   segment   "CONSUMER|SMALL_BUSINESS|ENTERPRISE"
        ref    region_id FK
        date   signup_date
    }
    Product {
        string  product_id PK "pattern: ^P[0-9]{3}$"
        string  name
        enum    category   "ELECTRONICS|HOME|BOOKS|SPORTS"
        decimal list_price "min: 0"
    }
    Order {
        string  order_id  PK "pattern: ^O[0-9]{5}$"
        ref     customer_id FK
        date    order_date
        enum    status    "PENDING|COMPLETED|CANCELLED|RETURNED"
        decimal shipping_fee "min: 0"
    }
    OrderItem {
        string  order_item_id PK "pattern: ^OI[0-9]{6}$"
        ref     order_id FK
        ref     product_id FK
        int     quantity   "min: 1"
        decimal unit_price "min: 0"
        decimal discount   "default: 0"
        decimal line_total "= qty * price - discount"
    }

    Region   ||--o{ Customer  : "locatedIn"
    Customer ||--o{ Order     : "places"
    Order    ||--o{ OrderItem : "contains"
    Product  ||--o{ OrderItem : "refersToProduct"
```

### 3.2 How the Schema Points to the Ontology

Every class and key slot carries a `class_uri` / `slot_uri` annotation that links it to an
ontology term. This is the **first bridge** between Layer 2 and Layer 1:

```yaml
# schema/retail.yaml (extract)

Customer:
  class_uri: rtl:Customer         # ← points to ontology/retail.ttl
  attributes:
    region_id:
      slot_uri: rtl:locatedIn     # ← the ontology's object property
    ...

Order:
  class_uri: rtl:Order
  attributes:
    customer_id:
      slot_uri: rtl:placedBy      # ← uses the ontology's inverse property

enums:
  OrderStatus:
    permissible_values:
      COMPLETED:
        meaning: rtl:CompletedOrder   # ← enum value maps to ontology class
      CANCELLED:
        meaning: rtl:CancelledOrder
```

> `meaning: rtl:CompletedOrder` is the key link: it means that whenever a row has
> `status = COMPLETED`, the ontology knows it represents an instance of `rtl:CompletedOrder`
> — which is `disjointWith` all others, and which the `ActiveCustomer` rule depends on.

---

## 4. Layer 3 — The Semantic Layer Metamodel

**File:** `schema/semantic_layer.yaml`

This is a **LinkML schema that describes metric definition files** — a schema for schemas.
Think of it as the grammar that `semantic/retail_metrics.yaml` must follow.

### 4.1 Metamodel Class Diagram

```mermaid
classDiagram
    class SemanticLayer {
        +name: string
        +description: string
        +data_schema: string
        +entities: Entity[]
        +dimensions: Dimension[]
        +measures: Measure[]
        +metrics: Metric[]
    }
    class Entity {
        +name: string
        +linkml_class: string
        +ontology_class: uriorcurie
        +joins: Join[]
    }
    class Join {
        +to_entity: Entity
        +from_column: string
        +to_column: string
        +cardinality: MANY_TO_ONE|ONE_TO_ONE
    }
    class Dimension {
        +name: string
        +entity: Entity
        +expression: SQL
        +type: TIME|CATEGORICAL
        +ontology_property: uriorcurie
    }
    class Measure {
        +name: string
        +entity: Entity
        +aggregation: SUM|COUNT|COUNT_DISTINCT|AVG|MIN|MAX
        +expression: SQL
        +filters: Filter[]
    }
    class Metric {
        +name: string
        +label: string
        +description: string
        +type: SIMPLE|RATIO
        +measure: Measure
        +numerator: Measure
        +denominator: Measure
        +status: DRAFT|APPROVED|DEPRECATED
        +owner: string
        +concept: uriorcurie
        +synonyms: string[]
        +unit: string
    }
    class Filter {
        +dimension: Dimension
        +values: string[]
    }

    SemanticLayer "1" *-- "*" Entity
    SemanticLayer "1" *-- "*" Dimension
    SemanticLayer "1" *-- "*" Measure
    SemanticLayer "1" *-- "*" Metric
    Entity "1" *-- "*" Join
    Measure "1" *-- "*" Filter
    Metric --> Measure : measure/numerator/denominator
    Dimension --> Entity : lives on
    Measure --> Entity : grain
```

**Two ontology hooks in this metamodel:**

| Field | Type | What it does |
|-------|------|-------------|
| `Entity.ontology_class` | `uriorcurie` | Declares which OWL class this table represents (e.g. `rtl:Order`) |
| `Metric.concept` | `uriorcurie` | Links the metric to a SKOS concept in the KPI glossary (e.g. `rtl:NetRevenue`) |

---

## 5. Layer 4 — The Metric Definitions

**File:** `semantic/retail_metrics.yaml`

This is the **actual metric catalogue** for the retail business. It is validated against
the metamodel (Layer 3) and compiled to SQL (by `sl/compiler.py`).

### 5.1 Structure of retail_metrics.yaml

```
retail_metrics.yaml
│
├── data_schema: schema/retail.yaml   ← which DB schema to use
│
├── entities: (5 tables as named graph nodes)
│   ├── order_items  → OrderItem  (ontology_class: rtl:OrderItem)
│   ├── orders       → Order      (ontology_class: rtl:Order)
│   ├── customers    → Customer   (ontology_class: rtl:Customer)
│   ├── products     → Product    (ontology_class: rtl:Product)
│   └── regions      → Region     (ontology_class: rtl:Region)
│
├── joins: (safe, non-fan-out paths)
│   order_items  ──MANY_TO_ONE──► orders
│   order_items  ──MANY_TO_ONE──► products
│   orders       ──MANY_TO_ONE──► customers
│   customers    ──MANY_TO_ONE──► regions
│
├── dimensions: (things you can GROUP BY or filter on)
│   ├── order_date        (TIME)
│   ├── order_status      (CATEGORICAL)
│   ├── customer_segment  (CATEGORICAL)
│   ├── customer_region   (CATEGORICAL, ontology_property: rtl:locatedIn)
│   └── product_category  (CATEGORICAL)
│
├── measures: (raw aggregations)
│   ├── net_line_revenue  = SUM(qty*price-discount) WHERE status=COMPLETED
│   ├── completed_orders  = COUNT_DISTINCT(order_id) WHERE status=COMPLETED
│   ├── buying_customers  = COUNT_DISTINCT(customer_id) WHERE status=COMPLETED
│   ├── returned_orders   = COUNT_DISTINCT(order_id) WHERE status=RETURNED
│   └── closed_orders     = COUNT_DISTINCT(order_id) WHERE status IN (COMPLETED,RETURNED)
│
└── metrics: (governed business metrics)
    ├── net_revenue          SIMPLE   concept: rtl:NetRevenue         APPROVED
    ├── order_count          SIMPLE   concept: rtl:OrderVolume        APPROVED
    ├── average_order_value  RATIO    concept: rtl:AverageOrderValue  APPROVED
    ├── active_customers     SIMPLE   concept: rtl:ActiveCustomerCount APPROVED
    └── return_rate          RATIO    concept: rtl:ReturnRate         DRAFT
```

### 5.2 Anatomy of One Metric (net_revenue)

```yaml
# semantic/retail_metrics.yaml

- name: net_revenue
  label: Net revenue
  description: Revenue from completed orders after line discounts, excluding shipping.
  type: SIMPLE
  measure: net_line_revenue      # ← points to a measure defined above
  status: APPROVED               # ← governance gate: DRAFT metrics are blocked
  owner: finance                 # ← maps to dcterms:creator in RDF
  concept: rtl:NetRevenue        # ← links to SKOS glossary in the ontology
  synonyms: [ revenue, sales, turnover ]
  unit: EUR
```

```yaml
# The measure it points to:
- name: net_line_revenue
  entity: order_items            # ← grain = one row of OrderItem
  aggregation: SUM
  expression: quantity * unit_price - discount
  filters:
  - dimension: order_status
    values: [ COMPLETED ]        # ← "COMPLETED" is mapped to rtl:CompletedOrder
                                 #   via the enum's meaning: in retail.yaml
```

### 5.3 The RATIO Metric (average_order_value)

A `RATIO` metric computes `numerator / denominator` from two separate CTEs, preventing fan-out:

```yaml
- name: average_order_value
  type: RATIO
  numerator: net_line_revenue    # SUM(qty*price-discount) — grain: OrderItem
  denominator: completed_orders  # COUNT_DISTINCT(order_id) — grain: Order
  concept: rtl:AverageOrderValue
```

> **Why two CTEs?** If you join OrderItems to Orders first, then `COUNT(order_id)` counts
> *items*, not orders. The compiler generates one CTE per entity grain and joins them at
> the end, so each aggregation is correct.

---

## 6. How the Ontology Is Exploited — All the Connections

This is the central diagram of the project. The ontology is not just documentation —
it is **actively used** by three different systems.

```
                    ontology/retail.ttl
                    ┌─────────────────────────────────────┐
                    │  rtl:Customer                       │
                    │  rtl:Order                          │
                    │  rtl:CompletedOrder                 │
                    │  rtl:placedBy  (ObjectProperty)     │
                    │  rtl:locatedIn (ObjectProperty)     │
                    │  rtl:NetRevenue (skos:Concept)      │
                    │  rtl:AverageOrderValue (skos:Concept│
                    │  rtl:ActiveCustomer (OWL rule)      │
                    └───┬───────────────┬─────────────────┘
                        │               │
           ┌────────────┘               └─────────────────────┐
           │  class_uri / slot_uri                            │  concept: / ontology_class:
           │  / meaning:                                      │
           ▼                                                  ▼
  schema/retail.yaml                           semantic/retail_metrics.yaml
  ┌─────────────────────────┐                 ┌───────────────────────────────┐
  │ Customer                │                 │ entity: orders                │
  │   class_uri: rtl:Customer│                 │   ontology_class: rtl:Order   │
  │   region_id:            │                 │                               │
  │     slot_uri: rtl:locatedIn│               │ metric: net_revenue           │
  │                         │                 │   concept: rtl:NetRevenue     │
  │ OrderStatus enum:       │                 │                               │
  │   COMPLETED:            │                 │ dimension: customer_region    │
  │     meaning: rtl:CompletedOrder│           │   ontology_property:rtl:locatedIn│
  └─────────────────────────┘                 └───────────────────────────────┘
           │                                              │
           │  SchemaView (linkml-runtime)                │  rdflib
           ▼                                              ▼
  sl/compiler.py                              sl/catalog.py
  ┌────────────────────────────┐             ┌────────────────────────────────┐
  │ Uses the schema to:        │             │ Merges ontology + metrics into │
  │ 1. verify column names     │             │ one RDF graph, then runs SPARQL│
  │ 2. plan fan-out-safe joins │             │ to find gaps and build AI      │
  │ 3. generate SQL CTEs       │             │ agent context                  │
  └────────────────────────────┘             └────────────────────────────────┘
```

### 6.1 Connection Map (all ontology references)

| File | Field | Ontology term referenced | Why |
|------|-------|--------------------------|-----|
| `schema/retail.yaml` | `Customer.class_uri` | `rtl:Customer` | Gives the data class its semantic identity |
| `schema/retail.yaml` | `Order.class_uri` | `rtl:Order` | Same |
| `schema/retail.yaml` | `customer_id.slot_uri` | `rtl:placedBy` | The DB FK column carries the ontology's object property |
| `schema/retail.yaml` | `region_id.slot_uri` | `rtl:locatedIn` | Same |
| `schema/retail.yaml` | `COMPLETED.meaning` | `rtl:CompletedOrder` | Enum value maps to OWL subclass |
| `schema/retail.yaml` | `CANCELLED.meaning` | `rtl:CancelledOrder` | Same |
| `semantic/retail_metrics.yaml` | `entity.ontology_class` | `rtl:Order`, `rtl:Customer` etc. | Each DB table declared as an OWL class |
| `semantic/retail_metrics.yaml` | `metric.concept` | `rtl:NetRevenue`, `rtl:AOV` etc. | Each metric bound to a glossary concept |
| `semantic/retail_metrics.yaml` | `dimension.ontology_property` | `rtl:locatedIn` | The `customer_region` dimension carries its OWL property |
| `sl/catalog.py` | `SL.implementsConcept` | every `rtl:*Concept` | RDF triple linking metric node to SKOS concept |
| `sl/catalog.py` | `SL.computedOver` | `rtl:OrderItem`, `rtl:Order` etc. | RDF triple linking metric to its entity class |

---

## 7. The Compilation Pipeline — From Word to SQL

**File:** `sl/compiler.py`

When you run:

```bash
python -m sl.query --metrics net_revenue,average_order_value --by order_date --grain month
```

The compiler goes through these exact steps:

```
Step 1: LOAD & VALIDATE
  retail_metrics.yaml  ──linkml.validate──► validated against semantic_layer.yaml
  Pydantic model (SemanticLayer) is built from the YAML.

Step 2: COLUMN VERIFICATION (uses LinkML SchemaView on retail.yaml)
  For each measure expression, verify every token is a real column.
  e.g. "quantity * unit_price - discount" → columns of OrderItem? ✓
  For each join, verify from_column and to_column exist on their tables.

Step 3: RESOLVE METRICS → MEASURES → ENTITIES
  net_revenue      → measure: net_line_revenue → entity: order_items (= "OrderItem" table)
  average_order_value → numerator: net_line_revenue   → entity: order_items
                     → denominator: completed_orders  → entity: orders

Step 4: JOIN PLANNING (fan-out prevention)
  Dimension "order_date" lives on entity "orders".
  Measure "net_line_revenue" is on entity "order_items".
  BFS path: order_items ──MANY_TO_ONE──► orders (safe, no fan-out)
  If path goes through a ONE_TO_MANY join → error raised.

Step 5: SQL GENERATION
  One CTE per entity grain:

    WITH m_order_items AS (
      SELECT date_trunc('month', orders.order_date)::date AS order_date,
             SUM(order_items.quantity * order_items.unit_price
                 - order_items.discount)
             FILTER (WHERE order_status IN ('COMPLETED')) AS net_line_revenue
      FROM "OrderItem" AS order_items
      LEFT JOIN "Order" AS orders
             ON order_items.order_id = orders.order_id
      GROUP BY 1
    ),
    m_orders AS (
      SELECT date_trunc('month', orders.order_date)::date AS order_date,
             COUNT(DISTINCT orders.order_id)
             FILTER (WHERE order_status IN ('COMPLETED')) AS completed_orders
      FROM "Order" AS orders
      GROUP BY 1
    )
    SELECT order_date,
           net_line_revenue AS net_revenue,
           ROUND(net_line_revenue::numeric / NULLIF(completed_orders,0), 4)
               AS average_order_value
    FROM m_order_items
    FULL OUTER JOIN m_orders USING (order_date)
    ORDER BY order_date

Step 6: EXECUTE against PostgreSQL
```

### 7.1 Why the Fan-Out Check Matters

```
WRONG naive query:
  SELECT COUNT(order_id), SUM(quantity * unit_price)
  FROM "Order" o JOIN "OrderItem" i USING (order_id)
  WHERE o.status = 'COMPLETED'

  → COUNT(order_id) = 15,000  ← counts items, not orders!
  → AOV = inflated by number of items per basket

CORRECT semantic layer:
  → Each measure is aggregated at its own grain (Order or OrderItem)
  → CTEs are joined AFTER aggregation, not before
  → COUNT(order_id) = 3,000   ← correct distinct orders
  → AOV = correct
```

The compiler refuses any join path that would go from a "one" side to a "many" side.

---

## 8. The Semantic Catalog — Ontology Meets Metrics in RDF

**File:** `sl/catalog.py`

This script produces `build/semantic_catalog.ttl` — a **merged RDF graph** that combines:

- The business ontology (`ontology/retail.ttl`) — all OWL + SKOS triples
- Every metric definition from `semantic/retail_metrics.yaml` — turned into RDF nodes

```
                    rdflib Graph
        ┌────────────────────────────────────────────────────────┐
        │                                                        │
        │  ontology/retail.ttl                                   │
        │  (loaded as-is — 50+ OWL+SKOS triples)                │
        │                                                        │
        │  +                                                     │
        │                                                        │
        │  For each metric in retail_metrics.yaml:               │
        │                                                        │
        │  sl:metric/net_revenue                                 │
        │    a sl:Metric                                         │
        │    skos:prefLabel "Net revenue"                        │
        │    skos:definition "Revenue from completed orders..."  │
        │    skos:altLabel "revenue", "sales", "turnover"        │
        │    sl:status "APPROVED"                                │
        │    dcterms:creator "finance"                           │
        │    sl:implementsConcept  rtl:NetRevenue      ◄──────┐  │
        │    sl:computedOver       rtl:OrderItem               │  │
        │                                                      │  │
        │  rtl:NetRevenue (already in ontology)                │  │
        │    a skos:Concept                                    │  │
        │    skos:definition "Money earned from completed..."  │  │
        │    skos:altLabel "turnover", "sales" ────────────────┘  │
        │                                                        │
        └────────────────────────────────────────────────────────┘
                             │
                        SPARQL queries
```

### 8.1 What the Merged Graph Enables

#### SPARQL Query 1 — Synonym resolution (for AI agents)

**Question:** A user types "turnover" — which metric answers that?

```sparql
SELECT DISTINCT ?name ?status WHERE {
  ?m a sl:Metric ; sl:name ?name ; sl:status ?status ; sl:implementsConcept ?c .
  { ?m skos:altLabel ?l }
  UNION { ?m skos:prefLabel ?l }
  UNION { ?c skos:altLabel ?l }     ← searches the ONTOLOGY's synonyms too
  UNION { ?c skos:prefLabel ?l }
  FILTER (lcase(str(?l)) = lcase(?word))
}
```

**Result:** `"turnover"` → `net_revenue (APPROVED)`. The synonym comes from the **ontology**
(`rtl:NetRevenue skos:altLabel "turnover"`), not from the metric definition. Because the
metric is linked to the concept via `sl:implementsConcept`, the query finds it through
the ontology's vocabulary.

```
Input words → resolution:
  "turnover"   → net_revenue   (APPROVED)   ← found via rtl:NetRevenue.altLabel
  "basket size" → average_order_value (APPROVED) ← found via rtl:AverageOrderValue.altLabel
  "buyers"     → active_customers (APPROVED)  ← found via metric.synonyms
  "churn"      → no metric yet  ← gap to discuss!
```

#### SPARQL Query 2 — Governance gap detection

**Question:** Which KPI concepts in the glossary have no approved metric yet?

```sparql
SELECT ?label WHERE {
  ?c a skos:Concept ;
     skos:inScheme rtl:KpiScheme ;
     skos:prefLabel ?label .
  FILTER NOT EXISTS {
    ?m sl:implementsConcept ?c ;
       sl:status "APPROVED"
  }
}
```

This finds SKOS concepts that exist in the ontology but have no certified metric covering
them. The result flags `ReturnRate` (status: DRAFT) as a gap.

#### SPARQL Query 3 — Ontology inheritance traversal

**Question:** Which metrics are about *any kind of Order* (including sub-states)?

```sparql
SELECT DISTINCT ?name ?aboutLabel WHERE {
  ?m sl:name ?name ; sl:implementsConcept ?c .
  ?c rtl:isAbout ?about .
  ?about rdfs:subClassOf* rtl:Order ;   ← walks the class hierarchy
         rdfs:label ?aboutLabel .
}
```

Result: `net_revenue`, `order_count`, `average_order_value`, `return_rate` —
all because they link to concepts (`rtl:isAbout`) that point to `CompletedOrder`
or `ReturnedOrder`, which are subclasses of `rtl:Order`.

### 8.2 AI Agent Context Export

```python
# catalog.py also writes build/agent_context.json
# Every approved metric gets a rich context record:
{
  "metric": "net_revenue",
  "label": "Net revenue",
  "definition": "Revenue from completed orders after line discounts...",
  "business_meaning": "Money earned from completed orders, after line discounts, excluding shipping.",
                   # ↑ from the ONTOLOGY (rtl:NetRevenue.skos:definition)
                   #   not from the metric definition — that's what concept: gives us
  "synonyms": ["revenue", "sales", "turnover"],
             # ↑ merged from metric.synonyms + ontology concept.skos:altLabel
  "unit": "EUR",
  "owner": "finance",
  "dimensions": ["order_date", "customer_segment", "customer_region", "product_category"]
}
```

An AI agent fed this JSON can resolve *"show me turnover by region"* → `net_revenue` by
`customer_region` — entirely from the merged ontology vocabulary.

---

## 9. The Governance Checks

**File:** `sl/check.py`

This compliance script verifies that the **semantic layer's output matches hand-written
reference SQL**. It is the safety net that proves the compiler generates correct numbers:

```
Hand-written reference SQL                 Semantic layer compiled SQL
┌────────────────────────────┐            ┌──────────────────────────────┐
│ SELECT SUM(i.qty*i.price   │  MUST      │ WITH m_order_items AS (      │
│ - i.discount)              │  EQUAL     │   SELECT SUM(quantity*       │
│ FROM "OrderItem" i         │  ══════════│   unit_price-discount)       │
│ JOIN "Order" o USING(...)  │            │   FILTER(WHERE status=       │
│ WHERE o.status='COMPLETED' │            │   'COMPLETED') ...)          │
└────────────────────────────┘            └──────────────────────────────┘
```

It also demonstrates **why the fan-out protection matters**:

```
Naive join-then-count: 15,000 "orders", AOV 12.50  ← WRONG (counts items)
Semantic layer:         3,000  orders,  AOV 62.50  ← correct
```

---

## 10. PostgreSQL Views for BI Tools

**File:** `sl/create_views.py`

The semantic layer is published as PostgreSQL views so that BI tools (Metabase, Superset,
Tableau, dbt) can query metrics without knowing the underlying SQL:

```
semantic.kpi_monthly
  → metrics: net_revenue, order_count, average_order_value, active_customers
  → by: order_date (monthly grain)

semantic.kpi_by_region_segment
  → metrics: net_revenue, order_count, average_order_value
  → by: customer_region, customer_segment

semantic.revenue_by_category
  → metric: net_revenue
  → by: product_category
```

Every view carries a comment: `Generated from semantic/retail_metrics.yaml. Do not edit by hand.`

---

## 11. File Map

```
retail-semantic-layer/
│
├── ontology/
│   └── retail.ttl              Layer 1: OWL+SKOS business ontology
│
├── schema/
│   ├── retail.yaml             Layer 2: LinkML data schema (tables + columns)
│   ├── retail_dataset.yaml     Wrapper schema for bulk data loading
│   └── semantic_layer.yaml     Layer 3: Metamodel (grammar for metric files)
│
├── semantic/
│   └── retail_metrics.yaml     Layer 4: The actual metric definitions
│
├── sl/
│   ├── config.py               Shared file paths and DB URL
│   ├── sl_models.py            Pydantic models generated from semantic_layer.yaml
│   ├── models.py               Pydantic models generated from retail.yaml
│   ├── generate_data.py        Seed data generator
│   ├── load_postgres.py        Loads seed data into PostgreSQL
│   ├── explore_ontology.py     Step 5: SPARQL queries over the ontology
│   ├── compiler.py             Step 6: Compiles metric requests → SQL
│   ├── query.py                Step 7: CLI to run metric queries
│   ├── create_views.py         Step 8: Publishes views to PostgreSQL
│   ├── catalog.py              Step 9: Merges ontology + metrics → RDF catalog
│   └── check.py                Step 10: Compliance checks
│
├── data/
│   └── retail_seed.yaml        Sample retail data
│
├── docker-compose.yaml         Runs PostgreSQL locally
└── pyproject.toml              Python dependencies (linkml, rdflib, psycopg)
```

---

## 12. How to Run

### Prerequisites

```bash
# Start PostgreSQL
docker compose up -d

# Install dependencies (uses uv)
uv sync
```

### Step-by-step

```bash
# Step 1: Explore the ontology with SPARQL
uv run python -m sl.explore_ontology

# Step 2: Generate and load seed data
uv run python -m sl.generate_data
uv run python -m sl.load_postgres

# Step 3: Query metrics from the CLI
uv run python -m sl.query --metrics net_revenue,order_count --by order_date
uv run python -m sl.query --metrics net_revenue --by customer_region,customer_segment
uv run python -m sl.query --metrics average_order_value --by product_category --show-sql

# Step 4: Create PostgreSQL views for BI tools
uv run python -m sl.create_views

# Step 5: Build the semantic catalog (ontology + metrics in one RDF graph)
uv run python -m sl.catalog

# Step 6: Run compliance checks
uv run python -m sl.check
```

### What --show-sql looks like

```bash
uv run python -m sl.query \
  --metrics net_revenue,average_order_value \
  --by order_date \
  --grain month \
  --show-sql
```

Output:
```sql
WITH m_order_items AS (
  SELECT date_trunc('month', orders.order_date)::date AS order_date,
         SUM(order_items.quantity * order_items.unit_price - order_items.discount)
           FILTER (WHERE order_status IN ('COMPLETED')) AS net_line_revenue
  FROM "OrderItem" AS order_items
  LEFT JOIN "Order" AS orders ON order_items.order_id = orders.order_id
  GROUP BY 1
),
m_orders AS (
  SELECT date_trunc('month', orders.order_date)::date AS order_date,
         COUNT(DISTINCT orders.order_id)
           FILTER (WHERE order_status IN ('COMPLETED')) AS completed_orders
  FROM "Order" AS orders
  GROUP BY 1
)
SELECT order_date,
       net_line_revenue AS net_revenue,
       ROUND(net_line_revenue::numeric / NULLIF(completed_orders, 0), 4) AS average_order_value
FROM m_order_items
FULL OUTER JOIN m_orders USING (order_date)
ORDER BY order_date
```

---

## Summary: The Ontology as the Backbone

```
Every arrow in this diagram is an ontology reference:

  retail.yaml  ──class_uri──────────────────► rtl:Customer, rtl:Order, …
  retail.yaml  ──slot_uri───────────────────► rtl:placedBy, rtl:locatedIn, …
  retail.yaml  ──enum meaning: ────────────► rtl:CompletedOrder, …
  retail_metrics.yaml ──ontology_class:────► rtl:Order, rtl:OrderItem, …
  retail_metrics.yaml ──concept:───────────► rtl:NetRevenue, rtl:AOV, …
  catalog.py   ──implementsConcept:────────► rtl:NetRevenue (SKOS concept)
  catalog.py   ──computedOver:─────────────► rtl:OrderItem (OWL class)
  catalog.py   ──SPARQL subClassOf*:───────► walks rtl:Order hierarchy
  catalog.py   ──SPARQL altLabel:──────────► resolves "turnover" → net_revenue
```

The ontology is **not documentation** — it is the **shared vocabulary** that lets the
compiler, the validator, the catalog, and the AI agent all talk about the same things
with the same words, with the same meanings, enforced by machine.
