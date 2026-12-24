import { describe, expect, it } from "vitest";
import {
  createHePaidClient,
  HePaidError,
  listHePaidBanks,
  listHePaidTransfers,
  createHePaidTransfer,
  getHePaidTransfer,
  resolveHePaidBankAccount,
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

function transferDto(overrides: Record<string, unknown> = {}) {
  return {
    id: "0192e0a1-0b6c-7a10-8000-0a1b2c3d4e09",
    reference: "trf:allocation-1",
    batchReference: null,
    sourceWallet: null,
    mode: "Test",
    status: "Pending",
    amount: 150_000,
    currency: "NGN",
    fee: 5_000,
    recipient: {
      bankCode: "058",
      bankName: "GTBank",
      accountNumber: "0123456789",
      accountName: "ADA OBI",
    },
    narration: "Rent payment",
    metadata: { allocationId: "allocation-1" },
    gateway: null,
    failureReason: null,
    productId: "0192e0a1-0b6c-7a10-8000-0a1b2c3d4e02",
    organizationId: "0192e0a1-0b6c-7a10-8000-0a1b2c3d4e01",
    createdAt: "2026-11-01T15:31:35+00:00",
    completedAt: null,
    ...overrides,
  };
}

describe("HePaid transfers client", () => {
  it("lists banks with currency and parses bank codes", async () => {
    const { client, calls } = makeClient(() =>
      jsonResponse({
        success: true,
        data: [
          { code: "058", name: "GTBank", logoUrl: "https://cdn.test/gt.png" },
          { code: "035", name: "Wema Bank", logoUrl: null },
        ],
        error: null,
      }),
    );

    const banks = await listHePaidBanks(client, "ngn");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BASE_URL}/banks?currency=NGN`);
    expect(calls[0].init?.method).toBe("GET");
    expect(calls[0].init?.body).toBeUndefined();
    expect(headersOf(calls[0].init)).toMatchObject({
      Authorization: `Bearer ${SECRET}`,
      Accept: "application/json",
    });
    expect(banks).toEqual([
      { code: "058", name: "GTBank", logoUrl: "https://cdn.test/gt.png" },
      { code: "035", name: "Wema Bank", logoUrl: null },
    ]);

    await expect(listHePaidBanks(client, "NGN1")).rejects.toMatchObject({
      code: "invalid_request",
    });
    expect(calls).toHaveLength(1);
  });

  it("resolves a bank account by name enquiry and validates input", async () => {
    const { client, calls } = makeClient(() =>
      jsonResponse({
        success: true,
        data: {
          bankCode: "058",
          accountNumber: "0123456789",
          accountName: "ADA OBI",
          bankName: "GTBank",
        },
        error: null,
      }),
    );

    const resolved = await resolveHePaidBankAccount(client, {
      bankCode: " 058 ",
      accountNumber: " 0123456789 ",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `${BASE_URL}/banks/resolve?currency=NGN&bankCode=058&accountNumber=0123456789`,
    );
    expect(calls[0].init?.method).toBe("GET");
    expect(resolved).toEqual({
      bankCode: "058",
      accountNumber: "0123456789",
      accountName: "ADA OBI",
      bankName: "GTBank",
    });

    await expect(
      resolveHePaidBankAccount(client, { bankCode: "", accountNumber: "0123456789" }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      resolveHePaidBankAccount(client, { bankCode: "058", accountNumber: "" }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(calls).toHaveLength(1);
  });

  it("creates a transfer with the required idempotency key and parses the DTO", async () => {
    const { client, calls } = makeClient(() =>
      jsonResponse({ success: true, data: transferDto(), error: null }),
    );

    const input = {
      reference: "trf:allocation-1",
      amount: 150_000,
      currency: "NGN",
      recipient: {
        bankCode: "058",
        bankName: "GTBank",
        accountNumber: "0123456789",
        accountName: "ADA OBI",
      },
      narration: "Rent payment",
      metadata: { allocationId: "allocation-1" },
      sourceWallet: null,
    };

    const transfer = await createHePaidTransfer(
      client,
      input,
      "trf:allocation-1",
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BASE_URL}/transfers`);
    expect(calls[0].init?.method).toBe("POST");
    expect(headersOf(calls[0].init)).toMatchObject({
      Authorization: `Bearer ${SECRET}`,
      "Idempotency-Key": "trf:allocation-1",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject(input);
    expect(transfer).toMatchObject({
      id: "0192e0a1-0b6c-7a10-8000-0a1b2c3d4e09",
      reference: "trf:allocation-1",
      status: "Pending",
      amount: 150_000,
      currency: "NGN",
      fee: 5_000,
      recipient: {
        bankCode: "058",
        bankName: "GTBank",
        accountNumber: "0123456789",
        accountName: "ADA OBI",
      },
      narration: "Rent payment",
      metadata: { allocationId: "allocation-1" },
    });

    await expect(
      createHePaidTransfer(client, { ...input, reference: "bad ref!" }, "key"),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      createHePaidTransfer(client, { ...input, amount: 50 }, "key"),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      createHePaidTransfer(
        client,
        {
          ...input,
          recipient: { ...input.recipient, accountNumber: "12345" },
        },
        "key",
      ),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      createHePaidTransfer(client, { ...input, narration: "x".repeat(101) }, "key"),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      createHePaidTransfer(client, input, ""),
    ).rejects.toMatchObject({ code: "idempotency_key_required" });
    expect(calls).toHaveLength(1);
  });

  it("gets and lists transfers with pagination and status filters", async () => {
    const { client, calls } = makeClient((url) => {
      if (url.includes("?")) {
        return jsonResponse({
          success: true,
          data: {
            items: [transferDto({ status: "Succeeded" })],
            page: 2,
            pageSize: 10,
            totalCount: 1,
          },
          error: null,
        });
      }
      return jsonResponse({
        success: true,
        data: transferDto({ status: "Succeeded" }),
        error: null,
      });
    });

    const single = await getHePaidTransfer(client, "trf:allocation/1");
    expect(calls[0].url).toBe(
      `${BASE_URL}/transfers/trf%3Aallocation%2F1`,
    );
    expect(single.status).toBe("Succeeded");

    const page = await listHePaidTransfers(client, {
      page: 2,
      pageSize: 10,
      status: "Succeeded",
      batch: "batch-1",
    });
    expect(calls[1].url).toBe(
      `${BASE_URL}/transfers?page=2&pageSize=10&status=Succeeded&batch=batch-1`,
    );
    expect(page).toMatchObject({ page: 2, pageSize: 10, totalCount: 1 });
    expect(page.items).toHaveLength(1);

    await expect(
      listHePaidTransfers(client, { page: 0, pageSize: 10 }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      listHePaidTransfers(client, { page: 1, pageSize: 101 }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      listHePaidTransfers(client, {
        page: 1,
        pageSize: 10,
        status: "Unknown" as never,
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(getHePaidTransfer(client, "   ")).rejects.toMatchObject({
      code: "invalid_request",
    });
    expect(calls).toHaveLength(2);
  });

  it("maps malformed transfer payloads to invalid_response", async () => {
    const { client } = makeClient(() =>
      jsonResponse({
        success: true,
        data: { items: [{ id: "missing-fields" }] },
        error: null,
      }),
    );

    await expect(listHePaidTransfers(client)).rejects.toMatchObject({
      name: "HePaidError",
      code: "invalid_response",
    });
    await expect(listHePaidTransfers(client)).rejects.toBeInstanceOf(
      HePaidError,
    );
  });
});
