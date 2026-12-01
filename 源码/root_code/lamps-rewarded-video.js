/* ============================================================
   lamps-rewarded-video.js —— Lamps 激励视频入口
   ------------------------------------------------------------
   对应 skill: lamps-game-rewarded-video（version "9"）
   对外只暴露 window.LampsGame.showRewardedVideo(options)。

   契约（照 skill 原文）：
     · 返回 Promise，失败用 ok:false 给出，不会 reject
     · 父页面回包前一直 pending；本包超时设为 180 秒，不要改回 15 秒
     · **只看父页面返回的 ok**，ok 不是 true 就绝不发奖
     · code === "2005" 表示「激励视频进行中」，此时不要重试、不要发奖
     · 子页面只传 source；gameId / workSessionId 由父页面补齐，不许编造
   ============================================================ */
(function (global) {
  "use strict";

  var AD_TIMEOUT_MS = 180000;

  function bridge() {
    return global.__HOORAH_LAMPS_BRIDGE__;
  }

  function normalizeHostResult(msg) {
    var data = msg && msg.data && typeof msg.data === "object" ? msg.data : null;
    if (!msg || msg.ok === false) {
      return {
        ok: false,
        code: (data && data.code) || undefined,
    message: (msg && msg.message) || (data && data.message) || "激励视频现在用不了",
        data: null,
      };
    }
    return {
      ok: true,
      data: data,
    };
  }

  function callHost(method, payload, timeoutMs) {
    var b = bridge();
    if (!b || typeof b.callHost !== "function") {
      return Promise.resolve({
        ok: false,
        code: "UNAVAILABLE",
    message: "激励视频现在用不了",
        data: null,
      });
    }
    return b
      .callHost(method, payload || {}, timeoutMs)
      .then(normalizeHostResult)
      .catch(function (err) {
        return {
          ok: false,
          code: "UNAVAILABLE",
          message: err && err.message ? err.message : String(err),
          data: null,
        };
      });
  }

  function pickOptions(options) {
    if (!options || typeof options !== "object") return {};
    var payload = {};
    if (typeof options.source === "string") payload.source = options.source;
    return payload;
  }

  function showRewardedVideo(options) {
    return callHost("showRewardedVideo", pickOptions(options), AD_TIMEOUT_MS);
  }

  var api = global.LampsGame || {};
  api.showRewardedVideo = showRewardedVideo;
  if (!api.bridge) api.bridge = bridge;
  global.LampsGame = api;
})(typeof window !== "undefined" ? window : globalThis);
