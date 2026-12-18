"use client";

import { useEffect, useState } from "react";
import { cx } from "./ui";
import { useTasks, type Task } from "@/lib/progress";

const STEP_MS = 12;

/** Floating panel listing every running upload or processing step. */
export function ProgressPanel() {
  const tasks = useTasks();
  if (!tasks.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-5 left-1/2 z-50 flex w-[min(440px,calc(100%-2rem))] -translate-x-1/2 flex-col gap-2">
      {tasks.map((t) => <ProgressRow key={t.id} task={t} />)}
    </div>
  );
}

function ProgressRow({ task }: { task: Task }) {
  // The shown number climbs one step at a time towards the target, so every value 1..100 appears.
  const [shown, setShown] = useState(1);
  const goal = Math.floor(task.target);
  useEffect(() => {
    if (task.state === "failed" || shown >= goal) return;
    const t = setTimeout(() => setShown((v) => Math.min(goal, v + 1)), STEP_MS);
    return () => clearTimeout(t);
  }, [shown, goal, task.state]);

  const failed = task.state === "failed";
  const status = failed ? "Failed" : shown >= 100 ? "Done" : task.stage;
  return (
    <div
      role="progressbar"
      aria-label={task.label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={shown}
      aria-valuetext={`${shown}% ${status}`}
      className="glass frost fade-in pointer-events-auto rounded-[22px] bg-popover px-4 py-3"
    >
      <div className="flex items-baseline justify-between gap-3">
        <p className="truncate text-sm font-medium text-ink">{task.label}</p>
        <span className={cx("tnum text-sm font-semibold", failed ? "text-bad" : "text-ink")}>{shown}%</span>
      </div>
      <p className={cx("text-xs", failed ? "text-bad" : "text-muted")}>{status}</p>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-sunken">
        <div
          className={cx("h-full origin-left rounded-full", failed ? "bg-bad" : "bg-brand")}
          style={{ transform: `scaleX(${shown / 100})` }}
        />
      </div>
    </div>
  );
}
