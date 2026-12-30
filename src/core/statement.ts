/** What every kind of bank file is read into. */
export interface Statement {
  format: 'qfx' | 'venmo'
  isCard: boolean
  last4: string | null
  startOn: string | null
  endOn: string | null
  downloadedOn: string | null
  balance: { asOf: string; cents: number } | null
  transactions: StatementTransaction[]
  /** The same transaction listed more than once, counted once. */
  repeated: number
  /** The bank claimed a start date long before the first transaction, so we used the first transaction. */
  startAdjusted: boolean
  /** Anything else to say before importing. May contain values, so `inspect` must not print these. */
  warnings: string[]
}

export interface StatementTransaction {
  bankId: string
  postedOn: string
  cents: number
  type: string | null
  name: string | null
  memo: string | null
  sic: string | null
}

/** A file this app can't read. Messages must never contain values from it: `npm run inspect` prints them. */
export class FileError extends Error {}

export const keyOf = (t: { bankId: string; postedOn: string; cents: number }) =>
  JSON.stringify([t.bankId, t.postedOn, t.cents])

export function dropRepeats(all: StatementTransaction[]): { transactions: StatementTransaction[]; repeated: number } {
  const transactions = [...new Map(all.map((t) => [keyOf(t), t])).values()]
  return { transactions, repeated: all.length - transactions.length }
}
