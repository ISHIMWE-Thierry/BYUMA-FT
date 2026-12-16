import { useEffect, useRef, useState } from 'react'
import type { App } from '../useApp'
import {
  amountIn,
  compareMonths,
  DAY,
  sumFrom,
  dayOffset,
  dayStamp,
  monthIndex,
  monthLabel,
  monthName,
  phaseItems,
  shortDate,
  sortPhases,
  sumIn,
  topCategories,
} from '../lib/calc'
import { ChevronLeft, ChevronRight } from '../components/icons'
import { ACCENT, ChipScroller, DANGER, HideEye, pick } from '../components/ui'
import { INCOME, mixColour } from './Home'

export function CurrencyTabs({ app, flush }: { app: App; flush?: boolean }) {
  return (
    <div className={flush ? 'cur-tabs cur-tabs-flush' : 'cur-tabs'}>
      {app.selCurs.map((c) => (
        <button
          key={c}
          type="button"
          className="cur-tab"
          style={pick(c === app.activeCur, '#fff', '#4b4f5e')}
          onClick={() => app.setBalCur(c)}
        >
          {c}
        </button>
      ))}
    </div>
  )
}

/** "December", from a month index. */
const fullMonth = (index: number) => monthLabel(index).split(' ')[0]

/** How many months the comparison strip shows. */
const MONTHS_SHOWN = 6

/**
 * Analytics: where the money went, and nothing else. One month at a time —
 * this one unless another is picked — compared with the month before, then
 * broken down by how it was paid and by category. Under that, every day and
 * the last months side by side, and the phases, last, for whoever keeps
 * them. Balances and plans live on Finances.
 *
 * Totals leave out any phase kept off the books; the day strip draws
 * everything, as it always has.
 */
export function Stats({ app }: { app: App }) {
  const { data, mainCur } = app
  const rates = data.rates
  const now = Date.now()
  const thisMonth = monthIndex(now)
  const counted = app.counted
  const firstMonth = data.items.length
    ? Math.min(...data.items.map((i) => monthIndex(i.at)))
    : thisMonth

  const [picked, setPicked] = useState(thisMonth)
  const month = Math.min(Math.max(picked, firstMonth), thisMonth)
  const [daysView, setDaysView] = useState<'bars' | 'graph'>('bars')
  const { hideMonth } = data.settings
  const h = (s: string) => (hideMonth ? '••••••' : s)

  const inMonth = (ix: number) => counted.filter((i) => monthIndex(i.at) === ix)
  const items = inMonth(month)
  const current = month === thisMonth
  const { total, before, hasBefore, perDay } = compareMonths(rates, counted, month, mainCur, now)
  const diff = total - before
  const compare = !hasBefore
    ? ''
    : Math.round(diff) === 0
      ? 'The same as ' + fullMonth(month - 1) + (current ? ' by this day' : '')
      : app.fmt(Math.abs(diff)) +
        (diff < 0 ? ' less' : ' more') +
        ' than ' +
        fullMonth(month - 1) +
        (current ? ' by this day' : '')

  const base = total || 1
  const cats = topCategories(rates, items, mainCur, (i) => i.note || app.methodName(i.method))
  const catMax = cats.length ? cats[0].value : 1

  // The last few months, oldest first, for the side-by-side.
  const months: { index: number; value: number }[] = []
  for (let ix = Math.max(firstMonth, thisMonth - MONTHS_SHOWN + 1); ix <= thisMonth; ix++) {
    months.push({ index: ix, value: sumIn(rates, inMonth(ix), mainCur) })
  }
  const monthMax = Math.max(...months.map((m) => m.value), 1)

  const phases = sortPhases(data.phases).slice(0, 3)

  return (
    <div className="page">
      <div className="headline-30">Where the money went</div>

      {/* ---------------- which month ---------------- */}
      <div className="month-step">
        <button
          type="button"
          className="icon-btn"
          aria-label="Month before"
          disabled={month <= firstMonth}
          onClick={() => setPicked(month - 1)}
        >
          <ChevronLeft />
        </button>
        <span className="month-step-label">{current ? 'This month' : monthLabel(month)}</span>
        <button
          type="button"
          className="icon-btn"
          aria-label="Month after"
          disabled={month >= thisMonth}
          onClick={() => setPicked(month + 1)}
        >
          <ChevronRight />
        </button>
      </div>

      {/* ---------------- the overview ---------------- */}
      <div className="card card-month">
        <div className="label-eye">
          <span className="label-sm">Spent in {fullMonth(month)}</span>
          <HideEye hidden={hideMonth} onToggle={() => app.setSetting('hideMonth')} />
        </div>
        <div className="figure-42">{h(app.fmt(total))}</div>
        {items.length === 0 ? (
          <div className="ov-sub">Nothing recorded in {fullMonth(month)}.</div>
        ) : (
          <>
            {compare && !hideMonth && (
              <div
                className="ov-compare"
                style={{ color: diff > 0 ? DANGER : diff < 0 ? INCOME : undefined }}
              >
                {compare}
              </div>
            )}
            <div className="ov-sub">
              {h(app.fmt(perDay))} a day · {items.length}{' '}
              {items.length === 1 ? 'expense' : 'expenses'}
            </div>
          </>
        )}
      </div>

      {/* ---------------- how it was paid ---------------- */}
      <div className="section-label">How it was paid</div>
      <div className="card-list">
        {app.methods.map((mt, ix) => {
          const v = sumFrom(rates, items, mt, mainCur)
          const pct = Math.round((v / base) * 100) + '%'
          return (
            <div className="paid-row" key={mt}>
              <div className="paid-head">
                <span className="dot-9" style={{ background: mixColour(ix) }} />
                <span className="paid-label">{app.methodName(mt)}</span>
                <span className="paid-sum">{app.fmt(v)}</span>
                <span className="paid-pct">{pct}</span>
              </div>
              <div className="track-8">
                <span style={{ width: pct, background: mixColour(ix) }} />
              </div>
            </div>
          )
        })}
      </div>

      {/* ---------------- by category ---------------- */}
      <div className="section-label">By category</div>
      <div className="card-list">
        {cats.length === 0 && <div className="helper" style={{ marginTop: 0 }}>Nothing yet.</div>}
        {cats.map((c, ix) => (
          <div className="paid-row" key={c.name}>
            <div className="cat-head">
              <span className="cat-name">{c.name}</span>
              <span className="cat-sum">{app.fmt(c.value)}</span>
            </div>
            <div className="track-7">
              <span
                style={{
                  width: Math.round((c.value / catMax) * 100) + '%',
                  background: ix === 0 ? ACCENT : 'rgba(20,22,31,.22)',
                }}
              />
            </div>
          </div>
        ))}
      </div>

      {/* ---------------- day by day ---------------- */}
      <div className="section-head">
        <span className="section-label">Day by day</span>
        <div className="seg-mini">
          <button
            type="button"
            className="seg-btn"
            style={pick(daysView === 'bars', '#fff', '#4b4f5e')}
            onClick={() => setDaysView('bars')}
          >
            Bars
          </button>
          <button
            type="button"
            className="seg-btn"
            style={pick(daysView === 'graph', '#fff', '#4b4f5e')}
            onClick={() => setDaysView('graph')}
          >
            Graph
          </button>
        </div>
      </div>
      <div className="card-months">
        {daysView === 'bars' ? <DayBars app={app} /> : <DayGraph app={app} />}
      </div>

      {/* ---------------- month by month ---------------- */}
      <div className="section-label">Month by month</div>
      <div className="card-list">
        {months.map((m) => (
          <button
            type="button"
            className="mbm-row"
            key={m.index}
            aria-pressed={m.index === month}
            onClick={() => setPicked(m.index)}
          >
            <span className="mbm-name" style={{ fontWeight: m.index === month ? 600 : 400 }}>
              {monthName(m.index)}
            </span>
            <span className="mbm-track">
              <span
                style={{
                  width: Math.max(2, Math.round((m.value / monthMax) * 100)) + '%',
                  background: m.index === month ? ACCENT : 'rgba(20,22,31,.2)',
                }}
              />
            </span>
            <span className="mbm-sum">{h(app.fmt(m.value))}</span>
          </button>
        ))}
      </div>

      {/* ---------------- phases, last ---------------- */}
      <div className="section-label">Phases</div>
      <div className="list-card">
        {phases.length === 0 && (
          <div className="helper" style={{ margin: 0, padding: '14px 18px' }}>
            A trip or a semester, read on its own. Start one from History.
          </div>
        )}
        {phases.map((ph) => (
          <div className="plan-item" key={ph.id}>
            <button
              type="button"
              className="plan-row phase-mini"
              onClick={() => app.openPhase(ph.id, 'stats')}
            >
              <span className="plan-main">
                <span className="plan-name">
                  {ph.name}
                  {ph.offBooks && <span className="phase-tag">out of totals</span>}
                </span>
                <span className="plan-date">
                  {shortDate(ph.from)} — {ph.to ? shortDate(ph.to) : 'now'}
                </span>
              </span>
              <span className="plan-amt">
                {app.fmt(sumIn(rates, phaseItems(data.items, ph), mainCur))}
              </span>
              <ChevronRight size={12} color="#9497a5" />
            </button>
          </div>
        ))}
        <button type="button" className="recent-more" onClick={app.goPhases}>
          All phases
          <ChevronRight />
        </button>
      </div>
    </div>
  )
}

/** Every day since the first recorded one, summed in the main currency. */
function dailySeries(app: App) {
  const { items } = app.data
  const now = Date.now()
  const span = items.length
    ? Math.max(...items.map((i) => dayOffset(i.at, now))) + 1
    : 1
  const daily = new Array<number>(span).fill(0)
  for (const i of items) {
    const off = dayOffset(i.at, now)
    if (off >= 0 && off < span) {
      daily[span - 1 - off] += amountIn(app.data.rates, i, app.mainCur)
    }
  }
  return { now, span, daily, max: Math.max(...daily, 1) }
}

// One day of horizontal room; a week and a bit fills a phone's view.
const DAY_W = 38

/**
 * The marks under a strip: the first tick and every 1st name the month.
 * `mark` is the emphasized day — today unless a bar was picked.
 */
function DayTicks({ now, span, mark }: { now: number; span: number; mark?: number }) {
  const strong = mark ?? span - 1
  return (
    <div className="day-ticks">
      {Array.from({ length: span }, (_, ix) => {
        const at = now - (span - 1 - ix) * DAY
        const d = new Date(at)
        const label =
          ix === 0 || d.getDate() === 1 ? dayStamp(at, now) : String(d.getDate())
        return (
          <span key={ix} className={ix === strong ? 'day-tick-today' : undefined}>
            {label}
          </span>
        )
      })}
    </div>
  )
}

/**
 * One bar per day: 14 August is its own bar, 15 August the next. The strip
 * starts at the first recorded day, grows a day at a time, opens docked at
 * today, and slides under the card's edge with a fade on the side holding
 * more days. One shared scale keeps every day comparable.
 *
 * Tapping a bar reads that day: it takes the accent, its amount appears
 * above it, and its tick goes bold. The row is tall enough that the figure
 * always has its headroom, so nothing shifts when it appears. Today plays
 * that role until another day is picked.
 */
function DayBars({ app }: { app: App }) {
  const scroller = useRef<HTMLDivElement | null>(null)
  const hideMonth = app.data.settings.hideMonth
  const { now, span, daily, max } = dailySeries(app)

  // null means today; a number is a day the person tapped to read.
  const [picked, setPicked] = useState<number | null>(null)
  const sel = picked === null || picked >= span ? span - 1 : picked

  // Open at today.
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollLeft = el.scrollWidth
  }, [span])

  return (
    <ChipScroller
      className="day-scroll day-scroll-bars"
      scrollRef={(el) => {
        scroller.current = el
      }}
    >
      <div style={{ width: (span * DAY_W) / 10 + 'rem' }}>
        <div className="bar-row">
          {daily.map((v, ix) => (
            <button
              type="button"
              className="bar-col"
              key={ix}
              aria-label={dayStamp(now - (span - 1 - ix) * DAY, now)}
              aria-pressed={ix === sel}
              onClick={() => setPicked(ix === span - 1 ? null : ix)}
            >
              {ix === sel && (
                <span className="month-figure">{hideMonth ? '•••' : app.fmt(v)}</span>
              )}
              <span
                className="month-bar"
                style={{
                  // Inline styles skip the build's px-to-rem step, so the
                  // design's px are converted here (1rem = 10 design px).
                  height: Math.max(6, Math.round((v / max) * 130)) / 10 + 'rem',
                  background:
                    ix === sel
                      ? ACCENT
                      : ix === span - 1
                        ? 'rgba(59,69,201,.35)'
                        : 'rgba(20,22,31,.15)',
                }}
              />
            </button>
          ))}
        </div>
        <DayTicks now={now} span={span} mark={sel} />
      </div>
    </ChipScroller>
  )
}

/**
 * The same days as a line: one point per day, so the growth and the fall
 * read as a single path. Same width per day, same docking, same fade.
 */
function DayGraph({ app }: { app: App }) {
  const scroller = useRef<HTMLDivElement | null>(null)
  const { now, span, daily, max } = dailySeries(app)

  const BASE = 124
  const width = span * DAY_W
  const x = (ix: number) => ix * DAY_W + DAY_W / 2
  const y = (v: number) => Math.round((BASE - (v / max) * (BASE - 16)) * 10) / 10
  const pts = daily.map((v, ix) => x(ix) + ',' + y(v)).join(' ')

  // Open at the newest day.
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollLeft = el.scrollWidth
  }, [span])

  return (
    <ChipScroller
      className="day-scroll day-scroll-line"
      scrollRef={(el) => {
        scroller.current = el
      }}
    >
      <div style={{ width: width / 10 + 'rem' }}>
        <svg
          className="day-line"
          viewBox={'0 0 ' + width + ' 140'}
          style={{ width: width / 10 + 'rem', height: '14rem' }}
          role="img"
          aria-label="Spending per day since the first recorded expense"
        >
          <polygon
            points={x(0) + ',' + BASE + ' ' + pts + ' ' + x(span - 1) + ',' + BASE}
            fill="rgba(59,69,201,.08)"
          />
          <polyline
            points={pts}
            fill="none"
            stroke={ACCENT}
            strokeWidth="2"
            strokeLinejoin="round"
          />
          {daily.map((v, ix) => (
            <circle
              key={ix}
              cx={x(ix)}
              cy={y(v)}
              r={ix === span - 1 ? 4.5 : 3}
              fill={ix === span - 1 ? ACCENT : '#fff'}
              stroke={ACCENT}
              strokeWidth="1.6"
            />
          ))}
        </svg>
        <DayTicks now={now} span={span} />
      </div>
    </ChipScroller>
  )
}
