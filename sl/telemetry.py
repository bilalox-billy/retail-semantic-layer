"""
TICKET-020: OpenTelemetry observability setup + in-memory span store.

The in-memory store is ALWAYS active regardless of OTEL_ENABLED — every
compile() and run() call is recorded so the UI dashboard always has data
to display, even without Jaeger.

Controls three OTel export modes via environment variables:

  OTEL_ENABLED=0  (default)
      No-op OTel tracer; in-memory store still records all spans.

  OTEL_ENABLED=1  OTEL_EXPORTER=console  (easiest for local dev)
      Pretty-prints spans to stdout — no extra install, no Jaeger needed.

  OTEL_ENABLED=1  OTEL_EXPORTER=otlp
      Exports spans to any OTLP-compatible collector (Jaeger, Tempo, Zipkin).
      Requires: uv add opentelemetry-exporter-otlp-proto-grpc
      Default endpoint: http://localhost:4317 (Jaeger all-in-one, gRPC port)

Jaeger quick start:

    docker run -d --name jaeger \\
      -p 16686:16686 \\
      -p 4317:4317   \\
      jaegertracing/all-in-one:latest

    OTEL_ENABLED=1 OTEL_EXPORTER=otlp uv run uvicorn sl.api:app --reload --port 8001
    # Open: http://localhost:16686
"""
from __future__ import annotations

import logging
import os
import threading
import uuid
from collections import deque
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Generator

logger = logging.getLogger(__name__)

# ── Environment variables ─────────────────────────────────────────────────────

OTEL_ENABLED      = os.getenv("OTEL_ENABLED",     "0") == "1"
OTEL_SERVICE_NAME = os.getenv("OTEL_SERVICE_NAME", "retail-semantic-layer")
OTEL_EXPORTER     = os.getenv("OTEL_EXPORTER",     "console")   # "console" | "otlp"
OTEL_ENDPOINT     = os.getenv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://localhost:4317")
SPAN_STORE_SIZE   = int(os.getenv("SPAN_STORE_SIZE", "200"))     # ring buffer capacity

# ── In-memory span store (always active) ──────────────────────────────────────

_span_store: deque[dict] = deque(maxlen=SPAN_STORE_SIZE)
_store_lock = threading.Lock()


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _new_id() -> str:
    return uuid.uuid4().hex[:16]


def _push_span(span_data: dict) -> None:
    with _store_lock:
        _span_store.append(span_data)


def get_spans(
    operation: str | None = None,
    limit: int = 50,
    errors_only: bool = False,
) -> list[dict]:
    """Return recent spans from the in-memory store, newest first.

    Args:
        operation:   Filter by operation name (e.g. "sl.compile").
        limit:       Maximum number of spans to return.
        errors_only: If True, return only spans with status="error".

    Returns:
        List of span dicts, newest first.
    """
    with _store_lock:
        spans = list(_span_store)

    # Newest first
    spans = list(reversed(spans))

    if operation:
        spans = [s for s in spans if s.get("operation") == operation]
    if errors_only:
        spans = [s for s in spans if s.get("status") == "error"]

    return spans[:limit]


def get_stats() -> dict:
    """Return aggregate statistics computed from the in-memory span store."""
    with _store_lock:
        spans = list(_span_store)

    if not spans:
        return {
            "total_spans":          0,
            "compile_spans":        0,
            "run_spans":            0,
            "avg_compilation_ms":   None,
            "avg_query_ms":         None,
            "p95_compilation_ms":   None,
            "p95_query_ms":         None,
            "error_count":          0,
            "governance_gate_count":0,
            "top_metrics":          [],
        }

    compile_spans = [s for s in spans if s["operation"] == "sl.compile"]
    run_spans     = [s for s in spans if s["operation"] == "sl.run"]
    errors        = [s for s in spans if s["status"] == "error"]

    # Compilation times
    compile_ms = [
        s["attributes"].get("sl.compilation_ms")
        for s in compile_spans
        if s["attributes"].get("sl.compilation_ms") is not None
    ]
    # Query times
    query_ms = [
        s["attributes"].get("sl.query_ms")
        for s in run_spans
        if s["attributes"].get("sl.query_ms") is not None
    ]

    def _avg(lst):  return round(sum(lst) / len(lst), 1) if lst else None
    def _p95(lst):
        if not lst: return None
        s = sorted(lst)
        idx = max(0, int(len(s) * 0.95) - 1)
        return round(s[idx], 1)

    # Governance gate events across all compile spans
    gate_events = [
        ev
        for s in compile_spans
        for ev in s.get("events", [])
        if ev["name"] == "governance_gate_triggered"
    ]

    # Top queried metrics
    metric_counts: dict[str, int] = {}
    for s in compile_spans:
        raw = s["attributes"].get("sl.metrics", "")
        for m in (raw.split(",") if raw else []):
            m = m.strip()
            if m:
                metric_counts[m] = metric_counts.get(m, 0) + 1
    top_metrics = sorted(metric_counts.items(), key=lambda x: -x[1])[:5]

    return {
        "total_spans":           len(spans),
        "compile_spans":         len(compile_spans),
        "run_spans":             len(run_spans),
        "avg_compilation_ms":    _avg(compile_ms),
        "avg_query_ms":          _avg(query_ms),
        "p95_compilation_ms":    _p95(compile_ms),
        "p95_query_ms":          _p95(query_ms),
        "error_count":           len(errors),
        "governance_gate_count": len(gate_events),
        "top_metrics":           [{"metric": m, "count": c} for m, c in top_metrics],
    }


# ── SpanProxy — dual-write to OTel + in-memory store ─────────────────────────

class _SpanProxy:
    """Wraps an OTel span and mirrors set_attribute / add_event to a dict.

    This is the object yielded by ``sl_span()``.  Callers call
    ``span.set_attribute()`` and ``span.add_event()`` on it without caring
    whether OTel is enabled or not.
    """

    __slots__ = ("_otel", "_data")

    def __init__(self, otel_span: Any, data: dict) -> None:
        self._otel = otel_span
        self._data = data

    def set_attribute(self, key: str, value: Any) -> None:
        try:
            self._otel.set_attribute(key, value)
        except Exception:
            pass
        self._data["attributes"][key] = value

    def add_event(self, name: str, attributes: dict | None = None) -> None:
        attrs = attributes or {}
        try:
            self._otel.add_event(name, attrs)
        except Exception:
            pass
        self._data["events"].append({
            "name":       name,
            "attributes": attrs,
            "timestamp":  _now_iso(),
        })

    def record_exception(self, exc: Exception) -> None:
        try:
            self._otel.record_exception(exc)
        except Exception:
            pass


# ── OTel tracer ───────────────────────────────────────────────────────────────

_tracer = None


def setup_telemetry() -> None:
    """Initialise the OpenTelemetry tracer provider (idempotent)."""
    global _tracer

    if _tracer is not None:
        return

    if not OTEL_ENABLED:
        from opentelemetry import trace
        _tracer = trace.get_tracer("sl.noop")
        logger.info(
            "OTel: disabled (in-memory store still active). "
            "Set OTEL_ENABLED=1 to also export spans."
        )
        return

    try:
        from opentelemetry import trace
        from opentelemetry.sdk.resources import Resource, SERVICE_NAME
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export import (
            BatchSpanProcessor,
            ConsoleSpanExporter,
            SimpleSpanProcessor,
        )
    except ImportError as exc:
        logger.error("opentelemetry-sdk not installed: %s", exc)
        from opentelemetry import trace
        _tracer = trace.get_tracer("sl.noop")
        return

    resource  = Resource.create({SERVICE_NAME: OTEL_SERVICE_NAME})
    provider  = TracerProvider(resource=resource)

    if OTEL_EXPORTER == "otlp":
        try:
            from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter
            exporter = OTLPSpanExporter(endpoint=OTEL_ENDPOINT, insecure=True)
            provider.add_span_processor(BatchSpanProcessor(exporter))
            logger.info("OTel: OTLP → %s", OTEL_ENDPOINT)
        except ImportError:
            logger.warning(
                "opentelemetry-exporter-otlp-proto-grpc not installed. "
                "Falling back to console. Fix: uv add opentelemetry-exporter-otlp-proto-grpc"
            )
            provider.add_span_processor(SimpleSpanProcessor(ConsoleSpanExporter()))
    else:
        provider.add_span_processor(SimpleSpanProcessor(ConsoleSpanExporter()))
        logger.info("OTel: console exporter active")

    trace.set_tracer_provider(provider)
    _tracer = trace.get_tracer(OTEL_SERVICE_NAME)
    logger.info("OTel ready: service=%s exporter=%s", OTEL_SERVICE_NAME, OTEL_EXPORTER)


def get_tracer():
    global _tracer
    if _tracer is None:
        setup_telemetry()
    return _tracer


# ── Main context manager (used by compiler.py) ────────────────────────────────

@contextmanager
def sl_span(operation: str, **attributes) -> Generator[_SpanProxy, None, None]:
    """Open a span, record to OTel + in-memory store, yield a proxy.

    The in-memory record is always written — regardless of OTEL_ENABLED.
    The OTel span is a no-op when OTEL_ENABLED=0 (zero overhead path).

    Args:
        operation:   Span name: ``"sl.compile"`` | ``"sl.run"``.
        **attributes: Initial span attributes.

    Yields:
        ``_SpanProxy`` — call ``.set_attribute()`` and ``.add_event()`` on it.
    """
    import time
    t0 = time.perf_counter()

    span_data: dict = {
        "id":         _new_id(),
        "operation":  operation,
        "start_time": _now_iso(),
        "end_time":   None,
        "duration_ms": 0.0,
        "attributes": dict(attributes),
        "events":     [],
        "status":     "ok",
        "error":      None,
    }

    tracer = get_tracer()
    with tracer.start_as_current_span(operation) as otel_span:
        # Set initial attributes on the OTel span
        for key, value in attributes.items():
            try:
                otel_span.set_attribute(key, value)
            except Exception:
                pass

        proxy = _SpanProxy(otel_span, span_data)
        try:
            yield proxy
        except Exception as exc:
            proxy.record_exception(exc)
            span_data["status"] = "error"
            span_data["error"]  = str(exc)
            raise
        finally:
            span_data["duration_ms"] = round((time.perf_counter() - t0) * 1000, 1)
            span_data["end_time"]    = _now_iso()
            _push_span(span_data)


# ── Status helper ─────────────────────────────────────────────────────────────

def telemetry_status() -> dict:
    """Return a dict describing the current OTel + store configuration."""
    with _store_lock:
        store_size = len(_span_store)
    return {
        "enabled":        OTEL_ENABLED,
        "service_name":   OTEL_SERVICE_NAME,
        "exporter":       OTEL_EXPORTER if OTEL_ENABLED else "none",
        "endpoint":       OTEL_ENDPOINT if (OTEL_ENABLED and OTEL_EXPORTER == "otlp") else None,
        "tracer_ready":   _tracer is not None,
        "jaeger_ui":      "http://localhost:16686" if (OTEL_ENABLED and OTEL_EXPORTER == "otlp") else None,
        "span_store_size": store_size,
        "span_store_capacity": SPAN_STORE_SIZE,
        "how_to_enable":  (
            None if OTEL_ENABLED else
            "Set OTEL_ENABLED=1 and OTEL_EXPORTER=console|otlp, then restart the API."
        ),
    }
