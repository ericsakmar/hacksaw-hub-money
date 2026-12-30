import { type ReactNode } from 'react'
import type { AccountSummary } from '../shared/api.ts'
import { ago, localDate, shortDate } from './format.ts'

export function Notice({ kind = 'warning', children }: { kind?: 'warning' | 'error' | 'success'; children: ReactNode }) {
  const label = { warning: 'Check this', error: 'Problem', success: 'Done' }[kind]
  return (
    <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <strong>{label}</strong>
      <div>{children}</div>
    </div>
  )
}

export function Flag({ children }: { children: ReactNode }) {
  return (
    <span className="flag">
      <span className="mark" aria-hidden="true">!</span> {children}
    </span>
  )
}

/** The two dates that matter: when the balance was true, and when I last updated it. */
export function Freshness({ account }: { account: AccountSummary }) {
  const verb = account.updateMethod === 'import' ? 'Imported' : 'Entered'
  if (!account.balanceAsOf) {
    return (
      <span className="freshness">
        <Flag>{account.updatedAt ? 'No balance in the imported files' : 'No balance yet'}</Flag>
      </span>
    )
  }
  return (
    <span className="freshness">
      <span>
        Balance as of <b title={ago(account.balanceAsOf)}>{shortDate(account.balanceAsOf)}</b>
      </span>
      {account.updatedAt && (
        <span title={new Date(account.updatedAt).toLocaleString()}>
          {verb} {ago(localDate(account.updatedAt))}
        </span>
      )}
      {account.stale && <Flag>Needs an update</Flag>}
    </span>
  )
}

export function UpdateLink({ account }: { account: AccountSummary }) {
  if (!account.updateUrl) return null
  return (
    <a href={account.updateUrl} target="_blank" rel="noopener noreferrer" className="external">
      Open {account.institution ?? 'site'} <span aria-hidden="true">↗</span>
    </a>
  )
}

export function Load({ error, children }: { error: string | null; children?: ReactNode }) {
  return error ? <Notice kind="error">{error}</Notice> : <p className="muted">{children ?? 'Loading…'}</p>
}
