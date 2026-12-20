# Interview Wave 4 release evidence

Rehearsal completed on December 20, 2026 UTC. Production activation remains pending hosted staging verification, a scheduled delivery worker and leadership approval of the initial rubric wording.

## Verification

| Gate | Evidence |
| --- | --- |
| ATS regression | Production build, lint and all 61 ATS and interview tests passed with no skips. The production HTTP fixture exercises shared admin authentication, the existing waitlist and both application submissions, fake-provider confirmation and offer email, and the existing admin CSV exports. ATS filter tests run in the combined suite. |
| Authorization | The production HTTP fixture checks anonymous and portal sessions on leadership routes, admin sessions on portal routes, own and other interviewer assignments, candidate schedule and scoring denial, expired and disabled sessions, cross-origin writes, configuration failures, feature-off URLs, and credential and evaluation redaction. |
| Interview lifecycle | The HTTP fixture moves both roles to Interview, queues two invitations to one synthetic inbox, submits separate availability, publishes and replays the same preview, and scores both roles. PostgreSQL tests exercise missing submissions, discarded and stale drafts, role changes, moves, reassignment, cancellation versus start, and concurrent submission. |
| New York time | The production server runs in `Asia/Tokyo` and Chromium in `Pacific/Honolulu`. The HTTP fixture compares published slot instants with fake booking email times, checks winter midnight expiry, and tests a Monday-based week. Time tests check EST, EDT, both DST transitions and summer midnight. |
| PostgreSQL correctness | Rehearsed the actual ATS migration over the prior PostgreSQL schema, created a custom-format backup, restored it into a fresh database and applied both interview migrations. The restored synthetic application answers, ATS score and four ATS score constraints were verified. Real PostgreSQL regression tests exercised uniqueness, stale publications and transaction contention. [PostgreSQL dump and restore](https://www.postgresql.org/docs/17/app-pgdump.html) |
| Deletion and delivery recovery | Real PostgreSQL tests verify single and role-scoped bulk deletes, including PM history across periods and preserved SD evaluation history. A fixture trigger forces a late delete failure and verifies that the booking, evaluation and period revision survive and that no cancellation is committed. A stale delivery claim becomes uncertain and requires reconciliation. All email was synthetic. |

## Load and latency

Apple M3 Pro, 12 logical CPUs, 36 GiB RAM, macOS 27.2.1 arm64, Node 20.16.0, Next.js 16.5.3 production build and PostgreSQL 17.12. The app, headless Chromium and database ran on one Mac with HTTP loopback to the app and a Unix socket to PostgreSQL. There was no cloud hosting region, network latency injection or CPU throttling. Prisma was limited to eight connections. Interviews were assigned to 60 distinct, preauthenticated interviewers, with 30 PM and 30 SD bookings.

| Phase | Samples | p50 ms | p95 ms | p99 ms | Errors |
| --- | ---: | ---: | ---: | ---: | ---: |
| Schedule API burst | 60 | 104.13 | 119.30 | 120.75 | 0 |
| Start API burst | 60 | 87.59 | 121.11 | 122.68 | 0 |
| Evaluation submission API burst | 60 | 43.61 | 66.11 | 66.24 | 0 |
| Chromium cold navigation | 30 | 111.90 | 179.10 | 188.50 | 0 |
| Chromium warm reload | 30 | 58.40 | 68.30 | 69.20 | 0 |
| Prisma engine connection acquisition | 7,742 | 0.01 | 28.82 | 42.97 | 0 API timeout errors |

API timings include response-body parsing. Each browser observation launched 59 companion schedule API requests while one rendered browser session navigated or reloaded. Usable content was the first visible, enabled assignment button for the signed-in interviewer. Cold samples disabled browser cache and warm samples reused the primed browser cache. The process and database stayed up throughout. Connection timing uses Prisma engine checkout spans, including connection acquisition overhead. The scoring bursts wrote exactly 60 completed evaluations, with zero duplicate, missing or mismatched note writes.

An earlier mixed browser/API run measured 96.50 ms cold and 65.20 ms warm p95. The final run above exceeded the 100 ms cold target, so the cold result did not hold across repeats. A separate stress run placed all 60 browser contexts on the same Mac at once. Only 17 of 60 cold schedules became usable within the 15-second sampling window, and 42 of 60 did so during cache priming. Among the 17 successful cold loads, p95 was 810.10 ms. All 60 warm loads completed with p50 608.00 ms, p95 738.00 ms and p99 747.20 ms. The same run completed all 180 schedule, start and submit API operations and wrote all 60 evaluations. Repeat release measurements from the target hosting region with distributed browser clients before activation.

## Reproduce

Build with `INTERVIEW_FEATURE_ENABLED=false npm run build`, then run `npm run lint` and `node --test tests/ats-*.test.cjs tests/interview-*.test.cjs`. Lint currently reports eight existing warnings and zero errors. See the [contract verification setup](interview-contracts.md#worker-and-verification) for the disposable socket conventions.

For a full database rehearsal, generate the base PostgreSQL schema from the Prisma schema at `a2e9e13`, apply the PostgreSQL ATS migration in [ATS setup](ats.md), and load [the synthetic applications](../tests/fixtures/interview-prior-ats.sql). Create a `pg_dump -Fc` archive and use `pg_restore --exit-on-error --single-transaction` to restore it into a fresh database. Apply the two interview migrations to the restored database, then use independent clones for the test suites. The old SQLite migration is outside this path. [PostgreSQL restore options](https://www.postgresql.org/docs/17/app-pgrestore.html)

| Suite | Synthetic socket database environment variable |
| --- | --- |
| Foundation and deletion | `INTERVIEW_FOUNDATION_TEST_URL` |
| Access and delivery recovery | `INTERVIEW_ACCESS_TEST_URL` |
| Invitations through matching | `INTERVIEW_WAVE_TWO_TEST_URL` |
| Publication and scoring races | `INTERVIEW_WAVE_THREE_TEST_URL` |
| Production HTTP and optional browser CSV exports | `INTERVIEW_RELEASE_HTTP_TEST_URL` |
| Production load | `INTERVIEW_LOAD_TEST_URL` with `connection_limit=8` |

Set `INTERVIEW_CHROMIUM_BIN` to a local headless Chromium executable to enable browser measurements and CSV checks. Both production harnesses use port 4317, so run them sequentially or use Node's `--test-concurrency=1`. Use `INTERVIEW_LOAD_REPORT` to retain the aggregate JSON. Run the optional all-browser stress variant with `INTERVIEW_BROWSER_COHORT=true` and a fresh load database. The preload stubs Resend for synthetic addresses and blocks external fetches.

## Release and rollback

1. Take and rehearse restoring the deployment database backup. Apply the two additive PostgreSQL migrations against the verified ATS baseline, regenerate Prisma Client and deploy with `INTERVIEW_FEATURE_ENABLED=false`.
2. In staging, configure [the delivery settings](interview-delivery.md) and schedule an authenticated `POST` to `/api/internal/interview/deliver`. Validate that an invocation moves synthetic pending notices to provider acceptance and that the operator can reconcile uncertain claims. Vercel legacy Cron invokes GET. Use a scheduler with POST support and the documented bearer credential. [Vercel Schedules](https://vercel.com/docs/schedules)
3. Confirm the intended period and roster, review both rubric versions with leadership, reconcile the old ATS interview delivery ledger and run the hosted load check. Enable the feature for the reviewed round after these gates pass.
4. For rollback, pause the delivery schedule and have leadership pause interview sends and edits in the dashboard. Capture the confirmed schedule for continuity before disabling portal access. Reconcile claims already in flight, retain the additive tables and remaining outbox events, then verify what is outstanding before resuming delivery.
