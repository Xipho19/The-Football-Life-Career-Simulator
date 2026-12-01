/* ============================================================
   lamps-progress.js —— Lamps 云存档（游戏进度）入口
   ------------------------------------------------------------
   对应 skill: lamps-game-progress（version "9"）
   对外只暴露：
     window.LampsPlatform.saveGameProgress(progress)
     window.LampsPlatform.getGameProgress()

   契约（照 skill 原文）：
     · 返回 Promise，失败用 ok:false 给出，不会 reject
     · 未带 game_payload / payload 时，平台会包成 { game_payload: progress }
     · 读取看 res.data.record.gamePayload；ok 且没有 record 表示暂无进度
     · saveGameProgress 成功写入 data 为 { _id, action }，action 为
       insert / update；未能写入时 data 为 null
     · 严禁用 localStorage / fetch 冒充云端进度
   ============================================================ */
(function (global) {
  "use strict";

  function bridge() {
    return global.__HOORAH_LAMPS_BRIDGE__;
  }

  function normalizeHostResult(msg) {
    if (!msg || msg.ok === false) {
      return {
        ok: false,
        message: (msg && msg.message) || "调用失败",
        data: null,
      };
    }
    return {
      ok: true,
      data: msg.data == null ? null : msg.data,
    };
  }

  function callHost(method, payload) {
    var b = bridge();
    if (!b || typeof b.callHost !== "function") {
      return Promise.resolve({
        ok: false,
        message: "进度功能暂时用不了",
        data: null,
      });
    }
    return b.callHost(method, payload || {}).then(normalizeHostResult).catch(function (err) {
      return {
        ok: false,
        message: err && err.message ? err.message : String(err),
        data: null,
      };
    });
  }

  function pickProgressPayload(progress) {
    if (progress == null) return {};
    if (typeof progress !== "object") return progress;
    if (
      Object.prototype.hasOwnProperty.call(progress, "game_payload") ||
      Object.prototype.hasOwnProperty.call(progress, "game_paload") ||
      Object.prototype.hasOwnProperty.call(progress, "payload")
    ) {
      return progress;
    }
    return { game_payload: progress };
  }

  function saveGameProgress(progress) {
    return callHost("saveGameProgress", pickProgressPayload(progress));
  }

  function getGameProgress() {
    return callHost("getGameProgress", {});
  }

  var api = global.LampsPlatform || {};
  api.saveGameProgress = saveGameProgress;
  api.getGameProgress = getGameProgress;
  if (!api.bridge) api.bridge = bridge;
  global.LampsPlatform = api;
})(typeof window !== "undefined" ? window : globalThis);
