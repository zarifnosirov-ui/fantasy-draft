function parseFormation(f) {
  const [DEF, MID, FWD] = f.split("-").map(Number);
  return { DEF, MID, FWD };
}
function formationOf(starterPositions) {
  const c = { DEF: 0, MID: 0, FWD: 0 };
  for (const p of starterPositions) if (p !== "GK") c[p]++;
  return `${c.DEF}-${c.MID}-${c.FWD}`;
}
function validateLineup(lineup, roster, settings) {
  if (!settings.formations.includes(lineup.formation)) return `\u0421\u0445\u0435\u043C\u0430 ${lineup.formation} \u043D\u0435 \u0440\u0430\u0437\u0440\u0435\u0448\u0435\u043D\u0430`;
  const all = [...lineup.starters, ...lineup.bench];
  if (new Set(all).size !== all.length) return "\u0418\u0433\u0440\u043E\u043A \u0443\u043A\u0430\u0437\u0430\u043D \u0434\u0432\u0430\u0436\u0434\u044B";
  if (lineup.starters.length !== settings.startersCount) return `\u0412 \u0441\u0442\u0430\u0440\u0442\u0435 \u0434\u043E\u043B\u0436\u043D\u043E \u0431\u044B\u0442\u044C ${settings.startersCount} \u0438\u0433\u0440\u043E\u043A\u043E\u0432`;
  for (const id of all) if (!roster.has(id)) return "\u0412 \u0441\u043E\u0441\u0442\u0430\u0432\u0435 \u0435\u0441\u0442\u044C \u0438\u0433\u0440\u043E\u043A \u043D\u0435 \u0438\u0437 \u0432\u0430\u0448\u0435\u0439 \u043A\u043E\u043C\u0430\u043D\u0434\u044B";
  if (all.length !== roster.size) return "\u0412\u0441\u0435 \u0438\u0433\u0440\u043E\u043A\u0438 \u043A\u043E\u043C\u0430\u043D\u0434\u044B \u0434\u043E\u043B\u0436\u043D\u044B \u0431\u044B\u0442\u044C \u0432 \u0441\u0442\u0430\u0440\u0442\u0435 \u0438\u043B\u0438 \u043D\u0430 \u0441\u043A\u0430\u043C\u0435\u0439\u043A\u0435";
  const pos = lineup.starters.map((id) => roster.get(id));
  const gk = pos.filter((p) => p === "GK").length;
  if (gk !== 1) return "\u0412 \u0441\u0442\u0430\u0440\u0442\u0435 \u0434\u043E\u043B\u0436\u0435\u043D \u0431\u044B\u0442\u044C \u0440\u043E\u0432\u043D\u043E 1 \u0432\u0440\u0430\u0442\u0430\u0440\u044C";
  if (formationOf(pos) !== lineup.formation) return `\u0421\u0442\u0430\u0440\u0442\u043E\u0432\u044B\u0439 \u0441\u043E\u0441\u0442\u0430\u0432 \u043D\u0435 \u0441\u043E\u043E\u0442\u0432\u0435\u0442\u0441\u0442\u0432\u0443\u0435\u0442 \u0441\u0445\u0435\u043C\u0435 ${lineup.formation}`;
  if (!lineup.captainId || !lineup.starters.includes(lineup.captainId)) return "\u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u043A\u0430\u043F\u0438\u0442\u0430\u043D\u0430 \u0438\u0437 \u0441\u0442\u0430\u0440\u0442\u043E\u0432\u043E\u0433\u043E \u0441\u043E\u0441\u0442\u0430\u0432\u0430";
  if (!lineup.viceId || !lineup.starters.includes(lineup.viceId)) return "\u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u0432\u0438\u0446\u0435-\u043A\u0430\u043F\u0438\u0442\u0430\u043D\u0430 \u0438\u0437 \u0441\u0442\u0430\u0440\u0442\u043E\u0432\u043E\u0433\u043E \u0441\u043E\u0441\u0442\u0430\u0432\u0430";
  if (lineup.captainId === lineup.viceId) return "\u041A\u0430\u043F\u0438\u0442\u0430\u043D \u0438 \u0432\u0438\u0446\u0435-\u043A\u0430\u043F\u0438\u0442\u0430\u043D \u0434\u043E\u043B\u0436\u043D\u044B \u0431\u044B\u0442\u044C \u0440\u0430\u0437\u043D\u044B\u043C\u0438";
  return null;
}
function defaultLineup(roster, settings) {
  const byPos = (p) => roster.filter((x) => x.position === p).sort((a, b) => a.rank - b.rank);
  const prefer = ["4-4-2", "4-3-3", ...settings.formations];
  for (const f of prefer) {
    if (!settings.formations.includes(f)) continue;
    const fm = parseFormation(f);
    const gks = byPos("GK");
    const defs = byPos("DEF");
    const mids = byPos("MID");
    const fwds = byPos("FWD");
    if (gks.length < 1 || defs.length < fm.DEF || mids.length < fm.MID || fwds.length < fm.FWD) continue;
    const starters = [gks[0], ...defs.slice(0, fm.DEF), ...mids.slice(0, fm.MID), ...fwds.slice(0, fm.FWD)];
    const startSet = new Set(starters.map((x) => x.id));
    const rest = roster.filter((x) => !startSet.has(x.id));
    const bench = [
      ...rest.filter((x) => x.position === "GK"),
      ...rest.filter((x) => x.position !== "GK").sort((a, b) => a.rank - b.rank)
    ];
    const outfield = starters.filter((x) => x.position !== "GK").sort((a, b) => a.rank - b.rank);
    return {
      formation: f,
      starters: starters.map((x) => x.id),
      bench: bench.map((x) => x.id),
      captainId: outfield[0]?.id ?? null,
      viceId: outfield[1]?.id ?? null
    };
  }
  return null;
}
function repairLineup(lineup, roster, settings) {
  if (!lineup) return defaultLineup(roster, settings);
  const posMap = new Map(roster.map((r) => [r.id, r.position]));
  if (!validateLineup(lineup, posMap, settings)) return lineup;
  const present = new Set(roster.map((r) => r.id));
  const known = /* @__PURE__ */ new Set([...lineup.starters, ...lineup.bench]);
  const newcomers = roster.filter((r) => !known.has(r.id));
  const replace = (ids) => ids.map((id) => {
    if (present.has(id)) return id;
    const n = newcomers.shift();
    return n ? n.id : id;
  });
  const fixed = {
    ...lineup,
    starters: replace(lineup.starters),
    bench: [...replace(lineup.bench), ...newcomers.map((n) => n.id)]
  };
  if (fixed.starters.every((id) => posMap.has(id))) fixed.formation = formationOf(fixed.starters.map((id) => posMap.get(id)));
  if (!fixed.captainId || !present.has(fixed.captainId)) fixed.captainId = null;
  if (!fixed.viceId || !present.has(fixed.viceId)) fixed.viceId = null;
  const starterOutfield = fixed.starters.filter((id) => posMap.get(id) !== "GK");
  if (!fixed.captainId) fixed.captainId = starterOutfield.find((id) => id !== fixed.viceId) ?? null;
  if (!fixed.viceId) fixed.viceId = starterOutfield.find((id) => id !== fixed.captainId) ?? null;
  if (!validateLineup(fixed, posMap, settings)) return fixed;
  return defaultLineup(roster, settings);
}
function applyAutoSubs(lineup, positions, minutes, settings) {
  const starters = [...lineup.starters];
  const used = /* @__PURE__ */ new Set();
  const subs = [];
  const played = (id) => (minutes.get(id) ?? 0) > 0;
  for (let i = 0; i < starters.length; i++) {
    const out = starters[i];
    if (played(out)) continue;
    const outPos = positions.get(out);
    for (const cand of lineup.bench) {
      if (used.has(cand) || !played(cand)) continue;
      const candPos = positions.get(cand);
      if (outPos === "GK" !== (candPos === "GK")) continue;
      const trial = [...starters];
      trial[i] = cand;
      if (outPos !== "GK" && !settings.formations.includes(formationOf(trial.map((id) => positions.get(id))))) continue;
      starters[i] = cand;
      used.add(cand);
      subs.push({ out, in: cand });
      break;
    }
  }
  return { starters, subs };
}
function teamTotal(starters, points, minutes, captainId, viceId, multiplier) {
  let total = 0;
  for (const id of starters) total += points.get(id) ?? 0;
  let captainApplied = null;
  if (captainId && starters.includes(captainId) && (minutes.get(captainId) ?? 0) > 0) captainApplied = captainId;
  else if (viceId && starters.includes(viceId) && (minutes.get(viceId) ?? 0) > 0) captainApplied = viceId;
  if (captainApplied) total += (points.get(captainApplied) ?? 0) * (multiplier - 1);
  return { total, captainApplied };
}
export {
  applyAutoSubs,
  defaultLineup,
  formationOf,
  parseFormation,
  repairLineup,
  teamTotal,
  validateLineup
};
