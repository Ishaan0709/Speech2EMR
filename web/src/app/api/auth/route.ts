import { NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

const DEMO_CLINIC_ID = "00000000-0000-0000-0000-000000000001";

async function signUpViaApi(email: string, password: string, full_name: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

  const res = await fetch(`${url}/auth/v1/signup`, {
    method: "POST",
    headers: {
      apikey: key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email,
      password,
      data: { full_name: full_name || email.split("@")[0] },
    }),
  });

  const body = await res.json().catch(() => ({}));

  if (!res.ok) {
    const msg =
      body.msg ||
      body.error_description ||
      body.message ||
      body.error ||
      (body.error_code === "unexpected_failure"
        ? "Database error during signup. Run supabase/migrations/002_fix_auth_trigger.sql in Supabase SQL Editor."
        : null) ||
      `Signup failed (${res.status})`;
    return { error: String(msg), status: res.status };
  }

  return { data: body, status: res.status };
}

export async function POST(request: Request) {
  const { email, password, full_name } = await request.json();

  if (!email || !password) {
    return NextResponse.json({ error: "Email and password are required" }, { status: 400 });
  }

  if (password.length < 6) {
    return NextResponse.json({ error: "Password must be at least 6 characters" }, { status: 400 });
  }

  const apiResult = await signUpViaApi(email, password, full_name);
  if (apiResult.error) {
    return NextResponse.json({ error: apiResult.error, code: "signup_failed" }, { status: 400 });
  }

  const cookieStore = await cookies();
  let response = NextResponse.json({ ok: true });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
            response.cookies.set(name, value, options);
          });
        },
      },
    }
  );

  const signupBody = apiResult.data;
  const hasSession = signupBody?.access_token || signupBody?.session;

  if (signupBody?.user && !hasSession) {
    return NextResponse.json({
      ok: true,
      needsEmailConfirmation: true,
      message: "Account created! Check your email to confirm, then sign in.",
    });
  }

  if (hasSession) {
    const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (signInError) {
      return NextResponse.json({ error: signInError.message }, { status: 400 });
    }
    if (signInData.user) {
      await supabase
        .from("profiles")
        .update({ clinic_id: DEMO_CLINIC_ID })
        .eq("id", signInData.user.id);
    }
    return response;
  }

  return NextResponse.json({
    ok: true,
    needsEmailConfirmation: true,
    message: "Account created! Check your email to confirm, then sign in.",
  });
}

export async function PUT(request: Request) {
  const { email, password } = await request.json();

  if (!email || !password) {
    return NextResponse.json({ error: "Email and password are required" }, { status: 400 });
  }

  const cookieStore = await cookies();
  let response = NextResponse.json({ ok: true });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
            response.cookies.set(name, value, options);
          });
        },
      },
    }
  );

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    return NextResponse.json(
      { error: error.message || "Invalid email or password" },
      { status: 400 }
    );
  }

  if (data.user) {
    await supabase
      .from("profiles")
      .update({ clinic_id: DEMO_CLINIC_ID })
      .eq("id", data.user.id);
  }

  return response;
}
