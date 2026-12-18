// Loads and saves the workspace with optimistic locking. Concurrent edits are retried
// against the latest copy, so two people never silently overwrite each other.
import { getDb, WORKSPACE_ID, type WorkspaceDoc } from "./db";
import { ActionError, applyAction, viewFor } from "@/lib/actions";
import { buildSeed, SCHEMA } from "@/lib/seed";
import type { AppState, SessionUser } from "@/lib/types";

if (typeof window !== "undefined") throw new Error("server only");

export async function loadWorkspace(): Promise<{ rev: number; state: AppState }> {
  const col = (await getDb()).collection<WorkspaceDoc>("workspaces");
  const doc = await col.findOne({ _id: WORKSPACE_ID });
  if (doc && (doc.state as AppState).schema === SCHEMA) return { rev: doc.rev, state: doc.state as AppState };
  // First run, or data from an older prototype schema: start from the spec's unit list only.
  const state = buildSeed();
  await col.updateOne({ _id: WORKSPACE_ID }, { $set: { state, updatedAt: new Date() }, $inc: { rev: 1 } }, { upsert: true });
  const fresh = await col.findOne({ _id: WORKSPACE_ID });
  return { rev: fresh!.rev, state: fresh!.state as AppState };
}

export async function runAction(user: SessionUser, name: string, args: unknown) {
  const col = (await getDb()).collection<WorkspaceDoc>("workspaces");
  for (let attempt = 0; attempt < 4; attempt++) {
    const { rev, state } = await loadWorkspace();
    const draft = structuredClone(state);
    applyAction(draft, { user, now: new Date().toISOString() }, name, args); // throws ActionError
    if (draft.audit.length > 5000) draft.audit.length = 5000;
    const res = await col.updateOne({ _id: WORKSPACE_ID, rev }, { $set: { state: draft, updatedAt: new Date() }, $inc: { rev: 1 } });
    if (res.modifiedCount === 1) return { rev: rev + 1, view: viewFor(draft, user) };
    // Someone saved first: reload and re-apply on top of their change.
  }
  throw new ActionError("The workspace is busy. Please try again.");
}
