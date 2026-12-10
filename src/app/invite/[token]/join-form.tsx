"use client";
import { acceptInvite } from "@/app/actions/league";
import { useAction } from "@/components/toast";
import { TeamFields, useTeamValue } from "@/components/team-form";
import { Button, Card } from "@/components/ui";

export function JoinForm({ token }: { token: string }) {
  const [team, setTeam] = useTeamValue();
  const { pending, call } = useAction();
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        call(() => acceptInvite(token, team));
      }}
    >
      <Card>
        <TeamFields value={team} onChange={setTeam} />
      </Card>
      <Button disabled={pending}>{pending ? "Вступаем…" : "Вступить в лигу"}</Button>
    </form>
  );
}
