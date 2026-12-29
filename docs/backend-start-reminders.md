# Reminders for when backend implementation starts

Read this before the backend work begins and again before switching the app off mock data.
Tick items off, or move them into the backend guide once they're handled.

## Decide before building

- [ ] **Instructor approval queue counts people who haven't submitted onboarding.**
  A newly registered instructor gets `approval_status: PENDING` straight away, so they appear in
  the admin approval queue, the pending count and the dashboard's "Applications" item with nothing
  to review. Proposed fix: only count and list instructors whose `onboarding_status` is `COMPLETED`
  (or set approval to `PENDING` on onboarding submit, not on registration).
  Affects `admin-users.yaml` (`/admin/users`, `pending_approvals`), `reports.yaml` (dashboard
  attention list) and the tests in `src/mocks/handlers/admin-users.test.ts` and `reports.test.ts`,
  which currently expect 2 (the applicant and the "New Instructor" demo account).
  Noted 26 Nov 2026.

## Check when wiring the real API

Live backend: https://edulms.waheedianho.com.ng/api-docs (API base `https://edulms.waheedianho.com.ng/api/v1`; the old Render server is retired). It does not
follow our contracts, so calls go through the adapter in `src/lib/api/live/routes.ts`. Switch modules on
with `NEXT_PUBLIC_LIVE_MODULES` (now: `auth`; `catalog` = categories, modalities, trainings list and detail, checkout cohort; `enrolments` = My trainings; `notifications` = bell and list). `admin` = admin catalogue, trainings, users and approvals, pricing rules, cohorts. `onboarding` = learner and instructor onboarding; `files` = uploads and signed links; `account` = change password; `sessions` = instructor schedule and attendance. With `auth` live, email confirmation, password reset and sign-in use 6-digit emailed codes, and Google sign-in starts at the backend. With `enrolments` live, free and paid cohorts can be joined (Stripe test mode), and `sessions` also covers one-on-one bookings and availability. `enrolments`, `notifications`, `admin`, `onboarding` and `files` need sign-in, so switch them on together with `auth`.

- [x] Backend login 500 fixed (29 Dec 2026).
- [ ] `POST /payments/{reference}/verify` marks authorised booking holds as failed; we skip verify for bookings. Remove the skip once fixed.
- [ ] Stripe webhook doesn't update payment status; unpaid bookings reach instructors; abandoned checkouts aren't voided.
- [ ] Bookings lack learner/instructor names; cohort price ($120) differs from catalogue ($300) for Design Systems.
- [ ] Remove the test data listed in the backend guide (29 Dec section) before launch.
- [ ] Session is bearer tokens; the refresh token sits in localStorage. Ask for httpOnly cookies before launch.
- [ ] No terms/privacy consent on register (ONB-4); `consent_required` is always false for now.
- [ ] Email verification and password reset use a 6-digit emailed code, not a link: those screens need a code step.
- [ ] `/users/me` has no role; roles come from the sign-in response. Ask for `roles` and onboarding status on `/users/me`.
- [x] Prices: catalogue and pricing are whole units, payments and bookings are minor units (confirmed 29 Dec; handled by `toMinor`/`toMajor`).
- [ ] Trainings have no slug or summary; we link by id and use the first sentence of the description. Ask for both.
- [ ] `GET /trainings/{id}` and `GET /cohorts` answer without a token but the docs say bearer; confirm they stay public for guests.
- [ ] Cohorts have dated sessions, not a weekly schedule or timezone; we show the pattern in UTC. Ask for the schedule timezone and `minEnrolment` (COH-5).
- [ ] Catalogue loads up to 100 trainings and filters in the browser; switch to backend filters before it grows.
- [ ] Enrolments have no price or payment yet: My trainings shows "Enrolled on" and no receipt link until payments exist.
- [ ] No getting-ready checklist (ONB-5) on enrolments; the card hides it.
- [ ] Notifications: no unread-count endpoint (we count unread in-app items, max 100 per call); type list is smaller than ours; ask for an in-app `link` in `metadata`.
- [ ] Admin gaps (the app says "isn't available yet"): unpublish a training, edit a format, suspend/reactivate/reset access/impersonate a user, cohort minimum enrolment, changing a cohort's weekly pattern after creation.
- [ ] Training summary is stored in `metadata._summary`; ask for a real `summary` field. Duration is required by the backend, so "open-ended" saves as 1 hour.
- [ ] Category fields are saved as `metadataConfig.fields` (our array). Older categories use `{ fields: { key: type } }`; agree one format.
- [ ] Cohort recurrence `daysOfWeek`: we send 0 = Sunday to 6 = Saturday. Confirm.
- [ ] Formats have no pricing units; we assume Cohort = per seat, One-on-one = per hour or per session.
- [ ] Admin user list, instructor list and pricing rules load up to 100 and filter in the browser. User detail has no enrolment stats, payments or audit history yet.
- [ ] Instructor documents are URLs, not our scanned uploads, so they don't show in the application review yet.
- [ ] Onboarding is one POST on the backend, so steps are kept in the browser until Submit. Ask for draft saving per step (ONB-6: come back later on another device).
- [ ] No payouts on the backend: the payout step is marked done without a provider. Instructors have no payout account until this exists.
- [ ] `PUT /users/{id}` only changes name; timezone and country are only set by the onboarding submit. Ask for a profile update endpoint.
- [ ] Uploaded files are not virus-scanned; we mark them clean. Ask for scanning (NFR security) before launch.
- [ ] Google sign-in: the deployed backend sends Google `redirect_uri=http://localhost:5000/api/v1/login/google/callback`, so it can't work outside a developer's machine. After the callback it must redirect to `{app}/auth/google/callback#accessToken=...&refreshToken=...` (or `?error=CODE`); we read either query or fragment. It takes no role, so new Google accounts start as learners.
- [ ] Attendance: we guessed the shape of `GET /sessions/{id}/attendance` (an array of `{ learnerId, learner: { name }, status, notes }`); the docs don't describe it. Our LATE is sent as PRESENT with `notes: "LATE"`. The roster comes only from that endpoint, so learners without a mark may not show until the backend lists all enrolled learners.
- [ ] Instructor schedule is built from `GET /cohorts?instructorId=me` with sessions; confirm the filter and that cohorts include their sessions. No 1:1 sessions until bookings exist.
- [ ] Signed links only work for files uploaded from the same browser (we keep the storage key locally). Ask for the key, or a signed URL, on every file the API returns.
- [ ] `.env` has `NEXT_PUBLIC_API_BASE_URL=https://edu-bridge.waheedianho.codes/` with no `/api/v1`.
  The contracts and `.env.example` use the `/api/v1` base path; confirm which the backend serves.
- [ ] Zoom account: cloud recording with audio transcription turned on, or there are no transcripts (REC-4).
- [ ] Financial records are kept 7 years after an account is deleted; confirm for the launch countries.

## Before launch (demo mode only)

- [ ] Set `NEXT_PUBLIC_API_MOCKING` off in every deployed environment. The demo accounts panel and
  "Reset demo data" on the login page only show in mock mode.
- [ ] Remove the internal proposal page at `/proposals/instalments` once the product owner decides.
