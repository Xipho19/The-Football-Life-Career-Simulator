/* ============================================================
   shaper-ads.js —— 激励广告（Shaper 版专用）
   ------------------------------------------------------------
   跑在 game.js **前面**（由 shaper-boot.js 插进来）。

   平台侧只有一个能力，活动 / 作品 id 由父页面自己补齐（子页面不许编造）：
     LampsGame.showRewardedVideo({source})   拉起激励视频，完播后 ok:true
     经由 lamps-runtime.js 收口成 LAMPS_SDK.vatask.completeRewardVideo()

   skill（lamps-game-rewarded-video "9"）里的硬约束，下面每一条都落到了代码上：
     · 必须用户主动点击触发，禁止页面加载 / 循环 / 轮询 / 自动重试
     · 只允许走平台能力面，禁止直接调原生 Bridge、禁止自拼请求
     · 同一时间只允许一个流程，进行中必须禁用触发按钮
     · **只看父页面回的 ok**，ok 不是 true 就绝不发奖
     · code 2005 表示「激励视频进行中」，此时不重试、不发奖
     · 仅宿主 App 内生效；站外没有 vatask，入口整块不渲染

   ============================================================
   这一层最要紧的一条设计：**没看完就不许动玩家的存档**
   ------------------------------------------------------------
   「从头来过」会清掉当前这一局，是不可逆的。所以 gate() 只在
   「平台确认完播」这一种情况下放行：

     · 不在宿主 App 里（PC 预览、站外打开）—— 没有广告可看，直接放行
       （这是站外预览路径，不是「广告失败」）
     · 用户没看完就关掉 —— **不放行**，本局原样保留，弹出原因
     · 拉起失败 / 网络断 / 平台返回非 200 —— **不放行**，同上
     · 另一条广告正在进行 —— 不重试、不发奖，本局保留
     · 接口挂着不回话 —— 超时后不放行，本局保留

   以前是「无论结果如何都放行」，结果玩家看完提示「广告没看完」，
   人却被送回了主界面、这一局也没了 —— 提示和行为自相矛盾。
   ============================================================ */
(function () {
  "use strict";

  var TIMEOUT = 8000;      // 平台前端自己的请求超时也是 8000ms，对齐
  var VIDEO_TIMEOUT = 120000; // Promise 覆盖完整观看过程，不能按 8 秒网络请求截断。
  var running = false;     // 同一时间只允许一个激励视频流程（平台约束，两条路共用）
  var gateBusy = false;    // 重开那条闸自己的防连点标记，跟 running 分开记 —— 见 gate()

  function vatask() {
    try {
      /* 能力来源是 lamps-runtime.js 收口出来的 LAMPS_SDK（激励视频 -> LampsGame）。
         非宿主环境里 vatask 是 null，available() 随之返回 false，
         「看视频」入口整块不渲染 —— 见文件头那条规矩。 */
      var C = window.LAMPS_SDK;
      var v = C && C.vatask;
      return v && typeof v.completeRewardVideo === "function" ? v : null;
    } catch (e) { return null; }
  }

  /* 每个调用单独套超时。这条是从 Toy 版搬过来的教训：桥接层底下是一次
     postMessage 往返，对面不回话时 Promise **永远挂着**，不 reject。
     只保护握手是不够的，每一个调用都得自己带钟。 */
  function withTimeout(p, ms, label) {
    return new Promise(function (res) {
      var done = false;
      var t = setTimeout(function () {
        if (done) return;
        done = true;
        res({ ok: false, reason: "timeout", message: label + "等太久没回应" });
      }, ms);
      Promise.resolve(p).then(function (r) {
        if (done) return;
        done = true; clearTimeout(t);
        res({ ok: true, data: r });
      }, function (err) {
        if (done) return;
        done = true; clearTimeout(t);
        res({ ok: false, reason: "reject", message: (err && err.message) || String(err) });
      });
    });
  }

  /* 提示。game.js 自己有个 toast，有就用它 —— 样式和位置跟全站一致。
     兜底文案必须跟场景无关：这条函数同时服务「加能力」「重掷」「重开」，
     以前写死「这次没有重掷」，于是加能力失败时也会冒出「没有重掷」。 */
  function say(msg) {
    if (typeof msg !== "string" || /^(true|false|success|ok)$/i.test(msg.trim())) msg = "广告结果没确认，请再试一次";
    if (!msg) return;
    try {
      if (window.LYRS && typeof window.LYRS.toast === "function") return window.LYRS.toast(msg);
      if (typeof window.toast === "function") return window.toast(msg);
      if (window.SIM && typeof window.SIM.toast === "function") return window.SIM.toast(msg);
    } catch (e) {}
    if (window.console) console.log("[shaper-ads] " + msg);
  }

  /* 从平台返回里取一句能给玩家看的话。

     这里有个很坑的写法要避开：`result.message && result.message !== "success"`
     的结果是 **布尔值**，不是文案 —— 传进 say() 会被当成「没有文案」，
     最后统一兜底成「广告未确认完成」，场景文案全丢。所以要显式取出字符串。

     failText 是调用点给的场景文案（加能力 / 重掷 / 重开各一句）。
     宿主要是回的也是「要看完视频」这类通用约束，就用场景文案，
     这样加能力失败时不会冒出「重掷」字样。 */
  function messageOf(result, failText) {
    var m = result && typeof result.message === "string" ? result.message.trim() : "";
    if (!m || /^(true|false|success|ok)$/i.test(m)) return failText;
    if (/看完|完整观看|未完成|没看完/.test(m)) return failText;
    return m;
  }

  /* ------------------------------------------------------------
     gate(what, done)
     ------------------------------------------------------------
     放一条激励视频，然后**无论结果如何**都调 done()。

     what 只用来做提示文案和埋点，不影响流程。
     done 保证被调用且只被调用一次 —— 调用点（比如「从头来过」）
     把自己的后续动作整个交给它，不用再判断广告成没成。
     ------------------------------------------------------------ */
  function gate(what, done) {
    var fired = false, owned = false;
    var trigger = typeof document !== "undefined" && document.querySelector ? document.querySelector('[data-act="restart"]') : null;
    function unlock() {
      // 只清自己上的锁。原来这儿无条件清 running，会把另一条流程的锁一起解掉。
      if (owned) { gateBusy = false; running = false; }
      if (trigger) trigger.disabled = false;
    }
    function go() {
      if (fired) return;
      fired = true;
      unlock();
      try { done(); } catch (e) {
        if (window.console) console.error("[shaper-ads] 放行后出错", e);
      }
    }
    /* 不放行：保持当前这一局不动。清档是不可逆操作，
       「视频没看完也照样清」等于把玩家的存档当成了广告的筹码。 */
    function keep(msg) {
      if (fired) return;
      fired = true;
      unlock();
      say(msg);
    }

    var v = vatask();
    /* 不在 App 里：同步放行，连一帧都不耽误。
       这不是降级，是这条路上本来就没有广告 —— 站外调用平台会返回
       403 / APP_REQUIRED，拉也是白拉。 */
    if (!v) return go();

    /* 进行中不许再来一次。这条是 SKILL.md 明写的约束；
       实际也拦住了双击 —— 确认框点两下不会拉两条广告。

       两把锁分开记，但都不放行：清档前必须真的看完一条广告，
       不能用「别的流程占着」当理由跳过。 */
    if (running) return keep("还有一段视频没结束，这局先留着，稍后再试");
    if (gateBusy) return;   // 同一个确认框被连点两下：什么也不做，别叠着拉两条
    gateBusy = true; running = true; owned = true;
    if (trigger) trigger.disabled = true;

    withTimeout(Promise.resolve().then(function () { return v.completeRewardVideo(what); }), VIDEO_TIMEOUT, "激励视频").then(function (r) {
      if (!r.ok) {
        /* 超时，或者调用直接抛了。这两种情况下手里只有一个技术串
           （"user_cancel"、"激励视频超时" 这种），**不能直接甩给玩家看**。

           SKILL.md 说的「失败时使用返回的 message 提示用户」指的是
           平台响应体里的 message 字段（下面那一支），不是 JS 异常的 message。
           这儿只说人话，技术原因进控制台。 */
        if (window.console) console.warn("[shaper-ads] " + r.reason + ": " + r.message);
        return keep("广告没放出来，这局先留着，稍后再试");
      }
      var d = r.data || {};
      /* 平台返回的形状按 SKILL.md 是 { code, message, data }。
         只有 code 200 且 data.rewarded 才算完播。其余情况一律不放行 ——
         用户中途关掉视频却照样清档，是比「按钮没反应」严重得多的问题。 */
      var completed = !!(d.code === 200 && d.data && d.data.rewarded === true);
      if (!completed) {
        return keep(messageOf(d, "片子没看完，这局先留着"));
      }
      go();
    }, function () {
      keep("片子没放完，这局先留着");   // withTimeout 已经吃掉了 reject，这条是兜底的兜底
    });
  }

  /* 探一下这个环境有没有广告能力。给 UI 层用 ——
     决定「看视频重掷」这类**入口本身要不要渲染**。
     规矩是：拿不到就整块不渲染，而不是渲染出来点了没反应。 */
  function available() { return !!vatask(); }

  /* 重掷属于奖励，不能复用 restart gate。
     opts.failText 由调用点给出，保证「加能力」失败时不会提示「重掷」。 */
  function reward(opts) {
    opts = opts || {};
    var failText = opts.failText || "视频没看成，再试一次";
    var source = typeof opts.source === "string" ? opts.source : "";
    var v = vatask();
    if (!v) return Promise.resolve(false);
    /* 另一条广告正开着：给一句人话，别让按钮像坏了 */
    if (running) { say("还有一段视频没结束，稍后再试"); return Promise.resolve(false); }
    running = true;
    return withTimeout(Promise.resolve().then(function () { return v.completeRewardVideo(source); }), VIDEO_TIMEOUT, "激励视频")
      .then(function (r) {
        var result = r.data;
        window.SHAPER_ADS.lastReward = {
          transportOK: r.ok,
          code: result && typeof result.code === "number" ? result.code : null,
          rewarded: !!(result && result.code === 200 && result.data && result.data.rewarded === true)
        };
        if (result && result.code === 2005) {
          say("还有一段视频没结束，稍后再试");
          return false;
        }
        if (!r.ok || !result || result.code !== 200 || !result.data || result.data.rewarded !== true) {
          if (window.console && result && typeof result.message === "string") {
            console.warn("[shaper-ads] 平台返回：" + result.code + " " + result.message);
          }
          say(messageOf(result, failText));
          return false;
        }
        return state().then(function () { return true; });
      }).then(function (ok) { running = false; return ok; }, function () { running = false; return false; });
  }

  /* 剩余次数。只在用户点了之后查，不做轮询（SKILL.md 明令禁止）。 */
  function state() {
    var v = vatask();
    if (!v || typeof v.getActivityTaskState !== "function") {
      return Promise.resolve(null);
    }
    return withTimeout(Promise.resolve().then(function () { return v.getActivityTaskState(); }), TIMEOUT, "进度查询")
      .then(function (r) { return r.ok ? r.data : null; });
  }

  window.SHAPER_ADS = {
    gate: gate,
    available: available,
    busy: function () { return running; },
    state: state,
    reward: reward,
  };
})();
