import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import type { Category } from '../shared/api.ts'

const NONE = { id: null, name: 'Uncategorized' }
type Option = Pick<Category, 'id' | 'name'> | typeof NONE

/** Names that start with what was typed, then names with a word that does, then the rest. */
function search(options: Option[], typed: string): Option[] {
  const q = typed.trim().toLowerCase()
  if (!q) return options
  const rank = (o: Option) => {
    const name = o.name.toLowerCase()
    return name.startsWith(q) ? 0 : name.includes(` ${q}`) ? 1 : name.includes(q) ? 2 : 3
  }
  return options.filter((o) => rank(o) < 3).sort((a, b) => rank(a) - rank(b))
}

/** Shows a category. Click it, or press Enter on its row, then type a few letters to change it. */
export function CategoryPicker({ categories, value, about, onPick }: {
  categories: Category[]
  value: number | null
  about: string
  onPick: (id: number | null) => void
}) {
  const [open, setOpen] = useState(false)
  if (open) {
    return (
      <Search
        options={[...categories, NONE]} value={value} about={about} onClose={() => setOpen(false)}
        onPick={(id) => { setOpen(false); onPick(id) }}
      />
    )
  }
  return (
    <button
      className={`bare${value === null ? ' unset' : ''}`} data-open aria-label={`Category of ${about}`} aria-haspopup="listbox"
      onClick={() => setOpen(true)}
    >
      {categories.find((c) => c.id === value)?.name ?? NONE.name}
    </button>
  )
}

function Search({ options, value, about, onPick, onClose }: {
  options: Option[]
  value: number | null
  about: string
  onPick: (id: number | null) => void
  onClose: () => void
}) {
  const id = useId()
  const list = useRef<HTMLUListElement>(null)
  const [typed, setTyped] = useState('')
  // Nothing is chosen until I type or move, so a stray Enter can't set a category
  const [active, setActive] = useState(() => (value === null ? -1 : options.findIndex((o) => o.id === value)))
  const found = search(options, typed)

  useEffect(() => void list.current?.scrollIntoView({ block: 'nearest' }), [])
  useEffect(() => void list.current?.children[active]?.scrollIntoView({ block: 'nearest' }), [active])

  function onKeyDown(e: KeyboardEvent) {
    const down = e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')
    const up = e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')
    if (!down && !up && e.key !== 'Enter') return
    e.preventDefault()
    e.stopPropagation()
    if (down) setActive(Math.min(active + 1, found.length - 1))
    else if (up) setActive(Math.max(active - 1, 0))
    else {
      const choice = found[active]
      if (choice) onPick(choice.id)
      else if (!typed) onClose()
    }
  }

  return (
    <span className="picker">
      <input
        role="combobox" autoFocus autoComplete="off" spellCheck={false} aria-label={`Category of ${about}`} aria-expanded="true"
        aria-controls={id} aria-activedescendant={found[active] ? `${id}-${active}` : undefined}
        placeholder={options.find((o) => o.id === value)?.name} value={typed} onKeyDown={onKeyDown} onBlur={onClose}
        onChange={(e) => {
          setTyped(e.target.value)
          setActive(e.target.value.trim() ? 0 : -1)
        }}
      />
      <ul ref={list} id={id} role="listbox" aria-label="Categories">
        {found.map((o, i) => (
          <li
            key={o.id ?? 'none'} id={`${id}-${i}`} role="option" aria-selected={i === active}
            // Keeps focus in the field, so it doesn't close before the click lands
            onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(o.id)}
          >
            {o.name}
          </li>
        ))}
        {!found.length && <li className="muted">No match</li>}
      </ul>
    </span>
  )
}
