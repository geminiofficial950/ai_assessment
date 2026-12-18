"use client";

// Progress for uploads and server processing. Real byte progress where the browser reports it
// (upload and download); while the server works, the bar eases towards 95% and completes when
// the server answers. The panel shows each integer from 1 to 100 in turn.
import { useSyncExternalStore } from "react";

export type Task = { id: number; label: string; stage: string; target: number; state: "running" | "done" | "failed" };

let tasks: Task[] = [];
let nextId = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const NONE: Task[] = [];

/** How long a finished or failed task stays on screen, long enough for the count to reach 100. */
export const LINGER_MS = 1600;
/** While waiting on the server, the bar eases towards this value and never reaches 100 by itself. */
export const WAIT_CAP = 95;

function patch(id: number, p: Partial<Task>) {
  tasks = tasks.map((t) => (t.id === id ? { ...t, ...p } : t));
  emit();
}

export function startTask(label: string, stage: string) {
  const id = ++nextId;
  tasks = [...tasks, { id, label, stage, target: 1, state: "running" }];
  emit();
  let easing: ReturnType<typeof setInterval> | undefined;
  const get = () => tasks.find((t) => t.id === id);
  const stopEasing = () => { if (easing) clearInterval(easing); easing = undefined; };
  const close = (state: "done" | "failed") => {
    stopEasing();
    patch(id, state === "done" ? { state, target: 100 } : { state });
    setTimeout(() => { tasks = tasks.filter((t) => t.id !== id); emit(); }, LINGER_MS);
  };
  return {
    id,
    /** Raise the target (it never goes backwards) and optionally rename the stage. */
    set(target: number, stage?: string) {
      const t = get();
      if (!t || t.state !== "running") return;
      patch(id, { target: Math.min(WAIT_CAP, Math.max(t.target, Math.round(target))), ...(stage ? { stage } : {}) });
    },
    /** Ease from the current value towards WAIT_CAP while the server is working. */
    wait(stage?: string) {
      if (stage) this.set(get()?.target ?? 1, stage);
      if (easing) return;
      easing = setInterval(() => {
        const t = get();
        if (!t || t.state !== "running" || t.target >= WAIT_CAP) return stopEasing();
        const next = t.target + Math.max(0.3, (WAIT_CAP - t.target) * 0.05);
        patch(id, { target: Math.min(WAIT_CAP, next) });
      }, 150);
    },
    done: () => close("done"),
    fail: () => close("failed"),
  };
}

export const getTasks = () => tasks;

export function useTasks() {
  return useSyncExternalStore(subscribe, () => tasks, () => NONE);
}

type Reply = { ok: boolean; status: number; data: unknown; blob?: Blob; filename?: string };

/**
 * One HTTP request with visible progress. Uses XMLHttpRequest because fetch cannot report
 * upload progress. Resolves with the status for the caller to judge; network failure rejects.
 */
export function trackedRequest(opts: {
  method: "POST" | "GET"; url: string; body?: Blob | string; contentType?: string;
  label: string; stage?: string; blob?: boolean;
}): Promise<Reply> {
  const task = startTask(opts.label, opts.stage ?? "Processing");
  const sendsFile = typeof Blob !== "undefined" && opts.body instanceof Blob && opts.body.size > 0;
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(opts.method, opts.url);
    if (opts.contentType) xhr.setRequestHeader("Content-Type", opts.contentType);
    xhr.responseType = opts.blob ? "blob" : "text";
    if (sendsFile) {
      // Bytes leaving the browser take the bar to 60%; server processing follows.
      task.set(1, "Uploading");
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) task.set(1 + (e.loaded / e.total) * 59); };
      xhr.upload.onload = () => task.wait("Processing on server");
    } else {
      task.wait();
    }
    xhr.onprogress = (e) => {
      if (opts.blob && e.lengthComputable && e.total > 0) task.set(70 + (e.loaded / e.total) * 25, "Downloading");
    };
    xhr.onerror = () => { task.fail(); reject(new Error("Network error. Check the connection and try again.")); };
    xhr.onabort = () => { task.fail(); reject(new Error("Request cancelled.")); };
    xhr.onload = async () => {
      const ok = xhr.status >= 200 && xhr.status < 300;
      let data: unknown = {};
      let blob: Blob | undefined;
      try {
        if (opts.blob) {
          blob = xhr.response as Blob;
          if (!ok) data = JSON.parse(await blob.text());
        } else {
          data = xhr.responseText ? JSON.parse(xhr.responseText) : {};
        }
      } catch { data = {}; }
      const cd = xhr.getResponseHeader("Content-Disposition") ?? "";
      const filename = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd)?.[1];
      if (ok) task.done(); else task.fail();
      resolve({ ok, status: xhr.status, data, blob, filename: filename ? decodeURIComponent(filename) : undefined });
    };
    xhr.send(opts.body ?? null);
  });
}
