import { expect, test } from 'vitest'
import { monthFlow, type FlowRow } from './spending.ts'

const row = (month: string, categoryId: number | null, cents: number, transactions = 1): FlowRow => ({
  month, categoryId, name: categoryId === null ? null : `C${categoryId}`, cents, transactions,
})

test('a refund lowers spending, and uncategorized money is split by direction', () => {
  const f = monthFlow(
    [
      row('2026-10', 1, -3000), row('2026-10', 3, 500),
      row('2026-12', 1, -10000, 4), row('2026-12', 1, 2500), row('2026-12', 2, 200000),
      row('2026-12', null, -700, 2), row('2026-12', null, 900),
    ],
    '2026-12',
  )
  expect(f.spent).toEqual([
    { categoryId: 1, name: 'C1', cents: 7500, previousCents: 0, transactions: 5 },
    { categoryId: null, name: 'Uncategorized', cents: 700, previousCents: 0, transactions: 2 },
  ])
  expect(f.earned.map((l) => [l.name, l.cents])).toEqual([['C2', 200000], ['Uncategorized', 900]])
  expect(f.months).toEqual([
    { month: '2026-10', spentCents: 3000, earnedCents: 500 },
    { month: '2026-11', spentCents: 0, earnedCents: 0 },
    { month: '2026-12', spentCents: 8200, earnedCents: 200900 },
  ])
})

test('compares with the month before, across a new year', () => {
  const f = monthFlow([row('2026-12', 1, -400), row('2027-01', 1, -1000)], '2027-01')
  expect(f.spent[0]).toMatchObject({ cents: 1000, previousCents: 400 })
  expect(monthFlow([], '2027-01')).toEqual({ spent: [], earned: [], months: [] })
})
