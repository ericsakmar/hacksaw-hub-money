import { addDays, addMonths } from '../core/dates.ts'
import { STARTER_CATEGORIES, type Kind } from '../shared/api.ts'
import { createAccount, saveBalances } from './accounts.ts'
import { saveCategory } from './categories.ts'
import type { Db } from './db/open.ts'

/** Made-up accounts for trying the app. Every name and number here is invented. */

const DAYS = 180

/** One shop, the way banks really list it. The last needs linking by hand. */
const COFFEE = ['CORNER COFFEE #123 SPRINGFIELD OH', 'CORNER COFFEE #456 SHELBYVILLE OH', 'SQ *CORNER COFFEE', 'CRNR CFE ONLINE ORDER']

interface Entry {
  date: string
  cents: number
  name: string
  type: string
}

/** Repeatable, so the same day always gives the same files. */
function random(seed: number): () => number {
  return () => {
    seed = (seed * 48271) % 2147483647
    return seed / 2147483647
  }
}

/** Three files covering the last six months: checking, savings and a credit card. */
export function sampleFiles(today: string): { name: string; content: string }[] {
  const next = random(20261230)
  const between = (low: number, high: number) => Math.round(low + next() * (high - low))
  const start = addDays(today, -DAYS)
  const checking: Entry[] = []
  const savings: Entry[] = []
  const card: Entry[] = []
  let owed = 64218

  for (let i = 0; i <= DAYS; i++) {
    const date = addDays(start, i)
    const day = Number(date.slice(8))
    const debit = (list: Entry[], cents: number, name: string) => list.push({ date, cents: -cents, name, type: 'DEBIT' })
    const charge = (cents: number, name: string) => {
      debit(card, cents, name)
      owed += cents
    }

    if (i % 14 === 4) checking.push({ date, cents: 241875, name: 'SAMPLE EMPLOYER PAYROLL', type: 'DIRECTDEP' })
    if (day === 1) debit(checking, 185000, 'MAPLE STREET APARTMENTS')
    if (day === 8) debit(checking, between(8200, 15800), 'CITY POWER & LIGHT')
    if (day === 12) debit(checking, 6500, 'PRETEND INTERNET CO')
    if (day === 15) {
      debit(checking, 50000, 'TRANSFER TO SAVINGS')
      savings.push({ date, cents: 50000, name: 'TRANSFER FROM CHECKING', type: 'XFER' })
    }
    if (day === 20) {
      debit(checking, owed, 'SAMPLE CARD PAYMENT')
      card.push({ date, cents: owed, name: 'PAYMENT THANK YOU', type: 'CREDIT' })
      owed = 0
    }
    if (day === 28) savings.push({ date, cents: between(2900, 3600), name: 'INTEREST PAID', type: 'INT' })

    if (i % 6 === 2) charge(between(5400, 14200), `GREEN BASKET MARKET ${between(10, 14)}`)
    if (next() < 0.4) charge(between(425, 1150), COFFEE[between(0, 3)]!)
    if (next() < 0.18) charge(between(1800, 7600), ['NOODLE HOUSE', 'TACO PALACE', 'THE EXAMPLE DINER'][between(0, 2)]!)
    if (i % 11 === 7) charge(between(3100, 5200), `FILL-R-UP FUEL ${between(1000, 9999)}`)
    if (day === 5) charge(1599, 'MADE UP STREAMING')
    if (i === 95) charge(48640, 'IMAGINARY AIRLINES')
  }

  const file = (name: string, last4: string, kind: 'CHECKING' | 'SAVINGS' | 'CARD', opening: number, list: Entry[]) => ({
    name,
    content: qfx(last4, kind, start, today, opening + list.reduce((sum, e) => sum + e.cents, 0), list),
  })
  return [
    file('sample-checking.qfx', '4821', 'CHECKING', 318450, checking),
    file('sample-savings.qfx', '7730', 'SAVINGS', 1204000, savings),
    file('sample-credit-card.qfx', '0096', 'CARD', -64218, card),
  ]
}

function qfx(last4: string, kind: string, start: string, today: string, balance: number, list: Entry[]): string {
  const date = (d: string) => d.replaceAll('-', '')
  const amount = (cents: number) =>
    `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, '0')}`
  const card = kind === 'CARD'
  const account = card
    ? `<CCACCTFROM>\n<ACCTID>000000000000${last4}\n</CCACCTFROM>`
    : `<BANKACCTFROM>\n<BANKID>000000000\n<ACCTID>00000000${last4}\n<ACCTTYPE>${kind}\n</BANKACCTFROM>`
  const [message, wrapper, statement] = card
    ? ['CREDITCARDMSGSRSV1', 'CCSTMTTRNRS', 'CCSTMTRS']
    : ['BANKMSGSRSV1', 'STMTTRNRS', 'STMTRS']
  const status = '<STATUS>\n<CODE>0\n<SEVERITY>INFO\n</STATUS>'
  const rows = list.map(
    (e, i) =>
      `<STMTTRN>\n<TRNTYPE>${e.type}\n<DTPOSTED>${date(e.date)}120000\n<TRNAMT>${amount(e.cents)}\n` +
      `<FITID>${last4}${date(e.date)}${i}\n<NAME>${e.name.replaceAll('&', '&amp;')}\n</STMTTRN>`,
  )
  return `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<SIGNONMSGSRSV1>
<SONRS>
${status}
<DTSERVER>${date(today)}120000
<LANGUAGE>ENG
</SONRS>
</SIGNONMSGSRSV1>
<${message}>
<${wrapper}>
<TRNUID>0
${status}
<${statement}>
<CURDEF>USD
${account}
<BANKTRANLIST>
<DTSTART>${date(start)}
<DTEND>${date(today)}
${rows.join('\n')}
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>${amount(balance)}
<DTASOF>${date(today)}120000
</LEDGERBAL>
</${statement}>
</${wrapper}>
</${message}>
</OFX>
`
}

/** Accounts updated by hand, with some history. The cash one is old enough to be flagged. */
export function seedManualAccounts(db: Db, today: string): void {
  const add = (name: string, institution: string | null, kind: Kind, balances: [string, number][]) => {
    const accountId = createAccount(db, {
      name, institution, kind, updateMethod: 'manual', updateUrl: null, closedOn: null, notes: null,
    })
    for (const [asOf, cents] of balances) saveBalances(db, { asOf, entries: [{ accountId, cents }] }, today)
  }
  const monthly = (months: number, value: (i: number) => number): [string, number][] =>
    Array.from({ length: months }, (_, i) => [addDays(addMonths(today, i - months + 1), -3), value(i)])

  const market = [3810000, 3894000, 3861000, 3987500, 4062000, 4105300]
  add('Sample 401k', 'Pretend Retirement', 'retirement', monthly(6, (i) => market[i]!))
  add('Sample car loan', 'Made Up Auto Finance', 'loan', monthly(4, (i) => -(1184000 - i * 31500)))
  add('Sample cash', null, 'cash', [[addDays(today, -50), 14000]])
}

export function seedCategories(db: Db): void {
  for (const c of STARTER_CATEGORIES) saveCategory(db, c)
}
