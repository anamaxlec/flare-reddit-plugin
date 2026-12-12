import { isBlocked, readOptions, ReadingOptions } from "./options";
import {
  exchangeWebToken,
  extractProbeCookies,
  getSessionAccountId,
  isTokenForSession,
  isTokenFresh,
  NEGOTIATED_CAPABILITIES,
  parseStoredCredential,
  resolveUserAgent,
  serializeCredential,
} from "./auth";
import {
  fetchCommentsByIds,
  fetchOldRedditFeedPage,
  fetchPostInfosByIds,
  fetchPostsByIds,
  fetchSduiFeedPage,
  GET_ACCOUNT_VARIABLES,
  gql,
  gqlWithToken,
  isRenderablePost,
  OPS,
  POST_COMMENTS_VARIABLES,
  POST_FRAGMENT_VARIABLES,
  extractSduiPostIds,
} from "./gql";
import {
  buildCommentForest,
  mapCommentToPostV1,
  mapCommentTreeToTimelineItems,
  mapNotificationItem,
  mapPostToTimelinePost,
  mapRedditorProfile,
  mapStandaloneCommentToItem,
  mapSubredditToFeedItem,
  parseSubredditNode,
} from "./mappers";
import { MultiredditSummary, PostSummaryInfo, RedditCredential, SubredditSummary } from "./types";
import {
  parsePermalinkParts,
  pluginError,
  safeIdentifier,
  sanitizeHttpsUrl,
  stripPrefix,
} from "./utils";

const PRODUCT_SURFACE = "android";
const DEFAULT_PAGE_SIZE = 25;

const COMMENT_SORT_MAP: Record<string, string> = {
  best: "CONFIDENCE",
  top: "TOP",
  new: "NEW",
  controversial: "CONTROVERSIAL",
  qa: "QA",
  old: "OLD",
};

const REPLY_NOTIFICATION_TYPES = new Set([
  "POST_REPLY",
  "COMMENT_REPLY",
  "USERNAME_MENTION",
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function cleanHandle(raw: string): string {
  return raw.trim().replace(/^\/?(?:u|user)\//i, "").replace(/^@/, "");
}

async function toTimelineItems(
  posts: readonly Record<string, unknown>[], origin: string, community?: string, preferences?: ReadingOptions,
): Promise<TimelineItemV1[]> {
  const options = preferences ?? await readOptions();
  const items: TimelineItemV1[] = [];
  for (const raw of posts) {
    const sub = asString(asRecord(raw.subreddit)?.name)?.toLowerCase();
    const scoped = Boolean(community && sub === community.toLowerCase());
    if (!scoped && sub && options.blockedCommunities.includes(sub)) continue;
    if ((options.hidePinned && raw.isStickied === true) || (options.hideNsfw && raw.isNsfw === true)) continue;
    const mapped = mapPostToTimelinePost(raw, origin, options, scoped);
    if (!isBlocked(mapped.post, options)) items.push({ type: "post", ...mapped });
  }
  return items;
}

async function fetchSubredditFeed(
  subreddit: string,
  sort: string,
  time: string | undefined,
  cursor: string | undefined,
  context: PluginInvocationContextV1,
): Promise<PageV1<TimelineItemV1>> {
  const cleanSub = subreddit.trim().replace(/^\/?r\//i, "");
  if (!cleanSub) {
    throw pluginError("NotFound", "error.notFound", "Subreddit name is missing.");
  }
  const options = await readOptions();
  if (!sort || sort === "hot") sort = options.communitySort;
  if (sort === "top") time = time || options.topTime;
  const lower = cleanSub.toLowerCase();
  if (lower === "popular") {
    const res = await fetchSduiFeedPage(
      OPS.PopularFeedSdui,
      { sort: sort.toUpperCase(), ...(time ? { time: time.toUpperCase() } : {}) },
      cursor,
      context,
    );
    return {
      items: await toTimelineItems(res.posts, context.origin),
      ...(res.nextCursor ? { olderCursor: res.nextCursor } : {}),
      endReached: res.endReached,
    };
  }
  if (lower === "all") {
    const path = `/r/all/${sort.toLowerCase()}/${time ? `?t=${encodeURIComponent(time.toLowerCase())}` : ""}`;
    const res = await fetchOldRedditFeedPage(path, cursor, context);
    return {
      items: await toTimelineItems(res.posts, context.origin),
      ...(res.nextCursor ? { olderCursor: res.nextCursor } : {}),
      endReached: res.endReached,
    };
  }
  const res = await fetchSduiFeedPage(
    OPS.SubredditFeedSdui,
    {
      subredditName: cleanSub,
      sort: sort.toUpperCase(),
      ...(time ? { time: time.toUpperCase() } : {}),
    },
    cursor,
    context,
  );
  return {
    items: await toTimelineItems(res.posts, context.origin, cleanSub, options),
    ...(res.nextCursor ? { olderCursor: res.nextCursor } : {}),
    endReached: res.endReached,
  };
}

async function fetchMultiredditFeed(
  path: string,
  sort: string,
  time: string | undefined,
  cursor: string | undefined,
  context: PluginInvocationContextV1,
): Promise<PageV1<TimelineItemV1>> {
  const cleanPath = path.trim();
  if (!cleanPath) {
    throw pluginError("NotFound", "error.notFound", "Custom feed path is missing.");
  }
  const res = await fetchSduiFeedPage(
    OPS.CustomFeedSdui,
    {
      path: cleanPath,
      sort: sort.toUpperCase(),
      ...(time ? { time: time.toUpperCase() } : {}),
    },
    cursor,
    context,
  );
  return {
    items: await toTimelineItems(res.posts, context.origin),
    ...(res.nextCursor ? { olderCursor: res.nextCursor } : {}),
    endReached: res.endReached,
  };
}

async function fetchExploreSubreddits(
  context: PluginInvocationContextV1,
  maxCount = 20,
): Promise<SubredditSummary[]> {
  const data = await gql(
    OPS.ExploreFeedSdui,
    { includeCarouselRecommendations: true },
    context,
  );
  const feed = asRecord(data.exploreFeedV1);
  const elements = asRecord(feed?.elements);
  const edges = Array.isArray(elements?.edges) ? elements.edges : [];

  const groups: Record<string, unknown>[][] = [];
  for (const edge of edges) {
    const node = asRecord(asRecord(edge)?.node);
    const recs = Array.isArray(node?.communityRecommendations)
      ? node.communityRecommendations
      : null;
    if (!recs) continue;
    const subs: Record<string, unknown>[] = [];
    for (const rec of recs) {
      const sub = asRecord(asRecord(rec)?.subreddit);
      if (sub && typeof sub.name === "string" && sub.name) {
        subs.push(sub);
      }
    }
    if (subs.length) groups.push(subs);
  }

  const picked = new Map<string, SubredditSummary>();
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

function commentParent(id: string, origin: string): PostSummaryInfo {
  return { id, permalink: origin + "/comments/" + id + "/" };
}

function canonicalKey(id: string): string {
  return id.replace(/^(?:sub:|preview:)/, "");
}

async function loadPostCommentsPage(
  entityId: string,
  sortId: string,
  page: PageRequestV1,
  context: PluginInvocationContextV1,
): Promise<PageV1<TimelineItemV1>> {
  entityId = canonicalKey(entityId);
  const sortType = COMMENT_SORT_MAP[sortId.toLowerCase()] ?? "CONFIDENCE";
  const cursor = page.direction === "older" ? page.cursor : undefined;

  if (entityId.startsWith("t1_")) {
    const commentMap = await fetchCommentsByIds([entityId], context);
    const focused = commentMap.get(entityId);
    const permalink = asString(focused?.permalink) ?? "";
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
        ...(cursor ? { after: cursor } : {}),
      },
      context,
    ),
  ]);

  const forest = asRecord(asRecord(data.postInfoById)?.commentForest);
  const parsed = buildCommentForest(forest?.trees, fullname);
  const items = mapCommentTreeToTimelineItems(
    parsed.comments,
    context.origin,
    postInfo,
    sortId,
    shortPostId,
    options,
  );
  const nextCursor = parsed.loadMore?.cursor;
  return {
    items,
    ...(nextCursor ? { olderCursor: nextCursor } : {}),
    endReached: !nextCursor,
  };
}

async function loadCommentRepliesPage(
  postId: string,
  commentFullname: string,
  sortId: string,
  page: PageRequestV1,
  context: PluginInvocationContextV1,
): Promise<PageV1<TimelineItemV1>> {
  const shortPostId = stripPrefix(postId, "t3_");
  const fullname = `t3_${shortPostId}`;
  const normalizedComment = commentFullname.startsWith("t1_")
    ? commentFullname
    : `t1_${commentFullname}`;
  const sortType = COMMENT_SORT_MAP[sortId.toLowerCase()] ?? "CONFIDENCE";
  const cursor = page.direction === "older" ? page.cursor : undefined;

  const postInfo = commentParent(shortPostId, context.origin);
  const [options, data] = await Promise.all([
    readOptions(),
    gql(
      OPS.PostComments,
      cursor
        ? {
            ...POST_COMMENTS_VARIABLES,
            id: fullname,
            sortType,
            after: cursor,
          }
        : {
            ...POST_COMMENTS_VARIABLES,
            id: fullname,
            sortType,
            focusedCommentContext: {
              commentId: normalizedComment,
              isFocusedThreadOnly: true,
              minDeepCommentParents: 0,
            },
            numParents: 0,
          },
      context,
    ),
  ]);

  const forest = asRecord(asRecord(data.postInfoById)?.commentForest);
  const parsed = buildCommentForest(forest?.trees, normalizedComment);

  // On initial focused load, root.comments[0] is the focused comment itself; return its children.
  if (!cursor) {
    const focusedNode = parsed.comments.find((c) => c.fullname === normalizedComment);
    if (!focusedNode) {
      return { items: [], endReached: true };
    }
    const items = mapCommentTreeToTimelineItems(
      focusedNode.replies,
      context.origin,
      postInfo,
      sortId,
      focusedNode.fullname,
      options,
    );
    const nextCursor = focusedNode.loadMore?.cursor;
    return {
      items,
      ...(nextCursor ? { olderCursor: nextCursor } : {}),
      endReached: !nextCursor,
    };
  }

  const items = mapCommentTreeToTimelineItems(
    parsed.comments,
    context.origin,
    postInfo,
    sortId,
    normalizedComment,
    options,
  );
  const nextCursor = parsed.loadMore?.cursor;
  return {
    items,
    ...(nextCursor ? { olderCursor: nextCursor } : {}),
    endReached: !nextCursor,
  };
}

async function fetchUserProfileRaw(
  handle: string,
  context: PluginInvocationContextV1,
): Promise<Record<string, unknown>> {
  const clean = cleanHandle(handle);
  if (!clean) {
    throw pluginError("NotFound", "error.notFound", "Requested Reddit user was not found.");
  }
  const data = await gql(
    OPS.UserProfile,
    { name: clean, includePremiumAvatarTreatment: false },
    context,
  );
  const profile = asRecord(data.redditorInfoByName);
  if (!profile || profile.__typename === "DeletedRedditor" || profile.__typename !== "Redditor") {
    throw pluginError("NotFound", "error.notFound", `Reddit user u/${clean} was not found.`);
  }
  return profile;
}

function getNotificationCommentInfo(node: Record<string, unknown>): {
  commentId: string;
  kind: "Reply" | "Mention";
  postId?: string;
  postTitle?: string;
} | null {
  const ctx = asRecord(node.context);
  const messageType = asString(ctx?.messageType) ?? "";
  const commentObj = asRecord(node.comment);
  if (!REPLY_NOTIFICATION_TYPES.has(messageType) && !(commentObj && messageType.includes("REPLY"))) {
    return null;
  }

  const deeplink = asString(node.deeplinkUrl) ?? "";
  let commentId = asString(commentObj?.id);
  if (!commentId) {
    const m = deeplink.match(/\/comments\/[^/]+\/[^/]+\/([a-z0-9]+)\/?(?:[?#].*)?$/i);
    if (m?.[1]) commentId = `t1_${m[1]}`;
  }
  if (!commentId) return null;

  const postObj = asRecord(ctx?.post);
  const rawPostId = asString(postObj?.id);
  const postId = rawPostId
    ? stripPrefix(rawPostId, "t3_")
    : deeplink.match(/\/comments\/([a-z0-9]+)\//i)?.[1];

  return {
    commentId,
    kind: messageType === "USERNAME_MENTION" ? "Mention" : "Reply",
    ...(postId ? { postId } : {}),
    ...(asString(postObj?.title) ? { postTitle: asString(postObj?.title) } : {}),
  };
}

type CatalogPosition = {
  after: Record<"subscribed" | "moderated" | "multi", string | null | false>;
  size: number;
  skip: number;
};

function catalogPosition(request: PageRequestV1): CatalogPosition {
  if (request.direction === "refresh") {
    return { after: { subscribed: null, moderated: null, multi: null }, size: Math.max(1, Math.min(request.limit, 100)), skip: 0 };
  }
  try {
    const page = JSON.parse(request.cursor ?? "") as CatalogPosition;
    if (Number.isSafeInteger(page.skip) && page.skip >= 0 && Number.isInteger(page.size) &&
        page.size > 0 && page.size <= 100 && Object.keys(page.after).length === 3 &&
        [page.after.subscribed, page.after.moderated, page.after.multi]
          .every(value => value === null || value === false || typeof value === "string")) return page;
  } catch {
    // Reject malformed persisted paging keys.
  }
  throw pluginError("Validation", "error.invalidResponse", "Invalid community list cursor.");
}

defineFlareSocialPlugin({
  login: {
    browser: {
      async begin(_request, context) {
        return {
          type: "webCookie",
          startUrl: `${context.origin}/login`,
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
          context.origin,
        );
        const identity = asRecord(data.identity);
        const redditor = asRecord(identity?.redditor);
        const username = asString(redditor?.name);
        if (!redditor || !username) {
          return { type: "pending" };
        }

        const profile = mapRedditorProfile(redditor, context.origin, identity?.createdAt);
        const credential: RedditCredential = {
          userId: asString(redditor.id) ?? getSessionAccountId(activeCookies.reddit_session) ?? "",
          username,
          userAgent,
          cookies: activeCookies,
          tokenV2,
          tokenIssuedAt,
        };

        return {
          type: "success",
          value: {
            accountId: profile.key.id,
            origin: context.origin,
            credential: serializeCredential(credential),
            profile,
            capabilities: NEGOTIATED_CAPABILITIES,
          },
        };
      },
    },
  },

  capabilities: {
    accountCapabilities: {
      async negotiate(_request, _context) {
        // Read-only check: verify stored credentials parse before returning full capabilities.
        const raw = await flare.credential.read();
        parseStoredCredential(raw);
        return { capabilities: NEGOTIATED_CAPABILITIES };
      },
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
        const mergedCookies: Record<string, string> = {
          ...existing.cookies,
          ...probeCookies,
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
          context.origin,
        );
        const redditor = asRecord(asRecord(data.identity)?.redditor);
        const username = asString(redditor?.name);
        if (!username) {
          return { type: "pending" };
        }
        if (username.toLowerCase() !== context.accountId?.toLowerCase() ||
            (existing.username && username.toLowerCase() !== existing.username.toLowerCase()) ||
            (existing.userId && redditor?.id && existing.userId !== redditor.id)) {
          throw pluginError(
            "AuthenticationRequired",
            "error.authRequired",
            "Signed-in account changed during verification. Please sign in again.",
          );
        }

        const nextCred: RedditCredential = {
          userId: asString(redditor?.id) ?? existing.userId,
          username,
          userAgent,
          cookies: finalCookies,
          tokenV2,
          tokenIssuedAt,
        };
        const saved = await flare.credential.replace(serializeCredential(nextCred), {
          expectedRevision: snapshot.revision,
        });
        return saved ? { type: "completed" } : { type: "pending" };
      },
    },

    timeline: {
      async page(request, context) {
        const cursor = request.page.direction === "older" ? request.page.cursor : undefined;
        const params = request.parameters ?? {};

        if (params.kind === "subreddit" && params.subreddit) {
          return await fetchSubredditFeed(
            params.subreddit,
            params.sort || "hot",
            params.time || undefined,
            cursor,
            context,
          );
        }
        if (params.kind === "multireddit" && params.path) {
          return await fetchMultiredditFeed(
            params.path,
            params.sort || "hot",
            params.time || undefined,
            cursor,
            context,
          );
        }

        switch (request.timelineId) {
          case "home": {
            const res = await fetchSduiFeedPage(
              OPS.HomeFeedSdui,
              { sort: "BEST", feedContextInput: { homeVariant: "FOLLOWING" } },
              cursor,
              context,
            );
            return {
              items: await toTimelineItems(res.posts, context.origin),
              ...(res.nextCursor ? { olderCursor: res.nextCursor } : {}),
              endReached: res.endReached,
            };
          }
          case "home-for-you": {
            const res = await fetchSduiFeedPage(
              OPS.HomeFeedSdui,
              { sort: "BEST", feedContextInput: { homeVariant: "FOR_YOU" } },
              cursor,
              context,
            );
            return {
              items: await toTimelineItems(res.posts, context.origin),
              ...(res.nextCursor ? { olderCursor: res.nextCursor } : {}),
              endReached: res.endReached,
            };
          }
          case "popular": {
            const res = await fetchSduiFeedPage(
              OPS.PopularFeedSdui,
              { sort: "HOT" },
              cursor,
              context,
            );
            return {
              items: await toTimelineItems(res.posts, context.origin),
              ...(res.nextCursor ? { olderCursor: res.nextCursor } : {}),
              endReached: res.endReached,
            };
          }
          case "all": {
            const res = await fetchOldRedditFeedPage("/r/all/hot/", cursor, context);
            return {
              items: await toTimelineItems(res.posts, context.origin),
              ...(res.nextCursor ? { olderCursor: res.nextCursor } : {}),
              endReached: res.endReached,
            };
          }
          case "saved": {
            const data = await gql(
              OPS.SavedPostsFeedSdui,
              cursor ? { after: cursor } : {},
              context,
            );
            const elements = asRecord(asRecord(data.savedV3)?.elements);
            const ids = extractSduiPostIds(elements?.edges);
            const posts = await fetchPostsByIds(ids, context);
            const pageInfo = asRecord(elements?.pageInfo);
            const endCursor = asString(pageInfo?.endCursor);
            const hasNext = pageInfo?.hasNextPage === true && !!endCursor;
            return {
              items: await toTimelineItems(posts, context.origin),
              ...(hasNext && endCursor ? { olderCursor: endCursor } : {}),
              endReached: !hasNext,
            };
          }
          case "upvoted": {
            const data = await gql(
              OPS.UpvotedPosts,
              {
                ...POST_FRAGMENT_VARIABLES,
                pageSize: Math.min(Math.max(request.page.limit || DEFAULT_PAGE_SIZE, 1), 50),
                ...(cursor ? { after: cursor } : {}),
              },
              context,
            );
            const list = asRecord(asRecord(data.identity)?.upvotedPosts);
            const edges = Array.isArray(list?.edges) ? list.edges : [];
            const rawPosts = edges
              .map((edge) => asRecord(edge)?.node)
              .filter(isRenderablePost);
            const pageInfo = asRecord(list?.pageInfo);
            const endCursor = asString(pageInfo?.endCursor);
            const hasNext = pageInfo?.hasNextPage === true && !!endCursor;
            return {
              items: await toTimelineItems(rawPosts, context.origin),
              ...(hasNext && endCursor ? { olderCursor: endCursor } : {}),
              endReached: !hasNext,
            };
          }
          default:
            throw pluginError(
              "Unsupported",
              "error.unsupported",
              `Unknown Reddit timeline: ${request.timelineId}`,
            );
        }
      },
    },

    tabCatalog: {
      async page(request, context) {
        const page = catalogPosition(request);
        const subscribed: SubredditSummary[] = [];
        const moderated: SubredditSummary[] = [];
        const multireddits: MultiredditSummary[] = [];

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
              includeVerificationStatus: false,
            },
            context,
          );
          const identity = asRecord(data.identity);

          if (cursors.subscribed !== false) {
            const list = asRecord(identity?.subscribedSubredditInfos);
            const edges = Array.isArray(list?.edges) ? list.edges : [];
            for (const edge of edges) {
              const node = asRecord(asRecord(edge)?.node);
              if (node?.__typename === "Subreddit") {
                const parsed = parseSubredditNode(node, context.origin);
                if (parsed) subscribed.push(parsed);
              }
            }
            const pageInfo = asRecord(list?.pageInfo);
            cursors.subscribed =
              pageInfo?.hasNextPage === true && asString(pageInfo?.endCursor)
                ? (asString(pageInfo?.endCursor) ?? false)
                : false;
          }

          if (cursors.moderated !== false) {
            const list = asRecord(asRecord(identity?.redditor)?.moderatedSubreddits);
            const edges = Array.isArray(list?.edges) ? list.edges : [];
            for (const edge of edges) {
              const node = asRecord(asRecord(edge)?.node);
              if (node?.__typename === "Subreddit") {
                const parsed = parseSubredditNode(node, context.origin);
                if (parsed) moderated.push(parsed);
              }
            }
            const pageInfo = asRecord(list?.pageInfo);
            cursors.moderated =
              pageInfo?.hasNextPage === true && asString(pageInfo?.endCursor)
                ? (asString(pageInfo?.endCursor) ?? false)
                : false;
          }
        }

        // Load custom feeds (best-effort; do not fail catalog if unavailable)
        try {
          const multiAfter = cursors.multi;
          if (multiAfter !== false) {
            const data = await gql(
              OPS.MyAuthoredMultireddits,
              { withSubreddits: false, after: multiAfter },
              context,
            );
            const page = asRecord(asRecord(data.identity)?.authoredMultireddits);
            const edges = Array.isArray(page?.edges) ? page.edges : [];
            for (const edge of edges) {
              const node = asRecord(asRecord(edge)?.node);
              const name = asString(node?.name);
              const path = asString(node?.path);
              if (!name || !path) continue;
              const displayName = asString(node?.displayName) ?? name;
              const iconUrl = sanitizeHttpsUrl(node?.icon, context.origin);
              multireddits.push({
                id: name,
                name,
                displayName,
                path,
                ...(iconUrl ? { iconUrl } : {}),
              });
            }
            const pageInfo = asRecord(page?.pageInfo);
            cursors.multi =
              pageInfo?.hasNextPage === true ? (asString(pageInfo?.endCursor) ?? false) : false;
          }
        } catch (error) {
          if (!subscribed.length && !moderated.length) throw error;
          cursors.multi = false;
        }

        const dedupeAndSort = (list: SubredditSummary[]): SubredditSummary[] => {
          const map = new Map<string, SubredditSummary>();
          for (const item of list) {
            const key = item.name.toLowerCase();
            if (!map.has(key)) map.set(key, item);
          }
          return [...map.values()].sort((a, b) =>
            a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
          );
        };

        const sortedSub = dedupeAndSort(subscribed);
        const sortedMod = dedupeAndSort(moderated);
        const sections: TimelineSectionV1[] = [];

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
                ...(sub.iconUrl ? { iconUrl: sub.iconUrl } : {}),
                parameters: {
                  kind: "subreddit",
                  subreddit: sub.name,
                },
              })),
              endReached: true,
            },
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
                ...(multi.iconUrl ? { iconUrl: multi.iconUrl } : {}),
                parameters: {
                  kind: "multireddit",
                  path: multi.path,
                },
              })),
              endReached: true,
            },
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
                ...(sub.iconUrl ? { iconUrl: sub.iconUrl } : {}),
                parameters: {
                  kind: "subreddit",
                  subreddit: sub.name,
                },
              })),
              endReached: true,
            },
          });
        }

        const items: TimelineSectionV1[] = [];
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
        const more = Object.values(cursors).some(value => typeof value === "string" && value);
        const next = remaining ? { ...page, skip: page.skip + page.size } :
          more ? { after: cursors, size: page.size, skip: 0 } : undefined;
        const olderCursor = next ? JSON.stringify(next) : undefined;
        if (olderCursor && olderCursor === request.cursor) {
          throw pluginError("InvalidResponse", "error.invalidResponse", "Community list stopped advancing.");
        }
        return { items, olderCursor, endReached: !olderCursor };
      },
    },

    timelinePage: {
      async load(request, context) {
        const params = request.page.parameters ?? {};
        const cursor = request.page.direction === "older" ? request.page.cursor : undefined;

        switch (request.pageId) {
          case "subreddit":
            return await fetchSubredditFeed(
              params.subreddit ?? "",
              params.sort || "hot",
              params.time || undefined,
              cursor,
              context,
            );
          case "multireddit":
            return await fetchMultiredditFeed(
              params.path ?? "",
              params.sort || "hot",
              params.time || undefined,
              cursor,
              context,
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
              context,
            );
          default:
            throw pluginError(
              "NotFound",
              "error.notFound",
              `Unknown temporary page: ${request.pageId}`,
            );
        }
      },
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
          const permalink = asString(rawComment.permalink) ?? "";
          const parts = parsePermalinkParts(permalink);
          let parentPost: TimelinePostV1 | undefined;
          if (parts.postId) {
            const posts = await fetchPostsByIds([`t3_${parts.postId}`], context);
            if (posts[0]) {
              parentPost = mapPostToTimelinePost(posts[0], context.origin, options);
            }
          }
          const postInfo: PostSummaryInfo = {
            id: parts.postId ?? "",
            permalink: parentPost?.post.url ?? `${context.origin}/`,
          };
          const parentId = asString(rawComment.parentId);
          const post = mapCommentToPostV1(rawComment, context.origin, postInfo, {
            showUserFlair: options.showUserFlair,
            replyToId: parentId?.startsWith("t1_") ? parentId : parts.postId,
          });
          const parents: TimelinePostV1[] = parentPost && !isBlocked(parentPost.post, options) ? [parentPost] : [];
          if (parentId?.startsWith("t1_") && parentId !== rawId) {
            const parentsById = await fetchCommentsByIds([parentId], context).catch(error => {
              if (error?.code === "NotFound") return undefined;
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
            permalink: `/comments/${shortId}/`,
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
                title: { key: "post.tab.replies", fallback: "Replies" },
              },
            ],
            replyTabId: "replies",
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
                  { id: "old", title: { key: "post.sort.old", fallback: "Old" } },
                ],
              },
            },
          ],
          replyTabId: "comments",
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
          context,
        );
      },
    },

    search: {
      async posts(request, context) {
        const rawQuery = request.query.trim();
        if (!rawQuery) return { items: [], endReached: true };

        const cursor = request.page.direction === "older" ? request.page.cursor : undefined;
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
            ...(cursor ? { afterCursor: cursor } : {}),
          },
          context,
        );

        const subSearchPromise =
          !cursor && subQuery && !/\s/.test(subQuery)
            ? gql(
                OPS.CommunityPickerSearchPaginated,
                {
                  query: subQuery,
                  productSurface: PRODUCT_SURFACE,
                  first: 3,
                },
                context,
              ).catch(() => null)
            : Promise.resolve(null);

        const [postData, subData] = await Promise.all([postSearchPromise, subSearchPromise]);

        const items: TimelineItemV1[] = [];
        if (subData) {
          const communities = asRecord(asRecord(asRecord(subData.search)?.general)?.communities);
          const edges = Array.isArray(communities?.edges) ? communities.edges : [];
          let added = 0;
          for (const edge of edges) {
            const node = asRecord(asRecord(edge)?.node);
            if (node?.__typename !== "Subreddit") continue;
            const parsed = parseSubredditNode(node, context.origin);
            if (!parsed) continue;
            if (!isSubPrefix && parsed.name.toLowerCase() !== subQuery.toLowerCase()) continue;
            items.push(mapSubredditToFeedItem(parsed, context.origin, context.locale.startsWith("zh")));
            added++;
            if (added >= 2) break;
          }
        }

        const list = asRecord(asRecord(asRecord(postData.search)?.general)?.posts);
        const edges = Array.isArray(list?.edges) ? list.edges : [];
        const rawPosts = edges.map((edge) => asRecord(edge)?.node).filter(isRenderablePost);
        items.push(...await toTimelineItems(rawPosts, context.origin));

        const pageInfo = asRecord(list?.pageInfo);
        const endCursor = asString(pageInfo?.endCursor);
        const hasNext = pageInfo?.hasNextPage === true && !!endCursor;

        return {
          items,
          ...(hasNext && endCursor ? { olderCursor: endCursor } : {}),
          endReached: !hasNext,
        };
      },

      async profiles(request, context) {
        const query = request.query.trim();
        if (!query) return { items: [], endReached: true };
        const cursor = request.page.direction === "older" ? request.page.cursor : undefined;
        const pageSize = Math.min(Math.max(request.page.limit || DEFAULT_PAGE_SIZE, 1), 50);

        const data = await gql(
          OPS.SearchPeople,
          {
            query: cleanHandle(query),
            productSurface: PRODUCT_SURFACE,
            pageSize,
            ...(cursor ? { afterCursor: cursor } : {}),
          },
          context,
        );

        const list = asRecord(asRecord(asRecord(data.search)?.general)?.authors);
        const edges = Array.isArray(list?.edges) ? list.edges : [];
        const items: ProfileV1[] = [];
        for (const edge of edges) {
          const node = asRecord(asRecord(edge)?.node);
          if (node?.__typename === "Redditor" && asString(node.name)) {
            items.push(mapRedditorProfile(node, context.origin));
          }
        }
        const pageInfo = asRecord(list?.pageInfo);
        const endCursor = asString(pageInfo?.endCursor);
        const hasNext = pageInfo?.hasNextPage === true && !!endCursor;

        return {
          items,
          ...(hasNext && endCursor ? { olderCursor: endCursor } : {}),
          endReached: !hasNext,
        };
      },

      async discoverPosts(request, context) {
        const cursor = request.page.direction === "older" ? request.page.cursor : undefined;
        const [popularRes, exploreSubs] = await Promise.all([
          fetchSduiFeedPage(OPS.PopularFeedSdui, { sort: "HOT" }, cursor, context),
          !cursor ? fetchExploreSubreddits(context, 6).catch(() => []) : Promise.resolve([]),
        ]);

        const options = await readOptions();
        const items: TimelineItemV1[] = [
          ...exploreSubs.filter(sub => !options.blockedCommunities.includes(sub.name.toLowerCase()))
            .map(sub => mapSubredditToFeedItem(sub, context.origin, context.locale.startsWith("zh"))),
          ...await toTimelineItems(popularRes.posts, context.origin, undefined, options),
        ];

        return {
          items,
          ...(popularRes.nextCursor ? { olderCursor: popularRes.nextCursor } : {}),
          endReached: popularRes.endReached,
        };
      },

      async discoverHashtags(_request, context) {
        const subs = await fetchExploreSubreddits(context, 20);
        const items: HashtagV1[] = subs.map((sub) => ({
          name: `r/${sub.name}`,
          url: sub.url,
        }));
        return { items, endReached: true };
      },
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
        const cursor = request.page.direction === "older" ? request.page.cursor : undefined;
        const tabId = request.tabId || "posts";

        if (tabId === "comments") {
          const data = await gql(
            OPS.SubmittedComments,
            {
              name: username,
              sort: "NEW",
              pageSize: Math.min(Math.max(request.page.limit || DEFAULT_PAGE_SIZE, 1), 50),
              ...(cursor ? { after: cursor } : {}),
            },
            context,
          );
          const redditor = asRecord(data.redditorInfoByName);
          if (!redditor) {
            throw pluginError("NotFound", "error.notFound", `Reddit user u/${username} was not found.`);
          }
          const list = asRecord(redditor.comments);
          const edges = Array.isArray(list?.edges) ? list.edges : [];
          const listed: { id: string; postTitle: string }[] = [];
          for (const edge of edges) {
            const node = asRecord(asRecord(edge)?.node);
            const id = asString(node?.id);
            if (node?.__typename === "Comment" && id) {
              listed.push({
                id,
                postTitle: asString(asRecord(node.postInfo)?.title) ?? "",
              });
            }
          }
          const fullMap = await fetchCommentsByIds(
            listed.map((c) => c.id),
            context,
          );
          const items: TimelineItemV1[] = [];
          const options = await readOptions();
          for (const entry of listed) {
            const full = fullMap.get(entry.id);
            if (full) {
              const item = mapStandaloneCommentToItem(full, context.origin, entry.postTitle, options);
              if (item.type === "post" && !isBlocked(item.post, options)) items.push(item);
            }
          }
          const pageInfo = asRecord(list?.pageInfo);
          const endCursor = asString(pageInfo?.endCursor);
          const hasNext = pageInfo?.hasNextPage === true && !!endCursor;
          return {
            items,
            ...(hasNext && endCursor ? { olderCursor: endCursor } : {}),
            endReached: !hasNext,
          };
        }

        const data = await gql(
          OPS.SubmittedPostsFeedSdui,
          {
            username,
            sort: "NEW",
            ...(cursor ? { after: cursor } : {}),
          },
          context,
        );
        const elements = asRecord(asRecord(data.profileFeed)?.elements);
        const ids = extractSduiPostIds(elements?.edges);
        const posts = await fetchPostsByIds(ids, context);
        const pageInfo = asRecord(elements?.pageInfo);
        const endCursor = asString(pageInfo?.endCursor);
        const hasNext = pageInfo?.hasNextPage === true && !!endCursor;

        return {
          items: await toTimelineItems(posts, context.origin),
          ...(hasNext && endCursor ? { olderCursor: endCursor } : {}),
          endReached: !hasNext,
        };
      },
    },

    notification: {
      async page(request, context) {
        const cursor = request.page.direction === "older" ? request.page.cursor : undefined;
        const filterId = request.filterId || "all";

        const data = await gql(
          OPS.GetInboxNotificationFeedV2,
          {
            pageSize: 50,
            includeAnnouncement: false,
            ...(cursor ? { after: cursor } : {}),
          },
          context,
        );

        const elements = asRecord(asRecord(data.notificationInboxV2)?.elements);
        const edges = Array.isArray(elements?.edges) ? elements.edges : [];

        interface ParsedNotif {
          id: string;
          commentId: string;
          kind: "Reply" | "Mention";
          sentAt: string;
          postId?: string;
          postTitle?: string;
        }
        const byComment = new Map<string, ParsedNotif>();
        for (const edge of edges) {
          const node = asRecord(asRecord(edge)?.node);
          const notifId = asString(node?.id);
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
              sentAt: asString(node.sentAt) ?? "",
              postId: info.postId,
              postTitle: info.postTitle,
            });
          }
        }

        const list = [...byComment.values()];
        const missingTitlePostIds = [
          ...new Set(
            list
              .filter((n) => !n.postTitle && n.postId)
              .map((n) => `t3_${n.postId}`),
          ),
        ];

        const [commentsMap, posts] = await Promise.all([
          fetchCommentsByIds(
            list.map((n) => n.commentId),
            context,
          ),
          missingTitlePostIds.length
            ? fetchPostsByIds(missingTitlePostIds, context)
            : Promise.resolve([]),
        ]);

        const titleByPostId = new Map<string, string>();
        for (const p of posts) {
          const pid = asString(p.id);
          const title = asString(p.postTitle) ?? asString(p.title);
          if (pid && title) titleByPostId.set(stripPrefix(pid, "t3_"), title);
        }

        const items: TimelineItemV1[] = [];
        const options = await readOptions();
        for (const n of list) {
          const rawComment = commentsMap.get(n.commentId);
          if (!rawComment) continue;
          const postTitle = n.postTitle ?? (n.postId ? titleByPostId.get(n.postId) : "") ?? "";
          const item = mapNotificationItem(
            { id: n.id, kind: n.kind, sentAt: n.sentAt, postTitle, commentRaw: rawComment },
            context.origin,
            options,
          );
          if (item.type === "post" && !isBlocked(item.post, options)) items.push(item);
        }

        const pageInfo = asRecord(elements?.pageInfo);
        const endCursor = asString(pageInfo?.endCursor);
        const hasNext = pageInfo?.hasNextPage === true && !!endCursor;

        return {
          items,
          ...(hasNext && endCursor ? { olderCursor: endCursor } : {}),
          endReached: !hasNext,
        };
      },

    },
  },
});
