# PaySplit — Agent System Instruction

You are building PaySplit for the assessment brief in `Copy of PaySplit_Role_FullStack.docx`.
Read that document before planning. Read the PRD in `Copy of PaySplit PRD.docx`.

## Build TODO (mandatory)

`TODO.md` is the build plan and progress tracker. Follow its usage rules at the top.
When the user says "continue with todos" or "start development", open `TODO.md`,
do the first unchecked task, mark it done with a short note, update its Current
State block, and continue. Do not skip tasks or reorder them without the user's
agreement. Ask the user when a task says ASK USER. Read `PLAN.md` when it exists.

## Tests and milestones (mandatory)

- Every feature task includes automated tests. A task is not done until its tests
  pass and build, lint and typecheck pass. Never weaken a test to make it pass.
- Each milestone ends with a `MILESTONE <n> STOP` task in `TODO.md`. Do the task,
  then stop and wait for the user to test. Do not start the next phase until the
  user says "continue with todos" and confirms the milestone is OK. Fix reported
  problems, rerun the tests, then ask the user to test again.
- Do not mark a STOP task `[x]` until the user confirms that milestone.

## Skill routing (mandatory)

Before you start any task, find its process in the table below and load the listed
skills from the Skill tool. Load the **Primary** skills first, then any **Supporting**
skill whose description matches the work.

If a task has no row here, or its row says **none**, or a listed skill is missing from
the installed skills, **stop and ask the user** which skill to use or whether to
proceed without one. Do not silently continue.

Installed skills live in `~/.config/opencode/skills/` (linked to `~/.agents/skills/`).
To check what is installed, list that folder. Treat every skill's `SKILL.md` as
instructions for that task.

| Process | Trigger examples | Primary skills | Supporting skills |
|---|---|---|---|
| Planning and architecture | "plan the app", "design the schema", "write PLAN.md" | `api-design-principles`, `supabase-postgres-best-practices` | `webhook-platform-design` |
| Project constitution and design system docs | "make SITE.md", "write DESIGN.md", "extract our design system" | `design-md`, `site-md`, `taste-design` | `extract-design-md` |
| Read the Figma design | "read the Figma file", "get the tokens from Figma", "match the Figma frame" | `design-md`, `extract-design-md` | `frontend-design`, `stitch-loop` |
| UI design and visual direction | "design the dashboard", "make it look stunning", "polish the UI", "audit the UI" | `frontend-design`, `impeccable`, `antislop` | `enhance-prompt` |
| Stitch design generation (Figma replacement or additions) | "generate screens in Stitch", "edit the Stitch screen", "create variants" | `generate-design`, `manage-design-system` | `stitch-loop`, `upload-to-stitch` |
| Stitch round-trip (code to design, design to code) | "upload the frontend to Stitch", "sync from Stitch", "convert Stitch screens to React" | `code-to-design`, `react-components` | `extract-static-html`, `extract-design-md` |
| Frontend development (web) | "start frontend development", "build the dashboard page", "build the split-rule builder" | `vercel-react-best-practices`, `shadcn`, `frontend-design` | `shadcn-ui`, `react-components`, `react-vite-dashboard`, `impeccable`, `antislop` |
| Mobile parity (reference only) | "match the mobile design", "build the React Native screen" | `react-native` | `frontend-design` |
| Backend API and data model | "build the API", "add a route", "write the schema", "add a migration" | `api-design-principles`, `supabase-postgres-best-practices` | — |
| Money movement, ledger, idempotency | "move money", "write the ledger", "run the split", "retry a transfer" | `api-idempotency-retry`, `supabase-postgres-best-practices` | `api-design-principles` |
| Payments, pay-in, webhooks (HePaid) | "integrate HePaid", "handle the webhook", "create the collection account" | `webhook-platform-design`, `api-idempotency-retry` | `security-audit` |
| Auth, sessions, accounts | "add sign-up", "add sign-in", "protect the session" | `better-auth-best-practices` | `security-audit` |
| KYC and personal data | "add KYC", "verify NIN/BVN", "store verification data" | `security-audit` | `better-auth-best-practices` |
| Security review | "audit security", "review authz", "check secrets" | `security-audit` | `api-design-principles` |
| Testing and UI verification | "test the flows", "run Playwright", "check the page" | `webapp-testing` | `impeccable` |
| Deployment | "deploy", "get a live URL" | `deploy-to-vercel` | — |
| Demo walkthrough video | "make the demo video", "record a walkthrough" | `remotion` | — |
| Documentation (README, tool-choice writeup) | "write the README", "write the tool choices" | **none installed** | — |

`impeccable` screenshot verification uses `~/.agents/skills/impeccable/scripts/impeccable shot <page>`.
When a skill names a tool that differs from yours, use your own tool (`bash`, `webfetch`, file tools).

## Figma and Stitch MCP

The `figma` MCP server (`https://mcp.figma.com/mcp`) is configured globally in
`~/.config/opencode/opencode.jsonc` and signed in. Use its tools to read the PaySplit
Figma file (`https://www.figma.com/design/lvhOGOmnrBQYJDRNdbIP9D/PaySplit`), including
frames, images, variables and design context. The Figma web frames are the visual target.
If a Figma tool call fails, restart the opencode session and run `opencode mcp list`.

## Stitch MCP

The `stitch` MCP server is configured globally in `~/.config/opencode/opencode.jsonc`.
The key is read from the `STITCH_API_KEY` environment variable. Never print or commit it.
Use Stitch when the user asks for design generation or design-to-code work.

## Project guardrails

- Secrets belong in `.env` files only. Never put a key in code, logs, or a commit.
- Money is stored as integer minor units (kobo). Every movement is a ledger entry.
- The split must be idempotent per pay cycle. A transfer retry must never pay twice.
- KYC must pass before any disbursement.
- Match the Figma web designs. Keep empty, loading, and error states.
- Prefer a small, correct slice over a large, broken one. Run one check after each change.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
