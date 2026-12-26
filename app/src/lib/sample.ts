import type { User, UserData } from '../types'
import { normalise } from './storage'

/**
 * Sample data, for screenshots. Opening the app with ?sample in its address
 * fills it with a made-up month of money. Nothing is read from the account
 * and nothing is written anywhere: not to the server, not to the phone.
 */
export function isSample(): boolean {
  try {
    return new URLSearchParams(location.search).has('sample')
  } catch {
    return false
  }
}

/** The app's own address with ?sample added, or taken off. */
export function sampleUrl(on: boolean): string {
  return location.pathname + (on ? '?sample' : '')
}

export const SAMPLE_USER: User = {
  id: 'sample',
  name: 'Alex',
  email: 'alex@example.com',
  createdAt: Date.now() - 60 * 864e5,
}

/** A believable month, dated back from today so it never looks stale. */
export function sampleData(now: number = Date.now()): UserData {
  const DAY = 864e5
  const at = (d: number, h = 12, m = 0) => {
    const t = new Date(now - d * DAY)
    t.setHours(h, m, 0, 0)
    return t.getTime()
  }
  const ymd = (t: number) => {
    const d = new Date(t)
    const p = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  }
  let n = 0
  const ex = (d: number, h: number, amount: number, method: string, note: string, extra = {}) => ({
    id: 's' + ++n,
    amount,
    method,
    note,
    cur: 'RWF',
    at: at(d, h),
    ...extra,
  })
  const checked = at(9, 9)

  return normalise(
    {
      cats: ['Groceries', 'Transport', 'Food', 'Coffee', 'Bills', 'Rent', 'Books'],
      allCurs: ['RWF', 'TL', 'USD', 'EUR', 'KES'],
      selCurs: ['RWF', 'TL', 'USD'],
      mainCur: 'RWF',
      rates: { RWF: 1, TL: 34, USD: 1420, EUR: 1560, KES: 11 },
      manualRates: ['TL', 'USD', 'EUR', 'KES'],
      ratesFetchedAt: now,
      accounts: [
        { id: 'cash', name: 'Cash', kind: 'cash', curs: ['RWF', 'TL', 'USD'] },
        { id: 'momo', name: 'MoMo', kind: 'momo', curs: ['RWF'] },
        { id: 'ziraat', name: 'Ziraat', kind: 'bank', curs: ['TL'] },
        { id: 'equity', name: 'Equity Savings', kind: 'bank', curs: ['RWF'], savings: true },
      ],
      balances: {
        cash: { RWF: 45000, TL: 1200, USD: 50 },
        momo: { RWF: 120000 },
        ziraat: { TL: 8500 },
        equity: { RWF: 300000 },
      },
      balancesAt: checked,
      checkups: [
        {
          id: 'c1',
          at: checked,
          diff: {},
          total: { RWF: 465000, TL: 9700, USD: 50 },
          hand: { RWF: 165000, TL: 9700, USD: 50 },
          saved: { RWF: 300000 },
        },
      ],
      loans: [
        {
          id: 'l1',
          person: 'Eric',
          amt: 20000,
          accountId: 'cash',
          cur: 'RWF',
          at: at(5, 18),
          repayments: [{ id: 'r1', amt: 5000, at: at(2, 19) }],
        },
      ],
      phases: [
        { id: 'p0', name: 'Exams', from: ymd(at(40)), to: ymd(at(26)) },
        { id: 'p1', name: 'December in Kigali', from: ymd(at(12)), to: '' },
      ],
      plans: [
        { id: 'pl1', name: 'Rent', amt: 150000, cur: 'RWF', prio: 1, date: ymd(now + 10 * DAY) },
        { id: 'pl2', name: 'School fees', amt: 200000, cur: 'RWF', prio: 2, date: ymd(now + 25 * DAY) },
        { id: 'pl3', name: 'New phone', amt: 250000, cur: 'RWF', prio: 3, date: '' },
      ],
      incomes: [
        { id: 'in1', name: 'Salary', amt: 350000, cur: 'RWF', date: ymd(at(7)), counted: true, receivedAt: at(7, 10) },
        { id: 'in2', name: 'Freelance design', amt: 80000, cur: 'RWF', date: ymd(now + 6 * DAY), counted: true },
        { id: 'in3', name: 'Scholarship', amt: 200, cur: 'USD', date: ymd(now + 20 * DAY), counted: false },
      ],
      safety: { amt: 100000, cur: 'RWF' },
      settings: {
        round: false,
        cents: false,
        hideBal: false,
        hideMonth: false,
        hideSpent: false,
        seenTour: true,
        hiddenMethods: [],
        remind: false,
      },
      items: [
        ex(0, 8, 1500, 'cash', 'Coffee'),
        ex(0, 9, 1000, 'momo', 'Transport'),
        ex(1, 18, 12300, 'momo', 'Groceries'),
        ex(1, 13, 4500, 'cash', 'Food'),
        ex(2, 9, 2000, 'momo', 'Transport'),
        ex(3, 11, 20000, 'bank', 'Internet', { plan: true, planPrio: 1, planDate: ymd(at(3)) }),
        ex(4, 8, 1500, 'cash', 'Coffee'),
        ex(4, 13, 6000, 'momo', 'Food'),
        ex(5, 16, 9000, 'cash', 'Books'),
        ex(6, 17, 15800, 'momo', 'Groceries'),
        ex(8, 9, 3000, 'cash', 'Transport'),
        ex(10, 13, 5200, 'cash', 'Food'),
        ex(12, 18, 11000, 'momo', 'Groceries'),
        ex(14, 8, 1200, 'cash', 'Coffee'),
        ex(16, 10, 25000, 'bank', 'Bills'),
        ex(17, 9, 2500, 'momo', 'Transport'),
        ex(22, 12, 48000, 'bank', 'Rent'),
        ex(25, 18, 14000, 'momo', 'Groceries'),
        ex(28, 13, 7000, 'cash', 'Food'),
        ex(31, 9, 4000, 'momo', 'Transport'),
        ex(33, 18, 19000, 'momo', 'Groceries'),
        ex(35, 11, 30000, 'bank', 'Bills'),
        ex(38, 13, 8500, 'cash', 'Food'),
        ex(41, 8, 2000, 'cash', 'Coffee'),
        ex(44, 16, 12000, 'cash', 'Books'),
        ex(47, 12, 150000, 'bank', 'Rent'),
      ],
      cleared: false,
    } as unknown as Partial<UserData>,
    now,
  )
}
