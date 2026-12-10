import "server-only";
import crypto from "node:crypto";
import { env } from "@/lib/env";
import { admin } from "@/lib/supabase/admin";
import { parseSettings } from "@/lib/domain/settings";

export type TelegramAuthData = {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
};

/** Проверка подписи Telegram Login Widget (https://core.telegram.org/widgets/login#checking-authorization). */
export function verifyTelegramAuth(params: Record<string, string>, botToken: string, maxAgeSec = 86400): TelegramAuthData | null {
  const { hash, ...rest } = params;
  if (!hash || !botToken) return null;
  const checkString = Object.keys(rest)
    .filter((k) => rest[k] !== undefined && rest[k] !== "")
    .sort()
    .map((k) => `${k}=${rest[k]}`)
    .join("\n");
  const secret = crypto.createHash("sha256").update(botToken).digest();
  const hmac = crypto.createHmac("sha256", secret).update(checkString).digest("hex");
  const a = Buffer.from(hmac, "hex");
  const b = Buffer.from(hash, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const authDate = Number(rest.auth_date);
  if (!authDate || Date.now() / 1000 - authDate > maxAgeSec) return null;
  return { ...(rest as unknown as Omit<TelegramAuthData, "hash">), id: Number(rest.id), auth_date: authDate, hash };
}

function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Отправка сообщения ботом. Без токена — просто пишем в лог (режим разработки). */
export async function sendTelegram(chatId: string | number, text: string): Promise<boolean> {
  const token = env.telegramBotToken();
  if (!token) {
    console.info(`[telegram → ${chatId}] ${text}`);
    return false;
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true }),
    });
    if (!res.ok) console.warn("telegram send failed", res.status, await res.text());
    return res.ok;
  } catch (e) {
    console.warn("telegram send error", e);
    return false;
  }
}

/** Личное сообщение менеджеру команды. */
export async function notifyTeam(teamId: string, text: string) {
  const { data } = await admin().from("teams").select("user_id, profiles(telegram_id)").eq("id", teamId).maybeSingle();
  const tg = (data?.profiles as unknown as { telegram_id: number | null } | null)?.telegram_id;
  if (tg) await sendTelegram(tg, text);
}

export async function notifyTeams(teamIds: string[], text: string) {
  await Promise.all(teamIds.map((id) => notifyTeam(id, text)));
}

/** Сообщение в общий чат лиги (ФТ-28). */
export async function notifyLeagueChat(leagueId: string, text: string) {
  const { data } = await admin().from("leagues").select("settings").eq("id", leagueId).maybeSingle();
  const chat = data ? parseSettings(data.settings).telegramChatId : null;
  if (chat) await sendTelegram(chat, text);
}

export const tg = { escape: escapeHtml, link: (path: string, label: string) => `<a href="${env.siteUrl()}${path}">${escapeHtml(label)}</a>` };
