# TICKET-019 · dbt Integration

**Milestone:** 6 — Ecosystem Integrations  
**Effort:** L (3–4 days)  
**Status:** ✅ Done

---

## What was built

Most data teams define their warehouse tables in dbt.  
This ticket lets the semantic layer **import dbt models as entities** so you can write metrics on top of a dbt project without maintaining a parallel YAML schema.

### Three modes — no dbt licence needed to demo

| Mode | Trigger | Behaviour |
|---|---|---|
| 🧪 **Demo** | No `DBT_PROJECT_PATH` set (default) | Uses `data/demo_dbt_manifest.json` — a retail dbt project with 9 models |
| 🟢 **Live** | `DBT_PROJECT_PATH` set and `target/manifest.json` exists | Reads your real dbt project |
| 🔴 **Offline** | Path set but manifest missing | Graceful fallback — no crash |

---

## Files created / changed

| File | Change |
|---|---|
| `data/demo_dbt_manifest.json` | **New** — retail demo manifest (8 models + 1 source) |
| `sl/import_dbt.py` | **New** — CLI + parser + join inferrer + validator |
| `sl/integrations/dbt.py` | **New** — `DbtConnector` class (sandbox/live/offline) |
| `sl/config.py` | **Modified** — `DBT_PROJECT_PATH`, `DBT_ENTITIES` constants |
| `sl/compiler.py` | **Modified** — `_merge_dbt_entities()` loads the generated file at startup |
| `sl/api.py` | **Modified** — 4 new `/integrations/dbt/*` endpoints |
| `ui/src/components/DbtIntegration.jsx` | **New** — integration dashboard UI |
| `ui/src/App.jsx` | **Modified** — `IntegrationsView` tab switcher (Collibra | dbt) |

---

## How it works

### 1. Parsing (`sl/import_dbt.py`)

```
dbt manifest.json
      │
      ▼
  parse_manifest()          → list of entity dicts
      │
  detect_joins()            → infers MANY_TO_ONE from *_id columns
      │                        handles stg_ / fct_ / dim_ prefixes
      │                        handles singular/plural (customer → customers)
      ▼
  validate_entities()       → structural checks (required fields, valid cardinality)
      │
  write_entities_yaml()     → build/entities_from_dbt.yaml
```

### 2. Compiler merge (`sl/compiler.py`)

At every startup, `SemanticLayerCompiler.__init__` calls `_merge_dbt_entities()`:

- Reads `build/entities_from_dbt.yaml` (if it exists)
- For each entity, skips any whose name already exists in hand-written definitions
- Only keeps joins where the target entity already exists (no dangling joins)
- Any error is a WARNING — never breaks core compiler startup

### 3. API endpoints

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/integrations/dbt/status` | any | Mode, project info, import state |
| GET | `/integrations/dbt/models` | any | Models available in the manifest |
| POST | `/integrations/dbt/import` | data_steward / admin | Run import, write YAML, reload compiler |
| GET | `/integrations/dbt/entities` | any | Currently merged entities |
| DELETE | `/integrations/dbt/entities` | admin | Remove generated file |

### 4. UI

The **Integrations** nav item now shows a tab switcher:

```
[ 🗂️ Collibra ]  [ 🔷 dbt ]
```

The dbt tab shows:
- **Status card** — mode badge, dbt version, project name, model count, last import time
- **Import button** (steward/admin only) — runs `POST /integrations/dbt/import`
- **Setup guide** — expandable env-var instructions
- **Model cards** — one card per dbt model with materialization, column count, inferred joins, tags
- **Filter pills** — filter by dbt tag (staging / facts / dimensions / …)
- **Merged entities table** — shows what the compiler has actually loaded

---

## Demo walkthrough

```bash
# Option A: CLI
uv run python -m sl.import_dbt --demo
#  → Writes build/entities_from_dbt.yaml
#  → 9 entities, 15 inferred joins

# Option B: dry-run (no write)
uv run python -m sl.import_dbt --demo --dry-run

# Option C: real dbt project
dbt compile   # in your dbt project first
uv run python -m sl.import_dbt --project ../my_dbt_project
```

After import:

```bash
# Verify compiler picks up the entities
uv run python -c "
from sl.compiler import SemanticLayerCompiler
c = SemanticLayerCompiler()
dbt_ents = [n for n in c.entities if any(p in n for p in ['stg','fct','dim'])]
print('Hand-written:', 5)
print('dbt merged:  ', len(dbt_ents))
print('Total:       ', len(c.entities))
"
# Hand-written: 5
# dbt merged:   9
# Total:        14
```

---

## Connecting a real dbt project

```bash
# 1. Generate the manifest
cd my_dbt_project
dbt compile          # or: dbt run

# 2. Start the API with the project path
$env:DBT_PROJECT_PATH = "C:\path\to\my_dbt_project"
uv run uvicorn sl.api:app --reload --port 8001

# 3. Import via UI: Integrations → dbt → Import dbt Models
# or via CLI:
uv run python -m sl.import_dbt --project C:\path\to\my_dbt_project
```

---

## FK join inference

The importer infers `MANY_TO_ONE` joins from `*_id` column naming:

| Column | Stem | Resolved entity |
|---|---|---|
| `customer_id` | `customer` | `stg_customers` (via singular→plural + prefix strip) |
| `order_id` | `order` | `stg_orders` |
| `product_id` | `product` | `stg_products` → also `dim_products` |
| `region_id` | `region` | `stg_regions` |

The algorithm:
1. Strips `_id` suffix → `stem`
2. Looks up `stem` in a map of `{full_name, stripped_name, singular, plural}` variants
3. Handles dbt prefixes: `stg_`, `fct_`, `dim_`, `int_`, `rpt_`, `mart_`, `base_`
4. Handles English pluralisation: `customer → customers`, `address → addresses`
5. Skips self-references (the model's own PK)
6. Deduplicates if a model has multiple columns pointing to the same target

Joins where `to_entity` is not in the semantic layer registry are silently dropped.

---

## Acceptance criteria

| Criterion | Status |
|---|---|
| `python -m sl.import_dbt --demo` generates entity YAML | ✅ |
| `python -m sl.import_dbt --project <path>` uses real manifest | ✅ |
| Generated entities pass structural validation | ✅ |
| Compiler uses dbt-generated entities alongside hand-written ones | ✅ 14 total (5 + 9) |
| API endpoints return model list and import status | ✅ |
| UI shows connection status, model cards, and import results | ✅ |
