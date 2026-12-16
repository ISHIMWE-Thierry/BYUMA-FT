import type { App } from '../useApp'
import { MINUS } from '../lib/money'
import { ChevronRight, WarnIcon } from '../components/icons'
import { ACCENT, DANGER, HideEye, VIOLET } from '../components/ui'
import { CurrencyTabs } from './Stats'

/**
 * Financial position: what there is, and what can be spent of it.
 *
 * For now this is the balance card that used to open Analytics, moved here
 * whole — Spendable, how it is made, the warnings, and the doors to Update
 * balance and Plans — so Analytics can be about spending alone. Accounts,
 * loans, plans and the safety net get their own sections when this screen
 * is redesigned.
 */
export function Position({ app }: { app: App }) {
  const { data, activeCur, balance, plansOff, safetyOff, incomeIn, spend } = app
  const red = app.shortfall > 0
  const violet = !red && spend < 0
  const { hideBal } = data.settings
  const m = (s: string) => (hideBal ? '••••••' : s)

  const cells = [
    { label: 'Balance', text: app.fmtIn(balance, activeCur), color: '#4b4f5e' },
    { label: 'Plans', text: MINUS + ' ' + app.fmtIn(plansOff, activeCur), color: DANGER },
    { label: 'Safety net', text: MINUS + ' ' + app.fmtIn(safetyOff, activeCur), color: VIOLET },
    ...(incomeIn > 0
      ? [{ label: 'Income counted', text: '+ ' + app.fmtIn(incomeIn, activeCur), color: ACCENT }]
      : []),
  ]

  return (
    <div className="page">
      <div className="headline-30">What you have</div>

      <CurrencyTabs app={app} />

      <div className="card card-balance">
        <div className="label-eye">
          <span className="label-sm">Spendable</span>
          <HideEye hidden={hideBal} onToggle={() => app.setSetting('hideBal')} />
        </div>
        <div className="figure-42" style={{ color: red ? DANGER : violet ? VIOLET : '#14161f' }}>
          {m(app.fmtIn(spend, activeCur))}
        </div>

        <div className="bal-rows">
          {cells.map((b) => (
            <div className="bal-row" key={b.label}>
              <span className="dot-7" style={{ background: b.color }} />
              <span className="bal-label">{b.label}</span>
              <span className="bal-value">{m(b.text)}</span>
            </div>
          ))}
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

        <div className="card-footer">
          <button type="button" className="card-footer-btn" onClick={() => app.goBalance('position')}>
            Update balance
            <ChevronRight />
          </button>
          <span className="card-footer-divider" />
          <button type="button" className="card-footer-btn" onClick={app.goPlans}>
            Plans
            <ChevronRight />
          </button>
        </div>
      </div>
    </div>
  )
}
