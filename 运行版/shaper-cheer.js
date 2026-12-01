/* ============================================================
   toy-cheer.js —— 拿到金球 / 世界杯 / 欧冠时的那一下
   ------------------------------------------------------------
   跑在 game.js **后面**（由 toy-boot.js 插进来），只做一件事：
   这三样荣誉落袋的当口，把整块屏幕停下来演一遍。

   为什么单独一个文件、而不是改 game.js：
   toy/game.js 是 build.js 从主站复制再打补丁生成的，直接改下一次
   build 就没了。这一层用的是 monkey-patch —— game.js 里 SIM.cont() /
   SIM.nextStep() / SIM.choose() / SIM.commitEvent() 全是走属性查找的，
   在这儿换掉 SIM 上的这四个属性就包得住，game.js 一个字都不用动。

   为什么不让 sim.js 发个事件出来：
   sim.js 是浏览器 / Node / 主站三边共用的同一份，还有 replay-golden
   在卡「同种子同选择 == 同一段人生」。这儿改成前后 diff（推进前记一下
   S.awards / S.trophies 的长度，推进后看多出来什么），引擎一个字节
   都不碰，随机序列一格不差。

   三个约束，改的时候别破：
   1. **不许调 SIM.rnd()**。金屑的位置一律用 Math.random() —— 借一格
      引擎的随机数，同一颗种子就再也复现不出同一段人生了。
   2. **不许往 S 上写字段**。云存档卡在 34KB，而且存进去 replay 也会跟着变。
      播过没播过只活在内存里，刷新就当没播过（也不补播）。
   3. **只在推进的那一下 diff**。读档、attach 都不走这四个函数，
      所以老存档进来不会当场弹一串。
   ============================================================ */
(function () {
  "use strict";

  var SIM = window.SIM;
  if (!SIM || typeof SIM.state !== "function") return;

  /* 值得停一下的就这三样 —— GOAT 三件套。
     名字得对死：cont 那一档还有「亚冠冠军」「欧联冠军」，
     写成 /冠军$/ 的话拿个足协杯都要弹一次，那这动画就不值钱了。
     图是包里现成的（game.js 的 TROPHY_IMG 用的同一批），零新增体积。 */
  var HONOURS = [
    { re: /^金球奖$/,     img: "ballon", tag: "个人荣誉" },
    { re: /^世界杯冠军$/, img: "wc",     tag: "国家队"   },
    { re: /^欧冠冠军$/,   img: "ucl",    tag: "俱乐部"   }
  ];

  var HOLD      = 2800;   // 一张卡从进场到自动退场
  var HOLD_CALM = 1700;   // 关了动效的那一档：没有位移，就不用留那么久
  var GAP       = 220;    // 两张之间留一口气（一期里同时中两样是有的）
  var FADE      = 320;    // 淡出

  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function reduced() {
    return typeof matchMedia === "function" &&
      matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function matchHonour(name) {
    for (var i = 0; i < HONOURS.length; i++) {
      if (HONOURS[i].re.test(name)) return HONOURS[i];
    }
    return null;
  }

  /* 图走 assets/trophies/hi/ 这一份，不是荣誉柜用的那张。

     荣誉柜里的奖杯只显示 2.9rem × 3.6rem（约 46×58 px），160px 的原图
     在那儿已经是 3 倍 DPI，绰绰有余。可这个动画要摆到 11.5rem（184px），
     手机上再乘 3 倍 DPI 就是 552px —— 拿 160px 的图去顶，等于把一张
     缩略图放大三倍看，糊是必然的。

     hi/ 那三张是原图用 Real-ESRGAN（realesrgan-x4plus-anime）放大四倍
     再存成 WebP q92 的，640px 高、加起来 156KB —— 比三张原 PNG（87KB）
     只多 69KB，分辨率却是四倍。做法记在 tools/upscale-trophies.md。

     **只做了这三张**：其余 39 座只在荣誉柜里露面，换了看不出来，
     反倒白涨 1.6MB。 */
  function cupSrc(img) { return SHAPER_ASSET("trophiesHi", img); }
  function cupFallback(img) { return SHAPER_ASSET("trophies", img); }

  /* 换皮包里这两包奖杯图按 100 文件上限裁掉了（见 shaper-assets.js 的
     optional 说明）。这个动画的主角就是那座杯子 —— 没有它，屏幕上只剩
     一圈光和三行字，等于白播。所以这儿自备一套内联矢量兜底：
     造型和配色照 game.js 荣誉柜 / 总结卡的矢量奖杯画，风格反而更统一，
     而且零体积、不受文件数限制。

     视图窗比 game.js 那份（0 0 200 160）收得紧一点，好让杯身占满画布、
     不至于在一堆留白里显得小。路径坐标本身一个都没动。 */
  var CUP_VIEWBOX = "14 10 172 148";

  var CUP_SVG = {
    /* 大耳朵杯：宽口细身、两只夸张的 C 形把手、细颈接圆底座 —— 银 */
    ear: { silver: true, body:
      '<path d="M72,26 h56 c0,34 -10,54 -28,62 c-18,-8 -28,-28 -28,-62 z" fill="url(#cheerCupGrad)"/>' +
      '<path d="M72,30 C36,28 24,52 32,76 C39,96 58,100 72,92" fill="none"' +
      ' stroke="url(#cheerCupGrad)" stroke-width="10" stroke-linecap="round"/>' +
      '<path d="M128,30 C164,28 176,52 168,76 C161,96 142,100 128,92" fill="none"' +
      ' stroke="url(#cheerCupGrad)" stroke-width="10" stroke-linecap="round"/>' +
      '<rect x="94" y="88" width="12" height="24" fill="url(#cheerCupGrad)"/>' +
      '<ellipse cx="100" cy="118" rx="30" ry="8" fill="url(#cheerCupGrad)"/>' +
      '<rect x="64" y="122" width="72" height="14" rx="4" fill="#0004"/>' },
    /* 大力神：两个人形托着地球 —— 金 */
    wc: { silver: false, body:
      '<circle cx="100" cy="40" r="19" fill="url(#cheerCupGrad)"/>' +
      '<path d="M100,58 C86,58 78,72 82,90 C86,106 94,116 100,124 ' +
      'C106,116 114,106 118,90 C122,72 114,58 100,58 z" fill="url(#cheerCupGrad)"/>' +
      '<path d="M100,62 v60" stroke="#0003" stroke-width="3"/>' +
      '<rect x="74" y="124" width="52" height="10" rx="3" fill="url(#cheerCupGrad)"/>' +
      '<rect x="64" y="134" width="72" height="14" rx="4" fill="#0004"/>' },
    /* 金球奖：球 + 细颈 + 方底座 —— 金 */
    ball: { silver: false, body:
      '<circle cx="100" cy="56" r="32" fill="url(#cheerCupGrad)"/>' +
      '<path d="M100,34 l13,10 -5,15 h-16 l-5,-15 z" fill="#0003"/>' +
      '<path d="M74,44 l8,14 M126,44 l-8,14 M84,80 l6,-12 M116,80 l-6,-12" stroke="#0003" stroke-width="3"/>' +
      '<rect x="92" y="88" width="16" height="20" fill="url(#cheerCupGrad)"/>' +
      '<path d="M70,108 h60 l8,28 h-76 z" fill="url(#cheerCupGrad)"/>' }
  };

  /* 生成一段独立的矢量奖杯。id 用固定名而不是 game.js 那种自增 uid：
     同一时刻页面上只可能有这一个 .cheer（队列是串行播的），撞不上。 */
  function cupSvg(kind) {
    var k = CUP_SVG[kind] || CUP_SVG.ball;
    var stops = k.silver
      ? '<stop offset="0" stop-color="#ffffff"/><stop offset=".35" stop-color="#d5dee4"/>' +
        '<stop offset=".62" stop-color="#9aa8b2"/><stop offset="1" stop-color="#6d7a84"/>'
      : '<stop offset="0" stop-color="#fff3c4"/><stop offset=".35" stop-color="#f5cf62"/>' +
        '<stop offset=".62" stop-color="#dda51f"/><stop offset="1" stop-color="#9d6c0c"/>';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + CUP_VIEWBOX + '"' +
      ' width="172" height="148" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' +
      '<defs><linearGradient id="cheerCupGrad" x1=".1" y1="0" x2=".7" y2="1">' +
      stops + '</linearGradient></defs>' + k.body + '</svg>';
  }

  /* 杯身的 mask（.cheer-sheen 那道反光要靠它只落在杯子上）。
     矢量兜底得把它编成 data URI 才给 CSS 用 —— 属性里只出现 %22 %23
     这类转义，没有引号，套在 url('…') 里不会跟外层 style="…" 打架。 */
  function cupSvgMask(kind) {
    return "url('data:image/svg+xml;charset=utf-8," + encodeURIComponent(cupSvg(kind)) + "')";
  }

  /* 杯身：图集在就用原图（设计如此），不在就落到矢量。 */
  function cupArt(it) {
    var src = cupSrc(it.img) || cupFallback(it.img);
    if (src) return '<img src="' + src + '" alt="' + esc(it.name + "奖杯") + '">';
    return cupSvg(it.img);
  }
  function cupMask(it) {
    var src = cupSrc(it.img) || cupFallback(it.img);
    return src ? "url(" + src + ")" : cupSvgMask(it.img);
  }

  /* 三张图先热一遍。不预热的话第一次弹出来是「先一片空、再啪一下出图」，
     而这张图正是整个动画的主角。图集没随包分发时就跳过 ——
     兜底是内联矢量，本来就在包里，没有「出图」这一步。 */
  function preload() {
    for (var i = 0; i < HONOURS.length; i++) {
      var src = cupSrc(HONOURS[i].img);
      if (!src) continue;
      var im = new Image();
      im.src = src;
    }
  }

  /* ============================================================
     一、认出「刚拿到」
     ============================================================ */

  function snap() {
    var S = SIM.state();
    if (!S) return null;
    return { a: (S.awards || []).length, t: (S.trophies || []).length };
  }

  /* 同名的第几座。数的是完整列表里下标 i 之前（含）的同名个数 ——
     一期里连拿两座同名的（作弊码局的金球）也能数对。 */
  function nth(list, name, i) {
    var n = 0;
    for (var k = 0; k <= i; k++) if (list[k] && list[k].name === name) n++;
    return n;
  }

  /* 金球只记了 {name, age}，没有队名（奖杯有 team，奖项没有）。
     从赛季记录里按年龄倒着找 —— 发奖是在赛季末算的，那会儿人还在这支队，
     所以这一条查得准；转会是赛季之后的事。 */
  function teamAt(S, age) {
    var s = S && S.seasons;
    if (!s) return "";
    for (var i = s.length - 1; i >= 0; i--) {
      if (s[i] && s[i].age === age) return s[i].teamName || "";
    }
    return "";
  }

  var queue = [];
  var busy = false;

  function scan(list, from, S) {
    if (!list || from > list.length) return;   // 换过存档，基线作废，这一轮不算
    for (var i = from; i < list.length; i++) {
      var it = list[i];
      if (!it) continue;
      var h = matchHonour(it.name);
      if (!h) continue;
      queue.push({
        name:  it.name,
        img:   h.img,
        tag:   h.tag,
        age:   it.age,
        where: it.team || teamAt(S, it.age),
        n:     nth(list, it.name, i)
      });
    }
  }

  function collect(before) {
    var S = SIM.state();
    if (!S || !before) return;
    scan(S.awards, before.a, S);
    scan(S.trophies, before.t, S);
    /* 延一拍再播。引擎跑完之后 game.js 还要 save() + renderAuto()，
       等它把战报画出来再盖上去 —— 关掉动画正好露出下面那一行细节。 */
    if (queue.length) setTimeout(pump, 80);
  }

  /* 设置里那个「荣誉动画」开关。键是 gyrs_shaper_cheer，**带 gyrs_ 前缀**，
     所以它跟存档一起走云同步 —— 换个设备打开，关掉的动画还是关着的。
     （这行注释以前写的是「不带前缀、不占云存档」，那是 Toy 版的写法，
     Shaper 版搬过来时键就改了，注释没跟上。）
     关掉之后队列照攒照清空，只是不播 ——
     在 pump 这一层挡而不是在 collect 那一层，是为了让人在生涯中途关掉时
     立刻生效，不用等下一段人生。 */
  function cheerOn() {
    try { return SHAPER_STORAGE.getItem("gyrs_shaper_cheer") !== "0"; } catch (e) { return true; }
  }

  function pump() {
    if (busy || !queue.length) return;
    if (!cheerOn()) { queue.length = 0; return; }
    busy = true;
    play(queue.shift(), function () {
      busy = false;
      if (queue.length) setTimeout(pump, GAP);
    });
  }

  /* ============================================================
     二、演
     ============================================================ */

  /* 金屑。位置和快慢一律走 Math.random() —— 见文件头第 1 条。
     16 个是试出来的：再少看着像屏幕落了灰，再多在手机上就成一片糊。 */
  function dustHtml() {
    var h = "";
    for (var i = 0; i < 16; i++) {
      var left  = Math.round(Math.random() * 90 + 5);
      var dur   = 1.6 + Math.random() * 1.1;
      /* delay 允许是负的 —— 负值等于「这一粒已经飘了这么久了」。
         全用正值的话开场那一下 16 粒挤在同一条起跑线上，
         看着像从地板缝里冒出来的一排，而不是一片飘着的金屑。 */
      var delay = (Math.random() * (dur + 0.5) - dur * 0.75).toFixed(2);
      var size  = (3 + Math.random() * 4).toFixed(1);
      dur = dur.toFixed(2);
      h += '<i style="left:' + left + '%;animation-delay:' + delay + 's;' +
           'animation-duration:' + dur + 's;width:' + size + 'px;height:' + size + 'px"></i>';
    }
    return h;
  }

  function play(it, done) {
    var calm = reduced();
    var box = document.createElement("div");
    box.className = "cheer" + (calm ? " calm" : "");
    box.setAttribute("role", "status");
    box.setAttribute("aria-live", "polite");

    var meta = it.age + " 岁" + (it.n > 1 ? " · 第 " + it.n + " 座" : "");

    SHAPER_SET_HTML(box,
      '<div class="cheer-rays" aria-hidden="true"></div>' +
      '<div class="cheer-glow" aria-hidden="true"></div>' +
      (calm ? '' : '<div class="cheer-dust" aria-hidden="true">' + dustHtml() + '</div>') +
      '<div class="cheer-body">' +
        '<div class="cheer-cup">' +
          /* WebP 支持率够高了，但真碰上不认的 webview 也不能开天窗 ——
             onerror 回落到原来那张 PNG。先把 onerror 摘掉，免得 PNG 也挂了
             之后陷进死循环。两包都不在时 cupArt 直接给内联矢量，连 img 都没有。 */
          cupArt(it) +
          /* --cup 把这座杯子的图交给 CSS 当遮罩，光才只落在杯身上，
             不然扫过去的是一个长方形亮块（见 toy.css 的 .cheer-sheen）。 */
          '<span class="cheer-sheen" aria-hidden="true" style="--cup:' +
            cupMask(it) + '"></span>' +
        '</div>' +
        '<div class="cheer-tag">' + esc(it.where || it.tag) + '</div>' +
        '<div class="cheer-title">' + esc(it.name) + '</div>' +
        '<div class="cheer-meta">' + esc(meta) + '</div>' +
      '</div>' +
      '<div class="cheer-skip" aria-hidden="true">点一下继续</div>');

    var cupImage = box.querySelector(".cheer-cup img");
    if (cupImage) cupImage.addEventListener("error", function () {
      /* 两级位图都断了（这张图本身缺，或整包没分发）：就地把矢量换上去。
         出口仍然走 SHAPER_SET_HTML —— 它是全包唯一的 HTML 写入口，是审核
         口径的一部分，不该为这一次兜底开后门。 */
      var holder = box.querySelector(".cheer-cup");
      if (!holder) return;
      SHAPER_SET_HTML(holder, cupSvg(it.img) +
        '<span class="cheer-sheen" aria-hidden="true" style="--cup:' +
        cupSvgMask(it.img) + '"></span>');
    }, { once: true });
    document.body.appendChild(box);
    // 分到下一帧再触发入场动画，不读取布局、也不强制同步回流。
    requestAnimationFrame(function () { box.classList.add("on"); });

    var closed = false;
    var timer = setTimeout(close, calm ? HOLD_CALM : HOLD);

    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      /* 淡出期间必须停掉命中测试（.out 里写了 pointer-events:none）：
         不然这一下点击会穿过去，正好落在底下战报的「继续」上，
         等于替玩家多点了一次。 */
      box.classList.remove("on");
      box.classList.add("out");
      setTimeout(function () {
        if (box.parentNode) box.parentNode.removeChild(box);
        document.removeEventListener("keydown", onKey, true);
        done();
      }, FADE);
    }

    function onKey(e) {
      // 键盘在用的人不该被逼着去摸鼠标
      if (e.key === "Escape" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }

    box.addEventListener("click", close);
    document.addEventListener("keydown", onKey, true);
  }

  /* ============================================================
     三、挂钩
     ============================================================ */

  /* 实测（tools/verify-cheer.js，1500 局）：cont 129 次、choose 102 次，
     nextStep 和 commitEvent 一次都没走到。**两个都得包** —— 只包 nextStep
     的话一次都不弹，那是最容易想当然写错的一处：世界杯和欧冠的决赛是
     「关键战」拆开踢的（queueBigMatch），冠军落在 cont 那条路上。
     后面两个留着当保险，成本就是每次多读一下数组长度。 */
  ["cont", "nextStep", "choose", "commitEvent"].forEach(function (k) {
    var orig = SIM[k];
    if (typeof orig !== "function") return;
    SIM[k] = function () {
      var before = snap();
      var r = orig.apply(this, arguments);
      try { collect(before); } catch (e) { /* 演出失败不能拖垮一局游戏 */ }
      return r;
    };
  });

  /* 预热挪到「玩家真的开局之后」。
     原来是 toy-cheer.js 一加载就跑，也就是**首屏还在下队徽和 emoji 字体的时候**，
     再插三张 157KB 的高清奖杯进去抢带宽。可这三张最早也要等到第一次拿冠军才用得上，
     那至少是十几分钟以后的事 —— 首屏那几秒每一 KB 都在跟「球队标志出不来」抢。

     挂在 #btn-start 上：点了才是真的要玩，那一刻首屏该下的都下完了。
     再兜一层 requestIdleCallback，免得连按钮都没点、光看首页的人一直不预热
     （他也可能是从存档直接进生涯的）。 */
  (function schedulePreload() {
    var done = false;
    function go() { if (done) return; done = true; preload(); }
    var btn = document.getElementById("btn-start");
    if (btn) btn.addEventListener("click", go, { once: true });
    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(go, { timeout: 12000 });
    } else {
      setTimeout(go, 8000);
    }
  })();

  /* 留个手动入口，改动画的时候不用真去踢一届世界杯。
     preview-cheer.html 就是拿它演的。 */
  window.TOY_CHEER = function (name, n) {
    var nm = name || "金球奖";
    var h = matchHonour(nm);
    if (!h) return;
    queue.push({
      name: nm, img: h.img, tag: h.tag, age: 27,
      // 世界杯那座的 team 在引擎里就是「国家队」，别在夹具里演成俱乐部
      where: /世界杯/.test(nm) ? "国家队" : "皇家马德里",
      n: n || 1
    });
    pump();
  };
})();
