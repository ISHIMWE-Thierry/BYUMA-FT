import type { App } from '../useApp'
import type { Account, Method, Prio } from '../types'
import { clean, groupTyped } from '../lib/money'
import { convert } from '../lib/rates'
import { ACCENT, CurCode, DANGER, FormError, LINE, pick } from '../components/ui'
import { ChevronRight, MICON } from '../components/icons'

const border = (app: App, field: string) => (app.errField === field ? DANGER : LINE)

const KINDS: { k: Method; label: string }[] = [
  { k: 'bank', label: 'Bank' },
  { k: 'cash', label: 'Cash' },
  { k: 'momo', label: 'Phone' },
]

/** A switch row, as the forms use them. */
export function Switch({ label, hint, on, onToggle }: { label: string; hint?: string; on: boolean; onToggle: () => void }) {
  return (
    <div className="count-row">
      <span>
        <span className="toggle-label">{label}</span>
        {hint && <span className="toggle-hint acc-switch-hint">{hint}</span>}
      </span>
      <button
        type="button"
        className="toggle"
        role="switch"
        aria-checked={on}
        aria-label={label}
        onClick={onToggle}
        style={{
          background: on ? ACCENT : 'rgba(20,22,31,.14)',
          justifyContent: on ? 'flex-end' : 'flex-start',
        }}
      >
        <span />
      </button>
    </div>
  )
}

/**
 * The account form — a name, an icon, the currencies it holds (Cash can
 * hold several), whether it is savings, and whether it counts in the
 * total. Drops in under the account being changed, or under an add link.
 * Changing one also offers to remove it.
 */
function AccFormBox({ app, inCard, account }: { app: App; inCard?: boolean; account?: Account }) {
  const form = app.accForm
  if (!form) return null
  const toggleCur = (c: string) => {
    const has = form.curs.includes(c)
    const curs = has ? form.curs.filter((x) => x !== c) : [...form.curs, c]
    app.setAccForm({ ...form, curs })
    app.clearErr()
  }

  return (
    <div className={inCard ? 'mini-form mini-form-card' : 'mini-form'}>
      <input
        className="field"
        type="text"
        placeholder={form.savings ? 'What is it? Equity Saving, a box…' : 'What is it? Ziraat, Albaraka…'}
        value={form.name}
        onChange={(e) => {
          app.setAccForm({ ...form, name: e.target.value })
          app.clearErr()
        }}
        style={{ borderColor: border(app, 'accname') }}
      />

      <div className="prio-seg">
        {KINDS.map(({ k, label }) => {
          const Icon = MICON[k]
          return (
            <button
              key={k}
              type="button"
              className="prio-btn"
              style={pick(form.kind === k, '#faf9fc', '#4b4f5e')}
              onClick={() => app.setAccForm({ ...form, kind: k })}
            >
              <span style={{ display: 'flex' }}>
                <Icon />
              </span>
              <span className="prio-btn-word">{label}</span>
            </button>
          )
        })}
      </div>

      {/* Every currency it holds: one for a bank, several for cash. */}
      <div className="acc-curs-label">Holds</div>
      <div className="pick-row" style={{ marginTop: 6 }}>
        {app.selCurs.map((c) => (
          <button
            key={c}
            type="button"
            className="pick-chip"
            aria-pressed={form.curs.includes(c)}
            style={pick(form.curs.includes(c), '#faf9fc', '#4b4f5e')}
            onClick={() => toggleCur(c)}
          >
            {c}
          </button>
        ))}
      </div>

      <Switch
        label="Savings account"
        on={form.savings}
        onToggle={() => app.setAccForm({ ...form, savings: !form.savings })}
      />
      <Switch
        label="Count in total balance"
        hint={form.counted ? undefined : 'Shown, not counted.'}
        on={form.counted}
        onToggle={() => app.setAccForm({ ...form, counted: !form.counted })}
      />

      <FormError message={['accname', 'acccur', 'accrm'].includes(app.errField) ? app.formError : ''} />
      <div className="form-actions">
        <button type="button" className="editor-cancel" onClick={() => app.setAccForm(null)}>
          Cancel
        </button>
        {account && (
          <button
            type="button"
            className="editor-cancel"
            style={{ color: DANGER }}
            aria-label={'Remove ' + account.name}
            onClick={() => app.askRemoveAcc(account)}
          >
            Remove
          </button>
        )}
        <button
          type="button"
          className="editor-save"
          style={{ background: ACCENT, borderColor: LINE }}
          onClick={app.saveAcc}
        >
          {form.id ? 'Save changes' : form.savings ? 'Add savings' : 'Add account'}
        </button>
      </div>
    </div>
  )
}

/** One field: what an account holds in one currency. */
function BalField({ app, a, c, label }: { app: App; a: Account; c: string; label: string }) {
  const key = a.id + '|' + c
  return (
    <div className="bal-line-amt" style={{ borderColor: border(app, 'bal' + key) }}>
      <span className="bal-line-cur">{c}</span>
      <input
        className="money-input"
        type="text"
        inputMode="decimal"
        aria-label={label}
        placeholder="0"
        value={app.fBal[key] ? groupTyped(app.fBal[key]) : ''}
        onChange={(e) => {
          app.setFBal({ ...app.fBal, [key]: clean(e.target.value) })
          app.clearErr()
        }}
      />
    </div>
  )
}

/** An account on Update balance: one field beside it, or one per currency under it. */
function BalAccount({ app, a }: { app: App; a: Account }) {
  const Icon = MICON[a.kind]
  const form = app.accForm
  const many = a.curs.length > 1
  // The field already says the currency; only say what it cannot show.
  const meta = a.excluded ? 'Not counted' : ''
  return (
    <div className={form && form.id === a.id ? 'plan-item is-open' : 'plan-item'}>
      <div className="bal-line">
        <span className="acc-tile">
          <Icon />
        </span>
        <button
          type="button"
          className="bal-line-name"
          aria-label={'Change ' + a.name}
          onClick={() => app.openAccForm(a)}
        >
          <span className="plan-name bal-name">
            {a.name}
            <ChevronRight size={10} color="#9497a5" />
          </span>
          {meta && <span className="plan-date">{meta}</span>}
        </button>
        {!many && <BalField app={app} a={a} c={a.curs[0]} label={a.name + ' balance'} />}
      </div>
      {many && (
        <div className="bal-curs">
          {a.curs.map((c) => (
            <BalField key={c} app={app} a={a} c={c} label={a.name + ' ' + c + ' balance'} />
          ))}
        </div>
      )}
      {form && form.id === a.id && <AccFormBox app={app} inCard account={a} />}
    </div>
  )
}

/**
 * Update balance: every account with what it holds now — one field for a
 * bank in TL, one per currency for a Cash that holds several. Accounts
 * first, savings after, each with its own add link. Tap a name to change
 * or remove it. One Save takes the lot.
 */
export function Balance({ app }: { app: App }) {
  const { data, selCurs, mainCur, accounts } = app
  const rateRows = selCurs.filter((c) => c !== mainCur)
  const form = app.accForm
  const everyday = accounts.filter((a) => !a.savings)
  const savings = accounts.filter((a) => a.savings)

  // What is typed in the everyday accounts, added up in the main currency,
  // so money in hand answers before Save.
  const together = accounts
    .filter((a) => !a.excluded && !a.savings)
    .reduce(
      (s, a) =>
        s +
        a.curs.reduce(
          (t, c) => t + convert(data.rates, Number(app.fBal[a.id + '|' + c]) || 0, c, mainCur),
          0,
        ),
      0,
    )

  return (
    <div className="page page-balance">
      <div className="headline-26">What do you have now?</div>

      <div className="section-label">Accounts</div>
      <div className="list-card">
        {everyday.map((a) => (
          <BalAccount key={a.id} app={app} a={a} />
        ))}
      </div>
      {form && form.id === null && !form.savings ? (
        <AccFormBox app={app} />
      ) : (
        <button type="button" className="extra-link mt-14" onClick={() => app.openAccForm()}>
          ＋ Add an account
        </button>
      )}

      <div className="section-label">Savings</div>
      {savings.length > 0 && (
        <div className="list-card">
          {savings.map((a) => (
            <BalAccount key={a.id} app={app} a={a} />
          ))}
        </div>
      )}
      {form && form.id === null && form.savings ? (
        <AccFormBox app={app} />
      ) : (
        <button
          type="button"
          className="extra-link mt-14"
          onClick={() => app.openAccForm(undefined, true)}
        >
          ＋ Add a savings account
        </button>
      )}

      <FormError message={app.errField.startsWith('bal') ? app.formError : ''} />

      <div className="bal-together">
        <span>Money in hand</span>
        <span>{app.fmtIn(together, mainCur)}</span>
      </div>

      {rateRows.length > 0 && (
        <div className="rates-card">
          <div className="label-sm">Rates</div>
          {rateRows.map((c) => (
            <div className="rate-row" key={c}>
              <span className="rate-row-label">1 {c} =</span>
              <input
                className="rate-input"
                type="text"
                inputMode="decimal"
                aria-label={'Rate for ' + c}
                value={app.shownRate(c)}
                onChange={(e) => app.editRate(c, e.target.value)}
              />
              <span className="rate-unit">{mainCur}</span>
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        className="btn-save"
        style={{ background: ACCENT }}
        onClick={app.saveBalance}
      >
        Save
      </button>
    </div>
  )
}

function DateRow({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="date-row">
      <span className="date-label">Around when?</span>
      <input
        className="date-input"
        type="date"
        aria-label="Estimated date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}

const PRIO_WORDS: { p: Prio; word: string }[] = [
  { p: 1, word: 'all of it' },
  { p: 2, word: 'half' },
  { p: 3, word: 'a fifth' },
]

/** The plan form. Drops in under the row being edited, or under the add link. */
export function PlanFormBox({ app, inCard }: { app: App; inCard?: boolean }) {
  const pf = app.planForm
  if (!pf) return null
  return (
    <div className={inCard ? 'mini-form mini-form-card' : 'mini-form'}>
      <input
        className="field"
        type="text"
        placeholder="What is it? Rent, school fees…"
        aria-label="Plan name"
        value={pf.name}
        onChange={(e) => {
          app.setPlanForm({ ...pf, name: e.target.value })
          app.clearErr()
        }}
        style={{ borderColor: border(app, 'pname') }}
      />
      <div className="money-row mt-9" style={{ borderColor: border(app, 'pamt') }}>
        <CurCode cur={pf.cur} curs={app.selCurs} onPick={(c) => app.setPlanForm({ ...pf, cur: c })} />
        <input
          className="money-input"
          type="text"
          inputMode="decimal"
          aria-label="Amount"
          placeholder="0"
          value={pf.amt ? groupTyped(pf.amt) : ''}
          onChange={(e) => {
            app.setPlanForm({ ...pf, amt: clean(e.target.value) })
            app.clearErr()
          }}
        />
      </div>

      <div className="prio-seg">
        {PRIO_WORDS.map(({ p, word }) => (
          <button
            key={p}
            type="button"
            className="prio-btn"
            style={pick(pf.prio === p, '#faf9fc', '#4b4f5e')}
            onClick={() => app.setPlanForm({ ...pf, prio: p })}
          >
            <span className="prio-btn-p">P{p}</span>
            <span className="prio-btn-word">{word}</span>
          </button>
        ))}
      </div>

      <DateRow value={pf.date} onChange={(v) => app.setPlanForm({ ...pf, date: v })} />
      <FormError message={['pname', 'pamt'].includes(app.errField) ? app.formError : ''} />
      <div className="form-actions">
        <button type="button" className="editor-cancel" onClick={() => app.setPlanForm(null)}>
          Cancel
        </button>
        <button
          type="button"
          className="editor-save"
          style={{ background: ACCENT, borderColor: LINE }}
          onClick={app.savePlan}
        >
          {pf.id ? 'Save changes' : 'Add plan'}
        </button>
      </div>
    </div>
  )
}

/** The income form, same shape, plus the count-it-in switch. */
export function IncomeFormBox({ app, inCard }: { app: App; inCard?: boolean }) {
  const inf = app.incomeForm
  if (!inf) return null
  return (
    <div className={inCard ? 'mini-form mini-form-card' : 'mini-form'}>
      <input
        className="field"
        type="text"
        placeholder="Where from? Salary, a client…"
        aria-label="Income from"
        value={inf.name}
        onChange={(e) => {
          app.setIncomeForm({ ...inf, name: e.target.value })
          app.clearErr()
        }}
        style={{ borderColor: border(app, 'iname') }}
      />
      <div className="money-row mt-9" style={{ borderColor: border(app, 'iamt') }}>
        <CurCode cur={inf.cur} curs={app.selCurs} onPick={(c) => app.setIncomeForm({ ...inf, cur: c })} />
        <input
          className="money-input"
          type="text"
          inputMode="decimal"
          aria-label="Amount"
          placeholder="0"
          value={inf.amt ? groupTyped(inf.amt) : ''}
          onChange={(e) => {
            app.setIncomeForm({ ...inf, amt: clean(e.target.value) })
            app.clearErr()
          }}
        />
      </div>
      <DateRow value={inf.date} onChange={(v) => app.setIncomeForm({ ...inf, date: v })} />

      <div className="count-row">
        <span className="toggle-label">Count it in already</span>
        <button
          type="button"
          className="toggle"
          role="switch"
          aria-checked={inf.counted}
          aria-label="Count it in already"
          onClick={() => app.setIncomeForm({ ...inf, counted: !inf.counted })}
          style={{
            background: inf.counted ? ACCENT : 'rgba(20,22,31,.14)',
            justifyContent: inf.counted ? 'flex-end' : 'flex-start',
          }}
        >
          <span />
        </button>
      </div>

      <FormError message={['iname', 'iamt'].includes(app.errField) ? app.formError : ''} />
      <div className="form-actions">
        <button type="button" className="editor-cancel" onClick={() => app.setIncomeForm(null)}>
          Cancel
        </button>
        <button
          type="button"
          className="editor-save"
          style={{ background: ACCENT, borderColor: LINE }}
          onClick={app.saveIncome}
        >
          {inf.id ? 'Save changes' : 'Add income'}
        </button>
      </div>
    </div>
  )
}
