import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** Возврат по ссылке из письма (запасной вход по почте). */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  const n = request.nextUrl.searchParams.get("next") ?? "/";
  const next = n.startsWith("/") && !n.startsWith("//") ? n : "/";
  const supabase = await createClient();
  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash
      ? await supabase.auth.verifyOtp({ type: "email", token_hash: tokenHash })
      : { error: new Error("no code") };
  return NextResponse.redirect(new URL(error ? "/login?error=link" : next, request.url));
}
