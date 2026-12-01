/* ============================================================
   toy-settings.js —— 右上角那个齿轮（Toy 版专用）
   ------------------------------------------------------------
   跑在 game.js **后面**（由 toy-boot.js 插进来）。

   为什么把「玩法」和「更新公告」收进来：
   三个已上线的 Toy（万梗捏 / 灵墟 / 大狗）右上角**统统只有一个齿轮**，
   玩法、公告、账号、开关全在里面分组列着。这不是审美取向，是算出来的：
   Toy 的顶栏一共就那么宽，每多摆一个按钮，「开始生涯」那条路上就多一个
   岔口 —— 而玩法和公告没有一样是开局前必须读的。上一版摆了「玩法 + 铃铛」
   两个，等于把两件可看可不看的事摆得跟开始按钮一样重。

   Toy 版右上角是两个：❤（关注 / 三连）和 ⚙（设置）。
   **Shaper 版只剩 ⚙ 一个** —— 关注 / 点赞 / 投币 / 三连是 B 站的东西，
   本作没接社区接口，那一层整个作废了。

   ------------------------------------------------------------
   一条贯穿的规矩：这个文件一个游戏功能都不实现，只做「入口」。
   玩法弹窗、公告弹窗都还是 game.js 的（#help-modal / #news-modal），
   这儿点的是它们原来的触发器（$("btn-help").click() / $("home-news").click()）。
   照抄一份内容进来，下次 game.js 改了文案，这儿就悄悄落后一版。

   「荣誉动画」使用 gyrs_ 命名空间，跟存档一起同步，刷新后仍保留设置。
   ============================================================ */
(function () {
  "use strict";

  var NEWS_SEEN = "gyrs_toy_news_seen";   // 沿用上一版铃铛的键，老玩家不会因为改版又看见红点
  var CHEER_KEY = "gyrs_shaper_cheer";    // "0" = 关掉荣誉动画

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function lsGet(k, d) { try { var v = SHAPER_STORAGE.getItem(k); return v === null ? d : v; } catch (e) { return d; } }
  function lsSet(k, v) { try { SHAPER_STORAGE.setItem(k, v); } catch (e) {} }
  function toast(msg) {
    try {
      if (window.LYRS && typeof window.LYRS.toast === "function") return window.LYRS.toast(msg);
      if (window.SIM && typeof window.SIM.toast === "function") return window.SIM.toast(msg);
    } catch (e) {}
  }

  /* ---------------- 有没有没读过的公告 ---------------- */
  /* 判据跟上一版铃铛一样：#home-news 那行里的日期，跟上次读过的日期比。
     game.js 有公告时才会摘掉 #home-news 的 .hidden，所以没公告时这儿一律当没有。 */
  function newsDay() {
    var el = $("home-news-day");
    return el ? (el.textContent || "") : "";
  }
  function hasNews() {
    var row = $("home-news");
    return !!(row && !row.classList.contains("hidden") && newsDay());
  }
  function newsUnread() {
    return hasNews() && lsGet(NEWS_SEEN, "") !== newsDay();
  }
  function markNewsRead() { if (hasNews()) lsSet(NEWS_SEEN, newsDay()); }

  /* ---------------- 面板 ---------------- */
  var panel = null;

  function rowHTML(o) {
    return '<button class="set-row" data-do="' + o.act + '">' +
             '<span class="set-row-ico" aria-hidden="true">' + o.ico + '</span>' +
             '<span class="set-row-meta">' +
               '<b>' + esc(o.title) + '</b>' +
               (o.sub ? '<span>' + esc(o.sub) + '</span>' : "") +
             '</span>' +
             (o.tag ? '<i class="set-tag">' + esc(o.tag) + '</i>' : "") +
             '<span class="set-row-arrow" aria-hidden="true">›</span>' +
           '</button>';
  }

  function switchHTML(o) {
    return '<button class="set-row set-switch' + (o.on ? " on" : "") + '" data-do="' + o.act + '" ' +
             'role="switch" aria-checked="' + (o.on ? "true" : "false") + '">' +
             '<span class="set-row-ico" aria-hidden="true">' + o.ico + '</span>' +
             '<span class="set-row-meta">' +
               '<b>' + esc(o.title) + '</b>' +
               '<span>' + esc(o.sub) + '</span>' +
             '</span>' +
             '<i class="set-knob" aria-hidden="true"></i>' +
           '</button>';
  }

  /* 云存档那一行是**只读**的，不是开关。
     存档是这类游戏最容易让人骂街的地方，「这局存哪儿了」必须说得清清楚楚；
     但「要不要用云」不该给选项 —— 关掉它只有坏处。 */
  /* 宿主返回的失败原因可能很长，设置页只留一小段，够判断方向即可。 */
  function shortReason(text) {
    var s = String(text || "").replace(/\s+/g, " ").trim();
    return s.length > 46 ? s.slice(0, 44) + "…" : s;
  }
  function cloudLine() {
    var T = window.LYRS || {};
  if (T.localOnly || T.state === "local-only") return { ico: "☁", title: "只用本机存档", sub: "你选择了本机继续；本次启动不会上传云端", ok: false };
  if (T.state === "blocked") return { ico: "☁", title: "云存档还没连上", sub: "请重试，或明确选择只用本机", ok: false };
  if (T.state === "conflict") return { ico: "☁", title: "两份进度对不上", sub: "同步已停，请挑一份留下", ok: false };
  if (T.state === "syncing") return { ico: "☁", title: "同步中……", sub: "正在比对云端进度", ok: false };
    if (T.reason === "too-big") return { ico: "☁", title: "存档太大，还没同步", sub: "进度暂存在这个页面，别刷新", ok: false };
    /* 失败原因要压过「待同步」：否则重试间隙里设置页只会说“还没保存”，
       把宿主返回的「未登录 / 平台拒绝」这类关键信息挡掉。 */
    if (T.state === "offline") {
      var why = shortReason(T.lastDetail);
  return { ico: "☁", title: "云端没存上",
    sub: why ? "上一次：" + why : "进度只在当前页面，之后的改动会自动再同步", ok: false };
    }
  if (T.dirty && T.cloud) return { ico: "☁", title: "进度还没同步", sub: "最新的改动还没进云端", ok: false };
    if (T.cloud) {
      var who = (T.user && (T.user.nickname || T.user.name)) || "";
  return { ico: "☁", title: "云存档已经接上", sub: who ? "随账号走：" + who : "换台设备打开，照样接着玩", ok: true };
    }
  return { ico: "☁", title: "云存档没接上", sub: "进度只在当前页面，先别刷新", ok: false };
  }

  function render() {
    if (!panel) return;
    var body = panel.querySelector(".set-body");
    var c = cloudLine();

    var h = "";

    /* 一、账号 / 存档。摆在最上面是因为它回答的是「我的进度在哪儿」——
       进了设置的人有一半是来找这个的。 */
    h += '<div class="set-cloud' + (c.ok ? " ok" : "") + '">' +
           '<span class="set-cloud-ico" aria-hidden="true">' + c.ico + '</span>' +
           '<span class="set-row-meta"><b>' + esc(c.title) + '</b><span>' + esc(c.sub) + '</span></span>' +
         '</div>';

    var sync = window.LYRS || {};
    if (sync.localOnly) {
  h += rowHTML({ act: "reconnect", ico: "☁", title: "重新连接云存档", sub: "再读一次云端；有差异会请你选择" });
    } else if (sync.state === "conflict") {
  h += rowHTML({ act: "keep-local", ico: "↑", title: "留下当前页面的进度", sub: "会盖掉云端那份" });
  h += rowHTML({ act: "keep-cloud", ico: "↓", title: "重新读一次云端进度", sub: "会丢掉这页上还没同步的改动" });
    } else if (sync.state !== "syncing" && (!sync.cloud || sync.dirty)) {
  h += rowHTML({ act: "sync", ico: "↻", title: "马上再同步一次", sub: "先留着这页的进度，再去核对云端" });
    }

    // 二、两个入口
    h += '<div class="set-group">';
  h += rowHTML({ act: "help", ico: "📖", title: "怎么玩", sub: "四项底子、几条底线" });
  h += rowHTML({ act: "tutor", ico: "🎓", title: "上手引导", sub: "五步，一步步带你走" });
    if (hasNews()) {
      h += rowHTML({
    act: "news", ico: "📰", title: "开服公告",
        sub: newsDay() + "　" + (($("home-news-sum") || {}).textContent || ""),
        tag: newsUnread() ? "NEW" : ""
      });
    }
    h += '</div>';

    // 三、真开关（就这一个）
    h += '<div class="set-group">';
    h += switchHTML({
      act: "cheer", ico: "🏆", title: "高光时刻",
    sub: "拿到金球 / 世界杯 / 欧冠时全屏停一拍",
      on: lsGet(CHEER_KEY, "1") !== "0"
    });
    h += '</div>';

    /* Toy 版这儿还有一组「支持一下」，点开是关注 / 三连的任务清单。
       本作删了：没有对应接口，留个点了没反应的入口比没有更糟。 */

    h += '<p class="set-foot">绿茵人生</p>';

    SHAPER_SET_HTML(body, h);
    syncDot();
  }

  function buildPanel() {
    if (panel) return panel;
    panel = document.createElement("div");
    panel.className = "set-overlay hidden";
    SHAPER_SET_HTML(panel,
      '<div class="set-panel" role="dialog" aria-label="游戏选项">' +
        '<button class="set-close" aria-label="关闭">✕</button>' +
        '<h2 class="set-title">游戏选项</h2>' +
        '<div class="set-body"></div>' +
      '</div>');
    document.body.appendChild(panel);

    panel.addEventListener("click", function (e) {
      var t = e.target;
      if (t === panel || (t.classList && t.classList.contains("set-close"))) { close(); return; }
      var btn = t && t.closest ? t.closest("[data-do]") : null;
      if (!btn) return;
      act(btn.getAttribute("data-do"));
    });
    return panel;
  }

  function act(what) {
    if (what === "sync" || what === "keep-local" || what === "keep-cloud" || what === "reconnect") {
      var sync = window.SHAPER_SYNC;
      if (!sync || (window.LYRS || {}).state === "syncing") return;
      var p;
      if (what === "reconnect") p = sync.reconnect();
      else if (what === "sync") p = sync.retry();
      else p = sync.resolve(what === "keep-local" ? "local" : "cloud");
      if (p && typeof p.then === "function") {
        p.then(function (ok) {
          if (ok) toast("云存档已同步");
          else toast("这次没同步上，进度还在本机");
          render();
        });
      }
      return;
    }
    if (what === "help") {
      /* 点的是 game.js 原来那个按钮（现在用 CSS 收起来了）。
         先关设置再开弹窗 —— 两层遮罩叠着的话，手机上点「返回」会一次关两层，
         人以为自己点错了。 */
      close();
      var b = $("btn-help");
      if (b) b.click();
      return;
    }
    if (what === "tutor") {
      /* 教程卡挂在 body 上，不依赖当前在哪一屏。
         不在生涯页时没有可高亮的块，卡片仍会显示，但只能读说明、点跳过。 */
      close();
      if (window.GYRS_TUTORIAL) window.GYRS_TUTORIAL.start(true);
      return;
    }
    if (what === "news") {
      markNewsRead();
      close();
      var row = $("home-news");
      if (row) row.click();
      render();
      return;
    }
    if (what === "cheer") {
      var on = lsGet(CHEER_KEY, "1") !== "0";
      lsSet(CHEER_KEY, on ? "0" : "1");
      render();
      return;
    }
  }

  function open() {
    buildPanel();
    render();
    panel.classList.remove("hidden");
  }
  function close() { if (panel) panel.classList.add("hidden"); }

  /* ---------------- 齿轮上的红点 ---------------- */
  /* 只有一个来源：有没读过的公告。设置里别的东西都不该点人 ——
     红点每多一个来源，它就少一分意思。 */
  function syncDot() {
    var b = $("btn-settings");
    if (!b) return;
    b.classList.toggle("has-dot", newsUnread());
  }

  /* ---------------- 起 ---------------- */
  var gear = $("btn-settings");
  if (gear) gear.addEventListener("click", open);
  document.addEventListener("shaper-sync", function () {
    if (panel && !panel.classList.contains("hidden")) render();
  });

  /* game.js 的 renderNews() 是在它自己的 DOMContentLoaded 里跑的，跟这个文件
     谁先谁后不一定 —— 所以红点要在 #home-news 真的被填上字之后再算一次。
     盯 class（.hidden 被摘掉那一下）比 setTimeout 猜时间稳。 */
  syncDot();
  var row = $("home-news");
  if (row && typeof MutationObserver !== "undefined") {
    new MutationObserver(function () { syncDot(); if (panel && !panel.classList.contains("hidden")) render(); })
      .observe(row, { attributes: true, attributeFilter: ["class"], childList: true, subtree: true });
  }

  /* 对外：给别的层留个口子（比如结算页想直接开设置） */
  window.TOY_SETTINGS = {
    open: open,
    close: close,
    cheerOn: function () { return lsGet(CHEER_KEY, "1") !== "0"; }
  };
})();
