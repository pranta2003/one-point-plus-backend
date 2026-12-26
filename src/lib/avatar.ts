export const MAX_AVATAR_BYTES = 200 * 1024; // 200 KB
const MAX_HTTPS_URL_LENGTH = 2048;

const DATA_URL_REGEX = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/;

export type AvatarValidationResult =
  | { ok: true; value: string | null }
  | { ok: false; statusCode: 400 | 413; code: string; message: string };

function hasValidMagicBytes(mime: string, buf: Buffer): boolean {
  if (mime === "image/jpeg") {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === "image/png") {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    );
  }
  if (mime === "image/webp") {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

/**
 * Validates an avatar_url value:
 * - `null` removes the avatar.
 * - `data:image/(webp|jpeg|png);base64,...` is decoded, size-capped at 200 KB,
 *   and checked against image magic bytes (JPEG, PNG, WebP).
 * - `https://...` URLs are validated with `URL` (rejecting http, javascript:,
 *   data:image/svg+xml, embedded credentials, or control characters).
 */
export function validateAvatarUrl(input: unknown): AvatarValidationResult {
  if (input === null) {
    return { ok: true, value: null };
  }

  if (typeof input !== "string") {
    return {
      ok: false,
      statusCode: 400,
      code: "INVALID_AVATAR",
      message: "avatar_url must be a string or null",
    };
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return {
      ok: false,
      statusCode: 400,
      code: "INVALID_AVATAR",
      message: "avatar_url cannot be empty; pass null to remove",
    };
  }

  if (trimmed.toLowerCase().startsWith("data:")) {
    const match = DATA_URL_REGEX.exec(trimmed);
    if (!match) {
      return {
        ok: false,
        statusCode: 400,
        code: "INVALID_AVATAR_FORMAT",
        message: "Only base64 data URLs for image/webp, image/jpeg, or image/png are allowed",
      };
    }

    const mime = match[1];
    const base64Data = match[2];

    // Quick upper-bound check before allocating full decoded buffer
    const estimatedBytes = Math.floor((base64Data.length * 3) / 4);
    if (estimatedBytes > MAX_AVATAR_BYTES + 3) {
      return {
        ok: false,
        statusCode: 413,
        code: "AVATAR_TOO_LARGE",
        message: "Avatar image must not exceed 200 KB",
      };
    }

    const buffer = Buffer.from(base64Data, "base64");
    if (buffer.length === 0) {
      return {
        ok: false,
        statusCode: 400,
        code: "INVALID_AVATAR_DATA",
        message: "Avatar image data is empty",
      };
    }

    if (buffer.length > MAX_AVATAR_BYTES) {
      return {
        ok: false,
        statusCode: 413,
        code: "AVATAR_TOO_LARGE",
        message: "Avatar image must not exceed 200 KB",
      };
    }

    if (!hasValidMagicBytes(mime, buffer)) {
      return {
        ok: false,
        statusCode: 400,
        code: "INVALID_IMAGE_MAGIC_BYTES",
        message: "Decoded image bytes do not match the declared image type",
      };
    }

    return { ok: true, value: `data:${mime};base64,${base64Data}` };
  }

  if (trimmed.length > MAX_HTTPS_URL_LENGTH) {
    return {
      ok: false,
      statusCode: 400,
      code: "INVALID_AVATAR_URL",
      message: "Avatar URL is too long",
    };
  }

  if (/[\s\u0000-\u001f\u007f<>]/.test(trimmed)) {
    return {
      ok: false,
      statusCode: 400,
      code: "INVALID_AVATAR_URL",
      message: "Avatar URL contains invalid characters",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      statusCode: 400,
      code: "INVALID_AVATAR_URL",
      message: "Avatar URL must be a valid https:// URL or supported image data URL",
    };
  }

  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return {
      ok: false,
      statusCode: 400,
      code: "INVALID_AVATAR_URL",
      message: "Only safe https:// avatar URLs are allowed",
    };
  }

  return { ok: true, value: parsed.toString() };
}
