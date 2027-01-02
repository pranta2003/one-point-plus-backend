import axios from "axios";

const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export function isTurnstileEnabled(): boolean {
  return Boolean(
    process.env.TURNSTILE_SECRET_KEY &&
      process.env.TURNSTILE_SECRET_KEY.trim().length > 0
  );
}

export async function verifyTurnstileToken(
  token: string | undefined | null,
  ip?: string
): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return true;

  const cleanToken = typeof token === "string" ? token.trim() : "";
  if (!cleanToken) return false;

  try {
    const params = new URLSearchParams();
    params.append("secret", secret);
    params.append("response", cleanToken);
    if (ip && ip !== "unknown") {
      params.append("remoteip", ip);
    }
    const response = await axios.post(TURNSTILE_VERIFY_URL, params.toString(), {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      timeout: 5000,
    });
    return Boolean(response.data?.success);
  } catch (err) {
    console.error(
      "Turnstile verification request failed:",
      err instanceof Error ? err.message : err
    );
    return false;
  }
}
