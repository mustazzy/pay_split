import { describe, expect, it } from "vitest";
import { createHePaidClient, HePaidError } from "@/lib/hepaid";
import {
  createHePaidProvider,
  createHePaidVirtualAccount,
  getHePaidVirtualAccount,
} from "@/lib/hepaid";
import type { HePaidCreateVirtualAccountInput } from "@/lib/hepaid";

const SECRET = "hp_test_sk_unitsecret123";
const BASE_URL = "https://hepaid.test/v1";

const input: HePaidCreateVirtualAccountInput = {
  reference: "salary_user_42",
  customer: {
    email: "ada@example.test",
    name: "Ada Lovelace",
    externalId: "user_42",
  },
  accountName: "Ada Lovelace",
  currency: "NGN",
  identity: { type: "Bvn", number: "22222222222" },
};

const account = {
  id: "0192e0a1-0b6c-7a10-8000-0a1b2c3d4e08",
  reference: "salary_user_42",
  mode: "Test",
  status: "Active",
  currency: "NGN",
  accountName: "Ada Lovelace",
  customer: {
    id: "0192e0a1-0b6c-7a10-8000-0a1b2c3d4e07",
    email: "ada@example.test",
    name: "Ada Lovelace",
    externalId: "user_42",
    phone: null,
  },
  accounts: [
    {
      bankCode: "50515",
      bankName: "Moniepoint Microfinance Bank",
      accountNumber: "6254727989",
      accountName: "Ada Lovelace",
    },
  ],
  identityType: "Bvn",
  gateway: "monnify",
  metadata: null,
  failureReason: null,
  productId: "0192e0a1-0b6c-7a10-8000-0a1b2c3d4e02",
  organizationId: "0192e0a1-0b6c-7a10-8000-0a1b2c3d4e01",
  createdAt: "2026-10-14T09:30:00+00:00",
  deallocatedAt: null,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("HePaid virtual account operations", () => {
  it("creates a virtual account with the required idempotency header and parses the DTO", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const client = createHePaidClient({
      baseUrl: BASE_URL,
      secretKey: SECRET,
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), init });
        return jsonResponse({ success: true, data: account, error: null });
      },
    });

    const result = await createHePaidVirtualAccount(
      client,
      input,
      "salary-account:salary_user_42",
    );

    expect(result).toMatchObject({
      id: account.id,
      reference: "salary_user_42",
      mode: "Test",
      status: "Active",
      currency: "NGN",
      accountName: "Ada Lovelace",
      accounts: [
        {
          bankCode: "50515",
          bankName: "Moniepoint Microfinance Bank",
          accountNumber: "6254727989",
          accountName: "Ada Lovelace",
        },
      ],
      identityType: "Bvn",
      gateway: "monnify",
      failureReason: null,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BASE_URL}/virtual-accounts`);
    expect(calls[0].init?.method).toBe("POST");
    expect(calls[0].init?.headers).toMatchObject({
      Authorization: `Bearer ${SECRET}`,
      "Content-Type": "application/json",
      "Idempotency-Key": "salary-account:salary_user_42",
    });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual(input);
  });

  it("gets a virtual account by an encoded reference and parses pending accounts", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const client = createHePaidClient({
      baseUrl: BASE_URL,
      secretKey: SECRET,
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), init });
        return jsonResponse({
          success: true,
          data: {
            ...account,
            status: "Pending",
            accounts: [],
            accountName: null,
          },
          error: null,
        });
      },
    });

    const result = await getHePaidVirtualAccount(client, "salary:user 42");

    expect(result.status).toBe("Pending");
    expect(result.accounts).toEqual([]);
    expect(result.accountName).toBeNull();
    expect(calls[0].url).toBe(
      `${BASE_URL}/virtual-accounts/salary%3Auser%2042`,
    );
    expect(calls[0].init?.method).toBe("GET");
    expect(
      (calls[0].init?.headers as Record<string, string>)["Idempotency-Key"],
    ).toBeUndefined();
  });

  it("rejects malformed provider payloads and maps provider errors safely", async () => {
    const invalidClient = createHePaidClient({
      baseUrl: BASE_URL,
      secretKey: SECRET,
      fetchImpl: async () =>
        jsonResponse({ success: true, data: { id: "missing-fields" } }),
    });
    await expect(
      createHePaidVirtualAccount(invalidClient, input, "key-1"),
    ).rejects.toMatchObject({
      name: "HePaidError",
      code: "invalid_response",
    });

    const refusedClient = createHePaidClient({
      baseUrl: BASE_URL,
      secretKey: SECRET,
      fetchImpl: async () =>
        jsonResponse(
          {
            success: false,
            data: null,
            error: { code: "gateway_refused", message: `secret ${SECRET}` },
          },
          422,
        ),
    });
    let caught: unknown;
    try {
      await createHePaidVirtualAccount(refusedClient, input, "key-2");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(HePaidError);
    expect(caught).toMatchObject({
      code: "gateway_refused",
      status: 422,
      retryable: false,
    });
    expect((caught as Error).message).not.toContain(SECRET);
  });

  it("exposes virtual account operations through the provider wrapper", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const client = createHePaidClient({
      baseUrl: BASE_URL,
      secretKey: SECRET,
      fetchImpl: async (url, init) => {
        calls.push({ url: String(url), init });
        return jsonResponse({ success: true, data: account, error: null });
      },
    });
    const provider = createHePaidProvider(client);

    const created = await provider.createVirtualAccount(input, "provider-key");
    expect(created.id).toBe(account.id);
    const fetched = await provider.getVirtualAccount("salary_user_42");
    expect(fetched.id).toBe(account.id);
    expect(calls.map((call) => call.init?.method)).toEqual(["POST", "GET"]);
    expect(calls[0].url).toBe(`${BASE_URL}/virtual-accounts`);
    expect(calls[1].url).toBe(`${BASE_URL}/virtual-accounts/salary_user_42`);
  });
});
