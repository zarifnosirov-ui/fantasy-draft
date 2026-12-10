import { redirect } from "next/navigation";
import { admin } from "@/lib/supabase/admin";
import { getContext, getSessionUser } from "@/lib/context";
import { Card } from "@/components/ui";
import { JoinForm } from "./join-form";

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  if (!(await getSessionUser())) redirect(`/login?next=${encodeURIComponent(`/invite/${token}`)}`);
  if (await getContext()) redirect("/");
  const { data: invite } = await admin().from("invites").select("*, league:leagues(name, status, max_teams)").eq("token", token).maybeSingle();
  const bad = !invite
    ? "Приглашение не найдено"
    : invite.used_by
      ? "Приглашение уже использовано"
      : new Date(invite.expires_at) < new Date()
        ? "Срок приглашения истёк"
        : invite.league?.status !== "setup"
          ? "Драфт уже начался — присоединиться нельзя"
          : null;
  return (
    <main className="mx-auto max-w-md px-4 py-8">
      {bad ? (
        <Card>
          <p>{bad}</p>
          <p className="mt-2 text-sm text-mute">Попросите у комиссара новую ссылку.</p>
        </Card>
      ) : (
        <>
          <h1 className="text-2xl font-semibold">Вас пригласили в «{invite!.league?.name}»</h1>
          <p className="mb-6 mt-1 text-sm text-mute">Придумайте название и эмблему — их можно поменять в любое время.</p>
          <JoinForm token={token} />
        </>
      )}
    </main>
  );
}
