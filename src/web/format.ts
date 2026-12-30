import { daysBetween, today } from '../core/dates.ts'
import { formatCents } from '../core/money.ts'
import type { Kind } from '../shared/api.ts'

const utc = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options })
const withYear = utc({ month: 'short', day: 'numeric', year: 'numeric' })
const withoutYear = utc({ month: 'short', day: 'numeric' })
const monthYear = utc({ month: 'short', year: 'numeric' })

const toDate = (date: string) => new Date(`${date}T00:00:00Z`)

/** "Dec 28", with the year when it isn't this one. */
export function shortDate(date: string): string {
  return (date.slice(0, 4) === today().slice(0, 4) ? withoutYear : withYear).format(toDate(date))
}
export const fullDate = (date: string) => withYear.format(toDate(date))
export const monthDate = (date: string) => monthYear.format(toDate(date))

/** A YYYY-MM month as "December 2026" or "Dec 2026". */
export const monthName = (month: string, style: 'long' | 'short' = 'long') =>
  utc({ month: style, year: 'numeric' }).format(toDate(`${month}-01`))

/** "1 transaction" or "1,204 transactions". */
export const count = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`

export function ago(date: string): string {
  const days = daysBetween(date, today())
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 60) return `${days} days ago`
  if (days < 730) return `${Math.round(days / 30.4)} months ago`
  return `${Math.floor(days / 365)} years ago`
}

/** A UTC timestamp as the date it was here. */
export const localDate = (timestamp: string) => today(new Date(timestamp))

export const signed = (cents: number) => (cents > 0 ? '+' : '') + formatCents(cents)

/** Says who owes whom, so a wrong sign is obvious. */
export function balanceInWords(cents: number, debt: boolean): string {
  if (!debt || cents === 0) return formatCents(cents)
  return cents < 0 ? `You owe ${formatCents(-cents)}` : `The bank owes you ${formatCents(cents)}`
}

export const KIND_NAMES: Record<Kind, string> = {
  cash: 'Cash',
  checking: 'Checking',
  savings: 'Savings',
  credit: 'Credit card',
  retirement: 'Retirement',
  investment: 'Investment',
  loan: 'Loan',
  property: 'Property',
  other: 'Other',
}
