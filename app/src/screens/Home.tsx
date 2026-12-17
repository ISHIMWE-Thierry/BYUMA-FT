import { useEffect, useRef, useState } from 'react'
import type { App } from '../useApp'
import type { Method } from '../types'
import { amountIn, dayLabel } from '../lib/calc'
import { groupTyped, sanitizeAmount } from '../lib/money'
import { MICON, ChevronRight, FlameIcon, InIcon } from '../components/icons'
import { ACCENT, DANGER, FormError, LINE, pick } from '../components/ui'

/** How many of the latest records the home screen shows. */
const RECENT = 4

/** Money in is shown in green, and only money in. */
export const INCOME = '#1f7a5c'

/**
 * The split of what was spent, one band per way of paying. The design drew
 * three bands, so cash, bank and MoMo keep exactly its colours.
 */
export const MIXCOL = [ACCENT, '#4b4f5e', '#8f92a0', '#7b5ec7', '#b4553a', '#1f7a5c']
export const mixColour = (ix: number) => MIXCOL[ix % MIXCOL.length]

/**
 * Home is the recorder. In order: the amount, how it was paid, what it was
 * for, Record. Under it, quieter, money coming in; then the last few things
 * recorded. Totals and balances live on Analytics and the balance screens.
 *
 * Record income swaps the recorder for the income form, in the same place
 * at the top, with a slow, deliberate fade: the amount, where it came from
 * and the two buttons all sit above the keyboard, so nothing needs a scroll.
 */
export function Home({ app }: { app: App }) {
  const hidden = useRef<HTMLInputElement>(null)
  const noteField = useRef<HTMLInputElement>(null)
  const cta = useRef<HTMLButtonElement>(null)
  const { data, mainCur, num, amt } = app
  const rates = data.rates

  // Which field has the keyboard, if any.
  const [focus, setFocus] = useState<'amount' | 'note' | 'income' | null>(null)
  // Set by "＋ New": the description field is naming a new category.
  const [naming, setNaming] = useState(false)
  const leave = useRef<number | undefined>(undefined)

  const ready = num > 0 && !!app.method
  const ctaLabel =
    num <= 0 ? 'Record expense' : !app.method ? 'Pick how you paid' : 'Record ' + app.fmt(num)

  // Keyboard up: the tab bar steps aside and the band above the amount
  // folds. Letting go is held back a moment, so a tap on a chip or a way
  // of paying lands before anything moves under the finger.
  const enter = (f: 'amount' | 'note' | 'income') => {
    window.clearTimeout(leave.current)
    setFocus(f)
    app.setTyping(true)
  }
  const exit = () => {
    window.clearTimeout(leave.current)
    leave.current = window.setTimeout(() => {
      setFocus(null)
      app.setTyping(false)
      setNaming(false)
    }, 220)
  }
  useEffect(() => () => window.clearTimeout(leave.current), [])

  // While the description is being typed, keep Record just above the
  // keyboard: the phone shrinks the page as the keyboard opens, and the
  // button is brought back into view each time it does.
  useEffect(() => {
    if (focus !== 'note') return
    const bring = () => cta.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })
    const t = window.setTimeout(bring, 280)
    const vv = window.visualViewport
    vv?.addEventListener('resize', bring)
    return () => {
      window.clearTimeout(t)
      vv?.removeEventListener('resize', bring)
    }
  }, [focus])

  // The moment the expense is ready to record, bring the button into view.
  useEffect(() => {
    if (ready) cta.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [ready])

  // Choosing a category is the last step, so let the keyboard go with it.
  const done = () => (document.activeElement as HTMLElement | null)?.blur()

  // Picking how you paid is the step after the amount: the number keyboard
  // goes, and the description comes into view where it was.
  const pickMethod = (m: Method) => {
    app.setMethod(m)
    done()
    window.setTimeout(() => {
      noteField.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }, 60)
  }

  const note = app.note.trim()
  const isNew =
    note.length > 0 &&
    note.length <= 18 &&
    !data.cats.some((c) => c.toLowerCase() === note.toLowerCase())

  const folded = focus !== null || amt !== '' || app.note !== ''

  // Switching between the recorder and the income form: the one arriving
  // fades in, and the page goes back to the top where it sits.
  const incomeMode = !!app.incomeRec
  const was = useRef(incomeMode)
  const switched = was.current !== incomeMode
  useEffect(() => {
    was.current = incomeMode
  })
  // The arriving class is held for the whole fade, through re-renders.
  const [arrive, setArrive] = useState(false)
  const arriveT = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!switched) return
    document.querySelector('.scroll')?.scrollTo({ top: 0, behavior: 'smooth' })
    setArrive(true)
    window.clearTimeout(arriveT.current)
    arriveT.current = window.setTimeout(() => setArrive(false), 650)
  }, [switched])
  useEffect(() => () => window.clearTimeout(arriveT.current), [])

  if (incomeMode) {
    return (
      <div>
        <IncomeRecorder app={app} enter={() => enter('income')} exit={exit} />
        <div className="below">
          <Recent app={app} rates={rates} />
        </div>
      </div>
    )
  }

  return (
    <div>
      {/* ---------------- the recorder ---------------- */}
      <div
        className={
          (folded ? 'recorder recorder-typing' : 'recorder') + (switched || arrive ? ' mode-in' : '')
        }
      >
        <div className="reach">
          <Streak app={app} />
        </div>
        <div className="amount-display" onClick={() => hidden.current?.focus()}>
          <span
            className="amount-code"
            style={{ color: amt === '' ? '#83869a' : '#4b4f5e' }}
          >
            {mainCur}
          </span>
          <span
            className="amount-figure"
            style={{ color: amt === '' ? '#83869a' : '#14161f' }}
          >
            {amt === '' ? '0' : groupTyped(amt)}
          </span>
          <span className="amount-caret" style={{ background: ACCENT }} />
        </div>
        <input
          ref={hidden}
          className="amount-hidden-input"
          type="text"
          inputMode="decimal"
          aria-label="Amount"
          enterKeyHint="done"
          value={amt}
          onChange={(e) => app.setAmt(sanitizeAmount(e.target.value))}
          onFocus={() => enter('amount')}
          onBlur={exit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />

        {/* How it was paid: cash, bank, MoMo — whichever are not kept off. */}
        <div className="methods">
          {app.methods.map((m) => {
            const Icon = MICON[m]
            return (
              <button
                key={m}
                type="button"
                className="method-btn"
                style={pick(app.method === m)}
                onClick={() => pickMethod(m)}
              >
                <span style={{ display: 'flex' }}>
                  <Icon />
                </span>
                {app.methodName(m)}
              </button>
            )
          })}
        </div>

        <input
          ref={noteField}
          className="note-field"
          type="text"
          placeholder={naming ? 'Name the new category' : 'What was it for?'}
          aria-label="What was it for?"
          enterKeyHint="done"
          maxLength={40}
          value={app.note}
          onChange={(e) => app.setNote(e.target.value)}
          onFocus={() => enter('note')}
          onBlur={exit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
          style={{ borderColor: naming ? ACCENT : undefined }}
        />
        {isNew && (
          <div className="note-new">New category: {note}</div>
        )}

        {/* Most recently used first. ＋ New names one right here. */}
        <div className="chips">
          {app.orderedCats.slice(0, 8).map((c) => {
            const on = app.note.toLowerCase() === c.toLowerCase()
            return (
              <button
                key={c}
                type="button"
                className="chip"
                style={pick(on, '#fff', '#4b4f5e')}
                onClick={() => {
                  app.setNote(on ? '' : c)
                  done()
                }}
              >
                {c}
              </button>
            )
          })}
          <button
            type="button"
            className="chip-add"
            aria-label="New category"
            onClick={() => {
              app.setNote('')
              setNaming(true)
              noteField.current?.focus()
            }}
          >
            ＋ New
          </button>
        </div>

        <button
          ref={cta}
          type="button"
          className="cta"
          onClick={app.record}
          style={{
            background: ready ? ACCENT : 'rgba(20,22,31,.06)',
            color: ready ? '#fff' : '#8f92a0',
            cursor: num > 0 ? 'pointer' : 'default',
          }}
        >
          {ctaLabel}
        </button>
      </div>

      {/* ---------------- below the card ---------------- */}
      <div className="below">
        <button
          type="button"
          className="income-link"
          onClick={() => {
            app.clearErr()
            app.setIncomeRec({ amt: '', name: '' })
          }}
        >
          <span className="income-link-icon">
            <InIcon />
          </span>
          Record income
        </button>
        <Recent app={app} rates={rates} />
      </div>
    </div>
  )
}

/**
 * Days in a row with something recorded. Encouraging only: a missed day
 * just means a new start, and is never pointed out.
 */
function Streak({ app }: { app: App }) {
  const { current, best, today } = app.streak
  const line =
    current === 0
      ? 'Record today to start a streak'
      : current + (current === 1 ? ' day' : ' days') + ' in a row'
  const sub =
    current > 0 && !today
      ? 'record today to keep it'
      : best > current
        ? 'best ' + best
        : current > 1
          ? 'your best yet'
          : ''
  return (
    <div className="streak" aria-label="Recording streak">
      <span className="streak-icon" style={{ color: current > 0 ? '#c0762e' : '#9497a5' }}>
        <FlameIcon />
      </span>
      <span className="streak-line">{line}</span>
      {sub && <span className="streak-sub">· {sub}</span>}
    </div>
  )
}

/**
 * Money coming in, in the recorder's place: the amount first (the keyboard
 * opens once the form has settled), then where it came from, then Cancel
 * and Record right under them. Leaving fades it out before the recorder
 * returns.
 */
function IncomeRecorder({
  app,
  enter,
  exit,
}: {
  app: App
  enter: () => void
  exit: () => void
}) {
  const rec = app.incomeRec!
  const amount = useRef<HTMLInputElement>(null)
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    const t = window.setTimeout(() => amount.current?.focus(), 480)
    return () => window.clearTimeout(t)
  }, [])
  const cancel = () => {
    setLeaving(true)
    window.setTimeout(() => app.setIncomeRec(null), 300)
  }
  // Where money usually comes from, newest first.
  const names = [
    ...new Set(
      app.data.incomes
        .slice()
        .sort((a, b) => (b.receivedAt ?? 0) - (a.receivedAt ?? 0))
        .map((i) => i.name),
    ),
  ].slice(0, 4)
  const v = Number(rec.amt) || 0
  return (
    <div className={'recorder recorder-income ' + (leaving ? 'mode-out' : 'mode-in')}>
      <div className="income-title">
        <span className="income-link-icon">
          <InIcon />
        </span>
        Money in
      </div>
      <div
        className="money-row"
        style={{ marginBottom: 0, borderColor: app.errField === 'incamt' ? DANGER : LINE }}
      >
        <span className="money-code">{app.mainCur}</span>
        <input
          ref={amount}
          className="money-input"
          type="text"
          inputMode="decimal"
          aria-label="Income amount"
          placeholder="0"
          enterKeyHint="next"
          value={rec.amt ? groupTyped(rec.amt) : ''}
          onFocus={enter}
          onBlur={exit}
          onChange={(e) => {
            app.setIncomeRec({ ...rec, amt: sanitizeAmount(e.target.value) })
            app.clearErr()
          }}
        />
      </div>
      <input
        className="field mt-9"
        type="text"
        placeholder="From — salary, a client, family…"
        aria-label="Where it came from"
        enterKeyHint="done"
        value={rec.name}
        onFocus={enter}
        onBlur={exit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        onChange={(e) => app.setIncomeRec({ ...rec, name: e.target.value })}
      />
      {names.length > 0 && (
        <div className="pick-row income-names">
          {names.map((n) => (
            <button
              key={n}
              type="button"
              className="pick-chip"
              style={pick(rec.name === n, '#faf9fc', '#4b4f5e')}
              onClick={() => app.setIncomeRec({ ...rec, name: n })}
            >
              {n}
            </button>
          ))}
        </div>
      )}
      <FormError message={app.errField === 'incamt' ? app.formError : ''} />
      <div className="form-actions">
        <button type="button" className="editor-cancel" onClick={cancel}>
          Cancel
        </button>
        <button
          type="button"
          className="editor-save"
          style={{ background: INCOME, borderColor: INCOME }}
          onClick={app.recordIncome}
        >
          {v > 0 ? 'Record ' + app.fmt(v) + ' in' : 'Record income'}
        </button>
      </div>
    </div>
  )
}

/** The last few things recorded, money out and money in, newest first. */
function Recent({ app, rates }: { app: App; rates: Record<string, number> }) {
  const { data, mainCur } = app
  const rows = [
    ...data.items.map((i) => ({
      id: i.id,
      at: i.at,
      income: false,
      title: i.note || app.methodName(i.method),
      // With no description the title already says how it was paid.
      meta: i.note ? app.methodName(i.method) : '',
      method: i.method,
      value: amountIn(rates, i, mainCur),
    })),
    ...data.incomes
      .filter((i) => i.recorded && i.receivedAt)
      .map((i) => ({
        id: i.id,
        at: i.receivedAt!,
        income: true,
        title: i.name,
        meta: 'Income',
        method: null as Method | null,
        value: rates[i.cur] && rates[mainCur] ? (i.amt * rates[i.cur]) / rates[mainCur] : i.amt,
      })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, RECENT)

  if (rows.length === 0) return null

  return (
    <div className="recent">
      <div className="hist-head">
        <span className="label-sm">Recent</span>
        <button type="button" className="see-all" onClick={() => app.go('history')}>
          See all
          <ChevronRight />
        </button>
      </div>

      <div className="tl-card recent-card">
        {rows.map((r) => {
          const Icon = r.method ? MICON[r.method] : InIcon
          return (
            <button
              key={r.id}
              type="button"
              className="tl-row recent-row"
              onClick={() => app.go('history')}
            >
              <span
                className="tl-tile"
                style={{
                  background: r.income ? 'rgba(31,122,92,.1)' : 'rgba(20,22,31,.06)',
                  color: r.income ? INCOME : undefined,
                }}
              >
                <Icon />
              </span>
              <span className="recent-main">
                <span className="tl-note">{r.title}</span>
                <span className="recent-meta">
                  {dayLabel(r.at) + (r.meta ? ' · ' + r.meta : '')}
                </span>
              </span>
              <span className="tl-amount" style={{ color: r.income ? INCOME : undefined }}>
                {(r.income ? '+ ' : '') + app.fmt(r.value)}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
