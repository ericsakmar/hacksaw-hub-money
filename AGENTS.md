# Hacksaw Hub Money

A local-only web app that tracks the combined value of one person's accounts. `PLAN.md` is the spec: read it before changing behavior, and keep it current.

## Rules that don't bend

1. **Local only.** The server listens on `127.0.0.1`. No analytics, CDN assets, remote fonts or other outbound requests.
2. **Real data stays out of the repo.** The database lives in `DATA_DIR` (default `~/.hacksaw-hub-money`). Tests use the made-up files in `fixtures/` only.
3. **Never read `DATA_DIR` or a real bank file** (QFX or Venmo CSV), directly or through the app. If a real file breaks the parser, ask for the output of `npm run inspect`, which is masked.
   That includes the MCP server: never connect it to yourself or any other cloud model, except with a temporary `DATA_DIR`.
4. **Always set `DATA_DIR` to a temporary folder when you run the app or its scripts**, e.g. `DATA_DIR="$(mktemp -d)" npm run dev`. The default is the owner's real data.
5. **Bank data is never edited.** Merchants and categories sit beside it. After changing either, `applyMerchants` in `src/server/merchants.ts` works out the rest.
6. **The owner's choices win.** Nothing automated overwrites a value marked `manual`.
7. **Money is integer cents.** Parse amounts from strings with `src/core/money.ts`, never through floats. Debts are negative, so net worth is a plain sum.

## Commands

| Command | Does |
|---|---|
| `npm run dev` | Server and Vite with reload, at http://localhost:4824 |
| `npm run build && npm start` | One process, at http://localhost:4823 |
| `npm run demo` | The app on made-up, throwaway data, at http://localhost:4825, with sample files in `demo/` |
| `npm test` | Vitest |
| `npm run typecheck` | TypeScript |
| `npm run inspect <file>` | Masked structure of a QFX or Venmo file |
| `npm run backup [folder]` | Consistent copy of the database |
| `npm run chat` | Opens Pi with a local Ollama model and the MCP tools. `-- --demo` uses the running demo's data |
| `npm run mcp` | Prints the settings that connect another chat app |

## Conventions

- `src/core` is pure functions with no I/O. Put logic there and test it there.
- `src/shared` holds the Zod schemas and types used by both the server and the web app.
- Node runs the `.ts` files directly: use `.ts` in import paths, and no enums, namespaces or parameter properties.
- The web app looks like a terminal: one monospace font at one size, square corners, colors only from the variables at the top of `style.css`.
- Every page works from the keyboard. Give rows and controls the `data-` attributes described in `Keys.tsx`, and add new keys to its help list.
- Never edit a migration that has shipped. Add the next number.
- Error messages from the parser must not contain values from the file, because `inspect` prints them.
- Tools for a model live in `src/server/mcp.ts`. They enforce the rules themselves, never delete, and only change things through `each`, which backs up first.
- Dates are `YYYY-MM-DD` strings. Do date math with `src/core/dates.ts`.
