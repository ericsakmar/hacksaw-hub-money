import { useRef, useState, type DragEvent } from 'react'
import { today } from '../core/dates.ts'
import { formatCents } from '../core/money.ts'
import type { AccountSummary, Conflict, ImportPreview, Resolution } from '../shared/api.ts'
import { api } from './api.ts'
import { ago, balanceInWords, fullDate, localDate, shortDate } from './format.ts'
import { Notice, UpdateLink } from './ui.tsx'

interface Item {
  id: number
  file: File
  preview: ImportPreview | null
  resolutions: Record<string, Resolution>
  confirmedAccount: boolean
  error: string | null
  status: 'checking' | 'ready' | 'saving' | 'done'
}

function isReady(i: Item): boolean {
  const p = i.preview
  return (
    i.status === 'ready' && !!p && !p.alreadyImported &&
    p.conflicts.every((c) => i.resolutions[c.key]) && (!p.previousLast4 || i.confirmedAccount)
  )
}

let nextId = 1

function uploadForm(file: File, accountId: number): FormData {
  const form = new FormData()
  form.set('file', file)
  form.set('accountId', String(accountId))
  // Venmo statements don't say when they were downloaded, but the file's own date does
  form.set('downloadedOn', today(new Date(file.lastModified)))
  return form
}

export function ImportFiles({ account, onChange }: { account: AccountSummary; onChange: () => Promise<void> }) {
  const [items, setItems] = useState<Item[]>([])
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const patch = (id: number, changes: Partial<Item>) =>
    setItems((all) => all.map((i) => (i.id === id ? { ...i, ...changes } : i)))

  async function check(item: Pick<Item, 'id' | 'file'>) {
    patch(item.id, { status: 'checking', error: null })
    const form = uploadForm(item.file, account.id)
    try {
      patch(item.id, { status: 'ready', preview: await api<ImportPreview>('POST', '/imports/preview', form) })
    } catch (e) {
      patch(item.id, { status: 'ready', error: (e as Error).message })
    }
  }

  function add(files: Iterable<File>) {
    const added = [...files].map((file): Item => ({
      id: nextId++, file, preview: null, resolutions: {}, confirmedAccount: false, error: null, status: 'checking',
    }))
    setItems((all) => [...all.filter((i) => i.status !== 'done'), ...added])
    for (const item of added) void check(item)
  }

  async function save(ready: Item[]) {
    const saved = new Set<number>()
    for (const item of ready) {
      const form = uploadForm(item.file, account.id)
      form.set('resolutions', JSON.stringify(item.resolutions))
      form.set('confirmedAccount', String(item.confirmedAccount))
      patch(item.id, { status: 'saving', error: null })
      try {
        await api('POST', '/imports', form)
        saved.add(item.id)
        patch(item.id, { status: 'done' })
      } catch (e) {
        patch(item.id, { status: 'ready', error: (e as Error).message })
      }
    }
    if (!saved.size) return
    await onChange()
    // What counts as new or duplicate may have changed for the files still waiting
    await Promise.all(items.filter((i) => !saved.has(i.id) && i.status === 'ready' && i.preview).map((i) => check(i)))
  }

  function drop(e: DragEvent) {
    e.preventDefault()
    setOver(false)
    add(e.dataTransfer.files)
  }

  const ready = items.filter(isReady)
  return (
    <>
      <div
        className={`drop${over ? ' over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        <p>
          Drop QFX files or Venmo CSV statements for {account.name} here
          <span className="muted">
            {account.transactionsThrough ? <>Start your next export from <b>{shortDate(account.transactionsThrough)}</b></> : 'Export as much history as the bank allows'}
          </span>
        </p>
        <button type="button" data-key="i" onClick={() => input.current?.click()}>Choose files</button>
        <UpdateLink account={account} />
        <input
          ref={input} type="file" multiple hidden accept=".qfx,.ofx,.csv,.QFX,.OFX,.CSV"
          onChange={(e) => { add(e.target.files ?? []); e.target.value = '' }}
        />
      </div>
      {items.map((item) => (
        <ImportCard
          key={item.id} item={item} account={account}
          onPatch={(changes) => patch(item.id, changes)}
          onSave={() => save([item])}
          onRemove={() => setItems((all) => all.filter((i) => i.id !== item.id))}
        />
      ))}
      {ready.length > 1 && (
        <div className="actions">
          <button className="primary" onClick={() => save(ready)}>Import all {ready.length} files</button>
        </div>
      )}
    </>
  )
}

function ImportCard({ item, account, onPatch, onSave, onRemove }: {
  item: Item
  account: AccountSummary
  onPatch: (changes: Partial<Item>) => void
  onSave: () => void
  onRemove: () => void
}) {
  const { preview: p, status } = item

  if (status === 'done') {
    return (
      <Notice kind="success">
        Imported {item.file.name}.
      </Notice>
    )
  }
  return (
    <article className="card" aria-busy={status !== 'ready'}>
      <header>
        <h3 className="file">{item.file.name}</h3>
        <button className="quiet" onClick={onRemove} disabled={status === 'saving'}>Remove</button>
      </header>
      {item.error && <Notice kind="error">{item.error}</Notice>}
      {!p && !item.error && <p className="muted">Reading…</p>}
      {p?.alreadyImported && (
        <Notice>
          You already imported this file into {p.alreadyImported.accountName} {ago(localDate(p.alreadyImported.importedAt))}.
          There's nothing to do.
        </Notice>
      )}
      {p && !p.alreadyImported && (
        <>
          <dl>
            <div><dt>File</dt><dd>{p.format === 'venmo' ? 'Venmo statement' : p.isCard ? 'Credit card' : 'Bank account'}{p.last4 && ` ending in ${p.last4}`}</dd></div>
            <div><dt>Covers</dt><dd>{p.startOn && p.endOn ? `${fullDate(p.startOn)} to ${fullDate(p.endOn)}` : 'No dates'}</dd></div>
            <div>
              <dt>Balance</dt>
              <dd>{p.balance ? <><b>{balanceInWords(p.balance.cents, p.isCard)}</b> on {fullDate(p.balance.asOf)}</> : 'Not in this file'}</dd>
            </div>
            <div>
              <dt>Transactions</dt>
              <dd>{p.added} new, {p.duplicates} you already have{p.conflicts.length > 0 && `, ${p.conflicts.length} to decide`}</dd>
            </div>
          </dl>
          {p.warnings.map((w) => <Notice key={w}>{w}</Notice>)}
          {p.previousLast4 && (
            <Notice>
              This file ends in <b>{p.last4}</b>, but the last one for {account.name} ended in <b>{p.previousLast4}</b>.
              <label className="check">
                <input type="checkbox" checked={item.confirmedAccount} onChange={(e) => onPatch({ confirmedAccount: e.target.checked })} />
                It's the right account. The number changed.
              </label>
            </Notice>
          )}
          {p.conflicts.length > 0 && (
            <Conflicts
              conflicts={p.conflicts} resolutions={item.resolutions}
              onChange={(resolutions) => onPatch({ resolutions })}
            />
          )}
          <div className="actions">
            <button className="primary" data-key="y" disabled={!isReady(item)} onClick={onSave}>
              {status === 'saving' ? 'Importing…' : 'Import'}
            </button>
          </div>
        </>
      )}
    </article>
  )
}

const CHOICES: { value: Resolution; label: string }[] = [
  { value: 'both', label: 'Two transactions: keep both' },
  { value: 'new', label: 'One transaction: use the new version' },
  { value: 'old', label: 'One transaction: keep what I have' },
]

function Conflicts({ conflicts, resolutions, onChange }: {
  conflicts: Conflict[]
  resolutions: Record<string, Resolution>
  onChange: (r: Record<string, Resolution>) => void
}) {
  const version = (v: Conflict['incoming']) => `${fullDate(v.postedOn)}, ${v.name ?? 'no name'}, ${formatCents(v.cents)}`
  return (
    <div className="conflicts">
      <p>
        The bank used the same ID for different transactions. It may have reused the ID or corrected the transaction, so
        you'll need to say which.
      </p>
      {conflicts.length > 1 && (
        <div className="actions">
          <span className="muted">For all {conflicts.length}:</span>
          {CHOICES.map((c) => (
            <button key={c.value} className="quiet" onClick={() => onChange(Object.fromEntries(conflicts.map((x) => [x.key, c.value])))}>
              {c.label}
            </button>
          ))}
        </div>
      )}
      {conflicts.map((c) => (
        <fieldset key={c.key}>
          <legend>
            <span><b>You have:</b> {version(c.existing)}</span>
            <span><b>This file has:</b> {version(c.incoming)}</span>
          </legend>
          {CHOICES.map((choice) => (
            <label key={choice.value}>
              <input
                type="radio" name={c.key} checked={resolutions[c.key] === choice.value}
                onChange={() => onChange({ ...resolutions, [c.key]: choice.value })}
              />
              {choice.label}
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  )
}
