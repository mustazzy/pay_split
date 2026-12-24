import { describe, expect, it, vi } from "vitest";
import {
  createHePaidClient,
  getHePaidClient,
  HePaidError,
} from "@/lib/hepaid";

const SECRET = "hp_test_sk_unitsecret123";
const BASE_URL = "https://hepaid.test/v1";

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

interface RecordedCall {
  url: string;
  init: RequestInit | undefined;
}

function makeClient(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
  options: { timeoutMs?: number; secretKey?: string; baseUrl?: string } = {},
) {
  const calls: RecordedCall[] = [];
  const client = createHePaidClient({
    baseUrl: options.baseUrl ?? `${BASE_URL}/`,
    secretKey: options.secretKey ?? SECRET,
    timeoutMs: options.timeoutMs ?? 100,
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

const product = {
  productId: "0192e0a1-0b6c-7a10-8000-0a1b2c3d4e02",
  productName: "PaySplit",
  organizationId: "0192e0a1-0b6c-7a10-8000-0a1b2c3d4e01",
  organizationName: "PaySplit Labs",
  mode: "Test" as const,
  keyKind: "Secret" as const,
};

describe("HePaid client", () => {
  it("verifies the key with GET /product using the bearer secret and no logs", async () => {
    const methods = ["log", "info", "warn", "error", "debug"] as const;
    const spies = methods.map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    try {
      const { client, calls } = makeClient(() =>
        jsonResponse({ success: true, data: product, error: null }),
      );

      await expect(client.getProduct()).resolves.toEqual(product);
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe(`${BASE_URL}/product`);
      expect(calls[0].init?.method).toBe("GET");
      expect(calls[0].init?.body).toBeUndefined();
      expect(headersOf(calls[0].init)).toMatchObject({
        Authorization: `Bearer ${SECRET}`,
        Accept: "application/json",
      });
      expect(headersOf(calls[0].init)["Idempotency-Key"]).toBeUndefined();
      expect(JSON.stringify(product)).not.toContain(SECRET);

      for (const spy of spies) {
        expect(spy).not.toHaveBeenCalled();
      }
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("reports missing configuration without calling fetch", async () => {
    let called = false;
    const client = createHePaidClient({
      baseUrl: BASE_URL,
      secretKey: "",
      fetchImpl: async () => {
        called = true;
        return jsonResponse({ success: true, data: product });
      },
    });
    expect(client.isConfigured()).toBe(false);
    await expect(client.getProduct()).rejects.toMatchObject({
      name: "HePaidError",
      code: "not_configured",
      status: null,
      retryable: false,
      message: "HePaid is not configured.",
    });
    expect(called).toBe(false);
  });

  it("builds the shared client from validated environment configuration", () => {
    const first = getHePaidClient();
    const second = getHePaidClient();
    expect(first).toBe(second);
    expect(first.isConfigured()).toBe(true);
  });

  it("requires an idempotency key for writes and sends it with the request", async () => {
    const { client, calls } = makeClient((_url, init) => {
      expect(init?.method).toBe("POST");
      return jsonResponse({ success: true, data: { id: "trf_1" }, error: null });
    });

    await expect(
      client.request("/transfers", {
        method: "POST",
        body: { amountMinor: 5_000 },
      }),
    ).rejects.toMatchObject({
      name: "HePaidError",
      code: "idempotency_key_required",
      retryable: false,
    });
    expect(calls).toHaveLength(0);

    await expect(
      client.request("/transfers", {
        method: "POST",
        body: { amountMinor: 5_000 },
        idempotencyKey: "x".repeat(256),
      }),
    ).rejects.toMatchObject({
      name: "HePaidError",
      code: "invalid_idempotency_key",
    });
    expect(calls).toHaveLength(0);

    await expect(
      client.request("/transfers", {
        method: "POST",
        body: { amountMinor: 5_000 },
        idempotencyKey: "trf:allocation-1",
      }),
    ).resolves.toEqual({ id: "trf_1" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BASE_URL}/transfers`);
    expect(headersOf(calls[0].init)).toMatchObject({
      Authorization: `Bearer ${SECRET}`,
      "Content-Type": "application/json",
      "Idempotency-Key": "trf:allocation-1",
    });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      amountMinor: 5_000,
    });

    await expect(
      client.request("https://evil.test/steal", { method: "GET" }),
    ).rejects.toMatchObject({
      name: "HePaidError",
      code: "invalid_request",
    });
  });

  it("maps provider and HTTP errors to safe, retry-aware HePaid errors", async () => {
    const cases = [
      {
        status: 401,
        code: "unauthorized",
        retryable: false,
        retryAfterSeconds: null,
      },
      {
        status: 409,
        code: "idempotency_in_progress",
        retryable: true,
        retryAfterSeconds: null,
      },
      {
        status: 422,
        code: "idempotency_key_reused",
        retryable: false,
        retryAfterSeconds: null,
      },
      {
        status: 429,
        code: "rate_limited",
        retryable: true,
        retryAfterSeconds: 30,
      },
      {
        status: 500,
        code: "internal_error",
        retryable: true,
        retryAfterSeconds: null,
      },
      {
        status: 502,
        code: "gateway_unavailable",
        retryable: true,
        retryAfterSeconds: null,
      },
    ];

    for (const testCase of cases) {
      const providerMessage = `provider echoed ${SECRET} and body-secret-value`;
      const { client } = makeClient(() =>
        jsonResponse(
          {
            success: false,
            data: null,
            error: {
              code: testCase.code,
              message: providerMessage,
              details: { secret: SECRET },
            },
          },
          testCase.status,
          testCase.status === 429 ? { "retry-after": "30" } : {},
        ),
      );

      let caught: unknown;
      try {
        await client.request("/transfers", {
          method: "POST",
          body: { secret: "body-secret-value" },
          idempotencyKey: "trf:err",
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(HePaidError);
      const error = caught as HePaidError;
      expect(error).toMatchObject({
        code: testCase.code,
        status: testCase.status,
        retryable: testCase.retryable,
        retryAfterSeconds: testCase.retryAfterSeconds,
      });
      const serialized = `${error.message} ${error.stack ?? ""} ${JSON.stringify(error)}`;
      expect(serialized).not.toContain(SECRET);
      expect(serialized).not.toContain("body-secret-value");
      expect(serialized).not.toContain("provider echoed");
    }
  });

  it("maps malformed responses and unknown error codes safely", async () => {
    const nonJson = makeClient(
      () => new Response("upstream exploded", { status: 503 }),
    );
    await expect(
      nonJson.client.request("/product"),
    ).rejects.toMatchObject({
      code: "http_error",
      status: 503,
      retryable: true,
      message: "HePaid request failed with status 503.",
    });

    const badSuccess = makeClient(
      () => new Response("not json", { status: 200 }),
    );
    await expect(
      badSuccess.client.request("/product"),
    ).rejects.toMatchObject({
      code: "invalid_response",
      message: "HePaid returned an invalid response.",
    });

    const badProduct = makeClient(() =>
      jsonResponse({ success: true, data: { productId: "x" }, error: null }),
    );
    await expect(badProduct.client.getProduct()).rejects.toMatchObject({
      code: "invalid_response",
    });

    const badCode = makeClient(() =>
      jsonResponse(
        {
          success: false,
          data: null,
          error: { code: `leak ${SECRET}`, message: SECRET },
        },
        400,
      ),
    );
    try {
      await badCode.client.request("/product");
      throw new Error("expected rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(HePaidError);
      const hepaidError = error as HePaidError;
      expect(hepaidError.code).toBe("http_error");
      expect(hepaidError.message).toBe("HePaid request failed with status 400.");
      expect(hepaidError.message).not.toContain(SECRET);
    }
  });

  it("maps timeouts and network failures without leaking secrets", async () => {
    const methods = ["log", "info", "warn", "error", "debug"] as const;
    const spies = methods.map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    try {
      const timeout = makeClient(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new Error("aborted"));
            });
          }),
        { timeoutMs: 10 },
      );
      await expect(
        timeout.client.getProduct(),
      ).rejects.toMatchObject({
        code: "timeout",
        retryable: true,
        message: "HePaid request timed out.",
      });

      const network = makeClient(() => {
        throw new Error(`connect failed with Bearer ${SECRET}`);
      });
      let caught: unknown;
      try {
        await network.client.getProduct();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(HePaidError);
      const error = caught as HePaidError;
      expect(error).toMatchObject({
        code: "network_error",
        retryable: true,
        message: "Could not reach HePaid.",
      });
      expect(`${error.message} ${error.stack ?? ""}`).not.toContain(SECRET);

      for (const spy of spies) {
        expect(spy).not.toHaveBeenCalled();
      }
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
