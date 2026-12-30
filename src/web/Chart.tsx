import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { daysBetween } from '../core/dates.ts'
import { formatCents } from '../core/money.ts'
import type { HistoryResponse } from '../shared/api.ts'
import { fullDate, monthDate, shortDate, signed } from './format.ts'

type Day = HistoryResponse['days'][number]

const compact = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1,
})

/** Runs of estimated days, to shade. */
function estimatedRuns(days: Day[]): { from: string; to: string }[] {
  const runs: { from: string; to: string }[] = []
  days.forEach((d, i) => {
    if (!d.estimated) return
    if (days[i - 1]?.estimated) runs.at(-1)!.to = d.date
    else runs.push({ from: d.date, to: d.date })
  })
  return runs
}

export function HistoryChart({ history }: { history: HistoryResponse }) {
  const { days, events } = history
  const runs = estimatedRuns(days)
  const totalOn = new Map(days.map((d) => [d.date, d.cents]))
  const long = daysBetween(history.from, history.to) > 300
  const changes = days.filter((d, i) => d.cents !== null && d.cents !== days[i - 1]?.cents).reverse()

  return (
    <figure className="chart">
      <div role="img" aria-label={`Combined total from ${fullDate(history.from)} to ${fullDate(history.to)}`}>
        <ResponsiveContainer width="100%" height={280}>
          <LineChart data={days} margin={{ top: 12, right: 24, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--grid)" />
            <XAxis
              dataKey="date" tickFormatter={long ? monthDate : shortDate} minTickGap={48} tickLine={false}
              axisLine={{ stroke: 'var(--axis)' }} tick={{ fill: 'var(--ink-2)', fontSize: 12 }}
            />
            <YAxis
              width={64} domain={['auto', 'auto']} tickFormatter={(v: number) => compact.format(v / 100)}
              tickLine={false} axisLine={false} tick={{ fill: 'var(--ink-2)', fontSize: 12 }}
            />
            {runs.map((r) => (
              <ReferenceArea key={r.from} x1={r.from} x2={r.to} fill="var(--ink-2)" fillOpacity={0.12} />
            ))}
            <Tooltip
              isAnimationActive={false} cursor={{ stroke: 'var(--axis)' }}
              content={({ active, payload }) => {
                const day = payload?.[0]?.payload as Day | undefined
                if (!active || !day || day.cents === null) return null
                return (
                  <div className="tooltip">
                    <strong>{formatCents(day.cents)}</strong>
                    <span>
                      {fullDate(day.date)}
                      {day.estimated && ' (estimated)'}
                    </span>
                    {events.filter((e) => e.date === day.date).map((e) => (
                      <span key={e.accountId}>{eventText(e)}</span>
                    ))}
                  </div>
                )
              }}
            />
            <Line
              dataKey="cents" type="linear" stroke="var(--series)" strokeWidth={2} strokeLinejoin="round"
              dot={false} isAnimationActive={false}
              activeDot={{ r: 4, fill: 'var(--series)', stroke: 'var(--surface)', strokeWidth: 2 }}
            />
            {events.map((e) => {
              const y = totalOn.get(e.date)
              if (y === null || y === undefined) return null
              return (
                <ReferenceDot
                  key={`${e.type}${e.accountId}`} x={e.date} y={y} r={5}
                  fill="var(--surface)" stroke="var(--series)" strokeWidth={2}
                />
              )
            })}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption>
        {events.length > 0 && (
          <ul className="events">
            {events.map((e) => (
              <li key={`${e.type}${e.accountId}`}>
                <span className="ring" aria-hidden="true" /> {shortDate(e.date)}: {eventText(e)}
              </li>
            ))}
          </ul>
        )}
        {runs.length > 0 && (
          <p className="muted">
            <span className="swatch" aria-hidden="true" /> Shaded days are estimated because some transactions are missing.
          </p>
        )}
        <details>
          <summary>Show as a table</summary>
          <div className="scroll">
            <table>
              <thead>
                <tr><th>Date the total changed</th><th className="num">Total</th></tr>
              </thead>
              <tbody>
                {changes.map((d) => (
                  <tr key={d.date}>
                    <td>{fullDate(d.date)}{d.estimated && ' (estimated)'}</td>
                    <td className="num">{formatCents(d.cents!)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </figcaption>
    </figure>
  )
}

const eventText = (e: HistoryResponse['events'][number]) =>
  e.type === 'start' ? `${e.name} starts counting (${signed(e.cents)})` : `${e.name} closed (was ${formatCents(e.cents)})`
