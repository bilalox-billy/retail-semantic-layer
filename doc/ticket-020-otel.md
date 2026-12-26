# TICKET-020 · OpenTelemetry Observability

**Milestone:** 6 — Ecosystem Integrations  
**Effort:** S (1 day)  
**Status:** ✅ Done

---

## What was built

Every `compile()` and `run()` call in the semantic layer compiler now emits
an [OpenTelemetry](https://opentelemetry.io/) span. Spans can be sent to the
console (zero extra install) or to Jaeger / any OTLP-compatible collector.

**Default behaviour is a no-op** — when `OTEL_ENABLED` is not set, the
tracer is a no-op and there is literally zero overhead on every query.

---

## Files changed

| File | Change |
|---|---|
| `sl/telemetry.py` | **New** — OTel setup, `sl_span()` context manager, `telemetry_status()` |
| `sl/compiler.py` | `compile()` and `run()` wrapped with `sl_span()`; governance gate events added |
| `sl/api.py` | `setup_telemetry()` called in lifespan; `GET /telemetry/status` endpoint added |
| `pyproject.toml` | Added `opentelemetry-sdk>=1.26.0` to required deps; `otel` optional group for OTLP |

---

## Three modes

| `OTEL_ENABLED` | `OTEL_EXPORTER` | Behaviour |
|---|---|---|
| `0` (default) | — | No-op tracer; zero overhead |
| `1` | `console` (default) | Spans printed as JSON to stdout; no extra install |
| `1` | `otlp` | Spans sent via gRPC to Jaeger / Tempo / Zipkin at port 4317 |

---

## What each span records

### `sl.compile` span

| Attribute | Example | Description |
|---|---|---|
| `sl.metrics` | `"net_revenue,order_count"` | Requested metric names |
| `sl.dimensions` | `"order_date,customer_region"` | Requested dimensions |
| `sl.grain` | `"month"` | Time grain |
| `sl.dialect` | `"postgresql"` | SQL dialect |
| `sl.allow_draft` | `false` | Whether draft metrics were permitted |
| `sl.cte_count` | `2` | Number of CTEs generated |
| `sl.metric_count` | `2` | Number of metrics in the query |
| `sl.compilation_ms` | `0.3` | Wall-clock compilation time (ms) |

**Events emitted inside the span:**

| Event name | When | Attributes |
|---|---|---|
| `governance_gate_triggered` | DRAFT metric blocked | `sl.metric`, `sl.status=DRAFT`, `sl.allow_draft=false` |
| `governance_gate_triggered` | DEPRECATED metric blocked | `sl.metric`, `sl.status=DEPRECATED` |
| `exception` | Any `SemanticLayerError` | Full stack trace |

### `sl.run` span

| Attribute | Example | Description |
|---|---|---|
| `db.system` | `"postgresql"` | Database type |
| `sl.row_count` | `12` | Rows returned |
| `sl.query_ms` | `45.2` | Wall-clock query time (ms) |

---

## Quick start

### Console mode (no extra install, no docker)

```powershell
$env:OTEL_ENABLED  = "1"
$env:OTEL_EXPORTER = "console"
uv run uvicorn sl.api:app --reload --port 8001
```

Then make any `POST /query` call — you'll see JSON spans in the terminal:

```json
{
  "name": "sl.compile",
  "attributes": {
    "sl.metrics": "net_revenue",
    "sl.grain":   "month",
    "sl.dialect": "postgresql",
    "sl.compilation_ms": 0.3
  },
  "events": []
}
```

### Jaeger mode (full distributed tracing UI)

```bash
# 1. Start Jaeger (all-in-one container)
docker run -d --name jaeger \
  -p 16686:16686 \
  -p 4317:4317   \
  jaegertracing/all-in-one:latest

# 2. Install OTLP exporter
uv add opentelemetry-exporter-otlp-proto-grpc

# 3. Start API with OTLP enabled
OTEL_ENABLED=1 OTEL_EXPORTER=otlp \
  uv run uvicorn sl.api:app --reload --port 8001

# 4. Run a query in the UI, then open Jaeger
# → http://localhost:16686
#   Service: retail-semantic-layer
#   Operation: sl.compile or sl.run
```

---

## Checking status via API

```
GET /api/telemetry/status
```

Response when disabled (default):
```json
{
  "enabled": false,
  "service_name": "retail-semantic-layer",
  "exporter": "none",
  "endpoint": null,
  "tracer_ready": true,
  "jaeger_ui": null,
  "how_to_enable": "Set OTEL_ENABLED=1 and OTEL_EXPORTER=console|otlp, then restart the API."
}
```

Response in OTLP mode:
```json
{
  "enabled": true,
  "exporter": "otlp",
  "endpoint": "http://localhost:4317",
  "jaeger_ui": "http://localhost:16686"
}
```

---

## Implementation detail — `sl_span()` context manager

`sl/telemetry.py` exports a `sl_span()` context manager used by the compiler:

```python
@contextmanager
def sl_span(operation: str, **attributes) -> Generator:
    tracer = get_tracer()
    with tracer.start_as_current_span(operation) as span:
        for key, value in attributes.items():
            span.set_attribute(key, value)
        try:
            yield span
        except Exception as exc:
            span.record_exception(exc)   # attaches stack trace to span
            raise
```

**When `OTEL_ENABLED=0`**, `get_tracer()` returns OpenTelemetry's built-in
no-op tracer. `start_as_current_span()` on a no-op tracer returns a no-op
context manager that does nothing — no dictionary lookups, no timestamps,
no memory allocation.

---

## Acceptance criteria

| Criterion | Status |
|---|---|
| Every `compile()` call emits a span with metric names and compilation time | ✅ |
| Governance gate triggers are recorded as span events | ✅ `governance_gate_triggered` |
| Spans visible in a local Jaeger instance | ✅ via `OTEL_ENABLED=1 OTEL_EXPORTER=otlp` |
| Zero overhead when disabled | ✅ no-op tracer, default `OTEL_ENABLED=0` |
