import { useEffect, useState } from 'react'

const STATUS_STYLE = {
  APPROVED:   { background: '#d1fae5', color: '#065f46', border: '1px solid #6ee7b7' },
  DRAFT:      { background: '#fef9c3', color: '#854d0e', border: '1px solid #fde047' },
  DEPRECATED: { background: '#f3f4f6', color: '#6b7280', border: '1px solid #d1d5db' },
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

export default function MetricDetail({ name, onBack, onEdit }) {
  const [metric, setMetric] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    setLoading(true)
    fetch(`/api/metrics/${name}`)
      .then(r => r.ok ? r.json() : Promise.reject(r.statusText))
      .then(data => { setMetric(data); setLoading(false) })
      .catch(err => { setError(String(err)); setLoading(false) })
  }, [name])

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
          {onEdit && (
            <button onClick={() => onEdit(metric)} style={{
              padding: '7px 14px', borderRadius: 8, border: '1px solid #d1d5db',
              background: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500, color: '#374151',
            }}>
              ✏️ Edit
            </button>
          )}
        </div>
      </div>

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
    </div>
  )
}
