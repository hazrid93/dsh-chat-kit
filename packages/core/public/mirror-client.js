(function () {
  var main = document.querySelector('main');
  if (!main) return;
  var startedAt = Number(main.getAttribute('data-mirror-started'));
  var isDone = main.getAttribute('data-mirror-done') === '1';
  var finishedAt = null;

  var steps = document.getElementById('steps');
  var result = document.getElementById('result');
  var stats = document.getElementById('stats');
  var toolbar = document.getElementById('toolbar');
  var statusEl = document.getElementById('status');
  var title = document.getElementById('title');
  var header = document.getElementById('header');
  var headerToggle = document.getElementById('header-toggle');
  var stateDot = document.getElementById('state-dot');
  var connEl = document.getElementById('conn');
  var questionEl = document.getElementById('question');
  var promptToggle = document.getElementById('prompt-toggle');
  var scroll = document.getElementById('scroll');
  var jump = document.getElementById('jump');

  var STICK_PX = 28;
  var following = true;
  var ready = false;
  var jumping = false;
  var currentFilter = 'all';
  var latestSnapshot = null;

  function atBottom() {
    return scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= STICK_PX;
  }

  function updateJump() {
    var overflowing = scroll.scrollHeight > scroll.clientHeight + STICK_PX;
    jump.hidden = following || !overflowing;
  }

  function toBottom(smooth) {
    following = true;
    jumping = Boolean(smooth);
    updateJump();
    var top = scroll.scrollHeight;
    if (smooth && scroll.scrollTo) scroll.scrollTo({ top: top, behavior: 'smooth' });
    else scroll.scrollTop = top;
    if (jumping) {
      setTimeout(function () { jumping = false; updateJump(); }, 700);
    }
  }

  scroll.addEventListener('scroll', function () {
    if (!ready) return;
    var bottom = atBottom();
    if (jumping) {
      if (bottom) jumping = false;
      updateJump();
      return;
    }
    if (bottom && !following) following = true;
    else if (!bottom && following) following = false;
    updateJump();
  }, { passive: true });

  jump.addEventListener('click', function () { toBottom(true); });

  function checkPromptOverflow() {
    if (!questionEl || !promptToggle) return;
    var text = (questionEl.textContent || '').trim();
    if (!text) {
      promptToggle.hidden = true;
      return;
    }
    var clipped = questionEl.scrollHeight > questionEl.clientHeight + 2 || text.length > 140;
    if (clipped || questionEl.classList.contains('expanded')) {
      promptToggle.hidden = false;
      promptToggle.textContent = questionEl.classList.contains('expanded') ? 'Collapse prompt' : 'Show full prompt';
    } else {
      promptToggle.hidden = true;
    }
  }

  if (promptToggle) {
    promptToggle.addEventListener('click', function () {
      questionEl.classList.toggle('expanded');
      checkPromptOverflow();
    });
  }

  function flashCopied(btn, original) {
    if (!btn) return;
    var prev = original || btn.textContent;
    btn.classList.add('copied');
    btn.textContent = 'Copied';
    setTimeout(function () {
      btn.classList.remove('copied');
      btn.textContent = prev;
    }, 1500);
  }

  function copyText(text, btn) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        flashCopied(btn);
      }).catch(function () {
        fallbackCopy(text, btn);
      });
    } else {
      fallbackCopy(text, btn);
    }
  }

  function fallbackCopy(text, btn) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); flashCopied(btn); } catch (_) {}
    document.body.removeChild(ta);
  }

  if (header && headerToggle) {
    headerToggle.addEventListener('click', function () {
      var collapsed = header.classList.toggle('collapsed');
      headerToggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      var label = collapsed ? 'Expand header' : 'Collapse header';
      headerToggle.setAttribute('aria-label', label);
      headerToggle.setAttribute('title', label);
      updateJump();
    });
  }

  var open = new Set();
  function rememberOpen() {
    open.clear();
    steps.querySelectorAll('details[open]').forEach(function (d) {
      var k = d.getAttribute('data-key');
      if (k) open.add(k);
    });
  }
  function restoreOpen() {
    steps.querySelectorAll('details').forEach(function (d) {
      var k = d.getAttribute('data-key');
      if (k && open.has(k)) d.open = true;
    });
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function secs(at) { return Math.max(0, Math.round((at - startedAt) / 1000)); }

  function formatDuration(sec) {
    var s = Math.max(0, Math.round(sec));
    if (s < 60) return s + 's';
    var m = Math.floor(s / 60);
    var rem = s % 60;
    if (m < 60) return rem ? (m + 'm ' + rem + 's') : (m + 'm');
    var h = Math.floor(m / 60);
    var remM = m % 60;
    return remM ? (h + 'h ' + remM + 'm') : (h + 'h');
  }

  function formatCompactNumber(n) {
    var num = Number(n || 0);
    if (!isFinite(num) || num <= 0) return '0';
    if (num >= 1000000) return (num / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
    if (num >= 1000) return (num / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(num);
  }

  function prettyPayload(raw) {
    var str = String(raw == null ? '' : raw).trim();
    if (!str) return '';
    var ch = str.charAt(0);
    if (ch === '{' || ch === '[') {
      try { return JSON.stringify(JSON.parse(str), null, 2); } catch (_) { return str; }
    }
    return str;
  }

  function sizeBadge(text) {
    var len = String(text || '').length;
    if (!len) return '';
    var lines = String(text).split('\n').length;
    return lines > 1 ? (lines + ' lines \u00b7 ' + formatCompactNumber(len) + 'c') : (formatCompactNumber(len) + ' chars');
  }

  var ICONS = {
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
    wrench: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.4 2.8a3.2 3.2 0 0 0-3.9 4.2l-3.6 3.6a1.1 1.1 0 0 0 1.6 1.6l3.6-3.6a3.2 3.2 0 0 0 4.2-3.9l-1.9 1.9-1.5-.3-.3-1.5Z"/></svg>'
  };

  function iconForTool(toolName) {
    var t = String(toolName || '').toLowerCase();
    if (t.indexOf('search') !== -1 || t.indexOf('grep') !== -1 || t.indexOf('find') !== -1 || t.indexOf('recall') !== -1) return ICONS.search;
    if (t.indexOf('fetch') !== -1 || t.indexOf('url') !== -1 || t.indexOf('website') !== -1 || t.indexOf('browser') !== -1) return ICONS.globe;
    if (t.indexOf('bash') !== -1 || t.indexOf('job') !== -1 || t.indexOf('command') !== -1) return ICONS.terminal;
    if (t.indexOf('file') !== -1 || t.indexOf('dir') !== -1 || t.indexOf('slides') !== -1 || t.indexOf('pdf') !== -1) return ICONS.file;
    if (t.indexOf('image') !== -1 || t.indexOf('screenshot') !== -1) return ICONS.image;
    if (t.indexOf('subagent') !== -1) return ICONS.subagent;
    return ICONS.wrench;
  }

  function phaseBadge(phase) {
    if (phase === 'planner') return '<span class="phase planner">Planner</span>';
    if (phase === 'executor') return '<span class="phase executor">Executor</span>';
    return '';
  }

  function renderIoBlock(label, rawText, key) {
    if (!rawText) return '';
    var formatted = prettyPayload(rawText);
    return '<details class="io-detail" data-key="' + esc(key) + '">' +
      '<summary><span class="io-label">' + esc(label) + '</span><span class="io-meta">' + esc(sizeBadge(formatted)) + '</span></summary>' +
      '<div class="pre-wrap"><button type="button" class="copy-btn" data-copy="pre">Copy</button><pre>' + esc(formatted) + '</pre></div>' +
      '</details>';
  }

  function row(event, index) {
    var at = formatDuration(secs(event.at));
    var pTag = phaseBadge(event.phase);

    if (event.kind === 'advice') {
      return '<li class="step advice" data-kind="advice"><span class="node">' + ICONS.advice + '</span><div class="card">' +
        '<div class="head"><span class="who">Advisor &middot; ' + esc(event.hint || 'note') + '</span>' + pTag + '<span class="at">+' + at + '</span></div>' +
        '<div class="trace">' + esc(event.trace || '') + '</div></div></li>';
    }
    if (event.kind === 'followup') {
      return '<li class="step followup" data-kind="followup"><span class="node">' + ICONS.followup + '</span><div class="card">' +
        '<div class="head"><span class="who">Follow-up after advice</span>' + pTag + '<span class="at">+' + at + '</span></div>' +
        '<div class="trace">' + esc(event.trace || '') + '</div></div></li>';
    }
    if (event.kind === 'plan') {
      var pTook = event.durationMs == null ? '' : formatDuration(Math.max(1, Math.round(event.durationMs / 1000)));
      var planBody = event.trace
        ? '<details class="plan-detail" data-key="' + index + '-plan" open><summary><span class="io-label">Execution plan</span><span class="io-meta">' + esc(sizeBadge(event.trace)) + '</span></summary><div class="trace">' + esc(event.trace) + '</div></details>'
        : '';
      return '<li class="step plan" data-kind="plan"><span class="node">' + ICONS.plan + '</span><div class="card">' +
        '<div class="head"><span class="who">Handoff</span>' + pTag + '<span class="hint">' + esc(event.hint || 'Planner \u2192 Executor') + '</span>' +
        '<span class="pill ok">' + (pTook ? ('planned \u00b7 ' + pTook) : 'planned') + '</span><span class="at">+' + at + '</span></div>' +
        planBody + '</div></li>';
    }
    if (event.kind === 'reasoning' || event.kind === 'thinking') {
      var who = event.child ? 'Subagent thinking' : 'Thinking';
      return '<li class="step reasoning" data-kind="reasoning"><span class="node">' + ICONS.spark + '</span><div class="card">' +
        '<div class="head"><span class="who">' + who + '</span>' + pTag + '<span class="at">+' + at + '</span></div>' +
        '<div class="trace">' + esc(event.trace || 'Thinking\u2026') + '</div></div></li>';
    }

    var isRunning = event.status === 'running';
    var took = isRunning
      ? formatDuration(secs(event.at))
      : (event.durationMs == null ? '' : formatDuration(Math.max(1, Math.round(event.durationMs / 1000))));
    var hint = event.hint ? '<span class="hint">' + esc(event.hint) + '</span>' : '';
    var child = event.child ? '<span class="child">subagent</span>' : '';
    var reqBlock = renderIoBlock('Request', event.request, index + '-req');
    var resBlock = renderIoBlock('Response', event.response, index + '-res');
    var io = reqBlock + resBlock;
    var durAttr = isRunning ? (' data-running-since="' + event.at + '"') : '';
    return '<li class="step tool ' + esc(event.status) + '" data-kind="tool" data-status="' + esc(event.status) + '"><span class="node">' + iconForTool(event.tool) + '</span><div class="card">' +
      '<div class="head">' + child + pTag + '<code>' + esc(event.tool) + '</code>' + hint +
      '<span class="pill ' + esc(event.status) + '">' + esc(event.status) + (took ? ' &middot; <span class="dur"' + durAttr + '>' + took + '</span>' : '') + '</span>' +
      '<span class="at">+' + at + '</span></div>' +
      (io ? '<div class="io">' + io + '</div>' : '') + '</div></li>';
  }

  function statsHtml(snap) {
    var events = snap.events || [];
    var tools = events.filter(function (e) { return e.kind === 'tool'; });
    var failed = tools.filter(function (e) { return e.status === 'error'; }).length;
    var abandoned = tools.filter(function (e) { return e.status === 'abandoned'; }).length;
    var thinking = events.filter(function (e) { return e.kind === 'reasoning' || e.kind === 'thinking'; }).length;
    var advice = events.filter(function (e) { return e.kind === 'advice'; }).length;
    var childSteps = events.filter(function (e) { return e.child; }).length;
    var toolMs = tools.reduce(function (sum, e) { return sum + (e.durationMs || 0); }, 0);
    var elapsed = Math.max(events.length ? 1 : 0, Math.round(((snap.finishedAt || Date.now()) - startedAt) / 1000));
    var usage = snap.meta && snap.meta.usage ? snap.meta.usage : null;
    var usageTitle = usage
      ? ('Input: ' + (usage.inputTokens || 0) + ' \u00b7 Cached: ' + (usage.cacheReadTokens || 0) + ' \u00b7 Thinking: ' + (usage.thinkingTokens || 0) + ' \u00b7 Output: ' + (usage.outputTokens || 0))
      : '';
    var cell = function (value, label, cls, liveAttr, titleAttr) {
      return '<div class="stat ' + (cls || '') + '"' + (titleAttr ? ' title="' + esc(titleAttr) + '"' : '') + '>' +
        '<b' + (liveAttr || '') + '>' + esc(value) + '</b><span>' + esc(label) + '</span></div>';
    };
    return [
      cell(formatDuration(elapsed), 'elapsed', 'accent', ' data-live-elapsed="stat"'),
      cell(tools.length, 'tools'),
      failed ? cell(failed, 'failed', 'bad') : '',
      abandoned ? cell(abandoned, 'cut off', 'warn') : '',
      cell(thinking, 'thinking'),
      advice ? cell(advice, 'advisor', 'warn') : '',
      cell(formatDuration(Math.round(toolMs / 1000)), 'in tools'),
      childSteps ? cell(childSteps, 'by subagents', 'sub') : '',
      (usage && usage.totalTokens > 0) ? cell(formatCompactNumber(usage.totalTokens), 'tokens', 'tok', '', usageTitle) : '',
    ].join('');
  }

  function toolbarHtml(snap) {
    var events = snap.events || [];
    var tools = events.filter(function (e) { return e.kind === 'tool'; }).length;
    var thinking = events.filter(function (e) { return e.kind === 'reasoning' || e.kind === 'thinking'; }).length;
    var errors = events.filter(function (e) { return e.kind === 'tool' && e.status === 'error'; }).length;
    var hasIo = events.some(function (e) { return e.request || e.response || (e.kind === 'plan' && e.trace); });
    if (currentFilter === 'error' && errors === 0) currentFilter = 'all';
    var btn = function (key, label, cnt, cls) {
      var active = currentFilter === key;
      return '<button type="button" class="filter-btn ' + (cls || '') + (active ? ' active' : '') + '" data-filter="' + key + '" aria-selected="' + (active ? 'true' : 'false') + '">' +
        label + ' <span class="cnt">' + cnt + '</span></button>';
    };
    return '<div class="filters" role="tablist" aria-label="Filter steps">' +
      btn('all', 'All', events.length) +
      btn('tool', 'Tools', tools) +
      btn('reasoning', 'Thinking', thinking) +
      (errors ? btn('error', 'Errors', errors, 'err') : '') +
      '</div>' +
      '<button type="button" class="toolbar-action" id="toggle-io"' + (hasIo ? '' : ' hidden') + '>' +
      (allDetailsOpen() ? 'Collapse all' : 'Expand all') + '</button>';
  }

  function allDetailsOpen() {
    var ds = steps.querySelectorAll('details.io-detail');
    if (!ds.length) return false;
    for (var i = 0; i < ds.length; i++) {
      if (!ds[i].open) return false;
    }
    return true;
  }

  function applyFilter() {
    var items = steps.querySelectorAll('li.step');
    items.forEach(function (li) {
      var kind = li.getAttribute('data-kind');
      if (kind === 'active' || currentFilter === 'all') {
        li.hidden = false;
        return;
      }
      if (currentFilter === 'tool') {
        li.hidden = kind !== 'tool' && kind !== 'plan';
      } else if (currentFilter === 'reasoning') {
        li.hidden = kind !== 'reasoning' && kind !== 'plan';
      } else if (currentFilter === 'error') {
        li.hidden = !(kind === 'tool' && li.getAttribute('data-status') === 'error');
      }
    });
    if (toolbar) {
      toolbar.querySelectorAll('.filter-btn').forEach(function (b) {
        var active = b.getAttribute('data-filter') === currentFilter;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
    }
  }

  function activeRowText(snap) {
    var events = snap.events || [];
    for (var i = events.length - 1; i >= 0; i--) {
      if (events[i].kind === 'tool' && events[i].status === 'running') {
        return 'Running ' + events[i].tool + '\u2026';
      }
    }
    if (snap.meta && snap.meta.phase === 'planner') return 'Planning approach\u2026';
    if (snap.meta && snap.meta.phase === 'executor') {
      return snap.meta.executor ? ('Executing with ' + snap.meta.executor + '\u2026') : 'Executing plan\u2026';
    }
    return 'Still working';
  }

  function formatAnswerHtml(raw) {
    var text = String(raw || '');
    var blocks = [];
    text = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, function (_m, _lang, code) {
      var idx = blocks.length;
      blocks.push('<pre class="code-block"><code>' + esc(code.replace(/\n$/, '')) + '</code></pre>');
      return '@@CODEBLOCK_' + idx + '@@';
    });
    var safe = esc(text);
    safe = safe.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    safe = safe.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    safe = safe.replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s.,!?;:)])/g, '$1<strong>$2</strong>');
    safe = safe.replace(/(https?:\/\/[^\s<>"')]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
    safe = safe.replace(/@@CODEBLOCK_(\d+)@@/g, function (_m, idx) {
      return blocks[Number(idx)] || '';
    });
    return safe;
  }

  function enhanceAnswer() {
    var body = document.getElementById('answer-body');
    if (!body || body.getAttribute('data-enhanced') === '1') return;
    var raw = body.textContent || '';
    body.setAttribute('data-raw', raw);
    body.setAttribute('data-enhanced', '1');
    body.innerHTML = formatAnswerHtml(raw);
  }

  function render(snap) {
    latestSnapshot = snap;
    var stick = following || atBottom();

    rememberOpen();
    var html = (snap.events || []).map(row).join('');
    var elapsedNow = Math.max((snap.events && snap.events.length) ? 1 : 0, Math.round(((snap.finishedAt || Date.now()) - startedAt) / 1000));
    if (!snap.done) {
      html += '<li class="step running active-row" data-kind="active"><span class="node">' + ICONS.spark + '</span>' +
        '<div class="card"><span class="label" id="active-label">' + esc(activeRowText(snap)) + '</span>' +
        '<span class="at" data-live-elapsed="row">' + formatDuration(elapsedNow) + '</span></div></li>';
    }
    steps.innerHTML = html;
    restoreOpen();
    applyFilter();

    stats.innerHTML = statsHtml(snap);
    if (toolbar) toolbar.innerHTML = toolbarHtml(snap);

    isDone = Boolean(snap.done);
    finishedAt = snap.finishedAt || null;
    main.setAttribute('data-mirror-done', isDone ? '1' : '0');

    var elapsedText = formatDuration(elapsedNow);
    var collapsedEl = header ? header.querySelector('[data-live-elapsed="collapsed"]') : null;
    if (collapsedEl) collapsedEl.textContent = elapsedText;

    statusEl.textContent = snap.done ? ('Finished in ' + elapsedText + '.') : ('Started ' + elapsedText + ' ago.');

    var stateCls = snap.done ? (snap.error ? 'stopped' : 'finished') : 'live';
    if (stateDot) stateDot.className = 'state-dot ' + stateCls;

    if (snap.done) {
      if (connEl) connEl.hidden = true;
      if (title) title.textContent = snap.error ? 'Request stopped' : 'Request finished';
      if (snap.answer) {
        result.innerHTML = '<section class="result-card">' +
          '<div class="result-head"><h2>Result</h2><button type="button" class="copy-btn" id="copy-answer" data-copy="answer">Copy</button></div>' +
          '<div class="answer" id="answer-body">' + esc(snap.answer) + '</div></section>';
        enhanceAnswer();
      } else {
        result.innerHTML = '<section class="result-card empty">' +
          '<div class="result-head"><h2>No reply</h2></div>' +
          '<p class="answer muted">The turn ended without producing an answer, so nothing was sent to the chat.</p></section>';
      }
    }

    if (stick) toBottom(false);
    else updateJump();
    ready = true;
  }

  if (toolbar) {
    toolbar.addEventListener('click', function (e) {
      var filterBtn = e.target.closest('.filter-btn');
      if (filterBtn) {
        currentFilter = filterBtn.getAttribute('data-filter') || 'all';
        applyFilter();
        return;
      }
      var toggleBtn = e.target.closest('#toggle-io');
      if (toggleBtn) {
        var shouldOpen = !allDetailsOpen();
        steps.querySelectorAll('details.io-detail').forEach(function (d) { d.open = shouldOpen; });
        toggleBtn.textContent = shouldOpen ? 'Collapse all' : 'Expand all';
      }
    });
  }

  main.addEventListener('click', function (e) {
    var btn = e.target.closest('.copy-btn');
    if (!btn) return;
    var kind = btn.getAttribute('data-copy');
    if (kind === 'pre') {
      var wrap = btn.closest('.pre-wrap');
      var pre = wrap ? wrap.querySelector('pre') : null;
      if (pre) copyText(pre.textContent || '', btn);
    } else if (kind === 'answer') {
      var ans = document.getElementById('answer-body');
      var raw = ans ? (ans.getAttribute('data-raw') || ans.textContent || '') : '';
      copyText(raw, btn);
    }
  });

  function tickElapsed() {
    if (isDone) return;
    var now = Date.now();
    var elapsed = Math.max(0, Math.round((now - startedAt) / 1000));
    var formatted = formatDuration(elapsed);
    var statNum = stats.querySelector('[data-live-elapsed="stat"]');
    if (statNum) statNum.textContent = formatted;
    var collapsedEl = header ? header.querySelector('[data-live-elapsed="collapsed"]') : null;
    if (collapsedEl) collapsedEl.textContent = formatted;
    var rowNum = steps.querySelector('[data-live-elapsed="row"]');
    if (rowNum) rowNum.textContent = formatted;
    if (statusEl) statusEl.textContent = 'Started ' + formatted + ' ago.';
    steps.querySelectorAll('[data-running-since]').forEach(function (el) {
      var since = Number(el.getAttribute('data-running-since'));
      if (isFinite(since) && since > 0) {
        el.textContent = formatDuration(Math.max(0, Math.round((now - since) / 1000)));
      }
    });
  }

  enhanceAnswer();
  checkPromptOverflow();
  ready = true;
  toBottom(false);
  updateJump();

  if (!document.querySelector('meta[name="mirror-live"]')) return;
  if (!window.EventSource) return;

  var ticker = setInterval(tickElapsed, 1000);
  var base = location.pathname;
  if (base.slice(-1) === '/') base = base.slice(0, -1);
  var es = new EventSource(base + '/stream');
  es.onopen = function () {
    if (connEl) connEl.hidden = true;
  };
  es.onmessage = function (e) {
    if (connEl) connEl.hidden = true;
    try {
      var snap = JSON.parse(e.data);
      render(snap);
      if (snap.done) clearInterval(ticker);
    } catch (_) {}
  };
  es.onerror = function () {
    if (connEl && !isDone) connEl.hidden = false;
  };
  window.addEventListener('pagehide', function () {
    clearInterval(ticker);
    es.close();
  });
})();
