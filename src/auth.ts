import { RedditCredential } from "./types";
import {
  decodeJwtClaims,
  isHostBridgeNetworkError,
  isPluginError,
  mergeCookies,
  pluginError,
  toCookieEntries,
} from "./utils";

export const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1";

const TOKEN_EXPIRY_MARGIN_MS = 5 * 60 * 1000;
const MIN_TOKEN_AGE_FOR_REFRESH_MS = 60 * 1000;

export const NEGOTIATED_CAPABILITIES: Record<string, string[]> = {
  "flare.datasource.account-capabilities/v1": ["negotiate"],
  "flare.datasource.session-challenge/v1": ["complete"],
  "flare.datasource.timeline/v1": ["page"],
  "flare.datasource.tab-catalog/v1": ["page"],
  "flare.datasource.timeline-page/v1": ["load"],
  "flare.datasource.post/v1": ["detail", "context", "contextTabs", "contextPage"],
  "flare.datasource.search/v1": ["posts", "profiles", "discoverPosts", "discoverHashtags"],
  "flare.datasource.profile/v1": ["byId", "byHandle", "timeline"],
  "flare.datasource.notification/v1": ["page", "badge"],
};

export function resolveUserAgent(candidate?: string): string {
  const trimmed = typeof candidate === "string" ? candidate.trim() : "";
  return trimmed.length >= 16 ? trimmed : DEFAULT_USER_AGENT;
}

export function getTokenExpiryMs(token: string | undefined): number | null {
  const exp = decodeJwtClaims(token)?.exp;
  return typeof exp === "number" && Number.isFinite(exp) ? exp * 1000 : null;
}

export function isTokenFresh(token: string | undefined, now = Date.now()): boolean {
  const expiry = getTokenExpiryMs(token);
  return expiry !== null && expiry - TOKEN_EXPIRY_MARGIN_MS > now;
}

export function getSessionAccountId(redditSession: string | undefined): string | undefined {
  const sub = decodeJwtClaims(redditSession)?.sub;
  return typeof sub === "string" && sub.length > 0 ? sub : undefined;
}

export function getTokenAccountId(token: string | undefined): string | undefined {
  const lid = decodeJwtClaims(token)?.lid;
  return typeof lid === "string" && lid.length > 0 ? lid : undefined;
}

export function isTokenForSession(
  token: string | undefined,
  redditSession: string | undefined,
): boolean {
  if (!token || !redditSession) return false;
  const sessionAccount = getSessionAccountId(redditSession);
  if (!sessionAccount) return true;
  const tokenAccount = getTokenAccountId(token);
  if (!tokenAccount) return true;
  return tokenAccount === sessionAccount;
}

export function looksLikeChallengeResponse(status: number, body: string): boolean {
  if (status !== 403 && status !== 200 && status !== 429) return false;
  return /prove your humanity|whoa there,\s*pardner|blocked by network security|verify you are human|cf-challenge/i.test(
    body,
  );
}

export function extractProbeCookies(
  cookies: readonly CookieValueV1[],
  probeUrl: string,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const cookie of cookies) {
    if (cookie.sourceUrl !== probeUrl) continue;
    if (!cookie.name || !cookie.value) continue;
    // Preserve first (most specific) value per Apple/V2 contract
    if (!(cookie.name in result)) {
      result[cookie.name] = cookie.value;
    }
  }
  return result;
}

export interface ExchangeTokenResult {
  tokenV2: string;
  cookies: Record<string, string>;
  tokenIssuedAt: number;
}

/**
 * Mirrors Hydra's WebToken.ts two-step exchange:
 * 1. HEAD https://www.reddit.com/ with reddit_session (without token_v2) to
 *    prime loid/csrf_token and renew reddit_session via Set-Cookie.
 * 2. POST https://www.reddit.com/svc/shreddit/graphql with "{}" (without token_v2)
 *    which returns HTTP 400 while issuing a fresh 24h token_v2 JWT in Set-Cookie.
 */
export async function exchangeWebToken(
  origin: string,
  initialCookies: Record<string, string>,
  userAgent: string,
): Promise<ExchangeTokenResult> {
  const startSession = initialCookies.reddit_session;
  if (!startSession) {
    throw pluginError(
      "AuthenticationRequired",
      "error.authRequired",
      "Your Reddit session expired. Please sign in again.",
    );
  }

  let cookies: Record<string, string> = { ...initialCookies };
  delete cookies.token_v2;

  let headResponse: HttpResponseV1;
  try {
    headResponse = await flare.http.request({
      method: "HEAD",
      url: `${origin}/`,
      redirect: "manual",
      headers: {
        "User-Agent": userAgent,
      },
      cookies: toCookieEntries(cookies, ["token_v2"]),
    });
  } catch (err) {
    if (isPluginError(err)) throw err;
    if (isHostBridgeNetworkError(err)) {
      throw pluginError(
        "Network",
        "error.network",
        "Unable to reach Reddit. Check your network or proxy settings.",
      );
    }
    throw err;
  }

  if (headResponse.redirectUrl && headResponse.redirectUrl.includes("/login")) {
    throw pluginError(
      "AuthenticationRequired",
      "error.authRequired",
      "Your Reddit session expired. Please sign in again.",
    );
  }

  cookies = mergeCookies(cookies, headResponse.headers["set-cookie"]);
  delete cookies.token_v2;

  let postResponse: HttpResponseV1;
  try {
    postResponse = await flare.http.request({
      method: "POST",
      url: `${origin}/svc/shreddit/graphql`,
      redirect: "manual",
      headers: {
        "User-Agent": userAgent,
        Accept: "application/json",
        Origin: origin,
        Referer: `${origin}/`,
      },
      cookies: toCookieEntries(cookies, ["token_v2"]),
      body: {
        type: "text",
        value: "{}",
        contentType: "application/json",
      },
    });
  } catch (err) {
    if (isPluginError(err)) throw err;
    if (isHostBridgeNetworkError(err)) {
      throw pluginError(
        "Network",
        "error.network",
        "Unable to reach Reddit. Check your network or proxy settings.",
      );
    }
    throw err;
  }

  cookies = mergeCookies(cookies, postResponse.headers["set-cookie"]);
  const tokenV2 = cookies.token_v2;
  if (tokenV2 && isTokenFresh(tokenV2)) {
    const startAccount = getSessionAccountId(startSession);
    const nextSession = cookies.reddit_session;
    const nextAccount = getSessionAccountId(nextSession);
    if (startAccount && nextAccount && startAccount !== nextAccount) {
      throw pluginError(
        "AuthenticationRequired",
        "error.authRequired",
        "Your Reddit session expired. Please sign in again.",
      );
    }
    return {
      tokenV2,
      cookies,
      tokenIssuedAt: Date.now(),
    };
  }

  if (postResponse.redirectUrl && postResponse.redirectUrl.includes("/login")) {
    throw pluginError(
      "AuthenticationRequired",
      "error.authRequired",
      "Your Reddit session expired. Please sign in again.",
    );
  }

  if (looksLikeChallengeResponse(postResponse.status, postResponse.body)) {
    throw pluginError(
      "ChallengeRequired",
      "error.challengeRequired",
      "Complete Reddit verification in the browser to continue.",
      { challenge: { url: `${origin}/` } },
    );
  }

  if (postResponse.status === 429) {
    throw pluginError(
      "RateLimited",
      "error.rateLimited",
      "Reddit rate-limited this request. Please try again shortly.",
    );
  }

  throw pluginError(
    "AuthenticationRequired",
    "error.authRequired",
    "Your Reddit session expired. Please sign in again.",
  );
}

export function parseStoredCredential(raw: JsonValue): RedditCredential {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw pluginError(
      "AuthenticationRequired",
      "error.authRequired",
      "Your Reddit session expired. Please sign in again.",
    );
  }
  const obj = raw as Record<string, unknown>;
  const cookies: Record<string, string> = {};
  if (obj.cookies && typeof obj.cookies === "object" && !Array.isArray(obj.cookies)) {
    for (const [k, v] of Object.entries(obj.cookies as Record<string, unknown>)) {
      if (typeof v === "string" && v) cookies[k] = v;
    }
  }
  if (!cookies.reddit_session) {
    throw pluginError(
      "AuthenticationRequired",
      "error.authRequired",
      "Your Reddit session expired. Please sign in again.",
    );
  }
  return {
    userId: typeof obj.userId === "string" ? obj.userId : "",
    username: typeof obj.username === "string" ? obj.username : "",
    userAgent: resolveUserAgent(typeof obj.userAgent === "string" ? obj.userAgent : undefined),
    cookies,
    tokenV2: typeof obj.tokenV2 === "string" ? obj.tokenV2 : undefined,
    tokenIssuedAt: typeof obj.tokenIssuedAt === "number" ? obj.tokenIssuedAt : undefined,
  };
}

export function serializeCredential(cred: RedditCredential): JsonValue {
  return {
    userId: cred.userId,
    username: cred.username,
    userAgent: cred.userAgent,
    cookies: cred.cookies,
    ...(cred.tokenV2 ? { tokenV2: cred.tokenV2 } : {}),
    ...(cred.tokenIssuedAt !== undefined ? { tokenIssuedAt: cred.tokenIssuedAt } : {}),
  };
}

export async function getValidAccountSession(
  context: PluginInvocationContextV1,
  options: { forceRefresh?: boolean; failedToken?: string } = {},
): Promise<{ credential: RedditCredential; tokenV2: string }> {
  const snapshot = await flare.credential.read({ withRevision: true });
  const cred = parseStoredCredential(snapshot.value);

  if (
    !options.forceRefresh &&
    cred.tokenV2 &&
    isTokenFresh(cred.tokenV2) &&
    isTokenForSession(cred.tokenV2, cred.cookies.reddit_session)
  ) {
    return { credential: cred, tokenV2: cred.tokenV2 };
  }

  if (
    options.forceRefresh &&
    options.failedToken &&
    cred.tokenV2 &&
    cred.tokenV2 !== options.failedToken &&
    isTokenFresh(cred.tokenV2) &&
    isTokenForSession(cred.tokenV2, cred.cookies.reddit_session)
  ) {
    return { credential: cred, tokenV2: cred.tokenV2 };
  }

  if (
    options.forceRefresh &&
    options.failedToken &&
    cred.tokenV2 === options.failedToken &&
    cred.tokenIssuedAt !== undefined &&
    Date.now() - cred.tokenIssuedAt < MIN_TOKEN_AGE_FOR_REFRESH_MS
  ) {
    throw pluginError(
      "ChallengeRequired",
      "error.challengeRequired",
      "Complete Reddit verification in the browser to continue.",
      { challenge: { url: `${context.origin}/` } },
    );
  }

  const exchanged = await exchangeWebToken(context.origin, cred.cookies, cred.userAgent);
  const updated: RedditCredential = {
    ...cred,
    cookies: exchanged.cookies,
    tokenV2: exchanged.tokenV2,
    tokenIssuedAt: exchanged.tokenIssuedAt,
  };

  const saved = await flare.credential.replace(serializeCredential(updated), {
    expectedRevision: snapshot.revision,
  });
  if (!saved) {
    // Another call won the revision race; reread its persisted credential.
    const latestSnapshot = await flare.credential.read({ withRevision: true });
    const latestCred = parseStoredCredential(latestSnapshot.value);
    if (latestCred.tokenV2 && isTokenFresh(latestCred.tokenV2)) {
      return { credential: latestCred, tokenV2: latestCred.tokenV2 };
    }
  }

  return { credential: updated, tokenV2: exchanged.tokenV2 };
}
