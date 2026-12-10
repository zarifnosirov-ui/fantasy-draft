"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { COMPETITIONS, POSITION_LABEL, POSITIONS, type Position } from "@/lib/domain/settings";
import { addPlayer } from "@/app/actions/transactions";
import { useAction } from "@/components/toast";
import { Button, Card, Pos, StatusTag } from "@/components/ui";

type Row = { id: string; name: string; pos: Position; club: string; clubName: string; comp: string; status: string; owner: string | null; season: number; last5: number };

export function PlayersBrowser(props: {
  rows: Row[];
  teams: { id: string; name: string }[];
  myTeamId: string;
  mode: "claims" | "free" | "closed";
  modeText: string;
  tradesOpen: boolean;
  initialFilter: string;
}) {
  const { rows, teams, myTeamId, mode } = props;
  const [filter, setFilter] = useState(props.initialFilter); // free | all | <teamId>
  const [pos, setPos] = useState<Position | "">("");
  const [comp, setComp] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"season" | "last5">("season");
  const [limit, setLimit] = useState(80);
  const [adding, setAdding] = useState<Row | null>(null);
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  const myRoster = rows.filter((r) => r.owner === myTeamId);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows
      .filter((r) => (filter === "all" ? true : filter === "free" ? !r.owner && r.status !== "left" : r.owner === filter))
      .filter((r) => (!pos || r.pos === pos) && (!comp || r.comp === comp))
      .filter((r) => !needle || r.name.toLowerCase().includes(needle) || r.clubName.toLowerCase().includes(needle))
      .sort((a, b) => b[sort] - a[sort] || a.name.localeCompare(b.name));
  }, [rows, filter, pos, comp, q, sort]);

  return (
    <div>
      <p className="mb-3 rounded-xl bg-surface px-3 py-2 text-sm text-mute ring-1 ring-line">{props.modeText}</p>
      <div className="mb-3 flex flex-col gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск" className="rounded-xl bg-surface px-3 py-2.5 ring-1 ring-line focus:outline-none focus:ring-pitch" />
        <div className="flex gap-1.5 overflow-x-auto text-sm">
          <select value={filter} onChange={(e) => setFilter(e.target.value)} className="shrink-0 rounded-lg bg-surface px-2 py-1 ring-1 ring-line">
            <option value="free">Свободные</option>
            <option value="all">Все</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                В команде {t.name}
              </option>
            ))}
          </select>
          {(["", ...POSITIONS] as const).map((p) => (
            <button key={p || "all"} onClick={() => setPos(p)} className={`shrink-0 rounded-lg px-2.5 py-1 ${pos === p ? "bg-pitch text-black" : "bg-surface ring-1 ring-line"}`}>
              {p ? POSITION_LABEL[p] : "Все"}
            </button>
          ))}
          <select value={comp} onChange={(e) => setComp(e.target.value)} className="shrink-0 rounded-lg bg-surface px-2 py-1 ring-1 ring-line">
            <option value="">Все лиги</option>
            {COMPETITIONS.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <Card className="p-0">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2 text-[11px] uppercase tracking-wider text-mute">
          <span className="flex-1">Игрок</span>
          <button onClick={() => setSort("last5")} className={`w-8 text-right ${sort === "last5" ? "text-pitch" : ""}`}>
            5 т.
          </button>
          <button onClick={() => setSort("season")} className={`w-10 text-right ${sort === "season" ? "text-pitch" : ""}`}>
            Сез.
          </button>
          <span className="w-[60px]" />
        </div>
        <div className="divide-y divide-line">
          {list.slice(0, limit).map((r) => (
            <div key={r.id} className="flex items-center gap-2 px-2.5 py-2">
              <Pos p={r.pos} />
              <Link href={`/players/${r.id}`} className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 truncate">
                  <span className="truncate">{r.name}</span>
                  <StatusTag status={r.status} />
                </div>
                <div className="truncate text-xs text-mute">
                  {r.clubName}
                  {r.owner && ` · ${teamName.get(r.owner)}`}
                </div>
              </Link>
              <span className="w-8 text-right font-mono text-sm text-mute tabular">{r.last5}</span>
              <span className="w-10 text-right font-mono text-sm tabular">{r.season}</span>
              <span className="flex w-[60px] justify-end">
                {!r.owner && mode !== "closed" && r.status !== "left" && (
                  <Button size="sm" className="!px-2.5" onClick={() => setAdding(r)}>
                    {mode === "claims" ? "Заявка" : "Взять"}
                  </Button>
                )}
                {r.owner && r.owner !== myTeamId && props.tradesOpen && (
                  <Link href={`/transactions/trade?with=${r.owner}&get=${r.id}`} className="rounded-lg px-1.5 py-1 text-xs text-info ring-1 ring-info/40">
                    Обмен
                  </Link>
                )}
              </span>
            </div>
          ))}
          {!list.length && <p className="px-4 py-6 text-center text-sm text-mute">Никого не нашли</p>}
        </div>
      </Card>
      {list.length > limit && (
        <button onClick={() => setLimit((l) => l + 100)} className="mt-2 w-full py-2 text-sm text-mute">
          Показать ещё
        </button>
      )}
      {adding && <DropSheet add={adding} roster={myRoster} mode={mode} onClose={() => setAdding(null)} />}
    </div>
  );
}

function DropSheet({ add, roster, mode, onClose }: { add: Row; roster: Row[]; mode: string; onClose: () => void }) {
  const { pending, call } = useAction();
  // при фиксированной структуре состава отчислить можно только игрока той же позиции
  const candidates = roster.filter((r) => r.pos === add.pos);
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/60" onClick={onClose}>
      <div className="mx-auto w-full max-w-2xl rounded-t-3xl bg-surface p-4 pb-8 ring-1 ring-line" onClick={(e) => e.stopPropagation()}>
        <p className="text-sm text-mute">{mode === "claims" ? "Заявка: беру" : "Беру сразу"}</p>
        <p className="mb-3 flex items-center gap-2 text-lg font-medium">
          <Pos p={add.pos} /> {add.name}
        </p>
        <p className="mb-2 text-sm text-mute">Кого отчислить?</p>
        <div className="flex max-h-80 flex-col gap-1 overflow-y-auto">
          {candidates.map((r) => (
            <button
              key={r.id}
              disabled={pending}
              onClick={() => call(() => addPlayer(add.id, r.id), onClose)}
              className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2.5 text-left hover:ring-1 hover:ring-danger"
            >
              <span className="flex-1">{r.name}</span>
              <span className="text-xs text-mute">{r.clubName}</span>
              <span className="w-10 text-right font-mono text-sm">{r.season}</span>
            </button>
          ))}
        </div>
        {mode === "claims" && <p className="mt-3 text-xs text-mute">До разбора заявку видите только вы. Приоритет можно поменять в разделе «Обмены и заявки».</p>}
        <Button variant="ghost" className="mt-2 w-full" onClick={onClose}>
          Отмена
        </Button>
      </div>
    </div>
  );
}
