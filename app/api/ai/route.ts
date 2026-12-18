// AI assistance endpoint. Uses the provider and model the administrator chose in Settings;
// until one is chosen, the original OpenRouter free models. Keys stay server-side.
import { can, type Permission } from "@/lib/gating";
import { generate, PROVIDERS } from "@/lib/server/ai-providers";
import { activeAi, recordUsage } from "@/lib/server/ai-settings";
import { currentUser, sameOrigin, toSessionUser } from "@/lib/server/auth";

/** Recorded on every AI revision (spec 05 backend controls). Bump when the prompts change. */
const PROMPT_CONFIG = "stella-ai-v1 (temperature 0.2, low reasoning)";
const TASK_PERMISSION: Record<string, Permission[]> = {
  revise: ["revise-drafts"], feedback: ["mark"], "organise-notes": ["record-visit"], "learning-support": ["learning-support"], "model-answer": ["learning-support"],
};
// Idempotency: the same job key returns the same result instead of generating a second candidate.
const done = new Map<string, { at: number; body: unknown }>();
// Default when nothing is chosen in Settings: free OpenRouter text models, tried in order. Checked against the public model list on 2026-12-17:
// langchain/raven-1:free and nvidia/nemotron-3.5-decision-8b:free are no longer listed, and
// scaledown/toolcall-fast:free only answers with tool calls, so none of those can produce text.
const FREE_MODELS = [
  "z-ai/glm-5.3:free",
  "google/gemma-4-31b-it:free",
  "nvidia/nemotron-3.5-lightning:free",
  "google/gemma-4-26b-a4b-it:free",
];

type Task = "revise" | "feedback" | "organise-notes" | "learning-support" | "model-answer";
const TASKS: Task[] = ["revise", "feedback", "organise-notes", "learning-support", "model-answer"];
const MAX = 4000;

const RULES = [
  "You assist an Australian RTO delivering CHC33021 Certificate III in Individual Support.",
  "Use natural Australian English, concise wording and correct sector terminology. Never use em dashes or en dashes.",
  "Never invent student work, observations, placement activities, records, signatures or competency decisions.",
  "Use only facts present in the supplied evidence. If the evidence is insufficient, say what is missing instead of filling gaps.",
  "Do not imitate accents or write in a persona. Do not infer anything from names, nationality, age or diagnosis.",
].join("\n");

function systemFor(task: Task) {
  switch (task) {
    case "revise":
      return `${RULES}\nTask: edit the student's own response according to the instruction. Keep every fact and claim the student made, add none. Return only the revised response text.`;
    case "feedback":
      return `${RULES}\nTask: suggest assessor feedback on the submitted response against the question. Start with "Suggested: Satisfactory" or "Suggested: Not satisfactory", then 1 to 3 sentences. The assessor makes the decision.`;
    case "organise-notes":
      return `${RULES}\nTask: organise the trainer's actual observation notes into clear bullet points. Do not add observations that are not in the notes.`;
    case "model-answer":
      return `${RULES}\nTask: write a short model answer to the question for learning purposes only. Begin with "Model answer (learning support only, not the student's work):". It is shown separately and is never placed in the student's assessment.`;
    case "learning-support":
      return `${RULES}\nTask: explain what the question is asking and what a strong answer covers, as learning support. Do not write the student's answer.`;
  }
}

/** Remove identifiers the model does not need. */
function scrub(s: string) {
  return s
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]")
    .replace(/\bSTU\d{3,}\b/g, "[student]")
    .replace(/\b(\+?61|0)[2-478](?:[ -]?\d){8}\b/g, "[phone]");
}

function clean(s: string) {
  return s.replace(/\s*[—–]\s*/g, ", ").replace(/,\s*,/g, ",").trim();
}

const hits = new Map<string, { n: number; t: number }>();
function limited(ip: string) {
  const nowMs = Date.now();
  const h = hits.get(ip);
  if (!h || nowMs - h.t > 60_000) {
    hits.set(ip, { n: 1, t: nowMs });
    return false;
  }
  h.n++;
  return h.n > 20;
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Forbidden" }, { status: 403 });
  const who = await currentUser().catch(() => null);
  if (!who) return Response.json({ error: "Please sign in." }, { status: 401 });
  const role = toSessionUser(who).role;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";
  if (limited(ip)) return Response.json({ error: "Too many AI requests. Wait a minute and try again." }, { status: 429 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const b = body as Record<string, unknown>;
  const task = b.task as Task;
  const str = (k: string) => (typeof b[k] === "string" ? (b[k] as string) : "");
  const question = str("question"), evidence = str("evidence"), instruction = str("instruction"), guide = str("guide");

  if (!TASKS.includes(task)) return Response.json({ error: "Unknown task." }, { status: 400 });
  if (!TASK_PERMISSION[task].some((p) => can(role, p))) return Response.json({ error: "Your role cannot use this AI task." }, { status: 403 });
  const key = str("idempotencyKey").slice(0, 100);
  const cached = key ? done.get(`${who._id}:${key}`) : undefined;
  if (cached && Date.now() - cached.at < 30 * 60_000) return Response.json(cached.body);
  if ([question, evidence, instruction, guide].some((s) => s.length > MAX))
    return Response.json({ error: `Inputs are limited to ${MAX} characters.` }, { status: 400 });
  if (task !== "learning-support" && task !== "model-answer" && !evidence.trim())
    return Response.json({ error: "No student evidence was supplied. AI cannot draft without actual evidence." }, { status: 422 });

  let ai: Awaited<ReturnType<typeof activeAi>>;
  try {
    ai = await activeAi();
  } catch (e) {
    console.error("AI settings could not be read:", (e as Error).message);
    return Response.json({ error: "AI settings could not be read. Check SETTINGS_SECRET in .env." }, { status: 503 });
  }
  if (!ai.key) {
    const name = ai.provider ? PROVIDERS.find((p) => p.id === ai.provider)?.label : "OpenRouter";
    return Response.json({ error: `AI is not configured. The administrator needs to add an API key for ${name} in Settings.` }, { status: 503 });
  }
  const provider = ai.provider ?? "openrouter";
  const models = ai.provider && ai.model ? [ai.model] : FREE_MODELS;

  const user = [
    question && `Question:\n${scrub(question)}`,
    evidence && `${task === "organise-notes" ? "Trainer notes" : "Student response (evidence)"}:\n${scrub(evidence)}`,
    guide && `Marking guide:\n${scrub(guide)}`,
    instruction && `Instruction:\n${scrub(instruction)}`,
  ].filter(Boolean).join("\n\n");

  const errors: string[] = [];
  const prompt = { system: systemFor(task), user, temperature: 0.2, maxTokens: 1800 };
  for (const model of models) for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await generate(provider, ai.key, model, prompt);
      // Tokens are billed even when the answer is unusable (for example truncated), so count them too.
      if (r.usage) await recordUsage(provider, model, r.usage, ai.provider ? ai.context : null).catch((e) => console.error("Token usage not recorded:", (e as Error).message));
      if (!r.ok) {
        errors.push(`${model}: ${r.error}`);
        if (r.retry) { await new Promise((res) => setTimeout(res, 800)); continue; } // retry once
        break;
      }
      // Recorded on the revision: which provider and model produced the text.
      const body = { text: clean(r.text), model: ai.provider ? `${provider}/${model}` : model, promptConfig: PROMPT_CONFIG };
      if (key) done.set(`${who._id}:${key}`, { at: Date.now(), body });
      return Response.json(body);
    } catch (e) {
      errors.push(`${model}: ${e instanceof Error ? e.name : "error"}`);
    }
  }
  const rejected = errors.some((e) => /API key rejected/.test(e));
  return Response.json({
    error: rejected ? "The AI provider rejected the API key. The administrator can update it in Settings."
      : ai.provider ? `The selected AI model did not answer (${errors.at(-1) ?? "unknown error"}). Try again, or choose another model in Settings.`
      : "All free models failed. Try again shortly.",
    details: errors,
  }, { status: 502 });
}
