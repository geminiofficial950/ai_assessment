import type { Metadata } from "next";
import { Assessments } from "@/components/features/assessments";

export const metadata: Metadata = { title: "Assessments" };

export default function Page() {
  return <Assessments />;
}
