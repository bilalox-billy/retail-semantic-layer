/**
 * Telemetry / Observability Dashboard
 *
 * Shows live data from the in-memory span store (always active).
 * No Jaeger or OTEL_ENABLED required — every compile() and run() is recorded.
 */
import { useState, useEffect, useCallback, useRef } from 'react'
import { apiFetch } from '../api.js'

// ── Colour helpers ────────────────────────────────────────────────────────────
const OP_COLOR  = { 'sl.compile': '#4f46e5', 'sl.run': '#0891b2' }
const OP_LABEL  = { 'sl.compile': '⚙️ compile', 'sl.run': '▶️ run' }
const STATUS_CFG = {
  ok:    { bg: '#f0fdf4', color: '#166534', dot: '#16a34a' },
  error: { bg: '#fef2f2', color: '#991b1b', dot: '#dc2626' },
}

function fmt(val, unit = 'ms') {
  if (val == null) return '—'
  return `${val}${unit}`
}

function timeAgo(isoStr) {
  if (!isoStr) return ''
  const ms = Date.now() - new Date(isoStr).getTime()
  if (ms < 2000) return 'just now'
  if (ms < 60000) return `${Math.floor(ms / 1000)}s ago`
  if (ms < 3600000) return `${Math.floor(ms / 60000)}m ago`
  return new Date(isoStr).toLocaleTimeString()
}

// ── Sub-components ────────────────────────────────────────────────────────────

function StatCard({ label, value, sub, color = '#1a1a2e', icon }) {
  return (
    <div style={{
      background: '#fff', borderRadius: 12, padding: '16px 20px',
      border: '1px solid #e5e7eb', flex: 1, minWidth: 130,
    }}>
      <div style={{ fontSize: 20, marginBottom: 4 }}>{icon}</div>
      <div style={{ fontSize: 24, fontWeight: 800, color }}>{value ?? '—'}</div>
      <div style={{ fontSize: 12, color: '#6b7280', fontWeight: 600 }}>{label}</div>
      {sub && <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2 }}>{sub}</div>}
    </div>
  )
}

function StatusCard({ status }) {
  if (!status) return null
  const active = status.enabled
  return (
    <div style={{
      background: active ? '#f0fdf4' : '#f8fafc',
      border: `1px solid ${active ? '#86efac' : '#e2e8f0'}`,
      borderRadius: 12, padding: '16px 20px', marginBottom: 24,
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      flexWrap: 'wrap', gap: 12,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span style={{ fontSize: 24 }}>{active ? '🟢' : '⚪'}</span>
        <div>
          <div style={{ fontWeight: 700, fontSize: 15, color: active ? '#166534' : '#374151' }}>
            OTel export: {active ? `${status.exporter} mode` : 'disabled'}
          </div>
          <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>
            {active
              ? status.exporter === 'otlp'
                ? `Sending spans to ${status.endpoint}`
                : 'Printing spans to server console'
              : status.how_to_enable}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Pill label="In-memory store"
              val={`${status.span_store_size} / ${status.span_store_capacity} spans`}
              color="#4f46e5" />
        <Pill label="Service" val={status.service_name} color="#6b7280" />
        {status.jaeger_ui && (
          <a href={status.jaeger_ui} target="_blank" rel="noreferrer" style={{
            padding: '4px 12px', borderRadius: 20,
            background: '#fef9c3', color: '#854d0e',
            fontSize: 11, fontWeight: 700, textDecoration: 'none',
          }}>
            🔗 Open Jaeger UI
          </a>
        )}
      </div>
    </div>
  )
}

function Pill({ label, val, color }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
      <span style={{ fontSize: 9, fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
        {label}
      </span>
      <span style={{ fontSize: 12, fontWeight: 700, color }}>{val}</span>
    </div>
  )
}

function TopMetrics({ items }) {
  if (!items?.length) return null
  const max = items[0]?.count ?? 1
  return (
    <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, padding: '16px 20px' }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: '#374151', marginBottom: 12 }}>
        🏆 Top Queried Metrics
      </div>
      {items.map(({ metric, count }) => (
        <div key={metric} style={{ marginBottom: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 3 }}>
            <span style={{ fontWeight: 600, color: '#1a1a2e' }}>{metric}</span>
            <span style={{ color: '#6b7280' }}>{count}×</span>
          </div>
          <div style={{ height: 6, background: '#f1f5f9', borderRadius: 3, overflow: 'hidden' }}>
            <div style={{
              height: '100%', borderRadius: 3,
              background: '#4f46e5',
              width: `${(count / max) * 100}%`,
              transition: 'width 0.4s ease',
            }} />
          </div>
        </div>
      ))}
    </div>
  )
}

function GovernanceEvents({ spans }) {
  const events = spans
    .flatMap(s => s.events
      .filter(e => e.name === 'governance_gate_triggered')
      .map(e => ({ ...e, span_id: s.id, start_time: s.start_time }))
    )
    .slice(0, 20)

  if (!events.length) return (
    <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, padding: '16px 20px' }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: '#374151', marginBottom: 8 }}>
        🛡️ Governance Gate Events
      </div>
      <div style={{ fontSize: 12, color: '#9ca3af', textAlign: 'center', padding: '20px 0' }}>
        No governance gates triggered yet.
        <br />Try querying a DRAFT metric in the Playground.
      </div>
    </div>
  )

  const STATUS_COLOR = { DRAFT: '#d97706', DEPRECATED: '#dc2626', PENDING_REVIEW: '#7c3aed' }

  return (
    <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, padding: '16px 20px' }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: '#374151', marginBottom: 12 }}>
        🛡️ Governance Gate Events ({events.length})
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {events.map((e, i) => {
          const st = e.attributes?.['sl.status'] ?? 'DRAFT'
          const metric = e.attributes?.['sl.metric'] ?? '?'
          const color = STATUS_COLOR[st] ?? '#6b7280'
          return (
            <div key={i} style={{
              display: 'flex', alignItems: 'center', gap: 10,
              padding: '8px 12px', borderRadius: 8,
              background: '#fff7ed', border: '1px solid #fed7aa',
            }}>
              <span style={{ fontSize: 16 }}>⚠️</span>
              <div style={{ flex: 1 }}>
                <span style={{ fontWeight: 700, fontSize: 12, color: '#1a1a2e' }}>{metric}</span>
                <span style={{
                  marginLeft: 8, fontSize: 10, fontWeight: 700,
                  padding: '1px 6px', borderRadius: 20,
                  background: `${color}20`, color,
                }}>{st}</span>
              </div>
              <span style={{ fontSize: 11, color: '#9ca3af' }}>{timeAgo(e.span_id ? e.timestamp : e.start_time)}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function SpanRow({ span, expanded, onToggle }) {
  const opColor = OP_COLOR[span.operation] ?? '#6b7280'
  const stCfg   = STATUS_CFG[span.status] ?? STATUS_CFG.ok
  const attrs   = span.attributes ?? {}

  return (
    <div style={{ border: '1px solid #e5e7eb', borderRadius: 10, overflow: 'hidden', marginBottom: 6 }}>
      {/* Summary row */}
      <button
        onClick={onToggle}
        style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 10,
          padding: '10px 14px', background: expanded ? '#f8fafc' : '#fff',
          border: 'none', cursor: 'pointer', textAlign: 'left',
        }}
      >
        {/* Op badge */}
        <span style={{
          fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 20,
          background: `${opColor}15`, color: opColor, minWidth: 90, textAlign: 'center',
        }}>
          {OP_LABEL[span.operation] ?? span.operation}
        </span>

        {/* Status dot */}
        <span style={{
          width: 8, height: 8, borderRadius: '50%',
          background: stCfg.dot, flexShrink: 0,
        }} />

        {/* Main info */}
        <span style={{ flex: 1, fontSize: 12, color: '#374151', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {span.operation === 'sl.compile'
            ? attrs['sl.metrics'] || '—'
            : `${attrs['sl.row_count'] ?? '?'} rows`}
        </span>

        {/* Duration */}
        <span style={{ fontSize: 12, fontWeight: 700, color: span.duration_ms > 500 ? '#dc2626' : span.duration_ms > 100 ? '#d97706' : '#166534', minWidth: 56, textAlign: 'right' }}>
          {fmt(span.duration_ms)}
        </span>

        {/* Time */}
        <span style={{ fontSize: 11, color: '#9ca3af', minWidth: 60, textAlign: 'right' }}>
          {timeAgo(span.start_time)}
        </span>

        {/* Event badge */}
        {span.events?.length > 0 && (
          <span style={{
            fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 20,
            background: '#fff7ed', color: '#d97706',
          }}>
            {span.events.length} event{span.events.length !== 1 ? 's' : ''}
          </span>
        )}

        <span style={{ fontSize: 10, color: '#9ca3af' }}>{expanded ? '▲' : '▼'}</span>
      </button>

      {/* Expanded detail */}
      {expanded && (
        <div style={{ padding: '12px 14px', borderTop: '1px solid #f1f5f9', background: '#fafafa' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {/* Attributes */}
            <div>
              <div style={{ fontSize: 10, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', marginBottom: 6 }}>
                Attributes
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {Object.entries(attrs).map(([k, v]) => (
                  <div key={k} style={{ display: 'flex', gap: 8, fontSize: 11 }}>
                    <span style={{ color: '#6b7280', minWidth: 140, fontFamily: 'monospace' }}>{k}</span>
                    <span style={{ color: '#1a1a2e', fontWeight: 600 }}>{String(v)}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Events */}
            <div>
              <div style={{ fontSize: 10, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', marginBottom: 6 }}>
                Events {span.events?.length ? `(${span.events.length})` : ''}
              </div>
              {span.events?.length ? (
                span.events.map((e, i) => (
                  <div key={i} style={{
                    padding: '6px 10px', borderRadius: 6, marginBottom: 4,
                    background: e.name === 'governance_gate_triggered' ? '#fff7ed' : '#f0fdf4',
                    fontSize: 11,
                  }}>
                    <div style={{ fontWeight: 700, color: '#1a1a2e' }}>{e.name}</div>
                    {Object.entries(e.attributes ?? {}).map(([k, v]) => (
                      <div key={k} style={{ color: '#6b7280' }}>{k}: {String(v)}</div>
                    ))}
                  </div>
                ))
              ) : (
                <div style={{ fontSize: 11, color: '#9ca3af' }}>No events</div>
              )}

              {/* Error */}
              {span.error && (
                <div style={{
                  marginTop: 8, padding: '6px 10px', borderRadius: 6,
                  background: '#fef2f2', fontSize: 11, color: '#dc2626',
                }}>
                  <div style={{ fontWeight: 700, marginBottom: 2 }}>Error</div>
                  {span.error}
                </div>
              )}
            </div>
          </div>

          {/* IDs */}
          <div style={{ marginTop: 8, fontSize: 10, color: '#9ca3af', fontFamily: 'monospace' }}>
            id: {span.id}  ·  {span.start_time}  →  {span.end_time}
          </div>
        </div>
      )}
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

export default function TelemetryDashboard() {
  const [status,   setStatus]   = useState(null)
  const [stats,    setStats]    = useState(null)
  const [spans,    setSpans]    = useState([])
  const [loading,  setLoading]  = useState(true)
  const [error,    setError]    = useState(null)
  const [opFilter, setOpFilter] = useState('all')
  const [expanded, setExpanded] = useState(null)
  const [autoRefresh, setAutoRefresh] = useState(true)
  const intervalRef = useRef(null)

  const load = useCallback(async () => {
    try {
      const [st, stats, sp] = await Promise.all([
        apiFetch('/api/telemetry/status').then(r => r.json()),
        apiFetch('/api/telemetry/stats').then(r => r.json()),
        apiFetch('/api/telemetry/spans?limit=100').then(r => r.json()),
      ])
      setStatus(st)
      setStats(stats)
      setSpans(sp.spans ?? [])
      setError(null)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  // Auto-refresh every 4 seconds
  useEffect(() => {
    if (autoRefresh) {
      intervalRef.current = setInterval(load, 4000)
    }
    return () => clearInterval(intervalRef.current)
  }, [autoRefresh, load])

  const filteredSpans = opFilter === 'all'
    ? spans
    : spans.filter(s => s.operation === opFilter)

  if (loading) return (
    <div style={{ padding: 40, textAlign: 'center', color: '#6b7280' }}>Loading telemetry…</div>
  )

  if (error) return (
    <div style={{ padding: 32 }}>
      <div style={{ color: '#dc2626', fontWeight: 700 }}>Error: {error}</div>
      <button onClick={load} style={{ marginTop: 12, padding: '8px 16px', borderRadius: 7, background: '#1a1a2e', color: '#fff', border: 'none', cursor: 'pointer' }}>
        Retry
      </button>
    </div>
  )

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
        <div>
          <h2 style={{ margin: '0 0 4px', fontSize: 22, color: '#1a1a2e' }}>📡 Observability</h2>
          <p style={{ margin: 0, fontSize: 13, color: '#6b7280' }}>
            In-memory span store — every compile() and run() call recorded automatically.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <label style={{ fontSize: 12, color: '#6b7280', display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={e => setAutoRefresh(e.target.checked)}
              style={{ cursor: 'pointer' }}
            />
            Auto-refresh (4s)
          </label>
          <button onClick={load} style={{
            padding: '7px 14px', borderRadius: 7, border: '1px solid #e5e7eb',
            background: '#fff', color: '#374151', cursor: 'pointer', fontSize: 12, fontWeight: 600,
          }}>
            ↻ Refresh
          </button>
        </div>
      </div>

      {/* OTel status banner */}
      <StatusCard status={status} />

      {/* Stats row */}
      {stats && (
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 24 }}>
          <StatCard icon="⚙️" label="Compile calls"  value={stats.compile_spans}      color="#4f46e5" />
          <StatCard icon="▶️" label="Run calls"       value={stats.run_spans}           color="#0891b2" />
          <StatCard icon="⚡" label="Avg compile"     value={fmt(stats.avg_compilation_ms)} sub={`p95: ${fmt(stats.p95_compilation_ms)}`} color="#059669" />
          <StatCard icon="🔵" label="Avg query"       value={fmt(stats.avg_query_ms)}   sub={`p95: ${fmt(stats.p95_query_ms)}`}        color="#0891b2" />
          <StatCard icon="🔴" label="Errors"          value={stats.error_count}          color={stats.error_count > 0 ? '#dc2626' : '#6b7280'} />
          <StatCard icon="🛡️" label="Governance gates" value={stats.governance_gate_count} color={stats.governance_gate_count > 0 ? '#d97706' : '#6b7280'} />
        </div>
      )}

      {/* Two-column layout */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: 20, alignItems: 'start' }}>

        {/* Left — spans list */}
        <div>
          {/* Filter + count */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: '#374151', flex: 1 }}>
              Recent Spans ({filteredSpans.length})
            </span>
            {['all', 'sl.compile', 'sl.run'].map(op => (
              <button
                key={op}
                onClick={() => setOpFilter(op)}
                style={{
                  padding: '4px 12px', borderRadius: 20, border: 'none',
                  fontSize: 11, fontWeight: 700, cursor: 'pointer',
                  background: opFilter === op ? '#1a1a2e' : '#e5e7eb',
                  color:      opFilter === op ? '#fff'    : '#374151',
                }}
              >
                {op === 'all' ? 'All' : OP_LABEL[op]}
              </button>
            ))}
          </div>

          {filteredSpans.length === 0 ? (
            <div style={{
              background: '#f8fafc', border: '1px solid #e2e8f0',
              borderRadius: 12, padding: '40px 20px', textAlign: 'center',
            }}>
              <div style={{ fontSize: 32, marginBottom: 12 }}>📡</div>
              <div style={{ fontSize: 15, fontWeight: 600, color: '#374151', marginBottom: 8 }}>
                No spans yet
              </div>
              <div style={{ fontSize: 13, color: '#6b7280' }}>
                Go to the <strong>Playground</strong> and run a metric query.<br />
                Each compile + run call will appear here automatically.
              </div>
            </div>
          ) : (
            filteredSpans.map(span => (
              <SpanRow
                key={span.id}
                span={span}
                expanded={expanded === span.id}
                onToggle={() => setExpanded(prev => prev === span.id ? null : span.id)}
              />
            ))
          )}
        </div>

        {/* Right column — top metrics + governance events */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {stats?.top_metrics?.length > 0 && <TopMetrics items={stats.top_metrics} />}
          <GovernanceEvents spans={spans} />

          {/* How to enable OTel export */}
          {!status?.enabled && (
            <div style={{
              background: '#f8fafc', border: '1px solid #e2e8f0',
              borderRadius: 12, padding: 16, fontSize: 12,
            }}>
              <div style={{ fontWeight: 700, color: '#374151', marginBottom: 8 }}>
                📤 Enable OTel Export
              </div>
              <div style={{ color: '#6b7280', marginBottom: 10, lineHeight: 1.6 }}>
                Send spans to Jaeger or any OTLP collector:
              </div>
              <pre style={{
                background: '#1a1a2e', color: '#a3e635',
                padding: 10, borderRadius: 6, fontSize: 10,
                overflowX: 'auto', margin: 0,
              }}>{`# Console (no docker)
OTEL_ENABLED=1 \\
  uv run uvicorn sl.api:app \\
  --port 8001

# Jaeger
docker run -d --name jaeger \\
  -p 16686:16686 -p 4317:4317 \\
  jaegertracing/all-in-one

OTEL_ENABLED=1 \\
OTEL_EXPORTER=otlp \\
  uv run uvicorn sl.api:app \\
  --port 8001`}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
