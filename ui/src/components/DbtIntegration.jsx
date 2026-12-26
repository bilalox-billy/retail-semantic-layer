/**
 * TICKET-019: dbt integration dashboard.
 *
 * Shows the dbt connection status (demo / live / offline), lists available
 * models from the manifest, and lets data stewards run the entity import.
 */
import { useState, useEffect, useCallback } from 'react'
import { apiFetch, hasRole } from '../api.js'

// ── Colour palette ────────────────────────────────────────────────────────────
const MODE_CONFIG = {
  demo:    { icon: '🧪', label: 'Demo mode',    bg: '#fffbeb', border: '#fcd34d', text: '#92400e' },
  live:    { icon: '🟢', label: 'Live',          bg: '#f0fdf4', border: '#86efac', text: '#166534' },
  offline: { icon: '🔴', label: 'Offline',       bg: '#fef2f2', border: '#fca5a5', text: '#991b1b' },
}

const MAT_COLORS = {
  table:  { bg: '#eff6ff', color: '#1d4ed8' },
  view:   { bg: '#f0fdf4', color: '#166534' },
  source: { bg: '#faf5ff', color: '#7c3aed' },
  incremental: { bg: '#fff7ed', color: '#c2410c' },
}

const ACTION_COLORS = {
  imported:  { bg: '#f0fdf4', color: '#166534' },
  simulated: { bg: '#fffbeb', color: '#92400e' },
  failed:    { bg: '#fef2f2', color: '#991b1b' },
  skipped:   { bg: '#f8fafc', color: '#64748b' },
}

// ── Sub-components ────────────────────────────────────────────────────────────

function Badge({ children, style }) {
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center',
      padding: '2px 8px', borderRadius: 20,
      fontSize: 11, fontWeight: 700, letterSpacing: '0.03em',
      ...style,
    }}>
      {children}
    </span>
  )
}

function StatusCard({ status, onImport, importing, user }) {
  if (!status) return null
  const cfg = MODE_CONFIG[status.mode] ?? MODE_CONFIG.offline
  const canImport = hasRole(user, 'data_steward', 'admin')

  return (
    <div style={{
      background: cfg.bg, border: `1px solid ${cfg.border}`,
      borderRadius: 12, padding: 20, marginBottom: 24,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <span style={{ fontSize: 28 }}>{cfg.icon}</span>
        <div>
          <div style={{ fontSize: 16, fontWeight: 700, color: cfg.text }}>
            dbt Integration — {cfg.label}
          </div>
          <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>
            {status.mode === 'demo'
              ? 'Using built-in retail demo manifest. Set DBT_PROJECT_PATH to connect a real project.'
              : status.mode === 'live'
              ? `Connected to: ${status.manifest_path}`
              : 'Manifest not found. Check DBT_PROJECT_PATH or run dbt compile first.'}
          </div>
        </div>
      </div>

      {/* Stats row */}
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 16 }}>
        {[
          ['dbt version',   status.dbt_version ?? '—'],
          ['Project',       status.project_name ?? '—'],
          ['Models found',  status.models_available],
          ['Entities imported', status.output_entity_count],
          ['Last import',   status.output_last_modified
            ? new Date(status.output_last_modified).toLocaleString()
            : 'Never'],
        ].map(([label, val]) => (
          <div key={label} style={{
            background: 'rgba(255,255,255,0.7)', borderRadius: 8, padding: '8px 14px',
            minWidth: 100,
          }}>
            <div style={{ fontSize: 10, color: '#9ca3af', fontWeight: 600, textTransform: 'uppercase' }}>{label}</div>
            <div style={{ fontSize: 15, fontWeight: 700, color: '#1a1a2e' }}>{val}</div>
          </div>
        ))}
      </div>

      {/* Import button */}
      {canImport ? (
        <button
          onClick={onImport}
          disabled={importing || status.mode === 'offline'}
          style={{
            padding: '9px 20px', borderRadius: 8, border: 'none',
            background: status.mode === 'offline' ? '#e5e7eb' : '#1a1a2e',
            color: status.mode === 'offline' ? '#9ca3af' : '#fff',
            fontWeight: 700, fontSize: 13, cursor: status.mode === 'offline' ? 'not-allowed' : 'pointer',
          }}
        >
          {importing ? '⏳ Importing…' : '⬇️  Import dbt Models'}
        </button>
      ) : (
        <div style={{ fontSize: 12, color: '#9ca3af' }}>
          🔒 Import requires Data Steward or Admin role.
        </div>
      )}
    </div>
  )
}

function SetupGuide({ expanded, onToggle }) {
  return (
    <div style={{
      background: '#f8fafc', border: '1px solid #e2e8f0',
      borderRadius: 12, marginBottom: 24, overflow: 'hidden',
    }}>
      <button
        onClick={onToggle}
        style={{
          width: '100%', padding: '14px 20px',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          background: 'none', border: 'none', cursor: 'pointer',
          fontSize: 13, fontWeight: 700, color: '#374151',
        }}
      >
        <span>🔧 Connect to a Real dbt Project</span>
        <span style={{ opacity: 0.5 }}>{expanded ? '▲' : '▼'}</span>
      </button>
      {expanded && (
        <div style={{ padding: '0 20px 20px', fontSize: 13, lineHeight: 1.7, color: '#374151' }}>
          <p style={{ margin: '0 0 12px' }}>
            Set the <code style={{ background: '#e5e7eb', padding: '1px 5px', borderRadius: 4 }}>DBT_PROJECT_PATH</code> environment
            variable to the root of your dbt project, then restart the API:
          </p>
          <pre style={{
            background: '#1a1a2e', color: '#a3e635', padding: 14, borderRadius: 8,
            fontSize: 12, overflowX: 'auto', margin: '0 0 12px',
          }}>{`# 1. Build your dbt project (generates target/manifest.json)
dbt compile

# 2. Start the API with your dbt project path
DBT_PROJECT_PATH=../my_dbt_project \\
  uv run uvicorn sl.api:app --reload --port 8001

# 3. Click "Import dbt Models" in this UI
#    — or run from the command line:
python -m sl.import_dbt --project ../my_dbt_project`}</pre>
          <p style={{ margin: 0, fontSize: 12, color: '#6b7280' }}>
            💡 The importer reads <code style={{ background: '#e5e7eb', padding: '1px 4px', borderRadius: 3 }}>target/manifest.json</code> produced
            by <code style={{ background: '#e5e7eb', padding: '1px 4px', borderRadius: 3 }}>dbt compile</code> or <code style={{ background: '#e5e7eb', padding: '1px 4px', borderRadius: 3 }}>dbt run</code>.
            FK relationships are inferred from <code style={{ background: '#e5e7eb', padding: '1px 4px', borderRadius: 3 }}>*_id</code> column names automatically.
          </p>
        </div>
      )}
    </div>
  )
}

function ModelCard({ model, isImported }) {
  const matCfg = MAT_COLORS[model.materialized] ?? MAT_COLORS.view
  return (
    <div style={{
      background: '#fff', border: '1px solid #e5e7eb',
      borderRadius: 10, padding: '12px 16px',
      display: 'flex', flexDirection: 'column', gap: 6,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 14, fontWeight: 700, color: '#1a1a2e', flex: 1 }}>
          {model.name}
        </span>
        {isImported && (
          <Badge style={{ background: '#f0fdf4', color: '#166534' }}>✓ imported</Badge>
        )}
      </div>

      <div style={{ fontSize: 11, color: '#6b7280', lineHeight: 1.4 }}>
        {model.description?.slice(0, 100)}{model.description?.length > 100 ? '…' : ''}
      </div>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <Badge style={{ background: matCfg.bg, color: matCfg.color }}>
          {model.materialized}
        </Badge>
        <Badge style={{ background: '#f1f5f9', color: '#475569' }}>
          {model.n_columns} cols
        </Badge>
        {model.n_joins > 0 && (
          <Badge style={{ background: '#eff6ff', color: '#1d4ed8' }}>
            {model.n_joins} joins
          </Badge>
        )}
        {model.tags?.map(t => (
          <Badge key={t} style={{ background: '#faf5ff', color: '#7c3aed' }}>{t}</Badge>
        ))}
      </div>

      <div style={{ fontSize: 11, color: '#9ca3af' }}>
        LinkML class: <code>{model.linkml_class}</code>
      </div>
    </div>
  )
}

function ImportResults({ results, onClose }) {
  if (!results) return null
  return (
    <div style={{
      background: '#f0fdf4', border: '1px solid #86efac',
      borderRadius: 12, padding: 20, marginBottom: 24,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <div style={{ fontWeight: 700, color: '#166534', fontSize: 15 }}>
          ✓ Import complete — {results.imported} entities imported
          {results.mode === 'demo' ? ' (demo)' : ''}
        </div>
        <button onClick={onClose} style={{
          background: 'none', border: 'none', cursor: 'pointer',
          fontSize: 16, color: '#6b7280', padding: '0 4px',
        }}>✕</button>
      </div>

      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
        gap: 8,
      }}>
        {results.results?.map(r => {
          const cfg = ACTION_COLORS[r.action] ?? ACTION_COLORS.skipped
          return (
            <div key={r.entity_name} style={{
              background: cfg.bg, borderRadius: 7,
              padding: '8px 12px', fontSize: 12,
            }}>
              <div style={{ fontWeight: 700, color: cfg.color }}>{r.entity_name}</div>
              <div style={{ color: '#6b7280', marginTop: 2 }}>{r.message}</div>
            </div>
          )
        })}
      </div>

      <div style={{ marginTop: 12, fontSize: 12, color: '#6b7280' }}>
        💡 Restart the API or use the Import button again to pick up the entities
        in metric / measure editors.
      </div>
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

export default function DbtIntegration({ user }) {
  const [status,       setStatus]       = useState(null)
  const [models,       setModels]       = useState([])
  const [importedEntities, setImportedEntities] = useState([])
  const [importResults, setImportResults] = useState(null)
  const [loading,      setLoading]      = useState(true)
  const [importing,    setImporting]    = useState(false)
  const [error,        setError]        = useState(null)
  const [setupOpen,    setSetupOpen]    = useState(false)
  const [filterTag,    setFilterTag]    = useState('all')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [st, md, ent] = await Promise.all([
        apiFetch('/api/integrations/dbt/status').then(r => r.json()),
        apiFetch('/api/integrations/dbt/models').then(r => r.json()),
        apiFetch('/api/integrations/dbt/entities').then(r => r.json()),
      ])
      setStatus(st)
      setModels(md.models ?? [])
      setImportedEntities(ent.entities ?? [])
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const handleImport = async () => {
    setImporting(true)
    setError(null)
    try {
      const r = await apiFetch('/api/integrations/dbt/import', { method: 'POST' })
      if (!r.ok) {
        const d = await r.json()
        throw new Error(d.detail ?? 'Import failed')
      }
      const data = await r.json()
      setImportResults(data)
      await load()   // refresh status + entities
    } catch (e) {
      setError(e.message)
    } finally {
      setImporting(false)
    }
  }

  // ── Filter helpers ─────────────────────────────────────────────────────────
  const allTags = ['all', ...new Set(models.flatMap(m => m.tags ?? []))]
  const importedNames = new Set(importedEntities.map(e => e.name))

  const filteredModels = filterTag === 'all'
    ? models
    : models.filter(m => m.tags?.includes(filterTag))

  // ── Render ─────────────────────────────────────────────────────────────────
  if (loading) return (
    <div style={{ padding: 40, textAlign: 'center', color: '#6b7280' }}>
      Loading dbt integration…
    </div>
  )

  if (error) return (
    <div style={{ padding: 32 }}>
      <div style={{ color: '#dc2626', fontWeight: 700, marginBottom: 8 }}>Error</div>
      <div style={{ color: '#6b7280', fontSize: 13 }}>{error}</div>
      <button onClick={load} style={{
        marginTop: 12, padding: '8px 16px', borderRadius: 7,
        background: '#1a1a2e', color: '#fff', border: 'none', cursor: 'pointer',
      }}>Retry</button>
    </div>
  )

  return (
    <div>
      {/* Page header */}
      <div style={{ marginBottom: 24 }}>
        <h2 style={{ margin: '0 0 4px', fontSize: 22, color: '#1a1a2e' }}>
          🔷 dbt Integration
        </h2>
        <p style={{ margin: 0, fontSize: 13, color: '#6b7280' }}>
          Import dbt models as semantic layer entities. Infers FK join relationships
          automatically from <code>*_id</code> column naming conventions.
        </p>
      </div>

      {/* Status card */}
      <StatusCard
        status={status}
        onImport={handleImport}
        importing={importing}
        user={user}
      />

      {/* Import results */}
      <ImportResults results={importResults} onClose={() => setImportResults(null)} />

      {/* Setup guide */}
      <SetupGuide expanded={setupOpen} onToggle={() => setSetupOpen(o => !o)} />

      {/* Models list */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        marginBottom: 12,
      }}>
        <h3 style={{ margin: 0, fontSize: 15, color: '#374151' }}>
          Available Models ({models.length})
        </h3>
        {/* Tag filter pills */}
        <div style={{ display: 'flex', gap: 6 }}>
          {allTags.map(tag => (
            <button
              key={tag}
              onClick={() => setFilterTag(tag)}
              style={{
                padding: '4px 10px', borderRadius: 20, border: 'none',
                fontSize: 11, fontWeight: 600, cursor: 'pointer',
                background: filterTag === tag ? '#1a1a2e' : '#e5e7eb',
                color: filterTag === tag ? '#fff' : '#374151',
              }}
            >
              {tag}
            </button>
          ))}
        </div>
      </div>

      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
        gap: 12, marginBottom: 32,
      }}>
        {filteredModels.map(m => (
          <ModelCard
            key={m.name}
            model={m}
            isImported={importedNames.has(m.name)}
          />
        ))}
        {filteredModels.length === 0 && (
          <div style={{ color: '#9ca3af', fontSize: 13, gridColumn: '1 / -1', padding: 20 }}>
            No models match this filter.
          </div>
        )}
      </div>

      {/* Imported entities */}
      {importedEntities.length > 0 && (
        <div>
          <h3 style={{ fontSize: 15, color: '#374151', margin: '0 0 12px' }}>
            Merged Entities ({importedEntities.length})
          </h3>
          <p style={{ fontSize: 12, color: '#6b7280', margin: '0 0 12px' }}>
            These entities are merged into the semantic layer compiler and
            available for new measure/metric definitions.
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: '#f8fafc' }}>
                  {['Entity Name', 'LinkML Class', 'Joins', 'Materialized', 'Tags'].map(h => (
                    <th key={h} style={{
                      padding: '8px 12px', textAlign: 'left',
                      fontSize: 11, fontWeight: 700, color: '#6b7280',
                      textTransform: 'uppercase', letterSpacing: '0.05em',
                      borderBottom: '1px solid #e5e7eb',
                    }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {importedEntities.map((e, i) => {
                  const matCfg = MAT_COLORS[e.dbt_materialized] ?? MAT_COLORS.view
                  return (
                    <tr key={e.name} style={{ background: i % 2 === 0 ? '#fff' : '#f9fafb' }}>
                      <td style={{ padding: '8px 12px', fontWeight: 600, color: '#1a1a2e' }}>
                        {e.name}
                      </td>
                      <td style={{ padding: '8px 12px', color: '#6b7280' }}>
                        <code>{e.linkml_class}</code>
                      </td>
                      <td style={{ padding: '8px 12px', color: '#6b7280' }}>
                        {e.joins?.length ?? 0}
                      </td>
                      <td style={{ padding: '8px 12px' }}>
                        {e.dbt_materialized && (
                          <Badge style={{ background: matCfg.bg, color: matCfg.color }}>
                            {e.dbt_materialized}
                          </Badge>
                        )}
                      </td>
                      <td style={{ padding: '8px 12px' }}>
                        {(e.dbt_tags ?? []).map(t => (
                          <Badge key={t} style={{ background: '#faf5ff', color: '#7c3aed', marginRight: 4 }}>
                            {t}
                          </Badge>
                        ))}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
