import { describe, expect, it } from "vitest";
import {
  createHePaidClient,
  HePaidError,
  listHePaidVirtualAccountTransactions,
  verifyHePaidTransaction,
} from "@/lib/hepaid";

const SECRET = "hp_test_sk_unitsecret123";
const BASE_URL = "https://hepaid.test/v1";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface RecordedCall {
  url: string;
  init: RequestInit | undefined;
}

function makeClient(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) {
  const calls: RecordedCall[] = [];
  const client = createHePaidClient({
    baseUrl: BASE_URL,
    secretKey: SECRET,
    timeoutMs: 100,
    fetchImpl: async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push({ url, init });
      return handler(url, init);
    },
  });
  return { client, calls };
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
  return (init?.headers ?? {}) as Record<string, string>;
}

function transactionDto(overrides: Record<string, unknown> = {}) {
  return {
    id: "0192e0a1-0b6c-7a10-8000-0a1b2c3d4e09",
    reference: "va-MNFY-04-20261014094500-000170",
    mode: "Test",
    status: "Succeeded",
    amount: 2_300_000,
    currency: "NGN",
    amountPaid: 2_300_000,
    amountRefunded: 0,
    fee: 46_000,
    feeBearer: "Organization",
    amountDue: 2_300_000,
    paidAt: "2026-11-01T15:31:35+00:00",
    failureReason: null,
    source: "VirtualAccount",
    virtualAccountId: "0192e0a1-0b6c-7a10-8000-0a1b2c3d4e08",
    walletId: null,
    createdAt: "2026-11-01T15:31:35+00:00",
    sender: {
      accountName: "BOLA ADE",
      accountNumber: "0123456789",
      bankCode: "057",
      sessionId: "090405261101163134000000000033",
    },
    ...overrides,
  };
}

describe("HePaid transactions client", () => {
  it("lists virtual account credits with pagination and parses transactions", async () => {
    const { client, calls } = makeClient(() =>
      jsonResponse({
        success: true,
        data: {
          items: [transactionDto()],
          page: 2,
          pageSize: 25,
          totalCount: 1,
        },
        error: null,
      }),
    );

    const page = await listHePaidVirtualAccountTransactions(
      client,
      "salary_user_1",
      { page: 2, pageSize: 25 },
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `${BASE_URL}/virtual-accounts/salary_user_1/transactions?page=2&pageSize=25`,
    );
    expect(calls[0].init?.method).toBe("GET");
    expect(calls[0].init?.body).toBeUndefined();
    expect(headersOf(calls[0].init)).toMatchObject({
      Authorization: `Bearer ${SECRET}`,
      Accept: "application/json",
    });

    expect(page).toMatchObject({
      page: 2,
      pageSize: 25,
      totalCount: 1,
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      id: "0192e0a1-0b6c-7a10-8000-0a1b2c3d4e09",
      reference: "va-MNFY-04-20261014094500-000170",
      status: "Succeeded",
      amount: 2_300_000,
      fee: 46_000,
      feeBearer: "Organization",
      virtualAccountId: "0192e0a1-0b6c-7a10-8000-0a1b2c3d4e08",
      sender: {
        accountName: "BOLA ADE",
        accountNumber: "0123456789",
        bankCode: "057",
        sessionId: "090405261101163134000000000033",
      },
    });
  });

  it("rejects invalid pagination before calling HePaid", async () => {
    const { client, calls } = makeClient(() =>
      jsonResponse({ success: true, data: { items: [] } }),
    );

    await expect(
      listHePaidVirtualAccountTransactions(client, "salary_user_1", {
        page: 0,
        pageSize: 10,
      }),
    ).rejects.toMatchObject({
      name: "HePaidError",
      code: "invalid_request",
    });
    await expect(
      listHePaidVirtualAccountTransactions(client, "salary_user_1", {
        page: 1,
        pageSize: 101,
      }),
    ).rejects.toBeInstanceOf(HePaidError);
    await expect(
      listHePaidVirtualAccountTransactions(client, "   "),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(calls).toHaveLength(0);
  });

  it("verifies a transaction with POST and a fresh idempotency key", async () => {
    const { client, calls } = makeClient(() =>
      jsonResponse({
        success: true,
        data: transactionDto({ status: "Pending" }),
        error: null,
      }),
    );

    const transaction = await verifyHePaidTransaction(
      client,
      "va-ref/1",
      "verify-key-1",
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `${BASE_URL}/transactions/va-ref%2F1/verify`,
    );
    expect(calls[0].init?.method).toBe("POST");
    expect(calls[0].init?.body).toBeUndefined();
    expect(headersOf(calls[0].init)).toMatchObject({
      Authorization: `Bearer ${SECRET}`,
      "Idempotency-Key": "verify-key-1",
    });
    expect(transaction).toMatchObject({
      id: "0192e0a1-0b6c-7a10-8000-0a1b2c3d4e09",
      status: "Pending",
      amount: 2_300_000,
    });

    await expect(
      verifyHePaidTransaction(client, "va-ref/1", ""),
    ).rejects.toMatchObject({ code: "idempotency_key_required" });
    expect(calls).toHaveLength(1);
  });

  it("maps malformed provider payloads to invalid_response", async () => {
    const { client } = makeClient(() =>
      jsonResponse({
        success: true,
        data: { items: [{ id: "missing-fields" }] },
        error: null,
      }),
    );

    await expect(
      listHePaidVirtualAccountTransactions(client, "salary_user_1"),
    ).rejects.toMatchObject({
      name: "HePaidError",
      code: "invalid_response",
    });
  });
});
