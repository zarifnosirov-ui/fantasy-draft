import { NextResponse, type NextRequest } from "next/server";
import { admin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { verifyTelegramAuth } from "@/lib/telegram";
import { env } from "@/lib/env";

/**
 * Вход через Telegram Login Widget: виджет перенаправляет сюда с подписанными данными.
 * Проверяем подпись, находим или создаём пользователя Supabase и открываем сессию.
 */
export async function GET(request: NextRequest) {
  const params = Object.fromEntries(request.nextUrl.searchParams);
  const next = safeNext(params.next);
  delete params.next;
  const data = verifyTelegramAuth(params, env.telegramBotToken());
  if (!data) return NextResponse.redirect(new URL("/login?error=telegram", request.url));

  const db = admin();
  const name = [data.first_name, data.last_name].filter(Boolean).join(" ") || data.username || `id${data.id}`;
  const { data: profile } = await db.from("profiles").select("id").eq("telegram_id", data.id).maybeSingle();
  let email: string;
  if (profile) {
    const { data: u, error } = await db.auth.admin.getUserById(profile.id);
    if (error || !u.user?.email) return NextResponse.redirect(new URL("/login?error=user", request.url));
    email = u.user.email;
    await db.from("profiles").update({ name, avatar_url: data.photo_url ?? null }).eq("id", profile.id);
  } else {
    email = `tg${data.id}@telegram.invalid`;
    const { error } = await db.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { name, telegram_id: String(data.id), avatar_url: data.photo_url ?? null },
    });
    if (error && !/already/i.test(error.message)) return NextResponse.redirect(new URL("/login?error=user", request.url));
  }
  const { data: link, error: linkErr } = await db.auth.admin.generateLink({ type: "magiclink", email });
  if (linkErr || !link.properties?.hashed_token) return NextResponse.redirect(new URL("/login?error=session", request.url));
  const supabase = await createClient();
  const { error: otpErr } = await supabase.auth.verifyOtp({ type: "email", token_hash: link.properties.hashed_token });
  if (otpErr) return NextResponse.redirect(new URL("/login?error=session", request.url));
  // если профиль создан триггером до того, как мы знали telegram_id
  const { data: me } = await supabase.auth.getUser();
  if (me.user) await db.from("profiles").update({ telegram_id: data.id, name }).eq("id", me.user.id);
  return NextResponse.redirect(new URL(next, request.url));
}

function safeNext(n: string | undefined) {
  return n && n.startsWith("/") && !n.startsWith("//") ? n : "/";
}
