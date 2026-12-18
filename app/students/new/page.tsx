import type { Metadata } from "next";
import { Intake } from "@/components/features/intake";

export const metadata: Metadata = { title: "New student" };

export default function Page() {
  return <Intake />;
}
