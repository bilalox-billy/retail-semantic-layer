# TICKET-017 · Metric Impact Analysis

> **Milestone 5 — Enterprise Governance**
> Answers: *"What would break if I deprecated this metric?"*
> Adds `GET /metrics/{name}/impact` and an interactive impact-analysis UI
> accessible from every metric detail page.

---

## What Was Built

### 1. API Endpoint: `GET /metrics/{name}/impact`

Scans **5 artifact sources** and returns a risk assessment + deprecation checklist.

#### Scan Sources

| Source | What it scans | Risk level |
|--------|--------------|------------|
| **PostgreSQL views** | `information_schema.views` — any view whose SQL definition contains the metric name | `HIGH` |
| **agent_context.json** | `build/agent_context.json` — the AI agent's pre-built metric catalog | `MEDIUM` |
| **Shared measures** | Other metrics in `retail_metrics.yaml` that use the same measure(s) | `LOW` |
| **File references** | `doc/*.md`, `semantic/*.yaml`, `README.md` — text mentions | `LOW` |
| **Git log** | Commits whose message references the metric name | `NONE` |

#### Response shape

```json
{
  "metric_name":   "net_revenue",
  "metric_label":  "Net Revenue",
  "metric_status": "APPROVED",
  "metric_owner":  "finance",

  "risk_level":        "HIGH",
  "risk_summary":      "Findings: 2 critical, 1 medium, 3 low-risk",
  "safe_to_deprecate": false,

  "artifact_counts": { "total": 6, "high": 2, "medium": 1, "low": 3 },

  "artifacts": [
    {
      "type":    "postgres_view",
      "name":    "v_monthly_revenue",
      "schema":  "public",
      "detail":  "View 'public.v_monthly_revenue' references 'net_revenue' in its SQL definition",
      "risk":    "HIGH",
      "snippet": "…SELECT net_revenue, order_date…"
    },
    {
      "type":   "agent_context",
      "name":   "build/agent_context.json",
      "detail": "Found 3 reference(s) to 'net_revenue' in the AI agent context file",
      "risk":   "MEDIUM"
    },
    {
      "type":            "shared_measure",
      "name":            "gross_margin",
      "detail":          "Metric 'gross_margin' shares measure(s): net_line_revenue",
      "risk":            "LOW",
      "shared_measures": ["net_line_revenue"],
      "other_status":    "APPROVED"
    }
    ...
  ],

  "deprecation_checklist": [
    { "item": "Metric is APPROVED — get data steward sign-off", "done": false, "priority": "HIGH" },
    { "item": "Update or drop 2 database view(s)", "done": false, "priority": "HIGH" },
    { "item": "Re-run catalog.py to rebuild agent_context.json", "done": false, "priority": "MEDIUM" },
    { "item": "Notify metric owner 'finance' and stakeholders", "done": false, "priority": "MEDIUM" },
    { "item": "Add old metric name to aliases of replacement metric", "done": false, "priority": "LOW" },
    { "item": "Set status to DEPRECATED (not DRAFT)", "done": false, "priority": "HIGH" }
  ]
}
```

#### Risk Level Logic

```
HIGH   → at least one postgres_view reference
MEDIUM → agent_context reference but no views
LOW    → only shared measures or file references
NONE   → no active references found
```

`safe_to_deprecate = True` only when `risk_level ∈ {LOW, NONE}` **and** status is not `APPROVED`.

#### PostgreSQL View Scan

```python
rows = conn.execute("""
    SELECT table_schema, table_name, view_definition
    FROM information_schema.views
    WHERE table_schema NOT IN ('information_schema', 'pg_catalog')
      AND LOWER(view_definition) LIKE LOWER(%s)
""", (f"%{name}%",)).fetchall()
```

If the DB is unreachable, a `scan_warning` artifact is added instead of crashing.

---

### 2. `ui/src/components/ImpactAnalysis.jsx`

#### Risk Banner

A colour-coded banner at the top immediately communicates the overall risk:

| Risk | Colour | Message |
|------|--------|---------|
| `HIGH`   | 🔴 Red    | "HIGH RISK — X critical reference(s) found" |
| `MEDIUM` | 🟠 Orange | "MEDIUM RISK — references in agent context" |
| `LOW`    | 🟡 Yellow | "LOW RISK — only low-priority references" |
| `NONE`   | 🟢 Green  | "SAFE — No active references found" |

A pill on the right shows either **✓ Safe to Deprecate** (green) or **✕ Blockers Exist** (red).

#### Stats Cards

Four cards show at a glance: `Total | Critical | Medium | Low-Risk`.

#### Artifact List

Each artifact is an expandable row showing:
- Type icon + colour-coded label (🗄 Database View, 🤖 Agent Context, etc.)
- Name and human-readable detail
- Risk badge
- On expand: SQL snippet (for views), shared measures list, file path, occurrence count

A **filter pill row** at the top lets stewards focus on one type at a time
(e.g., "🗄 Database View only").

#### Deprecation Checklist (interactive)

An interactive checklist on the right sidebar:
- Each step has a checkbox + priority badge (HIGH / MEDIUM / LOW)
- Checking off items shows a progress bar
- When all items are ticked: a green "🎉 All steps complete" banner appears

---

### 3. UI Navigation

**Entry point:** `MetricDetail` action bar now has an **⚠️ Impact** button (orange, next to 🔗 Lineage).

Clicking it navigates to `view='impact'` in `App.jsx` with a breadcrumb
`⚠️ Impact — net_revenue`.

---

## How to Test

```bash
# 1. Start the API
uv run uvicorn sl.api:app --reload --port 8001

# 2. Try the endpoint
curl http://localhost:8001/metrics/net_revenue/impact | python -m json.tool

# A metric with no views referencing it
curl http://localhost:8001/metrics/order_count/impact | python -m json.tool

# 3. UI
cd ui && npm run dev
# Metrics → click any metric → ⚠️ Impact button
```

---

## Files Changed

| File | Change |
|------|--------|
| `sl/api.py` | Added `GET /metrics/{name}/impact` endpoint (~130 lines) |
| `ui/src/components/ImpactAnalysis.jsx` | **New** — full component (~280 lines) |
| `ui/src/components/MetricDetail.jsx` | Added `⚠️ Impact` button + `onImpact` prop |
| `ui/src/App.jsx` | Added `'impact'` view, `handleImpact` callback, `ImpactAnalysis` import |

---

## Extending This

### Add more scan sources

Add entries to the `artifacts` list inside the endpoint:

```python
# Example: scan dbt manifest.json
dbt_manifest = root / "dbt_project" / "target" / "manifest.json"
if dbt_manifest.exists():
    manifest = json.loads(dbt_manifest.read_text())
    for model_id, model in manifest.get("nodes", {}).items():
        if name in json.dumps(model):
            artifacts.append({
                "type":   "dbt_model",
                "name":   model.get("name"),
                "detail": f"dbt model references '{name}'",
                "risk":   "HIGH",
            })
```

### Add a saved-queries store

When TICKET-013's playground gets a "save query" feature, scan it here:
```python
saved_queries = root / "data" / "saved_queries.yaml"
if saved_queries.exists():
    # scan for metric name references
```
