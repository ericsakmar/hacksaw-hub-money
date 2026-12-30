/** Payment services that put their own code in front of the real name. */
const SERVICE = /^(SQ|TST|PAYPAL|PP|SP|IN|CKE|DD|GOOGLE|APL|PY|EB|FS|BT)\s*\*\s*/

/** Words banks put in front of the name. */
const NOISE = new Set(
  ('POS DEBIT CREDIT CARD PURCHASE VISA MASTERCARD CHECKCARD RECURRING ACH AUTHORIZED ON WITHDRAWAL WEB ONLINE PMT ' +
    'ELECTRONIC EXTERNAL PREAUTHORIZED PREAUTH DBT CRD PUR DDA').split(' '),
)

// Without CO, which is far more often "company" at the end of a name
const STATES = new Set(
  ('AL AK AZ AR CA CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC ' +
    'SD TN TX UT VT VA WA WV WI WY DC').split(' '),
)

/** Capital letters, single spaces, and no punctuation, so small differences don't matter. */
export function normalizeName(raw: string): string {
  return raw
    .toUpperCase()
    .trim()
    .replace(SERVICE, '')
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}&]+/gu, ' ')
    .trim()
}

/**
 * Guesses the part of a bank's name that stays the same from one purchase to the next.
 * Numbers are nearly always a store, date or reference, and a city often follows them.
 */
export function suggestPattern(raw: string): string {
  const name = normalizeName(raw)
  if (/^CHECK \d+$/.test(name)) return name // every check is to someone else
  for (const part of name.split(/(?:^| )\S*\d\S*(?= |$)/)) {
    const words = part.trim().split(' ')
    while (words.length && NOISE.has(words[0]!)) words.shift()
    if (words.length > 2 && STATES.has(words.at(-1)!)) words.pop()
    const result = words.join(' ')
    if (result.length >= 3) return result
  }
  return name
}

/** "GREEN BASKET MARKET" becomes "Green Basket Market". */
export function friendlyName(pattern: string): string {
  return pattern.toLowerCase().replace(/(^|\s)\p{L}/gu, (s) => s.toUpperCase())
}

export interface Alias {
  pattern: string
  merchantId: number
}

/** Finds the merchant whose pattern appears in a name as whole words. The longest pattern wins. */
export function merchantMatcher(aliases: Alias[]): (raw: string | null) => number | null {
  const sorted = aliases
    .map((a) => ({ words: ` ${a.pattern} `, merchantId: a.merchantId }))
    .sort((a, b) => b.words.length - a.words.length)
  const known = new Map<string, number | null>()
  return (raw) => {
    if (!raw) return null
    let found = known.get(raw)
    if (found === undefined) {
      const name = ` ${normalizeName(raw)} `
      found = sorted.find((a) => name.includes(a.words))?.merchantId ?? null
      known.set(raw, found)
    }
    return found
  }
}
