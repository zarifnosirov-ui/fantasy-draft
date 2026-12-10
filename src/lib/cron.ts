import "server-only";
import { env } from "@/lib/env";

/** Крон-эндпоинты защищены секретом: Authorization: Bearer <CRON_SECRET>. */
export function cronAuthorized(request: Request): boolean {
  const secret = env.cronSecret();
  if (!secret) return process.env.NODE_ENV !== "production";
  return request.headers.get("authorization") === `Bearer ${secret}`;
}
