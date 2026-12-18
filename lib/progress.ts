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

/** One XMLHttpRequest (fetch cannot report upload progress). Resolves with the status; network failure rejects. */
function xhrSend(opts: {
  method: "POST" | "GET"; url: string; body?: Blob | string; contentType?: string; headers?: Record<string, string>; blob?: boolean;
  onUpload?: (loaded: number, total: number) => void; onUploaded?: () => void; onDownload?: (loaded: number, total: number) => void;
}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(opts.method, opts.url);
    if (opts.contentType) xhr.setRequestHeader("Content-Type", opts.contentType);
    for (const [k, v] of Object.entries(opts.headers ?? {})) xhr.setRequestHeader(k, v);
    xhr.responseType = opts.blob ? "blob" : "text";
    if (opts.onUpload) xhr.upload.onprogress = (e) => { if (e.lengthComputable) opts.onUpload!(e.loaded, e.total); };
    if (opts.onUploaded) xhr.upload.onload = opts.onUploaded;
    if (opts.onDownload) xhr.onprogress = (e) => { if (e.lengthComputable && e.total > 0) opts.onDownload!(e.loaded, e.total); };
    xhr.onerror = () => reject(new Error("Network error. Check the connection and try again."));
    xhr.onabort = () => reject(new Error("Request cancelled."));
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
      resolve({ ok, status: xhr.status, data, blob, filename: filename ? decodeURIComponent(filename) : undefined });
    };
    xhr.send(opts.body ?? null);
  });
}

/** One HTTP request shown in the progress panel. */
export async function trackedRequest(opts: {
  method: "POST" | "GET"; url: string; body?: Blob | string; contentType?: string;
  label: string; stage?: string; blob?: boolean;
}): Promise<Reply> {
  const task = startTask(opts.label, opts.stage ?? "Processing");
  const sendsFile = typeof Blob !== "undefined" && opts.body instanceof Blob && opts.body.size > 0;
  if (sendsFile) task.set(1, "Uploading"); else task.wait();
  try {
    const r = await xhrSend({
      ...opts,
      // Bytes leaving the browser take the bar to 60%; server processing follows.
      onUpload: sendsFile ? (loaded, total) => task.set(1 + (loaded / total) * 59) : undefined,
      onUploaded: sendsFile ? () => task.wait("Processing on server") : undefined,
      onDownload: opts.blob ? (loaded, total) => task.set(70 + (loaded / total) * 25, "Downloading") : undefined,
    });
    if (r.ok) task.done(); else task.fail();
    return r;
  } catch (e) {
    task.fail();
    throw e;
  }
}

/** Hosts such as Vercel accept at most 4.5 MB per request, so larger files go in parts of this size. */
export const PART_SIZE = 3.5 * 1024 * 1024;

/**
 * Upload a file with one progress bar. Small files go in one request; larger files are sent in
 * parts to /api/upload, then the target endpoint joins them (X-Upload-Id) and processes the file.
 */
export async function trackedUpload(url: string, file: Blob, label: string): Promise<Reply> {
  if (file.size <= PART_SIZE) return trackedRequest({ method: "POST", url, body: file, contentType: "application/octet-stream", label });
  const task = startTask(label, "Uploading");
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  const count = Math.ceil(file.size / PART_SIZE);
  let sent = 0;
  try {
    for (let i = 0; i < count; i++) {
      const part = file.slice(i * PART_SIZE, Math.min(file.size, (i + 1) * PART_SIZE));
      const r = await xhrSend({
        method: "POST", url: `/api/upload?id=${id}&index=${i}`, body: part, contentType: "application/octet-stream",
        onUpload: (loaded) => task.set(1 + ((sent + loaded) / file.size) * 59),
      });
      if (!r.ok) { task.fail(); return r; }
      sent += part.size;
    }
    task.wait("Processing on server");
    const r = await xhrSend({ method: "POST", url, headers: { "X-Upload-Id": id, "X-Upload-Parts": String(count) } });
    if (r.ok) task.done(); else task.fail();
    return r;
  } catch (e) {
    task.fail();
    throw e;
  }
}
