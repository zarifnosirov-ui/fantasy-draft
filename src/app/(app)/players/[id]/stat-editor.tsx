"use client";
import { useState } from "react";
import { editStat } from "@/app/actions/admin";
import { useAction } from "@/components/toast";
import { Button } from "@/components/ui";
import type { MatchStat } from "@/lib/domain/scoring";

const FIELDS: [keyof MatchStat, string, string][] = [
  ["minutes", "minutes", "Минуты"],
  ["goals", "goals", "Голы"],
  ["assists", "assists", "Передачи"],
  ["conceded", "conceded", "Пропущено"],
  ["saves", "saves", "Сейвы"],
  ["penaltySaved", "penalty_saved", "Пен. отбит"],
  ["penaltyMissed", "penalty_missed", "Пен. не забит"],
  ["yellow", "yellow", "ЖК"],
  ["red", "red", "КК"],
  ["ownGoals", "own_goals", "Автоголы"],
  ["rating", "rating", "Оценка"],
];

/** Ручная правка статистики комиссаром (ФТ-17). */
export function StatEditor({ playerId, fixtureId, stat }: { playerId: string; fixtureId: string; stat: MatchStat }) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS.map(([k, db]) => [db, stat[k] == null ? "" : String(stat[k])])));
  const [reason, setReason] = useState("");
  const { pending, call } = useAction();
  if (!open)
    return (
      <button onClick={() => setOpen(true)} className="mt-2 text-xs text-info">
        Править статистику
      </button>
    );
  return (
    <form
      className="mt-3 rounded-xl bg-surface-2 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        const changed: Record<string, number | null> = {};
        for (const [k, db] of FIELDS) {
          const before = stat[k] == null ? "" : String(stat[k]);
          if (values[db] !== before) changed[db] = values[db] === "" ? null : Number(values[db]);
        }
        call(() => editStat(playerId, fixtureId, changed, reason), () => setOpen(false));
      }}
    >
      <div className="grid grid-cols-3 gap-2">
        {FIELDS.map(([, db, label]) => (
          <label key={db} className="flex flex-col text-[11px] text-mute">
            {label}
            <input
              inputMode="decimal"
              value={values[db]}
              onChange={(e) => setValues((v) => ({ ...v, [db]: e.target.value }))}
              className="mt-0.5 rounded-lg bg-bg px-2 py-1 font-mono text-sm text-ink ring-1 ring-line"
            />
          </label>
        ))}
      </div>
      <input
        required
        placeholder="Причина правки (в журнал)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className="mt-2 w-full rounded-lg bg-bg px-2 py-1.5 text-sm ring-1 ring-line"
      />
      <div className="mt-2 flex gap-2">
        <Button size="sm" disabled={pending}>
          Сохранить и пересчитать
        </Button>
        <Button size="sm" type="button" variant="ghost" onClick={() => setOpen(false)}>
          Отмена
        </Button>
      </div>
    </form>
  );
}
