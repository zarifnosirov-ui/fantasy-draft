"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { LeagueSettings, Position } from "@/lib/domain/settings";
import { validateTrade } from "@/lib/domain/transactions";
import { proposeTrade } from "@/app/actions/transactions";
import { useAction } from "@/components/toast";
import { Button, Card, Pos, SectionTitle } from "@/components/ui";

type P = { id: string; name: string; pos: Position; club: string; clubId: string };

export function TradeBuilder(props: {
  settings: LeagueSettings;
  me: { id: string; players: P[] };
  others: { id: string; name: string; players: P[] }[];
  initialWith: string | null;
  initialGet: string | null;
}) {
  const router = useRouter();
  const [partner, setPartner] = useState(props.initialWith ?? props.others[0]?.id ?? "");
  const [give, setGive] = useState<string[]>([]);
  const [get, setGet] = useState<string[]>(props.initialGet ? [props.initialGet] : []);
  const [message, setMessage] = useState("");
  const { pending, call } = useAction();
  const other = props.others.find((o) => o.id === partner);
  const toRoster = (ps: P[]) => ps.map((p) => ({ id: p.id, position: p.pos, clubId: p.clubId }));
  const error = useMemo(
    () => (other ? validateTrade(toRoster(props.me.players), toRoster(other.players), give, get, props.settings) : "Выберите команду"),
    [other, give, get, props.me.players, props.settings],
  );
  const toggle = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  return (
    <div>
      <select
        value={partner}
        onChange={(e) => {
          setPartner(e.target.value);
          setGet([]);
        }}
        className="mb-2 w-full rounded-xl bg-surface px-3 py-2.5 ring-1 ring-line"
      >
        {props.others.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      <p className="px-1 text-xs text-mute">Составы после обмена должны сохранить структуру {props.settings.squad.GK}/{props.settings.squad.DEF}/{props.settings.squad.MID}/{props.settings.squad.FWD} и лимит клуба.</p>
      <SectionTitle>Отдаю</SectionTitle>
      <List players={props.me.players} selected={give} onToggle={(id) => toggle(give, setGive, id)} />
      <SectionTitle>Получаю</SectionTitle>
      {other && <List players={other.players} selected={get} onToggle={(id) => toggle(get, setGet, id)} />}
      <textarea
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        maxLength={300}
        placeholder="Сообщение (необязательно)"
        className="mt-4 w-full rounded-xl bg-surface px-3 py-2 text-sm ring-1 ring-line"
      />
      <div className="sticky bottom-16 mt-3 bg-bg/90 py-2 backdrop-blur">
        {error && (give.length > 0 || get.length > 0) && <p className="mb-2 text-center text-sm text-gold">{error}</p>}
        <Button
          className="w-full"
          disabled={!!error || pending}
          onClick={() => call(() => proposeTrade(partner, give, get, message), () => router.push("/transactions"))}
        >
          Отправить предложение
        </Button>
        <p className="mt-1 text-center text-xs text-mute">После согласия второй стороны — 24 часа на голосование лиги</p>
      </div>
    </div>
  );
}

function List({ players, selected, onToggle }: { players: P[]; selected: string[]; onToggle: (id: string) => void }) {
  return (
    <Card className="divide-y divide-line p-0">
      {players.map((p) => (
        <label key={p.id} className="flex cursor-pointer items-center gap-2 px-3 py-2">
          <input type="checkbox" checked={selected.includes(p.id)} onChange={() => onToggle(p.id)} className="accent-[#3ddc84]" />
          <Pos p={p.pos} />
          <span className="flex-1 truncate">{p.name}</span>
          <span className="text-xs text-mute">{p.club}</span>
        </label>
      ))}
    </Card>
  );
}
