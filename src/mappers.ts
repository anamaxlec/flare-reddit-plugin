import { isBlocked, ReadingOptions } from "./options";
import { contentToHtml, RedditContentPayload } from "./richtext";
import { CommentTreeNode, PostSummaryInfo, SubredditSummary } from "./types";
import {
  escapeHtml,
  hostFromOrigin,
  nonNegativeInt,
  normalizeIsoTime,
  parsePermalinkParts,
  sanitizeHttpsUrl,
  stripPrefix,
} from "./utils";

const STILL_SIZES = [
  "small",
  "medium",
  "large",
  "midlarge480",
  "xlarge",
  "xlargePlus720",
  "xxlarge",
  "xxxlarge",
  "source",
] as const;

const ASSET_SIZES = [
  "small",
  "medium",
  "large",
  "xlarge",
  "xxlarge",
  "xxxlarge",
] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function cleanIconUrl(raw: unknown, origin: string): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const cleaned = raw.trim().split("?")[0] ?? raw.trim();
  return sanitizeHttpsUrl(cleaned, origin);
}

function pickUserAvatar(obj: Record<string, unknown> | null, origin: string): string | undefined {
  if (!obj) return undefined;
  const profile = asRecord(obj.profile) ?? asRecord(obj.profileInfo);
  const styles = asRecord(profile?.styles);
  const legacyIcon = asRecord(styles?.legacyIcon);
  const snoovatar = asRecord(obj.snoovatarIcon);
  const icon = asRecord(obj.icon);
  return (
    sanitizeHttpsUrl(snoovatar?.url, origin) ??
    sanitizeHttpsUrl(icon?.url, origin) ??
    sanitizeHttpsUrl(obj.snoovatarIcon, origin) ??
    sanitizeHttpsUrl(obj.icon, origin) ??
    sanitizeHttpsUrl(obj.avatarImage, origin) ??
    sanitizeHttpsUrl(styles?.icon, origin) ??
    sanitizeHttpsUrl(legacyIcon?.url, origin)
  );
}

function pickUserBanner(obj: Record<string, unknown> | null, origin: string): string | undefined {
  if (!obj) return undefined;
  const profile = asRecord(obj.profile) ?? asRecord(obj.profileInfo);
  const styles = asRecord(profile?.styles);
  return sanitizeHttpsUrl(styles?.bannerBackgroundImage, origin);
}

export function mapAuthorProfile(
  authorInfo: unknown,
  origin: string,
): ProfileV1 | undefined {
  const info = asRecord(authorInfo);
  const name = asString(info?.name);
  if (!name || name === "[deleted]" || name === "[removed]") return undefined;
  const host = hostFromOrigin(origin);
  const avatarUrl = pickUserAvatar(info, origin);
  return {
    key: { id: name.toLowerCase(), host },
    handle: name,
    displayName: name,
    ...(avatarUrl ? { avatarUrl } : {}),
    url: `${origin}/user/${encodeURIComponent(name)}`,
  };
}

export function mapRedditorProfile(
  redditor: Record<string, unknown>,
  origin: string,
  extraCreatedAt?: unknown,
): ProfileV1 {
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
  const createdIso = createdRaw ? normalizeIsoTime(createdRaw) : undefined;

  const fields: ProfileFieldV1[] = [];
  if (karma?.fromPosts !== undefined || karma?.total !== undefined) {
    fields.push({
      name: "Post Karma",
      value: { format: "plain", value: String(postKarma) },
    });
  }
  if (karma?.fromComments !== undefined) {
    fields.push({
      name: "Comment Karma",
      value: { format: "plain", value: String(commentKarma) },
    });
  }
  if (createdIso) {
    fields.push({
      name: "Cake Day",
      value: { format: "plain", value: createdIso.slice(0, 10) },
    });
  }

  return {
    key: { id: name.toLowerCase(), host },
    handle: name,
    displayName,
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(bannerUrl ? { bannerUrl } : {}),
    ...(descriptionText ? { description: { format: "plain", value: descriptionText } } : {}),
    url: `${origin}/user/${encodeURIComponent(name)}`,
    ...(fields.length ? { fields } : {}),
  };
}

/**
 * Mirrors Hydra's Fastly 403 workaround for v.redd.it HLS playlists.
 */
function toRawHlsPlaylist(url: string): string {
  return url.replace(
    /^(https:\/\/v\.redd\.it\/\w+\/)HLSPlaylist\.m3u8.*$/,
    "$1HLSPlaylist%2Em3u8",
  );
}

function extractBestImageSource(
  container: Record<string, unknown>,
  sizes: readonly string[],
  origin: string,
): { url: string; previewUrl?: string; width?: number; height?: number } | null {
  const candidates: { url: string; width?: number; height?: number }[] = [];
  const seen = new Set<string>();
  for (const size of sizes) {
    const entry = asRecord(container[size]);
    const url = sanitizeHttpsUrl(entry?.url, origin);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const dims = asRecord(entry?.dimensions);
    const width = typeof dims?.width === "number" && dims.width > 0 ? Math.floor(dims.width) : undefined;
    const height = typeof dims?.height === "number" && dims.height > 0 ? Math.floor(dims.height) : undefined;
    candidates.push({ url, width, height });
  }
  const directUrl = sanitizeHttpsUrl(container.url, origin);
  if (directUrl && !seen.has(directUrl)) {
    const width = typeof container.width === "number" && container.width > 0 ? Math.floor(container.width) : undefined;
    const height = typeof container.height === "number" && container.height > 0 ? Math.floor(container.height) : undefined;
    candidates.push({ url: directUrl, width, height });
  }
  if (!candidates.length) return null;
  const best = candidates[candidates.length - 1];
  const preview = candidates.length > 1 ? candidates[Math.min(2, candidates.length - 2)] : undefined;
  return {
    url: best.url,
    ...(preview && preview.url !== best.url ? { previewUrl: preview.url } : {}),
    ...(best.width ? { width: best.width } : {}),
    ...(best.height ? { height: best.height } : {}),
  };
}

function extractMediaFromPost(
  post: Record<string, unknown>,
  postId: string,
  origin: string,
): MediaV1[] {
  const mediaList: MediaV1[] = [];

  // 1. Gallery images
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
        ...(best.previewUrl ? { previewUrl: best.previewUrl } : {}),
        ...(best.width ? { width: best.width } : {}),
        ...(best.height ? { height: best.height } : {}),
        ...(caption ? { description: caption } : {}),
      });
    }
    if (mediaList.length) return mediaList;
  }

  const mediaObj = asRecord(post.media);
  const stillObj = asRecord(mediaObj?.still);
  const stillBest = stillObj ? extractBestImageSource(stillObj, STILL_SIZES, origin) : null;

  // 2. Streaming video (v.redd.it HLS / MP4)
  const streaming = asRecord(mediaObj?.streaming);
  const rawHls = sanitizeHttpsUrl(streaming?.hlsUrl, origin);
  if (rawHls) {
    const hlsUrl = toRawHlsPlaylist(rawHls);
    const isGif = streaming?.isGif === true;
    const playbackMp4 =
      sanitizeHttpsUrl(asRecord(streaming?.playbackMp4)?.url, origin) ??
      sanitizeHttpsUrl(streaming?.fallbackUrl, origin);
    const dims = asRecord(streaming?.dimensions);
    const width =
      (typeof dims?.width === "number" && dims.width > 0 ? Math.floor(dims.width) : undefined) ??
      stillBest?.width;
    const height =
      (typeof dims?.height === "number" && dims.height > 0 ? Math.floor(dims.height) : undefined) ??
      stillBest?.height;
    const durationSec = typeof streaming?.duration === "number" && streaming.duration > 0
      ? streaming.duration
      : undefined;
    mediaList.push({
      id: `${postId}-video-0`,
      type: isGif ? "gif" : "video",
      url: isGif && playbackMp4 ? playbackMp4 : hlsUrl,
      ...(stillBest?.url ? { previewUrl: stillBest.url } : {}),
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
      ...(durationSec ? { durationMillis: Math.floor(durationSec * 1000) } : {}),
      ...(playbackMp4 && !isGif ? { downloadUrl: playbackMp4 } : {}),
    });
    return mediaList;
  }

  // 3. Animated MP4/GIF
  const animated = asRecord(mediaObj?.animated);
  const animatedMp4 =
    sanitizeHttpsUrl(asRecord(animated?.mp4_source)?.url, origin) ??
    sanitizeHttpsUrl(asRecord(animated?.mp4_xxxlarge)?.url, origin);
  if (animatedMp4) {
    mediaList.push({
      id: `${postId}-gif-0`,
      type: "gif",
      url: animatedMp4,
      ...(stillBest?.url ? { previewUrl: stillBest.url } : {}),
      ...(stillBest?.width ? { width: stillBest.width } : {}),
      ...(stillBest?.height ? { height: stillBest.height } : {}),
    });
    return mediaList;
  }

  // 4. Direct Imgur .gifv -> .mp4
  const postUrl = sanitizeHttpsUrl(post.url, origin);
  if (postUrl && postUrl.includes("imgur.com") && postUrl.endsWith(".gifv")) {
    mediaList.push({
      id: `${postId}-gifv-0`,
      type: "gif",
      url: postUrl.replace(/\.gifv$/, ".mp4"),
      ...(stillBest?.url ? { previewUrl: stillBest.url } : {}),
    });
    return mediaList;
  }

  // 5. Still image
  if (stillBest) {
    const altText = asString(stillObj?.altText);
    mediaList.push({
      id: `${postId}-image-0`,
      type: "image",
      url: stillBest.url,
      ...(stillBest.previewUrl ? { previewUrl: stillBest.previewUrl } : {}),
      ...(stillBest.width ? { width: stillBest.width } : {}),
      ...(stillBest.height ? { height: stillBest.height } : {}),
      ...(altText ? { description: altText } : {}),
    });
  }

  return mediaList;
}

function isRedditInternalUrl(url: string): boolean {
  return /^https:\/\/([a-z0-9-]+\.)?(reddit\.com|redd\.it)(\/|$)/i.test(url);
}

function extractPoll(post: Record<string, unknown>, postId: string): PollV1 | undefined {
  const poll = asRecord(post.poll);
  const rawOptions = Array.isArray(poll?.options) ? poll.options : [];
  if (rawOptions.length < 2) return undefined;
  const options: { title: string; votesCount?: number }[] = [];
  for (const item of rawOptions) {
    const rec = asRecord(item);
    const title = asString(rec?.text);
    if (!title) continue;
    options.push({
      title,
      ...(rec?.voteCount !== undefined ? { votesCount: nonNegativeInt(rec.voteCount) } : {}),
    });
  }
  if (options.length < 2) return undefined;
  const expiresAt = poll?.votingEndTimestamp
    ? normalizeIsoTime(poll.votingEndTimestamp)
    : undefined;
  return {
    id: `${postId}-poll`,
    options,
    enabled: false,
    ...(expiresAt ? { expiresAt } : {}),
  };
}

function formatAuthorFlairText(authorFlair: unknown): string | undefined {
  const flair = asRecord(authorFlair);
  if (!flair) return undefined;
  if (typeof flair.richtext === "string" && flair.richtext.trim()) {
    try {
      const parts = JSON.parse(flair.richtext);
      if (Array.isArray(parts)) {
        const text = parts
          .filter((p: Record<string, unknown>) => p?.e === "text" && typeof p.t === "string")
          .map((p: Record<string, unknown>) => String(p.t).trim())
          .filter(Boolean)
          .join(" ");
        if (text) return text;
      }
    } catch {
      // fall through
    }
  }
  return asString(flair.text);
}

function buildPostSubtitle(subreddit: string, postFlairText?: string, badges?: string[]): string {
  const parts: string[] = [];
  if (subreddit) {
    parts.push(subreddit.startsWith("u_") ? `u/${subreddit.slice(2)}` : `r/${subreddit}`);
  }
  if (postFlairText) parts.push(postFlairText);
  if (badges?.length) parts.push(...badges);
  return parts.join(" · ");
}

export function mapPostToTimelinePost(
  rawPost: Record<string, unknown>,
  origin: string,
  options: ReadingOptions,
  scoped = false,
  depth = 0,
): TimelinePostV1 {
  const host = hostFromOrigin(origin);
  const fullname = asString(rawPost.id) ?? "t3_unknown";
  const shortId = stripPrefix(fullname, "t3_");
  const isDeleted = rawPost.__typename === "DeletedSubredditPost";

  const community = asRecord(rawPost.subreddit) ?? asRecord(rawPost.profile);
  const subreddit = asString(community?.name) ?? "";
  const permalinkPath = asString(rawPost.permalink) ?? (subreddit ? `/r/${subreddit}/comments/${shortId}/` : `/comments/${shortId}/`);
  const canonicalUrl = sanitizeHttpsUrl(permalinkPath, origin) ?? `${origin}/comments/${shortId}/`;

  const title = asString(rawPost.postTitle) ?? asString(rawPost.title) ?? "";
  const bodyHtml = isDeleted
    ? "<p>[deleted]</p>"
    : contentToHtml(asRecord(rawPost.content) as RedditContentPayload | null, origin, shortId);

  const htmlParts: string[] = [];
  if (title) {
    htmlParts.push(`<p><strong>${escapeHtml(title)}</strong></p>`);
  }
  if (bodyHtml) {
    htmlParts.push(bodyHtml);
  }
  const contentValue = htmlParts.join("") || `<p>${escapeHtml(canonicalUrl)}</p>`;

  const media = isDeleted ? [] : extractMediaFromPost(rawPost, shortId, origin);
  const postUrl = sanitizeHttpsUrl(rawPost.url, origin);

  let card: CardV1 | undefined;
  if (
    !isDeleted &&
    postUrl &&
    !rawPost.isSelfPost &&
    !isRedditInternalUrl(postUrl) &&
    !media.some((m) => m.type === "video" || m.type === "gif")
  ) {
    const cardMedia = media.length === 1 && media[0].type === "image" ? media[0] : undefined;
    card = {
      title: title || postUrl,
      url: postUrl,
      ...(cardMedia ? { media: cardMedia } : {}),
    };
  }

  const flairObj = asRecord(rawPost.flair);
  const postFlairText = asString(flairObj?.text);
  const badges: string[] = [];
  if (rawPost.isStickied === true) badges.push("Pinned");
  if (rawPost.isLocked === true) badges.push("Locked");
  const authorSubtitle = buildPostSubtitle(scoped ? "" : subreddit, options.showPostFlair ? postFlairText : undefined, badges);

  const isNsfw = rawPost.isNsfw === true;
  const isSpoiler = rawPost.isSpoiler === true;
  const spoilerLabels: string[] = [];
  if (isNsfw) spoilerLabels.push("NSFW");
  if (isSpoiler) spoilerLabels.push("Spoiler");

  const author = isDeleted ? undefined : mapAuthorProfile(rawPost.authorInfo, origin);
  const score = nonNegativeInt(rawPost.score);
  const repliesCount = nonNegativeInt(rawPost.commentCount);
  const poll = isDeleted ? undefined : extractPoll(rawPost, shortId);

  const post: PostV1 = {
    key: { id: scoped ? "sub:" + shortId : shortId, host },
    ...(scoped ? { target: { type: "post" as const, key: { id: shortId, host } } } : {}),
    ...(author ? { author } : {}),
    createdAt: normalizeIsoTime(rawPost.createdAt),
    content: { format: "html", value: contentValue },
    url: canonicalUrl,
    ...(media.length && !card?.media ? { media } : {}),
    ...(card ? { card } : {}),
    ...(poll ? { poll } : {}),
    ...(isNsfw || isSpoiler ? { sensitive: true } : {}),
    ...(spoilerLabels.length ? { spoilerText: spoilerLabels.join(" · ") } : {}),
    favouritesCount: score,
    repliesCount,
    actions: [
      { action: "Reply", enabled: false, count: repliesCount },
    ],
    // An omitted subtitle makes Flare repeat the federated handle.
    authorSubtitle,
  };

  let presentation: PostPresentationV1 | undefined;
  if (depth < 1) {
    const crossRoot = asRecord(rawPost.crosspostRoot);
    const crossPost = asRecord(crossRoot?.post);
    if (crossPost && asString(crossPost.id) !== fullname) {
      const quoted = mapPostToTimelinePost(crossPost, origin, options, false, depth + 1);
      const source = asString(asRecord(crossPost.subreddit)?.name)?.toLowerCase();
      if (!isBlocked(quoted.post, options) && !(source && options.blockedCommunities.includes(source)) &&
          !(options.hideNsfw && crossPost.isNsfw === true)) presentation = { quotes: [quoted.post] };
    }
  }

  return presentation ? { post, presentation } : { post };
}

function getDeletedCommentId(trees: Record<string, unknown>[], index: number): string | undefined {
  const depth = Number(trees[index]?.depth ?? 0);
  for (let j = index + 1; j < trees.length; j++) {
    const nextDepth = Number(trees[j]?.depth ?? 0);
    if (nextDepth <= depth) break;
    if (nextDepth === depth + 1 && typeof trees[j]?.parentId === "string") {
      return trees[j].parentId as string;
    }
  }
  return undefined;
}

export function buildCommentForest(
  trees: unknown,
  rootFullname: string,
): { comments: CommentTreeNode[]; loadMore?: { count: number; cursor: string } } {
  const root: { replies: CommentTreeNode[]; loadMore?: { count: number; cursor: string } } = {
    replies: [],
  };
  if (!Array.isArray(trees) || !trees.length) return { comments: root.replies };

  const validTrees = trees.filter(
    (entry): entry is Record<string, unknown> => !!entry && typeof entry === "object",
  );
  if (!validTrees.length) return { comments: root.replies };

  let baseDepth = Infinity;
  for (const t of validTrees) {
    const d = Number(t.depth ?? 0);
    if (Number.isFinite(d) && d < baseDepth) baseDepth = d;
  }
  if (!Number.isFinite(baseDepth)) baseDepth = 0;

  const ancestors: CommentTreeNode[] = [];

  for (let i = 0; i < validTrees.length; i++) {
    const tree = validTrees[i];
    const depth = Number(tree.depth ?? 0);
    const level = depth - baseDepth;
    const parent: { replies: CommentTreeNode[]; loadMore?: { count: number; cursor: string } } | undefined =
      level === 0 ? root : ancestors[level - 1];
    if (!parent) continue;

    const more = asRecord(tree.more);
    if (more && typeof more.cursor === "string" && more.cursor) {
      parent.loadMore = {
        count: nonNegativeInt(more.count),
        cursor: more.cursor,
      };
      continue;
    }

    const node = asRecord(tree.node);
    if (!node) continue;

    const deleted =
      node.__typename !== "Comment" || node.isRemoved === true || !node.content;
    const rawId =
      asString(node.id) ??
      getDeletedCommentId(validTrees, i) ??
      `t1_deleted_${rootFullname}_${i}`;
    const fullname = rawId.startsWith("t1_") ? rawId : `t1_${rawId}`;
    const shortId = stripPrefix(fullname, "t1_");

    const commentNode: CommentTreeNode = {
      id: shortId,
      fullname,
      raw: node,
      deleted,
      depth: level,
      replies: [],
    };
    parent.replies.push(commentNode);
    ancestors[level] = commentNode;
    ancestors.length = level + 1;
  }

  return {
    comments: root.replies,
    ...(root.loadMore ? { loadMore: root.loadMore } : {}),
  };
}

function countDescendantReplies(node: CommentTreeNode): number {
  let total = node.replies.length + (node.loadMore?.count ?? 0);
  for (const child of node.replies) {
    total += countDescendantReplies(child);
  }
  return total;
}

export function mapCommentToPostV1(
  raw: Record<string, unknown>,
  origin: string,
  postInfo: PostSummaryInfo,
  options: { showUserFlair?: boolean; deleted?: boolean; fullname?: string; replyToId?: string; directRepliesCount?: number } = {},
): PostV1 {
  const host = hostFromOrigin(origin);
  const deleted =
    options.deleted ?? (raw.__typename !== "Comment" || raw.isRemoved === true || !raw.content);
  const fullname = options.fullname ?? asString(raw.id) ?? "t1_unknown";
  const shortId = stripPrefix(fullname, "t1_");

  const removedLabel =
    !raw.removedByCategory || raw.removedByCategory === "DELETED" ? "[deleted]" : "[removed]";
  const bodyHtml = deleted
    ? `<p>${removedLabel}</p>`
    : contentToHtml(asRecord(raw.content) as RedditContentPayload | null, origin, shortId) ||
      "<p></p>";

  const author = deleted ? undefined : mapAuthorProfile(raw.authorInfo, origin);
  const badges: string[] = [];
  if (raw.isOP === true) badges.push("OP");
  if (raw.distinguishedAs === "MODERATOR") badges.push("MOD");
  if (raw.isStickied === true) badges.push("Pinned");
  const flair = deleted ? undefined : formatAuthorFlairText(raw.authorFlair);
  if (flair && options.showUserFlair !== false) badges.push(flair);

  const permalink = sanitizeHttpsUrl(raw.permalink, origin) ?? postInfo.permalink;
  const score = raw.isScoreHidden === true ? 0 : nonNegativeInt(raw.score);
  const repliesCount = options.directRepliesCount;

  return {
    key: { id: fullname, host },
    ...(author ? { author } : {}),
    createdAt: normalizeIsoTime(raw.createdAt),
    content: { format: "html", value: bodyHtml },
    url: permalink,
    ...(options.replyToId ? { replyTo: { id: options.replyToId, host } } : {}),
    favouritesCount: score,
    repliesCount,
    actions: [{ action: "Reply", enabled: false, count: repliesCount }],
    authorSubtitle: badges.join(" · "),
  };
}

export function mapCommentTreeToTimelineItems(
  nodes: readonly CommentTreeNode[],
  origin: string,
  postInfo: PostSummaryInfo,
  sortId: string,
  parentReplyToId: string,
  options: ReadingOptions,
): TimelineItemV1[] {
  return nodes.flatMap((node): TimelineItemV1[] => {
    const totalReplies = countDescendantReplies(node);
    const post = mapCommentToPostV1(node.raw, origin, postInfo, {
      showUserFlair: options.showUserFlair,
      deleted: node.deleted,
      fullname: node.fullname,
      replyToId: parentReplyToId,
      directRepliesCount: node.loadMore ? undefined : node.replies.length,
    });

    if (isBlocked(post, options)) {
      if (!totalReplies) return [];
      post.author = undefined;
      post.authorSubtitle = undefined;
      post.content = { format: "plain", value: "[blocked]" };
    }
    if (node.replies.length || node.loadMore) {
      const previewItems: PostV1[] = [];
      for (const child of node.replies) {
        if (!options.showPreviews || previewItems.length === 2) break;
        const preview = mapCommentToPostV1(child.raw, origin, postInfo, {
          showUserFlair: options.showUserFlair,
          deleted: child.deleted,
          fullname: child.fullname,
          replyToId: node.fullname,
          directRepliesCount: child.loadMore ? undefined : child.replies.length,
        });
        if (!isBlocked(preview, options)) previewItems.push(preview);
      }
      const hasDeepOrMore =
        !!node.loadMore ||
        node.replies.length > previewItems.length ||
        node.replies.some((child) => child.replies.length > 0 || !!child.loadMore);

      const replyPreview: ReplyPreviewV1 = {
        items: previewItems,
        totalCount: Math.max(totalReplies, previewItems.length),
        ...(hasDeepOrMore
          ? {
              target: {
                type: "timelinePage",
                pageId: "comment_replies",
                title: { key: "replies.pageTitle", fallback: "Replies" },
                parameters: {
                  postId: postInfo.id,
                  commentId: node.fullname,
                  sort: sortId,
                },
              },
            }
          : {}),
      };
      return [{ type: "post", post, presentation: { replyPreview } }];
    }

    return [{ type: "post", post }];
  });
}

export function mapStandaloneCommentToItem(
  raw: Record<string, unknown>,
  origin: string,
  postTitle: string,
  options: ReadingOptions,
): TimelineItemV1 {
  const permalink = asString(raw.permalink) ?? "";
  const parts = parsePermalinkParts(permalink);
  const postId = parts.postId ?? "";
  const postPermalink = sanitizeHttpsUrl(
    permalink ? permalink.replace(/[^/]+\/?$/, "") : postId ? `/comments/${postId}/` : "/",
    origin,
  ) ?? `${origin}/`;
  const postInfo: PostSummaryInfo = {
    id: postId,
    permalink: postPermalink,
  };
  const post = mapCommentToPostV1(raw, origin, postInfo, {
    showUserFlair: options.showUserFlair,
    replyToId: postId || undefined,
  });

  post.target = { type: "post", key: post.key };
  post.key = { ...post.key, id: "preview:" + post.key.id };
  if (postTitle) {
    const header = `<p><em>${escapeHtml(postTitle)}</em></p>`;
    post.content = {
      format: "html",
      value: `${header}${post.content.value}`,
    };
  }

  return { type: "post", post };
}

function formatCount(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(count);
}

export function mapSubredditToFeedItem(
  sub: SubredditSummary,
  origin: string,
  chinese: boolean,
): TimelineItemV1 {
  const descParts: string[] = [];
  if (sub.subscribers && sub.subscribers > 0) {
    descParts.push(`${formatCount(sub.subscribers)}${chinese ? " 位成员" : " members"}`);
  }
  if (sub.description) {
    descParts.push(sub.description);
  }
  return {
    type: "feed",
    feed: {
      url: sanitizeHttpsUrl(sub.url, origin) ?? `${origin}/r/${encodeURIComponent(sub.name)}/`,
      createdAt: new Date(0).toISOString(),
      source: {
        name: chinese ? "Reddit 社区" : "Reddit community",
        ...(sub.iconUrl ? { iconUrl: sub.iconUrl } : {}),
      },
      title: `r/${sub.name}`,
      ...(descParts.length
        ? { description: { format: "plain", value: descParts.join(" · ") } }
        : {}),
      target: {
        type: "timelinePage",
        pageId: "subreddit",
        title: { value: `r/${sub.name}` },
        parameters: {
          subreddit: sub.name,
        },
      },
    },
  };
}

export function parseSubredditNode(
  node: Record<string, unknown>,
  origin: string,
): SubredditSummary | null {
  const name = asString(node.name);
  if (!name) return null;
  const styles = asRecord(node.styles);
  const legacyIcon = asRecord(styles?.legacyIcon);
  const iconUrl = cleanIconUrl(styles?.icon, origin) ?? cleanIconUrl(legacyIcon?.url, origin);
  return {
    id: stripPrefix(asString(node.id) ?? name, "t5_"),
    name,
    url: `${origin}/r/${encodeURIComponent(name)}/`,
    ...(iconUrl ? { iconUrl } : {}),
    ...(asString(node.publicDescriptionText) ? { description: asString(node.publicDescriptionText) } : {}),
    ...(node.subscribersCount !== undefined ? { subscribers: nonNegativeInt(node.subscribersCount) } : {}),
  };
}

export function mapNotificationItem(
  notification: {
    id: string;
    kind: "Reply" | "Mention";
    sentAt: string;
    postTitle: string;
    commentRaw: Record<string, unknown>;
  },
  origin: string,
  options: ReadingOptions,
): TimelineItemV1 {
  const host = hostFromOrigin(origin);
  const item = mapStandaloneCommentToItem(notification.commentRaw, origin, notification.postTitle, options);
  if (item.type !== "post") return item;
  const createdAt = normalizeIsoTime(notification.sentAt, item.post.createdAt);
  const message: MessageV1 = {
    key: { id: `notif-msg:${notification.id}`, host },
    createdAt,
    kind: notification.kind,
    ...(item.post.author ? { actor: item.post.author } : {}),
    target: item.post.target,
  };
  return {
    type: "post",
    post: item.post,
    presentation: {
      ...(item.presentation ?? {}),
      message,
      notificationKey: { id: `notif:${notification.id}`, host },
    },
  };
}
