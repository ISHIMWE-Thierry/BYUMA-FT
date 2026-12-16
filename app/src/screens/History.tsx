import { useEffect, useRef } from 'react'
import type { App } from '../useApp'
import { today } from '../useApp'
import type { Expense, Phase } from '../types'
import {
  amountIn,
  byDay,
  inPhase,
  monthIndex,
  monthLabel,
  phaseDays,
  phaseItems,
  shortDate,
  sortPhases,
  sumIn,
} from '../lib/calc'
import { groupTyped, sanitizeAmount } from '../lib/money'
import { BinIcon, ChevronRight, CrossIcon, MICON, PlusIcon } from '../components/icons'
import { ACCENT, ChipScroller, DANGER, FormError, LINE, pick } from '../components/ui'
import { PhaseRecordBox } from './Phases'

/**
 * Everything recorded, newest first, by month and then by day.
 *
 * Phases are optional, and live in the strip along the top: ＋ makes one —
 * from today, or around days already lived — and tapping one pins its
 * summary over the timeline. The timeline itself never shrinks to the
 * phase: the phase's days are marked and the rest dimmed, so it is always
 * clear where the phase sits among everything else.
 *
 * Tapping a row opens the editor beneath it - amount, note, details, how it
 * was paid and the day it happened. The cross deletes, and always asks first.
 */
export function History({ app }: { app: App }) {
  const { data, mainCur } = app
  const items = data.items
  const rates = data.rates
  const phases = sortPhases(data.phases)
  const current = phases.find((p) => p.id === app.histPeriod) ?? null
  const groups = byDay(items)

  // Days into months, so a long history keeps its bearings.
  const months: { index: number; days: typeof groups }[] = []
  for (const g of groups) {
    const index = monthIndex(g.items[0].at)
    const last = months[months.length - 1]
    if (last && last.index === index) last.days.push(g)
    else months.push({ index, days: [g] })
  }

  // Picking a phase brings its newest day into view, under the summary.
  const firstIn = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (current) firstIn.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [current?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (items.length === 0 && phases.length === 0 && !app.phaseForm) {
    return (
      <div className="page">
        <div className="empty">
          <span className="empty-badge">{data.cleared ? <BinIcon /> : <PlusIcon />}</span>
          <div className="empty-title">
            {data.cleared ? 'Everything deleted' : 'No expenses yet'}
          </div>
          <div className="empty-sub">
            {data.cleared ? 'Nothing left to show.' : 'Your first one lands here.'}
          </div>
          <button
            type="button"
            className="btn-analytics empty-action"
            style={{ background: ACCENT, borderColor: ACCENT, color: '#fff' }}
            onClick={() => app.go('home')}
          >
            Record one
          </button>
        </div>
      </div>
    )
  }

  let marked = false

  return (
    <div className="page">
      {/* ---------------- phases ---------------- */}
      <ChipScroller className="phase-strip">
        <button
          type="button"
          className={phases.length ? 'phase-chip-add phase-chip-round' : 'phase-chip-add'}
          aria-label="New phase"
          aria-expanded={!!app.phaseForm && app.phaseForm.id === null}
          onClick={() => (app.phaseForm ? app.setPhaseForm(null) : app.openPhaseForm())}
        >
          {phases.length ? '＋' : '＋ New phase — a trip, a semester'}
        </button>
        {phases.map((p) => (
          <button
            key={p.id}
            type="button"
            className="phase-chip"
            aria-pressed={current?.id === p.id}
            style={pick(current?.id === p.id, '#fff', '#4b4f5e')}
            onClick={() => app.setHistPeriod(current?.id === p.id ? null : p.id)}
          >
            {!p.to && <span className="phase-live" />}
            {p.name}
          </button>
        ))}
      </ChipScroller>

      {app.phaseForm && app.phaseForm.id === null && <NewPhase app={app} />}

      {current && <PhaseCard app={app} phase={current} />}

      {/* ---------------- the whole timeline ---------------- */}
      {months.map((m) => {
        const all = m.days.flatMap((g) => g.items)
        return (
          <section className="tl-month" key={m.index}>
            <div className="tl-month-head">
              <span className="label-sm">{monthLabel(m.index)}</span>
              <span className="tl-month-sum">{app.fmt(sumIn(rates, all, mainCur))}</span>
            </div>
            <div className="timeline">
              {m.days.map((g) => {
                const inside = !!current && inPhase(current, g.items[0].at)
                const first = inside && !marked
                if (first) marked = true
                return (
                  <div
                    className={
                      'tl-group' + (current ? (inside ? ' tl-in-phase' : ' tl-out-phase') : '')
                    }
                    key={g.off}
                    ref={first ? (el) => void (firstIn.current = el) : undefined}
                  >
                    <span className="tl-rule" />
                    <span
                      className="tl-dot"
                      style={{
                        background: inside || (!current && g.off === 0) ? ACCENT : 'rgba(20,22,31,.22)',
                      }}
                    />
                    <div className="tl-head">
                      <span className="tl-day">
                        {g.label}
                        {inside && <span className="tl-phase-tag">{current!.name}</span>}
                      </span>
                      <span className="tl-sum">{app.fmt(sumIn(rates, g.items, mainCur))}</span>
                    </div>
                    <div className="tl-card">
                      {g.items.map((item, ix) => (
                        <Row key={item.id} app={app} item={item} first={ix === 0} />
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}

      {current && !marked && (
        <div className="helper">Nothing recorded in {current.name} yet.</div>
      )}
    </div>
  )
}

/**
 * A new phase: a name, the day it starts — today unless told otherwise —
 * and, for one already over, the day it ended.
 */
function NewPhase({ app }: { app: App }) {
  const form = app.phaseForm!
  const err = (f: string) => (app.errField === f ? DANGER : LINE)
  return (
    <div className="new-phase">
      <input
        className="sel-name"
        type="text"
        placeholder="Name it — a trip, a semester…"
        autoFocus
        value={form.name}
        onChange={(e) => {
          app.setPhaseForm({ ...form, name: e.target.value })
          app.clearErr()
        }}
        style={{ borderColor: err('phname') }}
      />
      <div className="new-phase-dates">
        <label className="new-phase-date" style={{ borderColor: err('phfrom') }}>
          <span>Starts</span>
          <input
            type="date"
            aria-label="Phase start"
            max={today()}
            value={form.from}
            onChange={(e) => {
              app.setPhaseForm({ ...form, from: e.target.value })
              app.clearErr()
            }}
          />
        </label>
        <label className="new-phase-date" style={{ borderColor: err('phto') }}>
          <span>Ends</span>
          <input
            type="date"
            aria-label="Phase end"
            value={form.to}
            onChange={(e) => {
              app.setPhaseForm({ ...form, to: e.target.value })
              app.clearErr()
            }}
          />
        </label>
      </div>
      <div className="helper" style={{ marginTop: 8 }}>
        No end yet? It runs until you end it, and what you record falls into it.
      </div>
      <FormError
        message={['phname', 'phfrom', 'phto'].includes(app.errField) ? app.formError : ''}
      />
      <div className="form-actions">
        <button type="button" className="editor-cancel" onClick={() => app.setPhaseForm(null)}>
          Cancel
        </button>
        <button
          type="button"
          className="editor-save sel-save"
          style={{ background: ACCENT, borderColor: LINE }}
          onClick={app.savePhase}
        >
          {form.from === today() && !form.to ? 'Start it' : 'Add phase'}
        </button>
      </div>
    </div>
  )
}

/** The phase being read, pinned over the timeline: what it spans and holds. */
function PhaseCard({ app, phase: ph }: { app: App; phase: Phase }) {
  const { data, mainCur } = app
  const items = phaseItems(data.items, ph)
  const spent = sumIn(data.rates, items, mainCur)
  const days = phaseDays(ph)
  const adding = app.phaseRec?.phaseId === ph.id
  return (
    <div className={adding ? 'phase-card' : 'phase-card phase-card-pinned'}>
      <div className="phase-card-top">
        <span className="phase-card-name">
          {ph.name}
          {ph.offBooks && <span className="phase-tag">out of totals</span>}
        </span>
        <span className="phase-card-dates">
          {shortDate(ph.from)} — {ph.to ? shortDate(ph.to) : 'now'} · {days}{' '}
          {days === 1 ? 'day' : 'days'}
        </span>
        <button
          type="button"
          className="x-btn phase-card-close"
          aria-label={'Close ' + ph.name}
          onClick={() => app.setHistPeriod(null)}
        >
          <CrossIcon />
        </button>
      </div>
      <div className="phase-card-figures">
        <span className="phase-card-sum">{app.fmt(spent)}</span>
        <span className="phase-card-count">
          {items.length === 1 ? '1 expense' : items.length + ' expenses'}
        </span>
      </div>
      <div className="phase-card-actions">
        <button
          type="button"
          className="phase-card-btn"
          aria-pressed={adding}
          onClick={() => app.openPhaseRec(ph)}
        >
          ＋ Add
        </button>
        {!ph.to && (
          <button type="button" className="phase-card-btn" onClick={() => app.endPhase(ph)}>
            End today
          </button>
        )}
        <button
          type="button"
          className="phase-card-btn"
          onClick={() => app.openPhase(ph.id, 'history')}
        >
          Details
          <ChevronRight size={12} color="#9497a5" />
        </button>
      </div>
      {/* The expense being added, placed on one of the phase's days. */}
      <PhaseRecordBox app={app} phase={ph} />
    </div>
  )
}

function Row({ app, item, first }: { app: App; item: Expense; first: boolean }) {
  const Icon = MICON[item.method]
  const editing = app.editId === item.id
  const shown = amountIn(app.data.rates, item, app.mainCur)

  return (
    <div style={{ borderTop: first ? '1px solid transparent' : '1px solid rgba(20,22,31,.055)' }}>
      <div className="tl-row" onClick={() => app.openEditor(item)}>
        <span
          className="tl-tile"
          style={{
            background: item.method === 'cash' ? 'rgba(20,22,31,.05)' : 'rgba(20,22,31,.08)',
          }}
        >
          <Icon />
        </span>
        <span className="tl-note">{item.note || app.methodName(item.method)}</span>
        <span className="tl-amount">{app.fmt(shown)}</span>
        <button
          type="button"
          className="x-btn"
          aria-label="Delete"
          onClick={(e) => {
            e.stopPropagation()
            app.askDelete(item)
          }}
        >
          <CrossIcon />
        </button>
      </div>

      {editing && (
        <div className="editor">
          <div className="editor-amt">
            <span className="editor-amt-label">Amount</span>
            <input
              type="text"
              inputMode="decimal"
              aria-label="Amount"
              value={app.eAmt ? groupTyped(app.eAmt) : ''}
              onChange={(e) => app.setEAmt(sanitizeAmount(e.target.value))}
            />
          </div>
          <input
            className="editor-note"
            type="text"
            placeholder="What was it for?"
            value={app.eNote}
            onChange={(e) => app.setENote(e.target.value)}
          />
          <input
            className="editor-note"
            type="text"
            placeholder="Details, if it needs any"
            value={app.eDetail}
            onChange={(e) => app.setEDetail(e.target.value)}
          />
          <div className="editor-date">
            <span className="editor-date-label">Date</span>
            <input
              type="date"
              aria-label="Date"
              max={today()}
              value={app.eDate}
              onChange={(e) => app.setEDate(e.target.value)}
            />
          </div>
          {/* How it was paid. A way kept off the recorder is still offered
              here for the expense that was already paid that way. */}
          <div className="editor-methods">
            {(['cash', 'bank', 'momo'] as const)
              .filter((m) => app.methods.includes(m) || m === item.method)
              .map((m) => (
                <button
                  key={m}
                  type="button"
                  className="editor-method"
                  style={pick(app.eMethod === m)}
                  onClick={() => app.setEMethod(m)}
                >
                  {app.methodName(m)}
                </button>
              ))}
          </div>
          <div className="editor-actions">
            <button
              type="button"
              className="editor-cancel"
              onClick={() => app.openEditor(item)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="editor-save"
              style={{ background: ACCENT, borderColor: LINE }}
              onClick={() => app.saveEdit(item)}
            >
              Save changes
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
