# Recall: notes for Claude

## QA before Max sees it, sized to the change (standing rule, Max, Dec 29 2026)
Max judges taste and fit; small bugs are ours to catch.

| The change | Before Max gets a test link, or a merge |
|---|---|
| **Screen**: anything a person sees or presses, or an API answer a screen shows differently | The QA agent: `/qa <what the change is for>`, or start the `ui-qa` agent. |
| **Behind the scenes**: server logic, sorting, connectors, with no screen change | Scripted tests only: `bun test` on the areas touched, then one full `bun run qa`. No QA agent. |
| **Docs, comments, memory** | Nothing extra; CI is enough. |

Not sure which? Treat it as a screen change.

Spend effort once:
- While building, run only the tests for what you touched (`bun run qa -- -g "Clarify" --project=iphone-light`).
- Collect all the fixes from a round of checking, make them together, then do **one** full `bun run qa` before Max sees it.
  Later fixes: rerun the tests they touch; CI does the full run.
- CI (`ui-qa`) must be green to merge. If a test is broken rather than the app, fix the test that day. Never skip a test
  to get green, and don't look into the same known failure twice.
- In the handoff, say what was tested and what was fixed.

Then the usual: a test on Max's Mac with a separate test library, given to him as a `http://localhost:<port>` link,
and merge or deploy only after his OK.

## Read first
ARCHITECTURE.md, CONTRIBUTING.md, STORY.md.
