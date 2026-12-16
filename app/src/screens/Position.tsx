import type { App } from '../useApp'
import type { Account, Plan } from '../types'
import {
  accountNow,
  dayStamp,
  owed,
  planTake,
  receivedSince,
  safetyTake,
  shortDate,
  spentSince,
} from '../lib/calc'
import { clean, groupTyped, MINUS } from '../lib/money'
import { convert } from '../lib/rates'
import { ChevronRight, MICON, WarnIcon } from '../components/icons'
import { ACCENT, DANGER, FormError, HideEye, LINE, VIOLET, pick } from '../components/ui'
import { CurrencyTabs } from './Stats'
import { INCOME } from './Home'

const PRIO_COLOR = { 1: DANGER, 2: VIOLET, 3: '#8f92a0' } as const

/**
 * Financial position: what can be spent first, then what makes it up.
 *
 *   Spendable — the total, less the plans and the safety net.
 *   Accounts & savings — what each holds, per currency, and the total;
 *     an account switched out of the total is shown and left out.
 *   Money lent — out of the accounts, owed back, never spending.
 *   Plans — what is set aside for what is coming.
 *   Safety net — what is held back for emergencies.
 *
 * Every figure is in the currency picked at the top; each account's own
 * line stays in its own currency.
 */
export function Position({ app }: { app: App }) {
  const { data, activeCur, balance, plansOff, safetyOff, incomeIn, spend } = app
  const rates = data.rates
  const { hideBal } = data.settings
  const m = (s: string) => (hideBal ? '••••••' : s)
  const red = app.shortfall > 0
  const violet = !red && spend < 0

  // Every currency the balance touches, for the "since" lines.
  const codes = [...new Set([...app.selCurs, ...data.accounts.flatMap((a) => a.curs)])]
  const inView = (f: (code: string) => number) =>
    codes.reduce((s, c) => s + convert(rates, f(c), c, activeCur), 0)
  const spent = inView((c) => spentSince(data, c))
  const received = inView((c) => receivedSince(data, c))
  const entered = data.balancesAt > 0

  const everyday = data.accounts.filter((a) => !a.savings)
  const savings = data.accounts.filter((a) => a.savings)

  const open = data.loans.filter((l) => owed(l) > 0.005)
  const settled = data.loans.filter((l) => owed(l) <= 0.005).slice(0, 3)
  const owedTotal = open.reduce((s, l) => s + convert(rates, owed(l), l.cur, activeCur), 0)

  const plans = data.plans
    .slice()
    .sort((a, b) => a.prio - b.prio || (a.date || '￿').localeCompare(b.date || '￿'))

  return (
    <div className="page">
      <div className="headline-30">What you have</div>

      <CurrencyTabs app={app} />

      {/* ---------------- spendable, first ---------------- */}
      <div className="card card-balance fp-spendable">
        <div className="label-eye">
          <span className="label-sm">Spendable</span>
          <HideEye hidden={hideBal} onToggle={() => app.setSetting('hideBal')} />
        </div>
        <div className="figure-42" style={{ color: red ? DANGER : violet ? VIOLET : '#14161f' }}>
          {m(app.fmtIn(spend, activeCur))}
        </div>
        <div className="bal-rows">
          <div className="bal-row">
            <span className="bal-label">Total balances</span>
            <span className="bal-value">{m(app.fmtIn(balance, activeCur))}</span>
          </div>
          <div className="bal-row">
            <span className="bal-label">Plans</span>
            <span className="bal-value">{m(MINUS + ' ' + app.fmtIn(plansOff, activeCur))}</span>
          </div>
          <div className="bal-row">
            <span className="bal-label">Safety net</span>
            <span className="bal-value">{m(MINUS + ' ' + app.fmtIn(safetyOff, activeCur))}</span>
          </div>
          {incomeIn > 0 && (
            <div className="bal-row">
              <span className="bal-label">Income counted in early</span>
              <span className="bal-value">{m('+ ' + app.fmtIn(incomeIn, activeCur))}</span>
            </div>
          )}
        </div>
        {(red || violet) && (
          <div
            className="bal-warn"
            style={{ background: red ? 'rgba(180,85,58,.09)' : 'rgba(123,94,199,.1)' }}
          >
            <span style={{ display: 'flex' }}>
              <WarnIcon color={red ? DANGER : VIOLET} />
            </span>
            <span style={{ color: red ? DANGER : VIOLET }}>
              {red
                ? 'Under your P1 plans by ' + app.fmtIn(app.shortfall, activeCur) + '.'
                : safetyOff > 0
                  ? 'Eating into your safety net.'
                  : 'Your plans leave nothing spare.'}
            </span>
          </div>
        )}
      </div>

      {/* ---------------- accounts & savings ---------------- */}
      <div className="section-label">Accounts &amp; savings</div>
      <div className="list-card">
        {!entered && (
          <div className="fp-empty">Enter what each account holds.</div>
        )}
        {everyday.map((a) => (
          <AccountLines key={a.id} app={app} a={a} />
        ))}
        {savings.length > 0 && <div className="fp-group">Savings</div>}
        {savings.map((a) => (
          <AccountLines key={a.id} app={app} a={a} />
        ))}
        {entered && spent > 0 && (
          <div className="fp-row fp-since">
            <span className="fp-since-label">Spent since {dayStamp(data.balancesAt)}</span>
            <span className="fp-amt">{m(MINUS + ' ' + app.fmtIn(spent, activeCur))}</span>
          </div>
        )}
        {entered && received > 0 && (
          <div className="fp-row fp-since">
            <span className="fp-since-label">Came in since {dayStamp(data.balancesAt)}</span>
            <span className="fp-amt" style={{ color: INCOME }}>
              {m('+ ' + app.fmtIn(received, activeCur))}
            </span>
          </div>
        )}
        <div className="fp-total">
          <span>Total balances</span>
          <span>{m(app.fmtIn(balance, activeCur))}</span>
        </div>
        <button type="button" className="card-footer-btn fp-door" onClick={() => app.goBalance('position')}>
          Update balance
          <ChevronRight />
        </button>
      </div>

      {/* ---------------- 2. money lent ---------------- */}
      <div className="section-head">
        <span className="section-label">Money lent</span>
        {owedTotal > 0 && (
          <span className="section-total">{m(app.fmtIn(owedTotal, activeCur))} owed to you</span>
        )}
      </div>
      <div className="list-card">
        {data.loans.length === 0 && !app.loanForm && (
          <div className="fp-empty">
            Lent money leaves its account. It is not spending.
          </div>
        )}
        {[...open, ...settled].map((l) => {
          const left = owed(l)
          const acc = data.accounts.find((a) => a.id === l.accountId)
          const done = left <= 0.005
          return (
            <div className="plan-item" key={l.id}>
              <button
                type="button"
                className="fp-row fp-loan"
                style={{ opacity: done ? 0.55 : 1 }}
                aria-label={'Loan to ' + l.person}
                onClick={() => (done ? app.askDeleteLoan(l.id) : app.openRepay(l.id))}
              >
                <span className="plan-main">
                  <span className="plan-name">{l.person}</span>
                  <span className="plan-date">
                    {done ? 'paid back' : 'from ' + (acc?.name ?? 'an account') + ' · ' + dayStamp(l.at)}
                  </span>
                </span>
                <span className="fp-loan-amts">
                  <span className="fp-amt">{m(app.fmtIn(done ? l.amt : left, l.cur))}</span>
                  {!done && left < l.amt && (
                    <span className="plan-date">of {m(app.fmtIn(l.amt, l.cur))}</span>
                  )}
                </span>
              </button>
              {app.repay?.loanId === l.id && <RepayBox app={app} />}
            </div>
          )
        })}
        {app.loanForm ? (
          <LoanBox app={app} />
        ) : (
          <button type="button" className="card-footer-btn fp-door" onClick={app.openLoanForm}>
            ＋ Lend money
          </button>
        )}
      </div>

      {/* ---------------- 3. plans ---------------- */}
      <div className="section-head">
        <span className="section-label">Plans</span>
        {plansOff > 0 && (
          <span className="section-total">{m(app.fmtIn(plansOff, activeCur))} set aside</span>
        )}
      </div>
      <div className="list-card">
        {plans.length === 0 && (
          <div className="fp-empty">Nothing planned yet.</div>
        )}
        {plans.map((p: Plan) => (
          <div className="fp-row" key={p.id}>
            <span
              className="prio-badge"
              style={{ color: PRIO_COLOR[p.prio], borderColor: PRIO_COLOR[p.prio] }}
            >
              P{p.prio}
            </span>
            <span className="plan-main">
              <span className="plan-name">{p.name}</span>
              <span className="plan-date">
                {p.date ? shortDate(p.date) + ' · ' : ''}
                {p.prio === 1 ? 'all set aside' : p.prio === 2 ? 'half set aside' : 'a fifth set aside'}
              </span>
            </span>
            <span className="fp-amt">{m(app.fmtIn(planTake(rates, p, activeCur), activeCur))}</span>
          </div>
        ))}
        <button type="button" className="card-footer-btn fp-door" onClick={app.goPlans}>
          Manage plans
          <ChevronRight />
        </button>
      </div>

      {/* ---------------- 4. safety net ---------------- */}
      <div className="section-label">Safety net</div>
      <div className="list-card">
        <div className="fp-row">
          <span className="plan-main">
            <span className="plan-name">
              {data.safety.amt > 0 ? m(app.fmtIn(data.safety.amt, data.safety.cur)) : 'Not set'}
            </span>
            <span className="plan-date">
              {data.safety.amt > 0 ? '70% held back' : 'For emergencies'}
            </span>
          </span>
          <span className="fp-amt">{m(app.fmtIn(safetyTake(rates, data.safety, activeCur), activeCur))}</span>
        </div>
        <button type="button" className="card-footer-btn fp-door" onClick={app.goPlans}>
          {data.safety.amt > 0 ? 'Change' : 'Set a safety net'}
          <ChevronRight />
        </button>
      </div>

    </div>
  )
}

/**
 * One account on Finances: its amount beside it when it holds one
 * currency, one line per currency under it when it holds several.
 * An account left out of the total says so.
 */
function AccountLines({ app, a }: { app: App; a: Account }) {
  const { data } = app
  const m = (s: string) => (data.settings.hideBal ? '••••••' : s)
  const Icon = MICON[a.kind]
  const many = a.curs.length > 1
  return (
    <div className="fp-acc" style={{ opacity: a.excluded ? 0.6 : 1 }}>
      <div className="fp-row">
        <span className="acc-tile">
          <Icon />
        </span>
        <span className="plan-main">
          <span className="plan-name">{a.name}</span>
          <span className="plan-date">
            {[many ? a.curs.join(' · ') : a.curs[0], a.excluded ? 'not in the total' : null]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        {!many && (
          <span className="fp-amt">{m(app.fmtIn(accountNow(data, a, a.curs[0]), a.curs[0]))}</span>
        )}
      </div>
      {many &&
        a.curs.map((c) => (
          <div className="fp-cur" key={c}>
            <span>{c}</span>
            <span className="fp-amt">{m(app.fmtIn(accountNow(data, a, c), c))}</span>
          </div>
        ))}
    </div>
  )
}

/** Lending: to whom, how much, and from which account. */
function LoanBox({ app }: { app: App }) {
  const f = app.loanForm!
  const err = (k: string) => (app.errField === k ? DANGER : LINE)
  return (
    <div className="mini-form fp-form">
      <input
        className="field"
        type="text"
        placeholder="Who has it?"
        aria-label="Lent to"
        autoFocus
        value={f.person}
        onChange={(e) => {
          app.setLoanForm({ ...f, person: e.target.value })
          app.clearErr()
        }}
        style={{ borderColor: err('lperson') }}
      />
      <div className="money-row mt-9" style={{ marginBottom: 0, borderColor: err('lamt') }}>
        <span className="money-code">{f.cur}</span>
        <input
          className="money-input"
          type="text"
          inputMode="decimal"
          aria-label="Amount lent"
          placeholder="0"
          value={f.amt ? groupTyped(f.amt) : ''}
          onChange={(e) => {
            app.setLoanForm({ ...f, amt: clean(e.target.value) })
            app.clearErr()
          }}
        />
      </div>
      <div className="fp-from">From</div>
      <div className="pick-row" style={{ marginTop: 6 }}>
        {app.data.accounts.map((a) => (
          <button
            key={a.id}
            type="button"
            className="pick-chip"
            style={pick(a.id === f.accountId, '#faf9fc', '#4b4f5e')}
            onClick={() => app.setLoanForm({ ...f, accountId: a.id })}
          >
            {a.name}
          </button>
        ))}
      </div>
      <div className="fp-from">In</div>
      {
        <div className="pick-row" style={{ marginTop: 6 }}>
          {app.selCurs.map((c) => (
            <button
              key={c}
              type="button"
              className="pick-chip"
              style={pick(c === f.cur, '#faf9fc', '#4b4f5e')}
              onClick={() => app.setLoanForm({ ...f, cur: c })}
            >
              {c}
            </button>
          ))}
        </div>
      }
      <FormError message={['lperson', 'lamt', 'lacc'].includes(app.errField) ? app.formError : ''} />
      <div className="form-actions">
        <button type="button" className="editor-cancel" onClick={() => app.setLoanForm(null)}>
          Cancel
        </button>
        <button
          type="button"
          className="editor-save"
          style={{ background: ACCENT, borderColor: LINE }}
          onClick={app.saveLoan}
        >
          Lend
        </button>
      </div>
    </div>
  )
}

/** Paying back: all of what is owed unless another amount is typed. */
function RepayBox({ app }: { app: App }) {
  const r = app.repay!
  const loan = app.data.loans.find((l) => l.id === r.loanId)
  if (!loan) return null
  const left = owed(loan)
  return (
    <div className="mini-form fp-form">
      <div
        className="money-row"
        style={{ marginBottom: 0, borderColor: app.errField === 'rpamt' ? DANGER : LINE }}
      >
        <span className="money-code">{loan.cur}</span>
        <input
          className="money-input"
          type="text"
          inputMode="decimal"
          aria-label="Amount paid back"
          placeholder={groupTyped(String(Math.round(left * 100) / 100))}
          value={r.amt ? groupTyped(r.amt) : ''}
          onChange={(e) => {
            app.setRepay({ ...r, amt: clean(e.target.value) })
            app.clearErr()
          }}
        />
      </div>
      <div className="helper" style={{ marginTop: 8 }}>
        Empty means all of it.
      </div>
      <FormError message={app.errField === 'rpamt' ? app.formError : ''} />
      <div className="form-actions">
        <button
          type="button"
          className="editor-cancel"
          style={{ color: DANGER }}
          onClick={() => app.askDeleteLoan(loan.id)}
        >
          Remove
        </button>
        <button
          type="button"
          className="editor-save"
          style={{ background: INCOME, borderColor: INCOME }}
          onClick={app.saveRepay}
        >
          Paid back
        </button>
      </div>
    </div>
  )
}
