import { initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

let app: ReturnType<typeof initializeApp> | null = null;
let disabled = true;

try {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    app = initializeApp({
      credential: cert(serviceAccount),
    });
    disabled = false;
  } else if (process.env.FIREBASE_PROJECT_ID) {
    app = initializeApp({
      projectId: process.env.FIREBASE_PROJECT_ID,
    });
    disabled = false;
  }
} catch {
  app = null;
  disabled = true;
}

export { app };
export { disabled as firebaseAdminDisabled };
export const firebaseAuth = app ? getAuth(app) : null;

export type FirebaseIdTokenVerificationResult =
  | { status: "ok"; decoded: { uid: string; email?: string; name?: string; picture?: string } }
  | { status: "not_configured" }
  | { status: "invalid" };

export async function verifyIdTokenIfConfigured(token: string): Promise<FirebaseIdTokenVerificationResult> {
  if (!app) {
    return { status: "not_configured" };
  }
  try {
    const decoded = await getAuth(app).verifyIdToken(token);
    return {
      status: "ok",
      decoded: {
        uid: decoded.uid,
        email: decoded.email ?? undefined,
        name: decoded.name ?? undefined,
        picture: decoded.picture ?? undefined,
      },
    };
  } catch {
    return { status: "invalid" };
  }
}
