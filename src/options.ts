export interface ReadingOptions {
  showPostFlair: boolean;
  showUserFlair: boolean;
  showPreviews: boolean;
  hidePinned: boolean;
  hideNsfw: boolean;
  blockedUsers: string[];
  blockedCommunities: string[];
  blockedKeywords: string[];
  communitySort: string;
  topTime: string;
  commentSort: string;
}

function names(input: unknown, prefix?: RegExp): string[] {
  if (typeof input !== "string") return [];
  return input.split(/[\r\n,，]+/).map(value => {
    const lower = value.trim().toLowerCase();
    return prefix ? lower.replace(prefix, "") : lower;
  }).filter(Boolean);
}

function choice(value: unknown, choices: string[]): string {
  return typeof value === "string" && choices.includes(value) ? value : choices[0];
}

export async function readOptions(): Promise<ReadingOptions> {
  const values = typeof flare.storage?.open === "function"
    ? (await flare.storage.open("options").read()).values : {};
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
    commentSort: choice(values.commentSort, ["best", "top", "new", "controversial", "qa", "old"]),
  };
}

export function isBlocked(post: PostV1, options: ReadingOptions): boolean {
  if (post.author && options.blockedUsers.includes(post.author.handle.toLowerCase().replace(/^u\//, ""))) return true;
  if (!options.blockedKeywords.length) return false;
  const body = post.content.value.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").toLowerCase();
  return options.blockedKeywords.some(word => body.includes(word));
}
