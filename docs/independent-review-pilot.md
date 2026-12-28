# Independent Review pilot

Base commit: 0afa318729a45bcb447a203f15574c3baa2013c6 on neon-postgres-app.

This is a product hypothesis. This pilot has no evidence of market demand or time savings.

## Scope

A review accepts one explicitly previewed plain-text snapshot. Paste a selected document excerpt, transcription of a chart, or values from a table. Selecting an authored DM or board message, or a published post, offers the corresponding text as an editable starting point. Snapshot version, method, textual source references and categories are required. Attachments, URLs, source identifiers, original conversations, external transfers, public publication, AI assistance, additional reviewers, arbitration and additional rounds are deferred. No review payload goes through the forward service, the feed, agent memory or scheduled jobs.

## Access

| Participant | Before acceptance | After acceptance, before reveal | After reveal |
| --- | --- | --- | --- |
| Nonparticipant or revoked member | Denied | Denied | Denied |
| Organizer | Own snapshot | Snapshot, roster and submission status | Both first assessments, discussion and resolution |
| Reviewer A or B | Invitation metadata | Snapshot and own draft or submitted assessment | Both first assessments, discussion and resolution |

Only the organizer can reveal, archive, or revoke. Both active reviewers must have submitted before explicit disclosure. A pending invitation cannot access a snapshot. The organizer proposes an immutable resolution. Each human reviewer records one immutable approval or disagreement. Both approvals are needed for the agreed state. Archive locks writes while preserving the same access controls. Export is a local-download-only projection with a fresh authorization check when downloaded. Published sharing and third-party exports require a separate consent workflow before implementation. Already downloaded or copied material cannot be recalled.

The Worker verifies Firebase identity before dispatch, checks invitees against the caller's Firestore following list, and sends a parameterized query using a dedicated database login. The login gets execute on one SECURITY DEFINER function and no table grants. RLS is enabled on every table with no policies for the runtime role. The definer performs authorization and stage checks before projecting results. Worker responses are no-store. Browser-state clearing on tab hide or account switch is defense in depth; it cannot retract data already delivered.

## Limits

The route is closed unless `REVIEW_ALLOWED_UIDS` names the account (uids separated by commas, `*` for everyone). Set it as a Worker secret: the repository is public, and a deploy keeps secrets. Both reviewers must be listed too. Removing an account closes its existing reviews to it. `REVIEW_LIMITER` allows 60 requests a minute per account, counted per Cloudflare location, so it is approximate. `004_independent_review_limits.sql` caps an organizer at 20 new reviews in 24 hours and a review at 200 comments; run `db/tests/independent_review_limits.sql` after it.

## Staging migration and rollback

1. Use a blank staging database and a separate Worker. Dry-run the migration in a transaction and roll it back, then apply it with the migration-owner credential.
2. Provision a dedicated staging LOGIN through the approved secret manager and grant it only neon_review_api on the staging cluster. Configure NEON_REVIEW_DATABASE_URL as a secret on the staging Worker. Never use the feed login.
3. Set INDEPENDENT_REVIEW_ENABLED=true on the staging Worker, VITE_INDEPENDENT_REVIEW=true in the staging build, and VITE_REVIEW_WORKER_URL to the staging Worker. Configure only staging CORS/Firebase test accounts. Keep the production flags unset.
4. Run db/tests/independent_review.sql with the migration owner on that blank database. Its fixtures and temporary role grant roll back. Run typecheck, test, test:rules and build. Use synthetic users in desktop and mobile to verify invitation, privacy across navigation/refresh, explicit reveal, disagreement/consensus, export and revocation.
5. To pause creation set INDEPENDENT_REVIEW_ENABLED=false, keeping the Worker secret and UI available for authorized reads and exports. To roll back the application, redeploy the preceding builds and retain the additive schema and records. Removing any stored review data is a separate retention decision. No production changes without separate approval.

### Isolated review preview (integration branch)

The review browser client requires an explicit `VITE_REVIEW_WORKER_URL`; no feed/task/Pipedream fallback. A Vercel integration preview must pass `validateReviewStaging` with `VITE_REVIEW_STAGING=true`, `VITE_REVIEW_FIREBASE_PROJECT_ID`, `VITE_REVIEW_FIREBASE_API_KEY` (public web config), `VITE_REVIEW_FIREBASE_APP_ID`, `VITE_REVIEW_WORKER_URL` and `VITE_INDEPENDENT_REVIEW=true`. Leave `VITE_NEON_FEED`, task/integration URLs and model key defaults disabled. Verify the Firebase project is allocated for synthetic staging and has the current rules before using it; non-production name alone is not proof.

The separate `worker/wrangler.review-staging.toml` selects only `potok-neon-staging` and the review-only entry point, without cron or external bindings. Set the verified test project in both `FIREBASE_PROJECT_ID` and `REVIEW_STAGING_FIREBASE_PROJECT_ID`, restrict `ALLOWED_ORIGINS` to the actual immutable Vercel preview, and use the dedicated `NEON_REVIEW_DATABASE_URL` staging login. Review creation is disabled by default. A wrong database endpoint, identity project, emulator configuration or origin locks the route before upstream access. Do not change the live `worker/wrangler.toml`. The endpoint pin must be reviewed if the existing staging compute identity changes.

Run `npm ci`, `npm run typecheck`, `npm test`, `npm run test:rules`, `npm run build` and `cd worker && npm ci && npm run typecheck` from a clean checkout. SQL test fixtures inside `db/tests/independent_review.sql` roll back, including the temporary grant. The calculation fixture uses 19.9/20.0/20.1 and retains the original >20 criterion (1/3) versus >=20 (2/3). Run actual O/A/B browser E2E before enabling any live access.

Rollback: leave review data intact, disable review creation on the Worker and redeploy the preceding client/Worker versions. Never route a staging request to a live Worker or change production Firebase to bypass the test-project limit.
