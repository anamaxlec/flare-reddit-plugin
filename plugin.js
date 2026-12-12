"use strict";
(() => {
  // src/options.ts
  function names(input, prefix) {
    if (typeof input !== "string") return [];
    return input.split(/[\r\n,，]+/).map((value) => {
      const lower = value.trim().toLowerCase();
      return prefix ? lower.replace(prefix, "") : lower;
    }).filter(Boolean);
  }
  function choice(value, choices) {
    return typeof value === "string" && choices.includes(value) ? value : choices[0];
  }
  async function readOptions() {
    const values = typeof flare.storage?.open === "function" ? (await flare.storage.open("options").read()).values : {};
    return {
      showPostFlair: values.showPostFlair !== false,
      showUserFlair: values.showUserFlair !== false,
      showPreviews: values.showPreviews !== false,
      hidePinned: values.hidePinned === true,
      hideNsfw: values.hideNsfw === true,
      blockedUsers: names(values.blockedUsers, /^\/?(?:u|user)\//),
      blockedCommunities: names(values.blockedCommunities, /^\/?r\//),
      blockedKeywords: names(values.blockedKeywords),
      communitySort: choice(values.communitySort, ["hot", "new", "top", "rising"]),
      topTime: choice(values.topTime, ["all", "day", "week", "month", "year"]),
      commentSort: choice(values.commentSort, ["best", "top", "new", "controversial", "qa", "old"])
    };
  }
  function isBlocked(post, options) {
    if (post.author && options.blockedUsers.includes(post.author.handle.toLowerCase().replace(/^u\//, ""))) return true;
    if (!options.blockedKeywords.length) return false;
    const body = post.content.value.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").toLowerCase();
    return options.blockedKeywords.some((word) => body.includes(word));
  }

  // src/utils.ts
  var BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var BASE64_LOOKUP = new Int16Array(128).fill(-1);
  for (let i = 0; i < BASE64_CHARS.length; i++) {
    BASE64_LOOKUP[BASE64_CHARS.charCodeAt(i)] = i;
  }
  function utf8Encode(input) {
    const bytes = [];
    for (let i = 0; i < input.length; i++) {
      let code = input.charCodeAt(i);
      if (code >= 55296 && code <= 56319 && i + 1 < input.length) {
        const next = input.charCodeAt(i + 1);
        if (next >= 56320 && next <= 57343) {
          code = (code - 55296 << 10) + (next - 56320) + 65536;
          i++;
        }
      }
      if (code <= 127) {
        bytes.push(code);
      } else if (code <= 2047) {
        bytes.push(192 | code >> 6, 128 | code & 63);
      } else if (code <= 65535) {
        bytes.push(224 | code >> 12, 128 | code >> 6 & 63, 128 | code & 63);
      } else {
        bytes.push(
          240 | code >> 18,
          128 | code >> 12 & 63,
          128 | code >> 6 & 63,
          128 | code & 63
        );
      }
    }
    return bytes;
  }
  function utf8Decode(bytes) {
    let out = "";
    let i = 0;
    while (i < bytes.length) {
      const b0 = bytes[i++];
      if (b0 < 128) {
        out += String.fromCharCode(b0);
      } else if ((b0 & 224) === 192 && i < bytes.length) {
        const b1 = bytes[i++];
        out += String.fromCharCode((b0 & 31) << 6 | b1 & 63);
      } else if ((b0 & 240) === 224 && i + 1 < bytes.length) {
        const b1 = bytes[i++];
        const b2 = bytes[i++];
        out += String.fromCharCode((b0 & 15) << 12 | (b1 & 63) << 6 | b2 & 63);
      } else if ((b0 & 248) === 240 && i + 2 < bytes.length) {
        const b1 = bytes[i++];
        const b2 = bytes[i++];
        const b3 = bytes[i++];
        const cp = ((b0 & 7) << 18 | (b1 & 63) << 12 | (b2 & 63) << 6 | b3 & 63) - 65536;
        out += String.fromCharCode(55296 + (cp >> 10), 56320 + (cp & 1023));
      }
    }
    return out;
  }
  function base64Encode(input) {
    const bytes = utf8Encode(input);
    let out = "";
    for (let i = 0; i < bytes.length; i += 3) {
      const b0 = bytes[i];
      const has1 = i + 1 < bytes.length;
      const has2 = i + 2 < bytes.length;
      const b1 = has1 ? bytes[i + 1] : 0;
      const b2 = has2 ? bytes[i + 2] : 0;
      const triple = b0 << 16 | b1 << 8 | b2;
      out += BASE64_CHARS[triple >> 18 & 63];
      out += BASE64_CHARS[triple >> 12 & 63];
      out += has1 ? BASE64_CHARS[triple >> 6 & 63] : "=";
      out += has2 ? BASE64_CHARS[triple & 63] : "=";
    }
    return out;
  }
  function base64UrlDecodeToString(input) {
    const normalized = input.replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
    const padLen = (4 - normalized.length % 4) % 4;
    const padded = normalized + "=".repeat(padLen);
    const bytes = [];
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
      bytes.push(v0 << 2 | v1 >> 4);
      if (v2 >= 0) bytes.push((v1 & 15) << 4 | v2 >> 2);
      if (v3 >= 0) bytes.push((v2 & 3) << 6 | v3);
    }
    return utf8Decode(bytes);
  }
  function decodeJwtClaims(token) {
    if (!token || typeof token !== "string") return null;
    const parts = token.split(".");
    if (parts.length < 2 || !parts[1]) return null;
    const decoded = base64UrlDecodeToString(parts[1]);
    if (!decoded) return null;
    try {
      const parsed = JSON.parse(decoded);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  function parseSetCookieHeaders(setCookieHeaders) {
    const updates = {};
    const removals = [];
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
  function mergeCookies(base, setCookieHeaders) {
    const next = { ...base };
    const { updates, removals } = parseSetCookieHeaders(setCookieHeaders);
    for (const name of removals) {
      delete next[name];
    }
    for (const [name, value] of Object.entries(updates)) {
      next[name] = value;
    }
    return next;
  }
  function toCookieEntries(cookies, excludeNames = []) {
    const excluded = new Set(excludeNames);
    const list = [];
    for (const [name, value] of Object.entries(cookies)) {
      if (!name || !value || excluded.has(name)) continue;
      list.push({ name, value });
    }
    return list;
  }
  function normalizeIsoTime(value, fallbackIso) {
    if (typeof value === "string" && value.trim()) {
      const normalized = value.trim().replace(/(\.\d{3})\d+/, "$1").replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
      const parsed = Date.parse(normalized);
      if (Number.isFinite(parsed)) {
        return new Date(parsed).toISOString();
      }
    } else if (typeof value === "number" && Number.isFinite(value)) {
      const ms = value > 1e12 ? value : value * 1e3;
      const date = new Date(ms);
      if (ms > 0 && Number.isFinite(date.getTime())) return date.toISOString();
    }
    return fallbackIso ?? "-100001-12-31T23:59:59.999999999Z";
  }
  function sanitizeHttpsUrl(raw, origin = "https://www.reddit.com") {
    if (typeof raw !== "string") return void 0;
    const trimmed = raw.trim().replace(/&amp;/g, "&");
    if (!trimmed) return void 0;
    if (trimmed.startsWith("//")) {
      return sanitizeHttpsUrl("https:" + trimmed, origin);
    }
    if (trimmed.startsWith("/")) {
      return `${origin}${trimmed}`;
    }
    if (trimmed.startsWith("http://")) {
      if (/^http:\/\/([a-z0-9-]+\.)?(reddit\.com|redd\.it|redditmedia\.com|redditstatic\.com)\//i.test(trimmed)) {
        return "https://" + trimmed.slice("http://".length);
      }
      return void 0;
    }
    if (!trimmed.startsWith("https://")) return void 0;
    if (/[\s\x00-\x1f\x7f]/.test(trimmed)) return void 0;
    const afterScheme = trimmed.slice("https://".length);
    const slashIdx = afterScheme.indexOf("/");
    const authority = slashIdx === -1 ? afterScheme : afterScheme.slice(0, slashIdx);
    if (!authority || authority.includes("@")) return void 0;
    return trimmed;
  }
  function hostFromOrigin(origin) {
    return origin.replace(/^https:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
  }
  function stripPrefix(id, prefix) {
    return id.startsWith(prefix) ? id.slice(prefix.length) : id;
  }
  function nonNegativeInt(value) {
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.floor(n);
  }
  function safeIdentifier(prefix, raw) {
    const cleaned = raw.replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^_+/, "");
    const combined = `${prefix}${cleaned || "item"}`;
    return combined.slice(0, 128);
  }
  var HTML_ESCAPES = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;"
  };
  function escapeHtml(text) {
    return /[&<>"]/.test(text) ? text.replace(/[&<>"]/g, (ch) => HTML_ESCAPES[ch]) : text;
  }
  function parsePermalinkParts(permalink) {
    const path = permalink.replace(/^https?:\/\/[^/]+/i, "").split(/[?#]/)[0] ?? "";
    const subMatch = path.match(/^\/(?:r|user|u)\/([^/]+)/i);
    const commentMatch = path.match(/\/comments\/([a-z0-9]+)(?:\/[^/]*\/([a-z0-9]+))?/i);
    const isUser = /^\/(?:user|u)\//i.test(path);
    return {
      subreddit: subMatch ? isUser ? `u_${subMatch[1]}` : subMatch[1] : void 0,
      postId: commentMatch?.[1],
      commentId: commentMatch?.[2]
    };
  }
  function pluginError(code, key, fallback, extra) {
    return flare.error({
      code,
      message: { key, fallback },
      ...extra?.retryAfterSeconds !== void 0 ? { retryAfterSeconds: extra.retryAfterSeconds } : {},
      ...extra?.remoteCode !== void 0 ? { remoteCode: extra.remoteCode } : {},
      ...extra?.challenge !== void 0 ? { challenge: extra.challenge } : {}
    });
  }
  function isPluginError(err) {
    if (!err || typeof err !== "object") return false;
    const code = err.code;
    return code === "AuthenticationRequired" || code === "ChallengeRequired" || code === "NotFound" || code === "Validation" || code === "RateLimited" || code === "Network" || code === "Remote" || code === "Unsupported" || code === "InvalidResponse" || code === "Cancelled";
  }
  function isHostBridgeNetworkError(err) {
    if (!err || typeof err !== "object") return false;
    const code = String(err.code ?? "");
    return code === "host.unavailable" || code === "network" || code === "timeout";
  }

  // src/auth.ts
  var DEFAULT_USER_AGENT = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1";
  var TOKEN_EXPIRY_MARGIN_MS = 5 * 60 * 1e3;
  var MIN_TOKEN_AGE_FOR_REFRESH_MS = 60 * 1e3;
  var NEGOTIATED_CAPABILITIES = {
    "flare.datasource.account-capabilities/v1": ["negotiate"],
    "flare.datasource.session-challenge/v1": ["complete"],
    "flare.datasource.timeline/v1": ["page"],
    "flare.datasource.tab-catalog/v1": ["page"],
    "flare.datasource.timeline-page/v1": ["load"],
    "flare.datasource.post/v1": ["detail", "context", "contextTabs", "contextPage"],
    "flare.datasource.search/v1": ["posts", "profiles", "discoverPosts", "discoverHashtags"],
    "flare.datasource.profile/v1": ["byId", "byHandle", "timeline"],
    "flare.datasource.notification/v1": ["page"]
  };
  function resolveUserAgent(candidate) {
    const trimmed = typeof candidate === "string" ? candidate.trim() : "";
    return trimmed.length >= 16 ? trimmed : DEFAULT_USER_AGENT;
  }
  function getTokenExpiryMs(token) {
    const exp = decodeJwtClaims(token)?.exp;
    return typeof exp === "number" && Number.isFinite(exp) ? exp * 1e3 : null;
  }
  function isTokenFresh(token, now = Date.now()) {
    const expiry = getTokenExpiryMs(token);
    return expiry !== null && expiry - TOKEN_EXPIRY_MARGIN_MS > now;
  }
  function getSessionAccountId(redditSession) {
    const sub = decodeJwtClaims(redditSession)?.sub;
    return typeof sub === "string" && sub.length > 0 ? sub : void 0;
  }
  function getTokenAccountId(token) {
    const lid = decodeJwtClaims(token)?.lid;
    return typeof lid === "string" && lid.length > 0 ? lid : void 0;
  }
  function isTokenForSession(token, redditSession) {
    if (!token || !redditSession) return false;
    const sessionAccount = getSessionAccountId(redditSession);
    if (!sessionAccount) return true;
    const tokenAccount = getTokenAccountId(token);
    if (!tokenAccount) return true;
    return tokenAccount === sessionAccount;
  }
  function looksLikeChallengeResponse(status, body) {
    if (status !== 403 && status !== 200 && status !== 429) return false;
    return /prove your humanity|whoa there,\s*pardner|blocked by network security|verify you are human|cf-challenge/i.test(
      body
    );
  }
  function extractProbeCookies(cookies, probeUrl) {
    const result = {};
    for (const cookie of cookies) {
      if (cookie.sourceUrl !== probeUrl) continue;
      if (!cookie.name || !cookie.value) continue;
      if (!(cookie.name in result)) {
        result[cookie.name] = cookie.value;
      }
    }
    return result;
  }
  async function exchangeWebToken(origin, initialCookies, userAgent) {
    const startSession = initialCookies.reddit_session;
    if (!startSession) {
      throw pluginError(
        "AuthenticationRequired",
        "error.authRequired",
        "Your Reddit session expired. Please sign in again."
      );
    }
    let cookies = { ...initialCookies };
    delete cookies.token_v2;
    let headResponse;
    try {
      headResponse = await flare.http.request({
        method: "HEAD",
        url: `${origin}/`,
        redirect: "manual",
        headers: {
          "User-Agent": userAgent
        },
        cookies: toCookieEntries(cookies, ["token_v2"])
      });
    } catch (err) {
      if (isPluginError(err)) throw err;
      if (isHostBridgeNetworkError(err)) {
        throw pluginError(
          "Network",
          "error.network",
          "Unable to reach Reddit. Check your network or proxy settings."
        );
      }
      throw err;
    }
    if (headResponse.redirectUrl && headResponse.redirectUrl.includes("/login")) {
      throw pluginError(
        "AuthenticationRequired",
        "error.authRequired",
        "Your Reddit session expired. Please sign in again."
      );
    }
    cookies = mergeCookies(cookies, headResponse.headers["set-cookie"]);
    delete cookies.token_v2;
    let postResponse;
    try {
      postResponse = await flare.http.request({
        method: "POST",
        url: `${origin}/svc/shreddit/graphql`,
        redirect: "manual",
        headers: {
          "User-Agent": userAgent,
          Accept: "application/json",
          Origin: origin,
          Referer: `${origin}/`
        },
        cookies: toCookieEntries(cookies, ["token_v2"]),
        body: {
          type: "text",
          value: "{}",
          contentType: "application/json"
        }
      });
    } catch (err) {
      if (isPluginError(err)) throw err;
      if (isHostBridgeNetworkError(err)) {
        throw pluginError(
          "Network",
          "error.network",
          "Unable to reach Reddit. Check your network or proxy settings."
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
          "Your Reddit session expired. Please sign in again."
        );
      }
      return {
        tokenV2,
        cookies,
        tokenIssuedAt: Date.now()
      };
    }
    if (postResponse.redirectUrl && postResponse.redirectUrl.includes("/login")) {
      throw pluginError(
        "AuthenticationRequired",
        "error.authRequired",
        "Your Reddit session expired. Please sign in again."
      );
    }
    if (looksLikeChallengeResponse(postResponse.status, postResponse.body)) {
      throw pluginError(
        "ChallengeRequired",
        "error.challengeRequired",
        "Complete Reddit verification in the browser to continue.",
        { challenge: { url: `${origin}/` } }
      );
    }
    if (postResponse.status === 429) {
      throw pluginError(
        "RateLimited",
        "error.rateLimited",
        "Reddit rate-limited this request. Please try again shortly."
      );
    }
    throw pluginError(
      "AuthenticationRequired",
      "error.authRequired",
      "Your Reddit session expired. Please sign in again."
    );
  }
  function parseStoredCredential(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw pluginError(
        "AuthenticationRequired",
        "error.authRequired",
        "Your Reddit session expired. Please sign in again."
      );
    }
    const obj = raw;
    const cookies = {};
    if (obj.cookies && typeof obj.cookies === "object" && !Array.isArray(obj.cookies)) {
      for (const [k, v] of Object.entries(obj.cookies)) {
        if (typeof v === "string" && v) cookies[k] = v;
      }
    }
    if (!cookies.reddit_session) {
      throw pluginError(
        "AuthenticationRequired",
        "error.authRequired",
        "Your Reddit session expired. Please sign in again."
      );
    }
    return {
      userId: typeof obj.userId === "string" ? obj.userId : "",
      username: typeof obj.username === "string" ? obj.username : "",
      userAgent: resolveUserAgent(typeof obj.userAgent === "string" ? obj.userAgent : void 0),
      cookies,
      tokenV2: typeof obj.tokenV2 === "string" ? obj.tokenV2 : void 0,
      tokenIssuedAt: typeof obj.tokenIssuedAt === "number" ? obj.tokenIssuedAt : void 0
    };
  }
  function serializeCredential(cred) {
    return {
      userId: cred.userId,
      username: cred.username,
      userAgent: cred.userAgent,
      cookies: cred.cookies,
      ...cred.tokenV2 ? { tokenV2: cred.tokenV2 } : {},
      ...cred.tokenIssuedAt !== void 0 ? { tokenIssuedAt: cred.tokenIssuedAt } : {}
    };
  }
  async function getValidAccountSession(context, options = {}) {
    const snapshot = await flare.credential.read({ withRevision: true });
    const cred = parseStoredCredential(snapshot.value);
    if (!options.forceRefresh && cred.tokenV2 && isTokenFresh(cred.tokenV2) && isTokenForSession(cred.tokenV2, cred.cookies.reddit_session)) {
      return { credential: cred, tokenV2: cred.tokenV2 };
    }
    if (options.forceRefresh && options.failedToken && cred.tokenV2 && cred.tokenV2 !== options.failedToken && isTokenFresh(cred.tokenV2) && isTokenForSession(cred.tokenV2, cred.cookies.reddit_session)) {
      return { credential: cred, tokenV2: cred.tokenV2 };
    }
    if (options.forceRefresh && options.failedToken && cred.tokenV2 === options.failedToken && cred.tokenIssuedAt !== void 0 && Date.now() - cred.tokenIssuedAt < MIN_TOKEN_AGE_FOR_REFRESH_MS) {
      throw pluginError(
        "ChallengeRequired",
        "error.challengeRequired",
        "Complete Reddit verification in the browser to continue.",
        { challenge: { url: `${context.origin}/` } }
      );
    }
    const exchanged = await exchangeWebToken(context.origin, cred.cookies, cred.userAgent);
    const updated = {
      ...cred,
      cookies: exchanged.cookies,
      tokenV2: exchanged.tokenV2,
      tokenIssuedAt: exchanged.tokenIssuedAt
    };
    const saved = await flare.credential.replace(serializeCredential(updated), {
      expectedRevision: snapshot.revision
    });
    if (!saved) {
      const latestSnapshot = await flare.credential.read({ withRevision: true });
      const latestCred = parseStoredCredential(latestSnapshot.value);
      if (latestCred.tokenV2 && isTokenFresh(latestCred.tokenV2)) {
        return { credential: latestCred, tokenV2: latestCred.tokenV2 };
      }
    }
    return { credential: updated, tokenV2: exchanged.tokenV2 };
  }

  // src/gql.ts
  var GQL_URL = "https://cf.gql-fed.reddit.com/";
  var OLD_REDDIT_ORIGIN = "https://old.reddit.com";
  function defineQuery(name, hash) {
    return { name, hash, retry: true };
  }
  var OPS = {
    GetAccount: defineQuery(
      "GetAccount",
      "b5ad6715b375f0a4c5347979f1237364025b78028b90a8a618e9b1e8036b26ef"
    ),
    HomeFeedSdui: defineQuery(
      "HomeFeedSdui",
      "03d0ec0f2674005fe6c9777f952bd063ea2236527794344d4579fec8a669bea0"
    ),
    PopularFeedSdui: defineQuery(
      "PopularFeedSdui",
      "effee8db2d66287bea4e08a3ccf3a5fcb2db245c363be6fe50a3ba01e9962a24"
    ),
    SubredditFeedSdui: defineQuery(
      "SubredditFeedSdui",
      "45faffc9969af3d623a079e279c9d9a535b6f877809426a9a8ed203f046a23f0"
    ),
    CustomFeedSdui: defineQuery(
      "CustomFeedSdui",
      "5a7d82da6ae429dcc26d7e7f0530c09dabc27f140db52c44312d6c9a5fac5a04"
    ),
    PostsByIds: defineQuery(
      "PostsByIds",
      "b210ea1d852cdc2c25d9bff2d9fa8a406e1a968f36392798812f336694ac27f4"
    ),
    PostComments: defineQuery(
      "PostComments",
      "8a25ae56c1d4813102f4eded0c427b99f46f6a63f77630e78767f27ef5186f1f"
    ),
    LiveCommentsByIds: defineQuery(
      "LiveCommentsByIds",
      "f6ea957fbe5df4386492b6f153c90e8f0f3d2d3556e908e4e4eb9c5afdb1ffa1"
    ),
    UserSubreddits: defineQuery(
      "UserSubreddits",
      "333abc2dc448cbfa598f984225c4a05a69c70db0ed55d88a33a526d5403389ef"
    ),
    MyAuthoredMultireddits: defineQuery(
      "MyAuthoredMultireddits",
      "39752da7022860e18d1b899324d28ee4cd2571e07f8fa2049a6905d525e4f9b7"
    ),
    UserProfile: defineQuery(
      "UserProfile",
      "a05c628c5469c6b107c85988a8b1d0b79a2e7b6150ebd3a449c67e226e975ddc"
    ),
    SubmittedPostsFeedSdui: defineQuery(
      "SubmittedPostsFeedSdui",
      "d973adb1955e30c12e200bd2dbe843172276aebbae0ff1a8dda76f0ad19a0605"
    ),
    SubmittedComments: defineQuery(
      "SubmittedComments",
      "e1b37f521fb40af2120946b70e7fbf6a3d924db2abaf28ff2164d4cfacca28db"
    ),
    SavedPostsFeedSdui: defineQuery(
      "SavedPostsFeedSdui",
      "929e762251408c04a8734d2ba51128c733dbabad9b8bbb313f919e2fd3ae54ce"
    ),
    UpvotedPosts: defineQuery(
      "UpvotedPosts",
      "4997de5649516763ab57f3f70eeba4c7638978c8613fc81c3212b1b5dbd0497e"
    ),
    SearchPosts: defineQuery(
      "SearchPosts",
      "c3d31b88bfa15180fdcd0c8f6f13b8c0e131d0c981c9b9c8a7c537ddd0ed3348"
    ),
    SearchPeople: defineQuery(
      "SearchPeople",
      "db3607c1a7deea8441614a053c5f434f60da0c8c931db952f819a59d534d9743"
    ),
    CommunityPickerSearchPaginated: defineQuery(
      "CommunityPickerSearchPaginated",
      "b58025ad0c98bdb93e9dc1db909accf440573bd7d3a48d2c73a02e96d33f1943"
    ),
    ExploreFeedSdui: defineQuery(
      "ExploreFeedSdui",
      "78c98e9b4f7845ebe3bd5a22f614a84fb77b9e0bd527a73bbf1eb4a8b348183e"
    ),
    GetInboxNotificationFeedV2: defineQuery(
      "GetInboxNotificationFeedV2",
      "bfb3b015837f416e9ceb15d8c8082cd6bfc727124e8ac969eb25332c331ee614"
    )
  };
  var GET_ACCOUNT_VARIABLES = {
    includePremiumAvatarTreatment: false,
    includeBrandToolsStatus: false,
    includePostFlairTemplates: false,
    includeRedditHandleInfo: false,
    includeVerificationStatus: false,
    includeHumanVerificationActionNeeded: false
  };
  var POSTS_BY_IDS_VARIABLES = {
    includeAwards: true,
    includeSubredditInPosts: true,
    includePcpV2InPosts: true,
    includePostStats: true,
    includeDeletedPosts: true,
    includeCurrentUserAwards: false,
    includeStillMediaAltText: true,
    includeExtraStillResolutions: true,
    includeExtendedVideoAsset: false,
    includePlaybackMp4s: true,
    includeMuxedMp4s: true,
    includeDevvitData: true,
    includeCommunityStatus: true,
    includeIsModRemovedContentReadAllowed: true,
    includeVideoPlaybackInComments: false,
    includeUnavailablePostReason: true,
    commentId: "",
    includeCommentId: false,
    includePredictedRemovalReasons: true,
    includeSubredditBackgroundColor: true,
    includeOverlayData: true,
    includeCtaEnrichedPageTitle: true,
    includePlaCards: true,
    includePlaCardThumbnail: false,
    includeWebviewPrefetchField: true,
    includeAdBrowserDestinationField: true,
    includeCollectionsHeroCard: true,
    includeGalleryAdUrl: true,
    includeCtaMediaColor: true,
    includeFollowedForNotificationsStatus: true,
    includeRedditHandleInfo: true,
    includeVerificationStatus: true,
    skipModerationInfo: false,
    includeIsReceivingPostReplies: false,
    includeIsActiveComments: true,
    includeMediaSynthesis: true,
    skipRedditPlayPlaybackMp4s: true,
    includeLinkPreviewTitle: false,
    includeInterestTags: false,
    includePostTombstone: true,
    includeAutomatedFeedback: false
  };
  var POST_FRAGMENT_VARIABLES = {
    includeSubredditInPosts: true,
    includeAwards: true,
    includePostStats: true,
    includeCurrentUserAwards: false,
    includeStillMediaAltText: true,
    includeExtraStillResolutions: true,
    includeExtendedVideoAsset: false,
    includePlaybackMp4s: true,
    includeMuxedMp4s: true,
    includeDevvitData: true,
    includeCommunityStatus: true,
    includeIsModRemovedContentReadAllowed: true,
    includeVideoPlaybackInComments: false,
    includeSubredditBackgroundColor: true,
    includeOverlayData: true,
    includeCtaEnrichedPageTitle: true,
    includePlaCards: true,
    includePlaCardThumbnail: false,
    includeWebviewPrefetchField: true,
    includeAdBrowserDestinationField: true,
    includeCollectionsHeroCard: true,
    includeGalleryAdUrl: true,
    includeCtaMediaColor: true,
    includeFollowedForNotificationsStatus: true,
    includePredictedRemovalReasons: true,
    includeRedditHandleInfo: true,
    includeVerificationStatus: true,
    skipModerationInfo: false,
    includeIsReceivingPostReplies: false,
    includeIsActiveComments: true,
    includeMediaSynthesis: true,
    skipRedditPlayPlaybackMp4s: true,
    includeLinkPreviewTitle: false
  };
  var COMMENT_FRAGMENT_VARIABLES = {
    includeAwards: false,
    includeCommentsHtmlField: false,
    includeIsGildable: false,
    includeModerationInfo: false,
    subredditUserPostEditingAllowed: false,
    includeExtendedVideoAsset: true,
    includePlaybackMp4s: true,
    includeMuxedMp4s: true,
    includeVideoPlaybackInComments: false,
    includeCommentViewStats: false,
    includePremiumAvatarTreatment: false,
    includeCommentFollowedForNotificationsStatus: false,
    includeCommentEntityHighlights: false,
    includeRedditHandleInfo: false,
    includeVerificationStatus: false
  };
  var POST_COMMENTS_VARIABLES = {
    ...COMMENT_FRAGMENT_VARIABLES,
    maxDepth: 10,
    count: 200,
    includeAdEligibility: false,
    isUserMod: false,
    skipPostInfoFragment: true,
    includeConsistencyToken: false,
    callerContext: { referrer: "FEED" }
  };
  function parseRetryAfter(headers) {
    const raw = headers["retry-after"]?.[0];
    if (!raw) return void 0;
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0 && seconds <= 604800) {
      return Math.ceil(seconds);
    }
    return void 0;
  }
  async function sendGqlRequest(operation, variables, token, userAgent) {
    try {
      return await flare.http.request({
        method: "POST",
        url: GQL_URL,
        authorization: { type: "bearer", token },
        headers: {
          Accept: "application/json",
          "User-Agent": userAgent
        },
        body: {
          type: "json",
          value: {
            operationName: operation.name,
            variables,
            extensions: {
              persistedQuery: {
                version: 1,
                sha256Hash: operation.hash
              }
            }
          }
        }
      });
    } catch (err) {
      if (isPluginError(err)) throw err;
      if (isHostBridgeNetworkError(err)) {
        throw pluginError(
          "Network",
          "error.network",
          "Unable to reach Reddit. Check your network or proxy settings."
        );
      }
      throw err;
    }
  }
  function parseGqlResponse(operation, response, origin) {
    if (response.status === 429) {
      throw pluginError(
        "RateLimited",
        "error.rateLimited",
        "Reddit rate-limited this request. Please try again shortly.",
        { retryAfterSeconds: parseRetryAfter(response.headers) }
      );
    }
    if (response.status === 401) {
      throw pluginError(
        "AuthenticationRequired",
        "error.authRequired",
        "Your Reddit session expired. Please sign in again."
      );
    }
    if (response.status === 403 && looksLikeChallengeResponse(response.status, response.body)) {
      throw pluginError(
        "ChallengeRequired",
        "error.challengeRequired",
        "Complete Reddit verification in the browser to continue.",
        { challenge: { url: `${origin}/` } }
      );
    }
    let parsed;
    try {
      parsed = JSON.parse(response.body);
    } catch {
      if (response.status === 403) {
        throw pluginError(
          "AuthenticationRequired",
          "error.authRequired",
          "Your Reddit session expired. Please sign in again."
        );
      }
      throw pluginError(
        "InvalidResponse",
        "error.invalidResponse",
        `Reddit returned a non-JSON response for ${operation.name} (HTTP ${response.status}).`
      );
    }
    if (response.status < 200 || response.status >= 300 || !parsed || parsed.data == null) {
      const firstError = parsed?.errors?.[0];
      const remoteCode = firstError?.extensions?.code;
      if (remoteCode === "UNAUTHENTICATED" || remoteCode === "FORBIDDEN") {
        throw pluginError(
          "AuthenticationRequired",
          "error.authRequired",
          "Your Reddit session expired. Please sign in again.",
          { remoteCode }
        );
      }
      throw pluginError(
        "Remote",
        "error.remote",
        firstError?.message || `Reddit ${operation.name} failed (HTTP ${response.status}).`,
        ...remoteCode ? [{ remoteCode }] : []
      );
    }
    if (typeof parsed.data !== "object" || Array.isArray(parsed.data)) {
      throw pluginError(
        "InvalidResponse",
        "error.invalidResponse",
        `Unexpected GraphQL data shape for ${operation.name}.`
      );
    }
    return parsed.data;
  }
  async function gqlWithToken(operation, variables, token, userAgent, origin) {
    const response = await sendGqlRequest(operation, variables, token, userAgent);
    return parseGqlResponse(operation, response, origin);
  }
  async function gql(operation, variables, context) {
    const session = await getValidAccountSession(context);
    let response = await sendGqlRequest(
      operation,
      variables,
      session.tokenV2,
      session.credential.userAgent
    );
    if (response.status === 401 || response.status === 403) {
      const refreshed = await getValidAccountSession(context, {
        forceRefresh: true,
        failedToken: session.tokenV2
      });
      response = await sendGqlRequest(
        operation,
        variables,
        refreshed.tokenV2,
        refreshed.credential.userAgent
      );
    } else if (response.status >= 500 && operation.retry) {
      response = await sendGqlRequest(
        operation,
        variables,
        session.tokenV2,
        session.credential.userAgent
      );
    }
    return parseGqlResponse(operation, response, context.origin);
  }
  function extractSduiPostIds(edges) {
    if (!Array.isArray(edges)) return [];
    const ids = [];
    const seen = /* @__PURE__ */ new Set();
    for (const edge of edges) {
      const node = edge?.node;
      if (!node || node.adPayload) continue;
      const candidate = node.groupId ?? node.id;
      if (typeof candidate === "string" && candidate.startsWith("t3_") && !seen.has(candidate)) {
        seen.add(candidate);
        ids.push(candidate);
      }
    }
    return ids;
  }
  function isRenderablePost(node) {
    if (!node || typeof node !== "object") return false;
    const typename = node.__typename;
    return typename === "SubredditPost" || typename === "ProfilePost" || typename === "DeletedSubredditPost";
  }
  async function fetchPostsByIds(ids, context) {
    if (!ids.length) return [];
    const data = await gql(
      OPS.PostsByIds,
      { ...POSTS_BY_IDS_VARIABLES, ids: [...ids] },
      context
    );
    const raw = Array.isArray(data.postsInfoByIds) ? data.postsInfoByIds : [];
    return raw.filter(isRenderablePost);
  }
  async function fetchPostInfosByIds(ids, context) {
    if (!ids.length) return [];
    const data = await gql(
      OPS.PostsByIds,
      { ...POSTS_BY_IDS_VARIABLES, ids: [...ids] },
      context
    );
    return Array.isArray(data.postsInfoByIds) ? data.postsInfoByIds : [];
  }
  async function fetchCommentsByIds(ids, context) {
    const result = /* @__PURE__ */ new Map();
    if (!ids.length) return result;
    const data = await gql(
      OPS.LiveCommentsByIds,
      { ...COMMENT_FRAGMENT_VARIABLES, ids: [...ids] },
      context
    );
    const list = Array.isArray(data.commentsByIds) ? data.commentsByIds : [];
    for (const item of list) {
      const rec = item;
      if (rec && rec.__typename === "Comment" && typeof rec.id === "string") {
        result.set(rec.id, rec);
      }
    }
    return result;
  }
  async function fetchSduiFeedPage(operation, variables, cursor, context) {
    const reqVars = {
      ...variables,
      ...cursor ? { after: base64Encode(cursor) } : {}
    };
    const data = await gql(operation, reqVars, context);
    const root = Object.values(data)[0];
    const ids = extractSduiPostIds(root?.elements?.edges);
    if (!ids.length) {
      return { posts: [], endReached: true };
    }
    const posts = await fetchPostsByIds(ids, context);
    const lastId = ids[ids.length - 1];
    const hasNext = root?.elements?.pageInfo?.hasNextPage !== false;
    return {
      posts,
      ...hasNext ? { nextCursor: lastId } : {},
      endReached: !hasNext
    };
  }
  async function fetchOldRedditFeedPage(path, cursor, context) {
    if (!context.approvedOrigins.includes(OLD_REDDIT_ORIGIN)) {
      throw pluginError(
        "Unsupported",
        "error.unsupported",
        "r/all requires access to old.reddit.com."
      );
    }
    const session = await getValidAccountSession(context);
    const sep = path.includes("?") ? "&" : "?";
    const url = `${OLD_REDDIT_ORIGIN}${path}${cursor ? `${sep}after=${encodeURIComponent(cursor)}` : ""}`;
    let response;
    try {
      response = await flare.http.request({
        method: "GET",
        url,
        redirect: "manual",
        headers: {
          "User-Agent": session.credential.userAgent,
          Accept: "text/html,application/xhtml+xml"
        },
        cookies: toCookieEntries(session.credential.cookies)
      });
    } catch (err) {
      if (isPluginError(err)) throw err;
      if (isHostBridgeNetworkError(err)) {
        throw pluginError(
          "Network",
          "error.network",
          "Unable to reach Reddit. Check your network or proxy settings."
        );
      }
      throw err;
    }
    if (response.redirectUrl && response.redirectUrl.includes("/login") || response.url && response.url.includes("/login")) {
      throw pluginError(
        "AuthenticationRequired",
        "error.authRequired",
        "Your Reddit session expired. Please sign in again."
      );
    }
    if (response.status === 429) {
      throw pluginError(
        "RateLimited",
        "error.rateLimited",
        "Reddit rate-limited this request. Please try again shortly.",
        { retryAfterSeconds: parseRetryAfter(response.headers) }
      );
    }
    if (looksLikeChallengeResponse(response.status, response.body)) {
      throw pluginError(
        "ChallengeRequired",
        "error.challengeRequired",
        "Complete Reddit verification in the browser to continue.",
        { challenge: { url: `${context.origin}/` } }
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw pluginError(
        "Remote",
        "error.remote",
        `old.reddit.com returned HTTP ${response.status}.`
      );
    }
    const ids = [];
    const seen = /* @__PURE__ */ new Set();
    const regex = /<div class=" thing[^>]*>/g;
    let match;
    while ((match = regex.exec(response.body)) !== null) {
      const tag = match[0];
      if (tag.includes('data-promoted="true"')) continue;
      const idMatch = tag.match(/data-fullname="(t3_\w+)"/);
      const fullname = idMatch?.[1];
      if (fullname && !seen.has(fullname)) {
        seen.add(fullname);
        ids.push(fullname);
      }
    }
    if (!ids.length) {
      return { posts: [], endReached: true };
    }
    const posts = await fetchPostsByIds(ids, context);
    return {
      posts,
      nextCursor: ids[ids.length - 1],
      endReached: false
    };
  }

  // src/richtext.ts
  var FORMATS = [
    [1, "strong"],
    [2, "em"],
    [8, "del"],
    [32, "sup"],
    [64, "code"]
  ];
  var MEDIA_SIZES = ["xxxlarge", "xxlarge", "xlarge", "large", "medium", "small"];
  function wrapFormats(html, bits) {
    let result = html;
    for (let i = FORMATS.length - 1; i >= 0; i--) {
      const [bit, tag] = FORMATS[i];
      if (bits & bit) result = `<${tag}>${result}</${tag}>`;
    }
    return result;
  }
  function renderFormatted(node, render) {
    const chars = Array.from(node.t ?? "");
    const slice = (from, to) => chars.slice(from, to).join("");
    const ranges = [...node.f ?? []].sort((a, b) => a[1] - b[1]);
    let html = "";
    let position = 0;
    for (const [bits, start, length] of ranges) {
      if (start > position) html += render(slice(position, start));
      html += wrapFormats(render(slice(start, start + length)), bits);
      position = Math.max(position, start + length);
    }
    if (position < chars.length) html += render(slice(position));
    return html;
  }
  function pickMediaUrl(asset, origin) {
    if (!asset) return void 0;
    for (const size of MEDIA_SIZES) {
      const source = asset[size];
      const url = sanitizeHttpsUrl(source?.url, origin);
      if (url) return url;
    }
    return sanitizeHttpsUrl(asset.url, origin);
  }
  function renderMediaNode(node, ctx) {
    const id = node.id;
    if (!id) return "";
    if (node.e === "video") {
      const thing = escapeHtml(ctx.thingId ?? id);
      const url2 = `${ctx.origin}/link/${thing}/video/${escapeHtml(id)}/player`;
      return `<a href="${url2}">[Video]</a>`;
    }
    if (id.startsWith("giphy|")) {
      const giphyId = id.split("|")[1];
      if (giphyId) {
        const url2 = `https://giphy.com/gifs/${escapeHtml(giphyId)}`;
        return `<a href="${url2}">[GIF]</a>`;
      }
      return "";
    }
    const url = pickMediaUrl(ctx.media.get(id), ctx.origin);
    if (!url) return "";
    return `<img src="${escapeHtml(url)}" alt="">`;
  }
  function renderInline(nodes, ctx) {
    if (!Array.isArray(nodes)) return "";
    return nodes.map((node) => {
      if (!node || typeof node !== "object") return "";
      switch (node.e) {
        case "text":
          return renderFormatted(node, escapeHtml);
        case "link": {
          const href = sanitizeHttpsUrl(node.u, ctx.origin);
          if (!href) return renderFormatted(node, escapeHtml);
          return renderFormatted(
            node,
            (text) => `<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>`
          );
        }
        case "r/":
        case "u/": {
          const label = `${node.e}${node.t ?? ""}`;
          const href = `${ctx.origin}/${escapeHtml(label)}`;
          return `<a href="${href}">${escapeHtml(label)}</a>`;
        }
        case "spoilertext":
          return `<span>[Spoiler: ${renderInline(node.c, ctx)}]</span>`;
        case "br":
          return "<br>";
        case "gif":
        case "img":
        case "video":
          return renderMediaNode(node, ctx);
        default:
          return escapeHtml(node.t ?? "");
      }
    }).join("");
  }
  function renderTable(node, ctx) {
    const headers = Array.isArray(node.h) ? node.h : [];
    const head = headers.map((cell) => `<th>${renderInline(cell?.c, ctx)}</th>`).join("");
    const rows = (Array.isArray(node.c) ? node.c : []).map(
      (row) => `<tr>${(Array.isArray(row) ? row : []).map((cell) => `<td>${renderInline(cell?.c, ctx)}</td>`).join("")}</tr>`
    ).join("");
    return `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
  }
  function renderBlocks(nodes, ctx) {
    if (!Array.isArray(nodes)) return "";
    return nodes.map((node) => {
      if (!node || typeof node !== "object") return "";
      switch (node.e) {
        case "par":
          return `<p>${renderInline(node.c, ctx)}</p>`;
        case "h": {
          const level = Math.min(Math.max(Number(node.l) || 1, 1), 6);
          return `<h${level}>${renderInline(node.c, ctx)}</h${level}>`;
        }
        case "blockquote":
          return `<blockquote>${renderBlocks(node.c, ctx)}</blockquote>`;
        case "list": {
          const tag = node.o ? "ol" : "ul";
          return `<${tag}>${renderBlocks(node.c, ctx)}</${tag}>`;
        }
        case "li": {
          const children = Array.isArray(node.c) ? node.c : [];
          return children.length === 1 && children[0]?.e === "par" ? `<li>${renderInline(children[0].c, ctx)}</li>` : `<li>${renderBlocks(children, ctx)}</li>`;
        }
        case "code": {
          const lines = (Array.isArray(node.c) ? node.c : []).map(
            (line) => line?.t ?? ""
          );
          return `<pre><code>${escapeHtml(lines.join("\n"))}</code></pre>`;
        }
        case "hr":
          return "<hr>";
        case "table":
          return renderTable(node, ctx);
        case "img":
        case "gif":
        case "video":
          return `<p>${renderMediaNode(node, ctx)}</p>`;
        default:
          return Array.isArray(node.c) ? `<p>${renderInline(node.c, ctx)}</p>` : node.t ? `<p>${escapeHtml(node.t)}</p>` : "";
      }
    }).join("");
  }
  function markdownToPlainHtml(markdown) {
    return markdown.split(/\n{2,}/).filter((paragraph) => paragraph.trim()).map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`).join("");
  }
  function contentToHtml(content, origin, thingId) {
    if (!content) return "";
    const media = /* @__PURE__ */ new Map();
    for (const asset of content.richtextMedia ?? []) {
      if (asset?.id) media.set(asset.id, asset);
    }
    let body = "";
    if (typeof content.richtext === "string" && content.richtext.trim()) {
      try {
        const parsed = JSON.parse(content.richtext);
        const doc = parsed?.document;
        if (Array.isArray(doc)) {
          body = renderBlocks(doc, { media, origin, thingId });
        }
      } catch {
        body = "";
      }
    }
    if (!body && typeof content.markdown === "string" && content.markdown.trim()) {
      body = markdownToPlainHtml(content.markdown);
    }
    return body.replace(/<\/(strong|em|del|sup|code)><\1>/g, "");
  }

  // src/mappers.ts
  var STILL_SIZES = [
    "small",
    "medium",
    "large",
    "midlarge480",
    "xlarge",
    "xlargePlus720",
    "xxlarge",
    "xxxlarge",
    "source"
  ];
  var ASSET_SIZES = [
    "small",
    "medium",
    "large",
    "xlarge",
    "xxlarge",
    "xxxlarge"
  ];
  function asRecord(value) {
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  }
  function asString(value) {
    return typeof value === "string" && value.trim() ? value.trim() : void 0;
  }
  function cleanIconUrl(raw, origin) {
    if (typeof raw !== "string" || !raw.trim()) return void 0;
    const cleaned = raw.trim().split("?")[0] ?? raw.trim();
    return sanitizeHttpsUrl(cleaned, origin);
  }
  function pickUserAvatar(obj, origin) {
    if (!obj) return void 0;
    const profile = asRecord(obj.profile) ?? asRecord(obj.profileInfo);
    const styles = asRecord(profile?.styles);
    const legacyIcon = asRecord(styles?.legacyIcon);
    const snoovatar = asRecord(obj.snoovatarIcon);
    const icon = asRecord(obj.icon);
    return sanitizeHttpsUrl(snoovatar?.url, origin) ?? sanitizeHttpsUrl(icon?.url, origin) ?? sanitizeHttpsUrl(obj.snoovatarIcon, origin) ?? sanitizeHttpsUrl(obj.icon, origin) ?? sanitizeHttpsUrl(obj.avatarImage, origin) ?? sanitizeHttpsUrl(styles?.icon, origin) ?? sanitizeHttpsUrl(legacyIcon?.url, origin);
  }
  function pickUserBanner(obj, origin) {
    if (!obj) return void 0;
    const profile = asRecord(obj.profile) ?? asRecord(obj.profileInfo);
    const styles = asRecord(profile?.styles);
    return sanitizeHttpsUrl(styles?.bannerBackgroundImage, origin);
  }
  function mapAuthorProfile(authorInfo, origin) {
    const info = asRecord(authorInfo);
    const name = asString(info?.name);
    if (!name || name === "[deleted]" || name === "[removed]") return void 0;
    const host = hostFromOrigin(origin);
    const avatarUrl = pickUserAvatar(info, origin);
    return {
      key: { id: name.toLowerCase(), host },
      handle: name,
      displayName: name,
      ...avatarUrl ? { avatarUrl } : {},
      url: `${origin}/user/${encodeURIComponent(name)}`
    };
  }
  function mapRedditorProfile(redditor, origin, extraCreatedAt) {
    const host = hostFromOrigin(origin);
    const name = asString(redditor.name) ?? "reddit_user";
    const profileObj = asRecord(redditor.profile) ?? asRecord(redditor.profileInfo);
    const karma = asRecord(redditor.karma);
    const postKarma = nonNegativeInt(karma?.fromPosts ?? karma?.total);
    const commentKarma = nonNegativeInt(karma?.fromComments);
    const displayName = asString(profileObj?.title) ?? name;
    const descriptionText = asString(profileObj?.publicDescriptionText) ?? asString(profileObj?.description);
    const avatarUrl = pickUserAvatar(redditor, origin);
    const bannerUrl = pickUserBanner(redditor, origin);
    const createdRaw = extraCreatedAt ?? profileObj?.createdAt ?? redditor.createdAt;
    const createdIso = createdRaw ? normalizeIsoTime(createdRaw) : void 0;
    const fields = [];
    if (karma?.fromPosts !== void 0 || karma?.total !== void 0) {
      fields.push({
        name: "Post Karma",
        value: { format: "plain", value: String(postKarma) }
      });
    }
    if (karma?.fromComments !== void 0) {
      fields.push({
        name: "Comment Karma",
        value: { format: "plain", value: String(commentKarma) }
      });
    }
    if (createdIso) {
      fields.push({
        name: "Cake Day",
        value: { format: "plain", value: createdIso.slice(0, 10) }
      });
    }
    return {
      key: { id: name.toLowerCase(), host },
      handle: name,
      displayName,
      ...avatarUrl ? { avatarUrl } : {},
      ...bannerUrl ? { bannerUrl } : {},
      ...descriptionText ? { description: { format: "plain", value: descriptionText } } : {},
      url: `${origin}/user/${encodeURIComponent(name)}`,
      ...fields.length ? { fields } : {}
    };
  }
  function toRawHlsPlaylist(url) {
    return url.replace(
      /^(https:\/\/v\.redd\.it\/\w+\/)HLSPlaylist\.m3u8.*$/,
      "$1HLSPlaylist%2Em3u8"
    );
  }
  function extractBestImageSource(container, sizes, origin) {
    const candidates = [];
    const seen = /* @__PURE__ */ new Set();
    for (const size of sizes) {
      const entry = asRecord(container[size]);
      const url = sanitizeHttpsUrl(entry?.url, origin);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const dims = asRecord(entry?.dimensions);
      const width = typeof dims?.width === "number" && dims.width > 0 ? Math.floor(dims.width) : void 0;
      const height = typeof dims?.height === "number" && dims.height > 0 ? Math.floor(dims.height) : void 0;
      candidates.push({ url, width, height });
    }
    const directUrl = sanitizeHttpsUrl(container.url, origin);
    if (directUrl && !seen.has(directUrl)) {
      const width = typeof container.width === "number" && container.width > 0 ? Math.floor(container.width) : void 0;
      const height = typeof container.height === "number" && container.height > 0 ? Math.floor(container.height) : void 0;
      candidates.push({ url: directUrl, width, height });
    }
    if (!candidates.length) return null;
    const best = candidates[candidates.length - 1];
    const preview = candidates.length > 1 ? candidates[Math.min(2, candidates.length - 2)] : void 0;
    return {
      url: best.url,
      ...preview && preview.url !== best.url ? { previewUrl: preview.url } : {},
      ...best.width ? { width: best.width } : {},
      ...best.height ? { height: best.height } : {}
    };
  }
  function extractMediaFromPost(post, postId, origin) {
    const mediaList = [];
    const gallery = asRecord(post.gallery);
    const galleryItems = Array.isArray(gallery?.items) ? gallery.items : [];
    if (galleryItems.length) {
      for (let i = 0; i < galleryItems.length; i++) {
        const item = asRecord(galleryItems[i]);
        const asset = asRecord(item?.media);
        if (!asset) continue;
        const best = extractBestImageSource(asset, ASSET_SIZES, origin);
        if (!best) continue;
        const caption = asString(item?.caption);
        mediaList.push({
          id: `${postId}-gallery-${i}`,
          type: "image",
          url: best.url,
          ...best.previewUrl ? { previewUrl: best.previewUrl } : {},
          ...best.width ? { width: best.width } : {},
          ...best.height ? { height: best.height } : {},
          ...caption ? { description: caption } : {}
        });
      }
      if (mediaList.length) return mediaList;
    }
    const mediaObj = asRecord(post.media);
    const stillObj = asRecord(mediaObj?.still);
    const stillBest = stillObj ? extractBestImageSource(stillObj, STILL_SIZES, origin) : null;
    const streaming = asRecord(mediaObj?.streaming);
    const rawHls = sanitizeHttpsUrl(streaming?.hlsUrl, origin);
    if (rawHls) {
      const hlsUrl = toRawHlsPlaylist(rawHls);
      const isGif = streaming?.isGif === true;
      const playbackMp4 = sanitizeHttpsUrl(asRecord(streaming?.playbackMp4)?.url, origin) ?? sanitizeHttpsUrl(streaming?.fallbackUrl, origin);
      const dims = asRecord(streaming?.dimensions);
      const width = (typeof dims?.width === "number" && dims.width > 0 ? Math.floor(dims.width) : void 0) ?? stillBest?.width;
      const height = (typeof dims?.height === "number" && dims.height > 0 ? Math.floor(dims.height) : void 0) ?? stillBest?.height;
      const durationSec = typeof streaming?.duration === "number" && streaming.duration > 0 ? streaming.duration : void 0;
      mediaList.push({
        id: `${postId}-video-0`,
        type: isGif ? "gif" : "video",
        url: isGif && playbackMp4 ? playbackMp4 : hlsUrl,
        ...stillBest?.url ? { previewUrl: stillBest.url } : {},
        ...width ? { width } : {},
        ...height ? { height } : {},
        ...durationSec ? { durationMillis: Math.floor(durationSec * 1e3) } : {},
        ...playbackMp4 && !isGif ? { downloadUrl: playbackMp4 } : {}
      });
      return mediaList;
    }
    const animated = asRecord(mediaObj?.animated);
    const animatedMp4 = sanitizeHttpsUrl(asRecord(animated?.mp4_source)?.url, origin) ?? sanitizeHttpsUrl(asRecord(animated?.mp4_xxxlarge)?.url, origin);
    if (animatedMp4) {
      mediaList.push({
        id: `${postId}-gif-0`,
        type: "gif",
        url: animatedMp4,
        ...stillBest?.url ? { previewUrl: stillBest.url } : {},
        ...stillBest?.width ? { width: stillBest.width } : {},
        ...stillBest?.height ? { height: stillBest.height } : {}
      });
      return mediaList;
    }
    const postUrl = sanitizeHttpsUrl(post.url, origin);
    if (postUrl && postUrl.includes("imgur.com") && postUrl.endsWith(".gifv")) {
      mediaList.push({
        id: `${postId}-gifv-0`,
        type: "gif",
        url: postUrl.replace(/\.gifv$/, ".mp4"),
        ...stillBest?.url ? { previewUrl: stillBest.url } : {}
      });
      return mediaList;
    }
    if (stillBest) {
      const altText = asString(stillObj?.altText);
      mediaList.push({
        id: `${postId}-image-0`,
        type: "image",
        url: stillBest.url,
        ...stillBest.previewUrl ? { previewUrl: stillBest.previewUrl } : {},
        ...stillBest.width ? { width: stillBest.width } : {},
        ...stillBest.height ? { height: stillBest.height } : {},
        ...altText ? { description: altText } : {}
      });
    }
    return mediaList;
  }
  function isRedditInternalUrl(url) {
    return /^https:\/\/([a-z0-9-]+\.)?(reddit\.com|redd\.it)(\/|$)/i.test(url);
  }
  function extractPoll(post, postId) {
    const poll = asRecord(post.poll);
    const rawOptions = Array.isArray(poll?.options) ? poll.options : [];
    if (rawOptions.length < 2) return void 0;
    const options = [];
    for (const item of rawOptions) {
      const rec = asRecord(item);
      const title = asString(rec?.text);
      if (!title) continue;
      options.push({
        title,
        ...rec?.voteCount !== void 0 ? { votesCount: nonNegativeInt(rec.voteCount) } : {}
      });
    }
    if (options.length < 2) return void 0;
    const expiresAt = poll?.votingEndTimestamp ? normalizeIsoTime(poll.votingEndTimestamp) : void 0;
    return {
      id: `${postId}-poll`,
      options,
      enabled: false,
      ...expiresAt ? { expiresAt } : {}
    };
  }
  function formatAuthorFlairText(authorFlair) {
    const flair = asRecord(authorFlair);
    if (!flair) return void 0;
    if (typeof flair.richtext === "string" && flair.richtext.trim()) {
      try {
        const parts = JSON.parse(flair.richtext);
        if (Array.isArray(parts)) {
          const text = parts.filter((p) => p?.e === "text" && typeof p.t === "string").map((p) => String(p.t).trim()).filter(Boolean).join(" ");
          if (text) return text;
        }
      } catch {
      }
    }
    return asString(flair.text);
  }
  function buildPostSubtitle(subreddit, postFlairText, badges) {
    const parts = [];
    if (subreddit) {
      parts.push(subreddit.startsWith("u_") ? `u/${subreddit.slice(2)}` : `r/${subreddit}`);
    }
    if (postFlairText) parts.push(postFlairText);
    if (badges?.length) parts.push(...badges);
    return parts.join(" \xB7 ");
  }
  function mapPostToTimelinePost(rawPost, origin, options, scoped = false, depth = 0) {
    const host = hostFromOrigin(origin);
    const fullname = asString(rawPost.id) ?? "t3_unknown";
    const shortId = stripPrefix(fullname, "t3_");
    const isDeleted = rawPost.__typename === "DeletedSubredditPost";
    const community = asRecord(rawPost.subreddit) ?? asRecord(rawPost.profile);
    const subreddit = asString(community?.name) ?? "";
    const permalinkPath = asString(rawPost.permalink) ?? (subreddit ? `/r/${subreddit}/comments/${shortId}/` : `/comments/${shortId}/`);
    const canonicalUrl = sanitizeHttpsUrl(permalinkPath, origin) ?? `${origin}/comments/${shortId}/`;
    const title = asString(rawPost.postTitle) ?? asString(rawPost.title) ?? "";
    const bodyHtml = isDeleted ? "<p>[deleted]</p>" : contentToHtml(asRecord(rawPost.content), origin, shortId);
    const htmlParts = [];
    if (title) {
      htmlParts.push(`<p><strong>${escapeHtml(title)}</strong></p>`);
    }
    if (bodyHtml) {
      htmlParts.push(bodyHtml);
    }
    const contentValue = htmlParts.join("") || `<p>${escapeHtml(canonicalUrl)}</p>`;
    const media = isDeleted ? [] : extractMediaFromPost(rawPost, shortId, origin);
    const postUrl = sanitizeHttpsUrl(rawPost.url, origin);
    let card;
    if (!isDeleted && postUrl && !rawPost.isSelfPost && !isRedditInternalUrl(postUrl) && !media.some((m) => m.type === "video" || m.type === "gif")) {
      const cardMedia = media.length === 1 && media[0].type === "image" ? media[0] : void 0;
      card = {
        title: title || postUrl,
        url: postUrl,
        ...cardMedia ? { media: cardMedia } : {}
      };
    }
    const flairObj = asRecord(rawPost.flair);
    const postFlairText = asString(flairObj?.text);
    const badges = [];
    if (rawPost.isStickied === true) badges.push("Pinned");
    if (rawPost.isLocked === true) badges.push("Locked");
    const authorSubtitle = buildPostSubtitle(scoped ? "" : subreddit, options.showPostFlair ? postFlairText : void 0, badges);
    const isNsfw = rawPost.isNsfw === true;
    const isSpoiler = rawPost.isSpoiler === true;
    const spoilerLabels = [];
    if (isNsfw) spoilerLabels.push("NSFW");
    if (isSpoiler) spoilerLabels.push("Spoiler");
    const author = isDeleted ? void 0 : mapAuthorProfile(rawPost.authorInfo, origin);
    const score = nonNegativeInt(rawPost.score);
    const repliesCount = nonNegativeInt(rawPost.commentCount);
    const poll = isDeleted ? void 0 : extractPoll(rawPost, shortId);
    const post = {
      key: { id: scoped ? "sub:" + shortId : shortId, host },
      ...scoped ? { target: { type: "post", key: { id: shortId, host } } } : {},
      ...author ? { author } : {},
      createdAt: normalizeIsoTime(rawPost.createdAt),
      content: { format: "html", value: contentValue },
      url: canonicalUrl,
      ...media.length && !card?.media ? { media } : {},
      ...card ? { card } : {},
      ...poll ? { poll } : {},
      ...isNsfw || isSpoiler ? { sensitive: true } : {},
      ...spoilerLabels.length ? { spoilerText: spoilerLabels.join(" \xB7 ") } : {},
      favouritesCount: score,
      repliesCount,
      actions: [
        { action: "Reply", enabled: false, count: repliesCount }
      ],
      // An omitted subtitle makes Flare repeat the federated handle.
      authorSubtitle
    };
    let presentation;
    if (depth < 1) {
      const crossRoot = asRecord(rawPost.crosspostRoot);
      const crossPost = asRecord(crossRoot?.post);
      if (crossPost && asString(crossPost.id) !== fullname) {
        const quoted = mapPostToTimelinePost(crossPost, origin, options, false, depth + 1);
        const source = asString(asRecord(crossPost.subreddit)?.name)?.toLowerCase();
        if (!isBlocked(quoted.post, options) && !(source && options.blockedCommunities.includes(source)) && !(options.hideNsfw && crossPost.isNsfw === true)) presentation = { quotes: [quoted.post] };
      }
    }
    return presentation ? { post, presentation } : { post };
  }
  function getDeletedCommentId(trees, index) {
    const depth = Number(trees[index]?.depth ?? 0);
    for (let j = index + 1; j < trees.length; j++) {
      const nextDepth = Number(trees[j]?.depth ?? 0);
      if (nextDepth <= depth) break;
      if (nextDepth === depth + 1 && typeof trees[j]?.parentId === "string") {
        return trees[j].parentId;
      }
    }
    return void 0;
  }
  function buildCommentForest(trees, rootFullname) {
    const root = {
      replies: []
    };
    if (!Array.isArray(trees) || !trees.length) return { comments: root.replies };
    const validTrees = trees.filter(
      (entry) => !!entry && typeof entry === "object"
    );
    if (!validTrees.length) return { comments: root.replies };
    let baseDepth = Infinity;
    for (const t of validTrees) {
      const d = Number(t.depth ?? 0);
      if (Number.isFinite(d) && d < baseDepth) baseDepth = d;
    }
    if (!Number.isFinite(baseDepth)) baseDepth = 0;
    const ancestors = [];
    for (let i = 0; i < validTrees.length; i++) {
      const tree = validTrees[i];
      const depth = Number(tree.depth ?? 0);
      const level = depth - baseDepth;
      const parent = level === 0 ? root : ancestors[level - 1];
      if (!parent) continue;
      const more = asRecord(tree.more);
      if (more && typeof more.cursor === "string" && more.cursor) {
        parent.loadMore = {
          count: nonNegativeInt(more.count),
          cursor: more.cursor
        };
        continue;
      }
      const node = asRecord(tree.node);
      if (!node) continue;
      const deleted = node.__typename !== "Comment" || node.isRemoved === true || !node.content;
      const rawId = asString(node.id) ?? getDeletedCommentId(validTrees, i) ?? `t1_deleted_${rootFullname}_${i}`;
      const fullname = rawId.startsWith("t1_") ? rawId : `t1_${rawId}`;
      const shortId = stripPrefix(fullname, "t1_");
      const commentNode = {
        id: shortId,
        fullname,
        raw: node,
        deleted,
        depth: level,
        replies: []
      };
      parent.replies.push(commentNode);
      ancestors[level] = commentNode;
      ancestors.length = level + 1;
    }
    return {
      comments: root.replies,
      ...root.loadMore ? { loadMore: root.loadMore } : {}
    };
  }
  function countDescendantReplies(node) {
    let total = node.replies.length + (node.loadMore?.count ?? 0);
    for (const child of node.replies) {
      total += countDescendantReplies(child);
    }
    return total;
  }
  function mapCommentToPostV1(raw, origin, postInfo, options = {}) {
    const host = hostFromOrigin(origin);
    const deleted = options.deleted ?? (raw.__typename !== "Comment" || raw.isRemoved === true || !raw.content);
    const fullname = options.fullname ?? asString(raw.id) ?? "t1_unknown";
    const shortId = stripPrefix(fullname, "t1_");
    const removedLabel = !raw.removedByCategory || raw.removedByCategory === "DELETED" ? "[deleted]" : "[removed]";
    const bodyHtml = deleted ? `<p>${removedLabel}</p>` : contentToHtml(asRecord(raw.content), origin, shortId) || "<p></p>";
    const author = deleted ? void 0 : mapAuthorProfile(raw.authorInfo, origin);
    const badges = [];
    if (raw.isOP === true) badges.push("OP");
    if (raw.distinguishedAs === "MODERATOR") badges.push("MOD");
    if (raw.isStickied === true) badges.push("Pinned");
    const flair = deleted ? void 0 : formatAuthorFlairText(raw.authorFlair);
    if (flair && options.showUserFlair !== false) badges.push(flair);
    const permalink = sanitizeHttpsUrl(raw.permalink, origin) ?? postInfo.permalink;
    const score = raw.isScoreHidden === true ? 0 : nonNegativeInt(raw.score);
    const repliesCount = options.directRepliesCount;
    return {
      key: { id: fullname, host },
      ...author ? { author } : {},
      createdAt: normalizeIsoTime(raw.createdAt),
      content: { format: "html", value: bodyHtml },
      url: permalink,
      ...options.replyToId ? { replyTo: { id: options.replyToId, host } } : {},
      favouritesCount: score,
      repliesCount,
      actions: [{ action: "Reply", enabled: false, count: repliesCount }],
      authorSubtitle: badges.join(" \xB7 ")
    };
  }
  function mapCommentTreeToTimelineItems(nodes, origin, postInfo, sortId, parentReplyToId, options) {
    return nodes.flatMap((node) => {
      const totalReplies = countDescendantReplies(node);
      const post = mapCommentToPostV1(node.raw, origin, postInfo, {
        showUserFlair: options.showUserFlair,
        deleted: node.deleted,
        fullname: node.fullname,
        replyToId: parentReplyToId,
        directRepliesCount: node.loadMore ? void 0 : node.replies.length
      });
      if (isBlocked(post, options)) {
        if (!totalReplies) return [];
        post.author = void 0;
        post.authorSubtitle = void 0;
        post.content = { format: "plain", value: "[blocked]" };
      }
      if (node.replies.length || node.loadMore) {
        const previewItems = [];
        for (const child of node.replies) {
          if (!options.showPreviews || previewItems.length === 2) break;
          const preview = mapCommentToPostV1(child.raw, origin, postInfo, {
            showUserFlair: options.showUserFlair,
            deleted: child.deleted,
            fullname: child.fullname,
            replyToId: node.fullname,
            directRepliesCount: child.loadMore ? void 0 : child.replies.length
          });
          if (!isBlocked(preview, options)) previewItems.push(preview);
        }
        const hasDeepOrMore = !!node.loadMore || node.replies.length > previewItems.length || node.replies.some((child) => child.replies.length > 0 || !!child.loadMore);
        const replyPreview = {
          items: previewItems,
          totalCount: Math.max(totalReplies, previewItems.length),
          ...hasDeepOrMore ? {
            target: {
              type: "timelinePage",
              pageId: "comment_replies",
              title: { key: "replies.pageTitle", fallback: "Replies" },
              parameters: {
                postId: postInfo.id,
                commentId: node.fullname,
                sort: sortId
              }
            }
          } : {}
        };
        return [{ type: "post", post, presentation: { replyPreview } }];
      }
      return [{ type: "post", post }];
    });
  }
  function mapStandaloneCommentToItem(raw, origin, postTitle, options) {
    const permalink = asString(raw.permalink) ?? "";
    const parts = parsePermalinkParts(permalink);
    const postId = parts.postId ?? "";
    const postPermalink = sanitizeHttpsUrl(
      permalink ? permalink.replace(/[^/]+\/?$/, "") : postId ? `/comments/${postId}/` : "/",
      origin
    ) ?? `${origin}/`;
    const postInfo = {
      id: postId,
      permalink: postPermalink
    };
    const post = mapCommentToPostV1(raw, origin, postInfo, {
      showUserFlair: options.showUserFlair,
      replyToId: postId || void 0
    });
    post.target = { type: "post", key: post.key };
    post.key = { ...post.key, id: "preview:" + post.key.id };
    if (postTitle) {
      const header = `<p><em>${escapeHtml(postTitle)}</em></p>`;
      post.content = {
        format: "html",
        value: `${header}${post.content.value}`
      };
    }
    return { type: "post", post };
  }
  function formatCount(count) {
    if (count >= 1e6) return `${(count / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
    if (count >= 1e3) return `${(count / 1e3).toFixed(1).replace(/\.0$/, "")}k`;
    return String(count);
  }
  function mapSubredditToFeedItem(sub, origin, chinese) {
    const descParts = [];
    if (sub.subscribers && sub.subscribers > 0) {
      descParts.push(`${formatCount(sub.subscribers)}${chinese ? " \u4F4D\u6210\u5458" : " members"}`);
    }
    if (sub.description) {
      descParts.push(sub.description);
    }
    return {
      type: "feed",
      feed: {
        url: sanitizeHttpsUrl(sub.url, origin) ?? `${origin}/r/${encodeURIComponent(sub.name)}/`,
        createdAt: (/* @__PURE__ */ new Date(0)).toISOString(),
        source: {
          name: chinese ? "Reddit \u793E\u533A" : "Reddit community",
          ...sub.iconUrl ? { iconUrl: sub.iconUrl } : {}
        },
        title: `r/${sub.name}`,
        ...descParts.length ? { description: { format: "plain", value: descParts.join(" \xB7 ") } } : {},
        target: {
          type: "timelinePage",
          pageId: "subreddit",
          title: { value: `r/${sub.name}` },
          parameters: {
            subreddit: sub.name
          }
        }
      }
    };
  }
  function parseSubredditNode(node, origin) {
    const name = asString(node.name);
    if (!name) return null;
    const styles = asRecord(node.styles);
    const legacyIcon = asRecord(styles?.legacyIcon);
    const iconUrl = cleanIconUrl(styles?.icon, origin) ?? cleanIconUrl(legacyIcon?.url, origin);
    return {
      id: stripPrefix(asString(node.id) ?? name, "t5_"),
      name,
      url: `${origin}/r/${encodeURIComponent(name)}/`,
      ...iconUrl ? { iconUrl } : {},
      ...asString(node.publicDescriptionText) ? { description: asString(node.publicDescriptionText) } : {},
      ...node.subscribersCount !== void 0 ? { subscribers: nonNegativeInt(node.subscribersCount) } : {}
    };
  }
  function mapNotificationItem(notification, origin, options) {
    const host = hostFromOrigin(origin);
    const item = mapStandaloneCommentToItem(notification.commentRaw, origin, notification.postTitle, options);
    if (item.type !== "post") return item;
    const createdAt = normalizeIsoTime(notification.sentAt, item.post.createdAt);
    const message = {
      key: { id: `notif-msg:${notification.id}`, host },
      createdAt,
      kind: notification.kind,
      ...item.post.author ? { actor: item.post.author } : {},
      target: item.post.target
    };
    return {
      type: "post",
      post: item.post,
      presentation: {
        ...item.presentation ?? {},
        message,
        notificationKey: { id: `notif:${notification.id}`, host }
      }
    };
  }

  // src/plugin.ts
  var PRODUCT_SURFACE = "android";
  var DEFAULT_PAGE_SIZE = 25;
  var COMMENT_SORT_MAP = {
    best: "CONFIDENCE",
    top: "TOP",
    new: "NEW",
    controversial: "CONTROVERSIAL",
    qa: "QA",
    old: "OLD"
  };
  var REPLY_NOTIFICATION_TYPES = /* @__PURE__ */ new Set([
    "POST_REPLY",
    "COMMENT_REPLY",
    "USERNAME_MENTION"
  ]);
  function asRecord2(value) {
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  }
  function asString2(value) {
    return typeof value === "string" && value.trim() ? value.trim() : void 0;
  }
  function cleanHandle(raw) {
    return raw.trim().replace(/^\/?(?:u|user)\//i, "").replace(/^@/, "");
  }
  async function toTimelineItems(posts, origin, community, preferences) {
    const options = preferences ?? await readOptions();
    const items = [];
    for (const raw of posts) {
      const sub = asString2(asRecord2(raw.subreddit)?.name)?.toLowerCase();
      const scoped = Boolean(community && sub === community.toLowerCase());
      if (!scoped && sub && options.blockedCommunities.includes(sub)) continue;
      if (options.hidePinned && raw.isStickied === true || options.hideNsfw && raw.isNsfw === true) continue;
      const mapped = mapPostToTimelinePost(raw, origin, options, scoped);
      if (!isBlocked(mapped.post, options)) items.push({ type: "post", ...mapped });
    }
    return items;
  }
  async function fetchSubredditFeed(subreddit, sort, time, cursor, context) {
    const cleanSub = subreddit.trim().replace(/^\/?r\//i, "");
    if (!cleanSub) {
      throw pluginError("NotFound", "error.notFound", "Subreddit name is missing.");
    }
    const options = await readOptions();
    if (!sort || sort === "hot") sort = options.communitySort;
    if (sort === "top") time = time || options.topTime;
    const lower = cleanSub.toLowerCase();
    if (lower === "popular") {
      const res2 = await fetchSduiFeedPage(
        OPS.PopularFeedSdui,
        { sort: sort.toUpperCase(), ...time ? { time: time.toUpperCase() } : {} },
        cursor,
        context
      );
      return {
        items: await toTimelineItems(res2.posts, context.origin),
        ...res2.nextCursor ? { olderCursor: res2.nextCursor } : {},
        endReached: res2.endReached
      };
    }
    if (lower === "all") {
      const path = `/r/all/${sort.toLowerCase()}/${time ? `?t=${encodeURIComponent(time.toLowerCase())}` : ""}`;
      const res2 = await fetchOldRedditFeedPage(path, cursor, context);
      return {
        items: await toTimelineItems(res2.posts, context.origin),
        ...res2.nextCursor ? { olderCursor: res2.nextCursor } : {},
        endReached: res2.endReached
      };
    }
    const res = await fetchSduiFeedPage(
      OPS.SubredditFeedSdui,
      {
        subredditName: cleanSub,
        sort: sort.toUpperCase(),
        ...time ? { time: time.toUpperCase() } : {}
      },
      cursor,
      context
    );
    return {
      items: await toTimelineItems(res.posts, context.origin, cleanSub, options),
      ...res.nextCursor ? { olderCursor: res.nextCursor } : {},
      endReached: res.endReached
    };
  }
  async function fetchMultiredditFeed(path, sort, time, cursor, context) {
    const cleanPath = path.trim();
    if (!cleanPath) {
      throw pluginError("NotFound", "error.notFound", "Custom feed path is missing.");
    }
    const res = await fetchSduiFeedPage(
      OPS.CustomFeedSdui,
      {
        path: cleanPath,
        sort: sort.toUpperCase(),
        ...time ? { time: time.toUpperCase() } : {}
      },
      cursor,
      context
    );
    return {
      items: await toTimelineItems(res.posts, context.origin),
      ...res.nextCursor ? { olderCursor: res.nextCursor } : {},
      endReached: res.endReached
    };
  }
  async function fetchExploreSubreddits(context, maxCount = 20) {
    const data = await gql(
      OPS.ExploreFeedSdui,
      { includeCarouselRecommendations: true },
      context
    );
    const feed = asRecord2(data.exploreFeedV1);
    const elements = asRecord2(feed?.elements);
    const edges = Array.isArray(elements?.edges) ? elements.edges : [];
    const groups = [];
    for (const edge of edges) {
      const node = asRecord2(asRecord2(edge)?.node);
      const recs = Array.isArray(node?.communityRecommendations) ? node.communityRecommendations : null;
      if (!recs) continue;
      const subs = [];
      for (const rec of recs) {
        const sub = asRecord2(asRecord2(rec)?.subreddit);
        if (sub && typeof sub.name === "string" && sub.name) {
          subs.push(sub);
        }
      }
      if (subs.length) groups.push(subs);
    }
    const picked = /* @__PURE__ */ new Map();
    for (let round = 0; picked.size < maxCount; round++) {
      let foundAny = false;
      for (const group of groups) {
        const rawSub = group[round];
        if (!rawSub) continue;
        foundAny = true;
        const parsed = parseSubredditNode(rawSub, context.origin);
        if (!parsed) continue;
        const key = parsed.name.toLowerCase();
        if (!picked.has(key)) {
          picked.set(key, parsed);
          if (picked.size >= maxCount) break;
        }
      }
      if (!foundAny) break;
    }
    return [...picked.values()];
  }
  function commentParent(id, origin) {
    return { id, permalink: origin + "/comments/" + id + "/" };
  }
  function canonicalKey(id) {
    return id.replace(/^(?:sub:|preview:)/, "");
  }
  async function loadPostCommentsPage(entityId, sortId, page, context) {
    entityId = canonicalKey(entityId);
    const sortType = COMMENT_SORT_MAP[sortId.toLowerCase()] ?? "CONFIDENCE";
    const cursor = page.direction === "older" ? page.cursor : void 0;
    if (entityId.startsWith("t1_")) {
      const commentMap = await fetchCommentsByIds([entityId], context);
      const focused = commentMap.get(entityId);
      const permalink = asString2(focused?.permalink) ?? "";
      const parts = parsePermalinkParts(permalink);
      if (!parts.postId) {
        return { items: [], endReached: true };
      }
      return await loadCommentRepliesPage(parts.postId, entityId, sortId, page, context);
    }
    const shortPostId = stripPrefix(entityId, "t3_");
    const fullname = `t3_${shortPostId}`;
    const postInfo = commentParent(shortPostId, context.origin);
    const [options, data] = await Promise.all([
      readOptions(),
      gql(
        OPS.PostComments,
        {
          ...POST_COMMENTS_VARIABLES,
          id: fullname,
          sortType,
          ...cursor ? { after: cursor } : {}
        },
        context
      )
    ]);
    const forest = asRecord2(asRecord2(data.postInfoById)?.commentForest);
    const parsed = buildCommentForest(forest?.trees, fullname);
    const items = mapCommentTreeToTimelineItems(
      parsed.comments,
      context.origin,
      postInfo,
      sortId,
      shortPostId,
      options
    );
    const nextCursor = parsed.loadMore?.cursor;
    return {
      items,
      ...nextCursor ? { olderCursor: nextCursor } : {},
      endReached: !nextCursor
    };
  }
  async function loadCommentRepliesPage(postId, commentFullname, sortId, page, context) {
    const shortPostId = stripPrefix(postId, "t3_");
    const fullname = `t3_${shortPostId}`;
    const normalizedComment = commentFullname.startsWith("t1_") ? commentFullname : `t1_${commentFullname}`;
    const sortType = COMMENT_SORT_MAP[sortId.toLowerCase()] ?? "CONFIDENCE";
    const cursor = page.direction === "older" ? page.cursor : void 0;
    const postInfo = commentParent(shortPostId, context.origin);
    const [options, data] = await Promise.all([
      readOptions(),
      gql(
        OPS.PostComments,
        cursor ? {
          ...POST_COMMENTS_VARIABLES,
          id: fullname,
          sortType,
          after: cursor
        } : {
          ...POST_COMMENTS_VARIABLES,
          id: fullname,
          sortType,
          focusedCommentContext: {
            commentId: normalizedComment,
            isFocusedThreadOnly: true,
            minDeepCommentParents: 0
          },
          numParents: 0
        },
        context
      )
    ]);
    const forest = asRecord2(asRecord2(data.postInfoById)?.commentForest);
    const parsed = buildCommentForest(forest?.trees, normalizedComment);
    if (!cursor) {
      const focusedNode = parsed.comments.find((c) => c.fullname === normalizedComment);
      if (!focusedNode) {
        return { items: [], endReached: true };
      }
      const items2 = mapCommentTreeToTimelineItems(
        focusedNode.replies,
        context.origin,
        postInfo,
        sortId,
        focusedNode.fullname,
        options
      );
      const nextCursor2 = focusedNode.loadMore?.cursor;
      return {
        items: items2,
        ...nextCursor2 ? { olderCursor: nextCursor2 } : {},
        endReached: !nextCursor2
      };
    }
    const items = mapCommentTreeToTimelineItems(
      parsed.comments,
      context.origin,
      postInfo,
      sortId,
      normalizedComment,
      options
    );
    const nextCursor = parsed.loadMore?.cursor;
    return {
      items,
      ...nextCursor ? { olderCursor: nextCursor } : {},
      endReached: !nextCursor
    };
  }
  async function fetchUserProfileRaw(handle, context) {
    const clean = cleanHandle(handle);
    if (!clean) {
      throw pluginError("NotFound", "error.notFound", "Requested Reddit user was not found.");
    }
    const data = await gql(
      OPS.UserProfile,
      { name: clean, includePremiumAvatarTreatment: false },
      context
    );
    const profile = asRecord2(data.redditorInfoByName);
    if (!profile || profile.__typename === "DeletedRedditor" || profile.__typename !== "Redditor") {
      throw pluginError("NotFound", "error.notFound", `Reddit user u/${clean} was not found.`);
    }
    return profile;
  }
  function getNotificationCommentInfo(node) {
    const ctx = asRecord2(node.context);
    const messageType = asString2(ctx?.messageType) ?? "";
    const commentObj = asRecord2(node.comment);
    if (!REPLY_NOTIFICATION_TYPES.has(messageType) && !(commentObj && messageType.includes("REPLY"))) {
      return null;
    }
    const deeplink = asString2(node.deeplinkUrl) ?? "";
    let commentId = asString2(commentObj?.id);
    if (!commentId) {
      const m = deeplink.match(/\/comments\/[^/]+\/[^/]+\/([a-z0-9]+)\/?(?:[?#].*)?$/i);
      if (m?.[1]) commentId = `t1_${m[1]}`;
    }
    if (!commentId) return null;
    const postObj = asRecord2(ctx?.post);
    const rawPostId = asString2(postObj?.id);
    const postId = rawPostId ? stripPrefix(rawPostId, "t3_") : deeplink.match(/\/comments\/([a-z0-9]+)\//i)?.[1];
    return {
      commentId,
      kind: messageType === "USERNAME_MENTION" ? "Mention" : "Reply",
      ...postId ? { postId } : {},
      ...asString2(postObj?.title) ? { postTitle: asString2(postObj?.title) } : {}
    };
  }
  function catalogPosition(request) {
    if (request.direction === "refresh") {
      return { after: { subscribed: null, moderated: null, multi: null }, size: Math.max(1, Math.min(request.limit, 100)), skip: 0 };
    }
    try {
      const page = JSON.parse(request.cursor ?? "");
      if (Number.isSafeInteger(page.skip) && page.skip >= 0 && Number.isInteger(page.size) && page.size > 0 && page.size <= 100 && Object.keys(page.after).length === 3 && [page.after.subscribed, page.after.moderated, page.after.multi].every((value) => value === null || value === false || typeof value === "string")) return page;
    } catch {
    }
    throw pluginError("Validation", "error.invalidResponse", "Invalid community list cursor.");
  }
  defineFlareSocialPlugin({
    login: {
      browser: {
        async begin(_request, context) {
          return {
            type: "webCookie",
            startUrl: `${context.origin}/login`
          };
        },
        async check(request, context) {
          const probeUrl = `${context.origin}/`;
          const cookies = extractProbeCookies(request.cookies.cookies, probeUrl);
          if (!cookies.reddit_session) {
            return { type: "pending" };
          }
          const userAgent = resolveUserAgent(request.userAgent);
          let tokenV2 = cookies.token_v2;
          let activeCookies = cookies;
          let tokenIssuedAt = Date.now();
          if (!tokenV2 || !isTokenFresh(tokenV2) || !isTokenForSession(tokenV2, cookies.reddit_session)) {
            const exchanged = await exchangeWebToken(context.origin, cookies, userAgent);
            tokenV2 = exchanged.tokenV2;
            activeCookies = exchanged.cookies;
            tokenIssuedAt = exchanged.tokenIssuedAt;
          }
          const data = await gqlWithToken(
            OPS.GetAccount,
            GET_ACCOUNT_VARIABLES,
            tokenV2,
            userAgent,
            context.origin
          );
          const identity = asRecord2(data.identity);
          const redditor = asRecord2(identity?.redditor);
          const username = asString2(redditor?.name);
          if (!redditor || !username) {
            return { type: "pending" };
          }
          const profile = mapRedditorProfile(redditor, context.origin, identity?.createdAt);
          const credential = {
            userId: asString2(redditor.id) ?? getSessionAccountId(activeCookies.reddit_session) ?? "",
            username,
            userAgent,
            cookies: activeCookies,
            tokenV2,
            tokenIssuedAt
          };
          return {
            type: "success",
            value: {
              accountId: profile.key.id,
              origin: context.origin,
              credential: serializeCredential(credential),
              profile,
              capabilities: NEGOTIATED_CAPABILITIES
            }
          };
        }
      }
    },
    capabilities: {
      accountCapabilities: {
        async negotiate(_request, _context) {
          const raw = await flare.credential.read();
          parseStoredCredential(raw);
          return { capabilities: NEGOTIATED_CAPABILITIES };
        }
      },
      sessionChallenge: {
        async complete(request, context) {
          const probeUrl = `${context.origin}/`;
          const probeCookies = extractProbeCookies(request.cookies.cookies, probeUrl);
          if (!probeCookies.reddit_session) {
            return { type: "pending" };
          }
          const snapshot = await flare.credential.read({ withRevision: true });
          const existing = parseStoredCredential(snapshot.value);
          const userAgent = request.userAgent ? resolveUserAgent(request.userAgent) : existing.userAgent;
          const mergedCookies = {
            ...existing.cookies,
            ...probeCookies
          };
          let tokenV2 = mergedCookies.token_v2;
          let finalCookies = mergedCookies;
          let tokenIssuedAt = Date.now();
          if (!tokenV2 || !isTokenFresh(tokenV2) || !isTokenForSession(tokenV2, mergedCookies.reddit_session)) {
            const exchanged = await exchangeWebToken(context.origin, mergedCookies, userAgent);
            tokenV2 = exchanged.tokenV2;
            finalCookies = exchanged.cookies;
            tokenIssuedAt = exchanged.tokenIssuedAt;
          }
          const data = await gqlWithToken(
            OPS.GetAccount,
            GET_ACCOUNT_VARIABLES,
            tokenV2,
            userAgent,
            context.origin
          );
          const redditor = asRecord2(asRecord2(data.identity)?.redditor);
          const username = asString2(redditor?.name);
          if (!username) {
            return { type: "pending" };
          }
          if (username.toLowerCase() !== context.accountId?.toLowerCase() || existing.username && username.toLowerCase() !== existing.username.toLowerCase() || existing.userId && redditor?.id && existing.userId !== redditor.id) {
            throw pluginError(
              "AuthenticationRequired",
              "error.authRequired",
              "Signed-in account changed during verification. Please sign in again."
            );
          }
          const nextCred = {
            userId: asString2(redditor?.id) ?? existing.userId,
            username,
            userAgent,
            cookies: finalCookies,
            tokenV2,
            tokenIssuedAt
          };
          const saved = await flare.credential.replace(serializeCredential(nextCred), {
            expectedRevision: snapshot.revision
          });
          return saved ? { type: "completed" } : { type: "pending" };
        }
      },
      timeline: {
        async page(request, context) {
          const cursor = request.page.direction === "older" ? request.page.cursor : void 0;
          const params = request.parameters ?? {};
          if (params.kind === "subreddit" && params.subreddit) {
            return await fetchSubredditFeed(
              params.subreddit,
              params.sort || "hot",
              params.time || void 0,
              cursor,
              context
            );
          }
          if (params.kind === "multireddit" && params.path) {
            return await fetchMultiredditFeed(
              params.path,
              params.sort || "hot",
              params.time || void 0,
              cursor,
              context
            );
          }
          switch (request.timelineId) {
            case "home": {
              const res = await fetchSduiFeedPage(
                OPS.HomeFeedSdui,
                { sort: "BEST", feedContextInput: { homeVariant: "FOLLOWING" } },
                cursor,
                context
              );
              return {
                items: await toTimelineItems(res.posts, context.origin),
                ...res.nextCursor ? { olderCursor: res.nextCursor } : {},
                endReached: res.endReached
              };
            }
            case "home-for-you": {
              const res = await fetchSduiFeedPage(
                OPS.HomeFeedSdui,
                { sort: "BEST", feedContextInput: { homeVariant: "FOR_YOU" } },
                cursor,
                context
              );
              return {
                items: await toTimelineItems(res.posts, context.origin),
                ...res.nextCursor ? { olderCursor: res.nextCursor } : {},
                endReached: res.endReached
              };
            }
            case "popular": {
              const res = await fetchSduiFeedPage(
                OPS.PopularFeedSdui,
                { sort: "HOT" },
                cursor,
                context
              );
              return {
                items: await toTimelineItems(res.posts, context.origin),
                ...res.nextCursor ? { olderCursor: res.nextCursor } : {},
                endReached: res.endReached
              };
            }
            case "all": {
              const res = await fetchOldRedditFeedPage("/r/all/hot/", cursor, context);
              return {
                items: await toTimelineItems(res.posts, context.origin),
                ...res.nextCursor ? { olderCursor: res.nextCursor } : {},
                endReached: res.endReached
              };
            }
            case "saved": {
              const data = await gql(
                OPS.SavedPostsFeedSdui,
                cursor ? { after: cursor } : {},
                context
              );
              const elements = asRecord2(asRecord2(data.savedV3)?.elements);
              const ids = extractSduiPostIds(elements?.edges);
              const posts = await fetchPostsByIds(ids, context);
              const pageInfo = asRecord2(elements?.pageInfo);
              const endCursor = asString2(pageInfo?.endCursor);
              const hasNext = pageInfo?.hasNextPage === true && !!endCursor;
              return {
                items: await toTimelineItems(posts, context.origin),
                ...hasNext && endCursor ? { olderCursor: endCursor } : {},
                endReached: !hasNext
              };
            }
            case "upvoted": {
              const data = await gql(
                OPS.UpvotedPosts,
                {
                  ...POST_FRAGMENT_VARIABLES,
                  pageSize: Math.min(Math.max(request.page.limit || DEFAULT_PAGE_SIZE, 1), 50),
                  ...cursor ? { after: cursor } : {}
                },
                context
              );
              const list = asRecord2(asRecord2(data.identity)?.upvotedPosts);
              const edges = Array.isArray(list?.edges) ? list.edges : [];
              const rawPosts = edges.map((edge) => asRecord2(edge)?.node).filter(isRenderablePost);
              const pageInfo = asRecord2(list?.pageInfo);
              const endCursor = asString2(pageInfo?.endCursor);
              const hasNext = pageInfo?.hasNextPage === true && !!endCursor;
              return {
                items: await toTimelineItems(rawPosts, context.origin),
                ...hasNext && endCursor ? { olderCursor: endCursor } : {},
                endReached: !hasNext
              };
            }
            default:
              throw pluginError(
                "Unsupported",
                "error.unsupported",
                `Unknown Reddit timeline: ${request.timelineId}`
              );
          }
        }
      },
      tabCatalog: {
        async page(request, context) {
          const page = catalogPosition(request);
          const subscribed = [];
          const moderated = [];
          const multireddits = [];
          const cursors = { ...page.after };
          if (cursors.subscribed !== false || cursors.moderated !== false) {
            const data = await gql(
              OPS.UserSubreddits,
              {
                fetchSubscribed: cursors.subscribed !== false,
                subscribedAfter: cursors.subscribed || null,
                fetchFollowed: false,
                followedAfter: null,
                fetchModerated: cursors.moderated !== false,
                moderatedAfter: cursors.moderated || null,
                limit: page.size,
                includeRedditHandleInfo: false,
                includeVerificationStatus: false
              },
              context
            );
            const identity = asRecord2(data.identity);
            if (cursors.subscribed !== false) {
              const list = asRecord2(identity?.subscribedSubredditInfos);
              const edges = Array.isArray(list?.edges) ? list.edges : [];
              for (const edge of edges) {
                const node = asRecord2(asRecord2(edge)?.node);
                if (node?.__typename === "Subreddit") {
                  const parsed = parseSubredditNode(node, context.origin);
                  if (parsed) subscribed.push(parsed);
                }
              }
              const pageInfo = asRecord2(list?.pageInfo);
              cursors.subscribed = pageInfo?.hasNextPage === true && asString2(pageInfo?.endCursor) ? asString2(pageInfo?.endCursor) ?? false : false;
            }
            if (cursors.moderated !== false) {
              const list = asRecord2(asRecord2(identity?.redditor)?.moderatedSubreddits);
              const edges = Array.isArray(list?.edges) ? list.edges : [];
              for (const edge of edges) {
                const node = asRecord2(asRecord2(edge)?.node);
                if (node?.__typename === "Subreddit") {
                  const parsed = parseSubredditNode(node, context.origin);
                  if (parsed) moderated.push(parsed);
                }
              }
              const pageInfo = asRecord2(list?.pageInfo);
              cursors.moderated = pageInfo?.hasNextPage === true && asString2(pageInfo?.endCursor) ? asString2(pageInfo?.endCursor) ?? false : false;
            }
          }
          try {
            const multiAfter = cursors.multi;
            if (multiAfter !== false) {
              const data = await gql(
                OPS.MyAuthoredMultireddits,
                { withSubreddits: false, after: multiAfter },
                context
              );
              const page2 = asRecord2(asRecord2(data.identity)?.authoredMultireddits);
              const edges = Array.isArray(page2?.edges) ? page2.edges : [];
              for (const edge of edges) {
                const node = asRecord2(asRecord2(edge)?.node);
                const name = asString2(node?.name);
                const path = asString2(node?.path);
                if (!name || !path) continue;
                const displayName = asString2(node?.displayName) ?? name;
                const iconUrl = sanitizeHttpsUrl(node?.icon, context.origin);
                multireddits.push({
                  id: name,
                  name,
                  displayName,
                  path,
                  ...iconUrl ? { iconUrl } : {}
                });
              }
              const pageInfo = asRecord2(page2?.pageInfo);
              cursors.multi = pageInfo?.hasNextPage === true ? asString2(pageInfo?.endCursor) ?? false : false;
            }
          } catch (error) {
            if (!subscribed.length && !moderated.length) throw error;
            cursors.multi = false;
          }
          const dedupeAndSort = (list) => {
            const map = /* @__PURE__ */ new Map();
            for (const item of list) {
              const key = item.name.toLowerCase();
              if (!map.has(key)) map.set(key, item);
            }
            return [...map.values()].sort(
              (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase())
            );
          };
          const sortedSub = dedupeAndSort(subscribed);
          const sortedMod = dedupeAndSort(moderated);
          const sections = [];
          if (sortedSub.length) {
            sections.push({
              id: "subscribed",
              title: { key: "catalog.subscribed", fallback: "Subscribed Communities" },
              timelines: {
                items: sortedSub.map((sub) => ({
                  id: safeIdentifier("sub-", sub.name.toLowerCase()),
                  title: { value: `r/${sub.name}` },
                  icon: "Channel",
                  display: "List",
                  ...sub.iconUrl ? { iconUrl: sub.iconUrl } : {},
                  parameters: {
                    kind: "subreddit",
                    subreddit: sub.name
                  }
                })),
                endReached: true
              }
            });
          }
          if (multireddits.length) {
            sections.push({
              id: "multireddits",
              title: { key: "catalog.multireddits", fallback: "Custom Feeds" },
              timelines: {
                items: multireddits.map((multi) => ({
                  id: safeIdentifier("multi-", multi.name.toLowerCase()),
                  title: { value: multi.displayName },
                  icon: "List",
                  display: "List",
                  ...multi.iconUrl ? { iconUrl: multi.iconUrl } : {},
                  parameters: {
                    kind: "multireddit",
                    path: multi.path
                  }
                })),
                endReached: true
              }
            });
          }
          if (sortedMod.length) {
            sections.push({
              id: "moderated",
              title: { key: "catalog.moderated", fallback: "Moderated Communities" },
              timelines: {
                items: sortedMod.map((sub) => ({
                  id: safeIdentifier("mod-", sub.name.toLowerCase()),
                  title: { value: `r/${sub.name}` },
                  icon: "Channel",
                  display: "List",
                  ...sub.iconUrl ? { iconUrl: sub.iconUrl } : {},
                  parameters: {
                    kind: "subreddit",
                    subreddit: sub.name
                  }
                })),
                endReached: true
              }
            });
          }
          const items = [];
          let skip = page.skip;
          let left = page.size;
          let remaining = false;
          for (const section of sections) {
            const entries = section.timelines.items ?? [];
            const slice = entries.slice(skip, skip + left);
            if (slice.length) items.push({ ...section, timelines: { items: slice, endReached: true } });
            if (skip + left < entries.length) remaining = true;
            skip = Math.max(0, skip - entries.length);
            left -= slice.length;
          }
          const more = Object.values(cursors).some((value) => typeof value === "string" && value);
          const next = remaining ? { ...page, skip: page.skip + page.size } : more ? { after: cursors, size: page.size, skip: 0 } : void 0;
          const olderCursor = next ? JSON.stringify(next) : void 0;
          if (olderCursor && olderCursor === request.cursor) {
            throw pluginError("InvalidResponse", "error.invalidResponse", "Community list stopped advancing.");
          }
          return { items, olderCursor, endReached: !olderCursor };
        }
      },
      timelinePage: {
        async load(request, context) {
          const params = request.page.parameters ?? {};
          const cursor = request.page.direction === "older" ? request.page.cursor : void 0;
          switch (request.pageId) {
            case "subreddit":
              return await fetchSubredditFeed(
                params.subreddit ?? "",
                params.sort || "hot",
                params.time || void 0,
                cursor,
                context
              );
            case "multireddit":
              return await fetchMultiredditFeed(
                params.path ?? "",
                params.sort || "hot",
                params.time || void 0,
                cursor,
                context
              );
            case "comment_replies":
              if (!params.postId || !params.commentId) {
                throw pluginError("NotFound", "error.notFound", "Comment thread target is missing.");
              }
              return await loadCommentRepliesPage(
                params.postId,
                params.commentId,
                params.sort || "best",
                request.page,
                context
              );
            default:
              throw pluginError(
                "NotFound",
                "error.notFound",
                `Unknown temporary page: ${request.pageId}`
              );
          }
        }
      },
      post: {
        async detail(request, context) {
          const rawId = canonicalKey(request.key.id);
          const options = await readOptions();
          if (rawId.startsWith("t1_")) {
            const commentMap = await fetchCommentsByIds([rawId], context);
            const rawComment = commentMap.get(rawId);
            if (!rawComment) {
              throw pluginError("NotFound", "error.notFound", "Requested Reddit comment was not found.");
            }
            const permalink = asString2(rawComment.permalink) ?? "";
            const parts = parsePermalinkParts(permalink);
            let parentPost;
            if (parts.postId) {
              const posts = await fetchPostsByIds([`t3_${parts.postId}`], context);
              if (posts[0]) {
                parentPost = mapPostToTimelinePost(posts[0], context.origin, options);
              }
            }
            const postInfo = {
              id: parts.postId ?? "",
              permalink: parentPost?.post.url ?? `${context.origin}/`
            };
            const parentId = asString2(rawComment.parentId);
            const post = mapCommentToPostV1(rawComment, context.origin, postInfo, {
              showUserFlair: options.showUserFlair,
              replyToId: parentId?.startsWith("t1_") ? parentId : parts.postId
            });
            const parents = parentPost && !isBlocked(parentPost.post, options) ? [parentPost] : [];
            if (parentId?.startsWith("t1_") && parentId !== rawId) {
              const parentsById = await fetchCommentsByIds([parentId], context).catch((error) => {
                if (error?.code === "NotFound") return void 0;
                throw error;
              });
              const parent = parentsById?.get(parentId);
              if (parent) {
                const row = mapCommentToPostV1(parent, context.origin, postInfo, { showUserFlair: options.showUserFlair });
                if (!isBlocked(row, options)) parents.push({ post: row });
              }
            }
            return parents.length ? { post, presentation: { inlineParents: parents } } : { post };
          }
          const shortId = stripPrefix(rawId, "t3_");
          const fullname = `t3_${shortId}`;
          const rawList = await fetchPostInfosByIds([fullname], context);
          let rawPost = rawList[0];
          if (rawPost?.__typename === "DeletedProfilePost") {
            rawPost = {
              __typename: "DeletedSubredditPost",
              id: fullname,
              title: "[deleted]",
              permalink: `/comments/${shortId}/`
            };
          }
          if (!isRenderablePost(rawPost)) {
            throw pluginError("NotFound", "error.notFound", "Requested Reddit post was not found.");
          }
          return mapPostToTimelinePost(rawPost, context.origin, options);
        },
        async context(request, context) {
          return await loadPostCommentsPage(request.key.id, "best", request.page, context);
        },
        async contextTabs(request, _context) {
          if (canonicalKey(request.key.id).startsWith("t1_")) {
            return {
              tabs: [
                {
                  id: "replies",
                  title: { key: "post.tab.replies", fallback: "Replies" }
                }
              ],
              replyTabId: "replies"
            };
          }
          return {
            tabs: [
              {
                id: "comments",
                title: { key: "post.tab.comments", fallback: "Comments" },
                filter: {
                  defaultOptionId: (await readOptions()).commentSort,
                  options: [
                    { id: "best", title: { key: "post.sort.best", fallback: "Best" } },
                    { id: "top", title: { key: "post.sort.top", fallback: "Top" } },
                    { id: "new", title: { key: "post.sort.new", fallback: "New" } },
                    { id: "controversial", title: { key: "post.sort.controversial", fallback: "Controversial" } },
                    { id: "qa", title: { key: "post.sort.qa", fallback: "Q&A" } },
                    { id: "old", title: { key: "post.sort.old", fallback: "Old" } }
                  ]
                }
              }
            ],
            replyTabId: "comments"
          };
        },
        async contextPage(request, context) {
          if (request.tabId !== "comments" && request.tabId !== "replies") {
            throw pluginError("NotFound", "error.notFound", `Unknown post tab: ${request.tabId}`);
          }
          return await loadPostCommentsPage(
            request.key.id,
            request.filterId || (await readOptions()).commentSort,
            request.page,
            context
          );
        }
      },
      search: {
        async posts(request, context) {
          const rawQuery = request.query.trim();
          if (!rawQuery) return { items: [], endReached: true };
          const cursor = request.page.direction === "older" ? request.page.cursor : void 0;
          const pageSize = Math.min(Math.max(request.page.limit || DEFAULT_PAGE_SIZE, 1), 50);
          if (/^https?:\/\/(?:(?:www|old|new)\.)?reddit\.com\//i.test(rawQuery)) {
            const parts = parsePermalinkParts(rawQuery);
            if (parts.commentId) {
              const id = "t1_" + parts.commentId;
              const comment = (await fetchCommentsByIds([id], context)).get(id);
              const options = await readOptions();
              const item = comment && mapStandaloneCommentToItem(comment, context.origin, "", options);
              return { items: item?.type === "post" && !isBlocked(item.post, options) ? [item] : [], endReached: true };
            }
            if (parts.postId) {
              const rows = await fetchPostsByIds(["t3_" + parts.postId], context);
              return { items: await toTimelineItems(rows, context.origin), endReached: true };
            }
          }
          const isSubPrefix = /^\/?r\//i.test(rawQuery);
          const subQuery = rawQuery.replace(/^\/?r\//i, "").trim();
          const postSearchPromise = gql(
            OPS.SearchPosts,
            {
              ...POST_FRAGMENT_VARIABLES,
              query: rawQuery,
              productSurface: PRODUCT_SURFACE,
              pageSize,
              ...cursor ? { afterCursor: cursor } : {}
            },
            context
          );
          const subSearchPromise = !cursor && subQuery && !/\s/.test(subQuery) ? gql(
            OPS.CommunityPickerSearchPaginated,
            {
              query: subQuery,
              productSurface: PRODUCT_SURFACE,
              first: 3
            },
            context
          ).catch(() => null) : Promise.resolve(null);
          const [postData, subData] = await Promise.all([postSearchPromise, subSearchPromise]);
          const items = [];
          if (subData) {
            const communities = asRecord2(asRecord2(asRecord2(subData.search)?.general)?.communities);
            const edges2 = Array.isArray(communities?.edges) ? communities.edges : [];
            let added = 0;
            for (const edge of edges2) {
              const node = asRecord2(asRecord2(edge)?.node);
              if (node?.__typename !== "Subreddit") continue;
              const parsed = parseSubredditNode(node, context.origin);
              if (!parsed) continue;
              if (!isSubPrefix && parsed.name.toLowerCase() !== subQuery.toLowerCase()) continue;
              items.push(mapSubredditToFeedItem(parsed, context.origin, context.locale.startsWith("zh")));
              added++;
              if (added >= 2) break;
            }
          }
          const list = asRecord2(asRecord2(asRecord2(postData.search)?.general)?.posts);
          const edges = Array.isArray(list?.edges) ? list.edges : [];
          const rawPosts = edges.map((edge) => asRecord2(edge)?.node).filter(isRenderablePost);
          items.push(...await toTimelineItems(rawPosts, context.origin));
          const pageInfo = asRecord2(list?.pageInfo);
          const endCursor = asString2(pageInfo?.endCursor);
          const hasNext = pageInfo?.hasNextPage === true && !!endCursor;
          return {
            items,
            ...hasNext && endCursor ? { olderCursor: endCursor } : {},
            endReached: !hasNext
          };
        },
        async profiles(request, context) {
          const query = request.query.trim();
          if (!query) return { items: [], endReached: true };
          const cursor = request.page.direction === "older" ? request.page.cursor : void 0;
          const pageSize = Math.min(Math.max(request.page.limit || DEFAULT_PAGE_SIZE, 1), 50);
          const data = await gql(
            OPS.SearchPeople,
            {
              query: cleanHandle(query),
              productSurface: PRODUCT_SURFACE,
              pageSize,
              ...cursor ? { afterCursor: cursor } : {}
            },
            context
          );
          const list = asRecord2(asRecord2(asRecord2(data.search)?.general)?.authors);
          const edges = Array.isArray(list?.edges) ? list.edges : [];
          const items = [];
          for (const edge of edges) {
            const node = asRecord2(asRecord2(edge)?.node);
            if (node?.__typename === "Redditor" && asString2(node.name)) {
              items.push(mapRedditorProfile(node, context.origin));
            }
          }
          const pageInfo = asRecord2(list?.pageInfo);
          const endCursor = asString2(pageInfo?.endCursor);
          const hasNext = pageInfo?.hasNextPage === true && !!endCursor;
          return {
            items,
            ...hasNext && endCursor ? { olderCursor: endCursor } : {},
            endReached: !hasNext
          };
        },
        async discoverPosts(request, context) {
          const cursor = request.page.direction === "older" ? request.page.cursor : void 0;
          const [popularRes, exploreSubs] = await Promise.all([
            fetchSduiFeedPage(OPS.PopularFeedSdui, { sort: "HOT" }, cursor, context),
            !cursor ? fetchExploreSubreddits(context, 6).catch(() => []) : Promise.resolve([])
          ]);
          const options = await readOptions();
          const items = [
            ...exploreSubs.filter((sub) => !options.blockedCommunities.includes(sub.name.toLowerCase())).map((sub) => mapSubredditToFeedItem(sub, context.origin, context.locale.startsWith("zh"))),
            ...await toTimelineItems(popularRes.posts, context.origin, void 0, options)
          ];
          return {
            items,
            ...popularRes.nextCursor ? { olderCursor: popularRes.nextCursor } : {},
            endReached: popularRes.endReached
          };
        },
        async discoverHashtags(_request, context) {
          const subs = await fetchExploreSubreddits(context, 20);
          const items = subs.map((sub) => ({
            name: `r/${sub.name}`,
            url: sub.url
          }));
          return { items, endReached: true };
        }
      },
      profile: {
        async byId(request, context) {
          const raw = await fetchUserProfileRaw(request.key.id, context);
          return mapRedditorProfile(raw, context.origin);
        },
        async byHandle(request, context) {
          const raw = await fetchUserProfileRaw(request.handle, context);
          return mapRedditorProfile(raw, context.origin);
        },
        async timeline(request, context) {
          const username = cleanHandle(request.profile.id);
          const cursor = request.page.direction === "older" ? request.page.cursor : void 0;
          const tabId = request.tabId || "posts";
          if (tabId === "comments") {
            const data2 = await gql(
              OPS.SubmittedComments,
              {
                name: username,
                sort: "NEW",
                pageSize: Math.min(Math.max(request.page.limit || DEFAULT_PAGE_SIZE, 1), 50),
                ...cursor ? { after: cursor } : {}
              },
              context
            );
            const redditor = asRecord2(data2.redditorInfoByName);
            if (!redditor) {
              throw pluginError("NotFound", "error.notFound", `Reddit user u/${username} was not found.`);
            }
            const list = asRecord2(redditor.comments);
            const edges = Array.isArray(list?.edges) ? list.edges : [];
            const listed = [];
            for (const edge of edges) {
              const node = asRecord2(asRecord2(edge)?.node);
              const id = asString2(node?.id);
              if (node?.__typename === "Comment" && id) {
                listed.push({
                  id,
                  postTitle: asString2(asRecord2(node.postInfo)?.title) ?? ""
                });
              }
            }
            const fullMap = await fetchCommentsByIds(
              listed.map((c) => c.id),
              context
            );
            const items = [];
            const options = await readOptions();
            for (const entry of listed) {
              const full = fullMap.get(entry.id);
              if (full) {
                const item = mapStandaloneCommentToItem(full, context.origin, entry.postTitle, options);
                if (item.type === "post" && !isBlocked(item.post, options)) items.push(item);
              }
            }
            const pageInfo2 = asRecord2(list?.pageInfo);
            const endCursor2 = asString2(pageInfo2?.endCursor);
            const hasNext2 = pageInfo2?.hasNextPage === true && !!endCursor2;
            return {
              items,
              ...hasNext2 && endCursor2 ? { olderCursor: endCursor2 } : {},
              endReached: !hasNext2
            };
          }
          const data = await gql(
            OPS.SubmittedPostsFeedSdui,
            {
              username,
              sort: "NEW",
              ...cursor ? { after: cursor } : {}
            },
            context
          );
          const elements = asRecord2(asRecord2(data.profileFeed)?.elements);
          const ids = extractSduiPostIds(elements?.edges);
          const posts = await fetchPostsByIds(ids, context);
          const pageInfo = asRecord2(elements?.pageInfo);
          const endCursor = asString2(pageInfo?.endCursor);
          const hasNext = pageInfo?.hasNextPage === true && !!endCursor;
          return {
            items: await toTimelineItems(posts, context.origin),
            ...hasNext && endCursor ? { olderCursor: endCursor } : {},
            endReached: !hasNext
          };
        }
      },
      notification: {
        async page(request, context) {
          const cursor = request.page.direction === "older" ? request.page.cursor : void 0;
          const filterId = request.filterId || "all";
          const data = await gql(
            OPS.GetInboxNotificationFeedV2,
            {
              pageSize: 50,
              includeAnnouncement: false,
              ...cursor ? { after: cursor } : {}
            },
            context
          );
          const elements = asRecord2(asRecord2(data.notificationInboxV2)?.elements);
          const edges = Array.isArray(elements?.edges) ? elements.edges : [];
          const byComment = /* @__PURE__ */ new Map();
          for (const edge of edges) {
            const node = asRecord2(asRecord2(edge)?.node);
            const notifId = asString2(node?.id);
            if (!node || !notifId) continue;
            const info = getNotificationCommentInfo(node);
            if (!info) continue;
            if (filterId === "comment" && info.kind !== "Reply") continue;
            if (filterId === "mention" && info.kind !== "Mention") continue;
            const existing = byComment.get(info.commentId);
            if (existing) {
              existing.postTitle = existing.postTitle ?? info.postTitle;
              existing.postId = existing.postId ?? info.postId;
            } else {
              byComment.set(info.commentId, {
                id: notifId,
                commentId: info.commentId,
                kind: info.kind,
                sentAt: asString2(node.sentAt) ?? "",
                postId: info.postId,
                postTitle: info.postTitle
              });
            }
          }
          const list = [...byComment.values()];
          const missingTitlePostIds = [
            ...new Set(
              list.filter((n) => !n.postTitle && n.postId).map((n) => `t3_${n.postId}`)
            )
          ];
          const [commentsMap, posts] = await Promise.all([
            fetchCommentsByIds(
              list.map((n) => n.commentId),
              context
            ),
            missingTitlePostIds.length ? fetchPostsByIds(missingTitlePostIds, context) : Promise.resolve([])
          ]);
          const titleByPostId = /* @__PURE__ */ new Map();
          for (const p of posts) {
            const pid = asString2(p.id);
            const title = asString2(p.postTitle) ?? asString2(p.title);
            if (pid && title) titleByPostId.set(stripPrefix(pid, "t3_"), title);
          }
          const items = [];
          const options = await readOptions();
          for (const n of list) {
            const rawComment = commentsMap.get(n.commentId);
            if (!rawComment) continue;
            const postTitle = n.postTitle ?? (n.postId ? titleByPostId.get(n.postId) : "") ?? "";
            const item = mapNotificationItem(
              { id: n.id, kind: n.kind, sentAt: n.sentAt, postTitle, commentRaw: rawComment },
              context.origin,
              options
            );
            if (item.type === "post" && !isBlocked(item.post, options)) items.push(item);
          }
          const pageInfo = asRecord2(elements?.pageInfo);
          const endCursor = asString2(pageInfo?.endCursor);
          const hasNext = pageInfo?.hasNextPage === true && !!endCursor;
          return {
            items,
            ...hasNext && endCursor ? { olderCursor: endCursor } : {},
            endReached: !hasNext
          };
        }
      }
    }
  });
})();
