"use client";
import { useState } from "react";
import { cancelClaim, cancelTrade, reorderClaims, respondTrade, vetoTrade, voteTrade } from "@/app/actions/transactions";
import { useAction } from "@/components/toast";
import { Button, Card } from "@/components/ui";

export function ClaimList({ claims }: { claims: { id: string; add: string; drop: string }[] }) {
  const [list, setList] = useState(claims);
  const { pending, call } = useAction();
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    setList(next);
    call(() => reorderClaims(next.map((c) => c.id)));
  };
  return (
    <Card className="divide-y divide-line p-0">
      {list.map((c, i) => (
        <div key={c.id} className="flex items-center gap-2 px-3 py-2.5 text-sm">
          <span className="w-5 font-mono text-mute">{i + 1}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-pitch">+ {c.add}</p>
            <p className="truncate text-danger">− {c.drop}</p>
          </div>
          <button className="px-1.5 text-mute" onClick={() => move(i, -1)} disabled={pending} aria-label="Выше">
            ↑
          </button>
          <button className="px-1.5 text-mute" onClick={() => move(i, 1)} disabled={pending} aria-label="Ниже">
            ↓
          </button>
          <button className="px-1.5 text-danger" onClick={() => call(() => cancelClaim(c.id), () => setList((l) => l.filter((x) => x.id !== c.id)))} aria-label="Отменить">
            ✕
          </button>
        </div>
      ))}
    </Card>
  );
}

type TradeView = {
  id: string;
  from: string;
  to: string;
  give: string[];
  get: string[];
  message: string | null;
  status: string;
  reason: string | null;
  voteEnds: string | null;
  party: boolean;
  myVote: boolean | null;
  against: number;
  forVotes: number;
};

export function TradeCard({ t, kind, commissioner }: { t: TradeView; kind: "incoming" | "outgoing" | "voting"; commissioner?: boolean }) {
  const { pending, call } = useAction();
  const [reason, setReason] = useState("");
  return (
    <Card className="mb-2">
      <div className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <p className="mb-1 text-xs text-mute">{t.from} отдаёт</p>
          {t.give.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
        <div>
          <p className="mb-1 text-xs text-mute">{t.to} отдаёт</p>
          {t.get.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
      </div>
      {t.message && <p className="mt-2 rounded-lg bg-surface-2 px-3 py-2 text-sm italic">«{t.message}»</p>}
      {kind === "incoming" && (
        <div className="mt-3 flex gap-2">
          <Button size="sm" disabled={pending} onClick={() => call(() => respondTrade(t.id, true))}>
            Принять
          </Button>
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => call(() => respondTrade(t.id, false))}>
            Отклонить
          </Button>
        </div>
      )}
      {kind === "outgoing" && (
        <div className="mt-3 flex items-center gap-2">
          <span className="flex-1 text-xs text-mute">Ждём ответа {t.to}</span>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => call(() => cancelTrade(t.id))}>
            Отозвать
          </Button>
        </div>
      )}
      {kind === "voting" && (
        <div className="mt-3">
          <p className="text-xs text-mute">
            Голосование до {t.voteEnds} · за {t.forVotes}, против {t.against}. Обмен отменяется, если против большинство незаинтересованных.
          </p>
          {!t.party && (
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant={t.myVote === true ? "primary" : "secondary"} disabled={pending} onClick={() => call(() => voteTrade(t.id, true))}>
                За
              </Button>
              <Button size="sm" variant={t.myVote === false ? "danger" : "secondary"} disabled={pending} onClick={() => call(() => voteTrade(t.id, false))}>
                Против
              </Button>
            </div>
          )}
          {commissioner && (
            <div className="mt-3 flex gap-2">
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Причина" className="min-w-0 flex-1 rounded-lg bg-surface-2 px-2 py-1 text-sm ring-1 ring-line" />
              <Button size="sm" variant="danger" disabled={pending} onClick={() => confirm("Отменить обмен решением комиссара?") && call(() => vetoTrade(t.id, reason))}>
                Отменить
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
