"use client";

// Client view of the workspace. The server decides what this user may see and validates every change.
import { useSyncExternalStore } from "react";
import type { ActionArgs, ActionName } from "./actions";
import { trackedRequest } from "./progress";
import { buildSeed } from "./seed";
import type { AppState, SessionUser } from "./types";

const EMPTY = buildSeed();
let state: AppState = EMPTY;
let session: { user: SessionUser | null; loaded: boolean } = { user: null, loaded: false };
let currentStudentId = "";
let started = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

export class ActionError extends Error {}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route replies are route-specific JSON
function check(status: number, data: any) {
  if (status === 401) { session = { ...session, user: null }; notify(); }
  if (status < 200 || status >= 300) throw new ActionError(data?.error ?? `Request failed (${status}).`);
  return data;
}

async function json(res: Response) {
  return check(res.status, await res.json().catch(() => ({})));
}

function setView(view: AppState) {
  state = view;
  // Staff choose a student themselves; a signed-in student always sees their own record.
  if (!state.students.some((s) => s.id === currentStudentId)) currentStudentId = session.user?.studentId ?? "";
  notify();
}

export async function refresh() {
  const me = await fetch("/api/auth", { cache: "no-store" }).then((r) => r.json()).catch(() => ({ user: null }));
  session = { user: me.user ?? null, loaded: true };
  if (session.user) {
    const data = await fetch("/api/state", { cache: "no-store" }).then(json);
    setView(data.view);
  } else {
    state = EMPTY;
    notify();
  }
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  void refresh();
}

export function useAppState(): AppState {
  return useSyncExternalStore(subscribe, () => { start(); return state; }, () => EMPTY);
}

const SERVER_SESSION = { user: null, loaded: false };
export function useSession() {
  return useSyncExternalStore(subscribe, () => { start(); return session; }, () => SERVER_SESSION);
}

export function useCurrentStudentId() {
  return useSyncExternalStore(subscribe, () => currentStudentId, () => "");
}

export function setCurrentStudent(id: string) {
  currentStudentId = id;
  notify();
}

/** Run a server action. Resolves with the server's updated view; rejects with the server's reason. */
export async function act<N extends ActionName>(name: N, args: ActionArgs<N>, extra: { password?: string; drawing?: string; account?: { username: string; password: string } } = {}) {
  const res = await fetch("/api/action", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, args, ...extra }) });
  const data = await json(res);
  setView(data.view);
  return data as { warning?: string; view: AppState };
}

export async function login(op: "login", body: Record<string, string>) {
  const res = await fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op, ...body }) });
  await json(res);
  await refresh();
}

export async function logout() {
  await fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "logout" }) });
  currentStudentId = "";
  await refresh();
}

/** Upload bytes to a write-once endpoint, with visible upload and processing progress. */
export async function upload(url: string, file: File, label = `Uploading ${file.name}`) {
  const r = await trackedRequest({ method: "POST", url, body: file, contentType: "application/octet-stream", label });
  const data = check(r.status, r.data);
  if (data.view) setView(data.view);
  return data;
}

/** POST JSON. With a label, the request shows in the progress panel. */
export async function postJson(url: string, body: unknown, label?: string) {
  if (!label) return json(await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const r = await trackedRequest({ method: "POST", url, body: JSON.stringify(body), contentType: "application/json", label });
  return check(r.status, r.data);
}

/** Download a server-built file (document or ZIP) with progress, then save it. */
export async function download(url: string, label: string, fallbackName = "download") {
  const r = await trackedRequest({ method: "GET", url, label, stage: "Preparing file", blob: true });
  check(r.status, r.data);
  if (!r.blob) return;
  const href = URL.createObjectURL(r.blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = r.filename ?? fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
