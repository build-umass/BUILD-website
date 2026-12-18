# Applicant tracking system

The Pipeline and ATS settings tabs live in the existing `/admin` dashboard and use its existing NextAuth session. The implementation uses the Pages Router, Prisma/PostgreSQL, React state, Tailwind, Zod, and Resend REST API. No dependencies were added.

## Database rollout

Generate the client with `npx prisma generate`. Apply the database change **before** starting the updated application: Prisma now expects ATS columns when reading applications, including through the existing admin endpoints.

For an existing PostgreSQL database matching the previous schema, apply `database/db/schemas/migrations/20261107000000_add_ats/migration.sql` once. With `DATABASE_URL` exported in the shell and a backup available:

```sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f database/db/schemas/migrations/20261107000000_add_ats/migration.sql
npx prisma generate
```

The migration adds fields to both application tables, a pipeline-stage enum, score constraints, stage indexes, and email template/delivery tables. It preserves all application answers. Existing rows receive `APPLIED`, `starred = false`, empty notes, and null scores; new submissions get the same defaults. No historical confirmation emails are sent.

The repository's older `20251115203127_add_application_status` migration contains SQLite SQL despite the current PostgreSQL datasource. It has been preserved. Do not run the complete historical migration chain against PostgreSQL without reconciling/baselining that history. If the target uses Prisma migration tracking, reconcile its baseline and record the applied ATS migration as part of deployment; do not run the SQL a second time. The existing `prisma db push` development workflow can create a fresh disposable database, but does not install the migration's database-level score checks.

## Seed a local database

Use Node.js 24 LTS in both terminals. In the BUILD-website repository, run `npm ci` to install the locked Prisma 6 CLI, then start the local database:

```sh
./node_modules/.bin/prisma dev
```

You can also use a dedicated PostgreSQL database running on your machine. In a second terminal, change to the same repository directory and copy the local connection URL into `ATS_TEST_DATABASE_URL`:

```sh
export ATS_TEST_DATABASE_URL='paste the local database URL here'
DATABASE_URL="$ATS_TEST_DATABASE_URL" ./node_modules/.bin/prisma db push &&
  npm run seed:ats &&
  DATABASE_URL="$ATS_TEST_DATABASE_URL" RESEND_API_KEY='' ATS_FROM_EMAIL='' npm run dev
```

Check that the pasted URL points to your local test instance before running `db push`. The seed command requires the explicit test URL, accepts only loopback PostgreSQL URLs, and refuses to run with `NODE_ENV=production`.

The explicit local Prisma binary keeps these commands on the repository's installed version. If the binary is missing or npm reports `Missing script: "dev"`, check your working directory and run `npm ci` from BUILD-website.

For a direct PostgreSQL URL, keep the scheme `postgresql://` or `postgres://`. If Prisma Dev's local PostgreSQL endpoint reports `prepared statement already exists`, set `pgbouncer=true` and `connection_limit=1` on the local URL and restart Next.js. Preserve any existing query parameters. An exported `DATABASE_URL` takes precedence over both `.env.local` and `.env`.

The seed adds one synthetic Software Developer and one synthetic Product Manager to each pipeline stage. Use the `[Test]` cards to try moves, star and answer filters, review notes, and optional scores. Rerunning the seed fills in missing fixtures and keeps edits on existing fixtures. All fixture addresses use `example.test`, and the seed writes directly to the database without triggering confirmation emails.

## Email configuration

Set both server environment variables:

```env
RESEND_API_KEY=your-resend-api-key
ATS_FROM_EMAIL="BUILD UMass <recruiting@your-verified-domain.example>"
```

Use a verified sender/domain permitted by your Resend account. The existing contact-form sender and `PERSONAL_EMAIL` are unchanged. ATS settings displays an email configuration notice when either variable is absent; saving templates still works.

For a local Resend delivery test, use `ATS_FROM_EMAIL="BUILD UMass <onboarding@resend.dev>"` and a Resend sending key in the Git-ignored `.env.local`. Restart the app with the local test database selected. Submit a synthetic application using `delivered@resend.dev` or the email address on your Resend account. To test interview and offer emails, move that applicant to the matching stage and confirm that it is the only eligible recipient before using the corresponding Pipeline control. Check the resulting deliveries in the [Resend dashboard](https://resend.com/emails). Use a verified domain before enabling email for real applicants.

New applications attempt a confirmation only after their database write succeeds. A failed confirmation is logged without turning a successful submission into an error. Confirmations do not have an automatic background retry worker.

There are four plain-text templates: interview and offer for each of Software Developer and Product Manager. Supported placeholders are `{{fullName}}`, `{{firstName}}`, `{{position}}`, and `{{email}}`. Add scheduling instructions or offer next steps before sending. Template edits apply to newly claimed notifications. Retries keep the original recipient, subject, and message but use the current sender and API key.

Pipeline controls send up to ten eligible notifications per click, with a Continue button when more candidates remain. They target **all candidates in Interview or Offer**, across both roles, regardless of board filters. The backend rechecks the candidate's stage before claiming delivery and selects the template for their role. Requests are paced for Resend and have a 60-second route budget; configure hosting to honor that duration.

The `ats_email_deliveries` table is an independent, durable ledger keyed by role, application ID, and message kind. It retains the sender, recipient, rendered subject/body, status, provider ID, and timestamps even when an application is deleted:

- `sent`: Resend accepted the message; never resent automatically.
- `failed`: a definitive provider rejection; the send button can retry with the current sender and API key. Changing the sender changes the idempotency key. New applicants are attempted first, then the oldest failures.
- `uncertain`: a timeout, ambiguous provider response, or failed persistence after possible acceptance. Not retried automatically.
- `sending`: a request owns the delivery claim. Interrupted requests remain reserved and are not reclaimed automatically.

Concurrent clicks cannot claim the same delivery twice. Resend idempotency keys supplement the database ledger; the ledger remains authoritative after the provider's key expires. For uncertain or stale sending rows, an operator must reconcile the provider logs before changing the record. Do not clear claims simply to make the send button retry: the provider may already have accepted the message. A sent status denotes provider acceptance, not inbox delivery. No actual emails are sent by the test suite.

## Review workflow

Stages are Applied → Resume Review → Interview → Final Review → Offer → Hired. Drag a card or use its stage menu, including on touch devices or with a keyboard. Updates are optimistic, with rollback and an error message on failure. Other admins' changes refresh every 20 seconds while the tab is visible; Refresh loads them immediately.

The candidate profile includes all stored application answers, resume and email, stage, a shared star, shared internal notes, and optional reviewer/technical scores. Scores use a **0–100** scale; blank means not assessed. These are shared leadership fields, not separate per-reviewer evaluations.

The Product Managers and Software Developers tabs each show their own pipeline. Each column has independent filters for search, grad year, hours per week, application answers, and stars. Switching tabs preserves each role's filters. Final Review, Offer, and Hired also show technical scores on cards and offer a minimum score filter. Unscored applicants do not satisfy that filter, including when the minimum is zero. Grad Year matches an exact year, and Hours Per Week matches one of the ranges from the application form. Clear column filters resets only that stage. Text answers match case-insensitive substrings, numeric answers match exactly, and Boolean answers accept yes/no or true/false.

The existing waitlist, application tables, availability toggles, exports, and deletion controls remain available. This change implements the PRD's FR-01–FR-18. Interview scheduling, calendar integration, volunteer accounts, and separate interviewer permissions are outside those functional requirements and are not added here.

## Verification

```sh
node --test tests/ats-*.test.cjs
npm run lint
npm run build
```

Tests use Node's built-in runner and the installed TypeScript compiler, with isolated database/provider substitutes. They cover complete answer mapping, typed filters, score and mutation validation, authenticated endpoints, concurrent claims, retries, ambiguous delivery outcomes, batch fairness, role templates, and application success despite email failure. The PostgreSQL migration was also applied to a temporary database containing pre-existing synthetic applications, and the production build was browser-tested against that isolated database.
