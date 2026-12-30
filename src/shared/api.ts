import { z } from 'zod'
import { isDate } from '../core/dates.ts'
import type { MonthFlow } from '../core/spending.ts'

// Zod compiles schemas with eval by default, which the content policy blocks
z.config({ jitless: true })

export const KINDS = [
  'cash', 'checking', 'savings', 'credit', 'retirement', 'investment', 'loan', 'property', 'other',
] as const
export type Kind = (typeof KINDS)[number]

/** Kinds where the balance is money owed. */
export const isDebt = (kind: Kind) => kind === 'credit' || kind === 'loan'

/** Accounts whose balance is older than this get flagged. */
export const STALE_DAYS = 35

export const dateSchema = z.string().refine(isDate, 'Enter a real date.')
const optionalText = (max: number) =>
  z.string().trim().max(max).nullish().transform((s) => s || null)

const accountFields = {
  name: z.string().trim().min(1, 'Give the account a name.').max(100),
  institution: optionalText(100),
  kind: z.enum(KINDS),
  updateMethod: z.enum(['import', 'manual']),
  updateUrl: optionalText(2000).refine(
    (s) => !s || (/^https?:\/\//i.test(s) && URL.canParse(s)),
    'The link must start with http:// or https://.',
  ),
  closedOn: dateSchema.nullish().transform((s) => s ?? null),
  notes: optionalText(5000),
}
export const accountSchema = z.object(accountFields)
export type AccountInput = z.input<typeof accountSchema>

export const balancesSchema = z.object({
  asOf: dateSchema,
  entries: z.array(z.object({ accountId: z.int().positive(), cents: z.int() })).min(1),
})
export type BalancesInput = z.input<typeof balancesSchema>

export const categorySchema = z.object({
  name: z.string().trim().min(1, 'Give it a name.').max(60),
  description: optionalText(200),
  countsAsFlow: z.boolean().default(true),
})
export const categorizeSchema = z.object({ categoryId: z.int().positive().nullable() })

export const merchantSchema = z.object({
  name: z.string().trim().min(1, 'Give the merchant a name.').max(100),
  categoryId: z.int().positive().nullable(),
  /** Text to look for in the bank's name. */
  patterns: z.array(z.string().max(200)).max(200),
})
export type MerchantInput = z.input<typeof merchantSchema>
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Enter a month like 2026-12.')

/** Offered when there are no categories yet. "Transfer" is built in. */
export const STARTER_CATEGORIES = [
  'Groceries', 'Eating out', 'Housing', 'Utilities', 'Transportation', 'Shopping', 'Health', 'Entertainment',
  'Subscriptions', 'Travel', 'Gifts and giving', 'Fees and interest', 'Income',
].map((name) => ({ name, description: null, countsAsFlow: true }))

export const RESOLUTIONS = ['both', 'new', 'old'] as const
export type Resolution = (typeof RESOLUTIONS)[number]
export const resolutionsSchema = z.record(z.string(), z.enum(RESOLUTIONS))

export interface Account {
  id: number
  name: string
  institution: string | null
  kind: Kind
  updateMethod: 'import' | 'manual'
  updateUrl: string | null
  closedOn: string | null
  notes: string | null
}

export interface AccountSummary extends Account {
  /** From the latest import. */
  last4: string | null
  /** The value today. Null if unknown or closed. */
  balanceCents: number | null
  /** The date the newest recorded balance was true. */
  balanceAsOf: string | null
  /** When I last imported a file or entered a balance (UTC timestamp). */
  updatedAt: string | null
  /** Import accounts: how far the transactions run. */
  transactionsThrough: string | null
  stale: boolean
  /** Coverage gaps plus unexplained balance changes. */
  issues: number
}

export interface AccountDetail extends AccountSummary {
  balances: { id: number; asOf: string; cents: number; recordedAt: string; importId: number | null }[]
  imports: ImportRecord[]
  gaps: { start: string; end: string }[]
  mismatches: { from: string; to: string; cents: number }[]
}

export interface ImportRecord {
  id: number
  fileName: string
  importedAt: string
  startOn: string | null
  endOn: string | null
  transactions: number
  /** Transactions I categorized by hand that undoing this import would remove. */
  categorized: number
}

export interface TransactionVersion {
  postedOn: string
  cents: number
  name: string | null
}

export interface Conflict {
  key: string
  incoming: TransactionVersion
  existing: TransactionVersion
}

export interface ImportPreview {
  fileName: string
  format: 'qfx' | 'venmo'
  /** Set when this exact file was imported before. */
  alreadyImported: { accountName: string; importedAt: string } | null
  isCard: boolean
  last4: string | null
  startOn: string | null
  endOn: string | null
  balance: { asOf: string; cents: number } | null
  transactions: number
  added: number
  duplicates: number
  conflicts: Conflict[]
  /** The account's previous last 4 digits, when they differ from this file's. */
  previousLast4: string | null
  warnings: string[]
}

export interface HistoryResponse {
  from: string
  to: string
  days: { date: string; cents: number | null; estimated: boolean }[]
  byAccount: { accountId: number; name: string; cents: (number | null)[] }[]
  events: { date: string; type: 'start' | 'close'; accountId: number; name: string; cents: number }[]
  changeCents: number
}

export interface Transaction {
  id: number
  postedOn: string
  cents: number
  name: string | null
  memo: string | null
  type: string | null
  categoryId: number | null
  /** Who set the category. Null when nothing has. */
  categorySource: 'manual' | 'rule' | 'kev' | 'llm' | null
  merchantId: number | null
  merchantName: string | null
  accountName: string
  /** The part of the bank's name that probably identifies the merchant. */
  suggestedPattern: string
}

export interface TransactionPage {
  total: number
  /** The sum of every match, not only this page. */
  cents: number
  transactions: Transaction[]
}

export interface Category {
  id: number
  name: string
  description: string | null
  /** False for money moving between my own accounts. */
  countsAsFlow: boolean
  /** How many transactions use it. */
  transactions: number
}

export interface Merchant {
  id: number
  name: string
  categoryId: number | null
  patterns: string[]
  transactions: number
}
export interface Merchants {
  merchants: Merchant[]
  /** Bank names with no merchant yet, grouped by what they seem to share, most used first. */
  unnamed: { pattern: string; name: string; example: string; transactions: number; cents: number }[]
  unnamedTotal: number
}
export interface MerchantMatches {
  transactions: number
  names: { name: string; transactions: number }[]
  moreNames: number
}

export interface Spending extends MonthFlow {
  /** Null when there are no transactions yet. */
  month: string | null
}
