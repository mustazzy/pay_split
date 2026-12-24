// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { WalletToSalaryGate } from "@/components/wallets/wallet-to-salary-gate";
import { env } from "@/lib/env";

const originalWalletToSalaryEnabled = env.WALLET_TO_SALARY_ENABLED;

afterEach(() => {
  cleanup();
  env.WALLET_TO_SALARY_ENABLED = originalWalletToSalaryEnabled;
});

describe("WalletToSalaryGate", () => {
  it("shows the move-to-salary UI when enabled", () => {
    env.WALLET_TO_SALARY_ENABLED = true;
    render(
      <WalletToSalaryGate>
        <button type="button">Move to Salary Account</button>
      </WalletToSalaryGate>,
    );
    expect(
      screen.getByRole("button", { name: "Move to Salary Account" }),
    ).toBeTruthy();
  });

  it("hides the move-to-salary UI when disabled in config", () => {
    env.WALLET_TO_SALARY_ENABLED = false;
    render(
      <WalletToSalaryGate>
        <button type="button">Move to Salary Account</button>
      </WalletToSalaryGate>,
    );
    expect(
      screen.queryByRole("button", { name: "Move to Salary Account" }),
    ).toBeNull();
  });
});
