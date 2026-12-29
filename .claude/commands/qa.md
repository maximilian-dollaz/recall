---
description: Run the UI/UX QA agent on the current change
argument-hint: what the change is for
---
Change to check: $ARGUMENTS

First look at `git diff --stat origin/main...HEAD` and the sizing table in `CLAUDE.md`. If nothing a person sees or
presses changed, don't start the agent: run `bun test` on the areas touched, then `bun run qa` once, and report.

Otherwise start the `ui-qa` agent once. Give it what the change is for, the screens it touches, and anything already
tested. Wait for its report, check its fixes with `git diff`, and pass on what it tested and fixed.
