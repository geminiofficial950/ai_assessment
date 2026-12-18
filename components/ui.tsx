"use client";

import {
  useEffect, useId, useRef, useState, useSyncExternalStore,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { Icon, type IconName } from "./icons";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export { cx };

// ---------- Button ----------
type Variant = "primary" | "secondary" | "ghost" | "danger";
export function Button({
  variant = "secondary", size = "md", icon, className, children, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md"; icon?: IconName }) {
  return (
    <button
      {...rest}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-full font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-40",
        size === "sm" ? "h-9 px-4 text-[13px]" : "h-11 px-5 text-[15px]",
        variant === "primary" && "bg-brand text-on-brand hover:bg-brand-ink",
        variant === "secondary" && "glass bg-sunken text-ink hover:bg-line",
        variant === "ghost" && "text-ink hover:bg-sunken",
        variant === "danger" && "bg-bad-soft text-bad hover:bg-bad/15",
        className,
      )}
    >
      {icon && <Icon name={icon} size={size === "sm" ? 14 : 15} />}
      {children}
    </button>
  );
}

// ---------- Layout ----------
export function PageHeader({ title, description, actions, eyebrow }: { title: string; description?: string; actions?: ReactNode; eyebrow?: string }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-3xl">
        {eyebrow && <p className="mb-2 inline-flex rounded-full bg-accent px-3 py-1 text-xs font-medium text-on-accent">{eyebrow}</p>}
        <h1 className="text-[40px] leading-[1.1] font-medium tracking-tight text-ink">{title}</h1>
        {description && <p className="mt-2 text-[15px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, description, actions, children, className, padded = true }: {
  title?: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string; padded?: boolean;
}) {
  return (
    <section className={cx("glass rounded-[30px] bg-card", className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 px-6 pt-5 pb-3">
          <div className="min-w-0">
            {title && <h2 className="text-xl leading-7 font-medium tracking-tight text-ink">{title}</h2>}
            {description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={padded ? "px-6 pt-1 pb-6" : "pb-3"}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="glass rounded-[24px] bg-sunken px-5 py-4">
      <p className="text-[13px] font-medium text-muted">{label}</p>
      <p className="tnum mt-2 text-[36px] leading-none font-medium tracking-tight">{value}</p>
      {hint && <p className="mt-2 text-xs text-muted">{hint}</p>}
    </div>
  );
}

// ---------- Badge ----------
export type Tone = "neutral" | "ok" | "warn" | "bad" | "info" | "brand";
export function Badge({ tone = "neutral", children, icon }: { tone?: Tone; children: ReactNode; icon?: IconName }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap",
        tone === "neutral" && "bg-sunken text-ink",
        tone === "ok" && "bg-ok-soft text-ok",
        tone === "warn" && "bg-warn-soft text-warn",
        tone === "bad" && "bg-bad-soft text-bad",
        tone === "info" && "bg-info-soft text-info",
        tone === "brand" && "bg-brand text-on-brand",
      )}
    >
      {icon && <Icon name={icon} size={12} />}
      {children}
    </span>
  );
}

const STATUS_TONE: Record<string, Tone> = {
  "Not started": "neutral", Draft: "info", Submitted: "brand", "In review": "warn", Marked: "ok", Signed: "ok",
  "In progress": "warn", Completed: "ok", Pending: "neutral", Competent: "ok", "Not yet competent": "bad",
  requested: "warn", approved: "ok", declined: "bad",
};
export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status] ?? "neutral"}>{status}</Badge>;
}

// ---------- Notice ----------
export function Notice({ tone = "info", title, children, icon }: { tone?: Tone; title?: string; children?: ReactNode; icon?: IconName }) {
  return (
    <div
      role={tone === "bad" ? "alert" : "status"}
      className={cx(
        "flex gap-2.5 rounded-2xl border px-4 py-3 text-[13px] leading-5",
        tone === "info" && "border-info/20 bg-info-soft text-info",
        tone === "warn" && "border-warn/25 bg-warn-soft text-warn",
        tone === "bad" && "border-bad/25 bg-bad-soft text-bad",
        tone === "ok" && "border-ok/25 bg-ok-soft text-ok",
        (tone === "neutral" || tone === "brand") && "border-line bg-sunken text-ink-2",
      )}
    >
      <Icon name={icon ?? (tone === "bad" || tone === "warn" ? "alert" : tone === "ok" ? "check" : "shield")} size={15} className="mt-0.5 shrink-0" />
      <div>
        {title && <p className="font-semibold">{title}</p>}
        {children}
      </div>
    </div>
  );
}

// ---------- Form controls ----------
export function Field({ label, hint, children, required, error }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode; required?: boolean; error?: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[13px] font-medium text-ink">
        {label}
        {required && <span className="text-bad"> *</span>}
      </label>
      {children(id)}
      {error ? <p className="text-xs text-bad">{error}</p> : hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

const control = "w-full rounded-2xl border border-[var(--glass-border)] bg-sunken px-4 text-sm text-ink placeholder:text-faint focus:border-ink focus:outline-none disabled:cursor-not-allowed disabled:text-muted";
export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(control, "h-11", props.className)} />;
}
export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(control, "py-3 leading-relaxed", props.className)} />;
}
export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(control, "h-11 pr-9", props.className)} />;
}
export function Checkbox({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cx("inline-flex items-center gap-2 text-sm", disabled ? "text-muted" : "text-ink-2")}>
      <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

// ---------- Multi-select with search and custom "Other" ----------
export function MultiSelect({ id, options, value, onChange, placeholder = "Search or add" }: {
  id?: string; options: string[]; value: string[]; onChange: (v: string[]) => void; placeholder?: string;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const filtered = options.filter((o) => !value.includes(o) && o.toLowerCase().includes(q.toLowerCase())).slice(0, 8);
  const add = (v: string) => {
    const t = v.trim();
    if (t && !value.includes(t)) onChange([...value, t]);
    setQ("");
  };
  const exact = options.some((o) => o.toLowerCase() === q.trim().toLowerCase());
  return (
    <div ref={ref} className="relative">
      <div className="flex min-h-11 flex-wrap items-center gap-1 rounded-2xl border border-[var(--glass-border)] bg-sunken px-2 py-1.5 focus-within:border-ink">
        {value.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 rounded-full bg-brand px-2 py-0.5 text-xs text-on-brand">
            {v}
            <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(value.filter((x) => x !== v))} className="text-on-brand/70 hover:text-on-brand">
              <Icon name="x" size={12} />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (q.trim()) add(filtered[0] ?? q); } }}
          placeholder={value.length ? "" : placeholder}
          className="h-7 min-w-24 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-faint"
        />
      </div>
      {open && (filtered.length > 0 || q.trim()) && (
        <ul role="listbox" className="glass frost absolute z-30 mt-1.5 max-h-60 w-full overflow-auto rounded-2xl bg-popover py-1.5">
          {filtered.map((o) => (
            <li key={o}>
              <button type="button" onClick={() => add(o)} className="w-full px-4 py-2 text-left text-sm hover:bg-sunken">{o}</button>
            </li>
          ))}
          {q.trim() && !exact && (
            <li>
              <button type="button" onClick={() => add(q)} className="w-full px-4 py-2 text-left text-sm font-medium underline hover:bg-sunken">
                Other: add &ldquo;{q.trim()}&rdquo;
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

// ---------- Tabs ----------
export function Tabs<T extends string>({ tabs, value, onChange }: {
  tabs: { id: T; label: ReactNode; locked?: boolean; hint?: string }[]; value: T; onChange: (v: T) => void;
}) {
  return (
    <div role="tablist" className="flex flex-wrap gap-2">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          title={t.hint}
          onClick={() => onChange(t.id)}
          className={cx(
            "inline-flex h-11 items-center gap-1.5 rounded-full px-5 text-[15px] font-medium transition-colors",
            value === t.id ? "bg-brand text-on-brand" : "glass bg-sunken text-ink hover:bg-line",
          )}
        >
          {t.locked && <Icon name="lock" size={13} />}
          {t.label}
        </button>
      ))}
    </div>
  );
}

// ---------- Modal ----------
export function Modal({ open, onClose, title, description, children, footer, wide }: {
  open: boolean; onClose: () => void; title: string; description?: string; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className={cx("glass frost m-auto w-[calc(100%-2rem)] rounded-[30px] bg-popover p-0 text-ink backdrop:bg-black/35", wide ? "max-w-3xl" : "max-w-lg")}
    >
      {open && (
        <div className="fade-in">
          <header className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
            <div>
              <h2 className="text-xl leading-7 font-medium tracking-tight">{title}</h2>
              {description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}
            </div>
            <button onClick={onClose} aria-label="Close" className="grid size-9 place-items-center rounded-full bg-sunken text-ink hover:bg-line">
              <Icon name="x" />
            </button>
          </header>
          <div className="max-h-[70vh] overflow-auto p-6">{children}</div>
          {footer && <footer className="flex justify-end gap-2 border-t border-line px-6 py-4">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

// ---------- Empty ----------
export function Empty({ icon = "file", title, children }: { icon?: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="slot-empty flex flex-col items-center justify-center gap-2 rounded-[24px] px-6 py-10 text-center">
      <span className="grid size-12 place-items-center rounded-2xl bg-sunken text-muted"><Icon name={icon} size={18} /></span>
      <p className="text-[15px] font-medium text-ink">{title}</p>
      {children && <div className="max-w-sm text-[13px] text-muted">{children}</div>}
    </div>
  );
}

// ---------- Table ----------
export function Table({ head, children, className, dense }: { head: ReactNode[]; children: ReactNode; className?: string; dense?: boolean }) {
  // Dense tables (many columns) use tighter cell padding, keeping the outer edges aligned with the card.
  const pad = dense ? "px-3 first:pl-6 last:pr-6" : "px-6";
  return (
    <div className={cx("overflow-x-auto", className)}>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="text-left">
            {head.map((h, i) => (
              <th key={i} className={cx(pad, "py-3 text-[13px] font-medium whitespace-nowrap text-muted")}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className={cx("[&>tr]:border-t [&>tr]:border-line [&>tr]:transition-colors [&>tr:hover]:bg-[var(--line)] [&_td]:py-3.5 [&_td]:align-middle", dense ? "[&_td]:px-3 [&_td:first-child]:pl-6 [&_td:last-child]:pr-6" : "[&_td]:px-6")}>
          {children}
        </tbody>
      </table>
    </div>
  );
}

// ---------- Toasts ----------
type ToastMsg = { id: number; tone: Tone; text: string };
let toasts: ToastMsg[] = [];
const tl = new Set<() => void>();
let tid = 0;
export function toast(text: string, tone: Tone = "ok") {
  const id = ++tid;
  toasts = [...toasts, { id, tone, text }];
  tl.forEach((l) => l());
  setTimeout(() => { toasts = toasts.filter((t) => t.id !== id); tl.forEach((l) => l()); }, 4200);
}
/** Run a server action and surface the server's rejection reason as a toast. Resolves true on success. */
export async function attempt(fn: () => unknown, ok?: string): Promise<boolean> {
  try {
    const r = await fn();
    const warning = (r as { warning?: string } | undefined)?.warning;
    if (warning) toast(warning, "warn");
    else if (ok) toast(ok);
    return true;
  } catch (e) {
    toast(e instanceof Error ? e.message : "Something went wrong.", "bad");
    return false;
  }
}
const EMPTY: ToastMsg[] = [];
export function Toaster() {
  const list = useSyncExternalStore(
    (f) => { tl.add(f); return () => tl.delete(f); },
    () => toasts,
    () => EMPTY,
  );
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-80 flex-col gap-2">
      {list.map((t) => (
        <div key={t.id} className="fade-in pointer-events-auto">
          <Notice tone={t.tone}>{t.text}</Notice>
        </div>
      ))}
    </div>
  );
}

export function formatDate(iso?: string, withTime = false) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-AU", withTime
    ? { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }
    : { day: "numeric", month: "short", year: "numeric" });
}
