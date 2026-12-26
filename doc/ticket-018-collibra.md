# TICKET-018 · Collibra / Data Catalog Integration

> **Milestone 5 — Enterprise Governance**
> Bidirectional sync between the local semantic layer and Collibra (or Atlan).
> Runs in **sandbox mode** by default — no licence required to demo.

---

## Three Modes

| Mode | When | Behaviour |
|------|------|-----------|
| **sandbox** | No `COLLIBRA_BASE_URL` env var set | Returns realistic mock data; all syncs are dry-runs |
| **live** | `COLLIBRA_BASE_URL` set and reachable | Real API calls to Collibra REST v2 |
| **offline** | `COLLIBRA_BASE_URL` set but unreachable | Falls back to YAML; logs a warning |

---

## Configuration

```bash
# Set before starting the API (omit all to use sandbox mode):
export COLLIBRA_BASE_URL="https://your-org.collibra.com"
export COLLIBRA_USERNAME="service-account@your-org.com"
export COLLIBRA_PASSWORD="your-password"
export COLLIBRA_COMMUNITY="Data Governance"   # optional, default shown
export COLLIBRA_DOMAIN="Retail Metrics"       # optional, default shown
export GOVERNANCE_SOURCE="collibra"           # optional

uv run uvicorn sl.api:app --reload --port 8001
```

---

## New Files

### `sl/integrations/__init__.py`
Empty package marker.

### `sl/integrations/collibra.py`
Full Collibra API client. Key classes:

#### `CollibraConnector`

```python
from sl.integrations.collibra import CollibraConnector

conn = CollibraConnector()
print(conn.mode)                      # 'sandbox' | 'live' | 'offline'

# Read from Collibra
concepts = conn.get_all_concepts()       # all business terms
approved = conn.get_approved_concepts()  # ACCEPTED terms only

# Write to Collibra
result = conn.sync_metric_status(
    metric_name="net_revenue",
    label="Net Revenue",
    status="APPROVED",          # mapped → Collibra ACCEPTED
    definition="...",
    owner="finance",
)
print(result.action)   # 'created' | 'updated' | 'simulated' | 'skipped' | 'failed'

# Bulk sync
results = conn.sync_all_metrics(sl.metrics)

# Comparison report
diff = conn.compare_with_local(sl.metrics, local_concepts=[...])
```

#### Status mapping

| Local status | Collibra status |
|---|---|
| APPROVED | ACCEPTED |
| DRAFT | CANDIDATE |
| PENDING_REVIEW | UNDER_REVIEW |
| DEPRECATED | OBSOLETE |

#### Sandbox mock data

6 realistic terms are pre-loaded in sandbox mode — matching our retail metrics.
One extra term (`Customer Churn Rate`) exists only in Collibra, illustrating
the "Only in Collibra" import workflow.

---

## New API Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET`  | `/integrations/collibra/status`  | Public | Connection status + mode |
| `GET`  | `/integrations/collibra/concepts` | Public | All Collibra business terms |
| `GET`  | `/integrations/collibra/compare` | Public | Side-by-side diff with local |
| `POST` | `/integrations/collibra/sync`    | data_steward+ | Push all APPROVED/DEPRECATED metrics |
| `POST` | `/integrations/collibra/sync/{name}` | data_steward+ | Push one metric |

### Try it

```bash
# Connection status
curl http://localhost:8001/integrations/collibra/status | python -m json.tool

# See sandbox concepts
curl http://localhost:8001/integrations/collibra/concepts | python -m json.tool

# Compare Collibra ↔ local
curl http://localhost:8001/integrations/collibra/compare | python -m json.tool

# Push all metrics (requires auth)
TOKEN=$(curl -s -X POST http://localhost:8001/auth/token \
  -H "Content-Type: application/json" \
  -d '{"username":"carol","password":"carol123"}' \
  | python -c "import sys,json; print(json.load(sys.stdin)['access_token'])")

curl -s -X POST http://localhost:8001/integrations/collibra/sync \
  -H "Authorization: Bearer $TOKEN" | python -m json.tool
```

---

## Auto-Sync on Approval

When a data steward **approves** a metric via `POST /metrics/{name}/approve`,
the API automatically fires a background Collibra sync:

```python
# In approve_metric() endpoint:
conn = _get_collibra()
conn.sync_metric_status(name, m.label, "APPROVED", m.description, m.owner)
```

The sync failure **never blocks** the approval — it's wrapped in a try/except.
In sandbox mode this is a no-op dry-run; in live mode it sets the Collibra
asset status to `ACCEPTED`.

---

## UI — `CollibraIntegration.jsx`

Navigate to **Integrations** in the nav bar.

### Connection Card
Shows mode (🧪 Sandbox / 🟢 Connected / 🔴 Offline), base URL, latency,
and a **Retest** button. In sandbox mode, an expandable "How to connect"
panel shows the exact env vars to set.

### Comparison Table (4 tabs)

| Tab | What it shows |
|-----|--------------|
| **✓ Matched** | Terms in both Collibra and local with no conflicts |
| **⚡ Conflicts** | Same term but different governance status |
| **☁ Only in Collibra** | Collibra has the term but local doesn't — candidate for import |
| **🏠 Only Local** | Local metric has no Collibra counterpart — candidate for push |

Conflict rows show both statuses side-by-side:
```
Collibra: ACCEPTED (≈APPROVED)  vs  Local: DRAFT
```

### Push to Collibra Button (stewards only)
Calls `POST /integrations/collibra/sync` and displays a results panel showing
each metric's outcome (CREATED / UPDATED / SIMULATED / SKIPPED / FAILED).

---

## Extending to Atlan

Atlan uses a similar REST API pattern. To add Atlan support:

```python
# sl/integrations/atlan.py
class AtlanConnector:
    """Atlan Metadata Cloud connector."""
    BASE = "/api/meta"

    def get_all_concepts(self):
        # Atlan uses GraphQL
        query = """{ assets(where: { typeName: "GlossaryTerm" }) { ... } }"""
        ...
```

Then add `GOVERNANCE_SOURCE=atlan` to config and a factory:

```python
def _get_catalog_connector():
    if GOVERNANCE_SOURCE == "collibra":
        return CollibraConnector(...)
    elif GOVERNANCE_SOURCE == "atlan":
        return AtlanConnector(...)
    return None
```

---

## Files Changed

| File | Change |
|------|--------|
| `sl/integrations/__init__.py` | **New** — package marker |
| `sl/integrations/collibra.py` | **New** — full Collibra client (~320 lines) |
| `sl/config.py` | Added 6 Collibra env-var constants |
| `sl/api.py` | 5 new `/integrations/collibra/*` endpoints; auto-sync on approval |
| `ui/src/components/CollibraIntegration.jsx` | **New** — integration dashboard (~340 lines) |
| `ui/src/App.jsx` | Added `'integrations'` view, `goIntegrations`, nav item |
