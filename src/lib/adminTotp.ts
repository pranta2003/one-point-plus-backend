import crypto from "crypto";
import * as OTPAuth from "otpauth";
import QRCode from "qrcode";
import { getAdminJwtSecret } from "./adminAuth";

const TOTP_ISSUER = "One Point Plus Admin";
const TOTP_ALGORITHM = "SHA1";
const TOTP_DIGITS = 6;
const TOTP_PERIOD = 30;
const ENC_PREFIX = "enc:v1:";
const BACKUP_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function getEncryptionKey(): Buffer {
  const raw =
    process.env.ADMIN_2FA_ENCRYPTION_KEY?.trim() || `${getAdminJwtSecret()}:totp-aes-v1`;
  return crypto.createHash("sha256").update(raw).digest();
}

export function encryptTotpSecret(plainBase32: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plainBase32, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptTotpSecret(stored: string): string {
  if (!stored.startsWith(ENC_PREFIX)) {
    return stored;
  }
  const parts = stored.slice(ENC_PREFIX.length).split(":");
  if (parts.length !== 3) {
    throw new Error("Malformed encrypted TOTP secret");
  }
  const [ivHex, tagHex, cipherHex] = parts;
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivHex, "hex")
  );
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(cipherHex, "hex")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

function buildTotpInstance(label: string, base32Secret: string): OTPAuth.TOTP {
  return new OTPAuth.TOTP({
    issuer: TOTP_ISSUER,
    label,
    algorithm: TOTP_ALGORITHM,
    digits: TOTP_DIGITS,
    period: TOTP_PERIOD,
    secret: OTPAuth.Secret.fromBase32(base32Secret),
  });
}

export async function generateTotpSetup(accountLabel: string): Promise<{
  secret: string;
  encryptedSecret: string;
  otpauthUrl: string;
  qrCodeDataUrl: string;
}> {
  const secretObj = new OTPAuth.Secret({ size: 20 });
  const base32Secret = secretObj.base32;
  const totp = buildTotpInstance(accountLabel, base32Secret);
  const otpauthUrl = totp.toString();
  const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl, {
    width: 240,
    margin: 2,
    errorCorrectionLevel: "M",
  });

  return {
    secret: base32Secret,
    encryptedSecret: encryptTotpSecret(base32Secret),
    otpauthUrl,
    qrCodeDataUrl,
  };
}

export function verifyTotpCode(
  accountLabel: string,
  storedSecret: string,
  rawCode: string
): boolean {
  const normalized = rawCode.replace(/[\s-]/g, "");
  if (!/^\d{6}$/.test(normalized)) {
    return false;
  }
  try {
    const plainSecret = decryptTotpSecret(storedSecret);
    const totp = buildTotpInstance(accountLabel, plainSecret);
    const delta = totp.validate({ token: normalized, window: 1 });
    return delta !== null;
  } catch {
    return false;
  }
}

export function generateBackupCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = crypto.randomBytes(8);
    let raw = "";
    for (let j = 0; j < 8; j++) {
      raw += BACKUP_ALPHABET[bytes[j] % BACKUP_ALPHABET.length];
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4)}`);
  }
  return codes;
}

export function hashBackupCode(adminId: string, rawCode: string): string {
  const normalized = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return crypto
    .createHmac("sha256", `${getAdminJwtSecret()}:backup-v1`)
    .update(`${adminId}:${normalized}`)
    .digest("hex");
}

export function consumeBackupCode(
  adminId: string,
  storedHashes: string[],
  rawCode: string
): { matched: boolean; remainingHashes: string[] } {
  if (!storedHashes || storedHashes.length === 0) {
    return { matched: false, remainingHashes: [] };
  }
  const candidateHash = hashBackupCode(adminId, rawCode);
  const candidateBuf = Buffer.from(candidateHash, "hex");

  let matchedIndex = -1;
  for (let i = 0; i < storedHashes.length; i++) {
    const storedBuf = Buffer.from(storedHashes[i], "hex");
    if (
      storedBuf.length === candidateBuf.length &&
      crypto.timingSafeEqual(storedBuf, candidateBuf)
    ) {
      matchedIndex = i;
      break;
    }
  }

  if (matchedIndex === -1) {
    return { matched: false, remainingHashes: storedHashes };
  }

  const remainingHashes = storedHashes.filter((_, idx) => idx !== matchedIndex);
  return { matched: true, remainingHashes };
}
