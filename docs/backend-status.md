# EduBridge backend status (updated 1 January 2027)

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

## Fixed (rechecked 1 January 2027)

- Verify no longer breaks paid booking holds; the instructor's accept works after it.
- The Stripe webhook now marks payments as paid.
- New bookings start as `PENDING_PAYMENT` and instructors only see them after payment. The app now handles this status.
- Join links now use `meet.edulms.app`.
- The catalogue loads quickly (it once hung for minutes).

## Bugs to fix

1. Old unpaid test payments are still "pending". Not rechecked: whether starting a new checkout now cancels the earlier unpaid one.
2. Design Systems still costs $300 in the catalogue, but the cohort checkout charges $120.
3. Seeded thumbnails still use `cdn.edulms.example` (20 of 20), and profile photos still point to `localhost`.
4. "1:1 Business Strategy & Case Interview Prep" still has no price.
5. Not rechecked: instructors can be approved from DRAFT, without submitting an application.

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
