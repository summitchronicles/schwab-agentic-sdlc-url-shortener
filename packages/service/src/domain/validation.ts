import { ValidationError } from "./types.js";

const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);
const MAX_URL_LENGTH = 2048;
const ALIAS_PATTERN = /^[a-zA-Z0-9_-]{3,32}$/;
const MAX_TTL_SECONDS = 60 * 60 * 24 * 365; // 1 year

/**
 * Rejects non-http(s) schemes (javascript:, data:, file:, etc). Without this,
 * the redirect endpoint becomes a stored open-redirect / XSS primitive: an
 * attacker shortens "javascript:..." or "data:text/html,..." and distributes
 * the short link, and our redirect happily hands the payload to a victim's browser.
 */
export function validateLongUrl(raw: unknown): string {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new ValidationError("url", "url is required and must be a non-empty string");
  }
  if (raw.length > MAX_URL_LENGTH) {
    throw new ValidationError("url", `url must be at most ${MAX_URL_LENGTH} characters`);
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ValidationError("url", "url must be a valid absolute URL");
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new ValidationError("url", `protocol "${parsed.protocol}" is not allowed; use http or https`);
  }
  return parsed.toString();
}

export function validateCustomAlias(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string" || !ALIAS_PATTERN.test(raw)) {
    throw new ValidationError("customAlias", "customAlias must be 3-32 characters: letters, digits, hyphen, underscore");
  }
  return raw;
}

export function validateTtlSeconds(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    throw new ValidationError("ttlSeconds", "ttlSeconds must be a positive number");
  }
  if (raw > MAX_TTL_SECONDS) {
    throw new ValidationError("ttlSeconds", `ttlSeconds must be at most ${MAX_TTL_SECONDS} (1 year)`);
  }
  return raw;
}
