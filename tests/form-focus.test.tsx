// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useInvalidFieldFocus } from "@/lib/ui/form-focus";

function DemoForm() {
  const [invalid, setInvalid] = useState(false);
  const [submitted, setSubmitted] = useState(0);
  const { formRef, focusFirstInvalid } = useInvalidFieldFocus();

  return (
    <form
      ref={formRef}
      onSubmit={(event) => {
        event.preventDefault();
        setInvalid(true);
        setSubmitted((count) => count + 1);
        focusFirstInvalid();
      }}
    >
      <input aria-label="First field" />
      <input
        aria-label="Second field"
        aria-invalid={invalid ? true : undefined}
      />
      <button type="submit">Save {submitted}</button>
    </form>
  );
}

afterEach(() => {
  cleanup();
});

describe("useInvalidFieldFocus", () => {
  it("moves focus to the first field marked invalid after validation", async () => {
    const user = userEvent.setup();
    render(<DemoForm />);

    await user.click(screen.getByRole("button", { name: /Save/ }));

    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByLabelText("Second field"),
      );
    });
  });
});
