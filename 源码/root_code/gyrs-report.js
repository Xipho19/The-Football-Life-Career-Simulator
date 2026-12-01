/* ============================================================
   gyrs-report.js —— 赛季战报卡（本地版）
   ------------------------------------------------------------
   只做一件事：把当前这一期战报画成一张卡，提示玩家截图保存。
   不跳转、不发帖、不下载图片、不出现任何外部平台文案。
   ============================================================ */
(function () {
  "use strict";

  var box = null, canvas = null, titleEl = null;

  function state() {
    try { return window.SIM && window.SIM.state ? window.SIM.state() : null; } catch (e) { return null; }
  }
  function posName(S) {
    try {
      var p = window.SIM && window.SIM.posById ? window.SIM.posById(S.pos) : null;
      return (p && p.name) || S.pos || "球员";
    } catch (e) { return "球员"; }
  }
  function posGroup(S) {
    try {
      var p = window.SIM && window.SIM.posById ? window.SIM.posById(S.pos) : null;
      return (p && p.group) || "mid";
    } catch (e) { return "mid"; }
  }
  function fmt(n) { return Math.max(0, Math.floor(Number(n) || 0)); }
  function uniq(list) {
    var seen = {}, out = [];
    list.forEach(function (x) { if (x && !seen[x]) { seen[x] = 1; out.push(x); } });
    return out;
  }
  function roundRect(ctx, x, y, w, h, r) {
    var rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
  function clip(ctx, text, max) {
    text = String(text == null ? "" : text);
    if (ctx.measureText(text).width <= max) return text;
    var s = text;
    while (s.length > 1 && ctx.measureText(s + "…").width > max) s = s.slice(0, -1);
    return s + "…";
  }

  function build(S) {
    var pd = S && S.pending;
    if (!pd || pd.type !== "report" || !pd.recs || !pd.recs.length) return null;
    var recs = pd.recs;
    var first = recs[0], last = recs[recs.length - 1];
    var sum = { apps: 0, goals: 0, assists: 0, cs: 0, caps: 0, natGoals: 0, natAssists: 0, natCs: 0 };
    recs.forEach(function (r) {
      sum.apps += fmt(r.apps); sum.goals += fmt(r.goals); sum.assists += fmt(r.assists);
      sum.cs += fmt(r.cs); sum.caps += fmt(r.caps); sum.natGoals += fmt(r.natGoals);
      sum.natAssists += fmt(r.natAssists); sum.natCs += fmt(r.natCs);
    });
    return {
      name: S.name || "球员",
      number: S.number || "",
      pos: posName(S),
      group: posGroup(S),
      gen: S.gen || 1,
      from: first.age,
      to: last.age,
      ovr: Math.round(Number(last.ovrEnd != null ? last.ovrEnd : S.ovr) || 0),
      teams: uniq(recs.map(function (r) { return r.teamName; })),
      recs: recs,
      sum: sum
    };
  }

  function draw(cd) {
    if (!canvas || !cd) return;
    var W = 360;
    var rowH = 34;
    var headH = 206;
    var footH = 50;
    var H = headH + cd.recs.length * rowH + footH;
    var DPR = Math.max(2, Math.min(3, window.devicePixelRatio || 2));
    canvas.width = W * DPR;
    canvas.height = H * DPR;
    canvas.style.width = "100%";
    canvas.style.maxWidth = W + "px";
    canvas.style.height = "auto";
    var ctx = canvas.getContext("2d");
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    var BG = "#0b111a", CARD = "#101b28", LINE = "#23344a";
    var TXT = "#eaf1f8", MUT = "#93a5ba", FAINT = "#6f8298";
    var ACC = "#2fe0b0", GOLD = "#f0c45a";

    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);

    // 外框
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    roundRect(ctx, 8.5, 8.5, W - 17, H - 17, 14);
    ctx.stroke();

    // 报头
    ctx.fillStyle = GOLD;
    ctx.font = "900 17px 'PingFang SC','Microsoft YaHei',sans-serif";
    ctx.fillText("绿茵人生", 22, 38);
    ctx.fillStyle = FAINT;
    ctx.font = "700 11px 'PingFang SC','Microsoft YaHei',sans-serif";
    ctx.fillText("赛季战报", 22, 55);

    // 姓名 / 位置
    ctx.fillStyle = TXT;
    ctx.font = "900 24px 'PingFang SC','Microsoft YaHei',sans-serif";
    ctx.fillText(clip(ctx, cd.name, 190), 22, 88);
    ctx.fillStyle = MUT;
    ctx.font = "600 12px 'PingFang SC','Microsoft YaHei',sans-serif";
    ctx.fillText(cd.pos + (cd.number ? " · " + cd.number + " 号" : "") +
      (cd.gen > 1 ? " · 第 " + cd.gen + " 世" : ""), 22, 107);

    // OVR
    ctx.textAlign = "right";
    ctx.fillStyle = FAINT;
    ctx.font = "700 10px 'PingFang SC','Microsoft YaHei',sans-serif";
    ctx.fillText("OVR", W - 22, 72);
    ctx.fillStyle = ACC;
    ctx.font = "900 34px 'PingFang SC','Microsoft YaHei',sans-serif";
    ctx.fillText(String(cd.ovr), W - 22, 104);
    ctx.textAlign = "left";

    // 年龄 / 俱乐部
    ctx.strokeStyle = LINE;
    ctx.beginPath(); ctx.moveTo(22, 122); ctx.lineTo(W - 22, 122); ctx.stroke();
    ctx.fillStyle = MUT;
    ctx.font = "600 12px 'PingFang SC','Microsoft YaHei',sans-serif";
    ctx.fillText(cd.from + "–" + cd.to + " 岁", 22, 144);
    ctx.textAlign = "right";
    ctx.fillText(clip(ctx, cd.teams.join(" / "), 210), W - 22, 144);
    ctx.textAlign = "left";

    // 三格数据
    var cards = cd.group === "gk"
      ? [["出场", cd.sum.apps], ["零封", cd.sum.cs], ["国家队", cd.sum.caps]]
      : [["出场", cd.sum.apps], ["进球", cd.sum.goals], ["助攻", cd.sum.assists]];
    var cw = (W - 44 - 16) / 3, cy = 156, ch = 38;
    for (var i = 0; i < 3; i++) {
      var cx = 22 + i * (cw + 8);
      ctx.fillStyle = CARD;
      roundRect(ctx, cx, cy, cw, ch, 8); ctx.fill();
      ctx.strokeStyle = LINE; ctx.stroke();
      ctx.textAlign = "center";
      ctx.fillStyle = TXT;
      ctx.font = "900 17px 'PingFang SC','Microsoft YaHei',sans-serif";
      ctx.fillText(String(cards[i][1]), cx + cw / 2, cy + 22);
      ctx.fillStyle = FAINT;
      ctx.font = "600 10px 'PingFang SC','Microsoft YaHei',sans-serif";
      ctx.fillText(cards[i][0], cx + cw / 2, cy + 34);
      ctx.textAlign = "left";
    }

    // 逐年
    var ry = headH;
    cd.recs.forEach(function (r, idx) {
      if (idx % 2 === 0) {
        ctx.fillStyle = "rgba(255,255,255,.02)";
        ctx.fillRect(16, ry - 1, W - 32, rowH);
      }
      ctx.fillStyle = GOLD;
      ctx.font = "800 12px 'PingFang SC','Microsoft YaHei',sans-serif";
      ctx.fillText(String(r.age), 22, ry + 20);
      ctx.fillStyle = TXT;
      ctx.font = "700 12px 'PingFang SC','Microsoft YaHei',sans-serif";
      ctx.fillText(clip(ctx, r.teamName || "", 150), 54, ry + 20);
      var stat = cd.group === "gk"
        ? fmt(r.apps) + " 场 / " + fmt(r.cs) + " 零封"
        : fmt(r.apps) + " 场 / " + fmt(r.goals) + " 球 / " + fmt(r.assists) + " 助";
      ctx.textAlign = "right";
      ctx.fillStyle = MUT;
      ctx.font = "600 11px 'PingFang SC','Microsoft YaHei',sans-serif";
      ctx.fillText(stat + " · OVR " + fmt(r.ovrEnd), W - 22, ry + 20);
      ctx.textAlign = "left";
      var badges = [];
      if (r.nat) badges.push(r.nat);
      if (r.trophies && r.trophies.length) badges.push(r.trophies.join(" "));
      if (r.move) badges.push(r.move);
      if (r.note) badges.push(r.note);
      if (badges.length) {
        ctx.fillStyle = ACC;
        ctx.font = "600 10px 'PingFang SC','Microsoft YaHei',sans-serif";
        ctx.fillText(clip(ctx, badges.join(" · "), W - 120), 54, ry + 31);
      }
      ry += rowH;
    });

    // 页脚
    var fy = H - 28;
    ctx.strokeStyle = LINE;
    ctx.beginPath(); ctx.moveTo(22, fy - 20); ctx.lineTo(W - 22, fy - 20); ctx.stroke();
    ctx.fillStyle = FAINT;
    ctx.font = "600 10px 'PingFang SC','Microsoft YaHei',sans-serif";
    ctx.fillText("绿茵人生 · 生涯模拟器", 22, fy);
    ctx.textAlign = "right";
    ctx.fillText("截图保存", W - 22, fy);
    ctx.textAlign = "left";
  }

  function buildBox() {
    if (box) return;
    box = document.createElement("div");
    box.className = "overlay hidden";
    box.id = "report-modal";
    box.innerHTML =
      '<div class="modal share-modal report-modal">' +
        '<button class="modal-close" data-close-report="1" aria-label="关闭">✕</button>' +
        '<p class="share-eyebrow" id="report-eyebrow">赛季战报</p>' +
        '<h2 class="share-title" id="report-title">这一期的战报</h2>' +
        '<div class="share-card-wrap"><canvas id="report-canvas"></canvas></div>' +
        '<p class="share-hint">截图保存这张战报，分享给朋友</p>' +
      '</div>';
    box.addEventListener("click", function (e) {
      if (e.target === box || (e.target.getAttribute && e.target.getAttribute("data-close-report"))) {
        box.classList.add("hidden");
      }
    });
    document.body.appendChild(box);
    canvas = box.querySelector("#report-canvas");
    titleEl = box.querySelector("#report-title");
  }

  function open() {
    var S = state();
    var cd = build(S);
    if (!cd) return false;
    buildBox();
    if (titleEl) titleEl.textContent = cd.from === cd.to ? cd.from + " 岁 · 这一季" : cd.from + "–" + cd.to + " 岁 · 这几季";
    draw(cd);
    box.classList.remove("hidden");
    return true;
  }

  window.GYRS_REPORT = { open: open };
})();
