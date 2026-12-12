# Flare Reddit Plugin

基于 **Flare Plugin API v2** 实现的 Reddit 只读插件，采用与开源客户端 Hydra 相同的认证与接口架构：通过内置浏览器 WebView 登录获取 `reddit_session` Cookie，再自动换取与续期 24 小时 JWT `token_v2`，直连 Reddit Federated GraphQL (`https://cf.gql-fed.reddit.com/`)。

## 功能特性（纯只读）

- **单站点内置浏览器登录**：无需自建 Reddit OAuth App 或 API Key，支持 2FA 与会话风控恢复（`session-challenge`）。
- **核心时间线**：
  - 首页关注（Home / Following）与推荐流（For You）
  - 热门（Popular）与全站（`r/all`，通过 `old.reddit.com` 获取帖 ID 后经 GraphQL 水合）
  - 个人已收藏（Saved）与赞过的帖子（Upvoted）
- **动态社区目录 (`tab-catalog`)**：自动拉取已订阅 Subreddit、自定义信息流（Custom Feeds / Multireddit）与管理的社区，附带社区图标，可随时添加为 Tab。
- **帖子详情与评论**：
  - 富文本（Richtext JSON / Markdown）转安全 HTML、单图、图集（Gallery）、GIF、`v.redd.it` 视频（含 Fastly 403 `%2Em3u8` 规避）、外链卡片、Crosspost 引用、只读投票（Poll）、NSFW / Spoiler 标记。
  - 支持评论排序切换（Best / Top / New / Controversial / Q&A / Old）及楼中楼预览与下钻分页（`timeline-page`）。
- **搜索与发现**：搜帖子（输入 `r/<name>` 同时给出直达社区入口卡）、搜用户、探索推荐社区与热门内容。
- **用户主页与收件箱通知**：查看用户资料、发帖与评论历史，以及回复/提及通知列表。只读模式不清除站内未读状态，因此不显示未读角标。

## 阅读与查找

混合时间线保留一次社区名，进入单个社区后不再重复。插件设置可调整社区排序、Top 时间范围、默认评论排序、Flair 和楼中楼预览，或隐藏置顶和 NSFW 内容。支持按社区、作者、关键词过滤，主动进社区仍可查看。关闭预览仍能进入回复。

把完整 Reddit 评论链接粘贴到帖子搜索框可直达该评论。接口提供父评论 ID 时，详情会补充上一条评论和原帖。

## 开发与构建

需要 Node.js >= 22 以及支持 Plugin API v2 的 Flare 版本。

```sh
npm install
npm run check
npm run build
npm test
npm run package
```

- 调试：在 Flare 桌面端 / macOS 端打开 **Settings → Plugins → More → Plugin development**，选择本目录即可热重载调试。
- 离线安装：运行 `npm run package` 生成 `plugin.fpp`。
