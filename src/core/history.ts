import { addDays, daysBetween, maxDate, minDate } from './dates.ts'

/** A recorded balance, true at the end of that day. */
export interface Anchor {
  date: string
  cents: number
}

export interface Range {
  start: string
  end: string
}

export interface HistoryAccount {
  method: 'import' | 'manual'
  closedOn: string | null
  /** One per date. */
  anchors: Anchor[]
  transactions: { postedOn: string; cents: number }[]
  /** Days whose transactions are all known. */
  coverage: Range[]
  /**
   * Days between the end of a file's transactions and its balance date. We assume
   * nothing happened on them, and mark what depends on that as estimated.
   */
  assumedQuiet: Range[]
}

export interface DayValue {
  cents: number
  estimated: boolean
}

export interface Mismatch {
  from: string
  to: string
  /** How much the balance moved beyond what the transactions explain. */
  cents: number
}

export interface AccountHistory {
  firstKnown: string | null
  /** Null before the first known day and after the account closed. */
  at(date: string): DayValue | null
  mismatches: Mismatch[]
}

/** Overlapping and back-to-back ranges become one. */
export function mergeRanges(ranges: Range[]): Range[] {
  const out: Range[] = []
  for (const r of ranges.filter((r) => r.start <= r.end).sort((a, b) => (a.start < b.start ? -1 : 1))) {
    const last = out.at(-1)
    if (last && r.start <= addDays(last.end, 1)) last.end = maxDate(last.end, r.end)
    else out.push({ ...r })
  }
  return out
}

/** The days missing between merged ranges. */
export function findGaps(ranges: Range[]): Range[] {
  const merged = mergeRanges(ranges)
  return merged.slice(1).map((r, i) => ({ start: addDays(merged[i]!.end, 1), end: addDays(r.start, -1) }))
}

/** Work backward from each anchor, forward from the last. See "Daily history" in PLAN.md. */
export function accountHistory(account: HistoryAccount): AccountHistory {
  const anchors = [...account.anchors].sort((a, b) => (a.date < b.date ? -1 : 1))
  const first = anchors[0]
  const last = anchors.at(-1)
  if (!first || !last) return { firstKnown: null, at: () => null, mismatches: [] }

  const change = new Map<string, number>()
  for (const t of account.transactions) change.set(t.postedOn, (change.get(t.postedOn) ?? 0) + t.cents)
  const covered = lookup(account.coverage)
  const quiet = lookup(account.assumedQuiet)

  const values = new Map<string, DayValue>()
  const mismatches: Mismatch[] = []

  if (account.method === 'manual') {
    anchors.forEach((a, i) => {
      const end = anchors[i + 1]?.date ?? addDays(a.date, 1)
      for (let d = a.date; d < end; d = addDays(d, 1)) values.set(d, { cents: a.cents, estimated: false })
    })
  } else {
    anchors.forEach((anchor, i) => {
      const previous = anchors[i - 1]
      values.set(anchor.date, { cents: anchor.cents, estimated: false })

      // Backward, as far as the transactions are known
      let cents = anchor.cents
      let estimated = false
      let day = anchor.date
      while (!previous || day > previous.date) {
        if (!covered(day)) {
          if (!quiet(day)) break
          estimated = true
        }
        cents -= change.get(day) ?? 0
        day = addDays(day, -1)
        if (day !== previous?.date) values.set(day, { cents, estimated })
      }
      if (!previous) return

      if (day === previous.date) {
        const difference = cents - previous.cents
        // If it all adds up, the days we assumed were quiet really were.
        const estimate = estimated && difference !== 0
        for (let d = addDays(day, 1); d < anchor.date; d = addDays(d, 1)) {
          const v = values.get(d)!
          values.set(d, { cents: v.cents, estimated: v.estimated && estimate })
        }
        if (difference !== 0 && !estimated) {
          mismatches.push({ from: previous.date, to: anchor.date, cents: difference })
        }
        return
      }

      // There's a gap. Go forward from the previous anchor to meet it.
      let forward = previous.cents
      let known = true
      for (let d = addDays(previous.date, 1); d < day; d = addDays(d, 1)) {
        known &&= covered(d)
        if (known) forward += change.get(d) ?? 0
        values.set(d, { cents: forward, estimated: !known })
      }
    })
  }

  const firstKnown = [...values.keys()].reduce(minDate)
  // After the last anchor: add later transactions, then carry the result forward
  const later = account.transactions
    .filter((t) => t.postedOn > last.date)
    .sort((a, b) => (a.postedOn < b.postedOn ? -1 : 1))
  let running = last.cents
  const steps = later.map((t) => ({ date: t.postedOn, cents: (running += t.cents) }))

  return {
    firstKnown: account.closedOn && firstKnown > account.closedOn ? null : firstKnown,
    mismatches,
    at(date) {
      if (date < firstKnown || (account.closedOn && date > account.closedOn)) return null
      if (date <= last.date) return values.get(date) ?? null
      return { cents: steps.findLast((s) => s.date <= date)?.cents ?? last.cents, estimated: false }
    },
  }
}

function lookup(ranges: Range[]): (date: string) => boolean {
  const merged = mergeRanges(ranges)
  return (date) => merged.some((r) => r.start <= date && date <= r.end)
}

export interface TotalDay {
  date: string
  /** Null when no account has a known value. */
  cents: number | null
  estimated: boolean
}

export interface HistoryEvent {
  date: string
  type: 'start' | 'close'
  accountId: number
  cents: number
}

export interface TotalHistory {
  days: TotalDay[]
  byAccount: { accountId: number; cents: (number | null)[] }[]
  /** Accounts that start or stop counting inside the range. */
  events: HistoryEvent[]
  /** How much values moved, leaving out accounts being added or closed. */
  changeCents: number
}

export function totalHistory(
  accounts: { id: number; closedOn: string | null; history: AccountHistory }[],
  from: string,
  to: string,
): TotalHistory {
  const days: TotalDay[] = []
  for (let i = 0; i <= daysBetween(from, to); i++) days.push({ date: addDays(from, i), cents: null, estimated: false })

  const byAccount: TotalHistory['byAccount'] = []
  const events: HistoryEvent[] = []
  let changeCents = 0

  for (const { id, closedOn, history } of accounts) {
    const values = days.map((day) => {
      const v = history.at(day.date)
      if (!v) return null
      day.cents = (day.cents ?? 0) + v.cents
      day.estimated ||= v.estimated
      return v.cents
    })
    const first = values.findIndex((v) => v !== null)
    if (first < 0) continue
    const end = values.findLastIndex((v) => v !== null)
    byAccount.push({ accountId: id, cents: values })
    changeCents += values[end]! - values[first]!
    if (first > 0) events.push({ date: days[first]!.date, type: 'start', accountId: id, cents: values[first]! })
    if (closedOn && end < days.length - 1) {
      events.push({ date: closedOn, type: 'close', accountId: id, cents: values[end]! })
    }
  }
  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return { days, byAccount, events, changeCents }
}
