/* ============================================================
   lamps-runtime.js —— Lamps 能力适配层（旧平台 SDK 的等价替换）
   ------------------------------------------------------------
   这个文件是「游戏代码不动，平台换掉」那层胶水。

   游戏侧（game.js / shaper-*.js）原先只认 window.ColorboxAI 这一张面。
   本文件用同名能力、不同底座重新实现了其中真正在用的两项：

     LAMPS_SDK.storage.getValue / setValue   云存档
       -> window.LampsPlatform.getGameProgress / saveGameProgress
          （见 lamps-progress.js，对应 skill lamps-game-progress "9"）
     LAMPS_SDK.vatask.completeRewardVideo    激励视频
       -> window.LampsGame.showRewardedVideo
          （见 lamps-rewarded-video.js，对应 skill lamps-game-rewarded-video "9"）

   不提供的两项，以及为什么不提供：
     · auth.getUserInfo —— Lamps 没有暴露「当前用户昵称 / 头像」给子页面。
       拿不到就返回 null，游戏退回默认称呼（game.js 自己会兜「新人球员」）。
       不伪造一个假资料。
     · security.checkAudit —— Lamps 没有内容检测接口。缺了这个能力时
       shaper-platform.js 的 checkText() 本来就走「放行」分支，所以不提供
       反而是正确行为，不需要写一个永远返回 true 的假接口。

   另外这里**不用 localStorage 冒充云端**：只有在没有 Lamps 宿主
   （本地预览、站外打开）时才落到本地，且 UI 会照实说「未连接云存档」。
   存云的路径就是存云，不存在「看着像存上了其实只在本机」。
   ============================================================ */
(function (global) {
  "use strict";

  var LS_PREFIX = "lyrs_local_";
  /* 平台宿主判定。Lamps 客户端 UA 带 LampsSDK（lamps-game-leaderboard
     的官方实现用的也是这个判据）。不在宿主里就整块走本地，不去敲桥。 */
  var HOST_UA = /LampsSDK|LampsMiniGame/i;

  function inHost() {
    try {
      var ua = String((global.navigator && global.navigator.userAgent) || "");
      var inIframe = global.parent && global.parent !== global;
      // UA 里有 LampsSDK：一定是宿主
      if (HOST_UA.test(ua)) return true;
      // 在 iframe 里：大概率是宿主（即使 UA 里没带标记），
      // 也尝试调用云接口，失败了再 fallback 到本地，不会有副作用
      if (inIframe) return true;
      // 不在 iframe 里且 UA 不对：肯定不是宿主，直接走本地
      return false;
    } catch (e) {
      return false;
    }
  }

  function platforms() {
    return global.LampsPlatform || null;
  }

  function gameApi() {
    return global.LampsGame || null;
  }

  /* ---------------- 本地兜底（只在非宿主环境） ---------------- */
  function readLocal(key) {
    try {
      var raw = global.localStorage.getItem(LS_PREFIX + key);
      return raw == null ? null : JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }
  function writeLocal(kv) {
    try {
      Object.keys(kv).forEach(function (k) {
        var v = kv[k];
        global.localStorage.setItem(
          LS_PREFIX + k,
          typeof v === "string" ? v : JSON.stringify(v)
        );
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ---------------- 云存档 ---------------- */
  /* 契约跟旧的 storage.getValue 一样：给一个 key，回那个 key 的值（这里是
     一段 JSON 字符串），没有就回 null。 */
  function log(tag, msg, data) {
    try {
      var args = ["[lamps-storage][" + tag + "] " + msg];
      if (data !== undefined) args.push(data);
      console.log.apply(console, args);
    } catch (e) {}
  }
  /* 最近一次云调用的原始结果。宿主返回的 message 以前只进了 console，
     玩家在 App 里看不到；现在同时存一份给设置页显示，便于定位线上失败。 */
  function diag(kind, ok, message, ms, extra) {
    try {
      var d = global.LYRS_CLOUD_DIAG || (global.LYRS_CLOUD_DIAG = {});
      var rec = {
        kind: kind,
        ok: !!ok,
        message: message == null ? "" : String(message),
        ms: ms || 0,
        at: Date.now()
      };
      d.last = rec;
      if (!ok) d.lastError = rec;
      if (extra) d.extra = extra;
      log("diag", kind + (ok ? " 成功" : " 失败"), rec);
    } catch (e) {}
  }
  /* 平台按契约返回对象；个别宿主会把 gamePayload 再序列化成字符串，
     这里两种都接受，否则云端明明有档会被当成空档。 */
  function asPayload(raw) {
    if (typeof raw !== "string") return raw;
    try {
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }
  function getValue(key) {
    var P = platforms();
    if (!P || typeof P.getGameProgress !== "function" || !inHost()) {
      log("getValue", "非宿主环境，走本地", key);
      return Promise.resolve(readLocal(key));
    }
    log("getValue", "调用云存档读取", key);
    var t0 = Date.now();
    return P.getGameProgress().then(function (res) {
      var dt = Date.now() - t0;
      /* ok 且没有 record = 这个用户还没有进度，按新开局处理；
         这时再看一眼本地，方便离线期间玩出来的档在联网后仍接得上。 */
      if (res && res.ok && res.data && res.data.record) {
        var payload = asPayload(res.data.record.gamePayload);
        diag("get", true, "", dt, { hasRecord: true, hasPayload: !!payload });
        log("getValue", "读取成功（" + dt + "ms），有 record", { hasPayload: !!payload, hasKey: payload && Object.prototype.hasOwnProperty.call(payload, key) });
        if (payload && typeof payload === "object" &&
            Object.prototype.hasOwnProperty.call(payload, key)) {
          return payload[key] == null ? null : payload[key];
        }
        return null;
      }
      diag("get", !!(res && res.ok), (res && res.message) || (res && res.ok ? "云端暂无进度" : "读取失败"), dt);
      log("getValue", "云端无存档或读取失败（" + dt + "ms），回落本地", { ok: res && res.ok, message: res && res.message });
      return readLocal(key);
    }, function (err) {
      var dt = Date.now() - t0;
      diag("get", false, err && err.message ? err.message : String(err), dt);
      log("getValue", "调用异常（" + dt + "ms），回落本地", err && err.message ? err.message : String(err));
      return readLocal(key);
    });
  }
  /* 带来源的读取。getValue 在读云失败时会静默回落到本机，
     上层因此分不清「云端没有进度」和「这次没连上」——
     前者可以安全上传本机进度，后者绝不能拿本机旧档去覆盖云端。
     这个函数把来源一并交出去：
       cloud —— 真读到了云端 record
       none  —— 云端连上了，但确实没有 record（附带的 value 是本机兜底）
       local —— 云端调用失败 / 非宿主，value 只是本机
     getValue 的行为保持不变，老调用点一行都不用改。 */
  function getValueMeta(key) {
    var P = platforms();
    if (!P || typeof P.getGameProgress !== "function" || !inHost()) {
      return Promise.resolve({ value: readLocal(key), source: "local" });
    }
    return P.getGameProgress().then(function (res) {
      if (res && res.ok && res.data && res.data.record) {
        var payload = asPayload(res.data.record.gamePayload);
        var value = null;
        if (payload && typeof payload === "object" &&
            Object.prototype.hasOwnProperty.call(payload, key)) {
          value = payload[key] == null ? null : payload[key];
        }
        return { value: value, source: "cloud" };
      }
      if (res && res.ok) {
        diag("get", true, "云端暂无进度", 0);
        return { value: readLocal(key), source: "none" };
      }
      diag("get", false, (res && res.message) || "读取失败", 0);
      return { value: readLocal(key), source: "local" };
    }, function (err) {
      diag("get", false, err && err.message ? err.message : String(err), 0);
      return { value: readLocal(key), source: "local" };
    });
  }
  function setValue(kv) {
    writeLocal(kv);
    var P = platforms();
    if (!P || typeof P.saveGameProgress !== "function" || !inHost()) {
      /* 非宿主环境：本地就是这一份档，照实回成功。
         shaper-storage.js 会据此显示「未连接云存档」，不会谎报已同步。 */
      log("setValue", "非宿主环境，仅本地写入", Object.keys(kv));
      return Promise.resolve({ ok: true, local: true });
    }
    log("setValue", "调用云存档写入", Object.keys(kv));
    var t0 = Date.now();
    return P.saveGameProgress(kv).then(function (res) {
      var dt = Date.now() - t0;
      log("setValue", "写入返回（" + dt + "ms）", { ok: res && res.ok, data: res && res.data, message: res && res.message });
      /* 成功与否只看 ok。宿主版本不同，data 里有没有 { _id, action } 不一致：
         虎扑 App 的宿主返回 { ok: true } 但不带 data，旧判定会把它当成
         「平台未确认写入」，于是每次都报同步失败、无限重试。
         data 只作为「是否拿到写入凭证」的记录，不参与成败判定。 */
      var ok = !!(res && res.ok === true);
      var confirmed = !!(res && res.data);
      diag("set", ok, (res && res.message) || (ok ? (confirmed ? "ok" : "宿主未返回写入凭证") : "写入失败"), dt,
        { confirmed: confirmed });
      return { ok: ok, message: (res && res.message) || "", local: true, confirmed: confirmed };
    }, function (err) {
      var dt = Date.now() - t0;
      diag("set", false, err && err.message ? err.message : String(err), dt);
      log("setValue", "写入异常（" + dt + "ms）", err && err.message ? err.message : String(err));
      return { ok: false, message: err && err.message ? err.message : String(err), local: true };
    });
  }

  /* ---------------- 激励视频 ---------------- */
  /* 没有宿主就把 vatask 整个留空 —— shaper-ads.js 的 available() 会返回
     false，看视频的入口**不渲染**，而不是渲染出来点了没反应。

     返回形状对齐旧 SDK：{ code: 200, data: { rewarded: true } } 才算完播。
     lamps 那边只看 ok：ok 不是 true 就不发奖（skill 原文），
     所以这里 ok -> rewarded:true 的映射是唯一一条发奖路径。 */
  function rewardedVideoApi() {
    var G = gameApi();
    if (!G || typeof G.showRewardedVideo !== "function" || !inHost()) return null;
    return {
      completeRewardVideo: function (source) {
        return G.showRewardedVideo({ source: typeof source === "string" && source ? source : "career" }).then(function (res) {
          if (res && res.ok) {
            return { code: 200, message: "success", data: { rewarded: true } };
          }
          var code = res && res.code;
          var numeric = /^\d+$/.test(String(code == null ? "" : code)) ? Number(code) : 403;
          return {
            code: numeric,
    message: (res && res.message) || "激励视频现在用不了",
            data: null,
          };
        });
      },
      getActivityTaskState: function () {
        return Promise.resolve({ code: 200, message: "success", data: null });
      },
      consumeActivityChance: function () {
        return Promise.resolve({ code: 200, message: "success", data: null });
      },
    };
  }

  global.LAMPS_SDK = {
    storage: { getValue: getValue, getValueMeta: getValueMeta, setValue: setValue },
    vatask: rewardedVideoApi(),
    inHost: inHost,
  };
})(typeof window !== "undefined" ? window : globalThis);
