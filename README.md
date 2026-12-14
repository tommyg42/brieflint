# BriefLint

**Lint your assignment before your grade does.**

Students lose points to requirements they never saw. The rule is usually in paragraph four, in a linked page, or in a
bracket like "(up to 3 minutes)". BriefLint turns any assignment brief into a checklist of **every single requirement,
quoted word for word**, and then checks your actual submission against it.

## What it does

1. **Paste a brief.** BriefLint splits it into atomic rules and labels each one **MUST / MUST NOT / SHOULD / ALLOWED**.
   Every item is a verbatim quote, so nothing is made up or paraphrased.
2. **It pulls out the hard numbers:** start and deadline dates (with a live countdown), time and word limits *per part*
   (video / pitch / oral review), weights (60%), people to invite (`@Nedomas`), and linked pages with more rules.
3. **It warns you** about conflicting limits, parts that don't fit the total time budget, and "follow this brief"
   precedence rules.
4. **Check your submission.** Type in your video and part lengths. They are checked automatically (auto ✓ / auto ✗).
   Paste your script and BriefLint shows, for each requirement, the sentence where you cover it, or that you don't.
5. **Readiness score + blocking issues**, a Markdown checklist export, and a **share link** so a whole cohort can use
   the same parsed brief.

## Privacy by design

- The rule engine (`public/lint.js`) is plain, deterministic JavaScript. It **runs in your browser**. No AI or LLM is
  called at runtime, so there are no wrong AI outputs, no API costs, and no student data sent to a model provider.
- Your submission text, your ticks and your durations stay in your browser (`localStorage`).
- Only when you press **Share** is the *brief* (never your submission) stored on the server.

## Run it

```bash
node --version   # 18+
npm start        # http://localhost:3000
npm test         # 19 automated tests (rule engine + HTTP API)
```

No dependencies: Node built-ins only.

## Structure

| File | What it is |
|---|---|
| `public/lint.js` | Rule engine: splitting, classification, constraint extraction, submission checks |
| `public/app.js` | UI: rendering, filters, duration inputs, evidence highlighting, share |
| `server.js` | Static server + `POST /api/briefs`, `GET /api/briefs/:id` (size limit, rate limit, atomic writes) |
| `test/` | `node:test` suites; the fixture is the real IT109 retake brief |

## Known limitations

- The rules are heuristic, written for English briefs. Unusual phrasing can land in "Context". That's why every item can
  be set to Done / Not yet / N/A by hand.
- Dates without a year use the current year. Times are read in the browser's time zone.
- Evidence matching is keyword-based. It shows *where* you might cover a rule; it doesn't judge quality.

## How this was built (disclosure)

Built individually for the IT109 retake (10–15 December 2026). I used Claude (Anthropic) as an AI coding assistant
to generate and refactor parts of the code and tests, then reviewed, ran and tested everything myself. The product
itself uses no AI at runtime.
