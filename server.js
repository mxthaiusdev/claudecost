#!/usr/bin/env node
const express = require('express');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

const app = express();
const PORT = 3000;
const CLAUDE_DIR = path.join(os.homedir(), '.claude', 'projects');
const DATA_FILE = path.join(os.homedir(), '.claude', 'claudecost-groups.json');

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Parse a single JSONL session file → token totals + metadata
function parseSession(filePath) {
  let input = 0, output = 0, cacheWrite = 0, cacheRead = 0, msgs = 0;
  let firstTs = null, lastTs = null;
  try {
    const lines = fs.readFileSync(filePath, 'utf8').split('\n');
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        const ts = obj.timestamp;
        if (ts) {
          if (!firstTs || ts < firstTs) firstTs = ts;
          if (!lastTs || ts > lastTs) lastTs = ts;
        }
        const u = obj.usage || (obj.message && obj.message.usage) || {};
        if (u.input_tokens || u.output_tokens) {
          msgs++;
          input += u.input_tokens || 0;
          output += u.output_tokens || 0;
          cacheWrite += u.cache_creation_input_tokens || 0;
          cacheRead += u.cache_read_input_tokens || 0;
        }
      } catch {}
    }
  } catch {}
  const cost = input / 1e6 * 5 + output / 1e6 * 25 + cacheWrite / 1e6 * 6.25 + cacheRead / 1e6 * 0.5;
  return { input, output, cacheWrite, cacheRead, msgs, cost, firstTs, lastTs };
}

// Derive a human-readable suggested name from a project folder name
function suggestName(folderName) {
  return folderName
    .replace(/^-Users-[^-]+-/, '')
    .replace(/--claude-worktrees-.+$/, '')
    .replace(/-/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase())
    .trim() || folderName;
}

// Scan all sessions
app.get('/api/sessions', (req, res) => {
  const sessions = [];
  if (!fs.existsSync(CLAUDE_DIR)) return res.json([]);
  const projectDirs = fs.readdirSync(CLAUDE_DIR).filter(d => {
    const full = path.join(CLAUDE_DIR, d);
    return fs.statSync(full).isDirectory() && d !== 'memory';
  });
  for (const dir of projectDirs) {
    const dirPath = path.join(CLAUDE_DIR, dir);
    const files = fs.readdirSync(dirPath).filter(f => f.endsWith('.jsonl'));
    for (const file of files) {
      const data = parseSession(path.join(dirPath, file));
      if (data.msgs === 0) continue;
      sessions.push({
        id: `${dir}__${file.replace('.jsonl', '')}`,
        projectDir: dir,
        sessionFile: file.replace('.jsonl', ''),
        suggestedName: suggestName(dir),
        ...data,
      });
    }
  }
  sessions.sort((a, b) => (b.lastTs || '').localeCompare(a.lastTs || ''));
  res.json(sessions);
});

// Load saved groups
app.get('/api/groups', (req, res) => {
  try {
    if (fs.existsSync(DATA_FILE)) return res.json(JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')));
  } catch {}
  res.json([]);
});

// Save groups
app.post('/api/groups', (req, res) => {
  fs.writeFileSync(DATA_FILE, JSON.stringify(req.body, null, 2));
  res.json({ ok: true });
});

// Generate report HTML for a group
app.post('/api/report', (req, res) => {
  const { name, sessions } = req.body;
  if (!sessions || !sessions.length) return res.status(400).json({ error: 'No sessions' });

  let totalIn = 0, totalOut = 0, totalCw = 0, totalCr = 0, totalMsgs = 0;
  let firstTs = null, lastTs = null;
  const sessionRows = sessions.map(s => {
    totalIn += s.input; totalOut += s.output; totalCw += s.cacheWrite; totalCr += s.cacheRead; totalMsgs += s.msgs;
    if (!firstTs || (s.firstTs && s.firstTs < firstTs)) firstTs = s.firstTs;
    if (!lastTs || (s.lastTs && s.lastTs > lastTs)) lastTs = s.lastTs;
    return s;
  });

  const totalCost = totalIn / 1e6 * 5 + totalOut / 1e6 * 25 + totalCw / 1e6 * 6.25 + totalCr / 1e6 * 0.5;
  const inputCost = totalIn / 1e6 * 5;
  const outputCost = totalOut / 1e6 * 25;
  const cwCost = totalCw / 1e6 * 6.25;
  const crCost = totalCr / 1e6 * 0.5;

  const fmt = n => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtTok = n => n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(0) + 'K' : String(n);
  const fmtDate = ts => ts ? new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

  const maxOut = Math.max(...sessionRows.map(s => s.output));
  const maxCw = Math.max(...sessionRows.map(s => s.cacheWrite));
  const maxCr = Math.max(...sessionRows.map(s => s.cacheRead));
  const maxIn = Math.max(...sessionRows.map(s => s.input));

  // Suggested quote range based on total exchanges across all sessions
  const quoteRange = totalMsgs < 500
    ? { label: 'Small project', low: '£500', high: '£1,500', note: 'Landing page, small feature, quick turnaround' }
    : totalMsgs < 2000
    ? { label: 'Medium project', low: '£1,500', high: '£4,000', note: 'Full site, booking system, multi-page app' }
    : totalMsgs < 6000
    ? { label: 'Large project', low: '£4,000', high: '£10,000', note: 'Complex app, significant custom functionality' }
    : { label: 'Enterprise project', low: '£10,000', high: '£25,000+', note: 'Multi-month, high complexity, multiple systems' };

  const sessionHtml = sessionRows.map((s, i) => `
    <div class="session">
      <div class="session-header">
        <div>
          <div class="session-id">Session ${i + 1} — ${s.sessionFile.slice(0, 8)}</div>
          <div class="session-date">${fmtDate(s.firstTs)}${s.lastTs !== s.firstTs ? ' – ' + fmtDate(s.lastTs) : ''} · ${s.msgs.toLocaleString()} exchanges</div>
        </div>
        <div class="session-cost">${fmt(s.cost)}</div>
      </div>
      <div class="session-bars">
        <div class="bar-row"><div class="bar-label">Input</div><div class="bar-track"><div class="bar-fill" style="width:${Math.max(1, Math.round(s.input / maxIn * 100))}%;background:#378add"></div></div><div class="bar-val">${fmtTok(s.input)} tok</div><div class="bar-cost">${fmt(s.input / 1e6 * 5)}</div></div>
        <div class="bar-row"><div class="bar-label">Output</div><div class="bar-track"><div class="bar-fill" style="width:${Math.max(1, Math.round(s.output / maxOut * 100))}%;background:#1d9e75"></div></div><div class="bar-val">${fmtTok(s.output)} tok</div><div class="bar-cost">${fmt(s.output / 1e6 * 25)}</div></div>
        <div class="bar-row"><div class="bar-label">Cache write</div><div class="bar-track"><div class="bar-fill" style="width:${Math.max(1, Math.round(s.cacheWrite / maxCw * 100))}%;background:#ba7517"></div></div><div class="bar-val">${fmtTok(s.cacheWrite)} tok</div><div class="bar-cost">${fmt(s.cacheWrite / 1e6 * 6.25)}</div></div>
        <div class="bar-row"><div class="bar-label">Cache read</div><div class="bar-track"><div class="bar-fill" style="width:${Math.max(1, Math.round(s.cacheRead / maxCr * 100))}%;background:#533ab7"></div></div><div class="bar-val">${fmtTok(s.cacheRead)} tok</div><div class="bar-cost">${fmt(s.cacheRead / 1e6 * 0.5)}</div></div>
      </div>
    </div>`).join('');

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AI Development Cost Report — ${name}</title>
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f5f5f3;color:#1a1a18;padding:2.5rem 1.5rem}
.page{max-width:780px;margin:0 auto;display:flex;flex-direction:column;gap:24px}
.header{background:#fff;border-radius:16px;border:0.5px solid #e0dfd8;padding:2rem}
.header-top{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:1.5rem}
.project-tag{font-size:11px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:#888780}
.project-name{font-size:22px;font-weight:500;color:#1a1a18;margin-top:4px}
.badge{background:#eaf3de;color:#3b6d11;font-size:11px;font-weight:500;padding:4px 10px;border-radius:20px;white-space:nowrap;margin-top:6px}
.meta-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:1px;background:#e0dfd8;border-radius:10px;overflow:hidden;border:0.5px solid #e0dfd8}
.meta-cell{background:#f5f5f3;padding:14px 16px}
.meta-label{font-size:11px;color:#888780;margin-bottom:4px}
.meta-value{font-size:14px;font-weight:500;color:#1a1a18}
.total-card{background:#1a1a18;border-radius:16px;padding:2rem;color:#f1efe8;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.total-label{font-size:13px;color:#888780;margin-bottom:6px}
.total-amount{font-size:48px;font-weight:500;letter-spacing:-1px;font-variant-numeric:tabular-nums}
.total-note{font-size:12px;color:#5f5e5a;margin-top:8px}
.total-breakdown{display:flex;flex-direction:column;gap:8px;text-align:right}
.tb-row{font-size:13px;display:flex;justify-content:flex-end;gap:16px}
.tb-label{color:#5f5e5a}.tb-val{color:#d3d1c7;font-variant-numeric:tabular-nums;min-width:70px;text-align:right}
.quote-card{background:#fff;border-radius:16px;border:1.5px solid #1a1a18;padding:1.5rem 2rem;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.quote-tag{font-size:11px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:#888780;margin-bottom:4px}
.quote-label{font-size:15px;font-weight:500;color:#1a1a18;margin-bottom:4px}
.quote-note{font-size:12px;color:#888780}
.quote-range{font-size:28px;font-weight:500;color:#1a1a18;letter-spacing:-0.5px;white-space:nowrap}
.section-title{font-size:12px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:#888780;padding:0 .25rem}
.sessions{display:flex;flex-direction:column;gap:10px}
.session{background:#fff;border-radius:12px;border:0.5px solid #e0dfd8;padding:1.25rem 1.5rem}
.session-header{display:flex;align-items:baseline;justify-content:space-between;margin-bottom:14px;flex-wrap:wrap;gap:8px}
.session-id{font-size:13px;font-weight:500;color:#1a1a18}
.session-date{font-size:12px;color:#888780}
.session-cost{font-size:18px;font-weight:500;color:#1a1a18;font-variant-numeric:tabular-nums}
.session-bars{display:flex;flex-direction:column;gap:7px}
.bar-row{display:flex;align-items:center;gap:10px}
.bar-label{font-size:11px;color:#888780;width:80px;flex-shrink:0}
.bar-track{flex:1;height:4px;background:#f1efe8;border-radius:4px;overflow:hidden}
.bar-fill{height:100%;border-radius:4px}
.bar-val{font-size:11px;color:#5f5e5a;width:90px;text-align:right;font-variant-numeric:tabular-nums;flex-shrink:0}
.bar-cost{font-size:11px;color:#888780;width:60px;text-align:right;font-variant-numeric:tabular-nums;flex-shrink:0}
.rates-card{background:#fff;border-radius:12px;border:0.5px solid #e0dfd8;padding:1.25rem 1.5rem}
.rates-title{font-size:13px;font-weight:500;color:#1a1a18;margin-bottom:12px}
.rates-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px}
.rate-item{display:flex;flex-direction:column;gap:2px}
.rate-name{font-size:11px;color:#888780}
.rate-price{font-size:13px;color:#1a1a18;font-variant-numeric:tabular-nums}
.verify-card{background:#eaf3de;border-radius:12px;border:0.5px solid #c0dd97;padding:1.25rem 1.5rem}
.verify-title{font-size:13px;font-weight:500;color:#3b6d11;margin-bottom:6px}
.verify-body{font-size:12px;color:#639922;line-height:1.6}
.verify-body code{background:rgba(99,153,34,.15);padding:1px 5px;border-radius:4px;font-family:monospace;font-size:11px}
.footer{text-align:center;font-size:11px;color:#b4b2a9;padding-bottom:1rem}
@media print{body{background:#fff;padding:1rem}.total-card{background:#1a1a18!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body>
<div class="page">
  <div class="header">
    <div class="header-top">
      <div>
        <div class="project-tag">AI Development Cost Report</div>
        <div class="project-name">${name}</div>
      </div>
      <div class="badge">Verified from session logs</div>
    </div>
    <div class="meta-grid">
      <div class="meta-cell"><div class="meta-label">Project started</div><div class="meta-value">${fmtDate(firstTs)}</div></div>
      <div class="meta-cell"><div class="meta-label">Last session</div><div class="meta-value">${fmtDate(lastTs)}</div></div>
      <div class="meta-cell"><div class="meta-label">Sessions</div><div class="meta-value">${sessionRows.length}</div></div>
      <div class="meta-cell"><div class="meta-label">AI exchanges</div><div class="meta-value">${totalMsgs.toLocaleString()}</div></div>
      <div class="meta-cell"><div class="meta-label">Model</div><div class="meta-value">Claude Opus 4.8</div></div>
    </div>
  </div>
  <div class="total-card">
    <div>
      <div class="total-label">Total AI usage cost</div>
      <div class="total-amount">${fmt(totalCost)}</div>
      <div class="total-note">Calculated from raw session transcript logs · Anthropic pricing June 2026</div>
    </div>
    <div class="total-breakdown">
      <div class="tb-row"><span class="tb-label">Input</span><span class="tb-val">${fmt(inputCost)}</span></div>
      <div class="tb-row"><span class="tb-label">Output</span><span class="tb-val">${fmt(outputCost)}</span></div>
      <div class="tb-row"><span class="tb-label">Cache write</span><span class="tb-val">${fmt(cwCost)}</span></div>
      <div class="tb-row"><span class="tb-label">Cache read</span><span class="tb-val">${fmt(crCost)}</span></div>
    </div>
  </div>
  <div class="quote-card">
    <div class="quote-left">
      <div class="quote-tag">Suggested quote range</div>
      <div class="quote-label">${quoteRange.label}</div>
      <div class="quote-note">${quoteRange.note}</div>
    </div>
    <div class="quote-range">${quoteRange.low} – ${quoteRange.high}</div>
  </div>
  <div class="section-title">Sessions</div>
  <div class="sessions">${sessionHtml}</div>
  <div class="section-title">Pricing reference</div>
  <div class="rates-card">
    <div class="rates-title">Claude Opus 4.8 — Anthropic API rates (June 2026)</div>
    <div class="rates-grid">
      <div class="rate-item"><div class="rate-name">Input tokens</div><div class="rate-price">$5.00 / 1M tokens</div></div>
      <div class="rate-item"><div class="rate-name">Output tokens</div><div class="rate-price">$25.00 / 1M tokens</div></div>
      <div class="rate-item"><div class="rate-name">Cache write (5 min)</div><div class="rate-price">$6.25 / 1M tokens</div></div>
      <div class="rate-item"><div class="rate-name">Cache read</div><div class="rate-price">$0.50 / 1M tokens</div></div>
    </div>
  </div>
  <div class="verify-card">
    <div class="verify-title">How to verify this independently</div>
    <div class="verify-body">
      These figures are extracted directly from Claude Code session transcript files stored at
      <code>~/.claude/projects/</code> on the developer's machine. Each line is a raw JSON object
      from the Anthropic API response, including exact <code>usage.input_tokens</code>,
      <code>usage.output_tokens</code>, <code>cache_creation_input_tokens</code>, and
      <code>cache_read_input_tokens</code> fields. Cross-check against the Anthropic Console
      usage dashboard at console.anthropic.com for the same date range to confirm totals.
    </div>
  </div>
  <div class="footer">Generated ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })} · Source: Claude Code session logs · claudecost</div>
</div>
</body></html>`;

  res.json({ html });
});

app.listen(PORT, () => {
  console.log(`\n  claudecost running → http://localhost:${PORT}\n`);
  try {
    const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
    execSync(`${cmd} http://localhost:${PORT}`);
  } catch {}
});
