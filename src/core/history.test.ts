import { describe, expect, test } from 'vitest'
import { accountHistory, findGaps, mergeRanges, totalHistory, type HistoryAccount } from './history.ts'

const account = (a: Partial<HistoryAccount>): HistoryAccount => ({
  method: 'import', closedOn: null, anchors: [], transactions: [], coverage: [], assumedQuiet: [], ...a,
})
const tx = (postedOn: string, cents: number) => ({ postedOn, cents })
const example = account({
  anchors: [{ date: '2026-12-28', cents: 254317 }],
  transactions: [tx('2026-12-26', -675), tx('2026-12-27', -9325), tx('2026-12-28', 100000)],
  coverage: [{ start: '2026-12-26', end: '2026-12-28' }],
})

test('the worked example in PLAN.md', () => {
  const h = accountHistory(example)
  expect(h.firstKnown).toBe('2026-12-25')
  expect(h.at('2026-12-24')).toBeNull()
  expect(h.at('2026-12-25')).toEqual({ cents: 164317, estimated: false })
  expect(h.at('2026-12-26')).toEqual({ cents: 163642, estimated: false })
  expect(h.at('2026-12-27')).toEqual({ cents: 154317, estimated: false })
  expect(h.at('2026-12-28')).toEqual({ cents: 254317, estimated: false })
  expect(h.at('2027-03-01')).toEqual({ cents: 254317, estimated: false })
})

test('no anchors means no value', () => {
  expect(accountHistory(account({ transactions: [tx('2026-01-01', 1)] })).at('2026-01-01')).toBeNull()
})

test('later transactions are added after the last anchor', () => {
  const h = accountHistory({ ...example, transactions: [...example.transactions, tx('2026-12-30', -17)] })
  expect(h.at('2026-12-29')!.cents).toBe(254317)
  expect(h.at('2026-12-31')!.cents).toBe(254300)
})

describe('between anchors', () => {
  const base = account({
    anchors: [{ date: '2026-01-01', cents: 1000 }, { date: '2026-01-10', cents: 1500 }],
    transactions: [tx('2026-01-03', 200), tx('2026-01-08', 300)],
  })

  test('full coverage that adds up', () => {
    const h = accountHistory({ ...base, coverage: [{ start: '2026-01-01', end: '2026-01-10' }] })
    expect(h.mismatches).toEqual([])
    expect(h.at('2026-01-02')!.cents).toBe(1000)
    expect(h.at('2026-01-05')).toEqual({ cents: 1200, estimated: false })
    expect(h.at('2026-01-09')!.cents).toBe(1500)
  })

  test('full coverage that does not add up is reported', () => {
    const h = accountHistory({
      ...base, transactions: base.transactions.slice(1), coverage: [{ start: '2026-01-01', end: '2026-01-10' }],
    })
    expect(h.mismatches).toEqual([{ from: '2026-01-01', to: '2026-01-10', cents: 200 }])
    expect(h.at('2026-01-01')!.cents).toBe(1000)
  })

  test('a gap carries the earlier value forward as an estimate', () => {
    const h = accountHistory({
      ...base, coverage: [{ start: '2026-01-01', end: '2026-01-04' }, { start: '2026-01-07', end: '2026-01-10' }],
    })
    expect(h.mismatches).toEqual([])
    expect(h.at('2026-01-04')).toEqual({ cents: 1200, estimated: false })
    expect(h.at('2026-01-05')).toEqual({ cents: 1200, estimated: true })
    expect(h.at('2026-01-06')).toEqual({ cents: 1200, estimated: false }) // 1500 - 300, exact again
    expect(h.at('2026-01-08')).toEqual({ cents: 1500, estimated: false })
  })

  test('assumed quiet days are estimates until the numbers prove them', () => {
    const quiet = {
      coverage: [{ start: '2026-01-01', end: '2026-01-08' }], assumedQuiet: [{ start: '2026-01-09', end: '2026-01-10' }],
    }
    expect(accountHistory({ ...base, ...quiet }).at('2026-01-05')).toEqual({ cents: 1200, estimated: false })
    const off = accountHistory({ ...base, ...quiet, transactions: [tx('2026-01-03', 200)] })
    expect(off.at('2026-01-05')).toEqual({ cents: 1500, estimated: true })
    expect(off.mismatches).toEqual([])
  })
})

test('manual accounts carry forward and stop when closed', () => {
  const h = accountHistory(account({
    method: 'manual', closedOn: '2026-02-01',
    anchors: [{ date: '2026-01-10', cents: 700 }, { date: '2026-01-01', cents: 500 }],
  }))
  expect(h.at('2025-12-31')).toBeNull()
  expect(h.at('2026-01-09')!.cents).toBe(500)
  expect(h.at('2026-02-01')!.cents).toBe(700)
  expect(h.at('2026-02-02')).toBeNull()
})

test('ranges', () => {
  const r = (start: string, end: string) => ({ start, end })
  const ranges = [r('2026-01-05', '2026-01-09'), r('2026-01-01', '2026-01-04'), r('2026-01-20', '2026-01-21')]
  expect(mergeRanges(ranges)).toEqual([r('2026-01-01', '2026-01-09'), r('2026-01-20', '2026-01-21')])
  expect(findGaps(ranges)).toEqual([r('2026-01-10', '2026-01-19')])
})

test('totals leave added and closed accounts out of the change', () => {
  const manual = (id: number, closedOn: string | null, ...anchors: [string, number][]) => ({
    id, closedOn,
    history: accountHistory(account({
      method: 'manual', closedOn, anchors: anchors.map(([date, cents]) => ({ date, cents })),
    })),
  })
  const t = totalHistory(
    [
      manual(1, null, ['2026-01-01', 1000], ['2026-01-04', 1100]),
      manual(2, null, ['2026-01-03', 50000], ['2026-01-05', 50020]),
      manual(3, '2026-01-02', ['2026-01-01', 300]),
    ],
    '2026-01-01',
    '2026-01-05',
  )
  expect(t.days.map((d) => d.cents)).toEqual([1300, 1300, 51000, 51100, 51120])
  expect(t.changeCents).toBe(120)
  expect(t.events).toEqual([
    { date: '2026-01-02', type: 'close', accountId: 3, cents: 300 },
    { date: '2026-01-03', type: 'start', accountId: 2, cents: 50000 },
  ])
  expect(totalHistory([], '2026-01-01', '2026-01-02').days[0]!.cents).toBeNull()
})
