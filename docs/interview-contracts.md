# Interview API contracts

The wire types live in [src/types/interview.ts](../src/types/interview.ts). Use the [synthetic contract fixtures](../tests/fixtures/interview-contract.json) for UI and route tests. Dates and wall-clock times in configuration use New York `YYYY-MM-DD` and `HH:mm`. Other timestamps are ISO 8601 UTC. JSON contains only the fields in the corresponding view.

| Owner | Method and path under `/api` | Request → response |
| --- | --- | --- |
| B | GET / POST / DELETE `/interview/session` | Current identity / `SignInRequest` → `SessionResponse`; logout → `SuccessResponse` |
| B | GET / POST `/admin/interview/interviewers` | `InterviewersResponse` / `SaveInterviewerRequest` → `InterviewerResponse` |
| B | GET / POST `/admin/ats/notifications` | `InvitationDeliveryResponse` / `InvitationBatchRequest` → `InvitationBatchResponse`. Legacy offer and feature-off POST keep their original contract. |
| C | GET / POST `/admin/interview/period` | `PeriodResponse` / `SavePeriodRequest` → `PeriodResponse`. GET may specify `periodId`; default is the open period. |
| C | GET `/admin/interview/tracking` | Optional `periodId` → `TrackingResponse` |
| C | GET / PUT `/interview/availability` | `AvailabilityResponse` / `SaveAvailabilityRequest` → `AvailabilityResponse` |
| E | POST `/admin/interview/previews` | `PreviewRequest` → `PreviewResponse` |
| E | GET / POST `/admin/interview/bookings` | `periodId` → `BookingsResponse` or `periods=1` → `BookingPeriodsResponse` / `SaveBookingRequest` → `BookingResponse` |
| E | GET `/interview/me` | `InterviewMeResponse` |
| E | GET `/interview/schedule` | `WeekScheduleRequest` query → `WeekScheduleResponse` |
| F | GET / POST `/admin/interview/rubrics` | `RubricsResponse` / `SaveRubricRequest` → `RubricResponse` |
| F | GET / POST `/admin/interview/eligibility` | `ApplicationRef` query → `EligibilityStatusResponse` / `EligibilityRequest` → `EligibilityResponse` |
| F | GET `/admin/interview/evaluations` | `ApplicationRef` query → `EvaluationHistoryResponse` |
| F | POST `/interview/bookings/[id]/start` | `StartBookingRequest` → `EvaluationResponse` |
| F | GET / POST `/interview/bookings/[id]/evaluation` | Read form or saved result / `EvaluationSubmission` → `EvaluationResponse` |

## Hand-off

- All interview routes gate on `INTERVIEW_FEATURE_ENABLED=true`, use `allowMethods`, and check `requireInterviewWrite` on writes, including sign-in. Configure `INTERVIEW_PORTAL_ORIGIN` as the same origin serving the admin and portal. Client writes send `INTERVIEW_WRITE_HEADERS`, and JSON bodies use `Content-Type: application/json`. The guard compares the browser origin to the configured origin and requires a custom header. The pattern follows [OWASP CSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html). Use `requireAdmin` on leadership routes and B’s portal guard on candidate and interviewer routes. Use the returned admin session’s `adminSessionId` for audit entries.
- Validate request bodies and query parameters with Zod. New handlers use `InterviewApiError` and `sendInterviewError`. An inaccessible booking ID returns 404, a role denied at a route returns 403, stale versions return 409, invalid fields return 422, and throttling returns 429.
- Take period locks before reading mutable scheduling inputs or writing them. Use `withInterviewPeriod` for one period and `lockPeriods` for multi-period writes. Acquire the period catalog lock before taking period locks on period creation, ATS stage/deletion or roster updates spanning existing and future periods. Advancing `inputRevision` invalidates existing drafts. The first invitation or availability submission sets `geometryFrozenAt` in its transaction, which survives deletion of the associated application. Only geometry edits advance `gridVersion`, and availability writes advance only the owner’s `availabilityVersion` plus the period input revision. A preview reads a consistent snapshot. Evaluation start and submission use per-booking conditional writes with `BOOKING_TRANSITIONS`.
- B owns the portal guard in `database/db/models/interview/sessions.ts`. Export `getPortalSession(req)` returning a discriminated candidate principal with `participationId`, `periodId`, `role` and `expiresAt`, or an interviewer principal with `interviewerId`, `name`, `permittedRoles` and `expiresAt`, or null. Candidate guards recheck the current invitation version inside the period lock on mutations. C owns `readSchedulingSnapshot` and canonical New York time helpers. D owns `scheduleInterviews(snapshot, { now, maxStates })`, with an explicit clock and an incomplete result on budget exhaustion.
- B owns the outbox worker and typed enqueue API. Booking event keys are `booking:<bookingId>`, and recipients use `candidate:<participationId>` and `interviewer:<interviewerId>`. Render `BookingNoticePayload` from its snapshot. Cancellation can outlive its source application or booking. Invitation material uses the separate expiring ciphertext record. Workers recheck invitation state and suppress obsolete claims before provider dispatch. Pending and definitive failures are suppressible. Interrupted or ambiguous claims require reconciliation.
- The additive migration includes SQL-only constraints. Rehearse it after the prior PostgreSQL ATS schema and apply it before running the updated app, including when the interview switch is off. ATS lifecycle cleanup remains active when interviews are disabled, so application deletion still releases capacity and cascades interview history. Leave the switch off until the release checks in the implementation plan pass.

## Booking transitions

| Operation | Transition | Write conditions and effects |
| --- | --- | --- |
| Publish or assign | New booking → `SCHEDULED` | Hold the period lock. Validate current stage, role, availability and capacity. Write version 1 and commit the audit row and outbox entries with the booking. |
| Move or reassign | `SCHEDULED` → `SCHEDULED` | Hold the period lock. Match the supplied booking version and current status. Validate replacement capacity and advance the booking and period revisions. |
| Cancel | `SCHEDULED` → `CANCELLED` | Hold the period and participation locks before updating the booking by status and version. Block automatic scheduling for that application. Reopening clears that block without changing the cancelled booking. |
| Start | `SCHEDULED` → `IN_PROGRESS` | Match the signed-in interviewer, current status and supplied version. Pin the rubric and junior eligibility and advance the booking version. A repeated start by the eligible owner returns the pinned form. |
| Submit | `IN_PROGRESS` → `COMPLETED` | Match the signed-in interviewer and the status and version read in the transaction. Commit the evaluation and the booking version together. An identical replay returns the stored result. A changed replay returns 409. |

Start and submit use booking-level concurrency and record audit rows without changing the period revision or queuing mail. A start that reads mutable junior eligibility locks the participation before writing the booking. Publication and scoring audit rows use `ADMIN` with the admin session ID or `INTERVIEWER` with the interviewer ID and record status, version, interviewer, slot and participation. Completed assignments remain readable by their original active interviewer after a role removal. Live scoring actions require the currently permitted role. Rubric reads offer the initial version 1 until a role’s rubric is first pinned or edited. Pass the returned version when saving an edit.

## Worker and verification

See the [interview delivery runbook](interview-delivery.md) for worker configuration, credentials and delivery reconciliation.

Run the standard tests with `node --test tests/ats-*.test.cjs tests/interview-*.test.cjs`. The PostgreSQL checks run when `INTERVIEW_FOUNDATION_TEST_URL`, `INTERVIEW_ACCESS_TEST_URL`, `INTERVIEW_WAVE_TWO_TEST_URL`, and `INTERVIEW_WAVE_THREE_TEST_URL` point to separate, fresh databases on a disposable local PostgreSQL socket. Start PostgreSQL with a socket directory created by `mktemp -d /tmp/build-interview-pg.XXXXXX` and name each database `build_interview` or `build_interview_<suffix>`. For each database, create the prior PostgreSQL schema from the Prisma schema at `af6ac0f`, load [the pre-migration synthetic applications](../tests/fixtures/interview-prior-ats.sql), then apply [the interview migration](../database/db/schemas/migrations/20261219000000_add_interviews/migration.sql) and [the calendar indexes](../database/db/schemas/migrations/20261219001000_index_interview_calendars/migration.sql), each in its own transaction. Pass the socket directory as the `host` parameter in each Prisma connection URL. The invitation journey injects a fake provider.
