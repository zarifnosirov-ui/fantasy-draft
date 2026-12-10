"use client";
import { useEffect, useState } from "react";

export function Countdown({ to, prefix = "" }: { to: string; prefix?: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 0);
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);
  if (now === null) return null;
  const ms = new Date(to).getTime() - now;
  if (ms <= 0) return <span>{prefix}истёк</span>;
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return (
    <span className="tabular">
      {prefix}
      {d > 0 ? `${d} д ${h} ч ${m} мин` : h > 0 ? `${h} ч ${m} мин` : `${m}:${String(sec).padStart(2, "0")}`}
    </span>
  );
}
