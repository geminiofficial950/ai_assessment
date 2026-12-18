export type Role = "admin" | "student" | "trainer" | "reviewer";

export type Category = "Theory" | "Simulation" | "WorkPlacement" | "TrainerObservation";
export const CATEGORIES: Category[] = ["Theory", "Simulation", "WorkPlacement", "TrainerObservation"];
export const CATEGORY_LABEL: Record<Category, string> = {
  Theory: "Theory",
  Simulation: "Simulation",
  WorkPlacement: "Work Placement",
  TrainerObservation: "Trainer Observation",
};

/** Unit list from spec section 08. Assessment conditions must be verified before they are relied on. */
export interface Unit {
  code: string;
  title: string;
  group: "Core" | "Ageing" | "Disability";
  simulationAllowed: boolean;
  workplaceRequired: boolean;
  conditionsVerified: boolean;
  verificationSource: string;
}

export interface QualificationSettings {
  placementHours: number | null;
  hoursSource: string;
  hoursVerified: boolean;
}

/** A stored, write-once file (master template, source document or evidence). */
export interface FileRef {
  fileId: string;
  name: string;
  size: number;
  sha256: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface Provenance {
  docId: string;
  docName: string;
  page: number;
}

export interface ExtractedField {
  key: string;
  label: string;
  value: string;
  source: Provenance | "manual" | null;
  conflict?: { value: string; source: Provenance };
  missing?: boolean;
  resolved?: boolean;
}

export interface SourceDoc extends FileRef {
  kind: "enrolment" | "ptr" | "credit";
}

export type CTStatus = "requested" | "approved" | "declined";
export interface CreditTransfer {
  unit: string;
  status: CTStatus;
  evidence: string;
  evidenceFiles: FileRef[];
  decidedBy?: string;
  decidedAt?: string;
}

export interface Student {
  id: string;
  code: string;
  name: string;
  dob: string;
  residence: string;
  nationalities: string[];
  nationalityVerified: boolean;
  languages: string[];
  englishLevel: string;
  firstLanguage: string;
  education: string;
  employment: string;
  notes: string;
  trainerId: string;
  sources: SourceDoc[];
  fields: ExtractedField[];
  creditTransfers: CreditTransfer[];
  createdAt: string;
}

export type FacilityStatus = "Not started" | "In progress" | "Completed";
export interface Facility {
  id: string;
  studentId: string;
  name: string;
  type: "Aged care" | "Disability" | "Other";
  address: string;
  supervisor: string;
  start: string;
  end: string;
  status: FacilityStatus;
  verifiedHours: number;
  duties: string;
  records: string;
  /** Supporting records such as facility policies and verified reports, filed against a unit. */
  attachments: (FileRef & { unit: string; description: string })[];
}

export interface Activity {
  id: string;
  date: string;
  description: string;
  verifiedBy: string;
  evidenceFiles: FileRef[];
}

export interface ClientRecord {
  id: string;
  facilityId: string;
  ref: string;
  age: string;
  conditions: string[];
  culture: string;
  communication: string;
  support: string[];
  activities: Activity[];
  /** Consent or other applicable authority for recording this client's information. */
  authority: string;
}

export type AnchorType = "sdt" | "bookmark" | "acroform";
export type FieldRole = "answer" | "identity" | "declaration";
export type IdentityKey = "name" | "code" | "dob" | "unit" | "date" | "trainer";

export interface TemplateField {
  id: string;
  label: string;
  anchor: { type: AnchorType; name: string };
  role: FieldRole;
  identityKey?: IdentityKey;
  maxChars: number;
  /** Marking guide / benchmark from the assessor guide, used for AI feedback suggestions. */
  guide?: string;
  /** Set by the scan when the field's purpose cannot be determined; needs manual mapping. */
  ambiguous?: boolean;
}

export interface Dependency {
  id: string;
  question: string;
  document: string;
  mandatory: boolean;
  status: "missing" | "linked" | "uploaded" | "generic";
  resolution?: string;
  file?: FileRef;
}

export interface TemplateVersion {
  id: string;
  version: number;
  kind: "docx" | "pdf";
  file: FileRef;
  fieldMap: TemplateField[];
  dependencies: Dependency[];
  mappingReviewed: boolean;
  approved: boolean;
  /** Reason the template cannot be filled safely, if any. */
  unsupported?: string;
}

export interface Template {
  id: string;
  unit: string;
  category: Category;
  title: string;
  versions: TemplateVersion[];
}

export type RevisionStatus = "active" | "superseded" | "alternative" | "discarded";
export interface Revision {
  id: string;
  parentId: string | null;
  instanceId: string;
  questionId: string;
  templateVersionId: string;
  text: string;
  origin: "student" | "ai-edit" | "restore";
  evidenceIds: string[];
  instruction?: string;
  modelId?: string;
  promptConfig?: string;
  author: string;
  createdAt: string;
  reason: string;
  status: RevisionStatus;
  checksum: string;
}

export type InstanceStatus = "Not started" | "Draft" | "Submitted" | "In review" | "Marked" | "Signed";
export interface AssessmentInstance {
  id: string;
  studentId: string;
  templateId: string;
  templateVersionId: string;
  unit: string;
  category: Category;
  status: InstanceStatus;
  /** questionId -> active revision id */
  active: Record<string, string>;
  /** Original student responses (evidence), never altered by AI. */
  evidence: Record<string, { id: string; text: string; submittedAt: string }>;
  lockVersion: number;
}

export type Decision = "S" | "NS";
export interface Mark {
  instanceId: string;
  questionId: string;
  aiSuggestion?: string;
  decision: Decision | null;
  feedback: string;
  assessor?: string;
  at?: string;
}

export interface UnitOutcome {
  studentId: string;
  unit: string;
  status: "Pending" | "Competent" | "Not yet competent";
  approvedBy?: string;
  at?: string;
}

export type CriterionResult = "S" | "NS" | "NO";
export interface VisitCriterion {
  templateId: string;
  fieldId: string;
  unit: string;
  label: string;
  result: CriterionResult;
  notes: string;
  /** Other observation requirements this verified observation also satisfies. */
  linkedTo: { templateId: string; fieldId: string }[];
}
export interface Visit {
  id: string;
  studentId: string;
  trainerId: string;
  facilityId: string;
  date: string;
  clientRef: string;
  units: string[];
  criteria: VisitCriterion[];
  followUp: string;
  createdAt: string;
}

export interface SignEvent {
  id: string;
  instanceId: string;
  role: "student" | "trainer";
  signerId: string;
  signerName: string;
  boundChecksum: string;
  at: string;
  method: string;
  /** The signer's hand-drawn signature (mouse, touch or pen), stored write-once as a PNG file. */
  drawing?: FileRef;
}

export interface Trainer {
  id: string;
  name: string;
}

export interface AuditEntry {
  id: string;
  at: string;
  actor: string;
  role: Role;
  action: string;
  entity: string;
  before?: string;
  after?: string;
  source?: string;
}

export interface Amendment {
  id: string;
  instanceId: string;
  reason: string;
  requestedBy: string;
  at: string;
}

export interface Flag {
  id: string;
  studentId: string;
  instanceId?: string;
  note: string;
  raisedBy: string;
  at: string;
  resolvedBy?: string;
  resolvedAt?: string;
}

export interface AppState {
  schema: number;
  units: Unit[];
  qualification: QualificationSettings;
  students: Student[];
  trainers: Trainer[];
  facilities: Facility[];
  clients: ClientRecord[];
  templates: Template[];
  instances: AssessmentInstance[];
  revisions: Revision[];
  marks: Mark[];
  outcomes: UnitOutcome[];
  visits: Visit[];
  signatures: SignEvent[];
  amendments: Amendment[];
  flags: Flag[];
  audit: AuditEntry[];
}

/** The signed-in user, as the browser sees it. */
export interface SessionUser {
  id: string;
  username: string;
  name: string;
  role: Role;
  studentId?: string;
  trainerId?: string;
}
