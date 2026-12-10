"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/tour", label: "Тур", icon: "M4 6h16M4 12h16M4 18h10" },
  { href: "/team", label: "Команда", icon: "M12 3l7 4v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V7l7-4z" },
  { href: "/players", label: "Игроки", icon: "M16 11a4 4 0 10-8 0 4 4 0 008 0zM4 21c0-4 4-6 8-6s8 2 8 6" },
  { href: "/league", label: "Лига", icon: "M8 21h8M12 17v4M6 4h12v4a6 6 0 01-12 0V4zM6 6H3a3 3 0 003 4M18 6h3a3 3 0 01-3 4" },
  { href: "/more", label: "Ещё", icon: "M5 12h.01M12 12h.01M19 12h.01" },
];

export function BottomNav() {
  const path = usePathname();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg/95 backdrop-blur" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
      <ul className="mx-auto flex max-w-2xl">
        {TABS.map((t) => {
          const active = path === t.href || path.startsWith(t.href + "/") || (t.href === "/more" && ["/transactions", "/admin"].some((p) => path.startsWith(p)));
          return (
            <li key={t.href} className="flex-1">
              <Link href={t.href} className={`flex flex-col items-center gap-0.5 py-2 text-[11px] ${active ? "text-pitch" : "text-mute"}`}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={active ? 2.2 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={t.icon} />
                </svg>
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
