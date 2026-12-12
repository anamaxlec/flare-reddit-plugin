import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import Ajv from "ajv";

const ORIGIN = "https://www.reddit.com";
const HOST = "www.reddit.com";

function makeJwt(payload) {
  const encode = (obj) =>
    Buffer.from(JSON.stringify(obj), "utf8")
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.sig`;
}

function makeFreshToken(sub = "t2_alice", expOffsetSec = 3600) {
  return makeJwt({ lid: sub, exp: Math.floor(Date.now() / 1000) + expOffsetSec });
}

function makeSessionCookie(sub = "t2_alice") {
  return makeJwt({ sub, iat: Math.floor(Date.now() / 1000) });
}

function createHostHarness(options = {}) {
  let storedCredential = options.initialCredential ?? null;
  let revisionCounter = 1;
  let plugin;
  const requests = [];

  const flare = {
    error(err) {
      const e = new Error(err.message?.value ?? err.message?.fallback ?? err.code);
      e.code = err.code;
      e.pluginError = err;
      return e;
    },
    credential: {
      async read(opts) {
        if (opts?.withRevision) {
          return {
            value: storedCredential ? JSON.parse(JSON.stringify(storedCredential)) : null,
            revision: `rev-${revisionCounter}`,
          };
        }
        return storedCredential ? JSON.parse(JSON.stringify(storedCredential)) : null;
      },
      async replace(next, opts) {
        if (opts?.expectedRevision && opts.expectedRevision !== `rev-${revisionCounter}`) {
          return false;
        }
        storedCredential = JSON.parse(JSON.stringify(next));
        revisionCounter += 1;
        return true;
      },
    },
    storage: { open: () => ({ read: async () => ({ values: options.settings ?? {} }) }) },
    http: {
      async request(req) {
        requests.push(req);
        return await options.onHttp(req);
      },
    },
  };

  // Intentionally omit Node/browser globals (fetch, URL, atob, btoa, Buffer, setTimeout)
  // to verify pure ES2020 compatibility with Flare's QuickJS / JSC / AndroidX JS runtimes.
  const code = readFileSync(new URL("../plugin.js", import.meta.url), "utf8");
  runInNewContext(code, {
    defineFlareSocialPlugin(def) {
      plugin = def;
    },
    flare,
  });

  return {
    plugin,
    requests,
    getCredential: () => storedCredential,
    setCredential: (next) => {
      storedCredential = next;
      revisionCounter += 1;
    },
  };
}

function accountContext(overrides = {}) {
  return {
    pluginId: "dev.maxlec.reddit",
    platformId: "reddit",
    packageHash: "test-hash",
    scope: "account",
    origin: ORIGIN,
    accountId: "alice",
    locale: "zh-Hans",
    approvedOrigins: [ORIGIN, "https://cf.gql-fed.reddit.com", "https://old.reddit.com"],
    credentialAvailable: true,
    assetHandles: [],
    ...overrides,
  };
}

function sampleRawPost(id = "t3_abc123", extra = {}) {
  return {
    __typename: "SubredditPost",
    id,
    postTitle: "Hello Reddit in Flare",
    permalink: `/r/programming/comments/${id.replace(/^t3_/, "")}/hello_reddit/`,
    url: `https://www.reddit.com/r/programming/comments/${id.replace(/^t3_/, "")}/hello_reddit/`,
    isSelfPost: true,
    createdAt: "2026-12-01T10:20:30.123456+0000",
    score: 420,
    commentCount: 15,
    isNsfw: false,
    isSpoiler: false,
    authorInfo: { name: "Alice" },
    subreddit: {
      name: "programming",
      styles: { icon: "https://styles.redditmedia.com/t5_prog/icon.png?width=256" },
    },
    flair: { text: "Discussion" },
    content: {
      richtext: JSON.stringify({
        document: [
          {
            e: "par",
            c: [
              { e: "text", t: "Check ", f: [[1, 0, 5]] },
              { e: "r/", t: "programming" },
              { e: "text", t: " and " },
              { e: "link", t: "docs", u: "https://example.com/docs" },
            ],
          },
        ],
      }),
      markdown: "Check r/programming and [docs](https://example.com/docs)",
    },
    ...extra,
  };
}

test("manifest conforms strictly to SDK JSON Schema and all locale keys exist", () => {
  const schema = JSON.parse(
    readFileSync(
      new URL("../node_modules/flare-plugin-sdk/skill/flare-plugin/manifest.schema.json", import.meta.url),
      "utf8",
    ),
  );
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  const ajv = new Ajv({ strict: true, allErrors: true });
  const validate = ajv.compile(schema);
  assert.equal(validate(manifest), true, JSON.stringify(validate.errors, null, 2));

  const zh = JSON.parse(readFileSync(new URL("../locales/zh-Hans.json", import.meta.url), "utf8"));
  const en = JSON.parse(readFileSync(new URL("../locales/en.json", import.meta.url), "utf8"));

  const keys = [];
  const collect = (value) => {
    if (!value || typeof value !== "object") return;
    if (typeof value.key === "string" && typeof value.fallback === "string") {
      keys.push(value.key);
    }
    for (const child of Object.values(value)) collect(child);
  };
  collect(manifest);

  for (const key of keys) {
    assert.ok(zh[key], `Missing key ${key} in locales/zh-Hans.json`);
    assert.ok(en[key], `Missing key ${key} in locales/en.json`);
  }
});

test("WebCookie login exchanges reddit_session for token_v2 and verifies account", async () => {
  const sessionCookie = makeSessionCookie("t2_alice");
  const renewedSession = makeSessionCookie("t2_alice");
  const freshToken = makeFreshToken("t2_alice");
  const probeUrl = `${ORIGIN}/`;

  const harness = createHostHarness({
    async onHttp(req) {
      if (req.method === "HEAD" && req.url === `${ORIGIN}/`) {
        assert.ok(req.cookies.some((c) => c.name === "reddit_session"));
        return {
          status: 200,
          headers: {
            "set-cookie": [
              `loid=00000001; Path=/; Secure`,
              `csrf_token=csrf123; Path=/; Secure`,
              `reddit_session=${renewedSession}; Path=/; HttpOnly; Secure`,
            ],
          },
          body: "",
          url: `${ORIGIN}/`,
        };
      }
      if (req.method === "POST" && req.url === `${ORIGIN}/svc/shreddit/graphql`) {
        assert.equal(req.cookies.some((c) => c.name === "token_v2"), false);
        assert.ok(req.cookies.some((c) => c.name === "csrf_token" && c.value === "csrf123"));
        return {
          status: 400,
          headers: {
            "set-cookie": [`token_v2=${freshToken}; Path=/; Secure; HttpOnly`],
          },
          body: "{}",
          url: req.url,
        };
      }
      if (req.url === "https://cf.gql-fed.reddit.com/") {
        assert.equal(req.authorization?.token, freshToken);
        assert.equal(req.body?.value?.operationName, "GetAccount");
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            data: {
              identity: {
                createdAt: "2020-05-10T00:00:00.000000+0000",
                redditor: {
                  id: "t2_alice",
                  name: "Alice",
                  karma: { fromPosts: 1200, fromComments: 3400 },
                },
              },
            },
          }),
        };
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    },
  });

  const loginContext = accountContext({ scope: "login", credentialAvailable: false, accountId: undefined });
  const began = await harness.plugin.login.browser.begin({ methodId: "browser", origin: ORIGIN, flowId: "f1", values: {} }, loginContext);
  assert.deepEqual(JSON.parse(JSON.stringify(began)), { type: "webCookie", startUrl: `${ORIGIN}/login` });

  const pending = await harness.plugin.login.browser.check(
    { methodId: "browser", origin: ORIGIN, flowId: "f1", cookies: { cookies: [] } },
    loginContext,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(pending)), { type: "pending" });

  const success = await harness.plugin.login.browser.check(
    {
      methodId: "browser",
      origin: ORIGIN,
      flowId: "f1",
      userAgent: "Mozilla/5.0 TestWebView/1.0 Safari/604.1",
      cookies: {
        cookies: [{ sourceUrl: probeUrl, name: "reddit_session", value: sessionCookie }],
      },
    },
    loginContext,
  );
  assert.equal(success.type, "success");
  assert.equal(success.value.accountId, "alice");
  assert.equal(success.value.profile.handle, "Alice");
  assert.equal(success.value.profile.key.host, HOST);
  assert.equal(success.value.credential.tokenV2, freshToken);
  assert.equal(success.value.credential.cookies.reddit_session, renewedSession);
  assert.ok(success.value.capabilities["flare.datasource.post/v1"].includes("contextTabs"));
});

test("GQL refreshes expired/401 token_v2 atomically and retries request", async () => {
  const sessionCookie = makeSessionCookie("t2_alice");
  const oldToken = makeFreshToken("t2_alice", 3600);
  const newToken = makeFreshToken("t2_alice", 7200);
  let gqlCalls = 0;

  const harness = createHostHarness({
    initialCredential: {
      userId: "t2_alice",
      username: "Alice",
      userAgent: "Mozilla/5.0 TestWebView/1.0",
      cookies: { reddit_session: sessionCookie, token_v2: oldToken },
      tokenV2: oldToken,
      tokenIssuedAt: Date.now() - 120_000,
    },
    async onHttp(req) {
      if (req.method === "HEAD" && req.url === `${ORIGIN}/`) {
        return { status: 200, headers: { "set-cookie": ["loid=l1; Path=/"] }, body: "" };
      }
      if (req.method === "POST" && req.url === `${ORIGIN}/svc/shreddit/graphql`) {
        return {
          status: 400,
          headers: { "set-cookie": [`token_v2=${newToken}; Path=/`] },
          body: "{}",
        };
      }
      if (req.url === "https://cf.gql-fed.reddit.com/") {
        const op = req.body.value.operationName;
        if (op === "HomeFeedSdui") {
          gqlCalls += 1;
          if (gqlCalls === 1) {
            return { status: 401, headers: {}, body: "Unauthorized" };
          }
          assert.equal(req.authorization.token, newToken);
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({
              data: {
                homeFeedV3: {
                  elements: {
                    edges: [{ node: { groupId: "t3_abc123" } }, { node: { id: "t3_ad", adPayload: { id: 1 } } }],
                    pageInfo: { hasNextPage: true },
                  },
                },
              },
            }),
          };
        }
        if (op === "PostsByIds") {
          assert.deepEqual(JSON.parse(JSON.stringify(req.body.value.variables.ids)), ["t3_abc123"]);
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({ data: { postsInfoByIds: [sampleRawPost("t3_abc123")] } }),
          };
        }
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    },
  });

  const page = await harness.plugin.capabilities.timeline.page(
    { timelineId: "home", parameters: {}, page: { direction: "refresh", limit: 20, parameters: {} } },
    accountContext(),
  );
  assert.equal(gqlCalls, 2);
  assert.equal(harness.getCredential().tokenV2, newToken);
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].post.key.id, "abc123");
  assert.match(page.items[0].post.content.value, /<strong>Hello Reddit in Flare<\/strong>/);
  assert.match(page.items[0].post.content.value, /https:\/\/www\.reddit\.com\/r\/programming/);
  assert.equal(page.items[0].post.authorSubtitle, "r/programming · Discussion");
  assert.equal(page.olderCursor, "t3_abc123");
  assert.equal(page.endReached, false);
});

test("r/all timeline fetches IDs via old.reddit.com and hydrates media/video/crosspost/poll", async () => {
  const token = makeFreshToken("t2_alice");
  const sessionCookie = makeSessionCookie("t2_alice");

  const videoPost = sampleRawPost("t3_vid1", {
    isSelfPost: false,
    isNsfw: true,
    media: {
      still: {
        large: { url: "https://preview.redd.it/thumb.jpg", dimensions: { width: 640, height: 360 } },
      },
      streaming: {
        hlsUrl: "https://v.redd.it/xyz999/HLSPlaylist.m3u8?a=1",
        isGif: false,
        duration: 12.5,
        playbackMp4: { url: "https://v.redd.it/xyz999/DASH_720.mp4" },
      },
    },
    crosspostRoot: {
      post: sampleRawPost("t3_orig99", { postTitle: "Original Post" }),
    },
    poll: {
      options: [
        { id: "o1", text: "Yes", voteCount: 10 },
        { id: "o2", text: "No", voteCount: 4 },
      ],
    },
  });

  const harness = createHostHarness({
    initialCredential: {
      userId: "t2_alice",
      username: "Alice",
      userAgent: "Mozilla/5.0 Test/1.0",
      cookies: { reddit_session: sessionCookie, token_v2: token },
      tokenV2: token,
      tokenIssuedAt: Date.now(),
    },
    async onHttp(req) {
      if (req.url === "https://old.reddit.com/r/all/hot/") {
        return {
          status: 200,
          headers: {},
          body: `
            <div class=" thing id-t3_ad1" data-fullname="t3_ad1" data-promoted="true"></div>
            <div class=" thing id-t3_vid1" data-fullname="t3_vid1"></div>
          `,
        };
      }
      if (req.url === "https://cf.gql-fed.reddit.com/" && req.body.value.operationName === "PostsByIds") {
        assert.deepEqual(JSON.parse(JSON.stringify(req.body.value.variables.ids)), ["t3_vid1"]);
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({ data: { postsInfoByIds: [videoPost] } }),
        };
      }
      throw new Error(`Unexpected request: ${req.url}`);
    },
  });

  const res = await harness.plugin.capabilities.timeline.page(
    { timelineId: "all", parameters: {}, page: { direction: "refresh", limit: 20, parameters: {} } },
    accountContext(),
  );
  assert.equal(res.items.length, 1);
  const item = res.items[0];
  assert.equal(item.post.sensitive, true);
  assert.equal(item.post.spoilerText, "NSFW");
  assert.equal(item.post.media[0].type, "video");
  assert.equal(item.post.media[0].url, "https://v.redd.it/xyz999/HLSPlaylist%2Em3u8");
  assert.equal(item.post.media[0].downloadUrl, "https://v.redd.it/xyz999/DASH_720.mp4");
  assert.equal(item.post.poll.enabled, false);
  assert.equal(item.post.poll.options[0].votesCount, 10);
  assert.equal(item.presentation.quotes[0].key.id, "orig99");
});

test("tabCatalog, post contextTabs/contextPage, comment replyPreview drill-down, search, profile, and notifications work end-to-end", async () => {
  const token = makeFreshToken("t2_alice");
  const sessionCookie = makeSessionCookie("t2_alice");

  const commentC1 = {
    __typename: "Comment",
    id: "t1_c1",
    createdAt: "2026-12-01T11:00:00.000000+0000",
    score: 55,
    isOP: true,
    authorInfo: { name: "Alice" },
    permalink: "/r/programming/comments/abc123/hello_reddit/c1/",
    content: { markdown: "Top level comment" },
  };
  const commentC2 = {
    __typename: "Comment",
    id: "t1_c2",
    createdAt: "2026-12-01T11:05:00.000000+0000",
    score: 12,
    authorInfo: { name: "Bob" },
    permalink: "/r/programming/comments/abc123/hello_reddit/c2/",
    content: { markdown: "Nested reply" },
  };

  const harness = createHostHarness({
    initialCredential: {
      userId: "t2_alice",
      username: "Alice",
      userAgent: "Mozilla/5.0 Test/1.0",
      cookies: { reddit_session: sessionCookie, token_v2: token },
      tokenV2: token,
      tokenIssuedAt: Date.now(),
    },
    async onHttp(req) {
      const { operationName, variables } = req.body.value;
      switch (operationName) {
        case "UserSubreddits":
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({
              data: {
                identity: {
                  subscribedSubredditInfos: {
                    edges: [
                      {
                        node: {
                          __typename: "Subreddit",
                          id: "t5_1",
                          name: "rust",
                          styles: { icon: "https://styles.redditmedia.com/rust.png?size=64" },
                        },
                      },
                    ],
                    pageInfo: { hasNextPage: false },
                  },
                  redditor: {
                    moderatedSubreddits: { edges: [], pageInfo: { hasNextPage: false } },
                  },
                },
              },
            }),
          };
        case "MyAuthoredMultireddits":
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({
              data: {
                identity: {
                  authoredMultireddits: {
                    edges: [
                      {
                        node: {
                          name: "tech",
                          displayName: "Tech News",
                          path: "/user/Alice/m/tech",
                        },
                      },
                    ],
                    pageInfo: { hasNextPage: false },
                  },
                },
              },
            }),
          };
        case "PostsByIds":
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({ data: { postsInfoByIds: [sampleRawPost("t3_abc123")] } }),
          };
        case "PostComments":
          if (variables.focusedCommentContext) {
            return {
              status: 200,
              headers: {},
              body: JSON.stringify({
                data: {
                  postInfoById: {
                    commentForest: {
                      trees: [
                        { depth: 0, node: commentC1 },
                        { depth: 1, node: commentC2 },
                      ],
                    },
                  },
                },
              }),
            };
          }
          assert.equal(variables.sortType, "TOP");
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({
              data: {
                postInfoById: {
                  commentForest: {
                    trees: [
                      { depth: 0, node: commentC1 },
                      { depth: 1, node: commentC2 },
                      { depth: 1, more: { count: 3, cursor: "more-child" } },
                      { depth: 0, more: { count: 10, cursor: "more-root" } },
                    ],
                  },
                },
              },
            }),
          };
        case "SearchPosts":
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({
              data: {
                search: {
                  general: {
                    posts: {
                      edges: [{ node: sampleRawPost("t3_abc123") }],
                      pageInfo: { hasNextPage: false },
                    },
                  },
                },
              },
            }),
          };
        case "CommunityPickerSearchPaginated":
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({
              data: {
                search: {
                  general: {
                    communities: {
                      edges: [
                        {
                          node: {
                            __typename: "Subreddit",
                            id: "t5_2",
                            name: "programming",
                            subscribersCount: 6500000,
                            publicDescriptionText: "Computer Programming",
                          },
                        },
                      ],
                    },
                  },
                },
              },
            }),
          };
        case "UserProfile":
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({
              data: {
                redditorInfoByName: {
                  __typename: "Redditor",
                  id: "t2_bob",
                  name: "Bob",
                  karma: { fromPosts: 50, fromComments: 99 },
                  profile: { createdAt: "2021-01-02T00:00:00+0000" },
                },
              },
            }),
          };
        case "GetInboxNotificationFeedV2":
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({
              data: {
                notificationInboxV2: {
                  elements: {
                    edges: [
                      {
                        node: {
                          id: "n1",
                          sentAt: "2026-12-01T12:00:00+0000",
                          readAt: null,
                          comment: { id: "t1_c2" },
                          context: { messageType: "COMMENT_REPLY", post: { id: "t3_abc123", title: "Hello Reddit in Flare" } },
                        },
                      },
                    ],
                    pageInfo: { hasNextPage: false },
                  },
                },
              },
            }),
          };
        case "LiveCommentsByIds":
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({ data: { commentsByIds: [commentC2] } }),
          };
        default:
          throw new Error(`Unhandled GQL op: ${operationName}`);
      }
    },
  });

  const ctx = accountContext();
  const refresh = { direction: "refresh", limit: 20, parameters: {} };

  // 1. Tab Catalog
  const catalog = await harness.plugin.capabilities.tabCatalog.page(refresh, ctx);
  assert.equal(catalog.items.length, 2);
  const first = await harness.plugin.capabilities.tabCatalog.page({ ...refresh, limit: 1 }, ctx);
  assert.equal(first.endReached, false);
  const second = await harness.plugin.capabilities.tabCatalog.page({ ...refresh, limit: 1, direction: "older", cursor: first.olderCursor }, ctx);
  assert.equal(second.items[0].id, "multireddits");
  assert.equal(second.endReached, true);
  assert.equal(catalog.items[0].id, "subscribed");
  assert.equal(catalog.items[0].timelines.items[0].title.value, "r/rust");
  assert.equal(catalog.items[0].timelines.items[0].iconUrl, "https://styles.redditmedia.com/rust.png");
  assert.equal(catalog.items[1].id, "multireddits");

  // 2. Post detail + contextTabs + contextPage + comment_replies drill-down
  const mark = harness.requests.length;
  const detail = await harness.plugin.capabilities.post.detail({ key: { id: "abc123", host: HOST } }, ctx);
  assert.equal(detail.post.key.id, "abc123");

  const tabs = await harness.plugin.capabilities.post.contextTabs({ key: { id: "abc123", host: HOST } }, ctx);
  assert.equal(tabs.replyTabId, "comments");
  assert.equal(tabs.tabs[0].filter.options.length, 6);

  const commentsPage = await harness.plugin.capabilities.post.contextPage(
    { key: { id: "abc123", host: HOST }, tabId: "comments", filterId: "top", page: refresh },
    ctx,
  );
  assert.equal(commentsPage.items.length, 1);
  assert.equal(commentsPage.olderCursor, "more-root");
  assert.equal(commentsPage.endReached, false);
  const replyPreview = commentsPage.items[0].presentation.replyPreview;
  assert.equal(replyPreview.items[0].key.id, "t1_c2");
  assert.equal(replyPreview.totalCount, 4);
  assert.equal(commentsPage.items[0].post.repliesCount, undefined);
  assert.equal(replyPreview.items[0].repliesCount, 0);
  assert.equal(replyPreview.items[0].authorSubtitle, "");
  assert.equal(replyPreview.target.type, "timelinePage");
  assert.equal(replyPreview.target.pageId, "comment_replies");

  const drillDown = await harness.plugin.capabilities.timelinePage.load(
    {
      pageId: "comment_replies",
      page: { ...refresh, parameters: replyPreview.target.parameters },
    },
    ctx,
  );
  assert.equal(drillDown.items.length, 1);
  assert.equal(drillDown.items[0].post.key.id, "t1_c2");

  assert.equal(detail.post.sourceChannel, undefined);
  assert.equal(commentsPage.items[0].post.sourceChannel, undefined);
  assert.equal(drillDown.items[0].post.sourceChannel, undefined);
  assert.deepEqual(harness.requests.slice(mark).map(r => r.body.value.operationName), ["PostsByIds", "PostComments", "PostComments"]);
  // 3. Search posts with r/ prefix adds direct subreddit feed card
  const searchRes = await harness.plugin.capabilities.search.posts({ query: "r/programming", page: refresh }, ctx);
  assert.equal(searchRes.items[0].type, "feed");
  assert.equal(searchRes.items[0].feed.target.pageId, "subreddit");
  assert.equal(searchRes.items[0].feed.target.parameters.subreddit, "programming");
  assert.equal(searchRes.items[1].type, "post");

  const byLink = await harness.plugin.capabilities.search.posts({
    query: "https://www.reddit.com" + commentC2.permalink, page: refresh,
  }, ctx);
  assert.equal(byLink.items[0].post.target.key.id, "t1_c2");
  assert.equal(byLink.items[0].post.key.id, "preview:t1_c2");

  // 4. Profile byHandle
  const prof = await harness.plugin.capabilities.profile.byHandle({ handle: "u/Bob", host: HOST }, ctx);
  assert.equal(prof.key.id, "bob");
  assert.equal(prof.handle, "Bob");

  // 5. Notifications without a persistent unread badge
  assert.equal(harness.plugin.capabilities.notification.badge, undefined);
  const notifs = await harness.plugin.capabilities.notification.page({ filterId: "comment", page: refresh }, ctx);
  assert.equal(notifs.items.length, 1);
  assert.equal(notifs.items[0].presentation.message.kind, "Reply");
  assert.equal(notifs.items[0].presentation.notificationKey.id, "notif:n1");
});

test("sessionChallenge recovers from Reddit anti-bot challenge and unknown timelines reject with Unsupported", async () => {
  const sessionCookie = makeSessionCookie("t2_alice");
  const expiredToken = makeFreshToken("t2_alice", -100);
  const freshToken = makeFreshToken("t2_alice", 7200);
  let conflict = false;
  let blocked = true;

  const harness = createHostHarness({
    initialCredential: {
      userId: "t2_alice",
      username: "Alice",
      userAgent: "Mozilla/5.0 Test/1.0",
      cookies: { reddit_session: sessionCookie },
      tokenV2: expiredToken,
      tokenIssuedAt: Date.now() - 300_000,
    },
    async onHttp(req) {
      if (req.method === "HEAD" && req.url === `${ORIGIN}/`) {
        return { status: 200, headers: { "set-cookie": ["loid=l2; Path=/"] }, body: "" };
      }
      if (req.method === "POST" && req.url === `${ORIGIN}/svc/shreddit/graphql`) {
        if (blocked) {
          return {
            status: 403,
            headers: {},
            body: "<html><title>Reddit - Prove your humanity</title></html>",
          };
        }
        return {
          status: 400,
          headers: { "set-cookie": [`token_v2=${freshToken}; Path=/`] },
          body: "{}",
        };
      }
      if (req.url === "https://cf.gql-fed.reddit.com/" && req.body.value.operationName === "GetAccount") {
        if (conflict) harness.setCredential({ ...harness.getCredential(), userAgent: "other update" });
        return {
          status: 200,
          headers: {},
          body: JSON.stringify({
            data: { identity: { redditor: { id: "t2_alice", name: "Alice" } } },
          }),
        };
      }
      throw new Error(`Unexpected request: ${req.method} ${req.url}`);
    },
  });

  const ctx = accountContext();
  await assert.rejects(
    harness.plugin.capabilities.timeline.page(
      { timelineId: "popular", parameters: {}, page: { direction: "refresh", limit: 20, parameters: {} } },
      ctx,
    ),
    { code: "ChallengeRequired" },
  );

  blocked = false;
  conflict = true;
  const pending = await harness.plugin.capabilities.sessionChallenge.complete({
    challengeUrl: ORIGIN + "/", cookies: { cookies: [{ sourceUrl: ORIGIN + "/", name: "reddit_session", value: sessionCookie }] },
  }, ctx);
  assert.equal(pending.type, "pending");
  assert.equal(harness.getCredential().userAgent, "other update");
  conflict = false;
  const completed = await harness.plugin.capabilities.sessionChallenge.complete(
    {
      challengeUrl: `${ORIGIN}/`,
      userAgent: "Mozilla/5.0 RecoveredWebView/1.0",
      cookies: {
        cookies: [{ sourceUrl: `${ORIGIN}/`, name: "reddit_session", value: sessionCookie }],
      },
    },
    ctx,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(completed)), { type: "completed" });
  assert.equal(harness.getCredential().tokenV2, freshToken);
  assert.equal(harness.getCredential().userAgent, "Mozilla/5.0 RecoveredWebView/1.0");

  await assert.rejects(
    harness.plugin.capabilities.timeline.page(
      { timelineId: "nonexistent", parameters: {}, page: { direction: "refresh", limit: 20, parameters: {} } },
      ctx,
    ),
    { code: "Unsupported" },
  );
});

test("community preferences preserve direct visits, filter mixed feeds and page past 200 subscriptions", async () => {
  const settings = { communitySort: "top", topTime: "week", blockedCommunities: "r/Programming", showPostFlair: false };
  const token = makeFreshToken("t2_alice");
  const harness = createHostHarness({
    settings,
    initialCredential: {
      userId: "t2_alice", username: "Alice", userAgent: "Mozilla/5.0 Test/1.0",
      cookies: { reddit_session: makeSessionCookie(), token_v2: token },
      tokenV2: token, tokenIssuedAt: Date.now(),
    },
    async onHttp(req) {
      const { operationName, variables } = req.body.value;
      const ok = data => ({ status: 200, headers: {}, body: JSON.stringify({ data }) });
      switch (operationName) {
        case "SubredditFeedSdui":
          assert.equal(variables.sort, "TOP");
          assert.equal(variables.time, "WEEK");
          return ok({ feed: { elements: { edges: [{ node: { groupId: "t3_abc123" } }] } } });
        case "HomeFeedSdui":
          return ok({ feed: { elements: { edges: [{ node: { groupId: "t3_abc123" } }] } } });
        case "PostsByIds":
          return ok({ postsInfoByIds: [sampleRawPost()] });
        case "UserSubreddits":
          return ok({ identity: { subscribedSubredditInfos: {
            edges: Array.from({ length: 205 }, (_, i) => ({
              node: { __typename: "Subreddit", id: "t5_" + i, name: "sub" + i },
            })),
            pageInfo: { hasNextPage: false },
          } } });
        case "MyAuthoredMultireddits":
          return ok({ identity: {} });
        default:
          throw new Error("Unexpected " + operationName);
      }
    },
  });
  const ctx = accountContext();
  const page = { direction: "refresh", limit: 100, parameters: {} };
  const { timeline, timelinePage, tabCatalog } = harness.plugin.capabilities;
  const home = () => timeline.page({ timelineId: "home", page, parameters: {} }, ctx);
  const direct = () => timelinePage.load({ pageId: "subreddit", page: { ...page, parameters: { subreddit: "programming" } } }, ctx);
  assert.equal((await home()).items.length, 0);
  const item = (await direct()).items[0];
  assert.equal(item.post.key.id, "sub:abc123");
  assert.equal(item.post.target.key.id, "abc123");
  assert.equal(item.post.authorSubtitle, "");
  assert.equal(item.post.sourceChannel, undefined);
  settings.blockedCommunities = "";
  assert.equal((await home()).items[0].post.authorSubtitle, "r/programming");
  settings.blockedUsers = "u/ALICE";
  assert.equal((await direct()).items.length, 0);

  const names = [];
  let cursor;
  for (const size of [100, 100, 5]) {
    const result = await tabCatalog.page(cursor ? { ...page, direction: "older", cursor } : page, ctx);
    const tabs = result.items[0].timelines.items;
    assert.equal(tabs.length, size);
    names.push(...tabs.map(tab => tab.id));
    cursor = result.olderCursor;
  }
  assert.equal(new Set(names).size, 205);
  assert.equal(cursor, undefined);
});
