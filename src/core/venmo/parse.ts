import { addDays, addMonths, isDate, maxDate, minDate } from '../dates.ts'
import { formatCents, parseCents } from '../money.ts'
import { dropRepeats, FileError, type Statement, type StatementTransaction } from '../statement.ts'
import { parseCsv } from './csv.ts'

const NEEDED = [
  'ID', 'Datetime', 'Type', 'Status', 'Note', 'From', 'To', 'Amount (total)', 'Funding Source', 'Destination',
  'Beginning Balance', 'Ending Balance',
] as const
type Column = (typeof NEEDED)[number]
export type VenmoRow = Record<Column, string>

/** Refunds have no status. Anything else, such as "Pending", hasn't moved any money. */
const SETTLED = new Set(['complete', 'issued', ''])
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

const findHeader = (rows: string[][]) =>
  rows.slice(0, 10).findIndex((r) => r.includes('Datetime') && r.includes('Amount (total)'))

export function isVenmo(text: string): boolean {
  return text.split(/\r\n|\r|\n/, 10).some((line) => line.includes('Datetime') && line.includes('Amount (total)'))
}

export function readVenmoRows(text: string): { header: string[]; rows: VenmoRow[] } {
  const all = parseCsv(text)
  const at = findHeader(all)
  if (at < 0) throw new FileError("This CSV isn't a Venmo statement, which is the only kind of CSV this app reads.")
  const header = all[at]!
  const missing = NEEDED.filter((c) => !header.includes(c))
  if (missing.length) throw new FileError(`This Venmo statement is missing columns: ${missing.join(', ')}.`)
  const columns = NEEDED.map((c) => [c, header.indexOf(c)] as const)
  return {
    header,
    rows: all.slice(at + 1).map((r) => Object.fromEntries(columns.map(([c, i]) => [c, r[i] ?? ''])) as VenmoRow),
  }
}

/** The month in a name like "VenmoStatement_December_2026.csv". */
export function monthInName(fileName: string): { start: string; end: string } | null {
  const m = /(?:^|[^a-z])(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[ _-]*(\d{4})(?!\d)/i.exec(fileName)
  if (!m) return null
  const start = `${m[2]}-${String(MONTHS.indexOf(m[1]!.toLowerCase()) + 1).padStart(2, '0')}-01`
  return { start, end: addDays(addMonths(start, 1), -1) }
}

/**
 * A statement never says which days it covers, so that comes from Venmo's file name and the
 * day it was downloaded, which matters when the month wasn't over yet.
 */
export function parseVenmo(text: string, fileName: string, downloadedOn: string): Statement {
  const { rows } = readVenmoRows(text)
  const opening = readBalance(rows, 'Beginning Balance')
  const closing = readBalance(rows, 'Ending Balance')
  if (closing === null) {
    throw new FileError('This Venmo statement is cut off: it has no ending balance. Try downloading it again.')
  }

  const all: StatementTransaction[] = []
  let unsettled = 0
  for (const row of rows) {
    if (!row.ID) {
      if (row['Amount (total)']) throw new FileError('A transaction has no ID, so duplicates could not be caught.')
      continue
    }
    const read = readTransaction(row)
    if (SETTLED.has(row.Status.toLowerCase())) all.push(...read)
    else unsettled++
  }
  const { transactions, repeated } = dropRepeats(all)

  const warnings: string[] = []
  if (unsettled) {
    warnings.push(
      `${unsettled} payment${unsettled === 1 ? " that hasn't" : "s that haven't"} gone through ` +
        `${unsettled === 1 ? 'was' : 'were'} left out.`,
    )
  }
  const unexplained = opening === null ? 0 : closing - opening - transactions.reduce((sum, t) => sum + t.cents, 0)
  if (unexplained) {
    warnings.push(
      `The transactions here don't explain the change in balance: ${formatCents(unexplained)} is left over. ` +
        'This app may be misreading something, so compare it with Venmo before importing.',
    )
  }

  const posted = transactions.map((t) => t.postedOn).sort()
  const first = posted[0]
  const last = posted.at(-1)
  const month = monthInName(fileName)
  // Venmo's times may be in another time zone, so a transaction can land a day outside the month.
  const fits =
    month && month.start <= downloadedOn &&
    (!first || first >= addDays(month.start, -1)) && (!last || last <= addDays(month.end, 1))
  let startOn: string
  let endOn: string
  if (fits) {
    startOn = minDate(month.start, first ?? month.start)
    endOn = maxDate(minDate(month.end, downloadedOn), last ?? month.start)
  } else {
    if (!first || !last) {
      throw new FileError(
        "This statement has no transactions, and its file name doesn't say which month it's for. " +
          'Keep the name Venmo gave it, such as VenmoStatement_December_2026.csv.',
      )
    }
    startOn = first
    endOn = last
    warnings.push("The file name doesn't give a month that fits, so the dates come from the first and last transactions.")
  }

  return {
    format: 'venmo', isCard: false, last4: null, startOn, endOn, downloadedOn,
    balance: { asOf: endOn, cents: closing }, transactions, repeated, startAdjusted: false, warnings,
  }
}

function readBalance(rows: VenmoRow[], column: 'Beginning Balance' | 'Ending Balance'): number | null {
  const values = rows.map((r) => r[column]).filter(Boolean)
  if (values.length > 1) throw new FileError('This file holds more than one statement. Import them one at a time.')
  return values.length ? amount(values[0]!, column) : null
}

/** Venmo writes "+ $1,150.00" and "- $24.50". */
function amount(value: string, column: Column): number {
  const cents = parseCents(value.replace(/\s/g, ''))
  if (cents === null) throw new FileError(`${column} isn't an amount this app understands.`)
  return cents
}

/** Spreadsheets save a long number as "4.18E+18", so different transactions can end up with the same ID. */
export const isShortened = (id: string) => /^\d(?:[.,]\d+)?E\+\d+$/i.test(id)

const isElsewhere = (place: string) => !!place && place.toLowerCase() !== 'venmo balance'

/**
 * Usually one transaction. A payment that a bank or card paid for is two, because the money
 * came in from there and went straight out, and the Venmo balance never moved.
 */
function readTransaction(row: VenmoRow): StatementTransaction[] {
  if (isShortened(row.ID)) {
    throw new FileError(
      "A transaction's ID was shortened, which spreadsheets do to long numbers when they save. Download a fresh copy.",
    )
  }
  const postedOn = row.Datetime.slice(0, 10)
  if (!isDate(postedOn)) throw new FileError("Datetime isn't a date this app understands.")
  const cents = amount(row['Amount (total)'], 'Amount (total)')
  const out = cents < 0
  const t: StatementTransaction = {
    bankId: row.ID, postedOn, cents, type: row.Type || null, name: nameOf(row, out), memo: row.Note || null, sic: null,
  }
  const elsewhere = out ? row['Funding Source'] : row.Destination
  if (!isElsewhere(elsewhere)) return [t]
  return [
    t,
    {
      ...t, bankId: `${row.ID}-funding`, cents: -cents, type: 'Funding',
      name: `Transfer ${out ? 'from' : 'to'} ${elsewhere}`,
    },
  ]
}

/** The other person or shop, or the bank for a transfer. */
function nameOf(row: VenmoRow, out: boolean): string | null {
  if (/transfer/i.test(row.Type)) {
    const place = out ? row.Destination : row['Funding Source']
    return isElsewhere(place) ? `Transfer ${out ? 'to' : 'from'} ${place}` : row.Type
  }
  // Money goes From -> To, except that a charge is From whoever asked for it.
  const toOther = out !== (row.Type.toLowerCase() === 'charge')
  return (toOther ? row.To || row.From : row.From || row.To) || row.Type || null
}
