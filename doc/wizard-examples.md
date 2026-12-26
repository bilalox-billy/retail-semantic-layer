# Metric Wizard — Three Worked Examples

Each example walks through all four wizard steps.
Run the UI at `http://localhost:3000` and click **+ New Metric** to follow along.

---

## Example 1 — Discount Rate (RATIO · new concept · new measures)

**Business question:** "How much of our gross revenue are we giving away as discounts?"

---

### Step 1 — Concept

Choose **✨ Define new concept**

| Field | Value |
|---|---|
| Local name | `DiscountRate` |
| Preferred label | `Discount rate` |
| Definition | `Proportion of gross revenue given away as line discounts on completed orders.` |
| Alt labels | `discount depth, markdown rate` |

> **What happens:** A new `rtl:DiscountRate skos:Concept` is appended to `ontology/retail.ttl`
> and the Governance Dashboard will start tracking it.

---

### Step 2 — Measure

Choose metric type: **÷ RATIO**

**Numerator — total discount**

| Field | Value |
|---|---|
| Toggle | ✨ Define new |
| Measure name | `total_discount` |
| Entity | `order_items` |
| Aggregation | `SUM` |
| Expression | `discount` |
| Filter dimension | `order_status` |
| Filter values | `COMPLETED` |

**Denominator — gross line revenue**

| Field | Value |
|---|---|
| Toggle | ✨ Define new |
| Measure name | `gross_line_revenue` |
| Entity | `order_items` |
| Aggregation | `SUM` |
| Expression | `quantity * unit_price` |
| Filter dimension | `order_status` |
| Filter values | `COMPLETED` |

> **What SQL will be generated:**
> ```sql
> total_discount / NULLIF(gross_line_revenue, 0) AS discount_rate
> ```

---

### Step 3 — Metric Details

| Field | Value |
|---|---|
| Name | `discount_rate` |
| Label | `Discount rate` *(auto-filled from concept)* |
| Description | `Share of gross revenue discounted away on completed orders.` |
| Status | `DRAFT` |
| Owner | `finance` |
| Version | `1.0.0` |
| Unit | *(leave blank — dimensionless ratio)* |
| Synonyms | `discount depth, markdown rate` |

---

### Step 4 — Review & Save

Git commits created (in order):

```
#1  ontology: add concept rtl:DiscountRate
#2  measure: add total_discount
#3  measure: add gross_line_revenue
#4  metric: add discount_rate
```

| Field | Value |
|---|---|
| Your name / email | `alice@company.com` |
| Reason | `New Q1 discount analysis metric` |

---

---

## Example 2 — Units Sold (SIMPLE · new concept · new measure)

**Business question:** "How many product units are we shipping per period?"

---

### Step 1 — Concept

Choose **✨ Define new concept**

| Field | Value |
|---|---|
| Local name | `UnitsSold` |
| Preferred label | `Units sold` |
| Definition | `Total number of product units sold across completed orders.` |
| Alt labels | `items sold, volume sold, quantity sold` |

---

### Step 2 — Measure

Choose metric type: **⚡ SIMPLE**

| Field | Value |
|---|---|
| Toggle | ✨ Define new |
| Measure name | `units_sold` |
| Entity | `order_items` |
| Aggregation | `SUM` |
| Expression | `quantity` |
| Filter dimension | `order_status` |
| Filter values | `COMPLETED` |

> **What SQL will be generated:**
> ```sql
> SUM(order_items.quantity) AS units_sold
> ```

---

### Step 3 — Metric Details

| Field | Value |
|---|---|
| Name | `units_sold` |
| Label | `Units sold` *(auto-filled)* |
| Description | `Total product units shipped on completed orders in the period.` |
| Status | `DRAFT` |
| Owner | `operations` |
| Version | `1.0.0` |
| Unit | `units` |
| Synonyms | `items sold, volume sold` |

---

### Step 4 — Review & Save

Git commits created (in order):

```
#1  ontology: add concept rtl:UnitsSold
#2  measure: add units_sold
#3  metric: add units_sold
```

| Field | Value |
|---|---|
| Your name / email | `bob@company.com` |
| Reason | `Ops requested unit volume tracking` |

---

---

## Example 3 — Cancellation Rate (RATIO · new concept · new + existing measure)

**Business question:** "What fraction of our orders are being cancelled before completion?"

---

### Step 1 — Concept

Choose **✨ Define new concept**

| Field | Value |
|---|---|
| Local name | `CancellationRate` |
| Preferred label | `Cancellation rate` |
| Definition | `Share of placed orders that were cancelled before fulfilment.` |
| Alt labels | `cancel rate, order cancellation` |

---

### Step 2 — Measure

Choose metric type: **÷ RATIO**

**Numerator — cancelled orders** *(new measure)*

| Field | Value |
|---|---|
| Toggle | ✨ Define new |
| Measure name | `cancelled_orders` |
| Entity | `orders` |
| Aggregation | `COUNT_DISTINCT` |
| Expression | `order_id` |
| Filter dimension | `order_status` |
| Filter values | `CANCELLED` |

**Denominator — all placed orders** *(new measure)*

| Field | Value |
|---|---|
| Toggle | ✨ Define new |
| Measure name | `all_orders` |
| Entity | `orders` |
| Aggregation | `COUNT_DISTINCT` |
| Expression | `order_id` |
| Filter dimension | *(leave blank — count every order regardless of status)* |
| Filter values | *(leave blank)* |

> **What SQL will be generated:**
> ```sql
> COUNT(DISTINCT CASE WHEN status = 'CANCELLED' THEN order_id END)
>   / NULLIF(COUNT(DISTINCT order_id), 0) AS cancellation_rate
> ```

---

### Step 3 — Metric Details

| Field | Value |
|---|---|
| Name | `cancellation_rate` |
| Label | `Cancellation rate` *(auto-filled)* |
| Description | `Proportion of all placed orders that were cancelled before fulfilment.` |
| Status | `DRAFT` |
| Owner | `operations` |
| Version | `1.0.0` |
| Unit | *(leave blank)* |
| Synonyms | `cancel rate, order cancellation` |

---

### Step 4 — Review & Save

Git commits created (in order):

```
#1  ontology: add concept rtl:CancellationRate
#2  measure: add cancelled_orders
#3  measure: add all_orders
#4  metric: add cancellation_rate
```

| Field | Value |
|---|---|
| Your name / email | `carol@company.com` |
| Reason | `Customer success requested cancellation tracking` |

---

## After all three examples

The Governance Dashboard will show **9 KPI concepts** (6 existing + 3 new), each with DRAFT status and an **Edit metric →** button. Once your data team validates the SQL, change each status to `APPROVED` via the detail screen's Edit button — that creates one more git commit per metric and closes the governance gap.
