import { beforeEach, describe, expect, it } from "vitest";
import { ActionError, applyAction, instanceChecksum, viewFor, type Ctx } from "@/lib/actions";
import { categoryAccess, placementStatus, unitEligibility } from "@/lib/gating";
import { buildSeed } from "@/lib/seed";
import type { AppState, FileRef, SessionUser, TemplateField } from "@/lib/types";

const admin: SessionUser = { id: "u1", username: "admin", name: "Admin", role: "admin" };
const trainer: SessionUser = { id: "u2", username: "t", name: "Trainer A", role: "trainer", trainerId: "tr_a" };
const otherTrainer: SessionUser = { id: "u3", username: "t2", name: "Trainer B", role: "trainer", trainerId: "tr_b" };
const studentA: SessionUser = { id: "u4", username: "sa", name: "Student A", role: "student", studentId: "stu_a" };
const reviewer: SessionUser = { id: "u5", username: "r", name: "Reviewer", role: "reviewer" };
const file: FileRef = { fileId: "f_00000000000000000000", name: "x.txt", size: 1, sha256: "a".repeat(64), uploadedAt: "2026-01-01", uploadedBy: "Admin" };
let clock = 0;
const ctx = (user: SessionUser): Ctx => ({ user, now: new Date(Date.UTC(2026, 10, 1) + ++clock * 1000).toISOString() });
const run = (s: AppState, user: SessionUser, name: string, args: unknown) => applyAction(s, ctx(user), name, args);

const fields: TemplateField[] = [
  { id: "F01", label: "Student name", anchor: { type: "sdt", name: "Student name" }, role: "identity", identityKey: "name", maxChars: 100 },
  { id: "F02", label: "Q1", anchor: { type: "sdt", name: "Q1" }, role: "answer", maxChars: 900 },
  { id: "F03", label: "Q2", anchor: { type: "sdt", name: "Q2" }, role: "answer", maxChars: 900 },
];

function setup(depMissing = false) {
  const s = buildSeed();
  run(s, admin, "saveTrainer", { trainer: { id: "tr_a", name: "Trainer A", email: "", units: [] } });
  run(s, admin, "saveTrainer", { trainer: { id: "tr_b", name: "Trainer B", email: "", units: [] } });
  for (const [id, name] of [["stu_a", "Student A"], ["stu_b", "Student B"]]) {
    run(s, admin, "createStudent", {
      studentId: id, name, dob: "2000-01-01", residence: "Australia", nationalities: [], nationalityVerified: false, languages: [], englishLevel: "",
      education: "", employment: "", notes: "", trainerId: "tr_a", fields: [], creditTransfers: [],
      sources: [{ ...file, kind: "enrolment" }, { ...file, kind: "ptr" }],
    });
  }
  const add = (unit: string, category: string) => {
    run(s, admin, "addTemplateVersion", { unit, category, title: `${unit} ${category}`, version: { id: `tv_${unit}_${category}`, kind: "docx", file, fieldMap: fields, dependencies: depMissing ? [{ id: "dep1", question: "F03", document: "Support plan", mandatory: true, status: "missing" }] : [], mappingReviewed: false, approved: false } });
    const t = s.templates[s.templates.length - 1];
    run(s, admin, "saveFieldMap", { templateId: t.id, versionId: t.versions[0].id, fieldMap: fields });
    if (!depMissing) run(s, admin, "approveTemplateVersion", { templateId: t.id, versionId: t.versions[0].id });
    return t;
  };
  const theory = add("CHCCCS031", "Theory");
  add("CHCLEG001", "Theory");
  return { s, theory };
}
const insOf = (s: AppState, studentId: string, unit = "CHCCCS031", cat = "Theory") => s.instances.find((i) => i.studentId === studentId && i.unit === unit && i.category === cat)!;

describe("Assignment, credit transfer and gating (spec 02, 04)", () => {
  it("assigns approved templates only and never creates artificial tasks", () => {
    const { s } = setup();
    expect(s.instances.filter((i) => i.studentId === "stu_a").map((i) => i.unit).sort()).toEqual(["CHCCCS031", "CHCLEG001"]);
  });

  it("approved credit transfer excludes the unit; requested or declined does not", () => {
    const { s } = setup();
    run(s, admin, "setCreditTransfer", { studentId: "stu_a", unit: "CHCLEG001", status: "requested", evidence: "" });
    expect(insOf(s, "stu_a", "CHCLEG001")).toBeDefined();
    run(s, admin, "setCreditTransfer", { studentId: "stu_a", unit: "CHCLEG001", status: "approved", evidence: "SOA" });
    expect(insOf(s, "stu_a", "CHCLEG001")).toBeUndefined();
    run(s, admin, "setCreditTransfer", { studentId: "stu_a", unit: "CHCLEG001", status: "declined", evidence: "" });
    expect(insOf(s, "stu_a", "CHCLEG001")).toBeDefined();
  });

  it("locks workplace and observation before placement; simulation needs verified unit conditions", () => {
    const { s } = setup();
    const u = s.units.find((x) => x.code === "CHCCCS031")!;
    expect(categoryAccess(u, "WorkPlacement", placementStatus(s, "stu_a")).available).toBe(false);
    expect(categoryAccess(u, "Simulation", "none").available).toBe(false);
    run(s, admin, "saveUnit", { code: u.code, simulationAllowed: true, workplaceRequired: true, conditionsVerified: true, verificationSource: "training.gov.au" });
    expect(categoryAccess(s.units.find((x) => x.code === u.code), "Simulation", "none").available).toBe(true);
    run(s, admin, "saveFacility", { facility: { id: "", studentId: "stu_a", name: "Facility A", type: "Aged care", address: "", supervisor: "", start: "", end: "", status: "In progress", verifiedHours: 10, duties: "", records: "", attachments: [] } });
    expect(categoryAccess(u, "WorkPlacement", placementStatus(s, "stu_a")).available).toBe(true);
  });

  it("uses the student ID and first language from the enrolment forms", () => {
    const { s } = setup();
    const base = { name: "X", dob: "", residence: "Australia", nationalities: [], nationalityVerified: false, languages: [], englishLevel: "", firstLanguage: "Tagalog", education: "", employment: "", notes: "", trainerId: "", fields: [], creditTransfers: [], sources: [{ ...file, kind: "enrolment" }, { ...file, kind: "ptr" }] };
    run(s, admin, "createStudent", { ...base, studentId: "stu_c", studentCode: "stu777" });
    expect(s.students.find((x) => x.id === "stu_c")).toMatchObject({ code: "STU777", firstLanguage: "Tagalog" });
    expect(() => run(s, admin, "createStudent", { ...base, studentId: "stu_d", studentCode: "STU777" })).toThrow(/already exists/);
  });

  it("rejects client names as references and requires recorded authority", () => {
    const { s } = setup();
    run(s, admin, "saveFacility", { facility: { id: "", studentId: "stu_a", name: "F", type: "Aged care", address: "", supervisor: "", start: "", end: "", status: "In progress", verifiedHours: 0, duties: "", records: "", attachments: [] } });
    const facilityId = s.facilities[0].id;
    const client = { id: "", facilityId, ref: "Mrs Smith", age: "", conditions: [], culture: "", communication: "", support: [], activities: [], authority: "Consent form" };
    expect(() => run(s, admin, "saveClient", { client })).toThrow(/never a name/);
    expect(() => run(s, admin, "saveClient", { client: { ...client, ref: "AC01", authority: "" } })).toThrow(/authority/);
  });
});

describe("Regeneration and versions (spec 05)", () => {
  let s: AppState;
  beforeEach(() => {
    s = setup().s;
    run(s, studentA, "saveResponse", { instanceId: insOf(s, "stu_a").id, q: "F02", text: "I see the person is different and tell my supervisor." });
  });
  const cand = { text: "I notice a change and tell my supervisor.", instruction: "Clarity", modelId: "m", promptConfig: "p", evidenceIds: [] };

  it("replace keeps the old revision; new copy does not change the active draft; restore makes a new revision", () => {
    const ins = insOf(s, "stu_a");
    const v1 = ins.active.F02;
    run(s, admin, "saveAlternative", { instanceId: ins.id, q: "F02", c: cand, reason: "" });
    expect(insOf(s, "stu_a").active.F02).toBe(v1);
    run(s, admin, "replaceActiveDraft", { instanceId: ins.id, q: "F02", c: cand, expectedActiveId: v1, reason: "clearer" });
    const v2 = insOf(s, "stu_a").active.F02;
    expect(v2).not.toBe(v1);
    expect(s.revisions.find((r) => r.id === v1)!.status).toBe("superseded");
    expect(s.revisions.find((r) => r.id === v2)).toMatchObject({ parentId: v1, modelId: "m", promptConfig: "p", templateVersionId: ins.templateVersionId, reason: "clearer" });
    run(s, admin, "restoreRevision", { revisionId: v1, reason: "" });
    const v3 = s.revisions.find((r) => r.id === insOf(s, "stu_a").active.F02)!;
    expect(v3.text).toBe(s.revisions.find((r) => r.id === v1)!.text);
    expect(s.revisions.filter((r) => r.instanceId === ins.id && r.questionId === "F02")).toHaveLength(4);
  });

  it("optimistic locking rejects a candidate made from an older draft", () => {
    const ins = insOf(s, "stu_a");
    expect(() => run(s, admin, "replaceActiveDraft", { instanceId: ins.id, q: "F02", c: cand, expectedActiveId: "rev_old", reason: "" })).toThrow(/changed since/);
  });

  it("submitted records cannot be overwritten", () => {
    const ins = insOf(s, "stu_a");
    run(s, studentA, "saveResponse", { instanceId: ins.id, q: "F03", text: "I ask the person." });
    run(s, studentA, "submitInstance", { instanceId: ins.id });
    expect(() => run(s, admin, "replaceActiveDraft", { instanceId: ins.id, q: "F02", c: cand, expectedActiveId: insOf(s, "stu_a").active.F02, reason: "" })).toThrow(/cannot be overwritten/);
  });
});

describe("Marking, outcomes, signing and amendments (spec 07)", () => {
  function submitted() {
    const { s } = setup();
    const ins = insOf(s, "stu_a");
    run(s, studentA, "saveResponse", { instanceId: ins.id, q: "F02", text: "a" });
    run(s, studentA, "saveResponse", { instanceId: ins.id, q: "F03", text: "b" });
    run(s, studentA, "submitInstance", { instanceId: ins.id });
    return { s, ins: insOf(s, "stu_a") };
  }

  it("competent only after evidence, verified conditions and assessor approval", () => {
    const { s, ins } = submitted();
    expect(() => run(s, trainer, "setOutcome", { studentId: "stu_a", unit: "CHCCCS031", status: "Competent" })).toThrow(/Not eligible/);
    run(s, trainer, "recordDecision", { instanceId: ins.id, q: "F02", decision: "S", feedback: "" });
    run(s, trainer, "recordDecision", { instanceId: ins.id, q: "F03", decision: "S", feedback: "" });
    expect(unitEligibility(s, "stu_a", "CHCCCS031").reasons).toEqual(["Unit conditions verification pending"]);
    run(s, admin, "saveUnit", { code: "CHCCCS031", simulationAllowed: false, workplaceRequired: false, conditionsVerified: true, verificationSource: "training.gov.au" });
    run(s, trainer, "setOutcome", { studentId: "stu_a", unit: "CHCCCS031", status: "Competent" });
    expect(s.outcomes[0]).toMatchObject({ status: "Competent", approvedBy: "Trainer A" });
  });

  it("signatures bind to the signed revision; amendments require re-signing and renewed approval", () => {
    const { s, ins } = submitted();
    run(s, trainer, "recordDecision", { instanceId: ins.id, q: "F02", decision: "S", feedback: "" });
    run(s, trainer, "recordDecision", { instanceId: ins.id, q: "F03", decision: "S", feedback: "" });
    run(s, studentA, "sign", { instanceId: ins.id, drawing: file });
    run(s, trainer, "sign", { instanceId: ins.id, drawing: file });
    expect(insOf(s, "stu_a").status).toBe("Signed");
    const sum = instanceChecksum(s, insOf(s, "stu_a"));
    expect(s.signatures.every((x) => x.boundChecksum === sum)).toBe(true);
    run(s, trainer, "requestAmendment", { instanceId: ins.id, reason: "Q2 feedback" });
    expect(insOf(s, "stu_a").status).toBe("Draft");
    expect(s.signatures.some((x) => x.boundChecksum === instanceChecksum(s, insOf(s, "stu_a")))).toBe(false);
  });

  it("supports more than 10 signing events without synthetic signatures", () => {
    const { s, ins } = submitted();
    for (let k = 0; k < 6; k++) {
      run(s, trainer, "recordDecision", { instanceId: ins.id, q: "F02", decision: "S", feedback: `${k}` });
      run(s, trainer, "recordDecision", { instanceId: ins.id, q: "F03", decision: "S", feedback: "" });
      run(s, studentA, "sign", { instanceId: ins.id, drawing: file });
      run(s, trainer, "sign", { instanceId: ins.id, drawing: file });
      run(s, trainer, "requestAmendment", { instanceId: ins.id, reason: `round ${k}` });
      run(s, studentA, "submitInstance", { instanceId: ins.id });
    }
    expect(s.signatures.length).toBe(12);
    expect(new Set(s.signatures.map((x) => x.method))).toEqual(new Set(["Password re-authentication and drawn signature"]));
    expect(s.signatures.every((x) => x.drawing?.fileId === file.fileId)).toBe(true);
  });

  it("refuses to sign without a drawn signature", () => {
    const { s, ins } = submitted();
    expect(() => run(s, studentA, "sign", { instanceId: ins.id })).toThrow(/Draw your signature/);
    expect(s.signatures.length).toBe(0);
  });

  it("blocks submission until mandatory attachments exist", () => {
    const { s } = setup(true);
    const t = s.templates[0];
    expect(() => run(s, admin, "approveTemplateVersion", { templateId: t.id, versionId: t.versions[0].id })).toThrow(/missing mandatory/);
    run(s, admin, "resolveDependency", { templateId: t.id, versionId: t.versions[0].id, depId: "dep1", status: "generic", resolution: "" });
    run(s, admin, "approveTemplateVersion", { templateId: t.id, versionId: t.versions[0].id });
    expect(insOf(s, "stu_a")).toBeDefined();
  });
});

describe("Access control (spec 07, 10)", () => {
  it("prevents cross-student leakage in what each role can see", () => {
    const { s } = setup();
    run(s, studentA, "saveResponse", { instanceId: insOf(s, "stu_a").id, q: "F02", text: "secret A" });
    const view = viewFor(s, studentA);
    expect(view.students.map((x) => x.id)).toEqual(["stu_a"]);
    expect(view.instances.every((i) => i.studentId === "stu_a")).toBe(true);
    expect(view.audit).toEqual([]);
    expect(viewFor(s, otherTrainer).students).toEqual([]);
    expect(viewFor(s, reviewer).audit.length).toBeGreaterThan(0);
  });

  it("rejects actions outside a role or student scope", () => {
    const { s } = setup();
    expect(() => run(s, studentA, "saveResponse", { instanceId: insOf(s, "stu_b").id, q: "F02", text: "x" })).toThrow(ActionError);
    expect(() => run(s, otherTrainer, "recordDecision", { instanceId: insOf(s, "stu_a").id, q: "F02", decision: "S", feedback: "" })).toThrow(/access/);
    expect(() => run(s, trainer, "createStudent", {})).toThrow(/permission/);
    expect(() => run(s, admin, "saveResponse", { instanceId: insOf(s, "stu_a").id, q: "F02", text: "x" })).toThrow(/permission/);
    expect(() => run(s, studentA, "saveResponse", { instanceId: insOf(s, "stu_a").id, q: "F01", text: "x" })).toThrow(/writable answer/);
  });

  it("records actor, time, action and before/after on every change", () => {
    const { s } = setup();
    run(s, studentA, "saveResponse", { instanceId: insOf(s, "stu_a").id, q: "F02", text: "x" });
    expect(s.audit[0]).toMatchObject({ actor: "Student A", role: "student", action: "Saved response F02", after: insOf(s, "stu_a").active.F02 });
  });
});
