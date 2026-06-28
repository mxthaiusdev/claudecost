# claudecost

Scan your Claude Code session logs, group sessions into named projects, and export verified AI cost reports — with suggested quote ranges for client billing.

![claudecost app](screenshot.png)

## What it does

Claude Code stores a JSONL transcript for every conversation in `~/.claude/projects/`. claudecost reads those files directly, calculates the exact token cost at current Anthropic API rates, and gives you a clean UI to group sessions by client project.

- **Auto-discovers** every session across all your Claude Code projects
- **Group sessions** — one project can span many session folders; drag them together
- **Verified costs** — pulled from raw API response data, not estimates
- **Export reports** — client-ready HTML (print to PDF) with per-session breakdown, pricing reference, and suggested quote range
- **Persists groupings** — saved to `~/.claude/claudecost-groups.json`

## Install

```bash
git clone https://github.com/mxthaiusdev/claudecost
cd claudecost
npm install
npm start
```

Opens in your browser automatically at `http://localhost:3000`.

## How to use

1. **Left panel** — every session sorted by date. Shows name, exchange count, and cost.
2. **Click sessions** to select them (multi-select supported).
3. **Create a project** on the right, then hit **Add selected**.
4. **Export report** downloads a client-ready HTML file — open in browser and print to PDF.

## Pricing used

Based on Claude Opus 4.8 Anthropic API rates (June 2026):

| Component | Rate |
|---|---|
| Input | $5.00 / 1M tokens |
| Output | $25.00 / 1M tokens |
| Cache write (5 min) | $6.25 / 1M tokens |
| Cache read | $0.50 / 1M tokens |

## A note on billing clients

If you use a Claude Max subscription ($200/month flat), you don't pay per token — so you shouldn't pass API costs through directly. The reports show **equivalent API value** (what it would have cost on pay-per-use), which is useful for:

- Justifying your rates to clients
- Showing the scale and complexity of work done
- Your own records of project size

The **suggested quote range** on each report is based on total session exchanges — a rough proxy for project complexity.

| Exchanges | Project size | Quote range |
|---|---|---|
| < 500 | Small | £500 – £1,500 |
| 500 – 2,000 | Medium | £1,500 – £4,000 |
| 2,000 – 6,000 | Large | £4,000 – £10,000 |
| 6,000+ | Enterprise | £10,000 – £25,000+ |

## Requirements

- Node.js 16+
- Claude Code installed (sessions at `~/.claude/projects/`)
