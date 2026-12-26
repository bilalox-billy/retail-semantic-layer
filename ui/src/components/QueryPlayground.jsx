import { useEffect, useState, useRef } from 'react'

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────
const GRAINS = ['day', 'week', 'month', 'quarter', 'year']

const STATUS_COLOR = {
  APPROVED:   { bg: '#dcfce7', text: '#16a34a', dot: '#22c55e' },
  DRAFT:      { bg: '#fef9c3', text: '#854d0e', dot: '#eab308' },
  DEPRECATED: { bg: '#f3f4f6', text: '#6b7280', dot: '#9ca3af' },
}

function StatusDot({ status }) {
  const c = STATUS_COLOR[status] || STATUS_COLOR.DEPRECATED
  return <span style={{ display:'inline-block', width:7, height:7, borderRadius:'50%',
                        background: c.dot, marginRight: 5 }} />
}

// ─────────────────────────────────────────────────────────────────────────────
// Multi-select pill list
// ─────────────────────────────────────────────────────────────────────────────
function PillSelect({ options, selected, onChange, placeholder, getKey, getLabel, renderOption }) {
  const [open, setOpen] = useState(false)
  const ref = useRef()

  useEffect(() => {
    const handler = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const toggle = (key) => {
    onChange(selected.includes(key) ? selected.filter(k => k !== key) : [...selected, key])
  }

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      {/* Trigger box */}
      <div
        onClick={() => setOpen(o => !o)}
        style={{
          minHeight: 42, padding: '6px 10px', borderRadius: 8, cursor: 'pointer',
          border: `1px solid ${open ? '#6366f1' : '#d1d5db'}`,
          background: '#fff', display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center',
          boxShadow: open ? '0 0 0 3px rgba(99,102,241,0.15)' : 'none',
          transition: 'all 0.15s',
        }}
      >
        {selected.length === 0 && (
          <span style={{ color: '#9ca3af', fontSize: 13 }}>{placeholder}</span>
        )}
        {selected.map(k => {
          const opt = options.find(o => getKey(o) === k)
          return (
            <span key={k} style={{
              display:'inline-flex', alignItems:'center', gap: 4,
              background: '#ede9fe', color: '#5b21b6', borderRadius: 20,
              padding: '2px 10px', fontSize: 12, fontWeight: 600,
            }}>
              {opt ? getLabel(opt) : k}
              <span
                onClick={e => { e.stopPropagation(); toggle(k) }}
                style={{ cursor:'pointer', opacity:0.6, fontWeight:700, fontSize:14 }}
              >×</span>
            </span>
          )
        })}
        <span style={{ marginLeft:'auto', color:'#9ca3af', fontSize:11 }}>{open ? '▲' : '▼'}</span>
      </div>

      {/* Dropdown */}
      {open && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 100,
          background: '#fff', borderRadius: 8, marginTop: 4,
          boxShadow: '0 8px 24px rgba(0,0,0,0.12)', border: '1px solid #e5e7eb',
          maxHeight: 260, overflowY: 'auto',
        }}>
          {options.map(opt => {
            const key = getKey(opt)
            const sel = selected.includes(key)
            return (
              <div key={key} onClick={() => toggle(key)} style={{
                padding: '10px 14px', cursor:'pointer', display:'flex',
                alignItems:'center', gap: 10,
                background: sel ? '#f5f3ff' : '#fff',
                borderBottom: '1px solid #f3f4f6',
                transition: 'background 0.1s',
              }}
                onMouseEnter={e => e.currentTarget.style.background = sel ? '#f5f3ff' : '#f9fafb'}
                onMouseLeave={e => e.currentTarget.style.background = sel ? '#f5f3ff' : '#fff'}
              >
                <div style={{
                  width: 16, height: 16, borderRadius: 4, flexShrink: 0,
                  border: `2px solid ${sel ? '#6366f1' : '#d1d5db'}`,
                  background: sel ? '#6366f1' : '#fff',
                  display:'flex', alignItems:'center', justifyContent:'center',
                }}>
                  {sel && <span style={{ color:'#fff', fontSize:9, fontWeight:800 }}>✓</span>}
                </div>
                {renderOption ? renderOption(opt) : (
                  <span style={{ fontSize: 13 }}>{getLabel(opt)}</span>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// SQL viewer with syntax highlighting (lightweight)
// ─────────────────────────────────────────────────────────────────────────────
function SqlViewer({ sql }) {
  const [copied, setCopied] = useState(false)

  const copy = () => {
    navigator.clipboard.writeText(sql)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  // Minimal keyword highlight
  const highlighted = sql
    .replace(/\b(WITH|SELECT|FROM|WHERE|GROUP BY|ORDER BY|JOIN|LEFT|RIGHT|FULL|OUTER|INNER|ON|AS|AND|OR|NOT|IN|BETWEEN|LIKE|IS|NULL|DISTINCT|COUNT|SUM|AVG|MIN|MAX|DATE_TRUNC|NULLIF|DIV0|SAFE_DIVIDE|CAST|COALESCE|CASE|WHEN|THEN|ELSE|END)\b/g,
      '<span style="color:#a78bfa;font-weight:600">$1</span>')
    .replace(/('.*?')/g, '<span style="color:#86efac">$1</span>')
    .replace(/(--.*$)/gm, '<span style="color:#6b7280;font-style:italic">$1</span>')

  return (
    <div style={{ position: 'relative' }}>
      <button onClick={copy} style={{
        position: 'absolute', top: 10, right: 10, padding: '4px 10px',
        borderRadius: 6, border: '1px solid #374151', background: '#1e293b',
        color: copied ? '#86efac' : '#94a3b8', fontSize: 11, cursor: 'pointer', fontWeight: 600,
      }}>
        {copied ? '✓ Copied' : 'Copy'}
      </button>
      <pre style={{
        margin: 0, padding: '16px 48px 16px 16px', borderRadius: 8, overflowX: 'auto',
        background: '#0f172a', color: '#e2e8f0', fontSize: 12,
        fontFamily: "'JetBrains Mono','Fira Code',monospace",
        lineHeight: 1.7, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
      }}
        dangerouslySetInnerHTML={{ __html: highlighted }}
      />
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Results table
// ─────────────────────────────────────────────────────────────────────────────
function ResultsTable({ columns, rows }) {
  const isNumeric = (v) => v !== null && v !== '' && !isNaN(Number(v))

  const fmt = (v) => {
    if (v === null || v === undefined) return <span style={{ color:'#9ca3af', fontStyle:'italic' }}>null</span>
    if (isNumeric(v)) {
      const n = Number(v)
      return n % 1 === 0
        ? n.toLocaleString()
        : n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })
    }
    return String(v)
  }

  return (
    <div style={{ overflowX: 'auto', borderRadius: 8, border: '1px solid #e5e7eb' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr style={{ background: '#f8fafc' }}>
            {columns.map((col, i) => (
              <th key={i} style={{
                padding: '10px 14px', textAlign: 'left', fontWeight: 700,
                color: '#374151', fontSize: 11, textTransform: 'uppercase',
                letterSpacing: '0.06em', borderBottom: '2px solid #e5e7eb',
                whiteSpace: 'nowrap',
              }}>
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => (
            <tr key={ri} style={{ borderBottom: '1px solid #f1f5f9' }}
              onMouseEnter={e => e.currentTarget.style.background = '#f8fafc'}
              onMouseLeave={e => e.currentTarget.style.background = '#fff'}
            >
              {row.map((cell, ci) => (
                <td key={ci} style={{
                  padding: '10px 14px',
                  textAlign: isNumeric(cell) ? 'right' : 'left',
                  color: isNumeric(cell) ? '#1e40af' : '#1a1a2e',
                  fontWeight: isNumeric(cell) ? 600 : 400,
                  fontVariantNumeric: 'tabular-nums',
                }}>
                  {fmt(cell)}
                </td>
              ))}
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} style={{
                padding: '32px', textAlign: 'center', color: '#9ca3af', fontSize: 13,
              }}>
                No rows returned.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// WHERE filter builder
// ─────────────────────────────────────────────────────────────────────────────
function WhereBuilder({ dimensions, filters, onChange }) {
  const add = () => onChange([...filters, { dim: '', val: '' }])
  const remove = (i) => onChange(filters.filter((_, fi) => fi !== i))
  const update = (i, key, v) => {
    const next = [...filters]
    next[i] = { ...next[i], [key]: v }
    onChange(next)
  }

  return (
    <div>
      {filters.map((f, i) => (
        <div key={i} style={{ display:'flex', gap: 8, marginBottom: 8, alignItems:'center' }}>
          <select value={f.dim} onChange={e => update(i, 'dim', e.target.value)}
            style={{ flex: 1, padding:'8px 10px', borderRadius:7, border:'1px solid #d1d5db',
                     fontSize:13, outline:'none', cursor:'pointer' }}>
            <option value="">— dimension —</option>
            {dimensions.map(d => (
              <option key={d.name} value={d.name}>{d.name}</option>
            ))}
          </select>
          <span style={{ color:'#9ca3af', fontSize:12, fontWeight:600 }}>=</span>
          <input value={f.val} onChange={e => update(i, 'val', e.target.value)}
            placeholder="value"
            style={{ flex: 1, padding:'8px 10px', borderRadius:7, border:'1px solid #d1d5db',
                     fontSize:13, outline:'none' }} />
          <button onClick={() => remove(i)}
            style={{ padding:'6px 10px', borderRadius:7, border:'1px solid #fca5a5',
                     background:'#fef2f2', color:'#dc2626', cursor:'pointer', fontSize:12 }}>
            ✕
          </button>
        </div>
      ))}
      <button onClick={add} style={{
        padding:'6px 12px', borderRadius:7, border:'1px dashed #d1d5db',
        background:'#f9fafb', color:'#6b7280', cursor:'pointer', fontSize:12, fontWeight:600,
      }}>
        + Add filter
      </button>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Main component
// ─────────────────────────────────────────────────────────────────────────────
export default function QueryPlayground() {
  const [metrics,    setMetrics]    = useState([])
  const [dimensions, setDimensions] = useState([])

  // Query builder state
  const [selMetrics,  setSelMetrics]  = useState([])
  const [selDims,     setSelDims]     = useState([])
  const [grain,       setGrain]       = useState('month')
  const [filters,     setFilters]     = useState([])
  const [allowDraft,  setAllowDraft]  = useState(false)

  // Result state
  const [result,      setResult]      = useState(null)   // { sql, columns, rows }
  const [sqlOnly,     setSqlOnly]     = useState(null)   // compiled SQL preview
  const [running,     setRunning]     = useState(false)
  const [compiling,   setCompiling]   = useState(false)
  const [error,       setError]       = useState(null)
  const [showSql,     setShowSql]     = useState(false)
  const [activeTab,   setActiveTab]   = useState('results') // 'results' | 'sql'

  useEffect(() => {
    fetch('/api/metrics').then(r => r.json()).then(setMetrics).catch(() => {})
    fetch('/api/dimensions').then(r => r.json()).then(setDimensions).catch(() => {})
  }, [])

  const buildRequest = () => ({
    metrics:     selMetrics,
    dimensions:  selDims,
    grain,
    where:       Object.fromEntries(filters.filter(f => f.dim && f.val).map(f => [f.dim, f.val])),
    allow_draft: allowDraft,
  })

  const runQuery = async () => {
    if (!selMetrics.length) { setError('Select at least one metric.'); return }
    setRunning(true); setError(null); setResult(null); setSqlOnly(null)
    try {
      const resp = await fetch('/api/query', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRequest()),
      })
      const data = await resp.json()
      if (!resp.ok) { setError(data.detail ?? 'Query failed'); return }
      setResult(data)
      setActiveTab('results')
    } catch (e) { setError(String(e)) }
    finally { setRunning(false) }
  }

  const previewSql = async () => {
    if (!selMetrics.length) { setError('Select at least one metric.'); return }
    setCompiling(true); setError(null); setSqlOnly(null)
    try {
      const resp = await fetch('/api/compile', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRequest()),
      })
      const data = await resp.json()
      if (!resp.ok) { setError(data.detail ?? 'Compile failed'); return }
      setSqlOnly(data.sql)
      setActiveTab('sql')
    } catch (e) { setError(String(e)) }
    finally { setCompiling(false) }
  }

  const displaySql = result?.sql ?? sqlOnly

  return (
    <div>
      {/* ── Header ── */}
      <div style={{ marginBottom: 24 }}>
        <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: '#1a1a2e' }}>
          Query Playground
        </h2>
        <p style={{ margin: '5px 0 0', color: '#6b7280', fontSize: 14 }}>
          Build metric queries visually — see the SQL, run it, explore the results.
        </p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: 20, alignItems: 'start' }}>

        {/* ── LEFT: Query builder panel ── */}
        <div style={{ background: '#fff', borderRadius: 12, padding: 20,
                      boxShadow: '0 1px 6px rgba(0,0,0,0.08)', position: 'sticky', top: 20 }}>

          <h3 style={{ margin: '0 0 16px', fontSize: 13, fontWeight: 700,
                       color: '#374151', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Build Query
          </h3>

          {/* Metrics */}
          <div style={{ marginBottom: 16 }}>
            <label style={{ display:'block', fontSize:11, fontWeight:700, color:'#6b7280',
                            textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:6 }}>
              Metrics *
            </label>
            <PillSelect
              options={metrics}
              selected={selMetrics}
              onChange={setSelMetrics}
              placeholder="Select metrics…"
              getKey={m => m.name}
              getLabel={m => m.label}
              renderOption={m => (
                <div>
                  <div style={{ display:'flex', alignItems:'center', gap:6, fontSize:13, fontWeight:600 }}>
                    <StatusDot status={m.status} />
                    {m.label}
                  </div>
                  <div style={{ fontSize:11, color:'#9ca3af', marginTop:1 }}>
                    {m.name} · {m.type} · owned by {m.owner}
                  </div>
                </div>
              )}
            />
            {selMetrics.some(k => metrics.find(m => m.name === k)?.status === 'DRAFT') && (
              <div style={{ marginTop:6, padding:'6px 10px', borderRadius:6,
                            background:'#fffbeb', border:'1px solid #fde68a',
                            fontSize:11, color:'#92400e', display:'flex', gap:6 }}>
                ⚠ DRAFT metric selected — enable <strong>Allow draft</strong> below or it will fail.
              </div>
            )}
          </div>

          {/* Dimensions */}
          <div style={{ marginBottom: 16 }}>
            <label style={{ display:'block', fontSize:11, fontWeight:700, color:'#6b7280',
                            textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:6 }}>
              Group by (dimensions)
            </label>
            <PillSelect
              options={dimensions}
              selected={selDims}
              onChange={setSelDims}
              placeholder="Select dimensions…"
              getKey={d => d.name}
              getLabel={d => d.name}
              renderOption={d => (
                <div>
                  <div style={{ fontSize:13, fontWeight:600 }}>{d.name}</div>
                  <div style={{ fontSize:11, color:'#9ca3af' }}>{d.type} · {d.entity}</div>
                </div>
              )}
            />
          </div>

          {/* Grain */}
          <div style={{ marginBottom: 16 }}>
            <label style={{ display:'block', fontSize:11, fontWeight:700, color:'#6b7280',
                            textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:6 }}>
              Time grain
            </label>
            <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
              {GRAINS.map(g => (
                <button key={g} onClick={() => setGrain(g)} style={{
                  padding:'5px 12px', borderRadius:20, fontSize:12, fontWeight:600,
                  cursor:'pointer', border:`1px solid ${grain===g ? '#6366f1' : '#e5e7eb'}`,
                  background: grain===g ? '#ede9fe' : '#fff',
                  color: grain===g ? '#4f46e5' : '#6b7280',
                }}>
                  {g}
                </button>
              ))}
            </div>
          </div>

          {/* WHERE filters */}
          <div style={{ marginBottom: 16 }}>
            <label style={{ display:'block', fontSize:11, fontWeight:700, color:'#6b7280',
                            textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:6 }}>
              Where filters
            </label>
            <WhereBuilder dimensions={dimensions} filters={filters} onChange={setFilters} />
          </div>

          {/* Allow draft toggle */}
          <label style={{ display:'flex', alignItems:'center', gap:8, cursor:'pointer',
                          marginBottom:20, fontSize:13, color:'#374151', userSelect:'none' }}>
            <div onClick={() => setAllowDraft(a => !a)} style={{
              width:36, height:20, borderRadius:10, background: allowDraft ? '#6366f1' : '#d1d5db',
              position:'relative', transition:'background 0.2s', cursor:'pointer',
            }}>
              <div style={{
                position:'absolute', top:2, left: allowDraft ? 18 : 2,
                width:16, height:16, borderRadius:'50%', background:'#fff',
                transition:'left 0.2s', boxShadow:'0 1px 3px rgba(0,0,0,0.2)',
              }} />
            </div>
            Allow DRAFT metrics
          </label>

          {/* Action buttons */}
          <div style={{ display:'flex', gap:8 }}>
            <button onClick={previewSql} disabled={compiling || running} style={{
              flex:1, padding:'9px', borderRadius:8,
              border:'1px solid #6366f1', background:'#f5f3ff',
              color:'#4f46e5', cursor: compiling ? 'wait' : 'pointer',
              fontSize:13, fontWeight:600,
            }}>
              {compiling ? '…' : '{ } SQL'}
            </button>
            <button onClick={runQuery} disabled={running || compiling} style={{
              flex:2, padding:'9px', borderRadius:8, border:'none',
              background: running ? '#9ca3af' : 'linear-gradient(135deg,#6366f1,#8b5cf6)',
              color:'#fff', cursor: running ? 'wait' : 'pointer',
              fontSize:13, fontWeight:700, boxShadow: running ? 'none' : '0 2px 8px rgba(99,102,241,0.4)',
            }}>
              {running ? '⏳ Running…' : '▶ Run Query'}
            </button>
          </div>
        </div>

        {/* ── RIGHT: Results panel ── */}
        <div>
          {/* Error */}
          {error && (
            <div style={{
              marginBottom:16, padding:'12px 16px', borderRadius:10,
              background: error.includes('DRAFT') ? '#fffbeb' : '#fef2f2',
              border:`1px solid ${error.includes('DRAFT') ? '#fde68a' : '#fca5a5'}`,
              color: error.includes('DRAFT') ? '#92400e' : '#dc2626', fontSize:13,
              display:'flex', gap:10, alignItems:'flex-start',
            }}>
              <span style={{ fontSize:16 }}>{error.includes('DRAFT') ? '🔒' : '⚠'}</span>
              <div>
                <strong>{error.includes('DRAFT') ? 'Governance block' : 'Error'}</strong>
                <div style={{ marginTop:3 }}>{error}</div>
                {error.includes('DRAFT') && (
                  <div style={{ marginTop:6, fontSize:12, color:'#b45309' }}>
                    Toggle <strong>Allow DRAFT metrics</strong> in the builder, or approve the metric first.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Empty state */}
          {!result && !displaySql && !error && !running && !compiling && (
            <div style={{
              background:'#fff', borderRadius:12, padding:'60px 32px', textAlign:'center',
              boxShadow:'0 1px 6px rgba(0,0,0,0.07)',
            }}>
              <div style={{ fontSize:48, marginBottom:12 }}>⚡</div>
              <h3 style={{ fontSize:16, fontWeight:700, color:'#374151', margin:'0 0 8px' }}>
                Build your first query
              </h3>
              <p style={{ color:'#9ca3af', fontSize:13, maxWidth:320, margin:'0 auto' }}>
                Pick metrics on the left, choose dimensions and grain, then click <strong>Run Query</strong>.
              </p>
              <div style={{ marginTop:20, display:'flex', gap:12, justifyContent:'center',
                            flexWrap:'wrap' }}>
                {[
                  { label:'Quick start', metrics:['net_revenue','order_count'], dims:['order_date'], grain:'month' },
                  { label:'Revenue by segment', metrics:['net_revenue'], dims:['customer_segment'], grain:'month' },
                  { label:'Orders by region', metrics:['order_count'], dims:['customer_region'], grain:'quarter' },
                ].map(preset => (
                  <button key={preset.label} onClick={() => {
                    setSelMetrics(preset.metrics)
                    setSelDims(preset.dims)
                    setGrain(preset.grain)
                  }} style={{
                    padding:'8px 16px', borderRadius:20, border:'1px solid #e5e7eb',
                    background:'#f9fafb', color:'#374151', cursor:'pointer',
                    fontSize:12, fontWeight:600,
                  }}>
                    {preset.label} →
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Loading shimmer */}
          {(running || compiling) && (
            <div style={{ background:'#fff', borderRadius:12, padding:24,
                          boxShadow:'0 1px 6px rgba(0,0,0,0.07)' }}>
              {[80, 60, 90, 70, 85].map((w, i) => (
                <div key={i} style={{
                  height:16, borderRadius:8, marginBottom:12,
                  background:`linear-gradient(90deg,#f1f5f9 25%,#e2e8f0 50%,#f1f5f9 75%)`,
                  backgroundSize:'200% 100%',
                  animation:'shimmer 1.4s infinite',
                  width:`${w}%`,
                }} />
              ))}
              <style>{`@keyframes shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}`}</style>
            </div>
          )}

          {/* Results */}
          {(result || displaySql) && !running && !compiling && (
            <div style={{ background:'#fff', borderRadius:12,
                          boxShadow:'0 1px 6px rgba(0,0,0,0.07)', overflow:'hidden' }}>
              {/* Tabs */}
              <div style={{ display:'flex', borderBottom:'1px solid #e5e7eb', padding:'0 20px' }}>
                {result && (
                  <TabBtn label={`Results (${result.rows.length} rows)`}
                    icon="⬡" active={activeTab==='results'} onClick={() => setActiveTab('results')} />
                )}
                {displaySql && (
                  <TabBtn label="SQL" icon="{ }" active={activeTab==='sql'}
                    onClick={() => setActiveTab('sql')} />
                )}
              </div>

              <div style={{ padding: 20 }}>
                {activeTab === 'results' && result && (
                  <ResultsTable columns={result.columns} rows={result.rows} />
                )}
                {activeTab === 'sql' && displaySql && (
                  <SqlViewer sql={displaySql} />
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function TabBtn({ label, icon, active, onClick }) {
  return (
    <button onClick={onClick} style={{
      padding:'12px 16px', border:'none', background:'none', cursor:'pointer',
      fontSize:13, fontWeight: active ? 700 : 500,
      color: active ? '#4f46e5' : '#6b7280',
      borderBottom: active ? '2px solid #6366f1' : '2px solid transparent',
      marginBottom: -1, transition:'all 0.15s',
    }}>
      {icon} {label}
    </button>
  )
}
