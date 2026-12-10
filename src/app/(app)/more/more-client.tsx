"use client";
import { setGuestAccess, voteSettings } from "@/app/actions/league";
import { useAction } from "@/components/toast";
import { Button, Card } from "@/components/ui";

export function SettingsVote({ id, summary, approved, total, mine }: { id: string; summary: string; approved: number; total: number; mine: boolean | null }) {
  const { pending, call } = useAction();
  return (
    <Card className="mb-3">
      <p className="text-sm">{summary}</p>
      <p className="mt-1 text-xs text-mute">
        Подтвердили {approved} из {total}. Применится, когда подтвердят все.
      </p>
      {mine === null && (
        <div className="mt-2 flex gap-2">
          <Button size="sm" disabled={pending} onClick={() => call(() => voteSettings(id, true))}>
            Подтверждаю
          </Button>
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => call(() => voteSettings(id, false))}>
            Против
          </Button>
        </div>
      )}
    </Card>
  );
}

export function GuestToggle({ enabled, url }: { enabled: boolean; url: string }) {
  const { pending, call } = useAction();
  return (
    <Card className="text-sm">
      <label className="flex items-center justify-between">
        <span>Таблица и результаты по ссылке без входа</span>
        <input type="checkbox" checked={enabled} disabled={pending} onChange={(e) => call(() => setGuestAccess(e.target.checked))} className="h-5 w-5 accent-[#3ddc84]" />
      </label>
      {enabled && <input readOnly value={url} onFocus={(e) => e.target.select()} className="mt-2 w-full rounded-lg bg-surface-2 px-2 py-1.5 font-mono text-xs" />}
    </Card>
  );
}
