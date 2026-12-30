import { parseQfx } from './qfx/parse.ts'
import { decodeQfx } from './qfx/sgml.ts'
import type { Statement } from './statement.ts'
import { isVenmo, parseVenmo } from './venmo/parse.ts'

/** Goes by what's in the file. A .csv that isn't from Venmo goes to the Venmo reader, for its explanation. */
export function isVenmoFile(text: string, fileName: string): boolean {
  return isVenmo(text) || (/\.csv$/i.test(fileName) && !/<OFX>/i.test(text))
}

export function readStatement(bytes: Uint8Array, fileName: string, downloadedOn: string): Statement {
  const { text } = decodeQfx(bytes)
  return isVenmoFile(text, fileName) ? parseVenmo(text, fileName, downloadedOn) : parseQfx(bytes)
}
