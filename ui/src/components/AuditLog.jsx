import { useEffect, useState, useRef } from 'react'

// ── Action metadata ───────────────────────────────────────────────────────────
const ACTION_META = {
  'created':       { color: '#16a34a', bg: '#dcfce7', border: '#86efac', icon: '✦', label: 'Created'       },
  'approved':      { color: '#1d4ed8', bg: '#dbeafe', border: '#93c5fd', icon: '✓', label: 'Approved'      },
  'deprecated':    { color: '#6b7280', bg: '#f3f4f6', border: '#d1d5db', icon: '⊘', label: 'Deprecated'    },
  'set draft':     { color: '#d97706', bg: '#fef3c7', border: '#fcd34d', icon: '◎', label: 'Set Draft'     },
  'status changed':{ color: '#7c3aed', bg: '#ede9fe', border: '#c4b5fd', icon: '↺', label: 'Status Changed'},
  'edited':        { color: '#0369a1', bg: '#e0f2fe', border: '#7dd3fc', icon: '✎', label: 'Edited'        },
  'measure added': { color: '#0891b2', bg: '#cffafe', border: '#67e8f9', icon: '⊕', label: 'Measure Added' },
  'concept added': { color: '#7c3aed', bg: '#f5f3ff', border: '#c4b5fd', icon: '◈', label: 'Concept Added' },
}

function getMeta(action) {
  return ACTION_META[action] || { color: '#6b7280', bg: '#f9fafb', border: '#e5e7eb', icon: '·', label: action }
}

// ── Avatar ────────────────────────────────────────────────────────────────────
function Avatar({ name, size = 36 }) {
  const initials = (name || '?').split(/[@.\s]/).filter(Boolean).slice(0, 2)
    .map(s => s[0].toUpperCase()).join('')
  const hue = [...(name || '')].reduce((n, c) => n + c.charCodeAt(0), 0) % 360
  return (
    <div style={{
      width: size, height: size, borderRadius: '50%', flexShrink: 0,
      background: `hsl(${hue},55%,45%)`, color: '#fff',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: size * 0.36, fontWeight: 700, letterSpacing: '-0.5px',
    }}>
      {initials}
    </div>
  )
}

// ── Action badge ──────────────────────────────────────────────────────────────
function ActionBadge({ action }) {
  const m = getMeta(action)
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4,
      padding: '2px 10px', borderRadius: 20, fontSize: 11, fontWeight: 700,
      background: m.bg, color: m.color, border: `1px solid ${m.border}`,
      whiteSpace: 'nowrap',
    }}>
      {m.icon} {m.label}
    </span>
  )
}

// ── Relative time ─────────────────────────────────────────────────────────────
function relativeTime(dateStr) {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins  = Math.floor(diff / 60000)
  const hours = Math.floor(mins / 60)
  const days  = Math.floor(hours / 24)
  if (mins  < 1)   return 'just now'
  if (mins  < 60)  return `${mins}m ago`
  if (hours < 24)  return `${hours}h ago`
  if (days  < 7)   return `${days}d ago`
  return new Date(dateStr).toLocaleDateString()
}

// ── Stats bar ─────────────────────────────────────────────────────────────────
function StatCard({ value, label, color }) {
  return (
    <div style={{
      flex: 1, padding: '14px 18px', borderRadius: 10, background: '#fff',
      boxShadow: '0 1px 4px rgba(0,0,0,0.07)', borderTop: `3px solid ${color}`,
    }}>
      <div style={{ fontSize: 26, fontWeight: 800, color }}>{value}</div>
      <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>{label}</div>
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────
export default function AuditLog({ onViewMetric }) {
  const [entries, setEntries]     = useState(null)
  const [error, setError]         = useState(null)
  const [filter, setFilter]       = useState('all')    // action type filter
  const [search, setSearch]       = useState('')
  const [expanded, setExpanded]   = useState(null)     // sha of expanded row
  const [autoRefresh, setAutoRefresh] = useState(false)
  const intervalRef = useRef(null)

  const load = () => {
    fetch('/api/audit-log?n=50')
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status} — is the API running?`); return r.json() })
      .then(data => { setEntries(data); setError(null) })   // clear any stale error on success
      .catch(e => setError(e.message))
  }

  useEffect(() => { load() }, [])

  useEffect(() => {
    if (autoRefresh) {
      intervalRef.current = setInterval(load, 10000)
    } else {
      clearInterval(intervalRef.current)
    }
    return () => clearInterval(intervalRef.current)
  }, [autoRefresh])

  // Derived
  const actionTypes = entries
    ? [...new Set(entries.map(e => e.action))].sort()
    : []

  const visible = (entries || []).filter(e => {
    const matchAction = filter === 'all' || e.action === filter
    const matchSearch = !search ||
      e.target.toLowerCase().includes(search.toLowerCase()) ||
      e.author.toLowerCase().includes(search.toLowerCase()) ||
      e.subject.toLowerCase().includes(search.toLowerCase())
    return matchAction && matchSearch
  })

  // Stats
  const stats = entries ? {
    total:    entries.length,
    created:  entries.filter(e => e.action === 'created').length,
    approved: entries.filter(e => e.action === 'approved').length,
    authors:  new Set(entries.map(e => e.email)).size,
  } : null

  // Group by date
  const grouped = {}
  for (const e of visible) {
    const day = new Date(e.date).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
    ;(grouped[day] = grouped[day] || []).push(e)
  }

  return (
    <div>
      {/* ── Page header ── */}
      <div style={{ marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: '#1a1a2e' }}>
              Audit Log
            </h2>
            <p style={{ margin: '5px 0 0', color: '#6b7280', fontSize: 14 }}>
              Every metric change, approval, and creation — recorded in git.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {/* Auto-refresh toggle */}
            <button onClick={() => setAutoRefresh(a => !a)} style={{
              padding: '7px 14px', borderRadius: 7, fontSize: 12, fontWeight: 600,
              cursor: 'pointer', border: '1px solid #d1d5db',
              background: autoRefresh ? '#dcfce7' : '#fff',
              color: autoRefresh ? '#16a34a' : '#374151',
            }}>
              {autoRefresh ? '⏸ Live' : '▶ Auto-refresh'}
            </button>
            <button onClick={load} style={{
              padding: '7px 14px', borderRadius: 7, fontSize: 12, fontWeight: 600,
              cursor: 'pointer', border: '1px solid #d1d5db', background: '#fff', color: '#374151',
            }}>
              ↻ Refresh
            </button>
          </div>
        </div>
      </div>

      {/* ── Stats ── */}
      {stats && (
        <div style={{ display: 'flex', gap: 14, marginBottom: 24 }}>
          <StatCard value={stats.total}    label="Total changes"    color="#1a1a2e" />
          <StatCard value={stats.created}  label="Metrics created"  color="#16a34a" />
          <StatCard value={stats.approved} label="Approvals"        color="#1d4ed8" />
          <StatCard value={stats.authors}  label="Contributors"     color="#7c3aed" />
        </div>
      )}

      {/* ── Filters ── */}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 20, flexWrap: 'wrap' }}>
        {/* Search */}
        <div style={{ position: 'relative', flex: '0 0 240px' }}>
          <span style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)',
                         color: '#9ca3af', fontSize: 14 }}>🔍</span>
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search metric, author…"
            style={{
              width: '100%', padding: '8px 12px 8px 32px', borderRadius: 8, fontSize: 13,
              border: '1px solid #d1d5db', outline: 'none', boxSizing: 'border-box',
            }} />
        </div>

        {/* Action type pills */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {['all', ...actionTypes].map(a => {
            const m = a === 'all' ? { color: '#374151', bg: '#f3f4f6', border: '#d1d5db' } : getMeta(a)
            const active = filter === a
            return (
              <button key={a} onClick={() => setFilter(a)} style={{
                padding: '5px 12px', borderRadius: 20, fontSize: 11, fontWeight: 700,
                cursor: 'pointer', border: `1px solid ${active ? m.color : '#e5e7eb'}`,
                background: active ? m.bg : '#fff',
                color: active ? m.color : '#6b7280',
              }}>
                {a === 'all' ? 'All' : getMeta(a).label}
                {a !== 'all' && entries && (
                  <span style={{ marginLeft: 4, opacity: 0.7 }}>
                    ({entries.filter(e => e.action === a).length})
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {error && (
        <div style={{
          padding: '10px 14px', borderRadius: 8, fontSize: 13, marginBottom: 16,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          background: entries ? '#fffbeb' : '#fef2f2',
          border: `1px solid ${entries ? '#fde68a' : '#fca5a5'}`,
          color: entries ? '#92400e' : '#dc2626',
        }}>
          <span>⚠ {error}</span>
          <button onClick={() => setError(null)} style={{
            background: 'none', border: 'none', cursor: 'pointer',
            fontSize: 14, color: 'inherit', opacity: 0.6, padding: '0 4px',
          }}>✕</button>
        </div>
      )}

      {!entries && !error && (
        <div style={{ color: '#9ca3af', fontSize: 14, padding: 24 }}>Loading audit log…</div>
      )}

      {entries && visible.length === 0 && (
        <div style={{ color: '#9ca3af', fontSize: 14, padding: 24, textAlign: 'center' }}>
          No entries match the current filter.
        </div>
      )}

      {/* ── Timeline ── */}
      {Object.entries(grouped).map(([day, dayEntries]) => (
        <div key={day} style={{ marginBottom: 28 }}>
          {/* Day separator */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
            <div style={{ height: 1, flex: 1, background: '#e5e7eb' }} />
            <span style={{ fontSize: 11, fontWeight: 700, color: '#9ca3af',
                           textTransform: 'uppercase', letterSpacing: '0.08em', whiteSpace: 'nowrap' }}>
              {day}
            </span>
            <div style={{ height: 1, flex: 1, background: '#e5e7eb' }} />
          </div>

          {/* Entries */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, position: 'relative' }}>
            {/* Vertical timeline line */}
            <div style={{
              position: 'absolute', left: 17, top: 0, bottom: 0,
              width: 2, background: '#e5e7eb', zIndex: 0,
            }} />

            {dayEntries.map((entry, i) => {
              const m = getMeta(entry.action)
              const isExpanded = expanded === entry.sha
              return (
                <div key={entry.sha + i} style={{ position: 'relative', zIndex: 1 }}>
                  <div
                    onClick={() => setExpanded(isExpanded ? null : entry.sha)}
                    style={{
                      display: 'flex', alignItems: 'flex-start', gap: 12,
                      background: '#fff', borderRadius: 10, padding: '12px 16px',
                      boxShadow: isExpanded
                        ? `0 0 0 2px ${m.border}, 0 2px 8px rgba(0,0,0,0.08)`
                        : '0 1px 3px rgba(0,0,0,0.06)',
                      cursor: 'pointer', transition: 'box-shadow 0.15s',
                      borderLeft: `3px solid ${m.color}`,
                    }}
                  >
                    {/* Timeline dot */}
                    <div style={{
                      width: 36, height: 36, borderRadius: '50%', flexShrink: 0,
                      background: m.bg, border: `2px solid ${m.border}`,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: 14, color: m.color, fontWeight: 700,
                    }}>
                      {m.icon}
                    </div>

                    {/* Content */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <ActionBadge action={entry.action} />
                        <span style={{ fontWeight: 700, fontSize: 14, color: '#1a1a2e' }}>
                          {entry.target || entry.subject}
                        </span>
                        {entry.action === 'created' || entry.action === 'edited' || entry.action === 'approved' ? (
                          <button
                            onClick={e => { e.stopPropagation(); onViewMetric && onViewMetric(entry.target) }}
                            style={{
                              fontSize: 11, padding: '2px 8px', borderRadius: 5,
                              background: '#f0f9ff', color: '#0369a1',
                              border: '1px solid #bae6fd', cursor: 'pointer', fontWeight: 600,
                            }}>
                            View →
                          </button>
                        ) : null}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 5 }}>
                        <Avatar name={entry.email} size={20} />
                        <span style={{ fontSize: 12, color: '#6b7280' }}>
                          <strong style={{ color: '#374151' }}>{entry.author || entry.email}</strong>
                          {' · '}{relativeTime(entry.date)}
                        </span>
                        <code style={{
                          fontSize: 10, background: '#f3f4f6', padding: '1px 6px',
                          borderRadius: 4, color: '#6b7280', fontFamily: 'monospace',
                        }}>
                          {entry.sha}
                        </code>
                      </div>
                    </div>

                    {/* Expand chevron */}
                    <span style={{ color: '#9ca3af', fontSize: 12, flexShrink: 0, paddingTop: 2 }}>
                      {isExpanded ? '▲' : '▼'}
                    </span>
                  </div>

                  {/* Expanded details */}
                  {isExpanded && (
                    <div style={{
                      marginLeft: 48, marginTop: 2, padding: '12px 16px',
                      background: '#f9fafb', borderRadius: '0 0 10px 10px',
                      borderLeft: `3px solid ${m.color}`, borderBottom: `1px solid #e5e7eb`,
                      borderRight: `1px solid #e5e7eb`,
                    }}>
                      <div style={{ fontSize: 12, color: '#374151', marginBottom: 6 }}>
                        <strong>Commit message:</strong> {entry.subject}
                      </div>
                      {entry.body && (
                        <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 6,
                                      whiteSpace: 'pre-wrap', fontStyle: 'italic' }}>
                          "{entry.body}"
                        </div>
                      )}
                      <div style={{ fontSize: 11, color: '#9ca3af', display: 'flex', gap: 16 }}>
                        <span>📅 {new Date(entry.date).toLocaleString()}</span>
                        <span>👤 {entry.email}</span>
                        <span>🔖 {entry.sha}</span>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
