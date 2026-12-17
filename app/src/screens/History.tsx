import { useEffect, useRef, useState } from 'react'
import type { App } from '../useApp'
import { today } from '../useApp'
import type { Expense, Income, Phase } from '../types'
import { convert } from '../lib/rates'
import { MINUS } from '../lib/money'
import { INCOME } from './Home'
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
import {
  BackIcon,
  BinIcon,
  ChevronRight,
  CrossIcon,
  InIcon,
  MICON,
  OutIcon,
  PlusIcon,
  SafeIcon,
  SyncIcon,
} from '../components/icons'
import { ACCENT, ChipScroller, DANGER, FormError, LINE, pick } from '../components/ui'
import { PhaseRecordBox } from './Phases'

/** Money that moved without being spent: shown in History, not editable there. */
interface Move {
  k: 'move'
  id: string
  at: number
  icon: 'in' | 'out' | 'back' | 'sync' | 'safe'
  title: string
  sub: string
  /** In the main currency, already signed by `sign`. */
  amt: number
  sign: '+' | typeof MINUS | ''
  color?: string
  /** Income received: it can be deleted here, or, if it was expected, sent back. */
  inc?: Income
}

type Entry = { k: 'exp'; id: string; at: number; item: Expense } | Move

const MOVE_ICON = { in: InIcon, out: OutIcon, back: BackIcon, sync: SyncIcon, safe: SafeIcon }

/**
 * Everything else that moved money, as History rows: income received,
 * money lent and borrowed and what was paid back, each balance update and
 * what the savings did at it. Amounts are in the main currency, like the
 * expenses beside them.
 */
function moves(app: App): Move[] {
  const { data, mainCur } = app
  const to = (n: number, c: string) => convert(data.rates, n, c, mainCur)
  const sum = (m: Record<string, number>) =>
    Object.entries(m).reduce((s, [c, n]) => s + to(n, c), 0)
  const out: Move[] = []

  for (const i of data.incomes) {
    if (!i.receivedAt) continue
    out.push({
      k: 'move', id: 'in-' + i.id, at: i.receivedAt, icon: 'in',
      title: i.name, sub: i.recorded ? 'Income' : 'Expected income, received',
      amt: to(i.amt, i.cur), sign: '+', color: INCOME, inc: i,
    })
  }

  for (const l of data.loans) {
    const acc = data.accounts.find((a) => a.id === l.accountId)?.name ?? 'an account'
    out.push({
      k: 'move', id: 'ln-' + l.id, at: l.at, icon: l.owe ? 'back' : 'out',
      title: (l.owe ? 'Borrowed from ' : 'Lent to ') + l.person,
      sub: l.before ? 'Only tracked' : (l.owe ? 'Into ' : 'From ') + acc,
      amt: to(l.amt, l.cur), sign: l.before ? '' : l.owe ? '+' : MINUS,
    })
    for (const r of l.repayments) {
      out.push({
        k: 'move', id: 'rp-' + r.id, at: r.at, icon: l.owe ? 'out' : 'back',
        title: l.owe ? 'Paid back ' + l.person : l.person + ' paid back',
        sub: l.owe ? 'Debt' : 'Money lent',
        amt: to(r.amt, l.cur), sign: l.owe ? MINUS : '+', color: l.owe ? undefined : INCOME,
      })
    }
  }

  // Balance updates, oldest first, so each one's savings can be compared
  // with the one before.
  let prev: Record<string, number> | null = null
  for (const c of data.checkups.filter((x) => x.hand && x.saved).sort((a, b) => a.at - b.at)) {
    out.push({
      k: 'move', id: 'bu-' + c.id, at: c.at, icon: 'sync',
      title: 'Balance updated', sub: 'Money in hand', amt: sum(c.hand!), sign: '',
    })
    const was: Record<string, number> = prev ?? {}
    const delta = [...new Set([...Object.keys(c.saved!), ...Object.keys(was)])].reduce(
      (s, cur) => s + to((c.saved![cur] ?? 0) - (was[cur] ?? 0), cur),
      0,
    )
    if (Math.abs(delta) >= 0.005) {
      out.push({
        k: 'move', id: 'sv-' + c.id, at: c.at - 1, icon: 'safe',
        title: 'Savings', sub: !prev ? 'Set' : delta > 0 ? 'Put in' : 'Taken out',
        amt: Math.abs(delta), sign: !prev ? '' : delta > 0 ? '+' : MINUS,
        color: prev && delta > 0 ? INCOME : undefined,
      })
    }
    prev = c.saved!
  }
  return out
}

/**
 * Everything that moved money, newest first, by month and then by day:
 * expenses (a paid plan carries a Plan tag), income received, money lent
 * and borrowed and paid back, balance updates and savings. The day and
 * month totals are what was spent.
 *
 * Phases are optional, and live in the strip along the top: ＋ makes one —
 * from today, or around days already lived — and tapping one pins its
 * summary over the timeline. The timeline itself never shrinks to the
 * phase: the phase's days are marked and the rest dimmed, so it is always
 * clear where the phase sits among everything else.
 *
 * Tapping an expense opens the editor beneath it - amount, note, details,
 * how it was paid and the day it happened. The cross deletes, and always
 * asks first. The other rows are changed where they live, on Finances.
 */
export function History({ app }: { app: App }) {
  const { data, mainCur } = app
  const rates = data.rates
  const phases = sortPhases(data.phases)
  const current = phases.find((p) => p.id === app.histPeriod) ?? null
  const entries: Entry[] = [
    ...data.items.map((item) => ({ k: 'exp' as const, id: item.id, at: item.at, item })),
    ...moves(app),
  ]
  const groups = byDay(entries)
  const spentOf = (es: Entry[]) =>
    es.flatMap((e) => (e.k === 'exp' ? [e.item] : []))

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

  if (entries.length === 0 && phases.length === 0 && !app.phaseForm) {
    return (
      <div className="page">
        <div className="empty">
          <span className="empty-badge">{data.cleared ? <BinIcon /> : <PlusIcon />}</span>
          <div className="empty-title">
            {data.cleared ? 'Everything deleted' : 'Nothing here yet'}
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
        const all = spentOf(m.days.flatMap((g) => g.items))
        return (
          <section className="tl-month" key={m.index}>
            <div className="tl-month-head">
              <span className="label-sm">{monthLabel(m.index)}</span>
              {all.length > 0 && (
                <span className="tl-month-sum">{app.fmt(sumIn(rates, all, mainCur))}</span>
              )}
            </div>
            <div className="timeline">
              {m.days.map((g) => {
                const inside = !!current && inPhase(current, g.items[0].at)
                const first = inside && !marked
                if (first) marked = true
                const spent = spentOf(g.items)
                return (
                  <div
                    className={
                      'tl-group' + (current ? (inside ? ' tl-in-phase' : ' tl-out-phase') : '')
                    }
                    key={g.off}
                    ref={first ? (el) => void (firstIn.current = el) : undefined}
                  >
                    <div className="tl-head">
                      <span className="tl-day">
                        {g.label}
                        {inside && <span className="tl-phase-tag">{current!.name}</span>}
                      </span>
                      {spent.length > 0 && (
                        <span className="tl-sum">{app.fmt(sumIn(rates, spent, mainCur))}</span>
                      )}
                    </div>
                    <div className="tl-card">
                      {g.items.map((e) =>
                        e.k === 'exp' ? (
                          <Row key={e.id} app={app} item={e.item} />
                        ) : (
                          <MoveRow key={e.id} app={app} move={e} />
                        ),
                      )}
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
        No end date: it runs until you end it.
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

/**
 * Money that moved without being spent, shown as it happened. Income can
 * be deleted here; an expected income received by mistake can be sent back
 * to Finances. Loans and balance updates are changed on Finances.
 */
function MoveRow({ app, move: mv }: { app: App; move: Move }) {
  const Icon = MOVE_ICON[mv.icon]
  const inc = mv.inc
  const back = !!inc && !inc.recorded
  const [open, setOpen] = useState(false)
  return (
    <div className={open ? 'tl-item is-open' : 'tl-item'}>
      <div
        className={back ? 'tl-row' : 'tl-row tl-row-static'}
        onClick={back ? () => setOpen(!open) : undefined}
      >
        <span
          className="tl-tile"
          style={{
            background: mv.color ? 'rgba(31,122,92,.1)' : 'rgba(20,22,31,.05)',
            color: mv.color ?? 'var(--ink-2)',
          }}
        >
          <Icon />
        </span>
        <span className="tl-main">
          <span className="tl-note">{mv.title}</span>
          <span className="tl-sub">{mv.sub}</span>
        </span>
        <span className="tl-amount" style={{ color: mv.color }}>
          {(mv.sign ? mv.sign + ' ' : '') + app.fmt(mv.amt)}
        </span>
        {inc ? (
          <button
            type="button"
            className="x-btn"
            aria-label={'Delete ' + inc.name}
            onClick={(e) => {
              e.stopPropagation()
              app.askDeleteIncome(inc)
            }}
          >
            <CrossIcon />
          </button>
        ) : (
          <span className="x-space" />
        )}
      </div>
      {open && inc && (
        <div className="editor editor-undo-box">
          <button
            type="button"
            className="editor-undo"
            onClick={() => {
              setOpen(false)
              app.receiveIncome(inc)
            }}
          >
            Not received yet
          </button>
          <div className="helper">It goes back to expected income on Finances.</div>
        </div>
      )}
    </div>
  )
}

function Row({ app, item }: { app: App; item: Expense }) {
  const Icon = MICON[item.method]
  const editing = app.editId === item.id
  const shown = amountIn(app.data.rates, item, app.mainCur)

  return (
    <div className={editing ? 'tl-item is-open' : 'tl-item'}>
      <div className="tl-row" onClick={() => app.openEditor(item)}>
        <span
          className="tl-tile"
          style={{
            background: item.method === 'cash' ? 'rgba(20,22,31,.05)' : 'rgba(20,22,31,.08)',
          }}
        >
          <Icon />
        </span>
        <span className="tl-note">
          {item.note || app.methodName(item.method)}
          {item.plan && <span className="tl-tag">Plan</span>}
        </span>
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
          {/* A paid plan can go back to being a plan. */}
          {item.plan && (
            <button type="button" className="editor-undo" onClick={() => app.unpayPlan(item)}>
              Not paid — make it a plan again
            </button>
          )}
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
