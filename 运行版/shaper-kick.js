/* ============================================================
   shaper-kick.js —— 操作小游戏（计划 2.4，第 5 批）
   ------------------------------------------------------------
   一根横条、一段绿区、一个来回扫的光标，点一下停住：
     停在深绿中心 = 完美，绿区里 = 成了，绿区外 = 没成。
   一个组件，九种叫法（射门 / 直塞 / 铲断 / 扑救 / 点球 / 扑点，第 6 批事件里又加了头球 / 任意球 / 长传），玩法一样。

   用户 2026-10-22 定：小游戏不掺概率，停在哪就是哪。关键战里这一脚直接定胜负，
   这场有多难全在绿区多宽 —— 宽度是引擎算好给的（SIM.kickInfo().w / .pw，换算见 sim.js 的 kickWidth），
   这里只管画、扫、判。结果交回给 game.js 的补丁（tools/shaper-product-patch.js），
   那边调 SIM.choose("perfect" / "hit" / "miss")，踢丢了先 SIM.kickMiss() 存档。

   没有「按概率替你踢」这条路：系统开了「减少动效」也照样扫光标（光标是玩法本身，不是装饰），
   没有 requestAnimationFrame 的环境退到 setTimeout。

   写 DOM 一律 createElement / textContent，不碰 innerHTML（包内自查会拦）。
   ============================================================ */
(function () {
  "use strict";

  var SWEEP = 1.0, SWEEP_FAST = .72;    // 光标从一头扫到另一头要几秒；世界杯决赛扫得更快
  var SHOW_MS = 700;                    // 停住以后亮多久结果再交回去
  var NEAR_MS = 100;                    // 「差一点」：停在绿区外面、离边这么多毫秒以内（第 7 批，计划 2.9）

  var PLAYS = {
    shot:    { name: "射门", verb: "起脚！", icon: "⚽" },
    pass:    { name: "直塞", verb: "传！",   icon: "🎯" },
    tackle:  { name: "铲断", verb: "铲！",   icon: "🦵" },
    save:    { name: "扑救", verb: "扑！",   icon: "🧤" },
    pen:     { name: "点球", verb: "罚！",   icon: "⚽" },
    pensave: { name: "扑点", verb: "扑！",   icon: "🧤" },
    header:  { name: "头球", verb: "顶！",   icon: "⚽" },
    free:    { name: "任意球", verb: "踢！", icon: "⚽" },
    long:    { name: "长传", verb: "传！",   icon: "🎯" }
  };
  var RESULT = {
    perfect: { shot: "完美！", pass: "完美！", tackle: "完美！", save: "完美！", pen: "完美！", pensave: "完美！",
      header: "完美！", free: "完美！", long: "完美！" },
    hit: { shot: "进了！", pass: "传到了！", tackle: "断下了！", save: "扑出了！", pen: "罚进了！", pensave: "扑出了！",
      header: "顶进了！", free: "进了！", long: "传到了！" },
    miss: { shot: "没进", pass: "被断了", tackle: "没断到", save: "没扑到", pen: "没罚进", pensave: "没扑到",
      header: "没顶到", free: "没进", long: "传丢了" }
  };

  var cur = null;        // 正在扫的那一个：{ box, cursor, x, c, w, pw, ... }
  var pinned = null;     // 测试用：钉住停在哪（0–1），null = 停在光标真实位置

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  var tick = typeof requestAnimationFrame === "function"
    ? function (f) { requestAnimationFrame(f); }
    : function (f) { setTimeout(function () { f(Date.now()); }, 16); };
  function judge(k, x) {
    var d = Math.abs(x - k.c);
    return d <= k.pw / 2 ? "perfect" : d <= k.w / 2 ? "hit" : "miss";
  }

  function frame(now) {
    var k = cur;
    if (!k || k.done) return;
    if (!document.body.contains(k.box)) { cur = null; return; }   // 生涯页重画掉了
    if (k.t0 == null) k.t0 = now;
    if (k.held != null) { tick(frame); return; }   // 手指按着：光标停在按下那一刻
    var t = (now - k.t0) / 1000 / k.sweep + k.phase;
    var m = t % 2;
    k.x = m < 1 ? m : 2 - m;
    k.cursor.style.left = (k.x * 100).toFixed(2) + "%";
    tick(frame);
  }

  function stop(k) {
    if (!k || k.done) return;
    k.done = true;
    if (pinned != null) k.x = pinned;
    else if (k.held != null) k.x = k.held;
    var res = judge(k, k.x);
    k.res = res;
    // 差一点：离绿区边多远，换算成光标要再走几毫秒（光标一个 sweep 秒扫过整条）
    k.nearMs = res === "miss" ? Math.round((Math.abs(k.x - k.c) - k.w / 2) * k.sweep * 1000) : null;
    var near = k.nearMs != null && k.nearMs <= NEAR_MS;
    k.cursor.style.left = (k.x * 100).toFixed(2) + "%";
    k.box.classList.add("is-" + res);
    if (near) k.box.classList.add("is-near");
    k.btn.disabled = true;
    k.note.textContent = (RESULT[res][k.play] || "") + (near ? " · 就差 " + Math.max(.01, k.nearMs / 1000).toFixed(2) + " 秒" : "");   // 不到 5 毫秒也写 0.01，「差 0.00 秒还算没进」像 bug
    if (cur === k) cur = null;
    setTimeout(function () { k.cb(res, { nearMs: k.nearMs }); }, SHOW_MS);
  }

  /* 画进 host（game.js 补丁留的那个空 div）。opt：
       play   shot / pass / tackle / save / pen / pensave / header / free / long
       w, pw  绿区、深绿占整条的比例（SIM.kickInfo() 给的）
       fast   世界杯决赛：光标扫得更快
       tip    横条上面那句提示（不给就是关键战那句「停在绿区就赢」）
     cb(res, info)：res 是 "perfect" / "hit" / "miss"，停住 SHOW_MS 之后才回调；
       info.nearMs 是没成的那一脚离绿区边差几毫秒（成了是 null） */
  function mount(host, opt, cb) {
    if (!host) return null;
    var P = PLAYS[opt.play] || PLAYS.shot;
    var w = Math.max(.01, Math.min(1, opt.w)), pw = Math.min(w, Math.max(.008, opt.pw || 0));
    var c = w / 2 + .04 + Math.random() * Math.max(0, 1 - w - .08);
    var k = {
      play: opt.play, w: w, pw: pw, c: c,
      x: Math.random(), phase: Math.random() * 2, sweep: opt.fast ? SWEEP_FAST : SWEEP, cb: cb
    };
    var box = el("div", "shaper-kick");
    box.setAttribute("data-play", opt.play);
    var head = el("div", "sk-head");
    head.appendChild(el("span", "sk-icon", P.icon));
    head.appendChild(el("b", "sk-name", P.name));
    head.appendChild(el("span", "sk-tip", opt.tip || "停在绿区就赢，停在外面就输"));
    box.appendChild(head);
    var bar = el("div", "sk-bar");
    var green = el("div", "sk-green");
    green.style.left = ((c - w / 2) * 100).toFixed(2) + "%";
    green.style.width = (w * 100).toFixed(2) + "%";
    var perfect = el("div", "sk-perfect");
    perfect.style.left = ((w - pw) / 2 / w * 100).toFixed(2) + "%";
    perfect.style.width = (pw / w * 100).toFixed(2) + "%";
    green.appendChild(perfect);
    bar.appendChild(green);
    var cursor = el("div", "sk-cursor");
    cursor.style.left = (k.x * 100).toFixed(2) + "%";
    bar.appendChild(cursor);
    box.appendChild(bar);
    var note = el("div", "sk-note", "");
    box.appendChild(note);
    var btn = el("button", "btn btn-primary sk-stop", P.verb);
    btn.type = "button";
    btn.setAttribute("data-play", opt.play);
    box.appendChild(btn);
    host.replaceChildren(box);

    k.box = box; k.cursor = cursor; k.btn = btn; k.note = note;
    btn.addEventListener("click", function () { stop(k); });
    // 点横条本身也算停：手指不用挪到按钮上。用 click 不用 pointerdown —— 埋点挂在 click 的 capture 上
    bar.addEventListener("click", function () { stop(k); });
    /* 但停在哪按「按下」那一刻算（2026-10-24 手机点触）：click 要等手指抬起才来，一下点按 80–120 毫秒，
       光标一秒扫一整条，等于白走 8–12%，比印 50% 的绿区（10%）还宽 —— 手机上明明按在绿区里也判没进。
       按下先把光标钉住，click 来了按钉住的位置判；手指滑走 / 被当成滚动（没有 click）就松开接着扫。 */
    function press(e) {
      if (k.done || e.button > 0) return;
      k.held = k.x;
    }
    function unhold() { setTimeout(function () { if (!k.done) k.held = null; }, 400); }
    [btn, bar].forEach(function (t) {
      t.addEventListener("pointerdown", press);
      t.addEventListener("pointerup", unhold);
      t.addEventListener("pointercancel", function () { if (!k.done) k.held = null; });
    });
    cur = k;
    tick(frame);
    return k;
  }

  /* 埋点要的：点「停」那一下（capture 监听先于按钮自己的处理）停下来会是什么结果、绿区多宽 */
  function peek() {
    var k = cur;
    if (!k) return null;
    return { result: judge(k, pinned != null ? pinned : k.held != null ? k.held : k.x), greenPct: Math.round(k.w * 1000) / 10 };
  }

  window.SHAPER_KICK = {
    mount: mount, peek: peek, PLAYS: PLAYS, NEAR_MS: NEAR_MS,
    // 测试用：钉住停在横条的哪个位置（0–1），null 取消
    pin: function (x) { pinned = typeof x === "number" ? x : null; },
    // 测试用：现在这一脚的绿区在哪（中心、宽、深绿宽）
    zone: function () { return cur ? { c: cur.c, w: cur.w, pw: cur.pw } : null; }
  };
})();
