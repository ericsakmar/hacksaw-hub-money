/** Parses an amount to integer cents without going through a float. Returns null if it isn't one. */
export function parseCents(input: string): number | null {
  let s = input.trim().replace(/^([+-]?)\$/, '$1').replace(/^\$([+-])/, '$1')
  let sign = 1
  if (s.startsWith('-') || s.startsWith('+')) {
    if (s[0] === '-') sign = -1
    s = s.slice(1)
  }
  if (/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) s = s.replaceAll(',', '')
  else s = s.replace(/^(\d*),(\d{1,2})$/, '$1.$2') // decimal comma, allowed by the OFX spec

  const m = /^(\d*)(?:\.(\d*))?$/.exec(s)
  if (!m || (!m[1] && !m[2])) return null
  const whole = m[1] || '0'
  const fraction = m[2] ?? ''
  if (/[1-9]/.test(fraction.slice(2))) return null // a fraction of a cent
  const cents = Number(whole + fraction.slice(0, 2).padEnd(2, '0'))
  if (!Number.isSafeInteger(cents)) return null
  return cents === 0 ? 0 : sign * cents
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

/** For display only. */
export function formatCents(cents: number): string {
  return usd.format(cents / 100)
}
