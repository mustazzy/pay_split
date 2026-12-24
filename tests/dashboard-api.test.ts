import { afterAll, describe, expect, it } from "vitest";
import { GET as dashboardGET } from "@/app/api/v1/dashboard/route";
import { getDashboardMetrics } from "@/lib/dashboard/service";
import { apiRequest, registerVerifiedUser } from "./helpers/auth";
import { createTestDb } from "./helpers/db";

const { db, client } = createTestDb();

afterAll(async () => {
  await client.end({ timeout: 5 });
});

describe("GET /api/v1/dashboard", () => {
  it("requires a customer session", async () => {
    const response = await dashboardGET(
      apiRequest("/api/v1/dashboard"),
    );
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe("UNAUTHORIZED");
  });

  it("returns the signed-in customer's authoritative dashboard metrics", async () => {
    const user = await registerVerifiedUser(db);
    const response = await dashboardGET(
      apiRequest("/api/v1/dashboard", { cookies: user.cookie }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    const expected = await getDashboardMetrics(user.user.id);
    expect(body.data).toMatchObject({
      summary: expected.summary,
      wallets: expected.wallets,
      splitActivity: expected.splitActivity,
      recentTransactions: expected.recentTransactions,
      expectedDates: expected.expectedDates,
      prompts: expected.prompts,
      runNow: expected.runNow,
    });
    expect(body.data.summary).toMatchObject({
      salaryReceivedThisPeriodMinor: 0,
      totalSuccessfullyAllocatedMinor: 0,
      totalWalletBalanceMinor: 0,
      salaryRemainingMinor: 0,
    });
  });
});
