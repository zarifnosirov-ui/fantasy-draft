import { rosterViolation } from "./draft.js";
function processWaivers(teamOrder, claims, rosters, pool, owned, settings) {
  const pending = /* @__PURE__ */ new Map();
  for (const t of teamOrder) pending.set(t, claims.filter((c) => c.teamId === t).sort((a, b) => a.priority - b.priority));
  const outcomes = [];
  const executed = [];
  const ownedNow = new Set(owned);
  const rostersNow = new Map([...rosters].map(([k, v]) => [k, [...v]]));
  let progress = true;
  while (progress) {
    progress = false;
    for (const teamId of teamOrder) {
      const list = pending.get(teamId);
      while (list.length) {
        const c = list.shift();
        const roster = rostersNow.get(teamId) ?? [];
        const add = pool.get(c.addId);
        let reason = null;
        if (!add) reason = "\u0418\u0433\u0440\u043E\u043A \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D";
        else if (ownedNow.has(c.addId)) reason = "\u0418\u0433\u0440\u043E\u043A \u0443\u0436\u0435 \u0432 \u0434\u0440\u0443\u0433\u043E\u0439 \u043A\u043E\u043C\u0430\u043D\u0434\u0435";
        else if (!roster.some((p) => p.id === c.dropId)) reason = "\u041E\u0442\u0447\u0438\u0441\u043B\u044F\u0435\u043C\u043E\u0433\u043E \u0438\u0433\u0440\u043E\u043A\u0430 \u0443\u0436\u0435 \u043D\u0435\u0442 \u0432 \u0441\u043E\u0441\u0442\u0430\u0432\u0435";
        else reason = rosterViolation([...roster.filter((p) => p.id !== c.dropId), add], settings);
        if (reason) {
          outcomes.push({ id: c.id, status: "failed", reason });
          continue;
        }
        rostersNow.set(teamId, [...roster.filter((p) => p.id !== c.dropId), add]);
        ownedNow.delete(c.dropId);
        ownedNow.add(c.addId);
        outcomes.push({ id: c.id, status: "won" });
        executed.push(c);
        progress = true;
        break;
      }
    }
  }
  return { outcomes, executed };
}
function validateTrade(rosterA, rosterB, giveA, giveB, settings) {
  if (!giveA.length || !giveB.length) return "\u0421 \u043A\u0430\u0436\u0434\u043E\u0439 \u0441\u0442\u043E\u0440\u043E\u043D\u044B \u0434\u043E\u043B\u0436\u0435\u043D \u0431\u044B\u0442\u044C \u0445\u043E\u0442\u044F \u0431\u044B \u043E\u0434\u0438\u043D \u0438\u0433\u0440\u043E\u043A";
  if (!giveA.every((id) => rosterA.some((p) => p.id === id))) return "\u0418\u0433\u0440\u043E\u043A\u0430 \u043F\u0440\u0435\u0434\u043B\u0430\u0433\u0430\u044E\u0449\u0435\u0439 \u0441\u0442\u043E\u0440\u043E\u043D\u044B \u0443\u0436\u0435 \u043D\u0435\u0442 \u0432 \u0441\u043E\u0441\u0442\u0430\u0432\u0435";
  if (!giveB.every((id) => rosterB.some((p) => p.id === id))) return "\u0418\u0433\u0440\u043E\u043A\u0430 \u0432\u0442\u043E\u0440\u043E\u0439 \u0441\u0442\u043E\u0440\u043E\u043D\u044B \u0443\u0436\u0435 \u043D\u0435\u0442 \u0432 \u0441\u043E\u0441\u0442\u0430\u0432\u0435";
  const outA = rosterA.filter((p) => giveA.includes(p.id));
  const outB = rosterB.filter((p) => giveB.includes(p.id));
  const newA = [...rosterA.filter((p) => !giveA.includes(p.id)), ...outB];
  const newB = [...rosterB.filter((p) => !giveB.includes(p.id)), ...outA];
  const va = rosterViolation(newA, settings);
  if (va) return `\u0412\u0430\u0448\u0430 \u043A\u043E\u043C\u0430\u043D\u0434\u0430: ${va}`;
  const vb = rosterViolation(newB, settings);
  if (vb) return `\u041A\u043E\u043C\u0430\u043D\u0434\u0430 \u043F\u0430\u0440\u0442\u043D\u0451\u0440\u0430: ${vb}`;
  return null;
}
function tradeVetoed(againstVotes, uninterestedManagers) {
  return againstVotes > uninterestedManagers / 2;
}
function transactionMode(lastDeadlinePassed, waiversProcessedForCurrent) {
  if (!lastDeadlinePassed) return "free";
  return waiversProcessedForCurrent ? "free" : "claims";
}
export {
  processWaivers,
  tradeVetoed,
  transactionMode,
  validateTrade
};
