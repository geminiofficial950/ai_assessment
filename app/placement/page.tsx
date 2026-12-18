import type { Metadata } from "next";
import { Placement } from "@/components/features/placement";

export const metadata: Metadata = { title: "Placement" };

export default function Page() {
  return <Placement />;
}
