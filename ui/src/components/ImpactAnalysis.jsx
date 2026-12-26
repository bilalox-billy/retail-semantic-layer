/**
 * TICKET-017 · Metric Impact Analysis
 *
 * Shows what would break if a metric were deprecated:
 *   - PostgreSQL views that reference it
 *   - agent_context.json references
 *   - Other metrics sharing the same measure(s)
 *   - File mentions in docs/YAML
 *   - Git commit history
 *
 * Plus a step-by-step deprecation safety checklist.
 */
import { useEffect, useState } from 'react'

// ── Visual config ─────────────────────────────────────────────────────────────
const RISK_CONFIG = {
  HIGH:    { bg: '#fef2f2', border: '#dc2626', text: '#dc2626', icon: '🔴', label: 'HIGH RISK' },
  MEDIUM:  { bg: '#fff7ed', border: '#f97316', text: '#ea580c', icon: '🟠', label: 'MEDIUM RISK' },
  LOW:     { bg: '#fefce8', border: '#ca8a04', text: '#a16207', icon: '🟡', label: 'LOW RISK' },
  NONE:    { bg: '#f0fdf4', border: '#16a34a', text: '#15803d', icon: '🟢', label: 'SAFE' },
  UNKNOWN: { bg: '#f8fafc', border: '#94a3b8', text: '#475569', icon: '⚪', label: 'UNKNOWN' },
}

const ARTIFACT_CONFIG = {
  postgres_view:  { icon: '🗄',  label: 'Database View',      color: '#dc2626' },
  agent_context:  { icon: '🤖',  label: 'Agent Context',      color: '#7c3aed' },
  shared_measure: { icon: '⚙️',  label: 'Shared Measure',     color: '#0891b2' },
  file_reference: { icon: '📄',  label: 'File Reference',     color: '#059669' },
  git_commit:     { icon: '🔖',  label: 'Git Commit',         color: '#6b7280' },
  scan_warning:   { icon: '⚠️',  label: 'Scan Warning',       color: '#d97706' },
  scan_info:      { icon: 'ℹ️',  label: 'Info',               color: '#0369a1' },
}

const PRIORITY_COLOR = { HIGH: '#dc2626', MEDIUM: '#f97316', LOW: '#16a34a' }

// ── Summary stat card ─────────────────────────────────────────────────────────
function StatCard({ value, label, color = '#374151' }) {
  return (
    <div style={{
      flex: 1, padding: '14px 16px', borderRadius: 10,
      background: '#fff', border: '1px solid #e5e7eb', textAlign: 'center',
    }}>
      <div style={{ fontSize: 26, fontWeight: 800, color }}>{value}</div>
      <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 2, textTransform: 'uppercase',
                    letterSpacing: '0.07em', fontWeight: 600 }}>{label}</div>
    </div>
  )
}

// ── Single artifact row ───────────────────────────────────────────────────────
function ArtifactRow({ artifact }) {
  const [expanded, setExpanded] = useState(false)
  const cfg  = ARTIFACT_CONFIG[artifact.type] ?? ARTIFACT_CONFIG.scan_info
  const risk = RISK_CONFIG[artifact.risk]     ?? RISK_CONFIG.UNKNOWN

  return (
    <div style={{
      borderRadius: 9, border: '1px solid #e5e7eb',
      background: '#fff', marginBottom: 8, overflow: 'hidden',
    }}>
      <div
        onClick={() => setExpanded(e => !e)}
        style={{
          display: 'flex', alignItems: 'center', gap: 12,
          padding: '12px 16px', cursor: 'pointer',
          transition: 'background 0.1s',
        }}
        onMouseEnter={e => e.currentTarget.style.background = '#f9fafb'}
        onMouseLeave={e => e.currentTarget.style.background = ''}
      >
        {/* Type icon */}
        <span style={{ fontSize: 18, flexShrink: 0 }}>{cfg.icon}</span>

        {/* Name + detail */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontWeight: 700, fontSize: 13, color: '#1a1a2e' }}>{artifact.name}</span>
            <span style={{
              fontSize: 10, fontWeight: 700, padding: '1px 7px', borderRadius: 20,
              background: `${cfg.color}18`, color: cfg.color, border: `1px solid ${cfg.color}30`,
              textTransform: 'uppercase', letterSpacing: '0.05em',
            }}>
              {cfg.label}
            </span>
            {artifact.schema && (
              <code style={{ fontSize: 11, color: '#6b7280' }}>schema: {artifact.schema}</code>
            )}
          </div>
          <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2, lineHeight: 1.4 }}>
            {artifact.detail}
          </div>
        </div>

        {/* Risk badge */}
        <span style={{
          fontSize: 10, fontWeight: 800, padding: '3px 10px', borderRadius: 20,
          background: risk.bg, color: risk.text, border: `1px solid ${risk.border}`,
          flexShrink: 0,
        }}>
          {risk.icon} {risk.label}
        </span>

        <span style={{ fontSize: 12, color: '#9ca3af', flexShrink: 0 }}>
          {expanded ? '▲' : '▼'}
        </span>
      </div>

      {/* Expanded detail */}
      {expanded && (
        <div style={{ padding: '12px 16px', borderTop: '1px solid #f1f5f9', background: '#fafafa', fontSize: 12 }}>
          {artifact.snippet && (
            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
                            color: '#9ca3af', marginBottom: 4 }}>SQL snippet</div>
              <code style={{
                display: 'block', padding: '8px 12px', background: '#1a1a2e', color: '#e2e8f0',
                borderRadius: 6, fontSize: 11, lineHeight: 1.6, overflowX: 'auto', whiteSpace: 'pre-wrap',
              }}>
                {artifact.snippet}
              </code>
            </div>
          )}
          {artifact.shared_measures && (
            <div style={{ marginBottom: 8 }}>
              <span style={{ fontWeight: 600, color: '#374151' }}>Shared measures: </span>
              {artifact.shared_measures.map(ms => (
                <code key={ms} style={{ fontSize: 11, background: '#f0fdfa', color: '#0891b2',
                                        padding: '1px 7px', borderRadius: 4, marginRight: 4 }}>
                  {ms}
                </code>
              ))}
              {artifact.other_status && (
                <span style={{ fontSize: 11, color: '#9ca3af' }}>· that metric is {artifact.other_status}</span>
              )}
            </div>
          )}
          {artifact.path && (
            <div>
              <span style={{ fontWeight: 600, color: '#374151' }}>Path: </span>
              <code style={{ fontSize: 11, color: '#6b7280' }}>{artifact.path}</code>
            </div>
          )}
          {artifact.count && (
            <div style={{ marginTop: 4 }}>
              <span style={{ fontWeight: 600, color: '#374151' }}>Occurrences: </span>
              <span style={{ fontSize: 11, color: '#6b7280' }}>{artifact.count}</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Deprecation checklist ─────────────────────────────────────────────────────
function Checklist({ items }) {
  const [checked, setChecked] = useState({})

  const toggle = (i) => setChecked(c => ({ ...c, [i]: !c[i] }))
  const doneCount = Object.values(checked).filter(Boolean).length

  return (
    <div style={{
      background: '#fff', borderRadius: 12, border: '1px solid #e5e7eb',
      padding: '18px 20px',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 14 }}>
        <h3 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: '#1a1a2e' }}>
          ✅ Deprecation Checklist
        </h3>
        <span style={{ fontSize: 12, color: '#9ca3af' }}>
          {doneCount}/{items.length} done
        </span>
      </div>

      {/* Progress bar */}
      <div style={{ background: '#f1f5f9', borderRadius: 99, height: 4, marginBottom: 16 }}>
        <div style={{
          background: doneCount === items.length ? '#16a34a' : '#3b82f6',
          borderRadius: 99, height: 4,
          width: `${items.length ? (doneCount / items.length) * 100 : 0}%`,
          transition: 'width 0.3s',
        }} />
      </div>

      {items.map((item, i) => (
        <div key={i} style={{
          display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 10,
          opacity: checked[i] ? 0.5 : 1, transition: 'opacity 0.2s',
        }}>
          <input
            type="checkbox"
            checked={!!checked[i]}
            onChange={() => toggle(i)}
            style={{ marginTop: 2, cursor: 'pointer', accentColor: '#3b82f6', flexShrink: 0 }}
          />
          <div style={{ flex: 1 }}>
            <div style={{
              fontSize: 13, color: '#374151', fontWeight: 500,
              textDecoration: checked[i] ? 'line-through' : 'none',
            }}>
              {item.item}
            </div>
          </div>
          <span style={{
            fontSize: 9, fontWeight: 800, padding: '2px 7px', borderRadius: 20,
            background: `${PRIORITY_COLOR[item.priority]}18`,
            color: PRIORITY_COLOR[item.priority],
            border: `1px solid ${PRIORITY_COLOR[item.priority]}30`,
            textTransform: 'uppercase', flexShrink: 0,
          }}>
            {item.priority}
          </span>
        </div>
      ))}

      {doneCount === items.length && items.length > 0 && (
        <div style={{
          marginTop: 12, padding: '10px 14px', borderRadius: 8,
          background: '#f0fdf4', border: '1px solid #86efac',
          color: '#16a34a', fontSize: 13, fontWeight: 600, textAlign: 'center',
        }}>
          🎉 All steps complete — safe to mark as DEPRECATED
        </div>
      )}
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────
export default function ImpactAnalysis({ metricName, onBack }) {
  const [data,    setData]    = useState(null)
  const [loading, setLoading] = useState(true)
  const [error,   setError]   = useState(null)
  const [filter,  setFilter]  = useState('all')  // 'all' | artifact type

  useEffect(() => {
    setLoading(true)
    setError(null)
    fetch(`/api/metrics/${metricName}/impact`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() })
      .then(d => { setData(d); setLoading(false) })
      .catch(e => { setError(e.message); setLoading(false) })
  }, [metricName])

  if (loading) return (
    <div style={{ padding: 32, textAlign: 'center', color: '#6b7280' }}>
      <div style={{ fontSize: 36, marginBottom: 12 }}>🔍</div>
      Scanning for references to <strong>{metricName}</strong>…
    </div>
  )
  if (error) return (
    <div style={{ padding: 32, color: '#dc2626' }}>
      <strong>Error:</strong> {error}
      <button onClick={onBack} style={{ marginLeft: 16, padding: '5px 12px',
        borderRadius: 6, border: '1px solid #d1d5db', cursor: 'pointer' }}>← Back</button>
    </div>
  )
  if (!data) return null

  const risk   = RISK_CONFIG[data.risk_level] ?? RISK_CONFIG.UNKNOWN
  const counts = data.artifact_counts

  // Build filter pill list from actual artifact types
  const typeSet = [...new Set(data.artifacts.map(a => a.type))]
    .filter(t => !['scan_info', 'scan_warning'].includes(t))

  const displayed = filter === 'all'
    ? data.artifacts
    : data.artifacts.filter(a => a.type === filter)

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 24 }}>
        <button onClick={onBack} style={{
          padding: '7px 14px', borderRadius: 8, border: '1px solid #d1d5db',
          background: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#374151',
        }}>← Back</button>
        <div>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: '#1a1a2e' }}>
            ⚠️ Impact Analysis — {data.metric_label}
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: '#6b7280' }}>
            {data.metric_name} · Owner: <strong>{data.metric_owner}</strong> ·{' '}
            <span style={{
              fontWeight: 700,
              color: data.metric_status === 'APPROVED' ? '#16a34a' : '#d97706',
            }}>
              {data.metric_status}
            </span>
          </p>
        </div>
      </div>

      {/* Risk banner */}
      <div style={{
        padding: '18px 24px', borderRadius: 14, marginBottom: 24,
        background: risk.bg, border: `2px solid ${risk.border}`,
        display: 'flex', alignItems: 'center', gap: 16,
      }}>
        <div style={{ fontSize: 36 }}>{risk.icon}</div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: risk.text }}>
            {risk.label} — {data.risk_summary}
          </div>
          <div style={{ fontSize: 13, color: risk.text, opacity: 0.8, marginTop: 4 }}>
            {data.safe_to_deprecate
              ? '✓ No critical blockers found. You can proceed to deprecate after completing the checklist.'
              : '✕ This metric has active dependencies. Deprecating it now would break production artifacts.'}
          </div>
        </div>
        <div style={{
          padding: '8px 18px', borderRadius: 99,
          background: data.safe_to_deprecate ? '#16a34a' : '#dc2626',
          color: '#fff', fontSize: 12, fontWeight: 800, flexShrink: 0,
          textTransform: 'uppercase', letterSpacing: '0.05em',
        }}>
          {data.safe_to_deprecate ? '✓ Safe to Deprecate' : '✕ Blockers Exist'}
        </div>
      </div>

      {/* Stats row */}
      <div style={{ display: 'flex', gap: 12, marginBottom: 24 }}>
        <StatCard value={counts.total}  label="Total References" color="#374151" />
        <StatCard value={counts.high}   label="Critical"         color="#dc2626" />
        <StatCard value={counts.medium} label="Medium Risk"      color="#f97316" />
        <StatCard value={counts.low}    label="Low Risk"         color="#ca8a04" />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: 20, alignItems: 'start' }}>

        {/* Left — artifact list */}
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <h3 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: '#1a1a2e' }}>
              References Found
            </h3>
            {/* Filter pills */}
            <div style={{ display: 'flex', gap: 6 }}>
              {['all', ...typeSet].map(t => {
                const cfg = t === 'all' ? null : ARTIFACT_CONFIG[t]
                const active = filter === t
                return (
                  <button key={t} onClick={() => setFilter(t)} style={{
                    padding: '4px 10px', borderRadius: 20, border: 'none', cursor: 'pointer',
                    fontSize: 11, fontWeight: 700,
                    background: active ? '#1a1a2e' : '#f1f5f9',
                    color: active ? '#fff' : '#6b7280',
                    textTransform: 'capitalize',
                  }}>
                    {cfg ? `${cfg.icon} ${cfg.label}` : '☰ All'}
                  </button>
                )
              })}
            </div>
          </div>

          {displayed.length === 0 ? (
            <div style={{ padding: '32px 24px', textAlign: 'center', borderRadius: 10,
                          background: '#f0fdf4', border: '1px solid #86efac' }}>
              <div style={{ fontSize: 32, marginBottom: 8 }}>✅</div>
              <div style={{ fontWeight: 700, color: '#16a34a' }}>No references in this category</div>
            </div>
          ) : (
            displayed.map((a, i) => <ArtifactRow key={i} artifact={a} />)
          )}
        </div>

        {/* Right — checklist */}
        <Checklist items={data.deprecation_checklist} />
      </div>
    </div>
  )
}
