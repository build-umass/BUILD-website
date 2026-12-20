# Interview access and delivery

Set these server-side values only for an environment where leadership is ready to test the interview feature.

| Setting | Value |
| --- | --- |
| `INTERVIEW_FEATURE_ENABLED` | `true` to enable interview routes and admin settings |
| `INTERVIEW_PORTAL_ORIGIN` | Exact HTTPS origin of the portal and admin dashboard |
| `INTERVIEW_CREDENTIAL_KEY` | Random 32-byte key encoded as 64 hexadecimal characters |
| `INTERVIEW_DELIVERY_KEY` | A separately managed random 32-byte key encoded as 64 hexadecimal characters |
| `INTERVIEW_WORKER_SECRET` | Separate random 32-byte bearer secret encoded as 64 hexadecimal characters |
| `RESEND_API_KEY`, `ATS_FROM_EMAIL` | Existing recruiting provider configuration |

Use an authenticated scheduler to `POST /api/internal/interview/deliver` with `Authorization: Bearer <INTERVIEW_WORKER_SECRET>`. Each call processes up to eight ready notices. Start with a one-minute interval and use provider acceptance, retry backlog and uncertain counts to review capacity on the deployment platform. The worker route is implemented. Its production trigger still needs to be configured with the deployment owner.

The Pipeline queues up to ten new invitations per request. “Queued” means PostgreSQL has stored an invitation and a delivery intent together. Past ATS interview sends remain in the original ledger, and eligible applications associated with accepted, interrupted or uncertain older sends are excluded from automatic new invitations. Review their state before explicitly reissuing.

Provider rejections retry with bounded backoff. An interrupted send is marked uncertain after fifteen minutes. The worker will not automatically resend it. The outbox can verify provider acceptance separately from a successful booking or queue request. Do not log the provider request body. [Resend idempotency](https://resend.com/changelog/idempotency-keys)

## Reconcile delivery

Use the same worker bearer credential to `GET /api/internal/interview/reconcile`. It lists up to 50 uncertain events, oldest first, including event ID, revision, recipient and claim time. Verify the event in Resend before choosing a resolution. The list omits rendered messages and invitation secrets.

`PATCH /api/internal/interview/reconcile` with JSON `{"action":"accepted","noticeId":"<id>","providerId":"<resend-id>","confirm":true}` to record provider acceptance. Use `{"action":"suppress","noticeId":"<id>","confirm":true}` after review to stop that delivery and allow a later booking revision to proceed. For invitations, the admin delivery section can explicitly issue a new code for one application after reconciliation.

Treat credential key rotation as a planned interruption to outstanding candidate codes. Retain the delivery key until pending invitation messages from that key have been sent, suppressed or expired. Session cookies are opaque and use the system’s separate portal session store.

The authentication limits are shared in PostgreSQL across instances. Use synthetic accounts in staging to verify the source limit accommodates concurrent campus sign-ins. The worker periodically removes expired counters and sessions. On Vercel the source limit uses the platform-provided client IP. On direct installations it uses the connection address, which can be shared by an upstream proxy. [Vercel request headers](https://vercel.com/docs/headers/request-headers) [OWASP authentication guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
