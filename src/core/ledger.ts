import { addDays, daysBetween, maxDate, minDate } from './dates.ts'
import type { Anchor, HistoryAccount, Range } from './history.ts'

export interface LedgerImport {
  id: number
  startOn: string | null
  endOn: string | null
  downloadedOn: string | null
}
export interface LedgerBalance {
  asOf: string
  cents: number
  importId: number | null
  /** False when a newer import replaced it. */
  current: boolean
}
export interface LedgerTransaction {
  id: number
  postedOn: string
  cents: number
  replacedById: number | null
  /** Every import whose file listed it. */
  importIds: number[]
}

/** How long after its date a transaction may still show up. */
const LATE_DAYS = 7
/** How far past its last transaction date a file's balance may be. */
const QUIET_DAYS = 7

/** The days this file covers completely. The download day itself is only partly covered. */
function completeRange(i: LedgerImport): Range | null {
  if (!i.startOn || !i.endOn) return null
  const end = i.downloadedOn ? minDate(i.endOn, addDays(i.downloadedOn, -1)) : i.endOn
  return end < i.startOn ? null : { start: i.startOn, end }
}

export function completeCoverage(imports: LedgerImport[]): Range[] {
  return imports.map(completeRange).filter((r) => r !== null)
}

/** Turns what's stored for one account into what the history calculation needs. */
export function historyInput(
  account: { method: 'import' | 'manual'; closedOn: string | null },
  imports: LedgerImport[],
  balances: LedgerBalance[],
  transactions: LedgerTransaction[],
): HistoryAccount {
  const byId = new Map(imports.map((i) => [i.id, i]))
  const coverage = completeCoverage(imports)
  const assumedQuiet: Range[] = []

  for (const b of balances) {
    const i = b.importId === null ? undefined : byId.get(b.importId)
    if (!i?.startOn || !i.endOn) continue
    if (i.startOn <= b.asOf && b.asOf <= i.endOn) {
      // The balance and the transactions come from the same moment, so they agree for that day.
      coverage.push({ start: b.asOf, end: b.asOf })
    }
    const end = completeRange(i)?.end ?? addDays(i.startOn, -1)
    const days = daysBetween(end, b.asOf)
    if (days > 0 && days <= QUIET_DAYS) assumedQuiet.push({ start: addDays(end, 1), end: b.asOf })
  }

  const anchors = balances
    .filter((b) => b.current)
    .map((b): Anchor => {
      const i = b.importId === null ? undefined : byId.get(b.importId)
      return { date: b.asOf, cents: b.cents + (i ? lateChange(i, b.asOf, imports, transactions) : 0) }
    })

  return {
    ...account,
    anchors,
    coverage,
    assumedQuiet,
    transactions: transactions.filter((t) => t.replacedById === null),
  }
}

/**
 * A file downloaded at noon misses that afternoon. This is what later files changed
 * on days this one covered, so its balance can be moved to the end of the day.
 */
function lateChange(
  source: LedgerImport,
  asOf: string,
  imports: LedgerImport[],
  transactions: LedgerTransaction[],
): number {
  if (!source.startOn || !source.endOn) return 0
  const order = (i: LedgerImport) => `${i.downloadedOn ?? i.endOn ?? ''} ${String(i.id).padStart(12, '0')}`
  const later = new Set(imports.filter((i) => order(i) > order(source)).map((i) => i.id))
  const byId = new Map(transactions.map((t) => [t.id, t]))
  const from = maxDate(source.startOn, addDays(asOf, -LATE_DAYS))
  const to = minDate(source.endOn, asOf)

  const added = new Set<LedgerTransaction>()
  let change = 0
  for (const t of transactions) {
    const late = t.importIds.length > 0 && t.importIds.every((id) => later.has(id))
    if (late && t.replacedById === null && t.postedOn >= from && t.postedOn <= to) added.add(t)

    // A version this file listed, which a later file corrected (a newer row has a higher id)
    const corrected = t.replacedById !== null && t.replacedById > t.id && t.importIds.includes(source.id)
    if (corrected && t.postedOn <= asOf) {
      const next = byId.get(t.replacedById!)
      if (next && !next.importIds.every((id) => later.has(id))) continue
      change -= t.cents
      if (next && next.replacedById === null && next.postedOn <= asOf) added.add(next)
    }
  }
  for (const t of added) change += t.cents
  return change
}
