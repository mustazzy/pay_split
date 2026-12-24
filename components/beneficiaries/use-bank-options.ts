"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { requestApiJson } from "@/lib/api/client";
import type { BankOption } from "@/lib/beneficiaries/view-types";

export type BankOptionsStatus = "loading" | "ready" | "error";

function fetchBankOptions() {
  return requestApiJson<{ banks?: BankOption[] }>(
    "/api/v1/banks?currency=NGN",
  );
}

function bankErrorFrom(response: Awaited<ReturnType<typeof fetchBankOptions>>) {
  if (!response.ok) {
    return {
      ok: false as const,
      error:
        response.status === 401
          ? "Your session has expired. Sign in again to load banks."
          : response.message,
    };
  }
  if (!Array.isArray(response.data.banks)) {
    return {
      ok: false as const,
      error: "We got an unexpected bank list. Please try again.",
    };
  }
  return { ok: true as const, banks: response.data.banks };
}

export function useBankOptions(enabled = true) {
  const [banks, setBanks] = useState<BankOption[]>([]);
  const [status, setStatus] = useState<BankOptionsStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const applyResponse = useCallback(
    (
      response: Awaited<ReturnType<typeof fetchBankOptions>>,
      requestId: number,
    ) => {
      if (requestId !== requestRef.current) return;
      const result = bankErrorFrom(response);
      if (!result.ok) {
        setBanks([]);
        setStatus("error");
        setError(result.error);
        return;
      }
      setBanks(result.banks);
      setStatus("ready");
      setError(null);
    },
    [],
  );

  useEffect(() => {
    if (!enabled) {
      requestRef.current += 1;
      return;
    }
    const requestId = ++requestRef.current;
    void fetchBankOptions().then((response) => {
      applyResponse(response, requestId);
    });
    return () => {
      requestRef.current += 1;
    };
  }, [enabled, applyResponse]);

  const retry = useCallback(async () => {
    const requestId = ++requestRef.current;
    setStatus("loading");
    setError(null);
    const response = await fetchBankOptions();
    applyResponse(response, requestId);
  }, [applyResponse]);

  return { banks, status, error, retry };
}
