"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { can, ROLE_LABEL } from "@/lib/gating";
import { login, logout, setCurrentStudent, useAppState, useCurrentStudentId, useSession } from "@/lib/store";
import { setTheme, useTheme } from "@/lib/theme";
import type { Role } from "@/lib/types";
import { Icon, type IconName } from "./icons";
import { Button, cx, Field, Input, Notice, Toaster } from "./ui";
import { ProgressPanel } from "./progress";

type Item = { href: string; label: string; icon: IconName; show: (r: Role) => boolean };
const all = () => true;
export const NAV: { group: string; items: Item[] }[] = [
  {
    group: "Administration",
    items: [
      { href: "/", label: "Dashboard", icon: "dashboard", show: all },
      { href: "/students", label: "Students", icon: "students", show: (r) => r !== "student" },
      { href: "/trainers", label: "Trainers", icon: "trainers", show: (r) => r === "admin" },
      { href: "/templates", label: "Template library", icon: "library", show: (r) => r === "admin" },
    ],
  },
  {
    group: "Student workspace",
    items: [
      { href: "/enrolment", label: "Enrolment", icon: "enrolment", show: all },
      { href: "/placement", label: "Placement", icon: "placement", show: all },
      { href: "/assessments", label: "Assessments", icon: "assessments", show: all },
      { href: "/portfolio", label: "Portfolio", icon: "portfolio", show: all },
    ],
  },
  {
    group: "Review & records",
    items: [
      { href: "/marking", label: "Marking", icon: "marking", show: (r) => r === "trainer" || r === "reviewer" },
      { href: "/signatures", label: "Signatures", icon: "signatures", show: (r) => r !== "reviewer" },
      { href: "/versions", label: "Versions", icon: "versions", show: (r) => can(r, "revise-drafts") || r === "reviewer" },
      { href: "/exports", label: "Exports", icon: "exports", show: (r) => can(r, "export") },
      { href: "/audit", label: "Audit", icon: "audit", show: (r) => can(r, "read-audit") },
    ],
  },
  {
    group: "System",
    items: [
      { href: "/settings", label: "Settings", icon: "settings", show: (r) => r === "admin" },
    ],
  },
];

export function ThemeToggle() {
  const theme = useTheme();
  const dark = theme === "dark";
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? "light" : "dark")}
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      title={dark ? "Light mode" : "Dark mode"}
      className="grid size-11 place-items-center rounded-full bg-sunken text-ink transition-colors hover:bg-line"
    >
      <Icon name={dark ? "sun" : "moon"} size={18} />
    </button>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const s = useAppState();
  const session = useSession();
  const studentId = useCurrentStudentId();

  // The page segment stays rendered (hidden) so routing and instant-navigation checks always see it.
  if (!session.loaded || !session.user)
    return (
      <>
        {session.loaded ? <SignIn /> : <div className="grid min-h-screen place-items-center text-sm text-muted">Loading…</div>}
        <div hidden aria-hidden>{children}</div>
      </>
    );
  const user = session.user;
  const inWorkspace = path !== "/" && (NAV[1].items.some((i) => path.startsWith(i.href)) || ["/marking", "/signatures", "/versions", "/exports"].some((h) => path.startsWith(h)));

  return (
    <div className="flex min-h-screen gap-3 p-3">
      <aside className="glass frost sticky top-3 z-20 hidden h-[calc(100vh-24px)] w-[68px] shrink-0 flex-col items-center rounded-[30px] bg-rail py-4 md:flex" aria-label="Main">
        <span className="mb-4 grid size-11 place-items-center rounded-2xl border-2 border-white/80 text-white" title="Stella Assessment Manager">
          <Icon name="sparkle" size={18} />
        </span>
        <nav className="flex flex-1 flex-col items-center gap-1">
          {NAV.map((g, gi) => {
            const items = g.items.filter((i) => i.show(user.role));
            if (!items.length) return null;
            return (
              <ul key={g.group} className={cx("flex flex-col items-center gap-1", gi > 0 && "mt-3 border-t border-white/10 pt-3")} aria-label={g.group}>
                {items.map((it) => {
                  const active = it.href === "/" ? path === "/" : path.startsWith(it.href);
                  return (
                    <li key={it.href} className="group relative">
                      <Link
                        href={it.href}
                        aria-label={it.label}
                        aria-current={active ? "page" : undefined}
                        className={cx("grid size-11 place-items-center rounded-2xl transition-colors", active ? "bg-white/15 text-white" : "text-white/60 hover:bg-white/10 hover:text-white")}
                      >
                        <Icon name={it.icon} size={18} />
                      </Link>
                      <span className="pointer-events-none absolute top-1/2 left-full z-30 ml-3 -translate-y-1/2 rounded-lg bg-ink px-2.5 py-1 text-xs font-medium whitespace-nowrap text-canvas opacity-0 transition-opacity group-hover:opacity-100">
                        {it.label}
                      </span>
                    </li>
                  );
                })}
              </ul>
            );
          })}
        </nav>
        <button onClick={() => void logout()} aria-label="Sign out" title="Sign out" className="mt-3 grid size-11 place-items-center rounded-2xl text-white/60 hover:bg-white/10 hover:text-white">
          <Icon name="logout" size={18} />
        </button>
        <span className="mt-2 grid size-11 place-items-center rounded-full bg-white text-xs font-bold text-[#111]" title={user.name}>
          {user.name.split(" ").map((p) => p[0]).join("").slice(0, 2)}
        </span>
      </aside>

      <div className="glass flex min-w-0 flex-1 flex-col rounded-[30px] bg-surface">
        {path !== "/" && <header className="flex items-center justify-between gap-3 px-6 pt-5">
          <div className="flex min-w-0 items-center gap-2">
            {inWorkspace && user.role !== "student" && s.students.length > 0 && (
              <select aria-label="Current student" value={studentId} onChange={(e) => setCurrentStudent(e.target.value)} className="h-10 rounded-full border-0 bg-sunken pr-8 pl-4 text-[13px] font-medium text-ink focus:outline-2 focus:outline-ink">
                <option value="">Select a student…</option>
                {s.students.map((st) => <option key={st.id} value={st.id}>{st.code} · {st.name}</option>)}
              </select>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden text-right text-[13px] leading-4 sm:block">
              <span className="block font-medium">{user.name}</span>
              <span className="text-[11px] text-muted">{ROLE_LABEL[user.role]}</span>
            </span>
            <ThemeToggle />
          </div>
        </header>}
        <main className={cx("w-full flex-1 px-6 pb-6", path === "/" ? "pt-6" : "pt-3")}>{children}</main>
      </div>
      <Toaster />
      <ProgressPanel />
    </div>
  );
}

function SignIn() {
  const [f, setF] = useState({ username: "", password: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login("login", f);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="fixed top-4 right-4"><ThemeToggle /></div>
      <form onSubmit={submit} className="glass frost w-full max-w-sm rounded-[30px] bg-surface p-7">
        <div className="mb-5 flex items-center gap-2">
          <span className="grid size-10 place-items-center rounded-2xl bg-rail text-white"><Icon name="sparkle" size={18} /></span>
          <div className="leading-5">
            <p className="font-bold">Stella Assessment Manager</p>
            <p className="text-xs text-muted">Sign in</p>
          </div>
        </div>
        <div className="flex flex-col gap-3">
          <Field label="Username" required>{(id) => <Input id={id} autoComplete="username" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} required />}</Field>
          <Field label="Password" required>
            {(id) => <Input id={id} type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required />}
          </Field>
          {error && <Notice tone="bad">{error}</Notice>}
          <Button variant="primary" type="submit" disabled={busy}>{busy ? "Please wait…" : "Sign in"}</Button>
        </div>
      </form>
    </main>
  );
}
