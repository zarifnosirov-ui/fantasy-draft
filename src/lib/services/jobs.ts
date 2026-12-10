import "server-only";
import { admin } from "@/lib/supabase/admin";
import { parseSettings, POSITION_LABEL } from "@/lib/domain/settings";
import { getFixturesInWindow, getGameweeks, getLeagueRosters } from "@/lib/data";
import { getLeague, getTeams } from "@/lib/context";
import { notifyTeam, tg } from "@/lib/telegram";
import type { Gameweek, League } from "@/lib/types";
import { autopickIfExpired, autoStartIfScheduled } from "./draft";
import { effectiveLineup, gameweekComplete, lockLineups, publishGameweek } from "./season";
import { finalizeTrades, processWaivers, transactionState } from "./transactions";

/**
 * Напоминание за N часов до дедлайна, если в старте есть игроки
 * без матча в туре, с травмой или дисквалификацией (ФТ-27).
 */
async function sendLineupReminders(league: League, gw: Gameweek) {
  const settings = parseSettings(league.settings);
  const teams = await getTeams(league.id);
  const rosters = await getLeagueRosters(league.id);
  const fixtures = await getFixturesInWindow(gw.deadline, gw.ends_at);
  const playing = new Set(fixtures.filter((f) => f.status !== "postponed" && f.status !== "cancelled").flatMap((f) => [f.home_club_id, f.away_club_id]));
  for (const team of teams) {
    const roster = rosters.get(team.id) ?? [];
    const byId = new Map(roster.map((p) => [p.id, p]));
    const { lineup } = await effectiveLineup(team.id, gw, roster.map((p) => ({ id: p.id, position: p.position, rank: p.rank })), settings);
    if (!lineup) continue;
    const issues: string[] = [];
    for (const id of lineup.starters) {
      const p = byId.get(id);
      if (!p) continue;
      if (!playing.has(p.club_id)) issues.push(`${p.name} (${POSITION_LABEL[p.position]}) — нет матча в туре`);
      else if (p.status === "injured") issues.push(`${p.name} — травма`);
      else if (p.status === "suspended") issues.push(`${p.name} — дисквалификация`);
    }
    if (issues.length) {
      await notifyTeam(
        team.id,
        `⚠️ До дедлайна ${gw.number}-го тура ${settings.reminderHoursBeforeDeadline} ч. В старте:\n${tg.escape(issues.join("\n"))}\n${tg.link("/team", "Поправить состав")}`,
      );
    }
  }
  await admin().from("gameweeks").update({ reminder_sent_at: new Date().toISOString() }).eq("id", gw.id);
}

/**
 * Лёгкая задача, запускается каждую минуту: таймер драфта, дедлайны туров,
 * напоминания, публикация и закрытие туров, разбор заявок, итоги голосований.
 */
export async function tick() {
  const league = await getLeague();
  if (!league) return { skipped: "no league" };
  const done: string[] = [];
  const settings = parseSettings(league.settings);

  await autoStartIfScheduled(league);
  for (let i = 0; i < 3; i++) {
    if (!(await autopickIfExpired(league))) break;
    done.push("autopick");
  }

  if (league.status === "season" || league.status === "playoffs") {
    const now = Date.now();
    for (const gw of await getGameweeks(league.id)) {
      const deadline = new Date(gw.deadline).getTime();
      if (gw.status === "open" && !gw.reminder_sent_at && deadline > now && deadline - settings.reminderHoursBeforeDeadline * 3600_000 <= now) {
        await sendLineupReminders(league, gw);
        done.push(`reminder:${gw.number}`);
      }
      if (gw.status === "open" && deadline <= now) {
        await lockLineups(league, gw);
        done.push(`lock:${gw.number}`);
        continue;
      }
      if (gw.status === "live" && (await gameweekComplete(gw))) {
        await publishGameweek((await getLeague()) ?? league, gw);
        done.push(`publish:${gw.number}`);
        continue;
      }
      if (gw.status === "scoring" && gw.published_at && new Date(gw.published_at).getTime() + settings.closeAfterHours * 3600_000 <= now) {
        await admin().from("gameweeks").update({ status: "closed", closed_at: new Date().toISOString() }).eq("id", gw.id);
        done.push(`close:${gw.number}`);
      }
    }
    const state = await transactionState(league);
    if (state.current && state.waiverRunAt && state.waiverRunAt.getTime() <= now) {
      await processWaivers(league, state.current);
      done.push("waivers");
    }
    await finalizeTrades(league);
  }
  return { done };
}
