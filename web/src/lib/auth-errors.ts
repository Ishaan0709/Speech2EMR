/** Extract a human-readable message from Supabase / fetch auth errors */
export function formatAuthError(err: unknown): string {
  if (!err) return "Authentication failed";
  if (typeof err === "string") return err;

  if (err instanceof Error && err.message) return err.message;

  if (typeof err === "object" && err !== null) {
    const e = err as Record<string, unknown>;
    if (typeof e.message === "string" && e.message.trim()) return e.message;
    if (typeof e.msg === "string" && e.msg.trim()) return e.msg;
    if (typeof e.error_description === "string") return e.error_description;
    if (typeof e.code === "string") {
      const code = e.code;
      if (code === "user_already_exists") return "An account with this email already exists. Try signing in.";
      if (code === "email_address_invalid") return "Invalid email address.";
      if (code === "weak_password") return "Password is too weak. Use at least 6 characters.";
      return code.replace(/_/g, " ");
    }
    if (typeof e.status === "number") {
      return `Auth error (${e.status}). Check Supabase Auth settings and API keys.`;
    }
  }

  return "Authentication failed. Verify your email/password or try signing in if you already registered.";
}
