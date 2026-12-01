/* 启动顺序：独立存储适配器 → 云端读取 → game.js。
   存档同步与失败恢复见 shaper-storage.js；不读取浏览器存储。 */
(function () {
  "use strict";

  var LS = "gyrs_";                 // game.js 的命名空间，别改
  var SDK_TIMEOUT = 3000;
  var LYRS = window.LYRS;

  var bootEl = document.getElementById("boot");
  var fillEl = document.getElementById("boot-fill");
  var txtEl = document.getElementById("boot-txt");
  /* 文案照万梗捏那句「正在把这个梗端上来」的路子：把等待说成正在发生的事。
     这几句跟着进度走，不是随机换 —— 随机换会让人觉得卡住了。 */
  function step(pct, txt) {
    if (fillEl) fillEl.style.width = pct + "%";
    if (txt && txtEl) txtEl.textContent = txt;
  }
  function bootDone() {
    step(100, "");
    if (!bootEl) return;
    setTimeout(function () {
      bootEl.classList.add("gone");
      setTimeout(function () { if (bootEl.parentNode) bootEl.parentNode.removeChild(bootEl); }, 500);
    }, 180);
  }

  /* ---- 安全网：8 秒后无论如何撤掉遮罩 ---- */
  var _bootSafetyTimer = setTimeout(function () {
    if (bootEl && !bootEl.classList.contains("gone")) {
      bootEl.classList.add("gone");
      setTimeout(function () { if (bootEl && bootEl.parentNode) bootEl.parentNode.removeChild(bootEl); }, 500);
      console.warn("[boot] 安全超时，强制撤下遮罩");
    }
  }, 8000);
  var _origBootDone = bootDone;
  bootDone = function () { clearTimeout(_bootSafetyTimer); _origBootDone(); };

  /* ---------------- 小工具 ---------------- */
  function noop() {}
  /* 当前玩家资料 —— Lamps 平台**不向子页面暴露**昵称和头像（没有 auth.getUserInfo
     这类接口，lamps-runtime.js 里也照实没给），所以这里恒为 null。

     不伪造一个假资料、不写死一个「玩家」当昵称：拿不到就是拿不到，游戏的称呼
     一律用玩家自己在身份页填的那个名字（game.js 有「新人球员」兜底）。
     函数和挂载点留着 —— game.js 里那两处身份牌照旧调 SHAPER_PLATFORM，
     它们的行为是「没有资料就画首字母圆底」，正是现在要的。 */
  function fetchProfile() {
    return Promise.resolve(null);
  }
  LYRS.fetchProfile = fetchProfile;
  /* 资料事件照旧留着：game.js 会听它重画身份页和生涯页里那两处身份牌。
     现在没有资料源，事件不会被触发，但监听点不必拆 —— 拆了反而要在
     game.js 里改调用点，那是往游戏逻辑上动刀。 */
  document.addEventListener("shaper-profile", function () { SHAPER_PLATFORM.renderMe(); });

  /* 只挂「开始生涯」这一个按钮，不挂 document 上的任意一次点击 ——
     后者会让玩家点「更多选项」也白跑一遍。用 capture 且只跑一次。 */
  function armProfileGesture() {
    var btn = document.getElementById("btn-start");
    if (!btn) return;
    btn.addEventListener("click", function once() {
      btn.removeEventListener("click", once, true);
      if (window.SHAPER_WARM_CRESTS) window.SHAPER_WARM_CRESTS().catch(noop);
    }, true);
  }

  /* 总结卡右下角那张二维码：**平台没有这个接口**，整块删了。
     Lamps 的能力面里没有任何一个能生成码（进度 / 激励视频 / 榜单三份 skill
     逐字读过，零命中）。第二版又抄了访问地址上去，同样没用 ——
     卡面不印任何站外链接，也不做回流。 */

  /* ---------------- 状态条 ---------------- */
  var toastEl = null, toastTimer = null;
  function toast(msg) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "toy-toast";
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("on"); }, 2600);
  }
  LYRS.toast = toast;

  /* ---------------- 起飞 ---------------- */
  /* 能动态插进来的文件就这五个，写死在这儿逐一比对。调用点传的本来就
     全是字面量（没有变量拼接、没有远程 URL、没有环境变量），列成一张表
     是为了让人和静态扫描都能一眼看完「一共几个、都在包里」，
     不用顺着五个调用点各找一遍。表外的一律不插。 */
  var LOCAL_SCRIPTS = ["shaper-ads.js", "game.js", "shaper-ui.js", "shaper-cheer.js", "shaper-settings.js"];
  function loadScript(src) {
    return new Promise(function (res) {
      if (LOCAL_SCRIPTS.indexOf(String(src).split("?")[0]) < 0) return res();
      var s = document.createElement("script");
      s.src = src;
      s.onload = res;
      s.onerror = res;   // 这两个文件是自己的，加载不了也没有别的路可走
      document.body.appendChild(s);
    });
  }

  function waitSdk() {
    var t0 = Date.now();
    return new Promise(function (res) {
      (function poll() {
        var C = window.LAMPS_SDK;
        /* 认 storage.getValue 在不在，而不是只看 LAMPS_SDK 这个对象 ——
           五个 lamps-*.js 是 defer 的，脚本顺序保证 runtime 在本文件之前，
           但「读能力前先验能力」这条习惯留着：真缺了就当没有云，不硬闯。
           站外预览时 runtime 仍在，只是走本地兜底 —— 这里照样返回 C，
           于是把云那条路走完（读本地），跟端内的行为分支一致。 */
        if (C && C.storage && typeof C.storage.getValue === "function") return res(C);
        if (Date.now() - t0 > SDK_TIMEOUT) return res(null);
        setTimeout(poll, 60);
      })();
    });
  }

  /* 云那一段整个包在这里，并且**吞掉所有错误**。
     它只负责「能连上就把存档灌进来」，连不上是常态不是故障：
     没登录、在外部浏览器打开、平台抽风，都会走到这条路上。

     单独拆出来是有代价换的：第一版把云和起游戏串在一条 then 链上，
     链尾没有兜底 catch —— SDK 在非 iframe 环境里是**同步抛错**的
     （不是返回 rejected promise），一抛就把整条链带走，
     后面 loadScript("game.js") 那一节永远不执行，页面停在进度条 35%。
     游戏起不来这件事，绝不能取决于云存档顺不顺。 */
  function cloudPhase() {
    return waitSdk().then(function () {
      step(35, "正在接上云存档……");
      /* 云读取是唯一一件要等的事。资料读取（fetchProfile）在 Lamps 上没有
         对应接口，恒返回 null，所以这里不再并行发它 —— 发了也是立刻 resolve。 */
      return window.SHAPER_SYNC.connect();
    }).then(function () {
      step(65, "正在翻存档……");
      /* 到这儿云端那份档已经灌进 SHAPER_STORAGE 了（或者确认连不上，走了本地）。
         下面 boot() 的 Promise.all 一解开就补发 DOMContentLoaded，
         game.js 因此永远读的是「已经落定的档」，不会出现空档开局。 */
    });
  }

  var booted = false;

  function boot() {
    if (booted) return Promise.resolve();
    booted = true;
    // 补发之前先把自己摘掉，双保险
    document.removeEventListener("DOMContentLoaded", boot);

    step(15, "正在给这一世排日程……");

    /* 云读取是网络任务，核心脚本是本地加载，两者互不依赖，并行能直接省掉
       一整段串行等待。game.js 只在下方补发 DOMContentLoaded 后才真正初始化，
       所以云存档仍保证先灌入、不会出现晚到的存档覆盖当前局。 */
    var coreReady = loadScript("shaper-ads.js?v=20261132").then(function () {
      return loadScript("game.js?v=20261132");
    });
    return Promise.all([cloudPhase(), coreReady]).then(function () {
      step(80, "正在活动手脚……");
      /* game.js 的入口挂在 DOMContentLoaded 上（game.js:3679）。它是被动态
         插进来的，插进来的时候那个事件早就过去了 —— 监听器注册上了，
         但永远等不到，首页会停在一片空白（#intro-facts 不填、按钮不绑）。

         所以这儿补一次。补发是安全的：包里只有 game.js 听这个事件
         （data、events、supporters、crests、sim、五个 assets 包、
         shaper-assets、shaper-ads 都是纯定义），不存在谁被跑两遍。 */
      document.dispatchEvent(new Event("DOMContentLoaded"));
      // 恢复中的生涯会立即用到队徽；新玩家则等点击开始时再加载。
      if (SHAPER_STORAGE.getItem(LS + "save") && window.SHAPER_WARM_CRESTS) {
        window.SHAPER_WARM_CRESTS().catch(noop);
      }
      /* 「开始生涯」那一下顺手把队徽包预热起来（首页拼贴只是缩略图，
         真开局的队徽要等这一刻）。挂在这儿是因为要等 game.js 把按钮绑好，
         免得两边的 click 顺序有歧义 —— 这个监听器走 capture 排在前面，
         但顺序摆明白总比靠巧合强。 */
      armProfileGesture();
      /* 三个增强模块都只依赖已经初始化的 game.js，彼此没有顺序关系。 */
      return Promise.all([
        loadScript("shaper-ui.js?v=20261132"),
        loadScript("shaper-cheer.js?v=20261132"),
        loadScript("shaper-settings.js?v=20261132")
      ]);
    }).then(function () {
      /* 这一节在上一版里是插「支持层」（关注 / 点赞 / 投币 / 三连的任务清单）。
         整层作废：那些是站内互动，Lamps 的能力面里没有对应接口
         （没有 getAuthorRelation，也没有投币收藏）。右上角因此只剩齿轮一个。 */
    }).then(function () {
      bootDone();
      // 先让首页有一次绘制机会，再下载/执行非首屏奖杯包。
      var warm = function () { setTimeout(function () {
        if (window.SHAPER_WARM_TROPHIES) window.SHAPER_WARM_TROPHIES().catch(noop);
      }, 0); };
      if (window.requestAnimationFrame) window.requestAnimationFrame(warm); else warm();
      var inHost = !!(window.LAMPS_SDK && window.LAMPS_SDK.inHost && window.LAMPS_SDK.inHost());
      if (inHost && LYRS.state === "conflict") {
        // 冲突只由存储层提示一次，选择入口在设置里，这里不再叠一条。
      } else if (inHost && LYRS.state === "synced") {
        // 只有真正同步完成才说「云存档已读取」。
        // 离线时 LYRS.pulled 可能来自本机兜底档，不能当成云端读到了。
        if (LYRS.pulled) toast("云端进度已载入");
      } else if (inHost && LYRS.localOnly) {
        // 云读失败后玩家在弹窗里明确选了「只用本机」。
        toast("已按你的选择使用本机存档");
      } else if (inHost) {
        // 宿主环境但云存档还在同步 / 连不上。存储层已经弹过同一条，这里保持安静，
        // 避免同一个问题一次启动弹两遍。
      } else {
        // 非宿主环境：本地存储，正常提示
        if (LYRS.pulled) toast("本机存档已载入");
        else toast("这一局只存在这台设备上");
      }
    }).catch(function () {
      /* 走到这儿说明 game.js 自己没起来。遮罩必须撤 —— 盖着的话
         玩家看到的是一个永远转不完的进度条，连「出错了」都看不见。 */
      bootDone();
      toast("打开时卡了一下，刷新看看");
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();

