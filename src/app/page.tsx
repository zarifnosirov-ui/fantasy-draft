import { redirect } from "next/navigation";
import { getContext, getLeague, getSessionUser } from "@/lib/context";

export default async function Home() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const league = await getLeague();
  if (!league) redirect("/setup");
  const ctx = await getContext();
  if (!ctx) redirect("/no-access");
  if (league.status === "setup" || league.status === "draft") redirect("/draft");
  redirect("/tour");
}
