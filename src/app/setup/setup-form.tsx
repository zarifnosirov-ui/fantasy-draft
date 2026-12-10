"use client";
import { useState } from "react";
import { createLeague } from "@/app/actions/league";
import { useAction } from "@/components/toast";
import { TeamFields, useTeamValue } from "@/components/team-form";
import { Button, Card } from "@/components/ui";

export function SetupForm() {
  const [leagueName, setLeagueName] = useState("Топ-5 Европы");
  const [maxTeams, setMaxTeams] = useState(6);
  const [tz, setTz] = useState("Asia/Dushanbe");
  const [team, setTeam] = useTeamValue();
  const { pending, call } = useAction();
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        call(() => createLeague({ leagueName, maxTeams, timezone: tz, teamName: team.name, emblem: team.emblem, color: team.color }));
      }}
    >
      <Card className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-mute">Название лиги</span>
          <input value={leagueName} onChange={(e) => setLeagueName(e.target.value)} required className="rounded-xl bg-surface-2 px-3 py-2.5 ring-1 ring-line" />
        </label>
        <div>
          <span className="text-sm text-mute">Число команд</span>
          <div className="mt-1.5 grid grid-cols-3 gap-2">
            {[4, 5, 6].map((n) => (
              <button type="button" key={n} onClick={() => setMaxTeams(n)} className={`rounded-xl py-2 ${maxTeams === n ? "bg-pitch text-black" : "bg-surface-2 ring-1 ring-line"}`}>
                {n}
              </button>
            ))}
          </div>
          {maxTeams === 5 && <p className="mt-1.5 text-xs text-mute">При 5 командах одна команда в каждом туре играет против медианы тура.</p>}
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-mute">Часовой пояс</span>
          <input value={tz} onChange={(e) => setTz(e.target.value)} className="rounded-xl bg-surface-2 px-3 py-2.5 ring-1 ring-line" />
        </label>
      </Card>
      <Card>
        <TeamFields value={team} onChange={setTeam} />
      </Card>
      <Button disabled={pending}>{pending ? "Создаём…" : "Создать лигу"}</Button>
    </form>
  );
}
