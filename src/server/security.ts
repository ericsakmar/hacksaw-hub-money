import type { MiddlewareHandler } from 'hono'

/**
 * Any website open in the browser can try to reach a local server.
 * Checking Host stops DNS rebinding; checking Origin stops cross-site changes.
 */
export function localOnly(ports: number[]): MiddlewareHandler {
  const hosts = new Set(ports.flatMap((p) => [`localhost:${p}`, `127.0.0.1:${p}`]))
  const origins = new Set([...hosts].map((h) => `http://${h}`))

  return async (c, next) => {
    if (!hosts.has(c.req.header('host') ?? '')) {
      return c.json({ error: 'Unknown host.' }, 403)
    }
    const changes = c.req.method !== 'GET' && c.req.method !== 'HEAD'
    if (changes && !origins.has(c.req.header('origin') ?? '')) {
      return c.json({ error: 'Changes must come from the app itself.' }, 403)
    }
    await next()
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
        "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    )
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
  }
}
