import type { Metadata } from "next";
import { Versions } from "@/components/features/versions";

export const metadata: Metadata = { title: "Versions" };

export default function Page() {
  return <Versions />;
}
