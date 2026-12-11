import { POSITION_LABEL, POSITIONS, squadSize } from "./settings.js";
function snakeTeamIndex(pickNo, teamsCount) {
  const round = Math.ceil(pickNo / teamsCount);
  const idx = (pickNo - 1) % teamsCount;
  return round % 2 === 1 ? idx : teamsCount - 1 - idx;
}
function pickRound(pickNo, teamsCount) {
  return Math.ceil(pickNo / teamsCount);
}
function totalPicks(settings, teamsCount) {
  return squadSize(settings) * teamsCount;
}
function snakeBoard(order, rounds) {
  const n = order.length;
  const out = [];
  for (let p = 1; p <= rounds * n; p++) {
    out.push({ pickNo: p, round: pickRound(p, n), teamId: order[snakeTeamIndex(p, n)] });
  }
  return out;
}
function positionCounts(roster) {
  const c = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
  for (const p of roster) c[p.position]++;
  return c;
}
function addBlockReason(roster, candidate, settings) {
  if (roster.some((p) => p.id === candidate.id)) return "\u0418\u0433\u0440\u043E\u043A \u0443\u0436\u0435 \u0432 \u0441\u043E\u0441\u0442\u0430\u0432\u0435";
  const counts = positionCounts(roster);
  if (counts[candidate.position] >= settings.squad[candidate.position]) {
    return `\u041F\u043E\u0437\u0438\u0446\u0438\u044F ${POSITION_LABEL[candidate.position]} \u0437\u0430\u043F\u043E\u043B\u043D\u0435\u043D\u0430 (${settings.squad[candidate.position]})`;
  }
  const fromClub = roster.filter((p) => p.clubId === candidate.clubId).length;
  if (fromClub >= settings.clubLimit) return `\u041B\u0438\u043C\u0438\u0442 ${settings.clubLimit} \u0438\u0433\u0440\u043E\u043A\u0430 \u0438\u0437 \u043E\u0434\u043D\u043E\u0433\u043E \u043A\u043B\u0443\u0431\u0430`;
  return null;
}
function rosterViolation(roster, settings) {
  const counts = positionCounts(roster);
  for (const pos of POSITIONS) {
    if (counts[pos] !== settings.squad[pos]) {
      return `\u0412 \u0441\u043E\u0441\u0442\u0430\u0432\u0435 \u0434\u043E\u043B\u0436\u043D\u043E \u0431\u044B\u0442\u044C ${settings.squad[pos]} ${POSITION_LABEL[pos]}, \u043F\u043E\u043B\u0443\u0447\u0438\u0442\u0441\u044F ${counts[pos]}`;
    }
  }
  const byClub = /* @__PURE__ */ new Map();
  for (const p of roster) byClub.set(p.clubId, (byClub.get(p.clubId) ?? 0) + 1);
  for (const n of byClub.values()) {
    if (n > settings.clubLimit) return `\u0411\u043E\u043B\u044C\u0448\u0435 ${settings.clubLimit} \u0438\u0433\u0440\u043E\u043A\u043E\u0432 \u0438\u0437 \u043E\u0434\u043D\u043E\u0433\u043E \u043A\u043B\u0443\u0431\u0430`;
  }
  return null;
}
function chooseAutopick(wishlist, available, roster, settings) {
  const byId = new Map(available.map((p) => [p.id, p]));
  for (const id of wishlist) {
    const p = byId.get(id);
    if (p && !addBlockReason(roster, p, settings)) return p;
  }
  const counts = positionCounts(roster);
  const needs = POSITIONS.map((pos) => ({
    pos,
    missing: settings.squad[pos] - counts[pos],
    ratio: (settings.squad[pos] - counts[pos]) / settings.squad[pos]
  })).filter((x) => x.missing > 0).sort((a, b) => b.ratio - a.ratio || b.missing - a.missing);
  const sorted = [...available].sort((a, b) => a.rank - b.rank);
  for (const need of needs) {
    const p = sorted.find((x) => x.position === need.pos && !addBlockReason(roster, x, settings));
    if (p) return p;
  }
  return null;
}
function shuffle(items, random = Math.random) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export {
  addBlockReason,
  chooseAutopick,
  pickRound,
  positionCounts,
  rosterViolation,
  shuffle,
  snakeBoard,
  snakeTeamIndex,
  totalPicks
};
