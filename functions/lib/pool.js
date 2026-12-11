// Пул игроков пяти чемпионатов. Хранится компактно: один документ на чемпионат
// (pool/EPL, pool/LALIGA …) с картой игроков и pool/clubs с картой клубов.
// Так телефон загружает весь пул за 6 чтений, а не за 2000.
//   pool/{comp}  { players: { p123: { n: имя, pos: 'MID', c: 'c33', st: 'active'|'injured'|'suspended'|'left', note, r: место в рейтинге } } }
//   pool/clubs   { clubs: { c33: { n: название, s: короткое, comp: 'EPL', logo, synced: ms } } }
import { db } from './db.js';
import { COMPETITIONS } from '../domain/settings.js';

export const COMP_CODES = COMPETITIONS.map(c => c.code);
const poolDoc = comp => db.collection('pool').doc(comp);

export async function loadClubs() {
  const s = await db.doc('pool/clubs').get();
  return s.exists ? s.data().clubs || {} : {};
}

/** Весь пул: Map id → { id, name, pos, club, status, note, rank, comp }. */
export async function loadPool() {
  const snaps = await db.getAll(...COMP_CODES.map(poolDoc));
  const out = new Map();
  snaps.forEach((s, i) => {
    const players = s.exists ? s.data().players || {} : {};
    for (const [id, p] of Object.entries(players)) {
      out.set(id, { id, name: p.n, pos: p.pos, club: p.c, status: p.st || 'active', note: p.note || null, rank: p.r ?? 99999, comp: COMP_CODES[i] });
    }
  });
  return out;
}

/** Точечное обновление полей игроков: { comp: { id: {...поля} } }. */
export async function patchPlayers(byComp) {
  const batch = db.batch();
  for (const [comp, players] of Object.entries(byComp)) {
    const update = {};
    for (const [id, fields] of Object.entries(players)) {
      for (const [k, v] of Object.entries(fields)) update[`players.${id}.${k}`] = v;
    }
    if (Object.keys(update).length) batch.set(poolDoc(comp), {}, { merge: true }), batch.update(poolDoc(comp), update);
  }
  await batch.commit();
}

/** Записывает игроков клуба целиком (из заявки клуба). */
export async function putPlayers(comp, players) {
  const update = {};
  for (const p of players) update[`players.${p.id}`] = { n: p.name, pos: p.pos, c: p.club, st: p.status || 'active', note: p.note || null, r: p.rank ?? 99999 };
  await poolDoc(comp).set({}, { merge: true });
  if (Object.keys(update).length) await poolDoc(comp).update(update);
}

export const rp = p => ({ id: p.id, position: p.pos, clubId: p.club });
