"use client";
import { createContext, useCallback, useContext, useState, useTransition } from "react";

type Toast = { id: number; text: string; kind: "ok" | "error" };
const Ctx = createContext<(text: string, kind?: Toast["kind"]) => void>(() => {});

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Toast["kind"] = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-3 z-50 flex flex-col items-center gap-2 px-4" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto max-w-md rounded-xl px-4 py-2.5 text-sm shadow-lg ${t.kind === "error" ? "bg-danger text-black" : "bg-surface-2 text-ink ring-1 ring-line"}`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);

type Result<T> = { ok: true; data?: T; message?: string } | { ok: false; error: string };

/** Вызов server action с индикатором и всплывающим сообщением. */
export function useAction() {
  const toast = useToast();
  const [pending, start] = useTransition();
  const call = useCallback(
    <T,>(fn: () => Promise<Result<T>>, onOk?: (data: T | undefined) => void) =>
      new Promise<boolean>((resolve) => {
        start(async () => {
          const res = await fn();
          if (!res) return resolve(true);
          if (res.ok) {
            if (res.message) toast(res.message);
            onOk?.(res.data);
            resolve(true);
          } else {
            toast(res.error, "error");
            resolve(false);
          }
        });
      }),
    [toast],
  );
  return { pending, call };
}
