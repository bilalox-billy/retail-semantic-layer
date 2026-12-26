import { useEffect, useState, useRef } from 'react'
import { apiFetch, hasRole } from '../api.js'

const STATUS_STYLE = {
  APPROVED:       { background: '#d1fae5', color: '#065f46', border: '1px solid #6ee7b7' },
  PENDING_REVIEW: { background: '#fff7ed', color: '#c2410c', border: '1px solid #fb923c' },
  DRAFT:          { background: '#fef9c3', color: '#854d0e', border: '1px solid #fde047' },
  DEPRECATED:     { background: '#f3f4f6', color: '#6b7280', border: '1px solid #d1d5db' },
}

function StatusBadge({ status }) {
  const style = STATUS_STYLE[status] ?? STATUS_STYLE.DEPRECATED
  return (
    <span style={{
      ...style,
      padding: '3px 12px',
      borderRadius: 99,
      fontSize: 13,
      fontWeight: 600,
      display: 'inline-block',
    }}>
      {status}
    </span>
  )
}

function Field({ label, children }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 4 }}>
        {label}
      </div>
      <div style={{ fontSize: 14, color: '#1a1a2e' }}>{children}</div>
    </div>
  )
}

const ACTION_COLORS = {
  'created':       '#16a34a',
  'approved':      '#1d4ed8',
  'deprecated':    '#6b7280',
  'set draft':     '#d97706',
  'status changed':'#7c3aed',
  'edited':        '#0369a1',
  'measure added': '#0891b2',
  'concept added': '#7c3aed',
}

function relTime(dateStr) {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins  = Math.floor(diff / 60000)
  const hours = Math.floor(mins / 60)
  const days  = Math.floor(hours / 24)
  if (mins  < 1)  return 'just now'
  if (mins  < 60) return `${mins}m ago`
  if (hours < 24) return `${hours}h ago`
  if (days  < 7)  return `${days}d ago`
  return new Date(dateStr).toLocaleDateString()
}

function Avatar({ name, size = 28 }) {
  const initials = (name || '?').split(/[@.\s]/).filter(Boolean).slice(0, 2)
    .map(s => s[0].toUpperCase()).join('')
  const hue = [...(name || '')].reduce((n, c) => n + c.charCodeAt(0), 0) % 360
  return (
    <div style={{
      width: size, height: size, borderRadius: '50%', flexShrink: 0,
      background: `hsl(${hue},55%,45%)`, color: '#fff',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: size * 0.36, fontWeight: 700,
    }}>{initials}</div>
  )
}

export default function MetricDetail({ name, onBack, onEdit, onGoApprovals, onLineage, onImpact, user }) {
  const [metric,   setMetric]   = useState(null)
  const [history,  setHistory]  = useState(null)
  const [loading,  setLoading]  = useState(true)
  const [error,    setError]    = useState(null)
  const [submitOpen,    setSubmitOpen]    = useState(false)
  const [submitData,    setSubmitData]    = useState({ author: '', reason: '' })
  const [submitError,   setSubmitError]   = useState(null)
  const [submitting,    setSubmitting]    = useState(false)
  const [submitSuccess, setSubmitSuccess] = useState(false)

  useEffect(() => {
    setLoading(true)
    Promise.all([
      fetch(`/api/metrics/${name}`).then(r => r.ok ? r.json() : Promise.reject(r.statusText)),
      fetch(`/api/metrics/${name}/history?n=20`).then(r => r.ok ? r.json() : []),
    ])
      .then(([data, hist]) => { setMetric(data); setHistory(hist); setLoading(false) })
      .catch(err => { setError(String(err)); setLoading(false) })
  }, [name])

  const handleSubmitForReview = async () => {
    if (!submitData.author.trim() || !submitData.reason.trim()) {
      setSubmitError('Both fields are required.')
      return
    }
    setSubmitting(true); setSubmitError(null)
    try {
      const resp = await apiFetch(`/api/metrics/${name}/submit`, {
        method: 'POST',
        body: JSON.stringify(submitData),
      })
      const data = await resp.json()
      if (!resp.ok) { setSubmitError(data.detail ?? 'Submit failed'); setSubmitting(false); return }
      setSubmitSuccess(true)
      setSubmitOpen(false)
      // Reload metric to reflect new status
      fetch(`/api/metrics/${name}`).then(r => r.json()).then(setMetric)
    } catch (e) { setSubmitError(String(e)); setSubmitting(false) }
  }

  if (loading) return <p style={{ padding: 32, color: '#6b7280' }}>Loading…</p>
  if (error)   return <p style={{ padding: 32, color: '#dc2626' }}>Error: {error}</p>
  if (!metric) return null

  const shortConcept = metric.concept?.split('#').pop() ?? metric.concept

  return (
    <div>
      {/* Back button */}
      <button
        onClick={onBack}
        style={{
          marginBottom: 20,
          background: 'none',
          border: 'none',
          cursor: 'pointer',
          color: '#6b7280',
          fontSize: 13,
          padding: 0,
          display: 'flex',
          alignItems: 'center',
          gap: 4,
        }}
      >
        ← Back to registry
      </button>

      {/* Title row */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 24 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
            <h1 style={{ fontSize: 24, fontWeight: 700 }}>{metric.label}</h1>
            <StatusBadge status={metric.status} />
          </div>
          <code style={{ fontSize: 13, color: '#6b7280', background: '#f3f4f6', padding: '2px 8px', borderRadius: 4 }}>
            {metric.name}
          </code>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ fontSize: 12, color: '#9ca3af', textAlign: 'right' }}>
            <div>version <strong style={{ color: '#374151' }}>v{metric.version}</strong></div>
            <div style={{ marginTop: 2 }}>owned by <strong style={{ color: '#374151' }}>{metric.owner}</strong></div>
          </div>
          {metric.status === 'DRAFT' && hasRole(user, 'metric_owner', 'data_steward', 'admin') && (
            <button onClick={() => setSubmitOpen(o => !o)} style={{
              padding: '7px 16px', borderRadius: 8, border: 'none',
              background: submitOpen ? '#fff7ed' : '#f97316',
              color: submitOpen ? '#c2410c' : '#fff',
              cursor: 'pointer', fontSize: 13, fontWeight: 700,
              boxShadow: submitOpen ? 'none' : '0 2px 6px rgba(249,115,22,0.4)',
            }}>
              📤 Submit for Review
            </button>
          )}
          {metric.status === 'PENDING_REVIEW' && (
            <span style={{ fontSize: 12, color: '#c2410c', fontWeight: 600,
                           padding: '6px 12px', borderRadius: 8,
                           background: '#fff7ed', border: '1px solid #fed7aa' }}>
              ⏳ Awaiting steward review
            </span>
          )}
          <button onClick={() => onLineage?.(name)} style={{
            padding: '7px 14px', borderRadius: 8, border: '1px solid #c4b5fd',
            background: '#f5f3ff', cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#5b21b6',
          }}>
            🔗 Lineage
          </button>
          <button onClick={() => onImpact?.(name)} style={{
            padding: '7px 14px', borderRadius: 8, border: '1px solid #fed7aa',
            background: '#fff7ed', cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#c2410c',
          }}>
            ⚠️ Impact
          </button>
          {onEdit && hasRole(user, 'metric_owner', 'data_steward', 'admin') && (
            <button onClick={() => onEdit(metric)} style={{
              padding: '7px 14px', borderRadius: 8, border: '1px solid #d1d5db',
              background: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500, color: '#374151',
            }}>
              ✏️ Edit
            </button>
          )}
        </div>
      </div>

      {/* Submit success banner */}
      {submitSuccess && (
        <div style={{ marginBottom: 16, padding: '12px 16px', borderRadius: 10,
                      background: '#fff7ed', border: '1px solid #fed7aa',
                      color: '#c2410c', fontSize: 13, display: 'flex', gap: 10, alignItems: 'center' }}>
          <span style={{ fontSize: 18 }}>📤</span>
          <div>
            <strong>Submitted for review!</strong>
            <div style={{ marginTop: 2 }}>
              This metric is now in the data steward's approval queue.
            </div>
          </div>
        </div>
      )}

      {/* Submit for review inline form */}
      {submitOpen && metric.status === 'DRAFT' && (
        <div style={{
          marginBottom: 20, padding: 20, borderRadius: 12,
          background: '#fff7ed', border: '2px solid #fb923c',
        }}>
          <h3 style={{ margin: '0 0 12px', fontSize: 14, fontWeight: 700, color: '#c2410c' }}>
            📤 Submit for Review
          </h3>
          <p style={{ margin: '0 0 14px', fontSize: 13, color: '#92400e' }}>
            This will move the metric to <strong>PENDING_REVIEW</strong> and notify the data steward queue.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700,
                              textTransform: 'uppercase', color: '#92400e', marginBottom: 4 }}>
                Your name / email *
              </label>
              <input value={submitData.author}
                onChange={e => setSubmitData(d => ({ ...d, author: e.target.value }))}
                style={{ width: '100%', padding: '8px 12px', borderRadius: 7,
                         border: '1px solid #fed7aa', fontSize: 13, outline: 'none',
                         background: '#fff', boxSizing: 'border-box' }}
                placeholder="owner@company.com" />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700,
                              textTransform: 'uppercase', color: '#92400e', marginBottom: 4 }}>
                Why is it ready? *
              </label>
              <input value={submitData.reason}
                onChange={e => setSubmitData(d => ({ ...d, reason: e.target.value }))}
                style={{ width: '100%', padding: '8px 12px', borderRadius: 7,
                         border: '1px solid #fed7aa', fontSize: 13, outline: 'none',
                         background: '#fff', boxSizing: 'border-box' }}
                placeholder="SQL validated against DWH, reviewed with finance" />
            </div>
          </div>
          {submitError && (
            <p style={{ fontSize: 12, color: '#dc2626', marginTop: 8 }}>⚠ {submitError}</p>
          )}
          <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
            <button onClick={() => setSubmitOpen(false)} style={{
              padding: '8px 18px', borderRadius: 7, border: '1px solid #fed7aa',
              background: '#fff', cursor: 'pointer', fontSize: 13, color: '#92400e',
            }}>Cancel</button>
            <button onClick={handleSubmitForReview} disabled={submitting} style={{
              padding: '8px 20px', borderRadius: 7, border: 'none',
              background: submitting ? '#9ca3af' : '#f97316',
              color: '#fff', cursor: submitting ? 'wait' : 'pointer',
              fontSize: 13, fontWeight: 700,
            }}>
              {submitting ? 'Submitting…' : '📤 Submit'}
            </button>
          </div>
        </div>
      )}

      {/* Two-column layout */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>

        {/* Left card — business meaning */}
        <div style={{ background: '#fff', borderRadius: 12, padding: 24, boxShadow: '0 1px 4px rgba(0,0,0,0.07)' }}>
          <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 16, color: '#374151' }}>Business Meaning</h2>

          <Field label="Description">{metric.description}</Field>

          {metric.concept_definition && (
            <Field label="Ontology Definition">
              <span style={{ fontStyle: 'italic', color: '#4b5563' }}>{metric.concept_definition}</span>
            </Field>
          )}

          <Field label="Concept">
            <code style={{ background: '#eff6ff', color: '#1d4ed8', padding: '2px 8px', borderRadius: 4, fontSize: 13 }}>
              {shortConcept}
            </code>
          </Field>

          {metric.unit && <Field label="Unit">{metric.unit}</Field>}

          {metric.synonyms?.length > 0 && (
            <Field label="Synonyms">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {metric.synonyms.map(s => (
                  <span key={s} style={{
                    background: '#f3f4f6', color: '#374151',
                    padding: '2px 9px', borderRadius: 99, fontSize: 12,
                  }}>{s}</span>
                ))}
              </div>
            </Field>
          )}
        </div>

        {/* Right card — technical details */}
        <div style={{ background: '#fff', borderRadius: 12, padding: 24, boxShadow: '0 1px 4px rgba(0,0,0,0.07)' }}>
          <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 16, color: '#374151' }}>Technical Details</h2>

          <Field label="Type">
            <span style={{
              background: metric.type === 'RATIO' ? '#ede9fe' : '#dbeafe',
              color: metric.type === 'RATIO' ? '#5b21b6' : '#1e40af',
              padding: '2px 10px', borderRadius: 99, fontSize: 12, fontWeight: 600,
            }}>
              {metric.type}
            </span>
          </Field>

          <Field label="Status">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <StatusBadge status={metric.status} />
            </div>
          </Field>

          <Field label="Owner">{metric.owner}</Field>

          <Field label="Version">
            <code style={{ fontFamily: 'monospace', fontSize: 13 }}>v{metric.version}</code>
          </Field>

          {metric.aliases?.length > 0 && (
            <Field label="API Aliases">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {metric.aliases.map(a => (
                  <code key={a} style={{
                    background: '#f3f4f6', color: '#374151',
                    padding: '2px 8px', borderRadius: 4, fontSize: 12,
                  }}>{a}</code>
                ))}
              </div>
            </Field>
          )}
        </div>
      </div>

      {/* ── Change history ── */}
      {history && history.length > 0 && (
        <div style={{
          marginTop: 24, background: '#fff', borderRadius: 12, padding: 24,
          boxShadow: '0 1px 4px rgba(0,0,0,0.07)',
        }}>
          <h2 style={{ fontSize: 15, fontWeight: 600, color: '#374151', marginBottom: 18 }}>
            Change History
            <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 400, color: '#9ca3af' }}>
              ({history.length} commits)
            </span>
          </h2>

          <div style={{ position: 'relative' }}>
            {/* Vertical line */}
            <div style={{
              position: 'absolute', left: 13, top: 0, bottom: 0,
              width: 2, background: '#e5e7eb',
            }} />

            <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
              {history.map((h, i) => {
                // Parse action from subject
                let action = 'edited'
                if (h.message?.includes('add ') && h.message?.startsWith('metric:')) action = 'created'
                else if (h.message?.includes('APPROVED')) action = 'approved'
                else if (h.message?.includes('DEPRECATED')) action = 'deprecated'
                else if (h.message?.includes('DRAFT')) action = 'set draft'
                else if (h.message?.includes('status ->')) action = 'status changed'
                else if (h.message?.includes('updated:')) action = 'edited'

                const color = ACTION_COLORS[action] || '#6b7280'

                return (
                  <div key={h.sha + i} style={{
                    display: 'flex', gap: 14, paddingBottom: 16, position: 'relative',
                  }}>
                    {/* Dot */}
                    <div style={{
                      width: 28, height: 28, borderRadius: '50%', flexShrink: 0,
                      background: '#fff', border: `2px solid ${color}`,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      zIndex: 1, fontSize: 11, color, fontWeight: 700,
                    }}>
                      {action === 'created' ? '✦' : action === 'approved' ? '✓' : action === 'edited' ? '✎' : '↺'}
                    </div>

                    {/* Content */}
                    <div style={{ flex: 1, paddingTop: 2 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{
                          fontSize: 11, fontWeight: 700, padding: '1px 8px', borderRadius: 20,
                          background: `${color}18`, color, border: `1px solid ${color}40`,
                        }}>
                          {action}
                        </span>
                        <code style={{ fontSize: 11, color: '#9ca3af', background: '#f3f4f6',
                                       padding: '1px 6px', borderRadius: 4 }}>
                          {h.sha?.slice(0, 8)}
                        </code>
                      </div>
                      <div style={{ fontSize: 13, color: '#374151', marginTop: 4 }}>
                        {h.message}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 5 }}>
                        <Avatar name={h.author} size={20} />
                        <span style={{ fontSize: 12, color: '#6b7280' }}>
                          <strong style={{ color: '#374151' }}>{h.author}</strong>
                          {' · '}{relTime(h.date)}
                        </span>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
