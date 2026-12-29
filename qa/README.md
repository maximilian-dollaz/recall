# Recall QA: every change checked before Max sees it

Max judges taste and fit. Everything else (a button that does nothing, a box that spills off an iPhone screen, grey
text you can't read in dark mode, a save lost on a slow connection) is caught here first.

## Run it

```sh
bun install                      # once
npx playwright install chromium webkit   # once per machine
bun run qa                       # everything, ~10 to 15 min; report: qa/report/index.html
bun run qa -- --project=iphone-dark -g Clarify   # one setup, some tests
QA_NO_WEBKIT=1 bun run qa        # no WebKit here: iPhone sizes in Chromium instead (CI still runs WebKit)
```

On a pull request, GitHub runs it too (`.github/workflows/ui-qa.yml`); the report is the run's `qa-report` file.

How much to run depends on the change (the table is in `CLAUDE.md`): a screen change gets the QA agent, a
behind-the-scenes change gets this suite alone. While building, run only the tests you touched; do one full run when the
fixes are in. The suite itself uses no AI tokens; the agent does.

The QA agent (`.claude/agents/ui-qa.md`) is `/qa <what the change is for>` in Claude Code. It explores the change in a
browser, adds checks for it, fixes what it finds in one batch and finishes with one full run.

## What it checks

Four setups for every test: **desktop** (1280×860, Chromium) and **iPhone 15** (WebKit, Safari's engine), each in
**light** and **dark** mode.

| File | What |
|---|---|
| `tests/screens.spec.ts` | Every screen (Save, Find, a project, an item, Clarify, Improve, Connectors, a brand-new library): a screenshot in the report, plus the screen checks below. |
| `tests/flows.spec.ts` | The flows end to end: save and see where it went; voice note with a fake mic (start, words appear, stop, Save while listening, mic blocked); Clarify (answer, new project by name, Delete + Undo, open the full text); Find (search, no match, + project, Back); Improve; the gear; the last tab reopening. Edge cases: empty save, a very long note, slow network and double tap, a server error, offline. |
| `tests/hammer.spec.ts` | On each screen, every button and link pressed one at a time from a fresh load. Nothing may break. |
| `tests/qa.ts` | The checks every test gets. |

Every test fails on: a page error, a console error, a failed request or any 5xx. Every screen fails on: sideways
scrolling, two controls on top of each other, a control under 24px on a phone, text cut off, something left under the
gear or the Save bar at the bottom of the page, and text below WCAG AA contrast (axe).

## The QA twin (`qa/boot.ts`)

The real `app/server.ts`, run against a new temp library each time (deleted on exit), with:
- `qa/fake-model.ts`: answers like Ollama, instantly and the same way every time. A note that names a project is
  filed there; one that doesn't gets an unsure guess, so it lands in Clarify.
- `qa/fake-brain.ts`: answers like GBrain (the library server), in memory, writing each page where the project views read it.
- Seeded with made-up projects and saves, three Clarify cards and a stand-in shortcut pool. `--empty` gives a brand-new library.

Run one by hand to look around: `bun qa/boot.ts` → http://localhost:4504 (`QA_PORT=4604` for another port; it uses
the port and the next two, plus +14..+16). The suite starts two (seeded on 4504, empty on 4524) on its own.

Not covered (needs the real thing): Deepgram and Claude themselves, a real iPhone microphone, the Home Screen app's
Safari sign-in, Granola/Otter/Drive sign-ins. Those stay on Max's localhost test.
