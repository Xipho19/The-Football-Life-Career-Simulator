/* 绿茵人生 —— 引擎 + 界面

   一句话结构：所有状态都在 S 里，所有随机都走 rnd()，rnd() 只依赖 S.rngState。
   所以存档就是把 S 序列化，读档就是塞回去，同一个种子必然跑出同一段人生。

   一「期」= 1/2/3 个赛季（由模式决定）。每期的推进顺序固定：
     随机事件 → 模拟这几个赛季 → 战报 → 需要的话来一次去留抉择 → 下一期
   S.pending 记的就是「现在停在哪一步」，renderCareer() 只认这个字段。
*/
(function () {
  "use strict";

  var D = window.DATA, EVENTS = window.EVENTS;
  var LS = "gyrs_";
  // SAVE_VER 跟着引擎走，见下面的别名块
  // 站点名只写这一处：顶栏、总结卡右下角的落款、保存的文件名都读它。
  // SHAPER_STORAGE 的前缀（LS）不跟着改 —— 改了等于把所有人的存档丢掉。
  var BRAND = "绿茵人生";
  /* 更新公告。以前这份内容是硬编码在 index.html 的 #news-modal 里的，
     首页要再摆一份摘要就变成两处抄同样的话 —— 迟早对不上。现在只写这一份，
     首页那块和弹窗都从它渲染。

     加一次更新就在数组最前面插一条。**一条一句话，能删的字都删掉**，
     写成名词短语最好（「页脚感谢充电支持」而不是「我们在页脚加上了对充电
     支持者的感谢」）。这一栏的用处只有一个：让老玩家一眼判断值不值得再开一局，
     写长了没人看完。玩法怎么玩不在这儿说，那是「玩法」弹窗的事。

     每条都要有 sum —— 那是首页那一行显示的浓缩，格式固定成
     「更新公告 8/17 更新联赛奖杯」。首页只摆最新这一条，点开才是按日期分的全文。
     sum 要能独立看懂（「更新联赛奖杯」而不是「奖杯」），六七个字上限，
     它是很多人唯一会看到的那句话。

     公告在回访时本来就会自动弹一次，首页那行不是为了再讲一遍内容，
     是给「刚才那个弹窗关掉了，想再看一眼」留个入口。 */
  var NEWS = [
    { date: "2026-10-19", sum: "正式跟大家见面", items: [
      "「绿茵人生」今天开服！",
      "十二岁进梯队，一路踢到退役，整个生涯一局走完",
      "转会、伤病、国字号、家庭……每一步都记在账上",
      "几十条结局等你解锁，你能不能踢成传奇？",
      "有云存档，换台设备照样接着踢"
    ] },
    { date: "2026-10-15", sum: "测试服关停", items: [
      "封测这段时间，谢谢每位玩家的反馈",
      "正式版已经修掉大部分已知毛病"
    ] },
  ];
  /* 公告版本号：直接取最新那条的日期，不用手写第二遍。
     老玩家下次进站会被弹一次，同一个版本只弹一次（记在 news_ver 里）。
     同一天改两次内容的话，把那条的 date 写成 "2026-08-17b"。 */
  var NEWS_VER = NEWS[0].date;
  /* 总结卡上不印任何站外域名、也不画二维码。
     卡面右下角是作品自己的落款（BRAND），不发链接、不导向任何外部站点，
     所以这里不再有「官方域名」这种配置。 */


  /* 引擎在 sim.js（window.SIM）。那一层不认识 DOM，浏览器和服务端跑的是同一份，
     服务端重放校验就靠这个。这里把它整个接成局部名字，所以底下几千行渲染代码
     沿用原来的写法，一个调用点都不用改。

     S 是同一个对象的引用：SIM.newState() / SIM.attach() 交回来之后，
     两边看到的是同一份状态，属性怎么变都同步。只有「换了一段生涯」
     （新开局、读档、重来）才需要重新赋值，那几处都记得连 attach 一起。 */
  var SIM = window.SIM;
  var SAVE_VER = SIM.SAVE_VER;
  var MODES = SIM.MODES, ORIGINS = SIM.ORIGINS, NAT_SHORT = SIM.NAT_SHORT;
  var isNear = SIM.isNear, isHome = SIM.isHome, clamp = SIM.clamp,
      rnd = SIM.rnd, rint = SIM.rint, rpick = SIM.rpick, shuffle = SIM.shuffle,
      rweight = SIM.rweight, hashStr = SIM.hashStr,
      teamById = SIM.teamById, leagueById = SIM.leagueById, posById = SIM.posById,
      curTeam = SIM.curTeam, curLeague = SIM.curLeague, inChina = SIM.inChina,
      originById = SIM.originById,
      fmtMoney = SIM.fmtMoney, fmtValue = SIM.fmtValue, valueOf = SIM.valueOf,
      snap = SIM.snap, stageOf = SIM.stageOf, interpolate = SIM.interpolate,
      pickRival = SIM.pickRival, pickEvent = SIM.pickEvent, applyResult = SIM.applyResult,
      growthRange = SIM.growthRange, computeRole = SIM.computeRole, posRates = SIM.posRates,
      starPower = SIM.starPower, nationalOdds = SIM.nationalOdds,
      natBest = SIM.natBest, runPeriod = SIM.runPeriod, addAward = SIM.addAward,
      simulateOneSeason = SIM.simulateOneSeason,
      doTransfer = SIM.doTransfer, pickOffers = SIM.pickOffers, offerOption = SIM.offerOption,
      buildProfile = SIM.buildProfile;

  /* 引擎那边只改状态，不存档也不重画 —— 那两件事在这一层，统一在这儿收口。
     渲染走哪个入口只看 S.phase，和原来 goSummary 用 render()、
     其余用 renderCareer() 是一回事，只是不用每处各写一遍。 */
  function renderAuto() {
    if (!S) return;
    if (S.phase === "summary") render(); else renderCareer();
  }
  function nextStep() { SIM.nextStep(); save(); renderAuto(); }
  function goSummary(reason) { SIM.goSummary(reason); save(); renderAuto(); }

  var S = null;               // 全局状态（和 SIM 内部指向同一个对象）
  var IDENTITY = null;        // 身份页的临时选择

  /* ==================== 工具 ==================== */

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function lsGet(k, d) {
    try { var v = SHAPER_STORAGE.getItem(LS + k); return v === null ? d : JSON.parse(v); }
    catch (e) { return d; }
  }
  function lsSet(k, v) {
    try { SHAPER_STORAGE.setItem(LS + k, JSON.stringify(v)); } catch (e) {}
  }

  /* ==================== 存档 ==================== */

  function save() { if (S) lsSet("save", S); }

  /* ==================== 下一世 ====================

     结算页点「下一世」→ 把这一世算出来的遗产存进 SHAPER_STORAGE → 走一遍身份流程
     → startCareer 取出来喂给 newState，然后清掉。

     为什么不干脆沿用上一世的身份直接开局：下一世是**另一个人**。
     出身、位置、名字都该重选，带过去的只有球技底子、天赋、人脉和家底
     （规则和封顶写在 sim.js 的 legacyFrom 那段）。

     normLegacy 在 sim.js 里做一次夹取，所以就算有人去 SHAPER_STORAGE 里
     把 ovr 改成 999，进 newState 之前也会被夹回 5。 */
  function pendingLegacy() { return SIM.normLegacy(lsGet("legacy", null)); }
  function setLegacy(l) { lsSet("legacy", l); }
  function clearLegacy() { try { SHAPER_STORAGE.removeItem(LS + "legacy"); } catch (e) {} }

  /* 一条旧档案能留下什么遗产。

     用户的原话是「我在退出游戏后，第二次进来可以继续转世」—— 原来的遗产
     只在结算页按下「下一世」那一瞬间才写进 SHAPER_STORAGE，看完结局直接关页面
     的人，那一世就白算了：下次进来 initIdentity() 从第一世重开。

     修法不是「退役就自动把遗产挂上」—— 那会让「下一世」和「再开一局」
     两个按钮失去区别，默认变成继承。改成把遗产**跟着档案一起存**，
     哪一世要接着投，翻到那一条自己按 —— 选择权还在玩家手上，只是这个
     选择不再有有效期。

     legacy 字段是这次才加的，之前退役的档案没有。老记录用手头有的字段
     回推一份：结局判定要的四项（maxOvr / caps / trophies / careerEarnings）
     档案里除了 trophies 都有，trophies 用 honours 的件数顶上 —— 那里面
     混着个人奖项，偏高一点点，但遗产的人脉项本来就封在 12，兑不出差别。 */
  function legacyOf(r) {
    if (!r) return null;
    if (r.legacy) return SIM.normLegacy(r.legacy);
    var tro = 0;
    (r.honours || []).forEach(function (h) { tro += h.count || 1; });
    return SIM.normLegacy(SIM.legacyFrom({
      gen: r.gen || 1, banned: !!r.banned, maxOvr: r.maxOvr || 0,
      caps: r.caps || 0, trophies: tro, careerEarnings: r.earned || 0
    }));
  }

  // 身份页顶上那条「第 N 世」提示。第一世什么都不显示。
  function legacyBanner() {
    var l = pendingLegacy();
    if (!l) return "";
    var bits = [];
    if (l.ovr) bits.push("球技 +" + l.ovr);
    if (l.talent) bits.push("天赋 +" + l.talent.toFixed(2));
    if (l.guanxi) bits.push("交情 +" + l.guanxi);
    if (l.money) bits.push("家底 +" + fmtMoney(l.money));
    return '<div class="legacy-banner">' +
      '<div class="legacy-gen">第 ' + l.gen + ' 世</div>' +
      '<div class="legacy-bits">' +
        (bits.length ? esc(bits.join(" · ")) : "上一辈子什么也没留下") +
      '</div></div>';
  }
  /* ==================== 生涯档案 ====================

     退役过的每一段生涯在本机存一条摘要，首页能翻回去看。

     为什么不重放：这站没有服务端了（见下面那一大段），要复现一段旧生涯
     就得连 seed + 整条选择序列一起存，而且引擎数值一改（SAVE_VER 一涨）
     旧记录就再也放不出来 —— 存出来的东西会在下一次调平之后集体变成废数据。
     所以这里存的是**结果的快照**：怎么改引擎，翻出来的旧生涯都还是当年那一份。

     只存看得见的那些字段，一条大约 0.5~1KB，上限 ARCHIVE_MAX 条。
     写入点在 renderSummary()，靠 S.archived 去重 —— goSummary 在 sim.js 里
     有好几个调用点（禁足、年龄到、主动挂靴、无人问津），拦渲染这一处才是唯一入口。 */

  var ARCHIVE_MAX = 60;

  function archiveList() {
    var a = lsGet("archive", null);
    return Object.prototype.toString.call(a) === "[object Array]" ? a : [];
  }
  function archiveSave(list) { lsSet("archive", list); }
  function archiveClear() { try { SHAPER_STORAGE.removeItem(LS + "archive"); } catch (e) {} }

  // 把当前这一局压成一条记录。只读 S 和 profile，不改任何状态。
  function archiveEntry() {
    var p = buildProfile(), e = endingById(S.ending), g = posById(S.pos).group;
    return {
      at: Date.now(),
      // 这一世能留给下一世的东西。存下来而不是事后回推：回推要拿 honours 的
      // 件数当奖杯数，那是估的（见 legacyOf）。这一刻 profile 就在手上，用真的。
      legacy: SIM.legacyFrom(p),
      gen: S.gen || 1,
      mode: S.mode,
      // 种子存下来，翻档案的时候能把那一段人生原样再走一遍
      seed: S.seed,
      name: S.name,
      number: S.number,
      pos: S.pos,
      group: g,
      originId: S.originId,
      maxOvr: p.maxOvr,
      age: S.age,
      seasons: S.seasons.length,
      apps: S.totals.apps,
      goals: S.totals.goals,
      assists: S.totals.assists,
      cs: S.totals.cs,
      ga: S.totals.ga,
      caps: S.caps,
      money: p.money,
      earned: p.careerEarnings,
      banned: !!S.banned,
      ending: e.id,
      // 青训期被刷掉的：档案列表要能说清是哪条路子的第几年，那时候还没有俱乐部
      youthCut: S.youthCut || 0,
      youthPathName: youthPathName(),
      // 这一局够得着的全部结局（含 ending 自己）。图鉴拿它点亮，
      // 结算页仍然只说 ending 那一条。老档案没有这个字段，读的时候退回 [ending]。
      endings: (S.endingsAll && S.endingsAll.length) ? S.endingsAll.slice() : [e.id],
      // 结局的标题也存一份：以后改了名字，翻旧档看到的还是当年那个称号。
      // 存的是按位置解出来的那一份（门将存「中国布冯」而不是「中国梅西」），
      // 因为档案里不再有 S，事后补不出来。
      endingTitle: D.endingView(e, g).title,
      clubs: clubSpells().map(function (c) {
        return { id: c.teamId, name: c.name, color: c.color, apps: c.apps };
      }),
      honours: allHonours(),
      // 大赛最好成绩：翻档案时要能重画总结卡
      nat: natBest()
    };
  }

  function archivePush() {
    var list = archiveList();
    list.unshift(archiveEntry());
    if (list.length > ARCHIVE_MAX) list.length = ARCHIVE_MAX;
    archiveSave(list);
  }

  /* 顶上那一条统计。结局收集进度用「见过几种」而不是「拿过几次」——
     47 条结局里绝大多数一辈子碰不到一次，这条进度才是翻档案的理由。 */
  function archiveStats(list) {
    var seen = {}, best = 0, lives = list.length;
    list.forEach(function (r) {
      // 跟图鉴用同一份口径：够到过的也算见过，两处不能打架
      archiveEndings(r).forEach(function (id) { seen[id] = 1; });
      if (r.maxOvr > best) best = r.maxOvr;
    });
    var n = 0;
    for (var k in seen) if (Object.prototype.hasOwnProperty.call(seen, k)) n++;
    return { lives: lives, best: best, endings: n, total: D.ENDINGS.length };
  }

  function loadSave() {
    var s = lsGet("save", null);
    if (!s || s.ver !== SAVE_VER) return null;
    if (!s.natRuns) s.natRuns = [];      // 加大赛战绩之前的老存档
    if (s.banGames == null) s.banGames = 0;
    // 接服务端校验之前存的档：没有选择序列，也就没法重放，当离线局处理
    if (!s.choices) { s.choices = []; s.rid = null; }
    if (s.rid === undefined) s.rid = null;
    return s;
  }
  function clearSave() { try { SHAPER_STORAGE.removeItem(LS + "save"); } catch (e) {} }

  /* ==================== 没有服务端了 ====================

     这站曾经有一套服务端校验：种子由服务端发、每做一次选择把完整序列报上去、
     退役时服务端用同一份引擎重跑一遍算出权威结局，用来防改 SHAPER_STORAGE、
     防伪造请求、防读档重来。代码还留在 server/_worker.js，只是不再部署。

     撤掉的原因是量：一局生涯十几二十次抉择，每次抉择一个 /api/run/step 请求，
     而每个 step 在 D1 里是一次整行读 + 一次整行写。站上来了三万多人的那天，
     一天七百多万次调用、六百多万行写入 —— 全花在校验一个没有榜、没有奖品、
     赢了也只是自己看的单机游戏上。校验本身没写错，是不值这个钱。

     所以现在是纯静态站：种子本地随，选择不上报，结局本地算。
     玩起来和以前一模一样 —— 以前后端连不上时走的就是这条路。
     哪天真要做榜再把服务端接回来，那时候记得先把上报改成攒几步发一次。

     顺带：别再往这个文件里加 fetch。加了就得重新算这笔账。 */

  // 本机标记。不是账号，留着是因为「更新公告只给老玩家弹一次」那段按它认人。
  function myPid() {
    var p = lsGet("pid", null);
    if (!p || String(p).length < 8) {
      p = "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
      lsSet("pid", p);
    }
    return p;
  }

  /* ==================== 图形 ====================
     球衣和球场都是自己画的 SVG。copero 用的是球星照片拼贴 + 位图球场，
     照搬有版权问题，这里按截图的构成重画。 */

  // 颜色够不够亮，决定压在上面的字用黑还是白
  function isLight(hex) {
    var h = String(hex).replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    return (r * 299 + g * 587 + b * 114) / 1000 > 150;
  }

  /* ==================== 球衣 ====================
     每个出身各有一件画好的球衣（assets/jersey/<出身 id>.webp），
     配色、版型和地方纹样都在图里，代码不再拿 CSS 染色 —— 之前那套
     「纯色打底 + 遮罩限形 + multiply 压明暗」的三层活儿整个退休了。
     WebP 是主力（一件约 30KB），同名 PNG 是给不认 WebP 的浏览器垫底的。
     姓名和号码仍然是 SVG 印上去的：图上是干净的后背，字才能随玩家改。 */

  /* 图还没画出来的出身（每次新加一个地方都会有这么一段时间）不该显示成破图。
     底下垫一件按出身主色画的 SVG 球衣，图加载失败就把 picture 藏掉透出它。
     注意 SVG 的 id 是全文档共享的，一页上可能同时出现两件球衣（身份页 + mini），
     所以渐变 id 必须走 uid()，否则后画的那件会把先画的渐变劫走。 */
  function jerseyImg(o, alt) {
    return jerseyFallbackSvg(o) + '<picture class="j-pic"><img class="j-img" src="' +
      SHAPER_ASSET("jersey", o.id) + '" alt="' + esc(alt) + '"></picture>';
  }

  function jerseyFallbackSvg(o) {
    var gid = uid("jg");
    return '<svg class="j-fallback" viewBox="0 0 100 100" aria-hidden="true">' +
      '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0" stop-color="' + o.c1 + '"/>' +
        '<stop offset="1" stop-color="' + shade(o.c1, -.28) + '"/>' +
      '</linearGradient></defs>' +
      '<path d="M34 20 L44 15 Q50 21 56 15 L66 20 L84 29 L77 44 L69 40 L69 86 ' +
        'L31 86 L31 40 L23 44 L16 29 Z" fill="url(#' + gid + ')" ' +
        'stroke="rgba(0,0,0,.35)" stroke-width="1.2" stroke-linejoin="round"/>' +
      '<path d="M44 15 Q50 21 56 15 L54 20 Q50 25 46 20 Z" fill="rgba(0,0,0,.32)"/>' +
      '</svg>';
  }

  /* 球衣印名的排版。

     原来是「字号写死 9.5 + slice(0, 6)」，两头都不对：
       · 6 个中文字在 9.5 下有 57 个单位宽，而印字区只有 56 —— 顶到袖子上了，
         5 个字就已经压线。
       · 英文按字符数截，"SuperFanBoy" 变成 "SUPERF"，看不出是谁。
         Toy 版拿 B 站昵称当默认名（toy-boot.js 的 seedName），这条更要命：
         玩家看到的是自己 ID 被腰斩的样子。

     改成按**显示宽度**算，不按字符数：CJK 一个字算 1 个单位，
     其余（拉丁字母、数字）算 .58 —— 这是这套字体 800 字重下量出来的比值。
     字号 = 印字区宽 / 当量宽度，封顶 9.5（短名字维持原样，不许变大，
     不然身份页上「王」会印成一张大字报），保底 6（再小就认不出了，
     那时候宁可截）。

     于是 "SuperFanBoy" 11 个字符 = 6.4 个单位，照旧 9.5 全印得下；
     8 个中文字缩到 6.5 也塞得进；超过 8 个中文字的才截。 */
  var PRINT_W = 52;        // 印字区可用宽度（viewBox 100 里的单位）
  var PRINT_MAX = 9.5;     // 字号上限 —— 就是原来那个固定值
  var PRINT_MIN = 6;       // 字号下限，低于这个宁可截

  function printUnits(ch) {
    // CJK 统一表意文字 + 全角标点 + 假名 + 谚文，都是方块字宽
    return /[⺀-鿿가-퟿豈-﫿＀-｠]/.test(ch) ? 1 : .58;
  }

  function jerseyPrint(name) {
    var s = String(name || "").trim().toUpperCase();
    var max = PRINT_W / PRINT_MIN;      // 保底字号下能容纳的当量宽度
    var out = "", w = 0;
    for (var i = 0; i < s.length; i++) {
      var u = printUnits(s[i]);
      if (w + u > max) break;           // 按宽度截，不按字数
      out += s[i]; w += u;
    }
    return { text: out, size: w ? Math.min(PRINT_MAX, PRINT_W / w) : PRINT_MAX };
  }

  function jerseyHtml(o, name, num) {
    // 印字的颜色按队主色定深浅：深色球衣印白字描深边，浅色反过来
    var ink = isLight(o.c1) ? "#17171c" : "#ffffff";
    var edge = isLight(o.c1) ? "#ffffff" : "#17171c";
    var txt = 'text-anchor="middle" fill="' + ink + '" stroke="' + edge +
      '" paint-order="stroke" stroke-linejoin="round" ' +
      'font-family="Inter, PingFang SC, Microsoft YaHei, sans-serif" font-weight="800"';
    var pr = jerseyPrint(name);
    /* 描边和字距都得跟着字号缩。描边不缩的话小字会被自己的边糊成一团黑；
       字距不缩的话八个字的间隙加起来又是四个单位，白缩了。 */
    var sw = (pr.size / 9.5 * 1.9).toFixed(2);
    var ls = (pr.size * .05).toFixed(2);
    // viewBox 是正方形，和图一样，所以 y 值就是「从上往下百分之几」
    return '<div class="jersey">' + jerseyImg(o, "球衣") +
      '<svg class="j-print" viewBox="0 0 100 100" aria-hidden="true">' +
        '<text x="50" y="31" ' + txt + ' font-size="' + pr.size.toFixed(2) +
          '" stroke-width="' + sw + '" letter-spacing="' + ls + '">' +
          esc(pr.text) + '</text>' +
        '<text x="50" y="63" ' + txt + ' font-size="31" stroke-width="3.6">' +
          esc(String(num)) + '</text>' +
      '</svg></div>';
  }

  function miniJersey(o) {
    return '<span class="jersey mini">' + jerseyImg(o, "") + '</span>';
  }

  /* ==================== 队徽 ====================
     海外俱乐部用抓来的真图（crests.js 里的 window.CREST_URLS），没有的按队色现画：
     形状（盾/圆/圆角方）× 图案（竖条/斜带/四分/横带/上下分）× 装饰（星/球/环）。
     中超中甲那十八支是虚构的，世上没有它们的徽，一律走生成，
     并统一成圆形加外环 —— 中超队徽绝大多数是这个样子，跟旁边的真图摆一起才不违和。 */

  function shade(hex, amt) {
    var h = String(hex).replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var p = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    return "#" + p.map(function (v) {
      var x = Math.round(amt < 0 ? v * (1 + amt) : v + (255 - v) * amt);
      return ("0" + Math.max(0, Math.min(255, x)).toString(16)).slice(-2);
    }).join("");
  }

  // 少数几支按真实徽章的特征给的 DNA（只在没有真图时才会用到）
  var CREST_DNA = {
    bay:  { s: "circle", p: "quarters", c2: "#0066B2", c3: "#ffffff", o: "star" },
    bar:  { s: "shield", p: "vstripes", c2: "#004D98", c3: "#EDBB00", o: "cross" },
    rma:  { s: "circle", p: "solid",    c2: "#00529F", c3: "#ffffff", o: "crown" },
    juv:  { s: "shield", p: "vstripes", c2: "#ffffff", c3: "#000000", o: "star" },
    int:  { s: "circle", p: "solid",    c2: "#000000", c3: "#C9A227", o: "ring" },
    acm:  { s: "shield", p: "halves",   c2: "#000000", c3: "#ffffff", o: "none" },
    liv:  { s: "shield", p: "solid",    c2: "#00B2A9", c3: "#F6EB61", o: "ball" },
    mun:  { s: "circle", p: "solid",    c2: "#FBE122", c3: "#000000", o: "ball" },
    psg:  { s: "shield", p: "vstripes", c2: "#DA291C", c3: "#ffffff", o: "star" }
  };

  var CREST_SHAPES = ["shield", "circle", "rounded"];
  var CREST_PATTERNS = ["solid", "vstripes", "sash", "halves", "hoop", "quarters"];
  var CREST_ORN = ["none", "star", "ball", "ring"];

  function crestDna(t) {
    var d = CREST_DNA[t.id];
    var h = hashStr(t.id);
    if (!d) {
      var lg = SIM.leagueOfTeam(t);
      var cn = lg && lg.cn;
      d = {
        s: cn ? "circle" : CREST_SHAPES[h % 3],
        p: cn ? ["solid", "hoop", "quarters"][h % 3] : CREST_PATTERNS[(h >> 3) % 6],
        c2: shade(t.color, -.5),
        c3: shade(t.color, .55),
        o: cn ? "ring" : CREST_ORN[(h >> 7) % 4]
      };
    }
    return d;
  }

  var SHAPE_PATH = {
    shield: "M100,10 L178,34 L178,100 C178,146 142,176 100,190 " +
            "C58,176 22,146 22,100 L22,34 Z",
    circle: "M100,12 A88,88 0 1 1 99.9,12 Z",
    rounded: "M40,16 H160 A24,24 0 0 1 184,40 V150 A24,24 0 0 1 160,174 " +
             "H40 A24,24 0 0 1 16,150 V40 A24,24 0 0 1 40,16 Z"
  };

  function crestSvg(t) {
    if (!t) return '';
    // 有真图就用真图。crests.js 缺哪支就自动落到下面的生成逻辑，删掉整个文件也不会坏。
    // 表里的值一律是 .webp，另配一张同名 .png 给不认 WebP 的浏览器垫底 ——
    // 所以下面那条非 .webp 的分支现在走不到，留着是防 crests.js 哪天又混进别的后缀。
    var url = window.CREST_URLS && window.CREST_URLS[t.id];
    if (url) {
      // 极少数纯黑/极深的徽要垫一层浅底才看得清，名单在 crests.js
      var plate = window.CREST_PLATE && window.CREST_PLATE[t.id] ? " plate" : "";
      var img = '<img class="crest' + plate + '" src="' + esc(SHAPER_IMAGE(url)) +
        '" alt="' + esc(t.name + "队徽") + '" loading="lazy">';
      return /\.webp$/.test(url)
        ? '<picture class="crest-pic"><source srcset="' + esc(SHAPER_IMAGE(url)) + '" type="image/webp">' +
          img + '</picture>'
        : '<img class="crest' + plate + '" src="' + esc(SHAPER_IMAGE(url)) + '" alt="' + esc(t.name + "队徽") + '" loading="lazy">';
    }

    var d = crestDna(t);
    var cid = uid("cc"), gid = uid("cg");
    var base = t.color, line = shade(base, -.55);
    var path = SHAPE_PATH[d.s] || SHAPE_PATH.shield;

    var pat = "";
    if (d.p === "vstripes") {
      pat = '<rect x="58" y="0" width="26" height="200" fill="' + d.c2 + '"/>' +
            '<rect x="116" y="0" width="26" height="200" fill="' + d.c2 + '"/>';
    } else if (d.p === "halves") {
      pat = '<rect x="100" y="0" width="100" height="200" fill="' + d.c2 + '"/>';
    } else if (d.p === "hoop") {
      pat = '<rect x="0" y="76" width="200" height="48" fill="' + d.c2 + '"/>';
    } else if (d.p === "sash") {
      pat = '<path d="M0,148 L200,18 L200,66 L0,196 Z" fill="' + d.c2 + '"/>';
    } else if (d.p === "quarters") {
      pat = '<rect x="0" y="0" width="100" height="100" fill="' + d.c2 + '"/>' +
            '<rect x="100" y="100" width="100" height="100" fill="' + d.c2 + '"/>';
    }

    var orn = "";
    if (d.o === "star") {
      orn = '<path d="M100,26 l7,15 16,2 -12,12 3,17 -14,-8 -14,8 3,-17 -12,-12 16,-2 z"' +
            ' fill="' + d.c3 + '"/>';
    } else if (d.o === "ball") {
      orn = '<circle cx="100" cy="46" r="15" fill="' + d.c3 + '"/>' +
            '<path d="M100,35 l6,5 -2,7 h-8 l-2,-7 z" fill="' + line + '"/>';
    } else if (d.o === "ring") {
      orn = '<circle cx="100" cy="100" r="66" fill="none" stroke="' + d.c3 +
            '" stroke-width="7" opacity=".85"/>';
    } else if (d.o === "cross") {
      orn = '<rect x="92" y="24" width="16" height="52" fill="' + d.c3 + '"/>' +
            '<rect x="74" y="42" width="52" height="16" fill="' + d.c3 + '"/>';
    } else if (d.o === "crown") {
      orn = '<path d="M76,42 l8,16 16,-20 16,20 8,-16 4,26 h-56 z" fill="' + d.c3 + '"/>';
    }

    var ink = isLight(base) ? "#16160f" : "#ffffff";
    return '<svg class="crest" viewBox="0 0 200 200" aria-hidden="true">' +
      '<defs>' +
        '<clipPath id="' + cid + '"><path d="' + path + '"/></clipPath>' +
        '<linearGradient id="' + gid + '" x1="0" y1="0" x2=".35" y2="1">' +
          '<stop offset="0" stop-color="#fff" stop-opacity=".2"/>' +
          '<stop offset="1" stop-color="#000" stop-opacity=".28"/></linearGradient>' +
      '</defs>' +
      '<g clip-path="url(#' + cid + ')">' +
        '<rect x="0" y="0" width="200" height="200" fill="' + base + '"/>' + pat + orn +
        '<rect x="0" y="0" width="200" height="200" fill="url(#' + gid + ')"/>' +
      '</g>' +
      '<path d="' + path + '" fill="none" stroke="' + line + '" stroke-width="12"/>' +
      '<text x="100" y="145" text-anchor="middle" fill="' + ink + '"' +
        ' stroke="' + line + '" stroke-width="5" paint-order="stroke" stroke-linejoin="round"' +
        ' font-family="Inter, PingFang SC, Microsoft YaHei, sans-serif"' +
        ' font-size="58" font-weight="800">' +
        esc(String(t.name || "").slice(0, 2)) + '</text>' +
      '</svg>';
  }

  // SVG 里的 id 是全文档共享的。首页那块图和位置选择器都是球场，
  // 用同一个 id 的话，渐变会被隐藏容器里的那份劫持，球场直接变黑板一块。
  // 所以每渲染一次就发一个新号。
  var SVG_UID = 0;
  function uid(p) { return p + (++SVG_UID); }

  // 竖着的球场：位置选择的底图
  function pitchSvg() {
    var g = uid("pg");
    var stripes = "";
    for (var i = 0; i < 8; i++) {
      if (i % 2 === 0) continue;
      stripes += '<rect x="0" y="' + (i * 52) + '" width="300" height="52" fill="#fff" fill-opacity=".055"/>';
    }
    return '<svg viewBox="0 0 300 415" preserveAspectRatio="none" aria-hidden="true">' +
      '<defs><linearGradient id="' + g + '" x1="0" y1="0" x2=".4" y2="1">' +
        '<stop offset="0" stop-color="#15563e"/>' +
        '<stop offset=".5" stop-color="#104330"/>' +
        '<stop offset="1" stop-color="#0b3224"/></linearGradient></defs>' +
      '<rect width="300" height="415" fill="url(#' + g + ')"/>' + stripes +
      '<g fill="none" stroke="#eafff6" stroke-opacity=".45" stroke-width="2">' +
        '<rect x="10" y="10" width="280" height="395" rx="2"/>' +
        '<line x1="10" y1="207" x2="290" y2="207"/>' +
        '<circle cx="150" cy="207" r="42"/>' +
        '<rect x="72" y="10" width="156" height="58"/>' +
        '<rect x="112" y="10" width="76" height="24"/>' +
        '<rect x="72" y="347" width="156" height="58"/>' +
        '<rect x="112" y="381" width="76" height="24"/>' +
      '</g>' +
      '<circle cx="150" cy="207" r="3.5" fill="#eafff6" fill-opacity=".6"/>' +
      '<circle cx="150" cy="52" r="3" fill="#eafff6" fill-opacity=".45"/>' +
      '<circle cx="150" cy="363" r="3" fill="#eafff6" fill-opacity=".45"/>' +
      '</svg>';
  }

  // 位置在球场上的坐标（百分比），按 4-2-3-1 摆开，进攻方向朝上
  var POS_XY = {
    ST:  [50, 9],  LW: [15, 15], RW: [85, 15],
    CAM: [50, 27], LM: [11, 40], CM: [50, 44], RM: [89, 40],
    CDM: [50, 60], LB: [14, 71], RB: [86, 71], CB: [50, 78],
    GK:  [50, 93]
  };

  // 首页那块图：横版球场。之前直接复用竖版 pitchSvg()，被 4:3 的容器拉扁了
  function heroArt() {
    var g = uid("hg"), l = uid("hl");
    var stripes = "";
    for (var i = 0; i < 8; i++) {
      if (i % 2 === 0) continue;
      stripes += '<rect x="' + (i * 50) + '" y="0" width="50" height="300" fill="#fff" fill-opacity=".05"/>';
    }
    return '<svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
      '<defs><linearGradient id="' + g + '" x1="0" y1="0" x2=".5" y2="1">' +
        '<stop offset="0" stop-color="#15563e"/><stop offset=".55" stop-color="#0e3b2b"/>' +
        '<stop offset="1" stop-color="#08251b"/></linearGradient>' +
        '<radialGradient id="' + l + '" cx=".5" cy=".42" r=".62">' +
        '<stop offset="0" stop-color="#34d399" stop-opacity=".2"/>' +
        '<stop offset="1" stop-color="#34d399" stop-opacity="0"/></radialGradient></defs>' +
      '<rect width="400" height="300" fill="url(#' + g + ')"/>' + stripes +
      '<rect width="400" height="300" fill="url(#' + l + ')"/>' +
      '<g fill="none" stroke="#eafff6" stroke-opacity=".3" stroke-width="2">' +
        '<rect x="26" y="26" width="348" height="248" rx="2"/>' +
        '<line x1="200" y1="26" x2="200" y2="274"/>' +
        '<circle cx="200" cy="150" r="46"/>' +
        '<rect x="26" y="92" width="52" height="116"/>' +
        '<rect x="322" y="92" width="52" height="116"/>' +
        '<rect x="26" y="126" width="18" height="48"/>' +
        '<rect x="356" y="126" width="18" height="48"/>' +
      '</g>' +
      '<circle cx="200" cy="150" r="5" fill="#eafff6" fill-opacity=".8"/>' +
      '</svg>';
  }

  /* ==================== 渲染：身份三步 ==================== */

  var IDENT_STEP = 0;
  var STEPS = [
    { title: "起点", sub: "决定你起步时的球技、家底，以及家里认识多少人" },
    { title: "站位", sub: "十一人里，你站哪一块草皮" },
    { title: "穿什么号", sub: "背几号、用哪只脚，名字只图好认" },
    { title: "想去哪家", sub: "十二岁那步能直接进它的梯队；往后只要够得着，报价单上总会有它" }
  ];

  /* 心仪球队那一步，当前摊开的是哪个联赛。null = 玩家还没点过联赛标签，
     这时候摊开的是「已经选中的那支队所在的联赛」，没选就是中超 ——
     这一步大多数人是来找自己主队的，而绝大多数人的主队在国内那两级里。

     不在读存档时顺手把它设成上次那支队的联赛：那样只覆盖「从首页进来」
     这一条路径，玩家中途回前一步再进来就又回中超了。让它在渲染那一刻现算，
     只有一处逻辑。 */
  var DREAM_LG = null;

  /* —— 以下三个函数由 toy/build.js 注入 —— */
  // 宽到能并排才合并。900 是球场(约 420)+表单(约 340)+间距的下限
  function identWide() {
    return !!(window.matchMedia && window.matchMedia("(min-width: 900px)").matches);
  }
  function identPitchHtml() {
    var cur = posById(IDENTITY.pos);
    return '<div class="pitch">' + pitchSvg() + D.POSITIONS.map(function (p) {
      var xy = POS_XY[p.id] || [50, 50];
      return '<button class="pos-btn' + (IDENTITY.pos === p.id ? " selected" : "") +
        '" data-pos="' + p.id + '" style="left:' + xy[0] + '%;top:' + xy[1] + '%">' +
        p.id + '</button>';
    }).join("") + '</div>' +
    '<p class="pitch-hint">已选 <b>' + esc(cur.name) + '（' + cur.id + '）</b></p>';
  }
  function identFormHtml() {
    var o = IDENTITY.origin;
    /* 背号只做展示，不影响任何数值。Lamps 的硬性规范禁止任何形式的
       自由输入，原来的 number 输入框同样算可编辑区域，所以这里改成
       一组预设号码按钮 —— 选择用按钮完成，玩家没有任何可输入的控件。
       存档里可能还留着旧号码（不在预设里），把它补成一个选中项，
       老存档读进来时不会出现「一个都没选中」的空白。 */
    var nums = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 99];
    if (nums.indexOf(IDENTITY.number) < 0) nums.push(IDENTITY.number);
    return '<div class="jersey-wrap">' +
        jerseyHtml(o, IDENTITY.name || "球员", IDENTITY.number) + '</div>' +
      '<div class="form-row">' +
                  SHAPER_PLATFORM.profileHtml(IDENTITY.name) +
      '</div>' +
      '<div class="num-wrap"><span class="field-label">号码</span>' +
        '<div class="num-pick" id="num-pick">' + nums.map(function (n) {
          return '<button class="seg num-btn' + (IDENTITY.number === n ? " selected" : "") +
            '" data-num="' + n + '">' + n + '</button>';
        }).join("") + '</div></div>' +
      '<div style="margin-top:1.1rem"><span class="field-label">惯用脚</span>' +
        '<div class="segmented" id="foot-seg">' +
          '<button class="seg' + (IDENTITY.foot === "left" ? " selected" : "") +
            '" data-foot="left">左脚</button>' +
          '<button class="seg' + (IDENTITY.foot === "right" ? " selected" : "") +
            '" data-foot="right">右脚</button>' +
        '</div></div>';
  }

  function setSafeMarkup(target, markup) { SHAPER_SET_HTML(target, markup); }

  function renderStep() {
    if (!IDENTITY.name) IDENTITY.name = "新秀";
    var st = STEPS[IDENT_STEP];
    var merged = identWide();
    // 并屏之后这一步同时是「位置」和「身份」，标题得两个都说
    $("step-title").textContent = (merged && IDENT_STEP === 1) ? "站位与号码" : st.title;
    $("step-sub").textContent = (merged && IDENT_STEP === 1)
      ? "站场上哪个位置；名字和号码只图好看，不影响数值"
      : st.sub;
    // 合并后一共三步，进度条按三步走，否则第 3 步会显示成 4/4
    var total = merged ? STEPS.length - 1 : STEPS.length;
    var at = (merged && IDENT_STEP > 1) ? IDENT_STEP : IDENT_STEP + 1;
    $("step-progress").style.width = (Math.min(at, total) / total * 100) + "%";

    var html = "";
    if (IDENT_STEP === 0) {
      html = '<div class="panel"><div class="pick-list">' + ORIGINS.map(function (o) {
        return '<button class="pick' + (IDENTITY.origin.id === o.id ? " selected" : "") +
          '" data-origin="' + o.id + '">' +
          miniJersey(o) +
          '<span class="pick-main"><span class="pick-name">' + esc(o.name) + '</span>' +
          '<span class="pick-desc">' + esc(o.desc) + '</span></span></button>';
      }).join("") + '</div></div>';
    } else if (IDENT_STEP === 1) {
      // 宽屏：左边身份、右边球场，一屏做完两件事
      html = identWide()
        ? '<div class="ident-split">' +
            '<div class="ident-side">' + identFormHtml() + '</div>' +
            '<div class="ident-main">' + identPitchHtml() + '</div>' +
          '</div>'
        : identPitchHtml();
    } else if (IDENT_STEP === 3) {
      /* 心仪球队。一百二十多支队摆一屏是读不完的，所以先选联赛再选队 ——
         联赛条横着滚，下面那一格换成那个联赛的队。

         「看缘分」排在最前面而且是默认：不选是这一步的正常答案，
         别让人以为必须挑一个才能开局。 */
      var dt = IDENTITY.dreamId ? teamById(IDENTITY.dreamId) : null;
      var dlg = dt ? SIM.leagueOfTeam(dt) : null;
      var openLg = DREAM_LG || (dt ? dt.league : "csl");
      html = '<button class="dream-none' + (dt ? "" : " selected") + '" data-dream="">' +
          '<span class="dream-none-t">看缘分</span>' +
          '<span class="dream-none-d">' +
            (dt
              ? "目前选的是 " + esc(dt.name) + "（" + esc(dlg ? dlg.name : "") + "）" +
                // 海外青训要花钱这件事得说在前面，不能让人选完才发现家底成了负数
                (dlg && !dlg.cn ? " · 12 岁送出去要掏 " + D.YOUTH_ABROAD_FEE + " 万，家底不够就得借钱" : "")
              : "不定目标，报价单还是看运气") +
          '</span></button>' +
        '<div class="lg-tabs">' + D.LEAGUES.map(function (l) {
          return '<button class="lg-tab' + (openLg === l.id ? " selected" : "") +
            '" data-dreamlg="' + l.id + '">' + esc(l.name) + '</button>';
        }).join("") + '</div>' +
        '<div class="dream-grid">' + D.TEAMS.filter(function (t) {
          return t.league === openLg;
        }).map(function (t) {
          return '<button class="dream-team' +
            (IDENTITY.dreamId === t.id ? " selected" : "") +
            '" data-dream="' + t.id + '">' + crestSvg(t) +
            '<span>' + esc(t.name) + '</span></button>';
        }).join("") + '</div>';
    } else {
      html = identFormHtml();
    }
    setSafeMarkup($("step-body"), html);
    var inherited = pendingLegacy();
    if (inherited) {
      var banner = document.createElement("div"), gen = document.createElement("div"), note = document.createElement("div");
      banner.className = "legacy-banner"; gen.className = "legacy-gen"; note.className = "legacy-bits";
      gen.textContent = "第 " + inherited.gen + " 世";
      var inheritedBits = [];
      if (inherited.ovr) inheritedBits.push("球技 +" + inherited.ovr);
      if (inherited.talent) inheritedBits.push("天赋 +" + inherited.talent.toFixed(2));
      if (inherited.guanxi) inheritedBits.push("交情 +" + inherited.guanxi);
      if (inherited.money) inheritedBits.push("家底 +" + fmtMoney(inherited.money));
      note.textContent = inheritedBits.join(" · ") || "上一辈子什么也没留下";
      banner.appendChild(gen); banner.appendChild(note);
      $("step-body").prepend(banner);
    }
    $("btn-next").textContent = IDENT_STEP === STEPS.length - 1 ? "踏上生涯" : "往下走";
    $("btn-back").textContent = IDENT_STEP === 0 ? "回退" : "前一步";
    // 用户挑俱乐部时并行完成昵称审核，点击开始通常可直接命中缓存。
    if (IDENT_STEP === STEPS.length - 1 && window.LAMPS_SDK && IDENTITY.name) {
      SHAPER_PLATFORM.checkText(IDENTITY.name, false).catch(function () {});
    }
  }

  /* ==================== 小工具：事件头 + 数值动画 ==================== */

  // 没有 copero 那样的插图，emoji 就是这一屏唯一的视觉锚点，给它配一块底
  function evHead(icon, tag, title, decision) {
    return '<div class="ev-head"><span class="ev-icon">' + icon + '</span>' +
      '<div class="ev-head-main">' +
      '<div class="ev-tag' + (decision ? ' decision' : '') + '">' + esc(tag) + '</div>' +
      '<div class="ev-title">' + esc(title) + '</div></div></div>';
  }

  var PREV = null;      // 上次渲染时的数值，动画的起点

  function qs(sel) {
    var r = $("career-root");
    return r && r.querySelector ? r.querySelector(sel) : null;
  }
  function qsa(sel) {
    var r = $("career-root");
    return r && r.querySelectorAll ? r.querySelectorAll(sel) : [];
  }

  function tweenNumber(el, from, to, ms) {
    var t0 = null;
    function step(t) {
      if (t0 === null) t0 = t;
      var p = Math.min(1, (t - t0) / ms);
      p = 1 - Math.pow(1 - p, 3);                      // ease-out
      el.textContent = Math.round(from + (to - from) * p);
      if (p < 1) requestAnimationFrame(step); else el.textContent = to;
    }
    requestAnimationFrame(step);
  }

  // 球技值和三条属性不该「啪」地跳到新值。
  // 属性条的做法是：先用 transition:none 把宽度拨回旧值，跨一帧完成绘制，
  // 再在下一帧放开 transition 设成新值 —— 否则重建出来的节点一上来就是终点，
  // CSS transition 没有起点可以插值，等于没有动画。
  function animateFrom(prev) {
    if (!prev || typeof requestAnimationFrame !== "function") return;
    var badge = qs(".ovr-badge"), val = qs(".ovr-badge-v");
    var now = Math.round(S.ovr);
    if (val && badge && prev.ovr !== now) {
      tweenNumber(val, prev.ovr, now, 750);
      badge.classList.add(now > prev.ovr ? "up" : "down");
    }
    var olds = [prev.guanxi, prev.clean, prev.fame];
    var bars = qsa(".bar-f");
    var moves = [];
    for (var i = 0; i < bars.length && i < olds.length; i++) {
      var el = bars[i], target = el.style.width;
      el.style.transition = "none";
      el.style.width = clamp(olds[i], 0, 100) + "%";
      moves.push([el, target]);
    }
    // 第一帧让起始宽度实际绘制，第二帧再统一切到终点。
    // 只延后一帧时，回调仍可能赶在首次绘制之前执行，动画会直接跳到终点。
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        moves.forEach(function (move) {
          // 中途发生重绘时旧节点可能已经被替换，不再操作离线节点。
          if (!move[0].isConnected) return;
          move[0].style.transition = "";
          move[0].style.width = move[1];
        });
      });
    });
  }

  function snapshotNums() {
    return { ovr: Math.round(S.ovr), guanxi: S.guanxi, clean: S.clean, fame: S.fame };
  }

  /* 统计用的小图标。原来用 emoji（🟩⚽👟），🟩 只是个绿方块，
     跟「出场」搭不上边，而且各平台画风不一。改成内联 SVG：
     出场是一块绿茵场，进球是球，助攻是鞋。 */
  var STAT_ICON = {
    apps: '<svg class="mi" viewBox="0 0 24 24" aria-hidden="true">' +
      '<rect x="2.5" y="4.5" width="19" height="15" rx="2" fill="#1c3a28" stroke="#4ade80" stroke-width="1.6"/>' +
      '<path d="M12 4.5v15" stroke="#4ade80" stroke-width="1.4"/>' +
      '<circle cx="12" cy="12" r="3.1" fill="none" stroke="#4ade80" stroke-width="1.4"/>' +
      '<path d="M2.5 9h3v6h-3M21.5 9h-3v6h3" fill="none" stroke="#4ade80" stroke-width="1.4"/></svg>',
    goals: '<svg class="mi" viewBox="0 0 24 24" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="9" fill="#f4f6f2"/>' +
      '<path d="M12 6.6l3.4 2.5-1.3 4h-4.2l-1.3-4z" fill="#20241d"/>' +
      '<path d="M12 3v3.6M4.2 9.6l3.7 1.5M19.8 9.6l-3.7 1.5M7.4 20l2.5-3M16.6 20l-2.5-3"' +
      ' stroke="#20241d" stroke-width="1.3"/></svg>',
    ast: '<svg class="mi" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M2.5 16.2h5.6c.7 2 2.6 2.9 5 3.3 2 .4 3.4.7 3.9 1.4H2.5z" fill="#f4f6f2"/>' +
      '<path d="M2.5 12.4h4.2c.4 1.6.9 2.8 1.4 3.8H2.5z" fill="#c9d2c4"/></svg>',
    cs: '<svg class="mi" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M7 7.5c0-1.6 3-1.6 3 0v2c.6-2.2 3.6-1.6 3.4.3.8-1.7 3.5-1.1 3.3.9l-.6 5.8' +
      'c-.3 2.4-2.5 3.5-5 3.5-2.8 0-4.5-1.7-4.5-4.2z" fill="#f4f6f2"/></svg>',
    ga: '<svg class="mi" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M3 6h18v12H3z" fill="none" stroke="#e08a7a" stroke-width="1.6"/>' +
      '<path d="M7 6v12M11 6v12M15 6v12M19 6v12M3 10h18M3 14h18" stroke="#e08a7a"' +
      ' stroke-width=".9" opacity=".7"/></svg>'
  };

  /* ==================== 渲染：生涯左栏 ==================== */

  // 球技值分档配色，照截图：50 出头是暗铜，60+ 转橙，70+ 银，80+ 金，88+ 白金。
  // 一眼扫过时间线就能看出哪几年是巅峰。
  function ovrTier(v) {
    return v >= 88 ? "plat" : v >= 78 ? "gold" : v >= 68 ? "silver"
         : v >= 58 ? "bronze" : "base";
  }

  function bar(label, val, color) {
    return '<div class="bar"><span class="bar-l">' + label + '</span>' +
      '<div class="bar-t"><div class="bar-f" style="width:' + clamp(val, 0, 100) +
      '%;background:' + color + '"></div></div>' +
      '<span class="bar-v">' + Math.round(val) + '</span></div>';
  }

  function leftColumn() {
    var t = curTeam(), lg = curLeague(), p = posById(S.pos), g = p.group;
    // 徽章 + 身份 + 三格总数据装进同一张卡，照总结卡那张的读法：
    // 一眼看完「我是谁、值多少、踢出过什么」，手机上这一块只占一屏的六分之一
    var html = '<div class="player-card"><div class="shaper-career-profile">' + SHAPER_PLATFORM.profileHtml(S.name) + '</div><div class="hero-row">' +
      '<div class="ovr-badge ' + ovrTier(S.ovr) + '"><div class="ovr-badge-l">OVR</div>' +
      '<div class="ovr-badge-v">' + Math.round(S.ovr) + '</div></div>' +
      '<div class="club-bar"><div class="club-bar-main">' +
        '<div class="tag-row"><span class="tag">' + esc(originById(S.originId).name) + '</span>' +
        '<span class="tag blue">#' + S.number + ' ' + p.id + '</span></div>' +
        // 自己起的名字以前只出现在球衣背面和结算页，玩到一半根本想不起来自己叫什么
        '' +
        '<div class="club-line">' + (t ? crestSvg(t) : '') +
        '<span class="club-name-big">' + esc(t ? t.name : "自由身") + '</span>' +
        // 租借期间要说清人是谁的 —— 不写的话年表上凭空换了支队，看着像转会
        (S.loanFrom && teamById(S.loanFrom)
          ? '<span class="loan-tag">租借自 ' + esc(teamById(S.loanFrom).name) + '</span>' : '') +
        '</div>' +
      '</div><div class="club-right">' +
        '<div class="cr-l">年龄</div><div class="cr-v">' + S.age + '</div>' +
        // 青训期不报身价：一个十二岁的孩子挂着「3 万欧」很出戏，
        // 那几年真正要看的是还在哪家青训营
        '<div class="cr-l" style="margin-top:.25rem">' +
          (S.phase === "youth" ? "梯队" : "身价") + '</div>' +
        '<div class="cr-v' + (S.phase === "youth" ? ' sm' : '') + '">' +
          (S.phase === "youth" ? esc(youthPathName() || "未定")
                               : fmtValue(valueOf(S.ovr, S.age))) + '</div>' +
      '</div></div></div>';

    var cells = g === "gk"
      ? [[STAT_ICON.apps + "出场", S.totals.apps], [STAT_ICON.cs + "零封", S.totals.cs],
         [STAT_ICON.ga + "失球", S.totals.ga]]
      : [[STAT_ICON.apps + "出场", S.totals.apps], [STAT_ICON.goals + "进球", S.totals.goals],
         [STAT_ICON.ast + "助攻", S.totals.assists]];
    html += '<div class="stat-row">' + cells.map(function (c) {
      return '<div class="stat-cell"><div class="stat-l">' + c[0] +
        '</div><div class="stat-v">' + c[1] + '</div></div>';
    }).join("") + '</div></div>';

    /* 队内位置。以前它只在赛季战报里一闪而过，可它恰恰是这游戏里最要紧的
       那个数 —— 出场、进球、工资、下一份报价全从它派生。用户直接提了这一条。
       合同剩几期放在旁边：这两件事凑一起才说得清「现在是什么处境」。
       没有球队的时候整块不出现（自由身谈不上队内位置）。 */
    if (t) {
      var rl = D.ROLES[S.role];
      html += '<div class="status-row">' +
        '<div class="st-cell"><span class="st-l">队内位置</span>' +
        '<span class="st-v role-' + S.role + '" title="这一档一个赛季大约 ' +
          rl.apps[0] + '-' + rl.apps[1] + ' 场">' + esc(rl.name) + '</span></div>' +
        '<div class="st-cell"><span class="st-l">合约</span>' +
        '<span class="st-v">' + (S.contractLeft > 0 ? "还有 " + S.contractLeft + " 期" : "这一期到期") +
        '</span></div></div>';
    }

    // 只有 0-100 的量才做成条。身家是金额，塞进条里会显示成「身家 0」，
    // 一眼看过去像是没钱，其实只是归一化后的刻度值。单独一行写金额。
    html += '<div class="meters"><div class="bars">' +
      bar("交情", S.guanxi, "hsl(var(--info))") +
      bar("名声", S.clean, "hsl(var(--accent))") +
      bar("声望", S.fame, "hsl(var(--warning))") + '</div>' +
      '<div class="money-row"><span>' + (S.money < 0 ? "家里欠的账" : "手里的钱") +
      '</span><b' + (S.money < 0 ? ' class="neg"' : '') + '>' + fmtMoney(S.money) + '</b></div></div>';

    /* 养着的班底。放在钱那一行下面 —— 它就是这笔钱花到哪儿去了的答案。
       一个人都没请的时候整块不出现，别给新玩家一个空壳。 */
    var staff = SIM.STAFF.filter(function (x) { return S.staff && S.staff[x.id]; });
    if (staff.length) {
      html += '<div class="staff-row"><div class="staff-row-l">班底' +
        '<b>' + fmtMoney(SIM.staffFee()) + ' / 每季</b></div>' +
        '<div class="staff-chips">' + staff.map(function (x) {
          return '<span class="chip" title="' + esc(x.desc) + '">' + esc(x.name) + '</span>';
        }).join("") + '</div></div>';
    }

    // 奖杯柜空着的时候手机上整块不占位（.trophy-block.empty 在窄屏 display:none）——
    // 一屏就那么高，「奖杯柜空着」这句话不值一行
    var shelf = trophyShelf();
    html += '<div class="trophy-block' + (shelf ? '' : ' empty') + '">' + (shelf
      ? '<div class="shelf">' + shelf + '</div>'
      : '<div class="empty-case"><div class="empty-case-icon">🏆</div>' +
        '<div class="empty-case-t">奖杯柜空着</div></div>') + '</div>';

    /* 「从头来过」：这一局不要了，回身份流程重新选出身、位置、名字，换一颗新种子。
       放在身份卡下面 —— 手机上竖着排是「身份卡 → 这里 → 时间线 → 抉择」，
       正好在页面中间，够得着但也不在拇指的常规落点上；点了要确认一次，
       误触把二十个赛季清了没法找回来（存档只有一份，开新局就覆盖）。 */
    html += '<div class="restart-row">' +
      '<button class="btn btn-primary" data-act="restart"' +
        (shaperVideoBusy() ? ' disabled' : '') + '>看视频重开一局</button>' +
      '<span>重挑出身，从头开一局</span></div>';

    return html;
  }

  /* ==================== 渲染：右栏年龄时间线 ====================
     照截图的读法：一期一行，OVR 是当期结束时的球技，出场/进球/助攻是生涯累计。
     未来的年龄留成灰色空行，让人一眼看见还剩多少年。 */

  // 一期一行。出场/进球/助攻是「这一期之内」的数，不是生涯累计 ——
  // 累计的话每行都在往上滚，看不出哪几年踢得多。生涯总数在左上角单独给。
  //
  // 换队要断行。一行聚合的是 n 个赛季，但队名只取最后一个赛季那支 ——
  // 于是「上半期在英超队夺冠、下半期转会去了英冠」会被压成一行
  // 「利兹联 · 英超冠军」，读起来就是英冠球队拿了英超冠军。
  // 荣誉是挂在具体某一年某一支队上的，一行就不能横跨两支队。
  /* 一行里同一座奖杯出现几次，就写成「欧冠冠军 ×2」，不是排成两枚一样的徽章。
     一行盖着两三个赛季（见 timelineRows 的 flush），连着两年夺冠是常有的事，
     排成两枚看着像同一年拿了两次 —— 用户报的就是这个。
     顺序按第一次出现，不排序：年表读的是先后，不是名次。 */
  function tallyTrophies(list) {
    var order = [], n = {}, i;
    for (i = 0; i < list.length; i++) {
      if (n[list[i]] == null) { n[list[i]] = 0; order.push(list[i]); }
      n[list[i]]++;
    }
    return order.map(function (x) { return n[x] > 1 ? x + " ×" + n[x] : x; });
  }

  function timelineRows() {
    var n = MODES[S.mode].seasons;
    var rows = [], acc = null, prev = null, span = 0;
    function flush() {
      if (!acc || !prev) return;
      acc.age = prev.age; acc.teamName = prev.teamName; acc.color = prev.color;
      acc.ovr = prev.ovrEnd; acc.teamId = prev.teamId;
      /* 这一行盖住的是哪几年。一行聚合 n 个赛季（普通两季、极速三季），
         而年龄格里只印最后那一年 —— 用户报的「有一年两次欧冠冠军」就是
         这么看出来的：两个赛季的荣誉并进一行，年龄却只有一个数，
         读起来就成了同一年拿了两次。有跨度就把跨度印出来。 */
      acc.ageFrom = acc.ageFrom == null ? prev.age : acc.ageFrom;
      rows.push(acc);
      acc = null; span = 0;
    }
    S.seasons.forEach(function (r, i) {
      if (acc && prev && r.teamId !== prev.teamId) flush();     // 换队了，先把上一段收掉
      if (!acc) acc = { apps: 0, goals: 0, assists: 0, cs: 0, ga: 0,
        caps: 0, natGoals: 0, natAssists: 0, natCs: 0, ageFrom: r.age,
        trophies: [], notes: [], nats: [], moves: [] };
      acc.apps += r.apps; acc.goals += r.goals;
      acc.assists += r.assists; acc.cs += r.cs; acc.ga += r.ga;
      // 国家队那几场：老存档里这四个字段都没有，一律垫底成 0
      acc.caps += r.caps || 0; acc.natGoals += r.natGoals || 0;
      acc.natAssists += r.natAssists || 0; acc.natCs += r.natCs || 0;
      if (r.trophies.length) acc.trophies = acc.trophies.concat(r.trophies);
      if (r.note) acc.notes.push(r.note);
      if (r.nat) acc.nats.push(r.nat);
      if (r.move) acc.moves.push(r.move);        // 球队升上去/掉下去，这一行得看得见
      prev = r; span++;
      if (span >= n || i === S.seasons.length - 1) flush();
    });
    return rows;
  }

  // 当前在哪家青训营。没选之前是空的
  function youthPathName() {
    var t = teamById(S.youthTeamId);
    return t ? SIM.academyName(t) : "";
  }

  function tlRow(cls, ageHtml, clubHtml, ovrHtml, a, b, c) {
    return '<div class="tl-row tl-cols ' + cls + '">' + ageHtml + clubHtml + ovrHtml +
      '<span class="tl-n r">' + a + '</span>' +
      '<span class="tl-n r">' + b + '</span>' +
      '<span class="tl-n r hide-xs">' + c + '</span></div>';
  }

  // final=true 用在结算页：人已经退役了，不再画「当前」这一行和后面的空年份
  function rightColumn(final) {
    var g = posById(S.pos).group;
    var head = '<div class="tl-head tl-cols"><span>年龄</span><span>俱乐部</span>' +
      '<span class="r">球技</span><span class="r">' + STAT_ICON.apps + '</span>' +
      '<span class="r">' + (g === "gk" ? STAT_ICON.cs : STAT_ICON.goals) + '</span>' +
      '<span class="r hide-xs">' + (g === "gk" ? STAT_ICON.ga : STAT_ICON.ast) + '</span></div>';

    // 行都装进 .tl-scroll：手机上这一块限高、内部滚动，表头和国家队那行不跟着走。
    // 不限高的话「长模式」有二十五行，光时间线就顶掉一屏半，抉择被推到屏幕外面去。
    var html = '<div class="timeline">' + head + '<div class="tl-scroll">';

    /* 青训那四年（12-15 岁）。它们不在 S.seasons 里 —— 那张表存的是
       职业赛季，青训期没有出场也没有球队。单独一段淡色的行摆在最前面，
       「俱乐部」那一栏写走的是哪条路子，被刷掉的那一年标红。 */
    (S.youthLog || []).forEach(function (y) {
      var yt = teamById(y.teamId);
      html += tlRow("done youth",
        '<span class="age-chip">' + y.age + '</span>',
        '<span class="tl-club">' + (yt ? crestSvg(yt) : '') +
          '<span class="tl-club-name">' +
          (yt ? esc(SIM.academyName(yt)) : "梯队") + '</span>' +
          (y.cut ? '<span class="tl-badges"><span class="mini-badge bad">被淘汰</span></span>' : '') +
          '</span>',
        '<span class="r"><span class="ovr-pill ' + ovrTier(y.ovr) + '">' + y.ovr + '</span></span>',
        "", "", "");
    });

    timelineRows().forEach(function (r) {
      /* 国家队这一格原来只在拿了大赛名次的年份才出现（r.nats），平常年份
         哪怕打了六场也是一片空白 —— 用户的话是「我都没感觉到自己被征召」。
         现在只要这几年有过征召就写一条，进球助攻跟着写在同一条里。
         国旗 emoji 在 Win10 上是两个字母的方框（系统根本不合成旗帜），
         所以这里写「国家队」三个字，不用图形。 */
      var natLine = "";
      if (r.caps) {
        natLine = "国家队 " + r.caps + " 场";
        if (g === "gk") { if (r.natCs) natLine += " · " + r.natCs + " 零封"; }
        else {
          if (r.natGoals) natLine += " · " + r.natGoals + " 球";
          if (r.natAssists) natLine += " · " + r.natAssists + " 助";
        }
      }
      var badges = (natLine ? ['<span class="mini-badge nat">' + esc(natLine) + '</span>'] : [])
        .concat(r.notes.map(function (x) {
        return '<span class="mini-badge bad">' + esc(x) + '</span>';
      })).concat((r.nats || []).map(function (x) {
        // 国家队的大赛战绩：不是荣誉也不是伤病，单独一种颜色
        return '<span class="mini-badge nat">' + esc(x) + '</span>';
      })).concat((r.moves || []).map(function (x) {
        // 升降级既不是荣誉也不是伤病：升上去是好事，掉下去不是，两种颜色
        return '<span class="mini-badge ' + (x.indexOf("升") === 0 ? "up" : "bad") +
          '">' + esc(x) + '</span>';
      })).concat(tallyTrophies(r.trophies).map(function (x) {
        return '<span class="mini-badge">' + esc(x) + '</span>';
      })).join("");
      html += tlRow("done",
        '<span class="age-chip' + (r.ageFrom < r.age ? " span" : "") + '"' +
          (r.color ? ' style="background:' + r.color + ';color:#fff"' : '') + '>' +
          (r.ageFrom < r.age ? r.ageFrom + "–" + r.age : r.age) + '</span>',
        '<span class="tl-club">' + crestSvg(teamById(r.teamId)) +
          '<span class="tl-club-name">' + esc(r.teamName) + '</span>' +
          (badges ? '<span class="tl-badges">' + badges + '</span>' : '') + '</span>',
        '<span class="r"><span class="ovr-pill ' + ovrTier(r.ovr) + '">' + r.ovr + '</span></span>',
        r.apps, g === "gk" ? r.cs : r.goals, g === "gk" ? r.ga : r.assists);
    });

    /* 当前这一行。原来卡着 S.age <= 40 —— 取消退役年龄之后，
       41 岁往上还在踢的人这一行会凭空消失。改成只看有没有退役。 */
    if (!final) {
      var t = curTeam();
      var deciding = S.pending && (S.pending.type === "academy" ||
        S.pending.type === "transfer" || S.pending.type === "retire_forced");
      var picking = S.pending && S.pending.type === "youth_path";
      html += tlRow("now",
        '<span class="age-chip">' + S.age + '</span>',
        '<span class="tl-club">' + (t && !deciding ? crestSvg(t) : '') +
          '<span class="tl-club-name">' +
          (picking ? "挑梯队…" : deciding ? "挑俱乐部…"
            : S.phase === "youth" ? (youthPathName() || "梯队")
            : esc(t ? t.name : "自由身")) + '</span></span>',
        '<span class="r"><span class="ovr-pill ' + ovrTier(S.ovr) + '">' +
          Math.round(S.ovr) + '</span></span>',
        "", "", "");
    }

    /* 走到这儿就完了：没走到的年份不占位，底下也不再挂国家队那一行。
       以前是一年一行的灰空行（16、18、20…40 一路排下去），后来收成一行「往后还有 N 年」+
       刻度条 —— 还是多余的。时间线就是履历，写到今天为止；国家队出场数在结算页有。 */
    return html + '</div></div>';
  }

  function trophyShelf() {
    var html = "", c = {}, a = {};
    S.trophies.forEach(function (t) { c[t.name] = (c[t.name] || 0) + 1; });
    S.awards.forEach(function (x) { a[x.name] = (a[x.name] || 0) + 1; });
    Object.keys(c).forEach(function (k) {
      html += '<span class="chip">🏆 ' + esc(k) + (c[k] > 1 ? " ×" + c[k] : "") + '</span>';
    });
    Object.keys(a).forEach(function (k) {
      html += '<span class="chip award">🥇 ' + esc(k) + (a[k] > 1 ? " ×" + a[k] : "") + '</span>';
    });
    return html;
  }

  /* ==================== 渲染：事件 / 抉择（生涯页左下）==================== */

  /* 选项做成卡片，两列铺开 —— copero 那边每个选项是一张带队徽的卡，
     比一行行的列表更有分量，也让「抉择」这一步在整屏里立得住。 */
  /* 通用选项卡。team 传了就把队徽画上 —— 「留在曼城」跟旁边三张报价卡
     是同一个抉择里的同一类选择，只有它没徽章的话，一眼扫过去像是另一种东西
     （用户：「留队的话也把队标显示出来」）。 */
  function optHtml(key, label, hint, team) {
    return '<button class="opt" data-opt="' + key + '">' +
      '<span class="opt-label">' + esc(label) + '</span>' +
      (team ? crestSvg(team) : '') +
      (hint ? '<span class="opt-hint">' + esc(hint) + '</span>' : '') + '</button>';
  }

  /* 选项数量写进 data-n，让样式表自己决定几列：三个就三个并排（青训、转会的三家报价
     本来就是「三选一」，二加一那样摆会让第三张卡看着像另一档的东西），
     两个或四个走两列，一个占满整行。 */
  function optsWrap(items, cls) {
    if (!items.length) return "";
    return '<div class="opts' + (cls ? " " + cls : "") + '" data-n="' + items.length + '">' +
      items.join("") + '</div>';
  }

  /* 选项的摆放顺序打乱一次。事件表里第 0 个选项往往是「稳的那个」，不打乱的话
     左边永远是稳的、右边永远是冒险的 —— 玩几局之后人就不看字了，直接按位置点。
     打乱只动显示：按钮上的 data-opt 还是事件表里的原始序号，所以选择序列、
     种子复现、服务端重放都不受影响（这里用的也是 Math.random，不碰引擎的 RNG）。
     顺序按「同一次抉择」缓存住：抽签那一下会重绘整栏，重绘时重新洗一次的话
     选项会在眼前跳一下。 */
  var OPT_ORD = { key: "", ord: null };

  function optOrder(n, key) {
    if (OPT_ORD.key !== key || !OPT_ORD.ord || OPT_ORD.ord.length !== n) {
      var a = [], i;
      for (i = 0; i < n; i++) a.push(i);
      for (i = n - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1)), t = a[i];
        a[i] = a[j]; a[j] = t;
      }
      OPT_ORD = { key: key, ord: a };
    }
    return OPT_ORD.ord;
  }

  // items 是按原始序号排好的 HTML 数组，这里只重排它
  function shuffledOpts(items, key) {
    return optOrder(items.length, key).map(function (i) { return items[i]; });
  }

  /* ==================== 抽签动画 ====================
     有概率的选项以前是点完直接甩结果，那一掷玩家完全看不见。
     现在把它演出来：两边各自标着概率，高亮在中间来回跳，越跳越慢，
     最后停在真正掷出来的那一边，然后才揭结果。
     落点不是这里算的 —— events.js 的 hit() 早就掷完了，这里只负责把它演完，
     所以同一个种子的生涯，走向和以前一模一样。 */

  var HINT_ODDS = /^\s*(\d+)\s*%\s*([^\/]+?)\s*\/\s*(\d+)\s*%\s*(.+?)\s*$/;

  // 两边的说法：优先从 hint 的「60% A / 40% B」里拆，其次用 odds 字段，都没有才垫底
  function rollSides(opt, roll) {
    var m = String(opt.hint || "").match(HINT_ODDS);
    if (m) return { p: roll.p, a: m[2], b: m[4] };
    if (opt.odds && opt.odds.length === 2) return { p: roll.p, a: opt.odds[0], b: opt.odds[1] };
    return { p: roll.p, a: "谈成了", b: "没谈成" };
  }

  function rouletteHtml(r) {
    var pa = Math.round(r.p * 100);
    function slot(side, pct, lab) {
      var cls = "slot";
      // 落定以后赢的那边亮着，输的那边压暗，结果文案就长在下面
      if (!r.spinning) cls += ((side === "a") === !!r.ok ? " win" : " lose");
      return '<div class="' + cls + '" data-side="' + side + '">' +
        '<span class="slot-pct">' + pct + '%</span>' +
        '<span class="slot-lab">' + esc(lab) + '</span></div>';
    }
    return '<div class="roulette" data-state="' + (r.spinning ? "spin" : "done") + '">' +
      slot("a", pa, r.a) +
      '<span class="roulette-vs">' + (r.spinning ? "正在抽签" : "尘埃落定") + '</span>' +
      slot("b", 100 - pa, r.b) + '</div>';
  }

  function reducedMotion() {
    return typeof matchMedia === "function" &&
      matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  var ROLLING = false;       // 抽签期间锁住点击，别让人连点两次把事件结算两遍

  function spinRoulette(done) {
    var box = qs(".roulette");
    if (!box || !box.querySelectorAll) return done();
    var slots = box.querySelectorAll(".slot");
    if (slots.length < 2) return done();
    var win = S.pending.roll.ok ? 0 : 1;
    var n = 13;
    // 第 i 跳亮的是 i%2 那一边，所以末跳的奇偶必须和赢家对上，对不上就多跳一次
    if ((n - 1) % 2 !== win) n++;
    var i = 0;
    (function step() {
      slots[0].classList.toggle("on", i % 2 === 0);
      slots[1].classList.toggle("on", i % 2 === 1);
      if (i >= n - 1) { setTimeout(done, 520); return; }   // 停一下，让人看清落在哪边
      var t = i / (n - 1);
      i++;
      // 越跳越慢：起手 90ms，最后一跳拖到半秒，整段约 2.7 秒。
      // 太快的话眼睛跟不上，看着像闪一下就出结果，这一下的戏就没了。
      setTimeout(step, 90 + 420 * Math.pow(t, 2.2));
    })();
  }
  /* offer 为 true 时多印一行报价：年薪 + 去了大概是什么位置。
     用户说「转会的时候能不能看到哪家出了多少钱，好照着给钱多的选」——
     光有钱还不够，钱最多的那家往往也是你只能坐板凳的那家，
     所以两个数一起给，这一步才真的成了一道选择题。
     数从 SIM.offerBrief 来，跟真正发到手的工资是同一个公式。 */
  /* offer: false 不印报价；true 印「年薪 + 位置 + 这家出的钱」；"loan" 只印前两样
     —— 租借签的还是母队那份合同，没有转会费也没有签字费，
     那一行印上去只会让人以为租出去还能拿一笔。 */
  function teamOptHtml(key, t, label, lead, offer) {
    var lg = SIM.leagueOfTeam(t);
    var tier = ["保级组", "中下段", "中段", "争冠组", "强队", "顶级强队"][t.rep];
    var b = offer ? SIM.offerBrief(t.id) : null;
    return '<button class="opt' + (S.dreamId === t.id ? " dream" : "") +
      '" data-opt="' + key + '">' +
      (lead ? '<span class="opt-lead">' + esc(lead) + '</span>' : '') +
      // 心仪球队要一眼认出来 —— 保底把它送上了报价单，那就得让人看见它上来了
      (S.dreamId === t.id ? '<span class="opt-dream">心仪</span>' : '') +
      '<span class="opt-label">' + esc(label) + '</span>' +
      crestSvg(t) +
      '<span class="opt-hint">' + esc(lg.name + " · " + tier) + '</span>' +
      (b ? '<span class="opt-offer"><b>' + esc(fmtMoney(b.wage)) + '</b>/赛季' +
        '<span class="opt-role role-' + b.role + '">' + esc(b.roleName) + '</span></span>' : '') +
      (b && offer !== "loan" ? feeLine(b) : '') +
      '</button>';
  }

  /* 报价单上那一行钱：这家把你从现东家手里买走要付多少。
     一分不进你口袋 —— 但它是「人家有多想要你」最直白的那个数，
     所以跟年薪、位置分开单独一行。记欧元，跟身价同一把尺子。 */
  function feeLine(b) {
    return '<span class="opt-fee"><i>转会费</i><b>' + esc(fmtValue(b.fee)) + '</b></span>';
  }

  function eventBlock() {
    var pd = S.pending;
    if (!pd) return "";

    if (pd.type === "random") {
      var ev = null;
      for (var i = 0; i < EVENTS.length; i++) if (EVENTS[i].id === pd.eventId) ev = EVENTS[i];
      if (!ev) return "";
      var h = '<div class="event">' + evHead(ev.icon || "⚽",
          ev.cn ? "国内 · 事件" : "事件", interpolate(ev.title)) +
        '<div class="ev-desc">' + esc(interpolate(ev.desc)) + '</div>';
      if (pd.roll) h += rouletteHtml(pd.roll);          // 抽签中和已落定都留在这儿
      if (pd.result) {
        if (pd.result.kick) h += shaperKickRes(pd.result.kick);
        h += '<div class="result">' + esc(pd.result.text) + '</div>';
        if (pd.result.deltas && pd.result.deltas.length) {
          h += '<div class="deltas">' + pd.result.deltas.map(function (d) {
            return '<span class="delta ' + d.cls + '">' + esc(d.text) + '</span>';
          }).join("") + '</div>';
        }
        var resAds = shaperResultAds(pd);
        if (resAds.length) h += '<div class="shaper-low shaper-res-ads">' + resAds.join("") + '</div>';
        h += optsWrap(['<button class="btn btn-primary" data-act="continue">往下走</button>']);
      } else if (pd.kick) {
        /* 选项已经选了，等玩家停绿区。 */
        h += '<div class="sk-pick">你选了：' +
          esc(interpolate(ev.options[pd.kick.opt].label)) + '</div>' + shaperKickBlock();
      } else if (!pd.roll) {
        // hint 走 SIM.optHint：跟面板挂钩的那些选项要现算概率，而算它得有状态快照，
        // 快照是引擎那边的私事。写死 hint 的选项从这儿出来的还是原来那句话。
        h += optsWrap(shuffledOpts(ev.options.map(function (o, k) {
          return shaperKickChip(k, shaperBoostChip(ev, k,
            optHtml(k, interpolate(o.label), interpolate(SIM.optHint(ev, k)))));
        }), "ev:" + ev.id + ":" + S.choices.length));
        h += shaperBoostBar();
      }
      return h + '</div>';
    }

    if (pd.type === "report") {
      var a = pd.recs[0].age, b = pd.recs[pd.recs.length - 1].age;
      return '<div class="event">' + evHead("📋", "赛报",
          (a === b ? a + " 岁" : a + "–" + b + " 岁")) +
        '<div class="season-mini">' + pd.recs.map(function (r) {
          var stat = posById(S.pos).group === "gk"
            ? r.apps + " 场 / " + r.cs + " 零封"
            : r.apps + " 场 / " + r.goals + " 球 / " + r.assists + " 助";
          /* 战报里的国家队一行。原来只在大赛年才有（r.nat 是「亚洲杯止步八强」
             这种名次），平常被征召的年份战报上一个字都没有 —— 于是「国家队」
             对玩家来说就是结算页上一个突然冒出来的数字。 */
          var natTag = "";
          if (r.caps) {
            natTag = "国家队 " + r.caps + " 场";
            if (posById(S.pos).group === "gk") {
              if (r.natCs) natTag += " · " + r.natCs + " 零封";
            } else {
              if (r.natGoals) natTag += " · " + r.natGoals + " 球";
              if (r.natAssists) natTag += " · " + r.natAssists + " 助";
            }
          }
          var extra = (natTag ? ' <span class="mini-badge nat">' + esc(natTag) + '</span>' : '') +
            (r.note ? ' <span class="mini-badge bad">' + esc(r.note) + '</span>' : '') +
            (r.nat ? ' <span class="mini-badge nat">' + esc(r.nat) + '</span>' : '') +
            (r.move ? ' <span class="mini-badge ' + (r.move.indexOf("升") === 0 ? "up" : "bad") +
              '">' + esc(r.move) + '</span>' : '') +
            // 付不起年费，人走了 —— 这事得让玩家看见，不然下赛季数据变差会莫名其妙
            (r.staffGone ? ' <span class="mini-badge bad">' + esc(r.staffGone) + '离队</span>' : '') +
            (r.trophies.length ? ' <span class="mini-badge">' + esc(r.trophies.join(" ")) + '</span>' : '');
          /* 三栏（年龄 / 队名+徽标 / 这一年的数据）写在 .season-row 里，
             不再挂内联的 grid-template-columns —— 窄屏要把第三栏挪到第二行，
             内联样式会把媒体查询压死，只能靠 !important 顶回去。 */
          return '<div class="tl-row done tl-cols season-row">' +
            '<span class="age-chip">' + r.age + '</span>' +
            '<span class="tl-club"><span class="tl-club-name">' + esc(r.teamName) + '</span>' + extra + '</span>' +
            '<span class="tl-n">' + stat + ' · ' + r.ovrEnd + '</span></div>';
        }).join("") + '</div>' +
        (function () {
          var btns = [];
          var rehab = SIM.rehabLoss && SIM.rehabLoss();
          if (rehab && shaperAdsOn()) {
            btns.push('<button class="btn shaper-boost-btn shaper-ad-btn" data-act="rehab"' +
              (shaperLowBusy || shaperVideoBusy() ? ' disabled' : '') + '>📺 看视频 · 加速康复 能力 +' + Math.abs(rehab) + '</button>');
          }
          btns.push('<button class="btn" data-act="report-card">生成战报</button>');
          return optsWrap(btns, "opts-alt");
        })() +
        optsWrap(['<button class="btn btn-primary" data-act="continue">往下走</button>']) + '</div>';
    }

    if (pd.type === "youth_cut") return shaperYouthCut(pd);

    /* 12 岁：选一家青训营。整局的第一个抉择。
       卡片跟转会窗那几张同一个长相（队徽 + 队名 + 一句档次），
       因为选的本来就是一支真球队的梯队 —— 只是这一步看的不是钱，
       是「这家练得快不快、刷不刷人」。 */
    if (pd.type === "youth_path") {
      return '<div class="event">' + evHead("🧒", "十二岁那年", "去哪儿练", true) +
        '<div class="ev-desc">同龄人里，你算踢得不错的几个之一。' +
        '往后几年进哪家梯队，得由家里拍板 —— 好队伍出人快，淘汰也狠。</div>' +
        optsWrap(pd.offers.map(function (id, k) {
          var t = teamById(id), lg = SIM.leagueOfTeam(t);
          var away = k === pd.abroadIdx;
          return '<button class="opt youth-opt" data-opt="' + k + '">' +
            '<span class="opt-lead">' + (away ? "送出国外"
              : isHome(S.originId, id) ? "省内" : isNear(S.originId, id) ? "邻省" : "跨省") +
            '</span>' +
            crestSvg(t) +
            '<span class="opt-label">' + esc(SIM.academyName(t)) + '</span>' +
            '<span class="opt-hint">' + esc(lg.name + " · " +
              ["保级组", "中下段", "中段", "争冠组", "强队", "顶级强队"][t.rep]) + '</span>' +
            '<span class="youth-trade">' +
              ["清闲，出人慢", "踏实", "中规中矩", "练得凶", "出人快，刷人狠", "天花板高，也最挤"][t.rep] +
              (away ? ' · 家里出 ' + fmtMoney(D.YOUTH_ABROAD_FEE) : '') +
            '</span></button>';
        })) + '</div>';
    }

    /* 16 岁往后：球技够得着成年队了。这一步不是非走不可 ——
       「再在梯队练一年」是正经选项，梯队练得比在一线队坐板凳快，
       代价是明年还要再过一次选材那一关。 */
    if (pd.type === "academy") {
      var yt = pd.youthId ? teamById(pd.youthId) : null;
      var ah = '<div class="event">' + evHead("🎒", "抉择", "该往成年队走了", true) +
        '<div class="ev-desc">' + S.age + ' 岁，球技够得上成年队了。' +
        (pd.homeId ? '本队一线也松了口。' : '') +
        (pd.canStayYouth ? '也可以先不走，在梯队再待一年。' : '') + '</div>' +
        optsWrap(pd.offers.map(function (id, k) {
          return teamOptHtml(k, teamById(id), teamById(id).name,
            id === pd.homeId ? "本队一线" : "加入", true);
        }));
      if (pd.canStayYouth) {
        ah += optsWrap([optHtml("youth",
          "再在" + (yt ? esc(SIM.academyName(yt)) : "梯队") + "练一年",
          "先不签成年队。梯队出人快，可明年还得再闯一次选材")], "opts-alt");
      }
      return ah + '</div>';
    }

    if (pd.type === "transfer") {
      /* 四种局面各说各的话：被扫地出门 / 自己把话说死了 / 合同进最后一期 /
         租约刚满回到母队。四种都有「留下」这个按钮 —— 区别在留下来是什么待遇，
         那件事写在下面那张卡上（stayKind），不在这段话里。 */
      var back = pd.backFrom ? teamById(pd.backFrom) : null;
      var h2 = '<div class="event">' + evHead(
          back ? "🔙" : pd.fired ? "🚪" : pd.mustLeave ? "🧳" : "🔁",
          "抉择",
          back ? "租借到期，回到 " + back.name
               : pd.fired ? "俱乐部不打算再谈" : pd.mustLeave ? "话已经放出去了" : "转会期",
          true) +
        '<div class="ev-desc">' + (back
          ? "你回来了。这一年在外头踢的每一场，这边都记着 —— 是留是走，再谈一回。"
          : pd.fired
          ? "你的上场时间少得都写不进总结。想留也不是不成，条件不会好看。"
          : pd.mustLeave
          ? "走这话你已经放出去了。真想收回也成，只是更衣室会记着。"
          : "合约只剩最后一期。这几家来问过，也可以提前续。") + '</div>';
      // 报价的球队单独一排（三家就三个并排），「留下 / 挂靴」是另一类选择，
      // 混在同一个网格里会被当成第四第五家俱乐部
      h2 += optsWrap(pd.offers.map(function (id, k) {
        return teamOptHtml(k, teamById(id), teamById(id).name, "加入", true);
      }));
      /* 外租单独一排，摆在报价和「留下」中间。

         它跟那三份报价不是一类东西：签的还是母队那份合同，只是这一期去别处
         踢球。所以卡上写的是「租借」和「去了是什么位置」—— 选它的理由从来
         只有一个，就是在这儿踢不上。 */
      if (pd.loans && pd.loans.length) {
        h2 += '<div class="opts-note">在这儿排不上号，也能租出去踢一年</div>';
        h2 += optsWrap(pd.loans.map(function (id, k) {
          return teamOptHtml("loan" + k, teamById(id), teamById(id).name, "租借", "loan");
        }));
      }
      h2 += shaperMoreOfferBtn(pd);
      var alt = [];
      if (pd.canStay) {
        /* 留下也得能比价 —— 不写现队开多少，「留在原地」就没法跟三份报价放一起看。
           三种谈法写三句话：一切照旧 / 低位续约 / 收回那句话。位置是扣完之后的，
           所以这一行跟真正踢起来的那个身份对得上，不会「点之前主力、点完替补」。 */
        var sb = SIM.stayBrief(pd.stayKind);
        var stayLead = sb.kind === "cut" ? "只给一期，位置还得让出去"
                     : sb.kind === "backdown" ? "话收回来，更衣室记着这笔账"
                     : "续签，照旧过日子";
        alt.push(optHtml("stay", "留在 " + curTeam().name,
          stayLead + " · " + fmtMoney(sb.wage) + "/赛季 · " + sb.roleName,
          curTeam()));
      }
      if (pd.canRetire) alt.push(optHtml("retire", "退役", "到这儿为止"));
      if (!pd.offers.length && !pd.canStay) {
        h2 += '<div class="empty">一份报价都没有。</div>';
        if (!alt.length) alt.push(optHtml("retire", "退役", "只剩这一条路"));
      }
      return h2 + optsWrap(alt, "opts-alt") + '</div>';
    }

    /* 关键战：上半场的战报先摆出来，中场那三个选择摆在下面；
       选完之后下半场接着往下长，最后是比分和落账。
       整块用 .bigmatch 单独立起来 —— 一段生涯里就这么两三场球，
       不该跟普通事件长得一模一样。 */
    if (pd.type === "bigmatch") {
      var bm = '<div class="event bigmatch' + (pd.result ? (pd.result.won ? " won" : " lost") : "") + '">' +
        evHead(pd.icon || "🏆", "硬仗", pd.comp, true) +
        '<div class="bm-vs"><span class="bm-side">' + esc(pd.side) + '</span>' +
        '<span class="bm-score">' +
          (pd.result ? pd.result.score[0] + " : " + pd.result.score[1]
                     : pd.half[0] + " : " + pd.half[1]) +
        '</span><span class="bm-side">' + esc(pd.opp) + '</span></div>' +
        (pd.result && pd.result.pens
          ? '<div class="bm-pens">点球 ' + pd.result.pens[0] + " : " + pd.result.pens[1] + '</div>'
          : '<div class="bm-pens">' + (pd.result ? "全场" : shaperBigPhase(pd)) + '</div>') +
        '<div class="bm-log">' + pd.log.map(function (x) {
          return '<div class="bm-line">' + esc(x) + '</div>';
        }).join("") + '</div>';

      bm += shaperBigMid(pd);
      if (pd.result) {
        bm += '<div class="bm-log second">' + pd.result.log.map(function (x) {
          return '<div class="bm-line">' + esc(x) + '</div>';
        }).join("") + '</div>';
        bm += shaperPenRows(pd);
        if (pd.result.deltas && pd.result.deltas.length) {
          bm += '<div class="deltas">' + pd.result.deltas.map(function (d) {
            return '<span class="delta ' + d.cls + '">' + esc(d.text) + '</span>';
          }).join("") + '</div>';
        }
        bm += optsWrap((pd.result.canAgain && window.SHAPER_ADS && SHAPER_ADS.available()
          ? ['<button class="btn shaper-boost-btn shaper-ad-btn shaper-big-again" data-act="big-again"' +
              (shaperKickBusy || shaperVideoBusy() ? ' disabled' : '') + '>📺 看视频 · 再踢一次</button>'] : [])
          .concat(['<button class="btn btn-primary" data-act="continue"' + (shaperKickBusy || shaperVideoBusy() ? ' disabled' : '') + '>往下走</button>']));
      } else if (pd.kick) {
        bm += shaperKickBlock();
      } else {
        bm += optsWrap(SIM.BIG_OPTS.map(function (o) {
          return optHtml(o.key, o.label, (SIM.BIG_KICK && SHAPER_BIG_HINT[o.key]) || o.hint);
        }));
        bm += shaperBoostBar();
      }
      return bm + '</div>';
    }

    /* 班底：一次谈一个人。价目写在卡上，因为「这笔钱值不值」正是这一步要判断的事。
       「先不签」单独一排 —— 它跟三个人选不是同一类选择。 */
    if (pd.type === "staff") {
      var cur = SIM.STAFF.filter(function (x) { return S.staff && S.staff[x.id]; });
      var h3 = '<div class="event">' + evHead("🤝", "抉择", "有人想签你", true) +
        '<div class="ev-desc">经纪公司报了几个人选。都按赛季收费，签下就年年从你账上扣。</div>' +
        (cur.length
          ? '<div class="staff-cur">目前养着：' + cur.map(function (x) {
              return '<span class="chip">' + esc(x.name) + '</span>';
            }).join("") + '<b>' + fmtMoney(SIM.staffFee()) + ' / 每季</b></div>'
          : '');
      h3 += optsWrap(pd.offers.map(function (id) {
        var x = SIM.staffById(id);
        return '<button class="opt staff-opt" data-opt="' + esc(id) + '">' +
          '<span class="opt-label">' + esc(x.name) + '</span>' +
          '<span class="staff-fee">' + fmtMoney(SIM.staffPrice(x)) + ' / 每季</span>' +
          '<span class="opt-hint">' + esc(x.desc) + '</span>' +
          '<span class="staff-note">' + esc(x.note) + '</span></button>';
      }));
      h3 += optsWrap([optHtml("skip", "先不签", "钱先留着")], "opts-alt");
      return h3 + '</div>';
    }

    if (pd.type === "retire_forced") {
      return '<div class="event">' + evHead("📵", "抉择", "没人再来问了", true) +
        '<div class="ev-desc">经纪人电话半年没响。你心里也明白，到时候了。</div>' +
        shaperMoreOfferBtn(pd) +
        optsWrap([optHtml("retire", "退役", "收工了")]) + '</div>';
    }
    return "";
  }

  /* 真实奖杯图。素材是从一张白底合集里按投影切出来、抠掉白底的（见 assets/trophies）。
     按荣誉名映射：认得出的用真图，认不出的回退到下面手画的 SVG。
     国内杯赛按国别给不同的杯 —— 国王杯、德国杯、足总杯造型差别很大，
     全用同一个反而假。 */
  var TROPHY_IMG = [
    [/欧冠/,                    "ucl"],
    [/欧联/,                    "uel"],
    [/亚冠/,                    "challenge"],
    [/世界杯冠军/,              "wc"],
    [/打进世界杯/,              "wcgold"],
    [/亚洲杯/,                  "asiancup"],       // 真的那座亚洲杯
    [/亚洲足球先生/,            "afcpoy"],         // AFC 年度最佳的那座
    [/中超冠军/,                "csl"],            // 火神杯
    [/足协杯/,                  "cn-facup"],       // 中国足协杯（得排在足总杯前面）
    [/世俱杯/,                  "cwc"],
    [/金球/,                    "ballon"],
    [/金靴/,                    "boot"],
    [/金手套/,                  "glove"],
    [/最佳球员/,                "best"],
    [/国王杯/,                  "kingcup"],
    [/德国杯/,                  "dfb"],
    [/足总杯/,                  "facup"],
    [/意大利杯|法国杯|荷兰杯|葡萄牙杯|比利时杯|天皇杯|韩国杯|公开杯/, "pedestal"],
    /* 八座联赛奖杯照实物切的（源拼版在 assets-src/trophy-sheet/，工具是
       tools/cutout.py 的 trophy 模式）。这八个联赛的杯造型差得很远 ——
       德甲是一面沙拉盘、法甲是带六边形的圆盘、荷甲是一只银盘、比甲是个
       镂空的六边形足球 —— 以前全垫底成同一个 league.png，等于没画。
       名字是 sim.js 里 lg.name + "冠军" 拼的，所以拿联赛名匹配就够。
       都得排在下面 /冠军$/ 那条垫底前面。剩下的联赛（英冠、西乙、日职……）
       继续走垫底，那张通用盾牌还留着。 */
    [/^英超冠军$/,              "epl"],
    [/^西甲冠军$/,              "liga"],
    [/^德甲冠军$/,              "bund"],
    [/^意甲冠军$/,              "seri"],
    [/^法甲冠军$/,              "l1"],
    [/^荷甲冠军$/,              "ere"],
    [/^葡超冠军$/,              "pri"],
    [/^比甲冠军$/,              "jup"],
    [/冠军$/,                   "league"]     // 垫底：其余各国联赛冠军
  ];

  function trophyImg(name) {
    var t = String(name || "");
    for (var i = 0; i < TROPHY_IMG.length; i++) {
      if (TROPHY_IMG[i][0].test(t)) return SHAPER_ASSET("trophies", TROPHY_IMG[i][1]);
    }
    return null;
  }

  /* 奖杯。照真实造型画：洲际是细长的大耳朵杯（银）、世界杯是大力神（金）、
     联赛是带星的盾（金）、杯赛是矮胖双耳杯（银）、外加金球/金靴/金手套。
     银的用冷灰渐变，金的用暖黄渐变 —— 一眼能分出份量。 */
  function trophySvg(name, cls) {
    var t = String(name || "");
    var img = trophyImg(t);
    if (img) return '<img class="trophy ' + (cls || '') + '" src="' + esc(SHAPER_IMAGE(img)) +
      '" alt="' + esc(t + "奖杯") + '" loading="lazy">';
    var kind = /欧冠|亚冠|欧联/.test(t) ? "ear"
             : /世界杯冠军/.test(t) ? "wc"
             : /世俱杯/.test(t) ? "globe"
             : /金靴/.test(t) ? "boot"
             : /金手套/.test(t) ? "glove"
             : /金球/.test(t) ? "ball"
             : /打进世界杯|亚洲杯/.test(t) ? "cup"
             : /联赛|中超|中甲|英超|西甲|德甲|意甲|法甲|荷甲|葡超|日职|K联赛|沙特联|美职联|比甲|西乙|德乙|英冠/.test(t) ? "shield"
             : "cup";
    var silver = (kind === "ear" || kind === "cup" || kind === "glove");
    var gid = uid("tg"), body;

    if (kind === "ear") {
      // 大耳朵：宽口细身，两只夸张的 C 形把手，细颈接圆底座
      body = '<path d="M72,26 h56 c0,34 -10,54 -28,62 c-18,-8 -28,-28 -28,-62 z" fill="url(#' + gid + ')"/>' +
        '<path d="M72,30 C36,28 24,52 32,76 C39,96 58,100 72,92" fill="none"' +
        ' stroke="url(#' + gid + ')" stroke-width="10" stroke-linecap="round"/>' +
        '<path d="M128,30 C164,28 176,52 168,76 C161,96 142,100 128,92" fill="none"' +
        ' stroke="url(#' + gid + ')" stroke-width="10" stroke-linecap="round"/>' +
        '<rect x="94" y="88" width="12" height="24" fill="url(#' + gid + ')"/>' +
        '<ellipse cx="100" cy="118" rx="30" ry="8" fill="url(#' + gid + ')"/>' +
        '<rect x="64" y="122" width="72" height="14" rx="4" fill="#0004"/>';
    } else if (kind === "wc") {
      // 大力神：两个人形托着地球
      body = '<circle cx="100" cy="40" r="19" fill="url(#' + gid + ')"/>' +
        '<path d="M100,58 C86,58 78,72 82,90 C86,106 94,116 100,124 ' +
        'C106,116 114,106 118,90 C122,72 114,58 100,58 z" fill="url(#' + gid + ')"/>' +
        '<path d="M100,62 v60" stroke="#0003" stroke-width="3"/>' +
        '<rect x="74" y="124" width="52" height="10" rx="3" fill="url(#' + gid + ')"/>' +
        '<rect x="64" y="134" width="72" height="14" rx="4" fill="#0004"/>';
    } else if (kind === "globe") {
      body = '<circle cx="100" cy="60" r="32" fill="url(#' + gid + ')"/>' +
        '<ellipse cx="100" cy="60" rx="13" ry="32" fill="none" stroke="#0003" stroke-width="3"/>' +
        '<line x1="68" y1="60" x2="132" y2="60" stroke="#0003" stroke-width="3"/>' +
        '<rect x="94" y="92" width="12" height="22" fill="url(#' + gid + ')"/>' +
        '<ellipse cx="100" cy="118" rx="28" ry="7" fill="url(#' + gid + ')"/>' +
        '<rect x="66" y="122" width="68" height="14" rx="4" fill="#0004"/>';
    } else if (kind === "shield") {
      // 联赛：盾牌 + 中央一颗星
      body = '<path d="M100,20 L158,40 L158,84 C158,116 132,140 100,150 ' +
        'C68,140 42,116 42,84 L42,40 z" fill="url(#' + gid + ')"/>' +
        '<path d="M100,50 l11,23 25,3 -18,18 4,25 -22,-12 -22,12 4,-25 -18,-18 25,-3 z" fill="#0002"/>';
    } else if (kind === "boot") {
      body = '<path d="M54,60 h30 c4,22 20,32 44,36 c14,4 20,12 20,22 v8 H54 z" fill="url(#' + gid + ')"/>' +
        '<path d="M54,96 h94" stroke="#0002" stroke-width="4"/>' +
        '<rect x="48" y="126" width="106" height="14" rx="4" fill="#0004"/>';
    } else if (kind === "glove") {
      body = '<path d="M64,56 c0,-13 23,-13 23,0 v16 c5,-17 27,-13 25,2 c7,-13 27,-9 25,6 ' +
        'l-5,40 c-2,19 -19,28 -37,28 c-21,0 -33,-13 -33,-31 z" fill="url(#' + gid + ')"/>' +
        '<path d="M70,110 h58" stroke="#0002" stroke-width="5"/>';
    } else if (kind === "ball") {
      // 金球奖：球 + 细颈 + 方底座
      body = '<circle cx="100" cy="56" r="32" fill="url(#' + gid + ')"/>' +
        '<path d="M100,34 l13,10 -5,15 h-16 l-5,-15 z" fill="#0003"/>' +
        '<path d="M74,44 l8,14 M126,44 l-8,14 M84,80 l6,-12 M116,80 l-6,-12" stroke="#0003" stroke-width="3"/>' +
        '<rect x="92" y="88" width="16" height="20" fill="url(#' + gid + ')"/>' +
        '<path d="M70,108 h60 l8,28 h-76 z" fill="url(#' + gid + ')"/>';
    } else {
      // 常规双耳杯：矮胖，两只小把手
      body = '<path d="M70,30 h60 c0,28 -10,44 -30,50 c-20,-6 -30,-22 -30,-50 z" fill="url(#' + gid + ')"/>' +
        '<path d="M70,34 C48,32 40,48 46,62 C51,73 62,76 70,72" fill="none"' +
        ' stroke="url(#' + gid + ')" stroke-width="9" stroke-linecap="round"/>' +
        '<path d="M130,34 C152,32 160,48 154,62 C149,73 138,76 130,72" fill="none"' +
        ' stroke="url(#' + gid + ')" stroke-width="9" stroke-linecap="round"/>' +
        '<rect x="94" y="80" width="12" height="24" fill="url(#' + gid + ')"/>' +
        '<ellipse cx="100" cy="110" rx="26" ry="7" fill="url(#' + gid + ')"/>' +
        '<rect x="68" y="114" width="64" height="14" rx="4" fill="#0004"/>';
    }

    return '<svg class="trophy ' + (cls || '') + '" viewBox="0 0 200 160" aria-hidden="true">' +
      '<defs><linearGradient id="' + gid + '" x1=".1" y1="0" x2=".7" y2="1">' +
      (silver
        ? '<stop offset="0" stop-color="#ffffff"/><stop offset=".35" stop-color="#d5dee4"/>' +
          '<stop offset=".62" stop-color="#9aa8b2"/><stop offset="1" stop-color="#6d7a84"/>'
        : '<stop offset="0" stop-color="#fff3c4"/><stop offset=".35" stop-color="#f5cf62"/>' +
          '<stop offset=".62" stop-color="#dda51f"/><stop offset="1" stop-color="#9d6c0c"/>') +
      '</linearGradient></defs>' + body + '</svg>';
  }

  // 一段生涯拿到的所有荣誉（俱乐部 + 国家队 + 个人奖），去重计数
  /* 总结卡上一格只有 62px 宽，8px 的字最多摆得下六个。
     「冠军」两个字对每一座奖杯都成立，等于没写；去掉它，
     「葡萄牙杯冠军」「中国足协杯冠军」才收得进格子里。 */
  function shortHonour(name) {
    var t = String(name || "").replace(/冠军$/, "");
    return t.length > 6 ? t.slice(0, 5) + "…" : t;
  }

  function allHonours() {
    var c = {}, order = [];
    function add(n) { if (!c[n]) { c[n] = 0; order.push(n); } c[n]++; }
    S.trophies.forEach(function (t) { add(t.name); });
    S.awards.forEach(function (a) { add(a.name); });
    return order.map(function (n) { return { name: n, count: c[n] }; });
  }

  // 按效力过的俱乐部把生涯切成几段，结算页一家一张卡
  function clubSpells() {
    var map = {}, order = [];
    S.seasons.forEach(function (r) {
      if (!r.teamId) return;
      if (!map[r.teamId]) {
        map[r.teamId] = { teamId: r.teamId, name: r.teamName, color: r.color,
          apps: 0, goals: 0, assists: 0, cs: 0, ga: 0, trophies: [],
          /* 效力的「年份」。这个模拟里没有日历年，只有年龄 —— 年龄段才是
             玩家读得懂的那把尺子（「18 到 23 岁在这儿」），所以记首尾两个年龄
             和赛季数。两度效力同一家的话首尾会跨得比较开，那也是实情。 */
          from: r.age, to: r.age, seasons: 0 };
        order.push(r.teamId);
      }
      var m = map[r.teamId];
      if (r.age < m.from) m.from = r.age;
      if (r.age > m.to) m.to = r.age;
      m.seasons++;
      m.apps += r.apps; m.goals += r.goals; m.assists += r.assists;
      m.cs += r.cs; m.ga += r.ga;
      r.trophies.forEach(function (t) {
        // 国家队的荣誉归到国家队那张卡，不算俱乐部的
        if (!/世界杯|亚洲杯/.test(t)) m.trophies.push(t);
      });
    });
    return order.map(function (id) { return map[id]; });
  }

  /* ==================== 渲染：结算 ==================== */

  function endingById(id) {
    for (var i = 0; i < D.ENDINGS.length; i++) if (D.ENDINGS[i].id === id) return D.ENDINGS[i];
    return D.ENDINGS[D.ENDINGS.length - 1];
  }

  /* ==================== 球技曲线 ====================

     结算页原来只有一张「逐赛季表现」的表。每一年的球技都在里面，可是
     一段二十几年的人生长什么形状 —— 哪一年起来的、最高点落在哪儿、
     后面是断崖还是一路慢慢滑下去 —— 得一行行读出来才知道。
     这条曲线就是把那张表的「球技」一列画出来。

     数据一律取自已有字段，不新存东西：
       · 青训那几年读 S.youthLog（每年一条，12 岁起）
       · 职业期读 S.seasons 的 ovrEnd —— 赛季**末**的球技，不是赛季初的 ovr。
         画赛季初的话最高点会整整早一年，跟「哪年拿的金球」对不上。

     两段用两种笔触：青训期是虚线（那几年没有一场正式比赛，跟职业赛季
     不是一种东西），职业期是实线。底下那条色带按俱乐部分段，
     一眼看得出哪一段是在哪家踢的。

     viewBox 分宽窄两档。SVG 是等比缩放的，只写一套的话，PC 上合适的
     11px 字号到了 460 宽的手机上会被压成 6px —— 元素都在，就是读不了。 */
  function ovrPoints() {
    var pts = [];
    (S.youthLog || []).forEach(function (y) {
      var t = teamById(y.teamId);
      pts.push({ age: y.age, ovr: y.ovr, youth: true, teamId: y.teamId,
        club: t ? SIM.academyName(t) : "梯队", color: t ? t.color : null });
    });
    (S.seasons || []).forEach(function (r) {
      pts.push({ age: r.age, youth: false, teamId: r.teamId,
        ovr: Math.round(r.ovrEnd != null ? r.ovrEnd : r.ovr),
        club: r.teamName, color: r.color });
    });
    return pts;
  }

  /* 曲线上要标出来的那几个时刻。用户的话：「如果有标出第一座欧冠、
     第一座金球、第一座世界杯」。

     只标**第一座** —— 拿过五次欧冠的人在曲线上插五面旗，那条线就没法看了，
     而且「第一次」才是生涯的转折点，第五次是维持。

     rank 越小分量越重。取分量最重的几个，不是最早的几个：
     一个既拿过世界杯又拿过中超金靴的人，图上该写的是世界杯。
     后面那几档（亚洲杯、金靴、五大联赛冠军、第一次留洋、第一次进国家队）
     是给够不着三大的人留的 —— 绝大多数生涯一座欧冠都没有，
     只认三大的话这张图对九成玩家是空的。

     「第一次留洋」和「第一次进国家队」不是奖杯，是从赛季记录里推出来的，
     但它们在一段中国球员的生涯里跟拿一座杯子同样是分水岭。 */
  var CHART_MILES = [
    { re: /^世界杯冠军$/,          label: "世界杯冠军", rank: 1 },
    { re: /^金球奖$/,              label: "金球奖",     rank: 2 },
    { re: /^欧冠冠军$/,            label: "欧冠冠军",   rank: 3 },
    { re: /^亚洲杯冠军$/,          label: "亚洲杯冠军", rank: 4 },
    { re: /^亚洲足球先生$/,        label: "亚洲足球先生", rank: 5 },
    { re: /^欧洲金靴$/,            label: "欧洲金靴",   rank: 6 },
    { re: /^金手套$/,              label: "金手套",     rank: 6 },
    { re: /^(英超|西甲|意甲|德甲|法甲)冠军$/, label: "联赛冠军", rank: 7 },
    { re: /^欧联冠军$/,            label: "欧联冠军",   rank: 8 },
    { re: /^世俱杯冠军$/,          label: "世俱杯冠军", rank: 9 },
    { re: /^中超最佳球员$/,        label: "中超最佳球员", rank: 10 },
    { re: /^中超冠军$/,            label: "中超冠军",   rank: 11 },
    /* 底下这两条是垫底：绝大多数生涯一座欧冠都没有，只认三大的话
       这一行对九成玩家是空的。足协杯是全站最常见的一座（实测四成生涯有），
       各国杯赛次之 —— 有它们垫着，普通生涯的曲线上也能挂上一两枚。 */
    { re: /^足协杯冠军$/,          label: "足协杯冠军", rank: 12 },
    { re: /杯冠军$/,               label: "杯赛冠军",   rank: 13 }
  ];

  function chartMilestones() {
    var found = {};       // label -> 最早那一年
    function take(name, age) {
      for (var i = 0; i < CHART_MILES.length; i++) {
        var m = CHART_MILES[i];
        if (!m.re.test(name)) continue;
        if (!found[m.label] || age < found[m.label].age) {
          // img 走的是奖杯陈列同一张表（TROPHY_IMG），所以图上这一枚
          // 和奖杯柜里那一枚是同一张图，不会出现两种画法
          found[m.label] = { age: age, label: m.label, rank: m.rank,
                             img: trophyImg(name) };
        }
        return;
      }
    }
    (S.trophies || []).forEach(function (t) { take(t.name, t.age); });
    (S.awards || []).forEach(function (a) { take(a.name, a.age); });

    return Object.keys(found).map(function (k) { return found[k]; })
      .filter(function (m) { return !!m.img; })
      .sort(function (a, b) { return a.rank - b.rank; });
  }

  function ovrChartHtml() {
    var pts = ovrPoints();
    // 两个点才有「曲线」可言。12 岁就被劝退的那种局直接不画这一块
    if (pts.length < 2) return "";

    var narrow = window.innerWidth < 700;
    var W = narrow ? 380 : 900;
    var padL = narrow ? 24 : 32, padR = narrow ? 10 : 16;
    var padB = narrow ? 34 : 40;
    var iconS = narrow ? 26 : 32;

    /* 里程碑要不要留地方，得在定 padT 之前就知道 —— 所以先把它算出来。
       这一步只用得上年龄和 pts，跟坐标无关。
       一座奖杯都没有的生涯（多数人，还有青训淘汰局）顶上就不留那一行，
       图跟着矮一截：白留一条空带子比少画一样东西更显眼。 */
    var ovrAt = {};
    pts.forEach(function (p) { ovrAt[p.age] = p.ovr; });
    var miles = chartMilestones().filter(function (m) {
      return m.age >= pts[0].age && m.age <= pts[pts.length - 1].age && ovrAt[m.age] != null;
    });
    /* 拿过三大（世界杯 / 金球 / 欧冠）的人，中超和杯赛那几条就不必再挂了 ——
       在一个欧冠金球得主的曲线上挂一枚足协杯是降格。 */
    if (miles.length && miles[0].rank <= 3) {
      miles = miles.filter(function (m) { return m.rank <= 9; });
    }
    var hasMile = miles.length > 0;
    var padT = hasMile ? (narrow ? 42 : 48) : (narrow ? 16 : 20);
    // 绘图区高度跟里程碑有没有无关，所以整张图的高度跟着 padT 一起变
    var H = (narrow ? 205 : 255) + (hasMile ? (narrow ? 26 : 28) : 0);
    var iw = W - padL - padR, ih = H - padT - padB;

    var lo = 100, hi = 0, peak = pts[0];
    pts.forEach(function (p) {
      if (p.ovr < lo) lo = p.ovr;
      if (p.ovr > hi) { hi = p.ovr; peak = p; }
    });
    /* 上下各留一档再对齐到 10。跨度保底 30 分是要紧的一条：一个从头到尾
       都在 62~68 之间晃的普通球员，不垫这个底的话六分的起伏会被拉满整张图，
       看上去像坐了趟过山车。 */
    var yLo = Math.max(0, Math.floor((lo - 5) / 10) * 10);
    var yHi = Math.min(100, Math.ceil((hi + 5) / 10) * 10);
    if (yHi - yLo < 30) {
      yHi = Math.min(100, yLo + 30);
      yLo = Math.max(0, yHi - 30);
    }
    var a0 = pts[0].age, a1 = pts[pts.length - 1].age;
    function X(age) { return a1 === a0 ? padL + iw / 2 : padL + (age - a0) / (a1 - a0) * iw; }
    function Y(v) { return padT + (1 - (v - yLo) / (yHi - yLo)) * ih; }
    function xy(p) { return X(p.age).toFixed(1) + " " + Y(p.ovr).toFixed(1); }

    var svg = '<svg class="ovrc-svg" viewBox="0 0 ' + W + ' ' + H + '" ' +
      'preserveAspectRatio="xMidYMid meet" role="img" ' +
      'aria-label="球技曲线，' + a0 + ' 岁到 ' + a1 + ' 岁，最高点 ' + hi + '">';

    /* 渐变的两个 stop 走 class 而不是 stop-color 属性：属性值里的 var()
       是**不**解析的（那是 CSS 的东西，不是 SVG 属性的），写进去只会得到
       一片纯黑的填充。颜色统一在 style.css 里给。 */
    svg += '<defs>' +
      '<linearGradient id="ovrcFill" x1="0" y1="0" x2="0" y2="1">' +
        '<stop class="ovrc-s0" offset="0"/><stop class="ovrc-s1" offset="1"/>' +
      '</linearGradient></defs>';

    // —— 横向网格 + 左边的刻度。跨度大就每 20 一条，不然一张图七八条线太吵
    var step = (yHi - yLo) > 50 ? 20 : 10;
    for (var v = yLo; v <= yHi; v += step) {
      var gy = Y(v).toFixed(1);
      svg += '<line class="ovrc-grid" x1="' + padL + '" y1="' + gy +
        '" x2="' + (padL + iw) + '" y2="' + gy + '"/>' +
        '<text class="ovrc-tick" x="' + (padL - 6) + '" y="' + gy + '" ' +
        'text-anchor="end" dominant-baseline="middle">' + v + '</text>';
    }

    /* —— 俱乐部色带 ——
       把连着的同一支队并成一段，画在 x 轴下面。青训那几年也算一段
       （颜色压暗），因为「12 岁进的哪家梯队」跟后面在哪儿踢球是一件事的两头。 */
    var spans = [], cur = null;
    pts.forEach(function (p) {
      if (cur && cur.teamId === p.teamId && cur.youth === p.youth) { cur.to = p.age; return; }
      cur = { teamId: p.teamId, youth: p.youth, club: p.club,
              color: p.color || "#4a5a50", from: p.age, to: p.age };
      spans.push(cur);
    });
    var bandY = padT + ih + (narrow ? 13 : 16);
    var bandH = narrow ? 5 : 6;
    spans.forEach(function (sp, i) {
      // 一段只有一年时也得看得见，所以宽度取到下一段的起点（最后一段补一格）
      var next = spans[i + 1];
      var x1 = X(sp.from);
      var x2 = next ? X(next.from) : X(sp.to) + (a1 === a0 ? 0 : iw / Math.max(1, a1 - a0));
      x2 = Math.min(x2, padL + iw) - (next ? 1.2 : 0);   // 段与段之间留一道缝，
      if (x2 - x1 < .8) return;                          // 不然相邻两家的蓝会连成一条
      svg += '<rect class="ovrc-band' + (sp.youth ? ' youth' : '') + '" x="' + x1.toFixed(1) +
        '" y="' + bandY + '" width="' + (x2 - x1).toFixed(1) + '" height="' + bandH +
        '" rx="2" fill="' + esc(sp.color) + '">' +
        '<title>' + esc(sp.club) + ' · ' + sp.from +
        (sp.to > sp.from ? "-" + sp.to : "") + ' 岁</title></rect>';
    });

    // —— 年龄刻度。首尾必写，中间每四年一个，挨太近的就不写了
    var marks = [a0];
    for (var a = Math.ceil((a0 + 1) / 4) * 4; a < a1; a += 4) marks.push(a);
    if (a1 !== a0) marks.push(a1);
    marks.forEach(function (a, i) {
      if (i && a - marks[i - 1] < 2) return;
      // 首尾两个贴着边，居中对齐会一半探到画布外面，也会跟 y 轴最低那格的刻度碰上
      var anchor = i === 0 ? "start" : i === marks.length - 1 ? "end" : "middle";
      svg += '<text class="ovrc-tick" x="' + X(a).toFixed(1) + '" y="' + (padT + ih + (narrow ? 11 : 12)) +
        '" text-anchor="' + anchor + '">' + a + '</text>';
    });

    /* —— 曲线本身 ——
       青训段和职业段分开画，衔接点两边都算一次，中间才不会断一格。
       填充只铺职业段：青训期没有正式比赛，给它铺一片金色等于把
       「那几年也在积累战绩」画了出来，不是实情。 */
    var k = -1;
    for (var i = 0; i < pts.length; i++) if (!pts[i].youth) { k = i; break; }
    var yPart = k < 0 ? pts : pts.slice(0, k + 1);
    var pPart = k < 0 ? [] : pts.slice(k);

    function path(list) {
      return list.map(function (p, i) { return (i ? "L" : "M") + xy(p); }).join(" ");
    }
    if (pPart.length > 1) {
      var base = (padT + ih).toFixed(1);
      svg += '<path class="ovrc-area" d="' + path(pPart) +
        ' L' + X(pPart[pPart.length - 1].age).toFixed(1) + ' ' + base +
        ' L' + X(pPart[0].age).toFixed(1) + ' ' + base + ' Z" fill="url(#ovrcFill)"/>';
    }
    if (yPart.length > 1) svg += '<path class="ovrc-line youth" d="' + path(yPart) + '"/>';
    if (pPart.length > 1) svg += '<path class="ovrc-line" d="' + path(pPart) + '"/>';

    /* —— 转正那一年画一条竖线。整段都在梯队里结束的（青训淘汰局）没有这条。
       字挪到了竖线下端（x 轴上方）：顶上那一行现在归里程碑标签用，
       两拨字挤在同一条基线上谁也读不清。 */
    if (k > 0) {
      var kx = X(pts[k].age).toFixed(1);
      var kAnchor = X(pts[k].age) < padL + iw * .12 ? "start" : "middle";
      svg += '<line class="ovrc-mark" x1="' + kx + '" y1="' + padT + '" x2="' + kx +
        '" y2="' + (padT + ih) + '"/>' +
        '<text class="ovrc-note" x="' + kx + '" y="' + (padT + ih - 5) +
        '" text-anchor="' + kAnchor + '">签下第一份合同</text>';
    }

    // —— 每年一个点。<title> 是原生 tooltip，鼠标停上去能看清是哪一年、在哪家踢
    pts.forEach(function (p) {
      svg += '<circle class="ovrc-dot' + (p.youth ? ' youth' : '') + '" cx="' + X(p.age).toFixed(1) +
        '" cy="' + Y(p.ovr).toFixed(1) + '" r="' + (narrow ? 2.1 : 2.6) + '">' +
        '<title>' + p.age + ' 岁 · ' + esc(p.club || "") + ' · 球技 ' + p.ovr + '</title></circle>';
    });

    /* —— 里程碑：第一座世界杯 / 金球 / 欧冠那几个时刻 ——

       排版的规矩只有两条，但两条都必须守住，否则这一行就成了糊字：
         ① 按分量从重到轻挑，挑中一个就把它占掉的横向空间记下来，
            后面的谁跟它挨得太近就直接不画 —— 宁可少标一个，不能叠字。
         ② 最多四个。屏幕就这么宽，标满了反而一个都看不清。

       奖杯一律贴在顶部那条基线上，用一根细线连到曲线上那一年的点，
       所以「哪一年」是靠位置读的，图上不写岁数（用户：手机上那个岁数太突兀）。

       miles 已经在上面算过了 —— 它决定了 padT 留不留那一行，所以必须
       在坐标定下来之前就有。这儿只管画。

       挂的是奖杯本身，不是它的名字（用户：「欧冠金球世界杯在折线图上
       直接调用图片就好」）。图取自 TROPHY_IMG —— 跟奖杯陈列、俱乐部卡上
       用的是同一张，所以一段生涯里同一座杯子在哪儿看到都长一个样。 */
    /* 步距按 .82 个图标宽，不是一整个：奖杯 PNG 大多是竖长条（大耳朵杯尤其瘦），
       等比装进方框以后真正占的横向宽度只有七八成。
       名字不能叫 step —— 上面画网格的循环已经用掉这个名字了，
       var 会提升到整个函数，两处同名眼下不出错，改动一次顺序就会出错。 */
    var iconStep = iconS * .82;

    /* 同一时期的几座**并排挂**，不是二选一。
       第一座欧冠和第一座金球常常就差一两年（拿欧冠那年多半就是金球赛季），
       按「挨太近就丢」处理的话，图上只剩分量最重的那一座 ——
       而用户点名要看的正是「第一座欧冠」。
       所以先按年龄分簇（差两岁以内算同一时期），一簇横着排开，
       每一枚的引线各自指向它自己那一年的点。 */
    var take = miles.slice(0, 4).sort(function (a, b) { return a.age - b.age; });
    var groups = [];
    take.forEach(function (m) {
      var g = groups[groups.length - 1];
      if (g && m.age - g.items[g.items.length - 1].age <= 2) g.items.push(m);
      else groups.push({ items: [m] });
    });
    groups.forEach(function (g) {
      var sum = 0, best = 99;
      g.items.forEach(function (m) { sum += X(m.age); if (m.rank < best) best = m.rank; });
      g.cx = sum / g.items.length;                 // 簇心：成员横坐标的平均
      g.w = g.items.length * iconStep;
      g.rank = best;                               // 一簇的分量看里面最重的那座
    });
    // 簇与簇之间还是会打架，那就按分量从重到轻放，放不下的整簇丢掉
    var placed = [];
    groups.slice().sort(function (a, b) { return a.rank - b.rank; }).forEach(function (g) {
      for (var i = 0; i < placed.length; i++) {
        if (Math.abs(placed[i].cx - g.cx) < (placed[i].w + g.w) / 2) return;
      }
      placed.push(g);
    });

    var mileB = iconS + 8;              // 图标底边
    placed.forEach(function (g) {
      var n = g.items.length;
      var startX = g.cx - (n - 1) * iconStep / 2;
      // 贴边的整簇往里收，不然头尾那枚会有一半探到画布外面
      startX = Math.max(startX, padL + iconS / 2);
      startX = Math.min(startX, padL + iw - iconS / 2 - (n - 1) * iconStep);
      g.items.forEach(function (m, i) {
        var ix = startX + i * iconStep;
        var lx = X(m.age), ly = Y(ovrAt[m.age]);
        svg += '<line class="ovrc-mile-l" x1="' + ix.toFixed(1) + '" y1="' + (mileB + 3) +
          '" x2="' + lx.toFixed(1) + '" y2="' + (ly - 6).toFixed(1) + '"/>' +
          '<circle class="ovrc-mile-d" cx="' + lx.toFixed(1) + '" cy="' + ly.toFixed(1) +
          '" r="' + (narrow ? 3 : 3.4) + '"/>' +
          // 鼠标停上去才说是哪一座、哪一年 —— 图上不写字
          '<image class="ovrc-mile-i" href="' + esc(SHAPER_IMAGE(m.img)) + '" x="' + (ix - iconS / 2).toFixed(1) +
          '" y="' + (mileB - iconS) + '" width="' + iconS + '" height="' + iconS +
          '" preserveAspectRatio="xMidYMax meet">' +
          '<title>' + esc(m.label) + ' · ' + m.age + ' 岁</title></image>';
      });
    });

    /* —— 最高点只留一个点，不写字。
       「87 · 28 岁」那行原来压在曲线上，手机上尤其突兀（用户原话），
       而右上角的图例已经写着「最高点 87」了 —— 同一个数说两遍，
       其中一遍还挡着曲线。 */
    svg += '<circle class="ovrc-peak" cx="' + X(peak.age).toFixed(1) +
      '" cy="' + Y(peak.ovr).toFixed(1) + '" r="' + (narrow ? 3.8 : 4.4) + '">' +
      '<title>最高点 ' + peak.ovr + ' · ' + peak.age + ' 岁</title></circle>';

    svg += '</svg>';

    return '<div class="ovr-chart">' +
      '<div class="ovrc-head"><span class="ovrc-title">球技曲线</span>' +
      '<span class="ovrc-legend">' +
        '<i class="lg-youth"></i>梯队' +
        '<i class="lg-pro"></i>职业' +
        '<i class="lg-peak"></i>最高点 ' + hi + '</span></div>' +
      svg + '</div>';
  }

  /* 结算页的「球场以外」。读的是 S.life（伴侣一个标签 + 在一起那年、
     结婚那年、每个孩子出生时你多大、分开过几次）。

     写法上刻意不摆数值：这一栏里没有一个数字是球技或者钱，
     它就是一句「二十四岁那年结的婚，两个孩子」。青训期被刷掉的局
     也走这条路径（那时候 life 全是空的），所以每一格都得容得下空值。 */
  function lifeHtml() {
    var L = S.life || {};
    var items = [];

    if (L.partner) {
      items.push(['💞', esc(L.partner.label),
        L.partner.since + ' 岁那年在一起' +
          (L.married ? '，' + L.married + ' 岁结婚' : '')]);
    } else if (L.married) {
      // 理论上到不了这儿（分手会把 married 一起清掉），留着垫底
      items.push(['💍', '结过婚', L.married + ' 岁']);
    }

    if (L.kids && L.kids.length) {
      items.push(['👶', L.kids.length === 1 ? '一个孩子' : L.kids.length + ' 个孩子',
        L.kids.map(function (k) { return k.born + ' 岁'; }).join(' / ') + '那年出生']);
    }
    if (L.splits) {
      items.push(['🥀', L.splits === 1 ? '分开过一次' : '分开过 ' + L.splits + ' 次',
        L.partner ? '后来又遇上了人' : '之后一个人']);
    }

    /* 一格里是「图标 + 两行字」。两行字要包在一起竖排 ——
       原来主副两段是同一层 flex 的兄弟、副的还挂着 margin-left:auto，
       于是一格里一个顶左、一个顶右，中间空一大条，眼睛得来回扫
       （用户原话：「一个顶左一个顶右怎么看的过来」）。 */
    function cell(ico, main, sub, cls) {
      return '<div class="life-item' + (cls || '') + '">' +
        '<span class="life-ico">' + ico + '</span>' +
        '<span class="life-text"><span class="life-main">' + main + '</span>' +
        '<span class="life-sub">' + sub + '</span></span></div>';
    }

    var body = items.length
      ? '<div class="life-row">' + items.map(function (x) {
          return cell(x[0], x[1], x[2]);
        }).join("") + '</div>'
      /* 一条都没有的时候分两种说法。青训期就被刷掉的那一档不能跟着说
         「没成家，也没耽误过一次训练」—— 那是对一个踢了二十年的人说的话，
         放在十五岁被淘汰的孩子身上不成立。 */
      : '<div class="life-row">' + cell("⚽",
          S.seasons.length ? '这些年身边只有足球' : '这些还轮不到你',
          S.seasons.length ? '没顾上成家，训练一次没落下'
                           : '十几岁就离开了球场，这些事都发生在后来', ' empty') + '</div>';

    return '<div class="section-head"><h2>场外那些事</h2><span></span></div>' +
      body + homeHtml() + spentHtml() + matesHtml() + scarsHtml() + afterHtml();
  }

  /* ============================================================
     球场以外的另外五条（2026-08-20）
     ------------------------------------------------------------
     写法跟上面感情线一条道：每条就是一两句话，不摆数值面板。
     每一条都得容得下空值 —— 青训期被刷掉的局这五条全是空的。
     ============================================================ */

  /* 一句「小卡片」。跟 .life-item 不同：那个是并排的格子，
     这个是一整行，用来放需要说一句话的内容。 */
  function lifeLine(ico, main, sub, cls) {
    return '<div class="life-line' + (cls || '') + '">' +
      '<span class="life-ico">' + ico + '</span>' +
      '<span class="life-text"><span class="life-main">' + main + '</span>' +
      (sub ? '<span class="life-sub">' + sub + '</span>' : '') + '</span></div>';
  }

  /* ① 父母。这条线的分量全在两个数并排上：当年他们掏了多少，后来你给了多少。
     所以哪怕只有一半（出了钱但你没还得上），也要把话说完整。 */
  function homeHtml() {
    var h = (S.life && S.life.home) || {};
    if (!h.out && !h.back && !h.tag) return "";
    var main, sub;
    if (h.out && h.back) {
      main = '家里当年出了 ' + fmtMoney(h.out) + '，你后来给了 ' + fmtMoney(h.back);
      sub = h.back >= h.out * 3 ? '早就不止还清了'
          : h.back >= h.out ? '还上了'
          : '还差着一截';
    } else if (h.out) {
      main = '家里当年为你出了 ' + fmtMoney(h.out);
      sub = S.seasons.length ? '这笔钱没能还上' : '那笔钱打了水漂';
    } else {
      main = '给家里 ' + fmtMoney(h.back);
      sub = '';
    }
    return '<div class="life-block">' +
      lifeLine("🏠", main, h.tag || sub) + '</div>';
  }

  /* ② 钱花到哪儿去了。只列真的花出去的那几笔，按年龄排。
     不做「资产总览」——挣了多少结算页上面已经有一栏了，这儿要的是去向。 */
  function spentHtml() {
    var list = (S.life && S.life.spent) || [];
    if (!list.length) return "";
    return '<div class="life-block"><div class="life-block-t">钱花在哪儿</div>' +
      list.slice().sort(function (a, b) { return a.a - b.a; }).map(function (x) {
        return '<div class="spent-row"><span class="spent-age">' + x.a + ' 岁</span>' +
          '<span class="spent-w">' + esc(x.w) + '</span>' +
          '<span class="spent-m">' + (x.m ? fmtMoney(x.m) : '') + '</span></div>';
      }).join("") + '</div>';
  }

  /* ③ 一起练过的那几个。同批人的去向 —— 这条是拿来对照的：
     你踢到了哪儿，跟你一块儿开始的人踢到了哪儿。 */
  function matesHtml() {
    var list = (S.life && S.life.mates) || [];
    if (!list.length) return "";
    return '<div class="life-block"><div class="life-block-t">一起踢过的</div>' +
      '<div class="mate-row">' + list.map(function (m) {
        return '<span class="mate"><b>' + esc(m.n) + '</b>' + esc(m.f) + '</span>';
      }).join("") + '</div></div>';
  }

  /* ④ 身体留下的账。**不存字段** —— 从赛季记录里的伤病名现算。
     存一份的话云存档要多背一个数组，而这东西本来就是 S.seasons 的函数。
     只算重的那几种：拉伤扭伤养养就过去了，写进「留下的账」里反而稀释了
     真正落下毛病的那几刀。 */
  var SCAR_OF = {
    "半月板损伤":   "膝盖阴天就疼",
    "十字韧带断裂": "那条腿再没完全回来过",
    "胫腓骨骨折":   "小腿里还留着钢板",
    "跟腱断裂":     "起跳的那一下再也没有过",
    "跖骨骨折":     "脚背上一块骨头是歪的",
    "腰椎间盘突出": "弯腰系鞋带要缓一下",
    "肩关节脱位":   "抬手过肩会卡一下"
  };
  function scarsHtml() {
    if (!S.seasons.length) return "";
    var seen = {}, out = [];
    S.seasons.forEach(function (r) {
      var s = SCAR_OF[r.note];
      if (s && !seen[s]) { seen[s] = 1; out.push({ age: r.age, t: s }); }
    });
    if (!out.length) return "";
    return '<div class="life-block"><div class="life-block-t">身上留下的伤</div>' +
      out.map(function (x) {
        return lifeLine("🩹", x.t, x.age + ' 岁那年落下的');
      }).join("") + '</div>';
  }

  /* ⑤ 退役之后。S.life.after 是事件写进来的；没写的话看那几个老 flag
     （助教 / 球探那两条线本来就在，只是以前只在别处露过面）。 */
  function afterHtml() {
    if (!S.seasons.length) return "";
    var a = (S.life && S.life.after) || "";
    if (!a && S.flags) {
      if (S.flags.assistant) a = "留队做了助教";
      else if (S.flags.scout) a = "转行做球探";
      else if (S.flags.coachCert) a = "教练证到手，去处还没定";
    }
    if (!a) return "";
    return '<div class="life-block">' + lifeLine("🧭", a, "退役之后") + '</div>';
  }

  function renderSummary() {
    var p = buildProfile(), g = posById(S.pos).group;
    // 结局的标题和文案按位置解一次，下面一律读 e —— 直接读 ENDINGS 那条原始记录的话，
    // 门将会看到「整个亚洲的中场都在研究你怎么转身」
    var e = D.endingView(endingById(S.ending), g);

    /* 入档。goSummary 在 sim.js 里有四个调用点，拦这儿才是唯一入口。
       S.archived 跟着存档走，所以刷新页面、从存档读回结算页都不会重复写一条。 */
    if (!S.archived) { archivePush(); S.archived = true; save(); }

    var natTrophies = S.trophies.filter(function (t) { return /世界杯|亚洲杯/.test(t.name); });

    // —— 顶部三栏：主卡 / 国家队 / 个人奖项，照 copero 那张横着排 ——
    var html = '<div class="sum-top"><div class="sum-main">' +
      // eyebrow 拎出来独占一行 —— 塞在 flex 里会被挤成一列一个字
      // 第几世排在最前面，而且是这一行里唯一带底色的东西 ——
      // 一段生涯读完到这儿，先要认出「这是谁的第几条命」
      /* 青训期被刷掉的那一档，这一行要换句话说 ——
         「生涯结束 · 14 岁 · 0 个赛季 · 0 家俱乐部」对一个没进过职业队的
         孩子不成立，读起来也像是数据没加载出来。 */
      '<div class="ending-eyebrow">' +
        ((S.gen || 1) > 1 ? '<span class="gen-chip">第 ' + S.gen + ' 世</span>' : '') +
        (S.endReason === "青训淘汰"
          ? '止步于此 · ' + S.age + ' 岁 · ' + youthPathName() + ' 第 ' +
            Math.max(1, S.age - 11) + ' 年'
          : '生涯结束 · ' + S.age + ' 岁 · ' +
            S.seasons.length + ' 个赛季 · ' + S.clubsPlayed.length + ' 家俱乐部') + '</div>' +
      '<div class="sum-hero">' +
      '<div class="sum-hero-main">' +
        '<div class="sum-name">' + esc(S.name) + '</div>' +
        '<div class="tag-row"><span class="tag">' + esc(originById(S.originId).name) + '</span>' +
        '<span class="tag blue">#' + S.number + ' ' + posById(S.pos).id + '</span></div>' +
      '</div>' +
      '<div class="sum-hero-side">' +
        '<div class="cr-l">最高身价</div>' +
        '<div class="cr-v">' + fmtValue(valueOf(p.maxOvr, 26)) + '</div>' +
      '</div>' +
      '<div class="ovr-badge ' + ovrTier(p.maxOvr) + '">' +
        '<div class="ovr-badge-l">OVR</div>' +
        '<div class="ovr-badge-v">' + p.maxOvr + '</div></div>' +
      '</div>';

    var cells = g === "gk"
      ? [[STAT_ICON.apps + "出场", S.totals.apps], [STAT_ICON.cs + "零封", S.totals.cs],
         [STAT_ICON.ga + "失球", S.totals.ga]]
      : [[STAT_ICON.apps + "出场", S.totals.apps], [STAT_ICON.goals + "进球", S.totals.goals],
         [STAT_ICON.ast + "助攻", S.totals.assists]];
    html += '<div class="stat-row">' + cells.map(function (c) {
      return '<div class="stat-cell"><div class="stat-l">' + c[0] +
        '</div><div class="stat-v">' + c[1] + '</div></div>';
    }).join("") + '</div></div>';   // 关掉 sum-main

    // —— 国家队 / 个人奖项两张卡 ——
    html += '<div class="sum-card nat">' +
        '<div class="sum-card-l">国家队</div>' +
        '<div class="sum-card-title">中国</div>' +
        '<div class="sum-card-stat">' + S.caps + ' 次出场</div>' +
        /* 国家队的进球助攻。这一栏以前是没有的 —— 结算页上「国家队」
           三个字底下只有一个出场数，一个踢了十年国家队、进过二十球的人，
           跟一个混了同样场次的人在这张卡上长得一模一样。 */
        (function () {
          var n = S.natStats || {};
          var parts = g === "gk"
            ? (n.cs ? [n.cs + " 零封"] : [])
            : [n.goals ? n.goals + " 球" : "", n.assists ? n.assists + " 助攻" : ""]
                .filter(Boolean);
          return parts.length
            ? '<div class="nat-prod">' + parts.join(" · ") + '</div>' : '';
        })() +
        /* 每项大赛的最好成绩，没夺冠也得有个交代。
           空的时候分两种说法：一种是真没被叫过（caps 是 0），一种是进过名单
           但一次大赛都没赶上（世界杯四年一届，只打过两三场热身赛的人就是这样）。
           原来两种都写「没进过国家队」—— 于是这张卡上会同时出现
           「2 次出场 · 1 球」和「没进过国家队」，自己打自己的脸。 */
        (natBest().length
          ? '<div class="nat-best">' + natBest().map(function (r) {
              return '<div><span>' + esc(r.comp) + '</span>' +
                '<b>' + esc(NAT_SHORT[r.stage] || r.stage) + '</b>' +
                '<i>' + r.age + ' 岁</i></div>';
            }).join("") + '</div>'
          : '<div class="case-empty">' +
            (S.caps ? '没打过大场面' : '没披过国家队战袍') + '</div>') +
        (natTrophies.length
          ? '<div class="trophy-row">' + natTrophies.map(function (t) {
              return '<span class="trophy-item">' + trophySvg(t.name) +
                '<span>' + esc(t.name) + '</span></span>';
            }).join("") + '</div>'
          : '') +
      '</div>' +
      '<div class="sum-card awards">' +
        '<div class="sum-card-l">个人奖项</div>' +
        (S.awards.length
          ? '<div class="trophy-row">' + (function () {
              var a = {};
              S.awards.forEach(function (x) { a[x.name] = (a[x.name] || 0) + 1; });
              return Object.keys(a).map(function (k) {
                return '<span class="trophy-item">' + trophySvg(k) +
                  '<span>' + esc(k) + (a[k] > 1 ? " ×" + a[k] : "") + '</span></span>';
              }).join("");
            })() + '</div>'
          : '<div class="case-empty">奖杯柜空着</div>') +
      '</div>';

    html += '</div>';   // 关掉 sum-top

    // —— 奖杯陈列：照手机端那张总结卡，所有荣誉横排一栏，带 ×N ——
    var hon = allHonours();
    html += '<div class="section-head"><h2>奖杯一览</h2><span>' +
      (hon.length ? S.trophies.length + S.awards.length + ' 座' : '') + '</span></div>';
    html += hon.length
      ? '<div class="trophy-hall">' + hon.map(function (h) {
          return '<div class="hall-item">' + trophySvg(h.name) +
            (h.count > 1 ? '<span class="hall-count">\u00d7' + h.count + '</span>' : '') +
            '<span class="hall-name">' + esc(h.name) + '</span></div>';
        }).join("") + '</div>'
      : '<div class="trophy-hall empty-hall">' +
          '<span class="empty-hall-icon" aria-hidden="true">🏆</span>' +
          '<span>一座也没有</span></div>';

    // —— 效力过的每家俱乐部一张卡 ——
    html += '<div class="club-grid">' + clubSpells().map(function (c) {
      var t = teamById(c.teamId), lg = SIM.leagueOfTeam(t);
      var st = g === "gk"
        ? [["出场", c.apps], ["零封", c.cs], ["失球", c.ga]]
        : [["出场", c.apps], ["进球", c.goals], ["助攻", c.assists]];
      var tro = {};
      c.trophies.forEach(function (x) { tro[x] = (tro[x] || 0) + 1; });
      // 排版照 copero：队徽居中放大，队名居中，数据压在一条深色带里，奖杯垫在最下面
      return '<div class="club-card" style="--tc:' + (c.color || "#666") + '">' +
        '<div class="club-card-wash">' + crestSvg(t) + '</div>' +
        '<div class="club-card-body">' +
          '<div class="club-card-crest">' + crestSvg(t) + '</div>' +
          '<div class="club-card-name">' + esc(c.name) + '</div>' +
          '<div class="club-card-lg">' + esc(lg ? lg.name : "") + '</div>' +
          // 在这家踢了哪几年、几个赛季。一岁的那种写成「23 岁」，不写「23-23 岁」
          '<div class="club-card-years">' +
            (c.from === c.to ? c.from + " 岁" : c.from + "-" + c.to + " 岁") +
            ' · ' + c.seasons + ' 个赛季</div>' +
          '<div class="club-card-stats">' + st.map(function (x) {
            return '<span><b>' + x[1] + '</b>' + x[0] + '</span>';
          }).join("") + '</div>' +
          // 奖杯区始终渲染（哪怕是空的），这样每张卡的数据带都落在同一高度
          '<div class="club-card-tro">' + Object.keys(tro).map(function (k) {
            return '<span class="trophy-item">' + trophySvg(k) +
              '<span>' + esc(k) + (tro[k] > 1 ? " ×" + tro[k] : "") + '</span></span>';
          }).join("") + '</div>' +
        '</div></div>';
    }).join("") + '</div>';

    /* —— 逐赛季表现 ——
       退役以后想再看一遍每个赛季的数据，原来只能靠记忆：生涯页那条年龄时间线
       随着结算页一起被换掉了，回不去。这里把同一条时间线用 final=true 再画一次
       （不画「当前」那一行，也不留后面的空年份），折叠起来放在奖杯陈列下面 ——
       默认收着，因为二十五个赛季会把结局那一段顶到屏幕外，而结局才是这一页的主角。 */
    // 曲线摆在逐赛季表格的正上方：一张是形状，一张是数字，看完形状再翻数字
    html += ovrChartHtml();

    /* —— 球场以外 ——
       感情线的落点。这一栏永远渲染（哪怕一条都没有）——「这些年只有球」
       本身就是一种交代，空着不写反而像是数据没加载出来。 */
    html += lifeHtml();

    html += '<details class="season-book"><summary>一年一年看' +
      '<span class="sb-note">' + S.seasons.length + ' 个赛季，点开看每一年</span></summary>' +
      rightColumn(true) + '</details>';

    // —— 结局称号 ——
    // 标题写两遍是故意的：渐变字被 background-clip 成透明字面，自己吃不到
    // text-shadow，所以底下垫一份同样的字当光晕（.ending-glow，aria-hidden）。
    html += '<div class="ending" data-ending="' + esc(e.id) + '">' +
      // 和总结卡上那张一样，第几世跟结局连着念
      '<div class="ending-eyebrow">' +
        ((S.gen || 1) > 1 ? '第 ' + S.gen + ' 世 · ' : '') + '结局</div>' +
      '<div class="ending-title-wrap">' +
        '<div class="ending-glow" aria-hidden="true">' + esc(e.title) + '</div>' +
        '<div class="ending-title">' + esc(e.title) + '</div>' +
      '</div>' +
      '<div class="ending-desc">' + esc(e.desc) + '</div></div>';

    /* 差一点 / 结局线索。只列没见过的结局里差得最少的那几条。 */
    html += shaperNearHtml(p, g);

    /* —— 这一世还够到过的其它结局 ——

       结算页照旧只把一条说出口（tier 最小的那条），那是这一世的定性。
       但一段生涯常常同时满足好几条，以前这些只在图鉴里以「够到过」的形式
       淡淡地亮一下，玩家在结算页看不见 —— 用户：「大结局外小结局也要告诉用户」。

       所以在结局下面补一行：够到过但没说出口的那些，按 tier 排，写清称号
       和达成条件（hint 跟 ENDINGS 里的门槛放在同一处，改了门槛不会漏改这里）。
        总结卡上默认还是只印主结局，要印哪一条由玩家在总结卡弹窗里自己选。 */
    var alsoIds = (S.endingsAll || []).filter(function (id) { return id !== e.id; });
    if (alsoIds.length) {
      var also = alsoIds.map(endingById).filter(Boolean).sort(function (a, b) {
        return (a.tier == null ? 9 : a.tier) - (b.tier == null ? 9 : b.tier);
      });
      html += '<details class="also-endings"><summary>这一世还够到了 ' + also.length +
        ' 条结局<span class="ae-note">点开看是哪些</span></summary>' +
        '<div class="ae-list">' + also.map(function (x) {
          var v = D.endingView(x, g);
          return '<div class="ae-item"><span class="ae-title">' + esc(v.title) + '</span>' +
            '<span class="ae-hint">' + esc(x.hint || "") + '</span></div>';
        }).join("") + '</div>' +
        '<p class="ae-foot">结局只说一条，是因为一段人生只有一种定性 —— ' +
        '这些都写进了结局图鉴。</p></details>';
    }

    /* 「下一世」和「再来一次」的区别写在按钮下面那行小字里 ——
       两个按钮都是重开，差别只在带不带遗产，不说清楚玩家分不出来。
       把这一世能留下什么先算出来，直接印在按钮上，别让人点了才知道。 */
    var nl = shaperLegacy(p), nb = [];
    if (nl) {
      if (nl.ovr) nb.push("球技 +" + nl.ovr);
      if (nl.talent) nb.push("天赋 +" + nl.talent.toFixed(2));
      if (nl.guanxi) nb.push("交情 +" + nl.guanxi);
      if (nl.money) nb.push("家底 +" + fmtMoney(nl.money));
    }
    html += '<div class="btn-stack">' +
      // 结算页只留「看卡」和两个重开出口。
      '<button class="btn btn-primary" data-act="share">生成生涯卡片</button>' +
      '<button class="btn btn-primary" data-act="next-life">下一世</button>' +
      shaperLegacyBtn(nl) +
      '<div class="legacy-note">' +
        (nb.length
          ? "带走 " + esc(nb.join(" · ")) + "，重新投一次胎"
          : (p.banned ? "被抹掉的那一辈子什么都留不下，但你能重新开始"
                      : "这一辈子没留下什么，下一辈子从头来")) +
      '</div>' +
      '<button class="btn" data-act="replay">再开一局</button></div>';

    /* 种子印出来，首页也能填。

       这一条以前是反过来的：种子藏着，理由是一旦露出来，整棵抉择树就能离线穷举，
       挑一条最好的再照着走一遍。那个理由只在**有榜**的时候成立 —— 这站没有榜、
       没有奖品，赢了也只是自己看，藏着挡不住任何人，只挡住了复盘同一段人生。
       所以现在印出来。哪天真要做榜，要挡的也不是这一处，是「按种子开局」那个入口。 */
    setSafeMarkup($("summary-area"), html);
  }

  /* ==================== 渲染：生涯档案 ====================
     一条一张卡，点开才展开细节 —— 翻过五十段生涯的人，全展开是一屏也放不下的墙。 */


  // 「3 天前」这种。档案是按时间倒序的，绝对日期反而不好比。
  function fmtWhen(ts) {
    var d = Date.now() - (Number(ts) || 0);
    if (!(d >= 0)) return "";
    var min = Math.floor(d / 60000);
    if (min < 1) return "刚刚";
    if (min < 60) return min + " 分钟前";
    var hr = Math.floor(min / 60);
    if (hr < 24) return hr + " 小时前";
    var day = Math.floor(hr / 24);
    if (day < 30) return day + " 天前";
    var dt = new Date(Number(ts));
    return (dt.getMonth() + 1) + " 月 " + dt.getDate() + " 日";
  }

  function renderArchive() {
    var list = archiveList();
    var st = archiveStats(list);
    var html = '<div class="section-head"><h2>生涯档案</h2><span>' +
      (list.length ? list.length + " 段" : "") + '</span></div>';

    if (!list.length) {
      html += '<div class="arc-empty">还没有退役的生涯。<br>' +
        '走完一局，这里就会留一份。</div>' +
        '<div class="btn-stack"><button class="btn btn-primary" data-act="arc-back">回首页</button></div>';
      SHAPER_SET_HTML($("archive-area"), html);
      return;
    }

    html += '<div class="arc-stats">' +
      '<div><b>' + st.lives + '</b><span>段生涯</span></div>' +
      '<div><b>' + st.endings + ' / ' + st.total + '</b><span>见过的结局</span></div>' +
      '<div><b>' + st.best + '</b><span>最高 OVR</span></div>' +
      '</div>';

    /* 点一条就调出那一段的总结卡（和刚退役时看到的是同一张图，同一个弹窗）。
       原来这里是在列表里现摊一块细节区，等于把总结卡上的东西用另一套排版
       再写一遍 —— 两套排版迟早走形，而且那一块能给的信息还不如卡片全。 */
    html += '<div class="arc-list">' + list.map(function (r, i) {
      // 青训期被刷掉的那几条没有赛季也没有俱乐部，「0 个赛季 · 0 家俱乐部」
      // 在列表里读起来像是数据坏了，换成走过的那条青训路子
      var meta = r.youthCut
        ? [r.age + " 岁", (r.youthPathName || "梯队") + " 第 " +
           Math.max(1, r.age - 11) + " 年被淘汰"].join(" · ")
        : [r.age + " 岁", r.seasons + " 个赛季",
           (r.clubs ? r.clubs.length : 0) + " 家俱乐部"].join(" · ");
      return '<div class="arc-item" data-arc="' + i + '">' +
        '<div class="arc-head">' +
          '<div class="ovr-badge sm ' + ovrTier(r.maxOvr) + '">' +
            '<div class="ovr-badge-l">OVR</div>' +
            '<div class="ovr-badge-v">' + r.maxOvr + '</div></div>' +
          '<div class="arc-main">' +
            '<div class="arc-name">' + esc(r.name) +
              (r.gen > 1 ? '<span class="arc-gen">第 ' + r.gen + ' 世</span>' : '') +
            '</div>' +
            '<div class="arc-ending">' + esc(r.endingTitle || "") + '</div>' +
            '<div class="arc-meta">' + meta + '</div>' +
          '</div>' +
          // 手机上没有 hover，光靠边框变色看不出这条是能点的，得写出来
          '<div class="arc-right"><div class="arc-when">' + esc(fmtWhen(r.at)) + '</div>' +
            '<div class="arc-more">生涯卡片 ›</div></div>' +
        '</div>' +
        '</div>';
    }).join("") + '</div>';

    html += '<div class="btn-stack">' +
      '<button class="btn btn-primary" data-act="arc-back">回首页</button>' +
      '<button class="btn arc-clear" data-act="arc-clear">清空档案</button></div>';

    SHAPER_SET_HTML($("archive-area"), html);
  }

  /* ==================== 渲染：结局图鉴 ====================

     四十九条结局摆在一起，见过的亮着（标题、文案、拿到过几次都写出来），
     没见过的只留一个称号形状和达成条件 —— 条件是照着 test() 写的一句人话，
     存在 ENDINGS 的 hint 上，跟门槛放在同一处，改了门槛不会漏改这里。

     为什么不干脆把没见过的整条藏起来：这一页的用处正是「原来还能这样活」。
     藏起来就退化成了另一张档案表。

     「见过」的依据是本机档案里出现过的 ending id —— 跟档案页顶上那个
     「见过的结局 N / 总数」是同一份数据，两处不会打架。 */
  // tier 0 是青训期就被刷掉的那一组，排在最前面 —— 它是「没开始」，不是「怎么结束」
  var TIER_NAME = ["没能走到那一步", "抹不去的", "封神", "巅峰", "出色", "最后怎么收场", "这些年走过的路", "垫底"];

  /* 一条结局在不同位置下的所有说法（「中国梅西 / 中国布冯 / 中国马尔蒂尼」）。
     原名排在最前，皮肤按 pos 表的顺序跟在后面。 */
  function endingAliases(e) {
    var out = [e.title];
    if (e.pos) for (var g in e.pos) {
      if (!Object.prototype.hasOwnProperty.call(e.pos, g)) continue;
      var t = e.pos[g] && e.pos[g].title;
      if (t && out.indexOf(t) < 0) out.push(t);
    }
    return out;
  }

  /* 一条档案够到过哪些结局。新档案存了 endings 数组，老档案只有单条 ending。 */
  function archiveEndings(r) {
    if (r.endings && r.endings.length) return r.endings;
    return r.ending ? [r.ending] : [];
  }

  function renderCodex() {
    var list = archiveList(), seen = {}, count = {}, gotTitle = {};
    list.forEach(function (r) {
      // seen 分两档：2 = 真的以这条收场，1 = 那一局够到了但没说出口。
      // 分开是因为「结局只有一条」这件事不能被图鉴冲淡 —— 够到过的
      // 也点亮（用户要的），但看得出来跟真正拿到不是一回事。
      archiveEndings(r).forEach(function (id) { if (!seen[id]) seen[id] = 1; });
      if (!r.ending) return;
      seen[r.ending] = 2;
      count[r.ending] = (count[r.ending] || 0) + 1;
      // 玩家当年看到的是哪个说法。档案是新的在前，所以只认第一条 ——
      // 门将拿到的那条要显示成「中国布冯」，显示原名等于让人以为没点亮
      if (r.endingTitle && !gotTitle[r.ending]) gotTitle[r.ending] = r.endingTitle;
    });
    var total = D.ENDINGS.length, got = 0;
    D.ENDINGS.forEach(function (e) { if (seen[e.id]) got++; });

    var html = '<div class="section-head"><h2>结局图鉴</h2><span>' +
      got + ' / ' + total + '</span></div>' +
      '<div class="codex-bar"><div class="codex-bar-fill" style="width:' +
        (total ? Math.round(got / total * 100) : 0) + '%"></div></div>' +
      '<div class="codex-note">见过的会亮。没见过的只写条件 —— ' +
      '一段生涯只算一条，同时够上几条时，排在上面的先算。' +
      '标着「够到过」的，是那局条件也够了，只是被更重的一条压着没说出来。</div>';

    // 按 tier 分组，组内保持 ENDINGS 的排列顺序（那就是同档里的优先级）
    var byTier = {}, tiers = [];
    D.ENDINGS.forEach(function (e) {
      // tier 0 是真的 0，不能被 || 当成「没写」兜到第 7 档去
      var t = e.tier == null ? 7 : e.tier;
      if (!byTier[t]) { byTier[t] = []; tiers.push(t); }
      byTier[t].push(e);
    });
    tiers.sort(function (a, b) { return a - b; });

    tiers.forEach(function (t) {
      html += '<div class="codex-tier">' + esc(TIER_NAME[t] || ("第 " + t + " 档")) +
        '<span>' + byTier[t].filter(function (e) { return seen[e.id]; }).length +
        ' / ' + byTier[t].length + '</span></div>';
      html += '<div class="codex-grid">' + byTier[t].map(function (e) {
        var lv = seen[e.id] || 0, on = lv > 0;
        /* 位置皮肤：点亮的那格写玩家当年真正拿到的那个称号（门将是「中国布冯」）。
           以前一律写原名，于是拿了布冯的人在图鉴里只找得到梅西，报上来说没点亮。
           一条结局有几种说法的，把另外几种排在下面一行，让人知道是同一条。 */
        var alias = endingAliases(e);
        var main = (lv === 2 && gotTitle[e.id]) || e.title;
        var others = alias.filter(function (x) { return x !== main; });
        return '<div class="codex-item' + (lv === 2 ? " got" : lv === 1 ? " touch" : "") + '">' +
          '<div class="codex-title">' + (on ? esc(main) : '？？？') +
            (count[e.id] > 1 ? '<span class="codex-x">×' + count[e.id] + '</span>' : '') +
            (lv === 1 ? '<span class="codex-touch">够到过</span>' : '') +
          '</div>' +
          (on && others.length
            ? '<div class="codex-alias">按位置也叫：' + esc(others.join("、")) + '</div>' : '') +
          '<div class="codex-desc">' + (on ? esc(e.desc) : esc(e.hint || "")) + '</div>' +
          (on && e.hint ? '<div class="codex-hint">' + esc(e.hint) + '</div>' : '') +
          '</div>';
      }).join("") + '</div>';
    });

    html += '<div class="btn-stack">' +
      '<button class="btn btn-primary" data-act="codex-back">回首页</button></div>';
    SHAPER_SET_HTML($("codex-area"), html);
  }

  function openCodex() { show("view-codex"); renderCodex(); }

  // 档案里点开某一条 → 调出那一段生涯的总结卡
  function openArchiveCard(i) {
    var r = archiveList()[i];
    if (!r) return;
    openShare(cardFromArchive(r));
  }

  /* 首页那个入口。一段都没走完的时候整个藏起来 —— 新玩家点进去只有一句
     「还没有退役过的生涯」，那是拿一个空房间当功能。 */
  function syncArchiveEntry() {
    var b = $("btn-archive");
    if (!b) return;
    var n = archiveList().length;
    b.classList.toggle("hidden", n === 0);
    b.textContent = n ? "生涯档案 · " + n + " 段" : "生涯档案";
    // 图鉴跟档案同进同退，按钮上直接写收集进度 —— 那个分数本身就是点进去的理由
    var c = $("btn-codex");
    if (c) {
      c.classList.toggle("hidden", n === 0);
      c.textContent = "结局图鉴 · " + archiveStats(archiveList()).endings +
        " / " + D.ENDINGS.length;
    }
  }

  function openArchive() {
    show("view-archive");
    renderArchive();
  }


  /* ==================== 总结卡（生涯海报） ====================
     整张卡画在 canvas 上，用 DOM 排一遍、再用 canvas 排一遍的话，
     两套排版迟早会走形。平台内不支持落盘成图片，所以这里只负责显示。 */

  var SHARE_W = 360;              // 逻辑宽度
  var SHARE_SCALE = 3;            // 1080px 宽，高分屏上字也清楚
  var shareShowName = true;

  var loadedImages = new Map();
  function loadImg(src) {
    if (!src) return Promise.resolve(null);
    if (loadedImages.has(src)) return loadedImages.get(src);
    var pending = new Promise(function (res) {
      var im = new Image();
      im.onload = function () { res(im); };
      im.onerror = function () { res(null); };
      im.src = src;
    });
    loadedImages.set(src, pending);
    return pending;
  }

  // 圆角矩形，老一点的浏览器没有 ctx.roundRect
  function rrect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function shareFont(size, weight) {
    return (weight || 400) + " " + size + 'px "Inter", "PingFang SC", ' +
      '"Microsoft YaHei", sans-serif';
  }

  /* ---- 总结卡色板 ----
     canvas 读不到 CSS 变量，只能把 skins/A-programme.css 那套纸墨色值抄一份在这儿。
     两份要一起改 —— 卡面用的就是界面同一套「米白纸 + 硬墨线 + 朱印」，
     不然存下来的图会像另一款游戏。
     原版是【暗底 #12140f + 金色发光字 + 绿 accent】，这一版整块翻过来。 */
  var PAPER = {
    sheet:  "hsl(44 46% 97.5%)",      // 卡面纸
    sheet2: "hsl(40 34% 92%)",        // 次级纸：数据条、内框
    line:   "hsl(28 22% 16%)",        // 硬墨线
    soft:   "hsl(28 22% 16% / .32)",  // 次级线
    ink:    "hsl(28 26% 12%)",        // 正文墨
    inkBg:  "hsl(28 22% 17%)",        // 实心墨块（OVR 徽章）
    faint:  "hsl(28 12% 44%)",
    accent: "hsl(154 48% 25%)",       // 绿：只做点缀
    seal:   "hsl(6 62% 42%)",         // 朱印红：印章 / 压线
    cream:  "hsl(44 60% 96%)",        // 纸白字
    gold:   "hsl(34 74% 40%)"
  };

  // 显示字体用衬线：赛刊的标题是衬线，跟原版那套 Inter 无衬线拉开距离
  function cardSerif(size, weight) {
    return (weight || 400) + " " + size + 'px "Source Han Serif SC", ' +
      '"Noto Serif SC", "Songti SC", "SimSun", Georgia, serif';
  }

  function spacedText(s) { return String(s == null ? "" : s).split("").join(" "); }

  // 分组小标题：居中、字距拉开
  function sectionLabel(ctx, text, y) {
    ctx.font = shareFont(8.5, 750);
    ctx.fillStyle = PAPER.faint;
    ctx.textAlign = "center";
    ctx.fillText(spacedText(text), SHARE_W / 2, y);
  }

  /* OVR 分档：不再用整块渐变（那是原版的读法），改成徽章左侧一根分档色条。
     金/银/铜照样分得出来，但颜色退到一根线上，卡面留给纸墨。 */
  function tierColor(tier) {
    return tier === "plat"   ? "hsl(34 78% 60%)"
         : tier === "gold"   ? PAPER.gold
         : tier === "silver" ? "hsl(210 12% 60%)"
         : tier === "bronze" ? "hsl(22 46% 42%)"
         : "hsl(28 12% 52%)";
  }

  /* 奖杯图集没随包分发、或者图没加载出来时的垫底：用墨线画一只简笔奖杯。
     原来这种时候荣誉区上面是一片纯色空白，只孤零零几行名字 ——
     看着像「图生成坏了」。造型照 trophySvg() 的分类走，印刷插图的味道。 */
  function drawTrophyGlyph(ctx, name, cx, top, h) {
    var t = String(name || "");
    var kind = /世界杯/.test(t) ? "globe"
             : /欧冠|亚冠|欧联|世俱杯/.test(t) ? "ear"
             : /金靴/.test(t) ? "boot"
             : /金球/.test(t) ? "ball"
             : /联赛|杯/.test(t) ? "cup"
             : "shield";
    var W = h * 0.7, x0 = cx - W / 2, y0 = top;
    function X(u) { return x0 + u * W; }
    function Y(v) { return y0 + v * h; }
    ctx.save();
    ctx.lineWidth = Math.max(1, h / 24);
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    ctx.strokeStyle = PAPER.ink;
    ctx.fillStyle = "hsl(34 74% 40% / .14)";

    // 底座：从实测到的杯底一直落到卡面
    function stemAndBase(bv) {
      ctx.beginPath(); ctx.rect(X(.45), Y(bv), W * .10, h * (.80 - bv));
      ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(X(.30), Y(.80)); ctx.lineTo(X(.70), Y(.80));
      ctx.lineTo(X(.78), Y(.94)); ctx.lineTo(X(.22), Y(.94));
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    // 双耳杯的把手：dir=-1 左、+1 右
    function handle(v, dir) {
      ctx.beginPath();
      ctx.moveTo(X(dir > 0 ? .16 : .84), Y(v + .04));
      ctx.quadraticCurveTo(X(dir > 0 ? -.10 : 1.10), Y(v + .22),
                           X(dir > 0 ? .30 : .70), Y(v + .40));
      ctx.stroke();
    }

    if (kind === "globe") {
      ctx.beginPath(); ctx.arc(X(.5), Y(.30), W * .34, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(X(.5), Y(.30), W * .13, W * .34, 0, 0, Math.PI * 2); ctx.stroke();
      stemAndBase(.56);
    } else if (kind === "shield") {
      ctx.beginPath();
      ctx.moveTo(X(.5), Y(.06)); ctx.lineTo(X(.92), Y(.24));
      ctx.lineTo(X(.92), Y(.58)); ctx.lineTo(X(.5), Y(.94));
      ctx.lineTo(X(.08), Y(.58)); ctx.lineTo(X(.08), Y(.24));
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath();
      for (var i = 0; i < 10; i++) {
        var a = -Math.PI / 2 + i * Math.PI / 5;
        var r = i % 2 ? W * .10 : W * .24;
        var sxp = X(.5) + Math.cos(a) * r, syp = Y(.46) + Math.sin(a) * r;
        if (i) ctx.lineTo(sxp, syp); else ctx.moveTo(sxp, syp);
      }
      ctx.closePath(); ctx.stroke();
    } else if (kind === "boot") {
      ctx.beginPath();
      ctx.moveTo(X(.14), Y(.18)); ctx.lineTo(X(.50), Y(.18));
      ctx.quadraticCurveTo(X(.56), Y(.62), X(.98), Y(.66));
      ctx.lineTo(X(.98), Y(.86)); ctx.lineTo(X(.14), Y(.86));
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(X(.10), Y(.96)); ctx.lineTo(X(1.02), Y(.96)); ctx.stroke();
    } else if (kind === "ball") {
      ctx.beginPath(); ctx.arc(X(.5), Y(.30), W * .32, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(X(.50), Y(.19)); ctx.lineTo(X(.63), Y(.30)); ctx.lineTo(X(.57), Y(.45));
      ctx.lineTo(X(.43), Y(.45)); ctx.lineTo(X(.37), Y(.30));
      ctx.closePath(); ctx.stroke();
      stemAndBase(.55);
    } else {
      // 双耳杯：欧冠那种细长杯身，别的一律矮胖杯
      var bt = .09, bb = kind === "ear" ? .62 : .54;
      ctx.beginPath();
      ctx.moveTo(X(.18), Y(bt)); ctx.lineTo(X(.82), Y(bt));
      ctx.quadraticCurveTo(X(.74), Y(bb - .06), X(.5), Y(bb));
      ctx.quadraticCurveTo(X(.26), Y(bb - .06), X(.18), Y(bt));
      ctx.closePath(); ctx.fill(); ctx.stroke();
      handle(bt + .05, -1); handle(bt + .05, 1);
      stemAndBase(bb);
    }
    ctx.restore();
  }

  /* 队徽拿不到真图时，把 DOM 那套现画的徽（crestSvg）序列化成 data URI 交给
      canvas —— 生涯页上就是这个徽，总结卡上不能退化成一块纯色方块。
     data: 的图不会污染画布，toBlob / toDataURL 照常能用。
     只在内存里缓存，一张生涯最多十几支队伍。 */
  var CREST_DATA = Object.create(null);
  function crestDataUrl(t) {
    if (!t) return "";
    var u = window.CREST_URLS && window.CREST_URLS[t.id];
    if (u) return u;
    if (CREST_DATA[t.id] !== undefined) return CREST_DATA[t.id];
    var svg = "";
    try { svg = crestSvg(t) || ""; } catch (e) { svg = ""; }
    var i = svg.indexOf("<svg");
    var url = "";
    if (i >= 0) {
      /* SVG 光有 viewBox、没有 width/height 时，部分内核栅格化出来是 0×0，
         drawImage 一个像素都不画而且不报错 —— 必须显式补上尺寸和命名空间。 */
      var s = svg.slice(i)
        .replace(/^<svg\s+/, '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" ');
      url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(s);
    }
    CREST_DATA[t.id] = url;
    return url;
  }

  /* 一支队的徽：先试真图（webp，再兜同名 png），都拿不到才用现画的 SVG。 */
  function loadCrestImg(sp) {
    var t = teamById(sp.teamId);
    var u = t && window.CREST_URLS && window.CREST_URLS[t.id];
    return (u ? loadImg(u.replace(/\.webp$/, ".png")) : Promise.resolve(null))
      .then(function (im) { return im || (u ? loadImg(u) : null); })
      .then(function (im) {
        if (im) return im;
        var d = crestDataUrl(t);
        return d ? loadImg(d) : null;
      });
  }

  /* 卡片画的是一份「卡数据」，不是直接读 S ——
     生涯档案里翻出来的旧生涯也要能画出同一张卡，而那时候 S 早就是别人了。

     两个来源，同一个形状：
       cardFromState()   刚退役的这一局，读 S
       cardFromArchive() 档案里的一条快照，读记录

     所以档案记录里存的字段必须够画一张完整的卡（队徽要 teamId、荣誉要名字和数量），
     这也是 archiveEntry() 存那么细的原因。 */
  function cardFromState() {
    return {
      name: S.name, gen: S.gen || 1, number: S.number,
      posId: posById(S.pos).id, posName: posById(S.pos).name,
      group: posById(S.pos).group,
      originName: originById(S.originId).name,
      maxOvr: Math.round(S.maxOvr),
      age: S.age, seasons: S.seasons.length, clubCount: S.clubsPlayed.length,
      apps: S.totals.apps, goals: S.totals.goals, assists: S.totals.assists,
      cs: S.totals.cs, ga: S.totals.ga,
      caps: S.caps, money: S.money,
      spells: clubSpells().map(function (c) { return { teamId: c.teamId, color: c.color }; }),
      honours: allHonours(),
      nat: natBest(),
      endingTitle: D.endingView(endingById(S.ending), posById(S.pos).group).title,
  /* 这一世够到过的全部结局，给总结卡上那个选择器用。
         卡上默认印的还是主结局（endingTitle），玩家要换成别的自己挑 ——
     用户：「不要在总结卡上显示出来，或者让用户自己选」。
         存的是解过位置皮肤的标题，跟卡上印的是同一份字。 */
      endingChoices: endingChoices(S.endingsAll, S.ending, posById(S.pos).group)
    };
  }

  /* 结局选择列表：主结局排头，其余按 tier 排在后面。
     只给「这一局真的够到过」的那些 —— 总结卡不是许愿池。 */
  function endingChoices(all, mainId, group) {
    var ids = (all && all.length) ? all.slice() : (mainId ? [mainId] : []);
    var out = ids.map(endingById).filter(Boolean).sort(function (a, b) {
      if (a.id === mainId) return -1;
      if (b.id === mainId) return 1;
      return (a.tier == null ? 9 : a.tier) - (b.tier == null ? 9 : b.tier);
    });
    return out.map(function (x) {
      return { id: x.id, title: D.endingView(x, group).title };
    });
  }

  function cardFromArchive(r) {
    return {
      name: r.name, gen: r.gen || 1, number: r.number,
      posId: posById(r.pos).id, posName: posById(r.pos).name,
      group: r.group || posById(r.pos).group,
      originName: originById(r.originId).name,
      maxOvr: r.maxOvr,
      age: r.age, seasons: r.seasons, clubCount: (r.clubs || []).length,
      apps: r.apps, goals: r.goals, assists: r.assists, cs: r.cs, ga: r.ga,
      caps: r.caps, money: r.money,
      spells: (r.clubs || []).map(function (c) { return { teamId: c.id, color: c.color }; }),
      honours: r.honours || [],
      nat: r.nat || [],
      // 当年那个称号，不是拿现在的结局表追认的
      endingTitle: r.endingTitle || "",
      /* 翻旧档也能换印哪一条：档案里存着那一局够到过的全部结局（endings）。
         主结局用当年存下的那个标题，别的按现在的结局表解 —— 老档案没有
         endings 字段的，退回只有主结局那一条，选择器就不出现。 */
      endingChoices: (r.endings && r.endings.length > 1)
        ? endingChoices(r.endings, r.ending, r.group || posById(r.pos).group)
            .map(function (c) {
              return c.id === r.ending && r.endingTitle
                ? { id: c.id, title: r.endingTitle } : c;
            })
        : [],
      // 这张卡是从档案里翻出来的，底下那个「接着这一世投胎」才有意义 ——
      // 刚退役那张卡不给这个入口，结算页本来就有「下一世」按钮
      legacy: legacyOf(r)
    };
  }

  var shaperRendering = Promise.resolve(false), shaperRevision = 0;
  function drawShareCard(cd) {
    cd = Object.assign({}, cd || CARD || cardFromState());
    var revision = ++shaperRevision;
    shaperRendering = shaperRendering.then(function () {
      return window.SHAPER_WARM_TROPHIES();
    }).then(function () {
      return SHAPER_PLATFORM.checkText(String(cd.name || "") + "\n" + String(cd.endingTitle || ""), true);
    }).then(function () {
      if (revision !== shaperRevision) return false;
      $("share-canvas").classList.remove("hidden");
      return drawShareCardChecked(cd).then(function () { return true; });
    }).catch(function (e) {
      $("share-canvas").classList.add("hidden");
      SHAPER_PLATFORM.say(e.message); return false;
    });
    return shaperRendering;
  }
  function drawShareCardChecked(cd) {
    var cv = $("share-canvas");
    if (!cv || !cv.getContext) return Promise.resolve();
    cd = cd || CARD || cardFromState();

    var g = cd.group;
    var genN = cd.gen || 1;
    /* 队徽和奖杯都不截断。以前是 slice(0,6) / slice(0,8)：踢过七家以上的生涯
       （占一成多）在卡上少一半东西，页面上明明列着十家 —— 看着就是「图生成坏了」。
       现在按数量自己折行（下面 crestRows / troRows），多了就多一行，不丢。 */
    var spells = cd.spells;
    var hon = cd.honours;

    // 先把要用到的图全load完，再一次性画 —— 边load边画会出现半张卡
    var jobs = spells.map(function (sp) {
      // 真图 → 同名 PNG → 现画 SVG 徽，逐级降级，别让卡上留纯色块
      return loadCrestImg(sp);
    }).concat(hon.map(function (h) {
      var u = trophyImg(h.name);
      return u ? loadImg(u) : Promise.resolve(null);
    }));

    return Promise.all(jobs).then(function (imgs) {
      var crests = imgs.slice(0, spells.length);
      var cups = imgs.slice(spells.length);

      // ---- 先量高度，再定画布 ----
      var y = 0;
      var padX = 16;
      /* 报头：两道墨线夹一行站名 —— 赛刊的报名栏。
         原版卡片没有报头，整张卡从 OVR 徽章开始，读起来像一块数据面板；
         补上报名栏才像「一份刊物」，也是跟原版拉开距离最省的一刀。
         这段的高度必须先算进 y，否则报头和徽章会叠在一起。 */
      var MAST_H = 40;
      y = MAST_H;
      var headTop = y, headH = 74;
      var nameY = headTop + headH + 20;      // 姓名那一行的基线
      y = nameY + 16;                        // 给它留出行高，否则和下面的标题叠住
      var pathY = y;
      /* 队徽：一行最多六个（40 + 10 间距 = 290，卡内宽 328 装得下），多了折行。
         行数定下来之后每行摊平（七家是 4+3，不是 6+1）—— 最后一行只剩一个的话
         居中一放，看着像那家队被单独拎出来了。 */
      var CS = 40, CGAP = 10, CROW = CS + CGAP;
      var crestRows = Math.ceil(spells.length / 6) || 0;
      var crestPerRow = crestRows ? Math.ceil(spells.length / crestRows) : 0;
      if (spells.length) y += 14 + (crestRows - 1) * CROW + 46 + 18;
      var troY = y;
      /* 奖杯：一格默认 62 宽、一行四个。荣誉多的时候先加密到一行五个、六个，
         62 装不下就把格子压窄（名字是 8px 最多六个字 ≈ 48，压到 54 还读得清）。
         行数同样先定再摊平。 */
      var troPerRowMax = hon.length > 10 ? 6 : hon.length > 8 ? 5 : 4;
      var troRows = Math.ceil(hon.length / troPerRowMax) || 0;
      var troPerRow = troRows ? Math.ceil(hon.length / troRows) : 0;
      var tw = troPerRow ? Math.min(62, (SHARE_W - padX * 2) / troPerRow) : 0;
      // 一行奖杯 = 图 38 + 名字 11 + 行距。测量和下面的绘制共用这一个数，
      // 分开写过一次，改了图高忘了改测量，卡片底下多出一条空带。
      var TRO_ROW_H = 62;
      if (hon.length) y += 14 + troRows * TRO_ROW_H + 14;
      // 结局那一块。以前结局只是姓名后面 10px、40% 白的一行小字 ——
      // 整张卡上最暗的东西，而它本该是这张卡的落点。现在单独占一块。
      var endY = y + 2, END_H = 58;
      y = endY + END_H + 8;
      var footY = y + 6;
      /* 页脚：左边一句话、右边本作落款。原来右下角是二维码那一块，
         现在卡面不印任何码和域名，底部留白按「一行落款」算，
         不留那 46px 的空肚子。 */
      var H = footY + 52;

      var dpr = SHARE_SCALE;
      cv.width = SHARE_W * dpr;
      cv.height = H * dpr;
      var ctx = cv.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.textBaseline = "alphabetic";

      // canvas 的 shadow 是全局状态，上一条渲染路径留下的发光得在这里清掉
      ctx.shadowBlur = 0; ctx.shadowColor = "transparent";

      // ---- 底：一张纸。实心米白 + 硬墨线框 + 直角 ----
      ctx.fillStyle = PAPER.sheet;
      rrect(ctx, 0, 0, SHARE_W, H, 3); ctx.fill();
      ctx.strokeStyle = PAPER.line; ctx.lineWidth = 1.5;
      rrect(ctx, .75, .75, SHARE_W - 1.5, H - 1.5, 3); ctx.stroke();

      // ---- 报头 ----
      ctx.strokeStyle = PAPER.soft; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padX, 15.5); ctx.lineTo(SHARE_W - padX, 15.5); ctx.stroke();
      ctx.textAlign = "center";
      ctx.fillStyle = PAPER.ink; ctx.font = cardSerif(13, 700);
      ctx.fillText(spacedText(BRAND), SHARE_W / 2, 31);
      ctx.strokeStyle = PAPER.line; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(padX, 38); ctx.lineTo(SHARE_W - padX, 38); ctx.stroke();
      // 左侧小字：这块是什么
      ctx.textAlign = "left";
      ctx.fillStyle = PAPER.faint; ctx.font = shareFont(7.5, 700);
      ctx.fillText(spacedText("生涯卡片"), padX, 31);

      // ---- 头部：OVR 墨块徽章 + 两行信息 ----
      var bx = padX, by = headTop, bw = 62, bh = headH;
      ctx.fillStyle = PAPER.inkBg;
      rrect(ctx, bx, by, bw, bh, 3); ctx.fill();
      // 分档色只留左边一根条，不整块渐变
      ctx.save();
      rrect(ctx, bx, by, bw, bh, 3); ctx.clip();
      ctx.fillStyle = tierColor(ovrTier(cd.maxOvr));
      ctx.fillRect(bx, by, 4, bh);
      ctx.restore();
      ctx.textAlign = "center";
      ctx.fillStyle = "hsl(44 60% 96% / .6)"; ctx.font = shareFont(8, 700);
      ctx.fillText("O V R", bx + bw / 2 + 2, by + 20);
      ctx.fillStyle = PAPER.cream; ctx.font = cardSerif(31, 800);
      ctx.fillText(String(cd.maxOvr), bx + bw / 2 + 2, by + 52);

      // 第一行小胶囊：出身 · 身价 · 号码 · 位置
      var px = bx + bw + 10, py = by;
      var pills = [
        { t: cd.originName },
        { t: fmtValue(valueOf(cd.maxOvr, 26)), sub: "最高身价" },
        { t: "#" + cd.number },
        { t: cd.posId, accent: true }
      ];
      pills.forEach(function (p) {
        ctx.font = shareFont(p.sub ? 11 : 12, 750);
        var w = ctx.measureText(p.t).width + 18;
        if (p.sub) w += 4;
        // 胶囊从「半透明色块」换成「纸底 + 墨线框」，跟纸面同色系
        ctx.fillStyle = p.accent ? PAPER.accent : PAPER.sheet2;
        rrect(ctx, px, py, w, 26, 3); ctx.fill();
        ctx.strokeStyle = p.accent ? PAPER.accent : PAPER.soft; ctx.lineWidth = 1;
        rrect(ctx, px + .5, py + .5, w - 1, 25, 3); ctx.stroke();
        ctx.fillStyle = p.accent ? PAPER.cream : PAPER.ink;
        ctx.textAlign = "center";
        ctx.fillText(p.t, px + w / 2, py + 18);
        px += w + 6;
      });

      // 第二行：三格数据
      var sy = by + 32, sh = bh - 32;
      var sw = SHARE_W - padX - (bx + bw + 10);
      var sx = bx + bw + 10;
      ctx.fillStyle = PAPER.sheet2;
      rrect(ctx, sx, sy, sw, sh, 3); ctx.fill();
      ctx.strokeStyle = PAPER.soft; ctx.lineWidth = 1;
      rrect(ctx, sx + .5, sy + .5, sw - 1, sh - 1, 3); ctx.stroke();
      var cells = g === "gk"
        ? [["出场", cd.apps], ["零封", cd.cs], ["失球", cd.ga]]
        : [["出场", cd.apps], ["进球", cd.goals], ["助攻", cd.assists]];
      cells.forEach(function (cl, i) {
        var cw = sw / 3, cx = sx + cw * i + cw / 2;
        ctx.textAlign = "center";
        ctx.fillStyle = PAPER.faint; ctx.font = shareFont(8, 700);
        ctx.fillText(cl[0].split("").join(" "), cx, sy + 15);
        ctx.fillStyle = PAPER.ink; ctx.font = cardSerif(17, 800);
        ctx.fillText(String(cl[1]), cx, sy + 34);
        if (i) {
          ctx.strokeStyle = PAPER.soft;
          ctx.beginPath(); ctx.moveTo(sx + cw * i, sy + 8);
          ctx.lineTo(sx + cw * i, sy + sh - 8); ctx.stroke();
        }
      });

      // 姓名：开关关掉就整行不画
      // 结局从这一行里拿掉了 —— 它现在自己占一块（见下面的「结局」区），
      // 留在这儿等于把同一句话说两遍，而且说的还是最暗的那一遍。
      var tail = cd.seasons + " 个赛季 · " + cd.clubCount + " 家俱乐部";
      ctx.textAlign = "left";
      var tailX;
      if (shareShowName) {
        ctx.font = cardSerif(15, 800);
        var nw = ctx.measureText(cd.name).width;   // 量宽度要在设完字体之后
        ctx.fillStyle = PAPER.ink;
        ctx.fillText(cd.name, padX, nameY);
        ctx.font = shareFont(10, 600);
        ctx.fillStyle = PAPER.faint;
        tailX = padX + nw + 9;
        ctx.fillText(tail, tailX, nameY);
      } else {
        ctx.font = shareFont(11, 650);
        ctx.fillStyle = PAPER.faint;
        tailX = padX;
        ctx.fillText(tail, tailX, nameY);
      }
      /* 「第 N 世」跟在这一行后面，做成一枚金色小胶囊。
         结局那一块的抬头上还有一处（同一个数说两遍是故意的）——
         那一处是给读完整张卡的人看的，这一处是给一眼扫过去的人看的，
         而一眼扫过去先看见的是姓名这一行。所以这一处要亮。 */
      if ((cd.gen || 1) > 1) {
        var gtxt = "第 " + cd.gen + " 世";
        // 上一段文字的宽度要用它自己的字号量（开关关掉时那行字号不一样），
        // 量完再换回胶囊的字号，否则胶囊会压在「家俱乐部」上
        ctx.font = shareShowName ? shareFont(10, 600) : shareFont(11, 650);
        var gx = tailX + ctx.measureText(tail).width + 8;
        ctx.font = shareFont(10, 800);
        var gw = ctx.measureText(gtxt).width + 12;
        // 朱印小签：跟结局那枚印章同一套红
        ctx.fillStyle = "hsl(6 62% 42% / .1)";
        rrect(ctx, gx, nameY - 11, gw, 15, 2); ctx.fill();
        ctx.strokeStyle = PAPER.seal; ctx.lineWidth = 1;
        rrect(ctx, gx + .5, nameY - 10.5, gw - 1, 14, 2); ctx.stroke();
        ctx.fillStyle = PAPER.seal;
        ctx.textAlign = "center";
        ctx.fillText(gtxt, gx + gw / 2, nameY);
        ctx.textAlign = "left";
      }

      // ---- 效力过 ----
      if (spells.length) {
        sectionLabel(ctx, "效力过", pathY + 10);
        var cs = CS, gap = CGAP;
        spells.forEach(function (sp, i) {
          var row = Math.floor(i / crestPerRow);
          var inRow = Math.min(crestPerRow, spells.length - row * crestPerRow);
          var cx0 = (SHARE_W - (inRow * cs + (inRow - 1) * gap)) / 2;
          var im = crests[i];
          var x = cx0 + (i % crestPerRow) * (cs + gap), yy = pathY + 20 + row * CROW;
          if (im) {
            var r = Math.min(cs / im.width, cs / im.height);
            ctx.drawImage(im, x + (cs - im.width * r) / 2, yy + (cs - im.height * r) / 2,
              im.width * r, im.height * r);
          } else {
            /* 队徽图没拿到：画一块队色实心方块再压一道墨线。
               原来是一块没有边的暗色圆角块，在纸底上等于一块脏印子。 */
            ctx.fillStyle = sp.color || "hsl(28 14% 46%)";
            rrect(ctx, x + 4, yy + 4, cs - 8, cs - 8, 2); ctx.fill();
            ctx.strokeStyle = PAPER.line; ctx.lineWidth = 1.5;
            rrect(ctx, x + 4.75, yy + 4.75, cs - 9.5, cs - 9.5, 2); ctx.stroke();
          }
        });
      }

      // ---- 荣誉 ----
      if (hon.length) {
        sectionLabel(ctx, "荣誉", troY + 10);
        var perRow = troPerRow, th = TRO_ROW_H;
        hon.forEach(function (h, i) {
          var row = Math.floor(i / perRow);
          var inRow = Math.min(perRow, hon.length - row * perRow);
          var x0 = (SHARE_W - inRow * tw) / 2 + (i % perRow) * tw;
          var yy = troY + 20 + row * th;
          var im = cups[i];
          if (im) {
            var hgt = 38, r = hgt / im.height;
            ctx.drawImage(im, x0 + (tw - im.width * r) / 2, yy, im.width * r, hgt);
          } else {
            // 图集缺省/没加载出来：画简笔奖杯，别把荣誉区留成空白
            drawTrophyGlyph(ctx, h.name, x0 + tw / 2, yy + 1, 36);
          }
          if (h.count > 1) {
            ctx.font = shareFont(9, 800);
            var lbl = "\u00d7" + h.count;
            var lw = ctx.measureText(lbl).width + 10;
            // 格子被压窄时（一行六个）×N 不能再往右探，探出去就压在下一座奖杯上
            var lx = Math.min(x0 + tw / 2 + 8, x0 + tw - lw - 1);
            // 实心朱印小签，压在杯脚上，像盖了一枚「×2」
            ctx.fillStyle = PAPER.seal;
            rrect(ctx, lx, yy + 24, lw, 14, 2); ctx.fill();
            ctx.fillStyle = PAPER.cream; ctx.textAlign = "center";
            ctx.fillText(lbl, lx + lw / 2, yy + 34);
          }
          // 奖杯名。八座奖杯摆在一起，各国杯赛还共用同一张银杯图标 ——
          // 不写名字的话，看的人只知道「拿了六座」，不知道拿的是哪六座。
          ctx.textAlign = "center";
          ctx.fillStyle = PAPER.ink;
          ctx.font = shareFont(8, 650);
          ctx.fillText(shortHonour(h.name), x0 + tw / 2, yy + 50);
        });
        ctx.textAlign = "left";
      }

      /* ---- 结局：这张卡的落点 ----
         原版是「暗底上一层金色发光字」—— 跟卡面同色系、只是更亮一点，
         读起来还是那块暗底。这一版翻成纸面上一枚朱红印章：
         实心朱红 + 米白双内线 + 衬线字距拉开，全卡唯一的红块。
         纸面上盖一枚印，是最不可能跟原版撞的一版读法。 */
      var ex = padX, ew = SHARE_W - padX * 2;
      ctx.fillStyle = PAPER.seal;
      rrect(ctx, ex, endY, ew, END_H, 3); ctx.fill();
      // 印面内圈细线：远看是一枚印，近看有双层框
      ctx.strokeStyle = "hsl(44 60% 96% / .5)"; ctx.lineWidth = 1;
      rrect(ctx, ex + 3.5, endY + 3.5, ew - 7, END_H - 7, 2); ctx.stroke();

      ctx.textAlign = "center";
      /* 第几世印在结局那一块的抬头上。印在别处都不合适：胶囊那一行是量出来摆的，
         多一个就可能顶出卡片；姓名后面那行是全卡最暗的一行。而「第几世」本来
         就该跟结局连着念 —— 这是第 3 世的结局，不是第 3 世的身价。 */
      ctx.fillStyle = "hsl(44 60% 96% / .8)"; ctx.font = shareFont(8, 750);
      ctx.fillText(genN > 1 ? "第 " + genN + " 世 · 结 局" : "结 局", SHARE_W / 2, endY + 18);

      // 称号。字长的结局（「决赛那九十分钟」七个字）要能自己缩一档，别顶出卡片。
      var eSize = 21;
      ctx.font = cardSerif(eSize, 800);
      // 量的是加过字距的那份字，不然缩到刚好还会顶出去
      while (eSize > 13 && ctx.measureText(spacedText(cd.endingTitle)).width > ew - 36) {
        eSize -= 1; ctx.font = cardSerif(eSize, 800);
      }
      // 无渐变、无发光：印面上的字是压出来的，不是发光的
      ctx.fillStyle = PAPER.cream;
      ctx.fillText(spacedText(cd.endingTitle), SHARE_W / 2, endY + 44);
      ctx.textAlign = "left";

      /* ---- 页脚：左边一句话，右下角是作品落款 ----
         这里不画二维码、不印站外域名（卡面只留本作自己的名字）。 */
      ctx.strokeStyle = PAPER.soft; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padX, footY); ctx.lineTo(SHARE_W - padX, footY); ctx.stroke();

      var rightEdge = SHARE_W - padX;

      ctx.textAlign = "left";
      ctx.fillStyle = PAPER.faint; ctx.font = shareFont(9, 600);
      ctx.fillText("生涯记录", padX, footY + 20);
      ctx.fillStyle = PAPER.faint; ctx.font = shareFont(8, 600);

      ctx.textAlign = "right";
      // 落款只写作品名一行，字号跟左边那句（9）一档 —— 它是落款不是标题。
      ctx.fillStyle = PAPER.ink; ctx.font = cardSerif(9, 700);
      ctx.fillText(BRAND, rightEdge, footY + 30);
    });
  }

  /* 这里原来有二维码那一套（shareUrl / drawQR / drawQRLocal / shareHost）：
     二维码里放站外网址、右下角印域名。现在卡面只留本作的落款，不印域名、
     不画码，这四个函数一个调用点都不剩，整体删掉。 */

  /* 弹窗里当前画的是哪一张卡。刚退役的那一局、和历史档案里翻出来的任意一段，
     走的是同一个弹窗 —— 勾「显示姓名」重画和卡面落款，
     全都得认这一份，不能再回头读 S（那时候 S 可能是别人，也可能是 null）。 */
  var CARD = null;

  function configureShareCard(cd, reveal) {
    CARD = cd || cardFromState();
    shareShowName = true;
    var box = $("share-name");
    if (box) box.setAttribute("aria-checked", "true");
    var eb = $("share-eyebrow");
    if (eb) eb.textContent = (CARD.gen || 1) > 1
      ? "第 " + CARD.gen + " 世 · 生涯结束" : "生涯结束";
    renderCardNextLife(CARD);
    renderEndingPick(CARD);
    if (reveal) $("share-modal").classList.remove("hidden");
    return CARD;
  }
  function openShare(cd) {
    return drawShareCard(configureShareCard(cd, true));
  }

  /* 卡面写哪条结局。只有这一世够到过两条以上时才出现 ——
     只有一条的时候摆个只能选它自己的选择器，是在制造「我是不是漏了什么」。

     默认选中主结局，也就是结算页说出口的那一条：总结卡的默认行为一格没变。 */
  function renderEndingPick(cd) {
    var box = $("share-ending-pick");
    if (!box) return;
    var list = (cd && cd.endingChoices) || [];
    box.replaceChildren(); box.classList.toggle("hidden", list.length < 2);
    if (list.length < 2) return;
    var label = document.createElement("div"), items = document.createElement("div");
    label.className = "sep-label"; label.textContent = "卡面写哪条结局";
    items.className = "ep-list";
    list.forEach(function (c, i) {
      var btn = document.createElement("button");
      btn.className = "ep-btn" + (c.title === cd.endingTitle ? " selected" : "");
      btn.setAttribute("data-ep", String(i)); btn.textContent = String(c.title || "");
      items.appendChild(btn);
    });
    box.appendChild(label); box.appendChild(items);
  }

  function renderCardNextLife(cd) {
    var box = $("share-nextlife");
    if (!box) return;
    var l = SIM.normLegacy(cd && cd.legacy);
    box.replaceChildren(); box.classList.toggle("hidden", !l);
    if (!l) return;
    var bits = [];
    if (l.ovr) bits.push("球技 +" + l.ovr);
    if (l.talent) bits.push("天赋 +" + l.talent.toFixed(2));
    if (l.guanxi) bits.push("交情 +" + l.guanxi);
    if (l.money) bits.push("家底 +" + fmtMoney(l.money));
    var btn = document.createElement("button"), note = document.createElement("div");
    btn.className = "btn btn-primary"; btn.setAttribute("data-act", "card-next-life");
    btn.textContent = "接着这一辈子，投第 " + l.gen + " 世";
    note.className = "legacy-note";
    note.textContent = bits.length ? "带走 " + bits.join(" · ") : "这一辈子没留下什么，但能接着往下投";
    box.appendChild(btn); box.appendChild(note);
  }


  /* 这里原本是 shareText(cd)：把整份生涯数据拼成一段「发出去用」的纯文本，
     给「复制文案」那个按钮喂数据。外发链路整体删除后它一个调用点都不剩，
     于是连同按钮一起拿掉 —— 卡面上的数据全部由 canvas 直接绘制，不再走文本。 */

  /* 使用种子。navigator.clipboard 只在 https / localhost 下存在 ——
     用 IP 访问或者老浏览器里整个对象都没有，那种时候别装作复制成功了。
     退一步的做法是直接把它填进首页那个框：反正玩家要它就是为了拿去开局。 */


  function toast(msg) {
    var el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 1800);
  }

  /* ==================== 主渲染 ==================== */

  var VIEW = null;      // 当前这一屏是哪个 view，只有真换屏才回顶部

  function show(id) {
    ["view-intro", "view-identity", "view-career", "view-summary",
     "view-archive", "view-codex"].forEach(function (v) {
      $(v).classList.toggle("hidden", v !== id);
    });
    // 回首页顺手把档案入口的条数刷一遍：刚退役那一局就是在这时候加进去的
    if (id === "view-intro") {
      syncArchiveEntry();
      var currentSave = loadSave(), startLabel = $("btn-start").querySelector("span");
      if (startLabel) startLabel.textContent = currentSave && currentSave.phase !== "summary" ? "接着这一局" : "踏上生涯";
    }
    var onIdent = id === "view-identity";
    $("actionbar").classList.toggle("hidden", !onIdent);
    document.body.classList.toggle("no-actionbar", !onIdent);
    // 生涯页在手机上要挤进一屏，页脚那两行让给抉择区
    document.body.classList.toggle("in-career", id === "view-career");
    /* 生涯、结算、图鉴都要放宽容器。
       图鉴一开始漏在外面了：#app 默认是 460px 的窄栏（首页和身份页是照手机
       一列读下来设计的），于是那张 auto-fill 的卡片网格在 PC 上只排得下一列，
       四十九条要一路往下拉 —— 看着像「没做宽屏版」，其实是容器没放开。 */
    $("app").classList.toggle("wide",
      id === "view-career" || id === "view-summary" || id === "view-codex");
    /* 首页单独一档宽度（920，不是 1180）。原来它跟身份页一样锁在 460 ——
       而生涯页是 1180，于是同一个站里首页看着像一张手机页面被摆在屏幕正中，
       两边各空一大块。860 往上它会拆成左右两栏，见 style.css 末尾那一节。 */
    $("app").classList.toggle("intro-wide", id === "view-intro");
    // 生涯页每做一次抉择都要重绘，无条件 scrollTo(0,0) 等于每次把人踢回页面顶部，
    // 刚点完的那张卡和它的结果全滚到屏幕外面去了。只在真的换屏时归零。
    if (id !== VIEW) { VIEW = id; window.scrollTo(0, 0); }
    // 教程只服务生涯页；去了首页 / 结算 / 图鉴就收起，回来时重新开始。
    if (id !== "view-career" && window.GYRS_TUTORIAL) window.GYRS_TUTORIAL.stop();
  }

  /* 三个格子而不是两个：手机上是「身份卡 → 时间线 → 抉择」竖着一条，
     宽屏靠 grid-template-areas 把 a/c 摞回左栏、b 占满右栏，和以前一模一样。
     以前左栏里直接跟着事件块，窄屏就变成「身份 → 抉择 → 时间线」，
     抉择夹在中间，做完一次得往回滚才看得见发生了什么。 */
  var shaperBonusBusy = false;

  /* ==================== 场上小游戏（虎扑版移植） ====================
     事件里的 kick 选项和关键战的一脚定胜负共用一套「停绿区」小游戏。
     引擎在 sim.js（kickInfo / choose / kickRetry），绘制在 shaper-kick.js。
     这里只负责：选项卡的小标、事件卡/关键战卡的挂载、失败后的重来与接受。 */
  var shaperKickBusy = false, shaperBoostBusy = false;
  var SHAPER_BIG_HINT = {
    hold: "绿区宽窄跟能力无关，关系+4",
    push: "能力越高绿区越宽，能力低时反而最窄",
    run: "能力高时绿区比稳住宽，关系+8"
  };

  function shaperKickChip(k, html) {
    if (!SIM.kickOpt(k)) return html;
    return html.replace(/<\/button>$/, '<span class="shaper-kick-chip">🎯 小游戏</span></button>');
  }
  function shaperKickRes(res) {
    return '<div class="sk-res is-' + res + '">' +
      (res === "perfect" ? "🎯 完美！" : res === "hit" ? "🎯 成了" : "🎯 没成") + '</div>';
  }
  function shaperBigPhase(pd) {
    var k = pd.kick;
    return !k ? "半场" : k.stage === "pens" ? "点球大战" : k.stage === "extra" ? "加时" :
      k.stage === "late" ? "补时" : "下半场";
  }
  function shaperBigMid(pd) {
    if (!pd.mid || !pd.mid.length) return "";
    return '<div class="bm-log second">' + pd.mid.map(function (x) {
      return '<div class="bm-line">' + esc(x) + '</div>';
    }).join("") + '</div>';
  }
  function shaperPenRows(pd) {
    var q = pd.result && pd.result.penSeq;
    if (!q) return "";
    function row(name, arr, mine) {
      return '<div class="bm-pen-row"><span class="bm-pen-side">' + esc(name) + '</span>' + arr.map(function (v, i) {
        return '<i class="bm-pen' + (v ? ' in' : '') + (mine && i === q.mine ? ' mine' : '') + '">' + (v ? '●' : '○') + '</i>';
      }).join("") + '</div>';
    }
    return '<div class="bm-pen-rows">' + row(pd.side, q.us, !q.gk) + row(pd.opp, q.them, q.gk) + '</div>';
  }
  function shaperKickBlock() {
    var k = SIM.kickInfo();
    if (!k || !window.SHAPER_KICK) return "";
    var ads = window.SHAPER_ADS && SHAPER_ADS.available();
    var P = SHAPER_KICK.PLAYS[k.play] || { name: "这一脚" };
    if (k.miss) {
      var left = k.retryMax - k.retry;
      var near = S.pending && S.pending.kick && S.pending.kick.near;
      var nearTx = near != null && near <= SHAPER_KICK.NEAR_MS
        ? '就差一点！只差 ' + Math.max(.01, near / 1000).toFixed(2) + ' 秒'
        : esc(P.name) + '没成';
      return '<div class="shaper-kick-miss' + (near != null && near <= SHAPER_KICK.NEAR_MS ? ' is-near' : '') + '">' +
        '<div class="sk-miss-tx">' + nearTx + '</div><div class="sk-miss-acts">' +
        (ads && left > 0 ? '<button class="btn shaper-boost-btn shaper-ad-btn shaper-kick-retry" data-act="kick-retry"' +
          (shaperKickBusy || shaperVideoBusy() ? ' disabled' : '') + '>📺 看视频 · 重来（剩 ' + left + ' 次）</button>' : '') +
        '<button class="btn shaper-kick-accept" data-act="kick-accept"' + (shaperKickBusy || shaperVideoBusy() ? ' disabled' : '') + '>就这样吧</button>' +
        '</div>' + (shaperKickBusy || shaperVideoBusy() ? '<small>等待视频完成……</small>' : '') + '</div>';
    }
    var html = (k.streak ? '<div class="sk-streak">🔥 连中 ' + k.streak + ' 脚 · 成功率 +' +
      Math.round(k.streak * k.streakStep * 100) + '%</div>' : '') + '<div class="shaper-kick-host"></div>';
    if (ads) {
      var full = k.boost >= k.max;
      html += '<div class="shaper-boost"><button class="btn shaper-boost-btn shaper-kick-boost" data-act="kick-boost"' +
        (full || shaperBoostBusy || shaperVideoBusy() ? ' disabled' : '') + '><span class="shaper-boost-tx">' +
        (full ? '加成已满 · 绿区已加宽' : '📺 看视频 · 加宽绿区') +
        '</span><span class="shaper-boost-n">' + k.boost + '/' + k.max + '</span></button>' +
        '<small>' + (shaperBoostBusy || shaperVideoBusy() ? '等待视频完成……' : full ? '这一脚的加成已经用满' : '完整看完生效，只算这一脚') + '</small></div>';
    }
    return html;
  }
  // 生涯页每画一次都重挂一次：绿区随看过的视频变宽，光标重新开始扫
  function shaperKickMount() {
    var host = document.querySelector(".shaper-kick-host");
    var k = host && window.SHAPER_KICK ? SIM.kickInfo() : null;
    if (!k || k.miss) return;
    var state = S, pd = S.pending, kick = pd.kick;
    SHAPER_KICK.mount(host, { play: k.play, w: k.w, pw: k.pw, fast: k.fast,
      tip: k.stage === "event" ? "停在绿区就成，停在外面就砸" : null }, function (res, info) {
      if (S !== state || S.pending !== pd || pd.kick !== kick) return;
      var canRetry = window.SHAPER_ADS && SHAPER_ADS.available() && kick.retry < k.retryMax;
      if (res === "miss" && canRetry) {
        kick.near = info && info.nearMs != null ? info.nearMs : null;
        if (SIM.kickMiss()) { save(); renderCareer(); }
        return;
      }
      if (SIM.choose(res)) { save(); renderAuto(); }
    });
  }
  function shaperKickRetry() {
    var k = SIM.kickInfo();
    if (shaperKickBusy || shaperVideoBusy() || !k || !k.miss || k.retry >= k.retryMax) return;
    var state = S, pd = S.pending, kick = pd.kick;
    shaperKickBusy = true; renderCareer();
    SHAPER_ADS.reward({ source: "kick-retry" }).then(function (ok) {
      if (!ok || S !== state || S.pending !== pd || pd.kick !== kick) return;
      if (SIM.kickRetry()) { kick.near = null; save(); toast("再来一次"); }
    }).catch(function () { toast("视频未完成，请稍后重试"); }).then(function () {
      shaperKickBusy = false;
      if (S === state && VIEW === "view-career") renderCareer();
    });
  }
  function shaperKickAccept() {
    var k = SIM.kickInfo();
    if (shaperKickBusy || !k || !k.miss) return;
    if (SIM.choose("miss")) { save(); renderAuto(); }
  }
  function shaperBigAgain() {
    var pd = S && S.pending;
    if (shaperKickBusy || shaperVideoBusy() || !pd || pd.type !== "bigmatch" || !pd.result || !pd.result.canAgain) return;
    var state = S;
    shaperKickBusy = true; renderCareer();
    SHAPER_ADS.reward({ source: "big-again" }).then(function (ok) {
      if (!ok || S !== state || S.pending !== pd || !pd.result) return;
      if (SIM.bigAgain()) { save(); toast(pd.kick && pd.kick.stage === "pens" ? "重罚！" : "进加时！"); }
    }).catch(function () { toast("视频未完成，请稍后重试"); }).then(function () {
      shaperKickBusy = false;
      if (S === state && VIEW === "view-career") renderCareer();
    });
  }
  // 看视频把这一脚的绿区加宽（关键战 / 事件小游戏共用）
  /* ==================== 看视频权益（线上版移植） ====================
     掷骰加成、重新选、申诉、青训再试、再等一家报价、伤停减半、
     遗产翻倍、结局线索。全部只走本地激励视频，无外部跳转。 */
  var shaperLowBusy = false;
  function shaperAdsOn() { return !!(window.SHAPER_ADS && SHAPER_ADS.available()); }
  function shaperVideoBusy() {
    return !!(window.SHAPER_ADS && SHAPER_ADS.busy && SHAPER_ADS.busy()) ||
      shaperBonusBusy || shaperBoostBusy || shaperKickBusy || shaperLowBusy;
  }
  function shaperAdBtn(act, text) {
    var busy = shaperLowBusy || shaperVideoBusy();
    return '<button class="btn shaper-boost-btn shaper-ad-btn shaper-low-ad" data-act="' + act + '"' +
      (busy ? ' disabled' : '') + '>' +
      (busy ? '等待视频完成……' : '📺 看视频 · ' + text) + '</button>';
  }
  function shaperRedraw() {
    if (!S) return;
    if (VIEW === "view-summary") renderSummary(); else renderAuto();
  }
  // 看一条视频：看完调 fn（返回真值就存档、toast），没给出东西就 toast fail
  function shaperLowAd(fn, msg, fail, redraw, source) {
    if (shaperLowBusy || shaperVideoBusy() || !S || !shaperAdsOn()) return;
    var state = S;
    redraw = redraw || shaperRedraw;
    shaperLowBusy = true; redraw();
    SHAPER_ADS.reward({ source: source }).then(function (ok) {
      if (!ok || S !== state) return;
      var r = fn();
      if (r) { save(); toast(typeof msg === "function" ? msg(r) : msg); }
      else if (fail) toast(fail);
    }).catch(function () { toast("视频未完成，请稍后重试"); }).then(function () {
      shaperLowBusy = false;
      if (S === state) redraw();
    });
  }

  // 掷骰/绿区加成
  function shaperClaimBoost() {
    if (shaperBoostBusy || shaperVideoBusy() || ROLLING || !S || !SIM.rollBoost()) return;
    var state = S, pd = S.pending;
    shaperBoostBusy = true; renderCareer();
    SHAPER_ADS.reward({ source: pd.kick ? "kick-boost" : "roll-boost" }).then(function (ok) {
      if (!ok || S !== state || S.pending !== pd || ROLLING) return;
      if (SIM.boostRoll()) {
        save();
        var kick = !!pd.kick;
        toast(kick ? "绿区已加宽" : (pd.type === "bigmatch" ? "赢面" : "成功率") +
          " +" + Math.round(SIM.ROLL_TILT.step * 100) + "% 已生效");
      }
    }).catch(function () { toast("视频未完成，请稍后重试"); }).then(function () {
      shaperBoostBusy = false;
      if (S === state && VIEW === "view-career") renderCareer();
    });
  }
  function shaperBoostBar() {
    if (!window.SHAPER_ADS || !SHAPER_ADS.available() || !S || ROLLING) return "";
    var b = SIM.rollBoost();
    if (!b) return "";
    var what = b.kind === "kick" ? "绿区" : b.kind === "bigmatch" ? "赢面" : "成功率", full = b.boost >= b.max;
    var kick = b.kind === "kick";
    return '<div class="shaper-boost">' +
      '<button class="btn shaper-boost-btn' + (b.kind === "bigmatch" ? ' shaper-boost-big' : '') + '" data-act="roll-boost"' +
        (full || shaperBoostBusy || shaperVideoBusy() ? ' disabled' : '') + '>' +
        '<span class="shaper-boost-tx">' + (kick ? (full ? '加成已满 · 绿区已加宽' : '📺 看视频 · 加宽绿区')
          : full ? '加成已满 · ' + what + ' +' + Math.round(b.step * b.max * 100) + '%'
          : '📺 看视频 · ' + what + ' +' + Math.round(b.step * 100) + '%') + '</span>' +
        '<span class="shaper-boost-n">' + b.boost + '/' + b.max + '</span></button>' +
      '<small>' + (shaperBoostBusy ? '等待视频完成……' : full ? '这一下的加成已经用满' :
        kick ? '完整看完生效，绿区更宽一分' :
        b.kind === "bigmatch" ? '完整看完生效，选哪个打法都算' : '完整看完生效，对这件事所有掷骰的选项都算') + '</small></div>';
  }
  /* 看过广告的选项上标一个「📺 成功率 +10%」 */
  function shaperBoostChip(ev, k, html) {
    var r = SIM.optRoll(ev, k);
    if (!r || !r.boost) return html;
    var g = function (p) { return Math.round((r.side > 0 ? p : 1 - p) * 100); };
    var up = g(r.q) - g(r.q0);
    if (up <= 0) return html;
    return html.replace(/<\/button>$/, '<span class="shaper-boost-chip">📺 成功率 +' + up + '%</span></button>');
  }

  // 事件结果卡上的「重新选 / 申诉」
  function shaperResultAds(pd) {
    var ads = [];
    if (shaperAdsOn() && SIM.canRechoose && SIM.canRechoose()) ads.push(shaperAdBtn("rechoose", "重新选"));
    return ads.concat(shaperAppealBtn(pd));
  }
  function shaperRechoose() {
    var pd = S && S.pending;
    if (!pd || !SIM.canRechoose || !SIM.canRechoose()) return;
    shaperLowAd(function () { return S.pending === pd && SIM.rechoose(); }, "回到选之前了，再选一次", null, function () {
      shaperRedraw();
      var p = S && S.pending, card = document.querySelector("#career-root .event");
      if (p && p.rechosen && !p.result && card && card.scrollIntoView) {
        card.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
      }
    }, "rechoose");
  }

  /* 青训被刷：不直接进结算页，先给这张卡 */
  function shaperYouthCut(pd) {
    var last = pd.kind === "last";
    var h = '<div class="event">' + evHead("📋", "青训", last ? "成年队没来要人" : "名单上没有你", true) +
      '<div class="ev-desc">' + (last ? S.age + ' 岁了，成年队还是没来要人，梯队也不打算再续。'
        : '选材名单贴出来了。你看了三遍，上面没有你。') + '</div>';
    if (shaperAdsOn() && !S.youthRetried) {
      h += '<div class="shaper-low">' + shaperAdBtn("youth-retry", last ? "再练一年" : "再试训一次") + '</div>';
    }
    return h + optsWrap([optHtml("end", "就到这儿吧", "这条路走到头了")]) + '</div>';
  }
  function shaperYouthRetry() {
    var pd = S && S.pending;
    if (!pd || pd.type !== "youth_cut" || S.youthRetried) return;
    shaperLowAd(function () { return S.pending === pd && SIM.youthRetry(); },
      pd.kind === "last" ? "梯队又给了你一年" : "再试训一次，这回留下了", null, null, "youth-retry");
  }

  // 禁赛申诉
  function shaperAppealBtn(pd) {
    var b = pd.result && pd.result.ban;
    if (!b || b.done || !shaperAdsOn()) return [];
    return [shaperAdBtn("appeal", "申诉（禁赛减半）")];
  }
  function shaperAppeal() {
    var pd = S && S.pending;
    if (!pd || !pd.result || !pd.result.ban || pd.result.ban.done) return;
    shaperLowAd(function () { return S.pending === pd && SIM.appeal(); }, "申诉成功", null, null, "appeal");
  }

  // 再等一家报价（每个窗口一次）
  function shaperMoreOfferBtn(pd) {
    if (!SIM.LOW_ADS || pd.moreUsed || S.cheat || !shaperAdsOn()) return "";
    return '<div class="shaper-low">' + shaperAdBtn("more-offer", "再等一家报价") + '</div>';
  }
  function shaperMoreOffer() {
    var pd = S && S.pending;
    if (!pd || pd.moreUsed || (pd.type !== "transfer" && pd.type !== "retire_forced")) return;
    shaperLowAd(function () { return S.pending === pd && SIM.moreOffer(); },
      function (id) { return SIM.teamById(id).name + " 发来了报价"; }, "这一次没等到", null, "more-offer");
  }

  // 伤停减半（赛报卡内联按钮）
  function shaperRehab() {
    var pd = S && S.pending;
    if (!pd || pd.type !== "report" || !SIM.rehabLoss()) return;
    shaperLowAd(function () { return S.pending === pd && SIM.rehab(); },
      function (v) { return "康复提速 · 能力 +" + v; }, null, function () {
        if (VIEW === "view-career") renderCareer();
      }, "rehab");
  }

  // 下一世遗产翻倍
  function shaperLegacy(p) {
    var l = SIM.legacyFrom(p);
    return S && S.shaperLegacyX2 ? SIM.legacyX2(l) : l;
  }
  function shaperLegacyBtn(nl) {
    if (!SIM.LOW_ADS || !nl || S.shaperLegacyX2 || !shaperAdsOn()) return "";
    if (!(nl.ovr || nl.talent || nl.guanxi || nl.money)) return "";
    return shaperAdBtn("legacy-x2", "遗产翻倍");
  }
  function shaperLegacyX2() {
    shaperLowAd(function () {
      if (!S || S.phase !== "summary" || S.shaperLegacyX2) return false;
      S.shaperLegacyX2 = true;
      return true;
    }, "遗产翻倍了，下一世带走双份", null, null, "legacy-x2");
  }

  /* 结局差一点 / 结局线索 */
  var SHAPER_NEAR = {
    legend: function (p) { return [[p.maxOvr, 88, "ovr"], [p.bigTrophies, 3, "座大赛奖杯"], [p.top5Seasons, 5, "个五大联赛赛季"]]; },
    cr7: function (p) { return [[p.maxOvr, 90, "ovr"], [p.apps, 1000, "场"], [p.age, 40, "age"]]; },
    euro: function (p) { return [[p.top5Seasons, 6, "个五大联赛赛季"], [p.maxOvr, 74, "ovr"]]; },
    natscorer: function (p) { return p.posGroup === "gk" ? [[p.natCs, 22, "场国家队零封"]] : [[p.natGoals, 22, "个国家队进球"]]; },
    asiaking: function (p) { return p.award(D.AWARDS.afcpoy) >= 1 ? [[p.award(D.AWARDS.afcpoy), 2, "次亚洲足球先生"]] : null; },
    uncrowned: function (p) { return p.trophies === 0 ? [[p.maxOvr, 82, "ovr"]] : null; },
    wall: function (p) { return p.posGroup === "gk" ? [[p.caps, 30, "场国家队"]] : null; },
    shutout: function (p) { return p.posGroup === "gk" ? [[p.cs, 301, "场零封"]] : null; },
    sniper: function (p) { return p.posGroup !== "gk" ? [[p.goals, 524, "个进球"]] : null; },
    poacher: function (p) { return p.posGroup === "att" ? [[p.goals, 467, "个进球"]] : null; },
    maestro: function (p) { return p.posGroup === "mid" ? [[p.assists, 289, "次助攻"]] : null; },
    stopper: function (p) { return p.posGroup === "def" ? [[p.apps, 838, "场"]] : null; },
    statue: function (p) { return [[p.age, 33, "age"], [p.homeSeasons, 10, "个赛季（同一家）"], [p.homeApps, 400, "场（同一家）"],
      [p.homeTrophies, 3, "座奖杯（同一家）"], [p.fame, 55, "fame"]]; },
    bigfish: function (p) { return p.top5Seasons <= 2 ? [[p.trophies, 9, "座奖杯"]] : null; },
    money: function (p) { return p.top5Seasons <= 1 ? [[p.careerEarnings, 10000, "earn"]] : null; },
    iron: function (p) { return [[p.caps, 30, "场国家队"]]; },
    evergreen: function (p) { return p.appsPerSeason >= 8 && p.maxOvr < 85 ? [[p.age, 41, "age"]] : null; },
    bench: function (p) { return p.appsPerSeason < 16 ? [[p.seasons, 10, "个赛季"]] : null; },
    rich: function (p) { return p.trophies <= 2 ? [[p.money, 5000, "cash"]] : null; },
    ironman: function (p) { return [[p.apps, 780, "场"], [p.seasons, 17, "个赛季"]]; },
    journey: function (p) { return [[p.clubs, 5, "家俱乐部"]]; },
    onetown: function (p) { return p.clubs <= 2 ? [[p.seasons, 12, "个赛季"]] : null; },
    grind: function (p) { return [[p.lowSeasons, 8, "个低级别联赛赛季"]]; },
    clean: function (p) { return [[p.clean, 70, "clean"], [p.seasons, 14, "个赛季"]]; },
    capped: function (p) { return [[p.caps, 5, "场国家队"]]; }
  };
  function shaperNearSay(t) {
    var d = Math.ceil(t[1] - t[0]);
    return t[2] === "ovr" ? "巅峰能力 " + d + " 分" : t[2] === "age" ? "多踢 " + d + " 年"
      : t[2] === "fame" ? "名气 " + d : t[2] === "clean" ? "清白 " + d
      : t[2] === "earn" ? "生涯收入 " + fmtMoney(d) : t[2] === "cash" ? "身家 " + fmtMoney(d) : d + " " + t[2];
  }
  function shaperNearList(p) {
    if (S.endReason === "青训淘汰") return [];
    var seen = {};
    archiveList().forEach(function (r) { archiveEndings(r).forEach(function (id) { seen[id] = 1; }); });
    (S.endingsAll || []).forEach(function (id) { seen[id] = 1; });
    var out = [];
    D.ENDINGS.forEach(function (e) {
      var f = SHAPER_NEAR[e.id], terms = f && !seen[e.id] ? f(p) : null;
      if (!terms) return;
      var miss = terms.filter(function (t) { return t[0] < t[1]; });
      if (!miss.length) return;
      var score = 0;
      miss.forEach(function (t) { score += (t[1] - t[0]) / t[1] * (t[2] === "ovr" ? 3 : 1); });
      if (score <= .4) out.push({ e: e, score: score, parts: miss.map(shaperNearSay) });
    });
    return out.sort(function (a, b) { return a.score - b.score; });
  }
  function shaperNearHtml(p, g) {
    var list = shaperNearList(p);
    if (!list.length) return "";
    var shown = Math.min(list.length, 1 + (S.shaperClues || 0), 3);
    var h = '<div class="shaper-near"><div class="shaper-near-h">差一点</div>' + list.slice(0, shown).map(function (x) {
      return '<div class="shaper-near-row">离「<b>' + esc(D.endingView(x.e, g).title) + '</b>」只差 ' + esc(x.parts.join(" · ")) + '</div>';
    }).join("");
    if (shown < list.length && shown < 3 && shaperAdsOn()) h += shaperAdBtn("near-clue", "再看一条结局线索");
    return h + '</div>';
  }
  function shaperNearClue() {
    shaperLowAd(function () {
      if (!S || S.phase !== "summary") return false;
      S.shaperClues = (S.shaperClues || 0) + 1;
      return true;
    }, "又一条线索", null, null, "near-clue");
  }

  function shaperBonusCount() {
    // Old saves only recorded the last claimed age; reserve one use for that claim.
    var count = Number(S.shaperBonusCount);
    return Math.min(3, Math.max(0, Number.isFinite(count) ? Math.floor(count) : S.shaperBonusAge != null ? 1 : 0));
  }
  function shaperTrainingGain() { return Math.max(0, Math.min(99 - S.ovr, S.ovr >= 80 ? .5 : 1)); }
  function shaperBonusPanel() {
    if (!window.SHAPER_ADS || !SHAPER_ADS.available() || !S || S.phase === "summary") return "";
    var used = S.shaperBonusAge === S.age, remaining = 3 - shaperBonusCount();
    return '<section class="shaper-bonus panel"><h3>生涯加成</h3>' +
      '<p>本局还剩 ' + remaining + ' / 3 次，每一岁最多一次。自愿观看，不影响正常游玩。</p>' +
      '<div class="shaper-bonus-actions"><button class="btn btn-primary" data-act="bonus-training" ' + (used || !remaining || shaperBonusBusy || shaperVideoBusy() || !shaperTrainingGain() ? 'disabled' : '') + '>看视频专项加练 · 球技 +' + Number(shaperTrainingGain().toFixed(2)) + '</button></div>' +
      '<small>' + (shaperBonusBusy || shaperVideoBusy() ? '视频加载中……' : !remaining ? '本局加成次数用完了' : used ? '这一岁已领过，长一岁再来' : '看完才能领；球技到 80 后，每次加练只加 0.5 点') + '</small></section>';
  }
  function shaperClaimBonus() {
    if (shaperBonusBusy || shaperVideoBusy() || !S || S.phase === "summary" || S.shaperBonusAge === S.age || shaperBonusCount() >= 3) return;
    if (!shaperTrainingGain()) return;
    var state = S, age = S.age;
    shaperBonusBusy = true; renderCareer();
    SHAPER_ADS.reward({ failText: "视频没看完，这次没有球技加成", source: "bonus-training" }).then(function (ok) {
      if (!ok || S !== state || S.age !== age || S.phase === "summary" || S.shaperBonusAge === age || shaperBonusCount() >= 3) return;
      S.ovr += shaperTrainingGain(); S.maxOvr = Math.max(S.maxOvr || 0, S.ovr);
      S.shaperBonusCount = shaperBonusCount() + 1;
      S.shaperBonusAge = age; save(); toast("生涯加成已到账");
    }).catch(function () { toast("视频没看完，稍后再试"); }).then(function () {
      shaperBonusBusy = false;
      if (S === state && VIEW === "view-career") renderCareer();
    });
  }
  document.addEventListener("shaper-profile", function () {
    if (VIEW === "view-identity" && IDENTITY) renderStep();
    else if (VIEW === "view-career" && S) renderCareer();
  });
  document.addEventListener("shaper-crests", function () {
    if (VIEW === "view-identity" && IDENTITY) renderStep();
    else if (VIEW === "view-career" && S) renderCareer();
  });
  function renderCareer() {
    var prev = PREV;
    show("view-career");
    SHAPER_SET_HTML($("career-root"), '<div class="career-grid">' +
        '<div class="col-a">' + leftColumn() + shaperBonusPanel() + '</div>' +
        '<div class="col-b">' + rightColumn() + '</div>' +
        '<div class="col-c">' + eventBlock() + '</div>' +
      '</div>');
    animateFrom(prev);
    settleCareerViewport();
    PREV = snapshotNums();
    /* 新手教程。只在这一屏有抉择卡时才开 —— 战报、结算这些状态没有可讲的块。
       重绘会把教程描边的那几个节点整个换掉，所以每轮都让教程重新挂一次；
       教程自己负责判断「是否还在走」。 */
    if (window.GYRS_TUTORIAL) {
      window.GYRS_TUTORIAL.maybeStart();
      window.GYRS_TUTORIAL.refresh();
    }
    /* 小游戏的 DOM 刚被重画过，重新挂一次（没有 host 时函数自己会退出）。 */
    shaperKickMount();
  }

  /* 时间线在手机上是个限高的滚动块。每次重绘都是新节点，滚动位置归零。
     把「当前」那一行顶到可视区的**底部**，不是中间 —— 上面是走过的那些年，
     下面全是还没到的空年份。居中的话半屏都是灰格子，真正想看的履历反而滚出去了。 */
  /* 时间线归位和抉择区跟随共用一帧测量，避免 DOM 重建后同步触发布局，
     随后又在下一帧重复测量整页。抉择区在最下面，选完一次会长出结果和「继续」，块变高，按钮可能被顶到屏幕外。
     这里只补最小的一段滚动，让它的底边贴着可视区下沿 —— 注意是「补一段」，
     不是滚回顶部：整页归零那种做法，每做一次抉择就把人踢回球员卡，
     刚发生的事全在屏幕下面看不见。 */
  function settleCareerViewport() {
    if (typeof requestAnimationFrame !== "function" || !window.scrollBy) return;
    requestAnimationFrame(function () {
      var box = qs(".tl-scroll"), now = box && box.querySelector && box.querySelector(".tl-row.now");
      if (now && now.getBoundingClientRect && box.getBoundingClientRect) {
        var br = box.getBoundingClientRect(), nr = now.getBoundingClientRect();
        box.scrollTop = Math.max(0, box.scrollTop + (nr.bottom - br.bottom) + 4);
      }
      var el = qs(".col-c .event");
      if (!el || !el.getBoundingClientRect) return;
      var r = el.getBoundingClientRect();
      var vh = window.innerHeight || 0;
      var over = r.bottom - vh + 12;
      // 块本身比一屏还高就别追了，追了反而把标题顶出去
      if (over <= 4 || r.height >= vh - 40) return;
      // scrollBy 的对象参数（连带 behavior:smooth）老 Safari 不认，传进去等于没滚。
      // 认不认看 scroll-behavior 这个 CSS 属性在不在，不在就用两个数的老写法。
      var smooth = "scrollBehavior" in document.documentElement.style && !reducedMotion();
      if (smooth) window.scrollBy({ top: over, left: 0, behavior: "smooth" });
      else window.scrollBy(0, over);
    });
  }

  function render() {
    if (!S) { show("view-intro"); return; }
    if (S.phase === "summary") { show("view-summary"); renderSummary(); return; }
    renderCareer();
  }

  /* ==================== 交互 ==================== */

  // 抽签落定（或压根没抽签）之后才真正结算：结果文案、属性变化、存档
  function finishEvent(res) {
    SIM.commitEvent(res);
    save(); renderCareer();
  }

  /* 抉择本身在 SIM 里，这一层只多做一件事：把抽签那一下演出来。
     所以随机事件要拆成 resolve（掷完，但先不落账）→ 演 → commit 两段；
     其余几种 pending 没什么可演的，直接交给 SIM.choose 一步到位。 */
  function onOption(key) {
    var pd = S.pending;
    if (!pd) return;

    if (pd.type === "random") {
      if (pd.result || ROLLING || pd.kick) return;
      /* 挂小游戏的选项不掷骰：交给引擎先把 pending.kick 摆好，
         再由这张卡上的「停绿区」决定结果。 */
      if (SIM.kickOpt(key)) { if (SIM.choose(key)) { save(); renderCareer(); } return; }
      var r = SIM.resolveEvent(key);
      if (r === null) return nextStep();          // 事件已不在库里（改过事件表的老存档）
      if (!r) return;                             // 选项号不对，什么都别做
      // 概率是 0 或 1 的（比如名声够高时的反腐风险）没什么可抽的，别演。
      // 系统里关了动效的、以及无头环境（没有 rAF）也直接给结果。
      var worth = r.roll && r.roll.p > .005 && r.roll.p < .995 &&
        typeof requestAnimationFrame === "function" && !reducedMotion();
      if (!worth) return finishEvent(r.res);

      // 抽签这一段故意不 save：中途刷新就当这一下没点过。
      // rngState 也还没落盘，重来一次掷出来的是同一个结果，种子该复现还是复现。
      var sides = rollSides(r.opt, r.roll);
      pd.roll = { p: sides.p, ok: r.roll.ok, a: sides.a, b: sides.b, spinning: true };
      ROLLING = true;
      renderCareer();
      spinRoulette(function () {
        ROLLING = false;
        if (S.pending && S.pending.roll) S.pending.roll.spinning = false;
        finishEvent(r.res);
      });
      return;
    }

    if (SIM.choose(key)) { save(); renderAuto(); }
  }

  function onContinue() {
    SIM.cont();
    save(); renderAuto();
  }

  /* 首页那个种子输入框里填的东西。留空 → null（外面随一颗）。

     不做「必须是数字」的校验：`rngState` 是 `hashStr(String(seed))` 现算的，
     任何字符串都是一颗合法的种子。全是数字的就转成数字存，纯粹为了让
     存档里记下的种子长得规整一点 —— "123" 和 123 哈希出来是同一个数。 */


  /* 种子本地随。以前这儿要先跟服务端领一颗（自己挑种子等于挑结局，
     而服务端要拿它做重放校验），现在没这回事了，直接随。
     done 回调保留着不是摆设 —— 调用方是按「开局可能要等一下」写的，
     签名改了那边也得跟着改，没必要。 */
  var shaperStarting = false;
  function startCareer(done) {
    if (shaperStarting) return;
    if (!window.LAMPS_SDK) return startCareerChecked(done);
    shaperStarting = true;
    var ident = JSON.stringify(IDENTITY), step = IDENT_STEP, btn = $("btn-next");
    var btnText = btn && btn.textContent;
    if (btn) { btn.disabled = true; btn.textContent = "正在核对身份…"; }
    SHAPER_PLATFORM.checkText(IDENTITY.name || "新秀", false).then(function () {
      if (ident !== JSON.stringify(IDENTITY) || step !== IDENT_STEP || VIEW !== "view-identity") {
        toast("身份已变，请重新确认开局"); return;
      }
      startCareerChecked(done);
    }).catch(function (e) { SHAPER_PLATFORM.say(e.message); }).then(function () {
      shaperStarting = false;
      if (btn) { btn.disabled = false; btn.textContent = btnText || "踏上生涯"; }
    });
  }
  function shaperChooseTalent(mode, ident, legacy, done) {
    var screen = document.createElement("div");
    screen.className = "shaper-talent-screen";
    screen.setAttribute("role", "dialog");
    screen.setAttribute("aria-modal", "true");
    screen.setAttribute("aria-label", "核对开局天赋");
    SHAPER_SET_HTML(screen, '<div class="modal"><h2>这一回，你的天赋</h2>' +
      '<p class="shaper-talent-value"></p>' +
      '<p>看完视频能重抽天赋，重新开一段生涯；身份不变。</p>' +
      '<button class="btn" data-talent="continue">就用这份天赋</button>' +
      '<button class="btn btn-primary" data-talent="reroll">看视频重抽</button></div>');
    var keep = screen.querySelector('[data-talent="continue"]');
    var roll = screen.querySelector('[data-talent="reroll"]');
    var value = screen.querySelector(".shaper-talent-value");

    function render() {
      value.textContent = "强过 " + Math.round(S.talentRoll * 100) + "% 的同龄人";

    }
    roll.classList.toggle("hidden", !SHAPER_ADS.available());
    keep.addEventListener("click", function () {
      if (keep.disabled) return;
      S.shaperTalentPending = false; save();
      screen.remove(); nextStep(); if (done) done(S);
    });
    roll.addEventListener("click", function () {
      if (roll.disabled) return;
      roll.disabled = keep.disabled = true;
      roll.textContent = "视频加载中……";
      SHAPER_ADS.reward({ failText: "视频没看完，这次不能重抽", source: "talent-reroll" }).then(function (ok) {
        if (ok) {
          var seed = Math.floor(Math.random() * 1e9);
          if (String(seed) === String(S.seed)) seed = (seed + 1) % 1e9;
          S = SIM.newState(mode, ident, seed, legacy);
          S.maxOvr = S.ovr; S.rid = null; S.shaperTalentPending = true; save(); render();
        }
      }).catch(function () {
        toast("重抽没完成，请再试");
      }).then(function () {
        roll.disabled = keep.disabled = false; roll.textContent = "看视频重抽";
      });
    });
    render(); document.body.appendChild(screen); keep.focus();
  }
  function startCareerChecked(done) {
    PREV = null;
    var mode = lsGet("mode", "normal"), ident = IDENTITY;
    myPid();                                   // 只为了把老玩家标记落到 SHAPER_STORAGE
    /* 待生效的遗产：结算页点过「下一世」才有，用掉就清。
       放在 SHAPER_STORAGE 而不是内存里，是因为中间要走完整个身份流程 ——
       选出身、选位置、填名字，玩家中途刷新页面很正常。 */
    var legacy = pendingLegacy();
    clearLegacy();
    /* 种子在这一步才定：点「开始生涯」之后还要走完整个身份流程，中间玩家
       可能回首页改一次，以真正开局这一刻输入框里的东西为准。

       用掉就清空。留着的话下一局会不声不响地走出同一段人生 ——
       那是「我明明重开了怎么一模一样」这类问题的经典来源。 */
    var seed = Math.floor(Math.random() * 1e9);
    S = SIM.newState(mode, ident, seed, legacy);
    /* 记住这一身份，下一局的身份页直接填好。作弊局不记 —— 作弊码是
       「名字 + 出身 + 号码」三样凑齐，记住其中两样的话，玩家哪天随手选回
       山东就又进了作弊局，而他根本不知道自己按下了什么。 */
    if (!S.cheat) rememberIdentity(ident);
    S.maxOvr = S.ovr;
    S.rid = null;
    S.shaperTalentPending = true;
    save();
    shaperChooseTalent(mode, ident, legacy, done);
  }

  /* 丢掉当前这一局，回到身份流程。结算页的「再来一次」和生涯页的「从头来过」
     走的是同一条路：存档清掉、S 置空、SIM 解绑。 */
  function confirmDialog(msg) {
    return new Promise(function (resolve) {
      var ov = $("confirm-modal"), txt = $("confirm-txt"),
          ok = $("confirm-ok"), cancel = $("confirm-cancel");
      if (!ov || !txt || !ok || !cancel) { resolve(false); return; }
      txt.textContent = msg;
      ov.classList.remove("hidden");
      function cleanup() {
        ok.removeEventListener("click", onOk);
        cancel.removeEventListener("click", onCancel);
        ov.classList.add("hidden");
      }
      function onOk() { cleanup(); resolve(true); }
      function onCancel() { cleanup(); resolve(false); }
      ok.addEventListener("click", onOk);
      cancel.addEventListener("click", onCancel);
    });
  }

  function shaperResume(sv) {
    S = sv; SIM.attach(S);
    // 兼容旧版尚未确认天赋的开局档，不重掷、不改变种子。
    if (S.shaperTalentPending || (S.shaperTalentPending == null && S.phase === "youth" && S.step === 0 && !(S.choices || []).length)) {
      show("view-intro");
      shaperChooseTalent(S.mode, {name:S.name, number:S.number, foot:S.foot, pos:S.pos,
        origin:originById(S.originId), dreamId:S.dreamId}, S.legacy);
    } else render();
  }

  function restartHome() {
    ROLLING = false;
    clearSave();
    S = null; SIM.attach(null);
    show("view-intro");
  }

  function startOver() {
    ROLLING = false;
    clearSave();
    S = null; SIM.attach(null);
    initIdentity();
  }

  /* 上一次填的名字、号码、惯用脚。用户的原话是「每次玩我都要再改一次名，
     有点麻烦了」—— 一世换一个名字是设定，但「叫什么」这件事玩家心里早定了，
     每局重填六个字纯粹是手续。

     只记这三样：名字、号码、惯用脚是「我想扮演谁」，一次定终身；
     出身和位置是**这一世**投胎投到哪儿、站哪儿，那两样每局都该重选，
     记住它们等于把身份流程整个跳过，那就不是省事是抽走了开局。

     心仪球队也不记，虽然它一眼看上去像「名字」那一类。用户的原话是
     「一个尤文球迷下一世还是尤文球迷？这个不用，也许就不是了」——
     下一世是另一个人，他小时候在电视上先看到谁，本来就该重新掷一次。

     读回来的东西一律当不可信处理（SHAPER_STORAGE 是玩家能改的）：名字截到 10 个字、
     空的退回默认，号码夹在 1-99，惯用脚只认 left/right。 */
  function savedIdentity() {
    var d = lsGet("ident", null);
    if (!d || typeof d !== "object") d = {};
    var nm = typeof d.name === "string" ? d.name.trim().slice(0, 10) : "";
    return {
      name: nm || "李亦非",
      number: clamp(parseInt(d.number, 10) || 10, 1, 99),
      foot: d.foot === "left" ? "left" : "right",
      // 心仪球队每局重选，理由写在上面那段注释里
      dreamId: null,
      pos: "ST", origin: ORIGINS[0]
    };
  }
  function rememberIdentity(id) {
    if (!id) return;
    lsSet("ident", { name: id.name, number: id.number, foot: id.foot });
  }

  function initIdentity() {
    IDENTITY = savedIdentity();
    IDENT_STEP = 0;
    show("view-identity");
    renderStep();
  }

  /* ==================== 事件绑定 ==================== */

  var SEG_NOTE = {
    long: "每季一次抉择，最细也最长",
    normal: "两季一次抉择，节奏适中",
    express: "三季一次抉择，一局二十分钟"
  };

  /* 页脚那行「感谢支持：」。数据在 supporters.js（`tools/import-supporters.js`
     从爱发电导出的 CSV 生成）。**只印昵称**：金额是人家的私事，摆出来还会把
     「支持」变成排行榜；留言也不印 —— 有人写了长长一段、有人一个字没写，
     摆在一起就成了「有的一大块、有的一个名字」的参差，而这份名单上
     每个人的分量应该一样。

     名单空（文件没加载、或者一条都没有）时整行收起来：
     一个后面什么都没有的「感谢支持：」比不写更难看。
     它跟着页脚走，所以全站都在 —— 就一行小字，不占地方。 */
  function renderThanks() {
    var list = window.SUPPORTERS || [];
    if (!list.length) return;              // 一直保持 index.html 里那个 hidden
    /* 分隔符连着两边的空格一起放在 span 外面 —— 这是这行字唯一的换行机会：
       昵称自己 nowrap（「无名球迷 RMeh」不能从中间断开），
       span 与 span 之间又没有空白的话，浏览器会把整串名字当成一个长词，
       一路冲出屏幕右边。点是灰的、名字是亮的，颜色差正好也把两者分开。 */
    SHAPER_SET_HTML($("thanks-row"), list.map(function (s) {
      return '<span class="thx">' + esc(s.name) + '</span>';
    }).join(" · "));
    $("thanks").classList.remove("hidden");
  }

  /* 更新公告的两处渲染，数据都来自上面那个 NEWS。

     首页只有一行，格式固定：「更新公告 8/17 更新联赛奖杯」，永远是最新那一条。
     点开才是按日期分的全文。为什么首页不列日期清单：日期会越攒越多，
     首页不该跟着长；而且公告在回访时已经自动弹过一次，那行的任务只是留个回头的入口。

     两种日期写法都从 "2026-08-17" 现拆：首页用短的 8/17，弹窗里用「8 月 17 日」。
     不另存中文写法 —— 存两份就会有一份忘了改。 */
  function newsDate(iso) {
    var m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(iso);
    return +m[2] + " 月 " + +m[3] + " 日";
  }

  function newsShort(iso) {
    var m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? +m[2] + "/" + +m[3] : String(iso);
  }

  function renderNews() {
    if (!NEWS.length) return;

    // ---- 首页：固定一行，只有最新那次 ----
    var top = NEWS[0];
    $("home-news-label").textContent = "开服公告";
    $("home-news-day").textContent = newsShort(top.date);
    $("home-news-sum").textContent = top.sum || "";
    $("home-news").classList.remove("hidden");

    /* ---- 弹窗：每次更新一行，长相跟首页那行一样（日期 + 浓缩 + 箭头），
           点行才展开这一次的详细条目。

           为什么最新那条默认展开：这个弹窗在回访时是自动弹出来的，弹出来的
           理由就是「有新东西」—— 全收起的话，人得再点一下才读得到刚更新的内容，
           那一下没有任何意义。往下的历史才是默认收着的。

           「发布」那条没有详细条目，就不给箭头也点不开 —— 给了箭头点下去
           什么都不展开，比没有箭头更让人困惑。 ---- */
    setSafeMarkup($("news-body"), NEWS.map(function (g, i) {
      var has = g.items.length > 0;
      var open = has && i === 0;
      var cls = "btn news-row" + (open ? " open" : "") + (has ? "" : " news-row-flat");
      var attr = has ? ' data-news-i="' + i + '"' : "";
      return '<div class="news-group">' +
        '<button class="' + cls + '"' + attr + '>' +
          '<span class="news-row-day">' + esc(newsDate(g.date)) + '</span>' +
          '<span class="news-row-sum">' + esc(g.sum || "") + '</span>' +
          (has ? '<span class="news-row-arrow" aria-hidden="true">→</span>' : '') +
        '</button>' +
        (has
          ? '<ul class="news-list' + (open ? "" : " hidden") + '" data-news-body="' + i + '">' +
              g.items.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join("") +
            '</ul>'
          : '') +
        '</div>';
    }).join(""));
  }

  function bind() {
    SHAPER_SET_HTML($("hero-art"), heroArt());

    /* 首页的「家底」。这几个数全部现算 —— 写死在 HTML 里的话，
       加一条结局、加一批球队就对不上了，而首页上的假数字比没有数字更糟。
       只放四个：再多就成了参数表，首页要的是「这里头有东西」这一个印象。 */
    SHAPER_SET_HTML($("intro-facts"), [
      [EVENTS.length, "个事件"],
      [D.ENDINGS.length, "条结局"],
      [D.TEAMS.length, "支球队"],
      ["12", "岁开踢"]
    ].map(function (f) {
      return '<li><b>' + f[0] + '</b><span>' + esc(f[1]) + '</span></li>';
    }).join(""));

    renderThanks();
    renderNews();

    $("btn-help").addEventListener("click", function () { $("help-modal").classList.remove("hidden"); });

    // 首页那一行，点开就是全部日期的公告
    $("home-news").addEventListener("click", function () {
      $("news-modal").classList.remove("hidden");
    });

    /* 弹窗里点某一次更新，展开/收起它的详细条目。绑在 #news-body 上而不是每行 ——
       那些行是 renderNews 现生成的，逐个绑的话每次重渲染都要重新绑一遍。 */
    $("news-body").addEventListener("click", function (e) {
      var row = e.target.closest && e.target.closest("[data-news-i]");
      if (!row) return;
      var body = $("news-body").querySelector(
        '[data-news-body="' + row.getAttribute("data-news-i") + '"]');
      if (!body) return;
      var willOpen = body.classList.contains("hidden");
      body.classList.toggle("hidden", !willOpen);
      row.classList.toggle("open", willOpen);
    });
    document.addEventListener("click", function (e) {
      var c = e.target.getAttribute && e.target.getAttribute("data-close");
      if (c) $(c).classList.add("hidden");
      if (e.target.classList && e.target.classList.contains("overlay")) e.target.classList.add("hidden");
    });

    /* —— 总结卡弹窗 —— */
    var nameBox = $("share-name");
    if (nameBox) nameBox.addEventListener("click", function () {
      shareShowName = nameBox.getAttribute("aria-checked") !== "true";
      nameBox.setAttribute("aria-checked", shareShowName ? "true" : "false");
      drawShareCard();
    });

    var acts = $("share-modal");
    if (acts) acts.addEventListener("click", function (e) {
      /* 卡片底下的「接着这一世投胎」。总结卡弹窗在 #app 外面，#app 上那套
         data-act 分发够不着它，所以这一条走这儿 —— 跟保存键共用一个监听，
         别在同一个元素上叠两条 click：真 DOM 里两条都会触发，
         但假 DOM（tools 下那几个体检脚本用的）一个元素一种事件只留最后一条，
         叠着写会让先绑的那条在测试里静默失踪。 */
      /* 换一条结局印在卡上。换完要重画。 */
      var ep = e.target.closest && e.target.closest("[data-ep]");
      if (ep) {
        var pick = CARD && CARD.endingChoices &&
          CARD.endingChoices[Number(ep.getAttribute("data-ep"))];
        if (!pick || !CARD) return;
        CARD.endingTitle = pick.title;
        renderEndingPick(CARD);
        return drawShareCard(CARD);
      }
      var nl = e.target.closest && e.target.closest('[data-act="card-next-life"]');
      if (nl) {
        var activeSave = loadSave();
        if (activeSave && activeSave.phase !== "summary") {
          toast("还有一局未结束，请先继续这一局，或在生涯中选择看视频重开一局");
          return;
        }
        var l = CARD && CARD.legacy;
        if (!l) return;
        setLegacy(l);
        $("share-modal").classList.add("hidden");
        toast("第 " + l.gen + " 世，重新投一次胎");
        return startOver();
      }
    });

    $("brand-home").addEventListener("click", function () {
      if (S && S.phase !== "summary") {
        confirmDialog("回首页会保留当前存档，确定吗？").then(function (ok) { if (ok) show("view-intro"); });
        return;
      }
      show("view-intro");
    });

    $("mode-seg").addEventListener("click", function (e) {
      var b = e.target.closest("[data-mode]");
      if (!b) return;
      var m = b.getAttribute("data-mode");
      Array.prototype.forEach.call(this.children, function (c) { c.classList.toggle("selected", c === b); });
      lsSet("mode", m);
      $("seg-note").textContent = SEG_NOTE[m];
    });
    var savedMode = lsGet("mode", "normal");
    Array.prototype.forEach.call($("mode-seg").children, function (c) {
      c.classList.toggle("selected", c.getAttribute("data-mode") === savedMode);
    });
    $("seg-note").textContent = SEG_NOTE[savedMode] || SEG_NOTE.normal;

    $("btn-start").addEventListener("click", function () {
      var sv = loadSave();
      if (sv && sv.phase !== "summary") return shaperResume(sv);
      initIdentity();
    });

        $("btn-back").addEventListener("click", function () {
      if (IDENT_STEP === 0) return show("view-intro");
      // 宽屏下第 2 步（身份）已经并进第 1 步，从心仪球队往回退要一次退两格
      IDENT_STEP -= (identWide() && IDENT_STEP === 3) ? 2 : 1;
      renderStep();
    });
    $("btn-next").addEventListener("click", function () {
      if (IDENT_STEP < STEPS.length - 1) {
        IDENT_STEP += (identWide() && IDENT_STEP === 1) ? 2 : 1;
        renderStep();
        return;
      }
      startCareer();
    });

    $("step-body").addEventListener("click", function (e) {
      var o = e.target.closest("[data-origin]");
      if (o) { IDENTITY.origin = originById(o.getAttribute("data-origin")); return renderStep(); }
      var p = e.target.closest("[data-pos]");
      if (p) { IDENTITY.pos = p.getAttribute("data-pos"); return renderStep(); }
      var f = e.target.closest("[data-foot]");
      if (f) { IDENTITY.foot = f.getAttribute("data-foot"); return renderStep(); }
      var n = e.target.closest("[data-num]");
      if (n) {
        IDENTITY.number = clamp(parseInt(n.getAttribute("data-num"), 10) || 10, 1, 99);
        return renderStep();
      }
      var dl = e.target.closest("[data-dreamlg]");
      if (dl) { DREAM_LG = dl.getAttribute("data-dreamlg"); return renderStep(); }
      var dm = e.target.closest("[data-dream]");
      if (dm) {
        var id = dm.getAttribute("data-dream");
        // 再点一次已选中的那支 = 取消，不用特地滚回去按「看缘分」
        IDENTITY.dreamId = (!id || id === IDENTITY.dreamId) ? null : id;
        return renderStep();
      }
    });
    $("app").addEventListener("click", function (e) {
      var opt = e.target.closest("[data-opt]");
      if (opt) return onOption(opt.getAttribute("data-opt"));
      var act = e.target.closest("[data-act]");
      if (!act) return;
      var a = act.getAttribute("data-act");
      if (a === "bonus-training") return shaperClaimBonus();
      if (a === "continue") return onContinue();
      /* 生成战报卡：只画一张卡并提示截图保存，不跳转、不发帖。 */
      if (a === "report-card") {
        if (window.GYRS_REPORT && GYRS_REPORT.open()) return;
        toast("这一期还没有可生成的战报");
        return;
      }
      /* 场上小游戏 */
      if (a === "kick-boost") return shaperClaimBoost();
      if (a === "kick-retry") return shaperKickRetry();
      if (a === "kick-accept") return shaperKickAccept();
      if (a === "big-again") return shaperBigAgain();
      /* 看视频权益（LOW_ADS） */
      if (a === "roll-boost") return shaperClaimBoost();
      if (a === "rechoose") return shaperRechoose();
      if (a === "appeal") return shaperAppeal();
      if (a === "youth-retry") return shaperYouthRetry();
      if (a === "more-offer") return shaperMoreOffer();
      if (a === "rehab") return shaperRehab();
      if (a === "legacy-x2") return shaperLegacyX2();
      if (a === "near-clue") return shaperNearClue();
      if (a === "restart") {
        // 抽签演到一半就别让人走，走了这一下的结果没落账，回来接着抽也没意义
        if (ROLLING) return;
        confirmDialog("这局不要了？看完视频会清掉存档并回首页；视频没看完，本局保留。").then(function (ok) {
          if (!ok) return;
          /* 广告闸。只有平台确认完播才清档回首页；没看完 / 播放失败 /
             另一条广告进行中都会保留本局 —— 细节在 shaper-ads.js。 */
          SHAPER_ADS.gate("restart", restartHome);
        });
        return;
      }
      if (a === "next-life") {
        // 遗产要在 startOver() 清存档之前算出来 —— 那一步会把 S 置空、SIM 解绑
        setLegacy(shaperLegacy(buildProfile()));
        return startOver();
      }
      // 「再开一局」是真的从头：把上一世可能留下的遗产也一并丢掉
      if (a === "replay") { clearLegacy(); return restartHome(); }
      /* 原来这里还有一条 share-friend：先弹卡再直接调平台 social.share。
         外发整条路删了，那个按钮和这个分支一起拿掉 —— 结算页现在只剩
          「生成总结卡」（看/调卡）这一个出口。 */
      if (a === "share") return openShare();

      if (a === "arc-back") return show("view-intro");
      if (a === "codex-back") return show("view-intro");
      if (a === "arc-clear") {
        confirmDialog("清空生涯档案？这些记录只存在这台设备上，清了找不回来。").then(function (ok) {
          if (!ok) return;
          archiveClear();
          toast("生涯档案已清除");
          openArchive();
        });
        return;
      }
    });

    // 档案里的一条 → 调出那一段的总结卡。单独绑，别和上面的 data-act 混在一起。
    $("view-archive").addEventListener("click", function (e) {
      if (!e.target.closest) return;
      if (e.target.closest("[data-act]")) return;
      var it = e.target.closest("[data-arc]");
      if (!it) return;
      openArchiveCard(parseInt(it.getAttribute("data-arc"), 10));
    });

    var arcBtn = $("btn-archive");
    if (arcBtn) arcBtn.addEventListener("click", openArchive);
    var cdxBtn = $("btn-codex");
    if (cdxBtn) cdxBtn.addEventListener("click", openCodex);
  }

  /* ==================== 启动 ==================== */

  document.addEventListener("DOMContentLoaded", function () {
    bind();
    var sv = loadSave();
    if (sv) shaperResume(sv);
    else show("view-intro");

    /* 更新公告只给老玩家弹一次。新玩家不需要看「出场数重定了」这种东西，
       直接把当前版本标成已读。

       「老」的判据是 SHAPER_STORAGE 里有没有上一局留下的痕迹（pid / 存档 / 选过的节奏），
       而不是照抄 zuyiba 的 seen_help —— 这站从来没写过那个键，
       拿它当依据的话这次每个回访的人都会被当成新玩家，公告一个人也看不到。 */
    var oldHand = lsGet("pid", null) || lsGet("save", null) || lsGet("mode", null);
    if (!oldHand) lsSet("news_ver", NEWS_VER);
    else if (lsGet("news_ver", "") !== NEWS_VER) {
      $("news-modal").classList.remove("hidden");
      lsSet("news_ver", NEWS_VER);
    }
  });

  /* 校验钩子：给 tools/ 下的离线脚本用（黄金样本、重放一致性）。
     浏览器里也挂着，但它只是把已有函数原样暴露出去，不改任何行为。
     服务端重放要验的就是「同样的 seed + 同样的选择序列，跑出同样的结局」，
     而那件事必须先能在 Node 里驱动一整段生涯，所以入口留在这儿。 */
  window.__SIMTEST = {
    origins: ORIGINS,
    modes: MODES,
    start: function (mode, identity, seed) {
      PREV = null;
      S = SIM.newState(mode, identity, seed);
      S.maxOvr = S.ovr;
      nextStep();
      return S;
    },
    state: function () { return S; },
    // 走完整的开局路径（含向服务端领种子），异步，给联调脚本用
    startOnline: function (mode, identity, done) {
      IDENTITY = identity;
      lsSet("mode", mode);
      startCareer(done);
    },
    option: function (key) { onOption(key); return S; },
    cont: function () { onContinue(); return S; },
    // 生涯档案那条路（写入去重、列表、点开调卡）没法靠跑生涯验，得能单独驱动
    render: function () { render(); return S; },
    showIntro: function () { show("view-intro"); },
    openArchive: function () { openArchive(); },
    // 结局图鉴：跟档案一样，没法靠跑生涯验，得能单独驱动
    openCodex: function () { openCodex(); },
    /* 身份流程的三步（选出身 / 选位置 / 起名字）。这三屏在正常流程里
       是玩家点出来的，脚本没法到达 —— 截图和改样式都要能单独驱动它。 */
    showIdentity: function (step, identity) {
      if (identity) IDENTITY = identity;
      IDENT_STEP = step || 0;
      show("view-identity");
      renderStep();
      return IDENTITY;
    },
    // 档案里点开一条 → 调出那一段的总结卡。返回 Promise（卡是异步画的）。
    arcCard: function (i) { openArchiveCard(i); return drawShareCard(); },
    // 当前这一局的总结卡（结算页那个「生成总结卡」按钮走的就是它）
    openShare: function () { return openShare(); },
    cardData: function () { return CARD; },
    // 总结卡的排版没法用断言验（是画出来的），只能画一张真的出来看。
    // 返回 Promise，图落在 #share-canvas 上。
    drawShare: function () { return drawShareCard(); }
  };
})();
