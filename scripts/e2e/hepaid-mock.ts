import http from "node:http";
import { randomUUID } from "node:crypto";
import type { CapturedMail } from "./smtp-capture";

interface MockAccount {
  id: string;
  reference: string;
  mode: "Test";
  status: "Active";
  currency: string;
  accountName: string | null;
  accounts: Array<{
    bankCode: string;
    bankName: string;
    accountNumber: string;
    accountName: string | null;
  }>;
  identityType: "Bvn" | "Nin" | null;
  gateway: string;
  metadata: null;
  failureReason: null;
  productId: string;
  organizationId: string;
  createdAt: string;
  deallocatedAt: null;
}

interface MockTransaction {
  id: string;
  reference: string;
  mode: "Test";
  status: "Pending" | "Succeeded" | "Failed" | "Abandoned";
  amount: number;
  currency: string;
  amountPaid: number;
  amountRefunded: number;
  fee: number;
  feeBearer: "Organization";
  amountDue: null;
  paidAt: string | null;
  failureReason: string | null;
  source: "VirtualAccount";
  virtualAccountId: string;
  walletId: null;
  sender: {
    accountName: string;
    accountNumber: string;
    bankCode: string;
    sessionId: null;
  } | null;
  createdAt: string;
}

interface MockTransfer {
  id: string;
  reference: string;
  batchReference: null;
  sourceWallet: string | null;
  mode: "Test";
  status: "Pending" | "Processing" | "Succeeded" | "Failed" | "Reversed";
  amount: number;
  currency: string;
  fee: number;
  recipient: {
    bankCode: string;
    bankName: string | null;
    accountNumber: string;
    accountName: string;
  };
  narration: string;
  metadata: Record<string, string> | null;
  gateway: string;
  failureReason: string | null;
  productId: string;
  organizationId: string;
  createdAt: string;
  completedAt: string | null;
}

const BANKS = [
  { code: "058", name: "Guaranty Trust Bank", logoUrl: null },
  { code: "035", name: "Wema Bank", logoUrl: null },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function readJsonBody(request: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text) {
        resolve(null);
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve(null);
      }
    });
    request.on("error", () => resolve(null));
  });
}

function sendJson(
  response: http.ServerResponse,
  status: number,
  body: unknown,
) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  response.end(payload);
}

function providerSuccess(
  response: http.ServerResponse,
  data: unknown,
  status = 200,
) {
  sendJson(response, status, { success: true, data });
}

function providerError(
  response: http.ServerResponse,
  status: number,
  code: string,
  message: string,
) {
  sendJson(response, status, {
    success: false,
    error: { code, message },
  });
}

export interface HePaidMock {
  close: () => Promise<void>;
}

export function startHePaidMock(
  port: number,
  messages: CapturedMail[],
): Promise<HePaidMock> {
  const accountsByReference = new Map<string, MockAccount>();
  const accountReferenceById = new Map<string, string>();
  const accountsByIdempotencyKey = new Map<string, MockAccount>();
  const transactionsByReference = new Map<string, MockTransaction>();
  const transactionsById = new Map<string, MockTransaction>();
  const accountTransactions = new Map<string, MockTransaction[]>();
  const transfersByReference = new Map<string, MockTransfer>();
  const transfersByIdempotencyKey = new Map<string, MockTransfer>();
  let accountCounter = 0;

  function findTransaction(reference: string): MockTransaction | undefined {
    return transactionsByReference.get(reference) ?? transactionsById.get(reference);
  }

  function findTransfer(reference: string): MockTransfer | undefined {
    return transfersByReference.get(reference);
  }

  async function handleRequest(
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ) {
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
    const path = url.pathname;
    const method = request.method ?? "GET";

    if (path === "/__test/mail" && method === "GET") {
      const to = (url.searchParams.get("to") ?? "").trim().toLowerCase();
      const filtered = to
        ? messages.filter((mail) => mail.to.toLowerCase().includes(to))
        : messages;
      sendJson(response, 200, { messages: filtered });
      return;
    }

    if (path === "/__test/provider/accounts" && method === "GET") {
      const accounts = [...accountsByReference.values()];
      const accountNumber = url.searchParams.get("accountNumber");
      const filtered = accountNumber
        ? accounts.filter((account) =>
            account.accounts.some(
              (item) => item.accountNumber === accountNumber,
            ),
          )
        : accounts;
      sendJson(response, 200, { accounts: filtered });
      return;
    }

    if (path === "/__test/provider/transfers" && method === "GET") {
      sendJson(response, 200, {
        transfers: [...transfersByReference.values()],
      });
      return;
    }

    if (path === "/__test/provider/salary-credit" && method === "POST") {
      const body = await readJsonBody(request);
      if (!isRecord(body)) {
        sendJson(response, 400, { error: "Invalid request body" });
        return;
      }
      const reference = stringValue(body.virtualAccountReference);
      const accountId = stringValue(body.virtualAccountId);
      const account =
        (reference ? accountsByReference.get(reference) : undefined) ??
        (accountId
          ? accountsByReference.get(
              accountReferenceById.get(accountId) ?? "",
            )
          : undefined);
      if (!account) {
        sendJson(response, 404, { error: "Virtual account not found" });
        return;
      }
      const amount = Number(body.amount);
      if (!Number.isSafeInteger(amount) || amount <= 0) {
        sendJson(response, 400, { error: "Invalid amount" });
        return;
      }
      const now = new Date().toISOString();
      const transaction: MockTransaction = {
        id: `txn-${randomUUID()}`,
        reference:
          stringValue(body.reference) || `credit-${randomUUID().slice(0, 8)}`,
        mode: "Test",
        status: (body.status as MockTransaction["status"]) ?? "Succeeded",
        amount,
        currency: "NGN",
        amountPaid: amount,
        amountRefunded: 0,
        fee: 0,
        feeBearer: "Organization",
        amountDue: null,
        paidAt: now,
        failureReason: null,
        source: "VirtualAccount",
        virtualAccountId: account.id,
        walletId: null,
        sender: {
          accountName: "ACME PAYROLL LIMITED",
          accountNumber: "0123456789",
          bankCode: "058",
          sessionId: null,
        },
        createdAt: now,
      };
      transactionsByReference.set(transaction.reference, transaction);
      transactionsById.set(transaction.id, transaction);
      const list = accountTransactions.get(account.reference) ?? [];
      list.unshift(transaction);
      accountTransactions.set(account.reference, list);
      sendJson(response, 200, {
        transaction,
        virtualAccount: { id: account.id, reference: account.reference },
      });
      return;
    }

    const transferStatusMatch =
      /^\/__test\/provider\/transfers\/([^/]+)\/status$/.exec(path);
    if (transferStatusMatch && method === "POST") {
      const reference = decodeURIComponent(transferStatusMatch[1]);
      const transfer = findTransfer(reference);
      if (!transfer) {
        sendJson(response, 404, { error: "Transfer not found" });
        return;
      }
      const body = await readJsonBody(request);
      const status = isRecord(body)
        ? stringValue(body.status)
        : "";
      if (!["Pending", "Processing", "Succeeded", "Failed", "Reversed"].includes(status)) {
        sendJson(response, 400, { error: "Invalid status" });
        return;
      }
      transfer.status = status as MockTransfer["status"];
      if (status === "Succeeded" || status === "Failed" || status === "Reversed") {
        transfer.completedAt = new Date().toISOString();
      }
      sendJson(response, 200, { transfer });
      return;
    }

    if (path === "/v1/banks" && method === "GET") {
      providerSuccess(response, BANKS);
      return;
    }

    if (path === "/v1/banks/resolve" && method === "GET") {
      const bankCode = url.searchParams.get("bankCode") ?? "";
      const accountNumber = url.searchParams.get("accountNumber") ?? "";
      const bank = BANKS.find((item) => item.code === bankCode);
      if (!bank || !/^\d{10}$/.test(accountNumber)) {
        providerError(
          response,
          400,
          "validation_failed",
          "Invalid account details.",
        );
        return;
      }
      providerSuccess(response, {
        bankCode,
        accountNumber,
        accountName: "ADA OBI",
        bankName: bank.name,
      });
      return;
    }

    if (path === "/v1/virtual-accounts" && method === "POST") {
      const body = await readJsonBody(request);
      if (!isRecord(body)) {
        providerError(response, 400, "validation_failed", "Invalid body.");
        return;
      }
      const idempotencyKey = request.headers["idempotency-key"];
      if (typeof idempotencyKey !== "string" || !idempotencyKey) {
        providerError(
          response,
          400,
          "idempotency_key_required",
          "An idempotency key is required.",
        );
        return;
      }
      const replayed = accountsByIdempotencyKey.get(idempotencyKey);
      if (replayed) {
        providerSuccess(response, replayed);
        return;
      }
      const reference = stringValue(body.reference);
      if (!reference) {
        providerError(response, 400, "validation_failed", "Invalid reference.");
        return;
      }
      accountCounter += 1;
      const accountName = stringValue(body.accountName) || "PaySplit user";
      const identity = isRecord(body.identity) ? body.identity : null;
      const identityType =
        identity && identity.type === "Nin" ? "Nin" : identity ? "Bvn" : null;
      const account: MockAccount = {
        id: `va-${randomUUID()}`,
        reference,
        mode: "Test",
        status: "Active",
        currency: "NGN",
        accountName,
        accounts: [
          {
            bankCode: "50515",
            bankName: "Moniepoint Microfinance Bank",
            accountNumber: String(7000000000 + accountCounter),
            accountName,
          },
        ],
        identityType,
        gateway: "monnify",
        metadata: null,
        failureReason: null,
        productId: "product-e2e",
        organizationId: "org-e2e",
        createdAt: new Date().toISOString(),
        deallocatedAt: null,
      };
      accountsByReference.set(reference, account);
      accountReferenceById.set(account.id, reference);
      accountsByIdempotencyKey.set(idempotencyKey, account);
      accountTransactions.set(reference, []);
      providerSuccess(response, account, 201);
      return;
    }

    const accountTransactionsMatch =
      /^\/v1\/virtual-accounts\/([^/]+)\/transactions$/.exec(path);
    if (accountTransactionsMatch && method === "GET") {
      const reference = decodeURIComponent(accountTransactionsMatch[1]);
      if (!accountsByReference.has(reference)) {
        providerError(response, 404, "not_found", "Virtual account not found.");
        return;
      }
      const page = Math.max(1, Number(url.searchParams.get("page") ?? "1"));
      const pageSize = Math.min(
        100,
        Math.max(1, Number(url.searchParams.get("pageSize") ?? "50")),
      );
      const all = accountTransactions.get(reference) ?? [];
      const start = (page - 1) * pageSize;
      providerSuccess(response, {
        items: all.slice(start, start + pageSize),
        page,
        pageSize,
        totalCount: all.length,
      });
      return;
    }

    const virtualAccountMatch = /^\/v1\/virtual-accounts\/([^/]+)$/.exec(path);
    if (virtualAccountMatch && method === "GET") {
      const reference = decodeURIComponent(virtualAccountMatch[1]);
      const account = accountsByReference.get(reference);
      if (!account) {
        providerError(response, 404, "not_found", "Virtual account not found.");
        return;
      }
      providerSuccess(response, account);
      return;
    }

    const verifyTransactionMatch =
      /^\/v1\/transactions\/([^/]+)\/verify$/.exec(path);
    if (verifyTransactionMatch && method === "POST") {
      const reference = decodeURIComponent(verifyTransactionMatch[1]);
      const transaction = findTransaction(reference);
      if (!transaction) {
        providerError(response, 404, "not_found", "Transaction not found.");
        return;
      }
      providerSuccess(response, transaction);
      return;
    }

    if (path === "/v1/transfers" && method === "POST") {
      const body = await readJsonBody(request);
      if (!isRecord(body)) {
        providerError(response, 400, "validation_failed", "Invalid body.");
        return;
      }
      const idempotencyKey = request.headers["idempotency-key"];
      if (typeof idempotencyKey !== "string" || !idempotencyKey) {
        providerError(
          response,
          400,
          "idempotency_key_required",
          "An idempotency key is required.",
        );
        return;
      }
      const replayed = transfersByIdempotencyKey.get(idempotencyKey);
      if (replayed) {
        providerSuccess(response, replayed);
        return;
      }
      const reference = stringValue(body.reference);
      const recipient = isRecord(body.recipient) ? body.recipient : null;
      if (!reference || !recipient) {
        providerError(response, 400, "validation_failed", "Invalid transfer.");
        return;
      }
      const transfer: MockTransfer = {
        id: `trf-${randomUUID()}`,
        reference,
        batchReference: null,
        sourceWallet:
          typeof body.sourceWallet === "string" ? body.sourceWallet : null,
        mode: "Test",
        status: "Pending",
        amount: Number(body.amount),
        currency: stringValue(body.currency, "NGN"),
        fee: 0,
        recipient: {
          bankCode: stringValue(recipient.bankCode),
          bankName:
            typeof recipient.bankName === "string" ? recipient.bankName : null,
          accountNumber: stringValue(recipient.accountNumber),
          accountName: stringValue(recipient.accountName),
        },
        narration: stringValue(body.narration),
        metadata: isRecord(body.metadata)
          ? Object.fromEntries(
              Object.entries(body.metadata).filter(
                (entry): entry is [string, string] =>
                  typeof entry[1] === "string",
              ),
            )
          : null,
        gateway: "monnify",
        failureReason: null,
        productId: "product-e2e",
        organizationId: "org-e2e",
        createdAt: new Date().toISOString(),
        completedAt: null,
      };
      transfersByReference.set(reference, transfer);
      transfersByIdempotencyKey.set(idempotencyKey, transfer);
      providerSuccess(response, transfer, 201);
      return;
    }

    if (path === "/v1/transfers" && method === "GET") {
      const page = Math.max(1, Number(url.searchParams.get("page") ?? "1"));
      const pageSize = Math.min(
        100,
        Math.max(1, Number(url.searchParams.get("pageSize") ?? "25")),
      );
      const status = url.searchParams.get("status");
      const all = [...transfersByReference.values()].filter(
        (item) => !status || item.status === status,
      );
      const start = (page - 1) * pageSize;
      providerSuccess(response, {
        items: all.slice(start, start + pageSize),
        page,
        pageSize,
        totalCount: all.length,
      });
      return;
    }

    const transferMatch = /^\/v1\/transfers\/([^/]+)$/.exec(path);
    if (transferMatch && method === "GET") {
      const reference = decodeURIComponent(transferMatch[1]);
      const transfer = findTransfer(reference);
      if (!transfer) {
        providerError(response, 404, "not_found", "Transfer not found.");
        return;
      }
      providerSuccess(response, transfer);
      return;
    }

    providerError(response, 404, "not_found", "Resource not found.");
  }

  const server = http.createServer((request, response) => {
    void handleRequest(request, response).catch(() => {
      providerError(response, 500, "internal_error", "Mock server error.");
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      resolve({
        close: () =>
          new Promise<void>((closeResolve) => {
            server.close(() => closeResolve());
          }),
      });
    });
  });
}
