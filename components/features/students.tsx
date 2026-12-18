"use client";

import Link from "next/link";
import { Card, Empty, PageHeader, StatusBadge, Table, formatDate } from "@/components/ui";
import { can, placementStatus } from "@/lib/gating";
import { setCurrentStudent, useAppState, useSession } from "@/lib/store";

export function StudentsList() {
  const s = useAppState();
  const { user } = useSession();
  return (
    <>
      <PageHeader
        title="Students"
        description="Extract data once, verify it, then reuse it in every applicable document."
        actions={user && can(user.role, "manage-students") && (
          <Link href="/students/new" className="inline-flex h-11 items-center rounded-full bg-brand px-5 text-[15px] font-medium text-on-brand hover:bg-brand-ink">New student</Link>
        )}
      />
      <Card padded={false}>
        {s.students.length === 0 ? <div className="p-4"><Empty icon="students" title="No students" /></div> : (
          <Table head={["ID", "Name", "Trainer", "Placement", "Created", ""]}>
            {s.students.map((st) => {
              const ps = placementStatus(s, st.id);
              return (
                <tr key={st.id}>
                  <td className="tnum text-muted">{st.code}</td>
                  <td className="font-medium whitespace-nowrap">{st.name}</td>
                  <td className="whitespace-nowrap">{s.trainers.find((t) => t.id === st.trainerId)?.name ?? "Unassigned"}</td>
                  <td><StatusBadge status={ps === "none" ? "Not started" : ps === "completed" ? "Completed" : "In progress"} /></td>
                  <td className="whitespace-nowrap text-muted">{formatDate(st.createdAt)}</td>
                  <td className="text-right">
                    <Link href="/enrolment" onClick={() => setCurrentStudent(st.id)} className="inline-flex h-8 items-center rounded-full px-3 text-[13px] font-medium hover:bg-sunken">Open</Link>
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
    </>
  );
}
