import type { Metadata } from "next";
import { Marking } from "@/components/features/marking";

export const metadata: Metadata = { title: "Marking" };

export default function Page() {
  return <Marking />;
}
