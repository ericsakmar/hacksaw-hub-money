import { useEffect, useRef } from 'react'

/**
 * Keyboard control. Pages opt in with attributes:
 *   data-row        a table row the cursor can sit on
 *   data-todo       a row that still needs attention
 *   data-open       what Enter clicks inside the cursor's row
 *   data-key="x"    pressing x clicks this, or focuses it if it's a field. The cursor's row comes first
 */
const KEYS: [string, string][] = [
  ['j  k', 'Move down or up'],
  ['gg  G', 'First row, last row'],
  ['Enter', "Open the row, or pick a transaction's category"],
  ['.', 'Use the last category you picked again'],
  ['m', "Name a transaction's merchant, and set a category for all of its transactions"],
  ['f', 'Show only uncategorized transactions, or all of them'],
  ['n  N', 'Older or newer transactions'],
  ['i', 'Import files, or type in a balance or name'],
  ['y', 'Import the file you previewed'],
  ['Esc', 'Leave a field'],
  ['<  >', 'Shorter or longer chart range, or the month before or after'],
  ['-', 'Back from a category to its month'],
  ['s', "Show or hide an account's settings"],
  ['h', 'Back to Home'],
  ['gh  gs  gm', 'Go to Home, Spending, Merchants'],
  ['gc  ga', 'Go to Categories, Add account'],
  ['?', 'Show or hide this list'],
]

const FIELDS = 'textarea, select, input:not([type=checkbox], [type=radio], [type=file])'

/** Whether a key press belongs to something else: a field, a dialog or the browser. */
export function isTaken(e: KeyboardEvent): boolean {
  return e.ctrlKey || e.metaKey || e.altKey || !!document.activeElement?.matches(FIELDS) || !!document.querySelector('dialog[open]')
}

/** Moves the cursor to the next row that still needs attention, if there is one. */
export const nextTodo = () => document.dispatchEvent(new Event('next-todo'))

function activate(el: HTMLElement | null | undefined): void {
  if (el?.matches(FIELDS)) el.focus()
  else el?.click()
}

export function Keys({ route }: { route: string }) {
  const help = useRef<HTMLDialogElement>(null)
  /** Where the cursor was on each page, so going back returns to it. */
  const cursors = useRef(new Map<string, number>())

  useEffect(() => {
    const main = document.querySelector('main')!
    let pending = ''

    const visibleRows = () => [...main.querySelectorAll<HTMLElement>('[data-row]')].filter((r) => r.checkVisibility())
    const position = (rows: HTMLElement[]) => Math.min(cursors.current.get(route) ?? 0, Math.max(0, rows.length - 1))

    function show() {
      const rows = visibleRows()
      const cursor = position(rows)
      rows.forEach((row, i) => row.toggleAttribute('data-cursor', i === cursor))
    }

    function moveTo(index: number) {
      const rows = visibleRows()
      const target = Math.max(0, Math.min(index, rows.length - 1))
      cursors.current.set(route, target)
      rows[target]?.scrollIntoView({ block: 'nearest' })
      show()
    }

    function press(key: string) {
      const rows = visibleRows()
      const cursor = position(rows)
      const count = parseInt(pending, 10) || 1
      const command = pending.endsWith('g') ? `g${key}` : key

      if (/^\d$/.test(command) && (command !== '0' || pending)) return void (pending += command)
      if (command === 'g') return void (pending += 'g')
      pending = ''

      if (command === 'j' || command === 'k') {
        const step = command === 'j' ? count : -count
        if (rows.length) moveTo(cursor + step)
        else scrollBy(0, step * 72)
      } else if (command === 'gg') {
        moveTo(0)
        scrollTo(0, 0)
      } else if (command === 'G') moveTo(rows.length - 1)
      else if (command === 'Enter') activate(rows[cursor]?.querySelector<HTMLElement>('[data-open]'))
      else if (command === 'h') location.hash = '#/'
      else if (command === '?') help.current?.showModal()
      else if (command !== 'Escape') {
        // These change the list, so start again at the top
        if (['n', 'N', 'f', 'y'].includes(command)) cursors.current.set(route, 0)
        const control = `[data-key="${CSS.escape(command)}"]:not(:disabled)`
        activate(rows[cursor]?.querySelector<HTMLElement>(control) ?? document.querySelector<HTMLElement>(control))
      }
    }

    function onKeyDown(e: KeyboardEvent) {
      const active = document.activeElement
      if (help.current?.open && (e.key === '?' || e.key === 'q')) {
        e.preventDefault()
        help.current.close()
      } else if (e.key === 'Escape' && active?.matches(FIELDS)) {
        ;(active as HTMLElement).blur()
      } else if (!isTaken(e)) {
        // Let a focused button or link have its own Enter
        if (e.key === 'Enter' && active?.matches('a, button, summary, input')) return
        if (e.key === ' ' || (e.key.length > 1 && e.key !== 'Enter' && e.key !== 'Escape')) return
        e.preventDefault()
        press(e.key)
      }
    }

    function onClick(e: MouseEvent) {
      const row = (e.target as Element).closest<HTMLElement>('[data-row]')
      const index = row ? visibleRows().indexOf(row) : -1
      if (index >= 0) cursors.current.set(route, index)
      show()
    }

    function onNextTodo() {
      const rows = visibleRows()
      const cursor = position(rows)
      const next = rows.findIndex((row, i) => i > cursor && row.hasAttribute('data-todo'))
      if (next >= 0) moveTo(next)
    }

    const observer = new MutationObserver(show)
    observer.observe(main, { childList: true, subtree: true })
    document.addEventListener('keydown', onKeyDown)
    // Before the page reacts, because a click can replace what was clicked
    document.addEventListener('click', onClick, true)
    document.addEventListener('next-todo', onNextTodo)
    show()
    return () => {
      observer.disconnect()
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('next-todo', onNextTodo)
    }
  }, [route])

  return (
    <dialog ref={help} aria-label="Keys" onClick={(e) => e.target === help.current && help.current.close()}>
      <table>
        <tbody>
          {KEYS.map(([keys, action]) => (
            <tr key={keys}><th scope="row">{keys}</th><td>{action}</td></tr>
          ))}
        </tbody>
      </table>
    </dialog>
  )
}
