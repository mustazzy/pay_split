"use client";

import { useEffect, useRef, useState } from "react";

export function TaglineReveal({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const words = text.split(" ");
  const [activeCount, setActiveCount] = useState(0);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    const reduceMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (reduceMotion) return;

    let frame = 0;
    const update = () => {
      frame = 0;
      const rect = node.getBoundingClientRect();
      const start = window.innerHeight * 0.85;
      const span = rect.height + window.innerHeight * 0.35;
      const progress = Math.min(1, Math.max(0, (start - rect.top) / span));
      setActiveCount(Math.round(progress * words.length));
    };
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [words.length]);

  return (
    <p
      ref={ref}
      className="max-w-[680px] font-display text-3xl font-semibold tracking-[-0.03em] text-foreground text-balance sm:text-4xl lg:text-5xl"
    >
      {words.map((word, index) => (
        <span key={`${word}-${index}`}>
          <span
            className={`inline-block transition-opacity duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              index < activeCount
                ? "opacity-100"
                : "opacity-30 motion-reduce:opacity-100"
            }`}
          >
            {word}
          </span>
          {index < words.length - 1 ? " " : null}
        </span>
      ))}
    </p>
  );
}