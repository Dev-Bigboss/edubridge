import { describe, expect, it } from "vitest";
import { AdminPaymentPage, PaymentDetail, PaymentList } from "@/lib/api/schemas/payments";
import { toAdminPage, toLearnerPayments, toPaymentDetail, type BackendPayment } from "./payments";

// Fields as documented for GET /payments on 28 Dec 2026.
const paid: BackendPayment = {
  id: "p1",
  reference: "ref-1",
  provider: "mock",
  amount: 15000,
  currency: "usd",
  status: "succeeded",
  customerEmail: "kemi@example.com",
  userId: "u1",
  description: "ICAN Skills · Evening cohort",
  metadata: { cohortId: "c1" },
  paidAt: "2027-01-02T10:00:00.000Z",
  refundedAmount: 5000,
  createdAt: "2027-01-02T09:59:00.000Z",
};
const abandoned: BackendPayment = { ...paid, id: "p2", status: "canceled", paidAt: null, refundedAmount: 0 };

describe("live payments", () => {
  it("lists a learner's payments without abandoned attempts", () => {
    const list = PaymentList.parse({ items: toLearnerPayments([paid, abandoned]) });
    expect(list.items.map((p) => p.id)).toEqual(["p1"]);
    expect(list.items[0]).toMatchObject({ status: "CAPTURED", refunded_amount: 5000, breakdown: { currency: "USD", total: 15000 } });
  });

  it("builds the admin page and the payment detail", () => {
    const page = AdminPaymentPage.parse(toAdminPage([paid, abandoned], 2, null));
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ learner: { email: "kemi@example.com" }, cohort_id: "c1" });
    expect(page.sums).toEqual({ captured: 15000, refunded: 5000 });
    expect(PaymentDetail.parse(toPaymentDetail(paid)).cohort_id).toBe("c1");
  });
});
