import { cookies } from "next/headers";
import { NextResponse } from "next/server";

const DEMO_COOKIE = "speech2emr_demo";

export async function POST() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(DEMO_COOKIE, "1", {
    path: "/",
    maxAge: 60 * 60 * 24,
    httpOnly: true,
    sameSite: "lax",
  });
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.delete(DEMO_COOKIE);
  return response;
}

export async function GET() {
  const cookieStore = await cookies();
  return NextResponse.json({ demo: cookieStore.get(DEMO_COOKIE)?.value === "1" });
}
