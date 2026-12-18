"use client";

import { trackedRequest } from "./progress";

export type AiTask = "revise" | "feedback" | "organise-notes" | "learning-support" | "model-answer";

const AI_LABEL: Record<AiTask, string> = {
  revise: "AI revising draft",
  feedback: "AI suggesting feedback",
  "organise-notes": "AI organising notes",
  "learning-support": "AI preparing learning support",
  "model-answer": "AI writing model answer",
};

export async function callAi(input: {
  task: AiTask; question?: string; evidence?: string; instruction?: string; guide?: string; idempotencyKey?: string;
}): Promise<{ text: string; model: string; promptConfig: string }> {
  const r = await trackedRequest({ method: "POST", url: "/api/ai", body: JSON.stringify(input), contentType: "application/json", label: AI_LABEL[input.task], stage: "Waiting for the AI model" });
  const data = r.data as { error?: string; text: string; model: string; promptConfig: string };
  if (!r.ok) throw new Error(data.error ?? `AI request failed (${r.status}).`);
  return data;
}
