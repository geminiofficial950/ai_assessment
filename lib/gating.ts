import type { AppState, Category, Role, SessionUser, Unit } from "./types";

export type PlacementStatus = "none" | "in-progress" | "completed";

export function placementStatus(state: AppState, studentId: string): PlacementStatus {
  const fs = state.facilities.filter((f) => f.studentId === studentId && f.status !== "Not started");
  if (fs.length === 0) return "none";
  return fs.every((f) => f.status === "Completed") ? "completed" : "in-progress";
}

export function verifiedHours(state: AppState, studentId: string): number {
  return state.facilities
    .filter((f) => f.studentId === studentId)
    .reduce((n, f) => n + (Number.isFinite(f.verifiedHours) ? f.verifiedHours : 0), 0);
}

export interface Access {
  available: boolean;
  reason: string;
}

/** Spec 04: before placement only theory and permitted simulation; during placement unlock workplace and visits. */
export function categoryAccess(unit: Unit | undefined, category: Category, ps: PlacementStatus): Access {
  switch (category) {
    case "Theory":
      return { available: true, reason: "Available" };
    case "Simulation":
      if (!unit?.conditionsVerified) return { available: false, reason: "Unit conditions not verified" };
      return unit.simulationAllowed
        ? { available: true, reason: "Where permitted" }
        : { available: false, reason: "Not permitted by unit conditions" };
    case "WorkPlacement":
      return ps === "none"
        ? { available: false, reason: "Placement required" }
        : { available: true, reason: ps === "completed" ? "Placement completed" : "Evidence-based work only" };
    case "TrainerObservation":
      return ps === "none"
        ? { available: false, reason: "Placement visit required" }
        : { available: true, reason: "Trainer records actual observations" };
  }
}

export function tabAccess(category: Category, ps: PlacementStatus): Access {
  if (category === "WorkPlacement" || category === "TrainerObservation") return categoryAccess(undefined, category, ps);
  return { available: true, reason: "" };
}

/** Units excluded from assessment because credit transfer was approved. */
export function excludedUnits(state: AppState, studentId: string): Set<string> {
  const s = state.students.find((x) => x.id === studentId);
  return new Set((s?.creditTransfers ?? []).filter((c) => c.status === "approved").map((c) => c.unit));
}

/** Mandatory attachments still missing for an instance's pinned template version. */
export function blockingDependencies(state: AppState, templateId: string, versionId: string) {
  const v = state.templates.find((t) => t.id === templateId)?.versions.find((x) => x.id === versionId);
  return (v?.dependencies ?? []).filter((d) => d.mandatory && d.status === "missing");
}

/**
 * Spec 07: Competent only after applicable evidence and assessor approval.
 * Unverified unit conditions block the claim (spec 08).
 */
export function unitEligibility(state: AppState, studentId: string, unitCode: string): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const unit = state.units.find((u) => u.code === unitCode);
  const ps = placementStatus(state, studentId);
  if (!unit?.conditionsVerified) reasons.push("Unit conditions verification pending");
  const docs = state.instances.filter((i) => i.studentId === studentId && i.unit === unitCode);
  if (docs.length === 0) reasons.push("No assessment documents assigned");
  for (const d of docs) {
    if (d.category === "Simulation" && !unit?.simulationAllowed) continue;
    if (d.status !== "Marked" && d.status !== "Signed") {
      reasons.push(`${d.category}: ${d.status.toLowerCase()}`);
      continue;
    }
    const ns = state.marks.filter((m) => m.instanceId === d.id && m.decision === "NS");
    if (ns.length) reasons.push(`${d.category}: ${ns.length} not satisfactory`);
  }
  if (unit?.workplaceRequired) {
    if (ps === "none") reasons.push("Workplace evidence requires a placement");
    if (!docs.some((d) => d.category === "WorkPlacement")) reasons.push("No workplace evidence document assigned");
  }
  return { eligible: reasons.length === 0, reasons };
}

export type Permission =
  | "manage-students" | "manage-trainers" | "manage-templates" | "manage-units" | "manage-placement"
  | "add-evidence" | "edit-responses" | "revise-drafts" | "learning-support"
  | "mark" | "approve-outcome" | "record-visit" | "sign-student" | "sign-trainer" | "amend"
  | "export" | "read-audit" | "decide-credit" | "flag-issues";

/** Spec 07 permissions table. */
const MATRIX: Record<Role, Permission[]> = {
  admin: ["manage-students", "manage-trainers", "manage-templates", "manage-units", "manage-placement", "add-evidence", "revise-drafts", "export", "decide-credit", "amend"],
  student: ["edit-responses", "add-evidence", "revise-drafts", "learning-support", "sign-student"],
  trainer: ["mark", "approve-outcome", "record-visit", "sign-trainer", "amend"],
  reviewer: ["read-audit", "flag-issues"],
};

export function can(role: Role, p: Permission): boolean {
  return MATRIX[role]?.includes(p) ?? false;
}

/** Which students a user may see: students their own record, trainers their assigned students. */
export function canSeeStudent(state: AppState, user: SessionUser, studentId: string): boolean {
  if (user.role === "admin" || user.role === "reviewer") return true;
  if (user.role === "student") return user.studentId === studentId;
  const s = state.students.find((x) => x.id === studentId);
  return !!s && !!user.trainerId && s.trainerId === user.trainerId;
}

export const ROLE_LABEL: Record<Role, string> = {
  admin: "Administrator",
  student: "Student",
  trainer: "Trainer / assessor",
  reviewer: "Quality reviewer",
};
