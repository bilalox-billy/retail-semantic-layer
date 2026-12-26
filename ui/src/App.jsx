import { useState, useEffect } from 'react'
import MetricRegistry from './components/MetricRegistry.jsx'
import MetricDetail from './components/MetricDetail.jsx'
import MetricEditor from './components/MetricEditor.jsx'
import MetricWizard from './components/MetricWizard.jsx'
import GovernanceDashboard from './components/GovernanceDashboard.jsx'
import AuditLog from './components/AuditLog.jsx'
import QueryPlayground from './components/QueryPlayground.jsx'
import ApprovalQueue from './components/ApprovalQueue.jsx'

export default function App() {
  // view: 'registry' | 'detail' | 'new' | 'edit' | 'governance' | 'audit' | 'query' | 'approvals'
  const [view, setView]         = useState('registry')
  const [selected, setSelected] = useState(null)   // metric object for detail/edit

  const goRegistry   = () => { setView('registry');   setSelected(null) }
  const goGovernance = () => { setView('governance');  setSelected(null) }
  const goAudit      = () => { setView('audit');       setSelected(null) }
  const goQuery      = () => { setView('query');       setSelected(null) }
  const goApprovals  = () => { setView('approvals');   setSelected(null) }

  // Approval badge count — poll every 30s
  const [pendingCount, setPendingCount] = useState(0)
  useEffect(() => {
    const poll = () => fetch('/api/approval-queue').then(r => r.json())
      .then(d => setPendingCount(d.length)).catch(() => {})
    poll()
    const id = setInterval(poll, 30000)
    return () => clearInterval(id)
  }, [])

  // Called by GovernanceDashboard when user clicks "Assign owner →" on a gap
  const handleCreateForConcept = (conceptUri, conceptLabel) => {
    setSelected({ _prefill_concept: conceptUri, _prefill_concept_label: conceptLabel })
    setView('new')
  }

  // Called by GovernanceDashboard when user clicks "Edit metric →" on a DRAFT gap
  const handleEditDraft = (name) => {
    setSelected({ name })
    setView('detail')   // go to detail first; user can click Edit from there
  }

  // Called by GovernanceDashboard when user clicks "View metric →"
  const handleViewMetric = (name) => {
    setSelected({ name })
    setView('detail')
  }

  const navBtn = (label, active, onClick) => (
    <button
      onClick={onClick}
      style={{
        padding: '6px 14px', borderRadius: 6, fontSize: 13, fontWeight: 600,
        cursor: 'pointer', border: 'none',
        background: active ? '#fff' : 'transparent',
        color: active ? '#1a1a2e' : 'rgba(255,255,255,0.65)',
      }}
    >
      {label}
    </button>
  )

  return (
    <div style={{ minHeight: '100vh', background: '#f5f6fa' }}>
      <header style={{
        background: '#1a1a2e',
        color: '#fff',
        padding: '14px 32px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
      }}>
        {/* Left: logo + nav */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.5px', cursor: 'pointer' }}
            onClick={goRegistry}
          >
            ⬡ Semantic Layer
          </span>
          <span style={{ opacity: 0.3, margin: '0 12px' }}>|</span>
          {navBtn('Metrics',    view === 'registry',   goRegistry)}
          {navBtn('Governance', view === 'governance', goGovernance)}
          {navBtn('Playground', view === 'query',      goQuery)}
          {/* Approvals with live badge */}
          <button onClick={goApprovals} style={{
            padding: '6px 14px', borderRadius: 6, fontSize: 13, fontWeight: 600,
            cursor: 'pointer', border: 'none', position: 'relative',
            background: view === 'approvals' ? '#fff' : 'transparent',
            color: view === 'approvals' ? '#1a1a2e' : 'rgba(255,255,255,0.65)',
          }}>
            Approvals
            {pendingCount > 0 && (
              <span style={{
                position: 'absolute', top: 2, right: 2,
                width: 16, height: 16, borderRadius: '50%',
                background: '#f97316', color: '#fff',
                fontSize: 9, fontWeight: 800,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>{pendingCount}</span>
            )}
          </button>
          {navBtn('Audit Log',  view === 'audit',      goAudit)}
        </div>

        {/* Right: breadcrumb + action */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ opacity: 0.6, fontSize: 13 }}>
            {view === 'registry'   && ''}
            {view === 'governance' && ''}
            {view === 'detail'     && selected?.name}
            {view === 'new'        && 'New Metric'}
            {view === 'edit'       && `Edit — ${selected?.name}`}
          </span>

          {view === 'registry' && (
            <button onClick={() => setView('new')} style={{
              padding: '7px 16px', borderRadius: 8,
              background: '#fff', color: '#1a1a2e',
              border: 'none', cursor: 'pointer', fontSize: 13, fontWeight: 600,
            }}>
              + New Metric
            </button>
          )}
        </div>
      </header>

      <main style={{ maxWidth: 1100, margin: '0 auto', padding: '32px 24px' }}>
        {view === 'registry' && (
          <MetricRegistry
            onSelect={(name) => { setSelected({ name }); setView('detail') }}
          />
        )}

        {view === 'governance' && (
          <GovernanceDashboard
            onCreateForConcept={handleCreateForConcept}
            onEditDraft={handleEditDraft}
            onViewMetric={handleViewMetric}
          />
        )}

        {view === 'audit' && (
          <AuditLog onViewMetric={handleViewMetric} />
        )}

        {view === 'query' && (
          <QueryPlayground />
        )}

        {view === 'approvals' && (
          <ApprovalQueue onViewMetric={handleViewMetric} />
        )}

        {view === 'detail' && (
          <MetricDetail
            name={selected?.name}
            onBack={goRegistry}
            onEdit={(metric) => { setSelected(metric); setView('edit') }}
            onGoApprovals={goApprovals}
          />
        )}

        {view === 'new' && (
          <MetricWizard
            onSaved={goRegistry}
            onCancel={goRegistry}
          />
        )}

        {view === 'edit' && (
          <MetricEditor
            existing={selected}
            onSaved={goRegistry}
            onCancel={() => setView('detail')}
          />
        )}
      </main>
    </div>
  )
}
