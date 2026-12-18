// Validation pipeline report and template preview for one assessment, optionally with candidate text.
import { canSeeStudent } from "@/lib/gating";
import { currentUser, sameOrigin, toSessionUser } from "@/lib/server/auth";
import { previewPages, runPipeline } from "@/lib/server/engine";
import { loadWorkspace } from "@/lib/server/workspace";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Forbidden" }, { status: 403 });
  const u = await currentUser().catch(() => null);
  if (!u) return Response.json({ error: "Please sign in." }, { status: 401 });
  const user = toSessionUser(u);
  const body = (await req.json().catch(() => ({}))) as { instanceId?: string; overrides?: Record<string, string>; preview?: boolean };
  const { state } = await loadWorkspace();
  const ins = state.instances.find((i) => i.id === body.instanceId);
  if (!ins || !canSeeStudent(state, user, ins.studentId)) return Response.json({ error: "Not found" }, { status: 404 });
  const overrides = Object.fromEntries(Object.entries(body.overrides ?? {}).filter(([, v]) => typeof v === "string").map(([k, v]) => [k, v.slice(0, 20000)]));
  try {
    const r = await runPipeline(state, ins, overrides);
    const pages = body.preview ? await previewPages(state, ins, overrides) : undefined;
    return Response.json({ steps: r.steps, pass: r.pass, pages });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
