import type { LineupPlayerView, TeamGwView } from "@/lib/views";
import { Pos, StatusTag } from "./ui";

function Row({ p, dim }: { p: LineupPlayerView; dim?: boolean }) {
  return (
    <div className={`flex items-center gap-2 py-1.5 ${dim ? "opacity-50" : ""}`}>
      <Pos p={p.position} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1 truncate text-sm">
          <span className="truncate">{p.name}</span>
          {p.captain && <span className={`rounded px-1 text-[10px] font-bold ${p.captainApplied ? "bg-gold text-black" : "bg-line"}`}>К</span>}
          {p.vice && <span className={`rounded px-1 text-[10px] font-bold ${p.captainApplied ? "bg-gold text-black" : "bg-line"}`}>ВК</span>}
          {p.subbedIn && <span className="text-[10px] text-pitch">▲ замена</span>}
          {p.subbedOut && <span className="text-[10px] text-danger">▼</span>}
          <StatusTag status={p.status} />
        </div>
        <div className="truncate text-[11px] text-mute">
          {p.club}
          {p.opponent ? ` · ${p.opponent}` : " · нет матча"}
        </div>
      </div>
      <span className="w-9 text-right font-mono text-sm tabular">{p.shownPoints ?? ""}</span>
    </div>
  );
}

export function LineupList({ view, title }: { view: TeamGwView; title?: React.ReactNode }) {
  if (!view.visible) return <p className="py-6 text-center text-sm text-mute">Состав откроется после дедлайна</p>;
  if (!view.starters.length) return <p className="py-6 text-center text-sm text-mute">Состав не выставлен</p>;
  return (
    <div>
      {title}
      <div className="divide-y divide-line/60">
        {view.starters.map((p) => (
          <Row key={p.id} p={p} />
        ))}
      </div>
      <p className="mt-3 text-[11px] uppercase tracking-wider text-mute">Скамейка</p>
      <div className="divide-y divide-line/60">
        {view.bench.map((p) => (
          <Row key={p.id} p={p} dim />
        ))}
      </div>
    </div>
  );
}
