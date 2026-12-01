/* ============================================================
   toy-ui.js —— 新首屏的交互
   ------------------------------------------------------------
   跑在 game.js **后面**（由 toy-boot.js 插进来）。原因是 game.js 的 bind()
   头几句就重写 #hero-art 和 #intro-facts，早于它跑的话写的东西会被盖掉。

   这个文件只碰首页。身份、生涯、结算、图鉴那几屏一个字都不动 ——
   那几屏本来就不「干」，满屏是队徽、球衣、奖杯和队色卡片。
   ============================================================ */
(function () {
  "use strict";

  var SIM = window.SIM;

  function $(id) { return document.getElementById(id); }
  /* 昵称和头像地址都是**平台返回的**，不是本地写死的常量 —— 拼进 innerHTML
     之前一律转义。这一层以前只摆写死的字，所以原来没有这个函数。 */
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  /* ============================================================
     一、队徽底噪
     ============================================================ */
  /* 五大联赛的豪门队徽。原来铺的是中超那十九支，换掉的理由是这一层要干的活：
     它是背景，得让人一眼认出「这是足球」，而不是去读队名。
     欧洲豪门的徽章形状和配色是全世界球迷都眼熟的，中超队徽做不到这件事。

     英超 big6 全在，其余四大联赛各挑最认得出的那几个。
     扩展名不统一（有的 svg 有的 png），所以列表里带着后缀，别去掉。 */
  var CRESTS = [
    // 英超 big6
    "ars.svg", "che.svg", "liv.png", "mci.svg", "mun.svg", "tot.png",
    // 西甲
    "rma.svg", "bar.svg", "atm.svg",
    // 意甲
    "juv.png", "acm.svg", "int.svg",
    // 德甲
    "bay.svg", "bvb.svg",
    // 法甲 + 葡超
    "psg.svg", "ben.svg"
  ];

  function fillCrests() {
    var box = $("stage-crests");
    if (!box) return;
    /* 格子数按**最大屏**估，宁可多 —— 底噪露了底就不是底噪了。

       96 个是照手机估的，横屏一宽就不够：1920×1080 下格子是 104px、
       间距 46px，一行 13 个、要 8 行才铺得满 = 104 个，96 个正好差最后一行，
       画面底下露出一条纯色。2560×1440 更差，要 170 个。
       所以按最坏情况给到 240（格子和间距都吃 clamp 下限的手机竖屏是
       6×13=78，桌面 13×8=104，超宽屏 17×10=170）。

       多出来的格子落在可视区外，不额外要一个请求 —— 这 16 张图浏览器
       只下载一次，铺两百个格子也是同样 16 张。 */
    var tiles = document.createDocumentFragment();
    for (var i = 0; i < 240; i++) {
      /* 用 tile/ 那份 128px 的 WebP，不是原图。
         原图这 16 张加起来 456KB（liv.png 一张就 168KB，500×683 的 PNG，
         而这儿只显示 104px），跟 emoji 字体、events.js、球衣图挤在首屏
         同一秒里下 —— 「球队标志加载很慢甚至不加载」就是这么来的。
         这一层是**装饰底噪**：opacity 很低，上面还压着光晕和颗粒，
         128px 绰绰有余。同一批图换成 102KB。
         tile/ 由 tools/make-crest-tiles.js 生成，CRESTS 这张表两边共用。 */
      /* 图是内联的 data URI（见 shaper-assets.js），塞进 url() 必须加引号 ——
         data URI 里有逗号和分号，裸着放会被 CSS 当成多个背景层解析。 */
      var tile = document.createElement("i");
      tile.style.backgroundImage = 'url("' + SHAPER_ASSET("crestTile",
        CRESTS[i % CRESTS.length].replace(/\.(svg|png|webp)$/, "")) + '")';
      tiles.appendChild(tile);
    }
    box.replaceChildren(tiles);
  }

  /* ============================================================
     二、球衣轮播（视觉主角）
     ============================================================ */
  /* 十一件手绘球衣本来就躺在 assets/jersey 里，只在身份页露过面。
     首页原来摆的是一块空球场 SVG —— 没有主角是这一屏「干」的主要原因。

     轮播而不是固定一件：十一个出身是这游戏第一个选择，先让人看见有这么多。 */
  var jerseys = [], jIdx = 0, jTimer = null;

  function initJersey() {
    var frame = $("jersey-frame");
    if (!frame || !SIM || !SIM.ORIGINS) return;

    var list = SIM.ORIGINS;
    // 两张 <img> 叠着做 crossfade。单张换 src 中间会闪一下白。
    SHAPER_SET_HTML(frame,
            '<img alt="起点球衣预览" data-slot="0">' +
            '<img alt="起点球衣预览" data-slot="1">');
    var imgs = frame.querySelectorAll("img");

    jerseys = list.map(function (o) {
      return { id: o.id, name: o.name, c1: o.c1 };
    });
    // 每次进来从不同的一件开始，回访时首屏不会永远是同一张脸
    jIdx = Math.floor(Math.random() * jerseys.length);

    var slot = 0;
    function show(i, instant) {
      var o = jerseys[i];
      if (!o) return;
      var cur = imgs[slot], nxt = imgs[1 - slot];
      /* png 兜底那一路去掉了：包里已经没有 png（Shaper 限 100 个文件，
         122 张队徽 + 11 件球衣的 png 兜底整批砍掉了），留着只会先试一个 404。 */
      nxt.src = SHAPER_ASSET("jersey", o.id);
      nxt.alt = o.name + "起点球衣";

      function swap() {
        nxt.classList.add("on");
        cur.classList.remove("on");
        slot = 1 - slot;
      }
      if (instant || nxt.complete) swap();
      else nxt.onload = swap;

      // 光晕跟着这一件的出身主色走
      var halo = $("jersey-halo");
      if (halo) halo.style.setProperty("--halo", hexA(o.c1, .42));
      var nm = $("jersey-name");
      if (nm) nm.textContent = o.name;
    }

    show(jIdx, true);
    jTimer = setInterval(function () {
      // 首页看不见的时候别转 —— 白费的重绘，手机上还耗电
      if (document.hidden || !isIntroVisible()) return;
      jIdx = (jIdx + 1) % jerseys.length;
      show(jIdx);
    }, 3200);
  }

  function hexA(hex, a) {
    var h = String(hex || "#3aa657").replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    return "rgba(" + r + "," + g + "," + b + "," + a + ")";
  }

  /* ============================================================
     三、更多选项（折叠）
     ============================================================ */
  /* 模式和种子没有被删，只是不再挡在开局路上。主站那版进来就得先看懂
     「硬核 / 普通 / 快进」再决定点哪个，而这三个词在还没玩过的时候
     根本没有意义。 */
  function initMore() {
    var btn = $("more-toggle"), panel = $("more-panel");
    if (!btn || !panel) return;
    btn.addEventListener("click", function () {
      var open = panel.classList.toggle("hidden") === false;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
  btn.querySelector("span").textContent = open ? "收起来" : "更多设定";
      /* 首页不许滚（body.on-intro 上是 overflow:hidden），所以展开面板时
         得腾地方出来 —— .more-open 那组规则把球衣和标题收一档。 */
      var stage = document.querySelector(".stage");
      if (stage) stage.classList.toggle("more-open", open);
    });
  }

  /* ============================================================
     四、（原来这儿是右上角那个铃铛）
     ------------------------------------------------------------
     2026-08-20 撤了。更新公告收进齿轮里，红点也跟着挪过去了 ——
     代码在 toy-settings.js，键还是同一个（gyrs_toy_news_seen），
     所以老玩家不会因为这次改版又被红点点一次。

     撤的理由写在 index.html 顶栏那段注释里：三个已上线的 Toy 右上角
     统统只有一个齿轮，而玩法和公告没有一样是开局前必须读的。
     ============================================================ */

  /* ============================================================
     五、结局图鉴的进度
     ============================================================ */
  /* 「见过几条」原来要点进图鉴才知道。万梗捏把「还有一种手感没解锁」
     直接摆在首屏（第三个手感上挂着锁），这儿照做 —— 但只对回访的人：
     第一次进来 game.js 根本不显示这个按钮，一开局就摊开六十条结局
     等于把谜底先讲一遍。 */
  function refreshCodex() {
    var btn = $("btn-codex");
    if (!btn || btn.classList.contains("hidden")) return;
    var D = window.DATA;
    if (!D || !D.ENDINGS) return;

    var seen = {};
    try {
      var list = JSON.parse(SHAPER_STORAGE.getItem("gyrs_archive") || "[]");
      if (Array.isArray(list)) {
        list.forEach(function (r) {
          var ids = (r && r.endings) || (r && r.ending ? [r.ending] : []);
          if (Array.isArray(ids)) ids.forEach(function (id) { seen[id] = 1; });
        });
      }
    } catch (e) {}

    var n = Object.keys(seen).length;
    btn.textContent = "结局图鉴 " + n + " / " + D.ENDINGS.length;
  }

  /* ============================================================
     六、关注作者 —— **Shaper 版整块删了**
     ============================================================
     Toy 版这儿有一张作者卡：先 getAuthorRelation() 问「关注了没」，
     没关注才摆按钮，点了 navigate({type:"space"}) 跳去主页。

     本作一个对应的都没有 —— 社区接口里既没有关注关系查询，
     也没有跳个人主页。硬留下来就是一张永远查不到状态的空卡，
     和一个把人甩去站外个人主页的外链（站内印站外域名还是审核的雷）。

     页脚那个 #toy-follow-slot 的位置就空着 —— CSS 里它没有固定高度，
     不填内容自然收起来，不用改样式。
     ============================================================ */

  /* ============================================================
     七、首页在不在（页脚显隐 + 轮播省电）
     ============================================================ */
  function isIntroVisible() {
    var v = $("view-intro");
    return !!v && !v.classList.contains("hidden");
  }
  function syncIntroClass() {
    var intro = isIntroVisible();
    var ident = (function () {
      var v = $("view-identity");
      return !!v && !v.classList.contains("hidden");
    })();
    document.body.classList.toggle("on-intro", intro);
    document.body.classList.toggle("on-identity", ident);
    if (intro) refreshCodex();
  }

  /* game.js 切页面靠加减 .hidden，没有事件可听，只能观察 class。
     两块都要看：页脚在首页和身份流程里都不出现，但理由不同
     （首页是一屏到底，身份流程是底下钉着 actionbar）。 */
  function watchViews() {
    if (typeof MutationObserver === "undefined") return;
    ["view-intro", "view-identity"].forEach(function (id) {
      var v = $(id);
      if (!v) return;
      new MutationObserver(syncIntroClass)
        .observe(v, { attributes: true, attributeFilter: ["class"] });
    });
  }

  /* ============================================================
     起
     ============================================================ */
  fillCrests();
  /* 云存档失败 / 冲突不再在页面顶部挂常驻面板。
     失败只在第一次弹一条短提示，之后按退避间隔静默重试；
     真要处理冲突，设置面板里一直有「保留当前进度 / 读取云端进度」两行。 */
  initJersey();
  initMore();
  watchViews();
  syncIntroClass();
})();
