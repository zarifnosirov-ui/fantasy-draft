// Задача, которая запускается каждую минуту: таймер драфта, дедлайны туров,
// напоминания, публикация и закрытие туров, разбор заявок, итоги голосований, бэкап.
import { logger } from 'firebase-functions/v2';
import { getStorage } from 'firebase-admin/storage';
import { db, L, sub, getLeague, getTeams, due, markRun, FieldValue } from './db.js';
import { loadPool } from './pool.js';
import { pushToTeam } from './notify.js';
import { POSITION_LABEL } from '../domain/settings.js';
import { autopickIfExpired, autoStartIfScheduled } from './draft.js';
import { effectiveLineup, fixturesInWindow, gameweekComplete, getGameweeks, lockLineups, publishGameweek, rosterEntries } from './season.js';
import { finalizeTrades, processWaivers, transactionState } from './tx.js';

/**
 * Напоминание за N часов до дедлайна, если в старте есть игроки
 * без матча в туре, с травмой или дисквалификацией (ФТ-27).
 */
export async function sendLineupReminders(league, gw) {
  const [teams, pool, fixtures] = await Promise.all([getTeams(), loadPool(), fixturesInWindow(gw.deadlineMs, gw.endMs)]);
  const playing = new Set(fixtures.filter(f => f.status !== 'postponed' && f.status !== 'cancelled').flatMap(f => [f.home, f.away]));
  for (const team of teams) {
    const { lineup } = await effectiveLineup(team.id, gw.n, rosterEntries(team, pool), league.settings);
    if (!lineup) continue;
    const issues = [];
    for (const id of lineup.starters) {
      const p = pool.get(id);
      if (!p) continue;
      if (!playing.has(p.club)) issues.push(`${p.name} (${POSITION_LABEL[p.pos]}) — нет матча`);
      else if (p.status === 'injured') issues.push(`${p.name} — травма`);
      else if (p.status === 'suspended') issues.push(`${p.name} — дисквалификация`);
    }
    if (issues.length) {
      await pushToTeam(team, { title: `⚠️ ${league.settings.reminderHoursBeforeDeadline} ч до дедлайна ${gw.n}-го тура`, body: issues.join('\n'), tag: `remind${gw.n}`, url: '#/team' });
    }
  }
  await sub('gameweeks').doc(gw.id).update({ reminded: true });
}

export async function tick() {
  const league = await getLeague();
  if (!league) return { skipped: 'no league' };
  const done = [];
  if (await autoStartIfScheduled()) done.push('draft-start');
  for (let i = 0; i < 3; i++) {
    if (!(await autopickIfExpired())) break;
    done.push('autopick');
  }
  if (league.status === 'season' || league.status === 'playoffs') {
    const now = Date.now();
    const s = league.settings;
    for (const gw of await getGameweeks()) {
      if (gw.status === 'open' && !gw.reminded && gw.deadlineMs > now && gw.deadlineMs - s.reminderHoursBeforeDeadline * 3600_000 <= now) {
        await sendLineupReminders(league, gw);
        done.push(`reminder:${gw.n}`);
      }
      if (gw.status === 'open' && gw.deadlineMs <= now) {
        await lockLineups(league, gw);
        done.push(`lock:${gw.n}`);
        continue;
      }
      if (gw.status === 'live' && (await gameweekComplete(gw, now))) {
        await publishGameweek(await getLeague(), gw);
        done.push(`publish:${gw.n}`);
        continue;
      }
      if (gw.status === 'scoring' && gw.publishedMs && gw.publishedMs + s.closeAfterHours * 3600_000 <= now) {
        await sub('gameweeks').doc(gw.id).update({ status: 'closed', closedAt: FieldValue.serverTimestamp() });
        done.push(`close:${gw.n}`);
      }
    }
    const fresh = await getLeague();
    const state = await transactionState(fresh);
    if (state.current && state.waiverRunAt && state.waiverRunAt <= now) {
      await processWaivers(fresh, state.current);
      done.push('waivers');
    }
    if (await finalizeTrades(fresh)) done.push('trades');
  }
  if (await due('backup', 24)) {
    try { await backup(); done.push('backup'); } catch (e) { logger.warn('backup failed', e.message); }
    await markRun('backup');
  }
  return { done };
}

/** Полная копия данных лиги одним JSON (для бэкапа и кнопки «Скачать копию»). */
export async function exportLeague() {
  const out = { exportedAt: new Date().toISOString(), league: (await L().get()).data(), collections: {} };
  for (const name of ['members', 'teams', 'state', 'gameweeks', 'scores', 'lineups', 'claims', 'trades', 'wishlists', 'feed', 'audit', 'proposals']) {
    const snap = await sub(name).get();
    out.collections[name] = Object.fromEntries(snap.docs.map(d => [d.id, d.data()]));
  }
  const pool = await db.collection('pool').get();
  out.pool = Object.fromEntries(pool.docs.map(d => [d.id, d.data()]));
  return out;
}

/** Ежедневный бэкап в Cloud Storage (backups/ГГГГ-ММ-ДД.json), хранится 30 дней. */
async function backup() {
  const bucket = getStorage().bucket();
  const data = JSON.stringify(await exportLeague());
  await bucket.file(`backups/${new Date().toISOString().slice(0, 10)}.json`).save(data, { contentType: 'application/json' });
  const [files] = await bucket.getFiles({ prefix: 'backups/' });
  const old = files.filter(f => Date.parse(f.name.slice(8, 18)) < Date.now() - 30 * 86400_000);
  await Promise.all(old.map(f => f.delete().catch(() => {})));
}
