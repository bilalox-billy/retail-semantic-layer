/**
 * TICKET-018 · Collibra / Data Catalog Integration Dashboard
 *
 * Shows:
 *  - Connection status (Sandbox / Live / Offline)
 *  - Bidirectional comparison: Collibra ↔ Local metrics
 *  - Push-all and per-metric sync controls
 *  - Concept import from Collibra
 */
import { useEffect, useState } from 'react'
import { apiFetch, hasRole } from '../api.js'

// ── Visual helpers ────────────────────────────────────────────────────────────
const MODE_CONFIG = {
  sandbox: {
    color: '#7c3aed', bg: '#f5f3ff', border: '#c4b5fd',
    icon: '🧪', label: 'Sandbox Mode',
    desc: 'Running with mock Collibra data. Set env vars to connect to real Collibra.',
  },
  live: {
    color: '#16a34a', bg: '#f0fdf4', border: '#86efac',
    icon: '🟢', label: 'Connected',
    desc: 'Live connection to Collibra Data Intelligence Cloud.',
  },
  offline: {
    color: '#dc2626', bg: '#fef2f2', border: '#fca5a5',
    icon: '🔴', label: 'Offline',
    desc: 'Cannot reach Collibra. Governance source falling back to YAML.',
  },
}

const STATUS_COLOR = {
  ACCEPTED:     '#16a34a',
  CANDIDATE:    '#d97706',
  OBSOLETE:     '#6b7280',
  UNDER_REVIEW: '#7c3aed',
  APPROVED:     '#16a34a',
  DRAFT:        '#d97706',
  DEPRECATED:   '#6b7280',
  PENDING_REVIEW: '#7c3aed',
}

function StatusBadge({ status, small }) {
  const color = STATUS_COLOR[status] ?? '#6b7280'
  return (
    <span style={{
      fontSize: small ? 9 : 11, fontWeight: 700, padding: small ? '1px 6px' : '2px 9px',
      borderRadius: 20, background: `${color}18`, color,
      border: `1px solid ${color}30`, textTransform: 'uppercase', letterSpacing: '0.05em',
    }}>
      {status}
    </span>
  )
}

// ── Connection status panel ───────────────────────────────────────────────────
function ConnectionCard({ status, onRetest }) {
  if (!status) return <div style={{ color: '#9ca3af', padding: 16 }}>Loading connection…</div>
  const cfg = MODE_CONFIG[status.mode] ?? MODE_CONFIG.offline

  return (
    <div style={{
      padding: '20px 24px', borderRadius: 14,
      background: cfg.bg, border: `2px solid ${cfg.border}`,
      display: 'flex', alignItems: 'center', gap: 20,
    }}>
      <div style={{ fontSize: 40 }}>{cfg.icon}</div>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 16, fontWeight: 800, color: cfg.color }}>{cfg.label}</div>
        <div style={{ fontSize: 13, color: cfg.color, opacity: 0.8, marginTop: 3 }}>{cfg.desc}</div>
        {status.base_url && (
          <code style={{ fontSize: 11, color: '#6b7280', marginTop: 4, display: 'block' }}>
            {status.base_url}
          </code>
        )}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end' }}>
        {status.version && (
          <div style={{ fontSize: 11, color: '#6b7280' }}>v{status.version}</div>
        )}
        {status.latency_ms > 0 && (
          <div style={{ fontSize: 11, color: '#6b7280' }}>{status.latency_ms}ms</div>
        )}
        <div style={{ fontSize: 11, color: '#6b7280' }}>
          Domain: <strong>{status.domain}</strong>
        </div>
        <button onClick={onRetest} style={{
          padding: '5px 12px', borderRadius: 6, border: `1px solid ${cfg.border}`,
          background: cfg.bg, color: cfg.color, cursor: 'pointer',
          fontSize: 11, fontWeight: 600,
        }}>
          ↻ Retest
        </button>
      </div>
    </div>
  )
}

// ── Env-var setup instructions ────────────────────────────────────────────────
function SetupGuide() {
  const [show, setShow] = useState(false)
  return (
    <div style={{ marginTop: 12 }}>
      <button onClick={() => setShow(s => !s)} style={{
        fontSize: 12, color: '#7c3aed', background: 'none', border: 'none',
        cursor: 'pointer', fontWeight: 600, padding: 0,
      }}>
        {show ? '▲' : '▼'} How to connect to real Collibra
      </button>
      {show && (
        <div style={{
          marginTop: 10, padding: '14px 16px', borderRadius: 10,
          background: '#1a1a2e', color: '#e2e8f0', fontSize: 12,
          fontFamily: 'monospace', lineHeight: 1.7,
        }}>
          <div style={{ color: '#9ca3af', marginBottom: 6 }}># Set these environment variables before starting the API:</div>
          <div><span style={{ color: '#86efac' }}>COLLIBRA_BASE_URL</span>=https://your-org.collibra.com</div>
          <div><span style={{ color: '#86efac' }}>COLLIBRA_USERNAME</span>=service-account@your-org.com</div>
          <div><span style={{ color: '#86efac' }}>COLLIBRA_PASSWORD</span>=your-password</div>
          <div><span style={{ color: '#86efac' }}>COLLIBRA_COMMUNITY</span>="Data Governance"  <span style={{ color: '#9ca3af' }}># optional</span></div>
          <div><span style={{ color: '#86efac' }}>COLLIBRA_DOMAIN</span>="Retail Metrics"     <span style={{ color: '#9ca3af' }}># optional</span></div>
          <div><span style={{ color: '#86efac' }}>GOVERNANCE_SOURCE</span>=collibra           <span style={{ color: '#9ca3af' }}># optional</span></div>
          <div style={{ marginTop: 8, color: '#9ca3af' }}># Then restart:</div>
          <div>uv run uvicorn sl.api:app --reload --port 8001</div>
        </div>
      )}
    </div>
  )
}

// ── Comparison section tabs ───────────────────────────────────────────────────
function CompareTable({ data }) {
  const [tab, setTab] = useState('matched')

  const tabs = [
    { key: 'matched',       label: `✓ Matched`,         count: data.summary.matched,       color: '#16a34a' },
    { key: 'conflicts',     label: `⚡ Conflicts`,       count: data.summary.conflicts,     color: '#dc2626' },
    { key: 'only_collibra', label: `☁ Only in Collibra`, count: data.summary.only_collibra, color: '#7c3aed' },
    { key: 'only_local',    label: `🏠 Only Local`,      count: data.summary.only_local,    color: '#0891b2' },
  ]

  const rows = data[tab] || []

  return (
    <div>
      {/* Tab bar */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        {tabs.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)} style={{
            padding: '6px 14px', borderRadius: 20, border: 'none', cursor: 'pointer',
            fontSize: 12, fontWeight: 700,
            background: tab === t.key ? t.color : '#f1f5f9',
            color: tab === t.key ? '#fff' : '#6b7280',
            transition: 'all 0.15s',
          }}>
            {t.label}
            <span style={{
              marginLeft: 6, padding: '1px 7px', borderRadius: 99,
              background: tab === t.key ? 'rgba(255,255,255,0.3)' : '#e5e7eb',
              fontSize: 11,
            }}>
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {/* Empty state */}
      {rows.length === 0 && (
        <div style={{ padding: '32px 24px', textAlign: 'center', borderRadius: 10,
                      background: '#f8fafc', border: '1px solid #e5e7eb', color: '#9ca3af' }}>
          {tab === 'conflicts' ? '🎉 No conflicts — Collibra and local are in sync' : 'No items in this category'}
        </div>
      )}

      {/* Rows */}
      {rows.map((row, i) => (
        <div key={i} style={{
          display: 'flex', alignItems: 'flex-start', gap: 12,
          padding: '12px 16px', borderRadius: 9,
          background: '#fff', border: '1px solid #e5e7eb', marginBottom: 8,
        }}>
          {/* Collibra icon */}
          <div style={{
            width: 32, height: 32, borderRadius: 8, flexShrink: 0,
            background: '#7c3aed', color: '#fff',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 14,
          }}>
            ☁
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 700, fontSize: 13, color: '#1a1a2e' }}>
                {row.name || row.label}
              </span>
              {row.collibra_status && <StatusBadge status={row.collibra_status} small />}
              {row.local_status && row.local_status !== row.collibra_status && (
                <>
                  <span style={{ color: '#9ca3af', fontSize: 10 }}>→ local:</span>
                  <StatusBadge status={row.local_status} small />
                </>
              )}
              {row.status && <StatusBadge status={row.status} small />}
            </div>

            {row.definition && (
              <div style={{ fontSize: 12, color: '#6b7280', marginTop: 3, lineHeight: 1.4 }}>
                {row.definition}
              </div>
            )}

            {row.conflict && (
              <div style={{
                marginTop: 6, fontSize: 11, padding: '4px 10px', borderRadius: 6,
                background: '#fef2f2', border: '1px solid #fca5a5', color: '#dc2626',
              }}>
                ⚡ Conflict: {row.conflict}
              </div>
            )}

            {row.tags?.length > 0 && (
              <div style={{ marginTop: 5, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {row.tags.map(t => (
                  <span key={t} style={{
                    fontSize: 10, padding: '1px 6px', borderRadius: 4,
                    background: '#f3f4f6', color: '#6b7280', border: '1px solid #e5e7eb',
                  }}>
                    {t}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Owner */}
          {row.owner && (
            <div style={{ fontSize: 11, color: '#9ca3af', flexShrink: 0 }}>
              👤 {row.owner}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

// ── Sync results panel ────────────────────────────────────────────────────────
function SyncResults({ results, onClose }) {
  const { mode, total, synced, skipped, failed, results: items } = results

  const ACTION_COLOR = {
    created:   '#16a34a',
    updated:   '#1d4ed8',
    simulated: '#7c3aed',
    skipped:   '#6b7280',
    failed:    '#dc2626',
  }

  return (
    <div style={{
      marginTop: 16, padding: 20, borderRadius: 12,
      background: '#fff', border: '2px solid #7c3aed',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 14 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: '#1a1a2e' }}>
            {mode === 'sandbox' ? '🧪 Sync Dry-Run Complete' : '☁ Sync Complete'}
          </h3>
          <div style={{ fontSize: 12, color: '#6b7280', marginTop: 3 }}>
            {synced} pushed · {skipped} skipped · {failed} failed out of {total}
          </div>
        </div>
        <button onClick={onClose} style={{
          background: 'none', border: 'none', cursor: 'pointer', color: '#9ca3af', fontSize: 18,
        }}>✕</button>
      </div>

      <div style={{ maxHeight: 300, overflowY: 'auto' }}>
        {items.map((r, i) => (
          <div key={i} style={{
            display: 'flex', alignItems: 'center', gap: 10,
            padding: '7px 0', borderBottom: '1px solid #f1f5f9', fontSize: 12,
          }}>
            <span style={{ color: ACTION_COLOR[r.action] ?? '#6b7280', fontWeight: 700, width: 70 }}>
              {r.action.toUpperCase()}
            </span>
            <code style={{ fontSize: 11, background: '#f3f4f6', padding: '1px 6px', borderRadius: 4 }}>
              {r.metric_name}
            </code>
            <span style={{ color: '#6b7280', flex: 1 }}>{r.message}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────
export default function CollibraIntegration({ user }) {
  const [connStatus,  setConnStatus]  = useState(null)
  const [comparison,  setComparison]  = useState(null)
  const [syncResults, setSyncResults] = useState(null)
  const [syncing,     setSyncing]     = useState(false)
  const [loadingComp, setLoadingComp] = useState(true)
  const [error,       setError]       = useState(null)

  const loadStatus = () => {
    fetch('/api/integrations/collibra/status')
      .then(r => r.json()).then(setConnStatus).catch(() => {})
  }

  const loadComparison = () => {
    setLoadingComp(true)
    fetch('/api/integrations/collibra/compare')
      .then(r => r.json())
      .then(d => { setComparison(d); setLoadingComp(false) })
      .catch(e => { setError(e.message); setLoadingComp(false) })
  }

  useEffect(() => {
    loadStatus()
    loadComparison()
  }, [])

  const handleSync = async () => {
    setSyncing(true); setSyncResults(null)
    try {
      const resp = await apiFetch('/api/integrations/collibra/sync', { method: 'POST' })
      const data = await resp.json()
      setSyncResults(data)
    } catch (e) {
      setError(String(e))
    } finally {
      setSyncing(false)
    }
  }

  const isSteward = hasRole(user, 'data_steward', 'admin')

  return (
    <div>
      {/* Header */}
      <div style={{ marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
          <div style={{
            width: 40, height: 40, borderRadius: 10,
            background: '#7c3aed', color: '#fff',
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20,
          }}>
            ☁
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: '#1a1a2e' }}>
              Collibra Integration
            </h2>
            <p style={{ margin: 0, fontSize: 13, color: '#6b7280' }}>
              Bidirectional sync between your local semantic layer and the Collibra data catalog
            </p>
          </div>
          {isSteward && (
            <button onClick={handleSync} disabled={syncing} style={{
              marginLeft: 'auto', padding: '9px 20px', borderRadius: 8, border: 'none',
              background: syncing ? '#9ca3af' : '#7c3aed', color: '#fff',
              cursor: syncing ? 'wait' : 'pointer', fontSize: 13, fontWeight: 700,
              boxShadow: syncing ? 'none' : '0 2px 8px rgba(124,58,237,0.4)',
            }}>
              {syncing ? '⏳ Syncing…' : '☁ Push to Collibra'}
            </button>
          )}
        </div>

        {/* Connection card */}
        <ConnectionCard status={connStatus} onRetest={loadStatus} />
        {connStatus?.mode === 'sandbox' && <SetupGuide />}
      </div>

      {error && (
        <div style={{ padding: '10px 14px', borderRadius: 8, background: '#fef2f2',
                      border: '1px solid #fca5a5', color: '#dc2626', fontSize: 13, marginBottom: 16 }}>
          ⚠ {error}
        </div>
      )}

      {/* Sync results */}
      {syncResults && (
        <SyncResults results={syncResults} onClose={() => setSyncResults(null)} />
      )}

      {/* Comparison section */}
      <div style={{
        background: '#fff', borderRadius: 14, border: '1px solid #e5e7eb',
        padding: '20px 24px', marginTop: 20,
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: '#1a1a2e' }}>
              ☁ Collibra ↔ 🏠 Local Comparison
            </h3>
            <p style={{ margin: '4px 0 0', fontSize: 12, color: '#6b7280' }}>
              {comparison
                ? `${comparison.summary.total_collibra} Collibra terms · ${comparison.summary.total_local} local metrics`
                : 'Loading…'}
            </p>
          </div>
          <button onClick={loadComparison} style={{
            padding: '5px 12px', borderRadius: 6, border: '1px solid #d1d5db',
            background: '#fff', cursor: 'pointer', fontSize: 11, fontWeight: 600, color: '#374151',
          }}>
            ↻ Refresh
          </button>
        </div>

        {/* Summary mini-cards */}
        {comparison && (
          <div style={{ display: 'flex', gap: 10, marginBottom: 20 }}>
            {[
              { label: 'Matched',       value: comparison.summary.matched,       color: '#16a34a' },
              { label: 'Conflicts',     value: comparison.summary.conflicts,     color: '#dc2626' },
              { label: 'Only Collibra', value: comparison.summary.only_collibra, color: '#7c3aed' },
              { label: 'Only Local',    value: comparison.summary.only_local,    color: '#0891b2' },
            ].map(c => (
              <div key={c.label} style={{
                flex: 1, padding: '10px', borderRadius: 8, textAlign: 'center',
                background: `${c.color}08`, border: `1px solid ${c.color}20`,
              }}>
                <div style={{ fontSize: 22, fontWeight: 800, color: c.color }}>{c.value}</div>
                <div style={{ fontSize: 10, color: '#9ca3af', textTransform: 'uppercase',
                              letterSpacing: '0.07em', fontWeight: 600 }}>{c.label}</div>
              </div>
            ))}
          </div>
        )}

        {loadingComp ? (
          <div style={{ padding: '24px', textAlign: 'center', color: '#9ca3af' }}>
            Loading comparison data…
          </div>
        ) : comparison ? (
          <CompareTable data={comparison} />
        ) : null}
      </div>

      {/* How it works */}
      <div style={{
        marginTop: 20, padding: '14px 18px', borderRadius: 10,
        background: '#f0f9ff', border: '1px solid #bae6fd', fontSize: 12, color: '#0369a1',
      }}>
        <strong>How the sync works:</strong> When you approve a metric, its status is pushed to
        Collibra as <code>ACCEPTED</code>. When you deprecate it, it becomes <code>OBSOLETE</code>.
        Concepts that exist in Collibra but not locally are shown in the
        <strong> "Only in Collibra"</strong> tab — a steward can import them into the local ontology.
        In <strong>sandbox mode</strong> all API calls are simulated — no real data is changed.
      </div>
    </div>
  )
}
