# Recall: notes for Claude

## Every change is QA'd before Max sees it (standing rule, Max, Dec 2026)
Max judges taste and fit; small bugs are ours to catch. Before you give Max a localhost test link or merge anything:
1. Run the UI/UX QA agent: `/qa <what the change is for>` (it runs `.claude/agents/ui-qa.md`). It runs the Playwright
   suite in `qa/` at desktop and iPhone sizes, light and dark, adds checks for what you changed, explores it in a
   browser, and fixes what it finds.
2. `bun run qa` must pass (CI runs it on every pull request too: the `ui-qa` workflow).
3. In the handoff, say what the QA agent tested and what it fixed.

Details: `qa/README.md`. Then the usual: a localhost test on Max's Mac (separate test library), and merge or deploy
only after his OK.

## Read first
ARCHITECTURE.md, CONTRIBUTING.md, STORY.md.
