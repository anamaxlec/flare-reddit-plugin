import { getValidAccountSession, looksLikeChallengeResponse } from "./auth";
import { GqlOperation } from "./types";
import {
  base64Encode,
  isHostBridgeNetworkError,
  isPluginError,
  pluginError,
  toCookieEntries,
} from "./utils";

export const GQL_URL = "https://cf.gql-fed.reddit.com/";
export const OLD_REDDIT_ORIGIN = "https://old.reddit.com";

function defineQuery(name: string, hash: string): GqlOperation {
  return { name, hash, retry: true };
}

export const OPS = {
  GetAccount: defineQuery(
    "GetAccount",
    "b5ad6715b375f0a4c5347979f1237364025b78028b90a8a618e9b1e8036b26ef",
  ),
  HomeFeedSdui: defineQuery(
    "HomeFeedSdui",
    "03d0ec0f2674005fe6c9777f952bd063ea2236527794344d4579fec8a669bea0",
  ),
  PopularFeedSdui: defineQuery(
    "PopularFeedSdui",
    "effee8db2d66287bea4e08a3ccf3a5fcb2db245c363be6fe50a3ba01e9962a24",
  ),
  SubredditFeedSdui: defineQuery(
    "SubredditFeedSdui",
    "45faffc9969af3d623a079e279c9d9a535b6f877809426a9a8ed203f046a23f0",
  ),
  CustomFeedSdui: defineQuery(
    "CustomFeedSdui",
    "5a7d82da6ae429dcc26d7e7f0530c09dabc27f140db52c44312d6c9a5fac5a04",
  ),
  PostsByIds: defineQuery(
    "PostsByIds",
    "b210ea1d852cdc2c25d9bff2d9fa8a406e1a968f36392798812f336694ac27f4",
  ),
  PostComments: defineQuery(
    "PostComments",
    "8a25ae56c1d4813102f4eded0c427b99f46f6a63f77630e78767f27ef5186f1f",
  ),
  LiveCommentsByIds: defineQuery(
    "LiveCommentsByIds",
    "f6ea957fbe5df4386492b6f153c90e8f0f3d2d3556e908e4e4eb9c5afdb1ffa1",
  ),
  UserSubreddits: defineQuery(
    "UserSubreddits",
    "333abc2dc448cbfa598f984225c4a05a69c70db0ed55d88a33a526d5403389ef",
  ),
  MyAuthoredMultireddits: defineQuery(
    "MyAuthoredMultireddits",
    "39752da7022860e18d1b899324d28ee4cd2571e07f8fa2049a6905d525e4f9b7",
  ),
  UserProfile: defineQuery(
    "UserProfile",
    "a05c628c5469c6b107c85988a8b1d0b79a2e7b6150ebd3a449c67e226e975ddc",
  ),
  SubmittedPostsFeedSdui: defineQuery(
    "SubmittedPostsFeedSdui",
    "d973adb1955e30c12e200bd2dbe843172276aebbae0ff1a8dda76f0ad19a0605",
  ),
  SubmittedComments: defineQuery(
    "SubmittedComments",
    "e1b37f521fb40af2120946b70e7fbf6a3d924db2abaf28ff2164d4cfacca28db",
  ),
  SavedPostsFeedSdui: defineQuery(
    "SavedPostsFeedSdui",
    "929e762251408c04a8734d2ba51128c733dbabad9b8bbb313f919e2fd3ae54ce",
  ),
  UpvotedPosts: defineQuery(
    "UpvotedPosts",
    "4997de5649516763ab57f3f70eeba4c7638978c8613fc81c3212b1b5dbd0497e",
  ),
  SearchPosts: defineQuery(
    "SearchPosts",
    "c3d31b88bfa15180fdcd0c8f6f13b8c0e131d0c981c9b9c8a7c537ddd0ed3348",
  ),
  SearchPeople: defineQuery(
    "SearchPeople",
    "db3607c1a7deea8441614a053c5f434f60da0c8c931db952f819a59d534d9743",
  ),
  CommunityPickerSearchPaginated: defineQuery(
    "CommunityPickerSearchPaginated",
    "b58025ad0c98bdb93e9dc1db909accf440573bd7d3a48d2c73a02e96d33f1943",
  ),
  ExploreFeedSdui: defineQuery(
    "ExploreFeedSdui",
    "78c98e9b4f7845ebe3bd5a22f614a84fb77b9e0bd527a73bbf1eb4a8b348183e",
  ),
  GetInboxNotificationFeedV2: defineQuery(
    "GetInboxNotificationFeedV2",
    "bfb3b015837f416e9ceb15d8c8082cd6bfc727124e8ac969eb25332c331ee614",
  ),
} as const;

export const GET_ACCOUNT_VARIABLES: Record<string, JsonValue> = {
  includePremiumAvatarTreatment: false,
  includeBrandToolsStatus: false,
  includePostFlairTemplates: false,
  includeRedditHandleInfo: false,
  includeVerificationStatus: false,
  includeHumanVerificationActionNeeded: false,
};

export const POSTS_BY_IDS_VARIABLES: Record<string, JsonValue> = {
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
  includeAutomatedFeedback: false,
};

export const POST_FRAGMENT_VARIABLES: Record<string, JsonValue> = {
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
  includeLinkPreviewTitle: false,
};

export const COMMENT_FRAGMENT_VARIABLES: Record<string, JsonValue> = {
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
  includeVerificationStatus: false,
};

export const POST_COMMENTS_VARIABLES: Record<string, JsonValue> = {
  ...COMMENT_FRAGMENT_VARIABLES,
  maxDepth: 10,
  count: 200,
  includeAdEligibility: false,
  isUserMod: false,
  skipPostInfoFragment: true,
  includeConsistencyToken: false,
  callerContext: { referrer: "FEED" },
};

function parseRetryAfter(headers: Record<string, string[]>): number | undefined {
  const raw = headers["retry-after"]?.[0];
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0 && seconds <= 604800) {
    return Math.ceil(seconds);
  }
  return undefined;
}

async function sendGqlRequest(
  operation: GqlOperation,
  variables: Record<string, JsonValue>,
  token: string,
  userAgent: string,
): Promise<HttpResponseV1> {
  try {
    return await flare.http.request({
      method: "POST",
      url: GQL_URL,
      authorization: { type: "bearer", token },
      headers: {
        Accept: "application/json",
        "User-Agent": userAgent,
      },
      body: {
        type: "json",
        value: {
          operationName: operation.name,
          variables,
          extensions: {
            persistedQuery: {
              version: 1,
              sha256Hash: operation.hash,
            },
          },
        },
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
}

function parseGqlResponse(
  operation: GqlOperation,
  response: HttpResponseV1,
  origin: string,
): Record<string, unknown> {
  if (response.status === 429) {
    throw pluginError(
      "RateLimited",
      "error.rateLimited",
      "Reddit rate-limited this request. Please try again shortly.",
      { retryAfterSeconds: parseRetryAfter(response.headers) },
    );
  }
  if (response.status === 401) {
    throw pluginError(
      "AuthenticationRequired",
      "error.authRequired",
      "Your Reddit session expired. Please sign in again.",
    );
  }
  if (response.status === 403 && looksLikeChallengeResponse(response.status, response.body)) {
    throw pluginError(
      "ChallengeRequired",
      "error.challengeRequired",
      "Complete Reddit verification in the browser to continue.",
      { challenge: { url: `${origin}/` } },
    );
  }

  let parsed: { data?: unknown; errors?: { message?: string; extensions?: { code?: string } }[] };
  try {
    parsed = JSON.parse(response.body);
  } catch {
    if (response.status === 403) {
      throw pluginError(
        "AuthenticationRequired",
        "error.authRequired",
        "Your Reddit session expired. Please sign in again.",
      );
    }
    throw pluginError(
      "InvalidResponse",
      "error.invalidResponse",
      `Reddit returned a non-JSON response for ${operation.name} (HTTP ${response.status}).`,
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
        { remoteCode },
      );
    }
    throw pluginError(
      "Remote",
      "error.remote",
      firstError?.message || `Reddit ${operation.name} failed (HTTP ${response.status}).`,
      ...(remoteCode ? [{ remoteCode }] : []),
    );
  }

  if (typeof parsed.data !== "object" || Array.isArray(parsed.data)) {
    throw pluginError(
      "InvalidResponse",
      "error.invalidResponse",
      `Unexpected GraphQL data shape for ${operation.name}.`,
    );
  }

  return parsed.data as Record<string, unknown>;
}

/** Runs a GraphQL query using an explicit token (used during WebCookie login verification). */
export async function gqlWithToken(
  operation: GqlOperation,
  variables: Record<string, JsonValue>,
  token: string,
  userAgent: string,
  origin: string,
): Promise<Record<string, unknown>> {
  const response = await sendGqlRequest(operation, variables, token, userAgent);
  return parseGqlResponse(operation, response, origin);
}

/** Runs a GraphQL query in account scope with automatic token_v2 refresh on 401/403. */
export async function gql(
  operation: GqlOperation,
  variables: Record<string, JsonValue>,
  context: PluginInvocationContextV1,
): Promise<Record<string, unknown>> {
  const session = await getValidAccountSession(context);
  let response = await sendGqlRequest(
    operation,
    variables,
    session.tokenV2,
    session.credential.userAgent,
  );

  if (response.status === 401 || response.status === 403) {
    const refreshed = await getValidAccountSession(context, {
      forceRefresh: true,
      failedToken: session.tokenV2,
    });
    response = await sendGqlRequest(
      operation,
      variables,
      refreshed.tokenV2,
      refreshed.credential.userAgent,
    );
  } else if (response.status >= 500 && operation.retry) {
    // One bounded retry on transient 5xx for idempotent reads
    response = await sendGqlRequest(
      operation,
      variables,
      session.tokenV2,
      session.credential.userAgent,
    );
  }

  return parseGqlResponse(operation, response, context.origin);
}

export function extractSduiPostIds(edges: unknown): string[] {
  if (!Array.isArray(edges)) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const edge of edges) {
    const node = (edge as { node?: Record<string, unknown> } | null)?.node;
    if (!node || node.adPayload) continue;
    const candidate = node.groupId ?? node.id;
    if (typeof candidate === "string" && candidate.startsWith("t3_") && !seen.has(candidate)) {
      seen.add(candidate);
      ids.push(candidate);
    }
  }
  return ids;
}

export function isRenderablePost(node: unknown): node is Record<string, unknown> {
  if (!node || typeof node !== "object") return false;
  const typename = (node as { __typename?: unknown }).__typename;
  return (
    typename === "SubredditPost" ||
    typename === "ProfilePost" ||
    typename === "DeletedSubredditPost"
  );
}

export async function fetchPostsByIds(
  ids: readonly string[],
  context: PluginInvocationContextV1,
): Promise<Record<string, unknown>[]> {
  if (!ids.length) return [];
  const data = await gql(
    OPS.PostsByIds,
    { ...POSTS_BY_IDS_VARIABLES, ids: [...ids] },
    context,
  );
  const raw = Array.isArray(data.postsInfoByIds) ? data.postsInfoByIds : [];
  return raw.filter(isRenderablePost);
}

export async function fetchPostInfosByIds(
  ids: readonly string[],
  context: PluginInvocationContextV1,
): Promise<Record<string, unknown>[]> {
  if (!ids.length) return [];
  const data = await gql(
    OPS.PostsByIds,
    { ...POSTS_BY_IDS_VARIABLES, ids: [...ids] },
    context,
  );
  return Array.isArray(data.postsInfoByIds)
    ? (data.postsInfoByIds as Record<string, unknown>[])
    : [];
}

export async function fetchCommentsByIds(
  ids: readonly string[],
  context: PluginInvocationContextV1,
): Promise<Map<string, Record<string, unknown>>> {
  const result = new Map<string, Record<string, unknown>>();
  if (!ids.length) return result;
  const data = await gql(
    OPS.LiveCommentsByIds,
    { ...COMMENT_FRAGMENT_VARIABLES, ids: [...ids] },
    context,
  );
  const list = Array.isArray(data.commentsByIds) ? data.commentsByIds : [];
  for (const item of list) {
    const rec = item as Record<string, unknown> | null;
    if (rec && rec.__typename === "Comment" && typeof rec.id === "string") {
      result.set(rec.id, rec);
    }
  }
  return result;
}

export async function fetchSduiFeedPage(
  operation: GqlOperation,
  variables: Record<string, JsonValue>,
  cursor: string | undefined,
  context: PluginInvocationContextV1,
): Promise<{ posts: Record<string, unknown>[]; nextCursor?: string; endReached: boolean }> {
  const reqVars: Record<string, JsonValue> = {
    ...variables,
    ...(cursor ? { after: base64Encode(cursor) } : {}),
  };
  const data = await gql(operation, reqVars, context);
  const root = Object.values(data)[0] as
    | { elements?: { edges?: unknown[]; pageInfo?: { hasNextPage?: boolean; endCursor?: string } } }
    | undefined;
  const ids = extractSduiPostIds(root?.elements?.edges);
  if (!ids.length) {
    return { posts: [], endReached: true };
  }
  const posts = await fetchPostsByIds(ids, context);
  const lastId = ids[ids.length - 1];
  const hasNext = root?.elements?.pageInfo?.hasNextPage !== false;
  return {
    posts,
    ...(hasNext ? { nextCursor: lastId } : {}),
    endReached: !hasNext,
  };
}

/**
 * Reddit removed r/all from its GraphQL app feeds in 2026.
 * Mirrors Hydra's OldReddit.ts: read post fullnames (t3_...) from old.reddit.com HTML
 * using the logged-in session cookies, then hydrate full posts via PostsByIds.
 */
export async function fetchOldRedditFeedPage(
  path: string,
  cursor: string | undefined,
  context: PluginInvocationContextV1,
): Promise<{ posts: Record<string, unknown>[]; nextCursor?: string; endReached: boolean }> {
  if (!context.approvedOrigins.includes(OLD_REDDIT_ORIGIN)) {
    throw pluginError(
      "Unsupported",
      "error.unsupported",
      "r/all requires access to old.reddit.com.",
    );
  }

  const session = await getValidAccountSession(context);
  const sep = path.includes("?") ? "&" : "?";
  const url = `${OLD_REDDIT_ORIGIN}${path}${cursor ? `${sep}after=${encodeURIComponent(cursor)}` : ""}`;

  let response: HttpResponseV1;
  try {
    response = await flare.http.request({
      method: "GET",
      url,
      redirect: "manual",
      headers: {
        "User-Agent": session.credential.userAgent,
        Accept: "text/html,application/xhtml+xml",
      },
      cookies: toCookieEntries(session.credential.cookies),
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

  if (
    (response.redirectUrl && response.redirectUrl.includes("/login")) ||
    (response.url && response.url.includes("/login"))
  ) {
    throw pluginError(
      "AuthenticationRequired",
      "error.authRequired",
      "Your Reddit session expired. Please sign in again.",
    );
  }
  if (response.status === 429) {
    throw pluginError(
      "RateLimited",
      "error.rateLimited",
      "Reddit rate-limited this request. Please try again shortly.",
      { retryAfterSeconds: parseRetryAfter(response.headers) },
    );
  }
  if (looksLikeChallengeResponse(response.status, response.body)) {
    throw pluginError(
      "ChallengeRequired",
      "error.challengeRequired",
      "Complete Reddit verification in the browser to continue.",
      { challenge: { url: `${context.origin}/` } },
    );
  }
  if (response.status < 200 || response.status >= 300) {
    throw pluginError(
      "Remote",
      "error.remote",
      `old.reddit.com returned HTTP ${response.status}.`,
    );
  }

  const ids: string[] = [];
  const seen = new Set<string>();
  const regex = /<div class=" thing[^>]*>/g;
  let match: RegExpExecArray | null;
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
    endReached: false,
  };
}
