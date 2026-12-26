import { useEffect, useState } from 'react'

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────
const inp = (err) => ({
  width: '100%', padding: '9px 12px', borderRadius: 7, fontSize: 13,
  border: `1px solid ${err ? '#fca5a5' : '#d1d5db'}`,
  outline: 'none', background: err ? '#fff5f5' : '#fff', boxSizing: 'border-box',
})

function Field({ label, required, error, hint, children }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <label style={{ display: 'block', fontSize: 11, fontWeight: 700,
                      textTransform: 'uppercase', letterSpacing: '0.06em',
                      color: error ? '#dc2626' : '#6b7280', marginBottom: 5 }}>
        {label}{required && <span style={{ color: '#dc2626' }}> *</span>}
      </label>
      {children}
      {hint  && !error && <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 3 }}>{hint}</p>}
      {error && <p style={{ fontSize: 11, color: '#dc2626',  marginTop: 3 }}>{error}</p>}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Action modal (approve / reject)
// ─────────────────────────────────────────────────────────────────────────────
function ActionModal({ metric, action, onClose, onDone }) {
  const [steward, setSteward] = useState('')
  const [reason,  setReason]  = useState('')
  const [errors,  setErrors]  = useState({})
  const [saving,  setSaving]  = useState(false)
  const [serverError, setServerError] = useState(null)

  const isApprove = action === 'approve'

  const submit = async () => {
    const e = {}
    if (!steward.trim()) e.steward = 'Required'
    if (!reason.trim())  e.reason  = isApprove ? 'Required' : 'A rejection reason is mandatory'
    setErrors(e)
    if (Object.keys(e).length) return

    setSaving(true)
    setServerError(null)
    try {
      const resp = await fetch(`/api/metrics/${metric.name}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ steward, reason }),
      })
      const data = await resp.json()
      if (!resp.ok) { setServerError(data.detail ?? 'Action failed'); setSaving(false); return }
      onDone()
    } catch (err) {
      setServerError(String(err))
      setSaving(false)
    }
  }

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000,
    }}
      onClick={e => e.target === e.currentTarget && onClose()}
    >
      <div style={{
        background: '#fff', borderRadius: 14, padding: 28, width: 440,
        boxShadow: '0 20px 60px rgba(0,0,0,0.25)',
        borderTop: `4px solid ${isApprove ? '#16a34a' : '#dc2626'}`,
      }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 20 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
              {isApprove ? '✓ Approve Metric' : '✕ Reject Metric'}
            </h3>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: '#6b7280' }}>
              <strong>{metric.label}</strong> ({metric.name})
            </p>
          </div>
          <button onClick={onClose} style={{ background: 'none', border: 'none',
            cursor: 'pointer', color: '#9ca3af', fontSize: 20, padding: 0 }}>✕</button>
        </div>

        {/* Formula summary strip */}
        {metric._detail && (
          <div style={{ padding: '10px 14px', borderRadius: 8, marginBottom: 12,
                        background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 12 }}>
            <strong style={{ color: '#6b7280' }}>Formula: </strong>
            {metric._detail.type === 'SIMPLE' && metric._detail.measure ? (
              <span style={{ fontFamily: 'monospace', color: '#1a1a2e' }}>
                {metric._detail.measure.aggregation}({metric._detail.measure.expression})
                {' '}FROM {metric._detail.measure.entity}
                {metric._detail.measure.filter_dimension && (
                  <span style={{ color: '#6b7280' }}>
                    {' '}WHERE {metric._detail.measure.filter_dimension} IN [{metric._detail.measure.filter_values?.join(', ')}]
                  </span>
                )}
              </span>
            ) : metric._detail.type === 'RATIO' ? (
              <span style={{ fontFamily: 'monospace', color: '#1a1a2e' }}>
                {metric._detail.numerator?.name} ÷ {metric._detail.denominator?.name}
              </span>
            ) : <span style={{ color: '#9ca3af' }}>Expand card to view formula</span>}
          </div>
        )}

        {/* Info box */}
        <div style={{
          padding: '10px 14px', borderRadius: 8, marginBottom: 18, fontSize: 13,
          background: isApprove ? '#f0fdf4' : '#fef2f2',
          border: `1px solid ${isApprove ? '#86efac' : '#fca5a5'}`,
          color: isApprove ? '#15803d' : '#dc2626',
        }}>
          {isApprove
            ? '✓ Approving will certify this metric for production use. A changelog entry and git commit will be recorded.'
            : '⚠ Rejecting returns this metric to DRAFT. The reason is stored in the changelog and git history.'
          }
        </div>

        <Field label="Your name / email (steward)" required error={errors.steward}>
          <input value={steward} onChange={e => setSteward(e.target.value)}
            style={inp(errors.steward)} placeholder="data.steward@company.com" />
        </Field>

        <Field label={isApprove ? 'Approval rationale' : 'Rejection reason'} required error={errors.reason}
          hint={!isApprove ? 'Be specific — this helps the owner fix the metric' : undefined}>
          <textarea value={reason} onChange={e => setReason(e.target.value)}
            rows={3} style={{ ...inp(errors.reason), resize: 'vertical', fontFamily: 'inherit' }}
            placeholder={isApprove
              ? 'Validated with finance team, SQL confirmed against DWH…'
              : 'Measure expression is incorrect, missing filter for cancelled orders…'
            } />
        </Field>

        {serverError && (
          <div style={{ padding: '10px 14px', borderRadius: 7, background: '#fef2f2',
                        border: '1px solid #fca5a5', color: '#dc2626', fontSize: 13, marginBottom: 14 }}>
            {serverError}
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={{
            padding: '9px 20px', borderRadius: 8, border: '1px solid #d1d5db',
            background: '#fff', cursor: 'pointer', fontSize: 13, color: '#374151',
          }}>
            Cancel
          </button>
          <button onClick={submit} disabled={saving} style={{
            padding: '9px 24px', borderRadius: 8, border: 'none',
            background: saving ? '#9ca3af' : isApprove ? '#16a34a' : '#dc2626',
            color: '#fff', cursor: saving ? 'wait' : 'pointer',
            fontSize: 13, fontWeight: 700,
          }}>
            {saving ? 'Saving…' : isApprove ? '✓ Approve' : '✕ Reject'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Formula display helpers
// ─────────────────────────────────────────────────────────────────────────────
function SectionLabel({ children }) {
  return (
    <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
                  letterSpacing: '0.07em', color: '#9ca3af', marginBottom: 6, marginTop: 14 }}>
      {children}
    </div>
  )
}

function MeasureBox({ measure, accent = '#f8fafc', border = '#e2e8f0' }) {
  if (!measure) return null
  const rows = [
    ['Measure name', measure.name],
    ['Entity (table)', measure.entity],
    ['Aggregation', measure.aggregation],
    ['Expression / column', measure.expression],
    measure.filter_dimension && ['Filter dimension', measure.filter_dimension],
    measure.filter_values?.length && ['Filter values', measure.filter_values.join(', ')],
  ].filter(Boolean)
  return (
    <div style={{ background: accent, border: `1px solid ${border}`,
                  borderRadius: 8, overflow: 'hidden', marginBottom: 4 }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} style={{ borderBottom: `1px solid ${border}` }}>
              <td style={{ padding: '5px 10px', fontWeight: 600, color: '#6b7280',
                           background: 'rgba(0,0,0,0.02)', width: '40%', whiteSpace: 'nowrap' }}>{k}</td>
              <td style={{ padding: '5px 10px', color: '#1a1a2e', fontFamily: 'monospace' }}>{v ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Queue item card
// ─────────────────────────────────────────────────────────────────────────────
function QueueCard({ metric, onAction, onViewDetail }) {
  const [expanded, setExpanded] = useState(false)
  const [detail, setDetail] = useState(null)

  useEffect(() => {
    if (expanded && !detail) {
      fetch(`/api/metrics/${metric.name}`)
        .then(r => r.json()).then(setDetail).catch(() => {})
    }
  }, [expanded])

  return (
    <div style={{
      background: '#fff', borderRadius: 12,
      boxShadow: '0 1px 6px rgba(0,0,0,0.08)',
      border: '1px solid #e5e7eb',
      overflow: 'hidden',
    }}>
      {/* Main row */}
      <div style={{ display: 'flex', alignItems: 'center', padding: '16px 20px', gap: 16 }}>
        {/* Pending indicator */}
        <div style={{
          width: 44, height: 44, borderRadius: '50%', flexShrink: 0,
          background: '#fff7ed', border: '2px solid #fb923c',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 18,
        }}>
          ⏳
        </div>

        {/* Info */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 700, fontSize: 15, color: '#1a1a2e' }}>{metric.label}</span>
            <code style={{ fontSize: 12, background: '#f3f4f6', padding: '1px 7px',
                           borderRadius: 4, color: '#6b7280' }}>{metric.name}</code>
            <span style={{ fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 20,
                           background: '#fff7ed', color: '#c2410c', border: '1px solid #fed7aa' }}>
              PENDING REVIEW
            </span>
          </div>
          <div style={{ fontSize: 12, color: '#6b7280', marginTop: 4, display: 'flex', gap: 16 }}>
            <span>👤 Owner: <strong style={{ color: '#374151' }}>{metric.owner}</strong></span>
            <span>📊 Type: <strong style={{ color: '#374151' }}>{metric.type}</strong></span>
            {metric.version && <span>🔖 v{metric.version}</span>}
          </div>
        </div>

        {/* Actions */}
        <div style={{ display: 'flex', gap: 8, flexShrink: 0, alignItems: 'center' }}>
          <button onClick={() => setExpanded(e => !e)} style={{
            padding: '6px 12px', borderRadius: 7, border: '1px solid #e5e7eb',
            background: '#f9fafb', color: '#374151', cursor: 'pointer', fontSize: 12, fontWeight: 600,
          }}>
            {expanded ? '▲ Less' : '▼ Details'}
          </button>
          <button onClick={() => onAction({ ...metric, _detail: detail }, 'reject')} style={{
            padding: '7px 14px', borderRadius: 7, border: '1px solid #fca5a5',
            background: '#fef2f2', color: '#dc2626', cursor: 'pointer', fontSize: 12, fontWeight: 700,
          }}>
            ✕ Reject
          </button>
          <button onClick={() => onAction({ ...metric, _detail: detail }, 'approve')} style={{
            padding: '7px 14px', borderRadius: 7, border: 'none',
            background: '#16a34a', color: '#fff', cursor: 'pointer', fontSize: 12, fontWeight: 700,
            boxShadow: '0 2px 6px rgba(22,163,74,0.35)',
          }}>
            ✓ Approve
          </button>
        </div>
      </div>

      {/* Expanded detail */}
      {expanded && (
        <div style={{ borderTop: '1px solid #f1f5f9', padding: '20px', background: '#fafafa' }}>
          {detail ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>

              {/* LEFT — Definition & concept */}
              <div>
                <SectionLabel>📋 Description</SectionLabel>
                <p style={{ margin: '0 0 14px', fontSize: 13, color: '#374151', lineHeight: 1.5 }}>
                  {detail.description || <em style={{ color: '#9ca3af' }}>No description</em>}
                </p>

                {detail.concept_definition && (
                  <>
                    <SectionLabel>🏷 Ontology definition</SectionLabel>
                    <p style={{ margin: '0 0 14px', fontSize: 13, color: '#6b7280', fontStyle: 'italic', lineHeight: 1.5 }}>
                      "{detail.concept_definition}"
                    </p>
                  </>
                )}

                <SectionLabel>🔗 Concept URI</SectionLabel>
                <code style={{ fontSize: 12, background: '#eff6ff', color: '#1d4ed8',
                               padding: '3px 8px', borderRadius: 4 }}>{metric.concept}</code>
              </div>

              {/* RIGHT — Formula */}
              <div>
                {/* SIMPLE */}
                {detail.type === 'SIMPLE' && detail.measure && (
                  <>
                    <SectionLabel>⚙️ Formula (SIMPLE)</SectionLabel>
                    <MeasureBox measure={detail.measure} />
                  </>
                )}

                {/* RATIO */}
                {detail.type === 'RATIO' && (
                  <>
                    <SectionLabel>⚙️ Formula (RATIO = Numerator ÷ Denominator)</SectionLabel>
                    {detail.numerator && (
                      <div style={{ marginBottom: 10 }}>
                        <div style={{ fontSize: 10, fontWeight: 700, color: '#16a34a',
                                      textTransform: 'uppercase', marginBottom: 4 }}>Numerator</div>
                        <MeasureBox measure={detail.numerator} accent="#f0fdf4" border="#86efac" />
                      </div>
                    )}
                    {detail.denominator && (
                      <div>
                        <div style={{ fontSize: 10, fontWeight: 700, color: '#dc2626',
                                      textTransform: 'uppercase', marginBottom: 4 }}>Denominator</div>
                        <MeasureBox measure={detail.denominator} accent="#fef2f2" border="#fca5a5" />
                      </div>
                    )}
                  </>
                )}

                {/* Changelog */}
                {detail.changelog?.length > 0 && (
                  <>
                    <SectionLabel>📜 Submission history</SectionLabel>
                    {detail.changelog.slice(-3).reverse().map((c, i) => (
                      <div key={i} style={{
                        fontSize: 12, color: '#374151', marginBottom: 6,
                        padding: '6px 10px', borderRadius: 6,
                        background: '#fff', border: '1px solid #e5e7eb',
                      }}>
                        <span style={{ color: '#9ca3af', fontSize: 11 }}>{c.date} · {c.author}</span>
                        <div style={{ marginTop: 2 }}>{c.change}</div>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>
          ) : (
            <div style={{ color: '#9ca3af', fontSize: 13, padding: 8 }}>Loading details…</div>
          )}
        </div>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Main component
// ─────────────────────────────────────────────────────────────────────────────
export default function ApprovalQueue({ onViewMetric }) {
  const [queue,  setQueue]  = useState(null)
  const [error,  setError]  = useState(null)
  const [modal,  setModal]  = useState(null)   // { metric, action }

  const load = () => {
    fetch('/api/approval-queue')
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() })
      .then(data => { setQueue(data); setError(null) })
      .catch(e => setError(e.message))
  }

  useEffect(() => { load() }, [])

  const handleDone = () => {
    setModal(null)
    load()
  }

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: '#1a1a2e' }}>
            Approval Queue
            {queue?.length > 0 && (
              <span style={{
                marginLeft: 10, padding: '2px 10px', borderRadius: 20, fontSize: 13,
                background: '#fff7ed', color: '#c2410c', border: '1px solid #fed7aa', fontWeight: 700,
              }}>
                {queue.length} pending
              </span>
            )}
          </h2>
          <p style={{ margin: '5px 0 0', color: '#6b7280', fontSize: 14 }}>
            Metrics submitted for certification. Review, approve, or reject with a reason.
          </p>
        </div>
        <button onClick={load} style={{
          padding: '7px 14px', borderRadius: 7, border: '1px solid #d1d5db',
          background: '#fff', cursor: 'pointer', fontSize: 12, fontWeight: 600, color: '#374151',
        }}>
          ↻ Refresh
        </button>
      </div>

      {/* How it works info */}
      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 24,
      }}>
        {[
          { icon: '📝', label: 'Owner drafts',   desc: 'Metric is created as DRAFT', color: '#f1f5f9' },
          { icon: '📤', label: 'Submit',          desc: 'Owner clicks "Submit for Review"', color: '#fff7ed' },
          { icon: '🔍', label: 'Steward reviews', desc: 'You inspect & approve or reject', color: '#fdf4ff' },
          { icon: '✅', label: 'Certified',       desc: 'Metric becomes APPROVED in prod', color: '#f0fdf4' },
        ].map((s, i) => (
          <div key={i} style={{ padding: '12px 14px', borderRadius: 10, background: s.color, textAlign: 'center' }}>
            <div style={{ fontSize: 22, marginBottom: 4 }}>{s.icon}</div>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#374151' }}>{s.label}</div>
            <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2 }}>{s.desc}</div>
          </div>
        ))}
      </div>

      {error && (
        <div style={{ padding: '12px 16px', borderRadius: 8, background: '#fef2f2',
                      border: '1px solid #fca5a5', color: '#dc2626', fontSize: 13, marginBottom: 16 }}>
          ⚠ {error}
        </div>
      )}

      {/* Empty queue */}
      {queue?.length === 0 && (
        <div style={{ background: '#fff', borderRadius: 12, padding: '48px 32px', textAlign: 'center',
                      boxShadow: '0 1px 6px rgba(0,0,0,0.07)' }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>✅</div>
          <h3 style={{ fontSize: 16, fontWeight: 700, color: '#374151', margin: '0 0 8px' }}>
            All clear — nothing pending review
          </h3>
          <p style={{ color: '#9ca3af', fontSize: 13 }}>
            When a metric owner submits a metric for review, it will appear here.
          </p>
        </div>
      )}

      {/* Queue cards */}
      {queue?.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {queue.map(m => (
            <QueueCard
              key={m.name}
              metric={m}
              onAction={(metric, action) => setModal({ metric, action })}
              onViewDetail={onViewMetric}
            />
          ))}
        </div>
      )}

      {/* Modal */}
      {modal && (
        <ActionModal
          metric={modal.metric}
          action={modal.action}
          onClose={() => setModal(null)}
          onDone={handleDone}
        />
      )}
    </div>
  )
}
