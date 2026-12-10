-- Расписание фоновых задач через Supabase Cron (pg_cron + pg_net).
-- Выполните в SQL Editor после деплоя, подставив адрес приложения и CRON_SECRET.
-- Database → Extensions: включите pg_cron и pg_net.

select cron.schedule(
  'league-tick',
  '* * * * *', -- каждую минуту: таймер драфта, дедлайны, публикация туров, заявки, обмены
  $$
  select net.http_post(
    url := 'https://your-app.vercel.app/api/cron/tick',
    headers := jsonb_build_object('Authorization', 'Bearer ВАШ_CRON_SECRET'),
    timeout_milliseconds := 60000
  );
  $$
);

select cron.schedule(
  'league-stats',
  '*/30 * * * *', -- каждые 30 минут: расписание, статистика матчей, травмы (ФТ-15)
  $$
  select net.http_post(
    url := 'https://your-app.vercel.app/api/cron/stats',
    headers := jsonb_build_object('Authorization', 'Bearer ВАШ_CRON_SECRET'),
    timeout_milliseconds := 300000
  );
  $$
);

-- Проверить: select * from cron.job;  История: select * from cron.job_run_details order by start_time desc limit 20;
-- Удалить: select cron.unschedule('league-tick');
