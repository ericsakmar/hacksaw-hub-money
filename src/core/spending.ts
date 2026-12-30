import { addMonths } from './dates.ts'

/** Transactions added up by month, category and direction. Categories that aren't spending or income are left out already. */
export interface FlowRow {
  month: string
  categoryId: number | null
  name: string | null
  cents: number
  transactions: number
}

export interface FlowLine {
  /** Null for uncategorized. */
  categoryId: number | null
  name: string
  /** Positive, whether it's spent or earned. */
  cents: number
  /** The month before, on the same terms. Negative if it went the other way. */
  previousCents: number
  transactions: number
}

export interface MonthTotal {
  month: string
  spentCents: number
  earnedCents: number
}

export interface MonthFlow {
  spent: FlowLine[]
  earned: FlowLine[]
  /** Every month from the first transaction to the last. */
  months: MonthTotal[]
}

const nextMonth = (month: string, by = 1) => addMonths(`${month}-01`, by).slice(0, 7)

/**
 * Each category counts once a month, as its net amount, so a refund lowers what was spent on
 * groceries instead of counting as income. Uncategorized money could be anything, so what came
 * in and what went out are kept apart.
 */
function netByCategory(rows: FlowRow[]) {
  const lines = new Map<string, { categoryId: number | null; name: string; cents: number; transactions: number }>()
  for (const r of rows) {
    const key = r.categoryId === null ? (r.cents < 0 ? 'out' : 'in') : String(r.categoryId)
    const line = lines.get(key) ?? { categoryId: r.categoryId, name: r.name ?? 'Uncategorized', cents: 0, transactions: 0 }
    line.cents += r.cents
    line.transactions += r.transactions
    lines.set(key, line)
  }
  return lines
}

export function monthFlow(rows: FlowRow[], month: string): MonthFlow {
  const byMonth = Map.groupBy(rows, (r) => r.month)
  const current = netByCategory(byMonth.get(month) ?? [])
  const previous = netByCategory(byMonth.get(nextMonth(month, -1)) ?? [])

  const lines = (sign: 1 | -1): FlowLine[] =>
    [...current]
      .filter(([, l]) => Math.sign(l.cents) === sign)
      .map(([key, l]) => ({ ...l, cents: l.cents * sign, previousCents: (previous.get(key)?.cents ?? 0) * sign || 0 }))
      .sort((a, b) => b.cents - a.cents)

  const known = [...byMonth.keys()].sort()
  const months: MonthTotal[] = []
  for (let m = known[0]; m && m <= known.at(-1)!; m = nextMonth(m)) {
    const total = { month: m, spentCents: 0, earnedCents: 0 }
    for (const { cents } of netByCategory(byMonth.get(m) ?? []).values()) {
      if (cents < 0) total.spentCents -= cents
      else total.earnedCents += cents
    }
    months.push(total)
  }
  return { spent: lines(-1), earned: lines(1), months }
}
