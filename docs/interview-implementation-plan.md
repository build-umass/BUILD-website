# BUILD UMass interview implementation plan

**Status** Revised draft for future implementation. Based on *BUILD UMass Interview Panel*, the product owner’s revisions and the repository at `b975851`. Each agent should read the shared decisions and its own assignment before starting.

**Goal** Leadership can invite applicants from the ATS, review a proposed schedule, publish it once, and read completed evaluations on the right profiles. A person applying for two roles can attend both interviews in the same period. Interviewers see only their assignments and score each once.

## Resolved product decisions

All six product revisions are resolved for implementation. Use the following decisions across all work packages.

| Decision | Behavior |
| --- | --- |
| Dual applicants | One interviewer and one application per booking. Both PM and SD applications can receive an interview in the same period, at different times. Keep their ATS profiles and evaluations separate. |
| Interviewer roles | In Interview Settings → Accounts, admins choose PM only, SD only or both. Enforce the selection for generated schedules, manual bookings, moves and reassignments. |
| FR-29 | Maximize the number of feasible interview assignments across both roles together. Treat all mutually available, eligible slots as equally preferred. Two interviews for a dual applicant count as two assignments. |
| Timing | Use New York time exclusively (`America/New_York`, EST in winter and EDT in summer). No timezone selector or browser-local conversion. Use inclusive dates, configurable daily hours and a 30-minute default. Invitations work before day one. Candidate access expires at the next New York midnight after the final day. |
| Scoring | Freeze the rubric on first start. Keep raw points and maximum separate from both existing 0–100 fields. Leadership sets junior eligibility. Include free-text interview notes with each submitted evaluation. |
| Application deletion | Deleting an application also deletes its evaluations, scores and interview notes across all periods. Preserve the same person’s other applications and their evaluations. |
| Performance | Measure p95 time from navigation to usable page content against the under-100-ms target. Report cold and warm loads separately, with device, network and hosting region documented. Test with at least 60 concurrent interviewers. |

### How dual applications work

The [Prisma schema](../database/db/schemas/schema.prisma) enforces unique email separately in each application table. The [PM](../src/pages/api/applications/product-manager.ts) and [SD](../src/pages/api/applications/software-developer.ts) endpoints write to their respective tables. [The ATS candidate list](../database/db/models/ats.ts) preserves both rows with their role and application ID. The current ATS already supports both applications. The earlier draft’s one-invitation-per-email rule would have prevented the second interview.

**Implementation assumption.** Issue a separate role-labeled invitation and code per eligible application. Each code opens only that application’s availability and status. For scheduling only, group applications in the same period by trimmed, lowercased email. Use the resulting person ID to reserve time across roles. Never use the grouping to grant access, copy answers or merge profiles. Applications with different email addresses cannot be linked automatically. Shared addresses may conservatively block a simultaneous booking.

## Dispatch order

| Wave | Assignments | Hand-off required to proceed |
| --- | --- | --- |
| 1 | A · Foundation and integration | Reviewed migration, shared types, route contracts, test fixtures and admin guard |
| 2 · parallel | B · Access and invitations, C · Period and availability, D · Scheduling engine | B supplies session helpers and notification writer. C supplies canonical slots and eligibility reads. D supplies a pure matcher and fixture results. |
| 3 · parallel | E · Publication and operations, F · Evaluation, G · Portal | Work against A’s frozen contracts. E and F agree on booking transitions before coding. G can start with fixtures while endpoints land. |
| 4 | H · Integration verification, then A · Release | One integrated build passes the release checks below. Record measured performance and verify the deletion safeguards. |

The coordinator keeps shared files under one owner. A owns schema changes, shared contracts, dependencies, feature gating, admin tab registration and the top-level Interview Settings component. Other agents supply named sections and request shared changes through A. Each agent owns its unit and route tests, reports changed paths, test evidence and open issues, and leaves unrelated work intact. Use the repository’s `AGENTS.md`, Graphify and installed Next.js Pages Router guides before editing. No work package requires real candidate data or live mail.

**First integration milestone** After wave 2, invite a synthetic applicant to both roles and create one PM-only and one SD-only interviewer. Retrieve both codes from a fake inbox, submit availability separately and verify tracking counts. Give D two shared times and expect two interviews at different times with the correct interviewers. Repeat with only one time and expect one assignment and one explained conflict.

## A · Foundation and integration

**Own** `database/db/schemas/`, `src/types/interview.ts`, shared server guards and transaction helpers, `src/pages/admin.tsx`, `src/components/admin/InterviewSettings.tsx`, `database/db/models/ats.ts`, `src/pages/api/admin/{delete,ats/candidates}.ts` and related fixtures. Cover FR-09 and cross-cutting FR-34, 40–42.

Keep the current Pages Router, Prisma/PostgreSQL, Zod and Tailwind conventions. Add Interview Settings beside Pipeline and ATS settings. Fetch its sections on demand. Keep business rules in focused modules under `database/db/models/interview/` and handlers thin. Provide a feature switch enforced on the server and reflected in navigation. Keep the existing candidate list lightweight.

### Storage contract

| Related records | Invariants the migration and services must enforce |
| --- | --- |
| Period, day, slot | One open period. Generate nonoverlapping full-duration slots from New York hours. Store UTC instants internally and stable slot IDs. Track a revision for changes that affect scheduling. |
| Scheduling person, participation, invitation | One scheduling person per period and normalized email. Allow multiple participations per person. Each participation has exactly one matching application foreign key to `SoftwareDeveloper` or `ProductManager`. Enforce uniqueness by period, role and application ID. Bind the credential to the participation so reissue preserves its availability. |
| Interviewer, period roster, portal session, login counters | Unique normalized email, password hash, disabled timestamp and a nonempty set of permitted application roles using the existing `CandidateRole` values. Associate accounts with periods for tracking. Bind each portal session to one participation or one interviewer. Index token digests, expiry and counter windows. |
| Availability | Separate candidate and interviewer slot selections with unique owner/slot pairs, period-consistent references and submission timestamps. Check the grid version and each owner’s selection version on save. Another person’s submission only invalidates scheduling previews. The applications’ existing `availability` strings describe weekdays and must stay intact. |
| Preview, booking, booking history | Persist proposed rows separately. Store the input revision, expiry and publish result on the preview. Bookings reference participation, person, roster and slot in the same period. Use a composite foreign key to enforce that the person belongs to the participation. For non-cancelled bookings enforce three unique keys in PostgreSQL — participation, person/slot and interviewer/slot. Record old and new values for every change. |
| Rubric version, evaluation | Immutable per-role definitions with stable field IDs. Keep junior eligibility on participation, outside the raw application answers. Pin the version and eligibility on the booking at start. One evaluation per booking with answers, points, maximum, free-text interview notes, author and submission time. |
| Notification outbox | Durable pending work with a unique event, revision and recipient key, delivery state, retry metadata and provider ID. Isolate temporary encrypted invitation material from ordinary email records. |

Use a transaction that locks the period and advances its revision for every scheduling input change, including stage eligibility and roster changes. Take locks in a consistent order. Use per-booking conditional updates for start and submission so unrelated scores can save concurrently. Share the same transition rules across routes.

**ATS lifecycle.** On leaving Interview, revoke unbooked access and suppress pending invites only for that application. Invalidate affected previews. Require leadership to resolve scheduled or in-progress interviews before moving that application. Allow completed applications to advance with history intact. The admin login is shared, so audit entries can identify an admin session but cannot reliably name a leader.

**Application deletion.** For both single and bulk deletes, warn admins that associated evaluations and interview notes will also be deleted. Use PostgreSQL cascading foreign keys from the application through its participations and bookings to evaluations. Scope deletion by role and application ID. Never cascade through the shared scheduling person, interviewer or rubric version. In the same transaction, invalidate affected previews, revoke access, suppress obsolete mail and release booked capacity. For upcoming interviews, queue cancellation notices before removing the booking so delivery can proceed after commit.

### API hand-off

Reserve the following route groups under `src/pages/api/`. A publishes request and response types, example success and failure fixtures, and minimal role-specific views. All routes validate input server-side, restrict methods and return private data with `no-store`. Require same-origin and CSRF protection for cookie-authenticated writes. Derive identity from the session. Return 401 for missing credentials, 403 for a disallowed role, 404 for inaccessible assignments, 409 for stale writes, 422 for field errors and 429 for throttling.

| Owner | Route group | Operations and result |
| --- | --- | --- |
| B | `interview/session`, `admin/interview/interviewers`, existing `admin/ats/notifications` | Sign in by role, read current identity, sign out, manage roster and permitted roles, issue per-application invitations and report delivery state |
| C | `admin/interview/period`, `admin/interview/tracking`, `interview/availability` | Read or save configuration, list missing submissions, read and replace own selected slot IDs with revision checks |
| E | `admin/interview/previews`, `admin/interview/bookings`, `interview/me`, `interview/schedule` | Preview, discard, publish, assign, move, cancel, retrieve own status or dashboard and one week of assignments |
| F | `admin/interview/rubrics`, `admin/interview/eligibility`, `admin/interview/evaluations`, `interview/bookings/[id]/start`, `interview/bookings/[id]/evaluation` | Version criteria, record junior eligibility, fetch profile history, confirm start, read pinned form and submit answers with notes |

**Exit check** Apply the additive PostgreSQL migration to an isolated copy of the prior schema with synthetic data. Allow two applications with the same normalized email to book different times. Reject simultaneous bookings even with different interviewers, invalid application links, duplicate bookings and cross-period selections. Verify feature-off ATS behavior and existing profile answers. Hand off valid fixtures for both roles and all booking states.

## B · Access, invitations and delivery

**Own** Session, account and notification modules and routes, the account and delivery sections of Interview Settings, `database/db/models/ats-email.ts`, `src/components/admin/{AtsPipeline,AtsSettings}.tsx` and the delivery worker. Cover FR-03–07, 10–11, 27, 37 and 41. Coordinate the worker trigger with the deployment owner. The repository has no existing ATS retry worker.

1. Keep `src/pages/api/auth/[...nextauth].ts` admin-only. Existing admin handlers accept any NextAuth session. Use a separate revocable portal session with a random opaque cookie, server-side digest, expiry, HttpOnly, Secure in production and SameSite controls. A’s admin guard should explicitly check the existing admin identity. Recheck role, active account or invitation, and expiry on every protected request. Logout and credential replacement revoke existing sessions. Follow [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
2. Add interviewer creation with normalized email and a [password hash suitable for new accounts](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). Confirm deletion, flag unresolved bookings for reassignment or cancellation, then disable access and retain authorship. Never return the hash.
3. Require admins to choose PM only, SD only or both on account creation. Display and edit the choice in Interview Settings → Accounts. Reject empty and unknown selections. Under the period lock, block removal of a role with scheduled or in-progress interviews and identify the bookings to resolve first. Preserve completed history. Every eligibility change invalidates outstanding previews. Read current permissions from the account on the server.
4. Route the Pipeline’s interview send through the new invitation flow when enabled. Keep its cross-role scope, stage recheck, batch/continue behavior and per-role templates. Show the configured period, eligible application counts by role and distinct people. Deduplicate by period and application identity. Send both invitations when both roles qualify. Append the role, trusted portal URL, seven-digit code and New York expiry to the outgoing body so a saved template cannot omit them. Leave offers and application confirmations unchanged.
5. Generate exactly seven random decimal digits with a secure generator, preserving leading zeroes. Store a keyed digest with a server-only key and a unique index, retry collisions and expire credentials and candidate sessions together. Allow repeat login through expiry. Use shared throttles per source, per credential digest or account, and across the portal, with generic failures, backoff and monitoring. Seven digits are a small credential space. Test limits against concurrent campus users. See [OWASP authentication guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html).
6. The current `AtsEmailDelivery` retains rendered bodies and allows one claim per role/application/kind. Keep historical records untouched. Use the new outbox for period-specific invitations and repeat booking events. Commit the invitation and send intent together. Encrypt any material required to retry the identical invite with a separate managed key, render only at send and erase it on terminal resolution or expiry. Keep codes out of URLs, plaintext storage, API responses, logs and analytics.
7. Provide E a transaction-aware enqueue operation. Drain committed events with a protected scheduled worker, bounded batches, ordered per-booking revisions and provider idempotency. Suppress superseded unsent notices. Retry definitive failures with backoff. Expose uncertain or interrupted claims for reconciliation before resending. Record acceptance separately from booking success. Explicit reissue rotates only the selected application’s credential. Never bulk-resend historical invitations on deployment.

**Exit check** Demonstrate leading zeroes, forced collisions, repeated login, throttling across instances, expiration mid-session, disabled accounts, simultaneous sends and ambiguous delivery. Verify a portal cookie alone cannot read any admin route. Inspect stored mail and logs for test-code leakage. Reissue a PM code and confirm the SD code still works. Test all three interviewer role choices, invalid selections and role changes with existing bookings.

## C · Period, availability and tracking

**Own** Period and availability modules and routes, admin period and tracking sections, and shared `src/components/interview/AvailabilityPicker.tsx`. Cover FR-08–09, 14, 16 and 31–34.

- Own a shared New York time formatter and date-boundary helpers for all agents. Use `America/New_York` for period configuration, availability, calendar weeks, preview, emails, scoring timestamps and expiry. Label times with New York and the applicable EST or EDT abbreviation. Validate dates, open days, daily bounds and positive duration. Reject ambiguous or missing local times at daylight saving transitions. Only emit complete slots. Freeze slot geometry after the first invitation or submission. Explain blocked edits and provide a reviewed reset path before any destructive regeneration.
- Return only the caller’s selections and the period grid. Validate the whole set and replace it atomically. Reject stale grids, past or foreign slots and empty submissions. Candidates submit once per invited application. They may offer the same times for both roles. Only a confirmed booking reserves time. Interviewers have one calendar across their permitted roles and can edit availability while retaining every booked slot. Never silently cancel an interview.
- Track submissions per invited application and per rostered interviewer. Label missing applications by role and show distinct people separately. Distinguish delivery problems and eligible applicants awaiting invitations. Provide D and E a consistent snapshot with application role, participation ID, scheduling person ID, permitted interviewer roles, availability, fixed bookings and input revision.

**Exit check** Exercise boundaries, an incomplete final slot, weekends, DST, concurrent saves, ownership violations and the exact missing counts before and after submission.

## D · Scheduling engine

**Own** A pure scheduling module under `database/db/models/interview/` and deterministic test fixtures. Cover FR-29, 30 and 34. No database, email or UI dependencies.

1. Keep published bookings fixed. Remove the booked application from consideration and reserve its person/slot and interviewer/slot. The other application for that person can still use any other eligible time. Adjacent slots are valid because the end time is exclusive.
2. Build one graph for both roles. Connect each pending application to eligible interviewer/slot pairs. Exclude interviewers who cannot cover that role **before** comparing availability. Keep only mutually available future slots with both people free. A both-role interviewer has one unit of capacity per slot across the entire graph.
3. Maximize assignment count. Each application may be assigned once, each interviewer once per slot, and each person once per slot across applications. Give every feasible assignment equal weight. Use stable input ordering to make tied results reproducible. Scheduling PM and SD separately can waste the capacity of interviewers who cover both.
4. Use maximum bipartite matching (Hopcroft–Karp) as the fast path and upper bound. If the result assigns the same person to two interviews at the same time, branch into two cases. In each case, exclude one of the conflicting applications at that slot with **every** interviewer. Recompute matching in each branch. Every valid solution satisfies at least one exclusion. Repeat until conflict-free and prune branches whose upper bound cannot beat the best feasible result. Simply dropping a collision can miss a better schedule.
5. Solve independent components separately, keeping applications linked by a person/time conflict in the same component. Benchmark dense dual-role cases because branching can grow rapidly. If the run exceeds its budget, mark the preview incomplete and block publication until the optimum is verified. Never label a partial result optimal.
6. Return application, interviewer and slot IDs, totals and one explanation per unscheduled application. Distinguish missing availability, no qualified interviewer, no shared time, cross-role time conflicts, occupied slots and competition for capacity.

**Exit checks** Compare small generated cases against exhaustive search for maximum assignment count. Include empty, oversubscribed and already-booked calendars. Give E the following fixtures, with all times in New York.

| Case | Expected result |
| --- | --- |
| Alex can attend at 9 or 10 and Sam only at 9. One qualified interviewer covers both times. | Sam at 9 and Alex at 10. |
| Alex applies to both roles. PM can meet at 9 or 10 and SD only at 9, with separate qualified interviewers. | SD at 9 and PM at 10. If 10 disappears, schedule only one and explain the conflict. |
| At 9 a PM-only interviewer and a both-role interviewer can meet two different people, one per role. | The PM-only interviewer takes PM and the both-role interviewer takes SD. |
| Only an SD-only interviewer is free during a PM applicant’s selected times. | No assignment. Report that no qualified interviewer shares those times. Repeat with roles reversed. |

## E · Preview, publication and schedule operations

**Own** Preview and booking modules, status and week reads, routes assigned to E and admin scheduling controls. Cover FR-13, 15, 17–18, 25–30 and 34–37.

- **Preview.** Warn about missing availability with Continue and Cancel. Capture a consistent snapshot, run D outside the write transaction, and persist a private draft with its input revision. Label every assignment and error with the candidate and role. Show scheduled and unscheduled application counts separately from distinct people. Discarding the draft leaves calendars, candidate status and mail unchanged.
- **Publish.** Accept the reviewed preview ID and revision. Under A’s period lock, return the original result on a replay. Otherwise reject incomplete, discarded, expired or stale previews. Recheck the current application stage, interviewer permissions, future times, mutual availability and all three booking constraints against both existing bookings and other draft rows. Commit the exact reviewed assignments, booking history, publication result and role-specific confirmation events atomically. On conflict, roll back everything and require a fresh preview. Never silently recompute on publish.
- **Manual operations.** Filter interviewer options by role. Use the same server validator and period lock for direct assignment, rescheduling and reassignment. Reject a wrong-role interviewer or a time already booked for the candidate’s other application, even on direct API requests. For every change including cancellation, require the expected booking version and explicit confirmation. Block edits once started or completed. Release only the changed booking’s obsolete capacity. Exclude a cancelled application from automatic rebooking until leadership reopens it. Leave the other application untouched.
- **Notifications and reads.** Record each change and notify each affected person once per booking revision, including both interviewers on reassignment. Include the role and relevant New York dates and times. Return only the authenticated application’s role, status and published time to candidates. For interviewers return remaining scheduled and in-progress counts, next upcoming interview and requested New York week. Index by interviewer and slot time. Refresh after mutations, on tab focus and on bounded polling while visible.

**Exit check** Race two publishes, a manual move against publication, a role edit against publication and start against cancellation using real PostgreSQL connections. Verify that no wrong-role assignment, double-booking or partial publication succeeds. Confirm one event per recipient per change and accurate calendars even if the provider is down.

## F · Rubrics, scoring and ATS history

**Own** Rubric and evaluation modules and routes, admin scoring section, `src/pages/interview/score/[id].tsx` and `src/components/admin/CandidateProfile.tsx`. Cover FR-19–24, 38–40 and 42.

| Role | Initial scored fields | Required unscored fields | Maximum |
| --- | --- | --- | --- |
| Product Manager | Introduction Q1–Q4 at 0–3 each, behavioral Q1–Q2 at 0–3 each, product sense and situational case at 0–6 each, bonus 0–2 | Monday 7 PM yes/no and case selection from The Volunteer Problem or The Campus Marketplace | 32 |
| Software Developer | Behavioral Q1–Q3 at 0–2 each, product sense Q1–Q2 at 0–3 each, communication 0–4, progress and solution 0–6, bonus 0–2 | Monday 7 PM yes/no and technical selection from Merge Two Sorted Lists, Valid Parentheses, Valid Anagram, Reverse Linked List or junior-only Binary Tree Level Order Traversal | 24 |

- Support ordered sections, required flags, integer ranges, yes/no, single choice and optional feedback. The PRD provides numbered prompts for several fields. Seed those labels and have leadership review wording before activation. Provide a junior eligibility control on the application profile. Exclude the restricted question unless confirmed and enforce that rule on the server.
- Admins add, edit or remove questions and change maximum points with a live maximum. Saving creates an immutable role version. Start verifies the assignment and permitted role, transitions scheduled to in progress, and pins the current version and eligibility in one transaction. Reopening resumes the same form. Check ownership again on every read and submit.
- Provide an optional, multiline **Interview notes** field throughout both scoring forms so interviewers can type while asking questions. Keep it separate from rubric questions and leadership’s internal notes. It carries no points. Preserve entered text through validation errors and failed submissions. Make clear that notes are saved on submission.
- Highlight errors inline. Validate required inputs, IDs, options, eligibility, numeric bounds and note length server-side. Accept zero and false. Calculate totals on the server. Commit the answers, notes, score and completed status together. A retry returns the saved result for an identical submission and rejects conflicting replacements. Return to Schedule after success.
- Load read-only evaluation history by role and application ID when the profile opens. Show question text, responses, feedback, interview notes, total, maximum, author and New York submission time. Render notes as plain text with line breaks. Exclude them from candidate responses, calendar data, emails and logs. Preserve leadership notes, reviewer score, technical score, pipeline filters and stage.

**Exit check** Verify both maxima, wrong-role data, missing answers, out-of-range inputs, junior restriction, guessed booking IDs, duplicate submits and a rubric edit during and after an interview. Test blank and multiline notes, failed submissions and a retry with changed notes. Confirm the PM and SD histories of one person show only their respective notes and scores. Earlier forms and history must render identically.

## G · Candidate and interviewer portal

**Own** `src/pages/interview/index.tsx`, `src/pages/_app.tsx` and portal components except C’s picker and F’s scoring page. Cover FR-01–04, 08, 12–20 and 25–26.

- Give the portal and its scoring route a focused layout. Currently only `/admin` skips the public navbar and footer. Offer Interviewee and Interviewer sign-in, accessible errors, retry and logout. Treat the code as text with a numeric keypad so leading zeroes survive.
- Label the candidate view with the application role and show C’s picker on first login for that role. After save, display exactly “You will receive an interview slot shortly.” Replace it with the confirmed New York date and time on publication. Let candidates sign out and use another invitation code. Clear prior application data on session change. Cover cancellation, revoked access and expired sessions. A refresh or repeat login restores the server state.
- Open Dashboard with permitted roles, remaining count, next assignment and editable availability. Schedule uses the PRD calendar reference’s day columns, time axis, visible week range and role-labeled event cards. Use C’s New York time helpers throughout. Include previous/next week, keyboard navigation, a narrow-screen agenda and text status indicators.
- Selecting an assignment shows the candidate’s name, role, date and time. Cancel closes without mutation. Start calls F’s endpoint and routes to the scoring page only on success. Offer Resume for in-progress work and show completed entries as read-only. Refresh stale assignments safely.

**Exit check** Walk both roles on desktop and mobile, including a keyboard-only pass. Check loading, empty, stale and failed requests. Inspect network responses for unrelated candidates, leadership-only data and draft assignments.

## H · Integration verification and release evidence

See the [Wave 4 evidence and release runbook](interview-release.md) for the rehearsal results and activation gates.

**Own** Cross-feature tests under `tests/interview-*.test.cjs`, browser journeys, load fixtures and the operations checklist. Coordinate any test dependencies with A. Cover all FRs and both non-functional requirements.

| Gate | Required evidence |
| --- | --- |
| Regression | Run `node --test tests/ats-*.test.cjs tests/interview-*.test.cjs`, `npm run lint` and `npm run build`. Confirm existing admin auth, exports, waitlist, applications, offer emails and filters still work. |
| Isolation | Test anonymous, candidate A/B, interviewer A/B, disabled, expired and admin sessions across every route. Include direct URL access, cross-origin mutations, wrong-role IDs and credential redaction. |
| Full journey | Exercise both roles from stage move and invite through availability, missing-person warning, discarded draft, stale draft, publication, rescheduling, cancellation, start, scoring and profile history. Use fake time and a fake mail provider. |
| Dual applications | Use one inbox and two codes. Verify independent submissions, two nonoverlapping bookings, role-specific notifications and separate notes. Cancel or advance one application and confirm the other is unchanged. |
| Interviewer roles | Exercise PM only, SD only and both. Change permissions after preview, then verify stale publication and incompatible manual requests fail. Compare assignment counts with D’s fixtures. |
| New York time | Set browser and server to different timezones. Check winter EST, summer EDT, both daylight saving transitions, calendar week boundaries and midnight expiry. Confirm the portal, admin preview and email show identical New York times. |
| Database correctness | Test the actual migration, constraints, rollbacks, concurrent writes and interrupted delivery on isolated PostgreSQL. The existing mocked tests and Prisma schema push alone cannot prove SQL constraints. |
| Application deletion | Delete a dual applicant’s PM application and verify its evaluations and notes disappear across periods while SD records, shared rubrics and interviewer accounts remain intact. Repeat for bulk deletion by role. Verify rollback preserves all records and sends no notices. |
| Load and latency | Run a production build with at least 60 simultaneous interviewers on distinct bookings. Open schedules, start forms and submit scores with notes together. Record p50/p95/p99 API and browser timings separately, error rates, DB pool waits and duplicate or missing writes. Compare cold and warm p95 navigation-to-usable-content times separately against the under-100-ms target. Report the result under stated conditions. |

## Release checklist for A

1. Follow `docs/ats.md` for the PostgreSQL baseline. The historical `20251115203127_add_application_status` migration contains SQLite SQL. Rehearse the additive migration against the existing ATS baseline with backups and a restore test. Regenerate Prisma Client. Avoid replaying the mixed migration history.
2. Deploy with the feature disabled. Configure the trusted portal origin, separate credential and delivery keys, authenticated worker schedule, shared throttling and existing Resend settings. Verify fail-closed behavior for missing configuration. Review queued, failed, uncertain and expired deliveries in staging.
3. With synthetic accounts, verify the period, roster, both rubric versions, email content and access expiry. Reconcile prior ATS interview sends explicitly. Do not send new invitations merely because the new ledger is empty. Enable for a reviewed recruiting round after the gates pass.
4. For rollback, first pause new invitations and changes, preserve published schedules and queued work, and reconcile in-flight deliveries. Keep read access if safe. If access must be disabled, provide leadership the confirmed schedule for continuity. Retain additive tables and evaluation history. Verify outstanding events before resuming.
