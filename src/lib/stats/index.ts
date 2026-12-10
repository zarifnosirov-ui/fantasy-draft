import "server-only";
import { env } from "@/lib/env";
import { admin } from "@/lib/supabase/admin";
import { ApiFootballProvider } from "./api-football";
import { MockProvider } from "./mock";
import type { StatsProvider } from "./provider";

export class ApiLimitError extends Error {}

/** Учитывает каждый запрос и не даёт превысить дневной лимит тарифа. */
async function countRequest() {
  const { data, error } = await admin().rpc("bump_api_usage", { p_count: 1 });
  if (error) throw error;
  if (Number(data) > env.apiDailyLimit()) throw new ApiLimitError(`Достигнут дневной лимит API (${env.apiDailyLimit()})`);
}

let mock: MockProvider | null = null;

export function getProvider(): StatsProvider {
  if (env.statsProvider() === "mock") return (mock ??= new MockProvider());
  const key = env.apiFootballKey();
  if (!key) throw new Error("Не задан API_FOOTBALL_KEY (или включите STATS_PROVIDER=mock)");
  return new ApiFootballProvider(key, countRequest);
}
