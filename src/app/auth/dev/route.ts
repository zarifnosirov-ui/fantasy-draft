import { NextResponse, type NextRequest } from "next/server";
import { admin } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/** Вход без Telegram для локальной разработки. Работает только с ALLOW_DEV_LOGIN=true вне production. */
export async function GET(request: NextRequest) {
  if (process.env.ALLOW_DEV_LOGIN !== "true" || process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "disabled" }, { status: 404 });
  }
  const name = (request.nextUrl.searchParams.get("name") ?? "dev").slice(0, 30);
  const n = request.nextUrl.searchParams.get("next") ?? "/";
  const email = `dev-${encodeURIComponent(name.toLowerCase()).replace(/%/g, "")}@dev.invalid`;
  const db = admin();
  await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { name } }).catch(() => null);
  const { data: link, error } = await db.auth.admin.generateLink({ type: "magiclink", email });
  if (error || !link.properties?.hashed_token) return NextResponse.json({ error: error?.message }, { status: 500 });
  const supabase = await createClient();
  await supabase.auth.verifyOtp({ type: "email", token_hash: link.properties.hashed_token });
  return NextResponse.redirect(new URL(n.startsWith("/") ? n : "/", request.url));
}
