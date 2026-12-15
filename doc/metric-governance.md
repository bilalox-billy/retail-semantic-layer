# Metric Governance: Two Levels, One System

> **The core problem this document solves:** in most organisations, "metric governance" is
> a spreadsheet that someone updates manually. This project replaces that spreadsheet with
> two machine-enforced governance layers that check each other automatically. This document
> explains what each layer governs, why they are separate, and what breaks when you confuse them.

---

## Table of Contents

1. [What Is Metric Governance — and Why Does It Fail?](#1-what-is-metric-governance--and-why-does-it-fail)
2. [The Two Questions Governance Must Answer](#2-the-two-questions-governance-must-answer)
3. [Level 1 — Ontology Governance: What Must Exist](#3-level-1--ontology-governance-what-must-exist)
4. [Level 2 — LinkML Governance: Is This Implementation Ready?](#4-level-2--linkml-governance-is-this-implementation-ready)
5. [The Bridge: Automatic Gap Detection](#5-the-bridge-automatic-gap-detection)
6. [Side-by-Side Comparison](#6-side-by-side-comparison)
7. [Concrete Failure Scenarios — What Breaks Without Each Level](#7-concrete-failure-scenarios--what-breaks-without-each-level)
8. [The Common Mistake and Why It Fails](#8-the-common-mistake-and-why-it-fails)
9. [Summary: Governance as a Conversation](#9-summary-governance-as-a-conversation)

---

## 1. What Is Metric Governance — and Why Does It Fail?

Metric governance answers three questions:

1. **What** metrics should the business be tracking?
2. **How** exactly are those metrics calculated?
3. **Is** that calculation certified, and by whom?

In most organisations, all three answers live in a Confluence page, a shared spreadsheet,
or in someone's head. This fails predictably:

| Failure mode | What it looks like in practice |
|---|---|
| **Inconsistent definitions** | Finance reports "revenue" as €2.1M. Marketing reports €2.4M. Same word, different SQL. |
| **No canonical list** | Nobody knows if "churn rate" is officially tracked or just a one-off dashboard someone built. |
| **No certification** | A metric was created by an analyst who left. It runs in production. Nobody knows if it's right. |
| **No synonym resolution** | An AI agent gets asked for "turnover". It searches for a metric called "turnover" and finds nothing, even though `net_revenue` is the answer. |
| **Fan-out errors** | Someone joins OrderItems to Orders before counting orders. The number is wrong by a factor of 3. No machine catches it. |

This project eliminates all five failure modes through two distinct governance layers.

---

## 2. The Two Questions Governance Must Answer

Before diving into the layers, notice that governance is actually **two completely different questions**:

```
Question A: "Should Net Revenue be tracked at all?"
            → This is about the BUSINESS DOMAIN.
            → The answer is stable. It doesn't change when a formula changes.
            → Example: "Yes. Net Revenue is a core KPI for any retail business."

Question B: "Is our current SQL formula for Net Revenue correct and certified?"
            → This is about a SPECIFIC IMPLEMENTATION.
            → The answer is operational. It changes every sprint.
            → Example: "Yes, as of last Thursday, certified by the finance team."
```

These are genuinely different questions. They are owned by different people. They change
at different speeds. And they need different tools to enforce them.

**Level 1 (Ontology) answers Question A.  
Level 2 (LinkML semantic layer) answers Question B.**

Confusing the two — putting implementation details in the ontology, or putting meaning
in the YAML — is the single most common governance mistake. We will return to this.

---

## 3. Level 1 — Ontology Governance: What Must Exist

**File:** `ontology/retail.ttl`  
**Technology:** OWL 2 + SKOS  
**Question answered:** What KPI concepts does this business domain require to exist?

### 3.1 The KPI concept scheme — the canonical requirement list

The ontology contains a `skos:ConceptScheme` called `rtl:KpiScheme`. This is the
**official, machine-readable list of KPIs the business cares about**. Think of it as
a law: *"These are the things you must measure."*

```turtle
# ontology/retail.ttl

rtl:KpiScheme a skos:ConceptScheme ;
    rdfs:label "Retail KPI glossary" .

rtl:NetRevenue a skos:Concept ;
    skos:inScheme rtl:KpiScheme ;
    skos:prefLabel "Net revenue" ;
    skos:altLabel  "revenue" , "sales" , "turnover" ;
    skos:definition
        "Money earned from completed orders, after line discounts, excluding shipping." ;
    rtl:isAbout rtl:CompletedOrder .

rtl:ReturnRate a skos:Concept ;
    skos:inScheme rtl:KpiScheme ;
    skos:prefLabel "Return rate" ;
    skos:definition "Share of orders that were returned." ;
    rtl:isAbout rtl:ReturnedOrder .
```

This tells any machine — or any person — that:

- `Net Revenue` **must** be tracked (it is in the scheme)
- `Return Rate` **must** be tracked (it is in the scheme)
- `Net Revenue` means money from *completed* orders, after discounts — not gross revenue,
  not revenue including shipping, not all orders

> **What this does NOT say:** how to compute it. No SQL. No table names. No formula.
> The ontology is a *definition*, not a *calculation*.

### 3.2 Vocabulary governance — synonym control

The SKOS concept carries authoritative synonyms:

```turtle
rtl:NetRevenue
    skos:altLabel "revenue" , "sales" , "turnover" .

rtl:AverageOrderValue
    skos:altLabel "AOV" , "basket size" .

rtl:ActiveCustomerCount
    skos:altLabel "buyers" .
```

This is governance at the vocabulary level. When someone says "turnover", the ontology
authoritatively says *"that means Net Revenue"*. When an AI agent hears "basket size",
it resolves to `average_order_value`. This resolution is not hardcoded in the agent —
it comes from the ontology via SPARQL, so updating the vocabulary means editing the
ontology, not hunting through application code.

**Simple example:**

```
User asks:   "What was our turnover last month?"
No ontology: → agent searches for metric named "turnover" → not found → error
With ontology: → SPARQL finds rtl:NetRevenue.skos:altLabel = "turnover"
                → rtl:NetRevenue ← sl:implementsConcept ← net_revenue metric
                → resolves to net_revenue → runs query → correct answer
```

### 3.3 Semantic governance — business rules enforced by logic

The ontology uses OWL to define business rules that no spreadsheet can enforce:

```turtle
# Rule 1: An ActiveCustomer is DEFINED by logic, not manually labelled.
rtl:ActiveCustomer owl:equivalentClass [
    owl:intersectionOf (
        rtl:Customer
        [ owl:onProperty rtl:places ;
          owl:someValuesFrom rtl:CompletedOrder ]
    )
] .
# → Any Customer who places at least one CompletedOrder is automatically
#   classified as an ActiveCustomer by an OWL reasoner.
#   You never tag anyone manually. The inference does it.

# Rule 2: Order states are mutually exclusive.
rtl:CompletedOrder owl:disjointWith
    rtl:CancelledOrder , rtl:ReturnedOrder , rtl:PendingOrder .
# → An order CANNOT be both Completed and Cancelled.
#   A reasoner will flag a contradiction in data if this is violated.
#   This is what prevents double-counting: completed orders and
#   returned orders are guaranteed to be separate populations.
```

**What this means for the `return_rate` metric:**
The formula is `returned_orders / (completed_orders + returned_orders)`. The denominator
is correct *because* the ontology guarantees `CompletedOrder` and `ReturnedOrder` are
disjoint — there is no overlap to double-count. The semantic rule is the foundation
the formula relies on.

---

## 4. Level 2 — LinkML Governance: Is This Implementation Ready?

**Files:** `schema/semantic_layer.yaml` (grammar) + `semantic/retail_metrics.yaml` (definitions)  
**Technology:** LinkML schema validation + Pydantic runtime models  
**Question answered:** Is this specific formula, owned by this team, certified for production?

### 4.1 The governance status — a machine-enforced gate

Every metric in `retail_metrics.yaml` carries a `status` field:

```yaml
# semantic/retail_metrics.yaml

- name: net_revenue
  status: APPROVED     # ← certified, safe for dashboards and agents
  owner: finance
  concept: rtl:NetRevenue

- name: return_rate
  status: DRAFT        # ← still being reviewed, blocked from production
  owner: operations
  concept: rtl:ReturnRate
```

This status is not just a label. It is enforced at runtime by `compiler.py`:

```python
# sl/compiler.py
if m.status == "DEPRECATED":
    raise SemanticLayerError(f"Metric '{name}' is DEPRECATED")

if m.status == "DRAFT" and not allow_draft:
    raise SemanticLayerError(
        f"Metric '{name}' is DRAFT — not certified for production"
    )
```

**Simple example:**

```
Agent asks: "Show me the return rate by region"

Without governance:
  → SQL runs against production database
  → Returns numbers
  → Nobody knows if the formula has been reviewed
  → Dashboard shows potentially wrong numbers to 50 people

With Level 2 governance:
  → compiler.py checks return_rate.status = "DRAFT"
  → Raises: "Metric 'return_rate' is DRAFT — not certified for production"
  → Agent responds: "Return rate is not yet certified. Owner: operations."
  → Nobody sees unreviewed numbers
```

The `DEPRECATED` state is equally important:

```
Agent asks: "Show me old_revenue"

With governance:
  → compiler.py checks old_revenue.status = "DEPRECATED"
  → Raises: "Metric 'old_revenue' is DEPRECATED"
  → Forces the caller to use the replacement metric
  → Prevents stale logic from silently running
```

### 4.2 Structural rules — enforced by the LinkML metamodel

The `schema/semantic_layer.yaml` metamodel defines grammar rules for metric definitions.
These are not documentation — they are machine-validated constraints:

```yaml
# schema/semantic_layer.yaml

Metric:
  rules:
    - description: A SIMPLE metric needs a measure.
      preconditions:
        slot_conditions:
          type: { equals_string: SIMPLE }
      postconditions:
        slot_conditions:
          measure: { required: true }

    - description: A RATIO metric needs a numerator and a denominator.
      preconditions:
        slot_conditions:
          type: { equals_string: RATIO }
      postconditions:
        slot_conditions:
          numerator:   { required: true }
          denominator: { required: true }
```

**Simple example of what this catches:**

```yaml
# A developer writes this by mistake:
- name: average_order_value
  type: RATIO
  numerator: net_line_revenue
  # forgot denominator!
  status: APPROVED

# LinkML validate() immediately raises:
# "Metric average_order_value: RATIO metric requires denominator"

# Without this rule, the compiler would divide by NULL.
# PostgreSQL returns NULL. The dashboard shows nothing.
# The developer spends 2 hours debugging.
```

### 4.3 Column verification — prevents bad formulas at load time

The compiler uses LinkML's `SchemaView` to introspect `schema/retail.yaml` and verify
that every token in a measure expression is a real column:

```yaml
# semantic/retail_metrics.yaml
- name: net_line_revenue
  entity: order_items
  expression: quantity * unit_price - discount   # ← checked at startup
```

```python
# sl/compiler.py
# SchemaView loads retail.yaml and returns real columns of OrderItem:
# ["order_item_id", "order_id", "product_id",
#  "quantity", "unit_price", "discount", "line_total"]

# Checks every token in "quantity * unit_price - discount":
# quantity   → found ✓
# unit_price → found ✓
# discount   → found ✓
```

**Simple example:**

```yaml
# Developer makes a typo:
expression: quantty * unit_price - discount  # "quantty" misspelled

# Without column verification:
# → SQL runs: SELECT quantty * unit_price ...
# → PostgreSQL: "column quantty does not exist"
# → Error at 2am when a report runs
# → 30-minute incident

# With column verification:
# → Caught at startup when the compiler loads the YAML
# → "Measure net_line_revenue: 'quantty' is not a column of OrderItem"
# → Developer fixes it in 10 seconds
```

### 4.4 Fan-out protection — prevents wrong numbers

The compiler's join planner only allows MANY_TO_ONE paths. Any path through a
ONE_TO_MANY join (which would inflate aggregation counts) is rejected:

```
Problem:  Count how many Orders exist
Wrong:    JOIN OrderItem first, THEN COUNT order_id
          → counts items, not orders
          → 3,000 orders becomes 15,000 (average 5 items per order)

Correct:  Aggregate Orders directly, never join to OrderItem first

LinkML governance: entity: orders  → grain is locked to the Order table
                   join planning:  rejects any path that goes through OrderItem
                                   to reach a dimension on orders
```

**Real numbers from `sl/check.py`:**

```
Naive join-then-count:  15,000 "orders",  AOV  €12.50  ← WRONG
Semantic layer:          3,000  orders,   AOV  €62.50  ← correct

The difference: €50/order × 3,000 orders = €150,000 error in reported AOV.
```

---

## 5. The Bridge: Automatic Gap Detection

The most powerful governance feature comes from connecting **both levels** in a
single SPARQL query. `catalog.py` merges the ontology and the YAML into one RDF graph
(`build/semantic_catalog.ttl`) and then asks:

> *"Which KPI concepts does the ontology say must exist, but which have no certified metric yet?"*

```sparql
-- catalog.py gap detection query

SELECT ?label WHERE {
  ?c a skos:Concept ;
     skos:inScheme rtl:KpiScheme ;    -- ← from ONTOLOGY (Level 1)
     skos:prefLabel ?label .

  FILTER NOT EXISTS {
    ?m sl:implementsConcept ?c ;       -- ← from YAML (Level 2)
       sl:status "APPROVED"
  }
}
```

**Current result in this project:**

```
Glossary concepts without an approved metric: ["Return rate"]
```

This tells the business: *"Your own KPI glossary says Return Rate is a required metric.
Your semantic layer has a formula for it, but it is still DRAFT. Someone needs to review
and certify it."*

This check is **impossible** without both levels being separate. If the formula and the
concept lived in the same file, there would be no independent requirement to compare
against. You'd have no way to ask "is what we built aligned with what we said we'd build?"

```
           ONTOLOGY                           YAML
     (what must be measured)        (what has been implemented)
     ┌──────────────────────┐       ┌──────────────────────────┐
     │ rtl:KpiScheme        │       │ net_revenue   APPROVED   │
     │   - Net Revenue    ──┼──✓────┼── concept: rtl:NetRevenue│
     │   - Order Volume   ──┼──✓────┼── concept: rtl:OrderVolume│
     │   - AOV            ──┼──✓────┼── concept: rtl:AverageOV │
     │   - Active Customers─┼──✓────┼── concept: rtl:ActiveCC  │
     │   - Return Rate    ──┼──✗────┼── concept: rtl:ReturnRate│
     └──────────────────────┘  DRAFT└──────────────────────────┘
                                  ↑
                           gap detected here
                     "Return rate is in the glossary
                      but has no APPROVED metric"
```

---

## 6. Side-by-Side Comparison

| Dimension | Ontology Governance (Level 1) | LinkML Governance (Level 2) |
|---|---|---|
| **File** | `ontology/retail.ttl` | `schema/semantic_layer.yaml` + `semantic/retail_metrics.yaml` |
| **Question** | Should this KPI concept exist? | Is this implementation ready? |
| **Technology** | OWL 2 + SKOS | LinkML schema + Pydantic |
| **Change frequency** | Quarterly (domain changes) | Weekly (formula certified/deprecated) |
| **Change owner** | Data architect / ontologist | Metric owner (finance, marketing, ops) |
| **What it enforces** | Vocabulary, class hierarchy, logical rules | Status gate, structural rules, column validity, fan-out safety |
| **What it cannot do** | Certify a formula (it has no formula) | Define what a concept means in the domain |
| **Tooling** | OWL reasoners, SPARQL, Protégé | `linkml-validate`, Python compiler, Pydantic |
| **Failure caught** | Missing concept, wrong definition, inconsistent classification | DRAFT in production, broken formula, wrong column, fan-out join |
| **Example** | `rtl:ReturnRate` declared required in `rtl:KpiScheme` | `return_rate.status = DRAFT` → blocked by compiler |

---

## 7. Concrete Failure Scenarios — What Breaks Without Each Level

### Without Level 1 (no ontology governance)

**Scenario: The synonym problem**

```
Month 1: analyst creates metric named "net_revenue"
Month 3: manager asks AI agent "what was our turnover?"
Result:  agent searches for metric "turnover" → not found → "I don't know"

The metric exists. The agent just doesn't know "turnover" = "net_revenue".
Without the ontology's skos:altLabel, there is no machine-readable authority
to resolve synonyms. You'd have to hardcode every alias in the application.
```

**Scenario: The definition drift problem**

```
Team A computes revenue including shipping fees.
Team B computes revenue excluding shipping fees.

Without a canonical definition in the ontology:
  → Both call it "Net Revenue"
  → Numbers differ by 8% every month
  → Executive dashboard meeting: "why are your numbers different from mine?"
  → 2 hours of investigation per quarter

With rtl:NetRevenue.skos:definition = "...excluding shipping":
  → The definition is machine-readable and central
  → Any formula that includes shipping is visibly wrong against this definition
  → One authoritative source, one number
```

**Scenario: The missing requirement problem**

```
Company decides "Customer Lifetime Value" should be tracked.
They add it to their wiki.

Without the ontology:
  → Nobody adds it to a machine-readable requirement list
  → 6 months later: no metric for CLV exists, but nobody knows
  → Data team builds dashboards; CLV is missing; nobody notices

With rtl:KpiScheme:
  → Data architect adds rtl:CustomerLifetimeValue to the scheme
  → Gap query immediately flags: "CLV in glossary, no APPROVED metric"
  → Automatically surfaces the gap at the next sprint review
```

### Without Level 2 (no LinkML governance)

**Scenario: The DRAFT in production problem**

```
Analyst writes return_rate metric. Formula is not yet reviewed.
No governance: metric is queryable immediately.
Agent runs it: "Your return rate is 42%."
Real return rate: 4.2% (formula was dividing by the wrong denominator)
Report goes to the board.

With status: DRAFT → compiler raises error → metric blocked → never reaches board.
```

**Scenario: The fan-out problem**

```
Developer writes:
  entity: orders
  expression: quantity * unit_price - discount  ← quantity is a column of OrderItem, not Order

No column verification: SQL runs, PostgreSQL raises "column not found" at midnight.

With _check_expression(): caught at startup.
Error: "'quantity' is not a column of Order (known columns: order_id, customer_id, ...)"
Fixed in development, not at midnight.
```

**Scenario: The broken RATIO problem**

```
Developer writes:
  name: conversion_rate
  type: RATIO
  numerator: completed_orders
  # forgot denominator

No structural rules: Python raises KeyError when trying to access denominator.
Cryptic error in production.

With LinkML rules: "RATIO metric 'conversion_rate' requires denominator"
Clear error message at YAML load time.
```

---

## 8. The Common Mistake and Why It Fails

Teams often try to put *both* levels in the ontology. It looks like this:

```turtle
# ← This is a governance anti-pattern ←

ex:ProcessingTime a ex:MetricDefinition ;
    rdfs:label "Processing Time" ;
    ex:metricForClass ex:Claim ;
    ex:aggregationFunction "AVG" ;
    ex:metricExpression "AVG(DATEDIFF('day', ?submissionDate, ?approvalDate))" ;
    ex:metricUnit "days" ;
    ex:status "APPROVED" ;       # ← operational state in the ontology
    ex:owner "operations" .      # ← ownership in the ontology
```

The intent is correct: they want formal, machine-readable governance. But it fails for
five reasons:

**1. One concept, two SQL dialects?**
If you have an EU office (uses `DATEDIFF`) and a US office (uses `DATE_PART`), you
need two implementations of the same concept. But the ontology has one class per concept.
You cannot have `ex:ProcessingTime` with two different formulas. The concept and the
formula are conflated.

**2. The ontology becomes unstable**
The formula changes every sprint. `ex:status` changes every time the analyst certifies
a new version. The ontology — which should be a stable semantic authority — is now
edited as often as a Jira ticket. Its value as a trusted reference erodes.

**3. No real validation**
`ex:metricExpression "AVG(DATEDIFF('day', ?submissionDate, ?approvalDate))"` is just a
string. OWL has no way to validate that `?submissionDate` is a real column, that the
function is supported by the target database, or that the expression returns a number.
LinkML's `SchemaView` and the compiler do all of this automatically.

**4. OWL ignores annotation properties**
`ex:status`, `ex:owner`, `ex:metricExpression` are annotation properties. OWL reasoners
treat them as comments. No inference, no constraint checking, no enforcement. You built
governance infrastructure that the tooling ignores.

**5. No gap detection**
If status and concept live in the same file, you lose the ability to ask "does a concept
exist in the requirement list but have no certified metric?" The requirement and the
certification are inseparable, so there is no independent check.

**The fix is not to remove governance from the ontology — it is to put each type of governance where it belongs:**

```
Ontology: "ProcessingTime is a concept the business must track."
            skos:definition "Average calendar days from submission to approval."
            (timeless, owned by domain architect)

YAML:     "Our implementation of ProcessingTime has been certified."
            concept: ex:ProcessingTime
            status: APPROVED
            owner: operations
            expression: "AVG(DATEDIFF('day', submission_date, approval_date))"
            (operational, owned by metric owner, changes on a sprint cycle)
```

---

## 9. Summary: Governance as a Conversation

The two governance levels are not redundant — they are a **conversation**:

```
ONTOLOGY says:    "Net Revenue must be tracked.
                   It means money from completed orders, after discounts.
                   Synonyms: revenue, sales, turnover."

YAML says:        "We have implemented Net Revenue.
                   Formula: SUM(quantity * unit_price - discount)
                   Filter:  WHERE status = 'COMPLETED'
                   Certified by finance. Status: APPROVED."

SPARQL asks:      "Does everything the ontology requires
                   have a certified implementation in the YAML?"
                  → Net Revenue:   YES ✓
                  → Return Rate:   NO — DRAFT only ← flag this

COMPILER enforces: "If status ≠ APPROVED, the query does not run."
```

**The governance is complete only when all four voices are present:**

| Voice | File | Says |
|---|---|---|
| Requirement | `ontology/retail.ttl` → `rtl:KpiScheme` | What must be tracked |
| Definition | `ontology/retail.ttl` → `skos:definition` | What it means |
| Grammar | `schema/semantic_layer.yaml` | What a valid metric looks like |
| Certification | `semantic/retail_metrics.yaml` → `status: APPROVED` | Whether it is ready |

Remove any one voice and governance has a blind spot. Keep all four and the system enforces
itself — no spreadsheet, no manual audit, no meeting needed to find that Return Rate is
still uncertified.

---

*Files referenced in this document:*
- `ontology/retail.ttl` — OWL+SKOS business ontology
- `schema/semantic_layer.yaml` — LinkML metamodel (grammar for metric files)
- `semantic/retail_metrics.yaml` — Metric definitions with governance status
- `sl/compiler.py` — Runtime enforcement of governance status and structural rules
- `sl/catalog.py` — SPARQL-based gap detection across both governance levels
- `build/semantic_catalog.ttl` — Merged RDF graph (ontology + metrics in one graph)
