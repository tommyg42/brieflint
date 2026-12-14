// BriefLint rule engine.
// Turns an assignment brief into atomic, quoted requirements and checks a
// submission against them. Pure functions, no network, no AI calls:
// it runs the same in the browser and in Node (for tests).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BriefLint = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MONTHS = {
    jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
    may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8,
    september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
  };
  const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');

  // Words that start an instruction ("Submit this form", "Make your repo public").
  const IMPERATIVES = [
    'submit', 'make', 'add', 'present', 'show', 'review', 'include', 'upload', 'send',
    'write', 'explain', 'describe', 'use', 'keep', 'start', 'record', 'attach', 'follow',
    'defend', 'list', 'provide', 'name', 'cite', 'answer', 'complete', 'read', 'prepare',
    'build', 'create', 'deploy', 'share', 'invite', 'demonstrate', 'justify',
  ];
  const SUBJECTS = [
    'video', 'pitch', 'oral review', 'review', 'demo', 'presentation', 'slides', 'report',
    'essay', 'repository', 'repo', 'code', 'submission', 'form', 'abstract', 'summary',
    'introduction', 'conclusion', 'poster', 'app', 'product',
  ];
  const STOP = new Set(('a an the and or of to in on for with your you yours it its is are be ' +
    'this that these those as at by from up how what which why who was were has have had ' +
    'not no do does did can could will would should must may might our we they them their ' +
    'there here than then so if but also only just into out about over under more most any ' +
    'all each other some such same very too own one two three per via e.g eg etc example').split(' '));

  function normalize(text) {
    return String(text || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[–—]/g, '-')
      .replace(/ /g, ' ');
  }

  // Strip markdown links [label](url) -> label (url) so URLs stay detectable.
  function stripMarkdown(line) {
    return line.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)').replace(/\*\*|__/g, '');
  }

  // Split into lines, then sentences. Bullets and numbered items are their own units.
  function splitUnits(text) {
    const units = [];
    let section = '';
    const lines = normalize(text).split('\n');
    for (let raw of lines) {
      let line = stripMarkdown(raw).trim();
      if (!line) continue;
      // "-", "*", "•" bullets are sub-items; "1." numbered items are top-level points.
      const subBullet = /^[-*•]\s+/.test(line);
      line = line.replace(/^([-*•]|\d+[.)])\s+/, '').trim();
      if (!line) continue;
      // A "Label:" prefix on a top-level line becomes the section heading.
      // Sub-bullets keep their parent's section (their label is part of the item).
      const heading = !subBullet && line.match(/^([A-Z][^.:!?]{1,60}):\s*(.*)$/);
      if (heading && !/^https?$/i.test(heading[1])) {
        section = heading[1].trim();
        line = heading[2].trim();
        // Keep a heading that carries a hard number, e.g. "Pitch (up to 3 minutes)".
        if (/\d/.test(section)) units.push({ text: section, section, sub: false, heading: true });
        if (!line) continue;
      } else if (!subBullet && line.length < 60 && !/[.!?]$/.test(line) && !/\d/.test(line)) {
        section = line;
        continue;
      } else if (!subBullet && line.length < 110 && /^[A-Z][^.!?]*\([^)]*\)$/.test(line)) {
        // "Your video (one link, up to 5 minutes)" -> new section that is also a rule.
        section = line.replace(/\s*\(.*$/, '');
        units.push({ text: line, section, sub: false, heading: true });
        continue;
      }
      // Sentence split that ignores "e.g." and decimals.
      const parts = line
        .replace(/\b(e\.g|i\.e|etc|vs)\./gi, (m) => m.replace(/\./g, '\u0000'))
        .split(/(?<=[.!?])\s+(?=[A-Z("])/)
        .map((s) => s.replace(/\u0000/g, '.').trim())
        .filter(Boolean)
        // "You can use AI ..., but no AI avatars" -> a permission and a ban.
        .flatMap((s) => {
          const m = s.match(/^(.*?\b(?:can|may|allowed)\b.*?),\s+but\s+(.+)$/i);
          return m ? [m[1] + '.', m[2].charAt(0).toUpperCase() + m[2].slice(1)] : [s];
        });
      for (const p of parts) units.push({ text: p, section, sub: subBullet });
    }
    return units;
  }

  function classify(text) {
    const t = ' ' + text.toLowerCase() + ' ';
    const firstWord = (text.trim().match(/^[A-Za-z']+/) || [''])[0].toLowerCase();
    const prohibition =
      /\b(no|never|not allowed|not (on|in|via|through|by)|don't|do not|cannot|can't|must not|mustn't|isn't allowed|forbidden|prohibited)\b/.test(t) &&
      !/\bno more than\b/.test(t) && !/\bnot (only|just)\b/.test(t);
    const must =
      /\b(must|has to|have to|required|requires?|need to|needs to|make sure|ensure|mandatory|treated as|individual|individually|in pairs)\b/.test(t) ||
      IMPERATIVES.includes(firstWord);
    const should = /\b(should|recommended|especially|ideally|encouraged|preferably|usually isn't enough|isn't enough)\b/.test(t);
    const allowed = /\b(you can|you may|can use|may use|allowed|optional|permitted|is fine)\b/.test(t);

    if (prohibition && !allowed) return 'mustnot';
    if (prohibition && allowed) return 'mustnot'; // "You can use AI ..., but no AI avatars" -> the ban matters most
    if (must) return 'must';
    if (should) return 'should';
    if (allowed) return 'allowed';
    return 'info';
  }

  function subjectOf(text, section) {
    const hay = (section + ' ' + text).toLowerCase();
    // Prefer the section name, then the sentence.
    for (const src of [section.toLowerCase(), text.toLowerCase(), hay]) {
      for (const s of SUBJECTS) if (new RegExp('\\b' + s + '\\b').test(src)) return s === 'repo' ? 'repository' : s;
    }
    return '';
  }

  function toSeconds(n, unit) {
    unit = unit.toLowerCase();
    if (unit.startsWith('h')) return n * 3600;
    if (unit.startsWith('m')) return n * 60;
    return n;
  }

  function extractConstraints(text, section, opts) {
    const out = [];
    const subject = subjectOf(text, section);
    const lower = text.toLowerCase();

    // Durations: "up to 5 minutes", "3 minutes max", "under 90 seconds"
    const durRe = /(up to|max(?:imum)?|at most|no more than|under|within|less than|at least|min(?:imum)?)?\s*(\d+(?:\.\d+)?)\s*-?\s*(hours?|hrs?|minutes?|mins?|seconds?|secs?)\b(\s*(?:max(?:imum)?|or less|or more|min(?:imum)?))?/gi;
    let m;
    while ((m = durRe.exec(text))) {
      const pre = (m[1] || '').toLowerCase();
      const post = (m[4] || '').toLowerCase();
      const isMin = /at least|min/.test(pre) || /or more|min/.test(post);
      const isLimit = isMin || pre || post || /\b(long|length|video|pitch|review|demo|talk|presentation)\b/.test(lower);
      if (!isLimit) continue;
      out.push({
        type: 'duration', bound: isMin ? 'min' : 'max',
        seconds: toSeconds(parseFloat(m[2]), m[3]), subject, raw: m[0].trim(),
      });
    }

    // Length: words / pages / slides / characters
    const lenRe = /(up to|max(?:imum)?|at most|no more than|under|at least|min(?:imum)?|between \d+ and)?\s*(\d[\d,]*)\s*(words?|pages?|slides?|characters?)\b/gi;
    while ((m = lenRe.exec(text))) {
      const pre = (m[1] || '').toLowerCase();
      out.push({
        type: 'length', unit: m[3].toLowerCase().replace(/s$/, ''),
        bound: /at least|min/.test(pre) ? 'min' : 'max',
        value: parseInt(m[2].replace(/,/g, ''), 10), subject, raw: m[0].trim(),
      });
    }

    // Dates: "15 December, 12:30", "December 15 at 12:30", "2026-12-15 12:30"
    const year = (opts && opts.year) || new Date().getFullYear();
    const dateRes = [
      new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(' + MONTH_RE + ')\\.?(?:,?\\s+(\\d{4}))?(?:,?\\s*(?:at\\s*)?(\\d{1,2}):(\\d{2}))?', 'gi'),
      new RegExp('\\b(' + MONTH_RE + ')\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?:,?\\s*(?:at\\s*)?(\\d{1,2}):(\\d{2}))?', 'gi'),
      /\b(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/g,
    ];
    const seen = new Set();
    dateRes.forEach((re, i) => {
      let d;
      while ((d = re.exec(text))) {
        let day, mon, yr, hh, mm;
        if (i === 0) { day = +d[1]; mon = MONTHS[d[2].toLowerCase()]; yr = d[3] ? +d[3] : year; hh = d[4]; mm = d[5]; }
        else if (i === 1) { mon = MONTHS[d[1].toLowerCase()]; day = +d[2]; yr = d[3] ? +d[3] : year; hh = d[4]; mm = d[5]; }
        else { yr = +d[1]; mon = +d[2] - 1; day = +d[3]; hh = d[4]; mm = d[5]; }
        if (mon === undefined || day < 1 || day > 31) continue;
        const hasTime = hh !== undefined;
        const date = new Date(yr, mon, day, hasTime ? +hh : 23, hasTime ? +mm : 59, 0);
        const key = date.getTime();
        if (seen.has(key)) continue;
        seen.add(key);
        // Look at the words just before the date to see if it is a start or a deadline.
        const before = lower.slice(Math.max(0, d.index - 40), d.index);
        const role = /\b(start|starts|from|open|opens|begin|begins|kick-?off)\b[^.]*$/.test(before) ? 'start'
          : /\b(by|due|deadline|until|before|submit|close|closes|no later than)\b[^.]*$/.test(before) ? 'deadline'
          : /\b(submit|due|deadline)\b/.test(lower) ? 'deadline' : 'date';
        out.push({ type: 'date', role, iso: date.toISOString(), hasTime, raw: d[0].trim() });
      }
    });

    // Links
    const urlRe = /\bhttps?:\/\/[^\s)\]]+|\b(?:[a-z0-9-]+\.)+(?:com|lt|org|io|dev|net|edu|app)(?:\/[^\s)\]]*)?/gi;
    const urls = new Set();
    while ((m = urlRe.exec(text))) {
      const u = m[0].replace(/[.,;]+$/, '');
      const norm = u.replace(/^https?:\/\//, '').replace(/\/$/, '');
      if ([...urls].some((x) => x.replace(/^https?:\/\//, '').replace(/\/$/, '') === norm)) continue;
      urls.add(u);
    }
    // GitHub user -> collaborator / person to invite
    const gh = text.match(/github\.com\/([A-Za-z0-9-]+)\b/);
    for (const u of urls) if (!/github\.com\/[A-Za-z0-9-]+\/?$/.test(u)) out.push({ type: 'link', url: u });
    if (gh) out.push({ type: 'person', handle: gh[1], raw: gh[0] });

    // Weights: "(60%)"
    const pctRe = /(\d{1,3})\s?%/g;
    while ((m = pctRe.exec(text))) out.push({ type: 'weight', percent: +m[1], raw: m[0] });

    // Visibility / format words worth checking explicitly
    const fmt = lower.match(/\b(public or unlisted|public|unlisted|private|pdf|docx|youtube|vimeo|github)\b/g);
    if (fmt) out.push({ type: 'format', values: [...new Set(fmt)] });

    return out;
  }

  function keywords(text) {
    return [...new Set(
      text.toLowerCase().replace(/https?:\/\/\S+/g, ' ').match(/[a-z][a-z'-]{3,}/g) || []
    )].filter((w) => !STOP.has(w));
  }

  // Main entry: brief text -> structured list of requirements.
  function lintBrief(text, opts) {
    const units = splitUnits(text);
    let parentKind = 'info';
    const reqs = units.map((u, i) => {
      let kind = classify(u.text);
      // Sub-bullets under an instruction ("defend your decisions:") are part of it.
      if (u.sub && kind === 'info' && (parentKind === 'must' || parentKind === 'should')) kind = parentKind;
      if (!u.sub && !u.heading) parentKind = kind;
      const constraints = extractConstraints(u.text, u.section, opts);
      return {
        id: 'r' + (i + 1),
        text: u.text,
        section: u.section,
        kind,
        subject: subjectOf(u.text, u.section),
        constraints,
        keywords: keywords(u.text),
      };
    });
    // A plain-info sentence still matters if it carries a hard number (date, limit).
    reqs.forEach((r) => {
      if (r.kind === 'info' && r.constraints.some((c) => c.type === 'date' || c.type === 'duration' || c.type === 'length' || c.type === 'person')) r.kind = 'must';
    });
    return {
      requirements: reqs,
      deadlines: collectDates(reqs),
      limits: collectLimits(reqs),
      conflicts: findConflicts(reqs),
      precedence: reqs.filter((r) => /\bfollow this (brief|document)\b|\bthis brief (takes|overrides)\b|where this brief says something different/i.test(r.text)).map((r) => r.id),
      stats: countKinds(reqs),
    };
  }

  function countKinds(reqs) {
    const s = { must: 0, mustnot: 0, should: 0, allowed: 0, info: 0 };
    reqs.forEach((r) => s[r.kind]++);
    return s;
  }

  function collectDates(reqs) {
    const all = [];
    reqs.forEach((r) => r.constraints.filter((c) => c.type === 'date').forEach((c) => all.push({ ...c, req: r.id })));
    return all.sort((a, b) => a.iso.localeCompare(b.iso));
  }

  function collectLimits(reqs) {
    const all = [];
    reqs.forEach((r) => r.constraints.filter((c) => c.type === 'duration' || c.type === 'length').forEach((c) => all.push({ ...c, req: r.id })));
    return all;
  }

  // Same subject, same kind of limit, different numbers -> probably a conflict
  // (often the brief overriding the original competition rules).
  function findConflicts(reqs) {
    const limits = collectLimits(reqs);
    const out = [];
    for (let i = 0; i < limits.length; i++) {
      for (let j = i + 1; j < limits.length; j++) {
        const a = limits[i], b = limits[j];
        if (a.type !== b.type || a.bound !== b.bound || !a.subject || a.subject !== b.subject) continue;
        const va = a.type === 'duration' ? a.seconds : a.value;
        const vb = b.type === 'duration' ? b.seconds : b.value;
        if (va !== vb) out.push({ subject: a.subject, a, b });
      }
    }
    // Parts that must fit inside a whole: pitch (3) + review (2) inside video (5)
    const durs = limits.filter((l) => l.type === 'duration' && l.bound === 'max');
    const whole = durs.find((d) => d.subject === 'video');
    if (whole) {
      const parts = durs.filter((d) => d !== whole && d.subject && d.subject !== 'video');
      const sum = parts.reduce((s, p) => s + p.seconds, 0);
      if (parts.length > 1 && sum > whole.seconds) {
        out.push({ subject: 'video', budget: true, sum, whole: whole.seconds, parts: parts.map((p) => p.subject) });
      }
    }
    return out;
  }

  // ---- Checking a submission ----

  function parseDuration(str) {
    if (str === undefined || str === null) return null;
    const s = String(str).trim();
    if (!s) return null;
    let m = s.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
    if (m) return m[3] !== undefined ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : (+m[1]) * 60 + (+m[2]);
    m = s.match(/^(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds?|m|min|mins|minutes?)?$/i);
    if (m) return m[2] && /^m/i.test(m[2]) ? Math.round(parseFloat(m[1]) * 60) : (m[2] ? parseFloat(m[1]) : Math.round(parseFloat(m[1]) * 60));
    return null;
  }

  function fmtDuration(sec) {
    const m = Math.floor(sec / 60), s = Math.round(sec % 60);
    return m + ':' + String(s).padStart(2, '0');
  }

  function countWords(text) {
    const m = String(text || '').trim().match(/\S+/g);
    return m ? m.length : 0;
  }

  // Very small stemmer: "checked" -> "check", "outputs" -> "output", "building" -> "build".
  function stem(w) {
    if (w.length > 5) return w.replace(/(ing|ed|es|s)$/, '');
    return w.replace(/s$/, '');
  }

  // Find the best matching sentence in the submission for a requirement.
  function findEvidence(req, submissionText) {
    if (!submissionText || !req.keywords.length) return null;
    const sentences = normalize(submissionText).split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
    let best = null;
    for (const s of sentences) {
      const lower = s.toLowerCase();
      const hits = req.keywords.filter((k) => lower.includes(stem(k)));
      const score = hits.length / req.keywords.length;
      if (!best || score > best.score) best = { sentence: s, hits, score };
    }
    return best && best.hits.length >= Math.min(2, req.keywords.length) && best.score >= 0.25 ? best : null;
  }

  // facts: { durations: {subject: "4:30"}, text: "script / submission", now: Date, manual: {id: 'met'|'missing'|'na'} }
  function checkSubmission(result, facts) {
    facts = facts || {};
    const now = facts.now ? new Date(facts.now) : new Date();
    const durations = facts.durations || {};
    const words = countWords(facts.text);
    const manual = facts.manual || {};

    const checks = result.requirements.map((r) => {
      const found = [];
      let status = 'unknown';
      for (const c of r.constraints) {
        if (c.type === 'duration') {
          const v = parseDuration(durations[c.subject || 'video']);
          if (v === null) continue;
          const ok = c.bound === 'max' ? v <= c.seconds : v >= c.seconds;
          found.push({ ok, msg: `${c.subject || 'length'} is ${fmtDuration(v)} (${c.bound === 'max' ? 'limit' : 'minimum'} ${fmtDuration(c.seconds)})` });
        } else if (c.type === 'length' && c.unit === 'word' && facts.text) {
          const ok = c.bound === 'max' ? words <= c.value : words >= c.value;
          found.push({ ok, msg: `${words} words (${c.bound} ${c.value})` });
        } else if (c.type === 'date' && c.role === 'deadline') {
          const ms = new Date(c.iso) - now;
          found.push({ ok: ms > 0, msg: ms > 0 ? `${humanLeft(ms)} left` : `deadline passed ${humanLeft(-ms)} ago`, deadline: true });
        }
      }
      if (found.length && !found.every((f) => f.deadline)) status = found.every((f) => f.ok) ? 'met' : 'missing';
      else if (found.some((f) => f.deadline && !f.ok)) status = 'missing';

      const evidence = r.kind === 'must' || r.kind === 'should' ? findEvidence(r, facts.text) : null;
      if (status === 'unknown' && evidence) status = 'mentioned';
      if (manual[r.id]) status = manual[r.id];
      return { id: r.id, status, auto: found, evidence };
    });

    const gate = result.requirements.filter((r) => r.kind === 'must' || r.kind === 'mustnot');
    const met = gate.filter((r) => {
      const c = checks.find((x) => x.id === r.id);
      return c.status === 'met' || c.status === 'na';
    }).length;
    const blocking = gate.filter((r) => checks.find((x) => x.id === r.id).status === 'missing').map((r) => r.id);
    return { checks, words, score: gate.length ? Math.round((met / gate.length) * 100) : 0, met, total: gate.length, blocking };
  }

  function humanLeft(ms) {
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
    if (h >= 48) return Math.floor(h / 24) + ' days';
    return h ? `${h} h ${m} min` : `${m} min`;
  }

  function toMarkdown(title, result, check) {
    const label = { must: 'MUST', mustnot: 'MUST NOT', should: 'SHOULD', allowed: 'ALLOWED', info: 'INFO' };
    const box = { met: '[x]', na: '[x]', missing: '[ ]', mentioned: '[~]', unknown: '[ ]' };
    const lines = [`# ${title || 'Brief checklist'}`, ''];
    if (result.deadlines.length) {
      lines.push('## Dates');
      result.deadlines.forEach((d) => lines.push(`- ${d.role}: ${d.raw}`));
      lines.push('');
    }
    lines.push('## Requirements');
    result.requirements.filter((r) => r.kind !== 'info').forEach((r) => {
      const c = check && check.checks.find((x) => x.id === r.id);
      lines.push(`- ${box[c ? c.status : 'unknown']} **${label[r.kind]}**${r.section ? ' (' + r.section + ')' : ''}: ${r.text}`);
    });
    return lines.join('\n') + '\n';
  }

  return { lintBrief, checkSubmission, splitUnits, classify, extractConstraints, parseDuration, fmtDuration, countWords, findEvidence, toMarkdown, humanLeft };
});
