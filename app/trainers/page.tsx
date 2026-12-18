import type { Metadata } from "next";
import { Trainers } from "@/components/features/records";

export const metadata: Metadata = { title: "Trainers" };

export default function Page() {
  return <Trainers />;
}
