"use client";

/**
 * Sheep loader - the React component.
 *
 *   <SheepLoader value={progress} onDone={() => setReady(true)} />
 *
 * Give it your real progress, 0 to 100. The last sheep takes a moment to
 * squeeze in, so wait for onDone before you swap the loader for the page.
 * It's a real progress bar to screen readers. MIT licensed.
 * Made by Rohan Gotwal - https://x.com/rohangotwal
 */
import { useEffect, useRef, useState } from "react";
import { ASPECT, BAR_WIDTH, TEXT_TOP, createFlock, type Flock } from "./sheep";

export interface SheepLoaderProps {
  /** Progress, 0 to 100. */
  value: number;
  /** Called once the last sheep is in. */
  onDone?: () => void;
  /** The word under the bar, and what a screen reader calls it. */
  label?: string;
  /** Show the word and the number under the bar. */
  text?: boolean;
  /** Moonlight instead of sun, for dark pages. */
  dark?: boolean;
  className?: string;
}

export function SheepLoader({ value, onDone, label = "Loading", text = true, dark = false, className }: SheepLoaderProps) {
  const root = useRef<HTMLDivElement>(null);
  const flock = useRef<Flock | null>(null);
  const [plain, setPlain] = useState(false);
  const [full, setFull] = useState(false);

  // The engine is made once, so it reads the latest props through refs.
  const latest = useRef({ value, dark, onDone });
  useEffect(() => {
    latest.current = { value, dark, onDone };
  });

  useEffect(() => {
    if (!root.current) return;
    flock.current = createFlock(root.current, {
      dark: latest.current.dark,
      still: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      onDone: () => {
        setFull(true);
        latest.current.onDone?.();
      },
    });
    flock.current?.set(latest.current.value);
    setPlain(!flock.current);
    return () => {
      flock.current?.destroy();
      flock.current = null;
    };
  }, []);

  useEffect(() => {
    flock.current?.set(value);
    // No WebGL2: a plain bar, done when the progress is.
    if (plain && value >= 100) latest.current.onDone?.();
  }, [value, plain]);
  useEffect(() => flock.current?.setDark(dark), [dark]);

  // Progress dropped below 100: sheep burst out and the last one is not in yet.
  if (value < 100 && full) {
    setFull(false);
  }

  // It says 99 until the last sheep is really in.
  const shown = Math.floor(Math.min(value, full || plain ? 100 : 99));

  return (
    <div
      ref={root}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={shown}
      className={className}
      style={{ position: "relative", width: "100%", aspectRatio: ASPECT, containerType: "inline-size" }}
    >
      {plain && (
        <div style={{ position: "absolute", top: "46%", width: `${BAR_WIDTH * 100}%`, height: "13%", borderRadius: 999, background: "rgb(127 127 127 / 0.3)" }}>
          <div style={{ width: `${value}%`, height: "100%", borderRadius: 999, background: "#5f8a1e", transition: "width .3s" }} />
        </div>
      )}
      {text && (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            top: `${TEXT_TOP * 100}%`,
            width: `${BAR_WIDTH * 100}%`,
            display: "flex",
            justifyContent: "space-between",
            fontSize: "clamp(0.875rem, 2.7cqi, 1.75rem)",
            fontWeight: 600,
            lineHeight: 1.2,
            letterSpacing: "-0.02em",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          <span>{label}</span>
          <span>{shown}%</span>
        </div>
      )}
    </div>
  );
}
