/* ============================================================
   shaper-assets.js —— 资源解析层（Shaper 版专用）
   ------------------------------------------------------------
   跑在 assets-*.js 之后、shaper-boot.js 之前。

   为什么 Shaper 版要把图全部内联成 data URI：
   平台限**单包最多约 100 个文件**，而 Toy 那个包是 344 个 —— 超 3.4 倍。
   其它限制都很宽裕（zip 6.45MB 对 25MB，最大单文件 events.js 315KB 对 5MB），
   只有文件数这一条卡死。

   拆法是「砍 png 兜底 + 按组内联成 base64 的 js」：
     assets/crests       244 → 1 个 js（122 张 webp，png 兜底整批砍掉）
     assets/crests/tile   16 → 1 个 js
     assets/trophies      42 → 1 个 js
     assets/trophies/hi    3 → 1 个 js
     assets/jersey        22 → 1 个 js（11 张 webp，png 兜底砍掉）
   加上根目录代码和字体，总共 21 个文件。字体保持独立 —— @font-face 要 URL，
   而且它本来就只有一个文件，内联进 css 反而让 style.css 涨 200KB。

   砍 png 兜底的前提是平台 App 的 WebView 支持 WebP。基本可以确定支持，
   但**真机扫码预览时必须专门看一眼队徽和球衣**，别只看首页。
   真不支持的退路是反过来：留 png 砍 webp，文件数不受影响。
   ============================================================ */
(function () {
  "use strict";

  var A = window.SHAPER_ASSETS || {};
  var trophyLoad = null, crestLoad = null, crestIds = Object.create(null);

  /* 这两组图集（奖杯原照、全量队徽 webp）**没有**打进本包 ——
     理由见文件头：平台限单包约 100 个文件，裁的就是它们。
     所以这里不再去请求：请求必然 404，只在控制台留三行红字，
     对玩家零价值，还让「控制台全绿」这条验收线失去意义。
     缺的图都有手画 SVG 兜底（game.js 的 trophySvg、队徽兜底），视觉上是完整的。

     以后要换回来，把对应项改成 true 并把 assets-*.js 放进包里即可。 */
  var SHIPPED = { trophies: false, trophiesHi: false, crests: false };

  /* optional = true：这一包在本包里没随包分发（换皮版按文件数上限裁掉了
     奖杯图集与全量队徽图集）。缺了不该算错误 —— 调用方本来就有手画 SVG 兜底
     （见 game.js 的 trophySvg），弹提示条只会挡住结局胶囊，属净损失。 */
  function loadPack(src, optional) {
    return new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = src;
      script.onload = resolve;
      script.onerror = function () {
        if (optional) {
          if (window.console) console.warn("[shaper-assets] 可选素材包未随包分发，改用兜底画法：" + src);
          resolve();
          return;
        }
        reject(new Error("素材加载失败，请重试"));
      };
      document.body.appendChild(script);
    });
  }
  window.SHAPER_WARM_TROPHIES = function () {
    if (A.trophies && A.trophiesHi) return Promise.resolve();
    if (!SHIPPED.trophies || !SHIPPED.trophiesHi) return Promise.resolve();
    if (!trophyLoad) trophyLoad = Promise.all([
      loadPack("assets-trophies.js?v=20261019f", true),
      loadPack("assets-trophiesHi.js?v=20261019f", true)
    ]).catch(function (e) { trophyLoad = null; throw e; });
    return trophyLoad;
  };

  function hydrateCrests() {
    var U = window.CREST_URLS;
    if (!U || !A.crests) return;
    for (var k in crestIds) if (Object.prototype.hasOwnProperty.call(crestIds, k)) {
      U[k] = get("crests", crestIds[k]);
    }
    document.dispatchEvent(new Event("shaper-crests"));
  }
  window.SHAPER_WARM_CRESTS = function () {
    if (A.crests) { hydrateCrests(); return Promise.resolve(); }
    if (!SHIPPED.crests) return Promise.resolve();
    if (!crestLoad) crestLoad = loadPack("assets-crests.js?v=20261019f", true).then(function () {
      hydrateCrests();
    }).catch(function (e) { crestLoad = null; throw e; });
    return crestLoad;
  };

  /* 取一张图。取不到返回空串而不是 null ——
     调用点都是往 src / background-image 里塞，空串比 "null" 字样干净。
     取不到本身不该发生（build.js 会在打包前对着调用点核一遍），
     真发生了就是漏了一张，控制台留一句，别静悄悄破图。 */
  var missed = {};
  function get(group, id) {
    var g = A[group];
    var v = g && g[id];
    if (v) return v;
    // 非首屏素材尚未加载时，调用方会使用已有的 SVG 兜底。
    if (!g && (group === "trophies" || group === "trophiesHi")) return "";
    if (!missed[group + "/" + id]) {
      missed[group + "/" + id] = 1;
      if (window.console) console.warn("[shaper-assets] 缺图：" + group + "/" + id);
    }
    return "";
  }
  window.SHAPER_ASSET = get;

  /* 审核可见的图片边界：Shaper 包里的图片**只能是构建时内联的 data URI**。

     这条比上一版更紧了：上一版还放行一个「已批准的头像域名」（用户头像来自
     平台账号），这一版连那张表一起撤了 —— 头像整块不画，包里不再有任何
     站外图片来源，于是这里只认 data URI，其余一律拒绝。

     收紧的收益是静态扫描干净：全包搜不到一个外部域名。代价是以后真要引
     站外图，必须先在这儿显式放行，而不是悄悄地就能过。 */
  window.SHAPER_IMAGE = function (value) {
    var src = String(value || "");
    if (/^data:image\/(?:png|webp);base64,[a-z0-9+/=]+$/i.test(src)) return src;
    if (src && window.console) console.error("[shaper-assets] 拒绝未打包图片资源");
    return "";
  };

  /* 全包唯一的 HTML 写入口。包里不再直接写 innerHTML：
     game.js 由 build 补丁把每一处都换成这里，shaper-* 各文件直接调用。
     解析进一份游离文档、逐元素检查后再搬进来：拒绝脚本类元素、on* 事件属性，
     src/href 只认页内锚点和 SHAPER_IMAGE 放行的包内 data URI 图片。 */
  window.SHAPER_SET_HTML = function (target, markup) {
    var doc = new DOMParser().parseFromString(String(markup), "text/html");
    if (doc.querySelector("script,iframe,object,embed,link,meta,base,frame,form")) throw new Error("页面内容包含不允许的元素");
    Array.prototype.forEach.call(doc.body.querySelectorAll("*"), function (el) {
      Array.prototype.forEach.call(el.attributes, function (attr) {
        if (/^on/i.test(attr.name)) throw new Error("页面内容包含不允许的事件属性");
        if (/^(?:src|srcset|href|xlink:href|action|formaction)$/i.test(attr.name) && attr.value &&
            attr.value.charAt(0) !== "#" && !window.SHAPER_IMAGE(attr.value)) {
          throw new Error("页面内容引用了未打包资源");
        }
      });
    });
    var fragment = document.createDocumentFragment();
    Array.prototype.forEach.call(doc.body.childNodes, function (node) { fragment.appendChild(node.cloneNode(true)); });
    target.replaceChildren(fragment);
  };

  /* crests.js 是从主站原样搬过来的，值还是 "assets/crests/xx.webp" 那种路径。
     它本来就是一张映射表（这是它当初被抽成单独文件的理由），
     所以这儿把值就地换成 data URI，game.js 一个字都不用改。

     主站那份 crests.js 不动 —— 它对主站和 Toy 都还是对的。 */
  var U = window.CREST_URLS;
  if (U) {
    for (var k in U) {
      if (!Object.prototype.hasOwnProperty.call(U, k)) continue;
      /* 值形如 "assets/crests/acm.webp"，取文件名去后缀就是 key。
         已经是 data: 的跳过 —— 重复执行不出事（本地预览会热刷）。 */
      var v = String(U[k]);
      var id = v.replace(/^.*\//, "").replace(/\.[a-z0-9]+$/i, "");
      crestIds[k] = id;
      // 懒加载完成前置空，让调用方使用本地生成的 SVG 兜底，而不是请求路径。
      U[k] = "";
    }
    hydrateCrests();
  }
})();
