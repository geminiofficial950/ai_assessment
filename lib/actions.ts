// All workspace changes. Run on the server only (app/api/action), after authentication.
// Each handler checks the role permission (spec 07) and the per-student scope.
import { sha256Text, uid } from "./crypto";
import {
  blockingDependencies, can, canSeeStudent, categoryAccess, excludedUnits, placementStatus, unitEligibility, type Permission,
} from "./gating";
import { revisionChecksum } from "./seed";
import type {
  AppState, AssessmentInstance, ClientRecord, CreditTransfer, CTStatus, Decision, ExtractedField, Facility, FileRef,
  QualificationSettings, Revision, SessionUser, SourceDoc, Student, TemplateField, TemplateVersion, Trainer, UnitOutcome,
  VisitCriterion, Category,
} from "./types";
import { CATEGORY_LABEL } from "./types";

const CT_STATUSES: CTStatus[] = ["requested", "approved", "declined"];

export class ActionError extends Error {}

export interface Ctx {
  user: SessionUser;
  now: string;
}

type Audit = { action: string; entity: string; before?: string; after?: string; source?: string };
type Handler = (d: AppState, ctx: Ctx, args: never) => Audit;

function ensure(ctx: Ctx, p: Permission) {
  if (!can(ctx.user.role, p)) throw new ActionError("Your role does not have permission for this action.");
}
function scope(d: AppState, ctx: Ctx, studentId: string) {
  if (!canSeeStudent(d, ctx.user, studentId)) throw new ActionError("You do not have access to this student.");
}
function instance(d: AppState, ctx: Ctx, id: string) {
  const ins = d.instances.find((i) => i.id === id);
  if (!ins) throw new ActionError("Assessment not found.");
  scope(d, ctx, ins.studentId);
  return ins;
}
function version(d: AppState, templateId: string, versionId: string) {
  const v = d.templates.find((t) => t.id === templateId)?.versions.find((x) => x.id === versionId);
  if (!v) throw new ActionError("Template version not found.");
  return v;
}
const str = (v: unknown, max = 4000) => (typeof v === "string" ? v.slice(0, max) : "");
const EDITABLE: AssessmentInstance["status"][] = ["Not started", "Draft", "In review"];

/** Assign every approved template to a student, except units with approved credit transfer. Never creates tasks without a template. */
function syncAssignments(d: AppState, studentId: string) {
  const excluded = excludedUnits(d, studentId);
  d.instances = d.instances.filter(
    (i) => !(i.studentId === studentId && excluded.has(i.unit) && i.status === "Not started" && Object.keys(i.evidence).length === 0),
  );
  for (const t of d.templates) {
    if (excluded.has(t.unit)) continue;
    const latest = [...t.versions].reverse().find((v) => v.approved);
    if (!latest) continue;
    if (d.instances.some((i) => i.studentId === studentId && i.templateId === t.id)) continue;
    d.instances.push({
      id: uid("ins"), studentId, templateId: t.id, templateVersionId: latest.id, unit: t.unit, category: t.category,
      status: "Not started", active: {}, evidence: {}, lockVersion: 0,
    });
  }
}

export function instanceChecksum(d: AppState, ins: AssessmentInstance) {
  const revs = Object.keys(ins.active).sort().map((q) => d.revisions.find((r) => r.id === ins.active[q])?.checksum ?? "");
  const marks = d.marks.filter((m) => m.instanceId === ins.id).map((m) => `${m.questionId}:${m.decision}:${m.feedback}`).sort();
  const amendments = d.amendments.filter((a) => a.instanceId === ins.id).length;
  return sha256Text(JSON.stringify({ revs, marks, tv: ins.templateVersionId, amendments }));
}

function pushRevision(d: AppState, ctx: Ctx, ins: AssessmentInstance, q: string, r: Omit<Revision, "id" | "checksum" | "instanceId" | "questionId" | "createdAt" | "templateVersionId" | "author">) {
  const rev: Revision = {
    ...r, id: uid("rev"), instanceId: ins.id, questionId: q, templateVersionId: ins.templateVersionId,
    author: ctx.user.name, createdAt: ctx.now, checksum: revisionChecksum(r.text, r.parentId, r.evidenceIds),
  };
  d.revisions.push(rev);
  return rev;
}

function answerFields(d: AppState, ins: AssessmentInstance): TemplateField[] {
  return version(d, ins.templateId, ins.templateVersionId).fieldMap.filter((f) => f.role === "answer");
}

export interface CandidateMeta { text: string; instruction: string; modelId: string; promptConfig: string; evidenceIds: string[] }

const H = {
  // ---------- students ----------
  createStudent(d, ctx, a: {
    studentId: string; studentCode?: string; name: string; dob: string; residence: string; nationalities: string[]; nationalityVerified: boolean;
    languages: string[]; englishLevel: string; firstLanguage?: string; education: string; employment: string; notes: string; trainerId: string;
    sources: SourceDoc[]; fields: ExtractedField[]; creditTransfers: CreditTransfer[];
  }) {
    ensure(ctx, "manage-students");
    if (!str(a.name).trim()) throw new ActionError("Name is required.");
    if (!a.sources?.some((s) => s.kind === "enrolment")) throw new ActionError("Enrolment form is required.");
    if (!a.sources?.some((s) => s.kind === "ptr")) throw new ActionError("Pre-training review is required.");
    if (a.trainerId && !d.trainers.some((t) => t.id === a.trainerId)) throw new ActionError("Unknown trainer.");
    // Student ID from the enrolment form (spec 02); a new one is issued only if the form has none.
    const given = str(a.studentCode, 30).trim().toUpperCase();
    if (given && !/^[A-Z0-9-]{3,30}$/.test(given)) throw new ActionError("Student ID may only contain letters, numbers and dashes.");
    if (given && d.students.some((s) => s.code === given)) throw new ActionError(`Student ID ${given} already exists.`);
    if ((a.creditTransfers ?? []).some((c) => !CT_STATUSES.includes(c.status) || !d.units.some((u) => u.code === c.unit))) throw new ActionError("Choose a status for each credit transfer.");
    let n = d.students.length + 1;
    let code = given || `STU${String(n).padStart(3, "0")}`;
    while (!given && d.students.some((s) => s.code === code)) code = `STU${String(++n).padStart(3, "0")}`;
    const s: Student = {
      id: a.studentId, code, name: str(a.name, 200).trim(), dob: str(a.dob, 40), residence: "Australia",
      nationalities: (a.nationalities ?? []).map((x) => str(x, 80)), nationalityVerified: !!a.nationalityVerified && (a.nationalities ?? []).length > 0,
      languages: (a.languages ?? []).map((x) => str(x, 80)), englishLevel: str(a.englishLevel, 60), firstLanguage: str(a.firstLanguage, 80), education: str(a.education, 200),
      employment: str(a.employment, 200), notes: str(a.notes), trainerId: a.trainerId ?? "", sources: a.sources, fields: a.fields ?? [],
      creditTransfers: (a.creditTransfers ?? []).map((c) => ({ ...c, evidenceFiles: c.evidenceFiles ?? [], decidedBy: c.status === "requested" ? undefined : ctx.user.name, decidedAt: c.status === "requested" ? undefined : ctx.now })),
      createdAt: ctx.now,
    };
    d.students.push(s);
    syncAssignments(d, s.id);
    return { action: "Created student from verified intake", entity: s.id, source: a.sources.map((x) => `${x.name} (${x.sha256.slice(0, 12)})`).join(", ") };
  },

  updateStudent(d, ctx, a: { id: string; patch: Partial<Pick<Student, "nationalities" | "nationalityVerified" | "languages" | "englishLevel" | "firstLanguage" | "education" | "employment" | "notes" | "trainerId">> }) {
    ensure(ctx, "manage-students");
    const s = d.students.find((x) => x.id === a.id);
    if (!s) throw new ActionError("Student not found.");
    const before = JSON.stringify(s);
    const p = a.patch ?? {};
    if (p.nationalities) s.nationalities = p.nationalities.map((x) => str(x, 80));
    if (p.languages) s.languages = p.languages.map((x) => str(x, 80));
    if (p.englishLevel !== undefined) s.englishLevel = str(p.englishLevel, 60);
    if (p.firstLanguage !== undefined) s.firstLanguage = str(p.firstLanguage, 80);
    if (p.education !== undefined) s.education = str(p.education, 200);
    if (p.employment !== undefined) s.employment = str(p.employment, 200);
    if (p.notes !== undefined) s.notes = str(p.notes);
    if (p.trainerId !== undefined) {
      if (p.trainerId && !d.trainers.some((t) => t.id === p.trainerId)) throw new ActionError("Unknown trainer.");
      s.trainerId = p.trainerId;
    }
    s.nationalityVerified = !!(p.nationalityVerified ?? s.nationalityVerified) && s.nationalities.length > 0;
    return { action: "Updated student profile", entity: s.id, before: sha256Text(before).slice(0, 12), after: sha256Text(JSON.stringify(s)).slice(0, 12) };
  },

  setCreditTransfer(d, ctx, a: { studentId: string; unit: string; status: CTStatus; evidence: string; evidenceFiles?: FileRef[] }) {
    ensure(ctx, "decide-credit");
    const s = d.students.find((x) => x.id === a.studentId);
    if (!s || !d.units.some((u) => u.code === a.unit)) throw new ActionError("Student or unit not found.");
    if (!CT_STATUSES.includes(a.status)) throw new ActionError("Choose a status for the credit transfer.");
    const existing = s.creditTransfers.find((c) => c.unit === a.unit);
    const rec: CreditTransfer = {
      unit: a.unit, status: a.status, evidence: str(a.evidence), evidenceFiles: [...(existing?.evidenceFiles ?? []), ...(a.evidenceFiles ?? [])],
      decidedBy: a.status === "requested" ? undefined : ctx.user.name, decidedAt: a.status === "requested" ? undefined : ctx.now,
    };
    const before = existing?.status ?? "none";
    if (existing) Object.assign(existing, rec);
    else s.creditTransfers.push(rec);
    syncAssignments(d, s.id);
    return { action: `Credit transfer ${a.unit}`, entity: s.id, before, after: a.status };
  },

  // ---------- trainers and qualification ----------
  saveTrainer(d, ctx, a: { trainer: Trainer }) {
    ensure(ctx, "manage-trainers");
    const t = a.trainer;
    if (!str(t.name).trim()) throw new ActionError("Trainer name is required.");
    const rec: Trainer = { id: t.id, name: str(t.name, 120).trim() };
    const i = d.trainers.findIndex((x) => x.id === t.id);
    if (i >= 0) d.trainers[i] = rec;
    else d.trainers.push(rec);
    return { action: i >= 0 ? "Updated trainer" : "Added trainer", entity: rec.id };
  },

  saveUnit(d, ctx, a: { code: string; simulationAllowed: boolean; workplaceRequired: boolean; conditionsVerified: boolean; verificationSource: string }) {
    ensure(ctx, "manage-units");
    const u = d.units.find((x) => x.code === a.code);
    if (!u) throw new ActionError("Unit not found.");
    if (a.conditionsVerified && !str(a.verificationSource).trim()) throw new ActionError("Record the official source used to verify the conditions.");
    const before = JSON.stringify({ s: u.simulationAllowed, w: u.workplaceRequired, v: u.conditionsVerified });
    Object.assign(u, { simulationAllowed: !!a.simulationAllowed, workplaceRequired: !!a.workplaceRequired, conditionsVerified: !!a.conditionsVerified, verificationSource: str(a.verificationSource, 300) });
    return { action: `Updated unit conditions ${u.code}`, entity: u.code, before, after: JSON.stringify({ s: u.simulationAllowed, w: u.workplaceRequired, v: u.conditionsVerified }) };
  },

  saveQualification(d, ctx, a: QualificationSettings) {
    ensure(ctx, "manage-units");
    const hours = a.placementHours === null ? null : Number(a.placementHours);
    if (hours !== null && !(hours >= 0)) throw new ActionError("Placement hours must be zero or more.");
    if (a.hoursVerified && !str(a.hoursSource).trim()) throw new ActionError("Record the verified official source for placement hours.");
    d.qualification = { placementHours: hours, hoursSource: str(a.hoursSource, 300), hoursVerified: !!a.hoursVerified && hours !== null };
    return { action: "Updated placement hour requirement", entity: "CHC33021", after: `${hours ?? "unset"} (${d.qualification.hoursVerified ? "verified" : "verification pending"})` };
  },

  // ---------- placement ----------
  saveFacility(d, ctx, a: { facility: Facility }) {
    ensure(ctx, "manage-placement");
    const f = a.facility;
    scope(d, ctx, f.studentId);
    if (!str(f.name).trim()) throw new ActionError("Facility name is required.");
    if (!["Aged care", "Disability", "Other"].includes(f.type)) throw new ActionError("Choose the facility type.");
    if (!["Not started", "In progress", "Completed"].includes(f.status)) throw new ActionError("Choose the placement status.");
    const hours = Number(f.verifiedHours);
    if (!(hours >= 0)) throw new ActionError("Verified hours must be zero or more.");
    const existing = d.facilities.find((x) => x.id === f.id);
    const rec: Facility = {
      id: existing?.id ?? uid("fac"), studentId: f.studentId, name: str(f.name, 200).trim(), type: f.type, address: str(f.address, 300),
      supervisor: str(f.supervisor, 200), start: str(f.start, 20), end: str(f.end, 20), status: f.status, verifiedHours: hours,
      duties: str(f.duties), records: str(f.records), attachments: existing?.attachments ?? [],
    };
    if (existing) Object.assign(existing, rec);
    else d.facilities.push(rec);
    return { action: existing ? "Updated facility" : "Added facility", entity: rec.id, before: existing ? `${existing.status}, ${existing.verifiedHours}h` : undefined, after: `${rec.status}, ${rec.verifiedHours}h` };
  },

  deleteFacility(d, ctx, a: { id: string }) {
    ensure(ctx, "manage-placement");
    const f = d.facilities.find((x) => x.id === a.id);
    if (!f) throw new ActionError("Facility not found.");
    scope(d, ctx, f.studentId);
    if (d.visits.some((v) => v.facilityId === f.id)) throw new ActionError("Facility has recorded visits and cannot be removed.");
    d.facilities = d.facilities.filter((x) => x.id !== a.id);
    d.clients = d.clients.filter((c) => c.facilityId !== a.id);
    return { action: "Removed facility", entity: a.id };
  },

  addFacilityAttachment(d, ctx, a: { facilityId: string; file: FileRef; unit: string; description: string }) {
    ensure(ctx, "add-evidence");
    const f = d.facilities.find((x) => x.id === a.facilityId);
    if (!f) throw new ActionError("Facility not found.");
    scope(d, ctx, f.studentId);
    if (!d.units.some((u) => u.code === a.unit)) throw new ActionError("Choose the unit this record supports.");
    f.attachments.push({ ...a.file, unit: a.unit, description: str(a.description, 300) });
    return { action: "Filed supporting record", entity: f.id, after: `${a.file.name} → ${a.unit}`, source: a.file.sha256 };
  },

  saveClient(d, ctx, a: { client: ClientRecord }) {
    ensure(ctx, "manage-placement");
    const c = a.client;
    const f = d.facilities.find((x) => x.id === c.facilityId);
    if (!f) throw new ActionError("Facility not found.");
    scope(d, ctx, f.studentId);
    if (!/^[A-Z]{2}\d{2,3}$/.test(c.ref)) throw new ActionError("Client reference must be a code such as AC01 or DS01, never a name.");
    if (!str(c.authority).trim()) throw new ActionError("Record the consent or other authority for this client information.");
    const existing = d.clients.find((x) => x.id === c.id);
    const rec: ClientRecord = {
      id: existing?.id ?? uid("cl"), facilityId: c.facilityId, ref: c.ref, age: str(c.age, 40), conditions: (c.conditions ?? []).map((x) => str(x, 80)),
      culture: str(c.culture, 120), communication: str(c.communication, 500), support: (c.support ?? []).map((x) => str(x, 80)),
      activities: existing?.activities ?? [], authority: str(c.authority, 300),
    };
    if (existing) Object.assign(existing, rec);
    else d.clients.push(rec);
    return { action: existing ? "Updated client profile" : "Added client profile", entity: rec.ref };
  },

  addActivity(d, ctx, a: { clientId: string; date: string; description: string; verifiedBy: string; evidenceFiles: FileRef[] }) {
    ensure(ctx, "add-evidence");
    const c = d.clients.find((x) => x.id === a.clientId);
    const f = c && d.facilities.find((x) => x.id === c.facilityId);
    if (!c || !f) throw new ActionError("Client not found.");
    scope(d, ctx, f.studentId);
    if (!str(a.date) || !str(a.description).trim()) throw new ActionError("Date and description of the actual activity are required.");
    if (new Date(a.date) > new Date(ctx.now)) throw new ActionError("Activities must have already happened.");
    c.activities.push({ id: uid("act"), date: str(a.date, 20), description: str(a.description, 1000), verifiedBy: str(a.verifiedBy, 200), evidenceFiles: a.evidenceFiles ?? [] });
    return { action: "Recorded actual activity", entity: c.ref };
  },

  // ---------- responses and revisions ----------
  saveResponse(d, ctx, a: { instanceId: string; q: string; text: string }) {
    ensure(ctx, "edit-responses");
    const ins = instance(d, ctx, a.instanceId);
    const unit = d.units.find((u) => u.code === ins.unit);
    if (!categoryAccess(unit, ins.category, placementStatus(d, ins.studentId)).available) throw new ActionError("This category is locked.");
    if (!EDITABLE.includes(ins.status)) throw new ActionError("This record is submitted or signed. An amendment is required to change it.");
    if (!answerFields(d, ins).some((f) => f.id === a.q)) throw new ActionError("Not a writable answer field.");
    const evId = uid("ev");
    ins.evidence[a.q] = { id: evId, text: str(a.text, 20000), submittedAt: ctx.now };
    const prev = d.revisions.find((r) => r.id === ins.active[a.q]);
    if (prev) prev.status = "superseded";
    const rev = pushRevision(d, ctx, ins, a.q, { parentId: prev?.id ?? null, text: str(a.text, 20000), origin: "student", evidenceIds: [evId], reason: "Student response", status: "active" });
    ins.active[a.q] = rev.id;
    ins.lockVersion++;
    if (ins.status === "Not started") ins.status = "Draft";
    return { action: `Saved response ${a.q}`, entity: ins.id, before: prev?.id, after: rev.id };
  },

  submitInstance(d, ctx, a: { instanceId: string }) {
    ensure(ctx, "edit-responses");
    const ins = instance(d, ctx, a.instanceId);
    if (!EDITABLE.includes(ins.status)) throw new ActionError("Already submitted.");
    const blocking = blockingDependencies(d, ins.templateId, ins.templateVersionId);
    if (blocking.length) throw new ActionError(`Blocked until mandatory evidence is available: ${blocking.map((b) => b.document).join(", ")}.`);
    const missing = answerFields(d, ins).filter((f) => !ins.evidence[f.id]?.text.trim());
    if (missing.length) throw new ActionError(`Answer every question before submitting (${missing.map((m) => m.id).join(", ")}).`);
    const before = ins.status;
    ins.status = "Submitted";
    ins.lockVersion++;
    return { action: "Submitted assessment", entity: ins.id, before, after: ins.status };
  },

  replaceActiveDraft(d, ctx, a: { instanceId: string; q: string; c: CandidateMeta; expectedActiveId?: string; reason: string }) {
    ensure(ctx, "revise-drafts");
    const ins = instance(d, ctx, a.instanceId);
    if (!EDITABLE.includes(ins.status)) throw new ActionError("Submitted or signed records cannot be overwritten. An amendment is required.");
    if (ins.active[a.q] !== a.expectedActiveId) throw new ActionError("This draft changed since the candidate was generated. Compare again.");
    const prev = d.revisions.find((r) => r.id === ins.active[a.q]);
    if (!prev) throw new ActionError("No draft to replace.");
    prev.status = "superseded";
    const rev = pushRevision(d, ctx, ins, a.q, {
      parentId: prev.id, text: str(a.c.text, 20000), origin: "ai-edit", evidenceIds: prev.evidenceIds, instruction: str(a.c.instruction, 500),
      modelId: str(a.c.modelId, 120), promptConfig: str(a.c.promptConfig, 120), reason: str(a.reason, 500) || "Replace active draft", status: "active",
    });
    ins.active[a.q] = rev.id;
    ins.lockVersion++;
    return { action: `Replaced active draft ${a.q}`, entity: ins.id, before: prev.id, after: rev.id };
  },

  saveAlternative(d, ctx, a: { instanceId: string; q: string; c: CandidateMeta; reason: string }) {
    ensure(ctx, "revise-drafts");
    const ins = instance(d, ctx, a.instanceId);
    const prev = d.revisions.find((r) => r.id === ins.active[a.q]);
    if (!prev) throw new ActionError("No draft to branch from.");
    const rev = pushRevision(d, ctx, ins, a.q, {
      parentId: prev.id, text: str(a.c.text, 20000), origin: "ai-edit", evidenceIds: prev.evidenceIds, instruction: str(a.c.instruction, 500),
      modelId: str(a.c.modelId, 120), promptConfig: str(a.c.promptConfig, 120), reason: str(a.reason, 500) || "Save as new copy", status: "alternative",
    });
    return { action: `Saved new copy ${a.q}`, entity: ins.id, after: rev.id };
  },

  discardCandidate(d, ctx, a: { instanceId: string; q: string }) {
    ensure(ctx, "revise-drafts");
    const ins = instance(d, ctx, a.instanceId);
    return { action: `Discarded candidate ${a.q}`, entity: ins.id };
  },

  restoreRevision(d, ctx, a: { revisionId: string; reason: string }) {
    ensure(ctx, "revise-drafts");
    const src = d.revisions.find((r) => r.id === a.revisionId);
    if (!src) throw new ActionError("Revision not found.");
    const ins = instance(d, ctx, src.instanceId);
    if (!EDITABLE.includes(ins.status)) throw new ActionError("Submitted or signed records cannot be overwritten. An amendment is required.");
    const prev = d.revisions.find((r) => r.id === ins.active[src.questionId]);
    if (prev) prev.status = "superseded";
    const rev = pushRevision(d, ctx, ins, src.questionId, { parentId: prev?.id ?? null, text: src.text, origin: "restore", evidenceIds: src.evidenceIds, reason: str(a.reason, 500) || `Restored from ${src.id}`, status: "active" });
    ins.active[src.questionId] = rev.id;
    ins.lockVersion++;
    return { action: "Restored historical revision", entity: ins.id, before: prev?.id, after: rev.id };
  },

  // ---------- marking ----------
  setAiSuggestion(d, ctx, a: { instanceId: string; q: string; suggestion: string }) {
    ensure(ctx, "mark");
    const ins = instance(d, ctx, a.instanceId);
    const m = d.marks.find((x) => x.instanceId === ins.id && x.questionId === a.q);
    if (m) m.aiSuggestion = str(a.suggestion);
    else d.marks.push({ instanceId: ins.id, questionId: a.q, aiSuggestion: str(a.suggestion), decision: null, feedback: "" });
    return { action: `AI feedback suggestion ${a.q}`, entity: ins.id };
  },

  recordDecision(d, ctx, a: { instanceId: string; q: string; decision: Decision; feedback: string }) {
    ensure(ctx, "mark");
    const ins = instance(d, ctx, a.instanceId);
    if (!["Submitted", "In review", "Marked"].includes(ins.status)) throw new ActionError("Only submitted work can be marked.");
    if (a.decision !== "S" && a.decision !== "NS") throw new ActionError("Invalid decision.");
    const m = d.marks.find((x) => x.instanceId === ins.id && x.questionId === a.q);
    const before = m?.decision ?? "none";
    const rec = { decision: a.decision, feedback: str(a.feedback), assessor: ctx.user.name, at: ctx.now };
    if (m) Object.assign(m, rec);
    else d.marks.push({ instanceId: ins.id, questionId: a.q, ...rec });
    ins.status = answerFields(d, ins).every((f) => d.marks.some((x) => x.instanceId === ins.id && x.questionId === f.id && x.decision)) ? "Marked" : "In review";
    ins.lockVersion++;
    return { action: `Assessor decision ${a.q}`, entity: ins.id, before, after: a.decision };
  },

  setOutcome(d, ctx, a: { studentId: string; unit: string; status: UnitOutcome["status"] }) {
    ensure(ctx, "approve-outcome");
    scope(d, ctx, a.studentId);
    if (a.status === "Competent") {
      const e = unitEligibility(d, a.studentId, a.unit);
      if (!e.eligible) throw new ActionError(`Not eligible for Competent: ${e.reasons.slice(0, 3).join("; ")}.`);
    }
    const i = d.outcomes.findIndex((o) => o.studentId === a.studentId && o.unit === a.unit);
    const before = i >= 0 ? d.outcomes[i].status : "Pending";
    const rec: UnitOutcome = { studentId: a.studentId, unit: a.unit, status: a.status, approvedBy: ctx.user.name, at: ctx.now };
    if (i >= 0) d.outcomes[i] = rec;
    else d.outcomes.push(rec);
    return { action: `Unit outcome ${a.unit}`, entity: a.studentId, before, after: a.status };
  },

  addVisit(d, ctx, a: { studentId: string; facilityId: string; date: string; clientRef: string; units: string[]; criteria: VisitCriterion[]; followUp: string }) {
    ensure(ctx, "record-visit");
    scope(d, ctx, a.studentId);
    const f = d.facilities.find((x) => x.id === a.facilityId && x.studentId === a.studentId);
    if (!f || f.status === "Not started") throw new ActionError("Choose a facility where the placement has started.");
    if (!a.date || new Date(a.date) > new Date(ctx.now)) throw new ActionError("Enter the actual visit date. Future visits cannot be recorded.");
    if (a.clientRef && !d.clients.some((c) => c.facilityId === f.id && c.ref === a.clientRef)) throw new ActionError("Unknown client reference for this facility.");
    // Criteria must be real observation requirements from the student's assigned observation templates.
    const obs = d.instances.filter((i) => i.studentId === a.studentId && i.category === "TrainerObservation" && a.units.includes(i.unit));
    const valid = new Set(obs.flatMap((i) => answerFields(d, i).map((fl) => `${i.templateId}:${fl.id}`)));
    for (const c of a.criteria ?? []) {
      if (!valid.has(`${c.templateId}:${c.fieldId}`)) throw new ActionError("A criterion is not an observation requirement for the selected units.");
      if (!["S", "NS", "NO"].includes(c.result)) throw new ActionError("Choose a result for every observation requirement.");
      for (const l of c.linkedTo ?? []) {
        // Only where valid: linked requirement must be another selected observation requirement.
        if (!valid.has(`${l.templateId}:${l.fieldId}`) || (l.templateId === c.templateId && l.fieldId === c.fieldId))
          throw new ActionError("An observation can only be linked to other requirements of the selected units.");
        if (c.result === "NO") throw new ActionError("A Not Observed result cannot be linked to other requirements.");
      }
    }
    const trainerId = ctx.user.trainerId ?? "";
    d.visits.push({
      id: uid("vis"), studentId: a.studentId, trainerId, facilityId: f.id, date: str(a.date, 20), clientRef: str(a.clientRef, 10),
      units: a.units, criteria: a.criteria.map((c) => ({ ...c, notes: str(c.notes, 2000) })), followUp: str(a.followUp), createdAt: ctx.now,
    });
    return { action: "Recorded trainer visit", entity: a.studentId, after: `${a.date} ${f.name}` };
  },

  // ---------- signing (password re-authentication is checked by the route before this runs) ----------
  sign(d, ctx, a: { instanceId: string; drawing?: FileRef }) {
    const role = ctx.user.role === "student" ? "student" : ctx.user.role === "trainer" ? "trainer" : null;
    if (!role) throw new ActionError("Only students and trainers sign.");
    ensure(ctx, role === "student" ? "sign-student" : "sign-trainer");
    const ins = instance(d, ctx, a.instanceId);
    if (role === "student" && !["Submitted", "In review", "Marked", "Signed"].includes(ins.status)) throw new ActionError("Submit the assessment before signing the declaration.");
    if (role === "trainer" && ins.status !== "Marked" && ins.status !== "Signed") throw new ActionError("Trainer signs after every question is marked.");
    const checksum = instanceChecksum(d, ins);
    if (d.signatures.some((s) => s.instanceId === ins.id && s.role === role && s.boundChecksum === checksum)) throw new ActionError("Already signed for this revision.");
    // The route stores the drawn signature and sets this reference itself; clients cannot supply one.
    if (!a.drawing?.fileId) throw new ActionError("Draw your signature in the box to sign.");
    const drawing: FileRef = { fileId: str(a.drawing.fileId, 40), name: str(a.drawing.name, 120), size: Number(a.drawing.size) || 0, sha256: str(a.drawing.sha256, 64), uploadedAt: str(a.drawing.uploadedAt, 40), uploadedBy: str(a.drawing.uploadedBy, 200) };
    d.signatures.push({ id: uid("sig"), instanceId: ins.id, role, signerId: ctx.user.id, signerName: ctx.user.name, boundChecksum: checksum, at: ctx.now, method: "Password re-authentication and drawn signature", drawing });
    const valid = d.signatures.filter((s) => s.instanceId === ins.id && s.boundChecksum === checksum);
    const before = ins.status;
    if (valid.some((s) => s.role === "student") && valid.some((s) => s.role === "trainer")) ins.status = "Signed";
    return { action: `${role === "student" ? "Student" : "Trainer"} signed`, entity: ins.id, before, after: `${ins.status} #${checksum.slice(0, 12)}` };
  },

  requestAmendment(d, ctx, a: { instanceId: string; reason: string }) {
    ensure(ctx, "amend");
    if (!str(a.reason).trim()) throw new ActionError("A reason is required for an amendment.");
    const ins = instance(d, ctx, a.instanceId);
    if (ins.status !== "Signed" && ins.status !== "Submitted" && ins.status !== "Marked") throw new ActionError("Only submitted or signed records need an amendment.");
    const before = ins.status;
    d.amendments.push({ id: uid("amd"), instanceId: ins.id, reason: str(a.reason, 1000), requestedBy: ctx.user.name, at: ctx.now });
    ins.status = "Draft";
    const o = d.outcomes.find((x) => x.studentId === ins.studentId && x.unit === ins.unit);
    if (o && o.status === "Competent") Object.assign(o, { status: "Pending", approvedBy: undefined, at: ctx.now });
    ins.lockVersion++;
    return { action: "Opened amendment", entity: ins.id, before, after: "Draft", source: str(a.reason, 300) };
  },

  // ---------- templates ----------
  addTemplateVersion(d, ctx, a: { templateId?: string; unit: string; category: Category; version: Omit<TemplateVersion, "version"> }) {
    ensure(ctx, "manage-templates");
    if (!d.units.some((u) => u.code === a.unit)) throw new ActionError("Unknown unit.");
    let t = a.templateId ? d.templates.find((x) => x.id === a.templateId) : undefined;
    if (a.templateId && !t) throw new ActionError("Template not found.");
    if (!t) {
      t = { id: uid("tpl"), unit: a.unit, category: a.category, title: `${a.unit} ${CATEGORY_LABEL[a.category]}`, versions: [] };
      d.templates.push(t);
    }
    const v: TemplateVersion = { ...a.version, version: t.versions.length + 1, approved: false, mappingReviewed: false };
    t.versions.push(v);
    return { action: t.versions.length === 1 ? "Uploaded master template" : "Uploaded new master version", entity: t.id, after: `v${v.version} ${v.file.sha256.slice(0, 12)}` };
  },

  saveFieldMap(d, ctx, a: { templateId: string; versionId: string; fieldMap: TemplateField[] }) {
    ensure(ctx, "manage-templates");
    const v = version(d, a.templateId, a.versionId);
    if (v.approved) throw new ActionError("An approved skeleton cannot be changed. Upload a new master version.");
    const anchors = new Set(v.fieldMap.map((f) => `${f.anchor.type}:${f.anchor.name}`));
    for (const f of a.fieldMap) {
      if (!anchors.has(`${f.anchor.type}:${f.anchor.name}`)) throw new ActionError("Field anchors come from the scan and cannot be invented.");
      if (!(f.maxChars > 0)) throw new ActionError(`Set a character limit for ${f.id}.`);
      if (f.role === "identity" && !f.identityKey) throw new ActionError(`Choose which identity value fills ${f.id}.`);
    }
    v.fieldMap = a.fieldMap.map((f) => ({ ...f, label: str(f.label, 500), guide: str(f.guide, 4000), ambiguous: false }));
    v.mappingReviewed = true;
    return { action: "Reviewed field mapping", entity: a.templateId, after: `${v.fieldMap.length} fields` };
  },

  resolveDependency(d, ctx, a: { templateId: string; versionId: string; depId: string; status: "linked" | "uploaded" | "generic"; resolution: string; file?: FileRef }) {
    ensure(ctx, "manage-templates");
    const dep = version(d, a.templateId, a.versionId).dependencies.find((x) => x.id === a.depId);
    if (!dep) throw new ActionError("Dependency not found.");
    if (a.status === "uploaded" && !a.file) throw new ActionError("Upload the authentic source file.");
    dep.status = a.status;
    dep.resolution = a.status === "generic" ? "Generic blank form, clearly labelled GENERIC TEMPLATE, not an actual record" : str(a.resolution, 300);
    dep.file = a.file;
    return { action: `Dependency resolved (${a.status})`, entity: a.templateId, after: dep.document };
  },

  approveTemplateVersion(d, ctx, a: { templateId: string; versionId: string }) {
    ensure(ctx, "manage-templates");
    const v = version(d, a.templateId, a.versionId);
    if (v.unsupported) throw new ActionError(`Unsupported template: ${v.unsupported}`);
    if (!v.mappingReviewed) throw new ActionError("Review the field mapping before approval.");
    if (!v.fieldMap.some((f) => f.role === "answer")) throw new ActionError("No answer fields are mapped.");
    const blocking = v.dependencies.filter((x) => x.mandatory && x.status === "missing");
    if (blocking.length) throw new ActionError(`Resolve ${blocking.length} missing mandatory attachment(s) first.`);
    v.approved = true;
    for (const s of d.students) syncAssignments(d, s.id);
    return { action: "Approved master skeleton", entity: a.templateId, after: `v${v.version}` };
  },

  recordExport(d, ctx, a: { studentId: string; detail: string }) {
    ensure(ctx, "export");
    scope(d, ctx, a.studentId);
    return { action: "Exported portfolio", entity: a.studentId, after: str(a.detail, 300) };
  },

  // ---------- quality review ----------
  raiseFlag(d, ctx, a: { studentId: string; instanceId?: string; note: string }) {
    ensure(ctx, "flag-issues");
    scope(d, ctx, a.studentId);
    if (!str(a.note).trim()) throw new ActionError("Describe the issue.");
    d.flags.push({ id: uid("flag"), studentId: a.studentId, instanceId: a.instanceId, note: str(a.note, 2000), raisedBy: ctx.user.name, at: ctx.now });
    return { action: "Flagged issue", entity: a.instanceId ?? a.studentId, source: str(a.note, 200) };
  },

  resolveFlag(d, ctx, a: { flagId: string }) {
    ensure(ctx, "flag-issues");
    const f = d.flags.find((x) => x.id === a.flagId);
    if (!f) throw new ActionError("Flag not found.");
    f.resolvedBy = ctx.user.name;
    f.resolvedAt = ctx.now;
    return { action: "Resolved flag", entity: f.id };
  },

  // ---------- settings (server-only: called by /api/settings, refused from the browser) ----------
  recordAiSetting(d, ctx, a: { action: string; before?: string; after?: string }) {
    if (ctx.user.role !== "admin") throw new ActionError("Only the administrator changes settings.");
    return { action: str(a.action, 120), entity: "settings:ai", before: a.before ? str(a.before, 200) : undefined, after: a.after ? str(a.after, 200) : undefined };
  },
} satisfies Record<string, Handler>;

/** Actions only server routes may run, never a client through /api/action. */
export const SERVER_ONLY_ACTIONS = new Set<string>(["recordAiSetting"]);

export type ActionName = keyof typeof H;
export type ActionArgs<N extends ActionName> = Parameters<(typeof H)[N]>[2];
export const ACTIONS = H as Record<ActionName, (d: AppState, ctx: Ctx, args: unknown) => Audit>;

/** Apply one action to a draft workspace and append its audit entry. Throws ActionError on rejection. */
export function applyAction(d: AppState, ctx: Ctx, name: string, args: unknown) {
  const h = (ACTIONS as Record<string, (d: AppState, ctx: Ctx, args: unknown) => Audit>)[name];
  if (!h) throw new ActionError("Unknown action.");
  const audit = h(d, ctx, args ?? {});
  d.audit.unshift({ id: uid("aud"), at: ctx.now, actor: ctx.user.name, role: ctx.user.role, ...audit });
  return audit;
}

/** Only what this user may see (spec 07 / 10: no cross-student leakage). */
export function viewFor(s: AppState, user: SessionUser): AppState {
  const ids = new Set(s.students.filter((x) => canSeeStudent(s, user, x.id)).map((x) => x.id));
  const ins = s.instances.filter((i) => ids.has(i.studentId));
  const insIds = new Set(ins.map((i) => i.id));
  const facs = s.facilities.filter((f) => ids.has(f.studentId));
  const facIds = new Set(facs.map((f) => f.id));
  return {
    ...s,
    students: s.students.filter((x) => ids.has(x.id)),
    instances: ins,
    revisions: s.revisions.filter((r) => insIds.has(r.instanceId)),
    marks: s.marks.filter((m) => insIds.has(m.instanceId)),
    signatures: s.signatures.filter((m) => insIds.has(m.instanceId)),
    amendments: s.amendments.filter((m) => insIds.has(m.instanceId)),
    outcomes: s.outcomes.filter((o) => ids.has(o.studentId)),
    visits: s.visits.filter((v) => ids.has(v.studentId)),
    facilities: facs,
    clients: s.clients.filter((c) => facIds.has(c.facilityId)),
    flags: user.role === "reviewer" || user.role === "admin" ? s.flags.filter((f) => ids.has(f.studentId)) : [],
    audit: can(user.role, "read-audit") ? s.audit : [],
  };
}
