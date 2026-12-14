/* global BriefLint */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const KEY = 'brieflint:v1';
  const KIND_LABEL = { must: 'MUST', mustnot: 'MUST NOT', should: 'SHOULD', allowed: 'ALLOWED', info: 'CONTEXT' };
  const FILTERS = [
    ['todo', 'To do'], ['all', 'All rules'], ['must', 'Must'], ['mustnot', 'Must not'],
    ['should', 'Should'], ['allowed', 'Allowed'], ['info', 'Context'],
  ];

  let state = load() || { title: '', brief: '', durations: {}, submission: '', manual: {}, sharedId: null };
  let result = null;
  let check = null;
  let filter = 'all';

  function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } }
  function persist() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode */ } }

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove('show'), 2400);
  }

  // ---------- step 1 ----------
  $('#btnSample').onclick = async () => {
    const r = await fetch('/samples/it109.txt');
    $('#brief').value = await r.text();
    $('#title').value = 'IT109 retake';
  };

  $('#btnLint').onclick = () => {
    const text = $('#brief').value.trim();
    if (!text) { toast('Paste a brief first'); return; }
    if (text !== state.brief) { state.manual = {}; state.sharedId = null; }
    state.brief = text;
    state.title = $('#title').value.trim();
    persist();
    run();
  };

  $('#btnEdit').onclick = () => {
    $('#stepInput').hidden = false;
    $('#results').hidden = true;
    $('#topActions').hidden = true;
    $('#brief').value = state.brief;
    $('#title').value = state.title;
  };

  $('#btnCopy').onclick = async () => {
    const md = BriefLint.toMarkdown(state.title, result, check);
    try { await navigator.clipboard.writeText(md); toast('Checklist copied as Markdown'); }
    catch { download(md); }
  };

  function download(md) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
    a.download = (state.title || 'brief') + '-checklist.md';
    a.click();
  }

  $('#btnShare').onclick = async () => {
    try {
      let id = state.sharedId;
      if (!id) {
        const r = await fetch('/api/briefs', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: state.title, text: state.brief }),
        });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || 'Could not share');
        id = state.sharedId = data.id;
        persist();
      }
      const link = location.origin + '/b/' + id;
      try { await navigator.clipboard.writeText(link); toast('Link copied: ' + link); }
      catch { prompt('Share this link with classmates:', link); }
    } catch (e) { toast(e.message); }
  };

  // ---------- step 2 inputs ----------
  $('#submission').addEventListener('input', (e) => { state.submission = e.target.value; persist(); recheck(); });

  // ---------- main ----------
  function run() {
    result = BriefLint.lintBrief(state.brief);
    $('#stepInput').hidden = true;
    $('#results').hidden = false;
    $('#topActions').hidden = false;
    $('#submission').value = state.submission || '';
    renderFilters();
    renderDurationInputs();
    renderWarnings();
    recheck();
    window.scrollTo(0, 0);
  }

  function recheck() {
    check = BriefLint.checkSubmission(result, {
      durations: state.durations, text: state.submission, manual: state.manual,
    });
    renderSummary();
    renderList();
    renderBlocking();
    $('#wordCount').textContent = check.words ? `· ${check.words} words` : '';
  }

  function renderSummary() {
    const dl = result.deadlines.find((d) => d.role === 'deadline') || result.deadlines[result.deadlines.length - 1];
    const box = $('#deadlineBox');
    box.classList.remove('urgent', 'passed');
    if (dl) {
      const ms = new Date(dl.iso) - Date.now();
      $('#deadlineLeft').textContent = ms > 0 ? BriefLint.humanLeft(ms) + ' left' : 'Passed';
      $('#deadlineWhen').textContent = new Date(dl.iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' · "' + dl.raw + '"';
      if (ms <= 0) box.classList.add('passed');
      else if (ms < 24 * 3600000) box.classList.add('urgent');
    } else {
      $('#deadlineLeft').textContent = 'None found';
      $('#deadlineWhen').textContent = 'Check the brief for a date';
    }
    $('#scorePct').textContent = check.score;
    $('#scoreMet').textContent = check.met;
    $('#scoreTotal').textContent = check.total;
    const fill = $('#meterFill');
    fill.style.width = check.score + '%';
    fill.classList.toggle('done', check.score === 100);
    const s = result.stats;
    $('#counts').innerHTML = [['must', 'Must'], ['mustnot', 'Must not'], ['should', 'Should'], ['allowed', 'Allowed']]
      .map(([k, l]) => `<div><b>${s[k]}</b><span>${l}</span></div>`).join('');
  }

  function renderWarnings() {
    const out = [];
    result.conflicts.forEach((c) => {
      if (c.budget) {
        out.push(`<div class="warn"><b>Time budget:</b>the parts (${c.parts.join(' + ')}) add up to ${BriefLint.fmtDuration(c.sum)}, but the whole ${c.subject} is limited to ${BriefLint.fmtDuration(c.whole)}.</div>`);
      } else {
        const v = (x) => x.type === 'duration' ? BriefLint.fmtDuration(x.seconds) : x.value + ' ' + x.unit + 's';
        out.push(`<div class="warn"><b>Conflicting limits:</b>the brief gives two different limits for the ${esc(c.subject)}: "${esc(c.a.raw)}" and "${esc(c.b.raw)}". Ask which one applies.</div>`);
        void v;
      }
    });
    if (result.precedence.length) {
      const r = result.requirements.find((x) => x.id === result.precedence[0]);
      out.push(`<div class="warn info"><b>Precedence rule:</b>"${esc(r.text)}" Where the original rules disagree, this brief wins. Limits below come from this brief.</div>`);
    }
    const links = [];
    result.requirements.forEach((r) => r.constraints.filter((c) => c.type === 'link').forEach((c) => links.push(c.url)));
    const uniq = [...new Set(links.map((u) => u.replace(/^https?:\/\//, '').replace(/\/$/, '')))];
    if (uniq.length) {
      out.push(`<div class="warn info"><b>Also read:</b>this brief points to ${uniq.length} other page${uniq.length > 1 ? 's' : ''} with more rules: ${uniq.map((u) => `<a href="${esc(u.startsWith('http') ? u : 'https://' + u)}" target="_blank" rel="noopener">${esc(u.replace(/^https?:\/\//, ''))}</a>`).join(', ')}</div>`);
    }
    $('#warnings').innerHTML = out.join('');
  }

  function renderFilters() {
    $('#filters').innerHTML = FILTERS.map(([k, l]) => {
      const n = k === 'all' ? result.requirements.filter((r) => r.kind !== 'info').length
        : k === 'todo' ? null : result.stats[k];
      return `<button role="tab" data-f="${k}" aria-selected="${k === filter}">${l}${n !== null ? ' · ' + n : ''}</button>`;
    }).join('');
    $('#filters').querySelectorAll('button').forEach((b) => b.onclick = () => { filter = b.dataset.f; renderFilters(); renderList(); });
  }

  function chipsFor(r, c) {
    const chips = [];
    r.constraints.forEach((k) => {
      if (k.type === 'duration') {
        const a = c.auto.find((x) => !x.deadline);
        const cls = a ? (a.ok ? 'ok' : 'bad') : '';
        chips.push(`<span class="chip ${cls}">${k.bound === 'max' ? '≤' : '≥'} ${BriefLint.fmtDuration(k.seconds)} ${esc(k.subject)}${a ? ' · ' + esc(a.msg.split(' (')[0].replace(k.subject + ' is ', 'yours ')) : ''}</span>`);
      } else if (k.type === 'length') chips.push(`<span class="chip">${k.bound === 'max' ? '≤' : '≥'} ${k.value} ${k.unit}s</span>`);
      else if (k.type === 'date') {
        const a = k.role === 'deadline' ? c.auto.find((x) => x.deadline) : null;
        chips.push(`<span class="chip ${a ? (a.ok ? '' : 'bad') : ''}">${k.role}: ${esc(k.raw)}${a ? ' · ' + esc(a.msg) : ''}</span>`);
      } else if (k.type === 'person') chips.push(`<span class="chip">invite @${esc(k.handle)}</span>`);
      else if (k.type === 'weight') chips.push(`<span class="chip">weight ${k.percent}%</span>`);
      else if (k.type === 'format') chips.push(`<span class="chip">${k.values.map(esc).join(' / ')}</span>`);
    });
    return chips.join('');
  }

  function highlight(sentence, hits) {
    let html = esc(sentence);
    hits.forEach((h) => {
      const stem = h.length > 5 ? h.replace(/(ing|ed|es|s)$/, '') : h.replace(/s$/, '');
      html = html.replace(new RegExp('(' + stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[a-z]*)', 'gi'), '<mark>$1</mark>');
    });
    return html;
  }

  function renderList() {
    const items = result.requirements.filter((r) => {
      const st = check.checks.find((c) => c.id === r.id).status;
      if (filter === 'all') return r.kind !== 'info';
      if (filter === 'todo') return r.kind !== 'info' && r.kind !== 'allowed' && st !== 'met' && st !== 'na';
      return r.kind === filter;
    });
    if (!items.length) {
      $('#reqList').innerHTML = `<li class="req"><p class="quote">${filter === 'todo' ? 'Nothing left to do. Read the brief one more time anyway.' : 'Nothing here.'}</p></li>`;
      return;
    }
    $('#reqList').innerHTML = items.map((r) => {
      const c = check.checks.find((x) => x.id === r.id);
      const manual = state.manual[r.id];
      const autoBad = c.auto.some((a) => !a.ok && !a.deadline);
      const autoOk = c.auto.length && c.auto.filter((a) => !a.deadline).length && c.auto.every((a) => a.ok || a.deadline);
      const btn = (s, l) => `<button data-id="${r.id}" data-s="${s}" class="${s} ${manual === s ? 'on' : ''}">${l}</button>`;
      return `<li class="req k-${r.kind} s-${c.status}">
        <div class="meta"><span class="kind ${r.kind}">${KIND_LABEL[r.kind]}</span>${r.section ? `<span class="section">${esc(r.section)}</span>` : ''}</div>
        <p class="quote">${esc(r.text)}</p>
        ${r.constraints.length ? `<div class="chips">${chipsFor(r, c)}</div>` : ''}
        ${c.evidence ? `<div class="evidence">Covered in your text: “${highlight(c.evidence.sentence, c.evidence.hits)}”</div>` : ''}
        ${r.kind === 'info' || r.kind === 'allowed' ? '' : `<div class="state">
          ${autoOk && !manual ? '<span class="auto-tag">auto ✓</span>' : ''}${autoBad && !manual ? '<span class="auto-tag bad">auto ✗</span>' : ''}
          ${btn('met', 'Done')}${btn('missing', 'Not yet')}${btn('na', 'N/A')}
        </div>`}
      </li>`;
    }).join('');
    $('#reqList').querySelectorAll('.state button').forEach((b) => b.onclick = () => {
      const { id, s } = b.dataset;
      if (state.manual[id] === s) delete state.manual[id]; else state.manual[id] = s;
      persist();
      recheck();
    });
  }

  function renderDurationInputs() {
    const subjects = [];
    result.limits.filter((l) => l.type === 'duration').forEach((l) => {
      const s = l.subject || 'video';
      if (!subjects.find((x) => x.s === s)) subjects.push({ s, l });
    });
    if (!subjects.length) { $('#durationInputs').innerHTML = ''; return; }
    $('#durationInputs').innerHTML = subjects.map(({ s, l }) => `
      <label class="dur" data-s="${esc(s)}">
        <span>How long is your ${esc(s)}?<small>limit: ${l.bound === 'max' ? 'up to' : 'at least'} ${BriefLint.fmtDuration(l.seconds)}</small></span>
        <input inputmode="numeric" placeholder="m:ss" value="${esc(state.durations[s] || '')}" data-s="${esc(s)}" data-limit="${l.seconds}" data-bound="${l.bound}">
      </label>`).join('');
    $('#durationInputs').querySelectorAll('input').forEach((inp) => {
      const paint = () => {
        const v = BriefLint.parseDuration(inp.value);
        const wrap = inp.closest('.dur');
        wrap.classList.remove('ok', 'bad');
        if (v === null) return;
        const ok = inp.dataset.bound === 'max' ? v <= +inp.dataset.limit : v >= +inp.dataset.limit;
        wrap.classList.add(ok ? 'ok' : 'bad');
      };
      paint();
      inp.oninput = () => { state.durations[inp.dataset.s] = inp.value; persist(); paint(); recheck(); };
    });
  }

  function renderBlocking() {
    const el = $('#blocking');
    const missing = check.blocking.map((id) => result.requirements.find((r) => r.id === id));
    if (!missing.length) {
      el.className = check.score === 100 ? 'clear' : '';
      el.innerHTML = check.score === 100 ? '<h3>All hard requirements confirmed</h3>' : '';
      return;
    }
    el.className = '';
    el.innerHTML = `<h3>${missing.length} blocking issue${missing.length > 1 ? 's' : ''}</h3>` +
      missing.map((r) => `<div class="item">${esc(r.text)}</div>`).join('');
  }

  // Refresh the countdown every 30 s.
  setInterval(() => { if (result) renderSummary(); }, 30000);

  // ---------- boot ----------
  async function boot() {
    const m = location.pathname.match(/^\/b\/([A-Za-z0-9_-]+)$/);
    if (m) {
      try {
        const r = await fetch('/api/briefs/' + m[1]);
        const b = await r.json();
        if (!r.ok) throw new Error(b.error);
        if (state.brief !== b.text) state = { title: b.title, brief: b.text, durations: {}, submission: '', manual: {}, sharedId: b.id };
        persist();
        run();
        const ban = $('#sharedBanner');
        ban.hidden = false;
        ban.textContent = 'A classmate shared this brief. Your ticks and your submission stay on your own device.';
        return;
      } catch (e) { toast('Shared brief not found'); history.replaceState(null, '', '/'); }
    }
    if (state.brief) run();
  }
  boot();
})();
