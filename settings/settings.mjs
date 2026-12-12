import { connectSettings } from "./sdk.mjs";

const english = {
  "title": "Reddit",
  "group0": "Communities",
  "communitySort": "Community order",
  "communitySorthot": "Hot",
  "communitySortnew": "New",
  "communitySorttop": "Top",
  "communitySortrising": "Rising",
  "topTime": "Top range",
  "topTimeday": "Today",
  "topTimeweek": "This week",
  "topTimemonth": "This month",
  "topTimeyear": "This year",
  "topTimeall": "All time",
  "showPostFlair": "Show post flair",
  "hidePinned": "Hide pinned posts",
  "hideNsfw": "Hide NSFW posts",
  "group1": "Comments",
  "commentSort": "Default order",
  "commentSortbest": "Best",
  "commentSorttop": "Top",
  "commentSortnew": "New",
  "commentSortcontroversial": "Controversial",
  "commentSortqa": "Q&A",
  "commentSortold": "Old",
  "showUserFlair": "Show user flair",
  "showPreviews": "Preview replies",
  "showPreviewsHint": "Up to two. Keep a link to replies when off.",
  "group2": "Local filters",
  "blockedCommunities": "Blocked communities",
  "blockedCommunitiesHint": "Use r/news or news. Separate entries with commas or new lines. Direct visits still work.",
  "blockedUsers": "Blocked users",
  "blockedUsersHint": "Use u/example or example. Separate with commas or new lines.",
  "blockedKeywords": "Blocked keywords",
  "blockedKeywordsHint": "Match titles or previews. Separate entries with commas or new lines.",
  "reset": "Reset defaults"
};
const zh = navigator.language.toLowerCase().startsWith("zh");
if (!zh) {
  document.documentElement.lang = "en";
  document.title = english.title;
  for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = english[el.dataset.i18n];
}

const controls = [...document.querySelectorAll("input,textarea,select")];
const theme = document.querySelector("#themeToggle");
const reset = document.querySelector("#reset");
const snack = document.querySelector("#snackbar");
const valueOf = el => el.type === "checkbox" ? el.checked : el.value;
const defaults = Object.fromEntries(controls.map(el => [el.id, valueOf(el)]));
let store;
let revision;
let timer;
let queue = Promise.resolve();

function notify(text) {
  snack.textContent = text;
  snack.classList.add("visible");
  clearTimeout(timer);
  timer = setTimeout(() => snack.classList.remove("visible"), 2200);
}

function setTheme(mode) {
  document.documentElement.dataset.theme = mode;
  theme.textContent = mode === "dark" ? (zh ? "☀ 浅色" : "☀ Light") : (zh ? "☾ 深色" : "☾ Dark");
}

function syncControls() {
  document.querySelector("#topTime").closest("label").hidden = document.querySelector("#communitySort").value !== "top";
}

function apply(values) {
  for (const el of controls) {
    const value = values[el.id] ?? defaults[el.id];
    if (el.type === "checkbox") el.checked = value === true;
    else if (el.tagName === "SELECT") el.value = [...el.options].some(o => o.value === value) ? value : defaults[el.id];
    else el.value = typeof value === "string" ? value : "";
  }
  setTheme(values.settingsTheme === "dark" ? "dark" : "light");
  syncControls();
}

async function reload() {
  const snapshot = await store.read();
  revision = snapshot.revision;
  apply(snapshot.values || {});
}

function save(patch) {
  queue = queue.then(async () => {
    const result = await store.write({ set: patch }, { expectedRevision: revision });
    revision = result.revision;
    notify(zh ? "设置已保存" : "Saved");
  }).catch(async error => {
    try { await reload(); } catch { disable(true); }
    notify(error?.code === "storage.conflict"
      ? (zh ? "设置已更改，请重试" : "Settings changed. Try again.")
      : (zh ? "保存失败" : "Unable to save"));
  });
}

function disable(value) {
  for (const el of [...controls, reset, theme]) el.disabled = value;
}

disable(true);
try {
  const sdk = await connectSettings();
  store = sdk.storage.open("options");
  await reload();
  disable(false);
  for (const el of controls) {
    if (el.tagName === "TEXTAREA") {
      let timer;
      const flush = () => {
        if (!timer) return;
        clearTimeout(timer);
        timer = undefined;
        save({ [el.id]: el.value });
      };
      el.addEventListener("input", event => {
        clearTimeout(timer);
        timer = event.isComposing ? undefined : setTimeout(flush, 350);
      });
      el.addEventListener("blur", flush);
      document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
      continue;
    }
    el.addEventListener("change", () => {
      syncControls();
      save({ [el.id]: valueOf(el) });
    });
  }
  theme.addEventListener("click", () => {
    const settingsTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    setTheme(settingsTheme);
    save({ settingsTheme });
  });
  reset.addEventListener("click", () => {
    const values = { ...defaults, settingsTheme: document.documentElement.dataset.theme };
    apply(values);
    save(values);
  });
} catch {
  notify(zh ? "请在 Flare 插件设置中打开" : "Open in Flare plugin settings");
}
