import { useEffect, useState } from 'react'
import type { AddKind, App } from '../useApp'
import type { Income, Loan, Plan } from '../types'
import { dayStamp, owed, planTake, shortDate } from '../lib/calc'
import { clean, groupTyped, MINUS } from '../lib/money'
import { convert } from '../lib/rates'
import { ChevronRight, WarnIcon } from '../components/icons'
import { ACCENT, DANGER, FormError, HideEye, LINE, VIOLET, pick } from '../components/ui'
import { CurrencyTabs } from './Stats'
import { INCOME } from './Home'
import { IncomeFormBox, PlanFormBox, Switch } from './Money'

const PRIO_COLOR = { 1: DANGER, 2: VIOLET, 3: '#8f92a0' } as const

const KINDS: { k: AddKind; label: string }[] = [
  { k: 'plan', label: 'Plan' },
  { k: 'income', label: 'Expected income' },
  { k: 'lent', label: 'Money lent' },
  { k: 'debt', label: 'Debt' },
]

/**
 * Finances, kept short: what is ready to use and what is coming, one Add
 * button for everything that changes it, then the details.
 *
 *   Ready to use — the big number, with money lent, expected spending and
 *   expected income under it. The accounts live behind Update balance.
 *   ＋ Add — a plan, expected income, money lent, or a debt; the form
 *   follows the choice.
 *   How it adds up — Total balances − Plans set aside − Safety net − Debts
 *   (+ income counted in early) = Ready to use.
 *   Plans, Expected income, Money lent, Debts — each shown once it has
 *   something in it; tap a row to change it, pay it back, or remove it.
 *   Safety net — one line, leading to where it is set.
 */
export function Position({ app }: { app: App }) {
  const { data, activeCur, balance, plansOff, safetyOff, incomeIn, debtsOff, spend } = app
  const rates = data.rates
  const { hideBal } = data.settings
  const m = (s: string) => (hideBal ? '••••••' : s)
  const red = app.shortfall > 0
  const violet = !red && spend < 0

  // The Add box stays open while the form it opened is open; saving or
  // cancelling that form closes it.
  const [adding, setAdding] = useState(false)
  const [kind, setKind] = useState<AddKind | null>(null)
  const formOpen =
    kind === 'plan'
      ? app.planForm?.id === null
      : kind === 'income'
        ? app.incomeForm?.id === null
        : kind === 'lent'
          ? !!app.loanForm && !app.loanForm.owe
          : kind === 'debt'
            ? !!app.loanForm?.owe
            : false
  useEffect(() => {
    if (kind && !formOpen) {
      setKind(null)
      setAdding(false)
    }
  }, [kind, formOpen])
  const choose = (k: AddKind) => {
    setKind(k)
    app.openAdd(k)
  }
  const closeAdd = () => {
    app.openAdd(null)
    setKind(null)
    setAdding(false)
  }

  const plans = data.plans
    .slice()
    .sort((a, b) => a.prio - b.prio || (a.date || '￿').localeCompare(b.date || '￿'))
  const incomes = data.incomes
    .filter((i) => !i.receivedAt)
    .sort((a, b) => (a.date || '￿').localeCompare(b.date || '￿'))
  const lent = data.loans.filter((l) => !l.owe && owed(l) > 0.005)
  const debts = data.loans.filter((l) => l.owe && owed(l) > 0.005)
  const inView = (ls: Loan[]) =>
    ls.reduce((s, l) => s + convert(rates, owed(l), l.cur, activeCur), 0)
  const incomeTotal = incomes.reduce((s, i) => s + convert(rates, i.amt, i.cur, activeCur), 0)
  // Expected spending is every plan in full; Ready to use only holds back
  // the part each priority sets aside.
  const planTotal = data.plans.reduce((s, p) => s + convert(rates, p.amt, p.cur, activeCur), 0)

  // A row's own form folds in under it; opening one closes everything else.
  const editPlan = (p: Plan) => {
    if (app.planForm?.id === p.id) return app.setPlanForm(null)
    closeAdd()
    app.openPlanForm(p)
  }
  const editIncome = (i: Income) => {
    if (app.incomeForm?.id === i.id) return app.setIncomeForm(null)
    closeAdd()
    app.openIncomeForm(i)
  }
  const payBack = (l: Loan) => {
    if (app.repay?.loanId !== l.id) closeAdd()
    app.openRepay(l.id)
  }

  return (
    <div className="page">
      <div className="headline-30">What you have</div>

      <CurrencyTabs app={app} />

      {/* ---------------- ready to use, and what is coming ---------------- */}
      <div className="card card-balance fp-spendable">
        <div className="label-eye">
          <span className="label-sm">Ready to use</span>
          <HideEye hidden={hideBal} onToggle={() => app.setSetting('hideBal')} />
        </div>
        <div className="figure-42" style={{ color: red ? DANGER : violet ? VIOLET : '#14161f' }}>
          {m(app.fmtIn(spend, activeCur))}
        </div>
        <div className="bal-rows">
          <div className="bal-row">
            <span className="bal-label">Money lent</span>
            <span className="bal-value">{m(app.fmtIn(inView(lent), activeCur))}</span>
          </div>
          <div className="bal-row">
            <span className="bal-label">Expected spending</span>
            <span className="bal-value">{m(app.fmtIn(planTotal, activeCur))}</span>
          </div>
          <div className="bal-row">
            <span className="bal-label">Expected income</span>
            <span className="bal-value">{m(app.fmtIn(incomeTotal, activeCur))}</span>
          </div>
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
                ? 'Short of your ' + (debtsOff > 0 ? 'P1 plans and debts' : 'P1 plans') + ' by ' +
                  app.fmtIn(app.shortfall, activeCur) + '.'
                : safetyOff > 0
                  ? 'Eating into your safety net.'
                  : 'Your plans leave nothing spare.'}
            </span>
          </div>
        )}
        <div className="card-footer">
          <button type="button" className="card-footer-btn" onClick={() => app.goBalance('position')}>
            Update balance
            <ChevronRight />
          </button>
        </div>
      </div>

      {/* ---------------- the one Add button ---------------- */}
      {adding ? (
        <div className="list-card fp-add-box">
          <div className="fp-kinds" role="group" aria-label="What to add">
            {KINDS.map(({ k, label }) => (
              <button
                key={k}
                type="button"
                className="pick-chip fp-kind"
                aria-pressed={kind === k}
                style={pick(kind === k, '#faf9fc', '#4b4f5e')}
                onClick={() => choose(k)}
              >
                {label}
              </button>
            ))}
          </div>
          {kind === 'plan' && <PlanFormBox app={app} />}
          {kind === 'income' && <IncomeFormBox app={app} />}
          {(kind === 'lent' || kind === 'debt') && <LoanBox app={app} />}
          {!kind && (
            <button type="button" className="card-footer-btn fp-door" onClick={closeAdd}>
              Cancel
            </button>
          )}
        </div>
      ) : (
        <button type="button" className="fp-add" onClick={() => setAdding(true)}>
          ＋ Add
        </button>
      )}

      {/* ---------------- the details: how Ready to use adds up ---------------- */}
      <div className="section-label">How it adds up</div>
      <div className="list-card fp-sum">
        <div className="fp-sum-row">
          <span>Total balances</span>
          <span>{m(app.fmtIn(balance, activeCur))}</span>
        </div>
        <div className="fp-sum-row">
          <span>Plans set aside</span>
          <span>{m(MINUS + ' ' + app.fmtIn(plansOff, activeCur))}</span>
        </div>
        <div className="fp-sum-row">
          <span>Safety net</span>
          <span>{m(MINUS + ' ' + app.fmtIn(safetyOff, activeCur))}</span>
        </div>
        {debtsOff > 0 && (
          <div className="fp-sum-row">
            <span>Debts</span>
            <span>{m(MINUS + ' ' + app.fmtIn(debtsOff, activeCur))}</span>
          </div>
        )}
        {incomeIn > 0 && (
          <div className="fp-sum-row">
            <span>Income counted in early</span>
            <span>{m('+ ' + app.fmtIn(incomeIn, activeCur))}</span>
          </div>
        )}
        <div className="fp-sum-row fp-sum-total">
          <span>Ready to use</span>
          <span>{m(app.fmtIn(spend, activeCur))}</span>
        </div>
      </div>

      {/* ---------------- plans ---------------- */}
      {plans.length > 0 && (
        <>
          <div className="section-head">
            <span className="section-label">Plans</span>
            <span className="section-total">{m(app.fmtIn(plansOff, activeCur))} set aside</span>
          </div>
          <div className="list-card">
            {plans.map((p) => (
              <div className="plan-item" key={p.id}>
                <button
                  type="button"
                  className="fp-row fp-loan"
                  aria-label={'Plan ' + p.name}
                  onClick={() => editPlan(p)}
                >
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
                      {app.fmtIn(p.amt, p.cur)}
                    </span>
                  </span>
                  <span className="fp-amt">{m(app.fmtIn(planTake(rates, p, activeCur), activeCur))}</span>
                </button>
                {app.planForm?.id === p.id && <PlanFormBox app={app} inCard />}
              </div>
            ))}
          </div>
        </>
      )}

      {/* ---------------- expected income ---------------- */}
      {incomes.length > 0 && (
        <>
          <div className="section-head">
            <span className="section-label">Expected income</span>
            <span className="section-total">{m(app.fmtIn(incomeTotal, activeCur))}</span>
          </div>
          <div className="list-card">
            {incomes.map((i) => (
              <div className="plan-item" key={i.id}>
                <div className="fp-row">
                  <button
                    type="button"
                    className="fp-loan fp-grow"
                    aria-label={'Income ' + i.name}
                    onClick={() => editIncome(i)}
                  >
                    <span className="plan-main">
                      <span className="plan-name">{i.name}</span>
                      <span className="plan-date">
                        {[i.date ? shortDate(i.date) : '', i.counted ? 'counted in' : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    <span className="fp-amt">{m(app.fmtIn(i.amt, i.cur))}</span>
                  </button>
                  <button
                    type="button"
                    className="received-btn"
                    style={{ background: ACCENT, color: '#fff', borderColor: ACCENT }}
                    aria-label={'Received ' + i.name}
                    onClick={() => app.receiveIncome(i)}
                  >
                    Received
                  </button>
                </div>
                {app.incomeForm?.id === i.id && <IncomeFormBox app={app} inCard />}
              </div>
            ))}
          </div>
        </>
      )}

      {/* ---------------- money lent, and debts ---------------- */}
      <LoanList app={app} label="Money lent" loans={lent} total={m(app.fmtIn(inView(lent), activeCur)) + ' owed to you'} onTap={payBack} />
      <LoanList app={app} label="Debts" loans={debts} total={m(app.fmtIn(inView(debts), activeCur)) + ' you owe'} onTap={payBack} />

      {/* ---------------- safety net: one line ---------------- */}
      <div className="list-card fp-safety">
        <button type="button" className="fp-row fp-loan" onClick={app.goPlans}>
          <span className="plan-main">
            <span className="plan-name">Safety net</span>
            <span className="plan-date">
              {data.safety.amt > 0
                ? m(app.fmtIn(data.safety.amt, data.safety.cur)) + ' · 70% held back'
                : 'Not set'}
            </span>
          </span>
          <span className="fp-amt">{m(app.fmtIn(safetyOff, activeCur))}</span>
          <ChevronRight />
        </button>
      </div>
    </div>
  )
}

/** Money lent or debts: one row each, tapped to pay back. */
function LoanList({
  app,
  label,
  loans,
  total,
  onTap,
}: {
  app: App
  label: string
  loans: Loan[]
  total: string
  onTap: (l: Loan) => void
}) {
  if (!loans.length) return null
  const m = (s: string) => (app.data.settings.hideBal ? '••••••' : s)
  return (
    <>
      <div className="section-head">
        <span className="section-label">{label}</span>
        <span className="section-total">{total}</span>
      </div>
      <div className="list-card">
        {loans.map((l) => {
          const left = owed(l)
          const acc = app.data.accounts.find((a) => a.id === l.accountId)
          const where = l.before ? '' : (l.owe ? 'into ' : 'from ') + (acc?.name ?? 'an account')
          return (
            <div className="plan-item" key={l.id}>
              <button
                type="button"
                className="fp-row fp-loan"
                aria-label={(l.owe ? 'Debt to ' : 'Loan to ') + l.person}
                onClick={() => onTap(l)}
              >
                <span className="plan-main">
                  <span className="plan-name">{l.person}</span>
                  <span className="plan-date">{[where, dayStamp(l.at)].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="fp-loan-amts">
                  <span className="fp-amt">{m(app.fmtIn(left, l.cur))}</span>
                  {left < l.amt && <span className="plan-date">of {m(app.fmtIn(l.amt, l.cur))}</span>}
                </span>
              </button>
              {app.repay?.loanId === l.id && <RepayBox app={app} />}
            </div>
          )
        })}
      </div>
    </>
  )
}

/**
 * Lending or borrowing: who, how much, in which currency, and through
 * which account. The switch says whether the money moves now or is
 * already in the balance — a loan from before is only tracked.
 */
function LoanBox({ app }: { app: App }) {
  const f = app.loanForm
  if (!f) return null
  const err = (k: string) => (app.errField === k ? DANGER : LINE)
  const { owe } = f
  const accounts = app.data.accounts
  return (
    <div className="mini-form fp-form">
      <input
        className="field"
        type="text"
        placeholder={owe ? 'Who do you owe?' : 'Who has it?'}
        aria-label={owe ? 'Owed to' : 'Lent to'}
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
          aria-label={owe ? 'Amount owed' : 'Amount lent'}
          placeholder="0"
          value={f.amt ? groupTyped(f.amt) : ''}
          onChange={(e) => {
            app.setLoanForm({ ...f, amt: clean(e.target.value) })
            app.clearErr()
          }}
        />
      </div>
      {app.selCurs.length > 1 && (
        <div className="pick-row" aria-label="Currency">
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
      )}
      {accounts.length > 1 && (
        <>
          <div className="fp-from">{owe ? 'Into' : 'From'}</div>
          <div className="pick-row fp-wrap" style={{ marginTop: 6 }}>
            {accounts.map((a) => (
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
        </>
      )}
      <Switch
        label={owe ? 'Add it to the balance' : 'Take it out of the balance'}
        hint={f.moves ? undefined : owe ? 'Already in it. Only tracked.' : 'Already out of it. Only tracked.'}
        on={f.moves}
        onToggle={() => app.setLoanForm({ ...f, moves: !f.moves })}
      />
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
          {owe ? 'Add debt' : 'Lend'}
        </button>
      </div>
    </div>
  )
}

/** Paying back, either way: all of what is left unless another amount is typed. */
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
          aria-label={loan.owe ? 'Amount paid' : 'Amount paid back'}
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
          {loan.owe ? 'Paid' : 'Paid back'}
        </button>
      </div>
    </div>
  )
}
