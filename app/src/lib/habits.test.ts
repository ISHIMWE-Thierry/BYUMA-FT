import { describe, expect, it } from 'vitest'
import { recentCats, streaks } from './calc'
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
