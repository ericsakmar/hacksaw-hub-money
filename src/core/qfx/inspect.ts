import { daysBetween } from '../dates.ts'
import type { Statement } from '../statement.ts'
import { extract, parseOfxDate } from './parse.ts'
import { decodeQfx, findAll, parseSgml, QfxError, type OfxNode } from './sgml.ts'

/** Describes a file without revealing any value in it, so the output is safe to share. */
export function inspectQfx(bytes: Uint8Array): string {
  const { text, encoding } = decodeQfx(bytes)
  const out: string[] = ['FILE']
  const lines = text.split(/\r\n|\r|\n/).length
  out.push(`  read as ${encoding}, ${lines === 1 ? 'all on one line' : `${lines} lines`}`)
  out.push(`  non-ASCII characters: ${/[^\x00-\x7f]/.test(text) ? 'yes' : 'no'}`)
  const header = text.slice(0, Math.max(0, text.search(/<OFX>/i)))
  for (const key of ['OFXHEADER', 'DATA', 'VERSION', 'ENCODING', 'CHARSET']) {
    const m = new RegExp(`\\b${key}\\s*[:=]\\s*"?([A-Za-z0-9-]{1,12})\\b`, 'i').exec(header)
    if (m) out.push(`  ${key}: ${m[1]}`)
  }

  let ofx: OfxNode
  try {
    ofx = parseSgml(text)
  } catch (e) {
    return [...out, '', 'RESULT', `  FAILED: ${message(e)}`].join('\n')
  }

  out.push('', 'TAGS (count, then the shape of the values: N = digits, A = letters)')
  printTags([ofx], 1, out)

  out.push('', 'RESULT')
  try {
    out.push(...facts(extract(ofx), ofx).map((f) => `  ${f}`))
  } catch (e) {
    out.push(`  FAILED: ${message(e)}`)
  }
  return out.join('\n')
}

function message(e: unknown): string {
  // Only our own messages are known to be free of values.
  return e instanceof QfxError ? e.message : 'unexpected error'
}

function printTags(nodes: OfxNode[], depth: number, out: string[]): void {
  const groups = Map.groupBy(nodes, (n) => n.name)
  for (const [name, group] of groups) {
    const shapes = [...new Set(group.filter((n) => n.value).map((n) => shape(n.value)))]
    const shown = shapes.slice(0, 4).join(' | ') + (shapes.length > 4 ? ` | +${shapes.length - 4} more` : '')
    const children = group.flatMap((n) => n.children)
    const empty = group.filter((n) => !n.value && !n.children.length).length
    out.push(
      `${'  '.repeat(depth)}${name} x${group.length}${shown && `  ${shown}`}${empty ? `  (${empty} empty)` : ''}`,
    )
    if (children.length) printTags(children, depth + 1, out)
  }
}

/** Runs of digits and letters collapse, so neither the value nor its size shows. */
export function shape(value: string): string {
  if (/^\d{8}/.test(value)) return value.replace(/\d+|[A-Za-z]+/g, (run) => (/\d/.test(run) ? 'N' : 'A'))
  if (/^[+-]?[\d,]*\.?\d*$/.test(value)) return value.replace(/[\d,]*\d(?=[.]|$)/, 'N').replace(/\.\d+/, '.N')
  return 'text'
}

function facts(f: Statement, ofx: OfxNode): string[] {
  const posted = f.transactions.map((t) => t.postedOn).sort()
  const gap = (a: string | null | undefined, b: string | null | undefined) =>
    a && b ? `${daysBetween(a, b)} days` : 'unknown'
  const ids = new Set(f.transactions.map((t) => t.bankId)).size
  const claimed = findAll(ofx, 'DTSTART')[0]?.value ?? null
  return [
    'Parsed successfully',
    `kind: ${f.isCard ? 'credit card' : 'bank account'}`,
    `transactions: ${f.transactions.length} (${f.transactions.filter((t) => t.cents < 0).length} negative, ${
      f.transactions.filter((t) => t.cents > 0).length
    } positive)`,
    `FITIDs used by more than one transaction: ${f.transactions.length - ids}`,
    `transactions listed twice: ${f.repeated}`,
    `balance: ${f.balance ? (f.balance.cents < 0 ? 'negative' : f.balance.cents > 0 ? 'positive' : 'zero') : 'missing'}`,
    `DTSTART to first transaction: ${gap(parseOfxDate(claimed, 'DTSTART'), posted[0])}`,
    `last transaction to DTEND: ${gap(posted.at(-1), f.endOn)}`,
    `DTEND to balance date: ${gap(f.endOn, f.balance?.asOf)}`,
    `balance date to download date: ${gap(f.balance?.asOf, f.downloadedOn)}`,
  ]
}
