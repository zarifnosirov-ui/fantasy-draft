"use client";
import { useState } from "react";
import { updateMyTeam } from "@/app/actions/league";
import { useAction } from "@/components/toast";
import { TeamFields, type TeamValue } from "@/components/team-form";
import { Button, Card, Emblem } from "@/components/ui";

export function TeamProfile({ team }: { team: TeamValue }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(team);
  const { pending, call } = useAction();
  return (
    <Card className="mb-4">
      <div className="flex items-center gap-3">
        <Emblem emblem={team.emblem} color={team.color} size={40} />
        <span className="flex-1 font-medium">{team.name}</span>
        <Button size="sm" variant="ghost" onClick={() => setOpen(!open)}>
          {open ? "Закрыть" : "Изменить"}
        </Button>
      </div>
      {open && (
        <form
          className="mt-4 flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            call(() => updateMyTeam(value), () => setOpen(false));
          }}
        >
          <TeamFields value={value} onChange={setValue} />
          <Button disabled={pending}>Сохранить</Button>
        </form>
      )}
    </Card>
  );
}
