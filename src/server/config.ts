import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export const HOST = '127.0.0.1'

/** The demo's port, and how its throwaway folder's name starts. */
export const DEMO_PORT = 4825
export const DEMO_PREFIX = 'hacksaw-hub-money-demo-'

export function dataDir(): string {
  return resolve(process.env.DATA_DIR || join(homedir(), '.hacksaw-hub-money'))
}

export function port(): number {
  return Number(process.env.PORT || 4823)
}

/** Ports the browser may use to reach us: our own, plus Vite's in development. */
export function allowedPorts(): number[] {
  const dev = Number(process.env.DEV_WEB_PORT)
  return dev ? [port(), dev] : [port()]
}
