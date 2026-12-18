import type { Metadata } from "next";
import { TemplateLibrary } from "@/components/features/templates";

export const metadata: Metadata = { title: "Template library" };

export default function Page() {
  return <TemplateLibrary />;
}
