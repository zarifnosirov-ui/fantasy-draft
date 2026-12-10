import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/context";
import { env } from "@/lib/env";
import { Card } from "@/components/ui";
import { TelegramLogin, EmailLogin } from "./login-forms";

const ERRORS: Record<string, string> = {
  telegram: "Не удалось проверить вход через Telegram. Попробуйте ещё раз.",
  user: "Не удалось создать пользователя.",
  session: "Не удалось открыть сессию.",
  link: "Ссылка из письма устарела или уже использована.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const next = typeof sp.next === "string" && sp.next.startsWith("/") ? sp.next : "/";
  if (await getSessionUser()) redirect(next);
  const error = typeof sp.error === "string" ? ERRORS[sp.error] : null;
  const devLogin = process.env.ALLOW_DEV_LOGIN === "true" && process.env.NODE_ENV !== "production";
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-4 py-10">
      <div className="text-center">
        <div className="mb-3 text-5xl">⚽</div>
        <h1 className="text-2xl font-semibold">Драфт-лига «Топ-5»</h1>
        <p className="mt-1 text-sm text-mute">Вход только для участников лиги</p>
      </div>
      {error && <p className="rounded-xl bg-danger/15 px-4 py-3 text-sm text-danger">{error}</p>}
      <Card className="flex flex-col items-center gap-3">
        <TelegramLogin bot={env.telegramBotUsername()} next={next} />
      </Card>
      <Card>
        <EmailLogin next={next} />
      </Card>
      {devLogin && (
        <form action="/auth/dev" className="flex gap-2 text-sm">
          <input type="hidden" name="next" value={next} />
          <input name="name" placeholder="Имя (dev-вход)" className="flex-1 rounded-xl bg-surface px-3 py-2 ring-1 ring-line" required />
          <button className="rounded-xl bg-surface-2 px-3 py-2 ring-1 ring-line">Dev-вход</button>
        </form>
      )}
    </main>
  );
}
