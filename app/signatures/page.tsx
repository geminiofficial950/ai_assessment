import type { Metadata } from "next";
import { Signatures } from "@/components/features/signatures";

export const metadata: Metadata = { title: "Signatures" };

export default function Page() {
  return <Signatures />;
}
