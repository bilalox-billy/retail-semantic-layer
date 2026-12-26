# TICKET-016 · Metric Lineage Graph

> **Milestone 5 — Enterprise Governance**
> Answers: *"Where does this number come from, all the way down to the raw table?"*
> Adds a `GET /metrics/{name}/lineage` API endpoint and a custom interactive
> React graph component — no external graph library required.

---

## What Was Built

### 1. API Endpoint: `GET /metrics/{name}/lineage`

Returns a graph described as **nodes** + **edges** in a simple JSON format.

**Graph layers (left → right):**

| Layer | Node type | Color | Description |
|-------|-----------|-------|-------------|
| 0 | `concept`  | Purple | The SKOS ontology concept from `retail.ttl` |
| 1 | `metric`   | Indigo | The metric definition from `retail_metrics.yaml` |
| 2 | `measure`  | Teal   | The measure(s) that compute the aggregation |
| 3 | `column`   | Green  | Columns referenced in the measure expression |
| 4 | `table`    | Orange | The entity/table in the data warehouse |

#### Example response — `GET /metrics/net_revenue/lineage`

```json
{
  "metric_name":  "net_revenue",
  "metric_label": "Net revenue",
  "metric_type":  "SIMPLE",
  "nodes": [
    {
      "id": "concept:rtl:NetRevenue", "layer": 0, "type": "concept",
      "label": "Net Revenue", "sublabel": "rtl:NetRevenue",
      "definition": "Total revenue from completed orders after line discounts...",
      "uri": "rtl:NetRevenue"
    },
    {
      "id": "metric:net_revenue", "layer": 1, "type": "metric",
      "label": "net_revenue", "sublabel": "SIMPLE",
      "status": "APPROVED", "owner": "finance", "version": "1.0.0"
    },
    {
      "id": "measure:net_line_revenue", "layer": 2, "type": "measure",
      "label": "net_line_revenue", "sublabel": "SUM(quantity * unit_price - discount)",
      "aggregation": "SUM", "expression": "quantity * unit_price - discount",
      "entity": "order_items",
      "filter_label": "WHERE order_status IN ['COMPLETED']"
    },
    {
      "id": "column:order_items.quantity",   "layer": 3, "type": "column",
      "label": "quantity",   "sublabel": "integer", "entity": "order_items"
    },
    {
      "id": "column:order_items.unit_price", "layer": 3, "type": "column",
      "label": "unit_price", "sublabel": "float",   "entity": "order_items"
    },
    {
      "id": "column:order_items.discount",   "layer": 3, "type": "column",
      "label": "discount",   "sublabel": "float",   "entity": "order_items"
    },
    {
      "id": "table:order_items", "layer": 4, "type": "table",
      "label": "order_items", "sublabel": "OrderItem",
      "linkml_class": "OrderItem"
    }
  ],
  "edges": [
    { "source": "concept:rtl:NetRevenue",        "target": "metric:net_revenue",          "label": "measured_by" },
    { "source": "metric:net_revenue",            "target": "measure:net_line_revenue",    "label": "computed_by" },
    { "source": "measure:net_line_revenue",      "target": "column:order_items.quantity", "label": "references" },
    { "source": "measure:net_line_revenue",      "target": "column:order_items.unit_price","label": "references" },
    { "source": "measure:net_line_revenue",      "target": "column:order_items.discount", "label": "references" },
    { "source": "column:order_items.quantity",   "target": "table:order_items",           "label": "in_table" },
    { "source": "column:order_items.unit_price", "target": "table:order_items",           "label": "in_table" },
    { "source": "column:order_items.discount",   "target": "table:order_items",           "label": "in_table" }
  ]
}
```

#### How the endpoint works (`sl/api.py`)

1. **Loads the metric** from the in-memory compiler (`sl.metrics[name]`).
2. **Resolves the concept** from the RDF graph using `rdflib` + `SKOS.prefLabel` / `SKOS.definition`.
3. **For each measure** (1 for SIMPLE, 2 for RATIO):
   - Reads the measure object from `sl.measures`.
   - Calls `_entity_columns()` → uses `LinkML SchemaView` to list all columns for the entity.
   - Calls `_extract_cols(expression, available_columns)` → regex-based column reference detection.
   - Creates one `column` node per referenced column, with its `range` (data type) from LinkML.
   - Creates a `table` node for the entity.
4. **Returns** the full `nodes` + `edges` list.

#### Column extraction algorithm

```python
def _extract_cols(expression: str, available: list[str]) -> list[str]:
    tokens = re.findall(r'\b[a-zA-Z_][a-zA-Z0-9_]*\b', expression)
    lower  = [t.lower() for t in tokens]
    return [col for col in available if col.lower() in lower]
    # Fallback: returns [expression] if no known column matches
```

This handles expressions like:
- `quantity * unit_price - discount` → finds `quantity`, `unit_price`, `discount`
- `order_id` → finds `order_id`
- `customer_id` → finds `customer_id`

#### RATIO metric lineage

For a RATIO metric (e.g., `avg_shipping_fee`), there are **two measure nodes** at layer 2,
tagged with `"role": "numerator"` and `"role": "denominator"`.
Each then fans out to its own columns and table.

---

### 2. `ui/src/components/LineageGraph.jsx`

A fully custom React component — no external graph library needed.

#### Layout engine

The layout is computed with a pure function (`buildLayout`) that:
1. Groups nodes by their `layer` number (0–4).
2. Assigns each layer an x-position: `layer * (NODE_W + LAYER_GAP_X)`.
3. Stacks nodes within a layer vertically, then vertically centers each layer relative to the tallest.

This produces a clean "railroad" layout with no overlap.

#### Edge rendering (SVG cubic bezier)

```js
// SVG path for a smooth S-curve from node A to node B:
const d = `M ${sx},${sy} C ${sx + dx/2},${sy} ${tx - dx/2},${ty} ${tx},${ty}`
```

Where `sx,sy` = right-center of source node, `tx,ty` = left-center of target node.
An arrowhead polygon is placed at the target.

#### Node interaction

- **Click a node** → opens a detail panel (right sidebar) showing all fields.
- **Hover** → visually highlights the node and its connected neighbours.
- **Dimming** — when a node is selected, all unconnected nodes fade to 30% opacity.
- Transitions are animated with `transition: all 0.15s`.

#### Layer header labels

Fixed column labels (`Ontology Concept | Metric | Measure(s) | Columns | Table`)
sit above the graph as a grid header, colour-coded per node type.

---

### 3. UI Navigation

**Two entry points to the lineage graph:**

1. **Registry** — each row now has a small **🔗** button next to "View →".
2. **Metric Detail** — the action bar has a **🔗 Lineage** button (purple).

Both navigate to `view='lineage'` in `App.jsx` and render `<LineageGraph metricName=... />`.

The nav breadcrumb shows `🔗 Lineage — net_revenue` while on this view.

---

## How to Test

```bash
# 1. Start the API
uv run uvicorn sl.api:app --reload --port 8001

# 2. Try the endpoint directly
curl http://localhost:8001/metrics/net_revenue/lineage | python -m json.tool

# 3. RATIO metric (two branches)
curl http://localhost:8001/metrics/avg_shipping_fee/lineage | python -m json.tool

# 4. Open the UI
cd ui && npm run dev
# Navigate to Metrics → click 🔗 on any metric row
```

---

## Files Changed

| File | Change |
|------|--------|
| `sl/api.py` | Added `GET /metrics/{name}/lineage` endpoint (~130 lines) |
| `ui/src/components/LineageGraph.jsx` | **New** — full graph component (~330 lines) |
| `ui/src/components/MetricDetail.jsx` | Added `🔗 Lineage` button + `onLineage` prop |
| `ui/src/components/MetricRegistry.jsx` | Added 🔗 icon button on each row |
| `ui/src/App.jsx` | Added `'lineage'` view, `handleLineage` callback, `LineageGraph` import |

---

## Key Design Decisions

| Decision | Why |
|----------|-----|
| No React Flow / D3 | Keeps zero extra dependencies; the lineage DAG is shallow enough for a hand-rolled layout |
| Node+Edge JSON format | Standard graph representation; makes it easy to migrate to React Flow later |
| Regex column extraction | Good enough for `col1 * col2 - col3` patterns without a SQL parser |
| Click-to-select instead of hover-to-select | More stable on mobile; avoids accidental triggering |
| Public endpoint (no auth required) | Lineage is read-only metadata — analysts should be able to see it |

---

## Extending This

To support more complex expressions (e.g., `CASE WHEN ... END`), replace `_extract_cols`
with a proper SQL parser:

```bash
uv add sqlglot
```

```python
import sqlglot

def _extract_cols_sqlglot(expression: str, available: list[str]) -> list[str]:
    try:
        cols = {col.name.lower() for col in sqlglot.parse_one(expression).find_all(sqlglot.exp.Column)}
        return [c for c in available if c.lower() in cols]
    except Exception:
        return _extract_cols(expression, available)   # fallback
```
