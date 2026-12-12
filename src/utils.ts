const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE64_CHARS.length; i++) {
  BASE64_LOOKUP[BASE64_CHARS.charCodeAt(i)] = i;
}

export function utf8Encode(input: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (code <= 0x7f) {
      bytes.push(code);
    } else if (code <= 0x7ff) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code <= 0xffff) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return bytes;
}

export function utf8Decode(bytes: number[]): string {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
      const b1 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const cp =
        (((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)) - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

export function base64Encode(input: string): string {
  const bytes = utf8Encode(input);
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_CHARS[(triple >> 18) & 0x3f];
    out += BASE64_CHARS[(triple >> 12) & 0x3f];
    out += has1 ? BASE64_CHARS[(triple >> 6) & 0x3f] : "=";
    out += has2 ? BASE64_CHARS[triple & 0x3f] : "=";
  }
  return out;
}

export function base64UrlDecodeToString(input: string): string | null {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  const bytes: number[] = [];
  for (let i = 0; i < padded.length; i += 4) {
    const c0 = padded.charCodeAt(i);
    const c1 = padded.charCodeAt(i + 1);
    const c2 = padded.charCodeAt(i + 2);
    const c3 = padded.charCodeAt(i + 3);
    const v0 = c0 < 128 ? BASE64_LOOKUP[c0] : -1;
    const v1 = c1 < 128 ? BASE64_LOOKUP[c1] : -1;
    const v2 = c2 === 61 ? -2 : c2 < 128 ? BASE64_LOOKUP[c2] : -1;
    const v3 = c3 === 61 ? -2 : c3 < 128 ? BASE64_LOOKUP[c3] : -1;
    if (v0 < 0 || v1 < 0 || v2 === -1 || v3 === -1) return null;
    bytes.push((v0 << 2) | (v1 >> 4));
    if (v2 >= 0) bytes.push(((v1 & 0x0f) << 4) | (v2 >> 2));
    if (v3 >= 0) bytes.push(((v2 & 0x03) << 6) | v3);
  }
  return utf8Decode(bytes);
}

export function decodeJwtClaims(token: string | undefined): Record<string, unknown> | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length < 2 || !parts[1]) return null;
  const decoded = base64UrlDecodeToString(parts[1]);
  if (!decoded) return null;
  try {
    const parsed = JSON.parse(decoded);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function parseSetCookieHeaders(
  setCookieHeaders: readonly string[] | undefined,
): { updates: Record<string, string>; removals: string[] } {
  const updates: Record<string, string> = {};
  const removals: string[] = [];
  if (!Array.isArray(setCookieHeaders)) return { updates, removals };

  for (const rawHeader of setCookieHeaders) {
    if (typeof rawHeader !== "string" || !rawHeader.trim()) continue;
    const segments = rawHeader.split(";");
    const pair = segments[0]?.trim();
    if (!pair) continue;
    const eqIndex = pair.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = pair.slice(0, eqIndex).trim();
    const value = pair.slice(eqIndex + 1).trim();
    if (!name) continue;

    let expired = false;
    for (let i = 1; i < segments.length; i++) {
      const attr = segments[i].trim();
      const attrEq = attr.indexOf("=");
      if (attrEq <= 0) continue;
      const attrName = attr.slice(0, attrEq).trim().toLowerCase();
      const attrValue = attr.slice(attrEq + 1).trim();
      if (attrName === "max-age") {
        const seconds = Number(attrValue);
        if (Number.isFinite(seconds) && seconds <= 0) expired = true;
      } else if (attrName === "expires") {
        const ts = Date.parse(attrValue);
        if (Number.isFinite(ts) && ts <= Date.now()) expired = true;
      }
    }

    if (expired || value === "") {
      removals.push(name);
      delete updates[name];
    } else {
      updates[name] = value;
    }
  }
  return { updates, removals };
}

export function mergeCookies(
  base: Record<string, string>,
  setCookieHeaders: readonly string[] | undefined,
): Record<string, string> {
  const next: Record<string, string> = { ...base };
  const { updates, removals } = parseSetCookieHeaders(setCookieHeaders);
  for (const name of removals) {
    delete next[name];
  }
  for (const [name, value] of Object.entries(updates)) {
    next[name] = value;
  }
  return next;
}

export function toCookieEntries(
  cookies: Record<string, string>,
  excludeNames: readonly string[] = [],
): { name: string; value: string }[] {
  const excluded = new Set(excludeNames);
  const list: { name: string; value: string }[] = [];
  for (const [name, value] of Object.entries(cookies)) {
    if (!name || !value || excluded.has(name)) continue;
    list.push({ name, value });
  }
  return list;
}

export function normalizeIsoTime(value: unknown, fallbackIso?: string): string {
  if (typeof value === "string" && value.trim()) {
    // e.g. "2026-10-04T00:26:11.575000+0000" -> "2026-10-04T00:26:11.575+00:00"
    const normalized = value
      .trim()
      .replace(/(\.\d{3})\d+/, "$1")
      .replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  } else if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value * 1000;
    const date = new Date(ms);
    if (ms > 0 && Number.isFinite(date.getTime())) return date.toISOString();
  }
  return fallbackIso ?? "-100001-12-31T23:59:59.999999999Z";
}

export function sanitizeHttpsUrl(
  raw: unknown,
  origin = "https://www.reddit.com",
): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().replace(/&amp;/g, "&");
  if (!trimmed) return undefined;
  if (trimmed.startsWith("//")) {
    return sanitizeHttpsUrl("https:" + trimmed, origin);
  }
  if (trimmed.startsWith("/")) {
    return `${origin}${trimmed}`;
  }
  if (trimmed.startsWith("http://")) {
    // Only upgrade known Reddit/media hosts safely when needed; otherwise reject non-HTTPS
    if (/^http:\/\/([a-z0-9-]+\.)?(reddit\.com|redd\.it|redditmedia\.com|redditstatic\.com)\//i.test(trimmed)) {
      return "https://" + trimmed.slice("http://".length);
    }
    return undefined;
  }
  if (!trimmed.startsWith("https://")) return undefined;
  // Reject URLs containing whitespace, control chars, or userinfo credentials
  if (/[\s\x00-\x1f\x7f]/.test(trimmed)) return undefined;
  const afterScheme = trimmed.slice("https://".length);
  const slashIdx = afterScheme.indexOf("/");
  const authority = slashIdx === -1 ? afterScheme : afterScheme.slice(0, slashIdx);
  if (!authority || authority.includes("@")) return undefined;
  return trimmed;
}

export function hostFromOrigin(origin: string): string {
  return origin.replace(/^https:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
}

export function stripPrefix(id: string, prefix: string): string {
  return id.startsWith(prefix) ? id.slice(prefix.length) : id;
}

export function ensurePrefix(id: string, prefix: string): string {
  return id.startsWith(prefix) ? id : `${prefix}${id}`;
}

export function nonNegativeInt(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

export function safeIdentifier(prefix: string, raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^_+/, "");
  const combined = `${prefix}${cleaned || "item"}`;
  return combined.slice(0, 128);
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};

export function escapeHtml(text: string): string {
  return /[&<>"]/.test(text)
    ? text.replace(/[&<>"]/g, (ch) => HTML_ESCAPES[ch])
    : text;
}

export function parsePermalinkParts(permalink: string): {
  subreddit?: string;
  postId?: string;
  commentId?: string;
} {
  const path = permalink.replace(/^https?:\/\/[^/]+/i, "").split(/[?#]/)[0] ?? "";
  const subMatch = path.match(/^\/(?:r|user|u)\/([^/]+)/i);
  const commentMatch = path.match(/\/comments\/([a-z0-9]+)(?:\/[^/]*\/([a-z0-9]+))?/i);
  const isUser = /^\/(?:user|u)\//i.test(path);
  return {
    subreddit: subMatch ? (isUser ? `u_${subMatch[1]}` : subMatch[1]) : undefined,
    postId: commentMatch?.[1],
    commentId: commentMatch?.[2],
  };
}

export function pluginError(
  code: PluginErrorCodeV1,
  key: string,
  fallback: string,
  extra?: { retryAfterSeconds?: number; remoteCode?: string; challenge?: PluginChallengeV1 },
): Error {
  return flare.error({
    code,
    message: { key, fallback },
    ...(extra?.retryAfterSeconds !== undefined ? { retryAfterSeconds: extra.retryAfterSeconds } : {}),
    ...(extra?.remoteCode !== undefined ? { remoteCode: extra.remoteCode } : {}),
    ...(extra?.challenge !== undefined ? { challenge: extra.challenge } : {}),
  });
}

export function isPluginError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  return (
    code === "AuthenticationRequired" ||
    code === "ChallengeRequired" ||
    code === "NotFound" ||
    code === "Validation" ||
    code === "RateLimited" ||
    code === "Network" ||
    code === "Remote" ||
    code === "Unsupported" ||
    code === "InvalidResponse" ||
    code === "Cancelled"
  );
}

export function isHostBridgeNetworkError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = String((err as { code?: unknown }).code ?? "");
  return code === "host.unavailable" || code === "network" || code === "timeout";
}
