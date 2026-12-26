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
      padding: '2px 10px',
      borderRadius: 99,
      fontSize: 12,
      fontWeight: 600,
      letterSpacing: '0.03em',
      display: 'inline-block',
    }}>
      {status}
    </span>
  )
}

function SortIcon({ dir }) {
  if (!dir) return <span style={{ opacity: 0.25 }}> ⇅</span>
  return <span style={{ opacity: 0.8 }}>{dir === 'asc' ? ' ↑' : ' ↓'}</span>
}

export default function MetricRegistry({ onSelect, onLineage, user }) {
  const [metrics, setMetrics]   = useState([])
  const [loading, setLoading]   = useState(true)
  const [error, setError]       = useState(null)
  const [filter, setFilter]     = useState('ALL')   // ALL | APPROVED | DRAFT | DEPRECATED
  const [search, setSearch]     = useState('')
  const [sort, setSort]         = useState({ col: 'name', dir: 'asc' })

  useEffect(() => {
    fetch('/api/metrics')
      .then(r => r.ok ? r.json() : Promise.reject(r.statusText))
      .then(data => { setMetrics(data); setLoading(false) })
      .catch(err => { setError(String(err)); setLoading(false) })
  }, [])

  if (loading) return <p style={{ padding: 32, color: '#6b7280' }}>Loading metrics…</p>
  if (error)   return <p style={{ padding: 32, color: '#dc2626' }}>Error: {error}</p>

  // ── Filter ──────────────────────────────────────────────────────────────
  const filtered = metrics.filter(m => {
    const matchStatus = filter === 'ALL' || m.status === filter
    const q = search.toLowerCase()
    const matchSearch = !q || m.name.includes(q) || m.label.toLowerCase().includes(q) || m.owner.toLowerCase().includes(q)
    return matchStatus && matchSearch
  })

  // ── Sort ─────────────────────────────────────────────────────────────────
  const sorted = [...filtered].sort((a, b) => {
    const av = (a[sort.col] ?? '').toString().toLowerCase()
    const bv = (b[sort.col] ?? '').toString().toLowerCase()
    return sort.dir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av)
  })

  const toggleSort = col => setSort(s =>
    s.col === col ? { col, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' }
  )

  const counts = {
    ALL: metrics.length,
    APPROVED: metrics.filter(m => m.status === 'APPROVED').length,
    DRAFT:    metrics.filter(m => m.status === 'DRAFT').length,
    DEPRECATED: metrics.filter(m => m.status === 'DEPRECATED').length,
  }

  return (
    <div>
      {/* ── Header row ──────────────────────────────────────────────────── */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700 }}>Metric Registry</h1>
          <p style={{ color: '#6b7280', fontSize: 13, marginTop: 2 }}>
            {metrics.length} certified metrics · API at <code style={{ background: '#e5e7eb', padding: '1px 6px', borderRadius: 4 }}>/api/metrics</code>
          </p>
        </div>

        {/* Search */}
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Search name, label, owner…"
          style={{
            padding: '8px 14px',
            borderRadius: 8,
            border: '1px solid #d1d5db',
            fontSize: 13,
            width: 240,
            outline: 'none',
          }}
        />
      </div>

      {/* ── Status filter tabs ───────────────────────────────────────────── */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {['ALL', 'APPROVED', 'DRAFT', 'DEPRECATED'].map(s => (
          <button
            key={s}
            onClick={() => setFilter(s)}
            style={{
              padding: '5px 14px',
              borderRadius: 99,
              border: filter === s ? '2px solid #1a1a2e' : '1px solid #d1d5db',
              background: filter === s ? '#1a1a2e' : '#fff',
              color: filter === s ? '#fff' : '#374151',
              fontWeight: filter === s ? 600 : 400,
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            {s} <span style={{ opacity: 0.6 }}>({counts[s]})</span>
          </button>
        ))}
      </div>

      {/* ── Table ───────────────────────────────────────────────────────── */}
      <div style={{
        background: '#fff',
        borderRadius: 12,
        boxShadow: '0 1px 4px rgba(0,0,0,0.08)',
        overflow: 'hidden',
      }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ background: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
              {[
                { key: 'name',    label: 'Name' },
                { key: 'label',   label: 'Label' },
                { key: 'status',  label: 'Status' },
                { key: 'owner',   label: 'Owner' },
                { key: 'type',    label: 'Type' },
                { key: 'version', label: 'Version' },
              ].map(({ key, label }) => (
                <th
                  key={key}
                  onClick={() => toggleSort(key)}
                  style={{
                    padding: '11px 16px',
                    textAlign: 'left',
                    fontSize: 12,
                    fontWeight: 600,
                    color: '#6b7280',
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                    cursor: 'pointer',
                    userSelect: 'none',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {label}<SortIcon dir={sort.col === key ? sort.dir : null} />
                </th>
              ))}
              <th style={{ padding: '11px 16px', width: 60 }} />
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 && (
              <tr>
                <td colSpan={7} style={{ padding: 32, textAlign: 'center', color: '#9ca3af' }}>
                  No metrics match your filter.
                </td>
              </tr>
            )}
            {sorted.map((m, i) => (
              <tr
                key={m.name}
                style={{
                  borderBottom: i < sorted.length - 1 ? '1px solid #f3f4f6' : 'none',
                  transition: 'background 0.1s',
                }}
                onMouseEnter={e => e.currentTarget.style.background = '#f9fafb'}
                onMouseLeave={e => e.currentTarget.style.background = ''}
              >
                <td style={{ padding: '13px 16px', fontWeight: 600, fontSize: 14 }}>
                  <code style={{ background: '#f3f4f6', padding: '2px 7px', borderRadius: 4, fontSize: 13 }}>
                    {m.name}
                  </code>
                </td>
                <td style={{ padding: '13px 16px', fontSize: 14 }}>{m.label}</td>
                <td style={{ padding: '13px 16px' }}><StatusBadge status={m.status} /></td>
                <td style={{ padding: '13px 16px', fontSize: 13, color: '#6b7280' }}>{m.owner}</td>
                <td style={{ padding: '13px 16px', fontSize: 13, color: '#6b7280' }}>{m.type}</td>
                <td style={{ padding: '13px 16px', fontSize: 12, color: '#9ca3af', fontFamily: 'monospace' }}>
                  v{m.version}
                </td>
                <td style={{ padding: '13px 16px' }}>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      onClick={() => onSelect(m.name)}
                      style={{
                        padding: '5px 12px', borderRadius: 6,
                        border: '1px solid #d1d5db', background: '#fff',
                        fontSize: 12, cursor: 'pointer', color: '#374151', fontWeight: 500,
                      }}
                    >
                      View →
                    </button>
                    <button
                      onClick={() => onLineage?.(m.name)}
                      title="View lineage graph"
                      style={{
                        padding: '5px 10px', borderRadius: 6,
                        border: '1px solid #c4b5fd', background: '#f5f3ff',
                        fontSize: 12, cursor: 'pointer', color: '#5b21b6', fontWeight: 600,
                      }}
                    >
                      🔗
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {sorted.length > 0 && (
        <p style={{ marginTop: 10, fontSize: 12, color: '#9ca3af', textAlign: 'right' }}>
          Showing {sorted.length} of {metrics.length} metrics
        </p>
      )}
    </div>
  )
}
