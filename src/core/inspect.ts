import { inspectQfx } from './qfx/inspect.ts'
import { decodeQfx } from './qfx/sgml.ts'
import { isVenmoFile } from './read.ts'
import { inspectVenmo } from './venmo/inspect.ts'

/** Describes a bank file without revealing any value in it. */
export function inspectFile(bytes: Uint8Array, fileName: string, downloadedOn: string): string {
  const { text } = decodeQfx(bytes)
  return isVenmoFile(text, fileName) ? inspectVenmo(text, fileName, downloadedOn) : inspectQfx(bytes)
}
