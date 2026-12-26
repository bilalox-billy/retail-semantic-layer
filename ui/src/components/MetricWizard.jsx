import { useEffect, useState } from 'react'

// ─────────────────────────────────────────────────────────────────────────────
// Shared style helpers
// ─────────────────────────────────────────────────────────────────────────────
const inp = (err) => ({
  width: '100%', padding: '9px 12px', borderRadius: 7, fontSize: 14,
  border: `1px solid ${err ? '#fca5a5' : '#d1d5db'}`,
  outline: 'none', background: err ? '#fff5f5' : '#fff', boxSizing: 'border-box',
})
const sel = (err) => ({ ...inp(err), cursor: 'pointer' })

function Label({ text, required, hint, error }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <label style={{
        display: 'block', fontSize: 11, fontWeight: 700,
        textTransform: 'uppercase', letterSpacing: '0.06em',
        color: error ? '#dc2626' : '#6b7280', marginBottom: 5,
      }}>
        {text}{required && <span style={{ color: '#dc2626' }}> *</span>}
      </label>
    </div>
  )
}

function Field({ label, required, hint, error, children }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <label style={{
        display: 'block', fontSize: 11, fontWeight: 700,
        textTransform: 'uppercase', letterSpacing: '0.06em',
        color: error ? '#dc2626' : '#6b7280', marginBottom: 5,
      }}>
        {label}{required && <span style={{ color: '#dc2626' }}> *</span>}
      </label>
      {children}
      {hint  && !error && <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 3 }}>{hint}</p>}
      {error && <p style={{ fontSize: 11, color: '#dc2626',  marginTop: 3 }}>{error}</p>}
    </div>
  )
}

function Card({ children, style = {} }) {
  return (
    <div style={{
      background: '#fff', borderRadius: 12, padding: 24,
      boxShadow: '0 1px 6px rgba(0,0,0,0.08)', ...style,
    }}>
      {children}
    </div>
  )
}

function InfoBox({ color = '#eff6ff', border = '#bfdbfe', textColor = '#1e40af', icon = 'ℹ', children }) {
  return (
    <div style={{
      background: color, border: `1px solid ${border}`, borderRadius: 8,
      padding: '12px 14px', marginBottom: 20, fontSize: 13, color: textColor,
      display: 'flex', gap: 10, alignItems: 'flex-start',
    }}>
      <span style={{ fontSize: 16, lineHeight: 1.3 }}>{icon}</span>
      <div>{children}</div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Step indicator
// ─────────────────────────────────────────────────────────────────────────────
const STEPS = [
  { id: 1, label: 'Concept',        icon: '🧭' },
  { id: 2, label: 'Measure',        icon: '🔢' },
  { id: 3, label: 'Metric Details', icon: '📋' },
  { id: 4, label: 'Review & Save',  icon: '✅' },
]

function StepBar({ current }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', marginBottom: 32 }}>
      {STEPS.map((s, i) => {
        const done    = s.id < current
        const active  = s.id === current
        const future  = s.id > current
        return (
          <div key={s.id} style={{ display: 'flex', alignItems: 'center', flex: i < STEPS.length - 1 ? 1 : 'none' }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 80 }}>
              <div style={{
                width: 36, height: 36, borderRadius: '50%', display: 'flex',
                alignItems: 'center', justifyContent: 'center',
                fontSize: done ? 16 : 13, fontWeight: 700,
                background: done ? '#16a34a' : active ? '#1a1a2e' : '#e5e7eb',
                color: done || active ? '#fff' : '#9ca3af',
                border: active ? '2px solid #1a1a2e' : 'none',
                transition: 'all 0.2s',
              }}>
                {done ? '✓' : s.icon}
              </div>
              <span style={{
                marginTop: 6, fontSize: 11, fontWeight: 600,
                color: done ? '#16a34a' : active ? '#1a1a2e' : '#9ca3af',
                whiteSpace: 'nowrap',
              }}>
                {s.label}
              </span>
            </div>
            {i < STEPS.length - 1 && (
              <div style={{
                flex: 1, height: 2, margin: '0 8px', marginBottom: 20,
                background: done ? '#16a34a' : '#e5e7eb', transition: 'background 0.3s',
              }} />
            )}
          </div>
        )
      })}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 1 — Concept
// ─────────────────────────────────────────────────────────────────────────────
function StepConcept({ data, onChange, errors }) {
  const { mode, existing, newConcept, concepts } = data

  return (
    <div>
      <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>Step 1 — Ontology Concept</h2>
      <p style={{ color: '#6b7280', fontSize: 14, marginBottom: 20 }}>
        A concept is the <em>business meaning</em> of this metric — the "what" without any maths.
        It lives in the ontology and appears on the Governance Dashboard.
      </p>

      <InfoBox icon="🧭" color="#eff6ff" border="#bfdbfe" textColor="#1e40af">
        <strong>Why it matters:</strong> Concepts let the business say "we need a Net Revenue metric"
        before any SQL is written. The Governance Dashboard tracks which concepts have certified metrics.
      </InfoBox>

      {/* Mode toggle */}
      <div style={{ display: 'flex', gap: 12, marginBottom: 20 }}>
        {[
          { id: 'existing', label: '📂  Pick existing concept', desc: 'Use a concept already in the ontology' },
          { id: 'new',      label: '✨  Define new concept',    desc: 'Add a new concept to retail.ttl' },
        ].map(opt => (
          <button key={opt.id} type="button"
            onClick={() => onChange({ mode: opt.id })}
            style={{
              flex: 1, padding: '14px 16px', borderRadius: 10, cursor: 'pointer', textAlign: 'left',
              border: `2px solid ${mode === opt.id ? '#1a1a2e' : '#e5e7eb'}`,
              background: mode === opt.id ? '#1a1a2e' : '#fff',
              color: mode === opt.id ? '#fff' : '#374151',
            }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>{opt.label}</div>
            <div style={{ fontSize: 12, opacity: 0.7, marginTop: 3 }}>{opt.desc}</div>
          </button>
        ))}
      </div>

      {/* Pick existing */}
      {mode === 'existing' && (
        <Card>
          <Field label="Concept" required error={errors.concept}>
            <select value={existing} style={sel(errors.concept)}
              onChange={e => onChange({ existing: e.target.value })}>
              <option value="">— select a concept —</option>
              {concepts.map(c => (
                <option key={c.uri} value={c.uri.includes('#') ? 'rtl:' + c.uri.split('#').pop() : c.uri}>
                  {c.label}{c.definition ? ` — ${c.definition.slice(0, 60)}…` : ''}
                </option>
              ))}
            </select>
          </Field>
          {existing && (() => {
            const c = concepts.find(c =>
              (c.uri.includes('#') ? 'rtl:' + c.uri.split('#').pop() : c.uri) === existing)
            return c?.definition ? (
              <InfoBox icon="📖" color="#f0fdf4" border="#86efac" textColor="#15803d">
                <strong>{c.label}</strong><br />{c.definition}
              </InfoBox>
            ) : null
          })()}
        </Card>
      )}

      {/* Define new */}
      {mode === 'new' && (
        <Card>
          <InfoBox icon="✨" color="#fdf4ff" border="#e9d5ff" textColor="#7c3aed">
            This will append a new <code>skos:Concept</code> to <code>retail.ttl</code> with its own git commit.
          </InfoBox>

          <Field label="Local name (CamelCase)" required error={errors.nc_local_name}
            hint="Becomes rtl:YourName — e.g. DiscountRate, UnitsSold">
            <input value={newConcept.local_name} style={inp(errors.nc_local_name)}
              placeholder="DiscountRate"
              onChange={e => onChange({ newConcept: { ...newConcept, local_name: e.target.value } })} />
          </Field>
          <Field label="Preferred label" required error={errors.nc_pref_label}
            hint="Human label shown everywhere — e.g. 'Discount rate'">
            <input value={newConcept.pref_label} style={inp(errors.nc_pref_label)}
              placeholder="Discount rate"
              onChange={e => onChange({ newConcept: { ...newConcept, pref_label: e.target.value } })} />
          </Field>
          <Field label="Definition" required error={errors.nc_definition}
            hint="One sentence: what does this KPI mean to the business?">
            <textarea value={newConcept.definition} rows={2}
              style={{ ...inp(errors.nc_definition), resize: 'vertical', fontFamily: 'inherit' }}
              placeholder="Proportion of gross revenue given away as line discounts on completed orders."
              onChange={e => onChange({ newConcept: { ...newConcept, definition: e.target.value } })} />
          </Field>
          <Field label="Alt labels / synonyms" hint="Comma-separated — e.g. discount depth, markdown rate">
            <input value={newConcept.alt_labels} style={inp()}
              placeholder="discount depth, markdown rate"
              onChange={e => onChange({ newConcept: { ...newConcept, alt_labels: e.target.value } })} />
          </Field>
        </Card>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 2 — Measure
// ─────────────────────────────────────────────────────────────────────────────
const AGG_OPTIONS = ['SUM', 'COUNT', 'COUNT_DISTINCT', 'AVG', 'MIN', 'MAX']

function MeasurePicker({ label, required, value, onChange, mode, onModeChange, newData, onNewData, measures, entities, dimensions, errors, prefix }) {
  // Columns for the currently selected entity
  const entityColumns = (entities.find(e => e.name === newData.entity)?.columns ?? [])

  // Filter dimension allowed values
  const selDim = dimensions.find(d => d.name === newData.filter_dimension)
  const filterValues = selDim?.allowed_values ?? []
  return (
    <div style={{ marginBottom: 24 }}>
      <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase',
                    letterSpacing: '0.06em', color: '#6b7280', marginBottom: 8 }}>
        {label}{required && <span style={{ color: '#dc2626' }}> *</span>}
      </div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        {[
          { id: 'existing', label: '📂  Pick existing' },
          { id: 'new',      label: '✨  Define new' },
        ].map(opt => (
          <button key={opt.id} type="button" onClick={() => onModeChange(opt.id)}
            style={{
              padding: '6px 14px', borderRadius: 6, fontSize: 12, fontWeight: 600,
              cursor: 'pointer', border: '1px solid #d1d5db',
              background: mode === opt.id ? '#1a1a2e' : '#fff',
              color: mode === opt.id ? '#fff' : '#374151',
            }}>
            {opt.label}
          </button>
        ))}
      </div>

      {mode === 'existing' && (
        <div>
          <select value={value} style={sel(errors[`${prefix}_measure`])}
            onChange={e => onChange(e.target.value)}>
            <option value="">— select measure —</option>
            {measures.map(m => (
              <option key={m.name} value={m.name}>
                {m.name}  ({m.aggregation}  of  {m.expression}  on  {m.entity})
              </option>
            ))}
          </select>
          {errors[`${prefix}_measure`] && (
            <p style={{ fontSize: 11, color: '#dc2626', marginTop: 3 }}>{errors[`${prefix}_measure`]}</p>
          )}
        </div>
      )}

      {mode === 'new' && (
        <div style={{ background: '#f0f9ff', border: '1px solid #bae6fd',
                      borderRadius: 8, padding: 14 }}>
          <p style={{ fontSize: 11, color: '#0369a1', marginBottom: 10, fontWeight: 600 }}>
            NEW MEASURE — saved to retail_metrics.yaml with its own git commit
          </p>
          <Field label="Measure name" required error={errors[`${prefix}_nm_name`]}
            hint="Lowercase with underscores — e.g. total_discount">
            <input value={newData.name} style={inp(errors[`${prefix}_nm_name`])}
              placeholder="total_discount"
              onChange={e => onNewData({ ...newData, name: e.target.value })} />
          </Field>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {/* Entity dropdown */}
            <Field label="Entity (table)" required error={errors[`${prefix}_nm_entity`]}>
              <select value={newData.entity} style={sel(errors[`${prefix}_nm_entity`])}
                onChange={e => onNewData({ ...newData, entity: e.target.value, expression: '' })}>
                <option value="">— select table —</option>
                {entities.map(e => (
                  <option key={e.name} value={e.name}>{e.name}  ({e.linkml_class})</option>
                ))}
              </select>
            </Field>
            {/* Aggregation dropdown */}
            <Field label="Aggregation" required>
              <select value={newData.aggregation} style={sel()}
                onChange={e => onNewData({ ...newData, aggregation: e.target.value })}>
                {AGG_OPTIONS.map(a => <option key={a} value={a}>{a}</option>)}
              </select>
            </Field>
          </div>

          {/* Expression — column dropdown if entity selected, else free text */}
          <Field label="Column / Expression" required error={errors[`${prefix}_nm_expr`]}
            hint={entityColumns.length ? 'Pick a column, or type a formula like quantity * unit_price' : 'Select an entity first'}>
            {entityColumns.length > 0 ? (
              <div style={{ display: 'flex', gap: 8 }}>
                <select
                  value={entityColumns.some(c => c.name === newData.expression) ? newData.expression : '__custom__'}
                  style={{ ...sel(errors[`${prefix}_nm_expr`]), flex: '0 0 55%' }}
                  onChange={e => {
                    if (e.target.value !== '__custom__') onNewData({ ...newData, expression: e.target.value })
                    else onNewData({ ...newData, expression: '' })
                  }}>
                  <option value="__custom__">✏ Custom formula…</option>
                  {entityColumns.map(c => (
                    <option key={c.name} value={c.name}>{c.name}  ({c.range})</option>
                  ))}
                </select>
                <input
                  value={newData.expression}
                  style={{ ...inp(errors[`${prefix}_nm_expr`]), flex: 1 }}
                  placeholder="quantity * unit_price"
                  onChange={e => onNewData({ ...newData, expression: e.target.value })} />
              </div>
            ) : (
              <input value={newData.expression} style={inp(errors[`${prefix}_nm_expr`])}
                placeholder="discount"
                onChange={e => onNewData({ ...newData, expression: e.target.value })} />
            )}
          </Field>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {/* Filter dimension dropdown */}
            <Field label="Filter dimension" hint="Optional — restricts which rows are aggregated">
              <select value={newData.filter_dimension} style={sel()}
                onChange={e => onNewData({ ...newData, filter_dimension: e.target.value, filter_values: '' })}>
                <option value="">— none —</option>
                {dimensions.map(d => (
                  <option key={d.name} value={d.name}>{d.name}  ({d.type})</option>
                ))}
              </select>
            </Field>
            {/* Filter values — multi-checkbox for CATEGORICAL, free text otherwise */}
            <Field label="Filter values"
              hint={filterValues.length ? 'Check the values to include' : 'Comma-separated values'}>
              {filterValues.length > 0 ? (
                <div style={{ border: '1px solid #d1d5db', borderRadius: 7, padding: '6px 10px',
                              background: '#fff', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {filterValues.map(v => {
                    const selected = (newData.filter_values || '').split(',').map(s => s.trim()).includes(v)
                    return (
                      <label key={v} style={{
                        display: 'flex', alignItems: 'center', gap: 4,
                        fontSize: 12, cursor: 'pointer', userSelect: 'none',
                        padding: '3px 8px', borderRadius: 12,
                        background: selected ? '#dbeafe' : '#f3f4f6',
                        color: selected ? '#1d4ed8' : '#374151',
                        border: `1px solid ${selected ? '#93c5fd' : '#e5e7eb'}`,
                      }}>
                        <input type="checkbox" checked={selected} style={{ display: 'none' }}
                          onChange={() => {
                            const current = (newData.filter_values || '').split(',').map(s => s.trim()).filter(Boolean)
                            const next = selected ? current.filter(x => x !== v) : [...current, v]
                            onNewData({ ...newData, filter_values: next.join(', ') })
                          }} />
                        {v}
                      </label>
                    )
                  })}
                </div>
              ) : (
                <input value={newData.filter_values} style={inp()}
                  placeholder="COMPLETED"
                  onChange={e => onNewData({ ...newData, filter_values: e.target.value })} />
              )}
            </Field>
          </div>
        </div>
      )}
    </div>
  )
}

function StepMeasure({ data, onChange, errors }) {
  const { metricType, simpleMeasureMode, simpleMeasure, simpleNewMeasure,
          numMode, numMeasure, numNewMeasure,
          denMode, denMeasure, denNewMeasure,
          measures, entities, dimensions } = data

  return (
    <div>
      <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>Step 2 — Measure</h2>
      <p style={{ color: '#6b7280', fontSize: 14, marginBottom: 20 }}>
        A measure is the aggregation building-block — a SQL expression + aggregation function (SUM, AVG, COUNT…).
        Metrics reference measures; measures can be reused across multiple metrics.
      </p>

      <InfoBox icon="🔢" color="#fff7ed" border="#fed7aa" textColor="#c2410c">
        <strong>Measure vs Metric:</strong> A <em>measure</em> is the raw aggregation
        (e.g. <code>SUM(discount)</code>). A <em>metric</em> is the business KPI
        that may combine two measures as a ratio, add governance status, and map to a concept.
      </InfoBox>

      {/* Type toggle */}
      <div style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase',
                      letterSpacing: '0.06em', color: '#6b7280', marginBottom: 8 }}>
          Metric type *
        </div>
        <div style={{ display: 'flex', gap: 12 }}>
          {[
            { id: 'SIMPLE', label: '⚡  SIMPLE', desc: 'One aggregation over one measure' },
            { id: 'RATIO',  label: '÷  RATIO',  desc: 'numerator ÷ denominator' },
          ].map(opt => (
            <button key={opt.id} type="button"
              onClick={() => onChange({ metricType: opt.id })}
              style={{
                flex: 1, padding: '12px 16px', borderRadius: 10, cursor: 'pointer', textAlign: 'left',
                border: `2px solid ${metricType === opt.id ? '#1a1a2e' : '#e5e7eb'}`,
                background: metricType === opt.id ? '#1a1a2e' : '#fff',
                color: metricType === opt.id ? '#fff' : '#374151',
              }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{opt.label}</div>
              <div style={{ fontSize: 12, opacity: 0.7, marginTop: 2 }}>{opt.desc}</div>
            </button>
          ))}
        </div>
      </div>

      <Card>
        {metricType === 'SIMPLE' && (
          <MeasurePicker
            label="Measure" required
            value={simpleMeasure}
            onChange={v => onChange({ simpleMeasure: v })}
            mode={simpleMeasureMode}
            onModeChange={m => onChange({ simpleMeasureMode: m })}
            newData={simpleNewMeasure}
            onNewData={d => onChange({ simpleNewMeasure: d })}
            measures={measures} entities={entities} dimensions={dimensions}
            errors={errors} prefix="s"
          />
        )}

        {metricType === 'RATIO' && (<>
          <InfoBox icon="÷" color="#fdf4ff" border="#e9d5ff" textColor="#7c3aed">
            <strong>RATIO</strong> compiles to <code>numerator_measure / NULLIF(denominator_measure, 0)</code>.
            Define or pick each measure separately below.
          </InfoBox>
          <MeasurePicker
            label="Numerator measure" required
            value={numMeasure}
            onChange={v => onChange({ numMeasure: v })}
            mode={numMode}
            onModeChange={m => onChange({ numMode: m })}
            newData={numNewMeasure}
            onNewData={d => onChange({ numNewMeasure: d })}
            measures={measures} entities={entities} dimensions={dimensions}
            errors={errors} prefix="n"
          />
          <div style={{ borderTop: '1px solid #f3f4f6', margin: '4px 0 20px' }} />
          <MeasurePicker
            label="Denominator measure" required
            value={denMeasure}
            onChange={v => onChange({ denMeasure: v })}
            mode={denMode}
            onModeChange={m => onChange({ denMode: m })}
            newData={denNewMeasure}
            onNewData={d => onChange({ denNewMeasure: d })}
            measures={measures} entities={entities} dimensions={dimensions}
            errors={errors} prefix="d"
          />
        </>)}
      </Card>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 3 — Metric details
// ─────────────────────────────────────────────────────────────────────────────
function StepDetails({ data, onChange, errors }) {
  const { name, label, description, status, owner, version, unit, synonyms } = data
  const set = (k, v) => onChange({ [k]: v })
  return (
    <div>
      <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>Step 3 — Metric Details</h2>
      <p style={{ color: '#6b7280', fontSize: 14, marginBottom: 20 }}>
        Identity and governance fields. The name is permanent; everything else can be edited later.
      </p>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
        <Card>
          <h3 style={{ fontSize: 13, fontWeight: 700, color: '#374151', marginBottom: 16 }}>Identity</h3>
          <Field label="Name" required error={errors.name}
            hint="Lowercase + underscores only. Cannot change after creation.">
            <input value={name} style={inp(errors.name)} placeholder="discount_rate"
              onChange={e => set('name', e.target.value)} />
          </Field>
          <Field label="Label" required error={errors.label}>
            <input value={label} style={inp(errors.label)} placeholder="Discount rate"
              onChange={e => set('label', e.target.value)} />
          </Field>
          <Field label="Description" required error={errors.description}>
            <textarea value={description} rows={3}
              style={{ ...inp(errors.description), resize: 'vertical', fontFamily: 'inherit' }}
              placeholder="Share of gross revenue discounted away on completed orders."
              onChange={e => set('description', e.target.value)} />
          </Field>
          <Field label="Synonyms" hint="Comma-separated — e.g. markdown, discount depth">
            <input value={synonyms} style={inp()} placeholder="markdown, discount depth"
              onChange={e => set('synonyms', e.target.value)} />
          </Field>
        </Card>

        <Card>
          <h3 style={{ fontSize: 13, fontWeight: 700, color: '#374151', marginBottom: 16 }}>Governance</h3>
          <Field label="Status" required>
            <select value={status} style={sel()} onChange={e => set('status', e.target.value)}>
              <option value="DRAFT">DRAFT — work in progress, not certified</option>
              <option value="APPROVED">APPROVED — certified, used in production</option>
            </select>
          </Field>
          <Field label="Owner" required error={errors.owner}
            hint="Team or person responsible for this metric">
            <input value={owner} style={inp(errors.owner)} placeholder="finance"
              onChange={e => set('owner', e.target.value)} />
          </Field>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <Field label="Version" required error={errors.version} hint="MAJOR.MINOR.PATCH">
              <input value={version} style={inp(errors.version)} placeholder="1.0.0"
                onChange={e => set('version', e.target.value)} />
            </Field>
            <Field label="Unit" hint="EUR, %, count, …">
              <input value={unit} style={inp()} placeholder="EUR"
                onChange={e => set('unit', e.target.value)} />
            </Field>
          </div>
        </Card>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 4 — Review & Save
// ─────────────────────────────────────────────────────────────────────────────
function ReviewRow({ icon, label, value }) {
  if (!value) return null
  return (
    <div style={{ display: 'flex', gap: 10, padding: '8px 0',
                  borderBottom: '1px solid #f3f4f6', fontSize: 13 }}>
      <span style={{ width: 20 }}>{icon}</span>
      <span style={{ color: '#6b7280', minWidth: 130 }}>{label}</span>
      <span style={{ fontWeight: 500, color: '#111' }}>{value}</span>
    </div>
  )
}

function StepReview({ wizard, commitData, onCommitChange, errors, saving, serverError }) {
  const { concept, measure, details } = wizard
  const { author, reason } = commitData

  const conceptSummary = concept.mode === 'new'
    ? `rtl:${concept.newConcept.local_name} (new) — "${concept.newConcept.pref_label}"`
    : concept.existing

  const measureSummary = () => {
    if (measure.metricType === 'SIMPLE') {
      return measure.simpleMeasureMode === 'new'
        ? `${measure.simpleNewMeasure.name} (new) — ${measure.simpleNewMeasure.aggregation}(${measure.simpleNewMeasure.expression})`
        : measure.simpleMeasure
    }
    const n = measure.numMode === 'new'
      ? `${measure.numNewMeasure.name} (new)` : measure.numMeasure
    const d = measure.denMode === 'new'
      ? `${measure.denNewMeasure.name} (new)` : measure.denMeasure
    return `${n}  ÷  ${d}`
  }

  const commitItems = [
    concept.mode === 'new' ? `ontology: add concept rtl:${concept.newConcept.local_name}` : null,
    ...(measure.metricType === 'SIMPLE' && measure.simpleMeasureMode === 'new'
      ? [`measure: add ${measure.simpleNewMeasure.name}`] : []),
    ...(measure.metricType === 'RATIO' && measure.numMode === 'new'
      ? [`measure: add ${measure.numNewMeasure.name}`] : []),
    ...(measure.metricType === 'RATIO' && measure.denMode === 'new'
      ? [`measure: add ${measure.denNewMeasure.name}`] : []),
    `metric: add ${details.name}`,
  ].filter(Boolean)

  return (
    <div>
      <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 4 }}>Step 4 — Review & Save</h2>
      <p style={{ color: '#6b7280', fontSize: 14, marginBottom: 20 }}>
        Review everything before committing. Each item below creates a separate git commit.
      </p>

      {/* Summary card */}
      <Card style={{ marginBottom: 20 }}>
        <h3 style={{ fontSize: 13, fontWeight: 700, color: '#374151', marginBottom: 12 }}>Summary</h3>
        <ReviewRow icon="🧭" label="Concept"      value={conceptSummary} />
        <ReviewRow icon="🔢" label="Measure(s)"   value={measureSummary()} />
        <ReviewRow icon="📋" label="Metric name"  value={details.name} />
        <ReviewRow icon="🏷"  label="Label"        value={details.label} />
        <ReviewRow icon="📝" label="Description"  value={details.description} />
        <ReviewRow icon="👤" label="Owner"         value={details.owner} />
        <ReviewRow icon="📊" label="Status"        value={details.status} />
        <ReviewRow icon="🔖" label="Version"       value={details.version} />
        <ReviewRow icon="💱" label="Unit"          value={details.unit} />
      </Card>

      {/* Git commits preview */}
      <Card style={{ marginBottom: 20, background: '#fffbeb', border: '1px solid #fde68a' }}>
        <h3 style={{ fontSize: 13, fontWeight: 700, color: '#92400e', marginBottom: 12 }}>
          Git commits that will be created ({commitItems.length})
        </h3>
        {commitItems.map((msg, i) => (
          <div key={i} style={{
            display: 'flex', gap: 10, padding: '6px 0',
            borderBottom: i < commitItems.length - 1 ? '1px solid #fef3c7' : 'none',
            fontSize: 13, alignItems: 'center',
          }}>
            <span style={{ color: '#d97706', fontWeight: 700 }}>#{i + 1}</span>
            <code style={{ background: '#fef9c3', padding: '2px 6px', borderRadius: 4 }}>{msg}</code>
          </div>
        ))}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginTop: 16 }}>
          <Field label="Your name / email" required error={errors.author}>
            <input value={author} style={inp(errors.author)} placeholder="alice@company.com"
              onChange={e => onCommitChange({ author: e.target.value })} />
          </Field>
          <Field label="Reason for change" required error={errors.reason}>
            <input value={reason} style={inp(errors.reason)} placeholder="New Q1 discount metric"
              onChange={e => onCommitChange({ reason: e.target.value })} />
          </Field>
        </div>
      </Card>

      {serverError && (
        <div style={{
          padding: '12px 16px', background: '#fef2f2',
          border: '1px solid #fca5a5', borderRadius: 8,
          color: '#dc2626', fontSize: 13, marginBottom: 16,
        }}>
          <strong>Error:</strong> {serverError}
        </div>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Main wizard
// ─────────────────────────────────────────────────────────────────────────────
const emptyMeasure = () => ({
  name: '', entity: '', aggregation: 'SUM', expression: '',
  filter_dimension: '', filter_values: '',
})

export default function MetricWizard({ onSaved, onCancel }) {
  const [step, setStep]           = useState(1)
  const [concepts, setConcepts]   = useState([])
  const [measures, setMeasures]   = useState([])
  const [entities, setEntities]   = useState([])   // [{name, linkml_class, columns:[{name,range}]}]
  const [dimensions, setDimensions] = useState([]) // [{name, entity, type, allowed_values:[]}]
  const [errors, setErrors]       = useState({})
  const [saving, setSaving]       = useState(false)
  const [serverError, setServerError] = useState(null)
  const [saved, setSaved]         = useState(false)

  // ── Wizard state ──────────────────────────────────────────────────────────
  const [concept, setConcept] = useState({
    mode: 'existing', existing: '',
    newConcept: { local_name: '', pref_label: '', definition: '', alt_labels: '' },
  })
  const [measure, setMeasure] = useState({
    metricType: 'SIMPLE',
    simpleMeasureMode: 'existing', simpleMeasure: '', simpleNewMeasure: emptyMeasure(),
    numMode: 'existing', numMeasure: '', numNewMeasure: emptyMeasure(),
    denMode: 'existing', denMeasure: '', denNewMeasure: emptyMeasure(),
  })
  const [details, setDetails] = useState({
    name: '', label: '', description: '',
    status: 'DRAFT', owner: '', version: '1.0.0', unit: '', synonyms: '',
  })
  const [commit, setCommit] = useState({ author: '', reason: '' })

  useEffect(() => {
    fetch('/api/ontology/concepts').then(r => r.json()).then(setConcepts).catch(() => {})
    fetch('/api/measures').then(r => r.json()).then(setMeasures).catch(() => {})
    fetch('/api/entities').then(r => r.json()).then(setEntities).catch(() => {})
    fetch('/api/dimensions').then(r => r.json()).then(setDimensions).catch(() => {})
  }, [])

  // Auto-fill label from concept
  useEffect(() => {
    if (details.label) return
    if (concept.mode === 'new' && concept.newConcept.pref_label) {
      setDetails(d => ({ ...d, label: concept.newConcept.pref_label }))
    } else if (concept.mode === 'existing' && concept.existing) {
      const c = concepts.find(c =>
        (c.uri.includes('#') ? 'rtl:' + c.uri.split('#').pop() : c.uri) === concept.existing)
      if (c) setDetails(d => ({ ...d, label: c.label }))
    }
  }, [concept.existing, concept.newConcept.pref_label])

  // ── Per-step validation ───────────────────────────────────────────────────
  const validateStep = (s) => {
    const e = {}
    if (s === 1) {
      if (concept.mode === 'existing' && !concept.existing) e.concept = 'Select a concept'
      if (concept.mode === 'new') {
        if (!concept.newConcept.local_name.trim()) e.nc_local_name = 'Required'
        else if (!/^[A-Z][A-Za-z0-9]+$/.test(concept.newConcept.local_name))
          e.nc_local_name = 'Must be CamelCase (e.g. DiscountRate)'
        if (!concept.newConcept.pref_label.trim()) e.nc_pref_label = 'Required'
        if (!concept.newConcept.definition.trim()) e.nc_definition = 'Required'
      }
    }
    if (s === 2) {
      const { metricType, simpleMeasureMode, simpleMeasure, simpleNewMeasure,
              numMode, numMeasure, numNewMeasure, denMode, denMeasure, denNewMeasure } = measure

      const checkMeasure = (mode, existing, nm, prefix) => {
        if (mode === 'existing' && !existing) e[`${prefix}_measure`] = 'Select a measure'
        if (mode === 'new') {
          if (!nm.name.trim()) e[`${prefix}_nm_name`] = 'Required'
          else if (!/^[a-z][a-z0-9_]*$/.test(nm.name)) e[`${prefix}_nm_name`] = 'Lowercase + underscores only'
          if (!nm.entity.trim()) e[`${prefix}_nm_entity`] = 'Required'
          if (!nm.expression.trim()) e[`${prefix}_nm_expr`] = 'Required'
        }
      }
      if (metricType === 'SIMPLE') checkMeasure(simpleMeasureMode, simpleMeasure, simpleNewMeasure, 's')
      if (metricType === 'RATIO') {
        checkMeasure(numMode, numMeasure, numNewMeasure, 'n')
        checkMeasure(denMode, denMeasure, denNewMeasure, 'd')
      }
    }
    if (s === 3) {
      if (!details.name.trim()) e.name = 'Required'
      else if (!/^[a-z][a-z0-9_]*$/.test(details.name)) e.name = 'Lowercase + underscores only'
      if (!details.label.trim()) e.label = 'Required'
      if (!details.description.trim()) e.description = 'Required'
      if (!details.owner.trim()) e.owner = 'Required'
      if (!/^\d+\.\d+\.\d+$/.test(details.version)) e.version = 'Must be MAJOR.MINOR.PATCH'
    }
    if (s === 4) {
      if (!commit.author.trim()) e.author = 'Required'
      if (!commit.reason.trim()) e.reason = 'Required'
    }
    return e
  }

  const goNext = () => {
    const e = validateStep(step)
    setErrors(e)
    if (Object.keys(e).length === 0) setStep(s => s + 1)
  }
  const goBack = () => { setErrors({}); setStep(s => s - 1) }

  // ── Build request body & submit ───────────────────────────────────────────
  const buildMeasurePayload = (mode, existing, nm, key) => {
    if (mode === 'existing') return { [key]: existing }
    return {
      [`new_${key === 'measure' ? 'measure' : key}`]: {
        name: nm.name, entity: nm.entity,
        aggregation: nm.aggregation, expression: nm.expression,
        ...(nm.filter_dimension && nm.filter_values
          ? { filter_dimension: nm.filter_dimension,
              filter_values: nm.filter_values.split(',').map(s => s.trim()).filter(Boolean) }
          : {}),
      }
    }
  }

  const handleSave = async () => {
    const e = validateStep(4)
    setErrors(e)
    if (Object.keys(e).length) return

    setSaving(true)
    setServerError(null)

    // Build body
    const body = {
      name:        details.name,
      label:       details.label,
      description: details.description,
      type:        measure.metricType,
      status:      details.status,
      owner:       details.owner,
      version:     details.version,
      author:      commit.author,
      reason:      commit.reason,
    }
    if (details.unit.trim())     body.unit     = details.unit
    if (details.synonyms.trim()) body.synonyms = details.synonyms.split(',').map(s => s.trim()).filter(Boolean)

    // Concept
    if (concept.mode === 'new') {
      const nc = concept.newConcept
      body.new_concept = {
        local_name: nc.local_name,
        pref_label: nc.pref_label,
        definition: nc.definition,
        alt_labels: nc.alt_labels.split(',').map(s => s.trim()).filter(Boolean),
      }
    } else {
      body.concept = concept.existing
    }

    // Measure(s)
    if (measure.metricType === 'SIMPLE') {
      if (measure.simpleMeasureMode === 'new') {
        const nm = measure.simpleNewMeasure
        body.new_measure = {
          name: nm.name, entity: nm.entity,
          aggregation: nm.aggregation, expression: nm.expression,
          ...(nm.filter_dimension && nm.filter_values
            ? { filter_dimension: nm.filter_dimension,
                filter_values: nm.filter_values.split(',').map(s => s.trim()).filter(Boolean) }
            : {}),
        }
      } else {
        body.measure = measure.simpleMeasure
      }
    } else {
      // RATIO — numerator
      if (measure.numMode === 'new') {
        const nm = measure.numNewMeasure
        body.new_numerator_measure = {
          name: nm.name, entity: nm.entity,
          aggregation: nm.aggregation, expression: nm.expression,
          ...(nm.filter_dimension && nm.filter_values
            ? { filter_dimension: nm.filter_dimension,
                filter_values: nm.filter_values.split(',').map(s => s.trim()).filter(Boolean) }
            : {}),
        }
      } else {
        body.numerator = measure.numMeasure
      }
      // RATIO — denominator
      if (measure.denMode === 'new') {
        const nm = measure.denNewMeasure
        body.new_denominator_measure = {
          name: nm.name, entity: nm.entity,
          aggregation: nm.aggregation, expression: nm.expression,
          ...(nm.filter_dimension && nm.filter_values
            ? { filter_dimension: nm.filter_dimension,
                filter_values: nm.filter_values.split(',').map(s => s.trim()).filter(Boolean) }
            : {}),
        }
      } else {
        body.denominator = measure.denMeasure
      }
    }

    try {
      const resp = await fetch('/api/metrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!resp.ok) {
        const err = await resp.json()
        setServerError(err.detail ?? 'Save failed')
        setSaving(false)
        return
      }
      setSaved(true)
      setTimeout(() => onSaved?.(), 1500)
    } catch (err) {
      setServerError(String(err))
      setSaving(false)
    }
  }

  // ── Saved screen ──────────────────────────────────────────────────────────
  if (saved) return (
    <div style={{ padding: 64, textAlign: 'center' }}>
      <div style={{ fontSize: 56, marginBottom: 16 }}>🎉</div>
      <h2 style={{ fontSize: 22, fontWeight: 700, color: '#065f46' }}>Metric created successfully!</h2>
      <p style={{ color: '#6b7280', marginTop: 8 }}>All git commits have been recorded. Reloading…</p>
    </div>
  )

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div style={{ maxWidth: 820, margin: '0 auto' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 28 }}>
        <div>
          <h1 style={{ fontSize: 24, fontWeight: 700, margin: 0 }}>New Metric Wizard</h1>
          <p style={{ color: '#6b7280', fontSize: 13, marginTop: 4 }}>
            Guided 4-step process — concept → measure → details → save
          </p>
        </div>
        <button onClick={onCancel} style={{
          background: 'none', border: 'none', cursor: 'pointer', color: '#9ca3af', fontSize: 13,
        }}>
          ✕ Cancel
        </button>
      </div>

      <StepBar current={step} />

      {/* Step content */}
      {step === 1 && (
        <StepConcept
          data={{ ...concept, concepts }}
          onChange={d => setConcept(c => ({ ...c, ...d }))}
          errors={errors}
        />
      )}
      {step === 2 && (
        <StepMeasure
          data={{ ...measure, measures, entities, dimensions }}
          onChange={d => setMeasure(m => ({ ...m, ...d }))}
          errors={errors}
        />
      )}
      {step === 3 && (
        <StepDetails
          data={details}
          onChange={d => setDetails(dd => ({ ...dd, ...d }))}
          errors={errors}
        />
      )}
      {step === 4 && (
        <StepReview
          wizard={{ concept, measure, details }}
          commitData={commit}
          onCommitChange={d => setCommit(c => ({ ...c, ...d }))}
          errors={errors}
          saving={saving}
          serverError={serverError}
        />
      )}

      {/* Nav buttons */}
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 28 }}>
        <button onClick={step === 1 ? onCancel : goBack}
          style={{
            padding: '10px 22px', borderRadius: 8, border: '1px solid #d1d5db',
            background: '#fff', cursor: 'pointer', fontSize: 14, color: '#374151',
          }}>
          {step === 1 ? 'Cancel' : '← Back'}
        </button>

        {step < 4 ? (
          <button onClick={goNext} style={{
            padding: '10px 24px', borderRadius: 8, border: 'none',
            background: '#1a1a2e', color: '#fff', cursor: 'pointer',
            fontSize: 14, fontWeight: 600,
          }}>
            Next →
          </button>
        ) : (
          <button onClick={handleSave} disabled={saving} style={{
            padding: '10px 28px', borderRadius: 8, border: 'none',
            background: saving ? '#9ca3af' : '#16a34a',
            color: '#fff', cursor: saving ? 'not-allowed' : 'pointer',
            fontSize: 14, fontWeight: 600,
          }}>
            {saving ? 'Saving…' : '✓ Create Metric'}
          </button>
        )}
      </div>
    </div>
  )
}
