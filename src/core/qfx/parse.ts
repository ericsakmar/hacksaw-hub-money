import { daysBetween, isDate } from '../dates.ts'
import { parseCents } from '../money.ts'
import { dropRepeats, type Statement, type StatementTransaction } from '../statement.ts'
import { child, decodeQfx, findAll, parseSgml, QfxError, text, type OfxNode } from './sgml.ts'

/** Some banks claim coverage from 1970. Don't believe more than this before the first transaction. */
const MAX_QUIET_DAYS = 366

/** Takes the first 8 digits. Never shifts time zones. */
export function parseOfxDate(value: string | null, field: string): string | null {
  if (!value) return null
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(value)
  const date = m && `${m[1]}-${m[2]}-${m[3]}`
  if (!date || !isDate(date)) throw new QfxError(`${field} isn't a date this app understands.`)
  return date
}

export function parseQfx(bytes: Uint8Array): Statement {
  return extract(parseSgml(decodeQfx(bytes).text))
}

export function extract(ofx: OfxNode): Statement {
  if (findAll(ofx, 'INVSTMTMSGSRSV1').length || findAll(ofx, 'INVSTMTRS').length) {
    throw new QfxError("Investment files aren't supported yet. Add this as a manual account and type in its balance.")
  }
  const banks = findAll(ofx, 'STMTRS')
  const cards = findAll(ofx, 'CCSTMTRS')
  const count = banks.length + cards.length
  if (count > 1) {
    throw new QfxError(`This file holds ${count} accounts. Export one file per account and import those.`)
  }
  const stmt = banks[0] ?? cards[0]
  if (!stmt) {
    const failed = findAll(ofx, 'SEVERITY').some((n) => n.value.toUpperCase() === 'ERROR')
    throw new QfxError(
      failed
        ? 'The bank put an error in this file instead of an account. Try exporting it again.'
        : 'This file has no account in it.',
    )
  }

  const isCard = cards.length === 1
  const from = child(stmt, isCard ? 'CCACCTFROM' : 'BANKACCTFROM')
  const last4 = text(from, 'ACCTID')?.replace(/[^A-Za-z0-9]/g, '').slice(-4) || null

  const list = child(stmt, 'BANKTRANLIST')
  const { transactions, repeated } = dropRepeats(
    list?.children.filter((n) => n.name === 'STMTTRN').map(readTransaction) ?? [],
  )

  const posted = transactions.map((t) => t.postedOn).sort()
  let startOn = parseOfxDate(text(list, 'DTSTART'), 'DTSTART') ?? posted[0] ?? null
  const endOn = parseOfxDate(text(list, 'DTEND'), 'DTEND') ?? posted.at(-1) ?? null
  const startAdjusted = !!startOn && !!posted[0] && daysBetween(startOn, posted[0]) > MAX_QUIET_DAYS
  if (startAdjusted) startOn = posted[0]!

  const ledger = child(stmt, 'LEDGERBAL')
  const amount = text(ledger, 'BALAMT')
  const downloadedOn = parseOfxDate(findAll(ofx, 'DTSERVER')[0]?.value ?? null, 'DTSERVER')
  const asOf = parseOfxDate(text(ledger, 'DTASOF'), 'DTASOF') ?? downloadedOn
  let balance: Statement['balance'] = null
  if (amount !== null && asOf) {
    const cents = parseCents(amount)
    if (cents === null) throw new QfxError("BALAMT isn't an amount this app understands.")
    balance = { asOf, cents }
  }

  return {
    format: 'qfx', isCard, last4, startOn, endOn, downloadedOn, balance, transactions, repeated, startAdjusted,
    warnings: [],
  }
}

function readTransaction(node: OfxNode): StatementTransaction {
  const bankId = text(node, 'FITID')
  if (!bankId) throw new QfxError('A transaction has no FITID, so duplicates could not be caught.')
  const postedOn = parseOfxDate(text(node, 'DTPOSTED'), 'DTPOSTED')
  if (!postedOn) throw new QfxError('A transaction has no DTPOSTED date.')
  const cents = parseCents(text(node, 'TRNAMT') ?? '')
  if (cents === null) throw new QfxError("A transaction's TRNAMT isn't an amount this app understands.")
  return {
    bankId,
    postedOn,
    cents,
    type: text(node, 'TRNTYPE'),
    name: text(node, 'NAME') ?? text(child(node, 'PAYEE'), 'NAME'),
    memo: text(node, 'MEMO'),
    sic: text(node, 'SIC'),
  }
}
