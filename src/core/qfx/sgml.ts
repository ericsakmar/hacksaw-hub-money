import { FileError } from '../statement.ts'

/**
 * Reads OFX 1.x (SGML, where values often have no closing tag) and OFX 2.x (XML)
 * into the same tree.
 */
export interface OfxNode {
  name: string
  value: string
  children: OfxNode[]
}

/** Messages must never contain values from the file: `npm run inspect` prints them. */
export class QfxError extends FileError {}

/** Trusts the bytes over the header, which banks often get wrong. */
export function decodeQfx(bytes: Uint8Array): { text: string; encoding: string } {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' }
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' }
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all
    const code = dec ? Number(dec) : parseInt(hex, 16)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
  })
}

export function parseSgml(text: string): OfxNode {
  const start = text.search(/<OFX>/i)
  if (start < 0) throw new QfxError("This doesn't look like a QFX file: it has no <OFX> section.")

  const body = text
    .slice(start)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, t: string) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;'))

  const root: OfxNode = { name: '', value: '', children: [] }
  const stack = [root]
  const tag = /<(\/?)([A-Za-z][A-Za-z0-9._]*)\s*(\/?)>([^<]*(?:<(?!\/?[A-Za-z][A-Za-z0-9._]*\s*\/?>)[^<]*)*)/g

  for (const [, closing, rawName, selfClosing, rawValue] of body.matchAll(tag)) {
    const name = rawName!.toUpperCase()
    if (closing) {
      const at = stack.findLastIndex((n) => n.name === name)
      if (at <= 0) continue // closes a value we already finished
      // Anything still open inside was an empty value with no closing tag,
      // so what looked like its children are really its siblings.
      while (stack.length > at + 1) {
        const empty = stack.pop()!
        stack.at(-1)!.children.push(...empty.children)
        empty.children = []
      }
      stack.pop()
      continue
    }
    const node: OfxNode = { name, value: decodeEntities(rawValue!).trim(), children: [] }
    stack.at(-1)!.children.push(node)
    if (!node.value && !selfClosing) stack.push(node)
  }

  const ofx = root.children.find((n) => n.name === 'OFX')
  if (!ofx || !/<\/OFX>/i.test(body)) throw new QfxError('This file is cut off: it has no closing </OFX>.')
  return ofx
}

export function findAll(node: OfxNode, name: string): OfxNode[] {
  return node.children.flatMap((c) => (c.name === name ? [c] : findAll(c, name)))
}

export function child(node: OfxNode | undefined, name: string): OfxNode | undefined {
  return node?.children.find((c) => c.name === name)
}

export function text(node: OfxNode | undefined, name: string): string | null {
  return child(node, name)?.value || null
}
