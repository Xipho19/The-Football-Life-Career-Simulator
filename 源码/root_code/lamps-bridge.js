/* ============================================================
   lamps-bridge.js —— Lamps 沙箱桥（子页面 -> 父页面）
   ------------------------------------------------------------
   本文件是 Lamps 官方 skill 包里四份 bridge 的合并产物：
     lamps-game-rewarded-video / lamps-game-progress /
     lamps-game-leaderboard / lamps-request
   这四份 bridge 的源码逐字相同（都只做「向父页面发 call、收 call-result」
   这一件事），所以这里只放一份，避免同一段代码在页面里注册四遍。

   对外只暴露 window.__HOORAH_LAMPS_BRIDGE__.callHost。
   已有 callHost 时不覆盖（后加载的 platform 层因此可以安全共存）。

   注意：这里只做通道，不含任何业务语义。广告、存档、榜单分别由
   lamps-rewarded-video.js / lamps-progress.js / lamps-leaderboard.js 提供。
   ============================================================ */
(function (global) {
  "use strict";

  var sandboxWaiters = {};
  var messageHooked = false;
  var SANDBOX_CHANNEL = "hoorah-minigame-sandbox";

  function asObject(raw) {
    if (raw == null) return null;
    if (typeof raw === "string") {
      var text = raw.trim();
      if (!text) return null;
      try {
        return JSON.parse(text);
      } catch (_) {
        return null;
      }
    }
    if (typeof raw === "object") return raw;
    return null;
  }

  function bridgeLog(tag, msg, data) {
    try {
      var args = ["[lamps-bridge][" + tag + "] " + msg];
      if (data !== undefined) args.push(data);
      console.log.apply(console, args);
    } catch (e) {}
  }
  function onWindowMessage(event) {
    var data = event && event.data;
    if (typeof data === "string") {
      data = asObject(data);
    }
    if (!data || typeof data !== "object") return;
    if (data.channel !== SANDBOX_CHANNEL) return;
    bridgeLog("recv", "收到宿主消息", { type: data.type, method: data.method, requestId: data.requestId, ok: data.ok });
    if (data.type === "call-result" && data.requestId && sandboxWaiters[data.requestId]) {
      var waiter = sandboxWaiters[data.requestId];
      delete sandboxWaiters[data.requestId];
      if (waiter.timer) {
        try {
          clearTimeout(waiter.timer);
        } catch (_) {}
      }
      waiter.resolve(data);
    }
  }

  function installMessageHook() {
    if (messageHooked) return;
    messageHooked = true;
    try {
      global.addEventListener("message", onWindowMessage);
    } catch (_) {}
  }

  function nextRequestId() {
    return Date.now() + "_" + Math.random().toString(36).slice(2, 10);
  }

  function callHost(method, payload, timeoutMs) {
    installMessageHook();
    var id = nextRequestId();
    bridgeLog("send", "调用宿主方法: " + method, { requestId: id, payloadKeys: payload ? Object.keys(payload) : [] });
    return new Promise(function (resolve, reject) {
      sandboxWaiters[id] = {
        resolve: resolve,
        reject: reject,
        timer: setTimeout(function () {
          if (!sandboxWaiters[id]) return;
          delete sandboxWaiters[id];
          bridgeLog("timeout", "调用超时: " + method, { requestId: id, timeoutMs: timeoutMs || 15000 });
          reject(new Error("call timeout " + method));
        }, timeoutMs || 15000),
      };
      try {
        var target = global.parent && global.parent !== global ? global.parent : global;
        target.postMessage(
          {
            channel: SANDBOX_CHANNEL,
            type: "call",
            method: method,
            requestId: id,
            payload: payload || {},
          },
          "*"
        );
      } catch (err) {
        delete sandboxWaiters[id];
        bridgeLog("error", "postMessage 失败: " + method, err && err.message ? err.message : String(err));
        reject(err);
      }
    });
  }

  var api = global.__HOORAH_LAMPS_BRIDGE__ || {};
  if (typeof api.callHost !== "function") {
    installMessageHook();
    api.callHost = callHost;
  }
  global.__HOORAH_LAMPS_BRIDGE__ = api;
})(typeof window !== "undefined" ? window : globalThis);
