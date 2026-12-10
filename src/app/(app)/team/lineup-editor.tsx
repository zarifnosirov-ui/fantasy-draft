"use client";
import { useMemo, useState } from "react";
import { formationOf, parseFormation, validateLineup, type Lineup } from "@/lib/domain/lineup";
import { POSITION_LABEL, type Position } from "@/lib/domain/settings";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { saveLineup } from "@/app/actions/team";
import { useAction } from "@/components/toast";
import { Button, Card, Pos, StatusTag } from "@/components/ui";
import { Countdown } from "@/components/countdown";

type P = { id: string; name: string; position: Position; club: string; status: string; opponent: string | null; kickoff: string | null };

const ROWS: Position[] = ["FWD", "MID", "DEF", "GK"];

export function LineupEditor(props: {
  teamId?: string;
  gameweek: { id: string; number: number; deadline: string; deadlineText: string };
  formations: string[];
  startersCount: number;
  saved: boolean;
  initial: Lineup | null;
  players: P[];
}) {
  const { players, formations } = props;
  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const [lineup, setLineup] = useState<Lineup | null>(props.initial);
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirty] = useState(!props.saved);
  const { pending, call } = useAction();

  const posMap = useMemo(() => new Map(players.map((p) => [p.id, p.position])), [players]);
  const settingsLike = { ...DEFAULT_SETTINGS, formations, startersCount: props.startersCount };
  const error = lineup ? validateLineup(lineup, posMap, settingsLike) : "Нет состава";

  if (!lineup) return <Card>В команде пока нет игроков.</Card>;

  const update = (l: Lineup) => {
    setLineup(l);
    setDirty(true);
  };

  /** Смена схемы: сохраняем кого можно, добираем со скамейки по порядку. */
  const changeFormation = (f: string) => {
    const target = { GK: 1, ...parseFormation(f) } as Record<Position, number>;
    const all = [...lineup.starters, ...lineup.bench];
    const starters: string[] = [];
    for (const pos of ["GK", "DEF", "MID", "FWD"] as Position[]) {
      const current = lineup.starters.filter((id) => posMap.get(id) === pos);
      const extra = lineup.bench.filter((id) => posMap.get(id) === pos);
      starters.push(...[...current, ...extra].slice(0, target[pos]));
    }
    const bench = all.filter((id) => !starters.includes(id));
    const keep = (id: string | null) => (id && starters.includes(id) ? id : null);
    update({ formation: f, starters, bench, captainId: keep(lineup.captainId), viceId: keep(lineup.viceId) });
  };

  /** Нажатие на игрока: выбрать, а затем поменять местами с другим. */
  const tap = (id: string) => {
    if (!selected) return setSelected(id);
    if (selected === id) return setSelected(null);
    const a = selected;
    const b = id;
    setSelected(null);
    const aStart = lineup.starters.includes(a);
    const bStart = lineup.starters.includes(b);
    if (!aStart && !bStart) {
      // перестановка на скамейке — меняет порядок замен
      const bench = [...lineup.bench];
      const i = bench.indexOf(a);
      const j = bench.indexOf(b);
      [bench[i], bench[j]] = [bench[j], bench[i]];
      return update({ ...lineup, bench });
    }
    if (aStart && bStart) return; // оба в старте — позиции и так определены схемой
    const starterId = aStart ? a : b;
    const benchId = aStart ? b : a;
    if ((posMap.get(starterId) === "GK") !== (posMap.get(benchId) === "GK")) return;
    const starters = lineup.starters.map((x) => (x === starterId ? benchId : x));
    const bench = lineup.bench.map((x) => (x === benchId ? starterId : x));
    const f = formationOf(starters.map((x) => posMap.get(x)!));
    if (!formations.includes(f)) return;
    const fix = (c: string | null) => (c === starterId ? null : c);
    update({ formation: f, starters, bench, captainId: fix(lineup.captainId), viceId: fix(lineup.viceId) });
  };

  const setRole = (role: "captain" | "vice") => {
    if (!selected || !lineup.starters.includes(selected)) return;
    const l = { ...lineup };
    if (role === "captain") {
      if (l.viceId === selected) l.viceId = l.captainId;
      l.captainId = selected;
    } else {
      if (l.captainId === selected) l.captainId = l.viceId;
      l.viceId = selected;
    }
    setSelected(null);
    update(l);
  };

  const canSwapWith = (id: string) => {
    if (!selected || selected === id) return true;
    const aStart = lineup.starters.includes(selected);
    const bStart = lineup.starters.includes(id);
    if (aStart === bStart) return !aStart;
    const s = aStart ? selected : id;
    const b = aStart ? id : selected;
    if ((posMap.get(s) === "GK") !== (posMap.get(b) === "GK")) return false;
    const f = formationOf(lineup.starters.map((x) => (x === s ? b : x)).map((x) => posMap.get(x)!));
    return formations.includes(f);
  };

  const chip = (id: string, onPitch: boolean) => {
    const p = byId.get(id)!;
    const isSel = selected === id;
    const ok = canSwapWith(id);
    return (
      <button
        key={id}
        onClick={() => tap(id)}
        disabled={!!selected && !ok}
        className={`relative flex w-[76px] flex-col items-center rounded-xl px-1 py-1.5 text-center transition sm:w-24 ${
          isSel ? "bg-pitch text-black" : onPitch ? "bg-black/40 text-ink" : "bg-surface-2"
        } ${selected && !ok ? "opacity-30" : ""}`}
      >
        {(lineup.captainId === id || lineup.viceId === id) && (
          <span className="absolute -right-1 -top-1 rounded-full bg-gold px-1.5 text-[10px] font-bold text-black">{lineup.captainId === id ? "К" : "ВК"}</span>
        )}
        <span className="w-full truncate text-xs font-medium">{p.name.split(" ").slice(-1)[0]}</span>
        <span className={`w-full truncate text-[10px] ${isSel ? "text-black/70" : "text-mute"}`}>{p.opponent ?? "нет матча"}</span>
        <span className="mt-0.5 flex gap-1">
          {!p.opponent && <span className="rounded bg-danger/30 px-1 text-[9px]">0 игр</span>}
          <StatusTag status={p.status} />
        </span>
      </button>
    );
  };

  return (
    <div>
      <Card className="mb-3 flex items-center justify-between py-3 text-sm">
        <span>
          Тур {props.gameweek.number} · дедлайн {props.gameweek.deadlineText}
        </span>
        <span className="text-gold">
          <Countdown to={props.gameweek.deadline} />
        </span>
      </Card>

      <div className="mb-3 flex gap-1.5 overflow-x-auto">
        {formations.map((f) => (
          <button key={f} onClick={() => changeFormation(f)} className={`shrink-0 rounded-lg px-3 py-1.5 text-sm ${lineup.formation === f ? "bg-pitch text-black" : "bg-surface ring-1 ring-line"}`}>
            {f}
          </button>
        ))}
      </div>

      <div className="pitch flex flex-col gap-3 rounded-2xl px-1 py-4">
        {ROWS.map((pos) => (
          <div key={pos} className="flex justify-center gap-1.5">
            {lineup.starters.filter((id) => posMap.get(id) === pos).map((id) => chip(id, true))}
          </div>
        ))}
      </div>

      {selected && (
        <div className="sticky bottom-20 z-10 mt-3 flex items-center gap-2 rounded-xl bg-surface-2 p-2 text-sm ring-1 ring-line">
          <span className="flex-1 truncate pl-2">
            {byId.get(selected)?.name}: нажмите на игрока для замены
          </span>
          {lineup.starters.includes(selected) && (
            <>
              <Button size="sm" variant="secondary" onClick={() => setRole("captain")}>
                Капитан
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setRole("vice")}>
                Вице
              </Button>
            </>
          )}
          <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>
            ✕
          </Button>
        </div>
      )}

      <p className="mb-2 mt-4 px-1 text-xs uppercase tracking-wider text-mute">Скамейка — порядок автозамен</p>
      <Card className="flex flex-col gap-1 p-2">
        {lineup.bench.map((id, i) => {
          const p = byId.get(id)!;
          const ok = canSwapWith(id);
          return (
            <button
              key={id}
              onClick={() => tap(id)}
              disabled={!!selected && !ok}
              className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-left ${selected === id ? "bg-pitch text-black" : ""} ${selected && !ok ? "opacity-30" : ""}`}
            >
              <span className="w-4 font-mono text-xs text-mute">{i + 1}</span>
              <Pos p={p.position} />
              <span className="flex-1 truncate text-sm">{p.name}</span>
              <span className="truncate text-xs text-mute">{p.opponent ?? "нет матча"}</span>
              <StatusTag status={p.status} />
            </button>
          );
        })}
      </Card>
      <p className="mt-2 px-1 text-xs text-mute">
        Если игрок старта не выйдет на поле, его заменит первый сыгравший со скамейки, если схема останется допустимой. Вратаря меняет только вратарь. Если капитан не сыграл, очки
        удваиваются у вице-капитана.
      </p>

      <div className="sticky bottom-16 z-10 mt-4 bg-bg/90 py-2 backdrop-blur" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        {error && <p className="mb-2 text-center text-sm text-gold">{error}</p>}
        <Button className="w-full" disabled={!!error || pending || !dirty} onClick={() => call(() => saveLineup(props.gameweek.id, lineup, props.teamId)).then((ok) => ok && setDirty(false))}>
          {pending ? "Сохраняем…" : dirty ? "Сохранить состав" : "Состав сохранён"}
        </Button>
        {!props.saved && !dirty && <p className="mt-1 text-center text-xs text-mute">Если не сохранить, на тур перейдёт прошлый состав</p>}
      </div>
      <p className="mt-2 text-center text-xs text-mute">
        {Object.entries(POSITION_LABEL)
          .map(([k, v]) => `${v} ${lineup.starters.filter((id) => posMap.get(id) === k).length}`)
          .join(" · ")}
      </p>
    </div>
  );
}
