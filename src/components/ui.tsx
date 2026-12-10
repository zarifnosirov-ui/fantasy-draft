import Link from "next/link";
import { POSITION_LABEL, type Position } from "@/lib/domain/settings";

export function Page({ title, action, children }: { title?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-2xl px-3 pb-28 pt-4 sm:px-4">
      {title && (
        <header className="mb-4 flex items-center justify-between gap-3">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {action}
        </header>
      )}
      {children}
    </main>
  );
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl bg-surface p-4 ring-1 ring-line ${className}`}>{children}</section>;
}

export function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-2 mt-6 flex items-center justify-between px-1 first:mt-0">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-mute">{children}</h2>
      {right}
    </div>
  );
}

const btn = {
  primary: "bg-pitch text-black hover:brightness-110 disabled:bg-surface-2 disabled:text-mute",
  secondary: "bg-surface-2 text-ink ring-1 ring-line hover:bg-line disabled:text-mute",
  danger: "bg-danger/15 text-danger ring-1 ring-danger/40 hover:bg-danger/25",
  ghost: "text-mute hover:text-ink",
};

export function buttonClass(variant: keyof typeof btn = "primary", size: "sm" | "md" = "md") {
  return `inline-flex items-center justify-center gap-2 rounded-xl font-medium transition disabled:cursor-not-allowed ${size === "sm" ? "px-3 py-1.5 text-sm" : "px-4 py-2.5"} ${btn[variant]}`;
}

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof btn; size?: "sm" | "md" }) {
  return <button {...props} className={`${buttonClass(variant, size)} ${className}`} />;
}

export function LinkButton({ href, variant = "secondary", size = "md", children }: { href: string; variant?: keyof typeof btn; size?: "sm" | "md"; children: React.ReactNode }) {
  return (
    <Link href={href} className={buttonClass(variant, size)}>
      {children}
    </Link>
  );
}

const POS_COLOR: Record<Position, string> = {
  GK: "bg-gold/15 text-gold",
  DEF: "bg-info/15 text-info",
  MID: "bg-pitch/15 text-pitch",
  FWD: "bg-danger/15 text-danger",
};

export function Pos({ p }: { p: Position }) {
  return <span className={`inline-block w-10 shrink-0 rounded-md py-0.5 text-center text-[11px] font-bold ${POS_COLOR[p]}`}>{POSITION_LABEL[p]}</span>;
}

export function Emblem({ emblem, color, size = 32 }: { emblem: string; color: string; size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full"
      style={{ width: size, height: size, background: `${color}26`, boxShadow: `inset 0 0 0 2px ${color}`, fontSize: size * 0.5 }}
      aria-hidden
    >
      {emblem}
    </span>
  );
}

export function StatusTag({ status }: { status: string }) {
  if (status === "injured") return <span className="rounded bg-danger/20 px-1.5 text-[10px] font-semibold text-danger">травма</span>;
  if (status === "suspended") return <span className="rounded bg-gold/20 px-1.5 text-[10px] font-semibold text-gold">дискв.</span>;
  if (status === "left") return <span className="rounded bg-line px-1.5 text-[10px] font-semibold text-mute">ушёл</span>;
  return null;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-line px-4 py-8 text-center text-sm text-mute">{children}</p>;
}

export function Tabs({ items, active }: { items: { href: string; label: string; key: string }[]; active: string }) {
  return (
    <nav className="mb-4 flex gap-1 overflow-x-auto rounded-xl bg-surface p-1 ring-1 ring-line">
      {items.map((i) => (
        <Link
          key={i.key}
          href={i.href}
          className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm ${i.key === active ? "bg-surface-2 text-ink ring-1 ring-line" : "text-mute"}`}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
