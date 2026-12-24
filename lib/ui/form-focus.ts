"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Moves focus to the first field marked `aria-invalid="true"` after a
 * validation or server error render. Pair `formRef` with the form element and
 * call `focusFirstInvalid` whenever field errors are set.
 */
export function useInvalidFieldFocus() {
  const formRef = useRef<HTMLFormElement | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);

  useEffect(() => {
    if (focusRequest === 0) return;
    const form = formRef.current;
    if (!form) return;
    const field =
      form.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      form.querySelector<HTMLElement>('[aria-describedby$="-error"]');
    if (!field) return;
    field.focus();
    try {
      if (typeof field.scrollIntoView === "function") {
        field.scrollIntoView({ block: "center" });
      }
    } catch {
      // Scrolling is a progressive enhancement and may be unavailable in tests.
    }
  }, [focusRequest]);

  const focusFirstInvalid = useCallback(() => {
    setFocusRequest((current) => current + 1);
  }, []);

  return { formRef, focusFirstInvalid };
}
