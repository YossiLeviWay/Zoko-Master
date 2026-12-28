# Handoff: where the work stands (2026-11-20)

Branch: `claude/school-management-zuki-agent-xsiatf` (PR #38 into `main`). Push every change to this branch right away;
do not push to `main` and do not merge without the owner's explicit request.

## Product goal (from the owner)
A school-management app (Hebrew, RTL) for a Labor Ministry vocational school. Roles come from the Ministry; staff get
role "tags" that grant permissions; only the institution manager appoints role holders. Zoki is the in-app agent:
one Zoki (no model switching, no Codex), with a sub-agent per role, reminders of tasks and dates, weekly summaries
(not built yet), answers based only on sourced knowledge. Events/tasks reach only the people they concern. Simple UX,
few menus and little text, high contrast, mobile friendly, and a beginner-teacher tester that reports problems.

## Done (all on the branch, 207 unit tests pass)
- Role catalog: `functions/src/schoolRoleCatalog.js` (22 roles, capability templates are OUR proposal), shown in
  `src/components/Access/AccessProfileEditor.jsx`. No role can appoint role holders (`MANAGER_ONLY`).
- Official role definitions parsed as data from the Ministry site: `functions/src/data/roleDefinitions.js` and
  `functions/src/roleDefinitions.js` (16 roles, 11 complete, 5 summary-only).
- Zoki knowledge layer: `functions/src/zokiKnowledge.js` (verified entries with source URL; unverified topics are
  deferred), role agent profiles `functions/src/roleAgents.js`, school-year calendar `functions/src/schoolYearCalendar.js`.
  Verified entries come from pedagogiamh.co.il pages and the Ministry of Education Bagrut circular (תשפ״ז).
- Dashboard: milestones widget ("מועדים חשובים"), event audience filtering (`functions/src/eventAudience.js`),
  event form section "למי זה רלוונטי?".
- Zoki chat window simplified (`src/components/Zoki/ZokiPage.jsx`), Codex removed entirely, Esc closes popups,
  right-click menus (`src/components/Common/ContextMenu.jsx`), version/commit/build time at the bottom of the screen.
- Navigation grouped (5 primary items + grouped "more"), accessibility fixes, mobile sidebar bug fixed.
- Attendance sheets: quick-mark bar, add student (creates student card + enrolment), links to student cards, missing-info
  triangle, orphan repair. All student creation syncs into the class attendance sheets from `createStudent`.
- Worker endpoint for Claude role agents: `worker/src/claude.js`, route `POST /v1/zoki/turn`; browser client
  `src/services/zokiClaudeService.js`. NOT connected to the chat UI yet and needs an API key (see below).
- Security: stored-XSS fix in document export, dependency updates, gitleaks in CI (history + tree), `SECURITY.md`,
  random emulator passwords. Firestore rules were NOT reviewed line by line.
- Tester: `tests/persona/beginner-teacher.mjs` and `smoke-flow.mjs`, run with `scripts/persona/run.sh`
  (`PERSONA_SMOKE=1 PERSONA_OPEN_RULES=1` for the end-to-end flow on emulators).

## Important gotchas
- When `VITE_SIMPLE_ACCESS_ENABLED` is not `true`, the build REPLACES 12 files with a legacy snapshot
  (`scripts/simple-access-legacy.json`): Sidebar, Students, FileManager, GanttChart, StaffManagement, usePermissions,
  RolesManager, ClassPermissionsManager, PagePermissionsPanel, PermissionsMenu, NavPermissionsPanel, GradeMappingEditor.
  Any change to those files must ALSO be applied to the snapshot (a test checks the Students page).
- Edit files with Python read-then-write in separate steps: `open(p,'w').write(f(open(p).read()))` truncates the file first.
- Fetch from the Ministry sites with plain requests only. `apps.education.gov.il` and `gov.il` are blocked; never spoof a
  browser. `meyda.education.gov.il` and `pedagogiamh.co.il` work.
- The repo is public until the owner changes it; GitHub Pages is the live host (still v1.32 until a deploy).

## Current status (late Nov 2026)
- **Hosting:** live on Firebase Hosting, `https://eduflow-pro-12a90.web.app`. Every merge to `main` deploys it through
  `.github/workflows/deploy-firebase.yml` (secret `FIREBASE_SERVICE_ACCOUNT`, variable `FIREBASE_PROJECT_ID`). GitHub Pages
  (`deploy.yml`) is still on; disable it and make the repo private once the owner is ready. App Check key `eduflow-web` now lists the new domain.
- **Zoki local model:** the chat goes browser -> Cloudflare Worker `zoko-task-agent` (`worker/`, deployed by hand with
  `wrangler deploy`; `worker/wrangler.toml` is untracked) -> Cloudflare quick tunnel -> `school-ai` service on the owner's Mac
  (DictaLM 3.0 on Ollama with its own RAG over `~/school-ai/knowledge`). Contract: POST `/api/chat`, header `x-api-key`,
  body `{message<=800, history<=6, stream}`, answer `{answer, sources}`; stream is SSE (`event: token`/`done`). Worker secrets:
  `LOCAL_MODEL_URL`, `LOCAL_MODEL_TOKEN`, Firebase ids; var `ZOKI_PROVIDER=local`. The site defaults `VITE_ZOKI_PROVIDER=worker`.
  Knowledge for the model comes from `npm run export:knowledge` (`docs/zoki-knowledge-export.md`), ingested by the Mac session.
  The tunnel URL changes when the Mac restarts: re-run `wrangler secret put LOCAL_MODEL_URL`. Prefer a named tunnel.
- **Zoki live context, actions, quota, learning log (branch `feat/zoki-live-context-actions`):** on the local-model path the Worker now
  (1) charges a per-user daily quota (`zokiUsage/{uid}_{day}`, written with admin credentials, denied to clients in `firestore.rules`;
  defaults principal 300, staff 60, viewer 20, override with var `ZOKI_DAILY_LIMITS` JSON; over the limit -> 429 `resource-exhausted` + `retryAfter`),
  (2) sends school-ai a bounded `context` = the institutional brain (students section removed unless `students.view`/manager) + the user's own memories,
  (3) for instructions ("צור/פתח/הוסף...") calls school-ai `mode:"route"` and returns a validated `proposals[]` limited to the user's allowed tools;
  the browser maps `create_task` into the existing approval flow, other tools are shown as text only (no approval UI yet),
  (4) appends shared-knowledge events to the learning log in Firestore (`schoolBrain/{schoolId}/meta/learningLog`; GET `/v1/task-agent/learning-log`, managers only).
  "זכור ש..." is saved as the user's own memory only; it never becomes shared knowledge without manager approval.
  school-ai accepts `context`/`tools` only from a trusted caller (API key or loopback). Speed: gemma3:4b stays loaded, DictaLM is released after 3 min
  (`STRONG_KEEP_ALIVE`), `NUM_CTX=3072`; gemma3:1b was tested and is too inaccurate for Hebrew answers.
- **Claude first (Haiku 5.5):** `ZOKI_PROVIDER=claude-first` (default). The Worker asks Claude (`CLAUDE_MODEL`, default Haiku 5.5, secret `ANTHROPIC_API_KEY`) with the same school context; on error, no credit,
  or when the user passed their Claude allowance (`ZOKI_CLAUDE_LIMITS`, default principal 100 / staff 25 / viewer 10 per day) the school model answers. `local` = school model only, `claude` = Claude only.
- **Brain in Firestore (no GitHub App needed):** the institutional brain, its versions (`schoolBrain/{id}/versions`) and the learning log live in Firestore, written only with the Worker's
  Firebase service account (`FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`) and denied to clients in `firestore.rules`. A school with no brain gets one built from its data on first use; the daily cron
  refreshes schools listed in var `ZOKI_SCHOOL_IDS`. Version ids are timestamps (restore takes one). The old GitHub-backed code and `SCHOOL_REPOSITORIES` are gone.
- **Personal brain per user (`worker/src/personalBrain.js`):** every turn the Worker adds a personal layer for the caller: a live snapshot (role, teams, classes, own open
  tasks, the next two weeks of their calendar; built with admin reads, cached 10 min) and a learned profile (summary, facts, preferences, current focus, insights, recent mood).
  After a Claude answer a second Haiku call ("reflection", `ctx.waitUntil`) rewrites the profile; it is skipped when the user turned learning off (`zokiAgents/{uid}.learningEnabled`),
  past the Claude allowance, or on the school-model path. Stored in `zokiPersonalBrain/{uid}__{schoolId}` (Worker only, denied in `firestore.rules`); the owner reads and clears it via
  GET `/v1/zoki/personal-brain` and POST `/v1/zoki/personal-brain/clear` (shown in "מה זוקי זוכר עליי"). Never visible to managers, never merged into the school brain. Needs `wrangler deploy`.
- **Drive sync and staff questions (Dec 2026):** `docs/operations/drive-sync.md`. Off until connected on the settings screen. Needs `wrangler deploy` with the every-minute cron.
- **Zoki floating window (Dec 2026):** `useFloatingWindow` + `utils/floatingWindow.js`. Computer: drag by the header, resize by the edges. Phone: bottom sheet (half / nearly full).
  Non-modal on purpose: never add a backdrop, and open settings inside `.zoki-chat`. It stays loaded while minimized, so an answer can arrive (red dot on the launcher).
- **Bugs found and fixed this round:** App Check JWT signature was parsed as JSON in the Worker (`decodeJwtPart`), `functions/`
  dependencies missing in the Firebase workflow, CSP meta tag lacked `*.workers.dev`.
- **In progress:** answer streaming (merged), a fast small model with automatic escalation to the strong one on timeout (Mac session
  is measuring; Worker side to be written after the numbers). Answers currently take 30-75 s.
- **Known noise:** a callable at `europe-west1` (`zokiTaskGuidance`) fails CORS because Cloud Functions are not deployed on Spark.

## Next steps (suggested order)
1. Review Firestore rules (`firestore.rules`, `storage.rules`) for data leaks; 6 storage emulator tests fail (not caused by
   this work; check whether it is the emulator or the rules).
2. Connect `zokiClaudeService` to the chat window and show action proposals for approval.
3. Weekly summary and proactive reminders (needs the Worker cron and a key).
4. Staff `subjects` field so events can be routed by subject teacher.
5. Read the remaining ~40 pages of pedagogiamh.co.il (Bagrut/Gmar paths, exam calendar, social pillar) into the knowledge layer.
6. Attendance: flag students above 7 absences a month and prepare form 8.1.
7. More simplification of permission screens; continue beginner-teacher passes on more screens.

## Commands
`npm run test:unit` · `npm run build` · `npx eslint src worker tests` · `(cd functions && npx eslint src)` ·
`PERSONA_SMOKE=1 PERSONA_OPEN_RULES=1 ./scripts/persona/run.sh`

## Zoki starts the conversation (role map)

- `worker/src/roleMap.js`: who fills each role (`functions/src/schoolRoleCatalog.js`) and which topics belong to whom. Stored by the Worker only, in `schoolBrain/{schoolId}/meta/roleMap`; duty answers in `schoolBrain/{schoolId}/roleChecks`. Endpoint `/v1/zoki/roles`. Only the principal writes it, and it never grants a permission. It is also part of every Zoki turn.
- `src/components/Zoki/ZokiGreeting.jsx` + `src/utils/zokiGreeting.js`: the questions on sign-in, one at a time: due tasks, the principal's recurring questions, the duties of the person's own role; for the principal also empty roles and tasks without an owner. Level 0 in "כמה זוקי יוזם" turns it off; in quiet hours staff see only the dot.
- A new task without an owner is announced with `announceTask`; Zoki suggests the person by role, taught topic or class, or asks. The principal corrects everything in ⋯ → "סנכרון והגדרות" → "מי אחראי על מה".
