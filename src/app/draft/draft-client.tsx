"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { browserClient } from "@/lib/supabase/browser";
import { addBlockReason, positionCounts, snakeTeamIndex } from "@/lib/domain/draft";
import { COMPETITIONS, POSITION_LABEL, POSITIONS, squadSize, type LeagueSettings, type Position } from "@/lib/domain/settings";
import { formatLeagueTime } from "@/lib/domain/time";
import type { Draft, DraftPick } from "@/lib/types";
import {
  drawDraftOrder,
  pauseDraft,
  pickPlayer,
  resumeDraft,
  saveWishlist,
  scheduleDraft,
  startDraft,
  undoPick,
} from "@/app/actions/draft";
import { createInvite } from "@/app/actions/league";
import { useAction, useToast } from "@/components/toast";
import { Button, Card, Emblem, LinkButton, Pos, SectionTitle, StatusTag } from "@/components/ui";

export type PoolPlayer = {
  id: string;
  name: string;
  pos: Position;
  clubId: string;
  club: string;
  clubName: string;
  comp: string;
  rank: number;
  status: string;
};
type TeamLite = { id: string; name: string; emblem: string; color: string };
type State = { draft: Draft; picks: DraftPick[]; wishlist: string[]; serverTime: string };

const COMP_NAME = Object.fromEntries(COMPETITIONS.map((c) => [c.code, c.name]));

function beep() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.connect(g);
    g.connect(ctx.destination);
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.2, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    o.start();
    o.stop(ctx.currentTime + 0.6);
  } catch {}
  navigator.vibrate?.([200, 100, 200]);
}

function fmtTimer(ms: number) {
  if (ms <= 0) return "0:00";
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

export function DraftClient(props: {
  league: { id: string; name: string; tz: string; status: string; maxTeams: number };
  settings: LeagueSettings;
  teams: TeamLite[];
  myTeamId: string;
  isCommissioner: boolean;
  pool: PoolPlayer[];
  initial: State;
}) {
  const { league, settings, teams, myTeamId, isCommissioner, pool } = props;
  const [state, setState] = useState<State>(props.initial);
  const [offset, setOffset] = useState(0); // serverTime − clientTime
  const [online, setOnline] = useState<Set<string>>(new Set([myTeamId]));
  const [connected, setConnected] = useState(true);
  const toast = useToast();

  const refetch = useCallback(async () => {
    try {
      const res = await fetch("/api/draft/state", { cache: "no-store" });
      if (!res.ok) return;
      const s = (await res.json()) as State;
      if (!s.draft) return;
      setOffset(new Date(s.serverTime).getTime() - Date.now());
      setState(s);
    } catch {}
  }, []);

  // Realtime: изменения драфта и пиков → перечитать состояние; присутствие участников.
  const finished = state.draft.status === "completed";
  useEffect(() => {
    if (finished) return;
    const supabase = browserClient();
    const channel = supabase
      .channel(`draft:${league.id}`, { config: { presence: { key: myTeamId } } })
      .on("postgres_changes", { event: "*", schema: "public", table: "draft_picks", filter: `draft_id=eq.${state.draft.id}` }, () => refetch())
      .on("postgres_changes", { event: "*", schema: "public", table: "drafts", filter: `id=eq.${state.draft.id}` }, () => refetch())
      .on("presence", { event: "sync" }, () => setOnline(new Set(Object.keys(channel.presenceState()))))
      .subscribe((status: string) => {
        if (status === "SUBSCRIBED") {
          setConnected(true);
          channel.track({ teamId: myTeamId });
          refetch(); // после (пере)подключения подтягиваем пропущенное
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setConnected(false);
      });
    const onWake = () => document.visibilityState === "visible" && refetch();
    window.addEventListener("online", refetch);
    document.addEventListener("visibilitychange", onWake);
    const poll = setInterval(refetch, 15000); // страховка, если Realtime недоступен
    return () => {
      supabase.removeChannel(channel);
      window.removeEventListener("online", refetch);
      document.removeEventListener("visibilitychange", onWake);
      clearInterval(poll);
    };
  }, [league.id, myTeamId, state.draft.id, refetch, finished]);

  const { draft, picks } = state;
  const order = draft.draft_order;
  const n = order.length;
  const onClock = draft.status === "live" && n ? order[snakeTeamIndex(draft.current_pick, n)] : null;
  const myTurn = onClock === myTeamId;
  const takenBy = useMemo(() => new Map(picks.map((p) => [p.player_id, p.team_id])), [picks]);
  const byId = useMemo(() => new Map(pool.map((p) => [p.id, p])), [pool]);
  const myRoster = useMemo(
    () => picks.filter((p) => p.team_id === myTeamId).map((p) => byId.get(p.player_id)).filter(Boolean) as PoolPlayer[],
    [picks, myTeamId, byId],
  );
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);

  // таймер
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const remaining = draft.pick_deadline ? new Date(draft.pick_deadline).getTime() - (now + offset) : 0;
  const tickedFor = useRef(0);
  useEffect(() => {
    if (draft.status === "live" && draft.pick_deadline && remaining <= 0 && tickedFor.current !== draft.current_pick) {
      tickedFor.current = draft.current_pick;
      fetch("/api/draft/tick", { method: "POST" }).then(() => setTimeout(refetch, 300));
    }
  }, [remaining, draft.status, draft.pick_deadline, draft.current_pick, refetch]);

  // звук и вибрация, когда наступил ход (ФТ-11)
  const notifiedFor = useRef(0);
  useEffect(() => {
    if (myTurn && notifiedFor.current !== draft.current_pick) {
      notifiedFor.current = draft.current_pick;
      beep();
      toast("Ваш ход!");
    }
  }, [myTurn, draft.current_pick, toast]);

  if (draft.status === "scheduled") {
    return (
      <Lobby
        {...props}
        state={state}
        online={online}
        onWishlist={(w) => setState((s) => ({ ...s, wishlist: w }))}
        refetch={refetch}
      />
    );
  }
  if (draft.status === "completed") {
    return <Completed teams={teams} picks={picks} byId={byId} myTeamId={myTeamId} />;
  }
  return (
    <Room
      league={league}
      settings={settings}
      teams={teams}
      teamById={teamById}
      myTeamId={myTeamId}
      isCommissioner={isCommissioner}
      pool={pool}
      byId={byId}
      state={state}
      takenBy={takenBy}
      myRoster={myRoster}
      onClock={onClock}
      myTurn={myTurn}
      remaining={remaining}
      connected={connected}
      online={online}
      refetch={refetch}
      setWishlist={(w) => setState((s) => ({ ...s, wishlist: w }))}
    />
  );
}

// ───────────────────────── Лобби ─────────────────────────

function Lobby(props: {
  league: { id: string; name: string; tz: string; maxTeams: number };
  settings: LeagueSettings;
  teams: TeamLite[];
  myTeamId: string;
  isCommissioner: boolean;
  pool: PoolPlayer[];
  state: State;
  online: Set<string>;
  onWishlist: (w: string[]) => void;
  refetch: () => void;
}) {
  const { league, settings, teams, isCommissioner, state, online } = props;
  const { pending, call } = useAction();
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [when, setWhen] = useState(settings.draft.scheduledAt ? toLocalInput(settings.draft.scheduledAt) : "");
  const [mode, setMode] = useState(settings.draft.mode);
  const order = state.draft.draft_order;
  const orderValid = order.length === teams.length && teams.every((t) => order.includes(t.id));
  const byId = new Map(teams.map((t) => [t.id, t]));

  return (
    <main className="mx-auto max-w-2xl px-3 pb-16 pt-4">
      <header className="mb-4 flex items-center justify-between">
        <div>
          <p className="text-xs uppercase tracking-wider text-mute">{league.name}</p>
          <h1 className="text-xl font-semibold">Лобби драфта</h1>
        </div>
        <LinkButton href="/more" size="sm">
          Ещё
        </LinkButton>
      </header>

      <Card>
        <p className="text-sm text-mute">Начало драфта</p>
        <p className="text-lg font-medium">{settings.draft.scheduledAt ? formatLeagueTime(settings.draft.scheduledAt, league.tz) : "Время не назначено"}</p>
        <p className="mt-1 text-sm text-mute">
          {settings.draft.mode === "live" ? `Живой драфт: ${settings.draft.liveSeconds / 60} мин на ход` : `Медленный драфт: ${settings.draft.slowSeconds / 3600} ч на ход, ночью таймер стоит`} ·{" "}
          {squadSize(settings)} раундов, змейка
        </p>
        {isCommissioner && (
          <form
            className="mt-3 flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              call(() => scheduleDraft({ scheduledAt: when ? new Date(when).toISOString() : null, mode }));
            }}
          >
            <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className="rounded-xl bg-surface-2 px-3 py-2 text-sm ring-1 ring-line" />
            <select value={mode} onChange={(e) => setMode(e.target.value as "live" | "slow")} className="rounded-xl bg-surface-2 px-3 py-2 text-sm ring-1 ring-line">
              <option value="live">Живой</option>
              <option value="slow">Медленный</option>
            </select>
            <Button size="sm" variant="secondary" disabled={pending}>
              Сохранить
            </Button>
          </form>
        )}
      </Card>

      <SectionTitle right={<span className="text-xs text-mute">{teams.length} из {league.maxTeams}</span>}>Участники</SectionTitle>
      <Card className="divide-y divide-line p-0">
        {(orderValid ? order.map((id) => byId.get(id)!) : teams).map((t, i) => (
          <div key={t.id} className="flex items-center gap-3 px-4 py-2.5">
            {orderValid && <span className="w-5 text-center font-mono text-mute">{i + 1}</span>}
            <Emblem emblem={t.emblem} color={t.color} />
            <span className="flex-1">{t.name}</span>
            <span className={`h-2 w-2 rounded-full ${online.has(t.id) ? "bg-pitch" : "bg-line"}`} title={online.has(t.id) ? "в сети" : "не в сети"} />
          </div>
        ))}
      </Card>
      {!orderValid && <p className="mt-2 px-1 text-sm text-mute">Порядок драфта определит жребий комиссара.</p>}

      {isCommissioner && (
        <Card className="mt-4 flex flex-col gap-3">
          <p className="text-sm font-medium">Управление</p>
          <div className="flex flex-wrap gap-2">
            {teams.length < league.maxTeams && (
              <Button
                variant="secondary"
                size="sm"
                disabled={pending}
                onClick={() =>
                  call(
                    () => createInvite(),
                    (d) => d && setInviteUrl(`${window.location.origin}/invite/${d.token}`),
                  )
                }
              >
                Пригласить друга
              </Button>
            )}
            <Button variant="secondary" size="sm" disabled={pending || teams.length < 2} onClick={() => call(() => drawDraftOrder()).then(props.refetch)}>
              {orderValid ? "Перетянуть жребий" : "Провести жребий"}
            </Button>
            <Button size="sm" disabled={pending || !orderValid || teams.length < 4} onClick={() => call(() => startDraft()).then(props.refetch)}>
              Начать драфт
            </Button>
          </div>
          {teams.length < 4 && <p className="text-xs text-mute">Для старта нужно минимум 4 команды.</p>}
          {inviteUrl && (
            <div className="rounded-xl bg-surface-2 p-3 text-sm">
              <p className="mb-1 text-mute">Одноразовая ссылка (действует 7 дней):</p>
              <div className="flex gap-2">
                <input readOnly value={inviteUrl} className="min-w-0 flex-1 rounded-lg bg-bg px-2 py-1.5 font-mono text-xs" onFocus={(e) => e.target.select()} />
                <Button size="sm" variant="secondary" onClick={() => navigator.clipboard?.writeText(inviteUrl)}>
                  Копировать
                </Button>
              </div>
            </div>
          )}
          {!props.pool.length && (
            <p className="text-sm text-gold">
              Пул игроков пуст. Загрузите клубы и игроков в <Link href="/admin" className="underline">админке</Link>.
            </p>
          )}
        </Card>
      )}

      <SectionTitle>Мой список пожеланий</SectionTitle>
      <p className="mb-2 px-1 text-sm text-mute">Кого хочу взять — по порядку. Если не успеете сделать ход, система возьмёт первого доступного из списка.</p>
      <WishlistEditor pool={props.pool} wishlist={state.wishlist} onChange={props.onWishlist} />
      <PlayerBrowser
        pool={props.pool}
        takenBy={new Map()}
        wishlist={state.wishlist}
        onToggleWish={(id) => {
          const next = state.wishlist.includes(id) ? state.wishlist.filter((x) => x !== id) : [...state.wishlist, id];
          props.onWishlist(next);
          saveWishlist(next);
        }}
      />
    </main>
  );
}

function toLocalInput(iso: string) {
  const d = new Date(iso);
  const pad = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ───────────────────────── Список пожеланий ─────────────────────────

function WishlistEditor({ pool, wishlist, onChange, takenBy }: { pool: PoolPlayer[]; wishlist: string[]; onChange: (w: string[]) => void; takenBy?: Map<string, string> }) {
  const byId = useMemo(() => new Map(pool.map((p) => [p.id, p])), [pool]);
  const list = wishlist.map((id) => byId.get(id)).filter(Boolean) as PoolPlayer[];
  const update = (next: string[]) => {
    onChange(next);
    saveWishlist(next);
  };
  const move = (i: number, d: number) => {
    const next = [...wishlist];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    update(next);
  };
  if (!list.length) return <p className="mb-3 rounded-xl border border-dashed border-line px-4 py-4 text-center text-sm text-mute">Отмечайте игроков звёздочкой ☆ в списке ниже</p>;
  return (
    <Card className="mb-3 divide-y divide-line p-0">
      {list.map((p, i) => (
        <div key={p.id} className={`flex items-center gap-2 px-3 py-2 ${takenBy?.has(p.id) ? "opacity-40" : ""}`}>
          <span className="w-5 text-center font-mono text-xs text-mute">{i + 1}</span>
          <Pos p={p.pos} />
          <span className="min-w-0 flex-1 truncate">{p.name}</span>
          <span className="text-xs text-mute">{p.club}</span>
          <button className="px-1.5 text-mute" onClick={() => move(i, -1)} aria-label="Выше">
            ↑
          </button>
          <button className="px-1.5 text-mute" onClick={() => move(i, 1)} aria-label="Ниже">
            ↓
          </button>
          <button className="px-1.5 text-danger" onClick={() => update(wishlist.filter((x) => x !== p.id))} aria-label="Убрать">
            ✕
          </button>
        </div>
      ))}
    </Card>
  );
}

// ───────────────────────── Поиск игроков ─────────────────────────

function PlayerBrowser({
  pool,
  takenBy,
  wishlist,
  onToggleWish,
  action,
}: {
  pool: PoolPlayer[];
  takenBy: Map<string, string>;
  wishlist: string[];
  onToggleWish: (id: string) => void;
  action?: (p: PoolPlayer) => React.ReactNode;
}) {
  const [q, setQ] = useState("");
  const [pos, setPos] = useState<Position | "">("");
  const [comp, setComp] = useState("");
  const [club, setClub] = useState("");
  const [showTaken, setShowTaken] = useState(false);
  const [limit, setLimit] = useState(60);
  const clubs = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of pool) if (!comp || p.comp === comp) m.set(p.clubId, p.clubName);
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [pool, comp]);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return pool.filter(
      (p) =>
        (showTaken || !takenBy.has(p.id)) &&
        (!pos || p.pos === pos) &&
        (!comp || p.comp === comp) &&
        (!club || p.clubId === club) &&
        (!needle || p.name.toLowerCase().includes(needle) || p.clubName.toLowerCase().includes(needle)),
    );
  }, [pool, q, pos, comp, club, showTaken, takenBy]);

  return (
    <div>
      <div className="sticky top-0 z-10 -mx-3 mb-2 flex flex-col gap-2 bg-bg/95 px-3 py-2 backdrop-blur">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Поиск игрока или клуба"
          className="w-full rounded-xl bg-surface px-3 py-2.5 ring-1 ring-line focus:outline-none focus:ring-pitch"
        />
        <div className="flex gap-1.5 overflow-x-auto text-sm">
          {(["", ...POSITIONS] as const).map((p) => (
            <button key={p || "all"} onClick={() => setPos(p)} className={`shrink-0 rounded-lg px-2.5 py-1 ${pos === p ? "bg-pitch text-black" : "bg-surface ring-1 ring-line"}`}>
              {p ? POSITION_LABEL[p] : "Все"}
            </button>
          ))}
          <select
            value={comp}
            onChange={(e) => {
              setComp(e.target.value);
              setClub("");
            }}
            className="shrink-0 rounded-lg bg-surface px-2 py-1 ring-1 ring-line"
          >
            <option value="">Все лиги</option>
            {COMPETITIONS.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
          <select value={club} onChange={(e) => setClub(e.target.value)} className="max-w-40 shrink-0 rounded-lg bg-surface px-2 py-1 ring-1 ring-line">
            <option value="">Все клубы</option>
            {clubs.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          {takenBy.size > 0 && (
            <label className="flex shrink-0 items-center gap-1 px-1 text-mute">
              <input type="checkbox" checked={showTaken} onChange={(e) => setShowTaken(e.target.checked)} /> занятые
            </label>
          )}
        </div>
      </div>
      <Card className="divide-y divide-line p-0">
        {list.slice(0, limit).map((p) => (
          <div key={p.id} className={`flex items-center gap-2 px-3 py-2 ${takenBy.has(p.id) ? "opacity-40" : ""}`}>
            <button onClick={() => onToggleWish(p.id)} className={`text-lg ${wishlist.includes(p.id) ? "text-gold" : "text-line"}`} aria-label="В список пожеланий">
              {wishlist.includes(p.id) ? "★" : "☆"}
            </button>
            <Pos p={p.pos} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 truncate">
                <span className="truncate">{p.name}</span>
                <StatusTag status={p.status} />
              </div>
              <div className="truncate text-xs text-mute">
                {p.clubName} · {COMP_NAME[p.comp] ?? p.comp}
              </div>
            </div>
            <span className="w-9 shrink-0 text-right font-mono text-xs text-mute">#{p.rank < 9999 ? p.rank : "—"}</span>
            {action?.(p)}
          </div>
        ))}
        {!list.length && <p className="px-4 py-6 text-center text-sm text-mute">Никого не нашли</p>}
      </Card>
      {list.length > limit && (
        <button onClick={() => setLimit((l) => l + 100)} className="mt-2 w-full rounded-xl py-2 text-sm text-mute">
          Показать ещё ({list.length - limit})
        </button>
      )}
    </div>
  );
}

// ───────────────────────── Драфт-комната ─────────────────────────

function Room(props: {
  league: { id: string; name: string; tz: string };
  settings: LeagueSettings;
  teams: TeamLite[];
  teamById: Map<string, TeamLite>;
  myTeamId: string;
  isCommissioner: boolean;
  pool: PoolPlayer[];
  byId: Map<string, PoolPlayer>;
  state: State;
  takenBy: Map<string, string>;
  myRoster: PoolPlayer[];
  onClock: string | null;
  myTurn: boolean;
  remaining: number;
  connected: boolean;
  online: Set<string>;
  refetch: () => void;
  setWishlist: (w: string[]) => void;
}) {
  const { settings, teamById, myTeamId, state, takenBy, myRoster, onClock, myTurn, remaining, byId } = props;
  const { draft, picks } = state;
  const [tab, setTab] = useState<"players" | "squad" | "board" | "feed" | "wish">("players");
  const { pending, call } = useAction();
  const clock = onClock ? teamById.get(onClock) : null;
  const round = Math.ceil(draft.current_pick / Math.max(1, draft.draft_order.length));
  const rosterForRules = myRoster.map((p) => ({ id: p.id, position: p.pos, clubId: p.clubId }));
  const counts = positionCounts(rosterForRules);
  const urgent = remaining < 30_000;

  const pick = (p: PoolPlayer) => call(() => pickPlayer(p.id, draft.current_pick)).then(() => props.refetch());

  return (
    <main className="mx-auto max-w-2xl px-3 pb-10">
      <header className={`sticky top-0 z-20 -mx-3 mb-3 border-b border-line bg-bg/95 px-3 py-3 backdrop-blur ${myTurn ? "bg-pitch-deep/40" : ""}`}>
        <div className="flex items-center gap-3">
          {clock && <Emblem emblem={clock.emblem} color={clock.color} size={40} />}
          <div className="min-w-0 flex-1">
            <p className="text-xs text-mute">
              Пик {draft.current_pick} из {draft.total_picks} · раунд {round}
              {!props.connected && <span className="ml-2 text-gold">переподключение…</span>}
            </p>
            <p className="truncate font-semibold">{draft.status === "paused" ? "Пауза" : myTurn ? "Ваш ход!" : clock?.name}</p>
          </div>
          <div className={`rounded-xl px-3 py-1.5 font-mono text-2xl tabular ${draft.status === "paused" ? "text-mute" : urgent ? "text-danger" : "text-ink"} ${myTurn ? "my-turn" : ""}`}>
            {draft.status === "paused" ? "⏸" : fmtTimer(remaining)}
          </div>
        </div>
        {props.isCommissioner && (
          <div className="mt-2 flex gap-2">
            {draft.status === "live" ? (
              <Button size="sm" variant="secondary" disabled={pending} onClick={() => call(() => pauseDraft()).then(props.refetch)}>
                Пауза
              </Button>
            ) : (
              <Button size="sm" variant="secondary" disabled={pending} onClick={() => call(() => resumeDraft()).then(props.refetch)}>
                Продолжить
              </Button>
            )}
            <Button
              size="sm"
              variant="danger"
              disabled={pending || !picks.length}
              onClick={() => confirm("Отменить последний пик?") && call(() => undoPick()).then(props.refetch)}
            >
              Отменить последний пик
            </Button>
          </div>
        )}
      </header>

      <nav className="mb-3 flex gap-1 overflow-x-auto rounded-xl bg-surface p-1 text-sm ring-1 ring-line">
        {(
          [
            ["players", "Игроки"],
            ["squad", `Мой состав ${myRoster.length}/${squadSize(settings)}`],
            ["board", "Сетка"],
            ["feed", "Лента"],
            ["wish", `Пожелания ${state.wishlist.filter((id) => !takenBy.has(id)).length}`],
          ] as const
        ).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={`whitespace-nowrap rounded-lg px-3 py-1.5 ${tab === k ? "bg-surface-2 ring-1 ring-line" : "text-mute"}`}>
            {label}
          </button>
        ))}
      </nav>

      {tab === "players" && (
        <PlayerBrowser
          pool={props.pool}
          takenBy={takenBy}
          wishlist={state.wishlist}
          onToggleWish={(id) => {
            const next = state.wishlist.includes(id) ? state.wishlist.filter((x) => x !== id) : [...state.wishlist, id];
            props.setWishlist(next);
            saveWishlist(next);
          }}
          action={(p) => {
            if (takenBy.has(p.id)) return <span className="w-[76px] shrink-0 truncate text-right text-xs text-mute">{teamById.get(takenBy.get(p.id)!)?.name}</span>;
            const reason = addBlockReason(rosterForRules, { id: p.id, position: p.pos, clubId: p.clubId }, settings);
            const disabled = !myTurn || draft.status !== "live" || !!reason || pending;
            return (
              <div className="flex w-[76px] shrink-0 flex-col items-end">
                <Button size="sm" className="!px-2.5" disabled={disabled} onClick={() => pick(p)} title={reason ?? undefined}>
                  Выбрать
                </Button>
                {reason && myTurn && <span className="mt-0.5 text-right text-[10px] leading-tight text-gold">{reason}</span>}
              </div>
            );
          }}
        />
      )}

      {tab === "squad" && (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-4 gap-2">
            {POSITIONS.map((p) => (
              <Card key={p} className="p-3 text-center">
                <Pos p={p} />
                <p className={`mt-1 font-mono text-lg ${counts[p] >= settings.squad[p] ? "text-pitch" : ""}`}>
                  {counts[p]}/{settings.squad[p]}
                </p>
              </Card>
            ))}
          </div>
          <Card className="divide-y divide-line p-0">
            {myRoster.map((p) => (
              <div key={p.id} className="flex items-center gap-2 px-3 py-2">
                <Pos p={p.pos} />
                <span className="flex-1">{p.name}</span>
                <span className="text-xs text-mute">{p.clubName}</span>
              </div>
            ))}
            {!myRoster.length && <p className="px-4 py-6 text-center text-sm text-mute">Пока никого</p>}
          </Card>
          <p className="px-1 text-xs text-mute">Не больше {settings.clubLimit} игроков из одного клуба.</p>
        </div>
      )}

      {tab === "board" && <Board draft={draft} picks={picks} teams={props.teams} teamById={teamById} byId={byId} myTeamId={myTeamId} rounds={squadSize(settings)} />}

      {tab === "feed" && (
        <Card className="divide-y divide-line p-0">
          {[...picks].reverse().slice(0, 50).map((pk) => {
            const p = byId.get(pk.player_id);
            const t = teamById.get(pk.team_id);
            return (
              <div key={pk.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <span className="w-8 font-mono text-xs text-mute">{pk.pick_no}</span>
                {t && <Emblem emblem={t.emblem} color={t.color} size={22} />}
                {p && <Pos p={p.pos} />}
                <span className="flex-1 truncate">{p?.name}</span>
                {pk.is_auto && <span className="rounded bg-line px-1.5 text-[10px] text-mute">авто</span>}
              </div>
            );
          })}
          {!picks.length && <p className="px-4 py-6 text-center text-sm text-mute">Выборов ещё не было</p>}
        </Card>
      )}

      {tab === "wish" && <WishlistEditor pool={props.pool} wishlist={state.wishlist} takenBy={takenBy} onChange={props.setWishlist} />}
    </main>
  );
}

function Board({
  draft,
  picks,
  teams,
  teamById,
  byId,
  myTeamId,
  rounds,
}: {
  draft: Draft;
  picks: DraftPick[];
  teams: TeamLite[];
  teamById: Map<string, TeamLite>;
  byId: Map<string, PoolPlayer>;
  myTeamId: string;
  rounds: number;
}) {
  const order = draft.draft_order.length ? draft.draft_order : teams.map((t) => t.id);
  const n = order.length;
  const byPick = new Map(picks.map((p) => [p.pick_no, p]));
  return (
    <div className="-mx-3 overflow-x-auto px-3">
      <table className="w-max border-separate border-spacing-1 text-xs">
        <thead>
          <tr>
            <th className="w-6" />
            {order.map((id) => {
              const t = teamById.get(id)!;
              return (
                <th key={id} className={`w-24 rounded-lg px-1 py-1 font-medium ${id === myTeamId ? "text-pitch" : "text-mute"}`}>
                  <div className="truncate">{t?.name}</div>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rounds }, (_, r) => (
            <tr key={r}>
              <td className="text-center font-mono text-mute">{r + 1}</td>
              {order.map((teamId, col) => {
                // столбец — команда; номер пика зависит от направления раунда
                const idxInRound = r % 2 === 0 ? col : n - 1 - col;
                const pickNo = r * n + idxInRound + 1;
                const pk = byPick.get(pickNo);
                const p = pk ? byId.get(pk.player_id) : null;
                const current = pickNo === draft.current_pick && draft.status !== "completed";
                return (
                  <td key={teamId} className={`h-12 w-24 rounded-lg px-1.5 py-1 align-top ${current ? "ring-2 ring-pitch" : ""} ${p ? "bg-surface-2" : "bg-surface"}`}>
                    {p ? (
                      <>
                        <div className="truncate font-medium">{p.name.split(" ").slice(-1)[0]}</div>
                        <div className="text-[10px] text-mute">
                          {POSITION_LABEL[p.pos]} · {p.club}
                        </div>
                      </>
                    ) : (
                      <div className="font-mono text-[10px] text-line">{pickNo}</div>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Completed({ teams, picks, byId, myTeamId }: { teams: TeamLite[]; picks: DraftPick[]; byId: Map<string, PoolPlayer>; myTeamId: string }) {
  return (
    <main className="mx-auto max-w-2xl px-3 py-6">
      <h1 className="text-2xl font-semibold">Драфт завершён 🎉</h1>
      <p className="mb-4 mt-1 text-mute">Календарь сезона сформирован. Выставьте состав на первый тур.</p>
      <div className="mb-6 flex gap-2">
        <LinkButton href="/team" variant="primary">
          Выставить состав
        </LinkButton>
        <LinkButton href="/league">Календарь</LinkButton>
      </div>
      {teams.map((t) => (
        <div key={t.id} className="mb-4">
          <SectionTitle>
            <span className={t.id === myTeamId ? "text-pitch" : ""}>{t.name}</span>
          </SectionTitle>
          <Card className="flex flex-wrap gap-1.5 p-3">
            {picks
              .filter((p) => p.team_id === t.id)
              .map((pk) => {
                const p = byId.get(pk.player_id);
                return p ? (
                  <span key={pk.id} className="flex items-center gap-1 rounded-lg bg-surface-2 px-2 py-1 text-xs">
                    <Pos p={p.pos} /> {p.name}
                  </span>
                ) : null;
              })}
          </Card>
        </div>
      ))}
    </main>
  );
}
