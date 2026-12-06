/**
 * Public read-only mirror page for one chat request.
 *
 * Reachable at <mount>/mirror/:id — the id is a 24-hex capability token,
 * so no login is needed, and the page exposes only what mirror-store.js recorded.
 */
import { Router } from 'express';
import path from 'node:path';
import { getMirror, subscribeMirror } from './mirror-store.js';

const router = Router();

const escapeHtml = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );

const seconds = (from, to) => Math.max(0, Math.round((to - from) / 1000));

const formatDuration = (sec) => {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return rem ? `${m}m ${rem}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM ? `${h}h ${remM}m` : `${h}h`;
};

const formatCompactNumber = (n) => {
  const num = Number(n || 0);
  if (!Number.isFinite(num) || num <= 0) return '0';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(num);
};

const prettyPayload = (raw) => {
  const str = String(raw ?? '').trim();
  if (!str) return '';
  if ((str.startsWith('{') && str.endsWith('}')) || (str.startsWith('[') && str.endsWith(']'))) {
    try {
      return JSON.stringify(JSON.parse(str), null, 2);
    } catch {
      return str;
    }
  }
  return str;
};

const signatureOf = (m) => {
  const events = m.events ?? [];
  let running = 0;
  let errors = 0;
  for (const e of events) {
    if (e.status === 'running') running += 1;
    else if (e.status === 'error') errors += 1;
  }
  const last = events.at(-1);
  return `${events.length}:${running}:${errors}:${last?.at ?? 0}:${last?.status ?? ''}:${m.meta?.phase ?? ''}:${m.meta?.usage?.totalTokens ?? 0}:${m.done ? 1 : 0}:${m.finishedAt ?? 0}`;
};

function phaseLabel(phase) {
  if (phase === 'planner') return 'Planner';
  if (phase === 'executor') return 'Executor';
  return '';
}

function metricsOf(mirror) {
  const events = mirror.events ?? [];
  const tools = events.filter((e) => e.kind === 'tool');
  const failed = tools.filter((e) => e.status === 'error').length;
  const abandoned = tools.filter((e) => e.status === 'abandoned').length;
  const thinking = events.filter((e) => e.kind === 'reasoning' || e.kind === 'thinking').length;
  const advice = events.filter((e) => e.kind === 'advice').length;
  const childSteps = events.filter((e) => e.child).length;
  const toolMs = tools.reduce((sum, e) => sum + (e.durationMs ?? 0), 0);
  const end = mirror.finishedAt ?? Date.now();
  const elapsed = Math.max(mirror.events?.length ? 1 : 0, Math.round((end - mirror.startedAt) / 1000));
  const last = events.at(-1);
  return {
    elapsed,
    tools: tools.length,
    failed,
    abandoned,
    thinking,
    advice,
    toolSeconds: Math.round(toolMs / 1000),
    steps: events.length,
    childSteps,
    usage: mirror.meta?.usage || null,
    waitingOn: !mirror.done && last?.status === 'running' ? last.tool : '',
  };
}

function statsHtml(mirror) {
  const m = metricsOf(mirror);
  const cell = (value, label, cls = '', liveAttr = '', titleAttr = '') =>
    `<div class="stat ${cls}"${titleAttr ? ` title="${escapeHtml(titleAttr)}"` : ''}><b${liveAttr}>${escapeHtml(String(value))}</b><span>${escapeHtml(label)}</span></div>`;
  const usage = m.usage;
  const usageTitle = usage
    ? `Input: ${usage.inputTokens ?? 0} · Cached: ${usage.cacheReadTokens ?? 0} · Thinking: ${usage.thinkingTokens ?? 0} · Output: ${usage.outputTokens ?? 0}`
    : '';
  return [
    cell(formatDuration(m.elapsed), 'elapsed', 'accent', ' data-live-elapsed="stat"'),
    cell(m.tools, 'tools'),
    m.failed ? cell(m.failed, 'failed', 'bad') : '',
    m.abandoned ? cell(m.abandoned, 'cut off', 'warn') : '',
    cell(m.thinking, 'thinking'),
    m.advice ? cell(m.advice, 'advisor', 'warn') : '',
    cell(formatDuration(m.toolSeconds), 'in tools'),
    m.childSteps ? cell(m.childSteps, 'by subagents', 'sub') : '',
    usage && usage.totalTokens > 0 ? cell(formatCompactNumber(usage.totalTokens), 'tokens', 'tok', '', usageTitle) : '',
  ].join('');
}

const ICONS = {
  search: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg>',
  globe: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c1.7 1.6 2.5 3.4 2.5 5.5S9.7 11.9 8 13.5M8 2.5C6.3 4.1 5.5 5.9 5.5 8s.8 3.9 2.5 5.5"/></svg>',
  terminal: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 5 3 3-3 3M8.5 11h4"/></svg>',
  file: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 2.5h5l3 3v8a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z"/><path d="M9.5 2.5v3h3"/></svg>',
  image: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3" width="11" height="10" rx="1.5"/><circle cx="5.8" cy="6.2" r="1"/><path d="m3.5 11.5 3.2-3.2 2.4 2.2 1.8-1.6 2.6 2.6"/></svg>',
  spark: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.2 9.4 6l3.8 1.4-3.8 1.4L8 12.6 6.6 8.8 2.8 7.4 6.6 6Z"/></svg>',
  plan: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5h10M3 8h6.5M3 11.5h4.5"/><path d="m11 10 1.5 1.5L14.5 9"/></svg>',
  subagent: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="4.5" height="4.5" rx="1"/><rect x="8.5" y="8.5" width="4.5" height="4.5" rx="1"/><path d="M7.5 5.2h3.2v3.3"/></svg>',
  advice: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5a4.5 4.5 0 0 0-2.5 8.2V12h5v-1.3A4.5 4.5 0 0 0 8 2.5Z"/><path d="M6.5 14h3"/></svg>',
  followup: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8a4.5 4.5 0 0 1 7.7-3.2L13 6.5"/><path d="M13 3.5v3h-3M12.5 8a4.5 4.5 0 0 1-7.7 3.2L3 9.5"/></svg>',
  wrench: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.4 2.8a3.2 3.2 0 0 0-3.9 4.2l-3.6 3.6a1.1 1.1 0 0 0 1.6 1.6l3.6-3.6a3.2 3.2 0 0 0 4.2-3.9l-1.9 1.9-1.5-.3-.3-1.5Z"/></svg>',
};

function iconForTool(toolName) {
  const t = String(toolName || '').toLowerCase();
  if (t.includes('search') || t.includes('grep') || t.includes('find') || t.includes('recall')) return ICONS.search;
  if (t.includes('fetch') || t.includes('url') || t.includes('website') || t.includes('browser')) return ICONS.globe;
  if (t.includes('bash') || t.includes('job') || t.includes('command')) return ICONS.terminal;
  if (t.includes('file') || t.includes('dir') || t.includes('slides') || t.includes('pdf')) return ICONS.file;
  if (t.includes('image') || t.includes('screenshot')) return ICONS.image;
  if (t.includes('subagent')) return ICONS.subagent;
  return ICONS.wrench;
}

function sizeBadge(text) {
  const len = String(text || '').length;
  if (!len) return '';
  const lines = String(text).split('\n').length;
  return lines > 1 ? `${lines} lines · ${formatCompactNumber(len)}c` : `${formatCompactNumber(len)} chars`;
}

function renderIoBlock(label, rawText, key) {
  if (!rawText) return '';
  const formatted = prettyPayload(rawText);
  return `<details class="io-detail" data-key="${escapeHtml(key)}">
    <summary>
      <span class="io-label">${escapeHtml(label)}</span>
      <span class="io-meta">${escapeHtml(sizeBadge(formatted))}</span>
    </summary>
    <div class="pre-wrap">
      <button type="button" class="copy-btn" data-copy="pre">Copy</button>
      <pre>${escapeHtml(formatted)}</pre>
    </div>
  </details>`;
}

function renderStep(event, index, startedAt) {
  const offset = seconds(startedAt, event.at);
  const phase = phaseLabel(event.phase);
  const phaseTag = phase ? `<span class="phase ${escapeHtml(event.phase)}">${phase}</span>` : '';

  if (event.kind === 'advice') {
    return `<li class="step advice" data-kind="advice"><span class="node">${ICONS.advice}</span>
      <div class="card">
        <div class="head"><span class="who">Advisor · ${escapeHtml(event.hint || 'note')}</span>${phaseTag}<span class="at">+${formatDuration(offset)}</span></div>
        <div class="trace">${escapeHtml(event.trace || '')}</div>
      </div></li>`;
  }

  if (event.kind === 'followup') {
    return `<li class="step followup" data-kind="followup"><span class="node">${ICONS.followup}</span>
      <div class="card">
        <div class="head"><span class="who">Follow-up after advice</span>${phaseTag}<span class="at">+${formatDuration(offset)}</span></div>
        <div class="trace">${escapeHtml(event.trace || '')}</div>
      </div></li>`;
  }

  if (event.kind === 'plan') {
    const took = event.durationMs == null ? '' : formatDuration(Math.max(1, Math.round(event.durationMs / 1000)));
    const traceHtml = event.trace
      ? `<details class="plan-detail" data-key="${index}-plan" open><summary><span class="io-label">Execution plan</span><span class="io-meta">${escapeHtml(sizeBadge(event.trace))}</span></summary><div class="trace">${escapeHtml(event.trace)}</div></details>`
      : '';
    return `<li class="step plan" data-kind="plan"><span class="node">${ICONS.plan}</span>
      <div class="card">
        <div class="head"><span class="who">Handoff</span>${phaseTag}<span class="hint">${escapeHtml(event.hint || 'Planner → Executor')}</span><span class="pill ok">${took ? `planned · ${took}` : 'planned'}</span><span class="at">+${formatDuration(offset)}</span></div>
        ${traceHtml}
      </div></li>`;
  }

  if (event.kind === 'reasoning' || event.kind === 'thinking') {
    const trace = event.trace ? escapeHtml(event.trace) : 'Thinking…';
    const who = event.child ? 'Subagent thinking' : 'Thinking';
    return `<li class="step reasoning" data-kind="reasoning"><span class="node">${ICONS.spark}</span>
      <div class="card">
        <div class="head"><span class="who">${who}</span>${phaseTag}<span class="at">+${formatDuration(offset)}</span></div>
        <div class="trace">${trace}</div>
      </div></li>`;
  }

  const isRunning = event.status === 'running';
  const liveSec = isRunning ? Math.max(0, seconds(event.at, Date.now())) : null;
  const took = isRunning
    ? formatDuration(liveSec)
    : event.durationMs == null
      ? ''
      : formatDuration(Math.max(1, Math.round(event.durationMs / 1000)));
  const hint = event.hint ? `<span class="hint">${escapeHtml(event.hint)}</span>` : '';
  const child = event.child ? '<span class="child">subagent</span>' : '';
  const request = renderIoBlock('Request', event.request, `${index}-req`);
  const response = renderIoBlock('Response', event.response, `${index}-res`);
  const detail = request || response ? `<div class="io">${request}${response}</div>` : '';
  const durAttr = isRunning ? ` data-running-since="${event.at}"` : '';

  return `<li class="step tool ${escapeHtml(event.status)}" data-kind="tool" data-status="${escapeHtml(event.status)}">
    <span class="node">${iconForTool(event.tool)}</span>
    <div class="card">
      <div class="head">
        ${child}${phaseTag}<code>${escapeHtml(event.tool)}</code>${hint}
        <span class="pill ${escapeHtml(event.status)}">${escapeHtml(event.status)}${took ? ` · <span class="dur"${durAttr}>${took}</span>` : ''}</span>
        <span class="at">+${formatDuration(offset)}</span>
      </div>
      ${detail}
    </div>
  </li>`;
}

function activeRowText(mirror) {
  const events = mirror.events ?? [];
  const runningTool = [...events].reverse().find((e) => e.kind === 'tool' && e.status === 'running');
  if (runningTool) return `Running ${runningTool.tool}…`;
  if (mirror.meta?.phase === 'planner') return 'Planning approach…';
  if (mirror.meta?.phase === 'executor') {
    return mirror.meta?.executor ? `Executing with ${mirror.meta.executor}…` : 'Executing plan…';
  }
  return 'Still working';
}

function filterToolbarHtml(mirror) {
  const events = mirror.events ?? [];
  const tools = events.filter((e) => e.kind === 'tool');
  const thinking = events.filter((e) => e.kind === 'reasoning' || e.kind === 'thinking');
  const errors = tools.filter((e) => e.status === 'error');
  const hasIo = events.some((e) => e.request || e.response || (e.kind === 'plan' && e.trace));
  return `<div class="filters" role="tablist" aria-label="Filter steps">
      <button type="button" class="filter-btn active" data-filter="all" aria-selected="true">All <span class="cnt">${events.length}</span></button>
      <button type="button" class="filter-btn" data-filter="tool" aria-selected="false">Tools <span class="cnt">${tools.length}</span></button>
      <button type="button" class="filter-btn" data-filter="reasoning" aria-selected="false">Thinking <span class="cnt">${thinking.length}</span></button>
      ${errors.length ? `<button type="button" class="filter-btn err" data-filter="error" aria-selected="false">Errors <span class="cnt">${errors.length}</span></button>` : ''}
    </div>
    <button type="button" class="toolbar-action" id="toggle-io"${hasIo ? '' : ' hidden'}>Expand all</button>`;
}

function renderResultHtml(mirror) {
  if (!mirror.done) return '';
  if (mirror.answer) {
    return `<section class="result-card">
      <div class="result-head">
        <h2>Result</h2>
        <button type="button" class="copy-btn" id="copy-answer" data-copy="answer">Copy</button>
      </div>
      <div class="answer" id="answer-body">${escapeHtml(mirror.answer)}</div>
    </section>`;
  }
  return `<section class="result-card empty">
    <div class="result-head"><h2>No reply</h2></div>
    <p class="answer muted">The turn ended without producing an answer, so nothing was sent to the chat.</p>
  </section>`;
}

function renderPage(mirror, base = '') {
  const end = mirror.finishedAt ?? Date.now();
  const elapsed = Math.max(mirror.events.length ? 1 : 0, seconds(mirror.startedAt, end));
  const rows = mirror.events.map((ev, idx) => renderStep(ev, idx, mirror.startedAt)).join('');
  const stateCls = mirror.done ? (mirror.error ? 'stopped' : 'finished') : 'live';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#090c10">
<meta name="color-scheme" content="dark">
<meta name="robots" content="noindex, nofollow">
${mirror.done ? '' : '<meta name="mirror-live" content="1">'}
<title>${mirror.done ? (mirror.error ? 'Request stopped' : 'Request finished') : 'Working on your request'} · Progress</title>
<style>
  :root {
    color-scheme: dark;
    --bg: #090c10;
    --surface: #0e1319;
    --card: #121922;
    --card-elev: #17202b;
    --edge: rgba(148, 163, 184, 0.14);
    --edge-strong: rgba(148, 163, 184, 0.24);
    --text: #edf2f7;
    --muted: #94a3b8;
    --dim: #64748b;
    --blue: #3b82f6;
    --green: #22c55e;
    --red: #ef4444;
    --amber: #f59e0b;
    --violet: #a855f7;
    --cyan: #06b6d4;
    --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  }
  * { box-sizing: border-box; }
  html {
    height: 100%;
    -webkit-tap-highlight-color: transparent;
    -webkit-text-size-adjust: 100%;
    overscroll-behavior: none;
  }
  body {
    margin: 0;
    height: 100%;
    background: var(--bg);
    color: var(--text);
    font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  button, a, summary, [role="button"] {
    touch-action: manipulation;
    user-select: none;
    -webkit-user-select: none;
  }
  main {
    height: 100dvh;
    display: flex;
    flex-direction: column;
    width: min(58rem, 100%);
    margin: 0 auto;
    background: var(--bg);
  }
  header {
    flex: none;
    padding: calc(.75rem + env(safe-area-inset-top, 0px)) 1.1rem .7rem;
    background: rgba(14, 19, 25, 0.92);
    border-bottom: 1px solid var(--edge);
    backdrop-filter: blur(10px);
  }
  header.collapsed { padding-bottom: .6rem; }
  header.collapsed .header-body { display: none; }
  .header-bar {
    display: flex;
    align-items: center;
    gap: .55rem;
    min-width: 0;
  }
  .state-dot {
    width: .5rem;
    height: .5rem;
    border-radius: 50%;
    flex: none;
    background: var(--blue);
  }
  .state-dot.live { background: var(--blue); animation: pulse 1.2s ease-in-out infinite; }
  .state-dot.finished { background: var(--green); }
  .state-dot.stopped { background: var(--red); }
  .reconn {
    font-size: .72rem;
    font-weight: 500;
    padding: .12rem .48rem;
    border-radius: 999px;
    border: 1px solid rgba(245, 158, 11, .35);
    background: rgba(245, 158, 11, .12);
    color: #fcd34d;
    white-space: nowrap;
  }
  .reconn[hidden] { display: none; }
  .collapsed-elapsed {
    display: none;
    font-size: .78rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--muted);
    background: var(--card);
    border: 1px solid var(--edge);
    border-radius: 999px;
    padding: .14rem .5rem;
    white-space: nowrap;
  }
  header.collapsed .collapsed-elapsed { display: inline-flex; }
  .header-toggle {
    flex: none;
    width: 1.85rem;
    height: 1.85rem;
    display: grid;
    place-items: center;
    border-radius: .45rem;
    border: 1px solid var(--edge);
    background: var(--card);
    color: var(--muted);
    cursor: pointer;
    padding: 0;
    transition: transform 140ms var(--ease-out), background-color 140ms ease, border-color 140ms ease, color 140ms ease;
  }
  .header-toggle svg {
    width: .95rem;
    height: .95rem;
    transition: transform 180ms var(--ease-out);
  }
  header.collapsed .header-toggle svg { transform: rotate(180deg); }
  .header-body { margin-top: .5rem; }
  .copy-btn, .filter-btn, .toolbar-action, .prompt-toggle {
    font: inherit;
    font-size: .76rem;
    font-weight: 500;
    color: var(--muted);
    background: var(--card);
    border: 1px solid var(--edge);
    border-radius: .45rem;
    padding: .24rem .55rem;
    cursor: pointer;
    transition: transform 140ms var(--ease-out), background-color 140ms ease, border-color 140ms ease, color 140ms ease;
  }
  .header-toggle:active, .copy-btn:active, .filter-btn:active, .toolbar-action:active, .prompt-toggle:active, #jump:active {
    transform: scale(0.97);
  }
  .copy-btn.copied { color: #86efac; border-color: rgba(34,197,94,.38); background: rgba(34,197,94,.12); }
  h1 {
    margin: 0;
    flex: 1;
    min-width: 0;
    font-size: 1.04rem;
    font-weight: 650;
    letter-spacing: -.015em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .prompt-box {
    background: var(--surface);
    border: 1px solid var(--edge);
    border-radius: .55rem;
    padding: .45rem .65rem;
  }
  .q {
    margin: 0;
    color: #cbd5e1;
    font-size: .88rem;
    line-height: 1.45;
    overflow: hidden;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    word-break: break-word;
  }
  .q.expanded { display: block; -webkit-line-clamp: unset; white-space: pre-wrap; }
  .prompt-toggle { margin-top: .35rem; padding: .14rem .45rem; font-size: .72rem; }
  .prompt-toggle[hidden] { display: none; }
  .stats { display: flex; flex-wrap: wrap; gap: .38rem; margin: .6rem 0 0; }
  .stat {
    display: inline-flex;
    align-items: baseline;
    gap: .32rem;
    padding: .2rem .55rem;
    border: 1px solid var(--edge);
    border-radius: 999px;
    background: var(--surface);
  }
  .stat b { font-size: .88rem; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--text); }
  .stat span { color: var(--dim); font-size: .68rem; text-transform: uppercase; letter-spacing: .04em; }
  .stat.accent b { color: #93c5fd; }
  .stat.bad b { color: #f87171; }
  .stat.warn b { color: #fbbf24; }
  .stat.sub b { color: #d8b4fe; }
  .stat.tok b { color: #67e8f9; }
  .toolbar {
    display: flex;
    align-items: center;
    gap: .5rem;
    margin-top: .6rem;
    padding-top: .55rem;
    border-top: 1px solid var(--edge);
  }
  .filters {
    display: flex;
    align-items: center;
    gap: .35rem;
    overflow-x: auto;
    scrollbar-width: none;
    flex: 1;
    min-width: 0;
  }
  .filters::-webkit-scrollbar { display: none; }
  .filter-btn {
    display: inline-flex;
    align-items: center;
    gap: .3rem;
    border-radius: 999px;
    white-space: nowrap;
    padding: .22rem .6rem;
  }
  .filter-btn .cnt {
    font-variant-numeric: tabular-nums;
    font-size: .7rem;
    color: var(--dim);
    background: rgba(148,163,184,.1);
    padding: .02rem .34rem;
    border-radius: 999px;
  }
  .filter-btn.active {
    background: rgba(59,130,246,.16);
    border-color: rgba(59,130,246,.42);
    color: #dbeafe;
  }
  .filter-btn.active .cnt { color: #bfdbfe; background: rgba(59,130,246,.22); }
  .filter-btn.err.active { background: rgba(239,68,68,.16); border-color: rgba(239,68,68,.42); color: #fecaca; }
  .toolbar-action { white-space: nowrap; flex: none; }
  .toolbar-action[hidden] { display: none; }

  .scroll {
    flex: 1 1 auto;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: .85rem 1.1rem 2rem;
    scrollbar-gutter: stable;
  }
  .scroll:focus-visible { outline: 2px solid var(--blue); outline-offset: -2px; }
  ol.timeline {
    position: relative;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  ol.timeline::before {
    content: "";
    position: absolute;
    left: .88rem;
    top: .9rem;
    bottom: .9rem;
    width: 1px;
    background: var(--edge);
    pointer-events: none;
  }
  .step {
    position: relative;
    display: flex;
    align-items: flex-start;
    gap: .7rem;
    padding: .35rem 0;
    font-size: .92rem;
  }
  .step[hidden] { display: none; }
  .node {
    position: relative;
    z-index: 1;
    width: 1.78rem;
    height: 1.78rem;
    margin-top: .18rem;
    border-radius: 50%;
    border: 1px solid var(--edge-strong);
    background: var(--card);
    color: var(--blue);
    display: grid;
    place-items: center;
    flex: none;
  }
  .node svg { width: .88rem; height: .88rem; }
  .step.ok .node { color: var(--green); border-color: rgba(34,197,94,.32); background: rgba(34,197,94,.08); }
  .step.error .node { color: var(--red); border-color: rgba(239,68,68,.38); background: rgba(239,68,68,.1); }
  .step.abandoned .node { color: var(--dim); border-color: var(--edge); }
  .step.running .node { color: var(--blue); border-color: rgba(59,130,246,.45); background: rgba(59,130,246,.12); animation: pulse 1.15s ease-in-out infinite; }
  .step.reasoning .node { color: var(--violet); border-color: rgba(168,85,247,.36); background: rgba(168,85,247,.1); }
  .step.plan .node { color: var(--amber); border-color: rgba(245,158,11,.42); background: rgba(245,158,11,.12); }
  .step.advice .node { color: var(--amber); border-color: rgba(245,158,11,.4); background: rgba(245,158,11,.1); }
  .step.followup .node { color: var(--cyan); border-color: rgba(6,182,212,.4); background: rgba(6,182,212,.1); }

  .card {
    flex: 1;
    min-width: 0;
    background: var(--surface);
    border: 1px solid var(--edge);
    border-radius: .65rem;
    padding: .55rem .75rem;
  }
  .step.plan .card { border-color: rgba(245,158,11,.28); background: rgba(245,158,11,.05); }
  .step.advice .card { border-color: rgba(245,158,11,.28); }
  .step.followup .card { border-color: rgba(6,182,212,.28); }
  .step.error .card { border-color: rgba(239,68,68,.28); }

  .head { display: flex; align-items: center; gap: .42rem; flex-wrap: wrap; }
  .who { color: #cbd5e1; font-size: .86rem; font-weight: 550; }
  .head .at { margin-left: auto; }
  .at { color: var(--dim); font-size: .78rem; font-variant-numeric: tabular-nums; }
  code {
    font: .83em/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    background: var(--card-elev);
    border: 1px solid var(--edge);
    border-radius: .35rem;
    padding: .08rem .38rem;
    color: #e2e8f0;
  }
  .hint { color: var(--muted); font-size: .84rem; word-break: break-word; }
  .child {
    font-size: .66rem;
    text-transform: uppercase;
    letter-spacing: .05em;
    color: #d8b4fe;
    border: 1px solid rgba(168,85,247,.36);
    background: rgba(168,85,247,.12);
    border-radius: .3rem;
    padding: .04rem .34rem;
    font-weight: 600;
  }
  .phase {
    font-size: .66rem;
    text-transform: uppercase;
    letter-spacing: .05em;
    border-radius: .3rem;
    padding: .04rem .34rem;
    font-weight: 600;
    border: 1px solid var(--edge);
    color: var(--muted);
    background: var(--card);
  }
  .phase.planner { color: #fcd34d; border-color: rgba(245,158,11,.34); background: rgba(245,158,11,.1); }
  .phase.executor { color: #93c5fd; border-color: rgba(59,130,246,.34); background: rgba(59,130,246,.1); }
  .pill {
    font-size: .72rem;
    font-variant-numeric: tabular-nums;
    padding: .06rem .42rem;
    border-radius: 999px;
    border: 1px solid var(--edge);
    background: var(--card);
    color: var(--muted);
  }
  .pill.ok { color: #86efac; border-color: rgba(34,197,94,.28); background: rgba(34,197,94,.08); }
  .pill.error { color: #fca5a5; border-color: rgba(239,68,68,.35); background: rgba(239,68,68,.1); }
  .pill.running { color: #93c5fd; border-color: rgba(59,130,246,.35); background: rgba(59,130,246,.1); }
  .pill.abandoned { color: var(--dim); }

  .trace {
    margin: .45rem 0 0;
    padding: .55rem .7rem;
    border-left: 2px solid rgba(168,85,247,.45);
    background: var(--bg);
    border-radius: 0 .4rem .4rem 0;
    color: #cbd5e1;
    font-size: .85rem;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .step.plan .trace { border-left-color: var(--amber); color: #fde68a; }
  .step.advice .trace { border-left-color: var(--amber); color: #fde68a; }
  .step.followup .trace { border-left-color: var(--cyan); color: #a5f3fc; }

  .io { margin-top: .45rem; display: flex; flex-direction: column; gap: .32rem; }
  details.io-detail, details.plan-detail {
    border: 1px solid var(--edge);
    border-radius: .45rem;
    background: var(--bg);
    overflow: hidden;
  }
  details.plan-detail { margin-top: .45rem; }
  details summary {
    display: flex;
    align-items: center;
    gap: .45rem;
    padding: .34rem .6rem;
    cursor: pointer;
    list-style: none;
    color: var(--muted);
    font-size: .78rem;
    transition: background-color 140ms ease;
  }
  details summary::-webkit-details-marker { display: none; }
  details summary::before {
    content: "▸";
    font-size: .72rem;
    color: var(--dim);
    transition: transform 160ms var(--ease-out);
  }
  details[open] summary::before { transform: rotate(90deg); }
  .io-label { font-weight: 550; color: #cbd5e1; }
  .io-meta { margin-left: auto; font-size: .72rem; color: var(--dim); font-variant-numeric: tabular-nums; }
  .pre-wrap { position: relative; border-top: 1px solid var(--edge); }
  .pre-wrap .copy-btn { position: absolute; top: .4rem; right: .45rem; z-index: 2; padding: .16rem .42rem; font-size: .7rem; }
  pre {
    margin: 0;
    padding: .6rem .7rem;
    padding-right: 3.4rem;
    overflow-x: auto;
    font: .77rem/1.48 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    white-space: pre-wrap;
    word-break: break-word;
    color: #cbd5e1;
    max-height: 22rem;
  }

  .active-row .card { display: flex; align-items: center; gap: .6rem; border-style: dashed; border-color: rgba(59,130,246,.32); }
  .active-row .label { flex: 1; color: #bfdbfe; font-size: .88rem; }

  .result-card {
    margin-top: 1.25rem;
    border: 1px solid var(--edge-strong);
    border-radius: .75rem;
    background: var(--surface);
    overflow: hidden;
  }
  .result-card.empty { border-color: var(--edge); }
  .result-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: .65rem .9rem;
    border-bottom: 1px solid var(--edge);
    background: var(--card);
  }
  .result-head h2 { margin: 0; font-size: .95rem; font-weight: 650; }
  .answer {
    margin: 0;
    padding: .9rem 1rem;
    font-size: .94rem;
    line-height: 1.58;
    white-space: pre-wrap;
    word-break: break-word;
    color: var(--text);
  }
  .answer.muted { color: var(--muted); }
  .answer a { color: #60a5fa; text-decoration: underline; text-underline-offset: 2px; }
  .answer .code-block {
    margin: .55rem 0;
    padding: .65rem .8rem;
    border: 1px solid var(--edge);
    border-radius: .5rem;
    background: var(--bg);
    overflow-x: auto;
    white-space: pre;
    font: .8rem/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }

  footer {
    flex: none;
    padding: .55rem 1.1rem calc(.55rem + env(safe-area-inset-bottom, 0px));
    border-top: 1px solid var(--edge);
    background: var(--surface);
    color: var(--dim);
    font-size: .76rem;
    display: flex;
    gap: .65rem;
    align-items: center;
    flex-wrap: wrap;
  }
  footer .spacer { flex: 1; }
  footer a { color: var(--muted); text-decoration: none; }

  #jump {
    position: fixed;
    right: max(1rem, env(safe-area-inset-right, 0px));
    bottom: calc(3.9rem + env(safe-area-inset-bottom, 0px));
    width: 2.65rem;
    height: 2.65rem;
    border-radius: 50%;
    border: 1px solid var(--edge-strong);
    background: var(--card-elev);
    color: var(--text);
    font-size: 1.05rem;
    cursor: pointer;
    display: grid;
    place-items: center;
    box-shadow: 0 8px 24px rgba(0,0,0,.5);
    opacity: 1;
    transform: translateY(0) scale(1);
    transition: opacity 180ms var(--ease-out), transform 180ms var(--ease-out), background-color 140ms ease;
    z-index: 10;
  }
  #jump[hidden] {
    display: grid;
    opacity: 0;
    pointer-events: none;
    transform: translateY(8px) scale(0.95);
  }
  @media (hover: hover) and (pointer: fine) {
    .header-toggle:hover, .copy-btn:hover, .filter-btn:hover, .toolbar-action:hover, .prompt-toggle:hover {
      background: var(--card-elev);
      border-color: var(--edge-strong);
      color: var(--text);
    }
    details summary:hover { background: rgba(148,163,184,.06); }
    footer a:hover { color: var(--text); text-decoration: underline; }
    #jump:hover { background: #1e293b; transform: translateY(-1px) scale(1); }
  }
  @keyframes pulse { 50% { opacity: .35; } }
  @media (prefers-reduced-motion: reduce) {
    .step.running .node, .state-dot.live { animation: none; }
    * { transition-duration: 0.01ms !important; }
  }
</style>
</head>
<body>
<main data-mirror-id="${escapeHtml(mirror.id)}" data-mirror-started="${mirror.startedAt}" data-mirror-done="${mirror.done ? '1' : '0'}">
  <header id="header" class="${stateCls}">
    <div class="header-bar">
      <span class="state-dot ${stateCls}" id="state-dot" aria-hidden="true"></span>
      <h1 id="title">${mirror.done ? (mirror.error ? 'Request stopped' : 'Request finished') : 'Working on your request'}</h1>
      <span class="reconn" id="conn" hidden>Reconnecting…</span>
      <span class="collapsed-elapsed" data-live-elapsed="collapsed">${formatDuration(elapsed)}</span>
      <button type="button" class="header-toggle" id="header-toggle" aria-expanded="true" aria-controls="header-body" aria-label="Collapse header" title="Collapse header"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 10 4-4 4 4"/></svg></button>
    </div>
    <div class="header-body" id="header-body">
      <div class="prompt-box">
        <p class="q" id="question">${escapeHtml(mirror.question)}</p>
        <button type="button" class="prompt-toggle" id="prompt-toggle" hidden>Show full prompt</button>
      </div>
      <div class="stats" id="stats">${statsHtml(mirror)}</div>
      <div class="toolbar" id="toolbar">${filterToolbarHtml(mirror)}</div>
    </div>
  </header>

  <div class="scroll" id="scroll" tabindex="0">
    <ol class="timeline" id="steps">${rows}${mirror.done ? '' : `<li class="step running active-row" data-kind="active"><span class="node">${ICONS.spark}</span><div class="card"><span class="label" id="active-label">${escapeHtml(activeRowText(mirror))}</span><span class="at" data-live-elapsed="row">${formatDuration(elapsed)}</span></div></li>`}</ol>
    <div id="result">${renderResultHtml(mirror)}</div>
  </div>

  <footer>
    <span id="status">${mirror.done ? `Finished in ${formatDuration(elapsed)}.` : `Started ${formatDuration(elapsed)} ago.`}</span>
    <span class="spacer"></span>
    <span>Read-only · expires in 6 hours</span>
    <a href="${escapeHtml(base)}/mirror/${escapeHtml(mirror.id)}/json" target="_blank" rel="noopener noreferrer">JSON</a>
  </footer>

  <button id="jump" type="button" title="Jump to latest" aria-label="Jump to latest" hidden>↓</button>
</main>
<script src="${base}/mirror-client.js" defer></script>
</body>
</html>`;
}

router.get('/mirror-client.js', (_req, res) => {
  res.type('application/javascript').set('Cache-Control', 'no-store, max-age=0');
  res.sendFile(path.join(import.meta.dirname, '..', 'public', 'mirror-client.js'));
});

router.get('/mirror/:id', async (req, res) => {
  const mirror = await getMirror(req.params.id);
  if (!mirror) return res.status(404).type('html').send('<p>This progress link has expired or does not exist.</p>');
  res.type('html').set('Cache-Control', 'no-store, max-age=0').send(renderPage(mirror, req.baseUrl));
});

router.get('/mirror/:id/stream', async (req, res) => {
  const mirror = await getMirror(req.params.id);
  if (!mirror) return res.status(404).end();

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const send = (payload) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  send(mirror);
  if (mirror.done) return res.end();

  let signature = signatureOf(mirror);

  const push = (snapshot) => {
    const next = signatureOf(snapshot);
    if (next === signature) return false;
    signature = next;
    send(snapshot);
    return true;
  };

  const unsubscribe = subscribeMirror(mirror.id, (snapshot) => {
    const finished = push(snapshot) && snapshot.done;
    if (finished) {
      clearInterval(poll);
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    }
  });

  const poll = setInterval(async () => {
    const snapshot = await getMirror(mirror.id).catch(() => null);
    if (!snapshot) return;
    const sent = push(snapshot);
    if (sent && snapshot.done) {
      clearInterval(poll);
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    }
  }, 1000);
  poll.unref?.();

  const heartbeat = setInterval(() => res.write(': ping\n\n'), 15_000);
  heartbeat.unref?.();

  req.on('close', () => {
    clearInterval(heartbeat);
    clearInterval(poll);
    unsubscribe();
  });
});

router.get('/mirror/:id/json', async (req, res) => {
  const mirror = await getMirror(req.params.id);
  if (!mirror) return res.status(404).json({ error: 'expired or unknown' });
  res.json(mirror);
});

export default router;
