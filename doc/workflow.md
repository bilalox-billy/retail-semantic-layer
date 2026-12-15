# End-to-End Workflow: From Question to Answer

> **Example question traced throughout this document:**
> *"What was our turnover by region last month?"*
>
> This document follows that one question through every phase of the system,
> showing the exact input, the code that processes it, and the output that
> moves to the next phase.

---

## Overview — All Phases at a Glance

```
 ┌─────────────────────────────────────────────────────────────────┐
 │  BUILD PHASE  (runs once at startup, not per question)          │
 │                                                                 │
 │  Phase 0 ── catalog.py ──► agent_context.json                  │
 │                             semantic_catalog.ttl               │
 └─────────────────────────────────────────────────────────────────┘
                              │
                     question arrives
                              │
 ┌─────────────────────────────────────────────────────────────────┐
 │  RUNTIME PHASE  (runs per question)                             │
 │                                                                 │
 │  Phase 1 ── Agent reads agent_context.json                     │
 │  Phase 2 ── catalog.py → find_metric()   synonym → metric name │
 │  Phase 3 ── Agent maps words → dimensions + grain + filter     │
 │  Phase 4 ── compiler.py __init__   YAML load + validation      │
 │  Phase 5 ── compiler.py __init__   column verification         │
 │  Phase 6 ── compiler.py compile()  governance gate             │
 │  Phase 7 ── compiler.py compile()  measure → entity grouping   │
 │  Phase 8 ── compiler.py join_path() BFS join planning          │
 │  Phase 9 ── compiler.py compile()  SQL generation              │
 │  Phase 10 ─ compiler.py run()      PostgreSQL execution        │
 │  Phase 11 ─ query.py show()        format + return answer      │
 └─────────────────────────────────────────────────────────────────┘
```

---

## Phase 0 — Build the Agent Context

**When:** Once at startup, before any question arrives.
**Code file:** `sl/catalog.py`

### What it does

Merges two artifacts into one RDF graph, then exports two output files the
agent will use at runtime:

1. Loads the full OWL+SKOS ontology (`ontology/retail.ttl`)
2. Loads and validates `semantic/retail_metrics.yaml` via `SemanticLayerCompiler`
3. Turns every metric into RDF triples, linking it to its SKOS concept
4. Serialises the merged graph to `build/semantic_catalog.ttl`
5. Exports a compact JSON context file to `build/agent_context.json`

### Input

```
ontology/retail.ttl              (OWL classes, SKOS concepts, synonyms, definitions)
semantic/retail_metrics.yaml     (metric names, formulas, statuses, concept pointers)
schema/semantic_layer.yaml       (metamodel — used by SemanticLayerCompiler to validate)
schema/retail.yaml               (data schema — used to build safe dimension lists)
```

### Code

```python
# sl/catalog.py (key lines)

sl = SemanticLayerCompiler()          # loads + validates retail_metrics.yaml
g  = Graph().parse(ONTOLOGY)          # loads ontology/retail.ttl into rdflib

for m in sl.metrics.values():
    node = SL[f"metric/{m.name}"]
    g.add((node, RDF.type,            SL.Metric))
    g.add((node, SL.name,             Literal(m.name)))
    g.add((node, SKOS.prefLabel,      Literal(m.label)))
    g.add((node, SL.status,           Literal(m.status)))
    g.add((node, DCTERMS.creator,     Literal(m.owner)))
    g.add((node, SL.implementsConcept, expand(m.concept)))  # e.g. rtl:NetRevenue
    for s in m.synonyms or []:
        g.add((node, SKOS.altLabel,   Literal(s)))

g.serialize(BUILD / "semantic_catalog.ttl")   # full merged RDF graph

# agent_context.json: one record per APPROVED metric
context.append({
    "metric":           m.name,
    "label":            m.label,
    "definition":       m.description,
    "business_meaning": str(g.value(concept, SKOS.definition)),  # from ONTOLOGY
    "synonyms":         [...],  # merged from metric + ontology concept
    "dimensions":       safe_dims,  # only fan-out-safe dimensions
})
```

### Output

```json
// build/agent_context.json  (one entry per APPROVED metric)
[
  {
    "metric":           "net_revenue",
    "label":            "Net revenue",
    "definition":       "Revenue from completed orders after line discounts...",
    "business_meaning": "Money earned from completed orders, after line discounts, excluding shipping.",
    "synonyms":         ["revenue", "sales", "turnover"],
    "unit":             "EUR",
    "owner":            "finance",
    "dimensions":       ["order_date", "customer_segment", "customer_region", "product_category"]
  },
  ...
]
```

```turtle
# build/semantic_catalog.ttl  (merged RDF — excerpt)
sl:metric/net_revenue
    a sl:Metric ;
    sl:name "net_revenue" ;
    sl:status "APPROVED" ;
    sl:implementsConcept rtl:NetRevenue ;   ← links to ontology
    skos:altLabel "revenue", "sales", "turnover" .

rtl:NetRevenue
    a skos:Concept ;
    skos:altLabel "turnover", "sales", "revenue" ;  ← from ontology
    skos:definition "Money earned from completed orders..." .
```

---

## Phase 1 — Question Arrives, Agent Reads Context

**When:** Each time a user sends a question.
**Code file:** Agent (LLM) + `build/agent_context.json`

### What it does

The agent receives the user's natural language question. It has been given
`build/agent_context.json` as part of its system prompt. It scans its known
metrics for words that match the question.

### Input

```
User question:  "What was our turnover by region last month?"
System context: build/agent_context.json  (all APPROVED metrics with synonyms + dimensions)
```

### Code

```python
# The agent reasons over agent_context.json (pseudo-code):
for metric_record in agent_context:
    if any(syn in question.lower() for syn in metric_record["synonyms"]):
        candidate_metric = metric_record["metric"]   # → "net_revenue"
        break

# From "turnover" → found in net_revenue.synonyms → candidate = "net_revenue"
# Also extracts:
#   "region"      → check metric_record["dimensions"] → "customer_region" ✓
#   "last month"  → "order_date" dimension (TIME type) + WHERE filter
```

### Output

```
Candidate metric: "net_revenue"
Words remaining to map: "by region", "last month"
```

---

## Phase 2 — Synonym Resolution via SPARQL

**When:** When the agent needs to verify the metric match against the full ontology vocabulary.
**Code file:** `sl/catalog.py` → `find_metric()`

### What it does

Runs a SPARQL query over the merged RDF graph (`semantic_catalog.ttl`). Searches
for the user's word across four label sources simultaneously: the metric's own
`skos:prefLabel`, the metric's own `skos:altLabel`, the linked SKOS concept's
`skos:prefLabel`, and the concept's `skos:altLabel`. This means words that only
exist in the ontology (not in the YAML) are still resolved.

### Input

```
word = "turnover"
graph = build/semantic_catalog.ttl  (ontology + metrics merged)
```

### Code

```sparql
-- SPARQL query in find_metric() (sl/catalog.py lines 50-57)

SELECT DISTINCT ?name ?status WHERE {
  ?m a sl:Metric ;
     sl:name    ?name ;
     sl:status  ?status ;
     sl:implementsConcept ?c .

  { ?m skos:altLabel  ?l }   -- metric's own synonyms (e.g. "revenue", "sales")
  UNION
  { ?m skos:prefLabel ?l }   -- metric's display label (e.g. "Net revenue")
  UNION
  { ?c skos:altLabel  ?l }   -- ONTOLOGY concept synonyms (e.g. "turnover" from rtl:NetRevenue)
  UNION
  { ?c skos:prefLabel ?l }   -- ONTOLOGY concept label   (e.g. "Net revenue")

  FILTER (lcase(str(?l)) = lcase(?word))
}
```

```python
# Python call (sl/catalog.py)
find_metric("turnover")   # → [("net_revenue", "APPROVED")]
find_metric("basket size")# → [("average_order_value", "APPROVED")]
find_metric("buyers")     # → [("active_customers", "APPROVED")]
find_metric("churn")      # → []  — no metric yet, gap to flag
```

### Output

```
[("net_revenue", "APPROVED")]
  ↑ metric name    ↑ governance status confirmed
```

---

## Phase 3 — Parameter Extraction

**When:** After metric is resolved.
**Code file:** Agent (LLM) using `build/agent_context.json`

### What it does

The agent maps the remaining words in the question to concrete parameter names
using the `dimensions` list from `agent_context.json`. It interprets time
expressions ("last month") as a grain + WHERE filter.

### Input

```
Resolved metric: "net_revenue"
Remaining words: "by region", "last month"
Metric's safe dimensions from agent_context.json:
  ["order_date", "customer_segment", "customer_region", "product_category"]
```

### Code

```python
# Agent reasoning (pseudo-code)
"region"     → matches "customer_region" in net_revenue.dimensions ✓
"last month" → dimension "order_date" (TIME type)
             → grain = "month"
             → where = {"order_date": "2026-11-01"}

# Final structured call assembled:
compiler.compile(
    metrics    = ["net_revenue"],
    dimensions = ["customer_region"],
    grain      = "month",
    where      = {"order_date": "2026-11-01"}
)
```

### Output

```python
{
  "metrics":    ["net_revenue"],
  "dimensions": ["customer_region"],
  "grain":      "month",
  "where":      {"order_date": "2026-11-01"}
}
```

---

## Phase 4 — YAML Load and LinkML Validation

**When:** `SemanticLayerCompiler()` is instantiated (once per compiler lifetime).
**Code file:** `sl/compiler.py` → `__init__()`, lines 39–48

### What it does

Reads `semantic/retail_metrics.yaml` as a raw Python dict, then validates it
against the metamodel `schema/semantic_layer.yaml` using LinkML's validator.
All structural rules are checked here: required fields, enum values, RATIO rule
(must have numerator + denominator), SIMPLE rule (must have measure), name pattern.

### Input

```
semantic/retail_metrics.yaml     (raw YAML — the metric definitions)
schema/semantic_layer.yaml       (LinkML metamodel — the grammar rules)
```

### Code

```python
# sl/compiler.py  __init__() lines 39-48

raw = yaml.safe_load(open(definitions))
# definitions = "semantic/retail_metrics.yaml"

report = validate(raw, str(SL_SCHEMA), "SemanticLayer")
# SL_SCHEMA = "schema/semantic_layer.yaml"
# Checks enforced by LinkML rules:
#   ✓ Every Metric has: name, label, description, type, status, owner, concept
#   ✓ name matches pattern ^[a-z][a-z0-9_]*$
#   ✓ status is one of DRAFT | APPROVED | DEPRECATED
#   ✓ SIMPLE metric → measure: required
#   ✓ RATIO  metric → numerator: + denominator: both required

if report.results:
    raise SemanticLayerError(f"Invalid semantic layer:\n  {msgs}")

self.layer = SemanticLayer.model_validate(raw)
# Now every field is typed:
# self.layer.metrics[0].name    → "net_revenue"
# self.layer.metrics[0].status  → "APPROVED"
# self.layer.metrics[0].concept → "rtl:NetRevenue"
```

### Output (on success)

```python
self.layer    # → SemanticLayer Pydantic object (fully typed)
self.entities # → {"order_items": Entity(...), "orders": Entity(...), ...}
self.dimensions # → {"order_date": Dimension(...), ...}
self.measures   # → {"net_line_revenue": Measure(...), ...}
self.metrics    # → {"net_revenue": Metric(...), ...}
```

### Output (on failure — example)

```
SemanticLayerError: Invalid semantic layer definition:
  Metric 'average_order_value': RATIO metric requires denominator
```

---

## Phase 5 — Column Verification

**When:** Immediately after Phase 4, still in `__init__()`.
**Code file:** `sl/compiler.py` → `_check_references()` + `_check_expression()`, lines 57–92

### What it does

Uses LinkML's `SchemaView` to introspect `schema/retail.yaml` and get the real
column list for every entity. Then checks every token in every measure expression,
dimension expression, and join key against that list. Catches typos at startup —
not at midnight when a report runs.

### Input

```
schema/retail.yaml                       (data schema — column source of truth)
All measure expressions from YAML:       "quantity * unit_price - discount"
All dimension expressions from YAML:     "order_date", "status", "name"
All join columns from YAML:              "order_id", "customer_id", "region_id"
```

### Code

```python
# sl/compiler.py  lines 57-92

self.data = SchemaView("schema/retail.yaml")
# SchemaView loads the schema and can resolve all columns per class

def columns(entity_name):
    cls = self.entities[entity_name].linkml_class  # e.g. "OrderItem"
    return [s.name for s in self.data.class_induced_slots(cls)]
    # → ["order_item_id","order_id","product_id",
    #    "quantity","unit_price","discount","line_total"]

def _check_expression(expr, entity, where):
    cols = set(columns(entity))
    for token in re.finditer(r"[A-Za-z_][A-Za-z0-9_]*", expr):
        word = token.group(0)
        if word.lower() in SQL_WORDS:   continue  # skip: AND, NULL, CASE...
        if expr[token.end():].lstrip().startswith("("):  continue  # skip: SUM(, AVG(
        if word in cols:               continue  # ✓ real column
        raise SemanticLayerError(
            f"{where}: '{word}' is not a column of {entity}"
        )

# Checks run on:
_check_expression("quantity * unit_price - discount", "order_items", "measure net_line_revenue")
# quantity   → in cols ✓
# unit_price → in cols ✓
# discount   → in cols ✓
```

### Output (on success)

```
All expressions verified — no errors.
Compiler ready.
```

### Output (on failure — example)

```
SemanticLayerError: measure net_line_revenue: 'quantty' is not a column of OrderItem
(known columns: discount, line_total, order_id, order_item_id,
                product_id, quantity, unit_price)
```

---

## Phase 6 — Governance Gate

**When:** First thing inside `compile()`, once per query.
**Code file:** `sl/compiler.py` → `compile()`, lines 133–143

### What it does

Checks the governance status of every requested metric. DEPRECATED always fails.
DRAFT fails unless `--allow-draft` is explicitly passed. Only APPROVED metrics
proceed to SQL generation.

### Input

```python
metrics    = ["net_revenue"]
# net_revenue.status = "APPROVED"  (from Phase 4 Pydantic model)
allow_draft = False  (default)
```

### Code

```python
# sl/compiler.py  compile() lines 133-143

chosen = []
for name in metrics:
    if name not in self.metrics:
        raise SemanticLayerError(f"Unknown metric '{name}'")

    m = self.metrics[name]

    if m.status == "DEPRECATED":
        raise SemanticLayerError(f"Metric '{name}' is DEPRECATED")

    if m.status == "DRAFT" and not allow_draft:
        raise SemanticLayerError(
            f"Metric '{name}' is DRAFT "
            f"(pass --allow-draft to try it anyway)"
        )
    chosen.append(m)
# Only APPROVED metrics reach this point
```

### Output (on success)

```python
chosen = [Metric(name="net_revenue", status="APPROVED", ...)]
# Allowed to continue to SQL generation
```

### Output (on failure — examples)

```
SemanticLayerError: Metric 'return_rate' is DRAFT
  (pass --allow-draft to try it anyway)

SemanticLayerError: Metric 'old_revenue' is DEPRECATED
```

---

## Phase 7 — Measure Resolution and Entity Grouping

**When:** After governance gate passes.
**Code file:** `sl/compiler.py` → `compile()`, lines 145–152

### What it does

Resolves each approved metric to its underlying measure(s), then groups those
measures by their entity (= the DB table that defines their row grain). Each
entity group will become one CTE. This is what allows `net_revenue` (grain:
OrderItem) and `order_count` (grain: Order) to coexist in the same query
without inflating each other.

### Input

```python
chosen = [net_revenue, average_order_value]

# net_revenue.type        = "SIMPLE"
# net_revenue.measure     = "net_line_revenue"
# net_line_revenue.entity = "order_items"

# average_order_value.type        = "RATIO"
# average_order_value.numerator   = "net_line_revenue"   → entity: order_items
# average_order_value.denominator = "completed_orders"   → entity: orders
```

### Code

```python
# sl/compiler.py  compile() lines 145-152

by_entity: dict[str, list] = {}

for m in chosen:
    for ref in (m.measure, m.numerator, m.denominator):
        if ref:
            meas = self.measures[ref]
            if meas not in by_entity.setdefault(meas.entity, []):
                by_entity[meas.entity].append(meas)
```

### Output

```python
by_entity = {
    "order_items": [net_line_revenue],      # → CTE #1: m_order_items
    "orders":      [completed_orders],      # → CTE #2: m_orders
}
# 2 CTEs will be built
# Each aggregates at its own grain → no fan-out possible
```

---

## Phase 8 — BFS Join Planning

**When:** Inside the CTE loop, once per entity.
**Code file:** `sl/compiler.py` → `join_path()`, lines 95–107

### What it does

For each dimension needed by a CTE (including filter dimensions from measures),
the compiler runs a Breadth-First Search on the entity join graph to find the
shortest path using only MANY_TO_ONE or ONE_TO_ONE edges. If no safe path
exists, the query is refused with a clear explanation. This is the fan-out
protection algorithm.

### Input

```python
# For entity "order_items", dimensions needed:
# "customer_region" lives on entity "regions"
# "order_status"    lives on entity "orders"  (measure filter)

# Join graph (from retail_metrics.yaml):
# order_items ──MANY_TO_ONE──► orders
# order_items ──MANY_TO_ONE──► products
# orders      ──MANY_TO_ONE──► customers
# customers   ──MANY_TO_ONE──► regions
```

### Code

```python
# sl/compiler.py  join_path() lines 95-107

def join_path(self, start: str, target: str):
    queue = deque([(start, [])])
    seen  = {start}

    while queue:
        node, path = queue.popleft()
        if node == target:
            return path                        # ← safe path found

        for j in self.entities[node].joins or []:
            if j.to_entity not in seen:
                seen.add(j.to_entity)
                queue.append((j.to_entity, path + [(node, j)]))

    return None                                # ← no safe path → caller raises error
```

```
BFS trace for start="order_items", target="regions":

Queue:    [(order_items, [])]
Visit:     order_items  → enqueue orders, products
Queue:    [(orders, [...hop1]), (products, [...hop1])]
Visit:     orders       → enqueue customers
Queue:    [(products, [...]), (customers, [...hop1,hop2])]
Visit:     products     → no onward edges to regions
Queue:    [(customers, [hop1,hop2])]
Visit:     customers    → enqueue regions
Queue:    [(regions, [hop1,hop2,hop3])]
Visit:     regions      → TARGET FOUND ✓

Path returned:
  [(order_items → orders),
   (orders      → customers),
   (customers   → regions)]
```

### Output (on success)

```python
# LEFT JOIN clauses generated from the path:
joins = [
    'LEFT JOIN "Order"    AS orders    ON order_items.order_id  = orders.order_id',
    'LEFT JOIN "Customer" AS customers ON orders.customer_id    = customers.customer_id',
    'LEFT JOIN "Region"   AS regions   ON customers.region_id   = regions.region_id',
]
```

### Output (on failure — example)

```
SemanticLayerError:
  Dimension 'product_name' lives on 'products', which cannot be reached
  from 'orders' through many-to-one joins.
  Joining it would duplicate rows (fan-out) and inflate the measures.
```

---

## Phase 9 — SQL Generation

**When:** After join planning, still inside `compile()`.
**Code file:** `sl/compiler.py` → `compile()`, lines 153–218; `_qualify()`, `_dim_sql()`, `AGG_SQL`

### What it does

Builds one complete CTE per entity group, then assembles the final SELECT.
Each CTE contains: SELECT clause (dimension SQLs + aggregation SQLs with FILTER),
FROM clause, LEFT JOINs from Phase 8, optional WHERE, and GROUP BY.
The final SELECT picks the right column from each CTE for each metric.

### Input

```python
entity     = "order_items"
measures   = [net_line_revenue]
dimensions = ["customer_region"]
grain      = "month"
# (also: order_status filter from the measure definition)
```

### Code

```python
# sl/compiler.py  compile() — CTE construction (lines 180-199)

# Step 1: dimension SELECT expressions
select = []
for d in dimensions:
    select.append(f"{self._dim_sql(d, grain)} AS {d}")
# _dim_sql("customer_region", "month")
#   → dimension.expression = "name", entity = "regions"
#   → _qualify("name", "regions") → "regions.name"
#   → type = CATEGORICAL → no date_trunc
#   → "regions.name AS customer_region"

# Step 2: aggregation SELECT expressions
for meas in measures:
    # _qualify("quantity * unit_price - discount", "order_items")
    # → "order_items.quantity * order_items.unit_price - order_items.discount"
    expr = self._qualify(meas.expression, entity)
    agg  = AGG_SQL[meas.aggregation].format(e=expr)
    # → "SUM(order_items.quantity * order_items.unit_price - order_items.discount)"

    # Append FILTER(WHERE ...) for measure filters
    conds = ["order_status IN ('COMPLETED')"]
    agg  += f" FILTER (WHERE {' AND '.join(conds)})"
    select.append(f"{agg} AS {meas.name}")

# Step 3: assemble CTE body
sql  = f"  SELECT {', '.join(select)}\n"
sql += f'  FROM "OrderItem" AS order_items\n'
sql += "\n".join(joins) + "\n"
sql += f"  GROUP BY 1\n"
ctes.append(("m_order_items", sql))

# Step 4: final SELECT
# SIMPLE:  "net_line_revenue AS net_revenue"
# RATIO:   "ROUND(net_line_revenue::numeric / NULLIF(completed_orders,0), 4)
#            AS average_order_value"

# Step 5: join CTEs
# "FROM m_order_items FULL OUTER JOIN m_orders USING (customer_region)"
```

### Output

```sql
WITH m_order_items AS (
  SELECT
    regions.name AS customer_region,
    SUM(order_items.quantity * order_items.unit_price - order_items.discount)
      FILTER (WHERE order_status IN ('COMPLETED')) AS net_line_revenue
  FROM "OrderItem" AS order_items
  LEFT JOIN "Order"    AS orders
         ON order_items.order_id = orders.order_id
  LEFT JOIN "Customer" AS customers
         ON orders.customer_id = customers.customer_id
  LEFT JOIN "Region"   AS regions
         ON customers.region_id = regions.region_id
  WHERE date_trunc('month', orders.order_date)::date = '2026-11-01'
  GROUP BY 1
)
SELECT
  customer_region,
  net_line_revenue AS net_revenue
FROM m_order_items
ORDER BY customer_region
```

---

## Phase 10 — PostgreSQL Execution

**When:** After SQL string is returned from `compile()`.
**Code file:** `sl/compiler.py` → `run()`, lines 220–223; `sl/config.py`

### What it does

Opens a psycopg connection to PostgreSQL, executes the SQL string, reads the
column metadata from the cursor descriptor, and returns all rows.

### Input

```python
sql = "WITH m_order_items AS ( ... ) SELECT ..."
DATABASE_URL = "postgresql://semantic:semantic@localhost:5432/retail"
# sl/config.py line 9-11
```

### Code

```python
# sl/compiler.py  run() lines 220-223

def run(self, sql: str):
    with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
        cur.execute(sql)
        return [c.name for c in cur.description], cur.fetchall()

# Returns:
# cols = ["customer_region", "net_revenue"]
# rows = [("East",  142350.00),
#          ("North",  98120.50),
#          ("South", 167890.75),
#          ("West",  110445.25)]
```

### Output

```python
cols = ["customer_region", "net_revenue"]
rows = [
    ("East",   142350.00),
    ("North",   98120.50),
    ("South",  167890.75),
    ("West",   110445.25),
]
```

---

## Phase 11 — Format and Return Answer

**When:** After rows are returned from Phase 10.
**Code file:** `sl/query.py` → `show()`, lines 8–17 (CLI) / Agent (LLM)

### What it does

**CLI path (`sl/query.py`):** The `show()` function formats rows as an aligned
text table with right-justified numbers.

**Agent path:** The agent receives `(cols, rows)` and composes a natural language
answer, using `business_meaning` from `agent_context.json` to frame the response.

### Input

```python
cols = ["customer_region", "net_revenue"]
rows = [("East", 142350.00), ("North", 98120.50),
        ("South", 167890.75), ("West", 110445.25)]
```

### Code

```python
# sl/query.py  show() lines 8-17  (CLI output)

def show(cols, rows):
    fmt    = lambda v: f"{v:,.2f}" if isinstance(v, (float, Decimal)) else str(v)
    cells  = [[fmt(v) for v in r] for r in rows]
    widths = [max(len(c), *(len(r[i]) for r in cells)) for i, c in enumerate(cols)]

    print("  ".join(c.ljust(w) for c, w in zip(cols, widths)))
    print("  ".join("-" * w for w in widths))
    for r in cells:
        print("  ".join(
            v.rjust(w) if v[:1].isdigit() else v.ljust(w)
            for v, w in zip(r, widths)
        ))
```

```python
# sl/query.py  main() — CLI entry point (lines 18-44)

sl  = SemanticLayerCompiler()          # Phases 4-5
sql = sl.compile(                      # Phases 6-9
    metrics    = ["net_revenue"],
    dimensions = ["customer_region"],
    grain      = "month",
    where      = {"order_date": "2026-11-01"},
)
show(*sl.run(sql))                     # Phases 10-11
```

### Output

**CLI terminal:**

```
customer_region  net_revenue
---------------  -----------
East              142,350.00
North              98,120.50
South             167,890.75
West              110,445.25
```

**Agent natural language response:**

```
In November 2026, your highest-revenue region was South (€167,891),
followed by East (€142,350), West (€110,445), and North (€98,121).
Total net revenue was €518,807.
```

---

## Complete Flow Summary

```
Phase 0  catalog.py        ontology + metrics YAML
                           ──────────────────────────►  build/agent_context.json
                                                         build/semantic_catalog.ttl

Phase 1  Agent             "What was our turnover by region last month?"
                           + agent_context.json
                           ──────────────────────────►  candidate word: "turnover"

Phase 2  catalog.py        find_metric("turnover")
         SPARQL            searches metric synonyms + SKOS altLabel in ontology
                           ──────────────────────────►  ("net_revenue", "APPROVED")

Phase 3  Agent             "region" → customer_region
                           "last month" → order_date, grain=month, where=2026-11-01
                           ──────────────────────────►  compile(metrics=["net_revenue"],
                                                                dimensions=["customer_region"],
                                                                grain="month",
                                                                where={"order_date":"2026-11-01"})

Phase 4  compiler.py       yaml.safe_load + linkml.validate()
         __init__          ──────────────────────────►  SemanticLayer Pydantic object

Phase 5  compiler.py       SchemaView(retail.yaml) + _check_references()
         __init__          ──────────────────────────►  all expressions verified ✓

Phase 6  compiler.py       net_revenue.status = "APPROVED"
         compile()         ──────────────────────────►  metric allowed to proceed ✓

Phase 7  compiler.py       net_revenue → net_line_revenue → entity: order_items
         compile()         ──────────────────────────►  by_entity = {"order_items": [...]}

Phase 8  compiler.py       BFS: order_items → orders → customers → regions
         join_path()       ──────────────────────────►  3 LEFT JOIN clauses

Phase 9  compiler.py       _qualify() + _dim_sql() + AGG_SQL + FILTER(WHERE)
         compile()         ──────────────────────────►  SQL string (CTE query)

Phase 10 compiler.py       psycopg.connect + cur.execute + cur.fetchall()
         run()             ──────────────────────────►  (cols, rows)

Phase 11 query.py          show() formats table / Agent composes NL response
         / Agent           ──────────────────────────►  answer returned to user
```

---

## File Map — Which File Owns Which Phases

| File | Phases | Role |
|---|---|---|
| `sl/config.py` | 0, 10 | File paths + DATABASE_URL |
| `sl/catalog.py` | 0, 2 | Build agent context; SPARQL synonym resolution |
| `sl/compiler.py` `__init__` | 4, 5 | YAML load, LinkML validation, column verification |
| `sl/compiler.py` `compile()` | 6, 7, 8, 9 | Governance gate, grouping, join planning, SQL generation |
| `sl/compiler.py` `run()` | 10 | PostgreSQL execution |
| `sl/query.py` | 11 | CLI output formatting |
| `schema/semantic_layer.yaml` | 4 | Grammar rules used by LinkML validator |
| `schema/retail.yaml` | 5 | Column source of truth used by SchemaView |
| `semantic/retail_metrics.yaml` | 4–9 | The metric definitions being compiled |
| `ontology/retail.ttl` | 0, 2 | SKOS synonyms + concept definitions for SPARQL |
| `build/agent_context.json` | 1, 3 | Pre-built context given to the AI agent |
| `build/semantic_catalog.ttl` | 2 | Merged RDF graph queried by find_metric() |
