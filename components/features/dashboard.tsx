"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { NAV, ThemeToggle } from "@/components/shell";
import { cx } from "@/components/ui";
import { can } from "@/lib/gating";
import { useAppState, useSession } from "@/lib/store";
import type { AppState, Role } from "@/lib/types";

// Short descriptions for portal pages, taken from the specification.
const DESC: Record<string, string> = {
  "/students": "Extract data once, verify it, then reuse it in every applicable document.",
  "/trainers": "Assigned students, visits, marking and authorised outcomes.",
  "/templates": "Existing templates are authoritative; masters cannot be changed.",
  "/enrolment": "Enrolment, pre-training review and optional credit transfer.",
  "/placement": "Facilities, de-identified clients and verified hours.",
  "/assessments": "Theory, simulation, work placement and trainer observation.",
  "/portfolio": "Structured folders, versions and supporting attachments.",
  "/marking": "AI suggests feedback; the assessor confirms or changes.",
  "/signatures": "Authenticated student and trainer signing events.",
  "/versions": "Rerun drafts without losing prior work.",
  "/exports": "Approved records as documents or ZIP with a manifest.",
  "/audit": "Actor, time, source, action and before/after version.",
  "/settings": "Choose the AI provider and model the portal uses.",
};

function pages(role: Role) {
  return NAV.flatMap((g) => g.items).filter((i) => i.href !== "/" && i.show(role));
}

function computeData(s: AppState) {
  const ins = s.instances;
  const done = ins.filter((i) => i.status === "Marked" || i.status === "Signed").length;
  const signed = ins.filter((i) => i.status === "Signed").length;
  const approvedTemplates = s.templates.filter((t) => t.versions.some((v) => v.approved)).length;
  // Per unit: share of assigned documents started and completed. Units without documents show as empty slots.
  const units = s.units.map((u) => {
    const list = ins.filter((i) => i.unit === u.code);
    return {
      code: u.code,
      assigned: list.length > 0,
      started: list.length ? list.filter((i) => i.status !== "Not started").length / list.length : 0,
      completed: list.length ? list.filter((i) => i.status === "Marked" || i.status === "Signed").length / list.length : 0,
    };
  });
  return { ins, done, signed, approvedTemplates, units };
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

function Segments({ value, accent }: { value: number; accent?: boolean }) {
  const n = 8, on = Math.round(value * n);
  return (
    <div className="flex gap-1.5" aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className={cx("h-[74px] flex-1 rounded-full", i < on ? (accent ? "bg-[var(--seg-accent)]" : "bg-[var(--seg)]") : "slot-empty")} />
      ))}
    </div>
  );
}

function RingBadge({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] font-medium", className)}>
      {value}%
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeOpacity=".25" strokeWidth="2" /><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray={`${(value / 100) * 37.7} 37.7`} transform="rotate(-90 8 8)" /></svg>
    </span>
  );
}

function KpiCard({ icon, title, value, of, accent, href }: { icon: IconName; title: string; value: number; of: number; accent?: boolean; href: string }) {
  return (
    <Link href={href} className={cx("glass flex flex-col justify-between rounded-[30px] p-6 transition-transform hover:-translate-y-0.5", accent ? "bg-accent text-on-accent" : "bg-card")}>
      <div className="flex items-center gap-3">
        <span className="grid size-12 place-items-center rounded-2xl bg-sunken text-ink"><Icon name={icon} size={18} /></span>
        <span className="text-base font-semibold">{title}</span>
      </div>
      <div className="mt-5 flex items-end gap-2">
        <span className="tnum text-[64px] leading-none font-medium tracking-tight">{value}</span>
        <span className="mb-1 flex flex-col items-start gap-1">
          <RingBadge value={pct(value, of)} className={accent ? "bg-sunken text-ink" : "bg-accent text-on-accent"} />
          <span className={cx("text-sm", accent ? "opacity-70" : "text-muted")}>/ {of}</span>
        </span>
      </div>
      <div className="mt-5"><Segments value={of ? value / of : 0} accent={accent} /></div>
    </Link>
  );
}

function Pill({ children, lime }: { children: ReactNode; lime?: boolean }) {
  return <span className={cx("glass mx-1 inline-grid h-14 w-20 translate-y-[-6px] place-items-center rounded-2xl align-middle", lime ? "bg-accent text-on-accent" : "bg-sunken text-ink")}>{children}</span>;
}

export function Dashboard() {
  const s = useAppState();
  const { user } = useSession();
  if (!user) return null;
  const d = computeData(s);
  const nav = pages(user.role);
  const tiles = nav.slice(0, 2);
  const list = nav.slice(2, 6);
  const heroHref = user.role === "admin" ? "/templates" : user.role === "trainer" || user.role === "reviewer" ? "/marking" : "/assessments";

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h1 className="text-[56px] leading-[1.05] font-medium tracking-tight">
          Managing <Pill><Icon name="students" size={22} /></Pill> Your Students
          <br />
          and <Pill lime><Icon name="sparkle" size={22} /></Pill> Assessments
        </h1>
        <div className="flex items-center gap-3">
          <ThemeToggle />
          {can(user.role, "manage-students") && (
            <Link href="/students/new" className="inline-flex h-14 items-center gap-2 rounded-full bg-brand px-7 text-base font-medium text-on-brand hover:bg-brand-ink">
              <Icon name="plus" size={18} /> Create a New Student
            </Link>
          )}
        </div>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-5">
          <nav className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" aria-label="Portal sections">
            <span className="shrink-0 rounded-full bg-brand px-6 py-3.5 text-[15px] font-medium text-on-brand">Dashboard</span>
            {nav.map((p) => (
              <Link key={p.href} href={p.href} className="glass shrink-0 rounded-full bg-sunken px-6 py-3.5 text-[15px] font-medium text-ink hover:bg-line">{p.label}</Link>
            ))}
          </nav>

          <div className="grid gap-5 lg:grid-cols-3">
            <KpiCard icon="assessments" title="Assessments completed" value={d.done} of={d.ins.length} href="/assessments" />
            <KpiCard icon="signatures" title="Signed records" value={d.signed} of={d.ins.length} accent href="/signatures" />
            <div className="glass relative flex min-h-[320px] flex-col justify-between overflow-hidden rounded-[30px] bg-hero p-7 text-white">
              <span aria-hidden className="absolute -top-16 -right-20 size-72 rounded-full opacity-70" style={{ background: "var(--hero-glow)" }} />
              <span aria-hidden className="absolute -right-6 bottom-16 size-40 rounded-full border border-white/15" />
              <p className="relative max-w-[16ch] text-[32px] leading-[1.12] font-medium">
                {d.approvedTemplates} of {s.templates.length} templates approved <Icon name="arrow" size={22} className="inline text-accent" />
              </p>
              <Link href={heroHref} className="relative mt-6 inline-flex h-14 items-center justify-center gap-2 rounded-full bg-white text-base font-medium text-[#111] hover:bg-white/90">
                {heroHref === "/templates" ? "Open template library" : heroHref === "/marking" ? "Open marking" : "Open assessments"} <Icon name="chevron" size={16} />
              </Link>
            </div>
          </div>

          <section className="glass rounded-[30px] bg-card p-6">
            <div className="flex flex-wrap items-center gap-5">
              <span className="grid size-12 place-items-center rounded-2xl bg-sunken"><Icon name="dashboard" size={18} /></span>
              <h2 className="text-[30px] font-medium tracking-tight">Statistics</h2>
              <span className="flex items-center gap-2 text-[15px]"><span className="size-2.5 rounded-full bg-[var(--started)]" />Started</span>
              <span className="flex items-center gap-2 text-[15px]"><span className="size-2.5 rounded-full bg-[var(--completed)]" />Completed</span>
              <span className="ml-auto rounded-2xl bg-sunken px-4 py-2.5 text-[15px]">{new Date().getFullYear()}</span>
            </div>
            <PillChart units={d.units} />
          </section>
        </div>

        <aside className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-4">
            {tiles.map((t) => (
              <Link key={t.href} href={t.href} className="glass flex h-44 flex-col items-center justify-center gap-5 rounded-[30px] bg-card text-base font-medium hover:bg-line">
                <span className="grid size-14 place-items-center rounded-2xl bg-sunken"><Icon name={t.icon} size={20} /></span>
                {t.label}
              </Link>
            ))}
          </div>
          {list.map((p) => (
            <Link key={p.href} href={p.href} className="glass group rounded-[30px] bg-card p-6 hover:bg-line">
              <div className="flex items-start justify-between">
                <span className="grid size-14 place-items-center rounded-2xl bg-sunken"><Icon name={p.icon} size={20} /></span>
                <Icon name="arrow" size={20} className="transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </div>
              <p className="mt-5 text-lg font-medium">{p.label}</p>
              <p className="mt-1 truncate text-[15px] text-muted">{DESC[p.href]}</p>
            </Link>
          ))}
        </aside>
      </div>
    </div>
  );
}

function PillChart({ units }: { units: { code: string; assigned: boolean; started: number; completed: number }[] }) {
  const ticks = [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1];
  const H = 300;
  const best = units.filter((u) => u.assigned).reduce<(typeof units)[number] | undefined>((a, b) => (!a || b.started > a.started ? b : a), undefined);
  return (
    <div className="relative mt-6 flex" role="img" aria-label={`Started and completed share per unit: ${units.filter((u) => u.assigned).map((u) => `${u.code} ${Math.round(u.started * 100)}% started, ${Math.round(u.completed * 100)}% completed`).join("; ") || "no documents assigned"}`}>
      <div className="flex w-10 shrink-0 flex-col justify-between pb-8 text-[13px] text-muted" style={{ height: H + 32 }}>
        {ticks.map((t) => <span key={t}>{t.toFixed(1)}</span>)}
      </div>
      <div className="relative flex-1 overflow-x-auto">
        <div className="absolute inset-x-0 top-0 flex flex-col justify-between" style={{ height: H }} aria-hidden>
          {ticks.map((t) => <span key={t} className="border-t border-line" />)}
        </div>
        <div className="relative flex min-w-max justify-around gap-2 px-1">
          {units.map((u) => {
            const empty = !u.assigned || u.started === 0;
            const hs = Math.max(u.started, 0.12) * H, hc = Math.max(u.completed, 0.12) * H * 0.98;
            return (
              <div key={u.code} className="flex flex-col items-center gap-3" title={u.assigned ? undefined : "No document assigned"}>
                <div className="relative w-[42px]" style={{ height: H }}>
                  {empty ? (
                    <div className="slot-empty absolute inset-0 rounded-full"><span className="absolute top-4 left-1/2 size-3.5 -translate-x-1/2 rounded-full bg-faint" /></div>
                  ) : (
                    <>
                      <div className="absolute inset-x-0 bottom-0 rounded-full bg-[var(--started)]" style={{ height: hs }}>
                        <span className="absolute top-3 left-1/2 size-3.5 -translate-x-1/2 rounded-full bg-white" />
                      </div>
                      <div className="absolute inset-x-0 bottom-0 rounded-full bg-[var(--completed)]" style={{ height: hc }}>
                        <span className="absolute top-3 left-1/2 size-3.5 -translate-x-1/2 rounded-full bg-on-accent" />
                      </div>
                      {u === best && (
                        <>
                          <span className="absolute left-full ml-2 rounded-full bg-[var(--started)] px-2.5 py-1 text-xs text-white" style={{ bottom: hs - 28 }}>{Math.round(u.started * 100)}%</span>
                          <span className="absolute right-full mr-2 rounded-full bg-[var(--completed)] px-2.5 py-1 text-xs text-on-accent" style={{ bottom: hc - 28 }}>{Math.round(u.completed * 100)}%</span>
                        </>
                      )}
                    </>
                  )}
                </div>
                <span className="w-16 text-center text-[11px] text-muted">{u.code}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
