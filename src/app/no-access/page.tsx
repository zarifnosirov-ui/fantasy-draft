import { Card } from "@/components/ui";

export default function NoAccess() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 px-4">
      <Card>
        <h1 className="mb-2 text-lg font-semibold">Вы не в лиге</h1>
        <p className="text-sm text-mute">В лигу можно попасть только по ссылке-приглашению от комиссара. Попросите у него ссылку.</p>
        <form action="/auth/signout" method="post" className="mt-4">
          <button className="text-sm text-mute underline">Выйти</button>
        </form>
      </Card>
    </main>
  );
}
