-- Проверка атомарных операций и RLS. Запуск: scripts/test-db.sh
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@x', '{"name":"Аня","telegram_id":"111"}'),
  ('00000000-0000-0000-0000-00000000000b', 'b@x', '{"name":"Боря"}'),
  ('00000000-0000-0000-0000-00000000000c', 'c@x', '{"name":"Чужой"}');

do $$ begin
  assert (select telegram_id from profiles where id = '00000000-0000-0000-0000-00000000000a') = 111, 'profile trigger';
end $$;

insert into leagues (id, name, settings) values
  ('10000000-0000-0000-0000-000000000001', 'Тест', '{"squad":{"GK":1,"DEF":1,"MID":1,"FWD":1},"clubLimit":1}');
insert into teams (id, league_id, user_id, name, role) values
  ('20000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'A', 'commissioner'),
  ('20000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'B', 'manager');
insert into clubs (id, external_id, name, competition) values
  ('30000000-0000-0000-0000-000000000001', 1, 'Club1', 'EPL'),
  ('30000000-0000-0000-0000-000000000002', 2, 'Club2', 'EPL');
insert into players (id, external_id, name, club_id, position) values
  ('40000000-0000-0000-0000-000000000001', 1, 'GK1', '30000000-0000-0000-0000-000000000001', 'GK'),
  ('40000000-0000-0000-0000-000000000002', 2, 'GK2', '30000000-0000-0000-0000-000000000002', 'GK'),
  ('40000000-0000-0000-0000-000000000003', 3, 'DEF1', '30000000-0000-0000-0000-000000000001', 'DEF'),
  ('40000000-0000-0000-0000-000000000004', 4, 'DEF2', '30000000-0000-0000-0000-000000000002', 'DEF');
insert into drafts (id, league_id, status, draft_order, total_picks) values
  ('50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'live',
   array['20000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-00000000000b']::uuid[], 8);

-- змейка
do $$ begin
  assert snake_team(array['20000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-00000000000b']::uuid[], 3)
    = '20000000-0000-0000-0000-00000000000b', 'snake order';
end $$;

-- ход A
select make_pick('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000001', 1, false, now());

-- ошибки: не твой ход, устаревший пик, занятый игрок, лимит позиции, лимит клуба
create or replace function pg_temp.expect_error(sql text, code text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then
    if sqlerrm <> code then raise exception 'expected %, got %', code, sqlerrm; end if;
    return;
  end;
  raise exception 'expected error %', code;
end $$;

select pg_temp.expect_error($q$select make_pick('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000002', 2, false, now())$q$, 'NOT_YOUR_TURN');
select pg_temp.expect_error($q$select make_pick('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000b', '40000000-0000-0000-0000-000000000002', 1, false, now())$q$, 'STALE_PICK');
select pg_temp.expect_error($q$select make_pick('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000b', '40000000-0000-0000-0000-000000000001', 2, false, now())$q$, 'PLAYER_TAKEN');
select make_pick('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000b', '40000000-0000-0000-0000-000000000002', 2, false, now());
-- B снова (змейка): вратарь уже есть, клуб 2 уже есть
select pg_temp.expect_error($q$select make_pick('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000b', '40000000-0000-0000-0000-000000000004', 3, true, now())$q$, 'CLUB_LIMIT');
select make_pick('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000b', '40000000-0000-0000-0000-000000000003', 3, true, now());

do $$ begin
  assert (select current_pick from drafts) = 4, 'current pick advanced';
  assert (select count(*) from roster_slots where released_at is null) = 3, 'roster slots';
end $$;

-- отмена последнего пика
select undo_last_pick('50000000-0000-0000-0000-000000000001');
do $$ begin
  assert (select current_pick from drafts) = 3, 'undo moved pick back';
  assert (select status from drafts) = 'paused', 'undo pauses draft';
  assert (select count(*) from roster_slots where released_at is null) = 2, 'undo released slot';
end $$;

-- уникальность владельца: прямой вставкой второй владелец невозможен
select pg_temp.expect_error($q$insert into roster_slots (league_id, team_id, player_id, source) values ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000b', '40000000-0000-0000-0000-000000000001', 'free_agent')$q$,
  'duplicate key value violates unique constraint "roster_one_owner"');

-- замена: A меняет GK1 на DEF2
select swap_roster('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000004', '40000000-0000-0000-0000-000000000001', 'free_agent', 1);
select pg_temp.expect_error($q$select swap_roster('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000003', '40000000-0000-0000-0000-000000000001', 'free_agent', 1)$q$, 'DROP_NOT_OWNED');

-- обмен: A отдаёт DEF2, B отдаёт GK2
insert into trades (id, league_id, from_team, to_team, give_players, get_players, status) values
  ('60000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-00000000000b',
   array['40000000-0000-0000-0000-000000000004']::uuid[], array['40000000-0000-0000-0000-000000000002']::uuid[], 'voting');
select execute_trade('60000000-0000-0000-0000-000000000001', 1);
do $$ begin
  assert (select team_id from roster_slots where player_id = '40000000-0000-0000-0000-000000000002' and released_at is null) = '20000000-0000-0000-0000-00000000000a', 'trade moved GK2';
  assert (select status from trades) = 'executed', 'trade executed';
end $$;

-- RLS: пользователь C не в лиге и ничего не видит; B не видит чужой список пожеланий
insert into wishlists values ('20000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000003', 1);
grant select on all tables in schema public to authenticated;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$ begin
  assert (select count(*) from leagues) = 0, 'outsider sees no league';
  assert (select count(*) from roster_slots) = 0, 'outsider sees no rosters';
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from leagues) = 1, 'member sees league';
  assert (select count(*) from wishlists) = 0, 'wishlist private';
  assert (select count(*) from invites) = 0, 'invites hidden';
end $$;
select pg_temp.expect_error($q$select make_pick('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-00000000000b', '40000000-0000-0000-0000-000000000003', 3, false, now())$q$,
  'permission denied for function make_pick');
reset role;

rollback;
\echo 'DB TESTS PASSED'
