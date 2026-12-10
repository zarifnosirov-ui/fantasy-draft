"use client";
import { useState } from "react";
import { importRanks, processWaiversNow, publishNow, recalcGameweek, runJobsNow, shiftGameweeks, syncPoolNow, transferPlayer } from "@/app/actions/admin";
import { proposeSettings, removeManager, setTelegramChat, updateSettings } from "@/app/actions/league";
import type { LeagueSettings } from "@/lib/domain/settings";
import { useAction } from "@/components/toast";
import { Button, Card } from "@/components/ui";

export function JobsPanel() {
  const { pending, call } = useAction();
  const [out, setOut] = useState<string | null>(null);
  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={pending} onClick={() => call(() => syncPoolNow(), (d) => setOut(JSON.stringify(d)))}>
          Загрузить клубы, игроков и расписание
        </Button>
        <Button size="sm" variant="secondary" disabled={pending} onClick={() => call(() => runJobsNow(), (d) => setOut(JSON.stringify(d)))}>
          Запустить задачи сейчас
        </Button>
        <Button size="sm" variant="secondary" disabled={pending} onClick={() => call(() => processWaiversNow())}>
          Разобрать заявки
        </Button>
      </div>
      {pending && <p className="mt-2 text-xs text-mute">Выполняется…</p>}
      {out && <pre className="mt-2 overflow-x-auto rounded-lg bg-bg p-2 text-[11px] text-mute">{out}</pre>}
      <p className="mt-2 text-xs text-mute">Составы 96 клубов загружаются по 45–50 за запуск, чтобы уложиться в бесплатный лимит API: нажмите ещё раз завтра или дождитесь крона.</p>
    </div>
  );
}

export function GameweekActions({ id, number, status, future }: { id: string; number: number; status: string; future: boolean }) {
  const { pending, call } = useAction();
  return (
    <span className="flex gap-1">
      {status !== "open" && (
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => call(() => recalcGameweek(id))}>
          Пересчитать
        </Button>
      )}
      {status === "live" && (
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => confirm(`Опубликовать итоги ${number}-го тура сейчас?`) && call(() => publishNow(id))}>
          Опубликовать
        </Button>
      )}
      {future && (
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => confirm(`Сдвинуть тур ${number} и все следующие на 7 дней?`) && call(() => shiftGameweeks(number, 7))}>
          +7 дней
        </Button>
      )}
    </span>
  );
}

export function TransferForm({ players, teams }: { players: { id: string; label: string }[]; teams: { id: string; name: string }[] }) {
  const [label, setLabel] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const { pending, call } = useAction();
  const player = players.find((p) => p.label === label);
  return (
    <form
      className="flex flex-col gap-2 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (player) call(() => transferPlayer(player.id, to || null, reason), () => setLabel(""));
      }}
    >
      <p className="text-mute">Перевести игрока в другую команду или в свободные агенты. Структуру составов проверьте сами — составы туров поправятся автоматически.</p>
      <input list="all-players" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Игрок" className="rounded-lg bg-surface-2 px-2 py-2 ring-1 ring-line" />
      <datalist id="all-players">
        {players.map((p) => (
          <option key={p.id} value={p.label} />
        ))}
      </datalist>
      <select value={to} onChange={(e) => setTo(e.target.value)} className="rounded-lg bg-surface-2 px-2 py-2 ring-1 ring-line">
        <option value="">→ Свободные агенты</option>
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            → {t.name}
          </option>
        ))}
      </select>
      <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Причина" className="rounded-lg bg-surface-2 px-2 py-2 ring-1 ring-line" />
      <Button size="sm" disabled={pending || !player}>
        Перевести
      </Button>
    </form>
  );
}

export function RemoveManager({ teamId, name }: { teamId: string; name: string }) {
  const { pending, call } = useAction();
  return (
    <button className="text-xs text-danger" disabled={pending} onClick={() => confirm(`Исключить менеджера команды «${name}»?`) && call(() => removeManager(teamId))}>
      исключить
    </button>
  );
}

export function SettingsEditor({ settings, locked }: { settings: LeagueSettings; locked: boolean }) {
  const [text, setText] = useState(JSON.stringify(settings, null, 2));
  const [summary, setSummary] = useState("");
  const { pending, call } = useAction();
  let parsed: unknown = null;
  let parseError: string | null = null;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    parseError = (e as Error).message;
  }
  return (
    <Card>
      <p className="mb-2 text-xs text-mute">
        {locked
          ? "Драфт начался — настройки заблокированы. Изменение применится, когда его подтвердят все менеджеры."
          : "Все числа лиги: состав, схемы, лимит клуба, таблица очков, дедлайны, драфт. После старта драфта настройки блокируются."}
      </p>
      <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} rows={18} className="w-full rounded-lg bg-bg p-2 font-mono text-[11px] ring-1 ring-line" />
      {parseError && <p className="text-xs text-danger">{parseError}</p>}
      {locked && <input value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Что меняем (видят все менеджеры)" className="mt-2 w-full rounded-lg bg-surface-2 px-2 py-2 text-sm ring-1 ring-line" />}
      <div className="mt-2 flex gap-2">
        <Button size="sm" disabled={pending || !!parseError || (locked && !summary.trim())} onClick={() => call(() => (locked ? proposeSettings(parsed, summary) : updateSettings(parsed)))}>
          {locked ? "Предложить изменение" : "Сохранить"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setText(JSON.stringify(settings, null, 2))}>
          Сбросить
        </Button>
      </div>
    </Card>
  );
}

export function TelegramChat({ value }: { value: string }) {
  const [v, setV] = useState(value);
  const { pending, call } = useAction();
  return (
    <Card className="text-sm">
      <p className="mb-2 text-mute">ID общего чата лиги: добавьте бота в чат и укажите chat_id (например, -1001234567890). Туда бот пишет итоги туров и все сделки.</p>
      <div className="flex gap-2">
        <input value={v} onChange={(e) => setV(e.target.value)} className="min-w-0 flex-1 rounded-lg bg-surface-2 px-2 py-2 ring-1 ring-line" placeholder="chat_id" />
        <Button size="sm" disabled={pending} onClick={() => call(() => setTelegramChat(v))}>
          Сохранить
        </Button>
      </div>
    </Card>
  );
}

export function RanksImport() {
  const [text, setText] = useState("");
  const { pending, call } = useAction();
  return (
    <Card className="text-sm">
      <p className="mb-2 text-mute">
        По этому рейтингу сортируется пул игроков в драфте и работает автовыбор, если список пожеланий пуст. Формат: строки «external_id,место» (id игрока в API-Football). Во время сезона
        рейтинг пересчитывается по набранным очкам.
      </p>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} className="w-full rounded-lg bg-bg p-2 font-mono text-xs ring-1 ring-line" placeholder={"276,1\n1100,2"} />
      <Button size="sm" className="mt-2" disabled={pending || !text.trim()} onClick={() => call(() => importRanks(text))}>
        Загрузить
      </Button>
    </Card>
  );
}
