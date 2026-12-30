import { shape } from '../qfx/inspect.ts'
import { FileError } from '../statement.ts'
import { isShortened, monthInName, parseVenmo, readVenmoRows } from './parse.ts'

/** Names Venmo uses in every statement. Anything else could be a value, so it isn't shown. */
const KNOWN_COLUMNS = new Set([
  'ID', 'Datetime', 'Type', 'Status', 'Note', 'From', 'To', 'Amount (total)', 'Amount (tip)', 'Amount (tax)',
  'Amount (fee)', 'Tax Rate', 'Tax Exempt', 'Funding Source', 'Destination', 'Beginning Balance', 'Ending Balance',
  'Statement Period Venmo Fees', 'Terminal Location', 'Year to Date Venmo Fees', 'Disclaimer',
])
const KNOWN_WORDS = new Set([
  'Payment', 'Charge', 'Standard Transfer', 'Instant Transfer', 'Merchant Transaction', 'Refunded transaction',
  'Complete', 'Issued', 'Pending', 'Failed', 'Cancelled', 'Venmo balance',
])

/** Like `inspectQfx`: the output is safe to share. */
export function inspectVenmo(text: string, fileName: string, downloadedOn: string): string {
  const out = ['FILE', '  Venmo CSV', `  month in the file name: ${monthInName(fileName) ? 'yes' : 'no'}`]
  try {
    const { header, rows } = readVenmoRows(text)
    out.push('', 'COLUMNS')
    out.push(...header.map((h) => `  ${KNOWN_COLUMNS.has(h) ? h : h ? '(another name)' : '(no name)'}`))

    out.push('', `VALUES in ${rows.length} rows (N = digits, A = letters)`)
    out.push(`  ID: ${tally(rows.map((r) => r.ID), idKind)}`)
    for (const column of ['Datetime', 'Amount (total)', 'Beginning Balance', 'Ending Balance'] as const) {
      out.push(`  ${column}: ${tally(rows.map((r) => r[column]), mask)}`)
    }
    for (const column of ['Type', 'Status', 'Funding Source', 'Destination'] as const) {
      out.push(`  ${column}: ${tally(rows.filter((r) => r.ID).map((r) => r[column]), (v) => (KNOWN_WORDS.has(v) ? v : '(other)'))}`)
    }

    const f = parseVenmo(text, fileName, downloadedOn)
    out.push('', 'RESULT', '  Parsed successfully')
    out.push(`  transactions: ${f.transactions.length}, listed twice: ${f.repeated}`)
    out.push(`  paid by a bank or card: ${f.transactions.filter((t) => t.type === 'Funding').length}`)
    out.push(`  adds up to the ending balance: ${f.warnings.some((w) => w.includes("don't explain")) ? 'NO' : 'yes'}`)
  } catch (e) {
    // Only our own messages are known to be free of values.
    out.push('', 'RESULT', `  FAILED: ${e instanceof FileError ? e.message : 'unexpected error'}`)
  }
  return out.join('\n')
}

function idKind(id: string): string {
  if (isShortened(id)) return 'shortened by a spreadsheet'
  if (/^\d+$/.test(id)) return 'digits'
  return /^[A-Za-z0-9]+$/.test(id) ? 'letters and digits' : 'other characters'
}

function mask(value: string): string {
  const amount = shape(value.replace(/[\s$]/g, ''))
  if (amount !== 'text') return amount
  return value.replace(/\d+|[A-Za-z]+|[^\s$+.,:-]/g, (run) => (/\d/.test(run) ? 'N' : /[A-Za-z]/.test(run) ? 'A' : '?'))
}

function tally(values: string[], label: (value: string) => string): string {
  const counts = new Map<string, number>()
  for (const v of values) {
    const key = v ? label(v) : '(empty)'
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts].map(([k, n]) => `${k} x${n}`).join(' | ') || 'none'
}
