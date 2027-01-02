const BD_MOBILE_REGEX = /^01[3-9]\d{8}$/;

/**
 * Normalizes a Bangladesh mobile number to canonical 11-digit Pathao-ready
 * format (`01XXXXXXXXX`) by stripping spaces, dashes, parentheses, and leading
 * `+88` / `88` country code prefixes.
 */
export function normalizeBdPhone(raw: string): string {
  const cleaned = raw.trim().replace(/[\s\-().]/g, "");
  if (cleaned.startsWith("+880")) {
    return cleaned.slice(3);
  }
  if (cleaned.startsWith("+88") && cleaned.length === 14 && cleaned[3] === "0") {
    return cleaned.slice(3);
  }
  if (cleaned.startsWith("880") && cleaned.length === 13) {
    return cleaned.slice(2);
  }
  if (cleaned.startsWith("00880") && cleaned.length === 15) {
    return cleaned.slice(4);
  }
  return cleaned;
}

export function isValidBdPhone(phone: string): boolean {
  return BD_MOBILE_REGEX.test(phone);
}
