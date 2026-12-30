import { formatCents } from '../core/money.ts'

/** Block digits like tmux's clock: five cells tall, plus a row above and below for $ and commas. */
const EXTRA: Record<string, [number, number][]> = { $: [[1, -1], [1, 5]], ',': [[0, 5]] }
const GLYPHS: Record<string, string[]> = {
  '0': ['###', '# #', '# #', '# #', '###'],
  '1': ['## ', ' # ', ' # ', ' # ', '###'],
  '2': ['###', '  #', '###', '#  ', '###'],
  '3': ['###', '  #', '###', '  #', '###'],
  '4': ['# #', '# #', '###', '  #', '  #'],
  '5': ['###', '#  ', '###', '  #', '###'],
  '6': ['###', '#  ', '###', '# #', '###'],
  '7': ['###', '  #', '  #', '  #', '  #'],
  '8': ['###', '# #', '###', '# #', '###'],
  '9': ['###', '# #', '###', '  #', '###'],
  $: ['###', '#  ', '###', '  #', '###'],
  '-': ['   ', '   ', '###', '   ', '   '],
  ',': [' ', ' ', ' ', ' ', '#'],
  '.': [' ', ' ', ' ', ' ', '#'],
}

export function BigNumber({ cents, cell }: { cents: number; cell: number }) {
  const text = formatCents(cents)
  const point = text.indexOf('.')
  let x = 0
  const cells = [...text].flatMap((char, i) => {
    const glyph = GLYPHS[char]
    if (!glyph) return []
    const left = x
    x += glyph[0]!.length + 1
    const filled = glyph.flatMap((row, y) => [...row].flatMap((on, dx): [number, number][] => (on === '#' ? [[dx, y]] : [])))
    return [...filled, ...(EXTRA[char] ?? [])].map(([dx, y]) => (
      <rect key={`${i}.${y}.${dx}`} x={left + dx} y={y} width={1} height={1} className={i >= point ? 'fraction' : undefined} />
    ))
  })
  return (
    <svg
      className="big-number" role="img" aria-label={text} viewBox={`0 -1 ${x - 1} 7`} width={(x - 1) * cell}
      shapeRendering="crispEdges"
    >
      {cells}
    </svg>
  )
}
