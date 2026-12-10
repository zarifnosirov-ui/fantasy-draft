"use client";
import { useEffect, useRef, useState } from "react";
import { browserClient } from "@/lib/supabase/browser";
import { Button } from "@/components/ui";

export function TelegramLogin({ bot, next }: { bot: string; next: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!bot || !ref.current) return;
    const s = document.createElement("script");
    s.src = "https://telegram.org/js/telegram-widget.js?22";
    s.async = true;
    s.setAttribute("data-telegram-login", bot);
    s.setAttribute("data-size", "large");
    s.setAttribute("data-radius", "12");
    s.setAttribute("data-request-access", "write");
    s.setAttribute("data-auth-url", `${window.location.origin}/auth/telegram?next=${encodeURIComponent(next)}`);
    ref.current.replaceChildren(s);
  }, [bot, next]);
  if (!bot) return <p className="text-center text-sm text-mute">Вход через Telegram не настроен (NEXT_PUBLIC_TELEGRAM_BOT_USERNAME).</p>;
  return (
    <>
      <div ref={ref} className="min-h-[44px]" />
      <p className="text-center text-xs text-mute">Бот будет присылать уведомления о драфте, дедлайнах и обменах</p>
    </>
  );
}

export function EmailLogin({ next }: { next: string }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    const { error } = await browserClient().auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}` },
    });
    setState(error ? "error" : "sent");
  }
  if (state === "sent") return <p className="text-sm">Ссылка для входа отправлена на {email}. Откройте письмо на этом устройстве.</p>;
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <label className="text-sm text-mute" htmlFor="email">
        Запасной вход — ссылка на почту
      </label>
      <input
        id="email"
        type="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@example.com"
        className="rounded-xl bg-surface-2 px-3 py-2.5 ring-1 ring-line focus:outline-none focus:ring-pitch"
      />
      <Button variant="secondary" disabled={state === "sending"}>
        {state === "sending" ? "Отправляем…" : "Получить ссылку"}
      </Button>
      {state === "error" && <p className="text-sm text-danger">Не удалось отправить письмо</p>}
    </form>
  );
}
