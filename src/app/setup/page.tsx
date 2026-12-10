import { redirect } from "next/navigation";
import { getLeague, getSessionUser } from "@/lib/context";
import { SetupForm } from "./setup-form";

export default async function SetupPage() {
  if (!(await getSessionUser())) redirect("/login?next=/setup");
  if (await getLeague()) redirect("/");
  return (
    <main className="mx-auto max-w-md px-4 py-8">
      <h1 className="text-2xl font-semibold">Новая лига</h1>
      <p className="mb-6 mt-1 text-sm text-mute">Вы станете комиссаром: пригласите друзей, настройте правила и запустите драфт.</p>
      <SetupForm />
    </main>
  );
}
