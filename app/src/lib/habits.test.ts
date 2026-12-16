import { describe, expect, it } from 'vitest'
import { compareMonths, recentCats, streaks } from './calc'
import type { Expense } from '../types'

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime()
const ex = (t: number, note = ''): Expense => ({
  id: String(t) + note,
  amount: 1,
  method: 'cash',
  note,
  cur: 'RWF',
  at: t,
})
const NOW = at(2026, 12, 16, 18)

describe('the recording streak', () => {
  it('counts the days in a row up to today', () => {
    const s = streaks([ex(at(2026, 12, 14)), ex(at(2026, 12, 15)), ex(at(2026, 12, 16, 9))], NOW)
    expect(s).toEqual({ current: 3, best: 3, today: true })
  })

  it('keeps yesterday’s run alive until today is over', () => {
    const s = streaks([ex(at(2026, 12, 14)), ex(at(2026, 12, 15))], NOW)
    expect(s).toEqual({ current: 2, best: 2, today: false })
  })

  it('starts again after a missed day, and remembers the best run', () => {
    const items = [10, 11, 12, 13, 15].map((d) => ex(at(2026, 12, d)))
    expect(streaks([...items, ex(at(2026, 12, 16, 8))], NOW)).toEqual({ current: 2, best: 4, today: true })
  })

  it('is nothing for nobody', () => {
    expect(streaks([], NOW)).toEqual({ current: 0, best: 0, today: false })
  })

  it('counts several expenses on one day once, across a month end', () => {
    const items = [ex(at(2026, 11, 30)), ex(at(2026, 12, 1)), ex(at(2026, 12, 1, 20))]
    expect(streaks(items, at(2026, 12, 1, 22)).current).toBe(2)
  })
})

describe('categories by recent use', () => {
  it('puts the last used first and keeps the rest in order', () => {
    const cats = ['Transport', 'Food', 'Groceries', 'Coffee']
    const items = [ex(at(2026, 12, 1), 'Food'), ex(at(2026, 12, 3), 'coffee'), ex(at(2026, 12, 2), 'Food')]
    expect(recentCats(cats, items)).toEqual(['Coffee', 'Food', 'Transport', 'Groceries'])
  })
})

describe('a month against the one before', () => {
  const rates = { RWF: 1 }
  const spend = (t: number, amount: number): Expense => ({ ...ex(t), id: String(t) + amount, amount })

  it('measures a running month against the month before up to the same day', () => {
    const items = [
      spend(at(2026, 11, 3), 1000),
      spend(at(2026, 11, 25), 9000), // after the 16th: not yet comparable
      spend(at(2026, 12, 2), 400),
      spend(at(2026, 12, 15), 200),
    ]
    const c = compareMonths(rates, items, 2026 * 12 + 11, 'RWF', NOW)
    expect(c).toMatchObject({ total: 600, before: 1000, hasBefore: true, count: 2 })
    expect(c.perDay).toBeCloseTo(600 / 16)
  })

  it('compares whole months once the month is over', () => {
    const items = [spend(at(2026, 10, 30), 3000), spend(at(2026, 11, 29), 1500)]
    const c = compareMonths(rates, items, 2026 * 12 + 10, 'RWF', NOW)
    expect(c).toMatchObject({ total: 1500, before: 3000, hasBefore: true })
    expect(c.perDay).toBe(50)
  })

  it('says when there is nothing to compare with', () => {
    const c = compareMonths(rates, [spend(at(2026, 12, 1), 10)], 2026 * 12 + 11, 'RWF', NOW)
    expect(c.hasBefore).toBe(false)
  })
})
