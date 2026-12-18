// Read-only: the workspace as the signed-in user is allowed to see it.
// All changes go through /api/action.
import { connection } from "next/server";
import { viewFor } from "@/lib/actions";
import { currentUser, toSessionUser } from "@/lib/server/auth";
import { streamJson } from "@/lib/server/stream";
import { loadWorkspace } from "@/lib/server/workspace";

export async function GET() {
  await connection();
  try {
    const u = await currentUser();
    if (!u) return Response.json({ error: "Please sign in." }, { status: 401 });
    const { rev, state } = await loadWorkspace();
    return streamJson({ rev, view: viewFor(state, toSessionUser(u)) });
  } catch {
    return Response.json({ error: "Database unavailable" }, { status: 503 });
  }
}
