// Run with: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const BL = require('../public/lint.js');

const brief = fs.readFileSync(path.join(__dirname, 'fixtures', 'it109.txt'), 'utf8');
const result = BL.lintBrief(brief, { year: 2026 });
const find = (re) => result.requirements.find((r) => re.test(r.text));

test('splits the brief into many atomic requirements', () => {
  assert.ok(result.requirements.length >= 20, 'got ' + result.requirements.length);
  // bullets of the oral review become separate items
  assert.ok(find(/^What went wrong with your hackathon MVP/));
  assert.ok(find(/^How you checked that it works/));
});

test('classifies obligations, bans and permissions', () => {
  assert.strictEqual(find(/^No AI avatars/).kind, 'mustnot');
  assert.strictEqual(find(/^Submit here on e-learning/).kind, 'mustnot');
  assert.strictEqual(find(/has to be a brand-new product/).kind, 'must');
  assert.strictEqual(find(/^Make it clear how your product/).kind, 'must');
});

test('finds start and deadline dates with times', () => {
  const start = result.deadlines.find((d) => d.role === 'start');
  const due = result.deadlines.find((d) => d.role === 'deadline');
  assert.ok(start && due);
  const s = new Date(start.iso), d = new Date(due.iso);
  assert.deepStrictEqual([s.getDate(), s.getMonth(), s.getHours()], [10, 11, 8]);
  assert.deepStrictEqual([d.getDate(), d.getMonth(), d.getHours(), d.getMinutes()], [15, 11, 12, 30]);
});

test('extracts video, pitch and review time limits per subject', () => {
  const by = (s) => result.limits.find((l) => l.subject === s && l.type === 'duration');
  assert.strictEqual(by('video').seconds, 300);
  assert.strictEqual(by('pitch').seconds, 180);
  assert.strictEqual(by('oral review').seconds, 120);
});

test('finds the collaborator to invite and the 60% weight', () => {
  const r = find(/add Nedomas/);
  assert.ok(r.constraints.some((c) => c.type === 'person' && c.handle === 'Nedomas'));
  assert.ok(find(/60%/).constraints.some((c) => c.type === 'weight' && c.percent === 60));
});

test('detects the precedence rule ("follow this brief")', () => {
  assert.strictEqual(result.precedence.length, 1);
});

test('parses durations in several formats', () => {
  assert.strictEqual(BL.parseDuration('4:30'), 270);
  assert.strictEqual(BL.parseDuration('90s'), 90);
  assert.strictEqual(BL.parseDuration('3 min'), 180);
  assert.strictEqual(BL.parseDuration('1:02:03'), 3723);
  assert.strictEqual(BL.parseDuration(''), null);
});

test('checks a submission: over-long pitch fails, deadline countdown works', () => {
  const check = BL.checkSubmission(result, {
    now: new Date(2026, 11, 15, 10, 0),
    durations: { video: '4:50', pitch: '3:20', 'oral review': '1:30' },
  });
  const pitchReq = result.limits.find((l) => l.subject === 'pitch').req;
  const videoReq = result.limits.find((l) => l.subject === 'video').req;
  assert.strictEqual(check.checks.find((c) => c.id === pitchReq).status, 'missing');
  assert.strictEqual(check.checks.find((c) => c.id === videoReq).status, 'met');
  assert.ok(check.blocking.includes(pitchReq));
  const dueReq = result.deadlines.find((d) => d.role === 'deadline').req;
  assert.match(check.checks.find((c) => c.id === dueReq).auto[0].msg, /2 h 30 min left/);
});

test('deadline in the past is flagged', () => {
  const check = BL.checkSubmission(result, { now: new Date(2026, 11, 15, 13, 0) });
  const dueReq = result.deadlines.find((d) => d.role === 'deadline').req;
  assert.strictEqual(check.checks.find((c) => c.id === dueReq).status, 'missing');
});

test('finds evidence for oral-review points in a script', () => {
  const script = 'First, what went wrong with my hackathon MVP: I did not submit one. ' +
    'To check that it works I wrote unit tests. My AI tools were Claude; the risk is wrong outputs and personal data.';
  const check = BL.checkSubmission(result, { text: script });
  const r = find(/^How you checked that it works/);
  const c = check.checks.find((x) => x.id === r.id);
  assert.strictEqual(c.status, 'mentioned');
  assert.ok(c.evidence.sentence.includes('check'));
});

test('manual status overrides automatic status', () => {
  const r = find(/^No AI avatars/);
  const check = BL.checkSubmission(result, { manual: { [r.id]: 'met' } });
  assert.strictEqual(check.checks.find((c) => c.id === r.id).status, 'met');
});

test('works on an unrelated brief (essay)', () => {
  const essay = BL.lintBrief('Essay assignment\nWrite an essay of at most 1500 words. You must cite at least 5 sources. ' +
    'Do not use Wikipedia. Submit as PDF by March 3 at 23:59.', { year: 2027 });
  const kinds = essay.requirements.map((r) => r.kind);
  assert.ok(kinds.includes('mustnot'));
  assert.strictEqual(essay.limits.find((l) => l.unit === 'word').value, 1500);
  assert.strictEqual(essay.deadlines[0].role, 'deadline');
  const check = BL.checkSubmission(essay, { text: 'word '.repeat(1600) });
  assert.ok(check.checks.some((c) => c.status === 'missing'));
});

test('flags conflicting limits for the same subject', () => {
  const r = BL.lintBrief('Demo video: max 3 minutes.\nUpdate: the video can be up to 5 minutes.');
  assert.strictEqual(r.conflicts.length, 1);
  assert.strictEqual(r.conflicts[0].subject, 'video');
});

test('markdown export contains checkboxes', () => {
  const md = BL.toMarkdown('IT109 retake', result, BL.checkSubmission(result, {}));
  assert.match(md, /^# IT109 retake/);
  assert.match(md, /- \[ \] \*\*MUST NOT\*\*/);
});

test('splits "you can X, but no Y" into a permission and a ban', () => {
  assert.strictEqual(find(/^You can use AI to help prepare/).kind, 'allowed');
  assert.strictEqual(find(/^No AI avatars/).kind, 'mustnot');
});
