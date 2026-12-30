#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { dataDir, DEMO_PORT, DEMO_PREFIX, HOST } from '../config.ts'
import { openExisting } from '../db/open.ts'

// Opens Pi with a local Ollama model that can use the tools in ../mcp.ts and nothing else.
const DEFAULT_MODEL = 'inkling-2-mini:26b-a5b-nvfp4'
const OLLAMA = 'http://127.0.0.1:11434'
// Its own profile, rewritten every time, so everyday Pi settings and cloud models stay out of it
const PROFILE = join(homedir(), '.pi', 'money')

/** The running demo's folder. Never falls back to the real data. */
async function demoDir(): Promise<string> {
  const running = await fetch(`http://${HOST}:${DEMO_PORT}/`).then(() => true, () => false)
  const started = (dir: string) => statSync(dir).birthtimeMs
  const [newest] = readdirSync(tmpdir())
    .filter((name) => name.startsWith(DEMO_PREFIX))
    .map((name) => join(tmpdir(), name))
    .sort((a, b) => started(b) - started(a))
  if (!running || !newest) throw new Error("The demo isn't running. Start it in another terminal with: npm run demo")
  return newest
}

/** What the model can do. Fails unless it runs on this computer and can use tools. */
async function capabilities(model: string): Promise<string[]> {
  const response = await fetch(`${OLLAMA}/api/show`, { method: 'POST', body: JSON.stringify({ model }) }).catch(() => {
    throw new Error("Ollama isn't running. Start it and try again.")
  })
  if (response.status === 404) throw new Error(`Ollama doesn't have ${model}. Get it with: ollama pull ${model}`)
  if (!response.ok) throw new Error(`Ollama couldn't look up ${model} (error ${response.status}).`)
  const info = (await response.json()) as { capabilities?: string[]; remote_host?: string; remote_model?: string }
  if (info.remote_host || info.remote_model || /[:-]cloud$/.test(model)) {
    throw new Error(`${model} runs in the cloud, so it would send your bank data there. Pick a local model.`)
  }
  if (!info.capabilities?.includes('tools')) throw new Error(`${model} can't use tools. Pick one that can.`)
  return info.capabilities
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'allow-changes': { type: 'boolean', default: false },
      demo: { type: 'boolean', default: false },
      model: { type: 'string', default: DEFAULT_MODEL },
    },
  })
  const { model, demo, 'allow-changes': allowChanges } = values
  const dir = demo ? await demoDir() : dataDir()
  openExisting(dir, { readonly: true }).close()
  const can = await capabilities(model)

  const save = (name: string, value: unknown) => writeFileSync(join(PROFILE, name), JSON.stringify(value, null, 2))
  mkdirSync(PROFILE, { recursive: true })
  save('settings.json', { defaultProvider: 'ollama', defaultModel: model })
  save('models.json', {
    providers: {
      ollama: {
        api: 'openai-completions',
        apiKey: 'ollama',
        baseUrl: `${OLLAMA}/v1`,
        models: [{ id: model, contextWindow: 32768, input: ['text'], reasoning: can.includes('thinking') }],
      },
    },
  })
  save('mcp.json', {
    mcpServers: {
      'hacksaw-hub-money': {
        command: process.execPath,
        args: [join(import.meta.dirname, 'mcp.ts'), ...(allowChanges ? ['--allow-changes'] : [])],
        env: { DATA_DIR: dir },
        exposure: 'direct',
      },
    },
  })

  if (demo) console.error('DEMO: using the made-up data from npm run demo.')
  console.error(allowChanges ? 'The model can make changes.' : 'Read-only. Add --allow-changes to let the model make changes.')
  const options = ['--no-context-files', '--no-approve', '--no-session', '--no-builtin-tools', '--tools', 'mcp__hacksaw_hub_money__*']
  const pi = spawnSync('pi', [...options, ...(positionals.length ? ['--', positionals.join(' ')] : [])], {
    stdio: 'inherit',
    env: { ...process.env, PI_CODING_AGENT_DIR: PROFILE, PI_OFFLINE: '1' },
  })
  if (pi.error) throw new Error("Couldn't start Pi. Check that the pi command is installed.")
  process.exitCode = pi.status ?? 1
} catch (e) {
  console.error((e as Error).message)
  process.exitCode = 1
}
