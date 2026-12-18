import type { Metadata } from "next";
import { Enrolment } from "@/components/features/enrolment";

export const metadata: Metadata = { title: "Enrolment" };

export default function Page() {
  return <Enrolment />;
}
