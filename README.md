# Hacksaw Hub Money

Tracks the combined value of my accounts, on my own computer. It has no bank connections and makes no outside requests.

## Set up

Needs [Node](https://nodejs.org) 24 or newer.

```
npm ci
npm run build
npm start
```

Then open http://localhost:4823. To look around with made-up data first, run `npm run demo`.

After getting a newer version of the code, run the same three commands again. The database updates itself on start.

## My data

Everything is in one SQLite file, `~/.hacksaw-hub-money/money.db`, never in this folder. Imported bank files aren't kept, so hold on to them yourself if you want them. Set `DATA_DIR` to use another place.

`npm run backup` saves a copy inside that folder, and `npm run backup /some/folder` saves it somewhere else. Copying `money.db` yourself works too, as long as the app is closed.

To restore, or to move to another computer, put the copy in an empty `~/.hacksaw-hub-money` and name it `money.db`.

Other SQLite tools can read the file. Amounts are in cents, and debts are negative. Open it read-only, or use a copy.

## Use it with a local model

A model running on this computer can look things up here and help name merchants and pick categories. It uses MCP, the usual way to give a model tools. Start the app once first, so there's a database. After that, the app doesn't need to be open.

**Use a model that runs on this computer.** With a cloud model, the names and amounts it looks up go to the company that runs it.

### Pi and Ollama

With Ollama running:

```sh
npm run chat
```

Then ask something, such as "Which unnamed merchants are probably the same?" It's read-only unless you start it with `npm run chat -- --allow-changes`.

To try it on made-up data first, run `npm run demo`, import its sample files, then run this in a second terminal:

```sh
npm run chat -- --demo --allow-changes
```

It opens Pi with these tools and nothing else, such as a shell, and doesn't save the chat. It keeps its own Pi profile in `~/.pi/money`, so your usual Pi settings stay as they are. That profile is rewritten every time, so there's nothing to redo if you move this folder or update Node.

It uses `inkling-2-mini:26b-a5b-nvfp4`. To use another local model, add `--model <name>`, or change `DEFAULT_MODEL` in `src/server/cli/chat.ts`. It won't start with one of Ollama's cloud models.

To start it from any folder, add this to `~/.zshrc` with your own path. Then `money` and `money --allow-changes` both work:

```sh
alias money=~/Dev/personal/hacksaw-hub-money/src/server/cli/chat.ts
```

### LM Studio and other chat apps

Run `npm run mcp`. It prints what to add to the app's `mcp.json`. In LM Studio (0.3.17 or newer), that's under Program > Install > Edit mcp.json.

### Let it make changes

It's read-only until you add `--allow-changes`:

- **Pi:** `npm run chat -- --allow-changes`, for that chat only.
- **Other apps:** use what `npm run mcp -- --allow-changes` prints. Switch back when you're done.

Then it can add categories, name and link merchants, and categorize transactions. It can't delete anything or change a category you picked, and it backs up the database before its first change each time. If the app is open, refresh the page to see what changed.

After a big import, this order works well: agree on a list of categories, name and categorize the merchants, then deal with what's left.

The model is told to ask before it changes anything, but nothing forces it to.

### Good to know

- The model doesn't know today's date, so name the month you mean.
- Name merchants before asking for totals. A search for "coffee" misses a shop the bank calls `CRNR CFE`.
- If you use another chat app and you move this folder or update Node, run `npm run mcp` again, because its settings include both locations.

## Venmo

Venmo only exports CSV. Download one month's statement at a time and drop it on the account's page. Keep the name Venmo gives it, such as `VenmoStatement_December_2026.csv`: the file doesn't say which month it covers, so the name has to.

A payment that a bank or card paid for shows up twice, as the money coming in and the payment going out, because it never touched the Venmo balance. Put the "Transfer from" half, and the matching Venmo line in the bank's account, in the Transfer category so it isn't counted twice.

## When a bank file doesn't import

`npm run inspect <file>` prints the file's structure with the values masked. Share only what's below the "Safe to share" line.
