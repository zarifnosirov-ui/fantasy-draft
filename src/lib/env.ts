function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Не задана переменная окружения ${name} (см. .env.example)`);
  return v;
}

export const env = {
  supabaseUrl: () => required("NEXT_PUBLIC_SUPABASE_URL"),
  supabaseAnonKey: () => required("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  serviceRoleKey: () => required("SUPABASE_SERVICE_ROLE_KEY"),
  telegramBotToken: () => process.env.TELEGRAM_BOT_TOKEN ?? "",
  telegramBotUsername: () => process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME ?? "",
  apiFootballKey: () => process.env.API_FOOTBALL_KEY ?? "",
  statsProvider: () => (process.env.STATS_PROVIDER ?? "api-football") as "api-football" | "mock",
  apiDailyLimit: () => Number(process.env.API_FOOTBALL_DAILY_LIMIT ?? 100),
  cronSecret: () => process.env.CRON_SECRET ?? "",
  siteUrl: () => process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
};
