import { useCallback, useEffect, useRef, useState } from 'react'

export async function api<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const form = body instanceof FormData
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body && !form ? { 'content-type': 'application/json' } : undefined,
      body: form ? body : body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new Error("Can't reach the app. Is it still running in the terminal?")
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error ?? 'Something went wrong.')
  return data as T
}

/** Loads a path, keeping the previous result on screen while it reloads. */
export function useApi<T>(path: string) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({
    data: null, error: null, loading: true,
  })
  const latest = useRef(0)
  const reload = useCallback(async () => {
    const request = ++latest.current
    setState((s) => ({ ...s, loading: true }))
    try {
      const data = await api<T>('GET', path)
      if (request === latest.current) setState({ data, error: null, loading: false })
    } catch (e) {
      if (request === latest.current) setState((s) => ({ ...s, error: (e as Error).message, loading: false }))
    }
  }, [path])
  useEffect(() => {
    void reload()
    return () => void latest.current++
  }, [reload])
  return { ...state, reload }
}
