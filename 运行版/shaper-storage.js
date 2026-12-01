/* Shaper 专用存储。只经平台 API 持久化；失败时保留当前页面的内存。
   普通读写接口没有条件写能力，读前检查可发现已有冲突，但不能消除并发窗口。 */
(function () {
  "use strict";
  var MEM = Object.create(null), base = null, baseProg = "", known = false, generation = 0;
  var active = null, timer = null, conflict = null, started = false;
  /* 云读失败时玩家明确选择「只用本机」。为 true 时本次启动不再读写云端，
     避免把一份没见过的云端进度直接用本机档覆盖掉；设置页可以重新连接。 */
  var localOnly = false;
  /* 失败重试的间隔会逐次翻倍，最多一分钟一次；提示则单独做去重，
     否则网差的时候每 2.5 秒弹一次「同步失败」，整局都没法玩。 */
  var retryDelay = 2500, RETRY_MIN = 2500, RETRY_MAX = 60000;
  /* 连续失败次数。第一次失败不弹提示 —— 网络抖一下就弹「同步失败」，
     比不弹更让人不安；等到第二次重试（约 7.5 秒后）还失败，才说明确实连不上。 */
  var failStreak = 0;
  /* 提示按 key 各自记冷却时间。旧实现只有一个 noticeKey 槽位，
     其它提示一插进来就会把「同步失败」的冷却冲掉，于是又弹一次。 */
  var noticeAt = Object.create(null);
  /* 「云端同步失败」这种提示一局最多出现一次；之后再失败只更新设置页状态，
     不打断玩家。 */
  var syncFailNotices = 0, MAX_SYNC_FAIL_NOTICES = 1;
  var H = window.LYRS = { sdk: null, cloud: false, pulled: false, user: null,
    memoryStorage: true, dirty: false, state: "offline", reason: "", localOnly: false };

  function status(state, reason) {
    H.state = state; H.reason = reason || "";
    document.dispatchEvent(new Event("shaper-sync"));
  }
  function snapshot() {
    var out = Object.create(null);
    Object.keys(MEM).forEach(function (k) { if (k.indexOf("gyrs_") === 0) out[k.slice(5)] = MEM[k]; });
    return out;
  }
  /* 只用本机模式下的本地落盘。键名和格式跟 lamps-runtime 的本机兜底一致
     （lyrs_local_gyrs 存 { v, t, kv }），刷新后还能接上。 */
  function persistLocal() {
    try {
      window.localStorage.setItem("lyrs_local_gyrs",
        JSON.stringify({ v: 1, t: Date.now(), kv: snapshot() }));
      return true;
    } catch (e) { return false; }
  }
  function signature(kv) {
    return JSON.stringify(Object.keys(kv).sort().map(function (k) { return [k, kv[k]]; }));
  }
  function restore(kv) {
    Object.keys(MEM).forEach(function (k) { if (k.indexOf("gyrs_") === 0) delete MEM[k]; });
    Object.keys(kv).forEach(function (k) { MEM["gyrs_" + k] = kv[k]; });
  }
  /* 真正代表「玩过」的只有当前局存档和历史档案。
     pid / news_ver / mode / ident / legacy 都是元数据或临时选择，
     拿它们判断冲突会把「刚打开页面写了个 pid」误当成另一份进度。 */
  function hasProgress(kv) {
    return !!(kv && (kv.save != null || kv.archive != null));
  }
  function progressSig(kv) {
    var out = Object.create(null);
    ["save", "archive", "legacy", "ident"].forEach(function (k) {
      if (kv && kv[k] != null) out[k] = kv[k];
    });
    return signature(out);
  }
  /* 同类提示在冷却时间内只出现一次。同步失败给一个很长的冷却 ——
     网差时重试会一直后台进行，但提示一局最多看见一两次，不会反复弹。
     注意：同步成功**不清空**提示记录，否则「失败 → 成功 → 又失败」
     会重新开始弹。 */
  function notify(key, msg, cooldown) {
    var now = Date.now();
    if (key === "sync-failed") {
      if (syncFailNotices >= MAX_SYNC_FAIL_NOTICES) return;
      syncFailNotices++;
    } else if (noticeAt[key] && now - noticeAt[key] < (cooldown || 5 * 60 * 1000)) {
      return;
    }
    noticeAt[key] = now;
    if (H.toast) H.toast(msg);
  }
  function changed(k) {
    if (k && k.indexOf("gyrs_") !== 0) return;
    generation++; H.dirty = true;
    if (conflict) return;
    /* 已经选了只用本机：改动只留在本机，不再排队写云。 */
    if (localOnly) { persistLocal(); status("local-only", "local-only"); return; }
    status(H.cloud ? "pending" : "offline", H.reason);
    schedule();
  }
  window.SHAPER_STORAGE = {
    getItem: function (k) { k = String(k); return Object.prototype.hasOwnProperty.call(MEM, k) ? MEM[k] : null; },
    setItem: function (k, v) {
      k = String(k); v = String(v);
      if (MEM[k] === v) return;
      MEM[k] = v; changed(k);
    },
    removeItem: function (k) {
      k = String(k);
      if (!Object.prototype.hasOwnProperty.call(MEM, k)) return;
      delete MEM[k]; changed(k);
    },
    clear: function () { var had = Object.keys(snapshot()).length; MEM = Object.create(null); if (had) changed(); },
    key: function (i) { return Object.keys(MEM)[i] || null; }
  };
  Object.defineProperty(window.SHAPER_STORAGE, "length", { get: function () { return Object.keys(MEM).length; } });

  function call(fn) {
    return new Promise(function (resolve, reject) {
      // 云存档接口走宿主桥接，移动端网络波动较大，超时放宽到 12 秒
      // 比 lamps-bridge.js 的 15 秒 callHost 超时短一点，
      // 保证我们自己的错误信息先到、不被外层吞掉
      var t = setTimeout(function () { reject(new Error("timeout")); }, 12000);
      Promise.resolve().then(fn).then(function (r) { clearTimeout(t); resolve(r); },
        function (e) { clearTimeout(t); reject(e); });
    });
  }
  /* 宿主最近一次云调用的真实返回，由 lamps-runtime.js 写进 LYRS_CLOUD_DIAG。
     用来把「同步失败」定位到具体原因（超时、未登录、平台拒绝……）。 */
  function cloudDetail() {
    try {
      var d = window.LYRS_CLOUD_DIAG && window.LYRS_CLOUD_DIAG.last;
      if (!d) return "";
      return (d.message || "") + (d.ms ? "（" + d.ms + "ms）" : "");
    } catch (e) {
      return "";
    }
  }
  /* ---------------- 云读失败拦截 ----------------
     v19 skill 要求：云读失败不能拿本机档直接续玩，必须等云读成功，
     或玩家明确选择只用本机。启动阶段 #boot 还盖着，这里再叠一层弹窗，
     用户不拍板就不往下走。 */
  var gateEl = null, gateResolve = null, gatePromise = null;
  function shortText(text, max) {
    var s = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
    return s.length > max ? s.slice(0, max - 1) + "…" : s;
  }
  function buildGate() {
    if (gateEl) return;
    gateEl = document.createElement("div");
    gateEl.className = "overlay hidden";
    gateEl.id = "cloud-gate";
    gateEl.setAttribute("role", "dialog");
    gateEl.setAttribute("aria-modal", "true");
    gateEl.setAttribute("aria-label", "云存档连接失败");
    /* #boot 的层级是 90，这里必须压在它上面，否则弹窗会被启动遮罩盖住。 */
    gateEl.style.zIndex = "110";
    gateEl.innerHTML =
      '<div class="modal">' +
        '<h2>云存档暂时连不上</h2>' +
        '<p id="cloud-gate-txt"></p>' +
        '<div class="confirm-actions">' +
          '<button class="btn" id="cloud-gate-local">只用本机继续</button>' +
          '<button class="btn btn-primary" id="cloud-gate-retry">重试</button>' +
        '</div>' +
      '</div>';
    gateEl.querySelector("#cloud-gate-retry").addEventListener("click", function () {
      if (!gateResolve) return;
      gateEl.querySelector("#cloud-gate-retry").disabled = true;
      gateEl.querySelector("#cloud-gate-local").disabled = true;
      gateEl.querySelector("#cloud-gate-txt").textContent = "正在重新读取云端存档……";
      settleGate("retry");
    });
    gateEl.querySelector("#cloud-gate-local").addEventListener("click", function () {
      if (!gateResolve) return;
      settleGate("local");
    });
    document.body.appendChild(gateEl);
  }
  function showGate(detail) {
    buildGate();
    var txt = gateEl.querySelector("#cloud-gate-txt");
    txt.textContent = (detail ? "上次失败：" + shortText(detail, 60) + "。" : "云端进度暂时读不到。") +
      "可以点「重试」再读一次；如果确定不需要云端这份进度，选择「只用本机继续」。" +
      "选择只用本机后，本次启动不会覆盖云端存档。";
    gateEl.querySelector("#cloud-gate-retry").disabled = false;
    gateEl.querySelector("#cloud-gate-local").disabled = false;
    gateEl.classList.remove("hidden");
    if (!gatePromise) {
      gatePromise = new Promise(function (resolve) { gateResolve = resolve; });
    }
    return gatePromise;
  }
  function settleGate(choice) {
    var resolve = gateResolve;
    gateResolve = null; gatePromise = null;
    if (resolve) resolve(choice);
  }
  function hideGate() {
    if (gateEl) gateEl.classList.add("hidden");
  }
  function setLocalOnly(on) {
    localOnly = !!on; H.localOnly = !!on;
    if (on) {
      H.pulled = false; H.dirty = false;
      status("local-only", "user-choice");
      hideGate();
    } else {
      status(H.cloud ? "synced" : "offline", "reconnect");
    }
  }
  function sdk() {
    try {
      /* 能力来源是 lamps-runtime.js 收口出来的 LAMPS_SDK（云存档 -> LampsPlatform）。
         底下那两条判据照旧：认 getValue / setValue 在不在，不看对象本身在不在。 */
      var C = window.LAMPS_SDK;
      if (!C || !C.storage || typeof C.storage.getValue !== "function") {
        return createLocalFallback();
      }
      var s = C.storage;
      if (!s || typeof s.getValue !== "function" || typeof s.setValue !== "function") {
        return createLocalFallback();
      }
      H.sdk = C;
      // 关键修复：SDK 存在就认为云能力可用（H.cloud = true）。
      // 实际同步成功/失败由 state 字段（syncing/synced/offline）体现，
      // 这样即使第一次连不上，后续有写入时 schedule() 也会自动重试，
      // 不会出现「一次失败就永远离线、只能手动点重试」的死循环。
      var inHost = !!(C.inHost && C.inHost());
      if (inHost) {
        H.cloud = true;
        H.localMode = false;
      } else {
        // 非宿主环境：走本地存储，但 cloud 也设为 true（兼容老逻辑），
        // 用 localMode 区分，UI 层会照实说「未连接云存档」。
        H.cloud = true;
        H.localMode = true;
      }
      return s;
    } catch(e) {
      return createLocalFallback();
    }
  }
  function localAdapter() {
    function getValue(key) {
      return Promise.resolve().then(function() {
        try {
          var raw = window.localStorage.getItem("lyrs_local_" + key);
          return raw ? JSON.parse(raw) : null;
        } catch(e) { return null; }
      });
    }
    return {
      getValue: getValue,
      /* 本地兜底没有「云端」，来源固定为 local。
         上层据此知道这份值只是本机副本，不会被当成云端记录。 */
      getValueMeta: function(key) {
        return getValue(key).then(function(v) { return { value: v, source: "local" }; });
      },
      setValue: function(kv) {
        return Promise.resolve().then(function() {
          try {
            Object.keys(kv).forEach(function(k) {
              window.localStorage.setItem("lyrs_local_" + k, typeof kv[k] === "string" ? kv[k] : JSON.stringify(kv[k]));
            });
            return { ok: true };
          } catch(e) { return { ok: false }; }
        });
      }
    };
  }
  function createLocalFallback() {
    H.cloud = true;
    H.localMode = true;
    return localAdapter();
  }
  /* 读回来的不只是一份键值，还要带上它从哪儿来：
       cloud   —— 真读到了云端记录
       none    —— 云端连上了，但没有记录（此时 value 只是本机兜底，必须当空处理）
       local   —— 云端这次没连上 / 非宿主，value 只是本机兜底
     旧实现只拿 getValue()，读失败会静默回落本机，导致
     「云端暂时连不上」被误当成「云端已经有另一份进度」。 */
  function read(st) {
    if (localOnly) st = localAdapter();
    var p;
    if (typeof st.getValueMeta === "function") {
      p = call(function () { return st.getValueMeta("gyrs"); });
    } else {
      p = call(function () { return st.getValue("gyrs"); }).then(function (raw) {
        return { value: raw, source: "unknown" };
      });
    }
    return p.then(function (meta) {
      meta = meta || {};
      var raw = meta.value;
      var source = meta.source || "unknown";
      if (raw == null) return { kv: {}, source: source };
      var d = typeof raw === "string" ? JSON.parse(raw) : raw;
      var kv = d && Object.prototype.hasOwnProperty.call(d, "kv") ? d.kv : d;
      if (!kv || typeof kv !== "object" || Array.isArray(kv) ||
          Object.keys(kv).some(function (k) { return typeof kv[k] !== "string"; })) throw new Error("invalid-save");
      return { kv: kv, source: source };
    });
  }
  /* 启动阶段读云：失败就停下来等玩家拍板。
     只有「首次连接」会拦（allowGate），后台同步失败仍然按原来的离线重试走。 */
  function readWithGate(st, allowGate) {
    return read(st).then(function (got) {
      var gated = !!allowGate && got.source === "local" && !H.localMode && !localOnly;
      if (!gated) { hideGate(); return got; }
      status("blocked", "cloud-read-failed");
      return showGate(cloudDetail()).then(function (choice) {
        if (choice === "local") { setLocalOnly(true); return got; }
        return readWithGate(st, true);
      });
    }, function (err) {
      if (!allowGate || H.localMode || localOnly) throw err;
      status("blocked", "cloud-read-failed");
      return showGate((err && err.message) || cloudDetail()).then(function (choice) {
        if (choice === "local") {
          setLocalOnly(true);
          return read(localAdapter()).catch(function () {
            return { kv: {}, source: "local" };
          });
        }
        return readWithGate(st, true);
      });
    });
  }
  function schedule(delay) {
    clearTimeout(timer); timer = null;
    if (!H.cloud || conflict || localOnly || !H.dirty) return;
    timer = setTimeout(function () { timer = null; sync(); },
      delay == null ? retryDelay : delay);
  }
  function showConflict(remote) {
    var sig = signature(remote), first = conflict !== sig;
    conflict = sig;
    H.cloud = false;
    status("conflict", "cloud-conflict");
    // 同一份冲突只提醒一次；选择入口在设置里，不再重复弹。
    if (first) notify("conflict", "云端还存着另一份进度，同步先停了；请到设置里挑一份留下", 5 * 60 * 1000);
  }
  function sync(choice) {
    if (active) return active;
    if (conflict && !choice) return Promise.resolve(false);
    if (localOnly && !choice) return Promise.resolve(false);
    clearTimeout(timer); timer = null;
    var initial = !started, phase = "cloud-read-failed";
    started = true;
    status("syncing");
    active = Promise.resolve().then(function () {
      var st = sdk();
      return readWithGate(st, initial).then(function (got) {
        var source = got.source;
        /* 玩家在云读失败后明确选择了只用本机：直接用本机这份继续，
           本次启动不写云，也不和云端比对。 */
        if (localOnly) {
          restore(got.kv);
          persistLocal();
          H.pulled = false;
          H.dirty = false;
          H.cloud = true;
          status("local-only", "user-choice");
          hideGate();
          return true;
        }
        /* source === "none" 时 value 是本机兜底，云端其实没有记录，
           必须当空档处理，否则会把本机旧档当成「云端同款」而不上传。 */
        var remote = source === "none" ? {} : got.kv;
        /* 云端连上了但确实没有记录，而内存还是空的：
           本机兜底档就是唯一副本，先接着用，稍后按正常流程补传到云端。
           否则会走进下面 initial && !dirty 的「采用云端」分支，
           用一份空档把玩家本机进度盖掉。 */
        if (source === "none" && hasProgress(got.kv) && !hasProgress(snapshot())) {
          restore(got.kv);
          // 不是云端拉下来的，不能提示「云存档已读取」。
          H.pulled = false;
          H.dirty = true;
        }
        var rs = signature(remote), local = snapshot(), ls = signature(local);
        var remoteProg = progressSig(remote), localProg = progressSig(local);
        var remoteHas = hasProgress(remote), localHas = hasProgress(local);
        /* 宿主内但云端这次没连上：交给下面的 localMode / cloud-unreachable 分支处理。 */
        var cloudUnreachable = !H.localMode && !localOnly && source === "local";
        // 选择后再读一次；对端又改过则重新确认，不沿用过期决定。
        if (choice && rs !== conflict) { showConflict(remote); return false; }
                // 本地兜底模式：直接当已同步，不显示离线/重试提示
        if (H.localMode && initial && !H.dirty) {
          restore(remote); base = rs; baseProg = remoteProg; known = true;
          H.pulled = Object.keys(remote).length > 0;
          H.cloud = true; H.dirty = false; status("synced"); return true;
        }
        /* 云端这次没连上：value 只是本机副本，绝不能拿它去覆盖云端，
           也不能拿它跟云端比较（那正是「云端另有一份进度」误报的来源）。
           内存还是空的话先把本机副本灌进来，让玩家能继续玩；
           标记 dirty 只是为了保留重试，重试时仍然先读云端。 */
        if (cloudUnreachable) {
          if (!Object.keys(local).length && Object.keys(got.kv).length) {
            restore(got.kv);
            // 这是本机兜底档，不是云端拉下来的，不能提示「云存档已读取」。
            H.pulled = false;
          }
          H.dirty = true;
          var ue = new Error("cloud-unreachable");
          ue.detail = cloudDetail();
          throw ue;
        }
        if (choice === "cloud") {
          // 不把另一份 S 灌进正在运行的 game.js；刷新后按正常启动加载。
          clearTimeout(timer); timer = null;
          window.location.reload();
          return true;
        }
        if (choice !== "local" && rs !== ls) {
          /* 云端有真进度、本地只有元数据：直接采用云端。
             首次云读取超时、随后自动重试成功时会走到这里 ——
             旧逻辑把它当成「两份进度」，于是反复弹冲突。 */
          if (remoteHas && !localHas) {
            restore(remote); base = rs; baseProg = remoteProg; known = true;
            conflict = null; H.cloud = true; H.pulled = true; H.dirty = false;
            status("synced"); return true;
          }
          /* 只有两边都确实有进度、云端进度相对上次同步有变化，
             而且两边进度内容真的不一样时，才需要人工选择。
             内容一致、只是 pid / news_ver / 设置项不同 —— 不是另一份进度，
             不打断玩家，继续把本地这份写上去即可。 */
          if (remoteHas && localHas &&
              remoteProg !== localProg &&
              ((!known && !(initial && !H.dirty)) ||
               (known && remoteProg !== baseProg))) {
            showConflict(remote); return false;
          }
        }
        if (initial && !H.dirty) {
          restore(remote); base = rs; baseProg = remoteProg; known = true;
          H.pulled = Object.keys(remote).length > 0;
          H.cloud = true; H.dirty = false; status("synced"); return true;
        }
        // 失败回调可能晚于真正写入；读回内容相同就视为已同步。
        if (rs === ls) {
          base = rs; baseProg = localProg; known = true; conflict = null;
          H.cloud = true; H.dirty = false;
          status("synced"); return true;
        }
        var sent = generation;
        var json = JSON.stringify({ v: 1, t: Date.now(), kv: local });
        var size = typeof TextEncoder !== "undefined" ? new TextEncoder().encode(json).length : json.length * 3;
        if (size > 180 * 1024) throw new Error("too-big");
        phase = "cloud-write-failed";
        return call(function () { return st.setValue({ gyrs: json }); }).then(function (result) {
          if (!result || result.ok !== true) {
            var we = new Error("write-not-accepted");
            we.detail = (result && result.message) || cloudDetail();
            throw we;
          }
          base = ls; baseProg = localProg; known = true; conflict = null; H.cloud = true;
          H.dirty = generation !== sent;
          status(H.dirty ? "pending" : "synced");
          return true;
        });
      });
    }).catch(function (e) {
      // 不要把 H.cloud 设为 false：云能力是存在的，只是这次没连上。
      // 保留 cloud=true，下次有写入时会自动重试，
      // 避免「一次连不上就永远离线、只能手动点重试」的死循环。
      // 展示层靠 state 字段（offline / syncing / synced）区分，不靠 cloud。
      retryDelay = Math.min(Math.max(retryDelay * 2, RETRY_MIN), RETRY_MAX);
      /* 把具体原因留下来，设置页会显示。以前这里只留一个 phase，
         宿主返回的 message 被丢掉，线上根本没法判断是超时还是被拒。 */
      H.lastError = (e && e.message) || "";
      H.lastDetail = (e && e.detail) || cloudDetail();
      H.lastErrorAt = Date.now();
      status(conflict ? "conflict" : "offline", e.message === "too-big" ? "too-big" : phase);
      // 非宿主环境不提示"同步失败"，因为本来就没有真的云
      var inHost = !!(window.LAMPS_SDK && window.LAMPS_SDK.inHost && window.LAMPS_SDK.inHost());
      failStreak++;
      /* 首次失败保持安静；存档过大是确定性错误，立即提示。 */
      if (inHost && (e.message === "too-big" || failStreak >= 2)) {
        notify(e.message === "too-big" ? "too-big" : "sync-failed",
      e.message === "too-big" ? "存档太大，还没同步，先别刷新" : "这次没同步上去，进度先存在本机，过会儿会自动再试",
          30 * 60 * 1000);
      }
      return false;
    }).then(function (ok) {
      active = null;
      if (ok) { retryDelay = RETRY_MIN; failStreak = 0; }
      if (H.dirty && H.cloud && !conflict) schedule();
      return ok;
    });
    return active;
  }
  window.SHAPER_SYNC = {
    connect: function () { return sync(); },
    retry: function () { return sync(); },
    resolve: function (choice) { return conflict && (choice === "local" || choice === "cloud") ? sync(choice) : Promise.resolve(false); },
    /* 只用本机之后，用户可以在设置里重新连一次云端。
       把首次标记复位，让这次重连重新走「先读云、失败再拦截」的流程；
       连上后刷新一次，保证运行中的游戏状态和云端档一致
       （不能在已经开始的一局里把另一份档悄悄灌进内存）。 */
    reconnect: function () {
      if (!localOnly) return sync();
      localOnly = false; H.localOnly = false; started = false;
      return sync().then(function (ok) {
        if (ok) { window.location.reload(); return true; }
        return ok;
      });
    },
    flush: function () {
      if (localOnly) { persistLocal(); return Promise.resolve(true); }
      return H.cloud && H.dirty ? sync() : Promise.resolve(false);
    }
  };
  window.addEventListener("pagehide", function () { window.SHAPER_SYNC.flush(); });
  window.addEventListener("online", function () {
    retryDelay = RETRY_MIN;
    if (H.dirty && H.cloud && !conflict) schedule(0);
  });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") window.SHAPER_SYNC.flush();
  });
})();
