# EduBridge backend status (29 December 2026)

API: https://edulms.waheedianho.com.ng/api/v1. Tested end to end with the seed data, using Stripe test mode.

## Connected and working

- Sign-up, email confirmation, sign-in with the emailed code, password reset, Google sign-in, change password
- Learner and instructor onboarding, file uploads
- Catalogue: categories, modalities, trainings list and detail
- Free cohort enrolment and paid cohort checkout
- My trainings, notifications
- One-on-one bookings: slots, quote, free and paid booking, instructor accept, decline and propose a new time, learner accepts or declines the new time
- Instructor availability and exceptions, schedule, attendance
- Payments: learner list and detail, admin list, refunds
- Admin: catalogue, trainings, users, instructor approvals, pricing rules, cohorts, bookings

## Bugs to fix

1. `POST /payments/{reference}/verify` marks paid booking holds as "failed", and a failed hold can't be captured. The app skips verify for bookings for now.
2. The Stripe webhook doesn't update payments; they stay "pending".
3. Instructors see booking requests before the learner has paid. Accepting one fails with "no payment_intent to capture".
4. Starting a new checkout doesn't cancel the earlier unpaid one.
5. Design Systems costs $300 in the catalogue, but checkout charges $120.
6. Seeded images, join links and profile photos point to `*.example` and `localhost` addresses that don't load.
7. "1:1 Business Strategy & Case Interview Prep" has no price.
8. Instructors can be approved from DRAFT, without submitting an application.

## Changes needed

- Return learner and instructor names on bookings. `GET /one-on-one/bookings` and `GET /one-on-one/bookings/{id}` only send `learnerId` and `instructorId`. Please add `learner { id, name }` and `instructor { id, name }`, like `training { id, title }`.
- Document the unit for each money field. Prices are whole units; payments are minor units.
- Return a link for private uploads that admins can open (credential files).
- Sign-in in cookies instead of the response body (later).

## Not built yet (the app shows "Coming soon")

- Reschedule and cancel a booking
- Messages
- Recordings and resources
- Feedback and reviews
- Earnings and payouts
- Dashboard figures and reports
- Platform settings and audit log
- Notification preferences and privacy settings
- Recommendations
- Payment breakdown and receipts
- Minimum notice before a booking

The full details, including the IDs of test data to remove, are in `EduBridge-LMP-backend-API-guide.docx` (29 December section).
