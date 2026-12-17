import { useEffect, useState } from 'react'
import type { AddKind, App } from '../useApp'
import type { Income, Loan, Plan } from '../types'
import { dayStamp, owed, planTake, shortDate } from '../lib/calc'
import { clean, groupTyped } from '../lib/money'
import { convert } from '../lib/rates'
import { BinIcon, ChevronRight, WarnIcon } from '../components/icons'
import { ACCENT, CurCode, DANGER, FormError, HideEye, LINE, VIOLET, pick } from '../components/ui'
import { CurrencyTabs } from './Stats'
import { INCOME } from './Home'
import { IncomeFormBox, PlanFormBox, Switch } from './Money'

const PRIO_COLOR = { 1: DANGER, 2: VIOLET, 3: '#8f92a0' } as const

const KINDS: { k: AddKind; label: string }[] = [
  { k: 'plan', label: 'Plan' },
  { k: 'income', label: 'Expected income' },
  { k: 'lent', label: 'Money lent' },
  { k: 'debt', label: 'Debt' },
  { k: 'safety', label: 'Safety net' },
]

/**
 * Finances, kept short: the money in hand and the figures beside it, one
 * Add button for everything that changes them, then the lists.
 *
 *   Money in hand — the big number: the everyday accounts only, what can
 *   be reached now. Not savings, not money lent, not income still to come.
 *   Under it: Spendable (the total balance, savings included, less plans
 *   set aside, the safety net and debts, plus income counted in early),
 *   Savings, Planned spending (every plan in full), Planned income, and
 *   the Total balance — money in hand and savings together. An account
 *   switched out of the total is in none of them. A line reading zero is
 *   left out. Update balance is at the card's foot.
 *   ＋ Add — a plan, expected income, money lent, a debt, or the safety net.
 *   Plans, Expected income, Money lent, Debts, Safety net — each shown once
 *   it has something in it; tap a row to change it, pay it back, or remove it.
 *   A plan's Paid makes it an expense, off the balance and into History.
 *   An open form is set apart from the row after it.
 */
export function Position({ app }: { app: App }) {
  const { data, activeCur, balance, plansOff, safetyOff, debtsOff, spend } = app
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
            : kind === 'safety'
              ? !!app.safetyForm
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

  const zero = app.fmtIn(0, activeCur)
  const subs = [
    { label: 'Spendable', value: spend, color: red ? DANGER : violet ? VIOLET : undefined },
    { label: 'Savings', value: app.savingsBal },
    { label: 'Planned spending', value: planTotal },
    { label: 'Planned income', value: incomeTotal },
    { label: 'Total balance', value: app.balanceAll },
  ].filter((r) => app.fmtIn(r.value, activeCur) !== zero)

  // Tapping a plan or an income opens its actions under it — Paid or
  // Received, Edit, and the bin. Edit swaps them for the form. Tapping the
  // row again folds whichever is open; opening one closes everything else.
  const [menu, setMenu] = useState<string | null>(null)
  const closeRows = () => {
    closeAdd()
    app.setPlanForm(null)
    app.setIncomeForm(null)
    app.setSafetyForm(null)
    app.setRepay(null)
  }
  const tapPlan = (p: Plan) => {
    const open = menu === 'p' + p.id || app.planForm?.id === p.id
    closeRows()
    setMenu(open ? null : 'p' + p.id)
  }
  const tapIncome = (i: Income) => {
    const open = menu === 'i' + i.id || app.incomeForm?.id === i.id
    closeRows()
    setMenu(open ? null : 'i' + i.id)
  }
  const editPlan = (p: Plan) => {
    setMenu(null)
    app.openPlanForm(p)
  }
  const editIncome = (i: Income) => {
    setMenu(null)
    app.openIncomeForm(i)
  }
  // Anything else opening — the Add box, a loan, the safety net — closes
  // the actions.
  useEffect(() => {
    if (adding || app.repay || app.safetyForm || app.loanForm) setMenu(null)
  }, [adding, app.repay, app.safetyForm, app.loanForm])
  const editSafety = () => {
    if (app.safetyForm && kind !== 'safety') return app.setSafetyForm(null)
    closeRows()
    app.openSafety()
  }
  const payBack = (l: Loan) => {
    if (app.repay?.loanId !== l.id) {
      closeAdd()
      app.setPlanForm(null)
      app.setIncomeForm(null)
      app.setSafetyForm(null)
    }
    app.openRepay(l.id)
  }

  return (
    <div className="page">
      <div className="headline-30">What you have</div>

      <CurrencyTabs app={app} />

      {/* ---------------- money in hand, and the figures beside it ---------------- */}
      <div className="card card-balance fp-spendable">
        <div className="label-eye">
          <span className="label-sm">Money in hand</span>
          <HideEye hidden={hideBal} onToggle={() => app.setSetting('hideBal')} />
        </div>
        <div className="figure-42">{m(app.fmtIn(balance, activeCur))}</div>
        {/* A line that would read zero is left out. */}
        {subs.length > 0 && (
          <div className="bal-rows">
            {subs.map(({ label, value, color }) => (
              <div className="bal-row" key={label}>
                <span className="bal-label">{label}</span>
                <span className="bal-value" style={{ color }}>
                  {m(app.fmtIn(value, activeCur))}
                </span>
              </div>
            ))}
          </div>
        )}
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
          {kind === 'safety' && <SafetyBox app={app} />}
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

      {/* ---------------- plans ---------------- */}
      {plans.length > 0 && (
        <>
          <div className="section-head">
            <span className="section-label">Plans</span>
            <span className="section-total">{m(app.fmtIn(plansOff, activeCur))} set aside</span>
          </div>
          <div className="list-card">
            {plans.map((p) => {
              const form = app.planForm?.id === p.id
              const acts = menu === 'p' + p.id
              return (
                <div className={form || acts ? 'plan-item is-open' : 'plan-item'} key={p.id}>
                  <button
                    type="button"
                    className="fp-row fp-loan"
                    aria-label={'Plan ' + p.name}
                    aria-expanded={form || acts}
                    onClick={() => tapPlan(p)}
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
                    <span className="fp-amt">
                      {m(app.fmtIn(planTake(rates, p, activeCur), activeCur))}
                    </span>
                  </button>
                  {acts && (
                    <RowActions
                      done="Paid"
                      name={p.name}
                      onDone={() => {
                        setMenu(null)
                        app.payPlan(p)
                      }}
                      onEdit={() => editPlan(p)}
                      onRemove={() => app.askDeletePlan(p)}
                    />
                  )}
                  {form && <PlanFormBox app={app} inCard />}
                </div>
              )
            })}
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
            {incomes.map((i) => {
              const form = app.incomeForm?.id === i.id
              const acts = menu === 'i' + i.id
              return (
                <div className={form || acts ? 'plan-item is-open' : 'plan-item'} key={i.id}>
                  <button
                    type="button"
                    className="fp-row fp-loan"
                    aria-label={'Income ' + i.name}
                    aria-expanded={form || acts}
                    onClick={() => tapIncome(i)}
                  >
                    <span className="plan-main">
                      <span className="plan-name">{i.name}</span>
                      {(i.date || i.counted) && (
                        <span className="plan-date">
                          {[i.date ? shortDate(i.date) : '', i.counted ? 'counted in' : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      )}
                    </span>
                    <span className="fp-amt">{m(app.fmtIn(i.amt, i.cur))}</span>
                  </button>
                  {acts && (
                    <RowActions
                      done="Received"
                      name={i.name}
                      onDone={() => {
                        setMenu(null)
                        app.receiveIncome(i)
                      }}
                      onEdit={() => editIncome(i)}
                      onRemove={() => app.askDeleteIncome(i)}
                    />
                  )}
                  {form && <IncomeFormBox app={app} inCard />}
                </div>
              )
            })}
          </div>
        </>
      )}

      {/* ---------------- money lent, and debts ---------------- */}
      <LoanList app={app} label="Money lent" loans={lent} total={m(app.fmtIn(inView(lent), activeCur)) + ' owed to you'} onTap={payBack} />
      <LoanList app={app} label="Debts" loans={debts} total={m(app.fmtIn(inView(debts), activeCur)) + ' you owe'} onTap={payBack} />

      {/* ---------------- safety net, once set ---------------- */}
      {data.safety.amt > 0 && (
        <>
          <div className="section-head">
            <span className="section-label">Safety net</span>
            <span className="section-total">{m(app.fmtIn(safetyOff, activeCur))} held back</span>
          </div>
          <div className="list-card">
            <div className={app.safetyForm && kind !== 'safety' ? 'plan-item is-open' : 'plan-item'}>
              <button
                type="button"
                className="fp-row fp-loan"
                aria-label="Safety net"
                onClick={editSafety}
              >
                <span className="plan-main">
                  <span className="plan-name">For emergencies</span>
                  <span className="plan-date">70% held back</span>
                </span>
                <span className="fp-amt">{m(app.fmtIn(data.safety.amt, data.safety.cur))}</span>
              </button>
              {app.safetyForm && kind !== 'safety' && <SafetyBox app={app} inCard />}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

/**
 * What a tapped plan or income offers, side by side: mark it done (Paid,
 * Received), change it, or delete it.
 */
function RowActions({
  done,
  name,
  onDone,
  onEdit,
  onRemove,
}: {
  done: string
  name: string
  onDone: () => void
  onEdit: () => void
  onRemove: () => void
}) {
  return (
    <div className="row-actions">
      <button
        type="button"
        className="row-act row-act-main"
        style={{ background: ACCENT, borderColor: ACCENT, color: '#fff' }}
        aria-label={done + ' ' + name}
        onClick={onDone}
      >
        {done}
      </button>
      <button type="button" className="row-act" aria-label={'Edit ' + name} onClick={onEdit}>
        Edit
      </button>
      <button
        type="button"
        className="row-act row-act-bin"
        aria-label={'Remove ' + name}
        onClick={onRemove}
      >
        <BinIcon />
      </button>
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
            <div className={app.repay?.loanId === l.id ? 'plan-item is-open' : 'plan-item'} key={l.id}>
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
        <CurCode cur={f.cur} curs={app.selCurs} onPick={(c) => app.setLoanForm({ ...f, cur: c })} />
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

/**
 * The safety net: one amount, in one currency. 70% of it is held back from
 * spendable. Set from the Add button; changed or removed from its own row.
 */
function SafetyBox({ app, inCard }: { app: App; inCard?: boolean }) {
  const f = app.safetyForm
  if (!f) return null
  const set = app.data.safety.amt > 0
  return (
    <div className="mini-form fp-form">
      <div
        className="money-row"
        style={{ marginBottom: 0, borderColor: app.errField === 'safety' ? DANGER : LINE }}
      >
        <CurCode cur={f.cur} curs={app.selCurs} onPick={(c) => app.setSafetyForm({ cur: c })} />
        <input
          className="money-input"
          type="text"
          inputMode="decimal"
          aria-label="Safety net amount"
          placeholder="0"
          autoFocus={!inCard}
          value={app.fSafety ? groupTyped(app.fSafety) : ''}
          onChange={(e) => app.editSafety(e.target.value)}
        />
      </div>
      <div className="helper" style={{ marginTop: 8 }}>
        70% of it is kept off spendable.
      </div>
      <FormError message={app.errField === 'safety' ? app.formError : ''} />
      <div className="form-actions">
        {set ? (
          <button
            type="button"
            className="editor-cancel"
            style={{ color: DANGER }}
            onClick={app.resetSafety}
          >
            Remove
          </button>
        ) : (
          <button type="button" className="editor-cancel" onClick={() => app.setSafetyForm(null)}>
            Cancel
          </button>
        )}
        <button
          type="button"
          className="editor-save"
          style={{ background: ACCENT, borderColor: LINE }}
          onClick={() => app.saveSafety()}
        >
          {set ? 'Save' : 'Set safety net'}
        </button>
      </div>
    </div>
  )
}
