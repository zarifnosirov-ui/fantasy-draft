import { requireContext } from "@/lib/context";
import { BottomNav } from "@/components/bottom-nav";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const ctx = await requireContext();
  const inDraft = ctx.league.status === "setup" || ctx.league.status === "draft";
  return (
    <>
      {inDraft && (
        <a href="/draft" className="block bg-pitch-deep px-4 py-2 text-center text-sm">
          {ctx.league.status === "draft" ? "Идёт драфт — вернуться в драфт-комнату →" : "Сезон ещё не начался — в лобби драфта →"}
        </a>
      )}
      {children}
      {!inDraft && <BottomNav />}
    </>
  );
}
