// Additive API v2 fields landed in Flare master after flare-plugin-sdk@0.1.0-beta.13;
// older Hosts safely ignore unknown optional fields per ABI additive compatibility.
declare global {
  interface ReplyPreviewV1 {
    items: PostV1[];
    target?: NavigationTargetV1;
    totalCount?: number;
  }
  interface PostPresentationV1 {
    replyPreview?: ReplyPreviewV1;
  }
  interface TimelineDescriptorV1 {
    iconUrl?: string;
  }
}

export interface RedditCredential {
  userId: string;
  username: string;
  userAgent: string;
  cookies: Record<string, string>;
  tokenV2?: string;
  tokenIssuedAt?: number;
}

export interface GqlOperation {
  readonly name: string;
  readonly hash: string;
  readonly retry?: boolean;
}

export interface CommentTreeNode {
  id: string;
  fullname: string;
  raw: Record<string, unknown>;
  deleted: boolean;
  depth: number;
  replies: CommentTreeNode[];
  loadMore?: {
    count: number;
    cursor: string;
  };
}

export interface PostSummaryInfo {
  id: string;
  fullname: string;
  title: string;
  permalink: string;
  subreddit: string;
}

export interface SubredditSummary {
  id: string;
  name: string;
  url: string;
  iconUrl?: string;
  description?: string;
  subscribers?: number;
}

export interface MultiredditSummary {
  id: string;
  name: string;
  displayName: string;
  path: string;
  iconUrl?: string;
}
