import { useEffect, useState } from 'react'

const STATUS_COLORS = {
  APPROVED:   { bg: '#e8f5e9', text: '#2e7d32', dot: '#43a047' },
  DRAFT:      { bg: '#fff8e1', text: '#f57f17', dot: '#ffb300' },
  DEPRECATED: { bg: '#fce4ec', text: '#b71c1c', dot: '#e53935' },
  GAP:        { bg: '#fbe9e7', text: '#bf360c', dot: '#ff5722' },
}

function StatusBadge({ label, colorKey }) {
  const c = STATUS_COLORS[colorKey] || STATUS_COLORS.GAP
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 5,
      padding: '3px 10px', borderRadius: 20, fontSize: 12, fontWeight: 600,
      background: c.bg, color: c.text,
    }}>
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: c.dot, display: 'inline-block' }} />
      {label}
    </span>
  )
}

export default function GovernanceDashboard({ onCreateForConcept, onEditDraft, onViewMetric }) {
  const [gaps, setGaps]     = useState(null)
  const [error, setError]   = useState(null)

  useEffect(() => {
    fetch('/api/governance/gaps')
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() })
      .then(setGaps)
      .catch(e => setError(e.message))
  }, [])

  const covered = gaps ? gaps.filter(g => g.has_approved_metric) : []
  const missing = gaps ? gaps.filter(g => !g.has_approved_metric) : []

  return (
    <div>
      {/* ── Header ── */}
      <div style={{ marginBottom: 28 }}>
        <h2 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: '#1a1a2e' }}>
          Governance Gap Dashboard
        </h2>
        <p style={{ margin: '6px 0 0', color: '#666', fontSize: 14 }}>
          Coverage of KPI concepts — every concept should have an APPROVED metric.
        </p>
      </div>

      {/* ── Summary bar ── */}
      {gaps && (
        <div style={{ display: 'flex', gap: 16, marginBottom: 28 }}>
          <SummaryCard value={gaps.length}   label="Total concepts" color="#1a1a2e" />
          <SummaryCard value={covered.length} label="Covered"        color="#2e7d32" />
          <SummaryCard value={missing.length} label="Gaps"           color="#bf360c" />
        </div>
      )}

      {error && (
        <div style={{ padding: '12px 16px', background: '#fce4ec', borderRadius: 8,
                      color: '#b71c1c', marginBottom: 20, fontSize: 14 }}>
          ⚠ Failed to load gaps: {error}
        </div>
      )}

      {!gaps && !error && (
        <div style={{ color: '#999', fontSize: 14 }}>Loading…</div>
      )}

      {/* ── Concept list ── */}
      {gaps && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {gaps.map(g => (
            <ConceptRow
              key={g.concept_uri}
              gap={g}
              onCreateForConcept={onCreateForConcept}
              onEditDraft={onEditDraft}
              onViewMetric={onViewMetric}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function SummaryCard({ value, label, color }) {
  return (
    <div style={{
      flex: 1, padding: '16px 20px', borderRadius: 10,
      background: '#fff', boxShadow: '0 1px 4px rgba(0,0,0,0.08)',
      borderTop: `3px solid ${color}`,
    }}>
      <div style={{ fontSize: 28, fontWeight: 700, color }}>{value}</div>
      <div style={{ fontSize: 13, color: '#666', marginTop: 2 }}>{label}</div>
    </div>
  )
}

function ConceptRow({ gap, onCreateForConcept, onEditDraft, onViewMetric }) {
  // Extract the local concept name from the URI (e.g. "NetRevenue")
  const localName = gap.concept_uri.split('#').pop()

  // Derive the domain from the URI (simple heuristic: last path segment before #)
  const domain = localName.replace(/([A-Z])/g, ' $1').trim().toLowerCase()
    .includes('return') ? 'operations' : 'finance'

  const statusKey   = gap.has_approved_metric ? 'APPROVED' : gap.draft_metric_name ? 'DRAFT' : 'GAP'
  const statusLabel = gap.has_approved_metric
    ? 'APPROVED'
    : gap.draft_metric_name
      ? `DRAFT · ${gap.draft_metric_name}`
      : 'NO METRIC'

  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '14px 20px', borderRadius: 10,
      background: '#fff', boxShadow: '0 1px 4px rgba(0,0,0,0.07)',
      borderLeft: `4px solid ${gap.has_approved_metric ? '#43a047' : '#ff5722'}`,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        {/* tick / cross */}
        <span style={{ fontSize: 18, minWidth: 22 }}>
          {gap.has_approved_metric ? '✓' : '✗'}
        </span>
        <div>
          <span style={{ fontWeight: 600, fontSize: 15, color: '#1a1a2e' }}>
            {gap.concept_label}
          </span>
          <span style={{ fontSize: 12, color: '#999', marginLeft: 8 }}>
            ({domain})
          </span>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        {/* Status badge */}
        {gap.has_approved_metric && gap.metric_name ? (
          <StatusBadge label={`APPROVED · ${gap.metric_name}`} colorKey="APPROVED" />
        ) : (
          <StatusBadge label={statusLabel} colorKey="GAP" />
        )}

        {/* Action buttons */}
        {gap.has_approved_metric && gap.metric_name && (
          <button
            onClick={() => onViewMetric(gap.metric_name)}
            style={{
              padding: '5px 12px', borderRadius: 6, fontSize: 12, fontWeight: 600,
              background: '#e8f0fe', color: '#1a73e8',
              border: '1px solid #c5d8fa', cursor: 'pointer',
            }}
          >
            View metric →
          </button>
        )}

        {!gap.has_approved_metric && gap.draft_metric_name && (
          <button
            onClick={() => onEditDraft(gap.draft_metric_name)}
            style={{
              padding: '5px 12px', borderRadius: 6, fontSize: 12, fontWeight: 600,
              background: '#fff8e1', color: '#f57f17',
              border: '1px solid #ffe082', cursor: 'pointer',
            }}
          >
            Edit metric →
          </button>
        )}

        {!gap.has_approved_metric && !gap.draft_metric_name && (
          <button
            onClick={() => onCreateForConcept(gap.concept_uri, gap.concept_label)}
            style={{
              padding: '5px 12px', borderRadius: 6, fontSize: 12, fontWeight: 600,
              background: '#fff3e0', color: '#e65100',
              border: '1px solid #ffcc80', cursor: 'pointer',
            }}
          >
            Assign owner →
          </button>
        )}
      </div>
    </div>
  )
}
