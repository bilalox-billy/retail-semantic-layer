# Existing Semantic Compiler Solutions

> **Question:** Instead of building `sl/compiler.py` from scratch, could we use an
> existing tool that already does what a semantic compiler does?
>
> **Short answer:** Yes — for the SQL compilation part. Tools like **dbt MetricFlow**
> and **Cube.dev** do exactly what our compiler does, and more. But none of them
> have the OWL/SKOS ontology integration this project adds. That layer is what
> makes this project architecturally distinct.

---

## Table of Contents

1. [What a semantic compiler must do](#1-what-a-semantic-compiler-must-do)
2. [dbt Semantic Layer + MetricFlow](#2-dbt-semantic-layer--metricflow)
3. [Cube.dev](#3-cubedev)
4. [LookML / Google Looker](#4-lookml--google-looker)
5. [Malloy](#5-malloy)
6. [Lightdash](#6-lightdash)
7. [AtScale](#7-atscale)
8. [Comparison Table](#8-comparison-table)
9. [What none of them have — and why this project built its own](#9-what-none-of-them-have--and-why-this-project-built-its-own)
10. [When to use each](#10-when-to-use-each)

---

## 1. What a Semantic Compiler Must Do

Before comparing tools, here is the minimum capability checklist. Our custom
`sl/compiler.py` does all of these:

| Capability | Description |
|---|---|
| **Metric definition format** | A declarative YAML/DSL to define metrics, measures, dimensions |
| **Fan-out protection** | Prevents wrong aggregations when joining tables of different granularities |
| **Governance status** | DRAFT / APPROVED / DEPRECATED lifecycle on each metric |
| **Column validation** | Verifies expression tokens against real DB schema at load time |
| **Dimension-aware SQL** | TIME dimensions get `date_trunc`, CATEGORICAL get GROUP BY |
| **Multi-metric CTEs** | Each metric grain gets its own CTE, joined in a final SELECT |
| **Ontology integration** | Links metric definitions to OWL/SKOS concepts for meaning + synonyms |

The first six are solved by existing tools. The seventh — OWL/SKOS integration —
is unique to this project.

---

## 2. dbt Semantic Layer + MetricFlow

**Website:** https://docs.getdbt.com/docs/use-dbt-semantic-layer/dbt-sl  
**Compiler:** MetricFlow (open source, Python)  
**License:** MetricFlow is Apache 2.0; dbt Semantic Layer hosted features require dbt Cloud  
**Closest to:** Our `sl/compiler.py` — the architecture is almost identical

### How it works

MetricFlow is an open-source Python library that takes YAML metric definitions and
compiles them to database-specific SQL. Its architecture mirrors this project almost
exactly: entities (called **semantic models**), measures, dimensions, metrics, and a
join graph with fan-out protection.

### Metric definition format (MetricFlow YAML)

```yaml
# semantic_models/orders.yml  (MetricFlow)

semantic_models:
  - name: orders
    model: ref('orders')       # ← dbt model (table)
    entities:
      - name: order_id
        type: primary
      - name: customer_id
        type: foreign
    dimensions:
      - name: order_date
        type: time
        type_params: { time_granularity: day }
      - name: status
        type: categorical
    measures:
      - name: order_count
        agg: count_distinct
        expr: order_id
        agg_time_dimension: order_date
      - name: revenue
        agg: sum
        expr: amount

metrics:
  - name: net_revenue
    label: Net Revenue
    type: simple
    type_params:
      measure: revenue
    filter: "{{ Dimension('orders__status') }} = 'COMPLETED'"

  - name: average_order_value
    label: Average Order Value
    type: ratio
    type_params:
      numerator: revenue
      denominator: order_count
```

### How MetricFlow compiles this to SQL

MetricFlow uses the same CTE-per-grain strategy as our compiler. It produces
one sub-query (CTE) per semantic model involved, then joins them. Its fan-out
prevention is based on the same graph traversal idea — it only follows
foreign-key paths that cannot inflate the row count.

```sql
-- MetricFlow output for net_revenue by order_date (month grain)
WITH orders__subq AS (
  SELECT
    DATE_TRUNC('month', order_date) AS metric_time__month,
    SUM(amount) FILTER (WHERE status = 'COMPLETED') AS revenue
  FROM orders
  GROUP BY 1
)
SELECT
  metric_time__month,
  revenue AS net_revenue
FROM orders__subq
ORDER BY 1
```

### What MetricFlow adds over our compiler

- **Multi-warehouse support:** generates dialect-specific SQL for BigQuery,
  Snowflake, Redshift, DuckDB, PostgreSQL, Databricks — our compiler only
  targets PostgreSQL
- **Saved queries:** pre-defined metric + dimension combinations
- **Caching / materialisation:** integrates with dbt's materialisation system
- **dbt Cloud integration:** hosted API, metric store, Slack/Excel integrations
- **Extensive test suite:** thousands of unit tests across warehouses

### What MetricFlow does NOT have

- OWL/SKOS ontology integration — no `concept:` pointer to a semantic concept
- SPARQL-based synonym resolution — no vocabulary-driven metric lookup
- Gap detection — no SPARQL query checking concepts vs. implementations
- AI agent context export with business meaning from an ontology

### Direct comparison with our `retail_metrics.yaml`

| Our project | MetricFlow equivalent |
|---|---|
| `entity.linkml_class` | `semantic_model.model` (dbt model ref) |
| `entity.ontology_class` | No equivalent |
| `measure.aggregation: COUNT_DISTINCT` | `measure.agg: count_distinct` |
| `measure.filters` | `metric.filter` (Jinja filter expression) |
| `metric.type: RATIO` | `metric.type: ratio` with `numerator` / `denominator` |
| `metric.status: APPROVED` | No built-in status/lifecycle |
| `metric.concept: rtl:NetRevenue` | No equivalent |
| `dimension.type: TIME` | `dimension.type: time` |
| `join.cardinality: MANY_TO_ONE` | `entity.type: foreign` (inferred from FK) |

---

## 3. Cube.dev

**Website:** https://cube.dev  
**Compiler:** Cube (JavaScript/TypeScript runtime)  
**License:** Apache 2.0 (open-source core) + Cube Cloud (hosted, paid)  
**Best for:** Teams that want a production-ready semantic layer with caching,
API, and BI tool integrations out of the box

### How it works

Cube defines its schema in JavaScript/TypeScript (or YAML from v0.35+). The Cube
server compiles schema definitions to SQL at query time, runs them against the
database, caches results, and exposes a REST/GraphQL/SQL API that any BI tool can consume.

### Metric definition format (Cube YAML, v0.35+)

```yaml
# schema/Orders.yml  (Cube)

cubes:
  - name: Orders
    sql_table: "Order"

    joins:
      - name: Customers
        sql: "{Orders.customer_id} = {Customers.customer_id}"
        relationship: many_to_one   # ← same concept as MANY_TO_ONE

    dimensions:
      - name: order_date
        sql: order_date
        type: time

      - name: status
        sql: status
        type: string

    measures:
      - name: net_revenue
        sql: "quantity * unit_price - discount"
        type: sum
        filters:
          - sql: "{Orders.status} = 'COMPLETED'"

      - name: order_count
        sql: order_id
        type: count_distinct
        filters:
          - sql: "{Orders.status} = 'COMPLETED'"

      - name: average_order_value
        sql: "{net_revenue} / NULLIF({order_count}, 0)"
        type: number
```

### What Cube adds over our compiler

- **Pre-aggregation engine:** Cube can materialise commonly-requested metric
  combinations into summary tables and serve them sub-second (our compiler
  runs the query fresh every time)
- **Multi-database:** BigQuery, Snowflake, Redshift, Athena, ClickHouse, DuckDB, PostgreSQL
- **Built-in REST + GraphQL + SQL API:** any tool can query Cube without knowing SQL
- **Row-level security:** policies on who sees which rows
- **Playground UI:** interactive browser for exploring metrics and dimensions
- **Data freshness control:** refresh keys for cache invalidation

### What Cube does NOT have

- Ontology integration — no concept of SKOS terms, no `concept:` field
- Governance lifecycle — no DRAFT/APPROVED/DEPRECATED status on metrics
- SPARQL gap detection
- LinkML-based schema validation (structural rules, column checking at load time)

### Direct comparison

| Our project | Cube equivalent |
|---|---|
| `entity` + `linkml_class` | `cube` with `sql_table` |
| `measure.filters` | `measure.filters[].sql` |
| `metric.type: RATIO` | Cube `number` type measure using other measures in expression |
| `join.cardinality: MANY_TO_ONE` | `join.relationship: many_to_one` |
| `dimension.type: TIME` | `dimension.type: time` |
| `metric.status: APPROVED` | No equivalent |
| `metric.concept: rtl:NetRevenue` | No equivalent |
| Fan-out BFS join planner | Built-in join planning (uses relationship type) |

---

## 4. LookML / Google Looker

**Website:** https://cloud.google.com/looker  
**Compiler:** LookML compiler (proprietary, closed source)  
**License:** Proprietary — requires a Looker licence  
**Best for:** Large enterprises already using Google Cloud or Looker

### How it works

LookML is a proprietary modelling language and the original inspiration for most
modern semantic layers. You define **views** (tables), **explores** (join graphs),
**dimensions**, and **measures** in `.lkml` files. Looker's server compiles LookML
to SQL at query time.

### Metric definition format (LookML)

```lookml
# orders.view.lkml

view: orders {
  sql_table_name: "Order" ;;

  dimension: order_id {
    primary_key: yes
    type: string
    sql: ${TABLE}.order_id ;;
  }

  dimension_group: order_date {
    type: time
    timeframes: [date, week, month, quarter, year]
    sql: ${TABLE}.order_date ;;
  }

  dimension: status {
    type: string
    sql: ${TABLE}.status ;;
  }

  measure: net_revenue {
    label: "Net Revenue"
    type: sum
    sql: ${TABLE}.quantity * ${TABLE}.unit_price - ${TABLE}.discount ;;
    filters: [status: "COMPLETED"]
  }

  measure: order_count {
    type: count_distinct
    sql: ${TABLE}.order_id ;;
    filters: [status: "COMPLETED"]
  }

  measure: average_order_value {
    type: number
    sql: ${net_revenue} / NULLIF(${order_count}, 0) ;;
  }
}

# orders.explore.lkml
explore: orders {
  join: customers {
    type: left_outer
    relationship: many_to_one
    sql_on: ${orders.customer_id} = ${customers.customer_id} ;;
  }
}
```

### What LookML adds

- Most mature, battle-tested semantic layer in the industry (since 2012)
- Liquid templating for dynamic SQL generation
- PDTs (Persistent Derived Tables) — materialisation
- Looker Actions, Alerts, Schedules
- Full enterprise BI platform built on top

### What LookML does NOT have

- Open source — cannot run without a Looker licence
- No OWL/SKOS ontology integration
- No DRAFT/APPROVED governance lifecycle
- No SPARQL-based synonym resolution
- Vendor lock-in: LookML only works with Looker

---

## 5. Malloy

**Website:** https://www.malloydata.dev  
**Compiler:** Malloy compiler (open source, TypeScript)  
**License:** MIT  
**Best for:** Teams that want a next-generation query language with semantic
modelling built in; experimental / research use

### How it works

Malloy is a new semantic query language (not just a definition format) created
by engineers from Looker. Unlike the others, Malloy defines both the model AND
the query in the same language. The compiler transforms Malloy queries into SQL.

### What Malloy looks like

```malloy
-- orders.malloy

source: orders is duckdb.table('orders.parquet') extend {
  join_many: order_items on order_id = order_items.order_id
  join_one: customers on customer_id = customers.customer_id

  measure: net_revenue is sum(
    order_items.quantity * order_items.unit_price - order_items.discount
  ) { where: status = 'COMPLETED' }

  measure: order_count is count(distinct order_id) {
    where: status = 'COMPLETED'
  }

  measure: average_order_value is net_revenue / order_count
}

-- Query:
run: orders -> {
  group_by: order_date.month
  aggregate: net_revenue, average_order_value
}
```

### What makes Malloy different

Malloy is a full query language — you don't just define metrics, you query them
in Malloy syntax. It handles fan-out natively (it tracks what grain each measure
lives on). It compiles to SQL for DuckDB, BigQuery, PostgreSQL, and others.

### Limitations

- Very new (alpha/beta quality in many areas)
- No governance lifecycle
- No ontology integration
- Much smaller community and ecosystem than dbt/Cube

---

## 6. Lightdash

**Website:** https://www.lightdash.com  
**Compiler:** dbt + MetricFlow (Lightdash is a BI layer on top)  
**License:** MIT (open source)  
**Best for:** Teams already using dbt who want an open-source BI tool

### How it works

Lightdash reads dbt project files (including MetricFlow metric definitions) and
provides a BI interface. It is not a compiler itself — it uses MetricFlow's
compilation engine. Worth mentioning because it makes the dbt Semantic Layer
usable without dbt Cloud.

---

## 7. AtScale

**Website:** https://www.atscale.com  
**Compiler:** AtScale Universal Semantic Layer (proprietary)  
**License:** Proprietary (enterprise)  
**Best for:** Large enterprises on multiple warehouses who need a centralised
semantic layer with governance and AI integration

### What AtScale adds

- Universal query layer across Snowflake, BigQuery, Databricks, Redshift
- AI/LLM-ready semantic catalogue
- Metric governance with approval workflows (most similar to our `status:` field)
- Excel and BI tool connections via MDX

---

## 8. Comparison Table

| Feature | Our compiler | dbt MetricFlow | Cube.dev | LookML | Malloy |
|---|---|---|---|---|---|
| **License** | Custom (this project) | Apache 2.0 | Apache 2.0 | Proprietary | MIT |
| **Language** | Python | Python | TypeScript/JS | LookML DSL | Malloy DSL |
| **Metric YAML format** | Custom LinkML schema | MetricFlow YAML | Cube YAML / JS | LookML | Malloy |
| **Fan-out protection** | BFS join planner ✓ | ✓ built-in | ✓ built-in | ✓ built-in | ✓ built-in |
| **Governance status** | DRAFT/APPROVED/DEPRECATED ✓ | ✗ | ✗ | ✗ | ✗ |
| **Column validation at load** | ✓ via SchemaView | ✗ (at query time) | ✗ | partial | ✗ |
| **Structural rules** | ✓ LinkML rules | partial | ✗ | ✗ | ✗ |
| **Multi-warehouse SQL** | PostgreSQL only | ✓ 10+ warehouses | ✓ 15+ warehouses | ✓ many | ✓ few |
| **Pre-aggregation / caching** | ✗ | ✗ | ✓ | ✓ PDTs | ✗ |
| **REST / GraphQL API** | ✗ | via dbt Cloud | ✓ built-in | via Looker | ✗ |
| **OWL/SKOS ontology link** | ✓ concept: rtl:XXX | ✗ | ✗ | ✗ | ✗ |
| **SPARQL synonym resolution** | ✓ | ✗ | ✗ | ✗ | ✗ |
| **Gap detection (ontology vs YAML)** | ✓ | ✗ | ✗ | ✗ | ✗ |
| **AI agent context export** | ✓ agent_context.json | ✗ | partial | ✗ | ✗ |
| **Lines of code** | ~220 | ~15,000+ | ~200,000+ | closed source | ~30,000+ |

---

## 9. What None of Them Have — and Why This Project Built Its Own

Every existing tool solves the SQL compilation problem well. Some solve it
better than our custom compiler (more warehouses, caching, APIs). But all of
them are missing the same thing: **the ontology bridge**.

### The three things only this project's architecture provides

**1. The `concept:` pointer**

```yaml
# retail_metrics.yaml
- name: net_revenue
  concept: rtl:NetRevenue      # ← this field does not exist in dbt/Cube/Looker
  status: APPROVED
```

This single field links the metric implementation to an OWL/SKOS concept in
the business ontology. It enables everything else below.

**2. SPARQL synonym resolution**

When an AI agent hears "turnover", it runs a SPARQL query that searches both
the metric's own synonyms AND the SKOS concept's `skos:altLabel` triples in
the ontology. No existing semantic compiler tool does this.

```sparql
-- Only possible because metrics are linked to SKOS concepts
SELECT ?name WHERE {
  ?m sl:implementsConcept ?c .
  { ?c skos:altLabel ?l }         -- searches the ONTOLOGY vocabulary
  UNION { ?m skos:altLabel ?l }   -- and the metric's own synonyms
  FILTER (lcase(str(?l)) = "turnover")
}
```

**3. Gap detection**

```sparql
-- Which KPI concepts exist in the ontology but have no APPROVED metric?
SELECT ?label WHERE {
  ?c skos:inScheme rtl:KpiScheme .      -- the ontology's requirement list
  FILTER NOT EXISTS {
    ?m sl:implementsConcept ?c ;
       sl:status "APPROVED"             -- no certified implementation
  }
}
-- Result: ["Return rate"]
```

This is a governance feature that requires both the ontology (the requirement
list) and the YAML (the delivery record) to be separate artifacts that can be
compared by SPARQL. It is structurally impossible in dbt or Cube because
neither has an independent, machine-readable requirement authority.

### Why they don't have it

dbt, Cube, Looker, and Malloy are **data engineering tools**. Their job is to
turn metric definitions into correct SQL efficiently. They were not designed with
the semantic web stack (OWL, SKOS, RDF, SPARQL) in mind.

This project was explicitly designed to answer a research question: *what does a
semantic layer look like when it is grounded in a formal ontology?* That question
is not in the product roadmap of any existing commercial tool.

---

## 10. When to Use Each

### Use dbt MetricFlow if:
- You already use dbt for your transformations
- You need multi-warehouse support (BigQuery, Snowflake, Redshift, etc.)
- You want a large open-source community and extensive documentation
- You do NOT need ontology integration

```
Cost to adopt: Medium (need to know dbt)
Ontology:      Not supported
SQL safety:    Excellent
Governance:    Basic (no status lifecycle)
```

### Use Cube.dev if:
- You want a production-ready semantic layer with caching and an API
- Your BI tools need a stable query endpoint (REST/GraphQL/SQL)
- You need pre-aggregations for performance
- You do NOT need ontology integration

```
Cost to adopt: Medium (JavaScript/TypeScript schema)
Ontology:      Not supported
SQL safety:    Excellent
Governance:    Not built-in
```

### Use this project's architecture (custom compiler + ontology) if:
- You need metrics to be linked to a formal business ontology
- You need SPARQL-based synonym resolution for AI agents
- You need gap detection between concept requirements and metric implementations
- You are building a knowledge-graph-aware data product
- You want to understand how semantic layers work internally (educational purpose)

```
Cost to adopt: Low for this stack (220 lines of Python)
Ontology:      Full OWL/SKOS integration
SQL safety:    Good (PostgreSQL only)
Governance:    Full DRAFT/APPROVED/DEPRECATED lifecycle
```

### Use LookML / Looker if:
- You are in a large enterprise already using Looker
- You need the most mature, full-featured BI platform on top of your semantic layer
- Budget for enterprise licencing is not a constraint

### Summary decision tree

```
Do you have an existing ontology (OWL/SKOS) you want to link metrics to?
│
├── YES → Use this project's architecture
│         (or extend dbt MetricFlow with a custom catalog layer)
│
└── NO → Do you already use dbt?
         │
         ├── YES → Use dbt MetricFlow
         │
         └── NO → Do you need caching + a hosted API?
                  │
                  ├── YES → Use Cube.dev
                  │
                  └── NO  → Use dbt MetricFlow (simpler to start)
```

---

## References

- MetricFlow: https://docs.getdbt.com/docs/build/about-metricflow
- Cube.dev docs: https://cube.dev/docs
- LookML reference: https://cloud.google.com/looker/docs/reference/lookml-quick-reference
- Malloy language: https://www.malloydata.dev/documentation
- Lightdash: https://docs.lightdash.com
- AtScale: https://www.atscale.com/resource/the-semantic-layer/
