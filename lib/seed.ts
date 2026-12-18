// Initial workspace: only the unit list from spec section 08. No students, templates or questions
// are invented; those come from real uploads. Unit conditions start unverified.
import { sha256Text } from "./crypto";
import type { AppState, Unit } from "./types";

export const SCHEMA = 4;

const u = (code: string, title: string, group: Unit["group"]): Unit => ({
  code, title, group, simulationAllowed: false, workplaceRequired: false, conditionsVerified: false, verificationSource: "",
});

export const UNITS: Unit[] = [
  u("CHCCCS031", "Provide individualised support", "Core"),
  u("CHCCCS040", "Support independence and wellbeing", "Core"),
  u("CHCCOM005", "Communicate and work in health or community services", "Core"),
  u("CHCDIV001", "Work with diverse people", "Core"),
  u("CHCLEG001", "Work legally and ethically", "Core"),
  u("CHCCCS041", "Recognise healthy body systems", "Core"),
  u("HLTWHS002", "Follow safe work practices for direct client care", "Core"),
  u("HLTINF006", "Apply basic principles and practices of infection prevention and control", "Core"),
  u("CHCCCS038", "Facilitate the empowerment of people receiving support", "Core"),
  u("CHCAGE011", "Provide support to people living with dementia", "Ageing"),
  u("CHCPAL003", "Deliver care services using a palliative approach", "Ageing"),
  u("CHCAGE013", "Work effectively in aged care", "Ageing"),
  u("CHCDIS011", "Contribute to ongoing skills development using a strengths-based approach", "Disability"),
  u("CHCDIS012", "Support community participation and social inclusion", "Disability"),
  u("CHCDIS020", "Work effectively in disability support", "Disability"),
];

export function revisionChecksum(text: string, parentId: string | null, evidenceIds: string[]) {
  return sha256Text(JSON.stringify({ text, parentId, evidenceIds }));
}

export function buildSeed(): AppState {
  return {
    schema: SCHEMA,
    units: UNITS.map((x) => ({ ...x })),
    qualification: { placementHours: null, hoursSource: "", hoursVerified: false },
    students: [],
    trainers: [],
    facilities: [],
    clients: [],
    templates: [],
    instances: [],
    revisions: [],
    marks: [],
    outcomes: [],
    visits: [],
    signatures: [],
    amendments: [],
    flags: [],
    audit: [],
  };
}
