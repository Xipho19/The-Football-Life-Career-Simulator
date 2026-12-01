/* ==================== 新手教程 ====================

   五步「球探笔记」。前两步讲清楚页面，第三步开始不再只是看：
   教程会等高亮区域里的真实操作 —— 玩家自己点一个选项、自己点「继续」，
   教程才往下走。这样新玩家不是读完几段字就被丢进生涯，而是真的做过一遍。

   为什么单独一个文件：教程只关心「页面上有没有这些块」，
   不读也不改存档和模拟状态。game.js 只在生涯页渲染和切页处各留一行钩子，
   以后改教程、删教程都不会碰到主流程。

   教程不代替玩家做决定：点选项、点继续，都是玩家自己的点击，
   结算和存档仍然由 game.js / sim.js 原样处理。 */
(function () {
  "use strict";

  var DONE_KEY = "tutor_v1";          // 存进 SHAPER_STORAGE 时会带 gyrs_ 前缀
  var PREFIX = "gyrs_";

  var STEPS = [
    {
      tag: "你的球员卡",
      sel: ".col-a .player-card",
      title: "先看清自己是谁",
      body: "OVR 是综合能力，决定你能踢到哪一档。卡片下半截写着俱乐部、年龄、身价和生涯数据 —— 每换一次球队，这些都要重写一遍。",
      kind: "info"
    },
    {
      tag: "四项底子",
      sel: ".col-a .meters",
      title: "交情、名声、声望",
      body: "交情管三件事：国家队召不召你、队里让不让你首发、裁判的哨子松不松；名声平时藏着，真出事那天一起算总账；声望能换成场外收入，也会招来闲话。上面那个 OVR，看的是球技。",
      kind: "info"
    },
    {
      tag: "该你选",
      sel: ".col-c .event .opts",
      fallback: ".col-c .event",
      title: "轮到你拍板",
      body: "每张卡下面都写清楚了收益和代价。看明白了再点 —— 点下去立刻结算，没有回头路。",
      kind: "act",
      hint: "随便点一张卡",
      wait: "[data-opt]"
    },
    {
      tag: "看账",
      sel: ".col-c .event [data-act='continue']",
      fallback: ".col-c .event",
      title: "已经结算",
      body: "卡上列着这次选择带来的变化。点「往下走」，时间才会翻页；不点，这一年就停在这儿。",
      bodyNoContinue: "这次选择没有单独的结果页，时间已经翻过去了。点「往下走」，看看它落在年表的哪一格。",
      kind: "act",
      hint: "点「往下走」",
      wait: "[data-act='continue']"
    },
    {
      tag: "年表",
      sel: ".col-b .tl-scroll",
      title: "一格一格往下走",
      body: "刚过去的那一年已经写进这条年表：出场、进球、球技，都记在同一行。往下滑，后面那些还没走到的年份也在。",
      kind: "info",
      final: true
    }
  ];

  var root = null;
  var idx = 0;
  var active = false;
  var litEl = null;
  var busy = false;       // 选项已经点下，正在等结算 / 抽签
  var acted = false;      // 本步要求的操作已经做过
  var placeTimer = 0;
  var rafId = 0;
  var lastActable = null;

  function storeGet(k, d) {
    try {
      var v = window.SHAPER_STORAGE ? SHAPER_STORAGE.getItem(PREFIX + k) : null;
      return v == null ? d : v;
    } catch (e) { return d; }
  }
  function storeSet(k, v) {
    try { if (window.SHAPER_STORAGE) SHAPER_STORAGE.setItem(PREFIX + k, v); } catch (e) {}
  }

  function isDone() { return storeGet(DONE_KEY, "") === "1"; }

  function visible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  }

  function pick(sel) {
    if (!sel || !document.querySelector) return null;
    var list = document.querySelectorAll(sel);
    for (var i = 0; i < list.length; i++) if (visible(list[i])) return list[i];
    return null;
  }

  function warningEl(step) {
    return step && step.wait ? pick(step.wait) : null;
  }

  function targetEl(step) {
    /* 引导步的目标必须真的能点；没有可点的东西时不再拿整张事件卡凑数，
       免得一边说「已经落账」一边又给下一张决策卡描边。 */
    if (step && step.wait && !busy && !warningEl(step)) return null;
    return step ? pick(step.sel) || (step.fallback ? pick(step.fallback) : null) : null;
  }

  function clearLit() {
    if (litEl && litEl.classList) litEl.classList.remove("tutor-lit");
    litEl = null;
  }

  /* 卡片放上边还是下边：目标在屏幕下半部就挪到上面，
     免得卡片正好压在玩家要点的那张卡上。 */
  function placeCard(el) {
    if (!root || !active || !el || !el.getBoundingClientRect) return;
    var r = el.getBoundingClientRect();
    var vh = window.innerHeight || 0;
    var ch = root.offsetHeight || 0;
    var overlapsBottom = r.bottom > vh - ch - 24;
    var overlapsTop = r.top < ch + 24;
    var atTop = overlapsBottom && !overlapsTop;
    root.classList.toggle("at-top", atTop);
  }

  function schedulePlace() {
    if (!active) return;
    if (placeTimer) clearTimeout(placeTimer);
    placeTimer = window.setTimeout(function () {
      placeTimer = 0;
      var el = targetEl(STEPS[idx]);
      if (el) placeCard(el);
    }, 260);
  }

  function onViewport() {
    if (!active || rafId) return;
    if (!window.requestAnimationFrame) return;
    rafId = requestAnimationFrame(function () {
      rafId = 0;
      var el = targetEl(STEPS[idx]);
      if (el) placeCard(el);
    });
  }

  function lightTarget(scroll) {
    clearLit();
    var el = targetEl(STEPS[idx]);
    if (!el) return false;
    el.classList.add("tutor-lit");
    litEl = el;
    if (scroll && el.scrollIntoView) {
      try {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
      } catch (e) {
        el.scrollIntoView();
      }
    }
    placeCard(el);
    schedulePlace();
    return true;
  }

  function dotsHtml() {
    var s = "";
    for (var i = 0; i < STEPS.length; i++) {
      s += '<i class="' + (i === idx ? "on" : "") + '"></i>';
    }
    return '<div class="tutor-dots" aria-hidden="true">' + s + '</div>';
  }

  function actionsHtml() {
    var st = STEPS[idx];
    var skip = '<button type="button" class="tutor-skip" data-tutor="skip">先跳过</button>';
    /* 引导步只有在目标真的在页面上时才是「必须自己点」。
       不在生涯页（或结算动画中间）没有可点的东西，给一个下一步，
       免得重看教程的人卡死在这里。 */
    if (st.kind === "act" && (busy || warningEl(st))) {
      return '<div class="tutor-actions">' + skip + '</div>';
    }
    return '<div class="tutor-actions">' + skip +
      '<button type="button" class="btn btn-primary tutor-next" data-tutor="next">' +
        (st.final ? "明白了" : "往下看") +
      '</button></div>';
  }

  function render() {
    if (!root) return;
    var st = STEPS[idx];
    var missing = st.kind === "act" && !warningEl(st);
    var title = busy ? "结算中…" : st.title;
    var body = busy
      ? "已经点下去了，结果马上出来。"
      : (missing && st.bodyNoContinue ? st.bodyNoContinue : st.body);
    var hint = st.kind === "act" && !busy && !missing
      ? '<div class="tutor-hint"><span class="tutor-tap">👆</span>' + st.hint + '</div>'
      : "";
    lastActable = !!(st.kind === "act" && warningEl(st));
    var html =
      '<div class="tutor-top">' +
        '<span class="tutor-tag">球探手记</span>' +
        '<span class="tutor-step">' + (idx + 1) + ' / ' + STEPS.length + '</span>' +
      '</div>' +
      '<h3>' + title + '</h3>' +
      '<p>' + body + '</p>' +
      hint +
      dotsHtml() +
      actionsHtml();
    if (window.SHAPER_SET_HTML) SHAPER_SET_HTML(root, html);
    else root.textContent = "";
  }

  function goTo(n) {
    if (!active) return;
    if (n >= STEPS.length) return finish();
    if (n < 0) n = 0;
    idx = n;
    busy = false;
    acted = false;
    render();
    lightTarget(true);
  }

  function finish() {
    storeSet(DONE_KEY, "1");
    hide();
  }

  function hide() {
    active = false;
    clearLit();
    if (root) {
      root.classList.add("hidden");
      root.classList.remove("at-top");
    }
  }

  function build() {
    if (root) return root;
    root = document.createElement("div");
    root.className = "tutor hidden";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "上手引导");
    root.setAttribute("aria-live", "polite");
    document.body.appendChild(root);
    root.addEventListener("click", function (e) {
      var b = e.target && e.target.closest ? e.target.closest("[data-tutor]") : null;
      if (!b) return;
      var act = b.getAttribute("data-tutor");
      if (act === "next") goTo(idx + 1);
      else if (act === "skip") finish();
    });
    window.addEventListener("scroll", onViewport, { passive: true });
    window.addEventListener("resize", onViewport);
    return root;
  }

  /* 页面上的真实点击。用捕获阶段先记下「玩家照做了」，
     具体推进交给 refresh()：它会在 game.js 重绘之后再看页面到了哪一步，
     避免在抽签动画还没落定时抢跑。 */
  function watchClicks(e) {
    if (!active || !e.target || !e.target.closest) return;
    var st = STEPS[idx];
    if (!st || st.kind !== "act" || busy) return;
    if (!e.target.closest(st.wait)) return;
    acted = true;
    busy = true;
    render();
    window.setTimeout(function () { if (active) refresh(); }, 350);
  }

  /* 看页面现在能不能往前走：
     - 点到选项后，出现「继续」→ 第 4 步；直接出现下一组选项 → 第 5 步
     - 点到「继续」后 → 第 5 步
     抽签那 1 秒多里两边都没有，就停在「正在结算…」。 */
  function refresh() {
    if (!active) return;
    if (idx === 2 && acted) {
      if (warningEl(STEPS[3])) { goTo(3); return; }
      /* 有的选择直接接下一个决策，没有结果页 —— 仍然进第 4 步，
         由它说明「时间已经往前走了」，不要从 3 直接跳到 5。 */
      if (warningEl(STEPS[2])) { goTo(3); return; }
    }
    if (idx === 3 && acted && !warningEl(STEPS[3])) { goTo(4); return; }
    /* 页面重绘后目标可能出现 / 消失（比如选项换成结算结果）。
       按钮形态跟着换：有目标就等玩家点，没有就给下一步。 */
    var actable = !!(STEPS[idx].kind === "act" && warningEl(STEPS[idx]));
    if (!busy && actable !== lastActable) render();
    var el = targetEl(STEPS[idx]);
    if (el) {
      clearLit();
      el.classList.add("tutor-lit");
      litEl = el;
      placeCard(el);
    }
  }

  /* 从哪一步开始：正常是有选项 → 从头讲；
     如果玩家上次停在结果页（只有「继续」），直接从结果那步讲，
     免得卡在一步永远等不到选项。 */
  function startStep() {
    if (warningEl(STEPS[2])) return 0;
    if (warningEl(STEPS[3])) return 3;
    return 2;
  }

  function start(force) {
    if (!force && isDone()) return false;
    if (!document.body) return false;
    build();
    idx = startStep();
    busy = false;
    acted = false;
    active = true;
    render();
    root.classList.remove("hidden");
    lightTarget(true);
    return true;
  }

  function maybeStart() {
    if (active || isDone()) return false;
    if (!document.querySelector || !document.querySelector(".col-c .event")) return false;
    return start(false);
  }

  function stop() {
    if (!active) return;
    hide();
  }

  document.addEventListener("click", watchClicks, true);

  window.GYRS_TUTORIAL = {
    start: start,
    maybeStart: maybeStart,
    refresh: refresh,
    stop: stop,
    isDone: isDone
  };
})();
